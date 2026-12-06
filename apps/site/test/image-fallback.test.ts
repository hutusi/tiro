import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { installImageFallback } from "../src/lib/image-fallback.ts";
import { renderBlockHtml } from "../src/lib/render.ts";

/**
 * A page with the fallback installed the way the article page installs it:
 * from the function's own source, so these tests also prove that source is
 * self-contained.
 */
function page(body: string) {
  const window = new Window({ url: "https://tiro.ainaive.com/articles/x/" });
  window.document.body.innerHTML = body;
  new Function("document", `(${String(installImageFallback)})(document);`)(
    window.document,
  );
  const fail = (selector: string) => {
    const img = window.document.querySelector(selector);
    if (img === null) throw new Error(`no ${selector}`);
    img.dispatchEvent(new window.Event("error"));
  };
  return { window, document: window.document, fail };
}

describe("installImageFallback", () => {
  test("a failed hotlink with alt text becomes that text", () => {
    const { document, fail } = page(
      '<p><img id="a" src="https://www.theatlantic.com/past/x.gif" alt=" Endangered flying "></p>',
    );
    fail("#a");
    expect(document.querySelector("img")).toBeNull();
    const text = document.querySelector("span.img-fallback");
    expect(text?.textContent).toBe("Endangered flying");
  });

  test("a failed hotlink without alt text goes, and its caption stays", () => {
    const { document, fail } = page(
      '<figure><img class="t" src="https://cdn.example.com/a.jpg" alt=""><figcaption>The author’s son</figcaption></figure>',
    );
    fail(".t");
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector(".img-fallback")).toBeNull();
    expect(document.querySelector("figcaption")?.textContent).toBe(
      "The author’s son",
    );
  });

  test("alt text is written as text, never as markup", () => {
    const { document, fail } = page(
      '<p><img id="a" src="https://cdn.example.com/a.jpg" alt="<b>bold</b>"></p>',
    );
    fail("#a");
    expect(document.querySelector("b")).toBeNull();
    expect(document.querySelector(".img-fallback")?.textContent).toBe(
      "<b>bold</b>",
    );
  });

  test("a picture inside a link keeps the link", () => {
    const { document, fail } = page(
      '<a href="https://example.com/v"><img id="a" src="https://i.example.com/t.jpg" alt="Watch"></a>',
    );
    fail("#a");
    expect(document.querySelector("a > .img-fallback")?.textContent).toBe(
      "Watch",
    );
  });

  test("a vault asset this site serves is left alone", () => {
    const { document, fail } = page(
      '<p><img id="a" src="/vault-assets/x/assets/a.webp" alt="Chart"></p>',
    );
    fail("#a");
    expect(document.querySelector("img#a")).not.toBeNull();
    expect(document.querySelector(".img-fallback")).toBeNull();
  });

  /**
   * A `<picture>`'s `<source srcset>` survives sanitize, so the URL that
   * failed may not be the `<img src>`. Codex review, be8ab84.
   */
  test("judges the URL the browser chose, not the img's src", () => {
    const { document, fail } = page(
      '<picture><source srcset="https://cdn.example.com/a.webp"><img id="h" src="/vault-assets/a.png" alt="Hot"></picture>' +
        '<picture><source srcset="/vault-assets/b.webp"><img id="v" src="https://cdn.example.com/b.png" alt="Vault"></picture>',
    );
    const chose = (id: string, url: string) =>
      Object.defineProperty(document.getElementById(id), "currentSrc", {
        value: url,
      });
    chose("h", "https://cdn.example.com/a.webp");
    chose("v", "https://tiro.ainaive.com/vault-assets/b.webp");
    fail("#h");
    fail("#v");
    expect(document.querySelector("img#h")).toBeNull();
    expect(document.querySelector(".img-fallback")?.textContent).toBe("Hot");
    expect(document.querySelector("img#v")).not.toBeNull();
  });

  test("a picture that was a whole link leaves the link's host to click", () => {
    const { document, fail } = page(
      '<a class="video-link" href="https://www.youtube.com/watch?v=1"><img id="a" src="https://i.ytimg.com/vi/1/0.jpg" alt=""></a>',
    );
    fail("#a");
    const link = document.querySelector("a");
    expect(link?.querySelector(".img-fallback")?.textContent).toBe(
      "www.youtube.com",
    );
    // So the stylesheet stops drawing the play badge over the text.
    expect(link?.hasAttribute("data-image-failed")).toBe(true);
  });

  /**
   * A destination with no host: `URL.hostname` is empty, and the link was
   * left with nothing to click (Codex review, e874dd4). Rendered from Markdown
   * by the article renderer, so the test sees what a reader gets: sanitize
   * keeps `mailto:` and `xmpp:` and strips `tel:`, which then has no link
   * left to keep.
   */
  test("a picture that was a whole mailto or xmpp link leaves its address", () => {
    const { window, document } = page(
      renderBlockHtml(
        "[![](https://cdn.example.com/m.png)](mailto:editor@example.test?subject=Hi) " +
          "[![](https://cdn.example.com/x.png)](xmpp:editor@example.test) " +
          "[![](https://cdn.example.com/t.png)](tel:+15550100)",
        "x",
      ),
    );
    for (const img of Array.from(document.querySelectorAll("img"))) {
      img.dispatchEvent(new window.Event("error"));
    }
    const links = Array.from(document.querySelectorAll("a"));
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "mailto:editor@example.test?subject=Hi",
      "xmpp:editor@example.test",
      null,
    ]);
    expect(links.map((a) => a.textContent)).toEqual([
      "editor@example.test",
      "editor@example.test",
      "",
    ]);
  });

  test("a picture beside a link's own text goes without a label", () => {
    const { document, fail } = page(
      '<a href="https://example.com/"><img class="t" src="https://cdn.example.com/i.png" alt="">Example</a>',
    );
    fail(".t");
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector(".img-fallback")).toBeNull();
    expect(document.querySelector("a")?.textContent).toBe("Example");
  });

  /**
   * In-article links are rewritten to point at scoped ids (ADR 0024), an
   * image's included. Codex review, be8ab84.
   */
  test("an id moves to the replacement, which stays a target without alt", () => {
    const { document, fail } = page(
      '<p><a href="#tiro-o-chart">see</a><a href="#tiro-o-map">map</a></p>' +
        '<p><img id="tiro-o-chart" src="https://cdn.example.com/c.png" alt="Chart"></p>' +
        '<p><img id="tiro-o-map" src="https://cdn.example.com/m.png" alt=""></p>',
    );
    fail("#tiro-o-chart");
    fail("#tiro-o-map");
    expect(document.querySelector("img")).toBeNull();
    expect(document.getElementById("tiro-o-chart")?.textContent).toBe("Chart");
    expect(document.getElementById("tiro-o-map")?.textContent).toBe("");
  });

  test("an error from anything but a picture is ignored", () => {
    const { window, document } = page(
      '<p><img id="a" src="https://cdn.example.com/a.jpg" alt="Kept"></p>',
    );
    document.dispatchEvent(new window.Event("error"));
    expect(document.querySelector("img#a")).not.toBeNull();
  });
});
