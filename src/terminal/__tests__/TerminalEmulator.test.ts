/**
 * TerminalEmulator unit tests.
 *
 * Focus on the invariants that protect the CRT glass:
 *  • no row ever exceeds the column count,
 *  • the typewriter fills the *correct* row object,
 *  • prompt + input wrapping never overflows,
 *  • scrollback trimming keeps the buffer bounded,
 *  • the snapshot cursor always points at the end of the input line.
 */

import { describe, expect, it } from 'vitest';
import { TERMINAL_CONFIG } from '../../config/terminal.config.ts';
import { TerminalEmulator } from '../TerminalEmulator.ts';
import type { TerminalSnapshot } from '../types.ts';

function makeEmulator(columns = 20, prompt = 'Github@VT220:~$'): TerminalEmulator {
  return new TerminalEmulator({ columns, prompt });
}

function rowText(snapshot: TerminalSnapshot, index: number): string {
  const line = snapshot.lines[index];
  if (!line) return '';
  return line.segments.map((segment) => segment.text).join('');
}

/** Run the typewriter until it drains (bounded, so a bug cannot hang the suite). */
function drain(emulator: TerminalEmulator, maxTicks = 5000): void {
  let ticks = 0;
  while (emulator.hasPendingOutput && ticks < maxTicks) {
    emulator.update(16);
    ticks += 1;
  }
}

describe('TerminalEmulator', () => {
  it('wraps long lines to the column count', () => {
    const emulator = makeEmulator(10);
    emulator.printStatic('abcdefghijklmnopqrstuvwxyz');
    const snapshot = emulator.getSnapshot();

    // 26 chars at 10 columns => 3 rows; the prompt+input adds its own wrapped
    // rows ("Github@VT220:~$ " is 16 chars => 2 rows at 10 columns).
    expect(snapshot.lines.length).toBe(5);
    expect(rowText(snapshot, 0)).toBe('abcdefghij');
    for (const line of snapshot.lines) {
      const length = line.segments.reduce((sum, s) => sum + s.text.length, 0);
      expect(length).toBeLessThanOrEqual(10);
    }
  });

  it('reveals output progressively and lands the text in the right row', () => {
    const emulator = makeEmulator(40);
    emulator.print('hello world', { cps: 200, lineDelayMs: 0 });

    // First tick should reveal only part of the row.
    emulator.update(16);
    const partial = emulator.getSnapshot();
    expect(partial.busy).toBe(true);
    expect(rowText(partial, 0).length).toBeGreaterThan(0);
    expect(rowText(partial, 0).length).toBeLessThan('hello world'.length);

    drain(emulator);
    const finalSnapshot = emulator.getSnapshot();
    expect(finalSnapshot.busy).toBe(false);
    expect(rowText(finalSnapshot, 0)).toBe('hello world');
  });

  it('never writes into a row that was pushed later', () => {
    const emulator = makeEmulator(40);
    emulator.print('first', { cps: 120, lineDelayMs: 0 });
    // Push a second job while the first is still animating.
    emulator.print('second', { cps: 120, lineDelayMs: 0 });

    drain(emulator);
    const snapshot = emulator.getSnapshot();
    expect(rowText(snapshot, 0)).toBe('first');
    expect(rowText(snapshot, 1)).toBe('second');
  });

  it('wraps the prompt + input and keeps the cursor on the last row', () => {
    const emulator = makeEmulator(12);
    emulator.setInput('0123456789ABCDEF');

    const snapshot = emulator.getSnapshot();
    const rows = snapshot.lines;
    expect(rows.length).toBeGreaterThan(1);

    // The prompt is 16 chars, so it legitimately spans rows at 12 columns:
    // concatenating every row must reproduce the full prompt + input.
    expect(rows.map((_, index) => rowText(snapshot, index)).join('')).toBe(
      'Github@VT220:~$ 0123456789ABCDEF',
    );

    for (const line of rows) {
      const length = line.segments.reduce((sum, s) => sum + s.text.length, 0);
      expect(length).toBeLessThanOrEqual(12);
    }

    expect(snapshot.cursor).not.toBeNull();
    expect(snapshot.cursor?.lineIndex).toBe(rows.length - 1);
  });

  it('keeps the whole session history (scrollback is unlimited by default)', () => {
    const emulator = makeEmulator(20);
    for (let i = 0; i < 400; i += 1) emulator.printStatic(`row ${i}`);

    const snapshot = emulator.getSnapshot();
    // The shipped cap is deliberately far above anything a session prints, so
    // history is effectively unlimited while still bounded against runaway
    // programs.
    expect(TERMINAL_CONFIG.scrollbackRows).toBeGreaterThan(10_000);
    // 400 printed rows + the prompt row.
    expect(snapshot.lines.length).toBe(401);
    // The oldest row survives and the newest is intact.
    expect(rowText(snapshot, 0)).toBe('row 0');
    expect(rowText(snapshot, snapshot.lines.length - 2)).toBe('row 399');
  });

  it('clears output but keeps command history', () => {
    const emulator = makeEmulator(30);
    emulator.printStatic('noise');
    emulator.pushCommandHistory('help');
    emulator.clear();

    expect(emulator.getSnapshot().lines.length).toBe(1); // prompt only
    expect(emulator.getCommandHistory()).toEqual(['help']);
  });

  it('re-wraps existing content when the column count changes', () => {
    const emulator = makeEmulator(40);
    emulator.printStatic('x'.repeat(60));
    expect(emulator.getSnapshot().lines.length).toBe(3);

    emulator.setColumns(20);
    const snapshot = emulator.getSnapshot();
    for (const line of snapshot.lines) {
      const length = line.segments.reduce((sum, s) => sum + s.text.length, 0);
      expect(length).toBeLessThanOrEqual(20);
    }
  });

  it('records command history without consecutive duplicates', () => {
    const emulator = makeEmulator();
    emulator.pushCommandHistory('help');
    emulator.pushCommandHistory('help');
    emulator.pushCommandHistory('  ');
    emulator.pushCommandHistory('history');
    expect(emulator.getCommandHistory()).toEqual(['help', 'history']);
  });

  it('prints an empty line as an empty row', () => {
    const emulator = makeEmulator();
    emulator.printStatic('');
    const snapshot = emulator.getSnapshot();
    // one empty row + prompt
    expect(snapshot.lines.length).toBe(2);
    expect(rowText(snapshot, 0)).toBe('');
  });
});
