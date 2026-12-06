import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { installImageFallback } from "../src/lib/image-fallback.ts";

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
      '<figure><img id="a" src="https://cdn.example.com/a.jpg" alt=""><figcaption>The author’s son</figcaption></figure>',
    );
    fail("#a");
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

  test("an error from anything but a picture is ignored", () => {
    const { window, document } = page(
      '<p><img id="a" src="https://cdn.example.com/a.jpg" alt="Kept"></p>',
    );
    document.dispatchEvent(new window.Event("error"));
    expect(document.querySelector("img#a")).not.toBeNull();
  });
});
