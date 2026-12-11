/**
 * ProgramRunner — hosts an interactive program on the glass.
 *
 * The shell normally owns the terminal: a command prints, then the prompt returns.
 * An interactive program (`log`, `top`, `snake`) is different — it owns the glass
 * until it exits, and it may draw frames, consume raw keys, or stream lines.
 *
 * This runner is the glue:
 *
 *   shell command returns { program }  ──▶  runner.start(program)
 *         runner ticks every 50 ms      ──▶  program.tick(delta)
 *         user presses a key            ──▶  program.onKey(key)
 *         Ctrl+C / program finished     ──▶  runner.stop() ──▶ program.stop()
 *         after stop                    ──▶  onExit() restores the shell prompt
 *
 * Design notes
 * ────────────
 *  • Ticking reuses the app's existing `AnimationLoop` tick, so there is exactly
 *    one timer in the whole application, not one per program.
 *  • A stopped program must leave the glass in a sane state: the runner offers a
 *    `onExit` callback where the shell redraws its prompt.
 *  • The runner enforces the Ctrl+C contract itself, so every program is
 *    interruptible even if it forgets to handle the key.
 */

import {
  PROGRAM_MAX_DELTA_MS,
  PROGRAM_TICK_MS,
  type InteractiveProgram,
  type ProgramKey,
  type ProgramScreen,
} from '../terminal/programs/InteractiveProgram.ts';
import type { TerminalLine } from '../terminal/types.ts';

export interface ProgramRunnerOptions {
  /** The glass, as seen by the program. */
  screen: ProgramScreen;
  /** Called once the program has fully stopped, to restore the prompt. */
  onExit(programName: string): void;
  /** Called when the running state changes (used to gate shell input). */
  onRunningChange?(running: boolean): void;
}

export class ProgramRunner {
  private program: InteractiveProgram | null = null;

  private accumulator = 0;

  private readonly options: ProgramRunnerOptions;

  constructor(options: ProgramRunnerOptions) {
    this.options = options;
  }

  /** True while a program owns the glass. */
  get isRunning(): boolean {
    return this.program !== null;
  }

  /** Name of the running program, or null. */
  get runningName(): string | null {
    return this.program?.name ?? null;
  }

  /**
   * Start a program. Any previously running program is stopped first, so a
   * mis-sequenced call can never leave two programs fighting over the screen.
   */
  start(program: InteractiveProgram): void {
    if (this.program) this.stop();
    this.program = program;
    this.accumulator = 0;
    this.options.onRunningChange?.(true);
    program.start(this.options.screen);
  }

  /**
   * Host tick. Returns true when the scene needs a repaint.
   *
   * Called from the app's single animation tick; keeps its own accumulator so
   * program cadence is independent of the host frame rate.
   */
  update(deltaMs: number): boolean {
    const program = this.program;
    if (!program) return false;

    // Defensive clamp: a stalled tab must not teleport a game forward.
    const delta = Math.min(Math.max(0, deltaMs), PROGRAM_MAX_DELTA_MS);
    this.accumulator += delta;

    let repainted = false;
    let guard = 0;
    while (this.accumulator >= PROGRAM_TICK_MS && guard < 8) {
      this.accumulator -= PROGRAM_TICK_MS;
      guard += 1;

      const wantsExit = program.tick?.(PROGRAM_TICK_MS) ?? false;
      repainted = true;

      if (wantsExit || program.finished) {
        this.stop();
        return true;
      }
      // The program may have stopped itself during tick (e.g. quit command).
      if (!this.program) return true;
    }
    return repainted;
  }

  /**
   * Route a key to the running program.
   *
   * Ctrl+C is handled here rather than in each program: it is the universal
   * "stop this" gesture and must work even if a program ignores input.
   */
  handleKey(key: ProgramKey): void {
    const program = this.program;
    if (!program) return;

    if (key.ctrl && (key.char === 'c' || key.key === 'c' || key.key === 'C')) {
      this.stop();
      return;
    }

    const wantsExit = program.onKey?.(key) ?? false;
    if (wantsExit || program.finished) this.stop();
  }

  /** Stop the program (idempotent) and hand control back to the shell. */
  stop(): void {
    const program = this.program;
    if (!program) return;
    this.program = null;
    this.accumulator = 0;
    try {
      program.stop?.();
    } finally {
      this.options.onRunningChange?.(false);
      this.options.onExit(program.name);
    }
  }

  /** Convenience for the app: append a line to the glass. */
  append(line: TerminalLine): void {
    this.options.screen.appendLine(line);
  }
}
