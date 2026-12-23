/** One article, from whatever its clip left to a finished one: its body, its
 * images, its summary and its translation, then the write that records it. */

import { rm } from "node:fs/promises";
import {
  type ArticleFrontmatter,
  type Block,
  splitBlocks,
  stringifyArticle,
} from "@tiro/shared";
import { modelFor } from "@tiro/shared/config";
import type { DiscoveredArticle } from "./discover.ts";
import {
  discardCheckpointQuietly,
  flushCheckpointQuietly,
  reconcileQuietly,
} from "./housekeeping.ts";
import { processImages } from "./images.ts";
import { detectLang } from "./language.ts";
import { fetchLinkPage, type LinkPage } from "./link.ts";
import {
  loadTranslationCache,
  TRANSLATION_CACHE_FILE,
  type TranslationCache,
} from "./llm/cache.ts";
import { adoptExactEntries, liveKeys } from "./llm/checkpoint-key.ts";
import type { SummaryResult } from "./llm/summarize.ts";
import { translateBlocks } from "./llm/translate.ts";
import { settleRefusal } from "./markers.ts";
import { isPlaceholderTitle } from "./pdf.ts";
import { pdfBody } from "./pdf-body.ts";
import { isSettled } from "./refusal.ts";
import { PROCESSOR_VERSION, type RunContext } from "./run-context.ts";
import { keptSummary, summarizeDocument } from "./summary-policy.ts";

export async function processArticle(
  article: DiscoveredArticle,
  run: RunContext,
): Promise<void> {
  const { config, now, deadline, force, report, log } = run;
  log(`processing ${article.slug}`);

  // A refusal that retrying could change throws, and the catch around
  // processArticle leaves the article pending for a later run. One that retrying
  // will not change — a 404, a scan, a page built by scripts — is settled
  // here instead: the article is marked processed with the reason, so no run
  // asks again until someone does with --force (ADR 0034).
  let source: ArticleSource;
  try {
    source = await articleSource(article, run);
  } catch (error) {
    if (!isSettled(error)) throw error;
    await settleRefusal(article, String(error), run);
    return;
  }
  const { frontmatter } = source;

  const lang =
    frontmatter.lang ??
    detectLang(source.body, config.translation.cjk_threshold);

  const imageResult = await processImages({
    body: source.body,
    articleUrl: frontmatter.url,
    assetsDirAbs: `${article.dirAbs}/assets`,
    maxBytes: config.images.max_bytes,
    timeoutMs: config.images.timeout_ms,
    maxCount: config.images.max_count,
    totalMaxBytes: config.images.total_max_bytes,
    // The stage has its own cap, but it must also fit inside what is left of
    // the run: unclamped, an image-heavy article could spend five minutes past
    // a budget the run had already exhausted.
    stageTimeoutMs: Math.min(
      config.images.stage_timeout_ms,
      Math.max(0, deadline.remainingMs()),
    ),
    ...run.network,
    log,
  });
  report.imagesDownloaded += imageResult.downloaded;
  report.imagesFailed += imageResult.failed;
  const body = imageResult.body;
  const blocks = splitBlocks(body);

  const kept = keptSummary(frontmatter, force);
  if (kept !== null) {
    log(
      `${article.slug}: refresh: translation — keeping its summary, tags and titles`,
    );
  }
  const chosen =
    kept ??
    (await summarizeDocument(
      { ref: article.slug, frontmatter, body, lang },
      run,
    ));

  const translation = await translateArticle(
    { article, frontmatter, lang, body, blocks, sourceBody: source.body },
    run,
  );

  const updated = processedFrontmatter(frontmatter, {
    lang,
    summary: chosen,
    translationFailed: translation.failed,
    processedAt: now(),
  });
  await Bun.write(article.indexAbs, stringifyArticle(updated, body));
  // The article is done the moment this lands. Recording it before cleaning up
  // matters: reconciliation used to run first, so a failure there reported the
  // article as "left pending" while it was already marked processed on disk —
  // finished silently, failed loudly, and skipped by every later run.
  report.processed.push(article.slug);

  // Only now, and never fatally: everything above can throw, and the workflow
  // commits whatever is on disk, so deleting against a body that was never
  // written would drop files the committed article still points at.
  //
  // The checkpoint is settled here for the same reason, and only now is it
  // safe to: touching it while zh.md and index.md are still unwritten would
  // open a window where a kill loses every translated block and leaves the
  // article pending anyway.
  //
  // A finished translation KEEPS its work, pruned to the blocks this article
  // still contains (ADR 0008). That is what makes a later re-clip cheap: every
  // block whose source text is unchanged is reused instead of re-sent, which
  // is the property the ADR always claimed and the code did not deliver — the
  // file was deleted by the very run that made the article "already processed",
  // so it was always gone before any re-clip could benefit.
  //
  // The other two branches still discard. A misaligned translation must not be
  // resumed or the misalignment repeats forever, and an article that needed no
  // translation has nothing worth keeping.
  if (translation.finished !== null) {
    translation.finished.retain(
      liveKeys(
        translation.finished,
        blocks.map((block) => block.text),
      ),
    );
    await flushCheckpointQuietly(translation.finished, log);
  } else {
    await discardCheckpointQuietly(checkpointOf(article), log);
  }
  report.imagesPruned += await reconcileQuietly(
    `${article.dirAbs}/assets`,
    body,
    log,
  );
}

interface ArticleSource {
  /** The article's, or with what a page or a PDF fetched just now said about
   * itself. Everything after reads this one: the summary's prompt and the
   * final write have to see the page's title, not the stub's (ADR 0034). */
  frontmatter: ArticleFrontmatter;
  /** The body as clipped, fetched or converted, before its images move. */
  body: string;
}

/**
 * The body to process, built first where the vault does not hold one yet.
 *
 * A saved link's body, or a PDF's, has to exist before anything reads one —
 * language detection included, which on a stub would classify an empty string.
 */
async function articleSource(
  article: DiscoveredArticle,
  run: RunContext,
): Promise<ArticleSource> {
  const { config, deadline, log } = run;
  let frontmatter = article.parsed.frontmatter;
  let linkBody: string | undefined;
  if (
    frontmatter.tiro.capture === "link" &&
    frontmatter.tiro.source_media === undefined &&
    article.parsed.body.trim() === ""
  ) {
    const page = await fetchLinkPage({
      url: frontmatter.tiro.source_url ?? frontmatter.url,
      maxBytes: config.fetch.max_bytes,
      timeoutMs: config.fetch.timeout_ms,
      minChars: config.fetch.min_chars,
      deadline,
      ...run.network,
      log,
    });
    frontmatter = withLinkPage(frontmatter, page);
    if (page.kind === "page") linkBody = page.payload.markdown;
  }
  if (frontmatter.tiro.source_media !== "pdf") {
    return { frontmatter, body: linkBody ?? article.parsed.body };
  }
  const pdf = await pdfBody(
    { ...article, parsed: { ...article.parsed, frontmatter } },
    run,
  );
  // The document names itself, and nothing before this could read it:
  // Chrome's viewer keeps the title out of the DOM, and a saved link is
  // filed under its host. Taken only over a name Tiro wrote as a
  // placeholder, never over one read from a page or set by hand — and here,
  // before the summary, so its translated title is of the real one.
  if (
    pdf.title !== undefined &&
    isPlaceholderTitle(frontmatter.title, frontmatter.url)
  ) {
    log(`${article.slug}: titled from the document: ${pdf.title}`);
    frontmatter = { ...frontmatter, title: pdf.title };
  }
  return { frontmatter, body: pdf.markdown };
}

/**
 * The stub's frontmatter with what the fetched page said about itself: its
 * title, excerpt and author, whether it holds math, and where it was actually
 * read. A link that turned out to be a PDF records that, and the PDF stage
 * builds its body.
 *
 * `source_url` is replaced, not merged. The stub's says where reading was
 * asked to start — `…/html/2404.19756v1` — and a fallback can end somewhere
 * else, such as that revision's abstract. Kept whenever the page reported
 * nothing new, the article claimed a source its body never came from.
 */
function withLinkPage(
  frontmatter: ArticleFrontmatter,
  page: LinkPage,
): ArticleFrontmatter {
  const { source_url: _asked, ...others } = frontmatter.tiro;
  const tiro = {
    // Assigned over the stub's key rather than re-added, so it keeps its place.
    ...(page.readFrom === frontmatter.url
      ? others
      : { ...frontmatter.tiro, source_url: page.readFrom }),
    ...(page.kind === "pdf" ? { source_media: "pdf" as const } : {}),
  };
  if (page.kind === "pdf") return { ...frontmatter, tiro };
  const { payload } = page;
  return {
    ...frontmatter,
    title: payload.title.trim() || frontmatter.title,
    ...(payload.excerpt.trim() !== "" ? { excerpt: payload.excerpt } : {}),
    ...(payload.author.trim() !== "" ? { author: payload.author } : {}),
    ...(payload.readabilityFailed ? { readability_failed: true } : {}),
    ...(payload.hasMath ? { has_math: true } : {}),
    tiro,
  };
}

interface Translation {
  /** The checkpoint of a translation that finished, whose work is kept for a
   * later re-clip. Null when there was none to make, or it came out
   * misaligned: only a finished one may keep its work. */
  finished: TranslationCache | null;
  failed: boolean;
}

const checkpointOf = (article: DiscoveredArticle) =>
  `${article.dirAbs}/${TRANSLATION_CACHE_FILE}`;

/** Write the article's zh.md, or make sure it has none. */
async function translateArticle(
  {
    article,
    frontmatter,
    lang,
    body,
    blocks,
    sourceBody,
  }: {
    article: DiscoveredArticle;
    frontmatter: ArticleFrontmatter;
    lang: string;
    body: string;
    blocks: Block[];
    /** The body before the image stage rewrote its addresses. */
    sourceBody: string;
  },
  run: RunContext,
): Promise<Translation> {
  const { config, deadline, report, log } = run;
  // Every path that does not write a fresh zh.md must remove any older one.
  // The body has just been rewritten, so a leftover translation would be
  // rendered block-against-block with content it was never translated from —
  // and the site joins the two by filename alone, with no lang or
  // translation_failed check to save it (ADR 0003).
  const zhAbs = `${article.dirAbs}/zh.md`;
  if (lang === config.translation.target) {
    // Already in the target language, so by contract this article has no
    // translation. A re-clip can move an article into this branch.
    await rm(zhAbs, { force: true });
    return { finished: null, failed: false };
  }

  // Resume whatever an earlier run got through: the checkpoint is keyed by
  // a block's words with its addresses set aside, and filled back in from
  // the block as it stands (ADR 0054), so a reuse is only ever the same
  // words translated by the same model.
  const cache = await loadTranslationCache(
    checkpointOf(article),
    {
      target: config.translation.target,
      model: modelFor(config, "translation"),
    },
    log,
  );
  // The image stage may have just moved a hotlink to `./assets/`, and an
  // entry from before ADR 0054 is keyed by the hotlinked text, which only
  // the body as it stood before that stage still has.
  if (body !== sourceBody) {
    adoptExactEntries(
      cache,
      splitBlocks(sourceBody).map((block) => block.text),
    );
  }
  const zhBody = await translateBlocks({
    chat: run.chat,
    model: modelFor(config, "translation"),
    targetLang: config.translation.target,
    blocks,
    batchChars: config.translation.batch_chars,
    maxBlockChars: config.translation.max_block_chars,
    cache,
    deadline,
    callBudgetMs: config.llm.timeout_ms,
    // Match how the site will render this article, or masking would hide
    // "5 to " out of "costs $5 to $10" and leave the price untranslated.
    singleDollarMath: frontmatter.has_math === true,
    log,
  });
  if (zhBody === null) {
    // Deliberate: the article is still marked processed so a pathological
    // failure cannot re-run (and re-bill) on every future push; the marker
    // makes it greppable and `--force --slug` is the retry path.
    report.translationFailed.push(article.slug);
    await rm(zhAbs, { force: true });
    log(`translation failed for ${article.slug}; marked translation_failed`);
    return { finished: null, failed: true };
  }
  await Bun.write(zhAbs, zhBody);
  report.translated.push(article.slug);
  return { finished: cache, failed: false };
}

/**
 * The frontmatter of a finished article, its derived fields rebuilt from this
 * run only: a --force reprocess must clear a stale summary_failed or
 * translation_failed from a prior run.
 */
function processedFrontmatter(
  frontmatter: ArticleFrontmatter,
  {
    lang,
    summary,
    translationFailed,
    processedAt,
  }: {
    lang: string;
    summary: SummaryResult;
    translationFailed: boolean;
    processedAt: Date;
  },
): ArticleFrontmatter {
  // title_zh and summary_orig are stripped here rather than overwritten because
  // they are the two that can legitimately go missing, and a leftover is worse
  // than an absence: a re-clip may have left the article with no translation at
  // all, or changed the title the old one translated, or the summary may have
  // fallen back to an excerpt this time. In each case the previous title would
  // sit under a title it no longer belongs to. Stripped and re-added rather than
  // reassigned so both land after `tags`, which is also where `backfill-titles`
  // puts title_zh — otherwise a later --force run produces a pure-reordering
  // diff across every article it touches.
  const {
    title_zh: _staleTitleZh,
    summary_orig: _staleSummaryOrig,
    ...previous
  } = frontmatter;
  const {
    summary_failed: _staleSummaryFailed,
    translation_failed: _staleTranslationFailed,
    // A body was built this time, so an earlier refusal no longer describes
    // the article (ADR 0034).
    fetch_failed: _staleFetchFailed,
    // Dropped here and nowhere else: this write is the moment the body stops
    // being extracted text and becomes the article (ADR 0027). Clearing it
    // earlier would lose the flag if a later stage threw; later, and a
    // deferred run would find it still set over a finished body.
    pdf_unstructured: _convertedNow,
    // Settled by this write, for the same reason: a run that stops before it
    // leaves the hint for the next one (ADR 0053).
    refresh: _refreshed,
    ...previousTiro
  } = frontmatter.tiro;
  return {
    ...previous,
    lang,
    summary: summary.summary,
    category: summary.category,
    tags: summary.tags,
    ...(summary.titleZh !== undefined ? { title_zh: summary.titleZh } : {}),
    ...(summary.summaryOrig !== undefined
      ? { summary_orig: summary.summaryOrig }
      : {}),
    tiro: {
      ...previousTiro,
      processed_at: processedAt.toISOString(),
      processor_version: PROCESSOR_VERSION,
      ...(summary.failed ? { summary_failed: true } : {}),
      ...(translationFailed ? { translation_failed: true } : {}),
    },
  };
}
