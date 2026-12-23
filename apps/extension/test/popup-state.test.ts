import { describe, expect, test } from "bun:test";
import { fetchableSource } from "../src/fetch-source.ts";
import { messages } from "../src/i18n.ts";
import type { ClipPayload } from "../src/messages.ts";
import {
  createSession,
  type PageBody,
  type Session,
} from "../src/popup/session.ts";
import { figuresOffer, popupState } from "../src/popup/state.ts";
import { pageClip } from "./popup-harness.ts";

const m = messages("en");
const arxiv = fetchableSource("https://arxiv.org/abs/2404.19756", m);
const github = fetchableSource("https://github.com/a/b/blob/main/c.md", m);

function body(
  payload: Partial<ClipPayload> = {},
  over: Partial<PageBody> = {},
): PageBody {
  return {
    payload: pageClip(payload),
    isSource: false,
    fromFetch: false,
    sourceUrl: undefined,
    commit: "build",
    documentId: "document-1",
    ...over,
  };
}

const site = {
  step: "offered",
  vault: "o/r",
  existing: false,
  shot: null,
  description: null,
  problem: null,
  links: null,
  updated: false,
} as const;

function state(facts: Partial<Session>, configured = true) {
  const session = {
    ...createSession({
      configured,
      wantPictures: true,
      settingsFirst: m.settingsFirst,
    }),
    ...facts,
  };
  return popupState(session, "en", m);
}

const ready = { phase: "ready", tabResolved: true } as const;
const resolved = { resolved: true, partial: false, note: null, offered: false };

describe("without a vault", () => {
  test("the page is previewed under the settings sentence", () => {
    const s = state({ ...ready, body: body() }, false);
    expect(s.phase).toBe("blocked");
    expect(s.problem).toEqual({ text: m.settingsFirst, error: true });
    expect(s.preview?.title).toBe("A story");
  });

  test("a refusal the reader cannot act on yet does not replace it", () => {
    const s = state({ ...ready, body: body({ markdown: "" }) }, false);
    expect(s.problem?.text).toBe(m.settingsFirst);
  });
});

describe("when Clip waits", () => {
  test("an ordinary page's body is enough", () => {
    expect(state({ ...ready, body: body() }).gated).toBe(false);
  });

  test("a publisher's page waits for the fetch and the tab both", () => {
    const facts = { ...ready, source: arxiv, body: body() };
    expect(state(facts).gated).toBe(true);
    expect(state({ ...facts, attempt: resolved }).gated).toBe(false);
    expect(
      state({ ...facts, attempt: resolved, tabResolved: false }).gated,
    ).toBe(true);
  });

  test("the document itself waits for nothing", () => {
    const found = body({ latexmlFullText: true }, { isSource: true });
    expect(state({ source: arxiv, body: found }).gated).toBe(false);
  });

  test("a body with nothing in it is never offered", () => {
    expect(state({ ...ready, body: body({ markdown: "\n" }) }).gated).toBe(
      true,
    );
  });
});

describe("what is refused", () => {
  const rendering = { ...ready, source: github, body: body() };

  test("a rendering, once the document could not be fetched", () => {
    expect(state(rendering).phase).toBe("ready");
    const s = state({ ...rendering, attempt: resolved });
    expect(s.phase).toBe("blocked");
    expect(s.problem?.text).toContain("raw.githubusercontent.com");
  });

  test("the publisher's reason comes before the empty page's", () => {
    const s = state({
      ...rendering,
      body: body({ markdown: "" }),
      attempt: resolved,
    });
    expect(s.problem?.text).toContain("raw.githubusercontent.com");
  });

  test("an empty page, which is no error where it can be kept as a site", () => {
    const empty = { ...ready, body: body({ markdown: "" }) };
    expect(state(empty).problem).toEqual({
      text: m.nothingToClip,
      error: true,
    });
    expect(state({ ...empty, site }).problem).toEqual({
      text: m.nothingToClipSite,
      error: false,
    });
    expect(state(empty).preview).toBeNull();
  });

  test("nothing, once a commit is on its way", () => {
    const s = state({
      ...rendering,
      attempt: resolved,
      committing: true,
      phase: "clipping",
    });
    expect(s.phase).toBe("clipping");
    expect(s.problem).toBeNull();
  });
});

describe("what kind of page it is", () => {
  test("thin when there is little to read, and never a PDF", () => {
    expect(state({ body: body() }).thin).toBe(false);
    expect(state({ body: body({ markdown: "A tool." }) }).thin).toBe(true);
    expect(
      state({ body: body({ markdown: "A tool.", pdfViewer: true }) }).thin,
    ).toBe(false);
  });

  test("a PDF is a stub only where no publisher has it in HTML", () => {
    const pdf = body({ pdfViewer: true });
    expect(state({ body: pdf }).pdfStub).toBe(true);
    expect(state({ body: pdf, source: arxiv }).pdfStub).toBe(false);
  });

  test("Save as site is not offered over a commit, nor for a PDF", () => {
    expect(state({ body: body(), site }).site).toEqual(site);
    expect(state({ body: body(), site, committing: true }).site).toBeNull();
    expect(state({ body: body({ pdfViewer: true }), site }).site).toBeNull();
  });
});

describe("the note beside the preview", () => {
  const partial = { ...resolved, partial: true };

  test("calls a body the abstract only while it is the abstract", () => {
    const fetched = body({}, { fromFetch: true });
    const facts = { source: arxiv, attempt: partial };
    expect(state({ ...facts, body: fetched }).note).toBe(
      m.fetchSources.arxiv.partial,
    );
    expect(state({ ...facts, body: body() }).note).toBeNull();
  });

  test("gives what the attempt said first", () => {
    const attempt = { ...partial, note: "declined" };
    expect(
      state({ source: arxiv, attempt, body: body({}, { fromFetch: true }) })
        .note,
    ).toBe("declined");
  });
});

describe("the drawn figures Clip could picture", () => {
  const drawn = body({ scriptFigures: [0, 2] });
  const offer = (facts: Partial<Session>) => state(facts).figures;

  test("counts them, with what the box says", () => {
    expect(offer({ body: drawn })).toEqual({ count: 2, wanted: true });
    expect(offer({ body: drawn, wantPictures: false })?.wanted).toBe(false);
    expect(offer({ body: body() })).toBeNull();
  });

  test("none where the tab does not show the body, or cannot prove it", () => {
    expect(offer({ body: drawn, source: arxiv })).toBeNull();
    expect(offer({ body: { ...drawn, fromFetch: true } })).toBeNull();
    expect(offer({ body: { ...drawn, documentId: undefined } })).toBeNull();
    expect(
      offer({ body: body({ scriptFigures: [0], pdfViewer: true }) }),
    ).toBeNull();
  });

  test("none once they have been taken", () => {
    const captured = { total: 2, shown: 2, refused: {}, pictures: [] };
    const session = createSession({
      configured: true,
      wantPictures: true,
      settingsFirst: "",
    });
    expect(figuresOffer({ ...session, body: drawn, captured })).toBeNull();
  });
});
