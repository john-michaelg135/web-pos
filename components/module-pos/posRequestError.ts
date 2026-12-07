/**
 * A refused or unanswered request to api-pos through the browser proxy (/api/pos/...), with what the
 * page needs to react (api-pos issue #66).
 */
export type PosRequestError = Error & {
  status: number;
  /** GCash refusals name the input to fix ("reference", "receipt" or "payment"). */
  field?: string;
  /** 409 from a decision: another terminal already moved the order; `currentStatus` is where it is now. */
  conflict: boolean;
  currentStatus?: string;
  /** 429: how long the cooldown lasts. Only the wait; it says nothing about the earlier request. */
  retryAfterSeconds?: number;
  /**
   * No definite answer: no response, a gateway timeout, or a cooldown. The server may already have
   * recorded the request, so look it up (or retry with the same operation key) instead of starting over.
   */
  outcomeUnknown: boolean;
};

const UNKNOWN_OUTCOME = new Set([0, 429, 502, 503, 504]);

export function posRequestError(
  message: string,
  status: number,
  data: Record<string, unknown> | null,
  retryAfterHeader: string | null,
): PosRequestError {
  let retryAfterSeconds: number | undefined;
  if (status === 429) {
    const fromBody = typeof data?.retryAfterSeconds === "number" ? data.retryAfterSeconds : Number(retryAfterHeader);
    retryAfterSeconds = Number.isFinite(fromBody) && fromBody > 0 ? Math.ceil(fromBody) : 5;
  }
  const text = retryAfterSeconds ? `${message} Try again in ${retryAfterSeconds}s.` : message;
  return Object.assign(new Error(text), {
    status,
    field: typeof data?.field === "string" ? data.field : undefined,
    conflict: status === 409 && data?.conflict === true,
    currentStatus: typeof data?.currentStatus === "string" ? data.currentStatus : undefined,
    retryAfterSeconds,
    outcomeUnknown: UNKNOWN_OUTCOME.has(status),
  });
}

/** GET order-management/orders/{id}/complete-payment/{attemptId}. */
export interface PaymentAttemptStatus {
  attemptId: string;
  settled: boolean;
  paymentStatus: string;
  orderStatus: string;
}

/** What a terminal that lost the Complete Payment answer should show, from the attempt's recorded state. */
export type PaymentAttemptOutcome =
  | { kind: "recorded" }
  | { kind: "paid-elsewhere" }
  | { kind: "not-recorded" };

export function paymentAttemptOutcome(status: PaymentAttemptStatus): PaymentAttemptOutcome {
  if (status.settled) return { kind: "recorded" };
  if (status.paymentStatus !== "Partial") return { kind: "paid-elsewhere" };
  return { kind: "not-recorded" };
}
