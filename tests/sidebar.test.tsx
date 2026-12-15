import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { Sidebar } from "@/components/shared/Sidebar";
import { navItemsFor, systems } from "@/components/shared/SidebarNav";
import { StaffProvider } from "@/context/AuthContext";

let pathname = "/";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

// Admin may use all seven Modules, so the `modules` passed in alone decide what shows. Admin's Role also
// opens Probe (issue #39), which sits under OVERVIEW right after the Dashboard whatever the Modules, and
// Manage → Settings (issue #164), last under MANAGE.
const ada = { name: "Ada Okafor", username: "ada.okafor", email: "ada@brenraphaels.test", role: "Admin" };

const render = (modules: string[]) =>
  renderToStaticMarkup(
    <StaffProvider staff={ada} modules={modules}>
      <SidebarProvider>
        <Sidebar />
      </SidebarProvider>
    </StaffProvider>,
  );

const linkTexts = (html: string) =>
  [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>.*?<span>([^<]+)<\/span>/g)].map((m) => m[2]);

const activeLinks = (html: string) =>
  [...html.matchAll(/<a [^>]*data-active="true"[^>]*>.*?<span>([^<]+)<\/span>/g)].map((m) => m[1]);

describe("sidebar", () => {
  beforeEach(() => {
    pathname = "/";
  });

  it("shows only the allowed Modules, in sidebar order", () => {
    expect(linkTexts(render(["Stock Management", "Dashboard", "Sales Reports"]))).toEqual([
      "Dashboard",
      "Probe",
      "Stock Management",
      "Sales Reports",
      "Settings",
    ]);
  });

  it("shows Location Management under MANAGE, then Settings, highlighted on its page", () => {
    pathname = "/location-management";
    const html = render(["Dashboard", "Sales Reports", "Location Management"]);
    const labels = [...html.matchAll(/<li aria-hidden="true" class="[^"]*">([A-Za-z]+)<\/li>/g)].map((m) => m[1]);

    expect(linkTexts(html)).toEqual(["Dashboard", "Probe", "Sales Reports", "Location Management", "Settings"]);
    expect(labels).toEqual(["Overview", "Insights", "Manage"]);
    expect(html).toContain('href="/location-management"');
    expect(activeLinks(html)).toEqual(["Location Management"]);
  });

  it("has no ADMIN group: without the Module, MANAGE holds only Settings", () => {
    const html = render(["Dashboard", "Sales Reports"]);
    const labels = [...html.matchAll(/<li aria-hidden="true" class="[^"]*">([A-Za-z]+)<\/li>/g)].map((m) => m[1]);

    expect(html).not.toContain("Location Management");
    expect(html).not.toContain(">Admin</li>");
    expect(labels).toEqual(["Overview", "Insights", "Manage"]);
  });

  it("shows all seven Modules when all are allowed, with Probe after the Dashboard", () => {
    const names = ["Dashboard", "Sales Processing", "Order Management", "Product Management", "Stock Management", "Sales Reports", "Location Management"];

    expect(linkTexts(render(names))).toEqual(["Dashboard", "Probe", ...names.slice(1), "Settings"]);
  });

  it("groups the Modules under OVERVIEW, SALES, CATALOG and INSIGHTS, with the Dashboard under OVERVIEW on top", () => {
    const html = render(navItemsFor(["Dashboard", "Sales Processing", "Order Management", "Product Management", "Stock Management", "Sales Reports"]).map((i) => i.name));
    const labels = [...html.matchAll(/<li aria-hidden="true" class="[^"]*">([A-Za-z]+)<\/li>/g)].map((m) => m[1]);

    expect(labels).toEqual(["Overview", "Sales", "Catalog", "Insights", "Manage"]);
    expect(html.indexOf("Overview")).toBeLessThan(html.indexOf("Dashboard"));
    expect(html.indexOf("Dashboard")).toBeLessThan(html.indexOf("Sales"));
  });

  it("leaves out a group label when the Staff member holds none of its Modules", () => {
    const html = render(["Dashboard", "Sales Processing", "Sales Reports"]);
    const labels = [...html.matchAll(/<li aria-hidden="true" class="[^"]*">([A-Za-z]+)<\/li>/g)].map((m) => m[1]);

    expect(labels).toEqual(["Overview", "Sales", "Insights", "Manage"]);
  });

  it("keeps OVERVIEW for Probe alone without the Dashboard", () => {
    const html = render(["Sales Processing"]);

    expect(linkTexts(html)).toEqual(["Probe", "Sales Processing", "Settings"]);
    expect(html).toContain("Overview");
  });

  it("spaces items 4px apart with an 8px icon gap, as CREOMS renders them", () => {
    const html = render(["Dashboard"]);

    expect(html).toMatch(/data-sidebar="menu" class="[^"]*\bgap-1\b/);
    expect(html).toMatch(/data-sidebar="menu-button"[^>]*class="[^"]*\bgap-2\b/);
  });

  it("sets items in 15px medium text with 18px icons", () => {
    const html = render(["Dashboard"]);

    expect(html).toContain("text-[15px]");
    expect(html).toContain("font-medium");
    expect(html).toContain("size-[18px]");
  });

  it("is 296px wide", () => {
    expect(render(["Dashboard"])).toContain("w-[18.5rem]");
  });

  it("shows the Point of Sale System lockup", () => {
    const html = render(["Dashboard"]);

    expect(html).toContain("Point of Sale System");
    expect(html).toContain("logo-tile.png");
  });

  it("shows only the Role-opened Probe and Settings when no Module is allowed", () => {
    expect(linkTexts(render([]))).toEqual(["Probe", "Settings"]);
  });
});

describe("system switcher", () => {
  it("has exactly the five entries, POS active", () => {
    expect(systems.map((s) => s.portalName ?? s.fullName)).toEqual(["Enterprise Portal", "CRMS", "HRMS", "POS", "IMS"]);
    expect(systems.filter((s) => s.active).map((s) => s.portalName)).toEqual(["POS"]);
  });

  it("defaults to the production addresses", () => {
    expect(Object.fromEntries(systems.map((s) => [s.portalName ?? s.fullName, s.url]))).toEqual({
      "Enterprise Portal": "https://portal.brenraphaels.tech/",
      CRMS: "https://creoms.brenraphaels.tech",
      HRMS: "https://hrms.brenraphaels.tech",
      POS: undefined,
      IMS: "https://ims.brenraphaels.tech",
    });
  });
});

describe("active tab", () => {
  it("highlights the Dashboard on the root only", () => {
    const all = navItemsFor(["Dashboard", "Sales Processing"]).map((i) => i.name);

    expect(activeLinks(render(all))).toEqual(["Dashboard"]);

    pathname = "/sales-processing";
    expect(activeLinks(render(all))).not.toContain("Dashboard");
  });

  it("highlights the current page and the pages beneath it", () => {
    const all = navItemsFor(["Dashboard", "Sales Processing"]).map((i) => i.name);
    const sales = navItemsFor(["Sales Processing"])[0].href;

    pathname = sales;
    expect(activeLinks(render(all))).toEqual(["Sales Processing"]);

    pathname = `${sales}/42`;
    expect(activeLinks(render(all))).toEqual(["Sales Processing"]);
  });
});
