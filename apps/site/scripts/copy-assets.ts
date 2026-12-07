#!/usr/bin/env bun
/**
 * Copy vault article assets into public/vault-assets/<slug>/ before the
 * Astro build, and saved sites' screenshots into
 * public/vault-assets/sites/<slug>/ (ADR 0055). Vault images deliberately bypass Astro's image pipeline
 * (ADR 0006); this plain copy has no Astro-version risk and re-clips
 * overwrite cleanly.
 *
 * With `--derivatives`, which the `build` script passes and `dev` does not, a
 * large raster image also gets a resized WebP copy beside it. The pages serve
 * that copy in its place (ADR 0049). The original is still published.
 * Encoding is per image and never fatal: an image that will not encode, or
 * whose copy would not be meaningfully smaller, is served as it is. If sharp
 * cannot load at all, every image is. One bad file must not fail a deploy,
 * which is the lesson of ADR 0020.
 *
 * Copies are cached by the original's content hash in `.tiro/derivatives/`,
 * which the deploy workflow keeps between runs, so a deploy encodes only the
 * images it has not seen.
 *
 * Each document's lead image also gets a small square thumbnail (ADR 0057),
 * which list rows draw at 48px: `<file>.thumb.webp`, under the same rules —
 * cached, never fatal, the original served when it fails.
 */
import { createHash } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { MAX_SERVED_ASSET_BYTES } from "@tiro/shared";
import {
  type AssetManifest,
  DERIVED_WIDTH,
  type DerivedSize,
  derivedName,
  THUMB_SIZE,
  thumbKey,
  thumbName,
  vaultAssetKey,
} from "../src/lib/asset-manifest.ts";
import { imageSize } from "../src/lib/image-size.ts";
import { vaultDir } from "../src/lib/vault.ts";

/** An image this heavy is resized even when it is narrow enough. */
export const DERIVE_OVER_BYTES = 300 * 1024;
/** A copy must save at least this share of the original's bytes to be served. */
const MIN_SAVING = 0.2;
const QUALITY = 80;
/**
 * Names the cache directory. It must carry every input to what the cache
 * stores, which is everything `encode` decides: the width, the quality and
 * the saving a copy must make. A change to any of them, or to how `encode`
 * works, changes this, and the old copies are pruned rather than reused.
 * Which images get a copy at all is not cached (see `isAnimation`).
 */
export const CACHE_VERSION = `w${DERIVED_WIDTH}-q${QUALITY}-s${MIN_SAVING * 100}`;
const THUMB_QUALITY = 75;
/** The thumbnails' own cache, inside this version's directory and named by
 * everything `encodeThumb` decides, the way `CACHE_VERSION` names the copies'. */
export const THUMB_CACHE = `thumbs-s${THUMB_SIZE}-q${THUMB_QUALITY}`;
const RASTER = /\.(?:png|jpe?g|webp)$/i;
const CONCURRENCY = 4;

type Sharp = typeof import("sharp").default;

/** What the cache remembers per original: the copy's size, or that no copy
 * was worth serving. A failed encode is not remembered; the next run tries
 * again. */
type CacheIndex = Record<string, DerivedSize | null>;

export interface CopyAssetsOptions {
  articlesDir: string;
  /**
   * The vault's `sites/` (ADR 0055), whose screenshots are copied under
   * `<outRoot>/sites/<slug>/`, or absent for none. A separate root because
   * a site and an article of one URL share a slug, and the article's own
   * `<outRoot>/<slug>/` can never be `sites` — every slug ends in its hash.
   */
  sitesDir?: string;
  outRoot: string;
  /** Resize large images; needs the two paths below. */
  derive: boolean;
  cacheDir: string;
  manifestPath: string;
  /** Public paths of the lead images to make list thumbnails of, as
   * `leadImage` returns them. Only read when `derive` is set. */
  thumbs?: readonly string[];
  /** Replaced only by tests. */
  loadSharp?: () => Promise<Sharp>;
}

export interface CopyAssetsResult {
  copied: number;
  skipped: number;
  /** Copies encoded this run. */
  encoded: number;
  /** Copies served, encoded now or taken from the cache. */
  derived: number;
  /** Thumbnails served, encoded now or taken from the cache. */
  thumbs: number;
}

/** An original's key in the cache. */
export function cacheKey(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 24);
}

function readIndex(path: string): CacheIndex {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as CacheIndex;
  } catch {
    return {};
  }
}

/** Run jobs a few at a time: sharp already spreads one image over several
 * threads. */
async function runPooled(work: (() => Promise<void>)[]): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < work.length) {
        const job = work[next];
        next += 1;
        await job?.();
      }
    }),
  );
}

/** Is this image worth a copy at all? Decided from its byte count, or for a
 * light one from its header, before anything is encoded. A light file is read
 * whole, which is at most `DERIVE_OVER_BYTES`. */
function wantsCopy(file: string, path: string, bytes: number): boolean {
  if (!RASTER.test(file)) return false;
  if (bytes > DERIVE_OVER_BYTES) return true;
  const size = imageSize(readFileSync(path));
  return size !== null && size.width > DERIVED_WIDTH;
}

/**
 * Whether a PNG is animated (APNG): an `acTL` chunk before the first `IDAT`.
 * libvips decodes only an APNG's default image and reports no `pages` for
 * it, so the metadata check in `encode` cannot see the animation, and the
 * copy would be a still frame standing in for it.
 */
export function isAnimatedPng(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || bytes[0] !== 0x89 || bytes[1] !== 0x50) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8;
  while (at + 8 <= bytes.length) {
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === "acTL") return true;
    if (type === "IDAT" || type === "IEND") return false;
    // Length, type and CRC around the chunk's data.
    at += 12 + view.getUint32(at);
  }
  return false;
}

/**
 * Whether the image is an animation, which a copy would cut to its first
 * frame: an APNG, which libvips does not report, or an animated WebP, which
 * it reports as several pages.
 *
 * Decided on every run, never cached. The cache stores what encoding
 * produced, and a rule about which images get a copy, kept behind it, would
 * miss every image a cache already holds.
 */
async function isAnimation(sharp: Sharp, bytes: Uint8Array): Promise<boolean> {
  if (isAnimatedPng(bytes)) return true;
  return ((await sharp(bytes).metadata()).pages ?? 1) > 1;
}

/** The copy, or null when it would not save `MIN_SAVING`. Everything this
 * decides is named in `CACHE_VERSION`. */
async function encode(
  sharp: Sharp,
  bytes: Uint8Array,
): Promise<{ data: Uint8Array; size: DerivedSize } | null> {
  const { data, info } = await sharp(bytes)
    // Upright by its EXIF orientation, since the copy carries no EXIF.
    .rotate()
    .resize({ width: DERIVED_WIDTH, withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toBuffer({ resolveWithObject: true });
  if (data.length > bytes.length * (1 - MIN_SAVING)) return null;
  return { data, size: { width: info.width, height: info.height } };
}

/** The list thumbnail: a square cut from the picture where libvips finds the
 * most going on, so a face or an object survives the crop rather than
 * whatever happens to sit in the middle. Everything this decides is named in
 * `THUMB_CACHE`. */
async function encodeThumb(
  sharp: Sharp,
  bytes: Uint8Array,
): Promise<Uint8Array> {
  return sharp(bytes)
    .rotate()
    .resize(THUMB_SIZE, THUMB_SIZE, {
      fit: "cover",
      position: sharp.strategy.attention,
    })
    .webp({ quality: THUMB_QUALITY })
    .toBuffer();
}

export async function copyAssets(
  options: CopyAssetsOptions,
): Promise<CopyAssetsResult> {
  const { articlesDir, outRoot, derive, cacheDir, manifestPath } = options;
  rmSync(outRoot, { recursive: true, force: true });

  const result: CopyAssetsResult = {
    copied: 0,
    skipped: 0,
    encoded: 0,
    derived: 0,
    thumbs: 0,
  };
  // Paths, not bytes: a vault's large images together run to hundreds of MB.
  // `slug` is the asset's directory below `outRoot`: an article's slug, or
  // `sites/<slug>` — also its key in the manifest.
  const candidates: { slug: string; file: string; source: string }[] = [];
  // Every copied asset's source, by manifest key, for the thumbnails.
  const sources = new Map<string, string>();

  const roots: { dir: string; prefix: string }[] = [
    { dir: articlesDir, prefix: "" },
    ...(options.sitesDir !== undefined && existsSync(options.sitesDir)
      ? [{ dir: options.sitesDir, prefix: "sites/" }]
      : []),
  ];
  for (const { dir, prefix } of roots) {
    for (const relPath of new Bun.Glob("*/assets/*").scanSync({ cwd: dir })) {
      const source = join(dir, relPath);
      const bytes = statSync(source).size;
      if (bytes > MAX_SERVED_ASSET_BYTES) {
        console.warn(
          `skipping oversized asset (> ${MAX_SERVED_ASSET_BYTES} bytes): ${prefix}${relPath}`,
        );
        result.skipped += 1;
        continue;
      }
      const [dirName, , file] = relPath.split("/");
      if (dirName === undefined || file === undefined) continue;
      const slug = `${prefix}${dirName}`;
      const targetDir = join(outRoot, slug);
      mkdirSync(targetDir, { recursive: true });
      copyFileSync(source, join(targetDir, file));
      sources.set(`${slug}/${file}`, source);
      result.copied += 1;
      if (derive && wantsCopy(file, source, bytes)) {
        candidates.push({ slug, file, source });
      }
    }
  }

  if (!derive) return result;

  const manifest: AssetManifest = {};
  const versionDir = join(cacheDir, CACHE_VERSION);
  const indexPath = join(versionDir, "index.json");
  const previous = readIndex(indexPath);
  const index: CacheIndex = {};
  // The lead images that have a copied original to cut a thumbnail from.
  const thumbJobs = (options.thumbs ?? []).flatMap((src) => {
    const key = vaultAssetKey(src);
    const source = key === null ? undefined : sources.get(key);
    return key === null || source === undefined ? [] : [{ key, source }];
  });
  let sharp: Sharp | null = null;
  if (candidates.length > 0 || thumbJobs.length > 0) {
    try {
      sharp = await (
        options.loadSharp ?? (async () => (await import("sharp")).default)
      )();
    } catch (error) {
      console.warn(
        `sharp could not be loaded, so every image is served full size: ${(error as Error).message}`,
      );
    }
  }

  if (sharp !== null) {
    const encoder = sharp;
    mkdirSync(versionDir, { recursive: true });
    const work = candidates.map((candidate) => async () => {
      const { slug, file, source } = candidate;
      const bytes = readFileSync(source);
      try {
        // Before the cache is consulted, and every run: a copy cached by a
        // build that did not yet know an animation when it saw one must not
        // be served for it now.
        if (await isAnimation(encoder, bytes)) return;
      } catch (error) {
        console.warn(
          `could not read ${slug}/${file}; serving the original: ${(error as Error).message}`,
        );
        return;
      }
      const hash = cacheKey(bytes);
      const cachedFile = join(versionDir, `${hash}.webp`);
      let size: DerivedSize | null | undefined = previous[hash];
      if (size !== undefined && size !== null && !existsSync(cachedFile)) {
        size = undefined;
      }
      if (size === undefined) {
        try {
          const made = await encode(encoder, bytes);
          size = made?.size ?? null;
          if (made !== null) writeFileSync(cachedFile, made.data);
          result.encoded += 1;
        } catch (error) {
          console.warn(
            `could not resize ${slug}/${file}; serving the original: ${(error as Error).message}`,
          );
          return;
        }
      }
      index[hash] = size;
      if (size === null) return;
      copyFileSync(cachedFile, join(outRoot, slug, derivedName(file)));
      manifest[`${slug}/${file}`] = size;
      result.derived += 1;
    });
    await runPooled(work);
  }

  const thumbDir = join(versionDir, THUMB_CACHE);
  const thumbIndex: Record<string, true> = {};
  if (sharp !== null && thumbJobs.length > 0) {
    const encoder = sharp;
    mkdirSync(thumbDir, { recursive: true });
    await runPooled(
      thumbJobs.map(({ key, source }) => async () => {
        // Every step guarded, the read and the publish included: a thumbnail
        // is decoration, and no failure making or placing one may fail the
        // build (ADR 0049's rule). The original is already copied, and the
        // row falls back to it.
        try {
          const bytes = readFileSync(source);
          // A still crop of an animation would misstate it; the row serves
          // the original, which plays, at 48px.
          if (await isAnimation(encoder, bytes)) return;
          const hash = cacheKey(bytes);
          const cachedFile = join(thumbDir, `${hash}.webp`);
          if (!existsSync(cachedFile)) {
            writeFileSync(cachedFile, await encodeThumb(encoder, bytes));
            result.encoded += 1;
          }
          thumbIndex[hash] = true;
          const slash = key.lastIndexOf("/");
          copyFileSync(
            cachedFile,
            join(outRoot, key.slice(0, slash), thumbName(key.slice(slash + 1))),
          );
          manifest[thumbKey(key)] = { width: THUMB_SIZE, height: THUMB_SIZE };
          result.thumbs += 1;
        } catch (error) {
          console.warn(
            `could not make a thumbnail of ${key}; serving the original: ${(error as Error).message}`,
          );
        }
      }),
    );
  }

  // Keep only the copies this vault still uses, and only this version's. Not
  // after sharp failed to load: that run judged nothing, and the cache is
  // still good for the next one.
  if (sharp !== null || (candidates.length === 0 && thumbJobs.length === 0)) {
    if (existsSync(versionDir)) {
      writeFileSync(indexPath, JSON.stringify(index));
      for (const entry of readdirSync(versionDir)) {
        const hash = entry.replace(/\.webp$/, "");
        if (entry.endsWith(".webp") && index[hash] == null) {
          rmSync(join(versionDir, entry));
        } else if (entry.startsWith("thumbs-") && entry !== THUMB_CACHE) {
          rmSync(join(versionDir, entry), { recursive: true, force: true });
        }
      }
      if (existsSync(thumbDir)) {
        for (const entry of readdirSync(thumbDir)) {
          if (!thumbIndex[entry.replace(/\.webp$/, "")]) {
            rmSync(join(thumbDir, entry));
          }
        }
      }
    }
    if (existsSync(cacheDir)) {
      for (const entry of readdirSync(cacheDir)) {
        if (entry !== CACHE_VERSION) {
          rmSync(join(cacheDir, entry), { recursive: true, force: true });
        }
      }
    }
  }

  mkdirSync(dirname(manifestPath), { recursive: true });
  writeFileSync(manifestPath, JSON.stringify(manifest));
  return result;
}

if (import.meta.main) {
  const siteRoot = resolve(import.meta.dirname, "..");
  const derive = process.argv.includes("--derivatives");
  // The lead images list rows show, chosen by the rule the pages use. Loaded
  // here rather than at the top so the tests, which import `copyAssets`,
  // never read a vault.
  const thumbs: string[] = [];
  if (derive) {
    const { getAllArticles } = await import("../src/lib/articles.ts");
    const { leadImage, siteLeadImage } = await import("../src/lib/covers.ts");
    const { getAllSites } = await import("../src/lib/sites.ts");
    for (const article of await getAllArticles()) {
      const src = leadImage(article);
      if (src !== null) thumbs.push(src);
    }
    for (const site of getAllSites()) {
      const src = siteLeadImage(site);
      if (src !== null) thumbs.push(src);
    }
  }
  const result = await copyAssets({
    articlesDir: `${vaultDir()}/articles`,
    sitesDir: `${vaultDir()}/sites`,
    outRoot: join(siteRoot, "public/vault-assets"),
    derive,
    cacheDir: join(siteRoot, ".tiro/derivatives"),
    manifestPath: join(siteRoot, ".tiro/assets.json"),
    thumbs,
  });
  const parts = [`${result.copied} copied`];
  if (result.skipped > 0) parts.push(`${result.skipped} skipped`);
  if (derive) {
    parts.push(
      `${result.derived} served resized and ${result.thumbs} thumbnails (${result.encoded} encoded this run)`,
    );
  }
  console.log(`vault assets: ${parts.join(", ")}`);
  // Tells the deploy whether the cache gained anything worth saving.
  const output = process.env.GITHUB_OUTPUT;
  if (derive && output !== undefined && output !== "") {
    appendFileSync(output, `derivatives_encoded=${result.encoded}\n`);
  }
}
