/** The figure a chart belongs to, and what can be said for it (ADR 0044). */

import { chartSvgsIn, svgLabel } from "./chart-svgs.ts";
import {
  CHART_CHROME,
  CHART_CHROME_ROLES,
  captionLine,
  captionLines,
  carriesMoreThanText,
  collapsed,
  figureLabel,
  holdsProse,
  isCaptionBox,
  joinedLabels,
  lineSeparator,
  readsAsProse,
  runText,
  settleLine,
  textBesideDrawings,
} from "./figure-text.ts";
import { breaksAreSafe, insideLink, isFoldableContent } from "./helpers.ts";
import { CODE_LANG_ATTR, MATH_ATTR } from "./markers.ts";
import { looksLikeLazyImage, readabilityRemoves } from "./readability-rules.ts";

/**
 * What a chart's layout is built from: the boxes, the lists a legend is written
 * as, and the inline elements a label is set in. A custom element — a chart
 * library's own tag — is one too.
 *
 * An allow-list, so a chart beside anything nobody has considered — a table, a
 * heading, a picture, a quotation — keeps converting exactly as it does today.
 */
const CHART_LAYOUT: ReadonlySet<string> = new Set([
  "DIV",
  "SPAN",
  "UL",
  "OL",
  "LI",
  "DL",
  "DT",
  "DD",
  "B",
  "STRONG",
  "I",
  "EM",
  "SMALL",
  "SUB",
  "SUP",
  "ABBR",
  "TIME",
  "MARK",
  "BDI",
  "BDO",
  "BR",
  "WBR",
]);

/** What a chart host comes to: what it shows, by the page's own words, and
 * its caption. */
interface ChartFigure {
  label: string;
  /** The elements the caption's lines are taken from, in reading order. */
  lines: Element[];
  /** Ids and anchor names no kept line carries, which a link may still point
   * at (`hostTargets`). Kept empty at the head of the caption, so such a link
   * lands on the block that stands for them. */
  targets: string[];
}

/**
 * What `host` comes to if the chart it holds is described rather than
 * deleted, or `null` to leave it converting exactly as it does today.
 * Changes nothing.
 *
 * Markdown cannot carry a chart, and the clip has always deleted one
 * (`dropChartSvgs`) rather than publish its labels as one run of glyphs — but
 * the chart's own words outside the `<svg>` were not deleted with it, so the
 * reader got its title, its legend and the tooltip a hover fills in, frozen on
 * whatever it last showed (`P25 / Fetches1 / Pushes2`), as paragraphs about a
 * picture that was not there (ADR 0044). So the inside of a chart host is read
 * as two kinds of thing:
 *
 * - **Prose is kept**, as the caption: every `<figcaption>`, every `<p>`, and a
 *   box of inline text longer than a label. A footnote under a chart saying
 *   what it measures is the article's.
 * - **Chrome is dropped**: controls, live readouts, anything Readability would
 *   have removed, swatches, and every run of text no longer than a label.
 *
 * Anything else — a picture, a table, a heading, a quotation, code, math, a
 * link outside the caption, an element nobody has considered — means the host
 * is not just a chart, and it is left alone.
 */
export function chartFigure(host: Element): ChartFigure | null {
  const charts = chartSvgsIn(host);
  if (charts.length === 0) return null;
  if (insideLink(host) || looksLikeLazyImage(host)) return null;
  const shown: Element[] = [];
  const pieces: Element[] = [];
  const read = (element: Element): boolean => {
    // A sentence loose beside a chart is the author's, and has no paragraph
    // to be carried in: leave the host as it is. Read whole, since a sentence
    // set across <b> and <em> is no sentence node by node.
    if (readsAsProse(collapsed(runText(element)))) return false;
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === child.TEXT_NODE) {
        // And one node of it alone, ahead of a label it runs into.
        if (readsAsProse(collapsed(child.textContent))) return false;
        continue;
      }
      if (child.nodeType !== child.ELEMENT_NODE) continue;
      const node = child as Element;
      const tag = node.tagName.toUpperCase();
      // Hidden or furniture: Readability would have removed it, chart and all.
      if (readabilityRemoves(node)) continue;
      if (charts.includes(node)) {
        shown.push(node);
        continue;
      }
      // A swatch, an icon, a play button's glyph.
      if (tag === "SVG") continue;
      // A script that loads from elsewhere fills a slot of its own: an embed.
      if (tag === "SCRIPT" && node.hasAttribute("src")) return false;
      if (CHART_CHROME.has(tag)) continue;
      if (
        CHART_CHROME_ROLES.has(node.getAttribute("role") ?? "") ||
        node.hasAttribute("aria-live")
      ) {
        continue;
      }
      if (
        node.hasAttribute(MATH_ATTR) ||
        node.hasAttribute(CODE_LANG_ATTR) ||
        looksLikeLazyImage(node)
      ) {
        return false;
      }
      if (tag === "FIGCAPTION") {
        pieces.push(node);
        continue;
      }
      // A paragraph of swatches is a legend: its words are series names. One
      // whose words are a sentence is a caption with an icon in it.
      if (tag === "P") {
        if (node.querySelector("svg") === null || holdsProse(node)) {
          pieces.push(node);
        }
        continue;
      }
      if (!CHART_LAYOUT.has(tag) && !tag.includes("-")) return false;
      if (isCaptionBox(node)) {
        pieces.push(node);
        continue;
      }
      if (!read(node)) return false;
    }
    return true;
  };
  if (!read(host) || shown.length === 0) return null;
  const label =
    figureLabel(host) ||
    joinedLabels([...new Set(shown.map(svgLabel).filter((l) => l !== ""))]);
  const said = new Set([label, ...shown.map(svgLabel)]);
  const doc = host.ownerDocument;
  const inCell = host.closest("td, th") !== null;
  const lines: Element[] = [];
  const settled: Element[] = [];
  for (const piece of pieces) {
    for (const source of captionLines(piece)) {
      // A line is rebuilt from its children, so its own attributes are not
      // there for Readability to read: one it would remove goes here, as
      // Readability would have removed it.
      if (readabilityRemoves(source)) continue;
      // Judged as it will be published, not as it stands: a line that is
      // only an icon is empty once the icon goes.
      const line = captionLine(doc, source, false);
      // A chart in a line is not a caption.
      if (!settleLine(line)) return null;
      const text = collapsed(line.textContent);
      // Empty, it would put two breaks together and end the block. Said once,
      // it only repeats what the link already says — unless a link or a
      // target inside it would go with it. Either way, a target in it stays
      // (`hostTargets`).
      if (text === "" || (said.has(text) && !carriesMoreThanText(line))) {
        continue;
      }
      lines.push(source);
      settled.push(line);
    }
  }
  // The caption as `chartCaption` will build it, checked whole: lines that
  // each hold together can still end the block beside one another.
  const composed = doc.createElement("span");
  for (const [index, line] of settled.entries()) {
    if (index > 0) composed.appendChild(lineSeparator(doc, inCell));
    composed.appendChild(line);
  }
  if (!isFoldableContent(composed) || !breaksAreSafe(composed)) return null;
  return { label, lines, targets: hostTargets(host, lines) };
}

/**
 * Tags Readability deletes whatever they hold — before reading
 * (`_prepDocument`, `_removeScripts`) or after (`_prepArticle`'s `_clean`). A
 * target inside one is gone from the article as main clips it too.
 */
const READABILITY_DELETES: ReadonlySet<string> = new Set([
  "SCRIPT",
  "NOSCRIPT",
  "STYLE",
  "OBJECT",
  "EMBED",
  "FOOTER",
  "LINK",
  "ASIDE",
  "IFRAME",
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "BUTTON",
]);

/**
 * Every id and anchor name in a chart's host that describing it would
 * otherwise take with it: what a link elsewhere in the article may point at.
 *
 * One rule for every element the chart pass drops — a caption piece set as
 * lines of its children, a line said once or left empty, a legend, a title —
 * rather than a rule for each, since each was found missing one at a time.
 * Left out: a target inside a kept line, which moves with it; one Readability
 * would have removed with what holds it, which main does not keep either; and
 * one inside a drawing, which the clip has never kept. A drawing's own id is
 * kept: a link to the chart now lands on what stands for it.
 */
function hostTargets(host: Element, lines: Element[]): string[] {
  const targets: string[] = [];
  for (const element of Array.from(host.querySelectorAll("[id], a[name]"))) {
    if (lines.some((line) => line.contains(element))) continue;
    let gone = false;
    for (
      let node: Element | null = element;
      node !== null && node !== host;
      node = node.parentElement
    ) {
      const tag = node.tagName.toUpperCase();
      if (
        readabilityRemoves(node) ||
        READABILITY_DELETES.has(tag) ||
        (tag === "SVG" && node !== element)
      ) {
        gone = true;
        break;
      }
    }
    if (gone) continue;
    for (const name of ["id", "name"]) {
      const value = element.getAttribute(name);
      if (value !== null && value !== "" && !targets.includes(value)) {
        targets.push(value);
      }
    }
  }
  return targets;
}

/**
 * How much an orphan chart's box may hold beside the drawing and still be the
 * chart's: GitHub's chart engine puts about 210 characters there — title,
 * subtitle, legend, the tooltip's rows — and Anthropic's scenario chart 75. A
 * box with more is the article around the chart.
 */
const ORPHAN_TEXT_MAX = 500;
const ORPHAN_PARAGRAPHS_MAX = 2;

/** What an orphan chart's box never holds outside a drawing: the article's own
 * structure, and anything that is content in its own right. */
const ORPHAN_BOUNDARY =
  "h1, h2, h3, h4, h5, h6, a[href], img, picture, video, audio, iframe, object, embed, canvas, table, pre, blockquote, ul, ol, dl, figure, form, hr";

/** True when `box` holds one chart and nothing but what goes with it. */
function holdsOneChart(box: Element): boolean {
  if (chartSvgsIn(box).length !== 1) return false;
  // Inside a drawing, an <a> or an <image> is part of the picture.
  const boundary = Array.from(box.querySelectorAll(ORPHAN_BOUNDARY));
  if (boundary.some((element) => element.closest("svg") === null)) {
    return false;
  }
  if (box.querySelectorAll("p").length > ORPHAN_PARAGRAPHS_MAX) return false;
  return collapsed(textBesideDrawings(box)).length <= ORPHAN_TEXT_MAX;
}

/**
 * The box a chart with no `<figure>` round it is drawn in, or `null` when
 * nothing can be told apart from the article (ADR 0044).
 *
 * A chart library mounts into the `<div>` the author left for it — GitHub's
 * blog renders into `<div id="gh-chart-…" class="ghchart">` — and fills it
 * with a title, a subtitle, a legend and a tooltip around the `<svg>`. With
 * no figure to say where the chart ends, the box is found by climbing:
 * through `<div>`s only, while the box holds this one chart, none of the
 * article's own structure, and no more words than a chart's chrome; the
 * outermost such box is the chart's. A `<section>`, an `<article>`, a
 * heading, a link, a list or a third paragraph is where the article begins.
 *
 * Reads structure, attributes and text only — never layout or style — so the
 * live page and its clone find the same boxes (`figureHosts`).
 */
function orphanChartHost(svg: Element): Element | null {
  let host: Element | null = null;
  for (
    let box = svg.parentElement;
    box !== null && box.tagName.toUpperCase() === "DIV";
    box = box.parentElement
  ) {
    if (!holdsOneChart(box)) break;
    host = box;
  }
  if (host === null) return null;
  // A box with nothing to say about its chart is not one to describe.
  const says =
    svgLabel(svg) !== "" ||
    figureLabel(host) !== "" ||
    host.querySelector("p") !== null;
  return says ? host : null;
}

/**
 * Every `<figure>` on the page, and every box an orphan chart is drawn in, in
 * document order: the list a capture names a figure by (ADR 0039, ADR 0044).
 *
 * The extension lists the live page's with this, and the clip its clone's, so
 * the two have to agree element for element — which is why it reads only
 * what `cloneNode` copies exactly: structure, attributes and text.
 */
export function figureHosts(doc: Document): Element[] {
  const orphans = new Set<Element>();
  for (const svg of chartSvgsIn(doc.documentElement)) {
    if (svg.closest("figure") !== null) continue;
    const host = orphanChartHost(svg);
    if (host !== null) orphans.add(host);
  }
  if (orphans.size === 0) return Array.from(doc.querySelectorAll("figure"));
  return Array.from(doc.querySelectorAll("figure, div")).filter(
    (element) =>
      element.tagName.toUpperCase() === "FIGURE" || orphans.has(element),
  );
}

/** Each of them with its place in that list. */
export function numberedFigures(doc: Document): Map<Element, number> {
  return new Map(figureHosts(doc).map((figure, index) => [figure, index]));
}

/**
 * The caption a described chart carries across Readability: one
 * `<figcaption>` of its lines, each moved rather than copied so a link, an id
 * and the marks inside it come along, behind an empty element for each target
 * no line carries. One block, which is what keeps `zh.md` aligned (ADR 0003):
 * lines are separated by a break, or by a space in a table cell, where a break
 * would end the row.
 */
export function chartCaption(
  doc: Document,
  chart: ChartFigure,
  inCell: boolean,
): Element | null {
  if (chart.lines.length === 0 && chart.targets.length === 0) return null;
  const caption = doc.createElement("figcaption");
  for (const id of chart.targets) {
    const target = doc.createElement("span");
    target.setAttribute("id", id);
    caption.appendChild(target);
  }
  for (const [index, source] of chart.lines.entries()) {
    if (index > 0) caption.appendChild(lineSeparator(doc, inCell));
    const line = captionLine(doc, source, true);
    const id = source.getAttribute("id");
    if (id !== null) line.setAttribute("id", id);
    settleLine(line);
    caption.appendChild(line);
  }
  return caption;
}
