/**
 * `help` — list the available commands in one aligned block.
 *
 * The factory `createHelpCommand(getCommands)` is the primary entry point used
 * by the shell so the listing always reflects the live registry. A ready-made
 * `helpCommand` is exported for hosts that build the registry elsewhere; it
 * lists the standard command set by name/description only.
 */

import type { Command, CommandContext } from './Command.ts';
import { line, lines, maxLabelWidth, padLabel } from './format.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

/** Fallback descriptions used by the static `helpCommand`. */
const STATIC_HELP_ENTRIES = [
  { name: 'help', description: 'Show this list of commands' },
  { name: 'date', description: 'Show the current date' },
  { name: 'time', description: 'Show the current local time' },
  { name: 'clear', description: 'Clear the terminal screen' },
  { name: 'whoami', description: 'Show the current user' },
  { name: 'about', description: 'Show terminal and device information' },
  { name: 'history', description: 'Show recorded login events' },
] as const;

/** Greedy word-wrap to a hard column budget. */
function wrapText(text: string, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const rows: string[] = [];
  let current = '';
  for (const word of words) {
    if (current.length === 0) {
      current = word;
    } else if (current.length + 1 + word.length <= width) {
      current += ` ${word}`;
    } else {
      rows.push(current);
      current = word;
    }
  }
  if (current.length > 0) rows.push(current);
  return rows.length > 0 ? rows : [''];
}

/**
 * Render the command listing, adapting to the available column count.
 *
 * On a wide terminal the classic two-column layout is used. On the small glass
 * this project renders onto (28 columns), that would hard-wrap every row and cut
 * words in half, so the description moves onto its own indented line instead.
 * The layout is chosen from the real column budget rather than hard-coded.
 */
function buildHelpLines(
  entries: readonly { name: string; description: string }[],
  columns: number,
): TerminalLine[] {
  const labelWidth = maxLabelWidth(entries.map((entry) => entry.name)) + 2;
  const widest = entries.reduce((max, entry) => Math.max(max, entry.description.length), 0);
  const twoColumn = labelWidth + widest <= columns;

  const out: TerminalLine[] = [line('Commands:', 'bright'), line('')];
  for (const entry of entries) {
    if (twoColumn) {
      out.push(line(`${padLabel(entry.name, labelWidth)}${entry.description}`, 'normal'));
    } else {
      // Stacked layout: the name, then the description indented underneath,
      // wrapped to the remaining columns so nothing is ever clipped.
      out.push(line(entry.name, 'bright'));
      for (const row of wrapText(entry.description, Math.max(8, columns - 2))) {
        out.push(line(`  ${row}`, 'dim'));
      }
    }
  }
  out.push(line(''));
  out.push(line('Up/Down recall history.', 'dim'));
  return out;
}

/** Create a `help` command bound to a live command source. */
export function createHelpCommand(getCommands: () => readonly Command[]): Command {
  return {
    name: 'help',
    aliases: ['?'],
    description: 'Show this list of commands',
    usage: 'help',
    execute(context: CommandContext): CommandResult {
      const commands = getCommands();
      const entries = commands.length > 0
        ? commands.map((command) => ({ name: command.name, description: command.description }))
        : STATIC_HELP_ENTRIES.map((entry) => ({ name: entry.name, description: entry.description }));
      return { lines: lines(buildHelpLines(entries, context.output.columnCount)) };
    },
  };
}

/** Static `help` command describing the standard command set. */
export const helpCommand: Command = {
  name: 'help',
  aliases: ['?'],
  description: 'Show this list of commands',
  usage: 'help',
  execute(context: CommandContext): CommandResult {
    return {
      lines: lines(
        buildHelpLines(
          STATIC_HELP_ENTRIES.map((entry) => ({ name: entry.name, description: entry.description })),
          context.output.columnCount,
        ),
      ),
    };
  },
};
