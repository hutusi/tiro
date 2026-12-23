import { describe, expect, test } from "bun:test";
import { Readability } from "@mozilla/readability";
import { isPullQuoteBlock, PULL_QUOTE_MARK, splitBlocks } from "@tiro/shared";
import { Window } from "happy-dom";
import { clipPage } from "../src/clip-page.ts";
import { placeAnchorsIn } from "../src/dom/anchors.ts";
import { dropAppendedAsides } from "../src/dom/asides.ts";
import { figureHosts } from "../src/dom/chart-figures.ts";
import { foldFiguresIn } from "../src/dom/figures.ts";
import {
  ANCHOR_ATTR,
  CODE_LANG_ATTR,
  MATH_ATTR,
  PULL_QUOTE_ATTR,
} from "../src/dom/markers.ts";
import { keepMediaBoxesThroughCleanup } from "../src/dom/media-boxes.ts";
import { scriptFiguresIn } from "../src/dom/script-figures.ts";
import { videosAsPostersIn } from "../src/dom/videos.ts";
import { prepareForClipping } from "../src/dom-prepare.ts";
import { htmlToMarkdown } from "../src/markdown.ts";

/**
 * A scoped window rather than happy-dom's global registrator: bun runs every
 * test file in one process, and installing `document` globally would leak into
 * suites that deliberately have no DOM.
 */
function docFrom(html: string): Document {
  const window = new Window();
  window.document.body.innerHTML = html;
  return window.document as unknown as Document;
}

function prepare(html: string) {
  const doc = docFrom(html);
  prepareForClipping(doc);
  return { html: doc.body.innerHTML, doc };
}

/** The markdown the Turndown rule would emit for each recovered formula. */
function formulas(doc: Document): string[] {
  return Array.from(doc.querySelectorAll(`[${MATH_ATTR}]`)).map((node) => {
    const tex = (node.textContent ?? "").trim();
    return node.getAttribute(MATH_ATTR) === "display"
      ? `$$${tex}$$`
      : `$${tex}$`;
  });
}

describe("math recovery", () => {
  test("takes KaTeX's TeX annotation and drops its visual duplicate", () => {
    const { doc, html } = prepare(
      '<p>Given <span class="katex"><span class="katex-mathml">' +
        "<math><semantics><mrow><msup><mi>x</mi><mn>2</mn></msup></mrow>" +
        '<annotation encoding="application/x-tex">x^2</annotation>' +
        "</semantics></math></span>" +
        '<span class="katex-html" aria-hidden="true">x2</span></span> holds.</p>',
    );
    expect(htmlToMarkdown(html).hasMath).toBe(true);
    expect(formulas(doc)).toEqual(["$x^2$"]);
    // The rendered half is gone, so the glyphs cannot be emitted twice.
    expect(html).not.toContain("katex-html");
    expect(html).not.toContain("<math");
  });

  test("recognises a KaTeX display wrapper and removes it whole", () => {
    const { doc, html } = prepare(
      '<div class="katex-display"><span class="katex"><span class="katex-mathml">' +
        '<math display="block"><semantics>' +
        '<annotation encoding="application/x-tex">E = mc^2</annotation>' +
        "</semantics></math></span></span></div>",
    );
    expect(formulas(doc)).toEqual(["$$E = mc^2$$"]);
    // An empty wrapper left behind would become a stray markdown block.
    expect(html).not.toContain("katex-display");
  });

  test("reads arXiv's alttext when there is no annotation", () => {
    const { doc } = prepare(
      '<p><math alttext="\\frac{a}{b}" display="block"><mi>a</mi></math></p>',
    );
    expect(formulas(doc)).toEqual(["$$\\frac{a}{b}$$"]);
  });

  test("converts MathJax v2 scripts and deletes the rendered copy", () => {
    const { doc, html } = prepare(
      '<p><span class="MathJax_Preview">x2</span>' +
        '<span class="MathJax" id="MathJax-Element-1-Frame">x²</span>' +
        '<script type="math/tex">x^2</script>' +
        '<script type="math/tex; mode=display">\\sum_{i=1}^{n} i</script></p>',
    );
    expect(formulas(doc)).toEqual(["$x^2$", "$$\\sum_{i=1}^{n} i$$"]);
    expect(html).not.toContain("MathJax_Preview");
    expect(html).not.toContain("math/tex");
  });

  test("drops math whose TeX source the page never shipped", () => {
    // ADR 0003: flattening the glyphs leaves paragraphs ending in a lone `=`,
    // which markdown reads as a setext heading and which cost an arXiv paper
    // its entire translation. Losing one formula is the better trade.
    const { doc, html } = prepare(
      "<p>Before <math><mi>a</mi><mo>=</mo><mi>b</mi></math> after.</p>",
    );
    expect(htmlToMarkdown(html).hasMath).toBe(false);
    expect(formulas(doc)).toEqual([]);
    expect(html).toBe("<p>Before  after.</p>");
  });

  test("keeps inline math on one line", () => {
    // A newline inside `$…$` ends the inline math and leaves stray dollars.
    const { doc } = prepare(
      '<p><span class="katex"><math><semantics>' +
        '<annotation encoding="application/x-tex">a\n  +\n  b</annotation>' +
        "</semantics></math></span></p>",
    );
    expect(formulas(doc)).toEqual(["$a + b$"]);
  });

  test("reports no math for an ordinary page", () => {
    const { html } = prepare("<p>It costs $5 to $10.</p>");
    expect(htmlToMarkdown(html).hasMath).toBe(false);
  });
});

describe("code language recovery", () => {
  function languageOf(html: string): string | null {
    const { doc } = prepare(html);
    const code = doc.querySelector("pre code");
    const classes = (code?.getAttribute("class") ?? "").split(/\s+/);
    return (
      classes.find((name) => name.startsWith("language-"))?.slice(9) ?? null
    );
  }

  test("leaves a language the page already declared", () => {
    expect(
      languageOf('<pre><code class="language-TypeScript">x</code></pre>'),
    ).toBe("TypeScript");
  });

  test("recovers from the conventions highlighters actually use", () => {
    expect(languageOf('<pre><code class="lang-go">x</code></pre>')).toBe("go");
    expect(languageOf('<pre><code data-lang="ruby">x</code></pre>')).toBe(
      "ruby",
    );
    expect(languageOf('<pre data-language="rust"><code>x</code></pre>')).toBe(
      "rust",
    );
    expect(
      languageOf(
        '<div class="highlight highlight-source-js"><pre><code>x</code></pre></div>',
      ),
    ).toBe("js");
    expect(languageOf('<pre class="brush: python;"><code>x</code></pre>')).toBe(
      "python",
    );
    expect(
      languageOf(
        '<pre class="sourceCode c"><code class="sourceCode">x</code></pre>',
      ),
    ).toBe("c");
  });

  test("leaves a fence alone when nothing names a language", () => {
    expect(languageOf('<pre class="chroma"><code>x</code></pre>')).toBe(null);
  });

  test("does not read a natural language off a wrapper", () => {
    // data-lang is also the standard spelling for i18n and tab groups. Reading
    // it from an ancestor writes ```en into the vault permanently and costs
    // every code block on the page its highlighting.
    expect(
      languageOf('<div data-lang="en"><pre><code>hello</code></pre></div>'),
    ).toBe(null);
    expect(
      languageOf(
        '<section data-language="fr"><pre><code>x</code></pre></section>',
      ),
    ).toBe(null);
    // The unambiguous container patterns still work.
    expect(
      languageOf(
        '<div class="highlight highlight-source-js"><pre><code>x</code></pre></div>',
      ),
    ).toBe("js");
  });

  test("skips Pandoc's layout classes when reading a bare language", () => {
    expect(
      languageOf(
        '<pre class="sourceCode numberSource javascript numberLines"><code class="sourceCode">x</code></pre>',
      ),
    ).toBe("javascript");
  });

  test("ignores attribute values that are not language tokens", () => {
    expect(
      languageOf(
        '<pre><code data-lang="a language with spaces">x</code></pre>',
      ),
    ).toBe(null);
  });

  test("reads the selected tab when a page renders one panel at a time", () => {
    // The shape platform.claude.com ships: seven tabs, one rendered panel, and
    // <pre class="shiki shiki-themes …"> carrying no language at all.
    expect(
      languageOf(
        '<div><div><div role="tablist" aria-label="Code block tabs">' +
          '<button role="tab" aria-selected="true">Python</button>' +
          '<button role="tab" aria-selected="false">TypeScript</button>' +
          '<button role="tab" aria-selected="false">Go</button>' +
          "</div></div>" +
          '<div role="tabpanel"><pre class="shiki shiki-themes github-light dark-plus">' +
          "<code>import anthropic</code></pre></div></div>",
      ),
    ).toBe("python");
  });

  test("reads data-active when no tab claims aria-selected", () => {
    expect(
      languageOf(
        '<div><div role="tablist">' +
          '<button role="tab">Java</button>' +
          '<button role="tab" data-active="">Rust</button>' +
          "</div>" +
          '<div role="tabpanel"><pre><code>x</code></pre></div></div>',
      ),
    ).toBe("rust");
  });

  test("matches a panel to its own tab when every panel is rendered", () => {
    // Taking the *selected* tab here would label all three blocks Python.
    const group =
      '<div><div role="tablist">' +
      '<button role="tab" aria-selected="true">Python</button>' +
      '<button role="tab" aria-selected="false">Ruby</button>' +
      "</div>" +
      '<div role="tabpanel"><pre><code>a</code></pre></div>' +
      '<div role="tabpanel"><pre id="second"><code>b</code></pre></div></div>';
    const { doc } = prepare(group);
    const second = doc.querySelector("#second code");
    expect(second?.getAttribute("class")).toBe("language-ruby");
  });

  test("matches a panel to its tab through aria-labelledby", () => {
    const { doc } = prepare(
      '<div><div role="tablist">' +
        '<button role="tab" id="t-go" aria-selected="false">Go</button>' +
        '<button role="tab" id="t-sql" aria-selected="true">SQL</button>' +
        "</div>" +
        '<div role="tabpanel" aria-labelledby="t-go">' +
        "<pre><code>x</code></pre></div></div>",
    );
    expect(doc.querySelector("pre code")?.getAttribute("class")).toBe(
      "language-go",
    );
  });

  /**
   * The reason the tab reading goes through an allowlist. Every one of these
   * sits exactly where a language name sits, and any of them written into a
   * fence is a wrong language in the vault for good.
   */
  test("refuses tab text that is not a language", () => {
    for (const label of ["Copy", "Output", "Response", "Terminal"]) {
      expect(
        languageOf(
          '<div><div role="tablist">' +
            `<button role="tab" aria-selected="true">${label}</button>` +
            "</div>" +
            '<div role="tabpanel"><pre><code>x</code></pre></div></div>',
        ),
      ).toBe(null);
    }
  });

  test("does not read a tab strip that belongs to something else", () => {
    // Prose beside the code means this wrapper is not the block's own chrome.
    expect(
      languageOf(
        '<div><div role="tablist">' +
          '<button role="tab" aria-selected="true">Python</button></div>' +
          "<p>Some prose that is not part of any code block.</p>" +
          "<pre><code>x</code></pre></div>",
      ),
    ).toBe(null);
  });

  test("reads a filename from the block's title chrome", () => {
    expect(
      languageOf(
        '<div><div class="code-block-title">src/main.rs</div>' +
          "<pre><code>x</code></pre></div>",
      ),
    ).toBe("rust");
    expect(
      languageOf(
        "<figure><figcaption>Dockerfile</figcaption>" +
          "<pre><code>x</code></pre></figure>",
      ),
    ).toBe("docker");
  });

  /**
   * The title search used to scan the whole nearest ancestor holding one
   * `<pre>`, so a figure captioned `example.py` elsewhere in the section named
   * an unrelated SQL block — written into the vault, where nothing revisits it.
   * Sharing an ancestor is not an association; adjacency is.
   */
  test("does not read a caption belonging to another element", () => {
    expect(
      languageOf(
        '<section><figure><img src="x"><figcaption>example.py</figcaption></figure>' +
          "<p>Prose between the two.</p>" +
          "<pre><code>SELECT 1</code></pre></section>",
      ),
    ).toBe(null);
    // Adjacent but still not this block's: the caption is inside the figure.
    expect(
      languageOf(
        '<section><figure><img src="x"><figcaption>example.py</figcaption></figure>' +
          "<pre><code>SELECT 1</code></pre></section>",
      ),
    ).toBe(null);
  });

  test("reads a title attribute off the block itself", () => {
    expect(
      languageOf(
        '<pre data-rehype-pretty-code-title="app.ts"><code>x</code></pre>',
      ),
    ).toBe("typescript");
  });

  test("does not read a one-word code block as its own title", () => {
    // The <pre> contributes attributes only; its text is the code.
    expect(languageOf("<pre><code>python</code></pre>")).toBe(null);
  });

  test("removes line-number gutters from the code text", () => {
    const { doc } = prepare(
      '<pre><code><span class="linenos">1\n2</span>const a = 1;</code></pre>',
    );
    expect(doc.querySelector("pre code")?.textContent).toBe("const a = 1;");
  });

  test("removes Chroma's inline line numbers", () => {
    const { doc } = prepare(
      '<pre><code class="language-go"><span class="line">' +
        '<span class="ln">1</span><span class="cl">func main()</span>' +
        "</span></code></pre>",
    );
    expect(doc.querySelector("pre code")?.textContent).toBe("func main()");
  });

  test("unwraps Chroma's line-number table to the code block", () => {
    // Left alone this converts to a markdown table wrapping a code block.
    const { doc, html } = prepare(
      '<div class="highlight"><table class="lntable"><tbody><tr>' +
        '<td class="lntd"><pre class="chroma"><code>1\n2</code></pre></td>' +
        '<td class="lntd"><pre class="chroma"><code class="language-go">a\nb</code></pre></td>' +
        "</tr></tbody></table></div>",
    );
    expect(html).not.toContain("<table");
    expect(doc.querySelector("pre code")?.textContent).toBe("a\nb");
  });

  test("still produces a fence when Chroma's code cell has no code element", () => {
    // Turndown's fenced-code rule requires a <code>; without one the unwrap
    // leaves a paragraph, losing the indentation and the monospace.
    const doc = docFrom(
      '<div class="highlight"><table class="lntable"><tbody><tr>' +
        '<td class="lntd"><pre><code>1</code></pre></td>' +
        '<td class="lntd"><pre class="chroma"><span class="line">func main()</span></pre></td>' +
        "</tr></tbody></table></div>",
    );
    prepareForClipping(doc);
    expect(htmlToMarkdown(doc.body.innerHTML).markdown).toBe(
      "```\nfunc main()\n```",
    );
  });
});

describe("markdown produced end to end", () => {
  /** The same conversion clipper.ts runs, not a re-creation of it. */
  function toMarkdown(html: string): string {
    const doc = docFrom(html);
    prepareForClipping(doc);
    return htmlToMarkdown(doc.body.innerHTML).markdown;
  }

  function katex(tex: string, display = false): string {
    const math =
      `<span class="katex"><span class="katex-mathml"><math><semantics>` +
      `<annotation encoding="application/x-tex">${tex}</annotation>` +
      `</semantics></math></span></span>`;
    return display ? `<div class="katex-display">${math}</div>` : math;
  }

  test("emits LaTeX unescaped", () => {
    // Turndown's text escaping would produce `\\sqrt{d\_k}` here.
    const md = toMarkdown(`<p>Scale by ${katex("\\sqrt{d_k}")}.</p>`);
    expect(md).toBe("Scale by $\\sqrt{d_k}$.");
  });

  test("display math becomes its own top-level block", () => {
    const md = toMarkdown(
      `<p>Before.</p>${katex("E = mc^2", true)}<p>After.</p>`,
    );
    expect(splitBlocks(md).map((b) => b.type)).toEqual([
      "paragraph",
      "math",
      "paragraph",
    ]);
    expect(md).toContain("$$\nE = mc^2\n$$");
  });

  test("display math splits a paragraph it was written inside", () => {
    const md = toMarkdown(`<p>Before ${katex("E = mc^2", true)} after.</p>`);
    expect(splitBlocks(md).map((b) => b.type)).toEqual([
      "paragraph",
      "math",
      "paragraph",
    ]);
  });

  test("a recovered language reaches the fence's info string", () => {
    const md = toMarkdown(
      '<div class="highlight highlight-source-js"><pre><code>const a = 1;</code></pre></div>',
    );
    expect(md).toBe("```js\nconst a = 1;\n```");
  });
});

describe("dollar signs", () => {
  function convert(html: string) {
    const doc = docFrom(html);
    prepareForClipping(doc);
    return htmlToMarkdown(doc.body.innerHTML);
  }

  const katexSpan = (tex: string) =>
    `<span class="katex"><span class="katex-mathml"><math><semantics>` +
    `<annotation encoding="application/x-tex">${tex}</annotation>` +
    `</semantics></math></span></span>`;

  test("escapes literal dollars but not recovered formulas", () => {
    // This asymmetry is what lets has_math promise something enforceable:
    // in a flagged article, every *bare* $…$ is a formula.
    const { markdown, hasMath } = convert(
      `<p>Latency scales as ${katexSpan("O(n^2)")}, and it costs $5 to $10.</p>`,
    );
    expect(hasMath).toBe(true);
    expect(markdown).toBe(
      "Latency scales as $O(n^2)$, and it costs \\$5 to \\$10.",
    );
  });

  test("leaves dollars inside code alone", () => {
    // Turndown takes the isCode path for these, so escaping never reaches
    // them — a shell snippet must not grow backslashes.
    const { markdown } = convert(
      `<p>Use <code>$PATH</code> ${katexSpan("x")}</p>` +
        '<pre><code class="language-sh">echo $HOME</code></pre>',
    );
    expect(markdown).toContain("`$PATH`");
    expect(markdown).toContain("echo $HOME");
    expect(markdown).not.toContain("\\$HOME");
  });

  test("does not escape anything in an article with no math", () => {
    const { markdown, hasMath } = convert("<p>It costs $5 to $10.</p>");
    expect(hasMath).toBe(false);
    expect(markdown).toBe("It costs $5 to $10.");
  });

  test("ignores math Readability dropped with the page furniture", () => {
    // The flag has to describe the article that gets written, not the page
    // that was looked at: a sidebar formula setting it would switch a pricing
    // article to single-dollar parsing for nothing.
    const doc = docFrom(
      `<article><p>It costs $5 to $10.</p></article>` +
        `<aside><p>${katexSpan("x^2")}</p></aside>`,
    );
    prepareForClipping(doc);
    const selected = doc.querySelector("article")?.innerHTML ?? "";
    const { markdown, hasMath } = htmlToMarkdown(selected);
    expect(hasMath).toBe(false);
    expect(markdown).toBe("It costs $5 to $10.");
  });
});

describe("display math in nested contexts", () => {
  const display = (tex: string) =>
    `<div class="katex-display"><span class="katex"><span class="katex-mathml">` +
    `<math display="block"><semantics>` +
    `<annotation encoding="application/x-tex">${tex}</annotation>` +
    `</semantics></math></span></span></div>`;

  function toMarkdown(html: string): string {
    const doc = docFrom(html);
    prepareForClipping(doc);
    return htmlToMarkdown(doc.body.innerHTML).markdown;
  }

  test("stays a block at the top level", () => {
    expect(toMarkdown(`<p>Before.</p>${display("E=mc^2")}<p>After.</p>`)).toBe(
      "Before.\n\n$$\nE=mc^2\n$$\n\nAfter.",
    );
  });

  test("degrades to inline inside a table cell", () => {
    // A block here would have its newlines turned into <br> by the GFM cell
    // rule, and KaTeX would then typeset the literal string "<br>O(n^2)<br>".
    const md = toMarkdown(
      "<table><thead><tr><th>V</th><th>C</th></tr></thead><tbody><tr>" +
        `<td>${display("O(n^2)")}</td><td>slow</td></tr></tbody></table>`,
    );
    expect(md).toContain("| $O(n^2)$ | slow |");
    expect(md).not.toContain("<br>");
  });

  test("degrades to inline inside a list item", () => {
    // The markdown would render fine, but the enclosing block is a `list`,
    // not a `math`, so it is not verbatim and the formula would be sent to
    // the translator. Inline math is protected wherever it appears.
    expect(
      toMarkdown(
        `<ul><li>First ${display("a^2+b^2")}</li><li>Second</li></ul>`,
      ),
    ).toBe("-   First $a^2+b^2$\n-   Second");
  });

  test("does not fragment a heading", () => {
    expect(toMarkdown(`<h2>Energy ${display("E=mc^2")}</h2>`)).toBe(
      "## Energy $E=mc^2$",
    );
  });

  test("keeps both formulas when they share one display wrapper", () => {
    const formula = (tex: string) =>
      `<span class="katex"><span class="katex-mathml"><math><semantics>` +
      `<annotation encoding="application/x-tex">${tex}</annotation>` +
      `</semantics></math></span></span>`;
    const md = toMarkdown(
      `<div class="katex-display">${formula("A")}${formula("B")}</div>`,
    );
    expect(md).toContain("A");
    expect(md).toContain("B");
  });
});

describe("shapes found by clipping real pages", () => {
  function convert(html: string) {
    const doc = docFrom(html);
    prepareForClipping(doc);
    return htmlToMarkdown(doc.body.innerHTML);
  }

  test("unwraps a LaTeXML equation table into display math", () => {
    // arXiv's HTML papers lay every displayed equation out as a table — one
    // cell for the formula, one for its number — and mark the <math> itself
    // `display="inline"`, because the display-ness is in the table. Left
    // alone, all 45 equations in a real paper came out as inline math inside
    // four-column tables of empty cells.
    const { markdown } = convert(
      '<p>Given</p><table class="ltx_equationgroup ltx_eqn_align ltx_eqn_table">' +
        '<tbody><tr class="ltx_equation ltx_eqn_row">' +
        '<td class="ltx_eqn_cell"></td>' +
        '<td class="ltx_eqn_cell"><math display="inline" alttext="E=mc^2"><mi>E</mi></math></td>' +
        '<td class="ltx_eqn_cell ltx_eqn_eqno">(1.1)</td>' +
        "</tr></tbody></table><p>where</p>",
    );
    expect(markdown).toContain("$$\nE=mc^2\n$$");
    expect(markdown).not.toContain("|");
    expect(markdown).not.toContain("(1.1)");
  });

  test("keeps a multi-line link title from swallowing the lines after it", () => {
    // arXiv writes the whole section path into a link's title, and when that
    // path contains a formula the attribute carries the MathML's rendered
    // newlines. The emitted title never closes on its line, so the link never
    // terminates and the swallowed lines arrive as prose — one of them a lone
    // `=`, which markdown reads as a setext heading, turning the paragraph
    // above it into an <h1>. 31 links on one real paper did this.
    const { markdown } = convert(
      '<p>the first case of (<a href="#S4.E1" ' +
        'title="In S1. A new infinite family in\n=\nd\n3\nfor ‣ 4.1 Kakeya">' +
        "1</a>) is a rediscovery.</p>",
    );
    expect(markdown).not.toMatch(/^=$/m);
    expect(markdown.split("\n")).toHaveLength(1);
    expect(splitBlocks(markdown).map((b) => b.type)).toEqual(["paragraph"]);
  });

  test("drops a title that is only whitespace", () => {
    const { markdown } = convert('<p><a href="/x" title="  ">link</a></p>');
    expect(markdown).toBe("[link](/x)");
  });

  test("keeps a link wrapping a block image on one line", () => {
    // Substack wraps every captioned image in <a><div><img></a>. Turndown puts
    // the div's surrounding blank lines inside the brackets, so `[`, the image
    // and `](url)` land on three lines — which markdown cannot read as a link.
    // The brackets then render literally and the URL becomes a bare autolink.
    const { markdown } = convert(
      '<a href="https://cdn.example/full.png">' +
        '<div><img src="./assets/x.jpg" alt="cap"></div></a>',
    );
    expect(markdown).toBe(
      "[![cap](./assets/x.jpg)](https://cdn.example/full.png)",
    );
    expect(splitBlocks(markdown).map((b) => b.type)).toEqual(["paragraph"]);
  });

  test("escapes a link destination the way turndown does", () => {
    const { markdown } = convert(
      '<p><a href="https://ex.com/a(b)c">x</a> ' +
        '<a href="https://ex.com/a b">y</a></p>',
    );
    expect(markdown).toContain("[x](https://ex.com/a\\(b\\)c)");
    expect(markdown).toContain("[y](<https://ex.com/a b>)");
  });

  test("leaves an anchor with an empty href as plain text", () => {
    // Turndown tests the href for truthiness, not existence, so it declines
    // these and the text passes through. Matching that matters: an empty
    // destination becomes `[text]()`, a link to the page already open.
    const { markdown } = convert('<p>a <a href="">text</a> b</p>');
    expect(markdown).toBe("a text b");
  });

  test("drops an anchor with no text rather than emitting an empty link", () => {
    const { markdown } = convert('<p>a<a href="/x"></a>b</p>');
    expect(markdown).toBe("ab");
  });

  test("promotes a headerless table's first row instead of a blank header", () => {
    // GFM cannot write a table without a header, so the plugin synthesizes an
    // empty one whenever the first row is all <td> — a blank leading row, and
    // the row of real headings below it still rendered as data. arXiv never
    // uses <thead>: 51 tables in one paper and 7 in another arrived this way.
    const { markdown } = convert(
      "<table><tbody>" +
        "<tr><td>Paper</td><td>Idea</td></tr>" +
        "<tr><td>Ours</td><td>K-A</td></tr>" +
        "</tbody></table>",
    );
    expect(markdown).not.toMatch(/^\|\s+\|\s+\|$/m);
    expect(markdown.split("\n")[0]).toContain("Paper");
    expect(splitBlocks(markdown).map((b) => b.type)).toEqual(["table"]);
  });

  test("leaves a table that already declares its header", () => {
    const { markdown } = convert(
      "<table><tbody>" +
        "<tr><th>Paper</th><th>Idea</th></tr>" +
        "<tr><td>Ours</td><td>K-A</td></tr>" +
        "</tbody></table>",
    );
    expect(markdown.split("\n")[0]).toContain("Paper");
    expect(markdown).toContain("Ours");
  });

  test("drops a LaTeXML list item's own rendered marker", () => {
    // LaTeXML numbers <ol> items itself and writes the label into the item, so
    // Turndown emits the <ol>'s marker and the label both — `1.  (1)` with the
    // item's text pushed into a paragraph below it. 43 items in one paper read
    // as a numbered list of bare numbers.
    const { markdown } = convert(
      '<ol class="ltx_enumerate">' +
        '<li class="ltx_item"><span class="ltx_tag ltx_tag_item">(1)</span>' +
        '<div class="ltx_para"><p>Residual activation functions.</p></div></li>' +
        "</ol>",
    );
    expect(markdown).not.toContain("(1)");
    expect(markdown).toContain("1.  Residual activation functions.");
    expect(splitBlocks(markdown).map((b) => b.type)).toEqual(["list"]);
  });

  test("fences a <pre> that has no <code> inside", () => {
    // Sphinx and docutils — so Python's own documentation and most of its
    // ecosystem — emit `<pre>` with only spans in it. Turndown's fenced rule
    // needs a <code>, so all 42 blocks on the real page converted to prose
    // with their indentation gone and backslashes escaped through the source.
    const { markdown } = convert(
      '<div class="highlight"><pre><span class="c1"># comment</span>\n' +
        "spam = 1\n          # indented\n</pre></div>",
    );
    expect(markdown).toContain("```");
    expect(markdown).toContain("          # indented");
    expect(markdown).not.toContain("\\#");
  });

  test("drops the LaTeXML class that makes Readability delete a table", () => {
    // `_removeUnlikelyCandidates` matches an element's class against a
    // boilerplate regex containing `header`, and LaTeXML marks a table whose
    // header row it inferred with `ltx_guessed_headers` — so the whole table
    // was deleted before scoring. Three data tables on one clipped paper went
    // this way while their captions survived.
    const { html } = prepare(
      '<table class="ltx_tabular ltx_guessed_headers ltx_align_middle">' +
        "<tr><th>Problem</th></tr><tr><td>Kakeya</td></tr></table>",
    );
    expect(html).not.toContain("ltx_guessed_headers");
    // The classes carrying real meaning are untouched.
    expect(html).toContain("ltx_tabular");
    expect(html).toContain("ltx_align_middle");
  });

  test("leaves ltx_pagination alone, where the regex is right", () => {
    // Those are page-break markers; Readability should drop them.
    const { html } = prepare(
      '<div class="ltx_pagination ltx_role_newpage"></div>',
    );
    expect(html).toContain("ltx_pagination");
  });
});

describe("figure captions (ADR 0011)", () => {
  /** Prepared, then folded — the order clipper.ts runs them in. */
  function clipHtml(html: string): string {
    const { doc, html: prepared } = prepare(html);
    return foldFiguresIn(prepared, doc);
  }

  /** The markdown a prepared figure actually converts to. */
  function markdownFor(html: string): string {
    return htmlToMarkdown(clipHtml(html)).markdown.trim();
  }

  test("folds a caption into its image's paragraph", () => {
    const md = markdownFor(
      '<figure><img src="fig.png" alt="A diagram">' +
        "<figcaption>Figure 2.2: what it shows.</figcaption></figure>",
    );
    // One block: image, hard break, caption. A blank line here would make the
    // caption a separate paragraph again, which is the whole defect.
    expect(md).toBe("![A diagram](fig.png)  \nFigure 2.2: what it shows.");
    expect(splitBlocks(md)).toHaveLength(1);
  });

  test("the folded block is one block and stays one after translation", () => {
    const md = markdownFor(
      '<figure><img src="fig.png" alt="d"><figcaption>A caption.</figcaption>' +
        "</figure>",
    );
    const translated = "![d](fig.png)  \n一段说明。";
    expect(splitBlocks(md)).toHaveLength(1);
    expect(splitBlocks(translated)).toHaveLength(1);
    expect(splitBlocks(md)[0]?.type).toBe(splitBlocks(translated)[0]?.type);
  });

  test("keeps the link wrapping a lightbox image", () => {
    const md = markdownFor(
      '<figure><a href="full.png"><img src="thumb.png" alt="d"></a>' +
        "<figcaption>A caption.</figcaption></figure>",
    );
    expect(md).toBe("[![d](thumb.png)](full.png)  \nA caption.");
  });

  test("keeps inline markup inside the caption", () => {
    const md = markdownFor(
      '<figure><img src="f.png" alt="d"><figcaption>Credit: ' +
        '<a href="https://example.com">M. G.</a> and <em>others</em>.' +
        "</figcaption></figure>",
    );
    expect(md).toBe(
      "![d](f.png)  \nCredit: [M. G.](https://example.com) and *others*.",
    );
  });

  test("unwraps a caption marked up as a single paragraph", () => {
    const md = markdownFor(
      '<figure><img src="f.png" alt="d"><figcaption><p>A caption.</p>' +
        "</figcaption></figure>",
    );
    expect(md).toBe("![d](f.png)  \nA caption.");
  });

  test("leaves a figure with no caption as a plain image", () => {
    const md = markdownFor('<figure><img src="f.png" alt="d"></figure>');
    expect(md).toBe("![d](f.png)");
  });

  test("leaves an empty caption alone", () => {
    const md = markdownFor(
      '<figure><img src="f.png" alt="d"><figcaption>  </figcaption></figure>',
    );
    expect(md).not.toContain("  \n");
  });

  test("leaves a multi-image figure alone — the pairing would be a guess", () => {
    const html = clipHtml(
      '<figure><img src="a.png"><img src="b.png">' +
        "<figcaption>Both of them.</figcaption></figure>",
    );
    expect(html).toContain("<figcaption>");
  });

  test("leaves a caption holding block structure alone", () => {
    // Two paragraphs cannot be folded without a blank line, and a blank line
    // would end the block.
    const html = clipHtml(
      '<figure><img src="f.png"><figcaption><p>One.</p><p>Two.</p>' +
        "</figcaption></figure>",
    );
    expect(html).toContain("<figcaption>");
  });

  test("folds a <picture> inside a figure, which unwrapPictures ran first on", () => {
    const md = markdownFor(
      "<figure><picture><source srcset='big.webp'>" +
        '<img src="f.png" alt="d"></picture>' +
        "<figcaption>A caption.</figcaption></figure>",
    );
    expect(md).toBe("![d](f.png)  \nA caption.");
  });
});

describe("figure captions — what must never be folded", () => {
  /** Prepared, then folded — the order clipper.ts runs them in. */
  function clipHtml(html: string): string {
    const { doc, html: prepared } = prepare(html);
    return foldFiguresIn(prepared, doc);
  }

  function markdownFor(html: string): string {
    return htmlToMarkdown(clipHtml(html)).markdown.trim();
  }
  function katexDisplay(tex: string): string {
    return (
      `<div class="katex-display"><span class="katex"><span class="katex-mathml">` +
      `<math><semantics><annotation encoding="application/x-tex">${tex}</annotation>` +
      `</semantics></math></span></span></div>`
    );
  }

  test("keeps content the figure holds beside its image and caption", () => {
    const md = markdownFor(
      '<figure><img src="f.png" alt="d">' +
        "<figcaption>A caption.</figcaption>" +
        "<p>Essential note.</p></figure>",
    );
    expect(md).toContain("Essential note.");
  });

  test("keeps caption text either side of an inner paragraph", () => {
    const md = markdownFor(
      '<figure><img src="f.png" alt="d">' +
        "<figcaption>Lead<p>Rest</p>Tail</figcaption></figure>",
    );
    expect(md).toContain("Lead");
    expect(md).toContain("Tail");
  });

  test("never promises one block for a caption Turndown would split", () => {
    const md = markdownFor(
      '<figure><img src="f.png" alt="d">' +
        "<figcaption><section>Note</section></figcaption></figure>",
    );
    const imageBlocks = splitBlocks(md).filter((b) => b.text.includes("f.png"));
    // Either folded into one block, or not folded at all — never a promise of
    // one block that Turndown then splits.
    expect(imageBlocks).toHaveLength(1);
    expect(splitBlocks(md).length).toBeLessThanOrEqual(2);
    if (md.includes("  \n")) expect(splitBlocks(md)).toHaveLength(1);
  });

  test("leaves a caption carrying display math alone", () => {
    const md = markdownFor(
      '<figure><img src="f.png" alt="d"><figcaption>Where ' +
        `${katexDisplay("E=mc^2")} holds.</figcaption></figure>`,
    );
    if (md.includes("  \n")) expect(splitBlocks(md)).toHaveLength(1);
  });

  test("folds a caption whose lines are separated by a single break", () => {
    // One break is `  \n`, which keeps the block whole — captions marked up
    // over two lines are common and should still become figures.
    const md = markdownFor(
      '<figure><img src="f.png" alt="d"><figcaption>A<br>B</figcaption></figure>',
    );
    expect(splitBlocks(md)).toHaveLength(1);
    expect(md).toBe("![d](f.png)  \nA  \nB");
  });

  test("leaves a caption with doubled breaks alone", () => {
    // Two breaks in a row are `  \n  \n` — a blank line, and a blank line ends
    // the block this pass promises is one.
    const html = clipHtml(
      '<figure><img src="f.png" alt="d"><figcaption>A<br><br>B</figcaption>' +
        "</figure>",
    );
    expect(html).toContain("<figcaption>");
  });

  test("leaves a caption that opens with a break alone", () => {
    // The separator this inserts is itself a break, so a leading one doubles it.
    const html = clipHtml(
      '<figure><img src="f.png" alt="d"><figcaption><br>A</figcaption></figure>',
    );
    expect(html).toContain("<figcaption>");
  });

  test("a doubled break nested inside inline markup is caught too", () => {
    const html = clipHtml(
      '<figure><img src="f.png" alt="d"><figcaption><em>A<br><br>B</em>' +
        "</figcaption></figure>",
    );
    expect(html).toContain("<figcaption>");
  });

  test("folds Substack's <a><div><img></div></a> wrapper shape", () => {
    // The real page shape inlineLinkRule exists for (see markdown.ts): it
    // flattens to [![](x)](full), which is exactly what the site reads as a
    // picture, so a wrapper element between link and image must not block the
    // fold — only other *content* inside the link may.
    const md = markdownFor(
      '<figure><a href="full.png"><div><img src="f.png" alt="d"></div></a>' +
        "<figcaption>Cap.</figcaption></figure>",
    );
    expect(md).toBe("[![d](f.png)](full.png)  \nCap.");
    expect(splitBlocks(md)).toHaveLength(1);
  });

  test("leaves a link holding a textless sibling alone", () => {
    // <hr> and <svg> carry no text, so a textContent check called this link
    // "nothing but the image" and the unwrap then deleted them.
    const html = clipHtml(
      '<figure><a href="full"><div><img src="x.png" alt="d"></div><hr></a>' +
        "<figcaption>Cap.</figcaption></figure>",
    );
    expect(html).toContain("<figcaption>");
    expect(html).toContain("<hr");
  });

  test("leaves a link holding an svg beside its image alone", () => {
    const html = clipHtml(
      '<figure><a href="full"><img src="x.png" alt="d"><svg></svg></a>' +
        "<figcaption>Cap.</figcaption></figure>",
    );
    expect(html).toContain("<figcaption>");
    expect(html).toContain("<svg");
  });

  test("leaves a link whose wrapper means something alone", () => {
    // <em> and <del> are not layout: dropping them changes the markdown, and
    // for <del> it changes what the page said — the image was struck through.
    for (const tag of ["em", "del", "code", "strong"]) {
      const html = clipHtml(
        `<figure><a href="full"><${tag}><img src="x.png" alt="d"></${tag}></a>` +
          "<figcaption>Cap.</figcaption></figure>",
      );
      expect(html).toContain("<figcaption>");
      expect(html).toContain(`<${tag}`);
    }
  });

  test("a dropped wrapper leaves the picture markdown unchanged", () => {
    // The property that makes a wrapper disposable: removing it produces the
    // markdown the same link would have produced without it.
    const bare = htmlToMarkdown(
      '<a href="full"><img src="x.png" alt="d"></a>',
    ).markdown.trim();
    for (const wrapper of [
      "<div>%</div>",
      "<span>%</span>",
      // What Readability turns a wrapper <div> into, and so the shape the
      // fold actually meets in production.
      "<p>%</p>",
      "<div><span>%</span></div>",
    ]) {
      const inner = wrapper.replace("%", '<img src="x.png" alt="d">');
      const md = markdownFor(
        `<figure><a href="full">${inner}</a>` +
          "<figcaption>Cap.</figcaption></figure>",
      );
      expect(md).toBe(`${bare}  \nCap.`);
      expect(splitBlocks(md)).toHaveLength(1);
    }
  });

  test("leaves a link carrying more than its image alone", () => {
    // `[![](x)Zoom](full)` is not a picture by the site's definition, so the
    // fold would produce a block the renderer declines to make a figure of.
    const html = clipHtml(
      '<figure><a href="full.png"><img src="f.png" alt="d"><span>Zoom</span>' +
        "</a><figcaption>Cap.</figcaption></figure>",
    );
    expect(html).toContain("<figcaption>");
  });

  test("leaves a figure wrapped in a link unfolded", () => {
    const wrapped =
      '<a href="full.png"><figure><img src="f.png" alt="d">' +
      "<figcaption>A caption.</figcaption></figure></a>";
    // Folding here would put the caption inside the link's text, because
    // inlineLinkRule flattens a link's content onto one line — the paragraph
    // would open with a link rather than an image and stop reading as a figure.
    expect(clipHtml(wrapped)).toContain("<figcaption>");

    // That flattening is inlineLinkRule's own behaviour for any link wrapping
    // block content, not something this pass introduces: the identical markdown
    // comes out of the same shape with no <figure> in it at all.
    expect(markdownFor(wrapped)).toBe(
      htmlToMarkdown(
        '<a href="full.png"><img src="f.png" alt="d"><p>A caption.</p></a>',
      ).markdown.trim(),
    );
  });
});

describe("figure folding runs after Readability", () => {
  /** Enough prose either side that Readability keeps the article at all. */
  const filler = `<p>${"Body sentence with enough words to score. ".repeat(20)}</p>`;

  /** The clipper's real order: prepare, extract, then fold. */
  function clip(markup: string): string {
    const window = new Window();
    window.document.body.innerHTML = `<article>${filler}${markup}${filler}</article>`;
    const doc = window.document as unknown as Document;
    prepareForClipping(doc);
    const prepared = doc.body.innerHTML;
    let extracted = "";
    try {
      extracted = new Readability(doc as never).parse()?.content ?? "";
    } catch {
      extracted = "";
    }
    return foldFiguresIn(extracted === "" ? prepared : extracted, doc);
  }

  test("a hidden figure stays out of the clip", () => {
    // Folding before Readability turned <figure hidden> into a plain <p>,
    // stripping the attribute Readability excludes on, and the image the page
    // had hidden was published.
    const html = clip(
      '<figure hidden><img src="hidden.png"><figcaption>Cap.</figcaption>' +
        "</figure>",
    );
    expect(html).not.toContain("hidden.png");
  });

  test("a hidden wrapper inside a figure's link stays out of the clip", () => {
    const html = clip(
      '<figure><a href="full"><div hidden><img src="hidden.png"></div></a>' +
        "<figcaption>Cap.</figcaption></figure>",
    );
    expect(html).not.toContain("hidden.png");
  });

  test("an aria-hidden figure stays out of the clip", () => {
    const html = clip(
      '<figure aria-hidden="true"><img src="hidden.png">' +
        "<figcaption>Cap.</figcaption></figure>",
    );
    expect(html).not.toContain("hidden.png");
  });

  test("a visible figure survives extraction and still folds", () => {
    const html = clip(
      '<figure><img src="shown.png" alt="d"><figcaption>Cap.</figcaption>' +
        "</figure>",
    );
    expect(html).toContain("shown.png");
    expect(html).not.toContain("<figcaption>");
    expect(htmlToMarkdown(html).markdown).toContain("![d](shown.png)  \nCap.");
  });
});

describe("media wrappers Readability would delete", () => {
  /** Enough prose either side that Readability keeps the article at all. */
  const filler = `<p>${"Body sentence with enough words to score. ".repeat(20)}</p>`;

  /** The clipper's real order: prepare, extract, then fold. */
  function clip(markup: string): string {
    const window = new Window();
    window.document.body.innerHTML = `<article>${filler}${markup}${filler}</article>`;
    const doc = window.document as unknown as Document;
    prepareForClipping(doc);
    const prepared = doc.body.innerHTML;
    let extracted = "";
    try {
      extracted = new Readability(doc as never).parse()?.content ?? "";
    } catch {
      extracted = "";
    }
    return foldFiguresIn(extracted === "" ? prepared : extracted, doc);
  }

  /** Prepare and fold, without Readability in the way. */
  function clipFigures(html: string): string {
    const { doc, html: prepared } = prepare(html);
    return foldFiguresIn(prepared, doc);
  }

  /** The shape that lost an article all three of its images. */
  const gallery =
    '<div class="MediaGalleryView-module__media-gallery">' +
    '<figure class="media-item"><div class="media-content">' +
    '<img src="venus.png" alt="Radar image"></div>' +
    "<figcaption>Magellan radar</figcaption></figure></div>";

  test("keeps a gallery whose class name trips the negative regex", () => {
    // _cleanConditionally scores the class before it looks at the content, and
    // Readability's negative regex contains `media`, so weight is -25 and the
    // subtree goes before any image-aware check runs. Asserting after
    // Readability is the point: the image is present either way before it.
    const html = clip(gallery);
    expect(html).toContain("venus.png");
    expect(html).toContain("Magellan radar");
  });

  test("the surviving figure still folds into one block", () => {
    const md = htmlToMarkdown(clip(gallery)).markdown.trim();
    expect(md).toContain("![Radar image](venus.png)  \nMagellan radar");
  });

  test("leaves a wrapper carrying a sentence alone", () => {
    // Text is content, and the class name Readability objected to may well be
    // about the text rather than the picture.
    const { html } = prepare(
      '<figure><div class="media-note"><img src="x.png" alt="d">' +
        "<p>A sentence the page means.</p></div>" +
        "<figcaption>Cap.</figcaption></figure>",
    );
    expect(html).toContain('class="media-note"');
    expect(html).toContain("A sentence the page means.");
  });

  test("leaves a media wrapper with no figure in reach alone", () => {
    // The guard: this pass runs before Readability and removes the attributes
    // Readability selects on, so it may only touch markup the page itself has
    // called a figure. A sidebar thumbnail stays rejectable.
    const { html } = prepare(
      '<div class="media-sidebar"><img src="thumb.png" alt="t"></div>',
    );
    expect(html).toContain('class="media-sidebar"');
  });

  test("counts a link that wraps only its image as media", () => {
    const md = htmlToMarkdown(
      clipFigures(
        '<figure><div class="media-content">' +
          '<a href="full.png"><img src="x.png" alt="d"></a></div>' +
          "<figcaption>Cap.</figcaption></figure>",
      ),
    ).markdown.trim();
    expect(md).toBe("[![d](x.png)](full.png)  \nCap.");
  });

  test("leaves a wrapper whose link carries overlay text alone", () => {
    // Same reading pictureOf takes: text beside the image is content, and
    // unwrapping would strand it.
    const { html } = prepare(
      '<figure><div class="media-content">' +
        '<a href="full.png"><img src="x.png" alt="d"><span>Zoom</span></a>' +
        "</div><figcaption>Cap.</figcaption></figure>",
    );
    expect(html).toContain('class="media-content"');
    expect(html).toContain("Zoom");
  });

  test("leaves a wrapper holding no image alone", () => {
    const { html } = prepare(
      '<figure><div class="media-empty"><span>No picture here.</span></div>' +
        "<figcaption>Cap.</figcaption></figure>",
    );
    expect(html).toContain('class="media-empty"');
  });

  test("unwraps a nested chain without disturbing the figure", () => {
    const { doc } = prepare(
      '<div class="media-wrap"><div class="media-inner">' +
        '<figure><div class="media-content"><img src="x.png" alt="d"></div>' +
        "<figcaption>Cap.</figcaption></figure></div></div>",
    );
    expect(doc.querySelectorAll("div")).toHaveLength(0);
    const figure = doc.querySelector("figure");
    expect(figure?.children).toHaveLength(2);
    expect(figure?.firstElementChild?.nodeName).toBe("IMG");
    expect(figure?.lastElementChild?.nodeName).toBe("FIGCAPTION");
  });

  test("leaves a hidden wrapper alone, however it is hidden", () => {
    // Caught by an existing test, and worth its own: unwrapping drops the very
    // attribute Readability excludes on, so a picture the page hid would be
    // published. This is the ADR 0011 hazard, one pass earlier.
    for (const attr of [
      "hidden",
      'aria-hidden="true"',
      'style="display: none"',
      'style="visibility: hidden"',
    ]) {
      const { html } = prepare(
        `<figure><div class="media-content" ${attr}>` +
          '<img src="hidden.png" alt="d"></div>' +
          "<figcaption>Cap.</figcaption></figure>",
      );
      expect(html).toContain('class="media-content"');
    }
  });

  test("unwrapping a visible wrapper leaves a hidden child hidden", () => {
    const html = clip(
      '<div class="media-gallery"><figure>' +
        '<div hidden><img src="hidden.png"></div>' +
        '<img src="shown.png" alt="d">' +
        "<figcaption>Cap.</figcaption></figure></div>",
    );
    expect(html).not.toContain("hidden.png");
    expect(html).toContain("shown.png");
  });

  test("leaves a region Readability rejects as furniture alone", () => {
    // The class this pass works around only contributes a *score*
    // (`_getClassWeight`). These are read by `_removeUnlikelyCandidates`, which
    // deletes outright and before scoring — a different judgement, and one that
    // must survive. Unwrapping discards the attribute it is read from, so a
    // sidebar holding a lone figure would publish its picture as the article's.
    for (const attr of [
      'class="sidebar"',
      'class="related"',
      'class="social share"',
      'id="footer"',
      'role="complementary"',
      'role="navigation"',
    ]) {
      const html = clip(
        `<div ${attr}><figure><img src="furniture.png" alt="f">` +
          "<figcaption>Cap.</figcaption></figure></div>",
      );
      expect(html).not.toContain("furniture.png");
    }
  });

  test("keeps a byline as metadata instead of publishing it as content", () => {
    // `_isValidByline` runs before the furniture checks and reads `rel`,
    // `itemprop` and the class. Unwrapping discarded all three, so the article
    // lost its byline *and* gained a portrait it was never meant to show.
    const filler2 = filler;
    for (const attr of [
      'class="byline"',
      'class="author"',
      'rel="author"',
      'itemprop="author"',
    ]) {
      const window = new Window();
      window.document.body.innerHTML =
        `<article>${filler2}<div ${attr}><figure>` +
        '<img src="portrait.png"><figcaption>Jane Doe</figcaption>' +
        `</figure></div>${filler2}</article>`;
      const doc = window.document as unknown as Document;
      prepareForClipping(doc);
      const article = new Readability(doc as never).parse();
      expect(article?.byline).toBe("Jane Doe");
      expect(article?.content).not.toContain("portrait.png");
      expect(article?.content).not.toContain("Jane Doe");
    }
  });

  test("refuses any wrapper carrying more than layout", () => {
    // An allow-list, so an attribute nobody has considered leaves the wrapper
    // in place rather than being discarded with whatever it meant.
    const carriers: [string, string][] = [
      ["id", 'id="fig"'],
      ["role", 'role="note"'],
      ["lang", 'lang="fr"'],
      ["rel", 'rel="license"'],
    ];
    for (const [name, attr] of carriers) {
      const { html } = prepare(
        `<figure><div ${attr}><img src="x.png" alt="d"></div>` +
          "<figcaption>Cap.</figcaption></figure>",
      );
      expect(html).toContain(name);
    }
  });

  test("unwraps a wrapper carrying only layout attributes", () => {
    // class, style and data-* are the only things real wrappers carry.
    const { doc } = prepare(
      '<figure><div class="media" data-testid="fig" style="margin:0">' +
        '<img src="x.png" alt="d"></div><figcaption>Cap.</figcaption></figure>',
    );
    expect(doc.querySelectorAll("div")).toHaveLength(0);
  });

  test("leaves every negative-weight class but the diagnosed one alone", () => {
    // `_getClassWeight` docks 25 for all of these and `_cleanConditionally`
    // deletes on a negative total — the same mechanism that loses a gallery, so
    // for every token except `media` it is doing its job. `hidden` matters
    // most: it is how Tailwind spells `display: none`, and Readability catches
    // it only here, so discarding the class publishes unrendered content.
    for (const name of [
      "hidden",
      "promo",
      "widget",
      "contact",
      "share",
      "tags",
      "masthead",
      "shopping",
    ]) {
      const html = clip(
        `<div class="${name}"><figure><img src="furniture.png" alt="f">` +
          "<figcaption>Cap.</figcaption></figure></div>",
      );
      expect(html).not.toContain("furniture.png");
    }
  });

  test("still rescues the one collision the pass exists for", () => {
    // `media` is the single token treated as a false positive.
    expect(clip(gallery)).toContain("venus.png");
  });

  test("is idempotent", () => {
    const once = prepare(gallery);
    prepareForClipping(once.doc);
    expect(once.doc.body.innerHTML).toBe(once.html);
  });
});

describe("a box Readability would delete for saying media", () => {
  const filler = `<p>${"Body sentence with enough words to score. ".repeat(20)}</p>`;

  /** Prepare, then extract with the repair hooked in, as `clipPage` does. */
  function clip(markup: string): string {
    const window = new Window();
    window.document.body.innerHTML = `<article>${filler}${markup}${filler}</article>`;
    const doc = window.document as unknown as Document;
    prepareForClipping(doc);
    const reader = new Readability(doc as never);
    keepMediaBoxesThroughCleanup(reader);
    return reader.parse()?.content ?? "";
  }

  /** Anthropic's launch pages: a customer quote, set in a layout column. */
  const column =
    '<div class="PA4F1q_media-column"><img src="logo.svg" alt="GitHub logo">' +
    "<blockquote><p>Developers want agents that can take on real work.</p>" +
    "</blockquote><p>Chief Product Officer</p></div>";

  test("keeps a column whose class names its layout, words and all", () => {
    // `_cleanConditionally` docks 25 for `media` against a content score of a
    // literal 0, and deletes the box before it reads a word of it.
    const html = clip(column);
    expect(html).toContain("Developers want agents");
    expect(html).toContain("Chief Product Officer");
    expect(html).toContain("logo.svg");
  });

  test("leaves Readability's choice of article alone", () => {
    // The weight that deletes a box also scores it as a candidate. Rewriting
    // classes before Readability ran turned this sidebar's `media-body` from
    // 0 into +25: it outscored the article and became the choice, the article
    // only coming along as its sibling. Main leaves the sidebar out.
    const article = [1, 2, 3, 4, 5]
      .map((n) => `<p>Article paragraph ${n}. ${"word ".repeat(60)}</p>`)
      .join("");
    const side = `<p>Sidebar words ${"box ".repeat(30)}</p>`;
    const window = new Window({ url: "https://example.com/post" });
    window.document.write(
      "<!doctype html><html><head><title>Post</title></head><body>" +
        `<article>${article}</article>` +
        `<aside><div class="media-body">${side}${side}</div></aside>` +
        "</body></html>",
    );
    const { markdown } = clipPage(
      window.document as unknown as Document,
      "https://example.com/post",
    );
    expect(markdown).toContain("Article paragraph 1.");
    expect(markdown).toContain("Article paragraph 5.");
    expect(markdown).not.toContain("Sidebar words");
  });

  test.each([
    [
      '<p class="media-caption">See also <span class="print:hidden">the ' +
        "interactive guide</span> today.</p>",
      "the interactive guide",
    ],
    [
      '<div class="media-body"><p class="print:hidden">Interactive ' +
        "instructions</p><p>Second line</p></div>",
      "Interactive instructions",
    ],
  ])(
    "leaves a box Readability keeps exactly as it was: %s",
    (markup, words) => {
      // A <p> is never deleted for its class, and `media-body` weighs nothing —
      // `body` makes up for `media`. Nothing to rescue, so nothing to change.
      expect(clip(markup)).toContain(words);
    },
  );

  test("leaves a lazy image's class saying lazy", () => {
    // `_fixLazyImages` copies `data-src` over `src` only for a class saying
    // `lazy`; an earlier draft dropped the token and clipped the placeholder.
    const html = clip(
      '<p>Look: <img class="media-lazy" src="/placeholder.gif" ' +
        'data-src="/target.jpg" alt="pic"> there.</p>',
    );
    expect(html).toContain("target.jpg");
    expect(html).not.toContain("placeholder.gif");
  });

  test("leaves a fallback image visible", () => {
    // `_isProbablyVisible` keeps an `aria-hidden` image whose class says
    // `fallback-image` — Wikimedia's formulas.
    expect(
      clip(
        '<p>Formula <img aria-hidden="true" class="media-fallback-image" ' +
          'src="/fb.png" alt="x"> here.</p>',
      ),
    ).toContain("fb.png");
  });

  test("leaves a box saying content a candidate", () => {
    // `okMaybeItsACandidate` saves `header media-content` from the `header`
    // match because the class says `content`, which also makes up for
    // `media`. A bare `header` would be deleted.
    const html = clip(
      '<div class="header media-content"><p>Section one words.</p>' +
        "<p>Section two words.</p></div>",
    );
    expect(html).toContain("Section one words.");
  });

  test.each([
    "media-sidebar",
    "social-media",
    "related-media",
    "media-promo",
    "media-share",
    "media-widget",
    "social media-column",
  ])('leaves furniture classed "%s" out', (name) => {
    // With `media` gone the name still says furniture, so it keeps every
    // verdict it had. `social media-column` is the sharp one: its `column`
    // let it past `unlikelyCandidates`, and the docking was all that was left.
    const html = clip(
      `<div class="${name}"><p>Furniture sentence, kept out.</p>` +
        "<p>And a second, so Readability keeps the box.</p></div>",
    );
    expect(html).not.toContain("Furniture sentence");
  });

  test.each([
    "social-links",
    // `content` cancels `promo` in Readability's weight, so the weight alone
    // would call this panel harmless once `media` was gone.
    "promo-content",
  ])('leaves a box whose id says "%s" out', (id) => {
    expect(
      clip(
        `<div id="${id}" class="media-column"><p>Follow us.</p>` +
          "<p>Sign up for the newsletter today.</p></div>",
      ),
    ).not.toContain("Follow us");
  });

  /** The whole clip, through the shipped entry point. */
  function clipBody(body: string): string {
    const window = new Window({ url: "https://example.com/post" });
    window.document.write(
      `<!doctype html><html><head><title>Post</title></head><body>${body}</body></html>`,
    );
    const payload = clipPage(
      window.document as unknown as Document,
      "https://example.com/post",
    );
    // Not the raw-body fallback, which keeps everything: a hook that threw
    // would land there and pass every assertion about what was kept.
    expect(payload.readabilityFailed).toBe(false);
    return payload.markdown;
  }

  test("leaves Readability's retry for a story it first passed over", () => {
    // `community` makes the story an unlikely candidate on the first attempt,
    // which finds only the teaser; main deletes that for its `media`, comes up
    // short, and retries with looser rules into the story. Rescuing the teaser
    // first carried it over the 500-character line and stopped the retry.
    const story = [1, 2, 3, 4, 5, 6, 7, 8]
      .map(
        (n) =>
          `<p>Story paragraph ${n}. ${"The reporting continues here. ".repeat(8)}</p>`,
      )
      .join("");
    const teaser =
      '<div class="media-column"><h3>From our other publications</h3>' +
      `<p>Teaser one ${"read more elsewhere today ".repeat(12)}</p>` +
      `<p>Teaser two ${"read more elsewhere today ".repeat(12)}</p></div>`;
    const markdown = clipBody(
      `<main class="community">${story}</main>${teaser}`,
    );
    expect(markdown).toContain("Story paragraph 1.");
    expect(markdown).toContain("Story paragraph 8.");
    expect(markdown).not.toContain("Teaser one");
  });

  test("never rescues a box at the cost of what main kept", () => {
    // Inside a <figure> the gallery escapes clean-up's pictures-per-paragraph
    // rule, but its twelve pictures still count against the chapter around it.
    // Rescued, it got the chapter deleted — report and all — and the retry
    // returned the comments. Main deletes the gallery and keeps the report.
    const report = [1, 2, 3]
      .map(
        (n) =>
          `<p>Report paragraph ${n}. ${"The council met on Tuesday to vote ".repeat(4)}</p>`,
      )
      .join("");
    const pictures = Array.from(
      { length: 12 },
      (_, i) => `<img src="/g${i}.jpg" alt="Photo ${i}">`,
    ).join("");
    const comments = [1, 2, 3, 4, 5, 6]
      .map(
        (n) =>
          `<div class="comment"><p>Comment ${n} ${"I think this is a fine report indeed ".repeat(4)}</p></div>`,
      )
      .join("");
    const markdown = clipBody(
      `<div class="chapter">${report}<figure><div class="media-column">` +
        `${pictures}<p>Gallery caption words.</p></div></figure></div>` +
        `<div class="community">${comments}</div>`,
    );
    expect(markdown).toContain("Report paragraph 1.");
    expect(markdown).toContain("Report paragraph 3.");
    // The gallery stays deleted, as main has it: the decision was made, not
    // skipped. (It is made on the retry; the first attempt is under 500.)
    expect(markdown).not.toContain("/g0.jpg");
    expect(markdown).not.toContain("Gallery caption words.");
  });

  test.each([
    ['role="complementary"', "a region the first attempt deletes"],
    ['rel="author"', "a second byline"],
    ['itemprop="author"', "the microdata spelling of one"],
  ])("leaves a box carrying %s out (%s)", (attrs) => {
    // A byline before it, so Readability has stopped looking for one; and a
    // story only a retry finds, since that retry keeps unlikely roles.
    const story = [1, 2, 3, 4, 5, 6, 7, 8]
      .map(
        (n) =>
          `<p>Story paragraph ${n}. ${"The reporting continues here. ".repeat(8)}</p>`,
      )
      .join("");
    const markdown = clipBody(
      '<main class="community"><p class="byline">By Jane Doe</p>' +
        `${story}<div class="media-column" ${attrs}><p>Panel words here.</p>` +
        "<p>More of the panel.</p></div></main>",
    );
    expect(markdown).toContain("Story paragraph 8.");
    expect(markdown).not.toContain("Panel words here.");
  });

  test("keeps a box hidden before an earlier pass moved it", () => {
    // `joinSplitArticleBodies` moves the second stretch's children into the
    // first, out of the `d-none` section around it. Main publishes the moved
    // paragraphs — Readability never knew `d-none` — but deletes the box.
    const para = (n: number) =>
      `<p>Paragraph ${n} of the story, with enough words in it that Readability reads it as prose rather than chrome around the page.</p>`;
    const part = (inner: string) =>
      `<div class="post-content post-content-double">${inner}</div>`;
    const markdown = clipBody(
      `<article class="double-column h-entry"><div>${part(para(1) + para(2) + para(3))}</div>` +
        `<section class="d-none">${part(
          para(4) +
            para(5) +
            '<div class="media-column"><p>Hidden quote words here.</p>' +
            "<p>And its attribution line.</p></div>",
        )}</section></article>`,
    );
    expect(markdown).toContain("Paragraph 5 of the story");
    expect(markdown).not.toContain("Hidden quote words");
  });

  test("records a hiding class on a box of any tag", () => {
    // Readability turns a sibling it appends into a <div> — a <main> among
    // them — so the box clean-up sees need not have been one when the page was
    // read. The marker is an attribute, which that retagging copies across.
    const { html } = prepare(
      '<main class="media-column d-none"><p>Hidden.</p></main>',
    );
    expect(html).toContain("data-tiro-hidden-around");
  });

  test("keeps a box hidden by an ancestor outside the chosen article", () => {
    // By clean-up Readability has moved the article out of its <main>, so the
    // hiding class has to be read before it does. Main publishes the article
    // itself — Readability never knew `d-none` — but not the box.
    const markdown = clipBody(
      `<main class="d-none"><article>${filler}` +
        '<div class="media-column"><p>Hidden quote words here.</p>' +
        `<p>And its attribution line.</p></div>${filler}</article>` +
        '<nav><a href="/a">A</a> <a href="/b">B</a></nav></main>',
    );
    expect(markdown).toContain("Body sentence");
    expect(markdown).not.toContain("Hidden quote words");
  });

  test("leaves a share bar's code block out", () => {
    expect(
      clip(
        '<div class="social-media"><pre><code>share_me()</code></pre></div>',
      ),
    ).not.toContain("share_me()");
  });

  test.each([
    'class="hidden PA4F1q_media-column"',
    'hidden class="PA4F1q_media-column"',
    // Readability's regex never knew `d-none`: the `media` docking was all
    // that kept this box out, so taking it away would publish it.
    'class="d-none PA4F1q_media-column"',
  ])("keeps a box the page hides hidden: %s", (attrs) => {
    // Two paragraphs: Readability swaps a box holding one for that one, and
    // the class would never be weighed at all.
    const markup = `<div ${attrs}><p>Hidden words.</p><p>And more.</p></div>`;
    expect(clip(markup)).not.toContain("Hidden words.");
  });

  test.each([
    "<p>Hidden words.</p><p>And more.</p>",
    "<pre><code>hidden_code()</code></pre>",
  ])("keeps a box inside a hidden one hidden: %s", (inside) => {
    const html = clip(
      `<div class="d-none"><div class="PA4F1q_media-column">${inside}</div></div>`,
    );
    expect(html).not.toContain("Hidden words.");
    expect(html).not.toContain("hidden_code()");
  });

  test("judges what a rescued box holds as the rest of the article", () => {
    // The owner's decision (2026-12-06). A part a class hides is published
    // here as it is anywhere else Readability cannot see the stylesheet;
    // whether such parts belong in a clip is a question for the whole article,
    // not for the boxes this repair happens to rescue.
    const html = clip(
      '<div class="PA4F1q_media-column"><p>Visible caption words.</p>' +
        '<p class="d-none">Alternative words.</p>' +
        '<figure><div class="d-none"><img src="/alt.jpg" alt="alt"></div>' +
        "</figure>" +
        '<pre class="d-none"><code>alt_sample()</code></pre>' +
        "<p>And a second visible line.</p></div>",
    );
    expect(html).toContain("Visible caption words.");
    expect(html).toContain("And a second visible line.");
    expect(html).toContain("Alternative words.");
    expect(html).toContain("alt.jpg");
    expect(html).toContain("alt_sample()");
  });

  test("saves a code block whose wrapper says media and scroll at once", () => {
    // The code pass clears `media-scroll` before Readability, as it has since
    // 0.11.1; nothing is left for this repair to do.
    const html = clip(
      '<div class="media-scroll"><pre><code>run_twice()</code></pre></div>',
    );
    expect(html).toContain("run_twice()");
  });

  test("changes nothing before Readability", () => {
    // The whole point: the prepared document, which Readability scores to
    // choose its article, is main's.
    expect(prepare(column).html).toContain('class="PA4F1q_media-column"');
  });
});

describe("chart svgs", () => {
  function markdownForPrepared(html: string): string {
    const { doc, html: prepared } = prepare(html);
    return htmlToMarkdown(foldFiguresIn(prepared, doc)).markdown.trim();
  }

  test("drops an svg that paints text, where nothing can be said for it", () => {
    // Turndown has no rule for <svg>, so it emits every text node in document
    // order with no separators — a chart arrives as one run of glyphs. One in
    // a figure is described instead (ADR 0044); one loose in a section has no
    // host to describe it by, and is deleted as it always was.
    const md = markdownForPrepared(
      "<p>Before.</p><section><svg><text>0</text><text>1</text>" +
        "<text>2</text><text>3</text><text>Original implementation</text>" +
        "<text>Speedup on an NVIDIA H100</text></svg>" +
        "<p>Inference speedup.</p></section><p>After.</p>",
    );
    expect(md).not.toContain("Speedup on an NVIDIA H100");
    expect(md).toContain("Inference speedup.");
  });

  test("keeps an icon carrying only a title", () => {
    // <title>/<desc> are accessibility labels, not painted glyphs, and a link
    // around an icon would otherwise convert to `[](…)`.
    const md = markdownForPrepared(
      '<p><a href="/share"><svg><title>Share</title></svg></a></p>',
    );
    expect(md).toBe("[Share](/share)");
    expect(md).not.toContain("[](");
  });

  test("keeps a link whose label is painted text", () => {
    // An <a>'s SVG text is the link's only label; deleting it leaves `[](…)`.
    const md = markdownForPrepared(
      '<p><a href="/d"><svg><text>Download PDF</text></svg></a></p>',
    );
    expect(md).toBe("[Download PDF](/d)");
  });

  test("keeps a lone painted label", () => {
    // One label is not soup — it converts to a sensible word, so leaving it
    // alone is the same output as before this pass existed.
    const md = markdownForPrepared(
      "<p>Before <svg><text>Status: ok</text></svg> after</p>",
    );
    expect(md).toBe("Before Status: ok after");
  });

  test("drops only once there are a chart's worth of labels", () => {
    const label = (n: number) => `<text>L${n}</text>`;
    const three = markdownForPrepared(
      `<p>A <svg>${[1, 2, 3].map(label).join("")}</svg> B</p>`,
    );
    expect(three).toContain("L1L2L3");
    const many = markdownForPrepared(
      `<p>A <svg>${[1, 2, 3, 4, 5].map(label).join("")}</svg> B</p>`,
    );
    expect(many).toBe("A B");
  });

  test("runs after math recovery, so a MathJax formula survives", () => {
    const { doc } = prepare(
      '<p>Given <span class="MathJax_SVG"><svg><text>x2</text></svg></span>' +
        '<script type="math/tex">x^2</script> holds.</p>',
    );
    expect(formulas(doc)).toEqual(["$x^2$"]);
  });
});

describe("code wrappers Readability would delete", () => {
  /** Enough prose either side that Readability keeps the article at all. */
  const filler = `<p>${"Body sentence with enough words to score. ".repeat(20)}</p>`;

  /** The clipper's real order: prepare, then extract. */
  function clip(markup: string): string {
    const window = new Window();
    window.document.body.innerHTML = `<article>${filler}${markup}${filler}</article>`;
    const doc = window.document as unknown as Document;
    prepareForClipping(doc);
    const extracted = new Readability(doc as never).parse()?.content ?? "";
    // Never fall back to the raw body the way the clipper does. A case that
    // accidentally starved Readability would exercise the path where this whole
    // defect is invisible, and pass for the wrong reason.
    if (extracted === "") throw new Error("Readability extracted nothing");
    return extracted;
  }

  /** The copy control these wrappers carry, live region and all. */
  const controls =
    '<div class="absolute top-3 right-3">' +
    '<button type="button" aria-label="Copy code"><span></span></button>' +
    '<span role="status" class="sr-only"></span></div>';

  /** Shape A: the plain block. `overflow-hidden` is what costs it its life. */
  const plain =
    '<div data-not-prose="true" class="overflow-hidden rounded-card border ' +
    'bg-surface-2 group relative">' +
    '<div class="code-block-scroll relative py-4 pl-4 text-code">' +
    '<pre class="block w-full pr-4"><code>const answer = 42;\nconsole.log(answer);</code></pre>' +
    `</div>${controls}</div>`;

  /** Shape B: highlighter output, one level deeper and with no `<code>`. */
  const highlighted =
    '<div data-not-prose="true" class="overflow-hidden rounded-card border ' +
    'bg-surface-2 group relative">' +
    '<div class="code-block-scroll relative py-4 pl-4 text-code">' +
    '<div class="block w-full pr-4"><pre class="shiki shiki-themes">' +
    '<span class="line"><span>const shiki = true;</span></span></pre></div>' +
    `</div>${controls}</div>`;

  /** Shape C: a tabbed sample — the one a layout-only allow-list refuses. */
  const tabbed =
    '<div data-cds="Tabs" data-not-prose="true" class="overflow-hidden ' +
    'rounded-card border bg-surface-2">' +
    '<div id="panel-py" role="tabpanel" tabindex="-1" ' +
    'aria-labelledby="tab-py" class="cds-reset ' +
    'outline-none focus-visible:outline-hidden">' +
    '<div class="h-full py-4 pl-4 text-code overflow-x-auto" tabindex="0">' +
    '<div class="inline-block min-w-full pr-4">' +
    '<pre class="shiki shiki-themes"><span class="line">import anthropic' +
    "</span></pre></div></div></div></div>";

  test("keeps a block whose wrapper class trips the negative regex", () => {
    // `overflow-hidden` contains `hidden`, and _getClassWeight's regex is a
    // substring test, so weight is -25 and _cleanConditionally deletes the
    // subtree at `weight + contentScore < 0` — with contentScore hardcoded to
    // 0 — before anything looks at what the wrapper holds.
    expect(clip(plain)).toContain("console.log(answer);");
  });

  test("keeps a highlighter's block, nested one level deeper", () => {
    expect(clip(highlighted)).toContain("const shiki = true;");
  });

  test("keeps a tabbed block, whose panel is labelled and focusable", () => {
    // `aria-labelledby` is the attribute this fixture was missing, and the gap
    // was invisible to every offline test: the served HTML carries no `aria-*`
    // on that panel, React adds it on hydration, so only a clip taken in a real
    // browser could show the block being lost. It was — 14 of 15 blocks landed
    // in the vault while the sweep and this suite both reported 15.
    //
    // The divergence from carriesMoreThanLayout in one test: this panel carries
    // `id`, `role` and `tabindex`, a layout-only allow-list refuses it, and its
    // own `outline-hidden` class then deletes the sample.
    expect(clip(tabbed)).toContain("import anthropic");
  });

  test("keeps a block too short to be mistaken for furniture", () => {
    // A one-line install command is the shortest real code block there is, and
    // `_cleanConditionally` has a `contentLength < 25` clause. It does not fire
    // here — it also requires `linkDensity > 0` and code has no links — so this
    // pins the outcome rather than that mechanism. An earlier comment claimed
    // the clause as the reason unwrapping beats declassifying; it is not.
    expect(
      clip('<div class="overflow-hidden"><pre><code>npm i</code></pre></div>'),
    ).toContain("npm i");
  });

  test("the recovered block is a verbatim code block", () => {
    // ADR 0003: a block that stops being `code` leaves VERBATIM_BLOCK_TYPES and
    // is sent to the translator. Recovering it has to recover it *as* code.
    const md = htmlToMarkdown(clip(plain)).markdown;
    const block = splitBlocks(md).find((b) => b.type === "code");
    expect(block?.text).toContain("console.log(answer);");
  });

  test("leaves a hidden block hidden", () => {
    // Unwrapping discards the attributes Readability excludes on, so a wrapper
    // the page hid must never become one it did not. ADR 0011 records this as
    // the failure this file guards against.
    const markup =
      '<div hidden class="overflow-hidden"><pre><code>secret()</code></pre>' +
      "</div>";
    // The wrapper still carries the attribute Readability excludes on...
    expect(prepare(markup).html).toContain('hidden=""');
    // ...so the block Readability would have dropped is still dropped.
    expect(clip(markup)).not.toContain("secret()");
  });

  test("leaves a block hidden by an inline style hidden", () => {
    // `style` is admitted as layout, so the display:none it can carry has to be
    // read rather than assumed absent.
    const { html } = prepare(
      '<div style="display: none" class="overflow-hidden"><pre><code>' +
        "secret()</code></pre></div>",
    );
    expect(html).toContain("display: none");
  });

  test("leaves a sidebar's code block rejectable", () => {
    // Only the negative *weight* regex is declined. Readability's genuine
    // rejection pass, _removeUnlikelyCandidates, still stands — so furniture
    // holding nothing but a snippet stays furniture.
    const { html } = prepare(
      '<div class="sidebar"><pre><code>side()</code></pre></div>',
    );
    expect(html).toContain('class="sidebar"');
  });

  test("leaves a byline wrapper alone", () => {
    const { html } = prepare(
      '<div class="p-author"><pre><code>whoami</code></pre></div>',
    );
    expect(html).toContain('class="p-author"');
  });

  test.each([
    'class="overflow-hidden" id="column-header"',
    'class="content overflow-hidden" id="scroll-example"',
  ])("judges a wrapper by its classes alone: %s", (attrs) => {
    // As it has since 0.11.1. The id is Readability's to read, and a check
    // written for the media pass must not veto a repair main makes.
    expect(clip(`<div ${attrs}><pre><code>run()</code></pre></div>`)).toContain(
      "run()",
    );
  });

  test("keeps a block whose ancestor hides only a scrollbar", () => {
    // The wrapper's own classes only, as since 0.11.1: a refusal here costs a
    // block main kept, so it may not rest on an ancestor's state class.
    const window = new Window();
    window.document.body.innerHTML =
      `<article class="scrollbar-hidden nav-hidden">${filler}` +
      '<div class="overflow-hidden"><pre><code>visible_sample()</code></pre>' +
      `</div>${filler}</article>`;
    const doc = window.document as unknown as Document;
    prepareForClipping(doc);
    expect(new Readability(doc as never).parse()?.content).toContain(
      "visible_sample()",
    );
  });

  test.each([
    ['aria-hidden="true"', "hidden from assistive tech and from Readability"],
    ['aria-modal="true" role="dialog"', "a dialog, not the article"],
    ['rel="author"', "a byline"],
    ['itemprop="author"', "the microdata spelling of one"],
  ])("a wrapper carrying %s keeps its own verdict", (attrs) => {
    // Nothing here is enumerated any more. The element is left in place with
    // every attribute it arrived with, so Readability reaches these verdicts
    // itself — which is the whole point of clearing tokens instead of
    // unwrapping. The earlier design had to mirror each of these rules, and
    // missed `aria-labelledby` in a way no offline test could see.
    expect(
      clip(
        `<div ${attrs} class="overflow-hidden"><pre><code>run()</code></pre></div>`,
      ),
    ).not.toContain("run()");
  });

  test("a hydrated tab panel keeps its code", () => {
    // The shape that broke the unwrap design: React adds `aria-labelledby` on
    // hydration, the attribute allow-list refused it, and the panel was then
    // deleted for its own `outline-hidden`. Nothing reads attributes now.
    expect(
      clip(
        '<div id="p" role="tabpanel" tabindex="-1" aria-labelledby="t" ' +
          'class="cds-reset focus-visible:outline-hidden data-[ending-style]:hidden">' +
          '<div class="inline-block"><pre><code>import anthropic</code></pre>' +
          "</div></div>",
      ),
    ).toContain("import anthropic");
  });

  test("leaves a dialog alone", () => {
    // UNLIKELY_ROLES is not a heuristic to second-guess: a code sample inside a
    // dialog is not the article's.
    const { html } = prepare(
      '<div role="dialog" class="overflow-hidden"><pre><code>modal()' +
        "</code></pre></div>",
    );
    expect(html).toContain('role="dialog"');
  });

  test("leaves a wrapper carrying an attribute that could mean something", () => {
    const { html } = prepare(
      '<div rel="author" class="overflow-hidden"><pre><code>who()' +
        "</code></pre></div>",
    );
    expect(html).toContain('rel="author"');
  });

  test("leaves a wrapper carrying a sentence alone", () => {
    // Text beside the code is content, and the class Readability objected to
    // may well be about the sentence rather than the sample.
    const { html } = prepare(
      '<div class="overflow-hidden"><p>What this shows.</p>' +
        "<pre><code>run()</code></pre></div>",
    );
    expect(html).toContain('class="overflow-hidden"');
    expect(html).toContain("What this shows.");
  });

  test("leaves a wrapper holding two blocks alone", () => {
    // A side-by-side comparison is a shape, and this pass has no reading of it.
    const { html } = prepare(
      '<div class="overflow-hidden"><pre><code>before()</code></pre>' +
        "<pre><code>after()</code></pre></div>",
    );
    expect(html).toContain('class="overflow-hidden"');
  });

  test.each([
    ['class="hidden"', "Tailwind's display:none"],
    ['class="is-hidden"', "Bulma"],
    ['class="d-none"', "Bootstrap"],
    ['class="sr-only"', "the screen-reader convention"],
    ['class="u-hidden"', "a compound nobody enumerated"],
    ['class="js-hidden"', "another"],
    ['class="hidden-sm"', "and another"],
    ['class="always-hidden"', "and another"],
    ['class="md:hidden"', "a breakpoint this cannot evaluate"],
    ['class="dark:hidden"', "a theme this cannot evaluate"],
    ['class="group-hover:hidden"', "a pointer state this cannot evaluate"],
    ['class="md:data-[x]:hidden"', "two conditions, one unanswerable"],
    [
      'class="data-[state=inactive]:hidden" data-state="inactive"',
      "a panel that really is inactive",
    ],
    [
      'class="data-[state=\'inactive\']:hidden" data-state="inactive"',
      "the same, written with quotes as HTML forces",
    ],
    [
      'class="data-[state=&quot;inactive&quot;]:hidden" data-state="inactive"',
      "and with the double quotes entity-escaped",
    ],
    [
      'class="data-[state~=inactive]:hidden" data-state="inactive"',
      "a selector operator this does not model",
    ],
  ])("leaves %s for Readability to judge", (attrs) => {
    // The assertion is about *this* pass, not about the verdict: the class
    // token survives, so whatever Readability makes of it still stands — which
    // for `d-none` and `sr-only` is nothing, its regex having never known
    // those. Clearing the token is what would take even that verdict away.
    const { html } = prepare(
      `<div ${attrs}><pre><code>secret()</code></pre></div>`,
    );
    const token = attrs.match(/class="([^"]+)"/)?.[1] ?? attrs;
    expect(html).toContain(token);
  });

  test("a block hidden with a bare class stays out of the clip", () => {
    // End to end for the token Readability does catch, so the guard is pinned
    // by consequence and not only by structure. `hidden` is how Tailwind spells
    // `display: none`, and it is caught in the negative-weight regex alone —
    // the regex this pass declines — so nothing else would stop it.
    expect(
      clip('<div class="hidden"><pre><code>secret()</code></pre></div>'),
    ).not.toContain("secret()");
  });

  test.each([
    ['class="overflow-hidden"', "the collision this pass exists for"],
    ['class="focus-visible:outline-hidden"', "a variant of the same"],
    ['class="code-block-scroll"', "the other colliding token"],
    ['class="overflow-x-hidden"', "the axis variants of the same"],
    ['class="not-sr-only"', "contains a hiding word, does the opposite"],
    ['class="backface-hidden"', "contains one, hides nothing"],
    ['class="data-[ending-style]:hidden"', "an animation that is not running"],
    [
      'class="data-[state=inactive]:hidden" data-state="active"',
      "the panel that is showing",
    ],
    [
      'class="data-[state=\'inactive\']:hidden" data-state="active"',
      "quotes normalized, condition still false",
    ],
    ['class="data-[disabled]:hidden"', "a flag the element does not carry"],
  ])("still recovers the block behind %s", (attrs) => {
    // The other half of the same rule. Whole-token matching separates
    // `overflow-hidden` from `hidden`; reading the `data-[…]` condition against
    // the element separates a panel that really is inactive from one merely
    // capable of becoming so.
    expect(
      clip(`<div ${attrs}><pre><code>shown()</code></pre></div>`),
    ).toContain("shown()");
  });

  test.each([
    "promo",
    "widget",
    "contact",
    "shopping",
    "tags",
    "meta",
    "outbrain",
    "share",
  ])('leaves furniture classed "%s" rejectable', (cls) => {
    // Only `hidden` and `scroll` are excepted from the negative-weight regex.
    // Declining it wholesale handed each of these eight back a code block
    // Readability had been deleting — they are the tokens that are
    // negative-weight *without* also being unlikely candidates, so nothing
    // else in the guard was catching them.
    const { html } = prepare(
      `<div class="${cls}"><pre><code>furniture()</code></pre></div>`,
    );
    expect(html).toContain(`class="${cls}"`);
  });

  test("leaves a citation export dropped", () => {
    // A real corpus shape: four <pre> citation blocks inside a collapsed
    // <details>. Readability is right to drop them as furniture, and there is
    // no <div> in the chain for this pass to touch. It must stay that way.
    const { html } = prepare(
      '<details class="cite-export"><ul class="citation-formats"><li>' +
        "<pre>Brown, B. K. (2026). Title.</pre></li></ul></details>",
    );
    expect(html).toContain('class="cite-export"');
  });

  test("leaves an image beside the code alone", () => {
    // Structural, not textual: an <img> carries no text and is still content.
    const { html } = prepare(
      '<div class="overflow-hidden"><img src="d.png" alt="d">' +
        "<pre><code>run()</code></pre></div>",
    );
    expect(html).toContain('class="overflow-hidden"');
  });
});

describe("code languages survive Readability", () => {
  /** Enough prose either side that Readability keeps the article at all. */
  const filler = `<p>${"Body sentence with enough words to score. ".repeat(20)}</p>`;

  /**
   * The whole clip, through the shipped entry point.
   *
   * Every other code test in this file goes straight from `prepareForClipping`
   * to `htmlToMarkdown`, and that is exactly why this defect shipped: the step
   * that erases the language sits between them. A test that does not run
   * Readability cannot see it.
   */
  function fenceOf(markup: string): string {
    const window = new Window({ url: "https://example.test/a" });
    window.document.body.innerHTML = `<article>${filler}${markup}${filler}</article>`;
    const payload = clipPage(
      window.document as unknown as Document,
      "https://example.test/a",
    );
    // The raw-body fallback never lost the class in the first place, so a case
    // that quietly took it would pass without proving anything.
    expect(payload.readabilityFailed).toBe(false);
    return (payload.markdown.match(/^```.*$/m) ?? ["<no fence>"])[0];
  }

  test("a language the page declared reaches the fence", () => {
    // The case the ten tests above cannot see. `_cleanClasses` strips `class`
    // from everything Readability returns, and a page that marks its code up
    // correctly is the common case — so this is most of the vault's 50 bare
    // fences, not an edge.
    expect(
      fenceOf('<pre><code class="language-python">import os</code></pre>'),
    ).toBe("```python");
  });

  test.each([
    ['<pre><code class="lang-ruby">puts 1</code></pre>', "```ruby"],
    ['<pre><code data-lang="go">package main</code></pre>', "```go"],
    [
      '<div class="highlight-source-js"><pre><code>let a = 1;</code></pre></div>',
      "```js",
    ],
    [
      '<pre><code class="sourceCode haskell">main = pure ()</code></pre>',
      "```haskell",
    ],
  ])("a recovered language reaches it too: %s", (markup, expected) => {
    expect(fenceOf(markup)).toBe(expected);
  });

  test("a page that names no language still gets a bare fence", () => {
    expect(fenceOf("<pre><code>plain text here</code></pre>")).toBe("```");
  });

  test("a highlighter's block with no language stays bare", () => {
    // Shape B/C from platform.claude.com: Shiki output carries no language
    // anywhere in the DOM, and the tab labels beside it are a guess this
    // deliberately does not make.
    expect(
      fenceOf(
        '<pre class="shiki"><span class="line">const a = 1;</span></pre>',
      ),
    ).toBe("```");
  });

  test("a junk language class writes no marker", () => {
    expect(
      fenceOf('<pre><code class="language-&lt;script&gt;">x</code></pre>'),
    ).toBe("```");
  });

  test("a fence still widens around backticks in the code", () => {
    // Restoring the class rather than adding a Turndown rule is what keeps this
    // working: the arithmetic stays Turndown's.
    expect(
      fenceOf('<pre><code class="language-md">a\n```\nb</code></pre>'),
    ).toBe("````md");
  });

  test("the marker is what crosses Readability, not the class", () => {
    // The mechanism itself, so a future change to either half is caught rather
    // than merely observed through the fence.
    const window = new Window();
    window.document.body.innerHTML = `<article>${filler}<pre><code class="language-python">import os</code></pre>${filler}</article>`;
    const doc = window.document as unknown as Document;
    prepareForClipping(doc);
    expect(doc.body.innerHTML).toContain(`${CODE_LANG_ATTR}="python"`);
    const extracted = new Readability(doc as never).parse()?.content ?? "";
    expect(extracted).toContain(`${CODE_LANG_ATTR}="python"`);
    expect(extracted).not.toContain("language-python");
  });

  test("a marker the page wrote itself is discarded", () => {
    // The marker is a private contract between dom-prepare and Turndown, and a
    // page is untrusted input. Backticks in a page-authored value open a fence
    // markdown cannot close: the block stops being `code`, so it goes to the
    // translator, and the stray closer swallows the prose after it (ADR 0003).
    expect(
      fenceOf('<pre><code data-tiro-lang="js```">payload()</code></pre>'),
    ).toBe("```");
  });

  test("a page-authored marker cannot cost a block its type", () => {
    const window = new Window({ url: "https://evil.test/a" });
    window.document.body.innerHTML = `<article>${filler}<pre><code data-tiro-lang="js\`\`\`">payload()</code></pre>${filler}</article>`;
    const { markdown } = clipPage(
      window.document as unknown as Document,
      "https://evil.test/a",
    );
    const block = splitBlocks(markdown).find((b) =>
      b.text.includes("payload()"),
    );
    expect(block?.type).toBe("code");
  });

  test("the marker never reaches the markdown", () => {
    const window = new Window({ url: "https://example.test/a" });
    window.document.body.innerHTML = `<article>${filler}<pre><code class="language-python">import os</code></pre>${filler}</article>`;
    const { markdown } = clipPage(
      window.document as unknown as Document,
      "https://example.test/a",
    );
    expect(markdown).not.toContain(CODE_LANG_ATTR);
  });
});

describe("markers the page wrote itself", () => {
  /** Enough prose either side that Readability keeps the article at all. */
  const filler = `<p>${"Body sentence with enough words to score. ".repeat(20)}</p>`;

  test("a page-authored math marker cannot split a paragraph", () => {
    // `data-tiro-math` has the same exposure `data-tiro-lang` does, and had it
    // first: the Turndown rule fires on the attribute alone, so a page that
    // writes one gets `$$…$$` emitted mid-paragraph — three blocks where the
    // article has one, which is the ADR 0003 alignment contract.
    const window = new Window({ url: "https://evil.test/a" });
    window.document.body.innerHTML = `<article>${filler}<p>Before. <span ${MATH_ATTR}="display">x$$ INJECTED</span> After.</p>${filler}</article>`;
    const { markdown, hasMath } = clipPage(
      window.document as unknown as Document,
      "https://evil.test/a",
    );
    expect(markdown).toContain("Before. x$$ INJECTED After.");
    // And it cannot set the flag that turns every price on the page into a
    // formula, which is what `escapeLiteralDollars` exists to prevent.
    expect(hasMath).toBe(false);
  });
});

describe("a <font> does not end the paragraph it sits in", () => {
  /**
   * The whole clip, through the shipped entry point, for the same reason the
   * fence tests above give: this defect lives *inside* Readability, and a test
   * that goes straight from `prepareForClipping` to `htmlToMarkdown` cannot
   * see it.
   *
   * `<br><br>` rather than `<p>` because that is the shape that reaches the
   * code at fault — `_replaceBrs` builds the paragraphs itself, moving siblings
   * into one only while they are phrasing content, and `FONT` is missing from
   * Readability's list of those.
   */
  const filler = "Body sentence with enough words to score. ".repeat(20);

  function bodyOf(markup: string): string {
    const window = new Window({ url: "https://example.test/a" });
    window.document.body.innerHTML = `<article>${filler}<br><br>${markup}<br><br>${filler}</article>`;
    const payload = clipPage(
      window.document as unknown as Document,
      "https://example.test/a",
    );
    // A case that quietly took the raw-body fallback never ran Readability, so
    // it would pass without proving anything.
    expect(payload.readabilityFailed).toBe(false);
    return payload.markdown;
  }

  /**
   * paulgraham.com's footnote marker. Every note on one essay arrived as a
   * stray `\[` paragraph followed by `1\] You can also…`, because the anchor
   * wrapping a `<font>` is not phrasing content and ended the paragraph
   * half-way through the marker.
   */
  test("a footnote marker survives in one paragraph", () => {
    const markup =
      '[<a name="f1n"><font color="#000000">1</font></a>] You can also make tokens flow.';
    const body = bodyOf(markup);
    expect(body).toContain("\\[1\\] You can also make tokens flow.");
    expect(body).not.toMatch(/\n\\\[\n/);
  });

  test("a font mid-sentence does not split the sentence", () => {
    const body = bodyOf(
      'One sentence <font size="2">with emphasis</font> that continues to its end.',
    );
    expect(body).toContain(
      "One sentence with emphasis that continues to its end.",
    );
  });

  // Unwrapping is about Readability's paragraph assembly, not about the tag's
  // own output — Turndown discards colour and size regardless. Nothing the
  // element held may go with it.
  test("keeps everything the font wrapped, including nested markup", () => {
    expect(bodyOf('<font color="red">kept <b>bold</b> text</font>')).toContain(
      "kept **bold** text",
    );
  });

  // The neighbours this deliberately leaves alone: unwrapping these would drop
  // a strikethrough Turndown's GFM plugin does render.
  test("leaves strikethrough alone", () => {
    expect(bodyOf("<s>struck</s> and <del>deleted</del>")).toContain(
      "~~struck~~ and ~~deleted~~",
    );
  });
});

describe("in-document links keep their targets", () => {
  /** prepare → place → markdown, without Readability: what the raw-body
   * fallback takes, and enough to see placement on its own. */
  function anchored(html: string): string {
    const { html: prepared, doc } = prepare(html);
    return htmlToMarkdown(placeAnchorsIn(prepared, doc)).markdown;
  }

  const ref = '<p>See <a href="#t">t</a>.</p>';

  test("anchors a heading something links to", () => {
    expect(anchored(`${ref}<h2 id="t">Section</h2>`)).toContain(
      '## <span id="t"></span>Section',
    );
  });

  // The bound. One arXiv paper carries 2257 ids and 258 references; anchoring
  // every id would put two thousand spans of noise in the vault to no end.
  test("ignores an id nothing links to", () => {
    expect(anchored('<h2 id="t">Section</h2>')).not.toContain("<span id=");
  });

  /**
   * The marking pass can only see the whole page; this pass sees what
   * Readability kept. A table of contents links to every heading and is
   * routinely dropped — anchoring on the marker alone would leave a span behind
   * for a link that is no longer anywhere in the article. Asking again, of the
   * extract, is what makes the bound mean what it says.
   */
  test("skips an anchor whose only link extraction dropped", () => {
    const { html: prepared, doc } = prepare(
      '<nav><a href="#t">Section</a></nav><h2 id="t">Section</h2>',
    );
    const kept = prepared.replace(/<nav>[\s\S]*?<\/nav>/, "");
    expect(kept).toContain(ANCHOR_ATTR);
    expect(placeAnchorsIn(kept, doc)).not.toContain("<span id=");
  });

  /**
   * Zola, Hugo and friends end every heading with a self-referential permalink
   * whose content is an icon or nothing at all. Turndown drops it, correctly —
   * so counting it as a reference would anchor every heading on such a site for
   * a link that is no longer in the markdown. Two real shapes, from the two
   * articles that surfaced this in the baseline sweep.
   */
  test.each([
    ["an empty permalink", '<a class="zola-anchor" href="#t"></a>'],
    [
      "one holding only an icon",
      '<a href="#t"><svg viewBox="0 0 16 16"></svg></a>',
    ],
  ])("ignores %s", (_name, permalink) => {
    expect(anchored(`<h2 id="t">Section${permalink}</h2>`)).not.toContain(
      "<span id=",
    );
  });

  // The case that keeps the rule honest: empty text, but it still renders.
  test("counts a link whose content is an image", () => {
    expect(
      anchored(
        `<p><a href="#t"><img src="https://e.com/i.png" alt=""></a></p><h2 id="t">S</h2>`,
      ),
    ).toContain('<span id="t"></span>');
  });

  /**
   * One element, two targets. The marker is a single attribute, so assigning it
   * per id meant the second hoist erased the first and one of the two links
   * kept pointing at nothing — both links survive, which is what makes the loss
   * silent.
   */
  test.each([
    ["in one paragraph", '<p><a name="a"></a><a name="b"></a></p>'],
    [
      "in consecutive paragraphs",
      '<p><a name="a"></a></p><p><a name="b"></a></p>',
    ],
  ])("keeps both names hoisted onto one heading, %s", (_name, markup) => {
    const out = anchored(
      `<p>See <a href="#a">a</a> and <a href="#b">b</a>.</p>${markup}<h2>Heading</h2>`,
    );
    expect(out).toContain('<span id="a"></span>');
    expect(out).toContain('<span id="b"></span>');
    // On the heading, not stranded in a paragraph Readability deletes.
    expect(out).toMatch(/^## <span id="a">/m);
  });

  /**
   * The hoist walks past paragraphs Readability deletes, and "deletes" is its
   * rule, not a text test: an image-only paragraph stays. Testing text alone
   * moved this target onto the heading *below* the photo, so the link jumped
   * past the thing it named — worse than not jumping, which is what it does
   * now (`anchorPoint` refuses an image-leading host because an anchor there
   * breaks the figure fold).
   */
  test("never hoists a target past an image", () => {
    const out = anchored(
      '<p>See <a href="#photo">the photo</a>.</p><p><a name="photo"></a></p>' +
        '<p><img src="https://e.com/p.jpg" alt="Photo"></p><h2>Next</h2>',
    );
    expect(out).toContain("![Photo](https://e.com/p.jpg)");
    expect(out).not.toMatch(/## <span id="photo">/);
  });

  /**
   * `CAPTION_INLINE` includes `IMG`, so an id on an image is an inline target
   * whose paragraph holds no text — it hoisted to the next block, sending the
   * link past the photo it named. And an anchor *before* an image costs the
   * figure fold: `foldFigureCaptions` needs the picture to be its container's
   * only meaningful child, and a span is one, so the caption silently became a
   * paragraph of its own. Both leave the link dead, which is where it started.
   */
  test.each([
    ["in a bare paragraph", "<p>%</p><h2>Next</h2>"],
    [
      "inside a captioned figure",
      "<figure>%<figcaption>The caption.</figcaption></figure>",
    ],
  ])("refuses an anchor on an image, %s", (_name, shape) => {
    const out = anchored(
      '<p>See <a href="#photo">the photo</a>.</p>' +
        shape.replace(
          "%",
          '<img id="photo" src="https://e.com/p.jpg" alt="Photo">',
        ),
    );
    expect(out).toContain("![Photo](https://e.com/p.jpg)");
    expect(out).not.toContain("<span id=");
  });

  // The case the refusal must not catch: a target on the figure itself is a
  // container, and its anchor goes in the caption, ahead of nothing.
  test("still anchors a figure carrying the id itself", () => {
    const out = anchored(
      '<p>See <a href="#fig1">it</a>.</p><figure id="fig1">' +
        '<img src="https://e.com/p.jpg" alt="Photo">' +
        "<figcaption>The caption.</figcaption></figure>",
    );
    expect(out).toContain('<span id="fig1"></span>The caption.');
  });

  test("resolves a legacy name= target as well as an id", () => {
    expect(anchored(`${ref}<p>[<a name="t">1</a>] Note.</p>`)).toContain(
      '<span id="t"></span>',
    );
  });

  test.each([
    ["list item", '<ul><li id="t">Author, Title.</li></ul>', "-   <span"],
    [
      "item wrapping a paragraph",
      '<ul><li id="t"><p>Author.</p></li></ul>',
      "-   <span",
    ],
    [
      "table cell",
      '<table><tr><td id="t">Cell</td></tr></table>',
      '<span id="t">',
    ],
    [
      "a container, at its first text",
      '<section id="t"><h3>Head</h3></section>',
      '### <span id="t"></span>Head',
    ],
  ])("anchors %s", (_name, markup, want) => {
    expect(anchored(ref + markup)).toContain(want);
  });

  /**
   * The hand-written anchor idiom, and the one target that does not survive at
   * all: Readability deletes a paragraph with no text in it. Needs the real
   * pipeline — a test that skips Readability cannot see the deletion.
   */
  test("hoists off an empty paragraph Readability deletes", () => {
    const filler = `<p>${"Body sentence with enough words to score. ".repeat(20)}</p>`;
    const window = new Window({ url: "https://example.test/a" });
    window.document.body.innerHTML = `<article>${filler}${ref}<p><a name="t"></a></p><h2>Adverbs</h2>${filler}</article>`;
    const payload = clipPage(
      window.document as unknown as Document,
      "https://example.test/a",
    );
    expect(payload.readabilityFailed).toBe(false);
    expect(payload.markdown).toContain('## <span id="t"></span>Adverbs');
  });

  // The marker's *value* reaches a public page, so a page-authored one must
  // never be trusted — the MATH_ATTR precedent, and it matters more here.
  test("clears a page-authored marker before marking", () => {
    const html = anchored(
      `${ref}<h2 id="t">Section</h2><p ${ANCHOR_ATTR}="evil">x</p>`,
    );
    expect(html).not.toContain('id="evil"');
  });

  test.each(["../etc", "a b", ""])("refuses the id %p", (id) => {
    const markup = `<p>See <a href="#${id}">t</a>.</p><h2 id="${id}">S</h2>`;
    expect(anchored(markup)).not.toContain("<span id=");
  });

  /**
   * The id goes into an attribute in a public article, so a quote in one must
   * never be able to close it. Written with single-quoted attributes because a
   * double-quoted fixture would be truncated by the parser before the rule ever
   * saw the character.
   */
  test("refuses an id carrying a quote rather than emitting it", () => {
    const md = anchored(`<p>See <a href='#a"b'>t</a>.</p><h2 id='a"b'>S</h2>`);
    expect(md).not.toContain("<span id=");
  });

  // A bare "#" addresses the top of the page rather than an id.
  test("ignores a bare hash link", () => {
    expect(
      anchored('<p><a href="#">top</a></p><h2 id="t">S</h2>'),
    ).not.toContain("<span id=");
  });

  describe("the three shapes an anchor must not break", () => {
    /**
     * Turndown's fenced-code rule wants the `<code>` to be the `<pre>`'s first
     * child. One inserted sibling collapses the whole block to inline code and
     * takes its language with it — measured, which is why this is a blanket
     * refusal rather than a placement rule.
     */
    test("a fence keeps its fence and its language", () => {
      const md = anchored(
        `${ref}<pre id="t"><code class="language-js">const a = 1;</code></pre>`,
      );
      expect(md).toContain("```js");
      expect(md).not.toContain("<span id=");
    });

    // `rehypeFigureCaptions` reads the picture at the start of the paragraph,
    // so an anchor in front of it stops the figure being recognised.
    test("a leading image is still the first thing in its paragraph", () => {
      const md = anchored(
        `${ref}<figure id="t"><img src="x.png" alt="alt"><figcaption>A caption.</figcaption></figure>`,
      );
      expect(md).toMatch(/!\[alt\]/);
      expect(md.indexOf("![alt]")).toBeLessThan(
        md.indexOf("<span") === -1
          ? Number.MAX_SAFE_INTEGER
          : md.indexOf("<span"),
      );
    });

    test("a task list keeps its checkbox", () => {
      const md = anchored(
        `${ref}<ul><li id="t"><input type="checkbox" checked> done</li></ul>`,
      );
      expect(md).toContain("[x]");
      expect(md.indexOf("[x]")).toBeLessThan(md.indexOf("<span id="));
    });
  });

  /**
   * The alignment contract, as one test. An anchor is inline, so it must never
   * change how a body splits — `zh.md` has to match block for block, and a
   * placement rule that looked harmless could add a row.
   */
  test("never changes a body's block structure", () => {
    const markup =
      '<h2 id="t">Sec</h2><p>Text.</p><ul><li id="b">Item</li></ul>' +
      '<pre><code class="language-js">const a = 1;</code></pre>';
    const linked = `<p>See <a href="#t">a</a> and <a href="#b">b</a>.</p>${markup}`;
    const bare = `<p>See a and b.</p>${markup}`;
    expect(splitBlocks(anchored(linked)).map((b) => b.type)).toEqual(
      splitBlocks(anchored(bare)).map((b) => b.type),
    );
  });
});

describe("a footnote reference the page replaced with a button", () => {
  /**
   * The whole clip, through the shipped entry point, because the defect is
   * Readability's own `_clean(articleContent, "button")`. Everything above
   * hands extraction a page that looks intact; a test that goes straight from
   * `prepareForClipping` to `htmlToMarkdown` never runs the step at fault and
   * would pass before the fix.
   */
  const filler = "<p>Body sentence with enough words to score.</p>".repeat(20);

  function clipped(markup: string): string {
    const window = new Window({ url: "https://example.test/a" });
    window.document.body.innerHTML = `<article>${filler}${markup}</article>`;
    const payload = clipPage(
      window.document as unknown as Document,
      "https://example.test/a",
    );
    // A case that quietly took the raw-body fallback never ran Readability, so
    // it would pass without proving anything.
    expect(payload.readabilityFailed).toBe(false);
    return payload.markdown;
  }

  const note = (id: string, ref: string, text = "There are rare cases.") =>
    `<li id="${id}"><p>${text} <a href="#${ref}" data-footnote-backref>↩</a></p></li>`;

  const notes = (...items: string[]) =>
    `<section class="footnotes" data-footnotes><ol>${items.join("")}</ol></section>`;

  /** vale.rocks' live DOM: `footnotes.js` has already swapped the reference. */
  const enhanced =
    '<p>Scaling should never<sup><button class="footnote-button" id="footnote-ref-1" popovertarget="footnote-popover-0">1</button></sup> be used here.</p>' +
    notes(note("footnote-1", "footnote-ref-1"));

  /** The same page before its script ran — what the repair has to reproduce. */
  const original =
    '<p>Scaling should never<sup><a id="footnote-ref-1" href="#footnote-1" data-footnote-ref>1</a></sup> be used here.</p>' +
    notes(note("footnote-1", "footnote-ref-1"));

  test("the reference reaches the markdown, linked to its note", () => {
    expect(clipped(enhanced)).toContain(
      'never<span id="footnote-ref-1"></span>[1](#footnote-1) be used here.',
    );
  });

  test("the note gains the anchor the backref points at", () => {
    expect(clipped(enhanced)).toContain('<span id="footnote-1"></span>');
  });

  /**
   * The invariant behind both of the above, and the one worth keeping: an
   * enhanced page has to clip exactly like the page it was built from. It also
   * says the repair does nothing to a page that never needed it — `original`
   * goes through the same pass and comes out the same way.
   */
  test("clips the same as the page before its script ran", () => {
    expect(clipped(enhanced)).toBe(clipped(original));
  });

  test("never changes a body's block structure", () => {
    expect(splitBlocks(clipped(enhanced)).map((b) => b.type)).toEqual(
      splitBlocks(clipped(original)).map((b) => b.type),
    );
  });

  /**
   * A reference whose content is an image, which a text test calls empty and
   * `producesLink` does not. Turndown renders it as a link around an image, so
   * the un-enhanced page publishes it; refusing here lost the picture as well
   * as the link.
   */
  test("an image-only reference clips like the page before its script ran", () => {
    const picture = '<img src="https://x.test/m.png" alt="note 1">';
    const withRef = (reference: string) =>
      `<p>Text<sup>${reference}</sup>.</p>${notes(note("fn-1", "fnref-1"))}`;
    const md = clipped(withRef(`<button id="fnref-1">${picture}</button>`));
    expect(md).toContain("[![note 1](https://x.test/m.png)](#fn-1)");
    expect(md).toBe(
      clipped(withRef(`<a id="fnref-1" href="#fn-1">${picture}</a>`)),
    );
  });

  /**
   * The page has to say these are footnotes. Reciprocity through an identified
   * list item is not that: a numbered tutorial linking at a `Run example`
   * button matches it exactly, and the repair then published the button's
   * label as a paragraph of its own — chrome Readability had deleted — with
   * the step and the button pointing circularly at each other.
   */
  test("leaves an ordinary list link at a button alone", () => {
    const md = clipped(
      '<ol><li id="step-1">Open the editor and <a href="#run-1">Run example</a> when ready.</li></ol>' +
        '<p>The sample runs here.</p><button id="run-1">Run example</button>',
    );
    // The page's own `[Run example](#run-1)` stays exactly as it was, dead
    // target and all. What must not happen is the repair acting on it: no
    // link back to the step, no anchor on either end, and above all no
    // paragraph made out of the button Readability deleted.
    expect(md).not.toContain("](#step-1)");
    expect(md).not.toContain("<span id=");
    expect(md.split("\n").map((line) => line.trim())).not.toContain(
      "Run example",
    );
  });

  /**
   * The four generator families that ship a backref, plus the case where only
   * the region is marked. Either signal alone has to be enough: Pandoc marks
   * both ends, hand-written pages sometimes mark only the link, and a bare
   * `↩` inside `<section class="footnotes">` marks only the region.
   */
  test.each([
    [
      "GFM, GitHub and Hugo",
      '<a href="#fnref-1" data-footnote-backref>↩</a>',
      false,
    ],
    ["markdown-it", '<a href="#fnref-1" class="footnote-backref">↩︎</a>', false],
    [
      "Pandoc",
      '<a href="#fnref-1" class="footnote-back" role="doc-backlink">↩︎</a>',
      false,
    ],
    ["the HTML4 convention", '<a href="#fnref-1" rev="footnote">↩</a>', false],
    ["a marked region alone", '<a href="#fnref-1">↩</a>', true],
  ])("repairs a reference for %s", (_name, backref, inSection) => {
    const list = `<ol><li id="fn-1"><p>Note. ${backref}</p></li></ol>`;
    const md = clipped(
      '<p>Text<sup><button id="fnref-1">1</button></sup>.</p>' +
        (inSection ? `<section class="footnotes">${list}</section>` : list),
    );
    expect(md).toContain('Text<span id="fnref-1"></span>[1](#fn-1)');
  });

  /**
   * Being inside a footnotes region says nothing about *which* of a note's
   * links is the way back. A note may link anywhere the article goes, and one
   * pointing at a control turned that control's button into the note's reverse
   * link — beside a real footnote that was marked, and repaired, correctly.
   */
  test("leaves a note's other links alone inside a footnotes region", () => {
    const md = clipped(
      '<p>Text<sup><button id="fnref-1">1</button></sup>.</p>' +
        '<p>The sample runs here.</p><button id="run-example">Run example</button>' +
        '<section class="footnotes"><ol><li id="fn-1"><p>' +
        'To try it yourself, <a href="#run-example">jump to the example control</a>. ' +
        '<a href="#fnref-1" data-footnote-backref>↩</a>' +
        "</p></li></ol></section>",
    );
    // The footnote beside it still works — this must not be fixed by giving up.
    expect(md).toContain('Text<span id="fnref-1"></span>[1](#fn-1)');
    expect(md).not.toContain("[Run example](#fn-1)");
    expect(md).not.toContain('<span id="run-example">');
    expect(md.split("\n").map((line) => line.trim())).not.toContain(
      "Run example",
    );
  });

  test("pairs two footnotes with their own notes", () => {
    const md = clipped(
      '<p>First<sup><button id="fnref-1">1</button></sup> and second<sup><button id="fnref-2">2</button></sup>.</p>' +
        notes(note("fn-1", "fnref-1"), note("fn-2", "fnref-2", "Second note.")),
    );
    expect(md).toContain('First<span id="fnref-1"></span>[1](#fn-1)');
    expect(md).toContain('second<span id="fnref-2"></span>[2](#fn-2)');
  });

  /**
   * The rule this must not widen. Readability deletes every `<button>` for a
   * good reason, and a page's chrome has to keep going out with it.
   */
  test("a button nothing links to is still deleted", () => {
    expect(clipped("<p>A snippet.</p><button>Copy</button>")).not.toContain(
      "Copy",
    );
  });

  test.each([
    [
      "a backref outside a list item",
      '<p>Text<sup><button id="fnref-1">1</button></sup>.</p>' +
        '<div id="fn-1"><p>Note. <a href="#fnref-1">↩</a></p></div>',
    ],
    [
      "a note whose id this would not write",
      '<p>Text<sup><button id="fnref-1">1</button></sup>.</p>' +
        notes('<li id="fn(1)"><p>Note. <a href="#fnref-1">↩</a></p></li>'),
    ],
    [
      "a reference holding a link",
      '<p>Text<sup><button id="fnref-1"><a href="https://example.com/x">1</a></button></sup>.</p>' +
        notes(note("fn-1", "fnref-1")),
    ],
    [
      "a reference with nothing in it",
      '<p>Text<sup><button id="fnref-1"></button></sup>.</p>' +
        notes(note("fn-1", "fnref-1")),
    ],
  ])("leaves %s alone", (_name, markup) => {
    expect(clipped(markup)).not.toContain("](#fn-1)");
  });
});

describe("an article split into several bodies", () => {
  const para = (n: number) =>
    `<p>Paragraph ${n} of the story, with enough words in it that Readability reads it as prose rather than chrome around the page.</p>`;
  const body = (...ns: number[]) =>
    `<div class="post-content post-content-double">${ns.map(para).join("")}</div>`;
  /** The shape Ars Technica serves: each stretch in its own grid row, an ad
   * row between, all in one <article>. */
  const ars = (...bodies: string[]) =>
    `<article class="double-column h-entry">${bodies
      .map(
        (b) =>
          `<div class="my-2.5 mx-auto"><div class="relative">${b}</div></div><div class="ad-wrapper"><p>Advertisement</p></div>`,
      )
      .join("")}</article>`;

  function clip(html: string): string {
    const window = new Window();
    window.document.body.innerHTML = html;
    return clipPage(
      window.document as unknown as Document,
      "https://arstechnica.com/science/2026/09/a-story/",
    ).markdown;
  }

  test("keeps every stretch, in the page's order", () => {
    // Before: Readability scored the bodies apart and kept the longest, the
    // last — the clip opened at paragraph 8 of 14.
    const md = clip(
      ars(body(1, 2, 3), body(4, 5, 6, 7), body(8, 9, 10, 11, 12)),
    );
    for (let n = 1; n <= 12; n++) expect(md).toContain(`Paragraph ${n} of`);
    expect(md.indexOf("Paragraph 1 of")).toBeLessThan(
      md.indexOf("Paragraph 4 of"),
    );
    expect(md.indexOf("Paragraph 7 of")).toBeLessThan(
      md.indexOf("Paragraph 8 of"),
    );
  });

  test("sees through ad slots a reader's browser has filled", () => {
    // What Ars serves between stretches, once its ads have loaded: the
    // processor sees these empty; a desktop clip sees them filled, and took
    // the iframe for content, keeping only the last stretch.
    const filledAd = (n: number) =>
      `<div class="ad-wrapper with-label is-fullwidth"><div class="ad-wrapper-inner"><div class="ad ad--mid-content"><div class="cns-ads-stage cns-ads-slot-type-mid-content-${n}"><div class="cns-ads-container"><iframe src="https://ads.example/${n}"></iframe><img src="https://ads.example/${n}.gif"></div></div></div></div><span>Advertisement</span></div>`;
    const html = `<article class="double-column h-entry">${[
      body(1, 2, 3),
      filledAd(1),
      body(4, 5, 6),
      filledAd(2),
      body(7, 8, 9),
    ]
      .map(
        (b) =>
          `<div class="my-2.5 mx-auto"><div class="relative">${b}</div></div>`,
      )
      .join("")}</article>`;
    const md = clip(html);
    for (let n = 1; n <= 9; n++) expect(md).toContain(`Paragraph ${n} of`);
  });

  test("an embed outside any ad slot still keeps two stretches apart", () => {
    const { doc } = prepare(
      `<article>${body(1, 2)}<div class="video-embed"><iframe src="v"></iframe></div>${body(3, 4)}</article>`,
    );
    expect(doc.querySelectorAll(".post-content")).toHaveLength(2);
  });

  test("never runs an index page's teasers together", () => {
    // Each teaser its own <article>, even nested inside the page's own.
    const { doc } = prepare(
      `<article><article>${body(1, 2)}</article><article>${body(3, 4)}</article></article>`,
    );
    expect(doc.querySelectorAll(".post-content")).toHaveLength(2);
  });

  test("never merges a comment thread, whose class Readability scores down", () => {
    // Two paragraphs each and nothing between, so only the class stops it.
    const comment = (a: number, b: number) =>
      `<div class="comment-content">${para(a)}${para(b)}</div>`;
    const { doc } = prepare(
      `<article>${body(1, 2)}${comment(3, 4)}${comment(5, 6)}</article>`,
    );
    expect(doc.querySelectorAll(".comment-content")).toHaveLength(2);
  });

  test("never merges one-paragraph blocks: footnotes, callouts, quotes", () => {
    // Substack's footnotes: a `footnote-content` block each, one paragraph,
    // and anchors that break if they are run together.
    const note = (n: number) =>
      `<div class="footnote-content">${para(n)}</div>`;
    const { doc } = prepare(
      `<article>${body(1, 2)}${note(3)}${note(4)}${note(5)}</article>`,
    );
    expect(doc.querySelectorAll(".footnote-content")).toHaveLength(3);
  });

  test("never pulls section bodies away from the headings between them", () => {
    // An org-mode export or a wiki: the same body class under each heading.
    const section = (h: string, ...ns: number[]) =>
      `<h2>${h}</h2><div class="outline-text-2">${ns.map(para).join("")}</div>`;
    const { doc } = prepare(
      `<article>${section("One", 1, 2)}${section("Two", 3, 4)}</article>`,
    );
    expect(doc.querySelectorAll(".outline-text-2")).toHaveLength(2);
  });

  test("never closes up over a figure, or prose, between two stretches", () => {
    const figure = prepare(
      `<article>${body(1, 2)}<figure><img src="a.png"></figure>${body(3, 4)}</article>`,
    );
    expect(figure.doc.querySelectorAll(".post-content")).toHaveLength(2);
    const prose = prepare(
      `<article>${body(1, 2)}<div>${"Words between the two stretches. ".repeat(8)}</div>${body(3, 4)}</article>`,
    );
    expect(prose.doc.querySelectorAll(".post-content")).toHaveLength(2);
    const rule = prepare(`<article>${body(1, 2)}<hr>${body(3, 4)}</article>`);
    expect(rule.doc.querySelectorAll(".post-content")).toHaveLength(2);
  });

  test("leaves a single body, and one with no paragraphs of its own, alone", () => {
    const one = prepare(`<article>${body(1, 2)}</article>`);
    expect(one.doc.querySelectorAll(".post-content")).toHaveLength(1);
    const wrappers = prepare(
      '<article><div class="entry"><div>x</div></div><div class="entry"><div>y</div></div></article>',
    );
    expect(wrappers.doc.querySelectorAll(".entry")).toHaveLength(2);
  });
});

describe("a video keeps its place in the article", () => {
  const PAGE = "https://schlarp.example/posts/led-strip/";
  /** Enough prose either side that Readability keeps the article at all. */
  const filler = `<p>${"Body sentence with enough words to score. ".repeat(20)}</p>`;

  /** The whole clip, as the extension runs it, on a page at `PAGE`. */
  function clip(markup: string): string {
    const window = new Window({ url: PAGE });
    window.document.body.innerHTML = `<article><h1>LED</h1>${filler}${markup}${filler}</article>`;
    return clipPage(window.document as unknown as Document, PAGE).markdown;
  }

  test("a video becomes its poster, linking to the file it plays", () => {
    // The audit's EMBED-LOSS case, in the shape the page really has: the
    // video inside a paragraph, which Readability deletes as empty because
    // `<video>` is not among the media it counts. A first version of this
    // test put the video loose in the article and passed while the real page
    // still lost it.
    const markdown = clip(
      '<p><video src="led-before-after.mp4" poster="led-before-after.jpg" controls></video></p>',
    );
    expect(markdown).toContain(
      `[![Video](${PAGE}led-before-after.jpg)](${PAGE}led-before-after.mp4)`,
    );
  });

  test("a video alone in a <div> survives too", () => {
    // Readability turns a <div> with no block children into a <p>, and then
    // deletes that as empty: the same loss one step later.
    expect(
      clip('<div><video src="/v.mp4" poster="/p.jpg"></video></div>'),
    ).toContain(
      "[![Video](https://schlarp.example/p.jpg)](https://schlarp.example/v.mp4)",
    );
  });

  test("a video loose in the article survives", () => {
    expect(clip('<video src="/v.mp4" poster="/p.jpg"></video>')).toContain(
      "[![Video](https://schlarp.example/p.jpg)](https://schlarp.example/v.mp4)",
    );
  });

  test("a video the page hid stays hidden", () => {
    // Keeping the paragraph must not keep what Readability drops for being
    // invisible — on the paragraph or on the video itself.
    for (const markup of [
      '<p hidden><video src="/v.mp4" poster="/p.jpg"></video></p>',
      '<p style="display: none"><video src="/v.mp4" poster="/p.jpg"></video></p>',
      '<p><video hidden src="/v.mp4" poster="/p.jpg"></video></p>',
      '<p><video aria-hidden="true" src="/v.mp4" poster="/p.jpg"></video></p>',
    ]) {
      const markdown = clip(markup);
      expect(markdown).not.toContain("v.mp4");
      expect(markdown).not.toContain("Video");
    }
  });

  test("a link to a video keeps its target when the video becomes a link", () => {
    const markdown = clip(
      '<p>See <a href="#demo">the demo</a>.</p><p><video id="demo" src="/v.mp4"></video> before and after.</p>',
    );
    expect(markdown).toContain(
      '<span id="demo"></span>[Video](https://schlarp.example/v.mp4) before and after.',
    );
  });

  test("its fallback text is never published as prose", () => {
    const markdown = clip(
      '<video poster="/p.jpg" controls><source src="/v.mp4" type="video/mp4">' +
        "Your browser does not support the video tag.</video>",
    );
    expect(markdown).not.toContain("does not support");
    expect(markdown).toContain(
      "[![Video](https://schlarp.example/p.jpg)](https://schlarp.example/v.mp4)",
    );
  });

  test("an MP4 source is linked before one listed ahead of it", () => {
    const markdown = clip(
      '<video poster="/p.jpg"><source src="/v.webm" type="video/webm">' +
        '<source src="/v.mp4" type="video/mp4"></video>',
    );
    expect(markdown).toContain("(https://schlarp.example/v.mp4)");
    expect(markdown).not.toContain("v.webm");
  });

  test("a captioned video folds its caption like a captioned image", () => {
    const markdown = clip(
      '<figure><video src="/v.mp4" poster="/p.jpg" autoplay muted loop></video>' +
        "<figcaption>Before and after the fix.</figcaption></figure>",
    );
    expect(markdown).toContain(
      "[![Video](https://schlarp.example/p.jpg)](https://schlarp.example/v.mp4)  \nBefore and after the fix.",
    );
  });

  test("the page's own label names it", () => {
    const markdown = clip(
      '<video src="/v.mp4" poster="/p.jpg" aria-label="LED strip, before and after"></video>',
    );
    expect(markdown).toContain("[![LED strip, before and after](");
  });

  test("a video with no poster becomes a plain link", () => {
    expect(clip('<video src="/v.mp4" controls></video>')).toContain(
      "[Video](https://schlarp.example/v.mp4)",
    );
  });

  test("a blob: source is not linked, and its poster still shows", () => {
    // What a streaming player hands its <video>: an address that means
    // nothing outside the tab that made it.
    const markdown = clip(
      '<video src="blob:https://schlarp.example/0d1e" poster="/p.jpg"></video>',
    );
    expect(markdown).toContain("![Video](https://schlarp.example/p.jpg)");
    expect(markdown).not.toContain("blob:");
    expect(markdown).not.toContain("[![");
  });

  test("a video with nothing to show is dropped, fallback and all", () => {
    const markdown = clip(
      '<video src="blob:https://schlarp.example/0d1e">Your browser cannot play this.</video>',
    );
    expect(markdown).not.toContain("blob:");
    expect(markdown).not.toContain("cannot play");
    expect(markdown).not.toContain("Video");
  });

  describe("the excerpt", () => {
    const INTRO =
      "I fixed the LED strip under my desk, and here is how it went.";

    /** The excerpt of a page opening on `lead`, with no description of its
     * own unless `head` gives one. */
    function excerptOf(lead: string, head = ""): string {
      const window = new Window({ url: PAGE });
      window.document.write(
        `<html><head><title>LED</title>${head}</head><body><article>${lead}<p>${INTRO}</p>${filler}</article></body></html>`,
      );
      return clipPage(window.document as unknown as Document, PAGE).excerpt;
    }

    test("is the introduction, not the opening video's label", () => {
      // Readability's fallback excerpt is the first paragraph's text, and the
      // label that keeps the video's paragraph alive is that text.
      expect(
        excerptOf('<p><video src="/demo.mp4" poster="/demo.jpg"></video></p>'),
      ).toBe(INTRO);
    });

    test("is the introduction when the opening video is then dropped", () => {
      // Nothing of the video reaches the body, so nothing of it may reach
      // the summary either.
      expect(
        excerptOf(
          '<p><video src="blob:https://schlarp.example/1"></video></p>',
        ),
      ).toBe(INTRO);
    });

    test("is never the page's fallback for browsers without video", () => {
      expect(
        excerptOf(
          '<p><video src="/demo.mp4">Your browser does not support video.</video></p>',
        ),
      ).toBe(INTRO);
    });

    test("an authored description is kept when it matches the video's text", () => {
      // Equality with the paragraph cannot say where an excerpt came from: a
      // first version compared them, and overwrote these.
      const video = '<p><video src="/demo.mp4"></video></p>';
      for (const head of [
        '<meta name="description" content="Video">',
        '<meta property="og:description" content="Video">',
      ]) {
        expect(excerptOf(video, head)).toBe("Video");
      }
      expect(
        excerptOf(
          '<p><video src="/demo.mp4">Watch the demo</video></p>',
          '<meta name="description" content="Watch the demo">',
        ),
      ).toBe("Watch the demo");
    });

    test("an authored description is kept", () => {
      expect(
        excerptOf(
          '<p><video src="/demo.mp4" poster="/demo.jpg"></video></p>',
          '<meta name="description" content="Authored summary.">',
        ),
      ).toBe("Authored summary.");
    });
  });

  test("the text that keeps a video's paragraph never reaches the markdown", () => {
    for (const markup of [
      '<p><video src="/v.mp4" poster="/p.jpg"></video></p>',
      '<p><video src="/v.mp4"></video></p>',
      '<p><video src="blob:https://schlarp.example/1"></video></p>',
      '<p>Watch <video src="/v.mp4">Your browser cannot play this.</video> here.</p>',
    ]) {
      const markdown = clip(markup);
      expect(markdown).not.toContain("\uE000");
      expect(markdown).not.toContain("cannot play");
    }
  });

  test("a document with no base of its own resolves against the page URL", () => {
    // A document built without a URL has `about:blank` as its base, against
    // which nothing relative resolves; the address it was clipped from does.
    const doc = new Window().document as unknown as Document;
    const html = videosAsPostersIn(
      '<video src="clip.mp4" poster="frame.png"></video>',
      doc,
      PAGE,
    );
    expect(htmlToMarkdown(html).markdown).toBe(
      `[![Video](${PAGE}frame.png)](${PAGE}clip.mp4)`,
    );
  });

  test("relative addresses resolve against the page on the raw-body path", () => {
    // Readability resolves URLs; its fallback does not, and this pass must not
    // depend on which of the two produced the HTML.
    const window = new Window({ url: PAGE });
    const doc = window.document as unknown as Document;
    const html = videosAsPostersIn(
      '<video src="clip.mp4" poster="../frame.png"></video>',
      doc,
    );
    expect(htmlToMarkdown(html).markdown).toBe(
      "[![Video](https://schlarp.example/posts/frame.png)](https://schlarp.example/posts/led-strip/clip.mp4)",
    );
  });
});

describe("an embedded video keeps its place in the article", () => {
  const PAGE = "https://schlarp.example/posts/talks/";
  const filler = `<p>${"Body sentence with enough words to score. ".repeat(20)}</p>`;

  function clip(markup: string): string {
    const window = new Window({ url: PAGE });
    window.document.body.innerHTML = `<article><h1>Talks</h1>${filler}${markup}${filler}</article>`;
    return clipPage(window.document as unknown as Document, PAGE).markdown;
  }

  const THUMB = "https://i.ytimg.com/vi/Jg7ooLzzXeg/hqdefault.jpg";
  const WATCH = "https://www.youtube.com/watch?v=Jg7ooLzzXeg";

  test("a YouTube player becomes its still, linking to the watch page", () => {
    // The embed code YouTube hands out, as Noema pasted it.
    const markdown = clip(
      '<p><iframe loading="lazy" width="560" height="315" src="https://www.youtube.com/embed/Jg7ooLzzXeg?si=UWQOrVuW-Mjhp-eS" title="YouTube video player" frameborder="0" allowfullscreen></iframe></p>',
    );
    // The title is the embed code's own boilerplate, so it says nothing, and
    // the `si` tracking parameter is not carried to the link.
    expect(markdown).toContain(`[![Video](${THUMB})](${WATCH})`);
  });

  test("a player alone in a <div> survives too", () => {
    expect(
      clip(
        '<div><iframe src="https://www.youtube.com/embed/Jg7ooLzzXeg"></iframe></div>',
      ),
    ).toContain(`[![Video](${THUMB})](${WATCH})`);
  });

  test("the page's title for the video names it", () => {
    // Stratechery's oEmbed markup.
    const markdown = clip(
      '<p><iframe title="Nvidia&apos;s Risky Business | Stratechery by Ben Thompson" width="500" height="281" src="https://www.youtube.com/embed/bBYZn5vEgxY?feature=oembed&amp;enablejsapi=1" frameborder="0"></iframe></p>',
    );
    expect(markdown).toContain(
      "[![Nvidia's Risky Business | Stratechery by Ben Thompson](https://i.ytimg.com/vi/bBYZn5vEgxY/hqdefault.jpg)](https://www.youtube.com/watch?v=bBYZn5vEgxY)",
    );
  });

  test("an empty or boilerplate aria-label does not hide the title", () => {
    for (const ariaLabel of ["", "YouTube video player"]) {
      expect(
        clip(
          `<p><iframe aria-label="${ariaLabel}" title="Conference keynote" src="https://www.youtube.com/embed/Jg7ooLzzXeg"></iframe></p>`,
        ),
      ).toContain(`[![Conference keynote](${THUMB})](${WATCH})`);
    }
  });

  test("the moment it starts at is kept", () => {
    // Substack's privacy-enhanced embed, starting at 9:03.
    const markdown = clip(
      '<div class="youtube-inner"><iframe src="https://www.youtube-nocookie.com/embed/KT4n-z_4QJU?start=543s&amp;rel=0&amp;autoplay=0" frameborder="0" loading="lazy" allowfullscreen="true"></iframe></div>',
    );
    expect(markdown).toContain(
      "(https://www.youtube.com/watch?v=KT4n-z_4QJU&t=543s)",
    );
    expect(
      clip(
        '<p><iframe src="https://www.youtube.com/embed/H7_d_sgui6o?version=3&amp;start=4432"></iframe></p>',
      ),
    ).toContain("(https://www.youtube.com/watch?v=H7_d_sgui6o&t=4432s)");
  });

  test("a lazy player is read from where its loader parked the address", () => {
    // IEEE Spectrum's, which never had a `src` in the page as served.
    const markdown = clip(
      '<div class="rm-embed"><iframe allowfullscreen="" frameborder="0" height="auto" type="lazy-iframe" scrolling="no" data-runner-src="https://www.youtube.com/embed/HPWDMHH4rY4?rel=0" width="100%"></iframe></div>',
    );
    expect(markdown).toContain(
      "[![Video](https://i.ytimg.com/vi/HPWDMHH4rY4/hqdefault.jpg)](https://www.youtube.com/watch?v=HPWDMHH4rY4)",
    );
    // And a `src` still holding the loader's placeholder falls through to it.
    expect(
      clip(
        '<p><iframe src="about:blank" data-src="https://www.youtube.com/embed/HPWDMHH4rY4"></iframe></p>',
      ),
    ).toContain("(https://www.youtube.com/watch?v=HPWDMHH4rY4)");
  });

  test("a captioned player folds its caption like a captioned image", () => {
    const markdown = clip(
      '<figure><iframe src="https://www.youtube.com/embed/Jg7ooLzzXeg"></iframe>' +
        "<figcaption>Hinton on machine consciousness.</figcaption></figure>",
    );
    expect(markdown).toContain(
      `[![Video](${THUMB})](${WATCH})  \nHinton on machine consciousness.`,
    );
  });

  test("a player the page hid stays hidden", () => {
    for (const markup of [
      '<p hidden><iframe src="https://www.youtube.com/embed/Jg7ooLzzXeg"></iframe></p>',
      '<p style="display: none"><iframe src="https://www.youtube.com/embed/Jg7ooLzzXeg"></iframe></p>',
      '<p><iframe hidden src="https://www.youtube.com/embed/Jg7ooLzzXeg"></iframe></p>',
      '<p><iframe aria-hidden="true" src="https://www.youtube.com/embed/Jg7ooLzzXeg"></iframe></p>',
    ]) {
      expect(clip(markup)).not.toContain("Jg7ooLzzXeg");
    }
  });

  test("a link to a player keeps its target", () => {
    const markdown = clip(
      '<p>See <a href="#talk">the talk</a>.</p><p><iframe id="talk" src="https://player.vimeo.com/video/76979871"></iframe> The whole talk.</p>',
    );
    expect(markdown).toContain(
      '<span id="talk"></span>[Video](https://player.vimeo.com/video/76979871) The whole talk.',
    );
  });

  test("a Vimeo player is linked as it is, hash, start time and all", () => {
    // Not vimeo.com/<id>: a video hidden from Vimeo plays in an embed while
    // that page refuses its readers, and the embed cannot say which it is.
    expect(
      clip(
        '<p><iframe src="https://player.vimeo.com/video/76979871?h=8272103f6e&amp;title=0#t=1m30s" title="The New Vimeo Player"></iframe></p>',
      ),
    ).toContain(
      "[The New Vimeo Player](https://player.vimeo.com/video/76979871?h=8272103f6e&title=0#t=1m30s)",
    );
  });

  test("any other player Readability keeps is linked as it is", () => {
    // A playlist has no single video to name a still after.
    expect(
      clip(
        '<p><iframe src="https://www.youtube.com/embed/videoseries?list=PL123"></iframe></p>',
      ),
    ).toContain(
      "[Video](https://www.youtube.com/embed/videoseries?list=PL123)",
    );
  });

  test("The Atlantic's own player becomes a link to its page for the video", () => {
    // The live markup of a 2019 Ideas article, lazy-loaded and unscrolled:
    // the publisher's player page, whose YouTube id the clip never sees.
    const markdown = clip(
      '<div class="ArticleLegacyHtml_root__WFd2I ArticleLegacyHtml_paragraph__cY6a3"><figure class="c-embedded-video"><div class="embed-wrapper" style="display: block; position:relative; width:100%; height:0; overflow:hidden; padding-bottom:56.25%;"><iframe allowfullscreen="allowfullscreen" class="lazyload" data-include="module:theatlantic/js/utils/iframe-resizer" data-src="https://www.theatlantic.com/video/iframe/595672/" frameborder="0" height="360" style="position:absolute; width:100%; height:100%; top:0; left:0; border:0;" title="embedded interactive content" width="640"></iframe></div></figure></div>',
    );
    expect(markdown).toContain(
      "[Video](https://www.theatlantic.com/video/index/595672/)",
    );
  });

  test("any other frame of The Atlantic's is still dropped", () => {
    const markdown = clip(
      '<p><iframe src="https://www.theatlantic.com/newsletters/sign-up/iframe/" title="Newsletter"></iframe></p>',
    );
    expect(markdown).not.toContain("theatlantic");
    expect(markdown).not.toContain("Newsletter");
  });

  test("a frame that is not a video player still produces nothing", () => {
    for (const markup of [
      // The "listen to this article" player Noema and Spectrum carry.
      '<p><iframe src="https://embed-player.newsoveraudio.com/v4?key=x" title="Listen"></iframe></p>',
      '<p><iframe src="https://ads.example/slot?u=//www.youtube.com/embed/Jg7ooLzzXeg"></iframe></p>',
      // A host that only begins like a player's is not that player.
      '<p><iframe src="https://www.youtube.com.example.org/embed/Jg7ooLzzXeg"></iframe></p>',
      '<p><iframe src="https://www.theatlantic.com.example.org/video/iframe/595672/"></iframe></p>',
    ]) {
      const markdown = clip(markup);
      expect(markdown).not.toContain("newsoveraudio");
      expect(markdown).not.toContain("youtube");
      expect(markdown).not.toContain("example.org");
      expect(markdown).not.toContain("Listen");
    }
  });
});

describe("a pull quote is kept, marked as one", () => {
  const PAGE = "https://schlarp.example/magazine/lola/";
  const before = `<p>${"Before the quote, a sentence with enough words to score. ".repeat(12)}</p>`;
  const after = `<p>${"After the quote, a sentence with enough words to score. ".repeat(12)}</p>`;
  const LINE =
    "I had a family, a career, a house in the suburbs—the American dream. And then I had a slave.";
  const MARKED = `> ${PULL_QUOTE_MARK}\n> ${LINE}`;

  /** The whole clip, as the extension runs it, of a page whose body is
   * `body`. */
  function clipBody(body: string): string {
    const window = new Window({ url: PAGE });
    window.document.body.innerHTML = body;
    const payload = clipPage(window.document as unknown as Document, PAGE);
    // Not the raw-body fallback, which keeps every aside and would pass
    // without Readability ever seeing one.
    expect(payload.readabilityFailed).toBe(false);
    return payload.markdown;
  }

  /** The same, with `markup` between two paragraphs of an article. */
  function clip(markup: string): string {
    return clipBody(
      `<article><h1>Lola</h1>${before}${markup}${after}</article>`,
    );
  }

  test("The Atlantic's aside stays where it was, as one marked block", () => {
    const markdown = clip(
      `<aside class="ArticlePullquote_root__z11cW" data-flatplan-pullquote="true">${LINE}</aside>`,
    );
    const blocks = splitBlocks(markdown);
    const at = blocks.findIndex((block) => isPullQuoteBlock(block.text));
    expect(blocks[at]?.text).toBe(MARKED);
    expect(blocks[at - 1]?.text).toStartWith("Before the quote");
    expect(blocks[at + 1]?.text).toStartWith("After the quote");
  });

  test("a pull quote beside the article's container is kept", () => {
    // Readability takes a paragraph from beside the container it picks, and
    // main kept these. A first version made each a `<blockquote>` holding its
    // text directly, which Readability neither scores nor takes, and lost them.
    const container = `<div class="post-content">${before}${after}</div>`;
    for (const quote of [
      `<p class="pullquote">${LINE}</p>`,
      `<div class="pullquote"><p>${LINE}</p></div>`,
      `<aside data-flatplan-pullquote="true">${LINE}</aside>`,
    ]) {
      expect(clipBody(`${container}${quote}`)).toContain(MARKED);
    }
  });

  test("a link to a pull quote keeps its target", () => {
    // The anchor is placed in a paragraph (`TEXT_HOST`), so the quote's text
    // must still be in one.
    for (const quote of [
      `<p id="pull" class="pullquote">${LINE}</p>`,
      `<aside id="pull" data-flatplan-pullquote="true">${LINE}</aside>`,
    ]) {
      const markdown = clip(
        `<p>As <a href="#pull">the quote</a> says.</p>${quote}`,
      );
      expect(markdown).toContain("[the quote](#pull)");
      expect(markdown).toContain(
        `> ${PULL_QUOTE_MARK}\n> <span id="pull"></span>${LINE}`,
      );
    }
  });

  test("Readability still judges a quote's wrapper", () => {
    // A wrapper it discards on main, it still discards: one marked `sidebar`
    // or `complementary`, and Lenny's Newsletter's "Listen on…", cleaned away
    // as "a little linky". Unwrapping the paragraph first had published them.
    for (const quote of [
      `<div class="pullquote sidebar"><p class="quote-text">${LINE}</p></div>`,
      `<div class="pullquote" role="complementary"><p role="note">${LINE}</p></div>`,
      `<aside class="pullquote sidebar"><p>${LINE}</p></aside>`,
      '<div class="pullquote"><p><strong><span>Listen on </span><a href="https://youtu.be/zMvBMfj4cSQ">YouTube</a><span>, </span><a href="https://open.spotify.com/episode/1">Spotify</a></strong></p></div>',
    ]) {
      const markdown = clip(quote);
      expect(markdown).not.toContain(LINE);
      expect(markdown).not.toContain("Listen on");
    }
    // A wrapper it keeps, as a paragraph, carries the mark to it.
    expect(
      clip(`<div class="pullquote" id="outer"><p id="inner">${LINE}</p></div>`),
    ).toContain(MARKED);
  });

  test("a paragraph classed as one is marked, once however it is wrapped", () => {
    // Literary Hub's shape, which came through as a duplicate paragraph.
    expect(clip(`<p class="pullquote">${LINE}</p>`)).toContain(MARKED);
    const nested = clip(
      `<div class="pull-quote"><p class="pullquote">${LINE}</p></div>`,
    );
    expect(nested).toContain(MARKED);
    expect(nested.split(PULL_QUOTE_MARK)).toHaveLength(2);
  });

  test("a comment beside the wrapped paragraph does not lose the mark", () => {
    // Readability counts a lone paragraph past comments and replaces the
    // wrapper with it, so the mark has to be on the paragraph by then.
    for (const quote of [
      `<div class="pullquote"><!-- note --><p>${LINE}</p></div>`,
      `<div class="pullquote"><p>${LINE}</p><!----></div>`,
    ]) {
      expect(clip(quote)).toContain(MARKED);
    }
  });

  test("a pull-quote container holding a picture stays the content it was", () => {
    // Brad Montague's Substack: dialogue, a picture and more prose in one
    // `div.pullquote`, none of it repeated from the body.
    const markdown = clip(
      '<div class="pullquote"><p><strong>Dave:</strong> What do you know now?</p><figure><img src="https://schlarp.example/sandwich.png" alt="A sandwich"></figure><p>Warren: enjoy every sandwich.</p></div>',
    );
    expect(markdown).toContain("**Dave:** What do you know now?");
    expect(markdown).toContain(
      "![A sandwich](https://schlarp.example/sandwich.png)",
    );
    expect(markdown).not.toContain(PULL_QUOTE_MARK);
  });

  test("a hidden pull quote stays hidden", () => {
    for (const hidden of ['style="display:none"', "hidden"]) {
      expect(
        clip(`<aside data-flatplan-pullquote="true" ${hidden}>${LINE}</aside>`),
      ).not.toContain(LINE);
    }
  });

  test("any other aside is still dropped, and a quotation is not marked", () => {
    // Discourse's reply quote and a related-links box are asides too.
    const markdown = clip(
      `<aside class="quote no-group" data-username="kim"><p>Kim wrote this in an earlier reply.</p></aside><aside class="related"><p>Related: another story</p></aside><blockquote><p>${LINE}</p></blockquote>`,
    );
    expect(markdown).not.toContain("Kim wrote");
    expect(markdown).not.toContain("Related:");
    expect(markdown).toContain(`> ${LINE}`);
    expect(markdown).not.toContain(PULL_QUOTE_MARK);
  });

  test("a marker the page wrote itself marks nothing", () => {
    const markdown = clip(`<p ${PULL_QUOTE_ATTR}>${LINE}</p>`);
    expect(markdown).toContain(LINE);
    expect(markdown).not.toContain(PULL_QUOTE_MARK);
  });
});

describe("a figure the page draws with script is described, not lost", () => {
  const PAGE = "https://precision.example/how-machines/";
  /** Where the placeholder links: the page as the article records it. */
  const U = "https://precision.example/how-machines";
  const filler = `<p>${"Body sentence with enough words to score. ".repeat(20)}</p>`;
  const LABEL =
    "A lathe cutting a thread: the work turns as the tool advances.";

  /** The whole clip, as the extension runs it, on a page at `url`. */
  function clip(markup: string, url = PAGE): string {
    const window = new Window({ url });
    window.document.body.innerHTML = `<article><h1>Precision</h1>${filler}${markup}${filler}</article>`;
    return clipPage(window.document as unknown as Document, url).markdown;
  }

  /** Before its script runs: the shell the page ships. */
  const shell = (attrs: string, caption = "") =>
    `<figure class="interactive" ${attrs}><div class="figure-canvas"></div>${caption}</figure>`;

  /** After: what the clipped page held — measured on the article that prompted
   * this — a canvas, the labels and narration laid over it, and the buttons
   * that step it. */
  const mounted = (attrs: string, caption = "") =>
    `<figure class="interactive" ${attrs}>` +
    '<div class="figure-canvas has-narration-band"><canvas width="1296" height="746"></canvas>' +
    '<div class="scene-overlay"><div class="scene-label">wooden pattern</div><div class="scene-label">the core</div></div>' +
    '<div class="figure-narration"><div>Damp sand is rammed around the pattern.</div><div class="narration-readout">&nbsp;</div></div></div>' +
    '<div class="figure-controls"><div class="control-buttons"><button type="button">❚❚ Pause</button></div>' +
    '<div class="control-buttons"><button type="button">1. Ramming</button><button type="button">2. Opening</button></div>' +
    '<input type="range" min="0" max="10"><svg viewBox="0 0 10 10"><line x1="0" y1="0" x2="5" y2="5"></line></svg></div>' +
    `${caption}</figure>`;

  const OVERLAY = [
    "wooden pattern",
    "the core",
    "Damp sand",
    "Pause",
    "Ramming",
  ];

  test("an unmounted figure becomes a link to it, with the page's description", () => {
    // Today Readability turns the empty <div> into a <p> and deletes it, and
    // the figure leaves no trace at all.
    expect(clip(shell(`aria-label="${LABEL}"`))).toContain(
      `[Interactive figure](${U}): ${LABEL}`,
    );
  });

  test("a mounted figure says the same, and its overlays are not prose", () => {
    const markdown = clip(mounted(`aria-label="${LABEL}"`));
    expect(markdown).toContain(`[Interactive figure](${U}): ${LABEL}`);
    for (const soup of OVERLAY) expect(markdown).not.toContain(soup);
  });

  test("its caption joins it, one block, instead of reading as prose", () => {
    const markdown = clip(
      mounted(
        `aria-label="${LABEL}"`,
        "<figcaption>The figure runs three times slower than life.</figcaption>",
      ),
    );
    const expected = `[Interactive figure](${U}): ${LABEL}  \nThe figure runs three times slower than life.`;
    expect(markdown).toContain(expected);
    expect(splitBlocks(markdown).some((block) => block.text === expected)).toBe(
      true,
    );
  });

  test("a caption's link survives the fold", () => {
    expect(
      clip(
        shell(
          `aria-label="${LABEL}"`,
          '<figcaption>A planer, from <a href="https://models.example/planer">a model</a>.</figcaption>',
        ),
      ),
    ).toContain(
      `${LABEL}  \nA planer, from [a model](https://models.example/planer).`,
    );
  });

  test("a caption that repeats the label is said once", () => {
    const markdown = clip(
      shell(`aria-label="${LABEL}"`, `<figcaption>${LABEL}</figcaption>`),
    );
    expect(markdown).toContain(`[Interactive figure](${U}): ${LABEL}`);
    expect(markdown.split(LABEL)).toHaveLength(2);
  });

  test("a caption repeating the label as a link keeps the link", () => {
    // Said once, the caption's text survives in the label and its link does
    // not.
    expect(
      clip(
        shell(
          'aria-label="Lathe"',
          '<figcaption><a href="https://models.example/lathe">Lathe</a></figcaption>',
        ),
      ),
    ).toContain(
      `[Interactive figure](${U}): Lathe  \n[Lathe](https://models.example/lathe)`,
    );
  });

  test("with no label, the caption describes it, and an id is the link's target", () => {
    // Red Blob Games' shape: a bare canvas, an id, a caption, no aria-label.
    expect(
      clip(
        '<figure id="diagram-early-exit"><canvas width="600" height="300"></canvas>' +
          "<figcaption>Without early exit</figcaption></figure>",
      ),
    ).toContain(
      `[Interactive figure](${U}#diagram-early-exit): Without early exit`,
    );
  });

  test("a canvas with nothing said about it is still marked", () => {
    // The prose around it refers to it, and the canvas proves something was
    // drawn there.
    expect(
      clip(
        '<figure id="frontier"><canvas width="600" height="300"></canvas></figure>',
      ),
    ).toContain(`[Interactive figure](${U}#frontier)\n`);
  });

  test("an empty shell with nothing to say or show is dropped, as today", () => {
    expect(clip(shell(""))).not.toContain("Interactive figure");
  });

  test("the link carries no tracking parameters", () => {
    const markdown = clip(
      shell(`aria-label="${LABEL}"`),
      `${PAGE}?utm_source=hn&ref=feed`,
    );
    expect(markdown).toContain(`[Interactive figure](${U}): ${LABEL}`);
  });

  test("a canvas's fallback text is never published", () => {
    const markdown = clip(
      `<figure aria-label="${LABEL}"><canvas>Your browser does not support canvas.</canvas></figure>`,
    );
    expect(markdown).toContain(`[Interactive figure](${U}): ${LABEL}`);
    expect(markdown).not.toContain("does not support");
  });

  test("a caption a paragraph cannot hold is kept as its own block", () => {
    const markdown = clip(
      shell(
        `aria-label="${LABEL}"`,
        "<figcaption><p>First part.</p><p>Second part.</p></figcaption>",
      ),
    );
    expect(markdown).toContain(
      `[Interactive figure](${U}): ${LABEL}\n\nFirst part.\n\nSecond part.`,
    );
  });

  describe("what is not a figure the page draws", () => {
    test.each([
      [
        "an image figure",
        '<figure><img src="/lathe.jpg" alt="A lathe"><figcaption>A lathe.</figcaption></figure>',
      ],
      [
        "a chart drawn as svg, with no canvas",
        '<figure aria-label="Chart"><svg viewBox="0 0 10 10"><rect width="5" height="5"></rect></svg><figcaption>Sales.</figcaption></figure>',
      ],
      [
        "a pull quote",
        "<figure><blockquote>Precision is a habit.</blockquote><figcaption>Whitworth</figcaption></figure>",
      ],
      [
        "a lone caption",
        "<figure><figcaption>Whitworth, 1856</figcaption></figure>",
      ],
      [
        "a code listing",
        "<figure><pre><code>let x = 1;</code></pre><figcaption>Listing 1</figcaption></figure>",
      ],
      [
        "an image left for browsers without script",
        '<figure aria-label="Lathe"><div></div><noscript><img src="/lathe.jpg"></noscript><figcaption>A lathe.</figcaption></figure>',
      ],
      [
        "a figure saying something in markup",
        '<figure aria-label="Lathe"><div>Spindle speed: 300 rpm</div><figcaption>Settings.</figcaption></figure>',
      ],
      [
        "an image the page has yet to load, named on a container",
        '<figure aria-label="Lathe"><div data-src="/lathe.jpg"></div><figcaption>A lathe.</figcaption></figure>',
      ],
      [
        "a picture painted as a background",
        '<figure aria-label="Lathe"><div style="background-image: url(/lathe.jpg)"></div><figcaption>A lathe.</figcaption></figure>',
      ],
      [
        "a third-party embed its own script fills",
        // Buzzsprout's podcast player, as a vault article ships it.
        '<figure><div id="buzzsprout-player-1"></div><script src="https://www.buzzsprout.com/1/1-episode.js?container_id=buzzsprout-player-1" type="text/javascript"></script>' +
          "<figcaption><em>Click lower right to download.</em></figcaption></figure>",
      ],
      [
        "a figure inside a link",
        `<a href="/lathe"><figure aria-label="Lathe"><canvas></canvas></figure></a>`,
      ],
      [
        "a figure with two captions",
        '<figure aria-label="Lathe"><canvas></canvas><figcaption>One.</figcaption><figcaption>Two.</figcaption></figure>',
      ],
    ])("%s", (_name, markup) => {
      expect(clip(markup)).not.toContain("Interactive figure");
    });

    test("a figure naming its own lazy image keeps the image Readability recovers", () => {
      // `_fixLazyImages` appends an <img> to a figure with none, from any
      // attribute that looks like an image address. Describing it instead
      // would replace a picture the clip could have had.
      const markdown = clip(
        '<figure data-src="https://precision.example/lathe.jpg"><div></div><figcaption>A lathe.</figcaption></figure>',
      );
      expect(markdown).not.toContain("Interactive figure");
      expect(markdown).toContain("https://precision.example/lathe.jpg");
    });

    test("a figure the page hid stays hidden", () => {
      for (const markup of [
        shell(`hidden aria-label="${LABEL}"`),
        shell(`style="display: none" aria-label="${LABEL}"`),
        shell(`aria-hidden="true" aria-label="${LABEL}"`),
        `<div hidden>${mounted(`aria-label="${LABEL}"`)}</div>`,
        `<figure aria-label="${LABEL}"><div hidden><canvas></canvas></div></figure>`,
      ]) {
        expect(clip(markup)).not.toContain("Interactive figure");
      }
    });
  });

  test("a link to the figure keeps its target", () => {
    const markdown = clip(
      `<p>See <a href="#fig-lathe">the lathe</a>.</p>${mounted(`id="fig-lathe" aria-label="${LABEL}"`)}`,
    );
    expect(markdown).toContain(
      `<span id="fig-lathe"></span>[Interactive figure](${U}#fig-lathe): ${LABEL}`,
    );
  });

  test("a marker the page wrote itself means nothing", () => {
    // An image figure carrying the attribute stays an image figure, and folds.
    const markdown = clip(
      '<figure data-tiro-figure=""><img src="/lathe.jpg" alt="A lathe"><figcaption>A lathe.</figcaption></figure>',
    );
    expect(markdown).toContain(
      "![A lathe](https://precision.example/lathe.jpg)  \nA lathe.",
    );
    expect(markdown).not.toContain("Interactive figure");
  });

  test("the text that keeps a figure through Readability never reaches the markdown", () => {
    for (const markup of [
      shell(`aria-label="${LABEL}"`),
      mounted(""),
      `<div>${shell(`aria-label="${LABEL}"`, "<figcaption>Caption.</figcaption>")}</div>`,
    ]) {
      expect(clip(markup)).not.toContain("");
    }
  });

  test("the excerpt is the introduction, not the opening figure's label", () => {
    // A <div> round the figure becomes the article's first <p>, and with no
    // description of its own Readability takes that paragraph's text.
    const INTRO = "How do you make an accurate machine without one to copy?";
    const window = new Window({ url: PAGE });
    window.document.write(
      `<html><head><title>Precision</title></head><body><article><div>${shell(`aria-label="${LABEL}"`)}</div><p>${INTRO}</p>${filler}</article></body></html>`,
    );
    expect(clipPage(window.document as unknown as Document, PAGE).excerpt).toBe(
      INTRO,
    );
  });

  test("a figure Readability renamed to a <div> is still found", () => {
    const doc = new Window({ url: PAGE }).document as unknown as Document;
    const { html } = scriptFiguresIn(
      `<div data-tiro-figure="" aria-label="${LABEL}"><span>${LABEL}</span><figcaption>Slower than life.</figcaption></div>`,
      doc,
      PAGE,
    );
    expect(htmlToMarkdown(html).markdown).toBe(
      `[Interactive figure](${U}): ${LABEL}  \nSlower than life.`,
    );
  });

  test("the raw-body fallback describes it too", () => {
    // What reaches the conversion when Readability returns nothing: the
    // prepared body, figures already emptied and marked.
    const { html, doc } = prepare(
      shell(
        `aria-label="${LABEL}"`,
        "<figcaption>Slower than life.</figcaption>",
      ),
    );
    expect(htmlToMarkdown(scriptFiguresIn(html, doc, PAGE).html).markdown).toBe(
      `[Interactive figure](${U}): ${LABEL}  \nSlower than life.`,
    );
  });

  test("in a table cell, the caption joins with a space and the row holds", () => {
    const doc = new Window({ url: PAGE }).document as unknown as Document;
    const { html } = scriptFiguresIn(
      `<table><tr><th>Figure</th><th>Note</th></tr><tr><td><figure data-tiro-figure="" aria-label="Lathe"><figcaption>Slow.</figcaption></figure></td><td>x</td></tr></table>`,
      doc,
      PAGE,
    );
    expect(htmlToMarkdown(html).markdown).toContain(
      `| [Interactive figure](${U}): Lathe Slow. | x`,
    );
  });

  describe("captured (ADR 0039)", () => {
    const ID = "3f9a0c1b2d4e";

    /** The whole payload, as the extension's re-clip runs it. */
    function capture(markup: string, snapshots: [number, string][]) {
      const window = new Window({ url: PAGE });
      window.document.body.innerHTML = `<article><h1>Precision</h1>${filler}${markup}${filler}</article>`;
      return clipPage(window.document as unknown as Document, PAGE, {
        snapshots: new Map(snapshots),
      });
    }

    test("a captured figure is shown by its snapshot, its caption beneath", () => {
      const clip = capture(
        mounted(
          `aria-label="${LABEL}"`,
          "<figcaption>Slower than life.</figcaption>",
        ),
        [[0, ID]],
      );
      expect(clip.markdown).toContain(
        `[![${LABEL}](./assets/${ID}.webp)](${U})  \nSlower than life.`,
      );
      expect(clip.snapshots).toEqual([ID]);
      expect(clip.scriptFigures).toEqual([0]);
    });

    test("with no caption, the page's description is the words beneath it", () => {
      // Left in the alt text alone, the author's description reaches no reader.
      expect(
        capture(mounted(`aria-label="${LABEL}"`), [[0, ID]]).markdown,
      ).toContain(`[![${LABEL}](./assets/${ID}.webp)](${U})  \n${LABEL}`);
    });

    test("with nothing said about it, the snapshot stands alone and links to it", () => {
      const markdown = capture(
        '<figure id="frontier"><canvas></canvas></figure>',
        [[0, ID]],
      ).markdown;
      expect(markdown).toContain(
        `[![Interactive figure](./assets/${ID}.webp)](${U}#frontier)\n`,
      );
    });

    test("a figure is counted among all the page's figures, as the extension counts them", () => {
      // The image figure ahead of it is figure 0; the drawn one is figure 1.
      const markup = `<figure><img src="/a.jpg" alt="A"><figcaption>A.</figcaption></figure>${shell(`aria-label="${LABEL}"`)}`;
      expect(capture(markup, []).scriptFigures).toEqual([1]);
      const clip = capture(markup, [[1, ID]]);
      expect(clip.markdown).toContain(`[![${LABEL}](./assets/${ID}.webp)]`);
    });

    test("only figures that reached the article can be offered", () => {
      const clip = capture(
        `${shell(`hidden aria-label="Hidden"`)}${shell(`aria-label="${LABEL}"`)}`,
        [],
      );
      expect(clip.scriptFigures).toEqual([1]);
    });

    test("a figure whose markup changed since it was offered is still shown", () => {
      // Its script may have added anything by the time the capture re-clips;
      // the reader asked for the picture of the figure that was offered.
      expect(
        capture(
          `<figure aria-label="${LABEL}"><div><img src="/poster.jpg"></div></figure>`,
          [[0, ID]],
        ).markdown,
      ).toContain(`[![${LABEL}](./assets/${ID}.webp)](${U})`);
    });

    test("a snapshot id the page wrote itself shows nothing", () => {
      const clip = capture(
        shell(`aria-label="${LABEL}" data-tiro-snapshot="${ID}"`),
        [],
      );
      expect(clip.markdown).toContain(`[Interactive figure](${U}): ${LABEL}`);
      expect(clip.markdown).not.toContain("./assets/");
      expect(clip.snapshots).toEqual([]);
    });

    test("an id that is not a snapshot's is never a path", () => {
      for (const id of ["../../x", `${ID}.webp`, "ABCDEF012345"]) {
        const clip = capture(shell(`aria-label="${LABEL}"`), [[0, id]]);
        expect(clip.markdown).toContain(`[Interactive figure](${U}): ${LABEL}`);
        expect(clip.markdown).not.toContain("./assets/");
      }
    });

    test("two figures showing one picture list it once", () => {
      // Identical bytes share an id, and the commit carries each file once.
      const clip = capture(
        `${shell(`aria-label="One"`)}${shell(`aria-label="Two"`)}`,
        [
          [0, ID],
          [1, ID],
        ],
      );
      expect(clip.snapshots).toEqual([ID]);
      expect(clip.markdown.split(`./assets/${ID}.webp`)).toHaveLength(3);
    });

    test("a figure inside a link is not captured", () => {
      expect(
        capture(
          `<a href="/x"><figure aria-label="L"><canvas></canvas></figure></a>`,
          [[0, ID]],
        ).snapshots,
      ).toEqual([]);
    });

    test("a link to a captured figure keeps its target, after the picture", () => {
      // ADR 0024: never an anchor in front of a leading picture.
      const markdown = capture(
        `<p>See <a href="#fig">the lathe</a>.</p>${mounted(`id="fig" aria-label="${LABEL}"`, "<figcaption>Slow.</figcaption>")}`,
        [[0, ID]],
      ).markdown;
      expect(markdown).toContain(
        `[![${LABEL}](./assets/${ID}.webp)](${U}#fig)  \n<span id="fig"></span>Slow.`,
      );
    });
  });
});

describe("a chart drawn as svg is described, not lost (ADR 0044)", () => {
  const PAGE = "https://charts.example/report/";
  /** Where the description links: the page as the article records it. */
  const U = "https://charts.example/report";
  const filler = `<p>${"Body sentence with enough words to score. ".repeat(20)}</p>`;

  /** The whole clip, as the extension runs it. */
  function clip(markup: string): string {
    const window = new Window({ url: PAGE });
    window.document.body.innerHTML = `<article><h1>Report</h1>${filler}${markup}${filler}</article>`;
    return clipPage(window.document as unknown as Document, PAGE).markdown;
  }

  /** The whole payload, as the extension's re-clip runs it. */
  function capture(markup: string, snapshots: [number, string][]) {
    const window = new Window({ url: PAGE });
    window.document.body.innerHTML = `<article><h1>Report</h1>${filler}${markup}${filler}</article>`;
    return clipPage(window.document as unknown as Document, PAGE, {
      snapshots: new Map(snapshots),
    });
  }

  /** The block of `markdown` holding `text`, which must be a whole block. */
  function isOneBlock(markdown: string, text: string): boolean {
    return splitBlocks(markdown).some((block) => block.text === text);
  }

  /** A plot painting `labels` axis ticks — a chart's worth from four. */
  const plot = (attrs: string, labels = 6, inner = "") =>
    `<svg viewBox="0 0 100 60" ${attrs}>${inner}${Array.from(
      { length: labels },
      (_, i) => `<text x="${i * 10}" y="55">Tick${i}</text>`,
    ).join("")}<path d="M0 50L90 5"></path></svg>`;

  /** Anthropic's launch-post shape, invented: a title and subtitle stacked in
   * a nested caption, a legend of buttons, the plot, a tooltip, and a
   * footnote saying what the benchmark measures. */
  const FOOTNOTE =
    "Widget Bench 2.0 measures how well a model assembles widgets from parts.";
  const benchmark = (attrs = "") =>
    `<figure class="chart__frame" ${attrs}><div class="chart__panel">` +
    '<figcaption class="chart__caption"><span class="chart__title">Widget Bench 2.0</span><span class="chart__subtitle">Accuracy vs Cost</span></figcaption>' +
    '<ul class="chart__legend" aria-label="Series">' +
    '<li><button type="button" aria-pressed="true"><svg viewBox="0 0 8 8"><circle r="4"></circle></svg><span><strong>Model A</strong></span></button></li>' +
    '<li><button type="button" aria-pressed="true"><svg viewBox="0 0 8 8"><circle r="4"></circle></svg><span><strong>Model B</strong></span></button></li></ul>' +
    `<div class="chart__plot">${plot('role="img" aria-label="Widget Bench 2.0"')}</div>` +
    '<div class="chart__tooltip" role="status"><div>Q1</div><div><span>Model A</span><span>41%</span></div></div>' +
    `</div><div class="chart__footnote"><p>${FOOTNOTE}</p></div></figure>`;
  const BENCHMARK = `[Interactive figure](${U}): Widget Bench 2.0  \nAccuracy vs Cost  \n${FOOTNOTE}`;

  test("a chart in a figure becomes a link to it, with its words, as one block", () => {
    // Today the plot is deleted, the title and subtitle run together as one
    // word, and the legend's and tooltip's words are left as prose.
    const markdown = clip(benchmark());
    expect(markdown).toContain(BENCHMARK);
    expect(isOneBlock(markdown, BENCHMARK)).toBe(true);
    for (const chrome of ["Tick0", "Model A", "Model B", "41%", "Q1"]) {
      expect(markdown).not.toContain(chrome);
    }
  });

  test("a caption that repeats the chart's name is said once", () => {
    // The title line equals the plot's label, so only the subtitle is left.
    expect(clip(benchmark()).split("Widget Bench 2.0  \n")).toHaveLength(2);
  });

  test("two charts in one figure are one link, their labels joined", () => {
    const panel = (title: string, note: string, label: string) =>
      `<div class="panel"><div class="panel-title">${title}<span>${note}</span></div>${plot(`role="img" aria-label="${label}"`)}</div>`;
    const markdown = clip(
      '<figure class="calibration"><div class="panels">' +
        panel(
          "Long input",
          "1,200 items · error 0.03",
          "Long input: latency rises with length.",
        ) +
        panel(
          "Many queries",
          "8 families · 20–30 items each",
          "Many queries: latency rises with count.",
        ) +
        '</div><figcaption><strong>Figure 2.</strong> Latency against load. <a href="/data.json">Data ↗</a></figcaption></figure>',
    );
    const expected =
      `[Interactive figure](${U}): Long input: latency rises with length. Many queries: latency rises with count.  \n` +
      "**Figure 2.** Latency against load. [Data ↗](https://charts.example/data.json)";
    expect(markdown).toContain(expected);
    expect(isOneBlock(markdown, expected)).toBe(true);
    // The panel headings were chrome: today they arrive glued together.
    expect(markdown).not.toContain("1,200 items");
    expect(markdown).not.toContain("8 families");
  });

  test("an svg names itself by its <title>, inside a chart library's own element", () => {
    const markdown = clip(
      '<figure id="study"><study-scene><div class="stage">' +
        plot(
          'role="img"',
          8,
          "<title>Shared state and parallel questions</title>",
        ) +
        '<nav class="timeline" aria-label="Playback"><button type="button" aria-label="Play">Play</button>' +
        '<button type="button"><span class="tip">Encode shared state</span></button></nav>' +
        "</div></study-scene><figcaption><strong>Figure 1.</strong> The proposed computation.</figcaption></figure>",
    );
    expect(markdown).toContain(
      `[Interactive figure](${U}#study): Shared state and parallel questions  \n**Figure 1.** The proposed computation.`,
    );
    expect(markdown).not.toContain("Encode shared state");
  });

  test("a chart with nothing said about it is still marked", () => {
    expect(clip(`<figure id="sales">${plot("")}</figure>`)).toContain(
      `[Interactive figure](${U}#sales)\n`,
    );
  });

  test("a figure's own label describes the whole of it", () => {
    expect(
      clip(
        `<figure aria-label="Sales by region">${plot('aria-label="North"')}</figure>`,
      ),
    ).toContain(`[Interactive figure](${U}): Sales by region`);
  });

  test("a footnote under a chart is the article's, link and all", () => {
    const markdown = clip(
      `<figure>${plot('aria-label="Sales"')}<div class="note"><p>Source: <a href="https://data.example/sales">the sales ledger</a>, which counts returns as negative sales.</p></div></figure>`,
    );
    expect(markdown).toContain(
      `[Interactive figure](${U}): Sales  \nSource: [the sales ledger](https://data.example/sales), which counts returns as negative sales.`,
    );
  });

  describe("review: what the caption must not lose or reveal", () => {
    test("a caption line the page hid stays hidden", () => {
      const markdown = clip(
        `<figure>${plot('aria-label="Sales"')}<figcaption><span hidden>Hidden text</span><span>Visible text</span></figcaption></figure>`,
      );
      expect(markdown).toContain(
        `[Interactive figure](${U}): Sales  \nVisible text`,
      );
      expect(markdown).not.toContain("Hidden text");
    });

    test("an icon does not make a sentence a legend", () => {
      const markdown = clip(
        `<figure>${plot('aria-label="Sales"')}<p><svg viewBox="0 0 8 8"><circle r="4"></circle></svg>Sales exclude returns and cancelled orders.</p></figure>`,
      );
      expect(markdown).toContain(
        `[Interactive figure](${U}): Sales  \nSales exclude returns and cancelled orders.`,
      );
    });

    test("a paragraph of swatches and series names is still a legend", () => {
      const swatch =
        '<svg viewBox="0 0 8 8"><rect width="8" height="8"></rect></svg>';
      const markdown = clip(
        `<figure>${plot('aria-label="Sales"')}<p class="key"><span>${swatch}North</span><span>${swatch}South</span></p><figcaption>Sales by region.</figcaption></figure>`,
      );
      expect(markdown).toContain(
        `[Interactive figure](${U}): Sales  \nSales by region.`,
      );
      expect(markdown).not.toContain("North");
    });

    test("a short Chinese sentence loose beside a chart leaves it as it converts today", () => {
      const markdown = clip(
        `<figure>${plot('aria-label="销售额"')}所有地区的销售额均有所增长。</figure>`,
      );
      expect(markdown).toContain("所有地区的销售额均有所增长。");
      expect(markdown).not.toContain("Interactive figure");
    });

    test("an icon in a caption line is dropped with the other chrome", () => {
      const markdown = clip(
        `<figure>${plot('aria-label="Sales"')}<p><svg viewBox="0 0 8 8"><title>Info</title><circle r="4"></circle></svg>Sales exclude returns.</p></figure>`,
      );
      expect(markdown).toContain(
        `[Interactive figure](${U}): Sales  \nSales exclude returns.`,
      );
      expect(markdown).not.toContain("Info");
    });

    test("a sentence set in several elements is still a sentence, beside an icon", () => {
      const markdown = clip(
        `<figure>${plot('aria-label="Sales"')}<p><svg viewBox="0 0 8 8"><circle r="4"></circle></svg>Sales exclude <strong>returns and cancelled orders</strong>.</p></figure>`,
      );
      expect(markdown).toContain(
        `[Interactive figure](${U}): Sales  \nSales exclude **returns and cancelled orders**.`,
      );
    });

    test("a sentence set in several elements loose beside a chart is not lost", () => {
      const markdown = clip(
        `<figure>${plot('aria-label="Sales"')}<b>Sales rose</b> sharply.</figure>`,
      );
      expect(markdown).toContain("**Sales rose** sharply.");
    });

    test("a link whose label is painted in an svg keeps its label", () => {
      expect(
        clip(
          `<figure>${plot('aria-label="Sales"')}<figcaption>By region. <a href="/source"><svg><text>Source data</text></svg></a></figcaption></figure>`,
        ),
      ).toContain(
        `[Interactive figure](${U}): Sales  \nBy region. [Source data](https://charts.example/source)`,
      );
    });

    test("a drawing the page hid inside a caption link stays hidden", () => {
      for (const drawing of [
        "<svg hidden><text>Secret</text></svg>",
        '<svg aria-hidden="true"><text>Secret</text></svg>',
        '<svg><text aria-hidden="true">Secret</text></svg>',
      ]) {
        const markdown = clip(
          `<figure>${plot('aria-label="Sales"')}<figcaption>By region. <a href="/source">${drawing}Source</a></figcaption></figure>`,
        );
        expect(markdown).toContain(
          `[Interactive figure](${U}): Sales  \nBy region. [Source](https://charts.example/source)`,
        );
        expect(markdown).not.toContain("Secret");
      }
    });

    test("a sentence set across a span loose beside a chart is not lost", () => {
      expect(
        clip(
          `<figure>${plot('aria-label="Sales"')}<span>Sales rose</span> sharply.</figure>`,
        ),
      ).toContain("Sales rose sharply.");
    });

    test("a line that was only an icon leaves no gap, captured or not", () => {
      const icon =
        '<svg viewBox="0 0 8 8"><title>Info</title><circle r="4"></circle></svg>';
      const markup = `<figure>${plot('aria-label="Sales"')}<figcaption><span>${icon}</span><span>By region.</span></figcaption></figure>`;
      const described = `[Interactive figure](${U}): Sales  \nBy region.`;
      const markdown = clip(markup);
      expect(isOneBlock(markdown, described)).toBe(true);
      const ID = "3f9a0c1b2d4e";
      const pictured = `[![Sales](./assets/${ID}.webp)](${U})  \nBy region.`;
      expect(isOneBlock(capture(markup, [[0, ID]]).markdown, pictured)).toBe(
        true,
      );
    });

    test("a line ending in a break does not end the block", () => {
      const markdown = clip(
        `<figure>${plot('aria-label="Sales"')}<figcaption><span>By region.<br></span><span>Source: the ledger.</span></figcaption></figure>`,
      );
      expect(
        isOneBlock(
          markdown,
          `[Interactive figure](${U}): Sales  \nBy region.  \nSource: the ledger.`,
        ),
      ).toBe(true);
    });

    test("a linked drawing's label is its words, not its stylesheet", () => {
      // Built node by node: happy-dom's HTML parser drops everything after a
      // <style> inside an <svg>, which a browser does not.
      const window = new Window({ url: PAGE });
      const doc = window.document as unknown as Document;
      doc.body.innerHTML = `<article><h1>Report</h1>${filler}<figure>${plot('aria-label="Sales"')}<figcaption>By region. <a href="/source"></a></figcaption></figure>${filler}</article>`;
      const SVG = "http://www.w3.org/2000/svg";
      const drawing = doc.createElementNS(SVG, "svg");
      const style = doc.createElementNS(SVG, "style");
      style.textContent = ".data-label { fill: red; }";
      const label = doc.createElementNS(SVG, "text");
      label.setAttribute("class", "data-label");
      label.textContent = "Source data";
      drawing.append(style, label);
      doc.querySelector('a[href="/source"]')?.appendChild(drawing);
      const markdown = clipPage(doc, PAGE).markdown;
      expect(markdown).toContain(
        `[Interactive figure](${U}): Sales  \nBy region. [Source data](https://charts.example/source)`,
      );
      expect(markdown).not.toContain("fill: red");
    });

    test("a line holding only a stylesheet is empty, and leaves no gap", () => {
      const markdown = clip(
        `<figure>${plot('aria-label="Sales"')}<figcaption><span><style>.x { color: red; }</style></span><span>By region.</span></figcaption></figure>`,
      );
      expect(
        isOneBlock(markdown, `[Interactive figure](${U}): Sales  \nBy region.`),
      ).toBe(true);
    });

    test("a target inside an empty line survives", () => {
      for (const target of ['<a id="cap"></a>', '<a name="cap"></a>']) {
        const markdown = clip(
          `<p>See <a href="#cap">the caption</a>.</p><figure>${plot('aria-label="Sales"')}<figcaption><span>${target}</span><span>By region.</span></figcaption></figure>`,
        );
        expect(markdown).toContain('<span id="cap"></span>');
      }
    });

    test("a target on the chart's chrome survives the chrome", () => {
      const markdown = clip(
        `<p>See <a href="#legend">the legend</a>.</p><figure>${plot('aria-label="Sales"')}<ul id="legend"><li>North</li><li>South</li></ul><figcaption>By region.</figcaption></figure>`,
      );
      expect(markdown).toContain('<span id="legend"></span>');
      expect(markdown).not.toContain("North");
    });

    test("a target the page hid is not kept, as Readability would not keep it", () => {
      const markdown = clip(
        `<p>See <a href="#gone">it</a>.</p><figure>${plot('aria-label="Sales"')}<div hidden><span id="gone">x</span></div><figcaption>By region.</figcaption></figure>`,
      );
      expect(markdown).not.toContain('<span id="gone">');
    });

    test("a caption's target survives a hidden first line", () => {
      const markdown = clip(
        `<p>See <a href="#cap">the caption</a>.</p><figure>${plot('aria-label="Sales"')}<figcaption id="cap"><span hidden>Hidden</span><span>Visible</span></figcaption></figure>`,
      );
      expect(markdown).toContain('<span id="cap"></span>');
      expect(markdown).not.toContain("Hidden");
    });

    test("a caption's target survives when nothing of it is left to say", () => {
      const markdown = clip(
        `<p>See <a href="#cap">the caption</a>.</p><figure>${plot('aria-label="Sales"')}<figcaption id="cap">Sales</figcaption></figure>`,
      );
      expect(markdown).toContain('<span id="cap"></span>');
      // Said once: the target is kept without the words.
      expect(markdown.split("Sales")).toHaveLength(2);
    });

    test("a short Chinese sentence is prose, not a label", () => {
      const markdown = clip(
        `<figure>${plot('aria-label="销售额"')}<div>所有地区的销售额均有所增长。</div></figure>`,
      );
      expect(markdown).toContain(
        `[Interactive figure](${U}): 销售额  \n所有地区的销售额均有所增长。`,
      );
    });

    test("a caption repeating the label keeps its link", () => {
      expect(
        clip(
          `<figure>${plot('aria-label="Sales"')}<figcaption><a href="https://data.example/sales">Sales</a></figcaption></figure>`,
        ),
      ).toContain("[Sales](https://data.example/sales)");
    });

    test("a caption line repeating the label keeps the target a link points at", () => {
      const markdown = clip(
        `<p>See <a href="#cap">the caption</a>.</p><figure>${plot('aria-label="Sales"')}<figcaption id="cap"><span>Sales</span><span>By region.</span></figcaption></figure>`,
      );
      expect(markdown).toContain('<span id="cap"></span>');
    });
  });

  test("a short sentence in a box of its own is a caption line, not a label", () => {
    expect(
      clip(
        `<figure>${plot('aria-label="Sales"')}<div class="source">Source: company filings.</div></figure>`,
      ),
    ).toContain(
      `[Interactive figure](${U}): Sales  \nSource: company filings.`,
    );
  });

  describe("what stays as it converts today", () => {
    test.each([
      [
        "a figure inside a link",
        `<a href="/x"><figure>${plot('aria-label="L"')}</figure></a>`,
      ],
      [
        "a plot of three labels",
        `<figure>${plot('aria-label="L"', 3)}<figcaption>Small.</figcaption></figure>`,
      ],
      [
        "a plot beside a table",
        `<figure>${plot('aria-label="L"')}<table><tr><td>1</td><td>2</td></tr></table></figure>`,
      ],
      [
        "a plot under a heading",
        `<figure><h3>Results</h3>${plot('aria-label="L"')}</figure>`,
      ],
      [
        "a plot beside a picture",
        `<figure><img src="/a.png" alt="A">${plot('aria-label="L"')}</figure>`,
      ],
      [
        "a plot beside a quotation",
        `<figure>${plot('aria-label="L"')}<blockquote>Sales are up.</blockquote></figure>`,
      ],
      [
        "a plot beside loose text that is a sentence",
        `<figure>${plot('aria-label="L"')}Sales rose in every region this quarter, led by the north and the coast.</figure>`,
      ],
      [
        "a plot beside an element nobody has considered",
        `<figure>${plot('aria-label="L"')}<details><summary>Data</summary>1, 2</details></figure>`,
      ],
    ])("%s", (_name, markup) => {
      expect(clip(markup)).not.toContain("Interactive figure");
    });

    test("a figure the page hid stays hidden", () => {
      for (const markup of [
        benchmark("hidden"),
        `<div role="tabpanel" hidden>${benchmark()}</div>`,
        `<div style="display: none">${benchmark()}</div>`,
      ]) {
        const markdown = clip(markup);
        expect(markdown).not.toContain("Interactive figure");
        expect(markdown).not.toContain(FOOTNOTE);
      }
    });

    test("a chart the page hid inside its figure is not described, and still deleted", () => {
      const markdown = clip(
        `<figure><div aria-hidden="true">${plot('aria-label="L"')}</div><figcaption>Sales.</figcaption></figure>`,
      );
      expect(markdown).not.toContain("Interactive figure");
      expect(markdown).not.toContain("Tick0");
      expect(markdown).toContain("Sales.");
    });

    test("a caption Readability would have removed is not published for it", () => {
      const markdown = clip(
        `<figure>${plot('aria-label="Sales"')}<p class="social-share">Share this chart with your colleagues and followers on every network.</p></figure>`,
      );
      expect(markdown).toContain(`[Interactive figure](${U}): Sales`);
      expect(markdown).not.toContain("Share this chart");
    });
  });

  test("a label the page wrote itself means nothing", () => {
    // Read back after Readability with no record of who wrote it, a page's own
    // marker could rename any figure.
    const markdown = clip(
      `<figure aria-label="Sales">${plot("")}<figcaption><span data-tiro-label="Forged">By region.</span></figcaption></figure>`,
    );
    expect(markdown).toContain(
      `[Interactive figure](${U}): Sales  \nBy region.`,
    );
    expect(markdown).not.toContain("Forged");
  });

  test("in a table cell, the lines join with spaces and the row holds", () => {
    const markdown = clip(
      `<table><tr><th>Chart</th><th>Note</th></tr><tr><td>${benchmark()}</td><td>x</td></tr></table>`,
    );
    expect(markdown).toContain(
      `| [Interactive figure](${U}): Widget Bench 2.0 Accuracy vs Cost ${FOOTNOTE} | x`,
    );
  });

  describe("a chart with no figure round it", () => {
    /** GitHub's blog chart engine, as its line renderer builds one — invented
     * content in its shape: a title, a rule, a subtitle, a legend in a header,
     * the plot, and a tooltip the stylesheet alone hides, already filled. */
    const ghchart = (attrs = "") =>
      `<div id="gh-chart-demo" class="ghchart" data-gh-rendered="1" ${attrs}>` +
      '<span class="ghchart__title">Widgets per team</span><div class="ghchart__rule"></div>' +
      '<p class="ghchart__subtitle">By quarter, 2026. Counts are cumulative.</p>' +
      '<div class="ghchart__header"><div class="ghchart__legend">' +
      '<span class="ghchart__legend-item"><span class="ghchart__swatch"></span>Alpha</span>' +
      '<span class="ghchart__legend-item"><span class="ghchart__swatch"></span>Beta</span></div></div>' +
      plot(
        'class="ghchart__plot" role="img" aria-label="Widgets per team line chart"',
      ) +
      '<div class="ghchart__tooltip" role="status" data-visible="false"><div class="ghchart__tt-title">Q1</div>' +
      '<div class="ghchart__tt-row"><span class="ghchart__tt-swatch"></span><span class="ghchart__tt-name">Alpha</span><span class="ghchart__tt-value">3</span></div></div>' +
      "</div>";
    const GHCHART = `[Interactive figure](${U}#gh-chart-demo): Widgets per team line chart  \nBy quarter, 2026. Counts are cumulative.`;

    test("the box a chart library drew into is described, its tooltip never published", () => {
      // Today the plot is deleted and its title, subtitle and the tooltip's
      // frozen rows — "Q1 / Alpha3" — arrive as paragraphs.
      const markdown = clip(ghchart());
      expect(markdown).toContain(GHCHART);
      expect(isOneBlock(markdown, GHCHART)).toBe(true);
      for (const chrome of ["Q1", "Alpha", "Beta", "Tick0", "\uE000"]) {
        expect(markdown).not.toContain(chrome);
      }
    });

    test("the box ends where the article's structure begins", () => {
      const markdown = clip(
        '<div class="post-body"><h2>Results</h2><p>Every team shipped more widgets than planned this year.</p>' +
          `${ghchart()}<p>The north team led for the third year running.</p></div>`,
      );
      expect(markdown).toContain(GHCHART);
      expect(markdown).toContain("## Results");
      expect(markdown).toContain(
        "Every team shipped more widgets than planned this year.",
      );
      expect(markdown).toContain(
        "The north team led for the third year running.",
      );
    });

    test("a paragraph beside the box is the article's, not the chart's", () => {
      // Anthropic's scenario chart, invented: a title, preset buttons and the
      // plot in one box, its key and a sentence about it in the next.
      const SPELL =
        "As the years pass, jobs in affected occupations decrease while others increase.";
      const markdown = clip(
        '<section class="reallocation"><div class="figures"><div class="paper" aria-hidden="true"></div>' +
          '<p class="chart-title">Where workers are in 2030 (percent of all workers)</p>' +
          '<div class="toggle" role="group" aria-label="Scenario"><button type="button">Modest</button><button type="button" aria-pressed="true">Substantial</button></div>' +
          `<div class="figure"><div class="chart-wrap">${plot('role="img" aria-label="the share of all workers in each place"')}</div></div></div>` +
          `<div class="figure"><p class="spell">${SPELL}</p></div></section>`,
      );
      expect(markdown).toContain(
        `[Interactive figure](${U}): the share of all workers in each place  \nWhere workers are in 2030 (percent of all workers)`,
      );
      expect(isOneBlock(markdown, SPELL)).toBe(true);
      expect(markdown).not.toContain("Modest");
    });

    test("a third paragraph is the article around the chart", () => {
      const markdown = clip(
        '<div class="wrap"><p>First point about widgets.</p><p>Second point about widgets.</p>' +
          `<p>Third point about widgets.</p><div class="chart">${plot('role="img" aria-label="Widgets"')}</div></div>`,
      );
      expect(markdown).toContain(`[Interactive figure](${U}): Widgets\n`);
      for (const n of ["First", "Second", "Third"]) {
        expect(markdown).toContain(`${n} point about widgets.`);
      }
    });

    test.each([
      ["with nothing to say", `<div class="chart">${plot("")}</div>`],
      [
        "under a heading in its own box",
        `<div><h3>Sales</h3>${plot('aria-label="Sales"')}</div>`,
      ],
      [
        "loose in a section",
        `<section>${plot('aria-label="Sales"')}<p>Sales rose.</p></section>`,
      ],
    ])("a chart %s is deleted, as today", (_name, markup) => {
      const markdown = clip(markup);
      expect(markdown).not.toContain("Interactive figure");
      expect(markdown).not.toContain("Tick0");
    });

    test("a chart the page hid stays hidden", () => {
      for (const markup of [
        ghchart("hidden"),
        `<div style="display: none">${ghchart()}</div>`,
        // Renamed a <figure>, a class Readability reads only as a <div>'s
        // weight would no longer hide it.
        `<div class="hidden">${ghchart()}</div>`,
        `<div class="md:hidden">${ghchart()}</div>`,
      ]) {
        const markdown = clip(markup);
        expect(markdown).not.toContain("Interactive figure");
        expect(markdown).not.toContain("By quarter");
      }
    });

    test("a link to the chart keeps its target", () => {
      const markdown = clip(
        `<p>See <a href="#gh-chart-demo">the chart</a>.</p>${ghchart()}`,
      );
      expect(markdown).toContain(`<span id="gh-chart-demo"></span>${GHCHART}`);
    });

    test("figures and orphan charts are listed in document order, the same on a clone", () => {
      // The extension lists the live page's, and the clip its clone's: a
      // capture finds its figure only if the two agree.
      const doc = docFrom(
        `<figure id="a"><img src="/a.jpg"></figure>${ghchart()}<figure id="c"><canvas></canvas></figure>`,
      );
      const ids = figureHosts(doc).map((element) => element.id);
      expect(ids).toEqual(["a", "gh-chart-demo", "c"]);
      const clone = doc.cloneNode(true) as Document;
      expect(figureHosts(clone).map((element) => element.id)).toEqual(ids);
    });

    test("an orphan chart is offered and captured by its place among the figures", () => {
      const ID = "3f9a0c1b2d4e";
      const markup = `<figure><img src="/a.jpg" alt="A"><figcaption>A.</figcaption></figure>${ghchart()}<figure id="frontier"><canvas></canvas></figure>`;
      expect(capture(markup, []).scriptFigures).toEqual([1, 2]);
      const result = capture(markup, [[1, ID]]);
      expect(result.markdown).toContain(
        `[![Widgets per team line chart](./assets/${ID}.webp)](${U}#gh-chart-demo)  \nBy quarter, 2026. Counts are cumulative.`,
      );
      expect(result.snapshots).toEqual([ID]);
    });
  });

  describe("captured", () => {
    const ID = "3f9a0c1b2d4e";

    test("a captured chart is shown by its snapshot, its words beneath", () => {
      const result = capture(
        `<figure><img src="/a.jpg" alt="A"><figcaption>A.</figcaption></figure>${benchmark()}`,
        [[1, ID]],
      );
      const expected = `[![Widget Bench 2.0](./assets/${ID}.webp)](${U})  \nAccuracy vs Cost  \n${FOOTNOTE}`;
      expect(result.markdown).toContain(expected);
      expect(isOneBlock(result.markdown, expected)).toBe(true);
      expect(result.scriptFigures).toEqual([1]);
      expect(result.snapshots).toEqual([ID]);
    });

    test("a chart is offered for capture beside a figure the page draws", () => {
      const result = capture(
        `${benchmark()}<figure id="frontier"><canvas></canvas></figure>`,
        [],
      );
      expect(result.scriptFigures).toEqual([0, 1]);
    });
  });
});

describe("an aside Readability appends beside the article", () => {
  const PAGE = "https://blog.example/post/";
  const sentence =
    "The platform keeps growing, and the work behind it has to grow with it, quietly and reliably. ";
  const article = Array.from(
    { length: 8 },
    (_, i) => `<p>${sentence.repeat(3)}Paragraph ${i}.</p>`,
  ).join("");
  /** GitHub's blog shape, invented: the post in a container of its own, and
   * a promotional aside of cards beside it, scoring enough to be appended. */
  const promo = (attrs = "") =>
    `<aside class="container" ${attrs}><h2>Explore more from the blog</h2>${Array.from(
      { length: 3 },
      (_, i) =>
        `<p>Card ${i}: everything you need to master the platform, in one place, with guides, references, and tutorials for every team.</p>`,
    ).join("")}</aside>`;
  const post = (body: string) =>
    `<main><div class="container"><div class="row"><section class="post">${body}</section></div></div>${promo()}</main>`;

  function clip(body: string): string {
    const window = new Window({ url: PAGE });
    window.document.body.innerHTML = body;
    return clipPage(window.document as unknown as Document, PAGE).markdown;
  }

  test("is dropped, as Readability drops every aside inside the article", () => {
    // Appended, Readability renames it <div> first, which is how it escapes
    // its own rule that an aside is furniture.
    const markdown = clip(post(article));
    expect(markdown).toContain("Paragraph 7.");
    expect(markdown).not.toContain("Explore more");
    expect(markdown).not.toContain("Card 0");
  });

  /** Long paragraphs with no commas: much text, little score — Readability
   * caps what length can earn a paragraph, and counts commas. */
  const plain = (label: string, n: number) =>
    Array.from(
      { length: n },
      (_, i) =>
        `<p>${label} ${i} ${"words that run on without a pause and without a break of any kind ".repeat(22)}end.</p>`,
    ).join("");

  test("the article is the aside Readability chose, however long its sibling", () => {
    // The aside scores higher on fewer words; the sibling it brings along is
    // longer. Telling them apart by length deleted the article.
    const markdown = clip(
      `<main><aside>${article}</aside><div class="notes">${plain("Note", 3)}</div></main>`,
    );
    expect(markdown).toContain("Paragraph 0.");
    expect(markdown).toContain("Paragraph 7.");
    expect(markdown).toContain("Note 0");
  });

  describe("when Readability unwraps the article's one-child wrapper", () => {
    // Readability replaces a wrapper holding a single box with that box, after
    // choosing the article: attributes are copied down, its score is not. A
    // class bonus can make the wrapper the highest-scored element of all.
    const short = Array.from(
      { length: 2 },
      (_, i) => `<p>${sentence.repeat(3)}Paragraph ${i}.</p>`,
    ).join("");

    test("an article in an aside around one box is kept", () => {
      const markdown = clip(
        `<main><aside class="article"><div>${short}</div></aside><div class="notes">${plain("Note", 5)}</div></main>`,
      );
      expect(markdown).toContain("Paragraph 0.");
      expect(markdown).toContain("Paragraph 1.");
      expect(markdown).toContain("Note 0");
    });

    test("a promotional aside beside such an article still goes", () => {
      const markdown = clip(
        `<main><div class="article"><div>${short}</div></div><aside>${plain("Promo", 7)}</aside></main>`,
      );
      expect(markdown).toContain("Paragraph 1.");
      expect(markdown).not.toContain("Promo 0");
    });
  });

  test("with no choice of Readability's to read, nothing is dropped", () => {
    // What a Readability release that renamed `_prepArticle` would leave: the
    // asides marked, the article not.
    const doc = docFrom(
      '<div id="article"><div data-tiro-aside=""><p>The article.</p></div><div><p>Beside it.</p></div></div>',
    );
    const article = doc.getElementById("article") as Element;
    dropAppendedAsides(article);
    expect(article.textContent).toContain("The article.");
    expect(article.textContent).toContain("Beside it.");
  });

  test("an appended aside goes however much it says", () => {
    const markdown = clip(
      `<main><div class="container"><div class="row"><section class="post">${article}</section></div></div><aside class="container">${plain("Promo", 4)}</aside></main>`,
    );
    expect(markdown).toContain("Paragraph 7.");
    expect(markdown).not.toContain("Promo 0");
  });

  test("the excerpt is not taken from an aside that is dropped", () => {
    // With no description in the page's metadata, Readability takes its first
    // paragraph, and reads it before the aside ahead of the article is gone.
    const window = new Window({ url: PAGE });
    window.document.body.innerHTML = `<main><aside class="container">${plain("Promo", 3)}</aside><div class="container"><div class="row"><section class="post">${article}</section></div></div></main>`;
    const result = clipPage(window.document as unknown as Document, PAGE);
    expect(result.markdown).not.toContain("Promo 0");
    expect(result.excerpt).toStartWith("The platform keeps growing");
  });

  test("an article that is itself an aside is kept", () => {
    const markdown = clip(
      `<main><aside class="container">${article}</aside></main>`,
    );
    expect(markdown).toContain("Paragraph 0.");
    expect(markdown).toContain("Paragraph 7.");
  });

  test("a pull quote set as an aside is still kept (ADR 0041)", () => {
    const LINE = "The work behind the platform has to grow with it.";
    expect(
      clip(post(`${article}<aside class="pullquote"><p>${LINE}</p></aside>`)),
    ).toContain(LINE);
  });

  test("a marker the page wrote itself means nothing", () => {
    const LINE =
      "An ordinary closing paragraph the author wrote, with a comma, and a full stop.";
    expect(
      clip(post(`${article}<div data-tiro-aside=""><p>${LINE}</p></div>`)),
    ).toContain(LINE);
  });
});

describe("LaTeXML's placeholder alt text", () => {
  const graphic = (alt: string) =>
    `<img src="f.png" class="ltx_graphics ltx_centering" alt="${alt}">`;

  test("clears both of LaTeXML's placeholders", () => {
    for (const alt of ["Refer to caption", "[Uncaptioned image]"]) {
      const { doc } = prepare(graphic(alt));
      expect(doc.querySelector("img")?.getAttribute("alt")).toBe("");
    }
  });

  test("keeps alt text a paper actually wrote", () => {
    const { doc } = prepare(graphic("Loss curves for KAN and MLP"));
    expect(doc.querySelector("img")?.getAttribute("alt")).toBe(
      "Loss curves for KAN and MLP",
    );
  });

  test("keeps the phrase on an image LaTeXML did not make", () => {
    // Anyone may write the words; only LaTeXML's own image is known to mean
    // nothing by them.
    const { doc } = prepare('<img src="f.png" alt="Refer to caption">');
    expect(doc.querySelector("img")?.getAttribute("alt")).toBe(
      "Refer to caption",
    );
  });
});

describe("a Distill citation that holds nothing", () => {
  /** The paragraph's text after preparation. */
  const textOf = (html: string) =>
    prepare(`<p>${html}</p>`).doc.body.textContent;

  test("goes with the space before it when punctuation follows", () => {
    // The sweep's CITE-DROP, verbatim in shape from kuleshov.
    expect(
      textOf(
        'exist (Inception Labs <d-cite key="inception2025"></d-cite>, Gemini Diffusion <d-cite key="gemini2025"></d-cite>).',
      ),
    ).toBe("exist (Inception Labs, Gemini Diffusion).");
  });

  test("a run of citations closes up as one", () => {
    expect(
      textOf('prior work <d-cite key="a"></d-cite> <d-cite key="b"></d-cite>.'),
    ).toBe("prior work.");
  });

  test("keeps one space where it stood between two words", () => {
    expect(textOf('Then <d-cite key="c"></d-cite> continues.')).toBe(
      "Then  continues.",
    );
  });

  test("a citation with text is left alone", () => {
    expect(textOf('as shown <d-cite key="a">[1]</d-cite>.')).toBe(
      "as shown [1].",
    );
  });

  test("end to end, the markdown has no gap before the comma", () => {
    const window = new Window({ url: "https://kuleshov.example/blog/" });
    const filler = `<p>${"Body sentence with enough words to score. ".repeat(20)}</p>`;
    window.document.body.innerHTML = `<d-article>${filler}<p>exist (Inception Labs <d-cite key="i"></d-cite>, Gemini Diffusion <d-cite key="g"></d-cite>).</p>${filler}</d-article>`;
    const { markdown } = clipPage(
      window.document as unknown as Document,
      "https://kuleshov.example/blog/",
    );
    expect(markdown).toContain("exist (Inception Labs, Gemini Diffusion).");
  });
});
