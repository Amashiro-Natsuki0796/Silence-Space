/**
 * `whoami` — print the current (simulated) user.
 *
 * The user comes from the injected identity, falling back to the fixed
 * LOGIN_IDENTITY so the command never invents a value.
 */

import { LOGIN_IDENTITY } from '../../data/LoginEvent.ts';
import type { Command, CommandContext } from './Command.ts';
import { line, lines } from './format.ts';
import type { CommandResult } from '../types.ts';

export const whoamiCommand: Command = {
  name: 'whoami',
  description: 'Show the current user',
  usage: 'whoami',
  execute(context: CommandContext): CommandResult {
    const user = context.identity.user || LOGIN_IDENTITY.user;
    return {
      lines: lines(line(user, 'bright'), line('simulated session (no backend)', 'dim')),
    };
  },
};
