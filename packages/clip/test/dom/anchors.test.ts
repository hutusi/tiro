import { describe, expect, test } from "bun:test";
import { splitBlocks } from "@tiro/shared";
import { Window } from "happy-dom";
import { clipPage } from "../../src/clip-page.ts";
import { placeAnchorsIn } from "../../src/dom/anchors.ts";
import { ANCHOR_ATTR } from "../../src/dom/markers.ts";
import { htmlToMarkdown } from "../../src/markdown.ts";
import { prepare } from "../helpers.ts";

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
