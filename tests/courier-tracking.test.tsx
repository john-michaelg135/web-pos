// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CourierTrackingPanel } from "@/components/module-pos/CourierTrackingPanel";
import {
  CourierTrackingContext,
  type CourierCapability,
  courierStageLabel,
  fetchCourierCapability,
  normalizeBookingId,
  openableCourierLink,
  readCapability,
  validateShareLink,
} from "@/components/module-pos/courierTracking";
import type { CourierTracking, Order } from "@/components/module-pos/types";
import { isAllowedPosEndpoint } from "@/lib/portal/pos-endpoints";

// Issue #31: Lalamove courier progress beside an institutional shipment, behind LALAMOVE_INTEGRATION.

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const order = (overrides: Partial<Order> = {}): Order => ({
  id: "700",
  orderNumber: "ORD-20261201-0001",
  type: "institutional",
  customer: "Head Office",
  items: [],
  total: 800,
  status: "shipped",
  date: "12/1/2026",
  location: "Makati Branch",
  isPreOrder: false,
  paymentStatus: "paid",
  shipmentCourierReference: "https://share.lalamove.com/?abc",
  ...overrides,
});

const tracking = (overrides: Partial<CourierTracking> = {}): CourierTracking => ({
  provider: "Lalamove",
  bookingId: "107900701184",
  status: "PICKED_UP",
  statusAt: "2026-12-04T02:00:00Z",
  driverAssignedAt: null,
  needsReview: false,
  awaitingPosConfirmation: false,
  lastCheckedAt: "2026-12-04T02:00:00Z",
  trackingUnavailable: false,
  linkedAt: "2026-12-04T01:00:00Z",
  linkedByName: "Mara Manager",
  previousBookingIds: [],
  history: [],
  ...overrides,
});

const colors = { primary: "#a00", muted: "#666", border: "#ddd", text: "#111", cardBg: "#fff" };

function renderPanel(o: Order, capability: CourierCapability, onTrackingChange = vi.fn(), canEdit = true) {
  render(
    <CourierTrackingContext.Provider value={{ capability, onTrackingChange }}>
      <CourierTrackingPanel order={o} canEdit={canEdit} {...colors} />
    </CourierTrackingContext.Provider>,
  );
  return onTrackingChange;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("courier tracking helpers", () => {
  it("labels courier stages, with delivery awaiting POS confirmation on a shipped order", () => {
    expect(courierStageLabel("ON_GOING")).toBe("Driver assigned — heading to pickup");
    expect(courierStageLabel("PICKED_UP")).toBe("Picked up by courier");
    expect(courierStageLabel("COMPLETED", "shipped")).toBe("Delivered by courier — awaiting POS confirmation");
    expect(courierStageLabel("COMPLETED", "completed")).toBe("Delivered by courier");
    expect(courierStageLabel("CANCELED")).toBe("Booking canceled");
  });

  it("takes an order ID, not a tracking link", () => {
    expect(normalizeBookingId(" 1079-0070 1184 ")).toBe("107900701184");
    expect(normalizeBookingId("https://share.lalamove.com/?abc")).toBeNull();
  });

  it("treats anything but a clear answer as manual", async () => {
    expect(readCapability({ mode: "enabled" }).mode).toBe("enabled");
    expect(readCapability({ mode: "something" }).mode).toBe("manual");
    expect(readCapability(null).mode).toBe("manual");
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("offline"))));
    expect((await fetchCourierCapability()).mode).toBe("manual");
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("nope", { status: 502 }))));
    expect((await fetchCourierCapability()).mode).toBe("manual");
  });

  it("lets only the courier endpoints through the proxy", () => {
    expect(isAllowedPosEndpoint("GET", "order-management/courier-tracking/capability")).toBe(true);
    expect(isAllowedPosEndpoint("POST", "order-management/orders/700/courier-booking/preview")).toBe(true);
    expect(isAllowedPosEndpoint("POST", "order-management/orders/700/courier-booking/refresh")).toBe(true);
    expect(isAllowedPosEndpoint("PUT", "order-management/orders/700/courier-booking")).toBe(true);
    expect(isAllowedPosEndpoint("POST", "webhooks/lalamove")).toBe(false);
    expect(isAllowedPosEndpoint("GET", "order-management/orders/700/courier-booking/preview")).toBe(false);
  });
});

describe("self-booked share link (issue #106)", () => {
  it("accepts an https share link with its query as pasted", () => {
    expect(validateShareLink("https://share.lalamove.com/?PH123&lang=en_PH&sign=a%2Fb")).toBeNull();
    expect(validateShareLink("  https://share.lalamove.com/?x  ")).toBeNull();
  });

  it.each([
    ["", "Paste the share link"],
    ["share.lalamove.com/?abc", "starting with https://"],
    ["107900701184", "starting with https://"],
    ["ftp://share.lalamove.com/abc", "starting with https://"],
    ["http://share.lalamove.com/?abc", "http:// aren't accepted"],
    ["https://share.lalamove.com/?a b", "spaces or line breaks"],
    ["https://staff:secret@share.lalamove.com/?abc", "username or password"],
    ["https://localhost/abc", "full web address"],
    ["https://share.lalamove.com/?" + "a".repeat(480), "500 characters"],
  ])("refuses %j with a clear reason", (raw, reason) => {
    expect(validateShareLink(raw)).toContain(reason);
  });

  it("still opens older http links but never other schemes", () => {
    expect(openableCourierLink("http://track.example.com/1")).toBe("http://track.example.com/1");
    expect(openableCourierLink("javascript:alert(1)")).toBeNull();
    expect(openableCourierLink(null)).toBeNull();
  });
});

describe("CourierTrackingPanel", () => {
  it("shows nothing in manual mode before shipment: the order looks as before", () => {
    const { container } = render(
      <CourierTrackingContext.Provider value={{ capability: { mode: "manual", message: null } }}>
        <CourierTrackingPanel order={order({ status: "paid", shipmentCourierReference: undefined })} canEdit {...colors} />
      </CourierTrackingContext.Provider>,
    );
    expect(container.innerHTML).toBe("");
  });

  it.each(["shipped", "completed"] as const)("shows a self-booked %s order's share link with integration off, without inventing a status", (status) => {
    const link = "https://share.lalamove.com/?PH123&lang=en_PH&sign=a%2Fb";
    renderPanel(order({ status, shipmentCourierReference: link }), { mode: "manual", message: null });
    expect(screen.getByText("Courier · Lalamove")).toBeTruthy();
    expect(screen.getByText("Self-booked · no live status")).toBeTruthy();
    expect(screen.getByText(/Courier tracking is off in POS/)).toBeTruthy();
    const open = screen.getByRole("link", { name: "Open share link" });
    expect(open.getAttribute("href")).toBe(link);
    expect(open.getAttribute("target")).toBe("_blank");
    expect(open.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.queryByText(/Picked up|Delivered by courier|Driver assigned/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Link|Refresh/ })).toBeNull();
  });

  it("shows a legacy http link from before the https rule", () => {
    renderPanel(order({ shipmentCourierReference: "http://track.example.com/1" }), { mode: "manual", message: null });
    expect(screen.getByRole("link", { name: "Open share link" }).getAttribute("href")).toBe("http://track.example.com/1");
  });

  it("explains that live status needs the order ID when tracking is on and nothing is linked", () => {
    renderPanel(order(), { mode: "enabled", message: null });
    expect(screen.getByText(/Live status needs the booking's Lalamove order ID/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open share link" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Link Lalamove booking" })).toBeTruthy();
  });

  it("keeps the share link when the provider lookup fails", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("Lalamove couldn't find that booking.", { status: 404 }))));
    renderPanel(order(), { mode: "enabled", message: null });
    fireEvent.click(screen.getByRole("button", { name: "Link Lalamove booking" }));
    fireEvent.change(screen.getByLabelText("Lalamove order ID"), { target: { value: "1000" } });
    fireEvent.click(screen.getByRole("button", { name: "Check booking" }));
    expect((await screen.findByRole("alert")).textContent).toContain("couldn't find that booking");
    expect(screen.getByRole("link", { name: "Open share link" }).getAttribute("href")).toBe("https://share.lalamove.com/?abc");
  });

  it("never shows for other order types", () => {
    renderPanel(order({ type: "online", courierTracking: tracking() }), { mode: "enabled", message: null });
    expect(screen.queryByText(/Courier · Lalamove/)).toBeNull();
  });

  it("keeps showing the last known status read-only after tracking is switched off", () => {
    renderPanel(order({ courierTracking: tracking() }), { mode: "manual", message: null });
    expect(screen.getByText("Picked up by courier")).toBeTruthy();
    expect(screen.getByText(/Courier tracking is off/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open share link" }).getAttribute("href")).toBe("https://share.lalamove.com/?abc");
    expect(screen.queryByRole("button", { name: /Refresh|Link/ })).toBeNull();
  });

  it("says when tracking is on but not set up, and offers no link button", () => {
    renderPanel(order(), { mode: "unavailable", message: "Courier tracking is on but not set up yet." });
    expect(screen.getByText(/Courier tracking is on but not set up yet./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Link/ })).toBeNull();
  });

  it("flags courier delivery as awaiting POS confirmation", () => {
    renderPanel(order({ courierTracking: tracking({ status: "COMPLETED", awaitingPosConfirmation: true }) }), { mode: "enabled", message: null });
    expect(screen.getByText("Delivered by courier — awaiting POS confirmation")).toBeTruthy();
    expect((screen.getByText(/Use/)).textContent).toContain("Confirm Delivery");
  });

  it("flags a canceled booking for review without promising any refund", () => {
    renderPanel(order({ courierTracking: tracking({ status: "CANCELED", needsReview: true }) }), { mode: "enabled", message: null });
    expect(screen.getByText("Needs review")).toBeTruthy();
    expect(screen.getByText(/Nothing was refunded, restocked or cancelled/)).toBeTruthy();
  });

  it("says tracking is unavailable and keeps the last status", () => {
    renderPanel(order({ courierTracking: tracking({ trackingUnavailable: true }) }), { mode: "enabled", message: null });
    expect(screen.getByText("Picked up by courier")).toBeTruthy();
    expect(screen.getByText(/Tracking is unavailable right now/)).toBeTruthy();
  });

  it("checks a booking with Lalamove before linking it", async () => {
    const calls: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => {
      calls.push({ url, method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith("/preview")) {
        return Promise.resolve(json({
          bookingId: "107900701184", status: "ON_GOING", shareLink: null, driverAssigned: true,
          stops: [{ name: "Makati Branch", address: "Ayala" }, { name: "Head Office", address: "BGC" }],
          alreadyLinkedToThisOrder: false, replacesBookingId: null,
        }));
      }
      return Promise.resolve(json(tracking({ status: "ON_GOING" })));
    }));
    const onChange = renderPanel(order(), { mode: "enabled", message: null });

    fireEvent.click(screen.getByRole("button", { name: "Link Lalamove booking" }));
    expect((screen.getByRole("button", { name: "Link booking" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Lalamove order ID"), { target: { value: "1079 0070 1184" } });
    fireEvent.click(screen.getByRole("button", { name: "Check booking" }));

    expect(await screen.findByText(/Drop-off: Head Office — BGC/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Link booking" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("700", expect.objectContaining({ bookingId: "107900701184", status: "ON_GOING" })));
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST /api/pos/order-management/orders/700/courier-booking/preview",
      "PUT /api/pos/order-management/orders/700/courier-booking",
    ]);
    expect(calls[1].body).toEqual({ bookingId: "107900701184" });
  });

  it("shows the API's refusal when a booking is already on another order", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("Lalamove booking 1000 is already linked to Order ORD-2.", { status: 409 }))));
    renderPanel(order(), { mode: "enabled", message: null });
    fireEvent.click(screen.getByRole("button", { name: "Link Lalamove booking" }));
    fireEvent.change(screen.getByLabelText("Lalamove order ID"), { target: { value: "1000" } });
    fireEvent.click(screen.getByRole("button", { name: "Check booking" }));
    expect((await screen.findByRole("alert")).textContent).toContain("already linked to Order ORD-2");
  });

  it("refuses a pasted tracking link without calling the API", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    renderPanel(order(), { mode: "enabled", message: null });
    fireEvent.click(screen.getByRole("button", { name: "Link Lalamove booking" }));
    fireEvent.change(screen.getByLabelText("Lalamove order ID"), { target: { value: "https://share.lalamove.com/?x" } });
    fireEvent.click(screen.getByRole("button", { name: "Check booking" }));
    expect((screen.getByRole("alert")).textContent).toContain("That's the share link. It's already saved with this shipment");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("only lets editors on shipped orders refresh or relink", () => {
    renderPanel(order({ status: "completed", courierTracking: tracking() }), { mode: "enabled", message: null });
    expect(screen.queryByRole("button", { name: /Refresh|Link/ })).toBeNull();
    cleanup();
    renderPanel(order({ courierTracking: tracking() }), { mode: "enabled", message: null }, vi.fn(), false);
    expect(screen.queryByRole("button", { name: /Refresh|Link/ })).toBeNull();
  });
});

describe("CourierTrackingPanel auto-update", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const setVisibility = (state: DocumentVisibilityState) =>
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });

  it("picks up a new status every 15 seconds without Refresh, reading POS only", async () => {
    vi.useFakeTimers();
    setVisibility("visible");
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => {
      urls.push(`${init.method} ${url}`);
      return Promise.resolve(json(tracking({ status: "COMPLETED", awaitingPosConfirmation: true, statusAt: "2026-12-04T03:00:00Z" })));
    }));
    const onChange = renderPanel(order({ courierTracking: tracking() }), { mode: "enabled", message: null });
    expect(screen.getByText("Updates automatically while this order is open.")).toBeTruthy();

    await vi.advanceTimersByTimeAsync(14_000);
    expect(urls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(urls).toEqual(["GET /api/pos/order-management/orders/700/courier-booking"]);
    expect(onChange).toHaveBeenCalledWith("700", expect.objectContaining({ status: "COMPLETED" }));
    expect(screen.getByRole("button", { name: "Refresh status" })).toBeTruthy();
  });

  it("doesn't re-render the order when nothing changed", async () => {
    vi.useFakeTimers();
    setVisibility("visible");
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(json(tracking()))));
    const onChange = renderPanel(order({ courierTracking: tracking() }), { mode: "enabled", message: null });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("waits while the tab is hidden", async () => {
    vi.useFakeTimers();
    setVisibility("hidden");
    const fetchSpy = vi.fn(() => Promise.resolve(json(tracking())));
    vi.stubGlobal("fetch", fetchSpy);
    renderPanel(order({ courierTracking: tracking() }), { mode: "enabled", message: null });
    await vi.advanceTimersByTimeAsync(45_000);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["tracking is off", order({ courierTracking: tracking() }), "manual"],
    ["the booking is delivered", order({ courierTracking: tracking({ status: "COMPLETED" }) }), "enabled"],
    ["the booking was canceled", order({ courierTracking: tracking({ status: "CANCELED", needsReview: true }) }), "enabled"],
    ["the order is completed", order({ status: "completed", courierTracking: tracking() }), "enabled"],
    ["no booking is linked", order(), "enabled"],
  ] as const)("doesn't poll when %s", async (_label, o, mode) => {
    vi.useFakeTimers();
    setVisibility("visible");
    const fetchSpy = vi.fn(() => Promise.resolve(json(tracking())));
    vi.stubGlobal("fetch", fetchSpy);
    renderPanel(o, { mode, message: null });
    await vi.advanceTimersByTimeAsync(45_000);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows the status read through the proxy", () => {
    expect(isAllowedPosEndpoint("GET", "order-management/orders/700/courier-booking")).toBe(true);
  });
});
