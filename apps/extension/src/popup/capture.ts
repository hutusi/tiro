import {
  type CaptureEffects,
  type CaptureOutcome,
  captureFigures,
  cropAndEncode,
  FRAME_OPTIONS,
  pictureReport,
  placedBody,
} from "../figure-capture.ts";
import {
  beginCapture,
  endCapture,
  type FrameResult,
  frameFigure,
  setSnapshotRequest,
} from "../figure-scout.ts";
import type { ClipPayload, ClipResultMessage } from "../messages.ts";
import { saveCapturePictures } from "../storage.ts";
import { el } from "./elements.ts";
import { pictureUrls } from "./paint.ts";
import type { PageBody, PageTab, PopupContext } from "./session.ts";

/** Pictures of the figures a page's script drew (ADR 0039, ADR 0045), taken
 * by a Clip before it commits. */
export interface FigureCapture {
  /** A Clip is about to take this many. */
  begin(count: number): void;
  /**
   * Take the pictures of the body's drawn figures, and clip the tab again
   * with them in, for the Clip under way (ADR 0045). Returns the body to
   * commit: the one with the pictures in, or the one on screen — with links —
   * when none could be put in.
   *
   * Never throws: a capture that fails costs the pictures, not the clip. Ends
   * with `captured` set, which says what came of every figure and pins the
   * body for a retry.
   */
  take(figures: number[], body: PageBody): Promise<PageBody>;
  /** A clip that names a request. It goes to the capture that asked for it, and
   * to nothing else. */
  answer(message: ClipResultMessage): void;
  /** A picture taken, by the id the payload gives it. */
  bytes(id: string): Uint8Array | undefined;
}

export function createFigureCapture(
  { session, render }: PopupContext,
  tab: PageTab,
): FigureCapture {
  /** The pictures taken, by id — the name the payload gives them. */
  const snapshotBytes = new Map<string, Uint8Array>();
  /** The reader pressed Stop. */
  let stopCapture = false;
  /** The clip a capture is waiting for, by the request it sent. */
  let pendingCapture: {
    requestId: string;
    resolve: (message: ClipResultMessage | null) => void;
  } | null = null;

  /** The tab, as the capture loop needs it. Each call into the page is its
   * own injection; one that fails — the tab navigated, closed — answers as a
   * figure that is gone, and the loop moves on. */
  function captureEffects(): CaptureEffects {
    const inject = async <Args extends unknown[], Result>(
      func: (...args: Args) => Result,
      args: Args,
    ): Promise<Awaited<Result> | undefined> => {
      try {
        const [injection] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func,
          args,
        });
        return injection?.result as Awaited<Result> | undefined;
      } catch {
        return undefined;
      }
    };
    const gone: FrameResult = { ok: false, reason: "gone" };
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms));
    return {
      begin: async () =>
        (await inject(beginCapture, [FRAME_OPTIONS.watchdogMs])) != null,
      frame: async (index) =>
        (await inject(frameFigure, [index, { ...FRAME_OPTIONS }])) ?? gone,
      measure: async (index) =>
        (await inject(frameFigure, [
          index,
          { ...FRAME_OPTIONS, scroll: false, waitMs: 0, settleMs: 0 },
        ])) ?? gone,
      end: async () => {
        await inject(endCapture, []);
      },
      captureTab: async () => {
        // The visible tab of the window, whichever it is now — so a picture
        // is taken only while it is still the one the popup opened on.
        let current: chrome.tabs.Tab;
        try {
          current = await chrome.tabs.get(tab.id);
        } catch {
          return null;
        }
        if (!current.active || current.url !== tab.url) return null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            return await chrome.tabs.captureVisibleTab(current.windowId, {
              format: "png",
            });
          } catch {
            // Most likely the per-second quota; one wait covers it.
            if (attempt === 0) await sleep(1000);
          }
        }
        return null;
      },
      encode: cropAndEncode,
      sleep,
      now: () => Date.now(),
    };
  }

  /** Clip the tab again, with the pictures in place of the links. Null when
   * the clip never comes back, or `placedBody` refuses it — from another page
   * than the body on screen, or empty — and the original body then stands,
   * with its links. */
  async function reclipWithSnapshots(
    body: PageBody,
    figures: [number, string][],
  ): Promise<ClipPayload | null> {
    // Asked before injecting anything: a tab that has moved would only give
    // back a clip of wherever it is now.
    try {
      const current = await chrome.tabs.get(tab.id);
      if (current.url !== tab.url) return null;
    } catch {
      return null;
    }
    const requestId = crypto.randomUUID();
    const arrived = new Promise<ClipResultMessage | null>((resolve) => {
      pendingCapture = { requestId, resolve };
      setTimeout(() => resolve(null), 10_000);
    });
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: setSnapshotRequest,
        args: [{ requestId, figures }],
      });
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["clipper.js"],
      });
    } catch {
      pendingCapture = null;
      return null;
    }
    const message = await arrived;
    pendingCapture = null;
    if (message === null) return null;
    return placedBody(
      { url: body.payload.url, documentId: body.documentId },
      message,
    );
  }

  async function take(figures: number[], body: PageBody): Promise<PageBody> {
    let outcome: CaptureOutcome = {
      snapshots: new Map(),
      refused: new Map(figures.map((index) => [index, "error"])),
      stopped: false,
    };
    let placed: ClipPayload | null = null;
    try {
      outcome = await captureFigures(figures, captureEffects(), {
        onProgress: (at) => {
          if (session.capture !== null)
            session.capture = { ...session.capture, at };
          render();
        },
        stopped: () => stopCapture,
      });
      if (outcome.snapshots.size > 0) {
        if (session.capture !== null)
          session.capture = { ...session.capture, step: "placing" };
        render();
        for (const { id, bytes } of outcome.snapshots.values()) {
          snapshotBytes.set(id, bytes);
        }
        placed = await reclipWithSnapshots(
          body,
          [...outcome.snapshots].map(([index, { id }]) => [index, id]),
        );
      }
    } catch (error) {
      console.error("capturing the figures failed:", error);
    }
    session.captured = pictureReport(figures, outcome, placed);
    // What the saved state shows them by: the very bytes the clip commits.
    for (const { id } of session.captured.pictures) {
      const bytes = snapshotBytes.get(id);
      if (bytes === undefined || pictureUrls.has(id)) continue;
      pictureUrls.set(
        id,
        URL.createObjectURL(
          new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/webp" }),
        ),
      );
    }
    if (placed === null) return body;
    // In place of the body on screen, not offered against it: the same tab
    // and the same clipper, with the pictures in.
    session.body = { ...body, payload: placed };
    return session.body;
  }

  el.captureStop.addEventListener("click", () => {
    if (session.capture?.step !== "capturing" || session.capture.stopping)
      return;
    stopCapture = true;
    session.capture = { ...session.capture, stopping: true };
    render();
  });

  el.pictures.addEventListener("change", () => {
    session.wantPictures = el.pictures.checked;
    render();
    // Remembered for the next clip, here and on the reader's other machines.
    // A write that fails still leaves this clip as the box says.
    saveCapturePictures(session.wantPictures).catch((error: unknown) => {
      console.error("could not remember the pictures box:", error);
    });
  });

  return {
    begin(count) {
      stopCapture = false;
      session.capture = {
        step: "capturing",
        at: 1,
        total: count,
        stopping: false,
      };
    },
    take,
    answer(message) {
      if (pendingCapture?.requestId === message.requestId) {
        pendingCapture?.resolve(message);
      }
    },
    bytes: (id) => snapshotBytes.get(id),
  };
}
