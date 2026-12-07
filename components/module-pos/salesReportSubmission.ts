"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";

import { apiClient } from "@/components/module-pos/api";
import { signatureAsPng } from "@/components/module-pos/signaturePng";

/**
 * Emailing the signed Sales Report to the owner (api-pos issue #30). The server picks the
 * recipient, rebuilds the report and renders the PDF; the page only sends what was reviewed
 * (period, branch, fingerprint) and the signature.
 */

const BASE = "/api-pos/analytics/sales-report";

export interface SubmissionSettings {
  ready: boolean;
  recipient: string | null;
  message: string | null;
}

export interface SubmissionRecord {
  confirmationKey: string;
  reference: string;
  status: "Sending" | "Sent" | "Failed" | "Uncertain";
  recipient: string;
  periodLabel: string;
  scopeLabel: string;
  reportType?: string;
  signerName: string;
  signedAt: string;
  sentAt: string | null;
  attempts: number;
  errorCode: string | null;
  error: string | null;
}

/** Where the dialog is. `sent` only ever follows Gmail's acceptance. */
export type SubmissionPhase =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "checking" }
  | { kind: "sent"; record: SubmissionRecord }
  | { kind: "failed"; message: string; record?: SubmissionRecord }
  | { kind: "uncertain"; message: string; record?: SubmissionRecord }
  /** api-pos #66: a new send came too soon after this signer's last one. Submit waits until `until` (ms). */
  | { kind: "cooldown"; message: string; until: number }
  | { kind: "error"; message: string };

export interface SubmissionTarget {
  /** Which report was signed (sales-summary when left out). */
  report?: string;
  /** Discounts, Voids & Refunds only: the filters the signer reviewed. */
  eventType?: string;
  eventStatus?: string;
  dateFrom?: string;
  dateTo?: string;
  locationId?: number;
  /** Fingerprint of the report the signer reviewed. */
  fingerprint?: string;
}

/** Long enough for a Gmail token refresh plus a send; after it, the status is looked up instead. */
const SUBMIT_TIMEOUT_MS = 70_000;
const POLL_INTERVAL_MS = 3_000;
const POLL_ATTEMPTS = 20;

/** Maps the API's answer for a confirmation to what the dialog shows. */
export function phaseFor(record: SubmissionRecord): SubmissionPhase {
  switch (record.status) {
    case "Sent":
      return { kind: "sent", record };
    case "Failed":
      return { kind: "failed", record, message: record.error ?? "The report was not sent." };
    case "Uncertain":
      return {
        kind: "uncertain",
        record,
        message:
          record.error ??
          "It is not known whether the email reached the owner.",
      };
    default:
      return { kind: "checking" };
  }
}

const messageOf = (data: unknown, fallback: string) =>
  data && typeof data === "object" && "message" in data && typeof data.message === "string" ? data.message : fallback;
const codeOf = (data: unknown) =>
  data && typeof data === "object" && "code" in data && typeof data.code === "string" ? data.code : undefined;

/** Seconds to wait from a 429: the body's retryAfterSeconds, else the Retry-After header. */
export function retryAfterSecondsOf(data: unknown, headers?: unknown): number {
  const fromBody =
    data && typeof data === "object" && "retryAfterSeconds" in data && typeof data.retryAfterSeconds === "number"
      ? data.retryAfterSeconds
      : NaN;
  const header =
    headers && typeof headers === "object" && "retry-after" in headers ? Number((headers as Record<string, unknown>)["retry-after"]) : NaN;
  const seconds = Number.isFinite(fromBody) ? fromBody : header;
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 5;
}

const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
        (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));

/**
 * State for one opening of the Submit dialog: its settings, its confirmation key (fresh each time
 * the dialog opens, reused for every retry of that confirmation) and where the send stands.
 */
export function useSalesReportSubmission({
  open,
  target,
  onReportChanged,
}: {
  open: boolean;
  target: SubmissionTarget;
  /** The figures changed since the dialog opened: reload and show the updated report. */
  onReportChanged: () => void;
}) {
  const [settings, setSettings] = useState<SubmissionSettings | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [phase, setPhase] = useState<SubmissionPhase>({ kind: "idle" });
  const keyRef = useRef<string>("");
  const signatureRef = useRef<string | null>(null);
  const openRef = useRef(open);
  // Bumped by begin(); a settings answer for an earlier opening is ignored.
  const openingRef = useRef(0);
  const cooldownTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendingRef = useRef(false);

  useEffect(() => () => {
    if (cooldownTimer.current) clearTimeout(cooldownTimer.current);
  }, []);

  useEffect(() => {
    openRef.current = open;
    // Closing the dialog abandons any lookup still polling for it.
    if (!open) keyRef.current = "";
  }, [open]);

  /** Call when the dialog opens: a fresh confirmation, and the configured recipient. */
  const begin = useCallback(() => {
    keyRef.current = newKey();
    signatureRef.current = null;
    const opening = ++openingRef.current;
    setPhase({ kind: "idle" });
    setSettings(null);
    setSettingsError(null);
    apiClient.instance
      .get<SubmissionSettings>(`${BASE}/submission-settings`)
      .then(({ data }) => opening === openingRef.current && setSettings(data))
      .catch((err) => {
        if (opening !== openingRef.current) return;
        setSettingsError(
          axios.isAxiosError(err) && err.response
            ? messageOf(err.response.data, "The email settings could not be loaded.")
            : "The email settings could not be loaded. Check your connection.",
        );
      });
  }, []);

  /** Asks the server what happened to this confirmation (after a lost or late answer). */
  const lookUp = useCallback(async () => {
    const key = keyRef.current;
    setPhase({ kind: "checking" });
    for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
      if (!key || !openRef.current || key !== keyRef.current) return;
      try {
        const { data } = await apiClient.instance.get<SubmissionRecord>(`${BASE}/submissions/${key}`);
        const next = phaseFor(data);
        if (next.kind !== "checking") {
          setPhase(next);
          return;
        }
      } catch (err) {
        if (axios.isAxiosError(err) && err.response?.status === 404) {
          // The server never recorded this confirmation, so nothing was sent.
          setPhase({ kind: "failed", message: "The report was not sent. You can try again." });
          return;
        }
        if (!axios.isAxiosError(err) || !err.response) {
          setPhase({
            kind: "uncertain",
            message: "The connection was lost, so it is not known yet whether the report was sent. Check the status again before sending another copy.",
          });
          return;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
    setPhase({
      kind: "uncertain",
      message: "Gmail has not confirmed the email yet. Check the status again in a minute before sending another copy.",
    });
  }, []);

  /**
   * Sends this confirmation. The first call carries the signature; a retry after a definite
   * failure repeats it (the server sends the PDF it already signed). `resendUncertain` is only
   * for an explicit "send another copy" after an uncertain delivery.
   */
  const submit = useCallback(
    async (signature: string | null, options: { resendUncertain?: boolean } = {}) => {
      // One send per click: a second click in the same tick is ignored (api-pos issue #66).
      if (sendingRef.current) return;
      sendingRef.current = true;
      try {
        const key = keyRef.current;
        setPhase({ kind: "submitting" });
        try {
          if (signature) signatureRef.current = await signatureAsPng(signature);
        } catch (err) {
          setPhase({ kind: "error", message: err instanceof Error ? err.message : "The signature could not be read." });
          return;
        }
        if (!signatureRef.current) {
          setPhase({ kind: "error", message: "Sign the report first." });
          return;
        }
        try {
          const { data } = await apiClient.instance.post<SubmissionRecord>(
            `${BASE}/submissions`,
            {
              confirmationKey: key,
              report: target.report ?? "sales-summary",
              eventType: target.eventType || null,
              eventStatus: target.eventStatus || null,
              dateFrom: target.dateFrom,
              dateTo: target.dateTo,
              locationId: target.locationId ?? null,
              fingerprint: target.fingerprint,
              signature: signatureRef.current,
              resendUncertain: !!options.resendUncertain,
            },
            { timeout: SUBMIT_TIMEOUT_MS },
          );
          if (key !== keyRef.current) return;
          const next = phaseFor(data);
          if (next.kind === "checking") await lookUp();
          else setPhase(next);
        } catch (err) {
          if (key !== keyRef.current) return;
          const response = axios.isAxiosError(err) ? err.response : undefined;
          // No answer, or the proxy gave up waiting: the server may still have sent it.
          if (!response || response.status === 502 || response.status === 504) {
            await lookUp();
            return;
          }
          const code = codeOf(response.data);
          if (response.status === 409 && code === "report_changed") {
            onReportChanged();
            return;
          }
          if (response.status === 429) {
            // This confirmation was not recorded (a repeat of it would have been answered, not throttled):
            // wait out the signer's cooldown, then Submit sends this same confirmation.
            const seconds = retryAfterSecondsOf(response.data, response.headers);
            setPhase({
              kind: "cooldown",
              until: Date.now() + seconds * 1000,
              message: messageOf(response.data, `You sent a report moments ago. Wait ${seconds} seconds before sending another.`),
            });
            if (cooldownTimer.current) clearTimeout(cooldownTimer.current);
            cooldownTimer.current = setTimeout(() => {
              if (key === keyRef.current) setPhase((current) => (current.kind === "cooldown" ? { kind: "idle" } : current));
            }, seconds * 1000);
            return;
          }
          setPhase({ kind: "error", message: messageOf(response.data, "The report could not be submitted.") });
        }
      } finally {
        sendingRef.current = false;
      }
    },
    [target.report, target.eventType, target.eventStatus, target.dateFrom, target.dateTo, target.locationId, target.fingerprint, lookUp, onReportChanged],
  );

  return { settings, settingsError, phase, begin, submit, lookUp };
}
