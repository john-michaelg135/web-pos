"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Info,
  RefreshCw,
} from "lucide-react";
import { CustomSelect } from "@/components/module-pos/CustomSelect";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useAuth } from "@/context/AuthContext";
import { MIN_REPORT_DATE, PERIOD_OPTIONS, manilaToday, presetRange, type PeriodPreset } from "@/lib/reportPeriods";
import { cn } from "@/lib/utils";

// ── API shape (GET /api-pos/dashboard/owner) ────────────────────────

type Granularity = "hour" | "day" | "month";

interface Kpi {
  current: number;
  previous: number;
}

interface OwnerDashboard {
  dateFrom: string;
  dateTo: string;
  /** Null for "All dates", which has no earlier period to compare with. */
  previousDateFrom: string | null;
  previousDateTo: string | null;
  granularity: Granularity;
  generatedAt: string;
  /** Gross sales − discounts − returns: the same figure as the Sales Report. */
  netSales: Kpi;
  grossSales: number;
  discounts: number;
  returns: number;
  /** Forfeited downpayments on cancelled orders: other income, not sales. */
  otherIncome: Kpi;
  /** Money received: successful payments minus approved refunds. */
  collections: Kpi;
  /** Refund requests waiting for a manager at the end of the period. Never deducted from sales. */
  refundsPending: { amount: number; count: number; asOf: string };
  transactions: Kpi;
  /** Gross sales less discounts, over transactions. */
  averageSaleValue: Kpi;
  unitsSold: Kpi;
  /** Stock losses at selling price: disclosed, never deducted from net sales. */
  stockLosses: Kpi;
  unitsLost: number;
  /** Collections over the period. */
  trend: { label: string; collections: number; previousCollections: number; isFuture: boolean }[];
  salesByBranch: { locationId: number; name: string; netSales: number; otherIncome: number; collections: number; refundsPending: number; transactions: number }[];
  topProducts: { productName: string; variationName: string; unitsSold: number; netSales: number }[];
  salesByChannel: { channel: string; netSales: number; otherIncome: number; collections: number; transactions: number }[];
  branchesToday: { locationId: number; name: string; shiftStatus: string; collectionsToday: number; cashOverShort: number | null }[];
}

// The Sales Report's periods, plus "Today" for a quick look at the day so far (compared with yesterday).
type DashboardPreset = PeriodPreset | "today";
const DASHBOARD_PERIOD_OPTIONS: { value: DashboardPreset; label: string }[] = [
  { value: "today", label: "Today" },
  ...PERIOD_OPTIONS,
];
const dashboardRange = (preset: DashboardPreset) =>
  preset === "today" ? { from: manilaToday(), to: manilaToday() } : presetRange(preset);

// Same comparison as the Sales Report: the period of equal length just before this one.
const COMPARE_TO = "previous period";

// A period that runs to today refreshes itself on this interval; past periods don't move, so they wait for Refresh.
const LIVE_REFRESH_MS = 5 * 60_000;
// Coming back to the tab reloads a live period only if the numbers are at least this old.
const STALE_ON_RETURN_MS = 60_000;

/** "Nov 1 – Nov 26, 2026" for a pair of YYYY-MM-DD Philippine dates. */
function formatRange(from: string, to: string) {
  const fmt = (d: string, withYear: boolean) =>
    new Date(`${d}T00:00:00+08:00`).toLocaleDateString("en-PH", {
      timeZone: "Asia/Manila",
      month: "short",
      day: "numeric",
      ...(withYear ? { year: "numeric" } : {}),
    });
  if (from === to) return fmt(from, true);
  return `${fmt(from, from.slice(0, 4) !== to.slice(0, 4))} – ${fmt(to, true)}`;
}

const CHANNEL_COLORS: Record<string, string> = {
  "Store/Walk-in": "var(--primary)",
  Institutional: "var(--chart-2)",
  Bazaar: "var(--chart-3)",
  Online: "var(--chart-4)",
};

// ── Formatting ──────────────────────────────────────────────────────

/** Accounting style, as in the Sales Report: a negative amount is shown in parentheses, (₱10.00). */
const peso = (value: number) => {
  const amount = `₱${Math.abs(value).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return value < 0 ? `(${amount})` : amount;
};

const pesoShort = (value: number) => {
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}₱${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 1_000) return `${sign}₱${(abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return `${sign}₱${Math.round(abs)}`;
};

const count = (value: number) => value.toLocaleString("en-PH");

/** "UBH-SM-250|Pouch|250g" → "Pouch · 250g". Product codes are not shown to the owner. */
const describeVariation = (variation: string) =>
  variation
    .split("|")
    .map((part) => part.trim())
    .filter((part) => part && !/^[A-Z0-9]+(-[A-Z0-9]+)+$/.test(part))
    .join(" · ");

function greeting(date: Date) {
  const hour = date.getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

// ── Building blocks ─────────────────────────────────────────────────

function Panel({ title, subtitle, action, children, className }: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-2xl border border-border bg-card p-5 sm:p-6 min-w-0", className)}>
      <div className="flex items-start justify-between gap-3 mb-5">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-foreground m-0">{title}</h2>
          {subtitle && <p className="text-xs text-muted-foreground mt-1 m-0">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Whether a rise is good for the business (sales) or bad (losses). */
type GoodWhen = "up" | "down";

function Change({ kpi, compareTo, goodWhen = "up" }: { kpi: Kpi; compareTo: string | null; goodWhen?: GoodWhen }) {
  if (!compareTo) {
    return <p className="text-xs text-muted-foreground m-0">All recorded sales</p>;
  }
  if (kpi.previous === 0) {
    return (
      <p className="text-xs text-muted-foreground m-0">
        {kpi.current === 0 ? `No change vs ${compareTo}` : `Nothing to compare ${compareTo}`}
      </p>
    );
  }
  const change = ((kpi.current - kpi.previous) / Math.abs(kpi.previous)) * 100;
  if (Math.abs(change) < 0.5) {
    return <p className="text-xs text-muted-foreground m-0">No change vs {compareTo}</p>;
  }
  const up = change > 0;
  const good = up === (goodWhen === "up");
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <p className="text-xs text-muted-foreground m-0 flex items-center gap-1 flex-wrap">
      <span
        className="inline-flex items-center gap-0.5 font-semibold"
        style={{ color: good ? "var(--metric-positive)" : "var(--metric-negative)" }}
      >
        <Icon className="h-3.5 w-3.5" aria-hidden />
        {Math.abs(change).toFixed(Math.abs(change) < 10 ? 1 : 0)}%
      </span>
      vs {compareTo}
    </p>
  );
}

/** Headline figure: the two money totals the owner reads first. */
/** "i" next to a card's label; hovering or focusing it shows the explanation. */
function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`About ${label}`}
            className="inline-flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Info className="h-3.5 w-3.5" aria-hidden />
          </button>
        </TooltipTrigger>
        <TooltipContent
          side="bottom"
          align="start"
          collisionPadding={16}
          className="w-[22rem] max-w-[calc(100vw-2rem)] whitespace-normal break-normal border border-border bg-popover px-4 py-3 text-xs leading-relaxed text-muted-foreground shadow-lg normal-case tracking-normal font-normal"
        >
          {children}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

function PrimaryKpiCard({ label, basis, value, kpi, compareTo, hint, note, info }: {
  label: string;
  /** Short line saying how the figure is counted, e.g. "Cash basis". */
  basis: string;
  value: number;
  kpi: Kpi;
  compareTo: string | null;
  hint: string;
  /** Extra line under the figure, e.g. why it is negative. */
  note?: string;
  /** Longer explanation behind an "i" next to the label (replaces the hover hint). */
  info?: ReactNode;
}) {
  const negative = value < 0;
  return (
    <div className="relative rounded-2xl border border-border bg-card p-5 sm:p-6 flex flex-col gap-2 min-w-0 overflow-hidden" title={info ? undefined : hint}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground m-0 inline-flex items-center gap-1.5">
          {label}
          {info && <InfoTip label={label}>{info}</InfoTip>}
        </p>
        <p className="text-[11px] text-muted-foreground m-0 truncate">{basis}</p>
      </div>
      <p
        className={cn(
          "text-3xl sm:text-4xl font-bold m-0 tabular-nums truncate",
          negative ? "text-metric-negative" : "text-foreground"
        )}
      >
        {peso(value)}
      </p>
      {note && <p className="text-xs text-muted-foreground m-0">{note}</p>}
      <Change kpi={kpi} compareTo={compareTo} />
    </div>
  );
}

/** Needs-attention figure beside the headline totals. */
function RefundsPendingCard({ owed }: { owed: { amount: number; count: number } }) {
  const none = owed.count === 0;
  return (
    <div
      className={cn(
        "h-full rounded-2xl border p-5 sm:p-6 flex flex-col gap-2 min-w-0",
        none ? "border-border bg-card" : "border-amber-300 bg-amber-50/60 dark:border-amber-700 dark:bg-amber-950/20"
      )}
      title="Refunds customers have asked for that a manager hasn't approved or rejected yet. Not deducted from net sales until approved."
    >
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground m-0">Refunds pending</p>
        <p className="text-[11px] text-muted-foreground m-0 truncate">Not yet deducted</p>
      </div>
      <p className="text-2xl sm:text-[28px] font-bold text-foreground m-0 tabular-nums truncate">{peso(owed.amount)}</p>
      <p className={cn("text-xs m-0", none ? "text-muted-foreground" : "text-amber-800 dark:text-amber-300 font-medium")}>
        {none
          ? "No refund requests waiting"
          : `${count(owed.count)} ${owed.count === 1 ? "request" : "requests"} waiting for a manager's decision`}
      </p>
    </div>
  );
}

/** Column layout shared by the headline row and the supporting row, so their edges line up. */
const KPI_GRID = "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[1fr_1fr_0.8fr] gap-4";

/** Supporting figures: smaller cards in the same columns as the headline row. */
function SecondaryStats({ items, compareTo, grid = KPI_GRID }: {
  items: { label: string; value: string; kpi: Kpi; hint: string; note?: string; goodWhen?: GoodWhen }[];
  compareTo: string | null;
  grid?: string;
}) {
  return (
    <div className={grid}>
      {items.map((item, i) => (
        <div
          key={item.label}
          className={cn(
            "rounded-2xl border border-border bg-card px-5 py-4 sm:px-6 flex flex-col gap-1 min-w-0",
            grid === KPI_GRID && i === items.length - 1 && "md:col-span-2 xl:col-span-1"
          )}
          title={item.hint}
        >
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground m-0">{item.label}</p>
          <p className="text-xl font-bold text-foreground m-0 tabular-nums truncate">{item.value}</p>
          {item.note && <p className="text-xs text-muted-foreground m-0">{item.note}</p>}
          <Change kpi={item.kpi} compareTo={compareTo} goodWhen={item.goodWhen} />
        </div>
      ))}
    </div>
  );
}

/** On/off switch for showing the previous period on the chart. */
function PreviousToggle({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground cursor-pointer select-none shrink-0">
      Show previous period
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label="Show previous period"
        onClick={() => onChange(!checked)}
        className={cn(
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
          checked ? "bg-primary" : "bg-muted-foreground/30"
        )}
      >
        <span
          className={cn(
            "inline-block h-4 w-4 rounded-full bg-white shadow transition-transform",
            checked ? "translate-x-[18px]" : "translate-x-0.5"
          )}
        />
      </button>
    </label>
  );
}

function SalesTrend({ data, compareTo }: { data: OwnerDashboard["trend"]; compareTo: string | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 1000;
  const height = 240;

  const values = data.flatMap((p) => [p.isFuture ? 0 : p.collections, compareTo ? p.previousCollections : 0]);
  const rawMax = Math.max(0, ...values);
  const rawMin = Math.min(0, ...values);
  // Round the top of the scale to a tidy number so the gridlines read cleanly.
  const step = rawMax <= 0 ? 100 : Math.pow(10, Math.floor(Math.log10(rawMax)));
  const max = rawMax <= 0 ? 400 : Math.ceil(rawMax / step) * step;
  const min = rawMin < 0 ? -Math.ceil(-rawMin / step) * step : 0;
  const span = max - min || 1;

  const x = (i: number) => (data.length <= 1 ? width / 2 : (i / (data.length - 1)) * width);
  const y = (v: number) => height - ((v - min) / span) * height;

  const pastPoints = data.map((p, i) => ({ ...p, i })).filter((p) => !p.isFuture);
  const currentLine = pastPoints.map((p) => `${x(p.i)},${y(p.collections)}`).join(" ");
  const previousLine = data.map((p, i) => `${x(i)},${y(p.previousCollections)}`).join(" ");
  const area = pastPoints.length
    ? `M${x(pastPoints[0].i)},${y(0)} L${currentLine.replaceAll(" ", " L")} L${x(pastPoints[pastPoints.length - 1].i)},${y(0)} Z`
    : "";

  // About eight axis labels whatever the length (24 hours, a month of days, a year of months).
  const labelEvery = Math.max(1, Math.ceil(data.length / 8));
  const gridValues = [max, max - span / 4, max - span / 2, max - (span * 3) / 4, min];
  const hovered = hover != null ? data[hover] : null;

  return (
    <div>
      <div className="flex items-center gap-4 text-xs text-muted-foreground mb-3">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full" style={{ background: "var(--primary)" }} /> This period
        </span>
        {compareTo && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0 w-4 border-t-2 border-dashed border-muted-foreground/50" /> {compareTo.charAt(0).toUpperCase() + compareTo.slice(1)}
          </span>
        )}
      </div>
      <div className="flex gap-2">
        {/* Y axis */}
        <div className="relative h-60 w-12 shrink-0 text-[10px] text-muted-foreground tabular-nums">
          {gridValues.map((v, i) => (
            <span key={i} className="absolute right-0 -translate-y-1/2" style={{ top: `${(i / 4) * 100}%` }}>
              {pesoShort(v)}
            </span>
          ))}
        </div>
        <div className="relative h-60 flex-1 min-w-0">
          {gridValues.map((_, i) => (
            <div key={i} className="absolute inset-x-0 border-t border-dashed border-border" style={{ top: `${(i / 4) * 100}%` }} />
          ))}
          <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden>
            {compareTo && (
              <polyline
                points={previousLine}
                fill="none"
                stroke="var(--muted-foreground)"
                strokeOpacity={0.45}
                strokeWidth={1.5}
                strokeDasharray="5 5"
                vectorEffect="non-scaling-stroke"
              />
            )}
            {area && <path d={area} fill="var(--primary)" fillOpacity={0.08} />}
            <polyline
              points={currentLine}
              fill="none"
              stroke="var(--primary)"
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            {hover != null && (
              <line x1={x(hover)} x2={x(hover)} y1={0} y2={height} stroke="var(--border)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            )}
          </svg>
          {hovered && !hovered.isFuture && hover != null && (
            <span
              className="absolute h-2.5 w-2.5 rounded-full border-2 border-card -translate-x-1/2 -translate-y-1/2 pointer-events-none"
              style={{ left: `${(x(hover) / width) * 100}%`, top: `${(y(hovered.collections) / height) * 100}%`, background: "var(--primary)" }}
            />
          )}
          {/* Hover targets, one per point */}
          <div className="absolute inset-0 flex" onMouseLeave={() => setHover(null)}>
            {data.map((p, i) => (
              <div key={p.label} className="flex-1 h-full" onMouseEnter={() => setHover(i)} onTouchStart={() => setHover(i)} />
            ))}
          </div>
          {hovered && hover != null && (
            <div
              className="absolute top-0 z-10 pointer-events-none rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-md whitespace-nowrap"
              style={{
                left: `${(x(hover) / width) * 100}%`,
                transform: `translateX(${hover > data.length / 2 ? "calc(-100% - 8px)" : "8px"})`,
              }}
            >
              <p className="font-semibold text-foreground m-0 mb-1">{hovered.label}</p>
              <p className="m-0 text-foreground tabular-nums">{hovered.isFuture ? "Not yet" : peso(hovered.collections)}</p>
              {compareTo && <p className="m-0 text-muted-foreground tabular-nums">{peso(hovered.previousCollections)} {compareTo}</p>}
            </div>
          )}
        </div>
      </div>
      {/* X axis */}
      <div className="relative h-5 ml-14 mt-2 text-[10px] text-muted-foreground">
        {data.map((p, i) =>
          i % labelEvery === 0 || i === data.length - 1 ? (
            <span
              key={p.label}
              className="absolute -translate-x-1/2 whitespace-nowrap"
              style={{ left: `${(x(i) / width) * 100}%` }}
            >
              {p.label}
            </span>
          ) : null,
        )}
      </div>
    </div>
  );
}

// Table look shared with the Order Management and Location Management tables.
const TH = "px-5 py-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider";
const TR = "hover:bg-muted/10 transition-colors border-b border-border last:border-b-0";
const TD = "px-5 py-4 text-sm align-middle";

function ShiftPill({ status }: { status: string }) {
  const tone = status === "Open" ? "success" : status === "Closed" ? "info" : null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-[10px] font-bold uppercase px-2 py-0.5 rounded-[6px] border whitespace-nowrap",
        !tone && "bg-muted text-muted-foreground border-border"
      )}
      style={
        tone
          ? {
              background: `var(--badge-${tone})`,
              color: `var(--badge-${tone}-foreground)`,
              borderColor: `color-mix(in oklch, var(--badge-${tone}-foreground) 20%, transparent)`,
            }
          : undefined
      }
    >
      {status === "Open" && <span className="h-1.5 w-1.5 rounded-full" style={{ background: "currentColor" }} />}
      {status}
    </span>
  );
}

function CashCount({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted-foreground">Not counted yet</span>;
  if (Math.abs(value) < 0.005) return <span style={{ color: "var(--metric-positive)" }} className="font-semibold">Balanced</span>;
  return value < 0 ? (
    <span className="font-semibold" style={{ color: "var(--destructive)" }}>Short {peso(-value)}</span>
  ) : (
    <span className="font-semibold" style={{ color: "var(--badge-warning-foreground)" }}>Over {peso(value)}</span>
  );
}

function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-2xl bg-primary/[0.07] dark:bg-primary/15", className)} />;
}

/** Loading shape of the headline row and the stats strip, matching the real cards. */
function KpiSkeleton() {
  const bar = "animate-pulse rounded-md bg-primary/[0.07] dark:bg-primary/15";
  return (
    <>
      <div className={KPI_GRID}>
        {[0, 1, 2].map((i) => (
          <div key={i} className="relative rounded-2xl border border-border bg-card p-5 sm:p-6 flex flex-col gap-3 overflow-hidden">
            <div className="flex justify-between gap-3">
              <div className={cn(bar, "h-3 w-28")} />
              <div className={cn(bar, "h-3 w-16")} />
            </div>
            <div className={cn(bar, i < 2 ? "h-10 w-48" : "h-8 w-32")} />
            <div className={cn(bar, "h-3 w-40")} />
          </div>
        ))}
      </div>
      <div className={KPI_GRID}>
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className={cn("rounded-2xl border border-border bg-card px-5 py-4 sm:px-6 flex flex-col gap-2", i === 2 && "md:col-span-2 xl:col-span-1")}
          >
            <div className={cn(bar, "h-3 w-20")} />
            <div className={cn(bar, "h-6 w-24")} />
            <div className={cn(bar, "h-3 w-36")} />
          </div>
        ))}
      </div>
    </>
  );
}

// ── Dashboard ───────────────────────────────────────────────────────

export default function OwnerDashboard() {
  const { user } = useAuth();
  const ownerName = user?.name;
  // Same period choices as the Sales Report, starting on this month.
  const [preset, setPreset] = useState<DashboardPreset>("this-month");
  const [dateFrom, setDateFrom] = useState(() => presetRange("this-month").from);
  const [dateTo, setDateTo] = useState(() => presetRange("this-month").to);
  const [branch, setBranch] = useState<string>("all");
  const [data, setData] = useState<OwnerDashboard | null>(null);
  const [branches, setBranches] = useState<{ value: string; label: string }[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The chart's previous-period line, on by default.
  const [showPrevious, setShowPrevious] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  // Set by the Refresh button so the next load bypasses the server's short cache.
  const forceFresh = useRef(false);
  const lastLoadedAt = useRef(0);

  const isOwner = !!user?.isSuperUser;

  const refresh = useCallback(() => {
    forceFresh.current = true;
    setIsLoading(true);
    setReloadKey((k) => k + 1);
  }, []);
  const choosePreset = (next: DashboardPreset) => {
    if (next === preset) return;
    setPreset(next);
    if (next === "custom") return; // keep the current dates as the starting point
    const range = dashboardRange(next);
    if (range.from === dateFrom && range.to === dateTo) return;
    setIsLoading(true);
    setDateFrom(range.from);
    setDateTo(range.to);
  };
  const chooseDate = (which: "from" | "to", value: string) => {
    if (value && value < MIN_REPORT_DATE) return;
    setPreset("custom");
    setIsLoading(true);
    (which === "from" ? setDateFrom : setDateTo)(value);
  };
  // A period that runs to today keeps changing, so it refreshes itself.
  const today = manilaToday();
  const isLive = (!dateTo || dateTo >= today) && (!dateFrom || dateFrom <= today);
  const chooseBranch = (next: string) => {
    if (next === branch) return;
    setIsLoading(true);
    setBranch(next);
  };

  useEffect(() => {
    if (!isOwner) return;
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams();
        if (dateFrom) params.set("from", dateFrom);
        if (dateTo) params.set("to", dateTo);
        if (branch !== "all") params.set("locationId", branch);
        if (forceFresh.current) {
          params.set("fresh", "true");
          forceFresh.current = false;
        }
        const response = await fetch(`/api-pos/dashboard/owner?${params}`, { cache: "no-store", credentials: "same-origin" });
        if (!response.ok) {
          throw new Error(
            response.status === 401 ? "Your session has expired. Please sign in again."
            : response.status === 403 ? "Only the owner can view the dashboard."
            : "The dashboard could not be loaded.",
          );
        }
        const next = (await response.json()) as OwnerDashboard;
        if (cancelled) return;
        setData(next);
        setError(null);
        lastLoadedAt.current = Date.now();
        // The branch list comes from the all-branches view, so it stays complete when one branch is picked.
        if (branch === "all") {
          setBranches(next.branchesToday.map((b) => ({ value: String(b.locationId), label: b.name })));
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "The dashboard could not be loaded.");
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOwner, dateFrom, dateTo, branch, reloadKey]);

  // Keep a period that runs to today fresh while the dashboard is left open, and catch up when the owner comes back to the tab.
  useEffect(() => {
    if (!isOwner || !isLive) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") setReloadKey((k) => k + 1);
    }, LIVE_REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastLoadedAt.current >= STALE_ON_RETURN_MS) {
        setReloadKey((k) => k + 1);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [isOwner, isLive]);

  const compareTo = data?.previousDateFrom ? COMPARE_TO : null;
  // Named presets keep their name; a custom range shows its dates.
  const periodLabel =
    preset === "custom" && data
      ? formatRange(data.dateFrom, data.dateTo)
      : DASHBOARD_PERIOD_OPTIONS.find((p) => p.value === preset)!.label;
  // For a single day the "previous period" is the day before, so say so.
  const compareLabel =
    compareTo && data && data.dateFrom === data.dateTo
      ? data.dateFrom === today ? "yesterday" : "the day before"
      : compareTo;

  // Online orders belong to the e-commerce system; the channel shows only if the POS has any.
  const channels = useMemo(
    () => (data ? data.salesByChannel.filter((c) => c.channel !== "Online" || c.netSales !== 0 || c.collections !== 0) : []),
    [data],
  );
  const channelTotal = useMemo(() => channels.reduce((sum, c) => sum + Math.max(0, c.netSales), 0), [channels]);
  const branchMax = useMemo(
    () => (data ? Math.max(0, ...data.salesByBranch.map((b) => b.netSales)) : 0),
    [data],
  );

  // The route guard already sends everyone else elsewhere; this keeps the page empty if they slip through.
  if (!isOwner) return null;

  return (
    <div className="flex flex-col gap-6">
      {/* Greeting + controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-foreground m-0">
            {greeting(new Date())}{ownerName ? `, ${ownerName.split(" ")[0]}` : ""}
          </h1>
          <p className="text-sm text-muted-foreground mt-1 m-0">
            {new Date().toLocaleDateString("en-PH", { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
            {" · "}Here&apos;s how the business is doing.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          {preset === "custom" && (
            <div className="flex items-center gap-2">
              <Input
                type="date"
                aria-label="From"
                min={MIN_REPORT_DATE}
                max={dateTo || undefined}
                value={dateFrom}
                onChange={(e) => chooseDate("from", e.target.value)}
                onClick={(e) => (e.target as HTMLInputElement).showPicker?.()}
                className="w-full sm:w-[150px] cursor-pointer"
              />
              <span className="text-muted-foreground text-sm">to</span>
              <Input
                type="date"
                aria-label="To"
                min={dateFrom || MIN_REPORT_DATE}
                value={dateTo}
                onChange={(e) => chooseDate("to", e.target.value)}
                onClick={(e) => (e.target as HTMLInputElement).showPicker?.()}
                className="w-full sm:w-[150px] cursor-pointer"
              />
            </div>
          )}
          {/* CustomSelect has a 180px minimum width; a narrower box lets it overlap the next control. */}
          <div className="w-full sm:w-[180px] shrink-0">
            <CustomSelect
              value={preset}
              onChange={(val) => choosePreset(val as DashboardPreset)}
              options={DASHBOARD_PERIOD_OPTIONS}
            />
          </div>
          <CustomSelect
            value={branch}
            onChange={chooseBranch}
            className="w-full sm:w-56"
            options={[{ value: "all", label: "All branches" }, ...branches]}
          />
          <button
            type="button"
            onClick={refresh}
            disabled={isLoading}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-60"
            aria-label="Refresh"
          >
            <RefreshCw className={cn("h-4 w-4", isLoading && "animate-spin")} />
            <span className="sm:hidden">Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-border bg-card p-6 text-center">
          <p className="text-sm text-foreground m-0">{error}</p>
          <button type="button" onClick={refresh} className="mt-3 text-sm font-semibold text-primary">
            Try again
          </button>
        </div>
      )}

      {!data && !error && (
        <>
          <KpiSkeleton />
          <Skeleton className="h-80" />
        </>
      )}

      {data && (
        <div className={cn("flex flex-col gap-6 transition-opacity", isLoading && "opacity-60")}>
          {/* Headline numbers */}
          <div className={KPI_GRID}>
            <PrimaryKpiCard
              label="Net sales"
              basis="Same as the Sales Report"
              value={data.netSales.current}
              kpi={data.netSales}
              compareTo={compareLabel}
              hint="Gross sales less discounts and approved returns"
              note={`${peso(data.grossSales)} gross − ${peso(data.discounts)} discounts − ${peso(data.returns)} returns`}
              info={
                <>
                  <span className="font-semibold text-foreground">Net sales</span> is the{" "}
                  <Link href="/manager/reports" className="font-semibold text-primary underline-offset-2 hover:underline">Sales Report</Link>&apos;s
                  figure: gross sales of orders completed in the period, less Senior/PWD discounts, less refunds approved in the period.{" "}
                  <span className="font-semibold text-foreground">Collections</span> is money received: payments on the day they are received,
                  including downpayments, minus refunds on the day they are approved.{" "}
                  <span className="font-semibold text-foreground">Refunds pending</span> are requests still waiting for a manager; they are
                  not deducted until approved. The two totals differ when downpayments or paid orders are not yet completed, or a refund
                  approved now is for a sale from an earlier period.
                </>
              }
            />
            <PrimaryKpiCard
              label="Collections"
              basis="Money received"
              value={data.collections.current}
              kpi={data.collections}
              compareTo={compareLabel}
              hint="Payments received from customers, minus approved refunds"
              note={data.collections.current < 0 ? "Refunds approved were more than the payments received" : undefined}
            />
            <div className="md:col-span-2 xl:col-span-1 min-w-0 flex flex-col">
              <RefundsPendingCard owed={data.refundsPending} />
            </div>
          </div>
          <SecondaryStats
            compareTo={compareLabel}
            items={[
              { label: "Transactions", value: count(data.transactions.current), kpi: data.transactions, hint: "Sales completed in the period" },
              { label: "Average sale value", value: peso(data.averageSaleValue.current), kpi: data.averageSaleValue, hint: "Gross sales less discounts, per transaction" },
              { label: "Units sold", value: count(data.unitsSold.current), kpi: data.unitsSold, hint: "Units in sales completed in the period" },
            ]}
          />
          <SecondaryStats
            compareTo={compareLabel}
            grid="grid grid-cols-1 md:grid-cols-2 gap-4"
            items={[
              {
                label: "Other income: forfeited deposits",
                value: peso(data.otherIncome.current),
                kpi: data.otherIncome,
                hint: "Downpayments kept on cancelled orders. Not part of net sales.",
                note: "Not part of net sales",
              },
              {
                label: "Stock losses (at selling price)",
                value: peso(data.stockLosses.current),
                kpi: data.stockLosses,
                hint: "Stock written off, refunded as unsellable or damaged on delivery. Shown for information; never deducted from net sales.",
                note: `${count(data.unitsLost)} ${data.unitsLost === 1 ? "unit" : "units"} · not deducted from net sales`,
                goodWhen: "down",
              },
            ]}
          />

          {/* Trend */}
          <Panel
            title="Collections over time"
            subtitle={`${periodLabel} · by the ${data.granularity}`}
            action={compareLabel ? <PreviousToggle checked={showPrevious} onChange={setShowPrevious} /> : undefined}
          >
            <SalesTrend data={data.trend} compareTo={showPrevious ? compareLabel : null} />
          </Panel>

          {/* Branches, products, channels */}
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6">
            <Panel title="Net sales by branch" subtitle={periodLabel}>
              {data.salesByBranch.length === 0 ? (
                <p className="text-sm text-muted-foreground m-0">No branches to show.</p>
              ) : (
                <ol className="flex flex-col gap-3.5 m-0 p-0 list-none">
                  {data.salesByBranch.map((b) => (
                    <li key={b.locationId} className="min-w-0">
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="truncate text-foreground">{b.name}</span>
                        <span className="shrink-0 font-semibold text-foreground tabular-nums">{peso(b.netSales)}</span>
                      </div>
                      <div className="mt-1.5 h-2 rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${branchMax > 0 ? Math.max(0, (b.netSales / branchMax) * 100) : 0}%`, background: "var(--primary)" }}
                        />
                      </div>
                      <p className="text-[11px] text-muted-foreground m-0 mt-1 flex flex-wrap gap-x-2">
                        <span>{count(b.transactions)} {b.transactions === 1 ? "transaction" : "transactions"}</span>
                        <span>· Collections {peso(b.collections)}</span>
                        {!!b.otherIncome && <span>· Other income {peso(b.otherIncome)}</span>}
                        {!!b.refundsPending && (
                          <span className="text-amber-700 dark:text-amber-400">· Refunds pending {peso(b.refundsPending)}</span>
                        )}
                      </p>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>

            <Panel title="Best sellers" subtitle={`By net sales · ${periodLabel}`}>
              {data.topProducts.length === 0 ? (
                <p className="text-sm text-muted-foreground m-0">No products sold yet.</p>
              ) : (
                <ol className="flex flex-col divide-y divide-border m-0 p-0 list-none">
                  {data.topProducts.map((p, i) => (
                    <li key={`${p.productName}-${p.variationName}`} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-foreground">
                        {i + 1}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-foreground truncate">{p.productName}</span>
                        <span className="block text-xs text-muted-foreground truncate">
                          {[describeVariation(p.variationName), `${count(p.unitsSold)} sold`].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span className="shrink-0 text-sm font-semibold text-foreground tabular-nums">{peso(p.netSales)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </Panel>

            <Panel title="Net sales by channel" subtitle={periodLabel} className="lg:col-span-2 xl:col-span-1">
              {channelTotal <= 0 ? (
                <p className="text-sm text-muted-foreground m-0">No sales yet.</p>
              ) : (
                <>
                  <div className="flex h-3 rounded-full overflow-hidden bg-muted gap-0.5" aria-hidden>
                    {channels
                      .filter((c) => c.netSales > 0)
                      .map((c) => (
                        <div key={c.channel} style={{ width: `${(c.netSales / channelTotal) * 100}%`, background: CHANNEL_COLORS[c.channel] }} />
                      ))}
                  </div>
                  <ul className="flex flex-col gap-3 m-0 mt-5 p-0 list-none">
                    {channels.map((c) => (
                      <li key={c.channel} className="flex items-center gap-3 text-sm">
                        <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: CHANNEL_COLORS[c.channel] }} />
                        <span className="flex-1 text-foreground">{c.channel}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {channelTotal > 0 ? Math.round((Math.max(0, c.netSales) / channelTotal) * 100) : 0}%
                        </span>
                        <span className="w-28 text-right font-semibold text-foreground tabular-nums">{peso(c.netSales)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Panel>
          </div>

          {/* Branches today */}
          <Panel title="Branches today" subtitle="Who is open, what they've collected, and whether the cash count matched">
            {data.branchesToday.length === 0 ? (
              <p className="text-sm text-muted-foreground m-0">No branches to show.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-left border-collapse min-w-[640px]">
                  <thead>
                    <tr className="border-b border-border bg-muted/30">
                      <th className={`${TH} w-[36%]`}>Branch</th>
                      <th className={`${TH} w-[20%]`}>Shift</th>
                      <th className={`${TH} w-[22%]`}>Collected today</th>
                      <th className={TH}>Cash count</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.branchesToday.map((b) => (
                      <tr key={b.locationId} className={TR}>
                        <td className={`${TD} font-medium text-muted-foreground`}>{b.name}</td>
                        <td className={TD}><ShiftPill status={b.shiftStatus} /></td>
                        <td className={`${TD} font-semibold text-foreground tabular-nums`}>{peso(b.collectionsToday)}</td>
                        <td className={`${TD} tabular-nums`}><CashCount value={b.cashOverShort} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <p className="text-xs text-muted-foreground m-0 text-right">
            Updated {new Date(data.generatedAt).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" })}
          </p>
        </div>
      )}
    </div>
  );
}
