/**
 * `log` — start the live browser-activity log.
 *
 * The command itself is a thin wrapper: it returns no lines and instead hands
 * the shell an `InteractiveProgram` factory. The shell starts the program and
 * the program owns the glass until Ctrl+C, streaming one instrumentation line at
 * a time. Keeping the wrapper trivial means the log can also be launched
 * programmatically without going through the command parser.
 */

import type { Command, CommandContext } from './Command.ts';
import type { CommandResult } from '../types.ts';
import { createLogProgram } from '../programs/logProgram.ts';

export const logCommand: Command = {
  name: 'log',
  description: 'Stream live browser activity (Ctrl+C to stop)',
  usage: 'log',
  execute(_context: CommandContext): CommandResult {
    return { lines: [], program: () => createLogProgram() };
  },
};
