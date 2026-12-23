import { siteRef } from "@tiro/shared";
import { reportClip } from "../clip-watch.ts";
import { describeClipError } from "../errors.ts";
import { encodeScreenshot, snapshotId } from "../figure-capture.ts";
import { CLIP_PORT } from "../messages.ts";
import {
  commitSite,
  lookupSite,
  pictureOfPage,
  type SiteShot,
} from "../site-commit.ts";
import type { Collections } from "./collections.ts";
import { el } from "./elements.ts";
import type { Removal } from "./removal.ts";
import type { PageBody, PopupContext } from "./session.ts";
import { siteUrl } from "./site-view.ts";
import { vaultFileUrl } from "./view.ts";

/** Save as site (ADR 0055): a picture of the page and the reader's note. */
export interface SiteSaving {
  /** Offer it for this page. */
  offer(): void;
  /** Taking the picture, the form, or the commit: the popup is about the
   * site, and nothing else may act on the page meanwhile. */
  holds(): boolean;
}

export function createSiteSaving(
  { config, vaultName, homepage, m, session, render }: PopupContext,
  tabId: number,
  removal: Removal,
  collections: Collections,
): SiteSaving {
  /** The picture taken for it, and the page it is a picture of — kept across
   * a failed save, so a retry commits the same one rather than taking another.
   * One value, so nothing of it can be replaced alone: the save takes its
   * title, description, text and build from the body the picture was checked
   * against, never from one that arrived after. */
  let picture: {
    shot: SiteShot;
    /** The tab's address when the picture was taken: the page it shows. */
    url: string;
    /** The page as the popup read it. */
    body: PageBody;
  } | null = null;

  function holds(): boolean {
    return (
      session.site !== null &&
      session.site.step !== "offered" &&
      !(session.site.step === "failed" && picture === null)
    );
  }

  /**
   * A picture of the tab as it is now, for a site (ADR 0055). Taken while
   * the tab is still the one the popup opened on, and taken first — before
   * anything else is asked of the page — so it is what the reader saw.
   *
   * Only while the tab shows `read`, the page the popup read, before the
   * picture and after it: a view's fragment may have moved, another page may
   * not (`pictureOfPage`). The site is filed under where the tab is then —
   * a map writes its view into the URL as it is used.
   */
  async function takeScreenshot(
    read: string,
  ): Promise<
    { ok: true; shot: SiteShot; url: string } | { ok: false; problem: string }
  > {
    const taken = await pictureOfPage(read, {
      tab: async () => {
        try {
          const current = await chrome.tabs.get(tabId);
          return {
            url: current.url ?? "",
            active: current.active,
            windowId: current.windowId,
          };
        } catch {
          return null;
        }
      },
      capture: (windowId) =>
        chrome.tabs.captureVisibleTab(windowId, { format: "png" }),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    });
    if (!taken.ok) {
      return {
        ok: false,
        problem: taken.problem === "moved" ? m.siteMoved : m.siteShotFailed,
      };
    }
    try {
      const encoded = await encodeScreenshot(taken.dataUrl);
      if (!encoded.ok) {
        return {
          ok: false,
          problem:
            encoded.refusal === "blank" ? m.siteShotBlank : m.siteShotFailed,
        };
      }
      return {
        ok: true,
        shot: { id: await snapshotId(encoded.bytes), bytes: encoded.bytes },
        url: taken.url,
      };
    } catch {
      return { ok: false, problem: m.siteShotFailed };
    }
  }

  /** Revoked when the picture is replaced or the popup goes. */
  let siteShotObjectUrl: string | null = null;
  addEventListener("pagehide", () => {
    if (siteShotObjectUrl !== null) URL.revokeObjectURL(siteShotObjectUrl);
  });

  el.siteOffer.addEventListener("click", () => {
    // Taken at the click, as Clip takes it.
    const { body } = session;
    if (
      session.site === null ||
      holds() ||
      body === null ||
      session.committing ||
      removal.holds()
    ) {
      return;
    }
    const base = session.site;
    void (async () => {
      session.site = { ...base, step: "capturing", problem: null };
      render();
      const taken = await takeScreenshot(body.payload.url);
      if (!taken.ok) {
        session.site = { ...base, step: "failed", problem: taken.problem };
        render();
        return;
      }
      picture = { shot: taken.shot, url: taken.url, body };
      if (siteShotObjectUrl !== null) URL.revokeObjectURL(siteShotObjectUrl);
      siteShotObjectUrl = URL.createObjectURL(
        new Blob([taken.shot.bytes as Uint8Array<ArrayBuffer>], {
          type: "image/webp",
        }),
      );
      // Asked only now, by the reader's own act: the vault's copy of this
      // site holds the note they wrote before, which a save would otherwise
      // replace unseen. So a lookup that fails is a failure, not an empty
      // note: the picture goes, and the button is the retry.
      let found: Awaited<ReturnType<typeof lookupSite>>;
      try {
        found = await lookupSite(config, taken.url);
      } catch (error) {
        console.error("site lookup failed:", error);
        picture = null;
        session.site = {
          ...base,
          step: "failed",
          problem: describeClipError(error, m),
        };
        render();
        return;
      }
      el.siteTitle.value = body.payload.title;
      el.siteNote.value = found?.note ?? "";
      const description = body.payload.description?.trim() ?? "";
      session.site = {
        ...base,
        step: "form",
        existing: found !== null,
        shot: siteShotObjectUrl,
        description: description === "" ? null : description,
        problem: null,
      };
      render();
      el.siteNote.focus();
    })();
  });

  el.siteCancel.addEventListener("click", () => {
    if (session.site === null || session.site.step === "saving") return;
    picture = null;
    session.site = {
      ...session.site,
      step: "offered",
      existing: false,
      shot: null,
      description: null,
      problem: null,
    };
    render();
    el.siteOffer.focus();
  });

  el.siteSave.addEventListener("click", () => {
    const taken = picture;
    if (
      session.site === null ||
      (session.site.step !== "form" && session.site.step !== "failed") ||
      taken === null
    ) {
      return;
    }
    const { shot, url, body } = taken;
    const { payload, commit } = body;
    const base = session.site;
    const title = el.siteTitle.value;
    const note = el.siteNote.value;
    session.site = { ...base, step: "saving", problem: null };
    render();
    // A popup closed mid-save says so on the toolbar, as a clip's does.
    const watch = reportClip(
      () => chrome.runtime.connect({ name: CLIP_PORT }),
      tabId,
    );
    watch.stage("committing");
    void (async () => {
      let inVault = false;
      const nowIso = new Date().toISOString();
      try {
        const { file, updated } = await commitSite(
          config,
          {
            url,
            title,
            ...(payload.description !== undefined
              ? { description: payload.description }
              : {}),
            note,
            markdown: payload.pdfViewer ? "" : payload.markdown,
            clippedAt: nowIso,
            clipperVersion: chrome.runtime.getManifest().version,
            clipperCommit: commit,
          },
          shot,
        );
        inVault = true;
        watch.saved();
        const ref = siteRef(file.slug);
        session.site = {
          ...base,
          step: "saved",
          updated,
          problem: null,
          links: {
            site: siteUrl(homepage ?? "https://tiro.ainaive.com/", file.slug),
            vault: vaultFileUrl(config, file.path),
          },
        };
        session.siteSavedAt = nowIso;
        // Remove, and the collections, act on the site from here.
        removal.offerSaved(ref);
        render();
        void collections.afterSave(ref, nowIso);
      } catch (error) {
        console.error("saving the site failed:", error);
        session.site = {
          ...base,
          step: "failed",
          problem: describeClipError(error, m),
        };
        render();
      } finally {
        if (!inVault) watch.failed();
      }
    })();
  });

  return {
    offer() {
      session.site = {
        step: "offered",
        vault: vaultName,
        existing: false,
        shot: null,
        description: null,
        problem: null,
        links: null,
        updated: false,
      };
    },
    holds,
  };
}
