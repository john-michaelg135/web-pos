import { describe, expect, it, vi } from "vitest";
import { isAbort, pendingReads, sharedRead } from "./shared-read";

/** A read that answers when told to. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe("sharedRead (api-pos#78)", () => {
  it("shares an identical read still waiting, and forgets it once it answers", async () => {
    const answer = deferred<{ n: number }>();
    const load = vi.fn(() => answer.promise);

    const first = sharedRead("/a?x=1", load);
    const second = sharedRead("/a?x=1", load);
    expect(load).toHaveBeenCalledTimes(1);
    answer.resolve({ n: 1 });
    expect(await first).toEqual({ n: 1 });
    expect(await second).toBe(await first);
    expect(pendingReads()).toBe(0);

    // Nothing is kept: the next read asks again.
    await sharedRead("/a?x=1", () => Promise.resolve({ n: 2 }));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("keeps different parameters, people and fresh reads apart", async () => {
    const load = vi.fn(() => new Promise<number>(() => undefined));
    const controller = new AbortController();
    const { signal } = controller;
    void sharedRead("/a?x=1", load, { signal }).catch(() => undefined);
    void sharedRead("/a?x=2", load, { signal }).catch(() => undefined);
    void sharedRead("/a?x=1", load, { scope: "ana", signal }).catch(() => undefined);
    void sharedRead("/a?x=1", load, { fresh: true, signal }).catch(() => undefined);
    expect(load).toHaveBeenCalledTimes(4);
    controller.abort();
    expect(pendingReads()).toBe(0);
  });

  it("shares a failure with everyone waiting, then lets the next read try again", async () => {
    const answer = deferred<number>();
    const first = sharedRead("/b", () => answer.promise);
    const second = sharedRead("/b", () => answer.promise);
    answer.reject(new Error("503"));
    await expect(first).rejects.toThrow("503");
    await expect(second).rejects.toThrow("503");
    await expect(sharedRead("/b", () => Promise.resolve(7))).resolves.toBe(7);
  });

  it("stops the request only when the last caller waiting cancels", async () => {
    let requestSignal: AbortSignal | undefined;
    const answer = deferred<string>();
    const load = (signal: AbortSignal) => { requestSignal = signal; return answer.promise; };
    const one = new AbortController();
    const two = new AbortController();

    const first = sharedRead("/c", load, { signal: one.signal });
    const second = sharedRead("/c", load, { signal: two.signal });
    one.abort();
    await expect(first).rejects.toSatisfy(isAbort);
    expect(requestSignal!.aborted).toBe(false);

    answer.resolve("ok");
    await expect(second).resolves.toBe("ok");

    const third = new AbortController();
    const late = sharedRead("/c", load, { signal: third.signal });
    third.abort();
    await expect(late).rejects.toSatisfy(isAbort);
    expect(requestSignal!.aborted).toBe(true);
    expect(pendingReads()).toBe(0);
  });

  it("refuses at once when already cancelled", async () => {
    const load = vi.fn(() => Promise.resolve(1));
    await expect(sharedRead("/d", load, { signal: AbortSignal.abort() })).rejects.toSatisfy(isAbort);
    expect(load).not.toHaveBeenCalled();
  });
});
