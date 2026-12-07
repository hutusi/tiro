/**
 * Reading preferences, kept in the browser's localStorage (ADR 0014, 0057).
 *
 * One definition of the keys and ranges: the pre-paint script in Base.astro
 * receives `PREF_SCRIPT_VARS` through `define:vars`, and the controls that
 * change a preference (the paper switch, the reader's mode switch and its
 * settings panel) go through the `tiroPrefs` object that script exposes — so
 * nothing else in the site spells a key or a bound.
 */

/** In the order the switch shows them: 白, 米, 深. White is the default for a
 * reader who has not chosen, unless their system asks for dark (ADR 0057). */
export const PAPERS = ["white", "cream", "dark"] as const;
export type Paper = (typeof PAPERS)[number];

export const READER_MODES = ["both", "translation", "original"] as const;
export type ReaderMode = (typeof READER_MODES)[number];

/** The reader's body face: the reading serif, or the system's sans for a
 * reader who finds a serif tiring on a screen (ADR 0057). Titles stay serif
 * either way. */
export const READER_FONTS = ["serif", "sans"] as const;
export type ReaderFont = (typeof READER_FONTS)[number];

/** The reader's column (栏宽): named steps rather than a free width, so every
 * line it can produce is one the design measured (ADR 0057). */
export const LAYOUT_WIDTHS = ["compact", "standard", "wide"] as const;
export type LayoutWidth = (typeof LAYOUT_WIDTHS)[number];

/** Reader body sizes in px, the design's five steps (ADR 0057); the
 * translation sets at 0.92 of the chosen one. */
export const FONT_SIZES = [16, 17, 18.5, 20, 22] as const;
export const DEFAULT_FONT_SIZE = 18.5;

export const PREF_KEYS = {
  paper: "tiro-paper",
  fontSize: "tiro-font-size",
  readerFont: "tiro-reader-font",
  layoutWidth: "tiro-layout-width",
  readerMode: "tiro-reader-mode",
  /** The pre-redesign dark toggle. Read once, migrated to `paper`, removed. */
  legacyTheme: "theme",
  /** The library's list/cards switch, gone with the cards (ADR 0057). Removed
   * on sight, so the browser stops holding a value nothing reads. */
  legacyLibraryView: "tiro-library-view",
} as const;

export function isPaper(value: unknown): value is Paper {
  return (
    typeof value === "string" && (PAPERS as readonly string[]).includes(value)
  );
}

export function isLayoutWidth(value: unknown): value is LayoutWidth {
  return (
    typeof value === "string" &&
    (LAYOUT_WIDTHS as readonly string[]).includes(value)
  );
}

/**
 * A stored size is untrusted text: anything unparsable is the default, and
 * anything else becomes the nearest of the five steps — so a size stored by
 * the old 15–32 dial still opens at about the size it was.
 */
export function clampFontSize(value: unknown): number {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number.parseFloat(value)
        : Number.NaN;
  if (!Number.isFinite(n)) return DEFAULT_FONT_SIZE;
  let best: number = FONT_SIZES[0];
  for (const size of FONT_SIZES) {
    if (Math.abs(size - n) < Math.abs(best - n)) best = size;
  }
  return best;
}

/** JSON-safe bundle for the inline pre-paint script (`define:vars`). */
export const PREF_SCRIPT_VARS = {
  PAPERS,
  READER_MODES,
  READER_FONTS,
  LAYOUT_WIDTHS,
  FONT_SIZES,
  DEFAULT_FONT_SIZE,
  PREF_KEYS,
} as const;
