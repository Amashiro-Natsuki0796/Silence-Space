/**
 * TerminalRenderer layout tests (jsdom-free).
 *
 * TerminalRenderer requires a DOM canvas, so these tests run only when a real
 * canvas implementation is present (i.e. the browser or a canvas-capable
 * environment). The pure layout invariants are what matter most:
 *
 *   • the text block never escapes the padded content rectangle,
 *   • exactly `preferredColumns` cells fit across,
 *   • the cursor cell lies inside the content rect,
 *   • a redraw is a no-op when nothing changed (dirty signature),
 *   • a power-on ramp still draws.
 */

import { describe, expect, it } from 'vitest';
import { TerminalRenderer } from '../TerminalRenderer.ts';
import type { TerminalSnapshot } from '../types.ts';

function canUseCanvas(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const canvas = document.createElement('canvas');
    return canvas.getContext('2d') !== null;
  } catch {
    return false;
  }
}

const hasCanvas = canUseCanvas();

const snapshot = (lines: string[], cursor: { lineIndex: number; charIndex: number } | null = null, busy = false): TerminalSnapshot => ({
  lines: lines.map((text) => ({ segments: [{ text }] })),
  cursor,
  busy,
});

describe.skipIf(!hasCanvas)('TerminalRenderer', () => {
  it('fits the requested number of columns inside the padded content rect', () => {
    const renderer = new TerminalRenderer({ width: 1024, height: 768, preferredColumns: 46 });
    const m = renderer.metrics;

    expect(m.width).toBe(1024);
    expect(m.height).toBe(768);
    expect(m.columns).toBe(46);
    expect(m.rows).toBeGreaterThanOrEqual(8);

    // Every column must be inside the content width.
    expect(m.columns * m.charWidth).toBeLessThanOrEqual(m.contentWidth + 0.51);
    // Every row must be inside the content height.
    expect(m.rows * m.lineHeight).toBeLessThanOrEqual(m.contentHeight + 0.51);

    renderer.dispose();
  });

  it('keeps the cursor cell inside the content rect', () => {
    const renderer = new TerminalRenderer({ width: 1024, height: 768, preferredColumns: 46 });
    const cell = renderer.draw(
      snapshot(['Github@VT220:~$ help', 'Available commands:'], { lineIndex: 1, charIndex: 19 }),
      { cursorVisible: true },
    );
    expect(cell).toBe(true);

    const cursor = renderer.getCursorCell();
    expect(cursor).not.toBeNull();
    if (cursor) {
      expect(cursor.x).toBeGreaterThanOrEqual(renderer.metrics.contentLeft - 1);
      expect(cursor.x + renderer.metrics.charWidth).toBeLessThanOrEqual(
        renderer.metrics.contentLeft + renderer.metrics.contentWidth + 1,
      );
      expect(cursor.y).toBeGreaterThanOrEqual(renderer.metrics.contentTop - 1);
      expect(cursor.y + renderer.metrics.lineHeight).toBeLessThanOrEqual(
        renderer.metrics.contentTop + renderer.metrics.contentHeight + 1,
      );
    }

    renderer.dispose();
  });

  it('skips repainting when nothing changed', () => {
    const renderer = new TerminalRenderer({ width: 512, height: 384 });
    const snap = snapshot(['hello'], { lineIndex: 0, charIndex: 5 });

    expect(renderer.draw(snap, { cursorVisible: true })).toBe(true);
    expect(renderer.draw(snap, { cursorVisible: true })).toBe(false);
    // A cursor blink is a visible change.
    expect(renderer.draw(snap, { cursorVisible: false })).toBe(true);

    renderer.dispose();
  });

  it('repaints after invalidate()', () => {
    const renderer = new TerminalRenderer({ width: 512, height: 384 });
    const snap = snapshot(['abc'], { lineIndex: 0, charIndex: 3 });

    renderer.draw(snap, { cursorVisible: true });
    expect(renderer.draw(snap, { cursorVisible: true })).toBe(false);
    renderer.invalidate();
    expect(renderer.draw(snap, { cursorVisible: true })).toBe(true);

    renderer.dispose();
  });

  it('does not draw after dispose()', () => {
    const renderer = new TerminalRenderer({ width: 256, height: 192 });
    renderer.dispose();
    expect(renderer.draw(snapshot(['x']))).toBe(false);
  });
});
