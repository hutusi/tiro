import "@fontsource/spectral/latin-400.css";
import "@fontsource/spectral/latin-500.css";
import "@fontsource/spectral/latin-600.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "../ui/tokens.css";
import "./popup.css";
import { siteRef, slugForUrl } from "@tiro/shared";
import { getLocale, type Locale, messages } from "../i18n.ts";
import {
  acceptDisclosure,
  isConfigComplete,
  lastClippedAt,
  loadCapturePictures,
  loadConfig,
  loadDisclosure,
  needsDisclosure,
} from "../storage.ts";
import { parseTiroPage, readTiroMarker, type TiroPage } from "../tiro-page.ts";
import { createFigureCapture } from "./capture.ts";
import { listenForClip } from "./clip.ts";
import { createCollections } from "./collections.ts";
import { afterClipView, collectionsView } from "./collections-view.ts";
import { el } from "./elements.ts";
import { createLeadRepair } from "./lead.ts";
import { apply, applyCollections, localize, pictureUrls } from "./paint.ts";
import { createPageReader } from "./reader.ts";
import { createRemoval } from "./removal.ts";
import { createSession, type PopupContext } from "./session.ts";
import { createSiteSaving } from "./site.ts";
import { popupState } from "./state.ts";
import { articleUrl, popupView, vaultFileUrl } from "./view.ts";

el.options.addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});

async function main(): Promise<void> {
  if (__DEV_FIXTURES__) {
    // A development build paints a canned state on request and stops there
    // — before any chrome.* call, so the page also works served from dist/
    // by a plain HTTP server. See fixtures.ts. Never reached in production:
    // the define is `false` and this branch, and the import, are removed.
    const params = new URLSearchParams(location.search);
    const name = params.get("state");
    const collectionsName = params.get("collections");
    if (collectionsName !== null) {
      const locale: Locale = params.get("lang") === "zh" ? "zh" : "en";
      const m = messages(locale);
      localize(locale, m);
      const { collectionFixtures } = await import("./fixtures.ts");
      const fixture = collectionFixtures()[collectionsName];
      el.label.textContent = m.labelTiroPage;
      el.clip.hidden = true;
      if (fixture !== undefined) applyCollections(collectionsView(fixture, m));
      else el.label.textContent = `no fixture "${collectionsName}"`;
      return;
    }
    if (name !== null) {
      const locale: Locale = params.get("lang") === "zh" ? "zh" : "en";
      const m = messages(locale);
      localize(locale, m);
      const { fixtures, standInPictures } = await import("./fixtures.ts");
      for (const [id, url] of standInPictures()) pictureUrls.set(id, url);
      const fixture = fixtures(m)[name];
      if (fixture !== undefined) {
        apply(popupView(fixture, m));
        // The site form's title is filled when it opens, not by `apply`.
        if (fixture.preview !== null)
          el.siteTitle.value = fixture.preview.title;
      } else el.label.textContent = `no fixture "${name}"`;
      const afterClipName = params.get("after-clip");
      if (afterClipName !== null) {
        const { afterClipFixtures } = await import("./fixtures.ts");
        const panel = afterClipFixtures()[afterClipName];
        if (panel !== undefined) {
          applyCollections(afterClipView(panel.afterClip, panel.state, m));
        } else el.label.textContent = `no fixture "${afterClipName}"`;
      }
      return;
    }
  }

  const [config, locale, picturesOn] = await Promise.all([
    loadConfig(),
    getLocale(),
    // A box that cannot be read is unticked, not a reason to keep the popup
    // from opening. Ticked is the default for a reader who never chose, but
    // a failed read cannot tell that reader from one who unticked it, and
    // guessing wrong one way costs links under a box shown unticked, the
    // other way a page scrolled after its reader said not to (ADR 0045).
    loadCapturePictures().catch(() => false),
  ]);
  const m = messages(locale);
  localize(locale, m);

  const configured = isConfigComplete(config);
  const session = createSession({
    configured,
    wantPictures: picturesOn,
    settingsFirst: m.settingsFirst,
  });
  const homepage = chrome.runtime.getManifest().homepage_url;
  const context: PopupContext = {
    config,
    vaultName: `${config.owner}/${config.repo}`,
    homepage,
    locale,
    m,
    session,
    render,
    block,
  };
  const removal = createRemoval(context, repaint);
  const collections = createCollections(context, removal);

  if (configured) await collections.open();

  /** The only place the DOM is written once the popup is running. */
  function render(): void {
    apply(popupView(popupState(session, locale, m), m));
  }

  /** A dead end: nothing more will happen on this page. */
  function block(text: string, error = true): void {
    session.phase = "blocked";
    session.problem = { text, error };
    render();
  }

  if (!configured) render();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  // A "!" that a popup closed mid-clip left on this tab's button (ADR 0045)
  // has done its job: the reader opened Tiro here.
  if (tab?.id !== undefined) {
    const title = chrome.runtime.getManifest().action?.default_title ?? "";
    void Promise.all([
      chrome.action.setBadgeText({ tabId: tab.id, text: "" }),
      chrome.action.setTitle({ tabId: tab.id, title }),
    ]).catch(() => {});
  }
  if (
    tab?.id === undefined ||
    tab.url === undefined ||
    !/^https?:/.test(tab.url)
  ) {
    block(m.cannotClip);
    return;
  }
  const tabId = tab.id;
  const tabUrl = tab.url;
  const page = { id: tabId, url: tabUrl };
  const capture = createFigureCapture(context, page);
  const reader = createPageReader(context, page, capture);
  const site = createSiteSaving(context, tabId, removal, collections);
  const lead = createLeadRepair(context, removal, site);
  listenForClip(context, tabId, { removal, collections, site, capture });

  // Best-effort state from the local clip record. Slug derivation and the
  // lookup are both local, but they still wait for an accepted disclosure so
  // the popup does nothing at all before consent. Awaiting the lookup before
  // extraction means the clip-result listener always sees it settled. The
  // clip flow's own GitHub lookup stays the authority on overwrite-vs-create.

  /** The tab as a Tiro page, or null for an ordinary one — including any page
   * the marker cannot be read from, which then clips exactly as before. */
  async function detectTiroPage(): Promise<TiroPage | null> {
    try {
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId },
        func: readTiroMarker,
      });
      return parseTiroPage(injection?.result);
    } catch {
      return null;
    }
  }

  async function prepare(): Promise<void> {
    // Before anything is read for a preview. On a Tiro page the popup edits
    // collections instead of clipping, and recognizing one takes two DOM reads
    // in the tab — the same page read the disclosure already covers.
    if (configured) {
      const page = await detectTiroPage();
      if (page !== null) {
        collections.enter(page);
        return;
      }
    }
    reader.begin();
    try {
      const slug = await slugForUrl(tabUrl);
      session.clippedAt = await lastClippedAt(config, slug);
      if (session.clippedAt !== null) {
        removal.offer(slug);
        lead.offer();
      }
      if (session.clippedAt !== null && homepage !== undefined) {
        session.previousLinks = {
          site: articleUrl(homepage, slug),
          vault: vaultFileUrl(config, `articles/${slug}/index.md`),
        };
      }
      // A site of this page, by the same local record, under its own name.
      session.siteSavedAt = await lastClippedAt(config, siteRef(slug));
    } catch {
      session.clippedAt = null;
    }
    if (configured) site.offer();
    await reader.read();
  }

  /** Paint whichever mode the popup is in. After a clip that is both: the
   * clip's view, and the collections offered under it. */
  function repaint(): void {
    if (!collections.onTiroPage()) render();
    if (collections.shown()) collections.paint();
  }

  // The page is read to build the preview, which happens before the Clip
  // click — so the disclosure has to gate the extraction itself, not the
  // upload. A store listing or privacy page does not satisfy this; the consent
  // has to be in the product UI and has to be an explicit action.
  if (needsDisclosure(await loadDisclosure())) {
    el.disclosure.hidden = false;
    // Hide the (disabled) clip button meanwhile, so the panel's Continue is the
    // only button on screen and cannot be mistaken for it.
    el.clip.hidden = true;
    el.accept.addEventListener(
      "click",
      () => {
        void (async () => {
          await acceptDisclosure(new Date().toISOString());
          el.disclosure.hidden = true;
          el.clip.hidden = false;
          await prepare();
        })();
      },
      { once: true },
    );
    return;
  }

  await prepare();
}

void main();
