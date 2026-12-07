import { describe, expect, test } from "bun:test";
import {
  PAGE_SIZE,
  pageCount,
  pagedPaths,
  pageUrl,
  slicePage,
  termPageUrl,
} from "../src/lib/pager.ts";

describe("pageUrl", () => {
  test("page one is the root", () => {
    expect(pageUrl(1)).toBe("/");
    expect(pageUrl(0)).toBe("/");
  });

  test("later pages live under /page/", () => {
    expect(pageUrl(3)).toBe("/page/3/");
  });
});

describe("pageCount and slicePage", () => {
  test("an empty library still has one page", () => {
    expect(pageCount(0)).toBe(1);
  });

  test("rounds up", () => {
    expect(pageCount(PAGE_SIZE)).toBe(1);
    expect(pageCount(PAGE_SIZE + 1)).toBe(2);
    expect(pageCount(PAGE_SIZE * 3 + 1)).toBe(4);
  });

  test("slices newest-first input into stable pages", () => {
    const items = Array.from({ length: PAGE_SIZE * 2 + 3 }, (_, i) => i);
    expect(slicePage(items, 1)).toEqual(items.slice(0, PAGE_SIZE));
    expect(slicePage(items, 3)).toEqual(items.slice(PAGE_SIZE * 2));
    expect(slicePage(items, 3)).toHaveLength(3);
    expect(slicePage(items, 4)).toEqual([]);
  });

  /*
   * The page size is chosen to fill the card grid's rows, so it has to divide
   * by every column count that grid produces (see the comment on PAGE_SIZE).
   * This fails the moment someone rounds it to a friendlier-looking number.
   */
  test("divides by every column count the card grid can produce", () => {
    for (const columns of [1, 2, 3, 4]) {
      expect(PAGE_SIZE % columns).toBe(0);
    }
  });
});

describe("termPageUrl and pagedPaths", () => {
  test("page 1 is the base, later pages are under page/N/", () => {
    expect(termPageUrl("/tags/ai/", 1)).toBe("/tags/ai/");
    expect(termPageUrl("/tags/ai/", 3)).toBe("/tags/ai/page/3/");
  });

  test("one path per page, the first with no rest parameter", () => {
    const items = Array.from({ length: PAGE_SIZE * 2 + 1 }, (_, i) => i);
    const paths = pagedPaths(items);
    expect(
      paths.map((p) => [p.page, p.current, p.last, p.items.length]),
    ).toEqual([
      [undefined, 1, 3, PAGE_SIZE],
      ["page/2", 2, 3, PAGE_SIZE],
      ["page/3", 3, 3, 1],
    ]);
    // Every item once, in order: nothing repeated or dropped at a boundary.
    expect(paths.flatMap((p) => p.items)).toEqual(items);
  });

  test("an empty list still has its first page", () => {
    expect(pagedPaths([])).toEqual([
      { page: undefined, current: 1, last: 1, items: [] },
    ]);
  });
});
