import { sharedRead } from "@/lib/shared-read";

// api-pos#84: Location Management reads the staff directory (Portal staff with their POS branch assignments) only
// when the Staff tab or a branch roster needs it. Identical reads still waiting share one request (api-pos#78);
// `who` (the signed-in user) keeps two people's reads apart.

export interface PosUserRow {
  authUserId: string;
  username: string;
  fullName: string;
  email: string;
  role: string;
  locations: {
    id: number;
    locationId: number;
    locationName: string;
    locationType: string;
    isPrimary: boolean;
  }[];
}

const URL = "/api/pos-users";

const load = async (signal: AbortSignal): Promise<PosUserRow[]> => {
  const res = await fetch(URL, { cache: "no-store", credentials: "same-origin", signal });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message || `Request failed (${res.status})`);
  }
  const body = await res.json();
  return Array.isArray(body.users) ? body.users : [];
};

/** Every POS-eligible employee and where each is assigned. After an assignment changes, pass `fresh`. */
export const readStaffDirectory = (options: { who: string; fresh?: boolean; signal?: AbortSignal }) =>
  sharedRead(URL, load, { scope: options.who, fresh: options.fresh, signal: options.signal });
