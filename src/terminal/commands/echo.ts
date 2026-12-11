/**
 * `echo` — print the arguments joined by single spaces.
 *
 * The terminal is line-based, so `-n` ("no trailing newline") cannot mean
 * anything; it is accepted and ignored so a habitual `echo -n` never errors.
 * The parser already strips quotes, but surrounding quotes are removed again
 * defensively for contexts that pass raw strings.
 */

import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult } from '../types.ts';

/** Remove one pair of surrounding double quotes, if present. */
function stripQuotes(text: string): string {
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    return text.slice(1, -1);
  }
  return text;
}

export const echoCommand: Command = {
  name: 'echo',
  description: 'Print text to the terminal',
  usage: 'echo [-n] [TEXT...]',
  execute(context: CommandContext): CommandResult {
    // Skip leading `-n` flags; accepted for familiarity, ignored by design.
    let start = 0;
    while (start < context.args.length && context.args[start] === '-n') start += 1;

    const text = context.args.slice(start).map(stripQuotes).join(' ');
    return { lines: [line(text, 'normal')] };
  },
};
