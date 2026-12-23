/** The popup's elements, by what they are for. popup.html is the only page
 * that loads this, and it has every one of them. */
export const el = {
  label: document.getElementById("label") as HTMLSpanElement,
  disclosure: document.getElementById("disclosure") as HTMLElement,
  disclosureTitle: document.getElementById(
    "disclosure-title",
  ) as HTMLHeadingElement,
  disclosureBody1: document.getElementById(
    "disclosure-body-1",
  ) as HTMLParagraphElement,
  disclosureBody2: document.getElementById(
    "disclosure-body-2",
  ) as HTMLParagraphElement,
  accept: document.getElementById("accept") as HTMLButtonElement,
  loading: document.getElementById("loading") as HTMLElement,
  loadingCaption: document.getElementById(
    "loading-caption",
  ) as HTMLParagraphElement,
  preview: document.getElementById("preview") as HTMLElement,
  meta: document.getElementById("article-meta") as HTMLParagraphElement,
  title: document.getElementById("article-title") as HTMLHeadingElement,
  excerpt: document.getElementById("article-excerpt") as HTMLParagraphElement,
  warning: document.getElementById("warning") as HTMLParagraphElement,
  note: document.getElementById("note") as HTMLParagraphElement,
  notice: document.getElementById("notice") as HTMLParagraphElement,
  progress: document.getElementById("progress") as HTMLDivElement,
  progressCaption: document.getElementById(
    "progress-caption",
  ) as HTMLParagraphElement,
  message: document.getElementById("message") as HTMLParagraphElement,
  sourceFetch: document.getElementById("source-fetch") as HTMLButtonElement,
  picturesRow: document.getElementById("pictures-row") as HTMLDivElement,
  pictures: document.getElementById("pictures") as HTMLInputElement,
  picturesLabel: document.getElementById("pictures-label") as HTMLSpanElement,
  picturesHint: document.getElementById(
    "pictures-hint",
  ) as HTMLParagraphElement,
  captureStop: document.getElementById("capture-stop") as HTMLButtonElement,
  captured: document.getElementById("captured") as HTMLElement,
  picturesList: document.getElementById("pictures-list") as HTMLUListElement,
  capturedNote: document.getElementById(
    "captured-note",
  ) as HTMLParagraphElement,
  clip: document.getElementById("clip") as HTMLButtonElement,
  saved: document.getElementById("saved") as HTMLDivElement,
  view: document.getElementById("view") as HTMLAnchorElement,
  open: document.getElementById("open") as HTMLAnchorElement,
  openHint: document.getElementById("open-hint") as HTMLParagraphElement,
  options: document.getElementById("options") as HTMLButtonElement,
  collections: document.getElementById("collections") as HTMLElement,
  collectionsIntro: document.getElementById(
    "collections-intro",
  ) as HTMLParagraphElement,
  collectionList: document.getElementById(
    "collection-list",
  ) as HTMLUListElement,
  collectionNew: document.getElementById("collection-new") as HTMLFormElement,
  collectionNewTitle: document.getElementById(
    "collection-new-title",
  ) as HTMLInputElement,
  collectionNewAdd: document.getElementById(
    "collection-new-add",
  ) as HTMLButtonElement,
  collectionSync: document.getElementById("collection-sync") as HTMLDivElement,
  collectionSyncText: document.getElementById(
    "collection-sync-text",
  ) as HTMLParagraphElement,
  syncNow: document.getElementById("sync-now") as HTMLButtonElement,
  remove: document.getElementById("remove") as HTMLElement,
  removeOffer: document.getElementById("remove-offer") as HTMLButtonElement,
  removeOfferLabel: document.getElementById(
    "remove-offer-label",
  ) as HTMLSpanElement,
  removeConfirm: document.getElementById("remove-confirm") as HTMLDivElement,
  removeHeading: document.getElementById(
    "remove-heading",
  ) as HTMLHeadingElement,
  removeTitle: document.getElementById("remove-title") as HTMLParagraphElement,
  removeNote: document.getElementById("remove-note") as HTMLParagraphElement,
  removeCancel: document.getElementById("remove-cancel") as HTMLButtonElement,
  removeConfirmButton: document.getElementById(
    "remove-confirm-button",
  ) as HTMLButtonElement,
  removeStatus: document.getElementById(
    "remove-status",
  ) as HTMLParagraphElement,
  leadOffer: document.getElementById("lead-offer") as HTMLButtonElement,
  leadStatus: document.getElementById("lead-status") as HTMLParagraphElement,
  siteOffer: document.getElementById("site-offer") as HTMLButtonElement,
  site: document.getElementById("site") as HTMLElement,
  siteShot: document.getElementById("site-shot") as HTMLImageElement,
  siteDescription: document.getElementById(
    "site-description",
  ) as HTMLParagraphElement,
  siteTitleLabel: document.getElementById(
    "site-title-label",
  ) as HTMLSpanElement,
  siteTitle: document.getElementById("site-title") as HTMLInputElement,
  siteNoteLabel: document.getElementById("site-note-label") as HTMLSpanElement,
  siteNote: document.getElementById("site-note") as HTMLTextAreaElement,
  siteCancel: document.getElementById("site-cancel") as HTMLButtonElement,
  siteSave: document.getElementById("site-save") as HTMLButtonElement,
  siteStatus: document.getElementById("site-status") as HTMLParagraphElement,
};
