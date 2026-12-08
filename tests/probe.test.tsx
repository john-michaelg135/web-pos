// @vitest-environment jsdom
import { NextRequest } from "next/server";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ViewProbe } from "@/components/views/ViewProbe";
import { SidebarProvider } from "@/components/ui/sidebar";
import { Sidebar } from "@/components/shared/Sidebar";
import { sidebarItemsFor } from "@/components/shared/SidebarNav";
import { StaffProvider } from "@/context/AuthContext";
import { guard } from "@/lib/portal/guard";
import { rolesForPath } from "@/lib/portal/modules";
import { mayOpenProbe } from "@/lib/portal/roles";
import {
  alertTime, anomalyQuery, cardsForTab, linkedAlertId, confusionCounts, modelStillReplaying, percentText, reportDate, trainingWindow, type ProbeModelReport, emptyAlertsMessage, evidenceLines, latestRequest, minOrdersOf, recordDate, scanNote, statusActions, statusBody, statusTone,
  notEnoughMessage, scopeQuery, statValue, updatedLabel, type ProbeAnomalyAlert, type ProbeAnomalyDetail, type ProbeAnomalyPage, type ProbeInsight,
} from "@/lib/probe";
import { toast } from "@/lib/toast";
import { FAKE_PORTAL_URL, FAKE_SECRET, FAKE_SYSTEM, FakePortal, portalFetch } from "./fake-portal";

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/probe",
  useSearchParams: () => nav.params,
  useRouter: () => ({ push: vi.fn(), replace: nav.replace, prefetch: vi.fn() }),
}));
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
// Copilot has its own tests (probe-copilot.test.tsx) and its own requests; the page tests leave it out.
vi.mock("@/components/module-pos/ProbeCopilot", () => ({ ProbeCopilot: () => null }));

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

// ── Anomaly alerts (issue #49) ──

const MODEL_REPORT: ProbeModelReport = {
  deployed: true, problem: null, artifactId: "iforest_20261204_233645", trainedAt: "2026-12-04T23:36:45Z", trainedUntil: "2026-12-04T23:36:40Z",
  trainingDays: 180, contamination: 0.01, minTrainingOrders: 40,
  channels: [
    { segment: "Store", label: "walk-in store", trained: true, trainingOrders: 979 },
    { segment: "Bazaar", label: "bazaar", trained: false, trainingOrders: 0 },
    { segment: "Institutional", label: "institutional", trained: false, trainingOrders: 0 },
    { segment: "Online", label: "online", trained: false, trainingOrders: 0 },
  ],
  metrics: { precision: 0.3, recall: 0.0211, f1: 0.0395, confusionMatrix: [[830, 7], [139, 3]], labelSource: "proxy: robust z-score >= 3.5" },
  reviews: { new: 6, reviewed: 3, dismissed: 1 },
  scan: { lastSuccessAt: "2026-12-05T00:10:00Z", failing: false, scannedWithArtifactId: "iforest_20261204_233645", historyReplayed: true },
};

const alertOf = (over: Partial<ProbeAnomalyAlert> = {}): ProbeAnomalyAlert => ({
  alertId: "ALT-1d11e1f68c4b", kind: "sale", kindLabel: "Sale", risk: "High",
  reason: "Rung up at 2 AM, when Antipolo Store Branch rarely sells (1 of its last 259 sales)",
  status: "New", occurredAt: "2026-12-01T18:40:00Z", detectedAt: "2026-12-04T23:15:09Z", amount: 25,
  orderNumber: "ORD-20261201-5614", aggregate: false, segment: "Store", segmentLabel: "walk-in store", cashierName: "Ana Cruz",
  locationId: 1, branch: "Antipolo Store Branch", statusChangedAt: null, statusChangedByName: null,
  ...over,
});

const alertPage = (alerts: ProbeAnomalyAlert[], over: Partial<ProbeAnomalyPage> = {}): ProbeAnomalyPage => ({
  alerts, total: alerts.length, page: 1, pageSize: 5, totalPages: alerts.length ? 1 : 0,
  statusCounts: { New: alerts.filter((a) => a.status === "New").length, Reviewed: 0, Dismissed: 0 },
  scan: { lastSuccessAt: "2026-12-04T23:15:09Z", failing: false, historyReplayed: true, modelArtifactId: "iforest_20261204_231409" },
  ...over,
});

const detailOf = (alert: ProbeAnomalyAlert, over: Partial<ProbeAnomalyDetail> = {}): ProbeAnomalyDetail => ({
  alert,
  explanation: ["This is a walk-in store transaction, so it was compared only with other walk-in store orders.", "A flag means the transaction needs a second look; it is not proof of wrongdoing."],
  findings: [{ code: "unusual-hour", risk: "Medium", text: "Rung up at 2 AM" }, { code: "model-outlier", risk: "High", text: "Unusual combination of amount, units, price per unit, discount and time" }],
  figures: { segment: "Store", typicalAmount: 180, typicalUnits: 1, baselineOrders: 259, baselineScope: "at Antipolo Store Branch", zAmount: -2.54, zUnits: 0 },
  modelScore: -0.029240719011773164,
  link: { label: "Order ORD-20261201-5614", href: "/order-management?orderId=5614" },
  ...over,
});

describe("Anomaly alert helpers", () => {
  it("reads only an alert ID from a link", () => {
    expect(linkedAlertId("ALT-1d11e1f68c4b")).toBe("ALT-1d11e1f68c4b");
    expect(linkedAlertId(null)).toBeNull();
    expect(linkedAlertId("ALT-../x")).toBeNull();
    expect(linkedAlertId("ORD-20261205-0004")).toBeNull();
  });

  it("asks api-pos for one page of a status, with the branch only when one is picked", () => {
    expect(anomalyQuery(null, 1, "New")).toBe("page=1&pageSize=5&status=New");
    expect(anomalyQuery(4, 3, "All")).toBe("page=3&pageSize=5&status=All&locationId=4");
    expect(anomalyQuery(null, 0, "Reviewed")).toContain("page=1");
    expect(statusBody(null, "Dismissed")).toEqual({ locationId: null, status: "Dismissed" });
  });

  it("offers explicit review actions, and a way back to New", () => {
    expect(statusActions("New").map((a) => a.label)).toEqual(["Mark reviewed", "Dismiss alert"]);
    expect(statusActions("Reviewed")).toEqual([{ status: "New", label: "Mark as new" }]);
    expect(statusActions("Dismissed")).toEqual([{ status: "New", label: "Mark as new" }]);
  });

  it("dates an alert in Philippine time", () => {
    expect(alertTime("2026-12-01T18:40:00Z")).toBe("Dec 2, 2026, 2:40 am");
  });

  it("lists the evidence the checks used, and totals for an alert over several records", () => {
    const lines = evidenceLines(detailOf(alertOf()));
    expect(lines[0]).toMatch(/^Amount: ₱25\.00$/);
    expect(lines).toContain("Distance from usual (robust z-score, 3.5 or more is unusual): amount -2.54, units 0");
    expect(lines).toContain("Model score: -0.0292 (below 0 is unusual for this channel)");
    expect(lines).toContain("Cashier: Ana Cruz");

    const burst = evidenceLines({ alert: alertOf({ kind: "void-burst", aggregate: true, amount: 540 }), figures: {}, modelScore: null });
    expect(burst[0]).toMatch(/^Total: ₱540\.00$/);
    expect(burst.some((l) => l.startsWith("Model score"))).toBe(false);
  });

  it("tells an empty list apart from one that couldn't load or is behind", () => {
    expect(emptyAlertsMessage("New")).toMatch(/^No new anomaly alerts/);
    expect(emptyAlertsMessage("Dismissed")).toBe("No dismissed anomaly alerts.");
    expect(emptyAlertsMessage("All")).toBe("No anomaly alerts for this branch yet.");
    expect(scanNote(null)).toBeNull();
    expect(scanNote(alertPage([]).scan)).toBeNull();
    expect(scanNote({ lastSuccessAt: null, failing: false, historyReplayed: false, modelArtifactId: null })).toMatch(/first scan/);
    expect(scanNote({ lastSuccessAt: "2026-12-04T23:15:09Z", failing: true, historyReplayed: true, modelArtifactId: null }))
      .toBe("The latest scan didn't finish; these alerts are as of Dec 5, 2026, 7:15 am.");
  });

  it("keeps only the newest request current", () => {
    const requests = latestRequest();
    const first = requests.next();
    const second = requests.next();
    expect(requests.isCurrent(first)).toBe(false);
    expect(requests.isCurrent(second)).toBe(true);
  });
});

describe("Model accuracy report helpers", () => {
  it("writes shares with one decimal, so a small recall isn't 0%", () => {
    expect(percentText(0.3)).toBe("30.0%");
    expect(percentText(0.0211)).toBe("2.1%");
    expect(percentText(null)).toBe("—");
  });

  it("names the confusion matrix cells as scikit-learn lays them out", () => {
    expect(confusionCounts([[830, 7], [139, 3]])).toEqual({
      usualKept: 830, usualFlagged: 7, unusualKept: 139, unusualFlagged: 3, flagged: 10, unusual: 142, total: 979,
    });
    expect(confusionCounts(null)).toBeNull();
    expect(confusionCounts([[1, 2, 3]])).toBeNull();
  });

  it("knows when a newly deployed model is still re-checking past sales (api-pos#53)", () => {
    expect(modelStillReplaying(MODEL_REPORT)).toBe(false);
    expect(modelStillReplaying({ ...MODEL_REPORT, scan: { ...MODEL_REPORT.scan!, historyReplayed: false } })).toBe(true);
    // An older api-pos sends no scan: say nothing rather than guess.
    expect(modelStillReplaying({ ...MODEL_REPORT, scan: undefined })).toBe(false);
    expect(modelStillReplaying({ ...MODEL_REPORT, deployed: false, scan: { ...MODEL_REPORT.scan!, historyReplayed: false } })).toBe(false);
  });

  it("dates the training window in Philippine time", () => {
    expect(trainingWindow(MODEL_REPORT)).toBe("180 days to Dec 5, 2026");
    expect(trainingWindow({ trainingDays: null, trainedUntil: null })).toBe("—");
    expect(reportDate("2026-12-04T23:36:45Z")).toBe("Dec 5, 2026");
  });
});

/** The panel on the page, against a stand-in api-pos. */
describe("Anomaly alerts panel", () => {
  const SCOPE = {
    role: "General Manager", seesAllBranches: true, mayAskModel: false,
    locations: [{ id: 1, name: "Antipolo Store Branch" }, { id: 2, name: "Cainta Branch" }],
  };
  const INSIGHTS = { locationId: null, scopeName: "All branches", days: 30, run: null, answers: {} };

  type Handler = (url: URL, init?: RequestInit) => Response | Promise<Response>;
  let alertsHandler: Handler;
  let detailHandler: Handler;
  let statusHandler: Handler;
  let modelHandler: Handler;
  let calls: { url: URL; init?: RequestInit }[];

  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const fail = (status: number, message: string) => new Response(JSON.stringify({ message }), { status, headers: { "content-type": "application/json" } });
  const alertCalls = () => calls.filter((c) => c.url.pathname === "/api-pos/probe/anomaly-alerts");

  beforeEach(() => {
    calls = [];
    alertsHandler = () => ok(alertPage([alertOf()]));
    detailHandler = () => ok(detailOf(alertOf()));
    modelHandler = () => ok(MODEL_REPORT);
    statusHandler = (_url, init) => ok(alertOf({ status: JSON.parse(String(init?.body)).status, statusChangedByName: "Mara", statusChangedAt: "2026-12-05T01:00:00Z" }));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://pos.test");
      calls.push({ url, init });
      if (url.pathname === "/api-pos/probe/scope") return ok(SCOPE);
      if (url.pathname === "/api-pos/probe/insights") return ok(INSIGHTS);
      if (url.pathname === "/api-pos/probe/anomaly-alerts") return alertsHandler(url, init);
      if (url.pathname === "/api-pos/probe/anomaly-model") return modelHandler(url, init);
      if (url.pathname.endsWith("/status")) return statusHandler(url, init);
      if (url.pathname.startsWith("/api-pos/probe/anomaly-alerts/")) return detailHandler(url, init);
      return fail(404, "Not found");
    }));
    vi.mocked(toast.error).mockClear();
    vi.mocked(toast.success).mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const openPage = () => render(
    <StaffProvider staff={{ name: "Mara", username: "mara", email: "mara@brenraphaels.test", role: "General Manager" }} modules={["Order Management"]}>
      <ViewProbe />
    </StaffProvider>,
  );
  const panel = () => screen.getByRole("region", { name: "Anomaly alerts" });

  it("replaces Unusual activity and shows risk, reason, time, status and branch for All branches", async () => {
    alertsHandler = () => ok(alertPage([alertOf(), alertOf({ alertId: "ALT-51669650655e", kind: "void-burst", kindLabel: "Void burst", risk: "Medium", aggregate: true, reason: "3 voided sales by the same person on Nov 27, totalling ₱540.00" })]));
    openPage();

    expect(within(panel()).getByRole("status", { name: "Loading anomaly alerts" })).toBeTruthy();
    const card = await within(panel()).findByRole("article", { name: "Sale alert ALT-1d11e1f68c4b" });
    expect(within(card).getByText("High risk")).toBeTruthy();
    expect(within(card).getByText("New")).toBeTruthy();
    expect(card.textContent).toContain("Rung up at 2 AM");
    expect(card.textContent).toContain("Dec 2, 2026, 2:40 am · Antipolo Store Branch · ORD-20261201-5614");
    const burst = within(panel()).getByRole("article", { name: "Void burst alert ALT-51669650655e" });
    expect(within(burst).getByText("Several records")).toBeTruthy();
    expect(burst.textContent).toContain("latest ORD-20261201-5614");
    expect(screen.queryByText(/Unusual activity/)).toBeNull();
    expect(alertCalls()[0].url.searchParams.get("status")).toBe("New");
    expect(alertCalls()[0].url.searchParams.has("locationId")).toBe(false);
  });

  it("says when there are no alerts, and something else when they couldn't load", async () => {
    alertsHandler = () => ok(alertPage([]));
    openPage();
    expect(await within(panel()).findByText(/^No new anomaly alerts/)).toBeTruthy();
    cleanup();

    alertsHandler = () => fail(503, "Database unavailable");
    openPage();
    const error = await within(panel()).findByRole("alert");
    expect(error.textContent).toContain("Couldn't load anomaly alerts.");
    expect(within(panel()).queryByText(/No new anomaly alerts/)).toBeNull();

    alertsHandler = () => ok(alertPage([alertOf()]));
    fireEvent.click(within(error).getByRole("button", { name: "Try again" }));
    expect(await within(panel()).findByRole("article", { name: "Sale alert ALT-1d11e1f68c4b" })).toBeTruthy();
  });

  it("marks an alert reviewed with the header and the branch, then reloads the list", async () => {
    openPage();
    const card = await within(panel()).findByRole("article", { name: "Sale alert ALT-1d11e1f68c4b" });
    const before = alertCalls().length;
    alertsHandler = () => ok(alertPage([]));
    fireEvent.click(within(card).getByRole("button", { name: "Mark reviewed" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Alert marked reviewed."));
    const put = calls.find((c) => c.url.pathname.endsWith("/status"))!;
    expect(put.url.pathname).toBe("/api-pos/probe/anomaly-alerts/ALT-1d11e1f68c4b/status");
    expect(put.init?.method).toBe("PUT");
    expect((put.init?.headers as Record<string, string>)["x-pos-probe-alert"]).toBe("1");
    expect(JSON.parse(String(put.init?.body))).toEqual({ locationId: null, status: "Reviewed" });
    await waitFor(() => expect(alertCalls().length).toBe(before + 1));
    expect(await within(panel()).findByText(/^No new anomaly alerts/)).toBeTruthy();
  });

  it("shows a failed update and leaves the alert as it was", async () => {
    statusHandler = () => fail(404, "Alert not found.");
    openPage();
    const card = await within(panel()).findByRole("article", { name: "Sale alert ALT-1d11e1f68c4b" });
    fireEvent.click(within(card).getByRole("button", { name: "Dismiss alert" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't update the alert: Alert not found."));
    expect(within(card).getByText("New")).toBeTruthy();
    expect((within(card).getByRole("button", { name: "Dismiss alert" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("starts again at page 1 on another branch, and drops the answer for the old one", async () => {
    let releaseOld: (r: Response) => void = () => undefined;
    alertsHandler = (url) => {
      const page = Number(url.searchParams.get("page"));
      if (page === 2) return new Promise<Response>((resolve) => { releaseOld = resolve; });
      if (url.searchParams.get("locationId") === "2")
        return ok(alertPage([alertOf({ alertId: "ALT-cainta000001", branch: "Cainta Branch", locationId: 2, reason: "Cainta alert" })]));
      return ok(alertPage([alertOf()], { total: 7, totalPages: 2 }));
    };
    openPage();
    await within(panel()).findByRole("article", { name: "Sale alert ALT-1d11e1f68c4b" });
    fireEvent.click(within(panel()).getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(alertCalls().at(-1)!.url.searchParams.get("page")).toBe("2"));

    fireEvent.click(screen.getByRole("button", { name: "Branch" }));
    fireEvent.click(await screen.findByText("Cainta Branch"));
    expect(await within(panel()).findByText("Cainta alert")).toBeTruthy();
    const latest = alertCalls().at(-1)!.url.searchParams;
    expect(latest.get("page")).toBe("1");
    expect(latest.get("locationId")).toBe("2");

    // The page-2 answer for All branches arrives late and is ignored.
    await act(async () => { releaseOld(ok(alertPage([alertOf({ alertId: "ALT-stale0000001", reason: "Stale alert" })], { page: 2, total: 7, totalPages: 2 }))); });
    expect(within(panel()).queryByText("Stale alert")).toBeNull();
    expect(within(panel()).getByText("Cainta alert")).toBeTruthy();
  });

  it("explains an alert, linking the order only when api-pos gives a link", async () => {
    openPage();
    const card = await within(panel()).findByRole("article", { name: "Sale alert ALT-1d11e1f68c4b" });
    fireEvent.click(within(card).getByRole("button", { name: "See evidence" }));

    const drawer = await screen.findByRole("dialog");
    expect(await within(drawer).findByText("Why Probe flagged it")).toBeTruthy();
    expect(drawer.textContent).toContain("Unusual combination of amount, units, price per unit, discount and time");
    expect(drawer.textContent).toContain("Model score: -0.0292");
    expect(within(drawer).getByRole("link", { name: /Order ORD-20261201-5614/ }).getAttribute("href")).toBe("/order-management?orderId=5614");
    cleanup();

    detailHandler = () => ok(detailOf(alertOf(), { link: null }));
    openPage();
    fireEvent.click(within(await within(panel()).findByRole("article", { name: "Sale alert ALT-1d11e1f68c4b" })).getByRole("button", { name: "See evidence" }));
    const second = await screen.findByRole("dialog");
    await within(second).findByText("Why Probe flagged it");
    expect(within(second).queryByRole("link")).toBeNull();
  });

  it("opens the alert a Copilot link names, and forgets the link when it closes (issue #55)", async () => {
    nav.params = new URLSearchParams("alert=ALT-1d11e1f68c4b");
    nav.replace.mockClear();
    try {
      openPage();
      const drawer = await screen.findByRole("dialog");
      expect(await within(drawer).findByText("Why Probe flagged it")).toBeTruthy();
      expect(calls.some((c) => c.url.pathname === "/api-pos/probe/anomaly-alerts/ALT-1d11e1f68c4b")).toBe(true);
      fireEvent.keyDown(drawer, { key: "Escape" });
      await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/probe", { scroll: false }));
    } finally {
      nav.params = new URLSearchParams();
    }
  });

  it("opens a linked alert with one detail read, and reads it again after close and reopen (api-pos#78)", async () => {
    nav.params = new URLSearchParams("alert=ALT-1d11e1f68c4b");
    const detailCalls = () => calls.filter((c) => c.url.pathname === "/api-pos/probe/anomaly-alerts/ALT-1d11e1f68c4b");
    try {
      openPage();
      const drawer = await screen.findByRole("dialog");
      await within(drawer).findByText("Why Probe flagged it");
      // Let any second read the open-alert effect might start come and go.
      await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
      expect(detailCalls()).toHaveLength(1);

      fireEvent.keyDown(drawer, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      fireEvent.click(within(await within(panel()).findByRole("article", { name: "Sale alert ALT-1d11e1f68c4b" })).getByRole("button", { name: "See evidence" }));
      await within(await screen.findByRole("dialog")).findByText("Why Probe flagged it");
      expect(detailCalls()).toHaveLength(2);
    } finally {
      nav.params = new URLSearchParams();
    }
  });

  it("shows the last page api-pos answers in place of one past the end, without asking again (api-pos#78)", async () => {
    alertsHandler = (url) => {
      const page = Number(url.searchParams.get("page"));
      // The second page's only alert was just reviewed: api-pos answers page 1 when asked for page 2 again.
      if (page === 2 && alertCalls().filter((c) => c.url.searchParams.get("page") === "2").length > 1)
        return ok(alertPage([alertOf({ reason: "Back on page one" })], { page: 1, total: 1, totalPages: 1 }));
      if (page === 2) return ok(alertPage([alertOf({ alertId: "ALT-page20000001", reason: "Page two alert" })], { page: 2, total: 11, totalPages: 2 }));
      return ok(alertPage([alertOf()], { total: 11, totalPages: 2 }));
    };
    openPage();
    await within(panel()).findByRole("article", { name: "Sale alert ALT-1d11e1f68c4b" });
    fireEvent.click(within(panel()).getByRole("button", { name: "Next page" }));
    const card = await within(panel()).findByRole("article", { name: "Sale alert ALT-page20000001" });
    fireEvent.click(within(card).getByRole("button", { name: "Mark reviewed" }));

    expect(await within(panel()).findByText("Back on page one")).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(alertCalls().map((c) => c.url.searchParams.get("page"))).toEqual(["1", "2", "2"]);
    expect(panel().textContent).toContain("Page 1 of 1");
  });

  it("keeps each panel to its own reads: the period leaves alerts alone, alert pages leave insights alone", async () => {
    alertsHandler = () => ok(alertPage([alertOf()], { total: 11, totalPages: 2 }));
    openPage();
    await within(panel()).findByRole("article", { name: "Sale alert ALT-1d11e1f68c4b" });
    const count = (path: string) => calls.filter((c) => c.url.pathname === path).length;
    const insights = count("/api-pos/probe/insights");

    fireEvent.click(within(panel()).getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(alertCalls()).toHaveLength(2));
    expect(count("/api-pos/probe/insights")).toBe(insights);

    fireEvent.click(screen.getByRole("button", { name: "Period" }));
    fireEvent.click(await screen.findByText("Last 7 days"));
    await waitFor(() => expect(count("/api-pos/probe/insights")).toBe(insights + 1));
    expect(calls.filter((c) => c.url.pathname === "/api-pos/probe/insights").at(-1)!.url.searchParams.get("days")).toBe("7");
    expect(alertCalls()).toHaveLength(2);
    expect(count("/api-pos/probe/anomaly-model")).toBe(1);
    // Reads only: nothing was posted, so no run was generated and no scan started.
    expect(calls.every((c) => !c.init?.method || c.init.method === "GET")).toBe(true);
  });

  it("never shows another branch's model report while this branch's loads", async () => {
    let releaseCainta: (r: Response) => void = () => undefined;
    modelHandler = (url) => url.searchParams.get("locationId") === "2"
      ? new Promise<Response>((resolve) => { releaseCainta = resolve; })
      : ok(MODEL_REPORT);
    openPage();
    const report = await screen.findByRole("region", { name: "Model accuracy report" });
    await within(report).findByText("Precision");

    fireEvent.click(screen.getByRole("button", { name: "Branch" }));
    fireEvent.click(await screen.findByText("Cainta Branch"));
    expect(await within(report).findByRole("status", { name: "Loading the model report" })).toBeTruthy();
    expect(within(report).queryByText("Precision")).toBeNull();
    await act(async () => { releaseCainta(ok(MODEL_REPORT)); });
    expect(await within(report).findByText("Precision")).toBeTruthy();
  });

  it("says so when a linked alert isn't in the branch's alerts", async () => {
    nav.params = new URLSearchParams("alert=ALT-000000000000");
    detailHandler = () => fail(404, "Alert not found.");
    try {
      openPage();
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith("That alert isn't in this branch's anomaly alerts."));
      expect(screen.queryByRole("dialog")).toBeNull();
    } finally {
      nav.params = new URLSearchParams();
    }
  });

  it("says when an alert's evidence couldn't load", async () => {
    detailHandler = () => fail(404, "Alert not found.");
    openPage();
    fireEvent.click(within(await within(panel()).findByRole("article", { name: "Sale alert ALT-1d11e1f68c4b" })).getByRole("button", { name: "See evidence" }));
    const drawer = await screen.findByRole("dialog");
    expect((await within(drawer).findByRole("alert")).textContent).toContain("Couldn't load this alert's evidence.");
  });

  it("shows the model accuracy report in place of How this works", async () => {
    openPage();
    const report = await screen.findByRole("region", { name: "Model accuracy report" });
    await within(report).findByText("Precision");
    expect(screen.queryByText("How this works")).toBeNull();
    expect(report.textContent).toContain("180 days to Dec 5, 2026");
    expect(report.textContent).toContain("Precision30.0%");
    expect(report.textContent).toContain("Recall2.1%");
    expect(report.textContent).toContain("F1 score0.040");
    const matrix = within(report).getByRole("table", { name: /Confusion matrix · training sales, 979 in all/ });
    const cells = within(matrix).getAllByRole("cell").map((c) => c.textContent);
    // Rows are the actual class, columns the model's call: TP, FN, then FP, TN.
    expect(cells).toEqual(["3True positives (TP)", "139False negatives (FN)", "7False positives (FP)", "830True negatives (TN)"]);
    expect(within(matrix).getAllByRole("rowheader").map((h) => h.textContent))
      .toEqual(["Far outside the usual rangeactual positive", "Within the usual rangeactual negative"]);
    // Kept off the page: the model's file name, the channel list, the review counts and the proxy-label note.
    expect(report.textContent).not.toContain("iforest_20261204_233645");
    expect(within(report).queryByText("Sales channels")).toBeNull();
    expect(report.textContent).not.toContain("Trained on 979 orders");
    expect(report.textContent).not.toContain("Its alerts here");
    expect(report.textContent).not.toContain("not a fraud rate");
  });

  it("notes when a newly deployed model is still checking past sales, without naming the model file", async () => {
    modelHandler = () => ok({ ...MODEL_REPORT, scan: { ...MODEL_REPORT.scan!, scannedWithArtifactId: "iforest_20261128_180000", historyReplayed: false } });
    openPage();
    const report = await screen.findByRole("region", { name: "Model accuracy report" });
    expect(await within(report).findByText(/^This model was just put to use\. Probe is still checking past sales/)).toBeTruthy();
    expect(report.textContent).not.toContain("iforest_");
    cleanup();

    modelHandler = () => ok(MODEL_REPORT);
    openPage();
    const done = await screen.findByRole("region", { name: "Model accuracy report" });
    await within(done).findByText("Precision");
    expect(done.textContent).not.toContain("This model was just put to use");
  });

  it("says when no model is deployed, and when the report couldn't load", async () => {
    modelHandler = () => ok({ ...MODEL_REPORT, deployed: false, problem: "No model artifact is deployed; rules and statistics still run.", metrics: null, channels: [] });
    openPage();
    const report = await screen.findByRole("region", { name: "Model accuracy report" });
    expect(await within(report).findByText(/^No model is in use yet: No model artifact is deployed/)).toBeTruthy();
    cleanup();

    modelHandler = () => fail(503, "Database unavailable");
    openPage();
    const failed = await screen.findByRole("region", { name: "Model accuracy report" });
    expect((await within(failed).findByRole("alert")).textContent).toContain("Couldn't load the model report.");
    modelHandler = () => ok(MODEL_REPORT);
    fireEvent.click(within(failed).getByRole("button", { name: "Try again" }));
    expect(await within(failed).findByText("Precision")).toBeTruthy();
  });

  it("asks for the report for the branch picked above", async () => {
    openPage();
    await screen.findByRole("region", { name: "Model accuracy report" });
    fireEvent.click(screen.getByRole("button", { name: "Branch" }));
    fireEvent.click(await screen.findByText("Cainta Branch"));
    await waitFor(() => expect(calls.some((c) => c.url.pathname === "/api-pos/probe/anomaly-model" && c.url.searchParams.get("locationId") === "2")).toBe(true));
  });
});
