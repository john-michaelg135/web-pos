"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, RefreshCw, WifiOff } from "lucide-react";
import type { Freshness } from "@/lib/useRevisitRead";

// api-pos#94: how current the data on screen is. Kept data shows at once on a revisit; this line says when the
// server last answered, that a check is on its way, or (after a failed check or past the display age) that the
// data may be out of date, with a retry. It never blocks the page.

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });

function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

/** True once `updatedAt` is older than `ageMs`; re-renders at that moment. */
function usePastAge(updatedAt: number | null, ageMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (updatedAt === null) return;
    const left = Math.max(0, updatedAt + ageMs - Date.now());
    const timer = setTimeout(() => setNow(Date.now()), left + 50);
    return () => clearTimeout(timer);
  }, [updatedAt, ageMs]);
  return updatedAt !== null && now - updatedAt > ageMs;
}

/**
 * `warningOnly`: skip the quiet "Updated …" / "Checking for changes…" line and show only the out-of-date
 * warning (Stock Management).
 */
export function FreshnessNote({
  freshness,
  className = "",
  warningOnly = false,
}: { freshness: Freshness; className?: string; warningOnly?: boolean }) {
  const { updatedAt, refreshing, failed, staleAfterMs, retry } = freshness;
  const online = useOnline();
  const pastAge = usePastAge(updatedAt, staleAfterMs);
  if (updatedAt === null) return null;

  // Data that a check could not confirm in time is never shown as current.
  const outOfDate = !online || failed || pastAge;
  if (outOfDate) {
    const Icon = online ? AlertTriangle : WifiOff;
    const reason = !online ? "You're offline." : failed ? "Couldn't check for changes." : refreshing ? "Still checking for changes." : "Not checked recently.";
    const full = `${reason} This may be out of date: last updated ${time(updatedAt)}.`;
    // Compact, one line and about as tall as "Updated …", so it takes that spot in a toolbar without
    // wrapping it or pushing the page down. The full sentence is on hover and for screen readers.
    return (
      <div
        role="status"
        data-testid="freshness-note"
        data-state="stale"
        title={full}
        className={`inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-amber-500/40 bg-amber-500/10 pl-2 pr-1 text-xs font-medium text-amber-800 dark:text-amber-200 ${className}`}
      >
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span aria-hidden>{!online ? "Offline" : "May be out of date"} · {time(updatedAt)}</span>
        <span className="sr-only">{full}</span>
        <button
          type="button"
          onClick={retry}
          disabled={refreshing}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold underline-offset-2 hover:underline disabled:opacity-60"
        >
          <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} aria-hidden />
          {refreshing ? "Checking…" : "Retry"}
        </button>
      </div>
    );
  }

  if (warningOnly) return null;

  return (
    <div
      role="status"
      data-testid="freshness-note"
      data-state={refreshing ? "refreshing" : "current"}
      className={`flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground ${className}`}
    >
      <RefreshCw className={`h-3 w-3 ${refreshing ? "animate-spin" : "opacity-60"}`} aria-hidden />
      <span>{refreshing ? `Checking for changes… (showing ${time(updatedAt)})` : `Updated ${time(updatedAt)}`}</span>
    </div>
  );
}
