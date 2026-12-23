import type { PictureRefusal, PictureReport } from "../figure-capture.ts";
import type { FetchSourceKind, Messages } from "../i18n.ts";
import { type LeadState, type LeadView, leadView } from "./lead-view.ts";
import {
  type RemovalState,
  type RemovalView,
  removalView,
} from "./removal-view.ts";
import { type SiteState, type SiteView, siteView } from "./site-view.ts";

/**
 * What the popup shows, as a pure function of what it knows.
 *
 * The features own the async story — the tab, the clipper, the publisher
 * fetch, the upload — and keep its facts in the `Session`, which state.ts makes
 * a `PopupState` of. This module turns that into a `PopupView` the DOM can be
 * painted from in one place. Pure, so every state the popup can be in is a
 * test case rather than a page to find in the wild (test/popup-view.test.ts;
 * test/popup.test.ts runs the popup itself).
 */
export type Phase =
  | "blocked"
  | "reading"
  | "ready"
  | "clipping"
  | "saved"
  | "failed";

export type Tone = "neutral" | "ok" | "error";

/** The article body on screen, reduced to what the preview card shows. */
export interface PreviewFacts {
  title: string;
  host: string;
  words: number;
  minutes: number;
  excerpt: string;
  readabilityFailed: boolean;
  /** Read from the publisher rather than from the tab — the notice says
   * which. */
  fromFetch: boolean;
}

/**
 * A Clip taking pictures of the page's drawn figures before it commits them
 * (ADR 0039, ADR 0045): which step, and how far.
 */
export interface CaptureRun {
  step: "capturing" | "placing";
  /** Capturing: the figure being taken, from 1. */
  at: number;
  total: number;
  /** The reader pressed Stop: the picture under way finishes, then the clip
   * commits what has been taken. */
  stopping: boolean;
}

export interface PopupLinks {
  /** The article on the site — exists once the vault workflow has run. */
  site: string;
  /** The committed file on GitHub — exists the moment the PUT returns. */
  vault: string;
}

export interface PopupState {
  phase: Phase;
  configured: boolean;
  preview: PreviewFacts | null;
  /** The sentence for a blocked or failed phase, already localized. `error`
   * separates a failure from a neutral wait — an arXiv PDF whose full text
   * can still be fetched is blocked, but nothing has gone wrong. */
  problem: { text: string; error: boolean } | null;
  /** The local clip record's date, formatted, when this page was clipped from
   * this machine before. */
  clippedOn: string | null;
  /** Saved phase: the PUT overwrote an existing article. */
  updated: boolean;
  /**
   * The publisher whose document could be fetched for this tab, or null for an
   * ordinary page. Selects every string the fetch flow uses, so adding one is
   * a message-table entry rather than a branch in here.
   */
  source: FetchSourceKind | null;
  /** Clip waits until the fetch decision is settled. */
  gated: boolean;
  /** The fetch button is on offer — permission not granted, not yet
   * clicked. */
  fetchOffered: boolean;
  /** The document is being fetched right now. */
  fetching: boolean;
  /** A note that outlives any one body: a declined permission, a failed
   * fetch, an abstract-only paper. */
  note: string | null;
  /**
   * The tab is a PDF with no HTML twin, so Clip commits a stub and the body is
   * built during processing (ADR 0026).
   *
   * Its own flag rather than a `preview === null` inference: a null preview is
   * also what a page still being read looks like, and the two must not say the
   * same thing. What this changes is the sentence — the reader is agreeing to
   * an article that will not look like a page clip, and the button should not
   * claim otherwise.
   */
  pdfStub: boolean;
  links: PopupLinks | null;
  /** Remove from Tiro (ADR 0036). Absent, or null, when there is nothing to
   * offer it for — a page this machine never clipped. */
  removal?: RemovalState | null;
  /** The body's drawn figures, and whether Clip is to take their pictures.
   * Absent, or null, when there is no figure to take — or once this popup has
   * taken them, and the body on screen is the one with the pictures in. */
  figures?: { count: number; wanted: boolean } | null;
  /** Clipping: the pictures being taken first. */
  capture?: CaptureRun | null;
  /** What this popup's pictures came to, once it has taken them. */
  captured?: PictureReport | null;
  /** Clipping: snapshots uploaded so far, before the commit that names them. */
  uploading?: { done: number; total: number } | null;
  /** "Add missing lead" (ADR 0053). Absent, or null, on a page this machine
   * never clipped. */
  lead?: LeadState | null;
  /** The body on screen recovered a lead (`ClipPayload.lead`) — the one
   * thing the button could add. */
  leadAvailable?: boolean;
  /** Save as site (ADR 0055). Absent, or null, where a page cannot be kept
   * as one — a PDF, a Tiro page, a tab that cannot be read. */
  site?: SiteState | null;
  /** The clip found little or nothing to read: the page is likelier a tool
   * than an article, and saving it as a site leads (ADR 0055). */
  thin?: boolean;
  /** This machine saved the page as a site before, formatted. */
  siteSavedOn?: string | null;
}

export interface PopupView {
  /** Short header label ("Saved ✓", "Reading…"); empty when nothing fits. */
  label: string;
  labelTone: Tone;
  /** The full sentence under the card, or null. */
  message: string | null;
  messageTone: Tone;
  /** Skeleton caption while the page is being read and nothing is on screen. */
  loading: string | null;
  /** Progress caption while the upload runs; the preview stays visible. */
  progress: string | null;
  preview: {
    meta: string;
    title: string;
    excerpt: string | null;
    warning: string | null;
    note: string | null;
    /** How the preview was built — null while a removal has the card, where
     * "nothing is sent until you clip" would be the wrong thing to say. */
    notice: string | null;
  } | null;
  /** The button that asks for the publisher permission and fetches. Its label
   * names the document, so it comes from here rather than from the one-time
   * localize pass, which runs before the tab's URL has been looked at. */
  sourceFetch: { visible: boolean; label: string };
  /** `primary` is false when the page was clipped before: opening it in Tiro
   * is then the likelier intent, and Re-clip steps back to an outline. */
  clip: { visible: boolean; enabled: boolean; primary: boolean; label: string };
  links: (PopupLinks & { hint: boolean }) | null;
  /** Whether Clip saves the drawn figures as pictures, and what that means. */
  savePictures: {
    visible: boolean;
    checked: boolean;
    label: string;
    hint: string | null;
  };
  /** Stop taking pictures and clip with the ones taken. */
  captureStop: { visible: boolean; label: string };
  /** What the pictures came to, once saved: a sentence, and the pictures. */
  captured: {
    note: string;
    tone: "ok" | "warn";
    thumbnails: { id: string; alt: string }[];
    /** Said for the pictures saved beyond the ones shown, if any. */
    more: string | null;
  } | null;
  remove: RemovalView;
  lead: LeadView;
  site: SiteView;
}

/** Phases an in-flight fetch may repaint. See the derivation below. */
const FETCH_OVERRIDES: ReadonlySet<Phase> = new Set(["ready", "blocked"]);

/**
 * Whether this page is a moment to offer Remove: the article is known to be
 * in the vault from here — this machine clipped it, or has just — and nothing
 * else is under way. Not while the page is being read or fetched, not over a
 * commit, and not after a failed clip, whose own retry is the one on offer.
 */
function removalOfferable(s: PopupState): boolean {
  if (!s.configured || s.fetching) return false;
  // A site just saved from here is known to be in the vault (ADR 0055).
  if (s.site?.step === "saved") return true;
  switch (s.phase) {
    case "saved":
      return true;
    case "ready":
    case "blocked":
      return s.clippedOn !== null;
    default:
      return false;
  }
}

/**
 * Whether this page is a moment to offer "Add missing lead": it was clipped
 * from here before, so its article should be in the vault; the body on
 * screen recovered a lead to add; and nothing else is under way. Not in this
 * popup after a Clip, whose body already carries the lead.
 */
function leadOfferable(s: PopupState): boolean {
  return (
    s.configured &&
    !s.fetching &&
    s.phase === "ready" &&
    s.clippedOn !== null &&
    s.leadAvailable === true
  );
}

/**
 * Whether this page is a moment to offer Save as site (ADR 0055): there is a
 * page to picture — read, or found to hold nothing to clip, which is exactly
 * the page a site is for — and nothing else is under way.
 */
function siteOfferable(s: PopupState): boolean {
  if (!s.configured || s.fetching) return false;
  return s.phase === "ready" || (s.phase === "blocked" && s.thin === true);
}

export function popupView(s: PopupState, m: Messages): PopupView {
  const base = phaseView(s, m);
  const page = {
    offerable: siteOfferable(s),
    thin: s.thin === true,
    savedOn: s.siteSavedOn ?? null,
  };
  const site = siteView(s.site, m, page);
  // A thin page says so where it would say it is ready, and Clip steps back
  // so that saving it as a site is the action in front.
  const view =
    site.offer.visible && page.thin && s.phase === "ready"
      ? {
          ...base,
          message: m.thinPage,
          clip: { ...base.clip, primary: false },
        }
      : base;
  const remove = removalView(s.removal, m, removalOfferable(s));
  if (!remove.active && !remove.settled) {
    if (site.active) return siteMode(view, site, remove, m);
    const lead = leadView(s.lead, m, leadOfferable(s));
    // Adding the lead is a write to this article: Clip, which would write it
    // too, waits for it — and so does a site, which would take the popup.
    return lead.active
      ? {
          ...view,
          clip: { ...view.clip, enabled: false },
          remove: { ...remove, offer: { ...remove.offer, visible: false } },
          lead,
          site: { ...site, offer: { ...site.offer, visible: false } },
        }
      : { ...view, remove, lead, site };
  }
  // A removal under way, or done, is what the popup is about now. The preview
  // stays — it shows what is being removed — and everything that would act on
  // the article goes: Clip most of all, since re-adding an article a moment
  // after removing it should take reopening the popup, not a stray click.
  return {
    ...view,
    label: remove.label?.text ?? view.label,
    labelTone: remove.label?.tone ?? view.labelTone,
    // The card keeps what identifies the article and drops what describes
    // clipping it.
    preview:
      view.preview === null
        ? null
        : { ...view.preview, warning: null, note: null, notice: null },
    message: null,
    loading: null,
    progress: null,
    sourceFetch: { ...view.sourceFetch, visible: false },
    clip: { ...view.clip, visible: false, enabled: false },
    savePictures: { ...view.savePictures, visible: false },
    captureStop: { ...view.captureStop, visible: false },
    captured: null,
    links: null,
    remove,
    lead: leadView(null, m, false),
    site: siteView(null, m, { offerable: false, thin: false, savedOn: null }),
  };
}

/**
 * The popup while it is saving a site (ADR 0055): the site's form, or what
 * became of it, and nothing that acts on an article. The article's preview
 * goes too — the form shows the page as it will be kept, its picture. Remove
 * stays only once the site is saved, where it removes that site.
 */
function siteMode(
  view: Omit<PopupView, "remove" | "lead" | "site">,
  site: SiteView,
  remove: RemovalView,
  m: Messages,
): PopupView {
  return {
    ...view,
    label: site.label?.text ?? view.label,
    labelTone: site.label?.tone ?? view.labelTone,
    message: null,
    loading: null,
    progress: null,
    preview: null,
    sourceFetch: { ...view.sourceFetch, visible: false },
    clip: { ...view.clip, visible: false, enabled: false },
    savePictures: { ...view.savePictures, visible: false },
    captureStop: { ...view.captureStop, visible: false },
    captured: null,
    links: site.links,
    remove:
      site.links !== null
        ? remove
        : { ...remove, offer: { ...remove.offer, visible: false } },
    lead: leadView(null, m, false),
    site,
  };
}

/** Roughly how long capturing takes, rounded to five seconds: the settle each
 * figure waits, the wait for it to draw, and Chrome's capture rate. Said as a
 * span the reader can plan around, not a promise. */
export function captureSeconds(figures: number): number {
  return Math.max(5, Math.round((figures * 2) / 5) * 5);
}

/**
 * Cells the saved pictures fill: two rows of three in the popup. More
 * pictures than cells, and the last cell says how many more instead.
 */
export const THUMBNAIL_CELLS = 6;

/** The order refusals are told in when they are equally many. */
const REFUSAL_ORDER: readonly PictureRefusal[] = [
  "too-big",
  "covered",
  "blank",
  "moving",
  "changed",
  "stopped",
  "too-heavy",
  "error",
];

/**
 * What a clip's pictures came to, for the saved state: one sentence, and the
 * pictures. The reasons figures stayed links come most common first, and only
 * the first that has a remedy gives one — a list of instructions would be read
 * as none.
 */
function capturedView(
  report: PictureReport | null | undefined,
  m: Messages,
): PopupView["captured"] {
  if (report == null) return null;
  const reasons = (Object.entries(report.refused) as [PictureRefusal, number][])
    .filter(([, count]) => count > 0)
    .sort(
      ([a, countA], [b, countB]) =>
        countB - countA || REFUSAL_ORDER.indexOf(a) - REFUSAL_ORDER.indexOf(b),
    );
  const remedy =
    reasons
      .map(([refusal]) => m.pictureRefusals[refusal].remedy)
      .find((said) => said !== null) ?? null;
  const shown =
    report.pictures.length > THUMBNAIL_CELLS
      ? report.pictures.slice(0, THUMBNAIL_CELLS - 1)
      : report.pictures;
  return {
    note: m.picturesOutcome(
      report.shown,
      report.total,
      reasons.map(([refusal, count]) => ({
        count,
        what: m.pictureRefusals[refusal].what,
      })),
      remedy,
    ),
    tone: report.shown === report.total ? "ok" : "warn",
    thumbnails: shown.map((picture, at) => ({
      id: picture.id,
      alt: picture.label || m.pictureAlt(at + 1),
    })),
    more:
      report.pictures.length > shown.length
        ? m.picturesMore(report.pictures.length - shown.length)
        : null,
  };
}

function phaseView(
  s: PopupState,
  m: Messages,
): Omit<PopupView, "remove" | "lead" | "site"> {
  // Null on an ordinary page, where none of these strings are reachable: every
  // one of them is behind `s.source !== null` by way of `gated`, `fetching` or
  // `fetchOffered`, which only a publisher rule ever sets.
  const source = s.source === null ? null : m.fetchSources[s.source];
  const preview =
    s.preview === null
      ? null
      : {
          meta: m.articleMeta(
            s.preview.host,
            s.preview.minutes,
            s.preview.words,
          ),
          title: s.preview.title,
          excerpt:
            s.preview.excerpt.trim() === "" ? null : s.preview.excerpt.trim(),
          warning: s.preview.readabilityFailed ? m.warningReadability : null,
          note: s.note,
          notice:
            s.preview.fromFetch && source !== null
              ? source.notice
              : m.noticePreview,
        };
  /**
   * An in-flight fetch is what the popup is *doing*, whatever phase was last
   * assigned. Derived here rather than assigned there because a body arriving
   * mid-fetch settles the phase on its way in — so pressing Fetch before the
   * tab reported hid the fetch behind whatever verdict that body carried, with
   * no button, no progress, and a gated Clip until the request came back.
   *
   * `blocked` belongs in that set, and leaving it out is what left the bug half
   * fixed: a *tab* verdict — this is a PDF, this could not be read, this never
   * answered — is not settled while the fetch that would replace it is still
   * running. That fetch is the only thing that can clear such a screen.
   *
   * `s.configured` keeps the setup instruction in front of everything, since it
   * is the one block a fetch cannot clear. The refusal cannot collide here at
   * all: it needs a resolved attempt, and a fetch in flight has just replaced
   * the attempt with a fresh one. `clipping`, `saved` and `failed` are left
   * alone because a commit and a fetch cannot overlap — Clip only opens once a
   * fetch has resolved, and no retry is offered after that.
   */
  const phase: Phase =
    s.fetching && s.configured && FETCH_OVERRIDES.has(s.phase)
      ? "reading"
      : s.phase;
  const reclip = s.clippedOn !== null;
  const clipLabel = reclip ? m.reclipButton : m.clipButton;
  // The box, where there are figures to take and a clip could follow.
  const figures =
    s.figures != null && s.figures.count > 0 && s.configured && !s.gated
      ? s.figures
      : null;
  const savePictures: PopupView["savePictures"] =
    figures === null
      ? { visible: false, checked: false, label: m.savePictures, hint: null }
      : {
          visible: true,
          checked: figures.wanted,
          label: m.savePictures,
          hint: figures.wanted
            ? m.picturesHint(figures.count, captureSeconds(figures.count))
            : reclip
              ? m.picturesOffReclip(figures.count)
              : m.picturesOff(figures.count),
        };
  // A clip that takes pictures says so, and how many.
  const clipLabelNow =
    figures?.wanted === true
      ? m.clipWithPictures(figures.count, reclip)
      : clipLabel;
  const clipDisabled = {
    visible: true,
    enabled: false,
    primary: !reclip,
    label: clipLabel,
  };
  const base: Omit<PopupView, "remove" | "lead" | "site"> = {
    label: "",
    labelTone: "neutral",
    message: null,
    messageTone: "neutral",
    loading: null,
    progress: null,
    preview,
    // A tab already showing the document has nothing to fetch; the offer stays
    // only while the gate is waiting on it. Not before Settings are complete
    // either: a clip cannot follow, and the setup block would swallow the
    // fetching feedback, so the click would look like it did nothing.
    sourceFetch: {
      visible:
        s.configured && s.fetchOffered && (s.preview === null || s.gated),
      label: source?.button ?? "",
    },
    clip: clipDisabled,
    links: null,
    savePictures: { ...savePictures, visible: false },
    captureStop: { visible: false, label: m.captureStop },
    captured: null,
  };

  switch (phase) {
    case "blocked": {
      const error = s.problem?.error === true;
      return {
        ...base,
        label: error ? (s.configured ? m.labelCannotClip : m.labelSetUp) : "",
        labelTone: error ? "error" : "neutral",
        message: s.problem?.text ?? null,
        messageTone: error ? "error" : "neutral",
        // A page this cannot clip may still *have* a clip, and that is exactly
        // when the reader wants it: a blob page Tiro refuses is usually one
        // whose file is already in the vault. The `ready` branch has always
        // offered these; blocking should not take them away.
        links:
          s.clippedOn !== null && s.links !== null
            ? { ...s.links, hint: true }
            : null,
      };
    }
    case "reading": {
      // A fetch says so once: in the message where a card is on screen for it
      // to sit under, and in the skeleton's caption where there is none —
      // because the caption there otherwise claims the page is being
      // extracted, which during a fetch is not what is happening.
      const fetched = s.fetching ? (source?.fetching ?? null) : null;
      return {
        ...base,
        label: m.labelReading,
        message: preview === null ? null : fetched,
        loading: preview === null ? (fetched ?? m.loadingExtract) : null,
      };
    }
    case "ready": {
      const clippedOn = s.clippedOn;
      return {
        ...base,
        savePictures,
        label: s.gated
          ? ""
          : clippedOn === null
            ? m.labelReady
            : m.labelSavedOn(clippedOn),
        message: s.gated
          ? (source?.offer ?? null)
          : s.pdfStub
            ? m.pdfWillBeConverted
            : clippedOn === null
              ? m.readyToClip
              : m.alreadyClipped(clippedOn),
        clip: {
          visible: true,
          enabled: s.configured && !s.gated,
          primary: !reclip,
          label: clipLabelNow,
        },
        // The local record says the page was clipped, not that the site has
        // published it — a reopen seconds after a clip is the common case — so
        // the hint stays.
        links:
          clippedOn !== null && s.links !== null
            ? { ...s.links, hint: true }
            : null,
      };
    }
    case "clipping": {
      const capture = s.capture ?? null;
      // Taking the pictures is what the clip is doing first. Stop is the only
      // thing to press: it clips at once with what has been taken.
      if (capture !== null) {
        return {
          ...base,
          label: m.labelCapturing,
          progress:
            capture.step === "placing"
              ? m.capturePlacing
              : capture.stopping
                ? m.captureStopping
                : m.capturingFigure(capture.at, capture.total),
          clip: { ...clipDisabled, visible: false },
          captureStop: {
            visible: capture.step === "capturing" && !capture.stopping,
            label: m.captureStop,
          },
        };
      }
      return {
        ...base,
        label: m.labelSaving,
        progress:
          s.uploading != null && s.uploading.done < s.uploading.total
            ? m.uploadingFigures(s.uploading.done, s.uploading.total)
            : m.loadingSave,
      };
    }
    case "saved":
      return {
        ...base,
        label: s.updated ? m.labelUpdated : m.labelSaved,
        labelTone: "ok",
        message: s.updated ? m.updatedExisting : m.clipped,
        messageTone: "ok",
        clip: {
          visible: false,
          enabled: false,
          primary: !reclip,
          label: clipLabel,
        },
        captured: capturedView(s.captured, m),
        links: s.links === null ? null : { ...s.links, hint: true },
      };
    case "failed": {
      // Pictures taken before a commit failed are kept, and the retry commits
      // them without taking them again; the box goes, since there is nothing
      // left to choose. With none taken, the choice is still open.
      const kept = s.captured?.shown ?? 0;
      return {
        ...base,
        label: m.labelFailed,
        labelTone: "error",
        message: s.problem?.text ?? null,
        messageTone: "error",
        preview:
          base.preview === null
            ? null
            : {
                ...base.preview,
                note:
                  base.preview.note ?? (kept > 0 ? m.picturesKept(kept) : null),
              },
        savePictures,
        // The one path where pressing Clip again is the right move.
        clip: {
          visible: true,
          enabled: s.configured && !s.gated,
          primary: !reclip,
          label: kept > 0 ? m.clipWithPictures(kept, reclip) : clipLabelNow,
        },
      };
    }
  }
}

/** The article's page on the site, from the manifest's homepage. The page
 * exists only after the vault workflow has processed and deployed the clip,
 * which the hint beside the link says. */
export function articleUrl(homepage: string, slug: string): string {
  return new URL(`articles/${slug}/`, homepage).toString();
}

export function vaultFileUrl(
  config: { owner: string; repo: string; branch: string },
  path: string,
): string {
  // Through `pathname` so a branch like `release#1` is encoded rather than
  // read as a fragment; `/` survives, which is what a branch path needs.
  const url = new URL("https://github.com/");
  url.pathname = `/${config.owner}/${config.repo}/blob/${config.branch}/${path}`;
  return url.toString();
}
