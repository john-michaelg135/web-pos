"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, LayoutGrid, RefreshCw, Sparkles, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { CustomSelect } from "@/components/module-pos/CustomSelect";
import { PageHeader } from "@/components/shared/PageHeader";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/context/AuthContext";
import { mayOpenProbe } from "@/lib/portal/roles";
import {
  CONFIDENCE_LABELS, PRIORITY_LABELS, PROBE_TABS, TAB_LABELS, cardsForTab, minOrdersOf, notEnoughMessage, numbersLine, pageOf, scopeQuery, statValue, updatedLabel,
  visibleLinks, type ProbeConfidence, type ProbeEvidenceRecord, type ProbeInsight, type ProbeInsights, type ProbeScopeInfo,
  type ProbeStats, type ProbeTab, type ProbeUnusualCard,
} from "@/lib/probe";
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

const post = (url: string, header: string, body: unknown) =>
  fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", [header]: "1" },
    body: JSON.stringify(body),
  });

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
  high: "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  watch: "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  info: "bg-muted text-muted-foreground",
} as const;

const STAT_ORDER: [keyof ProbeStats, string][] = [
  ["sales", "Completed sales"], ["orders", "Orders"], ["refunds", "Refunds"], ["losses", "Stock losses"], ["stockWatch", "Stock watch"],
];
const TONE = { up: "text-green-700", down: "text-red-700", warn: "text-amber-700" } as const;

function StatRow({ stats }: { stats: ProbeStats | null }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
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

function Brief({ data, waiting }: { data: ProbeInsights | null; waiting: boolean }) {
  const run = data?.run;
  let body: ReactNode;
  if (waiting) body = "Waiting for the first morning run. Probe works out its insights each morning at 6:00 am.";
  else if (run && !run.enoughData) body = `Not enough completed sales yet: ${run.orders} in the period. Insights start at ${minOrdersOf(data)}.`;
  else if (run?.summary) body = run.summary;
  else return null;

  return (
    <section aria-label="This week in brief" className="rounded-2xl border border-[#e6e1ee] bg-[#faf8fc] px-5 py-4 dark:border-border dark:bg-card">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="m-0 flex items-center gap-1.5 text-[15px] font-semibold text-foreground"><AiMark />
          {data?.days === 30 ? "The last 30 days in brief" : "This week in brief"}
        </h2>
        {run?.summary && run.summaryConfidence && <ConfidenceBadge confidence={run.summaryConfidence} />}
      </div>
      <p className="m-0 mt-2 text-sm text-foreground">{body}</p>
    </section>
  );
}

function InsightCard({ insight, answer, onDismiss, onAnswer, onEvidence }: {
  insight: ProbeInsight;
  answer: boolean | undefined;
  onDismiss: () => void;
  onAnswer: (helpful: boolean) => void;
  onEvidence: () => void;
}) {
  return (
    <article className="flex flex-col gap-2.5 rounded-xl border border-border bg-background p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="m-0 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{TAB_LABELS[insight.category]}</p>
          <h3 className="m-0 mt-0.5 text-[15px] font-semibold leading-snug text-foreground">{insight.headline}</h3>
        </div>
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", PRIORITY_STYLE[insight.priority])}>
          {PRIORITY_LABELS[insight.priority]}
        </span>
      </div>
      <p className="m-0 text-xs text-muted-foreground"><span className="font-medium text-foreground">Based on:</span> {insight.basedOn}</p>
      <div className="rounded-lg bg-[#f5f0fa] px-3 py-2 text-sm text-foreground dark:bg-muted">
        <p className="m-0 flex items-center gap-1.5 text-xs font-semibold text-[#5b2a86] dark:text-violet-300">
          <AiMark />{insight.ai ? "Why and what to do" : "Suggested next step"}
          <span className="ml-auto"><ConfidenceBadge confidence={insight.confidence} /></span>
        </p>
        <p className="m-0 mt-1">{insight.ai ?? insight.nextStep}</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
        <button type="button" onClick={onEvidence} className="font-medium text-[#5b2a86] hover:underline dark:text-violet-300">See evidence</button>
        <Link href={insight.action.href} prefetch={false} className="font-medium text-[#5b2a86] hover:underline dark:text-violet-300">{insight.action.label}</Link>
        <span className="ml-auto flex items-center gap-1">
          <button type="button" aria-label="Useful" aria-pressed={answer === true} onClick={() => onAnswer(true)}
            className={cn("rounded-md p-1 text-muted-foreground hover:bg-muted", answer === true && "text-[#5b2a86]")}>
            <ThumbsUp className="h-4 w-4" />
          </button>
          <button type="button" aria-label="Not useful" aria-pressed={answer === false} onClick={() => onAnswer(false)}
            className={cn("rounded-md p-1 text-muted-foreground hover:bg-muted", answer === false && "text-[#5b2a86]")}>
            <ThumbsDown className="h-4 w-4" />
          </button>
          <button type="button" onClick={onDismiss} className="ml-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <X className="h-3.5 w-3.5" />Dismiss for me
          </button>
        </span>
      </div>
    </article>
  );
}

function InsightsPanel({ data, waiting, loading, cards, answers, tab, onTab, onDismiss, onAnswer, onEvidence }: {
  data: ProbeInsights | null;
  waiting: boolean;
  loading: boolean;
  cards: ProbeInsight[];
  answers: Record<string, boolean>;
  tab: ProbeTab;
  onTab: (tab: ProbeTab) => void;
  onDismiss: (insight: ProbeInsight) => void;
  onAnswer: (insight: ProbeInsight, helpful: boolean) => void;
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
            <p className="m-0 text-sm text-muted-foreground">
              {waiting
                ? "Probe works out its insights each morning at 6:00 am. Until then, Sales Reports shows the numbers so far."
                : notEnoughMessage(minOrdersOf(data))}
            </p>
            <Link href="/manager/reports" prefetch={false}
              className="mt-1 inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg bg-[#5b2a86] px-4 py-2 text-sm font-semibold text-white hover:bg-[#4a2270]">
              <LayoutGrid className="h-4 w-4 shrink-0" />Open Sales Reports
            </Link>
          </div>
        ) : shown.length === 0 ? (
          <p className="my-auto w-full text-center text-sm text-muted-foreground">{tab === "all" ? "Nothing to look at right now." : `No ${TAB_LABELS[tab].toLowerCase()} insights right now.`}</p>
        ) : (
          shown.map((insight) => (
            <InsightCard key={insight.key} insight={insight} answer={answers[insight.key]}
              onDismiss={() => onDismiss(insight)} onAnswer={(h) => onAnswer(insight, h)} onEvidence={() => onEvidence(insight)} />
          ))
        )}
      </div>
    </section>
  );
}

function UnusualPanel({ cards, loading, unavailable, page, onPage, onDismiss, showBranch }: {
  cards: ProbeUnusualCard[];
  loading: boolean;
  unavailable: boolean;
  page: number;
  onPage: (page: number) => void;
  onDismiss: (card: ProbeUnusualCard) => void;
  showBranch: boolean;
}) {
  const paged = pageOf(cards, page);

  return (
    <section aria-label="Unusual activity" className={PANEL}>
      <h2 className="m-0 text-[15px] font-semibold text-foreground">Unusual activity</h2>
      <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
        {loading ? (
          [0, 1, 2].map((i) => <Skeleton key={i} className="h-40 w-full rounded-xl" />)
        ) : unavailable ? (
          <p className="my-auto w-full text-center text-sm text-muted-foreground">Couldn&apos;t check for unusual activity. Try again.</p>
        ) : cards.length === 0 ? (
          <p className="my-auto w-full text-center text-sm text-muted-foreground">No unusual activity right now.</p>
        ) : (
          paged.items.map((card) => {
            const { shown, more } = visibleLinks(card.links);
            return (
              <article key={card.key} className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-500/30 dark:bg-amber-500/10">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden />
                  <h3 className="m-0 min-w-0 flex-1 text-[15px] font-semibold leading-snug text-foreground">{card.headline}</h3>
                  <button type="button" onClick={() => onDismiss(card)} className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                    <X className="h-3.5 w-3.5" />Dismiss
                  </button>
                </div>
                {showBranch && <p className="m-0 text-xs text-muted-foreground">{card.branch}</p>}
                {card.why && <p className="m-0 text-sm text-foreground"><AiMark className="mr-1 inline" /><span className="font-semibold">Why:</span> {card.why}</p>}
                {card.whatToDo && <p className="m-0 text-sm text-foreground"><AiMark className="mr-1 inline" /><span className="font-semibold">What to do:</span> {card.whatToDo}</p>}
                {(card.why || card.whatToDo) && <p className="m-0 flex items-center gap-1 text-xs text-muted-foreground"><AiMark />AI suggestion. Nothing has been changed.</p>}
                <p className="m-0 text-xs text-muted-foreground">{numbersLine(card.numbers)}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  {shown.map((link) => (
                    <Link key={link.label} href={link.href} prefetch={false} className="font-medium text-[#5b2a86] hover:underline dark:text-violet-300">{link.label}</Link>
                  ))}
                  {more > 0 && <span className="text-xs text-muted-foreground">+{more} more</span>}
                </div>
              </article>
            );
          })
        )}
      </div>
      {!loading && cards.length > 0 && (
        <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
          <span>{paged.range}</span>
          <span className="flex items-center gap-1">
            <button type="button" aria-label="Previous page" disabled={paged.page === 0} onClick={() => onPage(paged.page - 1)} className="rounded p-1 hover:bg-muted disabled:opacity-40">
              <ChevronLeft className="h-4 w-4" />
            </button>
            Page {paged.page + 1} of {paged.pages}
            <button type="button" aria-label="Next page" disabled={paged.page >= paged.pages - 1} onClick={() => onPage(paged.page + 1)} className="rounded p-1 hover:bg-muted disabled:opacity-40">
              <ChevronRight className="h-4 w-4" />
            </button>
          </span>
        </div>
      )}
    </section>
  );
}

function EvidenceSheet({ insight, records, error, answer, onClose, onAnswer, onDismiss }: {
  insight: ProbeInsight | null;
  records: ProbeEvidenceRecord[] | null;
  error: string | null;
  answer: boolean | undefined;
  onClose: () => void;
  onAnswer: (helpful: boolean) => void;
  onDismiss: () => void;
}) {
  return (
    <Sheet open={!!insight} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-[32rem]">
        {insight && (
          <>
            <SheetHeader>
              <SheetTitle>{insight.headline}</SheetTitle>
              <SheetDescription>
                {TAB_LABELS[insight.category]} · {PRIORITY_LABELS[insight.priority]} · {CONFIDENCE_LABELS[insight.confidence]}
              </SheetDescription>
            </SheetHeader>
            <div className="mt-5 flex flex-col gap-5 text-sm">
              <section>
                <h3 className="m-0 mb-2 text-sm font-semibold">How Probe got here</h3>
                <ol className="m-0 list-decimal space-y-1 pl-5">{insight.steps.map((s) => <li key={s}>{s}</li>)}</ol>
                <p className="m-0 mt-2 text-xs text-muted-foreground">{insight.confidenceReason}</p>
              </section>
              <section>
                <h3 className="m-0 mb-2 text-sm font-semibold">The records behind it</h3>
                {error ? <p className="m-0 text-muted-foreground">{error}</p>
                  : records === null ? <Skeleton className="h-24 w-full rounded-lg" />
                  : records.length === 0 ? <p className="m-0 text-muted-foreground">No records to show.</p>
                  : (
                    <ul className="m-0 list-none space-y-2 p-0">
                      {records.map((r) => (
                        <li key={`${r.type}:${r.id}`} className="rounded-lg border border-border p-2.5">
                          <div className="flex items-center gap-2">
                            <Link href={r.href} prefetch={false} className="font-medium text-[#5b2a86] hover:underline dark:text-violet-300">{r.label}</Link>
                            <span className="ml-auto text-xs text-muted-foreground">{r.status}</span>
                          </div>
                          {r.detail && <p className="m-0 mt-0.5 text-xs text-muted-foreground">{r.detail}</p>}
                        </li>
                      ))}
                    </ul>
                  )}
              </section>
              <section>
                <h3 className="m-0 mb-1 text-sm font-semibold">Suggested next step</h3>
                <p className="m-0">{insight.ai ?? insight.nextStep}</p>
              </section>
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
                <span className="text-sm text-muted-foreground">Was this useful?</span>
                <button type="button" aria-pressed={answer === true} onClick={() => onAnswer(true)} className={cn("rounded-md border border-border px-2.5 py-1", answer === true && "border-[#5b2a86] text-[#5b2a86]")}>Yes</button>
                <button type="button" aria-pressed={answer === false} onClick={() => onAnswer(false)} className={cn("rounded-md border border-border px-2.5 py-1", answer === false && "border-[#5b2a86] text-[#5b2a86]")}>No</button>
                <button type="button" onClick={onDismiss} className="ml-auto inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"><X className="h-4 w-4" />Dismiss for me</button>
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function HowThisWorks() {
  return (
    <section className="rounded-2xl border border-border bg-card px-5 py-4 text-sm text-muted-foreground">
      <h2 className="m-0 mb-1 text-[15px] font-semibold text-foreground">How this works</h2>
      <p className="m-0">
        Every card, figure and priority comes from fixed rules over your branch&apos;s sales, refunds, stock and payments. Each morning at
        6:00 am Probe works them out again, and an AI writes the &quot;why and what to do&quot; using only those figures. Unusual activity is
        checked each time you open the page. Probe only suggests: nothing here changes an order, a refund, stock or a price.
      </p>
    </section>
  );
}

/**
 * Probe (issue #39): what changed at a branch, what to look at next, and unusual activity now. Opened by Role
 * (Manager, POS Manager, General Manager, Admin, CEO); api-pos checks the Role and the branch again on every call.
 */
export function ViewProbe() {
  const { user } = useAuth();
  const allowed = mayOpenProbe(user?.role);
  const [scope, setScope] = useState<ProbeScopeInfo | null>(null);
  const [days, setDays] = useState<7 | 30>(7);
  const [locationId, setLocationId] = useState<number | null>(null);
  const [data, setData] = useState<ProbeInsights | null>(null);
  const [cards, setCards] = useState<ProbeInsight[]>([]);
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [unusual, setUnusual] = useState<ProbeUnusualCard[]>([]);
  const [unusualUnavailable, setUnusualUnavailable] = useState(false);
  // Loading is "the newest request hasn't answered yet", so no effect sets it directly.
  const [insightsLoadedFor, setInsightsLoadedFor] = useState<string | null>(null);
  const [unusualLoadedFor, setUnusualLoadedFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ProbeTab>("all");
  const [page, setPage] = useState(0);
  const [evidenceFor, setEvidenceFor] = useState<ProbeInsight | null>(null);
  const [records, setRecords] = useState<ProbeEvidenceRecord[] | null>(null);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const asked = useRef(new Set<string>());
  const insightsKey = `${days}:${locationId}:${reload}`;
  const unusualKey = `${locationId}:${reload}`;
  const loadingInsights = insightsLoadedFor !== insightsKey;
  const loadingUnusual = unusualLoadedFor !== unusualKey;

  // Which branches this person may pick. A Manager starts on their primary branch; others on All branches.
  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    fetch("/api-pos/probe/scope", { cache: "no-store", credentials: "same-origin" })
      .then((r) => json<ProbeScopeInfo>(r))
      .then((info) => {
        if (cancelled) return;
        setScope(info);
        if (!info.seesAllBranches) setLocationId(info.locations[0]?.id ?? null);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => { cancelled = true; };
  }, [allowed]);

  // The stored morning run for the period and branch. Never asks a model.
  useEffect(() => {
    if (!scope) return;
    let cancelled = false;
    fetch(`/api-pos/probe/insights?${scopeQuery(days, locationId)}`, { cache: "no-store", credentials: "same-origin" })
      .then((r) => json<ProbeInsights>(r))
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setCards(result.run?.insights ?? []);
        setAnswers(result.answers);
        setError(null);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setInsightsLoadedFor(insightsKey));
    return () => { cancelled = true; };
  }, [scope, days, locationId, insightsKey]);

  // Unusual activity: worked out now, on open and on refresh only (never on a timer).
  useEffect(() => {
    if (!scope) return;
    let cancelled = false;
    const query = locationId === null ? "" : `?locationId=${locationId}`;
    fetch(`/api-pos/probe/unusual-activity${query}`, { cache: "no-store", credentials: "same-origin" })
      .then((r) => json<{ cards: ProbeUnusualCard[]; unavailable: string[] }>(r))
      .then((result) => {
        if (cancelled) return;
        setUnusual(result.cards);
        setUnusualUnavailable(result.unavailable.length > 0);
        setPage(0);
      })
      .catch(() => !cancelled && setUnusualUnavailable(true))
      .finally(() => !cancelled && setUnusualLoadedFor(unusualKey));
    return () => { cancelled = true; };
  }, [scope, locationId, unusualKey]);

  // Ask once per card for its "Why" and "What to do" when none is kept yet. The Owner only reads kept text.
  useEffect(() => {
    if (!scope?.mayAskModel) return;
    for (const card of unusual) {
      if (card.why || card.whatToDo || asked.current.has(card.key)) continue;
      asked.current.add(card.key);
      post("/api-pos/probe/unusual-activity/explain", "x-pos-probe-explain", { locationId, key: card.key })
        .then((r) => json<{ ok: boolean; why: string | null; whatToDo: string | null }>(r))
        .then((result) => {
          if (!result.ok || (!result.why && !result.whatToDo)) return;
          setUnusual((list) => list.map((c) => (c.key === card.key ? { ...c, why: result.why, whatToDo: result.whatToDo } : c)));
        })
        .catch(() => undefined);
    }
  }, [unusual, scope, locationId]);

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

  const dismissUnusual = useCallback(async (card: ProbeUnusualCard) => {
    const before = unusual;
    setUnusual((list) => list.filter((c) => c.key !== card.key));
    try {
      const result = await json<{ ok: boolean; reason?: string }>(await post("/api-pos/probe/unusual-activity", "x-pos-probe-dismiss",
        { locationId, key: card.key, numbers: card.numbers }));
      if (!result.ok) throw new Error(result.reason ?? "Could not dismiss that. Please try again.");
    } catch (e) {
      setUnusual(before);
      toast.error(e instanceof Error ? e.message : "Could not dismiss that. Please try again.");
    }
  }, [unusual, locationId]);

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

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <PageHeader
        title="Probe"
        badge={
          <span className="inline-flex items-center gap-1 rounded-full bg-[#f5f0fa] px-2 py-0.5 text-xs font-medium text-[#5b2a86]">
            <AiMark className="h-3 w-3" />Suggestions only
          </span>
        }
        subtitle="What changed, where, and what to look at next. Probe only suggests: nothing here changes an order, a refund, stock or a price."
        actions={
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="w-full sm:w-[180px]">
              <CustomSelect aria-label="Period" value={String(days)} onChange={(v) => setDays(v === "30" ? 30 : 7)} options={PERIOD_OPTIONS} />
            </div>
            {branchOptions.length > 1 && (
              <CustomSelect aria-label="Branch" className="w-full sm:w-56" value={locationId === null ? "all" : String(locationId)}
                onChange={(v) => setLocationId(v === "all" ? null : Number(v))} options={branchOptions} />
            )}
            <button type="button" onClick={() => setReload((n) => n + 1)} disabled={loadingInsights || loadingUnusual} aria-label="Refresh Probe"
              className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-60">
              <RefreshCw className={cn("h-4 w-4", (loadingInsights || loadingUnusual) && "animate-spin")} />
            </button>
          </div>
        }
      />

      {run && <p className="-mt-2 m-0 text-xs text-muted-foreground">{updatedLabel(run.createdAt, new Date())} · refreshes each morning at 6:00 am{data && ` · ${data.scopeName}`}</p>}

      {error && (
        <section className="rounded-2xl border border-border bg-card px-5 py-4 text-sm text-muted-foreground">
          {error}{" "}
          <button type="button" onClick={() => setReload((n) => n + 1)} className="font-semibold text-primary">Try again</button>
        </section>
      )}

      {!loading && <Brief data={data} waiting={waiting} />}
      {loading ? <Skeleton className="h-[86px] w-full rounded-2xl" /> : <StatRow stats={run?.enoughData ? run.stats : null} />}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <InsightsPanel data={data} waiting={waiting} loading={loading} cards={cards} answers={answers} tab={tab} onTab={setTab}
          onDismiss={dismissInsight} onAnswer={answerInsight} onEvidence={openEvidence} />
        <UnusualPanel cards={unusual} loading={loadingUnusual || !scope} unavailable={unusualUnavailable} page={page} onPage={setPage}
          onDismiss={dismissUnusual} showBranch={locationId === null && !!scope?.seesAllBranches} />
      </div>

      <HowThisWorks />

      <EvidenceSheet insight={evidenceFor} records={records} error={evidenceError} answer={evidenceFor ? answers[evidenceFor.key] : undefined}
        onClose={() => setEvidenceFor(null)}
        onAnswer={(h) => evidenceFor && answerInsight(evidenceFor, h)}
        onDismiss={() => evidenceFor && dismissInsight(evidenceFor)} />
    </div>
  );
}

export default ViewProbe;
