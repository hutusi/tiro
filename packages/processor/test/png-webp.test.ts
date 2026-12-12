import { describe, expect, test } from "bun:test";
import sharp from "sharp";
import {
  losslessWebp,
  MIN_PNG_BYTES,
  MIN_SAVING,
  type Sharp,
} from "../src/png-webp.ts";
import {
  animate,
  displayP3,
  failingSharp,
  gray,
  grayWithProfile,
  noise,
  rotated,
  screenshot,
  sixteenBit,
  storedPixels,
  translucent,
  uncompressedTiff,
} from "./png-fixture.ts";

/** sharp itself, counting how often the stage asked for it. */
function realSharp(): { get: () => Promise<Sharp>; calls: () => number } {
  let calls = 0;
  return {
    get: async () => {
      calls += 1;
      return sharp;
    },
    calls: () => calls,
  };
}

const convert = (png: Uint8Array, seconds = 30) =>
  losslessWebp(png, realSharp().get, seconds);

describe("losslessWebp", () => {
  test("stores a screenshot as WebP holding exactly the same values", async () => {
    const png = await screenshot();
    expect(png.byteLength).toBeGreaterThan(MIN_PNG_BYTES);
    const webp = await convert(png);
    if (webp === null) throw new Error("expected a WebP");
    expect((await sharp(webp).metadata()).format).toBe("webp");
    expect(webp.byteLength).toBeLessThan(png.byteLength * (1 - MIN_SAVING));
    expect((await storedPixels(webp)).equals(await storedPixels(png))).toBe(
      true,
    );
  });

  test("keeps the colour under transparent pixels", async () => {
    const png = await translucent();
    const webp = await convert(png);
    if (webp === null) throw new Error("expected a WebP");
    expect((await storedPixels(webp)).equals(await storedPixels(png))).toBe(
      true,
    );
  });

  test("keeps a Display P3 profile and the values it describes", async () => {
    const png = await displayP3();
    const webp = await convert(png);
    if (webp === null) throw new Error("expected a WebP");
    const before = (await sharp(png).metadata()).icc;
    const after = (await sharp(webp).metadata()).icc;
    expect(before).toBeDefined();
    expect(after?.equals(before as Buffer)).toBe(true);
    expect((await storedPixels(webp)).equals(await storedPixels(png))).toBe(
      true,
    );
  });

  test("keeps a grayscale PNG whose profile WebP cannot carry", async () => {
    const png = await grayWithProfile();
    expect(png.byteLength).toBeGreaterThan(MIN_PNG_BYTES);
    const meta = await sharp(png).metadata();
    expect(meta.channels).toBe(1);
    expect(meta.icc).toBeDefined();
    expect(await convert(png)).toBeNull();
  });

  test("still stores a grayscale PNG with no profile, values intact", async () => {
    const png = await gray();
    expect(png.byteLength).toBeGreaterThan(MIN_PNG_BYTES);
    const webp = await convert(png);
    if (webp === null) throw new Error("expected a WebP");
    expect((await sharp(webp).metadata()).icc).toBeUndefined();
    expect((await storedPixels(webp)).equals(await storedPixels(png))).toBe(
      true,
    );
  });

  test("never loads sharp for a small PNG or an animated one", async () => {
    const loader = realSharp();
    const small = new Uint8Array(
      await sharp(await screenshot())
        .resize(40)
        .png()
        .toBuffer(),
    );
    expect(small.byteLength).toBeLessThan(MIN_PNG_BYTES);
    expect(await losslessWebp(small, loader.get, 30)).toBeNull();
    expect(
      await losslessWebp(animate(await screenshot()), loader.get, 30),
    ).toBeNull();
    expect(loader.calls()).toBe(0);
  });

  test("declines what WebP could not hold exactly", async () => {
    expect(await convert(await sixteenBit())).toBeNull();
    expect(await convert(await rotated())).toBeNull();
    // Taller than any WebP can be.
    expect(await convert(await noise(4, 17_000))).toBeNull();
  });

  test("declines bytes that only claim to be a PNG", async () => {
    // Served as image/png, but a TIFF: the stage names it .png all the same.
    const tiff = await uncompressedTiff();
    expect(tiff.byteLength).toBeGreaterThan(MIN_PNG_BYTES);
    expect(await convert(tiff)).toBeNull();
  });

  test("declines a WebP that would not save enough", async () => {
    const png = await noise();
    expect(png.byteLength).toBeGreaterThan(MIN_PNG_BYTES);
    expect(await convert(png)).toBeNull();
  });

  test("declines without a second to encode in, or without sharp", async () => {
    const png = await screenshot();
    expect(await convert(png, 0.9)).toBeNull();
    expect(await losslessWebp(png, async () => null, 30)).toBeNull();
  });

  test("lets an encoder failure through for the caller to log", async () => {
    await expect(
      losslessWebp(
        await screenshot(),
        async () => failingSharp("encoder broke"),
        30,
      ),
    ).rejects.toThrow("encoder broke");
  });
});
