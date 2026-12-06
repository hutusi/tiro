import { describe, expect, test } from "bun:test";
import { groupByDay } from "../src/lib/days.ts";
import { dayLabel } from "../src/lib/strings.ts";

const NOW = new Date("2026-12-06T08:00:00.000Z");
const at = (iso: string) => ({ iso });

describe("groupByDay", () => {
  test("runs of one UTC day each, in the list's own order", () => {
    const items = [
      at("2026-12-06T09:00:00.000Z"),
      at("2026-12-06T01:00:00.000Z"),
      at("2026-12-04T23:59:00.000Z"),
      at("2025-12-02T10:00:00.000Z"),
    ];
    const groups = groupByDay(items, (item) => item.iso, NOW);
    expect(groups.map((g) => [g.key, g.label, g.items.length])).toEqual([
      ["2026-12-06", "12月6日 · 星期日", 2],
      ["2026-12-04", "12月4日 · 星期五", 1],
      ["2025-12-02", "2025年12月2日 · 星期二", 1],
    ]);
    expect(groups.flatMap((g) => g.items)).toEqual(items);
  });

  test("never merges a day that comes back after another", () => {
    const groups = groupByDay(
      [
        at("2026-12-06T09:00:00Z"),
        at("2026-12-05T09:00:00Z"),
        at("2026-12-06T08:00:00Z"),
      ],
      (item) => item.iso,
      NOW,
    );
    expect(groups.map((g) => g.key)).toEqual([
      "2026-12-06",
      "2026-12-05",
      "2026-12-06",
    ]);
  });

  test("an empty list has no groups", () => {
    expect(groupByDay([], () => "", NOW)).toEqual([]);
  });
});

describe("dayLabel", () => {
  test("names the UTC weekday", () => {
    // 23:30 UTC on Saturday is already Sunday in China; the label stays UTC,
    // like every date the site prints.
    expect(dayLabel("2026-12-05T23:30:00.000Z", NOW)).toBe("12月5日 · 星期六");
  });
});
