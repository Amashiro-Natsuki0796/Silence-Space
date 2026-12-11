/**
 * `exit` — print the logout dialogue of the simulated serial session.
 *
 * This command deliberately does NOT close anything. The real session is owned
 * by the application (a browser tab cannot close itself here); `exit` only
 * performs the ritual text, so the terminal keeps running after it. Returns
 * `clear: false` explicitly to document that no state transition happens.
 */

import { LOGIN_IDENTITY } from '../../data/LoginEvent.ts';
import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult } from '../types.ts';

export const exitCommand: Command = {
  name: 'exit',
  description: 'Print the logout dialogue (does not close the tab)',
  usage: 'exit',
  execute(_context: CommandContext): CommandResult {
    // Cosmetic only: the app owns the session lifecycle, not this command.
    return {
      lines: [line('logout', 'bright'), line(`Connection to ${LOGIN_IDENTITY.device} closed.`, 'dim')],
      clear: false,
    };
  },
};
