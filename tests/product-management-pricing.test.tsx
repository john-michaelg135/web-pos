// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ViewProductManagement from "@/components/views/ViewProductManagement";
import { setUrlTab } from "@/lib/useUrlTab";

type Variation = { id: string; sku: string; price: number };

const server = vi.hoisted(() => ({
  reads: [] as string[],
  saves: [] as { variationId: number; price: number }[],
  priceChanges: 4 as number,
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: {}, isLoading: false, can: () => true, canRead: () => true }) }));
vi.mock("@/lib/useMyLocations", () => ({
  useMyLocations: () => ({ scope: "assigned", locations: [{ locationId: 8, locationName: "Antipolo Store" }], isLoading: false }),
}));
vi.mock("@/components/module-pos/SeniorPwdDiscountCard", () => ({ SeniorPwdDiscountCard: () => null }));
vi.mock("@/components/module-pos/VariationTable", () => ({
  VariationTable: ({ variations, onEdit }: { variations: Variation[]; onEdit: (v: Variation) => void }) => (
    <ul>
      {variations.map((v) => (
        <li key={v.id} data-testid={`row-${v.id}`}>
          {v.sku} ₱{v.price}
          <button type="button" onClick={() => onEdit(v)}>Edit {v.sku}</button>
        </li>
      ))}
    </ul>
  ),
}));
vi.mock("@/components/module-pos/VariationFormDialog", () => ({
  VariationFormDialog: ({ isOpen, initial, onSubmit }: { isOpen: boolean; initial: Variation | null; onSubmit: (v: Variation) => void }) =>
    isOpen && initial ? <button type="button" onClick={() => onSubmit({ ...initial, price: 199 })}>Save 199</button> : null,
}));

// A stand-in for api-pos: GET product-catalog/pricing (issue #81) and price-history, PUT a price.
vi.mock("@/components/module-pos/api", () => ({
  apiClient: {
    instance: {
      get: async (path: string) => {
        server.reads.push(path);
        if (path.endsWith("/pricing")) {
          return { data: {
            priceChanges: server.priceChanges,
            products: [{ productId: 1, productName: "Ube Halaya", productCategory: "Spreads", isActive: true, variations: [
              { variationId: 11, variationName: "UH-300|Jar|300g", isActive: true, currentPrice: 171 },
              { variationId: 12, variationName: "UH-500|Jar|500g", isActive: true, currentPrice: null },
            ] }],
          } };
        }
        if (path.endsWith("/price-history")) return { data: [] };
        throw new Error(`Unexpected read ${path}`);
      },
    },
    apiPos: {
      productCatalogVariationsPriceUpdate: async (variationId: number, body: { price: number }) => {
        server.saves.push({ variationId, price: body.price });
        return { data: { variationId, currentPrice: body.price } };
      },
    },
  },
}));

function stat(label: string) {
  return within(screen.getByText(label).parentElement as HTMLElement);
}

beforeEach(() => {
  server.reads = [];
  server.saves = [];
  window.history.replaceState(null, "", "/product-management");
});
afterEach(cleanup);

it("loads Pricing from one scoped read, without stock rows or the price history", async () => {
  render(<ViewProductManagement />);

  await screen.findByTestId("row-11");
  expect(stat("Active Items").getByText("2")).toBeTruthy();
  expect(stat("Priced").getByText("1")).toBeTruthy();
  expect(stat("Needs Price").getByText("1")).toBeTruthy();
  expect(stat("Price Changes").getByText("4")).toBeTruthy();
  expect(server.reads).toEqual(["/api-pos/product-catalog/pricing"]);
});

it("reads the history only when its tab opens, and once until a price changes", async () => {
  render(<ViewProductManagement />);
  await screen.findByTestId("row-11");

  act(() => setUrlTab("history"));
  await waitFor(() => expect(server.reads).toContain("/api-pos/product-catalog/price-history"));
  act(() => setUrlTab("pricing"));
  act(() => setUrlTab("history"));
  await screen.findByText("No price changes found.");

  expect(server.reads.filter((p) => p.endsWith("/price-history"))).toHaveLength(1);
});

it("a price save updates its row and the count without reading the catalog again", async () => {
  render(<ViewProductManagement />);
  await screen.findByTestId("row-11");

  fireEvent.click(screen.getByRole("button", { name: "Edit UH-300" }));
  fireEvent.click(screen.getByRole("button", { name: "Save 199" }));
  await waitFor(() => expect(screen.getByTestId("row-11").textContent).toContain("₱199"));
  expect(stat("Price Changes").getByText("5")).toBeTruthy();

  // The first real price of an unpriced item is not a change.
  fireEvent.click(screen.getByRole("button", { name: "Edit UH-500" }));
  fireEvent.click(screen.getByRole("button", { name: "Save 199" }));
  await waitFor(() => expect(screen.getByTestId("row-12").textContent).toContain("₱199"));
  expect(stat("Price Changes").getByText("5")).toBeTruthy();
  expect(stat("Needs Price").getByText("0")).toBeTruthy();

  expect(server.saves).toEqual([{ variationId: 11, price: 199 }, { variationId: 12, price: 199 }]);
  expect(server.reads).toEqual(["/api-pos/product-catalog/pricing"]);
});
