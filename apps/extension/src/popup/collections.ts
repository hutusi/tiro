import { collectionId } from "@tiro/shared";
import { enqueue, type QueuedOp } from "../collection-queue.ts";
import { readClipCollections } from "../collections-read.ts";
import type { FlushReport } from "../collections-worker.ts";
import { type CollectionMessage, POPUP_PORT } from "../messages.ts";
import {
  type FlushStatus,
  loadCollectionQueue,
  loadFlushStatus,
  recordClip,
} from "../storage.ts";
import type { TiroPage } from "../tiro-page.ts";
import {
  type AfterClip,
  type ArticlePage,
  afterClipView,
  collectionsFooter,
  collectionsView,
  visibleQueue,
} from "./collections-view.ts";
import { el } from "./elements.ts";
import { applyCollectionFooter, applyCollections } from "./paint.ts";
import { createToggleChannel, type ToggleOp } from "./recorder.ts";
import type { Removal } from "./removal.ts";
import type { PopupContext } from "./session.ts";

/** Collections (ADR 0029): in place of a clip on a Tiro page, under what was
 * just saved (ADR 0037), and as a line about the queue anywhere else. */
export interface Collections {
  /** Read the queue and draw it. */
  open(): Promise<void>;
  /** The tab is a Tiro page: show its collections instead of clipping. */
  enter(page: TiroPage): void;
  /** Remember on this machine what was just saved, then offer its
   * collections. */
  afterSave(slug: string, savedAt: string): Promise<void>;
  /** Whether the popup is showing a Tiro page's collections, with no clip. */
  onTiroPage(): boolean;
  /** Whether there is a panel to paint: a Tiro page's, or one under what was
   * just saved. */
  shown(): boolean;
  paint(): void;
}

export function createCollections(
  { config, m, session }: PopupContext,
  removal: Removal,
): Collections {
  /** This vault's queue as the popup last read it, or as it has just changed
   * it. The worker holds the truth and is the only writer; this is a copy. */
  let queue: QueuedOp[] = [];
  let flushStatus: FlushStatus | null = null;
  let syncing = false;
  let report: FlushReport | null = null;
  /** Set when the tab is a Tiro page and the popup is showing collections. */
  let tiroPage: TiroPage | null = null;
  /** Set once a clip has saved: the collections offered under it, as far as
   * reading them from the vault has got (ADR 0037). */
  let afterClip: AfterClip | null = null;

  /** The article the collection rows toggle — the Tiro page's, or the one this
   * popup has just clipped once its collections are read — or null while
   * there is none. */
  function collectionPage(): ArticlePage | null {
    if (tiroPage?.kind === "article") return tiroPage;
    return afterClip?.state === "ready" ? afterClip.page : null;
  }
  /** Toggles sent and not yet answered. Re-reading the queue while one is in
   * flight would paint the worker's state from *before* it, and a checkbox the
   * reader just ticked would flick back. */
  let inFlight = 0;

  /** The last Save now could not reach the worker at all. */
  let saveUnreachable = false;

  async function refreshQueue(): Promise<void> {
    const [loaded, status] = await Promise.all([
      loadCollectionQueue(config),
      loadFlushStatus(config),
    ]);
    // In memory and for drawing only: after a clip the vault read is fresher
    // than any overlay. Storage is pruned against the site alone (the worker's
    // `recordToggle`), which is why a toggle's `member` below is the site's.
    let next = visibleQueue(loaded, collectionPage(), Date.now());
    // Without this a re-read would draw the worker's queue, which lacks these
    // toggles, and the tick would flick back with no word said — the silent
    // revert this list exists to prevent.
    for (const entry of channel.unrecorded()) {
      next = enqueue(next, entry.op, entry.published);
    }
    queue = next;
    flushStatus = status;
  }

  function paint(): void {
    const s = {
      queue,
      status: flushStatus,
      syncing,
      report,
      unrecorded: channel.unrecorded().length,
      saveUnreachable,
    };
    if (tiroPage !== null) {
      applyCollections(
        collectionsView({ page: tiroPage, ...s, removal: session.removal }, m),
      );
    } else if (afterClip !== null) {
      applyCollections(
        afterClipView(afterClip, { ...s, removal: session.removal }, m),
      );
    } else {
      applyCollectionFooter(collectionsFooter(s, m));
    }
  }

  /** One message to the worker. Any way it can fail — a rejected send, no
   * answer, `ok: false` — comes back as null, so no caller can mistake a
   * failure for a success or leave a rejection unhandled. */
  async function send(
    message: CollectionMessage,
  ): Promise<{ ok: true; result?: unknown } | null> {
    try {
      const response = (await chrome.runtime.sendMessage(message)) as
        | { ok?: unknown; result?: unknown }
        | undefined;
      return response?.ok === true
        ? { ok: true, result: response.result }
        : null;
    } catch {
      return null;
    }
  }

  /**
   * Every toggle goes to the worker through this: in click order, newest per
   * article and collection decided at click time, and failures held here —
   * the popup cannot write the queue, the worker is its one writer — laid back
   * over every re-read and re-sent by Save now. Lost if the popup closes
   * first, which the footer says. See `createToggleChannel` for the races each
   * rule closes.
   */
  const channel = createToggleChannel(send);

  async function toggle(op: ToggleOp): Promise<void> {
    const page = collectionPage();
    if (page === null || removal.holds()) return;
    const entry = {
      op,
      published: page.member.includes(op.collection),
      // The site's membership, or none: a vault read after a clip already
      // agrees with every saved op, and handed to the worker as if it were the
      // site it would prune overlay a stale Tiro page still needs.
      member: tiroPage?.kind === "article" ? page.member : null,
    };
    // Drawn now, from the same function the worker will run, so the tick moves
    // under the reader's finger rather than after a round trip.
    queue = enqueue(queue, op, entry.published);
    report = null;
    // Handed over before painting: the channel releases a held toggle for this
    // pair at the click, and the footer should stop reporting it at once rather
    // than after this click's round trip.
    const recording = channel.toggle(entry);
    paint();
    inFlight += 1;
    try {
      await recording;
    } finally {
      inFlight -= 1;
      if (inFlight === 0) {
        try {
          await refreshQueue();
        } catch {
          // The last drawn state stands; the next action re-reads.
        }
        paint();
      }
    }
  }

  el.collectionList.addEventListener("change", (event) => {
    const input = event.target;
    const page = collectionPage();
    if (!(input instanceof HTMLInputElement) || page === null) return;
    const collection = input.dataset.id ?? "";
    // A title travels only with an op that may have to create the file — one
    // for a collection the catalog does not hold. A catalog entry already has
    // its file, and its title there is the owner's.
    const listed = page.catalog.some((entry) => entry.id === collection);
    void toggle({
      id: crypto.randomUUID(),
      collection,
      slug: page.slug,
      action: input.checked ? "add" : "remove",
      at: new Date().toISOString(),
      ...(listed ? {} : { title: input.dataset.title ?? collection }),
    });
  });

  el.collectionNew.addEventListener("submit", (event) => {
    event.preventDefault();
    const title = el.collectionNewTitle.value.trim();
    const page = collectionPage();
    if (title === "" || page === null) return;
    // Named after the typed title, the way the site will route it. A name that
    // folds onto an existing collection simply adds to that one.
    const collection = collectionId(title);
    // Unless that collection's file does not parse: the panel left it out for
    // that reason, and a tick on it would fail the whole flush (ADR 0037). The
    // name stays in the field; the intro already says files were left out.
    if (
      tiroPage === null &&
      afterClip?.state === "ready" &&
      afterClip.unreadable.includes(collection)
    ) {
      return;
    }
    el.collectionNewTitle.value = "";
    const listed = page.catalog.some((entry) => entry.id === collection);
    void toggle({
      id: crypto.randomUUID(),
      collection,
      slug: page.slug,
      action: "add",
      at: new Date().toISOString(),
      ...(listed ? {} : { title }),
    });
  });

  el.syncNow.addEventListener("click", () => {
    void (async () => {
      syncing = true;
      saveUnreachable = false;
      paint();
      try {
        // Anything this popup is still holding goes to the worker first — after
        // every toggle clicked before this press has had its turn — and a
        // flush now would save the queue without it and report success.
        if (!(await channel.retry())) return;
        const response = await send({ type: "tiro-collection-flush" });
        if (response === null) {
          saveUnreachable = true;
          report = null;
        } else {
          report = (response.result as FlushReport | null) ?? null;
        }
      } finally {
        syncing = false;
        try {
          await refreshQueue();
        } catch {
          // The last drawn state stands; the footer already says what failed.
        }
        paint();
      }
    })();
  });

  function enter(page: TiroPage): void {
    tiroPage = page;
    if (page.kind === "article") removal.offer(page.slug);
    el.label.textContent = m.labelTiroPage;
    el.label.dataset.tone = "neutral";
    // A Tiro page is never clipped, whoever runs the site: it is a rendering of
    // an article that came from somewhere, and that page is the one to clip.
    // So the clip controls go rather than sit disabled beside the toggles.
    el.clip.hidden = true;
    el.sourceFetch.hidden = true;
    el.loading.hidden = true;
    el.message.hidden = true;
    paint();
  }

  /**
   * Offer collections under the clip just saved (ADR 0037).
   *
   * Read from the vault now, and not before: the disclosure promises nothing
   * reaches it until the Clip click, and a read is a request all the same.
   * Nothing here can relabel the clip — whatever the read does, the article is
   * saved — so every failure ends in a line under it, never in the clip's own
   * state.
   */
  async function offerUnder(slug: string): Promise<void> {
    afterClip = { state: "loading" };
    paint();
    try {
      const read = await readClipCollections(config, slug);
      afterClip = {
        state: "ready",
        page: {
          kind: "article",
          slug,
          member: read.member,
          catalog: read.catalog,
        },
        unreadable: read.unreadable,
      };
    } catch (error) {
      console.error("reading collections failed:", error);
      afterClip = { state: "failed" };
    }
    try {
      // Again, now that there is an article to prune the overlay against.
      await refreshQueue();
    } catch {
      // The last drawn state stands; the next action re-reads.
    }
    paint();
  }

  return {
    async open() {
      // Held for the popup's lifetime and never used for messages: its
      // disconnect, when the popup closes, is what tells the worker to flush.
      chrome.runtime.connect({ name: POPUP_PORT });
      await refreshQueue();
      paint();
    },
    enter,
    async afterSave(slug, savedAt) {
      try {
        await recordClip(config, slug, savedAt);
      } catch {
        // The commit already succeeded; losing the hint record must not
        // relabel it as failed.
      }
      // After the record, not beside it: a tick on this article is deferred
      // rather than refused while GitHub catches up, and the worker knows the
      // article is fresh only from that record.
      await offerUnder(slug);
    },
    onTiroPage: () => tiroPage !== null,
    shown: () => tiroPage !== null || afterClip !== null,
    paint,
  };
}
