"use client";

import { OnlineSalesReportBody } from "@/components/module-pos/OnlineSalesReportBody";
import { useUrlParam, useUrlTab } from "@/lib/useUrlTab";
import { useAuth } from "@/context/AuthContext";
import { POS_MODULES } from "@/lib/permissions";
import { useMyLocations } from "@/lib/useMyLocations";
import { isGeneralManager, isManager, isSuperUser, startingCashRule } from "@/lib/portal/roles";
import { VariationTableSkeleton } from "@/components/module-pos/VariationTable";
import { CalendarClock, ChevronDown, Search } from "lucide-react";
import { OrderTablePlaceholder } from "./OrderTablePlaceholder";
import type { CSSProperties, ReactNode } from "react";

import { compactSubtabClass, subtabClass, subtabListClass } from "@/components/ui/subtab-styles";
import { cn } from "@/lib/utils";
import { useSalesReportTabs } from "@/components/module-pos/salesReportTabs";
import { ProbeSkeleton } from "@/components/views/ViewProbe";

/*
 * Loading skeletons that mirror each page: real titles, tab labels and table headers,
 * the same containers and spacing, with pulsing blocks where the data will go.
 */

/** One pulsing placeholder block, in the owner dashboard's skeleton style. */
export function Bone({ className, style }: { className?: string; style?: CSSProperties }) {
  return <div aria-hidden className={cn("max-w-full animate-pulse rounded-2xl bg-primary/[0.07] dark:bg-primary/15", className)} style={style} />;
}

/** What a column holds, so its placeholder has the right shape. */
export type CellKind = "text" | "short" | "num" | "badge" | "button" | "stack" | "variation" | "stockVariation";

function CellBone({ kind }: { kind: CellKind }) {
  switch (kind) {
    case "short":
      return <Bone className="h-4 w-16 rounded-md" />;
    case "num":
      return <Bone className="h-4 w-16 rounded-md ml-auto" />;
    case "badge":
      return <Bone className="h-6 w-20 rounded-md" />;
    case "button":
      return <Bone className="h-8 w-20 rounded-lg" />;
    case "stack":
      return (
        <div className="space-y-1.5">
          <Bone className="h-4 w-28 rounded-md" />
          <Bone className="h-3 w-16 rounded-md" />
        </div>
      );
    case "stockVariation":
      return (
        <>
          <CellBone kind="variation" />
          <Bone className="mt-2 h-6 w-24 rounded-full" />
        </>
      );
    case "variation":
      return (
        <div className="flex gap-1.5">
          <Bone className="h-6 w-14 rounded-md" />
          <Bone className="h-6 w-12 rounded-md" />
          <Bone className="h-6 w-20 rounded-md" />
        </div>
      );
    default:
      return <Bone className="h-4 w-3/4 max-w-[180px] rounded-md" />;
  }
}

/** Placeholder rows for an existing table body: one cell per column, shaped by its kind. */
export function SkeletonRows({ columns, rows = 6, cellClassName = "px-5 py-4" }: {
  columns: CellKind[];
  rows?: number;
  cellClassName?: string;
}) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} aria-hidden className="border-b border-border last:border-b-0">
          {columns.map((kind, c) => (
            <td key={c} className={cn(cellClassName, "align-middle")}>
              <CellBone kind={kind} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

export interface SkeletonColumn {
  label: string;
  kind: CellKind;
  align?: "left" | "right" | "center";
  className?: string;
}

/** A table with its real header labels and placeholder rows, inside the given frame. */
export function SkeletonTable({ columns, rows = 6, frameClassName, headRowClassName, thClassName, cellClassName, minWidth }: {
  columns: SkeletonColumn[];
  rows?: number;
  frameClassName?: string;
  headRowClassName?: string;
  thClassName?: string;
  cellClassName?: string;
  minWidth?: number;
}) {
  return (
    <div className={cn("overflow-hidden", frameClassName)}>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse" style={minWidth ? { minWidth } : undefined}>
          <thead>
            <tr className={cn("border-b border-border bg-muted/30", headRowClassName)}>
              {columns.map((col) => (
                <th
                  key={col.label}
                  className={cn(
                    thClassName ?? "px-5 py-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider",
                    col.align === "right" && "!text-right",
                    col.align === "center" && "!text-center",
                    col.className
                  )}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <SkeletonRows columns={columns.map((c) => c.kind)} rows={rows} cellClassName={cellClassName} />
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Page title block with the real heading and description; dynamic bits are placeholders. */
function PageTitle({ title, subtitle, badge = true, action }: {
  title: string;
  subtitle: string;
  badge?: boolean;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-headline-md font-bold tracking-tight text-foreground">{title}</h1>
        <div className="flex items-center gap-2 mt-1 flex-wrap">
          <p className="text-sm text-muted-foreground">{subtitle}</p>
          {badge && <Bone className="h-5 w-40 rounded-md" />}
        </div>
      </div>
      {action}
    </div>
  );
}

/** Underlined tab row used while the page loads; all tabs are inactive. */
function SubtabSkeleton({ labels, shortLabels, active }: { labels: string[]; shortLabels?: string[]; active?: number }) {
  return (
    <div className={subtabListClass}>
      {labels.map((label, i) => (
        <span
          key={label}
          data-state={i === active ? "active" : "inactive"}
          className={cn(subtabClass, shortLabels && compactSubtabClass)}
        >
          {shortLabels ? (
            <>
              <span className="md:hidden">{shortLabels[i]}</span>
              <span className="hidden md:inline">{label}</span>
            </>
          ) : label}
        </span>
      ))}
    </div>
  );
}

function Shell({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div role="status" aria-label={label} className={cn("w-full min-h-full py-8 px-6 md:px-8 space-y-6", className)}>
      {children}
    </div>
  );
}

/** Generic page placeholder, used before we know which page's layout applies. */
export function PageSkeleton({ label = "Loading page" }: { label?: string }) {
  return (
    <Shell label={label}>
      <div className="space-y-2.5">
        <Bone className="h-8 w-56 rounded-lg" />
        <Bone className="h-4 w-80 max-w-full rounded-md" />
      </div>
      <Bone className="h-10 w-80 max-w-full rounded-xl" />
      <Bone className="h-96" />
    </Shell>
  );
}

// ── Stock Management ────────────────────────────────────────────────

function StockCardBone() {
  return (
    <div aria-hidden className="rounded-xl border border-border bg-card overflow-hidden flex flex-col">
      <div className="h-1 w-full bg-muted" />
      <div className="p-4 sm:p-5 flex flex-col gap-3">
        <Bone className="h-3 w-24 rounded-md" />
        <Bone className="h-5 w-40 rounded-md" />
        <CellBone kind="stockVariation" />
        <div className="flex items-end justify-between mt-3">
          <Bone className="h-9 w-20 rounded-lg" />
          <Bone className="h-6 w-20 rounded-md" />
        </div>
        <div className="space-y-1.5">
          <div className="flex justify-between">
            <Bone className="h-3 w-20 rounded-md" />
            <Bone className="h-3 w-8 rounded-md" />
          </div>
          <Bone className="h-1.5 w-full rounded-full" />
        </div>
        <Bone className="h-9 w-full rounded-lg mt-1" />
      </div>
    </div>
  );
}

/** Stock Levels content: the search box, then cards (grid view) or the stock table. */
export function StockLevelsSkeleton({ viewMode = "grid", withSearch = true }: { viewMode?: "grid" | "table"; withSearch?: boolean }) {
  return (
    <div className="w-full min-w-0" role="status" aria-label="Loading stock levels">
      {withSearch && <Bone className="mb-5 h-10 w-full sm:max-w-[280px] rounded-xl" />}
      <div className="space-y-2.5 md:hidden">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} aria-hidden className="rounded-xl border border-border bg-card p-3.5">
            <div className="flex items-start justify-between">
              <div>
                <Bone className="h-4 w-20 rounded-md" />
                <Bone className="mt-0.5 h-4 w-32 rounded-md" />
                <div className="mt-1.5"><CellBone kind="stockVariation" /></div>
              </div>
              <Bone className="h-7 w-10 rounded-md" />
            </div>
            <div className="mt-3 flex items-center gap-3">
              <Bone className="h-2 flex-1 rounded-full" />
              <Bone className="h-9 w-20 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
      {viewMode === "table" ? (
        <SkeletonTable
          frameClassName="hidden md:block bg-card border border-border rounded-2xl shadow-sm"
          thClassName="px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider"
          cellClassName="px-6 py-4"
          rows={7}
          columns={[
            { label: "Variation", kind: "stockVariation" },
            { label: "Product", kind: "text" },
            { label: "Location", kind: "badge" },
            { label: "Available Stock", kind: "num", align: "right" },
            { label: "Min. Threshold", kind: "num", align: "right" },
            { label: "Status", kind: "badge", align: "center" },
            { label: "Action", kind: "button", align: "center" },
          ]}
        />
      ) : (
        <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-3 gap-5">
          {Array.from({ length: 6 }, (_, i) => (
            <StockCardBone key={i} />
          ))}
        </div>
      )}
    </div>
  );
}

export type StockManagementTab = "levels" | "receive" | "requests" | "history" | "losses";

/** The Stock Management page while it loads, showing the tab being opened (Stock Levels by default). */
/** The Stock Levels location picker while branches load: its height (compact select) and about its width. */
export function LocationPickerBone() {
  return <Bone className="h-8 w-44 rounded-[10px]" />;
}

export function StockManagementSkeleton({ tab = "levels", showBranch = false }: { tab?: StockManagementTab; showBranch?: boolean }) {
  return (
    <Shell label="Loading stock">
      <PageTitle
        title="Stock Management"
        subtitle="Monitor stock levels, manage adjustments, and record new arrivals."
      />
      <SubtabSkeleton
        labels={["Stock Levels", "Receive Stock", "Stock Requests", "Stock History Log", "Stock Losses"]}
        shortLabels={["Levels", "Receive", "Requests", "History", "Losses"]}
      />
      {tab === "receive" ? (
        <ReceiveStockSkeleton />
      ) : tab === "requests" ? (
        <StockRequestsSkeleton showBranch={showBranch} />
      ) : tab === "history" ? (
        <StockHistorySkeleton />
      ) : tab === "losses" ? (
        <StockLossesSkeleton showBranch={showBranch} />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-card p-3 md:p-4">
            <Bone className="h-10 w-full rounded-xl md:mr-auto md:max-w-[320px]" />
            <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider max-md:sr-only">Location:</span>
            <LocationPickerBone />
            <Bone className="hidden md:block h-10 w-[72px] rounded-lg" />
          </div>
          <StockLevelsSkeleton withSearch={false} />
        </div>
      )}
    </Shell>
  );
}

// ── Stock table columns ──
// The live tables and their skeletons share these widths (with table-fixed), so a column sits in
// the same place while loading and once the rows arrive.

/** Column widths for a fixed-layout table. */
export function ColGroup({ widths }: { widths: readonly string[] }) {
  return (
    <colgroup>
      {widths.map((width, i) => <col key={i} style={{ width }} />)}
    </colgroup>
  );
}

/** Reference, Items, Units, Destination, Status, Action. */
export const PENDING_DELIVERY_COLUMNS = ["15%", "27%", "8%", "15%", "20%", "15%"] as const;
export const PENDING_DELIVERY_TABLE = "w-full min-w-[900px] table-fixed text-left border-collapse";

/** Request, Item, (Branch), Qty, Status, Requested, Action. */
export const stockRequestColumns = (showBranch: boolean) =>
  showBranch ? ["13%", "22%", "12%", "9%", "15%", "13%", "16%"] : ["14%", "30%", "9%", "16%", "14%", "17%"];
export const STOCK_REQUEST_TABLE = "w-full min-w-[960px] table-fixed text-left text-sm";

/** Date, Product, Qty, Reference, Notes, Actions. */
export const STOCK_HISTORY_COLUMNS = ["19%", "27%", "8%", "15%", "20%", "11%"] as const;
export const STOCK_HISTORY_TABLE = "w-full min-w-[900px] table-fixed text-left border-collapse";

/** Recorded, Item, (Branch), Reason, Units, Value lost, Recorded by, Actions. */
export const stockLossColumns = (showBranch: boolean) =>
  showBranch ? ["19%", "17%", "11%", "14%", "7%", "11%", "11%", "10%"] : ["20%", "21%", "15%", "8%", "12%", "13%", "11%"];
export const STOCK_LOSS_TABLE = "w-full min-w-[1000px] table-fixed text-left text-sm";

/** An outline button as it looks while its list loads (disabled). */
function GhostButton({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span aria-hidden className={cn("inline-flex h-9 items-center gap-2 rounded-lg border border-input bg-background px-3 text-sm font-medium opacity-50", className)}>
      {children}
    </span>
  );
}

const STOCK_TH = "px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider";

// ── Receive Stock ──

/** Pending delivery rows: reference and date, item lines with SKU chips, units, destination, status, Receive. */
export function PendingDeliveryRowSkeletons({ rows = 5 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} aria-hidden className="align-top">
          <td className="px-6 py-4">
            <Bone className="h-4 w-24 rounded-md" />
            <Bone className="mt-1.5 h-3 w-36 rounded-md" />
          </td>
          <td className="px-6 py-4">
            <div className="space-y-2">
              {Array.from({ length: 1 + (r % 3) }, (_, l) => (
                <div key={l} className="flex items-center gap-2">
                  <Bone className="h-4 w-32 rounded-md" />
                  <Bone className="h-4 w-16 rounded" />
                  <Bone className="h-3 w-6 rounded-md" />
                </div>
              ))}
            </div>
          </td>
          <td className="px-6 py-4"><Bone className="ml-auto h-4 w-8 rounded-md" /></td>
          <td className="px-6 py-4"><Bone className="h-6 w-24 rounded-lg" /></td>
          <td className="px-6 py-4"><Bone className="h-5 w-28 rounded-full" /></td>
          <td className="px-6 py-4"><Bone className="mx-auto h-8 w-[74px] rounded-lg" /></td>
        </tr>
      ))}
    </>
  );
}

/** Pending delivery cards (phones): reference, destination and date, units, item lines, Receive. */
export function PendingDeliveryCardSkeletons({ cards = 3 }: { cards?: number }) {
  return (
    <>
      {Array.from({ length: cards }, (_, c) => (
        <li key={c} aria-hidden className="rounded-xl border border-gray-200 dark:border-gray-800 p-3.5 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <Bone className="h-4 w-24 rounded-md" />
              <Bone className="mt-1.5 h-3 w-40 rounded-md" />
            </div>
            <div className="flex shrink-0 flex-col items-end">
              <Bone className="h-5 w-8 rounded-md" />
              <Bone className="mt-1 h-2.5 w-7 rounded" />
            </div>
          </div>
          <div className="space-y-1.5">
            {Array.from({ length: 1 + (c % 2) }, (_, l) => (
              <div key={l} className="flex items-center justify-between gap-2">
                <Bone className="h-3 w-36 rounded-md" />
                <Bone className="h-3 w-5 rounded-md" />
              </div>
            ))}
          </div>
          <Bone className="h-10 w-full rounded-lg" />
        </li>
      ))}
    </>
  );
}

/** Receive Stock while the pending deliveries load. */
export function ReceiveStockSkeleton() {
  return (
    <div role="status" aria-label="Loading pending deliveries" className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4 sm:p-6 shadow-sm flex flex-col gap-5 sm:gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-lg font-bold text-gray-900 dark:text-white">Pending Deliveries</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-0.5">Confirm stock arrivals sent from the commissary.</p>
        </div>
        <GhostButton className="self-start rounded-xl px-4 sm:self-auto">Refresh</GhostButton>
      </div>
      <Bone className="h-10 w-full rounded-xl sm:max-w-[320px]" />
      <ul className="md:hidden flex flex-col gap-2.5 m-0 p-0 list-none">
        <PendingDeliveryCardSkeletons />
      </ul>
      <div className="hidden md:block border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden bg-white dark:bg-gray-900 shadow-sm">
        <div className="overflow-x-auto">
        <table className={PENDING_DELIVERY_TABLE}>
        <ColGroup widths={PENDING_DELIVERY_COLUMNS} />
          <thead>
            <tr className="border-b border-gray-200 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/50">
              {["Reference", "Items", "Units", "Destination", "Status", "Action"].map((label) => (
                <th key={label} className={cn(STOCK_TH, label === "Units" && "!text-right", label === "Action" && "!text-center")}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
            <PendingDeliveryRowSkeletons />
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
}

// ── Stock Requests ──

const REQUEST_FILTER_LABELS = ["Open", "Received", "Rejected", "Cancelled", "All"];

/** The status filter chips with their counts still loading. */
export function StockRequestFilterSkeleton({ active = 0 }: { active?: number }) {
  return (
    <div className="flex flex-wrap gap-1.5" aria-hidden>
      {REQUEST_FILTER_LABELS.map((label, i) => (
        <span
          key={label}
          className={cn(
            "inline-flex items-center gap-2 rounded-[10px] px-3 py-2 text-sm font-medium",
            i === active ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground",
          )}
        >
          {label}
          <Bone className="h-4 w-6 rounded-full" />
        </span>
      ))}
    </div>
  );
}

/** Request rows: ID, item and progress, branch, quantity, status, requested when/by, View request. */
export function StockRequestRowSkeletons({ rows = 4, showBranch }: { rows?: number; showBranch: boolean }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} aria-hidden className="align-top">
          <td className="px-6 py-4"><Bone className="h-4 w-24 rounded-md" /></td>
          <td className="px-6 py-4">
            <Bone className="h-4 w-44 rounded-md" />
            <Bone className="mt-1.5 h-3 w-56 rounded-md" />
          </td>
          {showBranch && <td className="px-6 py-4"><Bone className="h-6 w-24 rounded-lg" /></td>}
          <td className="px-6 py-4"><Bone className="h-4 w-8 rounded-md" /></td>
          <td className="px-6 py-4"><Bone className="h-5 w-24 rounded-full" /></td>
          <td className="px-6 py-4">
            <Bone className="h-3 w-24 rounded-md" />
            <Bone className="mt-1.5 h-3 w-20 rounded-md" />
          </td>
          <td className="px-6 py-4"><Bone className="h-8 w-[108px] rounded-lg" /></td>
        </tr>
      ))}
    </>
  );
}

/** Request cards (phones): item, ID and date, status, progress line, View request. */
export function StockRequestCardSkeletons({ cards = 3 }: { cards?: number }) {
  return (
    <>
      {Array.from({ length: cards }, (_, c) => (
        <li key={c} aria-hidden className="rounded-xl border border-border bg-card p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <Bone className="h-4 w-3/4 rounded-md" />
              <Bone className="mt-1.5 h-3 w-1/2 rounded-md" />
            </div>
            <Bone className="h-5 w-20 rounded-full" />
          </div>
          <Bone className="mt-2.5 h-3 w-2/3 rounded-md" />
          <Bone className="mt-3 h-8 w-[108px] rounded-lg" />
        </li>
      ))}
    </>
  );
}

/** Stock Requests while the list loads. */
export function StockRequestsSkeleton({ showBranch = false }: { showBranch?: boolean }) {
  return (
    <div role="status" aria-label="Loading stock requests" className="space-y-4">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="m-0 text-lg font-bold text-foreground">Stock Requests</h2>
          <Bone className="mt-1.5 h-4 w-72 max-w-full rounded-md" />
        </div>
        <GhostButton className="self-start sm:self-auto">Refresh</GhostButton>
      </div>
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 md:flex-row md:items-center md:justify-between md:p-4">
        <StockRequestFilterSkeleton />
        <Bone className="h-10 w-full rounded-xl md:max-w-[280px]" />
      </div>
      <ul className="m-0 flex list-none flex-col gap-2 p-0 md:hidden">
        <StockRequestCardSkeletons />
      </ul>
      <div className="hidden overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-gray-900 md:block">
        <div className="overflow-x-auto">
        <table className={STOCK_REQUEST_TABLE}>
        <ColGroup widths={stockRequestColumns(showBranch)} />
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50/50 dark:border-gray-800 dark:bg-gray-800/50">
              {["Request", "Item", ...(showBranch ? ["Branch"] : []), "Qty", "Status", "Requested", "Action"].map((label) => (
                <th key={label} className={STOCK_TH}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
            <StockRequestRowSkeletons showBranch={showBranch} />
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
}

// ── Stock History Log ──

/** History rows: date and time, product with variation badges, quantity, reference, notes, View. */
export function StockMovementRowSkeletons({ rows = 6 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} aria-hidden className="border-b border-gray-100 dark:border-gray-800 last:border-b-0">
          <td className="px-4 sm:px-6 py-4"><Bone className="h-4 w-28 rounded-md" /></td>
          <td className="px-4 sm:px-6 py-4">
            <Bone className="h-4 w-36 rounded-md" />
            <div className="mt-1.5 flex gap-1.5">
              <Bone className="h-5 w-14 rounded-md" />
              <Bone className="h-5 w-12 rounded-md" />
            </div>
          </td>
          <td className="px-4 sm:px-6 py-4"><Bone className="mx-auto h-4 w-8 rounded-md" /></td>
          <td className="px-4 sm:px-6 py-4"><Bone className="h-4 w-24 rounded-md" /></td>
          <td className="px-4 sm:px-6 py-4 hidden sm:table-cell"><Bone className="h-4 w-40 rounded-md" /></td>
          <td className="px-4 sm:px-6 py-4"><Bone className="h-8 w-14 rounded-lg" /></td>
        </tr>
      ))}
    </>
  );
}

/** History rows on phones: product, variation badges, quantity, then date and reference beside View. */
export function StockMovementCardSkeletons({ rows = 5 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <li key={r} aria-hidden className="px-4 py-3.5 flex flex-col gap-1.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <Bone className="h-4 w-40 rounded-md" />
              <div className="mt-1.5 flex gap-1.5">
                <Bone className="h-5 w-14 rounded-md" />
                <Bone className="h-5 w-12 rounded-md" />
              </div>
            </div>
            <Bone className="h-5 w-8 rounded-md" />
          </div>
          <div className="flex items-end justify-between gap-3">
            <div className="flex items-center gap-2">
              <Bone className="h-3 w-24 rounded-md" />
              <Bone className="h-3 w-28 rounded-md" />
            </div>
            <Bone className="h-8 w-14 rounded-lg" />
          </div>
        </li>
      ))}
    </>
  );
}

const HISTORY_TH = "px-4 sm:px-6 py-4 text-[10px] sm:text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap";

/** Stock History Log while the movements load. */
export function StockHistorySkeleton() {
  return (
    <div role="status" aria-label="Loading stock history" className="w-full min-w-0">
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl shadow-sm overflow-hidden">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between px-4 py-4 sm:px-6 sm:py-5 border-b border-gray-200 dark:border-gray-700">
          <div>
            <h3 className="text-lg font-bold text-gray-900 dark:text-white">Stock History Log</h3>
            <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">Recent stock arrivals and adjustments</p>
          </div>
          <Bone className="h-10 w-full rounded-xl sm:max-w-[320px]" />
        </div>
        <ul className="md:hidden divide-y divide-gray-100 dark:divide-gray-800 m-0 p-0 list-none">
          <StockMovementCardSkeletons />
        </ul>
        <div className="hidden md:block overflow-x-auto">
          <table className={STOCK_HISTORY_TABLE}>
          <ColGroup widths={STOCK_HISTORY_COLUMNS} />
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50">
                <th className={HISTORY_TH}>Date</th>
                <th className={HISTORY_TH}>Product</th>
                <th className={cn(HISTORY_TH, "text-center")}>Qty</th>
                <th className={HISTORY_TH}>Reference</th>
                <th className={cn(HISTORY_TH, "hidden sm:table-cell")}>Notes</th>
                <th className={HISTORY_TH}>Actions</th>
              </tr>
            </thead>
            <tbody>
              <StockMovementRowSkeletons />
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ── Stock Losses ──

/** Loss rows: recorded when and #, item and size, branch, reason pill, units, value and each, by, View. */
export function StockLossRowSkeletons({ rows = 5, showBranch }: { rows?: number; showBranch: boolean }) {
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} aria-hidden className="border-b border-border/60 last:border-0">
          <td className="px-5 py-3.5 align-top">
            <Bone className="h-4 w-36 rounded-md" />
            <Bone className="mt-1.5 h-3 w-14 rounded-md" />
          </td>
          <td className="px-5 py-3.5 align-top">
            <Bone className="h-4 w-32 rounded-md" />
            <Bone className="mt-1.5 h-3 w-20 rounded-md" />
          </td>
          {showBranch && <td className="px-5 py-3.5 align-top"><Bone className="h-4 w-24 rounded-md" /></td>}
          <td className="px-5 py-3.5 align-top"><Bone className="h-5 w-20 rounded-full" /></td>
          <td className="px-5 py-3.5 align-top"><Bone className="h-4 w-8 rounded-md" /></td>
          <td className="px-5 py-3.5 align-top">
            <Bone className="h-4 w-16 rounded-md" />
            <Bone className="mt-1.5 h-3 w-14 rounded-md" />
          </td>
          <td className="px-5 py-3.5 align-top"><Bone className="h-4 w-24 rounded-md" /></td>
          <td className="px-5 py-3.5 align-top"><Bone className="h-8 w-14 rounded-lg" /></td>
        </tr>
      ))}
    </>
  );
}

/** Stock Losses (with its heading) while the list loads. */
export function StockLossesSkeleton({ showBranch = false }: { showBranch?: boolean }) {
  return (
    <div role="status" aria-label="Loading stock losses" className="space-y-4">
      <div>
        <h2 className="text-lg font-bold text-foreground">Stock Losses</h2>
        <p className="text-sm text-muted-foreground">Stock written off as unsellable: expired, damaged or mishandled items.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {["Losses recorded", "Units written off", "Sales value lost"].map((label) => (
          <div key={label} className="rounded-xl border border-border bg-card p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
            <Bone className="mt-1 h-8 w-24 rounded-md" />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Bone className="h-10 w-full rounded-xl sm:w-56" />
        <GhostButton className="self-start sm:self-auto">Refresh</GhostButton>
      </div>
      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className={STOCK_LOSS_TABLE}>
          <ColGroup widths={stockLossColumns(showBranch)} />
            <thead>
              <tr className="border-b border-border bg-muted/40 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {["Recorded", "Item", ...(showBranch ? ["Branch"] : []), "Reason", "Units", "Value lost", "Recorded by", "Actions"].map((label) => (
                  <th key={label} className="px-5 py-3.5">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <StockLossRowSkeletons showBranch={showBranch} />
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ── Order Management ────────────────────────────────────────────────

const ORDER_TABS = ["Active", "Paid", "Completed", "Refunds", "Voids", "Cancelled"];

export const orderListColumns: SkeletonColumn[] = [
  { label: "Date", kind: "short", className: "w-[14%]" },
  { label: "Customer", kind: "stack", className: "w-[21%]" },
  { label: "Order ID & Location", kind: "stack", className: "w-[25%]" },
  { label: "Total", kind: "short", className: "w-[11%]" },
  { label: "Status", kind: "badge", className: "w-[16%]" },
  { label: "Actions", kind: "button", className: "w-[13%]" },
];

/** Orders list content: the list table (default) or order cards (grid view / phones). */
export function OrderListSkeleton({ viewMode = "list", onRows }: { viewMode?: "grid" | "list"; onRows?: (rows: number) => void }) {
  return (
    <div role="status" aria-label="Loading orders">
      {viewMode === "grid" ? (
        <div className="grid gap-3 min-[769px]:gap-6 min-[769px]:grid-cols-[repeat(auto-fill,minmax(450px,1fr))]">
          {Array.from({ length: 4 }, (_, i) => (
            <Bone key={i} className="h-56 rounded-xl" />
          ))}
        </div>
      ) : (
        <OrderTablePlaceholder columns={orderListColumns} onRows={onRows} />
      )}
      <div aria-hidden className="flex items-center justify-between gap-2 border-t border-border px-3 py-2">
        <Bone className="h-3 w-24 rounded-md" />
        <div className="flex gap-2">
          {["Previous", "Next"].map(label => (
            <span key={label} className="inline-flex h-8 items-center rounded-md border border-input px-3 text-xs opacity-50">{label}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function OrderManagementSkeleton() {
  // Manager PIN is only for those who approve refunds and voids, as on the live page; never for cashiers.
  const { can } = useAuth();
  const showManagerPin = can(POS_MODULES.ORDER_MANAGEMENT, "approve");
  return (
    <Shell label="Loading orders" className="space-y-3 px-4 pt-8 pb-4 md:px-5">
      <div className="mx-2 flex flex-col lg:flex-row lg:items-center justify-between gap-5 pb-3 md:mx-3">
        <PageTitle title="Order Management" subtitle="Track and manage all orders" />
        {showManagerPin && (
          <div className="flex items-center gap-3">
            <Bone className="h-10 w-36 rounded-xl" />
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-border bg-card p-3 md:p-4">
        {ORDER_TABS.map((label, i) => (
          <span
            key={label}
            className={cn(
              "inline-flex items-center gap-2 rounded-[10px] px-3 py-2 text-sm font-medium",
              i === 0 ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground"
            )}
          >
            {label}
            <Bone className="h-4 w-6 rounded-full" />
          </span>
        ))}
      </div>
      <div className="min-w-0 min-[769px]:overflow-hidden min-[769px]:rounded-xl min-[769px]:border min-[769px]:border-border min-[769px]:bg-card min-[769px]:shadow-sm">
        <div aria-hidden className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
          <div className="flex h-9 w-full items-center gap-2 rounded-md border border-input px-3 text-sm text-muted-foreground sm:w-80">
            <Search className="size-4" /> Search order or reference
          </div>
          {["All Channels", "All Statuses"].map(label => (
            <span key={label} className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-input px-3 text-xs font-semibold">
              {label}<ChevronDown className="size-4 text-muted-foreground" />
            </span>
          ))}
        </div>
        <OrderListSkeleton />
      </div>
    </Shell>
  );
}

// ── Product Management ──────────────────────────────────────────────

export function ProductManagementSkeleton() {
  return (
    <Shell label="Loading products">
      <PageTitle
        title="Product Management"
        subtitle="Set selling prices for products from IMS"
        badge={false}
      />
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-4">
        {["Active Items", "Priced", "Needs Price", "Price Changes"].map((label) => (
          <div key={label} className="rounded-xl border border-border bg-card p-3 sm:p-5">
            <div className="text-[10px] sm:text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1 sm:mb-2">{label}</div>
            <Bone className="h-8 w-14 rounded-lg" />
          </div>
        ))}
      </div>
      <SubtabSkeleton labels={["Pricing Configuration", "Price History"]} shortLabels={["Pricing", "History"]} />
      <div className="space-y-4">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-foreground">Pricing Configuration</h2>
          <p className="mt-1 text-sm text-muted-foreground">Selling prices for each product variation. Use Edit to change what the branch charges and upload updated images.</p>
        </div>
        <VariationTableSkeleton />
      </div>
    </Shell>
  );
}

// ── Location Management ─────────────────────────────────────────────

const LOCATION_TH = "px-5 py-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider";

/** Branches table body while it loads (inside the page's table card). */
export function BranchTableSkeleton() {
  return (
    <SkeletonTable
      minWidth={640}
      rows={5}
      thClassName={LOCATION_TH}
      columns={[
        { label: "Name", kind: "text", className: "w-[32%]" },
        { label: "Type", kind: "badge", className: "w-[22%]" },
        { label: "Status", kind: "badge", className: "w-[24%]" },
        { label: "Actions", kind: "button" },
      ]}
    />
  );
}

/** The Manage Branch dialog's staff list while assignments load: role headings with names under them. */
export function BranchStaffSkeleton() {
  return (
    <div aria-hidden className="space-y-2">
      {[2, 1].map((names, group) => (
        <div key={group} className="space-y-1">
          <Bone className="h-3 w-16 rounded-md" />
          {Array.from({ length: names }, (_, i) => (
            <div key={i} className="flex min-h-6 items-center">
              <Bone className={cn("h-3 rounded-md", i % 2 ? "w-24" : "w-32")} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Staff table body while it loads (inside the page's table card). */
export function StaffTableSkeleton() {
  return (
    <SkeletonTable
      minWidth={720}
      rows={5}
      thClassName={LOCATION_TH}
      columns={[
        { label: "Employee", kind: "stack", className: "w-[28%]" },
        { label: "Role", kind: "badge", className: "w-[18%]" },
        { label: "Assigned Location", kind: "badge", className: "w-[32%]" },
        { label: "Actions", kind: "button" },
      ]}
    />
  );
}

export function LocationManagementSkeleton({ tab = "branches" }: { tab?: "branches" | "staff" }) {
  const staff = tab === "staff";
  return (
    <Shell label="Loading locations">
      <div>
        <h1 className="text-headline-md font-bold tracking-tight text-foreground">Location Management</h1>
        <p className="text-sm text-muted-foreground mt-1">Manage branches and assign staff to the locations they work at.</p>
      </div>
      <div className="space-y-4">
        {/* No tab is chosen while the page loads, as on the other pages. */}
        <SubtabSkeleton labels={["Branches", "Staff Assignment"]} />
        <div className="rounded-xl border border-border bg-card p-6 flex items-start justify-between gap-4">
          <div className="space-y-2 flex-1">
            <p className="text-base font-semibold text-foreground m-0">{staff ? "Staff Assignment" : "Branches"}</p>
            <Bone className="h-4 w-full max-w-[36rem] rounded-md" />
          </div>
          {!staff && <Bone className="h-8 w-28 rounded-md" />}
        </div>
        <div className="bg-card border border-border rounded-xl shadow-sm overflow-hidden">
          {staff ? <StaffTableSkeleton /> : <BranchTableSkeleton />}
        </div>
      </div>
    </Shell>
  );
}

// ── Sales Processing ────────────────────────────────────────────────

/** Product Catalog content while products load: category heading and product cards (or list rows). */
export function ProductCatalogSkeleton({ view = "grid", isMobile = false }: { view?: "grid" | "list"; isMobile?: boolean }) {
  const heading = (
    <div className={cn("flex items-center gap-4", isMobile ? "mb-3" : "mb-4")}>
      <Bone className="h-3 w-24 rounded-md" />
      <div className="h-px flex-1 bg-gradient-to-r from-border to-transparent" />
    </div>
  );
  if (view === "list") {
    return (
      <div role="status" aria-label="Loading products" className="flex flex-col gap-2">
        {heading}
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3">
            <div className="flex-1 space-y-1.5">
              <Bone className="h-4 w-44 rounded-md" />
              <Bone className="h-3 w-28 rounded-md" />
            </div>
            <Bone className="h-5 w-16 rounded-md" />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div role="status" aria-label="Loading products">
      {heading}
      <div className={cn("grid grid-cols-1", isMobile ? "gap-3" : "gap-4")}>
        {Array.from({ length: 4 }, (_, i) => (
          // Same shape as a product card: icon tile, name, variation badges and price, stock pill.
          <div key={i} className={cn("flex items-center gap-3.5 border border-border rounded-xl bg-card", isMobile ? "p-2.5" : "p-3.5")}>
            <Bone className={cn("shrink-0 rounded-xl", isMobile ? "w-11 h-11" : "w-14 h-14")} />
            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex justify-between items-center gap-2">
                <Bone className="h-5 w-40 rounded-md" />
                <Bone className="h-5 w-32 rounded-full" />
              </div>
              <CellBone kind="variation" />
              <Bone className="h-6 w-16 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SalesProcessingSkeleton() {
  const { user } = useAuth();
  // As on the live page: roles exempt from starting cash (owner, General Manager) show nothing
  // top-right; managers show the summary only; only cashiers get End Shift.
  const showStartingCash = startingCashRule(user?.role) !== "exempt";
  const showEndShift = user?.role === "Cashier";
  return (
    <Shell label="Loading sales processing" className="pb-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-headline-md font-bold tracking-tight text-foreground">Sales Processing</h1>
          <div className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
            <span>Process walk-in and institutional orders</span>
            <Bone className="h-5 w-40 rounded-md" />
          </div>
        </div>
        {/* Starting cash summary, then End Shift, as in the live header. */}
        {showStartingCash && (
          <div className="flex items-center gap-3">
            <div className="flex flex-col items-end gap-1">
              <Bone className="h-3 w-20 rounded-md" />
              <Bone className="h-4 w-28 rounded-md" />
            </div>
            {showEndShift && <Bone className="h-9 w-[7.5rem] rounded-xl" />}
          </div>
        )}
      </div>
      <div className="grid gap-6 grid-cols-1 md:grid-cols-[1fr_420px]">
        <div className="rounded-2xl border border-border bg-card overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center justify-between">
            <h2 className="text-xl font-bold m-0">Product Catalog</h2>
            <Bone className="h-9 w-[72px] rounded-lg" />
          </div>
          {/* Same padding and reserved scrollbar gutter as the real catalog, so the columns match. */}
          <div className="p-5 overflow-y-auto custom-scrollbar [scrollbar-gutter:stable]">
            <ProductCatalogSkeleton />
          </div>
        </div>
        <div className="rounded-2xl border border-border bg-card overflow-hidden flex flex-col min-h-[28rem]">
          <div className="px-5 py-4 border-b border-border">
            <Bone className="h-6 w-36 rounded-lg" />
          </div>
          <div className="p-5 space-y-3 flex-1">
            <Bone className="h-16 rounded-xl" />
            <Bone className="h-16 rounded-xl" />
          </div>
          <div className="p-5 border-t border-border space-y-3">
            <Bone className="h-5 w-full rounded-md" />
            <Bone className="h-11 w-full rounded-xl" />
          </div>
        </div>
      </div>
    </Shell>
  );
}

// ── Sales Report ────────────────────────────────────────────────────

/**
 * The Sales summary while it loads: the same rows as the live table (summary lines, the two
 * bold totals, then the sales statistics), with placeholders where the figures go.
 */
const SUMMARY_SKELETON_ROWS: { label: string; indent?: boolean; strong?: boolean; subtotal?: boolean }[] = [
  { label: "Gross sales" },
  { label: "Less: Sales discounts (Senior Citizen / PWD)", indent: true },
  { label: "Less: Sales returns (approved refunds)", indent: true },
  { label: "Net sales", strong: true },
  { label: "Other income: forfeited deposits", indent: true },
  { label: "Other income: kept change (misc.)", indent: true },
  { label: "Net sales and other income", subtotal: true },
];
const STATS_SKELETON_ROWS = [
  "Number of transactions",
  "Units sold",
  "Refunds approved",
  "Units lost (stock losses)",
  "Average sale value",
];

function SalesSummarySkeleton() {
  const TH = "px-5 py-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider whitespace-nowrap";
  const TD = "px-5 py-3.5 text-sm align-middle";
  const figures = (strong?: boolean) =>
    [24, 24, 20, 14].map((w, i) => (
      <td key={i} className={TD}>
        <Bone className={cn("ml-auto rounded-md", strong ? "h-4" : "h-3.5")} style={{ width: `${w * 4}px` }} />
      </td>
    ));
  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse" style={{ minWidth: 680 }}>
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
            {SUMMARY_SKELETON_ROWS.map((r) => (
              <tr
                key={r.label}
                className={
                  r.strong
                    ? "border-t-2 border-border bg-primary/5"
                    : r.subtotal
                      ? "border-t border-b border-border"
                      : "border-b border-border last:border-b-0"
                }
              >
                <td
                  className={cn(
                    TD,
                    r.indent && "pl-9",
                    r.strong ? "font-bold text-foreground" : r.subtotal ? "font-semibold text-foreground" : "font-medium text-muted-foreground"
                  )}
                >
                  {r.label}
                </td>
                {figures(r.strong)}
              </tr>
            ))}
            <tr>
              <td colSpan={5} className="px-5 pt-5 pb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground border-t border-border">
                Sales statistics
              </td>
            </tr>
            {STATS_SKELETON_ROWS.map((label) => (
              <tr key={label} className="border-b border-border last:border-b-0">
                <td className={cn(TD, "font-medium text-muted-foreground")}>{label}</td>
                {figures()}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * The General Manager's daily auto-submission bar (DailyAutoSubmission) while its status loads: the same
 * collapsed row, with the scope api-pos always sends, the status pill and the schedule line as placeholders.
 */
export function DailyAutoSubmissionSkeleton() {
  return (
    <div role="status" aria-label="Loading the daily auto-submission" className="rounded-2xl border border-border bg-card overflow-hidden print:hidden">
      <div className="flex w-full items-start gap-3 px-5 py-4">
        <CalendarClock aria-hidden className="h-5 w-5 shrink-0 mt-0.5 text-primary" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">Daily auto-submission · All Locations Sales Summary</span>
            <span className="flex h-5 items-center"><Bone className="h-5 w-32 rounded-full" /></span>
          </div>
          <div className="mt-1 flex h-4 items-center"><Bone className="h-3 w-[36rem] max-w-full rounded-md" /></div>
        </div>
        <ChevronDown aria-hidden className="h-4 w-4 shrink-0 mt-1 text-muted-foreground" />
      </div>
    </div>
  );
}

/** A numbered report section, as the live report draws it. */
function ReportSectionSkeleton({ number, title, subtitle, children }: {
  number: number;
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-border bg-card p-5 sm:p-6 min-w-0">
      <div className="mb-5">
        <p className="text-base font-semibold text-foreground m-0">
          <span className="text-primary mr-2 tabular-nums">{number}.</span>
          {title}
        </p>
        {subtitle && <p className="text-xs text-muted-foreground mt-1 m-0">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

const REPORT_TH = "px-5 py-4 text-xs font-semibold text-muted-foreground uppercase tracking-wider whitespace-nowrap";
const REPORT_TD = "px-5 py-3.5 text-sm align-middle";

/** A report table: real headers, placeholder rows (first column text, the rest figures), and an optional total row. */
function ReportTableSkeleton({ headers, rows, minWidth, total = true, firstWidth = 140, text = [] }: {
  headers: string[];
  rows: number;
  minWidth: number;
  total?: boolean;
  firstWidth?: number;
  /** Columns after the first that hold text (left-aligned), not figures. */
  text?: number[];
}) {
  const right = (i: number) => i > 0 && !text.includes(i);
  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse" style={{ minWidth }}>
          <thead>
            <tr className="border-b border-border bg-muted/30">
              {headers.map((h, i) => (
                <th key={h || i} className={cn(REPORT_TH, right(i) && "!text-right")}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, r) => (
              <tr key={r} className="border-b border-border last:border-b-0">
                {headers.map((h, i) => (
                  <td key={h || i} className={REPORT_TD}>
                    <Bone
                      className={cn("h-3.5 rounded-md", right(i) && "ml-auto")}
                      style={{ width: i === 0 ? firstWidth - (r % 3) * 20 : text.includes(i) ? 96 - ((r + i) % 3) * 14 : 64 + ((r + i) % 3) * 12 }}
                    />
                  </td>
                ))}
              </tr>
            ))}
            {total && (
              <tr className="border-t-2 border-border bg-muted/30">
                {headers.map((h, i) => (
                  <td key={h || i} className={cn(REPORT_TD, "font-semibold text-foreground")}>
                    {i === 0 ? "Total" : right(i) ? <Bone className="h-4 w-20 ml-auto rounded-md" /> : null}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Pending refund requests: the roll-forward lines, as the live section shows them. */
function PendingRefundsSkeleton() {
  const lines: { label: string; strong?: boolean; indent?: boolean }[] = [
    { label: "Pending at the start of the period" },
    { label: "Add: Refund requests filed", indent: true },
    { label: "Less: Approved (recorded as sales returns)", indent: true },
    { label: "Less: Rejected (sale stands)", indent: true },
    { label: "Pending at the end of the period", strong: true },
  ];
  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <table className="w-full text-left border-collapse">
        <tbody>
          {lines.map((l) => (
            <tr key={l.label} className={l.strong ? "border-t-2 border-border bg-primary/5" : "border-b border-border last:border-b-0"}>
              <td className={cn(REPORT_TD, l.indent && "pl-9", l.strong ? "font-bold text-foreground" : "font-medium text-muted-foreground")}>
                {l.label}
              </td>
              <td className={REPORT_TD}>
                <Bone className={cn("ml-auto rounded-md", l.strong ? "h-4 w-24" : "h-3.5 w-20")} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A share pie with its legend, as in the channel and payment method sections. */
function SharePieSkeleton({ slices }: { slices: number }) {
  return (
    <div className="flex flex-col sm:flex-row items-center gap-8">
      <Bone className="size-40 shrink-0 rounded-full" />
      <div className="w-full flex-1 space-y-3">
        {Array.from({ length: slices }, (_, i) => (
          <div key={i} className="flex items-center gap-3">
            <Bone className="size-2.5 shrink-0 rounded-full" />
            <Bone className="h-3.5 rounded-md" style={{ width: 110 - i * 14 }} />
            <Bone className="ml-auto h-3.5 w-20 rounded-md" />
            <Bone className="h-3.5 w-10 rounded-md" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The Sales Report while it loads: every section of the live report, in the same order,
 * with the same numbering, headings and table columns. `showBranches` and `daily` match the
 * live report: the branch section only shows for all branches, and periods over 62 days trend by month.
 */
export function ReportSkeleton({ showOnlineSummary = false, showBranches = true, daily = true }: { showOnlineSummary?: boolean; showBranches?: boolean; daily?: boolean }) {
  let n = 0;
  const next = () => ++n;
  return (
    <div aria-hidden className="space-y-6">
      <div className="rounded-2xl border border-border bg-card overflow-hidden">
        <div className="h-1.5 bg-primary/30" />
        <div className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="space-y-2">
            <Bone className="h-3 w-28 rounded-md" />
            <p className="text-xl font-bold tracking-tight text-foreground m-0">Sales Report</p>
            <Bone className="h-4 w-56 rounded-md" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-3">
            {["Branch", "Compared with", "Prepared by", "Generated"].map((label) => (
              <div key={label} className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground m-0">{label}</p>
                <Bone className="h-4 w-28 rounded-md" />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {["Net sales", "Transactions", "Average sale value", "Units sold"].map((label) => (
          <div key={label} className="rounded-xl border border-border bg-muted/30 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground m-0">{label}</p>
            <Bone className="h-8 w-32 rounded-lg mt-2 mb-2" />
            <div className="text-xs text-muted-foreground m-0 flex items-center gap-1.5">
              <Bone className="h-3 w-12 rounded-md" />
              <span>vs previous period</span>
            </div>
          </div>
        ))}
      </div>

      {showOnlineSummary && (
        <section className="rounded-2xl border border-border bg-card p-5 sm:p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold">In-store and online sales</h2>
            <Bone className="h-4 w-5/6 mt-1" />
          </div>
          <div className={cn("grid gap-4", showBranches ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
            {(showBranches ? ["In-store net sales", "Online sales", "In-store and online"] : ["In-store net sales", "Online sales"]).map(label => (
              <div key={label} className="rounded-xl border border-border p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
                <Bone className="h-8 w-32 mt-1.5" />
                <Bone className="h-3 w-24 mt-2" />
              </div>
            ))}
          </div>
        </section>
      )}

      <ReportSectionSkeleton number={next()} title="Sales summary" subtitle="This period against the matching earlier period">
        <SalesSummarySkeleton />
      </ReportSectionSkeleton>

      <ReportSectionSkeleton
        number={next()}
        title="Refund requests pending"
        subtitle="Requests waiting for a manager's decision. Not deducted from sales until approved."
      >
        <PendingRefundsSkeleton />
      </ReportSectionSkeleton>

      <ReportSectionSkeleton number={next()} title={daily ? "Daily net sales" : "Monthly net sales"} subtitle="Net sales over the period; hover a bar for the figure">
        <div className="flex items-end gap-1 h-48 border-b border-border">
          {[30, 55, 20, 70, 45, 85, 35, 60, 25, 50, 75, 40, 65, 30, 55].map((h, i) => (
            <Bone key={i} className="flex-1 rounded-b-none rounded-t-[4px]" style={{ height: `${h}%` }} />
          ))}
        </div>
      </ReportSectionSkeleton>

      {showBranches && (
        <ReportSectionSkeleton number={next()} title="Sales by branch" subtitle="Where the period's sales were made">
          <ReportTableSkeleton
            headers={["Branch", "Transactions", "Gross sales", "Discounts", "Returns", "Net sales", "% of net"]}
            rows={3}
            minWidth={760}
            firstWidth={160}
          />
        </ReportSectionSkeleton>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <ReportSectionSkeleton number={next()} title="Sales by channel" subtitle="Store/Walk-in, Bazaar and Institutional orders">
          <SharePieSkeleton slices={3} />
        </ReportSectionSkeleton>
        <ReportSectionSkeleton number={next()} title="Sales by payment method" subtitle="How customers paid">
          <SharePieSkeleton slices={2} />
        </ReportSectionSkeleton>
      </div>

      <ReportSectionSkeleton
        number={next()}
        title="Sales by product"
        subtitle="Each product variation, ranked by net sales; sales mix is its share of gross sales"
      >
        <ReportTableSkeleton
          headers={["SKU", "Product", "Units sold", "Returned", "Avg price", "Net sales", "Sales mix"]}
          rows={6}
          minWidth={860}
          firstWidth={90}
        />
      </ReportSectionSkeleton>

      <ReportSectionSkeleton
        number={next()}
        title="Stock losses (at selling price)"
        subtitle="Stock that can no longer be sold, by where the loss came from. Disclosed only: not deducted from sales"
      >
        <ReportTableSkeleton
          headers={["Source / reason", "Losses recorded", "Units written off", "Value at selling price", "% of losses"]}
          rows={3}
          minWidth={620}
          firstWidth={170}
        />
      </ReportSectionSkeleton>

      <ReportSectionSkeleton
        number={next()}
        title={daily ? "Daily sales" : "Monthly sales"}
        subtitle="Sales by completion date; returns by the date the refund was approved"
      >
        <ReportTableSkeleton
          headers={[daily ? "Date" : "Month", "Transactions", "Units", "Gross sales", "Discounts", "Returns", "Net sales"]}
          rows={7}
          minWidth={760}
          firstWidth={120}
        />
      </ReportSectionSkeleton>
    </div>
  );
}

/** Draws the tabs this Staff member will get: Online Sales for the General Manager and Owner, never for branch Managers. */
// The report menu's subtitles, as ViewSalesAnalytics shows them (REPORTS in SpecializedReports.tsx,
// which imports this file, so they're repeated here). Keep them in step.
const REPORT_DESCRIPTIONS: Record<"sales-summary" | SpecializedReportSkeletonKey, string> = {
  "daily-sales": "One branch's business day: sales, tender, the drawer count and staff activity.",
  "sales-summary": "Company sales for a period, compared with the period before.",
  "product-performance": "What sold, what didn't, and what each product earned.",
  inventory: "Stock on hand, what moved in the period, and recorded losses.",
  "employee-performance": "Sales and transactions credited to each employee.",
  exceptions: "Every discount, void, cancellation and refund, with who asked and who approved.",
  overview: "The main findings from every report, with the actions they call for.",
};
const REPORT_KEYS = Object.keys(REPORT_DESCRIPTIONS) as ("sales-summary" | SpecializedReportSkeletonKey)[];

const TOOLBAR_LABEL = "text-xs font-semibold uppercase tracking-wider text-muted-foreground";

/**
 * The Sales Report page while the signed-in user's branches load: the same title row, toolbar,
 * Sales Summary filters and tabs as ViewSalesAnalytics, for this role.
 * - General Manager / Owner: the branch picker (all branches), and the Cashier filter.
 * - Manager: the branch picker only with more than one branch; no Cashier filter; Money Audit has no picker.
 */
export function SalesReportPageSkeleton() {
  const { user } = useAuth();
  const { scope, locations, isLoading: scopeLoading } = useMyLocations();
  const { tabs, canSubmitReport, canOnlineSales } = useSalesReportTabs();
  const activeTab = useUrlTab(tabs.map(tab => tab.value), "analytics");
  const report = useUrlParam("report", REPORT_KEYS, "sales-summary");
  const companyWide = isSuperUser(user?.role) || isGeneralManager(user?.role);
  const manager = isManager(user?.role) && !companyWide;
  // Until the branch scope answers, the role says whether this user sees every branch.
  const allBranches = scopeLoading ? companyWide : scope === "all";
  const picker = (allBranches || locations.length > 1) && activeTab !== "online" && !(activeTab === "money-audit" && manager);
  const online = activeTab === "online";
  const audit = activeTab === "money-audit";
  const analytics = activeTab === "analytics";
  const summary = analytics && report === "sales-summary";
  const daily = analytics && report === "daily-sales";
  const subtitle = online
    ? "Online storefront sales from CREOMS, by product and size."
    : audit
      ? "Starting cash, sales and the end-of-shift count for each shift."
      : REPORT_DESCRIPTIONS[report];

  return (
    <Shell label="Loading sales report">
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1 min-w-0">
          <h1 className="text-headline-md font-bold tracking-tight text-foreground">Sales Report</h1>
          <div className="flex items-center gap-2 mt-1 flex-wrap min-w-0">
            <p className="text-sm text-muted-foreground">{subtitle}</p>
            <Bone className="h-5 w-36 rounded-md" />
            {picker && <Bone className="ml-1 h-10 w-48 rounded-xl" />}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {analytics && (
              <>
                <span className={TOOLBAR_LABEL}>Report</span>
                <Bone className="h-10 w-[230px] rounded-xl" />
              </>
            )}
            {daily ? (
              <>
                <span className={TOOLBAR_LABEL}>Business day</span>
                <Bone className="h-10 w-[160px] rounded-xl" />
              </>
            ) : (
              <>
                <span className={TOOLBAR_LABEL}>Period</span>
                <Bone className="h-10 w-[180px] rounded-xl" />
                {audit && (
                  <div className="flex items-center gap-2">
                    <Bone className="h-10 w-[150px] rounded-xl" />
                    <span className="text-muted-foreground text-sm">to</span>
                    <Bone className="h-10 w-[150px] rounded-xl" />
                  </div>
                )}
              </>
            )}
          </div>
          {!online && (
            <div className="flex gap-3">
              <Bone className="h-9 w-[92px] rounded-md" />
              {analytics && canSubmitReport && report !== "overview" && <Bone className="h-9 w-[104px] rounded-md" />}
              <Bone className="h-9 w-32 rounded-md" />
            </div>
          )}
        </div>
      </div>
      {summary && (
        <div className="flex flex-wrap items-center gap-3">
          <span className={TOOLBAR_LABEL}>Filters</span>
          <Bone className="h-10 w-[200px] rounded-xl" />
          <Bone className="h-10 w-[200px] rounded-xl" />
          {companyWide && <Bone className="h-10 w-[200px] rounded-xl" />}
        </div>
      )}
      <SubtabSkeleton labels={tabs.map((tab) => tab.label)} />
      {online ? (
        <OnlineSalesReportBody />
      ) : audit ? (
        <MoneyAuditSkeleton showCardIcons={false} />
      ) : summary ? (
        <>
          {/* ViewSalesAnalytics shows the 10 PM auto-submission above the General Manager's Sales Summary. */}
          {isGeneralManager(user?.role) && <DailyAutoSubmissionSkeleton />}
          <ReportSkeleton showOnlineSummary={canOnlineSales} showBranches={allBranches || locations.length > 1} />
        </>
      ) : (
        <SpecializedReportSkeleton report={report as SpecializedReportSkeletonKey} employees={companyWide} drawer={companyWide || manager} />
      )}
    </Shell>
  );
}

// ── Money Audit ─────────────────────────────────────────────────────

const MONEY_AUDIT_HEADERS = ["Shift", "Staff", "Drawer", "Cash Sales", "GCash", "Closing"];

/** A labelled value line as the live row draws it: the real bold label, a placeholder for the figure. */
function AuditLine({ label, width = "w-20" }: { label?: string; width?: string }) {
  return (
    <span className="flex items-center gap-1.5 leading-5">
      {label && <strong className="shrink-0">{label}</strong>}
      <Bone className={cn("h-3.5 rounded-md", width)} />
    </span>
  );
}

/** One shift's two-band cell: the top band, a hairline, the bottom band (same padding as the live row). */
function AuditCell({ top, bottom }: { top: ReactNode; bottom: ReactNode }) {
  return (
    <td className="row-span-2 grid [grid-template-rows:subgrid]">
      <div className="px-4 pt-3 pb-2 space-y-1">{top}</div>
      <div className="border-t border-border/60 px-4 pt-2 pb-3 space-y-1">{bottom}</div>
    </td>
  );
}

/** Placeholder shift rows for the Money Audit table body, shaped like the live two-band rows. */
export function MoneyAuditRowsSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <tbody className="block" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <tr key={i} className="grid grid-cols-6 border-b border-border/60 last:border-0">
          <AuditCell
            top={<AuditLine width="w-32" />}
            bottom={<span className="flex items-center gap-2"><Bone className="h-3.5 w-24 rounded-md" /><Bone className="h-3 w-14 rounded-md" /></span>}
          />
          <AuditCell
            top={<AuditLine label="Opened:" width="w-20" />}
            bottom={<><AuditLine label="Closed:" width="w-16" /><span className="flex items-center gap-2 leading-5"><span className="h-2 w-2 rounded-full bg-primary/[0.12]" /><Bone className="h-3 w-16 rounded-md" /></span></>}
          />
          <AuditCell
            top={<AuditLine label="Starting:" width="w-16" />}
            bottom={<AuditLine label="Expected:" width="w-20" />}
          />
          <AuditCell
            top={<><AuditLine label="Received:" width="w-20" /><AuditLine label="Change:" width="w-14" /></>}
            bottom={<><AuditLine label="Net cash sales:" width="w-16" /><AuditLine label="Refunds:" width="w-14" /></>}
          />
          <AuditCell
            top={<span className="block leading-5 text-muted-foreground">Outside drawer</span>}
            bottom={<AuditLine width="w-14" />}
          />
          <AuditCell
            top={<AuditLine label="End:" width="w-16" />}
            bottom={<AuditLine label="Variance:" width="w-12" />}
          />
        </tr>
      ))}
    </tbody>
  );
}

/** The Money Audit table frame and header, exactly as ViewStartingCash draws them. */
export function MoneyAuditTableHead() {
  return (
    <thead className="block">
      <tr className="grid grid-cols-6 border-b border-border bg-muted/30 text-[11px] uppercase tracking-wider text-muted-foreground">
        {MONEY_AUDIT_HEADERS.map((label) => (
          <th key={label} className="px-4 py-3.5 text-left font-bold">{label}</th>
        ))}
      </tr>
    </thead>
  );
}

export function MoneyAuditSkeleton({ showCardIcons = true }: { showCardIcons?: boolean }) {
  return (
    <div role="status" aria-label="Loading starting cash records" className="w-full space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4">
          {["Total Declarations", "Total Starting Cash"].map((label) => (
            <div key={label} className="w-full sm:w-72 p-5 bg-card border border-border rounded-xl flex items-center justify-between">
              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{label}</span>
                <span className="flex h-8 sm:h-9 items-center"><Bone className="h-7 w-28 rounded-lg" /></span>
              </div>
              {showCardIcons && <div className="w-12 h-12 rounded-xl bg-primary/10" />}
            </div>
          ))}
        </div>
        <Bone className="h-8 w-24 rounded-lg shrink-0" />
      </div>
      <Bone className="h-10 w-full sm:max-w-[280px] rounded-xl" />
      <div className="border border-border rounded-xl bg-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="block w-full min-w-[1000px] text-sm">
            <MoneyAuditTableHead />
            <MoneyAuditRowsSkeleton />
          </table>
        </div>
      </div>
    </div>
  );
}

// ── Owner dashboard ─────────────────────────────────────────────────

// Same columns as the live dashboard's headline and stats rows, so the edges line up.
const DASHBOARD_KPI_GRID = "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[1fr_1fr_0.8fr] gap-4";
const DASHBOARD_LABEL = "text-xs font-semibold uppercase tracking-wider text-muted-foreground m-0";
const DASHBOARD_SMALL_LABEL = "text-[11px] font-semibold uppercase tracking-wider text-muted-foreground m-0";

/** A dashboard panel with its real title, as the live one draws it. */
function DashboardPanelSkeleton({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className={cn("rounded-2xl border border-border bg-card p-5 sm:p-6 min-w-0", className)}>
      <div className="mb-5 space-y-1.5">
        <p className="text-base font-semibold text-foreground m-0">{title}</p>
        <Bone className="h-3 w-28 rounded-md" />
      </div>
      {children}
    </section>
  );
}

/**
 * A figure card with the live anatomy: label, value, definition line, comparison line.
 * `primary` is the headline size.
 */
function DashboardStatSkeleton({ label, primary, className }: { label: string; primary?: boolean; className?: string }) {
  return (
    <div className={cn("rounded-2xl border border-border bg-card flex flex-col gap-2 min-w-0", primary ? "p-5 sm:p-6" : "px-5 py-4 sm:px-6", className)}>
      <p className={primary ? DASHBOARD_LABEL : DASHBOARD_SMALL_LABEL}>{label}</p>
      <Bone className={primary ? "h-10 w-48 rounded-lg" : "h-6 w-24 rounded-md"} />
      <Bone className="h-3 w-60 max-w-full rounded-md" />
      <Bone className="h-3 w-40 rounded-md" />
    </div>
  );
}

/**
 * The owner dashboard below its controls while it loads: the headline row (net sales, collections,
 * refunds pending), the stats rows, the collections trend, the branch, best-seller and channel
 * panels, and Branches today, with the live titles and labels.
 */
export function OwnerDashboardBodySkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-6">
      <div className={DASHBOARD_KPI_GRID}>
        <DashboardStatSkeleton primary label="Net sales" />
        <DashboardStatSkeleton primary label="Collections" />
        <DashboardStatSkeleton primary label="Refunds pending" className="md:col-span-2 xl:col-span-1" />
      </div>

      <div className="rounded-2xl border border-border bg-muted/30 px-5 py-3 sm:px-6 flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="text-xs font-semibold text-foreground m-0">How the totals connect:</p>
        <Bone className="h-3 w-72 max-w-full rounded-md" />
        <Bone className="h-3 w-40 rounded-md" />
      </div>

      <div className={DASHBOARD_KPI_GRID}>
        <DashboardStatSkeleton label="Transactions" />
        <DashboardStatSkeleton label="Average sale value" />
        <DashboardStatSkeleton label="Units sold" className="md:col-span-2 xl:col-span-1" />
      </div>

      <div className={DASHBOARD_KPI_GRID}>
        <DashboardStatSkeleton label="Other income" className="xl:col-span-2" />
        <DashboardStatSkeleton label="Stock losses (at selling price)" />
      </div>

      <DashboardPanelSkeleton title="Collections over time">
        <div className="flex items-center gap-4 mb-3">
          <Bone className="h-3 w-44 rounded-md" />
          <Bone className="h-3 w-44 rounded-md" />
        </div>
        <div className="flex gap-2">
          <div className="h-60 w-12 shrink-0 flex flex-col justify-between items-end">
            {[0, 1, 2, 3, 4].map((i) => (
              <Bone key={i} className="h-2.5 w-9 rounded-md" />
            ))}
          </div>
          <div className="relative h-60 flex-1 min-w-0">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="absolute inset-x-0 border-t border-dashed border-border" style={{ top: `${(i / 4) * 100}%` }} />
            ))}
            <Bone className="absolute inset-x-0 bottom-0 h-2/3 rounded-none rounded-t-xl" />
          </div>
        </div>
        {/* This period's dates, and the previous period's under them (shown by default). */}
        <div className="ml-14 mt-2 flex justify-between">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="flex flex-col gap-1">
              <Bone className="h-2.5 w-8 rounded-md" />
              <Bone className="h-2.5 w-8 rounded-md opacity-60" />
            </div>
          ))}
        </div>
      </DashboardPanelSkeleton>

      <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6">
        <DashboardPanelSkeleton title="Net sales by branch">
          <div className="flex flex-col gap-3.5">
            {[80, 55, 35].map((w, i) => (
              <div key={i} className="space-y-1.5">
                <div className="flex justify-between gap-3">
                  <Bone className="h-3.5 w-32 rounded-md" />
                  <Bone className="h-3.5 w-20 rounded-md" />
                </div>
                <div className="h-2 rounded-full bg-muted overflow-hidden">
                  <Bone className="h-full rounded-full" style={{ width: `${w}%` }} />
                </div>
                <Bone className="h-2.5 w-48 rounded-md" />
              </div>
            ))}
          </div>
        </DashboardPanelSkeleton>

        <DashboardPanelSkeleton title="Best sellers">
          <div className="flex flex-col divide-y divide-border">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                <Bone className="h-7 w-7 shrink-0 rounded-full" />
                <div className="flex-1 space-y-1.5">
                  <Bone className="h-3.5 rounded-md" style={{ width: `${70 - i * 8}%` }} />
                  <Bone className="h-3 w-24 rounded-md" />
                </div>
                <Bone className="h-3.5 w-16 rounded-md" />
              </div>
            ))}
          </div>
        </DashboardPanelSkeleton>

        <DashboardPanelSkeleton title="Net sales by channel" className="lg:col-span-2 xl:col-span-1">
          <Bone className="h-3 w-full rounded-full" />
          <div className="flex flex-col gap-3 mt-5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3">
                <Bone className="h-2.5 w-2.5 shrink-0 rounded-full" />
                <Bone className="h-3.5 rounded-md" style={{ width: 110 - i * 15 }} />
                <Bone className="ml-auto h-3.5 w-8 rounded-md" />
                <Bone className="h-3.5 w-20 rounded-md" />
              </div>
            ))}
          </div>
        </DashboardPanelSkeleton>
      </div>

      <DashboardPanelSkeleton title="Branches today">
        <SkeletonTable
          frameClassName="rounded-xl border border-border"
          thClassName="px-5 py-4 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider"
          cellClassName="px-5 py-4"
          minWidth={640}
          rows={3}
          columns={[
            { label: "Branch", kind: "text", className: "w-[36%]" },
            { label: "Shift", kind: "badge", className: "w-[20%]" },
            { label: "Collected today", kind: "short", className: "w-[22%]" },
            { label: "Cash count", kind: "text" },
          ]}
        />
      </DashboardPanelSkeleton>
    </div>
  );
}

/** The whole owner dashboard while the route loads: greeting, period, branch and refresh controls, then the body. */
export function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Loading dashboard" className="px-4 py-7 sm:px-8">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-2">
            <Bone className="h-8 w-64 rounded-lg" />
            <Bone className="h-4 w-80 max-w-full rounded-md" />
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <Bone className="h-10 w-full sm:w-[180px] rounded-xl" />
            <Bone className="h-10 w-full sm:w-56 rounded-xl" />
            <Bone className="h-10 w-full sm:w-10 rounded-xl" />
          </div>
        </div>
        <OwnerDashboardBodySkeleton />
      </div>
    </div>
  );
}

// ── Route lookup ────────────────────────────────────────────────────

/** The skeleton for a POS route, for loading states that sit above the page (e.g. the branch check). */
export function RouteSkeleton({ pathname }: { pathname: string }) {
  if (pathname.startsWith("/sales-processing")) return <SalesProcessingSkeleton />;
  if (pathname.startsWith("/order-management")) return <OrderManagementSkeleton />;
  if (pathname.startsWith("/product-management")) return <ProductManagementSkeleton />;
  if (pathname.startsWith("/stock-management")) return <StockManagementSkeleton />;
  if (pathname.startsWith("/location-management")) return <LocationManagementSkeleton />;
  if (pathname.startsWith("/manager/reports")) return <SalesReportPageSkeleton />;
  if (pathname.startsWith("/probe")) return <ProbeSkeleton />;
  if (pathname.startsWith("/manager/starting-cash")) {
    return (
      <Shell label="Loading starting cash records">
        <div>
          <h2 className="font-bold tracking-tight text-foreground text-headline-md">Starting Cash</h2>
          <p className="mt-1 text-sm text-muted-foreground">The drawer cash each cashier declared before selling. Visible to managers only.</p>
        </div>
        <MoneyAuditSkeleton />
      </Shell>
    );
  }
  if (pathname === "/") return <DashboardSkeleton />;
  return <PageSkeleton />;
}

// ── The other reports (api-pos issue #57): each skeleton follows its live layout in
// components/module-pos/SpecializedReports.tsx: same letterhead details, key figures, numbered
// sections, headings and table columns. Keep them in step when a live report changes.

export type SpecializedReportSkeletonKey =
  | "daily-sales"
  | "product-performance"
  | "inventory"
  | "employee-performance"
  | "exceptions"
  | "overview";

function LetterheadSkeleton({ title, period, details }: { title: string; period: string; details: string[] }) {
  return (
    <div className="rounded-2xl border border-border bg-card overflow-hidden">
      <div className="h-1.5 bg-primary/30" />
      <div className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-end justify-between gap-5">
        <div className="space-y-2">
          <Bone className="h-3 w-28 rounded-md" />
          <p className="text-xl font-bold tracking-tight text-foreground m-0">{title}</p>
          <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <span>{period}</span>
            <Bone className="h-4 w-44 rounded-md" />
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-3">
          {details.map((label) => (
            <div key={label} className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground m-0">{label}</p>
              <Bone className="h-4 w-28 rounded-md" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Key figure cards; `notes` marks the cards whose live version has a line under the figure. */
function FiguresSkeleton({ labels, notes = [] }: { labels: string[]; notes?: string[] }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
      {labels.map((label) => (
        <div key={label} className="rounded-xl border border-border bg-muted/30 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground m-0">{label}</p>
          <Bone className="h-8 w-32 rounded-lg mt-2 mb-1" />
          {notes.includes(label) && <Bone className="h-3 w-36 rounded-md mt-2" />}
        </div>
      ))}
    </div>
  );
}

function AboutFiguresSkeleton() {
  return (
    <section className="rounded-2xl border border-border bg-muted/20 p-5 text-sm">
      <p className="text-sm font-semibold text-foreground m-0 mb-3">About these figures</p>
      <div className="space-y-2">
        <Bone className="h-3.5 w-3/4 rounded-md" />
        <Bone className="h-3.5 w-2/3 rounded-md" />
        <Bone className="h-3.5 w-1/2 rounded-md" />
      </div>
    </section>
  );
}

/** Gross sales less discounts and returns, as Daily Sales shows it. */
function SalesLinesSkeleton() {
  const lines = [
    { label: "Gross sales" },
    { label: "Less: Sales discounts (Senior Citizen / PWD)", indent: true },
    { label: "Less: Sales returns (approved refunds)", indent: true },
    { label: "Net sales", strong: true },
  ];
  return (
    <div className="overflow-hidden rounded-xl border border-border">
      <table className="w-full text-left border-collapse" style={{ minWidth: 420 }}>
        <tbody>
          {lines.map((l) => (
            <tr key={l.label} className={l.strong ? "border-t-2 border-border bg-primary/5" : "border-b border-border"}>
              <td className={cn(REPORT_TD, l.indent && "pl-9", l.strong ? "font-bold text-foreground" : "font-medium text-muted-foreground")}>{l.label}</td>
              <td className={REPORT_TD}>
                <Bone className={cn("ml-auto rounded-md", l.strong ? "h-4 w-24" : "h-3.5 w-20")} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Two figure tiles, as the staff summary and the overview's side panels show them. */
function TilesSkeleton({ labels }: { labels: string[] }) {
  return (
    <div className="grid grid-cols-2 gap-4">
      {labels.map((label) => (
        <div key={label} className="rounded-xl border border-border bg-muted/30 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground m-0">{label}</p>
          <Bone className="h-6 w-20 rounded-md mt-1.5" />
        </div>
      ))}
    </div>
  );
}

const EMPLOYEE_HEADERS = ["Rank", "Employee", "Branch", "Sales", "Returns", "Net sales", "Transactions", "Avg transaction", "Hours worked"];
const PRODUCT_HEADERS = ["Product", "Category", "Sold", "Returned", "Net sales", "On hand"];
const DRAWER_HEADERS = ["Shift", "Opening cash", "Cash tendered", "Change given", "Cash refunds", "Expected cash", "Counted cash", "Variance", "Non-cash receipts"];

function EmployeesSkeleton({ rows }: { rows: number }) {
  return <ReportTableSkeleton headers={EMPLOYEE_HEADERS} rows={rows} minWidth={980} firstWidth={40} text={[1, 2]} />;
}

function StaffSkeleton({ employees }: { employees: boolean }) {
  if (employees) return <EmployeesSkeleton rows={4} />;
  return (
    <div className="space-y-4">
      <TilesSkeleton labels={["Staff who rang up sales", "Transactions"]} />
      <p className="text-xs text-muted-foreground m-0">Each employee&apos;s figures are in the General Manager&apos;s Employee Performance report.</p>
    </div>
  );
}

/**
 * The report named by `report` while it loads. `employees` and `drawer` follow what the viewer's
 * role sees in the live report (the employee table and the cash drawer section).
 */
export function SpecializedReportSkeleton({ report, employees = false, drawer = false }: {
  report: SpecializedReportSkeletonKey;
  employees?: boolean;
  drawer?: boolean;
}) {
  const details = ["Branch", "Prepared by", "Generated"];
  let n = 0;
  const next = () => ++n;

  switch (report) {
    case "daily-sales":
      return (
        <div aria-hidden className="space-y-6">
          <LetterheadSkeleton title="Daily Sales" period="Business day" details={details} />
          <FiguresSkeleton labels={["Net sales", "Transactions", "Average sale value", "Units sold"]} />
          <ReportSectionSkeleton number={next()} title="Sales" subtitle="Gross sales less discounts and approved returns">
            <SalesLinesSkeleton />
          </ReportSectionSkeleton>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <ReportSectionSkeleton number={next()} title="Sales by category">
              <ReportTableSkeleton headers={["Category", "Transactions", "Net sales", "% of net"]} rows={3} minWidth={420} />
            </ReportSectionSkeleton>
            <ReportSectionSkeleton number={next()} title="Tender" subtitle="By the payment method the POS recorded on each sale">
              <ReportTableSkeleton headers={["Payment method", "Transactions", "Net sales", "% of net"]} rows={2} minWidth={420} />
            </ReportSectionSkeleton>
          </div>
          <ReportSectionSkeleton number={next()} title="Top five products" subtitle="Best sellers by units">
            <ReportTableSkeleton headers={["Product", "Units sold", "Net sales"]} rows={5} minWidth={560} firstWidth={180} total={false} />
          </ReportSectionSkeleton>
          {drawer && (
            <ReportSectionSkeleton
              number={next()}
              title="Cash drawer"
              subtitle="Expected cash = opening cash + cash tendered − change given − cash refunds. GCash and other wallet receipts don't go into the drawer."
            >
              <ReportTableSkeleton headers={DRAWER_HEADERS} rows={1} minWidth={980} firstWidth={180} total={false} />
            </ReportSectionSkeleton>
          )}
          <ReportSectionSkeleton number={next()} title="Staff activity">
            <StaffSkeleton employees={employees} />
          </ReportSectionSkeleton>
          <AboutFiguresSkeleton />
        </div>
      );

    case "product-performance":
      return (
        <div aria-hidden className="space-y-6">
          <LetterheadSkeleton title="Product Performance" period="For the period" details={details} />
          <FiguresSkeleton labels={["Net sales", "Units sold", "Units returned", "Stocked, no sales"]} />
          <ReportSectionSkeleton number={next()} title="Top sellers" subtitle="By units sold">
            <ReportTableSkeleton headers={PRODUCT_HEADERS} rows={5} minWidth={820} firstWidth={180} text={[1]} total={false} />
          </ReportSectionSkeleton>
          <ReportSectionSkeleton number={next()} title="Slow movers" subtitle="Stocked products with the fewest units sold">
            <ReportTableSkeleton headers={PRODUCT_HEADERS} rows={5} minWidth={820} firstWidth={180} text={[1]} total={false} />
          </ReportSectionSkeleton>
          <ReportSectionSkeleton number={next()} title="All products" subtitle="Best net sales first; stocked products with no sales included">
            <ReportTableSkeleton headers={PRODUCT_HEADERS} rows={8} minWidth={820} firstWidth={180} text={[1]} total={false} />
          </ReportSectionSkeleton>
          <AboutFiguresSkeleton />
        </div>
      );

    case "inventory":
      return (
        <div aria-hidden className="space-y-6">
          <LetterheadSkeleton title="Inventory" period="For the period" details={["Branch", "Stock as of", "Prepared by", "Generated"]} />
          <FiguresSkeleton labels={["Units on hand", "Out of stock", "Low stock", "Recorded losses"]} notes={["Units on hand", "Recorded losses"]} />
          <ReportSectionSkeleton number={next()} title="Recorded shrinkage by reason" subtitle="Transfers, deliveries and approved returns are never counted as losses">
            <ReportTableSkeleton headers={["Source", "Reason", "Records", "Units lost", "Value (selling price)"]} rows={3} minWidth={620} firstWidth={110} text={[1]} total={false} />
          </ReportSectionSkeleton>
          <ReportSectionSkeleton number={next()} title="Stock by branch and SKU" subtitle="Live on-hand balance, with what moved during the period">
            <Bone className="h-10 w-[200px] rounded-xl mb-4" />
            <ReportTableSkeleton
              headers={["Branch", "Product", "On hand", "Status", "Sold", "Transfers in", "Deliveries in", "Returns to stock", "Adjustments", "Units lost", "Loss value"]}
              rows={8}
              minWidth={1240}
              firstWidth={150}
              text={[1, 3]}
              total={false}
            />
          </ReportSectionSkeleton>
          <AboutFiguresSkeleton />
        </div>
      );

    case "employee-performance":
      return (
        <div aria-hidden className="space-y-6">
          <LetterheadSkeleton title="Employee Performance" period="For the period" details={details} />
          <FiguresSkeleton labels={["Net sales", "Transactions", "Employees with sales", "Unattributed net sales"]} />
          <ReportSectionSkeleton number={1} title="Employees" subtitle="Ranked by net sales">
            <EmployeesSkeleton rows={6} />
          </ReportSectionSkeleton>
          <AboutFiguresSkeleton />
        </div>
      );

    case "exceptions":
      return (
        <div aria-hidden className="space-y-6">
          <LetterheadSkeleton title="Discounts, Voids & Refunds" period="For the period" details={details} />
          <FiguresSkeleton labels={["Discounts", "Voids", "Cancellations", "Refunds"]} notes={["Discounts", "Voids", "Cancellations", "Refunds"]} />
          <ReportSectionSkeleton number={1} title="Summary" subtitle="Approved refunds in the period, each request counted once (the Sales Summary's returns)">
            <ReportTableSkeleton headers={["Event", "Status", "Count", "Amount"]} rows={4} minWidth={520} firstWidth={100} text={[1]} total={false} />
          </ReportSectionSkeleton>
          <ReportSectionSkeleton number={2} title="Events" subtitle="Select a row for its order, dates and the people involved">
            <ReportTableSkeleton
              headers={["", "Date", "Event", "Order", "Branch", "Status", "Initiated by", "Approved by", "Amount"]}
              rows={6}
              minWidth={1040}
              firstWidth={16}
              text={[1, 2, 3, 4, 5, 6, 7]}
              total={false}
            />
          </ReportSectionSkeleton>
          <AboutFiguresSkeleton />
        </div>
      );

    case "overview":
      return (
        <div aria-hidden className="space-y-6">
          <LetterheadSkeleton title="Retail Overview" period="For the period" details={details} />
          <FiguresSkeleton labels={["Net sales", "Transactions", "Average sale value", "Refunds pending"]} notes={["Net sales", "Refunds pending"]} />
          <ReportSectionSkeleton number={next()} title="Actions" subtitle="Findings to verify, with the branch, reference and value behind each">
            <div className="space-y-3">
              {[0, 1, 2].map((i) => <Bone key={i} className="h-14 w-full rounded-xl" />)}
            </div>
          </ReportSectionSkeleton>
          <ReportSectionSkeleton number={next()} title="Sales breakdown" subtitle="By channel, payment method and category">
            <ReportTableSkeleton headers={["Channel", "Transactions", "Net sales", "% of net"]} rows={3} minWidth={420} />
          </ReportSectionSkeleton>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <ReportSectionSkeleton number={next()} title="Profit and discounts"><TilesSkeleton labels={["Gross profit", "Discounts"]} /></ReportSectionSkeleton>
            <ReportSectionSkeleton number={next()} title="Inventory exceptions"><TilesSkeleton labels={["Out of stock", "Low stock"]} /></ReportSectionSkeleton>
          </div>
          <ReportSectionSkeleton number={next()} title="Discounts, voids and refunds">
            <ReportTableSkeleton headers={["Event", "Status", "Count", "Amount"]} rows={3} minWidth={520} firstWidth={100} text={[1]} total={false} />
          </ReportSectionSkeleton>
          <ReportSectionSkeleton number={next()} title="Staff activity">
            <StaffSkeleton employees={employees} />
          </ReportSectionSkeleton>
        </div>
      );
  }
}
