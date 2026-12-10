"use client";

import { createContext, useContext } from "react";
import type { CourierTracking, OrderStatus } from "./types";

/**
 * Lalamove courier tracking (issue #31). api-pos decides whether it is on
 * (LALAMOVE_INTEGRATION); web-pos only asks. Anything but "enabled" — including a capability that
 * couldn't be loaded — means the manual controls: paste the tracking link, then Confirm Delivery.
 */
export type CourierMode = "manual" | "unavailable" | "enabled";

export type CourierCapability = { mode: CourierMode; message: string | null };

export const MANUAL_CAPABILITY: CourierCapability = { mode: "manual", message: null };

type CourierTrackingContextValue = {
  capability: CourierCapability;
  /** Show a link or refresh result on the order without reloading the list. */
  onTrackingChange?: (orderId: string, tracking: CourierTracking) => void;
};

export const CourierTrackingContext = createContext<CourierTrackingContextValue>({ capability: MANUAL_CAPABILITY });

export const useCourierTracking = () => useContext(CourierTrackingContext);

export const LALAMOVE_STATUS = {
  assigningDriver: "ASSIGNING_DRIVER",
  onGoing: "ON_GOING",
  pickedUp: "PICKED_UP",
  completed: "COMPLETED",
  canceled: "CANCELED",
  rejected: "REJECTED",
  expired: "EXPIRED",
} as const;

/** What staff read for a courier status. A delivery is only final once staff confirm it in POS. */
export function courierStageLabel(status: string | null | undefined, orderStatus?: OrderStatus): string {
  switch (status) {
    case LALAMOVE_STATUS.assigningDriver: return "Finding a driver";
    case LALAMOVE_STATUS.onGoing: return "Driver assigned — heading to pickup";
    case LALAMOVE_STATUS.pickedUp: return "Picked up by courier";
    case LALAMOVE_STATUS.completed:
      return orderStatus === "shipped" ? "Delivered by courier — awaiting POS confirmation" : "Delivered by courier";
    case LALAMOVE_STATUS.canceled: return "Booking canceled";
    case LALAMOVE_STATUS.rejected: return "Booking rejected";
    case LALAMOVE_STATUS.expired: return "Booking expired";
    case null:
    case undefined:
    case "": return "Waiting for the courier's first update";
    default: return status;
  }
}

export type CourierTone = "progress" | "done" | "review" | "idle";

export function courierTone(tracking: Pick<CourierTracking, "status" | "needsReview">): CourierTone {
  if (tracking.needsReview) return "review";
  if (tracking.status === LALAMOVE_STATUS.completed) return "done";
  if (!tracking.status) return "idle";
  return "progress";
}

export const SHARE_LINK_MAX = 500;

/**
 * Issue #106: why a pasted share link can't be saved at shipment, or null when it can. Mirrors
 * api-pos CourierShareLink.Validate. It checks the form only: it doesn't prove the booking exists
 * or that the link opens. Links saved before this rule (even http ones) are never re-checked.
 */
export function validateShareLink(raw: string): string | null {
  const link = raw.trim();
  if (!link) return "Paste the share link from your Lalamove booking before confirming shipment.";
  if (link.length > SHARE_LINK_MAX) return `The courier link must not exceed ${SHARE_LINK_MAX} characters.`;
  if (/[\s\u0000-\u001f\u007f]/.test(link)) return "The courier link can't contain spaces or line breaks. Copy it again from the booking.";
  const scheme = /^(https?):\/\//i.exec(link)?.[1]?.toLowerCase();
  if (!scheme || !URL.canParse(link)) return "Enter the full courier link, starting with https://.";
  if (scheme !== "https") return "Use the secure link that starts with https://. Links starting with http:// aren't accepted.";
  const url = new URL(link);
  if (url.username || url.password) return "The courier link can't contain a username or password.";
  if (!url.hostname.includes(".")) return "The courier link needs a full web address, such as https://share.lalamove.com/….";
  return null;
}

/** A saved courier link that is safe to open (http or https only), or null. Older http links still open. */
export function openableCourierLink(saved: string | null | undefined): string | null {
  if (!saved || !/^https?:\/\//i.test(saved) || !URL.canParse(saved)) return null;
  return saved;
}

/** The host of a saved link, for a short label; the link itself is opened exactly as saved. */
export function courierLinkHost(saved: string | null | undefined): string | null {
  const link = openableCourierLink(saved);
  return link ? new URL(link).hostname : null;
}

/** True when the pasted value looks like a share link rather than an order ID. */
export const looksLikeLink = (raw: string) => /^\s*(https?:\/\/|www\.)|lalamove\.com/i.test(raw);

/** A Lalamove order ID: digits, spaces and dashes removed. Null for anything else (such as a link). */
export function normalizeBookingId(raw: string): string | null {
  const id = raw.replace(/[\s-]/g, "");
  return /^[A-Za-z0-9]{1,64}$/.test(id) ? id : null;
}

export function readCapability(body: unknown): CourierCapability {
  const value = body as { mode?: unknown; message?: unknown } | null;
  const mode = value?.mode === "enabled" || value?.mode === "unavailable" ? value.mode : "manual";
  return { mode, message: typeof value?.message === "string" ? value.message : null };
}

export type CourierBookingPreview = {
  bookingId: string;
  status: string;
  shareLink: string | null;
  driverAssigned: boolean;
  stops: { name: string | null; address: string | null }[];
  alreadyLinkedToThisOrder: boolean;
  replacesBookingId: string | null;
};

async function call<T>(path: string, method: "GET" | "POST" | "PUT", body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/pos/${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
    credentials: "same-origin",
    signal: signal ?? AbortSignal.timeout(25_000),
  });
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const message = typeof (data as { message?: unknown } | null)?.message === "string"
      ? (data as { message: string }).message
      : typeof data === "string" ? data : text.trim() || `Request failed (${response.status}).`;
    throw new Error(message);
  }
  return data as T;
}

/** Never throws: if the capability can't be loaded, staff keep the manual controls. */
export async function fetchCourierCapability(signal?: AbortSignal): Promise<CourierCapability> {
  try {
    return readCapability(await call<unknown>("order-management/courier-tracking/capability", "GET", undefined, signal));
  } catch {
    return MANUAL_CAPABILITY;
  }
}

export const previewCourierBooking = (orderId: string, bookingId: string) =>
  call<CourierBookingPreview>(`order-management/orders/${orderId}/courier-booking/preview`, "POST", { bookingId });

export const linkCourierBooking = (orderId: string, bookingId: string) =>
  call<CourierTracking>(`order-management/orders/${orderId}/courier-booking`, "PUT", { bookingId });

/** The saved status (no Lalamove call). Null when no booking is linked (204). */
export const fetchCurrentCourierTracking = async (orderId: string, signal?: AbortSignal) =>
  readCourierTracking(await call<unknown>(`order-management/orders/${orderId}/courier-booking`, "GET", undefined, signal));

/** How often an open order re-reads its saved courier status while the booking is in progress. */
export const COURIER_POLL_MS = 15_000;

/** Statuses after which the booking won't move again, so there's nothing to watch for. */
export const isFinalCourierStatus = (status: string | null | undefined) =>
  status === LALAMOVE_STATUS.completed || status === LALAMOVE_STATUS.canceled ||
  status === LALAMOVE_STATUS.rejected || status === LALAMOVE_STATUS.expired;

/** True when something staff can see differs (avoids re-rendering the order for nothing). */
export function courierTrackingChanged(a: CourierTracking | null | undefined, b: CourierTracking | null | undefined) {
  if (!a || !b) return a !== b;
  return a.bookingId !== b.bookingId || a.status !== b.status || a.statusAt !== b.statusAt ||
    a.needsReview !== b.needsReview || a.awaitingPosConfirmation !== b.awaitingPosConfirmation ||
    a.trackingUnavailable !== b.trackingUnavailable || a.lastCheckedAt !== b.lastCheckedAt ||
    a.driverAssignedAt !== b.driverAssignedAt || a.history.length !== b.history.length ||
    a.previousBookingIds.length !== b.previousBookingIds.length;
}

export const refreshCourierBooking = (orderId: string) =>
  call<CourierTracking>(`order-management/orders/${orderId}/courier-booking/refresh`, "POST", {});

/** api-pos's tracking object, tolerating missing fields. */
export function readCourierTracking(value: unknown): CourierTracking | null {
  const t = value as Partial<CourierTracking> | null | undefined;
  if (!t || typeof t.bookingId !== "string" || !t.bookingId) return null;
  return {
    provider: typeof t.provider === "string" ? t.provider : "Lalamove",
    bookingId: t.bookingId,
    status: typeof t.status === "string" ? t.status : null,
    statusAt: t.statusAt ?? null,
    driverAssignedAt: t.driverAssignedAt ?? null,
    needsReview: !!t.needsReview,
    awaitingPosConfirmation: !!t.awaitingPosConfirmation,
    lastCheckedAt: t.lastCheckedAt ?? null,
    trackingUnavailable: !!t.trackingUnavailable,
    linkedAt: t.linkedAt ?? "",
    linkedByName: t.linkedByName ?? null,
    previousBookingIds: Array.isArray(t.previousBookingIds) ? t.previousBookingIds.map(String) : [],
    history: Array.isArray(t.history) ? t.history : [],
  };
}

export const formatCourierTime = (iso: string | null | undefined) => {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
};
