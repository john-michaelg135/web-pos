"use client";

import { useState, type ReactNode } from "react";
import { SearchInput } from "./SearchInput";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useFuzzySearch } from "@/lib/fuzzy";
import type { StockMovement } from "./types";
import { MOCK_VARIATIONS, MOCK_PRODUCTS } from "./productData";
import { renderVariationBadges } from "./utils";
import { useTheme as useRealTheme } from "@/context/ThemeContext";
import { ColGroup, STOCK_HISTORY_COLUMNS, STOCK_HISTORY_TABLE, StockMovementCardSkeletons, StockMovementRowSkeletons } from "@/components/shared/PageSkeleton";

const useTheme = () => {
  try {
    return useRealTheme();
  } catch (e) {
    return { theme: "light" as const, toggleTheme: () => {} };
  }
};

interface StockMovementTableProps {
  movements: StockMovement[];
  /** The first load: placeholder rows instead of "No movements recorded yet". */
  isLoading?: boolean;
  /** Opens an IMS delivery's receipt from its transfer reference. */
  onOpenReceipt?: (transferId: string) => void;
  /**
   * api-pos#82: the server searches and pages. With these, `movements` is one page already searched, and the
   * table shows `footer` (the pager) under it.
   */
  search?: string;
  onSearchChange?: (search: string) => void;
  footer?: ReactNode;
}

/** Opens the IMS delivery receipt; disabled when the row didn't come from a transfer. */
function ViewButton({ m, onOpenReceipt, className }: { m: StockMovement; onOpenReceipt?: (transferId: string) => void; className?: string }) {
  const canOpen = !!m.transferId && !!onOpenReceipt;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={cn("rounded-lg", className)}
      onClick={() => canOpen && onOpenReceipt!(m.transferId!)}
      disabled={!canOpen}
      aria-label={m.transferId ? `View the receipt for transfer ${m.transferId}` : "No receipt for this movement"}
    >
      View
    </Button>
  );
}

function movementNames(m: StockMovement) {
  const variation = MOCK_VARIATIONS.find(v => v.id === m.variationId);
  const product = MOCK_PRODUCTS.find(p => p.id === variation?.productId);
  return {
    pName: m.productName || product?.name || "Unknown",
    vName: m.variationName || variation?.size || "",
  };
}

const monthName = new Intl.DateTimeFormat(undefined, { month: "long" });
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function searchableDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return [
    `${month}/${day}/${year}`, `${mm}/${dd}/${year}`, `${year}-${mm}-${dd}`,
    shortDate.format(date), `${monthName.format(date)} ${day}, ${year}`,
  ].join(" ");
}

function movementSearchText(m: StockMovement) {
  const { pName, vName } = movementNames(m);
  return [pName, vName, m.reference, m.notes, searchableDate(m.date)];
}

export function StockMovementTable({ movements, isLoading = false, onOpenReceipt, search: serverSearch, onSearchChange, footer }: StockMovementTableProps) {
  const [localSearch, setLocalSearch] = useState("");
  const serverSide = onSearchChange !== undefined;
  const search = serverSide ? serverSearch ?? "" : localSearch;
  const setSearch = serverSide ? onSearchChange : setLocalSearch;
  // The server searches its own pages; a list handed over whole is searched here.
  const matched = useFuzzySearch(movements, serverSide ? "" : search, movementSearchText);
  const visible = serverSide ? movements : matched;
  const emptyMessage = movements.length || (serverSide && search.trim())
    ? "No stock movements match your search."
    : "No movements recorded yet.";
  const loadingRows = isLoading && movements.length === 0;
  const { theme } = useTheme();
  const dark = theme === "dark";
  const border = dark ? "#2d3748" : "#e4e7ec";
  const inputBg = dark ? "#1a2231" : "#ffffff";
  const muted = dark ? "#8899aa" : "#667085";
  return (
    <div className="w-full min-w-0">
      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl shadow-sm overflow-hidden">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between px-4 py-4 sm:px-6 sm:py-5 border-b border-gray-200 dark:border-gray-700">
          <div>
          <h3 className="text-lg font-bold text-gray-900 dark:text-white">Stock History Log</h3>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">Recent stock arrivals and adjustments</p>
          </div>
          <SearchInput
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Search by date, product or reference…"
            aria-label="Search stock history"
            maxLength={100}
            className="sm:max-w-[320px]"
          />
        </div>
        {/* Phones: one row per movement */}
        <ul className="md:hidden divide-y divide-gray-100 dark:divide-gray-800 m-0 p-0 list-none">
          {loadingRows ? (
            <StockMovementCardSkeletons />
          ) : visible.length === 0 ? (
            <li className="px-4 py-10 text-center text-sm text-gray-400 dark:text-gray-500">{emptyMessage}</li>
          ) : (
            visible.map((m) => {
              const { pName, vName } = movementNames(m);
              const date = new Date(m.date);
              const when = isNaN(date.getTime())
                ? m.date
                : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
              return (
                <li key={m.id} className="px-4 py-3.5 flex flex-col gap-1.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-gray-900 dark:text-white m-0">{pName}</p>
                      {vName && <div className="mt-1">{renderVariationBadges(vName, muted, border, inputBg, true)}</div>}
                    </div>
                    <span className={`shrink-0 text-base font-bold tabular-nums ${m.quantity > 0 ? "text-success-600 dark:text-success-400" : "text-error-600 dark:text-error-400"}`}>
                      {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                    </span>
                  </div>
                  <div className="flex items-end justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2 flex-wrap text-[11px] text-gray-500 dark:text-gray-400">
                      <span>{when}</span>
                      {m.reference && m.reference !== "-" && <span>Reference: {m.reference}</span>}
                      {m.notes && <span className="min-w-0 break-words">{m.notes}</span>}
                    </div>
                    <ViewButton m={m} onOpenReceipt={onOpenReceipt} className="shrink-0" />
                  </div>
                </li>
              );
            })
          )}
        </ul>
        <div className="hidden md:block overflow-x-auto">
          <table className={STOCK_HISTORY_TABLE}>
            <ColGroup widths={STOCK_HISTORY_COLUMNS} />
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/50">
                <th className="px-4 sm:px-6 py-4 text-[10px] sm:text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap">Date</th>
                <th className="px-4 sm:px-6 py-4 text-[10px] sm:text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap">Product</th>
                <th className="px-4 sm:px-6 py-4 text-[10px] sm:text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide text-center whitespace-nowrap">Qty</th>
                <th className="px-4 sm:px-6 py-4 text-[10px] sm:text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap">Reference</th>
                <th className="px-4 sm:px-6 py-4 text-[10px] sm:text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide hidden sm:table-cell whitespace-nowrap">Notes</th>
                <th className="px-4 sm:px-6 py-4 text-[10px] sm:text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loadingRows ? (
                <StockMovementRowSkeletons />
              ) : visible.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-6 py-10 text-center text-sm text-gray-400 dark:text-gray-500">
                    {emptyMessage}
                  </td>
                </tr>
              ) : (
                visible.map((m) => {
                  const { pName, vName } = movementNames(m);

                  return (
                    <tr key={m.id} className="border-b border-gray-100 dark:border-gray-800 last:border-b-0 hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
                      <td className="px-4 sm:px-6 py-4 text-[11px] sm:text-sm text-gray-600 dark:text-gray-300 whitespace-nowrap">
                        {(() => {
                          try {
                            const d = new Date(m.date);
                            if (isNaN(d.getTime())) return m.date;
                            const yyyy = d.getFullYear();
                            const mm = d.getMonth() + 1;
                            const dd = d.getDate();
                            let hours = d.getHours();
                            const minutes = String(d.getMinutes()).padStart(2, '0');
                            const ampm = hours >= 12 ? 'PM' : 'AM';
                            hours = hours % 12;
                            hours = hours ? hours : 12; // the hour '0' should be '12'
                            return `${mm}/${dd}/${yyyy} ${hours}:${minutes} ${ampm}`;
                          } catch (e) {
                            return m.date;
                          }
                        })()}
                      </td>
                      <td className="px-4 sm:px-6 py-4">
                        <div className="text-[11px] sm:text-sm font-semibold text-primary truncate" title={pName}>
                          {pName}
                        </div>
                        {vName && (
                          <div className="mt-1">
                            {renderVariationBadges(vName, muted, border, inputBg, true)}
                          </div>
                        )}
                      </td>
                      <td className={`px-4 sm:px-6 py-4 text-sm font-bold text-center whitespace-nowrap ${m.quantity > 0 ? "text-success-600 dark:text-success-400" : "text-error-600 dark:text-error-400"}`}>
                        {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                      </td>
                      <td className="px-4 sm:px-6 py-4 text-sm font-medium text-gray-900 dark:text-white truncate" title={m.reference}>
                        {m.reference}
                      </td>
                      <td className="px-4 sm:px-6 py-4 text-sm text-gray-400 dark:text-gray-500 hidden sm:table-cell truncate" title={m.notes || undefined}>
                        {m.notes || "-"}
                      </td>
                      <td className="px-4 sm:px-6 py-4">
                        <ViewButton m={m} onOpenReceipt={onOpenReceipt} />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {footer}
      </div>
    </div>
  );
}
