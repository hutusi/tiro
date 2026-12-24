# Operations Runbook

Day-2 operations for the running Tiro system.

## The moving parts

| Thing | Where |
| --- | --- |
| Live site | <https://tiro.ainaive.com/> (Cloudflare Pages project `tiro`, direct upload) |
| Content vault | <https://github.com/hutusi/tiro-vault> (private) |
| Processing workflow | tiro-vault → Actions → "Process articles" |
| Processing host switch | tiro-vault → Settings → Secrets and variables → Actions → Variables → `TIRO_PROCESSOR` (`external`: another host processes; unset: Actions) |
| Processing off Actions | a Janus server running the vault's `.janus/` pipelines and `run.sh` (ADR 0046) — see "Processing host" |
| Publish workflow | tiro-vault → Actions → "Publish collections" |
| Deploy workflow | tiro → Actions → "Deploy site" |
| LLM config | `config/tiro.yml` in the vault |

## Secrets and tokens

All fine-grained PATs expire (max ~1 year) — when clips or deploys start
failing with 401/404, check these first and rotate.

**The two held by workflows warn before they expire** (ADR 0032). A weekly
"Token expiry" workflow in each repo — `tokens.yml`, checking
`VAULT_READ_TOKEN` in tiro and `TIRO_DISPATCH_TOKEN` in the vault — reads the
expiry date GitHub reports for the token and turns red, so GitHub emails you,
once fewer than 30 days are left, or at once if the token is already refused
or the secret is not set at all. `VAULT_READ_TOKEN` is the exception to that
last one: a public vault does not need it, so unset passes with a notice.
Its run summary shows the date and the days left. Both call the one check in
`hutusi/tiro/.github/actions/token-expiry`, so the vault's copy of the workflow
never needs updating for a fix to it.

- **On first setup, run it by hand** (Actions → Token expiry → Run workflow)
  and compare the date it prints with the one on
  <https://github.com/settings/tokens>. It is the only check that the header
  means what the workflow assumes.
- The extension PAT lives only in a browser, so the extension checks it: its
  Settings page's **Test connection** says when the token expires, and shows
  it as a warning under 30 days. Worth a press now and then — nothing prompts it. The
  LLM key and the Cloudflare token are not checked: neither is a GitHub
  token.
- The vault's copy needs `vault-template/.github/workflows/tokens.yml` copied
  in by hand, like the other workflows.

| Secret | Lives in | Scope | Purpose |
| --- | --- | --- | --- |
| `TIRO_LLM_API_KEY` | tiro-vault | Bailian API key | LLM calls. Off Actions, `TIRO_LLM_API_KEY_FILE` may name a file holding it instead — any `llm.api_key_env` name works the same way |
| `TIRO_DISPATCH_TOKEN` | tiro-vault | PAT: `tiro`, Contents RW | fire `repository_dispatch` after processing, and on a collections push |
| `VAULT_READ_TOKEN` | tiro | PAT: `tiro-vault`, Contents R | deploy checks out the private vault |
| `CLOUDFLARE_API_TOKEN` | tiro | Account → Cloudflare Pages: Edit | `wrangler pages deploy` |
| `CLOUDFLARE_ACCOUNT_ID` | tiro | (not sensitive) | wrangler target account |
| extension PAT | Chrome options page only (one per machine) | PAT: `tiro-vault`, Contents RW | clip commits |
| phone PAT | the iPhone Shortcut only | PAT: `tiro-vault`, Contents RW | saving a link into `inbox/` (below). Its own token, with the extension PAT's expiry date |

Rotate a GitHub secret with `gh secret set NAME -R hutusi/<repo>` (prompts for
the value); the extension PAT is re-pasted in its options page.

## LLM configuration

`config/tiro.yml` in the vault sets `base_url`, `model`, optional
`summary_model`/`translation_model`, and `api_key_env`. Any OpenAI-compatible
endpoint works.

- **Current working setup**: `https://dashscope.aliyuncs.com/compatible-mode/v1`
  with `model: glm-5.3`. This key has **GLM access only** — `qwen-*` and the
  docs' prefixed `ZHIPU/GLM-*` ids return `model_access_denied`.
- The summary call needs a model supporting JSON mode
  (`response_format: json_object`); translation does not.
- **`translation.target` is `zh` and nothing else.** The schema rejects other
  values on purpose: the artifact is always named `zh.md` and the language
  detector only distinguishes Chinese from non-Chinese, so any other target
  would translate every article — Chinese originals included.
- **Tags** are the model's, Chinese first (ADR 0035): `强化学习`, `软件工程`,
  `熵`, with English only where Chinese technical writing keeps it — acronyms
  and names of people, companies, products and projects (`AI`, `LLM`, `Git`,
  `OpenAI`, `Bill Gates`) or where the Chinese word is less precise (`Safety`
  and `Security` are both `安全`; `Alignment`, `Agent`), and mixed where that
  is natural (`AI编程`). Case is kept and
  compared away: `AI` and `ai` are one tag. No space where Chinese meets
  English (`AI 安全` is written `AI安全`); English words keep single spaces,
  and a hyphen only beside a digit (`GPT-4`). A tag in kana or hangul is
  dropped, and the run log says which.
  - **`tags.aliases` is how the vault spells a tag.** It rewrites one tag to
    another as it is written — a translation, a respelling, a merge — or drops
    it with `null`:

    ```yaml
    tags:
      aliases:
        reinforcement learning: 强化学习
        ai safety: AI Safety
        智能体: Agent
        ai: AI
        misc: null
    ```

    Either side may be spelled any way, case included. A target is also how
    every tag with its key is spelled, so `large language models: LLM` turns
    existing `llm` tags into `LLM` too. One hop: a table under which that
    would not settle — a chain, a cycle, one tag spelled two ways — fails
    config loading with the entries named. It applies from the next run on;
    articles already processed keep their tags until they are reprocessed or
    retagged.
  - **The vocabulary is the vault's own**: every tag at least two articles
    carry, up to 150, most used first, rebuilt at the start of each run and
    offered in the vault's spelling. A tag still in the old English form —
    lowercase Latin, alone or beside Chinese (`ai治理`), with no alias spelling
    it, which the tags report lists as *undecided* — is left out, so the vault's old English does not pull the
    model back to it. The model is asked to reuse a listed tag when it fits,
    and an article may add at most three tags from outside it — fewer only if
    that would leave it with under three; a tag the article already carries is
    never counted, so reprocessing does not prune it. A run log line
    `left out new tag(s) past the 3 allowed` shows the cap working. There is
    nothing to maintain beyond the aliases: a tag enters the list by being used
    twice.
- **Image downloads** are bounded per image (`images.max_bytes`,
  `images.timeout_ms`) and per article (`images.max_count`,
  `images.total_max_bytes`, `images.stage_timeout_ms`). Hitting an aggregate
  cap leaves the remaining images hotlinked and logs one line — it never fails
  the article. Raise them only if the process job has headroom under its
  `timeout-minutes`.
- **PNGs are stored as lossless WebP** when that keeps every pixel and the
  colour profile and saves a fifth (ADR 0058), so new PNG assets are
  `assets/<12 hex>.webp`. Nothing here ever costs the download.
  - `sharp did not load, so no PNG is stored as WebP (…)`, once per article,
    means the host's install has no working sharp. Run
    `bun install --frozen-lockfile` in the tiro checkout.
  - `PNG stored as downloaded (…): <url>` is one image whose encode failed,
    or that ran out of the stage's time (`the stage's deadline came first`).
    It needs nothing.
  - `kept the WebP already stored (…): <url>` is the same, for a re-clipped
    image the article already held as WebP. The file it had is kept.
  - Images keep the format the vault already has them in, even when their
    article is re-clipped: a PNG stays a PNG, and a WebP stays a WebP
    however little it saves. The one exception is a re-clip whose new
    download WebP cannot hold exactly (16-bit, say, or animated) or would
    hold in more bytes than the PNG. That image is stored as
    `<hash>.png`, and a collection `cover:` naming the WebP falls back, as
    it does whenever a re-clip changes an image's source. Converting
    images by hand would only grow the repo, because git keeps the
    originals in history.
- **Translation speed** is governed by `translation.batch_chars` (default
  10000): chars of source text per LLM call. Bigger batches = fewer, faster
  runs, but the translated output must fit the provider's per-request output
  cap — raise cautiously; lower it if the log shows repeated
  "batch marker mismatch" lines. A slow run's log shows per-batch progress and
  per-attempt summary failures.
- **Oversized blocks.** `translation.max_block_chars` (default 20000) is not a
  batching knob: a top-level block is the unit alignment is built on and is
  never split, so a block bigger than this would be sent alone and expect an
  equally large response. Above it the block is copied through untranslated and
  the log says how many — look for `block(s) over N chars kept untranslated`.
  The case it exists for is a long reference list (an arXiv bibliography ran to
  47K chars as a single list), which is not worth translating anyway.
- **A batch that fails in transport falls back to per-block**, the same as one
  whose markers came back wrong — `batch N/M failed (…)` then
  `falling back to per-block translation`. Slower, but a single slow batch no
  longer ends the article, which mattered once checkpoints made the next run
  resume at exactly that batch.
- **A block the provider's moderation refuses stays in the original.**
  DashScope answers some text with 400 `data_inspection_failed` ("Input data
  may contain inappropriate content", or "Output data…" for what the model
  wrote), and answers the same way on every run and from every host. The batch
  holding it falls back to per-block, the refused block keeps its source text,
  and the rest of the article is translated — look for
  `block(s) kept untranslated: the provider's content moderation refused them`.
  Nothing is checkpointed for it, so `--force` with the slug asks again, under
  another model if `tiro.yml` names one. Any other 400 still fails the article.
- **Run budget and long articles** (ADR 0008). `processing.run_budget_ms`
  (default 50 min) is a wall-clock budget the processor enforces itself, sitting
  under the job's `timeout-minutes: 60`. Pending articles are processed
  cheapest-first, and translation is checkpointed per batch into
  `articles/<slug>/.tiro-zh-cache.json`, so an article too long for one run
  resumes on the next instead of restarting — successive runs converge. Nothing
  needs doing when a run reports `budget reached; resuming next run: <slug>`:
  the next push, the daily run (03:17 UTC), or a manual dispatch picks it up
  (ADR 0032).
  - The budget binds every stage, retry, and HTTP request: the chat client
    refuses to start a call with no budget left and clamps each request to
    `min(llm.timeout_ms, remaining)`, and the image stage is clamped the same
    way. Overrun past the budget is therefore at most one already-clamped
    request, so the gap to `timeout-minutes` only needs to cover that. Raise
    both together.
  - A `--force` article the budget defers has its `processed_at` cleared and
    returns to pending, so an ordinary run finishes it — expect a
    marker-stripping commit for it. Its summary, tags and `zh.md` are untouched,
    so the site keeps rendering it meanwhile.
  - A checkpoint is dropped automatically when the article finishes, when its
    translation misaligns, and when `translation.target` or the translating model
    changes — that being `llm.translation_model`, or `llm.model` when unset.
    Delete the file by hand for a genuinely clean retranslation — `--force`
    deliberately reuses it, or an over-long article could never be retried.
- **LLM request bounds**: `llm.timeout_ms` (default 120000) is per HTTP request,
  `llm.max_retries` (3) per logical call. A *timed-out* request is retried only
  once regardless, since a timeout has already spent its full budget — one stuck
  call costs at most 2x `timeout_ms`, not 4x.
- Self-test a key/model without burning workflow runs:

  ```sh
  curl -s https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions \
    -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
    -d '{"model":"glm-5.3","messages":[{"role":"user","content":"hi"}]}'
  ```

### PDFs

A PDF is clipped as a stub and converted during processing (ADR 0026): the
processor fetches the document, reads its text layer, and asks the model to
restore Markdown structure. No extra provider capability is needed — it is text
in, text out, on the same OpenAI-compatible endpoint everything else uses, which
is why this route was chosen over sending page images to a vision model.

The `pdf` block in `config/tiro.yml` bounds it: `max_bytes` and `timeout_ms` for
the download, `stage_timeout_ms` for the whole stage, `max_pages` above which a
document is refused rather than truncated, and the two halves of the gate that
separates a born-digital PDF from a scan: `min_chars_per_page` (real papers
measure 2600-2800, so the default of 100 sits well below anything carrying
prose) and `min_page_coverage`, the fraction of pages that must carry text at
all. Both are needed — an average is a sum, so one dense page among nine
scanned ones clears the first on its own, and the article would be filed as a
whole document while holding a tenth of it.

**Most PDFs never reach the model.** A document whose typography carries a
heading hierarchy or a fixed-width face has its structure read straight off the
page — headings from the size rank, fenced code from the monospace runs, lists
from the bullets, paragraphs from the gaps the document itself put between its
lines (ADR 0028). The run log says which happened: `structure read from the
layout … no model call`, or `no legible layout; restoring structure with the
model`.

**A web PDF is clipped under its file name** — Chrome's viewer keeps the PDF's
title out of the page — and takes the document's own `/Title` when it is
processed; the run log says `titled from the document: …`. Only a name Tiro
wrote as a placeholder is replaced (the file name, or the host a saved link
starts under), never one read from a page or set by hand. A document that names
nothing keeps its file name: retitle it in `index.md`.

What a converted article will not have, either way: figures (they are not in
the text layer — captions survive), equations as anything but flattened text,
and reconstructed tables. Tabular blocks are recognised by their column
alignment and fenced rather than rebuilt, which is deliberate: a mis-read
column corrupts data while a fenced block only looks plain.

### Importing a PDF from this computer

A document with no web address — a report, something a tool generated — is
imported from the extension's **options page** rather than clipped: open
Settings, then **Import a PDF**. The extension reads the text layer there and
commits it; the processor restructures it on the next run like any other PDF.

What is different from a clipped one:

- It is filed under `local:<filename>`, and the article slug is derived from
  that the way every other slug is derived from its URL — `report.pdf` becomes
  `report-pdf-<8hex>`. That derived slug, not the filename, is what `--force
  --slug` and `articles/<slug>/` want; `tiro-process validate` prints it, and
  it is the directory name in the vault. The site shows the filename rather
  than a link. **The filename is legible in a public address** — `unlisted`
  keeps it out of every index but not out of reach (ADR 0017) — so rename a
  file before importing if its name says more than the document should.
- It starts **unlisted**. Unhiding one by hand survives a re-import.
- `--force` keeps the converted body and redoes only the summary, tags and
  translation — there is nothing to re-extract, because the bytes are not in
  the vault. **Re-import the file** to rebuild the text itself; see the retry
  table below, which is the one place that rule is written down.
- A CJK filename slugs to a bare hash. Not local-specific — `slugify` drops CJK
  for every article — but a `local:` identity has no hostname to soften it. The
  title still carries the name.

Nothing binary is stored either way, and neither kind can be reprocessed from
a source that has gone: a clipped PDF whose URL now 404s, and every imported
one, keep the Markdown they have.

Conversion is checkpointed to `articles/<slug>/.tiro-pdf-cache.json`, one entry
per batch, so a PDF too long for one run resumes rather than restarting.
Batches that fell back to extracted text are recorded too — otherwise a
document whose batches are slow *and* rejected stops at the same place every
run and never finishes — which means **a bad conversion is replayed rather than
retried, and asking for a retry differs by kind:**

| | Retry a bad conversion | What invalidates the checkpoint |
| --- | --- | --- |
| **Clipped from a URL** | `--force` + slug | `--force`, or changing the model the conversion runs on (`llm.summary_model`, or `llm.model` when that is unset) |
| **Imported from disk** | **re-import the file** — `--force` keeps the converted body and cannot rebuild it | the import itself, which stamps the article afresh |

`--force` never silently replays what it was invoked to be rid of: where it
does clear the checkpoint and the file can be neither removed nor emptied, the
article is refused rather than converted. It is also left finished, not returned
to pending as a failed `--force` article otherwise is, because the next ordinary
run would find the same checkpoint and replay it. On an imported document that is
already converted it clears nothing, because nothing is going to be
reconverted.

`pdf.stage_timeout_ms` must be at least `llm.timeout_ms`, and the config is
rejected otherwise: the stage refuses to begin a request it cannot finish
inside its own cap, so a smaller cap would let no batch start at all and the
article would sit pending every run under a timeout that read as a stall rather
than a misconfiguration.

## Repairing clip-time markdown defects

A clipper fix only helps the *next* clip: the vault keeps whatever Turndown
produced at the time. `repair` rewrites the defects the clipper used to emit —
link titles that span lines (which markdown reads as a setext heading, turning
a paragraph into a giant `<h1>`), links whose text was pushed onto its own
lines by a block child, synthesized empty table header rows, LaTeXML's
duplicated list-item labels, the permalink `#` a generator appends to every
heading, and images indented far enough that markdown reads them as code.

Two of those have no clipper counterpart, so a re-clip reproduces them: the
split footnote labels Readability itself creates on `<br><br>` pages, and the
heading permalinks. The indented-image repair is the one transform that runs
*before* the verbatim masking rather than inside it — the block it fixes is a
code block, so the protection that keeps every other transform from touching
code would otherwise hide it. It asks the parser for top-level code blocks
whose every line is an image, which is also why content legitimately indented
inside a list is out of reach: that belongs to a `list` block, never a
top-level `code` block.

It also repairs emphasis (ADR 0025): `细节_真的_很重要` is two literal
underscores, because CommonMark refuses `_` between word characters and CJK
ideographs are word characters. That pass runs *after* the masking rather than
inside it, for the opposite reason — it brings its own and stricter protection.
The mask hands a transform everything the parser did not call code, math or
HTML, a link destination included, and `https://example.com/a_b_c` is exactly
the shape this rewrites; asking the parser for text nodes instead puts the
destination out of reach, so it has to see the real source. Almost always it is
`zh.md` alone that changes: the same `_` renders correctly in English.

It also repairs half-width punctuation in the translation: a model writing
`审视这些感受,而是` instead of `，`, which both glm models do now and then
(137 of the vault's 46,448 Chinese blocks in December 2026). A `,` `:` `;` `!`
or `?` that touches Chinese is written full-width, in text nodes only, so a
footnote's `[^1]:`, an image's `!`, code and link destinations are out of
reach. This one runs on `zh.md` and never on `index.md`: an original's
punctuation is the author's. The processor applies the same pass to every
translation it writes, so `repair` is only needed for the ones already in the
vault.

These two are the repairs that also rewrite `.tiro-zh-cache.json`. The checkpoint
holds the same Chinese text keyed by the English block it came from, and a later
`--force` run or re-clip rebuilds `zh.md` out of it, so repairing the file and
not the checkpoint would hand the defect back — long after the repair looked
like it held. The checkpoint is written in the same all-or-nothing rename as the
two markdown files; one that cannot be parsed is skipped rather than fatal, and
costs a re-translation at worst. Where `index.md` itself changed, the keys of
the blocks that changed go stale and those blocks re-translate on the next run.

```sh
bun run packages/processor/src/cli.ts repair --vault ../tiro-vault --dry-run
bun run packages/processor/src/cli.ts repair --vault ../tiro-vault
```

It takes no LLM calls and no budget. `--slug` limits it to one article;
`--dry-run` reports without writing. Read the diff before committing the vault.

`index.md` and `zh.md` are rewritten together or not at all. These transforms
change block structure by design, and `zh.md` must stay strictly 1:1 aligned
with the body (invariant 4), so the result is checked before anything is
written and a pair that no longer aligns is left untouched and reported. That
exit is non-zero: a refusal is the guard working, but it is also the only
signal that an article still carries a defect.

Killing the process can still tear a pair. Both files are staged and then
renamed, so everything that can realistically fail happens while the originals
are intact — but a kill landing between the two renames leaves one file repaired
and one original. That state is not silent: `validate` reports it immediately as
an alignment error, and `git checkout` on the article undoes it. A write-ahead
log with startup recovery would close the window and is not worth its own
failure modes here — unlike the processor's checkpoint (ADR 0008), which exists
because the workflow kills it on a timer, `repair` is hand-run, interactive, on
git-tracked files, and ends in reading the diff.

**A refusal means re-clip, not retry.** It happens when the two sides were not
damaged identically — usually because the translator shifted content across the
damaged blocks — and no symmetric text edit can fix that. Re-clip the page with
a current extension (the slug is deterministic, so it overwrites in place), then
delete `tiro.processed_at` to have it re-summarized and re-translated.

Re-clipping is also the only fix for math clipped before the extension
recovered LaTeX: those equations hold the MathML's rendered glyphs concatenated
with escaped LaTeX, and nothing can reliably tell the two apart afterwards.

## Reprocessing articles

Articles are selected by the missing `tiro.processed_at` frontmatter marker,
so re-runs are always safe no-ops for finished articles.

- **Retry pending/failed articles**: tiro-vault → Actions → Process articles
  → Run workflow (no inputs), or `gh workflow run process.yml -R hutusi/tiro-vault`.
- **Redo one article** (e.g. after a bad summary):
  Run workflow with `force: true` and the article's `slug`. Handy too when one
  oversized article is monopolising runs: dispatching a specific slug skips the
  queue entirely.
- **Redo everything**: `force: true`, no slug. Re-runs images, summaries and
  tags for every article. Translations are *reused* where the block's source
  text is unchanged — the checkpoint is content-addressed, so a reuse is only
  ever the same input translated by the same model (ADR 0008). To genuinely
  re-translate, change `translation.target` in `tiro.yml`, or the translating
  model — `llm.translation_model`, or `llm.model` when that is unset — either of
  which invalidates every checkpoint wholesale; or delete the article's
  `.tiro-zh-cache.json`.
- **Redo one saved site** (ADR 0055): `force: true` with the slug written
  `sites/<slug>` — the site alone — or the bare slug, which redoes the
  article of the same page too. A site's run is one summary call.
- **A lead repair** (ADR 0053) leaves the article pending with
  `tiro.refresh: translation`: an ordinary run translates its new blocks and
  keeps its summary. Do not `force` it, which re-summarizes and discards the
  checkpoint.
- **Redo one article's title only**:
  `backfill-titles --slug <slug> --force` (below). Far cheaper than a forced
  run when the title is the only thing wrong with the article.
- **Locally**: `TIRO_LLM_API_KEY=… bun run process -- --vault ../tiro-vault`
  (then commit/push the vault yourself).
- **While another host processes** (`TIRO_PROCESSOR` is `external`): "Run
  workflow" above still runs on Actions — a run by hand passes the switch —
  and spends minutes. On the host, the same is `run.sh` with `TIRO_SLUG` and
  `TIRO_FORCE` (see "Processing host").
- **Contract check over the whole vault**:
  `bun run packages/processor/src/cli.ts validate --vault ../tiro-vault`.
  Checks frontmatter schema, that each directory name still equals the slug
  derived from its `url` (invariant 2), that no article is nested below
  `articles/<slug>/`, that tags are written in their canonical form (ADR 0033,
  ADR 0035: any case, but `AI` and `ai` in one article are listed twice),
  and that every `zh.md` belongs to an article that should have one and stays
  block-aligned with it. A vault not yet retagged reports its old spellings
  here — `retag` (below) is the fix, and a clean `validate` is how you know it
  finished. A pending article is not held to alignment: a re-clip or a lead
  repair leaves its `zh.md` behind its body until the next run. Saved sites
  (ADR 0055) get the same layout, schema, slug and tag checks, plus: their
  screenshot exists and can be served, and they have no `zh.md`; a collection
  member written `sites/<slug>` must be a site, not the article of that slug.
  Exits non-zero on any of these —
  `run` only warns, so this is the only thing that fails on a violation.

### Math rendering

The site reads `$…$` as a math delimiter only for articles whose frontmatter
says `has_math: true`. Everywhere else only `$$…$$` typesets, so prose like
"it costs $5 to $10" is never mistaken for a formula (ADR 0009).

`has_math: true` is a **promise about the file**, not a note that it contains
maths: *every literal `$` in the prose is escaped as `\$`, so every bare `$…$`
is a formula.* The clipper keeps that promise by escaping as it converts. Set
the flag by hand only if you keep it too.

- **An article's inline math is not typeset**: escape every literal `$` in its
  prose as `\$`, then add `has_math: true`. Push — no reprocessing needed, the
  flag is read at site build time. Adding the flag *without* escaping is how
  you get the next bullet.
- **Prose is being typeset as a formula**: either escape that `$` as `\$`, or
  set `has_math: false` if the article has no inline math worth keeping.
  Block-level `$$…$$` still renders either way.
- **A paragraph is one red error blob, or the article is half untranslated**:
  a line beginning `$$` that never closes runs to the end of the document, the
  way an unterminated code fence does. `splitBlocks` re-reads it as prose, so
  this should not happen — if it does, escape the `$$` as `\$\$`.
- **The clipper missed the math entirely** (the source page ships no LaTeX,
  only rendered glyphs): the formulas are gone from the markdown, and the flag
  cannot bring them back. MathJax v4 in its default configuration is the case
  to expect — it keeps no TeX in the page at all — and the symptom is prose
  with a gap in it, like "the quadratic formula is and it solves any
  quadratic". Nothing marks the article, so it is worth a glance after clipping
  a page you know had formulas. Re-clip if the page has since changed; otherwise fix
  the markdown by hand.

Both panes of a translated article render with the same setting, so a formula
in the original is a formula in the translation.

### Failure markers

**Every run says how it went.** Its Actions page carries a summary: what it
processed, what it left for the next run, what failed and why, and which
articles came out marked. **A run turns red, and GitHub emails you, only when an
article failed hard or could not be read** — the rows below that stay pending
with a warning, plus anything `validate` would reject — **or when the processor
never said how it went**: a crash, or a failure count it could not write. The
last step's message says which. It turns red in its last
step, after the commit and the deploy (ADR 0032), so a red run has still saved
and published everything it finished; nothing needs re-running to keep its
work. A budget deferral and a `summary_failed` / `translation_failed` marker
never turn it red — the first resumes by itself, and the markers are listed in
the summary and recorded in the article.

| Marker | Meaning | Fix |
| --- | --- | --- |
| `tiro.summary_failed: true` | the summary needs a human look. The run log says which of two things it is holding: `summary unusable after 3 attempts; using a first-paragraph excerpt`, or `summary unfinished after 3 attempts; keeping the longest cut reply`. On a forced reprocess the excerpt route keeps the article's existing category and tags rather than writing placeholders over them. Two lines above it say why each attempt failed, in sizes rather than text. `summary attempt N/3 reply held: …` lists the reply's keys in the order the model wrote them; a missing key may appear renamed or nested, and a cut field that comes last points at an output cap. `chat reply ended by finish_reason "length", not "stop": …` means the provider cut the reply, and it gives the token counts. Reasoning tokens are spent from the same output budget as the answer. Measured 2026-10: the vault's cut summaries were a straight `"` the model meant as a quotation mark, which closes the JSON string under JSON mode. Asking for “ ” still cut about one reply in four, so the prompt asks for 「 」 in Chinese (none cut in 50 replays) and the processor writes them back as “ ” | reprocess with `force` + slug. For the cut kind, read the article first — the kept summary is often serviceable, and a retry may cut it again |
| `tiro.translation_failed: true` | translation misaligned/failed; no `zh.md` | reprocess with `force` + slug |
| article stays unprocessed + run warning `failed and stays pending` | hard error (e.g. provider 403, timeout, network) at either LLM stage. The run turns red | fix the cause; next run retries automatically |
| articles stay unprocessed + run warning `stopped after the provider failed 3 articles in a row` | the provider is down or refusing the key: three articles in a row failed with a 401, 403, 404, 429, 5xx or no connection, so the run stopped starting new ones rather than pay every article's retries to learn the same thing (ADR 0032). The run turns red | fix the cause — the `failed and stays pending` lines above it name the error. Everything not attempted is still pending, so the next run (at the latest the daily one) picks it all up. A 429 has already been retried as long as the provider's `Retry-After` asked, up to a minute; a provider asking for longer, or a 429 that names no wait and outlasts the 0.5/1.5/3 s retries, is a rate limit or quota to raise with the provider, not a fault to retry |
| article stays unprocessed + run line `budget reached; resuming next run` | too long to finish in one run; its checkpoint is committed | nothing — the next run resumes it, at the latest the daily one. Dispatch the workflow to hurry it along |
| Import refused in the options page with `no usable text layer` or `covers only N of M` | a scanned PDF, or one that is mostly scans. The gates run in the extension so this is said while you are there | nothing to clean up — nothing was committed. OCR is out of scope |
| `tiro.fetch_failed: "<reason>"` | the article's body could not be built, for a reason retrying will not change (ADR 0034): a saved link that answered 404, a bot check, a redirect to a sign-in page, a response that is not a page, a page that builds its text with scripts, a PDF that is a scan or too long. It is marked processed so no run asks again, and the site does not show it — it has no body. The run that set it turned red once and named it | clip the page in a browser if it needs one (a re-clip replaces the stub), or fix the cause and reprocess with `force` + slug to ask again, or delete it |
| PDF article: `fetch_failed` says `no usable text layer` | a scanned PDF. OCR is out of scope (ADR 0026) | nothing automatic. Clip the HTML version if one exists, or delete the stub |
| PDF article: `fetch_failed` says `text layer covers only N of M page(s)` | a partly-scanned PDF — enough text overall, but concentrated on a few pages | same. If the document really is mostly figures, lower `pdf.min_page_coverage` and reprocess with `force` + slug |
| PDF article: `fetch_failed` says `not a PDF:` | the URL served HTML (a login wall, a rate-limit interstitial) or something that is not a PDF at all | check the URL in a browser; if it needs a session, the processor cannot fetch it — it carries no cookies |
| PDF article: `fetch_failed` says `too many pages` | past `pdf.max_pages`; refused rather than truncated | raise the cap in `config/tiro.yml` and reprocess with `force` + slug, if the document is genuinely wanted whole |
| PDF article unchanged + run line `--force cannot reconvert` | the checkpoint could be neither removed nor emptied — almost always a permissions or read-only-filesystem problem in `articles/<slug>/`. Only on a path that was going to reconvert; a converted import never reaches it | fix the permissions, then `--force` the slug again: the article keeps the body it had and its processed marker, so an ordinary run skips it |
| PDF article stays unprocessed + run line `pdf stage timed out` | past `pdf.stage_timeout_ms` for this document — a slow server, or more batches than fit | nothing: the checkpoint holds what it finished and the next run resumes. Repeated on a very long PDF, raise `pdf.stage_timeout_ms` |
| PDF article processed + run line `kept as extracted text` | the model's reply failed its content or table checks on some batches, or a request was refused (400) or timed out, so those kept the raw text layer. A provider that was down — 5xx, 401/403/404, 429, no connection — does not land here: the article stays pending and the run turns red (ADR 0032) | **clipped:** reprocess with `force` + slug, which discards the checkpoint and reconverts. **Imported:** re-import the file — `--force` keeps the converted body and would change nothing. Either way an ordinary run resumes those fallbacks as settled; if it repeats, the article is readable but unformatted in places |
| run log at "Commit results back": `articles/<slug> was deleted on main while this run worked on it` | the article was removed — from the popup or by hand — while this run was processing it (ADR 0036). The run dropped what it wrote there and committed everything else | nothing. If it was the run's only work, the step says `nothing left to commit` and the removal's own run deploys |
| run fails at "Commit results back" with `hit a conflict a deletion does not explain` | a concurrent commit conflicted in a way neither `-X theirs` nor deletion-wins settles — typically a *single* file (a `zh.md`, say) deleted by hand inside an article this run changed. The rebase is aborted, so nothing half-applied is pushed | re-run the workflow; pending articles retry. (A vault on a `process.yml` older than ADR 0036 fails here with `could not apply` for a whole-article deletion too — copy the template's in) |
| run fails at "Commit results back" with `main refused this run's push 5 times` | the push was refused through every retry, about five minutes of waits (`TIRO_PUSH_RETRY_DELAYS`), so it is refused rather than raced: a branch rule on `main`, a token that lost write access, or a GitHub outage that outlasted the waits | fix the rule or the token, or wait out the outage, then re-run; pending articles retry |

## Deploys

Triggered by: a push to `main` in tiro that touches what the site build reads
(`apps/site/`, `packages/shared/`, the root `package.json`, `bun.lock`,
`tsconfig.base.json`, or the workflow itself), a `vault-updated` dispatch from
the vault, or a manual run (Actions → Deploy site → Run workflow). A docs,
processor or extension commit deploys nothing. If a site change ever fails to
appear after its push, the path list in `deploy.yml` is the first suspect: run
the workflow by hand and add the missing path. Wrangler is pinned in
devDependencies — the action must log "using pre-installed wrangler". A run is
cut off after 20 minutes; a healthy one takes about two.

- A failed deploy is safe to **Re-run** from the Actions UI when it is the
  latest run. A re-run builds the tiro commit its run started from against
  the vault as it is *now*, so re-running an older run would publish older
  site code. Run the workflow afresh instead.
- **A vault file the site cannot read is left off, not fatal** (ADR 0048).
  An article whose frontmatter fails the contract (`unlisted: yes`, a
  date-only `clipped_at`, a numeric tag), or a collection file that will not
  parse or is not named like an id, is skipped. Everything else is
  published, and then "Report skipped vault entries" turns the run red and
  lists each file in the job summary. A skipped article has no page, listing,
  short link or sitemap row until it is fixed. `validate` names the same
  files locally. CI and local builds still fail on the first such file:
  only the deploy sets `TIRO_SKIP_REPORT`.
- **Response headers** live in `apps/site/public/_headers`. Vite's
  fingerprinted `/_astro/*` is cached for a year as immutable.
  `/vault-assets/*` is cached for a day and then served stale while it
  revalidates. It is never immutable, because a re-clip can put new bytes
  under the same name (the name hashes the image's source URL). It also
  carries a Content-Security-Policy that forbids scripts, so an SVG asset
  opened at its own address cannot run one as the site. Articles show assets
  through `<img>`, where the policy has no effect. Pages and
  `/pagefind/*` keep Pages' default (revalidate every time), so a deploy is
  visible at once. Check with `curl -sI` on the live URLs, or locally against
  `wrangler pages dev apps/site/dist`, which applies the file the way Pages
  does.
- **A page's own script ships inside the page.** Astro inlines one under 4 KB
  and links to a larger one, which is a second request that can fail while
  the page is in use. `shipsInPage` (`apps/site/src/lib/page-scripts.ts`, set
  as `assetsInlineLimit` in `astro.config.mjs`) keeps them all inline and
  leaves every other asset to the default. An `import()` must stay out of such
  a script, in an `is:inline` one: Vite wraps it in a way that throws once
  inlined. Unit tests cannot see that, so after changing a page's script, try
  the built page in a browser: `bun run --cwd apps/site build`, then
  `bun run --cwd apps/site preview`.
- **Resized images are cached between deploys** (ADR 0049). "Restore resized
  images" brings back `apps/site/.tiro/derivatives` from the newest
  `site-derivatives-*` cache, the build encodes only images it has not seen
  (its log says how many: `served resized (N encoded this run)`), and "Save
  resized images" stores the result when N is not 0. A deploy without the
  cache — evicted after a week unused, or deleted under Actions → Caches —
  encodes everything again, about 10 s for the whole vault, and is otherwise
  identical. To force fresh copies, delete the caches; changing an encoding
  setting in `copy-assets.ts` already does it, since the cache directory is
  named for the settings.
- **Empty-vault guard**: the build refuses to publish a site with zero
  articles. Keep at least one article in the vault. A vault whose articles are
  all *unlisted* does build, and publishes an empty library — hiding something
  has to take effect even when it is the last listed thing.
- **A vault push redeploys on its own** (ADR 0032). A push under `articles/`
  starts the vault's `process.yml`, which dispatches `vault-updated` when it
  finishes — whether or not it committed anything, so a hand edit with nothing
  to process (`unlisted`, a deletion, a repair, a slug migration) is published
  too. A manual run of the workflow deploys the same way. A push under
  `collections/` goes through `publish.yml` instead, which only dispatches
  (ADR 0029). A push touching neither — `config/tiro.yml`, say — deploys
  nothing, and needs nothing: the site does not read the config.
  - Whether a run deploys, and the dispatch itself, is
    `packages/processor/job/deploy.sh` in tiro: `process.yml` calls it after
    its commit step, and `publish.yml` through tiro's `deploy` action. A
    refused dispatch fails the step with `refused the deploy dispatch (HTTP
    <status>)` — the token in `TIRO_DISPATCH_TOKEN` can no longer write to
    tiro.
  - The deploy comes when the processing run *ends*, and that run queues behind
    one already in progress, so a hand edit can take as long to appear as the
    run ahead of it. Dispatch a deploy by hand (Actions → Deploy site → Run
    workflow) only to skip that wait.
  - This needs the vault's copy of `process.yml` to be current:
    `vault-template/` does not propagate. A vault still on the old file
    dispatches only after a commit, and every hand edit needs a deploy
    dispatched by hand.
- **Collections** (ADR 0029): one file per collection at
  `collections/<id>.md`, the filename being the id — lowercase ASCII words
  joined by single dashes, because it is a filename and a URL. Favorites is
  `collections/favorites.md`; its page exists even before that file does. The smallest valid one is a title and a list:

  ```yaml
  ---
  title: "重读清单"
  items:
    - slug: "example-com-posts-hello-ai-e8446b12"
  tiro:
    schema: 1
  ---
  ```

  Items render in file order, so reorder by moving lines. Push, and
  `publish.yml` redeploys; `process.yml` never runs for it, so no model call is
  spent. Run `validate` first — it catches an unusable filename, a member
  listed twice, and a member with no article behind it, which the site would
  otherwise skip in silence.
  - **An unlisted member is left off the collection's page** (ADR 0017), though
    the article's own page still shows the chip. Empty collections are listed.
  - **Description and cover are hand edits** (ADR 0030); the clipper sets
    neither. `description: "…"` shows under the title. The cover is built from
    the members' own pictures: the first local JPEG, PNG, WebP or AVIF each
    article renders (a reference quoted in a code block does not count) that
    is at least 150px on its shorter side and no more than 3:1, up to
    three members, in file order. Pin one instead with
    `cover: "articles/<slug>/assets/<file>"`, a path copied from the repo
    browser. It may be any listed article's image, a member or not.
    `validate` reports a cover whose article or file is gone, one that is not
    an image or is over the 20 MiB the site publishes, and one whose article is
    unlisted. The site shows such a cover as the derived one and
    only warns in the build log, so `validate` is where you find out. A
    re-clip can prune the asset a cover names, which is how a correct cover
    goes stale.
  - **Sections are a hand edit too** (ADR 0051). Give each member a
    `section: "Science & Tech"`; consecutive members with the same one are
    drawn under that heading, and a member without one under none — which is
    where the clipper's newest additions land until you file them. Repeat the
    section on every member: one that only the first member carries would be
    lost the moment that member is removed. After pulling this change,
    rebuild the extension (`bun run --cwd apps/extension build`) and then
    reload it before ticking a sectioned collection: a reload alone runs the
    old build in `dist/`, which writes the file back without them.
  - **Deleting an article now has a second step**: drop it from any collection
    that names it. `validate` lists them. The popup's Remove (below) does both.
  - `publish.yml` ships in `vault-template/`, which does not propagate — copy it
    into the live vault by hand. Without it a collections push stays unpublished
    until the next deploy from anywhere else.
- Deleting an article: **"Remove", at the foot of the extension popup** (ADR
  0036), on the article's page on the site or on its source page if this
  machine clipped it. It shows the vault's own title, and on confirm deletes
  the whole directory and drops the slug — and any pinned cover from its
  images — from every collection, in one commit whose message is
  `remove: <title>`; that push redeploys. Removing an article a processing run
  is still working on is safe: the run logs
  `articles/<slug> was deleted on main while this run worked on it`, drops its
  changes there and commits the rest — but only once the vault's `process.yml`
  is the template's current one. By hand, the same thing: remove its directory
  from the vault. The whole article is in that directory — `index.md`,
  `zh.md`, `assets/` and the `.tiro-zh-cache.json` checkpoint — but since
  collections (ADR 0029) it is not the only place that names it: drop the slug
  from every collection that lists it, which `validate` names as
  `… is not an article in this vault`. Commit both together and push; the push
  redeploys. Left behind, a member is a row the site silently skips and an
  error on every later `validate`.
  - **Removal is not erasure**: the vault's git history keeps every version.
    Erasing an article means rewriting that history.
  - **It can come back.** A link to the same URL still waiting in `inbox/`
    becomes a stub on the next run, and any later clip or save of the URL
    lands at the same slug — slugs come from the URL.
  - **Keep at least one article.** Removing the last one removes `articles/`
    itself, the site build refuses a vault without it, and the previous
    deployment — still listing the article — stays live.
  - Remove refuses, naming the file, when a collection that names the article
    cannot be parsed; fix that file and try again. A broken collection that
    does not name it is ignored. It also refuses — `lists 1000 entries, the
    most GitHub returns` — at 1,000 collections or an article of 1,000 files,
    where GitHub's directory listing may be cut off; remove that one by hand.
- Hiding an article (ADR 0017): add `unlisted: true` to its `index.md`
  frontmatter and push; the push redeploys. It drops out of the library,
  the pager, the tag and category pages, search, RSS and the sitemap, and stays
  reachable at `/articles/<slug>/` with a `未公开` label and a
  `noindex, nofollow` robots tag. Remove the line (or set it to `false`) to
  list it again.
  - A re-clip keeps the flag: the clipper reads it off the article it
    overwrites, tolerating frontmatter that no longer validates and fetching
    the blob when the file is too large for the Contents API to inline. If it
    cannot read the old article at all — frontmatter that will not parse, an
    `unlisted:` value that is not `true`/`false`, or a blob it cannot fetch —
    the clip fails rather than guess. The popup shows
    the reason; fix the article in the vault and clip again. (A deploy leaves
    the same file off the site and goes red until it is fixed (ADR 0048), so
    it needs the fix regardless.)
  - **Unlisted is not private.** The site is public and the slug is computable
    from the source URL, as are the paths under `/vault-assets/<slug>/`. It
    hides an article from anyone browsing, not from anyone looking. The same
    goes for its short link, which is part of the slug it already had.
- **Short links** (ADR 0019): every article also answers at
  `/s/<id>/`, where `<id>` is the 8-hex suffix of its slug — a name `validate`
  accepts always ends in one, so the only article without a short link is one
  that lost it to a collision (below). Both that form and the slash-less one
  land on the article; only the form with the slash — the one the share button
  copies — is a single hop. `apps/site/scripts/short-redirects.ts` writes one
  `_redirects` rule per article *that has an id* during the build so Cloudflare
  serves a real 301, and the prerendered `/s/<id>/` page redirects on its own
  wherever that map is not in play. Nothing is stored: the id is recomputed from
  the directory names on every build, so there is no map to keep in step and
  nothing to migrate.
  - The generated map lives only in `dist/`. **Never commit it** — a file
    pairing every id with every slug enumerates the vault, which is what keeps
    unlisted slugs out of `robots.txt` in the first place.
  - Cloudflare Pages allows **2,000 static** redirect rules (plus 100 dynamic,
    which these are not — the combined 2,100 is not the number to budget
    against). The build warns when the total crosses 2,000. Past it the aliases
    still work through the prerendered pages, one redirect slower.
  - A build that logs `short links: … derive the id` has two articles claiming
    one id; both lose their short link and keep their long URLs. The fix is a
    longer id, not a lookup table — see ADR 0019.

### Domain

`tiro.ainaive.com` is a Pages **custom domain**, configured in the
Cloudflare dashboard (Workers & Pages → `tiro` → Custom domains) — there is
no `wrangler.toml` and the deploy is a direct upload, so no repo config
controls it. Cloudflare owns the proxied `CNAME tiro → tiro-36s.pages.dev`
record itself; don't hand-edit it.

- **`ainaive.com` apex and `www` are a different site** (GitHub Pages,
  `ainaive.github.io`). Never touch those records while working on Tiro.
- `tiro-36s.pages.dev` still serves the same deployments; Cloudflare has no
  way to retire it.
- The domain is mirrored in `apps/site/astro.config.mjs` (`site:`) for
  absolute-URL generation, and hardcoded in `apps/site/public/robots.txt`
  (the `Sitemap:` line) — keep all three in sync if the domain ever moves.
- **Redirects** live in two places on purpose: `apps/site/public/_redirects`
  is what Cloudflare Pages serves as real 301s at the edge, and the
  `redirects` map in `apps/site/astro.config.mjs` mirrors it so `astro dev`
  redirects too and the static build carries meta-refresh pages as a
  fallback. Today both map `/settings/` to `/` (ADR 0057: the settings
  moved into the reader's Aa panel), `/categories/` to `/` (ADR 0031: the
  category index has no page), and `/favorites/` to
  `/collections/favorites/` (ADR 0029); change them together. `/tags/` is
  a page again since ADR 0057, so a redirect there is a stale map, not the
  intended behaviour.
- `robots.txt` welcomes search — traditional engines and AI search or
  user-request agents alike (they cite with links) — and disallows
  AI-training and bulk-scraping crawlers by user agent (the site republishes
  clipped third-party content). The line is drawn by what the agent does
  with the content, not who runs it; new scrapers appear, extend the list
  as they do.

## Processing host

The vault job runs on GitHub Actions by default, as `process.yml`. It can run
on another host instead (ADR 0046): the steps are scripts in
`packages/processor/job/`, and `run.sh` is the whole job for a host without
Actions — the same processor, commit-back and deploy, in the same order.

### `run.sh`

```sh
TIRO_VAULT_DIR=/var/lib/tiro/vault \
TIRO_VAULT_REMOTE=git@github.com:hutusi/tiro-vault.git \
TIRO_LLM_API_KEY_FILE=/etc/tiro/llm-api-key \
TIRO_DISPATCH_TOKEN_FILE=/etc/tiro/dispatch-token \
TIRO_TRIGGER=schedule \
  bash packages/processor/job/run.sh
```

- **Settings** come from the environment, or from a file named by
  `TIRO_JOB_ENV` that it sources first — the place for a host's paths, secret
  files and proxy. The header of `run.sh` lists every one.
- **`TIRO_TRIGGER`** decides the deploy, as on Actions (ADR 0032): `push` and
  `manual` always deploy, `schedule` only what it committed, `publish` (a
  collections edit) only deploys. `TIRO_FORCE`/`TIRO_SLUG` are the workflow's
  `force`/`slug`.
- **The checkout is its own.** It clones the vault into `TIRO_VAULT_DIR` the
  first time and keeps it; every run starts from `main` as it is then, and
  anything left there that no run recorded is discarded. Don't edit it by
  hand.
- **bun must be the pinned one** — `packageManager` in tiro's `package.json`,
  the version the workflow sets up. Any other, and the run processes nothing
  and says so.
- **The backstop**: the processor is stopped after `TIRO_PROCESS_TIMEOUT`
  seconds (an hour by default; empty for none), which must stay above
  `processing.run_budget_ms`. Whatever kills the job from outside must allow
  longer still, or it kills runs that would have finished: a run it kills is
  committed only when the next one starts.
- **The outcome**: the processor's summary is printed at the end of the log,
  then one line per thing that needs a look, after the commit and the deploy.
  Exit 0 is a clean run, 1 needs a look, 2 is misconfigured and did nothing.
- **A killed run** is committed by the next, before anything else: its
  commit is redone on its own parent, or left alone if its push had already
  landed; a recovery that was itself killed is finished the same way.
- **A deploy that could not be sent is owed** — a commit's, a hand edit's or a
  collections edit's, and one a killed run never got to — and goes with the
  next run, even one with nothing of its own to publish, which says `A deploy
  an earlier run could not send is still owed`. Each debt is a file in
  `$TIRO_VAULT_DIR.deploys-owed/`, beside the checkout; leave them alone. A
  collections edit can only owe a deploy when `TIRO_VAULT_DIR` is set.

### Switching hosts

`TIRO_PROCESSOR=external` stands the vault's `process.yml` and `publish.yml`
down, except for a run by hand; unset, Actions processes as before. The
variable only works once the vault has the template's current workflows.

To another host:

1. Set the host up (below), and run `run.sh` there once by hand — it catches
   up whatever is pending.
2. Copy the template's `.github/workflows/process.yml`, `publish.yml` and
   `.janus/` into the vault. That push touches neither `articles/` nor
   `inbox/`, so it starts no processing.
3. Add the host's webhooks and start its daily timer, then at once
   `gh variable set TIRO_PROCESSOR --body external -R hutusi/tiro-vault`. In
   that order a clip landing in between is processed twice — paid for, never
   lost — rather than by nobody until the next day.
4. Check: a clip starts a run on the host, which commits and deploys; the
   Actions run for the same push shows its job skipped; the run started by the
   processor's own push says so and deploys nothing; a collections edit
   deploys; and the next day, the vault's Actions usage has not grown.

Back to Actions: `gh variable delete TIRO_PROCESSOR -R hutusi/tiro-vault`,
then remove the webhooks and stop the timer.

### Janus on a VPS

[Janus](https://github.com/hutusi/janus) runs the vault's `.janus/` pipelines
as plain processes on the host. Each fetches tiro fresh and runs `run.sh`, so
the host needs:

- **Tools**: bun at tiro's pinned version on the `janus` user's `PATH`
  (`/usr/local/bin`), git, curl, GNU `timeout`, and `flock`.
- **Settings**, `/etc/tiro/job.env`, owned `root:janus`, mode `0640` — `run.sh`
  sources it, and Janus hands a job none of its own environment:

  ```sh
  TIRO_VAULT_DIR=/var/lib/tiro/vault        # its parent writable by janus
  TIRO_VAULT_REMOTE=git@github.com:hutusi/tiro-vault.git
  TIRO_LLM_API_KEY_FILE=/etc/tiro/llm-api-key
  TIRO_DISPATCH_TOKEN_FILE=/etc/tiro/dispatch-token
  # Where GitHub needs a proxy; the LLM endpoint goes direct.
  HTTPS_PROXY=http://127.0.0.1:7890
  https_proxy=http://127.0.0.1:7890
  NO_PROXY=localhost,127.0.0.1,.aliyuncs.com
  no_proxy=localhost,127.0.0.1,.aliyuncs.com
  # Optional: waits before each retry of a refused push. The default,
  # "10 30 90 180", fits inside Actions' timeout-minutes; this host has none.
  # TIRO_PUSH_RETRY_DELAYS="10 30 90 180 300 600"
  ```

  The two secret files, also `root:janus 0640`, hold the LLM key and the
  dispatch PAT (the vault's `TIRO_DISPATCH_TOKEN`, or one of the same scope).
  Never put a secret in a `.janus/` file: it is committed.
- **Push access to the vault**: a deploy key with write access (tiro-vault →
  Settings → Deploy keys), its private half in the `janus` user's `~/.ssh`
  with a pre-seeded `known_hosts`. Where port 22 is unreliable, reach
  `ssh.github.com` on 443 instead:

  ```
  Host github.com
    HostName ssh.github.com
    Port 443
    User git
    IdentityFile ~/.ssh/tiro-vault
  ```

  Janus clones the vault for each run too, so set `clone_url: "ssh"`, and write
  `allow_repos` the way the webhook names the repo: its `ssh_url`.
- **Clean DNS.** The processor checks where a name resolves before fetching
  it, and refuses reserved addresses. A proxy in fake-ip mode answers every
  name with one (`198.18.x.x`): every saved link and every web PDF stays
  pending, each run goes red naming the fake-ip address, and every image
  stays a hotlink (ADR 0047). Some poisoned answers are worse — any other
  reserved address settles the article for good as `fetch_failed`. `getent ahosts
  cdn.theatlantic.com` as `janus` must show real public addresses.
- **Janus's own settings** (`janus.yml`):
  - `github_secret` and `api_token`, by environment (`JANUS_GITHUB_SECRET`,
    `JANUS_API_TOKEN`);
  - `workspace_strategy: "mirror"`, so a run fetches only new commits;
  - `step_timeout: "0"`, or at least `"90m"` — Janus's deployment guide
    suggests `"30m"`, which kills every run that uses its budget (it would be
    committed by the next one, an hour late);
  - `notifications` on `[failed]` to wherever you will see them — off
    Actions, that is the alert GitHub's email used to be;
  - optionally `github_api_token` (`repo:status`), to show each run's outcome
    on the vault commit that started it.
- **Two webhooks** on tiro-vault, push events only, content type
  `application/json`, the same secret:
  `https://<host>/webhooks/github?pipeline_path=process.yml` and
  `…?pipeline_path=publish.yml`. GitHub must reach the host: in mainland
  China, serving a domain on 80/443 needs an ICP filing. A delivery that
  fails is not retried by GitHub: the daily run picks up its processing, but
  a hand edit it carried is published only by the next deploy — redeliver it
  from the webhook's Recent Deliveries to publish it now.
- **The daily run**: Janus has no schedule, so a timer asks for it —

  ```ini
  # /etc/systemd/system/tiro-daily.service
  [Service]
  Type=oneshot
  EnvironmentFile=/etc/tiro/janus-api.env
  ExecStart=/usr/bin/curl -fsS -X POST http://127.0.0.1:8080/api/trigger -H "Authorization: Bearer ${JANUS_API_TOKEN}" -d '{"repo_url":"git@github.com:hutusi/tiro-vault.git","ref":"refs/heads/main","branch":"main","pipeline_path":"daily.yml"}'

  # /etc/systemd/system/tiro-daily.timer
  [Timer]
  OnCalendar=*-*-* 03:17:00 UTC
  Persistent=true

  [Install]
  WantedBy=timers.target
  ```

  `repo_url` must be exactly the URL the webhook sends, or the daily run
  neither passes `allow_repos` nor queues with the processing runs.
- **A run by hand**, for a forced slug or the first catch-up, from a checkout
  of tiro kept on the host (`git pull` it first):
  `sudo -u janus -H env TIRO_JOB_ENV=/etc/tiro/job.env TIRO_TRIGGER=manual TIRO_SLUG=<slug> TIRO_FORCE=true bash <tiro>/packages/processor/job/run.sh`.
- **In mainland China**, bun's registry may be slow: a `~/.bunfig.toml` for
  `janus` with `[install] registry = "https://registry.npmmirror.com"`.

## Vault layout migrations

The vault layout is `articles/<slug>/` (flat, ADR 0007). A layout change is
a lockstep event: land the code on `main` first, then immediately push one
`git mv` commit in tiro-vault moving every article to the new scheme — the
vault workflow always checks out tiro@`main`, so the window between the two
pushes must stay deploy-free (the empty-glob guard fails any deploy in that
window safely). The 0007 migration was
`git mv articles/<year>/<slug> articles/<slug>` for each article.

- **Preflight**: check that no slug appears under more than one year
  (`ls -d articles/*/*/ | awk -F/ '{print $3}' | sort | uniq -d` must print
  nothing) — `git mv` onto an existing target directory silently nests the
  source into it instead of failing. `validate` reports the same state
  afterwards, as `nested article`.
- **Don't clip during the window.** The extension deploys by hand (rebuild +
  reload), so the order is: land the code, migrate the vault, reload the
  extension, then clip. An old extension against a migrated vault re-creates
  year directories; a new extension against an unmigrated vault duplicates
  the article at the flat path.

## Slug migrations

A *layout* change moves every article; a **slug-rule** change moves only the
articles whose URLs the rule touches, and it is the identity itself that moves.
Adding arXiv canonicalization (ADR 0013) renamed 2 of 36 articles. The gate is
`validate`, which recomputes `slugForUrl(frontmatter.url)` per article and exits
non-zero when it disagrees with the directory name; the repair is
`sweep --recanonicalize`, which is the only thing that can carry it out. Saved
sites share the slug rule, so the same run moves `sites/<slug>/` directories
too, and their `sites/<slug>` collection entries (ADR 0055).

Why it matters: an article under a stale name is invisible to the next clip of
its own page. The clip derives the new slug, finds nothing there, and creates a
second article beside the first.

```sh
# 1. Land the code on main. The vault workflow checks out tiro@main, so the
#    window between this and step 3 must stay deploy-free.

# 2. Report first — this run writes nothing.
bun run --cwd apps/extension sweep -- --vault ../tiro-vault --recanonicalize

# 3. Apply, then check the diff before committing.
bun run --cwd apps/extension sweep -- --vault ../tiro-vault --recanonicalize --write
git -C ../tiro-vault status

# 4. The gate. Must report 0 errors.
bun run packages/processor/src/cli.ts validate --vault ../tiro-vault

# 5. Commit and push in the vault. The push starts process.yml, which has
#    nothing to process and dispatches the deploy when it ends (ADR 0032).
git -C ../tiro-vault add -A
git -C ../tiro-vault commit -m "migrate: recanonicalize slugs"
git -C ../tiro-vault push
```

- **Bodies and `zh.md` are never touched.** Block alignment cannot move,
  `tiro.processed_at` survives, and nothing is re-queued — the migration costs
  no LLM calls. Re-clipping the two arXiv articles instead would have meant
  re-translating ~2,100 lines with no `.tiro-zh-cache.json` to resume from.
- **Site URLs change and there are no redirects — short links included.** The
  moved articles 404 at their old paths; the feed and sitemap regenerate on
  deploy. A short link is the slug's own hash suffix (ADR 0019), and the hash is
  taken of the *normalized* URL with `canonicalizeUrl` inside it, so a
  recanonicalization moves `/s/<id>` exactly as it moves the long path. The
  alias is shorter, not more durable — do not treat one already shared as a
  stable address across a rule change.
- **Don't clip during the window**, for the same reason as a layout migration:
  a new extension against an unmigrated vault duplicates the article at the new
  slug.
- **An existing target is refused, not renamed onto** — `rename` nests the
  source inside an existing directory rather than failing. The run reports it
  and exits non-zero.
- **Collections move with their members** (ADR 0029). Every collection naming a
  moved slug is rewritten to the new one in the same write, keeping the
  member's place and date, and so is a `cover:` pointing into a moved
  article's `assets/` (ADR 0030); the report says `carries it in collections
  …`. An
  unreadable collection stops the run before anything moves — fix it first,
  or its members would be stranded.

## Saving from iPhone

A link saved from the iPhone's Share Sheet becomes an article the same way a
clip does, minus the browser (ADR 0034). The shortcut writes one file into the
vault's `inbox/` — the URL, as text — and the next processing run, which that
push starts, fetches the page, clips it and processes it. Nothing is computed on
the phone; the slug is the processor's to make.

**What it cannot save well** is what a fetch cannot see: a page behind a login
or paywall, and a page that builds its text with scripts. Those come back as
`tiro.fetch_failed` (Failure markers above), reported once by the run, and a clip
from the desktop browser replaces them. Roughly one link in ten, measured on the
vault's own pages.

### The token

Create a fine-grained PAT at <https://github.com/settings/personal-access-tokens>:
repository access **only `tiro-vault`**, permission **Contents: Read and write**,
and the same expiry date as the extension's PAT, so one reminder covers both. It
lives in the shortcut and nowhere else — a lost phone is one revocation, not a
rotation for every machine. **Never share the shortcut**: it carries the token.

### Installing the shortcut

Build it on a Mac, which is the only thing that can sign a shortcut an iPhone
will import:

```sh
bun run --cwd apps/shortcut build -- --repo hutusi/tiro-vault
```

That writes `apps/shortcut/dist/Save to Tiro.shortcut`. AirDrop it to the
iPhone and open it: Shortcuts asks two import questions — paste the phone PAT,
and keep the repository — then **Add Shortcut**. The first save asks to connect
to `api.github.com`; **Always Allow**. The built file holds no token (the import
question puts it in), but its signature is tied to the Apple account that built
it: AirDrop it to your own phone, don't share it, and never commit it —
`dist/` is ignored for that reason.

For a Home Screen icon with Tiro's mark, **Add to Home Screen** from the
shortcut's details and choose a photo of the mark; run from there, it saves the
link on the clipboard. The share-sheet icon can only be one of Apple's glyphs,
picked in the shortcut's details.

### What the shortcut does

The steps, for reading it in the editor or building it by hand. In its
details: **Show in Share Sheet**, accepting **URLs, Safari web pages, Text,
Rich text and Articles** — a type left off that list reaches the shortcut as
no input at all, which is how the first build saved nothing. Where a step takes
a variable in a text field, put it *inside* the field; a bare variable there
came through empty.

1. **Get URLs from Input** — Shortcut Input.
2. **Get Item from List** — First Item.
3. **Expand URL**. This matters: a `t.co` or `bit.ly` link saved as it is would
   become an article filed under the shortener, and the same page saved
   from a browser would then be a second article.
4. **If** the Expanded URL **does not have any value**: **Show Alert** "No link
   to save", with the Shortcut Input in its message, then **Stop This
   Shortcut**. Never upload nothing — the processor could only reject it.
5. **Text** — the expanded URL, and nothing else. This is the file.
6. **Base64 Encode** — the Text, with **Line Breaks: None**. The Contents API
   rejects wrapped base64.
7. **Format Date** — Current Date, custom format `yyyyMMdd-HHmmss`.
8. **Random Number** — between 1000 and 9999, so two saves in one second do not
   collide.
9. **Text** — `Formatted Date-Random Number.url`. This is the file name.
10. **Get Contents of URL**:
   - URL: `https://api.github.com/repos/<owner>/tiro-vault/contents/inbox/` then
     the file name from step 9
   - Method: **PUT**
   - Headers: `Authorization` = `Bearer <the phone PAT>`,
     `Accept` = `application/vnd.github+json`,
     `X-GitHub-Api-Version` = `2022-11-28`
   - Request Body: **JSON**, with `message` = `save: ` then the expanded URL,
     and `content` = the Base64 Encoded result
11. **Get Dictionary Value** — `content` from the result of step 10.
12. **If** it has any value: **Show Notification** "Saved to Tiro". Otherwise:
    **Show Alert** with the result of step 10 — GitHub's own message says what
    went wrong (a `401` is the token; a `404` is the repository name, or a token
    that cannot see it).

The same request from a terminal, to check a token before building the shortcut:

```sh
curl -X PUT \
  -H "Authorization: Bearer $PHONE_PAT" \
  -H "Accept: application/vnd.github+json" \
  -H "X-GitHub-Api-Version: 2022-11-28" \
  "https://api.github.com/repos/hutusi/tiro-vault/contents/inbox/$(date +%Y%m%d-%H%M%S)-test.url" \
  -d "{\"message\":\"save: test\",\"content\":\"$(printf 'https://example.com/' | base64)\"}"
```

That saves `example.com` for real; delete the article it makes, or leave it.

### What happens next

- The push starts "Process articles". Its summary lists each saved link under
  **Saved links**, with the article it became — or, if the file held no link, as
  a failure: that file is deleted, and the run turns red so the save is not lost
  without a word. A file the run could not read — or an `inbox` that is not a
  folder at all — turns it red the same way, but is left in place to try again.
- A link already in the vault keeps its article; saving it again is harmless.
- The article appears on the site when the run deploys, like a clip.

## Extension

### Development machine

- Loaded unpacked from `apps/extension/dist`. After pulling extension
  changes: `bun run --cwd apps/extension build`, then the reload icon on
  `chrome://extensions`. Saved settings survive reloads. The reload is not
  optional: without it the popup and the clipper already run the new code from
  disk while Chrome keeps the old manifest, so clips record the previous
  `clipper_version` beside the new `clipper_commit` — clips of 2026-10-02/03
  read `0.15.0` from a `0.16.0` build.
- Settings: owner `hutusi`, repository `tiro-vault` (name only, no owner
  prefix), branch `main`, plus the extension PAT.
- **Eyeballing popup states without a page for each**: `bun run --cwd
  apps/extension build:dev`, serve `dist/` over HTTP (`python3 -m http.server`
  in it), then open `src/popup/popup.html?state=<name>` — `ready`, `already`,
  `clipping`, `saved`, `updated`, `failed`, `unconfigured`, `pdf`,
  `arxiv-offer`, `arxiv-fetching`, `arxiv-pdf-fetching`, `arxiv-abstract`,
  `github-offer`, `github-fetching`, `github-refused`, `github-retrying`,
  `reading`, `ready-zh`, `ready-raw`, and Remove's `remove-checking`,
  `remove-confirm`, `remove-confirm-untitled`, `removing`, `removed`,
  `remove-gone`, `remove-failed`, `remove-failed-collection`,
  `remove-not-yet`, and Clip taking pictures (ADR 0045): `clip-pictures`,
  `clip-pictures-off`, `reclip-pictures-off`, `capturing`, `capture-stopping`,
  `capture-placing`, `uploading-figures`, `saved-pictures`,
  `saved-pictures-partial`, `saved-pictures-mixed`, `saved-pictures-lost`,
  `saved-pictures-stopped`, `failed-pictures`; add `&lang=zh` for the Chinese
  table. The list lives in
  `src/popup/fixtures.ts`. Production builds strip the branch. Rebuild with
  `build` before packaging. The collections panel has its own set at
  `popup.html?collections=<name>` — `article`, `no-favorites-yet`, `pending`,
  `created`, `saving`, `saved`, `refused`, `failed`, `site`, `not-recorded`,
  `save-unreachable`, `remove-offered`, `remove-confirm`,
  `remove-confirm-untitled`, `removing`, `removed`, `remove-gone`. The panel
  offered under a saved clip (ADR 0037) paints on top of a clip state with
  `&after-clip=<name>` — `popup.html?state=saved&after-clip=ticked` — one of
  `loading`, `failed`, `ready`, `reclip`, `ticked`, `unreadable`, `deferred`.
- **On a Tiro page the popup offers collections, not a clip** (ADR 0029). It
  recognizes the page by the site's `tiro:site` meta and `#tiro-page` island,
  on any domain, and shows a tick-list drawn from the page itself. Ticks queue
  in `chrome.storage.local` (`tiroCollectionQueue`, per vault) and are
  committed as **one** commit when the popup closes or on "Save now"; the
  service worker is the queue's only writer. A Tiro page is never clipped —
  it is a rendering of an article that came from somewhere; clip that source
  page instead. A page whose marker cannot be read is not recognized as one,
  and clips as any page does. A pending count shows on any page while
  something is queued.
  - A save that fails keeps the queue and says why in the next popup; the next
    close or "Save now" retries, and retrying is always safe.
  - An add for an article the vault does not have is **dropped**, with a note
    ("that article is not in your vault") — the marker proves a Tiro site, not
    *your* Tiro site, so every add is checked against the vault first.
  - After a save, the page keeps showing the old membership until the deploy
    finishes (a minute or two). The popup lays what it saved over the page
    until the page agrees, so reopening it shows the truth, not the stale site.
- **Once a clip saves, the popup offers collections under it too** (ADR 0037).
  It reads `collections/` from the vault at that moment — never before the Clip
  click — and shows the same tick-list, favorites first, with a re-clip's
  memberships already ticked. Optional: tick nothing and nothing more is
  written. Ticks queue and flush exactly as on a Tiro page.
  - A collection file that does not parse is left out, and the intro says how
    many; `validate` names it. The read failing outright leaves one line under
    the clip, which is saved regardless — file it from its Tiro page later.
  - GitHub can take a moment to show a file it has just written, so an add for
    an article this machine clipped in the last ten minutes is **kept**, not
    dropped, when the vault does not show it yet; the next close or "Save now"
    sends it. Past ten minutes it is refused like any add for an article the
    vault lacks.
- **What the popup shows** (ADR 0015): a short label beside the wordmark —
  Reading…, Ready, Saved ✓ / Updated ✓, "Saved <date>" for a page clipped
  before from this machine, Failed, Cannot clip, Set up — and the full
  sentence under the card. After a clip, "Open in Tiro →" goes to the
  article's page on the site; that page exists only once the vault workflow
  has processed and deployed the clip, which the hint under the link says.
  "View in vault" is the GitHub file and works immediately.
- **"Clip link to Tiro"** in any link's right-click menu saves that link
  without opening it (ADR 0034): the address goes into the vault's `inbox/`,
  exactly as the iPhone shortcut does it, and the next processing run clips
  the page. The toolbar button shows how it went for a few seconds — ✓ saved,
  a grey ✓ if the article was already there, ! if it could not — with the
  reason as its tooltip. It sends nothing before the disclosure is accepted, so
  a fresh install asks to be opened once first.
- **"Remove"** (ADR 0036) sits at the left of the popup's footer, opposite
  Settings, on a Tiro article page and on a page this machine clipped —
  "Saved \<date\>", or just saved. It first reads the article from the vault,
  and the confirmation card above the footer names the title the *vault* has,
  never the page's: a Tiro page's marker is untrusted. Confirm deletes it in
  one commit; Cancel or Escape backs out.
  Afterwards the popup offers nothing else for that article — reopen it to
  clip the page again. "Not in vault" means there was nothing to remove, and
  both outcomes forget this machine's clip record. "GitHub has not caught up"
  right after a clip is GitHub's read side trailing its write: wait a moment.
- `Alt+Shift+C` (`Option+Shift+C` on macOS) opens the popup. If another
  extension already claimed it, Chrome leaves it unassigned — rebind at
  `chrome://extensions/shortcuts`.
- **An unpacked build does not share synced settings with the store install**,
  because `chrome.storage.sync` is keyed by extension ID and an unpacked ID
  comes from the folder path (see "Installing on another computer"). So a dev
  build always needs its own configuration, and turning sync on in one says
  nothing about the other. Adding the listing's `key` to `manifest.json` would
  pin the two together; that is deliberately not done, because a dev build
  would then be writing the settings every real machine reads.

### The publisher-fetch permissions

Two **optional** host permissions, neither held at install
(`optional_host_permissions` in `manifest.json`):

| Origin | Asked for when | Fetches |
| --- | --- | --- |
| `https://arxiv.org/*` | first clip of an arXiv paper | `arxiv.org/html/<id>`, falling back to `/abs/` |
| `https://raw.githubusercontent.com/*` | first clip of a `github.com` blob page for a `.md` file | the file's bytes (ADR 0023) |

Both are asked for from the Clip flow's own user gesture —
`chrome.permissions.request` refuses without one, which is why an already-granted
popup skips the call rather than making it on open.

- Granted: the page behaves like any other — preview on open, one click.
- Not granted: nothing is fetched. The tab is previewed as usual and a fetch
  button appears beside it, labelled for the publisher.
- Revoking one (`chrome://extensions` → Details → Site access) returns the
  extension to clipping whatever the tab shows — **except on a GitHub blob
  page**, where it does not, because the tab shows GitHub's rendering of the
  file and that would be committed under the file's own slug. There the popup
  refuses and names the raw URL to open instead, which clips with no permission
  at all (ADR 0023, clause 7).

Neither is needed to clip a `.md` served as plain text — `raw.githubusercontent.com`
itself, GitLab, Codeberg, anywhere. The tab already holds the file and
`activeTab` covers reading it; the clipper recognizes the document by shape and
carries the markdown through verbatim.

Being optional is what keeps an update from being disabled pending re-approval;
a required host permission would add an install-time warning and force one.

### Data disclosure and the token

Two decisions worth not relitigating:

- **The popup reads the page when it opens**, not when you click Clip — that is
  what builds the preview. The Web Store requires the disclosure and consent for
  that to live *in the product UI* (a privacy page or store listing explicitly
  does not count), so the popup gates the first extraction behind a one-time
  panel. Acceptance is stored under its own `tiroDisclosure` key, not inside
  `tiroConfig`, because the options page saves a freshly built config object and
  would otherwise wipe it on every Save. If the disclosure ever changes what it
  says about data handling, bump `DISCLOSURE_VERSION` in
  `apps/extension/src/storage.ts` — that re-prompts existing users, which the
  policy also requires. Its history: 2 added the optional arxiv.org fetch, 3
  added opt-in settings sync, which can put the PAT in `chrome.storage.sync`
  for Chrome to replicate, and 4 added the optional raw.githubusercontent.com
  fetch. Each is a new destination, and a new destination is a practice change
  whichever way the separate opt-in is answered. 5 is a different kind of
  bump: collections (ADR 0029) keep a ticked box after the popup closes and
  commit it then, which falsified the promise that closing the popup discards
  everything. No new destination, no new permission — but the number tracks
  what the text promises, so a sentence that stopped being true is a bump even
  when the manifest is unchanged. Do not "correct" it back to 4. 6 is "Clip
  link" (ADR 0034): a link's address now leaves the browser from a context-menu
  click with no popup open — the same destination, but a new way to reach it.
  6 also names the popup's "Remove" (ADR 0036), the one write that deletes: it
  joined 6 rather than bumping to 7 because neither 5 nor 6 had been released,
  so every user who sees 6 sees it with that sentence. Once a version has
  shipped, a change like that is a bump — which is what **7** is: collections
  offered under a clip (ADR 0037) put collection writes on ordinary pages,
  where 6, already released, said they happen only on a Tiro site. 7 also names
  the pictures of parts of the page that Clip takes (ADR 0039, reworded for ADR
  0045 to "Clip to vault" first scrolls…, unless the reader unticks "Save
  figures as pictures"): it joined 7 because 7 had not been released, the
  reasoning that put Remove in 6. 8 is "Add missing lead" (ADR 0053), after 7
  had shipped. 9 is "Save as site" (ADR 0055): a picture of the whole window,
  not of a figure, and a note the reader types that the vault's processor
  then sends to the model provider — after 8 had shipped. The comment above
  `DISCLOSURE_VERSION` is the full record.
  Both language
  tables have to say so — a test in `test/i18n.test.ts` asserts that every host
  named in the disclosure is named in both, because an edit once landed in the
  English copy and silently missed the Chinese one that this extension actually
  shows.
- **The "already clipped" state is local-only by design.** The popup keeps a
  record of successful clips (`tiroClipHistory` in `chrome.storage.local`,
  `owner/repo#branch::slug` → timestamp, capped at 500 — scoped so a vault
  change cannot surface another vault's clips) and checks it on open: a match
  makes the status read "Already clipped \<date\> — clipping again updates
  it." with a "Re-clip to vault" button. It deliberately does *not* ask GitHub,
  because
  the disclosure promises nothing is sent before the Clip click. The state is
  therefore blind to clips made on other machines; the clip flow itself still
  checks GitHub and reports "Updated existing clip." Remove from Tiro
  forgets the article's entry once the vault confirms it is gone; another
  machine's record goes on saying "Saved" until its own Remove says "not in
  vault". Clearing the record (remove the key, or reinstall) only costs the
  already-clipped statuses — and the Remove offered beside them. It
  stays in `chrome.storage.local` even with settings sync on — see the cap
  below.
- **UI language follows the browser, overridable in Settings.** Chrome's
  `_locales` system cannot honor a per-extension override, so the extension
  ships its own en/zh message tables (`apps/extension/src/i18n.ts`). The
  choice lives under its own `tiroLanguage` key (same wipe-on-Save rationale
  as `tiroDisclosure`) and defaults to `auto` — the browser's UI language. It
  travels with settings sync when that is on; `tiroDisclosure` does not.
- **The PAT is stored in plaintext, in `chrome.storage.local` by default.**
  `storage.session` is cleared on every browser restart, which would mean
  re-pasting the token daily; and any key the extension could use to encrypt it
  is reachable by anything that has already compromised the profile. The real
  control is the token itself: fine-grained, one repository, Contents RW,
  revocable in seconds. That trade is disclosed on the privacy page rather than
  hidden.
- **Settings sync is opt-in and off by default** (ADR 0022). Switching it on in
  the options page moves `tiroConfig`, `tiroLanguage` and
  `tiroCapturePictures` (the popup's "Save figures as pictures" box, ADR 0045,
  the one synced key the popup writes) into `chrome.storage.sync`, so a machine signed into the same Chrome profile
  configures itself — the `tiroSyncEnabled` flag lives in the synced area too,
  which is what makes the second machine zero-setup rather than one checkbox.
  `local` is mirrored three ways — writes go to both areas, a read records what
  it took from `sync`, and the service worker mirrors synced changes as Chrome
  delivers them — so switching sync back off leaves every machine holding the
  most recent settings **it has observed**, not just the machine that switched
  it. Observed, not current: Chrome syncs state rather than an event log, so a
  machine closed or offline while the settings last changed keeps the older
  copy, and one that has seen no change and never read since sync was enabled
  falls back to defaults. That clearing is the point of switching it off — it
  takes the token back off Google's servers — and whichever machine sees the
  switch go off clears anything a late write put back. ADR 0022 has the exact
  limits, including the cross-machine write race the clearing narrows rather
  than closes. Two keys never sync — `tiroClipHistory` because one key of
  up to 500 entries (~35-50 KB) exceeds sync's 8,192-byte per-item cap, and
  `tiroDisclosure` because consent to read pages belongs to an install, not an
  account.

### Capturing interactive figures

A figure a page draws with its own script — a canvas filled once it scrolls
into view — clips as one line, `[Interactive figure](page): description`, with
its caption beneath (ADR 0039). So does a chart drawn as `<svg>`, in a
`<figure>` or in a box of its own, with its title, legend and tooltip left out
and the sentences around it kept as its caption (ADR 0044).

**On such a page, Clip takes the pictures before it commits** (ADR 0045):

- The button says how many: "Clip to vault with 3 pictures".
- A ticked box above it, "Save figures as pictures", is the opt-out.
  Unticked, Clip commits links. The choice is remembered, and it follows the
  reader across machines when settings sync is on.

Pressing Clip:

1. Scrolls the tab to each figure and waits about two seconds for it to draw
   and settle. The popup says "Taking picture 2 of 3 — keep this popup open…".
2. Takes the visible tab, crops it to the figure, and re-clips the page with
   the pictures in.
3. Puts the scroll back.
4. Commits `index.md` and the pictures (`assets/<12 hex>.webp`) as one commit.

Once saved, the popup shows the pictures and one sentence on what came of the
figures. "Stop and clip" ends the capture after the picture under way, and
commits what was taken.

**A figure stays a link** for one of these reasons, which the saved note gives
with its remedy:

- it is taller or wider than the window;
- something is on top of it (a sticky header, a cookie banner);
- nothing is drawn in it yet;
- it keeps moving while it is taken;
- the page changed under the capture (navigated, reloaded, re-rendered it);
- it would push the clip past 20 MB.

A chart in a closed tab is a link as well, and is not counted on the button:
it is not on screen to take (ADR 0059). To have its picture, open that tab
before pressing Clip. The tab it replaces is then the one that is a link.

**Keep the popup open until it is saved.** The pictures, and the clip, live
in the popup until the commit. Closing it mid-capture saves nothing, and a
click on the page it is scrolling closes it. The page's watchdog puts the
scroll back within eight seconds, and the next popup clips normally. The
toolbar button of that tab shows a red "!" — its tooltip says the clip was
lost, or, if the popup went while committing, that it may have been — until
Tiro is next opened on that tab.

**A failed commit keeps the pictures.** Pressing Clip again commits them
without scrolling the page a second time.

**A re-clip takes the pictures again by default.** An unticked re-clip goes
back to links, and the popup says so before it does; the next processing run
prunes the old files. A larger window captures larger figures: a figure too
tall for the screen fits once the window is taller.

The capture runs only in a browser, so the sweep cannot check it. The manual
pass after changing it:

1. Clip the glinscott article (29 figures, about a minute).
2. Check that the scroll comes back, the vault gets one commit, the processed
   article keeps its `assets/*.webp`, and the site shows them as figures
   linking to the page.
3. Clip again and press "Stop and clip" mid-way.
4. Clip again and click the page mid-way. Nothing should be saved, and the
   next popup should clip normally.

### Saving a site

A page that is a tool rather than an article — an interactive map, a
visualization, an app — is kept as a **site** (ADR 0055): a picture of what the
window showed, the page's title and description, and a note. It lives at
`sites/<slug>/`, beside rather than over an article of the same page, so a page
can be both; the Tiro site lists sites at `/sites/`.

- **"Save as site"** sits beside Clip. Pressing it takes the picture first,
  then asks the vault whether the page is already a site — a note written then
  is offered again — and opens a form: the picture, the title, the note box.
  Save commits `index.md` and `assets/<12 hex>.webp` as one commit, then
  offers the collections and Remove for the site.
- **A thin page puts it first.** Under 500 characters of readable text
  (`THIN_PAGE_CHARS`, also `fetch.min_chars`' default), the popup says the page
  may be an app, a map or a tool, and Save as site leads; a page with nothing to
  clip offers it instead of a dead end. Readable text is what the Markdown
  parser finds a reader reading (`readableText` in `@tiro/shared`): code and the
  text inside raw HTML count; pictures, addresses, tags and comments don't.
  Only the clip's first 16 KB is judged, so the popup never waits on a long
  page; a page whose opening is all pictures gets Save as site first, whatever
  text follows, and Clip is one click away.
- **The picture is the window.** Size the window, scroll to the view worth
  keeping and close a cookie banner first. A page caught before it drew is
  refused as blank — wait and try again. Anything the window shows is in the
  picture, an account name included.
- **The address is kept exactly.** The site is filed under the normalized URL;
  the address the tab showed — a map's `#view` included — is
  `tiro.source_url`, and "打开网站" goes there. A tab that has gone to another
  page since the popup read it, or while the picture was being taken — a
  redirect, an app's own navigation — is refused rather than saved with the
  first page's title and text: reopen Tiro.
- **Re-saving** replaces the picture and the note with what the form holds;
  `unlisted` carries over. The processor prunes the old picture, and a
  collection cover that named it moves to the new one in the save's commit.
- **The introduction** is written by the next processing run (one call, sites
  before articles), from the title, the description, the note and the page's
  text — never from the picture. The site shows the description until then.
- **Removing** works on the site's Tiro page and right after saving; on the
  page itself, Remove still means the article.

The live vault's `process.yml` (and `.janus/process.yml` on a Janus host) must
list `sites/**` among its paths, or a saved site waits for the daily run —
`vault-template/` does not propagate; copy them in by hand.

The capture runs only in a browser. The manual pass after changing it:

1. On a page with a canvas and little text, check the popup leads with Save
   as site, take the picture, add a note, save: one commit, `index.md` and the
   picture.
2. Process locally, build the site: the card on `/sites/`, the page, the tag
   pages listing it.
3. Save it again: the note comes back, the button reads "Update site".
4. From `/sites/<slug>/`, tick a collection, then Remove: only `sites/<slug>/`
   and its entries go.

### Installing on another computer

Two routes. **The store is the normal one**, because it auto-updates — a machine
installed that way never quietly drifts a release behind.

1. Open the [listing](https://chromewebstore.google.com/detail/tiro-clipper/nafagcbjjhifjekjahhcobhekgokgfbm)
   and **Add to Chrome**. The item is unlisted, so the link is the only way in;
   searching the store will not find it.
2. Open the extension's Settings and fill in owner, repository, branch, and a
   PAT, then hit **Test connection**. It also says when that PAT expires —
   note the date.

**Unpacked** is for a build that is not released yet — a branch under test, or a
fix wanted on one machine before a version is cut. No clone or toolchain needed:
every release publishes a zip (before 0.19.0, every `ext-v*` tag did).

1. Download `tiro-clipper-<version>.zip` from the repo's Releases page.
2. Unzip it into a **permanent** folder (e.g. `~/Applications/tiro-clipper`).
   Chrome reads an unpacked extension from that path forever — moving or
   deleting the folder breaks the install.
3. `chrome://extensions` → enable **Developer mode** → **Load unpacked** →
   pick that folder.
4. Configure it as above.

**Never both on one machine.** Two installs clip the same page twice, and the
second write races the first over the same path. Remove the unpacked copy before
installing from the store.

Two things follow from how the extension stores its config (see
`apps/extension/src/storage.ts`):

- **Settings do not sync between machines unless you turn sync on.** By default
  each install is configured by hand. Ticking **Sync settings across my
  devices** in the options page puts the owner, repository, branch, token and
  language in `chrome.storage.sync`, and any machine on the same Chrome profile
  picks them up with nothing typed. The cost is stated plainly in ADR 0022: the
  token goes to Google's servers and onto every machine on the profile, and one
  shared token means one revocation breaks all of them. Untick it to copy the
  settings back down and clear them from sync.
- **With sync off, mint a separate fine-grained PAT per machine** (`tiro-vault`,
  Contents: Read and write) so a lost laptop can be revoked without breaking the
  other. This is the reason to leave sync off; turning it on trades it away
  knowingly.

An unpacked extension's ID is derived from its folder path, so it differs per
machine; a store install carries the one permanent ID everywhere. **One thing
does depend on that:** `chrome.storage.sync` is namespaced per extension ID, so
settings sync only ever joins installs that share one. Two store installs do. An
unpacked build and a store install do not — with Chrome Sync working perfectly
the unpacked one reads an empty synced area and has to be configured by hand —
and two unpacked copies should be assumed not to either, since the paths differ.
Nothing else does: no OAuth redirect, no `externally_connectable`, so otherwise
the ID matters only when reading `chrome://extensions` to tell two installs
apart.

#### When the second machine's settings stay empty

Sync is on, the first machine is configured, the second one's Settings page is
blank. Almost always this is Chrome not carrying extension data to that profile
rather than anything in Tiro. Check in this order; the first question is both
the cheapest and the most decisive.

1. **Was "Sync settings across my devices" already ticked the first time you
   opened Settings there?** `tiroSyncEnabled` lives in the synced area
   precisely so it travels, so a box that arrives *unticked* proves nothing
   synced at all — stop here and look at Chrome, not at the settings. Ask this
   first because ticking the box destroys the evidence.
2. **`chrome://settings/syncSetup` on the empty machine** — signed in, sync
   actually running, and **Extensions** among the types under "Manage what you
   sync → Customize".
3. **Sync paused.** A "Verify it's you" prompt or an unentered passphrase
   leaves sync looking on while it carries nothing.
4. **A managed profile.** `chrome://policy` → `SyncDisabled`, and
   `SyncTypesListDisabled` (an entry covering extensions removes exactly this
   datatype). A work or school profile commonly sets one, and Chrome then
   degrades `chrome.storage.sync` to a private local-only area **silently** —
   no error, nothing an extension can detect. This was the answer the one time
   it came up.
5. **The same extension ID on both** (`chrome://extensions`, Developer mode
   shows it) — see the paragraph above. An unpacked build never shares with a
   store install.
6. **0.14.0 or later on both.** Settings sync does not exist before it.

To see what sync actually holds: `chrome://extensions` → Details → Inspect
views: **service worker** → `await chrome.storage.sync.get(null)`. That prints
the token, so do it on your own screen.

**Two things not to do on the empty machine** — both make it worse, and both
are one click away:

- **Do not press Save.** With the flag set, Save publishes the form to the
  synced area, and every other machine's worker mirrors that down into its own
  local copy: the mirror that exists so no machine is left without settings is
  what spreads the emptiness, and no copy survives. 0.15.0 refuses a
  configuration that cannot clip; 0.14.0 does not.
- **Do not untick the box.** Disabling calls `chrome.storage.sync.remove` on
  the synced keys, which withdraws the shared copy for the whole profile while
  copying down only what *this* machine can see — nothing. Other machines keep
  whatever they last observed; one that has never read is left with defaults.

Instead: fix Chrome Sync on the second machine, reopen Settings, and confirm
the box is now ticked with the fields filled. If the policy is not yours to
change, leave sync on where it works, leave the box **unticked** on the managed
machine, and configure that one by hand with **its own** fine-grained PAT —
which is the per-machine-token recommendation above, now applying to one
machine rather than none.

#### Clearing an empty config out of the synced area

A different fault with the same symptom, and the giveaway is that it is only
ever the **freshly installed** machines that come up empty while every
configured one is fine. Versions before 0.15.0 let an empty Save reach the
synced area; from 0.15.0 nothing publishes one, but a machine still on the
older build can, and a value already sitting there is not cleaned up on its
own. Configured machines never notice — they keep their own copy by design —
so the profile can stay in this state indefinitely while only new machines
suffer.

Confirm it from a configured machine: `chrome://extensions` → Details →
Inspect views: **service worker** → `await chrome.storage.sync.get(null)`. An
empty or partial `tiroConfig` there, while that machine's Settings page shows
the right values, is this.

**Opening Settings on a machine whose settings are correct clears it** — from
0.15.0 that page republishes its own config over a synced one that cannot
clip, and says so when it does. That is the whole procedure; the two below
are for a machine still on an older build, or if you want to force it:

- press **Save** — the write replaces the synced copy; or
- untick **Sync settings across my devices**, then tick it again. Unticking
  keeps the better of the two copies, so nothing is lost, and re-ticking
  republishes the good one.

Then reopen Settings on the fresh machine. The repair only runs when someone
opens Settings, so a profile nobody visits stays poisoned — which is why the
symptom is worth recognising rather than waiting out. Upgrading every machine
on the profile past 0.15.0 stops it recurring.

### Sweeping the corpus for clip damage

A clipper failure is silent by construction: an image Readability deleted leaves
nothing behind to notice, so nothing in the vault records that it is missing.
Two of the three articles that lost every image to `MEDIA-DROP` had been live
for a week. The sweep asks the only question that finds those — clip the page
again and compare.

```sh
# Which articles would gain from a re-clip? (the usual one)
bun run --cwd apps/extension sweep -- --vault ../../../tiro-vault

# Did my clipper change break anything on the corpus?
bun run --cwd apps/extension sweep -- --vault ../../../tiro-vault --baseline main

# One article, by slug fragment
bun run --cwd apps/extension sweep -- --vault ../../../tiro-vault --only apple
```

Everything lives under `apps/extension/.sweep-cache/` (gitignored), in two
directories that are deliberately separate. `pages/` holds the fetched HTML, so
the first run costs one request per article and later runs cost none — which is
also what makes a `--baseline` comparison compare the *clipper* rather than
whatever the sites served that minute. **Delete `pages/` to refresh; leave
`baselines/` alone.** `baselines/` holds git worktrees, and deleting a
registered worktree's directory by hand leaves git refusing to re-create it at
that path (the sweep runs `git worktree prune` first to recover from exactly
that, but `git worktree remove` is the tidy way). Worktrees are named by the
resolved commit, never by the ref, so a `--baseline main` run after `main` moves
checks out the new commit instead of silently reusing the old one.

#### Backfilling fence languages

`--fill-languages` is the third mode. It and `--recanonicalize` (see **Slug
migrations** above) are the two that write to the vault.
It re-clips each page and copies the fence languages today's clipper recovers
onto the bare fences already committed — which is how a clip taken before the
language chain existed gets its labels without a re-clip (ADR 0012).

```sh
# What would it label? (reports only)
bun run --cwd apps/extension sweep -- --vault ../../../tiro-vault --fill-languages

# Apply it
bun run --cwd apps/extension sweep -- --vault ../../../tiro-vault --fill-languages --write
```

Read the report before passing `--write`, and commit the vault separately from
anything else so the diff stays reviewable. Lines beginning `!` are fences left
bare because the page's declared language and the site's inference disagree —
pages do get this wrong, and `claude.com/blog` mislabelled 4 of its own 13
blocks. Judge those by hand; writing one in makes it permanent. The edit touches nothing but each
fence's opening line, and it rewrites `index.md` and `zh.md` together — a
language in one file alone breaks the byte-identity `checkAlignment` requires of
code blocks, which drops the article out of side-by-side rendering silently. An
article whose two files do not correspond is refused rather than half edited,
and an article with no `zh.md` has only its `index.md` written. Both files go
through a temporary and a rename, so an interrupted run leaves the article as it
was rather than half-labelled.

It does not touch `tiro.processed_at`, so nothing becomes pending and the
processor will not re-run. `.tiro-zh-cache.json` is keyed by content hash but
holds no verbatim blocks, so relabelling a fence orphans nothing.

#### Recovering lost article leads

Clips taken before ADR 0052 lost the header a page sets beside its body: the
dek, and the lead picture with its caption. Three repairs add them without a
re-clip, all through `mergeLead` (ADR 0053). Each inserts only the missing
parts at the top of the body, leaves the rest byte for byte, and swaps
`tiro.processed_at` for `tiro.refresh: translation`. The next processing run
then downloads the picture and translates the new blocks, and keeps the
summary, tags and titles. **Never pass `--force` for these**: it discards the
checkpoints and re-summarizes.

```sh
# From saved pages: report, then apply
bun run --cwd apps/extension sweep -- --vault ../../../tiro-vault --fill-leads --pages <dir>
bun run --cwd apps/extension sweep -- --vault ../../../tiro-vault --fill-leads --pages <dir> --write

# The Atlantic's deks, from their stored excerpts (gated on the saved pages)
bun run --cwd apps/extension sweep -- --vault ../../../tiro-vault \
  --dek-from-excerpt www.theatlantic.com --pages <dir> \
  --skip-url 'theatlantic\.com/(past|ideastour)/|theatlantic\.com/(?!magazine/)[a-z-]+/archive/(19[0-9][0-9]|20(0[0-9]|1[0-2]))/'
```

- **`--pages <dir>`** reads `<slug>.html` beside a `<slug>.html.url` stamp,
  and never fetches or writes. The stamp is the article's address, or a
  Wayback capture of it (`<ts> <url>`, or `https://web.archive.org/web/<ts>id_/<url>`).
  The Wayback CDX API finds the latest good capture:
  `https://web.archive.org/cdx/search/cdx?url=<url>&filter=statuscode:200&fl=timestamp&limit=-1`.
  Without `--pages`, `--fill-leads` uses the cache and fetches what is
  missing, like every other mode. Keep archived pages out of `.sweep-cache/`,
  so a regression run never compares one without saying so.
- **`refused — the page no longer begins where the article does`** means the
  saved page is another version (an edit, a paywall stub, an old capture).
  Nothing is written; "Add missing lead" in the browser is the fallback.
- **`(no translation checkpoint: translated in full)`** means the article will
  cost a whole translation, not one block.
- **`--dek-from-excerpt` refuses the whole run** unless every saved page of the
  host, bar those `--skip-url` names, shows its excerpt. The pattern above
  leaves out the 2011–2012 blog-era sections, whose dek box is empty, and the
  legacy `/past/` and `/ideastour/` pages. Run `--fill-leads` first so pages
  that have a picture get it under their dek; the order does not matter for
  correctness, since `mergeLead` never adds a part twice.
- **Commit the vault separately**, then let processing run. Between the commit
  and that run, the site shows a repaired article stacked rather than side by
  side.

For a page only the browser can see (most Atlantic lead pictures), open it,
open the popup, and press **Add missing lead**. It is offered only on a page
this machine clipped, when the clip recovered a lead.

Read the output as a prompt for judgement, not a verdict:

- **A positive delta is a re-clip candidate**, and worth confirming is caused by
  a fix rather than by the page having changed since it was clipped. Run again
  with `--baseline <the ref that shipped the fix>` to separate them.
- **A negative delta needs a look before acting.** Both that the first run found
  were fine: one article's four "lost" images are commenter avatars, and the
  other is a pre-existing extraction gap both clipper versions share. Two clips
  differing is not the same as the newer one being wrong.
- **A `title "…" → "…"` part is a title the clipper now reads differently**
  (ADR 0042). Both modes compare titles as well as bodies; in the advisor, the
  committed title is what a re-clip would overwrite, a hand-edited one
  included. A title-only change needs no re-clip — retitle the article in place
  (see **Backfilling translated titles**). A page too thin to compare still has
  its title compared under `--baseline`, where both sides read the same HTML,
  and a difference there is reported with `(body too thin to compare)`.
- **`?` lines are the sweep's own blind spots**, not findings. Fetch failures,
  and pages that clip to almost nothing because they build their article in
  JavaScript (`--min-chars`, default 500). Every article failing exits non-zero;
  some failing does not, because that is a fact about those articles.

Refreshing `pages/` is not free: several sites in the corpus answer a second
cold run with 403 or 429, so a refresh can leave you with fewer readable
articles than you started with. Refresh when you mean to re-measure against
today's web, not as routine hygiene.

#### What it cannot see

Three limits, each of which can make a result *wrong* rather than merely
incomplete. A sweep that is quietly unsound is worse than no sweep.

1. **It reads raw HTML; the extension reads Chrome's rendered DOM.** A page that
   builds its article in JavaScript arrives as a shell — four articles in the
   current corpus do — and lazy-loaded images resolve in a browser and not here.
   Those are flagged, but the flag is a heuristic on length. Only a headless
   browser fixes this properly, and that is a different tool. A figure the
   page draws with script is the exception that agrees: the empty shell seen
   here and the drawn canvas the extension sees become the same
   `[Interactive figure](…)` block, so a diff there is real. A chart a script
   mounts into an empty box is not: GitHub's blog charts are an empty `<div>`
   here and a described chart in the tab, so the sweep never reports them
   (ADR 0044).

   The parser is not a browser's, either. happy-dom gets wrong two shapes
   that Chrome repairs:
   - A stray `<!DOCTYPE>`, `<html>` or `<body>` inside the body, which
     GitHub's blog posts carry: it closes the page early, and the rest
     arrives flattened or lost.
   - Anything after a `<style>` inside an `<svg>`, which is dropped.

   On such a page the sweep reports on a document no reader saw. GitHub's
   footer leak was hidden that way: a clean result here, a leak in every
   browser clip.
2. **`--baseline` resolves dependencies from the working tree.** The worktree
   holds source, not `node_modules`, so both sides import today's Readability
   and Turndown. That is what you want when judging your own change and exactly
   wrong when judging a dependency bump, which would read as byte-identical. The
   run warns when the baseline's `bun.lock` differs; believe the warning.
   The shell heuristic is suspended in `--baseline` mode unless *both* sides are
   thin — when the baseline reads a page fine and the working tree gets nothing
   from it, that is the worst regression the clipper can have, not a shell.
3. **The corpus contains the shapes it contains.** Every guard in
   `unwrapMediaWrappers` exists for a failure this sweep reports as
   byte-identical, because no vault page wraps a lone figure in a sidebar. It
   finds corpus regressions; a green sweep is not a safety argument, and
   adversarial shapes belong in that repair's test under
   `packages/clip/test/dom/`.

### Backfilling translated titles

`title_zh` arrived after most of the vault was already processed (ADR 0016), so
those articles show their original title in the library and the reader until it
is filled in. `backfill-titles` fills it: one small LLM call per article, from
the title and the article's already-written Chinese summary — the summary is
handed over as terminology context so a backfilled title agrees with the text it
renders above, which is what the pipeline gets for free by writing both in one
call.

Not `--force` over the vault. Only 12 of the 39 translated articles still hold a
`.tiro-zh-cache.json`, so a forced run re-translates 27 whole bodies and
re-downloads every image, across hours of workflow runs, to add one line each.

```sh
# What would it spend? (no LLM calls, no writes)
bun run packages/processor/src/cli.ts backfill-titles --vault ../tiro-vault --dry-run

# One article first, then read the diff in the vault
TIRO_LLM_API_KEY=… bun run packages/processor/src/cli.ts backfill-titles \
  --vault ../tiro-vault --slug 12factor-net-93566134

# The rest (--limit <n> to go in batches)
TIRO_LLM_API_KEY=… bun run packages/processor/src/cli.ts backfill-titles --vault ../tiro-vault
```

The single-article run first is the point of the sequence: `stringifyArticle`
re-serializes the whole file, so any unrelated churn shows up in that one diff
before 38 more follow. Expect exactly one added line.

It skips Chinese originals, articles still pending (`run` does those better — it
has the body), and articles that already have a title unless `--force` is
passed. That last skip is what makes it resumable: `title_zh` is its own
progress marker, so an interrupted run is continued by running it again, and
there is no checkpoint to clean up. It stops itself at `processing.run_budget_ms`
and after three consecutive failures, naming what is left; failures exit
non-zero, because an article silently keeping no title is the one thing nothing
else would report.

It writes only `title_zh` — never `tiro.processed_at` — so nothing becomes
pending and the processor has nothing to redo. Commit and push the vault: the
push redeploys, the same way a slug migration does (ADR 0032).

One gotcha it shares with `summary`: a hand-fixed `title_zh` is not durable.
Both forced paths overwrite it, and they differ in what else they touch —
`backfill-titles --force` rewrites the title and nothing else, while a forced
*processing* run (`run --force`, or the workflow with `force: true`) re-rolls the
summary and the tags alongside it.

#### Retitling an article in place

When `title` is the only thing wrong — a clipper fix changed which headline a
page is filed under (ADR 0042), or the publisher retitled the piece — edit
`title:` in the article's `index.md`, then translate the new one:

```sh
TIRO_LLM_API_KEY=… bun run packages/processor/src/cli.ts backfill-titles \
  --vault ../tiro-vault --slug <slug> --force
```

`--force` is what replaces the `title_zh` already there, and `--slug` is what
keeps it to this article: without it, `--force` re-translates every title in
the vault. A re-clip would fix the title too, at the price of reprocessing the
whole article — a new summary and new tags for one changed line. The Atlantic
cannot be swept, since it refuses the sweep's fetch, so its titles were measured
in Chrome: the page's `<h1>` against its `og:title` and JSON-LD.

An X Article filed before ADR 0043 is re-clipped rather than retitled, since
its body lost every heading and link too. Only the owner can re-clip one, in
Chrome while logged in to X.

### Measuring the vault's tags

`tags` reads every article and reports what its tags look like (ADR 0033, ADR
0035): how many distinct tags there are, how many only one article carries,
what the next run would offer the model as its vocabulary, and the tags that
are *undecided* (lowercase English no alias spells yet, most carried first),
spelled more than one way (`Git/git`), not in canonical form, or used in both
singular and plural. No model, no writes — safe on the live clone at any time.

```sh
bun run packages/processor/src/cli.ts tags --vault ../tiro-vault
```

Read it for what to alias; each is a line under `tags.aliases` in `tiro.yml`,
applied from the next run on:

- **An undecided tag** gets its spelling: a translation
  (`reinforcement learning: 强化学习`), a respelling (`git: Git`), or itself
  where lowercase is right (`npm: npm`). Those two or more articles carry are
  the ones `retag` waits for.
- **A tag spelled more than one way** gets the one the vault should use.
- **A singular and plural pair** (`ai agent/ai agents`), or two names for one
  thing, gets merged into one.

### Retagging the vault

Articles processed before ADR 0035 keep the tags they were given — mostly
lowercase English, some Chinese, mostly one-offs — until they are reprocessed.
`retag` puts them in the vault's form without touching anything else: it
rewrites only `tags` and never touches `processed_at`, so nothing is re-queued.
Per article:

- **Respelled, with no call,** when the aliases alone make its tags three to
  six, none in kana or hangul and none undecided.
- **Asked, otherwise:** one small JSON-mode call from its Chinese title and
  summary, with the originals beside them for exact names and its respelled
  tags as the topics to keep — translated, respelled or merged, not pruned.
  The reply is held to the run's policy except the cap on new tags, since
  every translated tag is new by spelling; a reply with fewer than three
  usable tags fails and the old ones stay.

Not `--force` over the vault: that re-translates whole bodies and re-downloads
every image to change one line.

**Aliases first — `retag` enforces it.** While any undecided tag (see the tags
report) is carried by two or more articles, a real run refuses to start and
lists them, exit 2: those are the vault's recurring topics, and retagged
against a vocabulary without them, each article would coin its own translation
of each. Give every one an alias — a translation, a respelling such as
`git: Git`, or `npm: npm` for a name that is lowercase on purpose — and the
refusal lifts. The same order is why the alias table can only land after the
code that reads it: an older processor drops every Chinese target.

```sh
# Baseline, then the undecided tags to alias (no LLM calls, no writes)
bun run packages/processor/src/cli.ts tags --vault ../tiro-vault
bun run packages/processor/src/cli.ts retag --vault ../tiro-vault --dry-run

# After the aliases are in config/tiro.yml: a few first, then read the diff
TIRO_LLM_API_KEY=… bun run packages/processor/src/cli.ts retag --vault ../tiro-vault --slug <slug>

# The rest, then measure again, and once more — a second run asks about none
TIRO_LLM_API_KEY=… bun run packages/processor/src/cli.ts retag --vault ../tiro-vault
bun run packages/processor/src/cli.ts tags --vault ../tiro-vault
```

- **Run it from `main`**, after the change that brought it has merged — a
  command run from an unmerged branch writes to the live vault all the same.
- It skips pending articles (`run` tags those, from the body) and articles
  already in the vault's form. That skip is what makes it resumable — run it
  again to continue, and a finished vault asks nothing — and `--force` asks
  about every processed article. What a re-run does ask about again is a tag
  the model left in lowercase English: undecided until an alias spells it.
- The vocabulary is built once, before the first call, from the whole vault,
  so every article in a run is offered the same list.
- **Expect the diff to be tag lines.** Articles last written by something other
  than the pipeline may also have `processed_at` and `processor_version` swap
  places in their `tiro:` block — the serializer's own order, applied once.
- It stops after three failures in a row and at `processing.run_budget_ms`;
  failures exit non-zero and keep the article's old tags. Commit and push the
  vault — the alias table and the articles in one push: the push redeploys
  (ADR 0032), and translated tags move their pages (`/tags/强化学习/`), the old
  URLs no longer served.

### Cutting a release

One version covers the whole repo: site, processor and clipper (ADR 0056).
`apps/extension/manifest.json` holds the only version string, and a
`v<version>` tag publishes one GitHub Release, `Tiro <version>`, carrying
`tiro-clipper-<version>.zip` as its only asset and the version's
`CHANGELOG.md` section as its notes. The `ext-v*` tags and `Tiro Clipper`
releases before 0.19.0 are the clipper's old separate line, kept because clips
name them.

1. **One `chore: release X.Y.Z` commit** bumps the manifest's `version` and
   rolls `CHANGELOG.md`: insert `## [X.Y.Z] - <date>` directly under
   `## [Unreleased]`, so everything accumulated there becomes the new section
   and `[Unreleased]` is left empty, then at the foot of the file repoint
   `[Unreleased]` to `compare/vX.Y.Z...HEAD` and add
   `[X.Y.Z]: …/compare/v<prev>...vX.Y.Z`. The reasoning for the bump goes in
   the commit body.

   **Patch** for a narrow fix anywhere — a per-site clip fix that leaves
   output unchanged for most pages, a site or processor fix — and **minor** for
   a new capability or a batch of them. The number is what
   `tiro.clipper_version` stamps into every article, so it is how a later audit
   identifies which clips predate a given fix; a version that moves for reasons
   other than what changed makes that question harder to answer. A release
   that changed only the site or the processor still moves it, with clipper
   code identical to the last; `tiro.clipper_commit` and this file are what say
   whether the clipper changed.

   A build with git available also records `tiro.clipper_commit` — `git
   describe --tags --always --dirty --match 'v[0-9]*'`, run by the Vite build —
   so provenance does not depend on remembering to bump. Use it when the
   version cannot answer the question: an unpacked build reports the release it
   is *near*, and a minor that batched several fixes cannot say which of them a
   clip predates. Clips from builds before 0.19.0 read `ext-v…`, from the old
   line; both forms name a commit. The field is absent entirely from a build
   with no git to ask (a source zip, a checkout without history), which is why
   it is optional. It names the build that produced the **body**: clipper.js's
   own stamp for a page clip, and the popup's for a body the popup fetched (an
   arXiv full text, a GitHub markdown file) or the options page converted (a
   local PDF). Each is a separate file Chrome loads separately, and only the
   body's producer answers "does this clip have the fix". Clips from builds
   before ext-v0.16.0's successor record the popup's stamp whatever wrote the
   body.

   To ask whether a clip contains a given fix, **strip any `-dirty` suffix
   first** — git rejects the full description as a revision:

   ```sh
   commit=${recorded%-dirty}
   git merge-base --is-ancestor <fix-commit> "$commit" && echo "has the fix"
   ```

   A `-dirty` suffix means the build came from a modified tree, so it records
   *the commit the build was based on, plus the fact that it differed* — not
   the build itself. Two different dirty builds off the same commit record the
   same value, so it narrows an investigation rather than settling it; only the
   artifact or the diff identifies such a build exactly. Expect this on
   anything loaded unpacked.
2. Push `main` and wait for CI to pass. The push also deploys the site, which is
   the site's release; the tag adds nothing to it.
3. Optionally, dry-run the workflow: `gh workflow run release.yml --ref main`
   builds, checks and writes the notes as a tag would, and uploads the zip as a
   workflow artifact without publishing anything.
4. Tag `vX.Y.Z` on the release commit and push the tag. "Release" builds the
   clipper, checks the tag against the manifest and `CHANGELOG.md` against the
   version, zips `dist/` with `manifest.json` at the archive root, and
   publishes the release with the zip attached.

A tag that disagrees with the manifest, or a version with no `CHANGELOG.md`
section, fails the run before publishing anything; a dry run only warns about
the section. Tag only after CI is green on the commit: the zip is the artifact
the manual pass tests and the Web Store gets, and its stamp comes from the tag
at build time, so no correctly stamped build exists before the tag does.
`bun run --cwd apps/extension package` produces the same zip locally, but
stamped with whatever tag is nearest when it runs.

Verify with `gh release list`: the new `Tiro X.Y.Z` should be `Latest`. Unzip
its asset and check that `manifest.json` reads `X.Y.Z` and that clipper.js, the
popup and the options page carry exactly `vX.Y.Z` as their stamp.

### Chrome Web Store

Published **unlisted**: installable from the link, invisible in search. That
buys auto-updates, a stable extension ID, and no Developer-mode banner — worth
the $5 one-time registration for a tool installed on more than one machine.

- **Listing**: <https://chromewebstore.google.com/detail/tiro-clipper/nafagcbjjhifjekjahhcobhekgokgfbm>
- **Extension ID**: `nafagcbjjhifjekjahhcobhekgokgfbm`, permanent and assigned by
  Google. Unrelated to the ID an unpacked install gets.

Copy that link by hand rather than from the dashboard's address bar, which
appends `?authuser=N` (tied to whichever Google account was signed in) and
`&hl=…` (pins the page to one language). Neither belongs in a link you keep.

Everything the dashboard asks for is drafted in
`apps/extension/store/listing.md` (description, single-purpose statement,
per-permission justifications, data-use declarations) with the images and their
regeneration steps in `apps/extension/store/README.md`. Keep that file honest:
a listing that disagrees with the manifest is how a review gets rejected.

The privacy policy Google requires — the extension handles a GitHub token, which
counts as authentication information — is a page on the site,
<https://tiro.ainaive.com/privacy/> (`apps/site/src/pages/privacy.astro`). It
must stay reachable for as long as the item is published.

**Publishing an update**: cut a release as above, then upload that same zip in
the dashboard as a new version. The manifest version is what triggers client
updates, so it must be higher than the published one — the tag guard in the
release workflow is what keeps that number trustworthy. It need not be the next
one, so a release whose clipper did not change — a site or processor fix —
needs no upload: skip it rather than spend a review on a package that clips
exactly as the last one did.

On a machine that installs from the store, **remove the unpacked copy** —
otherwise two copies of the extension are clipping. The store assigns its own
permanent extension ID, unrelated to the unpacked one.

## Known failure signatures

| Symptom | Cause | Action |
| --- | --- | --- |
| A host run fails with `bun is <x> here, but tiro pins <y>` | tiro moved its bun pin, and the host still has the old one | install the pinned bun on the host; the next run processes what this one skipped |
| A host run starts with `The last run here did not finish` | the host killed the previous run outright — a CI step timeout below the backstop, a cancel, a restart | nothing, the run commits what that one left; if it repeats, raise the host's step timeout above `TIRO_PROCESS_TIMEOUT` |
| A host run fails with `ran past <n>s and was stopped` | the backstop stopped the processor before its own budget did — `TIRO_PROCESS_TIMEOUT` too close to `processing.run_budget_ms` | keep the backstop well above the budget; what the run finished is committed |
| A host run warns `has changes no run recorded; discarding them` | someone edited the host's checkout of the vault | nothing to recover — edit the vault through git, not that checkout |
| A host run fails with `The site was not told to rebuild; the next run will try again` | the dispatch was refused or could not be sent — the dispatch token, or the proxy to GitHub | fix the token or the route; the next run sends it, or dispatch "Deploy site" by hand to publish now |
| A host run fails with `Could not fetch the vault's main` | the host cannot reach GitHub — the proxy, the deploy key, or GitHub itself | `git -C $TIRO_VAULT_DIR fetch origin main` as the job's user shows which |
| Every Janus run fails at once with 403 | the vault is not in Janus's `allow_repos`, or is written there differently from the URL the webhook sends | copy `ssh_url` from a delivery into `allow_repos` |
| Janus runs end at the same length, and the next one starts with `The last run here did not finish` | Janus's `step_timeout` is below the run's budget | `step_timeout: "0"` or at least `"90m"` |
| A run fails saved links or web PDFs with `… resolves to 198.18.x.x, a fake-ip proxy's address` | the resolver of the machine that ran the processor is a proxy's in fake-ip mode. The articles stay pending (ADR 0047), so nothing is lost | give that machine clean DNS (the proxy's real-IP mode, or a resolver that bypasses it), or run on a machine that has it |
| Saved links or web PDFs settle with `fetch_failed: … resolves to a non-public address` | the name resolved to a reserved address that is not fake-ip's: its own records point inside a private network, or a poisoned answer | if it is the resolver, give that machine clean DNS. To retry an article, remove `processed_at` and `fetch_failed` from its frontmatter, or re-save the link |
| "Process articles" on Actions shows its job skipped | `TIRO_PROCESSOR` is `external`: another host processes | expected; run it by hand to use Actions anyway |
| `403 model_access_denied` in processing | model not activated for the key's Bailian workspace, or wrong model id | curl self-test; fix activation or `tiro.yml` |
| A run stops early with `stopped after the provider failed 3 articles in a row` | a provider outage, an expired or revoked `TIRO_LLM_API_KEY`, a model id the key cannot use, or quota exhausted — the three errors before it say which | curl self-test against the provider; fix the key, the model or the quota. Nothing to clean up: the articles it did not attempt are still pending |
| Deploy fails in "Deploy to Cloudflare Pages" with tarball/network errors | transient infra | Re-run; wrangler is pinned so the historic install-flake is gone |
| Deploy is red at "Report skipped vault entries", every step before it green | the site is published, minus the vault files the job summary lists: frontmatter that fails the contract, or a collection file that will not parse (ADR 0048) | fix each named file in the vault (the reason after the path says which field); its push redeploys. Re-running the deploy changes nothing until then |
| Extension "Repository not found" | wrong owner/repo field values, or PAT lacks the repo | curl `api.github.com/repos/hutusi/tiro-vault` with the PAT: 200 → fields, 404 → token access |
| Settings sync is on but a second machine's Settings page is empty | Chrome is not carrying extension data to that profile — a managed profile's `SyncDisabled`/`SyncTypesListDisabled`, a paused sync, or a mismatched extension ID (unpacked vs store) | see "When the second machine's settings stay empty" — and on the empty machine do **not** press Save and do **not** untick the box |
| A saved clip's note says some figures "stayed links" | the reason it gives: taller or wider than the window, covered by a banner or a sticky header, not drawn yet, kept moving, lost when the page changed (navigated, reloaded, re-rendered), not reached before Stop, too large, or could not be made (ADR 0045) | follow the remedy the note gives, then clip again: enlarge the window; close the banner or scroll the header away; let the page finish and scroll through it once; wait for it to settle; reload and scroll through it once |
| Pressed Clip on a page with figures, and nothing was saved — the toolbar button shows a red "!" | the popup closed while Clip was taking the pictures: a click on the page, a window switch, or Esc. Until the commit, the pictures and the clip live in the popup (ADR 0045) | clip again and keep the popup open until it says saved; untick "Save figures as pictures" to clip at once with links. Opening Tiro on the tab clears the "!" |
| A red "!" whose tooltip says the clip "may not have been saved" | the popup closed while the clip was committing — uploading its pictures, or the last write. Whether it landed depends on how far the commit got, and reopening Tiro cannot tell: its "Re-clip" label comes from a record written after the commit returns | clip again: a clip that did land is overwritten by the same article, never duplicated |
| A chart's title, legend or tooltip rows (`P25 / Fetches1 / …`) appear as stray paragraphs | the clip found no host for the chart: no `<figure>`, and its box holds a heading, a link, a list or more text than a chart's chrome (ADR 0044) | the chart itself was deleted, as before; tighten or extend the host rule in `orphanChartHost` with a test of the page's shape |
| `image kept as hotlink (…)` in processing logs | per-image guard (non-public host, size cap, non-image response, fetch error) | by design; article still processes |
| Article on site but raw (no summary/translation) | it's still pending after a failed run | see Reprocessing |
| An article's side-by-side view has a few paragraphs in English on the translated side | the provider's moderation refused those blocks (`kept untranslated: the provider's content moderation refused them` in the run log) | expected on DashScope for some political subjects; `--force` with the slug under another model translates them |
| One article's `processing <slug>` line with no completion, run after run | the run budget is too small for it, or it is failing mid-translation | check for `.tiro-zh-cache.json` growing between runs — growing means it is converging, static means a real failure |
| Several articles pending while only one is ever attempted | pre-ADR-0008 alphabetical ordering starved the rest | fixed: articles now run cheapest-first under a budget |
| Site build logs `shiki: no grammar for "x"` | a fence whose language is outside the curated grammar list in `apps/site/src/lib/highlight.ts` | harmless — the block renders as plain text. Add the grammar there if the language is worth supporting |
| Site build logs `could not resize <slug>/<file>; serving the original` | sharp could not decode or encode that image — a truncated download, or a format variant it does not read (ADR 0049) | harmless — the page serves the original, as before resizing existed. If the original is broken too, re-clip or reprocess the article to fetch it again |
| Site build logs `sharp could not be loaded, so every image is served full size` | sharp's prebuilt binary is missing: it ships as an optional dependency per platform, so an install that skipped optional dependencies, or a platform sharp has no build for, leaves it out | harmless for correctness — every original is published — but pages are heavier until it is fixed: `bun install` again, and check `bun run --cwd apps/site build` locally logs `served resized` |
| Site build logs `shiki: highlighting "x" failed; rendering as plain text` | Shiki threw on that block — usually its JavaScript regex engine meeting a grammar pattern it cannot translate | harmless — the block renders unhighlighted and the build carries on. If one language keeps failing, check its grammar against the engine, or drop it from the list |
| A code block is highlighted as the wrong language | a bare fence, inferred wrongly by `packages/shared/src/detect-language.ts` (ADR 0012) | add the block to `packages/shared/test/fixtures/code-blocks/` with the right answer in its filename, then tighten the rule that fired. Nothing is wrong in the vault — the guess is made at build time |
| A code block that is prose is highlighted at all | the same, and the more serious direction: about 16 of the vault's fenced blocks are prose | as above, expecting `plain-` — and prefer narrowing the rule over adding a prose test, since nothing should fire without a positive signature |
| A red formula on the page, `katex-error` in the HTML | the clipped LaTeX does not parse | by design: KaTeX never fails the build. Hover the formula for KaTeX's own message, then fix the markdown in the vault |
| A formula renders as literal `$x$` text | the article has no `has_math: true` | see Math rendering above |
| A price renders as a formula | `has_math: true` on an article whose literal dollars are not escaped | escape them as `\$`, or clear the flag |
| The search page shows "搜索暂时不可用，请稍后刷新页面重试。" | `/pagefind/pagefind.js` failed to load or initialise: `pagefind --site dist` did not run after `astro build`, so `dist/pagefind/` is missing, or the request failed. (`astro dev` shows "搜索索引在构建后生成" instead, which is expected there) | check the deploy log for the pagefind step; the results UI imports `/pagefind/pagefind.js` and shows the notice when that import fails |
| A search shows "加载失败，点击重试" with no results | the search itself, a file of the index it needs, or a page of its results failed to load — a dropped connection, or a deploy that replaced the index while the page was open | press it: it reloads the page with the query kept, because Pagefind keeps a failed load for the life of the page and asking it again cannot recover. The reload also picks up a new index |
| The site build stops with `expected Pagefind to handle a failed index file in one place` | Pagefind was upgraded and `apps/site/scripts/pagefind-errors.ts` no longer finds the handler it changes. Pagefind hides a lost index file and answers without it, so the page would say nothing was found; the script makes that search fail, which is what offers the retry | run `bun test apps/site/test/pagefind-errors.test.ts`: if "finds nothing in Pagefind as it comes" fails, Pagefind reports the loss itself and the script can go; otherwise point it at the new handler |
| The popup says a collection save failed: "… cannot parse …" | a hand-edited `collections/<id>.md` no longer validates, and the extension refuses to overwrite what it cannot read | run `validate` on the vault, fix the file, then "Save now" — the queued changes were kept |
| The popup says a collection save failed: "… kept moving" | three commits landed on the branch during one save — a processing run committing back in a burst | "Save now" again once processing settles; nothing was lost |
| The extension card on `chrome://extensions` shows **Errors** right after reloading | the service worker threw while loading, so it never registered — nothing it does (collection saves, settings-sync mirroring) runs. The usual cause is a DOM API reached at module load: the worker imported `@tiro/shared`'s root, which pulls in remark | open Errors for the stack; the extension `build` should already have refused this bundle (`scripts/check-worker.ts`). Import `@tiro/shared/documents` from anything the worker reaches |
| The popup says "A change could not be recorded" | the extension's background worker did not answer a toggle, even on a retry — usually it was still starting, or the extension was just reloaded | press Save now, which re-sends the toggle before saving; if it keeps failing, reload the extension at `chrome://extensions` and tick again. Closing the popup first loses that one toggle, by design: the popup cannot write the queue itself |
| The popup says "GitHub has not shown the new article yet" after "Save now" | the save ran seconds after the clip, and GitHub's read side had not caught up with its own write (ADR 0037) | nothing: the change is kept and the next close or "Save now" sends it. If it is still kept ten minutes after the clip, the next save drops it as "not in your vault" — check the clip landed |
| A collection change is saved but the site still shows the old list | the vault's `publish.yml` is missing or failed, so no deploy was dispatched | copy `vault-template/.github/workflows/publish.yml` into the vault, or dispatch "Deploy site" by hand |
| A web PDF in the vault titled with its bare host, with an empty body, `readability_failed: true` and no `tiro.source_media` — its summary says the article is empty | the clipper did not recognise Chrome's PDF viewer, so the popup committed the viewer's shell as a page — what happened to every web PDF on a Chrome whose viewer leaves no `<embed>` in the DOM (154 is one) until the content-type check (ADR 0026, corrected 2026-10-03) | re-clip it with a current build: the stub replaces it and the next run converts it. A build with the empty-clip refusal says "Nothing on this page could be read" instead of committing |
| The popup says "Nothing on this page could be read, so there is nothing to clip." | the body that would be committed is empty and is not a PDF stub — the tab yielded nothing, or a publisher fetch returned an empty document (a markdown file holding only whitespace) | if the tab is showing a PDF, Chrome's viewer has changed shape again — check `document.contentType` in the tab's console (`application/pdf` and `text/pdf` are what `isPdfViewerDocument` asks for). Otherwise the page draws its content where the clipper cannot reach it (a canvas, a cross-origin frame), or the fetched document really is empty |
| A clipped Hacker News thread is missing comments that are on the page | the clip keeps what the tab shows (ADR 0038): a subthread folded with `[–]` is left out with its replies, and so are the comments HN folds itself — flagged ones and off-topic subthreads — which is also all a saved link can see | expand them on the page, then clip again from the tab: the same slug is overwritten |
| An X Article in the vault titled `(5) X` or `Name on X: "…" / X`, with no headings and paragraphs cut where a link was | it was clipped before ADR 0043, which reads an Article from X's own labels | re-clip it in Chrome, logged in to X, with a build that has ADR 0043. Retitling alone would leave the body broken |
| `zh.md` contains `TIROMATH0` | a checkpoint written before math restoration — should be impossible | delete `.tiro-zh-cache.json` and reprocess with `force` + slug |
