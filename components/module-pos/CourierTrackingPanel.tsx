"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Order } from "./types";
import {
  COURIER_POLL_MS,
  type CourierBookingPreview,
  courierTrackingChanged,
  courierStageLabel,
  courierLinkHost,
  courierTone,
  fetchCurrentCourierTracking,
  formatCourierTime,
  isFinalCourierStatus,
  linkCourierBooking,
  looksLikeLink,
  normalizeBookingId,
  openableCourierLink,
  previewCourierBooking,
  readCourierTracking,
  refreshCourierBooking,
  useCourierTracking,
} from "./courierTracking";

type Props = {
  order: Order;
  /** Manager can change shipping for this order (same rule as Confirm Shipment / Confirm Delivery). */
  canEdit: boolean;
  primary: string;
  muted: string;
  border: string;
  text: string;
  cardBg: string;
};

const TONE_STYLES = {
  progress: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200",
  done: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200",
  review: "border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200",
  idle: "border-gray-200 bg-gray-50 text-gray-700 dark:border-gray-700 dark:bg-gray-800/40 dark:text-gray-300",
} as const;

/**
 * Courier progress for an institutional shipment (issue #31). Since issue #106 it also shows for a
 * self-booked delivery recorded only by its share link, in every mode, so staff see the saved link
 * and why there is (or isn't) live status. Status shown here only ever comes from a linked booking,
 * never from the link. Courier status never completes the order: Confirm Delivery stays the way to finish it.
 * Render it with key={order.id} so a half-filled link form doesn't carry over to another order.
 */
export function CourierTrackingPanel({ order, canEdit, primary, muted, border, text, cardBg }: Props) {
  const { capability, onTrackingChange } = useCourierTracking();
  const tracking = order.courierTracking ?? null;
  const enabled = capability.mode === "enabled";
  const isShipped = order.status === "shipped";
  const canManage = enabled && isShipped && canEdit;

  const [linking, setLinking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const headingId = useId();

  // Pick up webhook updates on their own while the order is open and the booking is still moving.
  // Reads POS only (no Lalamove call); Refresh status stays for an immediate provider check.
  const watching = order.type === "institutional" && enabled && isShipped && !!tracking && !isFinalCourierStatus(tracking.status);
  const latest = useRef(tracking);
  useEffect(() => { latest.current = tracking; }, [tracking]);
  useEffect(() => {
    if (!watching) return;
    let stopped = false;
    let inFlight: AbortController | null = null;
    const tick = async () => {
      if (document.visibilityState !== "visible" || inFlight) return;
      inFlight = new AbortController();
      try {
        const next = await fetchCurrentCourierTracking(order.id, AbortSignal.any([inFlight.signal, AbortSignal.timeout(10_000)]));
        if (!stopped && next && courierTrackingChanged(latest.current, next)) onTrackingChange?.(order.id, next);
      } catch {
        // Keep what's shown; the next tick (or Refresh status) tries again.
      } finally {
        inFlight = null;
      }
    };
    const timer = setInterval(() => void tick(), COURIER_POLL_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      inFlight?.abort();
    };
  }, [watching, order.id, onTrackingChange]);

  if (order.type !== "institutional") return null;
  const shareLink = openableCourierLink(order.shipmentCourierReference);
  const shareHost = courierLinkHost(order.shipmentCourierReference);
  const afterShipment = isShipped || order.status === "completed";
  // Show for a linked booking, a saved share link once shipped (or delivered), or a shipped order
  // while tracking is on or not set up. Otherwise (e.g. not shipped yet) the order looks as before.
  if (!tracking && !(afterShipment && shareLink) && !(isShipped && capability.mode !== "manual")) return null;

  const refresh = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const next = readCourierTracking(await refreshCourierBooking(order.id));
      if (next) onTrackingChange?.(order.id, next);
    } catch (error) {
      setRefreshError(error instanceof Error ? error.message : "Couldn't refresh the courier status.");
    } finally {
      setRefreshing(false);
    }
  };

  const updated = formatCourierTime(tracking?.statusAt);
  const checked = formatCourierTime(tracking?.lastCheckedAt);
  const tone = tracking ? courierTone(tracking) : "idle";

  return (
    <section
      aria-labelledby={headingId}
      className="p-4 rounded-xl border mb-8 flex flex-col gap-3"
      style={{ borderColor: border, background: cardBg }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="text-xs font-black uppercase tracking-wider m-0" style={{ color: text }}>
          Courier · Lalamove
        </h3>
        {tracking?.needsReview && (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border border-red-300 text-red-700 dark:border-red-800 dark:text-red-300">
            Needs review
          </span>
        )}
      </div>

      {!tracking && (
        <div className={`rounded-lg border px-3 py-2 ${TONE_STYLES.idle}`} role="status">
          <p className="text-sm font-bold m-0">{shareLink ? "Self-booked · no live status" : "No live status"}</p>
          <p className="text-xs m-0 mt-0.5 opacity-90">{unlinkedReason(capability.mode, capability.message, isShipped && canEdit, !!shareLink)}</p>
        </div>
      )}

      {tracking && (
        <>
          <div className={`rounded-lg border px-3 py-2 ${TONE_STYLES[tone]}`} role="status" aria-live="polite">
            <p className="text-sm font-bold m-0">{courierStageLabel(tracking.status, order.status)}</p>
            {updated && <p className="text-xs m-0 mt-0.5 opacity-80">Updated {updated}</p>}
          </div>

          {tracking.awaitingPosConfirmation && (
            <p className="text-xs m-0" style={{ color: muted }}>
              Lalamove reports the delivery. Use <strong>Confirm Delivery</strong> to record who received it, the time and the proof photo to complete the order.
            </p>
          )}
          {tracking.needsReview && (
            <p className="text-xs m-0 text-red-700 dark:text-red-300">
              Lalamove ended this booking without a delivery. Rebook and link the new booking, or follow the failed-delivery process. Nothing was refunded, restocked or cancelled.
            </p>
          )}
          {!enabled && (
            <p className="text-xs m-0" style={{ color: muted }}>
              Courier tracking is off. This is the last status received; use the tracking link and confirm delivery as usual.
            </p>
          )}
          {enabled && tracking.trackingUnavailable && (
            <p className="text-xs m-0 text-amber-700 dark:text-amber-300">
              Tracking is unavailable right now{checked ? ` (last tried ${checked})` : ""}. Showing the last known status; use the tracking link if you need more.
            </p>
          )}

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs m-0" style={{ color: muted }}>
            <div className="sm:col-span-2">
              <dt className="inline">Status source </dt>
              <dd className="inline m-0">Lalamove, from the linked order ID</dd>
            </div>
            <div>
              <dt className="inline">Booking </dt>
              <dd className="inline m-0 font-mono font-semibold" style={{ color: text }}>{tracking.bookingId}</dd>
            </div>
            {tracking.linkedAt && (
              <div>
                <dt className="inline">Linked </dt>
                <dd className="inline m-0">{formatCourierTime(tracking.linkedAt)}{tracking.linkedByName ? ` by ${tracking.linkedByName}` : ""}</dd>
              </div>
            )}
            {tracking.previousBookingIds.length > 0 && (
              <div className="sm:col-span-2">
                <dt className="inline">Replaced bookings </dt>
                <dd className="inline m-0 font-mono">{tracking.previousBookingIds.join(", ")}</dd>
              </div>
            )}
          </dl>
        </>
      )}

      {order.shipmentCourierReference && (
        <p className="text-xs m-0 break-all" style={{ color: muted }}>
          Share link saved at shipment{shareHost ? ` · ${shareHost}` : ""}
          {!shareLink && <> · <span className="font-mono">{order.shipmentCourierReference}</span></>}
        </p>
      )}

      {refreshError && <p role="alert" className="text-xs m-0 text-red-700 dark:text-red-300">{refreshError}</p>}

      <div className="flex flex-wrap gap-2">
        {shareLink && (
          <a
            href={shareLink}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border hover:underline"
            style={{ borderColor: border, color: primary }}
          >
            Open share link
          </a>
        )}
        {canManage && tracking && (
          <button
            type="button"
            onClick={refresh}
            disabled={refreshing}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border disabled:opacity-60"
            style={{ borderColor: border, color: text }}
          >
            {refreshing ? "Refreshing…" : "Refresh status"}
          </button>
        )}
        {canManage && !linking && (
          <button
            type="button"
            onClick={() => setLinking(true)}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg text-white"
            style={{ background: primary }}
          >
            {tracking ? "Link a different booking" : "Link Lalamove booking"}
          </button>
        )}
      </div>

      {watching && (
        <p className="text-[11px] m-0" style={{ color: muted }}>
          Updates automatically while this order is open.
        </p>
      )}

      {canManage && linking && (
        <LinkBookingForm
          order={order}
          currentBookingId={tracking?.bookingId ?? null}
          primary={primary}
          muted={muted}
          border={border}
          text={text}
          onCancel={() => setLinking(false)}
          onLinked={(next) => {
            setLinking(false);
            onTrackingChange?.(order.id, next);
          }}
        />
      )}

      {tracking && tracking.history.length > 0 && (
        <details className="text-xs" style={{ color: muted }}>
          <summary className="cursor-pointer font-semibold" style={{ color: text }}>Courier history ({tracking.history.length})</summary>
          <ol className="mt-2 flex flex-col gap-1 list-none p-0 m-0">
            {tracking.history.map((h, index) => (
              <li key={`${h.at}-${index}`} className={h.applied ? "" : "opacity-70"}>
                <span className="tabular-nums">{formatCourierTime(h.at)}</span>
                {" · "}
                {h.status ? courierStageLabel(h.status) : historyLabel(h.eventType)}
                {h.bookingId !== tracking.bookingId ? ` (booking ${h.bookingId})` : ""}
                {!h.applied ? " — not applied" : ""}
                {h.note ? ` — ${h.note}` : ""}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}

/** Why a shipment without a linked booking shows no courier status. Never guessed from the link. */
function unlinkedReason(mode: string, message: string | null, canLink: boolean, hasLink: boolean) {
  const recorded = hasLink ? "The share link records the booking you made. " : "";
  if (mode === "enabled") {
    return recorded + (canLink
      ? "Live status needs the booking's Lalamove order ID. Use Link Lalamove booking to follow it here. This is optional, and Confirm Delivery works without it."
      : "No Lalamove order ID was linked, so POS has no courier status for this booking.");
  }
  if (mode === "unavailable") {
    return recorded + (message ?? "Courier tracking is on but not set up yet, so POS can't read courier status.") +
      " Open the share link to follow the rider, and use Confirm Delivery as usual.";
  }
  return recorded + "Courier tracking is off in POS, so no courier status is read. Open the share link to follow the rider, and use Confirm Delivery to finish the order.";
}

function historyLabel(eventType: string) {
  switch (eventType) {
    case "DRIVER_ASSIGNED": return "Driver assigned";
    case "ORDER_REPLACED": return "Booking replaced";
    case "LINKED": return "Booking linked";
    case "RELINKED": return "Booking relinked";
    default: return eventType.replaceAll("_", " ").toLowerCase();
  }
}

function LinkBookingForm({
  order, currentBookingId, primary, muted, border, text, onCancel, onLinked,
}: {
  order: Order;
  currentBookingId: string | null;
  primary: string;
  muted: string;
  border: string;
  text: string;
  onCancel: () => void;
  onLinked: (tracking: NonNullable<Order["courierTracking"]>) => void;
}) {
  const inputId = useId();
  const [raw, setRaw] = useState("");
  const [preview, setPreview] = useState<CourierBookingPreview | null>(null);
  const [busy, setBusy] = useState<"check" | "link" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bookingId = normalizeBookingId(raw);

  const check = async () => {
    if (!bookingId) {
      setError(looksLikeLink(raw)
        ? "That's the share link. It's already saved with this shipment, so you don't need to enter it again. For live status, enter the booking's Lalamove order ID. In the Lalamove app, open the booking's details and copy its order number."
        : "Enter the Lalamove order ID from the booking's details (letters and numbers only).");
      return;
    }
    setBusy("check");
    setError(null);
    setPreview(null);
    try {
      setPreview(await previewCourierBooking(order.id, bookingId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't check the booking.");
    } finally {
      setBusy(null);
    }
  };

  const link = async () => {
    if (!preview) return;
    setBusy("link");
    setError(null);
    try {
      const tracking = readCourierTracking(await linkCourierBooking(order.id, preview.bookingId));
      if (tracking) onLinked(tracking);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't link the booking.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-lg border p-3 flex flex-col gap-3" style={{ borderColor: border }}>
      <p className="text-[11px] m-0" style={{ color: muted }}>
        The share link already records this delivery. Linking its Lalamove order ID is optional. It lets POS read the courier&apos;s live status, if the company&apos;s Lalamove account can see the booking.
      </p>
      <div>
        <label htmlFor={inputId} className="block text-xs font-semibold uppercase tracking-wide mb-1" style={{ color: muted }}>
          Lalamove order ID
        </label>
        <div className="flex gap-2">
          <input
            id={inputId}
            inputMode="numeric"
            autoComplete="off"
            maxLength={80}
            value={raw}
            disabled={busy !== null}
            onChange={(e) => { setRaw(e.target.value); setPreview(null); setError(null); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void check(); } }}
            placeholder="e.g. 107900701184"
            className="flex-1 min-w-0 px-3 py-2 rounded-lg border text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white border-gray-200 dark:border-gray-700"
          />
          <button
            type="button"
            onClick={check}
            disabled={busy !== null || raw.trim() === ""}
            className="px-3 py-2 text-xs font-semibold rounded-lg border disabled:opacity-60"
            style={{ borderColor: border, color: text }}
          >
            {busy === "check" ? "Checking…" : "Check booking"}
          </button>
        </div>
        <p className="mt-1 text-[11px] m-0" style={{ color: muted }}>
          Find it in the Lalamove app under the booking&apos;s details. Linking only reads the booking; it never books or charges a delivery.
        </p>
      </div>

      {error && <p role="alert" className="text-xs m-0 text-red-700 dark:text-red-300">{error}</p>}

      {preview && (
        <div className="flex flex-col gap-2 text-xs" style={{ color: muted }}>
          <p className="m-0" style={{ color: text }}>
            Booking <span className="font-mono font-semibold">{preview.bookingId}</span>: <strong>{courierStageLabel(preview.status, order.status)}</strong>
            {preview.driverAssigned ? " · driver assigned" : ""}
          </p>
          {preview.stops.length > 0 && (
            <ol className="m-0 pl-4 flex flex-col gap-0.5">
              {preview.stops.map((stop, index) => (
                <li key={index}>
                  {index === 0 ? "Pickup" : "Drop-off"}: {[stop.name, stop.address].filter(Boolean).join(" — ") || "—"}
                </li>
              ))}
            </ol>
          )}
          <p className="m-0">Check that the drop-off matches this order before linking.</p>
          {preview.alreadyLinkedToThisOrder && <p className="m-0">This booking is already linked; linking again refreshes its status.</p>}
          {(preview.replacesBookingId ?? (currentBookingId && currentBookingId !== preview.bookingId ? currentBookingId : null)) && (
            <p className="m-0 text-amber-700 dark:text-amber-300">
              This replaces booking {preview.replacesBookingId ?? currentBookingId}. Its history stays on the order and its updates will no longer change this shipment.
            </p>
          )}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={busy === "link"}
          className="px-3 py-1.5 text-xs font-semibold rounded-lg border disabled:opacity-60"
          style={{ borderColor: border, color: text }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={link}
          disabled={!preview || busy !== null}
          className="px-3 py-1.5 text-xs font-semibold rounded-lg text-white disabled:opacity-60"
          style={{ background: primary }}
        >
          {busy === "link" ? "Linking…" : "Link booking"}
        </button>
      </div>
    </div>
  );
}
