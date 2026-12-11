/**
 * `cat` — concatenate simulated files to the terminal.
 *
 * File contents come from the VFS; nothing is read from the real filesystem.
 * A single trailing newline is dropped before splitting so a text file does not
 * leave a phantom blank row on the glass.
 */

import { resolvePath } from '../../data/vfs.ts';
import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

/** Split file text into display rows without inventing a trailing blank line. */
export function fileLines(content: string): string[] {
  if (content.length === 0) return [];
  const trimmed = content.endsWith('\n') ? content.slice(0, -1) : content;
  return trimmed.split('\n');
}

export const catCommand: Command = {
  name: 'cat',
  description: 'Concatenate files and print them',
  usage: 'cat FILE...',
  execute(context: CommandContext): CommandResult {
    const out: TerminalLine[] = [];

    if (context.args.length === 0) {
      out.push(line('cat: missing file operand', 'error'));
      return { lines: out };
    }

    for (const target of context.args) {
      const resolved = resolvePath(context.session.root, context.session.cwd, target);

      if (!resolved.node) {
        out.push(line(`cat: ${target}: No such file or directory`, 'error'));
        continue;
      }

      if (resolved.node.kind === 'directory') {
        out.push(line(`cat: ${target}: Is a directory`, 'error'));
        continue;
      }

      for (const row of fileLines(resolved.node.content)) out.push(line(row, 'normal'));
    }

    return { lines: out };
  },
};
