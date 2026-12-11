/**
 * `file` — classify each operand as a directory or plain text.
 *
 * The VFS only stores two node kinds, so the classification is honest for this
 * simulation: directories are "directory", everything else is "ASCII text".
 * There is no attempt to sniff magic bytes.
 */

import { resolvePath } from '../../data/vfs.ts';
import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

export const fileCommand: Command = {
  name: 'file',
  description: 'Identify file types',
  usage: 'file FILE...',
  execute(context: CommandContext): CommandResult {
    if (context.args.length === 0) {
      return { lines: [line('file: missing file operand', 'error')] };
    }

    const out: TerminalLine[] = [];
    for (const target of context.args) {
      const resolved = resolvePath(context.session.root, context.session.cwd, target);

      if (!resolved.node) {
        out.push(line(`file: cannot open '${target}' (No such file or directory)`, 'error'));
        continue;
      }

      const kind = resolved.node.kind === 'directory' ? 'directory' : 'ASCII text';
      out.push(line(`${target}: ${kind}`, 'normal'));
    }

    return { lines: out };
  },
};
