// api-pos#94: recent page data shown at once on a client-side revisit, then checked with the server.
//
// A completed read is kept in this tab's memory for a short, per-resource display age. A revisit within that age
// paints it immediately and starts one background read; past that age it waits for the server like a first visit.
// Nothing is written to localStorage, IndexedDB, the URL or a server cache, and a full page load starts empty.
//
// Keys always carry the reader's scope (Portal user, Role and Module grants) and every parameter the answer depends
// on. Writes invalidate the resources they can change (see WRITE_EFFECTS); other same-origin tabs hear the
// invalidation (resource names only, never records) through a BroadcastChannel. Changes made on another device are
// only seen through the visible-page revalidation below: there is no event stream for sales, stock or orders.
//
// Kill switch: NEXT_PUBLIC_POS_REVISITS_DISABLED=all turns every resource off; a comma list (stock-levels,orders)
// turns those off. A disabled resource keeps nothing, so its page reads fresh on every visit as before #94.

export type RevisitResource = "stock-levels" | "stock-request-counts" | "orders" | "branches" | "manage-access" | "manage-settings";

export type RevisitPolicy = {
  /** A kept answer older than this is never shown as current: the page waits for the server instead. */
  maxAgeMs: number;
  /** While the page is visible, check with the server this often (plus a little jitter). */
  refreshEveryMs: number;
  /**
   * Data on screen with no successful answer for this long (a check failed, or was missed while hidden or offline)
   * is marked as possibly out of date, with its time and a retry. Longer than one check, so a normal check never
   * flickers the warning.
   */
  staleAfterMs: number;
};

// Stock, request counts and orders change with every sale, receipt and decision: show a kept answer for at most
// 15 s, and check every 15 s while visible; warn once 30 s pass without an answer (one check missed). These are
// display limits, not a promise that another terminal's change shows within 15 s (a hidden or throttled tab, or a
// failed read, can take longer; the page then says so).
const HIGH_CHANGE: RevisitPolicy = { maxAgeMs: 15_000, refreshEveryMs: 15_000, staleAfterMs: 30_000 };
export const REVISIT_POLICIES: Record<RevisitResource, RevisitPolicy> = {
  "stock-levels": HIGH_CHANGE,
  "stock-request-counts": HIGH_CHANGE,
  orders: HIGH_CHANGE,
  // The branch directory changes only when a branch is added, renamed or switched off. A page that starts from it
  // reads it again on every visit, so a minute only decides how long a revisit may start from it.
  branches: { maxAgeMs: 60_000, refreshEveryMs: 60_000, staleAfterMs: 120_000 },
  // Manage → Settings (issue #164): which subtabs a Manager may open, and the settings themselves. They change only
  // when someone saves on that page, and every visit still asks the server once; the kept copy only lets a revisit
  // or a subtab switch paint at once. A revoked grant stops at api-pos on the next request whatever is kept here.
  "manage-access": { maxAgeMs: 60_000, refreshEveryMs: 60_000, staleAfterMs: 120_000 },
  "manage-settings": { maxAgeMs: 300_000, refreshEveryMs: 60_000, staleAfterMs: 120_000 },
};

export const REVISIT_RESOURCES = Object.keys(REVISIT_POLICIES) as RevisitResource[];

/** Kept answers at most; the least recently used goes first. */
export const MAX_REVISIT_ENTRIES = 60;

function disabledList(): string {
  return (process.env.NEXT_PUBLIC_POS_REVISITS_DISABLED ?? "").trim().toLowerCase();
}

/** Is the instant revisit on for this resource? (See the kill switch above.) */
export function revisitEnabled(resource: RevisitResource): boolean {
  const off = disabledList();
  if (!off) return true;
  if (off === "all" || off === "true" || off === "1") return false;
  return !off.split(",").map((s) => s.trim()).includes(resource);
}

type Entry = { resource: RevisitResource; value: unknown; at: number };

const entries = new Map<string, Entry>();
// Raised by every invalidation of a resource. A read records it when it starts and may only keep its answer if it
// hasn't changed since, so a read that was already on its way during a write never restores the older answer.
const generations = new Map<RevisitResource, number>();
let currentScope: string | null = null;

/** `cleared`: everything was forgotten (sign-out): drop the data on screen too, not only the kept copies. */
type Listener = (resources: ReadonlySet<RevisitResource>, info: { cleared: boolean }) => void;
const listeners = new Set<Listener>();

const entryId = (resource: RevisitResource, scope: string, key: string) => JSON.stringify([resource, scope, key]);

/** A different reader in this tab drops everything kept for the previous one. */
function adoptScope(scope: string) {
  if (currentScope === scope) return;
  if (currentScope !== null) entries.clear();
  currentScope = scope;
}

/** The resource's generation now; pass it back to rememberRevisit. */
export function revisitGeneration(resource: RevisitResource): number {
  return generations.get(resource) ?? 0;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

/**
 * Keeps a completed answer for a later visit. Refused (returns false) when the resource is off, when it was
 * invalidated after the read started (`generation` is stale), or when the reader has changed. The value is frozen:
 * every page that shows it gets the same object and must not change it.
 */
export function rememberRevisit(
  resource: RevisitResource,
  scope: string,
  key: string,
  value: unknown,
  generation: number,
  at = Date.now(),
): boolean {
  if (!revisitEnabled(resource) || !scope) return false;
  if (generation !== revisitGeneration(resource)) return false;
  adoptScope(scope);
  const id = entryId(resource, scope, key);
  entries.delete(id);
  entries.set(id, { resource, value: deepFreeze(value), at });
  while (entries.size > MAX_REVISIT_ENTRIES) entries.delete(entries.keys().next().value!);
  return true;
}

/** A kept answer for exactly this reader and request, if it is still within its display age. */
export function recallRevisit<T>(resource: RevisitResource, scope: string, key: string, now = Date.now()): { value: T; at: number } | null {
  if (!revisitEnabled(resource) || !scope) return null;
  adoptScope(scope);
  const id = entryId(resource, scope, key);
  const entry = entries.get(id);
  if (!entry) return null;
  if (now - entry.at > REVISIT_POLICIES[resource].maxAgeMs) {
    entries.delete(id);
    return null;
  }
  // Most recently used last.
  entries.delete(id);
  entries.set(id, entry);
  return { value: entry.value as T, at: entry.at };
}

/** Called with the resources invalidated (locally, by a write or by another tab). Returns the unsubscribe. */
export function onRevisitInvalidate(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

type Message = { type: "invalidate"; resources: RevisitResource[] } | { type: "clear" };

const CHANNEL = "pos-revisits";
let channel: BroadcastChannel | null | undefined;

function getChannel(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  channel = null;
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return channel;
  try {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event: MessageEvent<Message>) => {
      const message = event.data;
      if (message?.type === "clear") clearRevisits({ broadcast: false });
      else if (message?.type === "invalidate" && Array.isArray(message.resources)) {
        invalidateRevisits(message.resources.filter((r) => REVISIT_RESOURCES.includes(r)), { broadcast: false });
      }
    };
  } catch {
    channel = null;
  }
  return channel;
}

function post(message: Message) {
  try {
    getChannel()?.postMessage(message);
  } catch {
    // Another tab simply keeps its answers until their display age runs out.
  }
}

/** Joins the cross-tab channel early, so this tab hears other tabs' writes and sign-outs. */
export function listenForOtherTabs(): void {
  getChannel();
}

// Every page imports this through the API client: listen from the start, so a tab on another page still drops
// kept data that another tab's write or sign-out made out of date.
if (typeof window !== "undefined") listenForOtherTabs();

function invalidate(resources: Iterable<RevisitResource>, cleared = false, notify = true): Set<RevisitResource> {
  const set = new Set(resources);
  if (set.size === 0) return set;
  for (const resource of set) generations.set(resource, revisitGeneration(resource) + 1);
  for (const [id, entry] of entries) if (set.has(entry.resource)) entries.delete(id);
  if (notify) for (const listener of [...listeners]) listener(set, { cleared });
  return set;
}

/** Drops kept answers for these resources and tells the pages showing them (and other tabs) to read again. */
export function invalidateRevisits(resources: Iterable<RevisitResource>, { broadcast = true } = {}): void {
  const set = invalidate(resources);
  if (broadcast && set.size > 0) post({ type: "invalidate", resources: [...set] });
}

/**
 * Sign-out: forget everything, drop it from the pages showing it, and tell other tabs to do the same.
 * `notify: false` (an expired session seen by a read) only forgets: pages asking again would only be refused again.
 */
export function clearRevisits({ broadcast = true, notify = true } = {}): void {
  entries.clear();
  currentScope = null;
  invalidate(REVISIT_RESOURCES, true, notify);
  if (broadcast) post({ type: "clear" });
}

// What each write can change. Matched against the api-pos path (with or without the /api-pos or /api/pos prefix);
// the first match wins. A write that matches nothing invalidates everything, so a new endpoint is never missed.
export const WRITE_EFFECTS: { pattern: RegExp; resources: RevisitResource[] }[] = [
  // The bell, Probe and the manager PIN reveal change none of these lists.
  { pattern: /^notifications(\/|$)/, resources: [] },
  { pattern: /^probe/, resources: [] },
  { pattern: /^manager-pin/, resources: [] },
  // Issuing a transaction summary (api-pos#98) records a document version only; no sale, payment or stock changes.
  { pattern: /^(order-entry|order-management)\/orders\/\d+\/transaction-summary(\/|$)/, resources: [] },
  // Requests to IMS: their counts (levels change only when a delivery is received).
  { pattern: /^stock-requests(\/|$)/, resources: ["stock-request-counts"] },
  // Losses, adjustments, receipts and transfers received move stock and may close requests.
  { pattern: /^(inventory|transfers)(\/|$)/, resources: ["stock-levels", "stock-request-counts"] },
  // Sales, refunds, voids and other order decisions: the order lists, and stock (sales take it, some returns restock).
  { pattern: /^(order-entry|order-management|orders|sales|payments)(\/|$)/, resources: ["orders", "stock-levels"] },
  // Branches added, renamed or switched off: the directory, and which stock rows show.
  { pattern: /^locations(\/|$)/, resources: ["branches", "stock-levels"] },
  // Names and prices shown on stock rows.
  { pattern: /^product-catalog(\/|$)/, resources: ["stock-levels"] },
  // Manage → Settings saves (issue #164). The low-stock threshold also changes how stock rows are classed.
  { pattern: /^manage\/settings\/stocks$/, resources: ["manage-settings", "stock-levels"] },
  { pattern: /^manage\/access(\/|$)/, resources: ["manage-access", "manage-settings"] },
  { pattern: /^(manage|pricing)(\/|$)/, resources: ["manage-settings"] },
];

/** The resources a write to `url` can change. */
export function effectsOfWrite(url: string): RevisitResource[] {
  let path = url;
  try {
    path = new URL(url, "http://pos.invalid").pathname;
  } catch {
    path = url.split("?")[0];
  }
  path = path.replace(/^\/+/, "").replace(/^api-pos\//, "").replace(/^api\/pos\//, "");
  for (const { pattern, resources } of WRITE_EFFECTS) if (pattern.test(path)) return resources;
  return REVISIT_RESOURCES;
}

/**
 * A write to api-pos has settled. Invalidates what it may have changed when it succeeded, or when the outcome is
 * unknown (no answer, a 5xx, a conflict): the next read then reconciles with the server. A refused write
 * (any other 4xx) changed nothing, so nothing is invalidated.
 */
export function noteWrite(method: string | undefined, url: string | undefined, status: number | undefined): void {
  const verb = (method ?? "get").toLowerCase();
  if (verb === "get" || verb === "head" || verb === "options" || !url) return;
  if (status !== undefined && status >= 400 && status < 500 && status !== 409) return;
  invalidateRevisits(effectsOfWrite(url));
}

/** Kept answers, for tests. */
export const revisitEntryCount = () => entries.size;

/** Forget everything without telling anyone, for tests. */
export function resetRevisitsForTests(): void {
  entries.clear();
  generations.clear();
  currentScope = null;
}
