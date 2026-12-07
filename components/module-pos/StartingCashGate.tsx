"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSingleFlight } from "@/hooks/use-single-flight";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { toast } from "@/lib/toast";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { startingCashRule } from "@/lib/portal/roles";
import { apiClient } from "@/components/module-pos/api";
import { Button } from "@/components/ui/button";

interface StartingCashEntry {
  id: number;
  cashierName: string;
  locationId: number;
  locationName?: string | null;
  businessDate: string;
  amount: number;
  createdAt: string;
  endShiftAmount?: number | null;
  endShiftAt?: string | null;
  expectedCash?: number | null;
  cashTenderedAmount?: number | null;
  changeGivenAmount?: number | null;
  keptChangeAmount?: number | null;
  approvedRefundAmount?: number | null;
}

interface StartingCashGateProps {
  /** Branch this register operates on. */
  locationId: number;
  /** Tells the parent whether today's starting cash is recorded (gates selling). */
  onChange?: (declared: boolean, shiftClosed: boolean) => void;
}

/** The drawer must open with enough cash to give change (same rule as api-pos). */
export const MIN_STARTING_CASH = 300;

const peso = (n: number) =>
  `₱${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Digits and a single decimal point, max 2 decimals. */
const sanitizeMoney = (raw: string) => {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const [whole, ...rest] = cleaned.split(".");
  const limitedWhole = whole.slice(0, 6);
  return rest.length === 0 ? limitedWhole : `${limitedWhole}.${rest.join("").slice(0, 2)}`;
};

const errorMessage = (err: any, fallback: string) => {
  const data = err?.response?.data;
  if (typeof data === "string" && data.trim()) return data;
  if (data?.message) return data.message;
  return fallback;
};

/**
 * Before a cashier sells, they declare the cash in the drawer. This component
 * blocks the page with a prompt until today's starting cash is recorded, then
 * shows a slim status bar.
 *
 * Rules:
 * The Role the Enterprise Portal returns decides (see startingCashRule):
 * - Managers: prompted but may cancel; selling is not blocked.
 * - Admin and CEO: never prompted; selling is never blocked.
 * - Cashier and any unknown Role: mandatory daily prompt with no way to dismiss
 *   it; selling is blocked until declared.
 */
export default function StartingCashGate({ locationId, onChange }: StartingCashGateProps) {
  const { user: authUser, isLoading: authLoading } = useAuth();
  const headers = {};

  const cashRule = startingCashRule(authUser?.role);
  const isOptional = cashRule === "optional";
  const isExempt = cashRule === "exempt";
  const isRequired = cashRule === "mandatory";

  const currentCashierName = authUser?.username || authUser?.email || "";

  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [entry, setEntry] = useState<StartingCashEntry | null>(null);
  const [amount, setAmount] = useState("");
  const startingCash = useSingleFlight();
  const isSaving = startingCash.pending;
  const [isDismissed, setIsDismissed] = useState(false);
  const [showEndShiftModal, setShowEndShiftModal] = useState(false);
  const [endShiftAmount, setEndShiftAmount] = useState("");
  const endShift = useSingleFlight();
  const isEndingShift = endShift.pending;
  // Set when today's entry couldn't be checked; the prompt stays hidden so nobody records a second one.
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => setMounted(true), []);

  // Administrators never need starting cash; managers may skip it.
  useEffect(() => {
    if (isExempt || (isOptional && !isRequired && isDismissed)) onChange?.(true, false);
  }, [isDismissed, isExempt, isOptional, isRequired, onChange]);

  const apply = useCallback(
    (next: StartingCashEntry | null) => {
      setEntry(next);
      onChange?.(
        !!next || isExempt || (isOptional && !isRequired && isDismissed),
        !!next?.endShiftAt
      );
    },
    [isDismissed, isExempt, isOptional, isRequired, onChange]
  );

  // Only the latest check may update the gate: an earlier one (another branch while locations
  // loaded, or before sign-in finished) can answer last and would otherwise hide a recorded entry.
  const requestSeq = useRef(0);
  const entryRef = useRef<StartingCashEntry | null>(null);
  useEffect(() => {
    entryRef.current = entry;
  }, [entry]);

  const fetchToday = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setLoadError(null);
    const params = { locationId, cashierName: currentCashierName || undefined };
    try {
      let res;
      try {
        res = await apiClient.instance.get("/api-pos/starting-cash/today", { headers, params });
      } catch (first: unknown) {
        // One quiet retry for a blip (network, Portal briefly unavailable); a refusal won't change.
        const status = (first as { response?: { status?: number } })?.response?.status;
        if (status === 401 || status === 403) throw first;
        await new Promise((resolve) => setTimeout(resolve, 1200));
        if (seq !== requestSeq.current) return;
        res = await apiClient.instance.get("/api-pos/starting-cash/today", { headers, params });
      }
      if (seq !== requestSeq.current) return;
      apply(res.data?.entry ?? null);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      console.warn("Failed to load starting cash:", err);
      const message = errorMessage(err, "Could not check today's starting cash.");
      setLoadError(message);
      toast.error(message);
      // Keep an entry already shown; never treat a failed check as "nothing recorded".
      const current = entryRef.current;
      onChange?.(!!current || isExempt || (isOptional && isDismissed), !!current?.endShiftAt);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationId, currentCashierName, apply, isDismissed, isExempt, isOptional, onChange]);

  useEffect(() => {
    // Wait for sign-in so the check runs once, with the cashier's name.
    if (authLoading) return;
    fetchToday();
  }, [authLoading, fetchToday]);

  const handleSave = async () => {
    const value = parseFloat(amount);
    if (isNaN(value) || value < MIN_STARTING_CASH || amount.split(".")[0].length > 6) {
      toast.error(`Starting cash must be at least ${peso(MIN_STARTING_CASH)} so the drawer can give change.`);
      return;
    }
    if (!startingCash.begin()) return;
    try {
      const res = await apiClient.instance.post(
        "/api-pos/starting-cash",
        {
          locationId,
          amount: value,
          cashierName: currentCashierName || undefined,
        },
        { headers }
      );
      apply(res.data);
      setAmount("");
      toast.success(`Starting cash of ${peso(value)} recorded.`);
    } catch (err: any) {
      // The branch's shift is already open (someone else opened the drawer, or the same moment
      // from another register): carry on with that shift. Its opening float stays as recorded.
      const open = err?.response?.status === 409 ? err.response.data?.entry : null;
      if (open) {
        apply(open);
        setAmount("");
        toast.warning(errorMessage(err, "Today's shift is already open for this branch."));
        return;
      }
      console.warn("Failed to record starting cash:", err?.message || "Unknown error");
      toast.error(errorMessage(err, "Failed to record starting cash."));
      fetchToday();
    } finally {
      startingCash.end();
    }
  };

  const handleCancel = () => {
    setIsDismissed(true);
    onChange?.(true, false);
  };

  const handleEndShift = async () => {
    const value = Number(endShiftAmount);
    if (!Number.isFinite(value) || value < 0 || endShiftAmount.trim() === "") {
      toast.error("Enter the cash counted in the register (0 or more).");
      return;
    }

    if (!endShift.begin()) return;
    try {
      const res = await apiClient.instance.post(
        "/api-pos/starting-cash/end-shift",
        { locationId, amount: value },
        { headers }
      );
      setEntry((current) => current ? { ...current, ...res.data } : current);
      onChange?.(true, !!res.data?.endShiftAt);
      setShowEndShiftModal(false);
      setEndShiftAmount("");
      toast.success("End-of-shift cash recorded.");
    } catch (err: any) {
      toast.error(errorMessage(err, "Failed to record end-of-shift cash."));
    } finally {
      endShift.end();
    }
  };

  const inputClass =
    "w-full px-3.5 py-2.5 rounded-xl border border-border bg-background text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40";

  const showPrompt =
    mounted &&
    !authLoading &&
    !loading &&
    !loadError &&
    !entry &&
    !isExempt &&
    !(isOptional && isDismissed);

  const prompt = showPrompt
    ? createPortal(
          <>
            <div
              style={{
                position: "fixed",
                inset: 0,
                zIndex: 99998,
                backgroundColor: "rgba(0, 0, 0, 0.6)",
              }}
            />
            <div
              style={{
                position: "fixed",
                top: "50%",
                left: "50%",
                transform: "translate(-50%, -50%)",
                zIndex: 99999,
                width: "90%",
                maxWidth: 480,
                backgroundColor: "#ffffff",
                borderRadius: "var(--modal-top-radius, 1rem) var(--modal-top-radius, 1rem) var(--modal-bottom-radius, 1rem) var(--modal-bottom-radius, 1rem)",
                boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
              }}
            >
              {/* Header */}
              <div
                style={{
                  padding: "16px 24px",
                  borderBottom: "1px solid #e4e4e7",
                  flexShrink: 0,
                }}
              >
                <div className="flex items-center justify-between gap-3">
                  <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0, color: "#18181b" }}>
                    Starting Cash
                  </h2>
                </div>
              </div>

              {/* Body */}
              <div style={{ padding: "20px 24px", display: "flex", flexDirection: "column", gap: 16 }}>
                <p style={{ margin: 0, fontSize: 14, color: "#71717a", lineHeight: 1.5 }}>
                  Before selling, count the cash in the drawer and enter it below. It is recorded under your name and
                  can&apos;t be edited afterwards. The drawer needs at least {peso(MIN_STARTING_CASH)} so you can give change.
                </p>
                <div>
                  <label
                    style={{
                      display: "block",
                      fontSize: 12,
                      fontWeight: 600,
                      color: "#71717a",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                      marginBottom: 6,
                    }}
                  >
                    Starting Cash (₱) <span style={{ color: "#ef4444" }}>*</span>
                  </label>
                  <input
                    autoFocus
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(sanitizeMoney(e.target.value))}
                    onKeyDown={(e) => e.key === "Enter" && !isSaving && handleSave()}
                    placeholder={`At least ${MIN_STARTING_CASH.toFixed(2)}`}
                    aria-describedby="starting-cash-hint"
                    maxLength={9}
                    style={{
                      width: "100%",
                      padding: "10px 14px",
                      borderRadius: 10,
                      border: "1px solid #e4e4e7",
                      backgroundColor: "#ffffff",
                      fontSize: 14,
                      color: "#18181b",
                      outline: "none",
                      boxSizing: "border-box",
                    }}
                  />
                  {amount !== "" && amount !== "." && parseFloat(amount) < MIN_STARTING_CASH ? (
                    <p id="starting-cash-hint" style={{ margin: "6px 0 0", fontSize: 12, color: "#ef4444" }}>
                      Minimum is {peso(MIN_STARTING_CASH)}.
                    </p>
                  ) : (
                    <p id="starting-cash-hint" style={{ margin: "6px 0 0", fontSize: 12, color: "#71717a" }}>
                      Minimum {peso(MIN_STARTING_CASH)}.
                    </p>
                  )}
                </div>
              </div>

              {/* Footer */}
              <div
                style={{
                  padding: "12px 24px",
                  borderTop: "1px solid #e4e4e7",
                  display: "flex",
                  justifyContent: "flex-end",
                  alignItems: "center",
                  gap: 8,
                  backgroundColor: "#fafafa",
                  borderRadius: "0 0 var(--modal-bottom-radius, 1rem) var(--modal-bottom-radius, 1rem)",
                  flexShrink: 0,
                }}
              >
                {isOptional && (
                  <Button variant="outline" onClick={handleCancel} disabled={isSaving}>
                    Cancel
                  </Button>
                )}
                <Button
                  onClick={handleSave}
                  disabled={isSaving || amount === "" || amount === "." || parseFloat(amount) < MIN_STARTING_CASH}
                  style={{ display: "flex", alignItems: "center", gap: 8 }}
                >
                  {isSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                  Confirm
                </Button>
              </div>
            </div>
          </>,
          document.body
        )
      : null;

  return (
    <>
      {loadError && !entry && !isExempt && !(isOptional && isDismissed) && (
        <div
          role="alert"
          className="shrink-0 flex flex-wrap items-center gap-x-4 gap-y-1 min-h-[54px] rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-2.5 text-sm"
        >
          <span className="font-bold text-destructive">Couldn&apos;t check today&apos;s starting cash</span>
          <span className="text-muted-foreground">{loadError}</span>
          <Button className="ml-auto" size="sm" onClick={fetchToday} disabled={loading}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Try again
          </Button>
        </div>
      )}
      {entry && (
        <div
          role={entry.endShiftAt ? "status" : undefined}
          aria-live={entry.endShiftAt ? "polite" : undefined}
          // min-h keeps every role's bar the height of the cashier's, whose End Shift button (h-8) sets it.
          className={`shrink-0 flex flex-wrap items-center content-center gap-x-4 gap-y-1 min-h-[54px] rounded-xl border px-4 py-2.5 text-sm ${
            entry.endShiftAt
              ? "border-destructive/30 bg-destructive/5"
              : "border-primary/30 bg-primary/5"
          }`}
        >
          <span className={entry.endShiftAt ? "font-bold text-destructive" : "font-bold text-primary"}>
            {entry.endShiftAt ? "Shift ended" : "Starting cash recorded"}
          </span>
          <span className="text-muted-foreground">
            Amount: <strong className="text-foreground">{peso(entry.amount)}</strong>
          </span>
          <span className="text-muted-foreground">
            At {new Date(entry.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </span>
          {authUser?.role === "Cashier" && !entry.endShiftAt && (
            <Button
              className="ml-auto"
              size="sm"
              onClick={() => {
                setEndShiftAmount("");
                setShowEndShiftModal(true);
              }}
            >
              End Shift
            </Button>
          )}
          {entry.endShiftAt && (
            <span className="ml-auto font-semibold text-destructive">
              End shift recorded: {peso(entry.endShiftAmount ?? 0)}
            </span>
          )}
          {entry.endShiftAt && entry.expectedCash != null && (
            <span className="basis-full text-xs text-muted-foreground">
              Expected {peso(entry.expectedCash)}
              {entry.cashTenderedAmount != null && entry.changeGivenAmount != null && (
                <> (cash received {peso(entry.cashTenderedAmount)} − change given {peso(entry.changeGivenAmount)}
                  {entry.approvedRefundAmount ? <> − refunds {peso(entry.approvedRefundAmount)}</> : null}
                  {entry.keptChangeAmount ? <>; includes {peso(entry.keptChangeAmount)} change customers let the store keep</> : null})</>
              )}
            </span>
          )}
        </div>
      )}
      {prompt}
      {showEndShiftModal && mounted && createPortal(
        <>
          <div
            onClick={() => !isEndingShift && setShowEndShiftModal(false)}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 99998,
              backgroundColor: "rgba(0, 0, 0, 0.6)",
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="end-shift-title"
            style={{
              position: "fixed",
              left: "50%",
              top: "50%",
              transform: "translate(-50%, -50%)",
              zIndex: 99999,
              width: "min(480px, calc(100vw - 32px))",
              boxSizing: "border-box",
              maxHeight: "calc(100dvh - 32px)",
              overflowY: "auto",
              borderRadius: "var(--modal-top-radius, 1rem) var(--modal-top-radius, 1rem) var(--modal-bottom-radius, 1rem) var(--modal-bottom-radius, 1rem)",
              border: "1px solid var(--border)",
              backgroundColor: "var(--background)",
              color: "var(--foreground)",
              boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
            }}
          >
            <div style={{ padding: "16px 24px", borderBottom: "1px solid var(--border)" }}>
              <div className="flex items-center justify-between gap-3">
                <h2 id="end-shift-title" style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>
                  End Shift
                </h2>
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: "20px 24px" }}>
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.5, color: "var(--muted-foreground)" }}>
                Count all money currently in the register and enter the total. This is required to close your shift.
              </p>
              <label htmlFor="end-shift-cash" style={{ fontSize: 12, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--muted-foreground)" }}>
                Cash in register (₱)
              </label>
              <input
                id="end-shift-cash"
                autoFocus
                inputMode="decimal"
                value={endShiftAmount}
                onChange={(event) => setEndShiftAmount(sanitizeMoney(event.target.value))}
                onKeyDown={(event) => event.key === "Enter" && !isEndingShift && handleEndShift()}
                placeholder="e.g. 2000.00"
                style={{
                  width: "100%",
                  boxSizing: "border-box",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  backgroundColor: "var(--background)",
                  color: "var(--foreground)",
                  padding: "10px 14px",
                  fontSize: 14,
                  outline: "none",
                }}
              />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, padding: "12px 24px", borderTop: "1px solid var(--border)", backgroundColor: "var(--muted)" }}>
              <Button variant="outline" onClick={() => setShowEndShiftModal(false)} disabled={isEndingShift}>
                Cancel
              </Button>
              <Button onClick={handleEndShift} disabled={isEndingShift || endShiftAmount.trim() === ""}>
                {isEndingShift && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Confirm End Shift
              </Button>
            </div>
          </div>
        </>,
        document.body
      )}
    </>
  );
}
