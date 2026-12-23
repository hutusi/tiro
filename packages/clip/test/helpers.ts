import { Window } from "happy-dom";
import { MATH_ATTR } from "../src/dom/markers.ts";
import { prepareForClipping } from "../src/dom-prepare.ts";

/**
 * A scoped window rather than happy-dom's global registrator: bun runs every
 * test file in one process, and installing `document` globally would leak into
 * suites that deliberately have no DOM.
 */
export function docFrom(html: string): Document {
  const window = new Window();
  window.document.body.innerHTML = html;
  return window.document as unknown as Document;
}

export function prepare(html: string) {
  const doc = docFrom(html);
  prepareForClipping(doc);
  return { html: doc.body.innerHTML, doc };
}

/** The markdown the Turndown rule would emit for each recovered formula. */
export function formulas(doc: Document): string[] {
  return Array.from(doc.querySelectorAll(`[${MATH_ATTR}]`)).map((node) => {
    const tex = (node.textContent ?? "").trim();
    return node.getAttribute(MATH_ATTR) === "display"
      ? `$$${tex}$$`
      : `$${tex}$`;
  });
}
