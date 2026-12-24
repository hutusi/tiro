import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { clipPage } from "../../src/clip-page.ts";
import {
  addsOnlyTabs,
  hasClosedTabs,
  nameTabs,
  openClosedTabs,
} from "../../src/dom/closed-tabs.ts";
import type { ClipOptions } from "../../src/dom-prepare.ts";
import { docFrom } from "../helpers.ts";

const PAGE = "https://launch.example/model/";
const sentence =
  "The model reads the whole repository before it changes a line, plans the work, and then checks what it did. ";
const prose = (label: string, n = 4) =>
  Array.from(
    { length: n },
    (_, i) => `<p>${label} ${i}. ${sentence.repeat(3)}</p>`,
  ).join("");

interface Tab {
  name: string;
  body: string;
  /** How a closed one is hidden; the first tab is the open one. */
  hide?: string;
  /** Left out of the strip, as a page does with more tabs than fit. */
  offscreen?: boolean;
}

/** Anthropic's launch-page shape, invented: a strip of buttons, and every
 * panel in one box, all hidden but the first. */
function tabs(list: Tab[], id = "t"): string {
  const strip = list
    .map((tab, i) =>
      tab.offscreen
        ? ""
        : `<button role="tab" id="${id}-tab-${i}" aria-controls="${id}-panel-${i}" aria-selected="${i === 0}">${tab.name}</button>`,
    )
    .join("");
  const panels = list
    .map(
      (tab, i) =>
        `<div role="tabpanel" id="${id}-panel-${i}" ${tab.offscreen ? "" : `aria-labelledby="${id}-tab-${i}"`} ${i === 0 ? "" : (tab.hide ?? 'hidden=""')}><div>${tab.body}</div></div>`,
    )
    .join("");
  return `<section><div role="tablist">${strip}</div><div class="stage">${panels}</div></section>`;
}

const article = (inside: string) =>
  `<main><article>${prose("Opening")}${inside}${prose("Closing")}</article></main>`;

function clip(body: string, options: ClipOptions = {}) {
  const window = new Window({ url: PAGE });
  window.document.body.innerHTML = body;
  return clipPage(window.document as unknown as Document, PAGE, options);
}

const example = (what: string) =>
  `<p>${what} in full: ${sentence}</p><p>And what came of it. ${sentence}</p>`;

const quote = (said: string, who: string) =>
  `<img src="https://launch.example/logo.svg" alt="${who} logo"><blockquote><div><p>${said} ${sentence}</p></div></blockquote><figcaption><p>Sam Doe</p><p>Head of Quantitative Research, ${who}</p></figcaption>`;

/** A chart as those pages draw one: an svg with more in it than an icon. */
const drawing = `<svg viewBox="0 0 640 400" width="640" height="400"><g>${Array.from(
  { length: 12 },
  (_, i) =>
    `<circle cx="${i * 40}" cy="${i * 20}" r="4"></circle><text x="${i * 40}" y="390">${i}0%</text>`,
).join("")}<path d="M0 0L640 400"></path></g></svg>`;
const chart = (title: string) =>
  `<figure><figcaption>${title}</figcaption>${drawing}</figure><p>${title} measures how often the work is right. ${sentence}</p>`;

describe("a closed tab beside an open one the article keeps", () => {
  const page = article(
    tabs([
      { name: "Explaining a bug", body: example("The bug") },
      { name: "Summarizing a thread", body: example("The thread") },
      { name: "Reviewing a design", body: example("The design") },
    ]),
  );

  test("is kept, each tab under its own name and in the page's order", () => {
    const { markdown } = clip(page);
    const order = [
      "Opening 3.",
      "**Explaining a bug**",
      "The bug in full",
      "**Summarizing a thread**",
      "The thread in full",
      "**Reviewing a design**",
      "The design in full",
      "Closing 0.",
    ].map((text) => markdown.indexOf(text));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  test("changes nothing the page says about itself", () => {
    const without = clip(
      article(tabs([{ name: "Explaining a bug", body: example("The bug") }])),
    );
    const { title, excerpt, author, lead, readabilityFailed } = clip(page);
    expect({ title, excerpt, author, lead, readabilityFailed }).toEqual({
      title: without.title,
      excerpt: without.excerpt,
      author: without.author,
      lead: without.lead,
      readabilityFailed: false,
    });
  });

  test("leaves none of its markers behind, in a table either", () => {
    const { markdown } = clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          {
            name: "Two",
            body: `<table><tr><td rowspan="2">a</td><td>b</td></tr><tr><td><ul><li>c</li></ul></td></tr></table>${example("Second")}`,
          },
        ]),
      ),
    );
    expect(markdown).toContain("Second in full");
    expect(markdown).not.toContain("data-tiro");
  });

  for (const [how, hide] of [
    ["the hidden attribute", 'hidden=""'],
    ["aria-hidden", 'aria-hidden="true"'],
    ["an inline display", 'style="display: none"'],
    ["an inline visibility", 'style="visibility: hidden"'],
  ]) {
    test(`is kept when the page hides it with ${how}`, () => {
      const { markdown } = clip(
        article(
          tabs([
            { name: "One", body: example("First") },
            { name: "Two", body: example("Second"), hide },
          ]),
        ),
      );
      expect(markdown).toContain("Second in full");
    });
  }

  test("is kept when the page has not rendered its tab", () => {
    // More tabs than fit: the rest are reached with an arrow, and until then
    // the page holds their panels and no button for them.
    const { markdown } = clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          { name: "Two", body: example("Second") },
          { name: "Three", body: example("Third"), offscreen: true },
        ]),
      ),
    );
    expect(markdown).toContain("Third in full");
    expect(markdown).not.toContain("**Three**");
  });

  test("takes its panel's own name when its tab is not rendered", () => {
    // One paragraph and no box round it, which Readability puts in the
    // panel's place: the panel's own mark goes with the panel.
    const panel = (attrs: string, text: string) =>
      `<div role="tabpanel" ${attrs}><p>${text} in full: ${sentence}</p></div>`;
    const { markdown } = clip(
      article(
        `<div role="tablist"><button role="tab" id="one">One</button></div><div>${panel('aria-labelledby="one"', "First")}${panel('hidden aria-label="Two"', "Second")}${panel("hidden", "Third")}</div>`,
      ),
    );
    expect(markdown).toContain("**Two**\n\nSecond in full");
    expect(markdown).toContain("Third in full");
  });

  test("is kept when all it holds is a picture", () => {
    const { markdown } = clip(
      article(
        tabs([
          { name: "Before", body: '<img src="/before.png" alt="The old one">' },
          { name: "After", body: '<img src="/after.png" alt="The new one">' },
        ]),
      ),
    );
    expect(markdown).toContain("/before.png");
    expect(markdown).toContain("**After**");
    expect(markdown).toContain("/after.png");
  });

  for (const [what, body, kept] of [
    [
      "a figure its script has yet to draw",
      '<figure aria-label="Growth by region"><div class="figure-canvas"></div></figure>',
      `[Interactive figure](${PAGE.slice(0, -1)}): Growth by region`,
    ],
    [
      "a formula, its source hidden from one reader and its drawing from another",
      '<span class="katex"><span class="katex-mathml" style="display:none"><math><semantics><mrow><mi>E</mi></mrow><annotation encoding="application/x-tex">E = mc^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">E=mc2</span></span>',
      "$E = mc^2$",
    ],
    [
      "a picture hidden from a screen reader",
      '<picture aria-hidden="true"><img src="https://launch.example/two.png"></picture>',
      "![](https://launch.example/two.png)",
    ],
  ] as const) {
    test(`is kept when all it holds is ${what}`, () => {
      const { markdown } = clip(
        article(
          tabs([
            { name: "One", body: example("First") },
            { name: "Two", body },
          ]),
        ),
      );
      expect(markdown).toContain(`**Two**\n\n${kept}`);
    });
  }

  test("is kept inside another tab, and counted for both", () => {
    const inner = tabs(
      [
        { name: "Inner one", body: example("Third") },
        { name: "Inner two", body: example("Fourth") },
      ],
      "inner",
    );
    const page = article(
      tabs([
        { name: "One", body: inner },
        { name: "Two", body: example("Second") },
      ]),
    );
    const { markdown } = clip(page);
    for (const text of ["Second", "Third", "Fourth"]) {
      expect(markdown).toContain(`${text} in full`);
    }
    // What shows in the inner tab shows in the outer one too: either could be
    // asked whether its open tab was kept.
    const doc = docFrom(page);
    openClosedTabs(doc);
    const shown = doc.querySelector("#inner-panel-0")?.outerHTML ?? "";
    expect(shown).toContain('data-tiro-tab="open-0-0 open-1-0"');
  });

  test("does not become the excerpt of an article it opens", () => {
    // Readability reads an excerpt off the first paragraph, and here that is
    // in the closed tab: the page is showing its second.
    const page = tabs([
      { name: "One", body: example("First") },
      { name: "Two", body: example("Second") },
    ])
      .replace('hidden=""', "")
      .replace('aria-labelledby="t-tab-0"', 'aria-labelledby="t-tab-0" hidden');
    const { markdown, excerpt } = clip(
      `<main><article>${page}${prose("Closing")}</article></main>`,
    );
    expect(markdown).toStartWith("**One**\n\nFirst in full");
    expect(excerpt).toStartWith("Second in full");
  });

  test("is not named twice when it opens with its name as a heading", () => {
    const { markdown } = clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          { name: "Two", body: `<h3>Two</h3>${example("Second")}` },
        ]),
      ),
    );
    expect(markdown).toContain("### Two");
    expect(markdown).not.toContain("**Two**");
  });

  for (const [what, before] of [
    ["a paragraph", `<p>To begin with. ${sentence}</p>`],
    ["a paragraph in a box", `<div><p>To begin with. ${sentence}</p></div>`],
    ["bare words", `To begin with. ${sentence}`],
    ["a picture", '<p><img src="https://launch.example/a.png"></p>'],
  ] as const) {
    test(`is named when it comes to that heading after ${what}`, () => {
      const { markdown } = clip(
        article(
          tabs([
            { name: "One", body: example("First") },
            { name: "Two", body: `${before}<h3>Two</h3>${example("Second")}` },
          ]),
        ),
      );
      const name = markdown.indexOf("**Two**");
      expect(name).toBeGreaterThan(markdown.indexOf("First in full"));
      expect(markdown.slice(name)).toMatch(
        /^\*\*Two\*\*\n\n(To begin with|!\[).*\n\n### Two\n/,
      );
    });
  }

  for (const [what, list] of [
    [
      "what labels it",
      ['aria-labelledby="t-tab-1"', 'aria-labelledby="t-tab-1 context"'],
    ],
    [
      "what its tab controls",
      ['aria-controls="t-panel-1"', 'aria-controls="status t-panel-1"'],
    ],
  ] as const) {
    const other =
      what === "what labels it"
        ? /aria-controls="[^"]*"/g
        : /aria-labelledby="[^"]*"/g;
    const page = article(
      tabs([
        { name: "One", body: example("First") },
        { name: "Two", body: example("Second") },
        { name: "Three", body: example("Third") },
      ]),
    ).replace(list[0], list[1]);

    test(`has its tab found in a list of ids, of ${what}`, () => {
      const alone = page.replace(other, "");
      expect(clip(alone).markdown).toContain("**Two**\n\nSecond in full");
      const withheld = alone.replace('id="t-tab-1"', 'id="t-tab-1" hidden');
      expect(clip(withheld).markdown).not.toContain("Second in full");
    });
  }

  test("keeps what is hidden inside it hidden", () => {
    const { markdown } = clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          {
            name: "Two",
            body: `${example("Second")}<p hidden>Never shown to anyone.</p>`,
          },
        ]),
      ),
    );
    expect(markdown).toContain("Second in full");
    expect(markdown).not.toContain("Never shown");
  });

  test("a chart in it is described, and no picture of it is offered", () => {
    const page = article(
      tabs([
        { name: "Coding", body: chart("CodeBench") },
        { name: "Search", body: chart("SearchBench") },
      ]),
    );
    const { markdown, scriptFigures } = clip(page);
    expect(markdown).toContain("CodeBench measures");
    expect(markdown).toContain("SearchBench measures");
    // The open tab's chart is the page's first figure, and is on screen.
    expect(scriptFigures).toEqual([0]);
  });
});

describe("a closed tab that is left out", () => {
  test("holds one customer's words and their name", () => {
    const { markdown } = clip(
      article(
        tabs([
          { name: "Acme", body: quote("It cut our review time.", "Acme") },
          { name: "Globex", body: quote("It found the leak.", "Globex") },
          { name: "Initech", body: quote("It wrote the tests.", "Initech") },
        ]),
      ),
    );
    expect(markdown).toContain("It cut our review time.");
    expect(markdown).not.toContain("It found the leak.");
    // Nothing was opened, so the open one is as it always was, unnamed.
    expect(markdown).not.toContain("**Acme**");
  });

  test("quotes in marks rather than in a blockquote", () => {
    const said = (words: string) =>
      `<p>“${words} ${sentence.trim()}”</p><p>Sam Doe, Head of Research</p>`;
    expect(
      hasClosedTabs(
        docFrom(
          tabs([
            { name: "Acme", body: said("It cut our review time.") },
            { name: "Globex", body: said("It found the leak.") },
          ]),
        ),
      ),
    ).toBe(false);
  });

  test("but not one that quotes someone and goes on", () => {
    const { markdown } = clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          {
            name: "Two",
            body: `${quote("It found the leak.", "Globex")}${example("Second")}`,
          },
        ]),
      ),
    );
    expect(markdown).toContain("It found the leak.");
    expect(markdown).toContain("Second in full");
  });

  for (const [beside, status] of [
    ["nothing", ""],
    [
      "a status for its copy button",
      '<span role="status" hidden>Copied!</span>',
    ],
    ["one for a screen reader", '<span class="sr-only">Copied!</span>'],
  ] as const) {
    test(`is the same sample in another language, with ${beside}`, () => {
      const code = (text: string) =>
        `<div><pre><code>${text}</code></pre>${status}</div>`;
      const { markdown } = clip(
        article(
          tabs([
            { name: "Python", body: code("print('hello')") },
            { name: "Go", body: code('fmt.Println("hello")') },
          ]),
        ),
      );
      expect(markdown).toContain("print('hello')");
      expect(markdown).not.toContain("Println");
    });
  }

  test("but not code beside an open tab that says something", () => {
    const { markdown } = clip(
      article(
        tabs([
          { name: "How", body: example("First") },
          { name: "Code", body: "<pre><code>print('hello')</code></pre>" },
        ]),
      ),
    );
    expect(markdown).toContain("print('hello')");
  });

  test("is part of the page's furniture", () => {
    for (const tag of ["nav", "header", "footer", "aside", "form", "dialog"]) {
      const strip = tabs([
        { name: "Monthly", body: example("Monthly") },
        { name: "Yearly", body: example("Yearly") },
      ]);
      expect(hasClosedTabs(docFrom(`<${tag}>${strip}</${tag}>`))).toBe(false);
      expect(hasClosedTabs(docFrom(strip))).toBe(true);
    }
  });

  test("has nothing in it, or no open tab beside it, or no tab at all", () => {
    const empty = tabs([
      { name: "One", body: example("First") },
      { name: "Two", body: "" },
    ]);
    expect(hasClosedTabs(docFrom(empty))).toBe(false);
    const shut = `<div hidden>${tabs([
      { name: "One", body: example("First") },
      { name: "Two", body: example("Second") },
    ])}</div>`;
    expect(hasClosedTabs(docFrom(shut))).toBe(false);
    const allShut = tabs([
      { name: "One", body: example("First") },
      { name: "Two", body: example("Second") },
    ]).replace('id="t-panel-0"', 'id="t-panel-0" hidden');
    expect(hasClosedTabs(docFrom(allShut))).toBe(false);
    const nameless = `<div><div role="tabpanel">${example("First")}</div><div role="tabpanel" hidden>${example("Second")}</div></div>`;
    expect(hasClosedTabs(docFrom(nameless))).toBe(false);
  });
});

describe("what the page hides is not published by opening a tab", () => {
  const beside = (name: string, body: string) =>
    clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          { name, body },
        ]),
      ),
    ).markdown;

  for (const attrs of [
    "hidden",
    'aria-hidden="true"',
    'style="display:none"',
    'style="visibility:collapse"',
    'class="hidden"',
    'class="sr-only"',
  ]) {
    test(`inside it, by ${attrs}, in a box of its own`, () => {
      // Readability puts a lone paragraph in its <div>'s place and does not
      // then ask whether the paragraph was hidden.
      const markdown = beside(
        "Two",
        `${example("Second")}<div><p ${attrs}>Never shown. ${sentence}</p></div>`,
      );
      expect(markdown).toContain("Second in full");
      expect(markdown).not.toContain("Never shown");
    });

    test(`in its name, by ${attrs}`, () => {
      const markdown = beside(
        `Two<span ${attrs}>, not for readers</span>`,
        example("Second"),
      );
      expect(markdown).toContain("**Two**\n\nSecond in full");
      expect(markdown).not.toContain("not for readers");
    });
  }

  test("a tab with nothing in it but what is hidden", () => {
    const body = `<div><p hidden>Never shown. ${sentence}</p></div>`;
    expect(beside("Two", body)).toBe(
      clip(article(tabs([{ name: "One", body: example("First") }]))).markdown,
    );
  });

  test("a customer's quotation, however much is hidden beside it", () => {
    const { markdown } = clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          {
            name: "Acme",
            body: `${quote("It found the fault.", "Acme")}<p hidden>${sentence.repeat(4)}</p>`,
          },
          { name: "Three", body: example("Third") },
        ]),
      ),
    );
    expect(markdown).toContain("Third in full");
    expect(markdown).not.toContain("It found the fault");
  });

  test("a set of tabs whose whole strip is withheld", () => {
    const page = article(
      tabs([
        { name: "One", body: example("First") },
        { name: "Two", body: example("Second") },
      ]),
    ).replace('role="tablist"', 'role="tablist" hidden');
    expect(clip(page).markdown).not.toContain("Second in full");
  });

  for (const attrs of ["hidden", 'style="visibility:collapse"']) {
    test(`a panel whose own tab is withheld, by ${attrs}`, () => {
      const page = article(
        tabs([
          { name: "One", body: example("First") },
          { name: "Two", body: example("Second") },
          { name: "Three", body: example("Third") },
        ]),
      ).replace('id="t-tab-2"', `id="t-tab-2" ${attrs}`);
      const { markdown } = clip(page);
      expect(markdown).toContain("Second in full");
      expect(markdown).not.toContain("Third in full");
    });
  }

  const two = article(
    tabs([
      { name: "One", body: example("First") },
      { name: "Two", body: example("Second") },
    ]),
  );

  // What the strip of tabs says in its class, and what the second button does.
  const withClasses = (strip: string, button: string) =>
    clip(
      two
        .replace('role="tablist"', `role="tablist" class="${strip}"`)
        .replace('id="t-tab-1"', `id="t-tab-1" class="${button}"`),
    ).markdown;

  for (const [strip, button] of [
    ["", "hidden"],
    ["", "hidden md:hidden"],
    ["", "max-md:hidden md:hidden"],
    ["", "hidden md:px-4"],
    ["", "hidden md:table-fixed"],
    ["", "hidden md:table-column"],
    ["", "table-column"],
    ["", "d-none d-lg-none"],
    // Laid out at that width, and invisible still.
    ["", "invisible md:flex"],
    ["", "sr-only md:flex"],
    ["", "hidden invisible md:flex"],
    ["", "js-hidden md:flex"],
    ["", "md:js-hidden max-md:hidden"],
    // The strip at some widths and the button at the others.
    ["hidden md:flex", "md:hidden"],
    ["d-none d-lg-flex", "d-lg-none"],
    ["max-md:hidden", "md:invisible"],
    ["hidden md:flex lg:hidden", "hidden lg:block"],
    // `lg` has the last word over `md` from there up.
    ["hidden md:flex lg:hidden", "md:max-lg:hidden"],
  ] as const) {
    test(`a tab no width shows: "${strip}", and its button "${button}"`, () => {
      expect(withClasses(strip, button)).not.toContain("Second in full");
    });
  }

  for (const [strip, button] of [
    ["hidden md:flex", ""],
    ["hidden max-lg:inline-flex", ""],
    ["d-none d-lg-table-cell", ""],
    ["invisible md:visible", ""],
    ["sr-only md:not-sr-only", ""],
    ["hidden invisible md:flex md:visible", ""],
    ["flex md:hidden", ""],
    ["flex sm:hidden", ""],
    ["hidden md:flex", "lg:hidden"],
    ["hidden md:flex", "hidden xl:block"],
    ["hidden sm:flex", "sm:max-lg:hidden"],
    ["d-none d-md-flex", "d-xxl-none"],
    ["max-2xl:hidden", "hidden 2xl:block"],
  ] as const) {
    test(`but not one some width does: "${strip}", and its button "${button}"`, () => {
      expect(withClasses(strip, button)).toContain("**Two**\n\nSecond in full");
    });
  }

  test("a formula in it is still read from the source the page hides", () => {
    // A renderer hides the drawing from a screen reader and the source from
    // everyone else, and the source is what preparation reads.
    const body = `<p>Second in full: ${sentence}<span class="katex"><span class="katex-mathml" style="display:none"><math><semantics><mrow><mi>E</mi></mrow><annotation encoding="application/x-tex">E = mc^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">E=mc2</span></span></p>`;
    const { markdown, hasMath } = clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          { name: "Two", body },
        ]),
      ),
    );
    expect(hasMath).toBe(true);
    expect(markdown).toContain("$E = mc^2$");
    expect(markdown).not.toContain("E=mc2");
  });
});

describe("nothing kept off the screen in a tab gets out of it", () => {
  // Each says or shows "secret" once hidden, and each is a shape some step of
  // the clip rewrites: what said it was hidden can go with what it was said on.
  const tex = (inner: string) =>
    `<math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">${inner}</annotation></semantics></math>`;
  const shapes: Record<string, string> = {
    "a paragraph": `<div><p>The secret. ${sentence}</p></div>`,
    "a picture": `<picture><source srcset="https://launch.example/secret.webp"><img src="https://launch.example/secret.png"></picture>`,
    "an image in a link": `<a href="https://launch.example/secret"><img src="https://launch.example/secret.png"></a>`,
    "a figure": `<figure><img src="https://launch.example/secret.png"><figcaption>The secret.</figcaption></figure>`,
    "a chart": `<figure><figcaption>The secret.</figcaption>${drawing}</figure>`,
    "a chart with no figure": `<div>${drawing}<p>The secret.</p></div>`,
    "a video": `<div><video src="https://launch.example/secret.mp4" poster="https://launch.example/secret.png"></video></div>`,
    "an embedded video": `<div><iframe src="https://www.youtube.com/embed/secret_1234" title="The secret"></iframe></div>`,
    "a numbered code table": `<table class="lntable"><tbody><tr><td class="lntd"><pre>1</pre></td><td class="lntd"><pre>secret()</pre></td></tr></tbody></table>`,
    "a code block": `<div class="highlight"><pre><code class="language-js">secret()</code></pre></div>`,
    "a KaTeX formula": `<p>Where <span class="katex"><span class="katex-mathml">${tex("secret")}</span><span class="katex-html" aria-hidden="true">secret</span></span> holds.</p>`,
    "a MathJax formula": `<p>Where <mjx-container><mjx-math aria-hidden="true">secret</mjx-math><mjx-assistive-mml>${tex("secret")}</mjx-assistive-mml></mjx-container> holds.</p>`,
    "a MathJax 2 formula": `<p>Where <span><script type="math/tex">secret</script></span> holds.</p>`,
    "a paper's equation": `<table class="ltx_equation ltx_eqn_table"><tbody><tr><td><math alttext="secret" display="inline"><mi>x</mi></math></td></tr></tbody></table>`,
    "a table": `<table><tbody><tr><td><strong>The secret</strong></td></tr><tr><td>The secret</td></tr></tbody></table>`,
    "old markup": `<p><font color="red">The secret.</font></p>`,
    "a pull quote": `<aside class="pullquote"><p>The secret.</p></aside>`,
  };
  const ways: [string, string][] = [
    ["hidden", ""],
    ["style", "display: none"],
    ["style", "visibility: hidden"],
    ["style", "visibility: collapse"],
    ["class", "d-none"],
  ];
  const page = (body: string) =>
    article(
      tabs([
        { name: "One", body: example("First") },
        { name: "Two", body: `${example("Second")}${body}` },
      ]),
    );

  for (const [shape, html] of Object.entries(shapes)) {
    test(`${shape}, whichever of its elements is hidden`, () => {
      const { body } = docFrom(html);
      const inside = Array.from(body.querySelectorAll("*"));
      let tried = 0;
      for (const element of inside) {
        // The source in a formula that is on screen is there to be read.
        const formula = "span.katex, mjx-container, math";
        if (element.parentElement?.closest(formula) != null) continue;
        const parent = element.parentNode as ParentNode & Node;
        const next = element.nextSibling;
        element.remove();
        const elsewhere = /secret/.test(body.innerHTML);
        parent.insertBefore(element, next);
        if (elsewhere) continue;
        for (const [name, value] of ways) {
          const was = element.getAttribute(name);
          element.setAttribute(name, [was, value].filter(Boolean).join(" "));
          const { markdown } = clip(page(body.innerHTML));
          if (was === null) element.removeAttribute(name);
          else element.setAttribute(name, was);
          expect(markdown).toContain("Second in full");
          expect(markdown).not.toContain("secret");
          tried++;
        }
      }
      expect(tried).toBeGreaterThan(0);
      // Shown, it is there: the clip has not simply lost the shape.
      expect(clip(page(html)).markdown).toContain("secret");
    });
  }

  test("though what is hidden from a screen reader alone is on it", () => {
    // As on any page: a reader can see the picture, and it is kept.
    const picture =
      '<picture aria-hidden="true"><img src="https://launch.example/a.png"></picture>';
    expect(clip(article(picture)).markdown).toContain("a.png");
    expect(clip(page(picture)).markdown).toContain("a.png");
  });
});

describe("a tab's name", () => {
  const two = [
    { name: "One", body: example("First") },
    { name: "Two", body: example("Second") },
  ];

  for (const attrs of [
    "hidden",
    'aria-hidden="true"',
    'style="display:none"',
    'style="visibility:collapse"',
    'class="d-none"',
    'class="hidden md:px-4"',
  ]) {
    test(`is not taken from a button the page hides, by ${attrs}`, () => {
      const page = article(tabs(two)).replace(
        'id="t-tab-0"',
        `id="t-tab-0" ${attrs}`,
      );
      const { markdown } = clip(page);
      expect(markdown).toContain("**Two**\n\nSecond in full");
      expect(markdown).not.toContain("**One**");
    });
  }

  test("is taken from the strip on screen where a page has two", () => {
    const strip = /<div role="tablist">.*?<\/div>/;
    const page = article(tabs(two));
    const { markdown } = clip(
      page.replace(
        strip,
        (shown) =>
          `${shown
            .replace('role="tablist"', 'role="tablist" hidden')
            .replaceAll(/>(One|Two)</g, ">$1, folded<")}${shown}`,
      ),
    );
    expect(markdown).toContain("**One**\n\nFirst in full");
    expect(markdown).toContain("**Two**\n\nSecond in full");
    expect(markdown).not.toContain("folded");
  });

  test("is only the words in its button", () => {
    const { markdown } = clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          {
            name: 'Two<script type="application/json">{"k":1}</script><style>.x{}</style>',
            body: example("Second"),
          },
        ]),
      ),
    );
    expect(markdown).toContain("**Two**\n\nSecond in full");
  });
});

describe("a tab whose words are in no element of their own", () => {
  const bare = [
    { name: "One", body: "First alternative." },
    { name: "Two", body: "Second alternative, <em>in short</em>." },
  ];
  // Without the box inside each panel, which would hold them.
  const page = tabs(bare).replaceAll(/<div>(\w+ alternative.*?)<\/div>/g, "$1");

  test("is kept, under its name", () => {
    const { markdown } = clip(article(page));
    expect(markdown).toContain(
      "**One**\n\nFirst alternative.\n\n**Two**\n\nSecond alternative, *in short*.",
    );
  });

  test("nor is what preparation wrote among them lost", () => {
    // The formula becomes an element of its own, made after the tabs were
    // marked, and Readability takes the panel's box from round it.
    const formula =
      '<math alttext="E = mc^2" display="inline"><mi>E</mi></math>';
    const { markdown } = clip(
      article(page.replace("Second alternative,", `Second, ${formula},`)),
    );
    expect(markdown).toContain("**Two**\n\nSecond, $E = mc^2$, *in short*.");
  });

  test("nor is a picture that is all the panel has", () => {
    // Readability puts a paragraph round it, and takes the panel away.
    const picture = '<img src="https://launch.example/two.png">';
    const { markdown } = clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          { name: "Two", body: picture },
        ]).replace(`<div>${picture}</div>`, picture),
      ),
    );
    expect(markdown).toContain(
      "**Two**\n\n![](https://launch.example/two.png)",
    );
  });

  test("does not cost the page its other tabs", () => {
    const others = tabs(
      [
        { name: "Three", body: example("Third") },
        { name: "Four", body: example("Fourth") },
      ],
      "u",
    );
    const { markdown } = clip(article(page + others));
    expect(markdown).toContain("Second alternative");
    expect(markdown).toContain("**Four**\n\nFourth in full");
  });
});

describe("a video that comes to nothing", () => {
  // A player filled in by script has no address a link can use.
  const player = '<video src="blob:https://launch.example/1"></video>';

  test("is not the open tab's content", () => {
    const page = article(
      tabs([
        { name: "Watch", body: player },
        { name: "Discussion", body: prose("Remark", 3) },
      ]),
    );
    expect(clip(page).markdown).toBe(clip(article("")).markdown);
  });

  test("does not leave a name with nothing under it", () => {
    const { markdown } = clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          { name: "Watch", body: player },
          { name: "Three", body: example("Third") },
        ]),
      ),
    );
    expect(markdown).toContain("**Three**\n\nThird in full");
    expect(markdown).not.toContain("**Watch**");
  });

  test("but one with a file is, and so is a chart that is the whole panel", () => {
    const { markdown } = clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          {
            name: "Watch",
            body: '<video src="https://launch.example/a.mp4"></video>',
          },
          { name: "Speed", body: chart("Seconds by effort") },
        ]),
      ),
    );
    expect(markdown).toContain(
      "**Watch**\n\n[Video](https://launch.example/a.mp4)",
    );
    expect(markdown).toMatch(/\*\*Speed\*\*\n\n\[Interactive figure\]/);
  });
});

for (const [name, attrs] of [
  ["a class", 'hidden class="d-none"'],
  [
    "its state",
    'hidden class="data-[state=inactive]:hidden" data-state="inactive"',
  ],
  ["its style", 'aria-hidden="true" style="display:none;visibility:hidden"'],
] as const) {
  test(`a panel closed twice over, by ${name} as well, is opened`, () => {
    const { markdown } = clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          {
            name: "Two",
            body: `${example("Second")}<picture><img src="https://launch.example/two.png"></picture>`,
            hide: attrs,
          },
        ]),
      ),
    );
    expect(markdown).toContain("**Two**\n\nSecond in full");
    expect(markdown).toContain("two.png");
  });
}

describe("the figures on screen, on a page with closed tabs", () => {
  const captioned = (what: string) =>
    `<figure><figcaption>${what} shows how often the work is right.</figcaption>${drawing}</figure><p>${sentence}</p>`;
  // The open tab's drawing has no paragraph with it, so it is not a chart that
  // can be described. A name written beside it before the figures were numbered
  // was one, and moved every number after it.
  const page = article(
    `${tabs([
      { name: "Speed", body: `${drawing}<div>Seconds, by effort.</div>` },
      { name: "Notes", body: `<h3>On the runs</h3>${example("Second")}` },
    ])}${captioned("Alpha")}${captioned("Beta")}`,
  );

  test("keep the numbers the extension gave them", () => {
    const { scriptFigures, markdown } = clip(page);
    expect(markdown).toContain("Second in full");
    expect(scriptFigures).toEqual([0, 1]);
  });

  test("so a picture goes to the chart it was taken of", () => {
    const { markdown } = clip(page, {
      snapshots: new Map([[1, "abcdef123456"]]),
    });
    expect(markdown).toContain("Second in full");
    const pictured = markdown
      .split("\n\n")
      .find((block) => block.includes("assets/abcdef123456"));
    expect(pictured).toContain("Beta shows");
  });

  test("keep them when a chart is hidden in a tab before them", () => {
    // Counted by the extension, and dropped as the tab is opened.
    const { markdown } = clip(
      page.replace(
        "<h3>On the runs</h3>",
        `<h3>On the runs</h3><div hidden>${chart("Never shown")}</div>`,
      ),
      { snapshots: new Map([[2, "abcdef123456"]]) },
    );
    expect(markdown).toContain("Second in full");
    expect(markdown).not.toContain("Never shown");
    const pictured = markdown
      .split("\n\n")
      .find((block) => block.includes("assets/abcdef123456"));
    expect(pictured).toContain("Beta shows");
  });

  test("keep a picture taken before its tab was closed", () => {
    // The reader turned to another tab while Clip was taking pictures.
    const { markdown, scriptFigures, snapshots } = clip(
      article(
        tabs([
          { name: "One", body: example("First") },
          { name: "Speed", body: chart("Seconds by effort") },
        ]),
      ),
      { snapshots: new Map([[0, "abcdef123456"]]) },
    );
    expect(markdown).toContain("./assets/abcdef123456.webp");
    // Listed, or the picture the article shows would not be saved with it.
    expect(snapshots).toEqual(["abcdef123456"]);
    expect(scriptFigures).toEqual([]);
  });

  test("are offered whatever a page's own attributes say", () => {
    const { scriptFigures } = clip(
      article(`<div data-tiro-tab="closed-0-1">${captioned("Alpha")}</div>`),
    );
    expect(scriptFigures).toEqual([0]);
  });
});

describe("a page Readability would read differently for its tabs", () => {
  test("is clipped as it stands when the tabs are not the article's", () => {
    // Beside the article, in a box Readability drops: long enough to be
    // chosen instead of it if its closed tabs were simply opened first.
    const rail = `<div class="rail">${tabs([
      { name: "Popular", body: "<ul><li><a href='/a'>One</a></li></ul>" },
      { name: "Discussion", body: prose("Remark", 30) },
    ])}</div>`;
    const { markdown } = clip(`${article("")}${rail}`);
    expect(markdown).toBe(clip(article("")).markdown);
    expect(markdown).toContain("Closing 3.");
    expect(markdown).not.toContain("Remark");
  });

  test("is clipped as it stands when the open tab came to nothing", () => {
    // What a reader is shown is a button, which no article keeps. What is
    // behind the other tab is then no more of the article than it is.
    const page = article(
      tabs([
        { name: "Join", body: "<button>Sign in to comment</button>" },
        { name: "Discussion", body: prose("Remark", 3) },
      ]),
    );
    const { markdown } = clip(page);
    expect(markdown).toBe(clip(article("")).markdown);
  });

  test("is clipped as it stands when a tab would cost it its lead", () => {
    // The dek and the lead picture sit in a header beside the body and are
    // put back (ADR 0052), unless the article holds the picture already. A
    // closed tab repeating it is no sign that the header was kept.
    const src = "https://launch.example/media/cover/original.jpg";
    const dek = "What changed in the model, and why it took a year to get here";
    const window = new Window({ url: PAGE });
    window.document.head.innerHTML = `<title>The New Model</title><meta name="description" content="${dek}"><meta property="og:image" content="${src}">`;
    const body = (closed: string) =>
      `<main><article><header><h1>The New Model</h1><p>${dek}</p><figure><img src="${src}" width="960" height="540" alt=""></figure></header><div><section>${prose("Opening", 12)}${tabs(
        [
          { name: "One", body: example("First") },
          { name: "Two", body: closed },
        ],
      )}${prose("Closing", 12)}</section></div></article></main>`;
    const clipOf = (html: string) => {
      window.document.body.innerHTML = html;
      return clipPage(window.document as unknown as Document, PAGE);
    };
    expect(clipOf(body(example("Second"))).markdown).toStartWith(dek);
    expect(clipOf(body(example("Second"))).markdown).toContain("Second in");
    const repeats = clipOf(body(`<img src="${src}">${example("Second")}`));
    expect(repeats.markdown).toStartWith(dek);
    expect(repeats.markdown).not.toContain("Second in full");
  });

  test("begins with the lead it reports, when only a closed tab has math", () => {
    // An article with math is converted with its literal dollars escaped, and
    // a repair looks for the lead at the start of the body (ADR 0053).
    const dek = "It costs $5 for a million tokens in and $25 for a million out";
    const formula =
      '<p>Where <math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">x^2</annotation></semantics></math> is the score.</p>';
    const window = new Window({ url: PAGE });
    window.document.head.innerHTML = `<title>The New Model</title><meta name="description" content="${dek}">`;
    window.document.body.innerHTML = `<main><article><header><h1>The New Model</h1><p>${dek}</p></header><div><section>${prose("Opening", 12)}${tabs(
      [
        { name: "One", body: example("First") },
        { name: "Two", body: `${example("Second")}${formula}` },
      ],
    )}${prose("Closing", 12)}</section></div></article></main>`;
    const { markdown, hasMath, lead } = clipPage(
      window.document as unknown as Document,
      PAGE,
    );
    expect(hasMath).toBe(true);
    expect(markdown).toContain("Second in full");
    expect(lead).toContain("\\$5 for a million");
    expect(markdown).toStartWith(lead ?? "");
  });

  test("the second clip is refused when it lost, gained or moved anything", () => {
    const doc = docFrom("");
    const open = '<p data-tiro-tab="open-0-0">Shown.</p>';
    const closed = '<p data-tiro-tab="closed-0-1">Opened.</p>';
    const was = "<p>Before.</p><p>Shown.</p><img src='a.png'>";
    const img = "<img src='a.png'>";
    const now = (html: string) => addsOnlyTabs(doc, was, html);
    expect(now(`<p>Before.</p>${open}${closed}${img}`)).toBe(true);
    expect(now(`${open}${closed}${img}`)).toBe(false);
    expect(now(`<p>Before.</p>${open}${closed}`)).toBe(false);
    expect(now(`<p>Before.</p>${open}${closed}${img}<p>Sidebar.</p>`)).toBe(
      false,
    );
    expect(now(`${open}${closed}<p>Before.</p>${img}`)).toBe(false);
    // Nothing opened survived, so there is nothing to take from it.
    expect(now(`<p>Before.</p>${open}${img}`)).toBe(false);
    const nothing = '<div data-tiro-tab="closed-0-1"><p> </p></div>';
    expect(now(`<p>Before.</p>${open}${nothing}${img}`)).toBe(false);
  });

  test("and when it kept a tab whose open neighbour the article dropped", () => {
    const doc = docFrom("");
    const closed = '<p data-tiro-tab="closed-1-1">Opened.</p>';
    const other = '<p data-tiro-tab="open-0-0">Shown.</p>';
    expect(addsOnlyTabs(doc, "<p>Shown.</p>", `${other}${closed}`)).toBe(false);
    expect(
      addsOnlyTabs(
        doc,
        "<p>Shown.</p>",
        `<p data-tiro-tab="open-1-0">Shown.</p>${closed}`,
      ),
    ).toBe(true);
    // A box with nothing left in it is not something of the open tab.
    expect(
      addsOnlyTabs(
        doc,
        "<p>Before.</p>",
        `<p>Before.</p><div data-tiro-tab="open-1-0"></div>${closed}`,
      ),
    ).toBe(false);
  });
});

describe("a tab's name in the article Readability returned", () => {
  const doc = docFrom("");
  const names = new Map([
    ["0-0", "One"],
    ["0-1", "Two"],
  ]);
  const named = (html: string) => nameTabs(html, names, doc);

  test("goes above what cannot hold a paragraph", () => {
    expect(
      named(
        '<p data-tiro-tab="open-0-0">Shown.</p><ul data-tiro-tab="closed-0-1"><li data-tiro-tab="closed-0-1">Opened.</li></ul>',
      ),
    ).toBe(
      "<p><strong>One</strong></p><p>Shown.</p><p><strong>Two</strong></p><ul><li>Opened.</li></ul>",
    );
  });

  test("goes above a paragraph Readability put round bare words", () => {
    expect(
      named(
        '<div data-tiro-tab="open-0-0">Shown.</div><p><span data-tiro-tab="closed-0-1">Opened.</span></p>',
      ),
    ).toBe(
      "<div><p><strong>One</strong></p>Shown.</div><p><strong>Two</strong></p><p><span>Opened.</span></p>",
    );
  });

  // Readability can take away the box a tab came in, and leave its blocks
  // among the others.
  const open = '<p data-tiro-tab="open-0-0">Shown.</p>';
  const closed = 'data-tiro-tab="closed-0-1"';

  test("is not written over a heading that says it, box or no box", () => {
    const tab = `<h3 ${closed}>Two</h3><p ${closed}>Opened.</p>`;
    for (const html of [tab, `<section ${closed}>${tab}</section>`]) {
      expect(named(open + html)).not.toContain("<strong>Two</strong>");
    }
  });

  test("is written over what comes before that heading, box or no box", () => {
    const tab = `<p ${closed}>First of all.</p><h3 ${closed}>Two</h3>`;
    expect(named(open + tab)).toContain(
      "<p><strong>Two</strong></p><p>First of all.</p><h3>Two</h3>",
    );
    for (const lead of ["First of all.", "<p>First of all.</p>"]) {
      expect(
        named(
          `${open}<section ${closed}>${lead}<h3 ${closed}>Two</h3></section>`,
        ),
      ).toContain(
        `<section><p><strong>Two</strong></p>${lead}<h3>Two</h3></section>`,
      );
    }
  });

  test("is not written where nothing opened was kept", () => {
    expect(
      named(
        '<p data-tiro-tab="open-0-0">Shown.</p><div data-tiro-tab="closed-0-1"> </div>',
      ),
    ).toBe("<p>Shown.</p><div> </div>");
  });
});

test("a list of panels is named inside its items", () => {
  // Apple's shape: each panel is an <li>, and a paragraph between two of them
  // would end the list.
  const panel = (i: number, text: string) =>
    `<li role="tabpanel" aria-labelledby="t${i}" ${i === 0 ? "" : 'aria-hidden="true"'}><div>${example(text)}</div></li>`;
  const { markdown } = clip(
    article(
      `<div role="tablist"><button role="tab" id="t0">One</button><button role="tab" id="t1">Two</button></div><ul>${panel(0, "First")}${panel(1, "Second")}</ul>`,
    ),
  );
  expect(markdown).toMatch(/^- {3}\*\*One\*\*\n\s*First in full/m);
  expect(markdown).toMatch(/^- {3}\*\*Two\*\*\n\s*Second in full/m);
});

test("a page's own marker is not taken for one of these", () => {
  const { markdown } = clip(
    article(
      `<p data-tiro-tab="closed-0-1">Written by the page. ${sentence}</p>${tabs(
        [
          { name: "One", body: example("First") },
          { name: "Two", body: example("Second") },
        ],
      )}`,
    ),
  );
  expect(markdown).toContain("Written by the page.");
  expect(markdown).toContain("Second in full");
});
