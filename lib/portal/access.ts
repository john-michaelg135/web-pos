import { validateSession, type Staff, type Validation } from "./client";
import { MODULES } from "./modules";
import { DEV_STAFF, devBypassEnabled } from "./dev-bypass";

// How long a Portal answer for one session and Module is reused across page loads. Every
// navigation used to wait on several Portal round trips (issue #68).
// - A grant is reused for 30 s, so a revoked grant or Role change takes effect within 30 s.
// - A refusal is reused for 10 min (issue #70). The Portal writes every refusal to System
//   Logs as "Denied a System request", so asking again every 30 s flooded the logs. Keeping
//   a "no" longer can only keep access closed longer, never open it. A newly granted Module
//   shows up within 10 min, or at once after signing in again (new handle, nothing cached).
// A full page load (F5, a new tab, signing in) asks refused Modules again, so a newly granted
// Module appears on the next refresh; client-side navigation, prefetches and the bell stay quiet.
// Only "allowed" and "denied" are remembered; "invalid" and "unavailable" are always asked again.
export const REMEMBER_MS = 30_000;
export const REMEMBER_DENIED_MS = 600_000;
const remembered = new Map<string, { at: number; answer: Validation }>();

const windowFor = (answer: Validation) => (answer.decision === "denied" ? REMEMBER_DENIED_MS : REMEMBER_MS);
const fresh = (entry: { at: number; answer: Validation }, now: number) => now - entry.at < windowFor(entry.answer);

function rememberedAnswer(sessionHandle: string, module: string, recheckDenied: boolean): Promise<Validation> {
  const key = `${sessionHandle}|${module}`;
  const hit = remembered.get(key);
  if (hit && fresh(hit, Date.now()) && !(recheckDenied && hit.answer.decision === "denied")) {
    return Promise.resolve(hit.answer);
  }

  return validateSession(sessionHandle, module).then((answer) => {
    if (answer.decision === "allowed" || answer.decision === "denied") {
      remembered.set(key, { at: Date.now(), answer });
      // Keep the map small: drop anything already expired.
      if (remembered.size > 500) {
        const now = Date.now();
        for (const [k, v] of remembered) if (!fresh(v, now)) remembered.delete(k);
      }
    } else {
      remembered.delete(key);
    }
    return answer;
  });
}

/**
 * True for a full page load: the browser asking for a document (reload, new tab, typed URL, a
 * redirect after sign-in), not a client-side navigation or prefetch, which carry the RSC header.
 * Browsers that send no Sec-Fetch-Dest are treated as not a full load, which only stays quieter.
 */
export function isFullPageLoad(headers: Headers): boolean {
  return headers.get("sec-fetch-dest") === "document" && !headers.has("rsc") && !headers.has("next-router-prefetch");
}

/**
 * The order the Role is looked up in: the POS Modules first, the Dashboard last (issue #70).
 * Only Admin, Super Admin and CEO may open the Dashboard, and they hold the POS Modules too,
 * so their Role is still found; everyone else is no longer refused the Dashboard first.
 */
export const ROLE_LOOKUP_ORDER = [
  ...MODULES.filter(({ name }) => name !== "Dashboard"),
  ...MODULES.filter(({ name }) => name === "Dashboard"),
];

/**
 * Access for one page load. The Enterprise Portal is asked once per Module; the answer is
 * reused for the rest of the load and for the next loads (see REMEMBER_MS, REMEMBER_DENIED_MS).
 * With `recheckDenied` (a full page load), remembered refusals are asked again; grants are reused.
 */
export function accessFor(
  sessionHandle: string | undefined,
  { bypass = devBypassEnabled(), recheckDenied = false }: { bypass?: boolean; recheckDenied?: boolean } = {},
) {
  const answers = new Map<string, Promise<Validation>>();

  function check(module: string): Promise<Validation> {
    if (bypass) {
      return Promise.resolve({ decision: "allowed", staff: DEV_STAFF });
    }

    if (!sessionHandle) {
      return Promise.resolve({ decision: "invalid" });
    }

    let answer = answers.get(module);

    if (!answer) {
      answer = rememberedAnswer(sessionHandle, module, recheckDenied);
      answers.set(module, answer);
    }

    return answer;
  }

  /**
   * The Enterprise Portal returns the Role only with a positive answer for a Module, so it
   * is read from the first Module the Staff member holds, in ROLE_LOOKUP_ORDER. Staff holding
   * none have no readable Role.
   */
  async function role(): Promise<
    { decision: "allowed"; role: string; staff: Staff } | Exclude<Validation, { decision: "allowed" }>
  > {
    for (const { name } of ROLE_LOOKUP_ORDER) {
      const answer = await check(name);

      if (answer.decision === "allowed") return { decision: "allowed", role: answer.staff.role, staff: answer.staff };
      if (answer.decision !== "denied") return answer;
    }

    return { decision: "denied" };
  }

  return { check, role };
}
