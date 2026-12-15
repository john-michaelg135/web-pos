// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/manage/settings",
  useSearchParams: () => nav.params,
  useRouter: () => ({ push: vi.fn(), replace: nav.replace, prefetch: vi.fn() }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn() }));
vi.mock("@/components/module-pos/api", () => ({ apiClient: { instance: api } }));

import { SidebarProvider } from "@/components/ui/sidebar";
import { Sidebar } from "@/components/shared/Sidebar";
import { groupNavItems, sidebarItemsFor } from "@/components/shared/SidebarNav";
import { DaySelector, ViewManageSettings } from "@/components/views/ViewManageSettings";
import { StaffProvider } from "@/context/AuthContext";
import { describeDays, wholeNumber } from "@/lib/manage";
import { MANAGE_PATH, rolesForPath } from "@/lib/portal/modules";
import { effectsOfWrite, resetRevisitsForTests } from "@/lib/revisit-cache";
import { mayOpenManage } from "@/lib/portal/roles";

const staff = (role: string, username = role.toLowerCase().replace(/ /g, ".")) =>
  ({ name: `${role} Person`, username, email: `${username}@brenraphaels.test`, role });

type Route = { status?: number; body: unknown };
const routes = new Map<string, Route | ((init?: RequestInit) => Route)>();
const calls: { url: string; method: string; body?: unknown }[] = [];

function mockFetch() {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const route = routes.get(`${method} ${url}`);
    const answer = typeof route === "function" ? route(init) : route ?? { status: 404, body: { message: "not found" } };
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { "content-type": "application/json" } });
  }));
}

const page = (role: string, username?: string) =>
  render(
    <StaffProvider staff={staff(role, username)} modules={["Sales Processing"]}>
      <ViewManageSettings />
    </StaffProvider>,
  );

afterEach(() => {
  cleanup();
  resetRevisitsForTests();
  routes.clear();
  calls.length = 0;
  nav.params = new URLSearchParams();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Manage access rules", () => {
  it.each([
    ["General Manager", true],
    ["Manager", true],
    ["POS Manager", true],
    ["Cashier", false],
    ["Admin", true],
    ["CEO", false],
    [undefined, false],
  ])("%s may reach the Manage page: %s", (role, opens) => {
    expect(mayOpenManage(role)).toBe(opens);
  });

  it("is a Role page outside every Module, so the page guard refuses Cashiers", () => {
    expect(rolesForPath(MANAGE_PATH)).toEqual(["Manager", "POS Manager", "General Manager", "Admin"]);
    expect(rolesForPath("/manage")).not.toContain("Cashier");
    expect(rolesForPath("/manage")).not.toContain("CEO");
  });

  it("puts Settings last, under MANAGE, only when the person opens it", () => {
    const names = (opens: boolean) => sidebarItemsFor(["Sales Processing", "Sales Reports"], "Manager", opens).map((i) => `${i.group}:${i.name}`);
    expect(names(false)).not.toContain("Manage:Settings");
    expect(names(true).at(-1)).toBe("Manage:Settings");
  });

  it("shows Settings in the General Manager's sidebar without asking api-pos", () => {
    mockFetch();
    const html = renderToStaticMarkup(
      <StaffProvider staff={staff("General Manager")} modules={["Sales Reports"]}>
        <SidebarProvider><Sidebar /></SidebarProvider>
      </StaffProvider>,
    );
    expect(html).toContain(`href="${MANAGE_PATH}"`);
    expect(calls).toHaveLength(0);
  });
});

describe("helpers", () => {
  it("words the selected days in week order", () => {
    expect(describeDays(["Friday", "Monday", "Wednesday"])).toBe("Monday, Wednesday and Friday");
    expect(describeDays([])).toBe("No days");
    expect(describeDays(["Sunday"])).toBe("Sunday");
    expect(describeDays(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"])).toBe("Every day");
  });

  it("checks whole numbers in range like api-pos", () => {
    expect(wholeNumber("20", 1, 10000, "minimum weight")).toEqual({ ok: true, value: 20 });
    expect(wholeNumber("1,000", 1, 10000, "minimum weight")).toEqual({ ok: true, value: 1000 });
    expect(wholeNumber("12.5", 1, 10000, "minimum weight")).toEqual({ ok: false, reason: "The minimum weight must be a whole number." });
    expect(wholeNumber("0", 1, 10000, "minimum weight").ok).toBe(false);
    expect(wholeNumber("abc", 1, 10000, "minimum weight").ok).toBe(false);
    expect(wholeNumber("", 0, 10, "threshold")).toEqual({ ok: false, reason: "Enter the threshold." });
  });
});

describe("DaySelector", () => {
  it("is a group of pressed/unpressed buttons, one per day, kept in week order", () => {
    const onChange = vi.fn();
    render(<DaySelector value={["Wednesday"]} onChange={onChange} />);
    const group = screen.getByRole("group", { name: /Sales Summary/ });
    const buttons = within(group).getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
    expect(screen.getByRole("button", { name: "Wednesday" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Monday" }).getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(screen.getByRole("button", { name: "Monday" }));
    expect(onChange).toHaveBeenLastCalledWith(["Monday", "Wednesday"]);
    fireEvent.click(screen.getByRole("button", { name: "Wednesday" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});

describe("Manage → Settings page", () => {
  const orders = { minimumKg: 20, unit: "kg", max: 10000, saved: false };

  it("tells a Manager without a grant they have no access and loads nothing else", async () => {
    mockFetch();
    routes.set("GET /api-pos/manage/access/me", { body: { role: "Manager", isGeneralManager: false, subtabs: [] } });
    page("Manager", "no.grant");
    expect(await screen.findByText("You don't have access to Settings")).toBeTruthy();
    expect(calls.map((c) => c.url)).toEqual(["/api-pos/manage/access/me"]);
  });

  it("shows a Manager only the granted subtabs, and says so when a URL asks for another", async () => {
    mockFetch();
    nav.params = new URLSearchParams("tab=access");
    routes.set("GET /api-pos/manage/access/me", { body: { role: "Manager", isGeneralManager: false, subtabs: ["orders", "pricing"] } });
    routes.set("GET /api-pos/manage/settings/orders", { body: orders });
    page("Manager", "granted.manager");

    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Orders", "Pricing"]);
    expect(screen.getByRole("status").textContent).toContain("You don't have access to Access");
    expect(await screen.findByText("20 kg")).toBeTruthy();
    expect(calls.some((c) => c.url.includes("/access/grants"))).toBe(false);
  });

  it("gives the General Manager all five subtabs and saves the institutional minimum, keeping the old value on failure", async () => {
    mockFetch();
    routes.set("GET /api-pos/manage/settings/orders", { body: orders });
    let fail = true;
    routes.set("PUT /api-pos/manage/settings/orders", () =>
      fail ? { status: 400, body: { message: "The minimum weight must be from 1 to 10,000." } } : { body: { ...orders, minimumKg: 25, saved: true } });
    page("General Manager");

    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Orders", "Stocks", "Reports", "Pricing", "Access"]);
    await screen.findByText("20 kg");

    const input = screen.getByLabelText("Minimum weight per order");
    fireEvent.change(input, { target: { value: "2.5" } });
    expect(screen.getByRole("alert").textContent).toBe("The minimum weight must be a whole number.");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(input, { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toBe("The minimum weight must be from 1 to 10,000.");
    expect(screen.getByText("20 kg")).toBeTruthy();

    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("25 kg")).toBeTruthy();
    expect(calls.filter((c) => c.method === "PUT").map((c) => c.body)).toEqual([{ minimumKg: 25 }, { minimumKg: 25 }]);
  });

  it("saves report days explicitly, shows unsaved selections as unsaved, and refreshes the history", async () => {
    mockFetch();
    nav.params = new URLSearchParams("tab=reports");
    const every = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
    routes.set("GET /api-pos/manage/settings/reports", {
      body: { days: every, summary: "Every day", cutoffTime: "10:00 PM", timeZone: "Asia/Manila", nextRunAt: "2026-12-15T14:00:00Z", changedByName: null, changedAt: null },
    });
    const change = { id: 1, actorName: "General Manager Person", actorRole: "General Manager", changedAt: "2026-12-15T03:00:00Z", previousDays: every, newDays: every.slice(0, 6), previousSummary: "Every day", newSummary: "Monday, Tuesday, Wednesday, Thursday, Friday and Saturday" };
    let history: unknown[] = [];
    routes.set("GET /api-pos/manage/settings/reports/history", () => ({ body: { changes: history } }));
    routes.set("PUT /api-pos/manage/settings/reports", () => {
      history = [change];
      return { body: { days: every.slice(0, 6), summary: change.newSummary, cutoffTime: "10:00 PM", timeZone: "Asia/Manila", nextRunAt: "2026-12-15T14:00:00Z", changedByName: change.actorName, changedAt: change.changedAt } };
    });
    page("General Manager");

    expect(await screen.findByText(/No changes yet/)).toBeTruthy();
    const save = screen.getByRole("button", { name: "Save schedule" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Sunday" }));
    expect(screen.getByText(/not saved yet/)).toBeTruthy();
    fireEvent.click(save);

    await waitFor(() => expect(screen.getByRole("list", { name: "Schedule changes" }).textContent).toContain("General Manager Person"));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ days: every.slice(0, 6) });
    expect(screen.queryByText(/not saved yet/)).toBeNull();
  });

  it("lets the General Manager grant a Manager subtabs, offering only Orders, Stocks and Pricing", async () => {
    mockFetch();
    nav.params = new URLSearchParams("tab=access");
    const mara = { portalUserId: "p-mara", name: "Mara Cruz", username: "mara", role: "Manager", subtabs: [], grantedByName: null, updatedAt: null };
    routes.set("GET /api-pos/manage/access/grants", { body: { grantable: ["orders", "stocks", "pricing"], managers: [mara] } });
    routes.set("PUT /api-pos/manage/access/grants/p-mara", {
      body: { ...mara, subtabs: ["stocks"], grantedByName: "General Manager Person", updatedAt: "2026-12-15T03:00:00Z" },
    });
    page("General Manager");

    const group = await screen.findByRole("group", { name: "Settings Mara Cruz may open" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["Orders", "Stocks", "Pricing"]);
    fireEvent.click(within(group).getByRole("button", { name: "Stocks" }));
    fireEvent.click(screen.getByRole("button", { name: "Save access for Mara Cruz" }));

    expect(await screen.findByText(/Can open Stocks/)).toBeTruthy();
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ subtabs: ["stocks"] });
  });

  it("puts the existing Senior/PWD card on Pricing, against the Manage address", async () => {
    mockFetch();
    nav.params = new URLSearchParams("tab=pricing");
    api.get.mockResolvedValue({ data: { kind: "percent", hundredths: 500, limitInCentavos: 12500, per: "week", summary: "5% off, up to ₱125 per week", changedByName: null } });
    page("General Manager");
    expect(await screen.findByText("5% off, up to ₱125 per week")).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith("/api-pos/manage/settings/pricing/senior-pwd-discount");
  });
});

describe("CREOMS sidebar dimensions", () => {
  it("renders CREOMS's measured paddings and draws no scrollbar on the nav list", () => {
    const html = renderToStaticMarkup(
      <StaffProvider staff={staff("Manager")} modules={["Sales Processing"]}>
        <SidebarProvider><Sidebar /></SidebarProvider>
      </StaffProvider>,
    );
    const content = html.match(/<div[^>]*data-sidebar="content"[^>]*>/)?.[0] ?? "";
    expect(content).toContain("px-3 py-4");
    expect(content).toContain("[scrollbar-width:none]");
    expect(content).toContain("[&amp;::-webkit-scrollbar]:hidden");
    expect(html.match(/<div[^>]*data-sidebar="group"[^>]*>/)?.[0]).toContain("p-2");
    expect(html.match(/<div[^>]*data-sidebar="footer"[^>]*>/)?.[0]).toContain("p-2");
  });
});

describe("Settings load speed", () => {
  const orders = { minimumKg: 20, unit: "kg", max: 10000, saved: false };
  const stocks = { threshold: 50, unit: "units", max: 100000, saved: false, itemOverrides: 0 };

  it("paints a revisited subtab from the kept answer at once, then checks it once in the background", async () => {
    mockFetch();
    routes.set("GET /api-pos/manage/settings/orders", { body: orders });
    routes.set("GET /api-pos/manage/settings/stocks", { body: stocks });
    routes.set("GET /api-pos/manage/settings/reports", { body: { days: [], summary: "No days", cutoffTime: "10:00 PM", timeZone: "Asia/Manila", nextRunAt: null, changedByName: null, changedAt: null } });
    routes.set("GET /api-pos/manage/settings/reports/history", { body: { changes: [] } });
    routes.set("GET /api-pos/manage/access/grants", { body: { grantable: [], managers: [] } });
    page("General Manager");
    await screen.findByText("20 kg");
    cleanup();

    routes.set("GET /api-pos/manage/settings/orders", { body: { ...orders, minimumKg: 22, saved: true } });
    page("General Manager");
    expect(screen.getByText("20 kg")).toBeTruthy(); // first render: no skeleton
    expect(await screen.findByText("22 kg")).toBeTruthy();
  });

  it("reads the other granted subtabs ahead, so switching paints without waiting", async () => {
    mockFetch();
    routes.set("GET /api-pos/manage/access/me", { body: { role: "Manager", isGeneralManager: false, subtabs: ["orders", "stocks"] } });
    routes.set("GET /api-pos/manage/settings/orders", { body: orders });
    routes.set("GET /api-pos/manage/settings/stocks", { body: stocks });
    page("Manager", "fast.manager");
    await screen.findByText("20 kg");
    await waitFor(() => expect(calls.some((c) => c.url === "/api-pos/manage/settings/stocks")).toBe(true), { timeout: 2000 });
    expect(calls.some((c) => c.url.includes("/access/grants") || c.url.includes("/reports"))).toBe(false);
  });

  it("asks a Manager's access once: the page reuses the sidebar's answer", async () => {
    mockFetch();
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), onchange: null, dispatchEvent: vi.fn() }));
    routes.set("GET /api-pos/manage/access/me", { body: { role: "Manager", isGeneralManager: false, subtabs: ["orders"] } });
    routes.set("GET /api-pos/manage/settings/orders", { body: orders });
    render(
      <StaffProvider staff={staff("Manager", "one.ask")} modules={["Sales Processing"]}>
        <SidebarProvider><Sidebar /></SidebarProvider>
      </StaffProvider>,
    );
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith("/access/me"))).toHaveLength(1));
    cleanup();
    page("Manager", "one.ask");
    expect(screen.queryByLabelText("Loading Settings")).toBeNull(); // tabs show at once
    expect((await screen.findAllByRole("tab")).map((t) => t.textContent)).toEqual(["Orders"]);
  });

  it("a saved threshold makes Stock Management read its rows again", () => {
    expect(effectsOfWrite("/api-pos/manage/settings/stocks")).toEqual(["manage-settings", "stock-levels"]);
    expect(effectsOfWrite("/api-pos/manage/settings/pricing/senior-pwd-discount")).toEqual(["manage-settings"]);
    expect(effectsOfWrite("/api-pos/manager-pin")).toEqual([]);
  });

  it("keeps a space on both sides of the bold word in the Stocks explanation", async () => {
    mockFetch();
    nav.params = new URLSearchParams("tab=stocks");
    routes.set("GET /api-pos/manage/settings/stocks", { body: stocks });
    page("General Manager");
    const bold = await screen.findByText("below");
    expect(bold.parentElement!.textContent).toContain("quantity is below this number");
  });
});

describe("Admin and the Owner", () => {
  it("gives an Admin every subtab and Settings in the sidebar without asking api-pos, and the CEO neither", async () => {
    mockFetch();
    routes.set("GET /api-pos/manage/settings/orders", { body: { minimumKg: 20, unit: "kg", max: 10000, saved: false } });
    page("Admin");
    expect((await screen.findAllByRole("tab")).map((t) => t.textContent)).toEqual(["Orders", "Stocks", "Reports", "Pricing", "Access"]);
    expect(calls.some((c) => c.url.endsWith("/access/me"))).toBe(false);

    const sidebar = (role: string) => renderToStaticMarkup(
      <StaffProvider staff={staff(role)} modules={["Dashboard"]}>
        <SidebarProvider><Sidebar /></SidebarProvider>
      </StaffProvider>,
    );
    expect(sidebar("Admin")).toContain(`href="${MANAGE_PATH}"`);
    expect(sidebar("CEO")).not.toContain(`href="${MANAGE_PATH}"`);
  });
});

describe("MANAGE group", () => {
  it("lists Location Management, then Settings, under one MANAGE label", () => {
    const items = sidebarItemsFor(["Dashboard", "Location Management"], "Admin", true);
    expect(groupNavItems(items).map((g) => [g.label, g.items.map((i) => i.name)])).toEqual([
      ["Overview", ["Dashboard", "Probe"]],
      ["Manage", ["Location Management", "Settings"]],
    ]);
  });
});
