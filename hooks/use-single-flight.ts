import { useCallback, useRef, useState } from "react";

/**
 * One request at a time for a button (api-pos issue #66).
 *
 * `pending` disables the button on the next render. The ref refuses a second click in the same tick, before
 * React has re-rendered, so a double tap can't send the request twice. Both stay set until the request settles.
 *
 * Use `run(action)`, or `begin()` / `end()` around an existing try/finally:
 *   if (!submission.begin()) return;
 *   try { ... } finally { submission.end(); }
 */
export function useSingleFlight() {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);

  /** Claims the slot; false when a request is already running (ignore the click). */
  const begin = useCallback(() => {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    return true;
  }, []);

  const end = useCallback(() => {
    busy.current = false;
    setPending(false);
  }, []);

  /** Runs `action` unless one is already running; undefined when the click was ignored. */
  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    if (!begin()) return undefined;
    try {
      return await action();
    } finally {
      end();
    }
  }, [begin, end]);

  return { pending, begin, end, run };
}
