"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2, Percent } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import axios from "axios";
import { toast } from "@/lib/toast";
import {
  DISCOUNT_PERIODS,
  apiMessage,
  describeDiscount,
  fetchSeniorPwdDiscount,
  parseDiscount,
  saveSeniorPwdDiscount,
  type DiscountKind,
  type DiscountPer,
  type SavedSeniorPwdDiscount,
  type SeniorPwdDiscount,
} from "./seniorPwdDiscount";

const text = (hundredths: number) => String(hundredths / 100);
const sameRule = (a: SeniorPwdDiscount, b: SeniorPwdDiscount) =>
  a.kind === b.kind && a.hundredths === b.hundredths && a.limitInCentavos === b.limitInCentavos && a.per === b.per;

type Load = { state: "loading" } | { state: "failed"; reason: string } | { state: "ready"; saved: SavedSeniorPwdDiscount };

/** Why the saved rule couldn't be read, in words that say what to do. */
function loadFailure(err: unknown): string {
  const status = axios.isAxiosError(err) ? err.response?.status : undefined;
  if (status === 404) return "api-pos doesn't have the Senior/PWD discount yet. Update api-pos and apply its database migration.";
  if (status === 401 || status === 403) return "Your POS session can't read the discount. Sign in again.";
  if (status === undefined) return "api-pos could not be reached.";
  return apiMessage(err, "The current discount could not be loaded.");
}

/**
 * Issue #17: the Senior/PWD discount on Pricing Configuration, ported from the CRMS form.
 * Validated here and again on the server; confirm-first and never optimistic. Only a manager can save.
 */
export function SeniorPwdDiscountCard({ canEdit, url }: { canEdit: boolean; url?: string }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [kind, setKind] = useState<DiscountKind>("percent");
  const [amount, setAmount] = useState("");
  const [limit, setLimit] = useState("");
  const [per, setPer] = useState<DiscountPer>("week");
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const fill = (saved: SavedSeniorPwdDiscount) => {
    setKind(saved.kind);
    setAmount(text(saved.hundredths));
    setLimit(text(saved.limitInCentavos));
    setPer(saved.per);
  };

  const [loadKey, setLoadKey] = useState(0);
  const reload = () => { setLoad({ state: "loading" }); setLoadKey((k) => k + 1); };
  useEffect(() => {
    let active = true;
    fetchSeniorPwdDiscount(url).then(
      (saved) => { if (active) { setLoad({ state: "ready", saved }); fill(saved); } },
      (err) => { if (active) setLoad({ state: "failed", reason: loadFailure(err) }); },
    );
    return () => { active = false; };
  }, [loadKey, url]);

  const current = load.state === "ready" ? load.saved : null;
  const parsed = parseDiscount({ kind, amount, limit, per });
  const filled = amount.trim() !== "" && limit.trim() !== "";
  const error = filled && !parsed.ok ? parsed.reason : null;
  const unchanged = parsed.ok && current !== null && sameRule(parsed.discount, current);
  // As in CRMS, a manager can still set the rule when the saved one couldn't be read;
  // the summary says it is unknown and the confirmation says so too.
  const editable = canEdit && load.state !== "loading";

  const save = async () => {
    if (!parsed.ok || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await saveSeniorPwdDiscount({ kind, amount, limit, per }, url);
      // The summary moves only once api-pos has saved it.
      setLoad({ state: "ready", saved });
      fill(saved);
      setConfirming(false);
      toast.success("Senior/PWD discount saved.");
    } catch (err) {
      // Keep the edits so the manager can fix them; the saved rule is unchanged.
      setSaveError(apiMessage(err, "The discount could not be saved. Try again."));
      setConfirming(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardContent className="p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Percent className="h-4 w-4" aria-hidden />
          </div>
          <div className="min-w-0">
            <h3 className="m-0 text-base font-bold text-foreground">Senior/PWD discount</h3>
            <p className="m-0 mt-1 text-sm text-muted-foreground">
              What a Senior Citizen or PWD gets off one item in an in-store sale, after the cashier checks their ID, and the most
              they can get in a period. The discount is rounded to the nearest peso so the customer pays a whole
              peso amount. Sales already made keep the rule they were made under.
            </p>
          </div>
        </div>

        {/* Arbitrary width: this project's --spacing-xl token hijacks Tailwind's max-w-xl. */}
        <div className="grid w-full grid-cols-1 sm:grid-cols-[minmax(0,1fr)_11rem] items-end gap-3 max-w-[40rem]">
          <div className="space-y-1.5">
            <Label htmlFor="pwd-discount-amount">Discount</Label>
            <Input
              id="pwd-discount-amount"
              inputMode="decimal"
              value={amount}
              disabled={!editable || saving}
              onChange={(e) => { setAmount(e.target.value); setSaveError(null); }}
              aria-invalid={error ? true : undefined}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pwd-discount-kind">Type</Label>
            <Select value={kind} disabled={!editable || saving} onValueChange={(v) => { setKind(v as DiscountKind); setSaveError(null); }}>
              <SelectTrigger id="pwd-discount-kind"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="percent">Percentage (%)</SelectItem>
                <SelectItem value="pesos">Pesos (₱)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pwd-discount-limit">Limit (₱)</Label>
            <Input
              id="pwd-discount-limit"
              inputMode="decimal"
              value={limit}
              disabled={!editable || saving}
              onChange={(e) => { setLimit(e.target.value); setSaveError(null); }}
              aria-invalid={error ? true : undefined}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pwd-discount-per">Per</Label>
            <Select value={per} disabled={!editable || saving} onValueChange={(v) => { setPer(v as DiscountPer); setSaveError(null); }}>
              <SelectTrigger id="pwd-discount-per"><SelectValue /></SelectTrigger>
              <SelectContent>
                {DISCOUNT_PERIODS.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>
        {error && <p role="alert" className="m-0 text-xs text-destructive">{error}</p>}
        {saveError && <p role="alert" className="m-0 text-xs text-destructive">{saveError}</p>}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          {load.state === "loading" && <p className="m-0 text-xs text-muted-foreground">Loading the current discount…</p>}
          {load.state === "failed" && (
            <p role="status" className="m-0 text-xs text-amber-700 dark:text-amber-400">
              The current discount could not be loaded: {load.reason}{" "}
              <button type="button" onClick={reload} className="underline font-semibold">Reload</button>
            </p>
          )}
          {current && (
            <p className="m-0 text-xs text-muted-foreground">
              Current: <span className="font-semibold text-foreground">{current.summary}</span>
              {current.changedByName && <> · changed by {current.changedByName}</>}
            </p>
          )}
          {canEdit ? (
            <Button size="sm" disabled={!editable || !parsed.ok || unchanged || saving} onClick={() => setConfirming(true)}>
              Save discount
            </Button>
          ) : (
            <p className="m-0 text-xs text-muted-foreground">Only a manager can change the discount.</p>
          )}
        </div>
      </CardContent>

      {confirming && parsed.ok && typeof document !== "undefined" && createPortal(
        <>
          <div onClick={() => !saving && setConfirming(false)} style={{ position: "fixed", inset: 0, zIndex: 100000, backgroundColor: "rgba(0, 0, 0, 0.5)" }} />
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="pwd-discount-confirm-title"
            onKeyDown={(e) => e.key === "Escape" && !saving && setConfirming(false)}
            className="rounded-[1rem] border border-border bg-card text-foreground shadow-2xl p-6 space-y-4"
            style={{ position: "fixed", top: "50%", left: "50%", transform: "translate(-50%, -50%)", zIndex: 100001, width: "min(440px, calc(100vw - 32px))" }}
          >
            <h2 id="pwd-discount-confirm-title" className="m-0 text-lg font-bold">Change the Senior/PWD discount?</h2>
            <p className="m-0 text-sm text-muted-foreground">
              From {current ? current.summary : "an unknown rule"} to{" "}
              <strong className="text-foreground">{describeDiscount(parsed.discount)}</strong>. Every register uses it from the next sale.
              Sales already made are not changed.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={saving} onClick={() => setConfirming(false)}>Cancel</Button>
              <Button disabled={saving} onClick={save}>
                {saving ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving…</> : "Save discount"}
              </Button>
            </div>
          </div>
        </>,
        document.body,
      )}
    </Card>
  );
}
