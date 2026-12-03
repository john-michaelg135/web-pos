"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, Info, RefreshCw } from "lucide-react";
import { CustomSelect } from "@/components/module-pos/CustomSelect";
import { OwnerDashboardBodySkeleton } from "@/components/shared/PageSkeleton";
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
  /** The last date the figures are compared through (Nov 4 for Dec 1–31 viewed on Dec 4). */
  previousDateTo: string | null;
  /** The whole earlier period, drawn on the chart (Nov 30 for Dec 1–31). */
  previousPeriodTo: string | null;
  /** The period runs past now: the figures are so far. */
  isInProgress: boolean;
  granularity: Granularity;
  generatedAt: string;
  /** Gross sales − discounts − returns: the same figure as the Sales Report. */
  netSales: Kpi;
  grossSales: number;
  discounts: number;
  returns: number;
  /** Other income, not sales: forfeited downpayments on cancelled orders plus change customers let the store keep. */
  otherIncome: Kpi;
  forfeitedDeposits: number;
  keptChange: number;
  /** Money received: successful payments and kept change, minus approved refunds. */
  collections: Kpi;
  /** payments + keptChange − refunds = collections.current */
  collectionsBreakdown: { payments: number; keptChange: number; refunds: number };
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
  trend: { label: string; previousLabel: string | null; collections: number; previousCollections: number; isFuture: boolean }[];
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

// Same comparison as the Sales Report (api-pos ComparisonPeriod): month-to-date with the same days
// of last month, last month with the month before, other ranges with the days just before them.
// The cards name the dates compared with, e.g. "vs Nov 1 – Nov 4, 2026".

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

/** Whether a rise is good for the business (sales), bad (losses), or neither (other income). */
type GoodWhen = "up" | "down" | "neutral";

/**
 * Below these the earlier figure is too small for a percentage to mean anything (one ₱12,500
 * deposit against ₱300 is "+4067%"), so the line names the earlier figure instead. The same rule
 * applies to every card.
 */
const MIN_BASE = { money: 100, count: 5 } as const;
const MAX_PERCENT = 999;

function Change({ kpi, compareTo, goodWhen = "up", kind = "money" }: {
  kpi: Kpi;
  compareTo: string | null;
  goodWhen?: GoodWhen;
  kind?: "money" | "count";
}) {
  const line = "text-xs text-muted-foreground m-0";
  if (!compareTo) return <p className={line}>All recorded sales</p>;
  const { current, previous } = kpi;
  if (previous === 0) {
    return (
      <p className={line}>
        {current === 0 ? `None in this period or ${compareTo}` : `New: nothing in ${compareTo} to compare with`}
      </p>
    );
  }
  const change = ((current - previous) / Math.abs(previous)) * 100;
  if (Math.abs(change) < 0.5) return <p className={line}>No change vs {compareTo}</p>;
  const up = current > previous;
  const color =
    goodWhen === "neutral" ? "var(--foreground)"
    : up === (goodWhen === "up") ? "var(--metric-positive)"
    : "var(--metric-negative)";
  const smallBase = Math.abs(previous) < MIN_BASE[kind] || Math.abs(change) > MAX_PERCENT;
  const earlier = kind === "money" ? peso(previous) : count(previous);
  return (
    <p className={cn(line, "flex items-center gap-1 flex-wrap")}>
      {/* The glyph and the sign carry the direction, so it never rests on colour alone. */}
      <span className="inline-flex items-center gap-1 font-semibold" style={{ color }}>
        <span aria-hidden>{up ? "▲" : "▼"}</span>
        {smallBase
          ? `${up ? "Up" : "Down"} from ${earlier}`
          : `${up ? "+" : "−"}${Math.abs(change).toFixed(Math.abs(change) < 10 ? 1 : 0)}%`}
      </span>
      {smallBase ? `in ${compareTo}` : `vs ${compareTo}`}
    </p>
  );
}

/** "i" next to a card's label; hovering or focusing it shows the explanation. */
function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`What is ${label.toLowerCase()}?`}
            // A 16px icon with a 44px hit area around it, so it is easy to tap without moving the layout.
            className="relative inline-flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring after:absolute after:-inset-3.5 after:content-['']"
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

/** Column layout shared by the three card rows, so their edges line up. */
const KPI_GRID = "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[1fr_1fr_0.8fr] gap-4";

/**
 * Every figure card has the same anatomy: label (with its "i"), value, definition line (the formula,
 * with the figures that make the value), comparison line.
 */
function KpiCard({ label, value, definition, info, comparison, size = "secondary", tone, className }: {
  label: string;
  value: string;
  definition: ReactNode;
  /** Longer explanation behind the "i" next to the label. */
  info: ReactNode;
  comparison: ReactNode;
  size?: "primary" | "secondary";
  tone?: "negative" | "calm";
  className?: string;
}) {
  const primary = size === "primary";
  return (
    <div className={cn("rounded-2xl border border-border bg-card flex flex-col gap-1.5 min-w-0", primary ? "p-5 sm:p-6" : "px-5 py-4 sm:px-6", className)}>
      <p className={cn("font-semibold uppercase tracking-wider text-muted-foreground m-0 inline-flex items-center gap-1.5", primary ? "text-xs" : "text-[11px]")}>
        {label}
        <InfoTip label={label}>{info}</InfoTip>
      </p>
      <p
        className={cn(
          "font-bold m-0 tabular-nums truncate",
          tone === "calm" ? "text-2xl" : primary ? "text-3xl sm:text-4xl" : "text-xl",
          tone === "negative" ? "text-metric-negative" : tone === "calm" ? "text-muted-foreground" : "text-foreground"
        )}
        title={value}
      >
        {value}
      </p>
      <p className="text-xs text-muted-foreground m-0">{definition}</p>
      {comparison}
    </div>
  );
}

/** "₱3,000.00 payments + ₱1.00 kept change − ₱0.00 refunds": the parts that add up to collections. */
function collectionsFormula(parts: OwnerDashboard["collectionsBreakdown"]) {
  return [
    `${peso(parts.payments)} payments`,
    ...(parts.keptChange ? [`+ ${peso(parts.keptChange)} kept change`] : []),
    `− ${peso(parts.refunds)} refunds`,
  ].join(" ");
}

/**
 * Net sales + other income and collections side by side, with the difference named. They measure
 * different things (earned vs. received), so a gap is expected; it is shown, never left to the reader.
 */
function TotalsBridge({ data }: { data: OwnerDashboard }) {
  const earned = data.netSales.current + data.otherIncome.current;
  const gap = data.collections.current - earned;
  const matches = Math.abs(gap) < 0.005;
  return (
    <div className="rounded-2xl border border-border bg-muted/30 px-5 py-3 sm:px-6 text-xs text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="font-semibold text-foreground">How the totals connect:</span>
      <span>
        net sales {peso(data.netSales.current)} + other income {peso(data.otherIncome.current)} ={" "}
        <span className="font-semibold text-foreground tabular-nums">{peso(earned)}</span> earned
      </span>
      <span aria-hidden>·</span>
      <span>
        collections <span className="font-semibold text-foreground tabular-nums">{peso(data.collections.current)}</span> received
      </span>
      <span aria-hidden>·</span>
      <span>
        {matches ? "they match" : (
          <>
            timing difference{" "}
            <span className="font-semibold text-foreground tabular-nums">{gap < 0 ? `−${peso(-gap)}` : `+${peso(gap)}`}</span>
          </>
        )}
      </span>
      <InfoTip label="the timing difference">
        <span className="font-semibold text-foreground">Earned</span> counts a sale on the day it is completed, and a forfeited
        deposit on the day the order is cancelled. <span className="font-semibold text-foreground">Received</span> counts money on
        the day it comes in or goes back out. They differ when money and completion fall in different periods: a downpayment
        or payment received for an order not completed yet, a sale completed now that was paid earlier, or a deposit received
        before it was forfeited. Refunds, discounts and kept change fall on the same dates in both, so they never cause a
        difference.
      </InfoTip>
    </div>
  );
}

/** On/off switch for showing the previous period on the chart. */
function PreviousToggle({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="inline-flex min-h-11 items-center gap-2 px-1 text-xs font-medium text-muted-foreground cursor-pointer select-none shrink-0">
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

/** Gridline step: 1, 2, 2.5 or 5 × a power of ten, so four steps always reach the data. */
function niceStep(raw: number) {
  if (raw <= 0) return 100;
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 2.5, 5, 10].find((m) => m * power >= raw)! * power;
}

function SalesTrend({ data, current, previous }: {
  data: OwnerDashboard["trend"];
  /** This period's dates, for the legend. */
  current: string;
  /** The previous period's dates, or null when it is hidden or there is none. */
  previous: string | null;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [fitCurrent, setFitCurrent] = useState(false);
  const width = 1000;
  const height = 240;
  const showPrevious = previous != null;

  // The current line stops at now; later slots haven't happened.
  const currentValues = data.filter((p) => !p.isFuture).map((p) => p.collections);
  const previousValues = showPrevious ? data.map((p) => p.previousCollections) : [];
  const currentMax = Math.max(0, ...currentValues);
  const previousMax = Math.max(0, ...previousValues);
  // One big day in the previous period can flatten this period to a line along the bottom.
  const outlier = showPrevious && currentMax > 0 && previousMax > currentMax * 3;
  const scaleToCurrent = outlier && fitCurrent;
  const scaled = scaleToCurrent ? currentValues : [...currentValues, ...previousValues];
  const rawMax = Math.max(0, ...scaled);
  const rawMin = Math.min(0, ...scaled);
  const step = niceStep((rawMax - rawMin) / 4);
  const max = rawMax <= 0 && rawMin >= 0 ? step * 4 : Math.ceil(rawMax / step) * step;
  const min = Math.floor(rawMin / step) * step;
  const span = max - min || 1;
  const ticks: number[] = [];
  for (let v = max; v >= min - step / 2; v -= step) ticks.push(v);

  const x = (i: number) => (data.length <= 1 ? width / 2 : (i / (data.length - 1)) * width);
  // Every point stays inside the plot; anything past the scale is pinned to the top and marked.
  const y = (v: number) => height - ((Math.min(max, Math.max(min, v)) - min) / span) * height;

  const pastPoints = data.map((p, i) => ({ ...p, i })).filter((p) => !p.isFuture);
  const currentLine = pastPoints.map((p) => `${x(p.i)},${y(p.collections)}`).join(" ");
  const previousLine = data.map((p, i) => `${x(i)},${y(p.previousCollections)}`).join(" ");
  const area = pastPoints.length
    ? `M${x(pastPoints[0].i)},${y(0)} L${currentLine.replaceAll(" ", " L")} L${x(pastPoints[pastPoints.length - 1].i)},${y(0)} Z`
    : "";
  const offScale = showPrevious ? data.map((p, i) => ({ ...p, i })).filter((p) => p.previousCollections > max) : [];

  // About eight axis labels whatever the length (24 hours, a month of days, a year of months).
  const labelEvery = Math.max(1, Math.ceil(data.length / 8));
  const hovered = hover != null ? data[hover] : null;
  const total = currentValues.reduce((sum, v) => sum + v, 0);
  // The end labels sit inside the plot so they never push the page wider.
  const anchor = (i: number) => (i === 0 ? "translate-x-0" : i === data.length - 1 ? "-translate-x-full" : "-translate-x-1/2");

  return (
    <div role="img" aria-label={`Collections, ${current}: ${peso(total)} in all${showPrevious ? `, drawn against ${previous}` : ""}.`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground mb-3">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full" style={{ background: "var(--primary)" }} /> This period · {current}
        </span>
        {showPrevious && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0 w-4 border-t-2 border-dashed border-muted-foreground" /> Previous · {previous}
          </span>
        )}
        {outlier && (
          <button
            type="button"
            aria-pressed={fitCurrent}
            onClick={() => setFitCurrent((v) => !v)}
            className="ml-auto inline-flex min-h-11 items-center rounded-lg border border-border px-3 font-medium text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {fitCurrent ? "Fit both periods" : "Fit to this period"}
          </button>
        )}
      </div>
      <div className="flex gap-2">
        {/* Y axis */}
        <div className="relative h-60 w-12 shrink-0 text-[10px] text-muted-foreground tabular-nums" aria-hidden>
          {ticks.map((v) => (
            <span key={v} className="absolute right-0 -translate-y-1/2" style={{ top: `${(y(v) / height) * 100}%` }}>
              {pesoShort(v)}
            </span>
          ))}
        </div>
        <div className="relative h-60 flex-1 min-w-0">
          {ticks.map((v) => (
            <div key={v} className="absolute inset-x-0 border-t border-dashed border-border" style={{ top: `${(y(v) / height) * 100}%` }} />
          ))}
          <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
            {showPrevious && (
              <polyline
                points={previousLine}
                fill="none"
                stroke="var(--muted-foreground)"
                strokeOpacity={0.7}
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
          {/* Previous-period points past the scale: pinned to the top edge and marked with their value. */}
          {offScale.map((p) => (
            <span
              key={p.label}
              className="absolute top-1 -translate-x-1/2 rounded bg-card/90 px-1 text-[10px] font-semibold text-muted-foreground whitespace-nowrap pointer-events-none"
              style={{ left: `${(x(p.i) / width) * 100}%` }}
              title={`${p.previousLabel ?? p.label}: ${peso(p.previousCollections)} (off scale)`}
            >
              ▲ {pesoShort(p.previousCollections)}
            </span>
          ))}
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
              <p className="m-0 text-foreground tabular-nums">
                <span className="font-semibold">{hovered.label}</span> · {hovered.isFuture ? "not yet" : peso(hovered.collections)}
              </p>
              {showPrevious && (
                <p className="m-0 text-muted-foreground tabular-nums">
                  <span className="font-semibold">{hovered.previousLabel ?? "Previous"}</span> · {peso(hovered.previousCollections)}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
      {/* X axis: this period's dates, and under them the matching dates of the previous period. */}
      <div className={cn("relative ml-14 mt-2 text-[10px] text-muted-foreground", showPrevious ? "h-8" : "h-5")} aria-hidden>
        {data.map((p, i) =>
          i % labelEvery === 0 || i === data.length - 1 ? (
            <span
              key={p.label}
              className={cn("absolute whitespace-nowrap flex flex-col", anchor(i), i === data.length - 1 ? "items-end" : i === 0 ? "items-start" : "items-center")}
              style={{ left: `${(x(i) / width) * 100}%` }}
            >
              <span>{p.label}</span>
              {showPrevious && p.previousLabel && <span className="opacity-80">{p.previousLabel}</span>}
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

  const compareTo = data?.previousDateFrom && data.previousDateTo ? formatRange(data.previousDateFrom, data.previousDateTo) : null;
  // Named presets keep their name; a custom range shows its dates.
  const periodLabel =
    preset === "custom" && data
      ? formatRange(data.dateFrom, data.dateTo)
      : DASHBOARD_PERIOD_OPTIONS.find((p) => p.value === preset)!.label;
  // One line of what the period holds so far, under the greeting: "Dec 1 – Dec 4 so far: 11 transactions, ₱3,138.00 net sales".
  const summary = data
    ? `${data.isInProgress && data.dateTo > today ? `${formatRange(data.dateFrom, today)} so far` : periodLabel}: ${count(data.transactions.current)} ${
        data.transactions.current === 1 ? "transaction" : "transactions"
      }, ${peso(data.netSales.current)} net sales`
    : null;
  // For a single day the comparison is the day before, so say so.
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
  // A breakdown of one value is not a breakdown: with a single selling channel the panel says so in words.
  const sellingChannels = useMemo(() => channels.filter((c) => c.netSales > 0), [channels]);
  // Branches with no sales get one muted line instead of a full row each.
  const [activeBranches, idleBranches] = useMemo(() => {
    const all = data?.salesByBranch ?? [];
    const idle = (b: OwnerDashboard["salesByBranch"][number]) => b.netSales === 0 && b.transactions === 0;
    return [all.filter((b) => !idle(b)), all.filter(idle)];
  }, [data]);
  const branchMax = useMemo(() => Math.max(0, ...activeBranches.map((b) => b.netSales)), [activeBranches]);

  // The route guard already sends everyone else elsewhere; this keeps the page empty if they slip through.
  if (!isOwner) return null;

  return (
    // Secondary text is a shade darker here than the app default (#737373, 4.7:1), so the dashboard's
    // small labels stay well above 4.5:1 on white and on the tinted strip (#5e5e5e, about 6.4:1).
    <div className="flex flex-col gap-6 min-w-0 [--muted-foreground:oklch(0.48_0_0)] dark:[--muted-foreground:oklch(0.708_0_0)]">
      {/* Greeting + controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-foreground m-0">
            {greeting(new Date())}{ownerName ? `, ${ownerName.split(" ")[0]}` : ""}
          </h1>
          <p className="text-sm text-muted-foreground mt-1 m-0">
            {new Date().toLocaleDateString("en-PH", { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
            {data && summary && <>{" · "}{summary}</>}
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
                className="h-11 w-full sm:w-[150px] cursor-pointer"
              />
              <span className="text-muted-foreground text-sm">to</span>
              <Input
                type="date"
                aria-label="To"
                min={dateFrom || MIN_REPORT_DATE}
                value={dateTo}
                onChange={(e) => chooseDate("to", e.target.value)}
                onClick={(e) => (e.target as HTMLInputElement).showPicker?.()}
                className="h-11 w-full sm:w-[150px] cursor-pointer"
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
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-60"
            aria-label="Refresh the dashboard"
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
        <div role="status" aria-label="Loading dashboard">
          <OwnerDashboardBodySkeleton />
        </div>
      )}

      {data && (
        <div className={cn("flex flex-col gap-6 transition-opacity", isLoading && "opacity-60")}>
          {/* Headline numbers */}
          <div className={KPI_GRID}>
            <KpiCard
              size="primary"
              label="Net sales"
              value={peso(data.netSales.current)}
              tone={data.netSales.current < 0 ? "negative" : undefined}
              definition={`${peso(data.grossSales)} gross − ${peso(data.discounts)} discounts − ${peso(data.returns)} returns`}
              comparison={<Change kpi={data.netSales} compareTo={compareLabel} />}
              info={
                <>
                  <span className="font-semibold text-foreground">Net sales</span> is the{" "}
                  <Link href="/manager/reports" className="font-semibold text-primary underline-offset-2 hover:underline">Sales Report</Link>&apos;s
                  figure: gross sales of orders completed in the period, less Senior/PWD discounts, less refunds approved in the period.
                  Refunds still waiting for a manager are not deducted until approved.
                </>
              }
            />
            <KpiCard
              size="primary"
              label="Collections"
              value={peso(data.collections.current)}
              tone={data.collections.current < 0 ? "negative" : undefined}
              definition={collectionsFormula(data.collectionsBreakdown)}
              comparison={<Change kpi={data.collections} compareTo={compareLabel} />}
              info={
                <>
                  <span className="font-semibold text-foreground">Collections</span> is money received: payments on the day they are
                  received (including downpayments), plus change customers let the store keep, minus refunds on the day they are
                  approved. It can be negative when refunds approved were more than the payments received.
                </>
              }
            />
            <KpiCard
              size="primary"
              label="Refunds pending"
              className={cn(
                "md:col-span-2 xl:col-span-1",
                data.refundsPending.count > 0 && "border-amber-300 bg-amber-50/60 dark:border-amber-700 dark:bg-amber-950/20"
              )}
              value={peso(data.refundsPending.amount)}
              tone={data.refundsPending.count === 0 ? "calm" : undefined}
              definition={
                data.refundsPending.count === 0 ? (
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--metric-positive)" }} aria-hidden />
                    All clear: no refund requests waiting
                  </span>
                ) : (
                  `${count(data.refundsPending.count)} ${data.refundsPending.count === 1 ? "request" : "requests"} waiting for a manager's decision`
                )
              }
              comparison={<p className="text-xs text-muted-foreground m-0">Not deducted from net sales until approved</p>}
              info="Refunds customers have asked for that a manager hasn't approved or rejected yet, as of the end of the period (or now). They are deducted from net sales only once approved."
            />
          </div>
          <TotalsBridge data={data} />
          <div className={KPI_GRID}>
            <KpiCard
              label="Transactions"
              value={count(data.transactions.current)}
              definition="Sales completed in the period"
              comparison={<Change kpi={data.transactions} compareTo={compareLabel} kind="count" />}
              info="Each completed sale counts once, on the day it was completed. Cancelled and voided orders are not counted."
            />
            <KpiCard
              label="Average sale value"
              value={peso(data.averageSaleValue.current)}
              definition={
                data.transactions.current > 0
                  ? `(${peso(data.grossSales)} gross − ${peso(data.discounts)} discounts) ÷ ${count(data.transactions.current)} transactions`
                  : "Gross sales less discounts ÷ transactions"
              }
              comparison={<Change kpi={data.averageSaleValue} compareTo={compareLabel} />}
              info="What a customer spends per sale: gross sales less discounts, divided by transactions, as in the Sales Report. Returns are left out because a return is counted when it is refunded, often in a later period, not as part of the sale."
            />
            <KpiCard
              label="Units sold"
              className="md:col-span-2 xl:col-span-1"
              value={count(data.unitsSold.current)}
              definition="Units in sales completed in the period"
              comparison={<Change kpi={data.unitsSold} compareTo={compareLabel} kind="count" />}
              info="Units of every product in the completed sales counted under Transactions. Returned units are not taken off."
            />
          </div>
          <div className={KPI_GRID}>
            <KpiCard
              label="Other income"
              className="xl:col-span-2"
              value={peso(data.otherIncome.current)}
              definition={`${peso(data.forfeitedDeposits)} forfeited deposits + ${peso(data.keptChange)} kept change`}
              comparison={<Change kpi={data.otherIncome} compareTo={compareLabel} goodWhen="neutral" />}
              info="Money earned that is not a sale, so it is not part of net sales: downpayments kept when a client cancelled an institutional order (non-refundable), and change customers let the store keep at the counter."
            />
            <KpiCard
              label="Stock losses (at selling price)"
              value={peso(data.stockLosses.current)}
              definition={`${count(data.unitsLost)} ${data.unitsLost === 1 ? "unit" : "units"} · not deducted from net sales`}
              comparison={<Change kpi={data.stockLosses} compareTo={compareLabel} goodWhen="down" kind="money" />}
              info="Stock written off, refunded as unsellable, or damaged on delivery, valued at its selling price. Shown for information; never deducted from net sales."
            />
          </div>

          {/* Trend */}
          <Panel
            title="Collections over time"
            subtitle={`${periodLabel} · by the ${data.granularity}`}
            action={compareLabel ? <PreviousToggle checked={showPrevious} onChange={setShowPrevious} /> : undefined}
          >
            <SalesTrend
              data={data.trend}
              current={formatRange(data.dateFrom, data.dateTo)}
              previous={showPrevious && data.previousDateFrom && data.previousPeriodTo ? formatRange(data.previousDateFrom, data.previousPeriodTo) : null}
            />
          </Panel>

          {/* Branches, products, channels */}
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6">
            <Panel title="Net sales by branch" subtitle={periodLabel}>
              {data.salesByBranch.length === 0 ? (
                <p className="text-sm text-muted-foreground m-0">No branches to show.</p>
              ) : (
                <>
                  {activeBranches.length === 0 && <p className="text-sm text-muted-foreground m-0">No branch has sales in this period.</p>}
                  <ol className="flex flex-col gap-3.5 m-0 p-0 list-none">
                    {activeBranches.map((b) => (
                      <li key={b.locationId} className="min-w-0">
                        <div className="flex items-baseline justify-between gap-3 text-sm min-w-0">
                          <span className="min-w-0 truncate text-foreground" title={b.name}>{b.name}</span>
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
                  {idleBranches.length > 0 && (
                    <details className={cn("group text-xs text-muted-foreground", activeBranches.length > 0 && "mt-4 border-t border-border pt-3")}>
                      <summary className="cursor-pointer list-none inline-flex min-h-11 items-center gap-1 font-medium hover:text-foreground">
                        <span aria-hidden className="transition-transform group-open:rotate-90">›</span>
                        {idleBranches.length} {idleBranches.length === 1 ? "branch" : "branches"} with no sales this period
                      </summary>
                      <ul className="m-0 mt-1 p-0 list-none flex flex-col gap-1">
                        {idleBranches.map((b) => (
                          <li key={b.locationId} className="flex justify-between gap-3 min-w-0">
                            <span className="min-w-0 truncate" title={b.name}>{b.name}</span>
                            {(!!b.collections || !!b.otherIncome || !!b.refundsPending) && (
                              <span className="shrink-0 tabular-nums">
                                {[
                                  b.collections ? `Collections ${peso(b.collections)}` : null,
                                  b.otherIncome ? `Other income ${peso(b.otherIncome)}` : null,
                                  b.refundsPending ? `Refunds pending ${peso(b.refundsPending)}` : null,
                                ].filter(Boolean).join(" · ")}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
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
              ) : sellingChannels.length === 1 ? (
                <p className="text-sm text-foreground m-0">
                  All <span className="font-semibold tabular-nums">{peso(sellingChannels[0].netSales)}</span> of net sales came from{" "}
                  <span className="font-semibold">{sellingChannels[0].channel}</span>
                  <span className="text-muted-foreground">
                    {" "}({count(sellingChannels[0].transactions)} {sellingChannels[0].transactions === 1 ? "transaction" : "transactions"}).
                  </span>
                </p>
              ) : (
                <>
                  <div className="flex h-3 rounded-full overflow-hidden bg-muted gap-0.5" aria-hidden>
                    {sellingChannels.map((c) => (
                      <div key={c.channel} style={{ width: `${(c.netSales / channelTotal) * 100}%`, background: CHANNEL_COLORS[c.channel] }} />
                    ))}
                  </div>
                  <ul className="flex flex-col gap-3 m-0 mt-5 p-0 list-none">
                    {sellingChannels.map((c) => (
                      <li key={c.channel} className="flex items-center gap-3 text-sm min-w-0">
                        <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: CHANNEL_COLORS[c.channel] }} />
                        <span className="flex-1 min-w-0 truncate text-foreground" title={c.channel}>{c.channel}</span>
                        <span className="text-muted-foreground tabular-nums">{Math.round((c.netSales / channelTotal) * 100)}%</span>
                        <span className="w-28 text-right font-semibold text-foreground tabular-nums">{peso(c.netSales)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {channelTotal > 0 && channels.length > sellingChannels.length && (
                <p className="text-xs text-muted-foreground m-0 mt-4">
                  No sales from {channels.filter((c) => c.netSales <= 0).map((c) => c.channel).join(" or ")}.
                </p>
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
