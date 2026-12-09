// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue #57 (api-pos): the report selector beside the Sales Summary.

const get = vi.fn();
vi.mock("@/components/module-pos/api", () => ({ apiClient: { instance: { get: (...a: unknown[]) => get(...a) } } }));

const { DailySalesReport, InventoryReport, ProductPerformanceReport, RETAIL_OVERVIEW_ENABLED, reportEnabled, reportsForRole, variantLine, varianceText } =
  await import("@/components/module-pos/SpecializedReports");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const scope = {
  report: "daily-sales",
  title: "Daily Sales",
  periodFrom: "2026-12-06T16:00:00Z",
  periodTo: "2026-12-07T15:59:59Z",
  businessDate: "2026-12-07",
  generatedAt: "2026-12-07T10:00:00Z",
  locationId: 8,
  branchLabel: "Antipolo Store Branch",
  units: "Amounts in Philippine pesos (₱), quantities in units.",
  limitations: ["Close notes aren't recorded with a drawer count yet, so none are shown."],
};

const totals = (over: Record<string, number> = {}) => ({
  grossSales: 1250, discounts: 50, returns: 20, netSales: 1180, otherIncome: 0, netSalesAndOtherIncome: 1180,
  transactions: 2, unitsSold: 3, refundCount: 1, averageTransaction: 600, systemLosses: 0, unitsLost: 0, lossCount: 0, ...over,
});

const shift = (countedCash: number | null) => ({
  entryId: 1, locationId: 8, branch: "Antipolo Store Branch", businessDate: "2026-12-07", openedBy: "Ana Cruz", openedAt: "2026-12-07T00:00:00Z",
  openingCash: 300, cashTendered: 600, changeGiven: 100, keptChange: 0, cashSales: 500, cashRefunds: 0, nonCashReceipts: 250,
  expectedCash: 800, countedCash, variance: countedCash == null ? null : countedCash - 800,
  status: countedCash == null ? "Awaiting count" : "Counted", autoClosed: false,
});

const daily = (countedCash: number | null, staff: object = { detail: "summary", staffWithSales: 1, transactions: 2 }) => ({
  scope, totals: totals(), byCategory: [], topProducts: [], byTender: [],
  drawer: { shifts: [shift(countedCash)], totalVariance: countedCash == null ? null : countedCash - 800, awaitingCount: countedCash == null ? 1 : 0 },
  staff,
});

describe("report menu", () => {
  it("gives each role only the reports it may open", () => {
    expect(reportsForRole("Manager")).toEqual(["daily-sales", "sales-summary", "product-performance", "inventory", "exceptions", "overview"]);
    expect(reportsForRole("General Manager")).toContain("employee-performance");
    expect(reportsForRole("CEO")).toContain("employee-performance");
    expect(reportsForRole("Cashier")).toEqual(["daily-sales", "sales-summary"]);
  });
});

describe("Daily Sales drawer", () => {
  it("shows ₱10 short when ₱790 is counted against ₱800 expected", async () => {
    get.mockResolvedValue({ data: daily(790) });
    render(<DailySalesReport date="2026-12-07" locationId={8} preparedBy="Mira" />);
    expect(await screen.findByText("₱10.00 short")).toBeTruthy();
    expect(get).toHaveBeenCalledWith("/api-pos/analytics/reports/daily-sales", expect.objectContaining({ params: { date: "2026-12-07", locationId: 8 } }));
  });

  it("shows Awaiting count before the drawer is counted", async () => {
    get.mockResolvedValue({ data: daily(null) });
    render(<DailySalesReport date="2026-12-07" locationId={8} preparedBy="Mira" />);
    expect(await screen.findByText("Awaiting count")).toBeTruthy();
    expect(varianceText({ variance: 0, countedCash: 800 })).toBe("Balanced");
  });

  it("keeps a Manager on the staff summary, with no employee rows", async () => {
    get.mockResolvedValue({ data: daily(790) });
    render(<DailySalesReport date="2026-12-07" locationId={8} preparedBy="Mira" />);
    expect(await screen.findByText("Staff who rang up sales")).toBeTruthy();
    expect(screen.queryByText("Rank")).toBeNull();
  });

  it("clears the previous branch's figures while the next branch loads", async () => {
    get.mockResolvedValueOnce({ data: daily(790) });
    const view = render(<DailySalesReport date="2026-12-07" locationId={8} preparedBy="Mira" />);
    await screen.findByText("₱10.00 short");
    get.mockReturnValueOnce(new Promise(() => {}));
    view.rerender(<DailySalesReport date="2026-12-07" locationId={9} preparedBy="Mira" />);
    expect(screen.queryByText("₱10.00 short")).toBeNull();
    expect(screen.getByRole("status", { name: "Loading Daily Sales" })).toBeTruthy();
  });

  it("drops the request for a selection the user has already left, then shows only the last one", async () => {
    // api-pos#83: a quick switch cancels the earlier read, so the API stops working on it.
    get.mockReturnValueOnce(new Promise(() => {}));
    const view = render(<DailySalesReport date="2026-12-07" locationId={8} preparedBy="Mira" />);
    const first = (get.mock.calls[0] as [string, { signal: AbortSignal }])[1].signal;
    expect(first.aborted).toBe(false);

    get.mockResolvedValueOnce({ data: daily(810) });
    view.rerender(<DailySalesReport date="2026-12-07" locationId={9} preparedBy="Mira" />);
    expect(first.aborted).toBe(true);
    expect(await screen.findByText("₱10.00 over")).toBeTruthy();
    expect((get.mock.calls[1] as [string, { params: { locationId: number } }])[1].params.locationId).toBe(9);
  });

  it("says why a report was refused", async () => {
    get.mockRejectedValue({ response: { status: 403, data: { message: "You do not have access to this location." } } });
    render(<DailySalesReport date="2026-12-07" locationId={9} preparedBy="Mira" />);
    expect(await screen.findByText("You do not have access to this location.")).toBeTruthy();
  });
});

describe("Product Performance", () => {
  it("shows no cost, profit or margin columns, since the POS records no product cost", async () => {
    const row = {
      variationId: 13, sku: "PV-1", productName: "Polvoron", variationName: "PV-1|Pack|10 pcs", category: "Sweets",
      unitsSold: 0, unitsReturned: 0, grossSales: 0, discounts: 0, returns: 0, netSales: 0,
      cogs: null, grossProfit: null, grossMarginPercent: null, marginNote: "Unavailable: no net sales", onHand: 10, stockedNoSales: true,
    };
    get.mockResolvedValue({
      data: {
        scope: { ...scope, report: "product-performance", title: "Product Performance", businessDate: null },
        rows: [row], topSellers: [], slowMovers: [row], highMargin: [], lowMargin: [],
        totals: { products: 1, unitsSold: 0, unitsReturned: 0, netSales: 0, cogs: null, grossProfit: null, grossMarginPercent: null, costCoveragePercent: 0, productsMissingCost: 0, stockedNoSales: 1 },
      },
    });
    render(<ProductPerformanceReport dateFrom="a" dateTo="b" locationId={8} preparedBy="Mira" />);
    await waitFor(() => expect(screen.getAllByText("No sales").length).toBeGreaterThan(0));
    for (const gone of ["COGS", "Gross profit", "Gross margin", "Margin ranking", "Unavailable"]) expect(screen.queryByText(gone)).toBeNull();
    expect(screen.getAllByText("PV-1 · Pack · 10 pcs").length).toBeGreaterThan(0);
  });
});

describe("loading skeletons", () => {
  it("shows the Daily Sales layout, with the drawer and employee table a General Manager sees", () => {
    get.mockReturnValue(new Promise(() => {}));
    render(<DailySalesReport date="2026-12-07" locationId={8} preparedBy="Mira" viewer={{ employees: true, drawer: true }} />);
    const loading = screen.getByRole("status", { name: "Loading Daily Sales" });
    for (const text of ["Daily Sales", "Net sales", "Sales by category", "Tender", "Top five products", "Cash drawer", "Staff activity", "Hours worked", "About these figures"]) {
      expect(loading.textContent).toContain(text);
    }
  });

  it("leaves out the drawer and employee table for a viewer who doesn't see them", () => {
    get.mockReturnValue(new Promise(() => {}));
    render(<DailySalesReport date="2026-12-07" locationId={8} preparedBy="Mira" />);
    const loading = screen.getByRole("status", { name: "Loading Daily Sales" });
    expect(loading.textContent).not.toContain("Cash drawer");
    expect(loading.textContent).toContain("Staff who rang up sales");
  });

  it("shows the Inventory sections and stock columns", () => {
    get.mockReturnValue(new Promise(() => {}));
    render(<InventoryReport dateFrom="a" dateTo="b" locationId={8} preparedBy="Mira" />);
    const loading = screen.getByRole("status", { name: "Loading Inventory" });
    for (const text of ["Stock as of", "Recorded shrinkage by reason", "Stock by branch and SKU", "Returns to stock", "Loss value"]) {
      expect(loading.textContent).toContain(text);
    }
  });
});

describe("Retail Overview", () => {
  it("is turned off, so it can't be opened", () => {
    expect(RETAIL_OVERVIEW_ENABLED).toBe(false);
    expect(reportEnabled("overview")).toBe(false);
    expect(reportEnabled("inventory")).toBe(true);
  });
});

describe("product line", () => {
  it("writes the SKU once when the variation name repeats it", () => {
    expect(variantLine("UBH-SMH-CON-200G", "UBH-SMH-CON-200G|Container|200 G")).toBe("UBH-SMH-CON-200G · Container · 200 G");
    expect(variantLine("", "UHT-SM-199|Pouch|99g")).toBe("UHT-SM-199 · Pouch · 99g");
    expect(variantLine("PV-1", "Pack", "Sweets")).toBe("PV-1 · Pack · Sweets");
  });
});

describe("Money Audit periods", () => {
  it("puts Today above This month; This month stays the Sales Report's list", async () => {
    const { AUDIT_PERIOD_OPTIONS, PERIOD_OPTIONS } = await import("@/lib/reportPeriods");
    expect(AUDIT_PERIOD_OPTIONS.slice(0, 2).map((o) => o.value)).toEqual(["today", "this-month"]);
    expect(PERIOD_OPTIONS.map((o) => o.value)).not.toContain("today");
  });
});

describe("Employee table", () => {
  it("has no Upsells column", async () => {
    get.mockResolvedValue({ data: daily(790, { detail: "employee", staffWithSales: 1, transactions: 2, employees: [], unattributed: { sales: 100, returns: 0, netSales: 100, transactions: 1 } }) });
    render(<DailySalesReport date="2026-12-07" locationId={8} preparedBy="Mira" />);
    expect(await screen.findByText("Hours worked")).toBeTruthy();
    expect(screen.queryByText("Upsells")).toBeNull();
  });
});
