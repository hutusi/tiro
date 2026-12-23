/**
 * Whether a built file goes inside the page rather than beside it: Vite's
 * `assetsInlineLimit`, which Astro also asks about each page's own script.
 *
 * A page's script always does. Astro's default is to inline one under 4 KB
 * and to link to a larger one, and a linked script is a second request that
 * can fail or come late after the page is already in use. The search page's
 * is just over that size, and without it the page is a box that does nothing
 * and cannot say why.
 *
 * Anything else is left to the default, which `undefined` asks for.
 */
export function shipsInPage(file: string): true | undefined {
  return /\.astro_astro_type_script_[^/]*\.js$/.test(file) ? true : undefined;
}
