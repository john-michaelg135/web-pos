import { describe, expect, it } from "vitest";
import { AxiosError, CanceledError } from "axios";
import { latestRead } from "./latest-read";
import { isAbort } from "./shared-read";

describe("latestRead (api-pos#101)", () => {
  it("cancels the read before when a new one starts", () => {
    const reads = latestRead();
    const first = reads.start();
    const second = reads.start();
    expect(first.aborted).toBe(true);
    expect(reads.isCurrent(first)).toBe(false);
    expect(reads.isCurrent(second)).toBe(true);
  });

  it("cancels the last read when the page closes", () => {
    const reads = latestRead();
    const signal = reads.start();
    reads.stop();
    expect(signal.aborted).toBe(true);
    expect(reads.isCurrent(signal)).toBe(false);
  });
});

describe("isAbort (api-pos#101)", () => {
  it("knows a cancelled fetch and a cancelled axios request", () => {
    expect(isAbort(new DOMException("The read was cancelled.", "AbortError"))).toBe(true);
    expect(isAbort(new CanceledError())).toBe(true);
  });

  it("leaves real failures visible: timeouts, network, refusals and server errors", () => {
    expect(isAbort(new DOMException("timed out", "TimeoutError"))).toBe(false);
    expect(isAbort(new AxiosError("timeout of 25000ms exceeded", "ECONNABORTED"))).toBe(false);
    expect(isAbort(new AxiosError("Network Error", "ERR_NETWORK"))).toBe(false);
    expect(isAbort(new AxiosError("Request failed with status code 401", "ERR_BAD_REQUEST"))).toBe(false);
    expect(isAbort(new AxiosError("Request failed with status code 500", "ERR_BAD_RESPONSE"))).toBe(false);
    expect(isAbort(new Error("boom"))).toBe(false);
    expect(isAbort(null)).toBe(false);
  });
});
