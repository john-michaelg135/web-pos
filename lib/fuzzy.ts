"use client";

import { useDeferredValue, useMemo } from "react";

/**
 * Fuzzy search for the lists already in the browser. Every word typed must match the row, where a word
 * matches when it appears in the row's text, or when it is within a typo or two of one of the row's words
 * ("cofee" finds "Coffee", "jra" finds "jar"). The rows are indexed once per list, not once per keystroke,
 * and typing never reads from the server.
 */

type Searchable = string | number | null | undefined | false;

export interface FuzzyEntry<T> {
  item: T;
  /** The row's text, lowercased, accents removed. */
  text: string;
  /** The same with spaces and punctuation removed, so "std jar" also finds "stdjar". */
  compact: string;
  words: string[];
}

export function normalizeSearch(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function toText(value: Searchable | Searchable[]): string {
  const parts = Array.isArray(value) ? value : [value];
  return parts.filter((part) => part !== false && part != null && part !== "").join(" ");
}

export function buildFuzzyIndex<T>(items: readonly T[], getText: (item: T) => Searchable | Searchable[]): FuzzyEntry<T>[] {
  return items.map((item) => {
    const text = normalizeSearch(toText(getText(item)));
    return {
      item,
      text,
      compact: text.replace(/[^a-z0-9]+/g, ""),
      words: Array.from(new Set(text.split(/[^a-z0-9]+/).filter(Boolean))),
    };
  });
}

/** Typos allowed for a word of this length: none for short words, where one typo matches too much. */
function allowedTypos(length: number): number {
  if (length < 4) return 0;
  if (length < 7) return 1;
  return 2;
}

/** Edit distance (with swapped neighbours as one edit), giving up once it exceeds `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prevPrev: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, prevPrev[j - 2] + 1);
      row.push(value);
      if (value < best) best = value;
    }
    if (best > max) return max + 1;
    prevPrev = prev;
    prev = row;
  }
  return prev[b.length];
}

function termMatches(term: string, entry: FuzzyEntry<unknown>): boolean {
  if (entry.text.includes(term)) return true;
  const bare = term.replace(/[^a-z0-9]+/g, "");
  if (!bare) return false;
  if (bare.length >= 3 && entry.compact.includes(bare)) return true;
  const max = allowedTypos(bare.length);
  if (!max) return false;
  return entry.words.some((word) =>
    // The whole word, or how it starts (the user may still be typing it).
    editDistance(bare, word, max) <= max ||
    (word.length > bare.length && editDistance(bare, word.slice(0, bare.length), max) <= max));
}

export function searchTerms(query: string): string[] {
  return normalizeSearch(query).trim().split(/\s+/).filter(Boolean);
}

export function fuzzyMatches(entry: FuzzyEntry<unknown>, terms: string[]): boolean {
  return terms.every((term) => termMatches(term, entry));
}

/** The items whose text matches every word of the query, in their original order. */
export function fuzzyFilter<T>(index: readonly FuzzyEntry<T>[], query: string): T[] {
  const terms = searchTerms(query);
  if (!terms.length) return index.map((entry) => entry.item);
  return index.filter((entry) => fuzzyMatches(entry, terms)).map((entry) => entry.item);
}

/** One-off check, for a single row outside a list. */
export function fuzzyMatch(text: Searchable | Searchable[], query: string): boolean {
  const terms = searchTerms(query);
  if (!terms.length) return true;
  const [entry] = buildFuzzyIndex([text], (value) => value);
  return fuzzyMatches(entry, terms);
}

// Answers already worked out, by index and query, so going back to an earlier query is instant.
const answersByIndex = new WeakMap<object, Map<string, unknown[]>>();

function searchIndex<T>(index: FuzzyEntry<T>[], query: string): T[] {
  let answers = answersByIndex.get(index);
  if (!answers) answersByIndex.set(index, (answers = new Map()));
  const key = searchTerms(query).join(" ");
  const kept = answers.get(key) as T[] | undefined;
  if (kept) return kept;
  const answer = fuzzyFilter(index, query);
  answers.set(key, answer);
  if (answers.size > 50) answers.delete(answers.keys().next().value!);
  return answer;
}

/**
 * The items matching `query`. The index is rebuilt only when `items` or `getText` change (wrap `getText`
 * in useCallback), the query is deferred so typing stays smooth on long lists, and answers for queries
 * already typed are kept, so backspacing is instant.
 */
export function useFuzzySearch<T>(items: readonly T[], query: string, getText: (item: T) => Searchable | Searchable[]): T[] {
  const index = useMemo(() => buildFuzzyIndex(items, getText), [items, getText]);
  const deferred = useDeferredValue(query);
  return useMemo(() => searchIndex(index, deferred), [index, deferred]);
}
