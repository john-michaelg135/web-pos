import { describe, expect, it } from "vitest";
import { nextPageSize } from "./orderTablePageSize";

describe("nextPageSize (api-pos#101)", () => {
  it("lets the placeholder set the size only before one is known", () => {
    expect(nextPageSize(null, 13, "placeholder", 100)).toBe(13);
    // The real rows measured 12; the placeholder showing again for a new tab must not switch back to 13.
    expect(nextPageSize(12, 13, "placeholder", 100)).toBeNull();
  });

  it("follows the real rows, and asks for nothing when the size stays", () => {
    expect(nextPageSize(13, 12, "rows", 100)).toBe(12);
    expect(nextPageSize(12, 12, "rows", 100)).toBeNull();
    expect(nextPageSize(12, 15, "rows", 100)).toBe(15);
  });

  it("stays within one row and the server's maximum", () => {
    expect(nextPageSize(null, 0, "rows", 100)).toBe(1);
    expect(nextPageSize(null, 250, "rows", 100)).toBe(100);
  });
});
