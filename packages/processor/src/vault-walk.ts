/** The documents a vault holds, for the commands that read all of them. */

import {
  type ParsedArticle,
  type ParsedSite,
  parseArticle,
  parseSite,
  SITES_DIR,
  siteRef,
} from "@tiro/shared";

export interface VaultEntry<Parsed> {
  slug: string;
  /** How the vault names it — an article's slug, or `sites/<slug>` — so a site
   * never reads as the article that shares its slug (ADR 0055). */
  ref: string;
  dirAbs: string;
  indexAbs: string;
  /** Parse it as it is on disk now. Throws on a file that does not parse, and
   * what that means is the caller's to say: a run reports it and goes on. */
  read(): Promise<Parsed>;
}

/**
 * Every article, in slug order, parsed only when asked.
 *
 * Exactly one level deep, because an article's path is its identity (ADR
 * 0007). A misplaced file is for `validate` to find, which is why it looks for
 * itself instead of using this. A vault without `articles/` throws: that is a
 * wrong path, not an empty vault.
 */
export function articleEntries(vaultDir: string): VaultEntry<ParsedArticle>[] {
  return entries(`${vaultDir}/articles`, (slug) => slug, parseArticle);
}

/** Every saved site, likewise — except that no `sites/` is no sites, since
 * most vaults start without one. One that is there and cannot be listed still
 * throws, or its sites would go unprocessed with nothing to say so. */
export function siteEntries(vaultDir: string): VaultEntry<ParsedSite>[] {
  try {
    return entries(`${vaultDir}/${SITES_DIR}`, siteRef, parseSite);
  } catch (error) {
    // The scan's own error, not `existsSync` beforehand: that answers false
    // for a symlink loop or a target it may not reach, too.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return [];
  }
}

function entries<Parsed>(
  dir: string,
  refOf: (slug: string) => string,
  parse: (text: string) => Parsed,
): VaultEntry<Parsed>[] {
  const relPaths = Array.from(
    new Bun.Glob("*/index.md").scanSync({ cwd: dir }),
  ).sort();
  return relPaths.map((relPath) => {
    const slug = relPath.slice(0, relPath.indexOf("/"));
    const indexAbs = `${dir}/${relPath}`;
    return {
      slug,
      ref: refOf(slug),
      dirAbs: `${dir}/${slug}`,
      indexAbs,
      read: async () => parse(await Bun.file(indexAbs).text()),
    };
  });
}
