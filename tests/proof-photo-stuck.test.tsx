// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A GCash receipt picked without a payment attempt (the institutional checkout used to open without
// one) sat on "Processing photo..." forever. It must end in a visible failure, with no request sent.

vi.mock("@/components/module-pos/proofUpload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/module-pos/proofUpload")>();
  // jsdom has no canvas: hand back the file as the "shrunk" JPEG.
  return { ...actual, shrinkImageToBlob: async (file: Blob) => file };
});

const { useProofPhoto } = await import("@/components/module-pos/ProofPhotoPicker");

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const photo = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "receipt.jpg", { type: "image/jpeg" });

describe("proof photo without a payment attempt", () => {
  it("fails visibly instead of staying on processing, and sends nothing", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { result } = renderHook(() => useProofPhoto(undefined, "gcash-receipt", true, undefined));

    act(() => result.current.choose(photo()));

    await waitFor(() => expect(result.current.status).toBe("failed"));
    expect(result.current.error).toContain("start the payment again");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
