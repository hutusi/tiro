/** The words around a drawn figure: which are its caption or label, which are
 * controls, and which are the article's prose. */

import { isChartSvg } from "./chart-svgs.ts";
import { isFoldableContent, meaningfulChildren } from "./helpers.ts";
import { ANCHOR_ATTR } from "./markers.ts";
import { readabilityRemoves } from "./readability-rules.ts";

/** The page's own description of a figure: `aria-label`, else `title` — the
 * order `videosAsPostersIn` reads a video's. */
export function figureLabel(figure: Element): string {
  return (
    figure.getAttribute("aria-label") ??
    figure.getAttribute("title") ??
    ""
  )
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * How long a run of text a chart's chrome may hold: a title, a tick, a legend
 * entry, a panel's heading, a tooltip's row. Measured on the vault's charts,
 * where the longest label is 39 characters ("8 generated families · 20–30
 * items each").
 */
const LABEL_MAX = 80;

/**
 * True when `text` reads as something somebody wrote rather than a label:
 * longer than any label, or words ending the way a sentence ends. Length alone
 * is not enough — "Sales rose in every region this quarter." is shorter than
 * the limit and is the article's — while no label measured ends in a full
 * stop: "Accuracy vs Cost", "Fetches", "1,200 items · ECE 0.031".
 *
 * A Latin full stop needs a space before it as well, so that "approx." or
 * "Fig." stays a label. Chinese and Japanese write no spaces at all, and
 * their full-width stops end only sentences: "所有地区的销售额均有所增长。" is
 * prose without one.
 */
export function readsAsProse(text: string): boolean {
  return (
    text.length > LABEL_MAX ||
    /[。！？][”’"')\]）」』]*$/.test(text) ||
    (/\s/.test(text) && /[.!?][”’"')\]]*$/.test(text))
  );
}

/**
 * Inline elements a sentence is set across: `Sales exclude <strong>returns
 * </strong>.` and `<span>Sales rose</span> sharply.` are each one sentence in
 * several nodes, and no one of them reads as one.
 */
const SENTENCE_INLINE: ReadonlySet<string> = new Set([
  "SPAN",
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
]);

/**
 * The words set directly in `element`, run together as a reader meets them:
 * its own text and the inline elements around it — less what is chrome, a
 * drawing, or a box of words that is a caption line of its own. The run a
 * sentence would be.
 */
export function runText(element: Element): string {
  let text = "";
  for (const child of Array.from(element.childNodes)) {
    if (child.nodeType === child.TEXT_NODE) {
      text += child.textContent ?? "";
      continue;
    }
    if (child.nodeType !== child.ELEMENT_NODE) continue;
    const node = child as Element;
    if (
      !SENTENCE_INLINE.has(node.tagName.toUpperCase()) ||
      isChartChrome(node) ||
      isCaptionBox(node)
    ) {
      continue;
    }
    text += runText(node);
  }
  return text;
}

/**
 * True when `element` holds a sentence outside its drawings: all its words
 * together read as prose, or one run of them does on its own. Together,
 * because a sentence set in several elements reads as one only whole; and
 * length counts there too, since a legend long enough to pass for prose is
 * published as it is today, while a sentence taken for a legend is lost.
 */
export function holdsProse(element: Element): boolean {
  return (
    readsAsProse(collapsed(textBesideDrawings(element))) ||
    holdsProseRun(element)
  );
}

function holdsProseRun(element: Element): boolean {
  for (const child of Array.from(element.childNodes)) {
    if (child.nodeType === child.TEXT_NODE) {
      if (readsAsProse(collapsed(child.textContent))) return true;
    } else if (
      child.nodeType === child.ELEMENT_NODE &&
      (child as Element).tagName.toUpperCase() !== "SVG" &&
      holdsProseRun(child as Element)
    ) {
      return true;
    }
  }
  return false;
}

/** True when `element` carries more than words: a link, or an id or name
 * something may point at. Saying such a line once would lose what it carries. */
export function carriesMoreThanText(element: Element): boolean {
  return (
    element.querySelector(`a[href], a[name], [id], [${ANCHOR_ATTR}]`) !== null
  );
}

/**
 * Settle one caption line as the article would have it, for a paragraph to
 * hold. A line is rebuilt from its children, out of Readability's sight, so
 * this does what reading it in place would have:
 *
 * - **What Readability strips before reading goes first**: scripts, styles
 *   and `<noscript>`, whose text is code and markup rather than words.
 * - **What Readability would remove goes** — hidden, or named or cast as
 *   furniture — at any depth.
 * - **An icon goes**, as everywhere else in a chart's host.
 * - **A drawing inside a link is that link's label** — `<a><svg><text>Source
 *   data</text></svg></a>` — and becomes the words Turndown would have read
 *   out of it. After the first step, so a label the page hid stays hidden.
 * - **Breaks at either end go**: the line beside it brings its own, and two
 *   together end the block.
 *
 * False when the line holds a chart, which is no caption.
 */
export function settleLine(line: Element): boolean {
  for (const code of Array.from(
    line.querySelectorAll("script, style, noscript"),
  )) {
    code.remove();
  }
  for (const element of Array.from(line.querySelectorAll("*"))) {
    if (line.contains(element) && readabilityRemoves(element)) element.remove();
  }
  const drawings = Array.from(line.querySelectorAll("svg"));
  if (drawings.some(isChartSvg)) return false;
  for (const svg of drawings) {
    // Inside one already settled.
    if (!line.contains(svg)) continue;
    if (svg.closest("a") === null) svg.remove();
    else svg.replaceWith(collapsed(svg.textContent));
  }
  const blank = (node: ChildNode | null): node is ChildNode =>
    node !== null &&
    (node.nodeName === "BR" ||
      (node.nodeType === node.TEXT_NODE && collapsed(node.textContent) === ""));
  while (blank(line.firstChild)) line.firstChild.remove();
  while (blank(line.lastChild)) line.lastChild.remove();
  return true;
}

/** `source`'s children, moved into a `<span>` and settled: one caption line. */
export function captionLine(
  doc: Document,
  source: Element,
  move: boolean,
): Element {
  const line = doc.createElement("span");
  if (move) {
    while (source.firstChild !== null) line.appendChild(source.firstChild);
  } else {
    for (const child of Array.from(source.childNodes)) {
      line.appendChild(child.cloneNode(true));
    }
  }
  return line;
}

/** What draws or works a chart rather than describing it: controls, the
 * furniture Readability deletes anyway, and what a page runs. */
export const CHART_CHROME: ReadonlySet<string> = new Set([
  "BUTTON",
  "INPUT",
  "SELECT",
  "TEXTAREA",
  "LABEL",
  "OPTION",
  "OPTGROUP",
  "DATALIST",
  "OUTPUT",
  "METER",
  "PROGRESS",
  "NAV",
  "FORM",
  "FIELDSET",
  "FOOTER",
  "ASIDE",
  "SCRIPT",
  "STYLE",
  "TEMPLATE",
]);

/** Roles that make an element a control or a live readout — a tab bar, a
 * toolbar of presets, the tooltip a hover fills in — whatever its tag. */
export const CHART_CHROME_ROLES: ReadonlySet<string> = new Set([
  "button",
  "tab",
  "tablist",
  "toolbar",
  "group",
  "radiogroup",
  "slider",
  "switch",
  "menu",
  "menubar",
  "status",
  "tooltip",
  "alert",
  "log",
  "timer",
  "marquee",
  "navigation",
  "complementary",
  "dialog",
  "alertdialog",
]);

/** True when `node` is a chart's chrome: a control, a live readout, or what
 * Readability would have removed. */
function isChartChrome(node: Element): boolean {
  return (
    readabilityRemoves(node) ||
    CHART_CHROME.has(node.tagName.toUpperCase()) ||
    CHART_CHROME_ROLES.has(node.getAttribute("role") ?? "") ||
    node.hasAttribute("aria-live")
  );
}

/** True when `node` is a box of words a caption line is taken from: prose,
 * set in nothing a paragraph cannot hold. */
export function isCaptionBox(node: Element): boolean {
  const tag = node.tagName.toUpperCase();
  return (
    (tag === "DIV" || tag === "SPAN") &&
    readsAsProse(collapsed(node.textContent)) &&
    isFoldableContent(node)
  );
}

/** Text with its whitespace collapsed, as a reader sees it. */
export function collapsed(text: string | null): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * The lines one caption piece is set as. A title and its subtitle are often
 * two boxes the stylesheet stacks — Anthropic's `Terminal-Bench 4.0` over
 * `Accuracy vs Cost` — and run together as one line they read as one word.
 */
export function captionLines(piece: Element): Element[] {
  const children = meaningfulChildren(piece);
  const [only] = children;
  // A caption marked up as one paragraph, the shape `captionSource` unwraps.
  if (children.length === 1 && only?.nodeName === "P") return [only as Element];
  const stacked =
    children.length >= 2 &&
    children.every((node) => ["SPAN", "DIV", "P"].includes(node.nodeName));
  return stacked ? (children as Element[]) : [piece];
}

/**
 * Join chart labels into one description. An author who writes each panel's
 * label as a sentence has punctuated it already.
 */
export function joinedLabels(labels: string[]): string {
  return labels.reduce(
    (joined, label) =>
      joined === ""
        ? label
        : `${joined}${/[.!?。]$/.test(joined) ? " " : "; "}${label}`,
    "",
  );
}

/** What stands between two caption lines: a break, or a space in a table
 * cell, where a break would end the row. */
export function lineSeparator(doc: Document, inCell: boolean): Node {
  return inCell ? doc.createTextNode(" ") : doc.createElement("br");
}

/** Text outside scripts, styles and drawings: what a box says in words. */
export function textBesideDrawings(node: Node): string {
  let text = "";
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === child.TEXT_NODE) {
      text += child.textContent ?? "";
      continue;
    }
    if (child.nodeType !== child.ELEMENT_NODE) continue;
    const tag = (child as Element).tagName.toUpperCase();
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "SVG") continue;
    text += textBesideDrawings(child);
  }
  return text;
}
