# ADR 0059: What a page keeps in its closed tabs is part of the article

Status: accepted (2026-12). An exception to the rule the clipper otherwise
holds everywhere, that what a page hides is not published (ADR 0011, ADR
0042, ADR 0044, ADR 0050). Changes nothing in the document format.

## Context

A page with tabs shows one and hides the rest, and Readability drops what a
page hides before it reads anything else. So a clip kept the tab that happened
to be open, with nothing to say there had been others.

On Anthropic's launch pages that is a good part of the article. The vault's
clip of the Opus 5.6 and Sonnet 5.6 page had one benchmark table of three, and
one of the seven videos in its gallery. Its clip of the Opus 5.5 page had one
worked example of three and two charts of six.

Hidden content was left out on purpose, and the reason still holds for most of
it: a page hides menus, consent forms, teasers and copies of itself. A tab is
different. The page names it and offers it, and a reader is one click from it.

## Decision

A closed tab is clipped, under its own name, where the open tab beside it is.

- **Which tabs.** `role="tabpanel"` elements sharing a parent, with one
  showing, at least one hidden in a way Readability reads (`hidden`,
  `aria-hidden`, an inline `display: none` or `visibility: hidden`), and at
  least one with a `role="tab"` that names it. They are grouped by parent and
  not by tab because a page with more tabs than fit renders only the ones on
  screen: 14 of the 22 closed panels on the Fable 5.2 page had no tab. A panel
  whose own tab the page hides stays closed, unless some width shows that tab.
- **What is kept off the screen inside a tab stays out,** of its panel and of
  its name. It is taken out as the tab is opened. Later is too late: the
  clipper's own preparation makes a new element of a picture, a code table or
  a formula, and Readability puts a lone paragraph in its `<div>`'s place, and
  neither asks whether the old one was hidden. What is only `aria-hidden` is on
  the screen, and is treated in a tab as it is anywhere else. So is a formula
  whose source the page hides, which is read from that source.
- **Each under its name,** a line of bold above it, the open one included.
  Without the names the tabs run together, and a reader cannot tell that three
  charts were three answers to one question. A tab the page has not rendered
  has only the name its panel carries, and most carry none. The names are
  written into the finished article and not into the page, where a paragraph
  beside a drawing can make a chart of it and renumber the ones after.
- **Not one customer's quotation.** A tab holding a quotation, and at most 200
  characters besides, is left closed. The owner chose this. A launch page
  carries about twenty, they were most of what its closed tabs held, and each
  would be summarized and translated.
- **Not the same code in another language.** Where the open tab is only a code
  block, so are the others that are left closed.
- **Not the page's furniture:** tabs in a `nav`, `header`, `footer`, `aside`,
  `form` or dialog.
- **A chart in one is described, not pictured.** Its link and caption are
  written as for any chart (ADR 0044), but it is not offered for capture (ADR
  0045): it is not on screen, so Clip would wait for a drawing that never
  comes.

**The page is clipped twice, and today's clip wins any disagreement.** Opening
the tabs before Readability runs would let their text count towards which part
of the page is the article. So `clipPage` clips the page as it stands, clips a
copy with the tabs opened, and compares. The second is taken only if, with
every opened tab taken out again, it holds the same words and the same pictures
in the same order as the first, its lead included, and only if each opened tab
is beside an open one the article kept something of. Both are judged on the
article as it will be saved, where a player with no address to link to has
already come to nothing. The figures are numbered before a tab is opened, as
the extension numbered them, so a picture stays with its chart. Even then only
the body is taken. The title, excerpt, author and lead stay the first clip's.

A page with no closed tab to open is clipped once, exactly as before.

## Measured

On 2026-12-24, in Chromium, main's clipper against this one:

- 352 saved pages from the vault: the whole result was identical on 348. The
  other four were Anthropic launch pages. None lost a block, and no field but
  the body changed.
- Live, the same four, the Opus 5.6 page and Apple's iPhone Duo page gained
  between 1,300 and 9,700 characters, and lost nothing.
- The quotation rule: the 103 quote tabs on five of those pages held at most
  97 characters besides the quotation. The shortest tab on another page that
  quotes someone and goes on to say more held 827.
- The second clip took about 10 to 120 ms.

OpenAI's pages were not measured, because the site refuses automated loads.
Their saved copies say nothing about it: there, `<div hidden id="S:0">` is
React's placeholder for content still streaming in, not a closed tab.

## Rejected

- **Opening every tab before Readability.** Shorter, and right on every page
  measured. But a hidden panel would then be scored, and a page's comments or
  its list of related stories, in a closed tab beside the article, could be
  chosen over it. Changing what Readability reads before it chooses cost the
  media-box repair several rounds of review.
- **Adding the closed tabs after Readability.** They would miss its clean-up,
  and what is hidden inside a tab, or named as an advertisement, would be
  published.
- **Every other kind of hidden content.** `<details>` was never hidden from
  Readability. Accordions and carousels built without `role="tabpanel"` say
  nothing that tells them from a menu.

## Consequences

- An article clipped before this keeps what it has. Re-clipping it adds the
  tabs, and they are translated with the rest.
- One tab group that fails the comparison costs the page all its tabs. That is
  today's clip, not a loss.
- An unnamed tab reads as more of the named one above it.
- To have a picture of a chart in a closed tab, open that tab before clipping.
