"use client";

// Issue #164: Manage → Settings. api-pos keeps the settings and the General Manager's grants and checks the caller on
// every read and write; this file only asks it and words the answers.

import { useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { isGeneralManager, mayOpenManage } from "@/lib/portal/roles";
import { isAbort, sharedRead } from "@/lib/shared-read";

export type ManageSubtab = "orders" | "stocks" | "reports" | "pricing" | "access";

/** Every subtab, in page order, with what it is for. */
export const MANAGE_SUBTABS: readonly { key: ManageSubtab; label: string; description: string }[] = [
  { key: "orders", label: "Orders", description: "Institutional order minimum weight" },
  { key: "stocks", label: "Stocks", description: "When an item counts as low stock" },
  { key: "reports", label: "Reports", description: "Days the Sales Summary is sent automatically" },
  { key: "pricing", label: "Pricing", description: "Senior/PWD discount" },
  { key: "access", label: "Access", description: "What each Manager may open here" },
];

/** What the General Manager may grant a Manager. Access and Reports stay with the General Manager. */
export const GRANTABLE_SUBTABS: readonly ManageSubtab[] = ["orders", "stocks", "pricing"];

export const subtabLabel = (key: string) => MANAGE_SUBTABS.find((t) => t.key === key)?.label ?? key;

/** Monday first, as api-pos names them. */
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** "Every day", "No days", "Monday", "Monday and Friday", "Monday, Wednesday and Friday", in week order. */
export function describeDays(days: readonly string[]): string {
  const sorted = WEEKDAYS.filter((d) => days.includes(d));
  if (sorted.length === 7) return "Every day";
  if (sorted.length === 0) return "No days";
  if (sorted.length === 1) return sorted[0];
  return `${sorted.slice(0, -1).join(", ")} and ${sorted[sorted.length - 1]}`;
}

export const sameDays = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((d) => b.includes(d));

/** A whole number from min to max, or the reason it isn't, matching api-pos's check. */
export function wholeNumber(text: string, min: number, max: number, what: string): { ok: true; value: number } | { ok: false; reason: string } {
  const trimmed = text.trim().replace(/,/g, "");
  if (trimmed === "") return { ok: false, reason: `Enter the ${what}.` };
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return { ok: false, reason: `The ${what} must be a number.` };
  const value = Number(trimmed);
  if (!Number.isInteger(value)) return { ok: false, reason: `The ${what} must be a whole number.` };
  if (value < min || value > max) return { ok: false, reason: `The ${what} must be from ${min.toLocaleString("en-PH")} to ${max.toLocaleString("en-PH")}.` };
  return { ok: true, value };
}

// ── api-pos ──

export interface ManageAccess {
  role: string;
  isGeneralManager: boolean;
  subtabs: ManageSubtab[];
}

export interface OrdersSetting { minimumKg: number; unit: string; max: number; saved: boolean }
export interface StocksSetting { threshold: number; unit: string; max: number; saved: boolean; itemOverrides: number }
export interface ReportsSetting {
  days: Weekday[];
  summary: string;
  cutoffTime: string;
  timeZone: string;
  nextRunAt: string | null;
  changedByName: string | null;
  changedAt: string | null;
}
export interface ReportScheduleChange {
  id: number;
  actorName: string;
  actorRole: string | null;
  changedAt: string;
  previousDays: Weekday[];
  newDays: Weekday[];
  previousSummary: string;
  newSummary: string;
}
export interface ManagerGrant {
  portalUserId: string;
  name: string;
  username: string;
  role: string;
  subtabs: ManageSubtab[];
  grantedByName: string | null;
  updatedAt: string | null;
}

export const MANAGE_API = "/api-pos/manage";
export const SENIOR_PWD_MANAGE_URL = `${MANAGE_API}/settings/pricing/senior-pwd-discount`;

/** A failed api-pos answer, with its status so the page can tell "not allowed" from "try again". */
export class ManageError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      cache: "no-store",
      credentials: "same-origin",
      ...init,
      headers: init?.body ? { "content-type": "application/json", ...init.headers } : init?.headers,
    });
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new ManageError("api-pos could not be reached. Check the connection and try again.", 0);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    const fallback =
      response.status === 403 ? "You don't have access to this part of Settings."
      : response.status === 401 ? "Your POS session has ended. Sign in again."
      : "Settings could not be loaded. Try again.";
    throw new ManageError(body?.message?.trim() || fallback, response.status);
  }
  return (await response.json()) as T;
}

const get = <T,>(path: string, signal?: AbortSignal) => call<T>(`${MANAGE_API}${path}`, { signal });
const put = <T,>(path: string, body: unknown) => call<T>(`${MANAGE_API}${path}`, { method: "PUT", body: JSON.stringify(body) });

export const manageApi = {
  access: (signal?: AbortSignal) => get<ManageAccess>("/access/me", signal),
  orders: (signal?: AbortSignal) => get<OrdersSetting>("/settings/orders", signal),
  saveOrders: (minimumKg: number) => put<OrdersSetting>("/settings/orders", { minimumKg }),
  stocks: (signal?: AbortSignal) => get<StocksSetting>("/settings/stocks", signal),
  saveStocks: (threshold: number) => put<StocksSetting>("/settings/stocks", { threshold }),
  reports: (signal?: AbortSignal) => get<ReportsSetting>("/settings/reports", signal),
  saveReports: (days: readonly string[]) => put<ReportsSetting>("/settings/reports", { days }),
  reportHistory: (signal?: AbortSignal) => get<{ changes: ReportScheduleChange[] }>("/settings/reports/history", signal),
  grants: (signal?: AbortSignal) => get<{ grantable: ManageSubtab[]; managers: ManagerGrant[] }>("/access/grants", signal),
  saveGrant: (portalUserId: string, subtabs: readonly ManageSubtab[]) =>
    put<ManagerGrant>(`/access/grants/${encodeURIComponent(portalUserId)}`, { subtabs }),
};

/** Who may open which subtab. Reads once per person and shares the answer between the sidebar and the page. */
export function readManageAccess(who: string, options: { fresh?: boolean; signal?: AbortSignal } = {}) {
  return sharedRead(`${MANAGE_API}/access/me`, (signal) => manageApi.access(signal), { scope: who, ...options });
}

export type ManageAccessState = { loading: boolean; subtabs: ManageSubtab[]; error: string | null };

/**
 * The subtabs this person opens. The General Manager has all five at once (the Role decides); a Manager's come from
 * api-pos, so the sidebar shows Settings only once a grant is confirmed. Other Roles never ask.
 */
export function useManageAccess(): ManageAccessState {
  const { user } = useAuth();
  const role = user?.role;
  const who = user?.username ?? "";
  const asks = mayOpenManage(role) && !isGeneralManager(role);
  const [state, setState] = useState<{ for: string; subtabs: ManageSubtab[]; error: string | null } | null>(null);

  useEffect(() => {
    if (!asks) return;
    const controller = new AbortController();
    readManageAccess(who, { signal: controller.signal }).then(
      (access) => setState({ for: who, subtabs: access.subtabs, error: null }),
      (error) => { if (!isAbort(error)) setState({ for: who, subtabs: [], error: error instanceof Error ? error.message : String(error) }); },
    );
    return () => controller.abort();
  }, [asks, who]);

  if (isGeneralManager(role)) return { loading: false, subtabs: MANAGE_SUBTABS.map((t) => t.key), error: null };
  if (!asks) return { loading: false, subtabs: [], error: null };
  if (!state || state.for !== who) return { loading: true, subtabs: [], error: null };
  return { loading: false, subtabs: state.subtabs, error: state.error };
}

/** "Dec 15, 2026, 10:00 PM" in Manila time, whatever the device's zone. */
export const manilaDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", {
    timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  });
