import { type Locale, messages } from "../i18n.ts";
import { afterClipView, collectionsView } from "./collections-view.ts";
import { el } from "./elements.ts";
import {
  afterClipFixtures,
  collectionFixtures,
  fixtures,
  standInPictures,
} from "./fixtures.ts";
import { apply, applyCollections, localize, pictureUrls } from "./paint.ts";
import { popupView } from "./view.ts";

/**
 * Paint the canned state the address asks for, if it asks for one: `?state=`,
 * or `?collections=`, by the names in fixtures.ts. Before any chrome.* call,
 * so the page also works served from dist/ by a plain HTTP server.
 *
 * Imported only by a development build, like the fixtures themselves.
 */
export function paintRequestedFixture(): boolean {
  const params = new URLSearchParams(location.search);
  const name = params.get("state");
  const collectionsName = params.get("collections");
  if (collectionsName !== null) {
    const locale: Locale = params.get("lang") === "zh" ? "zh" : "en";
    const m = messages(locale);
    localize(locale, m);
    const fixture = collectionFixtures()[collectionsName];
    el.label.textContent = m.labelTiroPage;
    el.clip.hidden = true;
    if (fixture !== undefined) applyCollections(collectionsView(fixture, m));
    else el.label.textContent = `no fixture "${collectionsName}"`;
    return true;
  }
  if (name !== null) {
    const locale: Locale = params.get("lang") === "zh" ? "zh" : "en";
    const m = messages(locale);
    localize(locale, m);
    for (const [id, url] of standInPictures()) pictureUrls.set(id, url);
    const fixture = fixtures(m)[name];
    if (fixture !== undefined) {
      apply(popupView(fixture, m));
      // The site form's title is filled when it opens, not by `apply`.
      if (fixture.preview !== null) el.siteTitle.value = fixture.preview.title;
    } else el.label.textContent = `no fixture "${name}"`;
    const afterClipName = params.get("after-clip");
    if (afterClipName !== null) {
      const panel = afterClipFixtures()[afterClipName];
      if (panel !== undefined) {
        applyCollections(afterClipView(panel.afterClip, panel.state, m));
      } else el.label.textContent = `no fixture "${afterClipName}"`;
    }
    return true;
  }
  return false;
}
