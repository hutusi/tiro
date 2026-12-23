/** The boxes pages draw around a code block, and keeping Readability from
 * deleting one for its class name. */

import { classListOf, meaningfulChildren } from "./helpers.ts";
import { hidesElement, NEGATIVE_EXCEPT_MEDIA } from "./readability-rules.ts";

/**
 * Clear the class tokens that make Readability delete a code block, and change
 * nothing else about the page.
 *
 * `_cleanConditionally` deletes an element outright once
 * `weight + contentScore < 0`, its `contentScore` is a literal `0` there, and
 * `_getClassWeight`'s regex is a *substring* test — so one accidental collision
 * takes the whole subtree before anything looks at what it holds. Tailwind's
 * compound utilities collide by chance: `overflow-hidden` and `outline-hidden`
 * contain `hidden`, `code-block-scroll` contains `scroll`. A clipped
 * platform.claude.com article lost all 15 of its code blocks that way.
 *
 * This replaced a pass that *unwrapped* those wrappers, and the difference is
 * the point. Unwrapping discards the element, so it discards every attribute
 * and class Readability judges on — which meant re-deriving its rules here: an
 * attribute allow-list, a copy of `UNLIKELY_ROLES`, a copy of the negative
 * regex minus two tokens, a byline check. Seven defects were found in that
 * apparatus across five review rounds, each one a rule mirrored slightly wrong
 * or not at all, and the last was invisible to every offline test: React adds
 * `aria-labelledby` on hydration, the allow-list refused it, and only a clip
 * taken in a real browser could show the block being lost.
 *
 * Removing two proven-false class tokens needs no such permission. Readability
 * still reads the element and every other class on it, and still applies
 * `_removeUnlikelyCandidates`, `_isValidByline`, `UNLIKELY_ROLES` and
 * `_isProbablyVisible` — none of which this file now has to know about. The
 * warning written above `carriesMoreThanLayout`, that enumerating Readability's
 * verdicts "was tried and failed three times running", applies to this pass
 * too; this is what not enumerating them looks like.
 *
 * Leaving the wrapper in place is safe for the block. `_cleanConditionally`'s
 * remaining clauses need links, images, list items, inputs or embeds to fire;
 * its "suspiciously short" clause also requires `linkDensity > 0`, which code
 * never has; and `PRE` is in `DIV_TO_P_ELEMS`, so `_getTextDensity` counts a
 * code block as text and the "no useful content" clause cannot fire either. A
 * one-line `npm i` inside a wrapper survives, which is tested.
 *
 * Runs after `recoverCodeBlocks`, which reads a language from these same
 * containers (`CONTAINER_LANG_PATTERNS`).
 */
export function declassifyCodeWrappers(doc: Document): void {
  for (const pre of Array.from(doc.querySelectorAll("pre"))) {
    // Widen out one container at a time, stopping at the first that carries
    // something besides the code: the class on *that* one is about more than
    // this block, so it is not ours to read.
    let wrapper = pre.parentElement;
    while (wrapper !== null && holdsOnlyCode(wrapper)) {
      dropLayoutCollisions(wrapper);
      wrapper = wrapper.parentElement;
    }
  }
}

function dropLayoutCollisions(element: Element): void {
  const classes = classListOf(element);
  const kept = classes.filter((name) => !isLayoutCollision(name, element));
  if (kept.length === classes.length) return;
  if (kept.length === 0) element.removeAttribute("class");
  else element.setAttribute("class", kept.join(" "));
}

/**
 * True when a class token costs its element weight for no reason but the
 * accident this pass exists to correct.
 *
 * Three questions, and a token must pass all of them. Does Readability dock it
 * at all? Does it actually hide the element — in which case Readability is
 * right and the block should stay deleted? And with the two colliding words
 * taken out, is it *still* furniture: `promo-hidden` is a promo box whatever
 * else it says, and `sidebar-scroll` is a sidebar.
 *
 * That last question is what keeps this from being an exception list that has
 * to anticipate class names. `overflow-hidden` minus `hidden` is `overflow-`,
 * which Readability does not object to, so the objection was entirely the
 * collision — and a name nobody has seen yet is judged by the same rule.
 *
 * Asked of `NEGATIVE_EXCEPT_MEDIA`, as it has been since 0.11.1, so a token
 * whose only fault is `media` is not this pass's to judge: it is
 * `keepMediaBoxesThroughCleanup`'s, once Readability has chosen its article.
 * (A wrapper's `media-scroll` is still cleared here, as it always was.)
 */
function isLayoutCollision(token: string, element: Element): boolean {
  if (!NEGATIVE_EXCEPT_MEDIA.test(token)) return false;
  if (hidesElement(token, element)) return false;
  return !NEGATIVE_EXCEPT_MEDIA.test(token.replace(/hidden|scroll/gi, ""));
}

const CODE_CHROME_WRAPPERS: ReadonlySet<string> = new Set(["DIV", "SPAN"]);

/**
 * True when `div` holds one code block and nothing but chrome around it.
 *
 * An allow-list of element names, for the reason `MEDIA_ONLY` is one: an
 * element nobody has considered stops the walk, which leaves the wrapper
 * exactly as it converts today. A reject-list would have to name everything
 * that means something.
 *
 * `<button>` is on it because these wrappers carry a copy-to-clipboard control
 * and Readability deletes every `<button>` from the article anyway
 * (`_clean(articleContent, "button")`), so keeping one is not a way to preserve
 * anything. Bare text is not: a wrapper carrying a sentence is carrying
 * content, and the class Readability objected to may well be about that
 * sentence.
 *
 * `<div>` and `<span>` are admitted only as *containers*, never waved through:
 * the recursion asks the same question of what they hold, so an empty
 * `<span role="status" class="sr-only">` — the live region a copy button
 * announces into, and the element that first stopped this pass — passes, while
 * `<span>Note: …</span>` is refused on the bare-text rule like any other prose.
 *
 * Structural rather than a text test, on `holdsOnlyMedia`'s reasoning — an
 * `<hr>` or an `<svg>` beside the code carries no text and is still content.
 * The single-`<pre>` requirement is what keeps this off arbitrary layout, and
 * it also declines a wrapper holding two code blocks: a side-by-side comparison
 * is a shape, and this pass has no reading of it.
 */
export function holdsOnlyCode(
  div: Element,
  seen: Set<Element> = new Set(),
): boolean {
  if (div.getElementsByTagName("pre").length !== 1) return false;
  return isCodeChrome(div, seen);
}

function isCodeChrome(element: Element, seen: Set<Element>): boolean {
  // Defensive against a malformed tree; a cycle would otherwise not terminate.
  if (seen.has(element)) return false;
  seen.add(element);
  for (const node of meaningfulChildren(element)) {
    // "#text" is a sentence beside the code; "#comment" is already filtered.
    if (node.nodeName.startsWith("#")) return false;
    const child = node as Element;
    if (child.nodeName === "PRE" || child.nodeName === "BUTTON") continue;
    if (CODE_CHROME_WRAPPERS.has(child.nodeName) && isCodeChrome(child, seen)) {
      continue;
    }
    return false;
  }
  return true;
}
