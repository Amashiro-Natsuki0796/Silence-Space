/**
 * `free` — display simulated memory usage in the style of `free -h`.
 *
 * The numbers are a fixed prop: the browser tab has no honest way to claim the
 * memory of a Linux box that does not exist, so the table is a plausible idle
 * system rather than a measurement. Every cell is right-aligned into a shared
 * column grid so the header and the rows line up exactly on the 72-cell glass.
 */

import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

/** Header cells; '' is the unlabelled row-label column. */
const HEADER: readonly string[] = ['', 'total', 'used', 'free', 'shared', 'buff/cache', 'available'];

interface FreeRow {
  readonly label: string;
  readonly cells: readonly string[];
}

const ROWS: readonly FreeRow[] = [
  { label: 'Mem:', cells: ['15Gi', '1.4Gi', '12Gi', '112Mi', '1.5Gi', '13Gi'] },
  { label: 'Swap:', cells: ['2.0Gi', '0B', '2.0Gi', '', '', ''] },
];

/** Column widths: label column from the row labels, the rest from header+rows. */
function columnWidths(): number[] {
  const widths = [Math.max(...ROWS.map((row) => row.label.length))];
  HEADER.forEach((header, index) => {
    if (index === 0) return;
    widths.push(Math.max(header.length, ...ROWS.map((row) => row.cells[index - 1]?.length ?? 0)));
  });
  return widths;
}

/**
 * Render one row right-aligned into the column grid.
 *
 * Column 0 (the Mem:/Swap: labels) is left-aligned like GNU free; everything
 * else is right-aligned so the digits form a clean edge. Rows are indented by
 * one space and trailing empty cells are dropped.
 */
function renderRow(label: string, cells: readonly string[], widths: readonly number[]): TerminalLine {
  const paddedLabel = label.padEnd(widths[0] ?? 0, ' ');
  const body = cells
    .map((cell, index) => cell.padStart(widths[index + 1] ?? 0, ' '))
    .join(' ')
    .trimEnd();
  return line(` ${`${paddedLabel} ${body}`.trimEnd()}`, label === '' ? 'dim' : 'normal');
}

export const freeCommand: Command = {
  name: 'free',
  description: 'Show memory usage',
  usage: 'free [-h]',
  execute(_context: CommandContext): CommandResult {
    const widths = columnWidths();
    const out: TerminalLine[] = [renderRow('', HEADER.slice(1), widths)];
    for (const row of ROWS) out.push(renderRow(row.label, row.cells, widths));
    return { lines: out };
  },
};
