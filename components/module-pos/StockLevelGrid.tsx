"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { readStockLevels } from "@/lib/stock-reads";
import { useRevisitRead, useRevisitScope, type Freshness } from "@/lib/useRevisitRead";
import { StockResponseDto } from "@/components/module-pos/api/api";
import { renderVariationBadges } from "@/components/module-pos/utils";
import { stockRequestKey } from "@/components/module-pos/StockRequestHistory";
import { useTheme as useRealTheme } from "@/context/ThemeContext";

import { StockLevelsSkeleton } from "@/components/shared/PageSkeleton";

const useTheme = () => {
  try {
    return useRealTheme();
  } catch (e) {
    return { theme: "light" as const, toggleTheme: () => {} };
  }
};

// Brand purple for healthy stock, a softer red for low stock — both as gentle diagonal gradients.
const BRAND_FILL = "bg-[linear-gradient(135deg,var(--primary),#8a52bf)]";
const LOW_FILL = "bg-[linear-gradient(135deg,#dc2626,#f87171)]";
// Stock bars are thin, so they need a stronger left-to-right sweep for the gradient to read.
const BRAND_BAR = "bg-[linear-gradient(90deg,var(--primary),#9d5fd6,#c9a3f0)]";
// View Stock buttons are solid: brand purple, or red for low stock.
const BRAND_BUTTON = "bg-primary";
const LOW_BUTTON = "bg-red-600";
// Hover glow, the same for both colors: a soft halo in the button's own hue.
const BRAND_GLOW = "shadow-primary/25 hover:shadow-[0_6px_18px_-4px_color-mix(in_oklab,var(--primary)_55%,transparent)]";
const LOW_GLOW = "shadow-red-500/25 hover:shadow-[0_6px_18px_-4px_rgba(220,38,38,0.55)]";

// NEXT_PUBLIC_LOW_STOCK_THRESHOLD, shared with api-pos: an item under it is low stock (0 turns it off). The API
// sends each row's own level (lowStockThreshold); this is the fallback for a row without one.
const configuredLowStock = process.env.NEXT_PUBLIC_LOW_STOCK_THRESHOLD?.trim() ?? "";
export const defaultLowStockThreshold =
  /^\d+$/.test(configuredLowStock) && Number(configuredLowStock) <= 2147483647 ? Number(configuredLowStock) : 50;

/** Low stock means under the level, as in api-pos (LowStockThreshold.IsLow). */
export const isLowStock = (quantity: number, threshold: number) => threshold > 0 && quantity < threshold;

interface StockLevelGridProps {
  /** How current the levels are, for the page to show in its toolbar (FreshnessNote). */
  onFreshness?: (freshness: Freshness) => void;
  selectedLocation: string;
  /**
   * api-pos#82: the branch to read levels for, or null for every branch this person may see. Undefined while the
   * branch is still being worked out: nothing is read until it is known.
   */
  locationId?: number | null;
  /** Who is reading (the signed-in user), so identical reads share one request only within one person's session. */
  readerId?: string;
  /** Optional externally-controlled search. When omitted, the grid manages its own search state. */
  searchQuery?:     string;
  viewMode:         "grid" | "table";
  onAdjustStock?:   (stock: any) => void;
  /** When false (assigned staff), the grid is pinned to `selectedLocation` and hides Commissary. */
  canSwitchLocation?: boolean;
  /** Locations to leave out, e.g. switched-off branches. */
  hiddenLocationIds?: number[];
  /** Show only this variation, e.g. the item a low-stock notification links to. */
  focusVariationId?: number | null;
  /** Open requests to IMS per item, keyed by stockRequestKey(variationId, locationId). */
  openRequestCounts?: Record<string, number>;
  /** Opens the Requests tab for one item (from its open-requests chip). */
  onViewRequests?: (stock: { variationId: number; variationName: string; productName: string }) => void;
  /** Copilot's request link (issue #46): once the stock loads, open this item at this branch, or report that it isn't stocked there. */
  openOnLoad?: { locationId: number; variationId: number } | null;
  onOpenOnLoad?: (stock: ParsedStock | null) => void;
  /**
   * api-pos#92: the levels are read straight away, but rows wait (as loading) while this is true, e.g. until the
   * branch directory says whether the branch is switched off, so a switched-off branch's stock never flashes.
   */
  holdRows?: boolean;
}

/** "2 open requests" on an item that has stock on its way from IMS; hidden when there are none. */
function OpenRequestsChip({ count, onClick }: { count: number; onClick?: () => void }) {
  if (count <= 0) return <span aria-hidden className="mt-2 block h-6" />;
  const label = `${count} open request${count === 1 ? "" : "s"}`;
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onClick?.(); }}
      disabled={!onClick}
      title="See this item's requests to IMS"
      className="mt-2 flex h-6 w-fit items-center gap-1.5 whitespace-nowrap rounded-full border border-purple-500/30 bg-purple-500/10 px-2 py-0.5 text-[11px] font-bold text-purple-700 transition-colors hover:bg-purple-500/20 dark:text-purple-300"
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
      {label}
    </button>
  );
}

/** The row's level from the API, or the configured fallback for an API that does not send one. */
function lowStockThresholdOf(s: StockResponseDto): number {
  if (s.lowStockThreshold == null || s.lowStockThreshold === "") return defaultLowStockThreshold;
  const level = Number(s.lowStockThreshold);
  return Number.isFinite(level) && level >= 0 ? level : defaultLowStockThreshold;
}

// Extends StockResponseDto with parsed fields
export interface ParsedStock extends Omit<StockResponseDto, 'productName' | 'quantity' | 'lowStockThreshold'> {
  variationName: string;
  lowStockThreshold: number; // from api-pos, or NEXT_PUBLIC_LOW_STOCK_THRESHOLD
  productName: string;
  quantity: number;
}

export function StockLevelGrid({ selectedLocation, locationId, readerId = "", searchQuery, viewMode, onAdjustStock, canSwitchLocation = true, hiddenLocationIds = [], focusVariationId = null, openRequestCounts = {}, onViewRequests, openOnLoad = null, onOpenOnLoad, holdRows = false, onFreshness }: StockLevelGridProps) {
  // api-pos#94: levels for exactly this branch and reader. A revisit within 15 s shows the kept levels at once and
  // checks with the server straight away; the grid then re-checks every 15 s while visible, on focus and on
  // reconnect, and after any stock write (a sale, receipt, loss, refund or void) here or in another tab.
  const revisitScope = useRevisitScope();
  const levels = useRevisitRead({
    resource: "stock-levels",
    scope: revisitScope || readerId,
    requestKey: locationId === undefined ? null : JSON.stringify([locationId, readerId]),
    // The shared cache already joins identical subscribers; this read must not join one from before a write.
    load: (signal) => readStockLevels(locationId ?? null, { who: readerId, signal, fresh: true }),
  });
  const { updatedAt, refreshing, failed, staleAfterMs, retry } = levels.freshness;
  useEffect(() => {
    onFreshness?.({ updatedAt, refreshing, failed, staleAfterMs, retry });
  }, [onFreshness, updatedAt, refreshing, failed, staleAfterMs, retry]);
  const stocks = useMemo(() => (levels.data ?? []).map((s) => ({
    ...s,
    productName: s.productName || "Unknown",
    quantity: Number(s.quantity) || 0,
    variationName: s.variationName || "",
    lowStockThreshold: lowStockThresholdOf(s),
  }) as ParsedStock), [levels.data]);
  // Loading until levels for the branch asked for have arrived (or failed); never another branch's levels.
  const isLoading = !levels.settled || holdRows;
  // Self-managed search state (mirrors ProductTable). Falls back to the controlled
  // `searchQuery` prop when one is provided by the parent.
  const [internalSearch, setInternalSearch] = useState("");
  const search = searchQuery !== undefined ? searchQuery : internalSearch;

  const { theme } = useTheme();
  const dark = theme === "dark";
  const border = dark ? "#2d3748" : "#e4e7ec";
  const inputBg = dark ? "#1a2231" : "#ffffff";
  const muted = dark ? "#8899aa" : "#667085";

  // Copilot's link: once both the stock and the link are ready, report the item once (found or not).
  const openKey = openOnLoad ? `${openOnLoad.locationId}:${openOnLoad.variationId}` : null;
  const reported = useRef<string | null>(null);
  const onOpenOnLoadRef = useRef(onOpenOnLoad);
  useEffect(() => { onOpenOnLoadRef.current = onOpenOnLoad; });
  useEffect(() => {
    if (!openOnLoad || !openKey || isLoading || reported.current === openKey) return;
    reported.current = openKey;
    const found = stocks.find((s) => Number(s.locationId) === openOnLoad.locationId && Number(s.variationId) === openOnLoad.variationId) ?? null;
    onOpenOnLoadRef.current?.(found);
  }, [openKey, openOnLoad, isLoading, stocks]);

  const filteredStocks = stocks.filter((stock) => {
    if (hiddenLocationIds.includes(Number(stock.locationId))) return false;
    if (focusVariationId != null && Number(stock.variationId) !== focusVariationId) return false;

    // Scoped (non-admin/owner) users are pinned to a single branch: the parent
    // sets `selectedLocation` to their assigned branch and locks the picker, so
    // filtering on it here restricts the grid to that location. We also keep
    // them out of the SCM Commissary (Location 999) which they can't touch.
    if (!canSwitchLocation) {
      if (stock.locationId === 999 || stock.locationName === "Commissary") return false;
      if (selectedLocation !== "All" && stock.locationName !== selectedLocation) return false;
    }

    const matchesLoc = selectedLocation === "All" || stock.locationName === selectedLocation;
    const q = (search || "").toLowerCase().trim();
    const matchesQuery = !q ||
      stock.productName.toLowerCase().includes(q) ||
      (stock.variationName || "").toLowerCase().includes(q) ||
      (stock.locationName || "").toLowerCase().includes(q);
    return matchesLoc && matchesQuery;
  });

  const requestChip = (stock: ParsedStock) => (
    <OpenRequestsChip
      count={openRequestCounts[stockRequestKey(Number(stock.variationId), Number(stock.locationId))] ?? 0}
      onClick={onViewRequests ? () => onViewRequests({
        variationId: Number(stock.variationId),
        variationName: stock.variationName,
        productName: stock.productName,
      }) : undefined}
    />
  );

  function openStock(stock: ParsedStock) {
    onAdjustStock?.({
      variationId: stock.variationId,
      variationName: stock.variationName,
      productName: stock.productName,
      location: stock.locationName,
      locationId: stock.locationId,
      quantity: stock.quantity,
      lowStockThreshold: stock.lowStockThreshold,
    });
  }

  if (isLoading) {
    return (
      <StockLevelsSkeleton viewMode={viewMode} withSearch={searchQuery === undefined} />
    );
  }

  return (
    <div className="w-full min-w-0">
      {/* Self-managed search (used when parent does not control searchQuery) */}
      {searchQuery === undefined && (
        <div className="mb-5">
          <input
            value={internalSearch}
            onChange={(e) => setInternalSearch(e.target.value)}
            placeholder="Search by product, variation, or location…"
            maxLength={25}
            className="w-full sm:max-w-[280px] px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          />
        </div>
      )}
      {/* Phones: a compact list, whatever view is picked */}
      <ul className="md:hidden flex flex-col gap-2.5 m-0 p-0 list-none">
        {filteredStocks.length === 0 ? (
          <li className="py-12 text-center text-sm text-muted-foreground">No items found matching the selected filters.</li>
        ) : (
          filteredStocks.map((stock) => {
            const lowStock = isLowStock(stock.quantity, stock.lowStockThreshold);
            const stockPercent = stock.lowStockThreshold > 0 ? Math.min((stock.quantity / (stock.lowStockThreshold * 2)) * 100, 100) : 100;
            const isReadOnly = stock.locationId === 999 || stock.locationName === "Commissary";
            return (
              <li
                key={stock.stockId}
                className={`rounded-xl border bg-card p-3.5 flex flex-col gap-3 ${lowStock ? "border-destructive/30" : "border-border"}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground truncate m-0">
                      {stock.locationName}
                    </p>
                    <p className="text-sm font-bold text-foreground leading-tight m-0 mt-0.5">{stock.productName}</p>
                    <div className="mt-1.5">
                      {renderVariationBadges(stock.variationName || "", muted, border, inputBg, true)}
                    </div>
                    {requestChip(stock)}
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-2xl font-black leading-none tracking-tight text-foreground tabular-nums m-0">{stock.quantity}</p>
                    <p className="text-[10px] text-muted-foreground m-0 mt-1">units</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex justify-between items-center gap-2 mb-1 text-[10px] font-medium text-muted-foreground">
                      <span className={lowStock ? "font-bold text-destructive" : ""}>{lowStock ? "Low stock" : "In stock"}</span>
                      <span>Threshold {stock.lowStockThreshold}</span>
                    </div>
                    <div className="w-full h-1.5 bg-secondary rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${lowStock ? LOW_FILL : BRAND_BAR}`}
                        style={{ width: `${stockPercent}%` }}
                      />
                    </div>
                  </div>
                  {isReadOnly ? (
                    <span className="shrink-0 text-[11px] italic text-muted-foreground">Read-only</span>
                  ) : (
                    <button
                      onClick={() => openStock(stock)}
                      className={`shrink-0 h-9 px-4 text-xs font-semibold rounded-lg transition-all duration-200 hover:opacity-90 ${
                        lowStock ? `${LOW_BUTTON} text-white shadow-sm ${LOW_GLOW}` : `${BRAND_BUTTON} text-white shadow-sm ${BRAND_GLOW}`
                      }`}
                    >
                      View Stock
                    </button>
                  )}
                </div>
              </li>
            );
          })
        )}
      </ul>

      <div className="hidden md:block">
      {viewMode === "table" ? (
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl shadow-sm overflow-hidden">
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/50">
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Variation</th>
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Product</th>
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Location</th>
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider text-right">Available Stock</th>
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider text-right">Min. Threshold</th>
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider text-center">Status</th>
                <th className="px-6 py-4 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {filteredStocks.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-12 text-center text-gray-500 dark:text-gray-400 text-sm">
                    No items found matching the selected filters.
                  </td>
                </tr>
              ) : (
                filteredStocks.map((stock) => {
                  const lowStock = isLowStock(stock.quantity, stock.lowStockThreshold);

                  return (
                    <tr
                      key={stock.stockId}
                      className="hover:bg-gray-50/50 dark:hover:bg-gray-950/20 transition-colors"
                    >
                      <td className="px-6 py-4">
                        {renderVariationBadges(stock.variationName || "", muted, border, inputBg, true)}
                        {requestChip(stock)}
                      </td>
                      <td className="px-6 py-4 text-xs font-bold">
                        <span className="text-primary">{stock.productName}</span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="inline-block text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 px-2.5 py-1 rounded-lg bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700">
                          {stock.locationName}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right font-black text-base text-gray-900 dark:text-white">
                        {stock.quantity}
                      </td>
                      <td className="px-6 py-4 text-right text-gray-500 dark:text-gray-400 font-medium">
                        {stock.lowStockThreshold}
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex justify-center">
                          {lowStock ? (
                            <span className="bg-error-50 dark:bg-error-500/10 text-error-600 dark:text-error-400 text-[10px] font-bold px-2.5 py-1 rounded-lg flex items-center gap-1.5">
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
                                <path d="M12 9v4" />
                                <path d="M12 17h.01" />
                              </svg>
                              LOW STOCK
                            </span>
                          ) : (
                            <span className="bg-success-50 dark:bg-success-500/10 text-success-600 dark:text-success-400 text-[10px] font-bold px-2.5 py-1 rounded-lg">
                              IN STOCK
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex justify-center">
                          {stock.locationId === 999 || stock.locationName === "Commissary" ? (
                            <span className="text-xs text-gray-400 dark:text-gray-500 italic">Read-only (SCM)</span>
                          ) : (
                            <button
                              onClick={() => openStock(stock)}
                              className={`px-3 py-1.5 text-white text-xs font-bold rounded-lg transition-all shadow-sm ${
                                lowStock
                                  ? `${LOW_BUTTON} hover:opacity-90 ${LOW_GLOW}`
                                  : `${BRAND_BUTTON} hover:opacity-90 ${BRAND_GLOW}`
                              }`}
                            >
                              View Stock
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-5">
          {filteredStocks.length === 0 ? (
            <div className="col-span-full py-12 text-center text-gray-500 dark:text-gray-400">
              No items found matching the selected filters.
            </div>
          ) : (
            filteredStocks.map((stock) => {
              const lowStock = isLowStock(stock.quantity, stock.lowStockThreshold);
              const stockPercent = stock.lowStockThreshold > 0 ? Math.min((stock.quantity / (stock.lowStockThreshold * 2)) * 100, 100) : 100;

              return (
                <div
                  key={stock.stockId}
                  className={`relative group rounded-xl border bg-card transition-all duration-300 flex flex-col overflow-hidden ${
                    lowStock
                      ? "border-destructive/20 shadow-[0_2px_0_0_rgba(239,68,68,0.15)]"
                      : "border-border shadow-[0_2px_0_0_rgba(0,0,0,0.04)] hover:shadow-[0_8px_24px_-8px_rgba(0,0,0,0.12)] hover:-translate-y-0.5"
                  }`}
                >
                  {/* Top accent bar */}
                  <div className={`h-1 w-full ${lowStock ? LOW_FILL : BRAND_FILL}`} />

                  <div className="p-4 sm:p-5 flex flex-col h-full">
                    {/* Header */}
                    <div className="mb-4">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                          {stock.locationName}
                        </span>
                        {lowStock && (
                          <span className="flex h-2.5 w-2.5">
                            <span className="animate-ping absolute inline-flex h-2.5 w-2.5 rounded-full bg-destructive/60"></span>
                            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-destructive"></span>
                          </span>
                        )}
                      </div>
                      <h4 className="text-sm sm:text-base font-bold text-foreground leading-tight">
                        {stock.productName}
                      </h4>
                      <div className="mt-2">
                        {renderVariationBadges(stock.variationName || "", muted, border, inputBg, true)}
                      </div>
                      {requestChip(stock)}
                    </div>

                    {/* Quantity + Status */}
                    <div className="mt-auto">
                      <div className="flex items-end justify-between mb-4">
                        <div className="flex items-baseline gap-1">
                          <span className="text-3xl sm:text-4xl font-black tracking-tight text-foreground">
                            {stock.quantity}
                          </span>
                          <span className="text-xs text-muted-foreground font-medium">
                            units
                          </span>
                        </div>

                        {lowStock ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-md bg-destructive/10 text-destructive">
                            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                              <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
                              <path d="M12 9v4" />
                              <path d="M12 17h.01" />
                            </svg>
                            LOW STOCK
                          </span>
                        ) : (
                          <span className="inline-flex items-center text-[10px] font-bold px-2 py-1 rounded-md bg-primary/10 text-primary">
                            IN STOCK
                          </span>
                        )}
                      </div>

                      {/* Progress bar */}
                      <div className="mb-4">
                        <div className="flex justify-between items-center mb-1.5">
                          <span className="text-[10px] text-muted-foreground font-medium">
                            Threshold: {stock.lowStockThreshold}
                          </span>
                          <span className="text-[10px] font-semibold text-muted-foreground">
                            {Math.round(stockPercent)}%
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-secondary rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              lowStock ? LOW_FILL : BRAND_BAR
                            }`}
                            style={{ width: `${stockPercent}%` }}
                          />
                        </div>
                      </div>

                      {/* Action */}
                      {stock.locationId === 999 || stock.locationName === "Commissary" ? (
                        <button
                          disabled
                          className="w-full py-2.5 text-xs font-semibold rounded-lg cursor-not-allowed bg-muted text-muted-foreground border border-border"
                        >
                          Read-only (IMS)
                        </button>
                      ) : (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            openStock(stock);
                          }}
                          className={`w-full py-2.5 text-xs font-semibold rounded-lg transition-all duration-200 ${
                            lowStock
                              ? `${LOW_BUTTON} text-white hover:opacity-90 shadow-sm ${LOW_GLOW}`
                              : `${BRAND_BUTTON} text-white hover:opacity-90 shadow-sm ${BRAND_GLOW}`
                          }`}
                        >
                          View Stock
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
      </div>
    </div>
  );
}
