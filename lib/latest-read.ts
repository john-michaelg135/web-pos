/**
 * api-pos#101: one read of a list at a time. Starting a read cancels the one before it (a newer branch or tab replaced
 * it), and stop() cancels the last one when its page closes. A read that is no longer current neither shows its rows
 * nor reports a failure: leaving a page, or asking again, isn't something that went wrong.
 */
export function latestRead() {
  let current: AbortController | null = null;
  return {
    /** Cancels the read before, and gives this one's signal. */
    start(): AbortSignal {
      current?.abort();
      current = new AbortController();
      return current.signal;
    },
    /** Is the read with this signal still the one wanted? */
    isCurrent(signal: AbortSignal): boolean {
      return current?.signal === signal && !signal.aborted;
    },
    /** Cancels the read under way, if any. */
    stop() {
      current?.abort();
      current = null;
    },
  };
}
