import type { QueuedOp } from "../collection-queue.ts";
import type { PictureReport } from "../figure-capture.ts";
import type { Messages } from "../i18n.ts";
import type { TiroPage } from "../tiro-page.ts";
import type {
  AfterClip,
  ArticlePage,
  CollectionsState,
} from "./collections-view.ts";
import type { LeadState, LeadStep } from "./lead-view.ts";
import type { RemovalState, RemovalStep } from "./removal-view.ts";
import type { CaptureRun, PopupState } from "./view.ts";

/**
 * Canned states for eyeballing the popup outside a real clip:
 * `popup.html?state=<name>[&lang=zh]` in a development build
 * (`bun run build:dev`). UI sentences come from the selected message table so
 * the Chinese check is a Chinese page; article content stays as clipped.
 * Never bundled into a production build — only dev-fixtures.ts imports this
 * module, and popup.ts imports that behind `__DEV_FIXTURES__`.
 */
const preview = {
  title: "Harness Engineering for Self-Improvement",
  host: "lilianweng.github.io",
  words: 6812,
  minutes: 28,
  excerpt:
    "Recursive self-improvement dates back to I. J. Good. This post looks at the harness around a model — orchestration, memory, tools — as the layer where most recent self-improvement research actually happens.",
  readabilityFailed: false,
  fromFetch: false,
};

/** An article whose figures its own script draws (ADR 0039). */
const figures = {
  title: "How Machines Learned Precision",
  host: "glinscott.github.io",
  words: 7105,
  minutes: 30,
  excerpt:
    "How do you make an accurate machine without one to copy? Explore flat surfaces, screw-cutting lathes, and millionth-of-an-inch measurements through interactive 3D figures.",
  readabilityFailed: false,
  fromFetch: false,
};

/** A Clip taking the 29 pictures, at one step. */
function capture(
  step: CaptureRun["step"],
  extra: Partial<CaptureRun> = {},
): CaptureRun {
  return { step, at: 0, total: 29, stopping: false, ...extra };
}

/** Stand-in pictures for the saved state: the real ones are blobs the popup
 * made from the tab, which a fixture has no tab to make. */
function pictures(count: number): PictureReport["pictures"] {
  return Array.from({ length: count }, (_, at) => ({
    id: (at + 1).toString(16).padStart(12, "0"),
    label: at === 0 ? "A lathe cutting a thread" : "",
  }));
}

/** Stand-in pictures for the saved state's thumbnails, by the ids
 * `pictures` gives: small drawings of a figure, since the real ones are
 * blobs made from a tab. */
export function standInPictures(): [string, string][] {
  return Array.from({ length: 29 }, (_, at) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="#f4f1ea"/><path d="M12 84 L52 ${60 - at} L92 ${40 + at} L148 16" stroke="#8a5a2b" stroke-width="3" fill="none"/><text x="12" y="20" font-size="12" fill="#555">Figure ${at + 1}</text></svg>`;
    return [
      (at + 1).toString(16).padStart(12, "0"),
      `data:image/svg+xml,${encodeURIComponent(svg)}`,
    ];
  });
}

/** What 29 figures came to, shown and refused. */
function report(
  shown: number,
  refused: PictureReport["refused"] = {},
): PictureReport {
  return { total: 29, shown, refused, pictures: pictures(shown) };
}

const links = {
  site: "https://tiro.ainaive.com/articles/lilianweng-github-io-posts-2026-07-04-harness-2c589c36/",
  vault:
    "https://github.com/hutusi/tiro-vault/blob/main/articles/lilianweng-github-io-posts-2026-07-04-harness-2c589c36/index.md",
};

/** Remove from Tiro (ADR 0036) at one step, for the vault the links name. */
function removal(
  step: RemovalStep,
  extra: Partial<RemovalState> = {},
): RemovalState {
  return {
    step,
    vault: "hutusi/tiro-vault",
    title: null,
    problem: null,
    ...extra,
  };
}

/** Add missing lead (ADR 0053) at one step, for the vault the links name. */
function lead(step: LeadStep, extra: Partial<LeadState> = {}): LeadState {
  return { step, vault: "hutusi/tiro-vault", problem: null, ...extra };
}

const base: PopupState = {
  phase: "ready",
  configured: true,
  preview,
  problem: null,
  clippedOn: null,
  updated: false,
  source: null,
  gated: false,
  fetchOffered: false,
  fetching: false,
  note: null,
  pdfStub: false,
  links: null,
};

export function fixtures(m: Messages): Record<string, PopupState> {
  return {
    reading: { ...base, phase: "reading", preview: null },
    ready: base,
    "ready-zh": {
      ...base,
      preview: {
        ...preview,
        title: "科技爱好者周刊（第 320 期）",
        host: "www.ruanyifeng.com",
        words: 2400,
        minutes: 6,
        excerpt:
          "本周话题：AI 编程助手对初级工程师就业的影响、几个值得关注的开源工具，以及读者来信精选。",
      },
    },
    "ready-raw": {
      ...base,
      preview: { ...preview, readabilityFailed: true, excerpt: "" },
    },
    already: {
      ...base,
      clippedOn: "Sep 2, 2026",
      links,
      removal: removal("offered"),
    },
    clipping: { ...base, phase: "clipping" },
    // Pictures of drawn figures, taken by Clip (ADR 0039, ADR 0045), on the
    // article that prompted them.
    "clip-pictures": {
      ...base,
      preview: figures,
      figures: { count: 29, wanted: true },
    },
    "clip-pictures-off": {
      ...base,
      preview: figures,
      figures: { count: 29, wanted: false },
    },
    "reclip-pictures-off": {
      ...base,
      preview: figures,
      clippedOn: "Oct 8, 2026",
      links,
      figures: { count: 29, wanted: false },
    },
    capturing: {
      ...base,
      phase: "clipping",
      preview: figures,
      capture: capture("capturing", { at: 7 }),
    },
    "capture-stopping": {
      ...base,
      phase: "clipping",
      preview: figures,
      capture: capture("capturing", { at: 7, stopping: true }),
    },
    "capture-placing": {
      ...base,
      phase: "clipping",
      preview: figures,
      capture: capture("placing"),
    },
    "uploading-figures": {
      ...base,
      phase: "clipping",
      preview: figures,
      uploading: { done: 12, total: 27 },
    },
    "saved-pictures": {
      ...base,
      phase: "saved",
      preview: figures,
      links,
      captured: report(29),
    },
    "saved-pictures-partial": {
      ...base,
      phase: "saved",
      preview: figures,
      links,
      captured: report(27, { "too-big": 2 }),
    },
    "saved-pictures-mixed": {
      ...base,
      phase: "saved",
      preview: figures,
      links,
      captured: report(24, { "too-big": 3, covered: 1, blank: 1 }),
    },
    "saved-pictures-lost": {
      ...base,
      phase: "saved",
      preview: figures,
      links,
      captured: report(0, { changed: 29 }),
    },
    "saved-pictures-stopped": {
      ...base,
      phase: "saved",
      preview: figures,
      links,
      captured: report(7, { stopped: 22 }),
    },
    "failed-pictures": {
      ...base,
      phase: "failed",
      preview: figures,
      problem: { text: m.errHttp(502), error: true },
      captured: report(27, { "too-big": 2 }),
    },
    saved: { ...base, phase: "saved", links, removal: removal("offered") },
    updated: {
      ...base,
      phase: "saved",
      updated: true,
      links,
      removal: removal("offered"),
    },
    // Remove from Tiro, step by step, from a page this machine clipped.
    "remove-checking": {
      ...base,
      clippedOn: "Sep 2, 2026",
      links,
      removal: removal("checking"),
    },
    "remove-confirm": {
      ...base,
      clippedOn: "Sep 2, 2026",
      links,
      removal: removal("confirming", { title: preview.title }),
    },
    // Frontmatter the lookup could not read: still removable, untitled.
    "remove-confirm-untitled": {
      ...base,
      clippedOn: "Sep 2, 2026",
      links,
      removal: removal("confirming"),
    },
    removing: {
      ...base,
      phase: "saved",
      links,
      removal: removal("removing"),
    },
    removed: {
      ...base,
      clippedOn: "Sep 2, 2026",
      links,
      removal: removal("removed"),
    },
    "remove-gone": {
      ...base,
      clippedOn: "Sep 2, 2026",
      links,
      removal: removal("gone"),
    },
    "remove-failed": {
      ...base,
      clippedOn: "Sep 2, 2026",
      links,
      removal: removal("failed", { problem: m.errTokenInvalid }),
    },
    "remove-failed-collection": {
      ...base,
      clippedOn: "Sep 2, 2026",
      links,
      removal: removal("failed", {
        problem: m.errRemoveCollection("collections/reading-notes.md"),
      }),
    },
    // A page clipped before the clipper kept its lead (ADR 0052, 0053).
    ...Object.fromEntries(
      (
        [
          ["offered", {}],
          ["adding", {}],
          ["added", {}],
          ["unchanged", {}],
          ["absent", {}],
          ["refused", {}],
          ["failed", { problem: m.errTokenInvalid }],
        ] as const
      ).map(([step, extra]) => [
        `lead-${step}`,
        {
          ...base,
          clippedOn: "Sep 2, 2026",
          links,
          removal: removal("offered"),
          lead: lead(step, extra),
          leadAvailable: true,
        },
      ]),
    ),
    // Just clipped: GitHub's read side has not caught up yet.
    "remove-not-yet": {
      ...base,
      phase: "saved",
      links,
      removal: removal("failed", { problem: m.removeNotYetVisible }),
    },
    failed: {
      ...base,
      phase: "failed",
      problem: { text: m.errTokenInvalid, error: true },
    },
    unconfigured: {
      ...base,
      phase: "blocked",
      configured: false,
      problem: { text: m.settingsFirst, error: true },
    },
    pdf: {
      ...base,
      preview: null,
      pdfStub: true,
    },
    "arxiv-offer": {
      ...base,
      source: "arxiv",
      preview: {
        ...preview,
        title: "KAN: Kolmogorov–Arnold Networks",
        host: "arxiv.org",
        words: 380,
        minutes: 2,
      },
      gated: true,
      fetchOffered: true,
    },
    // The tab is Chrome's PDF viewer and the fetch is already running. The
    // verdict is about the tab, and the fetch is the only thing that can clear
    // it — so this must not sit on the offer to do what is in progress.
    "arxiv-pdf-fetching": {
      ...base,
      source: "arxiv",
      phase: "blocked",
      preview: null,
      problem: { text: m.fetchSources.arxiv.offer, error: false },
      fetching: true,
    },
    "arxiv-fetching": {
      ...base,
      source: "arxiv",
      phase: "reading",
      fetching: true,
    },
    "arxiv-abstract": {
      ...base,
      source: "arxiv",
      preview: { ...preview, host: "arxiv.org", fromFetch: true },
      note: m.fetchSources.arxiv.partial,
    },
    // The other publisher, in the two states its flow can be seen in. A
    // GitHub file has no partial answer to show: the bytes arrive or they
    // do not.
    "github-offer": {
      ...base,
      source: "github",
      preview: {
        ...preview,
        title: "Simple Made Easy",
        host: "github.com",
        words: 9600,
        minutes: 42,
      },
      gated: true,
      fetchOffered: true,
    },
    "github-fetching": {
      ...base,
      source: "github",
      phase: "reading",
      fetching: true,
    },
    // A retry in flight over the preview the refusal left on screen. The
    // caption is the whole point: before the attempt was reset wholesale, this
    // painted the refusal instead and the retry looked like it did nothing.
    "github-retrying": {
      ...base,
      source: "github",
      phase: "reading",
      preview: { ...preview, title: "Simple Made Easy", host: "github.com" },
      fetching: true,
    },
    // The dead end: the fetch answered and the file did not arrive, so the
    // rendering on screen is not something to commit. The offer comes back so
    // the denial can be reconsidered or the failure retried.
    "github-refused": {
      ...base,
      source: "github",
      phase: "blocked",
      preview: { ...preview, title: "Simple Made Easy", host: "github.com" },
      problem: {
        text: m.fetchSources.github.instead(
          "https://raw.githubusercontent.com/matthiasn/talk-transcripts/master/Hickey_Rich/SimpleMadeEasy.md",
        ),
        error: true,
      },
      note: m.fetchSources.github.denied,
      gated: true,
      fetchOffered: true,
    },
    ...siteFixtures(m),
  };
}

/** A stand-in screenshot for the site form: the real one is a blob made from
 * the tab, which a fixture has no tab to make. */
const SITE_SHOT = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#dfe8ee"/><path d="M40 30 C100 50 120 20 180 40 S280 30 300 60 L310 110 C250 100 200 130 150 115 S60 100 30 80 Z" fill="#e9dfc4" stroke="#8a7a55"/><g fill="#9b2c2c"><circle cx="100" cy="64" r="5"/><circle cx="165" cy="80" r="5"/><circle cx="220" cy="58" r="5"/></g><rect y="180" width="320" height="20" fill="#33302b"/></svg>',
)}`;

/** Save as site (ADR 0055), at one step: `?state=site-form` and friends. */
function siteFixtures(m: Messages): Record<string, PopupState> {
  const map = {
    title: "Battles of the Roman Republic",
    host: "iosiflazaridis.github.io",
    words: 38,
    minutes: 1,
    excerpt: "",
    readabilityFailed: true,
    fromFetch: false,
  };
  const site: NonNullable<PopupState["site"]> = {
    step: "offered",
    vault: "hutusi/tiro-vault",
    existing: false,
    shot: null,
    description: null,
    problem: null,
    links: null,
    updated: false,
  };
  const form = {
    ...site,
    step: "form" as const,
    shot: SITE_SHOT,
    description:
      "An interactive map of the battles Rome fought, with a timeline you can scrub.",
  };
  const siteLinks = {
    site: "https://tiro.ainaive.com/sites/iosiflazaridis-github-io-battles-of-the-romans-7c1d2e4f/",
    vault:
      "https://github.com/hutusi/tiro-vault/blob/main/sites/iosiflazaridis-github-io-battles-of-the-romans-7c1d2e4f/index.md",
  };
  return {
    /** An ordinary page: Save as site beside a primary Clip. */
    "site-offer": { ...base, site },
    /** Little text: the site leads. */
    "thin-page": { ...base, preview: map, site, thin: true },
    /** Nothing to clip at all: once a dead end, now the offer. */
    "nothing-to-clip-site": {
      ...base,
      phase: "blocked",
      preview: null,
      problem: { text: m.nothingToClipSite, error: false },
      site,
      thin: true,
    },
    "site-capturing": {
      ...base,
      preview: map,
      site: { ...site, step: "capturing" },
      thin: true,
    },
    "site-form": { ...base, preview: map, site: form, thin: true },
    "site-form-existing": {
      ...base,
      preview: map,
      site: { ...form, existing: true },
      thin: true,
    },
    "site-saving": {
      ...base,
      preview: map,
      site: { ...form, step: "saving" },
      thin: true,
    },
    "site-saved": {
      ...base,
      preview: map,
      site: { ...form, step: "saved", links: siteLinks },
      removal: removal("offered", { kind: "site" }),
      thin: true,
    },
    "site-failed": {
      ...base,
      preview: map,
      site: { ...form, step: "failed", problem: m.errNetwork },
      thin: true,
    },
    "site-blank": {
      ...base,
      preview: map,
      site: { ...site, step: "failed", problem: m.siteShotBlank },
      thin: true,
    },
    "site-saved-before": {
      ...base,
      preview: map,
      site,
      thin: true,
      siteSavedOn: "Oct 20",
    },
  };
}

/**
 * The popup on a Tiro page (ADR 0029), by name: `popup.html?collections=<name>`
 * in a `build:dev` build. Same contract as the clip fixtures above — painted
 * before any `chrome.*` call, so `dist/` served over plain HTTP shows them.
 */
export function collectionFixtures(): Record<string, CollectionsState> {
  const at = "2026-09-22T10:00:00.000Z";
  const article: TiroPage = {
    kind: "article",
    slug: "example-net-papers-attention-notes-278b43cb",
    member: ["reading-notes"],
    catalog: [
      { id: "favorites", title: "收藏" },
      { id: "reading-notes", title: "重读清单" },
      { id: "empty-shelf", title: "空书架" },
    ],
  };
  const op = (
    id: string,
    collection: string,
    action: "add" | "remove",
    state: "pending" | "sent",
    title?: string,
  ): QueuedOp => ({
    id,
    collection,
    slug: article.slug,
    action,
    at,
    state,
    ...(title === undefined ? {} : { title }),
  });
  const idle = { status: null, syncing: false, report: null };
  // What every state has unless it says otherwise: nothing stranded in the
  // popup, and the last save reached the worker.
  const reached = { unrecorded: 0, saveUnreachable: false };
  const pending = [
    op("1", "favorites", "add", "pending"),
    op("2", "reading-notes", "remove", "pending"),
  ];
  const states: Record<
    string,
    Omit<CollectionsState, "unrecorded" | "saveUnreachable"> &
      Partial<Pick<CollectionsState, "unrecorded" | "saveUnreachable">>
  > = {
    article: { page: article, queue: [], ...idle },
    "no-favorites-yet": {
      page: { ...article, catalog: article.catalog.slice(1) },
      queue: [],
      ...idle,
    },
    pending: { page: article, queue: pending, ...idle },
    created: {
      page: article,
      queue: [op("3", "collection-4f1c2a9e", "add", "pending", "待读 · 长文")],
      ...idle,
    },
    saving: {
      page: article,
      queue: pending,
      status: null,
      syncing: true,
      report: null,
    },
    saved: {
      page: article,
      queue: [op("1", "favorites", "add", "sent")],
      status: { at, ok: true },
      syncing: false,
      report: {
        pending: 1,
        ok: true,
        committed: "c0ffee",
        refused: 0,
        deferred: 0,
      },
    },
    refused: {
      page: article,
      queue: [],
      status: { at, ok: true, refused: 1 },
      syncing: false,
      report: {
        pending: 1,
        ok: true,
        committed: null,
        refused: 1,
        deferred: 0,
      },
    },
    failed: {
      page: article,
      queue: pending,
      status: { at, ok: false, error: "Bad credentials", httpStatus: 401 },
      syncing: false,
      report: null,
    },
    site: { page: { kind: "tiro" }, queue: [], ...idle },
    "not-recorded": { page: article, queue: pending, ...idle, unrecorded: 1 },
    "save-unreachable": {
      page: article,
      queue: pending,
      ...idle,
      saveUnreachable: true,
    },
    // Remove from Tiro on a Tiro article page (ADR 0036).
    "remove-offered": {
      page: article,
      queue: [],
      ...idle,
      removal: removal("offered"),
    },
    "remove-confirm": {
      page: article,
      queue: pending,
      ...idle,
      removal: removal("confirming", { title: "注意力机制笔记" }),
    },
    // Frontmatter the lookup could not read: the card carries its heading
    // alone.
    "remove-confirm-untitled": {
      page: article,
      queue: [],
      ...idle,
      removal: removal("confirming"),
    },
    removing: {
      page: article,
      queue: [],
      ...idle,
      removal: removal("removing"),
    },
    removed: {
      page: article,
      queue: [],
      ...idle,
      removal: removal("removed"),
    },
    "remove-gone": {
      page: article,
      queue: [],
      ...idle,
      removal: removal("gone"),
    },
  };
  return Object.fromEntries(
    Object.entries(states).map(([name, state]) => [
      name,
      { ...reached, ...state },
    ]),
  );
}

/**
 * The collections offered under a clip just saved (ADR 0037), by name:
 * `popup.html?state=saved&after-clip=<name>` in a `build:dev` build. The clip
 * fixture paints the card; this paints the panel under it.
 */
export function afterClipFixtures(): Record<
  string,
  { afterClip: AfterClip; state: Omit<CollectionsState, "page"> }
> {
  const at = "2026-09-22T10:00:00.000Z";
  const slug = "lilianweng-github-io-posts-2026-07-04-harness-2c589c36";
  // No favorites.md yet: the row is still offered, titled from the messages.
  const fresh: ArticlePage = {
    kind: "article",
    slug,
    member: [],
    catalog: [
      { id: "reading-notes", title: "重读清单" },
      { id: "agents", title: "Agents" },
    ],
  };
  const quiet = {
    queue: [] as QueuedOp[],
    status: null,
    syncing: false,
    report: null,
    unrecorded: 0,
    saveUnreachable: false,
  };
  const ticked: QueuedOp[] = [
    {
      id: "1",
      collection: "favorites",
      slug,
      action: "add",
      at,
      state: "pending",
      title: "Favorites",
    },
    {
      id: "2",
      collection: "collection-4f1c2a9e",
      slug,
      action: "add",
      at,
      state: "pending",
      title: "待读 · 长文",
    },
  ];
  const ready = (
    page: ArticlePage,
    unreadable: readonly string[] = [],
  ): AfterClip => ({
    state: "ready",
    page,
    unreadable,
  });
  return {
    loading: { afterClip: { state: "loading" }, state: quiet },
    failed: { afterClip: { state: "failed" }, state: quiet },
    ready: { afterClip: ready(fresh), state: quiet },
    // A re-clip: the vault already has it on a shelf.
    reclip: {
      afterClip: ready({ ...fresh, member: ["reading-notes"] }),
      state: quiet,
    },
    ticked: { afterClip: ready(fresh), state: { ...quiet, queue: ticked } },
    // favorites.md does not parse: unlike a missing one, it is not offered.
    unreadable: {
      afterClip: ready(fresh, ["favorites", "Old_Notes"]),
      state: quiet,
    },
    // Save now ran before GitHub showed the new article.
    deferred: {
      afterClip: ready(fresh),
      state: {
        ...quiet,
        queue: ticked.slice(0, 1),
        status: { at, ok: true },
        report: {
          pending: 1,
          ok: true,
          committed: null,
          refused: 0,
          deferred: 1,
        },
      },
    },
  };
}
