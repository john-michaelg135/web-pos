// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useSingleFlight } from "@/hooks/use-single-flight";
import ApproveVoidDialog from "@/components/module-pos/ApproveVoidDialog";
import { DeleteConfirmDialog } from "@/components/module-pos/DeleteConfirmDialog";
import type { Order } from "@/components/module-pos/types";

// api-pos issue #66: a POS action button sends one request per click and stays disabled until it settles.

afterEach(cleanup);

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe("useSingleFlight", () => {
  it("runs a second call in the same tick zero times, and stays pending until the first settles", async () => {
    const { result } = renderHook(() => useSingleFlight());
    const gate = deferred<string>();
    const action = vi.fn(() => gate.promise);

    let first!: Promise<string | undefined>;
    let second!: Promise<string | undefined>;
    act(() => {
      first = result.current.run(action);
      second = result.current.run(action);
    });

    expect(action).toHaveBeenCalledTimes(1);
    expect(result.current.pending).toBe(true);
    await expect(second).resolves.toBeUndefined();

    await act(async () => { gate.resolve("done"); await first; });
    expect(await first).toBe("done");
    expect(result.current.pending).toBe(false);

    await act(async () => { await result.current.run(async () => "again"); });
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("lets the button go again after a failed request", async () => {
    const { result } = renderHook(() => useSingleFlight());
    await act(async () => {
      await expect(result.current.run(() => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
    });
    expect(result.current.pending).toBe(false);
    act(() => { expect(result.current.begin()).toBe(true); });
    expect(result.current.begin()).toBe(false);
    act(() => result.current.end());
    expect(result.current.pending).toBe(false);
  });
});

const order = { id: "12", orderNumber: "ORD-12", customer: "Walk-in", total: 250, items: [] } as unknown as Order;
const colours = { primary: "#000", muted: "#666", border: "#ddd", text: "#111", cardBg: "#fff", inputBg: "#fff" };

describe("Approve Void", () => {
  it("sends one approval for a double click and disables both buttons until the answer", async () => {
    const gate = deferred();
    const onSubmit = vi.fn(() => gate.promise);
    const onClose = vi.fn();
    render(<ApproveVoidDialog isOpen onClose={onClose} order={order} onSubmit={onSubmit} {...colours} />);

    fireEvent.change(document.body.querySelector("input")!, { target: { value: "1234" } });
    const approve = screen.getByRole("button", { name: "Approve Void" });
    fireEvent.click(approve);
    fireEvent.click(approve);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith("1234");
    expect((screen.getByRole("button", { name: "Approving…" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => { gate.resolve(); await gate.promise; });
    expect((screen.getByRole("button", { name: "Approve Void" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("confirmation dialog (Confirm Stock Arrival)", () => {
  it("waits for the request before closing and confirms once", async () => {
    const gate = deferred();
    const onConfirm = vi.fn(() => gate.promise);
    const onClose = vi.fn();
    render(<DeleteConfirmDialog isOpen onClose={onClose} onConfirm={onConfirm} title="Confirm Stock Arrival" message="Record 5 units?" confirmVariant="brand" />);

    const confirm = screen.getByRole("button", { name: "Confirm" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Saving…" }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => { gate.resolve(); await gate.promise; });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
