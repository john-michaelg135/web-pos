"use client";

import { createPortal } from "react-dom";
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

  const confirmBtnBg = confirmVariant === "brand"
    ? "bg-primary hover:bg-primary/90 shadow-lg shadow-primary/30"
    : "bg-red-500 hover:bg-red-600 shadow-lg shadow-red-500/30";

  // Rendered into <body> so the overlay covers the whole screen (sidebar and header too);
  // inside the page, an animated ancestor would confine "fixed" to the content area.
  return createPortal(
    <div className="fixed inset-0 z-[100000] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="bg-white dark:bg-gray-900 w-full max-w-4xl mx-4 rounded-t-[1.5rem] sm:rounded-[1rem] shadow-xl border border-gray-200 dark:border-gray-700 flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 sm:px-6 sm:py-4 border-b border-gray-200 dark:border-gray-700 sticky top-0 bg-white dark:bg-gray-900 z-10 rounded-t-3xl sm:rounded-t-2xl">
          <h2 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white">
            {title}
          </h2>
        </div>

        {/* Body */}
        <div className="px-5 py-4 sm:px-6 sm:py-5 overflow-y-auto custom-scrollbar flex-1">
          <p className="text-sm text-gray-600 dark:text-gray-400">{message}</p>
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-3 px-5 py-3 sm:px-6 sm:py-4 border-t border-gray-200 dark:border-gray-700 sticky bottom-0 bg-gray-50 dark:bg-gray-900/50 sm:rounded-b-2xl">
          <button
            onClick={onClose}
            disabled={confirmation.pending}
            className="px-4 py-2 rounded-xl font-bold text-gray-600 disabled:opacity-50 bg-gray-100 hover:bg-gray-200 dark:text-gray-300 dark:bg-gray-800 dark:hover:bg-gray-700 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={() => void confirmation.run(async () => { await onConfirm(); onClose(); })}
            disabled={confirmation.pending}
            aria-busy={confirmation.pending}
            className={`px-4 py-2 rounded-xl font-bold text-white transition-colors disabled:opacity-60 disabled:cursor-wait ${confirmBtnBg}`}
          >
            {confirmation.pending ? "Saving…" : "Confirm"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

