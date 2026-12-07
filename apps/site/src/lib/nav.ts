/**
 * A page's path as its links spell it, for telling which link is current.
 *
 * `Astro.url` is a `URL`, and a URL's pathname is always percent-encoded:
 * `/categories/科技/` arrives as `/categories/%E7%A7%91%E6%8A%80/`, while the
 * sidebar's links are written with the characters themselves — so a
 * non-ASCII category or tag was never marked current. `decodeURI` leaves an
 * encoded reserved character (`%2F`) encoded, and a malformed escape keeps the
 * path as it came.
 */
export function linkPath(pathname: string): string {
  try {
    return decodeURI(pathname);
  } catch {
    return pathname;
  }
}
