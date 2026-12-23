/**
 * Clip every article in a vault from its source page and report what a re-clip
 * would change.
 *
 * The clipper is the one part of Tiro whose output nobody sees until an article
 * is already published, and its failures are silent by construction: an image
 * Readability deleted leaves nothing behind to notice. Two of the three
 * articles that lost every image to `MEDIA-DROP` had been live for a week.
 *
 * So this asks the only question that finds those: clip the page again and
 * compare. Two modes, and they answer different things.
 *
 *   --baseline <git-ref>   Regression sweep. Clips each page twice, once with
 *                          the working tree and once with the clipper at
 *                          <ref>, and diffs the two, body and title.
 *                          Answers "did my change break anything on the
 *                          corpus?" — the check to run before merging a
 *                          clipper change.
 *
 *   --fill-languages       Language backfill. Clips each page, and copies the
 *                          fence languages the current clipper recovers onto
 *                          the bare fences already committed. Answers "what
 *                          can today's clipper tell me about yesterday's
 *                          clips?" — reports only, until `--write`.
 *
 *   --recanonicalize       Slug migration. Finds articles whose directory name
 *                          no longer matches the slug their URL derives to,
 *                          renames them, and rewrites the frontmatter — the
 *                          repair path for a changed identity rule, which
 *                          `validate` can detect but not fix. Bodies and
 *                          `zh.md` are untouched, so nothing is re-translated.
 *                          Collections naming a moved article are rewritten
 *                          to its new slug in the same write (ADR 0029).
 *                          Saved sites share the slug rule and move the same
 *                          way, under `sites/` (ADR 0055). Reports only, until
 *                          `--write`.
 *
 *   --fill-leads           Lead repair (ADR 0053). Clips each page, and adds
 *                          the lead the clip recovered (ADR 0052) — the dek and
 *                          lead picture a header beside the body held — to the
 *                          committed article through `mergeLead`: the rest of
 *                          the body is untouched, and the article is marked for
 *                          a run that translates only the new blocks. Reports
 *                          only, until `--write`.
 *
 *   --dek-from-excerpt <host>
 *                          Lead repair without a page, for a publisher whose
 *                          stored excerpt is its visible dek (The Atlantic, per
 *                          ADR 0042's measurement). Adds the excerpt as the dek
 *                          where the body lacks it — but only once every saved
 *                          page of that host, bar those `--skip-url` names,
 *                          shows its excerpt, and it refuses the whole run
 *                          otherwise. Reports only, until `--write`.
 *
 *   (default)              Re-clip advisor. Compares a fresh clip against the
 *                          body and title committed in the vault. Answers "which
 *                          articles would gain from being re-clipped?"
 *
 * `--pages <dir>` reads saved pages instead of fetching: `<slug>.html`, with the
 * address it was saved from in `<slug>.html.url` — the article's own address,
 * or a Wayback Machine capture of it (`…/web/<ts>id_/<url>`, or `<ts> <url>`).
 * Never written to, and never mixed into the cache: a page from an archive is a
 * different document from one the sweep fetched, and a regression run must not
 * compare one against the other without saying so.
 *
 * Three things it cannot see, all of which can make a result wrong rather than
 * merely incomplete. They are stated here, printed by the tool, and repeated in
 * docs/operations.md, because a sweep that is quietly unsound is worse than no
 * sweep at all.
 *
 * 1. **It reads raw HTML; the extension reads Chrome's rendered DOM.** A page
 *    that builds its article in JavaScript arrives here as a shell — two
 *    gatesnotes articles in the corpus do exactly that — and lazy-loaded images
 *    resolve in a browser and not here. Only a headless browser fixes this, and
 *    that is a different tool. `--min-chars` flags the shells it can detect.
 *    The one case where the gap was closed rather than accepted is
 *    `text/plain`: the document Chrome builds for it is fully determined by the
 *    bytes, so `plainTextShell` builds the same one (see it for why the
 *    alternative is a permanent phantom diff). Note also that every mode reads
 *    `tiro.source_url` rather than the article's own URL — see `sourceUrl`,
 *    because those differ for every publisher rule and fetching the wrong one
 *    reports a regression against a document nobody clipped.
 * 2. **A `--baseline` run resolves dependencies from the working tree.** The
 *    worktree holds source, not `node_modules`, so both sides import today's
 *    Readability and Turndown. That is what you want when judging your own
 *    change and exactly wrong when judging a dependency bump — which would show
 *    as byte-identical. The run warns when the baseline's lockfile differs.
 * 3. **The corpus contains the shapes it contains.** Every guard in
 *    `unwrapMediaWrappers` exists for a failure this sweep reports as
 *    byte-identical, because no vault page wraps a lone figure in a sidebar. It
 *    finds corpus regressions; it is not a safety argument, and adversarial
 *    shapes belong in that repair's test under `packages/clip/test/dom/`.
 */

import { existsSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { clipPage, htmlToMarkdown } from "@tiro/clip";
import { plainTextShell, withHtmlDocument } from "@tiro/clip/happy-dom";
import {
  type ArticleFrontmatter,
  COLLECTIONS_DIR,
  canonicalLanguage,
  checkAlignment,
  collectionPath,
  detectLanguage,
  foldedFigureCount,
  htmlRanges,
  imageOffsets,
  markdownLinks,
  mergeLead,
  normalizeUrl,
  type ParsedCollection,
  parseArticle,
  parseCollection,
  parseSite,
  plainText,
  renameCollectionMember,
  SITES_DIR,
  type SiteFrontmatter,
  siteRef,
  slugForUrl,
  splitBlocks,
  stringifyArticle,
  stringifyCollection,
  stringifySite,
} from "@tiro/shared";
import type { ClipPayload } from "../src/messages.ts";

/**
 * Where an article's body was read from, which is not always where it is filed.
 *
 * Since ADR 0013 a publisher rule may file an article under a URL the body
 * never came from: an arXiv paper lives at `/abs/` and is read from `/html/`, a
 * GitHub markdown file lives at its blob page and is read from the raw bytes.
 * `tiro.source_url` records the difference, and a sweep that fetched the
 * identity URL replayed a *different document* through the clipper and called
 * the difference a regression.
 *
 * It was already wrong before this branch — the one arXiv article carrying a
 * source URL reported a phantom `-2 images` on `main` — and would have become
 * silently wrong for every GitHub markdown file the moment the migration
 * renamed one, which is to say exactly when the tool was needed.
 */
function sourceUrl(article: Article): string {
  return article.frontmatter.tiro.source_url ?? article.url;
}

interface Article {
  slug: string;
  url: string;
  /** The article body as committed, frontmatter removed. */
  body: string;
  /** Parsed frontmatter, so a mode can rewrite it without re-reading. */
  frontmatter: ArticleFrontmatter;
}

interface Counts {
  images: number;
  captions: number;
  /** Anchor targets the clip carried over (ADR 0024). */
  anchors: number;
  /** In-document links whose target is in the same body — the number this is
   * actually about, since an anchor nothing points at is noise and a link with
   * no anchor is the defect. */
  anchors_live: number;
}

/** Our own emission, matched exactly (ADR 0024). */
const ANCHOR_SPAN = /<span id="([^"]+)"><\/span>/g;

/**
 * Can the sweep replay this article's clip?
 *
 * No, for a PDF. Its body was never clipped from HTML at all — the processor
 * built it from the document's text layer (ADR 0026) — so replaying it would
 * fetch the PDF's bytes, read them through `response.text()`, and diff the
 * article against mojibake. That is not a finding, it is a permanent phantom
 * one on every run, which is the failure `plainTextShell` exists to have
 * avoided for `text/plain`.
 *
 * Only the replaying modes ask. `--recanonicalize` reads URLs and never
 * fetches, so it keeps every article including these.
 */
export function isReplayable(article: {
  frontmatter: { tiro: { source_media?: "pdf" | undefined } };
}): boolean {
  return article.frontmatter.tiro.source_media !== "pdf";
}

/**
 * Count images, and the paragraphs shaped like a folded figure (ADR 0011).
 *
 * Both come from the markdown parser via `@tiro/shared`, and nothing here reads
 * the text by line any more. Every version of this counter that did was wrong
 * in a way the vault happened not to expose: a regex over `[^\]]` missed the
 * escaped alt text the clipper really emits, a fence check by line shape missed
 * four-backtick and blockquoted fences, and splitting on `\n` left a `\r` that
 * made every folded caption in a CRLF document invisible.
 */
export function countMarkdown(markdown: string): Counts {
  // Inline HTML reaches mdast as one node per *tag*, so an anchor is two
  // adjacent nodes and no single range holds all of it. Matching the emission
  // over the text and then asking the parser whether that offset is HTML keeps
  // the discipline the counts above are written to: a fence displaying the
  // markup is a `code` node and lands in no range at all.
  const ranges = htmlRanges(markdown);
  const anchors = new Set<string>();
  for (const match of markdown.matchAll(ANCHOR_SPAN)) {
    const at = match.index;
    if (at === undefined || match[1] === undefined) continue;
    if (!ranges.some((range) => at >= range.start && at < range.end)) continue;
    anchors.add(match[1]);
  }
  let live = 0;
  for (const link of markdownLinks(markdown)) {
    if (link.type !== "link") continue;
    if (!link.url.startsWith("#") || link.url.length < 2) continue;
    if (anchors.has(link.url.slice(1))) live += 1;
  }
  return {
    images: imageOffsets(markdown).length,
    captions: foldedFigureCount(markdown),
    anchors: anchors.size,
    anchors_live: live,
  };
}

/**
 * Read a vault's articles through the shared contract parser.
 *
 * `parseArticle` rather than a regex over the frontmatter, because the contract
 * is a keystone this repo already owns and hand-parsing it gets the edge cases
 * wrong: a quoted `url: "https://…"` — which is how every fixture article
 * writes it — came back with its quotes attached, and the fetch then failed on
 * every one of them while the run still exited 0.
 *
 * A malformed article is reported and skipped rather than ending the sweep, on
 * the same reasoning as a page that will not load: it is a fact about one
 * article, not about the corpus.
 */
async function loadArticles(vault: string): Promise<Article[]> {
  const root = join(vault, "articles");
  const entries = await readdir(root, { withFileTypes: true });
  const articles: Article[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const path = join(root, entry.name, "index.md");
    if (!existsSync(path)) continue;
    try {
      const { frontmatter, body } = parseArticle(await readFile(path, "utf-8"));
      articles.push({
        slug: entry.name,
        url: frontmatter.url,
        body,
        frontmatter,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(`  ?  ${entry.name}: unreadable frontmatter (${reason})`);
    }
  }
  return articles;
}

/**
 * Fetch a page, caching it on disk.
 *
 * The cache is what makes the sweep usable: a run costs one request per article
 * the first time and none afterwards, so comparing two clipper versions
 * compares the clipper rather than whatever the sites served that minute. Each
 * entry records the URL it came from, because the slug it is filed under no
 * longer determines that.
 *
 * The deadline is not optional. Without it one server that accepts a connection
 * and then stops talking hangs the whole corpus indefinitely, and the run has
 * no output to show for the articles it already did.
 */
async function fetchPage(url: string, pages: string, slug: string) {
  const path = join(pages, `${slug}.html`);
  // Keyed by slug, but only valid for the URL it was fetched from. Those came
  // apart the moment modes started reading `tiro.source_url`: an entry cached
  // from a blob page would be served for a request for the raw file, and the
  // clipper would be handed GitHub's rendering where it expected the file —
  // reporting a regression against a document nobody clipped. An entry with no
  // record of its URL predates this and is refetched, which also settles the
  // stale ones already on disk.
  const stamp = `${path}.url`;
  if (existsSync(path) && existsSync(stamp)) {
    if ((await readFile(stamp, "utf-8")) === url)
      return readFile(path, "utf-8");
  }
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30_000),
    headers: {
      // Several sites serve a stub to an unrecognised agent, and a stub clips
      // to an empty article that looks exactly like a regression.
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.text();
  const html = isPlainText(response.headers.get("content-type"))
    ? plainTextShell(body)
    : body;
  await mkdir(pages, { recursive: true });
  await writeFile(path, html);
  await writeFile(stamp, url);
  return html;
}

/**
 * Whether a response is plain text, by its media type rather than by the header
 * it arrived in.
 *
 * Media types are case-insensitive and carry parameters, so the header is not
 * the type: `TEXT/PLAIN; charset=utf-8` is the same type as `text/plain`, and a
 * prefix test reads it as something else — which here means caching a markdown
 * file as its own bytes and replaying it as HTML, the phantom diff
 * `plainTextShell` exists to prevent. The other direction matters less but
 * costs nothing: `text/plainly` is not plain text either.
 */
export function isPlainText(header: string | null): boolean {
  return (header ?? "").split(";")[0]?.trim().toLowerCase() === "text/plain";
}

/**
 * Whether a saved page's stamp names the address the sweep would read: the
 * address itself, or a Wayback Machine capture of it — `<ts> <url>`, or the
 * capture's own address, `…/web/<ts>id_/<url>`. Compared normalized, so a
 * trailing slash the archive added is not another page.
 */
export function savedFrom(stamp: string, url: string): boolean {
  const text = stamp.trim();
  const wayback =
    /^(?:\d{14}\s+(\S+)|https?:\/\/web\.archive\.org\/web\/\d{1,14}(?:[a-z]{2}_)?\/(\S+))$/.exec(
      text,
    );
  const saved = wayback?.[1] ?? wayback?.[2] ?? text;
  try {
    return normalizeUrl(saved) === normalizeUrl(url);
  } catch {
    return false;
  }
}

/** A saved page from `--pages`, or null when there is none for this address. */
export async function readSavedPage(
  dir: string,
  slug: string,
  url: string,
): Promise<string | null> {
  const path = join(dir, `${slug}.html`);
  const stamp = `${path}.url`;
  if (!existsSync(path) || !existsSync(stamp)) return null;
  if (!savedFrom(await readFile(stamp, "utf-8"), url)) return null;
  return readFile(path, "utf-8");
}

/** An article's page: saved, under `--pages`, or else fetched and cached. */
async function pageFor(
  article: Article,
  args: ReturnType<typeof parseArgs>,
): Promise<string> {
  const url = sourceUrl(article);
  if (args.saved === undefined) {
    return fetchPage(url, args.pages, article.slug);
  }
  const html = await readSavedPage(args.saved, article.slug, url);
  if (html === null) throw new Error("no saved page");
  return html;
}

type Clip = (doc: Document, url: string) => { markdown: string; title: string };

/**
 * Clip one page with a given implementation, in the one hardened document
 * the processor uses too (`withHtmlDocument`): no script runs and nothing the
 * page names is fetched. That matters here as much as there — a sweep reaching
 * the network while parsing a cached page would compare two clips taken against
 * whatever some CDN served each time.
 */
function clipHtml<T>(
  html: string,
  url: string,
  clip: (doc: Document, url: string) => T,
): Promise<T> {
  return withHtmlDocument(html, url, (doc) => clip(doc, url));
}

function describe(before: Counts, after: Counts): string | null {
  const parts: string[] = [];
  for (const [label, delta] of [
    ["images", after.images - before.images],
    ["captions", after.captions - before.captions],
    ["live fragments", after.anchors_live - before.anchors_live],
  ] as const) {
    if (delta !== 0) parts.push(`${delta > 0 ? "+" : ""}${delta} ${label}`);
  }
  return parts.length === 0 ? null : parts.join(", ");
}

/* ---------------------------------------------------------------- backfill */

interface Span {
  start: number;
  end: number;
  text: string;
}

const FENCE = /^(`{3,}|~{3,})/;

/**
 * Every top-level code block in a document, with the offsets to edit it.
 *
 * `Block` carries the source slice but not where it came from, and the slices
 * arrive in document order, so a cursor walk recovers the offsets exactly
 * without re-parsing or guessing at a unique substring.
 */
function codeSpans(source: string): Span[] {
  const spans: Span[] = [];
  let cursor = 0;
  for (const block of splitBlocks(source)) {
    const at = source.indexOf(block.text, cursor);
    if (at === -1) continue;
    cursor = at + block.text.length;
    if (block.type === "code") {
      spans.push({ start: at, end: cursor, text: block.text });
    }
  }
  return spans;
}

/** The info string on a fence's opening line, empty when it is bare. */
function fenceInfo(text: string): string {
  const line = text.split("\n", 1)[0] ?? "";
  return FENCE.test(line) ? line.replace(FENCE, "").trim() : "";
}

/**
 * The code inside a fence, as a key for matching one clip against another.
 *
 * Trailing whitespace and blank edges are noise that Turndown can move between
 * runs, and a key that keeps them makes a block fail to match itself.
 */
function fenceKey(text: string): string {
  const lines = text.split("\n");
  const last = lines[lines.length - 1] ?? "";
  const end = FENCE.test(last) ? lines.length - 1 : lines.length;
  return lines
    .slice(1, end)
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .replace(/^\n+|\n+$/g, "");
}

/** Rewrite a fence's opening line to carry `language`. */
function withInfo(text: string, language: string): string {
  const newline = text.indexOf("\n");
  if (newline === -1) return text;
  const fence = text.slice(0, newline).match(FENCE)?.[1];
  if (fence === undefined) return text;
  return `${fence}${language}${text.slice(newline)}`;
}

/** Apply edits right to left, so earlier offsets stay valid. */
function applyEdits(
  source: string,
  edits: (Span & { text: string })[],
): string {
  let out = source;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
}

/**
 * The language each block of a fresh clip declares, keyed by its code.
 *
 * A key that two blocks of the same page disagree about is dropped rather than
 * resolved: the same snippet shown twice under different languages is a real
 * shape, and there is no way to tell from the vault which copy is which.
 */
function declaredLanguages(markdown: string): Map<string, string> {
  const found = new Map<string, string>();
  const rejected = new Set<string>();
  for (const span of codeSpans(markdown)) {
    const language = fenceInfo(span.text);
    if (language === "") continue;
    const key = fenceKey(span.text);
    if (key === "" || rejected.has(key)) continue;
    const seen = found.get(key);
    if (seen !== undefined && seen !== language) {
      found.delete(key);
      rejected.add(key);
      continue;
    }
    found.set(key, language);
  }
  return found;
}

interface Conflict {
  declared: string;
  inferred: string;
  /** The block's first line, so the report can be judged without opening it. */
  opening: string;
}

interface Backfill {
  /** Languages written, in document order, for the report. */
  languages: string[];
  /** Fences left bare because the page and the inference disagree. */
  conflicts: Conflict[];
  index: string;
  zh: string | null;
  /** Set when the edit was refused; nothing is written. */
  refused?: string;
}

/**
 * Whether a page's stated language and the site's inference actually disagree.
 *
 * Not every difference is one: a page writes `ts` where the site says
 * `typescript`, and both are the same answer, so the label is normalized before
 * comparing. An inference of `null` is no opinion rather than a contradiction —
 * most fences have none, and the page's label must still be written for those.
 *
 * A real disagreement is a signal worth stopping for, because this is the step
 * that makes a label permanent. `claude.com/blog` mislabels 4 of its own 13
 * blocks — a markdown document tagged `javascript`, a GitHub Actions step
 * tagged `markdown` — which is what a per-block dropdown in a CMS produces, and
 * writing those into the vault renders `- Build:` with the `-` coloured as a
 * minus operator for as long as the article exists.
 */
function conflicts(declared: string, code: string): Conflict | null {
  const inferred = detectLanguage(code);
  if (inferred === null) return null;
  // The same canonicalizer the site resolves grammars through, so `ts` against
  // an inferred `typescript` is one answer rather than a dispute.
  const canonical = canonicalLanguage(declared);
  if (canonical === null || canonical === inferred) return null;
  // `text` is a page saying "this is not code", which is exactly the answer
  // inference is not entitled to overrule. Treating the difference as a
  // conflict left the fence bare, and a bare fence is where inference runs —
  // so a block the page called plain came out highlighted, while a plain
  // re-clip of the same page would have written ```text and rendered it plain.
  // The backfill must not diverge from a re-clip.
  if (canonical === "plaintext") return null;
  return {
    declared,
    inferred,
    opening: (code.split("\n", 1)[0] ?? "").slice(0, 60),
  };
}

/**
 * Copy a fresh clip's fence languages onto an article's bare fences.
 *
 * `zh.md` moves in lockstep or nothing moves at all. `checkAlignment` compares
 * a `code` block's *source slice*, fence lines included, so a language written
 * into `index.md` alone breaks byte-identity — and a misaligned article is not
 * rendered wrong, it silently stops rendering side by side at all (ADR 0003).
 * Both files are therefore rewritten together and the result is re-checked
 * before either is offered for writing.
 */
export function backfill(
  indexText: string,
  zhText: string | null,
  fresh: string,
): Backfill | null {
  const { body } = parseArticle(indexText);
  const languages = declaredLanguages(fresh);
  if (languages.size === 0) return null;

  const indexEdits: (Span & { text: string })[] = [];
  const zhEdits: (Span & { text: string })[] = [];
  const written: string[] = [];
  const disputed: Conflict[] = [];
  const zhSpans = zhText === null ? [] : codeSpans(zhText);

  for (const span of codeSpans(body)) {
    if (fenceInfo(span.text) !== "") continue;
    const key = fenceKey(span.text);
    const language = key === "" ? undefined : languages.get(key);
    if (language === undefined) continue;

    const conflict = conflicts(language, key);
    if (conflict !== null) {
      disputed.push(conflict);
      continue;
    }

    if (zhText !== null) {
      // Matched on the whole slice, not the key: the translation holds this
      // block byte-for-byte, and anything looser would pair two blocks that
      // merely normalize alike.
      const mate = zhSpans.find(
        (other) =>
          other.text === span.text &&
          !zhEdits.some((e) => e.start === other.start),
      );
      // A block with no counterpart means the two files already disagree.
      // Editing one of them cannot improve that and can only deepen it.
      if (mate === undefined) {
        return {
          languages: [],
          conflicts: disputed,
          index: indexText,
          zh: zhText,
          refused: "index.md and zh.md do not correspond",
        };
      }
      zhEdits.push({ ...mate, text: withInfo(mate.text, language) });
    }
    indexEdits.push({ ...span, text: withInfo(span.text, language) });
    written.push(language);
  }

  if (indexEdits.length === 0) {
    return disputed.length === 0
      ? null
      : { languages: [], conflicts: disputed, index: indexText, zh: zhText };
  }

  const newBody = applyEdits(body, indexEdits);
  // `body` is a suffix of the file — `parseArticle` slices the frontmatter off
  // its front — so the head is exactly what precedes it.
  const head = indexText.slice(0, indexText.length - body.length);
  const newIndex = head + newBody;
  const newZh = zhText === null ? null : applyEdits(zhText, zhEdits);

  if (newZh !== null) {
    const result = checkAlignment(splitBlocks(newBody), splitBlocks(newZh));
    if (!result.ok) {
      return {
        languages: [],
        conflicts: disputed,
        index: indexText,
        zh: zhText,
        refused: `alignment would break (${result.errors[0] ?? "unknown"})`,
      };
    }
  }
  return {
    languages: written,
    conflicts: disputed,
    index: newIndex,
    zh: newZh,
  };
}

function tally(languages: string[]): string {
  const counts = new Map<string, number>();
  for (const one of languages) counts.set(one, (counts.get(one) ?? 0) + 1);
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([language, n]) => (n === 1 ? language : `${language}×${n}`))
    .join(", ");
}

/**
 * Write an article's files so a failure cannot leave them disagreeing.
 *
 * `index.md` and `zh.md` have to change together — a language in one alone
 * breaks the byte-identity `checkAlignment` requires — and a plain pair of
 * writes fails that in two ways: a torn write leaves one file corrupt, and a
 * failure between the two leaves the article half-labelled. Neither is
 * repairable by a later run, which skips a fence that already carries a
 * language.
 *
 * Both files are written whole to temporaries first, so nothing is in place
 * until everything has been produced, and then renamed. The window that
 * remains is between two renames: no I/O happens in it, and this writes to a
 * git repository whose diff the operator is about to read. A durable journal
 * would close it, and would be a great deal of machinery for a local tool
 * whose recovery is `git checkout`.
 */
async function writeTogether(
  files: readonly (readonly [path: string, text: string])[],
): Promise<void> {
  const staged: [temp: string, path: string][] = [];
  try {
    for (const [path, text] of files) {
      const temp = `${path}.tiro-tmp`;
      await writeFile(temp, text);
      staged.push([temp, path]);
    }
  } catch (error) {
    await Promise.all(staged.map(([temp]) => rm(temp, { force: true })));
    throw error;
  }
  for (const [temp, path] of staged) await rename(temp, path);
}

async function fillLanguages(
  articles: Article[],
  args: ReturnType<typeof parseArgs>,
): Promise<{ failed: number }> {
  console.log(
    `Language backfill — ${articles.length} article(s)` +
      (args.write ? "" : " (reporting only; pass --write to apply)"),
  );
  let filled = 0;
  let fences = 0;
  let failed = 0;
  let disputed = 0;
  for (const article of articles) {
    const dir = join(args.vault, "articles", article.slug);
    const indexPath = join(dir, "index.md");
    const zhPath = join(dir, "zh.md");
    let result: Backfill | null;
    let indexText: string;
    let zhText: string | null;
    try {
      const url = sourceUrl(article);
      const html = await pageFor(article, args);
      const fresh = (await clipHtml(html, url, clipPage)).markdown;
      indexText = await readFile(indexPath, "utf-8");
      zhText = existsSync(zhPath) ? await readFile(zhPath, "utf-8") : null;
      result = backfill(indexText, zhText, fresh);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.log(`  ?  ${article.slug}: ${reason}`);
      failed++;
      continue;
    }
    if (result === null) continue;
    if (result.refused !== undefined) {
      console.log(`  !  ${article.slug}: refused — ${result.refused}`);
      failed++;
      continue;
    }
    if (result.languages.length > 0) {
      filled++;
      fences += result.languages.length;
      console.log(
        `  ${article.slug}: ${result.languages.length} fence(s) — ${tally(result.languages)}`,
      );
    }
    for (const conflict of result.conflicts) {
      disputed++;
      console.log(
        `  !  ${article.slug}: left bare — page says ${conflict.declared}, ` +
          `code reads ${conflict.inferred}\n     ${conflict.opening}`,
      );
    }
    if (!args.write || result.languages.length === 0) continue;
    await writeTogether(
      result.zh === null
        ? [[indexPath, result.index]]
        : [
            [indexPath, result.index],
            [zhPath, result.zh],
          ],
    );
  }
  const verb = args.write ? "labelled" : "would be labelled";
  const notes = [
    disputed > 0 ? `${disputed} left bare over a disagreement` : "",
    failed > 0 ? `${failed} could not be read or were refused` : "",
  ].filter((note) => note !== "");
  console.log(
    `\n${fences} fence(s) in ${filled} of ${articles.length} article(s) ${verb}` +
      (notes.length > 0 ? ` (${notes.join(", ")})` : ""),
  );
  return { failed };
}

/* ------------------------------------------------- lead repair (ADR 0053) */

/** Whether a translation-only refresh would translate this article in full:
 * it has a translation, and no checkpoint to reuse its blocks from. An
 * article already in the target language has neither, and needs none. */
function translatesInFull(vault: string, slug: string): boolean {
  const dir = join(vault, "articles", slug);
  return (
    existsSync(join(dir, "zh.md")) &&
    !existsSync(join(dir, ".tiro-zh-cache.json"))
  );
}

/** How a lead's blocks read in a report: a picture by its first line, a dek
 * by its words. */
function describeAdded(blocks: readonly string[]): string {
  return blocks
    .map((block) =>
      imageOffsets(block).length > 0
        ? "+ picture"
        : `+ dek ${JSON.stringify(block.replace(/\s+/g, " ").slice(0, 60))}`,
    )
    .join(", ");
}

/**
 * Add each article's lead from its page (`--fill-leads`).
 *
 * The page is clipped as today's clipper clips it, and only the lead the clip
 * recovered is offered to the committed article — through `mergeLead`, which
 * leaves every other byte of the body alone and refuses a page that no longer
 * begins where the article does. Not a re-clip: the committed body was read
 * from Chrome's rendered page and this one from raw HTML, which differ in ways
 * that are not this repair's business.
 */
async function fillLeads(
  articles: Article[],
  args: ReturnType<typeof parseArgs>,
): Promise<{ failed: number }> {
  console.log(
    `Lead repair — ${articles.length} article(s), the lead a fresh clip recovers vs the vault${args.write ? "" : " (report only; --write to apply)"}`,
  );
  let added = 0;
  let failed = 0;
  for (const article of articles) {
    const indexPath = join(args.vault, "articles", article.slug, "index.md");
    try {
      const url = sourceUrl(article);
      const html = await pageFor(article, args);
      const fresh = await clipHtml(html, url, clipPage);
      if ((fresh.lead ?? "") === "") continue;
      const merge = mergeLead(
        await readFile(indexPath, "utf-8"),
        { markdown: fresh.lead ?? "", hasMath: fresh.hasMath },
        fresh.markdown,
      );
      if (merge.kind === "unchanged") continue;
      if (merge.kind === "refused") {
        console.log(`  !  ${article.slug}: refused — ${merge.reason}`);
        failed++;
        continue;
      }
      added++;
      const note = translatesInFull(args.vault, article.slug)
        ? " (no translation checkpoint: translated in full)"
        : "";
      console.log(`  ${article.slug}: ${describeAdded(merge.added)}${note}`);
      if (args.write) await writeTogether([[indexPath, merge.text]]);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.log(`  ?  ${article.slug}: ${reason}`);
      failed++;
    }
  }
  const verb = args.write ? "given" : "would be given";
  console.log(
    `\n${added} of ${articles.length} article(s) ${verb} their lead` +
      (failed > 0 ? ` (${failed} could not be read or were refused)` : ""),
  );
  return { failed };
}

/**
 * A stored excerpt as the paragraph a dek would be, or null when it is not
 * one. The excerpt is text, but it can hold the markup a publisher's
 * description carried escaped — The Atlantic's `<em>Friends</em>` — which
 * the clipper's own converter turns into what the page shows.
 */
export function excerptDek(excerpt: string | undefined): string | null {
  if (excerpt === undefined || excerpt.trim() === "") return null;
  const markdown = htmlToMarkdown(excerpt).markdown.trim();
  const blocks = splitBlocks(markdown);
  return blocks.length === 1 && blocks[0]?.type === "paragraph"
    ? markdown
    : null;
}

/** Text as a key: letters and digits, case-folded, one space between runs. */
function textKey(markdown: string): string {
  return plainText(markdown)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Add each article's stored excerpt as its dek, for one host
 * (`--dek-from-excerpt`).
 *
 * For the articles no page can be had for: The Atlantic refuses a fetch that
 * is not a browser, and the Wayback Machine's captures of most of its
 * articles are paywall pages. ADR 0042 measured its excerpt to be its visible
 * dek, and that is a claim about the host, so this checks it again before
 * using it: every article of the host with a saved page must show its excerpt
 * — as the lead the clip recovered, or in the clip itself — or nothing is
 * written. A class of page that does not, the operator names with
 * `--skip-url`, and those articles are left for the extension's "Add missing
 * lead", which reads the real page.
 */
async function dekFromExcerpt(
  articles: Article[],
  args: ReturnType<typeof parseArgs>,
  host: string,
): Promise<{ refused: boolean }> {
  const ofHost = articles.filter((article) => {
    let hostname = "";
    try {
      hostname = new URL(article.url).hostname;
    } catch {
      return false;
    }
    return hostname === host && !(args.skipUrl?.test(article.url) ?? false);
  });
  console.log(
    `Dek from excerpt — ${ofHost.length} article(s) on ${host}${args.skipUrl === undefined ? "" : `, skipping ${args.skipUrl}`}${args.write ? "" : " (report only; --write to apply)"}`,
  );

  // The gate: saved pages only. A fetch here would ask the host the gate exists
  // because it will not answer.
  let checked = 0;
  const contradicted: string[] = [];
  for (const article of ofHost) {
    const dek = excerptDek(article.frontmatter.excerpt);
    if (dek === null) continue;
    const url = sourceUrl(article);
    const html =
      args.saved !== undefined
        ? await readSavedPage(args.saved, article.slug, url)
        : await readSavedPage(args.pages, article.slug, url);
    if (html === null) continue;
    let shown: string;
    try {
      shown = textKey((await clipHtml(html, url, clipPage)).markdown);
    } catch {
      continue;
    }
    checked++;
    if (!shown.includes(textKey(dek).slice(0, 60))) {
      contradicted.push(article.slug);
    }
  }
  if (checked === 0) {
    console.log(
      `\nrefused: no saved page of ${host} to check its excerpts against`,
    );
    return { refused: true };
  }
  if (contradicted.length > 0) {
    for (const slug of contradicted) {
      console.log(`  !  ${slug}: the page does not show its excerpt`);
    }
    console.log(
      `\nrefused: ${contradicted.length} of ${checked} saved page(s) do not show their excerpt — name that kind of page with --skip-url, or leave the host to "Add missing lead"`,
    );
    return { refused: true };
  }
  console.log(`  every one of ${checked} saved page(s) shows its excerpt`);

  let added = 0;
  let failed = 0;
  for (const article of ofHost) {
    const dek = excerptDek(article.frontmatter.excerpt);
    if (dek === null) continue;
    const indexPath = join(args.vault, "articles", article.slug, "index.md");
    try {
      // An excerpt is plain text with no recovered formula, so its dollar
      // signs are left as written: what a clip without math does.
      const merge = mergeLead(
        await readFile(indexPath, "utf-8"),
        { markdown: dek, hasMath: false },
        null,
      );
      if (merge.kind === "unchanged") continue;
      if (merge.kind === "refused") {
        console.log(`  !  ${article.slug}: refused — ${merge.reason}`);
        failed++;
        continue;
      }
      added++;
      const note = translatesInFull(args.vault, article.slug)
        ? " (no translation checkpoint: translated in full)"
        : "";
      console.log(`  ${article.slug}: ${describeAdded(merge.added)}${note}`);
      if (args.write) await writeTogether([[indexPath, merge.text]]);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.log(`  ?  ${article.slug}: ${reason}`);
      failed++;
    }
  }
  const verb = args.write ? "given" : "would be given";
  console.log(
    `\n${added} of ${ofHost.length} article(s) ${verb} their excerpt as a dek` +
      (failed > 0 ? ` (${failed} could not be read or were refused)` : ""),
  );
  return { refused: false };
}

/* -------------------------------------------------- slug recanonicalization */

export interface Recanonicalization {
  from: string;
  to: string;
  /** The article as it should be written, frontmatter rewritten, body as-is. */
  index: string;
  /** What the fresh clip changed about the metadata, for the report. */
  refreshed: string[];
  /** Set when the article must not be written; `index` is then not to be used.
   * Mirrors `Backfill.refused` above — a refusal is a fact about one article,
   * not a reason to end the run. */
  refused?: string;
}

/**
 * Rewrite one article's frontmatter for a changed identity rule.
 *
 * The body and `zh.md` are deliberately untouched. That is what makes this
 * cheap: block alignment cannot move, `tiro.processed_at` survives, and the
 * article is never re-queued — so a rule change costs no LLM calls at all.
 * Re-clipping would cost a full re-translation of every article it moved.
 *
 * `fresh` is optional because the rename is the part that must happen: an
 * article whose page no longer loads still has to stop being invisible to the
 * next clip of it.
 *
 * "Untouched" is *checked*, not merely intended. `stringifyArticle` trims the
 * body it is given, and if the article's final block were a code or math block
 * whose last line carried trailing whitespace, that trim would land inside the
 * block — leaving `index.md` and the untouched `zh.md` byte-different where
 * `checkAlignment` requires them identical, which drops the article out of
 * side-by-side rendering. No file the tooling wrote can be in that state, since
 * `stringifyArticle` is the only writer of `index.md` and trims on the way in,
 * so this cannot fire on a vault built by Tiro. It exists for the one that
 * could reach it: an `index.md` hand-edited outside the tooling. `repair.ts`
 * guards its own write the same way rather than trusting the invariant.
 */
export async function recanonicalize(
  article: Article,
  fresh: ClipPayload | null,
): Promise<Recanonicalization | null> {
  const url = normalizeUrl(article.url);
  const to = await slugForUrl(article.url);
  if (to === article.slug) return null;

  const refreshed: string[] = [];
  const frontmatter: ArticleFrontmatter = {
    ...article.frontmatter,
    url,
    // Re-derived, not carried over: `buildClipFile` takes the domain from the
    // canonical URL, so keeping the old one would leave a migrated article
    // saying `www.arxiv.org` on its card while linking to `arxiv.org` — and
    // disagreeing with what re-clipping the same page would produce.
    domain: new URL(url).hostname,
    tiro: {
      ...article.frontmatter.tiro,
      // The URL the body was read from — which is what the recorded URL was,
      // before canonicalization moved the article somewhere else.
      ...(article.url === url ? {} : { source_url: article.url }),
    },
  };
  if (fresh !== null) {
    for (const field of ["title", "author", "excerpt"] as const) {
      const value = fresh[field].trim();
      if (value === "" || value === frontmatter[field]) continue;
      frontmatter[field] = value;
      refreshed.push(field);
    }
  }
  const index = stringifyArticle(frontmatter, article.body);
  const written = parseArticle(index).body;
  if (written !== article.body) {
    return {
      from: article.slug,
      to,
      index,
      refreshed,
      refused: "rewriting the frontmatter would alter the body",
    };
  }
  return { from: article.slug, to, index, refreshed };
}

/**
 * Every collection in the vault (ADR 0029), or none when it has no
 * `collections/`.
 *
 * Throws on one it cannot read rather than skipping it. A migration that went
 * ahead without it would move articles out from under that collection's
 * members and leave them dangling, which is the thing reading collections here
 * exists to prevent — so an unreadable one stops the run before anything moves.
 */
export async function loadCollections(
  vault: string,
): Promise<ParsedCollection[]> {
  const dir = join(vault, COLLECTIONS_DIR);
  if (!existsSync(dir)) return [];
  const collections: ParsedCollection[] = [];
  for (const name of (await readdir(dir)).sort()) {
    if (!name.endsWith(".md")) continue;
    const path = join(dir, name);
    try {
      collections.push(
        parseCollection(
          name.slice(0, -".md".length),
          await readFile(path, "utf8"),
        ),
      );
    } catch (error) {
      throw new Error(
        `${path}: ${error instanceof Error ? error.message : String(error)} — fix it before migrating, or its members would be left behind`,
      );
    }
  }
  return collections;
}

/** A saved site, as `--recanonicalize` reads it (ADR 0055). */
export interface SavedSite {
  slug: string;
  body: string;
  frontmatter: SiteFrontmatter;
}

/**
 * A saved site's frontmatter for a changed identity rule (ADR 0055): what
 * `recanonicalize` does for an article, without the refresh. A site's title
 * and description are what the page said when it was saved, and nothing the
 * clipper reads afresh is a better answer to those, so there is no fetch.
 *
 * The address that was saved survives as `tiro.source_url` — it already
 * names the exact view when the save had one, and otherwise the old URL is
 * that address, since it is where the screenshot was taken.
 */
export async function recanonicalizeSite(
  site: SavedSite,
): Promise<Recanonicalization | null> {
  const url = normalizeUrl(site.frontmatter.url);
  const to = await slugForUrl(site.frontmatter.url);
  if (to === site.slug) return null;
  const frontmatter: SiteFrontmatter = {
    ...site.frontmatter,
    url,
    domain: new URL(url).hostname,
    tiro: {
      ...site.frontmatter.tiro,
      ...(site.frontmatter.tiro.source_url === undefined &&
      site.frontmatter.url !== url
        ? { source_url: site.frontmatter.url }
        : {}),
    },
  };
  const index = stringifySite(frontmatter, site.body);
  if (parseSite(index).body !== site.body) {
    return {
      from: site.slug,
      to,
      index,
      refreshed: [],
      refused: "rewriting the frontmatter would alter the body",
    };
  }
  return { from: site.slug, to, index, refreshed: [] };
}

/** Every saved site in the vault, or none when it has no `sites/`. */
async function loadSites(vault: string): Promise<SavedSite[]> {
  const root = join(vault, SITES_DIR);
  if (!existsSync(root)) return [];
  const sites: SavedSite[] = [];
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const path = join(root, entry.name, "index.md");
    if (!existsSync(path)) continue;
    try {
      const { frontmatter, body } = parseSite(await readFile(path, "utf-8"));
      sites.push({ slug: entry.name, body, frontmatter });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(
        `  ?  sites/${entry.name}: unreadable frontmatter (${reason})`,
      );
    }
  }
  return sites;
}

async function recanonicalizeAll(
  articles: Article[],
  sites: SavedSite[],
  args: ReturnType<typeof parseArgs>,
): Promise<{ failed: number }> {
  console.log(
    `Slug recanonicalization — ${articles.length} article(s)` +
      (args.write ? "" : " (reporting only; pass --write to apply)"),
  );
  const root = join(args.vault, "articles");
  // Held in memory and updated as articles move, report-only runs included, so
  // two moves touching one collection each see the other's result.
  let collections = await loadCollections(args.vault);
  let moved = 0;
  let failed = 0;
  for (const article of articles) {
    // Ask the cheap local question first. The slug is a hash of the article's
    // own URL, so whether it moves is knowable without the network — and a
    // migration touching two articles was fetching all thirty-six, each with a
    // 30-second timeout on a cold cache.
    if ((await slugForUrl(article.url)) === article.slug) continue;

    // Best-effort: a page that will not load costs the metadata refresh, not
    // the rename. Leaving the directory unmoved is the worse outcome — the
    // next clip of that page would create a second article beside it.
    let fresh: ClipPayload | null = null;
    let note = "";
    try {
      const url = sourceUrl(article);
      const html = await fetchPage(url, args.pages, article.slug);
      fresh = await clipHtml(html, url, clipPage);
    } catch (error) {
      note = ` (metadata left alone: ${error instanceof Error ? error.message : String(error)})`;
    }

    const plan = await recanonicalize(article, fresh);
    if (plan === null) continue;
    if (plan.refused !== undefined) {
      console.log(`  !  ${article.slug}: refused — ${plan.refused}`);
      failed++;
      continue;
    }
    const from = join(root, plan.from);
    const to = join(root, plan.to);
    // Before the report, not just before the write: a report is a prediction of
    // what `--write` will do, and this is a case where it would refuse. Counting
    // it as a move told the operator to expect a rename they would then be told
    // they could not have.
    if (existsSync(to)) {
      // rename onto an existing directory nests the source inside it instead
      // of failing — the same trap the 0007 layout migration documented.
      console.log(`  !  ${plan.to} already exists; left ${plan.from} in place`);
      failed++;
      continue;
    }

    moved++;
    const touched = renameCollectionMember(collections, plan.from, plan.to);
    collections = collections.map(
      (collection) => touched.find((c) => c.id === collection.id) ?? collection,
    );
    const fields =
      plan.refreshed.length === 0
        ? ""
        : ` — refreshes ${plan.refreshed.join(", ")}`;
    const carried =
      touched.length === 0
        ? ""
        : ` — carries it in collections ${touched.map((c) => c.id).join(", ")}`;
    console.log(`  ${plan.from}
    → ${plan.to}${fields}${carried}${note}`);
    if (!args.write) continue;

    // Written before the rename, not after: a crash between the two leaves the
    // article correct in the old directory, which this same mode fixes on the
    // next run. The other order leaves it moved and stale.
    //
    // The collections go in the same batch, for the same reason. Written first,
    // a crash leaves them naming a slug that does not exist yet, and the next
    // run moves the article onto it — renaming is a no-op the second time, so
    // the state converges. Written after, a crash leaves the article moved and
    // its collections naming the old slug, and nothing here would ever look at
    // that article again: its slug already matches.
    await writeTogether([
      [join(from, "index.md"), plan.index],
      ...touched.map(
        (collection) =>
          [
            join(args.vault, collectionPath(collection.id)),
            stringifyCollection(collection.frontmatter, collection.body),
          ] as const,
      ),
    ]);
    await rename(from, to);
  }

  // Saved sites, after the articles and against the same collections, so a
  // collection holding both sees both moves (ADR 0055). Named `sites/<slug>`
  // there, which is what keeps a site's move from touching the article of the
  // same slug.
  let sitesMoved = 0;
  for (const site of sites) {
    const plan = await recanonicalizeSite(site);
    if (plan === null) continue;
    const label = `${SITES_DIR}/${plan.from}`;
    if (plan.refused !== undefined) {
      console.log(`  !  ${label}: refused — ${plan.refused}`);
      failed++;
      continue;
    }
    const from = join(args.vault, SITES_DIR, plan.from);
    const to = join(args.vault, SITES_DIR, plan.to);
    if (existsSync(to)) {
      console.log(
        `  !  ${SITES_DIR}/${plan.to} already exists; left ${label} in place`,
      );
      failed++;
      continue;
    }
    sitesMoved++;
    const touched = renameCollectionMember(
      collections,
      siteRef(plan.from),
      siteRef(plan.to),
    );
    collections = collections.map(
      (collection) => touched.find((c) => c.id === collection.id) ?? collection,
    );
    const carried =
      touched.length === 0
        ? ""
        : ` — carries it in collections ${touched.map((c) => c.id).join(", ")}`;
    console.log(`  ${label}
    → ${SITES_DIR}/${plan.to}${carried}`);
    if (!args.write) continue;
    // Same order as an article's, for the same reason: a crash between the
    // write and the rename leaves the site right in its old directory.
    await writeTogether([
      [join(from, "index.md"), plan.index],
      ...touched.map(
        (collection) =>
          [
            join(args.vault, collectionPath(collection.id)),
            stringifyCollection(collection.frontmatter, collection.body),
          ] as const,
      ),
    ]);
    await rename(from, to);
  }

  const verb = args.write ? "moved" : "would move";
  console.log(
    `
${moved} of ${articles.length} article(s) ${verb}` +
      (sites.length > 0
        ? `, and ${sitesMoved} of ${sites.length} site(s)`
        : "") +
      (failed > 0 ? ` (${failed} refused)` : ""),
  );
  return { failed };
}

function parseArgs(argv: string[]) {
  const get = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i === -1 ? undefined : argv[i + 1];
  };
  const vault = get("vault");
  if (vault === undefined) {
    console.error(
      "usage: sweep --vault <dir> [--baseline <git-ref>] [--cache <dir>]\n" +
        "             [--pages <dir>] [--only <slug>] [--min-chars <n>]\n" +
        "       sweep --vault <dir> --fill-languages [--write] [--only <slug>]\n" +
        "       sweep --vault <dir> --fill-leads [--write] [--pages <dir>] [--only <slug>]\n" +
        "       sweep --vault <dir> --dek-from-excerpt <host> [--skip-url <regex>]\n" +
        "             [--write] [--pages <dir>]\n" +
        "       sweep --vault <dir> --recanonicalize [--write] [--only <slug>]",
    );
    process.exit(2);
  }
  // Absolute: a relative cache path resolves against the *importing module*
  // in a dynamic import(), not the working directory, so the baseline clipper
  // would be looked for beside this script.
  const cache = resolve(get("cache") ?? ".sweep-cache");
  const fillLanguages = argv.includes("--fill-languages");
  const recanonicalize = argv.includes("--recanonicalize");
  const fillLeads = argv.includes("--fill-leads");
  const dekFromExcerpt = get("dek-from-excerpt");
  const exclusive = [
    fillLanguages && "--fill-languages",
    recanonicalize && "--recanonicalize",
    fillLeads && "--fill-leads",
    dekFromExcerpt !== undefined && "--dek-from-excerpt",
    argv.includes("--baseline") && "--baseline",
  ].filter((name) => name !== false);
  if (exclusive.length > 1) {
    console.error(`${exclusive.join(" and ")} answer different questions`);
    process.exit(2);
  }
  const skip = get("skip-url");
  let skipUrl: RegExp | undefined;
  try {
    skipUrl = skip === undefined ? undefined : new RegExp(skip);
  } catch {
    console.error(`--skip-url is not a regular expression: ${skip}`);
    process.exit(2);
  }
  const saved = get("pages");
  return {
    vault,
    fillLanguages,
    recanonicalize,
    fillLeads,
    dekFromExcerpt,
    skipUrl,
    // Absolute for the same reason as the cache.
    saved: saved === undefined ? undefined : resolve(saved),
    // Reporting is the default because this is the one mode that writes to the
    // content repo, and the run that changes it should be one someone has read.
    write: argv.includes("--write"),
    baseline: get("baseline"),
    only: get("only"),
    // Pages and worktrees are kept apart because the documented way to refresh
    // pages is to delete them, and deleting a registered worktree's directory
    // leaves git refusing to re-create it at the same path.
    pages: join(cache, "pages"),
    baselines: join(cache, "baselines"),
    minChars: minChars(get("min-chars")),
  };
}

/**
 * `Number("abc")` is NaN, and every `length < NaN` is false — so a typo here
 * silently turned the shell detection off rather than complaining.
 */
function minChars(raw: string | undefined): number {
  if (raw === undefined) return 500;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    console.error(`--min-chars must be a non-negative number, got ${raw}`);
    process.exit(2);
  }
  return value;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let articles = await loadArticles(args.vault);
  if (args.only !== undefined) {
    articles = articles.filter((a) => a.slug.includes(args.only as string));
  }

  if (args.recanonicalize) {
    let sites = await loadSites(args.vault);
    if (args.only !== undefined) {
      sites = sites.filter((s) => s.slug.includes(args.only as string));
    }
    if (articles.length === 0 && sites.length === 0) {
      console.error("no articles matched");
      process.exit(2);
    }
    const { failed } = await recanonicalizeAll(articles, sites, args);
    if (failed > 0) process.exit(1);
    return;
  }

  // Every other mode replays articles; saved sites have no clip to replay.
  if (articles.length === 0) {
    console.error("no articles matched");
    process.exit(2);
  }

  // Past this point every mode replays a clip, so the articles that cannot be
  // replayed drop out here rather than failing one by one below.
  const unreplayable = articles.length - articles.filter(isReplayable).length;
  if (unreplayable > 0) {
    articles = articles.filter(isReplayable);
    console.log(
      `Skipping ${unreplayable} PDF article(s): their bodies were built from a text layer, not clipped from HTML.`,
    );
    if (articles.length === 0) {
      console.error("no replayable articles matched");
      process.exit(2);
    }
  }

  if (args.fillLeads) {
    const { failed } = await fillLeads(articles, args);
    if (failed === articles.length) process.exit(1);
    return;
  }

  if (args.dekFromExcerpt !== undefined) {
    const { refused } = await dekFromExcerpt(
      articles,
      args,
      args.dekFromExcerpt,
    );
    if (refused) process.exit(1);
    return;
  }

  if (args.fillLanguages) {
    const { failed } = await fillLanguages(articles, args);
    // Same reasoning as the sweep's own guard below: some articles failing is
    // information about those articles, all of them failing is information
    // about the invocation and must not read as a clean run to a caller that
    // only checks the status.
    if (failed === articles.length) process.exit(1);
    return;
  }

  // Resolved once: importing the baseline clipper is the only part that can
  // fail for reasons that have nothing to do with any article.
  let baselineClip: Clip | null = null;
  if (args.baseline !== undefined) {
    try {
      baselineClip = await loadBaseline(args.baseline, args.baselines);
    } catch (error) {
      // A ref that cannot be loaded is an operator error, not a stack trace.
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(2);
    }
  }

  console.log(
    baselineClip === null
      ? `Re-clip advisor — ${articles.length} article(s), vault body and title vs a fresh clip`
      : `Regression sweep — ${articles.length} article(s), ${args.baseline} vs working tree`,
  );

  let changed = 0;
  let failed = 0;
  let thin = 0;
  for (const article of articles) {
    let after: string;
    let before: string;
    let titleAfter: string;
    let titleBefore: string;
    try {
      const url = sourceUrl(article);
      const html = await pageFor(article, args);
      const fresh = await clipHtml(html, url, clipPage);
      after = fresh.markdown;
      titleAfter = fresh.title.trim();
      if (baselineClip === null) {
        before = article.body;
        titleBefore = article.frontmatter.title;
      } else {
        const old = await clipHtml(html, url, baselineClip);
        before = old.markdown;
        titleBefore = old.title.trim();
      }
    } catch (error) {
      // Neither a page that will not load nor one that will not clip is a
      // finding about the corpus, and neither may stop the rest being reported.
      const reason = error instanceof Error ? error.message : String(error);
      console.log(`  ?  ${article.slug}: ${reason}`);
      failed++;
      continue;
    }

    // The title is reported beside the body because nothing else would show
    // it: every count below reads the body, so a change to how the clipper
    // titles a page — ADR 0042 moved 44 Atlantic articles — swept clean. In
    // advisor mode the committed title is what a re-clip would overwrite, a
    // hand-edited one included.
    const retitled =
      titleBefore === titleAfter
        ? null
        : `title ${JSON.stringify(titleBefore)} → ${JSON.stringify(titleAfter)}`;

    // A page whose article is built in JavaScript arrives as a shell, and its
    // "losses" are the sweep's blind spot rather than the clipper's doing.
    //
    // In baseline mode both sides read the *same* fetched HTML, so a baseline
    // that got 10,000 characters out of it is proof the page is readable — and
    // a working tree that gets zero from it is the most catastrophic regression
    // the clipper can have, not a shell. Requiring both to be thin is what
    // keeps this heuristic from hiding exactly what the tool is for. In advisor
    // mode there is no such proof: the committed body was clipped from Chrome's
    // rendered DOM, which this cannot see, so the fresh clip stands alone.
    const bothThin = baselineClip === null || before.length < args.minChars;
    if (after.length < args.minChars && bothThin) {
      // A shell's body cannot be compared, but in baseline mode its title can:
      // both sides read the same HTML, and a title comes from metadata that a
      // client-rendered page serves like any other. In advisor mode the
      // committed title was read from the rendered page, whose `<h1>` a shell
      // lacks, so a difference there says nothing about the clipper.
      if (baselineClip !== null && retitled !== null) {
        changed++;
        console.log(
          `  ${article.slug}: ${retitled} (body too thin to compare)`,
        );
        continue;
      }
      console.log(
        `  ?  ${article.slug}: clipped to ${after.length} chars — likely client-rendered, ignore its delta`,
      );
      thin++;
      continue;
    }

    const delta = describe(countMarkdown(before), countMarkdown(after));
    // The advisor's body always differs as text — the committed body was
    // clipped from Chrome's DOM, this one from raw HTML — so only its counts
    // are a finding. A regression sweep's two clips read the same HTML, and
    // any difference at all is one.
    // A lead the working tree recovered (ADR 0052) is a prefix and nothing
    // else, and says so, so "additions only at the top" can be read off the
    // report rather than taken on trust; any other change still reads as one.
    const prepended =
      baselineClip !== null && before !== after && after.endsWith(before)
        ? after.slice(0, after.length - before.length).trim()
        : null;
    const body =
      baselineClip === null
        ? delta
        : before === after
          ? null
          : prepended !== null
            ? `lead prepended${delta === null ? "" : ` (${delta})`}: ${JSON.stringify(prepended.replace(/\s+/g, " ").slice(0, 70))}`
            : (delta ?? "text differs");
    if (body === null && retitled === null) continue;

    changed++;
    console.log(
      `  ${article.slug}: ${[body, retitled].filter((part) => part !== null).join("; ")}`,
    );
  }

  const scope = baselineClip === null ? "would change" : "differ";
  const notes = [
    failed > 0 ? `${failed} could not be read` : "",
    thin > 0 ? `${thin} likely client-rendered` : "",
  ].filter((n) => n !== "");
  console.log(
    `\n${changed} of ${articles.length} ${scope}` +
      (notes.length > 0 ? ` (${notes.join(", ")})` : ""),
  );

  // Some articles failing is information about those articles. *No* article
  // being comparable is information about the invocation — a wrong --vault, no
  // network, a corpus this cannot read — and must not read as a clean sweep to
  // a caller that only checks the status. A page skipped as a shell is as
  // uncompared as one that would not load, so both count.
  if (failed + thin === articles.length) process.exit(1);
}

/**
 * Import the clipper as of a git ref, via a worktree.
 *
 * A worktree rather than `git show`, because the pipeline is several modules
 * importing each other by relative path.
 *
 * Keyed by the resolved commit, never by the ref that named it. A directory
 * called `baseline-main` is right exactly until `main` moves, and then every
 * later run silently compares against a commit nobody asked for — the worst
 * failure available to a tool whose whole job is telling you what changed.
 */
async function loadBaseline(ref: string, baselines: string): Promise<Clip> {
  const { $ } = await import("bun");
  const sha = (await $`git rev-parse ${ref}^{commit}`.text()).trim();
  const dir = join(baselines, sha);
  // Clears entries whose directory was deleted by hand; without it git refuses
  // to re-create a worktree at a path it still has registered.
  await $`git worktree prune`.quiet();
  if (!existsSync(dir)) {
    await mkdir(baselines, { recursive: true });
    await $`git worktree add --detach ${dir} ${sha}`.quiet();
  }

  // The worktree has no node_modules, so both sides of the comparison import
  // the working tree's dependencies. Say so when that is load-bearing rather
  // than letting a dependency bump read as "no change".
  const root = (await $`git rev-parse --show-toplevel`.text()).trim();
  const theirs = await $`git show ${sha}:bun.lock`.text().catch(() => "");
  const ours = await readFile(join(root, "bun.lock"), "utf-8").catch(() => "");
  if (theirs !== "" && theirs !== ours) {
    console.warn(
      `  ! ${ref} has a different bun.lock, and both sides of this comparison\n` +
        "    import the working tree's dependencies — a dependency change will\n" +
        "    read as byte-identical here.",
    );
  }

  // Where the clipper lived at that ref: in its own package since ADR 0034,
  // in the extension before it. Newest first, so a ref from either side of
  // the move can be compared against today.
  const entry = [
    "packages/clip/src/clip-page.ts",
    "apps/extension/src/clip-page.ts",
  ]
    .map((path) => join(dir, path))
    .find((path) => existsSync(path));
  if (entry === undefined) {
    // Before clip-page.ts existed the pipeline lived inside the injected IIFE,
    // which cannot be imported. Say so rather than failing on a module error.
    throw new Error(
      `${ref} (${sha.slice(0, 8)}) predates clip-page.ts, so its clipper cannot be imported`,
    );
  }
  const module = (await import(pathToFileURL(entry).href)) as {
    clipPage: Clip;
  };
  return module.clipPage;
}

// Guarded so the pure helpers above can be imported by tests without the
// script fetching a corpus as a side effect of the import.
if (import.meta.main) await main();
