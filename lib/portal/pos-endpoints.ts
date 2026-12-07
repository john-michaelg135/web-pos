export type PosProxyMethod = "GET" | "POST" | "PUT";

// Only these api-pos endpoints are reachable through the browser proxy (/api/pos/...).
const PROOF_READ = /^order-management\/orders\/\d+\/(delivery-proof|refund-proof|gcash-receipts\/\d{1,10})$/;
const ORDER_ACTION =
  /^order-management\/orders\/\d+\/(approve-void|reject-void|request-void|approve-refund|reject-refund|request-refund|complete-payment|confirm-institutional-delivery|status|courier-booking)$/;
// Lalamove courier tracking (issue #31): whether it is on, then check or refresh a linked booking.
// Credentials stay in api-pos; these only carry a booking ID.
const COURIER_CAPABILITY = "order-management/courier-tracking/capability";
const COURIER_ACTION = /^order-management\/orders\/\d+\/courier-booking\/(preview|refresh)$/;
const COURIER_CURRENT = /^order-management\/orders\/\d+\/courier-booking$/;
// api-pos issue #66: what became of one Complete Payment attempt whose answer was lost.
const PAYMENT_ATTEMPT = /^order-management\/orders\/\d+\/complete-payment\/[A-Za-z0-9-]{1,100}$/;
// A stock loss's signature image (Stock Losses → View). api-pos checks manager role and branch.
const STOCK_LOSS_SIGNATURE = /^inventory\/adjustments\/losses\/\d{1,10}\/signature$/;
// Proof photo uploads: request a signed upload address, then confirm it. Photo bytes never pass here.
const PROOF_UPLOAD = /^order-management\/orders\/\d+\/proof-uploads\/(delivery|refund|gcash-receipt)(\/confirm)?$/;
// GCash wallet check (issue #28): is a reference unused, and a checkout receipt upload before the sale exists.
const GCASH_REFERENCE_CHECK = "order-entry/gcash-references/availability";
const GCASH_CHECKOUT_RECEIPT = /^order-entry\/gcash-receipt-uploads(\/confirm)?$/;
// The staff bell: read the feed and count, mark one or all read, and get a live-updates ticket.
const BELL_READ = /^notifications(\/unread-count)?$/;
const BELL_ACTION = /^notifications\/(\d{1,18}\/read|read-all|live-ticket)$/;

export function isAllowedPosEndpoint(method: PosProxyMethod, endpoint: string): boolean {
  switch (method) {
    case "GET":
      return /^inventory\/stock\/[1-9]\d{0,9}\/signers$/.test(endpoint) || PROOF_READ.test(endpoint) || BELL_READ.test(endpoint) || STOCK_LOSS_SIGNATURE.test(endpoint)
        || endpoint === GCASH_REFERENCE_CHECK
        // Ticket #29: only whether the manager has a PIN; the PIN itself is never readable.
        || endpoint === "user-pin/status"
        || endpoint === COURIER_CAPABILITY
        // The saved courier status (no Lalamove call), polled while an order is open.
        || COURIER_CURRENT.test(endpoint)
        || PAYMENT_ATTEMPT.test(endpoint);
    case "PUT":
      return ORDER_ACTION.test(endpoint);
    case "POST":
      // user-pin: issue a first or replacement manager PIN after an account password check (password in the body only).
      return endpoint === "user-pin" || PROOF_UPLOAD.test(endpoint) || BELL_ACTION.test(endpoint) || GCASH_CHECKOUT_RECEIPT.test(endpoint)
        || COURIER_ACTION.test(endpoint);
  }
}
