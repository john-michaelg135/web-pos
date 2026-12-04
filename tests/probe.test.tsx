import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { Sidebar } from "@/components/shared/Sidebar";
import { sidebarItemsFor } from "@/components/shared/SidebarNav";
import { StaffProvider } from "@/context/AuthContext";
import { guard } from "@/lib/portal/guard";
import { rolesForPath } from "@/lib/portal/modules";
import { mayOpenProbe } from "@/lib/portal/roles";
import { cardsForTab, describeUnusual, minOrdersOf, recordDate, statusTone, notEnoughMessage, numbersLine, pageOf, scopeQuery, statValue, updatedLabel, visibleLinks, type ProbeInsight } from "@/lib/probe";
import { FAKE_PORTAL_URL, FAKE_SECRET, FAKE_SYSTEM, FakePortal, portalFetch } from "./fake-portal";

vi.mock("next/navigation", () => ({ usePathname: () => "/probe" }));

/** Issue #39: Probe sits under OVERVIEW after the Dashboard and opens by Role, not by an Enterprise Portal Module. */
describe("Probe access", () => {
  it.each([
    ["Manager", true],
    ["POS Manager", true],
    ["General Manager", true],
    ["Admin", true],
    ["CEO", true],
    ["Cashier", false],
    [undefined, false],
  ])("%s may open Probe: %s", (role, opens) => {
    expect(mayOpenProbe(role)).toBe(opens);
  });

  it("is a Role page, like Starting Cash", () => {
    expect(rolesForPath("/probe")).toEqual(expect.arrayContaining(["Manager", "POS Manager", "General Manager", "Admin", "CEO"]));
    expect(rolesForPath("/probe")).not.toContain("Cashier");
  });
});

describe("Probe in the sidebar", () => {
  const names = (role: string, modules: string[]) => sidebarItemsFor(modules, role).map((i) => `${i.group}:${i.name}`);

  it("comes right after the Dashboard, under OVERVIEW", () => {
    expect(names("Admin", ["Dashboard", "Sales Processing"])).toEqual(["OVERVIEW:Dashboard", "OVERVIEW:Probe", "SALES:Sales Processing"]);
  });

  it("opens the sidebar for a Manager, who has no Dashboard", () => {
    expect(names("Manager", ["Sales Processing", "Sales Reports"])).toEqual(["OVERVIEW:Probe", "SALES:Sales Processing", "INSIGHTS:Sales Reports"]);
  });

  it("shows for a General Manager whatever Modules the Portal granted", () => {
    expect(names("General Manager", [])).toEqual(["OVERVIEW:Probe"]);
  });

  it("never shows for a Cashier", () => {
    expect(names("Cashier", ["Sales Processing", "Order Management"])).not.toContain("OVERVIEW:Probe");
  });

  it("renders as a link to /probe with the OVERVIEW label, highlighted on its page", () => {
    const html = renderToStaticMarkup(
      <StaffProvider staff={{ name: "Mara", username: "mara", email: "mara@brenraphaels.test", role: "Manager" }} modules={["Sales Processing"]}>
        <SidebarProvider>
          <Sidebar />
        </SidebarProvider>
      </StaffProvider>,
    );

    expect(html).toContain('href="/probe"');
    expect(html).toMatch(/OVERVIEW<\/li>/);
    expect(html).toMatch(/data-active="true"[^>]*href="\/probe"|href="\/probe"[^>]*data-active="true"/);
  });
});

describe("Probe page helpers", () => {
  const card = (key: string, category: ProbeInsight["category"]) => ({ key, category }) as ProbeInsight;

  it("filters cards by tab", () => {
    const cards = [card("a", "stock"), card("b", "refunds"), card("c", "stock")];

    expect(cardsForTab(cards, "all").map((c) => c.key)).toEqual(["a", "b", "c"]);
    expect(cardsForTab(cards, "stock").map((c) => c.key)).toEqual(["a", "c"]);
    expect(cardsForTab(cards, "payments")).toEqual([]);
  });

  it("pages Unusual activity three at a time, as in CREOMS", () => {
    const five = [1, 2, 3, 4, 5];

    expect(pageOf(five, 0)).toMatchObject({ items: [1, 2, 3], pages: 2, range: "1–3 of 5" });
    expect(pageOf(five, 1)).toMatchObject({ items: [4, 5], range: "4–5 of 5" });
    expect(pageOf(five, 9).page).toBe(1);
  });

  it("shows up to five record links and counts the rest", () => {
    expect(visibleLinks([1, 2, 3, 4, 5, 6, 7])).toEqual({ shown: [1, 2, 3, 4, 5], more: 2 });
  });

  it("writes the rule's numbers like the screenshot", () => {
    expect(numbersLine({ count: 7, days: 7 })).toBe("count: 7 · days: 7");
  });

  it("says when the run was made, in Philippine time", () => {
    const now = new Date("2026-12-04T04:00:00Z");

    expect(updatedLabel("2026-12-03T22:00:00Z", now)).toBe("Updated today, 6:00 am");
    expect(updatedLabel("2026-12-02T22:04:00Z", now)).toBe("Updated yesterday, 6:04 am");
  });

  it("shows pesos for sales and a dash for a missing value", () => {
    expect(statValue("sales", { value: 12500, note: "", tone: null })).toMatch(/12,500/);
    expect(statValue("orders", { value: null, note: "", tone: null })).toBe("—");
  });

  it("names the minimum api-pos reports, 30 when it says nothing", () => {
    expect(minOrdersOf({ minOrders: 10 })).toBe(10);
    expect(minOrdersOf({})).toBe(30);
    expect(minOrdersOf(null)).toBe(30);
    expect(notEnoughMessage(10)).toContain("at least 10 completed sales");
    expect(notEnoughMessage(1)).toContain("at least 1 completed sale in");
  });

  it("says Unusual activity numbers in words, not as database fields", () => {
    expect(describeUnusual("refunds:1:4", { count: 7, days: 7 })).toBe("7 returns in the last 7 days");
    expect(describeUnusual("losses:1:4", { count: 3, days: 7 })).toBe("3 loss or damage records in the last 7 days");
    expect(describeUnusual("voids:1:abc", { count: 1, days: 7 })).toBe("1 void request in the last 7 days");
    expect(describeUnusual("waiting:1", { count: 6, hours: 1 })).toBe("6 requests waiting · oldest 1 hour");
    expect(describeUnusual("new-rule:1", { count: 2 })).toBe("count: 2");
  });

  it("colours a record's status and dates it in Philippine time", () => {
    expect(statusTone("Completed")).toBe("good");
    expect(statusTone("Refund Requested")).toBe("waiting");
    expect(statusTone("Rejected")).toBe("bad");
    expect(statusTone("Draft")).toBe("neutral");
    expect(recordDate("2026-12-02T17:30:00Z")).toBe("Dec 3, 2026");
    expect(recordDate(null)).toBe("");
  });

  it("leaves the branch out of the query for All branches", () => {
    expect(scopeQuery(7, null)).toBe("days=7");
    expect(scopeQuery(30, 4)).toBe("days=30&locationId=4");
  });
});

describe("Probe page guard", () => {
  const APP = "https://localhost:3002";
  let handle = "";

  async function signIn(role: string, modules: string[]) {
    const portal = new FakePortal();
    portal.addStaff("ada", { name: "Ada Okafor", username: "ada.okafor", email: "ada@brenraphaels.test", role }, modules);
    portal.signIn("ada");
    vi.stubGlobal("fetch", portalFetch(portal));
    const { createHash } = await import("node:crypto");
    const verifier = "v".repeat(43);
    const authorized = await fetch(
      `${FAKE_PORTAL_URL}/api/integrations/authorize?` +
        new URLSearchParams({
          system: FAKE_SYSTEM,
          redirect_uri: `${APP}/api/portal/callback`,
          state: "s",
          code_challenge: createHash("sha256").update(verifier).digest("base64url"),
          code_challenge_method: "S256",
        }),
      { redirect: "manual" },
    );
    const code = new URL(authorized.headers.get("location")!).searchParams.get("code");
    const exchanged = await fetch(`${FAKE_PORTAL_URL}/api/integrations/exchange`, {
      method: "POST",
      headers: { authorization: `Basic ${Buffer.from(`${FAKE_SYSTEM}:${FAKE_SECRET}`).toString("base64")}` },
      body: JSON.stringify({ code, state: "s", code_verifier: verifier, redirect_uri: `${APP}/api/portal/callback` }),
    });
    handle = (await exchanged.json()).handle;
  }

  const visit = async (path: string) => {
    const response = await guard(new NextRequest(`${APP}${path}`, { headers: { cookie: `pos_session=${handle}` } }));
    const location = response.headers.get("location");
    return location ? new URL(location).pathname : "pass";
  };

  beforeEach(() => {
    vi.stubEnv("PORTAL_URL", FAKE_PORTAL_URL);
    vi.stubEnv("PORTAL_SYSTEM_NAME", FAKE_SYSTEM);
    vi.stubEnv("PORTAL_SYSTEM_SECRET", FAKE_SECRET);
    vi.stubEnv("POS_APP_URL", APP);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it.each([
    ["Manager", ["Sales Processing"], "pass"],
    ["General Manager", ["Location Management"], "pass"],
    ["CEO", ["Dashboard"], "pass"],
    ["Cashier", ["Sales Processing", "Order Management"], "/no-access"],
  ])("%s with %j opening /probe: %s", async (role, modules, expected) => {
    await signIn(role, modules);

    expect(await visit("/probe")).toBe(expected);
  });
});
