/**
 * Interactive program model.
 *
 * A normal command prints lines and exits. Some programs instead *own* the glass
 * until they are told to stop: `log` streams live output, `top` redraws a
 * monitor, `snake` runs a game loop. They need three things a plain command has
 * no way to express:
 *
 *   1. a recurring tick (draw a frame / append a line),
 *   2. raw key input (arrow keys move the snake, not the cursor),
 *   3. a way to be interrupted (Ctrl+C) and to restore the terminal afterwards.
 *
 * This module defines that contract. `ProgramRunner` (a separate file) drives it,
 * so the programs themselves stay testable: they receive a frame counter and a
 * delta, never a timer of their own.
 */

import type { TerminalLine } from '../types.ts';

/** What a program may do to the glass. */
export interface ProgramScreen {
  /** Replace the entire visible screen with these rows (used by top/snake). */
  setFrame(rows: TerminalLine[]): void;
  /** Append one line to the scrollback (used by log). */
  appendLine(line: TerminalLine): void;
  /** Clear the glass. */
  clear(): void;
  /** Number of columns currently available. */
  readonly columns: number;
  /** Number of rows currently available. */
  readonly rows: number;
}

/** A key delivered to a running program, already normalised. */
export interface ProgramKey {
  /** `ArrowUp`, `Enter`, `q`, ... as reported by the browser. */
  readonly key: string;
  /** The printable character, or null for control keys. */
  readonly char: string | null;
  readonly ctrl: boolean;
}

/**
 * A running program.
 *
 * Lifecycle: `start()` once, then `tick()` and/or `onKey()` until the program
 * asks to exit (by setting `finished`) or the user presses Ctrl+C, at which point
 * `stop()` is called exactly once.
 */
export interface InteractiveProgram {
  /** Short name shown in the hint line and used by `ps`. */
  readonly name: string;
  /** One-line usage/help shown at the top of interactive screens. */
  readonly help: string;

  /** Begin. Called once, before the first tick. */
  start(screen: ProgramScreen): void;

  /**
   * Advance one frame.
   *
   * @param deltaMs milliseconds since the previous tick (clamped by the host)
   * @returns true when the program wants to exit
   */
  tick?(deltaMs: number): boolean;

  /** Handle a key. Return true when the program wants to exit. */
  onKey?(key: ProgramKey): boolean;

  /** Release resources. Called once, after exit or Ctrl+C. */
  stop?(): void;

  /** True once the program has finished and the runner should unwind. */
  readonly finished?: boolean;
}

/**
 * How often the runner ticks a program.
 *
 * 20 fps is enough for a `top`-style readout and a playable snake, while keeping
 * an otherwise idle terminal cheap: each tick only repaints when it must.
 */
export const PROGRAM_TICK_MS = 50;

/** Longest tick the runner will report, so a stalled tab cannot teleport a game. */
export const PROGRAM_MAX_DELTA_MS = 250;
