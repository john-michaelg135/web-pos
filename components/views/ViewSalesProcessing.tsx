"use client";

import Link from "next/link";
import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import axios from "axios";
import {
  Plus,
  Minus,
  Trash2,
  Package,
  FileText,
  ChevronDown,
  Check,
  Calendar,
} from "lucide-react";
import { apiClient } from "@/components/module-pos/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { toast } from "@/lib/toast";
import { renderVariationBadges } from "@/components/module-pos/utils";
import { useAuth } from "@/context/AuthContext";
import { POS_MODULES } from "@/lib/permissions";
import { useMyLocations } from "@/lib/useMyLocations";
import { pickRegisterBranch, readRegisterBranch, saveRegisterBranch } from "@/lib/registerBranch";
import { DeleteConfirmDialog } from "@/components/module-pos/DeleteConfirmDialog";
import { TransactionSummaryDialog } from "@/components/module-pos/TransactionSummaryDialog";
import { CustomSelect } from "@/components/module-pos/CustomSelect";
import { LocationSelects } from "@/components/module-pos/LocationSelects";
import { useMediaQuery } from "@/components/module-pos/useMediaQuery";
import PwdFormModal from "@/components/module-pos/PwdFormModal";
import {
  apiMessage,
  changedQuote,
  idNumberError,
  peso2,
  quoteSeniorPwd,
  type SeniorPwdIdType,
  type SeniorPwdQuote,
} from "@/components/module-pos/seniorPwdDiscount";
import StartingCashGate from "@/components/module-pos/StartingCashGate";
import { GcashWalletCheckFields, useGcashWalletCheck } from "@/components/module-pos/GcashWalletCheck";
import { gcashRefusalOf, type GcashEvidence, type GcashRefusal } from "@/components/module-pos/gcashReference";
import { cn } from "@/lib/utils";
import { useSingleFlight } from "@/hooks/use-single-flight";
import { isManager, isSuperUser } from "@/lib/portal/roles";

import { ProductCatalogSkeleton, SalesProcessingSkeleton } from "@/components/shared/PageSkeleton";

const defaultProductImage = "/images/product/default-pos-item-image.png";

function ProductThumbnail({ src }: { src?: string }) {
  return <img src={src || defaultProductImage} alt="" className="block h-full w-full min-w-0 object-contain"
    onError={(event) => { event.currentTarget.src = defaultProductImage; }} />;
}

type Product = {
  image?: string;
  id: string;
  name: string;
  variation: string;
  price: number;
  stock: number;
  category: string;
  /** False when no selling price is set yet; shown but can't be sold. */
  hasPrice: boolean;
};

type CartItem = Product & { quantity: number };


const mockProducts: Product[] = [];

const normalizeDetails = (str: string) => str.replace(/\s+/g, " ").trim();

const getVariationWeightKg = (variationName: string): number | null => {
  // Mirrors the API: volume sizes (e.g. "301 ML") count 1 mL as 1 g, so 1 L = 1 kg.
  const match = variationName.match(/(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l)\b/i);
  if (!match) return null;
  const value = Number(match[1].replace(",", "."));
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = match[2].toLowerCase();
  return unit === "kg" || unit === "l" ? value : value / 1000;
};

const configuredMinimumKg = process.env.NEXT_PUBLIC_INSTITUTIONAL_MIN_WEIGHT_KG?.trim() ?? "";
// Until api-pos answers: the deployment's value. Issue #164: api-pos then sends the minimum saved on
// Manage → Settings → Orders, the same one it checks the order against.
const defaultInstitutionalWeightKg =
  /^\d+$/.test(configuredMinimumKg) && Number(configuredMinimumKg) > 0 && Number(configuredMinimumKg) <= 2147483647
    ? Number(configuredMinimumKg)
    : 20;

/** The minimum api-pos enforces now (issue #164); the deployment's value if it can't be read. */
function useInstitutionalMinimumKg(): number {
  const [kg, setKg] = useState(defaultInstitutionalWeightKg);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api-pos/order-entry/institutional-minimum", { cache: "no-store", credentials: "same-origin", signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { minimumKg?: unknown } | null) => {
        if (typeof body?.minimumKg === "number" && Number.isInteger(body.minimumKg) && body.minimumKg > 0) setKg(body.minimumKg);
      })
      .catch(() => { /* keep the deployment's value; api-pos still checks the order */ });
    return () => controller.abort();
  }, []);
  return kg;
}

export default function ViewSalesProcessing() {
  const minimumInstitutionalWeightKg = useInstitutionalMinimumKg();
  const { user: authUser, isLoading: authLoading, canRead } = useAuth();
  const { scope, locations: myLocations, isLoading: locationsLoading } = useMyLocations();
  const router = useRouter();
  const [isMounted, setIsMounted] = useState(false);
  // True once today's starting cash is recorded. Selling is blocked until then.
  const [startingCashDeclared, setStartingCashDeclared] = useState(false);
  const [shiftClosed, setShiftClosed] = useState(false);
  // The owner doesn't ring up sales, so selling is locked for them.
  const ownerOnly = isSuperUser(authUser?.role);
  // Managers and the owner see items with no price yet (to know what to price); cashiers don't.
  const canSeeUnset = isManager(authUser?.role) || isSuperUser(authUser?.role);
  const salesLocked = shiftClosed || ownerOnly;
  const [products, setProducts] = useState<Product[]>(mockProducts);
  // False until the first product-grid response (or failure), so the catalog shows a skeleton, not a blank panel.
  const [productsLoaded, setProductsLoaded] = useState(false);
  const [locationName, setLocationName] = useState<string>("");
  const [locationType, setLocationType] = useState<string>("");

  // Resolve the branch this page operates on. Assigned staff sell at the register's branch: their
  // primary (or first) branch unless they picked another of theirs on this device, as a manager
  // covering another branch's register does (issue #42). Super users ("all" scope) fall back to
  // the default branch since they aren't tied to a single location.
  const [registerBranchId, setRegisterBranchId] = useState<number | null>(null);
  // Issue #79: the saved register is only readable after mount. Until it is read the page doesn't
  // know its branch, so nothing branch-specific is fetched (it used to load the primary branch's
  // grid first and then the register's).
  const [registerRead, setRegisterRead] = useState(false);
  useEffect(() => {
    setRegisterBranchId(readRegisterBranch());
    setRegisterRead(true);
  }, []);
  const assignedLocation = useMemo(
    () => pickRegisterBranch(myLocations, registerBranchId),
    [myLocations, registerBranchId]
  );
  const canPickBranch = scope === "assigned" && myLocations.length > 1;
  const effectiveLocationId =
    scope === "assigned" && assignedLocation ? assignedLocation.locationId : 1;

  // Wait for the location scope and the saved register so the first grid request is for the
  // register's branch, not the fallback branch (id 1) or the primary branch.
  const branchResolved = !locationsLoading && registerRead;
  const canSell = !authLoading && !!authUser && canRead(POS_MODULES.SALES_PROCESSING);

  useEffect(() => {
    if (!canSell || !branchResolved) return;
    setIsMounted(true);
    // Issue #79: a register change drops the previous branch's prices and stock straight away, and
    // an answer that arrives after the branch changed again is ignored (and its request cancelled).
    let current = true;
    const request = new AbortController();
    setProducts([]);
    setProductsLoaded(false);
    const fetchProducts = async () => {
      try {
        // Unpriced items are only shown to those who price them, so cashiers don't ask for them.
        const params = new URLSearchParams({ locationId: String(effectiveLocationId) });
        if (canSeeUnset) params.set("includeUnpriced", "true");
        params.set("_t", String(Date.now()));

        // withCredentials omitted on purpose: api-pos uses Bearer auth, not the
        // NextAuth cookie. Sending the large session cookie here causes HTTP 431
        // for cashier accounts with big tokens.
        const response = await axios.get(`/api-pos/order-entry/product-grid?${params}`, { signal: request.signal });
        if (!current) return;

        if (response.data) {
          const data = response.data;
          const mapped = data.map((p: any) => ({
            id: p.variationId?.toString() || "0",
            name: p.productName || "Unknown",
            image: p.productImage,
            variation: p.variationName || "Unknown",
            price: Number(p.price) || 0,
            stock: Number(p.stockQuantity) || 0,
            category: p.productCategory || "Uncategorized",
            hasPrice: p.hasPrice !== false,
          }));
          setProducts(mapped);
        } else {
          setProducts([]);
        }
      } catch (err) {
        if (!current || axios.isCancel(err)) return;
        console.error("Error fetching products:", err);
      }
      setProductsLoaded(true);
    };

    const fetchLocationInfo = async () => {
      // Prefer the assigned-location details we already have from the scope
      // hook so the badge reflects the user's branch without another lookup.
      if (scope === "assigned" && assignedLocation) {
        setLocationName(assignedLocation.locationName || "");
        setLocationType(assignedLocation.locationType || "");
        return;
      }
      try {
        const { data } = await apiClient.apiPos.locationsList();
        const matched = data.find(l => Number(l.locationId) === Number(effectiveLocationId));
        if (current && matched) {
          setLocationName(matched.locationName || "");
          setLocationType(matched.locationType || "");
        }
      } catch (err) {
        console.error("Error fetching location info:", err);
      }
    };

    fetchProducts();
    fetchLocationInfo();
    return () => {
      current = false;
      request.abort();
    };
  }, [canSell, branchResolved, scope, assignedLocation, effectiveLocationId, canSeeUnset]);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [itemToRemove, setItemToRemove] = useState<{ id: string; name: string } | null>(null);

  const confirmRemoveItem = () => {
    if (itemToRemove) {
      setCart((prev) => prev.filter((i) => i.id !== itemToRemove.id));
      setItemToRemove(null);
    }
  };

  const [showClearCartConfirm, setShowClearCartConfirm] = useState(false);
  const confirmClearCart = () => {
    setCart([]);
    setShowClearCartConfirm(false);
  };

  const [institutionalSelected, setInstitutionalSelected] = useState(false);
  const [isPreOrder, setIsPreOrder] = useState(false);
  const [notes, setNotes] = useState("");
  const [street, setStreet] = useState("");
  const [barangay, setBarangay] = useState("");
  const [city, setCity] = useState("");
  const [province, setProvince] = useState("");
  const [zipCode, setZipCode] = useState("");

  const [isOrg, setIsOrg] = useState(false);
  const [orgName, setOrgName] = useState("");
  const [contactFirstName, setContactFirstName] = useState("");
  const [contactMiddleName, setContactMiddleName] = useState("");
  const [contactLastName, setContactLastName] = useState("");
  const [contactSuffix, setContactSuffix] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [contactNumber, setContactNumber] = useState("");
  const [showOrderTypeDropdown, setShowOrderTypeDropdown] = useState(false);
  const [showInstitutionalModal, setShowInstitutionalModal] = useState(false);

  const orderTypeDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        orderTypeDropdownRef.current &&
        !orderTypeDropdownRef.current.contains(event.target as Node)
      ) {
        setShowOrderTypeDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  const [paymentMethod, setPaymentMethod] = useState<"cash" | "gcash">("cash");
  // Institutional + GCash only: customer pays a 50% downpayment now, balance later.
  const [isPartialPayment, setIsPartialPayment] = useState(false);
  // In-store cash only: the customer lets the store keep the change. No change is handed back;
  // api-pos records the amount as other income and counts it in the shift's expected cash.
  const [keepChange, setKeepChange] = useState(false);
  const [showGcashConfirm, setShowGcashConfirm] = useState(false);
  const [showCheckoutDialog, setShowCheckoutDialog] = useState(false);
  const [amountPaid, setAmountPaid] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  // US-6 & US-7: Discounts & Vouchers
  const [isSeniorPWD, setIsSeniorPWD] = useState(false);
  const [showPwdModal, setShowPwdModal] = useState(false);
  // Issue #17: the configured rule, priced by api-pos on one unit the cashier picks.
  const [pwdIdType, setPwdIdType] = useState<SeniorPwdIdType>("Senior");
  const [pwdVariationId, setPwdVariationId] = useState<number | null>(null);
  const [pwdQuote, setPwdQuote] = useState<{ key: string; quote: SeniorPwdQuote | null; error: string | null } | null>(null);
  // One id per checkout attempt, so a retried submit can't make (or charge) a second sale.
  const checkoutRequestId = useRef<string | null>(null);
  // The same id as state, for the GCash receipt picker (it is bound to this attempt).
  const [checkoutAttempt, setCheckoutAttempt] = useState<string | null>(null);
  const startCheckoutAttempt = (id: string | null) => {
    checkoutRequestId.current = id;
    setCheckoutAttempt(id);
  };
  // Issue #28: the GCash wallet check needs the transfer's reference and receipt, tied to this attempt.
  // One sale request at a time, cash or GCash (api-pos issue #66).
  const sale = useSingleFlight();
  const confirmingGcash = sale.pending;
  const gcashCheck = useGcashWalletCheck({
    active: showGcashConfirm && showCheckoutDialog,
    attemptId: checkoutAttempt ?? undefined,
  });
  const [idNumber, setIdNumber] = useState("");
  const [pwdFirstName, setPwdFirstName] = useState("");
  const [pwdMiddleName, setPwdMiddleName] = useState("");
  const [pwdLastName, setPwdLastName] = useState("");
  const [pwdSuffix, setPwdSuffix] = useState("");
  const [pwdCustomerName, setPwdCustomerName] = useState("");
  const [pwdStreet, setPwdStreet] = useState("");
  const [pwdBarangay, setPwdBarangay] = useState("");
  const [pwdCity, setPwdCity] = useState("");
  const [pwdProvince, setPwdProvince] = useState("");
  const [pwdZipCode, setPwdZipCode] = useState("");
  // api-pos#98: the last sale the server confirmed, for its provisional transaction summary (not a BIR invoice).
  const [lastSale, setLastSale] = useState<{ orderId: number; orderNumber: string } | null>(null);
  const [showSummary, setShowSummary] = useState(false);

  const isMobile = useMediaQuery("(max-width: 768px)");
  const [showMobileCart, setShowMobileCart] = useState(false);
  const [catalogView, setCatalogView] = useState<"grid" | "list">("grid");
  const handleStartingCashChange = useCallback((declared: boolean, isClosed: boolean) => {
    if (isClosed) {
      setShowCheckoutDialog(false);
      setShowInstitutionalModal(false);
      setShowPwdModal(false);
      setShowMobileCart(false);
      setItemToRemove(null);
    }
    setStartingCashDeclared(declared);
    setShiftClosed(isClosed);
  }, []);

  const addToCart = (product: Product) => {
    if (shiftClosed) {
      toast.error("This shift has ended. Sales are disabled.");
      return;
    }
    if (!product.hasPrice) {
      toast.error("This item has no price yet. Set it in Product Management first.");
      return;
    }
    if (product.stock === 0) {
      toast.error("Alert: There are no more stocks left.");
      return;
    }
    setCart((prev) => {
      const existing = prev.find((i) => i.id === product.id);
      if (existing) {
        return prev.map((i) =>
          i.id === product.id
            ? { ...i, quantity: Math.min((Number(i.quantity) || 0) + 1, product.stock) }
            : i,
        );
      }
      return [...prev, { ...product, quantity: 1 }];
    });
  };

  const updateQuantity = (id: string, delta: number) => {
    const item = cart.find(i => i.id === id);
    if (!item) return;
    const currentQty = typeof item.quantity === "number" ? item.quantity : 1;
    if (currentQty === 1 && delta === -1) {
      setItemToRemove({ id: item.id, name: item.name });
      return;
    }

    setCart((prev) =>
      prev.map((item) => {
        if (item.id === id) {
          const currentQty = typeof item.quantity === "number" ? item.quantity : 1;
          const q = Math.max(1, Math.min(currentQty + delta, item.stock));
          return { ...item, quantity: q };
        }
        return item;
      }),
    );
  };

  const handleQuantityChange = (id: string, valStr: string, stock: number) => {
    const clean = valStr.replace(/\D/g, "");
    if (clean === "") {
      setCart((prev) =>
        prev.map((item) => (item.id === id ? { ...item, quantity: "" as any } : item))
      );
      return;
    }
    const val = parseInt(clean, 10);
    if (val === 0) {
      setCart((prev) =>
        prev.map((item) => (item.id === id ? { ...item, quantity: 0 } : item))
      );
      return;
    }
    const clamped = Math.min(val, stock);
    setCart((prev) =>
      prev.map((item) => (item.id === id ? { ...item, quantity: clamped } : item))
    );
  };

  const handleQuantityBlur = (id: string, currentQty: any, stock: number) => {
    if (currentQty === "" || currentQty === 0 || isNaN(currentQty)) {
      setCart((prev) =>
        prev.map((item) => (item.id === id ? { ...item, quantity: 1 } : item))
      );
    }
  };

  const removeFromCart = (id: string) => {
    const item = cart.find((i) => i.id === id);
    if (item) setItemToRemove({ id: item.id, name: item.name });
  };

  const subtotal = cart.reduce((sum, item) => sum + item.price * (Number(item.quantity) || 0), 0);
  const institutionalWeightKg = useMemo(
    () => cart.reduce((sum, item) => {
      const packageWeightKg = getVariationWeightKg(item.variation);
      const packageWeightMg = Math.round((packageWeightKg ?? 0) * 1_000_000);
      return sum + packageWeightMg * (Number(item.quantity) || 0);
    }, 0) / 1_000_000,
    [cart]
  );
  const isInstitutional = institutionalSelected || (!isPreOrder && institutionalWeightKg >= minimumInstitutionalWeightKg);

  // Issue #17: the Senior/PWD preview comes from api-pos, which prices the saved sale the same way.
  const pwdItems = useMemo(
    () => cart.map((item) => ({ variationId: Number(item.id), quantity: Number(item.quantity) || 0 })).filter((i) => i.quantity > 0),
    [cart],
  );
  // The chosen unit, while it is still in the cart; otherwise api-pos picks the highest-priced one.
  const chosenPwdVariation = pwdVariationId !== null && pwdItems.some((i) => i.variationId === pwdVariationId) ? pwdVariationId : null;
  // In-store sales only: institutional orders are priced without it.
  const seniorApplies = isSeniorPWD && !isInstitutional;
  const pwdQuoteKey = seniorApplies
    ? JSON.stringify([effectiveLocationId, idNumber.trim(), pwdIdType, chosenPwdVariation, pwdItems])
    : null;
  const [pwdQuoteRetry, setPwdQuoteRetry] = useState(0);
  useEffect(() => {
    if (!pwdQuoteKey || pwdItems.length === 0) return;
    let active = true;
    const timer = setTimeout(() => {
      quoteSeniorPwd({
        locationId: effectiveLocationId ? Number(effectiveLocationId) : null,
        seniorPwdId: idNumber.trim(),
        seniorPwdType: pwdIdType,
        seniorPwdVariationId: chosenPwdVariation,
        items: pwdItems,
      }).then(
        (quote) => { if (active) setPwdQuote({ key: pwdQuoteKey, quote, error: null }); },
        (err) => {
          if (active) setPwdQuote({ key: pwdQuoteKey, quote: null, error: apiMessage(err, "The Senior/PWD discount could not be checked.") });
        },
      );
    }, 250);
    return () => { active = false; clearTimeout(timer); };
    // pwdQuoteKey covers the inputs; pwdQuoteRetry re-asks after a failure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pwdQuoteKey, pwdQuoteRetry]);

  const currentPwdQuote = pwdQuoteKey && pwdQuote?.key === pwdQuoteKey ? pwdQuote : null;
  const seniorQuote = currentPwdQuote?.quote ?? null;
  const seniorQuoteError = currentPwdQuote?.error ?? null;
  const seniorQuoteLoading = seniorApplies && pwdItems.length > 0 && !currentPwdQuote;
  const pwdDiscountedItem = seniorQuote ? cart.find((i) => Number(i.id) === seniorQuote.variationId) : undefined;

  const vatAmount = subtotal * 0.12;
  const discountAmount = seniorApplies ? seniorQuote?.discount ?? 0 : 0;
  const total = seniorApplies && seniorQuote ? seniorQuote.total : subtotal;

  const clearSeniorPwd = () => {
    setIsSeniorPWD(false);
    setIdNumber("");
    setPwdFirstName("");
    setPwdMiddleName("");
    setPwdLastName("");
    setPwdSuffix("");
    setPwdCustomerName("");
    setPwdStreet("");
    setPwdBarangay("");
    setPwdCity("");
    setPwdProvince("");
    setPwdZipCode("");
    setPwdVariationId(null);
    setPwdQuote(null);
  };

  /** The Senior/PWD lines under the subtotal: what was taken off which unit, and what is left of the allowance. */
  const renderSeniorPwdLines = (size: "compact" | "full") => {
    const small = size === "compact";
    const row = small ? "flex justify-between text-[10px] font-bold uppercase mb-1" : "flex justify-between text-sm";
    const note = small ? "text-[10px] text-muted-foreground mb-1" : "text-xs text-muted-foreground";
    if (seniorQuoteLoading) return <p className={note}>Checking the Senior/PWD discount…</p>;
    if (seniorQuoteError) {
      return (
        <p role="alert" className={cn(note, "text-destructive")}>
          {seniorQuoteError}{" "}
          <button type="button" className="underline font-semibold" onClick={() => setPwdQuoteRetry((n) => n + 1)}>Retry</button>
          {" "}or remove the discount.
        </p>
      );
    }
    if (!seniorQuote) return null;
    return (
      <>
        <div className={cn(row, "text-destructive")}>
          <span>Senior/PWD discount{pwdDiscountedItem ? ` · 1 × ${pwdDiscountedItem.name}` : ""}</span>
          <span>- {peso2(seniorQuote.discount)}</span>
        </div>
        {seniorQuote.reductionMessage && (
          <p role="status" className={cn(note, "text-amber-700 dark:text-amber-400")}>{seniorQuote.reductionMessage}</p>
        )}
      </>
    );
  };

  const validate = () => {
    let hasInvalidQty = false;
    const sanitizedCart = cart.map((item) => {
      if ((item.quantity as any) === "" || item.quantity === 0 || isNaN(Number(item.quantity))) {
        hasInvalidQty = true;
        return { ...item, quantity: 1 };
      }
      return item;
    });
    if (hasInvalidQty) {
      setCart(sanitizedCart);
    }

    const newErrors: Record<string, string> = {};
    if (isInstitutional) {
      if (institutionalWeightKg < minimumInstitutionalWeightKg) {
        newErrors.institutionalWeight = `Institutional orders require at least ${minimumInstitutionalWeightKg} kg. Current order: ${institutionalWeightKg.toFixed(3).replace(/\.?0+$/, "")} kg.`;
      }
      const resolvedContact = isOrg ? normalizeDetails(orgName).trim() : normalizeDetails(contactPerson).trim();
      const normStreet = normalizeDetails(street);
      const normBarangay = normalizeDetails(barangay);
      const normCity = normalizeDetails(city);
      const normProvince = normalizeDetails(province);

      if (isOrg) {
        setOrgName(resolvedContact);
      }
      setContactPerson(resolvedContact);
      setStreet(normStreet);
      setBarangay(normBarangay);
      setCity(normCity);
      setProvince(normProvince);

      if (!resolvedContact) {
        newErrors.contactPerson = isOrg ? "Please input Organization Name" : "Please input Contact Name";
      }
      if (!contactNumber.trim()) {
        newErrors.contactNumber = "Please enter Contact Number.";
      }
      if (!normStreet.trim()) {
        newErrors.street = "Please input Street";
      }
      if (!normBarangay.trim()) {
        newErrors.barangay = "Please input Barangay";
      }
      if (!normCity.trim()) {
        newErrors.city = "Please input City";
      }
      if (!normProvince.trim()) {
        newErrors.province = "Please input Province";
      }
      if (!zipCode.trim()) {
        newErrors.zipCode = "Please input Zip Code";
      } else if (!/^\d{4}$/.test(zipCode.trim())) {
        newErrors.zipCode = "Zip Code must be a 4-digit number";
      }
      if (!notes.trim()) {
        newErrors.notes = "Please input Notes / Customization";
      }
    }
    if (isSeniorPWD) {
      const idError = idNumberError(pwdIdType, idNumber);
      if (idError) newErrors.idNumber = idError;
      if (!pwdFirstName.trim()) newErrors.pwdFirstName = "Required";
      if (!pwdLastName.trim()) newErrors.pwdLastName = "Required";
      if (!pwdStreet.trim()) newErrors.pwdStreet = "Please input Street";
      if (!pwdBarangay.trim()) newErrors.pwdBarangay = "Please input Barangay";
      if (!pwdCity.trim()) newErrors.pwdCity = "Please input City";
      if (!pwdProvince.trim()) newErrors.pwdProvince = "Please input Province";
      if (!pwdZipCode.trim()) newErrors.pwdZipCode = "Please input Zip Code";
      else if (!/^\d{4}$/.test(pwdZipCode.trim())) newErrors.pwdZipCode = "Zip Code must be 4 digits";
    }
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleCheckout = () => {
    if (shiftClosed) {
      toast.error("This shift has ended. Sales are disabled.");
      return;
    }
    if (!startingCashDeclared) {
      toast.error("Enter your starting cash before selling.");
      return;
    }
    if (cart.length === 0 || total <= 0) {
      toast.error("Error: There is no product item selected.");
      return;
    }
    if (seniorApplies && !seniorQuote) {
      toast.error(seniorQuoteError
        ? `${seniorQuoteError} Remove the Senior/PWD discount or try again.`
        : "Checking the Senior/PWD discount… try again in a moment.");
      return;
    }
    if (validate()) {
      // Each sale starts with an empty Amount Paid, not the last customer's cash.
      setAmountPaid("");
      startCheckoutAttempt(crypto.randomUUID());
      setShowCheckoutDialog(true);
    } else {
      if (isInstitutional) {
        const hasInstitutionalErrors =
          !contactPerson.trim() ||
          !contactNumber.trim() ||
          !street.trim() ||
          !barangay.trim() ||
          !city.trim() ||
          !province.trim() ||
          !zipCode.trim() ||
          !/^\d{4}$/.test(zipCode.trim()) ||
          !notes.trim();
        if (hasInstitutionalErrors) {
          setShowInstitutionalModal(true);
        }
      }
    }
  };

  const isGcashDownpayment = paymentMethod === "gcash" && isInstitutional && isPartialPayment;
  const cashChange = Math.max(0, (parseFloat(amountPaid) || 0) - total);
  // Only a walk-in cash sale with change to give can keep it.
  const isKeepingChange = keepChange && !isInstitutional && paymentMethod === "cash" && cashChange > 0;
  const gcashAmountDue = isGcashDownpayment ? Math.round(total * 50) / 100 : total;

  // Outcome for the GCash prompt: keep it open with the input to fix, or close it.
  type SaleOutcome = { ok: true } | { ok: false; refusal?: GcashRefusal; closePrompt?: boolean };

  const confirmSale = async (gcash?: GcashEvidence): Promise<SaleOutcome> => {
    if (shiftClosed) {
      toast.error("This shift has ended. Sales are disabled.");
      return { ok: false, closePrompt: true };
    }
    if (cart.length === 0 || total <= 0) {
      toast.error("Error: There is no product item selected.");
      return { ok: false, closePrompt: true };
    }

    if (paymentMethod === "cash") {
      const parsedAmount = parseFloat(amountPaid) || 0;
      if (amountPaid.trim() === "" || parsedAmount < total) {
        toast.error("Error: Amount paid is not enough.");
        return { ok: false };
      }
    }
    if (paymentMethod === "gcash" && !gcash) {
      // Never recorded without a checked reference and an uploaded receipt.
      return { ok: false };
    }

    try {
      const payload = {
        cart,
        subtotal,
        vatAmount,
        discountAmount,
        total,
        paymentMethod,
        isInstitutional,
        isPreOrder,
        customerDetails: isInstitutional
          ? {
              notes,
              street,
              barangay,
              city,
              province,
              zipCode,
              contactPerson: isOrg
                ? (orgName.trim() || contactPerson)
                : ([contactFirstName, contactMiddleName, contactLastName, contactSuffix].filter(Boolean).join(" ") || contactPerson),
              contactNumber,
            }
          : null,
      };

      const deductStocks = () => {
        setProducts(prev => prev.map(p => {
          const cartItem = cart.find(c => c.id === p.id);
          if (cartItem) {
            return { ...p, stock: Math.max(0, p.stock - (Number(cartItem.quantity) || 0)) };
          }
          return p;
        }));
      };

      let orderId = `ORD-${String(Math.floor(Math.random() * 9000) + 1000)}`;
      // The server's id for the confirmed sale; the summary is offered only when it is known.
      let confirmedOrderId: number | null = null;
      try {
        const items = cart.map(item => ({
          variationId: Number(item.id),
          quantity: Number(item.quantity) || 1
        }));

        // Stamp the order with the branch this cashier is assigned to (same
        // location driving the product grid/badge), not the fallback branch.
        const locationIdVal = effectiveLocationId;
        if (isInstitutional) {
          const resolvedContact = isOrg
            ? (orgName.trim() || contactPerson)
            : ([contactFirstName, contactMiddleName, contactLastName, contactSuffix].filter(Boolean).join(" ") || contactPerson);
          const { data: response } = await (apiClient.apiPos.orderEntryOrdersInstitutionalCreate as any)({
            locationId: locationIdVal,
            deliveryAddress: `${street}, ${barangay}, ${city}, ${province} ${zipCode}`,
            contactPerson: resolvedContact,
            customVariationNotes: notes,
            paymentMethod: paymentMethod === "cash" ? "Cash" : "GCash",
            isPartialPayment: isGcashDownpayment,
            clientRequestId: checkoutRequestId.current,
            gcashReference: gcash?.gcashReference ?? null,
            gcashReceiptReference: gcash?.gcashReceiptReference ?? null,
            submittedBy: 1,
            items: items,
            amountTendered: paymentMethod === "cash" && amountPaid.trim() !== "" ? parseFloat(amountPaid) : null,
            changeAmount: paymentMethod === "cash" && amountPaid.trim() !== "" ? Math.max(0, parseFloat(amountPaid) - total) : null,
          });
          if (response && response.orderNumber) orderId = response.orderNumber;
          if (response && Number.isInteger(Number(response.orderId))) confirmedOrderId = Number(response.orderId);
        } else {
          const { data: response } = await (apiClient.apiPos.orderEntryOrdersCreate as any)({
            orderType: "Store",
            locationId: locationIdVal,
            submittedBy: 1,
            paymentMethod: paymentMethod === "cash" ? "Cash" : "GCash",
            applyPwdDiscount: isSeniorPWD,
            // The server prices the discount itself; it refuses (409) if this total no longer matches.
            seniorPwdType: isSeniorPWD ? pwdIdType : null,
            seniorPwdVariationId: isSeniorPWD ? seniorQuote?.variationId ?? null : null,
            expectedTotal: total,
            clientRequestId: checkoutRequestId.current,
            gcashReference: gcash?.gcashReference ?? null,
            gcashReceiptReference: gcash?.gcashReceiptReference ?? null,
            items: items,
            amountTendered: !isInstitutional && paymentMethod === "cash" && amountPaid.trim() !== "" ? parseFloat(amountPaid) : null,
            changeAmount: !isInstitutional && paymentMethod === "cash" && amountPaid.trim() !== "" ? (isKeepingChange ? 0 : Math.max(0, parseFloat(amountPaid) - total)) : null,
            keepChange: isKeepingChange,
            seniorPwdId: isSeniorPWD ? idNumber : null,
            seniorPwdName: isSeniorPWD ? [pwdFirstName, pwdMiddleName, pwdLastName, pwdSuffix].filter(Boolean).join(" ") : null,
            seniorPwdStreet: isSeniorPWD ? pwdStreet : null,
            seniorPwdBarangay: isSeniorPWD ? pwdBarangay : null,
            seniorPwdCity: isSeniorPWD ? pwdCity : null,
            seniorPwdProvince: isSeniorPWD ? pwdProvince : null,
            seniorPwdZipCode: isSeniorPWD ? pwdZipCode : null
          });
          if (response && response.orderNumber) orderId = response.orderNumber;
          if (response && Number.isInteger(Number(response.orderId))) confirmedOrderId = Number(response.orderId);

          if (isPreOrder && response) {
            await apiClient.apiPos.orderEntryOrdersPreorderUpdate(Number(response.orderId), { isPreorder: true });
          }
        }
      } catch (err: unknown) {
        console.error("Checkout failed:", err);
        const moved = changedQuote(err);
        if (moved) {
          // Show the new total and let the cashier confirm it with the customer; nothing was charged.
          setPwdQuote({ key: pwdQuoteKey ?? "", quote: moved.quote, error: null });
          startCheckoutAttempt(crypto.randomUUID());
          toast.error(moved.message);
          return { ok: false, closePrompt: true };
        }
        const data = axios.isAxiosError(err) ? err.response?.data : undefined;
        // A GCash refusal names the input to fix; the prompt stays open with the rest kept.
        const refusal = paymentMethod === "gcash" ? gcashRefusalOf(data) : null;
        if (refusal?.field) return { ok: false, refusal };
        const message =
          (typeof data === "string" && data.trim()) ||
          (typeof data?.message === "string" && data.message) ||
          "The sale could not be submitted. Please try again.";
        if (message.toLowerCase().includes("shift has ended")) {
          setShiftClosed(true);
        }
        toast.error(message);
        return { ok: false, refusal: refusal ?? undefined };
      }

      const confirmedSale = confirmedOrderId != null && confirmedOrderId > 0 ? { orderId: confirmedOrderId, orderNumber: orderId } : null;
      setLastSale(confirmedSale);
      const peso = (n: number) => `₱${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      const tendered = paymentMethod === "cash" && amountPaid.trim() !== "" ? parseFloat(amountPaid) : null;
      toast.success(
        {
          title: `${orderId} completed`,
          meta: `Total ${peso(total)} · ${paymentMethod === "cash" ? "Cash" : "GCash"}`,
          // Cash sales: the change to hand back (the total is already in the line above), or that it was kept.
          details: tendered != null
            ? [isKeepingChange
                ? { label: "Change kept by the store", value: peso(cashChange), tone: "positive" as const }
                : { label: "Change", value: peso(Math.max(0, tendered - total)), tone: "positive" as const }]
            : undefined,
          note: confirmedSale ? (
            <button
              type="button"
              className="text-xs font-semibold text-primary underline underline-offset-2"
              onClick={() => setShowSummary(true)}
            >
              View transaction summary
            </button>
          ) : undefined,
        },
        { duration: 5000 },
      );
      deductStocks();
      setCart([]);
      setNotes("");
      setStreet("");
      setBarangay("");
      setCity("");
      setProvince("");
      setZipCode("");
      setIsOrg(false);
      setOrgName("");
      setContactFirstName("");
      setContactMiddleName("");
      setContactLastName("");
      setContactSuffix("");
      setContactPerson("");
      setContactNumber("");
      setInstitutionalSelected(false);
      setIsPartialPayment(false);
      setKeepChange(false);
      setAmountPaid("");
      setIsPreOrder(false);
      clearSeniorPwd();
      startCheckoutAttempt(null);
      setShowCheckoutDialog(false);
      return { ok: true };
    } catch (error) {
      console.error("Checkout failed:", error);
      toast.error("The sale could not be completed. Please try again.");
      return { ok: false };
    }
  };

  // GCash prompt: record the sale only with the checked reference and the uploaded receipt.
  const confirmGcashSale = async () => {
    const evidence = gcashCheck.evidence();
    if (!evidence) return;
    const outcome = await sale.run(() => confirmSale(evidence));
    if (!outcome) return;
    if (outcome.ok || outcome.closePrompt) setShowGcashConfirm(false);
    else if (outcome.refusal) gcashCheck.applyRefusal(outcome.refusal);
  };


  // Institutional weight / details bar and pre-order banner, pinned under the cart header.
  const renderOrderModePanel = (isPreOrder || isInstitutional) ? (
    <div className="flex flex-col gap-2">
            {isInstitutional && (
              // Extended bar: |weight indicator|   |Add details|
              <div className="flex items-stretch gap-2">
                <div
                  className={cn(
                    "flex-1 min-w-0 flex items-center rounded-lg border px-3 h-9 text-[11px] font-bold whitespace-nowrap",
                    institutionalWeightKg >= minimumInstitutionalWeightKg
                      ? "border-emerald-500/30 bg-emerald-500/5 text-emerald-700"
                      : "border-amber-500/30 bg-amber-500/5 text-amber-700"
                  )}
                >
                  {institutionalWeightKg.toFixed(3).replace(/\.?0+$/, "")} kg / {minimumInstitutionalWeightKg} kg min
                </div>
                <button
                  type="button"
                  onClick={() => setShowInstitutionalModal(true)}
                  title={contactPerson ? `${isOrg ? "Organization" : "Contact"}: ${contactPerson}${contactNumber ? ` · ${contactNumber}` : ""}` : undefined}
                  className="flex-1 min-w-0 flex items-center justify-center gap-1.5 rounded-lg border border-primary/20 bg-primary/10 hover:bg-primary/20 px-3 h-9 text-xs font-bold text-primary cursor-pointer transition-colors"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{contactPerson ? contactPerson : "Add Details"}</span>
                </button>
              </div>
            )}

            {isPreOrder && (
              <div className="p-3 bg-primary/5 border border-primary/10 rounded-2xl flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-background flex items-center justify-center shadow-sm">
                  <Calendar className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <p className="text-[10px] font-bold text-primary uppercase tracking-widest m-0">Pre-order Mode</p>
                  <p className="text-xs font-bold text-muted-foreground mt-0.5 m-0">Upfront Payment Required</p>
                </div>
              </div>
            )}
    </div>
  ) : null;

  const renderCart = (
    <Card className={cn("shadow-none border-border overflow-hidden flex flex-col", isMobile ? "h-full rounded-none rounded-t-3xl" : "rounded-2xl h-full min-h-0")}>
      {/* Cart Header */}
      <CardHeader className={cn("flex flex-row items-center justify-between border-b border-border bg-muted/50 px-4 py-3 shrink-0", isMobile && "px-4 py-3")}>
        <h2 className="text-title-lg font-bold text-foreground">Cart</h2>
        <div className="flex items-center gap-2">

          {/* Clear Cart */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowClearCartConfirm(true)}
            disabled={cart.length === 0}
            title="Clear cart"
            aria-label="Clear cart"
            className="gap-1.5 rounded-lg text-xs font-semibold"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </Button>

          {/* Order Type Dropdown (fixed width so switching labels doesn't resize it) */}
          <div ref={orderTypeDropdownRef} className="relative">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowOrderTypeDropdown(!showOrderTypeDropdown)}
              className="w-[124px] justify-between gap-1.5 rounded-lg text-xs font-semibold"
            >
              {isPreOrder ? "Pre-order" : isInstitutional ? "Institutional" : "Walk-in"}
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            </Button>
            {showOrderTypeDropdown && (
              <div className="absolute top-full right-0 mt-1.5 bg-card border border-border rounded-xl shadow-lg z-[1000] min-w-[160px] overflow-hidden p-1">
                {/* Same look as CustomSelect: selected row tinted, check on the right. */}
                {([
                  { label: "Walk-in", selected: !isInstitutional && !isPreOrder, institutional: false },
                  { label: "Institutional", selected: isInstitutional, institutional: true },
                ] as const).map((opt) => (
                  <button
                    key={opt.label}
                    onClick={() => {
                      setInstitutionalSelected(opt.institutional);
                      setIsPreOrder(false);
                      setShowOrderTypeDropdown(false);
                    }}
                    className={cn(
                      "w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs font-medium text-foreground border-none cursor-pointer transition-colors",
                      opt.selected ? "bg-primary/10" : "bg-transparent hover:bg-muted"
                    )}
                  >
                    {opt.label}
                    {opt.selected && <Check className="h-3.5 w-3.5 text-primary shrink-0" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </CardHeader>

      {/* Cart body. The empty state is centered on this whole area (not just the
          list below the order-mode panel) so it doesn't jump when the panel appears. */}
      <div className="relative flex flex-col flex-1 min-h-0">
        {/* Order Mode Info Panel — pinned above the scrolling cart list */}
        {renderOrderModePanel && (
          <div className={cn("shrink-0 border-b border-border/40 bg-muted/30", isMobile ? "p-3" : "p-4")}>
            {renderOrderModePanel}
          </div>
        )}

      <div className={cn("flex flex-col flex-1 min-h-0 overflow-y-auto custom-scrollbar")}>
        {/* Cart Items */}
        <div className={cn(isMobile ? "p-3" : "p-4")}>
          {cart.length === 0 ? null : (
            <div className="flex flex-col gap-2.5">
              {cart.map((item) => (
                <div key={item.id} className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-xl overflow-hidden bg-input border border-border flex items-center justify-center text-xl shrink-0">
                    <ProductThumbnail src={item.image} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold m-0 text-foreground">{item.name}</p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                      {renderVariationBadges(item.variation, "hsl(var(--muted-foreground))", "hsl(var(--border))", "hsl(var(--input))", true)}
                      <p className="text-[11px] text-muted-foreground font-bold m-0">₱{item.price}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="icon"
                      className="h-7 w-7 rounded-lg"
                      onClick={() => updateQuantity(item.id, -1)}
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </Button>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={item.quantity}
                      onChange={(e) => handleQuantityChange(item.id, e.target.value, item.stock)}
                      onBlur={() => handleQuantityBlur(item.id, item.quantity, item.stock)}
                      className="w-9 h-7 rounded-lg border border-border bg-background text-foreground text-xs font-bold text-center outline-none"
                    />
                    <Button
                      variant="secondary"
                      size="icon"
                      className="h-7 w-7 rounded-lg"
                      onClick={() => updateQuantity(item.id, 1)}
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 rounded-lg text-destructive hover:text-destructive hover:bg-destructive/10"
                      onClick={() => removeFromCart(item.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

        {cart.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="text-center py-6">
              <div className="w-20 h-20 rounded-3xl bg-muted/50 border border-border/30 flex items-center justify-center mx-auto mb-4">
                <Package className="h-8 w-8 text-muted-foreground/20" />
              </div>
              <h3 className="text-xs font-bold uppercase tracking-[0.2em] text-foreground/25">Cart is empty</h3>
            </div>
          </div>
        )}
      </div>

      {/* Cart Footer */}
      <div className={cn("border-t border-border bg-muted/30 flex flex-col gap-2 shrink-0", isMobile ? "p-3" : "px-4 py-2.5")}>
        {/* Senior/PWD (issue #17): the configured rule on one unit, after the cashier checks the ID */}
        {!isInstitutional && (
        <div className="flex items-center justify-between px-3 h-9 rounded-lg border border-border bg-card">
          <span className="text-xs font-bold text-foreground">Senior/PWD</span>
          <div className="flex items-center gap-2">
            {isSeniorPWD && (
              <button
                onClick={() => {
                  clearSeniorPwd();
                  setErrors(prev => {
                    const { idNumber, pwdFirstName, pwdLastName, pwdStreet, pwdBarangay, pwdCity, pwdProvince, pwdZipCode, ...rest } = prev;
                    return rest;
                  });
                }}
                className="px-2 py-1 rounded-lg border-none bg-transparent text-destructive text-xs font-bold cursor-pointer"
              >
                Remove
              </button>
            )}
            <Button
              size="sm"
              variant={isSeniorPWD ? "outline" : "default"}
              disabled={salesLocked}
              className={cn(
                "text-xs font-semibold rounded-md h-7 px-3 shadow-none text-primary bg-primary/10 hover:bg-primary/20",
                isSeniorPWD && "border-primary/20"
              )}
              onClick={() => setShowPwdModal(true)}
            >
              {isSeniorPWD ? "Applied" : "Apply"}
            </Button>
          </div>
        </div>
        )}

        {seniorApplies && cart.length > 1 && (
          <div className="flex items-center justify-between gap-2 px-3 text-xs">
            <span id="senior-pwd-item-label" className="font-semibold text-muted-foreground shrink-0">Discount one</span>
            <CustomSelect
              aria-label="Item that gets the Senior/PWD discount"
              value={String(seniorQuote?.variationId ?? pwdVariationId ?? "")}
              onChange={(v) => setPwdVariationId(Number(v))}
              disabled={salesLocked}
              placeholder="Choose an item"
              style={{ flex: 1, minWidth: 0 }}
              options={cart.map((item) => ({
                value: String(Number(item.id)),
                label: `${item.name}${item.variation?.includes("|") ? ` · ${item.variation.split("|").slice(1).join(" ")}` : ""} (${peso2(item.price)})`,
              }))}
            />
          </div>
        )}

        {/* Totals */}
        <div>
          <div className="flex justify-between text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground/60 mb-1">
            <span>Subtotal</span>
            <span className="text-foreground">₱{subtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
          {seniorApplies && renderSeniorPwdLines("compact")}
          <div className="flex justify-between items-center mt-1">
            <span className="text-sm font-bold text-foreground">Total Price</span>
            <span className="text-xl font-bold text-primary">₱{total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
          </div>
        </div>

        {lastSale && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-1.5">
            <span className="min-w-0 truncate text-xs text-muted-foreground">
              Last sale <span className="font-semibold text-foreground">{lastSale.orderNumber}</span>
            </span>
            <button
              type="button"
              onClick={() => setShowSummary(true)}
              className="shrink-0 text-xs font-semibold text-primary hover:underline"
            >
              View transaction summary
            </button>
          </div>
        )}
        {isMobile && <Button variant="outline" onClick={() => setShowMobileCart(false)}>Cancel</Button>}
        <Button
          disabled={cart.length === 0 || salesLocked || (isInstitutional && institutionalWeightKg < minimumInstitutionalWeightKg)}
          onClick={handleCheckout}
          className="w-full h-10 rounded-xl text-sm font-bold uppercase tracking-[0.1em]"
        >
          {shiftClosed ? "Shift Over" : "Complete Sale"}
        </Button>
      </div>
    </Card>
  );

  const hasAccess = !!authUser && canRead(POS_MODULES.SALES_PROCESSING);

  useEffect(() => {
    if (!authLoading && !hasAccess) {
      router.replace("/no-access");
    }
  }, [authUser, authLoading, hasAccess, router]);

  if (authLoading) return <SalesProcessingSkeleton />;

  if (!hasAccess) {
    return null;
  }

  // Still waiting on the branch scope before products load: keep the skeleton up, not a blank page.
  if (!isMounted) return <SalesProcessingSkeleton />;

  return (
    <div className={cn(
      "w-full pt-8 px-6 md:px-8 space-y-6 animate-page-in",
      isMobile ? "min-h-full pb-28" : "pb-8 flex flex-col h-[calc(100vh-4rem)]"
    )}>
      {/* Header */}
      <div className="shrink-0 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
        <h1 className="text-headline-md font-bold tracking-tight text-foreground">Sales Processing</h1>
        <div className="mt-1 text-sm text-muted-foreground flex items-center gap-2">
          <span>Process walk-in and institutional orders</span>
          {canPickBranch && assignedLocation ? (
            <select
              aria-label="Register branch"
              title={cart.length > 0 ? "Finish or clear the current sale before changing branch." : "The branch whose drawer this register uses"}
              value={assignedLocation.locationId}
              disabled={cart.length > 0}
              onChange={(event) => {
                const next = Number(event.target.value);
                saveRegisterBranch(next);
                setRegisterBranchId(next);
              }}
              className="rounded-full border-0 bg-primary/10 px-2.5 py-0.5 text-xs font-bold text-primary focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-70"
            >
              {myLocations.map((l) => (
                <option key={l.locationId} value={l.locationId}>
                  {l.locationType ? `${l.locationType} - ${l.locationName}` : l.locationName}
                </option>
              ))}
            </select>
          ) : (
          <Badge variant="secondary" className="text-primary bg-primary/10 font-bold text-xs whitespace-nowrap">
            {scope === "all"
              ? "All Locations"
              : locationType && locationName
                ? `${locationType} - ${locationName}`
                : "Store"}
          </Badge>
          )}
        </div>
        </div>
        {/* Starting cash summary and End Shift, top-right. The owner doesn't run a cash drawer, so
            there's none for them. Wait for the branch: before it loads the page falls back to
            branch 1, and checking that one showed cashiers of other branches no starting cash. */}
        {!ownerOnly && branchResolved && <StartingCashGate locationId={effectiveLocationId} onChange={handleStartingCashChange} />}
      </div>

      {ownerOnly && (
        <div className="shrink-0 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-foreground">
          Sales are rung up by cashiers and managers, so selling is turned off for the owner. Open{" "}
          <Link href="/probe" className="font-semibold text-primary hover:underline">Probe</Link> for sales and stock insights.
        </div>
      )}

      <div
        inert={salesLocked}
        className={cn(
        "flex-1 min-h-0 grid gap-6",
        isMobile ? "grid-cols-1 pb-28" : "grid-cols-[1fr_420px]",
        salesLocked && "pointer-events-none select-none opacity-50 grayscale"
      )}>
        {/* Product Catalog */}
        <Card className={cn("shadow-none border-border overflow-hidden rounded-2xl", !isMobile && "flex flex-col min-h-0")}>
          <CardHeader className={cn("border-b border-border flex flex-row items-center justify-between shrink-0", isMobile ? "px-3.5 py-3" : "px-5 py-4")}>
            <h2 className={cn("font-bold", isMobile ? "text-lg" : "text-xl")}>Product Catalog</h2>
            <div className="flex items-center bg-muted rounded-lg p-1">
              <button
                onClick={() => setCatalogView("grid")}
                className={cn(
                  "p-1.5 rounded-md transition-colors",
                  catalogView === "grid" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" />
                </svg>
              </button>
              <button
                onClick={() => setCatalogView("list")}
                className={cn(
                  "p-1.5 rounded-md transition-colors",
                  catalogView === "list" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><line x1="3" y1="6" x2="3.01" y2="6" /><line x1="3" y1="12" x2="3.01" y2="12" /><line x1="3" y1="18" x2="3.01" y2="18" />
                </svg>
              </button>
            </div>
          </CardHeader>
          {/* Stable gutter: the scrollbar always takes its space, so the card grid (and its skeleton) never changes column count. */}
          <CardContent className={cn(isMobile ? "p-3" : "p-5", !isMobile && "flex-1 min-h-0 overflow-y-auto custom-scrollbar [scrollbar-gutter:stable]")}>
            {!productsLoaded ? (
              <ProductCatalogSkeleton view={catalogView} isMobile={isMobile} />
            ) : (
              // Priced items under "Ube Products"; items with no price yet under "Unset Price",
              // shown to managers and the owner only (cashiers can't sell or price them).
              [
                { label: "Ube Products", items: products.filter((p) => p.hasPrice) },
                { label: "Unset Price", items: canSeeUnset ? products.filter((p) => !p.hasPrice) : [] },
              ]
                .filter((group) => group.items.length > 0 || group.label === "Ube Products")
                .map((group) => (
                  <div key={group.label} className={cn(isMobile ? "mb-5" : "mb-7")}>
                    <div className={cn("flex items-center gap-4", isMobile ? "mb-3" : "mb-4")}>
                      <h3 className="text-[11px] font-bold uppercase tracking-[0.2em] text-muted-foreground/60">{group.label}</h3>
                      <div className="h-px flex-1 bg-gradient-to-r from-border to-transparent" />
                    </div>
                    {catalogView === "grid" ? (
                      <div className={cn("grid grid-cols-1", isMobile ? "gap-3" : "gap-4")}>
                        {group.items.map((product) => (
                          <ProductCard key={product.id} product={product} onAdd={() => addToCart(product)} isMobile={isMobile} />
                        ))}
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {group.items.map((product) => (
                          <ProductRow key={product.id} product={product} onAdd={() => addToCart(product)} />
                        ))}
                      </div>
                    )}
                  </div>
                ))
            )}
          </CardContent>
        </Card>

        {/* Desktop Shopping Cart */}
        {!isMobile && (
          <div className="flex flex-col min-h-0">
            {renderCart}
          </div>
        )}
      </div>

      {/* Mobile Floating Cart Button */}
      {isMobile && !showMobileCart && (
        <div
          onClick={() => !salesLocked && setShowMobileCart(true)}
          className={cn(
            "fixed bottom-20 left-4 right-4 bg-primary text-primary-foreground px-6 py-4 rounded-[20px] flex justify-between items-center shadow-2xl z-40 cursor-pointer",
            salesLocked && "pointer-events-none opacity-50 grayscale"
          )}
        >
          <div className="flex items-center gap-4">
            <div className="relative mr-2">
              <Package className="h-6 w-6" />
              {cart.length > 0 && (
                <div className="absolute -top-2 -right-3 bg-destructive text-destructive-foreground text-[10px] font-bold w-[18px] h-[18px] rounded-full flex items-center justify-center border-2 border-primary">
                  {cart.reduce((s, i) => s + (Number(i.quantity) || 0), 0)}
                </div>
              )}
            </div>
            <span className="font-bold text-[15px]">View Cart</span>
          </div>
          <span className="text-lg font-bold">₱{total.toLocaleString()}</span>
        </div>
      )}

      {/* Mobile Cart Modal */}
      {isMobile && showMobileCart && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[9999] flex items-end animate-in fade-in duration-300">
          <div
            inert={salesLocked}
            className={cn("w-full h-[85vh] flex flex-col", salesLocked && "pointer-events-none opacity-50 grayscale")}
          >
            {renderCart}
          </div>
        </div>
      )}

      <DeleteConfirmDialog
        isOpen={!!itemToRemove}
        onClose={() => setItemToRemove(null)}
        onConfirm={confirmRemoveItem}
        title="Remove Item"
        message={`Are you sure you want to remove ${itemToRemove?.name || "this item"} from the cart?`}
      />

      <DeleteConfirmDialog
        isOpen={showClearCartConfirm}
        onClose={() => setShowClearCartConfirm(false)}
        onConfirm={confirmClearCart}
        title="Clear Cart"
        message="Are you sure you want to remove all items from the cart?"
      />

      {/* Checkout Dialog */}
      {showCheckoutDialog && !salesLocked && typeof document !== "undefined" && createPortal(
        <>
          <div
            onClick={() => { if (!sale.pending) setShowCheckoutDialog(false); }}
            style={{ position: "fixed", inset: 0, zIndex: 99998, backgroundColor: "rgba(0, 0, 0, 0.6)" }}
          />
          <div
            style={{
              position: "fixed",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              zIndex: 99999,
              width: "100%",
              maxWidth: 860,
              maxHeight: "90vh",
              backgroundColor: "#ffffff",
              borderRadius: "var(--modal-top-radius, 1rem) var(--modal-top-radius, 1rem) var(--modal-bottom-radius, 1rem) var(--modal-bottom-radius, 1rem)",
              boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            {/* Header */}
            <div style={{ padding: "16px 24px", borderBottom: "1px solid #e4e4e7", flexShrink: 0 }}>
              <div className="flex items-center justify-between gap-3">
                <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0, color: "#18181b" }}>
                  {isPreOrder ? "Complete Pre-order" : "Confirm Sale"}
                </h2>
              </div>
            </div>

            {/* Body */}
            <div className="px-5 py-4 sm:px-6 sm:py-5 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="min-w-0">
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">
                    Items Summary
                  </h3>
                  <div className="flex flex-col gap-3 max-h-60 overflow-y-auto pr-1">
                    {cart.map((item) => (
                      <div key={item.id} className="flex justify-between items-center text-sm">
                        <div className="flex-1 min-w-0 pr-4">
                          <p className="font-bold m-0 text-foreground break-words">{item.name}</p>
                          <div className="flex flex-col gap-1 mt-1">
                            {renderVariationBadges(item.variation, "hsl(var(--muted-foreground))", "hsl(var(--border))", "hsl(var(--input))", false)}
                            <p className="text-xs text-muted-foreground font-bold uppercase m-0">Qty: {item.quantity}</p>
                          </div>
                        </div>
                        <span className="font-bold text-foreground shrink-0">₱{(item.price * (Number(item.quantity) || 0)).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-4 min-w-0">
                  {isInstitutional && (
                    <div className="p-4 bg-muted border border-border rounded-xl text-sm min-w-0">
                      <p className="text-xs font-bold text-primary uppercase tracking-widest mb-2">Delivery & Contact Details</p>
                      <div className="flex flex-col gap-1 text-foreground/80 min-w-0 break-words [overflow-wrap:anywhere]">
                        <p className="m-0"><strong>Name / Org:</strong> {contactPerson}</p>
                        {contactNumber && <p className="m-0"><strong>Contact Number:</strong> {contactNumber}</p>}
                        <p className="m-0"><strong>Address:</strong> {street}, {barangay}, {city}, {province} {zipCode}</p>
                        {notes && <p className="m-0"><strong>Notes:</strong> {notes}</p>}
                      </div>
                    </div>
                  )}

                  <div>
                    <Label>Payment Method</Label>
                    <div className="grid grid-cols-2 gap-3 mt-2">
                      <button
                        type="button"
                        onClick={() => { setPaymentMethod("cash"); setIsPartialPayment(false); }}
                        aria-label="Cash"
                        className={cn(
                          "flex items-center justify-center p-3 rounded-xl border-2 transition-colors",
                          paymentMethod === "cash"
                            ? "border-foreground bg-foreground/5"
                            : "border-border hover:border-muted-foreground/30"
                        )}
                      >
                        <Image src="/images/brand/cash-logo.png" alt="Cash" width={610} height={195} className="h-6 w-auto" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentMethod("gcash")}
                        aria-label="GCash"
                        className={cn(
                          "flex items-center justify-center p-3 rounded-xl border-2 transition-colors",
                          paymentMethod === "gcash"
                            ? "border-foreground bg-foreground/5"
                            : "border-border hover:border-muted-foreground/30"
                        )}
                      >
                        <Image src="/images/brand/gcash-logo.png" alt="GCash" width={558} height={143} className="h-7 w-auto" />
                      </button>
                    </div>
                  </div>

                  {seniorApplies && (
                    <div className="flex flex-col gap-2 border-t border-border pt-4 mt-2">
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Subtotal</span>
                        <span className="font-semibold text-foreground">{peso2(subtotal)}</span>
                      </div>
                      {renderSeniorPwdLines("full")}
                    </div>
                  )}

                  <div className="flex justify-between items-end border-t border-border pt-4 mt-2">
                    <span className="text-base font-bold text-foreground">Total Price</span>
                    <span className="text-2xl font-bold text-foreground">₱{total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>

                  {paymentMethod === "gcash" && (
                    <div className="flex flex-col gap-3 border-t border-border pt-4 mt-2">
                      {isInstitutional && (
                        <label htmlFor="gcashPartialPayment" className="flex items-start gap-3 p-3 rounded-xl border border-border bg-muted/40 cursor-pointer">
                          <input
                            type="checkbox"
                            id="gcashPartialPayment"
                            checked={isPartialPayment}
                            onChange={(e) => setIsPartialPayment(e.target.checked)}
                            className="w-4 h-4 mt-0.5 cursor-pointer accent-foreground rounded border-border"
                          />
                          <span className="flex flex-col gap-0.5">
                            <span className="text-sm font-bold text-foreground">Partial payment (50% downpayment)</span>
                            <span className="text-xs text-muted-foreground">
                              The order stays in Active until the remaining balance is confirmed in the GCash wallet.
                            </span>
                          </span>
                        </label>
                      )}
                      <div className="flex justify-between items-end">
                        <span className="text-sm font-bold text-muted-foreground uppercase tracking-wider">
                          {isGcashDownpayment ? "Downpayment (50%)" : "Amount via GCash"}
                        </span>
                        <span className="text-xl font-bold text-foreground">₱{gcashAmountDue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                      </div>
                      {isGcashDownpayment && (
                        <div className="flex justify-between text-sm">
                          <span className="text-muted-foreground">Remaining balance</span>
                          <span className="font-semibold text-destructive">₱{(total - gcashAmountDue).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {paymentMethod === "cash" && (
                    <div className="flex flex-col gap-3 border-t border-border pt-4 mt-2">
                      <div className="flex justify-between items-start text-sm">
                        <span className="font-semibold text-foreground/80 mt-1.5">Amount Paid</span>
                        <div className="flex flex-col items-end gap-1">
                          <div className="flex items-center gap-2">
                            <span className={cn("font-bold", amountPaid.trim() !== "" && (parseFloat(amountPaid) || 0) < total ? "text-destructive" : "text-muted-foreground")}>₱</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              className={cn(
                                "w-28 px-3 py-1.5 text-right font-semibold border rounded-lg focus:outline-none focus:ring-2 transition-colors",
                                amountPaid.trim() !== "" && (parseFloat(amountPaid) || 0) < total
                                  ? "border-destructive bg-destructive/5 text-destructive focus:ring-destructive"
                                  : "border-border bg-background text-foreground focus:ring-ring focus:border-ring"
                              )}
                              placeholder="0.00"
                              value={amountPaid}
                              onChange={(e) => {
                                const val = e.target.value.replace(/[^0-9.]/g, "");
                                if ((val.match(/\./g) || []).length > 1) return;
                                setAmountPaid(val);
                              }}
                            />
                          </div>
                          {amountPaid.trim() !== "" && (parseFloat(amountPaid) || 0) < total && (
                            <span className="text-xs font-semibold text-destructive">Insufficient amount</span>
                          )}
                        </div>
                      </div>
                      <div className="flex justify-between items-end pt-1">
                        <span className="text-sm font-bold text-muted-foreground uppercase tracking-wider">Change</span>
                        <span className="text-xl font-bold text-foreground">
                          ₱{(isKeepingChange ? 0 : cashChange).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                      {!isInstitutional && (
                        <label
                          htmlFor="cashKeepChange"
                          className={cn(
                            "flex items-start gap-3 p-3 rounded-xl border border-border bg-muted/40",
                            cashChange > 0 ? "cursor-pointer" : "cursor-not-allowed opacity-60"
                          )}
                        >
                          <input
                            type="checkbox"
                            id="cashKeepChange"
                            checked={isKeepingChange}
                            disabled={cashChange <= 0}
                            onChange={(e) => setKeepChange(e.target.checked)}
                            className="w-4 h-4 mt-0.5 cursor-pointer accent-foreground rounded border-border disabled:cursor-not-allowed"
                          />
                          <span className="flex flex-col gap-0.5">
                            <span className="text-sm font-bold text-foreground">
                              Keep change{isKeepingChange ? ` (₱${cashChange.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})` : ""}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              The customer lets the store keep the change. No change is given; it stays in the drawer and is recorded as other income.
                            </span>
                          </span>
                        </label>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div
              style={{
                padding: "12px 24px",
                borderTop: "1px solid #e4e4e7",
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                backgroundColor: "#fafafa",
                borderRadius: "0 0 var(--modal-bottom-radius, 1rem) var(--modal-bottom-radius, 1rem)",
                flexShrink: 0,
              }}
            >
              <Button variant="outline" disabled={sale.pending} onClick={() => setShowCheckoutDialog(false)}>Cancel</Button>
              <Button
                disabled={sale.pending}
                aria-busy={sale.pending}
                onClick={() => {
                  // Every GCash sale is checked against the company wallet before it is recorded.
                  if (paymentMethod === "gcash") {
                    setShowGcashConfirm(true);
                    return;
                  }
                  void sale.run(() => confirmSale());
                }}
              >
                {sale.pending && paymentMethod !== "gcash" ? "Confirming…" : isPreOrder ? "Process" : "Confirm"}
              </Button>
            </div>
          </div>
        </>,
        document.body
      )}

      {/* GCash wallet check before completing a sale (issue #28: reference and receipt required) */}
      {showGcashConfirm && showCheckoutDialog && typeof document !== "undefined" && createPortal(
        <>
          <div
            onClick={() => { if (!confirmingGcash) setShowGcashConfirm(false); }}
            style={{ position: "fixed", inset: 0, zIndex: 100000, backgroundColor: "rgba(0, 0, 0, 0.6)" }}
          />
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="gcash-confirm-title"
            className="bg-background text-foreground border border-border"
            style={{
              position: "fixed",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              zIndex: 100001,
              width: "calc(100% - 32px)",
              maxWidth: 480,
              maxHeight: "calc(100vh - 32px)",
              display: "flex",
              flexDirection: "column",
              borderRadius: "var(--modal-top-radius, 1rem) var(--modal-top-radius, 1rem) var(--modal-bottom-radius, 1rem) var(--modal-bottom-radius, 1rem)",
              boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
              overflow: "hidden",
            }}
          >
            <div className="px-6 py-4 border-b border-border">
              <div className="flex items-center justify-between gap-3">
                <h2 id="gcash-confirm-title" className="text-lg font-semibold m-0">Confirm GCash Payment</h2>
              </div>
            </div>
            <div className="px-6 py-5 flex flex-col gap-4 text-sm text-muted-foreground overflow-y-auto">
              <GcashWalletCheckFields
                check={gcashCheck}
                stage={isGcashDownpayment ? "Downpayment (50%)" : "Full payment"}
                amount={gcashAmountDue}
                disabled={confirmingGcash}
                idPrefix="checkout"
              />
              <p className="m-0">
                Check the company GCash wallet: confirm only after this amount has arrived.
              </p>
              {isGcashDownpayment && (
                <p className="m-0 text-xs">
                  The order will stay in Active until the remaining ₱{(total - gcashAmountDue).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} is confirmed with its own reference and receipt.
                </p>
              )}
            </div>
            <div className="px-6 py-3 border-t border-border bg-muted/40 flex justify-end gap-2">
              <Button variant="outline" disabled={confirmingGcash} onClick={() => setShowGcashConfirm(false)}>Cancel</Button>
              <Button disabled={!gcashCheck.ready || confirmingGcash} onClick={confirmGcashSale}>
                {confirmingGcash ? "Confirming…" : "Confirm payment"}
              </Button>
            </div>
          </div>
        </>,
        document.body
      )}

      {/* Institutional Details Modal */}
      <Dialog open={showInstitutionalModal && !salesLocked} onOpenChange={setShowInstitutionalModal}>
        <DialogContent className="max-w-4xl max-h-[96vh] flex flex-col p-0 gap-0 overflow-hidden">
          <DialogHeader className="px-5 py-3 sm:px-6 sm:py-4 border-b border-border sticky top-0 bg-background z-10">
            <DialogTitle className="text-base sm:text-lg font-bold">
              Institutional Details
            </DialogTitle>
            <p className={cn(
              "text-xs font-semibold",
              institutionalWeightKg >= minimumInstitutionalWeightKg ? "text-emerald-700" : "text-amber-700"
            )}>
              Product weight: {institutionalWeightKg.toFixed(3).replace(/\.?0+$/, "")} kg / {minimumInstitutionalWeightKg} kg minimum
            </p>
            {errors.institutionalWeight && (
              <p className="text-xs font-semibold text-destructive">{errors.institutionalWeight}</p>
            )}
          </DialogHeader>

          <div className="px-5 py-4 sm:px-6 sm:py-5 overflow-y-auto flex-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Option to input as Organization / Company */}
              <div className="sm:col-span-2 flex items-center justify-between p-3.5 bg-muted/40 rounded-xl border border-border">
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    id="isOrgCheckbox"
                    checked={isOrg}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setIsOrg(checked);
                      if (checked) {
                        setErrors((prev) => {
                          const { contactFirstName, contactLastName, orgName: _o, ...rest } = prev;
                          return rest;
                        });
                      } else {
                        setErrors((prev) => {
                          const { orgName: _o, ...rest } = prev;
                          return rest;
                        });
                      }
                    }}
                    className="w-4 h-4 cursor-pointer accent-primary rounded border-border"
                  />
                  <label htmlFor="isOrgCheckbox" className="text-sm font-semibold text-foreground cursor-pointer select-none">
                    Input as Organization / Company
                  </label>
                </div>
                {isOrg && (
                  <span className="text-xs text-muted-foreground font-medium hidden sm:inline">
                    Personal name fields are not required
                  </span>
                )}
              </div>

              {isOrg ? (
                <div className="sm:col-span-2">
                  <Label>Organization / Company Name <span className="text-destructive">*</span></Label>
                  <Input
                    type="text"
                    placeholder="Enter Organization / Company Name"
                    maxLength={100}
                    value={orgName}
                    onChange={(e) => {
                      setOrgName(e.target.value);
                      if (errors.orgName) {
                        setErrors((prev) => {
                          const { orgName: _o, ...rest } = prev;
                          return rest;
                        });
                      }
                    }}
                    onBlur={() => setOrgName(normalizeDetails(orgName))}
                    className={cn(errors.orgName && "border-destructive")}
                  />
                  {errors.orgName && <p className="text-xs text-destructive mt-1">{errors.orgName}</p>}
                </div>
              ) : (
                <div className="sm:col-span-2 grid grid-cols-2 gap-4">
                  <div>
                    <Label>First Name <span className="text-destructive">*</span></Label>
                    <Input
                      type="text"
                      placeholder="First Name"
                      maxLength={50}
                      value={contactFirstName}
                      onChange={(e) => {
                        setContactFirstName(e.target.value.replace(/[^a-zA-Z\s.\-]/g, ""));
                        if (errors.contactFirstName) setErrors(prev => { const { contactFirstName, ...rest } = prev; return rest; });
                      }}
                      onBlur={() => setContactFirstName(normalizeDetails(contactFirstName))}
                      className={cn(errors.contactFirstName && "border-destructive")}
                    />
                    {errors.contactFirstName && <p className="text-xs text-destructive mt-1">{errors.contactFirstName}</p>}
                  </div>
                  <div>
                    <Label>Middle Name</Label>
                    <Input
                      type="text"
                      placeholder="Middle Name"
                      maxLength={50}
                      value={contactMiddleName}
                      onChange={(e) => setContactMiddleName(e.target.value.replace(/[^a-zA-Z\s.\-]/g, ""))}
                      onBlur={() => setContactMiddleName(normalizeDetails(contactMiddleName))}
                    />
                  </div>
                  <div>
                    <Label>Last Name <span className="text-destructive">*</span></Label>
                    <Input
                      type="text"
                      placeholder="Last Name"
                      maxLength={50}
                      value={contactLastName}
                      onChange={(e) => {
                        setContactLastName(e.target.value.replace(/[^a-zA-Z\s.\-]/g, ""));
                        if (errors.contactLastName) setErrors(prev => { const { contactLastName, ...rest } = prev; return rest; });
                      }}
                      onBlur={() => setContactLastName(normalizeDetails(contactLastName))}
                      className={cn(errors.contactLastName && "border-destructive")}
                    />
                    {errors.contactLastName && <p className="text-xs text-destructive mt-1">{errors.contactLastName}</p>}
                  </div>
                  <div>
                    <Label>Suffix</Label>
                    <Input
                      type="text"
                      placeholder="Jr."
                      maxLength={10}
                      value={contactSuffix}
                      onChange={(e) => setContactSuffix(e.target.value.replace(/[^a-zA-Z\s.]/g, ""))}
                      onBlur={() => setContactSuffix(normalizeDetails(contactSuffix))}
                    />
                  </div>
                </div>
              )}

              <div className="sm:col-span-2">
                <Label>Contact Number <span className="text-destructive">*</span></Label>
                <Input
                  type="text"
                  placeholder="(+63) 912 345 6789"
                  maxLength={18}
                  value={contactNumber}
                  onChange={(e) => {
                    let val = e.target.value;
                    if (!val) {
                      setContactNumber("");
                    } else {
                      let digits = val.replace(/\D/g, "");
                      if (digits.startsWith("63")) {
                        digits = digits.substring(2);
                      } else if (digits.startsWith("0")) {
                        digits = digits.substring(1);
                      }

                      if (digits.length > 0) {
                        let formatted = "(+63) ";
                        formatted += digits.substring(0, 3);
                        if (digits.length > 3) {
                          formatted += " " + digits.substring(3, 6);
                        }
                        if (digits.length > 6) {
                          formatted += " " + digits.substring(6, 10);
                        }
                        setContactNumber(formatted);
                      } else {
                        setContactNumber("");
                      }
                    }
                    if (errors.contactNumber) setErrors(prev => { const { contactNumber, ...rest } = prev; return rest; });
                  }}
                  className={cn(errors.contactNumber && "border-destructive")}
                />
                {errors.contactNumber && <p className="text-xs text-destructive mt-1">{errors.contactNumber}</p>}
              </div>

              <LocationSelects
                province={province}
                setProvince={setProvince}
                city={city}
                setCity={setCity}
                barangay={barangay}
                setBarangay={setBarangay}
                errors={errors}
              />

              <div>
                <Label>Zip Code <span className="text-destructive">*</span></Label>
                <Input
                  type="text"
                  placeholder="Zip"
                  maxLength={4}
                  value={zipCode}
                  onChange={(e) => {
                    const cleanVal = e.target.value.replace(/\D/g, "").slice(0, 4);
                    setZipCode(cleanVal);
                    if (errors.zipCode) setErrors(prev => { const { zipCode, ...rest } = prev; return rest; });
                  }}
                  className={cn(errors.zipCode && "border-destructive")}
                />
                {errors.zipCode && <p className="text-xs text-destructive mt-1">{errors.zipCode}</p>}
              </div>

              <div className="sm:col-span-2">
                <Label>Street <span className="text-destructive">*</span></Label>
                <Input
                  placeholder="Street"
                  maxLength={100}
                  value={street}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/[^a-zA-Z0-9\s.\-,\/#]/g, "");
                    setStreet(cleaned);
                    if (errors.street) setErrors(prev => { const { street, ...rest } = prev; return rest; });
                  }}
                  onBlur={() => {
                    setStreet(normalizeDetails(street));
                  }}
                  className={cn(errors.street && "border-destructive")}
                />
                {errors.street && <p className="text-xs text-destructive mt-1">{errors.street}</p>}
              </div>

              <div className="sm:col-span-2">
                <Label>Notes / Customization <span className="text-destructive">*</span></Label>
                <Textarea
                  placeholder={"Example: Ube Halaya (500 g), 24 jars\n• Use 25% less sugar for this batch.\n• Pack 6 jars per box and label each box “Faculty Gifts”."}
                  maxLength={500}
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value);
                    if (errors.notes) setErrors(prev => { const { notes, ...rest } = prev; return rest; });
                  }}
                  rows={5}
                  className={cn("resize-none", errors.notes && "border-destructive")}
                />
                {errors.notes && <p className="text-xs text-destructive mt-1">{errors.notes}</p>}
              </div>
            </div>
          </div>

          <DialogFooter className="px-5 py-3 sm:px-6 sm:py-4 border-t border-border bg-muted/50">
            <Button
              variant="outline"
              onClick={() => setShowInstitutionalModal(false)}
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                let isValid = true;
                const newErrors: any = {};
                if (institutionalWeightKg < minimumInstitutionalWeightKg) {
                  newErrors.institutionalWeight = `Institutional orders require at least ${minimumInstitutionalWeightKg} kg. Current order: ${institutionalWeightKg.toFixed(3).replace(/\.?0+$/, "")} kg.`;
                  isValid = false;
                }
                const normOrg = normalizeDetails(orgName).trim();
                const normFirst = normalizeDetails(contactFirstName).trim();
                const normMiddle = normalizeDetails(contactMiddleName).trim();
                const normLast = normalizeDetails(contactLastName).trim();
                const normSuffix = normalizeDetails(contactSuffix).trim();
                const normStreet = normalizeDetails(street).trim();

                setStreet(normStreet);

                if (isOrg) {
                  setOrgName(normOrg);
                  if (!normOrg) {
                    newErrors.orgName = "Please input Organization Name";
                    isValid = false;
                  }
                } else {
                  setContactFirstName(normFirst);
                  setContactMiddleName(normMiddle);
                  setContactLastName(normLast);
                  setContactSuffix(normSuffix);

                  if (!normFirst) { newErrors.contactFirstName = "Required"; isValid = false; }
                  if (!normLast) { newErrors.contactLastName = "Required"; isValid = false; }
                }

                if (!contactNumber.trim() || contactNumber.replace(/\D/g, "").length < 10) { newErrors.contactNumber = "Invalid Contact Number"; isValid = false; }
                if (!normStreet) { newErrors.street = "Required"; isValid = false; }
                if (!barangay.trim()) { newErrors.barangay = "Required"; isValid = false; }
                if (!city.trim()) { newErrors.city = "Required"; isValid = false; }
                if (!province.trim()) { newErrors.province = "Required"; isValid = false; }
                if (!zipCode.trim()) { newErrors.zipCode = "Required"; isValid = false; }
                if (!notes.trim()) { newErrors.notes = "Required"; isValid = false; }

                if (!isValid) {
                  setErrors(newErrors);
                  toast.error("Please complete all required details.");
                  return;
                }

                const resolvedContact = isOrg ? normOrg : [normFirst, normMiddle, normLast, normSuffix].filter(Boolean).join(" ");
                setContactPerson(resolvedContact);

                setShowInstitutionalModal(false);
                setAmountPaid("");
                // Same as the main checkout button: a fresh attempt, which the GCash receipt upload is bound to.
                startCheckoutAttempt(crypto.randomUUID());
                setShowCheckoutDialog(true);
              }}
            >
              Save Details
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Provisional transaction summary of the last confirmed sale (api-pos#98); not a BIR sales invoice */}
      <TransactionSummaryDialog
        orderId={lastSale?.orderId ?? null}
        orderNumber={lastSale?.orderNumber}
        source="order-entry"
        open={showSummary && lastSale != null}
        onOpenChange={setShowSummary}
      />

      {/* Senior/PWD Modal */}
      <PwdFormModal
        show={showPwdModal && !salesLocked}
        onClose={() => setShowPwdModal(false)}
        onProceed={() => { setIsSeniorPWD(true); setShowPwdModal(false); }}
        idType={pwdIdType}
        setIdType={setPwdIdType}
        idNumber={idNumber}
        setIdNumber={setIdNumber}
        pwdFirstName={pwdFirstName}
        setPwdFirstName={setPwdFirstName}
        pwdMiddleName={pwdMiddleName}
        setPwdMiddleName={setPwdMiddleName}
        pwdLastName={pwdLastName}
        setPwdLastName={setPwdLastName}
        pwdSuffix={pwdSuffix}
        setPwdSuffix={setPwdSuffix}
        pwdStreet={pwdStreet}
        setPwdStreet={setPwdStreet}
        pwdBarangay={pwdBarangay}
        setPwdBarangay={setPwdBarangay}
        pwdCity={pwdCity}
        setPwdCity={setPwdCity}
        pwdProvince={pwdProvince}
        setPwdProvince={setPwdProvince}
        pwdZipCode={pwdZipCode}
        setPwdZipCode={setPwdZipCode}
        errors={errors}
        setErrors={setErrors}
      />

    </div>
  );
}

function ProductCard({ product, onAdd, isMobile }: { product: Product; onAdd: () => void; isMobile: boolean }) {
  const isOutOfStock = product.stock <= 0;
  const isLow = product.stock > 0 && product.stock <= 15;
  const unsellable = isOutOfStock || !product.hasPrice;
  return (
    <div
      onClick={unsellable ? undefined : onAdd}
      title={!product.hasPrice ? "Set a price in Product Management to sell this item." : undefined}
      className={cn(
        "flex items-center gap-3.5 border border-border rounded-xl transition-all",
        isMobile ? "p-2.5" : "p-3.5",
        isOutOfStock
          ? "bg-muted/50 opacity-60 cursor-not-allowed"
          : !product.hasPrice
          ? "bg-card opacity-85 cursor-not-allowed"
          : "bg-card cursor-pointer hover:shadow-lg hover:border-primary/30"
      )}
    >
      <div className={cn(
        "rounded-xl overflow-hidden bg-input border border-border flex items-center justify-center shrink-0",
        isMobile ? "w-11 h-11 text-xl" : "w-14 h-14 text-[26px]"
      )}>
        <ProductThumbnail src={product.image} />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex justify-between items-center gap-2">
          <h3 className={cn(
            "font-bold m-0 leading-tight",
            isMobile ? "text-sm" : "text-base",
            isOutOfStock ? "text-muted-foreground" : "text-foreground"
          )}>
            {product.name}
          </h3>
          <Badge
            variant={isOutOfStock ? "destructive" : isLow ? "destructive" : "secondary"}
            className={cn(
              "shrink-0 text-[10px] font-bold uppercase whitespace-nowrap",
              !isOutOfStock && !isLow && "text-muted-foreground"
            )}
          >
            {isOutOfStock ? "OUT OF STOCK" : `Remaining Stocks: ${product.stock}`}
          </Badge>
        </div>
        <div className={cn("mt-1 mb-1.5", isOutOfStock && "opacity-70")}>
          {renderVariationBadges(product.variation, "hsl(var(--muted-foreground))", "#d4d4d8", "#ebebeb", false)}
        </div>
        <p className={cn(
          "font-bold m-0",
          isMobile ? "text-base" : "text-lg",
          isOutOfStock ? "text-muted-foreground" : "text-primary"
        )}>
          {product.hasPrice ? `₱${product.price}` : "Unset"}
        </p>
      </div>
    </div>
  );
}

function ProductRow({ product, onAdd }: { product: Product; onAdd: () => void }) {
  const isOutOfStock = product.stock <= 0;
  const unsellable = isOutOfStock || !product.hasPrice;
  return (
    <button
      onClick={() => !unsellable && onAdd()}
      disabled={unsellable}
      title={!product.hasPrice ? "Set a price in Product Management to sell this item." : undefined}
      className={cn(
        "flex items-center gap-3 py-3 px-4 text-left transition-all rounded-xl border border-border",
        isOutOfStock
          ? "opacity-50 cursor-not-allowed bg-muted/30"
          : !product.hasPrice
          ? "opacity-85 cursor-not-allowed bg-card"
          : "bg-card hover:border-foreground/20 hover:shadow-sm cursor-pointer"
      )}
    >
      <div className="w-10 h-10 rounded-lg overflow-hidden bg-input border border-border flex items-center justify-center text-lg shrink-0">
        <ProductThumbnail src={product.image} />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-foreground truncate">{product.name}</p>
        <div className="mt-0.5">
          {renderVariationBadges(product.variation, "hsl(var(--muted-foreground))", "#d4d4d8", "#ebebeb", true)}
        </div>
      </div>
      <div className="text-right shrink-0 pl-3">
        <p className="text-sm font-bold text-foreground">{product.hasPrice ? `₱${product.price}` : "Unset"}</p>
        <p className={cn("text-[10px] font-medium", isOutOfStock ? "text-destructive" : "text-muted-foreground")}>
          {isOutOfStock ? "Out of stock" : `${product.stock} left`}
        </p>
      </div>
    </button>
  );
}
