"use client";

import { OrderStatusBadge } from "./OrderStatusBadge";
import { Button } from "@/components/ui/button";
import { useMemo, useState, useEffect } from "react";
import { useSingleFlight } from "@/hooks/use-single-flight";
import { createPortal } from "react-dom";
import { CheckCircleIcon } from "@/icons/index";
import { DeliveryConfirmationInput, SubmitOutcome, Order, STATUS_LABELS, OrderStatus, formatRefundDeadline, refundMethodOf, isVoidableToday, requestAttemptsLeft } from "@/components/module-pos/types";
import { ConfirmDeliveryDialog, DeliveryConfirmationDetails, ProofPhoto } from "./ConfirmDeliveryDialog";
import { CourierTrackingPanel } from "./CourierTrackingPanel";
import { SHARE_LINK_MAX, linkCourierBooking, looksLikeLink, normalizeBookingId, readCourierTracking, useCourierTracking, validateShareLink } from "./courierTracking";
import { TransactionSummaryDialog } from "./TransactionSummaryDialog";
import { renderVariationBadges } from "./utils";
import { toast } from "@/lib/toast";
import { useAuth } from "@/context/AuthContext";
import { POS_MODULES } from "@/lib/permissions";
import { idTypeLabel, maskId, peso2 } from "./seniorPwdDiscount";
import { verificationUrlProblem } from "./seniorPwdIdDetails";
import { GcashWalletCheckFields, useGcashWalletCheck } from "./GcashWalletCheck";
import type { GcashEvidence, GcashRefusal } from "./gcashReference";

/**
 * Xendit payment links are not part of the current workflow: GCash is checked by hand in the
 * company wallet, with a reference number and receipt. Kept off until Xendit is used again.
 */
const XENDIT_ENABLED = false;

/** Sent with the remaining-payment confirmation (issue #28). */
export type CompletePaymentEvidence = GcashEvidence & {
  attemptId: string;
  /** Only look up what this attempt did (after a lost answer); record nothing (api-pos issue #66). */
  checkOnly?: boolean;
};
export type CompletePaymentOutcome =
  | { ok: true }
  | { ok: false; refusal: GcashRefusal }
  /** The answer was lost and the payment's fate isn't known yet: offer Check again, not another payment. */
  | { ok: false; pending: string };

interface ViewOrderModalProps {
  order: Order;
  isOpen: boolean;
  onClose: () => void;
  primary: string;
  muted: string;
  border: string;
  text: string;
  cardBg: string;
  onStatusUpdate?: (status: OrderStatus, shipmentCourierReference?: string) => Promise<boolean | void>;
  onCompletePayment?: (evidence: CompletePaymentEvidence) => Promise<CompletePaymentOutcome>;
  onConfirmDelivery?: (details: DeliveryConfirmationInput) => Promise<SubmitOutcome>;
  onRequestRefund?: () => void;
onRequestVoid?: () => void;
onApplyVoid?: () => void;
onRejectVoid?: () => void;
  onApplyRefund?: () => void;
  onRejectRefund?: () => void;
  /** Open with Confirm Delivery already showing (a "Delivered by courier" notification), when it applies. */
  openConfirmDelivery?: boolean;
}

export function ViewOrderModal({
  order,
  isOpen,
  onClose,
  primary,
  muted,
  border,
  text,
  cardBg,
  onStatusUpdate,
  onCompletePayment,
  onConfirmDelivery,
  onRequestRefund,
onRequestVoid,
onApplyVoid,
onRejectVoid,
  onApplyRefund,
  onRejectRefund,
  openConfirmDelivery = false,
}: ViewOrderModalProps) {
  const { can } = useAuth();
  // Cancel Order: one request, and the confirmation stays open (disabled) until it settles (api-pos issue #66).
  const statusChange = useSingleFlight();
  const cancelOrder = async () => {
    if (!statusChange.begin()) return;
    try {
      if (await onStatusUpdate?.("cancelled") !== false) setCancelToConfirm(false);
    } finally {
      statusChange.end();
    }
  };

  const [mounted, setMounted] = useState(false);
  // api-pos#98: the transaction summary is offered once a sale is confirmed (the server checks branch and role).
  const [showSummary, setShowSummary] = useState(false);
  const summaryOrderId = Number(order?.id);
  const canViewSummary = Number.isInteger(summaryOrderId) && summaryOrderId > 0
    && !["pending", "awaiting_stock"].includes(order?.status ?? "pending");
  const [showShipment, setShowShipment] = useState(false);
  const [shipmentReference, setShipmentReference] = useState("");
  const shipmentLink = shipmentReference.trim();
  // Issue #106: same rules as api-pos. Shown once something is typed; empty just keeps Confirm disabled.
  const shipmentLinkError = validateShareLink(shipmentReference);
  // With live tracking on, the booking's Lalamove order ID can be linked in the same step (optional).
  const { capability: courierCapability, onTrackingChange } = useCourierTracking();
  const canLinkAtShipment = courierCapability.mode === "enabled" && order?.type === "institutional";
  const [shipmentBookingRaw, setShipmentBookingRaw] = useState("");
  const shipmentBookingId = shipmentBookingRaw.trim() ? normalizeBookingId(shipmentBookingRaw) : null;
  const shipmentBookingError = !canLinkAtShipment || !shipmentBookingRaw.trim() || shipmentBookingId ? null
    : looksLikeLink(shipmentBookingRaw)
      ? "That's the share link. Put it in the field above. The order ID is the number in the booking's details in the Lalamove app."
      : "Enter the Lalamove order ID (letters and numbers only), or leave it empty.";
  const validShipmentLink = shipmentLinkError === null && shipmentBookingError === null;
  const shipmentSave = useSingleFlight();
  const savingShipment = shipmentSave.pending;
  const [cancelToConfirm, setCancelToConfirm] = useState(false);
  const [completePaymentToConfirm, setCompletePaymentToConfirm] = useState(false);
  const payment = useSingleFlight();
  const isCompletingPayment = payment.pending;
  const [paymentPending, setPaymentPending] = useState<string | null>(null);
  // One id per settlement attempt: its receipt is only good for it, and a retry after a lost
  // response returns the recorded result instead of settling twice.
  const [settleAttemptId, setSettleAttemptId] = useState<string | null>(null);
  const [shownReceipt, setShownReceipt] = useState<number | null>(null);
  const balanceCheck = useGcashWalletCheck({
    active: completePaymentToConfirm,
    orderId: order?.id,
    attemptId: settleAttemptId ?? undefined,
  });
  const openCompletePayment = () => {
    setSettleAttemptId(crypto.randomUUID());
    setPaymentPending(null);
    setCompletePaymentToConfirm(true);
  };
  const applyPaymentOutcome = (outcome: CompletePaymentOutcome) => {
    if (outcome.ok) {
      setPaymentPending(null);
      setCompletePaymentToConfirm(false);
    } else if ("pending" in outcome) {
      setPaymentPending(outcome.pending);
    } else {
      setPaymentPending(null);
      balanceCheck.applyRefusal(outcome.refusal);
    }
  };
  const confirmRemainingPayment = async () => {
    const evidence = balanceCheck.evidence();
    if (!onCompletePayment || !evidence || !settleAttemptId || isCompletingPayment || paymentPending) return;
    if (!payment.begin()) return;
    try {
      applyPaymentOutcome(await onCompletePayment({ ...evidence, attemptId: settleAttemptId }));
    } finally {
      payment.end();
    }
  };
  // After a lost answer: ask what this same attempt did before another payment is offered.
  const checkRemainingPayment = async () => {
    if (!onCompletePayment || !settleAttemptId || isCompletingPayment) return;
    if (!payment.begin()) return;
    try {
      applyPaymentOutcome(await onCompletePayment({ gcashReference: "", gcashReceiptReference: "", attemptId: settleAttemptId, checkOnly: true }));
    } finally {
      payment.end();
    }
  };
  const [showConfirmDelivery, setShowConfirmDelivery] = useState(openConfirmDelivery);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Granular RBAC (br-auth "Order Management" module):
  //   approve  → can approve/reject refund requests (manager capability)
  //   update   → can change order status directly (manager capability)
  //   write    → can file a refund request (cashier capability)
  const canApproveRefund = can(POS_MODULES.ORDER_MANAGEMENT, "approve");
  const canRejectRefund = can(POS_MODULES.ORDER_MANAGEMENT, "approve");
  const canRequestRefund = can(POS_MODULES.ORDER_MANAGEMENT, "write");
  // An order gets one approved refund: once part of it is refunded it can't be voided or refunded again.
  const isPartlyRefunded = (order?.refundedAmount ?? 0) > 0;
  // Nobody approves their own refund or void request (the server refuses it too).
  const ownRequest = !!order?.requestedByCurrentUser;
  const ownRequestKind = order?.status === "void_requested" ? "void" : "refund";
  // Refund window from the server (RefundPolicy). Closed if it had already passed when this
  // modal mounted, or once a timer fires at the deadline (so a page left open still updates).
  // The server refuses late requests either way.
  const refundDeadline = order?.refundDeadline ?? null;
  const [mountedAt] = useState(() => Date.now());
  const [closedDeadline, setClosedDeadline] = useState<string | null>(null);
  useEffect(() => {
    if (!refundDeadline) return;
    const wait = Date.parse(refundDeadline) - Date.now();
    if (wait > 2_147_483_647) return; // beyond setTimeout's range; the window is days, not weeks
    const id = window.setTimeout(() => setClosedDeadline(refundDeadline), Math.max(0, wait));
    return () => window.clearTimeout(id);
  }, [refundDeadline]);
  const refundWindowClosed =
    !!refundDeadline && (mountedAt >= Date.parse(refundDeadline) || closedDeadline === refundDeadline);
  const refundDeadlineText = refundDeadline ? formatRefundDeadline(refundDeadline) : null;
  const showRefundWindow =
    !!refundDeadlineText && !isPartlyRefunded && ["completed", "delivered", "paid"].includes(order?.status ?? "");
  // Voids are requested and approved only on the day the order was made; later it's a refund.
  // A leftover request from an earlier day can still be rejected (the server enforces both).
  const voidableToday = isVoidableToday(order?.createdAt, mountedAt);
  const canRequestVoid = can(POS_MODULES.ORDER_MANAGEMENT, "write") && voidableToday;
  // Each kind may be requested a few times; every rejection uses one attempt (the server enforces it).
  const voidAttemptsLeft = requestAttemptsLeft(order?.voidRejections, order?.maxRequestAttempts);
  const refundAttemptsLeft = requestAttemptsLeft(order?.refundRejections, order?.maxRequestAttempts);
  const attemptsTitle = (kind: "void" | "refund", left: number, rejections: number | undefined) =>
    left === 0
      ? `This order's ${kind} requests were rejected ${rejections ?? 0} times, so it can't be requested again.`
      : (rejections ?? 0) > 0
        ? `${left} ${kind} request${left === 1 ? "" : "s"} left for this order.`
        : undefined;
  const canApproveVoid = can(POS_MODULES.ORDER_MANAGEMENT, "approve");
  const canRejectVoid = can(POS_MODULES.ORDER_MANAGEMENT, "approve");
  const _canRequestRefund_unused = can(POS_MODULES.ORDER_MANAGEMENT, "write");
  const isAuthorizedToEdit = can(POS_MODULES.ORDER_MANAGEMENT, "update");

  const isWebOrder = order.type === "online" || order.source?.toLowerCase() === "e-commerce" || order.source?.toLowerCase() === "ecommerce";
  const isInstitutional = order.type === "institutional";
  const isPwdOrder = !!order.seniorPwdId;

  const isPartiallyPaid = order.paymentStatus === "partial";
  const amountPaid = order.amountPaid ?? 0;
  const remainingBalance = Math.max(0, order.total - amountPaid);
  const isGcashInstitutional = isInstitutional && order.paymentMethod?.toLowerCase() === "gcash";
  const showPaymentSummary = isGcashInstitutional;
  const isShippedInstitutional = isInstitutional && order.status === "shipped";

  // Shipped institutional orders are completed through Confirm Delivery so the proof is recorded.
  const canConfirmDelivery = isInstitutional && order.status === "shipped" && isAuthorizedToEdit && !isPartiallyPaid && !!onConfirmDelivery;

  // A partially paid order cannot move to Paid or beyond until the balance is confirmed.
  // Institutional orders reach Completed only through Confirm Delivery, and once Shipped
  // they can't go back to Processing or Paid (the goods are already with the courier).
  const allowedStatuses = (isWebOrder
    ? ["processing", "shipped", "delivered"]
    : isInstitutional
    ? (order.status === "shipped" ? ["shipped"] : order.status === "completed" ? [] : ["processing", "paid", "shipped"])
    : ["processing", "completed"] // walk-in / store
  ).filter((s) => !isPartiallyPaid || !["paid", "shipped", "completed"].includes(s)) as OrderStatus[];
  // Hide the changer when there's nowhere valid to move to (e.g. a Shipped institutional order).
  const canConfirmShipment = order.status === "paid" && isAuthorizedToEdit && allowedStatuses.includes("shipped");

  // Issue #17: newer Senior/PWD sales carry the rule and amount they were made under; older ones
  // stored a 20% VAT-exempt price on every unit and are rebuilt from it as before.
  const savedPwd = order.seniorPwdDiscount ?? null;
  const pwdItemName = savedPwd ? order.items.find((i) => i.variationId === savedPwd.variationId)?.name : undefined;
  const pricing = useMemo(() => {
    if (savedPwd) {
      return { subtotal: order.total + savedPwd.discountAmount, vatExempt: 0, discount: savedPwd.discountAmount, total: order.total };
    }
    if (!isPwdOrder) {
      return {
        subtotal: order.total,
        vatExempt: 0,
        discount: 0,
        total: order.total
      };
    }

    let originalSubtotal = 0;
    let vatExemptTotal = 0;

    order.items.forEach(item => {
      const discountedPrice = item.price;
      const originalPrice = Math.round((discountedPrice * 1.12 / 0.80) * 100) / 100;
      const vatExemptPrice = Math.round((originalPrice / 1.12) * 100) / 100;

      const qty = item.quantity;
      originalSubtotal += originalPrice * qty;
      vatExemptTotal += (originalPrice - vatExemptPrice) * qty;
    });

    const discountTotal = originalSubtotal - vatExemptTotal - order.total;

    return {
      subtotal: originalSubtotal,
      vatExempt: vatExemptTotal,
      discount: discountTotal,
      total: order.total
    };
  }, [order, isPwdOrder, savedPwd]);

  if (!isOpen || !mounted) return null;

  const modalContent = (
    <>
      <div className="fixed inset-0 z-[100000] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-sm">
        <div
          className="w-full max-w-4xl sm:mx-4 rounded-t-[1.5rem] sm:rounded-[1rem] shadow-xl border flex flex-col h-[92dvh] sm:h-auto max-h-[92dvh] sm:max-h-[90vh] animate-in slide-in-from-bottom-8 sm:slide-in-from-bottom-0 duration-300"
        style={{ background: cardBg, borderColor: border }}
      >
        {/* Header */}
        <div
          className="relative flex items-center justify-between gap-3 px-5 pt-5 pb-3 sm:px-6 sm:py-4 border-b sticky top-0 z-10 rounded-t-3xl sm:rounded-t-2xl"
          style={{ borderColor: border, background: cardBg }}
        >
          {/* Grab handle, phones only */}
          <span aria-hidden className="sm:hidden absolute top-2 left-1/2 -translate-x-1/2 h-1 w-10 rounded-full bg-gray-300 dark:bg-gray-700" />
          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 min-w-0">
            <p className="sm:hidden text-[11px] font-semibold uppercase tracking-wider m-0" style={{ color: muted }}>Manage order</p>
            <h2 className="text-base sm:text-xl font-bold truncate" style={{ color: text }}>
              <span className="hidden sm:inline">Manage Order </span>{order.orderNumber || order.id}
            </h2>
            <OrderStatusBadge status={order.status} />
          </div>
        </div>

        {/* Body */}
        <div className="px-4 py-4 sm:px-6 sm:py-5 overflow-y-auto custom-scrollbar flex-1 overscroll-contain">
          {/* Info Section */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 mb-6 sm:mb-8">
            <div className="p-4 rounded-xl border flex flex-col gap-1 min-w-0" style={{ borderColor: border, background: `${border}10` }}>
              <p className="text-[10px] font-bold uppercase tracking-wider" style={{ color: muted }}>Customer Details</p>
              <p className="text-sm font-bold break-words [overflow-wrap:anywhere]" style={{ color: text }}>{order.customer}</p>
              {isPwdOrder ? (
                <>
                  {order.seniorPwdStreet && (
                    <p className="text-xs font-semibold break-words [overflow-wrap:anywhere]" style={{ color: muted }}>
                      Address: <span style={{ color: text }}>
                        {`${order.seniorPwdStreet}, ${order.seniorPwdBarangay || ""}, ${order.seniorPwdCity || ""}, ${order.seniorPwdProvince || ""} ${order.seniorPwdZipCode || ""}`.replace(/,\s*,/g, ",").trim()}
                      </span>
                    </p>
                  )}
                  <p className="text-xs font-semibold break-words [overflow-wrap:anywhere]" style={{ color: muted }}>
                    {idTypeLabel(order.seniorPwdType)} ID: <span style={{ color: text }}>{maskId(order.seniorPwdId)}</span>
                  </p>
                  {order.seniorPwdVerificationUrl && !verificationUrlProblem(order.seniorPwdVerificationUrl) && (
                    <p className="text-xs font-semibold break-all" style={{ color: muted }}>
                      {/* Issue #168: opened only when someone clicks it, in a new tab with no referrer. */}
                      Verification link:{" "}
                      <a href={order.seniorPwdVerificationUrl} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer"
                        className="underline" style={{ color: text }}>
                        {order.seniorPwdVerificationUrl}
                      </a>
                    </p>
                  )}
                </>
              ) : (
                <>
                  {order.deliveryAddress && (
                    <p className="text-xs font-semibold break-words [overflow-wrap:anywhere]" style={{ color: muted }}>
                      Address: <span style={{ color: text }}>{order.deliveryAddress}</span>
                    </p>
                  )}
                </>
              )}

            </div>
            <div className="p-4 rounded-xl border min-w-0" style={{ borderColor: border, background: `${border}10` }}>
              <p className="text-[10px] font-bold uppercase mb-1 tracking-wider" style={{ color: muted }}>Order Information</p>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-bold flex justify-between gap-3" style={{ color: text }}>
                  <span className="shrink-0" style={{ color: muted, fontWeight: 600 }}>Type:</span>
                  <span className="uppercase text-right min-w-0 break-words [overflow-wrap:anywhere]">{order.type} {order.isPreOrder ? "(Pre-order)" : ""}</span>
                </p>
                <p className="text-sm font-bold flex justify-between gap-3" style={{ color: text }}>
                  <span className="shrink-0" style={{ color: muted, fontWeight: 600 }}>Date:</span>
                  <span className="text-right min-w-0 break-words [overflow-wrap:anywhere]">{order.date}</span>
                </p>
                <p className="text-sm font-bold flex justify-between gap-3" style={{ color: text }}>
                  <span className="shrink-0" style={{ color: muted, fontWeight: 600 }}>Location:</span>
                  <span className="text-right min-w-0 break-words [overflow-wrap:anywhere]">{order.location}</span>
                </p>
              </div>
            </div>
          </div>

          {/* Xendit Payment Details: off. GCash is checked by hand in the company wallet (issue #28). */}
          {XENDIT_ENABLED && order.paymentUrl && (
            <div
              className="p-5 rounded-xl border mb-8 flex flex-col sm:flex-row items-center justify-between gap-6"
              style={{ borderColor: border, background: `linear-gradient(135deg, ${primary}0A, ${primary}15)` }}
            >
              {order.paymentStatus?.toLowerCase() === "paid" ? (
                <div className="flex items-center gap-4 w-full py-2 px-1">
                  <div
                    className="w-12 h-12 rounded-full flex items-center justify-center shrink-0 border"
                    style={{ borderColor: `${primary}30`, background: `${primary}10`, color: primary }}
                  >
                    <CheckCircleIcon className="w-6 h-6" />
                  </div>
                  <div>
                    <h4 className="text-sm font-black uppercase tracking-wider m-0" style={{ color: primary }}>
                      Cashless Payment Confirmed
                    </h4>
                    <p className="text-xs mt-1 m-0 text-gray-500 dark:text-gray-400">
                      The transaction was successfully processed and confirmed paid via Xendit.
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex-1 w-full">
                    <h4 className="text-xs font-bold uppercase mb-2 tracking-wider animate-pulse" style={{ color: primary }}>
                      Xendit Cashless Payment Link
                    </h4>
                    <p className="text-xs mb-4" style={{ color: muted }}>
                      Scan the QR code to pay via E-Wallet, Card, or QR PH, or copy the checkout URL to send to the customer.
                    </p>
                    <div className="flex items-center gap-3">
                      <input
                        type="text"
                        readOnly
                        value={order.paymentUrl}
                        className="flex-1 text-xs px-3 py-2 rounded-lg border outline-none font-mono"
                        style={{ background: cardBg, borderColor: border, color: muted }}
                      />
                      <button
                        onClick={() => {
                          if (order.paymentUrl) {
                            navigator.clipboard.writeText(order.paymentUrl);
                            toast.success("Payment URL copied to clipboard!");
                          }
                        }}
                        className="px-4 py-2 text-xs font-bold uppercase rounded-lg transition-colors border active:scale-95"
                        style={{
                          borderColor: `${primary}50`,
                          background: `${primary}1A`,
                          color: primary
                        }}
                      >
                        Copy Link
                      </button>
                    </div>
                  </div>

                  <div
                    className="p-3 bg-white rounded-xl border flex flex-col items-center justify-center shadow-sm shrink-0"
                    style={{ borderColor: border }}
                  >
                    <img
                      src={`https://api.qrserver.com/v1/create-qr-code/?size=140x140&data=${encodeURIComponent(order.paymentUrl)}`}
                      alt="Cashless Payment QR Code"
                      className="w-[140px] h-[140px]"
                    />
                    <span className="text-[9px] font-bold uppercase mt-2 text-gray-500 tracking-wider">
                      Scan to Pay
                    </span>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Institutional GCash payment summary (50% downpayment or full) */}
          {showPaymentSummary && (
            <div className="p-4 rounded-xl border mb-8 flex flex-col gap-3" style={{ borderColor: border, background: `${border}10` }}>
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-black uppercase tracking-wider m-0" style={{ color: text }}>GCash Payment</p>
                <span
                  className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border"
                  style={order.paymentStatus === "paid"
                    ? { color: primary, borderColor: `${primary}50`, background: `${primary}1A` }
                    : isPartiallyPaid
                    ? { color: "#b45309", borderColor: "#f59e0b66", background: "#f59e0b1a" }
                    : { color: "#dc2626", borderColor: "#dc262666", background: "#dc26261a" }}
                >
                  {order.paymentStatus === "paid"
                    ? "Fully Paid"
                    : isPartiallyPaid
                    ? `Downpayment (${order.total > 0 ? Math.round((amountPaid / order.total) * 100) : 0}%)`
                    : order.paymentStatus === "forfeited"
                    ? "Downpayment Forfeited"
                    : "Unpaid"}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 sm:gap-3 text-[13px] sm:text-sm tabular-nums">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider m-0" style={{ color: muted }}>Total</p>
                  <p className="font-bold m-0" style={{ color: text }}>₱{order.total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider m-0" style={{ color: muted }}>Amount Paid</p>
                  <p className="font-bold m-0" style={{ color: text }}>₱{amountPaid.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider m-0" style={{ color: muted }}>Balance</p>
                  <p className="font-bold m-0" style={{ color: remainingBalance > 0 ? "#dc2626" : text }}>₱{remainingBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                </div>
              </div>
              {isPartiallyPaid && onCompletePayment && !["cancelled", "rejected", "void_requested", "voided", "refund_requested", "refunded"].includes(order.status) && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t pt-3" style={{ borderColor: border }}>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 m-0">
                    Once the remaining balance has reflected in the company GCash wallet, confirm it with the transfer&apos;s reference and receipt.
                  </p>
                  <button
                    type="button"
                    onClick={openCompletePayment}
                    disabled={isCompletingPayment}
                    className="px-4 py-2 text-xs font-black uppercase rounded-lg text-white active:scale-95 transition-all whitespace-nowrap disabled:opacity-60"
                    style={{ background: primary }}
                  >
                    Complete Payment
                  </button>
                </div>
              )}
            </div>
          )}

          {(order.gcashPayments?.length ?? 0) > 0 && (
            <div className="p-4 rounded-xl border mb-8 flex flex-col gap-3" style={{ borderColor: border, background: cardBg }}>
              <p className="text-xs font-black uppercase tracking-wider m-0" style={{ color: text }}>GCash payments</p>
              {order.gcashPayments!.map((payment) => (
                <div key={payment.id} className="flex flex-col gap-2 border-t pt-3 first:border-t-0 first:pt-0" style={{ borderColor: border }}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[13px] sm:text-sm">
                    <span className="font-bold" style={{ color: text }}>{payment.label}</span>
                    <span className="font-bold tabular-nums" style={{ color: text }}>₱{payment.amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-xs" style={{ color: muted }}>
                    <span>Reference <span className="font-mono font-semibold" style={{ color: text }}>{payment.reference}</span></span>
                    <span>
                      Confirmed {payment.confirmedAt ? new Date(payment.confirmedAt).toLocaleString() : "—"}
                      {payment.confirmedByName ? ` by ${payment.confirmedByName}` : ""}
                    </span>
                  </div>
                  {shownReceipt === payment.id ? (
                    <ProofPhoto
                      src={`/api/pos/order-management/orders/${order.id}/gcash-receipts/${payment.id}`}
                      alt={`${payment.label} GCash receipt`}
                      border={border}
                      muted={muted}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShownReceipt(payment.id)}
                      className="self-start text-xs font-semibold hover:underline"
                      style={{ color: primary }}
                    >
                      View receipt{payment.receiptPending ? " (still saving)" : ""}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {(canConfirmShipment || canConfirmDelivery) && (
            <div className="p-4 rounded-xl border mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-3" style={{ borderColor: `${primary}40`, background: `${primary}0D` }}>
              <div className="flex flex-col gap-1">
                <p className="text-xs font-black uppercase tracking-wider m-0" style={{ color: text }}>{canConfirmShipment ? "Shipped?" : "Delivered?"}</p>
                <p className="text-[11px] text-gray-500 dark:text-gray-400 m-0">
                  {canConfirmShipment
                    ? "Mark this order as shipped once the courier has picked it up. Booked the rider yourself in Lalamove? Paste its share link."
                    : "Record who received it, with the Lalamove proof or a signed receipt, to complete the order."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (canConfirmShipment) {
                    setShipmentReference(order.shipmentCourierReference ?? "");
                    setShipmentBookingRaw("");
                    setShowShipment(true);
                  } else {
                    setShowConfirmDelivery(true);
                  }
                }}
                className="px-4 py-2 text-xs font-black rounded-lg text-white active:scale-95 transition-all whitespace-nowrap"
                style={{ background: primary }}
              >
                {canConfirmShipment ? "Confirm Shipment" : "Confirm Delivery"}
              </button>
            </div>
          )}

          {/* Issue #31: Lalamove courier progress. Renders nothing for manual-only shipments. */}
          <CourierTrackingPanel
            key={order.id}
            order={order}
            canEdit={isAuthorizedToEdit}
            primary={primary}
            muted={muted}
            border={border}
            text={text}
            cardBg={cardBg}
          />

          {order.deliveryConfirmation && (
            <DeliveryConfirmationDetails
              orderId={order.id}
              confirmation={order.deliveryConfirmation}
              border={border}
              muted={muted}
              text={text}
            />
          )}

          {ownRequest && (order.status === "refund_requested" || order.status === "void_requested") && (canApproveRefund || canApproveVoid) && (
            <div
              id="own-request-note"
              role="note"
              className="mb-8 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
            >
              <svg viewBox="0 0 24 24" className="mt-0.5 h-5 w-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <p className="m-0">
                <span className="font-bold">You requested this {ownRequestKind}</span>, so a different manager has to approve it.
                You can still reject it to withdraw the request.
              </p>
            </div>
          )}

          {/* Items Section */}
          <div>
            <h3 className="text-xs font-bold mb-3 uppercase tracking-wider" style={{ color: muted }}>Order Items</h3>
            <ul className="sm:hidden rounded-xl border divide-y m-0 p-0 list-none" style={{ borderColor: border }}>
              {order.items.map((item, idx) => (
                <li key={idx} className="px-4 py-3 flex flex-col gap-1.5" style={{ borderColor: border }}>
                  <p className="text-sm font-bold m-0 break-words" style={{ color: text }}>{item.name}</p>
                  <div>{renderVariationBadges(item.variation, muted, border, cardBg, true)}</div>
                  <div className="flex items-center justify-between gap-3 text-sm tabular-nums">
                    <span style={{ color: muted }}>
                      {item.quantity} × ₱{item.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                    <span className="font-bold" style={{ color: text }}>
                      ₱{(item.quantity * item.price).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <RefundNote item={item} orderRefunded={order.status === "refunded"} />
                </li>
              ))}
            </ul>
            <div className="hidden sm:block rounded-xl border overflow-hidden" style={{ borderColor: border }}>
              <table className="w-full text-left" style={{ tableLayout: "fixed" }}>
                <colgroup>
                  <col style={{ width: "auto" }} />
                  <col style={{ width: "80px" }} />
                  <col style={{ width: "120px" }} />
                  <col style={{ width: "120px" }} />
                </colgroup>
                <thead style={{ background: `${border}20` }}>
                  <tr>
                    <th className="px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-left" style={{ color: muted }}>Item</th>
                    <th className="px-4 py-2 text-[10px] font-bold uppercase text-left" style={{ color: muted }}>Qty</th>
                    <th className="px-4 py-2 text-[10px] font-bold uppercase text-left" style={{ color: muted }}>Price</th>
                    <th className="px-4 py-2 text-[10px] font-bold uppercase text-left" style={{ color: muted }}>Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: border }}>
                  {order.items.map((item, idx) => (
                    <tr key={idx}>
                      <td className="px-4 py-3">
                        <p className="text-sm font-bold" style={{ color: text }}>{item.name}</p>
                        <div style={{ marginTop: 2 }}>
                          {renderVariationBadges(item.variation, muted, border, cardBg, true)}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-left" style={{ color: text }}>
                        {item.quantity}
                        <RefundNote item={item} orderRefunded={order.status === "refunded"} />
                      </td>
                      <td className="px-4 py-3 text-sm font-semibold text-left" style={{ color: muted }}>
                        ₱{item.price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="px-4 py-3 text-sm font-bold text-left" style={{ color: text }}>
                        ₱{(item.quantity * item.price).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {order.customVariationNotes && (
              <div
                className="mt-4 p-3 rounded-lg border"
                style={{ borderColor: border, background: `${border}10` }}
              >
                <p className="text-[10px] font-bold uppercase mb-1 tracking-wider" style={{ color: muted }}>Customization</p>
                <p className="text-xs font-medium break-words [overflow-wrap:anywhere]" style={{ color: text }}>{order.customVariationNotes}</p>
              </div>
            )}

            {order.remarks && (
              <div className="mt-4 p-3 rounded-lg border border-red-200 bg-red-50 dark:bg-red-900/10 dark:border-red-800">
                <p className="text-[10px] font-bold uppercase text-red-500 mb-1 tracking-wider">Remarks / Reason</p>
                <p className="text-xs font-medium text-red-700 dark:text-red-400 break-words [overflow-wrap:anywhere]">{order.remarks}</p>
              </div>
            )}

            {order.hasRefundProof && (
              <div className="mt-4 p-3 rounded-lg border flex flex-col gap-2" style={{ borderColor: border, background: `${border}10` }}>
                <p className="text-[10px] font-bold uppercase tracking-wider m-0" style={{ color: muted }}>Refund Proof Photo</p>
                <ProofPhoto
                  src={`/api/pos/order-management/orders/${order.id}/refund-proof`}
                  alt="Refund proof"
                  border={border}
                  muted={muted}
                />
              </div>
            )}
          </div>

          {/* Status History Logs Timeline */}
          {order.statusHistory && order.statusHistory.length > 0 && (
            <div className="mt-8 border-t pt-8" style={{ borderColor: border }}>
              <h3 className="text-xs font-bold mb-5 uppercase tracking-wider" style={{ color: muted }}>Status History Log</h3>
              <div className="relative border-l border-dashed ml-3 pl-6 flex flex-col gap-6" style={{ borderColor: border }}>
                {order.statusHistory.map((history, idx) => (
                  <div key={idx} className="relative">
                    {/* Timeline Node dot */}
                    <div
                      className="absolute -left-[30px] top-1 w-2.5 h-2.5 rounded-full border bg-white dark:bg-gray-900"
                      style={{ borderColor: primary }}
                    />
                    <p className="text-sm font-bold m-0" style={{ color: text }}>
                      {STATUS_LABELS[history.oldStatus.toLowerCase() as OrderStatus] || history.oldStatus} → {STATUS_LABELS[history.newStatus.toLowerCase() as OrderStatus] || history.newStatus}
                    </p>
                    <p className="text-[11px] text-gray-500 mt-0.5 m-0">
                      {new Date(history.createdAt).toLocaleString()} {history.changedByName ? `by ${history.changedByName}` : history.changedBy && history.changedBy >= 1000 ? `by User #${history.changedBy}` : history.changedBy ? "(user not recorded)" : "(System)"}
                    </p>
                    {history.remarks && (
                      <p className="text-xs mt-1 italic p-2 rounded-lg bg-gray-100 dark:bg-gray-800/50 m-0" style={{ color: text }}>
                        {history.remarks}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Summary Section */}
          <div className="mt-8 flex justify-start">
            <div className="w-full sm:w-1/2 p-4 rounded-xl border flex flex-col gap-2" style={{ borderColor: border, background: `${border}10` }}>
              <div className="flex justify-between items-center">
                <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: muted }}>Subtotal</span>
                <span className="text-sm font-bold" style={{ color: text }}>₱{pricing.subtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
              </div>
              {savedPwd && (
                <>
                  <div className="flex justify-between items-center text-red-500">
                    <span className="text-[11px] font-bold uppercase tracking-wider">
                      {idTypeLabel(order.seniorPwdType)} discount{pwdItemName ? ` · 1 × ${pwdItemName}` : ""}
                    </span>
                    <span className="text-sm font-bold">- {peso2(savedPwd.discountAmount)}</span>
                  </div>
                  <p className="text-[11px] m-0" style={{ color: muted }}>
                    {savedPwd.ruleSummary}{savedPwd.reductionMessage ? `. ${savedPwd.reductionMessage}` : ""}
                  </p>
                </>
              )}
              {isPwdOrder && !savedPwd && (
                <>
                  <div className="flex justify-between items-center text-red-500">
                    <span className="text-[11px] font-bold uppercase tracking-wider">VAT Exemption (12%)</span>
                    <span className="text-sm font-bold">- ₱{pricing.vatExempt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>
                  <div className="flex justify-between items-center text-red-500">
                    <span className="text-[11px] font-bold uppercase tracking-wider">Senior/PWD Discount (20%)</span>
                    <span className="text-sm font-bold">- ₱{pricing.discount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>
                </>
              )}
              <div className="border-t pt-2 flex justify-between items-center" style={{ borderColor: border }}>
                <span className="text-sm font-bold uppercase tracking-wider" style={{ color: text }}>Total Price</span>
                <span className="text-2xl font-bold" style={{ color: primary }}>
                  ₱{pricing.total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              {(order.refundedAmount ?? 0) > 0 && (
                <>
                  <div className="flex justify-between items-center text-red-500">
                    <span className="text-[11px] font-bold uppercase tracking-wider">Refunded via {refundMethodOf(order)}</span>
                    <span className="text-sm font-bold">- ₱{(order.refundedAmount ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: muted }}>Net Sale</span>
                    <span className="text-sm font-bold" style={{ color: text }}>₱{(pricing.total - (order.refundedAmount ?? 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>
                </>
              )}
              {showRefundWindow && (
                <div className="flex justify-between items-center gap-3">
                  <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: muted }}>
                    {refundWindowClosed ? "Refund window ended" : "Refundable until"}
                  </span>
                  <span className={`text-xs font-bold text-right ${refundWindowClosed ? "text-red-500" : ""}`} style={refundWindowClosed ? undefined : { color: text }}>
                    {refundDeadlineText}
                  </span>
                </div>
              )}
              {order.amountTendered != null && (
                <>
                  <div className="flex justify-between items-center mt-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Amount Paid (Cash)</span>
                    <span className="text-sm font-bold text-gray-600 dark:text-gray-400">
                      ₱{order.amountTendered.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div className="flex justify-between items-center border-t border-dashed border-gray-300 dark:border-gray-600 mt-1 pt-1">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Change</span>
                    <span className="text-sm font-bold text-gray-600 dark:text-gray-400">
                      ₱{(order.changeAmount ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-2 sm:gap-3 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-4 border-t sticky bottom-0 bg-gray-50 dark:bg-gray-900/50 sm:rounded-b-2xl no-print"
          style={{ borderColor: border }}
        >
          {/* Actions Left: Cancel / Refund / Review Refund */}
          <div className="grid grid-cols-2 gap-2 empty:hidden sm:flex sm:items-center [&>button]:w-full sm:[&>button]:w-auto [&>button]:py-2.5 sm:[&>button]:py-2 [&>button:only-child]:col-span-2">
            {/* Cancel Order Button: managers and administrators only. Only for institutional orders on a
                GCash downpayment (client backed out; downpayment kept, stock returned). Paid orders use
                Void, Failed Delivery or Refund instead. */}
            {isAuthorizedToEdit && isInstitutional && isPartiallyPaid && ["pending", "awaiting_stock", "processing"].includes(order.status) && onStatusUpdate && (
              <button
                onClick={() => setCancelToConfirm(true)}
                className="px-4 py-2 text-xs font-bold text-red-600 border border-red-500/40 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/20 active:scale-95 transition-all"
              >
                Cancel Order
              </button>
            )}

            {/* Request Void Button (For pending/completed orders) */}
            {canRequestVoid && !isPartlyRefunded && !["shipped", "void_requested", "voided", "refund_requested", "refunded", "cancelled", "rejected"].includes(order.status) && onRequestVoid && (
              <button
                onClick={onRequestVoid}
                disabled={voidAttemptsLeft === 0}
                title={attemptsTitle("void", voidAttemptsLeft, order.voidRejections)}
                className="px-4 py-2 text-xs font-bold text-amber-950 bg-amber-500 rounded-lg hover:bg-amber-400 active:scale-95 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-amber-500 disabled:active:scale-100"
              >
                Request Void{(order.voidRejections ?? 0) > 0 && voidAttemptsLeft > 0 ? ` (${voidAttemptsLeft} left)` : ""}
              </button>
            )}

            {/* Approve Void */}
            {order.status === "void_requested" && onApplyVoid && canApproveVoid && (
              <button
                onClick={onApplyVoid}
                disabled={ownRequest || !voidableToday}
                aria-describedby={ownRequest ? "own-request-note" : undefined}
                title={
                  !voidableToday
                    ? "Voids can only be approved on the day the order was made. Reject this request, then request a refund."
                    : ownRequest
                      ? "You requested this void. A different manager has to approve it."
                      : undefined
                }
                className="px-4 py-2 text-xs font-bold text-white bg-primary rounded-lg hover:bg-primary/90 active:scale-95 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-primary disabled:active:scale-100"
              >
                Approve Void
              </button>
            )}

            {/* Reject Void */}
            {order.status === "void_requested" && onRejectVoid && canRejectVoid && (
              <button
                onClick={onRejectVoid}
                className="px-4 py-2 text-xs font-bold text-white bg-red-600 rounded-lg hover:bg-red-700 active:scale-95 transition-all shadow-sm"
              >
                Reject Void
              </button>
            )}

            {/* Failed Delivery: Lalamove couldn't deliver a shipped institutional order. Files a refund
                request ("Item not delivered", proof required); approval restocks the returned goods. */}
            {canRequestRefund && isShippedInstitutional && onRequestRefund && (
              <button
                onClick={onRequestRefund}
                disabled={refundAttemptsLeft === 0}
                title={attemptsTitle("refund", refundAttemptsLeft, order.refundRejections)}
                className="px-4 py-2 text-xs font-bold text-white bg-red-600 rounded-lg hover:bg-red-700 active:scale-95 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-red-600 disabled:active:scale-100"
              >
                Failed Delivery
              </button>
            )}

            {/* Request Refund Button: cashier capability (Order Management write). Paid
                institutional orders become eligible after delivery (Completed). */}
            {canRequestRefund && !isPartlyRefunded && (order.status === "completed" || (!isInstitutional && order.paymentStatus === "paid" && !isShippedInstitutional)) && !["refund_requested", "refunded", "cancelled", "rejected", "void_requested", "voided"].includes(order.status) && onRequestRefund && (
              <button
                onClick={onRequestRefund}
                disabled={refundWindowClosed || refundAttemptsLeft === 0}
                title={
                  refundWindowClosed && refundDeadlineText
                    ? `The refund window ended on ${refundDeadlineText}.`
                    : attemptsTitle("refund", refundAttemptsLeft, order.refundRejections)
                }
                className="px-4 py-2 text-xs font-bold text-white bg-red-600 rounded-lg hover:bg-red-700 active:scale-95 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-red-600 disabled:active:scale-100"
              >
                Request Refund{(order.refundRejections ?? 0) > 0 && refundAttemptsLeft > 0 ? ` (${refundAttemptsLeft} left)` : ""}
              </button>
            )}

            {/* Approve Refund Button: manager capability (Order Management approve) when status is refund_requested */}
            {order.status === "refund_requested" && onApplyRefund && canApproveRefund && (
              <button
                onClick={onApplyRefund}
                disabled={ownRequest}
                aria-describedby={ownRequest ? "own-request-note" : undefined}
                title={ownRequest ? "You requested this refund. A different manager has to approve it." : undefined}
                className="px-4 py-2 text-xs font-bold text-white bg-primary rounded-lg hover:bg-primary/90 active:scale-95 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-primary disabled:active:scale-100"
              >
                Approve Refund
              </button>
            )}

            {/* Reject Refund Button: manager capability (Order Management approve) when status is refund_requested */}
            {order.status === "refund_requested" && onRejectRefund && canRejectRefund && (
              <button
                onClick={onRejectRefund}
                className="px-4 py-2 text-xs font-bold text-white bg-red-600 rounded-lg hover:bg-red-700 active:scale-95 transition-all shadow-sm"
              >
                Reject Refund
              </button>
            )}
          </div>

          {/* Actions Right: Waybill & Close */}
          <div className="flex items-center gap-2 sm:ml-auto [&>button]:flex-1 sm:[&>button]:flex-none">
            {/* api-pos#98: provisional transaction summary of a confirmed sale; not a BIR sales invoice */}
            {canViewSummary && (
              <button
                type="button"
                onClick={() => setShowSummary(true)}
                className="px-5 py-2 rounded-lg text-sm font-medium text-primary border transition-colors hover:bg-primary/5 cursor-pointer"
                style={{ borderColor: border }}
              >
                Transaction Summary
              </button>
            )}
            {isWebOrder && (
              <button
                onClick={() => window.print()}
                className="px-5 py-2 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-250 border transition-colors hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer"
                style={{ borderColor: border }}
              >
                Print Waybill
              </button>
            )}
            <Button type="button" variant="outline" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>

        {/* Printable Waybill Area */}
        {createPortal(
          <div id="waybill-print-root">
        <div id="printable-waybill" className="hidden p-8 bg-white text-black font-sans w-full max-w-[800px] mx-auto">
          <div className="border-b-2 border-dashed border-gray-400 pb-4 mb-6 flex justify-between items-start">
            <div>
              <h1 className="text-2xl font-black tracking-tight text-gray-900 uppercase">DELIVERY WAYBILL</h1>
              <p className="text-sm font-bold text-gray-600 mt-1">Order Ref: <span className="font-mono text-black">{order.id}</span></p>
              <p className="text-xs text-gray-500 mt-0.5">Date: {order.date}</p>
            </div>
            <div className="text-right">
              <span className="inline-block px-3 py-1 bg-black text-white text-xs font-black uppercase rounded tracking-wider">
                {order.type}
              </span>
              <p className="text-xs font-bold text-gray-500 mt-2">Location: {order.location}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-8 mb-6">
            <div>
              <p className="text-[10px] font-bold uppercase text-gray-500 mb-1 tracking-wider">Delivery Recipient</p>
              <p className="text-sm font-black text-black">{order.customer}</p>
              <p className="text-xs text-gray-700 mt-1">Status: <span className="font-bold uppercase">{order.paymentStatus === 'paid' ? 'Paid' : 'COD (Pending)'}</span></p>
            </div>
            <div className="text-right flex flex-col items-end">
              <p className="text-[10px] font-bold uppercase text-gray-500 mb-1 tracking-wider">Payment Method</p>
              <p className="text-sm font-black uppercase text-black">{isWebOrder ? 'Cashless COD / E-Wallet / Card' : 'COD'}</p>
            </div>
          </div>

          {/* Items Table */}
          <div className="border border-black rounded-lg overflow-hidden mb-6">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-gray-100 border-b border-black">
                  <th className="px-4 py-2 text-xs font-bold uppercase text-black">Item Description</th>
                  <th className="px-4 py-2 text-xs font-bold uppercase text-center text-black w-20">Qty</th>
                  <th className="px-4 py-2 text-xs font-bold uppercase text-right text-black w-28">Price</th>
                  <th className="px-4 py-2 text-xs font-bold uppercase text-right text-black w-28">Total</th>
                </tr>
              </thead>
              <tbody>
                {order.items.map((item, idx) => (
                  <tr key={idx} className="border-b border-gray-300 last:border-b-0">
                    <td className="px-4 py-3">
                      <p className="text-sm font-bold text-black">{item.name}</p>
                      <p className="text-xs text-gray-500 mt-0.5">{item.variation}</p>
                    </td>
                    <td className="px-4 py-3 text-sm font-bold text-center text-black">
                      {item.quantity}
                    </td>
                    <td className="px-4 py-3 text-sm text-right text-black">
                      ₱{item.price.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 text-sm font-bold text-right text-black">
                      ₱{(item.quantity * item.price).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-between items-start gap-8">
            <div className="w-1/2">
              {order.remarks && (
                <div className="p-3 bg-gray-100 rounded-lg border border-dashed border-gray-400">
                  <p className="text-[10px] font-bold uppercase text-gray-500 mb-1">Notes / Remarks</p>
                  <p className="text-xs text-gray-700 font-medium">{order.remarks}</p>
                </div>
              )}
            </div>

            <div className="w-1/2 flex flex-col items-end">
              <div className="w-full border-t border-black pt-3 flex flex-col gap-1 text-sm mb-6">
                <div className="flex justify-between">
                  <span className="font-bold text-gray-500">Subtotal</span>
                  <span>₱{pricing.subtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
                {savedPwd && (
                  <>
                    <div className="flex justify-between text-red-600">
                      <span>{idTypeLabel(order.seniorPwdType)} discount{pwdItemName ? ` (1 × ${pwdItemName})` : ""}</span>
                      <span>- {peso2(savedPwd.discountAmount)}</span>
                    </div>
                    <div className="text-[10px] text-gray-500 text-right">{savedPwd.ruleSummary}</div>
                  </>
                )}
                {isPwdOrder && !savedPwd && (
                  <>
                    <div className="flex justify-between text-red-600">
                      <span>VAT Exemption (12%)</span>
                      <span>- ₱{pricing.vatExempt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                    <div className="flex justify-between text-red-600">
                      <span>Senior/PWD Discount (20%)</span>
                      <span>- ₱{pricing.discount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                  </>
                )}
                <div className="border-t border-black pt-2 flex justify-between font-black text-base">
                  <span>Total Price</span>
                  <span>₱{pricing.total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              </div>

              {XENDIT_ENABLED && order.paymentUrl && order.paymentStatus?.toLowerCase() !== "paid" && (
                <div className="flex flex-col items-center border border-black p-3 bg-white rounded-xl shadow-sm">
                  <img
                    src={`https://api.qrserver.com/v1/create-qr-code/?size=120x120&data=${encodeURIComponent(order.paymentUrl)}`}
                    alt="Payment QR"
                    className="w-[120px] h-[120px]"
                  />
                  <span className="text-[8px] font-black uppercase text-black tracking-wider mt-1.5">
                    Scan to Pay
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>
          </div>,
          document.body
        )}

        <style>{`
          @media print {
            /* Collapse everything so it takes no layout space */
            html, body {
              height: auto !important;
              overflow: visible !important;
            }
            body * {
              visibility: hidden;
            }
            /* Hide the main app content entirely so it produces no pages */
            body > *:not(#waybill-print-root) {
              display: none !important;
            }
            #printable-waybill, #printable-waybill * {
              visibility: visible;
            }
            #printable-waybill {
              position: static !important;
              display: block !important;
              width: 100% !important;
              max-width: 100% !important;
              margin: 0 !important;
          }
        `}</style>
        </div>
      </div>

      {canViewSummary && (
        <TransactionSummaryDialog
          orderId={summaryOrderId}
          orderNumber={order.orderNumber}
          source="order-management"
          open={showSummary}
          onOpenChange={setShowSummary}
        />
      )}

      {onConfirmDelivery && (
        <ConfirmDeliveryDialog
          isOpen={showConfirmDelivery && canConfirmDelivery}
          onClose={() => setShowConfirmDelivery(false)}
          order={order}
          onSubmit={onConfirmDelivery}
        />
      )}

      {/* Status Change Confirmation Modal */}
      {showShipment && (
        <>
          <div
            onClick={() => !savingShipment && setShowShipment(false)}
            style={{ position: "fixed", inset: 0, zIndex: 100001, backgroundColor: "rgba(0, 0, 0, 0.6)", backdropFilter: "blur(4px)" }}
          />
          <div
            style={{
              position: "fixed",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              zIndex: 100002,
              width: "calc(100% - 32px)",
              maxWidth: 400,
              backgroundColor: cardBg,
              borderRadius: "var(--modal-top-radius, 1rem) var(--modal-top-radius, 1rem) var(--modal-bottom-radius, 1rem) var(--modal-bottom-radius, 1rem)",
              boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <div style={{ padding: "16px 24px", borderBottom: `1px solid ${border}` }}>
              <div className="flex items-center justify-between gap-3">
                <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0, color: text }}>
                  Confirm Shipment
                </h2>
              </div>
            </div>
            <div style={{ padding: "24px" }}>
              <div className="mb-4 rounded-xl border border-gray-200 dark:border-gray-700 px-3.5 py-3">
                <p className="text-sm font-semibold m-0" style={{ color: text }}>I booked it myself</p>
                <p className="text-xs m-0 mt-1 text-gray-500 dark:text-gray-400">
                  Book the rider in the Lalamove app, then paste that booking&apos;s share link. POS records the
                  link on this order so anyone can open it. POS doesn&apos;t create or charge another booking.
                </p>
              </div>
              <label htmlFor="shipment-courier-reference" className="block text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">Lalamove share link (required)</label>
              <input id="shipment-courier-reference" type="url" inputMode="url" autoComplete="off" spellCheck={false} required maxLength={SHARE_LINK_MAX}
                className="w-full px-3.5 py-2.5 rounded-xl border text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20 border-gray-200 dark:border-gray-700"
                aria-describedby={shipmentLink && shipmentLinkError ? "shipment-courier-error shipment-courier-guide" : "shipment-courier-guide"}
                aria-invalid={shipmentLink !== "" && shipmentLinkError !== null}
                placeholder="https://share.lalamove.com/…"
                value={shipmentReference} disabled={savingShipment}
                onChange={(event) => setShipmentReference(event.target.value)} />
              {shipmentLink !== "" && shipmentLinkError && (
                <p id="shipment-courier-error" role="alert" className="mt-2 text-xs text-red-700 dark:text-red-300">{shipmentLinkError}</p>
              )}
              <p id="shipment-courier-guide" className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                In the Lalamove app, open the booking and share its tracking link. Paste the whole link, starting with https://.
                POS checks only the link&apos;s format. It doesn&apos;t confirm that the booking exists, and it doesn&apos;t turn on live courier status.
                The link is read-only in Confirm Delivery.
              </p>
              {canLinkAtShipment && (
                <div className="mt-4">
                  <label htmlFor="shipment-booking-id" className="block text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-1">Lalamove order ID (optional)</label>
                  <input id="shipment-booking-id" inputMode="numeric" autoComplete="off" spellCheck={false} maxLength={80}
                    className="w-full px-3.5 py-2.5 rounded-xl border text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-brand-500/20 border-gray-200 dark:border-gray-700"
                    aria-describedby={shipmentBookingError ? "shipment-booking-error shipment-booking-guide" : "shipment-booking-guide"}
                    aria-invalid={shipmentBookingError !== null}
                    placeholder="e.g. 107900701184"
                    value={shipmentBookingRaw} disabled={savingShipment}
                    onChange={(event) => setShipmentBookingRaw(event.target.value)} />
                  {shipmentBookingError && (
                    <p id="shipment-booking-error" role="alert" className="mt-2 text-xs text-red-700 dark:text-red-300">{shipmentBookingError}</p>
                  )}
                  <p id="shipment-booking-guide" className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                    Add it to show the courier&apos;s live status on this order and get notified when Lalamove delivers it. POS only reads the booking and never books or charges a delivery. You can also link it later.
                  </p>
                </div>
              )}
            </div>
            <div
              style={{
                padding: "12px 24px",
                borderTop: `1px solid ${border}`,
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                backgroundColor: `${border}10`,
              }}
            >
              <button
                disabled={savingShipment} onClick={() => setShowShipment(false)}
                style={{ padding: "8px 16px", borderRadius: 8, border: `1px solid ${border}`, background: cardBg, color: text, fontSize: 14, fontWeight: 600, cursor: "pointer" }}
              >
                Cancel
              </button>
              <button
                className="disabled:opacity-50"
                disabled={savingShipment || !onStatusUpdate || !validShipmentLink}
                onClick={async () => {
                  if (!shipmentSave.begin()) return;
                  try {
                    if (await onStatusUpdate?.("shipped", shipmentLink) !== false) {
                      setShowShipment(false);
                      // Shipped either way; a failed link is reported and can be retried from the order.
                      if (canLinkAtShipment && shipmentBookingId) {
                        try {
                          const tracking = readCourierTracking(await linkCourierBooking(order.id, shipmentBookingId));
                          if (tracking) onTrackingChange?.(order.id, tracking);
                          toast.success({ title: "Lalamove booking linked", meta: "Courier status now shows on this order" });
                        } catch (error) {
                          toast.error(`Shipped, but the Lalamove booking wasn't linked: ${error instanceof Error ? error.message : "try again"}. Link it from the order's Courier section.`);
                        }
                      }
                    }
                  } finally {
                    shipmentSave.end();
                  }
                }}
                aria-busy={savingShipment}
                style={{ padding: "8px 16px", borderRadius: 8, border: "none", background: primary, color: "white", fontSize: 14, fontWeight: 600, cursor: savingShipment ? "wait" : "pointer" }}
              >
                {savingShipment ? "Saving…" : "Confirm"}
              </button>
            </div>
          </div>
        </>
      )}

      {/* Complete Payment Confirmation Modal */}
      {completePaymentToConfirm && (
        <>
          <div
            onClick={() => { if (!isCompletingPayment) setCompletePaymentToConfirm(false); }}
            style={{ position: "fixed", inset: 0, zIndex: 100001, backgroundColor: "rgba(0, 0, 0, 0.6)", backdropFilter: "blur(4px)" }}
          />
          <div
            style={{
              position: "fixed",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              zIndex: 100002,
              width: "calc(100% - 32px)",
              maxWidth: 480,
              maxHeight: "calc(100vh - 32px)",
              backgroundColor: cardBg,
              borderRadius: "var(--modal-top-radius, 1rem) var(--modal-top-radius, 1rem) var(--modal-bottom-radius, 1rem) var(--modal-bottom-radius, 1rem)",
              boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <div style={{ padding: "16px 24px", borderBottom: `1px solid ${border}` }}>
              <div className="flex items-center justify-between gap-3">
                <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0, color: text }}>
                  Confirm Remaining Payment
                </h2>
              </div>
            </div>
            <div style={{ padding: "24px", overflowY: "auto" }}>
              <GcashWalletCheckFields
                check={balanceCheck}
                stage="Final payment"
                amount={remainingBalance}
                disabled={isCompletingPayment}
                idPrefix={`order-${order.id}`}
              />
              <p style={{ margin: "16px 0 0", fontSize: 13, color: muted }}>
                Check the company GCash wallet for Order {order.orderNumber ?? `#${order.id}`}: confirm only after this amount has arrived.
                The order will be marked fully paid and moved to Paid (ready for shipment).
              </p>
              {paymentPending && (
                <div role="status" style={{ margin: "16px 0 0", padding: "10px 12px", borderRadius: 8, background: "rgba(245, 158, 11, 0.12)", color: text, fontSize: 13 }}>
                  <strong>Confirmation pending.</strong> {paymentPending}
                </div>
              )}
            </div>
            <div
              style={{
                padding: "12px 24px",
                borderTop: `1px solid ${border}`,
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                backgroundColor: `${border}10`,
              }}
            >
              <button
                disabled={isCompletingPayment}
                onClick={() => setCompletePaymentToConfirm(false)}
                style={{ padding: "8px 16px", borderRadius: 8, border: `1px solid ${border}`, background: cardBg, color: text, fontSize: 14, fontWeight: 600, cursor: "pointer" }}
              >
                Cancel
              </button>
              {paymentPending ? (
                <button
                  disabled={isCompletingPayment}
                  onClick={checkRemainingPayment}
                  style={{
                    padding: "8px 16px", borderRadius: 8, border: "none", background: primary, color: "white", fontSize: 14, fontWeight: 600,
                    cursor: isCompletingPayment ? "wait" : "pointer", opacity: isCompletingPayment ? 0.6 : 1,
                  }}
                >
                  {isCompletingPayment ? "Checking..." : "Check again"}
                </button>
              ) : (
                <button
                  disabled={!balanceCheck.ready || isCompletingPayment}
                  onClick={confirmRemainingPayment}
                  style={{
                    padding: "8px 16px", borderRadius: 8, border: "none", background: primary, color: "white", fontSize: 14, fontWeight: 600,
                    cursor: isCompletingPayment ? "wait" : !balanceCheck.ready ? "not-allowed" : "pointer",
                    opacity: isCompletingPayment || !balanceCheck.ready ? 0.6 : 1,
                  }}
                >
                  {isCompletingPayment ? "Confirming..." : "Confirm payment"}
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {/* Cancel Confirmation Modal */}
      {cancelToConfirm && (
        <>
          <div
            onClick={() => { if (!statusChange.pending) setCancelToConfirm(false); }}
            style={{ position: "fixed", inset: 0, zIndex: 100001, backgroundColor: "rgba(0, 0, 0, 0.6)", backdropFilter: "blur(4px)" }}
          />
          <div
            style={{
              position: "fixed",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              zIndex: 100002,
              width: "calc(100% - 32px)",
              maxWidth: 400,
              backgroundColor: cardBg,
              borderRadius: "var(--modal-top-radius, 1rem) var(--modal-top-radius, 1rem) var(--modal-bottom-radius, 1rem) var(--modal-bottom-radius, 1rem)",
              boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <div style={{ padding: "16px 24px", borderBottom: `1px solid ${border}` }}>
              <div className="flex items-center justify-between gap-3">
                <h2 style={{ fontSize: 18, fontWeight: 600, margin: 0, color: "#dc2626" }}>
                  Cancel Order
                </h2>
              </div>
            </div>
            <div style={{ padding: "24px" }}>
              <p style={{ margin: 0, fontSize: 14, color: muted }}>
                Cancel Order {order.orderNumber ?? `#${order.id}`}? The downpayment of{" "}
                <span style={{ fontWeight: "bold", color: text }}>₱{amountPaid.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>{" "}
                is non-refundable and stays in sales. The items go back to stock. This can't be undone.
              </p>
            </div>
            <div
              style={{
                padding: "12px 24px",
                borderTop: `1px solid ${border}`,
                display: "flex",
                justifyContent: "flex-end",
                gap: 8,
                backgroundColor: `${border}10`,
              }}
            >
              <button
                disabled={statusChange.pending}
                onClick={() => setCancelToConfirm(false)}
                style={{ padding: "8px 16px", borderRadius: 8, border: `1px solid ${border}`, background: cardBg, color: text, fontSize: 14, fontWeight: 600, cursor: "pointer" }}
              >
                Keep Order
              </button>
              <button
                disabled={statusChange.pending}
                aria-busy={statusChange.pending}
                onClick={cancelOrder}
                style={{
                  padding: "8px 16px", borderRadius: 8, border: "none", background: "#dc2626", color: "white", fontSize: 14, fontWeight: 600,
                  cursor: statusChange.pending ? "wait" : "pointer", opacity: statusChange.pending ? 0.6 : 1,
                }}
              >
                {statusChange.pending ? "Cancelling…" : "Yes, Cancel"}
              </button>
            </div>
          </div>
        </>
      )}
    </>
  );

  return createPortal(modalContent, document.body);
}

/** "2 refunded · 1 awaiting refund" under an order line. Nothing for a whole-order refund (the status says it). */
function RefundNote({ item, orderRefunded }: { item: Order["items"][number]; orderRefunded: boolean }) {
  const refunded = item.refundedQuantity ?? 0;
  const waiting = item.pendingRefundQuantity ?? 0;
  if (orderRefunded || (refunded === 0 && waiting === 0)) return null;
  return (
    <span className="block mt-0.5 text-[11px] font-semibold text-red-500">
      {[refunded > 0 ? `${refunded} refunded` : null, waiting > 0 ? `${waiting} awaiting refund` : null].filter(Boolean).join(" · ")}
    </span>
  );
}
