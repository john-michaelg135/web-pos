"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { usePathname } from "next/navigation";

/**
 * Instant feedback for sidebar and bottom-bar navigation. Each page request waits on the
 * Enterprise Portal access check, so the next page can take a moment to arrive. Clicking a
 * tab records where we're going; the shell then shows that page's skeleton (real title,
 * tabs and layout) straight away, and the sidebar highlights the new tab, until the route
 * actually changes.
 *
 * The most recent navigation always wins (issue #147). Clicking the page already shown, going
 * back or forward, or any other router navigation to somewhere else drops the pending tab at
 * once: the router abandons the earlier request, so its skeleton would otherwise stay on screen
 * while the URL and the real page say something else.
 */

/**
 * `from`: the page the click came from. `superseded`: tabs clicked earlier whose
 * navigations were still loading when this click happened; one of them can still land
 * first, and that must not end the wait for the tab clicked last.
 */
type Pending = { href: string; from: string; superseded: string[] };

export type RouterNavigationType = "push" | "replace" | "traverse";

const NavigationPendingContext = createContext<{
  pendingHref: string | null;
  start: (href: string) => void;
}>({ pendingHref: null, start: () => {} });

// Give up on showing the skeleton if a navigation never lands (e.g. it failed). Dropping the
// skeleton only reveals the page the URL is actually on, never stale content.
export const GIVE_UP_MS = 20000;

type RouterListener = (pathname: string, navigationType: RouterNavigationType) => void;
const routerListeners = new Set<RouterListener>();

/**
 * Every App Router navigation, whatever started it (called from `onRouterTransitionStart`). A
 * tab's own click reports itself first, so a navigation to the pending tab keeps it; one to
 * anywhere else, or back/forward, means the pending tab is no longer where we are going.
 */
export function routerNavigationStarted(url: string, navigationType: RouterNavigationType) {
  if (typeof window === "undefined") return;
  const pathname = new URL(url, window.location.href).pathname;
  routerListeners.forEach((listener) => listener(pathname, navigationType));
}

const stillLoading = (pending: Pending | null, pathname: string): pending is Pending =>
  !!pending && pending.href !== pathname && (pending.from === pathname || pending.superseded.includes(pathname));

export function NavigationPendingProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const [pending, setPending] = useState<Pending | null>(null);

  // Pending while we're still on the page the click came from, or on a tab clicked before
  // it that landed late. Any other route change (the target, or wherever the access check
  // redirected) ends it.
  const pendingHref = stillLoading(pending, pathname) ? pending.href : null;

  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setPending(null), GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [pending]);

  // A later navigation that isn't to the pending tab supersedes it.
  useEffect(() => {
    const listener: RouterListener = (target, navigationType) =>
      setPending((prev) => (!prev || (navigationType !== "traverse" && target === prev.href) ? prev : null));
    routerListeners.add(listener);
    return () => {
      routerListeners.delete(listener);
    };
  }, []);

  const start = useCallback(
    (href: string) =>
      setPending((prev) => {
        // Back to the page already shown: nothing is loading any more.
        if (href === pathname) return null;
        const superseded = stillLoading(prev, pathname) ? [...prev.superseded, prev.href] : [];
        return { href, from: pathname, superseded: superseded.filter((s) => s !== href) };
      }),
    [pathname]
  );
  const value = useMemo(() => ({ pendingHref, start }), [pendingHref, start]);

  return <NavigationPendingContext.Provider value={value}>{children}</NavigationPendingContext.Provider>;
}

export function useNavigationPending() {
  return useContext(NavigationPendingContext);
}

/**
 * onClick for a nav link: marks the navigation pending unless it opens elsewhere. A click on the
 * page already shown is still the latest choice, so it clears whatever tab was pending.
 */
export function useNavClick() {
  const { start } = useNavigationPending();
  return useCallback(
    (href: string) => (event: MouseEvent<HTMLAnchorElement>) => {
      const newTab = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
      if (newTab || event.defaultPrevented) return;
      start(href);
    },
    [start]
  );
}
