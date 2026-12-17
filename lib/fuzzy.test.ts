import { describe, expect, it } from "vitest";
import { buildFuzzyIndex, fuzzyFilter, fuzzyMatch } from "./fuzzy";

const rows = [
  { name: "Coffee Jelly", sku: "TOJ-STD-JAR-301ML", branch: "Antipolo Store Branch" },
  { name: "Ube Halaya", sku: "UBE-HAL-250", branch: "Marikina Bazaar" },
  { name: "Leche Flan", sku: "LEC-FLN-200", branch: "Antipolo Store Branch" },
];
const index = buildFuzzyIndex(rows, (r) => [r.name, r.sku, r.branch]);
const names = (query: string) => fuzzyFilter(index, query).map((r) => r.name);

describe("fuzzy search", () => {
  it("finds plain substrings and keeps the list order", () => {
    expect(names("antipolo")).toEqual(["Coffee Jelly", "Leche Flan"]);
    expect(names("")).toHaveLength(3);
  });
  it("tolerates typos and swapped letters", () => {
    expect(names("cofee")).toEqual(["Coffee Jelly"]);
    expect(names("halyaa")).toEqual(["Ube Halaya"]);
    expect(names("marikian")).toEqual(["Ube Halaya"]);
  });
  it("matches words still being typed, and every word must match", () => {
    expect(names("antiplo flan")).toEqual(["Leche Flan"]);
    expect(names("ube antipolo")).toEqual([]);
  });
  it("ignores spacing and punctuation in codes", () => {
    expect(names("tojstd")).toEqual(["Coffee Jelly"]);
    expect(names("ube hal 250")).toEqual(["Ube Halaya"]);
  });
  it("does not stretch short words into unrelated ones", () => {
    expect(names("jam")).toEqual([]);
    expect(fuzzyMatch("Leche Flan", "flan")).toBe(true);
  });
});
