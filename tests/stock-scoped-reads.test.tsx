// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// api-pos#82: Stock Management reads only what the open tab or item shows, for the resolved branch.

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn() }));
vi.mock("@/components/module-pos/api", () => ({
  apiClient: { instance: api, apiPos: { productCatalogProductsList: async () => ({ data: [] }), locationsList: async () => ({ data: [] }) } },
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const nav = vi.hoisted(() => ({ query: "tab=levels" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.query),
}));

const auth = vi.hoisted(() => ({
  value: { user: { id: "portal-mira", role: "POS Manager", isSuperUser: false }, isLoading: false, canRead: () => true },
}));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => auth.value }));

const myLocations = vi.hoisted(() => ({
  value: {
    scope: "assigned" as const,
    locations: [{ locationId: 8, locationName: "Antipolo Store", locationType: "Store", isPrimary: true }],
    isLoading: false,
    isUnassigned: false,
  },
}));
vi.mock("@/lib/useMyLocations", () => ({ useMyLocations: () => myLocations.value }));
vi.mock("@/lib/branch-list", () => ({
  readBranches: async () => [
    { locationId: 8, locationName: "Antipolo Store", locationType: "Store", isActive: true },
    { locationId: 9, locationName: "Makati Store", locationType: "Store", isActive: true },
  ],
}));

import { ViewStockManagement } from "@/components/views/ViewStockManagement";

const stockRow = { stockId: 1, variationId: 11, variationName: "UH-300|Jar|300g", productName: "Ube Halaya", locationId: 8, locationName: "Antipolo Store", quantity: 70 };
const receipt = (id: number) => ({
  receivingId: id, variationId: 11, variationName: "UH-300|Jar|300g", productName: "Ube Halaya", locationId: 8,
  locationName: "Antipolo Store", quantityReceived: 5, transferId: null, notes: "", receivedAt: "2026-12-05T02:00:00Z",
});

const urls = () => api.get.mock.calls.map(([url]) => String(url));

beforeEach(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  api.get.mockImplementation(async (url: string) => {
    if (url.startsWith("/api-pos/inventory/stock/all")) return { data: [stockRow] };
    if (url.startsWith("/api-pos/stock-requests/open-counts")) return { data: [{ variationId: 11, locationId: 8, count: 2 }] };
    if (url.startsWith("/api-pos/inventory/stock/movements")) return { data: [] };
    if (url.startsWith("/api-pos/inventory/stock-receiving/page")) return { data: { items: [receipt(1), receipt(2)], page: 1, pageSize: 20, total: 2 } };
    return { data: [] };
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Stock Management reads (api-pos#82)", () => {
  it("reads only the branch's levels and open-request counts on Stock Levels, and one item's history when it opens", async () => {
    nav.query = "tab=levels";
    render(<ViewStockManagement />);

    expect((await screen.findAllByText("2 open requests")).length).toBeGreaterThan(0);
    expect(urls()).toContain("/api-pos/inventory/stock/all?locationId=8");
    expect(urls()).toContain("/api-pos/stock-requests/open-counts?locationId=8");
    // Nothing reads the whole branch's levels, movements, receipts or request list.
    expect(urls().filter((u) => u.startsWith("/api-pos/inventory/stock/all"))).toEqual(["/api-pos/inventory/stock/all?locationId=8"]);
    expect(urls().some((u) => u.includes("stock/movements") || u.includes("stock-receiving") || u === "/api-pos/stock-requests")).toBe(false);

    fireEvent.click(screen.getAllByRole("button", { name: /View Stock/ })[0]);

    await waitFor(() => expect(urls()).toContain("/api-pos/inventory/stock/movements?locationId=8&variationId=11"));
    expect(urls().filter((u) => u.includes("stock/movements"))).toHaveLength(1);
  });

  it("reads one page of receipt history for the branch on a direct History visit", async () => {
    nav.query = "tab=history";
    render(<ViewStockManagement />);

    await waitFor(() => expect(screen.getAllByText("Ube Halaya").length).toBeGreaterThan(0));
    expect(urls().filter((u) => u.includes("stock-receiving"))).toEqual([
      "/api-pos/inventory/stock-receiving/page?locationId=8&page=1&pageSize=20",
    ]);
    expect(urls().some((u) => u.includes("stock/movements") || u.includes("stock/all"))).toBe(false);
    expect(screen.getByText(/Showing 1–2 of 2/)).toBeTruthy();
  });
});
