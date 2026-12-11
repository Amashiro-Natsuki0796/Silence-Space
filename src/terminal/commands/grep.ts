/**
 * `grep` — print the lines of simulated files that contain a literal string.
 *
 * Matching is a plain `String#includes`, never a RegExp built from user input:
 * a stray `(`, `[` or `*` would otherwise throw, and a prop terminal must not
 * crash on input. There is no stdin or piping here, so `grep PATTERN` without a
 * file prints usage. Matches are emitted verbatim, with no filename prefix.
 *
 * Exit status is not modelled (the shell has no `$?`), so "no match" is simply
 * silent, exactly like a quiet grep.
 */

import type { VfsNode } from '../../data/vfs.ts';
import { resolvePath } from '../../data/vfs.ts';
import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

const USAGE = 'usage: grep PATTERN FILE...';

/** Split file text into rows for matching. */
function contentLines(content: string): string[] {
  if (content.length === 0) return [];
  const trimmed = content.endsWith('\n') ? content.slice(0, -1) : content;
  return trimmed.split('\n');
}

/** Collect matching rows for one operand, or one error row when unreadable. */
function searchFile(node: VfsNode, pattern: string, target: string): TerminalLine[] {
  if (node.kind === 'directory') return [line(`grep: ${target}: Is a directory`, 'error')];
  return contentLines(node.content)
    .filter((row) => row.includes(pattern))
    .map((row) => line(row, 'normal'));
}

export const grepCommand: Command = {
  name: 'grep',
  description: 'Search files for a text pattern',
  usage: 'grep PATTERN FILE...',
  execute(context: CommandContext): CommandResult {
    const [pattern, ...files] = context.args;

    // No stdin support: a pattern with no operands cannot do anything useful.
    if (pattern === undefined || files.length === 0) {
      return { lines: [line(USAGE, 'dim')] };
    }

    const out: TerminalLine[] = [];
    for (const target of files) {
      const resolved = resolvePath(context.session.root, context.session.cwd, target);
      if (!resolved.node) {
        out.push(line(`grep: ${target}: No such file or directory`, 'error'));
        continue;
      }
      out.push(...searchFile(resolved.node, pattern, target));
    }

    // No match, no output — silence is the correct grep behaviour.
    return { lines: out };
  },
};
