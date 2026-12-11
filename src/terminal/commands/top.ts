/**
 * `top` — start the live system monitor.
 *
 * Like `log`, this is a thin wrapper returning an `InteractiveProgram` factory
 * instead of printed lines. It forwards the shell's injected clock and uptime so
 * the header shows the same time as `date`/`uptime` and the same "up N min"
 * figure, which keeps the whole simulated machine consistent.
 */

import type { Command, CommandContext } from './Command.ts';
import type { CommandResult } from '../types.ts';
import { createTopProgram } from '../programs/topProgram.ts';

export const topCommand: Command = {
  name: 'top',
  description: 'Live system monitor (q to quit)',
  usage: 'top',
  execute(context: CommandContext): CommandResult {
    const now = (): Date => context.now();
    const uptimeMs = (): number => context.session.uptimeMs();
    return { lines: [], program: () => createTopProgram({ now, uptimeMs }) };
  },
};
