import { describe, expect, test } from "bun:test";
import { Readability } from "@mozilla/readability";
import { Window } from "happy-dom";
import { clipPage } from "../../src/clip-page.ts";
import { foldFiguresIn } from "../../src/dom/figures.ts";
import { keepMediaBoxesThroughCleanup } from "../../src/dom/media-boxes.ts";
import { prepareForClipping } from "../../src/dom-prepare.ts";
import { htmlToMarkdown } from "../../src/markdown.ts";
import { prepare } from "../helpers.ts";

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
