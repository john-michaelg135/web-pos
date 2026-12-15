"use client";

// Issue #164: Manage → Settings. api-pos keeps the settings and the grants made by the General Manager or an Admin, and checks the caller on
// every read and write; this file only asks it and words the answers.

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { hasFullManageAccess, mayOpenManage } from "@/lib/portal/roles";
import { recallRevisit, rememberRevisit, revisitGeneration, type RevisitResource } from "@/lib/revisit-cache";
import { isAbort, sharedRead } from "@/lib/shared-read";
import { useRevisitScope } from "@/lib/useRevisitRead";

export type ManageSubtab = "orders" | "stocks" | "reports" | "pricing" | "access";

/** Every subtab, in page order, with what it is for. */
export const MANAGE_SUBTABS: readonly { key: ManageSubtab; label: string; description: string }[] = [
  { key: "orders", label: "Orders", description: "Institutional order minimum weight" },
  { key: "stocks", label: "Stocks", description: "When an item counts as low stock" },
  { key: "reports", label: "Reports", description: "Days the Sales Summary is sent automatically" },
  { key: "pricing", label: "Pricing", description: "Senior/PWD discount" },
  { key: "access", label: "Access", description: "What each Manager may open here" },
];

/** What the General Manager or an Admin may grant a Manager. Access and Reports stay with them. */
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

// ── Kept reads (lib/revisit-cache.ts) ──
//
// Opening Settings, switching subtabs and coming back paint the last answer at once instead of a skeleton, and one
// read in the background replaces it. Kept per signed-in reader, in this tab's memory only, for a few minutes.

const readKey = (resource: RevisitResource, key: string, generation: number) => `${resource}|${key}|g${generation}`;

export type ManageRead<T> = {
  /** The latest answer, kept or fresh; null before the first. */
  data: T | null;
  /** Why the read failed, when there is nothing to show (a failed refresh keeps the kept answer on screen). */
  error: string | null;
  /** Shows a value api-pos just returned from a save, and keeps it for the next visit. */
  set: (value: T) => void;
  reload: () => void;
};

export function useManageRead<T>(resource: RevisitResource, key: string, load: (signal: AbortSignal) => Promise<T>, enabled = true): ManageRead<T> {
  const scope = useRevisitScope();
  const [state, setState] = useState<{ for: string; data: T | null; error: string | null }>(() => ({
    for: `${scope}|${key}`,
    data: recallRevisit<T>(resource, scope, key)?.value ?? null,
    error: null,
  }));
  const [tick, setTick] = useState(0);

  // Another reader or key: start from what is kept for it, never from the previous one's answer.
  const id = `${scope}|${key}`;
  if (state.for !== id) setState({ for: id, data: recallRevisit<T>(resource, scope, key)?.value ?? null, error: null });

  useEffect(() => {
    if (!enabled || !scope) return;
    const generation = revisitGeneration(resource);
    const controller = new AbortController();
    sharedRead(readKey(resource, key, generation), load, { scope, signal: controller.signal }).then(
      (value) => {
        rememberRevisit(resource, scope, key, value, generation);
        setState({ for: `${scope}|${key}`, data: value, error: null });
      },
      (error) => {
        if (isAbort(error)) return;
        const reason = error instanceof Error && error.message ? error.message : "Settings could not be loaded. Try again.";
        // Refused: never keep showing what this reader may no longer see. Otherwise keep the kept answer.
        const refused = error instanceof ManageError && (error.status === 401 || error.status === 403);
        setState((s) => ({ for: `${scope}|${key}`, data: refused ? null : s.data, error: refused || s.data === null ? reason : null }));
      },
    );
    return () => controller.abort();
    // `load` is a stable module function per key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, scope, key, resource, tick]);

  const set = useCallback((value: T) => {
    rememberRevisit(resource, scope, key, value, revisitGeneration(resource));
    setState({ for: `${scope}|${key}`, data: value, error: null });
  }, [resource, scope, key]);
  const reload = useCallback(() => {
    setState((s) => ({ ...s, error: null }));
    setTick((t) => t + 1);
  }, []);

  return { data: state.data, error: state.error, set, reload };
}

/** Reads one answer into the kept copies ahead of time, unless a recent one is already kept. Errors are ignored. */
export function prefetchManage<T>(resource: RevisitResource, scope: string, key: string, load: (signal: AbortSignal) => Promise<T>): void {
  if (!scope || recallRevisit(resource, scope, key)) return;
  const generation = revisitGeneration(resource);
  sharedRead(readKey(resource, key, generation), load, { scope })
    .then((value) => { rememberRevisit(resource, scope, key, value, generation); })
    .catch(() => undefined);
}

/** The reads behind each subtab, so the page can load the others while the first one is shown. */
export const SUBTAB_READS: Record<ManageSubtab, { key: string; load: (signal: AbortSignal) => Promise<unknown> }[]> = {
  orders: [{ key: "settings/orders", load: (s) => manageApi.orders(s) }],
  stocks: [{ key: "settings/stocks", load: (s) => manageApi.stocks(s) }],
  reports: [
    { key: "settings/reports", load: (s) => manageApi.reports(s) },
    { key: "settings/reports/history", load: (s) => manageApi.reportHistory(s) },
  ],
  // The Senior/PWD card reads its own rule.
  pricing: [],
  access: [{ key: "access/grants", load: (s) => manageApi.grants(s) }],
};

export type ManageAccessState = { loading: boolean; subtabs: ManageSubtab[]; error: string | null };

const ALL_SUBTABS = MANAGE_SUBTABS.map((t) => t.key);

/**
 * The subtabs this person opens. The General Manager and Admin have all five at once (the Role decides); a Manager's come from
 * api-pos, so the sidebar shows Settings only once a grant is confirmed. The sidebar's answer is kept, so the page
 * opened from it starts with the same answer instead of asking again first. Other Roles never ask.
 */
export function useManageAccess(): ManageAccessState {
  const { user } = useAuth();
  const role = user?.role;
  const asks = mayOpenManage(role) && !hasFullManageAccess(role);
  const read = useManageRead<ManageAccess>("manage-access", "access/me", (signal) => manageApi.access(signal), asks);

  if (hasFullManageAccess(role)) return { loading: false, subtabs: ALL_SUBTABS, error: null };
  if (!asks) return { loading: false, subtabs: [], error: null };
  if (read.data) return { loading: false, subtabs: read.data.subtabs, error: null };
  return { loading: read.error === null, subtabs: [], error: read.error };
}

/** "Dec 15, 2026, 10:00 PM" in Manila time, whatever the device's zone. */
export const manilaDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", {
    timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  });
