import { describe, expect, test } from "bun:test";
import {
  parseArticle,
  parseCollection,
  parseSite,
  slugForUrl,
  stringifyCollection,
} from "@tiro/shared";
import { messages } from "../src/i18n.ts";
import type { CollectionMessage } from "../src/messages.ts";
import {
  type Effect,
  NOW,
  openPopup,
  type PopupHandle,
  pageClip,
} from "./popup-harness.ts";

/** The popup as a whole, through what a reader sees and what it does outside
 * itself. What each state looks like in detail is the view tests' business. */

const m = messages("en");
const URL_ = "https://example.com/story";
const SLUG = await slugForUrl(URL_);
const INDEX = `articles/${SLUG}/index.md`;
const SITE = `sites/${SLUG}/index.md`;
const EARLIER = "2026-11-20T12:00:00.000Z";

const PUT = `github PUT /contents/${INDEX}`;
const READ = `github GET /contents/${INDEX}`;
const MOVE_HEAD = "github PATCH /git/refs/heads/main";

function article(body = "The body.\n", title = "A story"): string {
  return `---
url: ${URL_}
title: ${title}
title_zh: 一个故事
domain: example.com
clipped_at: ${EARLIER}
tiro:
  schema: 1
  processed_at: ${EARLIER}
---

${body}`;
}

/** The last message to the worker. */
function lastSent(popup: PopupHandle): Effect | undefined {
  return popup.effects.filter(({ name }) => name.startsWith("send")).at(-1);
}

function collection(title: string, items: string[] = []): string {
  return stringifyCollection(
    {
      title,
      items: items.map((slug) => ({ slug })),
      tiro: { schema: 1 },
    },
    "",
  );
}

/** A body that beats an ordinary page's, whenever it may still arrive. */
const theDocument = pageClip({ title: "The document", markdownSource: true });

const clippedBefore = { clipped: { [SLUG]: EARLIER } };

describe("opening", () => {
  test("reads an ordinary page and offers to clip it", async () => {
    const popup = await openPopup();
    expect(popup.names()).toEqual([
      "connect tiro-popup",
      "tabs.query",
      "action.setBadgeText",
      "action.setTitle",
      "listen",
      "inject readTiroMarker",
      "inject setSnapshotRequest",
      "inject clipper.js",
    ]);
    expect(popup.text("label")).toBe(m.labelReady);
    expect(popup.text("article-title")).toBe("A story");
    expect(popup.text("clip")).toBe(m.clipButton);
    expect(popup.shows("collections")).toBe(false);
    expect(popup.github.requests).toEqual([]);
  });

  test("clears what a clip lost on this tab left on the toolbar", async () => {
    const { effects } = await openPopup();
    const said = effects.filter(({ name }) => name.startsWith("action."));
    expect(said.map(({ detail }) => detail)).toEqual(["", "Clip to Tiro"]);
  });

  test("shows it is reading until the clipper reports", async () => {
    const popup = await openPopup({ clip: null });
    expect(popup.text("label")).toBe(m.labelReading);
    expect(popup.shows("loading")).toBe(true);
    await popup.receive({});
    expect(popup.shows("loading")).toBe(false);
    expect(popup.text("label")).toBe(m.labelReady);
  });

  test("says so when the clipper never reports, and only then", async () => {
    const silent = await openPopup({ clip: null });
    await silent.advance(9_999);
    expect(silent.text("label")).toBe(m.labelReading);
    await silent.advance(1);
    expect(silent.text("message")).toBe(m.noClipResult);

    const popup = await openPopup();
    await popup.press("clip");
    await popup.advance(10_000);
    expect(popup.text("label")).toBe(m.labelSaved);
  });

  test("says why a page cannot be read", async () => {
    const popup = await openPopup({
      fail: { "inject clipper.js": "no access" },
    });
    expect(popup.text("message")).toBe(m.cannotRead("Error: no access"));
  });

  test("leaves a page alone that is not on the web", async () => {
    const popup = await openPopup({ url: "chrome://extensions" });
    expect(popup.text("message")).toBe(m.cannotClip);
    expect(popup.names("listen")).toEqual([]);
    expect(popup.names("inject")).toEqual([]);
  });

  test("without a vault, previews the page and asks for the settings", async () => {
    const popup = await openPopup({ configured: false });
    expect(popup.text("message")).toBe(m.settingsFirst);
    expect(popup.text("article-title")).toBe("A story");
    expect(popup.shows("site-offer")).toBe(false);
    // Neither the worker's port nor the check for a Tiro page.
    expect(popup.names("connect")).toEqual([]);
    expect(popup.names("inject readTiroMarker")).toEqual([]);
    await popup.press("options");
    expect(popup.names().at(-1)).toBe("openOptionsPage");
  });

  test("speaks the reader's language", async () => {
    const popup = await openPopup({ language: "zh" });
    expect(popup.text("clip")).toBe(messages("zh").clipButton);
  });
});

describe("the disclosure", () => {
  test("nothing is read before it is accepted", async () => {
    const popup = await openPopup({ disclosed: false });
    expect(popup.shows("disclosure")).toBe(true);
    expect(popup.shows("clip")).toBe(false);
    expect(popup.names("inject")).toEqual([]);
    expect(popup.names("permissions")).toEqual([]);
    expect(popup.github.requests).toEqual([]);

    await popup.press("accept");
    expect(popup.names("press accept").slice(0, 3)).toEqual([
      "press accept",
      "storage.set tiroDisclosure",
      "inject readTiroMarker",
    ]);
    expect(popup.shows("disclosure")).toBe(false);
    expect(popup.text("label")).toBe(m.labelReady);
  });
});

describe("whose clip result is taken", () => {
  test("not one from another tab", async () => {
    const popup = await openPopup({ clip: null });
    await popup.receive({}, { tabId: 8 });
    expect(popup.text("label")).toBe(m.labelReading);
  });

  test("not one that arrives before the page is known to be ordinary", async () => {
    const popup = await openPopup({ clip: null, disclosed: false });
    const release = popup.hold("inject readTiroMarker");
    await popup.press("accept");
    await popup.receive({});
    expect(popup.shows("preview")).toBe(false);
    await release();
    expect(popup.shows("preview")).toBe(false);
    await popup.receive({});
    expect(popup.shows("preview")).toBe(true);
  });

  test("not one of another page, which leaves the one on screen", async () => {
    const popup = await openPopup({ clip: null });
    const other = pageClip({ url: "https://example.com/other", title: "No" });
    await popup.receive({ payload: other });
    expect(popup.shows("preview")).toBe(false);
    // An answer about this page still counts, whichever came first.
    await popup.receive({});
    expect(popup.text("article-title")).toBe("A story");
    await popup.receive({ payload: { ...other, markdownSource: true } });
    expect(popup.text("article-title")).toBe("A story");
    expect(popup.offers("clip")).toBe(true);
  });

  test("one of this page, whatever it did to its own address", async () => {
    const popup = await openPopup({
      url: "https://example.com/story/?utm_source=feed",
      clip: pageClip({ url: "https://example.com/story#part-2" }),
    });
    expect(popup.offers("clip")).toBe(true);
  });

  test("not one answering a capture this popup did not ask for", async () => {
    const popup = await openPopup({ clip: null });
    await popup.receive({ requestId: "someone-else" });
    expect(popup.text("label")).toBe(m.labelReading);
  });

  test("a better one replaces the body on screen, until Clip is pressed", async () => {
    const popup = await openPopup();
    // An equal does not replace it; the document itself does.
    await popup.receive({ payload: pageClip({ title: "Read again" }) });
    expect(popup.text("article-title")).toBe("A story");

    const release = popup.hold(READ);
    popup.pressNow("clip");
    await popup.receive({ payload: theDocument });
    expect(popup.text("article-title")).toBe("A story");
    expect(popup.offers("clip")).toBe(false);
    await popup.force("clip");
    await release();
    expect(popup.names().filter((name) => name === PUT)).toHaveLength(1);
    await popup.receive({ payload: theDocument });
    expect(popup.text("label")).toBe(m.labelSaved);
    const saved = parseArticle(popup.github.files().get(INDEX) ?? "");
    expect(saved.frontmatter.title).toBe("A story");

    const unpressed = await openPopup();
    await unpressed.receive({ payload: theDocument });
    expect(unpressed.text("article-title")).toBe("The document");
  });
});

describe("Clip", () => {
  test("a body that arrived mid-commit leaves nothing for a retry to take", async () => {
    const popup = await openPopup({ fail: { [PUT]: 500 } });
    const release = popup.hold(PUT);
    popup.pressNow("clip");
    await popup.receive({ payload: theDocument, clipperCommit: "other" });
    await release();
    expect(popup.text("label")).toBe(m.labelFailed);
    delete popup.fail[PUT];
    await popup.press("clip");
    const { frontmatter } = parseArticle(popup.github.files().get(INDEX) ?? "");
    expect(frontmatter.title).toBe("A story");
    expect(frontmatter.tiro.clipper_commit).toBe("clipper-build");
  });

  test("commits the article, then records it, then reads the collections", async () => {
    const popup = await openPopup({
      vault: { "collections/reading.md": collection("Reading", [SLUG]) },
    });
    await popup.press("clip");
    expect(popup.names("press clip")).toEqual([
      "press clip",
      "connect tiro-clip",
      "port tiro-clip committing",
      "port tiro-clip committing",
      READ,
      PUT,
      "port tiro-clip done",
      "disconnect tiro-clip",
      "storage.set tiroClipHistory",
      "github GET /git/ref/heads/main",
      "github GET /contents/collections",
      "github GET /contents/collections/reading.md",
    ]);
    expect(popup.text("label")).toBe(m.labelSaved);
    expect(popup.element("open").getAttribute("href")).toBe(
      `https://tiro.example/articles/${SLUG}/`,
    );
    expect(popup.element("view").getAttribute("href")).toContain(INDEX);
    expect(popup.rows()).toEqual([
      ["Favorites", false],
      ["Reading", true],
    ]);
    const { frontmatter } = parseArticle(popup.github.files().get(INDEX) ?? "");
    expect(frontmatter.clipped_at).toBe(NOW);
    expect(frontmatter.excerpt).toBe("What it is about.");
    // The clipper read this body, so its build is the one named.
    expect(frontmatter.tiro.clipper_commit).toBe("clipper-build");
    expect(frontmatter.tiro.clipper_version).toBe("9.9.9");
  });

  test("offers a page clipped before again, with where it is", async () => {
    const popup = await openPopup({
      ...clippedBefore,
      vault: { [INDEX]: article() },
    });
    expect(popup.text("clip")).toBe(m.reclipButton);
    expect(popup.shows("open")).toBe(true);
    expect(popup.shows("remove-offer")).toBe(true);
    await popup.press("clip");
    expect(popup.text("label")).toBe(m.labelUpdated);
  });

  test("a failure says why and can be tried again", async () => {
    const popup = await openPopup({ fail: { [PUT]: 401 } });
    await popup.press("clip");
    expect(popup.text("label")).toBe(m.labelFailed);
    expect(popup.shows("message")).toBe(true);
    expect(popup.errors).toEqual(["clip failed:"]);
    expect(popup.storage.data.tiroClipHistory).toBeUndefined();
    // The worker is told only once the popup has outlived the failure.
    expect(popup.names("press clip")).not.toContain("disconnect tiro-clip");
    await popup.advance(1000);
    expect(popup.names().slice(-2)).toEqual([
      "port tiro-clip done",
      "disconnect tiro-clip",
    ]);

    delete popup.fail[PUT];
    await popup.press("clip");
    expect(popup.text("label")).toBe(m.labelSaved);
  });

  test("losing the local record does not call a saved clip failed", async () => {
    const popup = await openPopup({
      clipped: { "example-com-other-00000000": NOW },
      fail: { "storage.set tiroClipHistory": "quota" },
    });
    await popup.press("clip");
    expect(popup.text("label")).toBe(m.labelSaved);
    expect(popup.shows("collections")).toBe(true);
    expect(popup.storage.data.tiroClipHistory).toEqual({
      "o/r#main::example-com-other-00000000": NOW,
    });
  });

  test("tells the worker it is still going while it runs", async () => {
    const popup = await openPopup();
    const release = popup.hold(PUT);
    popup.pressNow("clip");
    await popup.advance(20_000);
    const beats = popup.names("press clip").filter((n) => n.startsWith("port"));
    expect(beats).toHaveLength(4);
    await release();
    await popup.advance(60_000);
    expect(popup.names().at(-1)).not.toStartWith("port");
  });

  test("an empty body is never committed, whatever pressed it", async () => {
    const popup = await openPopup({ clip: pageClip({ markdown: " \n" }) });
    expect(popup.text("message")).toBe(m.nothingToClipSite);
    await popup.force("clip");
    expect(popup.github.requests).toEqual([]);
  });

  test("a PDF is committed as a stub, saying nothing of a body", async () => {
    const popup = await openPopup({
      url: "https://example.com/paper.pdf",
      clip: pageClip({
        url: "https://example.com/paper.pdf",
        title: "paper.pdf",
        markdown: "viewer shell",
        pdfViewer: true,
      }),
    });
    expect(popup.shows("preview")).toBe(false);
    expect(popup.shows("site-offer")).toBe(false);
    await popup.press("clip");
    const [text] = [...popup.github.files().values()];
    const { frontmatter, body } = parseArticle(text ?? "");
    expect(body.trim()).toBe("");
    expect(frontmatter.tiro.source_media).toBe("pdf");
    expect(frontmatter.excerpt).toBeUndefined();
    expect(frontmatter.author).toBeUndefined();
  });
});

describe("a document read from its publisher", () => {
  const DOC = "https://github.com/a/b/blob/main/README.md";
  const RAW = "https://raw.githubusercontent.com/a/b/main/README.md";
  const ORIGIN = "https://raw.githubusercontent.com/*";
  const text = m.fetchSources.github;
  const rendered = pageClip({ url: DOC, title: "Rendered" });
  const web = { [RAW]: `# The document\n\n${"Some words. ".repeat(80)}\n` };

  test("is fetched at once when that is already allowed", async () => {
    const popup = await openPopup({
      url: DOC,
      web,
      held: [ORIGIN],
      clip: rendered,
    });
    expect(popup.names("permissions")).toEqual([
      "permissions.contains",
      `fetch ${RAW}`,
    ]);
    expect(popup.text("article-title")).toBe("The document");
    await popup.press("clip");
    const [saved] = [...popup.github.files().values()];
    // Fetched and converted here, so the popup's own build is named.
    expect(parseArticle(saved ?? "").frontmatter.tiro.clipper_commit).toBe(
      "popup-build",
    );
  });

  test("is offered otherwise, and the rendering is not clippable", async () => {
    const popup = await openPopup({ url: DOC, web, clip: rendered });
    expect(popup.text("source-fetch")).toBe(text.button);
    expect(popup.offers("clip")).toBe(false);
    expect(popup.names("fetch")).toEqual([]);
    await popup.force("clip");
    expect(popup.github.requests).toEqual([]);
  });

  // An earlier popup's clipper can answer while this one is still starting,
  // and this one's own may then never answer to put the screen right.
  for (const [when, step] of [
    ["the clip record", "storage.get tiroClipHistory"],
    ["the permission", "permissions.contains"],
  ] as const) {
    test(`a late rendering does not open Clip while ${when} is looked up`, async () => {
      const popup = await openPopup({
        url: DOC,
        web,
        clip: null,
        disclosed: false,
      });
      const release = popup.hold(step);
      await popup.press("accept");
      await popup.receive({ payload: rendered });
      expect(popup.offers("clip")).toBe(false);
      await release();
      expect(popup.offers("clip")).toBe(false);
      expect(popup.offers("source-fetch")).toBe(true);
      await popup.force("clip");
      expect(popup.github.requests).toEqual([]);
    });
  }

  // The tab can go on to another page after the popup opened on it: a link
  // followed a moment before, whose page had not come yet.
  for (const [from, url] of [
    ["the repository", "https://github.com/a/b"],
    ["the file itself", RAW],
  ] as const) {
    test(`a tab that moved to the rendering from ${from} is not clipped`, async () => {
      const popup = await openPopup({ url, clip: rendered });
      expect(popup.shows("preview")).toBe(false);
      expect(popup.text("message")).toBe(m.tabMoved);
      expect(popup.offers("clip")).toBe(false);
      await popup.force("clip");
      await popup.advance(10_000);
      expect(popup.text("message")).toBe(m.tabMoved);
      expect(popup.github.requests).toEqual([]);
    });
  }

  test("asks within the click itself, and once", async () => {
    const popup = await openPopup({
      url: DOC,
      web,
      clip: rendered,
      grant: true,
    });
    const release = popup.hold("permissions.request");
    popup.pressNow("source-fetch");
    // No turn of the event loop between the two: Chrome refuses a request
    // made after the user's gesture has been spent.
    expect(popup.names("press source-fetch")).toEqual([
      "press source-fetch",
      "permissions.request",
    ]);
    expect(popup.shows("source-fetch")).toBe(false);
    await popup.force("source-fetch");
    await release();
    expect(
      popup.names().filter((name) => name === "permissions.request"),
    ).toHaveLength(1);
    expect(popup.text("article-title")).toBe("The document");
    expect(popup.shows("clip")).toBe(true);
  });

  test("a refusal says so and can be reconsidered", async () => {
    const popup = await openPopup({ url: DOC, web, clip: rendered });
    await popup.press("source-fetch");
    expect(popup.text("note")).toBe(text.denied);
    expect(popup.shows("source-fetch")).toBe(true);
    expect(popup.names("fetch")).toEqual([]);
  });

  test("a failed fetch says so, and a retry forgets it said so", async () => {
    const popup = await openPopup({
      url: DOC,
      web,
      clip: rendered,
      grant: true,
      fail: { [`fetch ${RAW}`]: "offline" },
    });
    await popup.press("source-fetch");
    expect(popup.text("note")).toBe(text.failed("Error: offline"));
    delete popup.fail[`fetch ${RAW}`];
    await popup.press("source-fetch");
    expect(popup.shows("note")).toBe(false);
    expect(popup.text("article-title")).toBe("The document");
  });

  describe("from arXiv", () => {
    const ABS = "https://arxiv.org/abs/2404.19756";
    const HTML = "https://arxiv.org/html/2404.19756";
    const paper = `<!doctype html><html><head><title>KAN</title></head><body>
<div class="ltx_page_logo">arXiv:2404.19756v1 [cs.LG] 30 Apr 2024</div>
<article class="ltx_document">
<h1 class="ltx_title ltx_title_document">The full paper</h1>
<section class="ltx_section"><p class="ltx_p">${"Body sentence. ".repeat(60)}</p>
</section></article></body></html>`;
    const abstract = `<!doctype html><html><head>
<meta name="citation_title" content="The abstract page">
<meta name="citation_author" content="Liu, Ziming">
</head><body><div id="abs">
<blockquote class="abstract">${"Abstract sentence. ".repeat(30)}</blockquote>
</div></body></html>`;
    const held = ["https://arxiv.org/*"];

    test("the full text is read, and the tab not at all", async () => {
      const popup = await openPopup({
        url: ABS,
        held,
        web: { [ABS]: abstract, [HTML]: paper },
      });
      expect(popup.text("notice")).toBe(m.fetchSources.arxiv.notice);
      expect(popup.names("inject clipper.js")).toEqual([]);
      await popup.press("clip");
      const [saved] = [...popup.github.files().values()];
      expect(saved).toContain("Body sentence.");
    });

    test("with only an abstract to fetch, the tab is asked too", async () => {
      const popup = await openPopup({
        url: ABS,
        held,
        web: { [ABS]: abstract },
        clip: null,
      });
      expect(popup.text("note")).toBe(m.fetchSources.arxiv.partial);
      expect(popup.names("inject clipper.js")).toEqual(["inject clipper.js"]);
      // Neither is the paper until both have been heard from.
      expect(popup.offers("clip")).toBe(false);
      await popup.receive({
        payload: pageClip({ url: ABS, title: "Full", latexmlFullText: true }),
      });
      expect(popup.text("article-title")).toBe("Full");
      expect(popup.shows("note")).toBe(false);
      await popup.press("clip");
      expect(popup.text("label")).toBe(m.labelSaved);
    });
  });

  for (const order of [
    ["v1", "v2"],
    ["v2", "v1"],
  ]) {
    test(`only the arXiv revision in the tab is taken: ${order.join(", then ")}`, async () => {
      const at = (v: string) => `https://arxiv.org/html/2404.19756${v}`;
      const popup = await openPopup({ url: at("v2"), clip: null });
      for (const v of order) {
        await popup.receive({
          payload: pageClip({ url: at(v), title: v, latexmlFullText: true }),
        });
      }
      expect(popup.text("article-title")).toBe("v2");
      await popup.press("clip");
      const [saved] = [...popup.github.files().values()];
      expect(parseArticle(saved ?? "").frontmatter.tiro.source_url).toBe(
        at("v2"),
      );
    });
  }

  test("declining leaves an arXiv abstract page clippable", async () => {
    const paper = "https://arxiv.org/abs/2404.19756";
    const popup = await openPopup({
      url: paper,
      clip: pageClip({ url: paper }),
    });
    expect(popup.shows("source-fetch")).toBe(true);
    expect(popup.offers("clip")).toBe(false);
    await popup.press("source-fetch");
    expect(popup.text("note")).toBe(m.fetchSources.arxiv.denied);
    expect(popup.shows("source-fetch")).toBe(false);
    await popup.press("clip");
    expect(popup.text("label")).toBe(m.labelSaved);
  });

  test("an arXiv PDF waits for the paper rather than being stubbed", async () => {
    const paper = "https://arxiv.org/pdf/2404.19756";
    const popup = await openPopup({
      url: paper,
      clip: pageClip({ url: paper, pdfViewer: true }),
    });
    expect(popup.text("message")).toBe(m.fetchSources.arxiv.offer);
    expect(popup.offers("clip")).toBe(false);
    await popup.press("source-fetch");
    // No preview card to carry a note, so the outcome takes the message line.
    expect(popup.text("message")).toBe(m.fetchSources.arxiv.denied);
    await popup.force("clip");
    expect(popup.github.requests).toEqual([]);
  });
});

describe("pictures of drawn figures", () => {
  const drawn = pageClip({ scriptFigures: [0, 1] });
  const pictures = (popup: { github: { files(): Map<string, string> } }) =>
    [...popup.github.files().keys()].filter((path) => path.endsWith(".webp"));

  test("Clip takes them, then commits the page read again with them in", async () => {
    const popup = await openPopup({ clip: drawn });
    expect(popup.shows("pictures-row")).toBe(true);
    const release = popup.hold("inject beginCapture");
    popup.pressNow("clip");
    expect(popup.text("label")).toBe(m.labelCapturing);
    expect(popup.focused()).toBe("capture-stop");
    await release();
    await popup.advance(5_000);
    expect(popup.text("label")).toBe(m.labelSaved);

    const names = popup.names("press clip");
    const order = [
      "port tiro-clip capturing",
      "inject beginCapture",
      "tabs.captureVisibleTab",
      "inject endCapture",
      "inject setSnapshotRequest",
      "inject clipper.js",
      "port tiro-clip committing",
      "github POST /git/blobs",
      MOVE_HEAD,
      "storage.set tiroClipHistory",
    ].map((name) => names.indexOf(name));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));

    const saved = popup.github.files().get(INDEX) ?? "";
    expect(pictures(popup)).toHaveLength(2);
    for (const path of pictures(popup)) {
      expect(saved).toContain(`./assets/${path.split("/").at(-1)}`);
    }
    expect(popup.element("pictures-list").children).toHaveLength(2);
    popup.leave();
    expect(
      popup.names().filter((name) => name === "revokeObjectURL"),
    ).toHaveLength(2);
  });

  test("Stop clips with the ones taken", async () => {
    const popup = await openPopup({ clip: drawn });
    const release = popup.hold("tabs.captureVisibleTab");
    popup.pressNow("clip");
    await popup.settle();
    await popup.press("capture-stop");
    expect(popup.text("progress-caption")).toBe(m.captureStopping);
    await release();
    await popup.advance(5_000);
    expect(popup.text("label")).toBe(m.labelSaved);
    expect(pictures(popup)).toHaveLength(1);
  });

  test("a clip that does not come back leaves the links", async () => {
    const popup = await openPopup({ clip: drawn });
    popup.pressNow("clip");
    popup.page.clip = null;
    await popup.settle();
    await popup.advance(1_000);
    expect(popup.text("label")).toBe(m.labelCapturing);
    await popup.advance(10_000);
    expect(popup.text("label")).toBe(m.labelSaved);
    expect(pictures(popup)).toEqual([]);
    expect(popup.shows("captured")).toBe(true);
  });

  test("a page that moved to another document is not taken for this one", async () => {
    const popup = await openPopup({ clip: drawn });
    popup.pressNow("clip");
    popup.page.documentId = "document-2";
    await popup.settle();
    await popup.advance(5_000);
    expect(popup.text("label")).toBe(m.labelSaved);
    expect(pictures(popup)).toEqual([]);
  });

  test("another popup's answer is not taken for this capture's", async () => {
    const popup = await openPopup({ clip: drawn });
    const release = popup.hold("inject setSnapshotRequest");
    popup.pressNow("clip");
    await popup.settle();
    await popup.advance(1_000);
    expect(popup.text("progress-caption")).toBe(m.capturePlacing);
    await popup.receive({ requestId: "someone-else" });
    await release();
    expect(popup.text("label")).toBe(m.labelSaved);
    expect(pictures(popup)).toHaveLength(2);
  });

  test("a failed commit is retried with the same pictures", async () => {
    const popup = await openPopup({
      clip: drawn,
      fail: { [MOVE_HEAD]: 500 },
    });
    await popup.press("clip");
    await popup.advance(5_000);
    expect(popup.text("label")).toBe(m.labelFailed);
    // Nor may a body arriving meanwhile replace the one that has them.
    await popup.receive({ payload: theDocument, clipperCommit: "other" });
    expect(popup.text("article-title")).toBe("A story");
    const taken = () =>
      popup.names().filter((name) => name === "tabs.captureVisibleTab").length;
    const before = taken();
    delete popup.fail[MOVE_HEAD];
    await popup.press("clip");
    expect(popup.text("label")).toBe(m.labelSaved);
    expect(taken()).toBe(before);
    expect(pictures(popup)).toHaveLength(2);
    expect(
      parseArticle(popup.github.files().get(INDEX) ?? "").frontmatter.tiro
        .clipper_commit,
    ).toBe("clipper-build");
  });

  test("the box unticked keeps the links, and is remembered", async () => {
    const popup = await openPopup({ clip: drawn });
    await popup.tick("pictures", false);
    expect(popup.storage.data.tiroCapturePictures).toBe(false);
    await popup.press("clip");
    expect(popup.names("inject beginCapture")).toEqual([]);
    expect(popup.text("label")).toBe(m.labelSaved);

    const next = await openPopup({
      clip: drawn,
      storage: { tiroCapturePictures: false },
    });
    expect((next.element("pictures") as HTMLInputElement).checked).toBe(false);
  });
});

describe("Add missing lead", () => {
  const LONG =
    "When I was a boy, there was but one permanent ambition among my comrades in our village.\n\nMy father was a justice of the peace.\n";
  const withLead = pageClip({
    lead: "A dek that says more.",
    markdown: `A dek that says more.\n\n${LONG}`,
  });
  const setup = {
    ...clippedBefore,
    clip: withLead,
    vault: { [INDEX]: article(LONG) },
  };

  test("adds the lead to the saved article", async () => {
    const popup = await openPopup(setup);
    const release = popup.hold(READ);
    popup.pressNow("lead-offer");
    expect(popup.text("lead-offer")).toBe(m.leadAdding);
    await popup.force("lead-offer");
    await release();
    expect(popup.text("lead-status")).toBe(m.leadAdded("o/r"));
    expect(
      popup.github.requests.filter((r) => r.startsWith("PUT")),
    ).toHaveLength(1);
    expect(popup.github.files().get(INDEX)).toContain("A dek that says more.");
  });

  test("says when the article is not there, and why it failed", async () => {
    const gone = await openPopup({ ...setup, vault: {} });
    await gone.press("lead-offer");
    expect(gone.text("lead-status")).toBe(m.leadAbsent("o/r"));

    const failed = await openPopup({ ...setup, fail: { [READ]: 500 } });
    await failed.press("lead-offer");
    expect(failed.shows("lead-status")).toBe(true);
    expect(failed.errors).toEqual(["adding the lead failed:"]);
    delete failed.fail[READ];
    await failed.press("lead-offer");
    expect(failed.text("lead-status")).toBe(m.leadAdded("o/r"));
  });

  test("is offered only on a page clipped before that has one", async () => {
    expect((await openPopup({ clip: withLead })).shows("lead-offer")).toBe(
      false,
    );
    expect((await openPopup(clippedBefore)).shows("lead-offer")).toBe(false);
  });
});

describe("Save as site", () => {
  const described = pageClip({ description: "  An interactive map.  " });

  test("pictures the page, asks for a note, and commits both", async () => {
    const popup = await openPopup({ clip: described });
    await popup.press("site-offer");
    expect(popup.names("press site-offer")).toEqual([
      "press site-offer",
      "tabs.get",
      "tabs.captureVisibleTab",
      "tabs.get",
      "createObjectURL",
      `github GET /contents/${SITE}`,
    ]);
    expect(popup.focused()).toBe("site-note");
    expect((popup.element("site-title") as HTMLInputElement).value).toBe(
      "A story",
    );
    expect(popup.text("site-description")).toBe(
      m.siteDescription("An interactive map."),
    );
    expect(popup.shows("clip")).toBe(false);

    popup.type("site-title", "The map");
    popup.type("site-note", "Drag it.");
    await popup.press("site-save");
    expect(popup.text("site-status")).toBe(m.siteSaved("o/r"));
    const saved = parseSite(popup.github.files().get(SITE) ?? "").frontmatter;
    expect(saved.title).toBe("The map");
    expect(saved.note).toBe("Drag it.");
    expect(saved.tiro.clipper_commit).toBe("clipper-build");

    expect(popup.names(MOVE_HEAD)).toEqual([
      MOVE_HEAD,
      "port tiro-clip done",
      "disconnect tiro-clip",
      "storage.set tiroClipHistory",
      "github GET /git/ref/heads/main",
      "github GET /contents/collections",
    ]);
    // Remove and the collections act on the site now, not on the article.
    await popup.tickRow("Favorites");
    const toggle = lastSent(popup)?.detail as { op: { slug: string } };
    expect(toggle.op.slug).toBe(`sites/${SLUG}`);
  });

  test("brings back the note of one saved before", async () => {
    const first = await openPopup();
    await first.press("site-offer");
    first.type("site-note", "Why I kept it.");
    await first.press("site-save");
    const popup = await openPopup({
      vault: Object.fromEntries(first.github.files()),
      clipped: { [`sites/${SLUG}`]: EARLIER },
    });
    await popup.press("site-offer");
    expect((popup.element("site-note") as HTMLTextAreaElement).value).toBe(
      "Why I kept it.",
    );
    expect(popup.text("site-save")).toBe(m.siteUpdate);
    await popup.press("site-save");
    expect(popup.text("site-status")).toBe(m.siteUpdated("o/r"));
  });

  test("Cancel puts the page back, and takes a new picture next time", async () => {
    const popup = await openPopup();
    await popup.press("site-offer");
    await popup.press("site-cancel");
    expect(popup.shows("site")).toBe(false);
    expect(popup.shows("clip")).toBe(true);
    expect(popup.focused()).toBe("site-offer");
    await popup.press("site-offer");
    expect(popup.names().filter((n) => n === "revokeObjectURL")).toHaveLength(
      1,
    );
    expect(popup.shows("site")).toBe(true);

    // Nothing of a cancelled one is left to hold the popup.
    await popup.press("site-cancel");
    popup.tab.url = "https://example.com/elsewhere";
    await popup.press("site-offer");
    expect(popup.text("site-status")).toBe(m.tabMoved);
    await popup.press("clip");
    expect(popup.text("label")).toBe(m.labelSaved);
  });

  test("a failed save is retried with the picture it has", async () => {
    const popup = await openPopup({ fail: { [MOVE_HEAD]: 500 } });
    await popup.press("site-offer");
    popup.type("site-note", "Kept.");
    await popup.press("site-save");
    expect(popup.errors).toEqual(["saving the site failed:"]);
    expect(popup.shows("site")).toBe(true);
    expect((popup.element("site-note") as HTMLTextAreaElement).value).toBe(
      "Kept.",
    );
    delete popup.fail[MOVE_HEAD];
    await popup.press("site-save");
    expect(popup.text("site-status")).toBe(m.siteSaved("o/r"));
    expect(
      popup.names().filter((name) => name === "tabs.captureVisibleTab"),
    ).toHaveLength(1);
  });

  test("says why there is no picture, and can try again", async () => {
    const moved = await openPopup();
    moved.tab.url = "https://example.com/elsewhere";
    await moved.press("site-offer");
    expect(moved.text("site-status")).toBe(m.tabMoved);

    const blank = await openPopup({ fail: { canvas: "blank" } });
    await blank.press("site-offer");
    expect(blank.text("site-status")).toBe(m.siteShotBlank);
    delete blank.fail.canvas;
    await blank.press("site-offer");
    expect(blank.shows("site")).toBe(true);

    const refused = await openPopup({
      fail: { "tabs.captureVisibleTab": "quota" },
    });
    await refused.press("site-offer");
    await refused.advance(1000);
    expect(refused.text("site-status")).toBe(m.siteShotFailed);
  });

  test("a failed look for an earlier note stops there", async () => {
    const popup = await openPopup({
      fail: { [`github GET /contents/${SITE}`]: 500 },
    });
    await popup.press("site-offer");
    expect(popup.errors).toEqual(["site lookup failed:"]);
    expect(popup.shows("site")).toBe(false);
    expect(popup.shows("clip")).toBe(true);
  });

  test("nothing else acts on the page while the form is open", async () => {
    const popup = await openPopup({
      ...clippedBefore,
      clip: pageClip({ lead: "A dek." }),
    });
    await popup.press("site-offer");
    const before = popup.github.requests.length;
    await popup.force("clip");
    await popup.force("lead-offer");
    expect(popup.github.requests).toHaveLength(before);
  });
});

describe("Remove", () => {
  const setup = {
    ...clippedBefore,
    vault: {
      [INDEX]: article(),
      "collections/reading.md": collection("Reading", [SLUG]),
    },
  };

  test("asks first, naming the article as the vault has it", async () => {
    const popup = await openPopup(setup);
    await popup.press("remove-offer");
    expect(popup.text("remove-title")).toBe("A story");
    expect(popup.focused()).toBe("remove-cancel");
    await popup.force("clip");
    expect(popup.github.requests.filter((r) => r.startsWith("PUT"))).toEqual(
      [],
    );

    const zh = await openPopup({ ...setup, language: "zh" });
    await zh.press("remove-offer");
    expect(zh.text("remove-title")).toBe("一个故事");
  });

  test("Cancel and Escape both leave it, with the offer in focus", async () => {
    for (const leave of ["button", "key"]) {
      const popup = await openPopup(setup);
      await popup.press("remove-offer");
      await (leave === "button"
        ? popup.press("remove-cancel")
        : popup.key("Escape"));
      expect(popup.shows("remove-confirm")).toBe(false);
      expect(popup.focused()).toBe("remove-offer");
      expect(popup.github.files().has(INDEX)).toBe(true);
    }
  });

  test("removes it, and this machine forgets it", async () => {
    const popup = await openPopup(setup);
    await popup.press("remove-offer");
    await popup.press("remove-confirm-button");
    expect(popup.text("remove-status")).toBe(m.removed("o/r"));
    expect(popup.github.files().has(INDEX)).toBe(false);
    expect(
      parseCollection(
        "reading",
        popup.github.files().get("collections/reading.md") ?? "",
      ).frontmatter.items,
    ).toEqual([]);
    expect(popup.storage.data.tiroClipHistory).toEqual({});
    expect(popup.shows("open")).toBe(false);
  });

  test("one already gone is forgotten without asking", async () => {
    const popup = await openPopup(clippedBefore);
    await popup.press("remove-offer");
    expect(popup.text("remove-status")).toBe(m.removeGone("o/r"));
    expect(popup.storage.data.tiroClipHistory).toEqual({});
  });

  test("right after a clip, not finding it yet is no answer", async () => {
    const popup = await openPopup();
    await popup.press("clip");
    popup.github.commitDirect({ [INDEX]: null });
    await popup.press("remove-offer");
    expect(popup.text("remove-status")).toContain(m.removeNotYetVisible);
    expect(popup.storage.data.tiroClipHistory).not.toEqual({});
  });

  test("a failure says so and can be tried again", async () => {
    const popup = await openPopup({ ...setup, fail: { [READ]: 500 } });
    await popup.press("remove-offer");
    expect(popup.shows("remove-status")).toBe(true);
    delete popup.fail[READ];
    await popup.press("remove-offer");
    popup.fail[MOVE_HEAD] = 500;
    await popup.press("remove-confirm-button");
    expect(popup.github.files().has(INDEX)).toBe(true);
    expect(popup.errors).toEqual(["remove lookup failed:", "remove failed:"]);
  });
});

describe("collections on a Tiro page", () => {
  const marker = (payload: object | null) => ({
    site: true,
    payload: payload === null ? null : JSON.stringify(payload),
  });
  const page = {
    marker: marker({
      v: 1,
      slug: SLUG,
      member: ["reading"],
      collections: [
        { id: "favorites", title: "Favorites" },
        { id: "reading", title: "Reading" },
      ],
    }),
  };
  const toggles = (popup: { effects: { name: string; detail?: unknown }[] }) =>
    popup.effects
      .filter(({ name }) => name === "send tiro-collection-toggle")
      .map(
        ({ detail }) =>
          detail as Extract<
            CollectionMessage,
            { type: "tiro-collection-toggle" }
          >,
      );

  test("shows them instead of clipping, and reads nothing else", async () => {
    const popup = await openPopup(page);
    expect(popup.text("label")).toBe(m.labelTiroPage);
    expect(popup.rows()).toEqual([
      ["Favorites", false],
      ["Reading", true],
    ]);
    expect(popup.shows("clip")).toBe(false);
    expect(popup.shows("remove-offer")).toBe(true);
    expect(popup.names("inject clipper.js")).toEqual([]);
    // A clipper an earlier popup left running is not listened to either.
    await popup.receive({});
    expect(popup.shows("preview")).toBe(false);
  });

  test("a Tiro page that is no article has nothing to tick", async () => {
    const popup = await openPopup({ marker: marker(null) });
    expect(popup.text("label")).toBe(m.labelTiroPage);
    expect(popup.rows()).toEqual([]);
    expect(popup.shows("remove-offer")).toBe(false);
  });

  test("a tick is drawn at once and sent to the worker", async () => {
    const popup = await openPopup(page);
    const release = popup.hold("send tiro-collection-toggle");
    await popup.tickRow("Favorites");
    expect(popup.rows()[0]).toEqual(["Favorites", true]);
    await release();
    expect(popup.rows()[0]).toEqual(["Favorites", true]);
    expect(popup.text("collection-sync-text")).toBe(m.collectionsPending(1));
    expect(toggles(popup)).toEqual([
      {
        type: "tiro-collection-toggle",
        op: {
          id: "uuid-1",
          collection: "favorites",
          slug: SLUG,
          action: "add",
          at: NOW,
        },
        published: false,
        member: ["reading"],
      },
    ]);
  });

  test("a new collection travels with its title", async () => {
    const popup = await openPopup(page);
    popup.type("collection-new-title", "  Long Reads ");
    await popup.submit("collection-new");
    expect(toggles(popup)[0]?.op).toMatchObject({
      collection: "long-reads",
      action: "add",
      title: "Long Reads",
    });
    expect(popup.rows()).toContainEqual(["Long Reads", true]);
    expect(
      (popup.element("collection-new-title") as HTMLInputElement).value,
    ).toBe("");

    popup.type("collection-new-title", "   ");
    await popup.submit("collection-new");
    expect(toggles(popup)).toHaveLength(1);
  });

  test("a tick the worker did not record is kept, said, and sent again", async () => {
    const popup = await openPopup(page);
    const answer = popup.worker.answer;
    popup.worker.answer = () => ({ ok: false });
    await popup.tickRow("Favorites");
    // Tried twice before giving up, and still drawn as the reader left it.
    expect(toggles(popup)).toHaveLength(2);
    expect(popup.rows()[0]).toEqual(["Favorites", true]);
    expect(popup.text("collection-sync-text")).toBe(m.collectionsNotRecorded);

    await popup.press("sync-now");
    expect(popup.names("send tiro-collection-flush")).toEqual([]);
    popup.worker.answer = answer;
    await popup.press("sync-now");
    const sent = popup.names().filter((name) => name.startsWith("send"));
    expect(sent.slice(-2)).toEqual([
      "send tiro-collection-toggle",
      "send tiro-collection-flush",
    ]);
  });

  test("Save now says how it went", async () => {
    const popup = await openPopup(page);
    await popup.tickRow("Favorites");
    const release = popup.hold("send tiro-collection-flush");
    popup.pressNow("sync-now");
    await popup.settle();
    expect(popup.text("collection-sync-text")).toBe(m.collectionsSaving);
    popup.fail["send tiro-collection-flush"] = "asleep";
    await release();
    expect(popup.text("collection-sync-text")).toBe(
      m.collectionsSaveUnreachable,
    );

    delete popup.fail["send tiro-collection-flush"];
    popup.worker.answer = () => {
      delete popup.storage.data.tiroCollectionQueue;
      return {
        ok: true,
        result: {
          pending: 1,
          ok: true,
          committed: "c1",
          refused: 0,
          deferred: 0,
        },
      };
    };
    await popup.press("sync-now");
    expect(popup.text("collection-sync-text")).toBe(m.collectionsSaved);
  });

  test("the rows are locked while the article is being removed", async () => {
    const popup = await openPopup({ ...page, vault: { [INDEX]: article() } });
    await popup.press("remove-offer");
    expect(popup.tickRow("Favorites")).rejects.toThrow("locked");
    popup.type("collection-new-title", "Another");
    await popup.submit("collection-new");
    expect(toggles(popup)).toEqual([]);
    await popup.press("remove-cancel");
    await popup.tickRow("Favorites");
    expect(toggles(popup)).toHaveLength(1);
  });

  test("a saved site's page acts on the site", async () => {
    const popup = await openPopup({
      marker: marker({
        v: 1,
        slug: `sites/${SLUG}`,
        member: [],
        collections: [{ id: "favorites", title: "Favorites" }],
      }),
    });
    await popup.tickRow("Favorites");
    expect(toggles(popup)[0]?.op.slug).toBe(`sites/${SLUG}`);
    await popup.press("remove-offer");
    expect(popup.text("remove-status")).toBe(m.removeSiteGone("o/r"));
  });
});

describe("collections elsewhere", () => {
  const pending = {
    tiroCollectionQueue: {
      "o/r#main": [
        {
          id: "earlier",
          collection: "favorites",
          slug: "other-example-com-x-12345678",
          action: "add",
          at: EARLIER,
          state: "pending",
        },
      ],
    },
  };

  test("what is still to be saved is said on any page", async () => {
    const popup = await openPopup({ storage: pending });
    expect(popup.text("collection-sync-text")).toBe(m.collectionsPending(1));
    expect(popup.shows("sync-now")).toBe(true);
    expect(popup.shows("collections")).toBe(false);
  });

  test("under a clip, a tick names no site membership", async () => {
    const popup = await openPopup();
    await popup.press("clip");
    await popup.tickRow("Favorites");
    const sent = lastSent(popup);
    expect(sent?.detail).toMatchObject({ member: null, published: false });
  });

  test("a collection the vault could not read is not added to", async () => {
    const popup = await openPopup({
      vault: { "collections/broken.md": "---\n: [\n---\n" },
    });
    await popup.press("clip");
    popup.type("collection-new-title", "Broken");
    await popup.submit("collection-new");
    expect(popup.names("send")).toEqual([]);
    expect(
      (popup.element("collection-new-title") as HTMLInputElement).value,
    ).toBe("Broken");
  });

  test("a failed read leaves the clip saved", async () => {
    const popup = await openPopup({
      fail: { "github GET /contents/collections": 500 },
    });
    await popup.press("clip");
    expect(popup.text("label")).toBe(m.labelSaved);
    expect(popup.errors).toEqual(["reading collections failed:"]);
    expect(popup.shows("collection-list")).toBe(false);
  });
});
