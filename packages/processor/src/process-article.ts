/** One article, from whatever its clip left to a finished one: its body, its
 * images, its summary and its translation, then the write that records it. */

import { rm } from "node:fs/promises";
import {
  type ArticleFrontmatter,
  splitBlocks,
  stringifyArticle,
} from "@tiro/shared";
import { modelFor, type TiroConfig } from "@tiro/shared/config";
import type { Deadline } from "./deadline.ts";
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
import { summarize } from "./llm/summarize.ts";
import { translateBlocks } from "./llm/translate.ts";
import { settleRefusal } from "./markers.ts";
import { isPlaceholderTitle } from "./pdf.ts";
import { pdfBody } from "./pdf-body.ts";
import { isSettled } from "./refusal.ts";
import {
  type PipelineDeps,
  type PipelineReport,
  PROCESSOR_VERSION,
  type Tagging,
} from "./run-context.ts";
import {
  keepBetterSummary,
  keepExistingTerms,
  keptSummary,
} from "./summary-policy.ts";

export async function processOne(
  article: DiscoveredArticle,
  config: TiroConfig,
  deps: PipelineDeps,
  report: PipelineReport,
  log: (message: string) => void,
  deadline: Deadline,
  /** A forced redo asks for the work to be done again, which for a checkpoint
   * means starting from nothing rather than resuming. */
  force: boolean,
  tagging: Tagging,
): Promise<void> {
  const now = deps.now ?? (() => new Date());
  // Rebound when a saved link's page is fetched below: its title, excerpt and
  // source URL are the page's, and everything after — the summary's prompt,
  // the final write — has to see them (ADR 0034).
  let frontmatter = article.parsed.frontmatter;
  log(`processing ${article.slug}`);

  const cacheAbs = `${article.dirAbs}/${TRANSLATION_CACHE_FILE}`;

  // A saved link's body, or a PDF's, is not in the vault yet, so it is built
  // before anything reads one — language detection included, which on a stub
  // would classify an empty string.
  //
  // A refusal that retrying could change throws, and the catch around
  // processOne leaves the article pending for a later run. One that retrying
  // will not change — a 404, a scan, a page built by scripts — is settled
  // here instead: the article is marked processed with the reason, so no run
  // asks again until someone does with --force (ADR 0034).
  let sourceBody: string;
  try {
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
        ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
        ...(deps.resolveHost !== undefined
          ? { resolveHost: deps.resolveHost }
          : {}),
        log,
      });
      frontmatter = withLinkPage(frontmatter, page);
      if (page.kind === "page") linkBody = page.payload.markdown;
    }
    if (frontmatter.tiro.source_media === "pdf") {
      const pdf = await pdfBody(
        { ...article, parsed: { ...article.parsed, frontmatter } },
        config,
        deps,
        log,
        deadline,
        force,
      );
      sourceBody = pdf.markdown;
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
    } else {
      sourceBody = linkBody ?? article.parsed.body;
    }
  } catch (error) {
    if (!isSettled(error)) throw error;
    await settleRefusal(article, String(error), now, report, log);
    return;
  }

  const lang =
    frontmatter.lang ??
    detectLang(sourceBody, config.translation.cjk_threshold);

  const imageResult = await processImages({
    body: sourceBody,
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
    ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
    ...(deps.resolveHost !== undefined
      ? { resolveHost: deps.resolveHost }
      : {}),
    log,
  });
  report.imagesDownloaded += imageResult.downloaded;
  report.imagesFailed += imageResult.failed;
  const body = imageResult.body;
  const blocks = splitBlocks(body);

  const { aliases, vocabulary } = tagging;
  const kept = keptSummary(frontmatter, force);
  if (kept !== null) {
    log(
      `${article.slug}: refresh: translation — keeping its summary, tags and titles`,
    );
  }
  const summary =
    kept ??
    (await summarize({
      chat: deps.chat,
      model: modelFor(config, "summary"),
      categories: config.categories,
      title: frontmatter.title,
      body,
      targetLang: config.translation.target,
      // The same condition the translation branch below runs on: an article
      // already in the target language has no title to translate and no second
      // language to summarize itself in.
      bilingual: lang !== config.translation.target,
      cjkThreshold: config.translation.cjk_threshold,
      tagAliases: aliases,
      vocabulary,
      currentTags: frontmatter.tags ?? [],
      log,
    }));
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
    report.summaryFailed.push(article.slug);
    // Deliberately says only *that* the summary needs a look, not why:
    // `summarize` has already logged the reason, and it is not always the
    // excerpt fallback — a summary cut on every attempt is kept and marked.
    log(`summary marked for review: ${article.slug}`);
  }

  let translationFailed = false;
  // Every path that does not write a fresh zh.md must remove any older one.
  // The body above has just been rewritten, so a leftover translation would be
  // rendered block-against-block with content it was never translated from —
  // and the site joins the two by filename alone, with no lang or
  // translation_failed check to save it (ADR 0003).
  const zhAbs = `${article.dirAbs}/zh.md`;
  // Hoisted so the cleanup below can tell a finished translation from a
  // misaligned one: only the first may keep its work.
  let translationCache: TranslationCache | null = null;
  let translationSucceeded = false;
  if (lang !== config.translation.target) {
    // Resume whatever an earlier run got through: the checkpoint is keyed by
    // a block's words with its addresses set aside, and filled back in from
    // the block as it stands (ADR 0054), so a reuse is only ever the same
    // words translated by the same model.
    const cache = await loadTranslationCache(
      cacheAbs,
      {
        target: config.translation.target,
        model: modelFor(config, "translation"),
      },
      log,
    );
    translationCache = cache;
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
      chat: deps.chat,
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
    if (zhBody !== null) {
      await Bun.write(zhAbs, zhBody);
      translationSucceeded = true;
      report.translated.push(article.slug);
    } else {
      // Deliberate: the article is still marked processed so a pathological
      // failure cannot re-run (and re-bill) on every future push; the marker
      // makes it greppable and `--force --slug` is the retry path.
      translationFailed = true;
      report.translationFailed.push(article.slug);
      await rm(zhAbs, { force: true });
      log(`translation failed for ${article.slug}; marked translation_failed`);
    }
  } else {
    // Already in the target language, so by contract this article has no
    // translation. A re-clip can move an article into this branch.
    await rm(zhAbs, { force: true });
  }

  // Rebuild the derived fields from this run only — a --force reprocess must
  // clear a stale summary_failed/translation_failed from a prior run.
  //
  // title_zh and summary_orig are stripped here rather than overwritten because
  // they are the two that can legitimately go missing, and a leftover is worse
  // than an absence: a re-clip may have moved the article into the branch below
  // that has no translation at all, or changed the title the old one translated,
  // or the summary may have fallen back to an excerpt this time. In each case
  // the previous title would sit under a title it no longer belongs to. Stripped
  // and re-added rather than reassigned so both land after `tags`, which is also
  // where `backfill-titles` puts title_zh — otherwise a later --force run
  // produces a pure-reordering diff across every article it touches.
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
  const updated = {
    ...previous,
    lang,
    summary: chosen.summary,
    category: chosen.category,
    tags: chosen.tags,
    ...(chosen.titleZh !== undefined ? { title_zh: chosen.titleZh } : {}),
    ...(chosen.summaryOrig !== undefined
      ? { summary_orig: chosen.summaryOrig }
      : {}),
    tiro: {
      ...previousTiro,
      processed_at: now().toISOString(),
      processor_version: PROCESSOR_VERSION,
      ...(chosen.failed ? { summary_failed: true } : {}),
      ...(translationFailed ? { translation_failed: true } : {}),
    },
  };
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
  if (translationSucceeded && translationCache !== null) {
    translationCache.retain(
      liveKeys(
        translationCache,
        blocks.map((block) => block.text),
      ),
    );
    await flushCheckpointQuietly(translationCache, log);
  } else {
    await discardCheckpointQuietly(cacheAbs, log);
  }
  report.imagesPruned += await reconcileQuietly(
    `${article.dirAbs}/assets`,
    body,
    log,
  );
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
