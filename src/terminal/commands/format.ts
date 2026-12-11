/**
 * Tiny line-building helpers shared by every command module.
 *
 * Commands return `TerminalLine[]` rather than strings so that styling (dim
 * hints, error text) is preserved through the emulator's wrapping pipeline.
 */

import type { TerminalLine, TerminalSegment, TerminalStyle } from '../types.ts';

/** Build one styled line. */
export function line(text: string, style?: TerminalStyle): TerminalLine {
  const segment: TerminalSegment = style === undefined ? { text } : { text, style };
  return { segments: [segment] };
}

/** An empty line (one empty normal segment). */
export function blankLine(): TerminalLine {
  return { segments: [{ text: '' }] };
}

/**
 * Build a line from several styled segments, e.g.
 * `segments([{ text: ' 1  ', style: 'dim' }, { text: 'alice' }])`.
 */
export function segments(parts: readonly TerminalSegment[]): TerminalLine {
  return { segments: parts.length > 0 ? parts.map((part) => ({ ...part })) : [{ text: '' }] };
}

/** Flatten mixed string/line arguments into a line list. */
export function lines(...items: Array<string | TerminalLine | readonly TerminalLine[]>): TerminalLine[] {
  const out: TerminalLine[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      out.push(...item.split('\n').map((text) => line(text)));
    } else if (Array.isArray(item)) {
      out.push(...(item as readonly TerminalLine[]).map((entry) => ({ segments: entry.segments.map((s) => ({ ...s })) })));
    } else {
      const entry = item as TerminalLine;
      out.push({ segments: entry.segments.map((s) => ({ ...s })) });
    }
  }
  return out;
}

/** Pad a label to a fixed width for aligned two-column blocks. */
export function padLabel(label: string, width: number): string {
  return label.length >= width ? label : label + ' '.repeat(width - label.length);
}

/** Longest string length, used to align command listings. */
export function maxLabelWidth(labels: readonly string[]): number {
  return labels.reduce((max, label) => Math.max(max, label.length), 0);
}
