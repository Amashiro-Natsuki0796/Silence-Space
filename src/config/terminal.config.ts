/**
 * Terminal rendering configuration.
 *
 * The terminal is drawn into an offscreen 2D canvas that is used as a
 * CanvasTexture on the CRT screen mesh. All values are in *screen-texture pixels*,
 * not CSS pixels, so the crispness of the text does not depend on the page size.
 */

export const TERMINAL_CONFIG = {
  /**
   * Font stack: Monocraft, a monospaced Minecraft-style pixel face, then generic
   * monospace fallbacks. Monocraft's advance is exactly 2/3 em and its glyphs are
   * drawn on Minecraft's pixel grid, so on the glass it reads as the same
   * material as the artwork around it.
   */
  fontFamily: '"Monocraft", "SFMono-Regular", Menlo, Consolas, monospace',

  /**
   * Just the primary face name, used to preload it via the CSS Font Loading API.
   * Kept separate so the fallback stack can change without touching the loader.
   */
  primaryFontFamily: '"Monocraft"',

  /** Font size in texture pixels. */
  fontSize: 30,

  /**
   * Distance between two text baselines, as a multiple of fontSize.
   *
   * The glass is a fixed 4:3 rectangle, so columns and rows are coupled:
   *   aspect = (columns · charWidth) / (rows · lineHeight)
   *
   * Monocraft's advance is exactly 2/3 em and its glyphs sit on a pixel grid.
   * Its em box is exactly 1.0 em tall (ascent 0.9 + descent 0.1), so 1.0 is the
   * tightest leading that still keeps every descender (`y`, `g`, `,`, `$`)
   * inside its row. The renderer centres the ascent/descent box inside the row
   * and clamps the baseline, so a tight row cannot clip a glyph.
   */
  lineHeight: 1.0,

  /**
   * Inner padding of the glass, in texture pixels. Kept deliberately small: at
   * this density every pixel spent on padding is a whole column or row the text
   * block loses, and the goal is to show as much content as the glass can hold.
   */
  padding: { x: 16, y: 12 },

  /**
   * Column count used on the glass — the crispness/density balance point.
   *
   * What matters on screen is the CSS-pixel advance per glyph, not the number of
   * columns: a pixel font needs roughly 4+ CSS px per character before its stems
   * stop merging into mush. The glass in the artwork is only ~224 CSS px wide at
   * a 1080p window, so:
   *
   *     72 cols -> 3.1 px/char   (mushy — this was the blur complaint)
   *     52 cols -> 4.3 px/char   (legible, still dense)
   *     48 cols -> 4.7 px/char   (comfortable)
   *
   * 52 is the balance point: it keeps ~1300 characters on screen while every
   * glyph still gets >=4 CSS px, which is what a pixel font needs to stay legible
   * on a glass that is only ~224 CSS px wide at 1080p.
   *
   * Every boot-log and command line MUST therefore stay within ~50 characters —
   * `scripts/check-line-widths.py` enforces this, because a wrapped dmesg stamp
   * looks obviously wrong.
   */
  preferredColumns: 52,

  /** Hard clamps on the layout solver. */
  maxColumns: 96,
  /**
   * Minimum CSS px of advance a glyph may occupy before the renderer stops
   * adding columns. Prevents the layout from ever reaching the "mushy" zone on
   * a small window.
   */
  minCssPxPerChar: 4.0,
  maxRows: 56,

  /**
   * Colour set.
   *
   * The terminal is monochrome amber: EVERY piece of text — normal output, the
   * prompt, emphasised lines, separators, error messages — uses the single
   * `text` colour. The style keys below still exist because the emulator tags
   * segments with a style, and the renderer keeps them for future use, but they
   * all resolve to the same phosphor so nothing on the glass ever changes hue.
   */
  colors: {
    /** Near-black tube background (never pure #000 so scanlines read better). */
    background: '#050403',
    /** The one and only phosphor colour. */
    text: '#ffb52e',
    /** Monochrome: identical to `text`. */
    bright: '#ffb52e',
    /** Monochrome: identical to `text`. */
    dim: '#ffb52e',
    /** Monochrome: identical to `text`. */
    error: '#ffb52e',
    /** Monochrome: identical to `text`. */
    prompt: '#ffb52e',
  },

  /** CRT post effects — intentionally subtle. */
  effects: {
    scanlineOpacity: 0.14,
    scanlinePeriod: 3,
    vignetteStrength: 0.38,
    /** Phosphor glow radius in texture pixels (0 disables the shadow blur). */
    glowBlur: 9,
    glowOpacity: 0.55,
    /** Very light film grain; 0..1. */
    noiseOpacity: 0.035,
    /** Boot flicker amplitude (0..1), only used during power-on. */
    flicker: 0.05,
  },

  /** Typewriter defaults. */
  print: {
    cps: 900,
    lineDelayMs: 26,
    initialDelayMs: 0,
  },

  /** Cursor blink half-period in milliseconds. */
  cursorBlinkMs: 530,

  /**
   * Maximum number of physical rows retained.
   *
   * Effectively unlimited for any human session: the boot log alone runs past
   * 100 rows, and a visitor who scrolls up must reach the very first self-test
   * line. The number is high enough that nothing is ever silently discarded in
   * normal use, but still bounded so a program printing forever (`log` left
   * running for hours) cannot grow the buffer until the tab dies.
   *
   * 50 000 rows is roughly 15 MB — hours of streaming at ~4 lines/second.
   * Set `0` to disable the cap entirely.
   */
  scrollbackRows: 50000,
} as const;
