import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Resized copies of large vault images (ADR 0049).
 *
 * `scripts/copy-assets.ts --derivatives` writes a WebP copy of each large
 * raster image beside the original, named `<file>.<DERIVED_WIDTH>.webp`. It
 * records each copy in a manifest, keyed `<slug>/<file>` (`sites/<slug>/<file>`
 * for a saved site's screenshot), with the copy's own
 * pixel size. The pages serve the copy in the original's place.
 *
 * Only a build reads the manifest: the `build` script names it in
 * `TIRO_ASSET_MANIFEST`. With the variable unset (tests, `astro dev`) every
 * image is served as its original. A test's output therefore never depends
 * on whether this machine happened to run a build.
 */

export const DERIVED_WIDTH = 1600;

/**
 * The list thumbnail's side (ADR 0057): a square cropped from a document's
 * lead image, three times the 48px tile a list row draws it in, so it stays
 * sharp on a 3x screen. A row would otherwise load the 1600px copy, or the
 * original, to show 48 pixels of it.
 */
export const THUMB_SIZE = 144;

/** The copy's own size, which can differ from the original's header: an
 * EXIF-rotated JPEG is upright in the copy. */
export interface DerivedSize {
  width: number;
  height: number;
}

export type AssetManifest = Record<string, DerivedSize>;

/** The copy's filename, beside the original's. */
export function derivedName(file: string): string {
  return `${file}.${DERIVED_WIDTH}.webp`;
}

/** The thumbnail's filename, beside the original's. */
export function thumbName(file: string): string {
  return `${file}.thumb.webp`;
}

/** The manifest key of an asset's thumbnail. Kept apart from the resized
 * copy's key, `<slug>/<file>`, by a prefix no slug can start with. */
export function thumbKey(key: string): string {
  return `thumb:${key}`;
}

let loaded: Map<string, DerivedSize> | null = null;

function manifest(): Map<string, DerivedSize> {
  if (loaded !== null) return loaded;
  loaded = new Map();
  const path = process.env.TIRO_ASSET_MANIFEST;
  if (path === undefined || path === "") return loaded;
  try {
    const parsed = JSON.parse(
      readFileSync(resolve(path), "utf8"),
    ) as AssetManifest;
    for (const [key, size] of Object.entries(parsed)) loaded.set(key, size);
  } catch (error) {
    // The originals are all published, so a missing manifest costs speed,
    // never a picture.
    console.warn(
      `asset manifest ${path} could not be read; serving original images: ${(error as Error).message}`,
    );
  }
  return loaded;
}

/** Forget the loaded manifest, for a test that points the variable elsewhere. */
export function resetAssetManifest(): void {
  loaded = null;
}

/** An article's asset, `/vault-assets/<slug>/<file>`, or a saved site's,
 * `/vault-assets/sites/<slug>/<file>` (ADR 0055); group 1 is the manifest's
 * directory key either way. */
const VAULT_ASSET = /^\/vault-assets\/((?:sites\/)?[^/]+)\/([^/]+)$/;

/** The manifest key, `<dir>/<file>` with the file decoded, of a vault asset's
 * public path — or null when the path is not one. */
export function vaultAssetKey(src: string): string | null {
  const match = VAULT_ASSET.exec(src);
  if (match === null) return null;
  try {
    return `${match[1]}/${decodeURIComponent(match[2] ?? "")}`;
  } catch {
    return null;
  }
}

/**
 * The resized copy to serve for a vault asset's public path, or null to serve
 * the original.
 *
 * The copy's src is the original's src with the suffix appended, not a path
 * rebuilt from the decoded name, so an escaped character stays escaped: a
 * rebuilt `photo#one.jpg` would read as a fragment.
 */
export function servedCopy(
  src: string,
): ({ src: string } & DerivedSize) | null {
  const key = vaultAssetKey(src);
  if (key === null) return null;
  const size = manifest().get(key);
  if (size === undefined) return null;
  return {
    src: `${src}.${DERIVED_WIDTH}.webp`,
    width: size.width,
    height: size.height,
  };
}

/**
 * The square thumbnail to serve for a lead image in a list row, or null when
 * the build made none — in dev and tests, or for an image that would not
 * encode. Escaping kept as `servedCopy` keeps it.
 */
export function servedThumb(src: string): string | null {
  const key = vaultAssetKey(src);
  if (key === null || !manifest().has(thumbKey(key))) return null;
  return `${src}.thumb.webp`;
}

/** The smallest picture that fills a list row's 48px tile: the thumbnail a
 * build cuts for a lead image, else its resized copy, else the original
 * (dev, tests). */
export function tileSrc(src: string | null): string | null {
  if (src === null) return null;
  return servedThumb(src) ?? servedCopy(src)?.src ?? src;
}
