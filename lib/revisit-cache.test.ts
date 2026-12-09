// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_REVISIT_ENTRIES,
  REVISIT_RESOURCES,
  clearRevisits,
  effectsOfWrite,
  invalidateRevisits,
  noteWrite,
  onRevisitInvalidate,
  recallRevisit,
  rememberRevisit,
  resetRevisitsForTests,
  revisitEnabled,
  revisitEntryCount,
  revisitGeneration,
} from "./revisit-cache";

const ANA = JSON.stringify(["ana", "POS Manager", "grants"]);
const BEN = JSON.stringify(["ben", "Cashier", "grants"]);

const keep = (key: string, value: unknown, scope = ANA, at = Date.now()) =>
  rememberRevisit("stock-levels", scope, key, value, revisitGeneration("stock-levels"), at);

beforeEach(() => resetRevisitsForTests());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("revisit cache (api-pos#94)", () => {
  it("returns a kept answer only for the same reader, resource and request", () => {
    keep("[8]", [{ quantity: 70 }]);
    expect(recallRevisit("stock-levels", ANA, "[8]")?.value).toEqual([{ quantity: 70 }]);
    expect(recallRevisit("stock-levels", ANA, "[9]")).toBeNull();
    expect(recallRevisit("orders", ANA, "[8]")).toBeNull();
    // Another reader in this tab drops everything kept for the first one.
    expect(recallRevisit("stock-levels", BEN, "[8]")).toBeNull();
    expect(recallRevisit("stock-levels", ANA, "[8]")).toBeNull();
  });

  it("keeps nothing without a signed-in reader", () => {
    expect(keep("[8]", [1], "")).toBe(false);
    expect(recallRevisit("stock-levels", "", "[8]")).toBeNull();
  });

  it("never shows an answer older than its display age", () => {
    const at = 1_000_000;
    keep("[8]", [1], ANA, at);
    expect(recallRevisit("stock-levels", ANA, "[8]", at + 15_000)).not.toBeNull();
    expect(recallRevisit("stock-levels", ANA, "[8]", at + 15_001)).toBeNull();
    // And it is gone, not only hidden.
    expect(revisitEntryCount()).toBe(0);
  });

  it("keeps a bounded number of answers, dropping the least recently used", () => {
    for (let i = 0; i < MAX_REVISIT_ENTRIES; i++) keep(`[${i}]`, i);
    recallRevisit("stock-levels", ANA, "[0]"); // used again: now the most recent
    keep("[new]", "new");
    expect(revisitEntryCount()).toBe(MAX_REVISIT_ENTRIES);
    expect(recallRevisit("stock-levels", ANA, "[0]")).not.toBeNull();
    expect(recallRevisit("stock-levels", ANA, "[1]")).toBeNull();
  });

  it("refuses an answer from a read that started before an invalidation", () => {
    const started = revisitGeneration("stock-levels");
    invalidateRevisits(["stock-levels"]);
    expect(rememberRevisit("stock-levels", ANA, "[8]", [1], started)).toBe(false);
    expect(recallRevisit("stock-levels", ANA, "[8]")).toBeNull();
    // Another resource's invalidation doesn't matter.
    const orders = revisitGeneration("orders");
    invalidateRevisits(["stock-levels"]);
    expect(rememberRevisit("orders", ANA, "[1]", [1], orders)).toBe(true);
  });

  it("freezes what it keeps, so no page can change another page's copy", () => {
    const rows = [{ quantity: 70 }];
    keep("[8]", rows);
    const kept = recallRevisit<{ quantity: number }[]>("stock-levels", ANA, "[8]")!.value;
    expect(Object.isFrozen(kept)).toBe(true);
    expect(Object.isFrozen(kept[0])).toBe(true);
  });

  it("drops invalidated resources and tells listeners which ones", () => {
    keep("[8]", [1]);
    rememberRevisit("orders", ANA, "[1]", [1], revisitGeneration("orders"));
    const heard = vi.fn();
    const stop = onRevisitInvalidate(heard);
    invalidateRevisits(["stock-levels"]);
    expect(recallRevisit("stock-levels", ANA, "[8]")).toBeNull();
    expect(recallRevisit("orders", ANA, "[1]")).not.toBeNull();
    expect([...heard.mock.calls[0][0]]).toEqual(["stock-levels"]);
    expect(heard.mock.calls[0][1]).toEqual({ cleared: false });
    stop();
  });

  it("forgets everything on sign-out and says so; an expired session forgets quietly", () => {
    keep("[8]", [1]);
    const heard = vi.fn();
    const stop = onRevisitInvalidate(heard);
    clearRevisits({ broadcast: false });
    expect(revisitEntryCount()).toBe(0);
    expect(heard).toHaveBeenCalledWith(new Set(REVISIT_RESOURCES), { cleared: true });

    heard.mockClear();
    keep("[8]", [1]);
    clearRevisits({ broadcast: false, notify: false });
    expect(revisitEntryCount()).toBe(0);
    expect(heard).not.toHaveBeenCalled();
    stop();
  });

  it("hears another tab's writes and sign-outs, which carry resource names only", async () => {
    keep("[8]", [1]);
    rememberRevisit("orders", ANA, "[1]", [1], revisitGeneration("orders"));
    const otherTab = new BroadcastChannel("pos-revisits");
    const sent: unknown[] = [];
    otherTab.onmessage = (event) => sent.push(event.data);

    invalidateRevisits(["orders"]);
    await vi.waitFor(() => expect(sent).toEqual([{ type: "invalidate", resources: ["orders"] }]));

    otherTab.postMessage({ type: "invalidate", resources: ["stock-levels", "not-a-resource"] });
    await vi.waitFor(() => expect(recallRevisit("stock-levels", ANA, "[8]")).toBeNull());

    rememberRevisit("orders", ANA, "[1]", [1], revisitGeneration("orders"));
    otherTab.postMessage({ type: "clear" });
    await vi.waitFor(() => expect(revisitEntryCount()).toBe(0));
    otherTab.close();
  });

  it("maps writes to what they change", () => {
    expect(effectsOfWrite("/api-pos/inventory/adjustments/losses")).toEqual(["stock-levels", "stock-request-counts"]);
    expect(effectsOfWrite("/api-pos/transfers/T-1/receive")).toEqual(["stock-levels", "stock-request-counts"]);
    expect(effectsOfWrite("/api-pos/stock-requests/SR-1/cancel")).toEqual(["stock-request-counts"]);
    expect(effectsOfWrite("/api-pos/order-entry/orders")).toEqual(["orders", "stock-levels"]);
    expect(effectsOfWrite("/api-pos/order-entry/orders/42/transaction-summary")).toEqual([]);
    expect(effectsOfWrite("/api-pos/order-management/orders/42/transaction-summary")).toEqual([]);
    expect(effectsOfWrite("order-management/orders/5/void")).toEqual(["orders", "stock-levels"]);
    expect(effectsOfWrite("https://pos.example/api-pos/locations/3?x=1")).toEqual(["branches", "stock-levels"]);
    expect(effectsOfWrite("/api-pos/notifications/4/read")).toEqual([]);
    // Something new is assumed to change everything.
    expect(effectsOfWrite("/api-pos/something-new")).toEqual(REVISIT_RESOURCES);
  });

  it("invalidates after a write that succeeded or whose outcome is unknown, not after a refused one", () => {
    const heard = vi.fn();
    const stop = onRevisitInvalidate(heard);
    noteWrite("get", "/api-pos/inventory/stock/all", 200);
    noteWrite("post", "/api-pos/inventory/adjustments/losses", 400);
    noteWrite("post", "/api-pos/inventory/adjustments/losses", 403);
    expect(heard).not.toHaveBeenCalled();
    noteWrite("post", "/api-pos/inventory/adjustments/losses", 201);
    noteWrite("put", "order-management/orders/5/void", 409);
    noteWrite("put", "order-management/orders/5/void", 504);
    noteWrite("put", "order-management/orders/5/void", undefined);
    expect(heard).toHaveBeenCalledTimes(4);
    stop();
  });

  it("can be switched off for every resource or for some", () => {
    vi.stubEnv("NEXT_PUBLIC_POS_REVISITS_DISABLED", "orders, branches");
    expect(revisitEnabled("orders")).toBe(false);
    expect(revisitEnabled("stock-levels")).toBe(true);
    expect(rememberRevisit("orders", ANA, "[1]", [1], revisitGeneration("orders"))).toBe(false);

    vi.stubEnv("NEXT_PUBLIC_POS_REVISITS_DISABLED", "all");
    expect(keep("[8]", [1])).toBe(false);
    expect(recallRevisit("stock-levels", ANA, "[8]")).toBeNull();
  });
});
