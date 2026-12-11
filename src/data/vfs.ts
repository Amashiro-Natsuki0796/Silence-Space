/**
 * Virtual file system.
 *
 * The terminal presents a small, entirely simulated Linux-like tree: no backend,
 * no disk, no real files. Only what the demo needs is modelled, but the shapes
 * are honest — a directory has children, a file has text content — so commands
 * such as `ls`, `cd` and `cat` behave the way a user expects instead of printing
 * canned strings.
 *
 * Paths are POSIX-style and absolute after resolution (`/home/A`, `/etc/hostname`).
 */

export interface VfsFile {
  readonly kind: 'file';
  /** File text content, already newline-separated. */
  readonly content: string;
  /** Optional one-line description, shown by `ls -l` and `file`. */
  readonly description?: string;
  /** Size in bytes as displayed by `ls -l` / `du` (purely cosmetic). */
  readonly size?: number;
}

export interface VfsDirectory {
  readonly kind: 'directory';
  readonly children: Readonly<Record<string, VfsNode>>;
}

export type VfsNode = VfsFile | VfsDirectory;

/** Convenience constructors used by the tree definition. */
export function file(content: string, description?: string): VfsFile {
  return { kind: 'file', content, description, size: content.length };
}

export function directory(children: Readonly<Record<string, VfsNode>>): VfsDirectory {
  return { kind: 'directory', children };
}

export interface ResolvedPath {
  /** Canonical absolute path, e.g. `/home/A/notes.txt`. */
  readonly path: string;
  /** The node at that path, or null when it does not exist. */
  readonly node: VfsNode | null;
}

/**
 * Resolve `input` against `cwd` and return the canonical path plus the node.
 *
 * Handles `.`, `..`, repeated slashes and absolute paths. Never throws: a
 * missing path simply resolves to `node: null` so commands can report a clean
 * "No such file or directory".
 */
export function resolvePath(
  root: VfsDirectory,
  cwd: string,
  input: string,
): ResolvedPath {
  const target = input.trim().length === 0 ? '.' : input.trim();
  const base = target.startsWith('/') ? [] : splitPath(cwd);
  const parts = target.startsWith('/') ? splitPath(target) : [...base, ...splitPath(target)];

  const stack: string[] = [];
  for (const part of parts) {
    if (part === '.' || part === '') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(part);
  }

  let node: VfsNode = root;
  for (const part of stack) {
    if (node.kind !== 'directory') return { path: toPath(stack), node: null };
    const next: VfsNode | undefined = node.children[part];
    if (!next) return { path: toPath(stack), node: null };
    node = next;
  }

  return { path: toPath(stack), node };
}

/** Split a POSIX-ish path into its components (slashes only). */
export function splitPath(path: string): string[] {
  return path.split('/').filter((part) => part.length > 0);
}

/** Join components back into an absolute path. */
export function toPath(parts: readonly string[]): string {
  return `/${parts.join('/')}`;
}

/** Basename of a canonical path (`/home/A/x.txt` -> `x.txt`). */
export function basename(path: string): string {
  if (path === '/') return '/';
  const parts = splitPath(path);
  return parts.length > 0 ? parts[parts.length - 1]! : '/';
}

