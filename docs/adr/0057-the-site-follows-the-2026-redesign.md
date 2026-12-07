# ADR 0057: The site follows the 2026 redesign

Status: accepted (2026-12). Supersedes, from ADR 0014: the top header, the
nav, the type pairing, the palette's values, the default paper, the settings
page, the library's cards view and its month-less list, and which reading
measure is on the dial. From ADR 0021: the *header* half — there is no site
header any more; the reader's toolbar still owns the top of an article, and
its chrome still spans the viewport at a fixed gutter.

Visual and information-architecture decision for `apps/site`. The content
contract (ADR 0002), block alignment (ADR 0003) and the render pipeline
(ADR 0009, invariant 5) are unchanged; nothing here asks anything new of the
vault.

## Context

The owner drew a new site in Claude Design (the "Tiro 重设计" canvas: the
library, the reader with its settings panel, sites, collections, a
collection, tags, a tag, search, dark versions of the first two, a type
specimen, and ten phone frames). It keeps ADR 0014's reading idea — a quiet
editorial reader, original and translation side by side — and changes almost
everything around it.

Some of what the frames show the vault does not hold:

- **An owner's note on every article**, in a hand of its own. Articles have
  no such field; only a saved site's `note` (ADR 0055) and a collection's
  prose exist. Adding one touches the clipper, the processor and the schema —
  its own ADR, not a site redesign.
- **Favicons** as article pictures. Nothing records one, and fetching one at
  read time from a favicon service would tell that service what is being read.
- **A kicker over the title, a translator's line under it, a collection's
  Chinese title, a "pictures only" chapter marker.** No fields.

## Decision

**Build the frames as drawn, on the data there is.** The owner's choices,
2026-12-06: the site-only redesign now, article notes later; the webfonts as
designed; drop the settings page and the cards view.

- **Shell.** A sticky 232px sidebar on every page but an article: wordmark, a
  search box (a GET form to `/search/`), the nav 文章 · 网站 · 合集 · 标签, the
  categories (most used first), and at its foot the paper switch, GitHub · RSS
  · 隐私 and the credit line. Below 48rem it becomes the design's phone bar —
  menu, wordmark, search — and a full-screen menu that is a `popover`, so the
  browser opens, closes and dismisses it. Content columns are the design's
  per page: 760 for lists, 1080 for galleries, 960 for the tag index, 680 for
  prose.
- **Type.** Source Serif 4 (variable, with optical size) for Latin, Noto
  Serif SC (variable) for Chinese, LXGW WenKai Screen (the GB build) for the
  owner's own words — a site's note, a collection's 策展人笔记, a collection's
  description — and Spectral 600 only for the wordmark. All self-hosted from
  npm, the CJK faces sliced by unicode-range. Chinese-only lines (translated
  titles, summaries, the translation pane) set the CJK face first so their
  punctuation is its own. The specimen frame compared this with an
  all-LXGW scheme; that one has a single weight, which would undo both the
  dark paper's weights and the note/text distinction, so it was not taken.
  `text-autospace` draws the gap between Chinese and Latin, everywhere but in
  code and in dates, which the design sets solid ("12月6日").
- **Papers.** The design's table: page, tinted surface, raised surface, four
  inks, two rules and a translation ink, for white, cream and dark. Each paper
  sets three weights — head, body, light — and the dark one runs them a step
  heavier (650/560/420 against 600/500/400), because light text on a dark
  ground reads thinner. White is the default for a reader who has not chosen
  (dark if their system asks); stored choices are kept.
- **Library.** Each page grouped by the UTC day its articles were clipped
  ("12月6日 · 星期日"), twelve to a page as before, with the pager reduced to
  newer · "n / N" · older. Each row: a 48px picture, the source and reading
  time, title, Chinese title, two lines of summary, category and tags. The
  picture is the lead image `leadImage` already chose for covers, cut to a
  144px square by `copy-assets --derivatives` (3.3 KB on average; ADR 0049's
  rules — cached, never fatal, build-only), else the source's initial.
- **Reader.** The toolbar: back to 文章, 对照 · 原文 · 译文, an Aa panel, copy
  link / share / 原网页, and a progress line in the accent. A centred title
  block, the summary and terms between two rules, column labels and a hairline
  down the translation side by side, the design's body type (the original on
  1.7, the translation at 0.92 of its size on 1.95), and links to the next
  newer and older listed article. The titles still follow the mode, as the
  owner asked in 2026-09.
- **Preferences move to where they act.** The Aa panel holds the body's face
  (serif or the system's sans — new), its size in the design's five steps
  (16–22px; a size stored by the old 15–32 dial snaps to the nearest), 栏宽,
  and the paper. **栏宽 now moves the single column too**, 600/680/780 against
  960/1120/1280 side by side: ADR 0014 kept the single column off the dial so
  no setting could produce a line nobody can track, and the design keeps that
  intent by pairing each width with the type sizes beside it — about 70 Latin
  characters at the default. The settings page goes, redirected home; so do
  the cards view and its stored value.
- **Galleries and lists.** A site's card shows the owner's note in their hand,
  else the introduction. A collection's page drops its banner (the cover is
  for the gallery and the social card), sets the description in italic only
  when it is Latin, shows the collection's prose as 策展人笔记, and numbers its
  members through its sections. `/tags/` is a page again — every tag, in
  columns, with a filter and a by-count / by-name switch — and a tag's and a
  category's lists are paged like the library.
- **Search** is one box over two answers: tags matched by name from the list
  the page carries (a `#` query asks for tags alone), and Pagefind's articles
  and sites drawn as list rows, from metadata the reader and site pages now
  declare as `key[attr]` attributes, so none of it joins the indexed text.

## What it costs

Measured on the live vault (654 articles), first visit, from the built files:

| Page | Noto Serif SC | WenKai | Latin faces |
| --- | --- | --- | --- |
| A Chinese article | 31 slices, 2.2 MB | — | 142 KB |
| An English article with its translation | 22 slices, 1.6 MB | — | 269 KB |
| The library | 20 slices, 1.5 MB | — | 142 KB |
| A collection with prose | 23 slices, 1.7 MB | 9 slices, 435 KB | 269 KB |

The variable CJK face's slices average about 70 KB, and a page of Chinese
reaches a third of them. Slices are shared across pages and cached under
`/_astro/`'s immutable headers, so a second page fetches only the slices it
adds. Text shows at once in the system serif and swaps as slices arrive
(`font-display: swap`). This is the price of the design's type and of the
dark paper's weights, which no system face can give; it is the first thing
to revisit if first visits feel slow — a static face at the two weights the
site uses, or slices cut to the characters the vault actually contains.

The library's thumbnails add about 40 KB to a page.

## Rejected

- **Notes on articles now.** A contract change across three components; it
  gets its own ADR, and the site renders notes where they already exist.
- **Favicons from a service.** A third party told what is read, for a
  picture the initial does as well.
- **Keeping the settings page beside the panel.** Two places to set one
  thing; every preference now changes the page it is set on.

## Consequences

- `PREF_KEYS` gains `tiro-reader-font` and drops `tiro-library-view`, which
  the pre-paint script removes on sight. The privacy page names the
  preferences stored.
- `/settings/` redirects home and `/tags/` no longer redirects, in
  `astro.config.mjs` and `public/_redirects` alike.
- Article notes, favicons and the other unbacked fields above are follow-ups,
  each needing data before the site can show it.
