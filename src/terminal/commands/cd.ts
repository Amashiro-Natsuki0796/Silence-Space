/**
 * `cd` — change the simulated shell's working directory.
 *
 * The only real effect is writing `context.session.cwd`; the prompt is derived
 * from that field, so the next prompt reflects the new location. Like bash, a
 * successful `cd` prints nothing at all.
 *
 * `~` expands to the session home directory. `cd -` (previous directory) is
 * deliberately not supported: the session contract has no slot to remember the
 * previous path and a module-local variable would leak state between sessions.
 */

import { resolvePath } from '../../data/vfs.ts';
import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult } from '../types.ts';

/** Expand a leading `~` against the session home directory. */
function expandHome(target: string, home: string): string {
  if (target === '~') return home;
  if (target.startsWith('~/')) return `${home}${target.slice(1)}`;
  return target;
}

export const cdCommand: Command = {
  name: 'cd',
  description: 'Change the working directory',
  usage: 'cd [PATH]',
  execute(context: CommandContext): CommandResult {
    const target = context.args.length > 0 ? context.args[0]! : '~';
    const requested = expandHome(target, context.session.home);
    const resolved = resolvePath(context.session.root, context.session.cwd, requested);

    if (!resolved.node) {
      return { lines: [line(`cd: no such file or directory: ${target}`, 'error')] };
    }

    if (resolved.node.kind !== 'directory') {
      return { lines: [line(`cd: not a directory: ${target}`, 'error')] };
    }

    context.session.cwd = resolved.path;
    // Success is silent in a real shell; the prompt update is the feedback.
    return { lines: [] };
  },
};
