/**
 * `tail` — print the last N lines of each simulated file.
 *
 * Mirrors `head` but takes the tail slice. `-n N` defaults to 10 and a `-n`
 * larger than the file simply prints the whole file.
 */

import { resolvePath } from '../../data/vfs.ts';
import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import { contentLines, parseLineCountArgs } from './lineCount.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

export const tailCommand: Command = {
  name: 'tail',
  description: 'Print the last lines of files',
  usage: 'tail [-n N] FILE...',
  execute(context: CommandContext): CommandResult {
    const { count, files } = parseLineCountArgs(context.args);

    if (files.length === 0) {
      return { lines: [line('tail: missing file operand', 'error')] };
    }

    const out: TerminalLine[] = [];
    for (const target of files) {
      const resolved = resolvePath(context.session.root, context.session.cwd, target);

      if (!resolved.node) {
        out.push(line(`tail: ${target}: No such file or directory`, 'error'));
        continue;
      }

      if (resolved.node.kind === 'directory') {
        out.push(line(`tail: ${target}: Is a directory`, 'error'));
        continue;
      }

      const rows = contentLines(resolved.node.content);
      const start = Math.max(0, rows.length - count);
      for (const row of rows.slice(start)) out.push(line(row, 'normal'));
    }

    return { lines: out };
  },
};
