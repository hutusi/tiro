import { deflateSync } from "node:zlib";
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

/** Noise PNG cannot compress, and lossless WebP saves next to nothing on it
 * either, far less than a fifth, so it never pays. */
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

/** The screenshot with every third row noise. Lossless WebP saves about an
 * eighth on it: something, but under the fifth a new image must save. Real
 * noise, as in `noise`, since WebP compresses the seeded kind by half; its
 * size barely moves from run to run. */
export async function streaked(): Promise<Bytes> {
  const pixels = screenshotPixels();
  for (let y = 0; y < 400; y += 3) {
    crypto.getRandomValues(pixels.subarray(y * 600 * 3, (y + 1) * 600 * 3));
  }
  return encode(
    sharp(pixels, { raw: { width: 600, height: 400, channels: 3 } }),
  );
}

/** The screenshot's rows in shades of gray, as a one-channel PNG: big enough
 * to convert, since gray holds a third of the bytes RGB does. */
export async function gray(): Promise<Bytes> {
  return encode(
    sharp(screenshotPixels(1200, 800), {
      raw: { width: 1200, height: 800, channels: 3 },
    }).toColourspace("b-w"),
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

/** One PNG chunk: length, type, data and the CRC over type and data. */
function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(new TextEncoder().encode(type), 4);
  chunk.set(data, 8);
  view.setUint32(
    8 + data.length,
    Bun.hash.crc32(chunk.subarray(4, 8 + data.length)),
  );
  return chunk;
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
  const control = new Uint8Array(8);
  new DataView(control.buffer).setUint32(0, 2);
  return afterHeader(png, pngChunk("acTL", control));
}

/**
 * The gray PNG tagged with a gray ICC profile, which WebP cannot carry: it
 * holds only RGB.
 *
 * The profile is built here, a v2 display profile with a 2.2 gamma curve,
 * because sharp ships no gray one and a test cannot count on the host's
 * (CI runs on Linux). libvips colour-manages with it, so it is a profile
 * a browser would honour, not just bytes in a chunk.
 */
export async function grayWithProfile(): Promise<Bytes> {
  const name = new TextEncoder().encode("gray\0");
  const iccp = new Uint8Array([...name, 0, ...deflateSync(grayProfile())]);
  return afterHeader(await gray(), pngChunk("iCCP", iccp));
}

function grayProfile(): Uint8Array {
  const ascii = (text: string) => [...new TextEncoder().encode(text)];
  const u32 = (value: number) => {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0, value);
    return [...bytes];
  };
  const fixed = (value: number) => u32(Math.round(value * 65536));
  const text = "Gray 2.2 (test)";
  const tags: [string, number[]][] = [
    // textDescriptionType: ASCII, then empty Unicode and ScriptCode parts.
    [
      "desc",
      [
        ...ascii("desc"),
        ...u32(0),
        ...u32(text.length + 1),
        ...ascii(text),
        0,
        ...u32(0),
        ...u32(0),
        ...new Array(70).fill(0),
      ],
    ],
    // D50, the white point a v2 display profile records.
    [
      "wtpt",
      [
        ...ascii("XYZ "),
        ...u32(0),
        ...fixed(0.9642),
        ...fixed(1),
        ...fixed(0.8249),
      ],
    ],
    // One entry: a gamma of 2.2, as u8Fixed8.
    ["kTRC", [...ascii("curv"), ...u32(0), ...u32(1), 0x02, 0x33]],
    ["cprt", [...ascii("text"), ...u32(0), ...ascii("none"), 0]],
  ];
  const padded = tags.map(([signature, data]): [string, number[]] => [
    signature,
    [...data, ...new Array((4 - (data.length % 4)) % 4).fill(0)],
  ]);
  let offset = 128 + 4 + 12 * padded.length;
  const table: number[] = [];
  const data: number[] = [];
  for (const [signature, bytes] of padded) {
    table.push(...ascii(signature), ...u32(offset), ...u32(bytes.length));
    data.push(...bytes);
    offset += bytes.length;
  }
  const header = new Uint8Array(128);
  const view = new DataView(header.buffer);
  view.setUint32(0, offset);
  view.setUint32(8, 0x02100000);
  header.set(ascii("mntrGRAYXYZ "), 12);
  header.set(ascii("acsp"), 36);
  header.set([...fixed(0.9642), ...fixed(1), ...fixed(0.8249)], 68);
  return new Uint8Array([...header, ...u32(padded.length), ...table, ...data]);
}

/** Every stored value, with no colour conversion on the way out, so two
 * files compare equal only if they hold the same numbers. */
export async function storedPixels(image: Uint8Array): Promise<Buffer> {
  return sharp(image, { ignoreIcc: true }).ensureAlpha().raw().toBuffer();
}

/** sharp as it is, except that every encode throws `message`: an encoder
 * failing on one image, after the checks before it have passed. */
export function failingSharp(message: string): Sharp {
  return encodingWith(async () => {
    throw new Error(message);
  });
}

/** sharp as it is, except that an encode takes far longer than any test's
 * deadline: the encode still running when the stage's deadline comes.
 * Reading a header, which goes through `metadata` rather than `toBuffer`,
 * still works. It does fail in the end, so a stage that waits for it fails
 * its test rather than hanging the run. */
export function stallingSharp(): Sharp {
  return encodingWith(async () => {
    await Bun.sleep(3000);
    throw new Error("the encode was waited for");
  });
}

/** sharp as it is, counting the encodes it is asked for. */
export function countingSharp(): { sharp: Sharp; encodes: () => number } {
  let encodes = 0;
  const counting = Object.assign((input: Uint8Array, options?: Options) => {
    const image = sharp(input, options);
    const encode = image.toBuffer.bind(image);
    image.toBuffer = ((...args: Parameters<typeof encode>) => {
      encodes += 1;
      return encode(...args);
    }) as typeof image.toBuffer;
    return image;
  }, sharp) as unknown as Sharp;
  return { sharp: counting, encodes: () => encodes };
}

/** sharp as it is, except that an encode comes out larger than any PNG a
 * test downloads, the way lossless WebP can for some images: it is not
 * bounded by its PNG. Two of the vault's PNGs grew, by up to a tenth, but no
 * synthetic picture did, so the encode returns a real WebP of other pixels:
 * a megapixel of noise, a few MB. */
export function growingSharp(): Sharp {
  return encodingWith(async () => {
    const side = 1024;
    const pixels = new Uint8Array(side * side * 3);
    for (let at = 0; at < pixels.length; at += 65536) {
      crypto.getRandomValues(pixels.subarray(at, at + 65536));
    }
    return sharp(pixels, { raw: { width: side, height: side, channels: 3 } })
      .webp({ lossless: true })
      .toBuffer();
  });
}

function encodingWith(encode: () => Promise<Buffer>): Sharp {
  return Object.assign((input: Uint8Array, options?: Options) => {
    const image = sharp(input, options);
    image.toBuffer = encode as unknown as typeof image.toBuffer;
    return image;
  }, sharp) as unknown as Sharp;
}

async function encode(image: Image): Promise<Bytes> {
  return new Uint8Array(await image.png().toBuffer());
}
