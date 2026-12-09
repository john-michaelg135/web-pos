import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Answer, ProbeCopilot, RestockCards } from "@/components/module-pos/ProbeCopilot";
import {
  RESTOCK_PICK, STARTERS, askBody, copilotDescription, createEventReader, pageLabel, requestLinkFrom, restockFootnote, restockHref, restockLine, safeHref, tidyAnswer,
  type RestockItem, type RestockList,
} from "@/lib/probe-copilot";

const root = path.resolve(import.meta.dirname, "..");

const item = (over: Partial<RestockItem> = {}): RestockItem => ({
  locationId: 3, branch: "Main Branch", variationId: 41, name: "Ube Halaya Smooth (250g pouch)",
  available: 12, openRequested: 0, pace: 4.1, predicted: 46, source: "ai", reason: "Sales rose each week.",
  daysLeft: 2, suggested: 34, priority: "high",
  href: "/stock-management?tab=levels&locationId=3&variationId=41&request=34",
  ...over,
});

const list = (items: RestockItem[], over: Partial<RestockList> = {}): RestockList => ({
  items, more: 0, covered: 0, locationId: 3, scopeName: "Main Branch", horizonDays: 10, ...over,
});

const params = (query: string) => new URLSearchParams(query);

/** Issue #46: Copilot on the Probe page, with Predictive restocking. */
describe("Copilot stream", () => {
  it("reads NDJSON events split across chunks and skips lines that aren't JSON", () => {
    const reader = createEventReader();
    expect(reader.push('{"type":"restock","items":[],"more":0,"covered":0,"locationId":3,"scopeName":"Main","horizonDays":10}\n{"type":"te')).toEqual([
      expect.objectContaining({ type: "restock", locationId: 3 }),
    ]);
    expect(reader.push('xt","delta":"Hi"}\nnot json\n{"type":"done","left":39')).toEqual([{ type: "text", delta: "Hi" }]);
    expect(reader.end()).toEqual([]); // a half line at the end is never guessed at
    const second = createEventReader();
    second.push('{"type":"done","left":39,"model":"llama"}');
    expect(second.end()).toEqual([{ type: "done", left: 39, model: "llama" }]);
  });

  it("sends the conversation, the branch and the restock intent only for the restock pick", () => {
    const turns = [{ role: "user" as const, text: RESTOCK_PICK }, { role: "assistant" as const, text: "" }];
    expect(askBody(turns, 3, true)).toEqual({ messages: [{ role: "user", text: RESTOCK_PICK }], locationId: 3, intent: "restock" });
    expect(askBody(turns, null, false).intent).toBeUndefined();
  });

  it("sends back the latest cards shown, and keeps an answer that was only cards (api-pos issue #96)", () => {
    const turns = [
      { role: "user" as const, text: RESTOCK_PICK },
      { role: "assistant" as const, text: "", restock: list([item()]), restockRef: 7 },
      { role: "user" as const, text: "Show the list again" },
      { role: "assistant" as const, text: "Here it is.", restock: list([item()]), restockRef: 9 },
      { role: "user" as const, text: "How did you work out the suggested request?" },
    ];
    const body = askBody(turns, 3, false);
    expect(body.restockRef).toBe(9);
    expect(body.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
    expect(body.messages[1].text).toBe("");
  });

  it("sends no reference when no cards were shown in this chat", () => {
    expect(askBody([{ role: "user", text: "Best seller?" }], 3, false).restockRef).toBeUndefined();
    expect(askBody([{ role: "user", text: "a" }, { role: "assistant", text: "" }, { role: "user", text: "b" }], 3, false).messages).toHaveLength(2);
  });
});

describe("Copilot links", () => {
  const pages = ["/probe", "/stock-management", "/order-management"];

  it.each([
    ["/stock-management?tab=levels", "/stock-management?tab=levels"],
    ["/order-management", "/order-management"],
    ["/manager/reports", null],                 // not one of this person's pages
    ["https://evil.test/stock-management", null],
    ["//evil.test", null],
    ["javascript:alert(1)", null],
    ["/stock-management/../manager", null],
    ["/stock-management/%2e%2e/x", null],
  ])("%s → %s", (href, expected) => {
    expect(safeHref(href, pages)).toBe(expected);
  });

  it("never treats the root Dashboard as a page that allows every path", () => {
    expect(safeHref("/anything", ["/"])).toBeNull();
  });

  it("keeps the server's request link only when it is exactly the Stock Management form", () => {
    expect(restockHref(item())).toBe("/stock-management?tab=levels&locationId=3&variationId=41&request=34");
    expect(restockHref(item({ href: "/stock-management?tab=levels&locationId=9&variationId=41&request=34" }))).toBeNull();
    expect(restockHref(item({ href: null }))).toBeNull();
  });

  it("renders model links outside the person's pages as plain text and never loads images", () => {
    const html = renderToStaticMarkup(
      <Answer text={"[Stock](/stock-management) and [Elsewhere](https://evil.test) ![x](https://evil.test/x.png)"} permittedPages={["/stock-management"]} />,
    );
    expect(html).toContain('href="/stock-management"');
    expect(html).not.toContain("evil.test");
    expect(html).not.toContain("<img");
  });
});

describe("Predictive restocking cards", () => {
  it("is the first quick pick", () => {
    expect(STARTERS[0]).toBe("Predictive restocking");
  });

  it("shows the numbers, the AI forecast and the Open a Stock Request button for a Manager", () => {
    const html = renderToStaticMarkup(<RestockCards list={list([item()])} />);
    expect(html).toContain("Ube Halaya Smooth (250g pouch)");
    expect(html).toContain("Suggested</dt><dd");
    expect(html).toMatch(/Suggested<\/dt><dd[^>]*>34</);
    expect(html).toMatch(/Next 10 days<\/dt><dd[^>]*>46</);
    expect(html).toContain("AI forecast: Sales rose each week.");
    expect(html).toContain("Open a Stock Request");
    expect(html).toContain('href="/stock-management?tab=levels&amp;locationId=3&amp;variationId=41&amp;request=34"');
    expect(html).toContain("Nothing has been requested.");
  });

  it("has no button without a link (General Manager, Admin, CEO) and labels the average pace", () => {
    const html = renderToStaticMarkup(<RestockCards list={list([item({ href: null, source: "pace", reason: null })])} />);
    expect(html).not.toContain("Open a Stock Request");
    expect(html).toContain("Average pace");
  });

  it("counts the rest and the covered items, and says when nothing runs out", () => {
    const html = renderToStaticMarkup(<RestockCards list={list([item()], { more: 2, covered: 1 })} />);
    expect(html).toContain("+2 more items running low");
    expect(html).toContain("1 item is already covered by open requests.");
    expect(renderToStaticMarkup(<RestockCards list={list([])} />)).toContain("Nothing at Main Branch runs out in the next 10 days");
  });

  it("writes the stock lines", () => {
    expect(restockLine(item(), false)).toBe("Sells about 4.1 a day · ~2 days left");
    expect(restockLine(item({ available: 0 }), true)).toBe("Main Branch · Sells about 4.1 a day · Out of stock");
  });

  it("only says AI forecast when the AI forecast something", () => {
    expect(restockFootnote(list([item()]))).toBe("AI forecast from the last 28 days of sales, checked against the average pace. Nothing has been requested.");
    expect(restockFootnote(list([item({ source: "pace", reason: null })]))).toBe("Forecast from the average daily pace. Nothing has been requested.");
  });

  it("shows only the floating button until it is opened", () => {
    const html = renderToStaticMarkup(<ProbeCopilot locationId={3} scopeName="Main Branch" permittedPages={["/probe"]} />);
    expect(html).toContain('aria-label="Copilot"');
    expect(html).not.toContain("Ask about your branch");
  });
});

describe("Stock Management request link", () => {
  it("reads the item, the branch and the quantity", () => {
    expect(requestLinkFrom(params("tab=levels&locationId=3&variationId=41&request=34"))).toEqual({ locationId: 3, variationId: 41, quantity: 34 });
  });

  it.each([
    "tab=requests&locationId=3&variationId=41&request=34",
    "tab=levels&locationId=3&variationId=41",
    "tab=levels&locationId=3&variationId=41&request=0",
    "tab=levels&locationId=3&variationId=41&request=10001",
    "tab=levels&locationId=3&variationId=41&request=2.5",
    "tab=levels&locationId=x&variationId=41&request=5",
  ])("ignores %s", (query) => {
    expect(requestLinkFrom(params(query))).toBeNull();
  });
});

describe("Legacy Open Probe", () => {
  it("is gone from every view, with its handoff", () => {
    const sales = readFileSync(path.join(root, "components/views/ViewSalesProcessing.tsx"), "utf8");
    expect(sales).not.toContain("/api/probe/open");
    expect(sales).not.toContain("Open Probe");
    expect(existsSync(path.join(root, "app/api/probe/open/route.ts"))).toBe(false);
    expect(existsSync(path.join(root, "lib/portal/probe-handoff.ts"))).toBe(false);
  });

  it("puts Copilot on the Probe page only", () => {
    const layout = readFileSync(path.join(root, "app/(root)/layout.tsx"), "utf8");
    expect(layout).not.toContain("ProbeCopilot");
    expect(readFileSync(path.join(root, "components/views/ViewProbe.tsx"), "utf8")).toContain("<ProbeCopilot");
  });
});

describe("Copilot drawer follow-ups", () => {
  it("names whose data it is, with the possessive right for all branches", () => {
    expect(copilotDescription("All branches")).toBe("Advice from all branches' sales and stock. It can't change anything or send a request.");
    expect(copilotDescription("Antipolo Store Branch")).toBe("Advice from Antipolo Store Branch's sales and stock. It can't change anything or send a request.");
    expect(copilotDescription("")).toBe("Advice from your branch's sales and stock. It can't change anything or send a request.");
  });

  it("dims the whole page, sidebar included", () => {
    const source = readFileSync(path.join(root, "components/module-pos/ProbeCopilot.tsx"), "utf8");
    const sidebar = readFileSync(path.join(root, "components/shared/Sidebar.tsx"), "utf8");
    const highestSidebar = Math.max(...[...sidebar.matchAll(/z-\[(\d+)\]/g)].map((m) => Number(m[1])).filter((z) => z < 1000));
    const overlay = Number(/Overlay className="[^"]*z-\[(\d+)\]/.exec(source)?.[1]);
    expect(overlay).toBeGreaterThan(highestSidebar);
  });
});

describe("Copilot answer layout", () => {
  it("turns narrow no-break spaces and bullet dots into plain Markdown", () => {
    expect(tidyAnswer("holds 41\u202Funits\n\u2022 first")).toBe("holds 41 units\n- first");
  });

  it("keeps tables as tables, numbers the steps and labels the sections", () => {
    const text = [
      "### Next actions",
      "1. Ask for **4 units**",
      "2. Check [stock](/stock-management)",
      "",
      "| Product | Location | On-hand | Requested |",
      "|---|---|---:|---:|",
      "| Ube Powder | Antipolo | 0 | 20 |",
    ].join("\n");
    const html = renderToStaticMarkup(<Answer text={text} permittedPages={["/stock-management"]} />);
    expect(html).toContain("<table");
    expect(html).toContain("<ol");
    expect(html).toContain("counter(step)");
    expect(html).toContain("Next actions</p>");
    expect(html).not.toContain("<h3");
  });
});

describe("Copilot links read as page names", () => {
  it("names pages and Stock Management tabs", () => {
    expect(pageLabel("/stock-management?tab=losses")).toBe("Stock Management – Stock Losses");
    expect(pageLabel("/stock-management")).toBe("Stock Management");
    expect(pageLabel("/manager/reports")).toBe("Sales Reports");
    expect(pageLabel("/settings")).toBeNull();
  });

  it("turns a path written in the text into a named link, and leaves real links alone", () => {
    expect(tidyAnswer("Review losses → /stock-management?tab=losses.")).toBe("Review losses → [Stock Management – Stock Losses](/stock-management?tab=losses).");
    expect(tidyAnswer("See `/probe`")).toBe("See [Probe](/probe)");
    expect(tidyAnswer("[Open it](/stock-management?tab=losses)")).toBe("[Open it](/stock-management?tab=losses)");
    expect(tidyAnswer("Go to /settings")).toBe("Go to /settings");
  });

  it("shows a link whose text is its own path by the page's name", () => {
    const html = renderToStaticMarkup(<Answer text="[/stock-management?tab=losses](/stock-management?tab=losses)" permittedPages={["/stock-management"]} />);
    expect(html).toContain(">Stock Management – Stock Losses</a>");
  });
});
