// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ViewLocationsManagement from "@/components/views/ViewLocationsManagement";

const mocks = vi.hoisted(() => ({ read: vi.fn(), update: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { isSuperUser: true, username: "admin" } }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/lib/useUrlTab", () => ({ useUrlTab: () => "branches", setUrlTab: vi.fn() }));
vi.mock("@/lib/branch-list", () => ({ readBranches: mocks.read }));
vi.mock("@/components/module-pos/api", () => ({ apiClient: { apiPos: { locationsUpdate: mocks.update } } }));
vi.mock("@/lib/toast", () => ({ toast: { success: mocks.success, error: mocks.error, warning: mocks.warning } }));

const branches = [
  { locationId: 1, locationName: "First", locationType: "Store", isActive: true },
  { locationId: 2, locationName: "Second", locationType: "Store", isActive: true },
];
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const toggle = (name: string) => screen.getByRole("switch", { name: `Active status for ${name}` }) as HTMLButtonElement;

beforeEach(() => { vi.clearAllMocks(); mocks.read.mockReset().mockResolvedValue(branches); mocks.update.mockReset(); });
afterEach(cleanup);

it("updates immediately, keeps rows visible and preserves a saved change when sync or refresh fails", async () => {
  const save = deferred<{ headers: Record<string, string> }>();
  const refresh = deferred<typeof branches>();
  mocks.update.mockReturnValue(save.promise);
  mocks.read.mockResolvedValueOnce(branches).mockReturnValueOnce(refresh.promise);
  render(<ViewLocationsManagement />);
  await screen.findByText("First");
  fireEvent.click(toggle("First"));
  expect(toggle("First").getAttribute("aria-checked")).toBe("false");
  expect(toggle("First").disabled).toBe(true);
  expect(toggle("Second").disabled).toBe(false);
  await act(async () => save.resolve({ headers: { "x-scms-sync": "failed" } }));
  expect(mocks.warning).toHaveBeenCalled();
  expect(screen.getByText("First")).toBeTruthy();
  await act(async () => refresh.reject(new Error("refresh failed")));
  expect(toggle("First").getAttribute("aria-checked")).toBe("false");
  expect(mocks.error).toHaveBeenCalledWith("Failed to load branches.");
});

it("rolls back a failed save", async () => {
  const save = deferred<never>();
  mocks.update.mockReturnValue(save.promise);
  render(<ViewLocationsManagement />);
  await screen.findByText("First");
  fireEvent.click(toggle("First"));
  await act(async () => save.reject(new Error("save failed")));
  await waitFor(() => expect(toggle("First").getAttribute("aria-checked")).toBe("true"));
  expect(mocks.error).toHaveBeenCalledWith("Failed to update branch status.");
});

it("does not let an earlier refresh overwrite another branch's pending change", async () => {
  const first = deferred<{ headers: object }>();
  const second = deferred<{ headers: object }>();
  const refresh = deferred<typeof branches>();
  mocks.update.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  mocks.read.mockResolvedValueOnce(branches).mockReturnValueOnce(refresh.promise)
    .mockResolvedValue([{ ...branches[0], isActive: false }, { ...branches[1], isActive: false }]);
  render(<ViewLocationsManagement />);
  await screen.findByText("First");
  fireEvent.click(toggle("First"));
  await act(async () => first.resolve({ headers: {} }));
  fireEvent.click(toggle("Second"));
  await act(async () => refresh.resolve(branches));
  expect(toggle("First").getAttribute("aria-checked")).toBe("false");
  expect(toggle("Second").getAttribute("aria-checked")).toBe("false");
  await act(async () => second.resolve({ headers: {} }));
  await waitFor(() => expect(toggle("Second").disabled).toBe(false));
  expect(toggle("Second").getAttribute("aria-checked")).toBe("false");
});
