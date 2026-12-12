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

/**
 * The PNG as lossless WebP, or null to store it as downloaded.
 *
 * `getSharp` is asked only once the cheap checks pass, so an article of small
 * images never loads it; null means this host has no sharp. `seconds` is how
 * long the encode may take: it binds the encode itself (sharp's `timeout`), so
 * one huge screenshot cannot run past the stage's deadline. Throws when
 * encoding fails, which the caller logs before keeping the PNG.
 *
 * Declines:
 * - a PNG under `MIN_PNG_BYTES`;
 * - an animated PNG, which libvips would cut to one frame;
 * - bytes that are not really a PNG, whatever the server called them;
 * - a 16-bit PNG, since WebP holds 8 bits a channel;
 * - an EXIF orientation other than upright, which WebP output would drop and
 *   so turn the picture;
 * - a side WebP cannot hold;
 * - a WebP that saves less than `MIN_SAVING`;
 * - a WebP whose ICC profile is not the PNG's, byte for byte.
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
  seconds: number,
): Promise<Uint8Array | null> {
  if (png.byteLength < MIN_PNG_BYTES || isAnimatedPng(png)) return null;
  if (seconds < 1) return null;
  const sharp = await getSharp();
  if (sharp === null) return null;
  const meta = await sharp(png).metadata();
  if (meta.format !== "png" || meta.depth !== "uchar") return null;
  if ((meta.pages ?? 1) > 1 || (meta.orientation ?? 1) !== 1) return null;
  if (meta.width > WEBP_MAX_SIDE || meta.height > WEBP_MAX_SIDE) return null;
  // `ignoreIcc` stores the values as they are rather than converting them to
  // sRGB and back, and `keepIccProfile` carries the profile that says what
  // they mean. Measured exact either way at the edge of P3's gamut, but this
  // says so rather than resting on how sharp happens to round-trip.
  const webp = await sharp(png, { ignoreIcc: true })
    .keepIccProfile()
    .timeout({ seconds: Math.min(Math.floor(seconds), MAX_TIMEOUT_SECONDS) })
    .webp({ lossless: true, exact: true, effort: 4 })
    .toBuffer();
  if (webp.byteLength > png.byteLength * (1 - MIN_SAVING)) return null;
  // Checked on the WebP itself, because `keepIccProfile` keeps a profile only
  // where libvips can attach it to the output. A grayscale PNG's gray profile
  // it drops: WebP holds only RGB, so the values become RGB and the profile
  // no longer fits them, and the picture would be read as sRGB instead.
  if (!sameProfile(meta.icc, (await sharp(webp).metadata()).icc)) return null;
  return new Uint8Array(webp.buffer, webp.byteOffset, webp.byteLength);
}

function sameProfile(before?: Buffer, after?: Buffer): boolean {
  if (before === undefined || after === undefined) return before === after;
  return before.equals(after);
}
