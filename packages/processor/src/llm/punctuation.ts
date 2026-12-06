import { textRanges } from "@tiro/shared";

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
 * against about 3 of 640 under glm-5.2. Translations slip less often but
 * under both models: 137 of the vault's 46,448 Chinese blocks in December
 * 2026. A deterministic pass beats more prompt wording for the same reason
 * `simplifiedQuotes` exists: the prompt already asks for Chinese, and the
 * model still slips.
 *
 * Only marks that touch Chinese change, so the English that Chinese text
 * quotes keeps its own punctuation: `RSS, Atom 和 RDF`, `3:2`, `10:30` and
 * `1,000` are left alone. A space after a changed mark goes too, because
 * full-width punctuation carries its own spacing.
 *
 * For plain text. Markdown goes through `fullWidthProse`.
 */
export function fullWidthPunctuation(text: string): string {
  const toFull = (_: string, mark: string) => HALF_TO_FULL[mark] ?? mark;
  return text.replace(AFTER_CHINESE, toFull).replace(BEFORE_CHINESE, toFull);
}

/**
 * Translated Markdown with `fullWidthPunctuation` applied to its prose only.
 *
 * The parser's text nodes are the only safe places (`textRanges`). Outside
 * them a `:` or `!` can be syntax a reader never sees: the `[^1]:` that opens
 * a footnote, the `!` of an image, a link's destination, a code span, a
 * formula. Each node is changed on its own, so a mark alone in one, such as
 * the comma in `**粗体**,**更多**`, has no Chinese beside it and is left as it
 * is. That is the safe side to miss on.
 *
 * Changing punctuation inside a text node never changes the block's shape, so
 * the 1:1 alignment with `index.md` holds (invariant 4).
 */
export function fullWidthProse(markdown: string): string {
  const ranges = textRanges(markdown);
  if (ranges.length === 0) return markdown;
  let out = "";
  let at = 0;
  for (const { start, end } of ranges) {
    out += markdown.slice(at, start);
    out += fullWidthPunctuation(markdown.slice(start, end));
    at = end;
  }
  return out + markdown.slice(at);
}
