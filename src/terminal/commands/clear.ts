/**
 * `clear` — wipe the visible terminal content.
 *
 * Commands cannot touch the emulator directly in the data path, so the result
 * carries `clear: true`; the shell performs the actual clear before printing
 * the (empty) line list.
 */

import type { Command } from './Command.ts';
import type { CommandResult } from '../types.ts';

export const clearCommand: Command = {
  name: 'clear',
  aliases: ['cls'],
  description: 'Clear the terminal screen',
  usage: 'clear',
  execute(): CommandResult {
    return { lines: [], clear: true };
  },
};
