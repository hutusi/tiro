import { Readability } from "@mozilla/readability";
import { parseGitHubMarkdownUrl } from "@tiro/shared";
import { articleLeadIn, readLeadEvidence } from "./article-lead.ts";
import { placeAnchorsIn } from "./dom/anchors.ts";
import {
  type DroppedAsides,
  dropAppendedAsides,
  watchChosenArticle,
} from "./dom/asides.ts";
import { numberedFigures } from "./dom/chart-figures.ts";
import {
  addsOnlyTabs,
  hasClosedTabs,
  nameTabs,
  openClosedTabs,
  settleTabs,
  type TabNames,
} from "./dom/closed-tabs.ts";
import { restoreCodeLanguagesIn } from "./dom/code-languages.ts";
import { firstParagraphText } from "./dom/excerpt.ts";
import { foldFiguresIn } from "./dom/figures.ts";
import { hasLatexmlFullText, readLatexmlMetadata } from "./dom/latexml.ts";
import { keepMediaBoxesThroughCleanup } from "./dom/media-boxes.ts";
import { excerptWithoutPlaceholders } from "./dom/placeholders.ts";
import { scriptFiguresIn } from "./dom/script-figures.ts";
import { VIDEO_EMBEDS, videosAsPostersIn } from "./dom/videos.ts";
import { type ClipOptions, prepareForClipping } from "./dom-prepare.ts";
import { clipHackerNewsItem, isHackerNewsItem } from "./hacker-news.ts";
import { htmlToMarkdown } from "./markdown.ts";
import { pageDescription } from "./page-claims.ts";
import type { ClipPayload } from "./payload.ts";
import { pictureEssayIn } from "./picture-essay.ts";
import {
  normalizeSourceMarkdown,
  plainTextMarkdownSource,
} from "./plain-markdown.ts";
import { chooseTitle, readTitleEvidence, takeXArticleTitle } from "./title.ts";

/**
 * Turn a page into the article Tiro stores. The whole clip, in one place.
 *
 * Split out of `clipper.ts` so that nothing has to *re-implement* this order
 * to exercise it. The order is the load-bearing part — preparation before
 * Readability so a formula it prunes is already recovered (ADR 0003), folding
 * after it so the fold cannot change what Readability selected on (ADR 0011) —
 * and it was previously written out again in the sweep script and in three test
 * helpers. Every one of those was a copy that could drift from the clipper
 * while still passing, and a sweep that clips differently from the extension
 * reports on a pipeline nobody ships.
 *
 * Takes the document it should read rather than reaching for a global, and
 * returns the payload rather than sending it: the extension's messaging is the
 * one part of a clip that cannot run outside a page.
 *
 * Three document shapes leave before any of that order runs. Chrome's PDF
 * viewer has no body to read at all, and goes to `clipPdfViewer`. A markdown
 * file Chrome is showing as text is already the thing being converted *to*, and
 * goes to `clipMarkdownFile` below. A Hacker News thread is a table Readability
 * cannot read, and goes to `clipHackerNewsItem`.
 *
 * Mutates `doc`. Readability consumes what it parses, so callers with a live
 * page must pass a clone.
 */
export function clipPage(
  doc: Document,
  url: string,
  options: ClipOptions = {},
): ClipPayload {
  // Asked before anything rewrites the DOM: the answer is about the document
  // that arrived, and `unwrapMediaWrappers` is entitled to remove the embed
  // the older viewer's shell is recognised by.
  if (isPdfViewerDocument(doc)) return clipPdfViewer(doc, url);
  // Asked for the same reason, and answered first: this document is not a page
  // that happens to contain markdown, it *is* a markdown file, and every step
  // below would spend its effort converting something that needs no conversion.
  // `prepareForClipping` in particular would synthesize a `<code>` inside the
  // viewer's `<pre>` and hand Turndown one fence around the whole document.
  const source = plainTextMarkdownSource(doc, url);
  if (source !== null) return clipMarkdownFile(source, url);
  // A Hacker News thread is a flat table Readability reads as layout, keeping
  // each comment's header and pruning its text (ADR 0038). Asked before the
  // repair below, which would rewrite the rows this reads.
  if (isHackerNewsItem(doc)) return clipHackerNewsItem(doc, url);
  if (!hasClosedTabs(doc)) return clipDocument(doc, url, options).payload;
  // Twice for a page with closed tabs (ADR 0059): as it stands, and with them
  // opened. The second is taken only where it is the first with tabs added,
  // and then only for its body, and the lead as that body begins with it — what
  // the page is called, and who wrote it, is never a tab's to say.
  const copy = doc.cloneNode(true) as Document;
  const clipped = clipDocument(doc, url, options);
  if (clipped.article === null) return clipped.payload;
  // Before a tab is opened, since what is dropped as one is can be a chart, and
  // the extension numbered the page as it stood.
  const figures = numberedFigures(copy);
  const names = openClosedTabs(copy);
  const opened = clipDocument(copy, url, options, { names, figures });
  if (
    opened.article === null ||
    !addsOnlyTabs(copy, clipped.article, opened.article)
  ) {
    return clipped.payload;
  }
  // The figures offered are the first clip's: one in a tab this opened is not
  // on screen, so Clip would wait for a drawing that never comes. The pictures
  // used are the second's: a reader can turn to another tab while Clip takes
  // them, and one already taken is still of its chart.
  const { markdown, hasMath, lead, snapshots } = opened.payload;
  return { ...clipped.payload, markdown, hasMath, lead, snapshots };
}

/** What a clip of a page with its tabs opened needs from before they were. */
interface OpenedTabs {
  names: TabNames;
  figures: ReadonlyMap<Element, number>;
}

/**
 * An ordinary page, clipped: the order `clipPage` describes, from preparation
 * to markdown. With the article itself, its lead in front and its videos and
 * charts already the links and pictures they are saved as, or `null` where the
 * clip is not of that — it failed, or the page's pictures were taken instead.
 */
function clipDocument(
  doc: Document,
  url: string,
  options: ClipOptions,
  tabs?: OpenedTabs,
): { payload: ClipPayload; article: string | null } {
  // Recover math and code languages first — Readability prunes low-text
  // subtrees, and a formula it drops cannot be recovered afterwards.
  prepareForClipping(doc, options, tabs?.figures);
  if (tabs !== undefined) settleTabs(doc);
  // Before Readability, which consumes the document — and after preparation, so
  // a formula in a title or abstract is already a marker rather than MathML.
  const latexml = readLatexmlMetadata(doc);
  // Whether this document *is* the paper, rather than a page about it. The
  // popup needs it to decide whether clipping the tab would file a lesser body
  // under a paper's canonical slug — see `isSourceBody` in the extension's
  // `clip-candidate.ts`.
  const latexmlFullText = hasLatexmlFullText(doc);
  // An X Article's headline, which X labels and nothing else on the rendered
  // page names (ADR 0043). Taken out before Readability, so the body does not
  // open with it.
  const xArticleTitle = takeXArticleTitle(doc);
  // The headline the page shows, and what its metadata says the title is —
  // before Readability, which removes the `<h1>` along with the rest of the
  // page around the article (ADR 0042).
  const titleEvidence = readTitleEvidence(doc);
  // What the page says its dek and lead picture are — before Readability,
  // which deletes every JSON-LD script, and from the head, which the snapshot
  // below does not hold (ADR 0052).
  const leadEvidence = readLeadEvidence(doc, url);
  // From the head, which Readability does not keep: what the page says it is,
  // for a page saved as a site rather than clipped (ADR 0055).
  const description = pageDescription(doc);
  // Snapshot before Readability, which consumes the document. Serializing
  // always costs less than a second cloneNode, and the fallback needs the
  // prepared DOM as much as the happy path does.
  const preparedBody = doc.body?.innerHTML ?? "";
  let article: ReturnType<Readability<string>["parse"]> = null;
  let dropped: DroppedAsides = { firstParagraph: null };
  try {
    // Told which players to keep in the very terms the pass after it converts
    // them by, so the two agree on what an embed is (`VIDEO_EMBEDS`).
    const reader = new Readability(doc, {
      allowedVideoRegex: VIDEO_EMBEDS,
      // Its article is handed over whole here, the article it chose marked
      // as it chose it, which is what tells an aside it appended beside the
      // article from one that is the article (`dropAppendedAsides`).
      serializer: (node) => {
        const element = node as Element;
        dropped = dropAppendedAsides(element);
        return element.innerHTML;
      },
    });
    watchChosenArticle(reader);
    // After the choice, before the clean-up that deletes a box for saying
    // `media`: the weight that deletes it also scores candidates, so the
    // repair must not run before the article is chosen.
    keepMediaBoxesThroughCleanup(reader);
    article = reader.parse();
  } catch {
    article = null;
  }

  const readabilityFailed = article?.content == null || article.content === "";
  // A page of pictures and no prose gives Readability nothing to score, so it
  // chooses something else — on Ways of Seeing, the site header — and the
  // pictures that are the article are what it leaves out (pictureEssayIn).
  const essay = readabilityFailed
    ? null
    : pictureEssayIn(article?.content ?? "", preparedBody, doc, url);
  const title =
    latexml?.title ??
    xArticleTitle ??
    (chooseTitle((article?.title ?? "").trim(), titleEvidence).trim() ||
      doc.title);
  // The dek and lead picture a header beside the body held, which Readability
  // never looked at (ADR 0052). Not for a picture essay, which is already
  // the page's pictures, nor a LaTeXML paper, whose abstract is its own.
  const lead =
    readabilityFailed ||
    essay !== null ||
    latexml !== null ||
    options.recoverLead === false
      ? ""
      : articleLeadIn({
          chosen: article?.content ?? "",
          preparedBody,
          doc,
          pageUrl: url,
          title,
          titleClaims: titleEvidence.claims,
          evidence: leadEvidence,
        });
  // Readability resolves relative URLs to absolute ones; the raw-body
  // fallback does not, which is one reason the failure is flagged.
  const extracted = readabilityFailed
    ? preparedBody
    : (essay ?? lead + (article?.content ?? ""));
  // Every pass after Readability, in its order (`convertArticle`).
  const { markdown, hasMath, drawn } = convertArticle(
    extracted,
    doc,
    url,
    tabs?.names,
  );
  // The lead on its own, for a repair that adds it to an article already
  // saved (ADR 0053): what converting the article with the lead added in
  // front of converting it without. Every pass after Readability works block
  // by block, so that is a prefix; should it ever not be one, no lead is
  // reported rather than a guess at where it ends.
  let leadMarkdown = "";
  if (lead !== "") {
    const without = convertArticle(
      article?.content ?? "",
      doc,
      url,
      tabs?.names,
    ).markdown;
    if (without !== "" && markdown.endsWith(without)) {
      leadMarkdown = markdown.slice(0, markdown.length - without.length).trim();
    }
  }

  // LaTeXML wins where it answered, because it read the paper's own markup
  // while Readability guessed from rendered text. These pages carry no <meta>
  // at all, so its byline heuristic scrapes the author block — affiliations,
  // `†thanks:` notes and all.
  const payload: ClipPayload = {
    url,
    title,
    excerpt:
      latexml?.excerpt ??
      excerptBesideEssay(
        excerptWithoutPlaceholders(
          readExcerpt(
            article?.excerpt ?? "",
            article?.content ?? "",
            dropped,
            doc,
          ),
          article?.content ?? "",
          doc,
        ),
        article?.content ?? "",
        essay,
        doc,
      ).trim(),
    author: latexml?.author ?? (article?.byline ?? "").trim(),
    markdown,
    readabilityFailed,
    hasMath,
    pdfViewer: false,
    latexmlFullText,
    markdownSource: false,
    scriptFigures: drawn.figures,
    snapshots: drawn.snapshots,
    lead: leadMarkdown,
    description,
  };
  return {
    payload,
    article: readabilityFailed || essay !== null ? null : drawn.html,
  };
}

/**
 * Article HTML to the markdown Tiro stores, through every pass that runs after
 * Readability, in the order the comments in `clipPage` explain. A function so
 * the lead can be converted with and without, never two copies of the order.
 *
 * Figures fold only now: doing it before Readability replaces the elements
 * carrying the attributes it selects on, which republished hidden images
 * (ADR 0011, foldFiguresIn). Fence languages are restored here for the
 * mirror-image reason: Readability strips the class Turndown reads them from,
 * so they cross it on a `data-*` marker and become a class again once it is
 * out of the way. Anchors are placed between the two: a `<figure id>` resolves
 * to its caption, and folding then carries the anchor into the caption half
 * of the paragraph it builds, where the picture is still the first thing in
 * it. Videos — and the embedded players Readability kept — become linked
 * posters before any of it, so that a video's figure is an image figure by the
 * time the fold looks (videosAsPostersIn). A figure the page draws with script
 * becomes a described link just after, and before the anchors, which place the
 * one it carries over (scriptFiguresIn).
 *
 * hasMath comes from the HTML actually being converted, so a formula
 * Readability discarded with the page furniture cannot set the flag.
 */
function convertArticle(
  extracted: string,
  doc: Document,
  url: string,
  tabs?: TabNames,
) {
  const drawn = scriptFiguresIn(
    videosAsPostersIn(extracted, doc, url),
    doc,
    url,
  );
  const named =
    tabs === undefined ? drawn.html : nameTabs(drawn.html, tabs, doc);
  const html = foldFiguresIn(
    placeAnchorsIn(restoreCodeLanguagesIn(named, doc), doc),
    doc,
  );
  return { ...htmlToMarkdown(html), drawn };
}

/**
 * The clip of a tab showing Chrome's PDF viewer: an identity and a name.
 *
 * Nothing else is in reach — the text is drawn by a viewer the DOM cannot see —
 * so the popup commits a stub and the processor builds the body from the
 * document's text layer (ADR 0026). Readability is not asked: whatever it made
 * of the shell would be discarded, and the flags describing it would be claims
 * about text nothing here has seen.
 *
 * Named after the file rather than left to fall back to the host. The viewer's
 * document carries no title — `document.title` is empty on Chrome's current
 * viewer, whatever the PDF's own `/Title` says — and the host is what every PDF
 * from one site would then share. The processor replaces this with the
 * document's `/Title` once it has the bytes, treating the file name as the
 * placeholder it is.
 */
function clipPdfViewer(doc: Document, url: string): ClipPayload {
  return {
    url,
    title: doc.title.trim() || fileStem(url),
    excerpt: "",
    author: "",
    markdown: "",
    readabilityFailed: false,
    hasMath: false,
    pdfViewer: true,
    latexmlFullText: false,
    markdownSource: false,
  };
}

/**
 * The document types Chrome's PDF viewer renders — what `navigator.mimeTypes`
 * lists while the viewer is enabled. With it disabled a PDF downloads, and
 * there is no tab to clip at all.
 */
const PDF_VIEWER_TYPES = new Set(["application/pdf", "text/pdf"]);

/**
 * True when the document is Chrome's PDF viewer rather than a page.
 *
 * The bytes are rendered by a viewer the DOM cannot see, so nothing here can
 * extract that text — and a clip that does not know it is looking at one
 * commits an empty article with `readability_failed: true`.
 *
 * Asked of the content type first, because the shell's shape is Chrome's to
 * change and it has. The out-of-process viewer (Chrome 154, measured
 * 2026-10-03) leaves no `<embed>` in the DOM at all: the head links the
 * viewer's own `pdf_embedder.css` and the body holds whatever other extensions
 * injected. The shape test below never matched it, and every web PDF clipped on
 * that Chrome went into the vault empty. The type is the response's, carried by
 * the clone `clipper.ts` hands over (checked in Chrome), and a page that merely
 * embeds a PDF is `text/html` — so the attachment cases the shape test guards
 * stay pages without any help.
 *
 * The shape is still asked, for the viewer that came before: it rewrote the
 * response into an HTML shell whose body is a single
 * `<embed type="application/pdf">`, typed `text/html`, so there the shape is the
 * only signal. Described by shape as well as emptiness, because emptiness alone
 * is not the viewer: a poster or a figure gallery can carry a PDF attachment and
 * almost no prose, and refusing that would lose a clip the pipeline handles
 * fine.
 */
export function isPdfViewerDocument(doc: Document): boolean {
  if (PDF_VIEWER_TYPES.has(doc.contentType)) return true;
  const embed = doc.querySelector(
    'embed[type="application/pdf"], object[type="application/pdf"]',
  );
  if (embed === null) return false;
  // The shell puts the embed straight in the body; one nested inside an article
  // is a page carrying an attachment.
  if (embed.parentElement !== doc.body) return false;
  // And nothing beside it says anything. Written as "no sibling carries text"
  // rather than "the embed is the body's only child", because another
  // extension's injected element is a sibling this never sees coming — that
  // exact count is what silently stopped markdown clipping working. A heading
  // beside the embed still fails, which is the case the test below is for.
  const beside = Array.from(doc.body?.children ?? []).filter(
    (element) => element !== embed,
  );
  if (beside.some((element) => (element.textContent ?? "").trim() !== "")) {
    return false;
  }
  // Still asked, and not redundant: a bare text node beside the embed is not an
  // element and so appears in neither `children` nor the scan above.
  const text = (doc.body?.textContent ?? "").replace(/\s+/g, " ").trim();
  return text.length < 200;
}

/**
 * Clip a markdown file from its bytes, skipping the HTML pipeline entirely.
 *
 * The other entry point, and the one thing `clipPage` delegates rather than
 * does: the same file reaches Tiro either as the `<pre>` of a tab on
 * `raw.githubusercontent.com` or as text fetched for a `github.com` blob page,
 * and those must produce the same article.
 *
 * `baseUrl` is where the bytes live and `url` is where the article is filed —
 * different for a blob, on purpose. A repo-relative image resolved against the
 * blob page would point at an HTML page; against the raw URL it points at the
 * image.
 *
 * `readabilityFailed` is false because Readability was never asked, and what
 * the flag warns a reader about — a raw body whose relative URLs were never
 * absolutized — is precisely what this path does absolutize. `hasMath` stays
 * unset: the flag promises that every literal `$` in prose was escaped, and
 * that promise is kept by a Turndown escape hook this path does not run, so
 * claiming it would turn "$5 to $10" into a formula. `$$…$$` still renders,
 * for every article, flag or no flag.
 */
export function clipMarkdownFile(
  text: string,
  url: string,
  baseUrl: string = url,
): ClipPayload {
  const source = normalizeSourceMarkdown(text, baseUrl);
  return {
    url,
    title: source.title ?? fallbackTitle(url),
    excerpt: source.excerpt,
    // A file names no byline. Readability's heuristic scrapes one out of
    // rendered prose, and there is no rendered prose here to be wrong about.
    author: "",
    markdown: source.markdown,
    readabilityFailed: false,
    hasMath: false,
    pdfViewer: false,
    latexmlFullText: false,
    markdownSource: true,
  };
}

/**
 * What to call a file that names no title of its own.
 *
 * Anything but the hostname, which is what the clipper fell back to and what
 * put `raw.githubusercontent.com` on an article in the vault. A repository's
 * README is the repository as far as a title goes; every other file is worth
 * naming.
 */
function fallbackTitle(url: string): string {
  const stem = fileStem(url);
  const doc = parseGitHubMarkdownUrl(url);
  if (doc === null) return stem;
  const repo = `${doc.owner}/${doc.repo}`;
  return /^readme$/i.test(stem) ? repo : `${repo}: ${stem}`;
}

/**
 * The last path segment of `url`, decoded, without its extension — what a clip
 * is named when the document names nothing. Exported because the processor has
 * to recognise exactly this name as a placeholder (`isPlaceholderTitle`).
 */
export function fileStem(url: string): string {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return "";
  }
  const segments = pathname.split("/").filter((part) => part !== "");
  const name = segments[segments.length - 1] ?? "";
  let decoded = name;
  try {
    decoded = decodeURIComponent(name);
  } catch {
    // A malformed escape is not worth losing the title over.
  }
  return decoded.replace(/\.[^.]*$/, "");
}

/**
 * Readability's excerpt, unless it was read out of an aside that has since
 * been dropped (`dropAppendedAsides`): with no description in the page's
 * metadata it takes the article's first paragraph, before the serializer runs.
 * Then it is the first paragraph that is left, the one it would have taken.
 * Compared only when the dropped aside held that paragraph, so an authored
 * description that happens to read the same is the one risk, and a remote one.
 */
function readExcerpt(
  excerpt: string,
  content: string,
  dropped: DroppedAsides,
  doc: Document,
): string {
  if (dropped.firstParagraph === null) return excerpt;
  if (excerpt.trim() !== dropped.firstParagraph) return excerpt;
  return firstParagraphText(content, doc);
}

/**
 * Readability's excerpt, unless it was read out of the choice a picture essay
 * replaced (`pictureEssayIn`). With no description in the page's metadata it
 * takes the first paragraph of what it chose, and what it chose there was not
 * the article — a site header's tagline, say. Then it is the essay's own
 * first paragraph, which for pictures alone is usually none at all. Compared
 * as `readExcerpt` compares, with the same one remote risk.
 */
function excerptBesideEssay(
  excerpt: string,
  chosen: string,
  essay: string | null,
  doc: Document,
): string {
  if (essay === null || excerpt.trim() === "") return excerpt;
  if (excerpt.trim() !== firstParagraphText(chosen, doc)) return excerpt;
  return firstParagraphText(essay, doc);
}
