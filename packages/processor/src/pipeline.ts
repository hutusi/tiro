import { tagAliases } from "@tiro/shared";
import { parseTiroConfig, type TiroConfig } from "@tiro/shared/config";
import { createBreaker } from "./breaker.ts";
import { createDeadline, DeadlineExceededError } from "./deadline.ts";
import { discoverArticles, discoverSites } from "./discover.ts";
import { reconcileQuietly } from "./housekeeping.ts";
import { drainInbox } from "./inbox.ts";
import { detectLang } from "./language.ts";
import { isProviderFailure } from "./llm/client.ts";
import { markPending, markSitePending } from "./markers.ts";
import { processArticle } from "./process-article.ts";
import { processSite } from "./process-site.ts";
import type {
  PipelineDeps,
  PipelineOptions,
  PipelineReport,
  RunContext,
} from "./run-context.ts";
import { buildVocabulary } from "./tag-policy.ts";

/** Outages in a row before a run stops starting articles (ADR 0032). Three,
 * like `backfill-titles`: one is noise, two can be a coincidence, and each
 * costs an article its full retries against a provider that is not there. */
export const PROVIDER_FAILURE_LIMIT = 3;

export async function loadVaultConfig(vaultDir: string): Promise<TiroConfig> {
  return parseTiroConfig(await Bun.file(`${vaultDir}/config/tiro.yml`).text());
}

/** Process every pending article in the vault. Each stage is idempotent, so
 * a crashed or retried run just continues where the marker scan says. */
export async function runPipeline(
  options: PipelineOptions,
  config: TiroConfig,
  deps: PipelineDeps,
): Promise<PipelineReport> {
  const log = deps.log ?? ((message) => console.log(message));
  const report: PipelineReport = {
    processed: [],
    translated: [],
    summaryFailed: [],
    translationFailed: [],
    errored: [],
    skipped: [],
    halted: [],
    inbox: { saved: [], existing: [], rejected: [] },
    fetchFailed: [],
    invalid: [],
    imagesDownloaded: 0,
    imagesFailed: 0,
    imagesPruned: 0,
  };

  const deadline =
    deps.deadline ?? createDeadline(config.processing.run_budget_ms);
  // Outages only: an article that fails on its own content says nothing about
  // the next one, so it neither counts nor resets the streak (ADR 0032).
  const outages = createBreaker(PROVIDER_FAILURE_LIMIT);

  // Before discovery, so a link saved since the last run is a stub by the
  // time articles are chosen, and is processed in this run. Not under --slug:
  // a one-article run is about that article, not about what was saved.
  if (options.slug === undefined) {
    report.inbox = await drainInbox(options.vaultDir, {
      dryRun: options.dryRun === true,
      ...(deps.now !== undefined ? { now: deps.now } : {}),
      ...(options.clipperCommit !== undefined
        ? { clipperCommit: options.clipperCommit }
        : {}),
      log,
    });
  }

  const discoverOptions = {
    ...(options.slug !== undefined ? { slug: options.slug } : {}),
    force: options.force === true,
  };
  const { pending, invalid, tagLists } = await discoverArticles(
    options.vaultDir,
    discoverOptions,
  );
  const sites = await discoverSites(options.vaultDir, discoverOptions);
  report.invalid = [...invalid, ...sites.invalid];
  // Built once and held for the whole run, so every article in it is offered
  // the same list, and the order articles run in cannot change their tags.
  // Sites are tagged from the same vocabulary, and lend it their tags.
  const aliases = tagAliases(config.tags.aliases);
  const tagging = {
    aliases,
    vocabulary: buildVocabulary([...tagLists, ...sites.tagLists], aliases),
  };
  const run: RunContext = {
    config,
    chat: deps.chat,
    network: {
      ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.resolveHost !== undefined
        ? { resolveHost: deps.resolveHost }
        : {}),
    },
    now: deps.now ?? (() => new Date()),
    deadline,
    force: options.force === true,
    tagging,
    report,
    log,
  };
  for (const bad of report.invalid)
    log(`invalid article skipped: ${bad.path}: ${bad.error}`);
  log(
    `${pending.length} article(s) to process${sites.pending.length > 0 ? `, and ${sites.pending.length} site(s)` : ""}`,
  );

  // Sites first. Each is one call to the model and nothing else, which makes
  // it cheaper than any article — the same cheapest-first rule `discover`
  // sorts articles by, for the same reason: a budget that runs out should run
  // out on the expensive work, not starve the cheap.
  const work: WorkItem[] = [
    ...sites.pending.map(
      (site): WorkItem => ({
        ref: site.ref,
        dryRun: () => log(`[dry-run] would process ${site.ref}`),
        process: () => processSite(site, run),
        markPending: () => markSitePending(site, run),
        // Nothing to undo: a site downloads nothing, and the one file in its
        // `assets/` is the screenshot its committed `index.md` names.
        rollback: async () => 0,
      }),
    ),
    ...pending.map(
      (article): WorkItem => ({
        ref: article.slug,
        dryRun: () => {
          const lang =
            article.parsed.frontmatter.lang ??
            detectLang(article.parsed.body, config.translation.cjk_threshold);
          log(`[dry-run] would process ${article.slug} (lang=${lang})`);
        },
        process: () => processArticle(article, run),
        markPending: () => markPending(article, run),
        // Images are downloaded before the LLM stages, so a failure leaves
        // files nothing references — and the workflow commits them
        // regardless. Reaching a failure proves index.md was never rewritten
        // (the only step after it cannot throw), so the parsed body is exactly
        // what is on disk: still hotlinked, so this drops just this run's
        // downloads and keeps every asset the committed article points at.
        rollback: () =>
          reconcileQuietly(
            `${article.dirAbs}/assets`,
            article.parsed.body,
            log,
          ),
      }),
    ),
  ];

  for (let i = 0; i < work.length; i += 1) {
    const item = work[i];
    if (item === undefined) continue;
    if (options.dryRun === true) {
      item.dryRun();
      continue;
    }
    if (outages.tripped) {
      let haltedCount = 0;
      for (const candidate of work.slice(i)) {
        if (await deferItem(candidate, run, report.halted)) haltedCount += 1;
      }
      log(
        `the provider failed ${outages.count} articles in a row; stopping, with ${haltedCount} article(s) left pending for the next run`,
      );
      break;
    }
    // Don't start what cannot finish: an article abandoned partway costs its
    // image downloads and summary call and gets rolled back anyway. One LLM
    // round trip is the floor for making any progress at all.
    if (deadline.expired(config.llm.timeout_ms)) {
      // Count what was actually deferred, not what was attempted: an article
      // whose marker could not be cleared will not resume, and has already been
      // booked as a failure. Counting it here would put the overstatement back
      // in the summary after taking it out of the per-article line.
      let deferredCount = 0;
      for (const candidate of work.slice(i)) {
        if (await deferItem(candidate, run)) deferredCount += 1;
      }
      log(
        `run budget exhausted; ${deferredCount} article(s) left pending for the next run`,
      );
      break;
    }
    try {
      await item.process();
      outages.succeeded();
    } catch (error) {
      // Budget exhaustion is an orderly stop, not a fault: the article's
      // translation checkpoint is on disk, so the next run resumes it rather
      // than starting over. Everything else is a genuine failure.
      const outOfBudget = error instanceof DeadlineExceededError;
      if (outOfBudget) {
        // Only claim the reassuring outcome if the deferral actually held;
        // deferItem books it as a failure otherwise. Naming the error
        // matters too: DeadlineExceededError carries the fault observed as the
        // budget ran out, so a deferral actually caused by a 403 or a stuck
        // provider says so here instead of reading as routine.
        if (await deferItem(item, run)) {
          log(
            `run budget exhausted mid-article; ${item.ref} left pending with its checkpoint saved: ${String(error)}`,
          );
        }
      } else {
        // A hard failure (LLM outage, provider 403, disk error) must not kill
        // the run: other articles still process and the workflow's commit step
        // still runs for them. Invariant 7 also says the article is left
        // pending so a later run retries it — which used to be automatic,
        // because an article was only ever discovered when it had no marker.
        //
        // `--force` broke that assumption: a forced article entered with
        // `processed_at`, nothing above clears it, and reporting "left
        // pending" for one was simply false — an ordinary run skips it, so a
        // provider outage during a forced redo quietly retired the article.
        // `markPending` is a no-op on an unforced run, so this is the one call
        // for both cases.
        let staysPending = true;
        try {
          await item.markPending();
        } catch (markError) {
          staysPending = false;
          log(
            `${item.ref}: failed, and its marker could not be cleared, so an ordinary run will skip it: ${String(markError)}`,
          );
        }
        report.errored.push({
          slug: item.ref,
          error: String(error),
          staysPending,
        });
        if (isProviderFailure(error)) outages.failed();
        log(
          staysPending
            ? `processing failed for ${item.ref}, left pending: ${String(error)}`
            : `processing failed for ${item.ref}, and it will NOT be retried by an ordinary run: ${String(error)}`,
        );
      }
      report.imagesPruned += await item.rollback();
      if (outOfBudget) {
        let deferredCount = 0;
        for (const candidate of work.slice(i + 1)) {
          if (await deferItem(candidate, run)) deferredCount += 1;
        }
        if (deferredCount > 0) {
          log(
            `${deferredCount} further article(s) left pending for the next run`,
          );
        }
        break;
      }
    }
  }

  return report;
}

/**
 * Book an article as deferred to the next run.
 *
 * Deferral is a promise that the work will be picked up again, and for a forced
 * article that promise rests entirely on clearing its marker. If that write
 * fails the article will not resume, so it is booked as the failure it is
 * rather than counted among the orderly skips — the same rule the checkpoint
 * follows.
 *
 * Guarding the write matters for a second reason: every caller is already
 * inside the per-article catch, where an unguarded throw escaped `runPipeline`
 * altogether and abandoned every remaining article. One article's failure must
 * never cost the others.
 */
async function deferItem(
  item: WorkItem,
  { report, log }: RunContext,
  /** Where a successful deferral is booked: the budget's `skipped` unless the
   * caller is stopping for another reason. */
  into: string[] = report.skipped,
): Promise<boolean> {
  try {
    await item.markPending();
    into.push(item.ref);
    return true;
  } catch (error) {
    report.errored.push({
      slug: item.ref,
      error: `deferred, but could not be returned to pending: ${String(error)}`,
      // The marker is still there, so an ordinary run will skip it rather than
      // pick it up — which is precisely what the log line below warns about.
      staysPending: false,
    });
    log(
      `${item.ref}: deferred, but its marker could not be cleared, so it will not resume: ${String(error)}`,
    );
    return false;
  }
}

/**
 * One thing a run processes: an article, or a saved site (ADR 0055). The loop
 * in `runPipeline` owns what every one of them is promised — the budget, the
 * outage breaker, the deferral and the per-item fault isolation (invariants 7
 * and 8) — and asks the item only for what differs between the two.
 */
interface WorkItem {
  /** How the run reports it: an article's slug, or `sites/<slug>`. */
  ref: string;
  dryRun(): void;
  process(): Promise<void>;
  /** Return a forced item to pending; throws if its marker cannot be
   * cleared. A no-op on an unforced run, whose items have no marker. */
  markPending(): Promise<void>;
  /** After a failure, undo what the attempt left on disk; the number of
   * assets removed. */
  rollback(): Promise<number>;
}
