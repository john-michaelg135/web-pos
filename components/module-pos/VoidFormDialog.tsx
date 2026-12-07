"use client";

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { useSingleFlight } from "@/hooks/use-single-flight";
import { Order } from "@/components/module-pos/types";

interface VoidFormDialogProps {
  isOpen: boolean;
  onClose: () => void;
  order: Order | null;
  reason: string;
  setReason: (reason: string) => void;
  /** May return a promise: the buttons stay disabled until it settles (api-pos issue #66). */
  onSubmit: () => unknown;
  primary: string;
  muted: string;
  border: string;
  text: string;
  cardBg: string;
  inputBg: string;
  isMobile?: boolean;
}

export default function VoidFormDialog({
  isOpen,
  onClose,
  order,
  reason,
  setReason,
  onSubmit,
  primary,
  muted,
  border,
  text,
  cardBg,
  inputBg,
  isMobile,
}: VoidFormDialogProps) {
  const predefinedReasons = [
    "Input error (wrong quantity/amount)",
    "Customer changed their mind",
    "Duplicate order",
    "Other"
  ];
  
  const [selectedOption, setSelectedOption] = useState<string>("");
  const [mounted, setMounted] = useState(false);
  // One request per click: disabled from the first click until the request settles.
  const submission = useSingleFlight();
  const close = () => { if (!submission.pending) onClose(); };

  useEffect(() => {
    setMounted(true);
  }, []);

  // Pick the radio that matches the saved reason only when the dialog opens. Doing this on every
  // reason change undid a click on "Other" (which clears the reason so it can be typed), so
  // "Other" needed two clicks before its text box appeared.
  // Starts closed, so a dialog that mounts already open still picks up the saved reason.
  const [wasOpen, setWasOpen] = useState(false);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setSelectedOption(
        predefinedReasons.includes(reason) ? reason : reason.trim() !== "" ? "Other" : ""
      );
    }
  }

  if (!isOpen || !order || !mounted) return null;

  const labelStyle: React.CSSProperties = {
    display: "block",
    fontSize: 10,
    fontWeight: 700,
    color: muted,
    marginBottom: 8,
    textTransform: "uppercase",
    letterSpacing: "0.1em",
  };

  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "11px 14px",
    fontSize: 14,
    borderRadius: 12,
    border: `1px solid ${border}`,
    background: inputBg,
    color: text,
    outline: "none",
    boxSizing: "border-box",
    fontFamily: "inherit",
  };

  const dialogContent = (
    <div className="fixed inset-0 z-[100010] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="bg-white dark:bg-gray-900 w-full max-w-4xl mx-4 rounded-t-[1.5rem] sm:rounded-[1rem] shadow-xl border border-gray-200 dark:border-gray-700 flex flex-col max-h-[90vh] overflow-y-auto">
        
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 sm:px-6 sm:py-4 border-b border-gray-200 dark:border-gray-700 sticky top-0 bg-white dark:bg-gray-900 z-10 rounded-t-3xl sm:rounded-t-2xl">
          <h2 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
            Request Void
          </h2>
        </div>

        {/* Body */}
        <div className="px-5 py-4 sm:px-6 sm:py-5 overflow-y-auto custom-scrollbar flex-1 flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">
                Order ID
              </label>
              <div className="w-full px-3.5 py-2.5 rounded-xl border text-sm bg-gray-100 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 select-none">
                {order.orderNumber || order.id}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">
                Customer
              </label>
              <div className="w-full px-3.5 py-2.5 rounded-xl border text-sm bg-gray-100 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 select-none">
                {order.customer}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">
                Amount to Void
              </label>
              <div className="w-full px-3.5 py-2.5 rounded-xl border text-sm font-bold text-red-500 bg-red-50/50 dark:bg-red-950/20 border-red-200 dark:border-red-900 select-none">
                ₱{order.total.toLocaleString()}
              </div>
            </div>

            <div className="sm:col-span-2 mt-2">
              <label className="block text-sm font-bold text-slate-800 dark:text-slate-200 mb-3">
                Reason for Void <span className="text-red-500">*</span>
              </label>
              
              <div className="flex flex-col gap-3">
                {predefinedReasons.map((option) => (
                  <label 
                    key={option} 
                    className={`flex items-center gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                      selectedOption === option 
                        ? 'border-slate-300 bg-slate-50 dark:border-slate-600 dark:bg-slate-800' 
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <input 
                      type="radio" 
                      name="Void-reason" 
                      value={option}
                      checked={selectedOption === option}
                      onChange={(e) => {
                        setSelectedOption(e.target.value);
                        if (e.target.value !== "Other") {
                          setReason(e.target.value);
                        } else {
                          setReason("");
                        }
                      }}
                      className="w-4 h-4 accent-primary cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                    />
                    <span className="text-sm font-medium text-slate-700 dark:text-slate-300">{option}</span>
                  </label>
                ))}
              </div>

              {selectedOption === "Other" && (
                <textarea
                  placeholder="Please specify the reason for this Void request..."
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  rows={4}
                  className="w-full mt-4 px-3.5 py-2.5 rounded-xl border text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20 resize-none border-gray-200 dark:border-gray-700"
                />
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex justify-start sm:justify-end gap-3 px-5 py-4 border-t border-gray-200 dark:border-gray-700 sticky bottom-0 bg-white dark:bg-gray-900 sm:rounded-b-2xl">
          <button
            onClick={close}
            disabled={submission.pending}
            className="flex-1 sm:flex-none px-6 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 text-sm font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={() => void submission.run(async () => { await onSubmit(); })}
            aria-busy={submission.pending}
            disabled={submission.pending || !reason.trim() || !selectedOption}
            className={`flex-1 sm:flex-none px-6 py-2.5 rounded-xl text-sm font-semibold text-white transition-colors shadow-sm ${
              !submission.pending && reason.trim() && selectedOption
                ? "bg-red-500 hover:bg-red-600 cursor-pointer"
                : "bg-gray-300 dark:bg-gray-700 text-gray-400 dark:text-gray-500 cursor-not-allowed"
            }`}
          >
            {submission.pending ? "Submitting…" : "Submit Void Request"}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(dialogContent, document.body);
}
