import sharp from "sharp";
import type { Sharp } from "../src/png-webp.ts";

type Image = ReturnType<Sharp>;
type Options = Parameters<Sharp>[1];
/** What a fixture is: bytes a `Response` can carry as they are. */
type Bytes = Uint8Array<ArrayBuffer>;

/**
 * PNGs for the lossless-WebP tests (ADR 0058), written rather than committed
 * for the reason the PDF builder gives: this repo holds no content, and a
 * built file can sit exactly at the edge a test is about.
 */

/** Deterministic noise, so a fixture is the same bytes on every run. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

/** What a screenshot of text looks like to an encoder: rows of a few flat
 * colours. About 50 KB as PNG, well over `MIN_PNG_BYTES`, and lossless WebP
 * stores it in a small part of that. */
export function screenshotPixels(width = 600, height = 400): Uint8Array {
  const random = seeded(2);
  const palette = [
    [255, 255, 255],
    [30, 30, 30],
    [200, 60, 60],
    [60, 120, 200],
  ];
  const pixels = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const colour = (y >> 3) & 1 ? palette[Math.floor(random() * 4)] : null;
      pixels.set(colour ?? [255, 255, 255], (y * width + x) * 3);
    }
  }
  return pixels;
}

export async function screenshot(): Promise<Bytes> {
  return encode(
    sharp(screenshotPixels(), {
      raw: { width: 600, height: 400, channels: 3 },
    }),
  );
}

/** The screenshot with an alpha channel, transparent on every other band but
 * still carrying colour there, which only an `exact` encode keeps. */
export async function translucent(): Promise<Bytes> {
  const rgb = screenshotPixels();
  const rgba = new Uint8Array(600 * 400 * 4);
  for (let i = 0; i < 600 * 400; i += 1) {
    rgba.set(rgb.subarray(i * 3, i * 3 + 3), i * 4);
    rgba[i * 4 + 3] = Math.floor(i / 600 / 16) % 2 === 0 ? 255 : 0;
  }
  return encode(sharp(rgba, { raw: { width: 600, height: 400, channels: 4 } }));
}

/** Noise PNG cannot compress, and neither can lossless WebP: the copy comes
 * out larger, so it never pays. */
export async function noise(width = 128, height = 128): Promise<Bytes> {
  const pixels = new Uint8Array(width * height * 3);
  for (let at = 0; at < pixels.length; at += 65536) {
    crypto.getRandomValues(pixels.subarray(at, at + 65536));
  }
  return encode(sharp(pixels, { raw: { width, height, channels: 3 } }));
}

export async function sixteenBit(): Promise<Bytes> {
  return encode(
    sharp(screenshotPixels(), {
      raw: { width: 600, height: 400, channels: 3 },
    }).toColourspace("rgb16"),
  );
}

/** Upright only once turned by its EXIF orientation. */
export async function rotated(): Promise<Bytes> {
  return encode(
    sharp(screenshotPixels(), {
      raw: { width: 600, height: 400, channels: 3 },
    }).withMetadata({ orientation: 6 }),
  );
}

/** Not a PNG, and one WebP would shrink a long way: uncompressed, so only a
 * check of the format itself can turn it away. */
export async function uncompressedTiff(): Promise<Bytes> {
  return new Uint8Array(
    await sharp(screenshotPixels(), {
      raw: { width: 600, height: 400, channels: 3 },
    })
      .tiff({ compression: "none" })
      .toBuffer(),
  );
}

interface Chunk {
  type: string;
  bytes: Uint8Array;
}

function chunks(png: Uint8Array): Chunk[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const found: Chunk[] = [];
  let at = 8;
  while (at + 8 <= png.length) {
    const length = view.getUint32(at);
    found.push({
      type: String.fromCharCode(...png.subarray(at + 4, at + 8)),
      bytes: png.subarray(at, at + 12 + length),
    });
    at += 12 + length;
  }
  return found;
}

/** `extra` inserted right after the PNG's `IHDR`, CRCs and all. */
function afterHeader(png: Uint8Array, extra: Uint8Array): Bytes {
  const [header, ...rest] = chunks(png);
  if (header?.type !== "IHDR") throw new Error("not a PNG");
  return new Uint8Array([
    ...png.subarray(0, 8),
    ...header.bytes,
    ...extra,
    ...rest.flatMap((chunk) => [...chunk.bytes]),
  ]);
}

/**
 * The screenshot's own values tagged as Display P3, the way a Mac screenshot
 * is. Spliced rather than encoded with `withIccProfile`, which would convert
 * the values into P3 and so never reach the gamut's edge, where a conversion
 * to sRGB and back would show.
 */
export async function displayP3(): Promise<Bytes> {
  const tagged = new Uint8Array(
    await sharp(new Uint8Array(3), {
      raw: { width: 1, height: 1, channels: 3 },
    })
      .withIccProfile("p3")
      .png()
      .toBuffer(),
  );
  const profile = chunks(tagged).find((chunk) => chunk.type === "iCCP");
  if (profile === undefined) throw new Error("sharp wrote no iCCP");
  return afterHeader(await screenshot(), profile.bytes);
}

/** The PNG made animated, as an APNG encoder writes it: an `acTL` chunk
 * (two frames, looping) between `IHDR` and the image data. */
export function animate(png: Uint8Array): Bytes {
  const chunk = new Uint8Array(20);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 8);
  chunk.set(new TextEncoder().encode("acTL"), 4);
  view.setUint32(8, 2);
  view.setUint32(12, 0);
  view.setUint32(16, Bun.hash.crc32(chunk.subarray(4, 16)));
  return afterHeader(png, chunk);
}

/** Every stored value, with no colour conversion on the way out, so two
 * files compare equal only if they hold the same numbers. */
export async function storedPixels(image: Uint8Array): Promise<Buffer> {
  return sharp(image, { ignoreIcc: true }).ensureAlpha().raw().toBuffer();
}

/** sharp as it is, except that every encode throws `message`: an encoder
 * failing on one image, after the checks before it have passed. */
export function failingSharp(message: string): Sharp {
  return Object.assign((input: Uint8Array, options?: Options) => {
    const image = sharp(input, options);
    image.toBuffer = (async () => {
      throw new Error(message);
    }) as unknown as typeof image.toBuffer;
    return image;
  }, sharp) as unknown as Sharp;
}

async function encode(image: Image): Promise<Bytes> {
  return new Uint8Array(await image.png().toBuffer());
}
