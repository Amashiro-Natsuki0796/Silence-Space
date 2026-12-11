/**
 * `uptime` — show the simulated machine's uptime and load average.
 *
 * The clock time comes from the injected `context.now()` and the "up N min"
 * figure from `session.uptimeMs()`, so tests can drive both. The load average
 * is a fixed prop: there is no real system to measure.
 */

import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult } from '../types.ts';

/** Fixed rolling load average — a plausible idle machine. */
const LOAD_AVERAGE = '0.00, 0.01, 0.05';

/** HH:mm:ss for the uptime header. */
function clockOf(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** Whole minutes elapsed since boot, floored at zero. */
function upMinutes(uptimeMs: number): number {
  if (!Number.isFinite(uptimeMs) || uptimeMs <= 0) return 0;
  return Math.floor(uptimeMs / 60_000);
}

export const uptimeCommand: Command = {
  name: 'uptime',
  description: 'Show how long the system has been up',
  usage: 'uptime',
  execute(context: CommandContext): CommandResult {
    // Coreutils pads a short uptime so the user count stays in one column.
    const up = upMinutes(context.session.uptimeMs());
    return {
      lines: [
        line(` ${clockOf(context.now())} up ${up} min,  1 user,  load average: ${LOAD_AVERAGE}`, 'normal'),
      ],
    };
  },
};
