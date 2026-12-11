/**
 * Command-line parsing and command dispatch.
 *
 * Parsing never evaluates anything and never builds HTML: a raw line is
 * tokenised into a lowercase command name and a list of plain string arguments.
 * Double quotes group a run of whitespace-separated text into one argument and
 * a backslash escapes the next character; an unterminated quote simply extends
 * to the end of the line (a forgiving shell behaviour, documented rather than
 * treated as an error).
 *
 * There is intentionally no shell expansion, globbing, variable substitution or
 * piping: the parser is a tiny tokenizer, not an interpreter.
 */

import type { Command } from './commands/Command.ts';
import type { ParsedCommand } from './types.ts';

/** Message printed when a command name does not resolve to a command. */
export const COMMAND_NOT_FOUND = 'Command not found.';

/** Remove control characters (except plain spaces) before tokenising. */
function sanitize(raw: string): string {
  return raw.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}

/**
 * Split a line into tokens.
 *
 * Rules (deliberately small):
 *  • whitespace separates tokens,
 *  • `"..."` groups text including whitespace into one token,
 *  • `\` escapes the following character outside quotes, and `\"` is a literal
 *    quote inside quotes,
 *  • quotes are stripped from the resulting arguments,
 *  • an empty quoted token (`""`) is preserved.
 */
export function tokenize(raw: string): string[] {
  const source = sanitize(raw);
  const tokens: string[] = [];
  let current = '';
  let inQuotes = false;
  let started = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;

    if (char === '\\') {
      const next = source[index + 1];
      if (next !== undefined) {
        current += next;
        started = true;
        index += 1;
      } else {
        current += '\\';
        started = true;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = !inQuotes;
      started = true;
      continue;
    }

    if (!inQuotes && /\s/.test(char)) {
      if (started) {
        tokens.push(current);
        current = '';
        started = false;
      }
      continue;
    }

    current += char;
    started = true;
  }

  if (started) tokens.push(current);
  return tokens;
}

/**
 * Parse one raw input line.
 *
 * @returns `{kind:'empty'}` for blank input, otherwise `{kind:'ok', name, args}`
 * where `name` is the lowercased command token. `args` are returned verbatim
 * (arguments are never lowercased). Whether the name exists is decided by
 * `CommandRegistry`, which produces `{kind:'unknown'}` when needed.
 */
export function parseCommandLine(raw: string): ParsedCommand {
  const tokens = tokenize(raw);
  if (tokens.length === 0) return { kind: 'empty' };

  const [name, ...args] = tokens;
  return { kind: 'ok', name: (name ?? '').toLowerCase(), args };
}

/** Lookup table for commands, honouring aliases and case-insensitive names. */
export class CommandRegistry {
  private readonly commands: Command[] = [];

  private readonly lookup = new Map<string, Command>();

  /** Register a command. Throws on duplicate names/aliases (programmer error). */
  register(command: Command): this {
    const names = [command.name, ...(command.aliases ?? [])];
    for (const name of names) {
      const key = name.trim().toLowerCase();
      if (!key) throw new Error('Command names must not be empty.');
      if (this.lookup.has(key)) {
        throw new Error(`Duplicate command name or alias: "${key}".`);
      }
    }
    if (!this.commands.includes(command)) this.commands.push(command);
    for (const name of names) {
      this.lookup.set(name.trim().toLowerCase(), command);
    }
    return this;
  }

  /** Resolve a command by name or alias, case-insensitively. */
  resolve(name: string): Command | undefined {
    if (!name) return undefined;
    return this.lookup.get(name.trim().toLowerCase());
  }

  /** Registered commands in registration order (one entry per command). */
  list(): readonly Command[] {
    return this.commands;
  }

  /** Number of registered commands. */
  get size(): number {
    return this.commands.length;
  }

  /**
   * Parse and resolve a raw line in one step.
   *
   * @returns `{kind:'empty'}`, `{kind:'unknown', name}` or
   * `{kind:'ok', name, args}` for a resolvable command.
   */
  parseLine(raw: string): ParsedCommand {
    const parsed = parseCommandLine(raw);
    if (parsed.kind !== 'ok') return parsed;
    if (!this.resolve(parsed.name)) return { kind: 'unknown', name: parsed.name };
    return parsed;
  }
}
