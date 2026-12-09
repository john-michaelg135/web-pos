// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/sales-processing" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

import {
  GIVE_UP_MS, NavigationPendingProvider, routerNavigationStarted, useNavClick, useNavigationPending,
} from "@/components/shared/NavigationPending";

const SALES = "/sales-processing";
const ORDERS = "/order-management";
const STOCK = "/stock-management";
const TABS = [SALES, ORDERS, STOCK];

/** A stand-in for the shell: tabs highlight like Sidebar/MobileNav, and <main> shows a skeleton like AppShell. */
function Shell() {
  const navClick = useNavClick();
  const { pendingHref } = useNavigationPending();
  const active = pendingHref ?? nav.pathname;
  return (
    <>
      {TABS.map((href) => (
        <a
          key={href}
          href={href}
          data-active={active === href}
          onClick={(event) => {
            navClick(href)(event);
            event.preventDefault(); // jsdom can't navigate; the router is simulated by `land`.
          }}
        >
          {href}
        </a>
      ))}
      <main>{pendingHref ? `skeleton ${pendingHref}` : `page ${nav.pathname}`}</main>
    </>
  );
}

let rerender: (ui: React.ReactElement) => void;
const ui = () => (
  <NavigationPendingProvider>
    <Shell />
  </NavigationPendingProvider>
);
/** Click a tab the way a person does: its onClick runs, then the router starts the navigation. */
const click = (href: string, init: MouseEventInit = {}) => {
  fireEvent.click(screen.getByText(href), init);
  if (!init.ctrlKey && !init.metaKey && !init.shiftKey && !init.altKey) act(() => routerNavigationStarted(href, "push"));
};
/** A navigation's response arrived: the route changes. */
const land = (href: string) => {
  nav.pathname = href;
  rerender(ui());
};
const main = () => screen.getByRole("main").textContent;
const highlighted = () => screen.getAllByRole("link").filter((a) => a.dataset.active === "true").map((a) => a.textContent);

/** What a person sees: the highlighted tab and the content agree, and both match what we expect. */
const expectShowing = (content: string, tab: string) => {
  expect(main()).toBe(content);
  expect(highlighted()).toEqual([tab]);
};

beforeEach(() => {
  vi.useFakeTimers();
  nav.pathname = SALES;
  ({ rerender } = render(ui()));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("pending navigation (issue #147)", () => {
  it("shows the clicked tab's skeleton at once, then its page when it lands", () => {
    click(ORDERS);
    expectShowing(`skeleton ${ORDERS}`, ORDERS);
    land(ORDERS);
    expectShowing(`page ${ORDERS}`, ORDERS);
  });

  it("Sales → Orders → Sales: clicking the page already shown drops the pending skeleton", () => {
    click(ORDERS);
    click(SALES);
    expectShowing(`page ${SALES}`, SALES);
    // The superseded Orders request settles; the router discards it and the URL stays on Sales.
    rerender(ui());
    expectShowing(`page ${SALES}`, SALES);
  });

  it("Sales → Orders → Sales clears even before the router reports the second navigation", () => {
    fireEvent.click(screen.getByText(ORDERS));
    fireEvent.click(screen.getByText(SALES));
    expectShowing(`page ${SALES}`, SALES);
  });

  it("A → B → C waits for C, even if B's response lands first", () => {
    click(ORDERS);
    click(STOCK);
    expectShowing(`skeleton ${STOCK}`, STOCK);
    land(ORDERS);
    expectShowing(`skeleton ${STOCK}`, STOCK);
    land(STOCK);
    expectShowing(`page ${STOCK}`, STOCK);
  });

  it("clicking the pending tab again keeps waiting for it, then shows it", () => {
    click(ORDERS);
    click(ORDERS);
    expectShowing(`skeleton ${ORDERS}`, ORDERS);
    land(ORDERS);
    expectShowing(`page ${ORDERS}`, ORDERS);
  });

  it("repeated clicks on one tab change nothing once it is shown", () => {
    click(ORDERS);
    land(ORDERS);
    click(ORDERS);
    click(ORDERS);
    expectShowing(`page ${ORDERS}`, ORDERS);
  });

  it("A → B → A → C: only C is pending, and a late B does not end it", () => {
    click(ORDERS);
    click(SALES);
    click(STOCK);
    expectShowing(`skeleton ${STOCK}`, STOCK);
    land(STOCK);
    expectShowing(`page ${STOCK}`, STOCK);
  });

  it("back or forward drops the pending tab", () => {
    click(ORDERS);
    act(() => routerNavigationStarted(SALES, "traverse"));
    expectShowing(`page ${SALES}`, SALES);
  });

  it("a back/forward that lands on the pending tab's URL still drops the skeleton for the real page", () => {
    click(ORDERS);
    act(() => routerNavigationStarted(ORDERS, "traverse"));
    land(ORDERS);
    expectShowing(`page ${ORDERS}`, ORDERS);
  });

  it("any other navigation (e.g. a page's router.push) supersedes the pending tab", () => {
    click(ORDERS);
    act(() => routerNavigationStarted("/manager/reports?tab=daily", "push"));
    expectShowing(`page ${SALES}`, SALES);
  });

  it("a navigation to the pending tab with a query keeps it pending", () => {
    click(ORDERS);
    act(() => routerNavigationStarted(`${ORDERS}?page=2`, "push"));
    expectShowing(`skeleton ${ORDERS}`, ORDERS);
  });

  it("an access-check redirect (e.g. to sign-in) ends the wait and shows where we landed", () => {
    click(ORDERS);
    land("/login");
    expect(main()).toBe("page /login");
    expect(highlighted()).toEqual([]);
  });

  it("modified clicks open a new tab and leave this one alone", () => {
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }]) {
      click(ORDERS, init);
      expectShowing(`page ${SALES}`, SALES);
    }
  });

  it("a navigation that never lands stops showing its skeleton after the give-up time", () => {
    click(ORDERS);
    act(() => { vi.advanceTimersByTime(GIVE_UP_MS - 1); });
    expectShowing(`skeleton ${ORDERS}`, ORDERS);
    act(() => { vi.advanceTimersByTime(1); });
    expectShowing(`page ${SALES}`, SALES);
  });

  it("a notification link marks its page pending like a tab", () => {
    function Bell() {
      const { start } = useNavigationPending();
      return <button onClick={() => { start(STOCK); routerNavigationStarted(`${STOCK}?alert=1`, "push"); }}>alert</button>;
    }
    cleanup();
    ({ rerender } = render(
      <NavigationPendingProvider>
        <Bell />
        <Shell />
      </NavigationPendingProvider>,
    ));
    fireEvent.click(screen.getByText("alert"));
    expectShowing(`skeleton ${STOCK}`, STOCK);
  });
});
