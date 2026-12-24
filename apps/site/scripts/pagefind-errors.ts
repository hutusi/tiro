#!/usr/bin/env bun
/**
 * Make Pagefind say when a file of its index did not load. Runs after
 * `pagefind --site dist`, on the scripts that wrote.
 *
 * Pagefind catches that failure itself, logs it, and answers from the files it
 * has. A query whose file was lost then finds nothing, and the search page
 * said there were no such articles. The page already offers a retry for a
 * search that throws, so all this does is let the search throw.
 *
 * The page cannot find out by itself: nothing in Pagefind's API reports it, and
 * the file is fetched in its worker, out of the page's sight. A newer Pagefind
 * does not help either: 1.6.0 asks for the file again on the next search, but
 * still answers this one without it.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** Both carry the search: the worker, and the page's own copy, which Pagefind
 * falls back to when the worker cannot start. */
const SCRIPTS = ["pagefind.js", "pagefind-worker.js"];

const SWALLOWED = `console.error(\`Failed to load the index chunk \${url}:
\${e?.toString()}\`);}`;
const REPORTED = SWALLOWED.replace(/}$/, "throw e;}");

/** `source` with that failure passed on to whoever searched. Throws when the
 * handler is not there to change, so that a Pagefind upgrade which moves it
 * fails the build instead of quietly bringing the empty answer back. */
export function reportLostIndex(source: string): string {
  const found = source.split(SWALLOWED).length - 1;
  if (found !== 1) {
    throw new Error(
      `expected Pagefind to handle a failed index file in one place, found ${found}. ` +
        "It has probably been upgraded: see whether a search now rejects by " +
        "itself when a file under /pagefind/index/ is missing, and update or " +
        "remove scripts/pagefind-errors.ts",
    );
  }
  return source.replace(SWALLOWED, () => REPORTED);
}

export function patchPagefind(bundleDir: string): void {
  for (const name of SCRIPTS) {
    const path = join(bundleDir, name);
    writeFileSync(path, reportLostIndex(readFileSync(path, "utf8")));
  }
}

if (import.meta.main) {
  patchPagefind(resolve(import.meta.dirname, "../dist/pagefind"));
}
