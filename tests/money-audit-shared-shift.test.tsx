// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pickRegisterBranch, readRegisterBranch, REGISTER_BRANCH_KEY, saveRegisterBranch } from "@/lib/registerBranch";
import type { MyLocation } from "@/lib/useMyLocations";

// Issue #42: a manager and a cashier ring up sales on one drawer, so both must sell under the
// register's branch and join the one shift already open there.

const ortigas: MyLocation = { locationId: 9, locationName: "Ortigas", locationType: "Store", isPrimary: true };
const makati: MyLocation = { locationId: 8, locationName: "Makati", locationType: "Store", isPrimary: false };

describe("register branch", () => {
  beforeEach(() => window.localStorage.clear());

  it("uses the primary branch until another of the user's branches is picked on this device", () => {
    expect(pickRegisterBranch([makati, ortigas], readRegisterBranch())).toBe(ortigas);

    saveRegisterBranch(8);
    expect(window.localStorage.getItem(REGISTER_BRANCH_KEY)).toBe("8");
    expect(pickRegisterBranch([makati, ortigas], readRegisterBranch())).toBe(makati);
  });

  it("ignores a saved branch the user is no longer assigned to", () => {
    saveRegisterBranch(5);
    expect(pickRegisterBranch([makati, ortigas], readRegisterBranch())).toBe(ortigas);
    expect(pickRegisterBranch([], readRegisterBranch())).toBeNull();
  });
});

const get = vi.fn();
const post = vi.fn();
const warning = vi.fn();
let role = "Cashier";

vi.mock("@/components/module-pos/api", () => ({ apiClient: { instance: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } } }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { role, username: "ana" }, isLoading: false }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: (...a: unknown[]) => warning(...a) } }));

const { default: StartingCashGate } = await import("@/components/module-pos/StartingCashGate");

describe("StartingCashGate when the branch's shift is already open", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("joins the open shift instead of recording a second float", async () => {
    role = "Cashier";
    const open = { id: 41, cashierName: "Ben Reyes", locationId: 8, businessDate: "2026-12-04", amount: 1000, createdAt: "2026-12-04T00:05:00Z" };
    get.mockResolvedValue({ data: { entry: null } });
    post.mockRejectedValue({
      response: { status: 409, data: { message: "Starting cash for Makati was already recorded for today by Ben Reyes.", entry: open } },
    });
    const onChange = vi.fn();

    render(<StartingCashGate locationId={8} onChange={onChange} />);
    fireEvent.change(await screen.findByPlaceholderText(/At least/), { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: /Confirm/ }));

    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(true, false));
    expect(warning).toHaveBeenCalledWith("Starting cash for Makati was already recorded for today by Ben Reyes.");
    expect(post).toHaveBeenCalledTimes(1);
    expect(screen.queryByPlaceholderText(/At least/)).toBeNull();
    expect(get).toHaveBeenCalledTimes(1); // no refetch needed: the reply carries the shift
  });
});
