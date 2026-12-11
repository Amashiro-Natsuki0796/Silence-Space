/**
 * BootController — the machine's power state machine.
 *
 * The CRT starts DARK. Clicking the glass powers it on, then the sequence runs
 * by itself:
 *
 *   off ──click──▶ warming ──▶ post ──▶ kernel ──▶ login ──▶ ready
 *
 * Each stage prints its own lines through the emulator and waits for the
 * printing to finish before advancing. Input is refused until `ready`, so the
 * visitor cannot type into a booting machine.
 *
 * Why a separate object
 * ─────────────────────
 * The boot is a long, cancellable, asynchronous process. Keeping it out of
 * CRTApp means the app can stay focused on rendering and command dispatch, and
 * the sequence can be unit-tested with a fake printer.
 */

import {
  KERNEL_LINE_DELAY_MS,
  KERNEL_LINES,
  LOGIN_LINES,
  LOGIN_MOTD,
  POST_LINES,
  formatKernelStamp,
  type BootLine,
} from './bootSequence.ts';
import type { TerminalLine, TerminalStyle } from './types.ts';

/** Power states of the simulated machine. */
export type PowerState = 'off' | 'warming' | 'post' | 'kernel' | 'login' | 'ready';

export interface BootPrinter {
  /** Print lines with the typewriter effect; `onDone` fires when revealed. */
  print(payload: TerminalLine[], options: {
    cps?: number;
    lineDelayMs?: number;
    initialDelayMs?: number;
    onDone?: () => void;
  }): void;
  /** Print immediately, no animation. */
  printStatic(payload: TerminalLine[]): void;
  /** Clear the glass. */
  clear(): void;
}

export interface BootControllerOptions {
  printer: BootPrinter;
  /** Called whenever the power state changes (drives visibility, input gating). */
  onStateChange(state: PowerState): void;
  /** Called after the login succeeded, to start the shell session. */
  onLoginComplete(): void;
  /** Timer factory, injectable for tests. */
  setTimeout?: (handler: () => void, ms: number) => number;
  clearTimeout?: (handle: number) => void;
}

/** Convert a plain boot line into a terminal line. */
function toTerminalLine(line: BootLine | { text: string; style?: TerminalStyle }): TerminalLine {
  return { segments: [{ text: line.text, style: line.style ?? 'normal' }] };
}

export class BootController {
  private state: PowerState = 'off';

  private readonly options: BootControllerOptions;

  private readonly timers = new Set<number>();

  private readonly schedule: (handler: () => void, ms: number) => number;

  private readonly cancel: (handle: number) => void;

  private disposed = false;

  constructor(options: BootControllerOptions) {
    this.options = options;
    this.schedule = options.setTimeout ?? ((handler, ms) => window.setTimeout(handler, ms));
    this.cancel = options.clearTimeout ?? ((handle) => window.clearTimeout(handle));
  }

  get powerState(): PowerState {
    return this.state;
  }

  /** True once the shell prompt is live and input should be accepted. */
  get isReady(): boolean {
    return this.state === 'ready';
  }

  /** True when the machine is dark (nothing but the painted glass). */
  get isOff(): boolean {
    return this.state === 'off';
  }

  /**
   * Press the power button.
   *
   * Idempotent: pressing again while booting is ignored, and pressing while
   * ready does nothing (this demo has no power-off).
   */
  powerOn(): boolean {
    if (this.state !== 'off' || this.disposed) return false;
    this.setState('warming');
    this.runSequence();
    return true;
  }

  /**
   * Shut the machine down (`poweroff`).
   *
   * Returns to `off`, which is the same state as a freshly loaded page: the glass
   * is dark, the prompt is gone and input is refused until `powerOn()` is called
   * again. Cancels any in-flight boot timers so a shutdown during boot is clean.
   */
  powerOff(): boolean {
    if (this.disposed || this.state === 'off') return false;
    for (const handle of this.timers) this.cancel(handle);
    this.timers.clear();
    this.setState('off');
    return true;
  }

  /**
   * Re-run the boot from scratch (`reboot`).
   *
   * Cancels any in-flight timers first so a reboot during boot cannot leave two
   * sequences racing, then starts a fresh power-on.
   */
  restart(): boolean {
    if (this.disposed) return false;
    for (const handle of this.timers) this.cancel(handle);
    this.timers.clear();
    this.state = 'off';
    this.options.onStateChange('off');
    return this.powerOn();
  }

  dispose(): void {
    this.disposed = true;
    for (const handle of this.timers) this.cancel(handle);
    this.timers.clear();
  }

  // ─────────────────────────────────────────────────────────────── internals

  private setState(next: PowerState): void {
    if (this.state === next) return;
    this.state = next;
    this.options.onStateChange(next);
  }

  private later(handler: () => void, ms: number): void {
    if (this.disposed) return;
    const handle = this.schedule(() => {
      this.timers.delete(handle);
      if (!this.disposed) handler();
    }, ms);
    this.timers.add(handle);
  }

  /**
   * Print a batch of boot lines and resolve once the typewriter has revealed
   * them all. `delayMs` on a line becomes `initialDelayMs` on the batch, which
   * is how the pauses between stages are produced.
   */
  private printBatch(lines: readonly BootLine[]): Promise<void> {
    return new Promise((resolve) => {
      if (lines.length === 0) {
        resolve();
        return;
      }

      // Split the batch at `instant` boundaries so dense hardware output appears
      // in bursts while spoken-style lines still get the typewriter treatment.
      const payload = lines.map(toTerminalLine);
      const firstDelay = lines.find((line) => (line.delayMs ?? 0) > 0)?.delayMs ?? 0;
      const cps = lines.reduce((max, line) => Math.max(max, line.cps ?? 0), 0);
      const instant = lines.every((line) => line.instant === true);

      if (instant) {
        this.options.printer.printStatic(payload);
        resolve();
        return;
      }

      this.options.printer.print(payload, {
        cps: cps > 0 ? cps : undefined,
        lineDelayMs: 24,
        initialDelayMs: firstDelay,
        onDone: resolve,
      });
    });
  }

  /** The full power-on sequence. */
  private async runSequence(): Promise<void> {
    // The tube warms up first; the POST text only appears once it is lit.
    await this.wait(260);
    if (this.disposed) return;

    // ── POST ────────────────────────────────────────────────────────────
    this.setState('post');
    this.options.printer.clear();
    await this.printBatch(POST_LINES);
    await this.wait(180);
    if (this.disposed) return;

    // ── Kernel / init ───────────────────────────────────────────────────
    this.setState('kernel');
    for (const line of KERNEL_LINES) {
      if (this.disposed) return;
      const stamped = `${formatKernelStamp(line.at)} ${line.text}`;
      // Kernel output streams; it is printed as static rows on a short cadence
      // so the whole boot stays snappy rather than typewriter-slow.
      this.options.printer.printStatic([{ segments: [{ text: stamped, style: line.style ?? 'normal' }] }]);
      await this.wait(KERNEL_LINE_DELAY_MS);
    }
    await this.wait(220);
    if (this.disposed) return;

    // ── Login ───────────────────────────────────────────────────────────
    this.setState('login');
    await this.printBatch(LOGIN_LINES);
    await this.printBatch(LOGIN_MOTD);
    await this.wait(180);
    if (this.disposed) return;

    // ── Ready ───────────────────────────────────────────────────────────
    this.setState('ready');
    this.options.onLoginComplete();
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => this.later(resolve, ms));
  }
}
