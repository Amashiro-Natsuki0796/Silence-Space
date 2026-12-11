/**
 * `tree` — recursively draw the simulated file tree with box-drawing glyphs.
 *
 * Intentional limits protect the tiny glass: at most four levels deep and two
 * hundred output rows, after which a dim note explains the truncation. Directories
 * carry a trailing slash and are styled bright; files stay normal.
 */

import type { VfsDirectory } from '../../data/vfs.ts';
import { basename, resolvePath } from '../../data/vfs.ts';
import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

const MAX_DEPTH = 4;
const MAX_LINES = 200;
const SCREEN_WIDTH = 72;

interface TreeCounts {
  directories: number;
  files: number;
}

/** Children sorted directories-first then alphabetically, like `ls`. */
function sortedChildren(directory: VfsDirectory): Array<readonly [string, VfsDirectory['children'][string]]> {
  const entries = Object.entries(directory.children);
  entries.sort((a, b) => {
    const aRank = a[1].kind === 'directory' ? 0 : 1;
    const bRank = b[1].kind === 'directory' ? 0 : 1;
    if (aRank !== bRank) return aRank - bRank;
    return a[0].localeCompare(b[0]);
  });
  return entries;
}

/** Recursively collect rows; mutates the shared counters and stops at the caps. */
function walk(
  directory: VfsDirectory,
  prefix: string,
  depth: number,
  out: TerminalLine[],
  counts: TreeCounts,
): void {
  if (depth > MAX_DEPTH || out.length >= MAX_LINES) return;

  const entries = sortedChildren(directory);
  entries.forEach(([name, node], index) => {
    if (out.length >= MAX_LINES) return;
    const isLast = index === entries.length - 1;
    const branch = isLast ? '└── ' : '├── ';
    const isDirectory = node.kind === 'directory';
    const text = `${prefix}${branch}${name}${isDirectory ? '/' : ''}`;

    if (isDirectory) counts.directories += 1;
    else counts.files += 1;

    // Never author a row wider than the glass; deep paths are elided instead.
    if (text.length > SCREEN_WIDTH) {
      out.push(line(`${text.slice(0, SCREEN_WIDTH - 1)}…`, isDirectory ? 'bright' : 'normal'));
    } else {
      out.push(line(text, isDirectory ? 'bright' : 'normal'));
    }

    if (isDirectory) {
      const childPrefix = `${prefix}${isLast ? '    ' : '│   '}`;
      walk(node, childPrefix, depth + 1, out, counts);
    }
  });
}

export const treeCommand: Command = {
  name: 'tree',
  description: 'List the file tree recursively',
  usage: 'tree [PATH]',
  execute(context: CommandContext): CommandResult {
    const target = context.args.length > 0 ? context.args[0]! : '.';
    const resolved = resolvePath(context.session.root, context.session.cwd, target);

    if (!resolved.node) {
      return { lines: [line(`tree: ${target}: No such file or directory`, 'error')] };
    }

    if (resolved.node.kind === 'file') {
      return { lines: [line(basename(resolved.path), 'normal'), line('0 directories, 1 file', 'dim')] };
    }

    const counts: TreeCounts = { directories: 0, files: 0 };
    const out: TerminalLine[] = [line(resolved.path, 'bright')];
    walk(resolved.node, '', 1, out, counts);

    if (out.length >= MAX_LINES) {
      out.push(line(`(truncated at ${MAX_LINES} rows / depth ${MAX_DEPTH})`, 'dim'));
    }

    const dirWord = counts.directories === 1 ? 'directory' : 'directories';
    const fileWord = counts.files === 1 ? 'file' : 'files';
    out.push(line(''));
    out.push(line(`${counts.directories} ${dirWord}, ${counts.files} ${fileWord}`, 'dim'));
    return { lines: out };
  },
};
