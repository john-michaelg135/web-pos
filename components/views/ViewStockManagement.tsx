"use client";

import { setUrlTab } from "@/lib/useUrlTab";
import { useState, useEffect, useMemo, useRef } from "react";
import { useSingleFlight } from "@/hooks/use-single-flight";
import { useRouter, useSearchParams } from "next/navigation";
import { LayoutGrid, List } from "lucide-react";
import { toast } from "@/lib/toast";

import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import { POS_MODULES } from "@/lib/permissions";
import { useMyLocations } from "@/lib/useMyLocations";
import { apiClient } from "@/components/module-pos/api";
import { readBranches } from "@/lib/branch-list";
import { isAbort } from "@/lib/shared-read";
import { latestRead } from "@/lib/latest-read";
import { invalidateRevisits, recallRevisit, rememberRevisit, revisitGeneration } from "@/lib/revisit-cache";
import { useRevisitRead, useRevisitScope, type Freshness } from "@/lib/useRevisitRead";
import { FreshnessNote } from "@/components/shared/FreshnessNote";
import { readItemMovements, readOpenRequestCounts, readReceiptPage, type StockReceipt } from "@/lib/stock-reads";
import { StockLevelGrid, type ParsedStock } from "@/components/module-pos/StockLevelGrid";
import { StockReceivingForm } from "@/components/module-pos/StockReceivingForm";
import { StockMovementTable } from "@/components/module-pos/StockMovementTable";
import { StockInventoryMovement } from "@/components/module-pos/StockInventoryTable";
import StockAdjustmentFormDialog, { MAX_STOCK_REQUEST_QUANTITY, signerFieldErrors, type StockLossFieldErrors, type StockLossInput } from "@/components/module-pos/StockAdjustmentFormDialog";
import {
  DISCONTINUED_MESSAGE,
  isDiscontinuedRefusal,
  newClientRequestId,
  stockRequestItemLabel,
  stockRequestKey,
  type StockRequestRecord,
} from "@/components/module-pos/StockRequestHistory";
import { StockRequestsPanel } from "@/components/module-pos/StockRequestsPanel";
import { StockRequestDetailDialog } from "@/components/module-pos/StockRequestDetailDialog";
import { RequestStockLauncher, type StockRequestDraft } from "@/components/module-pos/RequestStockLauncher";
import { TransferReceiptDialog } from "@/components/module-pos/TransferReceiptDialog";
import { CancelStockRequestDialog } from "@/components/module-pos/CancelStockRequestDialog";
import { StockLossTable, type StockLossRecord } from "@/components/module-pos/StockLossTable";
import { StockLossDetailDialog } from "@/components/module-pos/StockLossDetailDialog";
import { isManager as isManagerRole } from "@/lib/portal/roles";
import { requestLinkFrom } from "@/lib/probe-copilot";
import { DeleteConfirmDialog } from "@/components/module-pos/DeleteConfirmDialog";
import { SearchInput } from "@/components/module-pos/SearchInput";
import { CustomSelect } from "@/components/module-pos/CustomSelect";
import { useMediaQuery } from "@/components/module-pos/useMediaQuery";
import { StockLevel, StockMovement } from "@/components/module-pos/types";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { compactSubtabClass, subtabClass, subtabListClass } from "@/components/ui/subtab-styles";

import { LocationPickerBone, StockManagementSkeleton } from "@/components/shared/PageSkeleton";

type StockTab = "levels" | "receive" | "requests" | "history" | "losses";
const STOCK_TABS: readonly StockTab[] = ["levels", "receive", "requests", "history", "losses"];
const isStockTab = (value: string | null): value is StockTab => !!value && (STOCK_TABS as readonly string[]).includes(value);

// api-pos#82: the Stock History Log is paged by the server. Pages read before show again at once for a minute,
// and the pages either side are read ahead, unless a receipt is recorded first.
const HISTORY_PAGE_SIZE = 20;
const HISTORY_FRESH_MS = 60_000;
const MAX_HISTORY_PAGES = 12;
type HistoryPage = { filterKey: string; page: number; total: number; rows: StockMovement[] };
const NO_COUNTS: Record<string, number> = {};
type Branch = Awaited<ReturnType<typeof readBranches>>[number];

const historyRow = (item: StockReceipt): StockMovement => ({
  id: `M-${item.receivingId}`,
  variationId: item.variationId?.toString() || "",
  productName: item.productName || "Unknown Product",
  variationName: item.variationName || "Unknown Variation",
  quantity: item.quantityReceived || 0,
  type: "arrival",
  date: item.receivedAt || new Date().toISOString(),
  reference: item.transferId || "-",
  notes: item.notes || "",
  transferId: item.transferId || undefined,
});

export function ViewStockManagement() {
  const { user: authUser, isLoading: authLoading, canRead } = useAuth();
  const { scope, locations: myLocations, isLoading: myLocationsLoading } = useMyLocations();
  const router = useRouter();
  const [isMounted, setIsMounted] = useState(false);
  // How current the Stock Levels are, reported by the grid for the toolbar's out-of-date warning.
  const [levelsFreshness, setLevelsFreshness] = useState<Freshness | null>(null);

  // Notification links: ?tab=receive&transferId=…, ?tab=levels&locationId=…&variationId=…
  // or ?tab=requests&locationId=…&requestId=…
  const searchParams = useSearchParams();
  const linkTab = searchParams?.get("tab") ?? null;
  const activeTab = isStockTab(linkTab) ? linkTab : "levels";
  const linkTransferId = searchParams?.get("transferId") ?? "";
  const linkLocationId = Number(searchParams?.get("locationId")) || null;
  const linkVariationId = Number(searchParams?.get("variationId")) || null;
  const linkRequestId = linkTab === "requests" ? searchParams?.get("requestId")?.trim() ?? "" : "";
  // The linked request opens once the Requests list reloads, so the dialog shows IMS's decision.
  const [pendingRequestLink, setPendingRequestLink] = useState<string | null>(null);
  const [focusVariationId, setFocusVariationId] = useState<number | null>(linkTab === "levels" ? linkVariationId : null);
  // Applied while rendering when the link changes (not in an effect), so a new link opens its tab.
  const linkKey = searchParams?.toString() ?? "";
  const [appliedLink, setAppliedLink] = useState<string | null>(null);
  if (linkKey !== appliedLink) {
    setAppliedLink(linkKey);
    setPendingRequestLink(linkRequestId || null);
    if (linkTab === "levels" && linkVariationId) setFocusVariationId(linkVariationId);
  }

  // Copilot's "Open a Stock Request" (issue #46): ?tab=levels&locationId=…&variationId=…&request=N opens that item's
  // Request stock form with N filled in, once. Only for a Manager or POS Manager, and only at a branch they're
  // assigned to; it never sends anything. Anyone else just sees the item.
  const copilotLink = linkTab === "levels" && isManagerRole(authUser?.role) ? requestLinkFrom(searchParams) : null;
  const copilotKey = copilotLink ? linkKey : null;
  const [copilotHandled, setCopilotHandled] = useState<string | null>(null);
  const [fromCopilot, setFromCopilot] = useState(false);
  const copilotPending = !!copilotKey && copilotHandled !== copilotKey;

  // Only admins/owners (super users, "all" scope) may see or switch between
  // locations. Assigned staff are pinned to their own branch.
  const canSwitchLocation = scope === "all";
  const assignedLocation = myLocations.find((l) => l.isPrimary) ?? myLocations[0] ?? null;

  const [pickedLocation, setSelectedLocation] = useState("All");
  // Assigned staff are pinned to their branch, known from their scope before the branch directory arrives.
  const selectedLocation = !canSwitchLocation && assignedLocation ? assignedLocation.locationName : pickedLocation;
  // api-pos#94: the branch directory read on a visit in the last minute, for this reader. A revisit starts from it
  // (picker, switched-off branches) so assigned staff's levels don't wait for it; the directory is read again below.
  const revisitScope = useRevisitScope();
  const [keptBranches] = useState(() => recallRevisit<Branch[]>("branches", revisitScope, "all")?.value ?? null);
  const pickerBranches = (all: readonly Branch[]) => {
    // Switched-off branches drop out of the picker and the stock list.
    const active = all.filter((l) => l.isActive !== false);
    // Assigned staff: lock to their own branch only. Admins/owners: full list with an "All Locations" option.
    return !canSwitchLocation && assignedLocation
      ? active.filter((l) => Number(l.locationId) === Number(assignedLocation.locationId))
      : active;
  };
  const inactiveIds = (all: readonly Branch[]) => all.filter((l) => l.isActive === false).map((l) => Number(l.locationId));
  const [locations, setLocations] = useState<any[]>(() => (keptBranches ? pickerBranches(keptBranches) : []));
  const [inactiveLocationIds, setInactiveLocationIds] = useState<number[]>(() => (keptBranches ? inactiveIds(keptBranches) : []));
  // api-pos#92: whether the branch directory (and so each branch's active status) has answered.
  const [branchStatusKnown, setBranchStatusKnown] = useState(keptBranches !== null);
  const [stockSearch, setStockSearch] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");
  const isMobile = useMediaQuery("(max-width: 768px)");

  const [showAdjustmentDialog, setShowAdjustmentDialog] = useState(false);
  const [selectedStock, setSelectedStock] = useState<StockLevel | null>(null);
  const [adjustmentQuantity, setAdjustmentQuantity] = useState("");
  const [adjustmentReason, setAdjustmentReason] = useState("");
  const [stockRequests, setStockRequests] = useState<StockRequestRecord[]>([]);
  const [isRequestsLoading, setIsRequestsLoading] = useState(false);
  const stockRequest = useSingleFlight();
  const isSubmittingRequest = stockRequest.pending;
  // One key per request form: a double submit returns the same request instead of making a second.
  const [clientRequestId, setClientRequestId] = useState(() => newClientRequestId());
  // Requests tab, detail panel, cancel confirmation, and the open-request chips on Stock Levels.
  const [branchRequests, setBranchRequests] = useState<StockRequestRecord[]>([]);
  const [isBranchRequestsLoading, setIsBranchRequestsLoading] = useState(false);
  const [requestItemFilter, setRequestItemFilter] = useState<{ variationId: number; label: string } | null>(null);
  const [detailRequest, setDetailRequest] = useState<StockRequestRecord | null>(null);
  const [cancelTarget, setCancelTarget] = useState<StockRequestRecord | null>(null);

  // The open item's movement history, read when the item opens (api-pos#82).
  const [itemMovements, setItemMovements] = useState<StockInventoryMovement[]>([]);
  const [isItemMovementsLoading, setIsItemMovementsLoading] = useState(false);
  const itemMovementsRead = useRef<AbortController | null>(null);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [pendingArrivalData, setPendingArrivalData] = useState<{
    variationId: string;
    productName: string;
    variationName: string;
    locationId: number;
    quantity: number;
    reference: string;
    notes: string;
    transferId: number;
  } | null>(null);

  const [losses, setLosses] = useState<StockLossRecord[]>([]);
  const [isLossesLoading, setIsLossesLoading] = useState(false);
  const [viewingLoss, setViewingLoss] = useState<StockLossRecord | null>(null);
  const [viewingReceipt, setViewingReceipt] = useState<string | null>(null);

  // Managers (and the owner) record stock losses; the API enforces the same rule.
  const canRecordLoss = !!authUser && (authUser.isSuperUser || isManagerRole(authUser.role));

  const readerId = authUser?.id ?? "";

  // A low-stock link names the branch; owners switch to it once the branches have loaded
  // (assigned staff are already pinned to theirs).
  const [appliedLocationLink, setAppliedLocationLink] = useState<string | null>(null);
  if (canSwitchLocation && linkLocationId && locations.length > 0 && linkKey !== appliedLocationLink) {
    setAppliedLocationLink(linkKey);
    const linked = locations.find((l) => Number(l.locationId) === linkLocationId);
    if (linked) setSelectedLocation(linked.locationName);
  }

  // api-pos#82: the branch every read on this page is for. A number is one branch; null is every branch (owners
  // on "All Locations"); undefined means it isn't known yet, so nothing is read. A notification link that names a
  // branch waits until it has been applied. api-pos#92: assigned staff read their primary assigned branch as soon
  // as their scope answers, without waiting for the branch directory; unassigned staff read nothing.
  const pickedLocationId = selectedLocation !== "All"
    ? Number(locations.find((l) => l.locationName === selectedLocation)?.locationId) || undefined
    : undefined;
  const scopeLocationId: number | null | undefined = myLocationsLoading
    ? undefined
    : !canSwitchLocation
      ? (assignedLocation ? Number(assignedLocation.locationId) || undefined : undefined)
      : selectedLocation !== "All"
        ? pickedLocationId
        : linkLocationId && appliedLocationLink !== linkKey ? undefined : null;
  const scopeParams = scopeLocationId ? { locationId: String(scopeLocationId) } : {};

  useEffect(() => {
    if (activeTab !== "levels") setFocusVariationId(null);
  }, [activeTab]);

  // Preserve the highlighted item for this visit, but do not restore the notification filter on reload.
  // Wait for a linked branch and any Copilot request to be handled before consuming their parameters.
  useEffect(() => {
    if (linkTab !== "levels" || !linkVariationId || searchParams?.get("request")) return;
    if (canSwitchLocation && linkLocationId && appliedLocationLink !== linkKey) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("variationId") !== String(linkVariationId)) return;
    url.searchParams.delete("variationId");
    url.searchParams.delete("locationId");
    window.history.replaceState(null, "", url);
  }, [linkTab, linkVariationId, linkLocationId, linkKey, appliedLocationLink, canSwitchLocation, searchParams]);

  // api-pos#101: a newer read (another branch, a refresh) or leaving the page cancels the one under way. Only the
  // current read shows its rows or reports a failure, so an answer for the branch before never replaces this one's.
  const lossesRead = useRef(latestRead());
  const branchRequestsRead = useRef(latestRead());
  useEffect(() => {
    const losses = lossesRead.current;
    const requests = branchRequestsRead.current;
    return () => { losses.stop(); requests.stop(); };
  }, []);

  const fetchLosses = async () => {
    if (scopeLocationId === undefined) return;
    const signal = lossesRead.current.start();
    try {
      setIsLossesLoading(true);
      const { data } = await apiClient.instance.get<StockLossRecord[]>("/api-pos/inventory/adjustments/losses", { params: scopeParams, signal });
      if (!lossesRead.current.isCurrent(signal)) return;
      setLosses(Array.isArray(data) ? data : []);
    } catch (err) {
      if (!lossesRead.current.isCurrent(signal) || isAbort(err)) return;
      console.error("Failed to fetch stock losses:", err);
      toast.error("Failed to load stock losses.");
    } finally {
      if (lossesRead.current.isCurrent(signal)) setIsLossesLoading(false);
    }
  };

  const handleRecordLoss = async (loss: StockLossInput): Promise<boolean | StockLossFieldErrors> => {
    if (!selectedStock) return false;
    try {
      await apiClient.instance.post("/api-pos/inventory/adjustments/losses", {
        variationId: Number(selectedStock.variationId),
        locationId: Number(selectedStock.locationId),
        quantity: loss.quantity,
        lossReason: loss.lossReason,
        notes: loss.notes || null,
        signerName: loss.signerName,
        signature: loss.signature,
      });
      toast.success(`Recorded a stock loss of ${loss.quantity} unit${loss.quantity === 1 ? "" : "s"}.`);
      setSelectedStock({ ...selectedStock, quantity: selectedStock.quantity - loss.quantity });
      // The item's history and the levels change; Stock Losses reads again when it is opened.
      fetchItemMovements(selectedStock, true);
      invalidateRevisits(["stock-levels", "stock-request-counts"]);
      return true;
    } catch (err) {
      const data = (err as { response?: { data?: unknown } })?.response?.data;
      const fieldErrors = signerFieldErrors(data);
      if (fieldErrors) {
        toast.error("Check the signer's name and signature.");
        return fieldErrors;
      }
      const message = typeof data === "string" && data
        ? data
        : (data as { message?: string } | undefined)?.message;
      toast.error(message || "Failed to record the loss.");
      return false;
    }
  };

  // One item's movements at its branch, for the item dialog. A newer read replaces one still on its way.
  const fetchItemMovements = (stock: StockLevel, fresh = false) => {
    itemMovementsRead.current?.abort();
    const controller = new AbortController();
    itemMovementsRead.current = controller;
    setIsItemMovementsLoading(true);
    readItemMovements(Number(stock.locationId), Number(stock.variationId), { who: readerId, signal: controller.signal, fresh })
      .then((data) => {
        setItemMovements(data);
        setIsItemMovementsLoading(false);
      })
      .catch((err) => {
        if (isAbort(err)) return;
        console.error("Failed to fetch stock movements:", err);
        toast.error("Failed to load this item's movement history.");
        setIsItemMovementsLoading(false);
      });
  };
  useEffect(() => () => itemMovementsRead.current?.abort(), []);

  // ── Stock History Log: one page of receipts at a time, searched by the server (api-pos#82). ──
  const [historySearch, setHistorySearch] = useState("");
  const [debouncedHistorySearch, setDebouncedHistorySearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedHistorySearch(historySearch.trim()), 300);
    return () => clearTimeout(timer);
  }, [historySearch]);
  const historyFilterKey = JSON.stringify([scopeLocationId ?? null, debouncedHistorySearch, readerId]);
  const [historyPaging, setHistoryPaging] = useState({ filterKey: historyFilterKey, page: 1 });
  const historyPage = historyPaging.filterKey === historyFilterKey ? historyPaging.page : 1;
  const [historyLoaded, setHistoryLoaded] = useState<HistoryPage | null>(null);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  // The request last answered (or failed); loading until it is the one asked for. Rows stay during a page turn.
  const historyRequestKey = JSON.stringify([historyFilterKey, historyPage, historyRefresh]);
  const [historySettledKey, setHistorySettledKey] = useState<string | null>(null);
  const isHistoryLoading = historySettledKey !== historyRequestKey;
  const historyCache = useRef(new Map<string, { at: number; page: Promise<HistoryPage> }>());

  const readHistoryPage = (target: number): Promise<HistoryPage> => {
    const filterKey = historyFilterKey;
    const key = JSON.stringify([filterKey, target]);
    const cached = historyCache.current.get(key);
    if (cached && Date.now() - cached.at < HISTORY_FRESH_MS) return cached.page;
    const page = readReceiptPage(
      { locationId: scopeLocationId ?? null, search: debouncedHistorySearch, page: target, pageSize: HISTORY_PAGE_SIZE },
      { who: readerId },
    ).then((data): HistoryPage => {
      const result = { filterKey, page: data.page, total: data.total, rows: (data.items ?? []).map(historyRow) };
      // A page past the end comes back as the last page: keep it under that page too.
      if (data.page !== target) historyCache.current.set(JSON.stringify([filterKey, data.page]), { at: Date.now(), page: Promise.resolve(result) });
      return result;
    });
    historyCache.current.delete(key);
    historyCache.current.set(key, { at: Date.now(), page });
    page.catch(() => { if (historyCache.current.get(key)?.page === page) historyCache.current.delete(key); });
    while (historyCache.current.size > MAX_HISTORY_PAGES) historyCache.current.delete(historyCache.current.keys().next().value!);
    return page;
  };

  const historyScopeKnown = scopeLocationId !== undefined;
  useEffect(() => {
    if (activeTab !== "history" || !historyScopeKnown) return;
    let live = true;
    const requestKey = historyRequestKey;
    readHistoryPage(historyPage).then((result) => {
      if (!live) return;
      setHistoryLoaded(result);
      if (result.page !== historyPage) setHistoryPaging({ filterKey: historyFilterKey, page: result.page });
      else setHistorySettledKey(requestKey);
      // Read the neighbours ahead; a failure there only means that page is read when opened.
      const lastPage = Math.max(1, Math.ceil(result.total / HISTORY_PAGE_SIZE));
      if (result.page < lastPage) readHistoryPage(result.page + 1).catch(() => {});
      if (result.page > 1) readHistoryPage(result.page - 1).catch(() => {});
    }).catch((err) => {
      if (!live) return;
      console.error("Failed to fetch stock receiving history:", err);
      toast.error("Failed to load the stock history.");
      setHistorySettledKey(requestKey);
    });
    return () => { live = false; };
    // readHistoryPage is a plain helper; everything the read depends on is in historyRequestKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, historyRequestKey, historyScopeKnown]);

  // After a receipt: levels and history change. Pages read before are out of date.
  const refreshAfterReceipt = () => {
    historyCache.current.clear();
    setHistoryRefresh((n) => n + 1);
    invalidateRevisits(["stock-levels", "stock-request-counts"]);
  };

  // Every request at the selected branch (or all branches for owners), for the Requests tab.
  const fetchBranchRequests = async () => {
    if (scopeLocationId === undefined) return;
    const signal = branchRequestsRead.current.start();
    try {
      setIsBranchRequestsLoading(true);
      const { data } = await apiClient.instance.get<StockRequestRecord[]>("/api-pos/stock-requests", { params: scopeParams, signal });
      if (!branchRequestsRead.current.isCurrent(signal)) return;
      const list = Array.isArray(data) ? data : [];
      setBranchRequests(list);
      const linked = pendingRequestLink;
      const url = new URL(window.location.href);
      if (linked && url.searchParams.toString() === linkKey) {
        setPendingRequestLink(null);
        const found = list.find((r) => r.requestId === linked);
        if (found) {
          setDetailRequest(found);
          url.searchParams.delete("requestId");
          window.history.replaceState(null, "", url);
        } else {
          toast.error(`Stock request ${linked} isn't in this branch's list.`);
        }
      }
    } catch (err) {
      if (!branchRequestsRead.current.isCurrent(signal) || isAbort(err)) return;
      console.error("Failed to fetch stock requests:", err);
      if (new URL(window.location.href).searchParams.toString() === linkKey) setPendingRequestLink(null);
      toast.error("Failed to load stock requests.");
    } finally {
      if (branchRequestsRead.current.isCurrent(signal)) setIsBranchRequestsLoading(false);
    }
  };

  // Open requests per item, for the chips on Stock Levels: counts only, grouped by the server (api-pos#82).
  // api-pos#92: counts are kept with the branch and reader they were read for, so a slower answer for a previous
  // branch or user never shows. api-pos#94: a revisit shows recent counts at once and checks again (see the grid);
  // a request filed or cancelled here, or decided by IMS and seen on the next check, updates them.
  const counts = useRevisitRead({
    resource: "stock-request-counts",
    scope: revisitScope || readerId,
    requestKey: activeTab === "levels" && scopeLocationId !== undefined ? JSON.stringify([scopeLocationId, readerId]) : null,
    load: (signal) => readOpenRequestCounts(scopeLocationId ?? null, { who: readerId, signal, fresh: true }),
  });
  const shownRequestCounts = useMemo(() => {
    if (!counts.data) return NO_COUNTS;
    const byItem: Record<string, number> = {};
    for (const r of counts.data) byItem[stockRequestKey(r.variationId, r.locationId)] = r.count;
    return byItem;
  }, [counts.data]);

  useEffect(() => {
    setIsMounted(true);

    // A newer run (scope answered, role changed) supersedes this one.
    let cancelled = false;
    const fetchLocations = async () => {
      const generation = revisitGeneration("branches");
      try {
        const allLocations = await readBranches();
        if (cancelled) return;
        rememberRevisit("branches", revisitScope, "all", allLocations, generation);
        setInactiveLocationIds(inactiveIds(allLocations));
        setLocations(pickerBranches(allLocations));
        if (!canSwitchLocation && assignedLocation) setSelectedLocation(assignedLocation.locationName || "All");
      } catch (err) {
        if (cancelled) return;
        console.error("Failed to fetch locations:", err);
      }
      // Answered or failed: a branch's status won't arrive later. The server still checks every read.
      setBranchStatusKnown(true);
    };
    fetchLocations();
    return () => { cancelled = true; };
    // pickerBranches and inactiveIds are plain helpers of canSwitchLocation and assignedLocation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUser, canSwitchLocation, assignedLocation, revisitScope]);

  // Each tab reads its own list once the branch is known (api-pos#82). Stock Levels' levels and open-request counts
  // are read by the grid and the counts hook above (api-pos#94); nothing reads movement or receipt history until it
  // is shown.
  useEffect(() => {
    if (scopeLocationId === undefined) return;
    if (activeTab === "losses") fetchLosses();
    if (activeTab === "requests") fetchBranchRequests();
    // linkKey: a new notification link reloads even when its tab is already open.
  }, [activeTab, scopeLocationId, linkKey]);

  // This item's requests to IMS at this branch (newest first), for the Stock Inventory dialog.
  const fetchStockRequests = async (stock: StockLevel) => {
    try {
      setIsRequestsLoading(true);
      const { data } = await apiClient.instance.get<StockRequestRecord[]>("/api-pos/stock-requests", {
        params: { locationId: String(stock.locationId), variationId: String(stock.variationId) },
      });
      setStockRequests(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Failed to fetch stock requests:", err);
      setStockRequests([]);
    } finally {
      setIsRequestsLoading(false);
    }
  };

  // Runs when the linked item's stock row arrives (or doesn't).
  const handleCopilotItem = (stock: ParsedStock | null) => {
    if (!copilotLink || !copilotKey) return;
    setCopilotHandled(copilotKey);
    // Drop `request` from the address so a reload or Back doesn't open the form again; keep the item in view.
    const url = new URL(window.location.href);
    url.searchParams.delete("request");
    router.replace(`${url.pathname}?${url.searchParams.toString()}`, { scroll: false });
    const assigned = myLocations.some((l) => l.locationId === copilotLink.locationId);
    if (!stock || !assigned) {
      toast.error("That item isn't stocked at this branch.");
      return;
    }
    setFromCopilot(true);
    handleAdjustStock(stock as unknown as StockLevel, {
      quantity: Math.min(copilotLink.quantity, MAX_STOCK_REQUEST_QUANTITY),
      note: "Suggested by Copilot from the last 28 days of sales.",
    });
  };

  const refreshRequestViews = () => {
    if (selectedStock && showAdjustmentDialog) fetchStockRequests(selectedStock);
    invalidateRevisits(["stock-request-counts"]);
    if (activeTab === "requests") fetchBranchRequests();
  };

  const handleAdjustStock = (stock: StockLevel, prefill?: { quantity: number; note: string }) => {
    setSelectedStock(stock);
    setAdjustmentQuantity(prefill ? String(prefill.quantity) : "");
    setAdjustmentReason(prefill?.note ?? "");
    setClientRequestId(newClientRequestId());
    setStockRequests([]);
    setItemMovements([]);
    setShowAdjustmentDialog(true);
    fetchStockRequests(stock);
    fetchItemMovements(stock);
  };

  // "View all requests for this item": the Requests tab, narrowed to that item.
  const handleViewItemRequests = (stock: { variationId: number | string; variationName?: string; productName?: string }) => {
    setShowAdjustmentDialog(false);
    setRequestItemFilter({
      variationId: Number(stock.variationId),
      label: stockRequestItemLabel({ productName: stock.productName ?? "", variationName: stock.variationName ?? "" }),
    });
    setUrlTab("requests");
  };

  // Cancel: IMS is asked first; the request is Cancelled only once IMS confirms.
  const handleCancelRequest = async (request: StockRequestRecord, reason: string) => {
    try {
      const { data } = await apiClient.instance.put<StockRequestRecord>(
        `/api-pos/stock-requests/${encodeURIComponent(request.requestId)}/cancel`,
        { reason: reason || null },
      );
      toast.success(`Request ${request.requestId} cancelled. IMS was told.`);
      if (detailRequest?.requestId === request.requestId && data) setDetailRequest(data);
      refreshRequestViews();
      return true;
    } catch (err) {
      const body = (err as { response?: { data?: unknown } })?.response?.data;
      const message = typeof body === "string" && body ? body : (body as { message?: string } | undefined)?.message;
      toast.error(message || "Couldn't cancel the request.");
      // A 409 means IMS or POS moved on; show the current state.
      refreshRequestViews();
      return false;
    }
  };

  const openDelivery = (transferId: string) => {
    setDetailRequest(null);
    router.push(`/stock-management?tab=receive&transferId=${encodeURIComponent(transferId)}`);
  };

  // Request Stock: sent straight to IMS, which approves or rejects it (no approval in POS).
  // Both entry points (View Stock and the Stock Levels launcher) send through here.
  const sendStockRequest = async (draft: StockRequestDraft): Promise<boolean> => {
    if (isSubmittingRequest) return false;
    const qty = Number(draft.quantity);
    const notes = draft.notes.trim();
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_STOCK_REQUEST_QUANTITY) {
      toast.error(`Quantity must be a whole number from 1 to ${MAX_STOCK_REQUEST_QUANTITY}.`);
      return false;
    }
    if (!notes) { toast.error("Add a note so IMS knows why the stock is needed."); return false; }
    if (notes.length > 500) { toast.error("Notes must not exceed 500 characters."); return false; }
    if (/[<>]/.test(notes)) { toast.error("Notes cannot contain < or >."); return false; }

    if (!stockRequest.begin()) return false;
    try {
      const { data } = await apiClient.instance.post<StockRequestRecord>("/api-pos/stock-requests", {
        variationId: draft.variationId,
        locationId: draft.locationId,
        quantity: qty,
        notes,
        clientRequestId: draft.clientRequestId,
      });
      if (data?.status === "Rejected") {
        toast.error(isDiscontinuedRefusal(data)
          ? DISCONTINUED_MESSAGE
          : data.remarks ? `IMS refused the request: ${data.remarks}` : "IMS refused the request.");
      } else if (data?.status === "Sending") {
        toast.success("Saved. IMS couldn't be reached; it will be sent automatically.");
      } else {
        toast.success(data?.requestId ? `Request ${data.requestId} sent to IMS.` : "Request sent to IMS.");
      }
      refreshRequestViews();
      return true;
    } catch (err) {
      const body = (err as { response?: { data?: unknown } })?.response?.data;
      const message = typeof body === "string" && body
        ? body
        : (body as { message?: string } | undefined)?.message;
      toast.error(message || "Failed to send the stock request.");
      refreshRequestViews();
      return false;
    } finally {
      stockRequest.end();
    }
  };

  // View Stock → Request stock: the opened item at its own branch.
  const handleAdjustmentSubmit = async (): Promise<boolean> => {
    if (!selectedStock) return false;
    const sent = await sendStockRequest({
      variationId: Number(selectedStock.variationId),
      locationId: Number(selectedStock.locationId),
      quantity: adjustmentQuantity,
      notes: adjustmentReason,
      clientRequestId,
    });
    if (sent) {
      setAdjustmentQuantity("");
      setAdjustmentReason("");
      setClientRequestId(newClientRequestId());
    }
    return sent;
  };

  // Branches a request can be for: active stores and bazaars on the picker (assigned staff see only theirs).
  const requestBranches = locations
    .filter((l) => l.locationType !== "Commissary" && !inactiveLocationIds.includes(Number(l.locationId)))
    .map((l) => ({ locationId: Number(l.locationId), locationName: String(l.locationName) }));
  const canRequestStock = !!authUser && (authUser.isSuperUser || isManagerRole(authUser.role));

  const handleRecordArrival = async (data: { variationId: string; productName: string; variationName: string; locationId: number; quantity: number; reference: string; notes: string; transferId: number }) => {
    setPendingArrivalData(data);
    setShowConfirmDialog(true);
  };

  const confirmRecordArrival = async () => {
    if (!pendingArrivalData) return;
    try {
      await apiClient.apiPos.inventoryStockReceivingCreate({
        variationId: Number(pendingArrivalData.variationId),
        locationId: Number(pendingArrivalData.locationId),
        quantityReceived: pendingArrivalData.quantity,
        notes: pendingArrivalData.notes,
        transferId: pendingArrivalData.transferId,
      });
      toast.success("Stock received successfully!");
      refreshAfterReceipt();
    } catch (err) {
      console.error("Error posting arrival:", err);
      toast.error("Failed to record stock arrival.");
    } finally {
      setShowConfirmDialog(false);
      setPendingArrivalData(null);
    }
  };

  // Stock Management is a manager-level module. Read access is granted only to
  // managers/owners in br-auth; cashiers have no Stock Management permission and
  // are therefore denied here automatically.
  const hasAccess = !!authUser && canRead(POS_MODULES.STOCK_MANAGEMENT);

  useEffect(() => {
    if (!authLoading && !hasAccess) router.replace("/no-access");
  }, [authUser, authLoading, hasAccess, router]);

  // The tab being opened, so a link to Receive Stock or History doesn't flash Stock Levels.
  const locationOptions = [
    ...(canSwitchLocation ? [{ value: "All", label: "All Locations" }] : []),
    ...(!canSwitchLocation && assignedLocation && locations.length === 0
      // The pinned branch, shown before the directory answers (or if it lists the branch as off).
      ? [{ value: assignedLocation.locationName, label: assignedLocation.locationName }]
      : locations.map(loc => ({ value: loc.locationName, label: loc.locationName }))),
  ];

  if (authLoading) return <StockManagementSkeleton tab={activeTab} showBranch={canSwitchLocation} />;

  if (!hasAccess) return null;

  const historyTotal = historyLoaded?.total ?? 0;
  const historyCurrent = historyLoaded?.page ?? 1;
  const historyPages = Math.max(1, Math.ceil(historyTotal / HISTORY_PAGE_SIZE));
  const historyOffset = (historyCurrent - 1) * HISTORY_PAGE_SIZE;
  const goToHistoryPage = (target: number) => setHistoryPaging({ filterKey: historyFilterKey, page: target });
  const historyPager = historyTotal > 0 ? (
    <nav aria-label="Stock history pages" className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 dark:border-gray-700 px-4 py-3 sm:px-6">
      <span className="text-xs text-muted-foreground">
        Showing {(historyOffset + 1).toLocaleString()}–{(historyOffset + (historyLoaded?.rows.length ?? 0)).toLocaleString()} of {historyTotal.toLocaleString()}
      </span>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={historyCurrent <= 1} onClick={() => goToHistoryPage(historyCurrent - 1)}>Previous</Button>
        <Button variant="outline" size="sm" disabled={historyCurrent >= historyPages} onClick={() => goToHistoryPage(historyCurrent + 1)}>Next</Button>
      </div>
    </nav>
  ) : null;

  return (
    <div className="w-full min-h-full py-8 px-6 md:px-8 space-y-6 animate-page-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-headline-md font-bold tracking-tight text-foreground">Stock Management</h1>
          <div className="flex items-center gap-x-2 gap-y-1.5 flex-wrap">
            <p className="text-sm text-muted-foreground">
              <span className="md:hidden">Stock levels, arrivals and history.</span>
              <span className="hidden md:inline">Monitor stock levels, manage adjustments, and record new arrivals.</span>
            </p>
            <Badge variant="secondary" className="text-primary bg-primary/10 font-bold text-xs whitespace-nowrap">
              {canSwitchLocation
                ? "All Locations"
                : assignedLocation
                  ? `${assignedLocation.locationType} - ${assignedLocation.locationName}`
                  : "All Locations"}
            </Badge>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={(tab) => { setFocusVariationId(null); setUrlTab(tab); }} className="space-y-6">
        <TabsList className={subtabListClass}>
          {[
            { value: "levels", label: "Stock Levels", short: "Levels" },
            { value: "receive", label: "Receive Stock", short: "Receive" },
            { value: "requests", label: "Stock Requests", short: "Requests" },
            { value: "history", label: "Stock History Log", short: "History" },
            { value: "losses", label: "Stock Losses", short: "Losses" },
          ].map((tab) => (
            <TabsTrigger
              key={tab.value}
              value={tab.value}
              className={cn(subtabClass, compactSubtabClass)}
            >
              <span className="md:hidden">{tab.short}</span>
              <span className="hidden md:inline">{tab.label}</span>
            </TabsTrigger>
          ))}
        </TabsList>

        {/* Stock Levels */}
        <TabsContent value="levels" className="subtab-content space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 rounded-xl border border-border bg-card p-3 md:p-4">
            <SearchInput
              value={stockSearch}
              onChange={(e) => setStockSearch(e.target.value)}
              placeholder="Search product, variation or location…"
              aria-label="Search stock levels"
              maxLength={25}
              className="min-w-0 md:max-w-[320px]"
            />
            <div className="flex flex-wrap items-center gap-4 max-md:w-full">
              {/* Only when the levels may be out of date; it takes this spot so nothing below moves. */}
              {levelsFreshness && <FreshnessNote freshness={levelsFreshness} warningOnly />}
              <div className="flex items-center gap-2 max-md:w-full">
                <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider max-md:sr-only">Location:</span>
                {/* Until the branches answer (and hold the chosen one), a placeholder the size of the picker, not "Select...". */}
                {branchStatusKnown && locationOptions.some((o) => o.value === selectedLocation) ? (
                  <CustomSelect
                    compact
                    fitLongest
                    aria-label="Location"
                    value={selectedLocation}
                    onChange={setSelectedLocation}
                    disabled={!canSwitchLocation}
                    options={locationOptions}
                  />
                ) : (
                  <LocationPickerBone />
                )}
              </div>
              <div className="hidden md:flex items-center border border-border rounded-lg p-1 bg-muted/50">
                <Button variant={viewMode === "grid" ? "secondary" : "ghost"} size="icon" className="h-8 w-8" onClick={() => setViewMode("grid")} title="Grid View">
                  <LayoutGrid className="h-4 w-4" />
                </Button>
                <Button variant={viewMode === "table" ? "secondary" : "ghost"} size="icon" className="h-8 w-8" onClick={() => setViewMode("table")} title="Table View">
                  <List className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
          {focusVariationId != null && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 px-4 py-2.5 text-sm">
              <span className="text-foreground">{fromCopilot ? "Showing the item Copilot suggested." : "Showing the item from your notification."}</span>
              <Button variant="outline" size="sm" onClick={() => { setFocusVariationId(null); setSelectedLocation("All"); router.replace("/stock-management?tab=levels"); }}>
                Show all items
              </Button>
            </div>
          )}
          <StockLevelGrid onFreshness={setLevelsFreshness} locationId={scopeLocationId} readerId={readerId} searchQuery={stockSearch} selectedLocation={selectedLocation} viewMode={viewMode} onAdjustStock={handleAdjustStock} canSwitchLocation={canSwitchLocation} hiddenLocationIds={inactiveLocationIds} focusVariationId={focusVariationId} openRequestCounts={shownRequestCounts} onViewRequests={handleViewItemRequests}
            holdRows={!canSwitchLocation && !branchStatusKnown}
            openOnLoad={copilotPending && copilotLink && !myLocationsLoading ? { locationId: copilotLink.locationId, variationId: copilotLink.variationId } : null}
            onOpenOnLoad={handleCopilotItem} />
          {canRequestStock && (
            <RequestStockLauncher
              branches={requestBranches}
              fixedLocationId={scopeLocationId ?? null}
              onSubmit={sendStockRequest}
            />
          )}
        </TabsContent>

        {/* Receive Stock */}
        <TabsContent value="receive" className="subtab-content space-y-4">
          <StockReceivingForm
            initialSearch={linkTab === "receive" ? linkTransferId : undefined}
            onSuccess={handleRecordArrival}
            onReceived={refreshAfterReceipt}
          />
        </TabsContent>

        {/* Stock Requests */}
        <TabsContent value="requests" className="subtab-content space-y-4">
          <StockRequestsPanel
            requests={branchRequests}
            isLoading={isBranchRequestsLoading}
            onRefresh={fetchBranchRequests}
            onSelect={setDetailRequest}
            showBranch={selectedLocation === "All"}
            itemFilter={requestItemFilter}
            onClearItemFilter={() => setRequestItemFilter(null)}
          />
        </TabsContent>

        {/* Stock History Log */}
        <TabsContent value="history" className="subtab-content space-y-4">
          <StockMovementTable
            movements={historyLoaded?.rows ?? []}
            isLoading={isHistoryLoading || !historyLoaded}
            onOpenReceipt={setViewingReceipt}
            search={historySearch}
            onSearchChange={setHistorySearch}
            footer={historyPager}
          />
          <TransferReceiptDialog transferId={viewingReceipt} onClose={() => setViewingReceipt(null)} />
        </TabsContent>

        {/* Stock Losses */}
        <TabsContent value="losses" className="subtab-content space-y-4">
          <div>
            <h2 className="text-lg font-bold text-foreground">Stock Losses</h2>
            <p className="text-sm text-muted-foreground">
              Stock written off as unsellable: expired, damaged or mishandled items.
              {canRecordLoss ? " To record one, open an item in Stock Levels and choose Record loss." : ""}
            </p>
          </div>
          <StockLossTable
            losses={losses}
            isLoading={isLossesLoading}
            onRefresh={fetchLosses}
            showBranch={selectedLocation === "All"}
            onView={setViewingLoss}
          />
          <StockLossDetailDialog loss={viewingLoss} onClose={() => setViewingLoss(null)} />
        </TabsContent>
      </Tabs>

      {/* Dialogs */}
      <StockAdjustmentFormDialog
        isOpen={showAdjustmentDialog}
        onClose={() => setShowAdjustmentDialog(false)}
        stock={selectedStock}
        quantity={adjustmentQuantity}
        setQuantity={setAdjustmentQuantity}
        reason={adjustmentReason}
        setReason={setAdjustmentReason}
        onSubmit={handleAdjustmentSubmit}
        primary="#5b2a86"
        muted="#667085"
        border="#e4e7ec"
        text="#101828"
        cardBg="#ffffff"
        inputBg="#ffffff"
        isMobile={isMobile}
        movements={itemMovements}
        isMovementsLoading={isItemMovementsLoading}
        onRecordLoss={canRecordLoss ? handleRecordLoss : undefined}
        requests={stockRequests}
        isRequestsLoading={isRequestsLoading}
        isSubmittingRequest={isSubmittingRequest}
        onCancelRequest={setCancelTarget}
        onViewAllRequests={selectedStock ? () => handleViewItemRequests(selectedStock) : undefined}
      />

      <StockRequestDetailDialog
        request={detailRequest}
        loadingRequestId={pendingRequestLink}
        onClose={() => {
          setDetailRequest(null);
          if (pendingRequestLink) {
            setPendingRequestLink(null);
            const url = new URL(window.location.href);
            if (url.searchParams.toString() === linkKey) {
              url.searchParams.delete("requestId");
              window.history.replaceState(null, "", url);
            }
          }
        }}
        onConfirmCancel={handleCancelRequest}
        onOpenDelivery={openDelivery}
      />

      <CancelStockRequestDialog
        request={cancelTarget}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancelRequest}
      />

      <DeleteConfirmDialog
        isOpen={showConfirmDialog}
        onClose={() => { setShowConfirmDialog(false); setPendingArrivalData(null); }}
        onConfirm={confirmRecordArrival}
        title="Confirm Stock Arrival"
        message={`Are you sure you want to record the arrival of ${pendingArrivalData?.quantity} units for "${pendingArrivalData?.productName} (${pendingArrivalData?.variationName})"?`}
        confirmVariant="brand"
      />
    </div>
  );
}

export default ViewStockManagement;
