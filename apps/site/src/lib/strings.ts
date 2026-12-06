/** UI strings, centralized so switching the site language stays mechanical. */
export const STRINGS = {
  siteTitle: "Tiro",
  siteTagline: "个人稍后读知识库",
  siteDescription:
    "个人稍后读知识库：剪藏网页为 Markdown，自动摘要、打标签并翻译成中文，双语对照阅读。",
  /** The public repo, linked from the sidebar's foot. */
  repoUrl: "https://github.com/hutusi/tiro",
  /** The sidebar's links, in the design's order: the two kinds of document,
   * then the collections that hold both, then the tags across all of them.
   * Search is the box above them, and the reading preferences live in the
   * reader's own panel (ADR 0057). */
  nav: {
    /** The link to `/`, named for what it lists: the home page is the article
     * library, and beside a gallery of sites 首页 no longer said so. */
    articles: "文章",
    sites: "网站",
    collections: "合集",
    tags: "标签",
  },
  /** The chrome around every page but an article's. */
  shell: {
    home: "Tiro 首页",
    navLabel: "主导航",
    searchLabel: "搜索标题、正文与标签",
    searchPlaceholder: "搜索",
    search: "搜索",
    menu: "菜单",
    categories: "分类",
    footerLabel: "站点链接",
    credit: "hutusi 出品 · AI Naive 系列项目",
  },
  /** The paper switch, in the sidebar, the phone menu and the reader panel. */
  paper: {
    label: "纸色",
    options: { white: "白", cream: "米", dark: "深" },
  },
  /** The public repo, linked from the sidebar's foot. */
  github: "GitHub",
  article: {
    /** The reading modes (ADR 0057): both side by side, the original, the
     * translation. 译文 rather than 中文, which named a language where the
     * other two name a version. */
    original: "原文",
    translation: "译文",
    sideBySide: "对照",
    summary: "摘要",
    // The same label on the original's side of the pair, in its own language:
    // 摘要 twice was one word repeated, and the Chinese one sat on an English
    // paragraph. "Summary" rather than "Abstract" because the pipeline writes
    // this after the fact — an abstract is the author's own.
    summaryOriginal: "Summary",
    /** The toolbar's way back, named for where it goes. */
    back: "文章",
    backLabel: "返回文章列表",
    layoutLabel: "阅读布局",
    clippedAt: "剪藏于",
    /** Before the clip date in the title block's meta line. */
    savedOn: "收藏于",
    publishedAt: "原文发布于",
    // A document imported off disk was never published, so the line above
    // would be a claim about it that is simply untrue (ADR 0027).
    importedFrom: "导入自",
    translatedDone: "全文已翻译完毕",
    noTranslation: "中文原文，无需翻译",
    misaligned: "译文与原文段落未对齐，以上下排列显示",
    // Shown on the article's own page only — by definition it appears in no
    // list — so it has to say what "unlisted" means, not just name it.
    unlisted: "未公开 · 仅通过链接访问",
    /** The share group. `share` is hidden unless the browser has a share
     * sheet, so on most desktops `copyLink` is the whole feature. */
    share: "分享",
    copyLink: "复制链接",
    copied: "已复制",
    copyFailed: "复制失败",
    /** The sticky way out to the publisher. Labelled with the domain, like the
     * two links to it that already exist in the page — and deliberately *not*
     * 原文, which is already a button in this toolbar meaning "show the
     * original-language column". */
    openSource: "在原站打开",
    /** The toolbar's label for that link; the domain is in its title. */
    openSourceShort: "原网页",
    /** The column labels side by side; the original's is its language's
     * own name (`languageLabel`). */
    translationColumn: "中文",
    /** Either side of the end of an article. */
    neighborsLabel: "相邻文章",
    newer: "← 更新的一篇",
    older: "更早的一篇 →",
  },
  /** The `/s/<id>` alias pages, which exist only to bounce to an article.
   * Seen only when the edge redirect did not apply and JavaScript is off. */
  shortLink: {
    redirecting: "正在跳转…",
    open: "直接打开文章",
  },
  list: { empty: "还没有剪藏任何文章" },
  collections: {
    title: "合集",
    /** Favorites' title before the vault has a `favorites.md` to give it one. */
    favorites: "收藏",
    /** No collections in the vault at all. */
    empty: "还没有合集。",
    /** A collection that exists and holds nothing — what you get the moment
     * you create one, so it must not read like a failure. */
    emptyCollection: "这个合集还没有文章。",
    /** Leads the collection chips on an article's page. */
    memberOf: "收录于",
    /** Before a collection card's last-updated date. */
    updated: "更新于",
  },
  /** Saved sites (ADR 0055): pages kept for what they do, not what they say. */
  sites: {
    title: "网站",
    tagline: "交互地图、可视化与工具——值得回来再用的网页",
    /** The `/sites/` gallery with nothing in it. */
    empty: "还没有保存任何网站。",
    /** Marks a site in a list of articles, and in search results. */
    badge: "网站",
    open: "打开网站",
    /** The processor's introduction. */
    intro: "简介",
    /** What the page says about itself, in its own words. */
    description: "网站自述",
    /** The owner's note, typed when it was saved. */
    note: "为什么保存",
    savedAt: "保存于",
    /** The alt text of a screenshot. */
    screenshot: "网站截图",
    /** Shown when the processor has not written the introduction yet. */
    pending: "简介生成中",
  },
  library: {
    title: "文章",
    subtitle: "剪藏、摘要与翻译，按收藏日期排列",
    viewLabel: "视图",
    viewList: "列表",
    viewCards: "卡片",
    pagerLabel: "分页",
    newer: "← 更新",
    older: "更早 →",
  },
  status: { pending: "待处理", zhOriginal: "中文原文", untranslated: "未翻译" },
  search: {
    title: "搜索与标签",
    placeholder: "搜索标题、正文、标签…",
    tags: "标签",
    more: "显示更多",
    /** `{n}` is the number of matches not yet shown. */
    remaining: "还有 {n} 篇",
    retry: "加载失败，点击重试",
    devNotice: "搜索索引在构建后生成，开发模式下不可用。",
    unavailable: "搜索暂时不可用，请稍后刷新页面重试。",
  },
  categories: { title: "分类" },
  notFound: {
    title: "页面不存在",
    hint: "这个地址没有对应的内容，可能已被移动或删除。",
    home: "返回首页",
    search: "搜索文章",
  },
  settings: {
    title: "设置",
    reading: "阅读",
    interface: "界面",
    layout: { label: "默认阅读布局", help: "打开有译文的文章时的排版" },
    libraryView: { label: "首页视图", help: "文章列表的默认排列" },
    width: {
      label: "版面宽度",
      help: "影响首页与左右对照；单栏正文的宽度固定不变",
      options: { compact: "紧凑", standard: "标准", wide: "宽" },
    },
    paper: {
      label: "纸色",
      help: "深色跟随系统，直到你在这里选定",
      options: { cream: "米色", white: "白色", dark: "深色" },
    },
    fontSize: {
      label: "正文字号",
      current: "当前",
      smaller: "缩小字号",
      larger: "放大字号",
      /** Shown in the reader's own type, so the size is visible while it is
       * being chosen. Both scripts, because the reader renders both. */
      sample: {
        en: "A clipped article reads here, at the size you choose.",
        zh: "剪藏的文章在这里以你选择的字号呈现。",
      },
    },
    note: "偏好只保存在这台浏览器的 localStorage 里，不会上传。",
  },
  footer: { privacy: "隐私", rss: "RSS" },
} as const;

/**
 * A clip date for list meta: "9月3日" within the current year, the full
 * "2025年12月1日" otherwise — set solid, as the design writes dates
 * (ADR 0057). UTC parts, the same basis as the ISO date the frontmatter
 * records; `now` is injectable so tests do not depend on the build date.
 */
export function dateLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const year = date.getUTCFullYear();
  const day = `${date.getUTCMonth() + 1}月${date.getUTCDate()}日`;
  return year === now.getUTCFullYear() ? day : `${year}年${day}`;
}

const WEEKDAYS = "日一二三四五六";

/** A day heading in the library: "12月6日 · 星期日". The same UTC day as
 * `dateLabel`, so a row never sits under a heading naming another date. */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const weekday = WEEKDAYS[new Date(iso).getUTCDay()] ?? "";
  return `${dateLabel(iso, now)} · 星期${weekday}`;
}

export function minutesLabel(minutes: number): string {
  return `${minutes} 分钟`;
}

export function pageTitle(page: number): string {
  return `第 ${page} 页`;
}

export function articleCountLabel(count: number): string {
  return `${count} 篇`;
}

/** A collection's size: "3 篇", "3 篇 · 1 个网站", or "1 个网站" (ADR 0055). */
export function memberCountLabel(articles: number, sites: number): string {
  if (sites === 0) return articleCountLabel(articles);
  const siteLabel = `${sites} 个网站`;
  return articles === 0
    ? siteLabel
    : `${articleCountLabel(articles)} · ${siteLabel}`;
}

export function sitesPageNote(
  current: number,
  last: number,
  total: number,
): string {
  return `第 ${current} / ${last} 页 · 共 ${total} 个网站`;
}

export function resultsLabel(count: number): string {
  return `${count} 篇结果`;
}

export function allTagsLabel(count: number): string {
  return `全部 ${count} 个标签`;
}
