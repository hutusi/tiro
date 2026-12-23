import type { ClipCandidate } from "../clip-candidate.ts";
import type { FetchableSource } from "../fetch-source.ts";
import type { PictureReport } from "../figure-capture.ts";
import type { Locale, Messages } from "../i18n.ts";
import type { ClipPayload } from "../messages.ts";
import type { TiroExtensionConfig } from "../storage.ts";
import type { LeadState } from "./lead-view.ts";
import type { RemovalState } from "./removal-view.ts";
import type { SiteState } from "./site-view.ts";
import type { CaptureRun, Phase, PopupLinks } from "./view.ts";

/**
 * A body the page can be clipped as, and where it came from — which is what a
 * second one is judged against, rather than simply overwriting it.
 *
 * One value, so nothing of it can be replaced alone: a source URL left over
 * from a candidate that lost would describe a body nobody is going to commit.
 */
export interface PageBody extends ClipCandidate {
  payload: ClipPayload;
  /** Where the body was read from, when that is not the article's own URL —
   * an arXiv paper read from its HTML full text. Becomes `tiro.source_url`. */
  sourceUrl: string | undefined;
  /** The build that produced the body — clipper.js's for a page body, the
   * popup's for one it fetched. Becomes `tiro.clipper_commit`. */
  commit: string;
  /** The document a tab body was read from, which a capture's clip has to
   * match (ADR 0039); undefined for a body the popup fetched. */
  documentId: string | undefined;
}

/**
 * What one fetch attempt has said. The session outlives it; everything here
 * describes a single attempt and dies with it.
 */
export interface Attempt {
  /** The fetch has run its course: succeeded, declined, or failed. */
  resolved: boolean;
  /** It came back with something that is not the document — an arXiv abstract
   * page. Says nothing about which body is on screen: the tab may still have
   * beaten it. */
  partial: boolean;
  /** A note that belongs beside the preview rather than in the status line,
   * which the next clip result would overwrite. Describes the outcome — a
   * declined permission, a failed fetch — so it outlives any one body, but not
   * the attempt that produced it. */
  note: string | null;
  /** The permission is not held and the offer has not been used. */
  offered: boolean;
}

export function freshAttempt(): Attempt {
  return { resolved: false, partial: false, note: null, offered: false };
}

/**
 * Everything the popup knows that its view, or more than one of its features,
 * goes by. `render` paints it; what only one feature needs stays with that
 * feature.
 */
export interface Session {
  /** A vault is set up. */
  readonly configured: boolean;

  /** What the popup is doing, for the header label and the card underneath.
   * Without a configured vault nothing can be clipped, so the popup opens
   * blocked on the Settings instruction rather than "Reading…". */
  phase: Phase;
  /** The sentence for a blocked or failed phase. */
  problem: { text: string; error: boolean } | null;

  /** The body on screen. */
  body: PageBody | null;
  /** Non-null when this tab's document could be read from its publisher
   * instead of from the page — an arXiv paper, a GitHub markdown file. */
  source: FetchableSource | null;
  /**
   * Everything the current fetch attempt has said, replaced wholesale when a
   * new one begins.
   *
   * One value rather than four flags because "a new attempt begins" has to be
   * one assignment. As peers among the session-scoped state here they were
   * four, a retry reset one of them, and the other three went on describing an
   * attempt that had been superseded — the refusal painted over the retry's own
   * "Fetching…", and a successful retry still showed the denial that preceded
   * it. Nothing here outlives the attempt it belongs to.
   */
  attempt: Attempt;
  /** The publisher's copy is being fetched. Owned by the reader's `fetchDocument`
   * alone —
   * nothing else may clear a flag describing work still in flight. */
  fetching: boolean;
  /** The injected clipper has reported, or cannot. Set on failure too — a tab
   * that will not read must not gate the button forever. */
  tabResolved: boolean;

  /**
   * A commit has started, and has not failed.
   *
   * Both sources can still deliver while the upload runs, and a body arriving
   * then must change nothing: re-rendering would hand back a second Clip on top
   * of the one in flight — two PUTs to the same path — or relabel a finished
   * clip as ready. It stays set after success, so the screen keeps saying what
   * happened, and is cleared only on failure, the one case where pressing Clip
   * again is the right move.
   *
   * The late body is dropped rather than applied: the preview has to keep
   * describing what was committed. Reopening the popup clips it, which is the
   * "already clipped — clipping again updates it" path.
   */
  committing: boolean;
  /** Snapshot uploads, while a commit carrying them runs. */
  uploading: { done: number; total: number } | null;
  /** Set once the upload has returned. */
  saved: { updated: boolean; links: PopupLinks } | null;
  /** Local record: when this page was last clipped from here, and where that
   * clip landed. */
  clippedAt: string | null;
  previousLinks: PopupLinks | null;

  /** The pictures box (ADR 0045): whether Clip takes pictures of the page's
   * drawn figures. Remembered across clips. */
  wantPictures: boolean;
  /** Set while a Clip is taking pictures, before it commits. */
  capture: CaptureRun | null;
  /**
   * What this popup's pictures came to, once it has taken them.
   *
   * Also what pins the body: from here the body on screen is the one with the
   * pictures in, and no later arrival may replace it (the reader's
   * `offer`) — so a commit
   * that fails is retried with the same pictures, not with links or a second
   * round of scrolling.
   */
  captured: PictureReport | null;

  /** Where Remove from Tiro (ADR 0036) has got to, on this tab's article if
   * this machine clipped it, or the Tiro page's. Null while there is none to
   * offer. */
  removal: RemovalState | null;
  /** Where "Add missing lead" (ADR 0053) has got to on this page — offered
   * once the page is known to have been clipped from here. */
  lead: LeadState | null;
  /** Where saving this page as a site (ADR 0055) has got to — offered once the
   * page is known to be an ordinary one that can be pictured. */
  site: SiteState | null;
  /** This machine saved the page as a site before — the local record, like
   * `clippedAt` for an article. */
  siteSavedAt: string | null;
}

/** The tab the popup opened on, as it was then. */
export interface PageTab {
  readonly id: number;
  readonly url: string;
}

/** What every feature of the popup is given to work with. */
export interface PopupContext {
  readonly config: TiroExtensionConfig;
  /** The vault as the reader knows it: `owner/repo`. */
  readonly vaultName: string;
  /** The site's address, from the manifest. */
  readonly homepage: string | undefined;
  readonly locale: Locale;
  readonly m: Messages;
  readonly session: Session;
  /** Paint what the session now says. */
  render(): void;
  /** Say why nothing more will happen on this page. `error` is false where
   * nothing has gone wrong. */
  block(text: string, error?: boolean): void;
}

export function createSession(start: {
  configured: boolean;
  wantPictures: boolean;
  /** What to say while there is no vault to clip to. */
  settingsFirst: string;
}): Session {
  return {
    configured: start.configured,
    phase: start.configured ? "reading" : "blocked",
    problem: start.configured
      ? null
      : { text: start.settingsFirst, error: true },
    body: null,
    source: null,
    attempt: freshAttempt(),
    fetching: false,
    tabResolved: false,
    committing: false,
    uploading: null,
    saved: null,
    clippedAt: null,
    previousLinks: null,
    wantPictures: start.wantPictures,
    capture: null,
    captured: null,
    removal: null,
    lead: null,
    site: null,
    siteSavedAt: null,
  };
}
