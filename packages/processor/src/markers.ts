/**
 * The writes that change only a document's processing markers: back to pending
 * when a forced run could not get to it, or settled when no run can (invariant
 * 3, ADR 0034). The write that marks one processed belongs to the stage that
 * did the work.
 */

import { stringifyArticle, stringifySite } from "@tiro/shared";
import type { DiscoveredArticle, DiscoveredSite } from "./discover.ts";
import {
  type PipelineOptions,
  type PipelineReport,
  PROCESSOR_VERSION,
} from "./run-context.ts";

/**
 * Return a budget-deferred article to the pending pool.
 *
 * Only `--force` runs need this. Forced discovery includes articles that are
 * already processed, so deferring one left its `tiro.processed_at` in place and
 * the next ordinary run skipped it — while the log promised it would resume.
 * Worse, a repeated `--force` without `--slug` re-selected the same cheapest
 * articles, so a whole-vault redo could never reach the expensive ones.
 *
 * Clearing the marker makes `--force` mean "these need reprocessing" and hands
 * the rest to the ordinary pending flow, which is what invariant 3 already
 * describes. Everything else stays: summary, tags, lang, and zh.md are intact,
 * so the article keeps rendering exactly as before until a later run redoes it.
 *
 * Writes `parsed.body`, not any body this run derived: reaching here means
 * index.md was never rewritten and this run's image downloads are being rolled
 * back, so the on-disk body must stay the one already committed.
 */
export async function markPending(
  article: DiscoveredArticle,
  options: PipelineOptions,
  log: (message: string) => void,
): Promise<void> {
  if (options.force !== true) return; // unforced articles have no marker
  const { frontmatter, body } = article.parsed;
  if (frontmatter.tiro.processed_at === undefined) return;
  const {
    processed_at: _processedAt,
    processor_version: _processorVersion,
    ...tiro
  } = frontmatter.tiro;
  await Bun.write(
    article.indexAbs,
    stringifyArticle({ ...frontmatter, tiro }, body),
  );
  log(`${article.slug}: forced reprocess deferred, returned to pending`);
}

/** `markPending` for a site: only a forced run has a marker to clear. */
export async function markSitePending(
  site: DiscoveredSite,
  options: PipelineOptions,
  log: (message: string) => void,
): Promise<void> {
  if (options.force !== true) return;
  const { frontmatter, body } = site.parsed;
  if (frontmatter.tiro.processed_at === undefined) return;
  const {
    processed_at: _processedAt,
    processor_version: _processorVersion,
    ...tiro
  } = frontmatter.tiro;
  await Bun.write(site.indexAbs, stringifySite({ ...frontmatter, tiro }, body));
  log(`${site.ref}: forced reprocess deferred, returned to pending`);
}

/**
 * Record a refusal retrying will not change, and stop asking.
 *
 * The article keeps everything it had — a stub keeps being an empty stub,
 * which the site does not show; a PDF whose source has gone keeps the body it
 * was already given — and gains `processed_at` and the reason, so it leaves
 * the pending set. What it does not keep is `summary_failed` or
 * `translation_failed` from an earlier run: those describe work this run did
 * not do.
 */
export async function settleRefusal(
  article: DiscoveredArticle,
  reason: string,
  now: () => Date,
  report: PipelineReport,
  log: (message: string) => void,
): Promise<void> {
  const { frontmatter, body } = article.parsed;
  const {
    summary_failed: _summaryFailed,
    translation_failed: _translationFailed,
    ...tiro
  } = frontmatter.tiro;
  await Bun.write(
    article.indexAbs,
    stringifyArticle(
      {
        ...frontmatter,
        tiro: {
          ...tiro,
          processed_at: now().toISOString(),
          processor_version: PROCESSOR_VERSION,
          fetch_failed: reason,
        },
      },
      body,
    ),
  );
  report.fetchFailed.push({ slug: article.slug, reason });
  log(`${article.slug}: settled without a body, not retried: ${reason}`);
}
