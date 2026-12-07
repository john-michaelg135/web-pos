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

/** The cards a tab shows; "all" shows every card. */
export const cardsForTab = (cards: readonly ProbeInsight[], tab: ProbeTab) =>
  tab === "all" ? [...cards] : cards.filter((c) => c.category === tab);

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

/** The brief's body when the period has enough sales but no AI summary: a plain line on what follows. */
export function briefFallback(cards: number) {
  return cards === 0
    ? "Nothing needs attention right now. Probe will keep watching and update each morning."
    : "Here is what Probe found worth a look. Open a card for the details and what to do next.";
}

// ── Anomaly alerts (issue #49) ──
// api-pos scans every few minutes and stores each alert; the panel only reads them and sets a shared review status.

export type AnomalyRisk = "Low" | "Medium" | "High";
export type AnomalyStatus = "New" | "Reviewed" | "Dismissed";
export type AnomalyFilter = "All" | AnomalyStatus;

export interface ProbeAnomalyAlert {
  alertId: string;
  kind: string;
  kindLabel: string;
  risk: AnomalyRisk;
  reason: string;
  status: AnomalyStatus;
  occurredAt: string;
  detectedAt: string;
  amount: number;
  orderNumber: string | null;
  /** Several records together (a burst, a rate, a discount pattern), not one order. */
  aggregate: boolean;
  segment: string | null;
  segmentLabel: string | null;
  cashierName: string | null;
  locationId: number | null;
  branch: string | null;
  statusChangedAt: string | null;
  statusChangedByName: string | null;
}

export interface ProbeAnomalyFinding { code: string; risk: AnomalyRisk; text: string }

/** The figures behind a sale alert; aggregate alerts carry their counts and shares in the reason. */
export interface ProbeAnomalyFigures {
  segment?: string | null;
  typicalAmount?: number | null;
  typicalUnits?: number | null;
  baselineOrders?: number | null;
  baselineScope?: string | null;
  zAmount?: number | null;
  zUnits?: number | null;
}

export interface ProbeAnomalyDetail {
  alert: ProbeAnomalyAlert;
  explanation: string[];
  findings: ProbeAnomalyFinding[];
  figures: ProbeAnomalyFigures;
  modelScore: number | null;
  /** Only when the record exists and this viewer may open it. */
  link: { label: string; href: string } | null;
}

export interface ProbeAnomalyPage {
  alerts: ProbeAnomalyAlert[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  statusCounts: Partial<Record<AnomalyStatus, number>>;
  scan: { lastSuccessAt: string | null; failing: boolean; historyReplayed: boolean; modelArtifactId: string | null };
}

export const ALERT_PAGE_SIZE = 5;
export const ALERT_FILTERS: { value: AnomalyFilter; label: string }[] = [
  { value: "New", label: "New" },
  { value: "Reviewed", label: "Reviewed" },
  { value: "Dismissed", label: "Dismissed" },
  { value: "All", label: "All alerts" },
];

/**
 * The alert a link opens, from `/probe?alert=ALT-…` (Copilot links to the alert it explains, issue #55). Anything that
 * isn't an alert ID is ignored; api-pos still checks the branch.
 */
export function linkedAlertId(value: string | null | undefined): string | null {
  return value && /^ALT-[0-9A-Za-z]{1,16}$/.test(value) ? value : null;
}

/** The api-pos query for one page of alerts: no locationId means "All branches" (or a Manager's own branch). */
export function anomalyQuery(locationId: number | null, page: number, filter: AnomalyFilter, pageSize = ALERT_PAGE_SIZE) {
  const params = new URLSearchParams({ page: String(Math.max(1, page)), pageSize: String(pageSize), status: filter });
  if (locationId !== null) params.set("locationId", String(locationId));
  return params.toString();
}

/** The body for a status change, with the branch picked on the page so api-pos checks the same scope. */
export const statusBody = (locationId: number | null, status: AnomalyStatus) => ({ locationId, status });

export const RISK_STYLE: Record<AnomalyRisk, string> = {
  High: "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  Medium: "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  Low: "bg-muted text-muted-foreground",
};

export const ALERT_STATUS_STYLE: Record<AnomalyStatus, string> = {
  New: "bg-[#f1ecf8] text-[#5b2a86] dark:bg-violet-500/15 dark:text-violet-300",
  Reviewed: "bg-green-50 text-green-700 dark:bg-green-500/15 dark:text-green-300",
  Dismissed: "bg-muted text-muted-foreground",
};

/** What a reviewer can do next. The action says what it does; the status is shared by everyone who sees the branch. */
export function statusActions(status: AnomalyStatus): { status: AnomalyStatus; label: string }[] {
  if (status === "New") return [{ status: "Reviewed", label: "Mark reviewed" }, { status: "Dismissed", label: "Dismiss alert" }];
  return [{ status: "New", label: "Mark as new" }];
}

const alertDay = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" });

/** "Dec 2, 2026, 2:40 am" in Philippine time. */
export function alertTime(at: string): string {
  const d = new Date(at);
  return `${alertDay.format(d)}, ${time.format(d).replace(/\s?([AP])M$/i, (_, m: string) => ` ${m.toLowerCase()}m`)}`;
}

const pesos = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The evidence for one alert, beside its explanation (which already states the typical order): the figures the checks
 * compared, as short lines. Nothing here is computed beyond formatting.
 */
export function evidenceLines(detail: Pick<ProbeAnomalyDetail, "alert" | "figures" | "modelScore">): string[] {
  const { alert, figures: f, modelScore } = detail;
  const lines: string[] = [];
  lines.push(`${alert.aggregate ? "Total" : "Amount"}: ${pesos.format(alert.amount)}`);
  if (f.zAmount != null) lines.push(`Distance from usual (robust z-score, 3.5 or more is unusual): amount ${f.zAmount}${f.zUnits != null ? `, units ${f.zUnits}` : ""}`);
  if (modelScore != null) lines.push(`Model score: ${modelScore.toFixed(4)} (below 0 is unusual for this channel)`);
  if (alert.cashierName) lines.push(`Cashier: ${alert.cashierName}`);
  return lines;
}

/** The empty state for a filter: an empty feed, never confused with a feed that couldn't load. */
export function emptyAlertsMessage(filter: AnomalyFilter): string {
  return filter === "New" ? "No new anomaly alerts. Reviewed and dismissed alerts stay under their filters."
    : filter === "All" ? "No anomaly alerts for this branch yet."
    : `No ${filter.toLowerCase()} anomaly alerts.`;
}

/** A note when the stored alerts may be behind: the first scan hasn't finished, or the latest one failed. */
export function scanNote(scan: ProbeAnomalyPage["scan"] | null | undefined): string | null {
  if (!scan) return null;
  if (!scan.lastSuccessAt) return "Probe hasn't finished its first scan yet. Alerts appear here once it has.";
  if (scan.failing) return `The latest scan didn't finish; these alerts are as of ${alertTime(scan.lastSuccessAt)}.`;
  return null;
}

/**
 * Keeps only the newest request's answer: each call to next() supersedes the ones before, so a response for the
 * previous branch or page can never land under the current one.
 */
export function latestRequest() {
  let current = 0;
  return {
    next: () => ++current,
    isCurrent: (id: number) => id === current,
  };
}

// ── Model accuracy report (issue #49) ──
// The Isolation Forest behind anomaly alerts, as api-pos loaded it: what it learned from and how it was checked.

export interface ProbeModelChannel { segment: string; label: string; trained: boolean; trainingOrders: number }

export interface ProbeModelMetrics {
  precision: number;
  recall: number;
  f1: number;
  /** scikit-learn's matrix: rows are the proxy label (usual, unusual), columns the model (not flagged, flagged). */
  confusionMatrix: number[][] | null;
  labelSource: string | null;
}

export interface ProbeModelReport {
  deployed: boolean;
  problem: string | null;
  artifactId: string | null;
  trainedAt: string | null;
  trainedUntil: string | null;
  trainingDays: number | null;
  contamination: number | null;
  minTrainingOrders: number;
  channels: ProbeModelChannel[];
  metrics: ProbeModelMetrics | null;
  /** This model's own alerts in the viewer's branches, by review status. */
  reviews: { new: number; reviewed: number; dismissed: number };
  /**
   * The scanner's progress with this model (api-pos#53). A newly deployed model first re-checks past sales; until
   * `historyReplayed` is true its alerts may still be added. Absent from older api-pos versions.
   */
  scan?: { lastSuccessAt: string | null; failing: boolean; scannedWithArtifactId: string | null; historyReplayed: boolean };
}

/** True while a newly deployed model is still re-checking past sales. False when unknown (older api-pos). */
export const modelStillReplaying = (report: Pick<ProbeModelReport, "deployed" | "scan">) =>
  report.deployed && report.scan != null && !report.scan.historyReplayed;

/** "30.0%": one decimal, so a small recall like 2.1% doesn't read as 0%. */
export const percentText = (share: number | null | undefined) => (share == null || !Number.isFinite(share) ? "—" : `${(share * 100).toFixed(1)}%`);

/** The confusion matrix as named counts, or null when the artifact has none. */
export function confusionCounts(matrix: number[][] | null | undefined) {
  if (!matrix || matrix.length !== 2 || matrix.some((row) => row.length !== 2)) return null;
  const [[usualKept, usualFlagged], [unusualKept, unusualFlagged]] = matrix;
  return {
    usualKept, usualFlagged, unusualKept, unusualFlagged,
    flagged: usualFlagged + unusualFlagged,
    unusual: unusualKept + unusualFlagged,
    total: usualKept + usualFlagged + unusualKept + unusualFlagged,
  };
}

const reportDay = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" });

/** "180 days to Dec 5, 2026". */
export function trainingWindow(report: Pick<ProbeModelReport, "trainingDays" | "trainedUntil">): string {
  const end = report.trainedUntil ? reportDay.format(new Date(report.trainedUntil)) : null;
  if (report.trainingDays && end) return `${report.trainingDays} days to ${end}`;
  return end ? `To ${end}` : "—";
}

export const reportDate = (at: string | null) => (at ? reportDay.format(new Date(at)) : "—");
