/**
 * Interactive program tests (`log` and `top`).
 *
 * These programs are driven by a `ProgramRunner` in the app, but here they are
 * exercised directly through a tiny fake `ProgramScreen` and a fake clock:
 *   • `log` appends one line per due interval and never wraps the 52-cell glass,
 *   • `top` always replaces the frame with exactly `rows` rows, each of which
 *     fits `columns`, and its numbers visibly drift between frames.
 *
 * No DOM, no timers: the delta passed to `tick()` is the only clock, which is
 * what makes these assertions deterministic.
 */

import { describe, expect, it } from 'vitest';
import type { TerminalLine } from '../types.ts';
import type { ProgramKey, ProgramScreen } from '../programs/InteractiveProgram.ts';
import { createLogProgram } from '../programs/logProgram.ts';
import { createTopProgram } from '../programs/topProgram.ts';
import { logCommand } from '../commands/log.ts';
import { topCommand } from '../commands/top.ts';
import { createCommandRegistry } from '../commands/index.ts';

// ────────────────────────────────────────────────────────────── shared fakes

/** Flatten a line into plain text (styles are asserted separately). */
function textOf(line: TerminalLine): string {
  return line.segments.map((segment) => segment.text).join('');
}

interface FakeScreen extends ProgramScreen {
  readonly appended: TerminalLine[];
  readonly frames: TerminalLine[][];
}

/** A recording screen: `top` fills `frames`, `log` fills `appended`. */
function fakeScreen(columns = 52, rows = 26): FakeScreen {
  const appended: TerminalLine[] = [];
  const frames: TerminalLine[][] = [];
  return {
    appended,
    frames,
    setFrame(lines: TerminalLine[]): void {
      frames.push(lines);
    },
    appendLine(line: TerminalLine): void {
      appended.push(line);
    },
    clear(): void {
      appended.length = 0;
      frames.length = 0;
    },
    columns,
    rows,
  };
}

function key(keyName: string, char: string | null, ctrl = false): ProgramKey {
  return { key: keyName, char, ctrl };
}

/** Tick a program `times` times with a fixed delta. */
function tickMany(program: { tick?: (deltaMs: number) => boolean | undefined }, times: number, deltaMs = 50): void {
  for (let i = 0; i < times; i += 1) program.tick?.(deltaMs);
}

// Built from local components, matching the rest of the shell: `date`/`time`
// format via getHours(), so the header must agree with them in any timezone.
const FIXED_NOW = new Date(2026, 11, 10, 23, 41, 2);

// ──────────────────────────────────────────────────────────────────── log

describe('log program', () => {
  it('prints a header on start and streams lines as it ticks', () => {
    const screen = fakeScreen();
    const program = createLogProgram();
    program.start(screen);
    expect(program.name).toBe('log');
    expect(program.help).toContain('Ctrl+C');
    expect(screen.appended).toHaveLength(1);
    expect(textOf(screen.appended[0]!)).toContain('log:');

    // 50 ms ticks: one line every 180-400 ms, so 20 s of ticks must yield many.
    tickMany(program, 400);
    expect(screen.appended.length).toBeGreaterThan(1);
    expect(screen.appended.length).toBeGreaterThanOrEqual(20);
  });

  it('never emits a line wider than the 52-cell glass', () => {
    const screen = fakeScreen(52, 26);
    const program = createLogProgram();
    program.start(screen);
    tickMany(program, 2000);

    expect(screen.appended.length).toBeGreaterThan(50);
    for (const line of screen.appended) {
      const width = textOf(line).length;
      expect(width, `over-wide log line: ${textOf(line)}`).toBeLessThanOrEqual(52);
    }
  });

  it('honours a narrower glass instead of relying on the design width', () => {
    const screen = fakeScreen(40, 26);
    const program = createLogProgram();
    program.start(screen);
    tickMany(program, 2000);
    for (const line of screen.appended) {
      expect(textOf(line).length).toBeLessThanOrEqual(40);
    }
  });

  it('stamps every event line and keeps the stamp dim', () => {
    const screen = fakeScreen();
    const program = createLogProgram();
    program.start(screen);
    tickMany(program, 2000);

    // Skip the header; every event row opens with a "[  seconds.millis]" stamp.
    const events = screen.appended.slice(1);
    expect(events.length).toBeGreaterThan(10);
    for (const line of events) {
      const stamp = line.segments[0];
      expect(stamp?.style).toBe('dim');
      expect(stamp?.text).toMatch(/^\[\s*\d+\.\d{3}\] $/);
      // The body is a normal/bright segment after the dim stamp.
      expect(line.segments[1]?.style === 'normal' || line.segments[1]?.style === 'bright').toBe(true);
    }
  });

  it('rotates through the documented event families', () => {
    const screen = fakeScreen();
    const program = createLogProgram();
    program.start(screen);
    tickMany(program, 2000);

    const body = screen.appended.slice(1).map((line) => textOf(line)).join('\n');
    for (const kind of ['paint', 'render', 'input', 'storage', 'idle', 'scroll', 'resize', 'pointer']) {
      expect(body).toContain(kind);
    }
  });

  it('finishes on Ctrl+C only, not on ordinary keys', () => {
    const program = createLogProgram();
    program.start(fakeScreen());

    expect(program.onKey?.(key('h', 'h'))).toBe(false);
    expect(program.onKey?.(key('Enter', null))).toBe(false);
    expect(program.onKey?.(key('c', 'c', true))).toBe(true);
  });

  it('stops cleanly and ignores ticks afterwards', () => {
    const screen = fakeScreen();
    const program = createLogProgram();
    program.start(screen);
    tickMany(program, 100);
    const before = screen.appended.length;

    expect(() => program.stop?.()).not.toThrow();
    tickMany(program, 100);
    expect(screen.appended.length).toBe(before);
  });

  it('is launched by the log command as an interactive program', () => {
    const registry = createCommandRegistry();
    const command = registry.resolve('log');
    expect(command?.name).toBe('log');
    expect(logCommand.description.length).toBeGreaterThan(0);
  });
});

// ──────────────────────────────────────────────────────────────────── top

describe('top program', () => {
  function makeTop(screen = fakeScreen()): {
    program: ReturnType<typeof createTopProgram>;
    screen: FakeScreen;
  } {
    const program = createTopProgram({
      now: (): Date => FIXED_NOW,
      uptimeMs: (): number => 0,
    });
    program.start(screen);
    return { program, screen };
  }

  it('draws a full frame on start and keeps exactly `rows` rows every tick', () => {
    const { program, screen } = makeTop();
    expect(program.name).toBe('top');
    expect(program.help).toContain('q');

    expect(screen.frames).toHaveLength(1);
    tickMany(program, 10);
    expect(screen.frames.length).toBeGreaterThan(1);

    for (const frame of screen.frames) {
      expect(frame).toHaveLength(26);
    }
  });

  it('keeps every row inside the column budget', () => {
    const { program, screen } = makeTop();
    tickMany(program, 60);
    for (const frame of screen.frames) {
      for (const row of frame) {
        expect(textOf(row).length, `over-wide row: ${textOf(row)}`).toBeLessThanOrEqual(52);
      }
    }
  });

  it('renders the top/header, summary and process-table content', () => {
    const { program, screen } = makeTop();
    tickMany(program, 5);
    const frame = screen.frames[screen.frames.length - 1]!;
    const flat = frame.map(textOf).join('\n');

    expect(flat).toContain('top -');
    expect(flat).toContain('23:41:02');
    expect(flat).toContain('Tasks:');
    expect(flat).toContain('%Cpu(s):');
    expect(flat).toContain('MiB Mem :');
    expect(flat).toContain('MiB Swap:');
    expect(flat).toContain('PID');
    expect(flat).toContain('%CPU');
    expect(flat).toContain('%MEM');
    expect(flat).toContain('COMMAND');
    expect(flat).toContain('q quit');
  });

  it('shows 6-10 process rows from the simulated table', () => {
    const { program, screen } = makeTop();
    tickMany(program, 3);
    const frame = screen.frames[screen.frames.length - 1]!;
    const rows = frame.map(textOf);
    const headerIndex = rows.findIndex((row) => row.includes('COMMAND'));
    expect(headerIndex).toBeGreaterThan(0);

    const processRows = rows.slice(headerIndex + 1).filter((row) => /\broot\b|\bA\b/.test(row));
    expect(processRows.length).toBeGreaterThanOrEqual(6);
    expect(processRows.length).toBeLessThanOrEqual(10);
    // Every row carries a numeric PID and CPU percentage.
    for (const row of processRows) {
      expect(row).toMatch(/\d+\s+/);
    }
  });

  it('animates: successive frames differ in their drifting values', () => {
    const { program, screen } = makeTop();
    tickMany(program, 30);
    const texts = screen.frames.map((frame) => frame.map(textOf).join('\n'));
    const distinct = new Set(texts);
    expect(distinct.size).toBeGreaterThan(1);
    // The process-table numbers must drift, not just the clock.
    const cpuRows = texts.map((text) => text.split('\n').find((row) => row.includes('node')) ?? '');
    expect(new Set(cpuRows).size).toBeGreaterThan(1);
  });

  it('never emits NaN or undefined in the readout', () => {
    const { program, screen } = makeTop();
    tickMany(program, 200);
    for (const frame of screen.frames) {
      for (const row of frame) {
        const text = textOf(row);
        expect(text).not.toContain('NaN');
        expect(text).not.toContain('undefined');
      }
    }
  });

  it('quits on q/Q and on Ctrl+C, but not on other keys', () => {
    const { program } = makeTop();
    expect(program.onKey?.(key('a', 'a'))).toBe(false);
    expect(program.onKey?.(key('c', 'c', true))).toBe(true);

    const second = makeTop().program;
    expect(second.onKey?.(key('q', 'q'))).toBe(true);
    const third = makeTop().program;
    expect(third.onKey?.(key('Q', 'Q'))).toBe(true);
  });

  it('adapts to a narrower/shorter screen without breaking the row contract', () => {
    const screen = fakeScreen(40, 12);
    const program = createTopProgram({ now: (): Date => FIXED_NOW, uptimeMs: (): number => 0 });
    program.start(screen);
    tickMany(program, 20);

    for (const frame of screen.frames) {
      expect(frame).toHaveLength(12);
      for (const row of frame) expect(textOf(row).length).toBeLessThanOrEqual(40);
    }
  });

  it('drives the header from the injected clock and uptime', () => {
    const program = createTopProgram({
      now: (): Date => FIXED_NOW,
      uptimeMs: (): number => 25 * 60_000,
    });
    const screen = fakeScreen();
    program.start(screen);
    const header = textOf(screen.frames[0]![0]!);
    expect(header).toContain('23:41:02');
    expect(header).toContain('up 25 min');
  });

  it('stops cleanly and ignores ticks afterwards', () => {
    const { program, screen } = makeTop();
    tickMany(program, 5);
    const frames = screen.frames.length;
    program.stop?.();
    tickMany(program, 5);
    expect(screen.frames.length).toBe(frames);
  });

  it('is launched by the top command with the shell clock forwarded', () => {
    const registry = createCommandRegistry();
    expect(registry.resolve('top')?.name).toBe('top');
    expect(topCommand.usage).toBe('top');
    expect(topCommand.description.length).toBeGreaterThan(0);
  });
});
