import type { Locale, Messages } from "../i18n.ts";
import type { CollectionsFooter, CollectionsView } from "./collections-view.ts";
import { el } from "./elements.ts";
import type { LeadView } from "./lead-view.ts";
import type { RemovalView } from "./removal-view.ts";
import type { SiteView } from "./site-view.ts";
import type { PopupView } from "./view.ts";

/*
 * Views onto the page: what view.ts and its neighbours decide, written into
 * the DOM. Nothing here decides anything, or keeps anything but the pictures.
 */

/**
 * The pictures this popup took, by snapshot id, as object URLs: what the saved
 * state shows them by. Made from the bytes the clip commits, so what the
 * reader sees is what was saved. Revoked when the popup goes.
 */
export const pictureUrls = new Map<string, string>();
addEventListener("pagehide", () => {
  for (const url of pictureUrls.values()) URL.revokeObjectURL(url);
});

/** Paint the saved pictures. Rebuilt only when the set changes: `render`
 * runs on every upload tick, and an `<img>` rebuilt that often flickers. */
function applyPictures(captured: PopupView["captured"]): void {
  const thumbnails = captured?.thumbnails ?? [];
  const key = `${thumbnails.map(({ id }) => id).join(",")}|${captured?.more ?? ""}`;
  if (el.picturesList.dataset.key === key) return;
  el.picturesList.dataset.key = key;
  const items = thumbnails.flatMap(({ id, alt }) => {
    const url = pictureUrls.get(id);
    if (url === undefined) return [];
    const image = document.createElement("img");
    image.src = url;
    image.alt = alt;
    image.decoding = "async";
    const item = document.createElement("li");
    item.append(image);
    return [item];
  });
  if (captured?.more != null && items.length > 0) {
    const more = document.createElement("li");
    more.className = "more";
    more.textContent = captured.more;
    items.push(more);
  }
  el.picturesList.hidden = items.length === 0;
  el.picturesList.replaceChildren(...items);
}

/** Paint a view. The only place the DOM is written after startup. */
export function apply(view: PopupView): void {
  el.label.textContent = view.label;
  el.label.dataset.tone = view.labelTone;
  el.message.hidden = view.message === null;
  el.message.textContent = view.message ?? "";
  el.message.dataset.tone = view.messageTone;
  el.loading.hidden = view.loading === null;
  el.loadingCaption.textContent = view.loading ?? "";
  el.progress.hidden = view.progress === null;
  el.progressCaption.textContent = view.progress ?? "";
  el.preview.hidden = view.preview === null;
  if (view.preview !== null) {
    el.meta.textContent = view.preview.meta;
    el.title.textContent = view.preview.title;
    el.excerpt.hidden = view.preview.excerpt === null;
    el.excerpt.textContent = view.preview.excerpt ?? "";
    el.warning.hidden = view.preview.warning === null;
    el.warning.textContent = view.preview.warning ?? "";
    el.note.hidden = view.preview.note === null;
    el.note.textContent = view.preview.note ?? "";
    el.notice.hidden = view.preview.notice === null;
    el.notice.textContent = view.preview.notice ?? "";
  }
  el.sourceFetch.hidden = !view.sourceFetch.visible;
  el.sourceFetch.textContent = view.sourceFetch.label;
  el.picturesRow.hidden = !view.savePictures.visible;
  el.pictures.checked = view.savePictures.checked;
  el.picturesLabel.textContent = view.savePictures.label;
  el.picturesHint.hidden = view.savePictures.hint === null;
  el.picturesHint.textContent = view.savePictures.hint ?? "";
  el.captureStop.hidden = !view.captureStop.visible;
  el.captureStop.textContent = view.captureStop.label;
  el.captured.hidden = view.captured === null;
  el.capturedNote.textContent = view.captured?.note ?? "";
  el.capturedNote.dataset.tone = view.captured?.tone ?? "neutral";
  applyPictures(view.captured);
  el.clip.hidden = !view.clip.visible;
  el.clip.disabled = !view.clip.enabled;
  el.clip.textContent = view.clip.label;
  el.clip.classList.toggle("btn-primary", view.clip.primary);
  el.clip.classList.toggle("btn-secondary", !view.clip.primary);
  el.saved.hidden = view.links === null;
  if (view.links !== null) {
    el.view.href = view.links.vault;
    el.open.href = view.links.site;
    el.openHint.hidden = !view.links.hint;
  }
  applyRemoval(view.remove);
  applyLead(view.lead);
  applySite(view.site);
}

/** Paint Save as site (ADR 0055): the button beside Clip, the form, and what
 * came of it. The fields' *values* are never written here — `render` runs on
 * every change, and rewriting a box the reader is typing in would lose what
 * they typed; they are filled once, when the form opens. */
function applySite(view: SiteView): void {
  el.siteOffer.hidden = !view.offer.visible;
  el.siteOffer.textContent = view.offer.label;
  el.siteOffer.title = view.offer.hint;
  el.siteOffer.classList.toggle("btn-primary", view.offer.primary);
  el.siteOffer.classList.toggle("btn-secondary", !view.offer.primary);
  el.site.hidden = view.form === null;
  if (view.form !== null) {
    el.site.setAttribute("aria-label", view.form.heading);
    el.siteShot.hidden = view.form.shot === null;
    if (view.form.shot !== null && el.siteShot.src !== view.form.shot) {
      el.siteShot.src = view.form.shot;
    }
    el.siteDescription.hidden = view.form.description === null;
    el.siteDescription.textContent = view.form.description ?? "";
    el.siteTitleLabel.textContent = view.form.titleLabel;
    el.siteNoteLabel.textContent = view.form.noteLabel;
    el.siteNote.placeholder = view.form.notePlaceholder;
    el.siteSave.textContent = view.form.saveLabel;
    el.siteCancel.textContent = view.form.cancelLabel;
    el.siteTitle.disabled = view.form.busy;
    el.siteNote.disabled = view.form.busy;
    el.siteSave.disabled = view.form.busy;
    el.siteCancel.disabled = view.form.busy;
  }
  el.siteStatus.hidden = view.status === null;
  el.siteStatus.textContent = view.status?.text ?? "";
  el.siteStatus.dataset.tone = view.status?.tone ?? "neutral";
}

/** Paint "Add missing lead" (ADR 0053): the button beside Clip, and what it
 * came to under them. */
function applyLead(view: LeadView): void {
  el.leadOffer.hidden = !view.offer.visible;
  el.leadOffer.disabled = !view.offer.enabled;
  el.leadOffer.textContent = view.offer.label;
  el.leadOffer.title = view.offer.hint;
  el.leadStatus.hidden = view.status === null;
  el.leadStatus.textContent = view.status?.text ?? "";
  el.leadStatus.dataset.tone = view.status?.tone ?? "neutral";
}

/** Paint Remove from Tiro (ADR 0036), the same in both modes: the link in the
 * footer, and the card or status line above it. The title goes in as text:
 * it came from the vault, and before that the slug came from a page. */
function applyRemoval(view: RemovalView): void {
  el.removeOffer.hidden = !view.offer.visible;
  el.removeOfferLabel.textContent = view.offer.label;
  el.removeOffer.title = view.offer.hint;
  el.remove.hidden = view.confirm === null && view.status === null;
  el.removeConfirm.hidden = view.confirm === null;
  if (view.confirm !== null) {
    el.removeHeading.textContent = view.confirm.heading;
    el.removeTitle.hidden = view.confirm.title === null;
    el.removeTitle.textContent = view.confirm.title ?? "";
    el.removeNote.textContent = view.confirm.note;
    el.removeConfirmButton.textContent = view.confirm.confirmLabel;
    el.removeCancel.textContent = view.confirm.cancelLabel;
  }
  el.removeStatus.hidden = view.status === null;
  el.removeStatus.textContent = view.status?.text ?? "";
  el.removeStatus.dataset.tone = view.status?.tone ?? "neutral";
}

/** Paint the queue's status line. Shown on any page while something is
 * pending, not only on a Tiro page. */
export function applyCollectionFooter(footer: CollectionsFooter | null): void {
  el.collectionSync.hidden = footer === null;
  if (footer === null) return;
  el.collectionSyncText.textContent = footer.text;
  el.collectionSyncText.dataset.tone = footer.tone;
  el.syncNow.hidden = !footer.sync.visible;
  el.syncNow.disabled = !footer.sync.enabled;
}

/** Paint the collections panel. Rows are rebuilt from the view each time —
 * a handful of elements — and every title goes in as text: it came from a
 * page, and any page can claim to be a Tiro page. */
export function applyCollections(view: CollectionsView): void {
  el.collections.hidden = false;
  if (view.label !== null) {
    el.label.textContent = view.label.text;
    el.label.dataset.tone = view.label.tone;
  }
  el.collectionsIntro.hidden = view.intro === null;
  el.collectionsIntro.textContent = view.intro ?? "";
  el.collectionList.hidden = view.rows === null;
  el.collectionNew.hidden = view.rows === null;
  el.collectionNewTitle.disabled = view.locked;
  el.collectionNewAdd.disabled = view.locked;
  el.collectionList.replaceChildren(
    ...(view.rows ?? []).map((row) => {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = row.checked;
      input.disabled = view.locked;
      input.dataset.id = row.id;
      input.dataset.title = row.title;
      const title = document.createElement("span");
      title.className = "title";
      title.textContent = row.title;
      const label = document.createElement("label");
      label.classList.toggle("favorite", row.favorite);
      label.classList.toggle("pending", row.pending);
      label.append(input, title);
      const item = document.createElement("li");
      item.append(label);
      return item;
    }),
  );
  applyCollectionFooter(view.footer);
  if (view.remove !== null) applyRemoval(view.remove);
}

/** The HTML ships English defaults; localizing up front keeps the swap to a
 * single early paint instead of text changing under the user later. */
export function localize(locale: Locale, m: Messages): void {
  document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
  el.disclosureTitle.textContent = m.disclosureTitle;
  el.disclosureBody1.textContent = m.disclosureBody1;
  el.disclosureBody2.textContent = m.disclosureBody2;
  el.accept.textContent = m.disclosureAccept;
  el.clip.textContent = m.clipButton;
  el.leadOffer.textContent = m.leadOffer;
  el.siteOffer.textContent = m.siteOffer;
  el.view.textContent = m.viewInVault;
  el.open.textContent = m.openInTiro;
  el.openHint.textContent = m.openHint;
  el.options.textContent = m.settingsLink;
  el.collectionNewTitle.placeholder = m.newCollectionPlaceholder;
  el.collectionNewAdd.textContent = m.newCollectionAdd;
  el.collectionList.setAttribute("aria-label", m.collectionsLabel);
  el.picturesList.setAttribute("aria-label", m.picturesListLabel);
  el.syncNow.textContent = m.collectionsSyncNow;
}
