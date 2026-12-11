/**
 * `pwd` — print the absolute path of the shell's working directory.
 *
 * The value is read straight from the session, so it always agrees with the
 * prompt and with whatever `cd` last did.
 */

import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult } from '../types.ts';

export const pwdCommand: Command = {
  name: 'pwd',
  description: 'Print the working directory',
  usage: 'pwd',
  execute(context: CommandContext): CommandResult {
    return { lines: [line(context.session.cwd, 'bright')] };
  },
};
