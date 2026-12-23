import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  held,
  LABELS,
  loaded,
  openSearch,
  result,
  settle,
} from "./search-harness.ts";

const tag = (l: string, n = 1) => ({ l, h: `/tags/${l}/`, n });
/** Thirty tags whose names all hold "ai", most used first. */
const MANY = Array.from({ length: 30 }, (_, i) => tag(`ai${i + 1}`, 30 - i));

test("the page has every element the script looks for", () => {
  const page = readFileSync(
    new URL("../src/pages/search.astro", import.meta.url),
    "utf8",
  );
  const ids = [
    "q",
    "q-clear",
    "search-count",
    "article-matches",
    "search-results",
    "search-none",
    "search-more",
    "search-notice",
    "tag-matches",
    "tag-heading",
    "tag-chips",
  ];
  const [markup = ""] = page.split("<style>");
  expect(ids.filter((id) => !markup.includes(`id="${id}"`))).toEqual([]);
});

describe("opening the page", () => {
  test("sets Pagefind up, and leaves the page as it was served", async () => {
    const page = openSearch({ tags: MANY });
    await settle();
    expect(page.calls).toEqual([
      "import",
      'options {"excerptLength":30}',
      "init",
    ]);
    expect(page.chips().map((chip) => chip.text)).toEqual(["served"]);
    expect(page.showing()).toEqual(["tag-matches"]);
    expect(page.searches).toEqual([]);
  });

  test("a query in the address is searched for", async () => {
    const page = openSearch({ tags: MANY, search: "?q=ai1" });
    await settle();
    expect(page.input.value).toBe("ai1");
    // At the end, so typing on adds to the query.
    expect(page.input.selectionStart).toBe(3);
    expect(page.searches.map((search) => search.term)).toEqual(["ai1"]);
    expect(page.chips()[0]?.mark).toBe("ai1");
    expect(page.showing()).toContain("q-clear");
  });
});

// The box is on the page before its scripts are, first the one beside it and
// then the page's own, so a reader can be typing before either.
describe.each([
  { when: "before the page's script runs", early: false },
  { when: "before even the script beside the box", early: true },
])("typing $when", ({ early }) => {
  test("what was typed is searched for", async () => {
    const page = openSearch({ tags: MANY, typed: "ai2", early });
    await settle();
    expect(page.searches.map((search) => search.term)).toEqual(["ai2"]);
    expect(page.chips()[0]?.mark).toBe("ai2");
    expect(page.showing()).toContain("q-clear");
  });

  test("what was typed wins over a query in the address", async () => {
    const search = "?q=ai1";
    const page = openSearch({ tags: MANY, search, typed: "ai2", early });
    await settle();
    expect(page.input.value).toBe("ai2");
    expect(page.searches.map((search) => search.term)).toEqual(["ai2"]);
  });

  test("a box typed in and erased stays empty", async () => {
    const search = "?q=ai1";
    const page = openSearch({ tags: MANY, search, typed: "", early });
    await settle();
    expect(page.input.value).toBe("");
    expect(page.searches).toEqual([]);
    expect(page.showing()).toEqual(["tag-matches"]);
  });
});

describe("tags", () => {
  test("a query shows the tags holding it, with the match marked", async () => {
    const page = openSearch({
      tags: [tag("OpenAI", 9), tag("强化学习", 4), tag("AI 安全", 2)],
    });
    await page.type("ai");
    expect(page.chips()).toEqual([
      { text: "#OpenAI9", href: "/tags/OpenAI/", mark: "AI" },
      { text: "#AI 安全2", href: "/tags/AI 安全/", mark: "AI" },
    ]);
    expect(page.at("tag-heading").textContent).toBe("标签");
  });

  test("a query shows twelve at most; the same one after # shows them all", async () => {
    const page = openSearch({ tags: MANY });
    await page.type("ai");
    expect(page.chips()).toHaveLength(12);
    await page.type("#ai");
    expect(page.chips()).toHaveLength(30);
    await page.type("# ai");
    expect(page.chips()).toHaveLength(30);
  });

  test("a lone # offers the popular twenty", async () => {
    const page = openSearch({ tags: MANY });
    await page.type("#");
    expect(page.chips()).toHaveLength(20);
    expect(page.chips()[0]?.mark).toBeNull();
    expect(page.at("tag-heading").textContent).toBe("常用标签");
  });

  test("clearing the query brings back all of the popular twenty", async () => {
    const page = openSearch({ tags: MANY });
    await page.type("ai3");
    await page.type("");
    expect(page.chips()).toHaveLength(20);
    expect(page.at("tag-heading").textContent).toBe("常用标签");
  });

  test("no matching tag hides the section, and the next match shows it", async () => {
    const page = openSearch({ tags: MANY });
    await page.type("zzz");
    expect(page.showing()).not.toContain("tag-matches");
    await page.type("ai");
    expect(page.showing()).toContain("tag-matches");
  });

  test("a tag's name is text, never markup", async () => {
    const page = openSearch({ tags: [tag("<b>ai</b>")] });
    await page.type("ai");
    expect(page.at("tag-chips").querySelector("b")).toBeNull();
    expect(page.chips()[0]?.text).toBe("#<b>ai</b>1");
  });

  test("a # query searches no articles, and takes away what was found", async () => {
    const page = openSearch({ tags: MANY });
    await page.type("ai");
    await page.last().answer({ results: loaded(31) });
    await page.type("#ai");
    expect(page.searches).toHaveLength(1);
    expect(page.showing()).toEqual(["q-clear", "tag-matches"]);
    expect(page.titles()).toEqual([]);
  });
});

describe("results", () => {
  test("the trimmed query is asked for, debounced", async () => {
    const page = openSearch();
    await page.type("  attention ");
    expect(page.last()).toMatchObject({
      term: "attention",
      options: {},
      wait: 250,
    });
  });

  test("are counted and listed", async () => {
    const page = openSearch();
    await page.type("a");
    await page.last().answer({ results: loaded(2) });
    expect(page.at("search-count").textContent).toBe("2 篇结果");
    expect(page.titles()).toEqual(["r1", "r2"]);
    expect(page.showing()).toEqual(["q-clear", "article-matches"]);
  });

  test("finding nothing says so, in place of the last results", async () => {
    const page = openSearch();
    await page.type("a");
    await page.last().answer({ results: loaded(31) });
    await page.type("ab");
    await page.last().answer({ results: [] });
    expect(page.at("search-count").textContent).toBe("0 篇结果");
    expect(page.titles()).toEqual([]);
    expect(page.showing()).toEqual([
      "q-clear",
      "article-matches",
      "search-none",
    ]);
  });

  test("an article is drawn as the library draws a row", async () => {
    const page = openSearch();
    await page.type("a");
    const body = {
      ...result("Attention", {
        title_zh: "注意力",
        domain: "arxiv.org",
        minutes: "12 分钟",
        date: "2026-12-01",
        thumb: "/vault-assets/a/x.png",
        category: "论文",
        tags: "AI、Transformer",
      }),
      excerpt: "all you <mark>need</mark> &lt;b&gt;",
    };
    await page.last().answer({ results: [{ data: async () => body }] });
    const item = page.at("search-results").querySelector("li");
    expect(item?.innerHTML).toBe(
      '<img class="tile" src="/vault-assets/a/x.png" alt="" loading="lazy">' +
        '<div class="body">' +
        '<p class="meta"><span>arxiv.org</span><span>12 分钟</span><span>2026-12-01</span></p>' +
        '<h3 class="title"><a href="/articles/Attention/">Attention</a></h3>' +
        '<p class="title-zh" lang="zh-CN">注意力</p>' +
        '<p class="excerpt">all you <mark>need</mark> &lt;b&gt;</p>' +
        '<p class="terms"><span class="category">论文</span><span>AI、Transformer</span></p>' +
        "</div>",
    );
  });

  test("a bare result has a letter for a picture, and no empty lines", async () => {
    const page = openSearch();
    await page.type("a");
    const body = result("Plain", { domain: "www.example.com" });
    await page.last().answer({ results: [{ data: async () => body }] });
    const item = page.at("search-results").querySelector("li");
    expect(item?.innerHTML).toBe(
      '<span class="tile" aria-hidden="true">E</span>' +
        '<div class="body">' +
        '<p class="meta"><span>www.example.com</span></p>' +
        '<h3 class="title"><a href="/articles/Plain/">Plain</a></h3>' +
        '<p class="excerpt">…</p>' +
        "</div>",
    );
  });

  test("a saved site says it is one", async () => {
    const page = openSearch();
    await page.type("a");
    const body = result("Site", { kind: "site", domain: "a.com" });
    await page.last().answer({ results: [{ data: async () => body }] });
    const meta = page.at("search-results").querySelector(".meta");
    expect([...(meta?.children ?? [])].map((part) => part.textContent)).toEqual(
      ["网站", "a.com"],
    );
  });

  test("a title is text, never markup", async () => {
    const page = openSearch();
    await page.type("a");
    const body = result("x", { title: "<i>x</i>", title_zh: "<i>y</i>" });
    await page.last().answer({ results: [{ data: async () => body }] });
    expect(page.at("search-results").querySelector("i")).toBeNull();
    expect(page.titles()).toEqual(["<i>x</i>"]);
  });
});

describe("more than a page of results", () => {
  test("thirty show, then thirty more, then the rest", async () => {
    const page = openSearch();
    await page.type("a");
    await page.last().answer({ results: loaded(65) });
    expect(page.titles()).toHaveLength(30);
    expect(page.more.textContent).toBe("显示更多（还有 35 篇）");
    await page.click("search-more");
    expect(page.titles()).toHaveLength(60);
    expect(page.more.textContent).toBe("显示更多（还有 5 篇）");
    await page.click("search-more");
    expect(page.titles()).toHaveLength(65);
    expect(page.titles().at(-1)).toBe("r65");
    expect(page.showing()).not.toContain("search-more");
  });

  test("exactly thirty offers no more", async () => {
    const page = openSearch();
    await page.type("a");
    await page.last().answer({ results: loaded(30) });
    expect(page.titles()).toHaveLength(30);
    expect(page.showing()).not.toContain("search-more");
  });

  test("clicks while a page loads add it once", async () => {
    const page = openSearch();
    await page.type("a");
    const late = held(result("late"));
    await page.last().answer({ results: [...loaded(30), late] });
    await page.click("search-more");
    expect(page.more.disabled).toBe(true);
    // A disabled button takes no click, so press it the way a script could.
    page.more.disabled = false;
    await page.click("search-more");
    late.release();
    await settle();
    expect(late.asked()).toBe(1);
    expect(page.titles()).toHaveLength(31);
    expect(page.more.disabled).toBe(false);
  });
});

describe("an answer that comes late", () => {
  test("matches for an older query are dropped", async () => {
    const page = openSearch();
    await page.type("a");
    const older = page.last();
    await page.type("ab");
    await page.last().answer({ results: loaded(1, "new") });
    await older.answer({ results: loaded(3, "old") });
    expect(page.titles()).toEqual(["new1"]);
    expect(page.at("search-count").textContent).toBe("1 篇结果");
  });

  test("bodies for an older query are dropped", async () => {
    const page = openSearch();
    await page.type("a");
    const old = held(result("old"));
    await page.last().answer({ results: [old] });
    await page.type("ab");
    await page.last().answer({ results: loaded(1, "new") });
    old.release();
    await settle();
    expect(page.titles()).toEqual(["new1"]);
  });

  test("bodies for an older query leave this one's loading button alone", async () => {
    const page = openSearch();
    await page.type("a");
    const old = held(result("old"));
    await page.last().answer({ results: [old] });
    await page.type("ab");
    const next = held(result("next"));
    await page.last().answer({ results: [...loaded(30, "new"), next] });
    await page.click("search-more");
    expect(page.more.disabled).toBe(true);
    old.release();
    await settle();
    expect(page.more.disabled).toBe(true);
    next.release();
    await settle();
    expect(page.titles()).toHaveLength(31);
    expect(page.more.disabled).toBe(false);
  });

  test("a failure for an older query is not this one's", async () => {
    const page = openSearch();
    await page.type("a");
    const old = held(result("old"));
    const first = page.last();
    await first.answer({ results: [old] });
    await page.type("ab");
    const second = page.last();
    await page.type("abc");
    await page.last().answer({ results: loaded(1, "new") });
    old.fail();
    await second.fail();
    expect(page.titles()).toEqual(["new1"]);
    expect(page.showing()).toEqual(["q-clear", "article-matches"]);
  });

  test("a cleared box stays clear", async () => {
    const page = openSearch();
    await page.type("a");
    const pending = page.last();
    await page.type("");
    await pending.answer({ results: loaded(3) });
    expect(page.showing()).toEqual([]);
    expect(page.titles()).toEqual([]);
  });

  test("Pagefind dropping a search for a newer one changes nothing", async () => {
    const page = openSearch();
    await page.type("a");
    await page.last().answer(null);
    expect(page.showing()).toEqual(["q-clear"]);
    await page.type("ab");
    await page.last().answer({ results: loaded(1) });
    await page.type("abc");
    await page.last().answer(null);
    expect(page.titles()).toEqual(["r1"]);
  });

  test("a page of the last query's results cannot follow a new query", async () => {
    const page = openSearch();
    await page.type("a");
    const next = held(result("next"));
    await page.last().answer({ results: [...loaded(30, "old"), next] });
    await page.type("ab");
    await page.click("search-more");
    expect(next.asked()).toBe(0);
    expect(page.titles()).toHaveLength(30);
  });

  test("the last query's button goes while a new query's results load", async () => {
    const page = openSearch();
    await page.type("a");
    await page.last().answer({ results: loaded(31) });
    expect(page.showing()).toContain("search-more");
    await page.type("ab");
    await page.last().answer({ results: [held(result("x"))] });
    expect(page.showing()).not.toContain("search-more");
  });

  test("clearing while a page loads leaves the button usable", async () => {
    const page = openSearch();
    await page.type("a");
    await page.last().answer({
      results: [...loaded(30), held(result("never"))],
    });
    await page.click("search-more");
    await page.type("");
    expect(page.more.disabled).toBe(false);
  });

  test("while Pagefind loads, only what is in the box last is searched", async () => {
    const page = openSearch({ tags: MANY, slow: true });
    await page.type("ai1");
    await page.type("ai2");
    expect(page.searches).toEqual([]);
    expect(page.chips()[0]?.mark).toBe("ai2");
    await page.ready();
    expect(page.searches.map((search) => search.term)).toEqual(["ai2"]);
  });
});

describe("when something fails to load", () => {
  test("without Pagefind the page says so, and tags still work", async () => {
    const page = openSearch({ tags: MANY, broken: "import" });
    await page.type("ai");
    expect(page.showing()).toEqual(["q-clear", "tag-matches", "search-notice"]);
    expect(page.chips()).toHaveLength(12);
    expect(page.searches).toEqual([]);
  });

  test.each(["options", "init"] as const)(
    "a failure in Pagefind's %s is said, and a search is still tried",
    async (broken) => {
      const page = openSearch({ broken });
      await page.type("a");
      expect(page.showing()).toContain("search-notice");
      expect(page.searches).toHaveLength(1);
    },
  );

  test("a failed search offers a retry, which reloads with the query", async () => {
    const page = openSearch({ search: "?q=old&x=1" });
    await settle();
    await page.type(" 注意 力 ");
    await page.last().fail();
    expect(page.showing()).toEqual([
      "q-clear",
      "article-matches",
      "search-more",
    ]);
    expect(page.more.textContent).toBe(LABELS.retry);
    await page.click("search-more");
    expect(page.went).toEqual([
      "https://tiro.ainaive.com/search/?q=%E6%B3%A8%E6%84%8F+%E5%8A%9B&x=1",
    ]);
  });

  test("a failed first page offers the same retry", async () => {
    const page = openSearch();
    await page.type("a");
    const body = held(result("x"));
    await page.last().answer({ results: [body] });
    expect(page.showing()).not.toContain("search-more");
    body.fail();
    await settle();
    expect(page.more.textContent).toBe(LABELS.retry);
    expect(page.more.disabled).toBe(false);
    await page.click("search-more");
    expect(page.went).toHaveLength(1);
  });

  test("a failed first page takes away the last query's results", async () => {
    const page = openSearch();
    await page.type("a");
    await page.last().answer({ results: loaded(3, "old") });
    await page.type("ab");
    const body = held(result("new"));
    await page.last().answer({ results: [body] });
    body.fail();
    await settle();
    expect(page.titles()).toEqual([]);
    expect(page.at("search-count").textContent).toBe("1 篇结果");
    expect(page.more.textContent).toBe(LABELS.retry);
  });

  test("a failed later page keeps what was already listed", async () => {
    const page = openSearch();
    await page.type("a");
    const body = held(result("x"));
    await page.last().answer({ results: [...loaded(30), body] });
    await page.click("search-more");
    body.fail();
    await settle();
    expect(page.titles()).toHaveLength(30);
    expect(page.more.textContent).toBe(LABELS.retry);
    await page.click("search-more");
    expect(page.went).toHaveLength(1);
  });

  test("the next query starts afresh after a failure", async () => {
    const page = openSearch();
    await page.type("a");
    await page.last().fail();
    await page.type("ab");
    await page.last().answer({ results: loaded(31) });
    expect(page.more.textContent).toBe("显示更多（还有 1 篇）");
    await page.click("search-more");
    expect(page.went).toEqual([]);
    expect(page.titles()).toHaveLength(31);
  });
});

describe("the clear button", () => {
  test("empties the box and puts the reader back in it", async () => {
    const page = openSearch({ tags: MANY });
    await page.type("ai");
    await page.last().answer({ results: loaded(31) });
    await page.click("q-clear");
    expect(page.input.value).toBe("");
    expect(page.showing()).toEqual(["tag-matches"]);
    expect(page.titles()).toEqual([]);
    expect(page.at("search-count").textContent).toBe("");
    expect(page.window.document.activeElement?.id).toBe("q");
  });

  test("shows for a box holding only spaces, which searches nothing", async () => {
    const page = openSearch();
    await page.type("   ");
    expect(page.showing()).toContain("q-clear");
    expect(page.searches).toEqual([]);
  });
});
