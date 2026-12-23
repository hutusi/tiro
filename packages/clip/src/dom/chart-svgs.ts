/** Charts drawn as `<svg>`: telling one from an icon, and its name. */

/**
 * How many painted labels make an `<svg>` a chart rather than a caption.
 *
 * Measured, not guessed: the seven charts on the article that prompted this
 * carry 17 to 31 `<text>` elements each. A label — a button, a badge, a
 * diagram's single annotation — carries one. Four is far above anything a
 * label plausibly reaches and far below the smallest real chart, so the rule
 * does not depend on where in that gap it sits.
 *
 * Counting `<text>` rather than `<text>, <tspan>` keeps it that way: a label
 * split across three `<tspan>`s is still one label.
 */
const SOUP_LABELS = 4;

/**
 * True when `svg` paints a chart's worth of labels. The one definition both
 * passes that act on a chart read, so they cannot disagree about what one is:
 * `keepScriptFiguresThroughReadability` describes each chart it finds a host
 * for (ADR 0044), and `dropChartSvgs` deletes whatever is left.
 */
export function isChartSvg(svg: Element): boolean {
  // An `<a>`'s SVG text is the link's only label. Deleting it leaves `[](…)`,
  // a link with no text — strictly worse than the soup this pass removes.
  if (svg.closest("a") !== null) return false;
  const labels = Array.from(svg.querySelectorAll("text")).filter(
    (node) => (node.textContent ?? "").trim() !== "",
  ).length;
  return labels >= SOUP_LABELS;
}

/** The charts in `root`, each once: an `<svg>` drawn inside another is part of
 * that one's drawing, not a chart of its own. */
export function chartSvgsIn(root: Element): Element[] {
  return Array.from(root.querySelectorAll("svg")).filter(
    (svg) => !svg.parentElement?.closest("svg") && isChartSvg(svg),
  );
}

/** What a chart says it shows: its `aria-label`, else its own `<title>` — the
 * name an `<svg>` gives itself. */
export function svgLabel(svg: Element): string {
  const title = Array.from(svg.children).find(
    (child) => child.tagName.toLowerCase() === "title",
  );
  return (
    (svg.getAttribute("aria-label") ?? "").trim() ||
    (title?.textContent ?? "")
  )
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Remove an `<svg>` that paints text, so a chart cannot arrive as glyph soup.
 *
 * Turndown has no rule for `<svg>` and does not call it a block, so it keeps
 * walking and emits every text node inside — in document order, with no
 * separators, because SVG lays its labels out by coordinate rather than by
 * flow. A scatter plot's axis ticks, series names and value labels come out as
 * one run: `0123Speedup on an NVIDIA H100 (×)Original implementationChromBPNet
 * (6M)2.1-kb DNA sequence…1.6×1.8×1.4×`. The site renders that as a body
 * paragraph and the processor sends it to the translator, which dutifully
 * translates it.
 *
 * Deleting is the last resort, not the first. Markdown has no element for a
 * chart, but a chart in a figure, or in a box holding nothing but it and its
 * chrome, is described before this runs — a link to it, its label and its
 * caption, and a picture of it when the reader captures one (ADR 0044). What
 * reaches this pass is a chart nothing could be said for, and the only
 * question left is whether its labels are published as prose. Lifting the
 * `<svg>` out as an asset is not the alternative it looks like: the chart that
 * prompted this fills its marks from `var(--chart-*)` tokens defined on an
 * ancestor, so it renders blank without its computed styles inlined.
 *
 * Three things keep this off text that is not debris. It reads `<text>`, the
 * only SVG element that paints glyphs, so `<title>` and `<desc>` — which are
 * accessibility labels — are never a reason to delete anything. It never
 * touches an `<svg>` inside a link, whose text is the link's label. And it
 * requires `SOUP_LABELS` of them, so a single painted label is left alone and
 * converts exactly as it does today; only a chart's worth of them is soup.
 *
 * Must run after `normalizeMath`, which replaces MathJax's rendered SVG with
 * its TeX. MathJax paints with `<path>`, so the scoping above spares it
 * anyway; the ordering is what makes that a guarantee instead of a
 * coincidence.
 */
export function dropChartSvgs(doc: Document): void {
  for (const svg of Array.from(doc.querySelectorAll("svg"))) {
    if (isChartSvg(svg)) svg.remove();
  }
}
