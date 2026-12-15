"use client";

import { describeDays } from "@/lib/manage";
import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { CalendarClock, ChevronDown, RotateCw } from "lucide-react";

import { cn } from "@/lib/utils";
import { apiClient } from "@/components/module-pos/api";
import { Button } from "@/components/ui/button";
import { DailyAutoSubmissionSkeleton } from "@/components/shared/PageSkeleton";

/**
 * The daily 10 PM all-locations Sales Summary the POS submits to the owner by itself (api-pos issue #64),
 * as the General Manager sees it on the Sales Report page: when it runs, the latest runs and their
 * delivery states, and Try again for one that failed. Nothing here sends a new report; the server
 * resends the stored one under its original reference.
 */

const BASE = "/api-pos/analytics/sales-report/scheduled-submissions";

export type ScheduledRunStatus = "Pending" | "Sending" | "Sent" | "Failed" | "Uncertain";

export interface ScheduledRun {
  reportDate: string;
  dateLabel: string;
  cutoffAt: string;
  reference: string;
  status: ScheduledRunStatus;
  attempts: number;
  lastAttemptAt: string | null;
  generatedAt: string | null;
  sentAt: string | null;
  transactions: number | null;
  netSales: number | null;
  errorCode: string | null;
  error: string | null;
}

export interface ScheduledSummaryStatus {
  enabled: boolean;
  message: string | null;
  recipient: string | null;
  cutoffTime: string;
  timeZone: string;
  scope: string;
  /** Null when no day is selected in Manage → Settings → Reports (issue #164). */
  nextRunAt: string | null;
  /** The Manila weekdays it is sent on, Monday first; absent from an older api-pos (every day). */
  days?: string[];
  runs: ScheduledRun[];
}

const STATUS: Record<ScheduledRunStatus, { label: string; tone: string }> = {
  Pending: { label: "Waiting", tone: "bg-muted text-muted-foreground" },
  Sending: { label: "Sending", tone: "bg-primary/10 text-primary" },
  Sent: { label: "Sent", tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" },
  Failed: { label: "Not sent", tone: "bg-destructive/10 text-destructive" },
  Uncertain: { label: "Unconfirmed", tone: "bg-amber-500/10 text-amber-700 dark:text-amber-400" },
};

const manilaTime = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", {
    timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });

const messageOf = (err: unknown, fallback: string) => {
  const data = axios.isAxiosError(err) ? err.response?.data : undefined;
  return data && typeof data === "object" && "message" in data && typeof data.message === "string" ? data.message : fallback;
};

/** A run can be tried again once it is due and nothing is sending it. */
export const canRetry = (run: ScheduledRun) => run.status === "Failed" || run.status === "Uncertain";

function RunRow({ run, busy, onRetry }: { run: ScheduledRun; busy: boolean; onRetry: () => void }) {
  const status = STATUS[run.status] ?? STATUS.Pending;
  const detail =
    run.status === "Sent" && run.sentAt ? `Sent ${manilaTime(run.sentAt)}`
    : run.status === "Pending" ? `Due ${manilaTime(run.cutoffAt)}`
    : run.error ?? (run.lastAttemptAt ? `Last tried ${manilaTime(run.lastAttemptAt)}` : null);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 border-b border-border last:border-b-0">
      <span className="w-36 shrink-0 text-sm font-medium text-foreground">{run.dateLabel}</span>
      <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold", status.tone)}>{status.label}</span>
      <span className="text-xs tabular-nums text-muted-foreground">{run.reference}</span>
      {detail && <span className="min-w-0 flex-1 text-xs text-muted-foreground">{detail}</span>}
      {canRetry(run) && (
        <Button variant="outline" size="sm" className="ml-auto" disabled={busy} onClick={onRetry}>
          <RotateCw className={cn("h-3.5 w-3.5", busy && "animate-spin")} />
          {busy ? "Sending…" : "Try again"}
        </Button>
      )}
    </li>
  );
}

export function DailyAutoSubmission() {
  const [status, setStatus] = useState<ScheduledSummaryStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      apiClient.instance
        .get<ScheduledSummaryStatus>(BASE)
        .then(({ data }) => {
          setStatus(data);
          setError(null);
        })
        .catch((err) => setError(messageOf(err, "The daily auto-submission could not be loaded."))),
    [],
  );

  useEffect(() => {
    let live = true;
    apiClient.instance
      .get<ScheduledSummaryStatus>(BASE)
      .then(({ data }) => live && setStatus(data))
      .catch((err) => live && setError(messageOf(err, "The daily auto-submission could not be loaded.")));
    return () => { live = false; };
  }, []);

  const retry = async (run: ScheduledRun) => {
    setRetrying(run.reportDate);
    setRetryError(null);
    try {
      const { data } = await apiClient.instance.post<ScheduledRun>(`${BASE}/${run.reportDate}/retry`, {}, { timeout: 70_000 });
      setStatus((s) => (s ? { ...s, runs: s.runs.map((r) => (r.reportDate === data.reportDate ? data : r)) } : s));
      if (data.status !== "Sent") setRetryError(data.error ?? "It was not sent. Try again later.");
    } catch (err) {
      setRetryError(messageOf(err, "It could not be sent. Check your connection, then try again."));
      await load();
    } finally {
      setRetrying(null);
    }
  };

  if (error && !status) return null;
  if (!status) return <DailyAutoSubmissionSkeleton />;

  const latest = status.runs[0];
  const attention = status.runs.filter(canRetry).length;
  const summary = !status.enabled
    ? status.message ?? "The daily auto-submission is off."
    : status.message ?? !status.nextRunAt
    ? "No days are selected, so nothing is sent automatically."
    : `Emailed${status.recipient ? ` to ${status.recipient}` : ""} ${status.days && status.days.length < 7 ? `on ${describeDays(status.days)}` : "every day"} at ${status.cutoffTime} (${status.timeZone}), covering midnight up to the cutoff. Next: ${manilaTime(status.nextRunAt)}.`;

  return (
    <section aria-label="Daily auto-submission" className="rounded-2xl border border-border bg-card overflow-hidden print:hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-start gap-3 px-5 py-4 text-left hover:bg-muted/20 transition-colors"
      >
        <CalendarClock className="h-5 w-5 shrink-0 mt-0.5 text-primary" />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">Daily auto-submission · {status.scope} Sales Summary</span>
            {attention > 0 && (
              <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
                {attention === 1 ? "1 needs attention" : `${attention} need attention`}
              </span>
            )}
            {attention === 0 && latest && (
              <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", (STATUS[latest.status] ?? STATUS.Pending).tone)}>
                {latest.dateLabel}: {(STATUS[latest.status] ?? STATUS.Pending).label}
              </span>
            )}
          </span>
          <span className="mt-1 block text-xs text-muted-foreground">{summary}</span>
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 mt-1 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="border-t border-border">
          <p className="m-0 px-5 py-3 text-xs text-muted-foreground bg-muted/20">
            The POS submits this report itself, labelled &ldquo;Automatically submitted by POS&rdquo; and unsigned. You can still sign and submit
            the same date yourself; that is a separate email. Try again resends the same report under the same reference, so the owner never gets two copies.
          </p>
          {retryError && <p role="alert" className="m-0 px-5 py-2 text-xs text-destructive">{retryError}</p>}
          {status.runs.length === 0 ? (
            <p className="m-0 px-5 py-4 text-sm text-muted-foreground">No runs yet. The first is at the next {status.cutoffTime} cutoff.</p>
          ) : (
            <ul className="m-0 list-none p-0">
              {status.runs.map((run) => (
                <RunRow key={run.reportDate} run={run} busy={retrying === run.reportDate} onRetry={() => void retry(run)} />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
