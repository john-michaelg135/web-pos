// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// "Delivered by courier" alert: the bell link opens the order with Confirm Delivery, and Confirm
// Shipment can link the Lalamove order ID in the same step when live tracking is on.

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/toast", () => ({ toast }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "ana", role: "POS Manager" }, grants: "[]", can: () => true, canRead: () => true }),
}));

import OrderCard from "@/components/module-pos/OrderCard";
import { ViewOrderModal } from "@/components/module-pos/ViewOrderModal";
import { CourierTrackingContext, type CourierCapability } from "@/components/module-pos/courierTracking";
import type { CourierTracking, Order } from "@/components/module-pos/types";
import { safeAlertLink } from "@/lib/staff-notifications";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const order = (overrides: Partial<Order> = {}): Order => ({
  id: "700",
  orderNumber: "ORD-20261201-0001",
  type: "institutional",
  customer: "Head Office",
  items: [],
  total: 800,
  amountPaid: 800,
  status: "shipped",
  date: "12/1/2026",
  location: "Makati Branch",
  isPreOrder: false,
  paymentStatus: "paid",
  paymentMethod: "cash",
  shipmentCourierReference: "https://share.lalamove.com/?abc",
  ...overrides,
});

const colors = { primary: "#a00", muted: "#666", border: "#ddd", text: "#111", cardBg: "#fff" };
const deliveryDialog = () => screen.queryByLabelText(/Received by/);

describe("Delivered by courier notification", () => {
  it("is a same-site link the bell follows", () => {
    expect(safeAlertLink("/order-management?orderId=700&action=confirm-delivery")).toBe("/order-management?orderId=700&action=confirm-delivery");
  });

  it("opens the order with Confirm Delivery showing", async () => {
    render(<table><tbody><OrderCard order={order()} {...colors} inputBg="#fff" viewMode="list"
      onConfirmDelivery={vi.fn()} openOnMount="confirm-delivery" /></tbody></table>);
    await waitFor(() => expect(deliveryDialog()).toBeTruthy());
  });

  it("opens just the order when delivery can no longer be confirmed", async () => {
    render(<table><tbody><OrderCard order={order({ status: "completed" })} {...colors} inputBg="#fff" viewMode="list"
      onConfirmDelivery={vi.fn()} openOnMount="confirm-delivery" /></tbody></table>);
    await waitFor(() => expect(screen.getAllByText("ORD-20261201-0001").length).toBeGreaterThan(1));
    expect(deliveryDialog()).toBeNull();
  });

  it("doesn't open anything without the link", () => {
    render(<table><tbody><OrderCard order={order()} {...colors} inputBg="#fff" viewMode="list" onConfirmDelivery={vi.fn()} /></tbody></table>);
    expect(deliveryDialog()).toBeNull();
  });
});

describe("Order request modal", () => {
  it.each(["Refund", "Void"])("keeps Manage Order open until a %s request succeeds", (kind) => {
    let closeOrder: (() => void) | undefined;
    const startRequest = (close: () => void) => { closeOrder = close; };
    render(<table><tbody><OrderCard order={order({ type: "store", status: "completed", createdAt: new Date().toISOString() })}
      {...colors} inputBg="#fff" viewMode="list" openOnMount="view"
      onRequestRefund={startRequest} onRequestVoid={startRequest} /></tbody></table>);
    fireEvent.click(screen.getByRole("button", { name: `Request ${kind}` }));
    expect(closeOrder).toBeDefined();
    expect(screen.getByRole("button", { name: `Request ${kind}` })).toBeTruthy();
    act(() => closeOrder?.());
    expect(screen.queryByRole("button", { name: `Request ${kind}` })).toBeNull();
  });
});

describe("Confirm Shipment with the Lalamove order ID", () => {
  const tracking: CourierTracking = {
    provider: "Lalamove", bookingId: "107900701184", status: "ON_GOING", statusAt: null, driverAssignedAt: null,
    needsReview: false, awaitingPosConfirmation: false, lastCheckedAt: null, trackingUnavailable: false,
    linkedAt: "2026-12-10T05:00:00Z", linkedByName: "Ana", previousBookingIds: [], history: [],
  };

  function openShipment(capability: CourierCapability, onStatusUpdate = vi.fn(async () => true), onTrackingChange = vi.fn()) {
    render(
      <CourierTrackingContext.Provider value={{ capability, onTrackingChange }}>
        <ViewOrderModal isOpen onClose={vi.fn()} order={order({ status: "paid", shipmentCourierReference: undefined })} {...colors}
          onStatusUpdate={onStatusUpdate} />
      </CourierTrackingContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Confirm Shipment" }));
    fireEvent.change(screen.getByLabelText("Lalamove share link (required)"), { target: { value: "https://share.lalamove.com/?abc" } });
    return { onStatusUpdate, onTrackingChange };
  }
  const confirm = () => screen.getByRole("button", { name: "Confirm" }) as HTMLButtonElement;

  it("isn't offered while live tracking is off", () => {
    openShipment({ mode: "manual", message: null });
    expect(screen.queryByLabelText("Lalamove order ID (optional)")).toBeNull();
    expect(confirm().disabled).toBe(false);
  });

  it("ships, then links the booking in the same step", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => {
      calls.push(`${init.method} ${url} ${String(init.body)}`);
      return Promise.resolve(new Response(JSON.stringify(tracking), { status: 200 }));
    }));
    const { onStatusUpdate, onTrackingChange } = openShipment({ mode: "enabled", message: null });
    fireEvent.change(screen.getByLabelText("Lalamove order ID (optional)"), { target: { value: "1079 0070 1184" } });
    fireEvent.click(confirm());

    await waitFor(() => expect(onTrackingChange).toHaveBeenCalledWith("700", expect.objectContaining({ bookingId: "107900701184" })));
    expect(onStatusUpdate).toHaveBeenCalledWith("shipped", "https://share.lalamove.com/?abc");
    expect(calls).toEqual(['PUT /api/pos/order-management/orders/700/courier-booking {"bookingId":"107900701184"}']);
  });

  it("stays optional: empty means ship only", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { onStatusUpdate } = openShipment({ mode: "enabled", message: null });
    fireEvent.click(confirm());
    await waitFor(() => expect(onStatusUpdate).toHaveBeenCalled());
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("explains a share link pasted as the ID and blocks Confirm", () => {
    openShipment({ mode: "enabled", message: null });
    fireEvent.change(screen.getByLabelText("Lalamove order ID (optional)"), { target: { value: "https://share.lalamove.com/?x" } });
    expect(screen.getByRole("alert").textContent).toContain("That's the share link");
    expect(confirm().disabled).toBe(true);
  });

  it("keeps the shipment when linking fails and says how to retry", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("Lalamove couldn't find that booking.", { status: 404 }))));
    const { onStatusUpdate, onTrackingChange } = openShipment({ mode: "enabled", message: null });
    fireEvent.change(screen.getByLabelText("Lalamove order ID (optional)"), { target: { value: "1000" } });
    fireEvent.click(confirm());
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(onStatusUpdate).toHaveBeenCalled();
    expect(onTrackingChange).not.toHaveBeenCalled();
    expect(String(toast.error.mock.calls[0][0])).toContain("Shipped, but the Lalamove booking wasn't linked");
  });
});
