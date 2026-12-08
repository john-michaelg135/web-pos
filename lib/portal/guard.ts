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
import {
  firstModulePathForRole,
  MODULES,
  moduleForPath,
  modulesForRole,
  roleMayUseModule,
  rolesForPath,
} from "./modules";
import { MODULE_HEADER, STAFF_HEADER, encodeModules, encodeStaff } from "./staff-header";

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
  const { pathname, search } = request.nextUrl;

  // The page learns who the Staff member is from these headers, so a browser must never set them.
  const forwarded = new Headers(request.headers);
  forwarded.delete(STAFF_HEADER);
  forwarded.delete(MODULE_HEADER);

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

  /** Every Module the Staff member may open, for the sidebar: those their Role allows and the Portal granted. */
  const holdings = async (staff: Staff): Promise<{ modules: string[] } | { stop: NextResponse }> => {
    const roleModules = new Set(modulesForRole(staff.role));
    const eligibleModules = MODULES.filter((module) => roleModules.has(module.name));
    const answers = await Promise.all(eligibleModules.map((module) => access.check(module.name)));

    for (const answer of answers) {
      const stop = redirectFor(answer.decision);

      if (stop) return { stop };
    }

    return {
      modules: eligibleModules
        .filter((_, i) => answers[i].decision === "allowed")
        .map((module) => module.name),
    };
  };

  const roles = rolesForPath(pathname);

  if (roles) {
    const found = await access.role();

    if (found.decision === "allowed" && roles.includes(found.role)) {
      const held = await holdings(found.staff);

      if ("stop" in held) return held.stop;

      forwarded.set(STAFF_HEADER, encodeStaff(found.staff));
      forwarded.set(MODULE_HEADER, encodeModules(held.modules));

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
    const requestedModule = moduleForPath(pathname);
    if (requestedModule && !roleMayUseModule(asked.staff.role, requestedModule)) {
      return to(firstModulePathForRole(asked.staff.role) ?? NO_ACCESS_PATH);
    }

    const held = await holdings(asked.staff);

    if ("stop" in held) return held.stop;

    forwarded.set(STAFF_HEADER, encodeStaff(asked.staff));
    forwarded.set(MODULE_HEADER, encodeModules(held.modules));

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
