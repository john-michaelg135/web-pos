// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }));
vi.mock("@/components/module-pos/api", () => ({ apiClient: { instance: api } }));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { SeniorPwdDiscountCard } from "@/components/module-pos/SeniorPwdDiscountCard";
import { describeDiscount, idNumberError, maskId, parseDiscount } from "@/components/module-pos/seniorPwdDiscount";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const saved = { kind: "percent", hundredths: 500, limitInCentavos: 12500, per: "week", summary: "5% off, up to ₱125 per week", changedByName: null };

describe("Senior/PWD rule (CRMS port)", () => {
  it("parses and describes valid rules like CRMS", () => {
    const five = parseDiscount({ kind: "percent", amount: "5", limit: "125", per: "week" });
    expect(five.ok && describeDiscount(five.discount)).toBe("5% off, up to ₱125 per week");
    const fixed = parseDiscount({ kind: "pesos", amount: "₱30", limit: "1,500", per: "month" });
    expect(fixed.ok && describeDiscount(fixed.discount)).toBe("₱30 off, up to ₱1,500 per month");
  });

  it("refuses precision, range and a fixed discount over the limit", () => {
    expect(parseDiscount({ kind: "percent", amount: "5.123", limit: "125", per: "week" })).toEqual({ ok: false, reason: "Enter the discount as a percentage such as 5 or 7.5." });
    expect(parseDiscount({ kind: "percent", amount: "101", limit: "125", per: "week" })).toEqual({ ok: false, reason: "A percentage discount can be at most 100%." });
    expect(parseDiscount({ kind: "pesos", amount: "200", limit: "125", per: "week" })).toEqual({ ok: false, reason: "A discount of ₱200 is over the limit of ₱125 per week." });
    // Whole pesos only, so cash sales never leave centavos in the money audit.
    expect(parseDiscount({ kind: "pesos", amount: "12.50", limit: "125", per: "week" })).toEqual({ ok: false, reason: "Enter the discount in whole pesos such as 30." });
    expect(parseDiscount({ kind: "percent", amount: "5", limit: "125.50", per: "week" })).toEqual({ ok: false, reason: "Enter the limit in whole pesos such as 1500." });
  });

  it("checks both ID types with the storefront's rule and masks them for receipts", () => {
    for (const type of ["PWD", "Senior"] as const) {
      expect(idNumberError(type, "13-7600-000-0000123")).toBeNull();
      expect(idNumberError(type, "1376000000000123")).toBeNull();
      expect(idNumberError(type, "QC 2019 00451")).toBeNull();
      expect(idNumberError(type, "123")).toMatch(/at least 4/);
      expect(idNumberError(type, "-1234")).toMatch(/letters, digits and hyphens/);
      expect(idNumberError(type, "12/34#56")).toMatch(/letters, digits and hyphens/);
      expect(idNumberError(type, "1".repeat(31))).toMatch(/at most 30/);
    }
    expect(maskId("13-7600-000-0000123")).toBe("••••0123");
    expect(maskId("qc 2019 00451")).toBe("••••0451");
  });
});

describe("SeniorPwdDiscountCard", () => {
  it("shows the saved rule and lets a manager save a change after confirming", async () => {
    api.get.mockResolvedValue({ data: saved });
    api.put.mockResolvedValue({ data: { ...saved, hundredths: 750, summary: "7.5% off, up to ₱125 per week", changedByName: "Ana Reyes" } });
    render(<SeniorPwdDiscountCard canEdit />);

    expect(await screen.findByText("5% off, up to ₱125 per week")).toBeTruthy();
    const save = screen.getByRole("button", { name: "Save discount" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // nothing changed yet

    fireEvent.change(screen.getByLabelText("Discount"), { target: { value: "7.5" } });
    fireEvent.click(save);
    expect(screen.getByRole("alertdialog").textContent).toContain("to 7.5% off, up to ₱125 per week");
    fireEvent.click(screen.getAllByRole("button", { name: "Save discount" }).at(-1)!);

    await waitFor(() => expect(screen.getByText("7.5% off, up to ₱125 per week")).toBeTruthy());
    expect(api.put).toHaveBeenCalledWith("/api-pos/pricing/senior-pwd-discount", { kind: "percent", amount: "7.5", limit: "125", per: "week" });
  });

  it("keeps the edits and the old summary when the save fails", async () => {
    api.get.mockResolvedValue({ data: saved });
    api.put.mockRejectedValue(Object.assign(new Error("400"), { isAxiosError: true, response: { status: 400, data: { message: "The limit must be more than ₱0." } } }));
    render(<SeniorPwdDiscountCard canEdit />);
    await screen.findByText("5% off, up to ₱125 per week");

    fireEvent.change(screen.getByLabelText("Discount"), { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "Save discount" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Save discount" }).at(-1)!);

    expect(await screen.findByText("The limit must be more than ₱0.")).toBeTruthy();
    expect((screen.getByLabelText("Discount") as HTMLInputElement).value).toBe("6");
    expect(screen.getByText("5% off, up to ₱125 per week")).toBeTruthy();
  });

  it("says why the rule could not be read, never shows a default, and still lets a manager set one", async () => {
    api.get.mockRejectedValue(Object.assign(new Error("404"), { isAxiosError: true, response: { status: 404, data: "" } }));
    api.put.mockResolvedValue({ data: { ...saved, kind: "pesos", hundredths: 3000, summary: "₱30 off, up to ₱125 per week" } });
    render(<SeniorPwdDiscountCard canEdit />);
    expect(await screen.findByText(/api-pos doesn't have the Senior\/PWD discount yet/)).toBeTruthy();
    expect(screen.queryByText(/5% off/)).toBeNull();

    const amount = screen.getByLabelText("Discount") as HTMLInputElement;
    expect(amount.disabled).toBe(false);
    fireEvent.change(amount, { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Limit (₱)"), { target: { value: "125" } });
    fireEvent.click(screen.getByRole("button", { name: "Save discount" }));
    expect(screen.getByRole("alertdialog").textContent).toContain("From an unknown rule to 5% off, up to ₱125 per week");
  });

  it("is read-only for staff who cannot change prices", async () => {
    api.get.mockResolvedValue({ data: saved });
    render(<SeniorPwdDiscountCard canEdit={false} />);
    await screen.findByText("5% off, up to ₱125 per week");
    expect(screen.queryByRole("button", { name: "Save discount" })).toBeNull();
    expect((screen.getByLabelText("Discount") as HTMLInputElement).disabled).toBe(true);
  });
});
