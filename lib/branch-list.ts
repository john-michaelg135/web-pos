import { apiClient } from "@/components/module-pos/api";
import { sharedRead } from "@/lib/shared-read";

/**
 * Every branch, as GET /api-pos/locations lists them. Stock Management and its receiving form each ask for it on the
 * same page; identical reads still waiting share one request (api-pos#78). After a branch is changed, pass `fresh`
 * so the list isn't one that was already on its way before the change.
 */
export const readBranches = (options: { fresh?: boolean } = {}) =>
  sharedRead("/api-pos/locations", (signal) => apiClient.apiPos.locationsList({ signal }).then((r) => r.data), options);
