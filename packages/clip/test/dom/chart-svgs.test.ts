import { describe, expect, test } from "bun:test";
import { foldFiguresIn } from "../../src/dom/figures.ts";
import { htmlToMarkdown } from "../../src/markdown.ts";
import { formulas, prepare } from "../helpers.ts";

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
