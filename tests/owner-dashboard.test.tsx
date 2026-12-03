// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { name: "Jude Santos", isSuperUser: true } }) }));

import OwnerDashboard from "@/components/module-pos/OwnerDashboard";

// The figures from the dashboard review: Dec 1–31 viewed on Dec 4, compared with Nov 1–4.
const dashboard = {
  dateFrom: "2026-12-01",
  dateTo: "2026-12-31",
  previousDateFrom: "2026-11-01",
  previousDateTo: "2026-11-04",
  previousPeriodTo: "2026-11-30",
  isInProgress: true,
  granularity: "day",
  generatedAt: "2026-12-04T02:00:00Z",
  netSales: { current: 3138, previous: 600 },
  grossSales: 3657,
  discounts: 10,
  returns: 509,
  otherIncome: { current: 12501, previous: 300 },
  forfeitedDeposits: 12500,
  keptChange: 1,
  collections: { current: 15329, previous: 900 },
  collectionsBreakdown: { payments: 15828, keptChange: 1, refunds: 500 },
  refundsPending: { amount: 0, count: 0, asOf: "2026-12-04T02:00:00Z" },
  transactions: { current: 11, previous: 2 },
  averageSaleValue: { current: 331.55, previous: 300 },
  unitsSold: { current: 17, previous: 2 },
  stockLosses: { current: 0, previous: 0 },
  unitsLost: 0,
  trend: [
    { label: "Dec 1", previousLabel: "Nov 1", collections: 2000, previousCollections: 300, isFuture: false },
    { label: "Dec 2", previousLabel: "Nov 2", collections: 13329, previousCollections: 600, isFuture: false },
    { label: "Dec 3", previousLabel: "Nov 3", collections: 0, previousCollections: 62000, isFuture: true },
  ],
  salesByBranch: [
    { locationId: 1, name: "Quiapo Store Branch", netSales: 3138, otherIncome: 12501, collections: 15329, refundsPending: 0, transactions: 11 },
    { locationId: 2, name: "SM City Fairview Bazaar", netSales: 0, otherIncome: 0, collections: 0, refundsPending: 0, transactions: 0 },
    { locationId: 3, name: "SM City Taytay Bazaar", netSales: 0, otherIncome: 0, collections: 0, refundsPending: 0, transactions: 0 },
    { locationId: 4, name: "Noma Bazaar", netSales: 0, otherIncome: 0, collections: 0, refundsPending: 0, transactions: 0 },
  ],
  topProducts: [],
  salesByChannel: [
    { channel: "Store/Walk-in", netSales: 3138, otherIncome: 1, collections: 2829, transactions: 11 },
    { channel: "Institutional", netSales: 0, otherIncome: 12500, collections: 12500, transactions: 0 },
  ],
  branchesToday: [],
};

describe("Owner dashboard", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(dashboard), { status: 200 })));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("writes out each figure's formula so the cards add up", async () => {
    render(<OwnerDashboard />);
    expect(await screen.findByText("₱3,657.00 gross − ₱10.00 discounts − ₱509.00 returns")).toBeTruthy();
    expect(screen.getByText("(₱3,657.00 gross − ₱10.00 discounts) ÷ 11 transactions")).toBeTruthy();
    expect(screen.getByText("₱15,828.00 payments + ₱1.00 kept change − ₱500.00 refunds")).toBeTruthy();
    expect(screen.getByText("₱12,500.00 forfeited deposits + ₱1.00 kept change")).toBeTruthy();
    // Net sales + other income = ₱15,639.00 earned; collections ₱15,329.00: the ₱310.00 is named.
    expect(screen.getByText("₱15,639.00")).toBeTruthy();
    expect(screen.getByText("−₱310.00")).toBeTruthy();
  });

  it("never prints a percentage off a tiny base, and names the days compared", async () => {
    render(<OwnerDashboard />);
    await screen.findByText("+423%");
    expect(screen.queryByText(/\d{4}%/)).toBeNull();
    expect(screen.getByText("Up from ₱300.00")).toBeTruthy(); // other income, not "+4067%"
    expect(screen.getAllByText("Up from 2")).toHaveLength(2);  // transactions and units sold: counts under 5
    expect(screen.getAllByText(/Nov 1 – Nov 4, 2026/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Nov 1 – Nov 30, 2026 to compare/)).toBeNull();
  });

  it("says a single value in words and folds away empty branches", async () => {
    render(<OwnerDashboard />);
    expect(await screen.findByText(/of net sales came from/)).toBeTruthy();
    expect(screen.getByText("3 branches with no sales this period")).toBeTruthy();
    expect(screen.getByText("All clear: no refund requests waiting")).toBeTruthy();
    expect(screen.queryByText(/how the business is doing/)).toBeNull();
    expect(screen.getByText(/11 transactions, ₱3,138\.00 net sales/)).toBeTruthy();
  });

  it("labels the previous line by its own month and keeps off-scale points marked", async () => {
    render(<OwnerDashboard />);
    expect(await screen.findByText(/Previous · Nov 1 – Nov 30, 2026/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fit to this period" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "What is net sales?" })).toBeTruthy();
  });
});
