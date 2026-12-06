/**
 * What a reader sees when a hotlinked picture fails: its alt text, quietly,
 * instead of the browser's broken-image icon.
 *
 * A picture the processor could not download stays a hotlink, and a hotlink
 * can die after the fact: the site that served it moves or deletes it. In
 * December 2026, 34 of them failed in Chrome across 15 articles. One with
 * alt text showed a broken icon beside it ("Endangered flying"); one without
 * took up no space and left its caption standing alone.
 *
 * Runs in the reader's browser, after the server-side render and its sanitize
 * step (invariant 5). It writes text with `textContent`, never as markup, so
 * nothing in an alt can become HTML.
 *
 * The article page inlines this function's own source into its `<head>`
 * (`String(installImageFallback)`), so it must stay self-contained: no
 * imports, nothing from module scope, only what a browser has. In the head,
 * the listener exists before the first picture is parsed, so no failure can
 * happen before it.
 *
 * Only a picture loaded from another origin is touched, judged by the URL the
 * browser actually chose: a `<picture>`'s `<source srcset>` survives sanitize,
 * so that can differ from the `<img src>`. A vault asset this site serves is
 * never meant to fail, so a broken one stays visible as the bug it is.
 *
 * What the picture did besides showing itself is kept:
 * - **An id** moves to the replacement, because in-article links are
 *   rewritten to point at it (ADR 0024). With nothing to show, the
 *   replacement is an empty span that is still a target.
 * - **A link it was the whole of** stays clickable: with no alt, the label is
 *   the link's host, or the address of a `mailto:` or `xmpp:` link, the two
 *   schemes without a host that sanitize keeps. The link is marked
 *   `data-image-failed`, so a video link's play badge, drawn over the
 *   picture, is not drawn over the text.
 */
export function installImageFallback(doc: Document): void {
  // Capture: an image's error event does not bubble.
  doc.addEventListener(
    "error",
    (event) => {
      const img = event.target as HTMLImageElement | null;
      if (img?.tagName !== "IMG" || !img.isConnected) return;
      const url = img.currentSrc || img.getAttribute("src");
      if (!url) return;
      let origin: string;
      try {
        origin = new URL(url, doc.baseURI).origin;
      } catch {
        return;
      }
      if (origin === doc.location.origin) return;

      const link = img.closest("a[href]");
      // The picture is the link's only content when nothing else in it shows.
      const wholeOfLink =
        link !== null &&
        link.querySelectorAll("img").length === 1 &&
        (link.textContent ?? "").trim() === "";
      let label = (img.getAttribute("alt") ?? "").trim();
      if (label === "" && wholeOfLink) {
        // The host, or for a `mailto:` or `xmpp:` link, which has none, the
        // address itself: either way something visible to click.
        const href = link.getAttribute("href") ?? "";
        try {
          const target = new URL(href, doc.baseURI);
          label = target.hostname || target.pathname;
        } catch {
          label = "";
        }
        if (label === "") label = href;
      }
      if (link !== null) link.setAttribute("data-image-failed", "");
      if (label === "" && img.id === "") {
        img.remove();
        return;
      }
      const text = doc.createElement("span");
      text.className = "img-fallback";
      text.textContent = label;
      if (img.id !== "") text.id = img.id;
      img.replaceWith(text);
    },
    true,
  );
}
