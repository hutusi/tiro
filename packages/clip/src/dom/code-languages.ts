/** Finding a code block's language, and carrying it across Readability. */

import { languageFromFilename, languageFromLabel } from "@tiro/shared";
import { holdsOnlyCode } from "./code-wrappers.ts";
import { classListOf } from "./helpers.ts";
import { CODE_LANG_ATTR } from "./markers.ts";

/**
 * Line-number gutters that syntax highlighters render *inside* the code, where
 * Turndown reads them as part of the source.
 */
const GUTTERS =
  ".lineno, .linenos, .line-numbers-rows, .line-number, .gutter, .hljs-ln-numbers, .code-line-numbers, .rouge-gutter, .ln, .lnt";

/** Conservative: a language token, not arbitrary attribute content. */
const LANG_TOKEN = /^[a-z0-9][a-z0-9+#._-]{0,19}$/i;

const LANG_CLASS_PATTERNS = [
  /^language-([\w+#.-]+)$/i,
  /^lang-([\w+#.-]+)$/i,
  /^highlight-source-([\w+#.-]+)$/i, // GitHub
  /^brush:([\w+#.-]+)$/i, // SyntaxHighlighter, after whitespace is stripped
];

const LANG_ATTRS = [
  "data-lang",
  "data-language",
  "data-code-language",
  "data-highlight-language",
];

/**
 * Patterns unambiguous enough to trust on an element that is not the code
 * itself. `data-lang` and friends are *also* the standard spelling for a
 * natural language on an i18n or tab-group wrapper, so reading them from an
 * ancestor turns `<div data-lang="en">` into ```en and costs every code block
 * on the page its highlighting — permanently, since the wrong language is
 * written into the vault.
 */
const CONTAINER_LANG_PATTERNS = [
  /^language-([\w+#.-]+)$/i,
  /^highlight-source-([\w+#.-]+)$/i, // GitHub
];

/**
 * Classes that sit beside Pandoc's `sourceCode` without being the language.
 * Its line-numbered output is `class="sourceCode numberSource javascript
 * numberLines"`, so taking the first bare class name yields "numberSource".
 */
const NOT_A_LANGUAGE = new Set([
  "sourcecode",
  "numbersource",
  "numberlines",
  "highlight",
  "chroma",
  "code",
  "hljs",
  "pre",
  "line",
]);

function languageFromClasses(
  element: Element | null,
  patterns: readonly RegExp[] = LANG_CLASS_PATTERNS,
): string | null {
  if (element === null) return null;
  const classes = classListOf(element);
  for (const name of classes) {
    for (const pattern of patterns) {
      const value = name.match(pattern)?.[1];
      if (value !== undefined && LANG_TOKEN.test(value)) return value;
    }
  }
  if (patterns !== LANG_CLASS_PATTERNS) return null;
  // Pandoc writes `class="sourceCode javascript"` — the language is a bare
  // class name, only safe to read because `sourceCode` vouches for it.
  if (classes.some((name) => name.toLowerCase() === "sourcecode")) {
    const bare = classes.find(
      (name) =>
        !NOT_A_LANGUAGE.has(name.toLowerCase()) && LANG_TOKEN.test(name),
    );
    if (bare !== undefined) return bare;
  }
  return null;
}

function languageFromAttrs(element: Element | null): string | null {
  if (element === null) return null;
  for (const attr of LANG_ATTRS) {
    const value = element.getAttribute(attr)?.trim();
    if (value !== undefined && LANG_TOKEN.test(value)) return value;
  }
  return null;
}

/**
 * Chroma's line-numbered layout is a two-column table: numbers on the left,
 * code on the right. Left alone it converts to a markdown *table* holding a
 * code block. Unwrapping to the code cell's `<pre>` is the only repair that
 * leaves a fence behind.
 */
function unwrapChromaTables(doc: Document): void {
  for (const table of Array.from(doc.querySelectorAll("table.lntable"))) {
    const cells = table.querySelectorAll("td.lntd");
    const codeCell = cells[cells.length - 1];
    const pre = codeCell?.querySelector("pre");
    if (pre === undefined || pre === null) continue;
    // Chroma often emits the code cell with no <code> inside. Turndown's
    // fenced-code rule requires one, so unwrapping alone would turn the block
    // into a paragraph — indentation and monospace gone.
    if (pre.querySelector("code") === null) {
      const code = doc.createElement("code");
      while (pre.firstChild !== null) code.appendChild(pre.firstChild);
      pre.appendChild(code);
    }
    table.replaceWith(pre);
  }
}

/**
 * Copy every fence's language onto `CODE_LANG_ATTR`, so extraction cannot erase
 * it.
 *
 * A separate pass over the finished DOM rather than a line inside
 * `recoverCodeBlocks`, and that is what makes it complete: that loop returns
 * early for a `<code>` that already declares `language-*`, which is the
 * *common* case — a page that marks its code up correctly — and a marker
 * written only on the recovery branch would leave exactly those pages bare.
 * Reading the final class state covers both branches with one rule.
 *
 * Read with Turndown's own regex from the node Turndown reads, so the marker is
 * a copy of the value that would have been used rather than a second opinion
 * about it. `LANG_TOKEN` gates the write: a junk class writes no marker and the
 * fence comes out bare, which is what happens today.
 */
function markCodeLanguages(doc: Document): void {
  // A page's own attributes are untrusted input, and this one is read back
  // after Readability with no record of who wrote it. Clearing the document
  // first is what makes "the marker holds a value this pass produced" true
  // rather than merely usual: a page-authored marker otherwise reaches
  // `restoreCodeLanguagesIn` and, with backticks in it, opens a fence markdown
  // cannot close — which drops the block out of `code`, hands it to the
  // translator, and swallows the prose after it (ADR 0003).
  for (const stale of Array.from(doc.querySelectorAll(`[${CODE_LANG_ATTR}]`))) {
    stale.removeAttribute(CODE_LANG_ATTR);
  }
  for (const code of Array.from(doc.querySelectorAll("pre > code"))) {
    const declared = (code.getAttribute("class") ?? "").match(/language-(\S+)/);
    const language = declared?.[1];
    if (language === undefined || !LANG_TOKEN.test(language)) continue;
    code.setAttribute(CODE_LANG_ATTR, language);
  }
}

/**
 * Put the language back as the class Turndown reads.
 *
 * Runs **after** Readability, like `foldFiguresIn` and through the same scratch
 * document. Restoring the class rather than adding a Turndown rule for the
 * marker is the cheaper half of the contract by some distance: Turndown's
 * `fencedCodeBlock` already widens a fence when the code itself contains
 * backticks, and a rule of our own would have to carry a copy of that
 * arithmetic and keep it in step with the library forever.
 *
 * The marker is always removed, so the raw-body fallback — where the class was
 * never stripped and is found still in place here — does not carry a stray
 * attribute into the markdown either.
 */
export function restoreCodeLanguagesIn(html: string, doc: Document): string {
  const scratch = doc.implementation.createHTMLDocument("");
  scratch.body.innerHTML = html;
  for (const code of Array.from(
    scratch.querySelectorAll(`code[${CODE_LANG_ATTR}]`),
  )) {
    const language = code.getAttribute(CODE_LANG_ATTR);
    code.removeAttribute(CODE_LANG_ATTR);
    // Validated again rather than trusted from across the extraction boundary.
    // The write side already gates on LANG_TOKEN, so this can only fire for a
    // value that was never ours — and what it costs to be wrong is not a
    // missing language but a fence whose info string breaks the block.
    if (language === null || !LANG_TOKEN.test(language)) continue;
    const classes = (code.getAttribute("class") ?? "").trim();
    // Already there on the raw-body path, where nothing stripped it.
    if (/(^|\s)language-\S/.test(classes)) continue;
    code.setAttribute(
      "class",
      classes === ""
        ? `language-${language}`
        : `${classes} language-${language}`,
    );
  }
  return scratch.body.innerHTML;
}

/**
 * How far above a `<pre>` its own chrome can sit. Three levels covers a header
 * bar nested inside a rounded wrapper inside a scroll container, and stops
 * short of the article.
 */
const CHROME_MAX_DEPTH = 3;

/** Attributes a code block's chrome writes its filename into. */
const TITLE_ATTRS = [
  "data-rehype-pretty-code-title",
  "data-code-title",
  "data-title",
];

/** Elements that hold a code block's filename as text. */
const TITLE_SELECTOR = [
  "[data-rehype-pretty-code-title]",
  "[data-code-title]",
  "[data-title]",
  "[class*='codeBlockTitle']",
  "[class*='code-block-title']",
  "[class*='code-title']",
  "[class*='filename']",
  "figcaption",
].join(",");

function resolveLabel(text: string): string | null {
  return languageFromLabel(text) ?? languageFromFilename(text);
}

function textOf(element: Element): string {
  return (element.textContent ?? "").trim();
}

/**
 * The outermost ancestor holding this `<pre>` and nothing but its own chrome.
 *
 * `holdsOnlyCode` is the same structural test the figure fold uses: one `<pre>`
 * and no prose beside it. That is the right guard for a tab strip found by
 * proximity, because a tab strip near a code block is as likely to be the
 * page's own — Cloudflare puts a *human*-language switcher in exactly that
 * markup — and nothing about the widget itself says which.
 */
function chromeContainer(pre: Element): Element | null {
  let container: Element | null = null;
  let node = pre.parentElement;
  for (let depth = 0; depth < CHROME_MAX_DEPTH && node !== null; depth += 1) {
    if (!holdsOnlyCode(node)) break;
    container = node;
    node = node.parentElement;
  }
  return container;
}

/** The element holding both the tab strip and this block's panel. */
function tabGroup(panel: Element): Element | null {
  let node = panel.parentElement;
  for (let depth = 0; depth < CHROME_MAX_DEPTH && node !== null; depth += 1) {
    if (node.querySelector('[role="tab"]') !== null) return node;
    node = node.parentElement;
  }
  return null;
}

/**
 * The tab that names this block, in a multi-language tab group.
 *
 * Which tab is *this* block's is the whole difficulty. A page that renders one
 * panel at a time has a single selected tab and no ambiguity; a page that
 * renders every panel has one `<pre>` per language, and taking the selected tab
 * would label all of them `Python`. So a panel is matched to its own tab —
 * through `aria-labelledby`, or by position when the counts agree — and the
 * selected-tab reading is kept for the case where there is nothing to confuse
 * it with.
 */
function tabLabelFor(pre: Element): string | null {
  const panel = pre.closest('[role="tabpanel"]');
  const group = panel === null ? chromeContainer(pre) : tabGroup(panel);
  if (group === null) return null;
  const tabs = Array.from(group.querySelectorAll('[role="tab"]'));
  if (tabs.length === 0) return null;
  if (panel !== null) {
    const labelledBy = panel.getAttribute("aria-labelledby");
    if (labelledBy !== null && labelledBy !== "") {
      const tab = tabs.find((one) => one.getAttribute("id") === labelledBy);
      return tab === undefined ? null : textOf(tab);
    }
    const panels = Array.from(group.querySelectorAll('[role="tabpanel"]'));
    if (panels.length === tabs.length) {
      const tab = tabs[panels.indexOf(panel)];
      return tab === undefined ? null : textOf(tab);
    }
    // Panels rendered, but not one per tab and not identified: no reading of
    // this shape is safe.
    if (panels.length > 1) return null;
  }
  const selected =
    tabs.find((one) => one.getAttribute("aria-selected") === "true") ??
    tabs.find((one) => one.hasAttribute("data-active")) ??
    (tabs.length === 1 ? tabs[0] : undefined);
  return selected === undefined ? null : textOf(selected);
}

/**
 * A filename written into the block's chrome, as an attribute or as text.
 *
 * Found by walking up and looking only at each level's **previous element
 * sibling**, because that is where a code block's title sits — immediately
 * before the code, at whatever nesting the page uses. An earlier version
 * searched the whole nearest ancestor holding one `<pre>`, which sounds
 * equivalent and is not: a section containing a figure captioned `example.py`
 * and, further down, an unrelated SQL block gave that block ```` ```python ````,
 * written into the vault where nothing revisits it. Sharing an ancestor is not
 * an association; adjacency is.
 */
function titleLabelFor(pre: Element): string | null {
  // The `<pre>` itself gets the attributes only. Its text is the code, and a
  // one-line block reading `python` would otherwise name itself.
  for (const attr of TITLE_ATTRS) {
    const value = pre.getAttribute(attr);
    if (value !== null && value.trim() !== "") return value;
  }
  let node: Element | null = pre;
  for (let depth = 0; depth < CHROME_MAX_DEPTH && node !== null; depth += 1) {
    const previous = node.previousElementSibling;
    // The sibling must *be* the title. Searching inside it would readmit the
    // unrelated `<figure>` above, whose caption names a different file.
    if (previous?.matches(TITLE_SELECTOR) === true) {
      for (const attr of TITLE_ATTRS) {
        const value = previous.getAttribute(attr);
        if (value !== null && value.trim() !== "") return value;
      }
      const text = textOf(previous);
      if (text !== "") return text;
    }
    node = node.parentElement;
  }
  return null;
}

/**
 * The language a page states in a code block's chrome rather than its markup.
 *
 * The last resort in `recoverCodeBlocks`' chain, and the only one that reads
 * text meant for a human. Pages that pre-highlight with Shiki emit
 * `<pre class="shiki shiki-themes …">` and no language at all, so on a growing
 * share of docs sites and engineering blogs the tab reading `Python` is the
 * only place the language survives.
 *
 * Everything found here goes through `@tiro/shared`'s allowlists, which is what
 * keeps `Copy` and `Output` — words that sit in exactly these positions — out
 * of the vault as fence languages.
 */
function languageFromChrome(pre: Element): string | null {
  const tab = tabLabelFor(pre);
  const fromTab = tab === null ? null : resolveLabel(tab);
  if (fromTab !== null) return fromTab;
  const title = titleLabelFor(pre);
  return title === null ? null : resolveLabel(title);
}

export function recoverCodeBlocks(doc: Document): void {
  unwrapChromaTables(doc);
  for (const pre of Array.from(doc.querySelectorAll("pre"))) {
    for (const gutter of Array.from(pre.querySelectorAll(GUTTERS))) {
      gutter.remove();
    }
    let code = pre.querySelector("code");
    if (code === null) {
      // Turndown's fenced-code rule needs a <code>, and Sphinx/docutils — so
      // Python's own docs and most of its ecosystem — emit `<pre>` with only
      // spans inside. Without one the whole block converts to prose: the
      // indentation goes, and Turndown escapes its way through the source.
      code = doc.createElement("code");
      while (pre.firstChild !== null) code.appendChild(pre.firstChild);
      pre.appendChild(code);
    }
    // Turndown already reads this one; leave it exactly as the page wrote it.
    if (classListOf(code).some((name) => /^language-./i.test(name))) continue;
    // Otherwise widen out from the element Turndown reads, one container at
    // a time, and stop at the first container that names a language.
    const language =
      languageFromClasses(code) ??
      languageFromAttrs(code) ??
      languageFromClasses(pre) ??
      languageFromAttrs(pre) ??
      // Containers get the narrow patterns only — see CONTAINER_LANG_PATTERNS.
      languageFromClasses(pre.parentElement, CONTAINER_LANG_PATTERNS) ??
      languageFromClasses(
        pre.parentElement?.parentElement ?? null,
        CONTAINER_LANG_PATTERNS,
      ) ??
      // Last: text the page wrote for a human, not markup. See
      // `languageFromChrome`.
      languageFromChrome(pre);
    if (language === null) continue;
    const classes = (code.getAttribute("class") ?? "").trim();
    code.setAttribute(
      "class",
      `${classes === "" ? "" : `${classes} `}language-${language.toLowerCase()}`,
    );
  }
  markCodeLanguages(doc);
}
