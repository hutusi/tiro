/** One saved site, from its screenshot and text to an introduction. */

import { previewFile, stringifySite } from "@tiro/shared";
import { modelFor, type TiroConfig } from "@tiro/shared/config";
import type { DiscoveredSite } from "./discover.ts";
import { reconcileQuietly } from "./housekeeping.ts";
import { detectLang } from "./language.ts";
import { summarize } from "./llm/summarize.ts";
import {
  type PipelineDeps,
  type PipelineReport,
  PROCESSOR_VERSION,
  type Tagging,
} from "./run-context.ts";
import { keepBetterSummary, keepExistingTerms } from "./summary-policy.ts";

/**
 * Introduce a saved site: one call to the model, then the write (ADR 0055).
 *
 * Nothing else of an article's pipeline runs. A site's body is the page's
 * text, kept as context — there is nothing to translate, no picture to
 * download, no page to fetch — so the only things this adds are the
 * introduction, the category and tags, the language, and a translated title
 * for a site in another language.
 *
 * The language is read from the title, the description and the text, never
 * from the note: the note is in the owner's language, which says nothing about
 * the site's, and counting it would leave an English site with no Chinese
 * title. An empty body alone would read as English, which is why the
 * description goes in at all.
 *
 * Its ending keeps the article's order — write, record, then clean up — for
 * the article's reason: a cleanup that ran before the write could delete the
 * screenshot the committed file still names. The cleanup counts `preview` as
 * a reference, so a re-save's old screenshot goes and the current one stays.
 */
export async function processSite(
  site: DiscoveredSite,
  config: TiroConfig,
  deps: PipelineDeps,
  report: PipelineReport,
  log: (message: string) => void,
  tagging: Tagging,
): Promise<void> {
  const now = deps.now ?? (() => new Date());
  const { frontmatter, body } = site.parsed;
  log(`processing ${site.ref}`);

  const lang =
    frontmatter.lang ??
    detectLang(
      [frontmatter.title, frontmatter.description ?? "", body].join("\n\n"),
      config.translation.cjk_threshold,
    );
  const summary = await summarize({
    chat: deps.chat,
    model: modelFor(config, "summary"),
    categories: config.categories,
    title: frontmatter.title,
    body,
    targetLang: config.translation.target,
    bilingual: lang !== config.translation.target,
    cjkThreshold: config.translation.cjk_threshold,
    tagAliases: tagging.aliases,
    vocabulary: tagging.vocabulary,
    currentTags: frontmatter.tags ?? [],
    maxBodyChars: SITE_TEXT_CHARS,
    site: {
      url: frontmatter.url,
      ...(frontmatter.description !== undefined
        ? { description: frontmatter.description }
        : {}),
      ...(frontmatter.note !== undefined ? { note: frontmatter.note } : {}),
    },
    log,
  });
  const chosen = summary.failed
    ? keepExistingTerms(
        keepBetterSummary(summary, frontmatter, log),
        frontmatter,
        config.categories,
        tagging,
        log,
      )
    : summary;
  if (chosen.failed) {
    report.summaryFailed.push(site.ref);
    log(`summary marked for review: ${site.ref}`);
  }
  // Stripped and re-added, as the article's write does: a translated title
  // this reply did not offer would sit under a title it may not belong to.
  const { title_zh: _staleTitleZh, ...previous } = frontmatter;
  const { summary_failed: _staleSummaryFailed, ...previousTiro } =
    frontmatter.tiro;
  await Bun.write(
    site.indexAbs,
    stringifySite(
      {
        ...previous,
        lang,
        summary: chosen.summary,
        category: chosen.category,
        tags: chosen.tags,
        ...(chosen.titleZh !== undefined ? { title_zh: chosen.titleZh } : {}),
        tiro: {
          ...previousTiro,
          processed_at: now().toISOString(),
          processor_version: PROCESSOR_VERSION,
          ...(chosen.failed ? { summary_failed: true } : {}),
        },
      },
      body,
    ),
  );
  report.processed.push(site.ref);

  const preview = previewFile(frontmatter.preview);
  report.imagesPruned += await reconcileQuietly(
    `${site.dirAbs}/assets`,
    body,
    log,
    new Set(preview === null ? [] : [preview]),
  );
}

/** How much of a site's text the model is shown. A site is introduced in two
 * or three sentences, from its description first; past this the text is a
 * page's chrome, not more about what it is. */
const SITE_TEXT_CHARS = 8_000;
