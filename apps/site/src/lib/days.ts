import { dayLabel } from "./strings.ts";

/** A run of list items clipped on one day, under that day's heading. */
export interface DayGroup<T> {
  /** The UTC date, `YYYY-MM-DD`. */
  key: string;
  /** "12月6日 · 星期日" — see `dayLabel`. */
  label: string;
  items: T[];
}

/**
 * Split a list, newest first, into runs of one clip day each — the library's
 * day headings (ADR 0057). Runs, not buckets: the list's own order is kept,
 * so the grouping can never move an item, and a page boundary that falls
 * inside a day just starts the next page under the same heading.
 *
 * UTC days, the same basis as `dateLabel`.
 */
export function groupByDay<T>(
  items: readonly T[],
  dateOf: (item: T) => string,
  now: Date = new Date(),
): DayGroup<T>[] {
  const groups: DayGroup<T>[] = [];
  for (const item of items) {
    const iso = dateOf(item);
    const key = new Date(iso).toISOString().slice(0, 10);
    const last = groups.at(-1);
    if (last !== undefined && last.key === key) {
      last.items.push(item);
    } else {
      groups.push({ key, label: dayLabel(iso, now), items: [item] });
    }
  }
  return groups;
}
