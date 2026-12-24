/**
 * Keeping what a page puts in its closed tabs (ADR 0059).
 *
 * A page hides every tab but one, and Readability drops what a page hides
 * before it reads anything else. Opening the tabs first would let their text
 * count towards which part of the page is the article, so `clipPage` clips the
 * page as it stands, clips a copy with the tabs opened, and takes the second
 * only if it is the first with tabs added (`addsOnlyTabs`). Everything else
 * about the article is what it would have been without this.
 */

import { holdsOnlyCode } from "./code-wrappers.ts";
import { classListOf } from "./helpers.ts";
import { TAB_ATTR } from "./markers.ts";
import {
  hiddenOrWithinHidden,
  hidesElement,
  isCollapsed,
  offScreen,
  pageHides,
  readabilityHides,
} from "./readability-rules.ts";

const PANEL = '[role="tabpanel"]';

/** What a page keeps beside its article. Readability judges the open tab there
 * as it always did; this only declines to look for more. */
const FURNITURE = "nav, header, footer, aside, form, dialog, [role='dialog']";

/** What the page puts in an element that is never text a reader sees. */
const NOT_TEXT = "script, style, template, noscript";

/** What `normalizeMath` writes a formula out from. The page may hide the
 * source in one, and the formula is on screen all the same. */
const FORMULA = "span.katex, mjx-container, math";

/** Where a class can start or stop applying, narrowest first. Tailwind and
 * Bootstrap put them at slightly different widths, in the same order. */
const BREAKPOINTS = ["sm", "md", "lg", "xl", "2xl"];

/** The widths told apart: below the first of them, and from each one up. */
const WIDTHS = [0, ...BREAKPOINTS.map((_, index) => index + 1)];

/**
 * Each way a class hides an element, and what brings it back: a display does
 * not make an invisible element visible, nor `table-fixed` a hidden one. A
 * table's column is a display that shows nothing in it. Checked against
 * Tailwind's own CSS in Chromium, on random classes at every width.
 */
const WAYS_HIDDEN: readonly { hides: RegExp; shows: RegExp }[] = [
  {
    hides: /^(?:d-none|hidden|table-column(?:-group)?)$/,
    shows:
      /^(?:d-)?(?:block|contents|flex|flow-root|grid|list-item|inline(?:-(?:block|flex|grid|table))?|table(?:-(?:caption|cell|footer-group|header-group|row|row-group))?)$/,
  },
  { hides: /^invisible$/, shows: /^visible$/ },
  { hides: /^sr-only$/, shows: /^not-sr-only$/ },
];

/**
 * How much a tab may say besides its quotation and still be only that: who said
 * it, and for whom. On five Anthropic launch pages measured 2026-12-24, the
 * 103 quote tabs held 97 characters more at most. The shortest tab on another
 * page of theirs that quotes someone and goes on to say more held 827.
 */
const CREDIT_MAX = 200;

/** A paragraph that is a quotation by its marks, where a page did not use a
 * `<blockquote>`. */
const QUOTED = /^[“"«「].*[”"»」]$/;

function words(element: Element): string {
  return (element.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** A copy of `element` without what the page hides inside it. */
function shown(element: Element): Element {
  const copy = element.cloneNode(true) as Element;
  for (const inside of Array.from(copy.querySelectorAll("*"))) {
    if (inside.matches(NOT_TEXT) || isUnseen(inside)) inside.remove();
  }
  return copy;
}

/**
 * Whether the page has put anything in `panel`: many leave a closed one empty
 * until it is opened. Not whether an article would keep it, which cannot be
 * told yet. A figure drawn by a script, or a formula whose every part is
 * hidden from someone, looks like nothing until preparation has read it.
 */
function isFilled(panel: Element): boolean {
  return words(panel) !== "" || panel.querySelector(":not(div)") !== null;
}

/** Whether the article has something of `element`. Asked once the videos and
 * the charts in it are what they will be: a player with neither a poster nor
 * an address a link can use has gone by then. */
function isInTheArticle(element: Element): boolean {
  return (
    words(element) !== "" ||
    element.matches("img[src]") ||
    element.querySelector("img[src]") !== null
  );
}

/** Whether the page hides it by any means at all, from the screen or from a
 * screen reader. */
function isUnseen(element: Element): boolean {
  return pageHides(element) || offScreen(element);
}

/**
 * A tab holding what one customer said, and nothing else. The owner chose to
 * leave these out: a launch page carries twenty, they were most of what its
 * closed tabs held, and each would be summarized and translated.
 */
function isOnlyAQuotation(panel: Element): boolean {
  const rest = panel.cloneNode(true) as Element;
  let quoted = false;
  for (const element of Array.from(rest.querySelectorAll("blockquote, q, p"))) {
    const said = words(element);
    if (element.tagName.toUpperCase() === "P" && !QUOTED.test(said)) continue;
    if (said !== "") quoted = true;
    element.remove();
  }
  return quoted && words(rest).length <= CREDIT_MAX;
}

interface TabGroup {
  open: Element[];
  closed: Element[];
}

/**
 * The page's tab panels, by the element that holds them, where one is showing
 * and one worth opening is not.
 *
 * Grouped by their parent rather than by the tabs that name them, because a
 * page with more tabs than fit renders only the ones on screen: 14 of the 22
 * closed panels on the Claude Fable 5.2 page had no tab at all. One of the
 * group still has to have one, or a reader has no way to these panels, and a
 * panel whose own tab the page withholds is withheld with it.
 *
 * Closed means hidden in a way Readability reads. A panel hidden by the
 * stylesheet alone was always kept, so there is nothing here to open.
 */
function tabGroups(doc: Document): TabGroup[] {
  const byParent = new Map<Element, Element[]>();
  for (const panel of Array.from(doc.querySelectorAll(PANEL))) {
    const parent = panel.parentElement;
    if (parent === null || parent.closest(FURNITURE) !== null) continue;
    const siblings = byParent.get(parent);
    if (siblings === undefined) byParent.set(parent, [panel]);
    else siblings.push(panel);
  }
  const groups: TabGroup[] = [];
  for (const panels of byParent.values()) {
    const open = panels.filter((panel) => !hiddenOrWithinHidden(panel));
    if (open.length === 0) continue;
    // The same sample in another language is not more of the article. Both
    // sides are asked without what the page hides, a copy button's "Copied!"
    // most of all: it is in every one of them.
    const oneSampleEach = open.every((panel) => holdsOnlyCode(shown(panel)));
    const closed = panels.filter((panel) => {
      if (!readabilityHides(panel) || !isFilled(panel)) return false;
      if (isWithheld(tabOf(panel, doc))) return false;
      const reads = shown(panel);
      return (
        !isOnlyAQuotation(reads) && !(oneSampleEach && holdsOnlyCode(reads))
      );
    });
    if (closed.length === 0) continue;
    const offered = panels.some((panel) => {
      const tab = tabOf(panel, doc);
      return tab !== null && !isWithheld(tab);
    });
    if (offered) groups.push({ open, closed });
  }
  return groups;
}

/** The ids an attribute names. Each of these can name several. */
function idsIn(element: Element, attribute: string): string[] {
  return (element.getAttribute(attribute) ?? "").split(/\s+/).filter(Boolean);
}

function tabOf(panel: Element, doc: Document): Element | null {
  const labelledBy = idsIn(panel, "aria-labelledby");
  const id = panel.getAttribute("id") ?? "";
  // Compared rather than selected on: an id is the page's, and React's hold
  // characters a selector would have to escape.
  const named = Array.from(doc.querySelectorAll('[role="tab"]')).filter(
    (tab) =>
      labelledBy.includes(tab.getAttribute("id") ?? "") ||
      idsIn(tab, "aria-controls").includes(id),
  );
  // A page can have one strip for a wide screen and one for a narrow.
  return named.find((tab) => !isWithheld(tab)) ?? named[0] ?? null;
}

/**
 * Whether the page hides `tab` from every reader: whether there is no width at
 * which it and all it is in are on screen. A strip for a wide screen says
 * `hidden` in its class while it is on that screen, and a button in it that
 * goes at that same width is on none.
 */
function isWithheld(tab: Element | null): boolean {
  const within: Element[] = [];
  for (let node = tab; node !== null; node = node.parentElement) {
    if (readabilityHides(node) || isCollapsed(node)) return true;
    within.push(node);
  }
  const rules = within.map((node) => ({
    node,
    classes: classListOf(node).map(atWidths),
  }));
  return WIDTHS.every((width) =>
    rules.some(({ node, classes }) => isHiddenAt(width, node, classes)),
  );
}

/** What a class says, and the widths it says it at. */
interface AtWidths {
  says: string;
  from: number;
  below: number;
}

/** `md:flex` says `flex` from `md` up, `max-md:flex` says it below, and
 * `d-md-flex` is Bootstrap's `md:d-flex`. */
function atWidths(token: string): AtWidths {
  const rule = {
    says: token.replace(/^d-(sm|md|lg|xl|xxl)-/, (_, at) =>
      at === "xxl" ? "2xl:d-" : `${at}:d-`,
    ),
    from: 0,
    below: Number.POSITIVE_INFINITY,
  };
  for (;;) {
    const [, side, name, says] =
      /^(min-|max-)?(sm|md|lg|xl|2xl):(.+)$/.exec(rule.says) ?? [];
    if (name === undefined || says === undefined) return rule;
    const at = BREAKPOINTS.indexOf(name) + 1;
    if (side === "max-") rule.below = Math.min(rule.below, at);
    else rule.from = Math.max(rule.from, at);
    rule.says = says;
  }
}

/** Which of two classes wins where both apply: the one from the widest
 * breakpoint, then the one below the narrowest, then one with no width. */
function precedence({ from, below }: AtWidths): number {
  if (from > 0) return BREAKPOINTS.length + from;
  return Number.isFinite(below) ? BREAKPOINTS.length + 1 - below : 0;
}

function isHiddenAt(
  width: number,
  element: Element,
  classes: AtWidths[],
): boolean {
  const applied = classes.filter(
    ({ from, below }) => from <= width && width < below,
  );
  const byAWayKnown = WAYS_HIDDEN.some(({ hides, shows }) => {
    const about = applied.filter(
      ({ says }) => hides.test(says) || shows.test(says),
    );
    const top = Math.max(...about.map(precedence));
    return about.some(
      (rule) => precedence(rule) === top && hides.test(rule.says),
    );
  });
  // Nothing says what brings back one hidden in any other way.
  return (
    byAWayKnown ||
    applied.some(
      ({ says }) =>
        !WAYS_HIDDEN.some(({ hides }) => hides.test(says)) &&
        hidesElement(says, element),
    )
  );
}

/** Whether the page has a closed tab worth opening. False is almost every
 * page, which is then clipped once, exactly as before. */
export function hasClosedTabs(doc: Document): boolean {
  return tabGroups(doc).length > 0;
}

/** Each tab's name, by the number `openClosedTabs` marked its panel with. */
export type TabNames = ReadonlyMap<string, string>;

/**
 * Open them, and mark every element with the tab it is in. Returns the names,
 * to be written over the tabs once the article is made (`nameTabs`): written
 * here, a name would be one more paragraph to everything that reads the page
 * in between, and a chart with a paragraph beside it is a chart that can be
 * described where one without is not.
 */
export function openClosedTabs(doc: Document): TabNames {
  // Page-authored markers go first, as in every marker pass.
  for (const stale of Array.from(doc.querySelectorAll(`[${TAB_ATTR}]`))) {
    stale.removeAttribute(TAB_ATTR);
  }
  const names = new Map<string, string>();
  for (const [group, { open, closed }] of tabGroups(doc).entries()) {
    for (const [index, panel] of [...open, ...closed].entries()) {
      const number = `${group}-${index}`;
      names.set(number, nameOf(panel, doc));
      if (!closed.includes(panel)) {
        mark(panel, `open-${number}`);
        continue;
      }
      openPanel(panel);
      mark(panel, `closed-${number}`);
    }
  }
  return names;
}

/** Undo every way the page closed `panel`: one can say `hidden` twice, as an
 * attribute and as a class. */
function openPanel(panel: Element): void {
  const classes = classListOf(panel);
  const kept = classes.filter((token) => !hidesElement(token, panel));
  if (kept.length < classes.length) {
    panel.setAttribute("class", kept.join(" "));
  }
  panel.removeAttribute("hidden");
  panel.removeAttribute("aria-hidden");
  const style = (panel as HTMLElement).style;
  style?.removeProperty("display");
  style?.removeProperty("visibility");
  dropOffScreen(panel);
}

/**
 * What the page keeps off the screen inside the tab stays out of the article.
 * Now, before preparation: that rewrites a picture, a code table or a formula
 * into something new, and what said it was hidden is gone with the old one.
 *
 * Not the source inside a formula that is itself on screen, which preparation
 * is about to read. Nor what is only `aria-hidden`, which a reader can see:
 * preparation reads it as it does anywhere, and `settleTabs` drops the rest.
 */
function dropOffScreen(panel: Element): void {
  for (const element of Array.from(panel.querySelectorAll("*"))) {
    if (!offScreen(element)) continue;
    if (element.parentElement?.closest(FORMULA) == null) element.remove();
  }
}

/** What a reader sees on the tab. One the page has not rendered has only the
 * name its panel carries, and some carry none. One it hides has no name to
 * give, though the panel it opens is on screen. */
function nameOf(panel: Element, doc: Document): string {
  const tab = tabOf(panel, doc);
  if (isWithheld(tab)) return "";
  const said = tab === null ? "" : words(shown(tab));
  return (
    said ||
    (tab ?? panel).getAttribute("aria-label")?.replace(/\s+/g, " ").trim() ||
    ""
  );
}

/**
 * On every element rather than on the panel alone, because Readability unwraps
 * a `<div>` around a single child, and a panel is usually one. Added to what is
 * there, because a tab can hold tabs.
 */
function mark(root: Element, tab: string): void {
  for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
    const already = element.getAttribute(TAB_ATTR);
    element.setAttribute(
      TAB_ATTR,
      already === null ? tab : `${already} ${tab}`,
    );
  }
}

const OPENED = `[${TAB_ATTR}*="closed-"]`;

/**
 * Between preparation and Readability: leave nothing in the tabs that
 * Readability would lose track of, or publish though it is hidden.
 */
export function settleTabs(doc: Document): void {
  // Readability drops most of what is still hidden itself, but not all: where
  // a `<div>` holds one paragraph it puts the paragraph in the `<div>`'s place
  // and moves on without asking whether the paragraph was hidden.
  for (const element of Array.from(doc.querySelectorAll(OPENED))) {
    if (isUnseen(element)) element.remove();
  }
  // What preparation made is in the tab it was made in. In document order, so
  // a parent has its mark by the time a child asks for it.
  for (const made of Array.from(
    doc.querySelectorAll(`[${TAB_ATTR}] :not([${TAB_ATTR}])`),
  )) {
    const tab = made.parentElement?.getAttribute(TAB_ATTR);
    if (tab != null) made.setAttribute(TAB_ATTR, tab);
  }
  // Readability puts a `<div>`'s bare words in a paragraph of its own, which
  // can then take the `<div>`'s place, mark and all.
  for (const box of Array.from(doc.querySelectorAll(`div[${TAB_ATTR}]`))) {
    for (const node of Array.from(box.childNodes)) {
      if (node.nodeType !== 3 || (node.textContent ?? "").trim() === "") {
        continue;
      }
      const span = doc.createElement("span");
      span.setAttribute(TAB_ATTR, box.getAttribute(TAB_ATTR) ?? "");
      box.replaceChild(span, node);
      span.appendChild(node);
    }
  }
}

/**
 * Whether `opened` is `clipped` with tabs added and nothing else: the same
 * words, pictures and links, in the same order, once every tab opened is
 * taken out again — and each of those beside an open tab the article kept
 * something of.
 *
 * Anything lost or gained otherwise means Readability read the page
 * differently for the tabs being there, and the clip of the page as it stood
 * is the one to keep. So is it when a tab was kept and the open one beside it
 * was not: the page's comments, or a list of what to read next.
 */
export function addsOnlyTabs(
  doc: Document,
  clipped: string,
  opened: string,
): boolean {
  const article = parsed(doc, opened);
  const groups = openedGroups(article);
  if (groups.size === 0) return false;
  for (const element of Array.from(article.querySelectorAll(OPENED))) {
    element.remove();
  }
  for (const group of groups) {
    const open = article.querySelectorAll(`[${TAB_ATTR}*="open-${group}-"]`);
    if (!Array.from(open).some(isInTheArticle)) return false;
  }
  return contents(parsed(doc, clipped)) === contents(article);
}

/** The groups the article has something from an opened tab of. */
function openedGroups(article: Element): Set<string> {
  const groups = new Set<string>();
  for (const element of Array.from(article.querySelectorAll(OPENED))) {
    if (!isInTheArticle(element)) continue;
    const marks = element.getAttribute(TAB_ATTR) ?? "";
    for (const [, group] of marks.matchAll(/closed-(\d+)-/g)) {
      if (group !== undefined) groups.add(group);
    }
  }
  return groups;
}

function contents(root: Element): string {
  const media = Array.from(root.querySelectorAll("[src], [href]")).map(
    (element) => element.getAttribute("src") ?? element.getAttribute("href"),
  );
  // No space counts: where a tab came out, two words can meet.
  return JSON.stringify([(root.textContent ?? "").replace(/\s+/g, ""), media]);
}

/** Elements a name goes inside, at the top. Anything else it goes above. */
const HOLDS_BLOCKS: ReadonlySet<string> = new Set([
  "ARTICLE",
  "BODY",
  "DIV",
  "LI",
  "MAIN",
  "SECTION",
]);

/**
 * Write each tab's name above it, in the article as it is about to be converted
 * (its videos and charts already links and pictures), and take
 * the markers out: some passes after this write an element into the article as
 * it is.
 *
 * The open tab is named too, where one beside it was opened. Without its name
 * the tabs run together, and a reader cannot tell that three charts answer one
 * question.
 */
export function nameTabs(html: string, names: TabNames, doc: Document): string {
  const root = parsed(doc, html);
  const groups = openedGroups(root);
  for (const [number, name] of names) {
    if (name === "" || !groups.has(number.split("-")[0] ?? "")) continue;
    const tab = Array.from(
      root.querySelectorAll(
        `[${TAB_ATTR}~="open-${number}"], [${TAB_ATTR}~="closed-${number}"]`,
      ),
    );
    let top = tab.find(isInTheArticle);
    if (top === undefined) continue;
    // One that opens with its own name as a heading has said it already. One
    // that comes to it later has not: what is above it would read as the tab
    // before's.
    const heading = tab.find((element) => /^H[1-6]$/i.test(element.tagName));
    if (
      heading !== undefined &&
      words(heading) === name &&
      opensWith(top, heading)
    ) {
      continue;
    }
    const line = doc.createElement("p");
    const strong = doc.createElement("strong");
    strong.textContent = name;
    line.appendChild(strong);
    if (HOLDS_BLOCKS.has(top.tagName.toUpperCase())) {
      top.insertBefore(line, top.firstChild);
      continue;
    }
    // Readability can put a paragraph of its own round words that had none.
    while (
      top.parentElement !== null &&
      !HOLDS_BLOCKS.has(top.parentElement.tagName.toUpperCase())
    ) {
      top = top.parentElement;
    }
    top.parentElement?.insertBefore(line, top);
  }
  for (const element of Array.from(root.querySelectorAll(`[${TAB_ATTR}]`))) {
    element.removeAttribute(TAB_ATTR);
  }
  return root.innerHTML;
}

/** Whether `heading` is the first thing the article has of the tab whose first
 * element with anything in it is `top`. */
function opensWith(top: Element, heading: Element): boolean {
  if (!top.contains(heading)) return false;
  let node: Element | null = heading;
  while (node !== null && node !== top) {
    let before = node.previousSibling;
    while (before !== null) {
      const isContent =
        before.nodeType === 1
          ? isInTheArticle(before as Element)
          : before.nodeType === 3 && (before.textContent ?? "").trim() !== "";
      if (isContent) return false;
      before = before.previousSibling;
    }
    node = node.parentElement;
  }
  return true;
}

function parsed(doc: Document, html: string): Element {
  const scratch = doc.implementation.createHTMLDocument("");
  scratch.body.innerHTML = html;
  return scratch.body;
}
