"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiClient } from "@/components/module-pos/api";
import {
  NOT_RECORDED,
  STOCK_LOSS_REASONS,
  signerRoleFor,
  signerRoleLabel,
  type StockLossRecord,
} from "@/components/module-pos/StockLossTable";

/** One loss for the View dialog (api-pos StockLossDetailDto). */
export interface StockLossDetail extends StockLossRecord {
  hasSignature: boolean;
  signatureUrl?: string | null;
}

export async function loadStockLoss(lossId: number, signal: AbortSignal): Promise<StockLossDetail> {
  const { data } = await apiClient.instance.get<StockLossDetail>(`/api-pos/inventory/adjustments/losses/${lossId}`, { signal });
  return data;
}

/** The signature goes through the web-pos proxy (session cookie), like proof photos. */
export const signatureSrc = (lossId: number) => `/api/pos/inventory/adjustments/losses/${lossId}/signature`;

const pesoFmt = new Intl.NumberFormat("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const peso = (n: number) => `₱${pesoFmt.format(n)}`;
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const sizeLabel = (name: string) => (name.includes("|") ? name.split("|").slice(1).filter(Boolean).join(" · ") : name);
const reasonLabel = (value: string) => STOCK_LOSS_REASONS.find((r) => r.value === value)?.label ?? value;

interface StockLossDetailDialogProps {
  /** The row whose View was pressed; null keeps the dialog closed. */
  loss: StockLossRecord | null;
  onClose: () => void;
  load?: (lossId: number, signal: AbortSignal) => Promise<StockLossDetail>;
}

type LoadState =
  | { lossId: number; status: "loading" }
  | { lossId: number; status: "ready"; detail: StockLossDetail }
  | { lossId: number; status: "error"; message: string };

/** Read-only details of one stock loss, with the signer's name and signature. */
export function StockLossDetailDialog({ loss, onClose, load = loadStockLoss }: StockLossDetailDialogProps) {
  const lossId = loss?.lossId ?? null;
  const [state, setState] = useState<LoadState | null>(null);
  const [signatureFailed, setSignatureFailed] = useState<number | null>(null);

  // Each loss opens on a fresh load (reset while rendering, not in an effect).
  if (lossId !== null && state?.lossId !== lossId) setState({ lossId, status: "loading" });

  useEffect(() => {
    if (lossId === null) return;
    const controller = new AbortController();
    load(lossId, controller.signal)
      .then((detail) => setState({ lossId, status: "ready", detail }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const status = (err as { response?: { status?: number } })?.response?.status;
        setState({
          lossId,
          status: "error",
          message: status === 403
            ? "You don't have access to this branch's stock losses."
            : status === 404
              ? "This stock loss could not be found."
              : "Couldn't load this stock loss. Try again.",
        });
      });
    return () => controller.abort();
  }, [lossId, load]);

  const current = lossId !== null && state?.lossId === lossId ? state : null;
  const detail = current?.status === "ready" ? current.detail : null;

  return (
    <Dialog open={lossId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined} className="flex max-h-[90dvh] w-[calc(100vw-2rem)] max-w-[52rem] flex-col gap-0 overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b border-border px-5 py-4 text-left sm:px-6">
          <DialogTitle>Stock loss #{lossId}</DialogTitle>
        </DialogHeader>

        <div className="min-h-0 overflow-y-auto px-5 py-5 sm:px-6">
          {(!current || current.status === "loading") && <p role="status" className="m-0 text-sm text-muted-foreground">Loading stock loss…</p>}
          {current?.status === "error" && <p role="alert" className="m-0 text-sm text-destructive">{current.message}</p>}
          {detail && <LossDetails detail={detail} signatureFailed={signatureFailed === detail.lossId} onSignatureError={() => setSignatureFailed(detail.lossId)} />}
        </div>

        <DialogFooter className="shrink-0 border-t border-border px-5 py-3 sm:px-6">
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LossDetails({ detail, signatureFailed, onSignatureError }: {
  detail: StockLossDetail;
  signatureFailed: boolean;
  onSignatureError: () => void;
}) {
  const role = detail.signerRole ?? signerRoleFor(detail.lossReason);
  const roleLabel = detail.signerRoleLabel || signerRoleLabel(role);
  const signer = detail.signerName?.trim() || null;

  return (
    <div className="grid items-start gap-5 sm:grid-cols-2">
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 break-words rounded-xl border border-border p-4 text-sm">
        <Row label="Loss ID">#{detail.lossId}</Row>
        <Row label="Recorded">{when(detail.recordedAt)}</Row>
        <Row label="Recorded by">{detail.recordedByName || "—"}</Row>
        <Row label="Product">{detail.productName}</Row>
        <Row label="Variation">{sizeLabel(detail.variationName) || "—"}</Row>
        <Row label="Branch">{detail.locationName}</Row>
        <Row label="Quantity lost"><span className="font-semibold tabular-nums text-destructive">{detail.quantity}</span></Row>
        <Row label="Reason">{reasonLabel(detail.lossReason)}</Row>
        {detail.unitPrice != null && <Row label="Unit price">{peso(detail.unitPrice)}</Row>}
        {detail.lossValue != null && <Row label="Total loss value"><span className="font-semibold tabular-nums">{peso(detail.lossValue)}</span></Row>}
        {detail.notes && <Row label="Notes"><span className="whitespace-pre-wrap">{detail.notes}</span></Row>}
      </dl>

      <section aria-labelledby="loss-signer-heading" className="rounded-xl border border-border bg-muted/30 p-4">
        <h3 id="loss-signer-heading" className="m-0 text-xs font-bold uppercase tracking-wider text-muted-foreground">{roleLabel}</h3>
        <p className={signer ? "m-0 mt-1 text-sm font-semibold text-foreground" : "m-0 mt-1 text-sm italic text-muted-foreground"}>
          {signer ?? NOT_RECORDED}
        </p>
        <div className="mt-3">
          <p className="m-0 mb-1 text-xs text-muted-foreground">Signature</p>
          {detail.hasSignature && !signatureFailed ? (
            // eslint-disable-next-line @next/next/no-img-element -- served by the authenticated proxy, not next/image
            <img
              src={signatureSrc(detail.lossId)}
              alt={signer ? `Signature of ${signer}` : "Signature"}
              className="block h-40 w-full rounded-lg border border-border bg-white object-contain"
              onError={onSignatureError}
            />
          ) : (
            <p className="m-0 text-sm italic text-muted-foreground">
              {detail.hasSignature ? "The signature could not be loaded. Close and open the record again." : NOT_RECORDED}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="m-0 min-w-0">{children}</dd>
    </>
  );
}
