import { routerNavigationStarted } from "@/components/shared/NavigationPending";
import { navigationStarted } from "@/lib/loading-bar/store";

/**
 * Every App Router navigation (links, router.push/replace, back and forward) starts the top loading
 * bar, and supersedes any pending tab it isn't heading to.
 */
export function onRouterTransitionStart(url: string, navigationType: "push" | "replace" | "traverse") {
  navigationStarted(url, navigationType);
  routerNavigationStarted(url, navigationType);
}
