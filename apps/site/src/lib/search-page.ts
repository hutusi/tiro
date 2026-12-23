/**
 * What the search page does once it is open (ADR 0057): matches tags against
 * the list the page carries, asks Pagefind for articles and saved sites, and
 * draws both. `pages/search.astro` holds the markup and hands over the data.
 *
 * Runs in the reader's browser. Everything it puts on the page is text except
 * a passage's `<mark>`s; see `render`.
 */

/** A tag as the page carries it: its label, its page, how many it holds. */
export interface SearchTag {
  l: string;
  h: string;
  n: number;
}

/** The words the page needs, from `strings.ts`. Handed over as data, because
 * importing that file here would send all of it to the reader. */
export interface SearchLabels {
  results: string;
  site: string;
  more: string;
  /** `{n}` is the number of matches not yet shown. */
  remaining: string;
  retry: string;
}

export interface SearchData {
  tags: SearchTag[];
  labels: SearchLabels;
}

/** One loaded result. `meta` is what the reader and the site page declare in
 * `data-pagefind-meta`; a page that declares less has less. */
export interface SearchResult {
  url: string;
  excerpt: string;
  meta: Partial<
    Record<
      | "title"
      | "title_zh"
      | "domain"
      | "minutes"
      | "date"
      | "kind"
      | "thumb"
      | "category"
      | "tags",
      string
    >
  >;
}

/** A match whose body has not been fetched yet. */
interface Match {
  data(): Promise<SearchResult>;
}

/** The part of Pagefind's JS API this page uses. */
export interface Pagefind {
  options(options: { excerptLength: number }): Promise<void>;
  init(): Promise<void>;
  /** Null when a newer search took this one's place. */
  debouncedSearch(
    term: string,
    options: object,
    wait: number,
  ): Promise<{ results: Match[] } | null>;
}

export function installSearch(
  doc: Document,
  { tags, labels }: SearchData,
  loadPagefind: () => Promise<Pagefind>,
  location: Pick<Location, "href" | "replace"> = doc.location,
): void {
  const byId = <T extends HTMLElement>(id: string) =>
    doc.getElementById(id) as T;
  const input = byId<HTMLInputElement>("q");
  const clearButton = byId("q-clear");
  const count = byId("search-count");
  const articles = byId("article-matches");
  const list = byId("search-results");
  const none = byId("search-none");
  const more = byId<HTMLButtonElement>("search-more");
  const notice = byId("search-notice");
  const tagSection = byId("tag-matches");
  const tagHeading = byId("tag-heading");
  const chips = byId("tag-chips");
  // Result bodies load lazily (`result.data()`), so a broad query shows the
  // first page and a button for the rest rather than fetching every match.
  const PAGE = 30;
  // How many matching tags to show beside articles; a `#` query, which is
  // about nothing but tags, shows them all.
  const TAG_LIMIT = 12;
  const POPULAR = 20;

  // Pagefind's bundle is written by `pagefind --site dist` after the build,
  // so in `astro dev` the import rejects and the notice explains why. In
  // production the same notice says search is unavailable — for articles;
  // tags still work, since they are on the page.
  let pagefind: Pagefind | null = null;
  const ready = (async () => {
    try {
      pagefind = await loadPagefind();
      await pagefind.options({ excerptLength: 30 });
      await pagefind.init();
    } catch {
      notice.hidden = false;
    }
  })();

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string,
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  // The tags whose names hold the query, most used first, with the matched
  // part marked as Pagefind marks a passage.
  const showTags = (query: string, all: boolean) => {
    const q = query.toLowerCase();
    const matches =
      q === ""
        ? tags.slice(0, POPULAR)
        : tags.filter((tag) => tag.l.toLowerCase().includes(q));
    // The limit is for a query's matches only. With nothing typed the
    // matches are already the popular few, all of which the page showed
    // before anything was typed.
    const shown = all || q === "" ? matches : matches.slice(0, TAG_LIMIT);
    tagHeading.textContent =
      (q === "" ? tagHeading.dataset.idle : tagHeading.dataset.busy) ?? "";
    tagSection.hidden = shown.length === 0;
    chips.replaceChildren(
      ...shown.map((tag) => {
        const chip = el("a", "chip");
        chip.href = tag.h;
        const name = el("span");
        name.append(el("span", "hash", "#"));
        const at = q === "" ? -1 : tag.l.toLowerCase().indexOf(q);
        if (at === -1) {
          name.append(tag.l);
        } else {
          name.append(
            tag.l.slice(0, at),
            el("mark", "", tag.l.slice(at, at + q.length)),
            tag.l.slice(at + q.length),
          );
        }
        chip.append(name, el("span", "n", String(tag.n)));
        return chip;
      }),
    );
  };

  const render = (result: SearchResult) => {
    const m = result.meta;
    const item = el("li");
    let tile: HTMLElement;
    if (m.thumb) {
      const picture = el("img", "tile");
      picture.src = m.thumb;
      picture.alt = "";
      picture.loading = "lazy";
      tile = picture;
    } else {
      tile = el(
        "span",
        "tile",
        (m.domain ?? "")
          .replace(/^www\./, "")
          .slice(0, 1)
          .toUpperCase(),
      );
      tile.setAttribute("aria-hidden", "true");
    }
    const body = el("div", "body");
    const meta = el("p", "meta");
    // A saved site's page says what it is (ADR 0055), so a result is never
    // taken for an article to read.
    for (const part of [
      m.kind === "site" ? labels.site : null,
      m.domain,
      m.minutes,
      m.date,
    ]) {
      if (part) meta.append(el("span", "", part));
    }
    const title = el("h3", "title");
    const link = el("a", "", m.title);
    link.href = result.url;
    title.append(link);
    body.append(meta, title);
    if (m.title_zh) {
      const zh = el("p", "title-zh", m.title_zh);
      zh.lang = "zh-CN";
      body.append(zh);
    }
    const excerpt = el("p", "excerpt");
    // Pagefind escapes indexed text and adds only <mark>; nothing else is
    // ever injected as HTML on this page.
    excerpt.innerHTML = result.excerpt;
    body.append(excerpt);
    if (m.category || m.tags) {
      const terms = el("p", "terms");
      if (m.category) terms.append(el("span", "category", m.category));
      if (m.tags) terms.append(el("span", "", m.tags));
      body.append(terms);
    }
    item.append(tile, body);
    return item;
  };

  // Every keystroke is a new request; anything older that resolves later
  // is dropped. Pagefind's debouncedSearch returns null only when a *newer
  // search* superseded it — clearing the field starts no search, and the
  // result data loads in a second async step — so the check is ours.
  let request = 0;
  // The matches of the current request that are not on the page yet.
  let rest: { id: number; results: Match[]; shown: number } | null = null;
  // The request whose search, or a page of whose results, failed to load.
  let failed: number | null = null;

  // Pagefind remembers a failed load. An initialisation error is kept and
  // thrown again by every later search, and a result body whose fetch
  // failed stays failed for that instance. Asking it again cannot recover,
  // so a retry reloads the page with the query in its address, which also
  // picks up a new index if a deploy replaced it while the page was open.
  const reloadWithQuery = () => {
    const url = new URL(location.href);
    url.searchParams.set("q", input.value.trim());
    location.replace(url.href);
  };

  const showPage = async (results: Match[], from: number, id: number) => {
    const slice = results.slice(from, from + PAGE);
    // Consume the page before awaiting: a second click while the bodies
    // load must not append the same 30 again. On failure turn the button
    // into a retry, for the first page too, which has no button of its
    // own yet.
    rest = null;
    more.disabled = true;
    if (from === 0) more.hidden = true;
    let data: SearchResult[];
    try {
      data = await Promise.all(slice.map((r) => r.data()));
    } catch {
      if (id === request) {
        failed = id;
        more.textContent = labels.retry;
        more.hidden = false;
        more.disabled = false;
      }
      return;
    }
    more.disabled = false;
    if (id !== request) return;
    const items = data.map(render);
    if (from === 0) list.replaceChildren(...items);
    else list.append(...items);
    const shown = from + slice.length;
    const remaining = results.length - shown;
    rest = remaining > 0 ? { id, results, shown } : null;
    more.hidden = remaining <= 0;
    more.textContent = `${labels.more}（${labels.remaining.replace("{n}", String(remaining))}）`;
  };

  const clear = () => {
    list.replaceChildren();
    count.textContent = "";
    articles.hidden = true;
    none.hidden = true;
    more.hidden = true;
    more.disabled = false;
    rest = null;
  };

  const search = async () => {
    const id = ++request;
    const raw = input.value.trim();
    clearButton.hidden = input.value === "";
    // `#` asks for tags alone: every match, and no article search.
    const tagsOnly = raw.startsWith("#");
    const term = tagsOnly ? raw.slice(1).trim() : raw;
    showTags(term, tagsOnly && term !== "");
    if (tagsOnly || term === "") {
      clear();
      return;
    }
    await ready;
    if (id !== request) return;
    if (pagefind === null) {
      clear();
      return;
    }
    let response: Awaited<ReturnType<Pagefind["debouncedSearch"]>>;
    try {
      response = await pagefind.debouncedSearch(term, {}, 250);
    } catch {
      // Pagefind could not load what the search needs: a dropped
      // connection, or a deploy that replaced the index while the page
      // was open. The same retry as a page of results that failed.
      if (id !== request) return;
      clear();
      articles.hidden = false;
      failed = id;
      more.textContent = labels.retry;
      more.hidden = false;
      return;
    }
    if (response === null || id !== request) return;
    articles.hidden = false;
    count.textContent = `${response.results.length} ${labels.results}`;
    none.hidden = response.results.length > 0;
    if (response.results.length === 0) {
      list.replaceChildren();
      more.hidden = true;
      rest = null;
      return;
    }
    await showPage(response.results, 0, id);
  };

  input.addEventListener("input", search);

  clearButton.addEventListener("click", () => {
    input.value = "";
    search();
    input.focus();
  });

  more.addEventListener("click", () => {
    if (failed !== null && failed === request) {
      reloadWithQuery();
      return;
    }
    if (rest !== null && rest.id === request) {
      showPage(rest.results, rest.shown, rest.id);
    }
  });

  if (input.value !== "") search();
}
