/**
 * What Readability would do with an element, answered before it is asked.
 *
 * Copied out of `Readability.js` rather than imported, because it exports none
 * of it. Here are the rules more than one pass reads. A rule only one pass
 * needs stays beside it, so checking a Readability upgrade means searching
 * `src/` for its name, not reading this file alone.
 */

import { classListOf } from "./helpers.ts";

/** Whether the page hides `element` or anything it sits in. */
export function hiddenOrWithinHidden(element: Element): boolean {
  for (
    let node: Element | null = element;
    node !== null;
    node = node.parentElement
  ) {
    if (pageHides(node)) return true;
  }
  return false;
}

/**
 * Readability's `_fixLazyImages` tests, copied from `Readability.js` (0.6.0,
 * ~2389). An attribute whose value looks like an image address becomes an
 * image — and on a `<figure>` with no image inside, a new `<img>` appended to
 * it. A figure, or anything in it, carrying one is an image the page has yet to
 * load, not a figure it draws.
 */
const LAZY_SRCSET = /\.(jpg|jpeg|png|webp)\s+\d/;
const LAZY_SRC = /^\s*\S+\.(jpg|jpeg|png|webp)\S*\s*$/;

export function looksLikeLazyImage(element: Element): boolean {
  for (const attr of Array.from(element.attributes)) {
    if (LAZY_SRCSET.test(attr.value) || LAZY_SRC.test(attr.value)) return true;
    // A picture painted as a background is an image too, and one this would
    // otherwise replace with a description of nothing.
    if (attr.name === "style" && /url\(/i.test(attr.value)) return true;
  }
  return false;
}

/** Readability's `UNLIKELY_ROLES` (`Readability.js:177`): a region it removes
 * before scoring, whatever it holds. */
export const UNLIKELY_ROLES: ReadonlySet<string> = new Set([
  "menu",
  "menubar",
  "complementary",
  "navigation",
  "alert",
  "alertdialog",
  "dialog",
]);

/**
 * True when Readability would remove `element` before reading it: hidden, or
 * named or cast as furniture. `keepScriptFiguresThroughReadability` replaces a
 * chart's whole inside, so whatever it keeps from there is no longer
 * Readability's to judge — and a caption it has already ruled out must not be
 * published on its behalf.
 */
export function readabilityRemoves(element: Element): boolean {
  if (pageHides(element)) return true;
  const names = `${element.getAttribute("class") ?? ""} ${element.getAttribute("id") ?? ""}`;
  if (UNLIKELY_CANDIDATES.test(names) && !MAYBE_A_CANDIDATE.test(names)) {
    return true;
  }
  return UNLIKELY_ROLES.has(element.getAttribute("role") ?? "");
}

/**
 * Readability's `unlikelyCandidates` / `okMaybeItsACandidate` pair and its
 * `byline` regex, copied from `Readability.js:140` and `:150`.
 *
 * These are a *different* judgement from the one `unwrapMediaWrappers`
 * corrects. `_getClassWeight` gives an element a score and its regex contains
 * `media`; these delete a region outright, before scoring, and deliberately do
 * not. Keeping the two apart is what lets a gallery be rescued without a
 * sidebar being rescued alongside it.
 */
export const UNLIKELY_CANDIDATES =
  /-ad-|ai2html|banner|breadcrumbs|combx|comment|community|cover-wrap|disqus|extra|footer|gdpr|header|legends|menu|related|remark|replies|rss|shoutbox|sidebar|skyscraper|social|sponsor|supplemental|ad-break|agegate|pagination|pager|popup|yom-remote/i;
export const MAYBE_A_CANDIDATE = /and|article|body|column|content|main|shadow/i;
export const BYLINE = /byline|author|dateline|writtenby|p-author/i;

/**
 * Readability's `negative` regex (`Readability.js:146`) with the single token
 * `media` removed — the one collision `media-boxes.ts` exists to correct.
 *
 * `_getClassWeight` docks 25 points for any of these, and `_cleanConditionally`
 * deletes an element outright once `weight + contentScore < 0`. That is how a
 * gallery is lost, so every *other* token here deletes furniture the same way
 * and is doing its job: `promo`, `widget`, `contact`, `share`, `tags` and the
 * rest name things a reader did not ask for.
 *
 * `hidden` is the one that would hurt most. `class="hidden"` is how Tailwind
 * and Bootstrap spell `display: none`, and Readability catches it *only* here —
 * `_isProbablyVisible` reads the inline style attribute, not a stylesheet — so
 * discarding this class is enough to publish content the page never rendered.
 * `readabilityHides` cannot cover it: there is no stylesheet in scope to ask.
 *
 * Splitting one token out of a copied regex is worth the awkwardness. The
 * alternative — matching `negative` and then re-testing to see whether `media`
 * was the reason — has to decide what a class matching both `media` and `promo`
 * means, and the answer is "leave it alone", which is what this already says.
 */
export const NEGATIVE_EXCEPT_MEDIA =
  /-ad-|hidden|^hid$| hid$| hid |^hid |banner|combx|comment|com-|contact|footer|gdpr|masthead|meta|outbrain|promo|related|scroll|share|shoutbox|sidebar|skyscraper|sponsor|shopping|tags|widget/i;

/**
 * Mirrors Readability's `_isProbablyVisible`, which is what decides whether an
 * element's subtree is dropped before scoring even begins.
 *
 * Stricter than the original in one place — Readability's `fallback-image`
 * escape hatch is a substring test over the whole `className`, and this is a
 * class-name test — because the two failures are not symmetric. Reporting
 * "hidden" for something Readability would keep only means the wrapper stays,
 * which is exactly today's behaviour. The reverse republishes a picture the
 * page hid.
 */
export function readabilityHides(element: Element): boolean {
  if (hiddenByMarkup(element)) return true;
  return (
    element.getAttribute("aria-hidden") === "true" &&
    !classListOf(element).includes("fallback-image")
  );
}

function hiddenByMarkup(element: Element): boolean {
  if (element.hasAttribute("hidden")) return true;
  const style = (element as HTMLElement).style;
  return style?.display === "none" || style?.visibility === "hidden";
}

function hiddenByClass(element: Element): boolean {
  return classListOf(element).some((token) => hidesElement(token, element));
}

/**
 * True when the page hides `element` itself, by any means a detached DOM can
 * read: Readability's own test, or a class that spells `display: none`
 * (`hidesElement`, which counts `md:hidden` as hidden because no viewport is
 * here to say otherwise). A stylesheet rule is out of reach, since there is no
 * stylesheet in scope. Ancestors are the caller's to walk.
 */
export function pageHides(element: Element): boolean {
  return readabilityHides(element) || hiddenByClass(element);
}

/**
 * True when the page keeps `element` off the screen: `pageHides`, less
 * `aria-hidden`, which hides from a screen reader what everyone else can see —
 * a chart's drawing, a decorative picture, a formula as it is typeset — and
 * with `isCollapsed`, which Readability does not know.
 */
export function offScreen(element: Element): boolean {
  return (
    hiddenByMarkup(element) || isCollapsed(element) || hiddenByClass(element)
  );
}

/** `visibility: collapse`, which hides as `hidden` does. Readability reads only
 * the other, so this is no part of the tests that say what it will drop. */
export function isCollapsed(element: Element): boolean {
  return (element as HTMLElement).style?.visibility === "collapse";
}

/**
 * Utility classes that contain a visibility word without hiding the element —
 * the collisions `declassifyCodeWrappers` exists to correct, named one at a
 * time.
 *
 * An allow-list, and the direction matters. Missing an entry here costs a code
 * block, which then converts exactly as it does today; missing a *hiding* form
 * publishes markup the reader was never shown. That asymmetry is the same one
 * `readabilityHides` is written on, so the list stays short and explicit rather
 * than clever. `not-sr-only` and `backface-hidden` are on it because they
 * contain a hiding word while doing the opposite, or nothing.
 */
const LAYOUT_NOT_HIDDEN: ReadonlySet<string> = new Set([
  "overflow-hidden",
  "overflow-x-hidden",
  "overflow-y-hidden",
  "outline-hidden",
  "backface-hidden",
  "not-sr-only",
]);

/**
 * Words that mean "not rendered", matched as substrings the way Readability's
 * own regex does.
 *
 * A substring test, deliberately, and this is the second correction to it. The
 * first draft dropped the negative regex wholesale and published furniture. The
 * second matched whole tokens only, which fixed `overflow-hidden` but let
 * `u-hidden`, `js-hidden`, `hidden-sm` and `always-hidden` through — every
 * framework's own spelling of `display: none`, each one excluded by Readability
 * before `declassifyCodeWrappers` ran. Worse, the comment here argued they were
 * fine as "conditionally hidden, the same category as `md:hidden`" *after*
 * `md:hidden` had already been moved to the refusing side, so the category had
 * been settled the other way and half of it was left behind.
 *
 * Matching the way Readability does and naming the exceptions is what keeps the
 * two halves consistent: a class hides its element unless this file can say
 * exactly why it does not.
 *
 * Readability catches `class="hidden"` here alone — `_isProbablyVisible` reads
 * the inline style attribute, and there is no stylesheet in scope to ask — so
 * this test is the only thing standing between that pass and republishing an
 * inactive tab panel. That is the ADR 0011 failure, one pass earlier.
 */
const HIDDEN_WORDS = /hidden|invisible|sr-only|screen-reader|^d-none$|^hide$/i;

/**
 * True when one class token hides `element` outright.
 *
 * A Tailwind utility can carry variant prefixes — `md:hidden`,
 * `data-[state=inactive]:hidden` — and the question is whether the condition
 * holds *here*. Only one kind can be answered from a detached DOM:
 *
 * - A `data-[…]` variant names an attribute that can simply be looked up, so it
 *   is: a tab panel that is really inactive carries `data-state="inactive"`,
 *   and an exit animation that is not running leaves no `data-ending-style` at
 *   all. Reading it is what keeps a live tabbed code sample.
 * - Every other variant — `md:`, `dark:`, `print:`, `hover:` — names a state
 *   there is no viewport, theme or pointer here to evaluate. **Unanswerable
 *   counts as hidden.** An earlier draft reasoned that such an element is
 *   rendered in the complementary state and published it, which is backwards:
 *   at the reader's own breakpoint `md:hidden` really is `display: none`, and
 *   Readability was excluding it before `declassifyCodeWrappers` ran. Refusing
 *   costs the block nothing it was not already losing; admitting publishes
 *   markup the page did not render.
 *
 * A doubly-prefixed token (`md:data-[x]:hidden`) is unanswerable for the same
 * reason and is refused with them.
 */
export function hidesElement(token: string, element: Element): boolean {
  const cut = token.lastIndexOf(":");
  const base = token.slice(cut + 1).toLowerCase();
  if (LAYOUT_NOT_HIDDEN.has(base)) return false;
  if (!HIDDEN_WORDS.test(base)) return false;
  if (cut === -1) return true;
  // The attribute name is deliberately narrow. `data-[state~=inactive]` and its
  // kind are CSS attribute *operators*, which this does not model, and letting
  // one through as an unknown name would answer "not hidden" for a condition
  // that was never read.
  const condition = token
    .slice(0, cut)
    .match(/^data-\[([a-z0-9_-]+)(?:=(.*))?\]$/i);
  // Not a condition this can evaluate, so it is not one this may dismiss.
  if (condition === null) return true;
  const actual = element.getAttribute(`data-${condition[1]}`);
  if (actual === null) return false;
  const wanted = condition[2];
  if (wanted === undefined) return true;
  const value = attributeValue(wanted);
  return value === null ? true : actual === value;
}

/**
 * The plain attribute value a `data-[…=…]` variant is asking about, or `null`
 * when the form is one this does not model.
 *
 * Tailwind accepts the value quoted or bare — `data-[state='inactive']` and
 * `data-[state=inactive]` generate the same selector — and a page written the
 * first way was comparing `'inactive'` against the DOM's `inactive`, finding
 * them different, and concluding the panel was *not* hidden. Quotes are the
 * common case in HTML, where the class attribute's own `"` forces the inner
 * ones to be `'` or entities.
 *
 * Anything left holding whitespace or a stray quote is a selector flag or a
 * form nobody has modelled here — `data-[state=inactive i]` asks for a
 * case-insensitive match — and returns `null` so the caller can fall back to
 * treating it as hidden.
 */
function attributeValue(raw: string): string | null {
  const quoted = raw.match(/^(['"])(.*)\1$/);
  const value = quoted?.[2] ?? raw;
  return /^[^\s'"]*$/.test(value) ? value : null;
}
