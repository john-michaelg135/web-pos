// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// api-pos#92: an assigned user's stock read starts from their assigned branch, without waiting for the branch
// directory; nothing from another branch, a switched-off branch or a superseded read is shown.

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn() }));
vi.mock("@/components/module-pos/api", () => ({
  apiClient: { instance: api, apiPos: { productCatalogProductsList: async () => ({ data: [] }), locationsList: async () => ({ data: [] }) } },
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams("tab=levels"),
}));

const auth = vi.hoisted(() => ({
  value: { user: { id: "portal-mira", role: "POS Manager", isSuperUser: false }, isLoading: false, canRead: () => true },
}));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => auth.value }));

type Loc = { locationId: number; locationName: string; locationType: string; isPrimary: boolean };
const antipolo: Loc = { locationId: 8, locationName: "Antipolo Store", locationType: "Store", isPrimary: true };
const makati: Loc = { locationId: 9, locationName: "Makati Store", locationType: "Store", isPrimary: true };
const scope = vi.hoisted(() => ({
  value: { scope: "assigned" as "assigned" | "all", locations: [] as Loc[], isLoading: false, isUnassigned: false },
}));
vi.mock("@/lib/useMyLocations", () => ({ useMyLocations: () => scope.value }));

type Branch = { locationId: number; locationName: string; locationType: string; isActive: boolean };
const branches = vi.hoisted(() => ({ read: vi.fn<() => Promise<Branch[]>>() }));
vi.mock("@/lib/branch-list", () => ({ readBranches: () => branches.read() }));

import { ViewStockManagement } from "@/components/views/ViewStockManagement";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const row = (locationId: number, locationName: string, productName: string) => ({
  stockId: locationId * 100 + 11, variationId: 11, variationName: "UH-300|Jar|300g", productName, locationId, locationName, quantity: 70,
});
const directory: Branch[] = [
  { locationId: 8, locationName: "Antipolo Store", locationType: "Store", isActive: true },
  { locationId: 9, locationName: "Makati Store", locationType: "Store", isActive: true },
];

const urls = () => api.get.mock.calls.map(([url]) => String(url));
const stockUrls = () => urls().filter((u) => u.startsWith("/api-pos/inventory/stock/all"));

beforeEach(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false, media: query, onchange: null, addListener: () => {}, removeListener: () => {},
    addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  scope.value = { scope: "assigned", locations: [antipolo], isLoading: false, isUnassigned: false };
  branches.read.mockResolvedValue(directory);
  api.get.mockImplementation(async (url: string) => {
    if (url === "/api-pos/inventory/stock/all?locationId=8") return { data: [row(8, "Antipolo Store", "Ube Halaya")] };
    if (url === "/api-pos/inventory/stock/all?locationId=9") return { data: [row(9, "Makati Store", "Yema Spread")] };
    if (url === "/api-pos/stock-requests/open-counts?locationId=8") return { data: [{ variationId: 11, locationId: 8, count: 2 }] };
    if (url === "/api-pos/stock-requests/open-counts?locationId=9") return { data: [{ variationId: 11, locationId: 9, count: 1 }] };
    return { data: [] };
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Stock Levels before the branch directory (api-pos#92)", () => {
  it("starts the assigned branch's stock and count reads while the branch directory is still on its way", async () => {
    const pending = deferred<Branch[]>();
    branches.read.mockReturnValue(pending.promise);
    render(<ViewStockManagement />);

    await waitFor(() => expect(stockUrls()).toEqual(["/api-pos/inventory/stock/all?locationId=8"]));
    expect(urls()).toContain("/api-pos/stock-requests/open-counts?locationId=8");
    // The branch's active status isn't known yet, so its rows wait.
    expect(screen.queryByText("Ube Halaya")).toBeNull();

    await act(async () => pending.resolve(directory));
    expect((await screen.findAllByText("Ube Halaya")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText("2 open requests")).length).toBeGreaterThan(0);
    // Still no history read on first load.
    expect(urls().some((u) => u.includes("stock/movements") || u.includes("stock-receiving"))).toBe(false);
  });

  it("shows no rows for an assigned branch the directory lists as switched off", async () => {
    branches.read.mockResolvedValue([{ ...directory[0], isActive: false }, directory[1]]);
    render(<ViewStockManagement />);

    expect((await screen.findAllByText(/No items found/)).length).toBeGreaterThan(0);
    expect(screen.queryByText("Ube Halaya")).toBeNull();
  });

  it("reads nothing for an unassigned user, or while their scope is still loading", async () => {
    scope.value = { scope: "assigned", locations: [], isLoading: true, isUnassigned: false };
    const { rerender } = render(<ViewStockManagement />);
    await act(async () => {});
    scope.value = { scope: "assigned", locations: [], isLoading: false, isUnassigned: true };
    rerender(<ViewStockManagement />);
    await act(async () => {});

    expect(stockUrls()).toEqual([]);
    expect(urls().some((u) => u.includes("open-counts"))).toBe(false);
  });

  it("never shows a slower answer for the previous branch after the assigned branch changes", async () => {
    const oldStock = deferred<{ data: unknown[] }>();
    const oldCounts = deferred<{ data: unknown[] }>();
    const fast = api.get.getMockImplementation()!;
    api.get.mockImplementation((url: string, config?: { signal?: AbortSignal }) => {
      if (url === "/api-pos/inventory/stock/all?locationId=8") return oldStock.promise;
      if (url === "/api-pos/stock-requests/open-counts?locationId=8") return oldCounts.promise;
      return fast(url, config);
    });
    const { rerender } = render(<ViewStockManagement />);
    await waitFor(() => expect(stockUrls()).toContain("/api-pos/inventory/stock/all?locationId=8"));

    // The user's assignment moves to Makati before Antipolo's reads answer.
    scope.value = { scope: "assigned", locations: [makati], isLoading: false, isUnassigned: false };
    rerender(<ViewStockManagement />);
    expect((await screen.findAllByText("Yema Spread")).length).toBeGreaterThan(0);
    expect((await screen.findAllByText("1 open request")).length).toBeGreaterThan(0);

    await act(async () => {
      oldStock.resolve({ data: [row(8, "Antipolo Store", "Ube Halaya")] });
      oldCounts.resolve({ data: [{ variationId: 11, locationId: 9, count: 5 }] });
    });
    expect(screen.queryByText("Ube Halaya")).toBeNull();
    expect(screen.queryByText("5 open requests")).toBeNull();
    expect(screen.getAllByText("1 open request").length).toBeGreaterThan(0);
  });
});
