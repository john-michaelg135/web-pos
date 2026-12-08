// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue #79: the Sales Processing grid asks for the register's branch first, asks for unpriced items
// only for those who see them, and never shows one branch's prices after switching to another.

const auth = vi.hoisted(() => ({ role: "Cashier" }));
const branches = [
  { locationId: 2, locationName: "Antipolo", locationType: "Store", isPrimary: true },
  { locationId: 5, locationName: "Makati", locationType: "Store", isPrimary: false },
];

vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ user: { role: auth.role }, isLoading: false, canRead: () => true }),
}));
vi.mock("@/lib/useMyLocations", () => ({
  useMyLocations: () => ({ scope: "assigned", locations: branches, isLoading: false, isUnassigned: false }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("@/components/module-pos/StartingCashGate", () => ({
  default: ({ locationId }: { locationId: number }) => <p>drawer {locationId}</p>,
}));
vi.mock("@/components/module-pos/api", () => ({ apiClient: { apiPos: { locationsList: vi.fn() } } }));

const get = vi.hoisted(() => vi.fn());
vi.mock("axios", async (original) => {
  const real = (await original()) as { default: { isCancel: (e: unknown) => boolean } };
  return { default: { get, isCancel: real.default.isCancel } };
});

import ViewSalesProcessing from "@/components/views/ViewSalesProcessing";

type Pending = { url: string; resolve: (data: unknown) => void };
let requests: Pending[];

const item = (name: string, price: number) => ({
  productId: 1, productName: name, productCategory: "Jams", variationId: price, variationName: "250 g",
  price, hasPrice: true, stockQuantity: 3, isInStock: true,
});

const params = (url: string) => new URL(url, "http://pos.test").searchParams;

describe("Sales Processing product grid", () => {
  beforeEach(() => {
    requests = [];
    get.mockImplementation((url: string) => new Promise((resolve) => requests.push({ url, resolve: (data) => resolve({ data }) })));
    window.localStorage.clear();
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("asks for the saved register first, without unpriced items for a cashier", async () => {
    window.localStorage.setItem("pos:register-branch", "5");
    auth.role = "Cashier";
    render(<ViewSalesProcessing />);

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(params(requests[0].url).get("locationId")).toBe("5");
    expect(params(requests[0].url).has("includeUnpriced")).toBe(false);
    expect(screen.getByText("drawer 5")).toBeTruthy();
  });

  it("still asks for unpriced items for a manager", async () => {
    auth.role = "POS Manager";
    render(<ViewSalesProcessing />);

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(params(requests[0].url).get("locationId")).toBe("2");
    expect(params(requests[0].url).get("includeUnpriced")).toBe("true");
  });

  it("drops the earlier branch's grid on a switch and ignores its late answer", async () => {
    auth.role = "Cashier";
    render(<ViewSalesProcessing />);
    await waitFor(() => expect(requests).toHaveLength(1));
    await act(async () => requests[0].resolve([item("Antipolo Jam", 150)]));
    expect(await screen.findByText("Antipolo Jam")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Register branch"), { target: { value: "5" } });
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(params(requests[1].url).get("locationId")).toBe("5");
    expect(screen.queryByText("Antipolo Jam")).toBeNull();

    // Back to Antipolo and on to Makati again before anything answers: only the last request counts.
    fireEvent.change(screen.getByLabelText("Register branch"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Register branch"), { target: { value: "5" } });
    await waitFor(() => expect(requests).toHaveLength(4));
    await act(async () => requests[3].resolve([item("Makati Jam", 160)]));
    await act(async () => requests[2].resolve([item("Late Antipolo Jam", 150)]));

    expect(await screen.findByText("Makati Jam")).toBeTruthy();
    expect(screen.queryByText("Late Antipolo Jam")).toBeNull();
  });
});
