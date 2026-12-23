/**
 * The clean-up after a document is written and recorded. Nothing here may
 * throw: by then the outcome is settled, and a failure to tidy up is a line in
 * the log.
 */

import { reconcileAssets } from "./images.ts";
import { discardTranslationCache, type TranslationCache } from "./llm/cache.ts";

/** Never fatal, for the same reason the discard is not: the article is already
 * written and recorded, and a checkpoint that cannot be saved only costs the
 * next re-clip its shortcut. */
export async function flushCheckpointQuietly(
  cache: TranslationCache,
  log: (message: string) => void,
): Promise<void> {
  try {
    await cache.flush();
  } catch (error) {
    log(`could not keep translation checkpoint: ${String(error)}`);
  }
}

/** Housekeeping, like reconciliation below, and never fatal for the same
 * reason: by the time it runs the article is written and recorded, so a throw
 * here would be caught by the caller and rewrite a success into a failure. That
 * is not merely a wrong report — the handler reconciles assets against the
 * pre-download body, which references none of the downloaded files, so every
 * image would be deleted while the committed index.md still points at them. */
export async function discardCheckpointQuietly(
  cacheAbs: string,
  log: (message: string) => void,
): Promise<void> {
  try {
    await discardTranslationCache(cacheAbs);
  } catch (error) {
    log(`could not remove checkpoint ${cacheAbs}: ${String(error)}`);
  }
}

/** Reconciliation is housekeeping and must never change an article's outcome,
 * the same rule the per-image fallback follows. A stale file left behind is a
 * wasted byte; a thrown error here would rewrite history the caller has
 * already committed to. */
export async function reconcileQuietly(
  assetsDirAbs: string,
  body: string,
  log: (message: string) => void,
  keep?: ReadonlySet<string>,
): Promise<number> {
  try {
    return await reconcileAssets(assetsDirAbs, body, log, keep);
  } catch (error) {
    log(`could not reconcile ${assetsDirAbs}: ${String(error)}`);
    return 0;
  }
}
