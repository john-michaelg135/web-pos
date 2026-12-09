"use client";

import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSingleFlight } from "@/hooks/use-single-flight";

interface DeleteConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** May return a promise: both buttons stay disabled until it settles, then the dialog closes (api-pos issue #66). */
  onConfirm: () => unknown;
  title: string;
  message: string;
  confirmVariant?: "danger" | "brand";
}

export function DeleteConfirmDialog({ 
  isOpen, 
  onClose, 
  onConfirm, 
  title, 
  message,
  confirmVariant = "danger"
}: DeleteConfirmDialogProps) {
  const confirmation = useSingleFlight();
  if (!isOpen || typeof document === "undefined") return null;

  // Same surfaces and Button variants as the other themed confirmations (e.g. Cancel request).
  return createPortal(
    <div className="fixed inset-0 z-[100000] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className="bg-background text-foreground w-full max-w-[30rem] rounded-2xl shadow-xl border border-border flex flex-col max-h-[90vh] overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-border">
          <h2 className="m-0 text-lg font-bold">{title}</h2>
        </div>

        <div className="px-6 py-5 overflow-y-auto custom-scrollbar flex-1">
          <p className="m-0 text-sm text-muted-foreground">{message}</p>
        </div>

        <div className="flex justify-end gap-2 px-6 py-3 border-t border-border bg-muted/30">
          <Button variant="outline" onClick={onClose} disabled={confirmation.pending}>
            Cancel
          </Button>
          <Button
            variant={confirmVariant === "brand" ? "default" : "destructive"}
            onClick={() => void confirmation.run(async () => { await onConfirm(); onClose(); })}
            disabled={confirmation.pending}
            aria-busy={confirmation.pending}
          >
            {confirmation.pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {confirmation.pending ? "Saving…" : "Confirm"}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
}

