import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Window } from "happy-dom";
import { enqueue, type QueuedOp } from "../src/collection-queue.ts";
import type {
  ClipPayload,
  ClipResultMessage,
  CollectionMessage,
} from "../src/messages.ts";
import { DISCLOSURE_VERSION } from "../src/storage.ts";
import type { TiroMarker } from "../src/tiro-page.ts";
import { type FakeGitHub, fakeGitHub } from "./fake-github.ts";
import { makeArea, type StorageAreaMock } from "./helpers.ts";

/**
 * The whole popup, run as Chrome runs it: its real script on its real HTML,
 * against a fake `chrome`, a fake GitHub and a clock the test moves.
 *
 * popup.ts starts work the moment it loads and talks to globals, so it is
 * bundled and called with those globals as arguments. Each popup then has its
 * own document, storage and timers, and nothing leaks into another test file.
 * It also means a test knows nothing of how the popup's source is divided,
 * which is what lets one hold across a change to that.
 *
 * What a test can see is what a reader or the world could: the page, the
 * vault, storage, and `effects`, every call the popup made outside itself, in
 * order.
 */

const EXTENSION = resolve(import.meta.dirname, "..");
const TAB_ID = 7;

/** What the popup reads as a global, passed in by name. */
const GLOBALS = [
  "window",
  "document",
  "chrome",
  "fetch",
  "location",
  "addEventListener",
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "Date",
  "URL",
  "crypto",
  "console",
  "DOMParser",
  "HTMLInputElement",
  "createImageBitmap",
  "OffscreenCanvas",
] as const;

let bundled: Promise<(...globals: unknown[]) => void> | undefined;

function popupScript(): Promise<(...globals: unknown[]) => void> {
  bundled ??= (async () => {
    const built = await Bun.build({
      entrypoints: [resolve(EXTENSION, "src/popup/popup.ts")],
      target: "browser",
      format: "iife",
      // As a production build defines them, so what runs is what ships.
      define: {
        __DEV_FIXTURES__: "false",
        __CLIPPER_COMMIT__: JSON.stringify("popup-build"),
      },
      minify: { syntax: true },
      plugins: [
        {
          name: "no-stylesheets",
          setup(build) {
            build.onLoad({ filter: /\.css$/ }, () => ({
              contents: "",
              loader: "js",
            }));
          },
        },
      ],
    });
    const code = await built.outputs[0]?.text();
    if (code === undefined) throw new Error("the popup did not bundle");
    return new Function(...GLOBALS, code) as (...globals: unknown[]) => void;
  })();
  return bundled;
}

export const VAULT = { owner: "o", repo: "r", branch: "main", token: "t" };
export const NOW = "2026-12-01T12:00:00.000Z";

export function pageClip(over: Partial<ClipPayload> = {}): ClipPayload {
  return {
    url: "https://example.com/story",
    title: "A story",
    excerpt: "What it is about.",
    author: "A. Writer",
    markdown: `${"A sentence of the story. ".repeat(60)}\n`,
    readabilityFailed: false,
    hasMath: false,
    pdfViewer: false,
    latexmlFullText: false,
    markdownSource: false,
    ...over,
  };
}

export interface Effect {
  /** What was called, e.g. `tabs.query`, `inject readTiroMarker`,
   * `github PUT /contents/articles/x/index.md`. */
  name: string;
  detail?: unknown;
}

export interface PopupSetup {
  /** The tab's address. */
  url?: string;
  /** No vault set up when false. */
  configured?: boolean;
  /** The disclosure not yet accepted when false. */
  disclosed?: boolean;
  language?: "en" | "zh";
  /** Seeded into `chrome.storage.local` on top of the settings. */
  storage?: Record<string, unknown>;
  /** Slugs (or `sites/<slug>`) this machine clipped before, and when. */
  clipped?: Record<string, string>;
  vault?: Record<string, string>;
  /** What the tab says about being a Tiro page. */
  marker?: TiroMarker;
  /** What the injected clipper reports; null when it never does. */
  clip?: ClipPayload | null;
  /** Host permissions already held. */
  held?: string[];
  /** The reader's answer when asked for one. */
  grant?: boolean;
  /** Pages the popup may fetch, by URL: a body, or a status. */
  web?: Record<string, string | number>;
  /** Calls that fail, by effect name: a status for a request, else the
   * message to throw. Change it mid-test to let a retry through. */
  fail?: Record<string, number | string>;
}

export interface PopupHandle {
  effects: Effect[];
  /** The effects' names, from the first whose name starts with `from`. */
  names(from?: string): string[];
  github: FakeGitHub;
  storage: StorageAreaMock;
  /** `console.error` calls, by their first argument. */
  errors: string[];
  fail: Record<string, number | string>;
  /** The tab as `chrome.tabs.get` answers for it. */
  tab: { id: number; url: string; active: boolean; windowId: number };
  /** What the next injected clipper reports. */
  page: {
    clip: ClipPayload | null;
    documentId: string;
    /** Rewrites the clip a capture asks for: its body with pictures in. */
    placed: (clip: ClipPayload, ids: string[]) => ClipPayload;
  };
  worker: {
    /** Answers one message; replace it to refuse, or to report a flush. */
    answer: (message: CollectionMessage) => unknown;
  };
  /** Whether the reader can see the element: neither it nor anything around
   * it is hidden. */
  shows(id: string): boolean;
  /** Whether the reader could press it: on screen, and not disabled. */
  offers(id: string): boolean;
  text(id: string): string;
  element(id: string): HTMLElement;
  focused(): string | null;
  /** Press a button the reader could press; throws when they could not. */
  press(id: string): Promise<void>;
  /** The same press, returning before anything the popup awaits. */
  pressNow(id: string): void;
  /** A click delivered whatever the button's state, for guards that must
   * hold even if the view does not. */
  force(id: string): Promise<void>;
  type(id: string, value: string): void;
  tick(id: string, checked: boolean): Promise<void>;
  /** The collection rows: title, and whether ticked. */
  rows(): [string, boolean][];
  tickRow(title: string): Promise<void>;
  submit(id: string): Promise<void>;
  key(key: string): Promise<void>;
  /** Deliver a clip result as if a clipper had sent it. */
  receive(
    message: Partial<ClipResultMessage>,
    from?: { tabId?: number },
  ): Promise<void>;
  /** Make the next effect of this name wait; call the result to let it on. */
  hold(name: string): () => Promise<void>;
  /** Move the clock, running what falls due. */
  advance(ms: number): Promise<void>;
  /** The page goes: what `pagehide` runs. */
  leave(): void;
  settle(): Promise<void>;
}

/** Open the popup over a tab, and wait until it has nothing left to do. */
export async function openPopup(setup: PopupSetup = {}): Promise<PopupHandle> {
  const script = await popupScript();
  const window = new Window({ url: "chrome-extension://tiro/popup.html" });
  window.document.write(
    readFileSync(resolve(EXTENSION, "src/popup/popup.html"), "utf8").replace(
      /<script[\s\S]*?<\/script>/,
      "",
    ),
  );
  const document = window.document as unknown as Document;

  const effects: Effect[] = [];
  const errors: string[] = [];
  const github = fakeGitHub(setup.vault ?? {});
  const fail = { ...setup.fail };
  const held = new Set(setup.held ?? []);
  const holds: { name: string; opened: Promise<void> }[] = [];
  /** Bumped by anything the popup does or hears, so `settle` can tell quiet
   * from a pause. */
  let activity = 0;
  let working = 0;

  function note(name: string, detail?: unknown): void {
    activity += 1;
    effects.push(detail === undefined ? { name } : { name, detail });
  }

  async function untilReleased(name: string): Promise<void> {
    const at = holds.findIndex((hold) => hold.name === name);
    if (at !== -1) await holds.splice(at, 1)[0]?.opened;
  }

  /** One call out of the popup: noted, held or failed as the test asked. */
  async function effect<T>(
    name: string,
    detail: unknown,
    result: () => T | Promise<T>,
  ): Promise<T> {
    note(name, detail);
    await untilReleased(name);
    const failure = fail[name];
    if (typeof failure === "string") throw new Error(failure);
    const value = await result();
    activity += 1;
    return value;
  }

  /* -------------------------------------------------------------- clock */

  let now = Date.parse(NOW);
  let timerId = 0;
  const timers = new Map<
    number,
    { at: number; run: () => void; every?: number }
  >();
  const start = (run: () => void, ms = 0, every?: number): number => {
    timerId += 1;
    timers.set(timerId, {
      at: now + ms,
      run,
      ...(every === undefined ? {} : { every }),
    });
    return timerId;
  };
  class PopupDate extends Date {
    constructor(...args: [] | [string | number | Date]) {
      super(args.length === 0 ? now : args[0]);
    }
    static override now(): number {
      return now;
    }
  }

  /* ------------------------------------------------------------- browser */

  const local = makeArea();
  Object.assign(local.data, {
    ...(setup.configured === false ? {} : { tiroConfig: { ...VAULT } }),
    ...(setup.disclosed === false
      ? {}
      : {
          tiroDisclosure: { version: DISCLOSURE_VERSION, acceptedAt: NOW },
        }),
    tiroLanguage: setup.language ?? "en",
    ...(setup.clipped === undefined
      ? {}
      : {
          tiroClipHistory: Object.fromEntries(
            Object.entries(setup.clipped).map(([slug, at]) => [
              `o/r#main::${slug}`,
              at,
            ]),
          ),
        }),
    ...setup.storage,
  });
  const written = {
    ...local,
    get data() {
      return local.data;
    },
    // Can be held, as `storage.get <key>`, but is not noted: what the popup
    // reads of its own changes nothing outside it.
    get: async (key: Parameters<typeof local.get>[0]) => {
      await untilReleased(`storage.get ${String(key)}`);
      return local.get(key);
    },
    set: (items: Record<string, unknown>) =>
      effect(`storage.set ${Object.keys(items).join(" ")}`, items, () =>
        local.set(structuredClone(items)),
      ),
  };

  const tab = {
    id: TAB_ID,
    url: setup.url ?? "https://example.com/story",
    active: true,
    windowId: 1,
  };
  const listeners: ((message: unknown, sender: unknown) => void)[] = [];
  const page: PopupHandle["page"] = {
    clip:
      setup.clip === undefined
        ? pageClip({ url: tab.url })
        : (setup.clip ?? null),
    documentId: "document-1",
    placed: (clip, ids) => ({
      ...clip,
      markdown: `${clip.markdown}\n${ids.map((id, i) => `![Chart ${i + 1}](./assets/${id}.webp)`).join("\n\n")}\n`,
      snapshots: ids,
    }),
  };
  /** The snapshot request in the page, as `setSnapshotRequest` leaves it. */
  let request: { requestId: string; figures: [number, string][] } | null = null;

  const deliver = (message: unknown, tabId = TAB_ID): void => {
    activity += 1;
    for (const listener of listeners) listener(message, { tab: { id: tabId } });
  };
  /** The injected clipper: reads the page, reports, and never throws. */
  const runClipper = (): void => {
    if (page.clip === null) return;
    const asked = request;
    const payload =
      asked === null
        ? page.clip
        : page.placed(
            page.clip,
            asked.figures.map(([, id]) => id),
          );
    const message: ClipResultMessage = {
      type: "tiro-clip-result",
      payload,
      clipperCommit: "clipper-build",
      documentId: page.documentId,
      ...(asked === null ? {} : { requestId: asked.requestId }),
    };
    queueMicrotask(() => deliver(structuredClone(message)));
  };
  const injected: Record<string, (args: unknown[]) => unknown> = {
    readTiroMarker: () => setup.marker ?? { site: false, payload: null },
    setSnapshotRequest: ([next]) => {
      request = next as typeof request;
    },
    beginCapture: () => 1,
    frameFigure: () => ({
      ok: true,
      rect: { x: 0, y: 0, width: 400, height: 200 },
      innerWidth: 800,
    }),
    endCapture: () => undefined,
  };

  const worker: PopupHandle["worker"] = {
    answer: (message) => {
      if (message.type === "tiro-collection-flush") {
        return {
          ok: true,
          result: {
            pending: 0,
            ok: true,
            committed: null,
            refused: 0,
            deferred: 0,
          },
        };
      }
      // What the real worker does with a toggle, less its pruning.
      const all = (local.data.tiroCollectionQueue ?? {}) as Record<
        string,
        QueuedOp[]
      >;
      local.data.tiroCollectionQueue = {
        ...all,
        "o/r#main": enqueue(
          all["o/r#main"] ?? [],
          message.op,
          message.published,
        ),
      };
      return { ok: true };
    },
  };

  const chrome = {
    storage: { local: written, sync: makeArea() },
    i18n: { getUILanguage: () => "en" },
    runtime: {
      getManifest: () => ({
        version: "9.9.9",
        homepage_url: "https://tiro.example/",
        action: { default_title: "Clip to Tiro" },
      }),
      openOptionsPage: () => effect("openOptionsPage", undefined, () => {}),
      connect: ({ name }: { name: string }) => {
        note(`connect ${name}`);
        return {
          postMessage: (message: { type: string; stage?: string }) =>
            note(
              `port ${name} ${message.stage ?? message.type.replace("tiro-clip-", "")}`,
            ),
          disconnect: () => note(`disconnect ${name}`),
          onMessage: { addListener: () => {} },
          onDisconnect: { addListener: () => {} },
        };
      },
      sendMessage: (message: CollectionMessage) =>
        effect(`send ${message.type}`, message, () => worker.answer(message)),
      onMessage: {
        addListener: (listener: (typeof listeners)[number]) => {
          note("listen");
          listeners.push(listener);
        },
      },
    },
    tabs: {
      query: () => effect("tabs.query", undefined, () => [{ ...tab }]),
      get: () => effect("tabs.get", undefined, () => ({ ...tab })),
      captureVisibleTab: (windowId: number) =>
        effect(
          "tabs.captureVisibleTab",
          windowId,
          () => "data:image/png;base64,AAAA",
        ),
    },
    action: {
      setBadgeText: ({ text }: { text: string }) =>
        effect("action.setBadgeText", text, () => {}),
      setTitle: ({ title }: { title: string }) =>
        effect("action.setTitle", title, () => {}),
    },
    permissions: {
      contains: ({ origins }: { origins: string[] }) =>
        effect("permissions.contains", origins, () =>
          origins.every((origin) => held.has(origin)),
        ),
      request: ({ origins }: { origins: string[] }) =>
        effect("permissions.request", origins, () => {
          if (setup.grant !== true) return false;
          for (const origin of origins) held.add(origin);
          return true;
        }),
    },
    scripting: {
      executeScript: (injection: {
        func?: { name: string };
        files?: string[];
        args?: unknown[];
      }) => {
        // A bundler may number a name it has seen twice.
        const func = injection.func?.name.replace(/\d+$/, "");
        return effect(
          `inject ${func ?? injection.files?.join(" ")}`,
          injection.args,
          () => {
            if (func === undefined) {
              runClipper();
              return [{ result: undefined }];
            }
            const run = injected[func];
            if (run === undefined) throw new Error(`no page function ${func}`);
            return [{ result: run(structuredClone(injection.args ?? [])) }];
          },
        );
      },
    },
  };

  const web = setup.web ?? {};
  const fetchFake = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = String(input);
    if (url.startsWith("data:")) return new Response("png");
    if (!url.startsWith("https://api.github.com/repos/o/r/")) {
      return effect(`fetch ${url}`, undefined, () => {
        const body = web[url] ?? 404;
        return typeof body === "number"
          ? new Response("", { status: body })
          : new Response(body, {
              status: 200,
              headers: { "content-type": "text/html" },
            });
      });
    }
    const path = decodeURIComponent(new URL(url).pathname).slice(
      "/repos/o/r".length,
    );
    const name = `github ${init?.method ?? "GET"} ${path}`;
    const detail =
      init?.body === undefined ? undefined : JSON.parse(String(init.body));
    return effect(name, detail, () => {
      const status = fail[name];
      return typeof status === "number"
        ? new Response(JSON.stringify({ message: "refused" }), { status })
        : github.fetch(input, init);
    });
  };

  /* ------------------------------------------------- images and identity */

  let objectUrls = 0;
  class PopupURL extends URL {
    static override createObjectURL(): string {
      objectUrls += 1;
      note("createObjectURL");
      return `blob:tiro/${objectUrls}`;
    }
    static override revokeObjectURL(url: string): void {
      note("revokeObjectURL", url);
    }
  }
  let uuids = 0;
  const cryptoFake = {
    randomUUID: () => {
      uuids += 1;
      return `uuid-${uuids}`;
    },
    subtle: {
      // Really asynchronous, unlike everything else here, so counted.
      digest: async (algorithm: string, bytes: BufferSource) => {
        working += 1;
        try {
          return await crypto.subtle.digest(algorithm, bytes);
        } finally {
          working -= 1;
          activity += 1;
        }
      },
    },
  };
  let encoded = 0;
  class Canvas {
    getContext() {
      return {
        drawImage: () => {},
        // Two colours, so nothing is refused as blank — unless asked.
        getImageData: () => ({
          data:
            fail.canvas === "blank"
              ? new Uint8ClampedArray(8)
              : new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]),
        }),
      };
    }
    async convertToBlob() {
      encoded += 1;
      return new Blob([`picture ${encoded}`], { type: "image/webp" });
    }
  }

  const globals: Record<(typeof GLOBALS)[number], unknown> = {
    window,
    document,
    chrome,
    fetch: fetchFake,
    location: { search: "" },
    addEventListener: window.addEventListener.bind(window),
    setTimeout: (run: () => void, ms?: number) => start(run, ms),
    clearTimeout: (id: number) => timers.delete(id),
    setInterval: (run: () => void, ms: number) => start(run, ms, ms),
    clearInterval: (id: number) => timers.delete(id),
    Date: PopupDate,
    URL: PopupURL,
    crypto: cryptoFake,
    console: {
      ...console,
      error: (first: unknown) => errors.push(String(first)),
    },
    DOMParser: window.DOMParser,
    HTMLInputElement: window.HTMLInputElement,
    createImageBitmap: async () => ({
      width: 1600,
      height: 900,
      close: () => {},
    }),
    OffscreenCanvas: Canvas,
  };

  /** Until several turns of the event loop pass with nothing happening. */
  async function settle(): Promise<void> {
    for (let quiet = 0; quiet < 6; ) {
      const before = activity;
      await new Promise((resume) => setImmediate(resume));
      quiet = working === 0 && activity === before ? quiet + 1 : 0;
    }
  }

  const element = (id: string): HTMLElement => {
    const found = document.getElementById(id);
    if (found === null) throw new Error(`no #${id} in the popup`);
    return found;
  };
  const shows = (id: string): boolean => {
    for (
      let at: HTMLElement | null = element(id);
      at !== null;
      at = at.parentElement
    ) {
      if (at.hidden) return false;
    }
    return true;
  };
  const offers = (id: string): boolean =>
    shows(id) && !(element(id) as HTMLButtonElement).disabled;
  const click = (id: string): void => {
    note(`press ${id}`);
    // A plain event, not a mouse one: a disabled button swallows those, and
    // `force` is there to get past exactly that.
    element(id).dispatchEvent(
      new window.Event("click", {
        bubbles: true,
        cancelable: true,
      }) as unknown as Event,
    );
  };
  const pressNow = (id: string): void => {
    if (!offers(id)) throw new Error(`#${id} cannot be pressed`);
    click(id);
  };
  const change = (input: HTMLInputElement, checked: boolean): void => {
    note(`tick ${input.id || input.dataset.id} ${checked}`);
    input.checked = checked;
    input.dispatchEvent(
      new window.Event("change", { bubbles: true }) as unknown as Event,
    );
  };
  const rowInputs = (): HTMLInputElement[] => [
    ...element("collection-list").querySelectorAll("input"),
  ];

  script(...GLOBALS.map((name) => globals[name]));
  await settle();

  return {
    effects,
    names(from) {
      const names = effects.map(({ name }) => name);
      if (from === undefined) return names;
      const at = names.findIndex((name) => name.startsWith(from));
      return at === -1 ? [] : names.slice(at);
    },
    github,
    storage: local,
    errors,
    fail,
    tab,
    page,
    worker,
    shows,
    offers,
    text: (id) => (element(id).textContent ?? "").trim(),
    element,
    focused: () => document.activeElement?.id || null,
    async press(id) {
      pressNow(id);
      await settle();
    },
    pressNow,
    async force(id) {
      click(id);
      await settle();
    },
    type(id, value) {
      (element(id) as HTMLInputElement).value = value;
    },
    async tick(id, checked) {
      change(element(id) as HTMLInputElement, checked);
      await settle();
    },
    rows: () =>
      rowInputs().map((input) => [input.dataset.title ?? "", input.checked]),
    async tickRow(title) {
      const input = rowInputs().find((row) => row.dataset.title === title);
      if (input === undefined) throw new Error(`no collection "${title}"`);
      if (input.disabled) throw new Error(`"${title}" is locked`);
      change(input, !input.checked);
      await settle();
    },
    async submit(id) {
      note(`submit ${id}`);
      element(id).dispatchEvent(
        new window.Event("submit", {
          bubbles: true,
          cancelable: true,
        }) as unknown as Event,
      );
      await settle();
    },
    async key(key) {
      note(`key ${key}`);
      document.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
        }) as unknown as Event,
      );
      await settle();
    },
    async receive(message, { tabId } = {}) {
      note("receive");
      deliver(
        {
          type: "tiro-clip-result",
          payload: pageClip({ url: tab.url }),
          clipperCommit: "clipper-build",
          documentId: page.documentId,
          ...message,
        },
        tabId,
      );
      await settle();
    },
    hold(name) {
      let open = (): void => {};
      const opened = new Promise<void>((resume) => {
        open = resume;
      });
      holds.push({ name, opened });
      return async () => {
        open();
        await settle();
      };
    },
    async advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = [...timers]
          .filter(([, timer]) => timer.at <= until)
          .sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (due === undefined) break;
        const [id, timer] = due;
        now = Math.max(now, timer.at);
        if (timer.every === undefined) timers.delete(id);
        else timer.at += timer.every;
        timer.run();
        await settle();
      }
      now = until;
    },
    leave() {
      window.dispatchEvent(new window.Event("pagehide"));
    },
    settle,
  };
}
