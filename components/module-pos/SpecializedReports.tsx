"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Info } from "lucide-react";

import { cn } from "@/lib/utils";
import { apiClient } from "@/components/module-pos/api";
import { CustomSelect } from "@/components/module-pos/CustomSelect";
import { COMPANY_NAME, ReportDetailsStrip, ReportFigure, ReportPrintFrame } from "@/components/module-pos/ReportPrint";
import {
  BreakdownTable,
  Empty,
  NUM,
  Section,
  TableFrame,
  TD,
  TH,
  TOTAL_ROW,
  TR,
  count,
  deduction,
  formatPeriod,
  pct,
  peso,
  type SalesLine,
  type SalesLossLine,
  type SalesProductLine,
  type SalesTotals,
} from "@/components/module-pos/SalesReport";
import { buildXlsx, type Cell, type Row } from "@/components/module-pos/xlsx";
import { SpecializedReportSkeleton, type SpecializedReportSkeletonKey } from "@/components/shared/PageSkeleton";
import { isGeneralManager, isManager, isSuperUser } from "@/lib/portal/roles";

// ── Which reports exist and who opens them (the API enforces the same rules) ──

export type ReportKey =
  | "daily-sales"
  | "sales-summary"
  | "product-performance"
  | "inventory"
  | "employee-performance"
  | "exceptions"
  | "overview";

export const REPORTS: { key: ReportKey; label: string; description: string }[] = [
  { key: "daily-sales", label: "Daily Sales", description: "One branch's business day: sales, tender, the drawer count and staff activity." },
  { key: "sales-summary", label: "Sales Summary", description: "Company sales for a period, compared with the period before." },
  { key: "product-performance", label: "Product Performance", description: "What sold, what didn't, and what each product earned." },
  { key: "inventory", label: "Inventory", description: "Stock on hand, what moved in the period, and recorded losses." },
  { key: "employee-performance", label: "Employee Performance", description: "Sales and transactions credited to each employee." },
  { key: "exceptions", label: "Discounts, Voids & Refunds", description: "Every discount, void, cancellation and refund, with who asked and who approved." },
  { key: "overview", label: "Retail Overview", description: "The main findings from every report, with the actions they call for." },
];

/**
 * The Retail Overview is turned off for now: it is slow to build. It stays in the menu as unavailable,
 * is never requested, and the API refuses it too (Reports:RetailOverviewEnabled). Set both to turn it back on.
 */
export const RETAIL_OVERVIEW_ENABLED = false;

/** Whether a report can be opened at all right now. */
export const reportEnabled = (key: ReportKey) => key !== "overview" || RETAIL_OVERVIEW_ENABLED;

export const reportLabel = (key: ReportKey) => REPORTS.find((r) => r.key === key)?.label ?? key;

/**
 * The reports a role may open, in menu order: everyone with the Sales Report gets Daily Sales and the
 * Sales Summary; Managers, the General Manager and the Owner get the management reports; only the
 * General Manager and the Owner get Employee Performance.
 */
export function reportsForRole(role: string | undefined): ReportKey[] {
  const seesEmployees = isSuperUser(role) || isGeneralManager(role);
  const managerLevel = seesEmployees || isManager(role);
  return REPORTS.map((r) => r.key).filter((key) =>
    key === "daily-sales" || key === "sales-summary"
      ? true
      : key === "employee-performance"
        ? seesEmployees
        : managerLevel,
  );
}

// ── API shapes ──

export interface ReportScope {
  report: string;
  title: string;
  periodFrom: string | null;
  periodTo: string | null;
  businessDate?: string | null;
  snapshotAt?: string | null;
  generatedAt: string;
  locationId?: number | null;
  branchLabel: string;
  units: string;
  dateBasis?: string | null;
  limitations: string[];
  /** Identifies these figures; a signed submission quotes it. */
  fingerprint?: string;
}

/** The notes that print with a report and appear in its sign dialog. */
export function scopeNotes(scope: ReportScope): string[] {
  return [scope.units, ...(scope.dateBasis ? [scope.dateBasis] : []), ...scope.limitations];
}

export interface DrawerShift {
  entryId: number;
  locationId: number;
  branch: string;
  businessDate: string;
  openedBy: string;
  openedAt: string;
  openingCash: number;
  cashTendered: number;
  changeGiven: number;
  keptChange: number;
  cashSales: number;
  cashRefunds: number;
  nonCashReceipts: number;
  expectedCash: number;
  countedCash: number | null;
  variance: number | null;
  status: string;
  autoClosed: boolean;
  countedBy?: string | null;
  countedAt?: string | null;
  closeNotes?: string | null;
}

export interface DrawerSection {
  shifts: DrawerShift[];
  totalVariance: number | null;
  awaitingCount: number;
}

export interface EmployeeRow {
  staffId: number;
  employee: string;
  branch: string;
  sales: number;
  returns: number;
  netSales: number;
  transactions: number;
  averageTransaction: number | null;
  hoursWorked: number | null;
  upsells: number | null;
  rank: number;
}

export interface UnattributedSales {
  sales: number;
  returns: number;
  netSales: number;
  transactions: number;
}

export interface StaffActivity {
  detail: "summary" | "employee";
  staffWithSales: number;
  transactions: number;
  employees?: EmployeeRow[] | null;
  unattributed?: UnattributedSales | null;
}

export interface DailySalesData {
  scope: ReportScope;
  totals: SalesTotals;
  byCategory: SalesLine[];
  topProducts: SalesProductLine[];
  byTender: SalesLine[];
  drawer: DrawerSection | null;
  staff: StaffActivity;
}

export interface ProductRow {
  variationId: number;
  sku: string;
  productName: string;
  variationName: string;
  category: string;
  unitsSold: number;
  unitsReturned: number;
  grossSales: number;
  discounts: number;
  returns: number;
  netSales: number;
  cogs: number | null;
  grossProfit: number | null;
  grossMarginPercent: number | null;
  marginNote?: string | null;
  onHand: number | null;
  stockedNoSales: boolean;
}

export interface ProductTotals {
  products: number;
  unitsSold: number;
  unitsReturned: number;
  netSales: number;
  cogs: number | null;
  grossProfit: number | null;
  grossMarginPercent: number | null;
  costCoveragePercent: number;
  productsMissingCost: number;
  stockedNoSales: number;
}

export interface ProductPerformanceData {
  scope: ReportScope;
  rows: ProductRow[];
  topSellers: ProductRow[];
  slowMovers: ProductRow[];
  highMargin: ProductRow[];
  lowMargin: ProductRow[];
  totals: ProductTotals;
}

export interface InventoryRow {
  locationId: number;
  branch: string;
  variationId: number;
  sku: string;
  productName: string;
  variationName: string;
  category: string;
  onHand: number;
  minThreshold: number;
  stockStatus: string;
  unitsSold: number;
  transfersIn: number;
  deliveriesIn: number;
  returnsToStock: number;
  adjustments: number;
  unitsLost: number;
  lossValue: number;
  lossesByReason: SalesLossLine[];
}

export interface InventoryTotals {
  skus: number;
  onHand: number;
  outOfStock: number;
  lowStock: number;
  unitsSold: number;
  transfersIn: number;
  deliveriesIn: number;
  returnsToStock: number;
  unitsLost: number;
  lossValue: number;
  periodCogs: number | null;
}

export interface InventoryData {
  scope: ReportScope;
  rows: InventoryRow[];
  lossesByReason: SalesLossLine[];
  totals: InventoryTotals;
}

export interface EmployeePerformanceData {
  scope: ReportScope;
  rows: EmployeeRow[];
  unattributed: UnattributedSales;
  totalNetSales: number;
  totalTransactions: number;
}

export interface ExceptionSummary {
  eventType: string;
  status: string;
  count: number;
  amount: number;
}

export interface ExceptionEvent {
  key: string;
  eventType: string;
  orderId: number;
  orderNumber: string;
  branch: string;
  locationId?: number | null;
  occurredAt: string;
  requestedAt?: string | null;
  decidedAt?: string | null;
  amount: number;
  reason: string;
  status: string;
  initiatedBy: string;
  approvedBy?: string | null;
  partial?: boolean | null;
  detail?: string | null;
}

export interface ExceptionsData {
  scope: ReportScope;
  summary: ExceptionSummary[];
  events: ExceptionEvent[];
  approvedReturns: number;
  /** The filters the figures were read with (null for all). */
  eventType?: string | null;
  status?: string | null;
}

export interface OverviewAction {
  kind: string;
  title: string;
  branch: string;
  reference: string;
  value: number | null;
  valueLabel?: string | null;
  report: ReportKey;
  businessDate?: string | null;
  locationId?: number | null;
}

export interface OverviewData {
  scope: ReportScope;
  current: SalesTotals;
  previous: SalesTotals | null;
  byChannel: SalesLine[];
  byPaymentMethod: SalesLine[];
  byCategory: SalesLine[];
  pendingRefunds: number;
  profit: ProductTotals;
  inventory: InventoryTotals;
  exceptions: ExceptionSummary[];
  drawer: DrawerSection | null;
  staff: StaffActivity;
  actions: OverviewAction[];
}

export interface ReportOptions {
  categories: string[];
  paymentMethods: string[];
  cashiers?: { staffId: number; name: string }[] | null;
  reports: ReportKey[];
}

export type SpecializedReportData =
  | { key: "daily-sales"; data: DailySalesData }
  | { key: "product-performance"; data: ProductPerformanceData }
  | { key: "inventory"; data: InventoryData }
  | { key: "employee-performance"; data: EmployeePerformanceData }
  | { key: "exceptions"; data: ExceptionsData }
  | { key: "overview"; data: OverviewData };

// ── Loading ──

type Load<T> =
  | { state: "loading" }
  | { state: "failed"; message: string }
  | { state: "ready"; data: T };

/**
 * Loads one report. The result remembers which request it answers, so changing the branch or period
 * shows the loading state at once and never the previous branch's figures (or drill-downs).
 */
export function useReport<T>(path: string, params: Record<string, string | number | undefined>, onData?: (data: T | null) => void): Load<T> {
  const key = `${path}?${JSON.stringify(params)}`;
  const [result, setResult] = useState<{ key: string; load: Load<T> } | null>(null);

  useEffect(() => {
    let cancelled = false;
    onData?.(null);
    apiClient.instance
      .get<T>(path, { params })
      .then(({ data }) => {
        if (cancelled) return;
        setResult({ key, load: { state: "ready", data } });
        onData?.(data);
      })
      .catch((err) => {
        if (cancelled) return;
        const response = (err as { response?: { status?: number; data?: { message?: string } } })?.response;
        const message =
          response?.data?.message ??
          (response?.status === 403 ? "You don't have access to this report for this branch." : "Check your connection and try again.");
        setResult({ key, load: { state: "failed", message } });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return result?.key === key ? result.load : { state: "loading" };
}

/** The report menu and Sales Summary filter choices for this viewer. */
export function useReportOptions(locationId: number | undefined) {
  const [options, setOptions] = useState<ReportOptions | null>(null);
  useEffect(() => {
    let cancelled = false;
    apiClient.instance
      .get<ReportOptions>("/api-pos/analytics/reports/options", { params: { locationId } })
      .then(({ data }) => !cancelled && setOptions(data))
      .catch(() => !cancelled && setOptions(null));
    return () => {
      cancelled = true;
    };
  }, [locationId]);
  return options;
}

// ── Shared pieces ──

const UNAVAILABLE = "Unavailable";
const moneyOrUnavailable = (v: number | null | undefined) => (v == null ? UNAVAILABLE : peso(v));
const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const businessDay = (ymd: string) =>
  new Date(`${ymd}T00:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", weekday: "short", month: "long", day: "numeric", year: "numeric" });

export function scopePeriodLabel(scope: ReportScope) {
  return scope.businessDate ? businessDay(scope.businessDate) : formatPeriod(scope.periodFrom, scope.periodTo);
}

function Unavailable({ title }: { title?: string }) {
  return (
    <span className="text-muted-foreground italic" title={title}>
      {UNAVAILABLE}
    </span>
  );
}

/** What the viewer's role adds to a report: the employee table and the cash drawer section. */
export interface ReportViewer {
  employees: boolean;
  drawer: boolean;
}

export function viewerFor(role: string | undefined): ReportViewer {
  const employees = isSuperUser(role) || isGeneralManager(role);
  return { employees, drawer: employees || isManager(role) };
}

/** The report's own layout while it loads (see SpecializedReportSkeleton). */
function ReportLoading({ label, report, viewer }: { label: string; report: SpecializedReportSkeletonKey; viewer?: ReportViewer }) {
  return (
    <div role="status" aria-label={`Loading ${label}`}>
      <SpecializedReportSkeleton report={report} employees={viewer?.employees} drawer={viewer?.drawer} />
    </div>
  );
}

function ReportFailed({ label, message }: { label: string; message: string }) {
  return (
    <div role="alert" className="rounded-2xl border border-border bg-card p-10 text-center">
      <p className="text-sm font-semibold text-foreground m-0">The {label} report could not be loaded.</p>
      <p className="text-xs text-muted-foreground mt-1 m-0">{message}</p>
    </div>
  );
}

/** Letterhead: report title, period (or business day / snapshot) and branch scope. */
function Letterhead({ scope, preparedBy, extra = [] }: { scope: ReportScope; preparedBy: string; extra?: [string, string][] }) {
  const items: [string, string][] = [
    ["Branch", scope.branchLabel],
    ...(scope.snapshotAt ? ([["Stock as of", dateTime(scope.snapshotAt)]] as [string, string][]) : []),
    ...extra,
    ["Prepared by", preparedBy || "—"],
    ["Generated", dateTime(scope.generatedAt)],
  ];
  return (
    <>
      <ReportDetailsStrip items={items} />
      <section className="rounded-2xl border border-border bg-card overflow-hidden print:hidden">
        <div className="h-1.5 bg-primary" />
        <div className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary m-0">{COMPANY_NAME}</p>
            <h2 className="text-xl font-bold tracking-tight text-foreground mt-1 mb-0">{scope.title}</h2>
            <p className="text-sm text-muted-foreground mt-1 m-0">
              {scope.businessDate ? "Business day" : "For the period"} {scopePeriodLabel(scope)}
            </p>
          </div>
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-3 text-sm m-0">
            {items.map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{k}</dt>
                <dd className="m-0 mt-0.5 font-medium text-foreground">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
    </>
  );
}

/** Units, the date each figure is filtered by, and the measures the POS can't provide. */
function AboutFigures({ scope }: { scope: ReportScope }) {
  return (
    <section className="rounded-2xl border border-border bg-muted/20 p-5 text-sm break-inside-avoid">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground m-0 mb-2">
        <Info className="h-4 w-4 text-primary" aria-hidden /> About these figures
      </h2>
      <ul className="m-0 pl-5 space-y-1 text-muted-foreground list-disc">
        <li>{scope.units}</li>
        {scope.dateBasis && <li>{scope.dateBasis}</li>}
        {scope.limitations.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </section>
  );
}

function FigureRow({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 break-inside-avoid print:grid-cols-4 print:gap-3">{children}</div>;
}

function DetailLink({ onClick, children }: { onClick?: () => void; children: ReactNode }) {
  if (!onClick) return null;
  return (
    <button type="button" onClick={onClick} className="text-xs font-semibold text-primary hover:underline print:hidden">
      {children} →
    </button>
  );
}

function SalesSummaryLines({ totals }: { totals: SalesTotals }) {
  const lines: { label: string; value: string; strong?: boolean; indent?: boolean }[] = [
    { label: "Gross sales", value: peso(totals.grossSales) },
    { label: "Less: Sales discounts (Senior Citizen / PWD)", value: deduction(totals.discounts), indent: true },
    { label: "Less: Sales returns (approved refunds)", value: deduction(totals.returns), indent: true },
    { label: "Net sales", value: peso(totals.netSales), strong: true },
    ...(totals.otherIncome ? [{ label: "Other income (not a sale)", value: peso(totals.otherIncome), indent: true }] : []),
  ];
  return (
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
  );
}

/** Variance as the Money Audit words it: short, over or balanced; "Awaiting count" before a count. */
export function varianceText(shift: Pick<DrawerShift, "variance" | "countedCash">) {
  if (shift.countedCash == null || shift.variance == null) return "Awaiting count";
  if (shift.variance === 0) return "Balanced";
  return shift.variance < 0 ? `${peso(-shift.variance)} short` : `${peso(shift.variance)} over`;
}

function DrawerTable({ drawer }: { drawer: DrawerSection }) {
  if (drawer.shifts.length === 0) return <Empty>No cash drawer was opened for this scope.</Empty>;
  return (
    <TableFrame minWidth={980}>
      <thead>
        <tr className="border-b border-border bg-muted/30">
          <th className={TH}>Shift</th>
          <th className={cn(TH, "!text-right")}>Opening cash</th>
          <th className={cn(TH, "!text-right")}>Cash tendered</th>
          <th className={cn(TH, "!text-right")}>Change given</th>
          <th className={cn(TH, "!text-right")}>Cash refunds</th>
          <th className={cn(TH, "!text-right")}>Expected cash</th>
          <th className={cn(TH, "!text-right")}>Counted cash</th>
          <th className={cn(TH, "!text-right")}>Variance</th>
          <th className={cn(TH, "!text-right")}>Non-cash receipts</th>
        </tr>
      </thead>
      <tbody>
        {drawer.shifts.map((s) => (
          <tr key={s.entryId} className={TR}>
            <td className={TD}>
              <span className="block font-medium text-foreground">{s.branch}</span>
              <span className="block text-xs text-muted-foreground">
                {businessDay(s.businessDate)} · opened by {s.openedBy}
                {s.countedBy ? ` · counted by ${s.countedBy}` : ""}
                {s.autoClosed ? " · closed by the system" : ""}
              </span>
              {s.closeNotes && <span className="block text-xs text-muted-foreground">Note: {s.closeNotes}</span>}
            </td>
            <td className={cn(TD, NUM)}>{peso(s.openingCash)}</td>
            <td className={cn(TD, NUM)}>{peso(s.cashTendered)}</td>
            <td className={cn(TD, NUM)}>{deduction(s.changeGiven)}</td>
            <td className={cn(TD, NUM)}>{deduction(s.cashRefunds)}</td>
            <td className={cn(TD, NUM, "font-semibold text-foreground")}>{peso(s.expectedCash)}</td>
            <td className={cn(TD, NUM)}>{s.countedCash == null ? <Unavailable title="No closing count yet" /> : peso(s.countedCash)}</td>
            <td
              className={cn(TD, NUM, "font-semibold")}
              style={{ color: s.variance == null || s.variance === 0 ? undefined : s.variance < 0 ? "var(--metric-negative)" : "var(--metric-positive)" }}
            >
              {varianceText(s)}
            </td>
            <td className={cn(TD, NUM, "text-muted-foreground")}>{peso(s.nonCashReceipts)}</td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  );
}

function EmployeeTable({ rows, unattributed, total }: { rows: EmployeeRow[]; unattributed?: UnattributedSales | null; total?: { netSales: number; transactions: number } }) {
  if (rows.length === 0 && !unattributed?.transactions && !unattributed?.netSales) return <Empty>No sales in this period.</Empty>;
  return (
    <TableFrame minWidth={980}>
      <thead>
        <tr className="border-b border-border bg-muted/30">
          <th className={cn(TH, "!text-right")}>Rank</th>
          <th className={TH}>Employee</th>
          <th className={TH}>Branch</th>
          <th className={cn(TH, "!text-right")}>Sales</th>
          <th className={cn(TH, "!text-right")}>Returns</th>
          <th className={cn(TH, "!text-right")}>Net sales</th>
          <th className={cn(TH, "!text-right")}>Transactions</th>
          <th className={cn(TH, "!text-right")}>Avg transaction</th>
          <th className={cn(TH, "!text-right")}>Hours worked</th>
          <th className={cn(TH, "!text-right")}>Upsells</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={`${r.staffId}|${r.branch}`} className={TR}>
            <td className={cn(TD, NUM, "text-muted-foreground")}>{r.rank}</td>
            <td className={cn(TD, "font-medium text-foreground")}>{r.employee}</td>
            <td className={cn(TD, "text-muted-foreground")}>{r.branch}</td>
            <td className={cn(TD, NUM)}>{peso(r.sales)}</td>
            <td className={cn(TD, NUM)}>{deduction(r.returns)}</td>
            <td className={cn(TD, NUM, "font-semibold text-foreground")}>{peso(r.netSales)}</td>
            <td className={cn(TD, NUM)}>{count(r.transactions)}</td>
            <td className={cn(TD, NUM)}>{r.averageTransaction == null ? <Unavailable /> : peso(r.averageTransaction)}</td>
            <td className={cn(TD, NUM)}>{r.hoursWorked == null ? <Unavailable title="No shift this employee both opened and counted" /> : r.hoursWorked.toFixed(1)}</td>
            <td className={cn(TD, NUM)}>{r.upsells == null ? <Unavailable title="The POS doesn't record upsells" /> : count(r.upsells)}</td>
          </tr>
        ))}
        {unattributed && (
          <tr className={TR}>
            <td className={cn(TD, NUM, "text-muted-foreground")}>—</td>
            <td className={cn(TD, "italic text-muted-foreground")} colSpan={2}>Unattributed (no employee recorded on the sale)</td>
            <td className={cn(TD, NUM)}>{peso(unattributed.sales)}</td>
            <td className={cn(TD, NUM)}>{deduction(unattributed.returns)}</td>
            <td className={cn(TD, NUM, "font-semibold text-foreground")}>{peso(unattributed.netSales)}</td>
            <td className={cn(TD, NUM)}>{count(unattributed.transactions)}</td>
            <td className={TD} colSpan={3} />
          </tr>
        )}
        {total && (
          <tr className={TOTAL_ROW}>
            <td className={TD} colSpan={5}>Total (agrees with the Sales Summary&apos;s net sales)</td>
            <td className={cn(TD, NUM)}>{peso(total.netSales)}</td>
            <td className={cn(TD, NUM)}>{count(total.transactions)}</td>
            <td className={TD} colSpan={3} />
          </tr>
        )}
      </tbody>
    </TableFrame>
  );
}

function StaffSection({ staff }: { staff: StaffActivity }) {
  if (staff.detail === "employee" && staff.employees) {
    const total = {
      netSales: staff.employees.reduce((s, r) => s + r.netSales, 0) + (staff.unattributed?.netSales ?? 0),
      transactions: staff.employees.reduce((s, r) => s + r.transactions, 0) + (staff.unattributed?.transactions ?? 0),
    };
    return <EmployeeTable rows={staff.employees} unattributed={staff.unattributed} total={total} />;
  }
  return (
    <dl className="grid grid-cols-2 gap-4 m-0 text-sm">
      <div className="rounded-xl border border-border bg-muted/30 p-4">
        <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Staff who rang up sales</dt>
        <dd className="m-0 mt-1 text-lg font-bold text-foreground tabular-nums">{count(staff.staffWithSales)}</dd>
      </div>
      <div className="rounded-xl border border-border bg-muted/30 p-4">
        <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Transactions</dt>
        <dd className="m-0 mt-1 text-lg font-bold text-foreground tabular-nums">{count(staff.transactions)}</dd>
      </div>
      <p className="col-span-2 text-xs text-muted-foreground m-0">Each employee&apos;s figures are in the General Manager&apos;s Employee Performance report.</p>
    </dl>
  );
}

const avgOrUnavailable = (t: SalesTotals) => (t.transactions > 0 ? peso(t.averageTransaction) : UNAVAILABLE);

// ── Daily Sales ──

export function DailySalesReport({ date, locationId, preparedBy, onData, viewer }: { date: string; locationId?: number; preparedBy: string; onData?: (d: DailySalesData | null) => void; viewer?: ReportViewer }) {
  const load = useReport<DailySalesData>("/api-pos/analytics/reports/daily-sales", { date: date || undefined, locationId }, onData);
  if (load.state === "loading") return <ReportLoading label="Daily Sales" report="daily-sales" viewer={viewer} />;
  if (load.state === "failed") return <ReportFailed label="Daily Sales" message={load.message} />;
  const d = load.data;
  const t = d.totals;
  let n = 0;
  const next = () => ++n;
  return (
    <ReportPrintFrame title="Daily Sales" periodLabel={scopePeriodLabel(d.scope)} branchLabel={d.scope.branchLabel}>
      <div className="space-y-6 print:space-y-5">
        <Letterhead scope={d.scope} preparedBy={preparedBy} />
        <FigureRow>
          <ReportFigure label="Net sales" value={peso(t.netSales)} />
          <ReportFigure label="Transactions" value={count(t.transactions)} />
          <ReportFigure label="Average sale value" value={avgOrUnavailable(t)} />
          <ReportFigure label="Units sold" value={count(t.unitsSold)} />
        </FigureRow>
        {t.transactions === 0 && t.returns === 0 && (
          <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground m-0">
            No sales were completed at this branch on this business day.
          </p>
        )}
        <Section number={next()} title="Sales" subtitle="Gross sales less discounts and approved returns">
          <SalesSummaryLines totals={t} />
        </Section>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 print:grid-cols-2 print:gap-5">
          <Section number={next()} title="Sales by category">
            <BreakdownTable heading="Category" lines={d.byCategory} total={t} detailed={false} />
          </Section>
          <Section number={next()} title="Tender" subtitle="By the payment method the POS recorded on each sale">
            <BreakdownTable heading="Payment method" lines={d.byTender} total={t} detailed={false} />
          </Section>
        </div>
        <Section number={next()} title="Top five products" subtitle="Best sellers by units">
          {d.topProducts.length === 0 ? (
            <Empty>No products were sold on this business day.</Empty>
          ) : (
            <TableFrame minWidth={560}>
              <thead>
                <tr className="border-b border-border bg-muted/30">
                  <th className={TH}>Product</th>
                  <th className={cn(TH, "!text-right")}>Units sold</th>
                  <th className={cn(TH, "!text-right")}>Net sales</th>
                </tr>
              </thead>
              <tbody>
                {d.topProducts.map((p) => (
                  <tr key={`${p.sku}|${p.productName}|${p.variationName}`} className={TR}>
                    <td className={TD}>
                      <span className="block font-medium text-foreground">{p.productName}</span>
                      <span className="block text-xs text-muted-foreground">{[p.sku, p.variationName].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td className={cn(TD, NUM)}>{count(p.unitsSold)}</td>
                    <td className={cn(TD, NUM, "font-semibold text-foreground")}>{peso(p.netSales)}</td>
                  </tr>
                ))}
              </tbody>
            </TableFrame>
          )}
        </Section>
        {d.drawer && (
          <Section
            number={next()}
            title="Cash drawer"
            subtitle="Expected cash = opening cash + cash tendered − change given − cash refunds. GCash and other wallet receipts don't go into the drawer."
          >
            <DrawerTable drawer={d.drawer} />
          </Section>
        )}
        <Section number={next()} title="Staff activity">
          <StaffSection staff={d.staff} />
        </Section>
        <AboutFigures scope={d.scope} />
      </div>
    </ReportPrintFrame>
  );
}

// ── Product Performance ──

function ProductTable({ rows, empty }: { rows: ProductRow[]; empty: string }) {
  if (rows.length === 0) return <Empty>{empty}</Empty>;
  return (
    <TableFrame minWidth={1100}>
      <thead>
        <tr className="border-b border-border bg-muted/30">
          <th className={TH}>Product</th>
          <th className={TH}>Category</th>
          <th className={cn(TH, "!text-right")}>Sold</th>
          <th className={cn(TH, "!text-right")}>Returned</th>
          <th className={cn(TH, "!text-right")}>Net sales</th>
          <th className={cn(TH, "!text-right")}>COGS</th>
          <th className={cn(TH, "!text-right")}>Gross profit</th>
          <th className={cn(TH, "!text-right")}>Gross margin</th>
          <th className={cn(TH, "!text-right")}>On hand</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.variationId} className={TR}>
            <td className={TD}>
              <span className="block font-medium text-foreground">{r.productName}</span>
              <span className="block text-xs text-muted-foreground">
                {[r.sku, r.variationName].filter(Boolean).join(" · ")}
                {r.stockedNoSales && <span className="ml-1.5 rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary">No sales</span>}
              </span>
            </td>
            <td className={cn(TD, "text-muted-foreground")}>{r.category}</td>
            <td className={cn(TD, NUM)}>{count(r.unitsSold)}</td>
            <td className={cn(TD, NUM)}>{count(r.unitsReturned)}</td>
            <td className={cn(TD, NUM, "font-semibold text-foreground")}>{peso(r.netSales)}</td>
            <td className={cn(TD, NUM)}>{r.cogs == null ? <Unavailable title={r.marginNote ?? undefined} /> : peso(r.cogs)}</td>
            <td className={cn(TD, NUM)}>{r.grossProfit == null ? <Unavailable title={r.marginNote ?? undefined} /> : peso(r.grossProfit)}</td>
            <td className={cn(TD, NUM)}>{r.grossMarginPercent == null ? <Unavailable title={r.marginNote ?? undefined} /> : pct(r.grossMarginPercent)}</td>
            <td className={cn(TD, NUM, "text-muted-foreground")}>{r.onHand == null ? "—" : count(r.onHand)}</td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  );
}

export function ProductPerformanceReport({ dateFrom, dateTo, locationId, preparedBy, onData }: PeriodProps & { onData?: (d: ProductPerformanceData | null) => void }) {
  const load = useReport<ProductPerformanceData>("/api-pos/analytics/reports/product-performance", { dateFrom, dateTo, locationId }, onData);
  if (load.state === "loading") return <ReportLoading label="Product Performance" report="product-performance" />;
  if (load.state === "failed") return <ReportFailed label="Product Performance" message={load.message} />;
  const d = load.data;
  const t = d.totals;
  let n = 0;
  const next = () => ++n;
  return (
    <ReportPrintFrame title="Product Performance" periodLabel={scopePeriodLabel(d.scope)} branchLabel={d.scope.branchLabel} orientation="landscape">
      <div className="space-y-6 print:space-y-5">
        <Letterhead scope={d.scope} preparedBy={preparedBy} />
        <FigureRow>
          <ReportFigure label="Net sales" value={peso(t.netSales)} />
          <ReportFigure label="Units sold" value={count(t.unitsSold)} />
          <ReportFigure label="Gross margin" value={t.grossMarginPercent == null ? UNAVAILABLE : pct(t.grossMarginPercent)}>
            <p className="text-xs text-muted-foreground m-0">Cost known for {pct(t.costCoveragePercent)} of net sales</p>
          </ReportFigure>
          <ReportFigure label="Stocked, no sales" value={count(t.stockedNoSales)} />
        </FigureRow>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 print:grid-cols-1">
          <Section number={next()} title="Top sellers" subtitle="By units sold">
            <ProductTable rows={d.topSellers} empty="Nothing sold in this period." />
          </Section>
          <Section number={next()} title="Slow movers" subtitle="Stocked products with the fewest units sold">
            <ProductTable rows={d.slowMovers} empty="No stocked products in this scope." />
          </Section>
        </div>
        <Section number={next()} title="Margin ranking" subtitle="Products whose gross margin is available">
          {d.highMargin.length === 0 ? (
            <Empty>No product has an available margin yet ({count(t.productsMissingCost)} sold products have no historical cost), so none are ranked.</Empty>
          ) : (
            <ProductTable rows={d.highMargin} empty="" />
          )}
        </Section>
        <Section number={next()} title="All products" subtitle="Best net sales first; stocked products with no sales included">
          <ProductTable rows={d.rows} empty="No products sold or stocked in this scope." />
        </Section>
        <AboutFigures scope={d.scope} />
      </div>
    </ReportPrintFrame>
  );
}

// ── Inventory ──

interface PeriodProps {
  dateFrom?: string;
  dateTo?: string;
  locationId?: number;
  preparedBy: string;
}

function LossTable({ lines }: { lines: SalesLossLine[] }) {
  if (lines.length === 0) return <Empty>No stock losses were recorded in this period.</Empty>;
  return (
    <TableFrame minWidth={620}>
      <thead>
        <tr className="border-b border-border bg-muted/30">
          <th className={TH}>Source</th>
          <th className={TH}>Reason</th>
          <th className={cn(TH, "!text-right")}>Records</th>
          <th className={cn(TH, "!text-right")}>Units lost</th>
          <th className={cn(TH, "!text-right")}>Value (selling price)</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={`${l.source}|${l.label}`} className={TR}>
            <td className={cn(TD, "text-muted-foreground")}>{l.source}</td>
            <td className={cn(TD, "font-medium text-foreground")}>{l.label}</td>
            <td className={cn(TD, NUM)}>{count(l.lossCount)}</td>
            <td className={cn(TD, NUM)}>{count(l.unitsLost)}</td>
            <td className={cn(TD, NUM, "font-semibold text-foreground")}>{peso(l.systemLosses)}</td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  );
}

export function InventoryReport({ dateFrom, dateTo, locationId, preparedBy, onData }: PeriodProps & { onData?: (d: InventoryData | null) => void }) {
  const load = useReport<InventoryData>("/api-pos/analytics/reports/inventory", { dateFrom, dateTo, locationId }, onData);
  const [status, setStatus] = useState("All");
  if (load.state === "loading") return <ReportLoading label="Inventory" report="inventory" />;
  if (load.state === "failed") return <ReportFailed label="Inventory" message={load.message} />;
  const d = load.data;
  const t = d.totals;
  const rows = status === "All" ? d.rows : d.rows.filter((r) => r.stockStatus === status);
  let n = 0;
  const next = () => ++n;
  return (
    <ReportPrintFrame title="Inventory" periodLabel={scopePeriodLabel(d.scope)} branchLabel={d.scope.branchLabel} orientation="landscape">
      <div className="space-y-6 print:space-y-5">
        <Letterhead scope={d.scope} preparedBy={preparedBy} />
        <FigureRow>
          <ReportFigure label="Units on hand" value={count(t.onHand)}>
            <p className="text-xs text-muted-foreground m-0">{count(t.skus)} SKUs, as of {d.scope.snapshotAt ? dateTime(d.scope.snapshotAt) : "now"}</p>
          </ReportFigure>
          <ReportFigure label="Out of stock" value={count(t.outOfStock)} />
          <ReportFigure label="Low stock" value={count(t.lowStock)} />
          <ReportFigure label="Recorded losses" value={peso(t.lossValue)}>
            <p className="text-xs text-muted-foreground m-0">{count(t.unitsLost)} units, at selling price</p>
          </ReportFigure>
        </FigureRow>
        <Section number={next()} title="Recorded shrinkage by reason" subtitle="Transfers, deliveries and approved returns are never counted as losses">
          <LossTable lines={d.lossesByReason} />
        </Section>
        <Section number={next()} title="Stock by branch and SKU" subtitle="Live on-hand balance, with what moved during the period">
          <div className="mb-4 w-[200px] print:hidden">
            <CustomSelect
              aria-label="Stock status"
              value={status}
              onChange={setStatus}
              options={["All", "Out of stock", "Low stock", "In stock"].map((v) => ({ value: v, label: v === "All" ? "All stock statuses" : v }))}
            />
          </div>
          {rows.length === 0 ? (
            <Empty>{d.rows.length === 0 ? "No stock is recorded for this scope." : "No SKUs with this stock status."}</Empty>
          ) : (
            <TableFrame minWidth={1240}>
              <thead>
                <tr className="border-b border-border bg-muted/30">
                  <th className={TH}>Branch</th>
                  <th className={TH}>Product</th>
                  <th className={cn(TH, "!text-right")}>On hand</th>
                  <th className={TH}>Status</th>
                  <th className={cn(TH, "!text-right")}>Sold</th>
                  <th className={cn(TH, "!text-right")}>Transfers in</th>
                  <th className={cn(TH, "!text-right")}>Deliveries in</th>
                  <th className={cn(TH, "!text-right")}>Returns to stock</th>
                  <th className={cn(TH, "!text-right")}>Adjustments</th>
                  <th className={cn(TH, "!text-right")}>Units lost</th>
                  <th className={cn(TH, "!text-right")}>Loss value</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.locationId}|${r.variationId}`} className={TR}>
                    <td className={cn(TD, "text-muted-foreground")}>{r.branch}</td>
                    <td className={TD}>
                      <span className="block font-medium text-foreground">{r.productName}</span>
                      <span className="block text-xs text-muted-foreground">{[r.sku, r.variationName, r.category].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td className={cn(TD, NUM, "font-semibold text-foreground")}>{count(r.onHand)}</td>
                    <td className={TD}>
                      <span
                        className={cn(
                          "rounded-md px-2 py-0.5 text-xs font-semibold",
                          r.stockStatus === "Out of stock" ? "bg-destructive/10 text-destructive" : r.stockStatus === "Low stock" ? "bg-amber-500/10 text-amber-700" : "bg-muted text-muted-foreground",
                        )}
                      >
                        {r.stockStatus}
                      </span>
                    </td>
                    <td className={cn(TD, NUM)}>{count(r.unitsSold)}</td>
                    <td className={cn(TD, NUM)}>{count(r.transfersIn)}</td>
                    <td className={cn(TD, NUM)}>{count(r.deliveriesIn)}</td>
                    <td className={cn(TD, NUM)}>{count(r.returnsToStock)}</td>
                    <td className={cn(TD, NUM)}>{count(r.adjustments)}</td>
                    <td className={cn(TD, NUM)}>{count(r.unitsLost)}</td>
                    <td className={cn(TD, NUM)}>{r.lossValue ? peso(r.lossValue) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </TableFrame>
          )}
        </Section>
        <AboutFigures scope={d.scope} />
      </div>
    </ReportPrintFrame>
  );
}

// ── Employee Performance ──

export function EmployeePerformanceReport({ dateFrom, dateTo, locationId, preparedBy, onData }: PeriodProps & { onData?: (d: EmployeePerformanceData | null) => void }) {
  const load = useReport<EmployeePerformanceData>("/api-pos/analytics/reports/employee-performance", { dateFrom, dateTo, locationId }, onData);
  if (load.state === "loading") return <ReportLoading label="Employee Performance" report="employee-performance" />;
  if (load.state === "failed") return <ReportFailed label="Employee Performance" message={load.message} />;
  const d = load.data;
  const top = d.rows[0];
  return (
    <ReportPrintFrame title="Employee Performance" periodLabel={scopePeriodLabel(d.scope)} branchLabel={d.scope.branchLabel} orientation="landscape">
      <div className="space-y-6 print:space-y-5">
        <Letterhead scope={d.scope} preparedBy={preparedBy} />
        <FigureRow>
          <ReportFigure label="Net sales" value={peso(d.totalNetSales)} />
          <ReportFigure label="Transactions" value={count(d.totalTransactions)} />
          <ReportFigure label="Employees with sales" value={count(new Set(d.rows.map((r) => r.staffId)).size)} />
          <ReportFigure label="Unattributed net sales" value={peso(d.unattributed.netSales)} />
        </FigureRow>
        <Section number={1} title="Employees" subtitle={top ? `Ranked by net sales; ${top.employee} leads with ${peso(top.netSales)}` : "Ranked by net sales"}>
          <EmployeeTable rows={d.rows} unattributed={d.unattributed} total={{ netSales: d.totalNetSales, transactions: d.totalTransactions }} />
        </Section>
        <AboutFigures scope={d.scope} />
      </div>
    </ReportPrintFrame>
  );
}

// ── Discounts, Voids & Refunds ──

const EVENT_TYPES = ["Discount", "Void", "Cancellation", "Refund"];
const EVENT_STATUSES = ["Applied", "Pending", "Approved", "Rejected", "Cancelled"];

function ExceptionSummaryTable({ summary }: { summary: ExceptionSummary[] }) {
  if (summary.length === 0) return <Empty>No discounts, voids, cancellations or refunds in this period.</Empty>;
  return (
    <TableFrame minWidth={520}>
      <thead>
        <tr className="border-b border-border bg-muted/30">
          <th className={TH}>Event</th>
          <th className={TH}>Status</th>
          <th className={cn(TH, "!text-right")}>Count</th>
          <th className={cn(TH, "!text-right")}>Amount</th>
        </tr>
      </thead>
      <tbody>
        {summary.map((s) => (
          <tr key={`${s.eventType}|${s.status}`} className={TR}>
            <td className={cn(TD, "font-medium text-foreground")}>{s.eventType}</td>
            <td className={cn(TD, "text-muted-foreground")}>{s.status}</td>
            <td className={cn(TD, NUM)}>{count(s.count)}</td>
            <td className={cn(TD, NUM, "font-semibold text-foreground")}>{peso(s.amount)}</td>
          </tr>
        ))}
      </tbody>
    </TableFrame>
  );
}

export function ExceptionsReport({ dateFrom, dateTo, locationId, preparedBy, onData }: PeriodProps & { onData?: (d: ExceptionsData | null) => void }) {
  const [eventType, setEventType] = useState("All");
  const [status, setStatus] = useState("All");
  const [open, setOpen] = useState<string | null>(null);
  const load = useReport<ExceptionsData>(
    "/api-pos/analytics/reports/exceptions",
    { dateFrom, dateTo, locationId, eventType: eventType === "All" ? undefined : eventType, status: status === "All" ? undefined : status },
    onData,
  );
  const filters = (
    <div className="flex flex-wrap items-center gap-3 print:hidden">
      <div className="w-[200px]">
        <CustomSelect aria-label="Event type" value={eventType} onChange={setEventType} options={["All", ...EVENT_TYPES].map((v) => ({ value: v, label: v === "All" ? "All events" : v }))} />
      </div>
      <div className="w-[200px]">
        <CustomSelect aria-label="Status" value={status} onChange={setStatus} options={["All", ...EVENT_STATUSES].map((v) => ({ value: v, label: v === "All" ? "All statuses" : v }))} />
      </div>
    </div>
  );
  if (load.state === "loading") return <div className="space-y-4">{filters}<ReportLoading label="Discounts, Voids & Refunds" report="exceptions" /></div>;
  if (load.state === "failed") return <div className="space-y-4">{filters}<ReportFailed label="Discounts, Voids & Refunds" message={load.message} /></div>;
  const d = load.data;
  return (
    <ReportPrintFrame title="Discounts, Voids & Refunds" periodLabel={scopePeriodLabel(d.scope)} branchLabel={d.scope.branchLabel} orientation="landscape">
      <div className="space-y-6 print:space-y-5">
        <Letterhead scope={d.scope} preparedBy={preparedBy} />
        {filters}
        <FigureRow>
          {EVENT_TYPES.map((type) => {
            const lines = d.summary.filter((s) => s.eventType === type);
            return <ReportFigure key={type} label={type === "Discount" ? "Discounts" : `${type}s`} value={count(lines.reduce((s, l) => s + l.count, 0))}>
              <p className="text-xs text-muted-foreground m-0">{peso(lines.reduce((s, l) => s + l.amount, 0))}</p>
            </ReportFigure>;
          })}
        </FigureRow>
        <Section number={1} title="Summary" subtitle={`Approved refunds in the period: ${peso(d.approvedReturns)}, each request counted once (the Sales Summary's returns)`}>
          <ExceptionSummaryTable summary={d.summary} />
        </Section>
        <Section number={2} title="Events" subtitle="Select a row for its order, dates and the people involved">
          {d.events.length === 0 ? (
            <Empty>No events match these filters.</Empty>
          ) : (
            <TableFrame minWidth={1040}>
              <thead>
                <tr className="border-b border-border bg-muted/30">
                  <th className={TH} aria-label="Details" />
                  <th className={TH}>Date</th>
                  <th className={TH}>Event</th>
                  <th className={TH}>Order</th>
                  <th className={TH}>Branch</th>
                  <th className={TH}>Status</th>
                  <th className={TH}>Initiated by</th>
                  <th className={TH}>Approved by</th>
                  <th className={cn(TH, "!text-right")}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {d.events.map((e) => {
                  const expanded = open === e.key;
                  return (
                    <Fragment key={e.key}>
                      <tr className={cn(TR, "cursor-pointer")} onClick={() => setOpen(expanded ? null : e.key)} aria-expanded={expanded}>
                        <td className={cn(TD, "w-8 text-muted-foreground")}>{expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                        <td className={cn(TD, "whitespace-nowrap text-muted-foreground")}>{dateTime(e.occurredAt)}</td>
                        <td className={cn(TD, "font-medium text-foreground")}>{e.eventType}{e.partial ? " (partial)" : ""}</td>
                        <td className={cn(TD, "font-mono text-xs text-foreground whitespace-nowrap")}>{e.orderNumber}</td>
                        <td className={cn(TD, "text-muted-foreground")}>{e.branch}</td>
                        <td className={cn(TD, "text-muted-foreground")}>{e.status}</td>
                        <td className={TD}>{e.initiatedBy}</td>
                        <td className={TD}>{e.approvedBy ?? <span className="text-muted-foreground">—</span>}</td>
                        <td className={cn(TD, NUM, "font-semibold text-foreground")}>{peso(e.amount)}</td>
                      </tr>
                      {expanded && (
                        <tr className="border-b border-border bg-muted/20">
                          <td />
                          <td colSpan={8} className="px-5 py-3 text-sm">
                            <dl className="grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-2 m-0">
                              <div><dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Reason</dt><dd className="m-0">{e.reason || "—"}</dd></div>
                              <div><dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Requested</dt><dd className="m-0">{e.requestedAt ? dateTime(e.requestedAt) : "—"}</dd></div>
                              <div><dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Decided</dt><dd className="m-0">{e.decidedAt ? dateTime(e.decidedAt) : e.status === "Pending" ? "Waiting for a manager" : "—"}</dd></div>
                              <div><dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Scope</dt><dd className="m-0">{e.partial == null ? "—" : e.partial ? "Part of the order" : "Whole order"}</dd></div>
                              {e.detail && <div className="col-span-2 lg:col-span-4 text-muted-foreground">{e.detail}</div>}
                            </dl>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </TableFrame>
          )}
        </Section>
        <AboutFigures scope={d.scope} />
      </div>
    </ReportPrintFrame>
  );
}

// ── Retail Overview ──

export interface DrillDown {
  report: ReportKey;
  businessDate?: string | null;
  locationId?: number | null;
}

export function RetailOverviewReport({ dateFrom, dateTo, locationId, preparedBy, onData, onOpen, viewer }: PeriodProps & { onData?: (d: OverviewData | null) => void; onOpen?: (target: DrillDown) => void; viewer?: ReportViewer }) {
  const load = useReport<OverviewData>("/api-pos/analytics/reports/overview", { dateFrom, dateTo, locationId }, onData);
  if (load.state === "loading") return <ReportLoading label="Retail Overview" report="overview" viewer={viewer} />;
  if (load.state === "failed") return <ReportFailed label="Retail Overview" message={load.message} />;
  const d = load.data;
  const cur = d.current;
  const open = (report: ReportKey) => (onOpen ? () => onOpen({ report, locationId }) : undefined);
  const flaggedShifts = d.drawer?.shifts.filter((s) => s.countedCash == null || (s.variance ?? 0) !== 0) ?? [];
  let n = 0;
  const next = () => ++n;
  return (
    <ReportPrintFrame title="Retail Overview" periodLabel={scopePeriodLabel(d.scope)} branchLabel={d.scope.branchLabel} orientation="landscape">
      <div className="space-y-6 print:space-y-5">
        <Letterhead scope={d.scope} preparedBy={preparedBy} />
        <FigureRow>
          <ReportFigure label="Net sales" value={peso(cur.netSales)}>
            <p className="text-xs text-muted-foreground m-0">{d.previous ? `Previous period ${peso(d.previous.netSales)}` : "No earlier period to compare"}</p>
          </ReportFigure>
          <ReportFigure label="Transactions" value={count(cur.transactions)} />
          <ReportFigure label="Average sale value" value={avgOrUnavailable(cur)} />
          <ReportFigure label="Refunds pending" value={peso(d.pendingRefunds)}>
            <p className="text-xs text-muted-foreground m-0">Disclosed, not deducted</p>
          </ReportFigure>
        </FigureRow>

        <Section number={next()} title="Actions" subtitle="Findings to verify, with the branch, reference and value behind each">
          {d.actions.length === 0 ? (
            <Empty>Nothing needs attention for this scope.</Empty>
          ) : (
            <ul className="m-0 p-0 list-none divide-y divide-border rounded-xl border border-border">
              {d.actions.map((a, i) => (
                <li key={`${a.kind}|${a.reference}|${i}`} className="flex flex-col sm:flex-row sm:items-center gap-2 px-4 py-3 text-sm">
                  <div className="flex-1 min-w-0">
                    <p className="m-0 font-medium text-foreground">{a.title}</p>
                    <p className="m-0 text-xs text-muted-foreground">{a.branch} · {a.reference}</p>
                  </div>
                  {a.value != null && (
                    <p className="m-0 text-right tabular-nums">
                      <span className="block font-semibold text-foreground">{a.kind.startsWith("drawer") || a.kind === "refund-waiting" ? peso(Math.abs(a.value)) : count(a.value)}</span>
                      {a.valueLabel && <span className="block text-xs text-muted-foreground">{a.valueLabel}</span>}
                    </p>
                  )}
                  {onOpen && (
                    <button
                      type="button"
                      className="text-xs font-semibold text-primary hover:underline print:hidden sm:ml-4"
                      onClick={() => onOpen({ report: a.report, businessDate: a.businessDate, locationId: a.locationId ?? locationId })}
                    >
                      Open {reportLabel(a.report)} →
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section number={next()} title="Sales breakdown" subtitle="By channel, payment method and category">
          <div className="space-y-5">
            <BreakdownTable heading="Channel" lines={d.byChannel} total={cur} detailed={false} />
            <BreakdownTable heading="Payment method" lines={d.byPaymentMethod} total={cur} detailed={false} />
            <BreakdownTable heading="Category" lines={d.byCategory} total={cur} detailed={false} />
            <DetailLink onClick={open("sales-summary")}>Open the Sales Summary</DetailLink>
          </div>
        </Section>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 print:grid-cols-2 print:gap-5">
          <Section number={next()} title="Profit and discounts">
            <dl className="grid grid-cols-2 gap-3 m-0 text-sm">
              {([
                ["Gross sales", peso(cur.grossSales)],
                ["Discounts", deduction(cur.discounts)],
                ["Net sales", peso(d.profit.netSales)],
                ["Cost of goods sold", moneyOrUnavailable(d.profit.cogs)],
                ["Gross profit", moneyOrUnavailable(d.profit.grossProfit)],
                ["Gross margin", d.profit.grossMarginPercent == null ? UNAVAILABLE : pct(d.profit.grossMarginPercent)],
              ] as [string, string][]).map(([k, v]) => (
                <div key={k} className="rounded-xl border border-border bg-muted/30 p-3">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{k}</dt>
                  <dd className={cn("m-0 mt-0.5 font-semibold tabular-nums", v === UNAVAILABLE ? "italic text-muted-foreground" : "text-foreground")}>{v}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-3"><DetailLink onClick={open("product-performance")}>Open Product Performance</DetailLink></div>
          </Section>
          <Section number={next()} title="Inventory exceptions">
            <dl className="grid grid-cols-2 gap-3 m-0 text-sm">
              {([
                ["Out of stock", count(d.inventory.outOfStock)],
                ["Low stock", count(d.inventory.lowStock)],
                ["Stocked, no sales", count(d.profit.stockedNoSales)],
                ["Recorded losses", `${peso(d.inventory.lossValue)} (${count(d.inventory.unitsLost)} units)`],
              ] as [string, string][]).map(([k, v]) => (
                <div key={k} className="rounded-xl border border-border bg-muted/30 p-3">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{k}</dt>
                  <dd className="m-0 mt-0.5 font-semibold tabular-nums text-foreground">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-3"><DetailLink onClick={open("inventory")}>Open Inventory</DetailLink></div>
          </Section>
        </div>

        <Section number={next()} title="Discounts, voids and refunds">
          <ExceptionSummaryTable summary={d.exceptions} />
          <div className="mt-3"><DetailLink onClick={open("exceptions")}>Open Discounts, Voids &amp; Refunds</DetailLink></div>
        </Section>

        {d.drawer && (
          <Section number={next()} title="Store activity: cash drawers" subtitle="Shifts that were short, over, or never counted">
            {flaggedShifts.length === 0 ? (
              <Empty>{d.drawer.shifts.length === 0 ? "No cash drawer was opened in this period." : "Every drawer in this period balanced."}</Empty>
            ) : (
              <DrawerTable drawer={{ ...d.drawer, shifts: flaggedShifts }} />
            )}
          </Section>
        )}

        <Section number={next()} title="Staff activity">
          <StaffSection staff={d.staff} />
          {d.staff.detail === "employee" && (
            <div className="mt-3"><DetailLink onClick={open("employee-performance")}>Open Employee Performance</DetailLink></div>
          )}
        </Section>

        <AboutFigures scope={d.scope} />
      </div>
    </ReportPrintFrame>
  );
}

// ── Excel exports ──

export function specializedReportXlsx(report: SpecializedReportData, preparedBy: string): Blob {
  const rows: Row[] = [];
  const money = (v: number | null | undefined): Cell => (v == null ? UNAVAILABLE : { v, s: "money" });
  const header = (...labels: string[]): Row => labels.map((v) => ({ v, s: "header" as const }));
  const section = (title: string, width: number) => {
    rows.push([]);
    rows.push([{ v: title, s: "section", span: width }]);
  };
  const scope = report.data.scope;
  rows.push([{ v: `${COMPANY_NAME} — ${scope.title}`, s: "title" }]);
  rows.push([{ v: scope.businessDate ? "Business day" : "Period", s: "label" }, { v: scopePeriodLabel(scope), s: "meta", span: 2 }]);
  rows.push([{ v: "Branch", s: "label" }, { v: scope.branchLabel, s: "meta", span: 2 }]);
  if (scope.snapshotAt) rows.push([{ v: "Stock as of", s: "label" }, { v: dateTime(scope.snapshotAt), s: "meta", span: 2 }]);
  rows.push([{ v: "Prepared by", s: "label" }, { v: preparedBy || "—", s: "meta", span: 2 }]);
  rows.push([{ v: "Generated", s: "label" }, { v: dateTime(scope.generatedAt), s: "meta", span: 2 }]);

  const lines = (title: string, heading: string, ls: SalesLine[]) => {
    section(title, 3);
    rows.push(header(heading, "Transactions", "Net sales"));
    ls.forEach((l) => rows.push([l.label, l.transactions, money(l.netSales)]));
  };
  const employees = (es: EmployeeRow[], un?: UnattributedSales | null) => {
    rows.push(header("Rank", "Employee", "Branch", "Sales", "Returns", "Net sales", "Transactions", "Avg transaction", "Hours worked", "Upsells"));
    es.forEach((e) =>
      rows.push([e.rank, e.employee, e.branch, money(e.sales), money(-e.returns), money(e.netSales), e.transactions, money(e.averageTransaction), e.hoursWorked ?? UNAVAILABLE, e.upsells ?? UNAVAILABLE]),
    );
    if (un) rows.push(["", "Unattributed", "", money(un.sales), money(-un.returns), money(un.netSales), un.transactions]);
  };
  const drawer = (dr: DrawerSection) => {
    section("Cash drawer", 9);
    rows.push(header("Branch", "Business day", "Opened by", "Opening cash", "Cash tendered", "Change given", "Cash refunds", "Expected cash", "Counted cash", "Variance"));
    dr.shifts.forEach((s) =>
      rows.push([s.branch, s.businessDate, s.openedBy, money(s.openingCash), money(s.cashTendered), money(-s.changeGiven), money(-s.cashRefunds), money(s.expectedCash), s.countedCash == null ? "Awaiting count" : money(s.countedCash), s.variance == null ? "Awaiting count" : money(s.variance)]),
    );
  };

  switch (report.key) {
    case "daily-sales": {
      const d = report.data;
      section("Sales", 2);
      rows.push(["Gross sales", money(d.totals.grossSales)]);
      rows.push(["Less: Sales discounts", money(-d.totals.discounts)]);
      rows.push(["Less: Sales returns", money(-d.totals.returns)]);
      rows.push([{ v: "Net sales", s: "totalLabel" }, { v: d.totals.netSales, s: "totalMoney" }]);
      rows.push(["Transactions", d.totals.transactions]);
      rows.push(["Average sale value", d.totals.transactions > 0 ? money(d.totals.averageTransaction) : UNAVAILABLE]);
      lines("Sales by category", "Category", d.byCategory);
      lines("Tender", "Payment method", d.byTender);
      section("Top five products", 3);
      rows.push(header("Product", "Units sold", "Net sales"));
      d.topProducts.forEach((p) => rows.push([`${p.productName} ${p.variationName}`.trim(), p.unitsSold, money(p.netSales)]));
      if (d.drawer) drawer(d.drawer);
      section("Staff activity", 3);
      if (d.staff.employees) employees(d.staff.employees, d.staff.unattributed);
      else rows.push(["Staff who rang up sales", d.staff.staffWithSales], ["Transactions", d.staff.transactions]);
      break;
    }
    case "product-performance": {
      const d = report.data;
      section("Products", 11);
      rows.push(header("SKU", "Product", "Variation", "Category", "Units sold", "Units returned", "Net sales", "COGS", "Gross profit", "Gross margin %", "On hand"));
      d.rows.forEach((r) =>
        rows.push([r.sku, r.productName, r.variationName, r.category, r.unitsSold, r.unitsReturned, money(r.netSales), money(r.cogs), money(r.grossProfit), r.grossMarginPercent == null ? UNAVAILABLE : { v: r.grossMarginPercent, s: "percent" }, r.onHand ?? "—"]),
      );
      rows.push([{ v: "Total", s: "totalLabel" }, "", "", "", { v: d.totals.unitsSold, s: "totalCount" }, { v: d.totals.unitsReturned, s: "totalCount" }, { v: d.totals.netSales, s: "totalMoney" }, money(d.totals.cogs), money(d.totals.grossProfit)]);
      break;
    }
    case "inventory": {
      const d = report.data;
      section("Stock by branch and SKU", 12);
      rows.push(header("Branch", "SKU", "Product", "Variation", "On hand", "Status", "Sold", "Transfers in", "Deliveries in", "Returns to stock", "Units lost", "Loss value"));
      d.rows.forEach((r) =>
        rows.push([r.branch, r.sku, r.productName, r.variationName, r.onHand, r.stockStatus, r.unitsSold, r.transfersIn, r.deliveriesIn, r.returnsToStock, r.unitsLost, money(r.lossValue)]),
      );
      section("Recorded shrinkage by reason", 5);
      rows.push(header("Source", "Reason", "Records", "Units lost", "Value (selling price)"));
      d.lossesByReason.forEach((l) => rows.push([l.source ?? "", l.label, l.lossCount, l.unitsLost, money(l.systemLosses)]));
      break;
    }
    case "employee-performance": {
      const d = report.data;
      section("Employees", 10);
      employees(d.rows, d.unattributed);
      rows.push([{ v: "Total", s: "totalLabel" }, "", "", "", "", { v: d.totalNetSales, s: "totalMoney" }, { v: d.totalTransactions, s: "totalCount" }]);
      break;
    }
    case "exceptions": {
      const d = report.data;
      section("Events", 11);
      rows.push(header("Date", "Event", "Status", "Order", "Branch", "Initiated by", "Approved by", "Requested", "Decided", "Reason", "Amount"));
      d.events.forEach((e) =>
        rows.push([dateTime(e.occurredAt), e.partial ? `${e.eventType} (partial)` : e.eventType, e.status, e.orderNumber, e.branch, e.initiatedBy, e.approvedBy ?? "—", e.requestedAt ? dateTime(e.requestedAt) : "—", e.decidedAt ? dateTime(e.decidedAt) : "—", e.reason, money(e.amount)]),
      );
      rows.push([{ v: "Approved refunds (each request once)", s: "totalLabel" }, "", "", "", "", "", "", "", "", "", { v: d.approvedReturns, s: "totalMoney" }]);
      break;
    }
    case "overview": {
      const d = report.data;
      section("Executive snapshot", 2);
      rows.push(["Net sales", money(d.current.netSales)]);
      rows.push(["Previous period net sales", d.previous ? money(d.previous.netSales) : "—"]);
      rows.push(["Transactions", d.current.transactions]);
      rows.push(["Refunds pending", money(d.pendingRefunds)]);
      rows.push(["Cost of goods sold", money(d.profit.cogs)]);
      rows.push(["Out of stock SKUs", d.inventory.outOfStock]);
      rows.push(["Recorded losses", money(d.inventory.lossValue)]);
      lines("Sales by channel", "Channel", d.byChannel);
      lines("Sales by payment method", "Payment method", d.byPaymentMethod);
      lines("Sales by category", "Category", d.byCategory);
      section("Actions", 4);
      rows.push(header("Action", "Branch", "Reference", "Value"));
      d.actions.forEach((a) => rows.push([a.title, a.branch, a.reference, a.value ?? "—"]));
      if (d.drawer) drawer({ ...d.drawer, shifts: d.drawer.shifts.filter((s) => s.countedCash == null || (s.variance ?? 0) !== 0) });
      if (d.staff.employees) {
        section("Staff activity", 10);
        employees(d.staff.employees, d.staff.unattributed);
      }
      break;
    }
  }

  rows.push([]);
  rows.push([{ v: scope.units, s: "note" }]);
  if (scope.dateBasis) rows.push([{ v: scope.dateBasis, s: "note" }]);
  scope.limitations.forEach((l) => rows.push([{ v: l, s: "note" }]));
  return buildXlsx(scope.title, rows);
}
