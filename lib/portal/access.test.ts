import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Validation } from "./client";

const asked: string[] = [];
let granted = new Set<string>();
let role = "Cashier";

vi.mock("./client", () => ({
  validateSession: async (_handle: string, module: string): Promise<Validation> => {
    asked.push(module);
    return granted.has(module)
      ? { decision: "allowed", staff: { name: "Kael", username: "kael", email: "kael@example.test", role } }
      : { decision: "denied" };
  },
}));

const { accessFor, isFullPageLoad, REMEMBER_DENIED_MS, REMEMBER_MS, ROLE_LOOKUP_ORDER } = await import("./access");

let handles = 0;
/** A new session per test, so no test reads another's remembered answers. */
const session = () => accessFor(`handle-${++handles}`, { bypass: false });

describe("Portal answers across page loads (issue #70)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T04:00:00Z"));
    asked.length = 0;
    granted = new Set();
    role = "Cashier";
  });
  afterEach(() => vi.useRealTimers());

  it("remembers a grant for 30 s and a refusal for 10 min", () => {
    expect(REMEMBER_MS).toBe(30_000);
    expect(REMEMBER_DENIED_MS).toBe(600_000);
  });

  it("asks a refused Module again only after 10 min", async () => {
    const handle = `handle-${++handles}`;
    const load = () => accessFor(handle, { bypass: false }).check("Stock Management");

    expect((await load()).decision).toBe("denied");
    vi.advanceTimersByTime(REMEMBER_MS + 1_000);
    expect((await load()).decision).toBe("denied");
    vi.advanceTimersByTime(REMEMBER_DENIED_MS - REMEMBER_MS - 2_000);
    expect((await load()).decision).toBe("denied");
    expect(asked).toEqual(["Stock Management"]);

    granted.add("Stock Management"); // granted by an Administrator
    vi.advanceTimersByTime(2_000);
    expect((await load()).decision).toBe("allowed");
    expect(asked).toEqual(["Stock Management", "Stock Management"]);
  });

  it("asks a granted Module again after 30 s, so a revoke takes effect", async () => {
    granted.add("Sales Processing");
    const handle = `handle-${++handles}`;
    const load = () => accessFor(handle, { bypass: false }).check("Sales Processing");

    expect((await load()).decision).toBe("allowed");
    vi.advanceTimersByTime(REMEMBER_MS - 1_000);
    expect((await load()).decision).toBe("allowed");
    expect(asked).toHaveLength(1);

    granted.clear(); // revoked
    vi.advanceTimersByTime(2_000);
    expect((await load()).decision).toBe("denied");
    expect(asked).toHaveLength(2);
  });

  it("finds a Cashier's Role without asking the Dashboard", async () => {
    granted = new Set(["Sales Processing", "Order Management"]);

    const found = await session().role();

    expect(found).toMatchObject({ decision: "allowed", role: "Cashier" });
    expect(asked).toEqual(["Sales Processing"]);
  });

  it("asks the Dashboard last", async () => {
    expect(ROLE_LOOKUP_ORDER.at(-1)?.name).toBe("Dashboard");
    expect(ROLE_LOOKUP_ORDER).toHaveLength(7);

    await session().role(); // holds nothing: every Module is asked once
    expect(asked.at(-1)).toBe("Dashboard");
  });

  it("still finds an Admin's Role on the first answer", async () => {
    role = "Admin";
    granted = new Set(ROLE_LOOKUP_ORDER.map(({ name }) => name));

    expect(await session().role()).toMatchObject({ decision: "allowed", role: "Admin" });
    expect(asked).toEqual(["Sales Processing"]);
  });

  it("asks a refused Module again on a full page load, so a new grant shows on refresh", async () => {
    const handle = `handle-${++handles}`;
    const navigate = () => accessFor(handle, { bypass: false }).check("Stock Management");
    const refresh = () => accessFor(handle, { bypass: false, recheckDenied: true }).check("Stock Management");

    expect((await navigate()).decision).toBe("denied");
    granted.add("Stock Management"); // granted by an Administrator a few seconds later
    vi.advanceTimersByTime(5_000);

    expect((await navigate()).decision).toBe("denied"); // client-side navigation: still quiet
    expect((await refresh()).decision).toBe("allowed"); // F5: asked again
    expect((await navigate()).decision).toBe("allowed"); // and remembered as a grant
    expect(asked).toEqual(["Stock Management", "Stock Management"]);
  });

  it("reuses grants on a full page load", async () => {
    granted.add("Sales Processing");
    const handle = `handle-${++handles}`;

    await accessFor(handle, { bypass: false }).check("Sales Processing");
    await accessFor(handle, { bypass: false, recheckDenied: true }).check("Sales Processing");

    expect(asked).toEqual(["Sales Processing"]);
  });

  it("treats only a document request without the RSC header as a full page load", () => {
    const headers = (h: Record<string, string>) => new Headers(h);

    expect(isFullPageLoad(headers({ "sec-fetch-dest": "document" }))).toBe(true);
    expect(isFullPageLoad(headers({ "sec-fetch-dest": "document", rsc: "1" }))).toBe(false);
    expect(isFullPageLoad(headers({ "sec-fetch-dest": "empty", rsc: "1" }))).toBe(false);
    expect(isFullPageLoad(headers({ "sec-fetch-dest": "document", "next-router-prefetch": "1" }))).toBe(false);
    expect(isFullPageLoad(headers({}))).toBe(false);
  });
});
