/**
 * `sudo` — the obligatory sudoers joke.
 *
 * Nothing is elevated and nothing is executed: this is pure ASCII theatre that
 * explains the lack of privileges on a simulated machine. No command arguments
 * are ever run, which is also the safe behaviour.
 */

import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult } from '../types.ts';

export const sudoCommand: Command = {
  name: 'sudo',
  description: 'Execute a command as another user (not allowed)',
  usage: 'sudo COMMAND',
  execute(context: CommandContext): CommandResult {
    // Name the offending user from the injected identity, falling back to "A".
    const user = context.identity.user.length > 0 ? context.identity.user : 'A';
    return {
      lines: [
        line(`${user} is not in the sudoers file.  This incident will be reported.`, 'error'),
      ],
    };
  },
};
