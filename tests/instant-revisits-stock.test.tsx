// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "@testing-library/react";
import { invalidateRevisits, resetRevisitsForTests } from "@/lib/revisit-cache";

// api-pos#94: Stock Levels shows recent levels and request counts at once on a revisit, then checks with the server.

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
  resetRevisitsForTests();
  cleanup();
  vi.clearAllMocks();
});


const levelReads = () => urls().filter((u) => u.startsWith("/api-pos/inventory/stock/all")).length;

describe("Stock Levels revisits (api-pos#94)", () => {
  it("shows the levels and request chips at once on a revisit, then reads them again in the background", async () => {
    nav.query = "tab=levels";
    const first = render(<ViewStockManagement />);
    expect((await screen.findAllByText("2 open requests")).length).toBeGreaterThan(0);
    expect(levelReads()).toBe(1);
    first.unmount();

    // The server is slow on the revisit: the kept rows show anyway, marked as being checked.
    let answerLevels!: (rows: unknown) => void;
    api.get.mockImplementation(async (url: string) => {
      if (url.startsWith("/api-pos/inventory/stock/all")) return new Promise((resolve) => { answerLevels = (rows) => resolve({ data: rows }); });
      if (url.startsWith("/api-pos/stock-requests/open-counts")) return { data: [{ variationId: 11, locationId: 8, count: 2 }] };
      return { data: [] };
    });
    render(<ViewStockManagement />);
    expect(screen.getAllByText("Ube Halaya").length).toBeGreaterThan(0);
    expect(screen.getAllByText("2 open requests").length).toBeGreaterThan(0);
    expect(screen.getAllByText("70").length).toBeGreaterThan(0);
    await waitFor(() => expect(levelReads()).toBe(2));
    // Stock Management shows no "Updated …" / "Checking…" line, only the out-of-date warning.
    expect(screen.queryByTestId("freshness-note")).toBeNull();

    await act(async () => answerLevels([{ ...stockRow, quantity: 64 }]));
    expect(screen.getAllByText("64").length).toBeGreaterThan(0);
    expect(screen.queryByTestId("freshness-note")).toBeNull();
  });

  it("reads the levels again after a stock write, keeping the rows on screen", async () => {
    nav.query = "tab=levels";
    render(<ViewStockManagement />);
    await screen.findAllByText("2 open requests");
    api.get.mockImplementation(async (url: string) => {
      if (url.startsWith("/api-pos/inventory/stock/all")) return { data: [{ ...stockRow, quantity: 60 }] };
      if (url.startsWith("/api-pos/stock-requests/open-counts")) return { data: [] };
      return { data: [] };
    });
    act(() => invalidateRevisits(["stock-levels", "stock-request-counts"]));
    expect(screen.getAllByText("70").length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.getAllByText("60").length).toBeGreaterThan(0));
    expect(screen.queryByText("2 open requests")).toBeNull();
  });
});


it("keeps a low-stock notification focused only for the current visit", async () => {
  nav.query = "tab=levels&locationId=8&variationId=11&other=kept";
  window.history.replaceState(null, "", `/stock-management?${nav.query}#stock`);
  const first = render(<ViewStockManagement />);
  expect(await screen.findByText("Showing the item from your notification.")).toBeTruthy();
  await waitFor(() => expect(window.location.search).toBe("?tab=levels&other=kept"));
  expect(window.location.hash).toBe("#stock");
  nav.query = window.location.search.slice(1);
  first.rerender(<ViewStockManagement />);
  expect(screen.getByText("Showing the item from your notification.")).toBeTruthy();
  first.unmount();
  render(<ViewStockManagement />);
  expect(screen.queryByText("Showing the item from your notification.")).toBeNull();
});
