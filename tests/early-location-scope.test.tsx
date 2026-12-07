// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue #68: the (root) layout starts the branch lookup on the server and hands it to the location scope,
// so the gate no longer waits for the page's JavaScript before asking.

type Hook = typeof import("@/lib/useMyLocations");

async function freshModule(): Promise<Hook> {
  vi.resetModules();
  return import("@/lib/useMyLocations");
}

function Probe({ hook }: { hook: Hook }) {
  const { isLoading, scope, locations } = hook.useMyLocations();
  return <p>{isLoading ? "loading" : `${scope}:${locations.map((l) => l.locationName).join(",")}`}</p>;
}

const branch = { locationId: 2, locationName: "Taguig", locationType: "Branch", isPrimary: true };

describe("early location scope", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(Response.json({ scope: "assigned", locations: [{ ...branch, locationName: "From browser" }] }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("uses the server's early answer without asking again from the browser", async () => {
    const hook = await freshModule();
    hook.primeScope(Promise.resolve({ scope: "assigned", locations: [branch] }));

    render(<Probe hook={hook} />);

    expect(await screen.findByText("assigned:Taguig")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to the usual browser request when the server had no answer", async () => {
    const hook = await freshModule();
    hook.primeScope(Promise.resolve(null));

    render(<Probe hook={hook} />);

    expect(await screen.findByText("assigned:From browser")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith("/api/my-locations", { cache: "no-store" });
  });

  it("falls back too when the early request failed", async () => {
    const hook = await freshModule();
    hook.primeScope(Promise.reject(new Error("api-pos timed out")));

    render(<Probe hook={hook} />);

    expect(await screen.findByText("assigned:From browser")).toBeTruthy();
  });

  it("starts from loading while the frame hydrates, even if the answer is already in", async () => {
    const hook = await freshModule();
    hook.primeScope(Promise.resolve({ scope: "all", locations: [] }));
    await Promise.resolve();
    await Promise.resolve();

    // Before hydration ends, a component starts from "loading" just like the server HTML.
    const first = render(<Probe hook={hook} />);
    expect(first.container.textContent).toBe("loading");
    await waitFor(() => expect(first.container.textContent).toBe("all:"));
    first.unmount();

    // Afterwards a recent answer is shown straight away again.
    hook.endScopeHydration();
    const later = render(<Probe hook={hook} />);
    expect(later.container.textContent).toBe("all:");
  });

  it("takes only the first early answer of a page load", async () => {
    const hook = await freshModule();
    hook.primeScope(Promise.resolve({ scope: "assigned", locations: [branch] }));
    hook.primeScope(Promise.resolve({ scope: "all", locations: [] }));

    render(<Probe hook={hook} />);

    expect(await screen.findByText("assigned:Taguig")).toBeTruthy();
  });

  it("keeps nothing while rendering on the server", async () => {
    const hook = await freshModule();
    vi.stubGlobal("window", undefined);
    hook.primeScope(Promise.resolve({ scope: "all", locations: [] }));
    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", fetchMock);

    render(<Probe hook={hook} />);

    // Nothing was primed, so the browser asks for its own answer.
    expect(await screen.findByText("assigned:From browser")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
