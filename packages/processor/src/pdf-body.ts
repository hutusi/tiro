/** A PDF article's body, and the checkpoint that makes building one
 * resumable. The conversion itself is `pdf.ts`. */

import { needsProcessing } from "@tiro/shared";
import { modelFor } from "@tiro/shared/config";
import type { DiscoveredArticle } from "./discover.ts";
import {
  discardTranslationCache,
  loadTranslationCache,
  PDF_CACHE_FILE,
  type TranslationCache,
} from "./llm/cache.ts";
import {
  convertPdf,
  type PdfConversion,
  pdfSource,
  restructurePdfText,
} from "./pdf.ts";
import { RedoRefusal } from "./refusal.ts";
import type { RunContext } from "./run-context.ts";

/**
 * The body for a PDF article, however its bytes are reachable.
 *
 * Two ways in, one article. A clipped web PDF names a URL the processor can
 * fetch; a document imported off disk cannot be fetched from CI at all, and
 * arrives with its text already extracted (ADR 0027). Both then run the same
 * structure pass, and nothing downstream can tell which happened.
 *
 * The branch is taken from the URL scheme rather than a field of its own.
 * This codebase refuses inference as a rule — `source_media` exists because a
 * `.pdf` URL proves nothing — and the exception is argued in ADR 0027: a
 * scheme does not hint at fetchability, it decides it, since `fetchPdf` speaks
 * http(s) and nothing else. A second field would restate that and could
 * contradict it.
 */
export async function pdfBody(
  article: DiscoveredArticle,
  run: RunContext,
): Promise<Pick<PdfConversion, "markdown" | "title">> {
  const { config, deadline, log } = run;
  const { frontmatter } = article.parsed;
  const source = pdfSource(frontmatter);

  // Answered before anything is loaded, because the answer decides whether
  // anything needs loading. Taking the checkpoint first meant a forced run
  // over an already-converted import discarded a checkpoint it was not going
  // to use — and could fail the article outright when the file would not go,
  // for a conversion that was never going to happen.
  if (source.kind === "converted") {
    log(
      `${article.slug}: imported document kept as it is — re-import the file to rebuild it`,
    );
    return { markdown: article.parsed.body };
  }

  const shared = {
    // Both clocks, handed over whole rather than pre-combined: the stage
    // bounds this document, the run's budget bounds the job, and the stage has
    // to be able to tell which one stopped it — one leaves the article pending
    // as a failure, the other defers it with the run's work committed
    // (invariant 8).
    stageTimeoutMs: config.pdf.stage_timeout_ms,
    deadline,
    chat: run.chat,
    model: modelFor(config, "summary"),
    requestMs: config.llm.timeout_ms,
    // Its own checkpoint beside the translation one, so a long PDF resumes
    // where the last run stopped instead of starting again at page one (ADR
    // 0026, and ADR 0008's reasoning applied a second time). Gated on the same
    // model the summary runs on, so changing that model reconverts rather than
    // blending vintages — and stamped only where the source says to, which is
    // the import: see `PdfSource`.
    cache: await loadPdfCheckpoint(
      article,
      source.kind === "extracted" ? source.stamp : undefined,
      run,
    ),
    log,
  };

  if (source.kind === "extracted") {
    // The body holds the text, pages and all. Nothing to download and nothing
    // to gate: the import applied the page cap and both scan gates while it
    // still had a person to tell.
    const { markdown } = await restructurePdfText(article.parsed.body, shared);
    return { markdown };
  }

  const { markdown, title } = await convertPdf({
    ...shared,
    url: source.url,
    maxBytes: config.pdf.max_bytes,
    timeoutMs: config.pdf.timeout_ms,
    maxPages: config.pdf.max_pages,
    minCharsPerPage: config.pdf.min_chars_per_page,
    minPageCoverage: config.pdf.min_page_coverage,
    ...run.network,
  });
  return { markdown, ...(title !== undefined ? { title } : {}) };
}

/**
 * The PDF conversion checkpoint, invalidated first on a forced redo.
 *
 * `--force` is how the runbook says to retry a conversion that came out badly,
 * and resuming would make it a no-op: every batch is checkpointed, fallbacks
 * included, so a forced run would replay the very results being complained
 * about. Clearing it first is what makes the flag mean what it says, and it is
 * what makes checkpointing a fallback safe in the first place.
 *
 * Deleting is the usual way and not the only one. When the file cannot be
 * removed it is emptied in place instead, through the same atomic write every
 * flush uses. Carrying on without a cache was worse than either: the stale file
 * stayed where it was, so this run's batches had nowhere to checkpoint *and* a
 * later ordinary run would reload exactly the results `--force` was invoked to
 * be rid of.
 *
 * If neither works, the article is refused rather than converted. There is no
 * honest third option — converting would either replay the stale results or
 * silently drop this run's, and both end with the article marked processed over
 * content nobody asked for. Refusing leaves it as it was, body and marker both:
 * pending, the next ordinary run would find the stale file and replay it.
 */
async function loadPdfCheckpoint(
  article: DiscoveredArticle,
  stamp: string | undefined,
  { config, force, log }: RunContext,
): Promise<TranslationCache> {
  const pathAbs = `${article.dirAbs}/${PDF_CACHE_FILE}`;
  const header = {
    target: "pdf",
    model: modelFor(config, "summary"),
    ...(stamp !== undefined ? { stamp } : {}),
  };
  if (!force) return loadTranslationCache(pathAbs, header, log);

  try {
    await discardTranslationCache(pathAbs);
    return await loadTranslationCache(pathAbs, header, log);
  } catch (error) {
    log(`could not remove the PDF checkpoint ${pathAbs}: ${String(error)}`);
  }

  const cache = await loadTranslationCache(pathAbs, header, log);
  cache.retain([]);
  await cache.flush();
  if (cache.writeError !== undefined) {
    const reason =
      `the PDF checkpoint ${pathAbs} could not be removed or emptied ` +
      `(${String(cache.writeError)}), so --force cannot reconvert this article`;
    // One already pending has no marker to keep, and the next run takes it up
    // whatever this one says of it.
    throw needsProcessing(article.parsed.frontmatter)
      ? new Error(reason)
      : new RedoRefusal(reason);
  }
  return cache;
}
