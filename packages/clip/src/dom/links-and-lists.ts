/** Repairs to links, list items and citations that would convert as noise. */

/**
 * Flatten every `title` attribute onto one line.
 *
 * Turndown copies a link's title straight into `[text](href "title")`. arXiv
 * writes the whole section path into one — `title="In 2.1 Kolmogorov-Arnold
 * Representation theorem ‣ 2 ..."` — and when that path contains a formula the
 * attribute contains the MathML's *rendered* newlines. The emitted title then
 * never closes on its line, so the link never terminates, and the lines it
 * swallows arrive as prose. One of them is routinely a lone `=`, which markdown
 * reads as a setext heading: the paragraph above it becomes an `<h1>`.
 *
 * That is the "prose rendered as a giant headline" failure, and `headingStyle:
 * "atx"` cannot prevent it — the `=` comes from the title text, not from a
 * heading rule. Collapsing the whitespace fixes the link; dropping the quote
 * stops a title from closing itself early and spilling the rest as link text.
 */
export function normalizeLinkTitles(doc: Document): void {
  for (const element of Array.from(doc.querySelectorAll("[title]"))) {
    const title = element.getAttribute("title");
    if (title === null) continue;
    const flattened = title.replace(/\s+/g, " ").replace(/"/g, "").trim();
    if (flattened === "") element.removeAttribute("title");
    else if (flattened !== title) element.setAttribute("title", flattened);
  }
}

/**
 * Drop a list item's own rendered marker.
 *
 * LaTeXML numbers `<ol>` items itself, writing the label into the item as
 * `<span class="ltx_tag_item">(1)</span>` — the `<ol>` supplies a marker too,
 * so Turndown emits both: `1.  (1)`, with the item's actual text pushed into a
 * paragraph below. The list reads as a numbered list of bare numbers. 43 items
 * in one paper look like this.
 *
 * Scoped to `ltx_tag_item` rather than every `ltx_tag`: the equation and
 * section variants carry numbers that nothing else reproduces.
 */
export function stripRedundantListMarkers(doc: Document): void {
  for (const tag of Array.from(doc.querySelectorAll("li > .ltx_tag_item"))) {
    tag.remove();
  }
}

/** Punctuation that closes onto the word before it, never after a space. */
const CLOSING_PUNCTUATION = /^[,.;:!?)\]]/;

/**
 * Remove a Distill citation that holds nothing, with the space before it.
 *
 * Distill writes `Inception Labs <d-cite key="…"></d-cite>,` and fills the
 * element in from script, inside a shadow root no clone serializes, so a clip
 * sees it empty either way. Turndown writes an empty element as nothing and
 * keeps the space the author put before it, and a heavily cited post read
 * `(Inception Labs , Gemini Diffusion )` all the way down.
 *
 * The citation itself cannot be recovered from the element, so it goes; what
 * this repairs is only the gap it leaves. The space before goes only when
 * punctuation follows, since a citation the author used as a word —
 * `Then <d-cite></d-cite> continues` — still needs one space between the words
 * either side. Adjacent text is merged after each removal, so a run of
 * citations closes up as one.
 */
export function dropEmptyCitations(doc: Document): void {
  for (const cite of Array.from(doc.querySelectorAll("d-cite"))) {
    if ((cite.textContent ?? "").trim() !== "") continue;
    const parent = cite.parentNode;
    const before = cite.previousSibling;
    const after = cite.nextSibling;
    cite.remove();
    if (
      before?.nodeType === 3 &&
      after?.nodeType === 3 &&
      CLOSING_PUNCTUATION.test(after.textContent ?? "")
    ) {
      before.textContent = (before.textContent ?? "").trimEnd();
    }
    parent?.normalize();
  }
}
