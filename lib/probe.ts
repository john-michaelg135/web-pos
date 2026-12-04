/**
 * Probe (issue #39): the shapes api-pos returns and the pure helpers the page uses, so they can be tested
 * without rendering. api-pos works every card out; nothing here computes a figure.
 */

export type ProbeCategory = "stock" | "sales" | "refunds" | "payments" | "losses" | "discounts";
export type ProbePriority = "high" | "watch" | "info";
export type ProbeConfidence = "high" | "medium" | "low";

export interface ProbeInsight {
  key: string;
  category: ProbeCategory;
  priority: ProbePriority;
  confidence: ProbeConfidence;
  confidenceReason: string;
  headline: string;
  basedOn: string;
  steps: string[];
  numbers: Record<string, number>;
  records: { type: string; id: number }[];
  action: { label: string; href: string };
  nextStep: string;
  ai: string | null;
  locationId: number | null;
}

export interface ProbeStat { value: number | null; note: string; tone: "up" | "down" | "warn" | null }

export interface ProbeStats { sales: ProbeStat; orders: ProbeStat; refunds: ProbeStat; losses: ProbeStat; stockWatch: ProbeStat }

export interface ProbeRun {
  id: number;
  days: 7 | 30;
  createdAt: string;
  periodStart: string;
  periodEnd: string;
  enoughData: boolean;
  orders: number;
  stats: ProbeStats;
  insights: ProbeInsight[];
  summary: string | null;
  summaryConfidence: ProbeConfidence | null;
}

export interface ProbeInsights {
  locationId: number | null;
  scopeName: string;
  days: 7 | 30;
  /** Completed sales a period needs before Probe makes cards: 30 unless PROBE_MIN_ORDERS changes it on api-pos. */
  minOrders?: number;
  run: ProbeRun | null;
  answers: Record<string, boolean>;
}

export interface ProbeScopeInfo {
  role: string;
  seesAllBranches: boolean;
  mayAskModel: boolean;
  locations: { id: number; name: string }[];
}

export interface ProbeUnusualCard {
  key: string;
  rule: string;
  headline: string;
  locationId: number;
  branch: string;
  numbers: Record<string, number>;
  links: { label: string; href: string }[];
  why: string | null;
  whatToDo: string | null;
}

export interface ProbeEvidenceRecord {
  type: string;
  id: number;
  label: string;
  detail: string;
  status: string;
  href: string;
  /** When it happened (UTC); older api-pos builds leave it out. */
  at?: string | null;
}

export const PROBE_TABS = ["all", "stock", "sales", "refunds", "payments", "losses", "discounts"] as const;
export type ProbeTab = (typeof PROBE_TABS)[number];

export const TAB_LABELS: Record<ProbeTab, string> = {
  all: "All", stock: "Stock", sales: "Sales", refunds: "Refunds", payments: "Payments", losses: "Losses", discounts: "Discounts",
};
export const PRIORITY_LABELS: Record<ProbePriority, string> = { high: "High", watch: "Watch", info: "Info" };
export const CONFIDENCE_LABELS: Record<ProbeConfidence, string> = { high: "High confidence", medium: "Medium confidence", low: "Low confidence" };
export const CONFIDENCE_SHORT: Record<ProbeConfidence, string> = { high: "high confidence", medium: "medium confidence", low: "low confidence" };

export type StatusTone = "good" | "waiting" | "bad" | "neutral";

/** A record's status as a colour: done, still waiting, refused, or anything else. */
export function statusTone(status: string): StatusTone {
  const s = status.toLowerCase();
  if (/(completed|approved|paid|refunded|delivered)/.test(s)) return "good";
  if (/(pending|requested|waiting|processing|unpaid)/.test(s)) return "waiting";
  if (/(rejected|cancel|void|failed|declined)/.test(s)) return "bad";
  return "neutral";
}

export const STATUS_STYLE: Record<StatusTone, string> = {
  good: "bg-green-50 text-green-700 dark:bg-green-500/15 dark:text-green-300",
  waiting: "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  bad: "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  neutral: "bg-muted text-muted-foreground",
};

const recordDay = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" });

/** "Dec 3, 2026" in Philippine time, or nothing when the record has no date. */
export const recordDate = (at: string | null | undefined) => (at ? recordDay.format(new Date(at)) : "");

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * An Unusual activity card's numbers in words: "7 returns in the last 7 days" rather than "count: 7 · days: 7".
 * Falls back to the plain numbers for a rule this page doesn't know yet.
 */
export function describeUnusual(key: string, numbers: Record<string, number>): string {
  const { count = 0, days = 0, hours = 0 } = numbers;
  const window = `in the last ${plural(days, "day")}`;
  switch (key.split(":")[0]) {
    case "refunds": return `${plural(count, "return")} ${window}`;
    case "voids": return `${plural(count, "void request")} ${window}`;
    case "losses": return `${plural(count, "loss or damage record")} ${window}`;
    case "waiting": return `${plural(count, "request")} waiting · oldest ${plural(hours, "hour")}`;
    default: return numbersLine(numbers);
  }
}

/** The cards a tab shows; "all" shows every card. */
export const cardsForTab = (cards: readonly ProbeInsight[], tab: ProbeTab) =>
  tab === "all" ? [...cards] : cards.filter((c) => c.category === tab);

/** Unusual activity shows three cards a page, as in CREOMS. */
export const UNUSUAL_PAGE_SIZE = 3;

export function pageOf<T>(items: readonly T[], page: number, size = UNUSUAL_PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(Math.max(0, page), pages - 1);
  const start = current * size;
  const shown = items.slice(start, start + size);
  return {
    items: shown,
    page: current,
    pages,
    range: items.length ? `${start + 1}–${start + shown.length} of ${items.length}` : "0 of 0",
  };
}

/** Up to five record links, and how many more there are. */
export const MAX_LINKS = 5;
export const visibleLinks = <T,>(links: readonly T[]) => ({ shown: links.slice(0, MAX_LINKS), more: Math.max(0, links.length - MAX_LINKS) });

/** "count: 7 · days: 7", the rule's own numbers. */
export const numbersLine = (numbers: Record<string, number>) =>
  Object.entries(numbers).map(([k, v]) => `${k}: ${v}`).join(" · ");

const MANILA = 8 * 60 * 60 * 1000;
const time = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit", hour12: true });
const date = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric" });

/** "Updated today, 6:00 am", "Updated yesterday, 6:04 am" or "Updated Nov 21, 6:00 am", in Philippine time. */
export function updatedLabel(createdAt: string, now: Date): string {
  const at = new Date(createdAt);
  const day = (d: Date) => Math.floor((d.getTime() + MANILA) / 86_400_000);
  const gap = day(now) - day(at);
  const when = gap === 0 ? "today" : gap === 1 ? "yesterday" : date.format(at);
  return `Updated ${when}, ${time.format(at).replace(/\s?([AP])M$/i, (_, m: string) => ` ${m.toLowerCase()}m`)}`;
}

const peso = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 0 });

/** A stat tile's value: pesos for sales and losses, a count otherwise; a dash when there is none. */
export function statValue(key: keyof ProbeStats, stat: ProbeStat): string {
  if (stat.value === null) return "—";
  return key === "sales" || key === "losses" ? peso.format(stat.value) : stat.value.toLocaleString("en-PH");
}

export const DEFAULT_MIN_ORDERS = 30;

/** The minimum api-pos reported, or 30 when an older api-pos didn't say. */
export const minOrdersOf = (data: { minOrders?: number } | null | undefined) =>
  data?.minOrders && data.minOrders > 0 ? data.minOrders : DEFAULT_MIN_ORDERS;

/** The empty state's explanation, naming the real minimum. */
export const notEnoughMessage = (minOrders: number) =>
  `Insights start once there ${minOrders === 1 ? "is at least 1 completed sale" : `are at least ${minOrders} completed sales`} in the period. Until then, Sales Reports shows the numbers so far.`;

/** The api-pos query for a scope: no locationId means "All branches" (or a Manager's own branch). */
export function scopeQuery(days: number, locationId: number | null) {
  const params = new URLSearchParams({ days: String(days) });
  if (locationId !== null) params.set("locationId", String(locationId));
  return params.toString();
}

/** The brief's body when the period has enough sales but no AI summary: how many sales it held and what Probe found. */
export function briefFallback(orders: number, cards: number, days: 7 | 30) {
  const when = days === 7 ? "this week" : "in the last 30 days";
  const sales = `${orders.toLocaleString("en-PH")} completed ${orders === 1 ? "sale" : "sales"} ${when}`;
  return cards === 0
    ? `${sales}, and nothing needs attention right now.`
    : `${sales}. Probe flagged ${cards === 1 ? "1 thing" : `${cards} things`} worth a look below.`;
}
