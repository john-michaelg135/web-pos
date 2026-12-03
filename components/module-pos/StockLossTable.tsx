"use client";

import { useMemo, useState } from "react";
import { PackageX, RefreshCw } from "lucide-react";

import { CustomSelect } from "@/components/module-pos/CustomSelect";
import { SkeletonRows } from "@/components/shared/PageSkeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Why units became unsellable (same values as api-pos StockLossReasons). */
export const STOCK_LOSS_REASONS = [
  { value: "Mishandled", label: "Mishandled", hint: "Made unsellable by incorrect handling or storage." },
  { value: "Damaged", label: "Damaged", hint: "Broken, dented, leaking or contaminated packaging." },
  { value: "Expired", label: "Expired", hint: "Past its best-before or expiry date." },
  { value: "Spoiled", label: "Spoiled", hint: "The product has gone bad." },
] as const;

export type StockLossReason = (typeof STOCK_LOSS_REASONS)[number]["value"];

/** Who signs for a loss (api-pos StockLossSigners): it follows the reason. */
export type StockLossSignerRole = "PersonResponsible" | "VerifiedBy";

export function signerRoleFor(reason: string): StockLossSignerRole | null {
  if (reason === "Damaged" || reason === "Mishandled") return "PersonResponsible";
  if (reason === "Expired" || reason === "Spoiled") return "VerifiedBy";
  return null;
}

export function signerRoleLabel(role: StockLossSignerRole | null | undefined): string {
  return role === "VerifiedBy" ? "Verified by" : "Person responsible";
}

/** Shown where a loss recorded before signatures were required has no signer. */
export const NOT_RECORDED = "Not recorded";

/** A recorded stock loss (api-pos StockLossResponseDto). */
export interface StockLossRecord {
  lossId: number;
  variationId: number;
  variationName: string;
  productName: string;
  locationId: number;
  locationName: string;
  quantity: number;
  lossReason: string;
  notes?: string | null;
  unitPrice?: number | null;
  lossValue?: number | null;
  recordedByName?: string | null;
  recordedAt: string;
  signerRole?: StockLossSignerRole | null;
  signerRoleLabel?: string | null;
  /** Null on losses recorded before signatures were required. */
  signerName?: string | null;
}

const pesoFmt = new Intl.NumberFormat("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const peso = (n: number) => `₱${pesoFmt.format(n)}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const sizeLabel = (name: string) => (name.includes("|") ? name.split("|").slice(1).filter(Boolean).join(" · ") : name);
const reasonLabel = (value: string) => STOCK_LOSS_REASONS.find((r) => r.value === value)?.label ?? value;

/** Every stock loss recorded at the selected branch, with units and sales value written off. */
export function StockLossTable({ losses, isLoading, onRefresh, showBranch, onView }: {
  losses: StockLossRecord[];
  isLoading: boolean;
  onRefresh: () => void;
  showBranch: boolean;
  /** Opens the read-only details of one loss. */
  onView?: (loss: StockLossRecord) => void;
}) {
  const columns = 7 + (showBranch ? 1 : 0);
  const [reason, setReason] = useState("all");

  const visible = useMemo(
    () => (reason === "all" ? losses : losses.filter((l) => l.lossReason === reason)),
    [losses, reason],
  );
  const units = visible.reduce((t, l) => t + l.quantity, 0);
  const value = visible.reduce((t, l) => t + (l.lossValue ?? 0), 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          { label: "Losses recorded", value: visible.length.toLocaleString("en-PH") },
          { label: "Units written off", value: units.toLocaleString("en-PH") },
          { label: "Sales value lost", value: peso(value), tone: "text-destructive" },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-border bg-card p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{card.label}</div>
            <div className={cn("mt-1 text-2xl font-bold tabular-nums text-foreground", card.tone)}>{isLoading ? <Skeleton className="h-8 w-24" /> : card.value}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <CustomSelect
          value={reason}
          onChange={setReason}
          className="w-full sm:w-56"
          options={[{ value: "all", label: "All reasons" }, ...STOCK_LOSS_REASONS.map((r) => ({ value: r.value, label: r.label }))]}
        />
        <Button variant="outline" size="sm" className="gap-2 rounded-lg" onClick={onRefresh} disabled={isLoading}>
          <RefreshCw className={cn("h-3.5 w-3.5", isLoading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                <th className="px-5 py-3.5">Recorded</th>
                <th className="px-5 py-3.5">Item</th>
                {showBranch && <th className="px-5 py-3.5">Branch</th>}
                <th className="px-5 py-3.5">Reason</th>
                <th className="px-5 py-3.5 text-left">Units</th>
                <th className="px-5 py-3.5 text-left">Value lost</th>
                <th className="px-5 py-3.5">Recorded by</th>
                <th className="px-5 py-3.5 text-left">Actions</th>
              </tr>
            </thead>
            <tbody aria-busy={isLoading}>
              {isLoading ? (
                <SkeletonRows columns={["stack", "stack", ...(showBranch ? ["text" as const] : []), "badge", "num", "stack", "text", "button"]} />
              ) : visible.length === 0 ? (
                <tr>
                  <td colSpan={columns} className="px-5 py-12 text-center text-muted-foreground">
                    <PackageX className="mx-auto mb-2 h-6 w-6 opacity-60" aria-hidden />
                    No stock losses recorded. Use Record loss on an item in Stock Levels.
                  </td>
                </tr>
              ) : (
                visible.map((l) => (
                  <tr key={l.lossId} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                    <td className="px-5 py-3.5 align-top whitespace-nowrap">
                      <div className="font-medium text-foreground">{when(l.recordedAt)}</div>
                      <div className="text-xs text-muted-foreground">Loss #{l.lossId}</div>
                    </td>
                    <td className="px-5 py-3.5 align-top">
                      <div className="font-semibold text-primary">{l.productName}</div>
                      <div className="text-xs text-muted-foreground">{sizeLabel(l.variationName)}</div>
                    </td>
                    {showBranch && <td className="px-5 py-3.5 align-top text-muted-foreground">{l.locationName}</td>}
                    <td className="px-5 py-3.5 align-top">
                      <span className="inline-flex rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive">
                        {reasonLabel(l.lossReason)}
                      </span>
                      {l.notes && <p className="m-0 mt-1 max-w-[260px] text-xs text-muted-foreground">{l.notes}</p>}
                    </td>
                    <td className="px-5 py-3.5 text-left align-top font-semibold tabular-nums text-destructive">−{l.quantity}</td>
                    <td className="px-5 py-3.5 text-left align-top tabular-nums text-foreground">
                      {l.lossValue == null ? "—" : peso(l.lossValue)}
                      {l.unitPrice != null && <div className="text-xs text-muted-foreground">{peso(l.unitPrice)} each</div>}
                    </td>
                    <td className="px-5 py-3.5 align-top text-muted-foreground">{l.recordedByName || "—"}</td>
                    <td className="px-5 py-3.5 text-left align-top">
                      <Button
                        variant="outline"
                        size="sm"
                        className="rounded-lg"
                        onClick={() => onView?.(l)}
                        disabled={!onView}
                        aria-label={`View loss #${l.lossId}`}
                      >
                        View
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
