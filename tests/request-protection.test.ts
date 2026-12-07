import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { proxyApiPos } from "@/lib/portal/api-pos-proxy";
import { isAllowedPosEndpoint } from "@/lib/portal/pos-endpoints";
import { paymentAttemptOutcome, posRequestError } from "@/components/module-pos/posRequestError";
import { askRefusal, BUSY } from "@/lib/probe-copilot";

// api-pos issue #66: operation keys reach api-pos, a 429 is only a wait, a lost payment answer is
// looked up before another payment, and a busy Copilot is not the daily cap.

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("proxy", () => {
  it("forwards the operation key and passes Retry-After and the replay marker back", async () => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({ message: "Wait", retryAfterSeconds: 4 }, { status: 429, headers: { "retry-after": "4", "idempotent-replayed": "true" } }),
    );
    vi.stubGlobal("fetch", fetch);
    const request = new NextRequest("https://localhost:3002/api/pos/order-management/orders/7/approve-refund", {
      method: "PUT",
      headers: { cookie: "pos_session=h", "content-type": "application/json", "idempotency-key": "6f1c2b9e-0d7a-4a51-9c1e-2b7f9a0c4d11" },
      body: "{}",
    });

    const response = await proxyApiPos(request, "/api-pos/order-management/orders/7/approve-refund", "PUT");

    const sent = fetch.mock.calls[0][1].headers as Headers;
    expect(sent.get("idempotency-key")).toBe("6f1c2b9e-0d7a-4a51-9c1e-2b7f9a0c4d11");
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("4");
    expect(response.headers.get("idempotent-replayed")).toBe("true");
  });

  it("drops a malformed operation key", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({}));
    vi.stubGlobal("fetch", fetch);
    const request = new NextRequest("https://localhost:3002/api/pos/x", {
      method: "PUT",
      headers: { cookie: "pos_session=h", "idempotency-key": "bad key; DROP" },
      body: "{}",
    });
    await proxyApiPos(request, "/api-pos/x", "PUT");
    expect((fetch.mock.calls[0][1].headers as Headers).get("idempotency-key")).toBeNull();
  });
});

describe("allowlist", () => {
  it("lets a terminal look up one Complete Payment attempt, and nothing broader", () => {
    expect(isAllowedPosEndpoint("GET", "order-management/orders/12/complete-payment/6f1c2b9e-0d7a-4a51-9c1e-2b7f9a0c4d11")).toBe(true);
    expect(isAllowedPosEndpoint("GET", "order-management/orders/12/complete-payment")).toBe(false);
    expect(isAllowedPosEndpoint("GET", "order-management/orders/12/complete-payment/../../refunds")).toBe(false);
    expect(isAllowedPosEndpoint("PUT", "order-management/orders/12/complete-payment/abc")).toBe(false);
  });
});

describe("request errors", () => {
  it("treats a cooldown, a gateway timeout and no answer as an unknown outcome", () => {
    for (const status of [0, 429, 502, 503, 504]) expect(posRequestError("x", status, null, null).outcomeUnknown).toBe(true);
    for (const status of [400, 403, 404, 409, 422]) expect(posRequestError("x", status, null, null).outcomeUnknown).toBe(false);
  });

  it("says how long a cooldown lasts", () => {
    const error = posRequestError("This refund is already being approved.", 429, { retryAfterSeconds: 3 }, "3");
    expect(error.retryAfterSeconds).toBe(3);
    expect(error.message).toBe("This refund is already being approved. Try again in 3s.");
    expect(posRequestError("Wait.", 429, null, "7").retryAfterSeconds).toBe(7);
  });

  it("recognises another terminal's decision", () => {
    const error = posRequestError("Order ORD-1 is Refunded.", 409, { conflict: true, currentStatus: "Refunded" }, null);
    expect(error.conflict).toBe(true);
    expect(error.currentStatus).toBe("Refunded");
    expect(posRequestError("GCash reference used", 409, { field: "reference" }, null).conflict).toBe(false);
  });

  it("reads a lost payment's recorded state", () => {
    const base = { attemptId: "a", orderStatus: "Paid" };
    expect(paymentAttemptOutcome({ ...base, settled: true, paymentStatus: "Paid" }).kind).toBe("recorded");
    expect(paymentAttemptOutcome({ ...base, settled: false, paymentStatus: "Paid" }).kind).toBe("paid-elsewhere");
    expect(paymentAttemptOutcome({ ...base, settled: false, paymentStatus: "Partial" }).kind).toBe("not-recorded");
  });
});

describe("Copilot refusals", () => {
  it("offers a timed retry when busy and leaves the counter alone", () => {
    expect(askRefusal(503, { reason: BUSY, limit: "busy", retryAfterSeconds: 15 })).toEqual({ reason: BUSY, retry: true, waitSeconds: 15, dailyCap: false });
  });

  it("empties the counter only for the daily cap", () => {
    const refusal = askRefusal(429, { reason: "You've used today's 40 questions.", limit: "daily" });
    expect(refusal.dailyCap).toBe(true);
    expect(refusal.retry).toBe(false);
    expect(askRefusal(503, { reason: "Copilot couldn't answer just now. Try again." })).toMatchObject({ retry: true, dailyCap: false });
  });
});
