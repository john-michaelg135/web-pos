// Issue api-pos#78 (the first step of the browser cache deferred in api-pos#68): identical reads that are still
// waiting share one request. Nothing is kept once it answers: the next read asks again, so a read never returns
// an answer from before a change it should see. Callers read the answer and never change it, since it is shared.

type Entry = { promise: Promise<unknown>; controller: AbortController; waiting: number };

const pending = new Map<string, Entry>();

export type SharedReadOptions = {
  /** Who is asking, such as the signed-in user, so two people's reads never meet. */
  scope?: string;
  /** This caller stops waiting when it aborts. The request itself stops once no caller is waiting. */
  signal?: AbortSignal;
  /** Don't join a read already waiting (one that may have started before a change): start a new one. */
  fresh?: boolean;
};

const abortError = () => new DOMException("The read was cancelled.", "AbortError");

/**
 * Is this the error a cancelled read rejects with? Callers usually ignore it. api-pos#101: axios rejects a request
 * whose signal aborted with its own CanceledError, not a DOMException, so that counts too. A timeout
 * (AbortSignal.timeout, axios ECONNABORTED) is a real failure and doesn't.
 */
export const isAbort = (error: unknown) => {
  if (error instanceof DOMException) return error.name === "AbortError";
  const e = error as { name?: unknown; code?: unknown; __CANCEL__?: unknown } | null;
  return !!e && typeof e === "object" && (e.code === "ERR_CANCELED" || e.name === "CanceledError" || e.__CANCEL__ === true);
};

/**
 * Reads through `load`, sharing the request with any identical read still waiting. `key` names everything the
 * answer depends on, request parameters included; `load` receives the signal to pass to fetch.
 */
export function sharedRead<T>(key: string, load: (signal: AbortSignal) => Promise<T>, options: SharedReadOptions = {}): Promise<T> {
  const { scope = "", signal, fresh = false } = options;
  if (signal?.aborted) return Promise.reject(abortError());
  const id = `${scope}\u0000${key}`;

  let entry = fresh ? undefined : pending.get(id);
  if (!entry) {
    const controller = new AbortController();
    const created: Entry = { controller, waiting: 0, promise: Promise.resolve() };
    created.promise = load(controller.signal).finally(() => {
      if (pending.get(id) === created) pending.delete(id);
    });
    // A read only some callers wait for must not surface as unhandled when they all leave.
    created.promise.catch(() => undefined);
    pending.set(id, created);
    entry = created;
  }

  const shared = entry;
  shared.waiting += 1;
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const leave = () => {
      if (done) return false;
      done = true;
      signal?.removeEventListener("abort", onAbort);
      shared.waiting -= 1;
      return true;
    };
    const onAbort = () => {
      if (!leave()) return;
      // The last one waiting left: stop the request, and let the next read start its own.
      if (shared.waiting === 0) {
        if (pending.get(id) === shared) pending.delete(id);
        shared.controller.abort();
      }
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort);
    (shared.promise as Promise<T>).then(
      (value) => leave() && resolve(value),
      (error: unknown) => leave() && reject(error),
    );
  });
}

/** Reads still waiting, for tests. */
export const pendingReads = () => pending.size;
