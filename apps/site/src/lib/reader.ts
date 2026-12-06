import { checkAlignment, isPullQuoteBlock, splitBlocks } from "@tiro/shared";
import {
  type Pane,
  type RenderOptions,
  renderBlock,
  renderBlockHtml,
} from "./render.ts";

export interface ReaderRow {
  original: string;
  translation: string;
}

/** The ids emitted by the body's first block, per pane. Present on every view
 * because the title block may have to stand in for that row (ADR 0024) — see
 * `skipsLiftedH1` for when it does. */
export interface FirstBlockAnchors {
  original: string[];
  translation: string[];
}

export type ReaderView = { firstAnchors: FirstBlockAnchors } & (
  | { kind: "single"; blocks: string[] }
  | { kind: "paired"; rows: ReaderRow[] }
  | { kind: "stacked"; original: string[]; translation: string[] }
);

/**
 * Does this view drop the body's opening H1, leaving the title block to stand
 * in for it?
 *
 * Two things hang off the answer and they must agree: the row that is skipped,
 * and the anchors the title block re-emits on that row's behalf (ADR 0024).
 * Stacked is the degraded mode and stays dumb — it renders every block,
 * including the H1 — so its anchors are already on the page and emitting them
 * in the title as well put two copies of every id in one document, which is
 * the collision pane scoping exists to prevent. Exported because it lived in
 * the template as two separate conditions, which is how they came apart.
 */
export function skipsLiftedH1(
  kind: ReaderView["kind"],
  liftedH1: boolean,
): boolean {
  return kind !== "stacked" && liftedH1;
}

/**
 * Prepare the reader's HTML at build time. Aligned translations render as
 * paired rows (side by side on wide screens); a translation that fails the
 * alignment check renders stacked rather than in misaligned rows; no
 * translation renders single-column.
 *
 * Both panes render with the same options: a formula the author wrote as
 * `$x$` is still a formula in the translation, and the two panes disagreeing
 * about that would be worse than either choice on its own.
 */
export function buildReaderView(
  body: string,
  zhBody: string | null,
  slug: string,
  options: RenderOptions = {},
): ReaderView {
  // The pane travels with every call: both columns land in one document, so
  // ids and the links pointing at them are scoped to the column they are in.
  const render = (
    text: string,
    pane: Pane,
    extra: Pick<RenderOptions, "pullQuote"> = {},
  ): string => renderBlockHtml(text, slug, { ...options, ...extra, pane });
  // Taken from the renderer rather than re-derived from the source: what
  // carries an id is decided by the parser and the sanitizer between them, and
  // every attempt to answer it from the markdown got a different answer.
  const idsOf = (text: string | undefined, pane: Pane): string[] =>
    text === undefined
      ? []
      : renderBlock(text, slug, { ...options, pane }).anchorIds;
  const originalBlocks = splitBlocks(body);
  if (zhBody === null) {
    return {
      kind: "single",
      blocks: originalBlocks.map((b) => render(b.text, "original")),
      firstAnchors: {
        original: idsOf(originalBlocks[0]?.text, "original"),
        translation: [],
      },
    };
  }
  const zhBlocks = splitBlocks(zhBody);
  const firstAnchors = {
    original: idsOf(originalBlocks[0]?.text, "original"),
    translation: idsOf(zhBlocks[0]?.text, "translation"),
  };
  if (!checkAlignment(originalBlocks, zhBlocks).ok) {
    return {
      kind: "stacked",
      original: originalBlocks.map((b) => render(b.text, "original")),
      translation: zhBlocks.map((b) => render(b.text, "translation")),
      firstAnchors,
    };
  }
  return {
    kind: "paired",
    rows: originalBlocks.map((block, i) => {
      // The original decides for both panes: the translator is handed the
      // pull-quote mark with the rest of the quote and may drop or translate
      // it, and a row styled one way on the left and another on the right
      // would be worse than either.
      const pullQuote = isPullQuoteBlock(block.text);
      return {
        original: render(block.text, "original", { pullQuote }),
        translation: render(zhBlocks[i]?.text ?? "", "translation", {
          pullQuote,
        }),
      };
    }),
    firstAnchors,
  };
}

/**
 * The label over the original's column when the two sit side by side
 * (ADR 0057): the language's own name for itself — "ENGLISH", "FRANÇAIS",
 * "日本語" — capitalized where the script has capitals. Falls back to the
 * code itself, uppercased, for a tag `Intl` cannot name, and to "ORIGINAL"
 * for an article with no recorded language.
 */
export function languageLabel(lang: string | undefined): string {
  if (lang === undefined || lang === "") return "ORIGINAL";
  let name: string | undefined;
  try {
    name = new Intl.DisplayNames([lang], { type: "language" }).of(lang);
  } catch {
    name = undefined;
  }
  return (name === undefined || name === lang ? lang : name).toLocaleUpperCase(
    lang,
  );
}

/**
 * The articles either side of one in a list read newest first: `newer` the
 * one before it, `older` the one after. Both null when it is not in the list
 * at all — an unlisted article, which must not lead anywhere a list would not.
 */
export function neighbors<T>(
  items: readonly T[],
  isSelf: (item: T) => boolean,
): { newer: T | null; older: T | null } {
  const at = items.findIndex(isSelf);
  if (at === -1) return { newer: null, older: null };
  return { newer: items[at - 1] ?? null, older: items[at + 1] ?? null };
}
