import { StatusBadge, type StatusTone } from "./StatusBadge";
import { STATUS_LABELS, type OrderStatus } from "./types";

const tones: Record<OrderStatus, StatusTone> = {
  pending: "neutral", awaiting_stock: "amber", processing: "blue", paid: "green",
  ready_for_delivery: "purple", shipped: "amber", delivered: "green", completed: "green",
  rejected: "red", cancelled: "neutral", refund_requested: "purple", refunded: "neutral",
  void_requested: "purple", voided: "neutral",
};

// The Refunds and Voids tabs already say which kind of request it is; the badge just says "Request", in full.
const BADGE_LABELS: Partial<Record<OrderStatus, string>> = {
  refund_requested: "Request",
  void_requested: "Request",
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return <StatusBadge tone={tones[status] ?? "neutral"}>{BADGE_LABELS[status] ?? STATUS_LABELS[status]}</StatusBadge>;
}
