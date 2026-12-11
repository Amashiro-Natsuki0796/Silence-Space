/**
 * `ls` — list directory contents of the simulated VFS.
 *
 * Directories are printed before files and both groups are alphabetical, which
 * is the ordering users expect from GNU coreutils. The amber tube is
 * monochrome, so the only "highlighting" available is the `bright` style used
 * for directory names; files stay `normal`.
 */

import type { VfsDirectory, VfsNode } from '../../data/vfs.ts';
import { basename, resolvePath } from '../../data/vfs.ts';
import type { Command, CommandContext } from './Command.ts';
import { line, segments } from './format.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

/** The glass is 72 character cells wide; never author a longer row. */
const SCREEN_WIDTH = 72;

interface LsOptions {
  readonly long: boolean;
  readonly all: boolean;
  readonly paths: readonly string[];
}

type Entry = readonly [name: string, node: VfsNode];

/** Parse `-l`, `-a` and combined `-la` flags, returning the remaining paths. */
function parseArgs(args: readonly string[]): LsOptions {
  let long = false;
  let all = false;
  const paths: string[] = [];

  for (const arg of args) {
    if (arg.length > 1 && arg.startsWith('-')) {
      for (const flag of arg.slice(1)) {
        if (flag === 'l') long = true;
        else if (flag === 'a') all = true;
        // Unknown flags are ignored: this is a prop shell, not coreutils.
      }
    } else {
      paths.push(arg);
    }
  }

  return { long, all, paths };
}

/** Directory children, directories first, then alphabetical. */
function listEntries(directory: VfsDirectory, all: boolean): Entry[] {
  return (Object.entries(directory.children) as Entry[])
    .filter(([name]) => all || !name.startsWith('.'))
    .sort((a, b) => {
      const aRank = a[1].kind === 'directory' ? 0 : 1;
      const bRank = b[1].kind === 'directory' ? 0 : 1;
      if (aRank !== bRank) return aRank - bRank;
      return a[0].localeCompare(b[0]);
    });
}

function nameStyle(node: VfsNode): 'bright' | 'normal' {
  return node.kind === 'directory' ? 'bright' : 'normal';
}

/** Cosmetic size column: directories read as 4 KiB, files use real content length. */
function sizeOf(node: VfsNode): number {
  if (node.kind === 'directory') return 4096;
  return node.size ?? node.content.length;
}

/** `-l` row: permissions, size and name in that order. */
function longFormatLine(name: string, node: VfsNode, sizeWidth: number): TerminalLine {
  const permissions = node.kind === 'directory' ? 'drwxr-xr-x' : '-rw-r--r--';
  const meta = `${permissions}  ${String(sizeOf(node)).padStart(sizeWidth)}  `;
  return segments([{ text: meta, style: 'normal' }, { text: name, style: nameStyle(node) }]);
}

/** Pack names into as many columns as fit in 72 cells (one column per row worst case). */
function columnFormatLines(entries: readonly Entry[]): TerminalLine[] {
  const nameWidth = entries.reduce((max, [name]) => Math.max(max, name.length), 0) + 2;
  const perRow = Math.max(1, Math.floor((SCREEN_WIDTH + 2) / nameWidth));
  const out: TerminalLine[] = [];

  for (let start = 0; start < entries.length; start += perRow) {
    const row = entries.slice(start, start + perRow);
    out.push(
      segments(
        row.map(([name, node], index) => ({
          text: index === row.length - 1 ? name : name.padEnd(nameWidth),
          style: nameStyle(node),
        })),
      ),
    );
  }

  return out;
}

export const lsCommand: Command = {
  name: 'ls',
  description: 'List directory contents',
  usage: 'ls [-la] [PATH]',
  execute(context: CommandContext): CommandResult {
    const { long, all, paths } = parseArgs(context.args);
    const targets = paths.length > 0 ? paths : ['.'];
    const out: TerminalLine[] = [];

    for (const target of targets) {
      const resolved = resolvePath(context.session.root, context.session.cwd, target);

      if (!resolved.node) {
        out.push(line(`ls: cannot access '${target}': No such file or directory`, 'error'));
        continue;
      }

      if (resolved.node.kind === 'file') {
        // A plain file operand is simply echoed back, like real `ls`.
        const name = basename(resolved.path);
        const sizeWidth = String(sizeOf(resolved.node)).length;
        out.push(long ? longFormatLine(name, resolved.node, sizeWidth) : line(name, 'normal'));
        continue;
      }

      const entries = listEntries(resolved.node, all);
      if (entries.length === 0) continue;
      if (long) {
        // One shared size column keeps permissions, sizes and names aligned.
        const sizeWidth = entries.reduce((max, [, node]) => Math.max(max, String(sizeOf(node)).length), 0);
        out.push(...entries.map(([name, node]) => longFormatLine(name, node, sizeWidth)));
      } else {
        out.push(...columnFormatLines(entries));
      }
    }

    return { lines: out };
  },
};
