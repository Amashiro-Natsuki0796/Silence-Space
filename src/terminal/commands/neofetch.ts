/**
 * `neofetch` — a compact amber system summary beside a CRT ASCII block.
 *
 * All values are props describing the simulated VTLinux machine; the memory and
 * CPU figures are fixed labels, not measurements. The layout is hand-budgeted so
 * that every row fits the 72-column glass and the whole block stays under 14
 * rows, and it uses only bright/normal/dim styles to stay monochrome.
 */

import { VIRTUAL_MACHINE } from '../../data/virtualMachine.ts';
import type { Command, CommandContext } from './Command.ts';
import { line, segments } from './format.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

/** Small VT220-ish monitor silhouette, deliberately narrow. */
const ASCII_ART: readonly string[] = [
  '   .----------.',
  '  /  .------.  \\',
  ' |  | >_     | |',
  ' |  |        | |',
  '  \\  \'------\'  /',
  '   \'----------\'',
  '     |______|',
  '    /______\\',
];

/** Width reserved for the art column, including its trailing gutter. */
const ART_WIDTH = 18;

/** Shared label column width so every value starts at the same cell. */
const LABEL_WIDTH = 11;

/** Pad a label to the shared width, keeping the value column straight. */
function label(text: string): string {
  return text.padEnd(LABEL_WIDTH, ' ');
}

/** Whole minutes of uptime, floored at zero. */
function upMinutes(uptimeMs: number): number {
  if (!Number.isFinite(uptimeMs) || uptimeMs <= 0) return 0;
  return Math.floor(uptimeMs / 60_000);
}

export const neofetchCommand: Command = {
  name: 'neofetch',
  description: 'Show a compact system summary',
  usage: 'neofetch',
  execute(context: CommandContext): CommandResult {
    const entries: readonly { label: string; value: string }[] = [
      { label: 'OS', value: `${VIRTUAL_MACHINE.distro} ${VIRTUAL_MACHINE.distroVersion}` },
      { label: 'Host', value: 'Github' },
      { label: 'Kernel', value: VIRTUAL_MACHINE.kernel },
      { label: 'Uptime', value: `up ${upMinutes(context.session.uptimeMs())} min` },
      { label: 'Shell', value: 'bash 5.2.15' },
      { label: 'Resolution', value: '72x35' },
      { label: 'Terminal', value: 'VT220' },
      { label: 'CPU', value: 'Virtual VT220 @ 1.0GHz' },
      { label: 'Memory', value: '1438MiB / 15360MiB' },
    ];

    const out: TerminalLine[] = [line('─'.repeat(30), 'dim')];

    const rowCount = Math.max(ASCII_ART.length, entries.length);
    for (let index = 0; index < rowCount; index += 1) {
      const art = (ASCII_ART[index] ?? '').padEnd(ART_WIDTH, ' ');
      const entry = entries[index];

      if (!entry) {
        out.push(line(art.trimEnd(), 'bright'));
        continue;
      }

      out.push(
        segments([
          { text: art, style: 'bright' },
          { text: label(entry.label), style: 'bright' },
          { text: entry.value, style: 'normal' },
        ]),
      );
    }

    out.push(line('─'.repeat(30), 'dim'));
    return { lines: out };
  },
};
