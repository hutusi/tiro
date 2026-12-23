import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { clipPage } from "../../src/clip-page.ts";
import { videosAsPostersIn } from "../../src/dom/videos.ts";
import { htmlToMarkdown } from "../../src/markdown.ts";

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
