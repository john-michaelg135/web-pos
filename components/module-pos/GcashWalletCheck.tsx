"use client";

// The GCash wallet-check prompt (issue #28), shared by checkout and the remaining-payment dialog.
// The cashier enters the transfer's reference and uploads its receipt; "Confirm payment" is
// available only once api-pos says the reference is unused AND storage confirmed this receipt.

import { useCallback, useEffect, useState } from "react";
import { ProofPhotoField, useProofPhoto, type ProofPhotoState } from "./ProofPhotoPicker";
import {
  checkGcashReference,
  gcashReferenceProblem,
  normalizeGcashReference,
  type GcashEvidence,
  type GcashRefusal,
} from "./gcashReference";

/** How long typing must pause before the reference is checked. */
const CHECK_DELAY_MS = 350;

export type ReferenceStatus =
  | { state: "empty" }
  | { state: "invalid"; message: string }
  | { state: "checking" }
  | { state: "available" }
  | { state: "used"; message: string }
  | { state: "error" };

type CheckResult = { for: string; result: "available" | "used" | "error" };

export type GcashWalletCheck = {
  reference: string;
  setReference: (value: string) => void;
  /** The canonical value that is checked and sent. */
  canonical: string;
  referenceStatus: ReferenceStatus;
  retryCheck: () => void;
  receipt: ProofPhotoState;
  /** A refusal not tied to one field (e.g. the balance was settled elsewhere). */
  generalError: string;
  /** Both checks passed for exactly what is on screen now. */
  ready: boolean;
  evidence: () => GcashEvidence | null;
  /** Puts a refusal from the save next to the input it concerns; the rest of the work is kept. */
  applyRefusal: (refusal: GcashRefusal) => void;
};

const USED = "Reference already used";

interface Options {
  /** The prompt is open. Opening it again starts empty. */
  active: boolean;
  /** Undefined at checkout (the sale doesn't exist yet). */
  orderId?: string;
  /** The checkout request id, or the settlement attempt; the receipt is only good for this attempt. */
  attemptId?: string;
}

export function useGcashWalletCheck({ active, orderId, attemptId }: Options): GcashWalletCheck {
  const [reference, setReferenceText] = useState("");
  const [result, setResult] = useState<CheckResult | null>(null);
  const [refused, setRefused] = useState<{ for: string; message: string } | null>(null);
  const [generalError, setGeneralError] = useState("");
  const [retryToken, setRetryToken] = useState(0);
  const receipt = useProofPhoto(orderId, "gcash-receipt", active && !!attemptId, attemptId);

  // A fresh prompt each time it opens or the attempt changes (state reset during render).
  const session = active ? `${orderId ?? ""}|${attemptId ?? ""}` : null;
  const [shownSession, setShownSession] = useState<string | null>(null);
  if (session !== shownSession) {
    setShownSession(session);
    setReferenceText("");
    setResult(null);
    setRefused(null);
    setGeneralError("");
  }

  const canonical = normalizeGcashReference(reference);
  const problem = canonical ? gcashReferenceProblem(canonical) : null;

  // Each check carries the value it was asked for, and editing aborts it; the status below only
  // trusts an answer for exactly what is on screen now, so a late answer for an earlier value can
  // never enable the button.
  useEffect(() => {
    if (!active || !canonical || problem) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      checkGcashReference(canonical, controller.signal)
        .then((answer) => {
          if (controller.signal.aborted || answer.reference !== canonical) return;
          setResult({ for: canonical, result: answer.available ? "available" : "used" });
        })
        .catch(() => {
          if (!controller.signal.aborted) setResult({ for: canonical, result: "error" });
        });
    }, CHECK_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, canonical, problem, retryToken]);

  const setReference = useCallback((value: string) => {
    setReferenceText(value);
    setGeneralError("");
  }, []);

  const retryCheck = useCallback(() => {
    setResult(null);
    setRetryToken((n) => n + 1);
  }, []);

  let referenceStatus: ReferenceStatus;
  if (!canonical) referenceStatus = { state: "empty" };
  else if (problem) referenceStatus = { state: "invalid", message: problem };
  else if (refused?.for === canonical) referenceStatus = { state: "used", message: refused.message };
  else if (result?.for !== canonical) referenceStatus = { state: "checking" };
  else if (result.result === "available") referenceStatus = { state: "available" };
  else if (result.result === "used") referenceStatus = { state: "used", message: USED };
  else referenceStatus = { state: "error" };

  const payload = receipt.payload();
  const receiptReference = "proofReference" in payload ? payload.proofReference : null;
  const ready = referenceStatus.state === "available" && receipt.status === "ready" && !!receiptReference;

  const evidence = useCallback(
    (): GcashEvidence | null => (ready && receiptReference ? { gcashReference: canonical, gcashReceiptReference: receiptReference } : null),
    [ready, receiptReference, canonical],
  );

  const applyRefusal = useCallback((refusal: GcashRefusal) => {
    if (refusal.field === "reference") {
      setRefused({ for: canonical, message: /already used/i.test(refusal.message) ? USED : refusal.message });
    } else if (refusal.field === "receipt") {
      receipt.invalidate(refusal.message);
    } else {
      setGeneralError(refusal.message);
    }
  }, [receipt, canonical]);

  return {
    reference,
    setReference,
    canonical,
    referenceStatus,
    retryCheck,
    receipt,
    generalError,
    ready,
    evidence,
    applyRefusal,
  };
}

const peso = (n: number) => `₱${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface FieldsProps {
  check: GcashWalletCheck;
  /** "Full payment", "Downpayment" or "Final payment". */
  stage: string;
  amount: number;
  disabled?: boolean;
  idPrefix: string;
}

/** Payment stage and expected amount, then the reference and receipt inputs with their check results. */
export function GcashWalletCheckFields({ check, stage, amount, disabled, idPrefix }: FieldsProps) {
  const status = check.referenceStatus;
  const referenceId = `${idPrefix}-gcash-reference`;
  const statusId = `${idPrefix}-gcash-reference-status`;
  return (
    <div className="flex flex-col gap-4 text-left">
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 px-4 py-3">
        <div>
          <p className="m-0 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Payment stage</p>
          <p className="m-0 text-sm font-semibold text-foreground">{stage}</p>
        </div>
        <div className="text-right">
          <p className="m-0 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Expected amount</p>
          <p className="m-0 text-lg font-bold tabular-nums text-foreground">{peso(amount)}</p>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={referenceId} className="text-sm font-semibold text-foreground">GCash reference number</label>
        <input
          id={referenceId}
          type="text"
          inputMode="text"
          autoComplete="off"
          spellCheck={false}
          maxLength={60}
          disabled={disabled}
          value={check.reference}
          onChange={(e) => check.setReference(e.target.value)}
          placeholder="e.g. 0012 345 678901"
          aria-describedby={statusId}
          aria-invalid={status.state === "invalid" || status.state === "used"}
          className="h-10 rounded-lg border border-border bg-background px-3 text-sm font-mono tracking-wide text-foreground outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-60"
        />
        <div id={statusId} role="status" aria-live="polite" className="min-h-[1rem] text-xs">
          {status.state === "checking" && <span className="text-muted-foreground">Checking reference…</span>}
          {status.state === "available" && <span className="font-semibold text-green-600 dark:text-green-400">Reference not used yet</span>}
          {status.state === "used" && <span className="font-semibold text-red-600">{status.message}</span>}
          {status.state === "invalid" && <span className="text-red-600">{status.message}</span>}
          {status.state === "error" && (
            <span className="text-red-600">
              Unable to verify —{" "}
              <button type="button" onClick={check.retryCheck} className="font-semibold underline">retry</button>
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold text-foreground">GCash receipt</span>
        <ProofPhotoField
          proof={check.receipt}
          alt="GCash receipt"
          hint="A photo or screenshot of this transfer's receipt"
          inputLabel="GCash receipt"
          labels={{ uploading: "Uploading…", ready: "Uploaded", failed: "Not uploaded", add: "Add receipt photo" }}
        />
      </div>

      {check.generalError && <p className="m-0 text-xs text-red-600" role="alert">{check.generalError}</p>}
    </div>
  );
}
