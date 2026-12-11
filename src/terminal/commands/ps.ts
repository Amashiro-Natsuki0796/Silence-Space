/**
 * `ps` — list the simulated process table.
 *
 * The processes are fixed props describing the fake machine (init, a shell on
 * the serial console, this very `ps`); nothing is read from the browser or the
 * real host. Columns are padded so PID/TTY/TIME/CMD line up on the 72-cell
 * glass.
 */

import { VIRTUAL_MACHINE } from '../../data/virtualMachine.ts';
import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult } from '../types.ts';

interface ProcessRow {
  readonly pid: string;
  readonly tty: string;
  readonly time: string;
  readonly command: string;
}

const PROCESSES: readonly ProcessRow[] = [
  { pid: '1', tty: VIRTUAL_MACHINE.console, time: '00:00:01', command: 'systemd' },
  { pid: '2', tty: VIRTUAL_MACHINE.console, time: '00:00:00', command: 'kthreadd' },
  { pid: '42', tty: VIRTUAL_MACHINE.console, time: '00:00:00', command: 'bash' },
  { pid: '57', tty: VIRTUAL_MACHINE.console, time: '00:00:00', command: 'ps' },
];

/** Pad every cell except the last, which is left ragged like real `ps`. */
function formatRow(cells: readonly string[], widths: readonly number[]): string {
  return cells
    .map((cell, index) => (index === cells.length - 1 ? cell : cell.padEnd(widths[index] ?? 0)))
    .join(' ')
    .trimEnd();
}

export const psCommand: Command = {
  name: 'ps',
  description: 'List running processes',
  usage: 'ps',
  execute(_context: CommandContext): CommandResult {
    const header = ['PID', 'TTY', 'TIME', 'CMD'];
    const rows = PROCESSES.map((process) => [process.pid, process.tty, process.time, process.command]);
    const widths = header.map((cell, index) =>
      Math.max(cell.length, ...rows.map((row) => row[index]?.length ?? 0)),
    );

    const out = [line(formatRow(header, widths), 'dim')];
    for (const row of rows) out.push(line(formatRow(row, widths), 'normal'));
    return { lines: out };
  },
};
