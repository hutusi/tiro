# ADR 0014: The site follows the "Later Reader" design

Status: accepted (2026-09); the reader's *sticky toolbar under a sticky header*
is superseded by ADR 0021 (2026-09), which makes the site header scroll away on
an article so one bar of chrome sits above the text instead of two; the
categories row on `/search/` and the `/categories/` → `/search/` redirect are
superseded by ADR 0031 (2026-09). **ADR 0057 (2026-12) supersedes most of
the rest**: the header, nav, type pairing, palette values, default paper,
settings page, cards view, and which measure is on the dial. What still
stands is the reading idea itself — original and translation side by side in
aligned grid rows, preferences applied before first paint — and the static
site's refusals listed under "What the static site leaves out".

Visual and information-architecture decision for `apps/site`; the content
contract (ADR 0002), the reader's block alignment (ADR 0003) and the render
pipeline (ADR 0009) are unchanged.

## Context

The first site was a competent default: a Tailwind card grid grouped by month,
terracotta on off-white, Source Serif 4, a four-item nav and a light/dark
toggle. It read as a template, not as a reader. The owner designed the
replacement in Claude Design — project `f06ef9ad…`, pages `Later Reader`
(the site), `Tiro Logo` and `Tiro Clipper` (the extension popup, not yet
implemented) — and this ADR records what the static site took from it and
what it deliberately left out.

## Decision

**Tokens.** Cream paper (`#f4efe4`), oxblood accent (`#8f2f2f`), warm inks,
hairline rules at 12% ink. Every text token clears WCAG AA (4.5:1) on the paper
it sits on, including the muted meta grey — a step darker than the design's,
which measured 3.3:1 at 12px. On dark paper the accent splits into a text
colour (`--accent`, links and rings) and a fill colour (`--accent-fill`, white
text on selected controls), because no single red satisfies both there. Three papers — cream (default), white, dark — as raw
custom properties on `:root` and `html[data-paper]`, aliased into Tailwind
through `@theme inline`. The `.dark` class is gone; the `dark` variant keys off
`[data-paper="dark"]`, so the pre-paint script writes one attribute.

**Type.** Spectral (300–600, latin) for reading — titles, summaries, article
bodies — JetBrains Mono for domains, counts, pager numbers and code, both
self-hosted through `@fontsource`. Chinese keeps falling through to the system
serifs — Songti, Noto Serif CJK, SimSun — because a CJK webfont costs megabytes
per subset set and the design renders identically on the machines this site is
read from. That fallback is why the chrome does *not* use the serif: at the
12–14px of the nav, meta rows, pager, footer and settings help, Songti's
horizontal strokes are hairlines, and it ships no medium weight, so neither a
darker ink nor a heavier weight can rescue it — both were tried. A third role,
`--font-ui`, sets that layer in the system sans (system-ui, PingFang SC,
Hiragino Sans GB), which costs no payload and so leaves the decision above
intact. The split is chrome versus content, not Latin versus Chinese: the
wordmark, page headings, item titles, summaries, the reader body and the
Settings type sample all stay Spectral.
Spectral ships nothing above 600, so typography's 700/800 headings are pinned
to 600 rather than synthesized. Reader body text is 300 at a user-chosen size.
`-webkit-font-smoothing: antialiased` applies to the dark paper only: it keeps
light-on-dark from rendering too heavy, but on cream and white the same
declaration only thins strokes, which at 12-14px is felt as faintness.

**Information architecture.** Nav: 首页 · 搜索与标签 · 设置.

- `/` and `/page/N/` — the Library: one list, twelve articles a page, newest
  first, with a List/Cards switch, at 1040px (a step wider than the design's
  880 after a week of use) — adjustable to 880 or 1200 from Settings. Month grouping is gone; the date lives in
  each item's meta row. Pagination is two explicit routes slicing with
  `pager.ts`, not Astro's `paginate()`, which cannot emit a `/page/` prefix
  without rewriting its own params. The page size answers to the card grid
  rather than to taste: `auto-fill` over `minmax(240px, 1fr)` divides whatever
  the chosen width is into 1, 2, 3 or 4 tracks — never 5, which would need
  1264px of content against a 1120px ceiling — and twelve is the number that
  divides all four, so a full page always ends on a full row. Ten did not, and
  left every wide page trailing two cards. A test in `pager.test.ts` pins the
  divisibility so the constant cannot drift back.
- `/search/` — 搜索与标签: a borderless search field over the Pagefind JS API
  (not PagefindUI, whose result template cannot render the design's item),
  every tag as a chip with its count, and the categories as a second row
  (removed by ADR 0031).
  `/tags/` and `/categories/` redirect here (Astro `redirects` for dev and
  the static fallback, `public/_redirects` for Cloudflare's edge 301s); the
  per-tag and per-category pages stay, rendered as the same list.
- `/settings/` — preferences in two sections: 阅读 (default reader layout, text
  size, with the reader's own type shown at the chosen size) and 界面 (home
  view, layout width, paper). The paper switch also sits at the right end of
  the header on every page (the design put a clip field there, which a static
  site cannot honour).
- `/articles/<slug>/` — the reader: a sticky toolbar (返回, 左右对照/中文/原文,
  A-/A+), a title block with domain · author · reading time, one grid row per
  block with a hover wash, 800px single column or 1240px side by side (the
  second adjustable, the first deliberately not: line length there is a
  typographic constraint rather than a taste). The
  reader mode lives on the article root, so the title block takes the same
  width as the body; side by side, the Chinese title and summary sit in the
  right column over the translation pane.

**Preferences** live in `localStorage` under keys defined once in
`src/lib/prefs.ts` (`tiro-paper`, `tiro-font-size`, `tiro-library-view`,
`tiro-layout-width`, `tiro-reader-mode`). A single inline script in `<head>` applies them before
first paint and exposes `tiroPrefs`; every control is a few lines that call it
and listen for one `tiro:prefs` event. The old `theme=dark` key is migrated
once. Preferences are per browser and never leave it.

**Derived, not stored.** Reading time, the status pill (待处理 / 中文原文 /
未翻译) and the Chinese title are computed at build time in
`src/lib/article-meta.ts` from what the contract already carries. The Chinese
title exists only when the body opens with an H1 whose plain text is the
article's title (`frontmatter.title`, compared after folding quotes, dashes,
case and whitespace) and `zh.md` mirrors it (`zh.md` has no frontmatter); when
it does, the reader lifts it into the title block and skips the duplicate first
row. A body that opens with some other H1 — a section heading — is content and
is never touched.

**Marks.** The two-bar wordmark (ink bar, accent bar, "Tiro") in the header and
footer, inline. The oxblood "T" monogram for favicon, touch icon and social
card, regenerated by `apps/site/scripts/brand.ts` (`brand/README.md`).

> **Superseded by [ADR 0018](0018-two-bar-icon.md).** The split recorded here —
> one mark inline, another for the icons — is reversed: the two bars are now the
> mark everywhere, and the monogram is gone. The rest of this ADR stands.

## What the static site leaves out, on purpose

- The header's "Paste a link to clip" form — the site has no write path;
  clipping is the extension's job.
- The Translation settings (target language, model, auto-translate, proper
  nouns) — that is the vault's `config/tiro.yml`, operated from the repo.
- "Translated by {model} · Retranslate" — no model name in the frontmatter,
  nothing on a static page to trigger.
- The interface-language switch — the UI stays Chinese; a second string table
  and a runtime swap can come later if wanted.

## Consequences

- Font payload: seven latin WOFF2 files (~150–200 KB, `font-display: swap`).
- None of the live vault's articles open with an H1 today, so the two-column
  title block is a fixture-only path; the single-title layout is the one that
  shows. A `title_zh` frontmatter field written by the processor would be the
  contract-level fix and needs its own ADR.
- The extension's toolbar icon still shows the old bookmark until the popup is
  redesigned to match (its own PR); the marks differ knowingly until then.
- `monthLabel` and the month-grouped home page are gone; `dateLabel` formats
  the clip date instead.
