// Issue #17: the Senior/PWD discount rule. Pure helpers ported from CRMS
// (features/management/senior-pwd-discount-format.ts): the form and api-pos apply the same checks.
import axios from "axios";
import { apiClient } from "@/components/module-pos/api";

export type DiscountKind = "percent" | "pesos";
export type DiscountPer = "day" | "week" | "month";
export const DISCOUNT_KINDS: readonly DiscountKind[] = ["percent", "pesos"];
export const DISCOUNT_PERIODS: readonly DiscountPer[] = ["day", "week", "month"];

/** ₱1,000,000, CRMS's MAX_THRESHOLD_IN_CENTAVOS. */
export const MAX_IN_CENTAVOS = 100_000_000;

/** `hundredths` is a percentage times 100 (500 = 5%) or centavos, by `kind`. The limit is centavos per period. */
export interface SeniorPwdDiscount { kind: DiscountKind; hundredths: number; limitInCentavos: number; per: DiscountPer }
export type DiscountResult = { ok: true; discount: SeniorPwdDiscount } | { ok: false; reason: string };

/** "₱1,500" or "₱125.50". */
export const pesos = (centavos: number) =>
  `₱${(centavos / 100).toLocaleString("en-PH", { minimumFractionDigits: centavos % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** "₱1,500.00": checkout and receipt amounts. */
export const peso2 = (amount: number) =>
  `₱${amount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A positive amount with up to two decimals ("1,500", "₱125.50", "5") in hundredths, or null. */
function hundredths(value: unknown): number | null {
  const text = typeof value === "string" ? value.trim().replace(/^₱\s*/, "") : typeof value === "number" ? String(value) : "";
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(text)) return null;
  return Math.round(Number(text.replace(/,/g, "")) * 100);
}

export function parseDiscount(input: unknown): DiscountResult {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const kind = DISCOUNT_KINDS.find((k) => k === o.kind);
  if (!kind) return { ok: false, reason: "Choose whether the discount is a percentage or an amount in pesos." };
  const per = DISCOUNT_PERIODS.find((p) => p === o.per);
  if (!per) return { ok: false, reason: "Choose whether the limit is per day, week or month." };

  const amount = hundredths(o.amount);
  if (amount === null) return { ok: false, reason: kind === "percent" ? "Enter the discount as a percentage such as 5 or 7.5." : "Enter the discount in whole pesos such as 30." };
  // POS only (api-pos checks the same): whole pesos, so the drawer never runs centavos short or over.
  if (kind === "pesos" && amount % 100 !== 0) return { ok: false, reason: "Enter the discount in whole pesos such as 30." };
  if (amount <= 0) return { ok: false, reason: "The discount must be more than zero." };
  if (kind === "percent" && amount > 10000) return { ok: false, reason: "A percentage discount can be at most 100%." };
  if (kind === "pesos" && amount > MAX_IN_CENTAVOS) return { ok: false, reason: `The discount can be at most ${pesos(MAX_IN_CENTAVOS)}.` };

  const limit = hundredths(o.limit);
  if (limit === null || limit % 100 !== 0) return { ok: false, reason: "Enter the limit in whole pesos such as 1500." };
  if (limit <= 0) return { ok: false, reason: "The limit must be more than ₱0." };
  if (limit > MAX_IN_CENTAVOS) return { ok: false, reason: `The limit can be at most ${pesos(MAX_IN_CENTAVOS)}.` };
  if (kind === "pesos" && amount > limit) return { ok: false, reason: `A discount of ${pesos(amount)} is over the limit of ${pesos(limit)} per ${per}.` };

  return { ok: true, discount: { kind, hundredths: amount, limitInCentavos: limit, per } };
}

/** "5% off, up to ₱1,500 per week". */
export function describeDiscount(d: SeniorPwdDiscount): string {
  const off = d.kind === "percent" ? `${d.hundredths / 100}%` : pesos(d.hundredths);
  return `${off} off, up to ${pesos(d.limitInCentavos)} per ${d.per}`;
}

// ── api-pos ───────────────────────────────────────────────────────────

export interface SavedSeniorPwdDiscount extends SeniorPwdDiscount {
  summary: string;
  changedByName?: string | null;
  changedAt?: string | null;
}

const RULE_URL = "/api-pos/pricing/senior-pwd-discount";

/** The plain-language reason api-pos gave, or a fallback. */
export function apiMessage(err: unknown, fallback: string): string {
  const data = axios.isAxiosError(err) ? err.response?.data : undefined;
  if (typeof data === "string" && data.trim()) return data;
  if (data && typeof data.message === "string" && data.message.trim()) return data.message;
  return fallback;
}

/** The saved rule. Throws when it can't be read: never treat that as the 5% default. */
export async function fetchSeniorPwdDiscount(url: string = RULE_URL): Promise<SavedSeniorPwdDiscount> {
  const { data } = await apiClient.instance.get<SavedSeniorPwdDiscount>(url);
  return data;
}

/**
 * Saves what the manager typed; api-pos checks it again and records who changed it. Manage → Settings → Pricing
 * (issue #164) passes its own address: the same rule and service, checked against the Manage grant instead.
 */
export async function saveSeniorPwdDiscount(
  input: { kind: DiscountKind; amount: string; limit: string; per: DiscountPer },
  url: string = RULE_URL,
): Promise<SavedSeniorPwdDiscount> {
  const { data } = await apiClient.instance.put<SavedSeniorPwdDiscount>(url, input);
  return data;
}

export interface SeniorPwdQuote {
  rule: SavedSeniorPwdDiscount;
  variationId: number;
  unitPrice: number;
  nominalDiscount: number;
  discount: number;
  reductionReason: "allowance" | "price" | "exhausted" | null;
  reductionMessage: string | null;
  allowanceLimit: number;
  allowanceUsedBefore: number;
  allowanceRemainingAfter: number;
  periodStart: string;
  periodEnd: string;
  subtotal: number;
  total: number;
}

export interface SeniorPwdQuoteRequest {
  locationId?: number | null;
  seniorPwdId: string;
  seniorPwdType: SeniorPwdIdType;
  seniorPwdVariationId?: number | null;
  items: { variationId: number; quantity: number }[];
}

export type SeniorPwdIdType = "Senior" | "PWD";

/** Checkout's preview, priced by the same api-pos code that saves the sale. */
export async function quoteSeniorPwd(request: SeniorPwdQuoteRequest): Promise<SeniorPwdQuote> {
  const { data } = await apiClient.instance.post<SeniorPwdQuote>("/api-pos/order-entry/senior-pwd-quote", request);
  return data;
}

/** A 409 from order creation: the discount moved after the cashier confirmed the total. */
export function changedQuote(err: unknown): { message: string; quote: SeniorPwdQuote } | null {
  if (!axios.isAxiosError(err) || err.response?.status !== 409) return null;
  const data = err.response.data;
  return data?.code === "senior_pwd_quote_changed" && data.quote ? { message: String(data.message ?? ""), quote: data.quote } : null;
}

/** The discount saved with a sale (api-pos SeniorPwdOrderDiscountDto). */
export interface SeniorPwdOrderDiscount {
  type?: SeniorPwdIdType | null;
  kind: DiscountKind;
  hundredths: number;
  limitInCentavos: number;
  per: DiscountPer;
  ruleSummary: string;
  variationId?: number | null;
  discountAmount: number;
  allowanceUsed: number;
  allowanceRemaining: number;
  periodStart?: string | null;
  reductionReason?: string | null;
  reductionMessage?: string | null;
}

/** The ID-type label printed on receipts. */
export const idTypeLabel = (type?: string | null) =>
  type === "PWD" ? "PWD" : type === "Senior" ? "Senior Citizen" : "Senior/PWD";

/** "••••4567": receipts never show the full ID number. */
export function maskId(id?: string | null): string | null {
  if (!id) return null;
  const key = normalizeIdNumber(id);
  return key.length <= 4 ? "••••" : `••••${key.slice(-4)}`;
}

/**
 * The storefront's rule for both ID types (brenraphaels-ecommerce lib/senior-pwd/id-fields.ts): 4–30 characters,
 * starting with a letter or digit, then letters, digits, hyphens or spaces. An ID valid online is valid in-store.
 */
export function idNumberError(_type: SeniorPwdIdType, id: string): string | null {
  const trimmed = id.trim();
  if (!trimmed) return "Required";
  if (trimmed.length < 4) return "The ID number must be at least 4 characters";
  if (trimmed.length > 30) return "The ID number must be at most 30 characters";
  if (!/^[A-Za-z0-9][A-Za-z0-9 -]*$/.test(trimmed)) return "Enter the letters, digits and hyphens from the ID number";
  return null;
}

/** Spaces, hyphens and case never make a different ID (storefront normalizeIdNumber). */
export const normalizeIdNumber = (id: string) => id.replace(/[\s-]+/g, "").toUpperCase();
