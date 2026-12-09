"use client";

import Link from "next/link";
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { RefreshCw, RotateCcw, SendHorizontal, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  COPILOT_ENDPOINT, COPILOT_HEADER, CUT_OFF, DAILY_CAP, OFFLINE, RESTOCK_PICK, STARTERS, UNAVAILABLE, askBody, askRefusal, copilotDescription, createEventReader, pageLabel,
  restockFootnote, restockHref, restockLine, safeHref, tidyAnswer, type RestockList, type Turn,
} from "@/lib/probe-copilot";
import { cn } from "@/lib/utils";

const DRAFT_KEY = "pos:probe-copilot-draft";

type Status = { kind: "idle" } | { kind: "thinking" } | { kind: "streaming" } | { kind: "failed"; reason: string; retry: boolean; waitSeconds?: number };

function readDraft(): string {
  try { return sessionStorage.getItem(DRAFT_KEY) ?? ""; } catch { return ""; }
}
function saveDraft(text: string) {
  try { if (text) sessionStorage.setItem(DRAFT_KEY, text); else sessionStorage.removeItem(DRAFT_KEY); } catch { /* the draft is a convenience */ }
}

function AiMark({ className }: { className?: string }) {
  return <Sparkles aria-hidden className={cn("h-3.5 w-3.5 shrink-0 text-[#5b2a86]", className)} />;
}

/** A Markdown column marked `---:` lines up on the right, as money and counts do elsewhere. */
const alignOf = (style: CSSProperties | undefined) => (style?.textAlign === "right" ? "right" : "left");

/** A section label: "Next actions", "Why these items…". */
const SECTION = "m-0 flex items-center gap-2 pt-1 font-semibold text-[#18181b] before:h-3.5 before:w-1 before:shrink-0 before:rounded-full before:bg-[#5b2a86] before:content-['']";
/** Bullets as small lilac dots. */
const BULLETS = "m-0 list-none space-y-1.5 p-0 [&>li]:relative [&>li]:pl-4 [&>li]:before:absolute [&>li]:before:left-1 [&>li]:before:top-[0.6em] [&>li]:before:size-1.5 [&>li]:before:rounded-full [&>li]:before:bg-[#b794d6] [&>li]:before:content-['']";
/** Numbered steps as small purple badges. */
const STEPS = "m-0 list-none space-y-2 p-0 [counter-reset:step] [&>li]:relative [&>li]:pl-7 [&>li]:[counter-increment:step] [&>li]:before:absolute [&>li]:before:left-0 [&>li]:before:top-px [&>li]:before:flex [&>li]:before:size-5 [&>li]:before:items-center [&>li]:before:justify-center [&>li]:before:rounded-full [&>li]:before:bg-[#f5f0fa] [&>li]:before:text-[11px] [&>li]:before:font-semibold [&>li]:before:text-[#5b2a86] [&>li]:before:content-[counter(step)]";

/** Table cells in the drawer: smaller than app/pos-overrides.css's page tables, whose rules use !important. */
const TABLE_CELL = "px-2! py-1.5!";

/** Markdown drawn in the drawer's style; links outside the person's pages show as plain text, and images never load. */
function answerComponents(permittedPages: readonly string[], onNavigate: () => void): Components {
  return {
    a: ({ href, children }) => {
      const safe = href ? safeHref(href, permittedPages) : null;
      // A link whose text is just its path ("/stock-management?tab=losses") reads as the page's name instead.
      const label = typeof children === "string" && children.trim().startsWith("/") ? pageLabel(children.trim()) ?? children : children;
      return safe
        ? <Link href={safe} onClick={onNavigate} className="font-medium text-[#5b2a86] underline-offset-2 hover:underline">{label}</Link>
        : <span>{label}</span>;
    },
    p: ({ children }) => <p className="m-0">{children}</p>,
    // Headings stay small, with an accent bar: an answer is a chat reply, not a document.
    h1: ({ children }) => <p className={SECTION}>{children}</p>,
    h2: ({ children }) => <p className={SECTION}>{children}</p>,
    h3: ({ children }) => <p className={SECTION}>{children}</p>,
    h4: ({ children }) => <p className={SECTION}>{children}</p>,
    ul: ({ children }) => <ul className={BULLETS}>{children}</ul>,
    ol: ({ children }) => <ol className={STEPS}>{children}</ol>,
    li: ({ children }) => <li className="[&>ol]:mt-1.5 [&>p+p]:mt-1 [&>ul]:mt-1.5">{children}</li>,
    strong: ({ children }) => <strong className="font-semibold text-[#18181b]">{children}</strong>,
    em: ({ children }) => <em className="text-[#71717a]">{children}</em>,
    code: ({ children }) => <code className="rounded bg-[#f4f4f5] px-1 py-px text-[12px] text-[#18181b]">{children}</code>,
    blockquote: ({ children }) => <blockquote className="m-0 border-l-2 border-[#d8c7ea] pl-3 text-[#52525b]">{children}</blockquote>,
    hr: () => <hr className="border-[#f0edf4]" />,
    table: ({ children }) => (
      <div className="overflow-x-auto rounded-lg border border-[#ece8f1]">
        <table className="w-full text-left">{children}</table>
      </div>
    ),
    th: ({ children, style }) => <th align={alignOf(style)} className={cn(TABLE_CELL, "whitespace-nowrap text-[10px]! tracking-wide!")}>{children}</th>,
    td: ({ children, style }) => {
      const align = alignOf(style);
      return <td align={align} className={cn(TABLE_CELL, "text-[11.5px]! leading-snug align-top!", align === "right" && "whitespace-nowrap")}>{children}</td>;
    },
  };
}

/** The AI's answer as Markdown (tables included), with safe links and no raw HTML or images. */
export function Answer({ text, permittedPages, onNavigate = () => {} }: { text: string; permittedPages: readonly string[]; onNavigate?: () => void }) {
  const components = useMemo(() => answerComponents(permittedPages, onNavigate), [permittedPages, onNavigate]);
  const markdown = tidyAnswer(text);
  return (
    <div className="text-[13px] leading-relaxed text-[#3f3f46] [&>*+*]:mt-2.5">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} disallowedElements={["img"]} unwrapDisallowed>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}

/** Predictive restocking's cards, worked out and checked by api-pos. The button opens the request form; it never sends one. */
export function RestockCards({ list, onNavigate = () => {} }: { list: RestockList; onNavigate?: () => void }) {
  const withBranch = list.locationId === null;
  if (list.items.length === 0) {
    return (
      <p className="m-0 rounded-xl border border-[#ece8f1] bg-[#faf8fc] px-3 py-2 text-xs text-foreground">
        Nothing at {list.scopeName} runs out in the next {list.horizonDays} days at the expected pace.
        {list.covered > 0 && ` ${list.covered} ${list.covered === 1 ? "item is" : "items are"} already covered by open requests.`}
      </p>
    );
  }
  const stockLink = `/stock-management?tab=levels${list.locationId ? `&locationId=${list.locationId}` : ""}`;
  return (
    <div className="flex flex-col gap-2" data-restock>
      {list.items.map((item) => {
        const href = restockHref(item);
        return (
          <div key={`${item.locationId}:${item.variationId}`} className="rounded-xl border border-[#ece8f1] bg-white px-3 py-2.5 text-xs text-[#18181b]">
            <div className="flex items-start justify-between gap-2">
              <p className="m-0 text-[13px] font-semibold leading-snug">{item.name}</p>
              <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                item.priority === "high" ? "bg-[#fdecec] text-[#b42318]" : "bg-[#fff5e0] text-[#9a6200]")}>
                {item.priority === "high" ? "High" : "Watch"}
              </span>
            </div>
            <p className="m-0 mt-0.5 text-[#71717a]">{restockLine(item, withBranch)}</p>
            <dl className="m-0 mt-2 grid grid-cols-4 overflow-hidden rounded-lg border border-[#f0edf4] text-center">
              {[
                { label: "On hand", value: item.available },
                { label: `Next ${list.horizonDays} days`, value: item.predicted },
                { label: "Requested", value: item.openRequested },
                { label: "Suggested", value: item.suggested, strong: true },
              ].map((stat) => (
                <div key={stat.label} className={cn("flex flex-col-reverse gap-0.5 px-1 py-1.5", stat.strong ? "bg-[#f5f0fa]" : "border-r border-[#f0edf4]")}>
                  <dt className={cn("text-[10px] leading-tight", stat.strong ? "font-medium text-[#5b2a86]" : "text-[#71717a]")}>{stat.label}</dt>
                  <dd className={cn("m-0 text-sm font-semibold tabular-nums", stat.strong && "text-[#5b2a86]")}>{stat.value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-2 flex items-end justify-between gap-3">
              <p className={cn("m-0 flex min-w-0 items-start gap-1 text-[11px] leading-snug", item.source === "ai" ? "text-[#5b2a86]" : "text-[#71717a]")}>
                {item.source === "ai" ? <><AiMark className="mt-px h-3 w-3" /><span>AI forecast{item.reason ? `: ${item.reason}` : ""}</span></> : <span>Average pace</span>}
              </p>
              {href && (
                <Link href={href} onClick={onNavigate}
                  className="inline-flex shrink-0 items-center rounded-lg bg-[#5b2a86] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#4a2270] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b794d6]">
                  Open a Stock Request
                </Link>
              )}
            </div>
          </div>
        );
      })}
      {list.more > 0 && (
        <p className="m-0 text-xs text-muted-foreground">
          +{list.more} more {list.more === 1 ? "item" : "items"} running low ·{" "}
          <Link href={stockLink} onClick={onNavigate} className="font-medium text-[#5b2a86] hover:underline">See Stock Levels</Link>
        </p>
      )}
      {list.covered > 0 && (
        <p className="m-0 text-xs text-muted-foreground">{list.covered} {list.covered === 1 ? "item is" : "items are"} already covered by open requests.</p>
      )}
      <p className="m-0 text-[11px] text-muted-foreground">{restockFootnote(list)}</p>
    </div>
  );
}

/**
 * Copilot on the Probe page (issue #46): a floating button that opens a chat drawer advising from the branch's own
 * data, ported from CREOMS. Advice only: it can't change anything or send a stock request. The conversation lives
 * for this visit; only an unsent draft is kept in the tab. No timers, no polling.
 */
export function ProbeCopilot({ locationId, scopeName, permittedPages }: { locationId: number | null; scopeName: string; permittedPages: readonly string[] }) {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  // The textarea only renders once the drawer opens, so reading the tab's draft here can't mismatch the server render.
  const [draft, setDraft] = useState(() => (typeof window === "undefined" ? "" : readDraft()));
  const [left, setLeft] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  // A question is on its way: a second tap is ignored, so it can't abort the first after that used a question (api-pos issue #66).
  const asking = useRef(false);
  const bottom = useRef<HTMLDivElement | null>(null);

  useEffect(() => { bottom.current?.scrollIntoView?.({ block: "end" }); }, [turns, status]);
  useEffect(() => () => abort.current?.abort(), []);
  // Busy: count the wait down, then Retry is offered.
  const waiting = status.kind === "failed" ? status.waitSeconds : undefined;
  useEffect(() => {
    if (!waiting) return;
    const tick = setTimeout(() => setStatus((s) => (s.kind === "failed" && s.waitSeconds ? { ...s, waitSeconds: s.waitSeconds - 1 || undefined } : s)), 1000);
    return () => clearTimeout(tick);
  }, [waiting]);

  // A new branch on the page starts a new chat: answers about one branch don't carry to another.
  const [chatFor, setChatFor] = useState(locationId);
  if (chatFor !== locationId) {
    setChatFor(locationId);
    abort.current?.abort();
    setTurns([]);
    setStatus({ kind: "idle" });
  }

  const busy = status.kind === "thinking" || status.kind === "streaming";
  const capped = left !== null && left <= 0;

  async function refreshLeft() {
    try {
      const res = await fetch(COPILOT_ENDPOINT, { method: "GET", cache: "no-store", credentials: "same-origin" });
      const body = (await res.json().catch(() => null)) as { left?: unknown } | null;
      if (res.ok && typeof body?.left === "number") setLeft(body.left);
    } catch { /* the count from the last answer stays */ }
  }

  function openDrawer() {
    setOpen(true);
    // Read once on open (on this action, never on a timer).
    void refreshLeft();
  }

  async function send(conversation: Turn[], restock: boolean) {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    asking.current = true;
    setTurns(conversation);
    setStatus({ kind: "thinking" });
    const answer: Turn = { role: "assistant", text: "", restockPick: restock };
    const show = () => setTurns([...conversation, { ...answer }]);
    try {
      const res = await fetch(COPILOT_ENDPOINT, {
        method: "POST", signal: controller.signal, credentials: "same-origin",
        headers: { "content-type": "application/json", [COPILOT_HEADER]: "1" },
        body: JSON.stringify(askBody(conversation, locationId, restock)),
      });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => null)) as Parameters<typeof askRefusal>[1];
        // Busy (at capacity) used no question; only the daily cap empties the counter.
        const refusal = askRefusal(res.status, body);
        if (refusal.dailyCap) setLeft(0);
        setStatus({ kind: "failed", reason: refusal.reason, retry: refusal.retry, waitSeconds: refusal.waitSeconds });
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const events = createEventReader();
      let failed: Status | null = null;
      const apply = (list: ReturnType<typeof events.push>) => {
        for (const e of list) {
          if (e.type === "restock") answer.restock = e;
          else if (e.type === "text") answer.text += e.delta;
          else if (e.type === "done") {
            setLeft(e.left);
            // The cards this answer showed, for a follow-up about them (api-pos issue #96).
            if (typeof e.restockRef === "number") answer.restockRef = e.restockRef;
          }
          else if (e.type === "cutoff") answer.text += `\n\n_${CUT_OFF}_`;
          else if (e.type === "error") failed = { kind: "failed", reason: e.reason || UNAVAILABLE, retry: e.retry !== false };
        }
        if (answer.text || answer.restock) {
          show();
          setStatus({ kind: "streaming" });
        }
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        apply(events.push(decoder.decode(value, { stream: true })));
      }
      apply(events.push(decoder.decode()));
      apply(events.end());
      if (failed && !answer.text && !answer.restock) {
        setTurns(conversation);
        setStatus(failed);
        return;
      }
      show();
      setStatus({ kind: "idle" });
    } catch {
      if (controller.signal.aborted) return;
      setStatus({ kind: "failed", reason: OFFLINE, retry: true });
    } finally {
      if (abort.current === controller) asking.current = false;
    }
  }

  function ask(text: string) {
    const question = text.trim();
    if (!question || busy || capped || asking.current) return;
    setDraft("");
    saveDraft("");
    void send([...turns.filter((t) => t.text || t.restock), { role: "user", text: question }], question === RESTOCK_PICK);
  }

  function retry() {
    if (asking.current) return;
    const lastUser = turns.findLastIndex((t) => t.role === "user");
    if (lastUser >= 0) void send(turns.slice(0, lastUser + 1), turns[lastUser].text === RESTOCK_PICK);
  }

  function newChat() {
    abort.current?.abort();
    asking.current = false;
    setTurns([]);
    setStatus({ kind: "idle" });
  }

  const close = () => setOpen(false);
  const lastTurn = turns.at(-1);

  return (
    <>
      {!open && (
        <button type="button" aria-label="Copilot" title="Copilot" onClick={openDrawer}
          className="fixed bottom-6 right-6 z-40 flex size-12 items-center justify-center rounded-full bg-[#5b2a86] text-white shadow-lg shadow-[#5b2a86]/30 transition hover:bg-[#4a2270] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b794d6] focus-visible:ring-offset-2">
          <Sparkles className="size-5" aria-hidden />
        </button>
      )}
      <DialogPrimitive.Root open={open} onOpenChange={(next) => { setOpen(next); if (!next) abort.current?.abort(); }}>
        <DialogPrimitive.Portal>
          {/* Above the sidebar (z-[55]/z-[60]) so the whole page dims, like Probe's evidence drawer. */}
          <DialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
          <DialogPrimitive.Content
            className="fixed inset-y-0 right-0 z-[71] flex h-full w-full flex-col overflow-hidden border-l border-border bg-background shadow-2xl outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-[28rem]">
            <div className="flex flex-col gap-1 border-b border-[#f0edf4] px-5 pb-4 pt-5">
              <div className="flex items-center gap-2">
                <DialogPrimitive.Close asChild>
                  <button type="button" aria-label="Close Copilot" title="Close"
                    className="-ml-1 rounded-lg p-1 text-[#71717a] transition hover:bg-[#f5f0fa] hover:text-[#18181b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b794d6]">
                    <X className="size-4" aria-hidden />
                  </button>
                </DialogPrimitive.Close>
                <DialogPrimitive.Title className="m-0 flex items-center gap-1.5 text-base font-semibold text-[#18181b]"><AiMark className="h-4 w-4" />Copilot</DialogPrimitive.Title>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#f5f0fa] px-2 py-0.5 text-[11px] font-medium text-[#5b2a86]"><AiMark className="h-3 w-3" />Advice only</span>
              </div>
              <DialogPrimitive.Description className="m-0 text-xs text-[#71717a]">
                {copilotDescription(scopeName)}
              </DialogPrimitive.Description>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4 text-sm">
              {turns.length === 0 && (
                <div className="flex flex-col gap-3">
                  <p className="m-0 text-xs text-[#71717a]">Ask about sales, stock, refunds or what to restock. Try one of these:</p>
                  <div className="flex flex-wrap gap-2">
                    {STARTERS.map((s) => (
                      <button key={s} type="button" disabled={capped || busy} onClick={() => ask(s)}
                        className={cn("rounded-full px-3 py-1 text-xs font-medium disabled:opacity-50",
                          s === RESTOCK_PICK
                            ? "inline-flex items-center gap-1 border border-[#5b2a86] bg-[#5b2a86] text-white hover:bg-[#4a2270]"
                            : "border border-[#e6dcf0] bg-[#faf8fc] text-[#5b2a86] hover:bg-[#f5f0fa]")}>
                        {s === RESTOCK_PICK && <Sparkles className="h-3 w-3" aria-hidden />}
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {turns.map((t, i) => (
                <Fragment key={i}>
                  {t.role === "user"
                    ? <div data-turn="user" className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-[#5b2a86] px-3 py-2 text-white">{t.text}</div>
                    : (
                      <div data-turn="assistant" className="flex max-w-[95%] flex-col gap-2 rounded-2xl rounded-bl-sm border border-[#ece8f1] bg-white px-3 py-2 text-[#18181b]">
                        <p className="m-0 flex items-center gap-1 text-[11px] font-medium text-[#5b2a86]"><AiMark className="h-3 w-3" />Copilot</p>
                        {t.restock && <RestockCards list={t.restock} onNavigate={close} />}
                        {t.text && (
                          <div className={cn(t.restock && "border-t border-[#f0edf4] pt-2")}>
                            <Answer text={t.text} permittedPages={permittedPages} onNavigate={close} />
                          </div>
                        )}
                      </div>
                    )}
                </Fragment>
              ))}
              {lastTurn?.role === "assistant" && lastTurn.restockPick && status.kind === "idle" && !capped && (
                <button type="button" disabled={busy} onClick={() => ask(RESTOCK_PICK)}
                  className="inline-flex w-fit items-center gap-1 rounded-full border border-[#e6dcf0] bg-[#faf8fc] px-3 py-1 text-xs font-medium text-[#5b2a86] hover:bg-[#f5f0fa]">
                  <RefreshCw className="h-3 w-3" aria-hidden />Refresh restock list
                </button>
              )}
              {status.kind === "thinking" && (
                <div role="status" className="flex items-center gap-2 text-xs text-[#71717a]">
                  <AiMark className="h-3 w-3 animate-pulse" /> Thinking…
                </div>
              )}
              {status.kind === "failed" && (
                <div role="alert" className="flex flex-col items-start gap-2 rounded-xl border border-[#fde2e2] bg-[#fff7f7] px-3 py-2 text-xs text-[#b91c1c]">
                  <span>{status.reason}</span>
                  {status.retry && (
                    <Button type="button" variant="outline" size="sm" onClick={retry} disabled={!!status.waitSeconds} className="gap-1">
                      <RotateCcw className="size-3" aria-hidden /> {status.waitSeconds ? `Retry in ${status.waitSeconds}s` : "Retry"}
                    </Button>
                  )}
                </div>
              )}
              <div ref={bottom} />
            </div>

            <div className="flex flex-col gap-2 border-t border-[#f0edf4] px-5 py-3">
              <div className="flex items-center gap-2">
                <textarea
                  aria-label="Ask a question" rows={2} maxLength={2000} value={draft} disabled={capped}
                  placeholder={capped ? "No questions left today" : "Ask about your branch…"}
                  onChange={(e) => { setDraft(e.target.value); saveDraft(e.target.value); }}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(draft); } }}
                  className={cn("min-h-[2.5rem] flex-1 resize-none rounded-lg border border-[#e4e4e7] bg-background px-3 py-2 text-sm outline-none focus:border-[#b794d6]", capped && "bg-[#f4f4f5]")}
                />
                <button type="button" aria-label="Send" disabled={busy || capped || !draft.trim()} onClick={() => ask(draft)}
                  className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-[#5b2a86] text-white hover:bg-[#4a2270] disabled:opacity-50">
                  <SendHorizontal className="size-4" aria-hidden />
                </button>
              </div>
              <div className="flex items-center justify-between text-[11px] text-[#a1a1aa]">
                <span>{left ?? DAILY_CAP} {(left ?? DAILY_CAP) === 1 ? "question" : "questions"} left today</span>
                <button type="button" onClick={newChat} disabled={turns.length === 0} className="font-medium text-[#5b2a86] hover:underline disabled:opacity-40">New chat</button>
              </div>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}

export default ProbeCopilot;
