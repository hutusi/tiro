import { describe, expect, test } from "bun:test";
import { dateLabel, hasCjk } from "../src/lib/strings.ts";

const NOW = new Date("2026-09-05T08:00:00.000Z");

describe("dateLabel", () => {
  test("drops the year within the current year", () => {
    expect(dateLabel("2026-09-03T14:20:00.000Z", NOW)).toBe("9月3日");
  });

  test("keeps the year for older clips", () => {
    expect(dateLabel("2025-12-01T00:00:00.000Z", NOW)).toBe("2025年12月1日");
  });

  test("uses the UTC date, like the ISO string it comes from", () => {
    expect(dateLabel("2025-12-31T23:30:00.000Z", NOW)).toBe("2025年12月31日");
  });
});

describe("hasCjk", () => {
  test("finds a Chinese character or CJK punctuation anywhere", () => {
    expect(hasCjk("我的收藏")).toBe(true);
    expect(hasCjk("Ways of Seeing：观看之道")).toBe(true);
    expect(hasCjk("Based on the 1972 BBC series，")).toBe(true);
  });

  test("finds none in Latin text", () => {
    expect(hasCjk("Based on the 1972 BBC series, Ways of Seeing")).toBe(false);
    expect(hasCjk("Café — naïve")).toBe(false);
  });
});
