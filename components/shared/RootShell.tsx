"use client";

import { AppShell } from "@/components/shared/AppShell";
import { LocationGate } from "@/components/shared/LocationGate";
import { useAuth } from "@/context/AuthContext";
import { useEffect } from "react";
import { endScopeHydration, primeScope, type MyLocationsBody } from "@/lib/useMyLocations";

/**
 * The signed-in app frame. `earlyLocations` is the branch lookup the server already started (issue #68); it is
 * handed to the shared location scope before the gate first asks, so the gate waits on that request instead of
 * starting its own after the page's JavaScript has loaded.
 */
export function RootShell({
  children,
  earlyLocations,
}: {
  children: React.ReactNode;
  earlyLocations: Promise<MyLocationsBody | null>;
}) {
  const { user } = useAuth();

  // Runs during render so it lands before LocationGate's effect asks; only the first call has any effect,
  // and only in the browser.
  primeScope(earlyLocations);
  // A parent's effect runs after its children's, so the whole frame has hydrated by now.
  useEffect(endScopeHydration, []);

  if (!user) return null;

  return (
    <AppShell>
      <LocationGate>{children}</LocationGate>
    </AppShell>
  );
}
