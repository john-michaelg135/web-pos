import type { TransactionSummaryDto } from "@/components/module-pos/api/api";

// api-pos#98: the provisional Transaction Summary as a self-contained HTML page. It is NOT a BIR sales invoice.
// The same page is shown on screen (in an iframe) and printed or saved as PDF, so what the cashier sees is what
// prints. Every value comes from the server's recorded sale; nothing here computes amounts. The page carries its
// own styles so the app's print rules (the waybill's, for one) cannot hide or restyle it.

export const NOT_INVOICE_NOTICE = "NOT AN OFFICIAL RECEIPT";
export const REFERENCE_ONLY_NOTICE = "For transaction reference only.";

const BRAND = { primary: "#5b2a86", ink: "#2a0f3f", muted: "#6b4f86", line: "#e4dcec", tint: "#f6f2fa" };

const escapeHtml = (value: unknown): string =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const pesoFormat = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const peso = (amount: number): string => pesoFormat.format(amount);

const manilaFormat = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila",
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "numeric",
  minute: "2-digit",
});

/** "Dec 09, 2026, 7:15 PM PHT (UTC+08:00)": always Manila time, whatever the terminal's clock zone. */
export const manilaDateTime = (iso: string, zoneLabel = "PHT (UTC+08:00)"): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "Unavailable" : `${manilaFormat.format(date)} ${zoneLabel}`;
};

const UNAVAILABLE = '<span class="na">Unavailable</span>';
const valueOr = (value: string | null | undefined): string => (value && value.trim() ? escapeHtml(value) : UNAVAILABLE);

const customerLabel: Record<string, string> = {
  "walk-in": "Walk-in customer",
  institutional: "Institutional customer",
  online: "Online customer",
};

const stateTone = (state: string): string => {
  switch (state) {
    case "Paid":
      return "ok";
    case "Voided":
    case "Cancelled":
    case "Refunded":
      return "bad";
    default:
      return "warn";
  }
};

export type SummaryDocumentOptions = {
  /** Absolute logo URL; when it doesn't load, the trade name (always printed as text) stands alone. */
  logoUrl?: string | null;
};

export function buildTransactionSummaryHtml(summary: TransactionSummaryDto, options: SummaryDocumentOptions = {}): string {
  const { business, branch, customer, totals, status } = summary;
  const zone = summary.timeZoneLabel || "PHT (UTC+08:00)";
  const notices = summary.notices.length ? summary.notices : [NOT_INVOICE_NOTICE, REFERENCE_ONLY_NOTICE];
  const extraNotices = notices.filter((n) => n !== NOT_INVOICE_NOTICE && n !== REFERENCE_ONLY_NOTICE && n !== "NOT A BIR SALES INVOICE" && n !== "For transaction reference only. Please ask the cashier for your sales invoice.");
  const title = `Sales Invoice ${summary.transactionReference}${summary.version > 1 ? ` v${summary.version}` : ""}`;

  const logo = options.logoUrl
    ? `<img class="logo" src="${escapeHtml(options.logoUrl)}" alt="" onerror="this.style.display='none'">`
    : "";

  const sellerLines = [
    business.registeredName ? `<div>Registered name: ${escapeHtml(business.registeredName)}</div>` : "",
    business.tin ? `<div>TIN: ${escapeHtml(business.tin)}</div>` : "",
    business.address ? `<div>${escapeHtml(business.address)}</div>` : "",
    business.taxStatus ? `<div class="tax">${escapeHtml(business.taxStatus)}</div>` : "",
  ].join("");

  const header = `
    <div class="head">
      <div class="seller">
        ${logo}
        <div>
          <div class="trade">${escapeHtml(business.tradeName)}</div>
          ${sellerLines}
        </div>
      </div>
      <div class="doc">
        <div class="title">SALES INVOICE</div>
        <div class="not-invoice">${NOT_INVOICE_NOTICE}</div>
        <div class="ref">Ref. ${escapeHtml(summary.transactionReference)}${summary.version > 1 ? ` · Version ${summary.version}` : ""}</div>
      </div>
    </div>
    <div class="ref-only">${escapeHtml(REFERENCE_ONLY_NOTICE)}</div>`;

  const footer = `
    <div class="foot">
      <div class="foot-notice"><strong>${NOT_INVOICE_NOTICE}.</strong> ${escapeHtml(REFERENCE_ONLY_NOTICE)}</div>
      ${extraNotices.map((n) => `<div class="foot-notice strong">${escapeHtml(n)}</div>`).join("")}
      <div class="foot-meta">${escapeHtml(business.tradeName)} · Ref. ${escapeHtml(summary.transactionReference)} · Generated ${escapeHtml(
        manilaDateTime(summary.generatedAtUtc, zone),
      )}</div>
    </div>`;

  const branchName = branch.name
    ? `${escapeHtml(branch.name)}${branch.type ? ` <span class="muted">(${escapeHtml(branch.type)})</span>` : ""}`
    : UNAVAILABLE;

  const customerBlock = [
    `<div>${escapeHtml(customerLabel[customer.kind] ?? "Customer")}</div>`,
    customer.name ? `<div>${escapeHtml(customer.name)}</div>` : "",
    customer.address ? `<div class="muted">${escapeHtml(customer.address)}</div>` : "",
    summary.discountBeneficiary
      ? `<div class="muted">${escapeHtml(summary.discountBeneficiary.type ?? "Senior/PWD")} discount · ID ${valueOr(summary.discountBeneficiary.idMasked)}</div>`
      : "",
  ].join("");

  const info = `
    <table class="info">
      <tr>
        <td>
          <div class="label">Date and time of sale</div>
          <div>${escapeHtml(manilaDateTime(summary.saleDateUtc, zone))}</div>
          <div class="label">Branch</div>
          <div>${branchName}</div>
          <div class="muted">${branch.address ? escapeHtml(branch.address) : "Branch address unavailable"}</div>
        </td>
        <td>
          <div class="label">Customer</div>
          ${customerBlock}
        </td>
        <td>
          <div class="label">Payment status</div>
          <div class="state ${stateTone(status.paymentState)}">${escapeHtml(status.paymentState)}</div>
          <div class="label">Invoice issued</div>
          <div>${escapeHtml(manilaDateTime(summary.generatedAtUtc, zone))}</div>
          ${summary.generatedByName ? `<div class="muted">by ${escapeHtml(summary.generatedByName)}</div>` : ""}
        </td>
      </tr>
    </table>`;

  const rows = summary.items
    .map(
      (item) => `
      <tr>
        <td>${escapeHtml(item.description)}${item.variation ? `<div class="muted">${escapeHtml(item.variation)}</div>` : ""}</td>
        <td class="num">${item.quantity}</td>
        <td class="num">${peso(item.unitPrice)}</td>
        <td class="num">${item.discount > 0 ? `−${peso(item.discount)}` : "—"}</td>
        <td class="num">${peso(item.amount)}</td>
      </tr>`,
    )
    .join("");

  const items = `
    <table class="items">
      <thead>
        <tr><th>Item / service</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Discount</th><th class="num">Amount</th></tr>
      </thead>
      <tbody>${rows || `<tr><td colspan="5">${UNAVAILABLE}</td></tr>`}</tbody>
    </table>`;

  const totalRows: string[] = [
    `<tr><td>Items before discounts</td><td class="num">${peso(totals.itemsGross)}</td></tr>`,
    ...totals.discounts.map((d) => `<tr><td>${escapeHtml(d.label)}</td><td class="num">−${peso(d.amount)}</td></tr>`),
  ];
  if (totals.adjustment) {
    const sign = totals.adjustment.amount < 0 ? "−" : "";
    totalRows.push(`<tr><td>${escapeHtml(totals.adjustment.label)}</td><td class="num">${sign}${peso(Math.abs(totals.adjustment.amount))}</td></tr>`);
  }
  totalRows.push(`<tr class="due"><td>Total due</td><td class="num">${peso(totals.totalDue)}</td></tr>`);
  totalRows.push(`<tr><td>Amount paid</td><td class="num">${totals.amountPaid == null ? UNAVAILABLE : peso(totals.amountPaid)}</td></tr>`);
  if (totals.balance != null && totals.balance > 0) totalRows.push(`<tr class="balance"><td>Outstanding balance</td><td class="num">${peso(totals.balance)}</td></tr>`);
  if (totals.refunded > 0) totalRows.push(`<tr class="balance"><td>Refunded</td><td class="num">−${peso(totals.refunded)}</td></tr>`);
  if (summary.cash?.tendered != null) totalRows.push(`<tr><td>Cash tendered</td><td class="num">${peso(summary.cash.tendered)}</td></tr>`);
  if (summary.cash?.change != null) totalRows.push(`<tr><td>Change</td><td class="num">${peso(summary.cash.change)}</td></tr>`);
  if (summary.cash?.keptChange != null) totalRows.push(`<tr><td>Change kept by the store</td><td class="num">${peso(summary.cash.keptChange)}</td></tr>`);

  const payments = summary.payments.length
    ? `<table class="payments">
        <thead><tr><th>Payment</th><th>Status</th><th>Date</th><th class="num">Amount</th></tr></thead>
        <tbody>${summary.payments
          .map(
            (p) => `<tr>
              <td>${escapeHtml(p.channel)}${p.referenceMasked ? ` <span class="muted">Ref. ${escapeHtml(p.referenceMasked)}</span>` : ""}</td>
              <td>${escapeHtml(p.status)}</td>
              <td>${escapeHtml(manilaDateTime(p.paidAtUtc, zone))}</td>
              <td class="num">${peso(p.amount)}</td>
            </tr>`,
          )
          .join("")}</tbody>
      </table>`
    : `<p class="muted">No payment recorded on this sale.</p>`;

  const notes = [
    ...status.notes,
    ...(summary.detailsCapturedAfterSale
      ? [`Item names and business and branch details were recorded when this invoice was first issued (${manilaDateTime(summary.detailsCapturedAtUtc, zone)}), not at the time of sale. Amounts are as recorded on the sale.`]
      : []),
    ...(summary.unavailable.length ? [`Not recorded for this sale: ${summary.unavailable.join(", ")}.`] : []),
    ...(!summary.isLatest ? ["A later version of this invoice exists."] : []),
  ];

  const closing = `
    <div class="closing">
      <table class="totals"><tbody>${totalRows.join("")}</tbody></table>
      <div class="pay">
        <div class="label">Payments</div>
        ${payments}
        ${notes.length ? `<ul class="notes">${notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ul>` : ""}
      </div>
    </div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm 12mm 14mm; @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 7.5pt Inter, system-ui, sans-serif; color: #71717a; } }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #fff; color: ${BRAND.ink}; font: 10pt/1.4 Inter, "Segoe UI", system-ui, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { padding: 20px; }
  @media print { body { padding: 0; } }
  .page { width: 100%; border-collapse: collapse; }
  .page > thead > tr > td, .page > tfoot > tr > td, .page > tbody > tr > td { padding: 0; }
  .head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; padding-bottom: 8px; border-bottom: 2px solid ${BRAND.primary}; }
  .seller { display: flex; gap: 10px; align-items: flex-start; min-width: 0; }
  .logo { width: 44px; height: 44px; object-fit: contain; border: 1px solid ${BRAND.line}; border-radius: 10px; padding: 3px; }
  .trade { font-size: 15pt; font-weight: 700; color: ${BRAND.ink}; }
  .tax { display: inline-block; margin-top: 2px; font-weight: 700; letter-spacing: .5px; }
  .doc { text-align: right; flex-shrink: 0; }
  .title { font-size: 14pt; font-weight: 800; letter-spacing: 1px; color: ${BRAND.primary}; }
  .not-invoice { display: inline-block; margin: 4px 0; padding: 3px 8px; border: 2px solid #b42318; color: #b42318; font-weight: 800; letter-spacing: .6px; font-size: 10pt; }
  .ref { font-size: 9pt; color: ${BRAND.muted}; }
  .ref-only { margin: 6px 0 12px; padding: 5px 8px; background: ${BRAND.tint}; border-left: 3px solid ${BRAND.primary}; font-size: 9pt; font-weight: 600; }
  .label { margin-top: 6px; font-size: 7.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: .6px; color: ${BRAND.muted}; }
  .label:first-child { margin-top: 0; }
  .muted { color: ${BRAND.muted}; font-size: 9pt; }
  .na { color: ${BRAND.muted}; font-style: italic; }
  .info { width: 100%; border-collapse: collapse; margin-bottom: 12px; break-inside: avoid; }
  .info td { vertical-align: top; width: 33.3%; padding: 8px 10px; border: 1px solid ${BRAND.line}; }
  .state { font-weight: 800; }
  .state.ok { color: #067647; } .state.warn { color: #b54708; } .state.bad { color: #b42318; }
  table.items, table.payments { width: 100%; border-collapse: collapse; }
  table.items thead { display: table-header-group; }
  table.items th, table.payments th { text-align: left; font-size: 7.5pt; text-transform: uppercase; letter-spacing: .5px; color: #fff; background: ${BRAND.primary}; padding: 5px 8px; }
  table.items td, table.payments td { padding: 5px 8px; border-bottom: 1px solid ${BRAND.line}; vertical-align: top; }
  table.items tr { break-inside: avoid; }
  table.payments th { background: ${BRAND.tint}; color: ${BRAND.ink}; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  th.num { text-align: right; }
  .closing { display: flex; gap: 16px; margin-top: 12px; break-inside: avoid; align-items: flex-start; flex-direction: row-reverse; }
  .totals { width: 46%; border-collapse: collapse; flex-shrink: 0; }
  .totals td { padding: 4px 8px; }
  .totals tr.due td { border-top: 2px solid ${BRAND.primary}; border-bottom: 2px solid ${BRAND.primary}; font-weight: 800; font-size: 11.5pt; }
  .totals tr.balance td { color: #b54708; font-weight: 700; }
  .pay { flex: 1; min-width: 0; }
  .notes { margin: 8px 0 0; padding-left: 16px; font-size: 9pt; }
  .foot { margin-top: 14px; padding-top: 6px; border-top: 1px solid ${BRAND.line}; font-size: 8pt; color: ${BRAND.muted}; }
  .foot-notice { color: ${BRAND.ink}; } .foot-notice.strong { font-weight: 800; }
  .foot-meta { margin-top: 2px; }
  @media (max-width: 640px) { .head, .closing { flex-direction: column; } .doc { text-align: left; } .totals { width: 100%; } .info td { display: block; width: 100%; } }
</style>
</head>
<body>
  <table class="page" role="presentation">
    <thead><tr><td>${header}</td></tr></thead>
    <tfoot><tr><td>${footer}</td></tr></tfoot>
    <tbody><tr><td>${info}${items}${closing}</td></tr></tbody>
  </table>
</body>
</html>`;
}
