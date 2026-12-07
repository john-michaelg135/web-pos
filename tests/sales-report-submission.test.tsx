// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// api-pos issue #30: Submit emails the signed Sales Report to the configured owner. Only
// "Submit report" sends; repeats reuse one confirmation; a lost answer is looked up, not resent.

const get = vi.fn();
const post = vi.fn();

vi.mock("@/components/module-pos/api", () => ({ apiClient: { instance: { get, post } } }));
// jsdom has no canvas: the signature passes through as-is.
vi.mock("@/components/module-pos/signaturePng", () => ({ signatureAsPng: async (s: string) => s }));

const { useSalesReportSubmission } = await import("@/components/module-pos/salesReportSubmission");
const { PrintSignDialog } = await import("@/components/module-pos/PrintSignDialog");

const SIGNED = "data:image/png;base64,c2lnbmVk";
const target = { dateFrom: "2026-10-31T16:00:00.000Z", dateTo: "2026-11-30T15:59:59.999Z", locationId: 8, fingerprint: "abc123" };

const record = (status: string, extra: Record<string, unknown> = {}) => ({
  confirmationKey: "k", reference: "SR-20261204-ABCDEF", status, recipient: "owner@example.com",
  periodLabel: "1–30 Nov 2026", scopeLabel: "Main Branch", signerName: "Ana Reyes",
  signedAt: "2026-12-04T03:00:00Z", sentAt: null, attempts: 1, errorCode: null, error: null, ...extra,
});

const httpError = (status: number, data: unknown) => Object.assign(new Error(`HTTP ${status}`), { isAxiosError: true, response: { status, data } });
const networkError = () => Object.assign(new Error("timeout"), { isAxiosError: true, code: "ECONNABORTED" });

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url.endsWith("/submission-settings")) return { data: { ready: true, recipient: "owner@example.com", message: null } };
    throw new Error(`unexpected GET ${url}`);
  });
});

afterEach(() => cleanup());

function setup(onReportChanged = vi.fn()) {
  const hook = renderHook(({ open }) => useSalesReportSubmission({ open, target, onReportChanged }), { initialProps: { open: false } });
  act(() => hook.result.current.begin());
  hook.rerender({ open: true });
  return { hook, onReportChanged };
}

describe("useSalesReportSubmission", () => {
  it("loads the configured recipient and sends the reviewed snapshot with the signature", async () => {
    post.mockResolvedValue({ data: record("Sent") });
    const { hook } = setup();
    await waitFor(() => expect(hook.result.current.settings?.recipient).toBe("owner@example.com"));

    await act(() => hook.result.current.submit(SIGNED));

    expect(post).toHaveBeenCalledTimes(1);
    const [url, body] = post.mock.calls[0];
    expect(url).toBe("/api-pos/analytics/sales-report/submissions");
    expect(body).toMatchObject({ ...target, signature: SIGNED, resendUncertain: false });
    expect(body.confirmationKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(body).not.toHaveProperty("recipient");
    expect(hook.result.current.phase).toMatchObject({ kind: "sent" });
  });

  it("names the report and its filters when another report is submitted", async () => {
    post.mockResolvedValue({ data: record("Sent") });
    const daily = { report: "exceptions", eventType: "Void", dateFrom: "2026-12-01T00:00:00+08:00", dateTo: "2026-12-07T23:59:59+08:00", locationId: 8, fingerprint: "abc" };
    const hook = renderHook(({ open }) => useSalesReportSubmission({ open, target: daily, onReportChanged: vi.fn() }), { initialProps: { open: false } });
    act(() => hook.result.current.begin());
    hook.rerender({ open: true });
    await waitFor(() => expect(hook.result.current.settings).toBeTruthy());

    await act(() => hook.result.current.submit(SIGNED));

    expect(post.mock.calls[0][1]).toMatchObject({ report: "exceptions", eventType: "Void", eventStatus: null, locationId: 8, fingerprint: "abc" });
  });

  it("submits the Sales Summary when no report is named", async () => {
    post.mockResolvedValue({ data: record("Sent") });
    const { hook } = setup();
    await waitFor(() => expect(hook.result.current.settings).toBeTruthy());
    await act(() => hook.result.current.submit(SIGNED));
    expect(post.mock.calls[0][1].report).toBe("sales-summary");
  });

  it("retries a definite failure with the same confirmation and signature", async () => {
    post.mockResolvedValueOnce({ data: record("Failed", { errorCode: "rate_limited", error: "Gmail's sending limit has been reached." }) })
      .mockResolvedValueOnce({ data: record("Sent", { attempts: 2 }) });
    const { hook } = setup();

    await act(() => hook.result.current.submit(SIGNED));
    expect(hook.result.current.phase).toMatchObject({ kind: "failed", message: "Gmail's sending limit has been reached." });
    await act(() => hook.result.current.submit(null));

    expect(post.mock.calls[1][1].confirmationKey).toBe(post.mock.calls[0][1].confirmationKey);
    expect(post.mock.calls[1][1].signature).toBe(SIGNED);
    expect(hook.result.current.phase).toMatchObject({ kind: "sent" });
  });

  it("looks the confirmation up after a lost response instead of sending again", async () => {
    post.mockRejectedValue(networkError());
    get.mockImplementation(async (url: string) => {
      if (url.endsWith("/submission-settings")) return { data: { ready: true, recipient: "owner@example.com", message: null } };
      return { data: record("Sent") };
    });
    const { hook } = setup();

    await act(() => hook.result.current.submit(SIGNED));

    const key = post.mock.calls[0][1].confirmationKey;
    expect(get).toHaveBeenCalledWith(`/api-pos/analytics/sales-report/submissions/${key}`);
    expect(post).toHaveBeenCalledTimes(1);
    expect(hook.result.current.phase).toMatchObject({ kind: "sent" });
  });

  it("treats an unknown confirmation as not sent", async () => {
    post.mockRejectedValue(networkError());
    get.mockImplementation(async (url: string) => {
      if (url.endsWith("/submission-settings")) return { data: { ready: true, recipient: "owner@example.com", message: null } };
      throw httpError(404, { code: "not_found" });
    });
    const { hook } = setup();

    await act(() => hook.result.current.submit(SIGNED));

    expect(hook.result.current.phase).toMatchObject({ kind: "failed" });
  });

  it("waits out the signer's cooldown, then sends the same confirmation", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
    try {
      post.mockRejectedValueOnce(httpError(429, { code: "cooldown", message: "You sent a report moments ago. Wait 20 seconds before sending another.", retryAfterSeconds: 20 }))
        .mockResolvedValueOnce({ data: record("Sent") });
      const { hook } = setup();

      await act(() => hook.result.current.submit(SIGNED));
      expect(hook.result.current.phase).toMatchObject({ kind: "cooldown", message: expect.stringContaining("Wait 20 seconds") });

      await act(async () => { vi.advanceTimersByTime(20_000); });
      expect(hook.result.current.phase).toEqual({ kind: "idle" });

      await act(() => hook.result.current.submit(null));
      expect(hook.result.current.phase).toMatchObject({ kind: "sent" });
      expect(post.mock.calls[1][1].confirmationKey).toBe(post.mock.calls[0][1].confirmationKey);
    } finally {
      vi.useRealTimers();
    }
  });

  it("only resends an uncertain delivery when asked to", async () => {
    post.mockResolvedValueOnce({ data: record("Uncertain", { error: "Gmail did not answer in time." }) })
      .mockResolvedValueOnce({ data: record("Sent", { attempts: 2 }) });
    const { hook } = setup();

    await act(() => hook.result.current.submit(SIGNED));
    expect(hook.result.current.phase).toMatchObject({ kind: "uncertain" });
    await act(() => hook.result.current.submit(null, { resendUncertain: true }));

    expect(post.mock.calls[1][1].resendUncertain).toBe(true);
    expect(post.mock.calls[1][1].confirmationKey).toBe(post.mock.calls[0][1].confirmationKey);
  });

  it("hands a changed report back for review", async () => {
    post.mockRejectedValue(httpError(409, { code: "report_changed", message: "changed" }));
    const { hook, onReportChanged } = setup();

    await act(() => hook.result.current.submit(SIGNED));

    expect(onReportChanged).toHaveBeenCalledTimes(1);
  });

  it("starts a new confirmation each time the dialog opens", async () => {
    post.mockResolvedValue({ data: record("Sent") });
    const { hook } = setup();
    await act(() => hook.result.current.submit(SIGNED));
    hook.rerender({ open: false });
    act(() => hook.result.current.begin());
    hook.rerender({ open: true });
    await act(() => hook.result.current.submit(SIGNED));

    expect(post.mock.calls[1][1].confirmationKey).not.toBe(post.mock.calls[0][1].confirmationKey);
  });
});

describe("PrintSignDialog submission mode", () => {
  const submission = (overrides: Partial<Parameters<typeof PrintSignDialog>[0]["submission"] & object> = {}) => ({
    details: [["Period", "Nov 1, 2026 – Nov 30, 2026"], ["Branch", "Main Branch"], ["Signed by", "Ana Reyes (Manager)"]] as [string, string][],
    recipient: "owner@example.com",
    unavailable: null,
    loading: false,
    phase: { kind: "idle" } as const,
    onSubmit: vi.fn(),
    onRetry: vi.fn(),
    onCheckStatus: vi.fn(),
    onResend: vi.fn(),
    ...overrides,
  });

  const open = (props: { savedSignature?: string | null; submission: ReturnType<typeof submission>; onOpenChange?: (o: boolean) => void }) =>
    render(
      <PrintSignDialog
        open
        onOpenChange={props.onOpenChange ?? vi.fn()}
        title="Sales Report"
        notes={["Note one."]}
        signerName="Ana Reyes"
        savedSignature={props.savedSignature ?? null}
        onConfirm={vi.fn()}
        submission={props.submission}
      />,
    );

  it("shows what is sent and to whom, and needs a signature before Submit report", () => {
    const s = submission();
    open({ submission: s });

    expect(screen.getByText("owner@example.com")).toBeTruthy();
    expect(screen.getByText("Main Branch")).toBeTruthy();
    expect(screen.getByText("Nov 1, 2026 – Nov 30, 2026")).toBeTruthy();
    expect((screen.getByRole("button", { name: /submit report/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("sends nothing when opened with a saved signature and cancelled; sends only on Submit report", async () => {
    const onOpenChange = vi.fn();
    const s = submission();
    open({ savedSignature: SIGNED, submission: s, onOpenChange });

    // The saved signature is picked once the dialog has laid out.
    const submit = screen.getByRole("button", { name: /submit report/i }) as HTMLButtonElement;
    await waitFor(() => expect(submit.disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(s.onSubmit).not.toHaveBeenCalled();

    fireEvent.click(submit);
    expect(s.onSubmit).toHaveBeenCalledWith(SIGNED);
  });

  it("keeps Submit report off when emailing isn't configured", async () => {
    open({ savedSignature: SIGNED, submission: submission({ recipient: null, unavailable: "Emailing the Sales Report is not set up." }) });

    await new Promise((r) => setTimeout(r, 80));
    expect(screen.getByRole("alert").textContent).toContain("not set up");
    expect((screen.getByRole("button", { name: /submit report/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers Try again after a failure and Check status before another copy when uncertain", () => {
    const failed = submission({ phase: { kind: "failed", message: "Gmail's sending limit has been reached." } });
    const { unmount } = open({ submission: failed });
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(failed.onRetry).toHaveBeenCalled();
    unmount();

    const uncertain = submission({ phase: { kind: "uncertain", message: "Gmail did not answer in time." } });
    open({ submission: uncertain });
    expect(screen.queryByRole("button", { name: /submit report/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /check status/i }));
    expect(uncertain.onCheckStatus).toHaveBeenCalled();
    expect(uncertain.onResend).not.toHaveBeenCalled();
  });

  it("says Sent only once the API confirmed it", () => {
    open({ submission: submission({ phase: { kind: "sent", record: record("Sent") as never } }) });
    expect(screen.getByRole("status").textContent).toContain("Sent to owner@example.com");
    expect(screen.queryByRole("button", { name: /submit report/i })).toBeNull();
  });
});
