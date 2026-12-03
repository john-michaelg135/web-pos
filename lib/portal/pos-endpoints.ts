export type PosProxyMethod = "GET" | "POST" | "PUT";

// Only these api-pos endpoints are reachable through the browser proxy (/api/pos/...).
const PROOF_READ = /^order-management\/orders\/\d+\/(delivery-proof|refund-proof)$/;
const ORDER_ACTION =
  /^order-management\/orders\/\d+\/(approve-void|reject-void|request-void|approve-refund|reject-refund|request-refund|complete-payment|confirm-institutional-delivery|status)$/;
// A stock loss's signature image (Stock Losses → View). api-pos checks manager role and branch.
const STOCK_LOSS_SIGNATURE = /^inventory\/adjustments\/losses\/\d{1,10}\/signature$/;
// Proof photo uploads: request a signed upload address, then confirm it. Photo bytes never pass here.
const PROOF_UPLOAD = /^order-management\/orders\/\d+\/proof-uploads\/(delivery|refund)(\/confirm)?$/;
// The staff bell: read the feed and count, mark one or all read, and get a live-updates ticket.
const BELL_READ = /^notifications(\/unread-count)?$/;
const BELL_ACTION = /^notifications\/(\d{1,18}\/read|read-all|live-ticket)$/;

export function isAllowedPosEndpoint(method: PosProxyMethod, endpoint: string): boolean {
  switch (method) {
    case "GET":
      return /^inventory\/stock\/[1-9]\d{0,9}\/signers$/.test(endpoint) || PROOF_READ.test(endpoint) || BELL_READ.test(endpoint) || STOCK_LOSS_SIGNATURE.test(endpoint);
    case "PUT":
      return ORDER_ACTION.test(endpoint);
    case "POST":
      // user-pin: reveal the manager PIN after an account password check (password in the body only).
      return endpoint === "user-pin" || PROOF_UPLOAD.test(endpoint) || BELL_ACTION.test(endpoint);
  }
}
