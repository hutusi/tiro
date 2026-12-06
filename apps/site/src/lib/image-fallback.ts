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
 * step (invariant 5). It writes the alt text with `textContent`, never as
 * markup, so nothing in an alt can become HTML.
 *
 * The article page inlines this function's own source into its `<head>`
 * (`String(installImageFallback)`), so it must stay self-contained: no
 * imports, nothing from module scope, only what a browser has. In the head,
 * the listener exists before the first picture is parsed, so no failure can
 * happen before it.
 *
 * Only a picture from another origin is touched. A vault asset this site
 * serves is never meant to fail, so a broken one stays visible as the bug it
 * is.
 */
export function installImageFallback(doc: Document): void {
  // Capture: an image's error event does not bubble.
  doc.addEventListener(
    "error",
    (event) => {
      const img = event.target as HTMLImageElement | null;
      if (img?.tagName !== "IMG" || !img.isConnected) return;
      const src = img.getAttribute("src");
      if (src === null) return;
      let origin: string;
      try {
        origin = new URL(src, doc.baseURI).origin;
      } catch {
        return;
      }
      if (origin === doc.location.origin) return;
      const alt = (img.getAttribute("alt") ?? "").trim();
      if (alt === "") {
        img.remove();
        return;
      }
      const text = doc.createElement("span");
      text.className = "img-fallback";
      text.textContent = alt;
      img.replaceWith(text);
    },
    true,
  );
}
