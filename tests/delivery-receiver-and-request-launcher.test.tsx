// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/components/module-pos/api", () => ({
  apiClient: {
    instance: api,
    // Receive Stock also loads the catalog and branches on mount.
    apiPos: { productCatalogProductsList: async () => ({ data: [] }), locationsList: async () => ({ data: [] }) },
  },
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { TransferReceiveDialog, receiverLabel, type DeliveryReceivers, type PendingTransfer } from "@/components/module-pos/TransferReceiveDialog";
import { TransferReceiptDialog, formatReceiptTime, lineShortfall, type TransferReceipt } from "@/components/module-pos/TransferReceiptDialog";
import { StockMovementTable } from "@/components/module-pos/StockMovementTable";
import { RequestStockLauncher, variantOptionLabel } from "@/components/module-pos/RequestStockLauncher";
import StockAdjustmentFormDialog from "@/components/module-pos/StockAdjustmentFormDialog";
import { StockRequestsPanel } from "@/components/module-pos/StockRequestsPanel";
import { StockLossTable } from "@/components/module-pos/StockLossTable";
import { StockManagementSkeleton } from "@/components/shared/PageSkeleton";
import { StockReceivingForm } from "@/components/module-pos/StockReceivingForm";
import { useState } from "react";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// ── Received by (issue #62 §1) ──

const delivery = (transferId: string, branch: number, branchName: string): PendingTransfer => ({
  transferId,
  sourceLocationName: "Commissary",
  destinationLocationId: branch,
  destinationLocationName: branchName,
  transferDate: "2026-12-06T08:00:00Z",
  status: "Pending Receiving",
  lines: [{ lineId: 1, sku: "UBE-250", productName: "Ube Halaya", expectedQuantity: 10, variationId: 11, variationName: "UBE-250|Pouch|250g", posProductName: "Ube Halaya" }],
});

const rosters: Record<string, DeliveryReceivers> = {
  trans_a: {
    transferId: "trans_a", locationId: 8, locationName: "Branch A", defaultUserId: "portal-ana",
    employees: [
      { userId: "portal-ana", name: "Ana Lim", username: "ana", role: "Manager" },
      { userId: "portal-ben", name: "Ben Cruz", username: "ben.cruz", role: "Cashier" },
      { userId: "portal-ben2", name: "Ben Cruz", username: "ben.cruz2", role: "Cashier" },
    ],
  },
  trans_b: {
    transferId: "trans_b", locationId: 9, locationName: "Branch B", defaultUserId: null,
    employees: [{ userId: "portal-jo", name: "Jo Santos", username: "jo", role: "Manager" }],
  },
};

function serveRosters() {
  api.get.mockImplementation((url: string) => {
    const id = /transfers\/([^/]+)\/receivers/.exec(url)?.[1];
    return id && rosters[id] ? Promise.resolve({ data: rosters[id] }) : Promise.reject(new Error("unexpected " + url));
  });
}

const receivedBy = () => screen.getByLabelText(/Received by/) as HTMLButtonElement;
/** The themed dropdown's options, read from its open menu. */
function menuOptions(trigger: HTMLElement) {
  fireEvent.click(trigger);
  const names = Array.from(document.querySelectorAll("[data-custom-select-menu] button")).map((b) => b.textContent ?? "");
  fireEvent.click(trigger);
  return names;
}
/** Opens the Received by dropdown and picks the option whose text matches. */
function chooseReceiver(name: RegExp) {
  fireEvent.click(receivedBy());
  fireEvent.pointerDown(Array.from(document.querySelectorAll("[data-custom-select-menu] button")).find((b) => name.test(b.textContent ?? ""))!);
}

describe("Received by", () => {
  beforeEach(serveRosters);

  it("labels duplicate names with the username", () => {
    expect(receiverLabel({ name: "Ben Cruz", username: "ben.cruz2" })).toBe("Ben Cruz (ben.cruz2)");
  });

  it("defaults to the signed-in manager and loads each delivery's own branch roster", async () => {
    const { rerender } = render(<TransferReceiveDialog transfer={delivery("trans_a", 8, "Branch A")} onClose={() => {}} onReceived={() => {}} />);
    await waitFor(() => expect(receivedBy().textContent).toBe("Ana Lim (ana) · Manager"));
    expect(menuOptions(receivedBy())).toContain("Ben Cruz (ben.cruz2) · Cashier");
    chooseReceiver(/ben\.cruz\)/);
    expect(receivedBy().textContent).toBe("Ben Cruz (ben.cruz) · Cashier");

    // Another branch's delivery: its own roster, nothing carried over, no default for an outsider.
    rerender(<TransferReceiveDialog transfer={delivery("trans_b", 9, "Branch B")} onClose={() => {}} onReceived={() => {}} />);
    await waitFor(() => expect(receivedBy().disabled).toBe(false));
    expect(receivedBy().textContent).toBe("Choose who took the delivery");
    expect(menuOptions(receivedBy())).toEqual(["Jo Santos (jo) · Manager"]);
    expect(screen.getByText(/choose the employee who took the delivery/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled).toBe(true);
    expect(api.get).toHaveBeenCalledWith("/api-pos/transfers/trans_b/receivers");
  });

  it("sends the chosen receiver with the counts", async () => {
    api.post.mockResolvedValue({ data: { message: "Received 10 units into stock." } });
    render(<TransferReceiveDialog transfer={delivery("trans_a", 8, "Branch A")} onClose={() => {}} onReceived={() => {}} />);
    await waitFor(() => expect(receivedBy().textContent).toBe("Ana Lim (ana) · Manager"));
    chooseReceiver(/ben\.cruz2/);
    expect(screen.getByRole("dialog")).toBeTruthy(); // picking from the menu isn't a click outside
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("Ben Cruz (ben.cruz2)")).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Confirm receipt" })));

    expect(api.post).toHaveBeenCalledWith("/api-pos/transfers/trans_a/receive", expect.objectContaining({
      receivedByUserId: "portal-ben2",
      lines: [expect.objectContaining({ lineId: 1, receivedQuantity: 10 })],
    }));
  });

  it("keeps the counts and reloads the roster when the receiver is no longer eligible", async () => {
    api.post.mockRejectedValue({ response: { data: { code: "receiver_ineligible", message: "Choose someone from the updated list." } } });
    render(<TransferReceiveDialog transfer={delivery("trans_a", 8, "Branch A")} onClose={() => {}} onReceived={() => {}} />);
    await waitFor(() => expect(receivedBy().textContent).toBe("Ana Lim (ana) · Manager"));
    fireEvent.change(screen.getByDisplayValue("10"), { target: { value: "8" } });
    fireEvent.change(screen.getByPlaceholderText(/Reason/), { target: { value: "2 missing" } });
    chooseReceiver(/ben\.cruz\)/);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Confirm receipt" })));

    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect((screen.getByDisplayValue("8") as HTMLInputElement).value).toBe("8");
    expect(screen.getByDisplayValue("2 missing")).toBeTruthy();
    await waitFor(() => expect(receivedBy().textContent).toBe("Ana Lim (ana) · Manager")); // the default again, not Ben
  });

  it("explains a roster that didn't load and retries it", async () => {
    api.get.mockRejectedValueOnce({ response: { data: { message: "The employee list couldn't be loaded." } } });
    render(<TransferReceiveDialog transfer={delivery("trans_a", 8, "Branch A")} onClose={() => {}} onReceived={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Your counts are kept/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(receivedBy().textContent).toBe("Ana Lim (ana) · Manager"));
  });
});

// ── Receipt in Stock History (issue #62 §2) ──

const receipt = (over: Partial<TransferReceipt> = {}): TransferReceipt => ({
  transferId: "trans_a", locationId: 8, locationName: "Branch A", sourceLocationName: "Commissary", stockRequestId: "SR-000123",
  receivedByUserId: "portal-ben", receivedByName: "Ben Cruz", loggedByName: "Ana Lim", receivedAt: "2026-12-07T06:15:00Z",
  notes: "Driver arrived late.", reconciliationState: "Discrepancy",
  lines: [
    { lineId: 1, sku: "UBE-250", productName: "Ube Halaya", variationId: 11, variationName: "UBE-250|Pouch|250g", expectedQuantity: 10, receivedQuantity: 8, damagedQuantity: 0, discrepancyReason: "2 missing from the box" },
    { lineId: 2, sku: "UBE-1K", productName: "Ube Halaya", variationId: 13, variationName: "Tub 1kg", expectedQuantity: 3, receivedQuantity: 0, damagedQuantity: 0, discrepancyReason: "Not loaded on the truck" },
  ],
  ...over,
});

describe("IMS receipt", () => {
  it("shows the local time with its zone, and UTC without a Z is still read as UTC", () => {
    expect(formatReceiptTime("2026-12-07T06:15:00Z", "Asia/Manila")).toMatch(/Dec 7, 2026.*2:15\s?PM.*GMT\+8/);
    expect(formatReceiptTime("2026-12-07T06:15:00", "Asia/Manila")).toMatch(/2:15\s?PM/);
    expect(formatReceiptTime(null)).toBe("Not recorded");
  });

  it("explains a line that added nothing", () => {
    expect(lineShortfall(receipt().lines[1])).toBe("Not loaded on the truck");
    expect(lineShortfall({ ...receipt().lines[1], discrepancyReason: null })).toMatch(/No units added/);
    expect(lineShortfall({ ...receipt().lines[0], receivedQuantity: 10 })).toBeNull();
  });

  it("shows who received, who logged, when, and every line", async () => {
    api.get.mockResolvedValue({ data: receipt() });
    render(<TransferReceiptDialog transferId="trans_a" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("Ben Cruz")).toBeTruthy());
    expect(api.get).toHaveBeenCalledWith("/api-pos/transfers/trans_a/receipt");
    expect(screen.getByText("Ana Lim")).toBeTruthy();
    expect(screen.getByText("Received at (local time)")).toBeTruthy();
    expect(screen.getByText("SR-000123")).toBeTruthy();
    expect(screen.getByText("Not loaded on the truck")).toBeTruthy();
    expect(screen.getByText("Pouch · 250g · SKU UBE-250")).toBeTruthy();
  });

  it("never guesses the receiver of an older receipt", async () => {
    api.get.mockResolvedValue({ data: receipt({ receivedByUserId: null, receivedByName: null, loggedByName: null }) });
    render(<TransferReceiptDialog transferId="trans_a" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("Receiver not recorded")).toBeTruthy());
    expect(screen.queryByText("Ana Lim")).toBeNull();
  });

  it("says when another branch's receipt can't be opened", async () => {
    api.get.mockRejectedValue({ response: { status: 404 } });
    render(<TransferReceiptDialog transferId="trans_b" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/isn't available for your branches/));
  });

  it("opens from the View button in the history log", () => {
    const onOpenReceipt = vi.fn();
    render(<StockMovementTable onOpenReceipt={onOpenReceipt} movements={[
      { id: "M-1", variationId: "11", productName: "Ube Halaya", variationName: "Pouch", quantity: 8, type: "arrival", date: "2026-12-07T06:15:00Z", reference: "trans_a", transferId: "trans_a" },
      { id: "M-2", variationId: "11", productName: "Ube Halaya", variationName: "Pouch", quantity: 2, type: "arrival", date: "2026-12-06T06:15:00Z", reference: "-" },
    ]} />);
    const buttons = screen.getAllByRole("button", { name: "View the receipt for transfer trans_a" });
    fireEvent.click(buttons[0]);
    expect(onOpenReceipt).toHaveBeenCalledWith("trans_a");
    expect(buttons).toHaveLength(2); // phone and desktop layouts
    // The manual row has no receipt: its View is disabled.
    for (const b of screen.getAllByRole("button", { name: "No receipt for this movement" })) expect((b as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("columnheader", { name: "Type" })).toBeNull();
  });
});

// ── Request stock launcher (issue #62 §3) ──

const branches = [
  { locationId: 8, locationName: "Branch A" },
  { locationId: 9, locationName: "Branch B" },
];

const stockAt: Record<string, unknown[]> = {
  "8": [
    { variationId: 11, productName: "Ube Halaya", variationName: "UBE-250|Pouch|250g", sku: "UBE-250" },
    { variationId: 12, productName: "Ube Halaya", variationName: "UBE-250B|Pouch|250g", sku: "UBE-250B" },
  ],
  "9": [{ variationId: 21, productName: "Polvoron", variationName: "Classic|Box of 12", sku: null }],
};

function serveStock() {
  api.get.mockImplementation((url: string, config?: { params?: { locationId?: string } }) =>
    url === "/api-pos/inventory/stock" ? Promise.resolve({ data: stockAt[String(config?.params?.locationId)] ?? [] }) : Promise.reject(new Error(url)));
}

const launcher = () => screen.getByRole("button", { name: "Request stock" });
const variantSelect = () => screen.getByLabelText(/Product variant/) as HTMLButtonElement;
/** Opens the themed variant dropdown and picks the option whose text matches. */
const branchSelect = () => screen.getByLabelText(/^Branch/) as HTMLButtonElement;
/** Opens the themed branch dropdown and picks the named branch. */
function chooseBranch(name: string) {
  fireEvent.click(branchSelect());
  fireEvent.pointerDown(screen.getByRole("button", { name }));
}
function chooseVariant(name: RegExp) {
  fireEvent.click(variantSelect());
  fireEvent.pointerDown(screen.getByRole("button", { name }));
}
/** The variant options listed in the open menu. */
function variantOptions() {
  fireEvent.click(variantSelect());
  const names = Array.from(document.querySelectorAll("[data-custom-select-menu] button")).map((b) => b.textContent);
  fireEvent.click(variantSelect());
  return names;
}

describe("Request stock launcher", () => {
  beforeEach(serveStock);

  it("tells similar variants apart by name and SKU", () => {
    expect(variantOptionLabel({ variationId: 11, productName: "Ube Halaya", variationName: "UBE-250|Pouch|250g", sku: "UBE-250" }))
      .toBe("Ube Halaya — Pouch · 250g · SKU UBE-250");
    expect(variantOptionLabel({ variationId: 21, productName: "Polvoron", variationName: "Classic|Box of 12" }))
      .toBe("Polvoron — Box of 12 · SKU Classic");
    expect(variantOptionLabel({ variationId: 30, productName: "Ensaymada", variationName: "Large" })).toBe("Ensaymada — Large");
  });

  it("from All Locations requires a branch, then a variant, and clears the variant when the branch changes", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    render(<RequestStockLauncher branches={branches} fixedLocationId={null} onSubmit={onSubmit} />);
    expect(launcher().getAttribute("title")).toBe("Request stock");
    fireEvent.click(launcher());

    expect(branchSelect().textContent).toBe("Choose a branch"); // never the first branch by default
    expect(variantSelect().disabled).toBe(true);
    expect(api.get).not.toHaveBeenCalled();

    chooseBranch("Branch A");
    await waitFor(() => expect(variantSelect().disabled).toBe(false));
    expect(variantSelect().textContent).toBe("Choose an item");
    chooseVariant(/SKU UBE-250B/);
    expect(variantSelect().textContent).toBe("Ube Halaya — Pouch · 250g · SKU UBE-250B");
    expect(screen.getByRole("dialog")).toBeTruthy(); // picking from the menu isn't a click outside

    chooseBranch("Branch B");
    await waitFor(() => expect(variantSelect().disabled).toBe(false));
    expect(variantOptions()).toEqual(["Polvoron — Box of 12 · SKU Classic"]);
    expect(variantSelect().textContent).toBe("Choose an item");

    chooseBranch("Branch A");
    await waitFor(() => expect(variantSelect().disabled).toBe(false));
    chooseVariant(/SKU UBE-250B/);
    fireEvent.change(screen.getByLabelText(/Quantity to request/), { target: { value: "2" } });
    const send = screen.getByRole("button", { name: "Send request" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true); // notes are required, as on View Stock
    fireEvent.change(screen.getByLabelText(/Notes for IMS/), { target: { value: "Weekend bazaar." } });
    await act(async () => fireEvent.click(send));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ variationId: 12, locationId: 8, quantity: "2", notes: "Weekend bazaar." }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("stays pinned to the screen: rendered in <body>, outside the animated page wrapper", () => {
    const { container } = render(
      <div className="animate-page-in" style={{ transform: "translateX(0)" }}>
        <RequestStockLauncher branches={[]} fixedLocationId={null} onSubmit={vi.fn()} />
      </div>,
    );
    expect(launcher().parentElement).toBe(document.body); // shown even before the branches load
    expect(container.contains(launcher())).toBe(false);
    expect(launcher().className.split(" ")).toEqual(expect.arrayContaining(["fixed", "right-6", "md:bottom-6"]));
  });

  it("uses the page's branch when it is already chosen", async () => {
    render(<RequestStockLauncher branches={branches} fixedLocationId={9} onSubmit={vi.fn()} />);
    fireEvent.click(launcher());
    expect(screen.getByText("Branch B")).toBeTruthy();
    await waitFor(() => expect(variantSelect().disabled).toBe(false));
    expect(variantOptions()).toEqual(["Polvoron — Box of 12 · SKU Classic"]);
    expect(variantSelect().textContent).toBe("Choose an item"); // never the first variant either
  });

  it("cancelling sends nothing and returns focus to the launcher", async () => {
    const onSubmit = vi.fn();
    render(<RequestStockLauncher branches={branches} fixedLocationId={8} onSubmit={onSubmit} />);
    launcher().focus();
    fireEvent.click(launcher());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onSubmit).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(launcher()));
  });

  it("keeps the form open when the request fails", async () => {
    const onSubmit = vi.fn().mockResolvedValue(false);
    render(<RequestStockLauncher branches={branches} fixedLocationId={8} onSubmit={onSubmit} />);
    fireEvent.click(launcher());
    await waitFor(() => expect(variantSelect().disabled).toBe(false));
    // Keyboard, like a native select: the arrows step through the variants.
    fireEvent.keyDown(variantSelect(), { key: "ArrowDown" });
    expect(variantSelect().textContent).toMatch(/SKU UBE-250$/);
    fireEvent.change(screen.getByLabelText(/Quantity to request/), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(/Notes for IMS/), { target: { value: "Restock." } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send request" })));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(variantSelect().textContent).toMatch(/SKU UBE-250$/);
  });
});

describe("View Stock → Request stock", () => {
  function ItemForm({ onSubmit }: { onSubmit: () => Promise<boolean> }) {
    const [quantity, setQuantity] = useState("");
    const [reason, setReason] = useState("");
    return (
      <StockAdjustmentFormDialog
        isOpen onClose={() => {}} onSubmit={onSubmit}
        stock={{ variationId: "11", productName: "Ube Halaya", variationName: "UBE-250|Pouch|250g", location: "Branch A", locationId: 8, quantity: 5, lowStockThreshold: 2 }}
        quantity={quantity} setQuantity={setQuantity} reason={reason} setReason={setReason}
        primary="" muted="" border="" text="" cardBg="" inputBg=""
      />
    );
  }

  it("keeps its item preselected and uses the same fields and validation", async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    render(<ItemForm onSubmit={onSubmit} />);
    expect(screen.queryByLabelText(/Product variant/)).toBeNull();
    const send = screen.getByRole("button", { name: "Send request" }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText(/Quantity to request/), { target: { value: "20000" } });
    expect(screen.getByText(/whole number from 1 to 10000/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Quantity to request/), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(/Notes for IMS/), { target: { value: "<b>" } });
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Notes for IMS/), { target: { value: "Weekend bazaar." } });
    await act(async () => fireEvent.click(send));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

// ── Loading states that look like the live tabs ──

describe("Stock Management skeletons", () => {
  it("shows the tab being opened, with no tab highlighted, in its own layout", () => {
    const { container, rerender } = render(<StockManagementSkeleton tab="receive" />);
    expect(container.querySelector('[data-state="active"]')).toBeNull();
    expect(screen.getByText("Pending Deliveries")).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Reference", "Items", "Units", "Destination", "Status", "Action"]);

    rerender(<StockManagementSkeleton tab="requests" showBranch />);
    expect(screen.getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Request", "Item", "Branch", "Qty", "Status", "Requested", "Action"]);

    rerender(<StockManagementSkeleton tab="history" />);
    expect(screen.getByRole("heading", { name: "Stock History Log" })).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Date", "Product", "Qty", "Reference", "Notes", "Actions"]);

    rerender(<StockManagementSkeleton tab="losses" />);
    expect(screen.getAllByText("Sales value lost")).toHaveLength(1);
    expect(screen.getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Recorded", "Item", "Reason", "Units", "Value lost", "Recorded by", "Actions"]);

    rerender(<StockManagementSkeleton />);
    expect(container.querySelector('[data-state="active"]')).toBeNull();
  });

  it("history shows placeholder rows, not an empty log, while it loads", () => {
    const { rerender } = render(<StockMovementTable movements={[]} isLoading />);
    expect(screen.queryByText("No movements recorded yet.")).toBeNull();
    expect(document.querySelectorAll("tbody tr[aria-hidden]").length).toBeGreaterThan(0);
    rerender(<StockMovementTable movements={[]} />);
    expect(screen.getAllByText("No movements recorded yet.").length).toBeGreaterThan(0);
  });

  it("request filters show placeholder counts, not zeros, while loading", () => {
    render(<StockRequestsPanel requests={[]} isLoading onRefresh={() => {}} onSelect={() => {}} showBranch={false} />);
    const open = screen.getByRole("tab", { name: /Open/ });
    expect(open.textContent).toBe("Open");
    expect(screen.getByRole("status").textContent).toMatch(/Loading stock requests/);
  });

  it("loss rows keep the live columns while loading", () => {
    render(<StockLossTable losses={[]} isLoading onRefresh={() => {}} showBranch />);
    const row = document.querySelector("tbody tr")!;
    expect(row.querySelectorAll("td")).toHaveLength(8);
    expect(screen.queryByText(/No stock losses recorded/)).toBeNull();
  });
});

describe("skeleton columns line up with the live tables", () => {
  const widths = (root: ParentNode) => Array.from(root.querySelectorAll("table col")).map((c) => (c as HTMLElement).style.width);
  const fixed = (root: ParentNode) => root.querySelector("table")!.className.includes("table-fixed");

  it("uses the same fixed column widths while loading and once loaded", async () => {
    const loss = { lossId: 1, recordedAt: "2026-12-07T06:15:00Z", productName: "Ube Halaya", variationName: "UBE-250|Pouch|250g", locationName: "Branch A", lossReason: "Expired", quantity: 2, lossValue: 300, unitPrice: 150, recordedByName: "Ana Lim" } as never;
    const pairs: [ParentNode, ParentNode][] = [
      [render(<StockManagementSkeleton tab="losses" showBranch />).container, render(<StockLossTable losses={[loss]} isLoading={false} onRefresh={() => {}} showBranch />).container],
      [render(<StockManagementSkeleton tab="requests" />).container, render(<StockRequestsPanel requests={[]} isLoading onRefresh={() => {}} onSelect={() => {}} showBranch={false} />).container],
      [render(<StockManagementSkeleton tab="history" />).container, render(<StockMovementTable movements={[]} />).container],
    ];
    for (const [skeleton, live] of pairs) {
      expect(widths(skeleton).length).toBeGreaterThan(0);
      expect(widths(live)).toEqual(widths(skeleton));
      expect(fixed(skeleton) && fixed(live)).toBe(true);
    }

    api.get.mockResolvedValue({ data: [] });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ scope: "all", locations: [] }));
    const receive = render(<StockReceivingForm onSuccess={() => {}} onReceived={() => {}} />).container;
    await waitFor(() => expect(api.get).toHaveBeenCalledWith("/api-pos/transfers/pending"));
    expect(widths(receive)).toEqual(widths(render(<StockManagementSkeleton tab="receive" />).container));
    expect(fixed(receive)).toBe(true);
  });
});
