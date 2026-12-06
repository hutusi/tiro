import { describe, expect, test } from "bun:test";
import {
  clampFontSize,
  DEFAULT_FONT_SIZE,
  FONT_SIZES,
  isLayoutWidth,
  isPaper,
} from "../src/lib/prefs.ts";

describe("isPaper", () => {
  test("accepts the three papers", () => {
    expect(isPaper("cream")).toBe(true);
    expect(isPaper("white")).toBe(true);
    expect(isPaper("dark")).toBe(true);
  });

  test("rejects anything else, including null from an empty store", () => {
    expect(isPaper("blue")).toBe(false);
    expect(isPaper(null)).toBe(false);
    expect(isPaper(undefined)).toBe(false);
    expect(isPaper(1)).toBe(false);
  });
});

describe("isLayoutWidth", () => {
  test("accepts the three steps", () => {
    expect(isLayoutWidth("compact")).toBe(true);
    expect(isLayoutWidth("standard")).toBe(true);
    expect(isLayoutWidth("wide")).toBe(true);
  });

  test("rejects anything else, including a raw width", () => {
    expect(isLayoutWidth("1040px")).toBe(false);
    expect(isLayoutWidth("widest")).toBe(false);
    expect(isLayoutWidth(null)).toBe(false);
  });
});

describe("clampFontSize", () => {
  test("keeps each of the five steps, stored as text or not", () => {
    for (const size of FONT_SIZES) {
      expect(clampFontSize(String(size))).toBe(size);
      expect(clampFontSize(size)).toBe(size);
    }
  });

  test("falls back to the default for garbage", () => {
    expect(clampFontSize("abc")).toBe(DEFAULT_FONT_SIZE);
    expect(clampFontSize(null)).toBe(DEFAULT_FONT_SIZE);
    expect(clampFontSize("")).toBe(DEFAULT_FONT_SIZE);
  });

  test("snaps anything else to the nearest step", () => {
    // The old dial's default and its ends.
    expect(clampFontSize("19")).toBe(18.5);
    expect(clampFontSize("15")).toBe(16);
    expect(clampFontSize("32")).toBe(22);
    expect(clampFontSize("19.4")).toBe(20);
  });
});
