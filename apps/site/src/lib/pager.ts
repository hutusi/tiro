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

/** A paged list's address under `base` — a tag's `/tags/<slug>/`, a
 * category's — with page 1 at `base` itself and the rest at `page/N/`. */
export function termPageUrl(base: string, page: number): string {
  return page <= 1 ? base : `${base}page/${page}/`;
}

/** One page of a list paged under a `[...page]` rest parameter. */
export interface PagedPath<T> {
  /** The rest parameter: absent for page 1, `page/N` after it. */
  page: string | undefined;
  current: number;
  last: number;
  items: T[];
}

/**
 * Every page of a list routed as `<base>/[...page]`: page 1 at the base, the
 * rest at `page/N`. A list that fits one page — or is empty — still gets its
 * first page, so the base address always exists.
 */
export function pagedPaths<T>(
  items: readonly T[],
  size: number = PAGE_SIZE,
): PagedPath<T>[] {
  const last = pageCount(items.length, size);
  return Array.from({ length: last }, (_, i) => ({
    page: i === 0 ? undefined : `page/${i + 1}`,
    current: i + 1,
    last,
    items: slicePage(items, i + 1, size),
  }));
}
