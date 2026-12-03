// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { DashboardSkeleton, ReportSkeleton } from "@/components/shared/PageSkeleton";

afterEach(cleanup);

// The loading skeletons draw the live views' labels, so nothing renames itself when the data arrives.
describe("Sales metrics loading skeletons", () => {
  it("lays out the Sales Report summary as gross − discounts − returns = net sales, then other income", () => {
    render(<ReportSkeleton />);
    const rows = screen.getAllByRole("row", { hidden: true }).map((r) => r.textContent?.trim());
    const summary = [
      "Gross sales",
      "Less: Sales discounts (Senior Citizen / PWD)",
      "Less: Sales returns (approved refunds)",
      "Net sales",
      "Other income: forfeited deposits",
      "Other income: kept change (misc.)",
      "Net sales and other income",
    ];
    expect(rows.filter((r) => summary.includes(r ?? ""))).toEqual(summary);
    expect(screen.getAllByText("Average sale value")).toHaveLength(2); // key figure and statistics row
    expect(screen.getByText("Stock losses (at selling price)")).toBeTruthy();
    expect(screen.queryByText(/after system losses|Misc\. sales|Net product sales/)).toBeNull();
  });

  it("draws the owner dashboard's cards and panels with their live titles", () => {
    render(<DashboardSkeleton />);
    for (const label of [
      "Net sales",
      "Collections",
      "Refunds pending",
      "Transactions",
      "Average sale value",
      "Units sold",
      "Other income",
      "Stock losses (at selling price)",
      "Collections over time",
      "Net sales by branch",
      "Best sellers",
      "Net sales by channel",
      "Branches today",
    ]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.queryByText(/Money collected/)).toBeNull();
  });
});
