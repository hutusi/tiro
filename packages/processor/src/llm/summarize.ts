import { plainText, splitBlocks } from "@tiro/shared";
import { z } from "zod";
import { respell, writableTags } from "../tag-policy.ts";
import type { ChatFn, ChatMessage } from "./client.ts";
import { tagPromptLines } from "./tags.ts";
import {
  acceptableSourceSummary,
  acceptableTitleZh,
  sourceSummaryPromptLine,
  titlePromptLines,
} from "./title.ts";

export interface SummarizeOptions {
  chat: ChatFn;
  model: string;
  categories: readonly string[];
  title: string;
  body: string;
  /** Language the summary should be written in (config.translation.target). */
  targetLang: string;
  /**
   * Ask for the pair as well: the title translated into `targetLang`, and the
   * summary written a second time in the article's own language.
   *
   * False for an article already in the target language. It has no pair — its
   * title needs no translation and `summary` is already in its own language —
   * and a model asked anyway invents one.
   */
  bilingual?: boolean;
  /**
   * `translation.cjk_threshold`, used to tell a source-language summary from
   * the target language written twice. Required rather than defaulted, so the
   * vault's own threshold is the only one in play and this file does not become
   * a second place that number lives.
   */
  cjkThreshold: number;
  /** `tags.aliases` from the vault config, as `tagAliases` built it. */
  tagAliases?: ReadonlyMap<string, string | null>;
  /** The vault's recurring tags, most used first (`buildVocabulary`), offered
   * for reuse; tags outside it are capped (ADR 0033). Empty on a vault too
   * young to have one. */
  vocabulary?: readonly string[];
  /** The article's tags before this run, which the cap on new ones never
   * counts: reprocessing an article does not prune its topics (ADR 0035). */
  currentTags?: readonly string[];
  maxBodyChars?: number;
  /**
   * Introduce a saved site rather than summarize an article (ADR 0055).
   *
   * A site is kept for what it does, not for what it says, and its text is
   * often a legend and a few buttons — so the model is asked for a short
   * introduction, and given what the page says about itself and what the owner
   * wrote about it besides the text. Never a source-language summary: the
   * page's own description is that half, and a site has no reading column for
   * a second one. The fallback is the description, not a first paragraph a map
   * does not have.
   */
  site?: { url: string; description?: string; note?: string };
  log?: (message: string) => void;
}

export interface SummaryResult {
  summary: string;
  category: string;
  tags: string[];
  /** The title translated into `targetLang`. Absent unless asked for, and
   * absent when what came back was not a translation — see `acceptableTitleZh`. */
  titleZh?: string;
  /** The summary in the article's own language, the other half of the pair. */
  summaryOrig?: string;
  /**
   * True when the summary needs a human look, by either route: three replies
   * the schema could not accept, so the excerpt fallback was used — or three
   * that stopped mid-sentence, in which case the longest is kept and this is
   * the only record of it. The pipeline writes `tiro.summary_failed` from it;
   * the log line says which happened.
   */
  failed: boolean;
  /**
   * True only on the excerpt route: no reply was usable, so `category` is the
   * taxonomy's fallback and `tags` is empty — placeholders, not a reading of
   * the article. The pipeline keeps an article's existing ones over these.
   * A cut reply's category and tags are the model's, and are not flagged.
   */
  fromExcerpt?: true;
}

/**
 * `title_zh` and `summary_orig` stay optional **even when the prompt asked for
 * them**, and tightening that would be a mistake worth the comment: a schema
 * failure here is fed back as a correction and, after MAX_ATTEMPTS, drops the
 * article to an excerpt with `summary_failed` — an operator signal meaning
 * "reprocess this one by hand". Requiring them would spend three round trips on
 * a 30 K-char body and cost the article its summary, category and tags because
 * a model omitted a title. A missing half is worth exactly nothing, not that.
 */
const ResponseSchema = z.object({
  summary: z.string().min(1),
  category: z.string().min(1),
  // Lenient on purpose: `writableTags` normalizes, filters and caps them, so a
  // reply with nine tags or an empty one costs a tag, not a whole retry.
  tags: z.array(z.string()),
  title_zh: z.string().min(1).optional(),
  summary_orig: z.string().min(1).optional(),
});

const MAX_ATTEMPTS = 3;

/**
 * The prompt's rule against the cut described at `summaryIsFinished`.
 *
 * Asking for “ ” was not enough. The model still wrote a straight `"` where it
 * meant one, and two articles were cut on all three attempts after that rule
 * shipped. Replayed against the live model on 2026-10-17, first attempts
 * only, across five articles that had been cut: that prompt cut 13 of 50
 * replies, every article at least once, and this one, asking for 「 」 in
 * Chinese, cut none of 50. A corner bracket has no ASCII twin to slip into,
 * where “ evidently does.
 * `simplifiedQuotes` turns them back into the “ ” every earlier summary was
 * written with. Turning JSON mode off instead was worse: 6 of 10 replies were
 * not JSON at all.
 */
const QUOTES =
  'Inside any value, never write the straight " character. To quote a term in Chinese, use 「 and 」; in English, use “ and ”. A straight " ends the JSON string, and the text after it is lost.';

const CORNER_TO_CURLY: Readonly<Record<string, string>> = {
  "「": "“",
  "」": "”",
  "『": "‘",
  "』": "’",
};

/**
 * Chinese text with its corner brackets written as the curly quotes Simplified
 * Chinese uses. The brackets are asked for only because they survive JSON
 * mode (`QUOTES`), not as house style.
 */
export function simplifiedQuotes(text: string): string {
  return text.replace(/[「」『』]/g, (mark) => CORNER_TO_CURLY[mark] ?? mark);
}

const HALF_TO_FULL: Readonly<Record<string, string>> = {
  ",": "，",
  ":": "：",
  ";": "；",
  "!": "！",
  "?": "？",
};

/** A half-width mark that ends a Chinese word or a closing mark after one. */
const AFTER_CHINESE = /(?<=[\p{Script=Han}”’）》」』])([,:;!?]) */gu;
/** A half-width comma, colon or semicolon that a Chinese word follows. Not `!`
 * or `?`: those end names a Chinese sentence may carry on from (`Yahoo!的`). */
const BEFORE_CHINESE = /([,:;]) *(?=\p{Script=Han})/gu;

/**
 * Chinese text with the half-width punctuation it slipped into written
 * full-width.
 *
 * glm-5.3 sometimes writes a whole summary with `,` and `:` and no `，`.
 * That was 3 of its first 14 summaries in the vault, all or nothing in each,
 * against about 3 of 640 under glm-5.2. A deterministic pass beats more prompt
 * wording for the same reason `simplifiedQuotes` exists: the prompt already
 * asks for Chinese, and the model still slips.
 *
 * Only marks that touch Chinese change, so the English a Chinese summary
 * quotes keeps its own punctuation: `RSS, Atom 和 RDF`, `3:2`, `10:30` and
 * `1,000` are left alone. A space after a changed mark goes too, because
 * full-width punctuation carries its own spacing.
 */
export function fullWidthPunctuation(text: string): string {
  const toFull = (_: string, mark: string) => HALF_TO_FULL[mark] ?? mark;
  return text.replace(AFTER_CHINESE, toFull).replace(BEFORE_CHINESE, toFull);
}

/** The Chinese a summary writes, in the punctuation Chinese text uses. */
function chineseText(text: string): string {
  return fullWidthPunctuation(simplifiedQuotes(text));
}

/**
 * Does this summary read as a finished thought rather than a cut one?
 *
 * The model returns a JSON object that parses, validates, and carries a real
 * category, real tags and a complete `summary_orig` — beside a `summary` that
 * stops mid-clause, sometimes after only a few dozen characters, on the word
 * before the phrase it was building towards. 13 of the vault's 135 summaries
 * were written that way and nothing caught it: `z.string().min(1)` is happy,
 * and the summary is the one field no later stage reads, so it reaches the page
 * and the `<meta name="description">` exactly as the model left it.
 *
 * Measured before guessing, because the obvious cause is a token budget and it
 * is not one. The affected articles have *shorter* total model output than the
 * unaffected ones (1253 against 1583 characters on average), and an intact
 * reply carries a longer `summary_orig` than any cut article's. The cut is also
 * one-sided: `summary_orig` is never cut, in 57 bilingual articles. So the
 * answer was to notice and ask again rather than to raise a cap that was never
 * the constraint.
 *
 * The cause, measured 2026-10 once the run logged each reply's shape and how
 * it ended: a quotation mark. Every reply ended with `finish_reason` "stop",
 * and every cut fell just before a quoted term. One summary cut at "这可能源于"
 * reads, on its successful retry, "这可能源于“知识负担”理论". The JSON mode
 * constrains the model to valid JSON. A straight `"` the model meant as a
 * quotation mark closes the string instead, and the grammar then makes it
 * carry on with the next key or close the object. The second is the excerpt
 * fallback's shape: a reply holding nothing but a short `summary`. Hence
 * `QUOTES`, in the prompt and in both corrections.
 *
 * A trailing ellipsis is a cut, not an ending — it is what a sentence trailing
 * off looks like, and accepting it let the very shape this guards against pass
 * on the first attempt. Nothing legitimate is lost: no model-written summary in
 * the vault ends in one. The three that do are `excerptFallback`'s own
 * `…`, which never reaches this predicate.
 */
const ELLIPSIS = /(?:\.{2,}|…+)["'」』”’）)】\]]?$/u;
/** Terminal punctuation in either language, optionally behind a closing pair. */
const FINISHED = /[。．.！!？?]["'」』”’）)】\]]?$/u;

export function summaryIsFinished(summary: string): boolean {
  const trimmed = summary.trim();
  return !ELLIPSIS.test(trimmed) && FINISHED.test(trimmed);
}

/**
 * One JSON-mode call producing summary + category + tags. Invalid JSON, an
 * off-taxonomy category, or a summary that stops mid-sentence is retried with
 * the reason appended; after MAX_ATTEMPTS the article is still processed and
 * still marked `failed: true`, so it stays greppable for a manual `--force`
 * retry. What it is left holding differs: a first-paragraph excerpt when no
 * reply was usable, or the longest cut summary when the replies were fine
 * apart from stopping early.
 *
 * Only *model* failures are handled that way. Transport and HTTP errors from
 * `chat` propagate to the caller, which leaves the article pending (invariant
 * 7) — a 403 or a provider outage is not something a corrective prompt can
 * fix, and burning the retry budget on it would mark every article processed
 * with an excerpt. `translateBlocks` already behaves this way.
 */
export async function summarize(
  options: SummarizeOptions,
): Promise<SummaryResult> {
  const {
    chat,
    model,
    categories,
    title,
    body,
    targetLang,
    site,
    bilingual = false,
    cjkThreshold,
    tagAliases = new Map<string, string | null>(),
    vocabulary = [],
    currentTags = [],
    maxBodyChars = 30_000,
    log = () => {},
  } = options;
  const truncated =
    body.length > maxBodyChars ? `${body.slice(0, maxBodyChars)}\n…` : body;

  // DashScope's JSON mode rejects requests whose messages don't contain the
  // literal word "JSON", so the word must appear in the prompt.
  const system = [
    "You are a precise reading assistant for a personal knowledge base.",
    "Respond with a single JSON object with exactly these keys:",
    site === undefined
      ? `- "summary": a structured summary written in the language "${targetLang}" — one short paragraph of the article's core argument, then 2-4 key takeaways as sentences.`
      : `- "summary": a short introduction to this website, written in the language "${targetLang}" — two or three sentences saying what it is and what a visitor can do with it. Describe only what the page shows or says about itself; do not invent features.`,
    `- "category": exactly one of: ${categories.join(", ")}.`,
    ...tagPromptLines(vocabulary, {
      current: respell(currentTags, tagAliases, vocabulary),
    }),
    ...(bilingual
      ? [
          ...titlePromptLines(targetLang),
          ...(site === undefined ? [sourceSummaryPromptLine()] : []),
        ]
      : []),
    QUOTES,
    "Output JSON only, no markdown fences.",
  ].join("\n");

  const messages: ChatMessage[] = [
    { role: "system", content: system },
    {
      role: "user",
      content:
        site === undefined
          ? `Title: ${title}\n\nArticle (markdown):\n\n${truncated}`
          : siteContext(title, site, truncated),
    },
  ];

  const known = new Set(vocabulary);
  // The best cut summary seen so far, kept in case every attempt is cut.
  let unfinished: z.infer<typeof ResponseSchema> | undefined;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    // Outside the try on purpose — see the note above about propagating.
    const raw = await chat({
      model,
      messages,
      response_format: { type: "json_object" },
    });

    let feedback: string;
    let shape: string | undefined;
    try {
      const reply: unknown = JSON.parse(raw);
      shape = replyShape(reply);
      const parsed = ResponseSchema.safeParse(reply);
      if (!parsed.success) {
        // A reply holding only a short summary is the same cut with the
        // object closed after it, so this correction carries the rule too.
        feedback = `Your previous JSON did not match the schema: ${parsed.error.message}\n${QUOTES}`;
      } else if (!categories.includes(parsed.data.category)) {
        feedback = `Your previous "category" (${parsed.data.category}) is not in the allowed list: ${categories.join(", ")}.`;
      } else if (parsed.data.summary.trim() === "") {
        // Before the cut-summary branch, and deliberately not kept: whitespace
        // satisfies `z.string().min(1)`, which counts characters rather than
        // content. Retaining it would put a blank summary on the page and in
        // the meta description — the one outcome the excerpt fallback is
        // better than, so this must be allowed to reach it.
        feedback =
          'Your previous "summary" was blank. Write the summary out in full.';
      } else if (!summaryIsFinished(parsed.data.summary)) {
        // Retryable, but never a *failure*: the reply is otherwise complete and
        // useful, and the `failed` path below replaces the summary with a
        // first-paragraph excerpt. Trading a cut summary for an excerpt would
        // lose the model's reading of the article to fix its punctuation.
        if (
          unfinished === undefined ||
          parsed.data.summary.length > unfinished.summary.length
        ) {
          unfinished = parsed.data;
        }
        feedback = `Your previous "summary" stopped mid-sentence, ending "${parsed.data.summary.trim().slice(-40)}". Write the whole summary and finish every sentence. ${QUOTES}`;
      } else {
        return {
          ...accept(
            parsed.data,
            {
              bilingual,
              sourceSummary: site === undefined,
              title,
              targetLang,
              cjkThreshold,
              tagAliases,
              known,
              currentTags,
            },
            log,
          ),
          failed: false,
        };
      }
    } catch (error) {
      feedback = `Your previous response was not valid JSON: ${String(error).slice(0, 200)}`;
    }
    // Each failed attempt is minutes of LLM time on a long article; without
    // this line the workflow log is silent until the excerpt fallback.
    log(`summary attempt ${attempt}/${MAX_ATTEMPTS} failed: ${feedback}`);
    if (shape !== undefined) {
      log(`summary attempt ${attempt}/${MAX_ATTEMPTS} reply held: ${shape}`);
    }
    if (attempt < MAX_ATTEMPTS) {
      // The correction says "your previous response", so that response has to
      // be in the transcript for the reference to resolve to anything.
      messages.push({ role: "assistant", content: raw });
      messages.push({
        role: "user",
        content: `${feedback}\nRespond again with a corrected JSON object.`,
      });
    }
  }

  // A cut summary beats an excerpt — it is the model's reading of the article,
  // with a real category and tags beside it — so the text is kept rather than
  // replaced. But it is still marked: the whole reason 13 of these reached the
  // vault unnoticed is that nothing wrote anything down, and a run log scrolls
  // away. `summary_failed` therefore means "this summary needs a human look",
  // by either of its two routes, which the log lines tell apart.
  if (unfinished !== undefined) {
    // "no attempt finished", not "every attempt was cut": `unfinished` holds
    // the best of the cut replies, and the others may have failed for entirely
    // different reasons — unparseable JSON, a category off the taxonomy. The
    // per-attempt lines above say what each one did; this one says only what
    // the article is left holding, which is the part the runbook indexes.
    log(
      `summary unfinished after ${MAX_ATTEMPTS} attempts; keeping the longest cut reply (${unfinished.summary.trim().length} chars)`,
    );
    return {
      ...accept(
        unfinished,
        {
          bilingual,
          sourceSummary: site === undefined,
          title,
          targetLang,
          cjkThreshold,
          tagAliases,
          known,
          currentTags,
        },
        log,
      ),
      failed: true,
    };
  }

  // The other marked outcome, and it says so itself rather than leaving the
  // pipeline's slug line to imply it. Both paths set `summary_failed`, so a log
  // that does not distinguish them leaves an operator unable to tell an article
  // holding a short summary from one holding its own first paragraph.
  log(
    `summary unusable after ${MAX_ATTEMPTS} attempts; using a first-paragraph excerpt`,
  );
  return {
    summary:
      site?.description !== undefined
        ? clipped(site.description)
        : excerptFallback(body, title),
    category: fallbackCategory(categories),
    tags: [],
    failed: true,
    fromExcerpt: true,
  };
}

/**
 * What a reply held — its keys in the order the model wrote them, and the size
 * of each value — and none of its text.
 *
 * The validation error says which keys are missing but not what came instead,
 * and that is the question a run log could not answer about the vault's
 * excerpt fallbacks (2026-10): three replies running, each with a summary and
 * no category or tags. A key nested one level down, or renamed, shows here as
 * itself. The order is for a cut reply: a field the model writes last is the
 * one an output cap takes. Never the values, which are a reading of a vault
 * article, and this goes to the workflow log.
 */
export function replyShape(reply: unknown): string {
  if (reply === null || typeof reply !== "object" || Array.isArray(reply)) {
    const what = Array.isArray(reply)
      ? `an array of ${reply.length}`
      : reply === null
        ? "null"
        : `a ${typeof reply}`;
    return `${what}, not an object`;
  }
  const entries = Object.entries(reply);
  if (entries.length === 0) return "an empty object";
  return entries
    .map(([key, value]) => `${key.slice(0, 40)} ${sizeOf(value)}`)
    .join(", ");
}

function sizeOf(value: unknown): string {
  if (typeof value === "string") return `(${value.length} chars)`;
  if (Array.isArray(value)) return `[${value.length} items]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value)
      .map((key) => key.slice(0, 40))
      .join(", ")}}`;
  }
  return `(${value === null ? "null" : typeof value})`;
}

/**
 * Keep the two halves that survive their guards, and say so in the log when one
 * does not. An omission is not a failure — nothing is marked, and the article
 * simply renders the way it did before the field existed — but a run whose
 * titles are quietly all missing has to be visible in the workflow log rather
 * than only in the vault diff.
 */
function accept(
  data: z.infer<typeof ResponseSchema>,
  context: {
    bilingual: boolean;
    /** Whether a source-language summary was asked for: never for a site. */
    sourceSummary: boolean;
    title: string;
    targetLang: string;
    cjkThreshold: number;
    tagAliases: ReadonlyMap<string, string | null>;
    known: ReadonlySet<string>;
    currentTags: readonly string[];
  },
  log: (message: string) => void,
): Omit<SummaryResult, "failed"> {
  const { title_zh, summary_orig, ...reply } = data;
  // Both routes that keep a reply come through here, so a cut summary's tags
  // are held to the same policy as a finished one's (ADR 0033), and its quotes
  // and punctuation are turned back too. Only the Chinese values:
  // `summary_orig` is in the article's own language, which may write 「 」 or
  // `,` after a Chinese name itself.
  const rest = {
    ...reply,
    summary: chineseText(reply.summary),
    tags: writableTags(reply.tags, context.tagAliases, log, context.known, {
      current: context.currentTags,
    }),
  };
  // Gated on `bilingual` here as well as in the prompt, so a title volunteered
  // for an article that has no source language is discarded in one place and
  // the pipeline's write stays a plain spread.
  if (!context.bilingual) return rest;
  const titleZh = acceptableTitleZh(
    title_zh === undefined ? undefined : chineseText(title_zh),
    context.title,
  );
  const summaryOrig = context.sourceSummary
    ? acceptableSourceSummary(
        summary_orig,
        rest.summary,
        context.targetLang,
        context.cjkThreshold,
      )
    : undefined;
  if (titleZh === undefined) {
    log("no usable title translation in the summary reply; leaving it unset");
  }
  if (context.sourceSummary && summaryOrig === undefined) {
    log("no usable source-language summary in the reply; leaving it unset");
  }
  return {
    ...rest,
    ...(titleZh !== undefined ? { titleZh } : {}),
    ...(summaryOrig !== undefined ? { summaryOrig } : {}),
  };
}

/** "other" is the conventional catch-all, but nothing in the config schema
 * requires a vault to define it. Emitting it unconditionally would write the
 * off-taxonomy category the retry loop above exists to prevent, so fall back
 * to the last configured category instead. */
function fallbackCategory(categories: readonly string[]): string {
  if (categories.includes("other")) return "other";
  return categories[categories.length - 1] ?? "other";
}

/**
 * The first paragraph that actually reads as prose, as prose.
 *
 * Two things this must not do, both of which it did. It took the first
 * `paragraph` block, but a line holding nothing but a linked image is a
 * paragraph too — so an article opening with a hero image was summarized with
 * `[![](./assets/….jpg)](https://…)`, which the site prints verbatim into the
 * page and the `<meta name="description">`. And it used the block's `text`,
 * which is exact source: a real paragraph carrying `**bold**` or a link would
 * have shown its punctuation the same way.
 *
 * So: look at what each paragraph renders as, skip the ones that render as
 * nothing, and return the rendering rather than the source. Falls back to the
 * title when no paragraph qualifies — a body that is all code, or all
 * pictures — because an empty summary is one the frontmatter schema accepts
 * silently.
 */
function excerptFallback(body: string, title: string): string {
  for (const block of splitBlocks(body)) {
    if (block.type !== "paragraph") continue;
    const text = plainText(block.text);
    if (text === "") continue;
    return clipped(text);
  }
  return title;
}

/** At most 300 characters, and a cut says so: the ellipsis is what tells
 * `keepBetterSummary` this is an excerpt, never the model's reading. */
function clipped(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/**
 * What the model is told about a saved site. The page's text comes last and
 * is labelled for what it is — on the pages a site is for, a legend and some
 * buttons — so the description and the owner's note, which say what the page
 * is for, are read first.
 */
function siteContext(
  title: string,
  site: { url: string; description?: string; note?: string },
  text: string,
): string {
  return [
    `Website: ${site.url}`,
    `Title: ${title}`,
    ...(site.description !== undefined
      ? [`The page describes itself as: ${site.description}`]
      : []),
    ...(site.note !== undefined
      ? [`Why the owner saved it: ${site.note}`]
      : []),
    "",
    text.trim() === ""
      ? "The page has no readable text; it is drawn with script."
      : `Text on the page (markdown):\n\n${text}`,
  ].join("\n");
}
