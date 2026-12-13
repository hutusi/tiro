import { describe, expect, test } from "bun:test";
import { isAnimatedPng } from "../src/images.ts";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** One PNG chunk: length, type, data, CRC. The CRC is left zero, since
 * nothing here reads it. */
function chunk(type: string, data: Uint8Array): number[] {
  const head = new Uint8Array(8);
  new DataView(head.buffer).setUint32(0, data.length);
  head.set(new TextEncoder().encode(type), 4);
  return [...head, ...data, 0, 0, 0, 0];
}

/** A PNG's chunk sequence. Only the layout matters here, not whether the
 * image data would decode. */
function png(...chunks: [string, Uint8Array][]): Uint8Array {
  return new Uint8Array([
    ...SIGNATURE,
    ...chunks.flatMap(([type, data]) => chunk(type, data)),
  ]);
}

const IHDR: [string, Uint8Array] = ["IHDR", new Uint8Array(13)];
const IDAT: [string, Uint8Array] = ["IDAT", new Uint8Array([1, 2, 3])];
const IEND: [string, Uint8Array] = ["IEND", new Uint8Array(0)];
const acTL: [string, Uint8Array] = ["acTL", new Uint8Array(8)];

describe("isAnimatedPng", () => {
  test("finds acTL before the image data, and nothing in a still PNG", () => {
    expect(isAnimatedPng(png(IHDR, IDAT, IEND))).toBe(false);
    expect(isAnimatedPng(png(IHDR, acTL, IDAT, IEND))).toBe(true);
  });

  test("does not look past the first IDAT", () => {
    // An acTL after the image data is not an APNG's, which must precede it.
    expect(isAnimatedPng(png(IHDR, IDAT, acTL, IEND))).toBe(false);
  });

  test("is false for bytes that are not a PNG, or one cut short", () => {
    expect(isAnimatedPng(new TextEncoder().encode("GIF89a........"))).toBe(
      false,
    );
    expect(isAnimatedPng(png(IHDR, acTL, IDAT).subarray(0, 20))).toBe(false);
  });

  test("reads a view that does not start at its buffer's first byte", () => {
    const bytes = png(IHDR, acTL, IDAT, IEND);
    const padded = new Uint8Array(bytes.length + 5);
    padded.set(bytes, 5);
    expect(isAnimatedPng(padded.subarray(5))).toBe(true);
  });
});
