/**
 * `man` — show a short manual page for another built-in command.
 *
 * The page is assembled from the live registry's own metadata (`usage` and
 * `description`), so it can never document a command that does not exist. The
 * factory takes a command getter, exactly like `createHelpCommand`, so the
 * registry can be read lazily without a circular import.
 */

import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

/** Width of the "NAME"/"SYNOPSIS" section labels on the 72-cell glass. */
const SECTION_LABEL = 'SYNOPSIS';

/** Render a tiny man page body for one command. */
function manualPage(command: Command): TerminalLine[] {
  const out: TerminalLine[] = [
    line(`NAME`, 'bright'),
    line(`  ${command.name} — ${command.description}`, 'normal'),
    line(''),
    line(SECTION_LABEL, 'bright'),
    line(`  ${command.usage ?? command.name}`, 'normal'),
    line(''),
    line('DESCRIPTION', 'bright'),
    line(`  ${command.description}`, 'normal'),
    line(''),
    line('SIMULATED', 'dim'),
    line('  Simulated in the browser, no real command.', 'dim'),
  ];
  return out;
}

/** Create a `man` command bound to a live command source. */
export function createManCommand(getCommands: () => readonly Command[]): Command {
  return {
    name: 'man',
    description: 'Show the manual entry for a command',
    usage: 'man COMMAND',
    execute(context: CommandContext): CommandResult {
      const topic = context.args[0];

      if (topic === undefined) {
        return { lines: [line('What manual page do you want?', 'dim')] };
      }

      const needle = topic.toLowerCase();
      const command = getCommands().find(
        (candidate) => candidate.name.toLowerCase() === needle
          || (candidate.aliases ?? []).some((alias) => alias.toLowerCase() === needle),
      );

      if (!command) {
        return { lines: [line(`No manual entry for ${topic}`, 'error')] };
      }

      return { lines: manualPage(command) };
    },
  };
}
