/**
 * `date` — print the current local date.
 *
 * Uses the injected `context.now()` clock; never reads the system clock
 * directly so the command is deterministic in tests.
 */

import { formatDate, formatLongDate } from '../../utils/TimeFormatter.ts';
import type { Command, CommandContext } from './Command.ts';
import { line, lines } from './format.ts';
import type { CommandResult } from '../types.ts';

export const dateCommand: Command = {
  name: 'date',
  description: 'Show the current date',
  usage: 'date',
  execute(context: CommandContext): CommandResult {
    const now = context.now();
    return {
      lines: lines(line(formatLongDate(now), 'bright'), line(`ISO  ${formatDate(now)}`, 'dim')),
    };
  },
};
