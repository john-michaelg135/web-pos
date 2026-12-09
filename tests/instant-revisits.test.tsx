// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// api-pos#94: a revisit shows recent data at once, checks with the server straight away, and never shows data for
// another reader, a request from before a write, or data past its age as current.

const auth = vi.hoisted(() => ({ id: "ana", role: "POS Manager" }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ user: auth.id ? { id: auth.id, role: auth.role } : null, grants: "[]" }),
}));

import { FreshnessNote } from "@/components/shared/FreshnessNote";
import { clearRevisits, invalidateRevisits, resetRevisitsForTests } from "@/lib/revisit-cache";
import { useRevisitRead, useRevisitScope } from "@/lib/useRevisitRead";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** The server: each read waits for the test to answer it. */
let reads: ReturnType<typeof deferred<string>>[] = [];
const load = vi.fn(() => {
  const read = deferred<string>();
  reads.push(read);
  return read.promise;
});
const answer = async (index: number, value: string) => {
  await act(async () => { reads[index].resolve(value); });
};

function Probe({ id = "p", requestKey = "[8]" }: { id?: string; requestKey?: string | null }) {
  const scope = useRevisitScope();
  const read = useRevisitRead({ resource: "stock-levels", scope, requestKey, load });
  return (
    <div data-testid={id}>
      <span data-testid={`${id}-data`}>{read.data ?? (read.settled ? "none" : "loading")}</span>
      <FreshnessNote freshness={read.freshness} />
    </div>
  );
}

const shown = (id = "p") => screen.getByTestId(`${id}-data`).textContent;
const note = () => screen.queryByTestId("freshness-note")?.getAttribute("data-state") ?? null;

beforeEach(() => {
  resetRevisitsForTests();
  reads = [];
  load.mockClear();
  auth.id = "ana";
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Visits once, waits for the answer, and leaves. */
async function visitOnce(value = "70 units") {
  const view = render(<Probe />);
  await answer(reads.length - 1, value);
  expect(shown()).toBe(value);
  view.unmount();
}

describe("instant revisits (api-pos#94)", () => {
  it("shows the kept answer in the first render of a revisit, then replaces it with one fresh read", async () => {
    await visitOnce("70 units");
    expect(load).toHaveBeenCalledTimes(1);

    render(<Probe />);
    // No loading state: the kept answer is there straight away, marked as being checked.
    expect(shown()).toBe("70 units");
    expect(note()).toBe("refreshing");
    expect(load).toHaveBeenCalledTimes(2);

    await answer(1, "64 units");
    expect(shown()).toBe("64 units");
    expect(note()).toBe("current");
  });

  it("waits for the server when the kept answer is older than its display age", async () => {
    await visitOnce();
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 16_000);
    render(<Probe />);
    expect(shown()).toBe("loading");
  });

  it("never shows another reader's kept answer", async () => {
    await visitOnce();
    auth.id = "ben";
    render(<Probe />);
    expect(shown()).toBe("loading");
  });

  it("shares one read between pages showing the same thing", async () => {
    render(<><Probe id="a" /><Probe id="b" /></>);
    expect(load).toHaveBeenCalledTimes(1);
    await answer(0, "70 units");
    expect(shown("a")).toBe("70 units");
    expect(shown("b")).toBe("70 units");
  });

  it("keeps the last good data after a failed check, says it may be out of date, and retries", async () => {
    await visitOnce();
    render(<Probe />);
    await act(async () => { reads[1].reject(new Error("503")); });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(shown()).toBe("70 units");
    expect(note()).toBe("stale");
    expect(screen.getByRole("status").textContent).toMatch(/Couldn't check for changes\. This may be out of date: last updated/);

    fireEvent.click(screen.getByRole("button", { name: /Retry/ }));
    expect(load).toHaveBeenCalledTimes(3);
    await answer(2, "64 units");
    expect(shown()).toBe("64 units");
    expect(note()).toBe("current");
  });

  it("drops the data on screen and everything kept when the session has expired", async () => {
    await visitOnce();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = render(<Probe />);
    await act(async () => { reads[1].reject(Object.assign(new Error("401"), { response: { status: 401 } })); });
    expect(shown()).toBe("none");
    view.unmount();
    render(<Probe />);
    expect(shown()).toBe("loading");
  });

  it("never lets a read from before a write overwrite the answer after it", async () => {
    render(<Probe />);
    // A write lands while the first read is on its way: a new read starts instead of joining it.
    act(() => invalidateRevisits(["stock-levels"]));
    expect(load).toHaveBeenCalledTimes(2);
    await answer(1, "after the write");
    await answer(0, "before the write");
    expect(shown()).toBe("after the write");
    cleanup();
    // And only the newer answer was kept for a revisit.
    render(<Probe />);
    expect(shown()).toBe("after the write");
  });

  it("refreshes the page on screen after a write, keeping its data meanwhile", async () => {
    render(<Probe />);
    await answer(0, "70 units");
    act(() => invalidateRevisits(["stock-levels"]));
    expect(shown()).toBe("70 units");
    expect(note()).toBe("refreshing");
    await answer(1, "65 units");
    expect(shown()).toBe("65 units");
    // A write to something else leaves it alone.
    act(() => invalidateRevisits(["orders"]));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("drops the data on screen when another tab signs out", async () => {
    render(<Probe />);
    await answer(0, "70 units");
    act(() => clearRevisits({ broadcast: false }));
    expect(shown()).toBe("loading");
  });

  it("checks again on focus and reconnect while visible, but not while a check is on its way", async () => {
    render(<Probe />);
    await answer(0, "70 units");
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 5_000);
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(load).toHaveBeenCalledTimes(2);
    // Still on its way: reconnecting doesn't start another.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 10_000);
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(load).toHaveBeenCalledTimes(2);
    await answer(1, "64 units");
    expect(shown()).toBe("64 units");
  });

  it("reads nothing until the request is known, and never shows the previous request's data for a new one", async () => {
    const view = render(<Probe requestKey={null} />);
    expect(load).not.toHaveBeenCalled();
    view.rerender(<Probe requestKey="[8]" />);
    await answer(0, "Antipolo levels");
    view.rerender(<Probe requestKey="[9]" />);
    expect(shown()).toBe("loading");
    await answer(1, "Makati levels");
    expect(shown()).toBe("Makati levels");
  });
});
