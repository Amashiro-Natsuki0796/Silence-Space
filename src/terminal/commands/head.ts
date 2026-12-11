/**
 * `head` — print the first N lines of each simulated file.
 *
 * `-n N` (default 10) is honoured; anything else is ignored so a mistyped flag
 * never breaks the illusion. Contents come from the VFS, not the real disk.
 */

import { resolvePath } from '../../data/vfs.ts';
import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import { contentLines, parseLineCountArgs } from './lineCount.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

export const headCommand: Command = {
  name: 'head',
  description: 'Print the first lines of files',
  usage: 'head [-n N] FILE...',
  execute(context: CommandContext): CommandResult {
    const { count, files } = parseLineCountArgs(context.args);

    if (files.length === 0) {
      return { lines: [line('head: missing file operand', 'error')] };
    }

    const out: TerminalLine[] = [];
    for (const target of files) {
      const resolved = resolvePath(context.session.root, context.session.cwd, target);

      if (!resolved.node) {
        out.push(line(`head: ${target}: No such file or directory`, 'error'));
        continue;
      }

      if (resolved.node.kind === 'directory') {
        out.push(line(`head: ${target}: Is a directory`, 'error'));
        continue;
      }

      const rows = contentLines(resolved.node.content).slice(0, count);
      for (const row of rows) out.push(line(row, 'normal'));
    }

    return { lines: out };
  },
};
