/** Hiding formulas and nested code from the translator behind tokens it has no
 * reason to touch, and putting them back. */

import { codeRanges, mathRanges } from "@tiro/shared";

/**
 * Opaque and markdown-inert, and deliberately unlike the batch protocol's
 * `<<<TIRO_BLOCK_n>>>` so the two can never be confused for one another.
 *
 * Zero-padded to a fixed width so no token can ever be a prefix of another.
 * Unpadded, `TIROMATH1` is a prefix of `TIROMATH10`, so the uniqueness check
 * in `unmaskSpans` saw a duplicate and reverted the block — every paragraph
 * with eleven or more formulas silently stayed in English, which in dense
 * mathematical prose is a common paragraph rather than a rare one.
 */
const TOKEN_DIGITS = 4;
const MAX_MASKED = 10 ** TOKEN_DIGITS;
export const MATH_TOKEN = (i: number) =>
  `TIROMATH${String(i).padStart(TOKEN_DIGITS, "0")}`;
export const CODE_TOKEN = (i: number) =>
  `TIROCODE${String(i).padStart(TOKEN_DIGITS, "0")}`;

/**
 * Replace every code block nested in this one with a token.
 *
 * A top-level code block is verbatim and never sent. One inside a list item or
 * a blockquote travels with the prose around it — every comment of a Hacker
 * News thread is a blockquote (ADR 0038) — and a model asked to translate the
 * block translates the code's comments, strips tags it takes for markup, and
 * breaks the fence. The block is still a blockquote afterwards, so nothing
 * structural notices. The span replaced runs from the opening fence to the
 * closing one, container markers included, so putting it back restores the
 * lines exactly as they were.
 */
export function maskCode(text: string): { masked: string; spans: string[] } {
  const ranges = codeRanges(text).sort((a, b) => a.start - b.start);
  if (ranges.length === 0 || ranges.length > MAX_MASKED) {
    return { masked: text, spans: [] };
  }
  let masked = "";
  let cursor = 0;
  const spans: string[] = [];
  for (const range of ranges) {
    masked += text.slice(cursor, range.start) + CODE_TOKEN(spans.length);
    spans.push(text.slice(range.start, range.end));
    cursor = range.end;
  }
  return { masked: masked + text.slice(cursor), spans };
}

/**
 * Replace every inline formula with a token.
 *
 * The prompt asking the model to leave LaTeX alone was the only thing
 * protecting it, and a mangled formula passes every structural gate: the block
 * still parses as a paragraph, so alignment is satisfied and wrong mathematics
 * publishes silently. Backslashes and braces are exactly what a translation
 * pass rewrites. The model cannot mangle what it never sees.
 */
export function maskMath(text: string, singleDollar: boolean) {
  // Only closed fences: an unclosed `$$` is prose (see normalizeBlockMath),
  // and hiding it from the model would leave that text untranslated.
  const ranges = mathRanges(text, { singleDollar })
    .filter((r) => r.terminated)
    .sort((a, b) => a.start - b.start);
  // Beyond the token width the padding stops guaranteeing distinct tokens.
  // Leaving such a block unmasked is the safe direction: it falls back to the
  // protection that existed before, rather than to a wrong substitution.
  if (ranges.length === 0 || ranges.length > MAX_MASKED) {
    return { masked: text, formulas: [] };
  }
  let masked = "";
  let cursor = 0;
  const formulas: string[] = [];
  for (const range of ranges) {
    masked += text.slice(cursor, range.start) + MATH_TOKEN(formulas.length);
    formulas.push(text.slice(range.start, range.end));
    cursor = range.end;
  }
  return { masked: masked + text.slice(cursor), formulas };
}

/**
 * Put the masked formulas or code back. Returns null when the tokens did not
 * survive — the caller then keeps the original block, so a model that mangled
 * a token costs one untranslated paragraph rather than one wrong formula or
 * one rewritten program.
 */
export function unmaskSpans(
  text: string,
  spans: readonly string[],
  tokenFor: (i: number) => string,
): string | null {
  let out = text;
  for (let i = 0; i < spans.length; i += 1) {
    const token = tokenFor(i);
    const first = out.indexOf(token);
    if (first === -1 || out.indexOf(token, first + token.length) !== -1) {
      return null; // dropped, or duplicated into a second span
    }
    // A callback, never the string: `$$`, `$&`, `` $` `` and `$'` are all
    // replacement syntax, and all of them occur in LaTeX. Passing the formula
    // directly restored `$$O(n)$$` as `$O(n)$`, and `$a$&$b$` as
    // `$aTIROMATH0000$b$` — the token put back into the text by `$&`.
    out = out.replace(token, () => spans[i] ?? "");
  }
  return out;
}
