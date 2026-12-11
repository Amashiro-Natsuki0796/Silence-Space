/**
 * `time` — print the current local time as HH:mm:ss.
 *
 * Uses the injected `context.now()` clock so tests control the output.
 */

import { formatTime } from '../../utils/TimeFormatter.ts';
import type { Command, CommandContext } from './Command.ts';
import { line, lines } from './format.ts';
import type { CommandResult } from '../types.ts';

export const timeCommand: Command = {
  name: 'time',
  description: 'Show the current local time',
  usage: 'time',
  execute(context: CommandContext): CommandResult {
    return {
      lines: lines(line(formatTime(context.now()), 'bright'), line('local time (HH:mm:ss)', 'dim')),
    };
  },
};
