export function orderTablePageSize(row: Element, footer: HTMLElement) {
  const main = row.closest("main");
  const bottom = Math.min(window.innerHeight, main?.getBoundingClientRect().bottom ?? window.innerHeight);
  const rowTop = row.getBoundingClientRect().top + (main?.scrollTop ?? 0);
  const scroller = row.closest("table")?.parentElement;
  const scrollbar = scroller ? scroller.offsetHeight - scroller.clientHeight : 0;
  const available = bottom - rowTop - footer.offsetHeight - scrollbar - 16;
  return Math.max(1, Math.floor(available / Math.max(1, row.getBoundingClientRect().height)));
}

/** Where a row count came from: the loading placeholder's rows, or the real rows. */
export type PageSizeSource = "placeholder" | "rows";

/**
 * api-pos#101: the page size to use after a measurement, or null to keep the current one. The placeholder's rows
 * aren't the real rows' height, so it only sets the size before any is known. Otherwise every new tab, filter or
 * search (which shows the placeholder) switched the size back and forth, and each switch read the page again.
 */
export function nextPageSize(current: number | null, rows: number, source: PageSizeSource, max: number): number | null {
  if (source === "placeholder" && current !== null) return null;
  const size = Math.min(max, Math.max(1, Math.floor(rows) || 1));
  return size === current ? null : size;
}
