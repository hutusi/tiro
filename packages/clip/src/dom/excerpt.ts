/** An excerpt's text: where it comes from, and how long it may be. */

/** The text of the first paragraph in `html` that says something. */
export function firstParagraphText(html: string, doc: Document): string {
  const scratch = doc.implementation.createHTMLDocument("");
  scratch.body.innerHTML = html;
  for (const paragraph of Array.from(scratch.querySelectorAll("p"))) {
    const text = (paragraph.textContent ?? "").trim();
    if (text !== "") return text;
  }
  return "";
}

/**
 * Longest excerpt worth storing.
 *
 * An abstract is the right excerpt for a paper, but a whole one runs past 1,500
 * characters where the rest of the vault's excerpts have a median of 171 — and
 * the only thing that reads an excerpt is a `<meta name="description">` and an
 * RSS fallback, both of which truncate anyway. Cut on a word boundary so the
 * result is a sentence fragment rather than a broken word.
 */
const EXCERPT_MAX = 400;

export function truncateExcerpt(text: string): string {
  if (text.length <= EXCERPT_MAX) return text;
  const cut = text.slice(0, EXCERPT_MAX);
  const boundary = cut.lastIndexOf(" ");
  return `${(boundary === -1 ? cut : cut.slice(0, boundary)).trimEnd()}…`;
}
