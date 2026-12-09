// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";

const sonner = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  custom: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: sonner }));

import { toast } from "@/lib/toast";

type Opts = { description?: ReactElement; duration?: number; id?: string | number };
const lastCall = (fn: typeof sonner.success) => fn.mock.calls.at(-1) as [unknown, Opts];

describe("lib/toast (issue #143: plain Sonner toasts, like CREOMS)", () => {
  beforeEach(() => { vi.clearAllMocks(); cleanup(); });

  it("shows a plain message as Sonner's own success toast, never a custom card", () => {
    toast.success("POS sales imported");
    const [title, opts] = lastCall(sonner.success);
    expect(title).toBe("POS sales imported");
    expect(opts).toEqual({});
    expect(sonner.custom).not.toHaveBeenCalled();
  });

  it("keeps errors and warnings up for 6s unless the caller sets a duration, and keeps ids", () => {
    toast.error("Failed to save.");
    expect(lastCall(sonner.error)[1]).toEqual({ duration: 6000 });
    toast.warning("Low stock", { duration: 9000, id: "stock" });
    expect(lastCall(sonner.warning)[1]).toEqual({ duration: 9000, id: "stock" });
    toast.dismiss("stock");
    expect(sonner.dismiss).toHaveBeenCalledWith("stock");
  });

  it("turns a structured order pop-up into a title plus a description with every detail", () => {
    toast.success({
      title: "Void approved",
      meta: "ORD-20261111-0004 · −₱199.00",
      details: [
        { item: { name: "Ube Halaya Smooth", packaging: "Pouch", size: "250g" }, value: "+1 restocked" },
        { label: "Cash back", value: "₱199.00" },
      ],
      note: "A manager approved it.",
    });
    const [title, opts] = lastCall(sonner.success);
    expect(title).toBe("Void approved");
    render(opts.description!);
    expect(screen.getByText("ORD-20261111-0004 · −₱199.00")).toBeTruthy();
    expect(screen.getByText("Ube Halaya Smooth · Pouch 250g")).toBeTruthy();
    expect(screen.getByText("+1 restocked")).toBeTruthy();
    expect(screen.getByText("Cash back")).toBeTruthy();
    expect(screen.getByText("A manager approved it.")).toBeTruthy();
  });

  it("summarises long item lists instead of growing the toast", () => {
    toast.success({
      title: "Refund approved",
      details: Array.from({ length: 6 }, (_, i) => ({ label: `Item ${i + 1}`, value: "+1" })),
    });
    render(lastCall(sonner.success)[1].description!);
    expect(screen.getByText("Item 4")).toBeTruthy();
    expect(screen.queryByText("Item 5")).toBeNull();
    expect(screen.getByText(/and 2 more items/)).toBeTruthy();
  });
});
