"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, Check, History, Loader2, Lock, Package, RefreshCw, Scale, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { SeniorPwdDiscountCard } from "@/components/module-pos/SeniorPwdDiscountCard";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { compactSubtabClass, subtabClass, subtabListClass } from "@/components/ui/subtab-styles";
import { useAuth } from "@/context/AuthContext";
import { hasFullManageAccess } from "@/lib/portal/roles";
import {
  GRANTABLE_SUBTABS, MANAGE_SUBTABS, SENIOR_PWD_MANAGE_URL, WEEKDAYS, describeDays, manageApi, manilaDateTime, sameDays,
  SUBTAB_READS, prefetchManage, subtabLabel, useManageAccess, useManageRead, wholeNumber, type ManageSubtab, type ManagerGrant, type OrdersSetting,
  type ReportScheduleChange, type ReportsSetting, type StocksSetting,
} from "@/lib/manage";
import { invalidateRevisits } from "@/lib/revisit-cache";
import { useRevisitScope } from "@/lib/useRevisitRead";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";

type Load<T> = { state: "loading" } | { state: "failed"; reason: string } | { state: "ready"; value: T };

const message = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

/**
 * Reads one setting through the kept copies (lib/manage.ts useManageRead): a revisit or a subtab switch paints the
 * last answer at once while one read checks it. Never shows a value api-pos didn't send.
 */
function useSetting<T>(key: string, read: (signal: AbortSignal) => Promise<T>) {
  const r = useManageRead<T>("manage-settings", key, read);
  const load: Load<T> = r.data !== null ? { state: "ready", value: r.data }
    : r.error !== null ? { state: "failed", reason: r.error }
    : { state: "loading" };
  const setLoad = (next: Load<T>) => { if (next.state === "ready") r.set(next.value); };
  return { load, setLoad, reload: r.reload };
}

function SectionCard({ icon, title, description, children }: { icon: ReactNode; title: string; description: ReactNode; children: ReactNode }) {
  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden>
            {icon}
          </div>
          <div className="min-w-0">
            <h3 className="m-0 text-base font-bold text-foreground">{title}</h3>
            <div className="m-0 mt-1 text-sm text-muted-foreground">{description}</div>
          </div>
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

function LoadFailed({ reason, onRetry }: { reason: string; onRetry: () => void }) {
  return (
    <p role="alert" className="m-0 flex flex-wrap items-center gap-2 text-sm text-destructive">
      {reason}
      <Button size="sm" variant="outline" onClick={onRetry}><RefreshCw className="h-3.5 w-3.5" aria-hidden /> Try again</Button>
    </p>
  );
}

function FieldSkeleton() {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-9 w-full max-w-[20rem]" />
    </div>
  );
}

/** One whole-number setting: the saved value, an input, Save, and what went wrong. */
function NumberSetting({
  id, label, unit, saved, min, max, what, onSave,
}: {
  id: string; label: string; unit: string; saved: number; min: number; max: number; what: string;
  onSave: (value: number) => Promise<void>;
}) {
  const [text, setText] = useState(String(saved));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const parsed = wholeNumber(text, min, max, what);
  const unchanged = parsed.ok && parsed.value === saved;
  const error = text.trim() !== "" && !parsed.ok ? parsed.reason : null;

  const save = async () => {
    if (!parsed.ok || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(parsed.value);
    } catch (err) {
      // The input keeps what was typed; the saved value shown above is unchanged.
      setSaveError(message(err, "The setting could not be saved. Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => { e.preventDefault(); void save(); }}
      noValidate
    >
      <Label htmlFor={id}>{label}</Label>
      <div className="flex w-full max-w-[28rem] flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Input
            id={id}
            inputMode="numeric"
            value={text}
            disabled={saving}
            onChange={(e) => { setText(e.target.value); setSaveError(null); }}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${id}-help`}
            className="pr-14"
          />
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">{unit}</span>
        </div>
        <Button type="submit" disabled={!parsed.ok || unchanged || saving}>
          {saving ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving…</> : "Save"}
        </Button>
      </div>
      <p id={`${id}-help`} className="m-0 text-xs text-muted-foreground">
        A whole number from {min.toLocaleString("en-PH")} to {max.toLocaleString("en-PH")}.
      </p>
      {error && <p role="alert" className="m-0 text-xs text-destructive">{error}</p>}
      {saveError && <p role="alert" className="m-0 text-xs text-destructive">{saveError}</p>}
    </form>
  );
}

// ── Orders ──

function OrdersTab() {
  const { load, setLoad, reload } = useSetting<OrdersSetting>("settings/orders", manageApi.orders);

  return (
    <SectionCard
      icon={<Scale className="h-4 w-4" />}
      title="Institutional order minimum"
      description={
        <>
          An order is institutional when its products weigh at least this much in total. An order at exactly the minimum
          qualifies; anything lighter can&apos;t be placed as institutional. Sales Processing and the server use the same value.
          Orders already placed are not changed.
        </>
      }
    >
      {load.state === "loading" && <FieldSkeleton />}
      {load.state === "failed" && <LoadFailed reason={load.reason} onRetry={reload} />}
      {load.state === "ready" && (
        <>
          <p className="m-0 text-sm">
            Current minimum: <strong>{load.value.minimumKg.toLocaleString("en-PH")} {load.value.unit}</strong>
            {!load.value.saved && <span className="text-muted-foreground"> (the system default)</span>}
          </p>
          <NumberSetting
            key={load.value.minimumKg}
            id="manage-institutional-min"
            label="Minimum weight per order"
            unit={load.value.unit}
            saved={load.value.minimumKg}
            min={1}
            max={load.value.max}
            what="minimum weight"
            onSave={async (minimumKg) => {
              const saved = await manageApi.saveOrders(minimumKg);
              setLoad({ state: "ready", value: saved });
              toast.success(`Institutional orders now need at least ${saved.minimumKg} ${saved.unit}.`);
            }}
          />
        </>
      )}
    </SectionCard>
  );
}

// ── Stocks ──

function StocksTab() {
  const { load, setLoad, reload } = useSetting<StocksSetting>("settings/stocks", manageApi.stocks);

  return (
    <SectionCard
      icon={<Package className="h-4 w-4" />}
      title="Low-stock threshold"
      description={
        <>
          An item is low stock when its quantity is{" "}<strong>below</strong>{" "}this number: at a threshold of 20, 19 is low and
          20 is not. An item with its own threshold keeps it and ignores this one. 0 turns the store-wide threshold off.
          Stock Management and the low-stock alerts use the saved value; an alert is raised the next time an item&apos;s
          stock changes.
        </>
      }
    >
      {load.state === "loading" && <FieldSkeleton />}
      {load.state === "failed" && <LoadFailed reason={load.reason} onRetry={reload} />}
      {load.state === "ready" && (
        <>
          <p className="m-0 text-sm">
            Current threshold: <strong>{load.value.threshold.toLocaleString("en-PH")} {load.value.unit}</strong>
            {!load.value.saved && <span className="text-muted-foreground"> (the system default)</span>}
            {load.value.itemOverrides > 0 && (
              <span className="text-muted-foreground">
                {" "}· {load.value.itemOverrides.toLocaleString("en-PH")} stock {load.value.itemOverrides === 1 ? "item has" : "items have"} its own threshold
              </span>
            )}
          </p>
          <NumberSetting
            key={load.value.threshold}
            id="manage-low-stock"
            label="Minimum stock per item"
            unit={load.value.unit}
            saved={load.value.threshold}
            min={0}
            max={load.value.max}
            what="low-stock threshold"
            onSave={async (threshold) => {
              const saved = await manageApi.saveStocks(threshold);
              setLoad({ state: "ready", value: saved });
              // Stock Management's kept rows were classed with the old threshold.
              invalidateRevisits(["stock-levels"]);
              toast.success(saved.threshold === 0 ? "The store-wide low-stock threshold is off." : `Items below ${saved.threshold} units are now low stock.`);
            }}
          />
        </>
      )}
    </SectionCard>
  );
}

// ── Reports ──

/** Monday to Sunday as toggle buttons: each one says whether the Sales Summary goes out that day. */
export function DaySelector({ value, onChange, disabled }: { value: readonly string[]; onChange: (days: string[]) => void; disabled?: boolean }) {
  return (
    <div role="group" aria-label="Days the Sales Summary is sent automatically" className="grid w-full max-w-[42rem] grid-cols-7 overflow-hidden rounded-xl border border-border">
      {WEEKDAYS.map((day, i) => {
        const on = value.includes(day);
        return (
          <button
            key={day}
            type="button"
            aria-pressed={on}
            aria-label={day}
            disabled={disabled}
            onClick={() => onChange(on ? value.filter((d) => d !== day) : WEEKDAYS.filter((d) => d === day || value.includes(d)))}
            className={cn(
              "flex min-w-0 flex-col items-center gap-0.5 px-1 py-2.5 text-sm font-semibold transition-colors focus-visible:relative focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
              i > 0 && "border-l border-border",
              on ? "bg-[#5B2A86] text-white" : "bg-card text-muted-foreground hover:bg-muted",
            )}
          >
            <span aria-hidden>{day.slice(0, 3)}</span>
            <span aria-hidden className="flex h-3.5 items-center">{on ? <Check className="h-3.5 w-3.5" /> : <span className="h-1.5 w-1.5 rounded-full bg-current opacity-40" />}</span>
          </button>
        );
      })}
    </div>
  );
}

function ReportsTab() {
  const { load, setLoad, reload } = useSetting<ReportsSetting>("settings/reports", manageApi.reports);
  const history = useSetting<{ changes: ReportScheduleChange[] }>("settings/reports/history", manageApi.reportHistory);
  const [days, setDays] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const saved = load.state === "ready" ? load.value : null;
  const selected = days ?? saved?.days ?? [];
  const changed = saved !== null && !sameDays(selected, saved.days);

  const save = async () => {
    if (!changed || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const next = await manageApi.saveReports(selected);
      setLoad({ state: "ready", value: next });
      setDays(null);
      history.reload();
      toast.success(next.days.length === 0 ? "Automatic Sales Summary submission is off." : `Sales Summary will be sent: ${next.summary}.`);
    } catch (err) {
      // The saved schedule is still the one in force; the selection stays so it can be saved again.
      setSaveError(message(err, "The schedule could not be saved. Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <SectionCard
        icon={<CalendarDays className="h-4 w-4" />}
        title="Automatic Sales Summary"
        description={
          <>
            The all-locations Sales Summary is emailed to the owner at {saved?.cutoffTime ?? "10:00 PM"} Manila time on the
            days selected. Each day is decided at its 10:00 PM cutoff: a day switched off before then is skipped, and a
            day already sent or retrying is not affected. With no day selected nothing is sent automatically. Signing and
            submitting the report yourself works as before.
          </>
        }
      >
        {load.state === "loading" && <Skeleton className="h-16 w-full max-w-[42rem]" />}
        {load.state === "failed" && <LoadFailed reason={load.reason} onRetry={reload} />}
        {saved && (
          <>
            <DaySelector value={selected} onChange={(d) => { setDays(d); setSaveError(null); }} disabled={saving} />
            <div className="space-y-1 text-sm" aria-live="polite">
              <p className="m-0">
                {changed ? "New selection: " : "Sent on: "}
                <strong>{describeDays(selected)}</strong>
                {changed && <span className="text-muted-foreground"> (not saved yet; still sent on {saved.summary.toLowerCase() === "every day" ? "every day" : saved.summary})</span>}
              </p>
              {!changed && (
                <p className="m-0 text-xs text-muted-foreground">
                  {saved.nextRunAt ? `Next automatic submission: ${manilaDateTime(saved.nextRunAt)}.` : "No automatic submission is scheduled."}
                  {saved.changedByName && saved.changedAt && <> Last changed by {saved.changedByName} on {manilaDateTime(saved.changedAt)}.</>}
                </p>
              )}
              {changed && selected.length === 0 && (
                <p className="m-0 text-xs text-amber-700 dark:text-amber-400">With no day selected, the Sales Summary won&apos;t be sent automatically.</p>
              )}
            </div>
            {saveError && <p role="alert" className="m-0 text-xs text-destructive">{saveError}</p>}
            <div className="flex flex-wrap gap-2">
              <Button onClick={save} disabled={!changed || saving}>
                {saving ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving…</> : "Save schedule"}
              </Button>
              {changed && <Button variant="outline" disabled={saving} onClick={() => { setDays(null); setSaveError(null); }}>Discard changes</Button>}
            </div>
          </>
        )}
      </SectionCard>

      <SectionCard icon={<History className="h-4 w-4" />} title="Schedule history" description="Every saved change to the days, newest first.">
        {history.load.state === "loading" && <Skeleton className="h-24 w-full" />}
        {history.load.state === "failed" && <LoadFailed reason={history.load.reason} onRetry={history.reload} />}
        {history.load.state === "ready" && (history.load.value.changes.length === 0 ? (
          <p className="m-0 text-sm text-muted-foreground">No changes yet. The Sales Summary has been sent every day.</p>
        ) : (
          <ol className="m-0 list-none space-y-0 divide-y divide-border p-0" aria-label="Schedule changes">
            {history.load.value.changes.map((c) => (
              <li key={c.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                <div className="min-w-0 text-sm">
                  <p className="m-0"><span className="text-muted-foreground">From</span> {c.previousSummary} <span className="text-muted-foreground">to</span> <strong>{c.newSummary}</strong></p>
                  <p className="m-0 text-xs text-muted-foreground">{c.actorName}{c.actorRole ? ` · ${c.actorRole}` : ""}</p>
                </div>
                <time dateTime={c.changedAt} className="shrink-0 text-xs text-muted-foreground">{manilaDateTime(c.changedAt)}</time>
              </li>
            ))}
          </ol>
        ))}
      </SectionCard>
    </div>
  );
}

// ── Access ──

function GrantRow({ manager, onSaved }: { manager: ManagerGrant; onSaved: (saved: ManagerGrant) => void }) {
  const [subtabs, setSubtabs] = useState<ManageSubtab[]>(manager.subtabs);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const changed = !sameDays(subtabs, manager.subtabs);

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await manageApi.saveGrant(manager.portalUserId, subtabs);
      onSaved(saved);
      toast.success(saved.subtabs.length === 0
        ? `${saved.name} no longer has access to Settings.`
        : `${saved.name} can now open ${saved.subtabs.map(subtabLabel).join(", ")}.`);
    } catch (err) {
      setSaveError(message(err, "The access could not be saved. Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <li className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between">
      <div className="min-w-0">
        <p className="m-0 font-semibold text-foreground">{manager.name}</p>
        <p className="m-0 text-xs text-muted-foreground">
          {manager.role} · {manager.subtabs.length === 0 ? "No access" : `Can open ${manager.subtabs.map(subtabLabel).join(", ")}`}
          {manager.grantedByName && manager.updatedAt && <> · by {manager.grantedByName}, {manilaDateTime(manager.updatedAt)}</>}
        </p>
        {saveError && <p role="alert" className="m-0 mt-1 text-xs text-destructive">{saveError}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={`Settings ${manager.name} may open`} className="flex flex-wrap gap-2">
          {GRANTABLE_SUBTABS.map((key) => {
            const on = subtabs.includes(key);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                disabled={saving}
                onClick={() => { setSaveError(null); setSubtabs(on ? subtabs.filter((s) => s !== key) : GRANTABLE_SUBTABS.filter((s) => s === key || subtabs.includes(s))); }}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                  on ? "border-[#5B2A86] bg-[#5B2A86] text-white" : "border-border bg-card text-muted-foreground hover:bg-muted",
                )}
              >
                {on && <Check className="h-3 w-3" aria-hidden />}
                {subtabLabel(key)}
              </button>
            );
          })}
        </div>
        <Button size="sm" onClick={save} disabled={!changed || saving} aria-label={`Save access for ${manager.name}`}>
          {saving ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving…</> : "Save"}
        </Button>
      </div>
    </li>
  );
}

function AccessTab() {
  const { load, setLoad, reload } = useSetting("access/grants", manageApi.grants);

  return (
    <SectionCard
      icon={<ShieldCheck className="h-4 w-4" />}
      title="Manager access"
      description={
        <>
          Choose what each Manager may open in Settings. A change applies on their next request; removing every part
          takes Settings out of their sidebar. Reports and Access always stay with the General Manager and Admins.
        </>
      }
    >
      {load.state === "loading" && <Skeleton className="h-32 w-full" />}
      {load.state === "failed" && <LoadFailed reason={load.reason} onRetry={reload} />}
      {load.state === "ready" && (load.value.managers.length === 0 ? (
        <p className="m-0 text-sm text-muted-foreground">No Managers have POS access in the Enterprise Portal yet.</p>
      ) : (
        <ul className="m-0 list-none divide-y divide-border p-0" aria-label="Managers">
          {load.value.managers.map((m) => (
            <GrantRow
              key={`${m.portalUserId}:${m.subtabs.join(",")}`}
              manager={m}
              onSaved={(saved) => setLoad({
                state: "ready",
                value: { ...load.value, managers: load.value.managers.map((x) => (x.portalUserId === saved.portalUserId ? { ...x, ...saved } : x)) },
              })}
            />
          ))}
        </ul>
      ))}
    </SectionCard>
  );
}

// ── The page ──

function NoManageAccess() {
  return (
    <div className="flex min-h-[50vh] w-full flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="flex size-14 items-center justify-center rounded-full bg-muted">
        <Lock className="size-6 text-muted-foreground" aria-hidden />
      </div>
      <div className="flex w-full max-w-[36rem] flex-col items-center gap-2">
        <h2 className="text-title-sm font-semibold text-foreground">You don&apos;t have access to Settings</h2>
        <p className="text-sm text-muted-foreground">The General Manager or an Admin decides which Managers may open Settings. Ask them if you need it.</p>
      </div>
    </div>
  );
}

export function ManageSettingsSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading Settings">
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

const PANELS: Record<ManageSubtab, () => ReactNode> = {
  orders: () => <OrdersTab />,
  stocks: () => <StocksTab />,
  reports: () => <ReportsTab />,
  pricing: () => <SeniorPwdDiscountCard canEdit url={SENIOR_PWD_MANAGE_URL} />,
  access: () => <AccessTab />,
};

/**
 * Manage → Settings (issue #164): Orders, Stocks, Reports, Pricing and Access. The General Manager and Admin see all
 * five; a Manager sees what was granted to them. api-pos checks the grant again on every read and write.
 */
export function ViewManageSettings() {
  const { user } = useAuth();
  const access = useManageAccess();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const scope = useRevisitScope();
  const granted = access.subtabs.join(",");

  // While the first subtab shows, read the others in the background, so switching to them paints at once.
  useEffect(() => {
    if (!granted || !scope) return;
    const timer = setTimeout(() => {
      for (const key of granted.split(",") as ManageSubtab[])
        for (const read of SUBTAB_READS[key]) prefetchManage("manage-settings", scope, read.key, read.load);
    }, 400);
    return () => clearTimeout(timer);
  }, [granted, scope]);

  if (access.loading) return <ManageSettingsSkeleton />;
  if (access.error && access.subtabs.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader title="Settings" />
        <p role="alert" className="text-sm text-destructive">{access.error}</p>
      </div>
    );
  }
  if (access.subtabs.length === 0) return <NoManageAccess />;

  const tabs = MANAGE_SUBTABS.filter((t) => access.subtabs.includes(t.key));
  const asked = params.get("tab");
  const current = tabs.find((t) => t.key === asked)?.key ?? tabs[0].key;
  const deniedTab = asked && !tabs.some((t) => t.key === asked) && MANAGE_SUBTABS.some((t) => t.key === asked);

  const select = (key: string) => {
    const next = new URLSearchParams(params.toString());
    next.set("tab", key);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        subtitle={hasFullManageAccess(user?.role)
          ? "Company-wide settings for every branch, and what each Manager may change."
          : "Company-wide settings the General Manager or an Admin lets you change. They apply to every branch."}
      />
      {deniedTab && (
        <p role="status" className="m-0 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          You don&apos;t have access to {subtabLabel(asked)}. Showing {subtabLabel(current)} instead.
        </p>
      )}
      <Tabs value={current} onValueChange={select} className="space-y-5">
        <div className="overflow-x-auto">
          <TabsList className={subtabListClass} aria-label="Settings">
            {tabs.map((t) => (
              <TabsTrigger key={t.key} value={t.key} className={cn(subtabClass, compactSubtabClass)} title={t.description}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {tabs.map((t) => (
          <TabsContent key={t.key} value={t.key} className="mt-0">
            {t.key === current && PANELS[t.key]()}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
