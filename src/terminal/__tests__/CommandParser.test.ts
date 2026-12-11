/**
 * Unit tests for CommandParser and CommandRegistry.
 */

import { describe, expect, it } from 'vitest';
import { CommandRegistry, COMMAND_NOT_FOUND, parseCommandLine, tokenize } from '../CommandParser.ts';
import type { Command } from '../commands/Command.ts';
import type { CommandResult } from '../types.ts';

function makeCommand(name: string, aliases?: string[]): Command {
  return {
    name,
    ...(aliases ? { aliases } : {}),
    description: `${name} command`,
    execute: (): CommandResult => ({ lines: [] }),
  };
}

describe('parseCommandLine', () => {
  it('treats empty / whitespace-only input as empty', () => {
    expect(parseCommandLine('')).toEqual({ kind: 'empty' });
    expect(parseCommandLine('   \t  ')).toEqual({ kind: 'empty' });
  });

  it('splits name and arguments and lowercases the name', () => {
    expect(parseCommandLine('  HELLO World  foo ')).toEqual({
      kind: 'ok',
      name: 'hello',
      args: ['World', 'foo'],
    });
  });

  it('collapses internal whitespace', () => {
    expect(parseCommandLine('date    a\t\tb')).toEqual({ kind: 'ok', name: 'date', args: ['a', 'b'] });
  });

  it('keeps argument case verbatim', () => {
    const parsed = parseCommandLine('whoami SomeUser');
    expect(parsed.kind === 'ok' && parsed.args).toEqual(['SomeUser']);
  });

  it('supports double-quote grouping', () => {
    expect(parseCommandLine('run "hello world" tail')).toEqual({
      kind: 'ok',
      name: 'run',
      args: ['hello world', 'tail'],
    });
  });

  it('supports escaped characters', () => {
    expect(parseCommandLine('say "a \\"quote\\" b"')).toEqual({
      kind: 'ok',
      name: 'say',
      args: ['a "quote" b'],
    });
  });

  it('handles an empty quoted argument and unterminated quotes', () => {
    expect(parseCommandLine('cmd ""')).toEqual({ kind: 'ok', name: 'cmd', args: [''] });
    expect(parseCommandLine('cmd "open ended')).toEqual({ kind: 'ok', name: 'cmd', args: ['open ended'] });
  });

  it('strips control characters', () => {
    expect(parseCommandLine('he\u0000lp')).toEqual({ kind: 'ok', name: 'help', args: [] });
  });

  it('does not interpret shell metacharacters', () => {
    expect(parseCommandLine('help; rm -rf /')).toEqual({
      kind: 'ok',
      name: 'help;',
      args: ['rm', '-rf', '/'],
    });
    expect(parseCommandLine('$HOME')).toEqual({ kind: 'ok', name: '$home', args: [] });
  });

  it('exposes tokenize for reuse', () => {
    expect(tokenize(' a  b ')).toEqual(['a', 'b']);
  });
});

describe('CommandRegistry', () => {
  it('registers and resolves by name and alias, case-insensitively', () => {
    const registry = new CommandRegistry();
    const clear = makeCommand('clear', ['cls']);
    registry.register(clear);

    expect(registry.resolve('clear')).toBe(clear);
    expect(registry.resolve('CLEAR')).toBe(clear);
    expect(registry.resolve(' cls ')).toBe(clear);
    expect(registry.resolve('nope')).toBeUndefined();
    expect(registry.resolve('')).toBeUndefined();
  });

  it('lists commands once, in registration order', () => {
    const registry = new CommandRegistry();
    const a = makeCommand('a', ['x']);
    const b = makeCommand('b');
    registry.register(a);
    registry.register(b);
    expect(registry.list()).toEqual([a, b]);
    expect(registry.size).toBe(2);
  });

  it('rejects duplicate names or aliases', () => {
    const registry = new CommandRegistry();
    registry.register(makeCommand('a', ['x']));
    expect(() => registry.register(makeCommand('a'))).toThrow();
    expect(() => registry.register(makeCommand('b', ['x']))).toThrow();
  });

  it('parseLine resolves known commands and flags unknown ones', () => {
    const registry = new CommandRegistry();
    registry.register(makeCommand('help', ['?']));

    expect(registry.parseLine('')).toEqual({ kind: 'empty' });
    expect(registry.parseLine('HELP me')).toEqual({ kind: 'ok', name: 'help', args: ['me'] });
    expect(registry.parseLine('?')).toEqual({ kind: 'ok', name: '?', args: [] });
    expect(registry.parseLine('bogus x')).toEqual({ kind: 'unknown', name: 'bogus' });
  });

  it('exports the not-found message', () => {
    expect(COMMAND_NOT_FOUND).toBe('Command not found.');
  });
});
