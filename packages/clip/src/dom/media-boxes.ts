/** Layout boxes Readability would delete for a class saying `media`. */

import { isWrapperChain } from "./figures.ts";
import { classListOf, meaningfulChildren } from "./helpers.ts";
import { RESCUED_ATTR } from "./markers.ts";
import {
  BYLINE,
  MAYBE_A_CANDIDATE,
  NEGATIVE_EXCEPT_MEDIA,
  pageHides,
  readabilityHides,
  UNLIKELY_CANDIDATES,
  UNLIKELY_ROLES,
} from "./readability-rules.ts";

/**
 * Have Readability keep the boxes its clean-up would delete for a class saying
 * `media` and for nothing else — after it has chosen its article, and only on
 * an attempt it would have kept anyway.
 *
 * `_getClassWeight` docks 25 for a class matching its `negative` regex, which
 * contains `media`, and `_cleanConditionally` deletes a `<div>`, `<ul>` or
 * `<table>` outright once that weight is below zero, its content score a
 * literal `0` there. So a box named for its layout — Anthropic's launch pages
 * set each chart, customer quote and side-by-side transcript in a
 * `…media-column` — is deleted with everything in it, prose included, before
 * anything looks at what it holds. A clip of the Claude Opus 5.5 page lost two
 * charts and their descriptions, three customer quotes and a side-by-side
 * transcript this way, about 4,700 characters, with nothing to say they had
 * been there.
 *
 * The repair must not change which article Readability returns, and two of
 * its decisions read what this changes:
 *
 * - Which part of the page is the article. `_initializeNode` adds the same
 *   weight to every candidate's score, and rewriting classes before
 *   Readability ran — every early draft of this fix — let a sidebar's
 *   `media-body`, worth 0 with `media` and +25 without, outscore a
 *   five-paragraph article. Hence a hook on `_prepArticle`, which Readability
 *   calls once it has chosen.
 * - Whether to keep the attempt at all. After clean-up Readability measures
 *   the text and, under 500 characters, tries again with looser rules — the
 *   retry that finds a story whose container is classed `community`. Rescued
 *   text could carry a teaser over the line and stop that retry; a rescued
 *   gallery could make clean-up delete the chapter around it and start one.
 *
 * So each attempt is cleaned up twice on copies, once as main would and once
 * with the rescue, and the rescue is made only when main would keep the
 * attempt and the repaired copy still holds every element main's kept. What
 * reaches the reader is then main's article plus boxes, never less.
 *
 * All or nothing, per attempt: when one box would cost something main kept,
 * none is rescued and the attempt is main's. Trying the boxes one at a time
 * would recover more on such a page, at more clean-ups and more to get wrong;
 * it is left until a real page needs it.
 *
 * Rescued boxes are marked (`RESCUED_ATTR`) for the passes after Readability
 * that infer from its article what it kept of the page — `articleLeadIn`
 * decides on the article without them.
 *
 * `_prepArticle`, `_getClassWeight`, `_getInnerText` and `_charThreshold` are
 * private, as `watchChosenArticle`'s hook is. If a release renames any of
 * them, nothing is rescued — main's clip — and the tests that expect a column
 * kept fail and say so.
 */
export function keepMediaBoxesThroughCleanup(reader: object): void {
  type Internals = {
    _prepArticle?: (this: unknown, article: Element) => unknown;
    _getClassWeight?: (this: unknown, element: Element) => number;
    _getInnerText?: (
      this: unknown,
      element: Element,
      normalize: boolean,
    ) => string;
    _charThreshold?: number;
  };
  const internals = reader as Internals;
  const prepare = internals._prepArticle;
  // Readability's own clean-up, without any hook installed on this instance:
  // what main runs on the attempt.
  const mainPrepare = (Object.getPrototypeOf(reader) as Internals | null)
    ?._prepArticle;
  const weigh = internals._getClassWeight;
  const innerText = internals._getInnerText;
  const threshold = internals._charThreshold;
  if (
    typeof prepare !== "function" ||
    typeof mainPrepare !== "function" ||
    typeof weigh !== "function" ||
    typeof innerText !== "function" ||
    typeof threshold !== "number"
  ) {
    return;
  }
  internals._prepArticle = function (this: unknown, article: Element) {
    const rescues = mediaRescues(article, (element) =>
      weigh.call(this, element),
    );
    if (rescues.length > 0) {
      // Clean up two copies — one as main does, one with the rescue — and
      // compare what each kept, rather than predicting how clean-up will take
      // the rescue. Predicting is what failed: a rescued gallery's twelve
      // pictures made `_cleanConditionally` delete the chapter around it for
      // having too few paragraphs per image, and the retry that followed
      // returned the comments instead of the report.
      const elements = Array.from(article.querySelectorAll("*"));
      const asMain = numbered(article);
      const asRepaired = numbered(article);
      const twins = Array.from(asRepaired.querySelectorAll("*"));
      for (const { box, after } of rescues) {
        const twin = twins[elements.indexOf(box)];
        if (twin !== undefined) setClassTo(twin, after);
      }
      mainPrepare.call(this, asMain);
      mainPrepare.call(this, asRepaired);
      const keptByMain = survivorsOf(asMain);
      const keptRepaired = survivorsOf(asRepaired);
      // Main would keep this attempt (it would otherwise retry, and rescued
      // text must not stop that), and the rescue costs nothing main kept.
      if (
        innerText.call(this, asMain, true).length >= threshold &&
        Array.from(keptByMain).every((n) => keptRepaired.has(n))
      ) {
        for (const { box, after } of rescues) {
          setClassTo(box, after);
          // Marked only where the rescue is what kept it. A data table main
          // keeps whatever its class says is no rescue, and marking it would
          // hide from `articleLeadIn` a cover picture main's article holds.
          const n = String(elements.indexOf(box));
          if (!keptByMain.has(n) && keptRepaired.has(n)) {
            box.setAttribute(RESCUED_ATTR, "");
          }
        }
      }
    }
    return prepare.call(this, article);
  };
}

/** Numbers each element of a copy of `article`, in document order. */
const TRIAL_ATTR = "data-tiro-trial";

function numbered(article: Element): Element {
  const copy = article.cloneNode(true) as Element;
  Array.from(copy.querySelectorAll("*")).forEach((element, index) => {
    element.setAttribute(TRIAL_ATTR, String(index));
  });
  return copy;
}

/**
 * The numbers of the elements clean-up left in a numbered copy. They survive
 * the tags clean-up changes, since `_setNodeTag` copies every attribute across.
 */
function survivorsOf(copy: Element): Set<string> {
  return new Set(
    Array.from(
      copy.querySelectorAll(`[${TRIAL_ATTR}]`),
      (element) => element.getAttribute(TRIAL_ATTR) ?? "",
    ),
  );
}

function setClassTo(element: Element, value: string): void {
  if (value === "") element.removeAttribute("class");
  else element.setAttribute("class", value);
}

/**
 * The elements Readability deletes for a class it docks: `_cleanConditionally`
 * deletes these five once `weight + contentScore < 0` (`Readability.js:793`,
 * `:826`), and `_cleanHeaders` these two at `weight < 0` (`:2659`). A class
 * costs any other element nothing at this point, so there is nothing there to
 * rescue.
 */
const DELETED_FOR_CLASS = "div, ul, table, form, fieldset, h1, h2";

/**
 * Each box in `article` that Readability's own weight (`weigh`) would delete
 * for saying `media` and for nothing else, with the class it gets once the word
 * is taken out.
 *
 * Only the word goes: `PA4F1q_media-column` becomes `PA4F1q_-column`, and the
 * box keeps every other word of its name.
 *
 * The rule is that nothing main kept out for a reason comes back in, and a box
 * is left exactly as it came when:
 *
 * - Readability is not deleting it for its class at all. `media-body` weighs
 *   nothing — `body` makes up for `media` — and main keeps it.
 * - Its class or id still says something Readability objects to with the word
 *   gone: another negative word (`id="promo-content"`, whose `content` would
 *   otherwise cancel its `promo`), an unlikely candidate (`social
 *   media-column`, which `okMaybeItsACandidate` let through for its `column`),
 *   or a byline.
 * - The page hides it, by a class on it or on anything around it
 *   (`markHiddenMediaBoxes`, recorded before Readability moved the article out
 *   of the page). Readability's regex never knew Bootstrap's `d-none`, so
 *   `d-none media-column` was kept out by its `media` alone.
 *
 * What a rescued box holds is judged as the rest of the article is, by the
 * owner's decision (2026-12-06): a part a class hides is published as it is
 * anywhere else Readability cannot see the stylesheet. Whether class-hidden
 * content belongs in a clip is a question for the whole article, not for the
 * boxes this happens to rescue.
 */
function mediaRescues(
  article: Element,
  weigh: (element: Element) => number,
): { box: Element; after: string }[] {
  const rescues: { box: Element; after: string }[] = [];
  for (const box of Array.from(article.querySelectorAll(DELETED_FOR_CLASS))) {
    const hidden = box.hasAttribute(HIDDEN_AROUND_ATTR);
    box.removeAttribute(HIDDEN_AROUND_ATTR);
    if (hidden || weigh(box) >= 0) continue;
    const classes = classListOf(box);
    const after = classes
      .flatMap((token) => {
        const rest = token.replace(/media/gi, "");
        // `media` alone leaves nothing; `media-` leaves a hyphen. Neither says
        // anything, so neither is kept.
        return rest === token || /[a-z0-9]/i.test(rest) ? [rest] : [];
      })
      .join(" ");
    if (after === classes.join(" ")) continue;
    if (
      NEGATIVE_EXCEPT_MEDIA.test(after) ||
      // An id is docked separately, and this takes nothing out of it.
      NEGATIVE_EXCEPT_MEDIA.test(box.id) ||
      /media/i.test(box.id) ||
      UNLIKELY_CANDIDATES.test(`${after} ${box.id}`) ||
      BYLINE.test(`${after} ${box.id}`) ||
      // What Readability's first attempt deletes before scoring and a retry
      // no longer does (`role="complementary"`), and the byline attributes
      // `_isValidByline` reads beside the class — it stops reading them once
      // it has a byline, so a second one reaches clean-up.
      UNLIKELY_ROLES.has(box.getAttribute("role") ?? "") ||
      box.getAttribute("rel") === "author" ||
      (box.getAttribute("itemprop") ?? "").includes("author")
    ) {
      continue;
    }
    rescues.push({ box, after });
  }
  return rescues;
}

/**
 * Marks a box `mediaRescues` must leave alone because the page hides it.
 * Written by `markHiddenMediaBoxes`, read and removed by `mediaRescues`.
 */
const HIDDEN_AROUND_ATTR = "data-tiro-hidden-around";

/** Take both markers off a page that wrote them itself, before anything here
 * does — `markHiddenMediaBoxes` says why. */
export function clearMediaMarkers(doc: Document): void {
  for (const stale of Array.from(
    doc.querySelectorAll(`[${HIDDEN_AROUND_ATTR}], [${RESCUED_ATTR}]`),
  )) {
    stale.removeAttribute(HIDDEN_AROUND_ATTR);
    stale.removeAttribute(RESCUED_ATTR);
  }
}

/**
 * Record which boxes saying `media` the page hides, by a class on them or on
 * anything around them short of the body, while their ancestors are still
 * there to ask.
 *
 * By clean-up Readability has moved its article out of the page, so an
 * `<article>` inside a `<main class="d-none">` no longer has the `<main>` above
 * it. An attribute, not a set of elements: when an attempt fails Readability
 * rebuilds the page from its HTML, and only an attribute survives that.
 *
 * Run twice, before any pass moves a box and again last; a box hidden at
 * either point stays hidden. A page's own attributes are untrusted, so the
 * document is cleared of this marker and of `RESCUED_ATTR` first
 * (`clearMediaMarkers`). (A page-written hiding marker could only
 * stop a rescue; a page-written rescue marker would hide part of the article
 * from `articleLeadIn`, and add a lead main does not.)
 * The body and the root are not asked: a page is being clipped because it is
 * shown.
 */
export function markHiddenMediaBoxes(doc: Document): void {
  // Every element whose class says `media`, whatever its tag: Readability
  // turns a sibling it appends into a `<div>` (`_setNodeTag`, which copies
  // this attribute across), so a `<main class="media-column d-none">` reaches
  // clean-up as a box it may delete.
  for (const box of Array.from(doc.querySelectorAll("[class]"))) {
    if (!/media/i.test(box.getAttribute("class") ?? "")) continue;
    for (
      let node: Element | null = box;
      node !== null && node.nodeName !== "BODY" && node.nodeName !== "HTML";
      node = node.parentElement
    ) {
      if (pageHides(node)) {
        box.setAttribute(HIDDEN_AROUND_ATTR, "");
        break;
      }
    }
  }
}

/**
 * Unwrap a `<div>` that exists only to lay a figure out, so Readability cannot
 * mistake the page's CSS for a verdict on the content.
 *
 * `_cleanConditionally` scores an element by its class name before it looks at
 * what the element holds, and Readability's `negative` regex contains
 * **`media`**. A CSS-module class like
 * `MediaGalleryView-module-scss-module__6QZEyW__media-gallery` matches it, so
 * `weight` is -25, so `weight + contentScore < 0` returns true and the subtree
 * is deleted — before any of the checks written to protect images
 * (`img > 1 && p / img < 0.5`, the list-of-images exception) is reached. One
 * clipped article lost all three of its images and a `<figcaption>` this way,
 * and published as if the page had never had a picture in it.
 *
 * The same shape as `unhideGuessedHeaderTables` below: Readability judging
 * content by a regex over class names, and a class name colliding with it by
 * accident. The remedy is the same too — hand it a DOM it judges correctly
 * rather than re-deriving its rules here, which this file knows better than to
 * attempt.
 *
 * Unwrapping rather than only stripping the class, because the wrapper costs a
 * second thing. Readability rewrites a phrasing-only `<div>` into a `<p>`, so a
 * declassified `<figure><div><img></div><figcaption>` arrives as
 * `<figure><p><img></p><figcaption>` — and `foldFigureCaptions` reads the
 * figure's children as `[p, figcaption]`, does not find the picture among them,
 * and declines to fold. Measured on that article: stripping the class restores
 * 3 images and 0 of 3 captions; unwrapping restores 3 and 3.
 *
 * Dropping the element is markdown-neutral. Turndown calls `<div>` a block and
 * surrounds it with blank lines whether or not it is there, which is the same
 * ground `unwrapPictures` stands on.
 *
 * **Scoped to figure markup**, and that guard is the point rather than a
 * detail. This runs *before* Readability and removes the very attributes
 * Readability selects on — the hazard ADR 0011 recorded when figure folding had
 * to be moved after extraction, because folding first republished images a page
 * had marked hidden. Requiring a `<figure>` in reach means the pass can only
 * act on markup the page itself has declared to be a figure: a
 * `<div class="sidebar"><img></div>` is untouched and Readability's rejection
 * of it still stands. The unscoped variant produced byte-identical output on
 * the article that prompted this, so the guard costs nothing there and bounds
 * the blast radius everywhere else.
 */
export function unwrapMediaWrappers(doc: Document): void {
  for (const div of Array.from(doc.querySelectorAll("div"))) {
    // An ancestor unwrapped earlier in this loop takes its descendants with it.
    const parent = div.parentNode;
    if (parent === null) continue;
    // Never a wrapper that carries anything beyond layout. Unwrapping discards
    // the element's attributes, and Readability reaches several verdicts from
    // them before it scores anything — hidden, furniture, byline. Rather than
    // mirror each, refuse anything whose attributes could mean something.
    if (readabilityHides(div) || carriesMoreThanLayout(div)) continue;
    if (
      div.closest("figure") === null &&
      div.querySelector("figure") === null
    ) {
      continue;
    }
    if (!holdsOnlyMedia(div)) continue;
    while (div.firstChild !== null) parent.insertBefore(div.firstChild, div);
    parent.removeChild(div);
  }
}

/**
 * Attributes a wrapper may carry and still be nothing but layout.
 *
 * `data-*` joins them because Readability reads none of it on a `<div>`, and
 * real wrappers do carry it: across the 34-article corpus the only attributes
 * ever seen on an unwrap candidate are `class`, `data-*`, and none at all.
 */
const LAYOUT_ATTRS: ReadonlySet<string> = new Set(["class", "style"]);

/**
 * True when the wrapper carries anything beyond layout — in which case leave it
 * exactly as it is.
 *
 * This is written as an allow-list, and that is the whole point of it. The
 * alternative — enumerating the verdicts Readability reaches before scoring and
 * mirroring each — was tried and failed three times running: first the
 * visibility checks were mirrored but not `_removeUnlikelyCandidates`, so a
 * `<div class="sidebar">` published its picture as the article's; then that was
 * mirrored but not `_isValidByline`, so a `<div rel="author">` around a
 * portrait cost the article its byline *and* published the portrait as content.
 * Every one of those was an attribute this pass discards on the way past.
 *
 * So the question asked here is not "which of Readability's rules apply?" but
 * "is there anything here that could mean something?" — `rel`, `itemprop`,
 * `role`, `hidden`, `aria-*`, `id` and anything not yet invented all fail it
 * together, and a rule nobody has read yet cannot be missed. What remains is
 * `class`, and there the rule is narrower than "it only costs weight": exactly
 * one token, `media`, is treated as a false positive. Every other reason
 * Readability has to reject a class still stands — the rest of the
 * negative-weight regex, the unlikely-candidate pair, the byline signals.
 *
 * Only the element's own attributes matter. Unwrapping a wrapper *inside* a
 * rejected region is harmless: the region keeps its own, so Readability still
 * removes the whole subtree.
 */
function carriesMoreThanLayout(element: Element): boolean {
  for (const attribute of Array.from(element.attributes)) {
    const name = attribute.name;
    if (!LAYOUT_ATTRS.has(name) && !name.startsWith("data-")) return true;
  }
  // `id` is refused above, so the class is the whole of what Readability would
  // have matched on.
  const names = element.className;
  // Every negative-weight verdict but the diagnosed one still stands. Note the
  // asymmetry with the line below: `okMaybeItsACandidate` rescues an unlikely
  // candidate, and Readability has no equivalent rescue here, so neither does
  // this — a positive token cancels the *score*, not the reason for caution.
  if (NEGATIVE_EXCEPT_MEDIA.test(names)) return true;
  if (UNLIKELY_CANDIDATES.test(names) && !MAYBE_A_CANDIDATE.test(names)) {
    return true;
  }
  return BYLINE.test(names);
}

/**
 * Elements a layout wrapper may hold and still be nothing but layout.
 *
 * An allow-list for the same reason `CAPTION_INLINE` is one: an element nobody
 * has considered leaves the wrapper in place, which is what happens today.
 * A reject-list would have to name every element that means something.
 */
const MEDIA_ONLY: ReadonlySet<string> = new Set([
  "FIGURE",
  "FIGCAPTION",
  "IMG",
  "PICTURE",
  "SOURCE",
]);

/**
 * True when `div` holds at least one image and nothing but media around it.
 *
 * The image requirement is what keeps this from unwrapping arbitrary layout:
 * the pass exists to save pictures, and a wrapper with no picture in it has
 * nothing to save. Text is disqualifying wherever it appears outside a
 * `<figcaption>` — a wrapper that carries a sentence is carrying content, and
 * the class name Readability objected to may well be about that sentence.
 */
function holdsOnlyMedia(div: Element, seen: Set<Element> = new Set()): boolean {
  // Defensive against a malformed tree; a cycle would otherwise not terminate.
  if (seen.has(div)) return false;
  seen.add(div);
  if (div.getElementsByTagName("img").length === 0) return false;
  for (const node of meaningfulChildren(div)) {
    if (node.nodeName.startsWith("#")) return false;
    const element = node as Element;
    if (MEDIA_ONLY.has(element.nodeName)) continue;
    // A link is media only when it is a picture link and nothing else — the
    // same reading `pictureOf` takes, and for the same reason: overlay text
    // beside the image is content, and unwrapping would strand it.
    if (element.nodeName === "A") {
      const images = element.getElementsByTagName("img");
      const image = images.length === 1 ? images[0] : undefined;
      if (image === undefined) return false;
      if (!isWrapperChain(element, image)) return false;
      continue;
    }
    if (element.nodeName === "DIV" && holdsOnlyMedia(element, seen)) continue;
    return false;
  }
  return true;
}
