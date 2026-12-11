/**
 * `df` — report simulated disk usage in `df -h` style.
 *
 * The rows are fixed props for a single small virtual disk; the demo has no
 * real filesystem to measure. The root filesystem is mounted on `/` and matches
 * the boot cmdline's `/dev/vda1`.
 */

import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult } from '../types.ts';

interface DiskRow {
  readonly filesystem: string;
  readonly size: string;
  readonly used: string;
  readonly avail: string;
  readonly usePercent: string;
  readonly mountedOn: string;
}

const DISKS: readonly DiskRow[] = [
  { filesystem: '/dev/vda1', size: '8.0G', used: '2.1G', avail: '5.5G', usePercent: '28%', mountedOn: '/' },
  { filesystem: 'tmpfs', size: '1.9G', used: '0', avail: '1.9G', usePercent: '0%', mountedOn: '/dev/shm' },
  { filesystem: 'tmpfs', size: '380M', used: '1.1M', avail: '379M', usePercent: '1%', mountedOn: '/run' },
];

/** Pad each cell except the last one, which stays ragged. */
function formatRow(cells: readonly string[], widths: readonly number[]): string {
  return cells
    .map((cell, index) => (index === cells.length - 1 ? cell : cell.padEnd(widths[index] ?? 0)))
    .join(' ')
    .trimEnd();
}

export const dfCommand: Command = {
  name: 'df',
  description: 'Show disk space usage',
  usage: 'df [-h]',
  execute(_context: CommandContext): CommandResult {
    const header = ['Filesystem', 'Size', 'Used', 'Avail', 'Use%', 'Mounted on'];
    const rows = DISKS.map((disk) => [
      disk.filesystem,
      disk.size,
      disk.used,
      disk.avail,
      disk.usePercent,
      disk.mountedOn,
    ]);
    const widths = header.map((cell, index) =>
      Math.max(cell.length, ...rows.map((row) => row[index]?.length ?? 0)),
    );

    const out = [line(formatRow(header, widths), 'dim')];
    for (const row of rows) out.push(line(formatRow(row, widths), 'normal'));
    return { lines: out };
  },
};
