/**
 * `motd` — print the message of the day from the simulated `/etc/motd`.
 *
 * Read through the VFS rather than hard-coded here, so editing the tree changes
 * what the command prints. A dim rule is printed above it to separate it from
 * whatever came before.
 */

import { resolvePath } from '../../data/vfs.ts';
import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

/** Absolute path of the message-of-the-day file. */
const MOTD_PATH = '/etc/motd';

/** Dim rule, comfortably inside the 72-cell glass. */
const SEPARATOR = '─'.repeat(28);

export const motdCommand: Command = {
  name: 'motd',
  description: 'Show the message of the day',
  usage: 'motd',
  execute(context: CommandContext): CommandResult {
    const resolved = resolvePath(context.session.root, context.session.cwd, MOTD_PATH);

    if (!resolved.node || resolved.node.kind !== 'file') {
      return { lines: [line('motd: no message of the day', 'error')] };
    }

    const out: TerminalLine[] = [line(SEPARATOR, 'dim')];
    const content = resolved.node.content.endsWith('\n')
      ? resolved.node.content.slice(0, -1)
      : resolved.node.content;

    for (const row of content.split('\n')) out.push(line(row, row.length === 0 ? 'normal' : 'bright'));
    return { lines: out };
  },
};
