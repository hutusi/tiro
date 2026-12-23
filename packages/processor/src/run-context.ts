/**
 * What a run is given and what it reports: the types `runPipeline` shares with
 * the stages it calls, in a module of their own so that no stage has to import
 * the loop that runs it.
 */

import type { Deadline } from "./deadline.ts";
import type { InboxReport } from "./inbox.ts";
import type { ChatFn, FetchLike } from "./llm/client.ts";

export const PROCESSOR_VERSION = "0.1.0";

export interface PipelineDeps {
  chat: ChatFn;
  fetchImpl?: FetchLike;
  /** Injectable alongside fetchImpl so tests stay off the network entirely —
   * host validation resolves names, which is a second way out. */
  resolveHost?: (hostname: string) => Promise<string[]>;
  now?: () => Date;
  /** Run budget. Injectable so tests drive it directly instead of sleeping;
   * production builds one from `config.processing.run_budget_ms`. */
  deadline?: Deadline;
  log?: (message: string) => void;
}

/** How this run writes tags, settled once before any article runs
 * (ADR 0033). */
export interface Tagging {
  aliases: ReadonlyMap<string, string | null>;
  /** The vault's recurring tags, most used first. */
  vocabulary: readonly string[];
}

export interface PipelineOptions {
  vaultDir: string;
  slug?: string;
  force?: boolean;
  dryRun?: boolean;
  /** The tiro commit this run executes, recorded on stubs made from saved
   * links: it is the code that will clip their pages (ADR 0034). */
  clipperCommit?: string;
}

export interface PipelineReport {
  processed: string[];
  translated: string[];
  summaryFailed: string[];
  translationFailed: string[];
  errored: {
    slug: string;
    error: string;
    /** Whether the article is left pending, so a later run retries it. A
     * forced redo whose checkpoint could not be cleared is deliberately left
     * processed instead: making it pending would hand it to an ordinary run
     * that reuses the checkpoint nobody could remove. */
    staysPending: boolean;
  }[];
  /** Left for a later run because this one ran out of budget — not a failure:
   * their translation checkpoints are on disk and the next run resumes them. */
  skipped: string[];
  /** Never started, because the provider failed article after article and
   * each would only have paid its retries to fail the same way (ADR 0032).
   * Pending, so the next run picks them up. */
  halted: string[];
  /** Links saved to `inbox/` this run turned into stubs, or could not. */
  inbox: InboxReport;
  /** Refused for a reason retrying will not change, and marked so — processed,
   * with `tiro.fetch_failed` (ADR 0034). */
  fetchFailed: { slug: string; reason: string }[];
  invalid: { path: string; error: string }[];
  imagesDownloaded: number;
  imagesFailed: number;
  /** Assets deleted because no article body references them any more. */
  imagesPruned: number;
}
