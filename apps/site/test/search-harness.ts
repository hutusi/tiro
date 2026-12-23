import { readFileSync } from "node:fs";
import { Window } from "happy-dom";

/**
 * The search page's script, run against the elements it looks for, with
 * Pagefind and the address bar played by the test.
 *
 * Every answer Pagefind gives is held until the test releases it, because
 * what this page has got wrong before is order: an answer that arrives after
 * the reader has typed something else, or a second click while the first is
 * still loading.
 */

export interface FakeMeta {
  title: string;
  title_zh?: string;
  domain?: string;
  minutes?: string;
  date?: string;
  kind?: string;
  thumb?: string;
  category?: string;
  tags?: string;
}

export interface FakeResult {
  url: string;
  meta: FakeMeta;
  excerpt: string;
}

/** A result whose body loads when, and if, the test says so. */
export interface HeldBody {
  data: () => Promise<FakeResult>;
  release: () => void;
  fail: () => void;
  asked: () => number;
}

type Response = { results: { data: () => Promise<FakeResult> }[] } | null;

export interface HeldSearch {
  term: string;
  options: unknown;
  wait: unknown;
  answer: (response: Response) => Promise<void>;
  fail: () => Promise<void>;
}

export const LABELS = {
  results: "篇结果",
  site: "网站",
  more: "显示更多",
  remaining: "还有 {n} 篇",
  retry: "加载失败，点击重试",
};

/** What the page serves before its script runs, as `search.astro` writes it. */
const MARKUP = `
  <input id="q" type="search" autocomplete="off">
  <button type="button" id="q-clear" hidden></button>
  <section id="tag-matches">
    <h2 id="tag-heading" data-idle="常用标签" data-busy="标签">常用标签</h2>
    <div id="tag-chips"><a class="chip" href="/tags/served/">served</a></div>
  </section>
  <section id="article-matches" hidden>
    <h2>文章<span id="search-count"></span></h2>
    <ol id="search-results"></ol>
    <p id="search-none" hidden></p>
    <button id="search-more" type="button" hidden></button>
  </section>
  <p id="search-notice" hidden></p>`;

/** Let everything already resolved reach the page. */
export const settle = () => new Promise<void>((r) => setTimeout(r, 0));

export function result(
  title: string,
  meta: Partial<FakeMeta> = {},
): FakeResult {
  return { url: `/articles/${title}/`, meta: { title, ...meta }, excerpt: "…" };
}

/** `n` results whose bodies load at once. */
export function loaded(n: number, name = "r") {
  return Array.from({ length: n }, (_, i) => {
    const body = result(`${name}${i + 1}`);
    return { data: async () => body };
  });
}

export function held(body: FakeResult): HeldBody {
  let count = 0;
  const gate = Promise.withResolvers<FakeResult>();
  return {
    data: () => {
      count++;
      return gate.promise;
    },
    release: () => gate.resolve(body),
    fail: () => gate.reject(new Error("fetch failed")),
    asked: () => count,
  };
}

export interface PageOptions {
  tags?: { l: string; h: string; n: number }[];
  /** The query string the page is opened with. */
  search?: string;
  /** Which step of loading Pagefind fails, if any. */
  broken?: "import" | "options" | "init";
  /** Hold Pagefind's import until `ready()`. */
  slow?: boolean;
  /** What the reader has left in the box by the time the page's script runs:
   * `""` when they typed and erased. */
  typed?: string;
  /** They got there before even the script beside the box. */
  early?: boolean;
}

/** The script beside the box, which puts the address's query in it. */
function boxScript(): string {
  const page = readFileSync(
    new URL("../src/pages/search.astro", import.meta.url),
    "utf8",
  );
  const body =
    /<input\s+id="q"[^>]*\/>[\s\S]*?<script is:inline>([\s\S]*?)<\/script>/.exec(
      page,
    )?.[1];
  if (!body?.includes('getElementById("q")')) throw new Error("no box script");
  return body;
}

function script(): string {
  const page = readFileSync(
    new URL("../src/pages/search.astro", import.meta.url),
    "utf8",
  );
  const body = /<script\s+define:vars=\{\{[\s\S]*?\}\}\s*>([\s\S]*?)<\/script>/
    .exec(page)?.[1]
    ?.replace('import("/pagefind/pagefind.js")', "loadPagefind()");
  if (!body?.includes("loadPagefind()")) throw new Error("no search script");
  return body;
}

export function openSearch(options: PageOptions = {}) {
  const {
    tags = [],
    search = "",
    broken,
    slow = false,
    typed,
    early = false,
  } = options;
  const window = new Window({ url: `https://tiro.ainaive.com/search/` });
  const document = window.document;
  document.body.innerHTML = MARKUP;

  const calls: string[] = [];
  const searches: HeldSearch[] = [];
  const gate = Promise.withResolvers<void>();
  if (!slow) gate.resolve();
  const step = (name: "import" | "options" | "init") => {
    if (broken === name) throw new Error(`${name} failed`);
  };
  const loadPagefind = async () => {
    calls.push("import");
    await gate.promise;
    step("import");
    return {
      options: async (value: unknown) => {
        calls.push(`options ${JSON.stringify(value)}`);
        step("options");
      },
      init: async () => {
        calls.push("init");
        step("init");
      },
      debouncedSearch: (term: string, opts: unknown, wait: unknown) => {
        const reply = Promise.withResolvers<Response>();
        searches.push({
          term,
          options: opts,
          wait,
          answer: (response) => {
            reply.resolve(response);
            return settle();
          },
          fail: () => {
            reply.reject(new Error("search failed"));
            return settle();
          },
        });
        return reply.promise;
      },
    };
  };

  const went: string[] = [];
  const location = {
    href: `https://tiro.ainaive.com/search/${search}`,
    search,
    replace: (url: string) => {
      went.push(url);
    },
  };

  const box = document.getElementById("q") as unknown as HTMLInputElement;
  // A default leaves the cursor at the start in a browser, and at the end in
  // happy-dom, which would hide a page that forgets to move it.
  Object.defineProperty(box, "defaultValue", {
    set: (value: string) => {
      box.setAttribute("value", value);
      box.setSelectionRange(0, 0);
    },
  });
  const type = () => {
    if (typed !== undefined) box.value = typed;
  };
  if (early) type();
  new Function("document", "location", boxScript())(document, location);
  if (!early) type();
  new Function(
    "TAGS",
    "T",
    "document",
    "location",
    "Event",
    "loadPagefind",
    script(),
  )(tags, LABELS, document, location, window.Event, loadPagefind);

  const at = (id: string) => {
    const node = document.getElementById(id);
    if (node === null) throw new Error(`no #${id}`);
    return node as unknown as HTMLElement;
  };
  const input = at("q") as HTMLInputElement;
  const more = at("search-more") as HTMLButtonElement;

  return {
    window,
    at,
    input,
    more,
    calls,
    searches,
    /** Addresses the page has sent the reader to. */
    went,
    ready: () => {
      gate.resolve();
      return settle();
    },
    type: (text: string) => {
      input.value = text;
      input.dispatchEvent(new window.Event("input") as unknown as Event);
      return settle();
    },
    click: (id: string) => {
      at(id).click();
      return settle();
    },
    /** The search the page made last. */
    last: () => {
      const search = searches.at(-1);
      if (search === undefined) throw new Error("nothing was searched");
      return search;
    },
    titles: () =>
      [...at("search-results").querySelectorAll("h3")].map(
        (node) => node.textContent,
      ),
    chips: () =>
      [...at("tag-chips").querySelectorAll("a")].map((node) => ({
        text: node.textContent,
        href: node.getAttribute("href"),
        mark: node.querySelector("mark")?.textContent ?? null,
      })),
    /** Which parts of the page are showing. */
    showing: () =>
      [
        "q-clear",
        "tag-matches",
        "article-matches",
        "search-none",
        "search-more",
        "search-notice",
      ].filter((id) => !at(id).hidden),
  };
}
