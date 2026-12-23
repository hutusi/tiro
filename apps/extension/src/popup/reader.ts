import { sourceUrlOf } from "@tiro/shared";
import { isSourceBody, prefersCandidate } from "../clip-candidate.ts";
import { type FetchableSource, fetchableSource } from "../fetch-source.ts";
import { setSnapshotRequest } from "../figure-scout.ts";
import { type ClipPayload, isClipResult } from "../messages.ts";
import { samePage } from "../site-commit.ts";
import type { FigureCapture } from "./capture.ts";
import { el } from "./elements.ts";
import {
  freshAttempt,
  type PageBody,
  type PageTab,
  type PopupContext,
} from "./session.ts";

/** Reads the page the popup opened on, from the tab and from its publisher
 * where it has one, and keeps the better body on screen. */
export interface PageReader {
  /** Read it, asking its publisher first where that is already allowed. Only
   * for a page known not to be a Tiro page: from here, what the clipper says
   * of it counts. */
  read(): Promise<void>;
}

export function createPageReader(
  { m, session, render, block }: PopupContext,
  tab: PageTab,
  capture: FigureCapture,
): PageReader {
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

  /**
   * `read` has begun: the tab is an ordinary page, and its publisher is known
   * if it has one. Until then no clip result is taken, though a clipper an
   * earlier popup session injected into this same tab can still answer.
   *
   * Taken while the Tiro-page check is in flight, it enabled Clip on a page
   * that is never clipped — and, once that check landed, left the collection
   * panel and a clip naming two different articles. Taken before the publisher
   * was known, it was judged as a page without one, and enabled Clip over
   * GitHub's rendering of a file whose own clip that would replace. This
   * session injects its own clipper only after both, so its own answer is
   * never the one turned away.
   */
  let reading = false;

  /**
   * The body is of another page than the popup opened on: the tab went on
   * before it was read — a link followed a moment earlier, a redirect.
   *
   * Everything the popup knows is of the first page: its publisher, when it
   * was clipped, what Remove would remove. GitHub's rendering of a file, read
   * by a popup opened on the page linking to it, had no publisher to wait for
   * and could replace the file's own clip.
   *
   * The same article is not enough. A publisher rule files several addresses
   * as one — a file's raw page and its rendering, every revision of a paper —
   * and one's body must not pass for another's, so it has to have been read
   * from the same address too.
   */
  function isElsewhere(url: string): boolean {
    return !samePage(tab.url, url) || sourceUrlOf(tab.url) !== sourceUrlOf(url);
  }
  let moved = false;

  /**
   * Only this tab's, which is the whole reason the reader is made once there is
   * a tab: a clipper injected by an earlier popup session in another tab
   * can still be extracting, and its result would otherwise drive this
   * preview — and the URL this commits under.
   */
  chrome.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.tab?.id !== tab.id || !isClipResult(message)) return;
    if (!reading) return;
    // A capture's clip goes to the capture that asked for it, and nowhere
    // else: it is the body on screen with pictures in, not a rival to it.
    if (message.requestId !== undefined) {
      capture.answer(message);
      return;
    }
    if (isElsewhere(message.payload.url)) {
      // Not this page's answer, so nothing is settled by it: an earlier
      // popup's clipper may have sent it, and this one's own is still to come.
      moved = true;
      if (session.body === null && !session.fetching) block(m.tabMoved);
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
    // Idempotent: the arXiv fallbacks reach here after `read` may already
    // have run it, and a second injection would deliver a second clip result.
    if (extracted) return;
    extracted = true;
    if (session.configured && session.body === null) {
      session.phase = "reading";
      render();
    }
    // A request a closed popup left in the page would make this clip answer
    // as that popup's capture (`setSnapshotRequest`). Failing to clear it is
    // no reason not to clip.
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: setSnapshotRequest,
        args: [null],
      });
    } catch {
      // The injection below reports what is wrong with the tab, if anything.
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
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
        block(moved ? m.tabMoved : m.noClipResult);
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
    // Always, and never through `show`: `extract` paints nothing once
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

  return {
    async read() {
      session.source = fetchableSource(tab.url, m);
      reading = true;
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
      // `extract` repaints only when it has no body to keep on screen.
      render();
      await extract();
    },
  };
}
