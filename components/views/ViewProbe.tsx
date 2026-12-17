"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  AlertTriangle, ArrowRight, Check, ChevronLeft, ChevronRight, LayoutGrid, Package, PackageX, Percent, RefreshCw, RotateCcw, Sparkles,
  ThumbsDown, ThumbsUp, TrendingDown, Undo2, Wallet, X, type LucideIcon,
} from "lucide-react";
import { CustomSelect } from "@/components/module-pos/CustomSelect";
import { ProbeCopilot } from "@/components/module-pos/ProbeCopilot";
import { PageHeader } from "@/components/shared/PageHeader";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/context/AuthContext";
import { MODULES, PROBE_PATH } from "@/lib/portal/modules";
import { isGeneralManager, isSuperUser, mayOpenProbe } from "@/lib/portal/roles";
import {
  ALERT_FILTERS, ALERT_STATUS_STYLE, CONFIDENCE_LABELS, CONFIDENCE_SHORT, briefFallback, PRIORITY_LABELS, PROBE_TABS, RISK_STYLE, STATUS_STYLE, TAB_LABELS, alertTime,
  anomalyQuery, cardsForTab, linkedAlertId, confusionCounts, modelStillReplaying, percentText, reportDate, trainingWindow, type ProbeModelReport, emptyAlertsMessage, evidenceLines, latestRequest, minOrdersOf, notEnoughMessage, recordDate, scanNote, scopeQuery, statValue, statusActions,
  statusBody, statusTone, updatedLabel, type AnomalyFilter, type AnomalyRisk, type AnomalyStatus, type ProbeAnomalyAlert, type ProbeAnomalyDetail,
  type ProbeAnomalyPage, type ProbeConfidence, type ProbeEvidenceRecord, type ProbeInsight, type ProbeInsights, type ProbeScopeInfo, type ProbeStats, type ProbeTab,
} from "@/lib/probe";
import { isAbort, sharedRead } from "@/lib/shared-read";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

const PERIOD_OPTIONS = [{ value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }];
const PANEL = "flex h-[640px] min-w-0 flex-col rounded-2xl border border-border bg-card p-5";

const json = async <T,>(response: Response): Promise<T> => {
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? "Couldn't load Probe. Reload the page to try again.");
  }
  return (await response.json()) as T;
};

/** A Probe read. Identical reads still waiting share one request (issue api-pos#78); `who` keeps people apart. */
const read = <T,>(url: string, who: string, signal?: AbortSignal) =>
  sharedRead(url, (s) => fetch(url, { cache: "no-store", credentials: "same-origin", signal: s }).then((r) => json<T>(r)), { scope: who, signal });

const detailUrl = (alertId: string, locationId: number | null) =>
  `/api-pos/probe/anomaly-alerts/${encodeURIComponent(alertId)}${locationId === null ? "" : `?locationId=${locationId}`}`;

const post = (url: string, header: string, body: unknown) =>
  fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", [header]: "1" },
    body: JSON.stringify(body),
  });

function productBadges(text: string) {
  // Stored runs can contain a raw variation or the API's "Product (250g pouch)" label.
  const variation = /[\w.-]+\|([^|()\n]+?)\|(\d+(?:\.\d+)?\s*[a-z]+)\b|\((\d+(?:\.\d+)?[a-z]+) ([a-z][a-z -]*)\)/gi;
  const parts: ReactNode[] = [];
  let start = 0;
  for (const match of text.matchAll(variation)) {
    const packaging = (match[1] ?? match[4]).trim();
    const size = match[2] ?? match[3];
    parts.push(text.slice(start, match.index), (
      <span key={match.index} className="inline-flex items-center gap-1.5 align-middle">
        {[packaging, size].map((label, index) => (
          <span key={index} className="rounded-md border border-[#e2e6ed] bg-[#eef1f6] px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-[#4a5568]">{label}</span>
        ))}
      </span>
    ));
    start = match.index + match[0].length;
  }
  return parts.length ? [...parts, text.slice(start)] : text;
}

function AiMark({ className }: { className?: string }) {
  return <Sparkles aria-hidden className={cn("h-3.5 w-3.5 shrink-0 text-[#5b2a86]", className)} />;
}

function ConfidenceBadge({ confidence }: { confidence: ProbeConfidence }) {
  return (
    <span className="inline-flex items-center rounded-full bg-[#f5f0fa] px-2 py-0.5 text-[11px] font-medium text-[#5b2a86]">
      {CONFIDENCE_LABELS[confidence]}
    </span>
  );
}

const PRIORITY_STYLE = {
  high: "bg-[#fde8e1] text-[#b4441f] dark:bg-orange-500/15 dark:text-orange-300",
  watch: "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  info: "bg-muted text-muted-foreground",
} as const;

const STAT_ORDER: [keyof ProbeStats, string][] = [
  // Sales, orders and refunds have their own reports; Probe keeps the two cards about stock.
  ["losses", "Stock losses"], ["stockWatch", "Stock watch"],
];
const TONE = { up: "text-green-700", down: "text-red-700", warn: "text-amber-700" } as const;

function StatRow({ stats }: { stats: ProbeStats | null }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {STAT_ORDER.map(([key, label]) => {
        const stat = stats?.[key] ?? { value: null, note: "No data yet", tone: null };
        return (
          <div key={key} className="rounded-2xl border border-border bg-card px-4 py-3">
            <p className="m-0 text-xs text-muted-foreground">{label}</p>
            <p className="m-0 mt-1 text-xl font-semibold text-foreground">{statValue(key, stat)}</p>
            <p className={cn("m-0 mt-0.5 text-xs text-muted-foreground", stat.tone && TONE[stat.tone])}>{stat.note}</p>
          </div>
        );
      })}
    </div>
  );
}

/** One line of text while it loads: a bar inside a box one line-height tall, so it takes the text's exact height. */
function SkeletonLine({ text, bar }: { text: string; bar: string }) {
  return (
    <div className={cn("flex h-[1lh] items-center", text)}>
      <Skeleton className={cn("rounded-md", bar)} />
    </div>
  );
}

/** The top of the page while it loads, shaped like the "Updated" line, the brief and the stat cards.
 *  The brief's body is one line, or two for an AI summary (at most 420 characters); a reload keeps the last answer's shape. */
function TopSkeleton({ summaryLines }: { summaryLines: 1 | 2 }) {
  return (
    <>
      {/* The "Updated … · refreshes each morning at 6:00 am · branch" line, pulled up 8px like the real one. */}
      <SkeletonLine text="-mt-2 text-xs" bar="h-3 w-[22rem] max-w-full" />
      <div className="rounded-2xl border border-[#e6e1ee] bg-[#faf8fc] px-5 py-4 dark:border-border dark:bg-card">
        <SkeletonLine text="text-[15px]" bar="h-4 w-56" />
        <div className="mt-2">
          {summaryLines === 2 ? (
            <>
              <SkeletonLine text="text-[13px]" bar="h-3 w-full" />
              <SkeletonLine text="text-[13px]" bar="h-3 w-4/5" />
            </>
          ) : (
            <SkeletonLine text="text-[13px]" bar="h-3 w-[28rem] max-w-full" />
          )}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {STAT_ORDER.map(([key]) => (
          <div key={key} className="rounded-2xl border border-border bg-card px-4 py-3">
            <SkeletonLine text="text-xs" bar="h-3 w-24" />
            <SkeletonLine text="mt-1 text-xl" bar="h-5 w-16" />
            <SkeletonLine text="mt-0.5 text-xs" bar="h-3 w-32" />
          </div>
        ))}
      </div>
    </>
  );
}

function Brief({ data, waiting, cardCount }: { data: ProbeInsights | null; waiting: boolean; cardCount: number }) {
  const run = data?.run;
  let body: ReactNode;
  if (waiting) body = "Waiting for the first morning run. Probe works out its insights each morning at 6:00 am.";
  else if (run && !run.enoughData) body = `Not enough completed sales yet: ${run.orders} in the period. Insights start at ${minOrdersOf(data)}.`;
  else if (run?.summary) body = productBadges(run.summary);
  // Enough sales but no AI summary (the model was off or didn't answer): still say what the period held.
  else if (run) body = briefFallback(cardCount);
  else return null;

  return (
    <section aria-label="This week in brief" className="rounded-2xl border border-[#e6e1ee] bg-[#faf8fc] px-5 py-4 dark:border-border dark:bg-card">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="m-0 flex items-center gap-1.5 text-[15px] font-semibold text-foreground"><AiMark />
          {data?.days === 30 ? "The last 30 days in brief" : "This week in brief"}
        </h2>
        {run?.summary && run.summaryConfidence && <ConfidenceBadge confidence={run.summaryConfidence} />}
      </div>
      <p className="m-0 mt-2 text-[13px] text-foreground">{body}</p>
    </section>
  );
}

const CATEGORY_ICON: Record<ProbeInsight["category"], LucideIcon> = {
  stock: Package, sales: TrendingDown, refunds: Undo2, payments: Wallet, losses: PackageX, discounts: Percent,
};

function CategoryTile({ category, className }: { category: ProbeInsight["category"]; className?: string }) {
  const Icon = CATEGORY_ICON[category];
  return (
    <span aria-hidden className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#f1ecf8] text-[#5b2a86] dark:bg-violet-500/15 dark:text-violet-300", className)}>
      <Icon className="h-[18px] w-[18px]" />
    </span>
  );
}

function PriorityPill({ priority }: { priority: ProbeInsight["priority"] }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-semibold", PRIORITY_STYLE[priority])}>
      {PRIORITY_LABELS[priority]}
    </span>
  );
}

function ConfidencePill({ confidence }: { confidence: ProbeInsight["confidence"] }) {
  return (
    <span className="inline-flex shrink-0 items-center rounded-full border border-[#e3d9f0] bg-white px-2.5 py-0.5 text-xs font-medium text-[#5b2a86] dark:border-violet-500/30 dark:bg-transparent dark:text-violet-300">
      {CONFIDENCE_SHORT[confidence]}
    </span>
  );
}

/** "Why and what to do": the AI's note when there is one, else the rule's own next step, said plainly which it is. */
function WhyBox({ insight, className }: { insight: ProbeInsight; className?: string }) {
  return (
    <div className={cn("rounded-xl border border-[#ece4f6] bg-[#faf7fd] p-4 dark:border-violet-500/20 dark:bg-violet-500/5", className)}>
      <div className="flex items-center gap-2">
        <AiMark className="h-4 w-4" />
        <p className="m-0 flex-1 text-[13px] font-semibold text-[#5b2a86] dark:text-violet-300">Why and what to do</p>
        <ConfidencePill confidence={insight.confidence} />
      </div>
      <p className="m-0 mt-2 text-[13px] leading-relaxed text-foreground">{productBadges(insight.ai ?? insight.nextStep)}</p>
      {insight.ai && (
        <p className="m-0 mt-2 text-xs text-muted-foreground">AI suggestion from the figures above. Nothing has been changed.</p>
      )}
    </div>
  );
}

const PRIMARY_BUTTON =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#5b2a86] px-3 py-1.5 text-[13px] leading-5 font-semibold text-white transition-colors hover:bg-[#4a2270]";
const OUTLINE_BUTTON =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-background px-3 py-1.5 text-[13px] leading-5 font-medium text-foreground transition-colors hover:bg-muted";

function InsightCard({ insight, onDismiss, onEvidence }: {
  insight: ProbeInsight;
  onDismiss: () => void;
  onEvidence: () => void;
}) {
  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-border bg-background p-4">
      <div className="flex items-start gap-3">
        <CategoryTile category={insight.category} />
        <h3 className="m-0 min-w-0 flex-1 self-center text-[14px] font-semibold leading-snug text-foreground">{productBadges(insight.headline)}</h3>
        <PriorityPill priority={insight.priority} />
      </div>
      <p className="m-0 text-[13px] text-muted-foreground"><span className="font-medium text-foreground">Based on:</span> {productBadges(insight.basedOn)}</p>
      <WhyBox insight={insight} />
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="button" onClick={onEvidence} className={OUTLINE_BUTTON}>See evidence</button>
        <Link href={insight.action.href} prefetch={false} className={PRIMARY_BUTTON}>
          {insight.action.label}<ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
        <button type="button" onClick={onDismiss} className="ml-auto rounded-md px-2 py-1 text-[13px] font-medium text-muted-foreground hover:text-foreground">
          Dismiss
        </button>
      </div>
    </article>
  );
}

function InsightsPanel({ data, waiting, loading, cards, tab, onTab, onDismiss, onEvidence }: {
  data: ProbeInsights | null;
  waiting: boolean;
  loading: boolean;
  cards: ProbeInsight[];
  tab: ProbeTab;
  onTab: (tab: ProbeTab) => void;
  onDismiss: (insight: ProbeInsight) => void;
  onEvidence: (insight: ProbeInsight) => void;
}) {
  const run = data?.run;
  const shown = cardsForTab(cards, tab);
  const notEnough = waiting || (run && !run.enoughData);

  return (
    <section aria-label="Insights to look at" className={PANEL}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-[15px] font-semibold text-foreground">Insights to look at</h2>
        {notEnough && <span className="text-xs text-muted-foreground">{waiting ? "Waiting for the morning run" : "Waiting for more orders"}</span>}
      </div>
      {!notEnough && (
        <div role="tablist" className="mt-3 flex flex-wrap gap-1">
          {PROBE_TABS.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={t === tab} onClick={() => onTab(t)}
              className={cn("rounded-full px-3 py-1 text-xs font-medium", t === tab ? "bg-[#5b2a86] text-white" : "bg-muted text-muted-foreground hover:text-foreground")}>
              {TAB_LABELS[t]}
            </button>
          ))}
        </div>
      )}
      <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
        {loading ? (
          [0, 1, 2].map((i) => <Skeleton key={i} className="h-40 w-full rounded-xl" />)
        ) : notEnough ? (
          // Not max-w-sm: globals.css defines --spacing-sm (8px), and Tailwind v4 makes max-w-sm 8px wide.
          <div className="mx-auto my-auto flex w-full max-w-[24rem] flex-col items-center gap-2 px-2 text-center">
            <Sparkles className="h-7 w-7 text-muted-foreground" aria-hidden />
            <p className="m-0 font-semibold text-foreground">No insights yet</p>
            <p className="m-0 text-[13px] text-muted-foreground">
              {waiting
                ? "Probe works out its insights each morning at 6:00 am. Until then, Sales Reports shows the numbers so far."
                : notEnoughMessage(minOrdersOf(data))}
            </p>
            <Link href="/manager/reports" prefetch={false}
              className="mt-1 inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-[#5b2a86] px-3 py-1.5 text-[13px] leading-5 font-semibold text-white hover:bg-[#4a2270]">
              <LayoutGrid className="h-4 w-4 shrink-0" />Open Sales Reports
            </Link>
          </div>
        ) : shown.length === 0 ? (
          <p className="my-auto w-full text-center text-[13px] text-muted-foreground">{tab === "all" ? "Nothing to look at right now." : `No ${TAB_LABELS[tab].toLowerCase()} insights right now.`}</p>
        ) : (
          shown.map((insight) => (
            <InsightCard key={insight.key} insight={insight} onDismiss={() => onDismiss(insight)} onEvidence={() => onEvidence(insight)} />
          ))
        )}
      </div>
    </section>
  );
}

function RiskPill({ risk }: { risk: AnomalyRisk }) {
  return <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", RISK_STYLE[risk])}>{risk} risk</span>;
}

function AlertStatusPill({ status }: { status: AnomalyStatus }) {
  return <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", ALERT_STATUS_STYLE[status])}>{status}</span>;
}

/** The review buttons for one alert. Disabled while its change is being saved. */
function AlertActions({ alert, saving, onStatus, size = "sm" }: {
  alert: ProbeAnomalyAlert;
  saving: boolean;
  onStatus: (alert: ProbeAnomalyAlert, status: AnomalyStatus) => void;
  size?: "sm" | "md";
}) {
  return (
    <>
      {statusActions(alert.status).map((action) => (
        <button key={action.status} type="button" disabled={saving} onClick={() => onStatus(alert, action.status)}
          className={cn(size === "md" ? OUTLINE_BUTTON : "inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs font-medium text-foreground hover:bg-muted",
            "disabled:cursor-wait disabled:opacity-50")}>
          {action.status === "Reviewed" ? <Check className="h-3.5 w-3.5" aria-hidden /> : action.status === "Dismissed" ? <X className="h-3.5 w-3.5" aria-hidden /> : <RotateCcw className="h-3.5 w-3.5" aria-hidden />}
          {action.label}
        </button>
      ))}
    </>
  );
}

/**
 * Anomaly alerts (issue #49): what api-pos's scheduled scans stored for the branch, newest first. The panel reads them
 * and sets a review status everyone who sees the branch shares; it never starts a scan.
 */
function AnomalyPanel({ data, loading, error, filter, onFilter, onPage, onOpen, onStatus, saving, showBranch, onRetry }: {
  data: ProbeAnomalyPage | null;
  loading: boolean;
  error: string | null;
  filter: AnomalyFilter;
  onFilter: (filter: AnomalyFilter) => void;
  onPage: (page: number) => void;
  onOpen: (alert: ProbeAnomalyAlert) => void;
  onStatus: (alert: ProbeAnomalyAlert, status: AnomalyStatus) => void;
  saving: ReadonlySet<string>;
  showBranch: boolean;
  onRetry: () => void;
}) {
  const note = !loading && !error ? scanNote(data?.scan) : null;
  const alerts = data?.alerts ?? [];

  return (
    <section aria-label="Anomaly alerts" className={PANEL}>
      <h2 className="m-0 text-[15px] font-semibold text-foreground">Anomaly alerts</h2>
      <div role="group" aria-label="Alert status" className="mt-3 flex flex-wrap gap-1">
        {ALERT_FILTERS.map((f) => {
          const counted = f.value !== "All";
          const count = f.value === "All" ? undefined : data?.statusCounts[f.value];
          return (
            <button key={f.value} type="button" aria-pressed={filter === f.value} onClick={() => onFilter(f.value)}
              className={cn("grid rounded-full px-3 py-1 text-xs font-medium tabular-nums transition-colors",
                filter === f.value ? "bg-[#5b2a86] text-white" : "bg-muted text-muted-foreground hover:text-foreground")}>
              {/* Sized for a three-digit count, so the pill doesn't grow when the counts load. */}
              {counted && <span aria-hidden className="invisible col-start-1 row-start-1">{f.label} (999)</span>}
              <span className="col-start-1 row-start-1">{f.label}{count !== undefined && !loading ? ` (${count})` : ""}</span>
            </button>
          );
        })}
      </div>
      {note && <p className="m-0 mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">{note}</p>}
      <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
        {loading ? (
          <div role="status" aria-label="Loading anomaly alerts" className="flex flex-col gap-3">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-32 w-full rounded-xl" />)}
          </div>
        ) : error ? (
          <div role="alert" className="my-auto flex flex-col items-center gap-2 text-center text-[13px] text-muted-foreground">
            <p className="m-0">{error}</p>
            <button type="button" onClick={onRetry} className="font-semibold text-primary">Try again</button>
          </div>
        ) : alerts.length === 0 ? (
          <p className="my-auto w-full text-center text-[13px] text-muted-foreground">{emptyAlertsMessage(filter)}</p>
        ) : (
          alerts.map((alert) => (
            <article key={alert.alertId} aria-label={`${alert.kindLabel} alert ${alert.alertId}`}
              className={cn("flex flex-col gap-2 rounded-xl border p-4",
                alert.risk === "High" ? "border-red-200 bg-red-50/60 dark:border-red-500/30 dark:bg-red-500/10" : "border-amber-200 bg-amber-50/70 dark:border-amber-500/30 dark:bg-amber-500/10")}>
              <div className="flex flex-wrap items-center gap-1.5">
                <AlertTriangle className={cn("h-4 w-4 shrink-0", alert.risk === "High" ? "text-red-700" : "text-amber-700")} aria-hidden />
                <h3 className="m-0 text-[14px] font-semibold text-foreground">{alert.kindLabel}</h3>
                <RiskPill risk={alert.risk} />
                <AlertStatusPill status={alert.status} />
                {alert.aggregate && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">Several records</span>}
              </div>
              <p className="m-0 text-[13px] leading-relaxed text-foreground">{alert.reason}</p>
              <p className="m-0 text-xs text-muted-foreground">
                {[alertTime(alert.occurredAt), showBranch ? alert.branch : null, alert.orderNumber && (alert.aggregate ? `latest ${alert.orderNumber}` : alert.orderNumber)]
                  .filter(Boolean).join(" · ")}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => onOpen(alert)} className="text-[13px] font-medium text-[#5b2a86] hover:underline dark:text-violet-300">
                  See evidence
                </button>
                <span className="ml-auto flex flex-wrap gap-1.5">
                  <AlertActions alert={alert} saving={saving.has(alert.alertId)} onStatus={onStatus} />
                </span>
              </div>
            </article>
          ))
        )}
      </div>
      {!loading && !error && data && data.total > 0 && (
        <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
          <span>{`${(data.page - 1) * data.pageSize + 1}–${(data.page - 1) * data.pageSize + alerts.length} of ${data.total}`}</span>
          <span className="flex items-center gap-1">
            <button type="button" aria-label="Previous page" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)} className="rounded p-1 hover:bg-muted disabled:opacity-40">
              <ChevronLeft className="h-4 w-4" />
            </button>
            Page {data.page} of {Math.max(1, data.totalPages)}
            <button type="button" aria-label="Next page" disabled={data.page >= data.totalPages} onClick={() => onPage(data.page + 1)} className="rounded p-1 hover:bg-muted disabled:opacity-40">
              <ChevronRight className="h-4 w-4" />
            </button>
          </span>
        </div>
      )}
    </section>
  );
}

/** One alert's explanation and evidence, in the same drawer style as an insight's. */
function AlertDrawer({ alert, detail, error, saving, onClose, onStatus, onRetry }: {
  alert: ProbeAnomalyAlert | null;
  detail: ProbeAnomalyDetail | null;
  error: string | null;
  saving: boolean;
  onClose: () => void;
  onStatus: (alert: ProbeAnomalyAlert, status: AnomalyStatus) => void;
  onRetry: () => void;
}) {
  const shown = detail?.alert ?? alert;
  return (
    <DialogPrimitive.Root open={!!alert} onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className="fixed inset-y-0 right-0 z-[71] flex h-full w-full flex-col bg-background shadow-2xl outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:w-[34rem] sm:border-l sm:border-border"
        >
          {shown && (
            <>
              <header className="flex items-start gap-3 border-b border-border px-6 py-5">
                <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                  <AlertTriangle className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <DialogPrimitive.Title className="m-0 text-base font-semibold leading-snug text-foreground">{shown.kindLabel} alert</DialogPrimitive.Title>
                  <DialogPrimitive.Description asChild>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <RiskPill risk={shown.risk} />
                      <AlertStatusPill status={shown.status} />
                      <span>{alertTime(shown.occurredAt)}{shown.branch ? ` · ${shown.branch}` : ""}</span>
                    </div>
                  </DialogPrimitive.Description>
                </div>
              </header>

              <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
                <p className="m-0 text-[13px] text-foreground">{shown.reason}</p>
                {error ? (
                  <div role="alert" className="text-[13px] text-muted-foreground">
                    {error}{" "}
                    <button type="button" onClick={onRetry} className="font-semibold text-primary">Try again</button>
                  </div>
                ) : !detail ? (
                  <div role="status" aria-label="Loading the alert" className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10 w-full rounded-xl" />)}</div>
                ) : (
                  <>
                    <section>
                      <h3 className="m-0 text-[13px] font-semibold text-foreground">Why Probe flagged it</h3>
                      <ul className="m-0 mt-2 list-disc space-y-1.5 pl-5 text-[13px] leading-relaxed text-foreground">
                        {detail.explanation.map((line) => <li key={line}>{line}</li>)}
                      </ul>
                    </section>
                    {detail.findings.length > 0 && (
                      <section>
                        <h3 className="m-0 text-[13px] font-semibold text-foreground">Checks that fired</h3>
                        <ul className="m-0 mt-2 list-none space-y-2 p-0">
                          {detail.findings.map((f) => (
                            <li key={f.code} className="flex items-start gap-2 text-[13px] text-foreground"><RiskPill risk={f.risk} /><span>{f.text}</span></li>
                          ))}
                        </ul>
                      </section>
                    )}
                    <section>
                      <h3 className="m-0 text-[13px] font-semibold text-foreground">Evidence</h3>
                      <ul className="m-0 mt-2 list-none space-y-1 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
                        {evidenceLines(detail).map((line) => <li key={line}>{line}</li>)}
                      </ul>
                      {shown.aggregate && (
                        <p className="m-0 mt-2 text-xs text-muted-foreground">This alert covers several records; the link opens the latest one.</p>
                      )}
                    </section>
                    {shown.statusChangedByName && shown.statusChangedAt && (
                      <p className="m-0 text-xs text-muted-foreground">{shown.status} by {shown.statusChangedByName}, {alertTime(shown.statusChangedAt)}</p>
                    )}
                    <p className="m-0 text-xs text-muted-foreground">A flag means the record needs a second look; it is not proof of wrongdoing.</p>
                  </>
                )}
              </div>

              <footer className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/30 px-6 py-4">
                <AlertActions alert={shown} saving={saving} onStatus={onStatus} size="md" />
                <span className="ml-auto flex items-center gap-2">
                  <DialogPrimitive.Close className={OUTLINE_BUTTON}>Close</DialogPrimitive.Close>
                  {detail?.link && (
                    <Link href={detail.link.href} prefetch={false} className={PRIMARY_BUTTON}>
                      {detail.link.label}<ArrowRight className="h-4 w-4" aria-hidden />
                    </Link>
                  )}
                </span>
              </footer>
            </>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

const RECORD_ICON: Record<string, LucideIcon> = { order: Package, refund: Undo2, adjustment: PackageX };

/**
 * The evidence drawer. Built on the dialog primitive rather than the shared Sheet so its overlay sits above the
 * sidebar (z-60) and darkens the whole screen, and so it has its own footer instead of the Sheet's Cancel bar.
 */
function EvidenceDrawer({ insight, records, error, answer, onClose, onAnswer }: {
  insight: ProbeInsight | null;
  records: ProbeEvidenceRecord[] | null;
  error: string | null;
  answer: boolean | undefined;
  onClose: () => void;
  onAnswer: (helpful: boolean) => void;
}) {
  return (
    <DialogPrimitive.Root open={!!insight} onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className="fixed inset-y-0 right-0 z-[71] flex h-full w-full flex-col bg-background shadow-2xl outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:w-[34rem] sm:border-l sm:border-border"
        >
          {insight && (
            <>
              <header className="flex items-start gap-3 border-b border-border px-6 py-5">
                <CategoryTile category={insight.category} />
                <div className="min-w-0 flex-1">
                  <DialogPrimitive.Title className="m-0 text-base font-semibold leading-snug text-foreground">{productBadges(insight.headline)}</DialogPrimitive.Title>
                  <DialogPrimitive.Description asChild>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">{TAB_LABELS[insight.category]}</span>
                      <PriorityPill priority={insight.priority} />
                    </div>
                  </DialogPrimitive.Description>
                </div>
              </header>

              <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
                <p className="m-0 text-[13px] text-muted-foreground"><span className="font-medium text-foreground">Based on:</span> {productBadges(insight.basedOn)}</p>

                <WhyBox insight={insight} />

                <section>
                  <h3 className="m-0 text-[13px] font-semibold text-foreground">How Probe worked it out</h3>
                  <ol className="m-0 mt-3 list-none space-y-3 p-0">
                    {insight.steps.map((step, i) => (
                      <li key={step} className="flex gap-3 text-[13px] text-foreground">
                        <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#f1ecf8] text-xs font-semibold text-[#5b2a86] dark:bg-violet-500/15 dark:text-violet-300">{i + 1}</span>
                        <span className="pt-0.5 leading-relaxed">{productBadges(step)}</span>
                      </li>
                    ))}
                  </ol>
                  <p className="m-0 mt-3 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">{insight.confidenceReason}</p>
                </section>

                <section>
                  <h3 className="m-0 flex items-center gap-2 text-[13px] font-semibold text-foreground">
                    The records behind it
                    {records && records.length > 0 && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{records.length}</span>}
                  </h3>
                  <div className="mt-3">
                    {error ? (
                      <p className="m-0 text-[13px] text-muted-foreground">{error}</p>
                    ) : records === null ? (
                      <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14 w-full rounded-xl" />)}</div>
                    ) : records.length === 0 ? (
                      <p className="m-0 text-[13px] text-muted-foreground">No records to show.</p>
                    ) : (
                      <ul className="m-0 list-none divide-y divide-border overflow-hidden rounded-xl border border-border p-0">
                        {records.map((r) => {
                          const Icon = RECORD_ICON[r.type] ?? Package;
                          return (
                            <li key={`${r.type}:${r.id}`}>
                              <Link href={r.href} prefetch={false} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/60">
                                <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#f1ecf8] text-[#5b2a86] dark:bg-violet-500/15 dark:text-violet-300">
                                  <Icon className="h-4 w-4" />
                                </span>
                                <div className="min-w-0 flex-1">
                                  <p className="m-0 truncate text-[13px] font-medium text-foreground">{productBadges(r.label)}</p>
                                  <p className="m-0 truncate text-xs text-muted-foreground">{productBadges([recordDate(r.at), r.detail].filter(Boolean).join(" · "))}</p>
                                </div>
                                <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS_STYLE[statusTone(r.status)])}>{r.status}</span>
                                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </section>
              </div>

              <footer className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/30 px-6 py-4">
                <span className="text-[13px] text-muted-foreground">Was this useful?</span>
                <button type="button" aria-pressed={answer === true} onClick={() => onAnswer(true)}
                  className={cn("inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px]", answer === true ? "border-[#5b2a86] bg-[#f1ecf8] text-[#5b2a86]" : "border-border bg-background text-foreground hover:bg-muted")}>
                  <ThumbsUp className="h-4 w-4" />Yes
                </button>
                <button type="button" aria-pressed={answer === false} onClick={() => onAnswer(false)}
                  className={cn("inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px]", answer === false ? "border-[#5b2a86] bg-[#f1ecf8] text-[#5b2a86]" : "border-border bg-background text-foreground hover:bg-muted")}>
                  <ThumbsDown className="h-4 w-4" />No
                </button>
                <span className="ml-auto flex items-center gap-2">
                  <DialogPrimitive.Close className={OUTLINE_BUTTON}>Close</DialogPrimitive.Close>
                  <Link href={insight.action.href} prefetch={false} className={PRIMARY_BUTTON}>
                    {insight.action.label}<ArrowRight className="h-4 w-4" aria-hidden />
                  </Link>
                </span>
              </footer>
            </>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function ReportFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="m-0 truncate text-[13px] font-medium text-foreground">{value}</dd>
    </div>
  );
}

function MetricTile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-xl border border-border bg-background p-4">
      <p className="m-0 text-xs font-medium text-muted-foreground">{label}</p>
      <p className="m-0 mt-1 text-2xl font-semibold tabular-nums text-foreground">{value}</p>
      <p className="m-0 mt-1 text-xs text-muted-foreground">{note}</p>
    </div>
  );
}

/** Cell colours from ms-pos-probe's Model accuracy page: right answers in brand purple, false alarms red, misses amber. */
const MATRIX_TONE = {
  right: "bg-[#5b2a86]/10 text-[#5b2a86] dark:bg-violet-500/15 dark:text-violet-300",
  falseAlarm: "bg-destructive/10 text-destructive",
  miss: "bg-warning/10 text-amber-700 dark:text-amber-300",
} as const;

function MatrixCell({ value, label, short, tone }: { value: number; label: string; short: string; tone: keyof typeof MATRIX_TONE }) {
  return (
    <div role="cell" className={cn("flex min-w-0 flex-col justify-center rounded-xl px-2.5 py-2.5 sm:px-4 sm:py-3", MATRIX_TONE[tone])}>
      <span className="text-xl font-bold leading-tight tabular-nums sm:text-2xl">{value.toLocaleString("en-PH")}</span>
      <span className="break-words text-[11px] font-medium sm:text-xs">{label} <span className="opacity-80">({short})</span></span>
    </div>
  );
}

/**
 * The trainer's confusion matrix as a 2×2 grid. Rows are the proxy label (the actual class), columns the model's call.
 * Built from divs with table roles: the app-wide table styles would otherwise force uppercase grey headers.
 */
function ConfusionMatrix({ counts }: { counts: NonNullable<ReturnType<typeof confusionCounts>> }) {
  const head = "flex min-w-0 flex-col justify-end break-words px-1 pb-1 text-xs font-semibold text-foreground";
  // Every column may shrink (minmax 0), so narrow phones fit the grid instead of pushing it past the card.
  const rowHead = "flex min-w-0 flex-col justify-center break-words text-xs font-semibold text-foreground sm:text-[13px]";
  const sub = "text-[11px] font-normal text-muted-foreground";
  return (
    // Not max-w-2xl: globals.css defines --spacing-2xl (48px), and Tailwind v4 makes max-w-2xl 48px wide.
    <div className="w-full max-w-[44rem]">
      <p id="confusion-caption" className="m-0 mb-2 text-xs font-medium text-muted-foreground">
        Confusion matrix · training sales, {counts.total.toLocaleString("en-PH")} in all
      </p>
      <div role="table" aria-labelledby="confusion-caption" className="grid grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1fr)] gap-1.5 sm:grid-cols-[minmax(8rem,11rem)_minmax(0,1fr)_minmax(0,1fr)] sm:gap-2">
        <div role="row" className="contents">
          <div role="columnheader" aria-label="Actual class" />
          <div role="columnheader" className={head}>Flagged by the model<span className={sub}>predicted positive</span></div>
          <div role="columnheader" className={head}>Not flagged<span className={sub}>predicted negative</span></div>
        </div>
        <div role="row" className="contents">
          <div role="rowheader" className={rowHead}>
            Far outside the usual range<span className={sub}>actual positive</span>
          </div>
          <MatrixCell value={counts.unusualFlagged} label="True positives" short="TP" tone="right" />
          <MatrixCell value={counts.unusualKept} label="False negatives" short="FN" tone="miss" />
        </div>
        <div role="row" className="contents">
          <div role="rowheader" className={rowHead}>
            Within the usual range<span className={sub}>actual negative</span>
          </div>
          <MatrixCell value={counts.usualFlagged} label="False positives" short="FP" tone="falseAlarm" />
          <MatrixCell value={counts.usualKept} label="True negatives" short="TN" tone="right" />
        </div>
      </div>
    </div>
  );
}

/**
 * Model accuracy report (issue #49): the Isolation Forest behind anomaly alerts, with the trainer's own check
 * against proxy labels.
 */
function ModelReport({ report, loading, error, onRetry }: {
  report: ProbeModelReport | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const counts = confusionCounts(report?.metrics?.confusionMatrix);
  return (
    <section aria-label="Model accuracy report" className="rounded-2xl border border-border bg-card px-5 py-4 text-[13px]">
      <h2 className="m-0 text-[15px] font-semibold text-foreground">Model accuracy report</h2>
      <p className="m-0 mt-0.5 text-xs text-muted-foreground">The Isolation Forest model behind anomaly alerts</p>

      {loading ? (
        <div role="status" aria-label="Loading the model report" className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full rounded-xl" />)}
        </div>
      ) : error ? (
        <div role="alert" className="mt-3 text-muted-foreground">
          {error}{" "}
          <button type="button" onClick={onRetry} className="font-semibold text-primary">Try again</button>
        </div>
      ) : !report?.deployed ? (
        <p className="m-0 mt-3 text-muted-foreground">
          No model is in use yet{report?.problem ? `: ${report.problem}` : "."} Anomaly alerts still come from rules and statistics until one is trained and deployed.
        </p>
      ) : (
        <div className="mt-4 flex flex-col gap-5">
          <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            <ReportFact label="Trained" value={reportDate(report.trainedAt)} />
            <ReportFact label="Sales it learned from" value={trainingWindow(report)} />
            <ReportFact label="Expected share flagged" value={percentText(report.contamination)} />
          </dl>

          {modelStillReplaying(report) && (
            <p role="status" className="m-0 text-xs text-muted-foreground">
              This model was just put to use. Probe is still checking past sales with it, so more alerts may appear soon.
            </p>
          )}

          {report.metrics ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <MetricTile label="Precision" value={percentText(report.metrics.precision)}
                  note="Of the sales the model flagged, the share that were also far outside the usual range." />
                <MetricTile label="Recall" value={percentText(report.metrics.recall)}
                  note="Of the sales far outside the usual range, the share the model flagged." />
                <MetricTile label="F1 score" value={report.metrics.f1.toFixed(3)} note="Precision and recall combined, from 0 to 1." />
              </div>

              {counts && <ConfusionMatrix counts={counts} />}
            </>
          ) : (
            <p className="m-0 text-muted-foreground">This model was saved without accuracy figures. Train it again to see them.</p>
          )}
        </div>
      )}
    </section>
  );
}

/** The page title, period and branch pickers and refresh button; shared by the page and its route skeleton. */
function ProbeHeader({ days, onDays, branchBone, branchPicker, refreshing, onRefresh }: {
  days: 7 | 30;
  onDays: (days: 7 | 30) => void;
  branchBone: boolean;
  branchPicker?: ReactNode;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  return (
    <PageHeader
      title="Probe"
      badge={
        <span className="inline-flex items-center gap-1 rounded-full bg-[#f5f0fa] px-2 py-0.5 text-xs font-medium text-[#5b2a86]">
          <AiMark className="h-3 w-3" />Suggestions only
        </span>
      }
      subtitle="Predictive Restocking and Outlier Behavior Engine (Probe) uses AI Analytics and Machine Learning technology to come up with stock predictions and flag unusual activities."
      actions={
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="w-full sm:w-[180px]">
            <CustomSelect aria-label="Period" value={String(days)} onChange={(v) => onDays(v === "30" ? 30 : 7)} options={PERIOD_OPTIONS} />
          </div>
          {/* Holds the branch picker's place while the branches load, for those who see every branch. CustomSelect's
              inline width wins over its class, so the picker is its 180px minimum, as tall as 13px text plus 8px padding. */}
          {branchBone && <Skeleton className="w-full sm:w-[180px]" style={{ height: 37.5, borderRadius: 10 }} />}
          {branchPicker}
          <button type="button" onClick={onRefresh} disabled={refreshing} aria-label="Refresh Probe"
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-[13px] font-medium text-foreground hover:bg-muted disabled:opacity-60">
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
          </button>
        </div>
      }
    />
  );
}

/** Who sees the branch picker: those who see every branch. A Manager is kept to their own branch. */
const seesEveryBranchOf = (role: string | undefined) => isSuperUser(role) || isGeneralManager(role) || role === "Super Admin";

/**
 * Probe as it looks on its first load, for loading states above the page (the branch check, a route change):
 * the same header, brief, stat cards and panels the page shows until its first answer, inside the page's own padding.
 */
export function ProbeSkeleton() {
  const { user } = useAuth();
  const noop = () => {};
  return (
    <div role="status" aria-label="Loading Probe" className="w-full px-6 pt-8 pb-7 md:px-8">
      <div className="flex min-w-0 flex-col gap-5">
        <ProbeHeader days={30} onDays={noop} branchBone={seesEveryBranchOf(user?.role)} refreshing onRefresh={noop} />
        <TopSkeleton summaryLines={1} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <InsightsPanel data={null} waiting={false} loading cards={[]} tab="all" onTab={noop} onDismiss={noop} onEvidence={noop} />
          <AnomalyPanel data={null} loading error={null} filter="New" onFilter={noop} onPage={noop} onOpen={noop} onStatus={noop}
            saving={new Set()} showBranch={false} onRetry={noop} />
        </div>
        <ModelReport report={null} loading error={null} onRetry={noop} />
      </div>
    </div>
  );
}

/**
 * Probe (issue #39): what changed at a branch, what to look at next, and anomaly alerts (issue #49). Opened by Role
 * (Manager, POS Manager, General Manager, Admin, CEO); api-pos checks the Role and the branch again on every call.
 */
export function ViewProbe() {
  const { user, can } = useAuth();
  const allowed = mayOpenProbe(user?.role);
  const who = user?.username ?? "";
  // Copilot's links may only go to pages this person opens: Probe and their Modules (never the root Dashboard).
  const copilotPages = useMemo(
    () => [PROBE_PATH, ...MODULES.filter((m) => m.path !== "/" && can(m.name)).map((m) => m.path)],
    [can],
  );
  const [scope, setScope] = useState<ProbeScopeInfo | null>(null);
  // The last 30 days by default: a week is often too few sales for a card at a single branch.
  const [days, setDays] = useState<7 | 30>(30);
  const [locationId, setLocationId] = useState<number | null>(null);
  const [data, setData] = useState<ProbeInsights | null>(null);
  const [cards, setCards] = useState<ProbeInsight[]>([]);
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  // Loading is "the newest request hasn't answered yet", so no effect sets it directly.
  const [insightsLoadedFor, setInsightsLoadedFor] = useState<string | null>(null);
  const [alertsLoadedFor, setAlertsLoadedFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ProbeTab>("all");
  const [alertFilter, setAlertFilter] = useState<AnomalyFilter>("New");
  const [alertPage, setAlertPage] = useState(1);
  const [alerts, setAlerts] = useState<ProbeAnomalyPage | null>(null);
  const [alertsError, setAlertsError] = useState<string | null>(null);
  const [alertsReload, setAlertsReload] = useState(0);
  const [saving, setSaving] = useState<ReadonlySet<string>>(() => new Set());
  const [openAlert, setOpenAlert] = useState<ProbeAnomalyAlert | null>(null);
  const [alertDetail, setAlertDetail] = useState<ProbeAnomalyDetail | null>(null);
  const [alertDetailError, setAlertDetailError] = useState<string | null>(null);
  const [detailReload, setDetailReload] = useState(0);
  const [modelReport, setModelReport] = useState<ProbeModelReport | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [modelLoadedFor, setModelLoadedFor] = useState<string | null>(null);
  const [modelFor, setModelFor] = useState<string | null>(null);
  const [modelReload, setModelReload] = useState(0);
  const [evidenceFor, setEvidenceFor] = useState<ProbeInsight | null>(null);
  const [records, setRecords] = useState<ProbeEvidenceRecord[] | null>(null);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  // Only the newest request's answer is shown, so a slow answer for another branch or page never lands here.
  const alertRequests = useRef(latestRequest());
  const detailRequests = useRef(latestRequest());
  const modelRequests = useRef(latestRequest());
  const insightsKey = `${days}:${locationId}:${reload}`;
  const alertsKeyOf = (page: number) => `${locationId}:${alertFilter}:${page}:${reload}:${alertsReload}`;
  const alertsKey = alertsKeyOf(alertPage);
  // The key of a page api-pos already answered in place of the one asked for, so moving to it doesn't ask again.
  const answeredPage = useRef<string | null>(null);
  const loadingInsights = insightsLoadedFor !== insightsKey;
  const loadingAlerts = alertsLoadedFor !== alertsKey;

  // Which branches this person may pick. A Manager starts on their primary branch; others on All branches.
  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    read<ProbeScopeInfo>("/api-pos/probe/scope", who, controller.signal)
      .then((info) => {
        setScope(info);
        if (!info.seesAllBranches) setLocationId(info.locations[0]?.id ?? null);
      })
      .catch((e: Error) => !isAbort(e) && setError(e.message));
    return () => controller.abort();
  }, [allowed, who]);

  // The stored morning run for the period and branch. Never asks a model.
  useEffect(() => {
    if (!scope) return;
    let cancelled = false;
    const controller = new AbortController();
    read<ProbeInsights>(`/api-pos/probe/insights?${scopeQuery(days, locationId)}`, who, controller.signal)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setCards(result.run?.insights ?? []);
        setAnswers(result.answers);
        setError(null);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setInsightsLoadedFor(insightsKey));
    // A newer period or branch replaces this read: stop it rather than let it finish unseen.
    return () => { cancelled = true; controller.abort(); };
  }, [scope, days, locationId, insightsKey, who]);

  // Anomaly alerts: what api-pos's scheduled scans stored. Reading never starts a scan.
  useEffect(() => {
    if (!scope) return;
    if (answeredPage.current === alertsKey) {
      answeredPage.current = null;
      return;
    }
    const id = alertRequests.current.next();
    const controller = new AbortController();
    read<ProbeAnomalyPage>(`/api-pos/probe/anomaly-alerts?${anomalyQuery(locationId, alertPage, alertFilter)}`, who, controller.signal)
      .then((result) => {
        if (!alertRequests.current.isCurrent(id)) return;
        // Past the last page (the last alert on it was reviewed). An older api-pos answers an empty page past the
        // end: go back to the last page. api-pos#78 answers with the last page itself: show it without asking again.
        if (result.totalPages > 0 && result.page > result.totalPages) {
          setAlertPage(result.totalPages);
          return;
        }
        if (result.page !== alertPage) {
          answeredPage.current = alertsKeyOf(result.page);
          setAlertPage(result.page);
        }
        setAlerts(result);
        setAlertsError(null);
        setAlertsLoadedFor(alertsKeyOf(result.page));
      })
      .catch((e) => {
        if (isAbort(e) || !alertRequests.current.isCurrent(id)) return;
        setAlertsError("Couldn't load anomaly alerts.");
        setAlertsLoadedFor(alertsKey);
      });
    return () => controller.abort();
    // alertsKeyOf follows the same values as alertsKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, locationId, alertFilter, alertPage, alertsKey, who]);

  // The model accuracy report. Its review counts follow the branch and change when an alert's status does.
  const modelKey = `${locationId}:${reload}:${alertsReload}:${modelReload}`;
  // A reload for the same branch keeps the report on screen; another branch's report is never shown as this one's.
  const loadingModel = modelLoadedFor !== modelKey && modelFor !== String(locationId);
  useEffect(() => {
    if (!scope) return;
    const id = modelRequests.current.next();
    const controller = new AbortController();
    const query = locationId === null ? "" : `?locationId=${locationId}`;
    read<ProbeModelReport>(`/api-pos/probe/anomaly-model${query}`, who, controller.signal)
      .then((result) => {
        if (!modelRequests.current.isCurrent(id)) return;
        setModelReport(result);
        setModelFor(String(locationId));
        setModelError(null);
        setModelLoadedFor(modelKey);
      })
      .catch((e) => {
        if (isAbort(e) || !modelRequests.current.isCurrent(id)) return;
        setModelError("Couldn't load the model report.");
        setModelLoadedFor(modelKey);
      });
    return () => controller.abort();
  }, [scope, locationId, modelKey, who]);

  // The open alert's explanation and evidence. This effect owns the detail read, keyed by branch and alert
  // (issue api-pos#78): when a Copilot link already loaded that detail, the drawer shows it without asking again.
  const heldDetail = useRef<string | null>(null);
  useEffect(() => {
    if (!openAlert) return;
    const key = `${locationId}:${openAlert.alertId}`;
    if (heldDetail.current === key) return;
    const id = detailRequests.current.next();
    const controller = new AbortController();
    read<ProbeAnomalyDetail>(detailUrl(openAlert.alertId, locationId), who, controller.signal)
      .then((result) => {
        if (!detailRequests.current.isCurrent(id)) return;
        heldDetail.current = key;
        setAlertDetail(result);
      })
      .catch((e) => !isAbort(e) && detailRequests.current.isCurrent(id) && setAlertDetailError("Couldn't load this alert's evidence."));
    return () => controller.abort();
    // Only the alert's ID matters: a status change updates the open alert without loading it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openAlert?.alertId, locationId, detailReload, who]);

  // Copilot links to the alert it explains as /probe?alert=ALT-… (issue #55): it opens here once the branch is known.
  const router = useRouter();
  const searchParams = useSearchParams();
  const linkedAlert = linkedAlertId(searchParams?.get("alert"));
  const forgetLinkedAlert = useCallback(() => {
    if (linkedAlert) router.replace(PROBE_PATH, { scroll: false });
  }, [linkedAlert, router]);

  // Opened once per link: picking another branch afterwards doesn't look it up again. The answer is handed to the
  // drawer (heldDetail), so the alert opens with one detail read.
  const openedLink = useRef<string | null>(null);
  useEffect(() => {
    if (!scope || !linkedAlert || openedLink.current === linkedAlert) return;
    const controller = new AbortController();
    const key = `${locationId}:${linkedAlert}`;
    read<ProbeAnomalyDetail>(detailUrl(linkedAlert, locationId), who, controller.signal)
      .then((result) => {
        openedLink.current = linkedAlert;
        heldDetail.current = key;
        detailRequests.current.next();
        setAlertDetailError(null);
        setAlertDetail(result);
        setOpenAlert(result.alert);
      })
      // Unknown, or at a branch this person can't see: api-pos answers both the same way.
      .catch((e) => {
        if (isAbort(e)) return;
        openedLink.current = linkedAlert;
        toast.error("That alert isn't in this branch's anomaly alerts.");
      });
    return () => controller.abort();
  }, [scope, linkedAlert, locationId, who]);

  const pickBranch = useCallback((id: number | null) => {
    setLocationId(id);
    setAlertPage(1);
    setOpenAlert(null);
    forgetLinkedAlert();
  }, [forgetLinkedAlert]);

  const pickAlertFilter = useCallback((filter: AnomalyFilter) => {
    setAlertFilter(filter);
    setAlertPage(1);
  }, []);

  const openAlertDetail = useCallback((alert: ProbeAnomalyAlert) => {
    heldDetail.current = null;
    setAlertDetail(null);
    setAlertDetailError(null);
    setOpenAlert(alert);
  }, []);

  const closeAlertDetail = useCallback(() => {
    detailRequests.current.next();
    heldDetail.current = null;
    setOpenAlert(null);
    forgetLinkedAlert();
  }, [forgetLinkedAlert]);

  const setAlertStatus = useCallback(async (alert: ProbeAnomalyAlert, status: AnomalyStatus) => {
    setSaving((s) => new Set(s).add(alert.alertId));
    try {
      const updated = await json<ProbeAnomalyAlert>(await fetch(`/api-pos/probe/anomaly-alerts/${encodeURIComponent(alert.alertId)}/status`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-pos-probe-alert": "1" },
        body: JSON.stringify(statusBody(locationId, status)),
      }));
      setOpenAlert((open) => (open?.alertId === updated.alertId ? updated : open));
      setAlertDetail((d) => (d && d.alert.alertId === updated.alertId ? { ...d, alert: updated } : d));
      // Load the page again: the alert may now belong under another filter, and the counts changed.
      setAlertsReload((n) => n + 1);
      toast.success(status === "Reviewed" ? "Alert marked reviewed." : status === "Dismissed" ? "Alert dismissed." : "Alert marked as new.");
    } catch (e) {
      toast.error(e instanceof Error && e.message && !e.message.startsWith("Couldn't load Probe")
        ? `Couldn't update the alert: ${e.message}` : "Couldn't update the alert. Nothing was changed; try again.");
    } finally {
      setSaving((s) => {
        const next = new Set(s);
        next.delete(alert.alertId);
        return next;
      });
    }
  }, [locationId]);

  const dismissInsight = useCallback(async (insight: ProbeInsight) => {
    const before = cards;
    setCards((list) => list.filter((c) => c.key !== insight.key));
    setEvidenceFor((open) => (open?.key === insight.key ? null : open));
    try {
      const result = await json<{ ok: boolean; reason?: string }>(await post("/api-pos/probe/insights", "x-pos-probe-insight",
        { action: "dismiss", days, locationId, key: insight.key }));
      if (!result.ok) throw new Error(result.reason ?? "Could not save that. Please try again.");
    } catch (e) {
      setCards(before);
      toast.error(e instanceof Error ? e.message : "Could not save that. Please try again.");
    }
  }, [cards, days, locationId]);

  const answerInsight = useCallback(async (insight: ProbeInsight, helpful: boolean) => {
    const before = answers;
    setAnswers((a) => ({ ...a, [insight.key]: helpful }));
    try {
      const result = await json<{ ok: boolean; reason?: string }>(await post("/api-pos/probe/insights", "x-pos-probe-insight",
        { action: "feedback", days, locationId, key: insight.key, helpful }));
      if (!result.ok) throw new Error(result.reason ?? "Could not save that. Please try again.");
    } catch (e) {
      setAnswers(before);
      toast.error(e instanceof Error ? e.message : "Could not save that. Please try again.");
    }
  }, [answers, days, locationId]);

  const openEvidence = useCallback(async (insight: ProbeInsight) => {
    setEvidenceFor(insight);
    setRecords(null);
    setEvidenceError(null);
    try {
      const params = new URLSearchParams(scopeQuery(days, locationId));
      params.set("key", insight.key);
      const result = await json<{ ok: boolean; reason?: string; records?: ProbeEvidenceRecord[] }>(
        await fetch(`/api-pos/probe/insights/evidence?${params}`, { cache: "no-store", credentials: "same-origin" }));
      if (!result.ok) setEvidenceError(result.reason ?? "Couldn't load the records.");
      else setRecords(result.records ?? []);
    } catch {
      setEvidenceError("Couldn't load the records. Try again.");
    }
  }, [days, locationId]);

  const branchOptions = useMemo(() => {
    if (!scope) return [];
    const branches = scope.locations.map((l) => ({ value: String(l.id), label: l.name }));
    return scope.seesAllBranches ? [{ value: "all", label: "All branches" }, ...branches] : branches;
  }, [scope]);

  // The route guard sends everyone else elsewhere; this keeps the page empty if they slip through.
  if (!allowed) return null;

  const waiting = !!data && !data.run;
  const run = data?.run ?? null;
  const loading = loadingInsights || !scope;
  const seesEveryBranch = seesEveryBranchOf(user?.role);

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <ProbeHeader days={days} onDays={setDays} branchBone={!scope && seesEveryBranch} refreshing={loadingInsights || loadingAlerts}
        onRefresh={() => setReload((n) => n + 1)}
        branchPicker={branchOptions.length > 1 && (
          <CustomSelect aria-label="Branch" className="w-full sm:w-56" value={locationId === null ? "all" : String(locationId)}
            onChange={(v) => pickBranch(v === "all" ? null : Number(v))} options={branchOptions} />
        )} />

      {!loading && run && <p className="-mt-2 m-0 text-xs text-muted-foreground">{updatedLabel(run.createdAt, new Date())} · refreshes each morning at 6:00 am{data && ` · ${data.scopeName}`}</p>}

      {error && (
        <section className="rounded-2xl border border-border bg-card px-5 py-4 text-[13px] text-muted-foreground">
          {error}{" "}
          <button type="button" onClick={() => setReload((n) => n + 1)} className="font-semibold text-primary">Try again</button>
        </section>
      )}

      {loading ? <TopSkeleton summaryLines={run?.enoughData && run.summary ? 2 : 1} /> : (
        <>
          <Brief data={data} waiting={waiting} cardCount={cards.length} />
          <StatRow stats={run?.enoughData ? run.stats : null} />
        </>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <InsightsPanel data={data} waiting={waiting} loading={loading} cards={cards} tab={tab} onTab={setTab}
          onDismiss={dismissInsight} onEvidence={openEvidence} />
        <AnomalyPanel data={alerts} loading={loadingAlerts || !scope} error={alertsError} filter={alertFilter} onFilter={pickAlertFilter}
          onPage={setAlertPage} onOpen={openAlertDetail} onStatus={setAlertStatus} saving={saving}
          showBranch={locationId === null && !!scope?.seesAllBranches} onRetry={() => setAlertsReload((n) => n + 1)} />
      </div>

      <ModelReport report={modelReport} loading={loadingModel || !scope} error={modelError} onRetry={() => setModelReload((n) => n + 1)} />

      <AlertDrawer alert={openAlert} detail={alertDetail} error={alertDetailError} saving={!!openAlert && saving.has(openAlert.alertId)}
        onClose={closeAlertDetail} onStatus={setAlertStatus}
        onRetry={() => { heldDetail.current = null; setAlertDetailError(null); setDetailReload((n) => n + 1); }} />

      <EvidenceDrawer insight={evidenceFor} records={records} error={evidenceError} answer={evidenceFor ? answers[evidenceFor.key] : undefined}
        onClose={() => setEvidenceFor(null)}
        onAnswer={(h) => evidenceFor && answerInsight(evidenceFor, h)} />

      {/* Copilot (issue #46) lives on Probe only. It follows the branch picked above. */}
      {scope && (
        <ProbeCopilot locationId={locationId} permittedPages={copilotPages}
          scopeName={locationId === null ? "All branches" : scope.locations.find((l) => l.id === locationId)?.name ?? ""} />
      )}
    </div>
  );
}

export default ViewProbe;
