// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ViewOrderManagement from "@/components/views/ViewOrderManagement";
import { act } from "@testing-library/react";
import { invalidateRevisits, resetRevisitsForTests } from "@/lib/revisit-cache";

// api-pos#94: Order Management shows the page kept from a recent visit at once, then checks with the server.

type Row = { orderId: number; orderNumber?: string; orderType: string; orderStatus: string; locationId?: number };
type PageQuery = { Tab?: string; Status?: string; Channel?: string; Search?: string; LocationId?: number; Page?: number; PageSize?: number };

const server = vi.hoisted(() => ({
  rows: [] as Row[],
  calls: [] as PageQuery[],
  linkedOrderId: null as string | null,
  linkedAction: null as string | null,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => ({ get: (key: string) => (key === "orderId" ? server.linkedOrderId : key === "action" ? server.linkedAction : null) }),
}));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "ana", role: "POS Manager" }, grants: "[]", can: () => true, canRead: () => true }) }));
vi.mock("@/lib/useMyLocations", () => ({ useMyLocations: () => ({ scope: "all", locations: [], isLoading: false }) }));
vi.mock("@/components/module-pos/useMediaQuery", () => ({ useMediaQuery: () => false }));
vi.mock("@/components/module-pos/OrderCard", () => ({
  default: ({ order, onStatusUpdate, openOnMount }: { order: { id: string }; onStatusUpdate: (status: string) => void; openOnMount?: string | null }) => (
    <tr><td>Order {order.id}</td><td>{openOnMount ? `Opened ${order.id} for ${openOnMount}` : null}</td><td><button type="button" onClick={() => onStatusUpdate("completed")}>Complete {order.id}</button></td></tr>
  ),
}));

// A stand-in for api-pos GET order-management/orders/page (issue #80): filters, counts and pages.
const inTab = (o: Row, tab = "active", status?: string) => {
  const s = o.orderStatus;
  switch (tab) {
    case "refunds": return status === "requested" ? s === "Refund Requested" : status === "refunded" ? s === "Refunded" : s === "Refund Requested" || s === "Refunded";
    case "voids": return status === "requested" ? s === "Void Requested" : status === "voided" ? s === "Voided" : s === "Void Requested" || s === "Voided";
    case "completed": return s === "Completed";
    case "paid": return s === "Paid";
    case "cancelled": return s === "Cancelled";
    default: return status ? s.toLowerCase() === status : s === "Processing" || s === "Shipped";
  }
};
vi.mock("@/components/module-pos/api", () => ({
  apiClient: { apiPos: {
    orderManagementOrdersPageList: async (query: PageQuery) => {
      server.calls.push(query);
      const scope = server.rows.filter((o) =>
        (!query.Channel || (query.Channel === "walk-in" ? o.orderType === "Store" : o.orderType.toLowerCase() === query.Channel))
        && (!query.Search || (o.orderNumber ?? "").toLowerCase().includes(query.Search.toLowerCase())));
      const count = (tab: string, status?: string) => scope.filter((o) => inTab(o, tab, status)).length;
      const listed = scope.filter((o) => inTab(o, query.Tab, query.Status));
      const size = query.PageSize ?? 20;
      const page = Math.min(Math.max(1, query.Page ?? 1), Math.max(1, Math.ceil(listed.length / size)));
      return { data: {
        items: listed.slice((page - 1) * size, page * size), page, pageSize: size, total: listed.length,
        counts: {
          active: count("active"), processing: count("active", "processing"), shipped: count("active", "shipped"),
          paid: count("paid"), completed: count("completed"),
          refunds: count("refunds"), refundRequested: count("refunds", "requested"), refunded: count("refunds", "refunded"), refundRejected: 0,
          voids: count("voids"), voidRequested: count("voids", "requested"), voided: count("voids", "voided"), voidRejected: 0,
          cancelled: count("cancelled"),
        },
      } };
    },
    orderManagementOrdersDetail: async (orderId: number) => {
      const row = server.rows.find((o) => o.orderId === orderId);
      if (!row) throw Object.assign(new Error("Not found"), { status: 404 });
      return { data: row };
    },
  } },
}));

beforeEach(() => {
  window.history.replaceState(null, "", "/order-management");
  server.calls = [];
  server.linkedOrderId = null;
  server.linkedAction = null;
  server.rows = [
    ...Array.from({ length: 9 }, (_, i) => ({ orderId: i + 1, orderNumber: "TEST-" + (i + 1), orderType: i === 8 ? "Institutional" : "Store", orderStatus: i === 8 ? "Shipped" : "Processing" })),
    ...["Refund Requested", "Refunded", "Void Requested", "Voided"].map((orderStatus, i) => ({ orderId: 10 + i, orderType: "Store", orderStatus })),
  ];
});
afterEach(() => { cleanup(); resetRevisitsForTests(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Rows 64px tall starting 420px down a 720px window: four fit. */
function fourRowsFit() {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("innerHeight", 720);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, this.tagName === "TR" ? 420 : 0, 100, 64);
  });
}

it("shows the page kept from a recent visit at once, then reads it again", async () => {
  fourRowsFit();
  const first = render(<ViewOrderManagement />);
  await screen.findByText("Showing 1–4 of 9");
  first.unmount();
  const before = server.calls.length;

  // Another terminal completed order 1 meanwhile.
  server.rows = server.rows.map((o) => (o.orderId === 1 ? { ...o, orderStatus: "Completed" } : o));
  render(<ViewOrderManagement />);
  // The kept page is on screen straight away (no skeleton), marked as being checked ...
  expect(screen.getByText("Showing 1–4 of 9")).toBeTruthy();
  expect(screen.getByTestId("freshness-note").getAttribute("data-state")).toBe("refreshing");
  // ... and the same page is asked for again, without waiting for a measurement.
  expect(server.calls.length).toBeGreaterThan(before);
  expect(server.calls[before]).toMatchObject({ Tab: "active", Page: 1, PageSize: 4 });
  expect(await screen.findByText("Showing 1–4 of 8")).toBeTruthy();
  expect(screen.getByTestId("freshness-note").getAttribute("data-state")).toBe("current");
});

it("waits for the server on a revisit once the kept page is older than 15 seconds", async () => {
  fourRowsFit();
  const first = render(<ViewOrderManagement />);
  await screen.findByText("Showing 1–4 of 9");
  first.unmount();
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 16_000);
  render(<ViewOrderManagement />);
  expect(screen.queryByText("Showing 1–4 of 9")).toBeNull();
  expect(await screen.findByText("Showing 1–4 of 9")).toBeTruthy();
});

it("reads the page again when an order changes in another tab", async () => {
  fourRowsFit();
  render(<ViewOrderManagement />);
  await screen.findByText("Showing 1–4 of 9");
  server.rows = server.rows.filter((o) => o.orderId !== 2);
  act(() => invalidateRevisits(["orders"], { broadcast: false }));
  // The rows stay while it reads.
  expect(screen.getByText("Order 1")).toBeTruthy();
  expect(await screen.findByText("Showing 1–4 of 8")).toBeTruthy();
});

it("opens a Delivered by courier notification's order with Confirm Delivery", async () => {
  fourRowsFit();
  server.linkedOrderId = "9";
  server.linkedAction = "confirm-delivery";
  window.history.replaceState(null, "", "/order-management?orderId=9&action=confirm-delivery&other=kept#details");
  const first = render(<ViewOrderManagement />);
  expect(await screen.findByText("Opened 9 for confirm-delivery")).toBeTruthy();
  expect(window.location.search).toBe("?other=kept");
  expect(window.location.hash).toBe("#details");
  server.linkedOrderId = null;
  server.linkedAction = null;
  first.rerender(<ViewOrderManagement />);
  expect(screen.getByText(/Showing the order from your notification/)).toBeTruthy();

  fireEvent.click(screen.getByRole("tab", { name: /paid/i }));
  fireEvent.click(screen.getByRole("tab", { name: /active/i }));
  expect(screen.queryByText("Opened 9 for confirm-delivery")).toBeNull();

  first.unmount();
  server.linkedAction = new URLSearchParams(window.location.search).get("action");
  server.linkedOrderId = new URLSearchParams(window.location.search).get("orderId");
  render(<ViewOrderManagement />);
  expect(await screen.findByText("Order 1")).toBeTruthy();
  expect(screen.queryByText(/Showing the order from your notification/)).toBeNull();
  expect(screen.queryByText("Opened 9 for confirm-delivery")).toBeNull();
});

it("opens nothing by itself for a plain order link", async () => {
  fourRowsFit();
  server.linkedOrderId = "9";
  render(<ViewOrderManagement />);
  expect(await screen.findByText("Order 9")).toBeTruthy();
  expect(screen.queryByText(/Opened 9/)).toBeNull();
});
