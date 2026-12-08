// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ViewOrderManagement from "@/components/views/ViewOrderManagement";

type Row = { orderId: number; orderNumber?: string; orderType: string; orderStatus: string; locationId?: number };
type PageQuery = { Tab?: string; Status?: string; Channel?: string; Search?: string; LocationId?: number; Page?: number; PageSize?: number };

const server = vi.hoisted(() => ({
  rows: [] as Row[],
  calls: [] as PageQuery[],
  linkedOrderId: null as string | null,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => ({ get: (key: string) => (key === "orderId" ? server.linkedOrderId : null) }),
}));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: {}, can: () => true, canRead: () => true }) }));
vi.mock("@/lib/useMyLocations", () => ({ useMyLocations: () => ({ scope: "all", locations: [], isLoading: false }) }));
vi.mock("@/components/module-pos/useMediaQuery", () => ({ useMediaQuery: () => false }));
vi.mock("@/components/module-pos/OrderCard", () => ({
  default: ({ order, onStatusUpdate }: { order: { id: string }; onStatusUpdate: (status: string) => void }) => (
    <tr><td>Order {order.id}</td><td><button type="button" onClick={() => onStatusUpdate("completed")}>Complete {order.id}</button></td></tr>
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
  server.calls = [];
  server.linkedOrderId = null;
  server.rows = [
    ...Array.from({ length: 9 }, (_, i) => ({ orderId: i + 1, orderNumber: "TEST-" + (i + 1), orderType: i === 8 ? "Institutional" : "Store", orderStatus: i === 8 ? "Shipped" : "Processing" })),
    ...["Refund Requested", "Refunded", "Void Requested", "Voided"].map((orderStatus, i) => ({ orderId: 10 + i, orderType: "Store", orderStatus })),
  ];
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Rows 64px tall starting 420px down a 720px window: four fit. */
function fourRowsFit() {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("innerHeight", 720);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, this.tagName === "TR" ? 420 : 0, 100, 64);
  });
}

it("pages nine orders in both directions when only four rows fit, asking the server for one page at a time", async () => {
  fourRowsFit();
  render(<ViewOrderManagement />);
  await screen.findByText("Showing 1–4 of 9");
  // The first request already asks for the rows that fit, measured from the loading skeleton.
  expect(server.calls[0]).toMatchObject({ Tab: "active", Page: 1, PageSize: 4 });
  const next = screen.getByRole("button", { name: "Next" });
  const previous = screen.getByRole("button", { name: "Previous" });
  expect(previous.hasAttribute("disabled")).toBe(true);
  fireEvent.click(next);
  expect(await screen.findByText("Order 5")).toBeTruthy();
  expect(server.calls.some((call) => call.Page === 2 && call.PageSize === 4)).toBe(true);
  fireEvent.click(next);
  expect(await screen.findByText("Showing 9–9 of 9")).toBeTruthy();
  expect(next.hasAttribute("disabled")).toBe(true);
  fireEvent.click(previous);
  expect(await screen.findByText("Showing 5–8 of 9")).toBeTruthy();
});

it("reads the next page ahead and keeps pages already seen, so Next and Previous don't wait", async () => {
  fourRowsFit();
  render(<ViewOrderManagement />);
  await screen.findByText("Showing 1–4 of 9");
  // Page 2 is read ahead while page 1 is on screen.
  await waitFor(() => expect(server.calls.some((call) => call.Page === 2)).toBe(true));
  const reads = (page: number) => server.calls.filter((call) => call.Page === page).length;

  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(await screen.findByText("Showing 5–8 of 9")).toBeTruthy();
  expect(reads(2)).toBe(1);
  await waitFor(() => expect(reads(3)).toBe(1)); // and page 3 is read ahead in turn

  fireEvent.click(screen.getByRole("button", { name: "Previous" }));
  expect(await screen.findByText("Showing 1–4 of 9")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  expect(await screen.findByText("Showing 9–9 of 9")).toBeTruthy();
  // Every page was asked for once.
  expect([reads(1), reads(2), reads(3)]).toEqual([1, 1, 1]);
});

it("reads the page again after an action instead of showing the kept copy", async () => {
  fourRowsFit();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  render(<ViewOrderManagement />);
  await screen.findByText("Showing 1–4 of 9");
  await waitFor(() => expect(server.calls.some((call) => call.Page === 2)).toBe(true));

  server.rows = server.rows.map((o) => (o.orderId === 1 ? { ...o, orderStatus: "Completed" } : o));
  fireEvent.click(screen.getByRole("button", { name: "Complete 1" }));
  expect(await screen.findByText("Showing 1–4 of 8")).toBeTruthy();

  // Page 2 read before the action is stale: it's read again, now starting at order 6.
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(await screen.findByText("Order 6")).toBeTruthy();
  expect(screen.queryByText("Order 5")).toBeNull();
});

it("badge counts come from the server and cover every page", async () => {
  fourRowsFit();
  render(<ViewOrderManagement />);
  await screen.findByText("Showing 1–4 of 9");
  expect(screen.getByRole("tab", { name: /Active/ }).textContent).toContain("9");
  expect(screen.getByRole("tab", { name: /Refunds/ }).textContent).toContain("2");
  expect(screen.getByRole("tab", { name: /Voids/ }).textContent).toContain("2");
});

it("moves to the last page when the last row of a page leaves it", async () => {
  fourRowsFit();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  render(<ViewOrderManagement />);
  await screen.findByText("Showing 1–4 of 9");
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  await screen.findByText("Showing 9–9 of 9");

  // Order 9 is completed from another tab's point of view: it leaves Active.
  server.rows = server.rows.map((o) => (o.orderId === 9 ? { ...o, orderStatus: "Completed" } : o));
  fireEvent.click(screen.getByRole("button", { name: "Complete 9" }));

  expect(await screen.findByText("Showing 5–8 of 8")).toBeTruthy();
  expect(screen.getByRole("tab", { name: /Completed/ }).textContent).toContain("1");
});

it.each([["Active", "Shipped", 9], ["Refunds", "Refunded", 11], ["Voids", "Voided", 13]] as const)(
  "%s starts with all statuses and can filter and clear from the toolbar",
  async (tab, status, id) => {
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    render(<ViewOrderManagement />);
    await screen.findByText("Order 1");
    fireEvent.click(screen.getByRole("tab", { name: new RegExp(tab) }));
    const total = tab === "Active" ? 9 : 2;
    expect(await screen.findByText(new RegExp("Showing .* of " + total))).toBeTruthy();
    const channel = screen.getByRole("button", { name: "All Channels" });
    expect(channel.parentElement?.nextElementSibling?.contains(screen.getByRole("button", { name: "All Statuses" }))).toBe(true);
    expect(screen.queryByRole("button", { name: "Filters" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All Statuses" }));
    fireEvent.click(screen.getByRole("button", { name: status + " (1)" }));
    expect(await screen.findByText("Order " + id)).toBeTruthy();
    expect(await screen.findByText(/Showing .* of 1$/)).toBeTruthy();
    expect(server.calls.at(-1)).toMatchObject({ Tab: tab.toLowerCase(), Status: status.toLowerCase() });
    fireEvent.click(screen.getByRole("button", { name: status + " (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "All Statuses" }));
    expect(await screen.findByText(new RegExp("Showing .* of " + total))).toBeTruthy();
  },
);

it("sends the order reference search and the channel selection to the server", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  render(<ViewOrderManagement />);
  await screen.findByText("Order 1");
  fireEvent.click(screen.getByRole("button", { name: "All Channels" }));
  fireEvent.click(screen.getByRole("button", { name: "Institutional" }));
  expect(await screen.findByText(/Showing .* of 1$/)).toBeTruthy();
  expect(screen.getByText("Order 9")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Institutional" }));
  fireEvent.click(screen.getByRole("button", { name: "Walk-in" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Search orders" }), { target: { value: "TEST-2" } });
  await waitFor(() => expect(server.calls.at(-1)).toMatchObject({ Channel: "walk-in", Search: "TEST-2" }));
  expect(await screen.findByText("Order 2")).toBeTruthy();
  expect(await screen.findByText(/Showing .* of 1$/)).toBeTruthy();
});

it("opens a notification's order by ID, wherever it is, on its own tab", async () => {
  fourRowsFit();
  server.linkedOrderId = "11"; // Refunded: not on the Active tab's first page
  render(<ViewOrderManagement />);
  expect(await screen.findByText(/Showing the order from your notification/)).toBeTruthy();
  expect(await screen.findByText("Order 11")).toBeTruthy();
  expect(screen.getByRole("tab", { name: /Refunds/ }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByText("Showing 1–1 of 1")).toBeTruthy();
});

it("says so when a notification's order can't be found", async () => {
  fourRowsFit();
  server.linkedOrderId = "999";
  render(<ViewOrderManagement />);
  expect(await screen.findByText("The order from your notification is no longer in your list.")).toBeTruthy();
});
