/**
 * Head/tail argument parsing shared by `head` and `tail`.
 *
 * Both commands accept `-n N` (and the compact `-nN`) and default to ten lines.
 * Kept in one module so the two commands cannot drift apart.
 */

/** Default number of lines printed when no `-n` is supplied. */
export const DEFAULT_LINE_COUNT = 10;

export interface LineCountArgs {
  /** Requested line count, at least zero. */
  readonly count: number;
  /** Operands after the count flag has been consumed. */
  readonly files: readonly string[];
}

/**
 * Parse `[-n N] FILE...`.
 *
 * A missing or malformed count falls back to the default rather than failing:
 * this terminal is a prop, and a forgiving shell is friendlier than an error.
 * The last positional operand that looks like a bare number is *not* treated as
 * a count, matching how users normally type these commands.
 */
export function parseLineCountArgs(args: readonly string[]): LineCountArgs {
  let count = DEFAULT_LINE_COUNT;
  const files: string[] = [];

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;

    if (arg === '-n') {
      const raw = args[index + 1];
      const parsed = raw === undefined ? Number.NaN : Number.parseInt(raw, 10);
      if (Number.isFinite(parsed) && parsed >= 0) {
        count = parsed;
        index += 1;
      }
      continue;
    }

    if (arg.startsWith('-n') && arg.length > 2) {
      const parsed = Number.parseInt(arg.slice(2), 10);
      if (Number.isFinite(parsed) && parsed >= 0) count = parsed;
      continue;
    }

    if (arg.length > 1 && arg.startsWith('-')) continue; // ignore other flags
    files.push(arg);
  }

  return { count, files };
}

/** Split file text into rows without inventing a trailing blank line. */
export function contentLines(content: string): string[] {
  if (content.length === 0) return [];
  const trimmed = content.endsWith('\n') ? content.slice(0, -1) : content;
  return trimmed.split('\n');
}
