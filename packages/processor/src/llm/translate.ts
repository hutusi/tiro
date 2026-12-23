import {
  type Block,
  checkAlignment,
  codeRanges,
  isInlineMathOnlyParagraph,
  joinBlocks,
  mathRanges,
  normalizeCjkEmphasis,
  splitBlocks,
  VERBATIM_BLOCK_TYPES,
} from "@tiro/shared";
import {
  type Deadline,
  DeadlineExceededError,
  unboundedDeadline,
} from "../deadline.ts";
import type { TranslationCache } from "./cache.ts";
import {
  adoptExactEntries,
  recordTranslation,
  reuseTranslation,
} from "./checkpoint-key.ts";
import { type ChatFn, isModerationRefusal } from "./client.ts";
import {
  CODE_TOKEN,
  MATH_TOKEN,
  maskCode,
  maskMath,
  unmaskSpans,
} from "./masking.ts";
import { fullWidthProse } from "./punctuation.ts";
import {
  MARKER,
  packBatches,
  type Todo,
  translateBatch,
  translateSingle,
} from "./translate-protocol.ts";

export interface TranslateOptions {
  chat: ChatFn;
  model: string;
  targetLang: string;
  blocks: readonly Block[];
  batchChars?: number;
  /** Blocks longer than this are copied through untranslated — see the config
   * schema for why a single oversized block cannot be handled any other way. */
  maxBlockChars?: number;
  /** Checkpoint of blocks an earlier run already translated. Given one,
   * translation resumes instead of restarting, and flushes as it goes. */
  cache?: TranslationCache;
  /** Run budget. Checked before every LLM call so an over-budget run stops
   * cleanly with its checkpoint intact instead of being killed mid-flight. */
  deadline?: Deadline;
  /** Headroom the deadline must still have for a call to be worth starting —
   * normally the client's per-request timeout, so a call cannot overrun the
   * budget by more than one request. */
  callBudgetMs?: number;
  /**
   * Whether `$…$` is math in this article — frontmatter `has_math`. Must match
   * how the site will render it: masking single dollars in an article that
   * never declared them curated would hide "5 to " out of "costs $5 to $10"
   * and leave the price untranslated.
   */
  singleDollarMath?: boolean;
  log?: (message: string) => void;
}

// Seeded from the alignment contract so this can never be the smaller set:
// anything checkAlignment demands back byte-identical must never be sent to
// the model in the first place. The extras are blocks with no prose to
// translate at all.
const VERBATIM_TYPES = new Set([
  ...VERBATIM_BLOCK_TYPES,
  "thematicBreak",
  "html",
]);
const IMAGE_ONLY_RE = /^!\[[^\]]*\]\([^)]*\)$/;

function isVerbatim(block: Block): boolean {
  if (VERBATIM_TYPES.has(block.type)) return true;
  if (block.type !== "paragraph") return false;
  const text = block.text.trim();
  // Single-line `$$E = mc^2$$` is a paragraph holding one inline-math node,
  // not a math block, so the type check above never catches it.
  return IMAGE_ONLY_RE.test(text) || isInlineMathOnlyParagraph(text);
}

/**
 * Translate a body block-by-block, preserving the 1:1 alignment contract
 * (ADR 0003). Translatable blocks are batched with sentinel markers; a
 * marker mismatch retries once and then falls back to one call per block,
 * which is slow but structurally unbreakable. Returns the translated body,
 * or null when the final alignment gate fails — the caller must then skip
 * writing zh.md entirely rather than ship a misaligned translation.
 *
 * With a `cache` this is resumable: finished blocks are checkpointed as they
 * land, so a run that stops early (budget or crash) hands its work to the
 * next one instead of discarding it (ADR 0008).
 */
export async function translateBlocks(
  options: TranslateOptions,
): Promise<string | null> {
  const {
    chat,
    model,
    targetLang,
    blocks,
    batchChars = 10_000,
    maxBlockChars = 20_000,
    cache,
    deadline = unboundedDeadline(),
    callBudgetMs = 0,
    singleDollarMath = false,
    log = () => {},
  } = options;

  const translated: string[] = blocks.map((b) => b.text);
  // Filter first: masking every block would parse code and top-level math only
  // to discard the result.
  const candidates = blocks
    .map((block, index) => ({ block, index }))
    .filter(({ block }) => !isVerbatim(block))
    .map((item) => {
      // Code first, so the math walk never reads LaTeX-looking text inside a
      // fence: what is hidden as code comes back as code, whole.
      const code = maskCode(item.block.text);
      const math = maskMath(code.masked, singleDollarMath);
      return {
        ...item,
        masked: math.masked,
        formulas: math.formulas,
        code: code.spans,
      };
    });
  const translatable = candidates.filter(
    ({ block }) => block.text.length <= maxBlockChars,
  );
  const oversized = candidates.length - translatable.length;
  if (oversized > 0) {
    log(
      `${oversized} block(s) over ${maxBlockChars} chars kept untranslated — too large to send as one request`,
    );
  }

  // Resume: anything an earlier run already translated is reused and never
  // re-sent, so each run picks up where the last one stopped. Found by its
  // words, not by where its links point (ADR 0054): the image stage may have
  // just moved a picture to `./assets/`, and that is no reason to translate
  // its caption again.
  const todo: Todo[] = [];
  for (const item of translatable) {
    const cached =
      cache === undefined
        ? undefined
        : reuseTranslation(cache, item.block.text);
    if (cached === undefined) {
      todo.push(item);
      continue;
    }
    // Repaired on the way out as well as on the way in (see `record` below):
    // a checkpoint written before that repair existed — or one `tiro-process
    // repair` could not read — still holds `_强调_`, and reusing it verbatim
    // would put the defect back into zh.md for every block that resumed.
    translated[item.index] = fullWidthProse(
      normalizeCjkEmphasis(cached.translation),
    );
    // An entry from before ADR 0054 moves to its new key, so the next move
    // of an address finds it too.
    if (cached.exact && cache !== undefined) {
      adoptExactEntries(cache, [item.block.text]);
    }
  }
  const resumed = translatable.length - todo.length;
  if (resumed > 0) {
    log(
      `resuming from checkpoint: ${resumed}/${translatable.length} block(s) already translated`,
    );
  }

  // Every translation lands in the checkpoint as well as the output, so an
  // abandoned run still hands its work to the next one.
  const record = (item: Todo, text: string): void => {
    // Trimmed here rather than at the join, because the join also sees blocks
    // that were never translated. Trimming those strips the leading indent off
    // an *indented* code block, which then re-parses as a paragraph and fails
    // the alignment gate — silently costing the article its whole translation
    // even though the block was never sent anywhere. Verbatim means verbatim.
    // Restored before anything else sees it: the checkpoint is keyed on the
    // original text and must hold a real translation, or a resumed run reads
    // the tokens back out and publishes TIROMATH0 into zh.md.
    const unmasked = unmaskSpans(text.trim(), item.formulas, MATH_TOKEN);
    const restored =
      unmasked === null ? null : unmaskSpans(unmasked, item.code, CODE_TOKEN);
    // The model mirrors the delimiter it was given, and the clipper wrote `_`
    // for years: `_emphasis_` reads correctly in English, where spaces flank
    // it, and reads as two literal underscores in Chinese, where nothing does.
    // Repaired here rather than at the join so the checkpoint holds the fixed
    // text too — a resumed or `--force` run rebuilds zh.md from it, and would
    // otherwise put the defect back after the article had been repaired.
    // Half-width punctuation in the Chinese is repaired the same way and for
    // the same reason (`fullWidthProse`).
    const cleaned = fullWidthProse(
      normalizeCjkEmphasis(restored?.trim() || item.block.text),
    );
    translated[item.index] = cleaned;
    if (cache !== undefined) recordTranslation(cache, item.block.text, cleaned);
  };

  /**
   * Decide, in one place, whether a budget stop is honestly resumable.
   *
   * A checkpoint that cannot be written is harmless until the run depends on
   * it, and deferring is that dependency: reporting "resuming next run" with
   * nothing persisted has the next run repeat these same batches, and the one
   * after that, while the log shows steady progress.
   *
   * The budget can end the work in two ways — the check before a call, or the
   * deadline expiring inside one, which the chat client raises. Guarding only
   * the first left the second reporting a resumable skip with nothing saved, so
   * both funnel through here instead. A plain Error, so the pipeline books it
   * as the genuine fault it is rather than as a skip; the original is kept as
   * `cause` and quoted, since it names the batch that was reached.
   */
  const asHardFailureIfUnsaved = (error: unknown): unknown => {
    if (!(error instanceof DeadlineExceededError)) return error;
    const writeError = cache?.writeError;
    if (writeError === undefined) return error;
    return new Error(
      `${String(error)}; the checkpoint could not be written (${String(writeError)}), ` +
        "so this article cannot resume and would repeat this work every run",
      { cause: error },
    );
  };

  // A sentinel collision in the source would corrupt batch parsing.
  const collision = todo.some(({ block }) =>
    block.text.includes(`<<<${MARKER}`),
  );
  // A source that already contains a token would have unmasking put a
  // formula or a code block where the author wrote prose. Vanishingly
  // unlikely, but the cost of being wrong is a corrupted paragraph, so refuse
  // to mask that block at all.
  for (const item of todo) {
    const masks =
      (item.formulas.length > 0 && item.block.text.includes("TIROMATH")) ||
      (item.code.length > 0 && item.block.text.includes("TIROCODE"));
    if (masks) {
      item.masked = item.block.text;
      item.formulas = [];
      item.code = [];
    }
  }

  // A block the provider's moderation refuses is refused on every run and on
  // every host, so it keeps its original text, the way a block too large to
  // send does, rather than failing the article for good. A batch holding it
  // was refused too, and fell back to here. Not checkpointed: the checkpoint
  // holds real translations, and a `--force` run, perhaps under another
  // model, asks again.
  let refused = 0;
  const translateOne = async (item: Todo): Promise<void> => {
    deadline.check(callBudgetMs, `block ${item.index}`);
    let text: string;
    try {
      text = await translateSingle(chat, model, targetLang, item.masked);
    } catch (error) {
      if (!isModerationRefusal(error)) throw error;
      refused += 1;
      return;
    }
    record(item, text);
  };

  try {
    if (collision) {
      log("sentinel collision in source; translating block-by-block");
      for (const item of todo) {
        await translateOne(item);
        await cache?.flush();
      }
    } else {
      const batches = packBatches(todo, batchChars);
      for (let b = 0; b < batches.length; b += 1) {
        const batch = batches[b];
        if (batch === undefined) continue;
        deadline.check(callBudgetMs, `batch ${b + 1}/${batches.length}`);
        log(
          `translating batch ${b + 1}/${batches.length} (${batch.length} block(s))`,
        );
        let results: (string | undefined)[] | null;
        try {
          results = await translateBatch(chat, model, targetLang, batch, log);
        } catch (error) {
          // A batch that cannot complete gets the same treatment as one whose
          // markers came back wrong: fall back to per-block. One slow or
          // oversized request used to end the whole article, and with the
          // checkpoint resuming at that same batch it would end every future
          // run too. Per-block requests are far smaller and usually get
          // through. Budget exhaustion is not a transport fault and must not be
          // retried block by block — it has to stay a deferral.
          if (error instanceof DeadlineExceededError) throw error;
          log(`batch ${b + 1}/${batches.length} failed (${String(error)})`);
          results = null;
        }
        if (results === null) {
          log(
            `batch ${b + 1}/${batches.length} falling back to per-block translation`,
          );
        }
        for (let i = 0; i < batch.length; i += 1) {
          const item = batch[i];
          const result = results?.[i];
          if (item === undefined) continue;
          if (result !== undefined) {
            record(item, result);
            continue;
          }
          // The per-block fallback is the slowest path in the pipeline, so
          // checkpoint each one rather than risk repeating them.
          await translateOne(item);
          await cache?.flush();
        }
        await cache?.flush();
      }
    }
  } catch (error) {
    // Every way the budget can end this work arrives here — the checks above
    // and a deadline that expired inside a call — so the resumable-or-not
    // question is answered once, in one place.
    throw asHardFailureIfUnsaved(error);
  }
  if (refused > 0) {
    log(
      `${refused} block(s) kept untranslated: the provider's content moderation refused them`,
    );
  }

  // Check each translation on its own before joining, and keep the original
  // wherever the shape changed. Building the body out of blocks that have each
  // been verified makes alignment hold by construction, so one bad block costs
  // one untranslated block instead of the article's entire translation.
  //
  // The case this exists for is not a model failure. Turndown converting arXiv
  // MathML can leave a paragraph whose last line is a lone "=" or "-", which
  // markdown reads as a setext heading; the model translates the prose and
  // sensibly drops the stray line, so the block comes back a paragraph. Eight
  // such blocks out of 364 used to reject the whole article, and no prompt can
  // fix a source that means something other than it looks like.
  let reverted = 0;
  const finalText = blocks.map((b, i) => {
    const candidate = translated[i] || b.text;
    if (candidate === b.text) return b.text;
    if (matchesSource(candidate, b, singleDollarMath)) return candidate;
    reverted += 1;
    return b.text;
  });
  if (reverted > 0) {
    log(
      `${reverted} block(s) reverted to the original: the translation changed their markdown shape, their math or their code`,
    );
  }

  const zhBody = joinBlocks(
    blocks.map((b, i) => ({ ...b, text: finalText[i] ?? b.text })),
  );
  const alignment = checkAlignment([...blocks], splitBlocks(zhBody));
  // The checkpoint is deliberately NOT discarded here. Both outcomes below are
  // terminal for this attempt, but neither is durable yet: the caller still has
  // to write zh.md and index.md, and a kill in that window would lose every
  // translated block while leaving the article pending — the exact loss the
  // checkpoint exists to prevent. The caller settles it once index.md lands:
  // kept when the translation finished, dropped when it did not (ADR 0008).
  if (!alignment.ok) {
    log(
      `translation misaligned, refusing to write zh.md: ${alignment.errors.join("; ")}`,
    );
    return null;
  }
  return zhBody;
}

/** Whether a translated block still has its source's shape, math and code. */
function matchesSource(
  candidate: string,
  source: Block,
  singleDollar: boolean,
): boolean {
  const reparsed = splitBlocks(candidate);
  if (reparsed.length !== 1 || reparsed[0]?.type !== source.type) return false;
  // Masking means the formulas should come back untouched; a difference here
  // is the model having invented or destroyed one — most plausibly by
  // dropping the backslash from an escaped `\$`, which would turn a price
  // into a formula in the translated pane alone.
  const mathOf = (text: string): string =>
    mathRanges(text, { singleDollar })
      .filter((r) => r.terminated)
      .map((r) => r.value)
      .sort()
      .join("\u0000");
  if (mathOf(candidate) !== mathOf(source.text)) return false;
  // The same for code inside a list item or a quote, which is masked on the
  // way out — so a difference is a model that dropped a token and wrote its
  // own, or a translation resumed from a checkpoint written before code was
  // masked. Either way the block's code is no longer the source's.
  const codeOf = (text: string): string =>
    codeRanges(text)
      .map((r) => r.value)
      .join("\u0000");
  return codeOf(candidate) === codeOf(source.text);
}
