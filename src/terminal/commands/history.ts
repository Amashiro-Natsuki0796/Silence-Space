/**
 * `history` — list recorded login events, oldest first.
 *
 * Data comes exclusively from the injected repository: nothing is generated or
 * hard-coded here. Records are re-sorted chronologically (ISO timestamp, stable
 * on ties) even if the repository already returns them ordered.
 */

import { formatLoginEvent } from '../../data/LoginEvent.ts';
import type { LoginEvent } from '../../data/LoginEvent.ts';
import type { Command, CommandContext } from './Command.ts';
import { line, lines, segments } from './format.ts';
import type { CommandResult } from '../types.ts';

/** Stable chronological sort: ISO timestamp, then original index. */
function sortChronologically(events: readonly LoginEvent[]): LoginEvent[] {
  return events
    .map((event, index) => {
      const time = Date.parse(event.iso);
      return { event, index, time: Number.isNaN(time) ? Number.MAX_SAFE_INTEGER : time };
    })
    .sort((a, b) => a.time - b.time || a.index - b.index)
    .map((entry) => entry.event);
}

export const historyCommand: Command = {
  name: 'history',
  description: 'Show recorded login events',
  usage: 'history',
  async execute(context: CommandContext): Promise<CommandResult> {
    let events: LoginEvent[];
    try {
      events = await context.repository.list();
    } catch {
      return { lines: lines(line('Unable to read login history.', 'error')) };
    }

    const sorted = sortChronologically(events);
    if (sorted.length === 0) {
      return { lines: lines(line('No login records yet.', 'dim')) };
    }

    const width = String(sorted.length).length;
    const out = [line('Login history (oldest first):', 'bright'), line('')];
    sorted.forEach((event, index) => {
      const number = String(index + 1).padStart(width, ' ');
      out.push(segments([{ text: `${number}  `, style: 'dim' }, { text: formatLoginEvent(event) }]));
    });
    return { lines: lines(out) };
  },
};
