/**
 * The words that stand in for a video or a drawn figure while Readability runs,
 * and taking them back out of an excerpt it read them into.
 */

import { FIGURE_ATTR } from "./markers.ts";

/**
 * What a video becomes when nothing better can be said: its link text, and its
 * poster's alt text. The page's own label wins when it gives one.
 */
export const VIDEO_LABEL = "Video";

/**
 * Brackets the text the clipper gives an element so that Readability keeps it
 * — `keepVideosThroughReadability`'s for a video — so text that came from it
 * can be told from text an author wrote. A private-use character: no page's
 * metadata carries one by accident, and it is not whitespace, so the paragraph
 * still reads as holding text.
 */
export const KEEP_MARK = "\uE000";
export const VIDEO_PLACEHOLDER = `${KEEP_MARK}${VIDEO_LABEL}${KEEP_MARK}`;

/**
 * What a figure the page draws with script becomes in the clip: the text of the
 * link back to the page, which is the one place the figure still works.
 */
export const FIGURE_LABEL = "Interactive figure";

/**
 * Readability's excerpt, unless it was read out of a placeholder the clipper
 * added.
 *
 * With no description in the page's metadata, Readability uses the text of the
 * article's first `<p>`. When that paragraph holds a video, its text is the
 * video's: the label `keepVideosThroughReadability` adds, or the page's own
 * "your browser does not support video" — so an article opening on its demo was
 * summarised as `Video`, in the popup, the frontmatter and the site's feed,
 * even when the video itself was then dropped from the body. A script-drawn
 * figure is the same case: an interactive article opens on one, and a `<div>`
 * wrapped round it becomes the `<p>` holding its label.
 *
 * Recognised by `KEEP_MARK`, which only a placeholder carries. Comparing
 * the excerpt with the first paragraph's text was tried first and cannot tell
 * where an excerpt came from: a page whose `<meta name="description">` is
 * "Video" — or whatever its fallback said — matched, and lost its authored
 * description to a later paragraph. Readability takes metadata from the
 * page's `<head>` and JSON-LD, which never hold the mark, so an excerpt that
 * carries it was read out of the body, and anything else passes through.
 *
 * Rebuilt from the first paragraph that still says something once every
 * placeholder is gone — the one Readability would have taken had the video's
 * paragraph been deleted, as it was before videos were kept.
 */
export function excerptWithoutPlaceholders(
  excerpt: string,
  content: string,
  doc: Document,
): string {
  if (!excerpt.includes(KEEP_MARK)) return excerpt;
  const scratch = doc.implementation.createHTMLDocument("");
  scratch.body.innerHTML = content;
  for (const placeholder of Array.from(
    scratch.querySelectorAll(`video, [${FIGURE_ATTR}]`),
  )) {
    placeholder.remove();
  }
  for (const paragraph of Array.from(scratch.querySelectorAll("p"))) {
    const text = (paragraph.textContent ?? "").trim();
    if (text !== "") return text;
  }
  return "";
}
