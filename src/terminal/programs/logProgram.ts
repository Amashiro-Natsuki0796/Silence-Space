/**
 * `log` — live browser-activity log.
 *
 * Simulates the kind of single-line instrumentation a browser tab would print
 * while it renders the CRT scene: paint/render/input/storage/idle/scroll/resize/
 * pointer events, stamped with a dmesg-style `[seconds.millis]` prefix.
 *
 * The program owns the glass until Ctrl+C. It has no timer of its own: the host
 * calls `tick(deltaMs)` at a fixed cadence and this module accumulates the time
 * and decides when the next line is due, so it is fully deterministic and
 * unit-testable. No DOM, no `Date.now()`, no Math.random for pacing — a tiny
 * seeded LCG keeps the numbers plausible while remaining reproducible.
 */

import type { TerminalLine, TerminalStyle } from '../types.ts';
import type { InteractiveProgram, ProgramKey, ProgramScreen } from './InteractiveProgram.ts';

/** The CRT glass is 52 cells wide; nothing may ever wrap. */
const MAX_LINE_WIDTH = 52;

/** Randomised spacing between two log lines (milliseconds). */
const MIN_INTERVAL_MS = 180;
const MAX_INTERVAL_MS = 400;

/** Header printed once when the program starts. */
const HEADER_TEXT = 'log: browser activity stream';

/**
 * Small deterministic PRNG (LCG).
 *
 * Values feed the event bodies and the line spacing; seeding it with a constant
 * makes two runs of the same tick sequence produce the same log, which keeps the
 * tests honest without making the stream look metronomic.
 */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Integer in [min, max] inclusive from a 0..1 sample. */
function between(random: () => number, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}

/** Pick one entry from a non-empty list. */
function choose<T>(random: () => number, values: readonly T[]): T {
  return values[Math.floor(random() * values.length)] as T;
}

/**
 * `[  142.884] ` — a fixed 11-cell dmesg-style stamp.
 *
 * Seconds are padded to four digits so the millis decimal point never jitters;
 * past ~2.7h the field grows by a digit, which is fine because every body is
 * clamped to the remaining width.
 */
function stampOf(elapsedMs: number): string {
  const seconds = Math.floor(elapsedMs / 1000);
  const millis = Math.floor(elapsedMs % 1000);
  return `[${String(seconds).padStart(4, ' ')}.${String(millis).padStart(3, '0')}] `;
}

/** Build one two-segment line: dim timestamp, styled body. */
function buildLine(stamp: string, body: string, style: TerminalStyle, width: number): TerminalLine {
  const budget = Math.max(0, width - stamp.length);
  const text = body.length > budget ? body.slice(0, budget).trimEnd() : body;
  return {
    segments: [
      { text: stamp, style: 'dim' },
      { text, style },
    ],
  };
}

/** Fixed one-of-each event family; the log rotates through them in order. */
type Emit = () => string;

/** Mutable counters shared by the event generators (reset per program instance). */
interface LogState {
  paints: number;
  frames: number;
  drawCalls: number;
  bufferChars: number;
  scrollTop: number;
  stores: readonly string[];
}

/** One body per event kind, each well under the ~41-cell body budget. */
function makeEmitters(random: () => number, state: LogState): readonly Emit[] {
  return [
    (): string => {
      state.paints += 1;
      state.frames += between(random, 1, 3);
      const texture = choose(random, ['1280x960', '1600x900', '1024x768']);
      return `paint  frame ${state.frames}  texture ${texture}  ok`;
    },
    (): string => {
      state.drawCalls += between(random, 1, 4);
      const millis = (0.12 + random() * 0.9).toFixed(2);
      return `render  draw call ${state.drawCalls}  gl ${millis}ms`;
    },
    (): string => {
      // A real prompt buffer fills and drains; clamp it so the column stays tidy.
      state.bufferChars = Math.min(99, Math.max(0, state.bufferChars + between(random, -3, 4)));
      const key = choose(random, ['h', 'j', 'k', 'l', 'a', '/', '1', 'q']);
      return `input  key '${key}'  buffer ${state.bufferChars} chars`;
    },
    (): string => {
      const store = choose(random, state.stores);
      const records = between(random, 0, 12);
      return `storage ${store}  ${records} records  ok`;
    },
    (): string => {
      const state_ = choose(random, ['cursor blink toggled', 'prompt idle 0 keys', 'frame budget 16ms']);
      return `idle  ${state_}`;
    },
    (): string => {
      state.scrollTop = Math.max(0, state.scrollTop + between(random, -40, 80));
      return `scroll  delta ${between(random, 0, 240)}px  top ${state.scrollTop}`;
    },
    (): string => {
      const width = choose(random, [1600, 1280, 1024]);
      const height = choose(random, [900, 720, 768]);
      return `resize  ${width}x${height}  glass 52x26`;
    },
    (): string => {
      const x = between(random, 0, 1600);
      const y = between(random, 0, 900);
      return `pointer  move ${x},${y}  over glass`;
    },
  ];
}

/** Create one live-log program instance. */
export function createLogProgram(): InteractiveProgram {
  const random = createRandom(0x5eed1);
  const state: LogState = {
    paints: 0,
    frames: 96,
    drawCalls: 1,
    bufferChars: 12,
    scrollTop: 480,
    stores: ['login-events', 'crt-cache', 'prefs', 'history'],
  };
  const emitters = makeEmitters(random, state);

  let screen: ProgramScreen | null = null;
  let width = MAX_LINE_WIDTH;
  let elapsedMs = 0;
  let sinceLastMs = 0;
  let nextIntervalMs = between(random, MIN_INTERVAL_MS, MAX_INTERVAL_MS);
  let emitted = 0;

  const append = (line: TerminalLine): void => {
    screen?.appendLine(line);
  };

  /** Emit exactly one line, rotating through the event families. */
  const emitOne = (): void => {
    const emitter = emitters[emitted % emitters.length] ?? emitters[0];
    const body = emitter ? emitter() : 'idle';
    // Every ninth line is a "notable" event and gets the bright phosphor.
    const style: TerminalStyle = emitted > 0 && emitted % 9 === 0 ? 'bright' : 'normal';
    append(buildLine(stampOf(elapsedMs), body, style, width));
    emitted += 1;
  };

  return {
    name: 'log',
    help: 'Live browser activity log. Ctrl+C to stop.',

    start(target: ProgramScreen): void {
      screen = target;
      const columns = target.columns;
      width = Number.isFinite(columns) && columns > 0 ? Math.min(MAX_LINE_WIDTH, Math.floor(columns)) : MAX_LINE_WIDTH;
      // Header first, then the stream begins on the next due tick.
      append({
        segments: [{ text: HEADER_TEXT, style: 'bright' }],
      });
    },

    tick(deltaMs: number): boolean {
      if (!screen) return false;
      const delta = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0;
      elapsedMs += delta;
      sinceLastMs += delta;

      // At most one line per tick: the host cadence is 20 fps, far faster than
      // the 180-400 ms emission interval, so this never throttles real output.
      if (sinceLastMs >= nextIntervalMs) {
        emitOne();
        sinceLastMs = 0;
        nextIntervalMs = between(random, MIN_INTERVAL_MS, MAX_INTERVAL_MS);
      }
      return false;
    },

    onKey(key: ProgramKey): boolean {
      // The runner enforces Ctrl+C generically; handling it here keeps the
      // program correct when it is driven directly (tests, other hosts).
      return key.ctrl && key.char === 'c';
    },

    stop(): void {
      // Nothing to release: the host owns the only timer.
      screen = null;
    },
  };
}
