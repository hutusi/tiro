import { describe, expect, test } from "bun:test";
import { Readability } from "@mozilla/readability";
import { splitBlocks } from "@tiro/shared";
import { Window } from "happy-dom";
import { prepareForClipping } from "../../src/dom-prepare.ts";
import { htmlToMarkdown } from "../../src/markdown.ts";
import { prepare } from "../helpers.ts";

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
