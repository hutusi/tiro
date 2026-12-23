/**
 * When a document keeps the summary, tags and titles it already has, instead
 * of what this run produced for it.
 */

import { TAG_LIMIT } from "@tiro/shared";
import { type SummaryResult, summaryIsFinished } from "./llm/summarize.ts";
import type { Tagging } from "./run-context.ts";
import { respell } from "./tag-policy.ts";

/**
 * A failed summarization must not overwrite a better summary the article
 * already had.
 *
 * Neither fallback route can see what it is replacing — `summarize` is handed a
 * body, not a history — so both write their best effort over whatever was
 * there. Measured, not feared: the backfill of 2026-09-19 took one article from
 * a 9-character summary to a 5-character one, because "keep the longest cut
 * reply" means the longest of *this* run's attempts. The re-clip path is the
 * one that matters more, and it is the same bug: a complete summary replaced by
 * a fragment for no reason but the model stopping that time, on an article
 * whose body barely changed.
 *
 * Only ever consulted when this run failed, which is what keeps it from holding
 * a stale summary in front of a good fresh one — the reason the derived fields
 * are otherwise rebuilt from this run alone.
 *
 * Two clauses, each doing something different. A finished summary always beats
 * a cut one, which covers the case worth the most. Between two cut summaries
 * the longer wins, which is the measured regression — except that an excerpt
 * never wins on length, because `summarize` has already ruled that a cut
 * summary beats one: it is the model's reading of the article rather than the
 * article's own first paragraph. A trailing ellipsis is `excerptFallback`'s
 * signature and nothing else in the vault ends that way.
 *
 * The pair moves together (ADR 0016): `summary_orig` is the other half of the
 * same reply, so keeping one and dropping the other would publish two halves of
 * different answers. That does mean discarding a good fresh `summary_orig`
 * beside a cut `summary` — accepted, because the alternative breaks the one
 * thing that ADR promises about them.
 *
 * An excerpt — this run's reply unusable, so `fromExcerpt` — never replaces a
 * summary at all, whatever their lengths. The ellipsis cannot be relied on to
 * say so: only an excerpt cut at 300 characters carries one, and a short
 * paragraph, or a saved site's description (ADR 0055), ends like a sentence.
 * A site measured it: its two-sentence Chinese introduction lost, on a failed
 * forced rerun, to its longer English description.
 *
 * The translated title is kept with the summary it came with, for the same
 * reason as `summary_orig`: this run has none to offer in its place.
 *
 * `summary_failed` stays set either way. The article still needs a human look,
 * and the log line below is what tells this route from the other two.
 */
export function keepBetterSummary(
  produced: SummaryResult,
  frontmatter: { summary?: string; summary_orig?: string; title_zh?: string },
  log: (line: string) => void,
): SummaryResult {
  const existing = frontmatter.summary?.trim() ?? "";
  if (existing === "") return produced;
  if (
    produced.fromExcerpt !== true &&
    !isBetterSummary(existing, produced.summary.trim())
  ) {
    return produced;
  }
  log(
    `summary would have regressed; keeping the existing one (${existing.length} chars, was offered ${produced.summary.trim().length})`,
  );
  return {
    ...produced,
    summary: existing,
    summaryOrig: frontmatter.summary_orig,
    ...(produced.titleZh === undefined && frontmatter.title_zh !== undefined
      ? { titleZh: frontmatter.title_zh }
      : {}),
  };
}

/**
 * The summary, tags and titles an article already has, when a repair asked
 * only for its new blocks to be translated (`tiro.refresh`, ADR 0053) — or
 * `null`, and the run summarizes as always.
 *
 * A repair inserts a lead the clipper used to leave out: a dek and a picture
 * at the top of a body that is otherwise byte for byte the one summarized.
 * Re-rolling the summary, tags and translated title for that would spend a
 * call per article to replace a reading of the same text with another, and
 * churn what readers already see. Kept only when there is a whole one to
 * keep: a summary marked for review, or an article with no category, is
 * summarized again. `--force` asks for everything to be done again, the
 * hint included.
 */
export function keptSummary(
  frontmatter: {
    summary?: string;
    summary_orig?: string;
    title_zh?: string;
    category?: string;
    tags?: string[];
    tiro: { refresh?: string; summary_failed?: boolean };
  },
  force: boolean,
): SummaryResult | null {
  if (force || frontmatter.tiro.refresh !== "translation") return null;
  if (frontmatter.tiro.summary_failed === true) return null;
  const summary = frontmatter.summary?.trim() ?? "";
  if (summary === "" || frontmatter.category === undefined) return null;
  return {
    summary: frontmatter.summary ?? summary,
    category: frontmatter.category,
    tags: frontmatter.tags ?? [],
    ...(frontmatter.title_zh !== undefined
      ? { titleZh: frontmatter.title_zh }
      : {}),
    ...(frontmatter.summary_orig !== undefined
      ? { summaryOrig: frontmatter.summary_orig }
      : {}),
    failed: false,
  };
}

/**
 * Keep an article's category and tags when this run has nothing but
 * placeholders to put in their place.
 *
 * The excerpt fallback means no reply was usable, so it writes the taxonomy's
 * fallback category and no tags at all. On a first run that is all there is.
 * On a `--force` run over a processed article it overwrote a real answer with
 * those placeholders — `[]` for tags, which took the article off every tag
 * page — while `keepBetterSummary` was already keeping the summary beside
 * them. A cut reply is different: its category and tags are the model's
 * reading, and win as fresh output does.
 *
 * The category is kept only while it is still in the taxonomy, so a stale one
 * cannot outlive a change to `tiro.yml`.
 */
export function keepExistingTerms(
  produced: SummaryResult,
  frontmatter: { category?: string; tags?: string[] },
  categories: readonly string[],
  tagging: Tagging,
  log: (line: string) => void,
): SummaryResult {
  if (produced.fromExcerpt !== true) return produced;
  // Respelled, not held to the model's policy: these were already the
  // article's, and dropping one here would be a run deciding for a person.
  const tags = respell(
    frontmatter.tags ?? [],
    tagging.aliases,
    tagging.vocabulary,
  ).slice(0, TAG_LIMIT);
  const category =
    frontmatter.category !== undefined &&
    categories.includes(frontmatter.category)
      ? frontmatter.category
      : undefined;
  if (tags.length === 0 && category === undefined) return produced;
  log(
    "summary fell back to an excerpt; keeping the existing category and tags",
  );
  return {
    ...produced,
    ...(category !== undefined ? { category } : {}),
    ...(tags.length > 0 ? { tags } : {}),
  };
}

/** True when `candidate` is the one a reader is better served by. */
function isBetterSummary(candidate: string, incumbent: string): boolean {
  const candidateFinished = summaryIsFinished(candidate);
  if (candidateFinished !== summaryIsFinished(incumbent)) {
    return candidateFinished;
  }
  // Both cut. An excerpt is long by construction, so length alone would let it
  // win against the model's own reading; it never does.
  if (ENDS_IN_ELLIPSIS.test(candidate)) return false;
  return candidate.length > incumbent.length;
}

/** `excerptFallback`'s signature; nothing model-written in the vault ends so. */
const ENDS_IN_ELLIPSIS = /(?:\.{2,}|…+)["'」』”’）)】\]]?$/u;
