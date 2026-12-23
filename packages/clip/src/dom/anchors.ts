/** Keeping the targets of in-document links, footnotes among them (ADR 0024). */

import { CAPTION_INLINE } from "./helpers.ts";
import { ANCHOR_ATTR, ANCHOR_ID } from "./markers.ts";

/** Elements that hold a block's text directly — where an anchor can sit and
 * still be inline. */
const TEXT_HOST: ReadonlySet<string> = new Set([
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "TD",
  "TH",
  "FIGCAPTION",
  "DT",
  "DD",
  "CAPTION",
]);

/**
 * A link that says it is a footnote's way back to its reference.
 *
 * Four spellings, one per generator family that ships one:
 * `data-footnote-backref` (GFM, and so GitHub, Hugo and remark-gfm),
 * `class="footnote-backref"` (markdown-it), `class="footnote-back"
 * role="doc-backlink"` (Pandoc), and `rev="footnote"`, the HTML4 convention
 * hand-written pages still use.
 */
const FOOTNOTE_BACKREF = [
  "a[data-footnote-backref]",
  'a[rev="footnote"]',
  'a[role="doc-backlink"]',
  'a[class~="footnote-backref"]',
  'a[class~="footnote-back"]',
  'a[class~="footnote-return"]',
].join(",");

/** A region that says the notes inside it are footnotes. */
const FOOTNOTE_SECTION =
  '[data-footnotes], [role="doc-endnotes"], .footnotes, #footnotes';

/**
 * What a backref says when the markup says nothing about it.
 *
 * Return marks and nothing else, because telling one from a sentence is the
 * whole job: a note may link anywhere the article goes — "jump to the example
 * control" — and being inside a footnotes region says nothing about which of
 * its links is the way back.
 */
const BACKREF_MARK = /^[\u21a9\u21b0\u21b1\u2191\u23ce\u2b90\u2303^«‹]$/;

function looksLikeBackref(link: Element): boolean {
  const text = (link.textContent ?? "")
    // markdown-it and Pandoc write `↩︎` — the same arrow, with U+FE0E asking
    // for its text presentation rather than the emoji one.
    .replace(/[\ufe0e\ufe0f]/g, "")
    .trim();
  return BACKREF_MARK.test(text);
}

/**
 * Give a footnote reference back the `<a>` the page replaced it with.
 *
 * Sites increasingly enhance their footnotes into popovers or sidenotes, and
 * the usual way to do it is to swap the reference for a button: vale.rocks'
 * `footnotes.js` runs `reference.parentNode.replaceChild(button, reference)`
 * over every `sup a[data-footnote-ref]`, leaving
 * `<sup><button id="footnote-ref-1">1</button></sup>` with no `href` on it at
 * all. Readability then deletes it, because it deletes every `<button>`
 * (`_clean(articleContent, "button")`), and the whole reference goes with it —
 * the essay reads "should never be used" where the page says "should never¹ be
 * used", and the note's `↩` survives, being an ordinary link, pointing at an id
 * nothing carries any more. Both halves of the footnote are published and
 * neither can reach the other.
 *
 * **The lost href is recovered by reciprocity, not by knowing the site.** The
 * backref still says which id was the reference (`href="#footnote-ref-1"`) and
 * the `<li>` holding it says which id is the note (`id="footnote-1"`); that
 * pairing is the entire thing the enhancement destroyed. Every footnote
 * generator worth naming — GFM, markdown-it, Pandoc, Hugo, Eleventy — renders
 * notes as `<ol><li id=…>`, so reading the pairing off that shape covers all of
 * them without enumerating any of them.
 *
 * **One element in place of one element**, the rule `retagFontsAsSpans`
 * records: Readability scores candidates by what their subtree holds, so a
 * repair that changes the element count can change which container it picks.
 * `<button>` → `<a>` leaves the tree exactly as large as it was. It does move
 * link density, which `_cleanConditionally` reads — a footnote marker is one
 * character against a paragraph, so the shift is far below anything that
 * decides a verdict, and the corpus sweep is what would show otherwise.
 *
 * Restricted to `<button>` because that is the defect. `<button>` is the one
 * tag on Readability's unconditional delete list that pages put inline in
 * prose; a target that survives extraction is not broken, and an `<a>` target
 * never was. The other guards each close a way of being wrong: an empty
 * reference produces no markdown, so repairing it buys nothing (`producesLink`
 * draws the same line); a reference holding a link would become an `<a>` inside
 * an `<a>`, which markdown cannot express and which is why `anchorReplacement`
 * emits a span.
 *
 * **Reciprocity alone is not enough to know a footnote, which cost a review
 * round.** A numbered tutorial whose steps carry ids, linking at a `Run
 * example` button, satisfies it exactly — and the repair then published that
 * button's label as a paragraph of its own, chrome Readability had correctly
 * deleted, with the step and the button linking circularly at each other. So
 * the page has to say so. The markup declaring the link a backref
 * (`FOOTNOTE_BACKREF`) is enough on its own, and covers all four generator
 * families. A footnotes region (`FOOTNOTE_SECTION`) is **not**, which cost a
 * second review round: a note may link anywhere the article goes, and one
 * saying "jump to the example control" turned that control's button into the
 * note's reverse link — on a page whose real footnote was marked correctly and
 * repaired correctly beside it. Being in the region says nothing about *which*
 * of a note's links is the way back, so that path additionally requires the
 * link to read as one (`looksLikeBackref`), which is how a hand-written
 * `<section class="footnotes">` with a bare `↩` still works.
 *
 * Before `markInDocumentAnchors`, necessarily: that pass has to see this link
 * to count `#footnote-1` as referenced at all, and to mark the reference as the
 * target `#footnote-ref-1` needs. So this is the one place a *reference* is
 * created rather than found, widening that pass's bound by one link — ADR 0024
 * decision 14, which also corrects that ADR's claim that Readability is not at
 * fault for a lost target.
 */
export function restoreFootnoteRefs(doc: Document): void {
  for (const backref of Array.from(doc.querySelectorAll("li[id] a[href]"))) {
    const href = backref.getAttribute("href") ?? "";
    // The same reading `referencedFragments` makes, for the same reasons: a
    // bare "#" addresses the top of the page, and `ANCHOR_ID` is what this file
    // is willing to write into a public article.
    if (!href.startsWith("#") || href.length < 2) continue;
    // The page must say this *link* is a backref — see the comment above. The
    // markup saying so is enough on its own; the region saying so is not.
    const declares = backref.matches(FOOTNOTE_BACKREF);
    const marks =
      backref.closest(FOOTNOTE_SECTION) !== null && looksLikeBackref(backref);
    if (!declares && !marks) continue;
    let refId: string;
    try {
      refId = decodeURIComponent(href.slice(1));
    } catch {
      continue;
    }
    // `closest`, not the matched ancestor: a note nested in an inner list must
    // pair with the item that actually carries an id.
    const noteId = backref.closest("li[id]")?.getAttribute("id") ?? "";
    if (!ANCHOR_ID.test(refId) || !ANCHOR_ID.test(noteId)) continue;
    // `getElementById`, never `querySelector`, for the reason `anchorTarget`
    // gives: `fn:1` is an id a page may choose and is not a valid selector.
    const reference = doc.getElementById(refId);
    if (reference === null) continue;
    if (reference.tagName.toUpperCase() !== "BUTTON") continue;
    // `producesLink`, not a text test: this file already has one definition of
    // "will this still be a link once Turndown is done", and an image-only
    // reference is exactly the shape the two disagree about.
    if (!producesLink(reference)) continue;
    if (reference.querySelector("a") !== null) continue;
    const link = doc.createElement("a");
    link.setAttribute("id", refId);
    link.setAttribute("href", `#${noteId}`);
    // Materialized: `childNodes` is live, and appendChild is moving its entries
    // out from under the iteration.
    for (const child of Array.from(reference.childNodes)) {
      link.appendChild(child);
    }
    reference.replaceWith(link);
  }
}

/**
 * Mark the elements an in-document link points at, so the anchor can be written
 * once Readability is out of the way.
 *
 * The third user of the contract ADR 0009 states: compute before Readability,
 * carry it across on a `data-*`, act after. Here the "compute before" half is
 * not a preference but a requirement in both directions — Readability keeps
 * `id`, `name` and hash hrefs, so the information survives on its own, but
 * `_prepArticle` *deletes* a `<p>` with no text in it, which is exactly the
 * hand-written `<p><a name="x"></a></p>` idiom. Inserting the anchor before
 * Readability would hand it to that deletion, and would change the child counts
 * `_isElementWithoutContent` and `_hasSingleTagInsideElement` judge by.
 *
 * Bounded to ids something actually links to. One arXiv paper carries 2257 ids
 * and 258 references; anchoring every id would put two thousand spans of pure
 * noise in the vault to no end.
 */
export function markInDocumentAnchors(doc: Document): void {
  // Page-authored markers go first. Every marker pass in this file does this,
  // and it matters more here than for the others: this one's *value* is written
  // into an attribute that reaches a public page.
  for (const stale of Array.from(doc.querySelectorAll(`[${ANCHOR_ATTR}]`))) {
    stale.removeAttribute(ANCHOR_ATTR);
  }
  for (const id of referencedFragments(doc)) {
    const found = anchorTarget(doc, id);
    if (found === null) continue;
    // Appended, not assigned. Two empty named anchors in one paragraph —
    // `<p><a name="a"></a><a name="b"></a></p><h2>` — both hoist onto the same
    // heading, and overwriting meant the first link kept a target that was
    // never emitted. The separator is a space because `ANCHOR_ID` cannot
    // contain one, so the split is unambiguous.
    const host = hoistTarget(found) ?? found;
    const marked = host.getAttribute(ANCHOR_ATTR);
    host.setAttribute(ANCHOR_ATTR, marked === null ? id : `${marked} ${id}`);
  }
}

/**
 * Will this link still be a link once Turndown is done with it?
 *
 * Static site generators end every heading with a self-referential permalink —
 * an empty `<a>`, or one holding only an `<svg>` icon — and `inlineLinkRule`
 * drops a link whose content flattens to nothing, exactly as it should. Counting
 * one as a reference would anchor every heading on such a site for a referrer
 * that no longer exists in the markdown. Mirrors the rule's own test, with the
 * one case where empty text still produces output: an image.
 */
function producesLink(link: Element): boolean {
  return (
    (link.textContent ?? "").trim() !== "" ||
    link.querySelector("img, picture") !== null
  );
}

function referencedFragments(doc: Document | DocumentFragment): Set<string> {
  const referenced = new Set<string>();
  for (const link of Array.from(doc.querySelectorAll("a[href]"))) {
    const href = link.getAttribute("href") ?? "";
    // A bare "#" addresses the top of the page, not an id.
    if (!href.startsWith("#") || href.length < 2) continue;
    if (!producesLink(link)) continue;
    let id: string;
    try {
      id = decodeURIComponent(href.slice(1));
    } catch {
      continue;
    }
    if (ANCHOR_ID.test(id)) referenced.add(id);
  }
  return referenced;
}

function anchorTarget(doc: Document, id: string): Element | null {
  // `getElementById`, never `querySelector("#" + id)`: `bib.bib4` and `fn:1`
  // are ids a page is entitled to choose and neither is a valid CSS selector,
  // so building a selector out of one either throws or matches the wrong thing.
  const byId = doc.getElementById(id);
  if (byId !== null) return byId;
  for (const named of Array.from(doc.querySelectorAll("[name]"))) {
    if (named.getAttribute("name") === id) return named;
  }
  return null;
}

/**
 * `<p><a name="x"></a></p>` — the hand-written anchor, and the one shape whose
 * target does not survive at all: Readability removes a paragraph with no text
 * in it. Marking the element *after* it keeps the link working, and is what the
 * page meant by putting the anchor there.
 */
function hoistTarget(target: Element): Element | null {
  if (!CAPTION_INLINE.has(target.tagName.toUpperCase())) return null;
  if ((target.textContent ?? "").trim() !== "") return null;
  const parent = target.parentElement;
  if (parent === null) return null;
  // `isEmptyParagraph`, not a text test — `CAPTION_INLINE` includes `IMG`, so
  // an id on the image in `<p><img></p>` is a target whose paragraph holds no
  // text, and hoisting moved it to the next block: the link jumped past the
  // photo it named.
  if (!isEmptyParagraph(parent)) return null;
  // Past every sibling that is itself an empty paragraph. Hand-written pages
  // stack the idiom — `<p><a name="a"></a></p><p><a name="b"></a></p><h2>` —
  // and hoisting onto the next empty paragraph would hand the marker to an
  // element Readability deletes for the same reason it deletes this one. Both
  // ids end up on the heading, which `markInDocumentAnchors` now appends
  // rather than overwrites.
  let next = parent.nextElementSibling;
  while (next !== null && isEmptyParagraph(next)) {
    next = next.nextElementSibling;
  }
  return next;
}

/**
 * A paragraph Readability will delete — which is the only reason to hoist past
 * one, so this mirrors its rule rather than inventing one. `_prepArticle` drops
 * a `<p>` with no inner text *and* no `img`, `embed`, `object` or `iframe`;
 * testing text alone called an image-only paragraph empty and moved a target
 * past the very figure it named, so `#photo` landed on the heading below it.
 */
function isEmptyParagraph(element: Element): boolean {
  return (
    element.tagName.toUpperCase() === "P" &&
    (element.textContent ?? "").trim() === "" &&
    element.querySelector("img, embed, object, iframe") === null
  );
}

/**
 * Turn the markers into anchors, on the HTML Readability returned.
 *
 * Runs before `foldFiguresIn` on purpose: a `<figure id>` resolves to its
 * `<figcaption>`, and the fold then carries the anchor into the caption half of
 * the paragraph it builds, where the picture is still `children[0]`.
 */
export function placeAnchorsIn(html: string, doc: Document): string {
  const scratch = doc.implementation.createHTMLDocument("");
  scratch.body.innerHTML = html;
  // Asked again, of what Readability kept. The marking pass could only see the
  // whole page, and Readability routinely drops the table of contents whose
  // links are the reason a heading was marked at all — leaving an anchor for a
  // link that is no longer in the article. Intersecting here is what makes the
  // bound mean what it says: an anchor exists because something in this body
  // points at it.
  const referenced = referencedFragments(scratch);
  for (const target of Array.from(
    scratch.querySelectorAll(`[${ANCHOR_ATTR}]`),
  )) {
    const marked = target.getAttribute(ANCHOR_ATTR) ?? "";
    target.removeAttribute(ANCHOR_ATTR);
    // Validated again rather than trusted from across the extraction boundary,
    // for the reason `restoreCodeLanguagesIn` gives.
    const ids = marked
      .split(" ")
      .filter((id) => id !== "" && referenced.has(id) && ANCHOR_ID.test(id));
    if (ids.length === 0) continue;
    // Refused outright inside a fence. Turndown's fenced-code rule wants the
    // `<code>` to be the `<pre>`'s first child; one inserted sibling collapses
    // the whole block to inline code and takes its language with it.
    if (target.closest("pre") !== null) continue;
    const placement = placementFor(target);
    if (placement === null) continue;
    for (const id of ids) {
      const anchor = scratch.createElement("span");
      anchor.setAttribute(ANCHOR_ATTR, id);
      placement.host.insertBefore(anchor, placement.before);
    }
  }
  return scratch.body.innerHTML;
}

function placementFor(
  target: Element,
): { host: Element; before: Node | null } | null {
  const tag = target.tagName.toUpperCase();
  // An inline target keeps its place. Walking up to the block would put a
  // footnote marker's anchor at the top of the whole essay.
  if (CAPTION_INLINE.has(tag)) {
    // Except in front of media. `foldFigureCaptions` needs the picture to be
    // its container's only meaningful child, and an inserted span is one — so
    // an id on the image of a captioned figure would silently cost the fold,
    // turning the caption into a paragraph of its own. Refusing leaves the link
    // dead, which is where it started; it is the same trade `anchorPoint` makes
    // for an image-leading host, and it does not depend on enumerating which
    // shapes fold.
    if (isPictureLike(target) || target.querySelector("img") !== null) {
      return null;
    }
    const parent = target.parentElement;
    return parent === null ? null : { host: parent, before: target };
  }
  const host = TEXT_HOST.has(tag)
    ? descendToHost(target)
    : firstTextHost(target);
  if (host === null) return null;
  const before = anchorPoint(host);
  return before === undefined ? null : { host, before };
}

/** `<li><p>…</p></li>` is one block with two hosts; the inner one is where the
 * text is, and an anchor above it would land outside the list item's line. */
function descendToHost(host: Element): Element {
  let current = host;
  for (;;) {
    const child = current.firstElementChild;
    if (child === null || !TEXT_HOST.has(child.tagName.toUpperCase())) {
      return current;
    }
    current = child;
  }
}

/** A container target — `<section id="S1">`, `<figure id="F1">` — anchors at
 * the first thing inside it that holds text. */
function firstTextHost(container: Element): Element | null {
  for (const element of Array.from(container.querySelectorAll("*"))) {
    if (TEXT_HOST.has(element.tagName.toUpperCase())) {
      return descendToHost(element);
    }
  }
  return null;
}

/**
 * Where inside a host the anchor may go, or `undefined` for "nowhere safe".
 *
 * Skipping past breaks, checkbox inputs and a leading picture is not tidiness:
 * an anchor before a task list's `<input>` breaks the checkbox, and one before
 * a figure's image stops `rehypeFigureCaptions` recognising the paragraph,
 * because both read their subject at the start. The picture test is drawn
 * exactly where `pictureOf` here and `isPicture` in the site's renderer draw
 * it — ADR 0011 already requires those two to move together, and this is a
 * third reader of the same definition.
 */
function anchorPoint(host: Element): Node | null | undefined {
  for (const node of Array.from(host.childNodes)) {
    if (node.nodeType === node.TEXT_NODE) {
      if ((node.textContent ?? "").trim() === "") continue;
      return node;
    }
    if (node.nodeType !== node.ELEMENT_NODE) continue;
    const element = node as Element;
    const tag = element.tagName.toUpperCase();
    if (tag === "BR" || tag === "INPUT") continue;
    if (isPictureLike(element)) continue;
    return node;
  }
  return undefined;
}

function isPictureLike(element: Element): boolean {
  const tag = element.tagName.toUpperCase();
  if (tag === "IMG") return true;
  if (tag !== "A") return false;
  const children = Array.from(element.children);
  return (
    children.length === 1 &&
    children[0]?.tagName.toUpperCase() === "IMG" &&
    (element.textContent ?? "").trim() === ""
  );
}

/**
 * The other half of the anchor contract: how a marked span becomes markdown.
 *
 * A `<span>` rather than an `<a>`, for three reasons in descending weight: an
 * `<a>` nested inside another `<a>` is a shape that really occurs and markdown
 * cannot express it; `<a>` would inherit the prose link styling on an element
 * that shows nothing; and `marker()` above already builds a
 * `<span data-tiro-*>` for math, so this is the established shape.
 *
 * Reached through Turndown's `blankReplacement` rather than as a rule, which is
 * not a preference: `rules.forNode` short-circuits to the blank rule *before*
 * it consults any rule, and an empty span is blank by definition — no text, no
 * void child. The math marker never hit this because its span holds the TeX.
 * `blankReplacement` is the one hook that runs for a node with nothing in it.
 */
export function anchorReplacement(node: Node): string | null {
  const element = node as Element;
  const id = element.getAttribute?.(ANCHOR_ATTR);
  if (id == null || !ANCHOR_ID.test(id)) return null;
  // Refused when what follows is a block. The anchor would then sit alone on
  // its line, which CommonMark reads as an HTML block, and the reader would
  // grow an empty row that `zh.md` has to match. One dead link is cheaper.
  if (!hasInlineFollower(element)) return "";
  return `<span id="${id}"></span>`;
}

function hasInlineFollower(element: Element): boolean {
  let next = element.nextSibling;
  while (next !== null) {
    if (next.nodeType === next.TEXT_NODE) {
      if ((next.textContent ?? "").trim() !== "") return true;
      next = next.nextSibling;
      continue;
    }
    if (next.nodeType !== next.ELEMENT_NODE) {
      next = next.nextSibling;
      continue;
    }
    return CAPTION_INLINE.has((next as Element).tagName.toUpperCase());
  }
  return false;
}
