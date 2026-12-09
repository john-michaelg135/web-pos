"use client";

import type { ReactNode } from "react";
import { toast as sonner } from "sonner";

/**
 * The app's pop-up notifications: plain Sonner toasts, shown by the shared <Toaster /> with
 * rich colours in the bottom-right corner, like CREOMS and HRMS (issue #143). Same call shape
 * as sonner's `toast`, so `toast.success("Saved.")` works; pass an object for a richer pop-up,
 * which becomes Sonner's title plus a short description:
 *
 *   toast.success({
 *     title: "Refund approved",
 *     meta: "ORD-20261111-0004 · −₱199.00",
 *     details: [{ item: { name: "Ube Halaya Smooth", packaging: "Pouch", size: "250g" }, value: "+1 restocked" }],
 *   });
 */

type Tone = "success" | "error" | "warning";

export type ToastDetail = {
  /** Plain label. Ignored when `item` is given. */
  label?: ReactNode;
  /** A product line: shown as "name · packaging size". */
  item?: { name: string; packaging?: string; size?: string };
  value: ReactNode;
  tone?: "positive" | "negative" | "neutral";
};

export type ToastContent = {
  /** First line, e.g. "ORD-20261111-0008 completed". */
  title: ReactNode;
  /** Line under the title, e.g. "Total ₱199.00". */
  meta?: ReactNode;
  /** Optional rows (items restocked, amounts...). */
  details?: ToastDetail[];
  /** Optional sentence under the rows. */
  note?: ReactNode;
};

export type ToastMessage = string | ToastContent;

export type ToastOptions = {
  /** Milliseconds before it closes. Defaults: success uses Sonner's 4s, errors and warnings 6s. */
  duration?: number;
  id?: string | number;
};

/** Failures and warnings stay up a little longer than Sonner's 4s so they can be read. */
const DEFAULT_DURATION: Partial<Record<Tone, number>> = { error: 6000, warning: 6000 };

/** Rows beyond this are summarised; the order's own details hold the full list. */
const MAX_DETAIL_ROWS = 4;

function detailLabel(detail: ToastDetail): ReactNode {
  if (!detail.item) return detail.label;
  const variant = [detail.item.packaging, detail.item.size].filter(Boolean).join(" ");
  return variant ? `${detail.item.name} · ${variant}` : detail.item.name;
}

function Description({ meta, details, note }: Omit<ToastContent, "title">) {
  const rows = details ?? [];
  const shown = rows.slice(0, MAX_DETAIL_ROWS);
  const hidden = rows.length - shown.length;

  return (
    <span className="flex min-w-0 flex-col gap-1 break-words">
      {meta && <span className="font-medium tabular-nums">{meta}</span>}
      {shown.length > 0 && (
        <span className="flex flex-col gap-0.5">
          {shown.map((detail, idx) => (
            <span key={idx} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0">{detailLabel(detail)}</span>
              <span className="shrink-0 font-semibold tabular-nums">{detail.value}</span>
            </span>
          ))}
          {hidden > 0 && (
            <span>
              and {hidden} more {hidden === 1 ? "item" : "items"}, listed in the order&apos;s details
            </span>
          )}
        </span>
      )}
      {note && <span>{note}</span>}
    </span>
  );
}

function show(tone: Tone, message: ToastMessage, options?: ToastOptions) {
  const content: ToastContent = typeof message === "string" ? { title: message } : message;
  const { title, ...rest } = content;
  const hasDescription = Boolean(rest.meta || rest.note || rest.details?.length);
  const duration = options?.duration ?? DEFAULT_DURATION[tone];

  return sonner[tone](title, {
    ...(hasDescription ? { description: <Description {...rest} /> } : {}),
    // Pass these only when set, so Sonner's own defaults (and a fresh id) apply otherwise.
    ...(duration !== undefined ? { duration } : {}),
    ...(options?.id !== undefined ? { id: options.id } : {}),
  });
}

export const toast = {
  success: (message: ToastMessage, options?: ToastOptions) => show("success", message, options),
  error: (message: ToastMessage, options?: ToastOptions) => show("error", message, options),
  warning: (message: ToastMessage, options?: ToastOptions) => show("warning", message, options),
  dismiss: (id?: string | number) => sonner.dismiss(id),
};
