// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { gcashReferenceProblem, gcashRefusalOf, normalizeGcashReference } from "@/components/module-pos/gcashReference";
import { isAllowedPosEndpoint } from "@/lib/portal/pos-endpoints";

// Issue #28: the wallet-check prompt enables "Confirm payment" only for an unused reference and an
// uploaded receipt, both matching what is on screen now.

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const uploads: Array<{ attemptId?: string; orderId?: string; done: Deferred<{ proofReference: string; expiresAt: number }> }> = [];

vi.mock("@/components/module-pos/proofUpload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/module-pos/proofUpload")>();
  return {
    ...actual,
    // jsdom has no canvas: hand back the file as the "shrunk" JPEG.
    shrinkImageToBlob: async (file: Blob) => file,
    uploadProofPhoto: (orderId: string | undefined, _kind: string, _photo: Blob, _signal?: AbortSignal, attemptId?: string) => {
      const done = deferred<{ proofReference: string; expiresAt: number }>();
      uploads.push({ orderId, attemptId, done });
      return done.promise;
    },
  };
});

const { useGcashWalletCheck } = await import("@/components/module-pos/GcashWalletCheck");

type Check = { reference: string; answer: Deferred<Response>; answered?: boolean };
let checks: Check[] = [];

beforeEach(() => {
  checks = [];
  uploads.length = 0;
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    const reference = new URL(url, "http://pos.test").searchParams.get("reference") ?? "";
    const answer = deferred<Response>();
    checks.push({ reference, answer });
    return answer.promise;
  }));
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const available = (reference: string, ok = true) =>
  new Response(JSON.stringify({ reference, available: ok }), { status: 200, headers: { "content-type": "application/json" } });
const photo = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "receipt.png", { type: "image/png" });

function prompt(attemptId = "attempt-1") {
  return renderHook(() => useGcashWalletCheck({ active: true, attemptId }));
}

/** Answers the next unanswered check for this reference. */
async function answerCheck(reference: string, ok = true) {
  const pending = () => checks.find((c) => c.reference === reference && !c.answered);
  await waitFor(() => expect(pending()).toBeDefined());
  const check = pending()!;
  check.answered = true;
  await act(async () => { check.answer.resolve(available(reference, ok)); });
}

async function attachReceipt(result: { current: ReturnType<typeof useGcashWalletCheck> }, finish = true) {
  act(() => result.current.receipt.choose(photo()));
  await waitFor(() => expect(uploads.length).toBeGreaterThan(0));
  if (finish) await act(async () => { uploads.at(-1)!.done.resolve({ proofReference: "v1.ready.sig", expiresAt: Date.now() + 3_600_000 }); });
}

describe("reference rule (same as api-pos)", () => {
  it("keeps leading zeroes and drops spacing", () => {
    expect(normalizeGcashReference(" 0012 345 678901 ")).toBe("0012345678901");
    expect(normalizeGcashReference("abc-12345")).toBe("ABC-12345");
    expect(gcashReferenceProblem("0012345678901")).toBeNull();
  });

  it("refuses blank, short and odd references", () => {
    expect(gcashReferenceProblem("")).toMatch(/Enter the GCash reference/);
    expect(gcashReferenceProblem("12345")).toMatch(/6 to 40/);
    expect(gcashReferenceProblem("1234567/89")).toMatch(/letters, digits and hyphens/);
  });

  it("reads api-pos refusals that name a field", () => {
    expect(gcashRefusalOf({ message: "Reference already used.", field: "reference" })).toEqual({ message: "Reference already used.", field: "reference" });
    expect(gcashRefusalOf("plain text")).toBeNull();
  });
});

describe("proxy allowlist", () => {
  it("lets through the wallet-check endpoints only", () => {
    expect(isAllowedPosEndpoint("GET", "order-entry/gcash-references/availability")).toBe(true);
    expect(isAllowedPosEndpoint("POST", "order-entry/gcash-receipt-uploads")).toBe(true);
    expect(isAllowedPosEndpoint("POST", "order-entry/gcash-receipt-uploads/confirm")).toBe(true);
    expect(isAllowedPosEndpoint("POST", "order-management/orders/4821/proof-uploads/gcash-receipt")).toBe(true);
    expect(isAllowedPosEndpoint("GET", "order-management/orders/4821/gcash-receipts/7")).toBe(true);
    expect(isAllowedPosEndpoint("GET", "order-entry/gcash-receipt-uploads")).toBe(false);
    expect(isAllowedPosEndpoint("POST", "order-entry/orders")).toBe(false);
  });
});

describe("Confirm payment gating", () => {
  it("is off for a blank reference and enabled only by an unused reference plus an uploaded receipt", async () => {
    const { result } = prompt();
    expect(result.current.ready).toBe(false);
    expect(result.current.referenceStatus.state).toBe("empty");

    act(() => result.current.setReference("0012 345 678901"));
    expect(result.current.referenceStatus.state).toBe("checking");
    await answerCheck("0012345678901");
    expect(result.current.referenceStatus.state).toBe("available");
    expect(result.current.ready).toBe(false); // no receipt yet

    await attachReceipt(result, false);
    expect(uploads[0].attemptId).toBe("attempt-1");
    expect(uploads[0].orderId).toBeUndefined();
    expect(result.current.ready).toBe(false); // still uploading

    await act(async () => { uploads[0].done.resolve({ proofReference: "v1.ready.sig", expiresAt: Date.now() + 3_600_000 }); });
    expect(result.current.ready).toBe(true);
    expect(result.current.evidence()).toEqual({ gcashReference: "0012345678901", gcashReceiptReference: "v1.ready.sig" });

    // Editing the reference invalidates it at once; removing the image too.
    act(() => result.current.setReference("0012345678902"));
    expect(result.current.ready).toBe(false);
    await answerCheck("0012345678902");
    expect(result.current.ready).toBe(true);
    act(() => result.current.receipt.remove());
    expect(result.current.ready).toBe(false);
  });

  it("stays off for a used reference, a failed check and a failed upload", async () => {
    const { result } = prompt();
    await attachReceipt(result);

    act(() => result.current.setReference("0012345678901"));
    await answerCheck("0012345678901", false);
    expect(result.current.referenceStatus).toEqual({ state: "used", message: "Reference already used" });
    expect(result.current.ready).toBe(false);

    act(() => result.current.setReference("0012345678903"));
    await waitFor(() => expect(checks.some((c) => c.reference === "0012345678903")).toBe(true));
    checks.at(-1)!.answered = true;
    await act(async () => { checks.at(-1)!.answer.reject(new TypeError("offline")); });
    expect(result.current.referenceStatus.state).toBe("error");
    expect(result.current.ready).toBe(false);

    act(() => result.current.retryCheck());
    await answerCheck("0012345678903");
    expect(result.current.ready).toBe(true);

    act(() => result.current.receipt.choose(photo()));
    await waitFor(() => expect(uploads).toHaveLength(2));
    await act(async () => { uploads[1].done.reject(new Error("The photo didn't upload. Attach it again.")); });
    expect(result.current.receipt.status).toBe("failed");
    expect(result.current.ready).toBe(false);
  });

  it("never lets a late answer for an earlier reference enable the button", async () => {
    const { result } = prompt();
    await attachReceipt(result);

    act(() => result.current.setReference("1111111111"));
    await waitFor(() => expect(checks).toHaveLength(1));
    act(() => result.current.setReference("2222222222"));
    checks[0].answered = true;
    await act(async () => { checks[0].answer.resolve(available("1111111111")); });

    expect(result.current.referenceStatus.state).toBe("checking");
    expect(result.current.ready).toBe(false);
  });

  it("puts a refusal from the save next to its input and keeps the rest", async () => {
    const { result } = prompt();
    await attachReceipt(result);
    act(() => result.current.setReference("0012345678901"));
    await answerCheck("0012345678901");
    expect(result.current.ready).toBe(true);

    act(() => result.current.applyRefusal({ field: "reference", message: "Reference already used. Check the number in the GCash receipt." }));
    expect(result.current.referenceStatus.state).toBe("used");
    expect(result.current.receipt.status).toBe("ready");
    expect(result.current.ready).toBe(false);

    act(() => result.current.setReference("0012345678909"));
    await answerCheck("0012345678909");
    act(() => result.current.applyRefusal({ field: "receipt", message: "Upload the GCash receipt again." }));
    expect(result.current.receipt.status).toBe("failed");
    expect(result.current.reference).toBe("0012345678909");
    expect(result.current.ready).toBe(false);
  });
});
