"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { AlertTriangle, Loader2, Printer, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiClient } from "@/components/module-pos/api";
import type { TransactionSummaryDto } from "@/components/module-pos/api/api";
import { buildTransactionSummaryHtml, manilaDateTime, NOT_INVOICE_NOTICE } from "@/lib/transactionSummaryDocument";

export type TransactionSummarySource = "order-entry" | "order-management";

/**
 * api-pos#98: the provisional Transaction Summary of a confirmed sale, to view, print or save as PDF.
 * NOT a BIR sales invoice. Opening it never changes the sale or its payments, so a failure here is
 * retried from this dialog (or later from Order Management) without touching the sale.
 * The document is not cached, logged or stored in the browser beyond this dialog.
 */
export function TransactionSummaryDialog({
  orderId,
  orderNumber,
  source,
  headers,
  open,
  onOpenChange,
}: {
  orderId: number | null;
  orderNumber?: string;
  source: TransactionSummarySource;
  headers?: Record<string, string>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  // What to show: the latest version (issued or reused by the server) or one picked from the list. `attempt`
  // changes on Try again. The answer is kept with the key it answers, so loading is derived, never set in an effect.
  const [version, setVersion] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; summary?: TransactionSummaryDto; error?: string } | null>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);

  const key = open && orderId != null ? `${source}:${orderId}:${version ?? "latest"}:${attempt}` : null;

  useEffect(() => {
    if (key == null || orderId == null) return;
    let current = true;
    const request = version == null
      ? apiClient.apiPos.transactionSummaryIssue(source, orderId, { headers })
      : apiClient.apiPos.transactionSummaryVersion(source, orderId, version, { headers });
    request.then(
      ({ data }) => { if (current) setAnswer({ key, summary: data }); },
      (err: unknown) => {
        if (!current) return;
        const data = axios.isAxiosError(err) ? err.response?.data : undefined;
        const status = axios.isAxiosError(err) ? err.response?.status : undefined;
        setAnswer({
          key,
          error:
            (typeof data?.message === "string" && data.message) ||
            (status === 404
              ? "This sale's summary isn't available to you."
              : "The transaction summary couldn't be opened. The sale itself is saved; try again."),
        });
      },
    );
    return () => { current = false; };
  }, [key, orderId, source, version, headers]);

  const loading = key != null && answer?.key !== key;
  // While another version loads, keep the one on screen; a new sale or retry starts blank.
  const summary = answer?.summary && answer.summary.orderId === orderId ? answer.summary : null;
  const error = !loading ? answer?.error ?? null : null;

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      // Drop the document when the dialog closes so it doesn't linger in memory.
      setAnswer(null);
      setVersion(null);
    }
    onOpenChange(next);
  };

  const html = useMemo(() => {
    if (!summary) return "";
    const logoUrl = typeof window !== "undefined" ? `${window.location.origin}/images/brand/logo-tile.png` : null;
    return buildTransactionSummaryHtml(summary, { logoUrl });
  }, [summary]);

  const print = () => {
    const frame = frameRef.current?.contentWindow;
    if (!frame) return;
    frame.focus();
    frame.print();
  };

  const reference = summary?.transactionReference ?? orderNumber ?? "";

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* Only Close (or Escape) closes it: a stray click outside shouldn't throw away the summary. */}
      <DialogContent
        onInteractOutside={(event) => event.preventDefault()}
        className="z-[100001] w-[calc(100vw-2rem)] max-w-[56rem] flex h-[92dvh] flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 px-6 py-4 border-b border-border">
          <DialogTitle>Transaction summary{reference ? ` · ${reference}` : ""}</DialogTitle>
          <DialogDescription>
            <span className="font-bold text-red-700 dark:text-red-400">{NOT_INVOICE_NOTICE}.</span>{" "}
            For transaction reference only. Issue the customer&apos;s sales invoice separately.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 bg-muted/30">
          {loading && !summary && (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Preparing the summary…
            </div>
          )}
          {error && (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
              <AlertTriangle className="size-6 text-amber-600" />
              <p className="max-w-[28rem] text-sm text-foreground">{error}</p>
              <Button type="button" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
                <RotateCcw className="size-4" /> Try again
              </Button>
            </div>
          )}
          {summary && !error && (
            <iframe
              ref={frameRef}
              title={`Transaction summary ${reference}`}
              srcDoc={html}
              className="h-full w-full border-0 bg-white"
            />
          )}
        </div>

        <DialogFooter className="shrink-0 flex-col gap-2 border-t border-border px-6 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            {summary && summary.versions.length > 1 ? (
              <label className="flex items-center gap-2">
                Version
                <select
                  className="rounded-md border border-border bg-background px-2 py-1 text-xs text-foreground"
                  value={summary.version}
                  disabled={loading}
                  onChange={(e) => setVersion(Number(e.target.value))}
                >
                  {summary.versions.map((v) => (
                    <option key={v.version} value={v.version}>
                      v{v.version} · {v.paymentState} · {manilaDateTime(v.generatedAtUtc)}
                    </option>
                  ))}
                </select>
              </label>
            ) : summary ? (
              <span>Issued {manilaDateTime(summary.generatedAtUtc, summary.timeZoneLabel)}</span>
            ) : null}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
              Close
            </Button>
            <Button type="button" onClick={print} disabled={!summary || !!error}>
              <Printer className="size-4" /> Print / Save PDF
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
