"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { AlertTriangle, CheckCircle2, Clock, Eraser, ImageUp, Loader2, Printer, RotateCcw, Send } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { SubmissionPhase } from "@/components/module-pos/salesReportSubmission";

/** Submission mode: sign, then email the report to the configured owner (nothing sends before Submit report). */
export interface PrintSignSubmission {
  /** What will be sent: report, period, branch, signer. */
  details: [string, string][];
  /** The configured owner's address; null while loading or when not configured. */
  recipient: string | null;
  /** Why emailing isn't available (not configured, settings failed to load). */
  unavailable: string | null;
  loading: boolean;
  phase: SubmissionPhase;
  onSubmit: (signature: string) => void;
  /** Same confirmation again after a definite failure. */
  onRetry: () => void;
  /** Look up whether an uncertain send went out. */
  onCheckStatus: () => void;
  /** Explicitly send again after an uncertain delivery (the mailer won't duplicate one it already sent). */
  onResend: () => void;
}

/**
 * Before a report prints, the person printing reads its notes and signs. The signature
 * (a PNG data URL) goes onto the printed report's sign-off line; it isn't stored anywhere.
 * With `submission`, the same signing step emails the signed report to the owner instead:
 * it shows what will be sent and to whom, and only Submit report sends.
 */
export function PrintSignDialog({
  open,
  onOpenChange,
  title,
  notes,
  signerName,
  savedSignature,
  onConfirm,
  onSaveSignature,
  submission,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** e.g. "Sales Report" */
  title: string;
  notes: string[];
  signerName: string;
  savedSignature?: string | null;
  onConfirm: (signature: string) => void;
  onSaveSignature?: (signature: string) => void;
  submission?: PrintSignSubmission;
}) {
  const phase = submission?.phase.kind ?? "idle";
  const busy = phase === "submitting" || phase === "checking";
  // Once a send has started, this confirmation's signature is fixed; cancel and reopen to sign again.
  const locked = !!submission && phase !== "idle" && phase !== "error" && phase !== "cooldown";
  const coolingDown = phase === "cooldown";
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  const [signatureSource, setSignatureSource] = useState<"saved" | "draw" | "upload">("draw");
  const [uploadedSignature, setUploadedSignature] = useState<string | null>(null);

  // Size the canvas to its box at the screen's pixel density so strokes stay crisp.
  const setUpCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    // offsetWidth/Height ignore CSS transforms, so the dialog's zoom-in animation can't skew the size.
    canvas.width = Math.round(canvas.offsetWidth * ratio);
    canvas.height = Math.round(canvas.offsetHeight * ratio);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.lineWidth = 2.2 * ratio;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#18181b";
  }, []);

  // A fresh, empty pad every time the dialog opens (after its open animation has laid it out).
  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => {
      setUpCanvas();
      setHasInk(false);
      setSignatureSource(savedSignature ? "saved" : "draw");
      setUploadedSignature(null);
    }, 50);
    return () => window.clearTimeout(id);
  }, [open, setUpCanvas, savedSignature]);

  // Pointer position in the canvas's own pixels, so the ink lands under the pointer at any size.
  const point = (e: PointerEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) * canvas.width) / rect.width,
      y: ((e.clientY - rect.top) * canvas.height) / rect.height,
    };
  };

  const start = (e: PointerEvent<HTMLCanvasElement>) => {
    if (signatureSource !== "draw" || locked) return;
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    // Don't let the drag select text on the page behind.
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    const { x, y } = point(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    // A tap still leaves a dot.
    ctx.lineTo(x + 0.5, y + 0.5);
    ctx.stroke();
    setHasInk(true);
  };

  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || signatureSource !== "draw") return;
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    const { x, y } = point(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const end = () => {
    drawing.current = false;
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
    setSignatureSource("draw");
  };

  const confirm = () => {
    const canvas = canvasRef.current;
    const done = submission ? submission.onSubmit : onConfirm;
    if (signatureSource === "saved" && savedSignature) {
      done(savedSignature);
      return;
    }
    if (signatureSource === "upload" && uploadedSignature) {
      done(uploadedSignature);
      return;
    }
    if (!canvas || !hasInk) return;
    const signature = canvas.toDataURL("image/png");
    onSaveSignature?.(signature);
    done(signature);
  };

  // A saved or uploaded signature counts too, not only fresh ink on the pad.
  const canConfirm =
    signatureSource === "saved" ? !!savedSignature
    : signatureSource === "upload" ? !!uploadedSignature
    : hasInk;
  const canSubmit = canConfirm && !!submission?.recipient && !submission.unavailable && !submission.loading && !locked;

  const useSavedSignature = () => {
    if (!savedSignature) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    setSignatureSource("saved");
    setHasInk(false);
  };

  const handleUpload = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) return;
    if (file.size > 2 * 1024 * 1024) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      onSaveSignature?.(reader.result);
      setUploadedSignature(reader.result);
      setSignatureSource("upload");
      setHasInk(false);
    };
    reader.readAsDataURL(file);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next); }}>
      {/* Explicit width: this project's --spacing-xl token (32px) hijacks Tailwind's max-w-xl. */}
      <DialogContent className="w-[calc(100vw-2rem)] max-w-[36rem] flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 print:hidden">
        <DialogHeader className="shrink-0 px-6 py-4">
          <DialogTitle>{submission ? `Sign and submit the ${title}` : `Sign the ${title}`}</DialogTitle>
          <DialogDescription>
            {submission
              ? "Check what will be sent and to whom, then sign. Nothing is emailed until you click Submit report."
              : "Read the notes that will print with the report, then sign below. Your signature is added to this printout only."}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 space-y-4 overflow-y-auto px-6 py-5">
          {submission && (
            <div className="rounded-xl border border-border bg-card p-4">
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-sm m-0">
                {submission.details.map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{k}</dt>
                    <dd className="m-0 mt-0.5 font-medium text-foreground break-words">{v}</dd>
                  </div>
                ))}
                <div className="min-w-0 sm:col-span-2">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Send to (owner)</dt>
                  <dd className="m-0 mt-0.5 font-medium text-foreground break-all">
                    {submission.loading ? (
                      <span className="text-muted-foreground">Loading…</span>
                    ) : submission.recipient ? (
                      <span aria-readonly="true">{submission.recipient}</span>
                    ) : (
                      <span className="text-muted-foreground">Not configured</span>
                    )}
                  </dd>
                </div>
              </dl>
              {submission.unavailable && (
                <p role="alert" className="mt-3 mb-0 flex gap-2 rounded-lg bg-destructive/10 p-3 text-xs text-destructive">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  {submission.unavailable}
                </p>
              )}
            </div>
          )}

          <div className={`rounded-xl border border-border bg-muted/30 p-4 overflow-y-auto ${submission ? "max-h-36" : "max-h-56"}`}>
            <p className="text-sm font-semibold text-foreground m-0 mb-2">Notes to the report</p>
            <ol className="list-decimal pl-5 space-y-1.5 text-sm text-muted-foreground m-0">
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ol>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground m-0">
                Signature of {signerName || "the person printing"}
              </p>
              <div className="flex items-center gap-1">
                {savedSignature && (
                  <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5" onClick={useSavedSignature} disabled={locked}>
                    <RotateCcw className="h-3.5 w-3.5" />
                    Use saved
                  </Button>
                )}
                <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5" onClick={clear} disabled={locked || (!hasInk && signatureSource !== "saved")}>
                  <Eraser className="h-3.5 w-3.5" />
                  Clear
                </Button>
              </div>
            </div>
            <div className="relative rounded-xl border border-dashed border-border bg-card select-none">
              <canvas
                ref={canvasRef}
                className={`block h-40 w-full rounded-xl ${signatureSource === "draw" && !locked ? "touch-none cursor-crosshair" : "pointer-events-none cursor-default"}`}
                onPointerDown={start}
                onPointerMove={move}
                onPointerUp={end}
                onPointerCancel={end}
                onPointerLeave={end}
                aria-label="Signature pad"
              />
              {signatureSource === "saved" && savedSignature ? (
                <img src={savedSignature} alt="Saved signature preview" className="pointer-events-none absolute inset-6 h-[calc(100%-3rem)] w-[calc(100%-3rem)] object-contain" />
              ) : signatureSource === "upload" && uploadedSignature ? (
                <img src={uploadedSignature} alt="Uploaded signature preview" className="pointer-events-none absolute inset-6 h-[calc(100%-3rem)] w-[calc(100%-3rem)] object-contain" />
              ) : !hasInk && (
                <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
                  Sign here with your mouse, finger or pen
                </span>
              )}
              <div className="pointer-events-none absolute left-6 right-6 bottom-8 border-b border-foreground/30" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className={`inline-flex items-center gap-2 text-xs font-semibold text-primary ${locked ? "pointer-events-none opacity-50" : "cursor-pointer"}`}>
                <ImageUp className="h-4 w-4" />
                Upload signature photo
                <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={locked} onChange={(event) => handleUpload(event.target.files?.[0])} />
              </label>
              <span className="text-xs text-muted-foreground">PNG, JPG, or WEBP up to 2 MB</span>
            </div>
          </div>
        </div>

        {submission && <SubmissionStatus phase={submission.phase} />}

        {submission ? (
          <DialogFooter className="shrink-0 gap-2 px-6 py-3">
            <p className="mr-auto text-left text-xs text-muted-foreground">
              {phase === "sent"
                ? "The signed PDF was emailed to the owner."
                : "By clicking Submit report, you certify that you have reviewed and approved this report and that it is emailed to the owner."}
            </p>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              {phase === "sent" ? "Close" : "Cancel"}
            </Button>
            {phase === "sent" ? null : phase === "failed" ? (
              <Button type="button" className="gap-2" onClick={submission.onRetry}>
                <Send className="h-4 w-4" />
                Try again
              </Button>
            ) : phase === "uncertain" ? (
              <>
                <Button type="button" variant="outline" className="gap-2" onClick={submission.onResend}>
                  Send again
                </Button>
                <Button type="button" className="gap-2" onClick={submission.onCheckStatus}>
                  <RotateCcw className="h-4 w-4" />
                  Check status
                </Button>
              </>
            ) : (
              <Button type="button" className="gap-2" onClick={confirm} disabled={!canSubmit || busy || coolingDown}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {phase === "checking" ? "Checking…" : busy ? "Submitting…" : "Submit report"}
              </Button>
            )}
          </DialogFooter>
        ) : (
        <DialogFooter className="shrink-0 gap-2 px-6 py-3">
          <p className="mr-auto text-left text-xs text-muted-foreground">
            By clicking Confirm &amp; Print, you certify that you have reviewed and approved this report.
          </p>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" className="gap-2" onClick={confirm} disabled={!canConfirm}>
            <Printer className="h-4 w-4" />
            Confirm &amp; print
          </Button>
        </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Progress and outcome of a submission; "Sent" only after Gmail accepted it. */
function SubmissionStatus({ phase }: { phase: SubmissionPhase }) {
  if (phase.kind === "idle") return null;
  const box = "mx-6 mb-1 flex gap-2.5 rounded-xl p-3 text-sm";
  switch (phase.kind) {
    case "submitting":
    case "checking":
      return (
        <div role="status" className={`${box} bg-muted/50 text-muted-foreground`}>
          <Loader2 className="h-4 w-4 shrink-0 animate-spin mt-0.5" />
          {phase.kind === "submitting"
            ? "Preparing the signed PDF and emailing it to the owner…"
            : "Checking whether the report was sent…"}
        </div>
      );
    case "sent":
      return (
        <div role="status" className={`${box} bg-[color-mix(in_oklch,var(--metric-positive)_12%,transparent)] text-foreground`}>
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" style={{ color: "var(--metric-positive)" }} />
          <span>
            <strong>Sent</strong> to {phase.record.recipient}. Reference {phase.record.reference}.
          </span>
        </div>
      );
    case "failed":
      return (
        <div role="alert" className={`${box} bg-destructive/10 text-destructive`}>
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            <strong>Not sent.</strong> {phase.message} Your signed report is kept; Try again sends the same report.
          </span>
        </div>
      );
    case "uncertain":
      return (
        <div role="alert" className={`${box} bg-amber-500/10 text-foreground`}>
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
          <span>
            <strong>Delivery not confirmed.</strong> {phase.message} The owner may already have it: check the status
            {phase.record ? ` (reference ${phase.record.reference})` : ""} first. Sending again won&apos;t give the owner a second copy of an email that already went out.
          </span>
        </div>
      );
    case "cooldown":
      return (
        <div role="status" className={`${box} bg-amber-500/10 text-foreground`}>
          <Clock className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
          <span>
            <strong>Not sent yet.</strong> {phase.message} Submit is available again when the wait is over.
          </span>
        </div>
      );
    case "error":
      return (
        <div role="alert" className={`${box} bg-destructive/10 text-destructive`}>
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{phase.message}</span>
        </div>
      );
  }
}
