import "@fontsource/spectral/latin-400.css";
import "@fontsource/spectral/latin-500.css";
import "@fontsource/spectral/latin-600.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "../ui/tokens.css";
import "./popup.css";
import {
  collectionId,
  parseMemberRef,
  readingMinutes,
  siteRef,
  slugForUrl,
  sourceUrlOf,
  THIN_PAGE_CHARS,
} from "@tiro/shared";
import {
  clipReady,
  clipRefused,
  type FetchPolicy,
  hasNothingToClip,
  isSourceBody,
  NO_FETCH,
  prefersCandidate,
  refusesAsEmpty,
} from "../clip-candidate.ts";
import { commitClip, type Snapshot } from "../clip-commit.ts";
import { reportClip } from "../clip-watch.ts";
import { enqueue, type QueuedOp } from "../collection-queue.ts";
import { readClipCollections } from "../collections-read.ts";
import type { FlushReport } from "../collections-worker.ts";
import { describeClipError, describeRemoveError } from "../errors.ts";
import { type FetchableSource, fetchableSource } from "../fetch-source.ts";
import {
  type CaptureEffects,
  type CaptureOutcome,
  captureFigures,
  cropAndEncode,
  encodeScreenshot,
  FRAME_OPTIONS,
  pictureReport,
  placedBody,
  snapshotId,
} from "../figure-capture.ts";
import {
  beginCapture,
  endCapture,
  type FrameResult,
  frameFigure,
  setSnapshotRequest,
} from "../figure-scout.ts";
import { formatClipDate, getLocale, type Locale, messages } from "../i18n.ts";
import {
  CLIP_PORT,
  type ClipPayload,
  type ClipResultMessage,
  type CollectionMessage,
  isClipResult,
  POPUP_PORT,
} from "../messages.ts";
import { lookupArticle, removeArticle } from "../remove-article.ts";
import { restoreLead } from "../restore-lead.ts";
import {
  commitSite,
  lookupSite,
  pictureOfPage,
  type SiteShot,
} from "../site-commit.ts";
import {
  acceptDisclosure,
  type FlushStatus,
  forgetClip,
  isConfigComplete,
  lastClippedAt,
  loadCapturePictures,
  loadCollectionQueue,
  loadConfig,
  loadDisclosure,
  loadFlushStatus,
  needsDisclosure,
  recordClip,
  saveCapturePictures,
} from "../storage.ts";
import { parseTiroPage, readTiroMarker, type TiroPage } from "../tiro-page.ts";
import { countWords, readableChars } from "../words.ts";
import {
  type AfterClip,
  type ArticlePage,
  afterClipView,
  collectionsFooter,
  collectionsView,
  visibleQueue,
} from "./collections-view.ts";
import { el } from "./elements.ts";
import {
  apply,
  applyCollectionFooter,
  applyCollections,
  localize,
  pictureUrls,
} from "./paint.ts";
import { createToggleChannel, type ToggleOp } from "./recorder.ts";
import type { RemovalState } from "./removal-view.ts";
import { createSession, freshAttempt, type PageBody } from "./session.ts";
import { siteUrl } from "./site-view.ts";
import {
  articleUrl,
  type PopupState,
  popupView,
  vaultFileUrl,
} from "./view.ts";

el.options.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});

async function main(): Promise<void> {
  if (__DEV_FIXTURES__) {
    // A development build paints a canned state on request and stops there
    // — before any chrome.* call, so the page also works served from dist/
    // by a plain HTTP server. See fixtures.ts. Never reached in production:
    // the define is `false` and this branch, and the import, are removed.
    const params = new URLSearchParams(location.search);
    const name = params.get("state");
    const collectionsName = params.get("collections");
    if (collectionsName !== null) {
      const locale: Locale = params.get("lang") === "zh" ? "zh" : "en";
      const m = messages(locale);
      localize(locale, m);
      const { collectionFixtures } = await import("./fixtures.ts");
      const fixture = collectionFixtures()[collectionsName];
      el.label.textContent = m.labelTiroPage;
      el.clip.hidden = true;
      if (fixture !== undefined) applyCollections(collectionsView(fixture, m));
      else el.label.textContent = `no fixture "${collectionsName}"`;
      return;
    }
    if (name !== null) {
      const locale: Locale = params.get("lang") === "zh" ? "zh" : "en";
      const m = messages(locale);
      localize(locale, m);
      const { fixtures, standInPictures } = await import("./fixtures.ts");
      for (const [id, url] of standInPictures()) pictureUrls.set(id, url);
      const fixture = fixtures(m)[name];
      if (fixture !== undefined) {
        apply(popupView(fixture, m));
        // The site form's title is filled when it opens, not by `apply`.
        if (fixture.preview !== null)
          el.siteTitle.value = fixture.preview.title;
      } else el.label.textContent = `no fixture "${name}"`;
      const afterClipName = params.get("after-clip");
      if (afterClipName !== null) {
        const { afterClipFixtures } = await import("./fixtures.ts");
        const panel = afterClipFixtures()[afterClipName];
        if (panel !== undefined) {
          applyCollections(afterClipView(panel.afterClip, panel.state, m));
        } else el.label.textContent = `no fixture "${afterClipName}"`;
      }
      return;
    }
  }

  const [config, locale, picturesOn] = await Promise.all([
    loadConfig(),
    getLocale(),
    // A box that cannot be read is unticked, not a reason to keep the popup
    // from opening. Ticked is the default for a reader who never chose, but
    // a failed read cannot tell that reader from one who unticked it, and
    // guessing wrong one way costs links under a box shown unticked, the
    // other way a page scrolled after its reader said not to (ADR 0045).
    loadCapturePictures().catch(() => false),
  ]);
  const m = messages(locale);
  localize(locale, m);

  const configured = isConfigComplete(config);
  const session = createSession({
    configured,
    wantPictures: picturesOn,
    settingsFirst: m.settingsFirst,
  });
  const homepage = chrome.runtime.getManifest().homepage_url;

  /* ---------------------------------------------- collections (ADR 0029) */

  /** This vault's queue as the popup last read it, or as it has just changed
   * it. The worker holds the truth and is the only writer; this is a copy. */
  let queue: QueuedOp[] = [];
  let flushStatus: FlushStatus | null = null;
  let syncing = false;
  let report: FlushReport | null = null;
  /** Set when the tab is a Tiro page and the popup is showing collections. */
  let tiroPage: TiroPage | null = null;
  /** Set once a clip has saved: the collections offered under it, as far as
   * reading them from the vault has got (ADR 0037). */
  let afterClip: AfterClip | null = null;

  /** The article the collection rows toggle — the Tiro page's, or the one this
   * popup has just clipped once its collections are read — or null while
   * there is none. */
  function collectionPage(): ArticlePage | null {
    if (tiroPage?.kind === "article") return tiroPage;
    return afterClip?.state === "ready" ? afterClip.page : null;
  }
  /** Toggles sent and not yet answered. Re-reading the queue while one is in
   * flight would paint the worker's state from *before* it, and a checkbox the
   * reader just ticked would flick back. */
  let inFlight = 0;

  /** The last Save now could not reach the worker at all. */
  let saveUnreachable = false;

  /* ------------------------------------------- remove from Tiro (ADR 0036) */

  /** The article Remove would act on — this tab's, if this machine clipped
   * it, or the Tiro page's — and where that removal has got to. Null while
   * there is none to offer. */
  let removeSlug: string | null = null;
  /** The article's title as the vault has it, for the commit message. */
  let removeTitle: string | null = null;
  /** The slug this popup just clipped. GitHub's read side can trail its write
   * by a moment, so "not there" right after a clip is not yet an answer. */
  let clippedSlug: string | null = null;
  /** The picture taken for it, and the page it is a picture of — kept across
   * a failed save, so a retry commits the same one rather than taking another.
   * One value, so nothing of it can be replaced alone: the save takes its
   * title, description, text and build from the body the picture was checked
   * against, never from one that arrived after. */
  let siteTaken: {
    shot: SiteShot;
    /** The tab's address when the picture was taken: the page it shows. */
    url: string;
    /** The page as the popup read it. */
    body: PageBody;
  } | null = null;

  /** Taking the picture, the form, or the commit: the popup is about the
   * site, and nothing else may act on the page meanwhile. */
  function siteHolds(): boolean {
    return (
      session.site !== null &&
      session.site.step !== "offered" &&
      !(session.site.step === "failed" && siteTaken === null)
    );
  }

  /** `slug` is the document as the vault names it — `sites/<slug>` for a
   * saved site (ADR 0055) — which is also what the removal says it is. */
  function offerRemoval(slug: string): void {
    removeSlug = slug;
    removeTitle = null;
    session.removal = {
      step: "offered",
      vault: `${config.owner}/${config.repo}`,
      title: null,
      problem: null,
      kind: parseMemberRef(slug).kind,
    };
  }

  /** Move the removal on. A no-op once there is none — the popup never
   * invents one mid-flight. */
  function updateRemoval(patch: Partial<RemovalState>): void {
    if (session.removal !== null)
      session.removal = { ...session.removal, ...patch };
  }

  /** Checking, confirming, removing, or done: nothing else may act on the
   * article meanwhile — a toggle would race the commit, a clip would re-add
   * what is being removed. */
  function removalHolds(): boolean {
    return (
      session.removal !== null &&
      session.removal.step !== "offered" &&
      session.removal.step !== "failed"
    );
  }

  async function refreshQueue(): Promise<void> {
    const [loaded, status] = await Promise.all([
      loadCollectionQueue(config),
      loadFlushStatus(config),
    ]);
    // In memory and for drawing only: after a clip the vault read is fresher
    // than any overlay. Storage is pruned against the site alone (the worker's
    // `recordToggle`), which is why a toggle's `member` below is the site's.
    let next = visibleQueue(loaded, collectionPage(), Date.now());
    // Without this a re-read would draw the worker's queue, which lacks these
    // toggles, and the tick would flick back with no word said — the silent
    // revert this list exists to prevent.
    for (const entry of channel.unrecorded()) {
      next = enqueue(next, entry.op, entry.published);
    }
    queue = next;
    flushStatus = status;
  }
  function paintCollections(): void {
    const s = {
      queue,
      status: flushStatus,
      syncing,
      report,
      unrecorded: channel.unrecorded().length,
      saveUnreachable,
    };
    if (tiroPage !== null) {
      applyCollections(
        collectionsView({ page: tiroPage, ...s, removal: session.removal }, m),
      );
    } else if (afterClip !== null) {
      applyCollections(
        afterClipView(afterClip, { ...s, removal: session.removal }, m),
      );
    } else {
      applyCollectionFooter(collectionsFooter(s, m));
    }
  }
  /** One message to the worker. Any way it can fail — a rejected send, no
   * answer, `ok: false` — comes back as null, so no caller can mistake a
   * failure for a success or leave a rejection unhandled. */
  async function send(
    message: CollectionMessage,
  ): Promise<{ ok: true; result?: unknown } | null> {
    try {
      const response = (await chrome.runtime.sendMessage(message)) as
        | { ok?: unknown; result?: unknown }
        | undefined;
      return response?.ok === true
        ? { ok: true, result: response.result }
        : null;
    } catch {
      return null;
    }
  }
  /**
   * Every toggle goes to the worker through this: in click order, newest per
   * article and collection decided at click time, and failures held here —
   * the popup cannot write the queue, the worker is its one writer — laid back
   * over every re-read and re-sent by Save now. Lost if the popup closes
   * first, which the footer says. See `createToggleChannel` for the races each
   * rule closes.
   */
  const channel = createToggleChannel(send);

  async function toggle(op: ToggleOp): Promise<void> {
    const page = collectionPage();
    if (page === null || removalHolds()) return;
    const entry = {
      op,
      published: page.member.includes(op.collection),
      // The site's membership, or none: a vault read after a clip already
      // agrees with every saved op, and handed to the worker as if it were the
      // site it would prune overlay a stale Tiro page still needs.
      member: tiroPage?.kind === "article" ? page.member : null,
    };
    // Drawn now, from the same function the worker will run, so the tick moves
    // under the reader's finger rather than after a round trip.
    queue = enqueue(queue, op, entry.published);
    report = null;
    // Handed over before painting: the channel releases a held toggle for this
    // pair at the click, and the footer should stop reporting it at once rather
    // than after this click's round trip.
    const recording = channel.toggle(entry);
    paintCollections();
    inFlight += 1;
    try {
      await recording;
    } finally {
      inFlight -= 1;
      if (inFlight === 0) {
        try {
          await refreshQueue();
        } catch {
          // The last drawn state stands; the next action re-reads.
        }
        paintCollections();
      }
    }
  }

  el.collectionList.addEventListener("change", (event) => {
    const input = event.target;
    const page = collectionPage();
    if (!(input instanceof HTMLInputElement) || page === null) return;
    const collection = input.dataset.id ?? "";
    // A title travels only with an op that may have to create the file — one
    // for a collection the catalog does not hold. A catalog entry already has
    // its file, and its title there is the owner's.
    const listed = page.catalog.some((entry) => entry.id === collection);
    void toggle({
      id: crypto.randomUUID(),
      collection,
      slug: page.slug,
      action: input.checked ? "add" : "remove",
      at: new Date().toISOString(),
      ...(listed ? {} : { title: input.dataset.title ?? collection }),
    });
  });

  el.collectionNew.addEventListener("submit", (event) => {
    event.preventDefault();
    const title = el.collectionNewTitle.value.trim();
    const page = collectionPage();
    if (title === "" || page === null) return;
    // Named after the typed title, the way the site will route it. A name that
    // folds onto an existing collection simply adds to that one.
    const collection = collectionId(title);
    // Unless that collection's file does not parse: the panel left it out for
    // that reason, and a tick on it would fail the whole flush (ADR 0037). The
    // name stays in the field; the intro already says files were left out.
    if (
      tiroPage === null &&
      afterClip?.state === "ready" &&
      afterClip.unreadable.includes(collection)
    ) {
      return;
    }
    el.collectionNewTitle.value = "";
    const listed = page.catalog.some((entry) => entry.id === collection);
    void toggle({
      id: crypto.randomUUID(),
      collection,
      slug: page.slug,
      action: "add",
      at: new Date().toISOString(),
      ...(listed ? {} : { title }),
    });
  });

  el.syncNow.addEventListener("click", () => {
    void (async () => {
      syncing = true;
      saveUnreachable = false;
      paintCollections();
      try {
        // Anything this popup is still holding goes to the worker first — after
        // every toggle clicked before this press has had its turn — and a
        // flush now would save the queue without it and report success.
        if (!(await channel.retry())) return;
        const response = await send({ type: "tiro-collection-flush" });
        if (response === null) {
          saveUnreachable = true;
          report = null;
        } else {
          report = (response.result as FlushReport | null) ?? null;
        }
      } finally {
        syncing = false;
        try {
          await refreshQueue();
        } catch {
          // The last drawn state stands; the footer already says what failed.
        }
        paintCollections();
      }
    })();
  });

  if (configured) {
    // Held for the popup's lifetime and never used for messages: its
    // disconnect, when the popup closes, is what tells the worker to flush.
    chrome.runtime.connect({ name: POPUP_PORT });
    await refreshQueue();
    paintCollections();
  }

  /* ------------------------- pictures of drawn figures (ADR 0039, 0045) */

  /** The pictures taken, by id — the name the payload gives them. */
  const snapshotBytes = new Map<string, Uint8Array>();
  /** The reader pressed Stop. */
  let stopCapture = false;
  /** The clip a capture is waiting for, by the request it sent. */
  let pendingCapture: {
    requestId: string;
    resolve: (message: ClipResultMessage | null) => void;
  } | null = null;

  /** The body's drawn figures, for Clip to take pictures of, and whether it
   * is to. Only for a tab body from an ordinary page: a publisher's copy is
   * not what the tab shows, and a PDF has no figures to frame. None once this
   * popup has taken them. */
  function figuresOffer(): { count: number; wanted: boolean } | null {
    const { body } = session;
    if (session.captured !== null) return null;
    if (body === null || body.payload.pdfViewer) return null;
    if (session.source !== null || body.fromFetch) return null;
    // Without the document's id, no capture's clip could be shown to come
    // from this page, so none would ever be taken.
    if (body.documentId === undefined) return null;
    const count = body.payload.scriptFigures?.length ?? 0;
    return count === 0 ? null : { count, wanted: session.wantPictures };
  }

  function fetchPolicy(): FetchPolicy {
    return session.source === null
      ? NO_FETCH
      : { available: true, degradesToTab: session.source.degradesToTab };
  }

  /** Everything known, as the view model wants it. */
  function render(): void {
    const policy = fetchPolicy();
    const { body } = session;
    const payload = body?.payload ?? null;
    // Never a button over an empty body, whichever source produced it.
    // `clipReady` judges where a body came from, not what is in it.
    const gated =
      payload !== null &&
      (hasNothingToClip(payload) ||
        !clipReady(
          body,
          policy,
          session.attempt.resolved,
          session.tabResolved,
        ));
    // Derived here rather than latched by whoever noticed, because the block
    // would not survive being latched: `settleFetch` ends in `showPayload`,
    // which sets `phase = "ready"` and clears `problem`, and so does every
    // late body after it. `render` is the only place the DOM is written once
    // the popup is running, so one expression covers every path — and reopens
    // on its own when a retry finally produces the document.
    //
    // Never over a commit: a body already on its way to the vault cannot be
    // refused, and repainting a finished clip as blocked would lose what
    // happened.
    //
    // Two refusals, the publisher's first: where a fetch failed and the tab
    // holds only a rendering, its sentence says where the document is. The
    // other is a body with nothing in it — derived here, of the body that won,
    // rather than in `showPayload` of each arrival, so a fetched source body
    // that turns out empty is refused like an empty tab is.
    const empty =
      !session.committing &&
      !(
        session.source !== null &&
        !session.source.degradesToTab &&
        clipRefused(body, policy, session.attempt.resolved)
      ) &&
      refusesAsEmpty(payload, policy, session.attempt.resolved);
    const refusal = session.committing
      ? null
      : session.source !== null &&
          !session.source.degradesToTab &&
          clipRefused(body, policy, session.attempt.resolved)
        ? session.source.instead
        : empty
          ? session.site !== null
            ? m.nothingToClipSite
            : m.nothingToClip
          : null;
    // Little or nothing to read: an app, a map, a tool (ADR 0055). Measured
    // on the body that won, as a reader would read it, never on a PDF.
    const thin =
      payload !== null &&
      !payload.pdfViewer &&
      (hasNothingToClip(payload) ||
        readableChars(payload.markdown) < THIN_PAGE_CHARS);
    // The page is still read when unconfigured — the preview is harmless and
    // shows what Settings would unlock — but the phase stays blocked on the
    // Settings instruction however far the extraction gets.
    const setupBlocked =
      !configured && (session.phase === "reading" || session.phase === "ready");
    const state: PopupState = {
      phase: setupBlocked || refusal !== null ? "blocked" : session.phase,
      configured,
      // True only where the tab's PDF is the document: an arXiv PDF has an
      // HTML twin one click away, and offering to stub it would commit the
      // lesser body under the paper's own slug — the overwrite ADR 0023's
      // arbitration exists to prevent.
      pdfStub: payload?.pdfViewer === true && session.source === null,
      // No card for an empty body either: it would preview zero words under a
      // warning that the raw page is about to be clipped.
      preview:
        payload === null || payload.pdfViewer || hasNothingToClip(payload)
          ? null
          : {
              title: payload.title,
              host: new URL(payload.url).hostname,
              words: countWords(payload.markdown),
              minutes: readingMinutes(payload.markdown),
              excerpt: payload.excerpt,
              readabilityFailed: payload.readabilityFailed,
              fromFetch: body?.fromFetch === true,
            },
      // Settings keep priority: a refusal the reader cannot act on until the
      // vault is configured is the wrong thing to put in front of them.
      problem: setupBlocked
        ? { text: m.settingsFirst, error: true }
        : refusal === null
          ? session.problem
          : // An empty page that can be kept as a site is not an error: it is
            // the page a site is for, and the sentence says so.
            { text: refusal, error: !(empty && session.site !== null) },
      clippedOn:
        session.clippedAt === null
          ? null
          : formatClipDate(locale, session.clippedAt),
      updated: session.saved?.updated ?? false,
      source: session.source?.kind ?? null,
      gated,
      fetchOffered: session.attempt.offered,
      fetching: session.fetching,
      // "This is only the abstract" describes a body, not the session, so it
      // shows only while that body is the one that won. Without the second
      // condition it survived a tab full text beating the fetch, and told the
      // reader an abstract was about to be clipped while the full paper was on
      // screen.
      note:
        session.attempt.note ??
        (session.attempt.partial &&
        body?.fromFetch === true &&
        session.source !== null
          ? m.fetchSources[session.source.kind].partial
          : null),
      links: session.saved?.links ?? session.previousLinks,
      removal: session.removal,
      lead: session.lead,
      leadAvailable:
        payload !== null && !payload.pdfViewer && (payload.lead ?? "") !== "",
      figures: figuresOffer(),
      capture: session.capture,
      captured: session.captured,
      uploading: session.uploading,
      // Not over a commit, nor for a tab whose PDF is all there is to picture.
      site:
        session.committing || payload?.pdfViewer === true ? null : session.site,
      thin,
      siteSavedOn:
        session.siteSavedAt === null
          ? null
          : formatClipDate(locale, session.siteSavedAt),
    };
    apply(popupView(state, m));
  }

  /** A dead end: nothing more will happen on this page. */
  function block(text: string, error = true): void {
    session.phase = "blocked";
    session.problem = { text, error };
    render();
  }

  if (!configured) render();

  /**
   * Take a body if it beats the one in hand, and re-render.
   *
   * Both sources land here, and which wins is `prefersCandidate`'s decision
   * rather than the order they happen to arrive in.
   */
  function offer(
    payload: ClipPayload,
    from: Pick<PageBody, "fromFetch" | "sourceUrl" | "commit" | "documentId">,
  ): void {
    // A Clip under way, or pictures taken: the body on screen is the one
    // being committed, or the one carrying them.
    if (session.committing || session.captured !== null) return;
    const body: PageBody = {
      payload,
      isSource: isSourceBody(payload),
      ...from,
    };
    if (!prefersCandidate(session.body, body)) {
      // Still re-render: the losing arrival may have resolved the last source
      // the gate was waiting on. Only the gate — the phase is not this
      // arrival's to settle.
      render();
      return;
    }
    show(body);
  }

  /**
   * Put a body on screen. Called only where there is a *new* body — a caller
   * that just wants the gate re-evaluated calls `render`, because this also
   * settles the phase, and doing that from a re-render wiped a failed commit's
   * error and offered Clip again over an article that had not been saved.
   */
  function show(body: PageBody): void {
    session.body = body;
    // A PDF still has nothing to *preview* — its text is behind a plugin the
    // DOM cannot see — but it now has something to commit: a stub the
    // processor converts from the document's text layer (ADR 0026).
    //
    // Which of the two happens depends on whether a publisher offers an HTML
    // twin. Where one does, the fetch offer stands and the button stays shut,
    // because stubbing an arXiv PDF would file the lesser body under the
    // paper's own slug — the overwrite ADR 0023's arbitration exists to
    // prevent, and the reason this is not simply "PDFs are clippable now".
    // Where none does, the stub is the best there is, and refusing it was only
    // ever a statement about the extension's reach.
    if (body.payload.pdfViewer) {
      if (session.source !== null) {
        block(m.fetchSources[session.source.kind].offer, false);
        return;
      }
      // `ready` with no preview: the sentence comes from `pdfStub`, which says
      // plainly that the body arrives later and without figures.
      session.phase = "ready";
      session.problem = null;
      render();
      return;
    }
    // The whole point of the identity rule is that this article is the paper.
    // Committing the abstract page while its full text is one click away would
    // replace that full text — so the button waits for both sources (the view
    // computes the gate from the same facts).
    session.phase = "ready";
    session.problem = null;
    render();
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  // A "!" that a popup closed mid-clip left on this tab's button (ADR 0045)
  // has done its job: the reader opened Tiro here.
  if (tab?.id !== undefined) {
    const title = chrome.runtime.getManifest().action?.default_title ?? "";
    void Promise.all([
      chrome.action.setBadgeText({ tabId: tab.id, text: "" }),
      chrome.action.setTitle({ tabId: tab.id, title }),
    ]).catch(() => {});
  }
  if (
    tab?.id === undefined ||
    tab.url === undefined ||
    !/^https?:/.test(tab.url)
  ) {
    block(m.cannotClip);
    return;
  }
  const tabId = tab.id;
  const tabUrl = tab.url;

  /**
   * What `prepare` has made of the tab. Until it says "ordinary", no clip
   * result is taken: a clipper an earlier popup session injected into this
   * same tab can still answer, and taken while the Tiro-page check is in
   * flight it enabled Clip on a page that is never clipped — and, once that
   * check landed, left the collection panel and a clip naming two different
   * articles. This session injects its own clipper only after the check, so
   * its own answer is never the one turned away.
   */
  let pageKind: "pending" | "ordinary" | "tiro" = "pending";

  /**
   * Registered below `tabId` so it can check one, and that is the whole reason
   * it sits here: a clipper injected by an earlier popup session in another tab
   * can still be extracting, and its result would otherwise drive this
   * preview — and the URL this commits under.
   */
  chrome.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.tab?.id !== tabId || !isClipResult(message)) return;
    if (pageKind !== "ordinary") return;
    // A capture's clip goes to the capture that asked for it, and nowhere
    // else: it is the body on screen with pictures in, not a rival to it.
    if (message.requestId !== undefined) {
      if (pendingCapture?.requestId === message.requestId) {
        pendingCapture.resolve(message);
      }
      return;
    }
    session.tabResolved = true;
    offer(message.payload, {
      fromFetch: false,
      sourceUrl: sourceUrlOf(message.payload.url),
      commit: message.clipperCommit ?? "",
      documentId: message.documentId,
    });
  });

  let extracted = false;
  async function extract(): Promise<void> {
    // Idempotent: the arXiv fallbacks reach here after prepare() may already
    // have run it, and a second injection would deliver a second clip result.
    if (extracted) return;
    extracted = true;
    if (configured && session.body === null) {
      session.phase = "reading";
      render();
    }
    // A request a closed popup left in the page would make this clip answer
    // as that popup's capture (`setSnapshotRequest`). Failing to clear it is
    // no reason not to clip.
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: setSnapshotRequest,
        args: [null],
      });
    } catch {
      // The injection below reports what is wrong with the tab, if anything.
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["clipper.js"],
      });
    } catch (error) {
      // The tab has answered, even though the answer is "you cannot read me".
      // Without this the gate would wait on a source that will never report —
      // most likely on a PDF tab, where injection is least dependable.
      session.tabResolved = true;
      if (session.body !== null) {
        render();
        return;
      }
      block(m.cannotRead(String(error)));
      return;
    }

    // executeScript resolves when injection starts, not when the clipper
    // messages back; if the clipper dies mid-run the popup would otherwise sit
    // on "Reading…" forever.
    setTimeout(() => {
      // Only if the clipper never answered. This used to fire unconditionally,
      // so on a page that answered in 200 ms it still re-rendered ten seconds
      // later — re-enabling Clip on top of an upload already in flight, and
      // turning a finished "Clipped." back into "Ready to clip.".
      if (session.tabResolved) return;
      session.tabResolved = true;
      if (session.body === null) {
        block(m.noClipResult);
        return;
      }
      render();
    }, 10_000);
  }

  /**
   * Read the document from its publisher rather than from the tab.
   *
   * `askFirst` is false only when the permission is already held: a popup that
   * opens without a click has no user gesture, and `permissions.request`
   * refuses without one even when it would grant immediately.
   */
  async function fetchDocument(
    known: FetchableSource,
    askFirst: boolean,
  ): Promise<void> {
    // A new attempt invalidates everything the last one said, and paints
    // before anything can await — so the button is gone the instant it is
    // pressed, and the prompt window shows "Fetching…" rather than whatever the
    // failed attempt left on screen. Synchronous to here on purpose: an await
    // before `permissions.request` spends the user gesture it needs.
    session.attempt = freshAttempt();
    session.fetching = true;
    session.phase = "reading";
    render();

    const text = m.fetchSources[known.kind];
    if (askFirst) {
      let granted: boolean;
      try {
        granted = await chrome.permissions.request({ origins: [known.origin] });
      } catch (error) {
        // The offer was spent above. Without this the rejection is unhandled
        // and the button is left on screen with nothing behind it.
        await settleFetch(known, text.failed(String(error)));
        return;
      }
      if (!granted) {
        // Declining is an answer. The tab's own content is now the best body
        // available, so Clip stops waiting for one that is not coming.
        await settleFetch(known, text.denied);
        return;
      }
    }

    let clip: Awaited<ReturnType<FetchableSource["clip"]>>;
    try {
      clip = await known.clip();
    } catch (error) {
      await settleFetch(known, text.failed(String(error)));
      return;
    }
    // Only the fetch is guarded. Wrapping what follows reported a throw out of
    // rendering as "could not fetch the file" — over a preview of the file that
    // had arrived perfectly well — and ran a second settle for one attempt.
    session.fetching = false;
    session.attempt.resolved = true;
    session.attempt.partial = !isSourceBody(clip.payload);
    // Fetched and converted here, so this popup's build is the one to name.
    offer(clip.payload, {
      fromFetch: true,
      sourceUrl: clip.sourceUrl,
      commit: __CLIPPER_COMMIT__,
      documentId: undefined,
    });
    // What came back is not the document — an arXiv abstract page, where the
    // paper had no HTML rendering. The tab may hold one this fetch could not
    // produce (ar5iv converts papers arxiv.org only stubs) and, on any host,
    // the tab is *proof* the content was retrievable where a transient failure
    // just said otherwise. So ask it, and let prefersCandidate judge. Asking
    // always is the point: an earlier version skipped arxiv.org tabs on the
    // grounds that the fetch had just targeted the identical URL, which is true
    // of the content and false of whether it arrived.
    if (session.attempt.partial) await extract();
  }

  /**
   * The fetch is over, one way or another.
   *
   * Where the publisher degrades, this falls back to whatever the tab holds and
   * stops gating Clip on a body that is not coming. Where it does not, the
   * refusal `render` derives takes over instead — and the offer comes back,
   * because a denial can be reconsidered and a failure retried, and refusing to
   * clip is only fair beside a way to undo it. Not re-offered for a publisher
   * that degrades: there the gate has just opened, and the button would flicker
   * on its way out.
   */
  async function settleFetch(
    known: FetchableSource,
    note: string,
  ): Promise<void> {
    session.attempt.resolved = true;
    session.attempt.note = note;
    session.fetching = false;
    if (!known.degradesToTab) session.attempt.offered = true;
    // A PDF tab has no preview, and a note reaches the DOM only inside the
    // preview card — so on that one shape the outcome goes in the message line
    // or is never seen at all. Before this it was replaced by the offer to
    // fetch, which is the thing that had just failed.
    if (session.body?.payload.pdfViewer === true) {
      block(note);
      return;
    }
    if (session.body === null) {
      // No body yet: `extract` owns the phase from here, and when its latch is
      // already spent the phase it left — blocked on "cannot read", or the
      // refusal `render` derives — is the right one to keep.
      await extract();
    } else {
      // The attempt is over and a body is on screen, so the popup has stopped
      // reading. `fetchDocument` set that phase when the attempt began and
      // nothing else will take it back: the tab has already reported, so no
      // later body is coming to settle it. Leaving it is what disabled Clip
      // for good after a declined arXiv fetch.
      session.phase = "ready";
    }
    // Always, and never through `showPayload`: `extract` paints nothing once
    // its latch is spent, so a second failed fetch on a tab that cannot be
    // injected left the popup on "Fetching…" with no button and no timer left
    // to rescue it.
    render();
  }

  /**
   * One listener for the life of the popup, guarded by the offer itself.
   *
   * `fetchDocument` spends `attempt.offered` synchronously, so a second press
   * during the prompt or the fetch does nothing and at most one
   * `permissions.request` is ever in flight. Re-arming a `{ once: true }`
   * listener instead made "exactly one settle per click" load-bearing: two
   * settles without an intervening click left two listeners, and one press then
   * fired both.
   */
  el.sourceFetch.addEventListener("click", () => {
    if (!session.attempt.offered || session.source === null) return;
    void fetchDocument(session.source, true);
  });

  // Best-effort state from the local clip record. Slug derivation and the
  // lookup are both local, but they still wait for an accepted disclosure so
  // the popup does nothing at all before consent. Awaiting the lookup before
  // extraction means the clip-result listener always sees it settled. The
  // clip flow's own GitHub lookup stays the authority on overwrite-vs-create.

  /** The tab as a Tiro page, or null for an ordinary one — including any page
   * the marker cannot be read from, which then clips exactly as before. */
  async function detectTiroPage(): Promise<TiroPage | null> {
    try {
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId },
        func: readTiroMarker,
      });
      return parseTiroPage(injection?.result);
    } catch {
      return null;
    }
  }

  function enterCollections(page: TiroPage): void {
    tiroPage = page;
    if (page.kind === "article") offerRemoval(page.slug);
    el.label.textContent = m.labelTiroPage;
    el.label.dataset.tone = "neutral";
    // A Tiro page is never clipped, whoever runs the site: it is a rendering of
    // an article that came from somewhere, and that page is the one to clip.
    // So the clip controls go rather than sit disabled beside the toggles.
    el.clip.hidden = true;
    el.sourceFetch.hidden = true;
    el.loading.hidden = true;
    el.message.hidden = true;
    paintCollections();
  }

  async function prepare(): Promise<void> {
    // Before anything is read for a preview. On a Tiro page the popup edits
    // collections instead of clipping, and recognizing one takes two DOM reads
    // in the tab — the same page read the disclosure already covers.
    if (configured) {
      const page = await detectTiroPage();
      if (page !== null) {
        pageKind = "tiro";
        enterCollections(page);
        return;
      }
    }
    pageKind = "ordinary";
    try {
      const slug = await slugForUrl(tabUrl);
      session.clippedAt = await lastClippedAt(config, slug);
      if (session.clippedAt !== null) {
        offerRemoval(slug);
        session.lead = {
          step: "offered",
          vault: `${config.owner}/${config.repo}`,
          problem: null,
        };
      }
      if (session.clippedAt !== null && homepage !== undefined) {
        session.previousLinks = {
          site: articleUrl(homepage, slug),
          vault: vaultFileUrl(config, `articles/${slug}/index.md`),
        };
      }
      // A site of this page, by the same local record, under its own name.
      session.siteSavedAt = await lastClippedAt(config, siteRef(slug));
    } catch {
      session.clippedAt = null;
    }
    if (configured) {
      session.site = {
        step: "offered",
        vault: `${config.owner}/${config.repo}`,
        existing: false,
        shot: null,
        description: null,
        problem: null,
        links: null,
        updated: false,
      };
    }
    session.source = fetchableSource(tabUrl, m);
    if (session.source === null) {
      await extract();
      return;
    }
    const known = session.source;
    // Already granted: reading the publisher is then no different from reading
    // the tab, so it happens up front and the preview shows what will be
    // stored.
    if (await chrome.permissions.contains({ origins: [known.origin] })) {
      await fetchDocument(known, false);
      return;
    }
    // Not granted: nothing is fetched. The tab is previewed as usual and the
    // offer sits beside it, so the permission is asked for by an explicit act.
    session.attempt.offered = true;
    await extract();
  }

  el.clip.addEventListener("click", () => {
    // The empty check again, at the one place a commit starts: the view keeps
    // the button shut over an empty body, and this is what holds if it ever
    // does not. The body a capture reads again in its place is checked where
    // it is taken (`placedBody`).
    const { body } = session;
    if (
      body === null ||
      session.committing ||
      removalHolds() ||
      siteHolds() ||
      hasNothingToClip(body.payload)
    ) {
      return;
    }
    // `body` is taken at the click and passed on from here: read again later,
    // a body that arrived mid-way would retag the one already on its way.
    const offer = figuresOffer();
    const figures =
      offer?.wanted === true ? (body.payload.scriptFigures ?? []) : [];
    // From here a late body changes nothing (`offer`): the screen describes
    // what this Clip commits, through the pictures it takes first.
    session.committing = true;
    session.phase = "clipping";
    if (figures.length > 0) {
      stopCapture = false;
      session.capture = {
        step: "capturing",
        at: 1,
        total: figures.length,
        stopping: false,
      };
    }
    render();
    // Clip is gone from under the reader's focus; Stop is what they can press.
    if (session.capture !== null) el.captureStop.focus();
    // Closing the popup from here on costs the clip; the worker hears it go
    // and says so on the toolbar (ADR 0045).
    const watch = reportClip(
      () => chrome.runtime.connect({ name: CLIP_PORT }),
      tabId,
    );
    watch.stage(figures.length === 0 ? "committing" : "capturing");
    void (async () => {
      let inVault = false;
      try {
        const pictured =
          figures.length === 0 ? body : await captureForClip(figures, body);
        session.capture = null;
        watch.stage("committing");
        await commitBody(pictured, () => {
          inVault = true;
          watch.saved();
        });
      } finally {
        if (!inVault) watch.failed();
      }
    })();
  });

  /** Commit one body, with every picture it names, and say how it went.
   * `committed` is called the moment GitHub has the commit — before the
   * screen says so, and before the history record the popup then waits on,
   * so a reader who closes it on "Saved" is never told the clip was lost. */
  async function commitBody(
    { payload, sourceUrl, commit }: PageBody,
    committed: () => void,
  ): Promise<void> {
    render();
    try {
      const nowIso = new Date().toISOString();
      // A PDF tab commits a stub. The viewer's shell holds no body worth
      // keeping, and the flags that describe one would be
      // claims about text nothing here has seen: `readability_failed` warns
      // about a raw body whose URLs were never absolutized, and `has_math`
      // promises an escaping pass that never ran (the reasoning ADR 0023
      // clause 10 sets out). The excerpt and author go for the same reason.
      const stub = payload.pdfViewer;
      const clip = {
        url: payload.url,
        sourceUrl,
        title: payload.title,
        markdown: stub ? "" : payload.markdown,
        excerpt: stub ? undefined : payload.excerpt,
        author: stub ? undefined : payload.author,
        readabilityFailed: stub ? undefined : payload.readabilityFailed,
        hasMath: stub ? undefined : payload.hasMath,
        ...(stub ? { sourceMedia: "pdf" as const } : {}),
        clippedAt: nowIso,
        clipperVersion: chrome.runtime.getManifest().version,
        clipperCommit: commit,
      };
      // Every picture the body names, or no commit: a body naming a file
      // that was never written would publish a broken image.
      const snapshots: Snapshot[] = (payload.snapshots ?? []).map((id) => {
        const bytes = snapshotBytes.get(id);
        if (bytes === undefined) {
          throw new Error(`the picture ${id} the article shows was lost`);
        }
        return { id, bytes };
      });
      const { file, updated } = await commitClip(config, clip, {
        snapshots,
        onUpload: (done, total) => {
          session.uploading = { done, total };
          render();
        },
      });
      committed();
      session.uploading = null;
      session.saved = {
        updated,
        links: {
          site: articleUrl(homepage ?? "https://tiro.ainaive.com/", file.slug),
          vault: vaultFileUrl(config, file.path),
        },
      };
      session.phase = "saved";
      clippedSlug = file.slug;
      offerRemoval(file.slug);
      render();
      try {
        await recordClip(config, file.slug, nowIso);
      } catch {
        // The commit already succeeded; losing the hint record must not
        // relabel the clip as failed.
      }
      // After the record, not beside it: a tick on this article is deferred
      // rather than refused while GitHub catches up, and the worker knows the
      // article is fresh only from that record.
      void offerClipCollections(file.slug);
    } catch (error) {
      console.error("clip failed:", error);
      session.uploading = null;
      session.committing = false;
      session.phase = "failed";
      session.problem = { text: describeClipError(error, m), error: true };
      render();
    }
  }

  /** The tab, as the capture loop needs it. Each call into the page is its
   * own injection; one that fails — the tab navigated, closed — answers as a
   * figure that is gone, and the loop moves on. */
  function captureEffects(): CaptureEffects {
    const inject = async <Args extends unknown[], Result>(
      func: (...args: Args) => Result,
      args: Args,
    ): Promise<Awaited<Result> | undefined> => {
      try {
        const [injection] = await chrome.scripting.executeScript({
          target: { tabId },
          func,
          args,
        });
        return injection?.result as Awaited<Result> | undefined;
      } catch {
        return undefined;
      }
    };
    const gone: FrameResult = { ok: false, reason: "gone" };
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms));
    return {
      begin: async () =>
        (await inject(beginCapture, [FRAME_OPTIONS.watchdogMs])) != null,
      frame: async (index) =>
        (await inject(frameFigure, [index, { ...FRAME_OPTIONS }])) ?? gone,
      measure: async (index) =>
        (await inject(frameFigure, [
          index,
          { ...FRAME_OPTIONS, scroll: false, waitMs: 0, settleMs: 0 },
        ])) ?? gone,
      end: async () => {
        await inject(endCapture, []);
      },
      captureTab: async () => {
        // The visible tab of the window, whichever it is now — so a picture
        // is taken only while it is still the one the popup opened on.
        let current: chrome.tabs.Tab;
        try {
          current = await chrome.tabs.get(tabId);
        } catch {
          return null;
        }
        if (!current.active || current.url !== tabUrl) return null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            return await chrome.tabs.captureVisibleTab(current.windowId, {
              format: "png",
            });
          } catch {
            // Most likely the per-second quota; one wait covers it.
            if (attempt === 0) await sleep(1000);
          }
        }
        return null;
      },
      encode: cropAndEncode,
      sleep,
      now: () => Date.now(),
    };
  }

  /** Clip the tab again, with the pictures in place of the links. Null when
   * the clip never comes back, or `placedBody` refuses it — from another page
   * than the body on screen, or empty — and the original body then stands,
   * with its links. */
  async function reclipWithSnapshots(
    body: PageBody,
    figures: [number, string][],
  ): Promise<ClipPayload | null> {
    // Asked before injecting anything: a tab that has moved would only give
    // back a clip of wherever it is now.
    try {
      const current = await chrome.tabs.get(tabId);
      if (current.url !== tabUrl) return null;
    } catch {
      return null;
    }
    const requestId = crypto.randomUUID();
    const arrived = new Promise<ClipResultMessage | null>((resolve) => {
      pendingCapture = { requestId, resolve };
      setTimeout(() => resolve(null), 10_000);
    });
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: setSnapshotRequest,
        args: [{ requestId, figures }],
      });
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["clipper.js"],
      });
    } catch {
      pendingCapture = null;
      return null;
    }
    const message = await arrived;
    pendingCapture = null;
    if (message === null) return null;
    return placedBody(
      { url: body.payload.url, documentId: body.documentId },
      message,
    );
  }

  /**
   * Take the pictures of the body's drawn figures, and clip the tab again
   * with them in, for the Clip under way (ADR 0045). Returns the body to
   * commit: the one with the pictures in, or the one on screen — with links —
   * when none could be put in.
   *
   * Never throws: a capture that fails costs the pictures, not the clip. Ends
   * with `captured` set, which says what came of every figure and pins the
   * body for a retry.
   */
  async function captureForClip(
    figures: number[],
    body: PageBody,
  ): Promise<PageBody> {
    let outcome: CaptureOutcome = {
      snapshots: new Map(),
      refused: new Map(figures.map((index) => [index, "error"])),
      stopped: false,
    };
    let placed: ClipPayload | null = null;
    try {
      outcome = await captureFigures(figures, captureEffects(), {
        onProgress: (at) => {
          if (session.capture !== null)
            session.capture = { ...session.capture, at };
          render();
        },
        stopped: () => stopCapture,
      });
      if (outcome.snapshots.size > 0) {
        if (session.capture !== null)
          session.capture = { ...session.capture, step: "placing" };
        render();
        for (const { id, bytes } of outcome.snapshots.values()) {
          snapshotBytes.set(id, bytes);
        }
        placed = await reclipWithSnapshots(
          body,
          [...outcome.snapshots].map(([index, { id }]) => [index, id]),
        );
      }
    } catch (error) {
      console.error("capturing the figures failed:", error);
    }
    session.captured = pictureReport(figures, outcome, placed);
    // What the saved state shows them by: the very bytes the clip commits.
    for (const { id } of session.captured.pictures) {
      const bytes = snapshotBytes.get(id);
      if (bytes === undefined || pictureUrls.has(id)) continue;
      pictureUrls.set(
        id,
        URL.createObjectURL(
          new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/webp" }),
        ),
      );
    }
    if (placed === null) return body;
    // In place of the body on screen, not offered against it: the same tab
    // and the same clipper, with the pictures in.
    session.body = { ...body, payload: placed };
    return session.body;
  }

  el.captureStop.addEventListener("click", () => {
    if (session.capture?.step !== "capturing" || session.capture.stopping)
      return;
    stopCapture = true;
    session.capture = { ...session.capture, stopping: true };
    render();
  });

  el.pictures.addEventListener("change", () => {
    session.wantPictures = el.pictures.checked;
    render();
    // Remembered for the next clip, here and on the reader's other machines.
    // A write that fails still leaves this clip as the box says.
    saveCapturePictures(session.wantPictures).catch((error: unknown) => {
      console.error("could not remember the pictures box:", error);
    });
  });

  /**
   * Offer collections under the clip just saved (ADR 0037).
   *
   * Read from the vault now, and not before: the disclosure promises nothing
   * reaches it until the Clip click, and a read is a request all the same.
   * Nothing here can relabel the clip — whatever the read does, the article is
   * saved — so every failure ends in a line under it, never in the clip's own
   * state.
   */
  async function offerClipCollections(slug: string): Promise<void> {
    afterClip = { state: "loading" };
    paintCollections();
    try {
      const read = await readClipCollections(config, slug);
      afterClip = {
        state: "ready",
        page: {
          kind: "article",
          slug,
          member: read.member,
          catalog: read.catalog,
        },
        unreadable: read.unreadable,
      };
    } catch (error) {
      console.error("reading collections failed:", error);
      afterClip = { state: "failed" };
    }
    try {
      // Again, now that there is an article to prune the overlay against.
      await refreshQueue();
    } catch {
      // The last drawn state stands; the next action re-reads.
    }
    paintCollections();
  }

  /** Paint whichever mode the popup is in. After a clip that is both: the
   * clip's view, and the collections offered under it. */
  function repaint(): void {
    if (tiroPage !== null) {
      paintCollections();
      return;
    }
    render();
    if (afterClip !== null) paintCollections();
  }

  /** Where a removal ends with the article not in the vault — removed now, or
   * already gone. This machine stops calling it clipped either way. */
  async function forgetRemoved(slug: string): Promise<void> {
    // A site's record is its own (ADR 0055): removing it says nothing about
    // the article of the same page.
    if (parseMemberRef(slug).kind === "site") {
      session.siteSavedAt = null;
    } else {
      session.clippedAt = null;
      session.previousLinks = null;
    }
    try {
      await forgetClip(config, slug);
    } catch {
      // The vault is what matters and it is settled; a stale hint costs a
      // "not in your vault" the next time Remove is pressed here.
    }
  }

  el.removeOffer.addEventListener("click", () => {
    const slug = removeSlug;
    if (slug === null || session.removal === null || removalHolds()) return;
    void (async () => {
      updateRemoval({ step: "checking", problem: null });
      repaint();
      try {
        // Asked of the vault, not of the page: the slug is untrusted, and the
        // confirmation must name what would really be deleted.
        const found = await lookupArticle(config, slug);
        if (found === null && clippedSlug === slug) {
          updateRemoval({ step: "failed", problem: m.removeNotYetVisible });
        } else if (found === null) {
          updateRemoval({ step: "gone" });
          await forgetRemoved(slug);
        } else {
          removeTitle = found.title;
          updateRemoval({
            step: "confirming",
            title:
              locale === "zh" ? (found.titleZh ?? found.title) : found.title,
          });
        }
      } catch (error) {
        console.error("remove lookup failed:", error);
        updateRemoval({
          step: "failed",
          problem: describeRemoveError(error, m),
        });
      }
      repaint();
      // The safe answer is the one under the keyboard.
      if (session.removal?.step === "confirming") el.removeCancel.focus();
    })();
  });

  el.leadOffer.addEventListener("click", () => {
    const payload = session.body?.payload ?? null;
    const lead = payload?.lead ?? "";
    if (
      payload === null ||
      lead === "" ||
      session.lead === null ||
      session.lead.step === "adding" ||
      session.committing ||
      removalHolds() ||
      siteHolds()
    ) {
      return;
    }
    const repair = session.lead;
    void (async () => {
      session.lead = { ...repair, step: "adding", problem: null };
      render();
      try {
        // Filed where a clip of this body would be: the payload's URL, the
        // one `commitClip` derives the slug from.
        const slug = await slugForUrl(payload.url);
        const outcome = await restoreLead(
          config,
          slug,
          { markdown: lead, hasMath: payload.hasMath },
          payload.markdown,
        );
        session.lead = {
          ...repair,
          step: outcome.kind,
          problem: null,
        };
      } catch (error) {
        console.error("adding the lead failed:", error);
        session.lead = {
          ...repair,
          step: "failed",
          problem: describeClipError(error, m),
        };
      }
      render();
    })();
  });

  /**
   * A picture of the tab as it is now, for a site (ADR 0055). Taken while
   * the tab is still the one the popup opened on, and taken first — before
   * anything else is asked of the page — so it is what the reader saw.
   *
   * Only while the tab shows `read`, the page the popup read, before the
   * picture and after it: a view's fragment may have moved, another page may
   * not (`pictureOfPage`). The site is filed under where the tab is then —
   * a map writes its view into the URL as it is used.
   */
  async function takeScreenshot(
    read: string,
  ): Promise<
    { ok: true; shot: SiteShot; url: string } | { ok: false; problem: string }
  > {
    const taken = await pictureOfPage(read, {
      tab: async () => {
        try {
          const current = await chrome.tabs.get(tabId);
          return {
            url: current.url ?? "",
            active: current.active,
            windowId: current.windowId,
          };
        } catch {
          return null;
        }
      },
      capture: (windowId) =>
        chrome.tabs.captureVisibleTab(windowId, { format: "png" }),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    });
    if (!taken.ok) {
      return {
        ok: false,
        problem: taken.problem === "moved" ? m.siteMoved : m.siteShotFailed,
      };
    }
    try {
      const encoded = await encodeScreenshot(taken.dataUrl);
      if (!encoded.ok) {
        return {
          ok: false,
          problem:
            encoded.refusal === "blank" ? m.siteShotBlank : m.siteShotFailed,
        };
      }
      return {
        ok: true,
        shot: { id: await snapshotId(encoded.bytes), bytes: encoded.bytes },
        url: taken.url,
      };
    } catch {
      return { ok: false, problem: m.siteShotFailed };
    }
  }

  /** Revoked when the picture is replaced or the popup goes. */
  let siteShotObjectUrl: string | null = null;
  addEventListener("pagehide", () => {
    if (siteShotObjectUrl !== null) URL.revokeObjectURL(siteShotObjectUrl);
  });

  el.siteOffer.addEventListener("click", () => {
    // Taken at the click, as Clip takes it.
    const { body } = session;
    if (
      session.site === null ||
      siteHolds() ||
      body === null ||
      session.committing ||
      removalHolds()
    ) {
      return;
    }
    const base = session.site;
    void (async () => {
      session.site = { ...base, step: "capturing", problem: null };
      render();
      const taken = await takeScreenshot(body.payload.url);
      if (!taken.ok) {
        session.site = { ...base, step: "failed", problem: taken.problem };
        render();
        return;
      }
      siteTaken = { shot: taken.shot, url: taken.url, body };
      if (siteShotObjectUrl !== null) URL.revokeObjectURL(siteShotObjectUrl);
      siteShotObjectUrl = URL.createObjectURL(
        new Blob([taken.shot.bytes as Uint8Array<ArrayBuffer>], {
          type: "image/webp",
        }),
      );
      // Asked only now, by the reader's own act: the vault's copy of this
      // site holds the note they wrote before, which a save would otherwise
      // replace unseen. So a lookup that fails is a failure, not an empty
      // note: the picture goes, and the button is the retry.
      let found: Awaited<ReturnType<typeof lookupSite>>;
      try {
        found = await lookupSite(config, taken.url);
      } catch (error) {
        console.error("site lookup failed:", error);
        siteTaken = null;
        session.site = {
          ...base,
          step: "failed",
          problem: describeClipError(error, m),
        };
        render();
        return;
      }
      el.siteTitle.value = body.payload.title;
      el.siteNote.value = found?.note ?? "";
      const description = body.payload.description?.trim() ?? "";
      session.site = {
        ...base,
        step: "form",
        existing: found !== null,
        shot: siteShotObjectUrl,
        description: description === "" ? null : description,
        problem: null,
      };
      render();
      el.siteNote.focus();
    })();
  });

  el.siteCancel.addEventListener("click", () => {
    if (session.site === null || session.site.step === "saving") return;
    siteTaken = null;
    session.site = {
      ...session.site,
      step: "offered",
      existing: false,
      shot: null,
      description: null,
      problem: null,
    };
    render();
    el.siteOffer.focus();
  });

  el.siteSave.addEventListener("click", () => {
    const taken = siteTaken;
    if (
      session.site === null ||
      (session.site.step !== "form" && session.site.step !== "failed") ||
      taken === null
    ) {
      return;
    }
    const { shot, url, body } = taken;
    const { payload, commit } = body;
    const base = session.site;
    const title = el.siteTitle.value;
    const note = el.siteNote.value;
    session.site = { ...base, step: "saving", problem: null };
    render();
    // A popup closed mid-save says so on the toolbar, as a clip's does.
    const watch = reportClip(
      () => chrome.runtime.connect({ name: CLIP_PORT }),
      tabId,
    );
    watch.stage("committing");
    void (async () => {
      let inVault = false;
      const nowIso = new Date().toISOString();
      try {
        const { file, updated } = await commitSite(
          config,
          {
            url,
            title,
            ...(payload.description !== undefined
              ? { description: payload.description }
              : {}),
            note,
            markdown: payload.pdfViewer ? "" : payload.markdown,
            clippedAt: nowIso,
            clipperVersion: chrome.runtime.getManifest().version,
            clipperCommit: commit,
          },
          shot,
        );
        inVault = true;
        watch.saved();
        const ref = siteRef(file.slug);
        session.site = {
          ...base,
          step: "saved",
          updated,
          problem: null,
          links: {
            site: siteUrl(homepage ?? "https://tiro.ainaive.com/", file.slug),
            vault: vaultFileUrl(config, file.path),
          },
        };
        session.siteSavedAt = nowIso;
        // Remove, and the collections, act on the site from here.
        clippedSlug = ref;
        offerRemoval(ref);
        render();
        try {
          await recordClip(config, ref, nowIso);
        } catch {
          // Saved already; losing the hint must not relabel it failed.
        }
        void offerClipCollections(ref);
      } catch (error) {
        console.error("saving the site failed:", error);
        session.site = {
          ...base,
          step: "failed",
          problem: describeClipError(error, m),
        };
        render();
      } finally {
        if (!inVault) watch.failed();
      }
    })();
  });

  function cancelRemoval(): void {
    if (session.removal?.step !== "confirming") return;
    updateRemoval({ step: "offered", title: null });
    repaint();
    el.removeOffer.focus();
  }
  el.removeCancel.addEventListener("click", cancelRemoval);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && session.removal?.step === "confirming") {
      event.preventDefault();
      cancelRemoval();
    }
  });

  el.removeConfirmButton.addEventListener("click", () => {
    const slug = removeSlug;
    if (slug === null || session.removal?.step !== "confirming") return;
    void (async () => {
      updateRemoval({ step: "removing" });
      repaint();
      try {
        const outcome = await removeArticle(
          config,
          slug,
          removeTitle === null ? {} : { title: removeTitle },
        );
        updateRemoval({
          step: outcome.kind === "removed" ? "removed" : "gone",
        });
        await forgetRemoved(slug);
      } catch (error) {
        console.error("remove failed:", error);
        updateRemoval({
          step: "failed",
          problem: describeRemoveError(error, m),
        });
      }
      repaint();
    })();
  });

  // The page is read to build the preview, which happens before the Clip
  // click — so the disclosure has to gate the extraction itself, not the
  // upload. A store listing or privacy page does not satisfy this; the consent
  // has to be in the product UI and has to be an explicit action.
  if (needsDisclosure(await loadDisclosure())) {
    el.disclosure.hidden = false;
    // Hide the (disabled) clip button meanwhile, so the panel's Continue is the
    // only button on screen and cannot be mistaken for it.
    el.clip.hidden = true;
    el.accept.addEventListener(
      "click",
      () => {
        void (async () => {
          await acceptDisclosure(new Date().toISOString());
          el.disclosure.hidden = true;
          el.clip.hidden = false;
          await prepare();
        })();
      },
      { once: true },
    );
    return;
  }

  await prepare();
}

void main();
