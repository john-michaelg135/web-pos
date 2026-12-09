/**
 * Copilot on the Probe page (issue #46), ported from CREOMS's advisor drawer (features/ai-insights/advisor).
 * The pure parts live here so they can be tested without a browser.
 */

export const COPILOT_ENDPOINT = "/api-pos/probe/advisor";
export const COPILOT_HEADER = "x-pos-probe-advisor";
export const RESTOCK_INTENT = "restock";
export const RESTOCK_PICK = "Predictive restocking";
export const DAILY_CAP = 40;

/** The quick picks shown while the chat is empty. Predictive restocking comes first and is styled as the main one. */
export const STARTERS: readonly string[] = [RESTOCK_PICK, "Best seller right now", "What should I do next?", "Slow movers", "Refunds to look at"];

export const UNAVAILABLE = "Copilot couldn't answer just now. Try again.";
export const OFFLINE = "Couldn't reach POS. Check your connection and try again.";
export const CUT_OFF = "The answer was cut off. Try again.";
export const BUSY = "Copilot is busy answering other questions. Try again in a few seconds; this didn't use one of today's questions.";

/** Why an ask was refused before any answer, as the drawer shows it (api-pos issue #66). */
export interface AskRefusal {
  reason: string;
  /** Offer Retry (after `waitSeconds`, when set). */
  retry: boolean;
  /** Seconds to wait before Retry: Copilot was at capacity. */
  waitSeconds?: number;
  /** Today's questions are used up (not the same as busy: nothing was used by a busy answer). */
  dailyCap: boolean;
}

export function askRefusal(status: number, body: { reason?: unknown; message?: unknown; limit?: unknown; retryAfterSeconds?: unknown } | null): AskRefusal {
  const text = typeof body?.reason === "string" ? body.reason : typeof body?.message === "string" ? body.message : null;
  if (body?.limit === "busy") {
    const wait = typeof body.retryAfterSeconds === "number" && body.retryAfterSeconds > 0 ? Math.ceil(body.retryAfterSeconds) : 15;
    return { reason: text ?? BUSY, retry: true, waitSeconds: wait, dailyCap: false };
  }
  const dailyCap = status === 429;
  return { reason: text ?? UNAVAILABLE, retry: !dailyCap && status !== 403, dailyCap };
}

export interface RestockItem {
  locationId: number;
  branch: string;
  variationId: number;
  name: string;
  available: number;
  openRequested: number;
  pace: number;
  predicted: number;
  source: "ai" | "pace";
  reason: string | null;
  daysLeft: number;
  suggested: number;
  priority: "high" | "watch";
  /** Only for a Manager or POS Manager: Stock Management with the request form filled in. */
  href: string | null;
}

export interface RestockList {
  items: RestockItem[];
  more: number;
  covered: number;
  locationId: number | null;
  scopeName: string;
  horizonDays: number;
}

export type CopilotEvent =
  | ({ type: "restock" } & RestockList)
  | { type: "text"; delta: string }
  | { type: "done"; left: number; model: string | null; restockRef?: number | null }
  | { type: "cutoff" }
  | { type: "error"; reason: string; retry?: boolean };

export interface Turn {
  role: "user" | "assistant";
  text: string;
  /** The restock cards shown above the answer, when there are any. */
  restock?: RestockList;
  /** This answer came from the Predictive restocking pick (offers "Refresh restock list"). */
  restockPick?: boolean;
  /** api-pos's reference to the cards this answer showed, so a follow-up is answered about them (api-pos issue #96). */
  restockRef?: number;
}

/**
 * Splits an NDJSON stream into events as chunks arrive. A line split across chunks waits for its end; a line that
 * isn't JSON is skipped, never guessed at.
 */
export function createEventReader() {
  let buffer = "";
  const parse = (line: string): CopilotEvent | null => {
    const trimmed = line.trim();
    if (!trimmed) return null;
    try {
      const value = JSON.parse(trimmed) as { type?: unknown };
      return value && typeof value.type === "string" ? (value as CopilotEvent) : null;
    } catch {
      return null;
    }
  };
  return {
    push(chunk: string): CopilotEvent[] {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      return lines.map(parse).filter((e): e is CopilotEvent => e !== null);
    },
    end(): CopilotEvent[] {
      const rest = parse(buffer);
      buffer = "";
      return rest ? [rest] : [];
    },
  };
}

/**
 * A link the AI wrote, kept only when it goes to a POS page this person may open: a path on this site under one of
 * their pages. Anything else (another site, `//host`, `javascript:`, a page they can't open) becomes null and is
 * shown as plain text.
 */
export function safeHref(href: string, permittedPages: readonly string[]): string | null {
  const trimmed = href.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || /[\s\\]/.test(trimmed)) return null;
  const path = trimmed.split(/[?#]/)[0];
  // A dot segment, plain or encoded, could resolve outside the page it starts with.
  if (/(^|\/)(\.|%2e){1,2}(\/|$)/i.test(path)) return null;
  return permittedPages.some((page) => page !== "/" && (path === page || path.startsWith(`${page}/`))) ? trimmed : null;
}

/** The request link from the server, kept only when it is exactly the Stock Management form link. */
export function restockHref(item: RestockItem): string | null {
  if (!item.href) return null;
  const expected = `/stock-management?tab=levels&locationId=${item.locationId}&variationId=${item.variationId}&request=${item.suggested}`;
  return item.href === expected ? item.href : null;
}

/**
 * The body to send: the conversation without empty answers (an answer that showed only cards is kept, so the server
 * knows cards came between the questions), the branch, whether this is the restock pick, and the latest cards shown
 * (api-pos issue #96). The chat is this branch's and this visit's only, so the reference never crosses either.
 */
export function askBody(turns: readonly Turn[], locationId: number | null, restock: boolean) {
  const restockRef = turns.findLast((t) => t.role === "assistant" && t.restockRef !== undefined)?.restockRef;
  return {
    messages: turns.filter((t) => t.text.trim() || (t.role === "assistant" && t.restock)).map((t) => ({ role: t.role, text: t.text })),
    locationId,
    intent: restock ? RESTOCK_INTENT : undefined,
    restockRef,
  };
}

/** "12 left · sells about 4.1 a day · ~2 days left" */
export function restockLine(item: RestockItem, withBranch: boolean): string {
  const left = item.available <= 0 ? "Out of stock" : `~${item.daysLeft} ${item.daysLeft === 1 ? "day" : "days"} left`;
  return [withBranch ? item.branch : null, `Sells about ${item.pace} a day`, left].filter(Boolean).join(" · ");
}

/** The card's footnote: says "AI forecast" only when at least one item was forecast by the AI. */
export function restockFootnote(list: RestockList): string {
  const source = list.items.some((i) => i.source === "ai")
    ? "AI forecast from the last 28 days of sales, checked against the average pace."
    : "Forecast from the average daily pace.";
  return `${source} Nothing has been requested.`;
}

/** The pages Copilot may link to, by the name people see in the sidebar. */
const PAGE_NAMES: Record<string, string> = {
  "/probe": "Probe",
  "/stock-management": "Stock Management",
  "/order-management": "Order Management",
  "/manager/reports": "Sales Reports",
};
/** Stock Management's tabs, as labelled on that page. */
const STOCK_TABS: Record<string, string> = {
  levels: "Stock Levels", receive: "Receive Stock", requests: "Stock Requests", history: "Stock History Log", losses: "Stock Losses",
};

/** "/stock-management?tab=losses" → "Stock Management – Stock Losses"; null for a path Copilot doesn't link to. */
export function pageLabel(href: string): string | null {
  let url: URL;
  try { url = new URL(href, "http://pos.local"); } catch { return null; }
  const page = PAGE_NAMES[url.pathname];
  if (!page) return null;
  const tab = url.pathname === "/stock-management" ? STOCK_TABS[url.searchParams.get("tab") ?? ""] : undefined;
  return tab ? `${page} – ${tab}` : page;
}

// A path written out in the text ("→ /stock-management?tab=losses"), not one already inside a Markdown link.
const BARE_PATH = /(?<![\w/[(])`?(\/(?:probe|stock-management|order-management|manager\/reports)(?:\?[^\s)\]`]*[^\s)\]`.,;:!?])?)`?/g;

/**
 * The model's answer, cleaned for display: "•" bullets become Markdown ones, narrow no-break spaces become plain spaces,
 * and a page path written out as text becomes a link named after the page.
 */
export function tidyAnswer(text: string): string {
  return text.replace(/[\u00A0\u2007\u2009\u202F]/g, " ").replace(/^(\s*)•\s+/gm, "$1- ")
    .replace(BARE_PATH, (whole, path: string) => {
      const label = pageLabel(path);
      return label ? `[${label}](${path})` : whole;
    });
}

/** The Stock Management link Copilot opens, read back on that page: the item, its branch and the quantity to prefill. */
export interface RequestLink {
  locationId: number;
  variationId: number;
  quantity: number;
}

export const MAX_REQUEST = 10_000;

/** Reads `?tab=levels&locationId=&variationId=&request=`; anything else is null, so nothing opens. */
export function requestLinkFrom(params: { get(name: string): string | null } | null | undefined): RequestLink | null {
  if (!params || params.get("tab") !== "levels") return null;
  const whole = (value: string | null) => (value && /^\d+$/.test(value) ? Number(value) : null);
  const locationId = whole(params.get("locationId"));
  const variationId = whole(params.get("variationId"));
  const quantity = whole(params.get("request"));
  if (!locationId || !variationId || !quantity || quantity > MAX_REQUEST) return null;
  return { locationId, variationId, quantity };
}

/** The drawer's description: "Advice from Main Branch's sales and stock…", or "all branches'" for the combined view. */
export function copilotDescription(scopeName: string): string {
  const whose = !scopeName ? "your branch's" : scopeName === "All branches" ? "all branches'" : `${scopeName}'s`;
  return `Advice from ${whose} sales and stock. It can't change anything or send a request.`;
}
