/**
 * The `data-tiro-*` attributes that carry a verdict across Readability, and the
 * one id shape they accept — the names more than one pass, or a Turndown rule,
 * has to agree on. A marker only one module writes and reads stays there.
 */

/** Marks a recovered formula for `mathTurndownRule`. */
export const MATH_ATTR = "data-tiro-math";

/**
 * Carries a fence's language across Readability, which strips `class`.
 *
 * The second marker on the `MATH_ATTR` contract, and it exists for a narrower
 * reason: `_cleanClasses` removes the `class` attribute from every element
 * Readability returns, and Turndown reads a fence's language *only* from
 * `language-*` on the `<code>`. So the language `recoverCodeBlocks` works out
 * was erased between the two, and every one of the vault's 50 fences was bare:
 * its whole language handling, and the ten tests covering it, had been dead on
 * the shipping path since they were written, because those tests went straight
 * from `prepareForClipping` to `htmlToMarkdown` and never ran Readability. A
 * `data-*` attribute survives untouched, so the language rides one across and
 * `restoreCodeLanguagesIn` puts the class back afterwards.
 */
export const CODE_LANG_ATTR = "data-tiro-lang";

/**
 * Marks a pull quote across Readability, for `pullQuoteTurndownRule` (ADR
 * 0041). Found by this marker and never by tag, for the reason `FIGURE_ATTR`
 * gives: a quote that is a sibling of the container Readability picks comes
 * back renamed to `<div>`.
 */
export const PULL_QUOTE_ATTR = "data-tiro-pullquote";

/**
 * Marks an `<aside>` across Readability, for `dropAppendedAsides`. Found by
 * this marker and never by tag, because the one that matters comes back
 * renamed `<div>`.
 */
export const ASIDE_ATTR = "data-tiro-aside";

/**
 * Marks a box `keepMediaBoxesThroughCleanup` rescued, so a pass after
 * Readability can ask what main's article held. `articleLeadIn` reads the
 * article to decide whether Readability kept the page's header, and a rescued
 * box repeating the cover picture is not evidence that it did.
 */
export const RESCUED_ATTR = "data-tiro-rescued";

/**
 * Marks a `<figure>` that `keepScriptFiguresThroughReadability` emptied, so the
 * pass after Readability can find it again. Found by this marker and never by
 * tag: Readability renames a sibling it appends to the article to `<div>`.
 *
 * Its value is the figure's index among the page's figures as the clip found
 * them (`figureHosts`), which is how the extension names a figure to capture
 * (ADR 0039).
 */
export const FIGURE_ATTR = "data-tiro-figure";

/**
 * Says which of the page's tabs an element is in, on the copy of the page
 * `openClosedTabs` opened them in: `open-2-0` for one in the tab the page was
 * showing in its third group, `closed-2-1` for one in a tab opened beside it.
 */
export const TAB_ATTR = "data-tiro-tab";

export const ANCHOR_ATTR = "data-tiro-anchor";

/**
 * An id this is willing to carry into the vault, and the reason the whole
 * feature can ignore percent-encoding: every string matching this is its own
 * `decodeURIComponent`, so the fragment a link wrote and the id an element
 * carries are the same bytes either way. Anchored, because a page chooses these
 * and the value ends up inside an HTML attribute in a public article.
 */
export const ANCHOR_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
