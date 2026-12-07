"use client";

import { useEffect, useState } from "react";
import { apiClient } from "@/components/module-pos/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** A received IMS delivery (GET transfers/{id}/receipt). */
export interface TransferReceipt {
  transferId: string;
  locationId: number;
  locationName: string;
  sourceLocationName: string;
  stockRequestId: string | null;
  /** Null for receipts logged before the receiver was recorded. */
  receivedByUserId: string | null;
  receivedByName: string | null;
  loggedByName: string | null;
  /** UTC. */
  receivedAt: string | null;
  notes: string | null;
  reconciliationState: string;
  lines: TransferReceiptLine[];
}

export interface TransferReceiptLine {
  lineId: number;
  sku: string | null;
  productName: string;
  variationId: number | null;
  variationName: string | null;
  expectedQuantity: number;
  receivedQuantity: number;
  damagedQuantity: number;
  discrepancyReason: string | null;
}

/** "Dec 7, 2026, 2:15 PM GMT+8": the viewer's local time, with its zone named. */
export function formatReceiptTime(value: string | null, timeZone?: string): string {
  if (!value) return "Not recorded";
  // The API sends UTC; an ISO string without a zone is read as UTC, not local.
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone,
  }).format(date);
}

/** "Pouch · 250g" from "UBE-250|Pouch|250g"; other names as they are. */
export function variantLabel(variationName: string | null): string {
  if (!variationName) return "";
  return variationName.includes("|")
    ? variationName.split("|").slice(1).map((p) => p.trim()).filter(Boolean).join(" · ")
    : variationName;
}

/** Why a line added fewer units than were sent, or null when it matched. */
export function lineShortfall(line: TransferReceiptLine): string | null {
  if (line.receivedQuantity >= line.expectedQuantity) return null;
  if (line.discrepancyReason) return line.discrepancyReason;
  return line.receivedQuantity === 0 ? "No units added; no reason was recorded." : "No reason was recorded.";
}

type Load =
  | { key: string; status: "loading" }
  | { key: string; status: "ready"; receipt: TransferReceipt }
  | { key: string; status: "error"; message: string };

/** Stock History: who took an IMS delivery, who logged it, when, and what each line added to stock. */
export function TransferReceiptDialog({ transferId, onClose }: { transferId: string | null; onClose: () => void }) {
  const [load, setLoad] = useState<Load | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!transferId) return;
    let stale = false;
    const key = `${transferId}:${attempt}`;
    apiClient.instance
      .get<TransferReceipt>(`/api-pos/transfers/${encodeURIComponent(transferId)}/receipt`)
      .then(({ data }) => !stale && setLoad({ key, status: "ready", receipt: data }))
      .catch((err) => {
        if (stale) return;
        const status = (err as { response?: { status?: number } })?.response?.status;
        setLoad({
          key,
          status: "error",
          message: status === 404 ? "This receipt isn't available for your branches." : "The receipt couldn't be loaded.",
        });
      });
    return () => {
      stale = true;
    };
  }, [transferId, attempt]);

  const current = load && load.key === `${transferId}:${attempt}` ? load : null;
  const receipt = current?.status === "ready" ? current.receipt : null;

  return (
    <Dialog open={!!transferId} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-[48rem] flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 px-6 py-4">
          <DialogTitle>IMS delivery receipt</DialogTitle>
          <DialogDescription>
            Transfer <span className="font-mono">{transferId}</span>
            {receipt ? ` to ${receipt.locationName}${receipt.sourceLocationName ? `, from ${receipt.sourceLocationName}` : ""}` : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-6 py-5">
          {!current || current.status === "loading" ? (
            <p className="m-0 text-sm text-muted-foreground" role="status">Loading the receipt…</p>
          ) : current.status === "error" ? (
            <p className="m-0 text-sm text-error-600 dark:text-error-400" role="alert">
              {current.message}{" "}
              <button type="button" onClick={() => setAttempt((n) => n + 1)} className="font-semibold underline underline-offset-2">
                Try again
              </button>
            </p>
          ) : (
            receipt && (
              <>
                <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl border border-border bg-muted/30 p-4 text-sm">
                  <dt className="text-muted-foreground">Branch</dt>
                  <dd className="m-0 font-medium">{receipt.locationName}</dd>
                  <dt className="text-muted-foreground">Transfer</dt>
                  <dd className="m-0 font-mono">{receipt.transferId}</dd>
                  {receipt.stockRequestId && (
                    <>
                      <dt className="text-muted-foreground">Stock request</dt>
                      <dd className="m-0 font-mono">{receipt.stockRequestId}</dd>
                    </>
                  )}
                  <dt className="text-muted-foreground">Received by</dt>
                  <dd className="m-0 font-medium">
                    {receipt.receivedByName ?? <span className="italic text-muted-foreground">Receiver not recorded</span>}
                  </dd>
                  <dt className="text-muted-foreground">Logged by</dt>
                  <dd className="m-0 font-medium">
                    {receipt.loggedByName ?? <span className="italic text-muted-foreground">Not recorded</span>}
                  </dd>
                  <dt className="text-muted-foreground">Received at (local time)</dt>
                  <dd className="m-0 font-medium">{formatReceiptTime(receipt.receivedAt)}</dd>
                  {receipt.notes && (
                    <>
                      <dt className="text-muted-foreground">Delivery notes</dt>
                      <dd className="m-0 break-words">{receipt.notes}</dd>
                    </>
                  )}
                </dl>

                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        <th className="px-3 py-2.5">Item</th>
                        <th className="px-3 py-2.5 text-right">Expected</th>
                        <th className="px-3 py-2.5 text-right">Added to stock</th>
                        <th className="px-3 py-2.5 text-right">Damaged</th>
                        <th className="px-3 py-2.5">Discrepancy</th>
                      </tr>
                    </thead>
                    <tbody>
                      {receipt.lines.map((line) => {
                        const shortfall = lineShortfall(line);
                        return (
                          <tr key={line.lineId} className="border-b border-border last:border-b-0 align-top">
                            <td className="px-3 py-2.5">
                              <p className="m-0 font-semibold text-foreground">{line.productName}</p>
                              <p className="m-0 mt-0.5 text-xs text-muted-foreground">
                                {[variantLabel(line.variationName), line.sku ? `SKU ${line.sku}` : null].filter(Boolean).join(" · ")}
                              </p>
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{line.expectedQuantity}</td>
                            <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{line.receivedQuantity}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">{line.damagedQuantity}</td>
                            <td className="px-3 py-2.5 text-xs text-muted-foreground">{shortfall ?? "-"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )
          )}
        </div>

        <DialogFooter className="shrink-0 gap-2 px-6 py-3">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
