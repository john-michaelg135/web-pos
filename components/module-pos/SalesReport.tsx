"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import {
  COMPANY_NAME,
  ReportDetailsStrip,
  ReportFigure,
  ReportNotes,
  ReportPrintFrame,
} from "@/components/module-pos/ReportPrint";

import { cn } from "@/lib/utils";
import { apiClient } from "@/components/module-pos/api";
import { parseVariationName } from "@/components/module-pos/utils";
import { buildXlsx, type Cell, type Row } from "@/components/module-pos/xlsx";

import { ReportSkeleton } from "@/components/shared/PageSkeleton";

export interface SalesTotals {
  grossSales: number;
  discounts: number;
  /** Refunds approved in the period. */
  returns: number;
  /** Part of returns that refunds sales made before the period started (summary totals only). */
  returnsOfEarlierSales?: number;
  /** Gross sales − discounts − returns. */
  netSales: number;
  /** Other income, not a sale: forfeited deposits plus kept change. */
  otherIncome: number;
  /** Forfeited (non-refundable) downpayments on cancelled orders. */
  forfeitedDeposits?: number;
  /** Change customers let the store keep (misc. income). */
  keptChange?: number;
  /** Net sales + other income. */
  netSalesAndOtherIncome: number;
  transactions: number;
  unitsSold: number;
  refundCount: number;
  /** Average sale value: gross sales less discounts, over transactions (unavailable when there are none). */
  averageTransaction: number;
  /** Units sold over transactions; null (unavailable) when there were no transactions. */
  averageUnitsPerTransaction?: number | null;
  /** Stock losses at selling price: a disclosure, never deducted from net sales. */
  systemLosses: number;
  unitsLost: number;
  lossCount: number;
}

/** System losses grouped by reason (Expired, Damaged, ...). */
export interface SalesLossLine {
  /** Recorded by a manager, Refunded as unsellable, or Damaged on delivery. */
  source?: string;
  label: string;
  lossCount: number;
  unitsLost: number;
  systemLosses: number;
  share: number;
}

export interface SalesLine extends SalesTotals {
  label: string;
  share: number;
}

export interface SalesProductLine {
  sku: string;
  productName: string;
  variationName: string;
  unitsSold: number;
  unitsReturned: number;
  grossSales: number;
  discounts: number;
  returns: number;
  netSales: number;
  unitsLost: number;
  systemLosses: number;
  averageUnitPrice: number;
  share: number;
}

export interface SalesReportData {
  periodFrom: string | null;
  periodTo: string | null;
  previousFrom: string | null;
  previousTo: string | null;
  generatedAt: string;
  /** Identifies these figures for this period and branch; a signed submission must quote it. */
  fingerprint?: string;
  current: SalesTotals;
  previous: SalesTotals | null;
  byBranch: SalesLine[];
  byChannel: SalesLine[];
  byPaymentMethod: SalesLine[];
  byProduct: SalesProductLine[];
  byLossReason: SalesLossLine[];
  /** Money owed back to customers, rolled forward over the period. */
  pendingRefunds?: PendingRefunds;
  trendGranularity: "day" | "month";
  trend: SalesLine[];
}

export interface OpenRefund {
  orderId: number;
  orderNumber: string;
  branch: string;
  reason: string;
  requestedAt: string;
  daysOpen: number;
  amount: number;
}

/** Refund requests waiting for a decision: pending at the start + filed − approved − rejected = pending at the end. */
export interface PendingRefunds {
  asOf: string;
  opening: number;
  newRequests: number;
  approved: number;
  rejected: number;
  closing: number;
  openRequests: OpenRefund[];
}

export interface SalesReportMeta {
  /** e.g. "October 1 – 31, 2026" */
  periodLabel: string;
  /** e.g. "All branches" or the branch name */
  branchLabel: string;
  preparedBy: string;
}

/** Printed under "Notes to the report", and shown in the signing dialog before printing. */
export const SALES_REPORT_NOTES = [
  "All amounts are in Philippine pesos (₱). Amounts in parentheses are deductions or decreases.",
  "Net sales are gross sales less sales discounts and sales returns.",
  "Sales are recognised on the date the order was completed (the goods handed over or delivered), including orders later refunded. Pending, cancelled and voided orders are excluded.",
  "Sales returns are recognised on the date the refund was approved. A refund approved in this period for a sale made in an earlier period is shown on its own line under returns.",
  "Company policy: a refund request reduces sales only once a manager approves it. Requests still waiting for a decision are disclosed under Refund requests pending and are not deducted; a rejected request never changes sales.",
  "Sales discounts are what the configured Senior Citizen / PWD rule took off one item per sale, against the regular selling price. For Senior/PWD sales made before that rule, the regular price and discount are reconstructed from the price charged (20% discount and 12% VAT exemption).",
  "Other income is not a sale, so it is not part of gross or net sales, transactions or the average sale value. It is downpayments kept when a client cancelled an institutional order (non-refundable), on the date it was cancelled, and change customers let the store keep at the counter (misc.), on the date of the sale.",
  "The comparison period matches this one: a period starting on the 1st of a month is compared with the same days of the months before it (for example, December 1 – 4 with November 1 – 4, or a full month with the full month before); other ranges with the same number of days just before them. A period still in progress is compared up to the same moment.",
  "Stock losses are stock that can no longer be sold, valued at the selling price: stock a manager wrote off (expired, damaged, mishandled or spoiled) on the date recorded; refunded goods that were unsellable, on the date the refund was approved; and units reported damaged when a delivery was received. They are disclosed only and never deducted from sales; an unsellable return reduces sales once, as a sales return.",
  `${COMPANY_NAME} is not VAT-registered; no output VAT is included in these amounts.`,
];

interface SalesReportProps extends SalesReportMeta {
  dateFrom?: string;
  dateTo?: string;
  locationId?: number;
  /** Lets the page export what is on screen. */
  onData?: (data: SalesReportData | null) => void;
  /** Signature drawn before printing (PNG data URL), placed on the printed sign-off. */
  signature?: string | null;
  /** Shown under the key figures, such as the General Manager's online sales. */
  afterKeyFigures?: ReactNode;
  /** Change it to load the report again with the same filters (e.g. after its figures changed). */
  reloadKey?: number;
  /** Sales Summary filters; the cashier filter is the General Manager's and the Owner's only. */
  filters?: SalesSummaryFilters;
}

export interface SalesSummaryFilters {
  category?: string;
  paymentMethod?: string;
  cashierId?: number;
}

export const hasSummaryFilters = (f?: SalesSummaryFilters) => !!(f?.category || f?.paymentMethod || f?.cashierId);

// Table look shared with the Order Management and Location Management tables.
// Number headers use !text-right because pos-overrides.css forces th to text-align: left !important.
export const TH = "px-5 py-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider whitespace-nowrap";
export const TR = "hover:bg-muted/10 transition-colors border-b border-border last:border-b-0";
export const TD = "px-5 py-3.5 text-sm align-middle";
export const NUM = "text-right tabular-nums whitespace-nowrap";
export const TOTAL_ROW = "border-t-2 border-border bg-muted/30 font-semibold text-foreground";


const pesoFmt = new Intl.NumberFormat("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Accounting style: negatives in parentheses. */
export const peso = (n: number) => (n < 0 ? `(₱${pesoFmt.format(-n)})` : `₱${pesoFmt.format(n)}`);
/** A deduction line (discounts, returns) shown as a negative. */
export const deduction = (n: number) => (n === 0 ? peso(0) : `(₱${pesoFmt.format(n)})`);
export const count = (n: number) => n.toLocaleString("en-PH");
/** Approved returns; positive lowers net sales. */
const netReturns = (t: { returns: number }) => t.returns;
const gross = (t: { grossSales: number }) => t.grossSales;
const returnsCell = (t: { returns: number }) => deduction(t.returns);
export const pct = (n: number) => `${n.toFixed(1)}%`;

export const manilaDate = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(iso).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", ...opts });

export function formatPeriod(from: string | null, to: string | null) {
  if (!from && !to) return "All dates";
  const fmt = (iso: string) => manilaDate(iso, { month: "short", day: "numeric", year: "numeric" });
  return `${from ? fmt(from) : "Earliest"} – ${to ? fmt(to) : "Today"}`;
}

const trendLabel = (key: string, granularity: "day" | "month") =>
  granularity === "day"
    ? new Date(`${key}T00:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", weekday: "short" })
    : new Date(`${key}-01T00:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "long", year: "numeric" });

function change(current: number, previous: number | undefined) {
  if (previous === undefined) return null;
  const diff = current - previous;
  const percent = previous !== 0 ? (diff / Math.abs(previous)) * 100 : null;
  return { diff, percent };
}

/**
 * Whether a rise in a line is good for the business. Sign and arrow always follow the line itself
 * (returns fell → ↘); the colour says whether that is good (green) or bad (orange).
 */
type GoodWhen = "up" | "down";
const toneOf = (diff: number, goodWhen: GoodWhen) =>
  diff === 0 ? undefined : (diff > 0) === (goodWhen === "up") ? "var(--metric-positive)" : "var(--metric-negative)";

function ChangeText({ current, previous, money = true, goodWhen = "up" }: { current: number; previous?: number; money?: boolean; goodWhen?: GoodWhen }) {
  const c = change(current, previous);
  if (!c) return <span className="text-muted-foreground">—</span>;
  const tone = toneOf(c.diff, goodWhen);
  const sign = c.diff > 0 ? "+" : "";
  return (
    <span className="font-semibold" style={{ color: tone }}>
      {money ? (c.diff < 0 ? peso(c.diff) : `${sign}${peso(c.diff)}`) : `${sign}${count(c.diff)}`}
    </span>
  );
}

function PercentChange({ current, previous, goodWhen = "up" }: { current: number; previous?: number; goodWhen?: GoodWhen }) {
  const c = change(current, previous);
  if (!c || c.percent === null) return <span className="text-muted-foreground">—</span>;
  const tone = toneOf(c.diff, goodWhen);
  // Same arrows as the owner's dashboard.
  const Icon = c.percent > 0 ? ArrowUpRight : c.percent < 0 ? ArrowDownRight : null;
  return (
    <span className="inline-flex items-center justify-end gap-0.5 font-semibold" style={{ color: tone }}>
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />}
      {Math.abs(c.percent).toFixed(1)}%
    </span>
  );
}

export function Section({ number, title, subtitle, children, className }: {
  number: number;
  title: string;
  subtitle?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-2xl border border-border bg-card p-5 sm:p-6 min-w-0",
        "print:rounded-none print:border-0 print:bg-transparent print:p-0",
        className
      )}
    >
      <div className="mb-5 print:mb-2 break-after-avoid">
        <h2 className="text-base font-semibold text-foreground m-0">
          <span className="text-primary mr-2 tabular-nums">{number}.</span>
          {title}
        </h2>
        {subtitle && <p className="text-xs text-muted-foreground mt-1 m-0">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

export function TableFrame({ children, minWidth = 640 }: { children: ReactNode; minWidth?: number }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border print:overflow-visible print:rounded-md">
      <table className="w-full text-left border-collapse print:!min-w-0" style={{ minWidth }}>
        {children}
      </table>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground m-0 py-6 text-center">{children}</p>;
}


/** Loss lines under their source (recorded, refunded as unsellable, damaged on delivery), with subtotals. */
function groupLosses(lines: SalesLossLine[]) {
  const groups: { source: string; lossCount: number; unitsLost: number; systemLosses: number; share: number; lines: SalesLossLine[] }[] = [];
  for (const l of lines) {
    const source = l.source || "Recorded by a manager";
    let g = groups.find((x) => x.source === source);
    if (!g) groups.push((g = { source, lossCount: 0, unitsLost: 0, systemLosses: 0, share: 0, lines: [] }));
    g.lossCount += l.lossCount;
    g.unitsLost += l.unitsLost;
    g.systemLosses += l.systemLosses;
    g.share += l.share;
    g.lines.push(l);
  }
  return groups;
}

/** Pending refund requests rolled forward, then the requests still waiting for a manager. */
function PendingRefundsTable({ payable }: { payable: PendingRefunds }) {
  const lines: { label: string; value: string; strong?: boolean; indent?: boolean }[] = [
    { label: "Pending at the start of the period", value: peso(payable.opening) },
    { label: "Add: Refund requests filed", value: peso(payable.newRequests), indent: true },
    { label: "Less: Approved (recorded as sales returns)", value: deduction(payable.approved), indent: true },
    { label: "Less: Rejected (sale stands)", value: deduction(payable.rejected), indent: true },
    { label: "Pending at the end of the period", value: peso(payable.closing), strong: true },
  ];
  return (
    <div className="space-y-5">
      <TableFrame minWidth={420}>
        <tbody>
          {lines.map((l) => (
            <tr key={l.label} className={l.strong ? "border-t-2 border-border bg-primary/5 font-bold text-foreground" : TR}>
              <td className={cn(TD, l.indent && "pl-9", l.strong ? "text-foreground" : "text-muted-foreground font-medium")}>{l.label}</td>
              <td className={cn(TD, NUM, l.strong && "underline decoration-double underline-offset-4")}>{l.value}</td>
            </tr>
          ))}
        </tbody>
      </TableFrame>
      {payable.openRequests.length === 0 ? (
        <Empty>No refund requests were waiting for a decision at the end of the period.</Empty>
      ) : (
        <TableFrame minWidth={680}>
          <thead>
            <tr className="border-b border-border bg-muted/30">
              <th className={TH}>Order</th>
              <th className={TH}>Branch</th>
              <th className={TH}>Requested</th>
              <th className={cn(TH, "!text-right")}>Days open</th>
              <th className={TH}>Reason</th>
              <th className={cn(TH, "!text-right")}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {payable.openRequests.map((r) => (
              <tr key={`${r.orderId}|${r.requestedAt}`} className={TR}>
                <td className={cn(TD, "font-mono text-xs text-foreground whitespace-nowrap")}>{r.orderNumber}</td>
                <td className={cn(TD, "text-muted-foreground")}>{r.branch}</td>
                <td className={cn(TD, "text-muted-foreground whitespace-nowrap")}>{manilaDate(r.requestedAt, { month: "short", day: "numeric", year: "numeric" })}</td>
                <td className={cn(TD, NUM)}>{count(r.daysOpen)}</td>
                <td className={cn(TD, "text-muted-foreground")}>{r.reason}</td>
                <td className={cn(TD, NUM, "font-semibold text-foreground")}>{peso(r.amount)}</td>
              </tr>
            ))}
          </tbody>
        </TableFrame>
      )}
    </div>
  );
}

/** Breakdown table for branch / channel / payment method lines. */
export function BreakdownTable({ heading, lines, total, detailed }: {
  heading: string;
  lines: SalesLine[];
  total: SalesTotals;
  detailed: boolean;
}) {
  if (lines.length === 0) return <Empty>No sales in this period.</Empty>;
  const losses = detailed && (total.systemLosses ?? 0) > 0;
  const other = detailed && (total.otherIncome ?? 0) !== 0;
  return (
    <TableFrame minWidth={detailed ? 760 + (losses ? 120 : 0) + (other ? 120 : 0) : 420}>
      <thead>
        <tr className="border-b border-border bg-muted/30">
          <th className={TH}>{heading}</th>
          <th className={cn(TH, "!text-right")}>Transactions</th>
          {detailed && <th className={cn(TH, "!text-right")}>Gross sales</th>}
          {detailed && <th className={cn(TH, "!text-right")}>Discounts</th>}
          {detailed && <th className={cn(TH, "!text-right")}>Returns</th>}
          <th className={cn(TH, "!text-right")}>Net sales</th>
          <th className={cn(TH, "!text-right")}>% of net</th>
          {other && <th className={cn(TH, "!text-right")}>Other income</th>}
          {losses && <th className={cn(TH, "!text-right")}>Stock losses</th>}
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.label} className={TR}>
            <td className={cn(TD, "font-medium text-muted-foreground")}>{l.label}</td>
            <td className={cn(TD, NUM)}>{count(l.transactions)}</td>
            {detailed && <td className={cn(TD, NUM)}>{peso(gross(l))}</td>}
            {detailed && <td className={cn(TD, NUM)}>{deduction(l.discounts)}</td>}
            {detailed && <td className={cn(TD, NUM)}>{returnsCell(l)}</td>}
            <td className={cn(TD, NUM, "font-semibold text-foreground")}>{peso(l.netSales)}</td>
            <td className={cn(TD, NUM, "text-muted-foreground")}>{pct(l.share)}</td>
            {other && <td className={cn(TD, NUM, "text-muted-foreground")}>{l.otherIncome ? peso(l.otherIncome) : "—"}</td>}
            {losses && <td className={cn(TD, NUM, "text-muted-foreground")}>{l.systemLosses ? peso(l.systemLosses) : "—"}</td>}
          </tr>
        ))}
        <tr className={TOTAL_ROW}>
          <td className={TD}>Total</td>
          <td className={cn(TD, NUM)}>{count(total.transactions)}</td>
          {detailed && <td className={cn(TD, NUM)}>{peso(gross(total))}</td>}
          {detailed && <td className={cn(TD, NUM)}>{deduction(total.discounts)}</td>}
          {detailed && <td className={cn(TD, NUM)}>{returnsCell(total)}</td>}
          <td className={cn(TD, NUM)}>{peso(total.netSales)}</td>
          <td className={cn(TD, NUM)}>{total.netSales !== 0 ? "100.0%" : "—"}</td>
          {other && <td className={cn(TD, NUM)}>{peso(total.otherIncome)}</td>}
          {losses && <td className={cn(TD, NUM)}>{peso(total.systemLosses)}</td>}
        </tr>
      </tbody>
    </TableFrame>
  );
}

// Slice colours: brand purple first, then hues tuned to sit beside it.
const PIE_COLORS = [
  "var(--primary)",
  "oklch(0.56 0.15 265)",
  "oklch(0.62 0.11 175)",
  "oklch(0.70 0.15 60)",
  "oklch(0.72 0.10 320)",
  "oklch(0.60 0.02 280)",
];

// Payment methods keep one colour each, so a filtered report (e.g. GCash only) still shows GCash in blue.
const PAYMENT_COLORS: Record<string, string> = {
  cash: PIE_COLORS[0],
  gcash: PIE_COLORS[1],
  "bank transfer": PIE_COLORS[2],
  "cash on delivery": PIE_COLORS[3],
};

/** Fixed colours for known labels; anything else takes the next palette colour not already used. */
function sliceColors(lines: SalesLine[], fixed?: Record<string, string>): string[] {
  const pinned = lines.map((l) => fixed?.[l.label.trim().toLowerCase()]);
  const free = PIE_COLORS.filter((c) => !pinned.includes(c));
  let next = 0;
  return pinned.map((c) => c ?? (free.length ? free[next++ % free.length] : PIE_COLORS[next++ % PIE_COLORS.length]));
}

/** Pie of each line's share of net sales, with a legend of the figures behind it. */
function SharePie({ lines, total, colors }: { lines: SalesLine[]; total: SalesTotals; colors?: Record<string, string> }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  // A line with negative net sales (only refunds this period) can't be a slice; it stays in the legend.
  const palette = sliceColors(lines, colors);
  const slices = lines.map((l, i) => ({ ...l, color: palette[i], value: Math.max(l.netSales, 0) }));
  const sum = slices.reduce((s, l) => s + l.value, 0);
  if (lines.length === 0 || sum <= 0) return <Empty>No sales in this period.</Empty>;

  const R = 70;
  const C = 80;
  const point = (a: number, r = R) => `${C + r * Math.cos(a)} ${C + r * Math.sin(a)}`;
  // Start and end angle of each slice, clockwise from 12 o'clock.
  const arcs = slices.reduce<{ start: number; end: number }[]>((acc, s) => {
    const start = acc.length ? acc[acc.length - 1].end : -Math.PI / 2;
    return [...acc, { start, end: start + (s.value / sum) * Math.PI * 2 }];
  }, []);
  // Resting slices use a light tint (like the badges); the hovered one shows its full colour.
  const fill = (color: string, i: number) =>
    hovered === i ? color : `color-mix(in oklch, ${color} ${hovered === null ? 55 : 30}%, white)`;
  const active = hovered !== null ? slices[hovered] : null;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-8">
      <div
        className="relative shrink-0"
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setCursor({ x: e.clientX - box.left, y: e.clientY - box.top });
        }}
        onMouseLeave={() => {
          setHovered(null);
          setCursor(null);
        }}
      >
        <svg viewBox="0 0 160 160" className="size-40 overflow-visible" role="img" aria-label="Share of net sales">
          {slices.map((s, i) => {
            if (s.value <= 0) return null;
            const { start, end } = arcs[i];
            const sweep = end - start;
            // The hovered slice slides a little out from the centre.
            const mid = (start + end) / 2;
            const lift = hovered === i && sweep < Math.PI * 2 - 1e-6 ? 5 : 0;
            const shift = `translate(${lift * Math.cos(mid)}px, ${lift * Math.sin(mid)}px)`;
            const common = {
              fill: fill(s.color, i),
              stroke: "var(--card)",
              strokeWidth: 2,
              style: { transform: shift, transition: "transform 150ms, fill 150ms", cursor: "default" },
              onMouseEnter: () => setHovered(i),
            };
            if (sweep >= Math.PI * 2 - 1e-6) return <circle key={s.label} cx={C} cy={C} r={R} {...common} />;
            return (
              <path
                key={s.label}
                d={`M ${C} ${C} L ${point(start)} A ${R} ${R} 0 ${sweep > Math.PI ? 1 : 0} 1 ${point(end)} Z`}
                {...common}
              />
            );
          })}
        </svg>
        {active && cursor && (
          <div
            className="absolute z-10 w-max min-w-[170px] rounded-xl border border-border bg-popover px-3.5 py-3 shadow-lg pointer-events-none"
            style={{ left: cursor.x + 14, top: cursor.y + 14 }}
          >
            <p className="text-xs font-semibold text-foreground m-0 mb-2 flex items-center gap-2">
              <span className="size-2.5 rounded-full shrink-0" style={{ background: active.color }} />
              {active.label}
            </p>
            <dl className="m-0 grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-xs">
              <dt className="text-muted-foreground">Net sales</dt>
              <dd className="m-0 text-right font-semibold tabular-nums" style={{ color: "var(--primary)" }}>{peso(active.netSales)}</dd>
              <dt className="text-muted-foreground">Share</dt>
              <dd className="m-0 text-right tabular-nums text-foreground">{pct(active.share)}</dd>
              <dt className="text-muted-foreground">Transactions</dt>
              <dd className="m-0 text-right tabular-nums text-foreground">{count(active.transactions)}</dd>
              <dt className="text-muted-foreground">Avg transaction</dt>
              <dd className="m-0 text-right tabular-nums text-foreground">{peso(active.averageTransaction)}</dd>
            </dl>
          </div>
        )}
      </div>
      <ul className="flex-1 min-w-0 w-full m-0 p-0 list-none flex flex-col gap-1.5" onMouseLeave={() => setHovered(null)}>
        {slices.map((s, i) => (
          <li
            key={s.label}
            onMouseEnter={() => setHovered(i)}
            // Separate rounded rows (no divider lines), so the hover tint reads as one card in the slice's colour.
            className={cn(
              "flex items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition-[background-color,border-color,opacity] duration-150",
              hovered !== null && hovered !== i && "opacity-50"
            )}
            style={
              hovered === i
                ? {
                    background: `color-mix(in oklch, ${s.color} 8%, transparent)`,
                    borderColor: `color-mix(in oklch, ${s.color} 30%, transparent)`,
                  }
                : { borderColor: "transparent" }
            }
          >
            <span className="size-2.5 rounded-full shrink-0" style={{ background: fill(s.color, i) }} />
            <span className="flex-1 min-w-0">
              <span className="block font-medium text-foreground truncate">{s.label}</span>
              <span className="block text-xs text-muted-foreground">
                {count(s.transactions)} {s.transactions === 1 ? "transaction" : "transactions"}
              </span>
            </span>
            <span className="text-right tabular-nums">
              <span className="block font-semibold text-foreground">{peso(s.netSales)}</span>
              <span className="block text-xs text-muted-foreground">{pct(s.share)}</span>
            </span>
          </li>
        ))}
        <li className="flex items-center justify-between gap-3 mt-1 border-t border-border px-3 pt-3 pb-1 text-sm font-semibold text-foreground">
          <span>Total net sales</span>
          <span className="tabular-nums">{peso(total.netSales)}</span>
        </li>
      </ul>
    </div>
  );
}

function KeyFigure({ label, value, current, previous, money = true }: {
  label: string;
  value: string;
  current: number;
  previous?: number;
  money?: boolean;
}) {
  return (
    <ReportFigure label={label} value={value}>
      <p className="text-xs text-muted-foreground m-0 flex flex-wrap items-center gap-x-1.5">
        <PercentChange current={current} previous={previous} />
        <span>vs previous period</span>
        {previous !== undefined && (
          <span className="tabular-nums">({money ? peso(previous) : count(previous)})</span>
        )}
      </p>
    </ReportFigure>
  );
}

function TrendChart({ data }: { data: SalesReportData }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const points = data.trend;
  const max = Math.max(...points.map((p) => p.netSales), 0);
  if (points.length === 0 || max <= 0) return <Empty>No net sales to chart in this period.</Empty>;
  // Label roughly every seventh day so the axis stays readable.
  const step = data.trendGranularity === "day" ? Math.max(1, Math.ceil(points.length / 8)) : 1;
  return (
    <div className="space-y-2">
      <div className="flex items-end gap-1 h-48 border-b border-border" onMouseLeave={() => setHovered(null)}>
        {points.map((p, i) => {
          const height = p.netSales > 0 ? Math.max(2, (p.netSales / max) * 100) : 0;
          const active = hovered === i;
          // Keep the card inside the chart near either edge.
          const align = i < points.length / 4 ? "left-0" : i > (points.length * 3) / 4 ? "right-0" : "left-1/2 -translate-x-1/2";
          return (
            <div
              key={p.label}
              className={cn("relative flex-1 h-full flex items-end min-w-0 rounded-t-[4px] cursor-default", active && "bg-muted/60")}
              onMouseEnter={() => setHovered(i)}
            >
              <div
                className="w-full rounded-t-[4px] transition-opacity duration-150"
                style={{
                  height: `${height}%`,
                  background: "var(--primary)",
                  opacity: hovered === null ? 0.75 : active ? 1 : 0.35,
                }}
              />
              {active && (
                <div
                  className={cn(
                    "absolute z-10 w-max min-w-[180px] rounded-xl border border-border bg-popover px-3.5 py-3 shadow-lg pointer-events-none",
                    align
                  )}
                  style={{ bottom: `calc(${height}% + 8px)` }}
                >
                  <p className="text-xs font-semibold text-foreground m-0 mb-2">{trendLabel(p.label, data.trendGranularity)}</p>
                  <dl className="m-0 grid grid-cols-[auto_auto] gap-x-4 gap-y-1 text-xs">
                    <dt className="text-muted-foreground">Net sales</dt>
                    <dd className="m-0 text-right font-semibold tabular-nums" style={{ color: "var(--primary)" }}>{peso(p.netSales)}</dd>
                    <dt className="text-muted-foreground">Gross sales</dt>
                    <dd className="m-0 text-right tabular-nums text-foreground">{peso(p.grossSales)}</dd>
                    {p.discounts > 0 && (
                      <>
                        <dt className="text-muted-foreground">Discounts</dt>
                        <dd className="m-0 text-right tabular-nums text-foreground">{deduction(p.discounts)}</dd>
                      </>
                    )}
                    {p.returns > 0 && (
                      <>
                        <dt className="text-muted-foreground">Returns</dt>
                        <dd className="m-0 text-right tabular-nums text-foreground">{deduction(p.returns)}</dd>
                      </>
                    )}
                    <dt className="text-muted-foreground">Transactions</dt>
                    <dd className="m-0 text-right tabular-nums text-foreground">{count(p.transactions)}</dd>
                    <dt className="text-muted-foreground">Units sold</dt>
                    <dd className="m-0 text-right tabular-nums text-foreground">{count(p.unitsSold)}</dd>
                  </dl>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex gap-1">
        {points.map((p, i) => (
          <div
            key={p.label}
            className={cn(
              "flex-1 min-w-0 text-center text-[10px] tabular-nums whitespace-nowrap overflow-visible",
              hovered === i ? "text-foreground font-semibold" : "text-muted-foreground"
            )}
          >
            {i % step === 0 || hovered === i
              ? data.trendGranularity === "day"
                ? new Date(`${p.label}T00:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric" })
                : new Date(`${p.label}-01T00:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "short" })
              : ""}
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground m-0">
        Peak: {peso(max)} · Average per {data.trendGranularity}: {peso(points.reduce((s, p) => s + p.netSales, 0) / points.length)}
      </p>
    </div>
  );
}

/**
 * Company sales report: letterhead, key figures, a sales summary set out like an
 * income-statement sales section (gross → discounts → returns → net) against the
 * previous period, then breakdowns by branch, channel, payment method, product and day.
 */
export function SalesReport({ dateFrom, dateTo, locationId, periodLabel, branchLabel, preparedBy, onData, signature, afterKeyFigures, reloadKey = 0, filters }: SalesReportProps) {
  // The result remembers which filters it was loaded for; any other filters mean it's still loading.
  const requestKey = `${dateFrom ?? ""}|${dateTo ?? ""}|${locationId ?? ""}|${reloadKey}|${filters?.category ?? ""}|${filters?.paymentMethod ?? ""}|${filters?.cashierId ?? ""}`;
  const [result, setResult] = useState<{ key: string; data: SalesReportData | null; error?: string } | null>(null);
  const isLoading = result?.key !== requestKey;
  const data = isLoading ? null : result.data;
  const failed = !isLoading && !data;

  useEffect(() => {
    let cancelled = false;
    // A newer selection drops this request, so the API stops working on figures nobody will see.
    const controller = new AbortController();
    onData?.(null);
    apiClient.instance
      .get<SalesReportData>("/api-pos/analytics/sales-report", {
        signal: controller.signal,
        params: {
          DateFrom: dateFrom || undefined,
          DateTo: dateTo || undefined,
          LocationId: locationId,
          Category: filters?.category || undefined,
          PaymentMethod: filters?.paymentMethod || undefined,
          CashierId: filters?.cashierId || undefined,
        },
      })
      .then(({ data }) => {
        if (cancelled) return;
        setResult({ key: requestKey, data });
        onData?.(data);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Failed to load the sales report:", err);
        const message = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
        setResult({ key: requestKey, data: null, error: message });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  if (isLoading) {
    return (
      <div role="status" aria-label="Loading sales report">
        <ReportSkeleton
          showOnlineSummary={!!afterKeyFigures}
          showBranches={!locationId}
          // Same rule as the API: periods up to 62 days trend by day.
          daily={!!dateFrom && (dateTo ? new Date(dateTo) : new Date()).getTime() - new Date(dateFrom).getTime() <= 62 * 86_400_000}
        />
      </div>
    );
  }

  if (failed || !data) {
    return (
      <div className="rounded-2xl border border-border bg-card p-10 text-center">
        <p className="text-sm font-semibold text-foreground m-0">The sales report could not be loaded.</p>
        <p className="text-xs text-muted-foreground mt-1 m-0">{result?.error ?? "Check your connection and try again."}</p>
      </div>
    );
  }

  const cur = data.current;
  const prev = data.previous ?? undefined;
  const showBranches = data.byBranch.length > 1 || !locationId;
  const generated = new Date(data.generatedAt).toLocaleString("en-PH", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  let n = 0;
  const next = () => ++n;

  const summaryRows: { label: string; current: number; previous?: number; kind: "money" | "deduction" | "count"; strong?: boolean; subtotal?: boolean; indent?: boolean; detail?: boolean }[] = [
    { label: "Gross sales", current: cur.grossSales, previous: prev?.grossSales, kind: "money" },
    { label: "Less: Sales discounts (Senior Citizen / PWD)", current: cur.discounts, previous: prev?.discounts, kind: "deduction", indent: true },
    { label: "Less: Sales returns (approved refunds)", current: cur.returns, previous: prev?.returns, kind: "deduction", indent: true },
    ...(cur.returnsOfEarlierSales || prev?.returnsOfEarlierSales
      ? [{ label: "Includes: refunds of sales from earlier periods", current: cur.returnsOfEarlierSales ?? 0, previous: prev ? prev.returnsOfEarlierSales ?? 0 : undefined, kind: "deduction" as const, detail: true }]
      : []),
    { label: "Net sales", current: cur.netSales, previous: prev?.netSales, kind: "money", strong: true },
    { label: "Other income: forfeited deposits", current: cur.forfeitedDeposits ?? 0, previous: prev ? prev.forfeitedDeposits ?? 0 : undefined, kind: "money", indent: true },
    { label: "Other income: kept change (misc.)", current: cur.keptChange ?? 0, previous: prev ? prev.keptChange ?? 0 : undefined, kind: "money", indent: true },
    { label: "Net sales and other income", current: cur.netSalesAndOtherIncome ?? cur.netSales, previous: prev ? prev.netSalesAndOtherIncome ?? prev.netSales : undefined, kind: "money", subtotal: true },
  ];
  // An average with no transactions to divide by is unavailable, not zero.
  const avgSale = (t?: SalesTotals) => (t && t.transactions > 0 ? t.averageTransaction : undefined);
  const avgUnits = (t?: SalesTotals) => (t && t.transactions > 0 && t.averageUnitsPerTransaction != null ? t.averageUnitsPerTransaction : undefined);
  const statRows: { label: string; current?: number; previous?: number; money: boolean; decimals?: boolean; goodWhen?: GoodWhen; hasPrevious?: boolean }[] = [
    { label: "Number of transactions", current: cur.transactions, previous: prev?.transactions, money: false },
    { label: "Units sold", current: cur.unitsSold, previous: prev?.unitsSold, money: false },
    { label: "Refunds approved", current: cur.refundCount, previous: prev?.refundCount, money: false, goodWhen: "down" },
    { label: "Units lost (stock losses)", current: cur.unitsLost ?? 0, previous: prev?.unitsLost, money: false, goodWhen: "down" },
    { label: "Average sale value (₱ per transaction)", current: avgSale(cur), previous: avgSale(prev), money: true, hasPrevious: !!prev },
    { label: "Average units per transaction", current: avgUnits(cur), previous: avgUnits(prev), money: false, decimals: true, hasPrevious: !!prev },
  ];
  const statText = (r: (typeof statRows)[number], v?: number, isPrevious = false) =>
    v === undefined
      ? isPrevious && !r.hasPrevious ? "—" : "Unavailable"
      : r.money ? peso(v) : r.decimals ? v.toFixed(2) : count(v);

  const productTotals = data.byProduct.reduce(
    (t, p) => ({
      unitsSold: t.unitsSold + p.unitsSold,
      unitsReturned: t.unitsReturned + p.unitsReturned,
      netSales: t.netSales + p.netSales,
      unitsLost: t.unitsLost + (p.unitsLost ?? 0),
    }),
    { unitsSold: 0, unitsReturned: 0, netSales: 0, unitsLost: 0 }
  );
  const hasLosses = (cur.systemLosses ?? 0) > 0;
  const hasOtherIncome = (cur.otherIncome ?? 0) !== 0;
  const lossReasons = data.byLossReason ?? [];
  const lossGroups = groupLosses(lossReasons);
  const payable = data.pendingRefunds;

  return (
    <ReportPrintFrame title="Sales Report" periodLabel={periodLabel} branchLabel={branchLabel}>
          <div className="space-y-6 print:space-y-5">
            {/* On paper the shared details strip replaces this letterhead, under the running header. */}
            <ReportDetailsStrip
              items={[
                ["Branch", branchLabel],
                ["Compared with", data.previousFrom ? formatPeriod(data.previousFrom, data.previousTo) : "—"],
                ["Prepared by", preparedBy || "—"],
                ["Generated", generated],
              ]}
            />
            <section className="rounded-2xl border border-border bg-card overflow-hidden print:hidden">
              <div className="h-1.5 bg-primary" />
              <div className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-end justify-between gap-5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wider text-primary m-0">{COMPANY_NAME}</p>
                  <h2 className="text-xl font-bold tracking-tight text-foreground mt-1 mb-0">Sales Report</h2>
                  <p className="text-sm text-muted-foreground mt-1 m-0">For the period {periodLabel}</p>
                </div>
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-3 text-sm m-0">
                  {[
                    ["Branch", branchLabel],
                    ["Compared with", data.previousFrom ? formatPeriod(data.previousFrom, data.previousTo) : "—"],
                    ["Prepared by", preparedBy || "—"],
                    ["Generated", generated],
                  ].map(([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{k}</dt>
                      <dd className="m-0 mt-0.5 font-medium text-foreground">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </section>

            {/* Key figures */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 break-inside-avoid print:grid-cols-4 print:gap-3">
              <KeyFigure label="Net sales" value={peso(cur.netSales)} current={cur.netSales} previous={prev?.netSales} />
              <KeyFigure label="Transactions" value={count(cur.transactions)} current={cur.transactions} previous={prev?.transactions} money={false} />
              <KeyFigure
                label="Average sale value"
                value={cur.transactions > 0 ? peso(cur.averageTransaction) : "Unavailable"}
                current={cur.averageTransaction}
                previous={prev && prev.transactions > 0 && cur.transactions > 0 ? prev.averageTransaction : undefined}
              />
              <KeyFigure label="Units sold" value={count(cur.unitsSold)} current={cur.unitsSold} previous={prev?.unitsSold} money={false} />
            </div>

            {afterKeyFigures}

            <Section
              number={next()}
              title="Sales summary"
              subtitle={data.previousFrom ? `This period against ${formatPeriod(data.previousFrom, data.previousTo)}` : "This period; there is no earlier period to compare with"}
            >
              <TableFrame minWidth={680}>
                <thead>
                  <tr className="border-b border-border bg-muted/30">
                    <th className={cn(TH, "w-[36%]")}>Particulars</th>
                    <th className={cn(TH, "!text-right")}>This period</th>
                    <th className={cn(TH, "!text-right")}>Previous period</th>
                    <th className={cn(TH, "!text-right")}>Change</th>
                    <th className={cn(TH, "!text-right")}>% Change</th>
                  </tr>
                </thead>
                <tbody>
                  {summaryRows.map((r) => {
                    const fmt = (v?: number) => (v === undefined ? "—" : r.kind === "deduction" ? deduction(v) : peso(v));
                    // Sign and arrow follow the line itself; a deduction that falls is good for the business.
                    const goodWhen: GoodWhen = r.kind === "deduction" ? "down" : "up";
                    return (
                      <tr
                        key={r.label}
                        className={cn(
                          r.strong
                            ? "border-t-2 border-border bg-primary/5 font-bold text-foreground"
                            : r.subtotal
                              ? "border-t border-b border-border font-semibold text-foreground"
                              : TR
                        )}
                      >
                        <td
                          className={cn(
                            TD,
                            r.indent && "pl-9",
                            r.detail && "pl-16 text-xs",
                            r.strong || r.subtotal ? "text-foreground" : "text-muted-foreground font-medium"
                          )}
                        >
                          {r.label}
                        </td>
                        <td className={cn(TD, NUM, r.strong && "underline decoration-double underline-offset-4", r.detail && "text-xs text-muted-foreground")}>{fmt(r.current)}</td>
                        <td className={cn(TD, NUM, "text-muted-foreground", r.detail && "text-xs")}>{fmt(r.previous)}</td>
                        {/* An "Includes:" line only explains the line above, so it shows no change of its own. */}
                        <td className={cn(TD, NUM, r.detail && "text-xs")}>
                          {r.detail ? <span className="text-muted-foreground">—</span> : <ChangeText current={r.current} previous={r.previous} goodWhen={goodWhen} />}
                        </td>
                        <td className={cn(TD, NUM, r.detail && "text-xs")}>
                          {r.detail ? <span className="text-muted-foreground">—</span> : <PercentChange current={r.current} previous={r.previous} goodWhen={goodWhen} />}
                        </td>
                      </tr>
                    );
                  })}
                  <tr>
                    <td colSpan={5} className="px-5 pt-5 pb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground border-t border-border">
                      Sales statistics
                    </td>
                  </tr>
                  {statRows.map((r) => (
                    <tr key={r.label} className={TR}>
                      <td className={cn(TD, "text-muted-foreground font-medium")}>{r.label}</td>
                      <td className={cn(TD, NUM, r.current === undefined ? "text-muted-foreground italic" : "text-foreground")}>{statText(r, r.current)}</td>
                      <td className={cn(TD, NUM, "text-muted-foreground")}>
                        {r.previous === undefined && !r.hasPrevious ? "—" : statText(r, r.previous, true)}
                      </td>
                      <td className={cn(TD, NUM)}>
                        {r.current === undefined || r.decimals ? <span className="text-muted-foreground">—</span> : <ChangeText current={r.current} previous={r.previous} money={r.money} goodWhen={r.goodWhen} />}
                      </td>
                      <td className={cn(TD, NUM)}>
                        {r.current === undefined ? <span className="text-muted-foreground">—</span> : <PercentChange current={r.current} previous={r.previous} goodWhen={r.goodWhen} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableFrame>
            </Section>

            {payable && (
              <Section
                number={next()}
                title="Refund requests pending"
                subtitle={`Requests waiting for a manager's decision as of ${manilaDate(payable.asOf, { month: "long", day: "numeric", year: "numeric" })}. Not deducted from sales until approved.`}
              >
                <PendingRefundsTable payable={payable} />
              </Section>
            )}

            <Section
              number={next()}
              title={data.trendGranularity === "day" ? "Daily net sales" : "Monthly net sales"}
              subtitle="Net sales over the period; hover a bar for the figure"
              className="print:hidden"
            >
              <TrendChart data={data} />
            </Section>

            {showBranches && (
              <Section number={next()} title="Sales by branch" subtitle="Where the period's sales were made">
                <BreakdownTable heading="Branch" lines={data.byBranch} total={cur} detailed />
              </Section>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 print:grid-cols-2 print:gap-5">
              <Section number={next()} title="Sales by channel" subtitle="Store/Walk-in, Bazaar and Institutional orders">
                {/* Pie on screen; the table carries the same figures on paper. */}
                <div className="print:hidden"><SharePie lines={data.byChannel} total={cur} /></div>
                <div className="hidden print:block">
                  <BreakdownTable heading="Channel" lines={data.byChannel} total={cur} detailed={false} />
                </div>
              </Section>
              <Section number={next()} title="Sales by payment method" subtitle="How customers paid">
                <div className="print:hidden"><SharePie lines={data.byPaymentMethod} total={cur} colors={PAYMENT_COLORS} /></div>
                <div className="hidden print:block">
                  <BreakdownTable heading="Payment method" lines={data.byPaymentMethod} total={cur} detailed={false} />
                </div>
              </Section>
            </div>

            <Section number={next()} title="Sales by product" subtitle="Each product variation, ranked by net sales; sales mix is its share of gross sales">
              {data.byProduct.length === 0 ? (
                <Empty>No products sold in this period.</Empty>
              ) : (
                <TableFrame minWidth={hasLosses ? 940 : 860}>
                  <thead>
                    <tr className="border-b border-border bg-muted/30">
                      <th className={TH}>SKU</th>
                      <th className={TH}>Product</th>
                      <th className={cn(TH, "!text-right")}>Units sold</th>
                      <th className={cn(TH, "!text-right")}>Returned</th>
                      {hasLosses && <th className={cn(TH, "!text-right")}>Written off</th>}
                      <th className={cn(TH, "!text-right")}>Avg price</th>
                      <th className={cn(TH, "!text-right")}>Net sales</th>
                      <th className={cn(TH, "!text-right")}>Sales mix</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byProduct.map((p) => {
                      const parsed = parseVariationName(p.variationName);
                      const variant = [parsed.packaging, parsed.size].filter(Boolean).join(" · ");
                      return (
                        <tr key={`${p.sku}|${p.productName}|${p.variationName}`} className={TR}>
                          <td className={cn(TD, "font-mono text-xs text-muted-foreground whitespace-nowrap")}>{p.sku || parsed.sku || "—"}</td>
                          <td className={TD}>
                            <span className="font-medium text-foreground">{p.productName}</span>
                            {variant && <span className="block text-xs text-muted-foreground mt-0.5">{variant}</span>}
                          </td>
                          <td className={cn(TD, NUM)}>{count(p.unitsSold)}</td>
                          <td className={cn(TD, NUM, "text-muted-foreground")}>{p.unitsReturned ? count(p.unitsReturned) : "—"}</td>
                          {hasLosses && <td className={cn(TD, NUM, "text-muted-foreground")}>{p.unitsLost ? count(p.unitsLost) : "—"}</td>}
                          <td className={cn(TD, NUM, "text-muted-foreground")}>{p.unitsSold ? peso(p.averageUnitPrice) : "—"}</td>
                          <td className={cn(TD, NUM, "font-semibold text-foreground")}>{peso(p.netSales)}</td>
                          <td className={cn(TD, NUM, "text-muted-foreground")}>{pct(p.share)}</td>
                        </tr>
                      );
                    })}
                    <tr className={TOTAL_ROW}>
                      <td className={TD} colSpan={2}>Total</td>
                      <td className={cn(TD, NUM)}>{count(productTotals.unitsSold)}</td>
                      <td className={cn(TD, NUM)}>{productTotals.unitsReturned ? count(productTotals.unitsReturned) : "—"}</td>
                      {hasLosses && <td className={cn(TD, NUM)}>{productTotals.unitsLost ? count(productTotals.unitsLost) : "—"}</td>}
                      <td className={cn(TD, NUM)}>{cur.unitsSold ? peso((cur.grossSales - cur.discounts) / cur.unitsSold) : "—"}</td>
                      <td className={cn(TD, NUM)}>{peso(productTotals.netSales)}</td>
                      <td className={cn(TD, NUM)}>{cur.grossSales ? "100.0%" : "—"}</td>
                    </tr>
                  </tbody>
                </TableFrame>
              )}
            </Section>

            <Section
              number={next()}
              title="Stock losses (at selling price)"
              subtitle="Stock that can no longer be sold, by where the loss came from. Disclosed only: not deducted from sales"
            >
              {lossReasons.length === 0 ? (
                <Empty>No stock was written off in this period.</Empty>
              ) : (
                <TableFrame minWidth={620}>
                  <thead>
                    <tr className="border-b border-border bg-muted/30">
                      <th className={TH}>Source / reason</th>
                      <th className={cn(TH, "!text-right")}>Losses recorded</th>
                      <th className={cn(TH, "!text-right")}>Units written off</th>
                      <th className={cn(TH, "!text-right")}>Value at selling price</th>
                      <th className={cn(TH, "!text-right")}>% of losses</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lossGroups.map((g) => (
                      <Fragment key={g.source}>
                        <tr className="border-b border-border bg-muted/20">
                          <td className={cn(TD, "font-semibold text-foreground")}>{g.source}</td>
                          <td className={cn(TD, NUM, "font-semibold text-foreground")}>{count(g.lossCount)}</td>
                          <td className={cn(TD, NUM, "font-semibold text-foreground")}>{count(g.unitsLost)}</td>
                          <td className={cn(TD, NUM, "font-semibold text-foreground")}>{peso(g.systemLosses)}</td>
                          <td className={cn(TD, NUM, "font-semibold text-foreground")}>{pct(g.share)}</td>
                        </tr>
                        {g.lines.map((l) => (
                          <tr key={`${g.source}|${l.label}`} className={TR}>
                            <td className={cn(TD, "pl-9 text-muted-foreground")}>{l.label}</td>
                            <td className={cn(TD, NUM, "text-muted-foreground")}>{count(l.lossCount)}</td>
                            <td className={cn(TD, NUM, "text-muted-foreground")}>{count(l.unitsLost)}</td>
                            <td className={cn(TD, NUM, "text-muted-foreground")}>{peso(l.systemLosses)}</td>
                            <td className={cn(TD, NUM, "text-muted-foreground")}>{pct(l.share)}</td>
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                    <tr className={TOTAL_ROW}>
                      <td className={TD}>Total</td>
                      <td className={cn(TD, NUM)}>{count(cur.lossCount)}</td>
                      <td className={cn(TD, NUM)}>{count(cur.unitsLost)}</td>
                      <td className={cn(TD, NUM)}>{peso(cur.systemLosses)}</td>
                      <td className={cn(TD, NUM)}>100.0%</td>
                    </tr>
                  </tbody>
                </TableFrame>
              )}
            </Section>

            <Section
              number={next()}
              title={data.trendGranularity === "day" ? "Daily sales" : "Monthly sales"}
              subtitle="Sales by completion date; returns by the date the refund was approved"
            >
              {data.trend.length === 0 ? (
                <Empty>No sales in this period.</Empty>
              ) : (
                <TableFrame minWidth={760 + (hasLosses ? 120 : 0) + (hasOtherIncome ? 120 : 0)}>
                  <thead>
                    <tr className="border-b border-border bg-muted/30">
                      <th className={TH}>{data.trendGranularity === "day" ? "Date" : "Month"}</th>
                      <th className={cn(TH, "!text-right")}>Transactions</th>
                      <th className={cn(TH, "!text-right")}>Units</th>
                      <th className={cn(TH, "!text-right")}>Gross sales</th>
                      <th className={cn(TH, "!text-right")}>Discounts</th>
                      <th className={cn(TH, "!text-right")}>Returns</th>
                      <th className={cn(TH, "!text-right")}>Net sales</th>
                      {hasOtherIncome && <th className={cn(TH, "!text-right")}>Other income</th>}
                      {hasLosses && <th className={cn(TH, "!text-right")}>Stock losses</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {data.trend.map((d) => {
                      const idle = gross(d) === 0 && d.returns === 0 && !d.otherIncome;
                      const dash = <span className="text-muted-foreground/60">—</span>;
                      return (
                        <tr key={d.label} className={cn(TR, idle && "text-muted-foreground")}>
                          <td className={cn(TD, "font-medium text-muted-foreground whitespace-nowrap")}>{trendLabel(d.label, data.trendGranularity)}</td>
                          <td className={cn(TD, NUM)}>{d.transactions ? count(d.transactions) : dash}</td>
                          <td className={cn(TD, NUM)}>{d.unitsSold ? count(d.unitsSold) : dash}</td>
                          <td className={cn(TD, NUM)}>{gross(d) ? peso(gross(d)) : dash}</td>
                          <td className={cn(TD, NUM)}>{d.discounts ? deduction(d.discounts) : dash}</td>
                          <td className={cn(TD, NUM)}>{netReturns(d) ? returnsCell(d) : dash}</td>
                          <td className={cn(TD, NUM, !idle && "font-semibold text-foreground")}>{idle ? dash : peso(d.netSales)}</td>
                          {hasOtherIncome && <td className={cn(TD, NUM)}>{d.otherIncome ? peso(d.otherIncome) : dash}</td>}
                          {hasLosses && <td className={cn(TD, NUM)}>{d.systemLosses ? peso(d.systemLosses) : dash}</td>}
                        </tr>
                      );
                    })}
                    <tr className={TOTAL_ROW}>
                      <td className={TD}>Total</td>
                      <td className={cn(TD, NUM)}>{count(cur.transactions)}</td>
                      <td className={cn(TD, NUM)}>{count(cur.unitsSold)}</td>
                      <td className={cn(TD, NUM)}>{peso(gross(cur))}</td>
                      <td className={cn(TD, NUM)}>{deduction(cur.discounts)}</td>
                      <td className={cn(TD, NUM)}>{returnsCell(cur)}</td>
                      <td className={cn(TD, NUM)}>{peso(cur.netSales)}</td>
                      {hasOtherIncome && <td className={cn(TD, NUM)}>{peso(cur.otherIncome)}</td>}
                      {hasLosses && <td className={cn(TD, NUM)}>{peso(cur.systemLosses)}</td>}
                    </tr>
                  </tbody>
                </TableFrame>
              )}
            </Section>

            <ReportNotes notes={SALES_REPORT_NOTES} preparedBy={preparedBy} signature={signature} />
          </div>
    </ReportPrintFrame>
  );
}

/** The whole report as an Excel workbook, section by section, with columns sized to fit. */
export function salesReportXlsx(data: SalesReportData, meta: SalesReportMeta): Blob {
  const rows: Row[] = [];
  const blank = () => rows.push([]);
  const money = (v: number): Cell => ({ v, s: "money" });
  const less = (v: number): Cell => ({ v: v === 0 ? 0 : -v, s: "money" });
  const share = (v: number): Cell => ({ v, s: "percent" });
  const header = (...labels: string[]): Row => labels.map((v) => ({ v, s: "header" as const }));
  // Section titles are outlined bands across their table's width.
  const section = (title: string, width: number) => rows.push([{ v: title, s: "section", span: width }]);
  // Header details: outlined label, with the value merged across two columns.
  const detail = (label: string, value: string) => rows.push([{ v: label, s: "label" }, { v: value, s: "meta", span: 2 }]);
  const prev = data.previous;

  rows.push([{ v: `${COMPANY_NAME} — Sales Report`, s: "title" }]);
  detail("Period", meta.periodLabel);
  detail("Branch", meta.branchLabel);
  if (data.previousFrom) detail("Compared with", formatPeriod(data.previousFrom, data.previousTo));
  detail("Prepared by", meta.preparedBy || "—");
  detail(
    "Generated",
    new Date(data.generatedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" })
  );
  blank();

  section("Sales summary", 3);
  rows.push(header("Particulars", "This period", "Previous period"));
  rows.push(["Gross sales", money(data.current.grossSales), prev ? money(prev.grossSales) : null]);
  rows.push(["Less: Sales discounts (Senior Citizen / PWD)", less(data.current.discounts), prev ? less(prev.discounts) : null]);
  rows.push(["Less: Sales returns (approved refunds)", less(data.current.returns), prev ? less(prev.returns) : null]);
  if (data.current.returnsOfEarlierSales || prev?.returnsOfEarlierSales)
    rows.push(["        Includes: refunds of sales from earlier periods", less(data.current.returnsOfEarlierSales ?? 0), prev ? less(prev.returnsOfEarlierSales ?? 0) : null]);
  rows.push([
    { v: "Net sales", s: "totalLabel" },
    { v: data.current.netSales, s: "totalMoney" },
    prev ? { v: prev.netSales, s: "totalMoney" } : { v: null, s: "totalMoney" },
  ]);
  rows.push(["Other income: forfeited deposits", money(data.current.forfeitedDeposits ?? 0), prev ? money(prev.forfeitedDeposits ?? 0) : null]);
  rows.push(["Other income: kept change (misc.)", money(data.current.keptChange ?? 0), prev ? money(prev.keptChange ?? 0) : null]);
  rows.push([
    { v: "Net sales and other income", s: "totalLabel" },
    { v: data.current.netSalesAndOtherIncome ?? data.current.netSales, s: "totalMoney" },
    prev ? { v: prev.netSalesAndOtherIncome ?? prev.netSales, s: "totalMoney" } : { v: null, s: "totalMoney" },
  ]);
  rows.push(["Number of transactions", data.current.transactions, prev?.transactions ?? null]);
  rows.push(["Units sold", data.current.unitsSold, prev?.unitsSold ?? null]);
  rows.push(["Refunds approved", data.current.refundCount, prev?.refundCount ?? null]);
  rows.push(["Units lost (stock losses)", data.current.unitsLost ?? 0, prev?.unitsLost ?? null]);
  // Unavailable, not zero, when there is no transaction to divide by.
  const avg = (t: SalesTotals): Cell => (t.transactions > 0 ? money(t.averageTransaction) : "Unavailable");
  const units = (t: SalesTotals): Cell => (t.transactions > 0 && t.averageUnitsPerTransaction != null ? t.averageUnitsPerTransaction.toFixed(2) : "Unavailable");
  rows.push(["Average sale value", avg(data.current), prev ? avg(prev) : null]);
  rows.push(["Average units per transaction", units(data.current), prev ? units(prev) : null]);
  blank();

  const rp = data.pendingRefunds;
  if (rp) {
    section("Refund requests pending (not deducted from sales)", 3);
    rows.push(header("Particulars", "Amount", ""));
    rows.push(["Pending at the start of the period", money(rp.opening), null]);
    rows.push(["Add: Refund requests filed", money(rp.newRequests), null]);
    rows.push(["Less: Approved (recorded as sales returns)", less(rp.approved), null]);
    rows.push(["Less: Rejected (sale stands)", less(rp.rejected), null]);
    rows.push([{ v: "Pending at the end of the period", s: "totalLabel" }, { v: rp.closing, s: "totalMoney" }, { v: null, s: "totalMoney" }]);
    if (rp.openRequests.length > 0) {
      blank();
      section("Refund requests still open", 6);
      rows.push(header("Order", "Branch", "Requested", "Days open", "Reason", "Amount"));
      rp.openRequests.forEach((r) =>
        rows.push([
          r.orderNumber,
          r.branch,
          new Date(r.requestedAt).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium" }),
          r.daysOpen,
          r.reason,
          money(r.amount),
        ])
      );
    }
    blank();
  }

  const breakdown = (title: string, heading: string, lines: SalesLine[]) => {
    section(title, 8);
    rows.push(header(heading, "Transactions", "Gross sales", "Discounts", "Returns", "Net sales", "% of net", "Other income"));
    lines.forEach((l) =>
      rows.push([l.label, l.transactions, money(l.grossSales), less(l.discounts), less(netReturns(l)), money(l.netSales), share(l.share), money(l.otherIncome ?? 0)])
    );
    const c = data.current;
    rows.push([
      { v: "Total", s: "totalLabel" },
      { v: c.transactions, s: "totalCount" },
      { v: c.grossSales, s: "totalMoney" },
      { v: c.discounts ? -c.discounts : 0, s: "totalMoney" },
      { v: -netReturns(c), s: "totalMoney" },
      { v: c.netSales, s: "totalMoney" },
      { v: c.netSales !== 0 ? 100 : null, s: "totalPercent" },
      { v: c.otherIncome ?? 0, s: "totalMoney" },
    ]);
    blank();
  };
  breakdown("Sales by branch", "Branch", data.byBranch);
  breakdown("Sales by channel", "Channel", data.byChannel);
  breakdown("Sales by payment method", "Payment method", data.byPaymentMethod);

  section("Sales by product", 13);
  rows.push(header("SKU", "Product", "Variation", "Units sold", "Units returned", "Average price", "Gross sales", "Discounts", "Returns", "Net sales", "Sales mix", "Units lost", "Stock losses (at selling price)"));
  data.byProduct.forEach((p) => {
    const parsed = parseVariationName(p.variationName);
    rows.push([
      p.sku || parsed.sku,
      p.productName,
      [parsed.packaging, parsed.size].filter(Boolean).join(" · ") || p.variationName,
      p.unitsSold,
      p.unitsReturned,
      p.unitsSold ? money(p.averageUnitPrice) : null,
      money(p.grossSales),
      less(p.discounts),
      less(netReturns(p)),
      money(p.netSales),
      share(p.share),
      p.unitsLost ?? 0,
      money(p.systemLosses ?? 0),
    ]);
  });
  const t = data.byProduct.reduce(
    (a, p) => ({ sold: a.sold + p.unitsSold, returned: a.returned + p.unitsReturned, gross: a.gross + p.grossSales, disc: a.disc + p.discounts, ret: a.ret + netReturns(p), net: a.net + p.netSales }),
    { sold: 0, returned: 0, gross: 0, disc: 0, ret: 0, net: 0 }
  );
  rows.push([
    { v: "Total", s: "totalLabel" },
    { v: "", s: "totalLabel" },
    { v: "", s: "totalLabel" },
    { v: t.sold, s: "totalCount" },
    { v: t.returned, s: "totalCount" },
    { v: t.sold ? (t.gross - t.disc) / t.sold : null, s: "totalMoney" },
    { v: t.gross, s: "totalMoney" },
    { v: t.disc ? -t.disc : 0, s: "totalMoney" },
    { v: -t.ret, s: "totalMoney" },
    { v: t.net, s: "totalMoney" },
    { v: t.gross ? 100 : null, s: "totalPercent" },
    { v: data.current.unitsLost ?? 0, s: "totalCount" },
    { v: data.current.systemLosses ?? 0, s: "totalMoney" },
  ]);
  blank();

  section("Stock losses (at selling price, not deducted from sales)", 5);
  rows.push(header("Source / reason", "Losses recorded", "Units written off", "Value at selling price", "% of losses"));
  groupLosses(data.byLossReason ?? []).forEach((g) => {
    rows.push([{ v: g.source, s: "totalLabel" }, { v: g.lossCount, s: "totalCount" }, { v: g.unitsLost, s: "totalCount" }, { v: g.systemLosses, s: "totalMoney" }, { v: g.share, s: "totalPercent" }]);
    g.lines.forEach((l) => rows.push([`    ${l.label}`, l.lossCount, l.unitsLost, money(l.systemLosses), share(l.share)]));
  });
  rows.push([
    { v: "Total", s: "totalLabel" },
    { v: data.current.lossCount ?? 0, s: "totalCount" },
    { v: data.current.unitsLost ?? 0, s: "totalCount" },
    { v: data.current.systemLosses ?? 0, s: "totalMoney" },
    { v: data.current.systemLosses ? 100 : null, s: "totalPercent" },
  ]);
  blank();

  const daily = data.trendGranularity === "day";
  section(daily ? "Daily sales" : "Monthly sales", 9);
  rows.push(header(daily ? "Date" : "Month", "Transactions", "Units", "Gross sales", "Discounts", "Returns", "Net sales", "Other income", "Stock losses"));
  data.trend.forEach((d) =>
    rows.push([
      // Real dates (not text) so the column sorts and filters as dates in Excel.
      daily ? { v: new Date(`${d.label}T00:00:00Z`), s: "date" } : trendLabel(d.label, "month"),
      d.transactions,
      d.unitsSold,
      money(gross(d)),
      less(d.discounts),
      less(netReturns(d)),
      money(d.netSales),
      money(d.otherIncome ?? 0),
      money(d.systemLosses ?? 0),
    ])
  );
  const c = data.current;
  rows.push([
    { v: "Total", s: "totalLabel" },
    { v: c.transactions, s: "totalCount" },
    { v: c.unitsSold, s: "totalCount" },
    { v: gross(c), s: "totalMoney" },
    { v: c.discounts ? -c.discounts : 0, s: "totalMoney" },
    { v: -netReturns(c), s: "totalMoney" },
    { v: c.netSales, s: "totalMoney" },
    { v: c.otherIncome ?? 0, s: "totalMoney" },
    { v: c.systemLosses ?? 0, s: "totalMoney" },
  ]);
  blank();

  section("Notes", 9);
  [
    "Amounts in Philippine pesos; amounts in parentheses are deductions or decreases.",
    "Net sales are gross sales less sales discounts and sales returns.",
    "Sales are recognised on the date the order was completed; returns on the date the refund was approved.",
    "Company policy: a refund request reduces sales only once approved. Requests waiting for a decision are disclosed under Refund requests pending, not deducted; a rejected request never changes sales.",
    "Senior/PWD sales made before the configured discount rule show a regular price and discount reconstructed from the price charged.",
    "Other income is non-refundable downpayments kept on cancelled orders (on the cancellation date) and change customers let the store keep (misc., on the sale date). It is not part of gross or net sales.",
    "Compared with the matching period: month-to-date with the same days of last month, a full month with the month before, other ranges with the days just before them.",
    "Stock losses are stock that can no longer be sold, at selling price: write-offs recorded by a manager, unsellable refunded goods (on the approval date) and units damaged on delivery (on the receiving date). They are disclosed only and never deducted from sales.",
    `${COMPANY_NAME} is not VAT-registered; no output VAT is included in these amounts.`,
  ].forEach((n, i) => rows.push([{ v: `${i + 1}. ${n}`, s: "note" }]));

  return buildXlsx("Sales Report", rows);
}
