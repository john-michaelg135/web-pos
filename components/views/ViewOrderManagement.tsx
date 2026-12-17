"use client";

import { useState, useMemo, useEffect, useLayoutEffect, useCallback, useRef } from "react";
import { Search } from "lucide-react";
import { DeliveryConfirmationInput, MAX_REQUEST_ATTEMPTS, Order, OrderStatus, REFUND_METHOD_HINT, STATUS_LABELS, SubmitOutcome, latestRefundWasRejected, pendingRefundLines, refundMethodOf } from "@/components/module-pos/types";
import OrderCard from "@/components/module-pos/OrderCard";
import RefundFormDialog from "@/components/module-pos/RefundFormDialog";
import type { ProofPayload } from "@/components/module-pos/ProofPhotoPicker";
import VoidFormDialog from "@/components/module-pos/VoidFormDialog";
import RejectRefundDialog from "@/components/module-pos/RejectRefundDialog";
import RejectVoidDialog from "@/components/module-pos/RejectVoidDialog";
import ApproveRefundDialog from "@/components/module-pos/ApproveRefundDialog";
import ApproveVoidDialog from "@/components/module-pos/ApproveVoidDialog";
import ManagerPinDialog from "@/components/module-pos/ManagerPinDialog";
import { CustomSelect } from "@/components/module-pos/CustomSelect";
import { OrderManagementResponseDto, OrderTabCountsDto, RefundItemDto } from "@/components/module-pos/api/api";
import { toast, type ToastDetail } from "@/lib/toast";
import { parseVariationName } from "@/components/module-pos/utils";
import { apiClient } from "@/components/module-pos/api";
import { useMediaQuery } from "@/components/module-pos/useMediaQuery";
import { useAuth } from "@/context/AuthContext";
import { POS_MODULES } from "@/lib/permissions";
import { useMyLocations } from "@/lib/useMyLocations";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { nextPageSize, orderTablePageSize, type PageSizeSource } from "@/lib/orderTablePageSize";
import { cn } from "@/lib/utils";
import type { CompletePaymentEvidence, CompletePaymentOutcome } from "@/components/module-pos/ViewOrderModal";
import { paymentAttemptOutcome, posRequestError, type PaymentAttemptStatus, type PosRequestError } from "@/components/module-pos/posRequestError";
import { CourierTrackingContext, MANUAL_CAPABILITY, fetchCourierCapability, readCourierTracking, type CourierCapability } from "@/components/module-pos/courierTracking";
import type { CourierTracking } from "@/components/module-pos/types";

/** api-pos GcashPaymentEvidenceDto (issue #28). */
type GcashPaymentDto = {
  id: number;
  label?: string;
  amount?: number;
  reference?: string;
  confirmedAt?: string;
  confirmedByName?: string | null;
  receiptPending?: boolean;
};
import { useRouter, useSearchParams } from "next/navigation";

import { Bone, orderListColumns, OrderListSkeleton, OrderManagementSkeleton } from "@/components/shared/PageSkeleton";
import { FreshnessNote } from "@/components/shared/FreshnessNote";
import { REVISIT_POLICIES, clearRevisits, invalidateRevisits, noteWrite, recallRevisit, rememberRevisit, revisitGeneration } from "@/lib/revisit-cache";
import { useRevalidation, useRevisitScope } from "@/lib/useRevisitRead";

// Legacy color props for child components that haven't been rewritten yet
const LEGACY_COLORS = {
  primary: "#5b2a86",
  muted: "#71717a",
  border: "#e4e4e7",
  text: "#18181b",
  cardBg: "#ffffff",
  inputBg: "#fafafa",
};

type OrderTab = "active" | "paid" | "completed" | "refunds" | "voids" | "cancelled";
type RefundSubTab = "requested" | "refunded" | "rejected";
type VoidSubTab = "requested" | "voided" | "rejected";

// api-pos issue #80: the server filters, counts and pages; it accepts at most this many rows a page.
const MAX_PAGE_SIZE = 100;
// Pages read before (and the read-ahead neighbours) are shown again without asking for up to this long, unless an
// action reloads first. api-pos#94: the same 15 s display age as a revisit.
const PAGE_FRESH_MS = REVISIT_POLICIES.orders.maxAgeMs;
const MAX_CACHED_PAGES = 40;
const NO_COUNTS: OrderTabCountsDto = {
  active: 0, processing: 0, shipped: 0, paid: 0, completed: 0,
  refunds: 0, refundRequested: 0, refunded: 0, refundRejected: 0,
  voids: 0, voidRequested: 0, voided: 0, voidRejected: 0, cancelled: 0,
};

/** One page as the server answered it, and the request it answers. */
/** `at`: when the server answered it. */
type LoadedPage = { key: string; filterKey: string; items: Order[]; page: number; pageSize: number; total: number; counts: OrderTabCountsDto; at: number };

// api-pos#94: rows that fit the screen, as last measured, so a revisit can ask for (and show) the same page at once.
let lastPageSize: number | null = null;
/** The revisit key for one page: everything the page depends on apart from the reader (the cache adds that). */
const revisitKey = (filterKey: string, page: number, size: number) => JSON.stringify([filterKey, page, size]);

const isWebOrder = (o: Order) =>
  o.type.toLowerCase() === "online" || o.source?.toLowerCase() === "e-commerce" || o.source?.toLowerCase() === "ecommerce";

function OrderStatusFilter<T extends string>({ value, onChange, options }: {
  value: T | "all";
  onChange: (value: T | "all") => void;
  options: { value: T; label: string; count: number }[];
}) {
  return (
    <CustomSelect
      value={value}
      onChange={(selected) => onChange(options.find((option) => option.value === selected)?.value ?? "all")}
      compact
      options={[
        { value: "all", label: "All Statuses" },
        ...options.map(({ value, label, count }) => ({ value, label: `${label} (${count})` })),
      ]}
    />
  );
}

const voidWasRejected = (o: Order) =>
  !!(o.remarks?.toLowerCase().startsWith("void rejected") || o.statusHistory?.some((h) => h.oldStatus === "Void Requested" && h.newStatus === "Completed"));

/** The tab (and sub-tab) that lists an order, so a notification link can open it there. */
function tabForOrder(o: Order): { tab: OrderTab; refund?: RefundSubTab; void?: VoidSubTab } {
  if (o.status === "refund_requested") return { tab: "refunds", refund: "requested" };
  if (o.status === "void_requested") return { tab: "voids", void: "requested" };
  if (o.status === "voided") return { tab: "voids", void: "voided" };
  if (o.status === "refunded" || (o.refundedAmount ?? 0) > 0) return { tab: "refunds", refund: "refunded" };
  if (o.status === "completed" && latestRefundWasRejected(o)) return { tab: "refunds", refund: "rejected" };
  if (o.status === "completed" && voidWasRejected(o)) return { tab: "voids", void: "rejected" };
  if (o.status === "paid") return { tab: "paid" };
  if (o.status === "completed" || o.status === "delivered") return { tab: "completed" };
  if (o.status === "cancelled" || o.status === "rejected") return { tab: "cancelled" };
  return { tab: "active" };
}

const peso = (n: number) => `₱${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const orderLabel = (order: Order) => order.orderNumber || `#${order.id}`;
/** A pop-up product line: name, packaging and size (the SKU is left out). */
const productOf = (item: Order["items"][number]): NonNullable<ToastDetail["item"]> => {
  const { packaging, size } = parseVariationName(item.variation);
  // A variation without "SKU|Packaging|Size" parts (e.g. "Standard") is shown as is.
  return { name: item.name, packaging: packaging || (item.variation.includes("|") ? "" : item.variation), size };
};
/** One pop-up row per item, e.g. "Ube Halaya Smooth  Pouch  250g  +1 restocked". */
const itemRows = (items: Order["items"], value: (item: Order["items"][number]) => string, tone: ToastDetail["tone"]): ToastDetail[] =>
  items.map((item) => ({ item: productOf(item), value: value(item), tone }));

export default function ViewOrderManagement() {
  const { user: authUser, isLoading: authLoading, can, canRead } = useAuth();
  const { scope, locations: myLocations, isLoading: locationsLoading } = useMyLocations();

  // Granular RBAC (br-auth "Order Management" module).
  //   read    → may open the Order Management page at all
  //   approve → manager capability (approve/reject refunds, see all channels)
  // A user with read but NOT approve behaves like the old "cashier": limited to
  // POS orders from their branch (plus refund-state items to action).
  const canViewOrders = canRead(POS_MODULES.ORDER_MANAGEMENT);
  const canManageRefunds = can(POS_MODULES.ORDER_MANAGEMENT, "approve");
  const isCashierLevel = canViewOrders && !canManageRefunds;
  const router = useRouter();
  const searchParams = useSearchParams();
  // A notification opened this page for one order (?orderId=…): show just that order until cleared.
  const linkedOrderId = searchParams?.get("orderId") ?? null;
  // "Delivered by courier" links add &action=confirm-delivery: open the order with Confirm Delivery showing.
  const linkedAction = searchParams?.get("action") === "confirm-delivery" ? "confirm-delivery" as const : null;
  const [linkOpen, setLinkOpen] = useState<{ orderId: string; action: "confirm-delivery" } | null>(null);
  // The linked order, read on its own so it opens whatever page it is on.
  const [focusOrder, setFocusOrder] = useState<Order | null>(null);
  const focusOrderId = focusOrder?.id ?? null;
  const [handledOrderLink, setHandledOrderLink] = useState<string | null>(null);
  const consumedOrderLink = useRef(false);
  const [linkedOrderMissing, setLinkedOrderMissing] = useState(false);
  const [isMounted, setIsMounted] = useState(false);

  // Only admins/owners (super users, "all" scope) may see or switch between
  // locations. Everyone else is pinned to their assigned branch.
  const canSwitchLocation = scope === "all";
  const assignedLocation = useMemo(
    () => myLocations.find((l) => l.isPrimary) ?? myLocations[0] ?? null,
    [myLocations]
  );
  const headers = useMemo<Record<string, string>>(() => {
    const h: Record<string, string> = {};
    if (assignedLocation?.locationId) {
      h["X-Location-Id"] = String(assignedLocation.locationId);
    }
    return h;
  }, [assignedLocation?.locationId]);

  const [activeTab, setActiveTab] = useState<"active" | "paid" | "completed" | "refunds" | "voids" | "cancelled">("active");
  const [showManagerPinDialog, setShowManagerPinDialog] = useState(false);
  const [activeStatus, setActiveStatus] = useState<"all" | "processing" | "shipped">("all");
  const [refundSubTab, setRefundSubTab] = useState<RefundSubTab | "all">("all");
  const [voidSubTab, setVoidSubTab] = useState<VoidSubTab | "all">("all");

  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState<string>("All");
  const [filterLocation, setFilterLocation] = useState<string>("All");
  const locationIndicator = locationsLoading
    ? "Loading location..."
    : canSwitchLocation
      ? filterLocation === "All"
        ? "All Locations"
        : filterLocation.toLowerCase().startsWith("store")
          ? filterLocation
          : `Store - ${filterLocation}`
      : assignedLocation
        ? assignedLocation.locationName.toLowerCase().startsWith("store")
          ? assignedLocation.locationName
          : `Store - ${assignedLocation.locationName}`
        : "No location assigned";

  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const closeRequestedOrder = useRef<(() => void) | null>(null);
  const [remarks, setRemarks] = useState("");
  const [showVoidDialog, setShowVoidDialog] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [showRejectVoidDialog, setShowRejectVoidDialog] = useState(false);
  const [rejectVoidReason, setRejectVoidReason] = useState("");
  const [orderToRejectVoid, setOrderToRejectVoid] = useState<Order | null>(null);
  const [showApproveVoidDialog, setShowApproveVoidDialog] = useState(false);
  const [orderToApproveVoid, setOrderToApproveVoid] = useState<Order | null>(null);

  const [showRefundDialog, setShowRefundDialog] = useState(false);
  const [refundReason, setRefundReason] = useState("");
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [orderToReject, setOrderToReject] = useState<Order | null>(null);
  const [showApproveDialog, setShowApproveDialog] = useState(false);
  const [orderToApprove, setOrderToApprove] = useState<Order | null>(null);
  const [showConfirmRefundModal, setShowConfirmRefundModal] = useState(false);
  const [orderToConfirmRefund, setOrderToConfirmRefund] = useState<Order | null>(null);

  const isMobile = useMediaQuery("(max-width: 768px)");

  const mapToFrontendOrder = (dto: OrderManagementResponseDto): Order => ({
    id: dto.orderId?.toString() || "0",
    shipmentCourierReference: dto.shipmentCourierReference,
    orderNumber: dto.orderNumber || (dto.orderId ? `#${dto.orderId}` : undefined),
    type: (dto.orderType?.toLowerCase() as "walk-in" | "store" | "online" | "institutional") || "online",
    source: dto.orderSource,
    customer: (dto as any).seniorPwdName ? (dto as any).seniorPwdName : (dto.contactPerson ? dto.contactPerson : (dto.customerId ? `Customer ${dto.customerId}` : "Customer")),
    items: dto.items && dto.items.length > 0
      ? dto.items.map((i) => ({
          variationId: i.variationId != null ? Number(i.variationId) : undefined,
          name: i.productName || "Order Item",
          variation: i.variationName || "Standard",
          quantity: Number(i.quantity) || 1,
          price: Number(i.unitPrice) || 0,
          refundedQuantity: Number((i as { refundedQuantity?: number }).refundedQuantity) || 0,
          pendingRefundQuantity: Number((i as { pendingRefundQuantity?: number }).pendingRefundQuantity) || 0,
          seniorPwdDiscount: (i as { seniorPwdDiscount?: number | null }).seniorPwdDiscount ?? null,
        }))
      : [{ name: "Order Items", variation: "Mixed", quantity: 1, price: Number(dto.totalAmount) || 0 }],
    total: Number(dto.totalAmount) || 0,
    status: (dto.orderStatus?.toLowerCase().replace(" ", "_") as OrderStatus) || "pending",
    date: new Date(dto.createdAt || new Date()).toLocaleDateString(),
    location: dto.locationName || "Unknown",
    locationId: dto.locationId != null ? Number(dto.locationId) : undefined,
    isPreOrder: !!dto.isPreorder,
    paymentStatus: (dto.paymentStatus?.toLowerCase() as "pending" | "partial" | "paid") || "pending",
    paymentMethod: dto.paymentMethod || undefined,
    amountPaid: (dto.payments ?? []).filter(p => p.paymentStatus === "Success").reduce((sum, p) => sum + (Number(p.amountPaid) || 0), 0),
    // Only actual rejection/cancellation reasons belong in "Remarks / Reason".
    // Customization notes are surfaced separately via customVariationNotes.
    remarks: dto.rejectionRemarks || "",
    // No Xendit links: a payment's gateway reference now holds the GCash transaction reference
    // (issue #28), which is shown under "GCash payments", never as a link or QR code.
    paymentUrl: null,
    deliveryAddress: dto.deliveryAddress || "",
    amountTendered: (dto as any).amountTendered,
    changeAmount: (dto as any).changeAmount,
    customVariationNotes: dto.customVariationNotes || "",
    seniorPwdId: (dto as any).seniorPwdId || "",
    seniorPwdName: (dto as any).seniorPwdName || "",
    seniorPwdStreet: (dto as any).seniorPwdStreet || "",
    seniorPwdBarangay: (dto as any).seniorPwdBarangay || "",
    seniorPwdCity: (dto as any).seniorPwdCity || "",
    seniorPwdProvince: (dto as any).seniorPwdProvince || "",
    seniorPwdZipCode: (dto as any).seniorPwdZipCode || "",
    seniorPwdVerificationUrl: (dto as any).seniorPwdVerificationUrl || "",
    seniorPwdType: (dto as any).seniorPwdType ?? null,
    seniorPwdDiscount: (dto as any).seniorPwdDiscount ?? null,
    gcashPayments: ((dto as { gcashPayments?: GcashPaymentDto[] }).gcashPayments ?? []).map((p) => ({
      id: Number(p.id),
      label: String(p.label ?? ""),
      amount: Number(p.amount) || 0,
      reference: String(p.reference ?? ""),
      confirmedAt: String(p.confirmedAt ?? ""),
      confirmedByName: p.confirmedByName ?? null,
      receiptPending: !!p.receiptPending,
    })),
    statusHistory: (dto as any).statusHistory
      ? (dto as any).statusHistory.map((h: any) => ({ id: h.id, orderId: h.orderId, oldStatus: h.oldStatus, newStatus: h.newStatus, changedBy: h.changedBy, changedByName: h.changedByName ?? null, remarks: h.remarks, createdAt: h.createdAt }))
      : [],
    createdAt: dto.createdAt || undefined,
    deliveryConfirmation: (dto as any).deliveryConfirmation ?? null,
    courierTracking: readCourierTracking((dto as { courierTracking?: unknown }).courierTracking),
    hasRefundProof: !!(dto as any).hasRefundProof,
    refundProofPending: !!(dto as any).refundProofPending,
    refundedAmount: Number((dto as any).refundedAmount) || 0,
    pendingRefundAmount: Number((dto as any).pendingRefundAmount) || 0,
    requestedByCurrentUser: !!(dto as any).requestedByCurrentUser,
    refundMethod: (dto as any).refundMethod === "GCash" ? "GCash" : (dto as any).refundMethod === "Cash" ? "Cash" : undefined,
    refundDeadline: (dto as any).refundDeadline ?? null,
    voidRejections: Number((dto as any).voidRejections) || 0,
    refundRejections: Number((dto as any).refundRejections) || 0,
    maxRequestAttempts: Number((dto as any).maxRequestAttempts) || MAX_REQUEST_ATTEMPTS,
  });

  // ── api-pos issue #80: the server applies the tab, filters, search and branch, and sends one page. ──
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const term = searchQuery.trim();
    if (term === debouncedSearch) return;
    const timer = setTimeout(() => setDebouncedSearch(term), 300);
    return () => clearTimeout(timer);
  }, [searchQuery, debouncedSearch]);

  // Branch users only ever see their assigned branch; super users see every branch.
  const pagedLocationId = canSwitchLocation ? undefined : assignedLocation?.locationId;
  const noBranch = !locationsLoading && !canSwitchLocation && !assignedLocation?.locationId;
  const tabStatus = activeTab === "active" ? activeStatus : activeTab === "refunds" ? refundSubTab : activeTab === "voids" ? voidSubTab : "all";
  const filterKey = JSON.stringify([activeTab, tabStatus, filterType, debouncedSearch, pagedLocationId ?? null]);
  const [pagination, setPagination] = useState({ filterKey, page: 1 });
  const page = pagination.filterKey === filterKey ? pagination.page : 1;
  if (pagination.filterKey !== filterKey) {
    setPagination({ filterKey, page: 1 });
  }

  // Rows that fit on screen, measured from the loading skeleton and then from the real rows.
  const [pageSize, setPageSize] = useState<number | null>(lastPageSize);
  const pageSizeRef = useRef<number | null>(lastPageSize);
  const resizePage = useCallback((rows: number, source: PageSizeSource = "rows") => {
    const previous = pageSizeRef.current;
    const size = nextPageSize(previous, rows, source, MAX_PAGE_SIZE);
    if (size === null) return;
    pageSizeRef.current = size;
    lastPageSize = size;
    setPageSize(size);
    // Keep the first row on screen in view.
    if (previous !== null) setPagination((p) => ({ ...p, page: Math.floor(((p.page - 1) * previous) / size) + 1 }));
  }, [setPagination]);
  const placeholderRows = useCallback((rows: number) => resizePage(rows, "placeholder"), [resizePage]);

  const [refreshToken, setRefreshToken] = useState(0);
  const revisitScope = useRevisitScope();
  // api-pos#94: a revisit within 15 s shows the page kept for this reader, tab, filters, search and branch at once;
  // the read below still goes to the server straight away and replaces it.
  const [loaded, setLoaded] = useState<LoadedPage | null>(() => {
    if (pageSize === null) return null;
    const kept = recallRevisit<LoadedPage>("orders", revisitScope, revisitKey(filterKey, page, pageSize))?.value;
    // Not the answer to any request of this visit: the read below still runs, and the page shows it's checking.
    return kept ? { ...kept, key: "revisit" } : null;
  });
  const loadedKey = useRef<string | null>(null);
  const requestKey = pageSize === null ? null : JSON.stringify([filterKey, page, pageSize, refreshToken]);
  // The request whose read failed; the rows shown are then the last good ones, and say so.
  const [failedKey, setFailedKey] = useState<string | null>(null);
  // A timer, focus or reconnect check, as opposed to one the user asked for: its failure shows on the page, not as a toast.
  const backgroundCheck = useRef(false);

  // Pages already read, or being read, by request. A page seen before shows at once, and the pages
  // either side of the one on screen are read ahead, so Next and Previous don't wait on the server.
  // An action (which reloads) or a minute's age retires them, so changes from other terminals still show.
  const pageCache = useRef(new Map<string, { at: number; page: Promise<LoadedPage> }>());
  const readPage = (target: number, size: number): Promise<LoadedPage> => {
    const key = JSON.stringify([filterKey, target, size, refreshToken]);
    const cached = pageCache.current.get(key);
    if (cached && Date.now() - cached.at < PAGE_FRESH_MS) return cached.page;
    const page = apiClient.apiPos.orderManagementOrdersPageList(
      {
        Tab: activeTab,
        Status: tabStatus === "all" ? undefined : tabStatus,
        Channel: filterType === "All" ? undefined : filterType.toLowerCase(),
        Search: debouncedSearch || undefined,
        LocationId: pagedLocationId,
        Page: target,
        PageSize: size,
      },
      { headers },
    ).then(({ data }): LoadedPage => ({
      // A page past the end (its last row just left) comes back as the last page.
      key: JSON.stringify([filterKey, data.page, size, refreshToken]),
      filterKey, page: data.page, pageSize: size, total: data.total, at: Date.now(),
      counts: data.counts ?? NO_COUNTS, items: (data.items ?? []).map(mapToFrontendOrder),
    }));
    pageCache.current.delete(key);
    pageCache.current.set(key, { at: Date.now(), page });
    // A failed read isn't kept, so the next visit asks again.
    page.catch(() => { if (pageCache.current.get(key)?.page === page) pageCache.current.delete(key); });
    // Keep the most recent pages only.
    while (pageCache.current.size > MAX_CACHED_PAGES) {
      pageCache.current.delete(pageCache.current.keys().next().value!);
    }
    return page;
  };

  useEffect(() => {
    if (locationsLoading || noBranch || requestKey === null || pageSize === null) return;
    if (loadedKey.current === requestKey) return;
    let current = true;
    const requestedPage = page;
    const generation = revisitGeneration("orders");
    const background = backgroundCheck.current;
    backgroundCheck.current = false;
    readPage(requestedPage, pageSize).then((result) => {
      if (!current) return;
      loadedKey.current = result.key;
      setLoaded(result);
      setFailedKey(null);
      // Kept for a revisit, unless an action changed orders after this read started.
      rememberRevisit("orders", revisitScope, revisitKey(filterKey, result.page, pageSize), result, generation, result.at);
      if (result.page !== requestedPage) setPagination({ filterKey, page: result.page });
      // Read the neighbours ahead; a failure there only means that page is read when opened.
      const lastPage = Math.max(1, Math.ceil(result.total / pageSize));
      if (result.page < lastPage) readPage(result.page + 1, pageSize).catch(() => {});
      if (result.page > 1) readPage(result.page - 1, pageSize).catch(() => {});
    }).catch((error) => {
      if (!current) return;
      console.error("Failed to fetch orders:", error);
      const status = (error as { response?: { status?: number }; status?: number })?.response?.status ?? (error as { status?: number })?.status;
      // No longer signed in, or no longer allowed: nothing kept may stay on screen.
      const refused = status === 401 || status === 403;
      if (status === 401) clearRevisits({ broadcast: false, notify: false });
      if (!background || refused) toast.error("Failed to load orders.");
      loadedKey.current = requestKey;
      setFailedKey(requestKey);
      setLoaded((previous) => previous && !refused
        ? { ...previous, key: requestKey, filterKey }
        : { key: requestKey, filterKey, items: [], page: 1, pageSize, total: 0, counts: NO_COUNTS, at: Date.now() });
    });
    // An answer for a page no longer wanted is kept for later but not shown.
    return () => { current = false; };
    // readPage and mapToFrontendOrder are plain helpers; everything the request depends on is in requestKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey, locationsLoading, noBranch, headers]);

  // api-pos#94: check the page with the server every 15 s while visible, on focus and on reconnect (not while a read
  // is already on its way), and at once after any order or payment change here or in another tab.
  const reloadPages = (background: boolean) => {
    backgroundCheck.current = background;
    pageCache.current.clear();
    setRefreshToken((token) => token + 1);
  };
  useRevalidation("orders", (invalidated, cleared) => {
    if (cleared) {
      // Signed out in another tab: the rows go.
      loadedKey.current = null;
      setLoaded(null);
    }
    if (!invalidated && loadedKey.current !== requestKey) return;
    reloadPages(!invalidated);
  }, !noBranch);

  const hasLoadedOrders = loaded !== null || noBranch;
  const freshness = {
    updatedAt: loaded && loaded.filterKey === filterKey ? loaded.at : null,
    refreshing: !!loaded && loaded.key !== requestKey && failedKey !== requestKey,
    failed: failedKey !== null && failedKey === requestKey,
    staleAfterMs: REVISIT_POLICIES.orders.staleAfterMs,
    retry: () => reloadPages(false),
  };
  // The skeleton shows for a new tab, filter or search; a page turn or refresh keeps the rows until the answer.
  const isLoading = locationsLoading || (!noBranch && (loaded === null || loaded.filterKey !== filterKey));

  // Orders this screen lists at all (the server applies the same rules to pages).
  const isListable = (o: Order) =>
    o.status !== "pending" && !isWebOrder(o)
    && (canSwitchLocation || assignedLocation?.locationId == null || o.locationId === assignedLocation.locationId);

  // A notification's order, read by ID so it opens wherever it is.
  const loadFocusedOrder = async (orderId: string, selectTab: boolean) => {
    const id = Number(orderId);
    let order: Order | null = null;
    if (Number.isInteger(id) && id > 0) {
      try {
        const { data } = await apiClient.apiPos.orderManagementOrdersDetail(id, { headers });
        order = mapToFrontendOrder(data);
      } catch {
        order = null;
      }
    }
    if (order && !isListable(order)) order = null;
    if (selectTab) setLinkOpen(order && linkedAction ? { orderId: order.id, action: linkedAction } : null);
    setFocusOrder(order);
    setLinkedOrderMissing(!order);
    if (order && selectTab) {
      const { tab, refund, void: voidSub } = tabForOrder(order);
      setActiveTab(tab);
      if (tab === "active") setActiveStatus("all");
      if (refund) setRefundSubTab(refund);
      if (voidSub) setVoidSubTab(voidSub);
      setSearchQuery("");
      setDebouncedSearch("");
      setFilterType("All");
    }
  };

  /** After a change: reload this page and the counts (and the linked order, if one is open). */
  const fetchOrders = () => {
    // Pages read before the change are out of date, here, on a revisit and in other tabs; stock may have moved
    // too (refunds and voids restock). The invalidation reloads this page (see useRevalidation above).
    invalidateRevisits(["orders", "stock-levels"]);
    if (focusOrder) void loadFocusedOrder(focusOrder.id, false);
  };

  const requestManagerEndpoint = async (path: string, body?: unknown, operationKey?: string) => {
    const method = body === undefined ? "GET" : "PUT";
    let response: Response;
    try {
      response = await fetch(`/api/pos/${path}`, {
        method: body === undefined ? "GET" : "PUT",
        headers: body === undefined ? undefined : {
          "content-type": "application/json",
          ...(operationKey ? { "idempotency-key": operationKey } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
        credentials: "same-origin",
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      // No answer at all: the server may or may not have recorded it.
      noteWrite(method, path, undefined);
      throw posRequestError("The POS API didn't answer. Check the order before trying again.", 0, null, null);
    }
    noteWrite(method, path, response.status);
    const responseBody = await response.text();
    let data: Record<string, unknown> | null = null;
    try {
      data = JSON.parse(responseBody) as Record<string, unknown>;
    } catch {
      data = null;
    }
    if (!response.ok) {
      const message = typeof data?.message === "string"
        ? data.message
        : responseBody.trim() || `Request failed (${response.status}).`;
      throw posRequestError(message, response.status, data, response.headers.get("retry-after"));
    }
    if (!responseBody) return null;
    try {
      return JSON.parse(responseBody) as unknown;
    } catch {
      throw new Error("The POS API returned an invalid response.");
    }
  };

  // api-pos issue #66: one operation key per decision on an order, kept while its outcome is unknown
  // (no answer, a gateway timeout, a cooldown) so a retry gets the recorded decision instead of a second
  // one. Any definite answer ends it; the next attempt is a new operation.
  const operationKeys = useRef(new Map<string, string>());
  const decide = async (path: string, body: unknown) => {
    let key = operationKeys.current.get(path);
    if (!key) {
      key = crypto.randomUUID();
      operationKeys.current.set(path, key);
    }
    try {
      const result = await requestManagerEndpoint(path, body, key);
      operationKeys.current.delete(path);
      return result;
    } catch (err) {
      const failure = err as PosRequestError;
      if (!failure.outcomeUnknown) operationKeys.current.delete(path);
      // Another terminal decided first: show what was decided.
      if (failure.conflict) fetchOrders();
      throw err;
    }
  };

  useEffect(() => { setIsMounted(true); }, []);

  // Issue #31: is Lalamove courier tracking on for this deployment? Until it answers (or if it
  // can't), staff get the manual controls: tracking link, then Confirm Delivery.
  const [courierCapability, setCourierCapability] = useState<CourierCapability>(MANUAL_CAPABILITY);
  useEffect(() => {
    const controller = new AbortController();
    void fetchCourierCapability(controller.signal).then((capability) => {
      if (!controller.signal.aborted) setCourierCapability(capability);
    });
    return () => controller.abort();
  }, []);
  const applyCourierTracking = useCallback((orderId: string, tracking: CourierTracking) => {
    const apply = (o: Order) => (o.id === orderId ? { ...o, courierTracking: tracking } : o);
    setLoaded((prev) => (prev ? { ...prev, items: prev.items.map(apply) } : prev));
    setFocusOrder((prev) => (prev ? apply(prev) : prev));
  }, [setLoaded, setFocusOrder]);
  const courierContext = useMemo(
    () => ({ capability: courierCapability, onTrackingChange: applyCourierTracking }),
    [courierCapability, applyCourierTracking],
  );

  // Pin non-super users to their assigned branch. Super users ("all" scope)
  // see all branches.
  useEffect(() => {
    if (canSwitchLocation) return;
    if (assignedLocation) {
      setFilterLocation(assignedLocation.locationName || "Store");
    }
  }, [canSwitchLocation, assignedLocation]);

  // A notification opens its order on its own, whichever page it is on.
  useEffect(() => {
    if (!linkedOrderId) {
      if (consumedOrderLink.current) {
        setHandledOrderLink(null);
        return;
      }
      setLinkOpen(null);
      setHandledOrderLink(null);
      setFocusOrder(null);
      setLinkedOrderMissing(false);
      return;
    }
    // The action is part of the link, so the same order linked again with Confirm Delivery still opens.
    const link = `${linkedOrderId}|${linkedAction ?? ""}`;
    if (locationsLoading || link === handledOrderLink) return;
    consumedOrderLink.current = false;
    // Keep the focused order in this visit, but remove notification parameters from history
    // so a refresh or later visit starts with the full list.
    const url = new URL(window.location.href);
    if (url.searchParams.get("orderId") === linkedOrderId) {
      url.searchParams.delete("orderId");
      if (linkedAction && url.searchParams.get("action") === linkedAction) url.searchParams.delete("action");
      consumedOrderLink.current = true;
      window.history.replaceState(null, "", url);
    }
    setHandledOrderLink(link);
    void loadFocusedOrder(linkedOrderId, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedOrderId, linkedAction, handledOrderLink, locationsLoading]);

  const clearFocusedOrder = () => {
    setLinkOpen(null);
    setFocusOrder(null);
    setLinkedOrderMissing(false);
    router.replace("/order-management");
  };

  // The rows on screen, for the pop-up after an action.
  const visibleOrders = focusOrder ? [focusOrder] : (loaded?.items ?? []);

  const handleApproveVoid = (order: Order) => { setOrderToApproveVoid(order); setShowApproveVoidDialog(true); };

  const handleApproveVoidSubmit = async (pin: string) => {
    if (!orderToApproveVoid) return;
    try {
      const managerId = Number(authUser?.id) || 1;
      await decide(`order-management/orders/${orderToApproveVoid.id}/approve-void`, { approvedBy: managerId, pinCode: pin });
      toast.success({
        title: "Void approved",
        meta: `${orderLabel(orderToApproveVoid)} · −${peso(orderToApproveVoid.total)}`,
        details: itemRows(orderToApproveVoid.items, (item) => `+${item.quantity} restocked`, "positive"),
      });
      fetchOrders();
      setShowApproveVoidDialog(false);
      setOrderToApproveVoid(null);
    } catch (err: any) { 
      console.warn("Failed to approve void:", err?.message || "Unknown error"); 
      toast.error(err instanceof Error ? err.message : "Failed to approve void. Check PIN.");
    }
  };

  // Tickets #15/#29: a PIN is issued (shown once) or replaced only after the password prompt in ManagerPinDialog succeeds.
  const handleViewManagerPin = () => setShowManagerPinDialog(true);

  const handleRejectVoid = (order: Order) => { setOrderToRejectVoid(order); setRejectVoidReason(""); setShowRejectVoidDialog(true); };

  const handleRejectVoidSubmit = async (pin: string, reason: string) => {
    if (!orderToRejectVoid) return;
    try {
      const managerId = Number(authUser?.id) || 1;
      await decide(`order-management/orders/${orderToRejectVoid.id}/reject-void`, { rejectedBy: managerId, rejectionRemarks: reason, pinCode: pin });
      toast.success({
        title: "Void request rejected",
        meta: `${orderLabel(orderToRejectVoid)} · sale stands`,
      });
      fetchOrders();
      setShowRejectVoidDialog(false); 
      setOrderToRejectVoid(null);
    } catch (err: any) { 
      console.warn("Failed to reject void:", err?.message || "Unknown error"); 
      toast.error(err instanceof Error ? err.message : "Failed to reject void.");
    }
  };

  const handleRequestVoidSubmit = async () => {
    if (!selectedOrder || !voidReason.trim()) return;
    try {
      await decide(`order-management/orders/${selectedOrder.id}/request-void`, { reason: voidReason });
      toast.success({
        title: "Void requested",
        meta: `${orderLabel(selectedOrder)} · ${peso(selectedOrder.total)}`,
        note: "A manager has to approve it before the sale is voided.",
      });
      closeRequestedOrder.current?.();
      closeRequestedOrder.current = null;
      setShowVoidDialog(false);
      setVoidReason("");
      fetchOrders();
    } catch (err: any) { 
      console.warn("Failed to request void:", err?.message || "Unknown error"); 
      toast.error(err instanceof Error ? err.message : "Failed to request void.");
    }
  };

  const handleApproveRefund = (order: Order) => { setOrderToApprove(order); setShowApproveDialog(true); };

  const handleApproveRefundSubmit = async (pin: string) => {
    if (!orderToApprove) return;
    try {
      const managerId = Number(authUser?.id) || 1;
      await decide(`order-management/orders/${orderToApprove.id}/approve-refund`, { approvedBy: managerId, pinCode: pin });
      // Mirrors the backend: "(Unsellable)" reasons are refunded without restocking.
      const reasonText = orderToApprove.remarks?.toLowerCase() ?? "";
      const isUnsellable = reasonText.includes("(unsellable)") || reasonText.startsWith("damaged/expired");
      const refunded = pendingRefundLines(orderToApprove);
      const refundedAmount = refunded.reduce((sum, item) => sum + item.price * item.quantity, 0);
      const isPartial = refunded.reduce((sum, item) => sum + item.quantity, 0)
        < orderToApprove.items.reduce((sum, item) => sum + item.quantity - (item.refundedQuantity ?? 0), 0);
      toast.success(
        {
          title: isPartial ? "Partial refund approved" : "Refund approved",
          meta: `${orderLabel(orderToApprove)} · −${peso(refundedAmount)} · ${refundMethodOf(orderToApprove)}`,
          details: isUnsellable
            ? itemRows(refunded, (item) => `${item.quantity} written off`, "negative")
            : itemRows(refunded, (item) => `+${item.quantity} restocked`, "positive"),
          note: [
            `${REFUND_METHOD_HINT[refundMethodOf(orderToApprove)]}: ${peso(refundedAmount)}.`,
            isUnsellable ? "Unsellable items aren't returned to stock." : null,
          ].filter(Boolean).join(" "),
        },
        { duration: 8000 },
      );
      fetchOrders();
      setShowApproveDialog(false);
      setOrderToApprove(null);
    } catch (err: any) { 
      console.warn("Failed to approve refund:", err?.message || "Unknown error"); 
      toast.error(err instanceof Error ? err.message : "Failed to approve refund. Check PIN.");
    }
  };

  const handleRejectRefund = (order: Order) => { setOrderToReject(order); setShowRejectDialog(true); };

  const handleRejectRefundSubmit = async (pin: string, reason: string) => {
    if (!orderToReject) return;
    if (!reason.trim()) { toast.error("Reason is required."); return; }
    if (reason.trim().length > 500) { toast.error("Reason must not exceed 500 characters."); return; }
    if (/[<>]/.test(reason)) { toast.error("Reason cannot contain HTML characters (<, >)."); return; }
    try {
      const managerId = Number(authUser?.id) || 1;
      await decide(`order-management/orders/${orderToReject.id}/reject-refund`, { rejectedBy: managerId, rejectionRemarks: reason.trim(), pinCode: pin });
      toast.success({
        title: "Refund request rejected",
        meta: `${orderLabel(orderToReject)} · sale stands`,
      });
      fetchOrders();
      setShowRejectDialog(false);
      setOrderToReject(null);
    } catch (err: any) { 
      console.warn("Failed to reject refund:", err?.message || "Unknown error"); 
      toast.error(err instanceof Error ? err.message : "Failed to reject refund. Check PIN.");
    }
  };

  const handleRequestRefundSubmit = async (proof: ProofPayload, items: RefundItemDto[] | undefined): Promise<SubmitOutcome> => {
    if (!selectedOrder || !refundReason.trim()) return { ok: false };
    if (refundReason.trim().length > 500) { toast.error("Reason must not exceed 500 characters."); return { ok: false }; }
    if (/[<>]/.test(refundReason)) { toast.error("Reason cannot contain HTML characters (<, >)."); return { ok: false }; }
    if (items && items.length === 0) { toast.error("Choose at least one item to refund."); return { ok: false }; }
    try {
      // proof is { proofReference } (file storage), { proofImage } (legacy rollback) or nothing.
      const saved = await decide(`order-management/orders/${selectedOrder.id}/request-refund`, { reason: refundReason, ...proof, items }) as { refundProofPending?: boolean } | null;
      const requested = items
        ? items.map((line) => {
            const item = selectedOrder.items.find((i) => i.variationId === line.variationId);
            return { item: item ? productOf(item) : undefined, label: "Item", value: `×${line.quantity}`, price: (item?.price ?? 0) * line.quantity };
          })
        : null;
      toast.success({
        title: "Refund requested",
        meta: `${orderLabel(selectedOrder)} · ${peso(requested ? requested.reduce((sum, r) => sum + r.price, 0) : selectedOrder.total)}`,
        details: requested?.map(({ item, label, value }) => ({ item, label, value })),
        note: saved?.refundProofPending
          ? "A manager has to approve it before anything is refunded. The photo is saved and still finishing in storage."
          : "A manager has to approve it before anything is refunded.",
      });
      closeRequestedOrder.current?.();
      closeRequestedOrder.current = null;
      setShowRefundDialog(false); setRefundReason("");
      fetchOrders();
      return { ok: true };
    } catch (err) {
      // Keep the dialog (and its attached photo) open so the request can be fixed and sent again.
      const message = err instanceof Error && err.message ? err.message : "Failed to request refund.";
      console.error("Failed to request refund:", message);
      toast.error(message);
      return { ok: false, message };
    }
  };

  const updateOrderStatus = async (orderId: string, newStatus: OrderStatus, shipmentCourierReference?: string): Promise<boolean> => {
    try {
      const statusMap: Record<string, string> = { pending: "Pending", awaiting_stock: "Awaiting Stock", processing: "Processing", paid: "Paid", ready_for_delivery: "Processing", shipped: "Shipped", delivered: "Delivered", completed: "Completed", rejected: "Cancelled", cancelled: "Cancelled", refund_requested: "Refund Requested", refunded: "Refunded" };
      const backendStatus = statusMap[newStatus] || newStatus;
      await decide(`order-management/orders/${orderId}/status`, { status: backendStatus, updatedBy: 1, shipmentCourierReference });
      const order = visibleOrders.find(o => o.id === orderId);
      if ((newStatus === "cancelled" || backendStatus === "Cancelled" || newStatus === "refunded" || backendStatus === "Refunded") && order) {
        toast.success(
          {
            title: `${orderLabel(order)} ${STATUS_LABELS[newStatus]?.toLowerCase() ?? "updated"}`,
            meta: "Order status updated",
            details: itemRows(order.items, (item) => `+${item.quantity} restocked`, "positive"),
          },
          { duration: 7000 },
        );
      } else {
        toast.success({ title: order ? `${orderLabel(order)} updated` : "Order updated", meta: `Now ${STATUS_LABELS[newStatus] ?? newStatus}` });
      }
      fetchOrders();
      return true;
    } catch (err) { console.error("Failed to update order status:", err); toast.error(err instanceof Error && err.message ? err.message : "Failed to update order status."); return false; }
  };

  const paymentCompleted = (orderId: string) => {
    const paidOrder = visibleOrders.find((o) => o.id === orderId);
    toast.success({
      title: "Payment completed",
      meta: paidOrder ? `${orderLabel(paidOrder)} · ${peso(paidOrder.total)} paid` : "Fully paid",
      note: "The order is ready for shipment.",
    });
    fetchOrders();
  };

  // api-pos issue #66: what one Complete Payment attempt did, for a terminal that lost the answer.
  // `asked`: the cashier pressed Check again, so a still-open balance means the attempt never landed.
  const checkPaymentAttempt = async (orderId: string, attemptId: string, asked: boolean): Promise<CompletePaymentOutcome> => {
    let status: PaymentAttemptStatus;
    try {
      status = await requestManagerEndpoint(`order-management/orders/${orderId}/complete-payment/${encodeURIComponent(attemptId)}`) as PaymentAttemptStatus;
    } catch {
      return { ok: false, pending: "POS couldn't confirm whether this payment was recorded. Check again before taking the payment a second time." };
    }
    const outcome = paymentAttemptOutcome(status);
    if (outcome.kind === "recorded") {
      paymentCompleted(orderId);
      return { ok: true };
    }
    if (outcome.kind === "paid-elsewhere") {
      toast.warning({ title: "Already paid", note: "This order's balance was settled from another terminal. Nothing more was recorded." });
      fetchOrders();
      return { ok: true };
    }
    if (!asked) {
      // The first request may still be finishing on the server.
      return { ok: false, pending: "The payment isn't recorded yet. Wait a moment, then check again before taking it a second time." };
    }
    return { ok: false, refusal: { message: "This payment wasn't recorded. Check the details and confirm again." } };
  };

  // Institutional GCash downpayment: the remaining balance has reflected in the company wallet.
  // Issue #28: settled only with a new reference and its own receipt. A refusal keeps the dialog open.
  const completePayment = async (orderId: string, evidence: CompletePaymentEvidence): Promise<CompletePaymentOutcome> => {
    if (evidence.checkOnly) return checkPaymentAttempt(orderId, evidence.attemptId, true);
    try {
      // The attempt id is also the operation key, so a retry of it is never held back by the cooldown.
      await requestManagerEndpoint(`order-management/orders/${orderId}/complete-payment`,
        { gcashReference: evidence.gcashReference, gcashReceiptReference: evidence.gcashReceiptReference, attemptId: evidence.attemptId },
        evidence.attemptId);
      paymentCompleted(orderId);
      return { ok: true };
    } catch (err) {
      console.error("Failed to complete payment:", err);
      const failure = err as Partial<PosRequestError>;
      // No definite answer (lost, timed out, or held by the cooldown): look the attempt up before anything else.
      if (failure.outcomeUnknown) return checkPaymentAttempt(orderId, evidence.attemptId, false);
      if (failure.conflict) fetchOrders();
      const message = err instanceof Error && err.message ? err.message : "Failed to complete payment.";
      const field = failure.field;
      if (!field) toast.error(message);
      return { ok: false, refusal: { message, field } };
    }
  };

  // Institutional: Shipped → Completed with proof of delivery.
  const confirmDelivery = async (orderId: string, details: DeliveryConfirmationInput): Promise<SubmitOutcome> => {
    try {
      const managerId = Number(authUser?.id) || 1;
      const saved = await decide(`order-management/orders/${orderId}/confirm-institutional-delivery`, { ...details, confirmedBy: managerId }) as
        { deliveryConfirmation?: { proofPending?: boolean } | null } | null;
      const deliveredOrder = visibleOrders.find((o) => o.id === orderId);
      toast.success({
        title: "Delivery confirmed",
        meta: deliveredOrder ? `${orderLabel(deliveredOrder)} · completed` : "Order completed",
        note: saved?.deliveryConfirmation?.proofPending ? "The photo is saved and still finishing in storage." : undefined,
      });
      fetchOrders();
      return { ok: true };
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : "Failed to confirm delivery.";
      console.error("Failed to confirm delivery:", message);
      toast.error(message);
      return { ok: false, message };
    }
  };

  const hasAccess = !!authUser && canViewOrders;

  useEffect(() => { if (!authLoading && !hasAccess) router.replace("/no-access"); }, [authUser, authLoading, hasAccess, router]);

  const counts = loaded?.counts ?? NO_COUNTS;
  const statusTabs: { key: typeof activeTab; label: string; count: number }[] = [
    { key: "active", label: "Active", count: counts.active },
    { key: "paid", label: "Paid", count: counts.paid },
    { key: "completed", label: "Completed", count: counts.completed },
    { key: "refunds", label: "Refunds", count: counts.refunds },
    { key: "voids", label: "Voids", count: counts.voids },
    { key: "cancelled", label: "Cancelled", count: counts.cancelled },
  ];

  // Refunds and Voids list a rejected request as "rejected" (the sale itself stands, Completed).
  const asListed = (o: Order): Order => {
    if (o.status !== "completed") return o;
    if (activeTab === "refunds" && refundSubTab !== "refunded" && latestRefundWasRejected(o)) return { ...o, status: "rejected" };
    if (activeTab === "voids" && voidSubTab !== "voided" && voidWasRejected(o)) return { ...o, status: "rejected" };
    return o;
  };
  const shownPage = focusOrder ? null : loaded;
  const pageOrders = (focusOrder ? [focusOrder] : (loaded?.items ?? [])).map(asListed);
  const totalOrders = focusOrder ? 1 : (shownPage?.total ?? 0);
  const currentPage = shownPage?.page ?? 1;
  const offset = shownPage ? (shownPage.page - 1) * shownPage.pageSize : 0;
  const pageCount = shownPage ? Math.max(1, Math.ceil(shownPage.total / shownPage.pageSize)) : 1;
  const goToPage = (target: number) => setPagination({ filterKey, page: target });

  const resultsRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLElement>(null);
  const hasRows = pageOrders.length > 0;
  useLayoutEffect(() => {
    const results = resultsRef.current;
    const footer = footerRef.current;
    if (!results || !footer || !hasRows) return;
    const main = results.closest("main");
    const measure = () => {
      const row = results.querySelector("tbody tr");
      if (!row) {
        // Large order cards vary in height. Page through one grid row at a time.
        const columns = getComputedStyle(results).gridTemplateColumns;
        resizePage(columns === "none" ? 1 : Math.max(1, columns.split(" ").length));
        return;
      }
      resizePage(orderTablePageSize(row, footer));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(results);
    observer.observe(footer);
    if (main) observer.observe(main);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [hasRows, isLoading, isMounted, authLoading, hasAccess, activeTab, isMobile, focusOrderId, linkedOrderMissing, resizePage]);

  if (authLoading) return <OrderManagementSkeleton />;
  if (!hasAccess) return null;
  if (!isMounted) return <OrderManagementSkeleton />;

  const paginationFooter = (
    <nav ref={footerRef} aria-label="Order pages" className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2">
      <span aria-live="polite" className="text-xs text-muted-foreground tabular-nums">
        {totalOrders && pageOrders.length ? `Showing ${(offset + 1).toLocaleString()}–${(offset + pageOrders.length).toLocaleString()} of ${totalOrders.toLocaleString()}` : "Showing 0 of 0"}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => goToPage(currentPage - 1)}>Previous</Button>
        <Button variant="outline" size="sm" disabled={currentPage >= pageCount} onClick={() => goToPage(currentPage + 1)}>Next</Button>
      </div>
    </nav>
  );

  return (
    <CourierTrackingContext.Provider value={courierContext}>
    <div className="w-full min-h-full px-4 pt-8 pb-4 md:px-5 space-y-3 animate-page-in">
      {/* Header */}
      <div className={cn("mx-2 flex justify-between gap-5 pb-3 md:mx-3", isMobile ? "flex-col gap-4" : "items-center")}>
        <div className="flex w-full min-w-0 items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-headline-md font-bold tracking-tight text-foreground">Order Management</h1>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              <p className="text-sm text-muted-foreground">Track and manage all orders</p>
              <Badge variant="secondary" className="bg-primary/10 text-primary text-xs font-bold">
                {locationIndicator}
              </Badge>
            </div>
          </div>
          {!isCashierLevel && (
            <Button
              type="button"
              onClick={handleViewManagerPin}
              className="h-9 shrink-0 gap-2 rounded-xl bg-primary px-3.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="16.5" cy="7.5" r="5.5" />
                <path d="M12.6 11.4 2 22m3-3 2 2 3-3-2-2" />
              </svg>
              Manager PIN
            </Button>
          )}
        </div>
      </div>


      {/* Channel Tabs — hidden for cashier-level users (no cross-channel view) */}
      {/* SOFT DELETE: Web Orders are now handled by CRMS
      {!isCashierLevel && (
        <div className="flex border-b border-border overflow-x-auto">
          {(["all", "pos", "web"] as const).map((tab) => (
            <button key={tab} onClick={() => setChannelTab(tab)} className={cn("px-4 py-3 text-sm font-semibold whitespace-nowrap border-b-2 transition-colors", channelTab === tab ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
              {tab === "all" ? "All Orders" : tab === "pos" ? "POS Orders" : "Web Orders"}
            </button>
          ))}
        </div>
      )}
      */}

      {(focusOrderId || linkedOrderMissing) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-2.5 text-sm">
          <span className="text-foreground">
            {linkedOrderMissing ? (
              "The order from your notification is no longer in your list."
            ) : (
              <>
                Showing the order from your notification
                {(() => {
                  return focusOrder ? <span className="font-semibold"> {orderLabel(focusOrder)}</span> : null;
                })()}
                .
              </>
            )}
          </span>
          <Button variant="outline" size="sm" onClick={clearFocusedOrder}>Show all orders</Button>
        </div>
      )}

      {/* Status Tabs */}
      <div role="tablist" aria-label="Order status" className="flex flex-wrap gap-1.5 rounded-xl border border-border bg-card p-3 md:p-4">
        {statusTabs.map(({ key, label, count }) => {
          const selected = activeTab === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => { setLinkOpen(null); setActiveTab(key); }}
              className={cn(
                "inline-flex items-center gap-2 rounded-[10px] px-3 py-2 text-sm font-medium transition-colors",
                selected ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground hover:bg-muted"
              )}
            >
              {label}
              {isLoading && !hasLoadedOrders ? (
                <Bone className="h-4 w-6 rounded-full" />
              ) : (
                <span className={cn(
                  "rounded-full px-2 text-xs font-semibold tabular-nums",
                  selected ? "bg-primary text-primary-foreground" : "bg-muted-foreground/15"
                )}>
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <section aria-label="Order results" className="min-w-0 overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
          <div className="relative w-full sm:w-80">
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label="Search orders" placeholder="Search order or reference" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} className="h-9 pl-9 text-sm shadow-none" />
          </div>
          <CustomSelect compact value={filterType} onChange={setFilterType} options={[
            { value: "All", label: "All Channels" },
            { value: "Walk-in", label: "Walk-in" },
            { value: "Institutional", label: "Institutional" },
          ]} />
          {activeTab === "active" && (
            <OrderStatusFilter<"processing" | "shipped"> value={activeStatus} onChange={setActiveStatus} options={[
              { value: "processing", label: "Processing", count: counts.processing },
              { value: "shipped", label: "Shipped", count: counts.shipped },
            ]} />
          )}
          {activeTab === "refunds" && (
            <OrderStatusFilter<RefundSubTab> value={refundSubTab} onChange={setRefundSubTab} options={[
              { value: "requested", label: "Refund Requests", count: counts.refundRequested },
              { value: "refunded", label: "Refunded", count: counts.refunded },
              { value: "rejected", label: "Rejected", count: counts.refundRejected },
            ]} />
          )}
          {activeTab === "voids" && (
            <OrderStatusFilter<VoidSubTab> value={voidSubTab} onChange={setVoidSubTab} options={[
              { value: "requested", label: "Void Requests", count: counts.voidRequested },
              { value: "voided", label: "Voided", count: counts.voided },
              { value: "rejected", label: "Rejected", count: counts.voidRejected },
            ]} />
          )}
          {!isLoading && <FreshnessNote freshness={freshness} className="sm:ml-auto" />}
        </div>
      {isLoading ? (
        <OrderListSkeleton onRows={placeholderRows} />
      ) : (
        <div className="flex flex-col gap-4 w-full">
          <div ref={resultsRef} className="flex w-full flex-col gap-4">
            {pageOrders.length > 0 && (
              <div className="min-w-0">
                <div className="overflow-x-auto">
                <table className="w-full table-fixed text-left border-collapse min-w-[800px]">
                  <thead>
                    <tr className="border-b border-border bg-muted/30">
                      {orderListColumns.map(({ label, className }) => (
                        <th key={label} scope="col" className={cn("px-3 py-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider", className)}>
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {pageOrders.map((order) => (
                      <OrderCard
                        key={linkOpen?.orderId === order.id ? `${order.id}:${linkOpen.action}` : order.id}
                        openOnMount={linkOpen?.orderId === order.id ? linkOpen.action : null}
                        onNotificationClose={() => setLinkOpen(null)}
                        order={order}
                        primary={LEGACY_COLORS.primary}
                        muted={LEGACY_COLORS.muted}
                        border={LEGACY_COLORS.border}
                        text={LEGACY_COLORS.text}
                        cardBg={LEGACY_COLORS.cardBg}
                        inputBg={LEGACY_COLORS.inputBg}
                        onRequestRefund={(closeOrder) => { closeRequestedOrder.current = closeOrder; setSelectedOrder(order); setShowRefundDialog(true); }}
                        onRequestVoid={(closeOrder) => { closeRequestedOrder.current = closeOrder; setSelectedOrder(order); setShowVoidDialog(true); }}
                        onApplyVoid={() => handleApproveVoid(order)}
                        onRejectVoid={() => handleRejectVoid(order)}
                        onApplyRefund={() => handleApproveRefund(order)}
                        onRejectRefund={() => handleRejectRefund(order)}
                        onStatusUpdate={(status, reference) => updateOrderStatus(order.id, status, reference)}
                        onCompletePayment={(evidence) => completePayment(order.id, evidence)}
                        onConfirmDelivery={(details: DeliveryConfirmationInput) => confirmDelivery(order.id, details)}
                        isMobile={isMobile}
                        viewMode="list"
                      />
                    ))}
                  </tbody>
                </table>
                </div>
                {paginationFooter}
              </div>
            )}
            {pageOrders.length === 0 && (
              <div className="col-span-full text-center py-12 text-muted-foreground">
                {activeTab === "refunds" || activeTab === "voids" ? "No orders match this view." : `No ${activeTab} orders found.`}
              </div>
            )}
          </div>
          {pageOrders.length === 0 && paginationFooter}
        </div>
      )}

      </section>

      {/* Dialogs */}
            <VoidFormDialog isOpen={showVoidDialog} onClose={() => { closeRequestedOrder.current = null; setShowVoidDialog(false); }} order={selectedOrder} reason={voidReason} setReason={setVoidReason} onSubmit={handleRequestVoidSubmit} primary={LEGACY_COLORS.primary} muted={LEGACY_COLORS.muted} border={LEGACY_COLORS.border} text={LEGACY_COLORS.text} cardBg={LEGACY_COLORS.cardBg} inputBg={LEGACY_COLORS.inputBg} isMobile={isMobile} />
      <RejectVoidDialog isOpen={showRejectVoidDialog} onClose={() => setShowRejectVoidDialog(false)} order={orderToRejectVoid} onSubmit={handleRejectVoidSubmit} primary={LEGACY_COLORS.primary} muted={LEGACY_COLORS.muted} border={LEGACY_COLORS.border} text={LEGACY_COLORS.text} cardBg={LEGACY_COLORS.cardBg} inputBg={LEGACY_COLORS.inputBg} isMobile={isMobile} />
      <ApproveVoidDialog isOpen={showApproveVoidDialog} onClose={() => setShowApproveVoidDialog(false)} order={orderToApproveVoid} onSubmit={handleApproveVoidSubmit} primary={LEGACY_COLORS.primary} muted={LEGACY_COLORS.muted} border={LEGACY_COLORS.border} text={LEGACY_COLORS.text} cardBg={LEGACY_COLORS.cardBg} inputBg={LEGACY_COLORS.inputBg} isMobile={isMobile} />
      <RefundFormDialog isOpen={showRefundDialog} onClose={() => { closeRequestedOrder.current = null; setShowRefundDialog(false); }} order={selectedOrder} reason={refundReason} setReason={setRefundReason} onSubmit={handleRequestRefundSubmit} primary={LEGACY_COLORS.primary} muted={LEGACY_COLORS.muted} border={LEGACY_COLORS.border} text={LEGACY_COLORS.text} cardBg={LEGACY_COLORS.cardBg} inputBg={LEGACY_COLORS.inputBg} isMobile={isMobile} />
      <RejectRefundDialog isOpen={showRejectDialog} onClose={() => setShowRejectDialog(false)} order={orderToReject} onSubmit={handleRejectRefundSubmit} primary={LEGACY_COLORS.primary} muted={LEGACY_COLORS.muted} border={LEGACY_COLORS.border} text={LEGACY_COLORS.text} cardBg={LEGACY_COLORS.cardBg} inputBg={LEGACY_COLORS.inputBg} isMobile={isMobile} />
      <ApproveRefundDialog isOpen={showApproveDialog} onClose={() => setShowApproveDialog(false)} order={orderToApprove} onSubmit={handleApproveRefundSubmit} primary={LEGACY_COLORS.primary} muted={LEGACY_COLORS.muted} border={LEGACY_COLORS.border} text={LEGACY_COLORS.text} cardBg={LEGACY_COLORS.cardBg} inputBg={LEGACY_COLORS.inputBg} isMobile={isMobile} />

      {/* View Manager PIN: password confirmation, then the PIN */}
      {showManagerPinDialog && <ManagerPinDialog onClose={() => setShowManagerPinDialog(false)} />}
    </div>
    </CourierTrackingContext.Provider>
  );
}
