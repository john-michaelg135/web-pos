import type { Staff } from "./client";

/** Set by the guard once the Enterprise Portal has allowed the page; never trusted from a browser. */
export const STAFF_HEADER = "x-pos-staff";
export const MODULE_HEADER = "x-pos-module";
/** Modules the Portal granted that the Staff member's POS Role may not use: shown in the sidebar, opened as "no permission". */
export const RESTRICTED_HEADER = "x-pos-restricted";

/** Module names carry no commas, so a comma-separated list is enough. */
export const encodeModules = (modules: readonly string[]): string => modules.join(",");

export function encodeStaff(staff: Staff): string {
  return Buffer.from(JSON.stringify(staff)).toString("base64url");
}

export function staffFromHeaders(
  headers: Headers,
): { staff: Staff; modules: string[]; restricted: string[] } | null {
  const raw = headers.get(STAFF_HEADER);

  if (!raw) return null;

  try {
    const staff = JSON.parse(Buffer.from(raw, "base64url").toString());

    if (typeof staff?.name !== "string" || typeof staff.role !== "string") return null;

    const allowed = headers.get(MODULE_HEADER);
    const restricted = headers.get(RESTRICTED_HEADER);

    return {
      staff,
      modules: allowed ? allowed.split(",") : [],
      restricted: restricted ? restricted.split(",") : [],
    };
  } catch {
    return null;
  }
}
