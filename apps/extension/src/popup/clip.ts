import { hasNothingToClip } from "../clip-candidate.ts";
import { commitClip, type Snapshot } from "../clip-commit.ts";
import { reportClip } from "../clip-watch.ts";
import { describeClipError } from "../errors.ts";
import { CLIP_PORT } from "../messages.ts";
import type { FigureCapture } from "./capture.ts";
import type { Collections } from "./collections.ts";
import { el } from "./elements.ts";
import type { Removal } from "./removal.ts";
import type { PageBody, PopupContext } from "./session.ts";
import type { SiteSaving } from "./site.ts";
import { figuresOffer } from "./state.ts";
import { articleUrl, vaultFileUrl } from "./view.ts";

/** Clip to vault: the press, the pictures it takes first, and the commit. */
export function listenForClip(
  { config, homepage, m, session, render }: PopupContext,
  tabId: number,
  {
    removal,
    collections,
    site,
    capture,
  }: {
    removal: Removal;
    collections: Collections;
    site: SiteSaving;
    capture: FigureCapture;
  },
): void {
  el.clip.addEventListener("click", () => {
    // The empty check again, at the one place a commit starts: the view keeps
    // the button shut over an empty body, and this is what holds if it ever
    // does not. The body a capture reads again in its place is checked where
    // it is taken (`placedBody`).
    const { body } = session;
    if (
      body === null ||
      session.committing ||
      removal.holds() ||
      site.holds() ||
      hasNothingToClip(body.payload)
    ) {
      return;
    }
    // `body` is taken at the click and passed on from here: read again later,
    // a body that arrived mid-way would retag the one already on its way.
    const offer = figuresOffer(session);
    const figures =
      offer?.wanted === true ? (body.payload.scriptFigures ?? []) : [];
    // From here a late body changes nothing (the reader's `offer`): the screen
    // describes what this Clip commits, through the pictures it takes first.
    session.committing = true;
    session.phase = "clipping";
    if (figures.length > 0) capture.begin(figures.length);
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
          figures.length === 0 ? body : await capture.take(figures, body);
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
        const bytes = capture.bytes(id);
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
      removal.offerSaved(file.slug);
      render();
      void collections.afterSave(file.slug, nowIso);
    } catch (error) {
      console.error("clip failed:", error);
      session.uploading = null;
      session.committing = false;
      session.phase = "failed";
      session.problem = { text: describeClipError(error, m), error: true };
      render();
    }
  }
}
