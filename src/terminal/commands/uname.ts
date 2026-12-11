/**
 * `uname` — report the simulated kernel identity.
 *
 * All values are fixed display props from VIRTUAL_MACHINE (or literal strings
 * for the hostname), never real system data: the browser cannot inspect a real
 * kernel and this demo does not try to.
 */

import { VIRTUAL_MACHINE } from '../../data/virtualMachine.ts';
import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult } from '../types.ts';

/** Hostname shown by `uname -n` (matches /etc/hostname). */
const HOSTNAME = 'Github';

/** Full `uname -a` string, assembled from the machine description. */
const UNAME_ALL = [
  VIRTUAL_MACHINE.distro,
  HOSTNAME,
  VIRTUAL_MACHINE.kernel,
  '#1 SMP',
  VIRTUAL_MACHINE.arch,
  'GNU/Linux',
].join(' ');

export const unameCommand: Command = {
  name: 'uname',
  description: 'Print system information',
  usage: 'uname [-a | -r | -n | -m]',
  execute(context: CommandContext): CommandResult {
    const args = context.args;

    if (args.includes('-a') || args.includes('--all')) {
      return { lines: [line(UNAME_ALL, 'bright')] };
    }

    // Real uname combines flags, so answer one line with the asked-for fields
    // joined by spaces rather than inventing per-flag output modes.
    const fields: string[] = [];
    if (args.includes('-r')) fields.push(VIRTUAL_MACHINE.kernel);
    if (args.includes('-n')) fields.push(HOSTNAME);
    if (args.includes('-m')) fields.push(VIRTUAL_MACHINE.arch);

    if (fields.length > 0) return { lines: [line(fields.join(' '), 'bright')] };

    return { lines: [line(VIRTUAL_MACHINE.distro, 'bright')] };
  },
};
