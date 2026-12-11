/**
 * `top` — a live system monitor, drawn in place.
 *
 * Simulates the classic `top` readout of the fake VT220 Linux box: a clock /
 * load-average header, task, CPU, memory and swap summaries, and a process table
 * whose numbers drift between frames so the screen looks alive.
 *
 * It redraws rather than appends: every tick calls `setFrame(rows)` with EXACTLY
 * `screen.rows` rows, padded or truncated, so the glass never jumps. There are
 * no timers and no DOM access here — the host drives `tick(deltaMs)`, and the
 * clock is injected through `now`, which keeps the program deterministic and
 * unit-testable. Values come from a sine of the frame counter, so no
 * Math.random is needed and nothing can become NaN.
 */

import type { TerminalLine, TerminalStyle } from '../types.ts';
import type { InteractiveProgram, ProgramKey, ProgramScreen } from './InteractiveProgram.ts';

/** The VT220 glass this screen is designed for. */
const DESIGN_COLUMNS = 52;
const DESIGN_ROWS = 26;

/** Footer hint shown dim at the bottom of the glass. */
const FOOTER_TEXT = 'q quit';

/** One simulated process; the drifting fields derive from the frame counter. */
interface ProcessSpec {
  readonly pid: number;
  readonly user: string;
  readonly command: string;
  /** Base CPU percentage around which the drifting value oscillates. */
  readonly baseCpu: number;
  /** Base memory percentage. */
  readonly baseMem: number;
  /** Phase offset so no two rows move in lockstep. */
  readonly phase: number;
}

const PROCESSES: readonly ProcessSpec[] = [
  { pid: 1, user: 'root', command: 'systemd', baseCpu: 0.3, baseMem: 0.2, phase: 0.0 },
  { pid: 2, user: 'root', command: 'kthreadd', baseCpu: 0.1, baseMem: 0.0, phase: 0.7 },
  { pid: 42, user: 'A', command: 'bash', baseCpu: 0.7, baseMem: 0.3, phase: 1.4 },
  { pid: 108, user: 'A', command: 'node', baseCpu: 4.2, baseMem: 2.1, phase: 2.1 },
  { pid: 141, user: 'A', command: 'vite', baseCpu: 2.6, baseMem: 1.4, phase: 2.8 },
  { pid: 205, user: 'A', command: 'chromium', baseCpu: 6.1, baseMem: 3.2, phase: 3.5 },
  { pid: 231, user: 'A', command: 'Xorg', baseCpu: 1.8, baseMem: 0.9, phase: 4.2 },
  { pid: 318, user: 'A', command: 'top', baseCpu: 0.9, baseMem: 0.4, phase: 4.9 },
];

export interface TopProgramOptions {
  /** Injected clock so the header time is testable. Defaults to the epoch. */
  now?: () => Date;
  /** Injected uptime so "up N min" can advance. Defaults to a fixed 0. */
  uptimeMs?: () => number;
}

/** Clamp a numeric field, falling back when it is not finite. */
function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/** `HH:mm:ss` from a Date. */
function clockOf(date: Date): string {
  const pad = (value: number): string => String(finiteOr(value, 0)).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** Whole minutes elapsed since boot, floored at zero. */
function upMinutes(uptimeMs: number): number {
  if (!Number.isFinite(uptimeMs) || uptimeMs <= 0) return 0;
  return Math.floor(uptimeMs / 60_000);
}

/** Truncate to `columns` cells so a frame row can never wrap. */
function fit(text: string, columns: number): string {
  if (columns <= 0) return '';
  return text.length > columns ? text.slice(0, columns) : text;
}

/** Build one styled line, truncated to the glass width. */
function row(text: string, style: TerminalStyle, columns: number): TerminalLine {
  return { segments: [{ text: fit(text, columns), style }] };
}

/** An intentionally empty row used to pad a short frame. */
function blank(columns: number): TerminalLine {
  return { segments: [{ text: ' '.repeat(Math.max(0, columns)) }] };
}

/**
 * Sine-based drift in [-1, 1], different for every process and frame.
 *
 * The frequencies are intentionally low: the host ticks at 20 fps, and a `top`
 * readout that changed every frame would strobe. At these rates a row takes
 * several seconds to complete a swing, which is the cadence of the real tool.
 */
function drift(phase: number, frame: number): number {
  return Math.sin(frame * 0.06 + phase) * 0.6 + Math.sin(frame * 0.023 + phase * 2) * 0.4;
}

/** Right-align a numeric text into a fixed column, clipping if it overflows. */
function cell(text: string, width: number): string {
  return text.length >= width ? text.slice(0, width) : text.padStart(width, ' ');
}

/** Create one `top` program instance. */
export function createTopProgram(options: TopProgramOptions = {}): InteractiveProgram {
  const now = options.now ?? ((): Date => new Date(0));
  const uptimeMs = options.uptimeMs ?? ((): number => 0);

  let screen: ProgramScreen | null = null;
  let columns = DESIGN_COLUMNS;
  let rows = DESIGN_ROWS;
  let frame = 0;
  let finished = false;

  /**
   * Header line, shortened progressively on a narrow glass.
   *
   * `top` classic order is time, uptime, users, load average; the load section
   * is the first thing to go, then the user count, so the row never wraps.
   */
  const headerRows = (): TerminalLine[] => {
    const time = clockOf(now());
    const up = upMinutes(uptimeMs());
    const variants = [
      `top - ${time} up ${up} min, 1 user, load 0.00 0.01 0.05`,
      `top - ${time} up ${up} min, 1 user, 0.00 0.01 0.05`,
      `top - ${time} up ${up} min, 1 user`,
      `top - ${time} up ${up} min`,
      `top - ${time}`,
    ];
    const chosen = variants.find((variant) => variant.length <= columns) ?? (variants[variants.length - 1] as string);
    return [row(chosen, 'bright', columns)];
  };

  /** Tasks / CPU / memory / swap summary block. */
  const summaryRows = (): TerminalLine[] => {
    const total = PROCESSES.length + 32;
    const sleeping = total - 1;
    // CPU split drifts gently around an idle machine; all three cells stay
    // two-digit-wide so the row cannot grow.
    const cpuUser = 0.6 + Math.abs(drift(0.4, frame)) * 1.4;
    const cpuSys = 0.2 + Math.abs(drift(1.9, frame)) * 0.6;
    const cpuIdle = Math.max(0, 100 - cpuUser - cpuSys);

    // Used + free does not add up to total: the remainder is page cache and
    // buffers, exactly as on a real box with a warm cache.
    const totalMem = 1536.0;
    const freeMem = 1024.3 + Math.abs(drift(2.7, frame)) * 18;
    const usedMem = 143.8 + Math.abs(drift(4.1, frame)) * 6;
    const swapTotal = 2048.0;
    const swapFree = 2048.0;

    return [
      row(`Tasks: ${String(total).padStart(3, ' ')} total,   1 running, ${String(sleeping).padStart(3, ' ')} sleeping`, 'normal', columns),
      row(`%Cpu(s): ${cell(cpuUser.toFixed(1), 4)} us, ${cell(cpuSys.toFixed(1), 4)} sy, ${cell(cpuIdle.toFixed(1), 4)} id`, 'normal', columns),
      row(`MiB Mem : ${cell(totalMem.toFixed(1), 7)} total, ${cell(freeMem.toFixed(1), 7)} free, ${cell(usedMem.toFixed(1), 7)} used`, 'normal', columns),
      row(`MiB Swap: ${cell(swapTotal.toFixed(1), 7)} total, ${cell(swapFree.toFixed(1), 7)} free`, 'normal', columns),
    ];
  };

  /** Process-table header plus one drifting row per simulated process. */
  const processRows = (): TerminalLine[] => {
    const out: TerminalLine[] = [row('  PID USER      %CPU  %MEM  COMMAND', 'bright', columns)];
    for (const process of PROCESSES) {
      const cpu = Math.max(0, process.baseCpu + drift(process.phase, frame) * 1.2);
      const mem = Math.max(0, process.baseMem + Math.abs(drift(process.phase + 1.7, frame)) * 0.4);
      const text =
        `  ${String(process.pid).padStart(3, ' ')} ` +
        `${process.user.padEnd(8, ' ')}  ` +
        `${cell(cpu.toFixed(1), 4)}  ${cell(mem.toFixed(1), 4)}  ${process.command}`;
      out.push(row(text, 'normal', columns));
    }
    return out;
  };

  /** Compose the whole frame, exactly `rows` rows tall. */
  const buildFrame = (): TerminalLine[] => {
    const content: TerminalLine[] = [
      ...headerRows(),
      row('', 'normal', columns),
      ...summaryRows(),
      row('', 'normal', columns),
      ...processRows(),
      row('', 'normal', columns),
      row(FOOTER_TEXT, 'dim', columns),
    ];

    const frameRows = content.slice(0, Math.max(0, rows));
    while (frameRows.length < rows) frameRows.push(blank(columns));
    return frameRows;
  };

  return {
    name: 'top',
    help: 'Live system monitor. q to quit, Ctrl+C to stop.',

    start(target: ProgramScreen): void {
      screen = target;
      columns = Number.isFinite(target.columns) && target.columns > 0 ? Math.floor(target.columns) : DESIGN_COLUMNS;
      rows = Number.isFinite(target.rows) && target.rows > 0 ? Math.floor(target.rows) : DESIGN_ROWS;
      frame = 0;
      finished = false;
      // Draw immediately so the glass is never blank until the first tick.
      target.setFrame(buildFrame());
    },

    tick(deltaMs: number): boolean {
      if (!screen) return false;
      // The host already clamps delta; accept it as pacing only. Every tick
      // replaces the frame so the readout stays live and the row count stable.
      if (Number.isFinite(deltaMs) && deltaMs > 0) frame += 1;
      screen.setFrame(buildFrame());
      return finished;
    },

    onKey(key: ProgramKey): boolean {
      const char = key.char ?? key.key;
      if (char === 'q' || char === 'Q') {
        finished = true;
        return true;
      }
      // The runner enforces Ctrl+C generically; supporting it here keeps the
      // program correct when driven directly.
      return key.ctrl && (key.char === 'c' || key.key === 'c');
    },

    stop(): void {
      screen = null;
    },

    get finished(): boolean {
      return finished;
    },
  };
}
