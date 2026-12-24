/**
 * Page repairs that must happen **before** Readability runs.
 *
 * Two things are lost otherwise. Math: every renderer (KaTeX, MathJax,
 * LaTeXML) ships both a visual rendering and the original TeX, and Turndown
 * flattens the visual half into glyph soup — an arXiv paper once lost its
 * whole translation to a paragraph ending in a lone `=`, which markdown reads
 * as a setext heading (ADR 0003). And languages: Turndown only reads a fence's
 * language from a `language-*` class on the `<code>`, so every page that marks
 * it up some other way arrives as an unhighlightable bare fence.
 *
 * Both are fixed by rewriting the DOM into the shape the rest of the pipeline
 * already understands, rather than by teaching the pipeline every convention.
 * Readability has to see the result, not the original: it prunes low-text
 * subtrees, and a formula it drops cannot be recovered afterwards.
 */

import { markInDocumentAnchors, restoreFootnoteRefs } from "./dom/anchors.ts";
import { markAsides } from "./dom/asides.ts";
import { numberedFigures } from "./dom/chart-figures.ts";
import { dropChartSvgs } from "./dom/chart-svgs.ts";
import { recoverCodeBlocks } from "./dom/code-languages.ts";
import { declassifyCodeWrappers } from "./dom/code-wrappers.ts";
import { unwrapPictures } from "./dom/figures.ts";
import { clearLatexmlPlaceholderAlts } from "./dom/latexml.ts";
import {
  dropEmptyCitations,
  normalizeLinkTitles,
  stripRedundantListMarkers,
} from "./dom/links-and-lists.ts";
import { normalizeMath, unwrapEquationTables } from "./dom/math.ts";
import {
  clearMediaMarkers,
  markHiddenMediaBoxes,
  unwrapMediaWrappers,
} from "./dom/media-boxes.ts";
import { markPullQuotes } from "./dom/pull-quotes.ts";
import { retagFontsAsSpans, retagXArticleBlocks } from "./dom/retagging.ts";
import { keepScriptFiguresThroughReadability } from "./dom/script-figures.ts";
import { joinSplitArticleBodies } from "./dom/split-bodies.ts";
import {
  promoteTableHeaders,
  unhideGuessedHeaderTables,
} from "./dom/tables.ts";
import { keepVideosThroughReadability } from "./dom/videos.ts";

/** What a clip is told beyond the page itself. */
export interface ClipOptions {
  /**
   * Snapshots the reader captured (ADR 0039): a figure's index among the
   * page's figures and orphan charts (`figureHosts`), in document order as the
   * clip receives them, to the id of the picture to show it by.
   */
  snapshots?: ReadonlyMap<number, string>;
  /**
   * Whether to recover the article's lead Readability left out (ADR 0052).
   * On unless false. Off clips as before ADR 0052: what a regression check
   * compares against, and nothing the extension ever sets.
   */
  recoverLead?: boolean;
}

/**
 * Rewrite a *cloned* document in place. Never call this on the live page —
 * it removes and replaces nodes the user is looking at.
 *
 * Deliberately reports nothing about how much math it found. Whether the
 * article *has* math is a question about the HTML that survives Readability,
 * not about the page this saw, and answering it from here would let a formula
 * in a discarded sidebar set the flag (see markdown.ts).
 */
export function prepareForClipping(
  doc: Document,
  options: ClipOptions = {},
  numbered?: ReadonlyMap<Element, number>,
): void {
  // Before anything moves or removes one: a figure's index is its place among
  // the page's figures, and the boxes its orphan charts are drawn in, as they
  // arrived (`figureHosts`) — which is what the extension counts in the live
  // page it captures from. Moving an element keeps its identity, so
  // the map still finds it after `joinSplitArticleBodies`.
  // A caller that has changed the page already has numbered them first.
  const figures = numbered ?? numberedFigures(doc);
  // Before anything moves a box: `joinSplitArticleBodies` can carry a
  // `media-column` out of a `<section class="d-none">` into a visible body,
  // and the last pass below would no longer see what hid it.
  clearMediaMarkers(doc);
  markHiddenMediaBoxes(doc);
  // First, and order-independent: it changes no structure, only a tag name the
  // passes below have no opinion about.
  retagFontsAsSpans(doc);
  // The same kind of change, and as early, for the same reason.
  retagXArticleBlocks(doc);
  // Early: it only moves whole blocks, and every pass below should see the
  // article as the one body it is.
  joinSplitArticleBodies(doc);
  // After the join, which refuses to close up over a blockquote but not over
  // an aside: a pull quote marked first would leave a split body in halves
  // that it joins today.
  markPullQuotes(doc);
  // After the pull quotes, which leave the asides they keep as <div>s.
  markAsides(doc);
  normalizeLinkTitles(doc);
  unwrapEquationTables(doc);
  normalizeMath(doc);
  recoverCodeBlocks(doc);
  // After recoverCodeBlocks, which reads a language from these same containers;
  // the other order trades a dropped block for a bare fence.
  declassifyCodeWrappers(doc);
  stripRedundantListMarkers(doc);
  unwrapPictures(doc);
  clearLatexmlPlaceholderAlts(doc);
  dropEmptyCitations(doc);
  keepVideosThroughReadability(doc);
  // After unwrapPictures and the math and code recovery, so an image, a formula
  // or a fence is already there to rule a figure out; before dropChartSvgs,
  // which would empty a chart's figure into one this mistakes for a shell; and
  // before markInDocumentAnchors, so a link to the figure marks what survives.
  keepScriptFiguresThroughReadability(
    doc,
    figures,
    options.snapshots ?? new Map(),
  );
  // After normalizeMath, so a MathJax formula has already become its TeX
  // marker rather than an <svg> this could delete.
  dropChartSvgs(doc);
  unhideGuessedHeaderTables(doc);
  unwrapMediaWrappers(doc);
  // Last: `unwrapEquationTables` and `recoverCodeBlocks` delete whole tables
  // (LaTeXML equations, Chroma line-number gutters). Promoting headers first
  // would rewrite the very cells they select on — `td.lntd` becomes a `<th>`
  // and the code block stays a table.
  promoteTableHeaders(doc);
  // Before the anchor marking below, which is the whole point of the ordering:
  // the link this restores is both a reference that pass has to count and the
  // target it has to mark.
  restoreFootnoteRefs(doc);
  // Last: a separate pass over the finished DOM, for the reason
  // `markCodeLanguages` gives — everything above may move or replace the very
  // elements a link points at, and the marker has to land on what survives.
  markInDocumentAnchors(doc);
  // Again, last, so it also reads the classes and ancestors Readability will
  // be handed. A box hidden at either point stays hidden.
  markHiddenMediaBoxes(doc);
}
