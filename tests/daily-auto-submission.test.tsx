// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// api-pos issue #64: the General Manager sees the POS's daily 10 PM all-locations submission and can retry a failed one.

const get = vi.fn();
const post = vi.fn();
vi.mock("@/components/module-pos/api", () => ({ apiClient: { instance: { get, post } } }));

const { DailyAutoSubmission, canRetry } = await import("@/components/module-pos/DailyAutoSubmission");

const run = (reportDate: string, status: string, extra: Record<string, unknown> = {}) => ({
  reportDate, dateLabel: reportDate === "2026-12-07" ? "December 7, 2026" : "December 6, 2026",
  cutoffAt: `${reportDate}T14:00:00Z`, reference: `SR-${reportDate.replaceAll("-", "")}-AUTO`, status, attempts: 1,
  lastAttemptAt: `${reportDate}T14:00:00Z`, generatedAt: null, sentAt: null, transactions: null, netSales: null,
  errorCode: null, error: null, ...extra,
});

const status = (runs: unknown[], extra: Record<string, unknown> = {}) => ({
  enabled: true, message: null, recipient: "owner@example.com", cutoffTime: "10:00 PM", timeZone: "Asia/Manila",
  scope: "All Locations", nextRunAt: "2026-12-08T14:00:00Z", runs, ...extra,
});

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});
afterEach(() => cleanup());

describe("DailyAutoSubmission", () => {
  it("shows the schedule and flags a failed run", async () => {
    get.mockResolvedValue({ data: status([
      run("2026-12-07", "Failed", { errorCode: "report_failed", error: "The Sales Summary could not be read from the database, so nothing was sent." }),
      run("2026-12-06", "Sent", { sentAt: "2026-12-06T14:00:30Z" }),
    ]) });
    render(<DailyAutoSubmission />);

    expect(await screen.findByText(/every day at 10:00 PM \(Asia\/Manila\)/)).toBeTruthy();
    expect(screen.getByText(/owner@example.com/)).toBeTruthy();
    expect(screen.getByText("1 needs attention")).toBeTruthy();
    expect(get).toHaveBeenCalledWith("/api-pos/analytics/sales-report/scheduled-submissions");

    fireEvent.click(screen.getByRole("button", { name: /Daily auto-submission/ }));
    expect(screen.getByText("SR-20261207-AUTO")).toBeTruthy();
    expect(screen.getByText(/could not be read from the database/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Try again/ })).toHaveLength(1); // not on the sent one
  });

  it("Try again resends the stored report for that date and shows the answer", async () => {
    get.mockResolvedValue({ data: status([run("2026-12-07", "Uncertain", { error: "No answer from the mailer." })]) });
    post.mockResolvedValue({ data: run("2026-12-07", "Sent", { sentAt: "2026-12-07T14:20:00Z", attempts: 2 }) });
    render(<DailyAutoSubmission />);

    fireEvent.click(await screen.findByRole("button", { name: /Daily auto-submission/ }));
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));

    await waitFor(() => expect(screen.getByText("Sent")).toBeTruthy());
    expect(post).toHaveBeenCalledWith("/api-pos/analytics/sales-report/scheduled-submissions/2026-12-07/retry", {}, { timeout: 70_000 });
    expect(screen.queryByRole("button", { name: /Try again/ })).toBeNull();
  });

  it("explains when the server has it turned off", async () => {
    get.mockResolvedValue({ data: status([], { enabled: false, message: "The daily 10 PM Sales Summary is turned off on the server." }) });
    render(<DailyAutoSubmission />);
    expect(await screen.findByText("The daily 10 PM Sales Summary is turned off on the server.")).toBeTruthy();
  });

  it("only failed and unconfirmed runs can be retried", () => {
    expect(["Pending", "Sending", "Sent", "Failed", "Uncertain"].filter((s) => canRetry(run("2026-12-07", s) as never)))
      .toEqual(["Failed", "Uncertain"]);
  });
});
