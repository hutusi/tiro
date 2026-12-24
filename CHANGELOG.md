# Changelog

Notable, release-worthy changes to Tiro. The fine-grained history lives in
the git log (Conventional Commits with reasoning in the bodies); this file
records milestones. Format follows [Keep a Changelog](https://keepachangelog.com/);
versions follow the `0.x` line while Tiro is a personal system.

One version covers the whole repo, the clipper included (ADR 0056): each
heading is a `v*` tag, whose GitHub Release carries the clipper zip and the
section as its notes. Before 0.19.0 the clipper had its own `ext-v*` line —
Clipper 0.18.0 shipped with Tiro 0.12.0 — and its work is recorded under the
repo release that carried it. 0.13.0–0.18.0 were skipped so the clipper's
numbers carry on unbroken.

## [Unreleased]

### Fixed

- **A search that loses part of the index offers a retry.** When a file of the
  search index failed to download, Pagefind hid it and searched without it, so
  the page said there were no articles for words that have plenty. It now says
  loading failed and offers to try again, as it does for the other failures.
- **`--force` that cannot clear a PDF's saved conversion leaves the article
  finished.** It refused the article and then returned it to pending, and the
  next ordinary run replayed the conversion the flag was given to be rid of.

## [0.21.0] - 2026-12-24

### Added

- **What a page keeps in its closed tabs is clipped with it** (ADR 0059). Only
  the tab that was open used to be saved, with no sign there had been others:
  the Opus 5.6 launch page lost two benchmark tables of three. Each tab now
  comes under its own name. Tabs that hold only a customer's quotation are
  left out, and a chart in a closed tab is a link and its caption rather than
  a picture. An article already saved gains its tabs when it is clipped again.

### Fixed

- **What you type while the search page is still arriving is kept.** On a slow
  connection the box is there before the page's script is. Anything typed in
  between was not searched for until the next key, and on a page opened with a
  query in its address it was replaced by that query.
- **A search whose results fail to load no longer shows the last search's.**
  The page put the new query's count and the retry button over the articles
  found for the query before it. It now shows the count and the retry alone;
  when a later page of the same search fails, what is listed stays.

## [0.20.1] - 2026-12-23

### Fixed

- **Reopening the popup can no longer offer GitHub's rendering of a file as
  the file.** On a GitHub Markdown page the popup keeps Clip shut until it has
  the file itself, since both are saved as the same article. A popup closed
  and opened again within moments could take the first one's late answer
  before it had worked out that the page has a better source, and leave Clip
  open. Pressing it would have replaced a saved file with GitHub's rendering.
  An arXiv page had the same gap. The popup now takes no answer until it knows
  the source, and checks again when Clip is pressed.
- **Clip no longer saves a page the tab moved to after the popup opened.**
  Follow a link and open Tiro before the new page arrives, and the popup knew
  the first page but read the second: it could show the first one's saved
  date and Remove beside the second one's text, and save GitHub's rendering
  of a file over the file. It now says the tab has moved, and to reopen Tiro.
  A page that only tidies its own address (a `#section`, a tracking
  parameter) still clips as before.
- **A `sites/` folder that cannot be read stops the run with an error.** The
  processor took any trouble listing it to mean there were no saved sites, so
  they stayed pending with nothing in the log. Only a missing folder means
  that now, as it always has for a vault that saves none.

## [0.20.0] - 2026-12-13

### Changed

- **The site, redesigned** (ADR 0057). A sidebar replaces the top bar —
  search box, 文章 · 网站 · 合集 · 标签 and the categories — with a bar and
  menu on a phone. The library is grouped by day, each article with a small
  picture; the reader gains an Aa panel (face, size, column width, paper), a
  reading-progress line and links to the next and previous article; tags
  have their own page again, and search finds tags as well as articles. Type
  is now Source Serif 4 and Noto Serif SC, with LXGW WenKai for the owner's
  own notes, and white is the default paper. The settings page and the
  library's cards view are gone; their preferences moved into the reader.
- **New PNG images are stored as lossless WebP** (ADR 0058). The processor
  stores a downloaded PNG as WebP when every pixel and its colour profile
  survive and the file is at least a fifth smaller. Across every PNG the
  vault held, that would have been 38% smaller. Images already in the vault
  are left as they are, even when their article is re-clipped.

## [0.19.3] - 2026-12-06

### Fixed

- **Translations keep Chinese punctuation too.** Now and then the model
  writes a translated paragraph with `,` and `:` instead of `，` and `：`:
  137 of the vault's 46,448 Chinese paragraphs, under both glm models. The
  processor now writes them full-width, as it already does for summaries, in
  the prose only, so code, links, footnote markers and formulas are untouched.
  `tiro-process repair` fixes the translations already in the vault, and
  never touches the original text.
- **Clips keep boxes whose class name says "media".** Readability deletes
  any box whose CSS class contains `media`, whatever it holds. Anthropic's
  launch pages set charts, customer quotes and model transcripts in such
  boxes, and a clip of the Claude Opus 5.5 page lost about 4,700 characters
  of them without a trace. Clips now keep those boxes. Boxes named as
  furniture (`media-sidebar`, `social media-column`) and boxes the page hides
  are still left out, and which part of a page counts as the article is
  unchanged.
- **An SVG saved from a page cannot run scripts on the site.** The site now
  serves article images with a Content-Security-Policy, so an SVG opened at
  its own address runs no script it may hold. In articles, images were always
  shown in a way that runs none.

## [0.19.2] - 2026-12-06

### Fixed

- **Chinese summaries keep Chinese punctuation.** Since the vault moved to
  glm-5.3, about one summary in five has come back written with `,` and `:`
  instead of `，` and `：`, all the way through, against about one in 200 under
  glm-5.2. The processor now writes a half-width comma, colon, semicolon,
  exclamation or question mark full-width wherever it touches Chinese, in the
  summary and the Chinese title, as it already does for quotation marks.
  English inside a summary keeps its own punctuation: `RSS, Atom 和 RDF`,
  `3:2` and `Yahoo!` are left alone.
- **A picture that no longer loads shows its description, not a broken
  icon.** A picture the processor could not save stays a link to the
  original site, and some of those sites have since moved or deleted them:
  34 pictures in 15 articles, mostly in old Atlantic archive pages. The
  article page now shows a failed one's alt text, small and muted, or nothing
  when it has none, where Chrome showed a broken-image icon. Pictures saved in
  the vault are unaffected.

## [0.19.1] - 2026-11-27

### Fixed

- **Save as site leads only on a page with little to read.** The popup puts
  Save as site before Clip when a page has under 500 characters of text. It
  counted with patterns that took some addresses for text. One was the
  reference links a README defines at its foot: a page reading "Map" counted
  1,033 characters, and Clip led. It now counts with the Markdown parser the
  rest of Tiro uses (`readableText`), which leaves out pictures, addresses,
  tags and comments and keeps code and the text inside raw HTML. It reads only
  a clip's first 16 KB, so the popup never waits on a long page: a 3,000-row
  table, which the parser reads slower than linearly, took 1.2 s before the
  popup painted. What a clip saves is unchanged.

## [0.19.0] - 2026-11-26

### Added

- **Saved sites** (ADR 0055). A page that is a tool rather than an article —
  an interactive map, a visualization, an app — is kept as a site: the
  popup's "Save as site" takes a picture of the window and commits it to
  `sites/<slug>/` with the page's title and description and a note, and the
  next processing run writes a short Chinese introduction, a category and
  tags. Sites have their own gallery on the site, `/sites/`, and sit beside
  articles on tag, category, collection and search pages; a page can be both
  an article and a site. The nav reads 文章 · 网站 · 合集: the link home,
  首页 before, is named for the article library it opens. When a page has
  little text to read, the popup puts Save as site in front of Clip, and a
  page with nothing to clip — once a dead end — offers it instead. The data
  disclosure moves to version 9. After merging, copy the template's
  `process.yml` (and `.janus/process.yml`) into the vault, which must now list
  `sites/**`.

### Changed

- **One version for the whole repo** (ADR 0056). The clipper and the repo each
  had a number, a tag and a GitHub Release, but every release since 0.6.0
  shipped both together, so one event wore two names: Tiro 0.12.0 was Clipper
  0.18.0. Now a `v<version>` tag publishes one release, "Tiro <version>", with
  the clipper zip attached and this file's section as its notes, written by
  the workflow rather than by hand. The line continues from the clipper's
  number, so the repo goes from 0.12.0 to 0.19.0, and `tiro.clipper_commit`
  now reads `v0.19.0-…`, where older clips read `ext-v…`.

## [0.12.0] - 2026-10-26

### Added

- **Collections can have sections** (ADR 0051). A member's optional
  `section:` puts it under a heading on the collection page, so a list that
  arrives already organized — The Electric Typewriter's Atlantic 200, in 34
  sections — reads as its sections. The heading is repeated on every member,
  so the clipper's toggles and Remove can never move an article under another
  one. The extension keeps sections when it rewrites a collection; rebuild
  and then reload it before ticking a sectioned one.

- **Add missing lead** (ADR 0053). An article saved before its lead was kept
  gets it without a re-clip: the popup's "Add missing lead" on a page clipped
  before, or `sweep --fill-leads` and `--dek-from-excerpt` offline. Only the
  missing dek and picture are inserted, and the next run translates them and
  keeps the summary (`tiro.refresh: translation`). The data disclosure moves
  to version 8, so every install accepts it once more.

### Fixed

- **A translation is found by its words, not by where its links point** (ADR
  0054). The translation checkpoint keyed each block on its exact text, so a
  picture that downloaded on a later run, moving from a hotlink to
  `./assets/`, sent its caption back to the model for not one changed word:
  38 captions in the run after the lead repair. A block is now found by its
  words with its link and picture addresses set aside, which are filled back
  in from the block as it stands. Markup still counts, and every existing
  checkpoint carries over.
- **An article keeps the header Readability leaves out** (ADR 0052). A page
  that sets its dek and lead picture beside the body rather than inside it —
  The Atlantic, Substack subtitles, IEEE Spectrum, Quanta — lost both, and
  228 of the vault's 245 Atlantic articles had no dek. The page is read again
  between the headline and the body, and a dek the page's description
  confirms, and a lead picture its card names or its `<figure>` sets, come
  back above the article with the picture's caption. The byline stays in the
  meta row.
- **A page of pictures clips as its pictures** (ADR 0050). Readability finds
  an article by its text, so a photo essay with no prose clipped as whatever
  text the page had elsewhere: *Ways of Seeing*'s wordless chapters came out
  as the site header, none of their 10, 36 and 34 pictures kept. When
  Readability's choice holds no picture and almost no text, the page's main
  landmark's pictures are the article, in order, with their names.

## [0.11.0] - 2026-10-19

### Added

- **The vault job can run off GitHub Actions** (ADR 0046). The job's steps
  are scripts in `packages/processor/job/`, and `run.sh` is the whole job for
  another host — process, commit whatever the processor did, deploy, report —
  committing a run its host killed at the next start. The vault's
  `TIRO_PROCESSOR` variable, set to `external`, stands its workflows down
  (a run by hand still runs), and `vault-template/.janus/` holds the same job
  for a Janus server, with a daily run started by a host timer. The deploy
  dispatch is now a direct API call rather than a third-party action.
- **The processor reads its LLM key from a file too.** When the variable
  `llm.api_key_env` names is unset, `<name>_FILE` may name a file holding the
  key, for a host that hands a job files rather than environment.
- **Clip saves a page's drawn figures as pictures.** On a page whose figures
  its own script draws, Clip first scrolls to each one, takes a picture of it,
  and puts the pictures in the article in place of the links. They are
  committed with the clip, in one commit, as images processing keeps like any
  other. The button says how many and the hint how long, about two seconds a
  figure. A box above it, "Save figures as pictures", is the remembered opt-out,
  and "Stop and clip" ends the capture early. Once saved, the popup shows the
  pictures, and for any figure that stayed a link it says why and what to do
  (taller than the window, covered by a banner, not drawn yet…). A popup
  closed mid-clip saves nothing, and the toolbar button shows a "!" saying so.
  Re-clips take the pictures again. The data disclosure names it, still at version 7 (ADR
  0039, ADR 0045).
- **Charts are described, and can be captured.** A chart drawn as `<svg>` used
  to be deleted without a trace while its title, legend and hover tooltip were
  published as stray paragraphs — GitHub's blog charts left behind
  `P25 / Fetches1 / Pushes2`, and Anthropic's titles ran together as
  "Terminal-Bench 4.0Accuracy vs Cost". It now clips as a link to the chart
  with its name and caption, the sentences around it kept and its chrome
  dropped, and Clip takes its picture too, with its title and legend, in place
  of the link (ADR 0044, ADR 0045).
- **Hacker News threads clip.** An item page used to be clipped as a stack of
  usernames and timestamps, with the post and every comment lost. It is now
  read from HN's own markup: the story link, the Ask/Show/Tell HN text, a
  poll's choices, and each comment as its own quote, nested by reply. Fold a subthread with [–] before
  clipping and it stays out. The reader shows the thread as rails rather than
  italic quotations. This works for saved links too, with no new permission
  (ADR 0038).
- **File an article as you clip it.** Once a clip is saved, the popup lists
  your collections under it — favorites first, read from your vault, with a
  re-clip's collections already ticked — and "New collection…" beside them.
  Tick any, or none: the step is optional, and a tick is committed when the
  popup closes, the same way it is on a Tiro page. Filing a fresh clip no
  longer waits for processing and a deploy. An add made seconds after the clip,
  before GitHub shows the new article, is kept and sent by the next save
  instead of being dropped. The data disclosure moves to version 7, so every
  install re-accepts it once (ADR 0037).

### Changed

- **Article pages load faster.** Images load lazily as you reach them, rather
  than all at once with the page. Each saved image carries its size, so the
  text no longer jumps as pictures arrive. An image still loading from its
  original site no longer tells that site which page showed it, which also
  lets hosts that refuse other sites' links (WeChat, Zhihu) serve it. A large
  picture is served as a WebP copy at most 1600 px wide, made when the site is
  built: the images that get one went from 203 MB to 29 MB across the vault,
  and a collection's cover tiles shrink the same way (ADR 0049).
- **Pages open sooner.** Pointing at a link to another page of the site for a
  moment, or pressing it, fetches that page ahead, so the click lands on a
  page already loaded. The stylesheets and fonts are cached for good once
  fetched, and the fonts load ahead of the stylesheet that names them.
- **The RSS feed carries the latest 100 articles**, about a week's worth, not
  every article. It had grown to 634 KB, fetched in full on every poll by
  every subscriber.

### Fixed

- **Math is typeset properly.** Since math support landed, the site served
  KaTeX 0.18's stylesheet to formulas rendered by KaTeX 0.16, which uses the
  class names 0.18 renamed. So formulas got no line struts, scripts were not
  shrunk, and accents sat wrong, on every article with math. Both now come
  from one release, and a test fails if they drift apart.
- **An article the provider's moderation partly refuses is still translated.**
  DashScope refuses some paragraphs outright, on every run and from every
  host, and one refused paragraph used to fail the whole article, which then
  stayed pending for good: an Atlantic piece on Taiwan failed four runs in a
  row. A refused paragraph now stays in English and the rest is translated.
- **Summaries no longer break off at a quotation mark.** Asking the model for
  “ ” instead of a straight quote, which closes the string in the JSON reply,
  still left about one reply in four cut short on articles that quote terms,
  and two articles kept their first paragraph as the summary. The model is now
  asked for 「 」 in Chinese, which has no ASCII twin, and the processor
  writes them back as “ ”: none of 50 replays was cut.
- **A fake-ip proxy no longer loses saved links and web PDFs.** Processing
  on a machine whose DNS answers for a proxy in fake-ip mode (`198.18.x.x`)
  marked every saved link and web PDF `fetch_failed`, for good, and a PDF
  never got its summary or translation. They are still not fetched there, but
  now stay pending, and the run says why, until a machine with real DNS
  processes them (ADR 0047).
- **A saved link behind a login is no longer saved as the sign-in form.** A
  link the processor fetched was redirected, without cookies, to the site's
  sign-in page, which clipped as an article: github.com/settings/profile became
  "Build software better, together". A link that lands on a sign-in page it
  did not name is now marked `fetch_failed`, saying where it was sent, for a
  clip from a browser to replace.
- **A post's promotional sidebar no longer ends the article.** GitHub's blog
  clips ended with "Explore more from GitHub" and its cards. Readability
  drops every `<aside>` except one it appends beside the article, which it
  renames first; that one is now dropped too, unless it is the article itself.
- **An article is titled with the headline its page shows.** Many Atlantic
  articles were filed under a headline written for search engines, which the
  page never displays: "I'm 53 years old. I'm 36 in my head." for "The Puzzling
  Gap Between How Old You Are and How Old You Think You Are". 44 of 97 were
  affected. The clip now takes the page's `<h1>` whenever the page's own
  metadata confirms it is the headline. Elsewhere this also drops a "— Site
  Name" suffix from a title, and repairs a title whose dashes became control
  characters. Existing articles were retitled in place. `sweep` now reports
  title changes alongside body changes (ADR 0042).
- **X Articles clip whole.** A long-form post on X was filed under the tab's
  title, such as "(5) X", and lost every heading and every link in its text,
  with each paragraph that held a link cut in two. The clip now reads an
  Article from X's own labels: its headline is the title, and each block of its
  text is the paragraph, heading, list item or quote it is. Clips made before
  this need re-clipping (ADR 0043).
- **Pull quotes are kept.** The sentence a magazine repeats in large type
  between its paragraphs — The Atlantic's, a Substack pull quote, Literary
  Hub's — was dropped, or came through as a duplicate paragraph. It is now kept
  where it stood, and the site sets it as a pull quote, upright between two
  hairlines, rather than as a quotation of someone else. A Substack pull-quote
  block holding pictures stays the ordinary content it is. Re-clip an article
  to pick this up (ADR 0041).
- **An embedded video is kept.** A YouTube video embedded in an article — or a
  Vimeo one, or any player Readability recognises — vanished from the clip
  without a trace. It now becomes its thumbnail, linking to the watch page at
  the moment the embed started, and the thumbnail is downloaded with the
  article's other images. A player with no thumbnail to name becomes a link,
  as does The Atlantic's own video player, which now links to the Atlantic's
  page for the video. On the site, a thumbnail that opens a video carries a
  play badge, and so does the poster of a clipped `<video>`. Re-clip an
  article to pick this up (ADR 0040).
- **An interactive figure is described, not lost.** A figure a page draws
  with its own script — a canvas filled once it scrolls into view — vanished
  from the clip and left its caption behind as loose prose, while the figures
  already drawn leaked their labels and button text into the article. Each now
  becomes one line linking back to the figure on the page, with the author's
  own description of it and its caption, translated like any paragraph.
  Re-clip an article to pick this up.
- **A clip records the build that wrote its body.** `tiro.clipper_commit` came
  from the popup's build, while the page body comes from the clipper
  extracting it, a separate file. The clipper now stamps its own commit. A body
  the popup fetched (an arXiv full text, a GitHub markdown file) still records
  the popup's.
- **A PDF's paragraphs come out as paragraphs.** The layout route cut
  paragraphs in pieces in five ways:
  - a scan's OCR sizes wobble between 9 and 10pt;
  - typeset text marks paragraphs by indent alone;
  - a footnote mark sits above its line;
  - a paragraph runs over a page break;
  - running heads alternate by page, or stack two lines deep, like JSTOR's
    download stamp.

  A paper's author list, set in heading sizes, also no longer comes out as a
  heading per name.

  A 1973 scan came out as 259 fragments, each page's head and stamp left in
  the text, and every hyphenated word stranded at a cut. Each case now has a
  rule. A footnote or exponent keeps its superscript, so `10<sup>13</sup>`
  no longer reads as 1013. Ligatures a font maps wrongly are left as they
  are: any repair would be a guess at the text. A web PDF picks this up the
  next time it is processed (ADR 0028, clauses 7b and 7c).
- **Code inside a list item or a quote is no longer rewritten by translation.**
  Only a top-level code block was kept from the model. A fence one level down
  went with the prose, and could come back with its comments translated, its
  tags stripped, or its fence broken, while alignment still passed. Nested code
  is now masked like math and checked afterwards; a block whose code changed
  stays in the original (ADR 0038). Existing translations change only when an
  article is reprocessed.
- **Web PDFs are clipped again.** On current Chrome every PDF tab was saved as
  an empty article titled with its host, and processed into a summary saying
  so: Chrome's PDF viewer no longer has the `<embed>` the clipper recognised it
  by. It is now recognised by the document's content type, and the PDF is
  clipped as the stub ADR 0026 describes and converted when it is processed.
  A PDF already in the vault with an empty body needs a re-clip to get one.
- **A PDF article takes the document's own title.** Chrome keeps a PDF's title
  out of the page, so a clip is named after the file, and a saved link that
  turns out to be a PDF was filed under its host for good. Processing now
  replaces either placeholder with the title the document itself carries.
- **The popup refuses to clip an empty page.** A page that yields no body,
  and is not a PDF — or a document fetched from its publisher that turns out
  to be empty — is now refused with a sentence saying so instead of being
  committed as an article with nothing in it.
- **A video in an article is kept.** The clipper used to drop every `<video>`
  silently — poster frame and all — or publish the page's "your browser does
  not support video" fallback as if the author had written it. A video is now
  clipped as its poster frame, linking to the file it plays, and a captioned
  one keeps its caption; one with no poster becomes a plain link. A page that
  opens on a video is no longer summarised by that fallback text either.
  Articles clipped before this need a re-clip to get their videos back.
- **An arXiv figure no longer says "Refer to caption".** LaTeXML gives every
  figure image that alt text — or "[Uncaptioned image]" — which is all a
  screen reader or a broken image had to go on. The clipper now leaves it
  empty; the caption is already printed beside the image.
- **A Distill citation no longer leaves a gap.** Distill fills its citations
  in from script, so a clip sees them empty, and a cited sentence read
  `(Inception Labs , Gemini Diffusion )`. The empty citation now goes with the
  space before it. The citation itself is still lost.

## [0.10.0] - 2026-10-02

### Added

- **Remove an article from the extension.** "Remove", at the foot of the popup
  — on an article's Tiro page, or on a page this machine clipped — deletes the
  article from your vault, with its images and translation, and takes it out
  of every collection, in one commit; the push redeploys the site. It first
  reads the article from the vault, so the confirmation card names the title
  your vault has rather than anything the page claims. The
  vault's git history keeps a copy. The data disclosure's version 6, which
  ships in this release with "Clip link", also describes it, so it asks for no
  second re-acceptance (ADR 0036).

- **Save a link from your iPhone.** A Share Sheet shortcut writes the link into
  the vault's `inbox/`, and the next run fetches the page, clips it with the
  extension's own clipper and processes it like any clip. A page that cannot be
  read without a browser — a login, a bot check, text built by scripts — is
  marked `tiro.fetch_failed` and reported once rather than retried every day;
  a clip from the browser replaces it. The same marker now settles a PDF that
  is a scan or too long, which used to stay pending forever (ADR 0034). The
  shortcut is built, not assembled by hand: `bun run --cwd apps/shortcut
  build` writes it and signs it on a Mac, and importing it asks for the phone
  token, so the file carries none. Setup is in the runbook, "Saving from
  iPhone".

- **"Clip link to Tiro" in the extension's right-click menu** saves a link
  without opening it, the same way the phone does. The toolbar button shows
  whether it was saved, already there, or refused. It adds the
  `contextMenus` permission, which Chrome grants without a warning, and the
  data disclosure moves to version 6, so every install re-accepts it once.

- **Collections, and favorites.** A collection is a hand-picked, ordered list
  of articles kept in the vault as `collections/<id>.md`; favorites is the one
  every vault has. They are the first thing in the vault written by a person
  rather than the pipeline — tags and categories are the model's — so they are
  kept out of article frontmatter, which the processor rewrites on every run
  (ADR 0029).

  The site publishes them at `/collections/`, with `/favorites/` as a shortcut,
  and marks an article's own collections on its page. An unlisted article stays
  off its collection's public page. A push that only changes collections
  redeploys the site through the vault's new `publish.yml` and never starts
  processing, so curation costs no model calls. `validate` checks every member
  exists, and `sweep --recanonicalize` carries memberships across a slug
  change.

  On a Tiro page — recognized by a marker the site publishes, on any domain —
  the clipper offers a tick-list of collections instead of a clip button.
  Ticks are queued and committed as one commit when the popup closes, so a
  burst of edits is one push and one build. An add is checked against the vault
  first, since any page can claim to be a Tiro site. The data disclosure moves
  to version 5: it used to promise that closing the popup discards everything,
  and a kept tick is the one thing that is not discarded.

- **Collections as a gallery, with covers.** `/collections/` is now a grid of
  cards, each with a cover built from its members' own pictures. Avatars,
  badges and page-wide banners are passed over, and a shelf with no pictures
  gets a typographic cover instead. A collection page opens with its cover as a
  banner, and a shared link previews it. A cover can be pinned by hand with
  `cover: articles/<slug>/assets/<file>`. `validate` reports one that has gone
  stale, and `sweep --recanonicalize` carries it across a slug change
  (ADR 0030).

### Changed

- **Tags are written Chinese first, in one form.** The model used to write
  free-form tags in whatever language and spelling it picked, and ~180 articles
  had 768 tag pages, 85% of them holding a single article — including the same
  topic twice, as `ai安全` and `ai safety`. Tags are now Chinese first —
  `强化学习`, `熵` — with English only where Chinese writing keeps it (`AI`,
  `LLM`, `Git`) or where Chinese is less precise (`AI Safety`, `Agent`), in
  their natural case, and `tags.aliases` in
  `tiro.yml` spells, merges or refuses tags as they are written. The model is
  also shown the vault's own vocabulary — every tag two articles share — and
  asked to reuse it; an article may coin at most three tags outside it. Two new
  commands: `tiro-process tags` measures the vault's tags, and `tiro-process
  retag` brings already-processed articles up to the same rules, translating
  their tags rather than pruning them (ADR 0033, ADR 0035).

- **A hand edit to the vault publishes itself.** Hiding an article, deleting
  one, a repair or a slug migration used to end with "then dispatch a deploy",
  because the vault workflow only deployed when it had processed something. It
  now deploys after every push and every manual run, so each of those is a push
  and nothing else. Copy the new `process.yml` from `vault-template/` into the
  vault to pick this up (ADR 0032).

- **The vault workflow also runs daily.** An article too long for one run used
  to wait, half-translated, for the next clip to start another. The daily run
  finishes it without one; with nothing pending it takes about a minute and
  deploys nothing (ADR 0032).

- **A failed article now fails the run, and GitHub emails you.** The processor
  exits 0 on purpose, so a run was green whether its articles processed or
  failed, and the only trace was a log line. Each run now writes a summary to
  its Actions page, and turns red in its last step — after it has committed and
  deployed, so nothing is lost — when an article failed hard or could not be
  read. Budget deferrals and summary/translation markers are listed but never
  turn it red (ADR 0032).

- **A provider outage stops the run instead of eating it.** Three articles in a
  row failing on a server fault, a rejected key, a rate limit or no connection
  now end the run, leaving the rest pending for the next one — where before
  every article paid its full retries until the budget ran out. An outage in the
  middle of a PDF no longer costs it its structure for good: that used to be
  recorded as the model's verdict on the batch, and now leaves the article
  pending. A refused request (400) and a timeout still fall back as before
  (ADR 0032).

- **Tokens warn before they expire.** A weekly workflow in each repo checks the
  GitHub token its workflows hold and fails — so GitHub emails you — 30 days
  before it expires, or at once if it has already been refused. The
  extension's **Test connection** now says when its own token expires, and
  warns under 30 days. The runbook's "set a calendar reminder" is gone
  (ADR 0032).

- **The search page lists tags only.** The categories row repeated the tags
  (`ai` was a chip in both) without saying it was something else. An article's
  category is still a link on its row and in the reader, and `/categories/` now
  goes to the library (ADR 0031).

### Fixed

- **Deleting an article while a run is processing it no longer costs the
  run.** The run's commit-back rebased onto `main` with `-X theirs`, which
  cannot settle an edit of a file `main` deleted: the rebase stopped, the step
  failed, and every article the run had finished — with every translation
  checkpoint it wrote — was thrown away. Files it had only added under the
  deleted article would have come back as an orphan directory. A deletion now
  wins: the run drops what it wrote under that article, logs a notice, and
  commits the rest (ADR 0036). The vault's `process.yml` must be copied in
  from `vault-template/` for this to apply.

- **An article split around ads is clipped whole.** Ars Technica serves each
  stretch of an article in its own container, with an ad slot between, and
  Readability kept only the last — a saved link came back as five of fourteen
  paragraphs, opening mid-argument. The clipper now joins such stretches
  before extracting, and only when nothing but page chrome lies between them —
  wrappers, and ad slots however full a reader's browser has made them; a
  sweep over the vault showed no other article changes.

- **A failed reprocess no longer strips an article's tags.** When every summary
  reply was unusable, the pipeline kept the old summary but wrote the
  fallback category and an empty tag list over the article's real ones, taking
  it off every tag page. It now keeps them.

- **In dev, list pages and term links now pick up vault edits.** The listed
  articles and the term-page index each outlived the vault read they came from,
  so an edit showed up on the article page and nowhere else.

## [0.9.0] - 2026-09-22

### Added

- **A PDF now keeps its headings, its code blocks and its lists.** It used to
  arrive as unbroken prose: the extractor flattened every run of text to a
  string, and a model was then asked to infer the structure back from the
  wording. The structure was in the document all along — pdf.js reports the
  font, the size and the position of every run, and `extractText` was throwing
  all of it away (ADR 0028).

  Headings now come from the size hierarchy, fenced code from fixed-width
  faces, lists from bullets, and paragraphs from the gaps the document itself
  put between its lines. Indentation inside a fence is preserved. Tabular
  blocks are recognised by their column alignment and fenced rather than
  rebuilt — a mis-read column corrupts data, while a fenced block only looks
  plain.

  **Most PDFs no longer reach the model at all**, which makes conversion
  faster, free, and — for the first time — testable, since nothing about the
  result depends on what a model happened to say. The structure pass stays for
  documents with genuinely nothing to read: one size, one face. The run log
  says which path was taken.

  Still missing, and not fixable this way: figures are not in the text layer at
  all, and equations remain flattened text.

  **A PDF already in the vault keeps the body it was given** — extraction does
  not re-run for an imported document. Re-import the file to pick this up.

- **A PDF on your own computer can be imported.** Clipping only ever worked on
  a URL, so a document that was never published — a report, something a tool
  generated — had nowhere to go. The extension's Settings page now has an
  **Import a PDF** button: it reads the text layer on your machine and commits
  it, and the processor restructures it on the next run exactly as it does a
  clipped one (ADR 0027).

  This was ruled out when PDF clipping shipped, on the grounds that the
  processor fetches the document and CI cannot reach your disk. That still
  holds — nothing binary enters the vault — but the other half of the argument
  turned out to be narrower than it sounded. "The extension cannot read a PDF"
  is true of one in a *tab*, where Chrome renders it in a plugin the DOM does
  not see; it says nothing about a file you hand it. A file picker needs no
  permission at all, and pdf.js is loaded only when you pick something, so
  Settings does not pay 1.6 MB to be opened.

  **An imported document is filed under its filename** — `local:report.pdf` —
  and **starts unlisted**. The site shows the name rather than a link, since
  there is nothing to open, and says "imported from" rather than claiming it
  was published somewhere. Worth knowing before you import: the filename
  becomes the public address, and unlisted removes an article from every index
  without putting it out of reach, so rename a file whose name says more than
  the document should.

  Scanned PDFs are refused while you are still looking at the page rather than
  hours later in a run log, and `--force` keeps the converted text — there is
  nothing to re-extract, so re-import the file to rebuild it.

- **PDFs can be clipped.** Until now a PDF tab was a dead end: Chrome renders
  the document in a plugin the DOM cannot see, so the extension refused it
  rather than commit an empty article. It now clips a **stub** — the URL and
  the title — and the processor builds the body during processing, fetching the
  document itself and reading its text layer. Nothing binary enters the vault,
  and no new extension permission is asked for, because the extension never
  fetches the PDF. Where a publisher offers an HTML twin the existing fetch
  still wins: an arXiv `/pdf/` URL goes on fetching `arxiv.org/html/<id>`,
  because stubbing it would file the lesser body under the paper's own slug
  (ADR 0026).

  The conversion is text-layer extraction plus a model pass that restores
  headings, paragraphs and rejoined hyphenation. That route was chosen over
  rendering pages for a vision model because it needs no capability the vault's
  provider does not already have — file input is not part of the
  OpenAI-compatible chat-completions shape at all, and the client is text-only.
  Running headers and footers are removed first, deterministically, since "this
  line, modulo its page number, opens eleven of fifteen pages" is a fact rather
  than a judgement to delegate.

  **A PDF article is honestly worse than a page clip**, and the popup says so
  before you commit: no figures, equations flattened to text, and tables left as
  extracted lines rather than rebuilt — a blank cell and an absent cell are the
  same bytes in a text layer, so a rebuilt row would be a guess that reads as
  data. Scanned PDFs are refused outright rather than filed as empty articles;
  OCR is out of scope. Every reply from the model is measured against its input
  and a batch that fails keeps the raw extracted text, because a summary
  wearing clean Markdown is otherwise indistinguishable from success.

### Fixed

- **Saving an empty settings form can no longer wipe every machine.** With
  settings sync on, Save published whatever was in the form to the whole Chrome
  profile, and every other machine's service worker mirrored it down — so an
  empty form replaced a working configuration everywhere, including the local
  copies kept precisely so nothing is ever lost. The form is empty for an
  ordinary reason: on a machine where Chrome Sync is off, paused, or excludes
  extension data, `chrome.storage.sync` degrades to a private local area
  without saying so, and the settings never arrive. Save now refuses a
  configuration that could not clip anyway, and turning sync on will not push
  one up. The same rule applies to configurations arriving *from* sync, so a
  machine still on an older build cannot push the wipe onto an updated one —
  and opening Settings clears an empty configuration an older machine already
  left there, which otherwise nothing would, since every configured machine
  ignores it and only newly installed ones pick it up.

- **Settings sync now says what it needs in order to work.** It has always had
  a precondition — Chrome Sync on for the profile, with extensions among the
  synced data — and never mentioned it, while reporting a flat "Settings sync
  is on." on machines where it could not possibly be. Chrome offers no way to
  ask whether sync is running, so the hint states the condition and points at
  `chrome://settings/syncSetup`, and the confirmation names the thing you can
  actually check: your other computer should open Settings with the box
  already ticked.

## [0.8.0] - 2026-09-19

### Fixed

- **Emphasis in Chinese rendered as punctuation.** Half the library showed
  `细节_真的_很重要` instead of italics. Two unrelated causes, both about CJK.
  CommonMark refuses `_` as a delimiter between word characters so that
  `snake_case_name` stays one word, and CJK ideographs are word characters with
  no spaces between them — 383 spans across 67 of 134 translations, inherited
  from the `_` Turndown wrote for every `<em>` the clipper ever saw. Separately,
  a span whose text ends in CJK punctuation (`**事实上，**`) does not close under
  any delimiter — another ~85. The clipper now writes `*`; the processor repairs
  what the model mirrors, in `zh.md` and in the translation checkpoint alike;
  `tiro-process repair` repairs the vault; and the site and `@tiro/shared` parse
  with `remark-cjk-friendly`, the proposed CommonMark amendment for CJK, which
  is the only thing that can read the second class (ADR 0025).

- **Summaries that stopped mid-sentence.** The model sometimes returned valid
  JSON carrying a `summary` cut off mid-clause — 13 of 135 articles, one of them
  30 characters ending on the word before the comparison it was making. Nothing
  noticed: the schema asks only that the field be non-empty, and the summary is
  the one field no later stage reads, so it reached the page and the meta
  description as written. The summarizer now checks that a summary ends like a
  finished sentence and asks again if it does not, using the retry loop that
  already corrects invalid JSON. A summary cut on every attempt is kept rather
  than replaced by a first-paragraph excerpt — it is short, not missing — and
  the article is marked `tiro.summary_failed` so it can be found later, which is
  exactly what was missing when these went unnoticed. The marker now means "this
  summary needs a human look" by either route; the run log says which.

### Added

- **In-document links work.** A clipped article kept its footnote and citation
  links but never the targets they point at, so all of them were dead — 35 of
  the vault's articles carry such links, and one arXiv paper carries 258 of
  them, every citation in the paper. Two independent causes: Turndown drops an
  anchor because markdown has no syntax for one, and the site's sanitizer
  renames every `id` while leaving the links alone. The clipper now carries over
  the targets something actually links to, and the reader reconciles them —
  scoped per pane, since the original and the translation share one document.
  Measured recovery on real pages: 9 of 9, 188 of 194, 34 of 34, 30 of 30
  (ADR 0024). A reference the page's own script had replaced with a button is
  restored first — Readability deletes every `<button>`, which had been costing
  such a page both its footnote marker and the note's way back. Existing
  articles need a re-clip to gain any of this.
- **Markdown files clip as markdown.** A `.md` served as plain text —
  `raw.githubusercontent.com`, GitLab, Codeberg, anywhere — used to arrive as a
  single code block: Chrome renders `text/plain` as a body of one `<pre>`, and
  nothing asked what kind of document that was. The consequences compounded,
  because code is verbatim by contract: the article could not be translated, so
  its `zh.md` was a byte-identical copy of the English; its title was the
  hostname; and every repo-relative image resolved against the site's own
  origin. The file is now carried through as the markdown it already is, with
  its destinations resolved against the URL the bytes came from, its
  reference-style links inlined so each block still renders standalone, and its
  title taken from its own frontmatter or first heading. Detection is by
  document shape rather than by hostname, so nothing about it is GitHub-specific
  (ADR 0023).
- **A GitHub markdown file is one article, however you reached it.** The raw
  bytes and the `blob` page are one identity, and `refs/heads/main` and `main`
  are one ref; a different branch, tag or SHA stays a different article, since a
  ref is a pin rather than a variant. Because the identity collapses, clipping
  the blob page would *replace* a clip of the file with GitHub's rendering of
  it — so the popup fetches the bytes instead, under a new optional host
  permission for `raw.githubusercontent.com` asked for from the Clip flow's own
  gesture, exactly as arXiv already worked. Nothing is fetched when you are
  already on the raw URL — and if the fetch is declined or fails, the page is
  not clipped at all rather than clipped as the rendering: the popup names the
  raw URL to open instead, which needs no permission. The one affected article in the vault must be
  re-clipped, and moves to a new slug; `sweep --recanonicalize` performs the
  rename offline first.

- **Opt-in settings sync for the extension.** Ticking "Sync settings across my
  devices" on the options page moves the GitHub owner, repository, branch,
  token and language preference into `chrome.storage.sync`, so a machine signed
  into the same Chrome profile configures itself with nothing typed. Off by
  default, and deliberately so: turning it on puts the token on Google's servers
  and on every device on the profile, and ends the per-machine token revocation
  the runbook otherwise recommends — a trade for the account's owner to make,
  not a default to inherit (ADR 0022). Settings are mirrored to local storage
  either way, so unticking copies them back down before clearing the synced
  keys. The clip record stays local (one key of up to 500 entries would exceed
  sync's 8 KB per-item cap) and so does the disclosure acceptance (consent to
  read pages belongs to an install, so each machine still asks once).

## [0.7.0] - 2026-09-14

### Added

- **Short links and a share control.** An article now also answers at
  `/s/<id>/`, which turns a 104-character URL into a 36-character one, and the
  reader's toolbar gained 分享, 复制链接 and a sticky way out to the publisher.
  The id is not assigned — it is the 8-hex hash the slug already ended with,
  read back out, so there is no registry, nothing in the vault changes, and any
  component that can compute a slug can compute the link. The long URL stays
  canonical; the aliases carry `noindex` and stay out of the sitemap. Two
  articles deriving one id lose it both rather than have one reassigned
  something a later rebuild could resolve differently. Note the short link is
  *shorter*, not more durable: a canonicalization change moves it exactly as it
  moves the long path. ADR 0019.

### Fixed

- **A summary that fell back is prose again.** When the LLM summary fails the
  processor falls back to the article's first paragraph — but it took the first
  `paragraph` block, and a line holding nothing but a linked image is a
  paragraph too. An article opening with a hero image was summarized with
  `[![](./assets/….jpg)](https://…)`, which the site prints verbatim on the card,
  in the reader and into `<meta name="description">`. It also used the block's
  exact source, so a real paragraph carrying `**bold**` or a link would have
  shown its punctuation the same way. The fallback now skips paragraphs that
  render as nothing and returns what the paragraph renders as. Two articles in
  the vault were affected, both marked `summary_failed`.

- **One bad asset no longer fails every deploy.** A clip brought in a site's
  view counter as a content image — thirty bytes of
  `<svg><!-- View Proxy --></svg>`, with no dimensions to read — and Astro's
  content layer, which renders each article at load time purely to measure the
  images it references, failed the build. Not that article's build: every
  article's, for four hours, silently, because the deploy builds before it
  uploads and the old site stayed up. The site now reads the vault from the
  filesystem, which is where it always got its content from anyway: it declares
  no Astro schema, renders with its own pipeline, and serves assets as plain
  copies. There was not one `/_astro/` asset path in 102 built article pages,
  while 119 MB of processed images were being built and uploaded on every
  deploy — now 1.5 MB. A malformed asset costs one image instead of the whole
  site, the sitemap's separate vault reader folds into the same one, and a
  dimensionless SVG in the fixtures keeps it that way. ADR 0020, superseding
  ADR 0006's loader decision.

### Changed

- **One sticky bar on an article, not two.** The site header and the reader's
  toolbar both stuck to the top — about 97px of chrome above the text, and 146px
  at 390px where the toolbar wraps. On an article the header now scrolls away
  and the toolbar takes the top; the nav returns at the top of the page and 返回
  is the way out in between. Below 688px the share buttons drop out too: a
  phone's browser already carries a share control, and the source link is in the
  title block and the end-note, so the page was paying a whole row to repeat
  what is a tap away. The view and font controls stay on the left rather than
  moving to the middle — in 左右对照 the page centre is the gutter between the two
  text columns. The chrome deliberately keeps a fixed distance from the viewport
  edges rather than following the content column: aligning it was built and
  reverted, because a page's measure is not constant and a header that moved
  when the reading mode changed read as instability rather than design. ADR
  0021, superseding ADR 0014's sticky-toolbar clause.

- **One mark, everywhere.** The favicon, touch icon, social card and the
  extension's toolbar and store icons were an oxblood "T" monogram while the
  site header and footer carried the two-bar mark, so Tiro looked like two
  products depending on where you saw it. The bars win — they are what a reader
  sees on every page, and what the design's own `favicon.svg` draws. As a tile
  they are the icon; set beside the wordmark on a shared baseline they are the
  header, the footer and now the social card, which previously stacked a badge
  above the wordmark and shared no lockup with the site at all. The design
  endorsed both marks in the same breath, which is how they drifted without
  anyone deciding; ADR 0018 decides. The extension's published icon changes with
  it, so that half waits for the current review to clear.

### Fixed

- **The logo bars sat below the wordmark's baseline** — 2.75px in the header,
  1px in the footer — so the mark sagged away from the word it belongs to.
  Centring aligned the bars on the wordmark's *line box*, but Spectral's ascent
  far exceeds its cap height and "Tiro" has no descenders, so every pixel by
  which the bars overshoot the capitals was landing below the baseline instead
  of above it. They now sit on the baseline and overshoot upward, the way an
  ascender does. Baseline alignment rather than a nudge, because the header is
  Spectral and the footer is a system sans: their metrics differ enough that any
  fixed offset would be wrong in one of them. The extension's popup and options
  page carry the same lockup and had the same 2px sag; both are fixed, so the
  popup's status label now shares a baseline with the wordmark rather than
  centring against it.

### Added

- **The clipper installs from the Chrome Web Store.** Published unlisted, so the
  [listing](https://chromewebstore.google.com/detail/tiro-clipper/nafagcbjjhifjekjahhcobhekgokgfbm)
  link is the only way in and store search will not surface it. That buys
  auto-updates and a permanent extension ID, which the unpacked install — still
  the route for an unreleased build — cannot give: its ID is derived from the
  folder path, and it never updates itself. Installing on a machine that already
  has an unpacked copy means removing that copy first, or both clip every page.

## [0.6.0] - 2026-09-13

### Added

- **Unlisted articles.** `unlisted: true` in an article's frontmatter keeps it
  out of the library, the pager, the tag and category pages, the search index,
  the RSS feed and the sitemap, while leaving it built and reachable at its own
  URL with a `未公开` label and a `noindex, nofollow` robots tag. The vault's
  only levers until now were deleting the article or moving it out of
  `articles/`, both of which take the URL with it. Set by hand, and carried
  forward by both the processor and a re-clip, so hiding an article stays
  hidden. It hides an article from anyone
  browsing the site, not from anyone who knows the source URL — slugs are
  computable from it — so it is not access control (ADR 0017).
- **Article titles are translated.** The library, the reader's title block and
  search results now show a Chinese title beside the original — the last thing
  on the page that was still in the source language, under a Chinese summary,
  Chinese tags and a Chinese interface. It is written into frontmatter as
  `title_zh` by the same LLM call that writes the summary, which is the point
  rather than a saving: the two render one under the other in every library row,
  so produced together they agree on how a term is rendered. The reader's
  two-column title block was built for this in the "Later Reader" design and had
  never held real content, because the title it could *derive* only exists for a
  body that opens by repeating its own title, which no scraped page does
  (ADR 0016). Alongside it, `summary_orig` gives the reader's 摘要 a counterpart
  in the article's own language, so the head reads as a pair like every row
  below it — for new clips and re-clips only. Existing articles get their titles
  from a one-shot `tiro-process backfill-titles`, which spends one small call
  each instead of re-translating 27 whole bodies.
- **A Star link in the site header.** The GitHub mark and a "Star" label sit at
  the right end of the header beside the paper switch, on every page; below
  `sm` the label drops and the mark stays, and under 360px the whole group
  goes — measured, the button overflows the one-row header below 355px and
  wraps 搜索与标签 onto a second line, and the nav is worth more there than an
  outbound link. The footer already linked to the repo, but in mute 12px type
  below the fold next to 隐私政策 and RSS. No star count: the site promises in
  its privacy policy that it runs no third-party requests, and a build-time
  number would go stale between deploys — the link is the whole affordance.
- **"Open in Tiro →" after a clip.** The popup links to the article's page on
  the site (from the manifest's homepage and the slug it already holds) beside
  the GitHub "View in vault" link, with a note that the page appears once
  processing finishes. A page clipped before from the same machine gets the
  same pair, with Re-clip as an outline.
- **Reading time in the popup**, next to the word count — the same function
  the site uses, now in `@tiro/shared`.
- **Two more reading preferences.** The home view (list or cards) now has a
  row in Settings — it already persisted, but only the toggle above the list
  said so — and a new **layout width** runs the library and the side-by-side
  reader in three steps (紧凑 880/1120, 标准 1040/1240, 宽 1200/1400). The
  single column stays 800px on purpose: its line length is a typographic
  constraint, not a taste.

### Changed

- **The reader's title block shows one language at a time.** Choosing 中文 or 原文
  used to collapse the body panes but leave both titles and both summaries in the
  head; now the head follows the panes, with the meta row and the tags staying in
  either mode because they are the article's rather than one version's. The
  Chinese title became an `h1` in the process — the page had exactly one, so
  hiding it would have left 中文 with none. In the same pass the mirrored Chinese
  meta row is gone (it repeated the original's domain and author, differing only
  in how the reading time was phrased), the tags moved under both columns, and
  the summary labels stopped reading as the summary's first word: the original's
  side says "Summary" rather than a second 摘要, and both are set in the UI sans
  that `--font-ui` exists for.
- **Reading preferences are now all applied before first paint.** The reader mode
  was the only one of the five read from `localStorage` after hydration, which
  cost a flash; it now sits on `<html>` beside paper, text size, library view and
  layout width, written by the same blocking head script. The article root
  carries `data-paired` instead, a build-time fact, and every rule keyed on the
  mode requires it — without that, 原文 would hide the only Chinese on an article
  whose translation was refused, and 中文 the English title above an English body.
  With JavaScript off a paired article now renders in the single measure rather
  than side by side, the same way paper and width already fall back.

- **The chrome is set in a system sans.** The nav, meta rows, pager, footer,
  reader toolbar and settings help left the reading serif for `--font-ui`
  (system-ui, PingFang SC, Hiragino Sans GB). The serif's CJK fallback is a
  system Songti whose horizontal strokes are hairlines at 12–14px and which
  ships no medium weight, so the chrome read faint however dark the ink got —
  it was never a contrast failure. Content is untouched: titles, summaries and
  the reader body stay Spectral, domains and counts stay JetBrains Mono. In the
  same pass `-webkit-font-smoothing: antialiased` became dark-paper-only, where
  it stops light-on-dark rendering too heavy; on cream and white it was only
  thinning strokes.
- **The misalignment warning is visible again.** The notice shown when a `zh.md`
  fails block alignment carried a `text-amber-700` utility that Astro's scoped
  `.notice` rule outranked, so it had always rendered in the same muted grey as
  an ordinary note. It now uses a `--warn` token applied in the scoped style
  (5.5:1 on cream, 7.9:1 on dark). Disabled pager arrows moved off `--rule`
  (1.3:1) to the muted ink.
- **Setting the type size shows the type.** Two lines in the reader's own
  face, at the chosen size, sit under the row in Settings; the range now runs
  to 32px instead of 26.
- **Site layout follow-ups.** The reader's title block now follows the
  layout switch, so 中文 and 原文 are one centred column top to bottom; side by
  side, the summary sits in the right column over the translation pane
  instead of hugging the left. The single-column reader widens to 800px and
  the Library to 1040px. The paper switch moves from the reader toolbar into
  the header, on every page.
- **The extension follows the "Tiro Clipper" design** (ADR 0015). The popup
  and the options page move onto the site's tokens — cream or dark paper by the
  OS scheme, oxblood, Spectral and JetBrains Mono bundled from the same
  `@fontsource` packages — and the toolbar icon becomes the monogram the site's
  favicon carries, written by the same brand script. The popup shows a short
  header label (Reading…, Ready, Saved ✓, Saved Sep 2, Failed) with the full
  sentence under the card, the excerpt Readability already produced, and gives
  the arXiv note its own slot. Rendering goes through a pure, tested view model;
  a development build paints canned states for `popup.html?state=…`. Nothing
  the disclosure promises changes; the clipped files are byte-identical. Store
  images regenerated for the next release. Release bump: **minor**.

- **The site follows the "Later Reader" design** (ADR 0014). Cream paper,
  oxblood accent, Spectral and JetBrains Mono replace the terracotta card
  grid and Source Serif 4. The home page is a paginated Library (`/`,
  `/page/N/`, twelve a page) with a List/Cards switch instead of month-grouped
  cards; the nav is 首页 · 搜索与标签 · 设置. `/search/` carries the search field,
  every tag and category as chips, and results rendered over the Pagefind JS
  API; `/tags/` and `/categories/` redirect to it. The reader gains a sticky
  toolbar — layout, text size, paper — and a title block with domain, author
  and a build-time reading time; a body that opens with its own H1 no longer
  shows the title twice. Reading preferences (paper cream/white/dark, text
  size, default layout, list view) live in `localStorage` on a new
  `/settings/` page; the header's light/dark toggle is gone and its stored
  choice migrates. Favicon, touch icon and social card are the oxblood "T"
  monogram, regenerated by `apps/site/scripts/brand.ts`. The extension's
  popup and icon are unchanged until their own redesign.

## [0.5.0] - 2026-09-05

### Added

- **One arXiv paper is now one article.** `/abs/`, `/pdf/`, `/html/`, the
  version suffixes and the `www`/`export`/`ar5iv` hosts all normalize onto the
  abstract URL — which is what arXiv itself declares in its `rel="canonical"`,
  versionless. Until now each form clipped separately, so one paper could
  accumulate five articles and a re-clip from a different URL never overwrote
  the first. The rewrite fires only on a known host, a known paper route and an
  exact identifier match, so `/list/cs.AI/recent` stays an ordinary page
  (ADR 0013).
- **An arXiv paper is always clipped from its full text.** Collapsing the URL
  forms without this would be a trap: `/pdf/` has no readable text and `/abs/`
  is one paragraph, so clipping either would have overwritten a full-text clip
  with less. The popup fetches `arxiv.org/html/<id>` itself under an optional
  `arxiv.org` host permission, asked for from the Clip flow's own user gesture —
  optional so an update is never disabled pending re-approval. When arXiv has no
  usable HTML it falls back to the abstract page, whose `citation_*` tags are
  better metadata than the HTML would have given: `arxiv.org/html/1412.6980`
  answers HTTP 200 with a valid document whose entire body is "See pages 1-last
  of 0_adam_main.pdf".
- **`tiro.source_url`** records the URL a body was read from when that is not
  the article's own — for arXiv, the versioned HTML page, which is also where
  the version survives after the identity drops it. Optional and additive, so
  `tiro.schema` stays at 1.
- **The first-run disclosure re-prompts once** (`DISCLOSURE_VERSION` 2). It now
  names arxiv.org alongside GitHub, and a new outbound destination is a practice
  change the Web Store asks to be re-disclosed — whichever way the optional
  permission is answered.
- **`sweep --recanonicalize`**, the repair path for a changed identity rule.
  `validate` could already detect that a directory name no longer matches its
  URL's slug but nothing could fix it, and an article under a stale name is
  invisible to the next clip of its own page. It renames and rewrites the
  frontmatter, leaving bodies and `zh.md` alone, so nothing is re-queued and the
  migration costs no LLM calls.

### Changed

- **The privacy policy and store listing now say what the code does.** Both
  claimed the extension sends data to exactly one third party and only after
  Clip; the arXiv fetch is a second destination and happens while the preview is
  built, and the token also travels on the options page's "Test connection".
  Three review rounds each narrowed one claim and left a broader one intact
  above it, so the audit was widened to every absolute in the user-facing copy.
  The surviving promises are the narrow ones: the token and everything clipped
  go only to GitHub, arxiv.org learns which paper is being read and nothing
  else. The popup and disclosure panel say "nothing is sent to your vault"
  rather than "nothing is sent", in both languages.

### Fixed

- **A LaTeXML paper's metadata is read rather than guessed.** arXiv's HTML pages
  carry no `<meta>` at all, so Readability scraped the rendered author block —
  which is where `author: "Stephen Chung\nThanks: DualverseAI; University of
  Cambridge"` and excerpts made of `††thanks:` markers came from. Title, authors
  and abstract now come from `.ltx_title_document`, `.ltx_personname` and
  `.ltx_abstract`, keyed on the LaTeXML classes rather than on arxiv.org, so
  ar5iv and every mirror benefit too.
- **A PDF is refused instead of committed as an empty article.** The popup's
  only check was `^https?:`, which a `.pdf` URL passes, so the clipper was
  injected into Chrome's PDF viewer — an HTML shell with no readable text — and
  the Clip button stayed enabled. This was open on every site, not just arXiv.

## [0.4.0] - 2026-09-04

### Added

- **Code blocks are syntax-highlighted.** Shiki has been wired in since ADR
  0009, but every one of the vault's 40 fences was bare, so every block rendered
  as plain text — and re-clipping could not have fixed most of them, because the
  pages they came from pre-highlight with Shiki themselves and state no language
  anywhere in their markup. A fence's language now comes from the first of four
  sources that answers: markup the page wrote, chrome the page wrote for a human
  (a tab reading `Python`, a header naming `src/main.rs`), inference from the
  code text at build time, or nothing. Inference stays at render time because a
  guess written into the vault is permanent while a guess made at build time
  costs one build — which matters here because roughly 16 of those 40 blocks are
  English prose an author fenced for display, so the expensive failure is a
  paragraph painted as Ruby, not a block left plain. Built against the live
  vault, the site goes from 0 coloured tokens to 2686. See ADR 0012.
- **`sweep --fill-languages`** backfills fence languages onto clips taken before
  the language chain existed, rewriting `index.md` and `zh.md` in lockstep —
  through a temporary and a rename — so block alignment survives. Reports by default; `--write` applies. A fence whose
  declared language disagrees with what the code reads as is left bare and
  reported rather than written — pages do get this wrong, and the first real run
  found `claude.com/blog` mislabelling 4 of its own 13 blocks.

- **Articles record which clipper *build* wrote them**, not only which release.
  `tiro.clipper_version` comes from the manifest, so it names a release — but
  the extension is normally run by loading `dist/` unpacked, built from
  whatever is checked out. Every clip taken across the seven commits of one
  branch reported the same `0.11.0`, and that version batched four separate
  fixes, so it could not answer the question it exists for: which clips predate
  a given fix. `tiro.clipper_commit` records `git describe` output
  (`ext-v0.11.0-8-gbe3dcc8`), injected at build time, and
  `git merge-base --is-ancestor` answers it exactly.

  A `-dirty` suffix marks a build from a modified tree — the common case for an
  unpacked build — because recording the bare commit would claim a cleanliness
  the build does not have. The field is omitted entirely when the build had no
  git to ask, so "unknown" and "empty" stay distinguishable, and a failing
  `git` can never fail the build. Optional and additive, so no `tiro.schema`
  bump, and no version bump: what a page clips to is unchanged.

<!-- Until 0.19.0, headings here were *repo* versions, matching the `v*` tags,
     while the extension shipped on its own `ext-v*` line. Extension work is
     recorded under the repo release that carried it — 0.10.0's figure
     captions are under [0.3.0]. From 0.19.0 there is one version (ADR 0056);
     see the note at the top of this file. -->

### Fixed

- **A page cannot forge the clipper's own markers.** `data-tiro-math` and
  `data-tiro-lang` are private contracts between `dom-prepare` and a Turndown
  rule, and the rule fires on the attribute alone — so a page that wrote one
  itself was obeyed. `<span data-tiro-math="display">` split the paragraph it
  sat in into three blocks and set `has_math`, which turns every price on the
  page into a formula; the language marker had the same shape, where backticks
  in a forged value opened a fence markdown cannot close. Both markers are now
  cleared across the document before either pass writes its own. The math half
  predates the language half by two releases and was found while fixing it.

- **Fence languages survive extraction, so code is highlighted again.** Every
  one of the vault's 50 fenced blocks is bare, across articles clipped with
  0.7.0 through 0.11.0, and the site renders all of them grey. Readability's
  `_cleanClasses` strips `class` from every element it returns, and Turndown
  reads a fence's language *only* from `language-*` on the `<code>` — so the
  language the clipper works out is erased between the two. The whole of the
  clipper's language handling, and the ten tests covering it, has been dead on
  the shipping path since it was written: those tests go straight from
  `prepareForClipping` to `htmlToMarkdown` and never run Readability, which is
  the one step that erases the answer.

  The language now crosses on a `data-tiro-lang` attribute — `data-*` survives
  Readability untouched — and becomes a class again once extraction is out of
  the way. That is the contract `data-tiro-math` already established for
  recovered formulas, generalised: **anything computed before Readability has to
  ride a `data-*` attribute to get past it.** Restoring the class rather than
  teaching Turndown to read the marker is deliberate — Turndown's own rule
  already widens a fence when the code contains backticks, and a rule of ours
  would have to carry a copy of that arithmetic forever.

  The marker is taken from the *finished* class, not from the recovery branch
  that computes it, so a page that already marks its code up correctly — the
  common case, and the one the recovery branch returns early for — is covered by
  the same rule.

  Measured across the cached source pages: the only thing that changes anywhere
  is fence info strings. Already-clipped articles keep their bare fences until
  they are re-clipped; the language is not in the markdown, so nothing can
  repair it after the fact.

- **Code blocks no longer vanish because of the page's CSS class names.** The
  same accident as the gallery below, arriving through a different word.
  Readability's negative-weight regex is a *substring* test over the class
  attribute, and Tailwind's compound utilities collide with it by chance:
  `overflow-hidden` and `outline-hidden` contain `hidden`, `code-block-scroll`
  contains `scroll`. `_cleanConditionally` deletes an element outright once
  `weight + contentScore < 0`, and its `contentScore` is hardcoded to 0, so one
  such class deleted the whole subtree before anything looked at what it held.
  One clipped article lost **all 15** of its code blocks and published as prose
  with the examples simply missing from between the paragraphs — a page reading
  as if its author had described every sample without ever showing one.
  The clipper now clears just those class tokens from the containers around a
  code block, widening out one container at a time until it reaches one that
  carries something besides the code. A token is cleared only when Readability
  docks it, it does not actually hide the element, and removing the two
  colliding words leaves nothing Readability still objects to — so
  `overflow-hidden` goes while `promo-hidden` and `sidebar-scroll` stay. Whether
  a token really hides is read rather than guessed: `data-[state=inactive]:hidden`
  counts only on an element that carries `data-state="inactive"`, quoted or not,
  while `md:`, `dark:` and `hover:` name states there is no viewport, theme or
  pointer here to evaluate, and **unanswerable counts as hidden**.

  Nothing else about the page changes, and that is the design. The first version
  of this fix, released as extension 0.11.1, *unwrapped* those containers —
  which discards the element, and with it every attribute and class Readability
  judges on, so the clipper had to re-derive its rules: an attribute allow-list,
  a copy of its unlikely-role list, a copy of the negative regex minus two
  tokens, a byline check. Seven defects were found in that apparatus over five
  review rounds, and the last of them was invisible to every offline test —
  React adds `aria-labelledby` to a tabbed code panel on hydration, the
  allow-list refused it, and the block was lost in a way only a clip taken in a
  real browser could show. Clearing two proven-false tokens needs none of that
  permission: the element stays, so Readability keeps making every judgement.
  The pass is 114 lines shorter for it.

  Byte-identical across all 35 cached source pages, which is the whole of what
  the corpus can say: no vault page carries this shape, so the guards above are
  argued from the markup and pinned by tests rather than by the sweep.

- **Images no longer vanish because of the page's CSS class names.** Readability
  scores an element by its class before it looks at what the element holds, and
  its "this is furniture" regex contains `media` — so a gallery wrapped in a
  CSS-module class like `MediaGalleryView-module__…__media-gallery` was deleted
  whole, at a weight of -25, before any of the checks written to protect images
  was reached. One clipped article published without the three photographs it is
  partly about; another lost all seven of its images and nobody had noticed.
  The clipper now unwraps a layout `<div>` that holds nothing but media and sits
  in markup the page itself calls a figure — the same remedy `TABLE-DROP` needed
  in 0.9.0, and for the same underlying reason.

  Unwrapping rather than just clearing the class, because the wrapper cost a
  second thing: Readability rewrites a phrasing-only `<div>` into a `<p>`, and a
  figure holding `<p><img></p>` does not fold its caption (0.10.0). Removing the
  wrapper fixes both. Only a wrapper carrying *nothing but layout* is unwrapped
  — `class`, `style`, `data-*` and no more. Unwrapping discards the element's
  attributes, and Readability reads several verdicts from them before it scores
  anything: `hidden`, furniture (`class="sidebar"`, `role="complementary"`), and
  a byline (`rel="author"`, `itemprop`, `class="byline"`). Asking "is there
  anything here that could mean something?" rather than mirroring each rule is
  what makes a rule nobody has read yet impossible to miss. What remains is the
  class, and there exactly one token — `media` — is treated as a false positive.
  Every other reason Readability has to reject a class still stands, including
  the rest of the negative-weight regex: `promo`, `widget`, `contact` and their
  kind name things a reader did not ask for, and `class="hidden"` is how
  Tailwind spells `display: none`, caught only there.

- **An inline chart no longer arrives as a run of glyphs.** Turndown has no
  rendering for `<svg>`, so it emitted every text node inside one in document
  order with no separators, and a chart's axis ticks, series names and values
  landed as a single unreadable paragraph — which the site rendered as body text
  and the translator dutifully translated. An `<svg>` painting a chart's worth
  of labels is now dropped. The chart itself is lost either way, markdown having
  no element for it; what changes is that the reader gets the real caption
  beside it instead of the debris. A single painted label is left alone, and so
  is any `<svg>` inside a link, whose text is the link's only label — measured
  against the seven real charts that prompted this, which carry 17 to 31 labels
  each.

  Measured across all 34 vault articles by clipping every source page with both
  versions: 30 come out byte-identical, and the four that change lose nothing —
  12 images and 8 captions gained, 3 glyph-soup paragraphs removed.

## [0.3.0] - 2026-09-02

### Added

- **A figure's caption stays attached to its figure.** The clipper folds a
  `<figure>`'s caption into the same paragraph as its image — after Readability
  has chosen the article, since it selects on the attributes folding replaces —
  and the site
  renders any paragraph that opens with an image and continues with prose as a
  real `<figure>`/`<figcaption>`. Twelve of the vault's 32 articles carry
  figures; until now every one of them published as a bare image followed by a
  loose paragraph, so a caption was typographically indistinguishable from the
  article's next sentence — on one academic post a credit line read as the
  author's own prose.

  This is the second attempt. The first emitted a real `<figure>` from the
  clipper, which meant emitting raw HTML, and raw HTML is opaque to the
  pipeline: math recovery, dollar escaping, link handling and translator
  masking all had to be rebuilt by hand inside the block, and four independent
  paths got it wrong. The reason this one is different is that it never
  invents a block type. Markdown cannot express a caption's association with
  its image, but it *can* express co-location, so the association is simply
  that the two share a paragraph. The block stays one block, alignment and
  translation are untouched, the caption is translated as ordinary prose, and
  the association cannot desync from the content because it is the content's
  shape (ADR 0011).

  Measured before it was designed: of 116 paragraphs sitting directly after an
  image in the vault, only 13 carry a `Figure N:` style label, and length
  separates nothing — so no site-side heuristic could have recovered what the
  markdown had thrown away.

- **Articles record the clipper that wrote them** — `tiro.clipper_version`,
  alongside the existing `tiro.processor_version`. Optional, so articles clipped
  before it simply lack it and the document format is unchanged. It answers
  per-article what previously took comparing `clipped_at` against the
  extension's git history: which clip predates a given clipper fix, and so needs
  re-clipping.
- **`tiro-process repair`** rewrites clip-time markdown defects already in the
  vault — a code fix only ever helps the next clip. It edits `index.md` and
  `zh.md` together or not at all — staged writes then renames, so a failure
  partway leaves both files as they were — checking 1:1 block alignment before writing
  and reporting the pair untouched when a repair would break it (invariant 4).
  A refusal means the two sides were not damaged identically, which no
  symmetric edit can fix: re-clip the page instead. Two of its repairs have no
  clipper counterpart, so a re-clip reproduces what they fix. Pages that
  separate paragraphs with `<br><br>` make Readability rebuild the blocks
  itself, and it cuts through the middle of a footnote label, so every note
  published as a stray bracket above its own text — that happens inside
  Readability, before the clipper's markdown exists. The heading permalinks are
  the other: nothing in the clipper removes them yet.

### Changed

- **A finished article keeps its translation checkpoint**, so a re-clip pays
  only for the blocks whose source text actually changed. ADR 0008 always
  claimed this — "a re-clip that edits one paragraph keeps every other block's
  translation" — but the file was deleted by the very run that marked the
  article processed, so it was always gone before any re-clip could use it. The
  measured cost of the gap was a 164 KB paper spending ~59 minutes across two
  workflow runs re-translating work it had already paid for. The checkpoint is
  pruned to the blocks the article still contains, and a misaligned translation
  still discards it so a broken result is never resumed. `--force` continues to
  reuse it, as ADR 0008 decided: the content-addressed key means a reuse is only
  ever the same input translated by the same model, so re-billing for identical
  output is waste. ADR 0010 supersedes the one decision in ADR 0008 this
  reverses.

### Fixed

- **Images inside `<picture>` are no longer published as code.** Turndown has no
  `<picture>` rule and does not treat it as a block, so it re-attached the
  whitespace flanking the element's content around the converted image. On a page
  that pretty-prints its markup that whitespace is a newline and an indent, which
  put the image four spaces into its line — an indented code block. The site
  rendered the literal `![](…)` in a syntax-highlighted box, so one article's
  five images, the entire subject of the piece, published as five boxes of
  markup. Fixed in `dom-prepare`, not Turndown: the whitespace is added outside a
  rule's return value, so trimming inside the replacement is a no-op. Unwrapping
  before Readability also changes what its scorer sees, and a DIY article now
  keeps 16 images instead of 10.
- **arXiv data tables survive the clip.** Readability deletes an element whose
  class matches a boilerplate regex before any scoring happens, and that regex
  contains `header` — so LaTeXML's `ltx_guessed_headers`, which marks a table
  whose header row it inferred, took the whole table with it. One paper
  published three captions promising tables that were not there, with nine
  cross-references pointing at nothing. Dropping that one class pre-Readability
  recovers all five of its data tables. `ltx_pagination` also matches the
  regex and is deliberately left alone: those are page-break markers and
  Readability is right to drop them.
- **Images whose URL carries a query string download again.** A `src` in raw
  HTML must spell `&` as `&amp;` to be valid, and the image stage fetched that
  literally — a different URL, which the CDN answers wrongly or not at all, so
  the image was hotlinked for no reason. Decoding is scoped to the HTML
  pattern; a markdown URL is under no such obligation, and decoding one would
  rewrite what the author wrote.
- **Headings no longer end in a stray `#`.** Generators append a self-link to
  every heading as the hover affordance that reveals its anchor; it is invisible
  until hover on the source page and survives conversion as `[#](…)`. Repaired in
  the vault by `tiro-process repair`, which also gained the ability to reach
  indented images: that repair cannot run inside the verbatim masking, because
  the block it fixes *is* a code block, so it runs as a parser-driven pre-pass
  over the whole body.
- **The clipper no longer writes markdown that cannot be parsed.** Four Turndown
  defects, all of them visible on the published site. A link title containing
  newlines — arXiv writes a whole section path into one — left the link
  unterminated, and the lines it swallowed arrived as prose; one of them a lone
  `=`, which markdown reads as a setext heading, so a paragraph published as a
  giant `<h1>`. A link wrapping a block element got that element's blank lines
  inside its brackets, so every captioned Substack image published as a literal
  `[`, an image, and a bare CDN URL. A table with no `<thead>` gained a
  synthesized empty header row, with its real headings still rendered as data.
  And LaTeXML's own list-item labels survived beside the marker the list already
  supplied, so arXiv enumerations published as numbered lists of bare numbers.
- **The two reader columns no longer paint on top of each other.** Each pane is
  a `minmax(0, 1fr)` grid track with `overflow: visible`, so anything wider than
  the column neither scrolled nor clipped — it crossed the gap and overprinted
  the other column's text. Nothing in the site broke a long token: there was no
  `overflow-wrap`, `word-break` or `hyphens` rule anywhere, and clipped articles
  are full of CDN image URLs and arXiv anchors with nothing to break at. Wide
  tables had the same defect from the other direction — typography guards `pre`
  with `overflow-x: auto` but leaves tables unguarded — and now scroll inside
  their own box, wrapped after the sanitize step so the allowlist stays narrow
  (ADR 0009). `min-w-0` on the panes fixes the mirror-image symptom in
  single-pane mode, where the track is `minmax(auto, 1fr)` and one long URL gave
  the whole page a horizontal scrollbar instead.
- **Headings read as headings again.** Rendering each block into its own `.prose`
  root makes every block both `:first-child` and `:last-child`, so typography
  zeroes its margins and `space-y-6` spaces every row identically; only h2 and h3
  got their spacing restored. Row spacing is now graded across all six levels,
  and h5/h6 — which typography does not style at all — are given size and weight.
  arXiv papers put "Abstract", "Theorem" and "Proof." at h6, so most of a paper's
  structure was rendering as plain paragraphs.

## [0.2.0] - 2026-09-01

### Added

- **Syntax highlighting and LaTeX rendering.** Code blocks are highlighted with
  Shiki and formulas typeset with KaTeX, both at build time — no client-side
  JavaScript. Both run *after* rehype-sanitize, as trusted generators over
  already-scrubbed text, so the sanitize allowlist stays as narrow as it was
  rather than widening to admit the classes and inline styles they emit — which
  would have admitted them from clipped markup too, on a fully public site
  (ADR 0009).
- **The clipper now captures math instead of destroying it.** It recovers each
  formula's LaTeX source before Readability runs — KaTeX and MathJax
  annotations, arXiv's `<math alttext>`, MathJax v2 script tags — and deletes
  the rendered duplicate. This is the upstream half of the arXiv failure below:
  no amount of downstream repair can typeset math the clipper already flattened
  into glyphs.
- **Fences arrive with their language.** Turndown reads a fence's language only
  from a `language-*` class, so GitHub, Rouge, Pandoc, SyntaxHighlighter and
  `data-lang` markup all clipped as bare fences. Those are normalized at clip
  time, line-number gutters are dropped, and Chroma's line-number table is
  unwrapped to its code block.
- **Inline `$…$` is read as math only where the dollars are curated.** The
  clipper escapes every literal `$` in the prose of an article it recovered
  maths from, and records `has_math` to say so — so an article that is both a
  maths article and a pricing article renders both correctly. `$$…$$` is
  unambiguous and renders everywhere, including for articles clipped before
  this existed.
- **Malformed maths degrades instead of destroying the page.** An unclosed
  `$$` runs to the end of the document the way an unterminated code fence
  does, so a prose line beginning `$$` — "$$ is the shell's PID", a "$$ —
  moderate" price tier — would otherwise swallow everything after it into one
  block that is never translated and renders as a single red error. Such a
  fence is re-read as prose, at any nesting depth, and never inside code or
  raw HTML. Display maths written across a blank line stays one block, the way
  a fenced code block already did.
- **The translator never sees LaTeX.** Inline formulas are replaced by opaque
  tokens before a block is sent and restored afterwards; a token that does not
  round-trip reverts the block. A prompt is not a guarantee, and a mangled
  formula passes every structural gate — it still parses as a paragraph, so
  alignment is satisfied and wrong mathematics would publish silently.

### Fixed

- **One bad block no longer costs an article its whole translation.** Each
  translation is now verified on its own before the body is joined, and a block
  whose translation no longer parses as one block of the same type is replaced
  by its original. An arXiv paper lost all 364 blocks over 8 of them: Turndown
  converting MathML left paragraphs ending in a lone `=`, which markdown reads
  as a setext heading, so the model translated the prose and sensibly dropped
  the stray line. The same paper now publishes with ~4% of its blocks left in
  English. `checkAlignment` stays as the backstop for join-time interactions
  that per-block checks cannot see.
- **An indented code block no longer costs an article its whole translation.**
  The block join trimmed every block, including ones never sent to the model.
  That strips the four-space indent off an indented code block, which re-parses
  as a paragraph, fails the 1:1 alignment gate, and drops the translation for
  the entire article — over a block nothing had touched. Both LLM paths already
  trimmed their own output, so the join-level trim was redundant as well as
  harmful.
- **A batch that fails in transport now falls back to per-block translation**,
  the same as one whose markers came back wrong. A single slow batch used to end
  the article; once checkpoints made the next run resume at exactly that batch,
  it would have ended every later run too.
- **A block too large to send is kept untranslated instead of blocking the
  article** (`translation.max_block_chars`, default 20000). A top-level block is
  never split, so an oversized one used to be sent alone and expect an equally
  large response — past the provider's output cap that simply never succeeded,
  and the article went with it. Such a block is now left out of the batch and
  passes through in its original language. A 177-entry arXiv bibliography, 47K
  chars as one list, is the case this exists for.
- **One oversized article no longer starves the processing queue.** A 170 KB
  clip needed 14 sequential translation batches and could not finish inside the
  job's 30-minute cap; because translation kept no state, every retry restarted
  at batch 1, and because pending articles were processed alphabetically it ran
  first on every push and consumed the whole budget. A 27 KB article clipped
  alongside it never received a single LLM call. Four changes, together
  (ADR 0008):
  - translation is checkpointed per batch to `articles/<slug>/.tiro-zh-cache.json`
    and resumes there, so successive runs converge instead of repeating;
  - the processor enforces its own wall-clock budget
    (`processing.run_budget_ms`, 50 min) and stops in time to commit, with
    `timeout-minutes` raised to 60 as a backstop;
  - `Commit results back` runs `if: always()`, so a killed job no longer
    discards articles that did finish, and the deploy step now gates on a
    commit landing rather than on job success;
  - pending articles are processed cheapest-first, confining a pathological
    article's cost to itself.
- A timed-out LLM request is retried once instead of three times. A timeout has
  already spent its full budget before it is observed, so one stuck call cost
  over eight minutes of a thirty-minute job.
- The translation checkpoint is no longer discarded until `index.md` has been
  written. It used to go as soon as translation returned, so a failure while
  writing `zh.md`/`index.md` lost every translated block and left the article
  pending anyway.
- Checkpoint writes are atomic (write to a sibling file, then rename). A kill
  partway through overwriting the live file left truncated JSON, which the next
  run read as "no checkpoint" and restarted from batch 1 — the one situation the
  checkpoint was added for.
- A `--force` article deferred by the run budget now returns to pending, so an
  ordinary run finishes it. Previously it kept its `processed_at`, so the next
  run skipped it despite the log saying it would resume — and a repeated
  no-slug `--force` re-did the cheapest articles instead of advancing.
- The run budget now binds every stage, retry, and HTTP request rather than
  being checked only between articles and batches. Between two checks a single
  article could spend 5 minutes on images, 24 on summary retries and 16 on one
  translation batch — ~40 minutes past a budget with ten minutes of headroom,
  which could still trigger the hard kill the budget exists to prevent.

### Changed

- `config/tiro.yml` gains `processing.run_budget_ms`, `llm.timeout_ms`, and
  `llm.max_retries`. All default to current behaviour, so existing vault
  configs keep working unchanged.

- **Site redesign**: warm paper palette with a terracotta accent (replacing
  the stock neutrals and the green mark), self-hosted Source Serif 4 for
  titles and article prose (CJK falls back to system serifs), refined cards,
  a segmented reader toggle, and Pagefind search themed to match both color
  schemes (dark-mode search was previously unstyled). The full mark moved
  with it: extension icons, popup/options primary buttons, PNG favicons,
  the touch icon, and a rebuilt `og.png` social card are all terracotta.

- The site is published at <https://tiro.ainaive.com/> (Cloudflare Pages
  custom domain). The generated `*.pages.dev` URL keeps working.
- **Flat vault layout** (breaking, ADR 0007): articles moved from
  `articles/<year>/<slug>/` to `articles/<slug>/` — the path is now the
  identity, so a re-clip structurally cannot duplicate. Site URLs changed to
  `/articles/<slug>/` (no redirects). Existing vaults migrate with one
  `git mv` commit; `tiro.schema` stays 1 (document format unchanged).
- URL normalization strips a wider referral-param blocklist (`ref`, `source`,
  `from`, `si`, `spm`, `scm`, `igshid`, `mc_cid`, `mc_eid`, `wfr`,
  `isappinstalled`) so share-link noise dedups to one article.
- The extension stores the *normalized* URL in frontmatter (previously the
  raw `location.href`), so tracking params never reach the vault or the
  public site's source links.
- Translation batches grew from 2,500 to 10,000 source chars per LLM call
  (~4× fewer calls on long articles) and became tunable via
  `translation.batch_chars` in the vault's `tiro.yml`.
- The processor logs per-batch translation progress and per-attempt summary
  failures; the vault-template process job is bounded by
  `timeout-minutes: 30`.

### Added

- The popup tells you on open when the current page was already clipped —
  the status reads "Already clipped \<date\> — clipping again updates it."
  and the button becomes **Re-clip to vault** — from a local record of successful
  clips, checked without any network request, so the "nothing is sent until
  you clip" disclosure holds. Clip failures now explain themselves: an expired token
  points at Settings, a 404 at the repository fields and the token's access
  to the (private) vault, instead of raw API error text. `Alt+Shift+C`
  opens the popup.
- **The extension speaks English and Chinese** (ext 0.4.0): every popup and
  Settings string, clip error included, follows the browser's UI language by
  default, with an explicit override selector in Settings. The tables live in
  the extension itself because Chrome's `_locales` system cannot honor a
  per-extension override.
- The site has a favicon and touch icon (the extension's bookmark mark,
  reused) and shows the logo next to the wordmark in the header.
- Pages carry SEO and social meta: description (article pages use their LLM
  summary), canonical URL, Open Graph and Twitter cards with a rendered
  1200×630 site card.
- An RSS feed at `/rss.xml` — every clip with its summary and link, so the
  vault is subscribable from any reader.
- A sitemap (`/sitemap-index.xml`) and a `robots.txt` that welcomes search
  engines but disallows AI-training crawlers — the site republishes clipped
  third-party content, and feeding training sets is not ours to give.
- A branded 404 page — links from before the flat-layout migration (ADR
  0007, no redirects) landed on Cloudflare's default error page.
- A real footer: author ([hutusi.com](https://hutusi.com)) and
  [AI Naive](https://ainaive.com) attribution, plus GitHub, privacy-policy
  and RSS links. It was a single bare GitHub link before.
- The 440×280 small promotional tile the Web Store requires for publishing, and
  16px of transparent padding on the 128px store icon per Chrome's listing
  guidance (toolbar sizes stay full-bleed).
- Web Store data-use declarations now cover the GitHub username (PII) and the
  clipped URL (web history). Google's definitions are broader than "what we send
  to our own servers" — they cover locally processed data, and since August 2026
  apply regardless of how necessary the data is to the item's single purpose.
- **First-run data disclosure in the extension popup**, gating the first page
  read behind an explicit acceptance. The page is read when the popup opens (to
  build the preview), not when you click Clip, and the Web Store requires that
  disclosure and consent to be in the product UI rather than only in a privacy
  policy. Re-prompts when `DISCLOSURE_VERSION` is bumped.
- **Extension releases**: pushing an `ext-v<version>` tag builds the extension
  and attaches an installable zip to a GitHub Release, so other machines
  install it without a clone or a toolchain. The workflow refuses to publish
  when the tag and `manifest.json` disagree.
- The extension has icons (16/32/48/128, rendered from
  `apps/extension/icons/icon.svg`), a `homepage_url`, and the modern
  `options_ui` form — the set of things a Chrome Web Store submission requires
  before it will accept the package. Listing copy and images are drafted in
  `apps/extension/store/`.
- A privacy policy at `/privacy/`, bilingual, covering when the extension reads
  a page, what it stores (a GitHub token, locally), what a clip sends to GitHub,
  and that the site runs no tracking or analytics, Cloudflare's ordinary request
  logs aside. The Web Store requires a reachable policy URL for any extension
  handling authentication information.
- `validate` now checks the invariants it claimed to gate: every directory
  name is re-derived from its article's `url`, articles nested below
  `articles/<slug>/` are reported instead of being silently skipped by every
  glob, and translations that should not exist (no sibling `index.md`, or
  beside an already-Chinese or `translation_failed` article) are flagged.
- Stage-wide image caps (`images.max_count`, `images.total_max_bytes`,
  `images.stage_timeout_ms`) so one image-heavy article cannot run the
  process job past its `timeout-minutes`.
- The image stage reconciles `assets/` against the article body, removing
  files no longer referenced. Orphans from earlier clips previously
  accumulated forever and were copied into the deployed site.
- `validate` also reports a processed non-Chinese article that has neither a
  `zh.md` nor `translation_failed` — a finished run always leaves one or the
  other.

### Fixed

- The site rendered any `zh.md` it found next to an article. Since the
  extension rewrites `index.md` on a re-clip and never touches `zh.md`, a
  changed article was published against the previous body's translation until
  the next successful run — shown as confident side-by-side rows whenever the
  block counts happened to match. A translation is now rendered only when the
  frontmatter vouches for it (processed, not already Chinese, not
  `translation_failed`).
- A long tag became a directory name past `NAME_MAX` and failed the whole site
  build with `ENAMETOOLONG`. Tag slugs are now capped in bytes (Chinese tags
  reach 3 bytes per character) with a hash suffix when truncated.
- The image host guard checked hostname text only, so a public-looking name
  resolving into private space (`127.0.0.1.nip.io`) passed. Every redirect hop
  is now resolved and its addresses checked, against the private ranges plus
  RFC 6890's special-purpose ones — `100.64.0.0/10` (carrier-grade NAT) was
  previously accepted. DNS rebinding remains out of reach: `fetch` cannot be
  pinned to the checked address, and nothing downstream helps, since the
  request is already sent by the time the content-type gate runs. IPv6 is now
  accepted only inside global unicast (`2000::/3`) minus four documented
  carve-outs, rather than checked against a list of non-public ranges that
  could never be finished — multicast, site-local, 6to4, NAT64, Teredo and the
  IPv4-in-IPv6 blocks were all accepted before, several of which can carry a
  private IPv4 address.
- Asset reconciliation ran before the summary and translation calls, so a
  provider failure committed asset changes with no matching body. It now runs
  after the article is written, and a malformed relative reference such as
  `./assets/100%.png` no longer throws out of the image stage — that escaped
  the per-image fallback and left the article pending on every retry.
- Asset reconciliation deleted files that were plainly referenced: it scanned
  the body for references, which meant guessing where each one ended, so a
  comma inside an `srcset` or a full stop closing a sentence took the file with
  it. The question is asked filename-first now — does the body contain this
  exact name — which has no boundary to get wrong, and compared after
  percent-decoding. Only files shaped like the processor's own output (a 12-hex
  digest plus a known extension) are eligible for deletion at all, so a file it
  did not write can never be lost to a reference it failed to recognise.
- Reconciliation ran before the article was recorded as processed, so a failure
  while cleaning up (an unwritable `assets/` is enough) reported the article as
  "left pending" while it was already marked processed on disk, and every later
  run skipped it. Cleanup can no longer change an article's outcome.
- A run that failed after downloading images left those files behind for the
  workflow to commit. They are now rolled back against the article's committed
  body.
- `images.stage_timeout_ms` did not cover DNS resolution, which happens before
  the request the abort signal bounds. With up to six lookups per image and the
  deadline only checked between images, one image could overrun the stage
  budget by minutes.

- A provider failure during summarization (403, timeout, network) was
  reported to the model as malformed JSON, retried, and finally written as an
  excerpt with `processed_at` set — a wrong API key quietly degraded every
  article instead of failing. Such errors now leave the article pending, the
  way the translation stage already did.
- A stale `zh.md` was never removed, so a re-clip that turned Chinese, or a
  reprocess whose translation failed, left the previous translation rendering
  against a body it was never translated from.
- `translation.target` accepted any language while the artifact is always
  `zh.md`; a value like `ja` or `zh-CN` made every article translate,
  Chinese originals included. The schema now accepts only `zh`.
- Tags went into URLs raw, so an ordinary LLM tag like `ci/cd` produced a
  page at a path the route pattern cannot match (404 in `astro dev`) and
  broken links everywhere it appeared. Tags and categories are now routed by
  a slug, with the raw spelling kept as the label.
- The article's original pane declared no language and inherited `zh-CN` from
  the layout, so English text was announced as Chinese by screen readers.
- `workflow_dispatch` inputs were interpolated into the processing job's
  shell instead of passed as environment data.
- The image stage accepted a response with no `Content-Type` at all, and
  applied its non-public-host guard only to the URL the article named rather
  than to each redirect hop.

- Queued process runs checked out the vault at their trigger SHA, so they
  re-processed articles the previous run had just committed and then failed
  the push with a rebase conflict — discarding all their LLM work. The vault
  checkout is now pinned to `ref: main` and the commit-back rebase resolves
  same-article conflicts with `-X theirs`.

## [0.1.0] - 2026-08-24

First complete, live system: clip → summarize/tag/translate → publish,
verified end to end with real articles in both languages.

### Added

- **Content contract** (`@tiro/shared`): Zod frontmatter schemas, deterministic
  URL→slug rules (re-clip overwrites), `tiro.processed_at` needs-processing
  marker, strict 1:1 block-alignment model for translations, `tiro.yml`
  config schema with per-task model overrides.
- **Processor** (`@tiro/processor`): marker-scan discovery, CJK-ratio language
  detection, image localization into `assets/`, JSON-mode summary/category/tags
  with validated retries, sentinel-batched block translation with a hard
  alignment gate, `run`/`validate` CLI.
- **Chrome MV3 extension**: on-demand Readability + Turndown clipping,
  options page with connection test, single-file commits via the GitHub
  Contents API with cross-year re-clip overwrite and stale-sha retry.
- **Astro site**: month-grouped index, categories/tags, side-by-side
  original/translation reader with 原文/译文/对照 toggle, Chinese UI, dark
  mode, Pagefind full-text search (CJK-aware), deployed to Cloudflare Pages.
- **Automation**: vault processing workflow (concurrency-grouped, rebase-retry
  push-back, `repository_dispatch` to the site) and the dual-checkout deploy
  workflow; CI with lint, per-package typecheck, `astro check`, tests, and
  both app builds.
- Docs: architecture overview, ADRs 0001–0006, operations runbook, this file.

### Fixed

- Slug generation survives malformed percent escapes in URLs.
- Pipeline survives hard per-article failures (provider 403s leave the
  article pending instead of killing the run before its commit step) and
  clears stale `summary_failed`/`translation_failed` markers on reprocess.
- Image downloads: streaming size cap, targeted URL rewriting (no prefix
  corruption), per-image hotlink fallback.
- Extension options placeholders no longer masquerade as filled-in values;
  empty fields get a clear message instead of a misleading 404.
- Deploy no longer installs wrangler mid-workflow (pinned as a dev
  dependency after a transient install failure).

### Security

- Rendered article HTML is sanitized (rehype-raw + rehype-sanitize) — the
  public site never publishes scripts/event handlers smuggled through
  clipped pages.
- Processor rejects image downloads from non-public hosts (loopback,
  link-local/cloud-metadata, RFC1918) and caps response sizes.
- CI and deploy workflows run with read-only tokens and without persisted
  git credentials.

[Unreleased]: https://github.com/hutusi/tiro/compare/v0.21.0...HEAD
[0.21.0]: https://github.com/hutusi/tiro/compare/v0.20.1...v0.21.0
[0.20.1]: https://github.com/hutusi/tiro/compare/v0.20.0...v0.20.1
[0.20.0]: https://github.com/hutusi/tiro/compare/v0.19.3...v0.20.0
[0.19.3]: https://github.com/hutusi/tiro/compare/v0.19.2...v0.19.3
[0.19.2]: https://github.com/hutusi/tiro/compare/v0.19.1...v0.19.2
[0.19.1]: https://github.com/hutusi/tiro/compare/v0.19.0...v0.19.1
[0.19.0]: https://github.com/hutusi/tiro/compare/v0.12.0...v0.19.0
[0.12.0]: https://github.com/hutusi/tiro/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/hutusi/tiro/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/hutusi/tiro/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/hutusi/tiro/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/hutusi/tiro/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/hutusi/tiro/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/hutusi/tiro/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/hutusi/tiro/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/hutusi/tiro/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/hutusi/tiro/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/hutusi/tiro/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/hutusi/tiro/releases/tag/v0.1.0
