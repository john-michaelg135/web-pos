import { NextResponse, type NextRequest } from "next/server";
import { accessFor, isFullPageLoad, ROLE_LOOKUP_ORDER } from "./access";
import type { Staff, Validation } from "./client";
import {
  LOGIN_PATH,
  NO_ACCESS_PATH,
  SESSION_COOKIE,
  SIGNING_IN_PATH,
  SIGN_IN_ERROR_PATH,
  UNAVAILABLE_PATH,
} from "./config";
import { legacyHostRedirect } from "./legacy-host";
import {
  firstModulePathForRole,
  MODULES,
  moduleForPath,
  modulesForRole,
  roleMayUseModule,
  rolesForPath,
} from "./modules";
import { MODULE_HEADER, RESTRICTED_HEADER, STAFF_HEADER, encodeModules, encodeStaff } from "./staff-header";

const OPEN_PAGES = [NO_ACCESS_PATH, UNAVAILABLE_PATH, SIGN_IN_ERROR_PATH, SIGNING_IN_PATH];

/** Handoff routes, the api-pos proxy and the app's own API routes do their own checking. */
const isOpen = (pathname: string) =>
  OPEN_PAGES.includes(pathname) ||
  pathname.startsWith("/api/") ||
  pathname === "/api-pos" ||
  pathname.startsWith("/api-pos/");

/**
 * Asks the Enterprise Portal on every page request whether the Staff member may use the
 * page's Module. A pass-through response means the page may render.
 */
export async function guard(request: NextRequest): Promise<NextResponse> {
  // A page on an old POS host moves to the public one first (POS_LEGACY_HOSTS).
  const moved = legacyHostRedirect(request);
  if (moved) return moved;

  const { pathname, search } = request.nextUrl;

  // The page learns who the Staff member is from these headers, so a browser must never set them.
  const forwarded = new Headers(request.headers);
  forwarded.delete(STAFF_HEADER);
  forwarded.delete(MODULE_HEADER);
  forwarded.delete(RESTRICTED_HEADER);

  const pass = () => NextResponse.next({ request: { headers: forwarded } });

  if (isOpen(pathname)) {
    return pass();
  }

  const to = (path: string) => NextResponse.redirect(new URL(path, request.url));
  const returnTo = encodeURIComponent(`${pathname}${search}`);
  const signIn = () => to(`${LOGIN_PATH}?returnTo=${returnTo}`);
  const unavailable = () => to(`${UNAVAILABLE_PATH}?returnTo=${returnTo}`);
  // A browser refresh asks refused Modules again, so a newly granted Module shows up at once (issue #70).
  const access = accessFor(request.cookies.get(SESSION_COOKIE)?.value, {
    recheckDenied: isFullPageLoad(request.headers),
  });

  const redirectFor = (decision: Validation["decision"]) =>
    decision === "unavailable" ? unavailable() : decision === "invalid" ? signIn() : null;

  /**
   * Every Module the Portal granted, for the sidebar. `modules` are those the Role may also use; `restricted`
   * are granted but outside the Role: their tab shows, and opening it shows "no permission" (api-pos still
   * refuses their data). The Portal's grants show as given; POS enforces its own Role rules.
   */
  const holdings = async (
    staff: Staff,
  ): Promise<{ modules: string[]; restricted: string[] } | { stop: NextResponse }> => {
    const roleModules = new Set(modulesForRole(staff.role));
    const answers = await Promise.all(MODULES.map((module) => access.check(module.name)));

    for (const answer of answers) {
      const stop = redirectFor(answer.decision);

      if (stop) return { stop };
    }

    const granted = MODULES.filter((_, i) => answers[i].decision === "allowed").map((module) => module.name);

    return {
      modules: granted.filter((name) => roleModules.has(name)),
      restricted: granted.filter((name) => !roleModules.has(name)),
    };
  };

  const forwardHoldings = (staff: Staff, held: { modules: string[]; restricted: string[] }) => {
    forwarded.set(STAFF_HEADER, encodeStaff(staff));
    forwarded.set(MODULE_HEADER, encodeModules(held.modules));
    forwarded.set(RESTRICTED_HEADER, encodeModules(held.restricted));
  };

  const roles = rolesForPath(pathname);

  if (roles) {
    const found = await access.role();

    if (found.decision === "allowed" && roles.includes(found.role)) {
      const held = await holdings(found.staff);

      if ("stop" in held) return held.stop;

      forwardHoldings(found.staff, held);

      return pass();
    }

    return redirectFor(found.decision) ?? to(NO_ACCESS_PATH);
  }

  const module = moduleForPath(pathname);

  if (!module) {
    return pass(); // not a POS page; the app's own 404 handles it
  }

  const asked = await access.check(module);

  if (asked.decision === "allowed") {
    // Granted at the Portal but outside the Role: the page frame renders and the layout shows "no permission"
    // in place of the page. Landing on the Dashboard after sign-in (a full page load of /) still goes to the
    // first Module the Role may use, so nobody starts on a "no permission" screen.
    if (!roleMayUseModule(asked.staff.role, module) && module === "Dashboard" && isFullPageLoad(request.headers)) {
      return to(firstModulePathForRole(asked.staff.role) ?? NO_ACCESS_PATH);
    }

    const held = await holdings(asked.staff);

    if ("stop" in held) return held.stop;

    forwardHoldings(asked.staff, held);

    return pass();
  }

  const stop = redirectFor(asked.decision);

  if (stop) return stop;

  // Not granted this Module (Admin and CEO included): land on the first Module they do hold.
  // The Dashboard is tried last, since only Admins and CEOs may open it (issue #70).
  for (const candidate of ROLE_LOOKUP_ORDER) {
    if (candidate.name === module) continue;

    const found = await access.check(candidate.name);

    if (found.decision === "allowed") return to(candidate.path);

    const halted = redirectFor(found.decision);

    if (halted) return halted;
  }

  return to(NO_ACCESS_PATH);
}
