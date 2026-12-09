import { apiClient } from "@/components/module-pos/api";
import type { StockResponseDto } from "@/components/module-pos/api/api";
import type { StockInventoryMovement } from "@/components/module-pos/StockInventoryTable";
import { sharedRead } from "@/lib/shared-read";

// api-pos#82: Stock Management reads only what the open tab or item needs, each scoped to a branch. Identical
// reads still waiting share one request through sharedRead (api-pos#78), keyed by everything the answer depends
// on: the URL with its parameters, and `who` (the signed-in user) so two people's reads never meet.

export type StockReadOptions = { who: string; signal?: AbortSignal; fresh?: boolean };

const query = (params: Record<string, string | number | undefined | null>) => {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== "") search.set(name, String(value));
  const text = search.toString();
  return text ? `?${text}` : "";
};

const get = <T,>(url: string, { who, signal, fresh }: StockReadOptions) =>
  sharedRead(url, (s) => apiClient.instance.get<T>(url, { signal: s }).then((r) => r.data), { scope: who, signal, fresh });

/** Current levels at one branch, or (no branch) every branch this person may see. */
export const readStockLevels = (locationId: number | null, options: StockReadOptions) =>
  get<StockResponseDto[]>(`/api-pos/inventory/stock/all${query({ locationId })}`, options).then((data) => (Array.isArray(data) ? data : []));

/** One item's movement history at one branch, for the item dialog. */
export const readItemMovements = (locationId: number, variationId: number, options: StockReadOptions) =>
  get<StockInventoryMovement[]>(`/api-pos/inventory/stock/movements${query({ locationId, variationId })}`, options)
    .then((data) => (Array.isArray(data) ? data : []));

export type OpenRequestCount = { variationId: number; locationId: number; count: number };

/** Open requests to IMS per item and branch, for the chips on Stock Levels. */
export const readOpenRequestCounts = (locationId: number | null, options: StockReadOptions) =>
  get<OpenRequestCount[]>(`/api-pos/stock-requests/open-counts${query({ locationId })}`, options).then((data) => (Array.isArray(data) ? data : []));

export type StockReceipt = {
  receivingId: number;
  variationId: number;
  variationName: string;
  productName: string;
  locationId: number;
  locationName: string;
  quantityReceived: number;
  transferId?: string | null;
  notes?: string | null;
  receivedAt: string;
};

export type StockReceiptPage = { items: StockReceipt[]; page: number; pageSize: number; total: number };

/** One page of the Stock History Log, newest first. A page past the end comes back as the last page. */
export const readReceiptPage = (
  params: { locationId: number | null; search: string; page: number; pageSize: number },
  options: StockReadOptions,
) => get<StockReceiptPage>(`/api-pos/inventory/stock-receiving/page${query(params)}`, options);
