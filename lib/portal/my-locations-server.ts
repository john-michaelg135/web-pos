import { cookies } from "next/headers";
import { SESSION_COOKIE } from "./config";
import type { MyLocationsBody } from "@/lib/useMyLocations";

const DEFAULT_API_POS_URL = "http://localhost:5005";
/** Longer than a warm answer needs; past it the browser asks the usual way instead. */
const EARLY_TIMEOUT_MS = 8_000;

/**
 * Server side of the location gate (issue #68): asks api-pos for the Staff member's branches while the page
 * is still being rendered, the same request /api/my-locations makes for the browser. Never throws: null means
 * "no early answer", and the browser then asks as before.
 */
export async function loadMyLocationsEarly(): Promise<MyLocationsBody | null> {
  try {
    const handle = (await cookies()).get(SESSION_COOKIE)?.value;
    if (!handle) return null;

    const baseUrl = (process.env.API_POS_URL ?? DEFAULT_API_POS_URL).replace(/\/+$/, "");
    const response = await fetch(`${baseUrl}/api-pos/locations/mine`, {
      headers: { cookie: `${SESSION_COOKIE}=${encodeURIComponent(handle)}` },
      cache: "no-store",
      signal: AbortSignal.timeout(EARLY_TIMEOUT_MS),
    });
    if (!response.ok) return null;

    return (await response.json()) as MyLocationsBody;
  } catch {
    return null;
  }
}
