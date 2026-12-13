import { isAnimatedPng } from "@tiro/shared/images";

/**
 * A downloaded PNG stored as lossless WebP (ADR 0058).
 *
 * PNG is the largest share of the vault's image bytes, and lossless WebP
 * holds the same pixels in markedly fewer (ADR 0058 has the measurement).
 * Lossless because the vault is the archive: ADR 0049 already gives readers
 * lossy, resized copies, and rejected putting a lossy copy in the original's
 * place. Only new downloads: the vault is a git repository, so re-encoding
 * what it holds would add the copies to its history without removing the
 * originals from it.
 *
 * Everything here declines rather than guesses. A PNG this cannot store
 * exactly, or would barely shrink, is kept as downloaded.
 */

export type Sharp = typeof import("sharp").default;

/** Below this a PNG is an icon or a logo, and the most a format change could
 * save is a few KB. */
export const MIN_PNG_BYTES = 32 * 1024;
/** The bar ADR 0049 sets for the site's copies: a copy that saves less than a
 * fifth is not worth having a second format for. */
export const MIN_SAVING = 0.2;
/** WebP cannot hold a side longer than this; a full-page screenshot can. */
const WEBP_MAX_SIDE = 16383;
/** sharp's own ceiling for `timeout`. */
const MAX_TIMEOUT_SECONDS = 3600;

let defaultSharp: Promise<Sharp> | undefined;

/** sharp, imported once per process and only when a PNG first needs it. */
export function loadSharp(): Promise<Sharp> {
  defaultSharp ??= import("sharp").then((module) => module.default);
  return defaultSharp;
}

/** What became of a PNG. */
export type Conversion =
  | { kind: "webp"; bytes: Uint8Array }
  /** Its own bytes say to keep it a PNG. */
  | { kind: "declined" }
  /** Not tried: this host has no sharp, or there was not a second left. */
  | { kind: "untried" };

const DECLINED: Conversion = { kind: "declined" };
const UNTRIED: Conversion = { kind: "untried" };

/**
 * The PNG as lossless WebP, if its bytes allow it and it pays.
 *
 * `getSharp` is asked only once the cheap checks pass, so an article of small
 * images never loads it; null means this host has no sharp. `deadline` is
 * when the stage must be done, in epoch milliseconds, and binds all of it:
 * loading sharp, reading the header and the encode (see `beforeDeadline`).
 * Throws when encoding fails or the deadline comes first, which the caller
 * logs before keeping the PNG.
 *
 * `mustPay: false` is for an image the article already holds as WebP: it
 * stays WebP however little that saves, since its address matters more than
 * the bytes. It drops `MIN_PNG_BYTES` and `MIN_SAVING`, and none of the rules
 * about exactness. It still never stores more than was downloaded: lossless
 * WebP is not bounded by its PNG, and a larger one would grow the vault and
 * could pass what the site serves (`MAX_SERVED_ASSET_BYTES`).
 *
 * Declines:
 * - a PNG under `MIN_PNG_BYTES`, when it must pay;
 * - an animated PNG, which libvips would cut to one frame;
 * - bytes that are not really a PNG, whatever the server called them;
 * - a 16-bit PNG, since WebP holds 8 bits a channel;
 * - an EXIF orientation other than upright, which WebP output would drop and
 *   so turn the picture;
 * - a side WebP cannot hold;
 * - a WebP larger than the PNG, always, or saving less than `MIN_SAVING` when
 *   it must pay;
 * - a WebP whose ICC profile is not the PNG's, byte for byte.
 *
 * Leaves it untried with under a second left, before anything starts or once
 * the header is read.
 *
 * What is kept: every pixel's stored value, transparent pixels' colour
 * included (`exact`, which measured no larger), and the ICC profile, so a
 * Display P3 screenshot is not converted to sRGB. What is not: the PNG's
 * other chunks.
 * A `gAMA` or `cHRM` is colour information a browser honours, but every one
 * the vault held when this was written said sRGB, which is what an untagged
 * WebP already means (ADR 0058).
 */
export async function losslessWebp(
  png: Uint8Array,
  getSharp: () => Promise<Sharp | null>,
  { deadline, mustPay = true }: { deadline: number; mustPay?: boolean },
): Promise<Conversion> {
  if (isAnimatedPng(png)) return DECLINED;
  if (mustPay && png.byteLength < MIN_PNG_BYTES) return DECLINED;
  if (wholeSecondsLeft(deadline) < 1) return UNTRIED;
  return beforeDeadline(convert(png, getSharp, deadline, mustPay), deadline);
}

async function convert(
  png: Uint8Array,
  getSharp: () => Promise<Sharp | null>,
  deadline: number,
  mustPay: boolean,
): Promise<Conversion> {
  const sharp = await getSharp();
  if (sharp === null) return UNTRIED;
  const meta = await sharp(png).metadata();
  if (meta.format !== "png" || meta.depth !== "uchar") return DECLINED;
  if ((meta.pages ?? 1) > 1 || (meta.orientation ?? 1) !== 1) return DECLINED;
  if (meta.width > WEBP_MAX_SIDE || meta.height > WEBP_MAX_SIDE) {
    return DECLINED;
  }
  // Counted again now that loading sharp and reading the header have taken
  // their share, so the encode is given only what is really left.
  const seconds = wholeSecondsLeft(deadline);
  if (seconds < 1) return UNTRIED;
  // `ignoreIcc` stores the values as they are rather than converting them to
  // sRGB and back, and `keepIccProfile` carries the profile that says what
  // they mean. Measured exact either way at the edge of P3's gamut, but this
  // says so rather than resting on how sharp happens to round-trip.
  const webp = await sharp(png, { ignoreIcc: true })
    .keepIccProfile()
    .timeout({ seconds: Math.min(seconds, MAX_TIMEOUT_SECONDS) })
    .webp({ lossless: true, exact: true, effort: 4 })
    .toBuffer();
  if (webp.byteLength > png.byteLength * (mustPay ? 1 - MIN_SAVING : 1)) {
    return DECLINED;
  }
  // Checked on the WebP itself, because `keepIccProfile` keeps a profile only
  // where libvips can attach it to the output. A grayscale PNG's gray profile
  // it drops: WebP holds only RGB, so the values become RGB and the profile
  // no longer fits them, and the picture would be read as sRGB instead.
  if (!sameProfile(meta.icc, (await sharp(webp).metadata()).icc)) {
    return DECLINED;
  }
  return {
    kind: "webp",
    bytes: new Uint8Array(webp.buffer, webp.byteOffset, webp.byteLength),
  };
}

/** sharp's `timeout` takes whole seconds, and rounding down keeps it inside
 * the deadline. */
function wholeSecondsLeft(deadline: number): number {
  return Math.floor((deadline - Date.now()) / 1000);
}

/**
 * The backstop, as `withinStage` is for the PDF stage. sharp's `timeout` is
 * what ends an encode, but it is checked only at points in the work: it
 * fired a tenth of a second late on the vault's slowest PNG, and a huge PNG
 * that was slow to decode ran to the end of a one-second timeout at nearly
 * two. Nothing bounds loading sharp or reading the header at all. So the
 * waiting is bounded here: at the deadline the stage stops waiting and keeps
 * the PNG. What it stopped waiting for ends on its own, an encode at its
 * timeout, and one not yet started on finding no second left.
 */
async function beforeDeadline<T>(
  work: Promise<T>,
  deadline: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("the stage's deadline came first")),
          Math.max(0, deadline - Date.now()),
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function sameProfile(before?: Buffer, after?: Buffer): boolean {
  if (before === undefined || after === undefined) return before === after;
  return before.equals(after);
}
