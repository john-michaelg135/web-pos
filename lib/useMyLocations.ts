"use client";

import { useEffect, useState } from "react";

export interface MyLocation {
  locationId: number;
  locationName: string;
  locationType: string;
  isPrimary: boolean;
}

export interface MyLocationScope {
  /** "all" for super users, "assigned" for everyone else. */
  scope: "all" | "assigned";
  /** Assigned locations. Empty when scope is "all" (means every location). */
  locations: MyLocation[];
  isLoading: boolean;
  /** True when a non-super user has no assigned location yet. */
  isUnassigned: boolean;
}

type Scope = { scope: "all" | "assigned"; locations: MyLocation[] };

// Every component on a page used to fetch the scope on its own (five requests on Sales
// Processing, each a Portal round trip). They now share one request, and its answer is
// reused for a minute so moving between tabs doesn't ask again.
const REUSE_MS = 60_000;
let shared: { at: number; scope: Scope } | null = null;
let inFlight: Promise<Scope> | null = null;
/** The server's early answer is taken once per page load (see primeScope). */
let primed = false;
let hydrating = false;

/** Called once the app frame has hydrated: from now on a recent answer is shown straight away again. */
export function endScopeHydration(): void {
  hydrating = false;
}

/** The /locations/mine answer as api-pos sends it, before it is read. */
export type MyLocationsBody = { scope?: unknown; locations?: unknown };

function toScope(body: MyLocationsBody): Scope {
  return {
    scope: body.scope === "all" ? "all" : "assigned",
    locations: Array.isArray(body.locations) ? (body.locations as MyLocation[]) : [],
  };
}

function track(request: Promise<Scope>): Promise<Scope> {
  const tracked = request.finally(() => {
    if (inFlight === tracked) inFlight = null;
  });
  inFlight = tracked;
  return tracked;
}

async function fetchScope(): Promise<Scope> {
  try {
    const res = await fetch("/api/my-locations", { cache: "no-store" });
    if (!res.ok) throw new Error(`Request failed (${res.status})`);
    const scope = toScope(await res.json());
    shared = { at: Date.now(), scope };
    return scope;
  } catch (err) {
    console.error("Failed to load location scope:", err);
    return { scope: "assigned", locations: [] };
  }
}

function loadScope(): Promise<Scope> {
  // An answer that is already in (the early one included) is used even while the frame hydrates.
  const ready = recent();
  if (ready) return Promise.resolve(ready);
  return inFlight ?? track(fetchScope());
}

/**
 * Issue #68: the (root) layout starts the /locations/mine request while the page is still rendering on the
 * server and hands the promise over here, so the location gate no longer waits for the page's JavaScript to
 * load before it even asks. A missing answer (no session, timeout, error) falls back to the usual browser
 * request. Only the first call counts; a fresh answer or one already on its way is kept.
 */
export function primeScope(early: Promise<MyLocationsBody | null>): void {
  // On the server this module is shared by every request, so nothing may be kept there.
  if (typeof window === "undefined" || primed) return;
  primed = true;
  if (recent() || inFlight) return;
  // Until the first render has hydrated, components start from "loading" as the server HTML did,
  // even if the early answer has already arrived; their effects then pick it up.
  hydrating = true;
  track(
    early.then(
      (body) => {
        if (!body) return fetchScope();
        const scope = toScope(body);
        shared = { at: Date.now(), scope };
        return scope;
      },
      () => fetchScope(),
    ),
  );
}

// One shared empty list, so effects that depend on `locations` don't re-run on every render while loading.
const NO_LOCATIONS: MyLocation[] = [];

const recent = () => (shared && Date.now() - shared.at < REUSE_MS ? shared.scope : null);
/** What a component may start from: a recent answer, except during hydration (the server HTML showed loading). */
const fresh = () => (hydrating ? null : recent());

/**
 * Runtime location scope for the current user. Views use this to constrain
 * their location selector: super users pick from all locations, assigned users
 * are limited to theirs, and unassigned users are gated.
 */
export function useMyLocations(): MyLocationScope {
  // A recent answer is used straight away, so revisited pages skip the loading state.
  const [result, setResult] = useState<Scope | null>(fresh);

  useEffect(() => {
    if (result) return;
    let cancelled = false;
    loadScope().then((scope) => {
      if (!cancelled) setResult(scope);
    });
    return () => {
      cancelled = true;
    };
  }, [result]);

  const scope = result?.scope ?? "assigned";
  const locations = result?.locations ?? NO_LOCATIONS;
  return {
    scope,
    locations,
    isLoading: result === null,
    isUnassigned: result !== null && scope === "assigned" && locations.length === 0,
  };
}
