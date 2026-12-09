import { describe, expect, it } from "vitest";
import type { TransactionSummaryDto } from "@/components/module-pos/api/api";
import { buildTransactionSummaryHtml, manilaDateTime, NOT_INVOICE_NOTICE, REFERENCE_ONLY_NOTICE } from "./transactionSummaryDocument";

const base = (overrides: Partial<TransactionSummaryDto> = {}): TransactionSummaryDto => ({
  documentTitle: "TRANSACTION SUMMARY",
  notices: [NOT_INVOICE_NOTICE, REFERENCE_ONLY_NOTICE],
  orderId: 42,
  transactionReference: "ORD-20261209-0042",
  orderType: "Store",
  orderSource: "POS",
  saleDateUtc: "2026-12-09T03:15:00Z",
  timeZone: "Asia/Manila",
  timeZoneLabel: "PHT (UTC+08:00)",
  version: 1,
  generatedAtUtc: "2026-12-09T03:16:00Z",
  generatedByName: "Cara Cruz",
  detailsCapturedAtUtc: "2026-12-09T03:16:00Z",
  detailsCapturedAfterSale: false,
  business: { tradeName: "Bren Raphael's", registeredName: null, tin: null, address: null, taxStatus: null },
  branch: { locationId: 8, name: "Makati Branch", type: "Store", address: null },
  customer: { kind: "walk-in" },
  discountBeneficiary: null,
  items: [{ description: "Ube Halaya", variation: "Jar · 250g", quantity: 2, unitPrice: 100, grossAmount: 200, discount: 0, amount: 200 }],
  totals: { itemsGross: 200, discounts: [], adjustment: null, totalDue: 200, amountPaid: 200, balance: 0, refunded: 0, currency: "PHP" },
  payments: [{ channel: "Cash", amount: 200, status: "Received", paidAtUtc: "2026-12-09T03:15:00Z", referenceMasked: null }],
  cash: { tendered: 500, change: 300, keptChange: null },
  status: { orderStatus: "Completed", paymentState: "Paid", notes: [] },
  unavailable: ["Branch address"],
  versions: [{ version: 1, generatedAtUtc: "2026-12-09T03:16:00Z", paymentState: "Paid" }],
  isLatest: true,
  ...overrides,
});

describe("transaction summary document (api-pos#98)", () => {
  it("puts the not-an-invoice notice in the repeating header and footer", () => {
    const html = buildTransactionSummaryHtml(base({ notices: ["NOT A BIR SALES INVOICE", "For transaction reference only. Please ask the cashier for your sales invoice."] }));
    const thead = html.slice(html.indexOf('<thead><tr><td>'), html.indexOf("</thead>"));
    const tfoot = html.slice(html.indexOf("<tfoot>"), html.indexOf("</tfoot>"));
    expect(thead).toContain(NOT_INVOICE_NOTICE);
    expect(thead).toContain("SALES INVOICE");
    expect(tfoot).toContain(NOT_INVOICE_NOTICE);
    expect(tfoot).toContain(REFERENCE_ONLY_NOTICE);
    expect(html).not.toContain("NOT A BIR SALES INVOICE");
  });

  it("shows recorded amounts, cash tendered and change in pesos", () => {
    const html = buildTransactionSummaryHtml(base());
    expect(html).toContain("Total due");
    expect(html).toMatch(/₱\s?200\.00/);
    expect(html).toContain("Cash tendered");
    expect(html).toMatch(/₱\s?300\.00/);
  });

  it("leaves the non-VAT status, TIN and input-tax notice off unless the server sends them", () => {
    const off = buildTransactionSummaryHtml(base());
    expect(off).not.toContain("NON-VAT");
    expect(off).not.toContain("TIN:");
    expect(off).not.toContain("INPUT TAX");

    const on = buildTransactionSummaryHtml(base({
      business: { tradeName: "Bren Raphael's", tin: "123-456-789-00000", taxStatus: "NON-VAT" },
      notices: [NOT_INVOICE_NOTICE, REFERENCE_ONLY_NOTICE, "THIS DOCUMENT IS NOT VALID FOR CLAIM OF INPUT TAX"],
    }));
    expect(on).toContain("NON-VAT");
    expect(on).toContain("TIN: 123-456-789-00000");
    expect(on).toContain("THIS DOCUMENT IS NOT VALID FOR CLAIM OF INPUT TAX");
  });

  it("names missing details instead of inventing them", () => {
    const html = buildTransactionSummaryHtml(base({
      branch: { locationId: 8, name: null },
      totals: { ...base().totals, amountPaid: null, balance: null },
      unavailable: ["Branch name", "Branch address", "Payment records"],
    }));
    expect(html).toContain("Unavailable");
    expect(html).toContain("Not recorded for this sale: Branch name, Branch address, Payment records.");
  });

  it("shows partial payment balance and voided state plainly", () => {
    const partial = buildTransactionSummaryHtml(base({
      totals: { ...base().totals, totalDue: 1000, amountPaid: 400, balance: 600 },
      status: { orderStatus: "Processing", paymentState: "Partially paid", notes: ["A balance remains on this sale."] },
    }));
    expect(partial).toContain("Outstanding balance");
    expect(partial).toContain("Partially paid");

    const voided = buildTransactionSummaryHtml(base({
      status: { orderStatus: "Voided", paymentState: "Voided", notes: ["This sale was voided. It is not a completed payment."] },
    }));
    expect(voided).toContain('class="state bad">Voided');
    expect(voided).toContain("not a completed payment");
  });

  it("escapes recorded text", () => {
    const html = buildTransactionSummaryHtml(base({
      items: [{ description: '<img src=x onerror="alert(1)">', quantity: 1, unitPrice: 1, grossAmount: 1, discount: 0, amount: 1 }],
    }));
    expect(html).not.toContain('<img src=x');
    expect(html).toContain("&lt;img src=x");
  });

  it("formats dates in Manila time whatever the terminal's zone", () => {
    expect(manilaDateTime("2026-12-09T16:30:00Z")).toMatch(/Dec 10, 2026.*12:30.*AM PHT \(UTC\+08:00\)/);
    expect(manilaDateTime("not a date")).toBe("Unavailable");
  });
});
