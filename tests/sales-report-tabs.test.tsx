// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SalesReportPageSkeleton } from "@/components/shared/PageSkeleton";
import { StaffProvider } from "@/context/AuthContext";

afterEach(cleanup);
// The branch scope stays loading, as it is while this skeleton shows.
beforeEach(() => vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {}))));

const skeletonTabs = (role: string) => {
  render(
    <StaffProvider staff={{ name: "Test", username: "test", email: "test@pos.test", role }} modules={["Sales Reports", "Order Management"]}>
      <SalesReportPageSkeleton />
    </StaffProvider>,
  );
  return ["Sales Report", "Money Audit", "Online Sales"].filter((label) => screen.queryAllByText(label).some((el) => el.closest("[data-state]")));
};

describe("Sales Report loading skeleton tabs", () => {
  it("shows the Online Sales tab while loading for the General Manager and the Owner", () => {
    expect(skeletonTabs("General Manager")).toEqual(["Sales Report", "Money Audit", "Online Sales"]);
    cleanup();
    expect(skeletonTabs("CEO")).toEqual(["Sales Report", "Money Audit", "Online Sales"]);
  });

  it("never shows the Online Sales tab to branch Managers", () => {
    expect(skeletonTabs("Manager")).toEqual(["Sales Report", "Money Audit"]);
    cleanup();
    expect(skeletonTabs("POS Manager")).toEqual(["Sales Report", "Money Audit"]);
  });
});

const renderSkeleton = (role: string) =>
  render(
    <StaffProvider staff={{ name: "Test", username: "test", email: "test@pos.test", role }} modules={["Sales Reports", "Order Management"]}>
      <SalesReportPageSkeleton />
    </StaffProvider>,
  );

/** The placeholder selects in the Filters row. */
const filterBones = () => Array.from(screen.getByText("Filters").parentElement!.children).filter((el) => el.getAttribute("aria-hidden") === "true").length;

describe("Sales Report loading skeleton toolbar", () => {
  it("shows the General Manager the Report select, the branch picker and three filters, Cashier included", () => {
    renderSkeleton("General Manager");
    expect(screen.getByText("Report")).toBeTruthy();
    expect(screen.getByText("Period")).toBeTruthy();
    expect(filterBones()).toBe(3);
    expect(screen.getByText("Company sales for a period, compared with the period before.")).toBeTruthy();
  });

  it("shows a Manager two filters, with no Cashier filter", () => {
    renderSkeleton("Manager");
    expect(screen.getByText("Report")).toBeTruthy();
    expect(filterBones()).toBe(2);
  });
});
