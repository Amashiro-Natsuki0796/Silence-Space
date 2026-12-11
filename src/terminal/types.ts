/**
 * Terminal data contracts.
 *
 * These types are the single source of truth for the data layer (login events),
 * the shell/logic layer (emulator + parser) and the rendering layer (canvas CRT
 * screen). Keeping them free of DOM/Three.js dependencies lets the data source be
 * swapped (localStorage -> API) without touching the renderer.
 */

import type { InteractiveProgram } from './programs/InteractiveProgram.ts';

/** Visual treatment of a run of terminal characters. */
export type TerminalStyle = 'normal' | 'bright' | 'dim' | 'error' | 'prompt';

/** A contiguous run of characters sharing one style. */
export interface TerminalSegment {
  text: string;
  style?: TerminalStyle;
}

/**
 * One *physical* terminal row. A logical line that is longer than the screen
 * width is split into several TerminalLines by the emulator so that nothing can
 * ever be drawn outside the CRT screen rectangle.
 */
export interface TerminalLine {
  segments: TerminalSegment[];
}

/** Cursor position expressed in absolute line index + character index in that line. */
export interface TerminalCursor {
  lineIndex: number;
  charIndex: number;
}

/** Immutable view of what the renderer has to draw. */
export interface TerminalSnapshot {
  /** Every line currently retained by the emulator (the renderer shows the tail). */
  lines: TerminalLine[];
  /** Cursor location, or null while output is being printed. */
  cursor: TerminalCursor | null;
  /** True while a print job is being revealed character by character. */
  busy: boolean;
}

/** Options for revealing lines progressively. */
export interface PrintOptions {
  /** Characters per second for the typewriter effect. */
  cps?: number;
  /** Milliseconds to wait before the first character is revealed. */
  initialDelayMs?: number;
  /** Milliseconds to wait between two physical rows. */
  lineDelayMs?: number;
  /** Invoked once the whole batch is visible. */
  onDone?: () => void;
}

/** Emulator configuration. */
export interface TerminalEmulatorOptions {
  /** Screen width in character cells (used for hard wrapping). */
  columns: number;
  /** Prompt string, e.g. "Github@VT220:~$". */
  prompt: string;
  /** Called whenever the snapshot changes (renderer subscribes here). */
  onChange?: () => void;
  /** Injected clock so the emulator stays testable and deterministic. */
  now?: () => number;
}

/** A parsed command ready for execution, or a failure description. */
export type ParsedCommand =
  | { kind: 'ok'; name: string; args: string[] }
  | { kind: 'empty' }
  | { kind: 'unknown'; name: string };

/** Result of executing a command. */
export interface CommandResult {
  /** Lines to print (already wrapped by the emulator). */
  lines: TerminalLine[];
  /** Clear the terminal before printing. */
  clear?: boolean;
  /**
   * When set, the shell hands the glass to this interactive program instead of
   * returning to the prompt (`log`, `top`, `snake`).
   */
  program?: () => InteractiveProgram;
  /**
   * When set, the shell performs a power action after printing `lines`
   * (`poweroff`, `reboot`).
   */
  power?: { action: 'poweroff' | 'reboot' };
}
