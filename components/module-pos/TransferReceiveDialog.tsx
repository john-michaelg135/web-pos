"use client";

import { useEffect, useState } from "react";
import { useSingleFlight } from "@/hooks/use-single-flight";
import { toast } from "@/lib/toast";
import { apiClient } from "@/components/module-pos/api";
import { Button } from "@/components/ui/button";
import { CustomSelect, isCustomSelectMenu } from "@/components/module-pos/CustomSelect";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export interface PendingTransferLine {
  lineId: number;
  sku: string | null;
  productName: string;
  expectedQuantity: number;
  variationId: number | null;
  variationName: string | null;
  posProductName: string | null;
}

export interface PendingTransfer {
  transferId: string;
  sourceLocationName: string;
  destinationLocationId: number;
  destinationLocationName: string;
  transferDate: string;
  status: string;
  lines: PendingTransferLine[];
}

/** An active POS employee of the delivery's destination branch (GET transfers/{id}/receivers). */
export interface DeliveryReceiver {
  userId: string;
  name: string;
  username: string;
  role: string;
}

export interface DeliveryReceivers {
  transferId: string;
  locationId: number;
  locationName: string;
  /** The signed-in manager when they're on this branch's roster; otherwise null. */
  defaultUserId: string | null;
  employees: DeliveryReceiver[];
}

type Roster =
  | { key: string; status: "loading" }
  | { key: string; status: "ready"; data: DeliveryReceivers }
  | { key: string; status: "error"; message: string };

/** "Ben Cruz (ben.cruz)": the username tells two people with the same name apart. */
export const receiverLabel = (e: Pick<DeliveryReceiver, "name" | "username">) =>
  e.username && e.username !== e.name ? `${e.name} (${e.username})` : e.name;

const errorBody = (err: unknown) =>
  (err as { response?: { data?: { message?: string; code?: string } } })?.response?.data ?? {};

interface LineCount {
  received: string;
  damaged: string;
  reason: string;
}

const toCount = (value: string) => (value.trim() === "" ? NaN : Number(value));

/** Problem with one line's count, or null when it can be submitted. */
function lineProblem(line: PendingTransferLine, count: LineCount): string | null {
  const received = toCount(count.received);
  const damaged = toCount(count.damaged);
  if (!Number.isInteger(received) || received < 0) return "Enter the units received (0 or more).";
  if (!Number.isInteger(damaged) || damaged < 0) return "Enter the damaged units (0 or more).";
  if (received + damaged > line.expectedQuantity) return `Received plus damaged can't be more than the ${line.expectedQuantity} sent.`;
  if (received !== line.expectedQuantity && !count.reason.trim()) return "Give a reason for the units not received.";
  return null;
}

/**
 * Counts an SCMS delivery in: received and damaged units per line, then a confirm step.
 * Only received units go into stock; SCMS is told all three numbers.
 */
export function TransferReceiveDialog({
  transfer,
  onClose,
  onReceived,
}: {
  transfer: PendingTransfer | null;
  onClose: () => void;
  onReceived: () => void;
}) {
  // Reset the form whenever a different delivery opens.
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<number, LineCount>>({});
  const [notes, setNotes] = useState("");
  const [confirming, setConfirming] = useState(false);
  const submission = useSingleFlight();
  const submitting = submission.pending;
  // Who physically took the delivery; one person for the whole delivery.
  const [receiverId, setReceiverId] = useState("");
  const [roster, setRoster] = useState<Roster | null>(null);
  const [rosterAttempt, setRosterAttempt] = useState(0);

  if (transfer && transfer.transferId !== openedFor) {
    setOpenedFor(transfer.transferId);
    setCounts(Object.fromEntries(transfer.lines.map((l) => [l.lineId, { received: String(l.expectedQuantity), damaged: "0", reason: "" }])));
    setNotes("");
    setConfirming(false);
    // No selection carries over from another delivery (or branch).
    setReceiverId("");
  }

  // The roster of the delivery's own branch, whatever branch the page is filtered to.
  const transferId = transfer?.transferId ?? null;
  useEffect(() => {
    if (!transferId) return;
    let stale = false;
    const key = `${transferId}:${rosterAttempt}`;
    apiClient.instance
      .get<DeliveryReceivers>(`/api-pos/transfers/${encodeURIComponent(transferId)}/receivers`)
      .then(({ data }) => {
        if (stale) return;
        setRoster({ key, status: "ready", data });
        // Default to the signed-in manager only when they're on this branch's roster.
        setReceiverId((current) => current || data.defaultUserId || "");
      })
      .catch((err) => {
        if (!stale) setRoster({ key, status: "error", message: errorBody(err).message ?? "The employee list couldn't be loaded." });
      });
    return () => {
      stale = true;
    };
  }, [transferId, rosterAttempt]);

  const currentRoster = roster && roster.key === `${transferId}:${rosterAttempt}` ? roster : null;
  const employees = currentRoster?.status === "ready" ? currentRoster.data.employees : [];
  const branchName = currentRoster?.status === "ready" ? currentRoster.data.locationName : transfer?.destinationLocationName ?? "";
  const receiver = employees.find((e) => e.userId === receiverId) ?? null;
  const reloadRoster = () => setRosterAttempt((n) => n + 1);

  const lines = transfer?.lines ?? [];
  const countFor = (lineId: number): LineCount => counts[lineId] ?? { received: "", damaged: "", reason: "" };
  const setCount = (lineId: number, patch: Partial<LineCount>) =>
    setCounts((prev) => ({ ...prev, [lineId]: { ...countFor(lineId), ...patch } }));

  const unmatched = lines.filter((l) => l.variationId == null);
  const problems = lines.map((l) => lineProblem(l, countFor(l.lineId)));
  const canSubmit = lines.length > 0 && unmatched.length === 0 && problems.every((p) => p === null) && !/[<>]/.test(notes) && !!receiver;

  const totals = lines.reduce(
    (sum, l) => {
      const c = countFor(l.lineId);
      return {
        expected: sum.expected + l.expectedQuantity,
        received: sum.received + (toCount(c.received) || 0),
        damaged: sum.damaged + (toCount(c.damaged) || 0),
      };
    },
    { expected: 0, received: 0, damaged: 0 }
  );

  const submit = async () => {
    if (!transfer || !receiver) return;
    if (!submission.begin()) return;
    try {
      const { data } = await apiClient.instance.post(`/api-pos/transfers/${encodeURIComponent(transfer.transferId)}/receive`, {
        notes: notes.trim() || null,
        receivedByUserId: receiver.userId,
        lines: lines.map((l) => {
          const c = countFor(l.lineId);
          return {
            lineId: l.lineId,
            receivedQuantity: toCount(c.received),
            damagedQuantity: toCount(c.damaged),
            discrepancyReason: c.reason.trim() || null,
          };
        }),
      });
      toast.success(data?.message ?? "Delivery received.");
      onReceived();
      onClose();
    } catch (err) {
      const { message, code } = errorBody(err);
      // The counts stay as entered; only the receiver needs another look.
      if (code === "receiver_ineligible") {
        setReceiverId("");
        reloadRoster();
      }
      toast.error(message ?? "Couldn't receive this delivery. Your counts are kept; try again.");
      setConfirming(false);
    } finally {
      submission.end();
    }
  };

  const inputClass =
    "w-full h-9 px-2.5 text-sm text-right tabular-nums bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-ring";

  return (
    <Dialog open={!!transfer} onOpenChange={(open) => !open && !submitting && onClose()}>
      <DialogContent
        className="w-[calc(100vw-2rem)] max-w-[44rem] flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0"
        // Picking from the Received by menu (rendered outside the dialog) isn't a click outside.
        onInteractOutside={(e) => {
          if (isCustomSelectMenu(e.target)) e.preventDefault();
        }}
      >
        <DialogHeader className="shrink-0 px-6 py-4">
          <DialogTitle>{confirming ? "Confirm receipt" : "Receive delivery"}</DialogTitle>
          <DialogDescription>
            <span className="font-mono">{transfer?.transferId}</span> to {transfer?.destinationLocationName}
            {transfer?.sourceLocationName ? `, from ${transfer.sourceLocationName}` : ""}
          </DialogDescription>
        </DialogHeader>

        {confirming ? (
          <div className="min-h-0 space-y-3 overflow-y-auto px-6 py-5">
            <p className="text-sm text-foreground m-0">
              Add <span className="font-semibold">{totals.received} units</span> to {transfer?.destinationLocationName}&apos;s stock?
              {totals.damaged > 0 && <> {totals.damaged} damaged units will be reported to IMS and not added.</>}
              {totals.received + totals.damaged < totals.expected && (
                <> {totals.expected - totals.received - totals.damaged} units will be reported missing.</>
              )}
            </p>
            <p className="text-sm m-0">
              <span className="text-muted-foreground">Received by</span> <span className="font-semibold">{receiver ? receiverLabel(receiver) : ""}</span>
              <span className="text-muted-foreground">. You&apos;re recorded as the person who logged it, at the time you confirm.</span>
            </p>
            <ul className="m-0 p-0 list-none divide-y divide-border rounded-xl border border-border">
              {lines.map((l) => {
                const c = countFor(l.lineId);
                return (
                  <li key={l.lineId} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                    <span className="min-w-0 truncate">{l.posProductName ?? l.productName}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {c.received} of {l.expectedQuantity}
                      {toCount(c.damaged) > 0 && <span className="text-error-600 dark:text-error-400"> · {c.damaged} damaged</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-muted-foreground m-0">This can&apos;t be undone. Fix any later mistake with a stock adjustment.</p>
          </div>
        ) : (
          <div className="min-h-0 space-y-4 overflow-y-auto px-6 py-5">
            {unmatched.length > 0 && (
              <p className="text-sm m-0 rounded-xl border border-error-200 dark:border-error-900/40 bg-error-50 dark:bg-error-500/10 text-error-700 dark:text-error-400 px-3.5 py-2.5">
                {unmatched.length === 1 ? "1 item isn't" : `${unmatched.length} items aren't`} in the POS catalog yet. Ask IMS to sync
                the product, then refresh.
              </p>
            )}

            <div className="space-y-1">
              <label htmlFor="receive-received-by" className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Received by <span className="text-destructive">*</span>
              </label>
              <CustomSelect
                id="receive-received-by"
                aria-describedby="receive-received-by-hint"
                value={receiver ? receiverId : ""}
                onChange={setReceiverId}
                disabled={currentRoster?.status !== "ready" || employees.length === 0}
                placeholder={currentRoster?.status === "ready" ? "Choose who took the delivery" : currentRoster?.status === "error" ? "Employee list unavailable" : "Loading employees…"}
                options={employees.map((e) => ({ value: e.userId, label: `${receiverLabel(e)}${e.role ? ` · ${e.role}` : ""}` }))}
              />
              <div id="receive-received-by-hint" className="text-xs text-muted-foreground">
                {currentRoster?.status === "error" ? (
                  <span className="text-error-600 dark:text-error-400">
                    {currentRoster.message} Your counts are kept.{" "}
                    <button type="button" onClick={reloadRoster} className="font-semibold underline underline-offset-2">
                      Try again
                    </button>
                  </span>
                ) : currentRoster?.status === "ready" && employees.length === 0 ? (
                  <span className="text-error-600 dark:text-error-400">
                    No active employees are assigned to {branchName}. Ask an administrator to assign staff, then{" "}
                    <button type="button" onClick={reloadRoster} className="font-semibold underline underline-offset-2">
                      reload the list
                    </button>
                    .
                  </span>
                ) : currentRoster?.status === "ready" && !currentRoster.data.defaultUserId && !receiver ? (
                  <>You aren&apos;t on {branchName}&apos;s staff list, so choose the employee who took the delivery.</>
                ) : (
                  <>Employees of {branchName}. The receipt time is recorded when you confirm.</>
                )}
              </div>
            </div>

            <ul className="m-0 p-0 list-none space-y-2.5">
              {lines.map((l, i) => {
                const c = countFor(l.lineId);
                const problem = problems[i];
                const short = toCount(c.received) !== l.expectedQuantity;
                return (
                  <li key={l.lineId} className="rounded-xl border border-border p-3.5 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-foreground m-0">{l.posProductName ?? l.productName}</p>
                        <div className="flex items-center gap-2 mt-1 flex-wrap text-xs text-muted-foreground">
                          {l.sku && <code className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-muted">{l.sku}</code>}
                          {l.variationId == null ? (
                            <span className="font-semibold text-error-600 dark:text-error-400">Not in POS catalog</span>
                          ) : (
                            l.variationName && <span>{l.variationName.split("|").slice(1).join(" · ")}</span>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-lg font-bold tabular-nums text-foreground m-0 leading-none">{l.expectedQuantity}</p>
                        <p className="text-[11px] text-muted-foreground m-0 mt-1">sent</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <label className="space-y-1">
                        <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Received (good)</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={l.expectedQuantity}
                          value={c.received}
                          disabled={l.variationId == null}
                          onChange={(e) => setCount(l.lineId, { received: e.target.value })}
                          className={inputClass}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Damaged</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={l.expectedQuantity}
                          value={c.damaged}
                          disabled={l.variationId == null}
                          onChange={(e) => setCount(l.lineId, { damaged: e.target.value })}
                          className={inputClass}
                        />
                      </label>
                    </div>

                    {short && l.variationId != null && (
                      <input
                        type="text"
                        value={c.reason}
                        maxLength={300}
                        onChange={(e) => setCount(l.lineId, { reason: e.target.value })}
                        placeholder="Reason, e.g. 2 tubs arrived with broken seals"
                        className="w-full h-9 px-2.5 text-sm bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-ring"
                      />
                    )}
                    {problem && l.variationId != null && <p className="text-xs text-error-600 dark:text-error-400 m-0">{problem}</p>}
                  </li>
                );
              })}
            </ul>

            <label className="block space-y-1">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Notes (optional)</span>
              <textarea
                value={notes}
                maxLength={500}
                rows={2}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Driver arrived at 3 PM; boxes stacked by the back door"
                className="w-full px-2.5 py-2 text-sm bg-background border border-border rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-ring"
              />
              {/[<>]/.test(notes) && <span className="block text-xs text-error-600 dark:text-error-400">Notes can&apos;t contain &lt; or &gt;.</span>}
            </label>
          </div>
        )}

        <DialogFooter className="shrink-0 gap-2 px-6 py-3">
          {confirming ? (
            <>
              <Button type="button" variant="outline" onClick={() => setConfirming(false)} disabled={submitting}>
                Back
              </Button>
              <Button type="button" className="gap-2" onClick={submit} disabled={submitting}>
                {submitting ? "Receiving…" : "Confirm receipt"}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="button" onClick={() => setConfirming(true)} disabled={!canSubmit}>
                Continue
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
