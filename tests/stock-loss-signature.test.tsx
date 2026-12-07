// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import StockAdjustmentFormDialog, {
  signerFieldErrors,
  stockLossSignerErrors,
  type StockLossInput,
} from "@/components/module-pos/StockAdjustmentFormDialog";
import { StockLossDetailDialog, signatureSrc, type StockLossDetail } from "@/components/module-pos/StockLossDetailDialog";
import { StockLossTable, signerRoleFor, signerRoleLabel, type StockLossRecord } from "@/components/module-pos/StockLossTable";
import { isAllowedPosEndpoint } from "@/lib/portal/pos-endpoints";

const SIGNED_PNG = "data:image/png;base64,iVBORw0KGgo=";

beforeEach(() => {
  // jsdom has no canvas: give the pad a context that accepts strokes and a fixed PNG.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, clearRect() {},
  }) as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(() => SIGNED_PNG);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("signer role follows the reason", () => {
  it.each([
    ["Damaged", "PersonResponsible", "Person responsible"],
    ["Mishandled", "PersonResponsible", "Person responsible"],
    ["Expired", "VerifiedBy", "Verified by"],
    ["Spoiled", "VerifiedBy", "Verified by"],
  ])("%s → %s", (reason, role, label) => {
    expect(signerRoleFor(reason)).toBe(role);
    expect(signerRoleLabel(signerRoleFor(reason))).toBe(label);
  });

  it("names the missing input, worded for the role", () => {
    expect(stockLossSignerErrors("Damaged", "   ", null)).toEqual({
      signerName: "Enter the name of the person responsible.",
      signature: "The person responsible must sign before you save.",
    });
    expect(stockLossSignerErrors("Spoiled", "", SIGNED_PNG).signerName).toMatch(/verified/);
    expect(stockLossSignerErrors("Expired", "Ben", null)).toEqual({ signature: "The verifier must sign before you save." });
    expect(stockLossSignerErrors("Expired", "Ben", SIGNED_PNG)).toEqual({});
  });

  it("reads the API's field errors", () => {
    expect(signerFieldErrors({ errors: { Signature: ["The signature is blank. Sign in the box before saving."] } }))
      .toEqual({ signerName: undefined, signature: "The signature is blank. Sign in the box before saving." });
    expect(signerFieldErrors({ errors: { SignerName: ["Enter the name of the person responsible."] } })?.signerName).toMatch(/person responsible/);
    expect(signerFieldErrors({ errors: { Quantity: ["bad"] } })).toBeNull();
    expect(signerFieldErrors("Only 2 unit(s) are in stock")).toBeNull();
  });
});

// ── Record a loss ──

const stock = { variationId: "11", productName: "Ube Halaya", variationName: "UH-300|Jar|300g", location: "Makati Branch", locationId: 8, quantity: 10, lowStockThreshold: 2 };

async function renderForm(onRecordLoss: (loss: StockLossInput) => Promise<boolean | object>) {
  // A fresh Response each call: the list loads again when the signer role changes.
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(["Ben Santos"]));
  render(
    <StockAdjustmentFormDialog
      isOpen
      onClose={() => {}}
      stock={stock}
      quantity=""
      setQuantity={() => {}}
      reason=""
      setReason={() => {}}
      onSubmit={() => {}}
      primary="" muted="" border="" text="" cardBg="" inputBg=""
      onRecordLoss={onRecordLoss as (loss: StockLossInput) => Promise<boolean>}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Record loss" }));
  await waitFor(() => expect(screen.getByLabelText(/^Verified by/).hasAttribute("disabled")).toBe(false));
  expect(fetch).toHaveBeenCalledWith("/api/pos/inventory/stock/8/signers?reason=Expired", expect.anything());
  expect(isAllowedPosEndpoint("GET", "inventory/stock/8/signers")).toBe(true);
  fireEvent.change(screen.getByLabelText(/Units lost/), { target: { value: "3" } });
}

const recordButton = () => screen.getByRole("button", { name: "Record loss" });
const pad = () => screen.getByRole("img", { name: /^Signature of/ });

async function selectEmployee() {
  const select = screen.getByLabelText(/^(Verified by|Person responsible)/);
  await waitFor(() => expect(select.hasAttribute("disabled")).toBe(false));
  fireEvent.click(select);
  fireEvent.click(screen.getByRole("button", { name: "Ben Santos" }));
}

function sign() {
  const canvas = pad();
  fireEvent.pointerDown(canvas, { clientX: 10, clientY: 10, pointerId: 1 });
  fireEvent.pointerMove(canvas, { clientX: 80, clientY: 40, pointerId: 1 });
  fireEvent.pointerUp(canvas, { pointerId: 1 });
}

function choose(reason: string) {
  fireEvent.click(screen.getByLabelText(reason));
}

describe("Record a loss form", () => {
  it("labels the signer by reason and switches immediately when the reason changes", async () => {
    await renderForm(vi.fn());
    choose("Damaged");
    expect(screen.getByLabelText(/^Person responsible/)).toBeTruthy();
    expect(pad().getAttribute("aria-label")).toBe("Signature of the person responsible");

    choose("Spoiled");
    expect(screen.getByLabelText(/^Verified by/)).toBeTruthy();
    expect(pad().getAttribute("aria-label")).toBe("Signature of the verifier");
    expect(screen.queryByLabelText(/^Person responsible/)).toBeNull();
  });

  it("points at a missing selection and an untouched signature, and saves nothing", async () => {
    const record = vi.fn();
    await renderForm(record);
    choose("Damaged");

    fireEvent.click(recordButton());

    expect(screen.getByText("Enter the name of the person responsible.")).toBeTruthy();
    expect(screen.getByText("The person responsible must sign before you save.")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(record).not.toHaveBeenCalled();
  });

  it("treats a signature cleared after signing as missing", async () => {
    const record = vi.fn();
    await renderForm(record);
    choose("Expired");
    await selectEmployee();
    sign();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(screen.getByText("The signature was cleared. Ask the signer to sign again.")).toBeTruthy();
    fireEvent.click(recordButton());
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(record).not.toHaveBeenCalled();
  });

  it("sends the signer with the loss after confirming, with the role of the final reason", async () => {
    const record = vi.fn(async () => true);
    await renderForm(record);
    choose("Damaged");
    await selectEmployee();
    sign();
    choose("Spoiled"); // draft switched before submitting: the verifier is someone new, so the signer starts again
    expect(screen.getByLabelText(/^Verified by/).textContent).not.toContain("Ben Santos");
    await selectEmployee();
    sign();

    fireEvent.click(recordButton());
    const confirm = screen.getByRole("alertdialog");
    expect(confirm.textContent).toContain("Verified by");
    expect(confirm.textContent).toContain("Ben Santos");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Confirm" })));

    expect(record).toHaveBeenCalledWith({
      quantity: 3, lossReason: "Spoiled", notes: "", signerName: "Ben Santos", signature: SIGNED_PNG,
    });
    // Saved: the signer fields start empty again.
    expect(screen.getByLabelText(/^Verified by/).textContent).toContain("Select an employee");
  });

  it("asks for a verifier list without the recording manager for Expired and Spoiled", async () => {
    await renderForm(vi.fn());
    choose("Mishandled");
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/pos/inventory/stock/8/signers?reason=Mishandled", expect.anything()));
    choose("Spoiled");
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/pos/inventory/stock/8/signers?reason=Spoiled", expect.anything()));
    expect(screen.getByText(/You can't verify a loss you record/)).toBeTruthy();
  });

  it("shows the API's refusal on the field it names", async () => {
    await renderForm(vi.fn(async () => ({ signature: "The signature is blank. Sign in the box before saving." })));
    choose("Damaged");
    await selectEmployee();
    sign();
    fireEvent.click(recordButton());
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Confirm" })));

    expect(screen.getByText("The signature is blank. Sign in the box before saving.")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});

// ── Stock Losses → View ──

const row = (over: Partial<StockLossRecord> = {}): StockLossRecord => ({
  lossId: 41, variationId: 11, variationName: "UH-300|Jar|300g", productName: "Ube Halaya", locationId: 8, locationName: "Makati Branch",
  quantity: 3, lossReason: "Spoiled", notes: "Lid cracked in the chiller.", unitPrice: 150, lossValue: 450,
  recordedByName: "Ana Reyes", recordedAt: "2026-12-03T05:00:00Z", signerRole: "VerifiedBy", signerRoleLabel: "Verified by", signerName: "Ben Santos",
  ...over,
});
const detail = (over: Partial<StockLossDetail> = {}): StockLossDetail => ({ ...row(over), hasSignature: true, ...over });

describe("Stock Losses View", () => {
  it("puts a View action on every row", () => {
    const onView = vi.fn();
    render(<StockLossTable losses={[row(), row({ lossId: 42 })]} isLoading={false} onRefresh={() => {}} showBranch={false} onView={onView} />);

    fireEvent.click(screen.getByRole("button", { name: "View loss #42" }));
    expect(onView).toHaveBeenCalledWith(expect.objectContaining({ lossId: 42 }));
  });

  it("shows the full record, the recording manager, the signer's role and name, and the signature", async () => {
    render(<StockLossDetailDialog loss={row()} onClose={() => {}} load={async () => detail()} />);

    await waitFor(() => expect(screen.getByText("Ben Santos")).toBeTruthy());
    const dialog = screen.getByRole("dialog");
    for (const text of ["#41", "Ana Reyes", "Ube Halaya", "Makati Branch", "Spoiled", "Lid cracked in the chiller.", "₱150.00", "₱450.00", "Verified by"])
      expect(dialog.textContent).toContain(text);
    const image = screen.getByRole("img", { name: "Signature of Ben Santos" }) as HTMLImageElement;
    expect(image.getAttribute("src")).toBe("/api/pos/inventory/adjustments/losses/41/signature");
    expect(isAllowedPosEndpoint("GET", signatureSrc(41).replace("/api/pos/", ""))).toBe(true);
  });

  it("opens each loss with its own signer and signature", async () => {
    const load = vi.fn(async (id: number) => id === 41
      ? detail()
      : detail({ lossId: 42, lossReason: "Damaged", signerRole: "PersonResponsible", signerRoleLabel: "Person responsible", signerName: "Cora Diaz" }));
    const { rerender } = render(<StockLossDetailDialog loss={row()} onClose={() => {}} load={load} />);
    await waitFor(() => expect(screen.getByText("Ben Santos")).toBeTruthy());

    rerender(<StockLossDetailDialog loss={row({ lossId: 42 })} onClose={() => {}} load={load} />);

    await waitFor(() => expect(screen.getByText("Cora Diaz")).toBeTruthy());
    expect(screen.getByRole("dialog").textContent).toContain("Person responsible");
    expect(screen.queryByText("Ben Santos")).toBeNull();
    expect(screen.getByRole("img", { name: "Signature of Cora Diaz" }).getAttribute("src")).toBe(signatureSrc(42));
  });

  it("marks missing signer details on an older loss as Not recorded", async () => {
    const old = detail({ lossReason: "Damaged", signerRole: "PersonResponsible", signerRoleLabel: "Person responsible", signerName: null, hasSignature: false, signatureUrl: null });
    render(<StockLossDetailDialog loss={row()} onClose={() => {}} load={async () => old} />);

    await waitFor(() => expect(screen.getAllByText("Not recorded")).toHaveLength(2)); // name and signature
    expect(screen.getByRole("dialog").textContent).toContain("Person responsible");
    expect(screen.queryByRole("img", { name: /Signature/ })).toBeNull();
  });

  it("says so when the branch is out of scope", async () => {
    render(<StockLossDetailDialog loss={row()} onClose={() => {}} load={async () => { throw { response: { status: 403 } }; }} />);

    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/don't have access/));
  });
});
