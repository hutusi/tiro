/**
 * Library pagination (ADR 0014). Page 1 is `/`, later pages `/page/N/`;
 * the routes in src/pages/index.astro and src/pages/page/[page].astro both
 * slice with these helpers, so the URL scheme is spelled once here.
 */
/**
 * Twelve to a page: about two screens of the design's rows (ADR 0057). Chosen
 * once for a card grid that 12 filled at every column count; the grid is
 * gone, but the number also gives the library the design's "1 / 55", and
 * changing it moves every page's address.
 */
export const PAGE_SIZE = 12;

export function pageCount(total: number, size: number = PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / size));
}

export function slicePage<T>(
  items: readonly T[],
  page: number,
  size: number = PAGE_SIZE,
): T[] {
  return items.slice((page - 1) * size, page * size);
}

export function pageUrl(page: number): string {
  return page <= 1 ? "/" : `/page/${page}/`;
}
