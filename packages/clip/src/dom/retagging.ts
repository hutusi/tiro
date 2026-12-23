/** Elements whose tag misleads Readability or Turndown, given the one they
 * mean. */

import { classListOf, retagged } from "./helpers.ts";
import { hiddenOrWithinHidden, pageHides } from "./readability-rules.ts";

/**
 * Re-tag every `<font>` as a `<span>`, before Readability reads the page.
 *
 * Not about the tag's own output — Turndown discards `color`, `size` and `face`
 * anyway — but about where Readability puts its paragraph breaks. A page that
 * separates paragraphs with `<br><br>`, as paulgraham.com does, has them built
 * by `_replaceBrs`, which moves siblings into the paragraph it creates only
 * while they are *phrasing content* and stops at the first that is not. Its
 * `PHRASING_ELEMS` list has no `FONT` in it, and an `<a>` counts as phrasing
 * only when every child does. So a footnote marker written
 *
 *     [<a name="f1n"><font color=#000000>1</font></a>] You can also make…
 *
 * ends the paragraph half-way through itself: `[` stays behind and the anchor
 * starts a new one. Every note on that essay arrived as a stray `\[` paragraph
 * followed by `1\] You can also…`, and its closing Thanks block fused to the
 * last note.
 *
 * The notes are only where it shows. This takes that essay from 58 top-level
 * blocks to 43 and another from 54 to 44 — ten paragraphs that ended
 * mid-sentence with no visible symptom, and that the translator was handed in
 * halves.
 *
 * **One element in place of one element, rather than unwrapping.** Dropping the
 * `<font>` and keeping its children fixes the same symptom and was tried first;
 * a corpus sweep caught what it cost. Readability scores candidates by what
 * their subtree contains, so removing 22 elements from a page changes which
 * container it picks — on one PBS NOVA page it then chose a larger one that
 * begins with the site's navigation, and the article lost nine of its eleven
 * images. Re-tagging leaves the tree exactly as it was; `<span>` is on the
 * phrasing list, which is the whole of what needed to change. The attributes
 * are not carried over: nothing downstream reads them, and neither element
 * takes a class or id, so `_getClassWeight` sees the same page either way.
 *
 * `<big>`, `<tt>` and `<nobr>` share the flaw and are left out until a page
 * needs them. `<s>`, `<strike>` and `<u>` must be left alone whatever happens:
 * Turndown's GFM plugin renders the first two as `~~…~~`, so re-tagging them
 * would drop a strikethrough silently — this bug traded for a worse one.
 */
export function retagFontsAsSpans(doc: Document): void {
  for (const font of Array.from(doc.querySelectorAll("font"))) {
    const span = doc.createElement("span");
    // Materialized: `childNodes` is live, and appendChild is moving its
    // entries out from under the iteration.
    for (const child of Array.from(font.childNodes)) span.appendChild(child);
    font.replaceWith(span);
  }
}

/** An X Article's text, as X labels it. */
const X_ARTICLE_TEXT = '[data-testid="twitterArticleRichTextView"]';

/** The Draft.js blocks of an X Article that hold a line of text. A `<section>`
 * block holds media, and is left to the passes that read media. */
const X_TEXT_BLOCKS = new Set([
  "DIV",
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "BLOCKQUOTE",
]);

/** What a text block's line is made of, besides the `<div>`s re-tagged. */
const X_INLINE = new Set([
  "A",
  "B",
  "BR",
  "CODE",
  "EM",
  "I",
  "IMG",
  "S",
  "SPAN",
  "STRONG",
  "SUB",
  "SUP",
  "U",
]);

/**
 * Read each text block of an X Article as the one line of text it is: its
 * `<div>`s become `<span>`s, and a `<div>` block becomes a `<p>` (ADR 0043).
 *
 * X writes an Article as Draft.js blocks built from generic views, so every
 * element is a `<div>` and a class decides how it is laid out. A paragraph is a
 * block `<div>` around a block `<div>` around the spans of its text, and each
 * link in it is wrapped in one more `<div>`, which X styles `display: inline`.
 * Readability goes by the tag, and that cost the vault every link in X's
 * text — 8 of 8 in one Article and 2 of 2 in another:
 *
 * - The link's `<div>` is a block to Readability, so the paragraph is split
 *   there. "I've made some [example artifacts here], but be sure…" became
 *   "I've made some" and "but be sure…", and the link, alone in its block, went
 *   with the page furniture.
 * - Making only that `<div>` a `<span>` turns the split paragraph into a lost
 *   one. A paragraph Readability builds from a `<div>` is deleted whole when
 *   more than a fifth of its text is link text (`_cleanConditionally`), and a
 *   short sentence carrying a link is exactly that. A `<p>` is never put to
 *   that test.
 * - Every heading went too, 15 of 15 in one Article. Draft names a block's
 *   style in its class, and `longform-header-two` matches the `header` in
 *   Readability's pattern for page furniture, which it removes before scoring
 *   anything. So a text block loses Draft's style names, `longform-…`, and
 *   keeps every other class.
 *
 * So the block becomes the paragraph it is, from X's own markup: no layout is
 * read, since inside a text block every `<div>` is Draft's wrapper around the
 * line or a link's wrapper within it. A heading, list item or quote keeps its
 * tag. A block holding anything else is left as it was, as is anything outside
 * an Article's text, so no other page is affected.
 *
 * **A block with anything hidden in or around it is left exactly as the page
 * had it** (`pageHides`). On a detached copy a class is often all that says
 * hidden, and the rewrite would undo what Readability relies on to leave it
 * out: a hidden `<div>` turned `<p>` or `<span>` is no longer the kind of
 * element it cleans by class weight, and a hidden heading stripped of its
 * class is no longer furniture. None of the 248 text blocks on the three
 * Articles measured is hidden, so this costs the real pages nothing.
 */
export function retagXArticleBlocks(doc: Document): void {
  for (const block of Array.from(
    doc.querySelectorAll(`${X_ARTICLE_TEXT} [data-block="true"]`),
  )) {
    if (!X_TEXT_BLOCKS.has(block.tagName)) continue;
    const inner = Array.from(block.querySelectorAll("*"));
    if (
      !inner.every(
        (element) => element.tagName === "DIV" || X_INLINE.has(element.tagName),
      )
    ) {
      continue;
    }
    if (hiddenOrWithinHidden(block) || inner.some(pageHides)) continue;
    // Innermost first, so a wrapper is re-tagged around what its children
    // already became.
    for (const div of inner.filter((e) => e.tagName === "DIV").reverse()) {
      retagged(div, "span", doc);
    }
    const kept = classListOf(block).filter(
      (token) => !token.startsWith("longform-"),
    );
    if (kept.length === 0) block.removeAttribute("class");
    else block.setAttribute("class", kept.join(" "));
    if (block.tagName === "DIV") retagged(block, "p", doc);
  }
}
