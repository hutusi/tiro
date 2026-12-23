import { describe, expect, test } from "bun:test";
import { Readability } from "@mozilla/readability";
import { splitBlocks } from "@tiro/shared";
import { Window } from "happy-dom";
import { clipPage } from "../../src/clip-page.ts";
import { CODE_LANG_ATTR } from "../../src/dom/markers.ts";
import { prepareForClipping } from "../../src/dom-prepare.ts";
import { htmlToMarkdown } from "../../src/markdown.ts";
import { docFrom, prepare } from "../helpers.ts";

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
