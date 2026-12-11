/**
 * TerminalRenderer — the canvas half of the CRT screen.
 *
 * Draws an amber-phosphor VT220-style unix shell into an *offscreen* 2D canvas
 * which the 3D layer uses as a `THREE.CanvasTexture`. The module deliberately
 * knows nothing about Three.js: its only DOM dependency is
 * `document.createElement('canvas')` (plus an optional `document.fonts` probe),
 * which keeps it reusable and safe to import in non-DOM test environments.
 *
 * Design notes
 *  • The layout is solved from the font: the font size is chosen so that
 *    `preferredColumns` monospace cells fit the padded texture width exactly.
 *    The same solve is repeated once the webfont finishes loading.
 *  • Everything that cannot change between frames (scanline tile, grain tiles,
 *    vignette / ambient gradients) is baked once in the constructor.
 *  • `draw()` is guarded by a cheap signature, so an idle terminal costs a few
 *    dozen arithmetic operations per call and returns `false` without touching
 *    a single pixel (the host calls it ~30fps).
 *  • All text is hard-clipped to the content rectangle, so a glyph can never
 *    escape the CRT glass even if the data layer misbehaves.
 */

import { TERMINAL_CONFIG } from '../config/terminal.config.ts';
import type { TerminalLine, TerminalSnapshot, TerminalStyle } from './types.ts';

/** Geometry of the canvas, recomputed whenever the font becomes available. */
export interface RenderMetrics {
  /** Canvas width in px. */
  width: number;
  /** Canvas height in px. */
  height: number;
  /** Character columns that fit the content rectangle. */
  columns: number;
  /** Character rows that fit the content rectangle. */
  rows: number;
  /** px per character cell (contentWidth / columns). */
  charWidth: number;
  /** px between two baselines. */
  lineHeight: number;
  /** px (padding.x). */
  contentLeft: number;
  /** px (padding.y). */
  contentTop: number;
  /** px available for text horizontally. */
  contentWidth: number;
  /** px available for text vertically. */
  contentHeight: number;
  /** px from a row's top edge to the text baseline it writes on. */
  baselineOffset: number;
}

/** Construction options. Width/height are *texture* pixels, not CSS pixels. */
export interface TerminalRendererOptions {
  /** Canvas width in px (texture resolution). */
  width: number;
  /** Canvas height in px. */
  height: number;
  /** Override the configured font family (used before the webfont loads). */
  fontFamily?: string;
  /** Override configured font size (reference size for the column solve). */
  fontSize?: number;
  /** Desired columns; the font size is adjusted so exactly this many fit. Default 46. */
  preferredColumns?: number;
}

/** 40 glyphs is long enough that fractional advance rounding averages out. */
const MEASURE_SAMPLE = 'M'.repeat(40);

const MIN_COLUMNS = 24;
const MIN_ROWS = 8;
const MIN_FONT_SIZE = 6;
const MIN_CANVAS_SIZE = 16;
const DEFAULT_CANVAS_WIDTH = 1024;
const DEFAULT_CANVAS_HEIGHT = 768;
const DEFAULT_PREFERRED_COLUMNS = 46;

/** Advance ratio (advance / font-size) assumed when the canvas cannot measure. */
const FALLBACK_ADVANCE_RATIO = 0.6;

/** Rows of overscan hashed above/below the visible window (edges can slide in). */
const SIGNATURE_OVERSCAN_ROWS = 1;

const NOISE_TILE_COUNT = 3;
const NOISE_TILE_SIZE = 96;
const SCANLINE_TILE_WIDTH = 16;

/** Cursor block: height as a fraction of fontSize, top offset from the baseline. */
const CURSOR_HEIGHT_RATIO = 0.92;
const CURSOR_TOP_RATIO = 0.72;

/** Shared empty snapshot used for the initial (blank) paint. */
const BLANK_SNAPSHOT: TerminalSnapshot = { lines: [], cursor: null, busy: false };

/** Style → phosphor colour map, resolved once from the shared config. */
const STYLE_COLORS: Readonly<Record<TerminalStyle, string>> = {
  normal: TERMINAL_CONFIG.colors.text,
  bright: TERMINAL_CONFIG.colors.bright,
  dim: TERMINAL_CONFIG.colors.dim,
  error: TERMINAL_CONFIG.colors.error,
  prompt: TERMINAL_CONFIG.colors.prompt,
};

/** Numeric style tag folded into the dirty signature (so restyles repaint). */
const STYLE_TAGS: Readonly<Record<TerminalStyle, number>> = {
  normal: 1,
  bright: 2,
  dim: 3,
  error: 4,
  prompt: 5,
};

/** Unknown styles (bad data at runtime) fall back to the primary phosphor. */
function styleColor(style: TerminalStyle | undefined): string {
  if (!style) return STYLE_COLORS.normal;
  return STYLE_COLORS[style] ?? STYLE_COLORS.normal;
}

function styleTag(style: TerminalStyle | undefined): number {
  if (!style) return STYLE_TAGS.normal;
  return STYLE_TAGS[style] ?? STYLE_TAGS.normal;
}

/** Font spec used to preload the configured webfont (the app's display face). */
function primaryFontSpec(size: number): string {
  return `${Math.max(1, Math.round(size))}px ${TERMINAL_CONFIG.primaryFontFamily}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeSize(value: number, fallback: number): number {
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.max(MIN_CANVAS_SIZE, Math.round(value));
}

/** Convert a #rgb / #rrggbb / #rrggbbaa colour to rgba() with the given alpha. */
function withAlpha(color: string, alpha: number): string {
  const match = /^#([0-9a-f]{3,8})$/i.exec(color.trim());
  if (!match) return color;
  const digits = match[1];
  const expanded =
    digits.length === 3 || digits.length === 4
      ? digits
          .split('')
          .map((part) => part + part)
          .join('')
      : digits;
  if (expanded.length !== 6 && expanded.length !== 8) return color;
  const red = parseInt(expanded.slice(0, 2), 16);
  const green = parseInt(expanded.slice(2, 4), 16);
  const blue = parseInt(expanded.slice(4, 6), 16);
  return `rgba(${red}, ${green}, ${blue}, ${clamp(alpha, 0, 1).toFixed(3)})`;
}

/** Tiny deterministic PRNG (mulberry32) so the grain tiles never change. */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Create a detached, correctly sized canvas for offscreen work.
 *
 * Returns `null` when there is no DOM (SSR / node), so callers can degrade
 * gracefully instead of throwing a `ReferenceError`.
 */
export function createTerminalCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/** Visible character count of a physical line (styles are irrelevant here). */
function lineTextLength(line: TerminalLine): number {
  let total = 0;
  for (const segment of line.segments) total += segment.text.length;
  return total;
}

/** Cut a segment down to `budget` cells without splitting a surrogate pair. */
function truncateToCells(text: string, budget: number): string {
  if (budget <= 0 || text.length === 0) return '';
  if (text.length <= budget) return text;
  let end = budget;
  const last = text.charCodeAt(end - 1);
  if (end > 1 && last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

/** One pre-baked grain plate: random phosphor specks on transparent black. */
function createNoiseTile(size: number, seed: number): HTMLCanvasElement | null {
  const tile = createTerminalCanvas(size, size);
  const ctx = tile ? tile.getContext('2d') : null;
  if (!tile || !ctx) return null;

  const random = createRandom(seed);
  const image = ctx.createImageData(size, size);
  const data = image.data;
  for (let offset = 0; offset < data.length; offset += 4) {
    if (random() < 0.22) {
      // Grain must be the SAME amber as the phosphor, otherwise the tube looks
      // like it is tinted orange-rose instead of monochrome amber.
      data[offset] = 255;
      data[offset + 1] = 181;
      data[offset + 2] = 46;
      data[offset + 3] = 90 + Math.floor(random() * 165);
    }
  }
  ctx.putImageData(image, 0, 0);
  return tile;
}

export class TerminalRenderer {
  /** Offscreen canvas handed to the 3D layer as a texture. Never in the DOM. */
  readonly canvas: HTMLCanvasElement;

  /** Live metrics. The object identity is stable; fields update after font load. */
  readonly metrics: RenderMetrics;

  private readonly ctx: CanvasRenderingContext2D;

  /**
   * Texture resolution. Mutable because the crispest result comes from matching
   * these dimensions to the glass's *actual* device-pixel count: rendering a
   * 1024-wide texture and downscaling it into ~250 device pixels is what makes a
   * pixel font look soft. See `resize()`.
   */
  private pixelWidth: number;

  private pixelHeight: number;

  private readonly fontFamily: string;

  private readonly baseFontSize: number;

  /** Desired column count; re-solved on resize to keep glyphs crisp. */
  private preferredColumns: number;

  /** Solved font size in texture pixels. */
  private fontSize: number;

  /** Y of the first text row (contentTop + half of the vertical slack). */
  private drawTop = 0;

  /** Pre-baked scanline pattern (one dark line every `scanlinePeriod` px). */
  private scanlineTile: HTMLCanvasElement | null = null;
  private scanlinePattern: CanvasPattern | null = null;

  /** Pre-baked grain plates, cycled per repaint for a low-frequency shimmer. */
  private noiseTiles: HTMLCanvasElement[] = [];
  private noisePatterns: CanvasPattern[] = [];

  /** Pre-baked tube shading gradients. */
  private vignette: CanvasGradient | null = null;
  private ambient: CanvasGradient | null = null;

  /** Cheap dirty-check signature of the last painted frame. */
  private signature = '';
  /** Bumped by `invalidate()` so the signature can never collide. */
  private revision = 0;
  /** Repaint counter, used to cycle the grain plates. */
  private repaintCount = 0;

  private lastCursorCell: { row: number; column: number; x: number; y: number } | null = null;

  /**
   * How many rows the view is scrolled UP from the bottom.
   *
   * 0 = follow the tail (normal shell behaviour). Scrolling back keeps the
   * output fixed so the reader can inspect it; new output snaps back to 0.
   */
  private scrollOffset = 0;

  private disposed = false;

  constructor(options: TerminalRendererOptions) {
    this.pixelWidth = normalizeSize(options.width, DEFAULT_CANVAS_WIDTH);
    this.pixelHeight = normalizeSize(options.height, DEFAULT_CANVAS_HEIGHT);

    const canvas = createTerminalCanvas(this.pixelWidth, this.pixelHeight);
    if (!canvas) {
      throw new Error('TerminalRenderer needs a DOM canvas: document.createElement("canvas") is unavailable.');
    }
    canvas.width = this.pixelWidth;
    canvas.height = this.pixelHeight;

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('TerminalRenderer needs a 2D canvas context, but getContext("2d") returned null.');
    }

    this.canvas = canvas;
    this.ctx = ctx;

    const requestedFamily = options.fontFamily;
    this.fontFamily =
      typeof requestedFamily === 'string' && requestedFamily.trim().length > 0
        ? requestedFamily
        : TERMINAL_CONFIG.fontFamily;

    const requestedSize = options.fontSize;
    this.baseFontSize =
      typeof requestedSize === 'number' && Number.isFinite(requestedSize) && requestedSize > 0
        ? requestedSize
        : TERMINAL_CONFIG.fontSize;

    const requestedColumns = options.preferredColumns;
    this.preferredColumns =
      typeof requestedColumns === 'number' && Number.isFinite(requestedColumns) && requestedColumns > 0
        ? requestedColumns
        : DEFAULT_PREFERRED_COLUMNS;

    this.fontSize = this.baseFontSize;

    this.metrics = {
      width: this.pixelWidth,
      height: this.pixelHeight,
      columns: 0,
      rows: 0,
      charWidth: 0,
      lineHeight: 0,
      contentLeft: 0,
      contentTop: 0,
      contentWidth: 0,
      contentHeight: 0,
      baselineOffset: 0,
    };

    this.computeMetrics();
    this.buildEffects();

    // Start with a dark, finished tube: the texture is never transparent while
    // the app is still loading and no snapshot has been drawn yet.
    this.paint(BLANK_SNAPSHOT, false, 1);

    this.refreshWhenFontsReady();
  }

  /**
   * Full redraw of the snapshot. Returns `true` when pixels were repainted.
   * Cheap no-op while nothing changed (content, cursor blink or power-on ramp).
   */
  draw(snapshot: TerminalSnapshot, renderOptions?: { cursorVisible?: boolean; powerOn?: number }): boolean {
    if (this.disposed) return false;

    const cursorVisible = renderOptions?.cursorVisible !== false;
    const powerOn = clamp(renderOptions?.powerOn ?? 1, 0, 1);
    const signature = this.buildSignature(snapshot, cursorVisible, powerOn);
    if (signature === this.signature) return false;

    this.signature = signature;
    this.repaintCount = (this.repaintCount + 1) >>> 0;
    this.paint(snapshot, cursorVisible, powerOn);
    return true;
  }

  /**
   * Re-solve the texture for a new texel resolution.
   *
   * Returns true when the resolution actually changed. The layout (columns,
   * font size, rows) is re-derived from the new dimensions, so the *visual*
   * density stays the same while every glyph gets the exact number of texels it
   * needs on screen — no downscale, no soft edges.
   */
  resize(width: number, height: number): boolean {
    const nextWidth = normalizeSize(width, this.pixelWidth);
    const nextHeight = normalizeSize(height, this.pixelHeight);
    if (nextWidth === this.pixelWidth && nextHeight === this.pixelHeight) return false;

    this.pixelWidth = nextWidth;
    this.pixelHeight = nextHeight;
    this.canvas.width = nextWidth;
    this.canvas.height = nextHeight;

    // Changing canvas.width resets the 2D context state, so rebuild the
    // resolution-dependent caches (patterns/gradients) before re-solving.
    this.computeMetrics();
    this.buildEffects();
    this.invalidate();
    return true;
  }

  /**
   * Change the target column count and re-solve the layout.
   *
   * Returns true when it actually changed. Callers use this to keep the CSS-pixel
   * advance per glyph above a legibility threshold as the window resizes.
   */
  setPreferredColumns(columns: number): boolean {
    const next = Math.max(8, Math.round(columns));
    if (next === this.preferredColumns) return false;
    this.preferredColumns = next;
    this.computeMetrics();
    this.invalidate();
    return true;
  }

  /** Current texture resolution in texels. */
  get textureSize(): { width: number; height: number } {
    return { width: this.pixelWidth, height: this.pixelHeight };
  }

  /** Force the next `draw()` to repaint (e.g. after a webfont finished loading). */
  invalidate(): void {
    if (this.disposed) return;
    this.revision = (this.revision + 1) >>> 0;
    this.signature = '';
  }

  /** Latest cursor cell in canvas pixels (cell top-left), or null when hidden. */
  getCursorCell(): { row: number; column: number; x: number; y: number } | null {
    const cell = this.lastCursorCell;
    return cell ? { row: cell.row, column: cell.column, x: cell.x, y: cell.y } : null;
  }

  /** Release the internal (offscreen) canvases and patterns. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    // Dropping width/height to 0 releases the browser-side backing stores
    // immediately instead of waiting for GC of the detached elements.
    if (this.scanlineTile) {
      this.scanlineTile.width = 0;
      this.scanlineTile.height = 0;
      this.scanlineTile = null;
    }
    for (const tile of this.noiseTiles) {
      tile.width = 0;
      tile.height = 0;
    }
    this.noiseTiles.length = 0;
    this.noisePatterns.length = 0;

    this.scanlinePattern = null;
    this.vignette = null;
    this.ambient = null;
    this.lastCursorCell = null;
    this.signature = '';
  }

  // ────────────────────────────────────────────────────────────── metrics

  private fontSpec(size: number): string {
    const rounded = Math.max(1, Math.round(size * 100) / 100);
    return `${rounded}px ${this.fontFamily}`;
  }

  /** Average advance width of one monospace cell at the current `ctx.font`. */
  private measureAdvance(): number {
    let width = 0;
    try {
      width = this.ctx.measureText(MEASURE_SAMPLE).width;
    } catch {
      width = 0;
    }
    return Number.isFinite(width) && width > 0 ? width / MEASURE_SAMPLE.length : 0;
  }

  /**
   * Solve the layout: exactly `columns` cells across the padded width, then
   * derive line height, row count, vertical centering and the baseline offset.
   */
  private computeMetrics(): void {
    const paddingX = Math.max(0, TERMINAL_CONFIG.padding.x);
    const paddingY = Math.max(0, TERMINAL_CONFIG.padding.y);
    const contentLeft = paddingX;
    const contentTop = paddingY;
    const contentWidth = Math.max(1, this.pixelWidth - paddingX * 2);
    const contentHeight = Math.max(1, this.pixelHeight - paddingY * 2);

    const maxColumns = Math.max(MIN_COLUMNS, TERMINAL_CONFIG.maxColumns);
    const columns = clamp(Math.round(this.preferredColumns), MIN_COLUMNS, maxColumns);

    this.ctx.font = this.fontSpec(this.baseFontSize);
    const referenceAdvance = this.measureAdvance();
    const baseAdvance =
      referenceAdvance > 0.001 ? referenceAdvance : this.baseFontSize * FALLBACK_ADVANCE_RATIO;

    const desiredAdvance = contentWidth / columns;
    let fontSize = (this.baseFontSize * desiredAdvance) / baseAdvance;

    // One correction pass against the real texel advance so the glyph grid and
    // the cell grid agree even for fonts with rounded/hinted advances.
    if (Number.isFinite(fontSize) && fontSize > 0) {
      this.ctx.font = this.fontSpec(fontSize);
      const actualAdvance = this.measureAdvance();
      if (actualAdvance > 0.001) {
        const correction = desiredAdvance / actualAdvance;
        if (Number.isFinite(correction) && correction > 0.1 && correction < 10) fontSize *= correction;
      }
    } else {
      fontSize = this.baseFontSize;
    }
    fontSize = clamp(fontSize, MIN_FONT_SIZE, Math.max(MIN_FONT_SIZE, this.pixelHeight));

    let lineHeight = Math.max(1, Math.round(fontSize * TERMINAL_CONFIG.lineHeight));
    const maxRows = Math.max(MIN_ROWS, TERMINAL_CONFIG.maxRows);

    // Degenerate canvas: shrinking the line box is the only way to honour both
    // the `rows >= 8` clamp and the "block fits the content rect" invariant.
    if (contentHeight < MIN_ROWS * lineHeight) {
      lineHeight = Math.max(1, Math.floor(contentHeight / MIN_ROWS));
    }

    const rows = clamp(Math.floor(contentHeight / lineHeight), MIN_ROWS, maxRows);
    const charWidth = contentWidth / columns;
    const slack = Math.max(0, contentHeight - rows * lineHeight);
    const drawTop = contentTop + Math.floor(slack / 2);

    // Baseline: center the font's ascent/descent box inside the line box so a
    // row's glyphs sit on the cell grid instead of floating.
    this.ctx.font = this.fontSpec(fontSize);
    const probe = this.ctx.measureText('MHg');
    const ascent = Number.isFinite(probe.fontBoundingBoxAscent) ? probe.fontBoundingBoxAscent : fontSize * 0.8;
    const descent = Number.isFinite(probe.fontBoundingBoxDescent)
      ? probe.fontBoundingBoxDescent
      : fontSize * 0.2;
    const centeredBaseline = (lineHeight - (ascent + descent)) / 2 + ascent;
    const baselineOffset = clamp(centeredBaseline, fontSize * 0.55, lineHeight - fontSize * 0.12);

    this.fontSize = fontSize;
    this.drawTop = drawTop;

    this.metrics.width = this.pixelWidth;
    this.metrics.height = this.pixelHeight;
    this.metrics.columns = columns;
    this.metrics.rows = rows;
    this.metrics.charWidth = charWidth;
    this.metrics.lineHeight = lineHeight;
    this.metrics.contentLeft = contentLeft;
    this.metrics.contentTop = contentTop;
    this.metrics.contentWidth = contentWidth;
    this.metrics.contentHeight = contentHeight;
    this.metrics.baselineOffset = baselineOffset;
  }

  /** Re-run the solve once the webfont is usable, then repaint. */
  private refreshWhenFontsReady(): void {
    const fonts = typeof document === 'undefined' ? undefined : document.fonts;
    if (!fonts) return;

    const refresh = (): void => {
      if (this.disposed) return;
      this.computeMetrics();
      this.invalidate();
    };
    const ignore = (): void => {
      /* Font loading is strictly best effort: the fallback stack stays usable. */
    };

    try {
      const pending = fonts.load(primaryFontSpec(this.baseFontSize));
      if (pending && typeof pending.then === 'function') {
        void pending.then(refresh).catch(ignore);
      }
    } catch {
      /* Older engines reject the spec synchronously — keep the fallback font. */
    }

    try {
      if (fonts.ready && typeof fonts.ready.then === 'function') {
        void fonts.ready.then(refresh).catch(ignore);
      }
    } catch {
      /* `fonts.ready` is unavailable: nothing else to do. */
    }
  }

  // ────────────────────────────────────────────────────────────── effects

  private buildEffects(): void {
    this.buildScanlines();
    this.buildGrain();
    this.buildTubeShading();
  }

  /** One dark line every `scanlinePeriod` px, baked into a repeating pattern. */
  private buildScanlines(): void {
    const period = Math.max(1, Math.round(TERMINAL_CONFIG.effects.scanlinePeriod));
    const tile = createTerminalCanvas(SCANLINE_TILE_WIDTH, period);
    const tileCtx = tile ? tile.getContext('2d') : null;
    if (!tile || !tileCtx) return;

    const opacity = clamp(TERMINAL_CONFIG.effects.scanlineOpacity, 0, 1);
    tileCtx.fillStyle = `rgba(0, 0, 0, ${opacity.toFixed(3)})`;
    tileCtx.fillRect(0, 0, SCANLINE_TILE_WIDTH, 1);

    this.scanlineTile = tile;
    this.scanlinePattern = this.ctx.createPattern(tile, 'repeat');
  }

  /** Two/three grain plates; the repaint counter picks which one is shown. */
  private buildGrain(): void {
    this.noiseTiles = [];
    this.noisePatterns = [];

    for (let index = 0; index < NOISE_TILE_COUNT; index++) {
      const tile = createNoiseTile(NOISE_TILE_SIZE, (0x9e3779b9 ^ (index * 0x85ebca6b)) >>> 0);
      if (!tile) continue;
      const pattern = this.ctx.createPattern(tile, 'repeat');
      if (!pattern) continue;
      this.noiseTiles.push(tile);
      this.noisePatterns.push(pattern);
    }
  }

  /** Radial vignette + a faint amber pool of light in the middle of the tube. */
  private buildTubeShading(): void {
    const width = this.pixelWidth;
    const height = this.pixelHeight;
    const centerX = width / 2;
    const centerY = height / 2;
    const radius = Math.hypot(width, height) * 0.62;
    const strength = clamp(TERMINAL_CONFIG.effects.vignetteStrength, 0, 1);

    const vignette = this.ctx.createRadialGradient(
      centerX,
      centerY,
      Math.min(width, height) * 0.16,
      centerX,
      centerY,
      radius,
    );
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(0.55, `rgba(0, 0, 0, ${(strength * 0.28).toFixed(3)})`);
    vignette.addColorStop(1, `rgba(0, 0, 0, ${strength.toFixed(3)})`);
    this.vignette = vignette;

    const ambient = this.ctx.createRadialGradient(
      centerX,
      height * 0.46,
      0,
      centerX,
      height * 0.46,
      radius * 0.9,
    );
    ambient.addColorStop(0, withAlpha(TERMINAL_CONFIG.colors.prompt, 0.05));
    ambient.addColorStop(0.6, withAlpha(TERMINAL_CONFIG.colors.prompt, 0.018));
    ambient.addColorStop(1, withAlpha(TERMINAL_CONFIG.colors.prompt, 0));
    this.ambient = ambient;
  }

  // ────────────────────────────────────────────────────────────── painting

  private paint(snapshot: TerminalSnapshot, cursorVisible: boolean, powerOn: number): void {
    const ctx = this.ctx;
    const width = this.pixelWidth;
    const height = this.pixelHeight;

    ctx.save();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';

    // 1. Tube background (never pure black, so scanlines have something to bite).
    ctx.fillStyle = TERMINAL_CONFIG.colors.background;
    ctx.fillRect(0, 0, width, height);

    // 2. Faint amber pool of light behind the phosphor.
    if (this.ambient) {
      ctx.fillStyle = this.ambient;
      ctx.fillRect(0, 0, width, height);
    }

    // 3. Text + cursor (clipped to the content rectangle internally).
    this.paintText(snapshot, cursorVisible, powerOn);

    // 4. Vignette after the text so the glass corners fall off around glyphs.
    if (this.vignette) {
      ctx.fillStyle = this.vignette;
      ctx.fillRect(0, 0, width, height);
    }

    // 5. Scanlines modulate the emitted light, hence after the text.
    if (this.scanlinePattern) {
      ctx.save();
      ctx.globalAlpha = 0.4 + 0.6 * powerOn;
      ctx.fillStyle = this.scanlinePattern;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    // 6. Film grain, one plate per repaint.
    if (this.noisePatterns.length > 0) {
      const pattern = this.noisePatterns[this.repaintCount % this.noisePatterns.length];
      if (pattern) {
        ctx.save();
        const noise = clamp(TERMINAL_CONFIG.effects.noiseOpacity, 0, 1);
        ctx.globalAlpha = noise * (0.35 + 0.65 * powerOn);
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
    }

    // 7. Warm-up beam on top of everything.
    if (powerOn < 1) this.paintPowerOn(powerOn);

    ctx.restore();
  }

  private paintText(snapshot: TerminalSnapshot, cursorVisible: boolean, powerOn: number): void {
    const ctx = this.ctx;
    const metrics = this.metrics;
    const lines = snapshot.lines;
    const visibleStart = this.computeWindowStart(snapshot);
    const cursorCell = this.computeCursorCell(snapshot, visibleStart);

    // Recorded even while the cursor block is blink-hidden so hit-testing works.
    this.lastCursorCell = cursorCell;
    if (powerOn <= 0.004) return;

    ctx.save();

    // Hard clip: nothing can leave the glass, not even a stray glyph.
    ctx.beginPath();
    ctx.rect(metrics.contentLeft, metrics.contentTop, metrics.contentWidth, metrics.contentHeight);
    ctx.clip();

    ctx.font = this.fontSpec(this.fontSize);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.globalAlpha = powerOn;

    const glowBlur = TERMINAL_CONFIG.effects.glowBlur;
    const glowOpacity = clamp(TERMINAL_CONFIG.effects.glowOpacity, 0, 1);
    if (glowBlur > 0 && glowOpacity > 0) {
      // Amber halo around every glyph: subtle phosphor bleed, never a real blur.
      ctx.shadowColor = withAlpha(TERMINAL_CONFIG.colors.text, glowOpacity);
      ctx.shadowBlur = glowBlur;
    }

    for (let row = 0; row < metrics.rows; row++) {
      const lineIndex = visibleStart + row;
      if (lineIndex >= lines.length) break;

      const segments = lines[lineIndex].segments;
      const baselineY = this.drawTop + row * metrics.lineHeight + metrics.baselineOffset;
      let column = 0;

      for (let index = 0; index < segments.length && column < metrics.columns; index++) {
        const segment = segments[index];
        const text = truncateToCells(segment.text, metrics.columns - column);
        if (text.length === 0) continue;

        ctx.fillStyle = styleColor(segment.style);
        ctx.fillText(text, metrics.contentLeft + column * metrics.charWidth, baselineY);
        column += text.length;
      }
    }

    if (cursorCell && cursorVisible && !snapshot.busy) {
      const cellTop =
        this.drawTop + cursorCell.row * metrics.lineHeight + metrics.baselineOffset -
        this.fontSize * CURSOR_TOP_RATIO;
      const maxLeft = metrics.contentLeft + metrics.contentWidth - metrics.charWidth;
      const left = Math.min(cursorCell.x, Math.max(metrics.contentLeft, maxLeft));

      // Crisp block: no phosphor halo on the cursor, only on the glyphs.
      ctx.shadowBlur = 0;
      ctx.shadowColor = 'transparent';
      ctx.globalAlpha = clamp(powerOn * 0.92, 0, 1);
      ctx.fillStyle = TERMINAL_CONFIG.colors.text;
      ctx.fillRect(left, cellTop, metrics.charWidth, this.fontSize * CURSOR_HEIGHT_RATIO);
    }

    ctx.restore();
  }

  /** Classic CRT warm-up: a collapsed bright line that opens into the picture. */
  private paintPowerOn(powerOn: number): void {
    const ctx = this.ctx;
    const width = this.pixelWidth;
    const height = this.pixelHeight;
    const centerY = height / 2;
    const progress = clamp(powerOn, 0, 1);
    const open = 1 - (1 - progress) * (1 - progress);
    const halfHeight = Math.max(1, (height / 2) * open);
    const fade = 1 - progress;
    const flicker = TERMINAL_CONFIG.effects.flicker;
    const jitter = flicker > 0 ? 1 - Math.random() * flicker : 1;

    ctx.save();

    const band = ctx.createLinearGradient(0, centerY - halfHeight, 0, centerY + halfHeight);
    band.addColorStop(0, withAlpha(TERMINAL_CONFIG.colors.bright, 0));
    band.addColorStop(0.5, withAlpha(TERMINAL_CONFIG.colors.bright, 0.16 * fade * jitter));
    band.addColorStop(1, withAlpha(TERMINAL_CONFIG.colors.bright, 0));
    ctx.fillStyle = band;
    ctx.fillRect(0, centerY - halfHeight, width, halfHeight * 2);

    ctx.strokeStyle = withAlpha(TERMINAL_CONFIG.colors.bright, clamp(0.8 * fade * jitter, 0, 1));
    ctx.lineWidth = 1 + fade * 2;
    ctx.beginPath();
    ctx.moveTo(0, centerY - halfHeight + 0.5);
    ctx.lineTo(width, centerY - halfHeight + 0.5);
    if (halfHeight > 1.5) {
      ctx.moveTo(0, centerY + halfHeight - 0.5);
      ctx.lineTo(width, centerY + halfHeight - 0.5);
    }
    ctx.stroke();

    ctx.restore();
  }

  // ────────────────────────────────────────────────────────────── windows

  /** Index of the first visible line: tail by default, shifted for the cursor. */
  private computeVisibleStart(snapshot: TerminalSnapshot): number {
    const total = snapshot.lines.length;
    const rows = this.metrics.rows;
    const bottomStart = Math.max(0, total - rows);
    const cursor = snapshot.cursor;
    if (!cursor) return bottomStart;

    const cursorLine = clamp(Math.floor(cursor.lineIndex), 0, Math.max(0, total - 1));
    if (cursorLine < bottomStart) {
      return clamp(cursorLine - rows + 1, 0, bottomStart);
    }
    return bottomStart;
  }

  /**
   * Index of the first visible line, honouring the manual scroll offset.
   * An explicit scroll always wins over the "follow the cursor" behaviour, so a
   * wheel scroll never gets yanked back.
   */
  private computeWindowStart(snapshot: TerminalSnapshot): number {
    if (this.scrollOffset > 0) {
      const total = snapshot.lines.length;
      const rows = this.metrics.rows;
      const bottomStart = Math.max(0, total - rows);
      return clamp(bottomStart - this.scrollOffset, 0, bottomStart);
    }
    return this.computeVisibleStart(snapshot);
  }

  /**
   * Scroll the viewport by `deltaRows` (positive scrolls back into history).
   * Returns true when the visible window actually moved, so the host can repaint.
   */
  scrollBy(deltaRows: number, totalLines: number): boolean {
    const rows = this.metrics.rows;
    // Cannot scroll past the top of the retained buffer.
    const maxOffset = Math.max(0, totalLines - rows);
    const next = clamp(this.scrollOffset + deltaRows, 0, maxOffset);
    if (next === this.scrollOffset) return false;
    this.scrollOffset = next;
    this.invalidate();
    return true;
  }

  /** Rows currently scrolled back from the tail (0 = following output). */
  get scrollRows(): number {
    return this.scrollOffset;
  }

  /** True when the view is pinned to the newest output. */
  get isAtBottom(): boolean {
    return this.scrollOffset === 0;
  }

  /** Snap back to following the newest output. */
  scrollToBottom(): void {
    this.scrollOffset = 0;
  }



  /** Cursor cell inside the visible window, clamped to the column budget. */
  private computeCursorCell(
    snapshot: TerminalSnapshot,
    visibleStart: number,
  ): { row: number; column: number; x: number; y: number } | null {
    const cursor = snapshot.cursor;
    if (!cursor) return null;

    const metrics = this.metrics;
    const row = cursor.lineIndex - visibleStart;
    if (row < 0 || row >= metrics.rows) return null;

    const line = snapshot.lines[cursor.lineIndex];
    const textLength = line ? lineTextLength(line) : 0;
    // Beyond the last character the block snaps to the end of the text. At the
    // right margin it folds into the last cell, like a real VT, so the block is
    // always fully visible inside the glass instead of being clipped away.
    let column = clamp(Math.floor(cursor.charIndex), 0, Math.min(textLength, metrics.columns));
    if (column >= metrics.columns) column = Math.max(0, metrics.columns - 1);

    return {
      row,
      column,
      x: metrics.contentLeft + column * metrics.charWidth,
      y: this.drawTop + row * metrics.lineHeight,
    };
  }

  // ────────────────────────────────────────────────────────────── dirty check

  /**
   * Cheap content signature: line/char counts, a rolling hash of the *visible*
   * window (plus one row of overscan on each side), cursor position, busy flag,
   * blink state, layout revision and a quantised power-on ramp.
   *
   * Hashing the window rather than just the tail matters: when the cursor is
   * scrolled up, the rows on screen are not the last ones in the buffer, and a
   * tail-only hash would miss edits inside the visible region.
   */
  private buildSignature(snapshot: TerminalSnapshot, cursorVisible: boolean, powerOn: number): string {
    const lines = snapshot.lines;
    const rows = this.metrics.rows;
    const visibleStart = this.computeWindowStart(snapshot);
    const hashStart = Math.max(0, visibleStart - SIGNATURE_OVERSCAN_ROWS);
    const hashEnd = Math.min(lines.length, visibleStart + rows + SIGNATURE_OVERSCAN_ROWS);

    let characters = 0;
    let hash = 0x811c9dc5;

    for (let index = 0; index < lines.length; index++) {
      const segments = lines[index].segments;
      const inWindow = index >= hashStart && index < hashEnd;
      for (let s = 0; s < segments.length; s++) {
        const text = segments[s].text;
        characters += text.length;
        if (!inWindow) continue;
        for (let c = 0; c < text.length; c++) {
          hash = Math.imul(hash ^ text.charCodeAt(c), 0x01000193);
        }
        // Style changes must repaint too, so fold the style tag in.
        hash = Math.imul(hash ^ styleTag(segments[s].style), 0x01000193);
      }
      if (inWindow) hash = Math.imul(hash ^ 0x2f, 0x01000193);
    }

    const cursor = snapshot.cursor;
    return [
      this.revision,
      this.metrics.columns,
      this.metrics.rows,
      lines.length,
      characters,
      hash >>> 0,
      cursor ? cursor.lineIndex : -1,
      cursor ? cursor.charIndex : -1,
      snapshot.busy ? 1 : 0,
      cursorVisible ? 1 : 0,
      Math.round(powerOn * 64),
    ].join(':');
  }
}
