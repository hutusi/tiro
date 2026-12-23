import { describe, expect, test } from "bun:test";
import { splitBlocks } from "@tiro/shared";
import { Window } from "happy-dom";
import { clipPage } from "../../src/clip-page.ts";
import { figureHosts } from "../../src/dom/chart-figures.ts";
import { docFrom } from "../helpers.ts";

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
