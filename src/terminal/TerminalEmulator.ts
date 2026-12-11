/**
 * TerminalEmulator — the single output pipeline of the simulated VT220 shell.
 *
 * Responsibilities
 *  • owns the scrollback buffer and the current input line,
 *  • hard-wraps every logical line to the screen's column count so that NOTHING
 *    can ever be drawn outside the CRT glass,
 *  • reveals output with a typewriter / line-by-line effect,
 *  • exposes an immutable snapshot for the renderer,
 *  • keeps the current command (up/down) history.
 *
 * It knows nothing about Three.js, canvas, or localStorage. Time comes from an
 * injected clock, which keeps it deterministic and unit-testable.
 *
 * Invariants
 * ──────────
 *  • `lines` never contains a row longer than `columns`.
 *  • every queued row has its *own* target TerminalLine object, so concurrent
 *    insertions cannot make the typewriter write into the wrong row.
 *  • the snapshot's last row is the prompt + input, also wrapped.
 */

import { TERMINAL_CONFIG } from '../config/terminal.config.ts';
import type {
  PrintOptions,
  TerminalCursor,
  TerminalEmulatorOptions,
  TerminalLine,
  TerminalSegment,
  TerminalSnapshot,
  TerminalStyle,
} from './types.ts';

interface PendingRow {
  /** The row object inside `lines` that this job fills in. */
  target: TerminalLine;
  /** Fully built segments for the row. */
  segments: TerminalSegment[];
  /** Number of characters revealed so far. */
  revealed: number;
  /** Total character count. */
  length: number;
}

const DEFAULT_STYLE: TerminalStyle = 'normal';

/** Strip control characters that must never reach the glass. */
function sanitize(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '    ')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}

/** Total visible characters of a line. */
function lineLength(line: TerminalLine): number {
  return line.segments.reduce((sum, segment) => sum + segment.text.length, 0);
}

export class TerminalEmulator {
  private lines: TerminalLine[] = [];

  private input = '';

  private prompt: string;

  /**
   * Whether the prompt + input row is part of the snapshot.
   *
   * FALSE while the machine is booting. `getSnapshot()` appends the prompt
   * unconditionally otherwise, which made `A@Github:~$` appear at the bottom of
   * the glass from the very first frame — before the system had finished
   * loading, and before the visitor had even powered the machine on.
   */
  private promptVisible = true;

  /**
   * When an interactive program owns the glass, it replaces the visible screen
   * wholesale (`top`, `snake`). The scrollback below is untouched.
   */
  private screenFrame: TerminalLine[] | null = null;

  private columns: number;

  private readonly scrollback: number;

  private queue: PendingRow[] = [];

  /** Milliseconds of reveal time accumulated for the head of the queue. */
  private revealCarry = 0;

  private cps: number;

  private lineDelayMs: number;

  private readonly onChange: () => void;

  private readonly now: () => number;

  private busy = false;

  private idleCallback: (() => void) | null = null;

  private revision = 0;

  private readonly commandHistory: string[] = [];

  constructor(options: TerminalEmulatorOptions) {
    this.prompt = options.prompt;
    this.columns = Math.max(8, Math.floor(options.columns));
    this.scrollback = TERMINAL_CONFIG.scrollbackRows;
    this.onChange = options.onChange ?? ((): void => undefined);
    this.now = options.now ?? ((): number => Date.now());
    this.cps = TERMINAL_CONFIG.print.cps;
    this.lineDelayMs = TERMINAL_CONFIG.print.lineDelayMs;
  }

  // ─────────────────────────────────────────────────────────────── public api

  get columnCount(): number {
    return this.columns;
  }

  get isBusy(): boolean {
    return this.busy;
  }

  get revisionCount(): number {
    return this.revision;
  }

  get promptText(): string {
    return this.prompt;
  }

  /**
   * Show or hide the prompt/input row.
   *
   * Used by the boot state machine: the shell prompt only exists once the login
   * has completed, exactly like a real console where the getty prints it.
   */
  setPromptVisible(visible: boolean): void {
    if (this.promptVisible === visible) return;
    this.promptVisible = visible;
    this.touch();
  }

  /** True when the prompt row is currently part of the snapshot. */
  get isPromptVisible(): boolean {
    return this.promptVisible;
  }

  setPrompt(prompt: string): void {
    if (this.prompt === prompt) return;
    this.prompt = prompt;
    this.touch();
  }

  /**
   * Update the column count. Existing *static* content is re-wrapped so the
   * layout stays coherent when the CRT texture is resized; queued output is
   * dropped, because re-wrapping a half-printed job is not meaningful.
   */
  setColumns(columns: number): void {
    const next = Math.max(8, Math.floor(columns));
    if (next === this.columns) return;
    this.columns = next;
    this.queue = [];
    this.busy = false;
    this.rewrapAll();
    this.touch();
  }

  getInput(): string {
    return this.input;
  }

  setInput(text: string): void {
    const clean = sanitize(text).replace(/\n/g, '');
    if (clean === this.input) return;
    this.input = clean;
    this.touch();
  }

  insertInput(char: string): void {
    if (!char) return;
    this.setInput(this.input + char);
  }

  backspace(): void {
    if (!this.input) return;
    this.input = this.input.slice(0, -1);
    this.touch();
  }

  clearInput(): void {
    if (!this.input) return;
    this.input = '';
    this.touch();
  }

  pushCommandHistory(command: string): void {
    const trimmed = command.trim();
    if (!trimmed) return;
    if (this.commandHistory[this.commandHistory.length - 1] === trimmed) return;
    this.commandHistory.push(trimmed);
    if (this.commandHistory.length > 200) this.commandHistory.shift();
  }

  getCommandHistory(): readonly string[] {
    return this.commandHistory;
  }

  /** Clear the glass (and any pending output) but keep command history. */
  clear(): void {
    this.queue = [];
    this.busy = false;
    this.idleCallback = null;
    this.lines = [];
    this.touch();
  }

  /**
   * Replace the VISIBLE screen with `rows` (used by full-screen programs).
   *
   * Unlike `clear()` this keeps the scrollback intact, so scrolling up after
   * quitting `top` still shows the history that preceded it.
   */
  setScreenFrame(rows: TerminalLine[]): void {
    this.screenFrame = rows.map((row) => ({
      segments: row.segments.map((segment) => ({ ...segment })),
    }));
    this.touch();
  }

  /** Drop the full-screen frame, restoring normal scrolling output. */
  clearScreenFrame(): void {
    if (!this.screenFrame) return;
    this.screenFrame = null;
    this.touch();
  }

  /** Append pre-wrapped-or-not lines immediately, with no animation. */
  printStatic(payload: string | TerminalLine | TerminalLine[]): void {
    for (const raw of this.normalisePayload(payload)) {
      for (const row of this.wrapLine(raw)) this.lines.push(row);
    }
    this.trimScrollback();
    this.touch();
  }

  /**
   * Queue output for the typewriter effect. Strings may contain '\n'.
   * Every row is wrapped to the column count before being queued.
   */
  print(payload: string | TerminalLine | TerminalLine[], options: PrintOptions = {}): void {
    const raws = this.normalisePayload(payload);
    const rows = raws.flatMap((line) => this.wrapLine(line));

    if (options.cps !== undefined) this.cps = Math.max(150, options.cps);
    if (options.lineDelayMs !== undefined) this.lineDelayMs = Math.max(0, options.lineDelayMs);

    const initialDelay = Math.max(0, options.initialDelayMs ?? TERMINAL_CONFIG.print.initialDelayMs);

    if (rows.length === 0) {
      options.onDone?.();
      return;
    }

    // Chain the existing idle callback behind the new job.
    const previousIdle = this.idleCallback;
    this.idleCallback = options.onDone ?? previousIdle;

    for (const row of rows) {
      const target: TerminalLine = { segments: [{ text: '', style: DEFAULT_STYLE }] };
      this.lines.push(target);
      this.queue.push({
        target,
        segments: row.segments,
        revealed: 0,
        length: lineLength(row),
      });
    }

    this.busy = true;
    this.revealCarry = -initialDelay;
    this.trimScrollback();
    this.touch();
  }

  get hasPendingOutput(): boolean {
    return this.queue.length > 0;
  }

  /**
   * Advance the typewriter. Returns true when the snapshot changed.
   * Called once per animation frame by the host.
   */
  update(deltaMs: number): boolean {
    if (this.queue.length === 0) {
      if (this.busy) {
        this.busy = false;
        this.touch();
        this.flushIdleCallback();
        return true;
      }
      return false;
    }

    const head = this.queue[0];
    if (!head) return false;

    // Leading pause (initial delay or the inter-line delay) before reveal starts.
    if (head.revealed === 0 && this.revealCarry < 0) {
      this.revealCarry += Math.max(0, deltaMs);
      return false;
    }

    const charsPerMs = this.cps / 1000;
    this.revealCarry += Math.max(0, deltaMs);

    const budget = Math.floor(this.revealCarry * charsPerMs);
    if (budget <= 0) return false;

    const step = Math.min(budget, head.length - head.revealed);
    if (step > 0) {
      head.revealed += step;
      head.target.segments = this.sliceSegments(head.segments, head.revealed);
      this.revealCarry -= step / charsPerMs;
      this.touch();
    }

    if (head.revealed >= head.length) {
      this.queue.shift();
      // Inter-line pause applies before the *next* row begins.
      this.revealCarry = -this.lineDelayMs;
      if (this.queue.length === 0) {
        this.busy = false;
        this.touch();
        this.flushIdleCallback();
      }
      return true;
    }

    return true;
  }

  /** Immutable snapshot for the renderer. */
  getSnapshot(): TerminalSnapshot {
    // A full-screen program owns the whole glass: no scrollback, no prompt.
    if (this.screenFrame) {
      return { lines: this.screenFrame.map((row) => ({ segments: row.segments })), cursor: null, busy: false };
    }

    // While booting there is no shell yet, so there is no prompt row and no
    // cursor: the glass shows only what the firmware/kernel printed.
    if (!this.promptVisible) {
      return { lines: [...this.lines], cursor: null, busy: this.busy };
    }

    const inputRows = this.buildInputRows();
    const all: TerminalLine[] = [...this.lines, ...inputRows];

    const lastRowIndex = all.length - 1;
    const lastRow = inputRows[inputRows.length - 1];
    const cursor: TerminalCursor | null = this.busy
      ? null
      : { lineIndex: lastRowIndex, charIndex: lastRow ? lineLength(lastRow) : 0 };

    return { lines: all, cursor, busy: this.busy };
  }

  get rowCount(): number {
    return this.lines.length + this.buildInputRows().length;
  }

  /** Diagnostics: number of rows still waiting in the reveal queue. */
  get pendingRows(): number {
    return this.queue.length;
  }

  /** Diagnostics: reveal carry in ms (negative = waiting on a delay). */
  get revealCarryMs(): number {
    return this.revealCarry;
  }

  /** Expose the injected clock (commands use their own context clock instead). */
  getNow(): number {
    return this.now();
  }

  // ────────────────────────────────────────────────────────────── internals

  private flushIdleCallback(): void {
    const callback = this.idleCallback;
    this.idleCallback = null;
    if (callback) callback();
  }

  private normalisePayload(payload: string | TerminalLine | TerminalLine[]): TerminalLine[] {
    if (typeof payload === 'string') {
      return sanitize(payload)
        .split('\n')
        .map((text) => ({ segments: [{ text, style: DEFAULT_STYLE }] }));
    }
    if (Array.isArray(payload)) return payload;
    return [payload];
  }

  /** Hard-wrap one logical line into physical rows of at most `columns` chars. */
  private wrapLine(line: TerminalLine): TerminalLine[] {
    const rows: TerminalLine[] = [];
    let current: TerminalSegment[] = [];
    let used = 0;

    const flushRow = (): void => {
      rows.push({ segments: current.length > 0 ? current : [{ text: '', style: DEFAULT_STYLE }] });
      current = [];
      used = 0;
    };

    for (const segment of line.segments) {
      const style = segment.style ?? DEFAULT_STYLE;
      let remaining = segment.text;

      while (remaining.length > 0) {
        if (used >= this.columns) flushRow();
        const space = this.columns - used;
        const take = remaining.slice(0, space);
        current.push({ text: take, style });
        used += take.length;
        remaining = remaining.slice(take.length);
        if (used >= this.columns) flushRow();
      }
    }

    if (current.length > 0 || rows.length === 0) flushRow();
    return rows;
  }

  /** Take the first `count` visible characters, preserving styling. */
  private sliceSegments(segments: readonly TerminalSegment[], count: number): TerminalSegment[] {
    const out: TerminalSegment[] = [];
    let left = count;

    for (const segment of segments) {
      if (left <= 0) break;
      const text = segment.text.slice(0, left);
      if (text.length > 0) {
        out.push({ text, style: segment.style });
        left -= text.length;
      }
    }

    if (out.length === 0) out.push({ text: '', style: DEFAULT_STYLE });
    return out;
  }

  /** Prompt + input, wrapped into one or more physical rows. */
  private buildInputRows(): TerminalLine[] {
    const merged: TerminalLine = {
      segments: [
        { text: `${this.prompt} `, style: 'prompt' },
        { text: this.input, style: 'normal' },
      ],
    };
    return this.wrapLine(merged);
  }

  private rewrapAll(): void {
    const wrapped = this.lines.flatMap((line) => this.wrapLine(line));
    this.lines = wrapped;
    this.trimScrollback();
  }

  /**
   * Trim the buffer only when an explicit cap is configured.
   *
   * History is now unbounded by default: the machine's whole boot log, every
   * command and every program's output stay scrollable. `scrollbackRows: 0`
   * (or a negative value) means "keep everything".
   */
  private trimScrollback(): void {
    if (this.scrollback <= 0) return;
    const overflow = this.lines.length - this.scrollback;
    if (overflow > 0) this.lines.splice(0, overflow);
  }

  private touch(): void {
    this.revision += 1;
    this.onChange();
  }
}
