/**
 * Page repairs that must happen **before** Readability runs.
 *
 * Two things are lost otherwise. Math: every renderer (KaTeX, MathJax,
 * LaTeXML) ships both a visual rendering and the original TeX, and Turndown
 * flattens the visual half into glyph soup — an arXiv paper once lost its
 * whole translation to a paragraph ending in a lone `=`, which markdown reads
 * as a setext heading (ADR 0003). And languages: Turndown only reads a fence's
 * language from a `language-*` class on the `<code>`, so every page that marks
 * it up some other way arrives as an unhighlightable bare fence.
 *
 * Both are fixed by rewriting the DOM into the shape the rest of the pipeline
 * already understands, rather than by teaching the pipeline every convention.
 * Readability has to see the result, not the original: it prunes low-text
 * subtrees, and a formula it drops cannot be recovered afterwards.
 */

import { normalizeUrl, SNAPSHOT_ID, snapshotAssetName } from "@tiro/shared";
import { markInDocumentAnchors, restoreFootnoteRefs } from "./dom/anchors.ts";
import { markAsides } from "./dom/asides.ts";
import { recoverCodeBlocks } from "./dom/code-languages.ts";
import { declassifyCodeWrappers } from "./dom/code-wrappers.ts";
import { unwrapPictures } from "./dom/figures.ts";
import {
  breaksAreSafe,
  captionSource,
  followableUrl,
  insideLink,
  isFoldableContent,
  meaningfulChildren,
  retagged,
} from "./dom/helpers.ts";
import { clearLatexmlPlaceholderAlts } from "./dom/latexml.ts";
import {
  dropEmptyCitations,
  normalizeLinkTitles,
  stripRedundantListMarkers,
} from "./dom/links-and-lists.ts";
import {
  ANCHOR_ATTR,
  ANCHOR_ID,
  CODE_LANG_ATTR,
  FIGURE_ATTR,
  MATH_ATTR,
} from "./dom/markers.ts";
import { normalizeMath, unwrapEquationTables } from "./dom/math.ts";
import {
  clearMediaMarkers,
  markHiddenMediaBoxes,
  unwrapMediaWrappers,
} from "./dom/media-boxes.ts";
import {
  FIGURE_LABEL,
  KEEP_MARK,
  VIDEO_LABEL,
  VIDEO_PLACEHOLDER,
} from "./dom/placeholders.ts";
import { markPullQuotes } from "./dom/pull-quotes.ts";
import {
  looksLikeLazyImage,
  pageHides,
  readabilityHides,
  readabilityRemoves,
} from "./dom/readability-rules.ts";
import { retagFontsAsSpans, retagXArticleBlocks } from "./dom/retagging.ts";
import { joinSplitArticleBodies } from "./dom/split-bodies.ts";
import {
  promoteTableHeaders,
  unhideGuessedHeaderTables,
} from "./dom/tables.ts";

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
function isChartSvg(svg: Element): boolean {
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
function chartSvgsIn(root: Element): Element[] {
  return Array.from(root.querySelectorAll("svg")).filter(
    (svg) => !svg.parentElement?.closest("svg") && isChartSvg(svg),
  );
}

/** What a chart says it shows: its `aria-label`, else its own `<title>` — the
 * name an `<svg>` gives itself. */
function svgLabel(svg: Element): string {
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
function dropChartSvgs(doc: Document): void {
  for (const svg of Array.from(doc.querySelectorAll("svg"))) {
    if (isChartSvg(svg)) svg.remove();
  }
}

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
 * The file a `<video>` plays: its own `src`, else one of its `<source>`s —
 * MP4 first, since it is the one format every browser opens from a bare link.
 */
function videoSource(video: Element, base: string): string | null {
  const own = followableUrl(video.getAttribute("src"), base);
  if (own !== null) return own;
  const sources = Array.from(video.querySelectorAll("source"))
    .map((source) => ({
      url: followableUrl(source.getAttribute("src"), base),
      mp4: /^video\/mp4\b/i.test(source.getAttribute("type") ?? ""),
    }))
    .filter((source) => source.url !== null);
  return (sources.find((source) => source.mp4) ?? sources[0])?.url ?? null;
}

/**
 * The players Readability keeps on its own: its `REGEXPS.videos`, copied from
 * `Readability.js` (0.6.0, ~153). Every other `<iframe>` it cleans away, in
 * `_clean` and `_cleanConditionally` alike, testing this against each of the
 * frame's attributes — so a lazy `data-src` counts as much as a `src`.
 */
const READABILITY_VIDEOS =
  /\/\/(www\.)?((dailymotion|youtube|youtube-nocookie|player\.vimeo|v\.qq)\.com|(archive|upload\.wikimedia)\.org|player\.twitch\.tv)/i;

/**
 * Players a publisher hosts itself, which Readability's list cannot know. Each
 * is a page of the publisher's own that loads the real player inside it, so
 * the video itself is named nowhere in the article — only in that page, which
 * the clip never sees. What a clip can keep is a link to the publisher's page
 * for the video (`embeddedVideo`).
 *
 * - **The Atlantic**: `theatlantic.com/video/iframe/<n>/`, lazy-loaded from a
 *   `data-src` in `figure.c-embedded-video`, around a YouTube player. Its
 *   archive articles carry it; Readability dropped it, and with it the video.
 */
const PUBLISHER_PLAYERS = /\/\/(www\.)?theatlantic\.com\/video\/iframe\/\d+/i;

/**
 * Every player a clip keeps: Readability's own and the publishers' above.
 *
 * Handed to Readability as its `allowedVideoRegex` (`clipPage`), so the two
 * can never disagree about what an embed is: `videosAsPostersIn` converts
 * exactly the frames Readability decided to keep, and Readability's judgement
 * — which, measured on the corpus, kept every video in an article body and
 * dropped a floating "latest video" promo and the videos in a comment
 * thread — is the one being trusted.
 */
export const VIDEO_EMBEDS = new RegExp(
  `${READABILITY_VIDEOS.source}|${PUBLISHER_PLAYERS.source}`,
  "i",
);

/**
 * `VIDEO_EMBEDS` held to a whole address, tested against `//host/path`.
 * Readability's test is unanchored, which is right for it — it only decides
 * what to keep — but this decides where a link goes, so both ends of the host
 * are checked:
 *
 * - **the start**, so an address merely *mentioning* a player in its query is
 *   not that player. The group matters: `^` before a bare alternation would
 *   anchor only its first branch.
 * - **the end**, so `www.youtube.com.example.org` is not YouTube. A host is
 *   followed by its path, which always begins with `/`; a branch that already
 *   reaches into the path (The Atlantic's) ends at a segment boundary too.
 */
const EMBED_ADDRESS = new RegExp(`^(?:${VIDEO_EMBEDS.source})(?=/|$)`, "i");

/**
 * What a player's frame says of itself when its page gave it no name: the
 * titles embed codes ship with. Compared lower-cased and whitespace-folded.
 * A label that is one of these would only repeat what the link already is.
 */
const PLAYER_BOILERPLATE: ReadonlySet<string> = new Set([
  "youtube video player",
  "youtube embed",
  "youtube",
  "vimeo",
  "video",
  "video player",
  "embedded video",
  "embedded content",
  "embedded interactive content",
]);

const YOUTUBE_HOST = /^(www\.|m\.)?youtube(-nocookie)?\.com$/i;
const YOUTUBE_EMBED = /^\/embed\/([A-Za-z0-9_-]{11})\/?$/;
/** The playlist player, `/embed/videoseries?list=…`, whose name happens to be
 * eleven characters of the right alphabet — exactly the shape of a video id. */
const YOUTUBE_PLAYLIST = "videoseries";

/**
 * The address a player frame loads, when it is one of `VIDEO_EMBEDS`: its
 * `src`, else whichever other attribute a lazy loader parked it in
 * (`data-src`, `data-lazy-src`, `data-runner-src` all occur in the corpus).
 * `src` first, because once the loader has run that is what the reader saw;
 * an `about:blank` placeholder there is not followable and falls through.
 */
function embedSource(frame: Element, base: string): URL | null {
  const attributes = Array.from(frame.attributes);
  const ordered = [
    ...attributes.filter((attr) => attr.name === "src"),
    ...attributes.filter((attr) => attr.name !== "src"),
  ];
  for (const attr of ordered) {
    const href = followableUrl(attr.value, base);
    if (href === null) continue;
    const url = new URL(href);
    if (EMBED_ADDRESS.test(`//${url.host}${url.pathname}`)) return url;
  }
  return null;
}

/**
 * Where a reader watches an embedded video, and a still to show for it.
 *
 * - **YouTube** — the watch page, keeping the moment the embed starts at (an
 *   author who embeds a talk at 1:14:32 means that minute), and the
 *   `hqdefault` still, the one size YouTube makes for every video: the larger
 *   `maxresdefault` is missing for many, and a still that 404s is a broken
 *   image once processing falls back to hotlinking it.
 * - **The Atlantic** — its page for the video, `/video/index/<n>/`, which
 *   redirects to the slugged address and plays the video. No still: the
 *   player's page names one, and the clip never sees that page.
 * - **Anything else Readability keeps** — the player itself, which is a page
 *   a reader can open, kept whole: its query and fragment are how it was told
 *   what to play and from where.
 *
 * Vimeo is deliberately in the last group. Its own page, `vimeo.com/<id>`, is
 * the nicer link, but a video set to "Hide from Vimeo" plays in an embed while
 * that page refuses its readers, and nothing in the embed's address says
 * which a video is. The player is the address the article was already
 * playing, and it keeps the unlisted `h=` hash and the `#t=1m30s` start time
 * without having to know about either.
 */
function embeddedVideo(url: URL): { watch: string; poster: string | null } {
  if (YOUTUBE_HOST.test(url.hostname)) {
    const id = YOUTUBE_EMBED.exec(url.pathname)?.[1];
    if (id !== undefined && id !== YOUTUBE_PLAYLIST) {
      const watch = new URL("https://www.youtube.com/watch");
      watch.searchParams.set("v", id);
      const start = /^(\d+)s?$/.exec(url.searchParams.get("start") ?? "")?.[1];
      if (start !== undefined && Number(start) > 0) {
        watch.searchParams.set("t", `${Number(start)}s`);
      }
      return {
        watch: watch.href,
        poster: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      };
    }
  }
  if (/^(www\.)?theatlantic\.com$/i.test(url.hostname)) {
    const id = /^\/video\/iframe\/(\d+)\/?$/.exec(url.pathname)?.[1];
    if (id !== undefined) {
      return {
        watch: `https://www.theatlantic.com/video/index/${id}/`,
        poster: null,
      };
    }
  }
  return { watch: url.href, poster: null };
}

/**
 * A player's own name for what it plays: its `aria-label`, else its `title`,
 * passing over one that is empty or boilerplate — embed code that labels every
 * player "YouTube video player" can still carry the video's name in the other.
 */
function embedLabel(frame: Element): string {
  for (const name of ["aria-label", "title"]) {
    const own = (frame.getAttribute(name) ?? "").replace(/\s+/g, " ").trim();
    if (own !== "" && !PLAYER_BOILERPLATE.has(own.toLowerCase())) return own;
  }
  return VIDEO_LABEL;
}

/**
 * Give every `<video>` text of its own, so Readability keeps the paragraph it
 * sits in.
 *
 * `_prepArticle` deletes a `<p>` that has no text and holds no `img`, `embed`,
 * `object` or `iframe` — and `<video>` is not on that list. The page the audit
 * named wraps its video in exactly such a paragraph, so the video was gone
 * before `videosAsPostersIn` could see it, and a test with the video loose in
 * the article passed regardless. A lone `<div><video></div>` goes the same
 * way, one step later: Readability turns a `<div>` with no block children into
 * a `<p>`, and then deletes that.
 *
 * Text is the one signal that rule reads which can be added without changing
 * any element or attribute. A video whose page left fallback text already
 * survived — that is how "your browser does not support video" reached the
 * vault — so this makes every video the shape that already works. Unwrapping
 * the paragraph instead, as `unwrapMediaWrappers` does for a figure's `<div>`,
 * would discard the very attributes Readability reads to decide what is
 * hidden; here a hidden paragraph, or a hidden video, is still dropped with
 * everything in it. The text never reaches the markdown: `videosAsPostersIn`
 * replaces the whole element, and `excerptWithoutPlaceholders` keeps it out of the
 * one thing Readability reads from the text directly.
 *
 * The page's own fallback is replaced rather than kept beside the placeholder.
 * It is never content — `videosAsPostersIn` discards it — and leaving it would
 * leave text in the body that nothing downstream could tell from the author's,
 * which is exactly how it used to become an article's excerpt. `<source>` and
 * `<track>` stay; they are what the video plays.
 */
function keepVideosThroughReadability(doc: Document): void {
  for (const video of Array.from(doc.querySelectorAll("video"))) {
    for (const child of Array.from(video.childNodes)) {
      if (child.nodeName === "SOURCE" || child.nodeName === "TRACK") continue;
      video.removeChild(child);
    }
    video.appendChild(doc.createTextNode(VIDEO_PLACEHOLDER));
  }
}

/**
 * Give every `<video>` in already-extracted article HTML a shape markdown can
 * carry: its poster frame, linking to the file it plays.
 *
 * Readability keeps a `<video>`; Turndown has no rule for one and writes out
 * its text, which is either nothing — the demo that was the payoff of a DIY
 * post vanished, poster frame and all — or the fallback a page leaves for
 * browsers without video, so "Your browser does not support the video tag."
 * landed in the article as the author's prose. Markdown has no video, and raw
 * HTML is opaque to everything after the clip (the reason ADR 0011 reverted a
 * raw `<figure>`), so the element is rewritten into what markdown does have:
 * `<a href=video><img src=poster></a>`, which converts to `[![](poster)](video)`.
 *
 * That shape is one every later stage already understands, which is why it was
 * chosen over anything new. The figure fold treats it as a linked image and
 * folds a `<figcaption>` beside it; the processor downloads the poster as it
 * would any image, while the link stays on the publisher's copy of the video —
 * a file too large to belong in the vault; the site renders the pair as a
 * figure that opens the video when clicked.
 *
 * A video with no poster becomes a plain link, and one whose only source is
 * `blob:` keeps its poster unlinked. One with neither has nothing to show a
 * reader and is dropped — its fallback text with it, which is never content.
 *
 * An embedded player becomes the same shape, for the same reason: Readability
 * keeps a YouTube `<iframe>` and Turndown, with no rule for one, writes
 * nothing, so every embedded video in the vault had gone without a trace.
 * The link is where the video is watched and the poster is a still of it
 * where one can be named (`embeddedVideo`). Only frames Readability itself
 * would keep are touched (`VIDEO_EMBEDS`); any other frame — which only the
 * raw-body fallback lets through — is left for Turndown to drop, as before.
 *
 * Runs after Readability for the reason `foldFiguresIn` does, and before it,
 * because the fold has to see the image this builds. Readability only gets
 * that far with the video because `keepVideosThroughReadability` gave it
 * text; a frame needs no such help, since Readability counts one as content.
 * Resolved against the page's address rather than trusted to be
 * absolute: on the raw-body fallback Readability never resolved anything.
 */
export function videosAsPostersIn(
  html: string,
  doc: Document,
  pageUrl?: string,
): string {
  const scratch = doc.implementation.createHTMLDocument("");
  scratch.body.innerHTML = html;
  // The document's own base where it has one, since that is what the page's
  // relative addresses were written against; the page's URL where it does not,
  // for a document built somewhere that never learned where it came from.
  const base = /^https?:/i.test(doc.baseURI) ? doc.baseURI : (pageUrl ?? "");
  for (const video of Array.from(scratch.querySelectorAll("video"))) {
    replaceWithPoster(video, {
      source: videoSource(video, base),
      poster: followableUrl(video.getAttribute("poster"), base),
      label:
        (
          video.getAttribute("aria-label") ??
          video.getAttribute("title") ??
          ""
        ).trim() || VIDEO_LABEL,
    });
  }
  for (const frame of Array.from(scratch.querySelectorAll("iframe"))) {
    const embed = embedSource(frame, base);
    if (embed === null) continue;
    const { watch, poster } = embeddedVideo(embed);
    replaceWithPoster(frame, {
      source: watch,
      poster,
      label: embedLabel(frame),
    });
  }
  return scratch.body.innerHTML;
}

/**
 * Put a video's poster, linking to where it plays, in the place of `element`:
 * `<a href=source><img src=poster alt=label></a>`, or whichever half there is.
 * With neither, the element goes, since it has nothing to show a reader.
 */
function replaceWithPoster(
  element: Element,
  media: { source: string | null; poster: string | null; label: string },
): void {
  const owner = element.ownerDocument;
  let replacement: Element | null = null;
  if (media.poster !== null) {
    const image = owner.createElement("img");
    image.setAttribute("src", media.poster);
    image.setAttribute("alt", media.label);
    replacement = image;
  }
  if (media.source !== null) {
    const link = owner.createElement("a");
    link.setAttribute("href", media.source);
    if (replacement === null) link.textContent = media.label;
    else link.appendChild(replacement);
    replacement = link;
  }
  if (replacement === null) {
    element.remove();
    return;
  }
  // A link may point at the video. The marker moves to what replaces it and
  // `placeAnchorsIn` decides as it would for any element: a text link gets
  // its anchor, and a poster is refused the way every picture is, since an
  // anchor in front of one would cost the caption fold.
  const anchor = element.getAttribute(ANCHOR_ATTR);
  if (anchor !== null) replacement.setAttribute(ANCHOR_ATTR, anchor);
  element.replaceWith(replacement);
}

/**
 * What a drawn figure's slot holds before its script runs — the empty
 * containers it fills, and the scripts and styles that fill them — and the
 * canvas it draws into once it has.
 *
 * An allow-list, the direction every pass in this file takes: the open web puts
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

/** The page's own description of a figure: `aria-label`, else `title` — the
 * order `videosAsPostersIn` reads a video's. */
function figureLabel(figure: Element): string {
  return (
    figure.getAttribute("aria-label") ??
    figure.getAttribute("title") ??
    ""
  )
    .replace(/\s+/g, " ")
    .trim();
}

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
function readsAsProse(text: string): boolean {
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
function runText(element: Element): string {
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
function holdsProse(element: Element): boolean {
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
function carriesMoreThanText(element: Element): boolean {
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
function settleLine(line: Element): boolean {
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
function captionLine(doc: Document, source: Element, move: boolean): Element {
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
const CHART_CHROME: ReadonlySet<string> = new Set([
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
const CHART_CHROME_ROLES: ReadonlySet<string> = new Set([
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
function isCaptionBox(node: Element): boolean {
  const tag = node.tagName.toUpperCase();
  return (
    (tag === "DIV" || tag === "SPAN") &&
    readsAsProse(collapsed(node.textContent)) &&
    isFoldableContent(node)
  );
}

/** Text with its whitespace collapsed, as a reader sees it. */
function collapsed(text: string | null): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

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
 * The lines one caption piece is set as. A title and its subtitle are often
 * two boxes the stylesheet stacks — Anthropic's `Terminal-Bench 4.0` over
 * `Accuracy vs Cost` — and run together as one line they read as one word.
 */
function captionLines(piece: Element): Element[] {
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
function joinedLabels(labels: string[]): string {
  return labels.reduce(
    (joined, label) =>
      joined === ""
        ? label
        : `${joined}${/[.!?。]$/.test(joined) ? " " : "; "}${label}`,
    "",
  );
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
function chartFigure(host: Element): ChartFigure | null {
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

/** What stands between two caption lines: a break, or a space in a table
 * cell, where a break would end the row. */
function lineSeparator(doc: Document, inCell: boolean): Node {
  return inCell ? doc.createTextNode(" ") : doc.createElement("br");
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

/** Text outside scripts, styles and drawings: what a box says in words. */
function textBesideDrawings(node: Node): string {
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

/**
 * The caption a described chart carries across Readability: one
 * `<figcaption>` of its lines, each moved rather than copied so a link, an id
 * and the marks inside it come along, behind an empty element for each target
 * no line carries. One block, which is what keeps `zh.md` aligned (ADR 0003):
 * lines are separated by a break, or by a space in a table cell, where a break
 * would end the row.
 */
function chartCaption(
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
function keepScriptFiguresThroughReadability(
  doc: Document,
  figures: ReadonlyMap<Element, number>,
  snapshots: ReadonlyMap<number, string>,
): void {
  // Page-authored markers go first, as in every marker pass in this file. A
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
    figure.replaceWith(paragraph);
    // A caption a paragraph cannot absorb is kept as its own block rather than
    // dropped: losing content off the page is worse than a loose caption.
    if (!captionUsed && caption !== null) paragraph.after(caption);
  }
  return { html: scratch.body.innerHTML, figures, snapshots };
}

/** What a clip is told beyond the page itself. */
export interface ClipOptions {
  /**
   * Snapshots the reader captured (ADR 0039): a figure's index among the
   * page's figures and orphan charts (`figureHosts`), in document order as the
   * clip receives them, to the id of the picture to show it by.
   */
  snapshots?: ReadonlyMap<number, string>;
  /**
   * Whether to recover the article's lead Readability left out (ADR 0052).
   * On unless false. Off clips as before ADR 0052: what a regression check
   * compares against, and nothing the extension ever sets.
   */
  recoverLead?: boolean;
}

/**
 * Rewrite a *cloned* document in place. Never call this on the live page —
 * it removes and replaces nodes the user is looking at.
 *
 * Deliberately reports nothing about how much math it found. Whether the
 * article *has* math is a question about the HTML that survives Readability,
 * not about the page this saw, and answering it from here would let a formula
 * in a discarded sidebar set the flag (see markdown.ts).
 */
export function prepareForClipping(
  doc: Document,
  options: ClipOptions = {},
): void {
  // Before anything moves or removes one: a figure's index is its place among
  // the page's figures, and the boxes its orphan charts are drawn in, as they
  // arrived (`figureHosts`) — which is what the extension counts in the live
  // page it captures from. Moving an element keeps its identity, so
  // the map still finds it after `joinSplitArticleBodies`.
  const figures = new Map(
    figureHosts(doc).map((figure, index) => [figure, index] as const),
  );
  // Before anything moves a box: `joinSplitArticleBodies` can carry a
  // `media-column` out of a `<section class="d-none">` into a visible body,
  // and the last pass below would no longer see what hid it.
  clearMediaMarkers(doc);
  markHiddenMediaBoxes(doc);
  // First, and order-independent: it changes no structure, only a tag name the
  // passes below have no opinion about.
  retagFontsAsSpans(doc);
  // The same kind of change, and as early, for the same reason.
  retagXArticleBlocks(doc);
  // Early: it only moves whole blocks, and every pass below should see the
  // article as the one body it is.
  joinSplitArticleBodies(doc);
  // After the join, which refuses to close up over a blockquote but not over
  // an aside: a pull quote marked first would leave a split body in halves
  // that it joins today.
  markPullQuotes(doc);
  // After the pull quotes, which leave the asides they keep as <div>s.
  markAsides(doc);
  normalizeLinkTitles(doc);
  unwrapEquationTables(doc);
  normalizeMath(doc);
  recoverCodeBlocks(doc);
  // After recoverCodeBlocks, which reads a language from these same containers;
  // the other order trades a dropped block for a bare fence.
  declassifyCodeWrappers(doc);
  stripRedundantListMarkers(doc);
  unwrapPictures(doc);
  clearLatexmlPlaceholderAlts(doc);
  dropEmptyCitations(doc);
  keepVideosThroughReadability(doc);
  // After unwrapPictures and the math and code recovery, so an image, a formula
  // or a fence is already there to rule a figure out; before dropChartSvgs,
  // which would empty a chart's figure into one this mistakes for a shell; and
  // before markInDocumentAnchors, so a link to the figure marks what survives.
  keepScriptFiguresThroughReadability(
    doc,
    figures,
    options.snapshots ?? new Map(),
  );
  // After normalizeMath, so a MathJax formula has already become its TeX
  // marker rather than an <svg> this could delete.
  dropChartSvgs(doc);
  unhideGuessedHeaderTables(doc);
  unwrapMediaWrappers(doc);
  // Last: `unwrapEquationTables` and `recoverCodeBlocks` delete whole tables
  // (LaTeXML equations, Chroma line-number gutters). Promoting headers first
  // would rewrite the very cells they select on — `td.lntd` becomes a `<th>`
  // and the code block stays a table.
  promoteTableHeaders(doc);
  // Before the anchor marking below, which is the whole point of the ordering:
  // the link this restores is both a reference that pass has to count and the
  // target it has to mark.
  restoreFootnoteRefs(doc);
  // Last: a separate pass over the finished DOM, for the reason
  // `markCodeLanguages` gives — everything above may move or replace the very
  // elements a link points at, and the marker has to land on what survives.
  markInDocumentAnchors(doc);
  // Again, last, so it also reads the classes and ancestors Readability will
  // be handed. A box hidden at either point stays hidden.
  markHiddenMediaBoxes(doc);
}
