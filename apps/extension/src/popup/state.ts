import { readingMinutes, THIN_PAGE_CHARS } from "@tiro/shared";
import {
  clipReady,
  clipRefused,
  type FetchPolicy,
  hasNothingToClip,
  NO_FETCH,
  refusesAsEmpty,
} from "../clip-candidate.ts";
import { formatClipDate, type Locale, type Messages } from "../i18n.ts";
import { countWords, readableChars } from "../words.ts";
import type { Session } from "./session.ts";
import type { PopupState } from "./view.ts";

/*
 * From what the popup knows to what its view shows. Pure, like view.ts after
 * it, so the rules for when a page may be clipped are test cases
 * (test/popup-state.test.ts) rather than something to catch on screen.
 */

/** The body's drawn figures, for Clip to take pictures of, and whether it
 * is to. Only for a tab body from an ordinary page: a publisher's copy is
 * not what the tab shows, and a PDF has no figures to frame. None once this
 * popup has taken them. */
export function figuresOffer(
  session: Session,
): { count: number; wanted: boolean } | null {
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

function fetchPolicy(session: Session): FetchPolicy {
  return session.source === null
    ? NO_FETCH
    : { available: true, degradesToTab: session.source.degradesToTab };
}

/**
 * Whether the body on screen must not be committed:
 *
 * - there is nothing in it, whichever source produced it;
 * - it is a PDF whose publisher has the text, which would file a stub under
 *   the paper's own slug — whatever came of the fetch;
 * - it is a lesser body than its publisher has (`clipReady`, which judges
 *   where a body came from, not what is in it).
 */
export function clipGated(session: Session): boolean {
  const { body, source, attempt, tabResolved } = session;
  if (body === null) return false;
  return (
    hasNothingToClip(body.payload) ||
    (body.payload.pdfViewer && source !== null) ||
    !clipReady(body, fetchPolicy(session), attempt.resolved, tabResolved)
  );
}

/** Everything known, as the view model wants it. */
export function popupState(
  session: Session,
  locale: Locale,
  m: Messages,
): PopupState {
  const policy = fetchPolicy(session);
  const { body } = session;
  const payload = body?.payload ?? null;
  const gated = clipGated(session);
  // Derived here rather than latched by whoever noticed, because the block
  // would not survive being latched: every new body sets the phase to ready
  // and clears the problem, and an attempt that ends with a body on screen
  // sets it too. This runs after every change, so one expression covers every
  // path — and reopens on its own when a retry finally produces the document.
  //
  // Never over a commit: a body already on its way to the vault cannot be
  // refused, and repainting a finished clip as blocked would lose what
  // happened.
  //
  // Two refusals, the publisher's first: where a fetch failed and the tab
  // holds only a rendering, its sentence says where the document is. The
  // other is a body with nothing in it — derived here, of the body that won,
  // rather than as each one arrives, so a fetched source body that turns out
  // empty is refused like an empty tab is.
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
    !session.configured &&
    (session.phase === "reading" || session.phase === "ready");
  return {
    phase: setupBlocked || refusal !== null ? "blocked" : session.phase,
    configured: session.configured,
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
    figures: figuresOffer(session),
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
}
