import { parseMemberRef } from "@tiro/shared";
import { describeRemoveError } from "../errors.ts";
import { lookupArticle, removeArticle } from "../remove-article.ts";
import { forgetClip } from "../storage.ts";
import { el } from "./elements.ts";
import type { RemovalState } from "./removal-view.ts";
import type { PopupContext } from "./session.ts";

/** Remove from Tiro (ADR 0036), the same in both of the popup's modes. */
export interface Removal {
  /** `slug` is the document as the vault names it — `sites/<slug>` for a
   * saved site (ADR 0055) — which is also what the removal says it is. */
  offer(slug: string): void;
  /** Offer it for what this popup has just saved. */
  offerSaved(slug: string): void;
  /** Checking, confirming, removing, or done: nothing else may act on the
   * article meanwhile — a toggle would race the commit, a clip would re-add
   * what is being removed. */
  holds(): boolean;
}

/** `repaint` paints whichever mode the popup is in. */
export function createRemoval(
  { config, vaultName, locale, m, session }: PopupContext,
  repaint: () => void,
): Removal {
  /** The document Remove would act on; `session.removal` is where that has got
   * to. */
  let removeSlug: string | null = null;
  /** The article's title as the vault has it, for the commit message. */
  let removeTitle: string | null = null;
  /** What this popup just saved. GitHub's read side can trail its write
   * by a moment, so "not there" right after a clip is not yet an answer. */
  let clippedSlug: string | null = null;

  function offer(slug: string): void {
    removeSlug = slug;
    removeTitle = null;
    session.removal = {
      step: "offered",
      vault: vaultName,
      title: null,
      problem: null,
      kind: parseMemberRef(slug).kind,
    };
  }

  /** Move the removal on. A no-op once there is none — the popup never
   * invents one mid-flight. */
  function update(patch: Partial<RemovalState>): void {
    if (session.removal !== null)
      session.removal = { ...session.removal, ...patch };
  }

  function holds(): boolean {
    return (
      session.removal !== null &&
      session.removal.step !== "offered" &&
      session.removal.step !== "failed"
    );
  }

  /** Where a removal ends with the article not in the vault — removed now, or
   * already gone. This machine stops calling it clipped either way. */
  async function forgetRemoved(slug: string): Promise<void> {
    // A site's record is its own (ADR 0055): removing it says nothing about
    // the article of the same page.
    if (parseMemberRef(slug).kind === "site") {
      session.siteSavedAt = null;
    } else {
      session.clippedAt = null;
      session.previousLinks = null;
    }
    try {
      await forgetClip(config, slug);
    } catch {
      // The vault is what matters and it is settled; a stale hint costs a
      // "not in your vault" the next time Remove is pressed here.
    }
  }

  el.removeOffer.addEventListener("click", () => {
    const slug = removeSlug;
    if (slug === null || session.removal === null || holds()) return;
    void (async () => {
      update({ step: "checking", problem: null });
      repaint();
      try {
        // Asked of the vault, not of the page: the slug is untrusted, and the
        // confirmation must name what would really be deleted.
        const found = await lookupArticle(config, slug);
        if (found === null && clippedSlug === slug) {
          update({ step: "failed", problem: m.removeNotYetVisible });
        } else if (found === null) {
          update({ step: "gone" });
          await forgetRemoved(slug);
        } else {
          removeTitle = found.title;
          update({
            step: "confirming",
            title:
              locale === "zh" ? (found.titleZh ?? found.title) : found.title,
          });
        }
      } catch (error) {
        console.error("remove lookup failed:", error);
        update({
          step: "failed",
          problem: describeRemoveError(error, m),
        });
      }
      repaint();
      // The safe answer is the one under the keyboard.
      if (session.removal?.step === "confirming") el.removeCancel.focus();
    })();
  });

  function cancelRemoval(): void {
    if (session.removal?.step !== "confirming") return;
    update({ step: "offered", title: null });
    repaint();
    el.removeOffer.focus();
  }
  el.removeCancel.addEventListener("click", cancelRemoval);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && session.removal?.step === "confirming") {
      event.preventDefault();
      cancelRemoval();
    }
  });

  el.removeConfirmButton.addEventListener("click", () => {
    const slug = removeSlug;
    if (slug === null || session.removal?.step !== "confirming") return;
    void (async () => {
      update({ step: "removing" });
      repaint();
      try {
        const outcome = await removeArticle(
          config,
          slug,
          removeTitle === null ? {} : { title: removeTitle },
        );
        update({
          step: outcome.kind === "removed" ? "removed" : "gone",
        });
        await forgetRemoved(slug);
      } catch (error) {
        console.error("remove failed:", error);
        update({
          step: "failed",
          problem: describeRemoveError(error, m),
        });
      }
      repaint();
    })();
  });

  return {
    offer,
    offerSaved(slug) {
      clippedSlug = slug;
      offer(slug);
    },
    holds,
  };
}
