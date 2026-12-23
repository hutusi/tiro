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

import {
  languageFromFilename,
  languageFromLabel,
  normalizeUrl,
  PULL_QUOTE_MARK,
  SNAPSHOT_ID,
  snapshotAssetName,
} from "@tiro/shared";
import type TurndownService from "turndown";

/** Marks a recovered formula for the Turndown rule in clipper.ts. */
export const MATH_ATTR = "data-tiro-math";

/**
 * Carries a fence's language across Readability, which strips `class`.
 *
 * The second marker on the `MATH_ATTR` contract, and it exists for a narrower
 * reason: `_cleanClasses` removes the `class` attribute from every element
 * Readability returns, and Turndown reads a fence's language *only* from
 * `language-*` on the `<code>`. So the language this file works out is erased
 * between the two, and every one of the vault's 50 fences is bare — the whole
 * of `recoverCodeBlocks`' language handling, and the ten tests covering it, has
 * been dead on the shipping path since it was written, because those tests go
 * straight from `prepareForClipping` to `htmlToMarkdown` and never run
 * Readability. A `data-*` attribute survives untouched, so the language rides
 * one across and `restoreCodeLanguagesIn` puts the class back afterwards.
 */
export const CODE_LANG_ATTR = "data-tiro-lang";

const TEX_ANNOTATION = 'annotation[encoding="application/x-tex"]';

/** Rendered MathJax v2 output; the TeX lives in a sibling script tag. */
const MATHJAX_V2_RENDERED =
  ".MathJax_Preview, .MathJax, .MathJax_Display, .MathJax_SVG, .MathJax_SVG_Display, .MathJax_MathML";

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

function texFrom(element: Element): string | null {
  const annotation = element.querySelector(TEX_ANNOTATION);
  const annotated = annotation?.textContent?.trim();
  if (annotated !== undefined && annotated !== "") return annotated;
  // LaTeXML (arXiv's HTML papers) puts the source in an attribute instead.
  const math = element.matches("math")
    ? element
    : element.querySelector("math");
  const alt = math?.getAttribute("alttext")?.trim();
  return alt !== undefined && alt !== "" ? alt : null;
}

function isDisplay(element: Element): boolean {
  if (element.closest(".katex-display, .MathJax_Display") !== null) return true;
  if (element.getAttribute("display") === "block") return true;
  if (element.getAttribute("display") === "true") return true;
  const math = element.querySelector("math");
  return math?.getAttribute("display") === "block";
}

function marker(doc: Document, tex: string, display: boolean): Element {
  const span = doc.createElement("span");
  span.setAttribute(MATH_ATTR, display ? "display" : "inline");
  // Inline math has to survive on one line; a newline inside `$…$` ends it.
  span.textContent = display ? tex : tex.replace(/\s*\n\s*/g, " ");
  return span;
}

function replaceMath(doc: Document, element: Element): void {
  const tex = texFrom(element);
  // A page that renders math without shipping its source leaves us nothing to
  // write. Removing it beats letting Turndown flatten the glyphs into text
  // that changes the document's block structure (ADR 0003).
  const display = isDisplay(element);
  // Replace the display wrapper rather than the formula inside it, or the
  // wrapper survives as an empty block — but only when this formula is the
  // whole of it. Taking a wrapper that holds two formulas would delete the
  // sibling, and the `isConnected` check below would then skip it silently.
  const wrapper = element.closest(".katex-display");
  const target =
    wrapper !== null && wrapper.children.length === 1 ? wrapper : element;
  if (tex === null) {
    target.remove();
    return;
  }
  target.replaceWith(marker(doc, tex, display));
}

function normalizeMathJaxV2(doc: Document): void {
  const scripts = Array.from(
    doc.querySelectorAll('script[type^="math/tex"]'),
  ) as Element[];
  if (scripts.length === 0) return;
  // MathJax v2 keeps the TeX in the script and renders beside it, so the
  // rendered nodes are pure duplication once the scripts are converted.
  for (const rendered of Array.from(
    doc.querySelectorAll(MATHJAX_V2_RENDERED),
  )) {
    rendered.remove();
  }
  for (const script of scripts) {
    const tex = script.textContent?.trim() ?? "";
    if (tex === "") {
      script.remove();
      continue;
    }
    const display = (script.getAttribute("type") ?? "").includes(
      "mode=display",
    );
    script.replaceWith(marker(doc, tex, display));
  }
}

/**
 * LaTeXML — which is what arXiv's HTML papers are built with — lays every
 * displayed equation out as a table: one cell for the formula, one for the
 * equation number. The `<math>` inside is marked `display="inline"`, because
 * the display-ness lives in that table rather than on the element.
 *
 * Left alone it costs twice. The formula is inside a `<td>`, so it degrades to
 * inline math, and the table itself converts to a markdown table of mostly
 * empty cells wrapped around it. Every displayed equation in the paper reads
 * as a cramped inline formula in a four-column grid.
 */
function unwrapEquationTables(doc: Document): void {
  const tables = doc.querySelectorAll(
    "table.ltx_eqn_table, table.ltx_equationgroup",
  );
  for (const table of Array.from(tables)) {
    const holder = doc.createElement("div");
    for (const math of Array.from(table.querySelectorAll("math"))) {
      math.setAttribute("display", "block");
      const paragraph = doc.createElement("p");
      paragraph.appendChild(math);
      holder.appendChild(paragraph);
    }
    if (holder.childNodes.length === 0) continue;
    // The id travels with the content: a paper's equation references
    // (`#S4.E1`) point at the table, and dropping it here would leave them
    // pointing at nothing once the table is gone (ADR 0024).
    if (table.id !== "") holder.id = table.id;
    table.replaceWith(holder);
  }
}

function normalizeMath(doc: Document): void {
  // Same reasoning as `markCodeLanguages`: the marker is a private contract
  // between this file and a Turndown rule, and a page that writes one itself is
  // untrusted input the rule has no way to tell apart. `<span
  // data-tiro-math="display">` splits the paragraph it sits in into three
  // blocks and sets `has_math`, which turns every price on the page into a
  // formula — the failure `escapeLiteralDollars` exists to prevent.
  for (const stale of Array.from(doc.querySelectorAll(`[${MATH_ATTR}]`))) {
    stale.removeAttribute(MATH_ATTR);
  }
  normalizeMathJaxV2(doc);
  // Document order puts a container ahead of the `<math>` nested inside it, so
  // the container wins and the descendant is skipped as already detached.
  const candidates = Array.from(
    doc.querySelectorAll("span.katex, mjx-container, math"),
  );
  for (const element of candidates) {
    if (!element.isConnected) continue;
    replaceMath(doc, element);
  }
}

function classListOf(element: Element): string[] {
  return (
    (element.getAttribute("class") ?? "")
      // SyntaxHighlighter writes `class="brush: js;"` — one token, oddly spaced.
      .replace(/\s*:\s*/g, ":")
      .split(/\s+/)
      .map((name) => name.replace(/;$/, ""))
      .filter((name) => name !== "")
  );
}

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
 * A separate pass over the finished DOM rather than a line inside the loop
 * above, and that is what makes it complete: `recoverCodeBlocks` returns early
 * for a `<code>` that already declares `language-*`, which is the *common*
 * case — a page that marks its code up correctly — and a marker written only on
 * the recovery branch would leave exactly those pages bare. Reading the final
 * class state covers both branches with one rule.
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
 * never stripped and is found still in place below — does not carry a stray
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

function recoverCodeBlocks(doc: Document): void {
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
      // Last: text the page wrote for a human, not markup. See above.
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
function normalizeLinkTitles(doc: Document): void {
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
function stripRedundantListMarkers(doc: Document): void {
  for (const tag of Array.from(doc.querySelectorAll("li > .ltx_tag_item"))) {
    tag.remove();
  }
}

/**
 * Replace `<picture>` with the `<img>` it wraps.
 *
 * Turndown has no rule for `<picture>`, and it is not one of the element names
 * Turndown calls a block, so the element is inline: Turndown captures the
 * whitespace flanking its content and re-attaches it *around* whatever a rule
 * returns. A page that pretty-prints its markup puts a newline and an indent
 * before each `<source>`, so that flanking whitespace is real, and the image
 * lands several spaces into its line — which markdown reads as an indented code
 * block. The site then renders the literal text `![](…)` in a highlighted box
 * and the picture never appears. One clipped article lost all five of its
 * images this way; two more carry the same shape without having surfaced it.
 *
 * A Turndown rule cannot fix this. The flanking whitespace is added outside the
 * rule's return value, so trimming inside the replacement is a no-op — measured,
 * not assumed. Removing the wrapper in the DOM deletes the whitespace text
 * nodes themselves, which is the same move `unwrapChromaTables` makes for the
 * same reason: hand Turndown a shape it already converts correctly.
 *
 * The `<img>` keeps its own `src`, the fallback the page nominated. Choosing
 * among `<source srcset>` candidates would mean picking a resolution on the
 * reader's behalf from media queries this has no viewport to evaluate.
 */
function unwrapPictures(doc: Document): void {
  for (const picture of Array.from(doc.querySelectorAll("picture"))) {
    const img = picture.querySelector("img");
    // No <img> means the page relied entirely on <source srcset>, which
    // Turndown drops regardless. Leave it for Readability to discard.
    if (img === null) continue;
    picture.replaceWith(img);
  }
}

/**
 * The alt text LaTeXML writes on every figure image, which describes nothing:
 * "Refer to caption" on a captioned one, "[Uncaptioned image]" on the rest.
 */
const LATEXML_PLACEHOLDER_ALTS: ReadonlySet<string> = new Set([
  "Refer to caption",
  "[Uncaptioned image]",
]);

/**
 * Clear the alt text LaTeXML fills in when a paper gives none.
 *
 * Every image on an arXiv paper read "Refer to caption" — all 19 of KAN's —
 * which is a screen reader's whole account of the figure and the text that
 * stands in when the image fails to load. It says less
 * than an empty alt: the caption it points at is folded beside the image anyway
 * (ADR 0011), and "[Uncaptioned image]" points at nothing at all, landing in
 * the markdown as `![\[Uncaptioned image\]](…)`.
 *
 * Emptied rather than replaced with the caption, which would repeat the line
 * printed directly under it. Only on LaTeXML's own `ltx_graphics` and only on
 * an exact match, so an author who wrote either phrase keeps it.
 */
function clearLatexmlPlaceholderAlts(doc: Document): void {
  for (const image of Array.from(doc.querySelectorAll("img.ltx_graphics"))) {
    const alt = image.getAttribute("alt");
    if (alt !== null && LATEXML_PLACEHOLDER_ALTS.has(alt.trim())) {
      image.setAttribute("alt", "");
    }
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
function dropEmptyCitations(doc: Document): void {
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
function retagFontsAsSpans(doc: Document): void {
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
function retagXArticleBlocks(doc: Document): void {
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

/** Whether the page hides `element` or anything it sits in. */
function hiddenOrWithinHidden(element: Element): boolean {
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
 * Marks a pull quote across Readability, for `pullQuoteTurndownRule` (ADR
 * 0041). Found by this marker and never by tag, for the reason `FIGURE_ATTR`
 * gives: a quote that is a sibling of the container Readability picks comes
 * back renamed to `<div>`.
 */
export const PULL_QUOTE_ATTR = "data-tiro-pullquote";

/** What a page calls a pull quote: The Atlantic's CMS attribute, or the class
 * Substack, Literary Hub and most hand-written themes use. */
const PULL_QUOTE_CLASS = /^pull-?quote$/i;
const PULL_QUOTE_TAGS: ReadonlySet<string> = new Set([
  "ASIDE",
  "DIV",
  "P",
  "BLOCKQUOTE",
]);

/**
 * What a pull quote never holds. Substack's pull-quote block is a styled
 * container an author can fill with anything: Brad Montague's "Enjoy every
 * sandwich" puts a dialogue, a captioned picture and three more paragraphs in
 * one. That is the article itself rather than a line repeated from it, and it
 * stays the content it was.
 */
const NOT_IN_A_PULL_QUOTE =
  "img, picture, figure, video, audio, iframe, table, pre, ul, ol, h1, h2, h3, h4, h5, h6, hr";

function isPullQuote(element: Element): boolean {
  if (!PULL_QUOTE_TAGS.has(element.tagName)) return false;
  const named =
    element.hasAttribute("data-flatplan-pullquote") ||
    Array.from(element.classList).some((token) => PULL_QUOTE_CLASS.test(token));
  return named && element.querySelector(NOT_IN_A_PULL_QUOTE) === null;
}

/**
 * Mark every pull quote for `pullQuoteTurndownRule`, before Readability reads
 * the page, without changing what Readability decides about it.
 *
 * A pull quote is the sentence a magazine repeats in large type between its
 * paragraphs. The Atlantic writes each one as an `<aside>`, and Readability
 * removes every `<aside>` from what it returns, so "Lola's Story" lost all six.
 * The owner chose to keep them even though their words repeat the body's.
 *
 * **Readability still judges every quote**, the `<aside>` included, by the
 * same class, role, visibility and link density it would read on the page.
 * That is what this pass gives up rescuing: a quote whose wrapper says
 * `sidebar`, or that is mostly links (Lenny's Newsletter's "Listen on…"), is
 * dropped as it always was. Two earlier versions rescued more and broke more.
 * Re-tagging each quote as a `<blockquote>` holding its text directly, which
 * Readability does not score, dropped a pull quote beside the article that
 * main kept, and cost a link to one its target. Unwrapping a `<div>` around a
 * paragraph before Readability saw it published the content of a wrapper
 * marked `sidebar` (`pullQuoteHost` has the shapes).
 */
function markPullQuotes(doc: Document): void {
  // A page's own attributes are untrusted input, and this one is read back
  // after Readability with no record of who wrote it (see `markCodeLanguages`).
  for (const stale of Array.from(
    doc.querySelectorAll(`[${PULL_QUOTE_ATTR}]`),
  )) {
    stale.removeAttribute(PULL_QUOTE_ATTR);
  }
  const quotes = Array.from(
    doc.querySelectorAll("aside, div, p, blockquote"),
  ).filter(isPullQuote);
  // One quote, however many wrappers the page marked: the outermost speaks for
  // it. Settled before any re-tag, which empties the element an inner quote
  // would be found inside.
  const outermost = quotes.filter(
    (element) =>
      !quotes.some((other) => other !== element && other.contains(element)),
  );
  for (const element of outermost) {
    if ((element.textContent ?? "").trim() === "") continue;
    pullQuoteHost(element, doc).setAttribute(PULL_QUOTE_ATTR, "");
  }
}

/**
 * Marks an `<aside>` across Readability, for `dropAppendedAsides`. Found by
 * this marker and never by tag, because the one that matters comes back
 * renamed `<div>`.
 */
export const ASIDE_ATTR = "data-tiro-aside";

/**
 * Mark every `<aside>` left once pull quotes are taken out (`markPullQuotes`
 * makes those `<div>`s first), so the one Readability lets through can be
 * told apart after it.
 *
 * Readability deletes every `<aside>` from the article it returns — furniture
 * by its own reckoning (`_clean(articleContent, "aside")`). But a sibling of
 * the article that scores well enough is appended to it, and renamed `<div>`
 * first (`ALTER_TO_DIV_EXCEPTIONS`), and that rename is how an aside slips
 * past the rule. GitHub's blog follows each post with an `<aside>` of
 * promotional cards, "Explore more from GitHub", which scores 24 against a
 * threshold of 19.9 and was published at the foot of the article.
 *
 * Only an attribute is added, so every verdict Readability reaches is its own.
 */
function markAsides(doc: Document): void {
  // A page's own attributes are untrusted input, read back after Readability
  // with no record of who wrote them (see `markCodeLanguages`).
  for (const attr of [ASIDE_ATTR, CHOSEN_ATTR]) {
    for (const stale of Array.from(doc.querySelectorAll(`[${attr}]`))) {
      stale.removeAttribute(attr);
    }
  }
  for (const aside of Array.from(doc.querySelectorAll("aside"))) {
    aside.setAttribute(ASIDE_ATTR, "");
  }
}

/** What `dropAppendedAsides` took out that Readability had already read. */
export interface DroppedAsides {
  /** The text of the article's first paragraph, when it was in a dropped
   * aside: what Readability falls back on for an excerpt, read before. */
  firstParagraph: string | null;
}

/**
 * Marks the block Readability chose as its article, the moment it has chosen
 * it (`watchChosenArticle`), so the choice survives what it does afterwards.
 */
export const CHOSEN_ATTR = "data-tiro-article";

/** The score Readability left on `element`, or `null` if it scored none. */
function readabilityScore(element: Element): number | null {
  const score = (
    element as unknown as { readability?: { contentScore?: unknown } }
  ).readability?.contentScore;
  return typeof score === "number" ? score : null;
}

/**
 * Mark the block of Readability's article that it chose, among the ones its
 * sibling pass appended beside it.
 *
 * The chosen block is the element Readability scored highest, or an ancestor
 * of it: every step it takes from its best candidate goes up — to a common
 * ancestor of others nearly as good, to a parent scoring higher, out of a
 * wrapper with one child. So the block holding the highest score is the one.
 * How much either says has no part in it: the article can be the shorter.
 *
 * Read here, as the article is handed to `_prepArticle`, and not later. Its
 * clean-up replaces a wrapper holding one box with that box — copying the
 * wrapper's attributes down, which is how this mark survives, but not its
 * score — and a wrapper a class bonus made the best of all would leave a
 * sibling the best by the time the article is serialized.
 *
 * A tie between two blocks is no choice to read, and marks nothing.
 */
function markChosenArticle(article: Element): void {
  // Readability may try more than once, each time on a fresh copy.
  for (const stale of Array.from(
    article.querySelectorAll(`[${CHOSEN_ATTR}]`),
  )) {
    stale.removeAttribute(CHOSEN_ATTR);
  }
  let best = Number.NEGATIVE_INFINITY;
  const holders = new Set<Element>();
  for (const block of Array.from(article.children)) {
    for (const element of [block, ...Array.from(block.querySelectorAll("*"))]) {
      const score = readabilityScore(element);
      if (score === null || score < best) continue;
      if (score > best) holders.clear();
      best = score;
      holders.add(block);
    }
  }
  const [chosen] = holders;
  if (holders.size === 1 && chosen !== undefined) {
    chosen.setAttribute(CHOSEN_ATTR, "");
  }
}

/**
 * Have Readability mark the article it chose (`markChosenArticle`) as soon as
 * it has chosen it: `_prepArticle` is what it calls on its article right
 * after the sibling pass, before any of the clean-up that can replace the
 * chosen element.
 *
 * A private method. If a Readability release renames it, nothing is marked
 * and `dropAppendedAsides` drops nothing — an aside left in, which costs a
 * footer, rather than a guess, which can cost the article — and the tests that
 * expect the footer gone fail and say so.
 */
export function watchChosenArticle(reader: object): void {
  const internals = reader as {
    _prepArticle?: (this: unknown, article: Element) => unknown;
  };
  const prepare = internals._prepArticle;
  if (typeof prepare !== "function") return;
  internals._prepArticle = function (this: unknown, article: Element) {
    markChosenArticle(article);
    return prepare.call(this, article);
  };
}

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

/**
 * Marks a box `keepMediaBoxesThroughCleanup` rescued, so a pass after
 * Readability can ask what main's article held. `articleLeadIn` reads the
 * article to decide whether Readability kept the page's header, and a rescued
 * box repeating the cover picture is not evidence that it did.
 */
export const RESCUED_ATTR = "data-tiro-rescued";

/** Take both markers off a page that wrote them itself, before anything here
 * does — `markHiddenMediaBoxes` says why. */
function clearMediaMarkers(doc: Document): void {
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
function markHiddenMediaBoxes(doc: Document): void {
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
 * Drop what Readability kept of an `<aside>`, from the article element it is
 * about to return — finishing its own rule for the one aside its sibling pass
 * renamed out of reach (`markAsides`). Any marked element still here was
 * renamed, since Readability deletes every aside that was not. Called from
 * Readability's `serializer`, where its article is handed over whole.
 *
 * Not the article itself, which Readability renames as it does a sibling:
 * an article written inside an `<aside>` comes back marked too. It is told
 * apart by Readability's own choice, marked as it was made
 * (`watchChosenArticle`). With no choice marked, nothing is dropped: an aside
 * left in costs a footer, while the wrong one dropped costs the article.
 */
export function dropAppendedAsides(article: Element): DroppedAsides {
  const dropped: DroppedAsides = { firstParagraph: null };
  const chosen = article.querySelector(`[${CHOSEN_ATTR}]`);
  const marked = Array.from(article.querySelectorAll(`[${ASIDE_ATTR}]`));
  if (chosen !== null) {
    const first = article.querySelector("p");
    for (const aside of marked) {
      // Inside one already dropped, or the article, or part of it.
      if (!article.contains(aside)) continue;
      if (aside.contains(chosen) || chosen.contains(aside)) continue;
      if (first !== null && aside.contains(first)) {
        dropped.firstParagraph = (first.textContent ?? "").trim();
      }
      aside.remove();
    }
  }
  // The marks have done their work; nothing after Readability reads them.
  for (const attr of [ASIDE_ATTR, CHOSEN_ATTR]) {
    for (const kept of Array.from(article.querySelectorAll(`[${attr}]`))) {
      kept.removeAttribute(attr);
    }
  }
  return dropped;
}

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

/** Readability's `DIV_TO_P_ELEMS`: a `<div>` holding none of these, at any
 * depth, is one it turns into a paragraph itself. */
const READABILITY_BLOCKS = "blockquote, dl, div, img, ol, p, pre, table, ul";

/**
 * The element that carries a pull quote's marker across Readability: the one
 * that is still there when Readability has made of the page what it would
 * anyway, so the quote's text sits in a paragraph wherever Readability puts
 * one, which is what its sibling rule takes and where an anchor is placed.
 *
 * - **An `<aside>`** becomes the `<div>` Readability would have judged had it
 *   not deleted every aside, keeping every attribute, and is then one.
 * - **A `<p>` or a `<blockquote>`** carries its own marker.
 * - **A `<div>` around one paragraph** leaves the marker on the paragraph.
 *   Readability replaces such a `<div>` with its paragraph unless it is linky,
 *   having first judged the `<div>` and dropped it if its class or role says
 *   sidebar; either way the marker goes where the text goes.
 * - **A `<div>` around text** becomes a paragraph of it, keeping every
 *   attribute. Readability does the same, but builds a new paragraph and the
 *   marker would be lost with the old element.
 * - **A `<div>` around more** carries its own marker, kept or cleaned as
 *   Readability decides.
 */
function pullQuoteHost(element: Element, doc: Document): Element {
  const quote =
    element.tagName === "ASIDE" ? retagged(element, "div", doc) : element;
  if (quote.tagName !== "DIV") return quote;
  // Counted as Readability's `_hasSingleTagInsideElement` counts: elements,
  // and text with something in it. A comment beside the paragraph — a Vue
  // `<!---->` placeholder — is neither, and counting it left the marker on a
  // wrapper Readability then replaced with the unmarked paragraph.
  const content = Array.from(quote.childNodes).filter(
    (node) =>
      node.nodeType === 1 ||
      (node.nodeType === 3 && (node.textContent ?? "").trim() !== ""),
  );
  const only = content.length === 1 ? content[0] : undefined;
  if (only !== undefined && (only as Element).tagName === "P") {
    return only as Element;
  }
  return quote.querySelector(READABILITY_BLOCKS) === null
    ? retagged(quote, "p", doc)
    : quote;
}

/** `element` as a `tag`, with every attribute and child it had, in its
 * place. */
function retagged(element: Element, tag: string, doc: Document): Element {
  const replacement = doc.createElement(tag);
  for (const attribute of Array.from(element.attributes)) {
    replacement.setAttribute(attribute.name, attribute.value);
  }
  for (const child of Array.from(element.childNodes)) {
    replacement.appendChild(child);
  }
  element.replaceWith(replacement);
  return replacement;
}

/**
 * Write a marked pull quote as a blockquote opening with `PULL_QUOTE_MARK`, on
 * a line of its own, which is how the site tells it from a quotation. The
 * prefixing is Turndown's own blockquote rule, so the quote is one top-level
 * block that `zh.md` aligns with like any other.
 */
export const pullQuoteTurndownRule: TurndownService.Rule = {
  filter: (node) => node.getAttribute?.(PULL_QUOTE_ATTR) != null,
  replacement: (content) => {
    const body = content.replace(/^\n+|\n+$/g, "");
    if (body.trim() === "") return "";
    return `\n\n${`${PULL_QUOTE_MARK}\n${body}`.replace(/^/gm, "> ")}\n\n`;
  },
};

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
 * Inline elements a caption may carry into a paragraph.
 *
 * An allow-list, not a list of blocks to reject, because the two failures are
 * not symmetric. An inline element missing from this list costs a figure,
 * which then converts exactly as it does today. A *block* element missing from
 * a reject-list costs the promise this pass exists to make: Turndown puts
 * blank lines around anything it calls a block, and the single block becomes
 * several, which is the alignment contract in ADR 0003. Turndown's block set
 * is long — section, article, aside, dl, hr and more — and a reject-list would
 * have to stay in sync with the library to stay correct.
 */
const CAPTION_INLINE: ReadonlySet<string> = new Set([
  "A",
  "ABBR",
  "B",
  "BDI",
  "BDO",
  "BR",
  "CITE",
  "CODE",
  "DEL",
  "DFN",
  "EM",
  "I",
  "IMG",
  "INS",
  "KBD",
  "MARK",
  "Q",
  "RP",
  "RT",
  "RUBY",
  "S",
  "SAMP",
  "SMALL",
  "SPAN",
  "STRONG",
  "SUB",
  "SUP",
  "TIME",
  "U",
  "VAR",
  "WBR",
]);

/** Children that carry content; whitespace between tags does not. */
function meaningfulChildren(element: Element): Node[] {
  return Array.from(element.childNodes).filter((node) => {
    if (node.nodeName === "#comment") return false;
    if (node.nodeName === "#text") {
      return (node.textContent ?? "").trim() !== "";
    }
    return true;
  });
}

/** True when everything inside `root` is content a paragraph can hold. */
function isFoldableContent(root: Element): boolean {
  for (const element of Array.from(root.querySelectorAll("*"))) {
    if (!CAPTION_INLINE.has(element.nodeName)) return false;
    // A recovered display formula emits its own blank lines (mathTurndownRule),
    // and a <p> is not one of the BLOCK_HOSTILE contexts that demote it to
    // inline — so it would split the block from inside an allowed <span>.
    if (element.getAttribute(MATH_ATTR) === "display") return false;
  }
  return true;
}

/** True when any ancestor of `node` is a link. */
function insideLink(node: Element): boolean {
  let current: Node | null = node.parentNode;
  while (current !== null) {
    if (current.nodeName === "A") return true;
    current = current.parentNode;
  }
  return false;
}

/**
 * The link wrapping `image` inside `figure`, if the figure holds one.
 *
 * A captioned image linking to its full-size version is the common lightbox
 * shape; rebuilding the paragraph from the image alone would silently drop it.
 */
function linkWrapping(image: Element, figure: Element): Element | null {
  let current: Node | null = image.parentNode;
  while (current !== null && current !== figure) {
    if (current.nodeName === "A") return current as Element;
    current = current.parentNode;
  }
  return null;
}

/**
 * Elements that may be dropped from between a link and its image.
 *
 * The test a wrapper has to pass is that removing it leaves the markdown
 * unchanged. `<div>`, `<p>` and `<span>` carry no meaning of their own around
 * a lone image, so `<a><div><img></div></a>` and `<a><img></a>` convert
 * identically. `<p>` is on the list because **Readability rewrites a wrapper
 * `<div>` into one**: by the time this runs, Substack's shape is
 * `<a><p><img></p></a>`, and leaving `<p>` off meant the fold quietly stopped
 * happening for the one page shape the wrapper handling exists for. `<em>`,
 * `<del>`, `<code>` and their kind do not: dropping `<del>` turns
 * `[~~![](x)~~](full)` into `[![](x)](full)`, which says the page struck the
 * image through when it did not.
 *
 * An allow-list, so an element nobody has considered leaves the figure
 * unfolded rather than being silently discarded.
 */
const DISPOSABLE_WRAPPERS: ReadonlySet<string> = new Set(["DIV", "P", "SPAN"]);

/**
 * True when `link` holds `image` through a chain of disposable wrappers and
 * nothing else — no sibling at any depth, and nothing between them that means
 * something.
 *
 * Structural rather than a text test, because what has to be protected here is
 * not all textual: an `<hr>` or an `<svg>` beside the image carries no text but
 * is still content, and `<em>` carries no text of its own at all.
 */
function isWrapperChain(link: Element, image: Element): boolean {
  let current: Element = link;
  while (current !== image) {
    const children = meaningfulChildren(current);
    const [only] = children;
    if (children.length !== 1 || only === undefined) return false;
    // "#text" and "#comment" cannot wrap anything, and the walk has to reach
    // the image for the chain to be one.
    if (only.nodeName.startsWith("#")) return false;
    if (only !== image && !DISPOSABLE_WRAPPERS.has(only.nodeName)) return false;
    current = only as Element;
  }
  return true;
}

/**
 * Make `image` the link's only child, dropping the layout elements between.
 *
 * A wrapper is usually a `<div>`, which Turndown calls a block and therefore
 * surrounds with blank lines — *inside* the paragraph being built, splitting
 * the block this pass promises is one. Removing it hands Turndown the shape it
 * already converts correctly, exactly the move `unwrapPictures` makes and for
 * the same reason.
 *
 * Discarding the link's children wholesale is safe only because `isWrapperChain`
 * has established there is nothing among them to lose: one meaningful child at
 * every step from the link down to the image.
 */
function unwrapWrappers(link: Element, image: Element): void {
  if (link.firstChild === image && link.childNodes.length === 1) return;
  while (link.firstChild !== null) link.removeChild(link.firstChild);
  link.appendChild(image);
}

/**
 * The picture a figure holds — its image, or the link wrapping it — or `null`
 * when that link carries anything besides the image.
 *
 * The site reads a link as a picture only when an image is its sole content
 * (`isPicture` in `apps/site/src/lib/render.ts`). A wrapper holding overlay
 * text converts to `[![](x)Zoom](full)`, which the renderer declines to make a
 * figure of — so folding it would produce a block that buys nothing and quietly
 * disagrees with the contract in ADR 0011. The two definitions have to move
 * together; this is the clipper's half of that.
 */
function pictureOf(image: Element, figure: Element): Element | null {
  const link = linkWrapping(image, figure);
  if (link === null) return image;
  // Wrapper elements between the link and its image are fine — Substack ships
  // `<a><div><img></div></a>`, the shape `inlineLinkRule` exists to flatten
  // (see markdown.ts), and it flattens to `[![](x)](full)`, exactly what the
  // site reads as a picture. `unwrapWrappers` below drops them so Turndown
  // never sees the block element.
  //
  // The chain must be checked structurally rather than by asking whether the
  // link holds any text. `<a><div><img></div><hr></a>` has no text at all, so
  // a text check calls it "nothing but the image" and the unwrap then deletes
  // the `<hr>`. Requiring one meaningful child at every step is what makes
  // that unwrap lossless by construction — and it rejects overlay text on the
  // same rule, since `<span>Zoom</span>` is a second child.
  if (!isWrapperChain(link, image)) return null;
  return link;
}

/**
 * True when every line break in the caption survives the fold.
 *
 * Turndown writes a `<br>` as `"  \n"`, so two in a row make a blank line —
 * and a blank line ends the block this pass promises is one. A break at the
 * very start does the same, because the separator inserted before the caption
 * is itself a break. A single break between lines, or one at the end, keeps
 * the block whole and is worth allowing: captions marked up over two lines
 * are common, and rejecting them would cost figures for nothing.
 *
 * Flattened across nesting, because `<em>A<br><br>B</em>` produces the same
 * blank line as `A<br><br>B` does.
 */
function breaksAreSafe(source: Element): boolean {
  const sequence: ("break" | "content")[] = [];
  const collect = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeName === "BR") {
        sequence.push("break");
      } else if (child.nodeName === "#text") {
        if ((child.textContent ?? "").trim() !== "") sequence.push("content");
      } else if (child.nodeName === "IMG") {
        sequence.push("content");
      } else {
        collect(child);
      }
    }
  };
  collect(source);
  if (sequence[0] === "break") return false;
  return !sequence.some(
    (kind, index) => kind === "break" && sequence[index - 1] === "break",
  );
}

/**
 * The element whose children hold the caption's inline content, or `null` when
 * the caption carries anything a paragraph cannot absorb.
 */
function captionSource(caption: Element): Element | null {
  const children = meaningfulChildren(caption);
  const [only] = children;
  // A caption marked up as a single paragraph is the common shape and unwraps
  // cleanly — but only when that paragraph is the caption's *whole* content.
  // `Lead<p>Rest</p>Tail` is not that shape, and unwrapping it would publish
  // `Rest` and silently drop the rest of the sentence.
  const source =
    children.length === 1 && only?.nodeName === "P"
      ? (only as Element)
      : caption;
  if (!isFoldableContent(source) || !breaksAreSafe(source)) return null;
  return source;
}

/**
 * What a video becomes when nothing better can be said: its link text, and its
 * poster's alt text. The page's own label wins when it gives one.
 */
const VIDEO_LABEL = "Video";

/**
 * Brackets the text the clipper gives an element so that Readability keeps it
 * — `keepVideosThroughReadability`'s for a video — so text that came from it
 * can be told from text an author wrote. A private-use character: no page's
 * metadata carries one by accident, and it is not whitespace, so the paragraph
 * still reads as holding text.
 */
const KEEP_MARK = "\uE000";
const VIDEO_PLACEHOLDER = `${KEEP_MARK}${VIDEO_LABEL}${KEEP_MARK}`;

/**
 * What a figure the page draws with script becomes in the clip: the text of the
 * link back to the page, which is the one place the figure still works.
 */
const FIGURE_LABEL = "Interactive figure";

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

/** A video or picture address a reader can follow: http(s), resolved against
 * the page. `blob:` is what a streaming player hands its `<video>`, and it
 * means nothing outside the tab that made it; `data:` would put the file in
 * the markdown. */
export function followableUrl(
  value: string | null,
  base: string,
): string | null {
  if (value === null || value.trim() === "") return null;
  try {
    const url = new URL(value.trim(), base);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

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
 * Readability's `_fixLazyImages` tests, copied from `Readability.js` (0.6.0,
 * ~2389). An attribute whose value looks like an image address becomes an
 * image — and on a `<figure>` with no image inside, a new `<img>` appended to
 * it. A figure, or anything in it, carrying one is an image the page has yet to
 * load, not a figure it draws.
 */
const LAZY_SRCSET = /\.(jpg|jpeg|png|webp)\s+\d/;
const LAZY_SRC = /^\s*\S+\.(jpg|jpeg|png|webp)\S*\s*$/;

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

function looksLikeLazyImage(element: Element): boolean {
  for (const attr of Array.from(element.attributes)) {
    if (LAZY_SRCSET.test(attr.value) || LAZY_SRC.test(attr.value)) return true;
    // A picture painted as a background is an image too, and one this would
    // otherwise replace with a description of nothing.
    if (attr.name === "style" && /url\(/i.test(attr.value)) return true;
  }
  return false;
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

/** Text with its whitespace collapsed, as a reader sees it. */
function collapsed(text: string | null): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * True when Readability would remove `element` before reading it: hidden, or
 * named or cast as furniture. The pass below replaces a chart's whole inside,
 * so whatever it keeps from there is no longer Readability's to judge — and a
 * caption it has already ruled out must not be published on its behalf.
 */
function readabilityRemoves(element: Element): boolean {
  if (pageHides(element)) return true;
  const names = `${element.getAttribute("class") ?? ""} ${element.getAttribute("id") ?? ""}`;
  if (UNLIKELY_CANDIDATES.test(names) && !MAYBE_A_CANDIDATE.test(names)) {
    return true;
  }
  return UNLIKELY_ROLES.has(element.getAttribute("role") ?? "");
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

/**
 * Fold every figure in already-extracted article HTML.
 *
 * Runs **after** Readability, unlike everything else in this file, and that is
 * the whole point. Readability decides what to keep by reading attributes —
 * `hidden`, `aria-hidden`, inline `display: none`, and the class and id names
 * it scores against — and folding replaces the elements carrying them. Done
 * first, `<figure hidden>` became a plain `<p>` and Readability then published
 * an image the page had deliberately hidden; a `hidden` wrapper inside the
 * figure's link did the same. Verified end to end, both ways round.
 *
 * Guarding those attributes instead would mean re-deriving Readability's
 * selection rules here, which this file already knows better than to attempt:
 * `unhideGuessedHeaderTables` exists only because one of those rules is a
 * regex over class names. Running afterwards means no fold can change what was
 * selected, whatever attributes it drops.
 *
 * Safe this late because the shapes it needs survive extraction: Readability
 * keeps `<figure>` and `<figcaption>`, and `<picture>` was already unwrapped
 * before it.
 *
 * Takes a `Document` only to borrow its implementation for a scratch document;
 * the HTML passed in is what gets folded.
 */
export function foldFiguresIn(html: string, doc: Document): string {
  const scratch = doc.implementation.createHTMLDocument("");
  scratch.body.innerHTML = html;
  foldFigureCaptions(scratch);
  return scratch.body.innerHTML;
}

/**
 * Fold a `<figure>`'s caption into the same paragraph as its image.
 *
 * Turndown has no figure rule, so `<figure>`/`<figcaption>` convert as two
 * plain blocks: a markdown image, a blank line, then an ordinary paragraph.
 * Nothing downstream can then tell the caption from the article's next
 * sentence — on an academic post a credit line reads as the author's own
 * prose, and 12 of the vault's 32 articles carry figures.
 *
 * Emitting a real `<figure>` was tried and reverted (ADR 0011): markdown
 * cannot express the association, so the rule emitted raw HTML, and raw HTML
 * is opaque to every service this pipeline provides. What markdown *can*
 * express is co-location — one paragraph holding both — which is what this
 * builds. The block stays a single block, so alignment and translation are
 * untouched, and the association cannot desync from the content because it is
 * the content's shape.
 *
 * A `<br>` rather than a bare newline: Turndown collapses whitespace in text
 * nodes, so a newline would leave the caption running on from the image, while
 * a hard break keeps the two legible as separate lines in the raw markdown.
 *
 * Runs after Readability — see `foldFiguresIn`, the exported entry point.
 *
 * Every bail-out below leaves the figure converting exactly as it does today.
 * That is the cheap direction: a figure that keeps reading as loose prose is
 * the defect this fixes, while a fold that guesses wrong drops content off the
 * page or breaks the one-block promise the site and `zh.md` both rely on.
 */
function foldFigureCaptions(doc: Document): void {
  for (const figure of Array.from(doc.querySelectorAll("figure"))) {
    // A link around the whole figure would swallow the caption:
    // `inlineLinkRule` flattens a link's content onto one line, so the
    // paragraph would open with a link rather than an image, the caption would
    // become clickable, and the site would not read it as a figure at all.
    if (insideLink(figure)) continue;
    const images = figure.querySelectorAll("img");
    // Exactly one, or which picture the caption describes is a guess.
    if (images.length !== 1) continue;
    const image = images[0];
    if (image == null) continue;
    const caption = figure.querySelector("figcaption");
    if (caption === null || (caption.textContent ?? "").trim() === "") continue;
    const source = captionSource(caption);
    if (source === null) continue;
    const picture = pictureOf(image, figure);
    if (picture === null) continue;
    // The figure must hold nothing beyond the picture and its caption.
    // Replacing it with a paragraph built from those two would drop anything
    // else it carries — a note after the caption, a stray sentence — and
    // losing content off the page is far worse than a caption that still
    // reads as prose.
    const children = meaningfulChildren(figure);
    if (
      children.length !== 2 ||
      !children.includes(picture) ||
      !children.includes(caption)
    ) {
      continue;
    }
    // Only now that nothing can still bail: this edits the link in place.
    if (picture !== image) unwrapWrappers(picture, image);
    const paragraph = doc.createElement("p");
    paragraph.appendChild(picture);
    paragraph.appendChild(doc.createElement("br"));
    while (source.firstChild !== null) {
      paragraph.appendChild(source.firstChild);
    }
    figure.replaceWith(paragraph);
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
function unwrapMediaWrappers(doc: Document): void {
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
 * Readability's `unlikelyCandidates` / `okMaybeItsACandidate` pair and its
 * `byline` regex, copied from `Readability.js:140` and `:150`.
 *
 * These are a *different* judgement from the one this pass exists to correct.
 * `_getClassWeight` gives an element a score and its regex contains `media`;
 * these delete a region outright, before scoring, and deliberately do not.
 * Keeping the two apart is what lets a gallery be rescued without a sidebar
 * being rescued alongside it.
 */
const UNLIKELY_CANDIDATES =
  /-ad-|ai2html|banner|breadcrumbs|combx|comment|community|cover-wrap|disqus|extra|footer|gdpr|header|legends|menu|related|remark|replies|rss|shoutbox|sidebar|skyscraper|social|sponsor|supplemental|ad-break|agegate|pagination|pager|popup|yom-remote/i;
const MAYBE_A_CANDIDATE = /and|article|body|column|content|main|shadow/i;
export const BYLINE = /byline|author|dateline|writtenby|p-author/i;

/**
 * Readability's `negative` regex (`Readability.js:146`) with the single token
 * `media` removed — the one collision this pass exists to correct.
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
const NEGATIVE_EXCEPT_MEDIA =
  /-ad-|hidden|^hid$| hid$| hid |^hid |banner|combx|comment|com-|contact|footer|gdpr|masthead|meta|outbrain|promo|related|scroll|share|shoutbox|sidebar|skyscraper|sponsor|shopping|tags|widget/i;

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
function readabilityHides(element: Element): boolean {
  if (element.hasAttribute("hidden")) return true;
  if (
    element.getAttribute("aria-hidden") === "true" &&
    !classListOf(element).includes("fallback-image")
  ) {
    return true;
  }
  const style = (element as HTMLElement).style;
  return style?.display === "none" || style?.visibility === "hidden";
}

/**
 * True when the page hides `element` itself, by any means a detached DOM can
 * read: Readability's own test, or a class that spells `display: none`
 * (`hidesElement`, which counts `md:hidden` as hidden because no viewport is
 * here to say otherwise). A stylesheet rule is out of reach, since there is no
 * stylesheet in scope. Ancestors are the caller's to walk.
 */
export function pageHides(element: Element): boolean {
  return (
    readabilityHides(element) ||
    classListOf(element).some((token) => hidesElement(token, element))
  );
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
function declassifyCodeWrappers(doc: Document): void {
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

/**
 * Utility classes that contain a visibility word without hiding the element —
 * the collisions this pass exists to correct, named one at a time.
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
 * before this pass ran. Worse, the comment here argued they were fine as
 * "conditionally hidden, the same category as `md:hidden`" *after* `md:hidden`
 * had already been moved to the refusing side, so the category had been settled
 * the other way and half of it was left behind.
 *
 * Matching the way Readability does and naming the exceptions is what keeps the
 * two halves consistent: a class hides its element unless this file can say
 * exactly why it does not.
 *
 * Readability catches `class="hidden"` here alone — `_isProbablyVisible` reads
 * the inline style attribute, and there is no stylesheet in scope to ask — so
 * this test is the only thing standing between the unwrap and republishing an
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
 *   Readability was excluding it before this pass ran. Refusing costs the block
 *   nothing it was not already losing; admitting publishes markup the page did
 *   not render.
 *
 * A doubly-prefixed token (`md:data-[x]:hidden`) is unanswerable for the same
 * reason and is refused with them.
 */
function hidesElement(token: string, element: Element): boolean {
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
function holdsOnlyCode(div: Element, seen: Set<Element> = new Set()): boolean {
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

/**
 * Drop the one LaTeXML class name that makes Readability delete a data table.
 *
 * `_removeUnlikelyCandidates` tests an element's class and id against a
 * boilerplate regex before any scoring happens, and that regex contains
 * `header`. LaTeXML marks a table whose header row it inferred with
 * `ltx_guessed_headers` — which contains that substring — so the whole table
 * is deleted as site furniture. On one clipped paper three data tables went
 * this way while their `<figcaption>`s survived, leaving captions promising
 * tables that are not there and nine cross-references pointing at nothing.
 *
 * Scoped to this single class, because it is the only collision in the corpus
 * that is wrong. `ltx_pagination` also matches, and there the regex is right:
 * those are page-break markers and Readability should drop them.
 *
 * The class carries no meaning downstream — Readability strips classes from
 * its output anyway — so removing it costs nothing and is not a rewrite of
 * the table's structure, unlike the passes below.
 */
function unhideGuessedHeaderTables(doc: Document): void {
  for (const node of Array.from(doc.querySelectorAll(".ltx_guessed_headers"))) {
    node.classList.remove("ltx_guessed_headers");
  }
}

/**
 * Give a headerless table a header row taken from its own first row.
 *
 * GFM has no way to write a table without one, so the Turndown plugin
 * synthesizes an empty one — `|     |     |` above the divider — whenever the
 * first row is all `<td>`. The result is a blank leading row *and* a first row
 * of real headings still rendered as data. arXiv never uses `<thead>`, so all
 * 51 tables in one paper and 7 in another arrived this way.
 *
 * Promoting the row is the better of the two available lies: the cells a page
 * lays out first are the ones it means as headings, which is what a browser
 * shows for the same markup. Tables that already declare a header, in `<thead>`
 * or with `<th>` in the first row, are left alone.
 */
function promoteTableHeaders(doc: Document): void {
  for (const table of Array.from(doc.querySelectorAll("table"))) {
    if (table.querySelector("thead") !== null) continue;
    const row = table.querySelector("tr");
    if (row === null || row.querySelector("th") !== null) continue;
    const cells = Array.from(row.children).filter(
      (cell) => cell.tagName === "TD",
    );
    if (cells.length === 0 || cells.length !== row.children.length) continue;
    for (const cell of cells) {
      const heading = doc.createElement("th");
      for (const attribute of Array.from(cell.attributes)) {
        heading.setAttribute(attribute.name, attribute.value);
      }
      while (cell.firstChild !== null) heading.appendChild(cell.firstChild);
      cell.replaceWith(heading);
    }
    const head = doc.createElement("thead");
    // Take the row's position, not the table's: a caption or colgroup may come
    // first, and <thead> has to follow them to stay in a valid table.
    row.replaceWith(head);
    head.appendChild(row);
  }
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

/** Readability's own words for a class that holds an article (its
 * `REGEXPS.positive`) and for one that does not (`REGEXPS.negative`). */
const BODY_CLASS =
  /article|body|content|entry|hentry|h-entry|main|page|post|text|blog|story/i;
const NOT_BODY_CLASS =
  /-ad-|hidden|banner|combx|comment|com-|contact|footer|gdpr|masthead|media|meta|outbrain|promo|related|scroll|share|shoutbox|sidebar|skyscraper|sponsor|shopping|tags|widget/i;

/** A stretch of body has paragraphs of its own; a footnote, a callout or a
 * pull quote has one. */
const MIN_PART_PARAGRAPHS = 2;
/** What may sit between two stretches: an ad slot's label, not prose. */
const MAX_GAP_TEXT = 100;
/** Anything a reader would miss if the stretches closed up over it. */
const GAP_CONTENT = new Set([
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "FIGURE",
  "IMG",
  "PICTURE",
  "VIDEO",
  "AUDIO",
  "IFRAME",
  "TABLE",
  "PRE",
  "BLOCKQUOTE",
  "UL",
  "OL",
  // A thematic break is the page saying the stretches are apart: Dario
  // Amodei's essay rules one off before its acknowledgments.
  "HR",
]);

/**
 * An article the page split into several bodies, joined back into one.
 *
 * Ars Technica puts each stretch of an article in its own
 * `div.post-content.post-content-double`, each in its own grid row with an ad
 * slot between, all inside one `<article>`. They are cousins, not siblings, so
 * Readability's joining of a top candidate's siblings never reaches them: it
 * scored the three bodies apart and kept the last — five of fourteen
 * paragraphs, opening mid-argument.
 *
 * Joined, into the first and in page order, only when every one of these holds
 * — because the same shape, a class repeated inside one article, is also how
 * pages mark things that must stay apart:
 *
 * - **One `<article>`**, so an index page's teasers never run together.
 * - **The same class, one Readability scores as the body**, so a thread of
 *   `comment-content` blocks is never merged.
 * - **Each a real stretch**: at least two paragraphs of its own. Substack's
 *   `footnote-content` blocks, callouts and pull quotes have one or two.
 * - **Nothing between them a reader would miss**: no heading, figure, table,
 *   list, quote or code, and no more text than an ad slot's label. That is
 *   what tells Ars's ad-split body from an org-mode export or a wiki, whose
 *   same-class section bodies each follow their own heading and would be
 *   pulled away from it. All or nothing: one gap with content keeps the
 *   whole group apart.
 */
export function joinSplitArticleBodies(doc: Document): void {
  for (const article of Array.from(doc.querySelectorAll("article"))) {
    const groups = new Map<string, Element[]>();
    for (const el of Array.from(article.querySelectorAll("[class]"))) {
      const cls = (el.getAttribute("class") ?? "").trim();
      if (!BODY_CLASS.test(cls) || NOT_BODY_CLASS.test(cls)) continue;
      // A nested <article> is its own article, joined on its own turn.
      if (el.parentElement?.closest("article") !== article) continue;
      const paragraphs = Array.from(el.children).filter(
        (c) => c.tagName === "P",
      ).length;
      if (paragraphs < MIN_PART_PARAGRAPHS) continue;
      const key = cls.split(/\s+/).sort().join(" ");
      groups.set(key, [...(groups.get(key) ?? []), el]);
    }
    for (const parts of groups.values()) {
      const outermost = parts.filter(
        (part) =>
          !parts.some((other) => other !== part && other.contains(part)),
      );
      if (outermost.length < 2 || !onlyChromeBetween(doc, article, outermost)) {
        continue;
      }
      const [first, ...rest] = outermost;
      if (first === undefined) continue;
      for (const part of rest) {
        while (part.firstChild !== null) first.appendChild(part.firstChild);
        part.remove();
      }
    }
  }
}

/** A class or id token that names an ad slot: `ad`, `ads`, `ad-wrapper`,
 * `ad--mid-content`, `cns-ads-stage`, `advertisement`, `adsbygoogle`. Matched
 * per token, never as a substring, so `load-more`, `shadow` and `header` do
 * not. */
const AD_TOKEN =
  /^(?:ads?|advert\w*|adsbygoogle|sponsored)$|^ads?[-_]|[-_]ads?(?:[-_]|$)/i;

function isAdSlot(el: Element): boolean {
  const tokens = [
    ...(el.getAttribute("class") ?? "").split(/\s+/),
    ...(el.id === "" ? [] : [el.id]),
  ];
  return tokens.some((token) => token !== "" && AD_TOKEN.test(token));
}

/**
 * Whether what lies between consecutive `parts` (in document order) is
 * chrome — wrappers, and ad slots with whatever they hold — rather than
 * content.
 *
 * An ad slot is skipped whole: Ars's are empty in the page as served, which
 * is all the processor ever sees, but a reader's browser has filled them by
 * the time they clip, with an iframe, an image and an "Advertisement" label —
 * and taken for content, those kept every desktop clip at its last stretch.
 */
function onlyChromeBetween(
  doc: Document,
  article: Element,
  parts: readonly Element[],
): boolean {
  const gapText = parts.map(() => 0);
  const adSlots: Element[] = [];
  // SHOW_ELEMENT | SHOW_TEXT, as numbers: the constants live on the window.
  const walker = doc.createTreeWalker(article, 0x1 | 0x4);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (parts.some((part) => part.contains(node))) continue;
    if (adSlots.some((slot) => slot.contains(node))) continue;
    if (
      node.nodeType === 1 &&
      !parts.some((part) => node.contains(part)) &&
      isAdSlot(node as Element)
    ) {
      adSlots.push(node as Element);
      continue;
    }
    // How many parts come before this node; 1..n-1 is a gap between two.
    const before = parts.filter(
      (part) =>
        (part.compareDocumentPosition(node) &
          0x4) /* DOCUMENT_POSITION_FOLLOWING */ !==
        0,
    ).length;
    if (before < 1 || before >= parts.length) continue;
    if (node.nodeType === 1) {
      if (GAP_CONTENT.has((node as Element).tagName)) return false;
      continue;
    }
    gapText[before] =
      (gapText[before] ?? 0) + (node.textContent ?? "").trim().length;
    if ((gapText[before] ?? 0) > MAX_GAP_TEXT) return false;
  }
  return true;
}

/**
 * Contexts where a top-level block cannot live. Display math written as its
 * own `$$` block would either be mangled (a table cell turns the newlines
 * into `<br>`, which KaTeX then typesets literally) or escape the protection
 * that makes math safe: nested inside a list or blockquote the enclosing
 * block is a `list`, not a `math`, so it is not verbatim and the formula goes
 * to the translator. Inline math is protected wherever it appears, so nested
 * display math degrades to inline rather than to either of those.
 */
const BLOCK_HOSTILE = "td, th, li, blockquote, h1, h2, h3, h4, h5, h6";

export const ANCHOR_ATTR = "data-tiro-anchor";

/**
 * An id this is willing to carry into the vault, and the reason the whole
 * feature can ignore percent-encoding: every string matching this is its own
 * `decodeURIComponent`, so the fragment a link wrote and the id an element
 * carries are the same bytes either way. Anchored, because a page chooses these
 * and the value ends up inside an HTML attribute in a public article.
 */
const ANCHOR_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

/** Elements that hold a block's text directly — where an anchor can sit and
 * still be inline. */
const TEXT_HOST: ReadonlySet<string> = new Set([
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "TD",
  "TH",
  "FIGCAPTION",
  "DT",
  "DD",
  "CAPTION",
]);

/**
 * A link that says it is a footnote's way back to its reference.
 *
 * Four spellings, one per generator family that ships one:
 * `data-footnote-backref` (GFM, and so GitHub, Hugo and remark-gfm),
 * `class="footnote-backref"` (markdown-it), `class="footnote-back"
 * role="doc-backlink"` (Pandoc), and `rev="footnote"`, the HTML4 convention
 * hand-written pages still use.
 */
const FOOTNOTE_BACKREF = [
  "a[data-footnote-backref]",
  'a[rev="footnote"]',
  'a[role="doc-backlink"]',
  'a[class~="footnote-backref"]',
  'a[class~="footnote-back"]',
  'a[class~="footnote-return"]',
].join(",");

/** A region that says the notes inside it are footnotes. */
const FOOTNOTE_SECTION =
  '[data-footnotes], [role="doc-endnotes"], .footnotes, #footnotes';

/**
 * What a backref says when the markup says nothing about it.
 *
 * Return marks and nothing else, because telling one from a sentence is the
 * whole job: a note may link anywhere the article goes — "jump to the example
 * control" — and being inside a footnotes region says nothing about which of
 * its links is the way back.
 */
const BACKREF_MARK = /^[\u21a9\u21b0\u21b1\u2191\u23ce\u2b90\u2303^«‹]$/;

function looksLikeBackref(link: Element): boolean {
  const text = (link.textContent ?? "")
    // markdown-it and Pandoc write `↩︎` — the same arrow, with U+FE0E asking
    // for its text presentation rather than the emoji one.
    .replace(/[\ufe0e\ufe0f]/g, "")
    .trim();
  return BACKREF_MARK.test(text);
}

/**
 * Give a footnote reference back the `<a>` the page replaced it with.
 *
 * Sites increasingly enhance their footnotes into popovers or sidenotes, and
 * the usual way to do it is to swap the reference for a button: vale.rocks'
 * `footnotes.js` runs `reference.parentNode.replaceChild(button, reference)`
 * over every `sup a[data-footnote-ref]`, leaving
 * `<sup><button id="footnote-ref-1">1</button></sup>` with no `href` on it at
 * all. Readability then deletes it, because it deletes every `<button>`
 * (`_clean(articleContent, "button")`), and the whole reference goes with it —
 * the essay reads "should never be used" where the page says "should never¹ be
 * used", and the note's `↩` survives, being an ordinary link, pointing at an id
 * nothing carries any more. Both halves of the footnote are published and
 * neither can reach the other.
 *
 * **The lost href is recovered by reciprocity, not by knowing the site.** The
 * backref still says which id was the reference (`href="#footnote-ref-1"`) and
 * the `<li>` holding it says which id is the note (`id="footnote-1"`); that
 * pairing is the entire thing the enhancement destroyed. Every footnote
 * generator worth naming — GFM, markdown-it, Pandoc, Hugo, Eleventy — renders
 * notes as `<ol><li id=…>`, so reading the pairing off that shape covers all of
 * them without enumerating any of them.
 *
 * **One element in place of one element**, the rule `retagFontsAsSpans`
 * records: Readability scores candidates by what their subtree holds, so a
 * repair that changes the element count can change which container it picks.
 * `<button>` → `<a>` leaves the tree exactly as large as it was. It does move
 * link density, which `_cleanConditionally` reads — a footnote marker is one
 * character against a paragraph, so the shift is far below anything that
 * decides a verdict, and the corpus sweep is what would show otherwise.
 *
 * Restricted to `<button>` because that is the defect. `<button>` is the one
 * tag on Readability's unconditional delete list that pages put inline in
 * prose; a target that survives extraction is not broken, and an `<a>` target
 * never was. The other guards each close a way of being wrong: an empty
 * reference produces no markdown, so repairing it buys nothing (`producesLink`
 * draws the same line); a reference holding a link would become an `<a>` inside
 * an `<a>`, which markdown cannot express and which is why `anchorReplacement`
 * emits a span.
 *
 * **Reciprocity alone is not enough to know a footnote, which cost a review
 * round.** A numbered tutorial whose steps carry ids, linking at a `Run
 * example` button, satisfies it exactly — and the repair then published that
 * button's label as a paragraph of its own, chrome Readability had correctly
 * deleted, with the step and the button linking circularly at each other. So
 * the page has to say so. The markup declaring the link a backref
 * (`FOOTNOTE_BACKREF`) is enough on its own, and covers all four generator
 * families. A footnotes region (`FOOTNOTE_SECTION`) is **not**, which cost a
 * second review round: a note may link anywhere the article goes, and one
 * saying "jump to the example control" turned that control's button into the
 * note's reverse link — on a page whose real footnote was marked correctly and
 * repaired correctly beside it. Being in the region says nothing about *which*
 * of a note's links is the way back, so that path additionally requires the
 * link to read as one (`looksLikeBackref`), which is how a hand-written
 * `<section class="footnotes">` with a bare `↩` still works.
 *
 * Before `markInDocumentAnchors`, necessarily: that pass has to see this link
 * to count `#footnote-1` as referenced at all, and to mark the reference as the
 * target `#footnote-ref-1` needs. So this is the one place a *reference* is
 * created rather than found, widening that pass's bound by one link — ADR 0024
 * decision 14, which also corrects that ADR's claim that Readability is not at
 * fault for a lost target.
 */
function restoreFootnoteRefs(doc: Document): void {
  for (const backref of Array.from(doc.querySelectorAll("li[id] a[href]"))) {
    const href = backref.getAttribute("href") ?? "";
    // The same reading `referencedFragments` makes, for the same reasons: a
    // bare "#" addresses the top of the page, and `ANCHOR_ID` is what this file
    // is willing to write into a public article.
    if (!href.startsWith("#") || href.length < 2) continue;
    // The page must say this *link* is a backref — see the comment above. The
    // markup saying so is enough on its own; the region saying so is not.
    const declares = backref.matches(FOOTNOTE_BACKREF);
    const marks =
      backref.closest(FOOTNOTE_SECTION) !== null && looksLikeBackref(backref);
    if (!declares && !marks) continue;
    let refId: string;
    try {
      refId = decodeURIComponent(href.slice(1));
    } catch {
      continue;
    }
    // `closest`, not the matched ancestor: a note nested in an inner list must
    // pair with the item that actually carries an id.
    const noteId = backref.closest("li[id]")?.getAttribute("id") ?? "";
    if (!ANCHOR_ID.test(refId) || !ANCHOR_ID.test(noteId)) continue;
    // `getElementById`, never `querySelector`, for the reason `anchorTarget`
    // gives: `fn:1` is an id a page may choose and is not a valid selector.
    const reference = doc.getElementById(refId);
    if (reference === null) continue;
    if (reference.tagName.toUpperCase() !== "BUTTON") continue;
    // `producesLink`, not a text test: this file already has one definition of
    // "will this still be a link once Turndown is done", and an image-only
    // reference is exactly the shape the two disagree about.
    if (!producesLink(reference)) continue;
    if (reference.querySelector("a") !== null) continue;
    const link = doc.createElement("a");
    link.setAttribute("id", refId);
    link.setAttribute("href", `#${noteId}`);
    // Materialized: `childNodes` is live, and appendChild is moving its entries
    // out from under the iteration.
    for (const child of Array.from(reference.childNodes)) {
      link.appendChild(child);
    }
    reference.replaceWith(link);
  }
}

/**
 * Mark the elements an in-document link points at, so the anchor can be written
 * once Readability is out of the way.
 *
 * The third user of the contract ADR 0009 states: compute before Readability,
 * carry it across on a `data-*`, act after. Here the "compute before" half is
 * not a preference but a requirement in both directions — Readability keeps
 * `id`, `name` and hash hrefs, so the information survives on its own, but
 * `_prepArticle` *deletes* a `<p>` with no text in it, which is exactly the
 * hand-written `<p><a name="x"></a></p>` idiom. Inserting the anchor before
 * Readability would hand it to that deletion, and would change the child counts
 * `_isElementWithoutContent` and `_hasSingleTagInsideElement` judge by.
 *
 * Bounded to ids something actually links to. One arXiv paper carries 2257 ids
 * and 258 references; anchoring every id would put two thousand spans of pure
 * noise in the vault to no end.
 */
function markInDocumentAnchors(doc: Document): void {
  // Page-authored markers go first. Every marker pass in this file does this,
  // and it matters more here than for the others: this one's *value* is written
  // into an attribute that reaches a public page.
  for (const stale of Array.from(doc.querySelectorAll(`[${ANCHOR_ATTR}]`))) {
    stale.removeAttribute(ANCHOR_ATTR);
  }
  for (const id of referencedFragments(doc)) {
    const found = anchorTarget(doc, id);
    if (found === null) continue;
    // Appended, not assigned. Two empty named anchors in one paragraph —
    // `<p><a name="a"></a><a name="b"></a></p><h2>` — both hoist onto the same
    // heading, and overwriting meant the first link kept a target that was
    // never emitted. The separator is a space because `ANCHOR_ID` cannot
    // contain one, so the split is unambiguous.
    const host = hoistTarget(found) ?? found;
    const marked = host.getAttribute(ANCHOR_ATTR);
    host.setAttribute(ANCHOR_ATTR, marked === null ? id : `${marked} ${id}`);
  }
}

/**
 * Will this link still be a link once Turndown is done with it?
 *
 * Static site generators end every heading with a self-referential permalink —
 * an empty `<a>`, or one holding only an `<svg>` icon — and `inlineLinkRule`
 * drops a link whose content flattens to nothing, exactly as it should. Counting
 * one as a reference would anchor every heading on such a site for a referrer
 * that no longer exists in the markdown. Mirrors the rule's own test, with the
 * one case where empty text still produces output: an image.
 */
function producesLink(link: Element): boolean {
  return (
    (link.textContent ?? "").trim() !== "" ||
    link.querySelector("img, picture") !== null
  );
}

function referencedFragments(doc: Document | DocumentFragment): Set<string> {
  const referenced = new Set<string>();
  for (const link of Array.from(doc.querySelectorAll("a[href]"))) {
    const href = link.getAttribute("href") ?? "";
    // A bare "#" addresses the top of the page, not an id.
    if (!href.startsWith("#") || href.length < 2) continue;
    if (!producesLink(link)) continue;
    let id: string;
    try {
      id = decodeURIComponent(href.slice(1));
    } catch {
      continue;
    }
    if (ANCHOR_ID.test(id)) referenced.add(id);
  }
  return referenced;
}

function anchorTarget(doc: Document, id: string): Element | null {
  // `getElementById`, never `querySelector("#" + id)`: `bib.bib4` and `fn:1`
  // are ids a page is entitled to choose and neither is a valid CSS selector,
  // so building a selector out of one either throws or matches the wrong thing.
  const byId = doc.getElementById(id);
  if (byId !== null) return byId;
  for (const named of Array.from(doc.querySelectorAll("[name]"))) {
    if (named.getAttribute("name") === id) return named;
  }
  return null;
}

/**
 * `<p><a name="x"></a></p>` — the hand-written anchor, and the one shape whose
 * target does not survive at all: Readability removes a paragraph with no text
 * in it. Marking the element *after* it keeps the link working, and is what the
 * page meant by putting the anchor there.
 */
function hoistTarget(target: Element): Element | null {
  if (!CAPTION_INLINE.has(target.tagName.toUpperCase())) return null;
  if ((target.textContent ?? "").trim() !== "") return null;
  const parent = target.parentElement;
  if (parent === null) return null;
  // `isEmptyParagraph`, not a text test — `CAPTION_INLINE` includes `IMG`, so
  // an id on the image in `<p><img></p>` is a target whose paragraph holds no
  // text, and hoisting moved it to the next block: the link jumped past the
  // photo it named.
  if (!isEmptyParagraph(parent)) return null;
  // Past every sibling that is itself an empty paragraph. Hand-written pages
  // stack the idiom — `<p><a name="a"></a></p><p><a name="b"></a></p><h2>` —
  // and hoisting onto the next empty paragraph would hand the marker to an
  // element Readability deletes for the same reason it deletes this one. Both
  // ids end up on the heading, which `markInDocumentAnchors` now appends
  // rather than overwrites.
  let next = parent.nextElementSibling;
  while (next !== null && isEmptyParagraph(next)) {
    next = next.nextElementSibling;
  }
  return next;
}

/**
 * A paragraph Readability will delete — which is the only reason to hoist past
 * one, so this mirrors its rule rather than inventing one. `_prepArticle` drops
 * a `<p>` with no inner text *and* no `img`, `embed`, `object` or `iframe`;
 * testing text alone called an image-only paragraph empty and moved a target
 * past the very figure it named, so `#photo` landed on the heading below it.
 */
function isEmptyParagraph(element: Element): boolean {
  return (
    element.tagName.toUpperCase() === "P" &&
    (element.textContent ?? "").trim() === "" &&
    element.querySelector("img, embed, object, iframe") === null
  );
}

/**
 * Turn the markers into anchors, on the HTML Readability returned.
 *
 * Runs before `foldFiguresIn` on purpose: a `<figure id>` resolves to its
 * `<figcaption>`, and the fold then carries the anchor into the caption half of
 * the paragraph it builds, where the picture is still `children[0]`.
 */
export function placeAnchorsIn(html: string, doc: Document): string {
  const scratch = doc.implementation.createHTMLDocument("");
  scratch.body.innerHTML = html;
  // Asked again, of what Readability kept. The marking pass could only see the
  // whole page, and Readability routinely drops the table of contents whose
  // links are the reason a heading was marked at all — leaving an anchor for a
  // link that is no longer in the article. Intersecting here is what makes the
  // bound mean what it says: an anchor exists because something in this body
  // points at it.
  const referenced = referencedFragments(scratch);
  for (const target of Array.from(
    scratch.querySelectorAll(`[${ANCHOR_ATTR}]`),
  )) {
    const marked = target.getAttribute(ANCHOR_ATTR) ?? "";
    target.removeAttribute(ANCHOR_ATTR);
    // Validated again rather than trusted from across the extraction boundary,
    // for the reason `restoreCodeLanguagesIn` gives.
    const ids = marked
      .split(" ")
      .filter((id) => id !== "" && referenced.has(id) && ANCHOR_ID.test(id));
    if (ids.length === 0) continue;
    // Refused outright inside a fence. Turndown's fenced-code rule wants the
    // `<code>` to be the `<pre>`'s first child; one inserted sibling collapses
    // the whole block to inline code and takes its language with it.
    if (target.closest("pre") !== null) continue;
    const placement = placementFor(target);
    if (placement === null) continue;
    for (const id of ids) {
      const anchor = scratch.createElement("span");
      anchor.setAttribute(ANCHOR_ATTR, id);
      placement.host.insertBefore(anchor, placement.before);
    }
  }
  return scratch.body.innerHTML;
}

function placementFor(
  target: Element,
): { host: Element; before: Node | null } | null {
  const tag = target.tagName.toUpperCase();
  // An inline target keeps its place. Walking up to the block would put a
  // footnote marker's anchor at the top of the whole essay.
  if (CAPTION_INLINE.has(tag)) {
    // Except in front of media. `foldFigureCaptions` needs the picture to be
    // its container's only meaningful child, and an inserted span is one — so
    // an id on the image of a captioned figure would silently cost the fold,
    // turning the caption into a paragraph of its own. Refusing leaves the link
    // dead, which is where it started; it is the same trade `anchorPoint` makes
    // for an image-leading host, and it does not depend on enumerating which
    // shapes fold.
    if (isPictureLike(target) || target.querySelector("img") !== null) {
      return null;
    }
    const parent = target.parentElement;
    return parent === null ? null : { host: parent, before: target };
  }
  const host = TEXT_HOST.has(tag)
    ? descendToHost(target)
    : firstTextHost(target);
  if (host === null) return null;
  const before = anchorPoint(host);
  return before === undefined ? null : { host, before };
}

/** `<li><p>…</p></li>` is one block with two hosts; the inner one is where the
 * text is, and an anchor above it would land outside the list item's line. */
function descendToHost(host: Element): Element {
  let current = host;
  for (;;) {
    const child = current.firstElementChild;
    if (child === null || !TEXT_HOST.has(child.tagName.toUpperCase())) {
      return current;
    }
    current = child;
  }
}

/** A container target — `<section id="S1">`, `<figure id="F1">` — anchors at
 * the first thing inside it that holds text. */
function firstTextHost(container: Element): Element | null {
  for (const element of Array.from(container.querySelectorAll("*"))) {
    if (TEXT_HOST.has(element.tagName.toUpperCase())) {
      return descendToHost(element);
    }
  }
  return null;
}

/**
 * Where inside a host the anchor may go, or `undefined` for "nowhere safe".
 *
 * Skipping past breaks, checkbox inputs and a leading picture is not tidiness:
 * an anchor before a task list's `<input>` breaks the checkbox, and one before
 * a figure's image stops `rehypeFigureCaptions` recognising the paragraph,
 * because both read their subject at the start. The picture test is drawn
 * exactly where `pictureOf` here and `isPicture` in the site's renderer draw
 * it — ADR 0011 already requires those two to move together, and this is a
 * third reader of the same definition.
 */
function anchorPoint(host: Element): Node | null | undefined {
  for (const node of Array.from(host.childNodes)) {
    if (node.nodeType === node.TEXT_NODE) {
      if ((node.textContent ?? "").trim() === "") continue;
      return node;
    }
    if (node.nodeType !== node.ELEMENT_NODE) continue;
    const element = node as Element;
    const tag = element.tagName.toUpperCase();
    if (tag === "BR" || tag === "INPUT") continue;
    if (isPictureLike(element)) continue;
    return node;
  }
  return undefined;
}

function isPictureLike(element: Element): boolean {
  const tag = element.tagName.toUpperCase();
  if (tag === "IMG") return true;
  if (tag !== "A") return false;
  const children = Array.from(element.children);
  return (
    children.length === 1 &&
    children[0]?.tagName.toUpperCase() === "IMG" &&
    (element.textContent ?? "").trim() === ""
  );
}

/**
 * The other half of the anchor contract: how a marked span becomes markdown.
 *
 * A `<span>` rather than an `<a>`, for three reasons in descending weight: an
 * `<a>` nested inside another `<a>` is a shape that really occurs and markdown
 * cannot express it; `<a>` would inherit the prose link styling on an element
 * that shows nothing; and `marker()` above already builds a
 * `<span data-tiro-*>` for math, so this is the established shape.
 *
 * Reached through Turndown's `blankReplacement` rather than as a rule, which is
 * not a preference: `rules.forNode` short-circuits to the blank rule *before*
 * it consults any rule, and an empty span is blank by definition — no text, no
 * void child. The math marker never hit this because its span holds the TeX.
 * `blankReplacement` is the one hook that runs for a node with nothing in it.
 */
export function anchorReplacement(node: Node): string | null {
  const element = node as Element;
  const id = element.getAttribute?.(ANCHOR_ATTR);
  if (id == null || !ANCHOR_ID.test(id)) return null;
  // Refused when what follows is a block. The anchor would then sit alone on
  // its line, which CommonMark reads as an HTML block, and the reader would
  // grow an empty row that `zh.md` has to match. One dead link is cheaper.
  if (!hasInlineFollower(element)) return "";
  return `<span id="${id}"></span>`;
}

function hasInlineFollower(element: Element): boolean {
  let next = element.nextSibling;
  while (next !== null) {
    if (next.nodeType === next.TEXT_NODE) {
      if ((next.textContent ?? "").trim() !== "") return true;
      next = next.nextSibling;
      continue;
    }
    if (next.nodeType !== next.ELEMENT_NODE) {
      next = next.nextSibling;
      continue;
    }
    return CAPTION_INLINE.has((next as Element).tagName.toUpperCase());
  }
  return false;
}

/**
 * The other half of the marker contract: how a recovered formula becomes
 * markdown. It has to be a Turndown *rule* rather than plain text, because
 * Turndown escapes `\` and `_` in text nodes and would turn `\sqrt{d_k}`
 * into `\\sqrt{d\_k}`. Rule output is emitted as written.
 */
export const mathTurndownRule: TurndownService.Rule = {
  filter: (node) => node.getAttribute?.(MATH_ATTR) != null,
  replacement: (_content, node) => {
    const tex = (node.textContent ?? "").trim();
    if (tex === "") return "";
    const element = node as Element;
    const display =
      element.getAttribute(MATH_ATTR) === "display" &&
      element.closest?.(BLOCK_HOSTILE) == null;
    // The blank lines make display math its own top-level block; without them
    // it would be inline math inside the surrounding paragraph.
    return display ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`;
  },
};

/**
 * Frontmatter read out of a LaTeXML document.
 *
 * Keyed on `.ltx_*` classes rather than on arxiv.org, like every other repair
 * in this file. LaTeXML is the renderer, arXiv is only its largest user, and a
 * host check would exclude ar5iv and every mirror for no gain.
 */
export interface LatexmlMetadata {
  title?: string;
  author?: string;
  excerpt?: string;
}

/** Collapse LaTeXML's generous whitespace — it indents markup for readability,
 * so `textContent` arrives full of newlines and runs of spaces. */
function collapseText(node: Element | null): string {
  return (node?.textContent ?? "").replace(/\s+/g, " ").trim();
}

/**
 * True when the document is a real LaTeXML rendering rather than a stub.
 *
 * arXiv serves HTTP 200 with a valid `.ltx_document` for papers it could not
 * really convert — a `\includepdf` submission renders as the single sentence
 * "See pages 1-last of 0_adam_main.pdf" (arxiv.org/html/1412.6980 is the case
 * this was written against). Those pages carry no document title, no abstract,
 * no author and no sections, so requiring a title *or* a section separates them
 * without assuming every paper has an abstract.
 */
export function hasLatexmlFullText(doc: Document): boolean {
  if (doc.querySelector(".ltx_document") === null) return false;
  return (
    doc.querySelector(".ltx_title_document") !== null ||
    doc.querySelector(".ltx_section") !== null
  );
}

/**
 * Read title, authors and abstract from a LaTeXML document, or `null` if it is
 * not one.
 *
 * Worth doing because these pages carry *no* metadata of their own — no
 * `<meta>`, no `rel="canonical"`, nothing — so Readability's byline heuristic
 * falls back to scraping the rendered author block, and LaTeXML renders
 * acknowledgements and affiliations inside it. That is where
 * `author: "Stephen Chung\nThanks: DualverseAI; University of Cambridge"` and
 * an excerpt of `††thanks:` markers in the vault came from.
 *
 * Reads a clone of the author block rather than stripping the notes in place:
 * this runs before Readability, and removing nodes here would change what it
 * selects on. The leaked notes in the *body* are a separate defect.
 */
export function readLatexmlMetadata(doc: Document): LatexmlMetadata | null {
  if (doc.querySelector(".ltx_document") === null) return null;
  const metadata: LatexmlMetadata = {};

  const title = collapseText(doc.querySelector(".ltx_title_document"));
  if (title !== "") metadata.title = title;

  const author = readLatexmlAuthors(doc);
  if (author !== "") metadata.author = author;

  const excerpt = readLatexmlAbstract(doc);
  if (excerpt !== "") metadata.excerpt = excerpt;

  return metadata;
}

/** Author notes: the `†thanks:` footnote LaTeXML anchors to a name, and the
 * affiliation list it hangs beside it. Both are prose about an author rather
 * than a name, and both land inside `.ltx_authors`. */
const LATEXML_AUTHOR_NOTES =
  ".ltx_note, .ltx_author_notes, .ltx_contact, .ltx_role_thanks";

function readLatexmlAuthors(doc: Document): string {
  const authors = doc.querySelector(".ltx_authors");
  if (authors === null) return "";
  const clone = authors.cloneNode(true) as Element;
  for (const note of Array.from(clone.querySelectorAll(LATEXML_AUTHOR_NOTES))) {
    note.remove();
  }
  const names = Array.from(clone.querySelectorAll(".ltx_personname"))
    .map((name) => collapseText(name))
    .filter((name) => name !== "");
  // Fall back to the block's own text when the markup names no person: some
  // papers set the author line as plain text inside `.ltx_authors`. Better a
  // collapsed line than no author at all.
  return names.length > 0 ? names.join(", ") : collapseText(clone);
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

function readLatexmlAbstract(doc: Document): string {
  const abstract = doc.querySelector(".ltx_abstract");
  if (abstract === null) return "";
  const clone = abstract.cloneNode(true) as Element;
  // "Abstract" is a heading LaTeXML renders inside the block; keeping it would
  // put the word at the front of every arXiv excerpt on the site.
  for (const heading of Array.from(
    clone.querySelectorAll(".ltx_title_abstract"),
  )) {
    heading.remove();
  }
  return truncateExcerpt(collapseText(clone));
}
