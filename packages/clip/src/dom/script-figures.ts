/** Figures a page draws with script, kept as a described link (ADR 0039). */

import { normalizeUrl, SNAPSHOT_ID, snapshotAssetName } from "@tiro/shared";
import { chartCaption, chartFigure, figureHosts } from "./chart-figures.ts";
import { carriesMoreThanText, figureLabel } from "./figure-text.ts";
import { captionSource, insideLink, retagged } from "./helpers.ts";
import {
  ANCHOR_ATTR,
  ANCHOR_ID,
  CODE_LANG_ATTR,
  FIGURE_ATTR,
  MATH_ATTR,
  TAB_ATTR,
} from "./markers.ts";
import { FIGURE_LABEL, KEEP_MARK } from "./placeholders.ts";
import {
  looksLikeLazyImage,
  pageHides,
  readabilityHides,
} from "./readability-rules.ts";

/**
 * The snapshot a marked figure is shown by, as a bare id (`SNAPSHOT_ID`). Never
 * the file name: Readability turns any attribute on a `<figure>` whose value
 * looks like an image address into an `<img>` (`_fixLazyImages`), and
 * `<id>.webp` does.
 */
const SNAPSHOT_ATTR = "data-tiro-snapshot";

/**
 * A described chart's label, on the text that keeps it through Readability
 * (ADR 0044). A chart's name is on its `<svg>`, which is gone by the time
 * `scriptFiguresIn` looks, and it cannot ride on the `<figure>`: Readability
 * reads every attribute there for an image address (`_fixLazyImages`).
 */
const FIGURE_LABEL_ATTR = "data-tiro-label";

/**
 * What a drawn figure's slot holds before its script runs — the empty
 * containers it fills, and the scripts and styles that fill them — and the
 * canvas it draws into once it has.
 *
 * An allow-list, the direction every repair here takes: the open web puts
 * quotes, code, noscript images and charts in `<figure>`, and an element nobody
 * has considered leaves the figure converting exactly as it does today.
 */
const FIGURE_SLOT: ReadonlySet<string> = new Set([
  "DIV",
  "SPAN",
  "CANVAS",
  "SCRIPT",
  "STYLE",
]);

/**
 * What a drawn figure lays over and under its canvas: labels, narration, and
 * the controls that step it. Allowed only beside a canvas, which is what shows
 * them to be chrome — a button does nothing in markdown, and a label points at
 * a picture the clip does not have.
 */
const FIGURE_CHROME: ReadonlySet<string> = new Set([
  "BUTTON",
  "INPUT",
  "LABEL",
  "SELECT",
  "OPTION",
  "OPTGROUP",
  "OUTPUT",
  "METER",
  "PROGRESS",
  "BR",
  "B",
  "STRONG",
  "I",
  "EM",
  "SMALL",
  "KBD",
  "SUB",
  "SUP",
]);

/** A figure's caption: a `<figcaption>` that is its direct child. */
function directCaption(figure: Element): Element | null {
  for (const child of Array.from(figure.children)) {
    if (child.tagName.toUpperCase() === "FIGCAPTION") return child;
  }
  return null;
}

/** Text outside the caption, scripts and styles — what the figure says in
 * markup rather than in pixels. */
function slotText(node: Node, caption: Element | null): string {
  let text = "";
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === child.TEXT_NODE) {
      text += child.textContent ?? "";
      continue;
    }
    if (child.nodeType !== child.ELEMENT_NODE || child === caption) continue;
    const tag = (child as Element).tagName.toUpperCase();
    if (tag === "SCRIPT" || tag === "STYLE") continue;
    text += slotText(child, caption);
  }
  return text;
}

/**
 * True when `figure` is one the page draws with script: a `<figure>` holding
 * nothing but empty containers, or a `<canvas>` and the chrome around it, and
 * at most a caption.
 *
 * Such a figure is lost whole today. Before its script runs it is an empty
 * `<div>`, which Readability turns into a `<p>` and deletes; after, it is a
 * canvas Turndown has no rule for, beside overlay labels and narration that
 * reach the article as stray paragraphs. Only its caption survives, as prose
 * describing a picture that is not there.
 *
 * Deliberately narrow, because the cost of a wrong answer is a real figure
 * replaced by a link: a lone `<figure><figcaption>` pull-quote has no slot, a
 * chart drawn as `<svg>` has an element this does not allow, and a figure with
 * text of its own outside the caption is saying something. Bare canvases with
 * no `<figure>` around them, `[role=figure]`, and a caption reached through
 * `aria-labelledby` are left for when a page needs them.
 */
function isScriptDrawnFigure(figure: Element): boolean {
  if (insideLink(figure)) return false;
  if (looksLikeLazyImage(figure)) return false;
  const caption = directCaption(figure);
  // A second caption, or one nested deeper, is a figure this cannot describe
  // as one block.
  if (
    figure.querySelectorAll("figcaption").length !== (caption === null ? 0 : 1)
  ) {
    return false;
  }
  const slot = Array.from(figure.querySelectorAll("*")).filter(
    (element) => caption === null || !caption.contains(element),
  );
  if (slot.length === 0) return false;
  const drawn = slot.some(
    (element) => element.tagName.toUpperCase() === "CANVAS",
  );
  for (const element of slot) {
    if (looksLikeLazyImage(element)) return false;
    if (
      element.hasAttribute(MATH_ATTR) ||
      element.hasAttribute(CODE_LANG_ATTR)
    ) {
      return false;
    }
    // A leader line drawn over the canvas. An `<svg>` with no canvas beside it
    // is a chart or a diagram of its own, which is not this pass's to replace.
    const svg = element.closest("svg");
    if (svg !== null && figure.contains(svg)) {
      if (drawn) continue;
      return false;
    }
    const tag = element.tagName.toUpperCase();
    // A script that loads from elsewhere is a third-party embed filling its
    // own slot — a podcast player, a gist, a tweet — not a figure the page
    // draws. The corpus has one: Buzzsprout's player, an empty <div> beside a
    // <script src> and a caption telling the reader where to click.
    if (tag === "SCRIPT" && element.hasAttribute("src")) return false;
    if (FIGURE_SLOT.has(tag)) continue;
    if (drawn && FIGURE_CHROME.has(tag)) continue;
    return false;
  }
  // Text beside a canvas is its labels and narration. Text with no canvas is
  // the figure saying something in markup, and that is content.
  if (!drawn && slotText(figure, caption).trim() !== "") return false;
  // A figure that shows nothing is not one to describe. Readability drops what
  // it hides, but only once this pass has emptied the slot it would have read.
  const shown = Array.from(figure.children).filter(
    (child) => child !== caption,
  );
  if (shown.every((child) => readabilityHides(child))) return false;
  const captioned = (caption?.textContent ?? "").trim() !== "";
  return figureLabel(figure) !== "" || captioned || drawn;
}

/**
 * Give every figure a page draws with script text of its own, so Readability
 * keeps it until `scriptFiguresIn` can say what it was.
 *
 * Its slot — the empty shell, or the canvas and its overlays — is replaced by a
 * `<span>` holding the figure's label between `KEEP_MARK`s. A `<span>` rather
 * than the bare text `keepVideosThroughReadability` uses, because a figure
 * Readability renames to `<div>` then faces `_cleanConditionally`, which counts
 * only text inside SPAN, P, DIV and their kind: bare text measures zero, and a
 * figure with no image and no text density is deleted.
 *
 * Only children change. The figure keeps every attribute, so Readability's
 * hidden, furniture and byline verdicts on it still stand — the hazard ADR 0011
 * recorded for any pass that runs before extraction.
 *
 * A figure holding a chart drawn as `<svg>` is kept the same way (ADR 0044),
 * its caption built from the prose around the chart (`chartFigure`): a figure
 * the page draws on a canvas is still read as ADR 0039 reads it, and a chart
 * this cannot describe is left for `dropChartSvgs`. So is the box an orphan
 * chart is drawn in, which then becomes a `<figure>` itself, every attribute
 * kept: left a `<div>` holding one `<span>`, Readability would replace it
 * with a paragraph of its own and the marker would be lost with it.
 */
export function keepScriptFiguresThroughReadability(
  doc: Document,
  figures: ReadonlyMap<Element, number>,
  snapshots: ReadonlyMap<number, string>,
): void {
  // Page-authored markers go first, as in every marker pass. A
  // page that wrote its own snapshot id could otherwise point the article at
  // any file in its assets.
  for (const attr of [FIGURE_ATTR, SNAPSHOT_ATTR, FIGURE_LABEL_ATTR]) {
    for (const stale of Array.from(doc.querySelectorAll(`[${attr}]`))) {
      stale.removeAttribute(attr);
    }
  }
  for (const figure of figureHosts(doc)) {
    const index = figures.get(figure);
    const snapshot = index === undefined ? undefined : snapshots.get(index);
    // A figure the reader captured qualified when the capture was offered,
    // and its markup has changed since — the capture scrolled it into view,
    // and its script drew it. The picture of it is what they asked for.
    const captured =
      snapshot !== undefined &&
      SNAPSHOT_ID.test(snapshot) &&
      !insideLink(figure);
    const orphan = figure.tagName.toUpperCase() !== "FIGURE";
    // A box is renamed only if Readability's verdict on it cannot change with
    // its tag. A class that hides it — Tailwind's `hidden` — reaches
    // Readability only as weight, which it weighs on a <div> and never on a
    // <figure>, so a renamed hidden box would be published.
    if (orphan && pageHides(figure)) continue;
    const drawn = !orphan && isScriptDrawnFigure(figure);
    const chart = drawn ? null : chartFigure(figure);
    // An orphan chart's box is a figure only while it can be described.
    if (chart === null && (orphan || (!captured && !drawn))) continue;
    const caption =
      chart === null
        ? directCaption(figure)
        : chartCaption(doc, chart, figure.closest("td, th") !== null);
    for (const child of Array.from(figure.childNodes)) {
      if (child !== caption) figure.removeChild(child);
    }
    const label = chart?.label ?? figureLabel(figure);
    const keep = doc.createElement("span");
    keep.textContent = `${KEEP_MARK}${label || FIGURE_LABEL}${KEEP_MARK}`;
    if (chart !== null && label !== "") {
      keep.setAttribute(FIGURE_LABEL_ATTR, label);
    }
    figure.insertBefore(keep, caption?.parentNode === figure ? caption : null);
    if (caption !== null && caption.parentNode !== figure) {
      figure.appendChild(caption);
    }
    figure.setAttribute(FIGURE_ATTR, index === undefined ? "" : String(index));
    if (captured) figure.setAttribute(SNAPSHOT_ATTR, snapshot);
    if (orphan) retagged(figure, "figure", doc);
  }
}

/** The label `keepScriptFiguresThroughReadability` carried for a described
 * chart, or `null` when the figure's own attributes say what it is. */
function keptLabel(figure: Element): string | null {
  return (
    figure
      .querySelector(`[${FIGURE_LABEL_ATTR}]`)
      ?.getAttribute(FIGURE_LABEL_ATTR) ?? null
  );
}

/**
 * Where a figure's link points: the page as the article records it — tracking
 * parameters gone — and the figure itself when it has an id to go to.
 */
function figureHref(pageUrl: string, id: string): string | null {
  let page: string;
  try {
    page = normalizeUrl(pageUrl);
  } catch {
    return null;
  }
  if (!/^https?:/i.test(page)) return null;
  return ANCHOR_ID.test(id) ? `${page}#${id}` : page;
}

/** What `scriptFiguresIn` made of the figures it found. */
export interface ScriptFigures {
  html: string;
  /** Each figure that reached the article, by its index among the page's
   * figures — the ones a capture can be offered for. */
  figures: number[];
  /** The snapshots the article now shows, by id, each once. */
  snapshots: string[];
}

/**
 * Turn every figure `keepScriptFiguresThroughReadability` marked into a
 * paragraph markdown can carry: a link back to the page, the page's own
 * description of the figure, and its caption —
 * `[Interactive figure](page): label` then the caption on the next line.
 *
 * Markdown cannot hold the figure, and the site runs no publisher script, so
 * what the reader is owed is that there *was* a figure, what the author said it
 * shows, and the way to it. The paragraph is prose, so it is translated as
 * prose, and it is one block, which is what keeps `zh.md` aligned (ADR 0003).
 *
 * A figure the reader captured is shown by its snapshot instead —
 * `[![label](./assets/<id>.webp)](page)` and its caption — the shape the fold
 * builds for an image, which the processor leaves alone and the site renders
 * as a figure (ADR 0039). The relative path is written here, after
 * Readability, which would have made it absolute against the page.
 *
 * Built here rather than left to `foldFiguresIn`, which needs an image to fold
 * a caption beside and would also miss a figure Readability renamed to a
 * `<div>`. Runs before `placeAnchorsIn`, which places the anchor carried over
 * to the paragraph.
 */
export function scriptFiguresIn(
  html: string,
  doc: Document,
  pageUrl: string,
): ScriptFigures {
  const scratch = doc.implementation.createHTMLDocument("");
  scratch.body.innerHTML = html;
  const figures: number[] = [];
  const snapshots: string[] = [];
  for (const figure of Array.from(
    scratch.querySelectorAll(`[${FIGURE_ATTR}]`),
  )) {
    const index = Number(figure.getAttribute(FIGURE_ATTR));
    if (figure.getAttribute(FIGURE_ATTR) !== "" && Number.isInteger(index)) {
      figures.push(index);
    }
    const snapshot = figure.getAttribute(SNAPSHOT_ATTR) ?? "";
    const captured = SNAPSHOT_ID.test(snapshot);
    const label = keptLabel(figure) ?? figureLabel(figure);
    const caption = directCaption(figure);
    const captionText = (caption?.textContent ?? "")
      .replace(/\s+/g, " ")
      .trim();
    const source =
      caption !== null && captionText !== "" ? captionSource(caption) : null;
    const paragraph = scratch.createElement("p");
    const href = figureHref(pageUrl, figure.getAttribute("id") ?? "");
    const link = scratch.createElement(href === null ? "span" : "a");
    if (href !== null) link.setAttribute("href", href);
    if (captured) {
      const image = scratch.createElement("img");
      image.setAttribute("src", `./assets/${snapshotAssetName(snapshot)}`);
      image.setAttribute("alt", label || FIGURE_LABEL);
      // Unlinked, an image is the paragraph's first child itself — what the
      // fold and the site both read as a picture.
      if (href === null) paragraph.appendChild(image);
      else link.appendChild(image);
      // Each file once: two figures can show one picture.
      if (!snapshots.includes(snapshot)) snapshots.push(snapshot);
    } else {
      link.textContent = FIGURE_LABEL;
    }
    if (link.firstChild !== null) paragraph.appendChild(link);
    // A table row is one line of markdown, and a break would end it.
    const separator = (): Node =>
      figure.closest("td, th") === null
        ? scratch.createElement("br")
        : scratch.createTextNode(" ");
    let captionUsed = captionText === "";
    if (captured) {
      // The picture shows the figure, so the words under it are the caption —
      // or, with none, the page's description, which would otherwise be left
      // in alt text no reader sees.
      if (source !== null) {
        paragraph.appendChild(separator());
        while (source.firstChild !== null) {
          paragraph.appendChild(source.firstChild);
        }
        captionUsed = true;
      } else if (captionText === "" && label !== "") {
        paragraph.appendChild(separator());
        paragraph.appendChild(scratch.createTextNode(label));
      }
    } else if (label !== "") {
      paragraph.appendChild(scratch.createTextNode(`: ${label}`));
      // A caption that only repeats the label is said once — unless it
      // carries a link or a target, which saying it once would lose.
      if (
        captionText === label &&
        (caption === null || !carriesMoreThanText(caption))
      ) {
        captionUsed = true;
      } else if (source !== null) {
        paragraph.appendChild(separator());
        while (source.firstChild !== null) {
          paragraph.appendChild(source.firstChild);
        }
        captionUsed = true;
      }
    } else if (source !== null) {
      paragraph.appendChild(scratch.createTextNode(": "));
      while (source.firstChild !== null) {
        paragraph.appendChild(source.firstChild);
      }
      captionUsed = true;
    }
    // The figure's anchor, and its caption's, go where the text now is.
    const anchors = [figure, caption]
      .map((element) => element?.getAttribute(ANCHOR_ATTR) ?? "")
      .filter((value) => value !== "");
    // A caption said once, or with no words, is dropped, but a target in it
    // is still the end of a link: it goes where the text now is.
    if (captionUsed && caption !== null) {
      for (const left of Array.from(
        caption.querySelectorAll(`[${ANCHOR_ATTR}]`),
      )) {
        anchors.push(left.getAttribute(ANCHOR_ATTR) ?? "");
      }
    }
    if (anchors.length > 0) {
      paragraph.setAttribute(ANCHOR_ATTR, anchors.join(" "));
    }
    // And the tab it is in, for what is named after this (ADR 0059).
    const tab = figure.getAttribute(TAB_ATTR);
    if (tab !== null) paragraph.setAttribute(TAB_ATTR, tab);
    figure.replaceWith(paragraph);
    // A caption a paragraph cannot absorb is kept as its own block rather than
    // dropped: losing content off the page is worse than a loose caption.
    if (!captionUsed && caption !== null) paragraph.after(caption);
  }
  return { html: scratch.body.innerHTML, figures, snapshots };
}
