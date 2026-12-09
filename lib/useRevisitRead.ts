"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { isAbort, sharedRead } from "@/lib/shared-read";
import {
  REVISIT_POLICIES,
  clearRevisits,
  invalidateRevisits,
  listenForOtherTabs,
  onRevisitInvalidate,
  recallRevisit,
  rememberRevisit,
  revisitEnabled,
  revisitGeneration,
  type RevisitResource,
} from "@/lib/revisit-cache";

// api-pos#94: the page-side half of the revisit cache (lib/revisit-cache.ts).

/**
 * Who is reading, for revisit keys: the Portal user, their Role and the Modules the Portal granted. Any change
 * (another account, a new Role or grant) reads into a different key, so nothing kept for the old one shows.
 * Empty while nobody is signed in: then nothing is kept.
 */
export function useRevisitScope(): string {
  const { user, grants } = useAuth();
  const id = user?.id ?? "";
  if (!id) return "";
  return JSON.stringify([id, (user as { role?: string } | null)?.role ?? "", grants ?? ""]);
}

/** What a page shows about how current its data is (see FreshnessNote). */
export type Freshness = {
  /** When the shown data was answered by the server; null before the first answer. */
  updatedAt: number | null;
  /** A read is on its way while data is shown. */
  refreshing: boolean;
  /** The last read failed; the data shown (if any) is from `updatedAt`. */
  failed: boolean;
  /** With no answer for this long the data is marked as possibly out of date. */
  staleAfterMs: number;
  retry: () => void;
};

const MIN_GAP_MS = 1_000;

/**
 * Runs `revalidate` when this resource should be checked with the server: after an invalidation (a write here or in
 * another tab; `cleared` after a sign-out), and, while the resource's revisits are on, every policy interval while the page is visible (with
 * jitter, never while hidden), on returning to the tab and on reconnecting. `invalidated` is true for the first.
 */
export function useRevalidation(
  resource: RevisitResource,
  revalidate: (invalidated: boolean, cleared: boolean) => void,
  active = true,
): void {
  const callback = useRef(revalidate);
  useEffect(() => { callback.current = revalidate; });

  useEffect(() => {
    if (!active) return;
    listenForOtherTabs();
    const unsubscribe = onRevisitInvalidate((resources, { cleared }) => {
      if (resources.has(resource)) callback.current(true, cleared);
    });
    if (!revisitEnabled(resource) || typeof window === "undefined") return unsubscribe;

    let last = 0;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - last < MIN_GAP_MS) return;
      last = now;
      callback.current(false, false);
    };

    const every = REVISIT_POLICIES[resource].refreshEveryMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      // ±10% so several open pages and tabs don't ask in step.
      timer = setTimeout(() => { check(); schedule(); }, every * (0.9 + Math.random() * 0.2));
    };
    schedule();

    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    return () => {
      unsubscribe();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
    };
  }, [resource, active]);
}

type Shown<T> = { key: string; value: T; at: number };

export type RevisitRead<T> = {
  /** The answer for exactly `requestKey`, or null while there is none (never another key's answer). */
  data: T | null;
  /** An answer arrived or the read failed: stop showing a skeleton. */
  settled: boolean;
  freshness: Freshness;
};

/** The HTTP status of a failed read, when there was one. */
const statusOf = (error: unknown) => (error as { response?: { status?: number }; status?: number })?.response?.status
  ?? (error as { status?: number })?.status;

/**
 * Reads one resource for `requestKey` (null: not ready, nothing is read). A recent answer kept for the same reader
 * and key shows in the first render, and one background read starts at once. Answers replace the shown data
 * without clearing it; a failure keeps the last good data and says so. A 401 forgets everything kept, a 403 drops
 * this data: kept data never outlasts the reader's access.
 */
export function useRevisitRead<T>({
  resource,
  scope,
  requestKey,
  load,
}: {
  resource: RevisitResource;
  scope: string;
  requestKey: string | null;
  load: (signal: AbortSignal) => Promise<T>;
}): RevisitRead<T> {
  const fullKey = requestKey === null ? null : JSON.stringify([scope, requestKey]);
  const recall = (): Shown<T> | null => {
    if (requestKey === null) return null;
    const hit = recallRevisit<T>(resource, scope, requestKey);
    return hit ? { key: fullKey!, value: hit.value, at: hit.at } : null;
  };

  const [shown, setShown] = useState<Shown<T> | null>(recall);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [readingKey, setReadingKey] = useState<string | null>(fullKey);
  // A new key paints its kept answer (if any) in this same render rather than after an effect.
  const [trackedKey, setTrackedKey] = useState(fullKey);
  if (trackedKey !== fullKey) {
    setTrackedKey(fullKey);
    const hit = recall();
    if (hit) setShown(hit);
    setReadingKey(fullKey);
  }

  const [tick, setTick] = useState(0);
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; });
  // The read on its way and the generation it started at: a timer or focus doesn't restart it, a write does.
  const inFlight = useRef<{ key: string; generation: number } | null>(null);

  useEffect(() => {
    if (requestKey === null || fullKey === null) return;
    const generation = revisitGeneration(resource);
    const controller = new AbortController();
    inFlight.current = { key: fullKey, generation };
    sharedRead(`${resource}|${requestKey}|g${generation}`, (signal) => loadRef.current(signal), { scope, signal: controller.signal })
      .then((value) => {
        if (controller.signal.aborted) return;
        inFlight.current = null;
        const at = Date.now();
        rememberRevisit(resource, scope, requestKey, value, generation, at);
        setShown({ key: fullKey, value, at });
        setFailedKey(null);
        setReadingKey(null);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        inFlight.current = null;
        const status = statusOf(error);
        if (status === 401) {
          // The session is gone: forget everything kept here. Other pages find out on their own next read.
          clearRevisits({ broadcast: false, notify: false });
          setShown(null);
        } else if (status === 403) {
          invalidateRevisits([resource], { broadcast: false });
          setShown(null);
        }
        console.error(`Failed to read ${resource}:`, error);
        setFailedKey(fullKey);
        setReadingKey(null);
      });
    return () => {
      controller.abort();
      if (inFlight.current?.key === fullKey) inFlight.current = null;
    };
  }, [resource, scope, requestKey, fullKey, tick]);

  const currentKey = useRef(fullKey);
  useEffect(() => { currentKey.current = fullKey; });
  const check = useCallback(() => {
    setReadingKey(currentKey.current);
    setTick((t) => t + 1);
  }, []);
  const revalidate = useCallback((_invalidated: boolean, cleared: boolean) => {
    // Signed out (here or in another tab): the data on screen goes too.
    if (cleared) setShown(null);
    const running = inFlight.current;
    if (running && running.generation === revisitGeneration(resource)) return;
    check();
  }, [resource, check]);
  useRevalidation(resource, revalidate, requestKey !== null);

  const data = shown && shown.key === fullKey ? shown.value : null;
  const failed = failedKey !== null && failedKey === fullKey;
  return {
    data,
    settled: data !== null || failed,
    freshness: {
      updatedAt: data !== null ? shown!.at : null,
      refreshing: readingKey !== null && readingKey === fullKey && data !== null,
      failed,
      staleAfterMs: REVISIT_POLICIES[resource].staleAfterMs,
      retry: check,
    },
  };
}
