/**
 * Unit tests for the shell command modules, using fake contexts and a fake
 * login-event repository (no DOM, no storage, no emulator).
 */

import { describe, expect, it } from 'vitest';
import type { Command, CommandContext, TerminalOutputTarget } from '../commands/Command.ts';
import { aboutCommand } from '../commands/about.ts';
import { clearCommand } from '../commands/clear.ts';
import { createCommandRegistry, listBuiltinCommands } from '../commands/index.ts';
import { dateCommand } from '../commands/date.ts';
import { createHelpCommand, helpCommand } from '../commands/help.ts';
import { historyCommand } from '../commands/history.ts';
import { timeCommand } from '../commands/time.ts';
import { whoamiCommand } from '../commands/whoami.ts';
import { blankLine, line, lines, padLabel } from '../commands/format.ts';
import { createLoginEvent } from '../../data/LoginEvent.ts';
import type { LoginEvent } from '../../data/LoginEvent.ts';
import type { LoginEventRepository } from '../../data/LoginEventRepository.ts';
import type { CommandResult, TerminalLine, TerminalStyle } from '../types.ts';
import { createFileSystem } from '../../data/virtualMachine.ts';

/** Assert that a command executed synchronously and return its result. */
function sync(result: CommandResult | Promise<CommandResult>): CommandResult {
  if (result instanceof Promise) throw new Error('expected a synchronous command result');
  return result;
}

/** Flatten a result into plain strings for readable assertions. */
function texts(result: CommandResult | Promise<CommandResult>): string[] {
  return sync(result).lines.map((entry) => entry.segments.map((segment) => segment.text).join(''));
}

function fullText(result: CommandResult | Promise<CommandResult>): string {
  return texts(result).join('\n');
}

function createFakeRepository(events: LoginEvent[] = []): LoginEventRepository & {
  events: LoginEvent[];
  listCalls: number;
  failNextList: boolean;
} {
  const state = {
    events: [...events],
    listCalls: 0,
    failNextList: false,
  };
  return {
    get events(): LoginEvent[] {
      return state.events;
    },
    get listCalls(): number {
      return state.listCalls;
    },
    get failNextList(): boolean {
      return state.failNextList;
    },
    set failNextList(value: boolean) {
      state.failNextList = value;
    },
    async list(): Promise<LoginEvent[]> {
      state.listCalls += 1;
      if (state.failNextList) throw new Error('broken repository');
      return [...state.events];
    },
    async record(event: LoginEvent): Promise<void> {
      state.events.push(event);
    },
    async clear(): Promise<void> {
      state.events.length = 0;
    },
  };
}

function createFakeOutput(columnCount = 40): TerminalOutputTarget & { printed: string[] } {
  const printed: string[] = [];
  return {
    printed,
    columnCount,
    print(payload): void {
      printed.push(String(payload));
    },
    printStatic(payload): void {
      printed.push(String(payload));
    },
    clear(): void {
      printed.push('<clear>');
    },
  };
}

interface ContextOptions {
  now?: Date;
  repository?: LoginEventRepository;
  args?: string[];
  raw?: string;
  /** Column budget the command sees; defaults to a wide 40-column terminal. */
  columnCount?: number;
}

function createContext(options: ContextOptions = {}): CommandContext {
  return {
    args: options.args ?? [],
    raw: options.raw ?? '',
    now: (): Date => options.now ?? new Date(2026, 11, 10, 9, 5, 7),
    repository: options.repository ?? createFakeRepository(),
    identity: { device: 'Github', user: 'A', host: 'VT220' },
    session: {
      cwd: '/home/A',
      root: createFileSystem('A'),
      home: '/home/A',
      uptimeMs: () => 0,
    },
    output: createFakeOutput(options.columnCount ?? 40),
  };
}

const FIXED_NOW = new Date(2026, 11, 10, 9, 5, 7);

describe('date command', () => {
  it('prints the long date and the ISO date from context.now()', () => {
    const result = dateCommand.execute(createContext({ now: FIXED_NOW }));
    expect(fullText(result)).toContain('Thursday, 10 December 2026');
    expect(fullText(result)).toContain('2026-12-10');
  });

  it('is named "date" with a description', () => {
    expect(dateCommand.name).toBe('date');
    expect(dateCommand.description.length).toBeGreaterThan(0);
  });
});

describe('time command', () => {
  it('prints HH:mm:ss from context.now()', () => {
    const result = timeCommand.execute(createContext({ now: FIXED_NOW }));
    expect(texts(result)[0]).toBe('09:05:07');
  });

  it('respects a different injected clock', () => {
    const result = timeCommand.execute(createContext({ now: new Date(2026, 0, 1, 23, 59, 58) }));
    expect(texts(result)[0]).toBe('23:59:58');
  });
});

describe('whoami command', () => {
  it('prints the current user', () => {
    const result = whoamiCommand.execute(createContext());
    expect(texts(result)[0]).toBe('A');
  });
});

describe('about command', () => {
  it('prints fixed device / terminal information', () => {
    const text = fullText(aboutCommand.execute(createContext()));
    expect(text).toContain('device    Github');
    expect(text).toContain('user      A');
    expect(text).toContain('terminal  VT220');
    expect(text).toContain('Three.js / WebGL');
    expect(text).toContain('simulated (no backend)');
  });

  it('does not claim real GitHub data', () => {
    const text = fullText(aboutCommand.execute(createContext())).toLowerCase();
    expect(text).not.toContain('github api');
    expect(text).not.toContain('fetched from');
  });
});

describe('clear command', () => {
  it('returns no lines with clear: true', () => {
    const result = sync(clearCommand.execute(createContext()));
    expect(result.lines).toEqual([]);
    expect(result.clear).toBe(true);
  });
});

describe('help command', () => {
  it('uses an aligned two-column layout when the glass is wide enough', () => {
    const registry = createCommandRegistry();
    const help = createHelpCommand(() => registry.list());
    // 80 columns: every name+description fits on one row.
    const output = texts(help.execute(createContext({ columnCount: 80 })));

    expect(output[0]).toBe('Commands:');

    const width = Math.max(...registry.list().map((command) => command.name.length)) + 2;
    for (const command of registry.list()) {
      const expected = `${padLabel(command.name, width)}${command.description}`;
      expect(output).toContain(expected);
    }
  });

  it('stacks each description under its name on the narrow CRT glass', () => {
    const registry = createCommandRegistry();
    const help = createHelpCommand(() => registry.list());
    // 28 columns is what the glass actually renders; a two-column layout would
    // hard-wrap every row and split words, so the description must move down.
    const output = texts(help.execute(createContext({ columnCount: 28 })));

    for (const command of registry.list()) {
      expect(output).toContain(command.name);
    }

    // Descriptions are indented and may wrap, so compare the joined text rather
    // than looking for a single row.
    const joined = output.map((row) => row.replace(/^ {2}/, '')).join(' ');
    for (const command of registry.list()) {
      expect(joined).toContain(command.description);
    }

    // No row may exceed the column budget — this is what keeps text on the glass.
    for (const row of output) expect(row.length).toBeLessThanOrEqual(28);
  });

  it('includes a help entry for every registered command', () => {
    const registry = createCommandRegistry();
    const names = registry.list().map((command) => command.name);
    for (const name of ['help', 'date', 'time', 'clear', 'whoami', 'about', 'history']) {
      expect(names).toContain(name);
    }
  });

  it('the static helpCommand lists the standard commands', () => {
    const output = texts(helpCommand.execute(createContext()));
    for (const name of ['help', 'date', 'time', 'clear', 'whoami', 'about', 'history']) {
      expect(output.some((row) => row.trimStart().startsWith(name))).toBe(true);
    }
  });

  it('exposes a factory taking a command getter', () => {
    const custom: Command[] = [dateCommand];
    const output = texts(createHelpCommand(() => custom).execute(createContext()));
    expect(output.some((row) => row.startsWith('date'))).toBe(true);
    expect(output.some((row) => row.startsWith('history'))).toBe(false);
  });
});

describe('history command', () => {
  it('prints events oldest first with numbered dim prefixes', async () => {
    const base = new Date(2026, 11, 10, 12, 0, 0).getTime();
    const events = [
      createLoginEvent(new Date(base), 'third'),
      createLoginEvent(new Date(base - 120_000), 'first'),
      createLoginEvent(new Date(base - 60_000), 'second'),
    ];
    const repository = createFakeRepository(events);
    const result = await historyCommand.execute(createContext({ repository }));
    const output = texts(result);

    expect(output[0]).toBe('Login history (oldest first):');
    const records = output.filter((row) => /^\s*\d+\s+\[/.test(row));
    expect(records).toHaveLength(3);
    expect(records[0]).toBe('1  [11:58:00] Github login: A');
    expect(records[1]).toBe('2  [11:59:00] Github login: A');
    expect(records[2]).toBe('3  [12:00:00] Github login: A');

    const numberStyle = sync(result).lines.find((entry) => /^\s*1\s{2}\[/.test(entry.segments.map((s) => s.text).join('')))
      ?.segments[0]?.style;
    expect(numberStyle).toBe('dim');
    expect(fullText(result)).not.toContain('third');
  });

  it('prints a dim message when there are no records', async () => {
    const result = await historyCommand.execute(createContext({ repository: createFakeRepository() }));
    expect(texts(result)).toEqual(['No login records yet.']);
    expect(sync(result).lines[0]?.segments[0]?.style).toBe('dim');
  });

  it('never fabricates data (empty repository stays empty)', async () => {
    const repository = createFakeRepository();
    await historyCommand.execute(createContext({ repository }));
    expect(repository.events).toHaveLength(0);
  });

  it('reports a repository failure as an error line instead of throwing', async () => {
    const repository = createFakeRepository();
    repository.failNextList = true;
    const result = await historyCommand.execute(createContext({ repository }));
    expect(sync(result).lines[0]?.segments[0]?.style).toBe('error');
    expect(fullText(result)).toContain('Unable to read login history.');
  });
});

describe('format helpers', () => {
  it('builds styled lines and blanks', () => {
    const styled = line('hi', 'dim');
    expect(styled).toEqual({ segments: [{ text: 'hi', style: 'dim' }] });
    expect(line('plain')).toEqual({ segments: [{ text: 'plain' }] });
    expect(blankLine()).toEqual({ segments: [{ text: '' }] });
    expect(lines('a\nb').map((entry) => entry.segments[0]?.text)).toEqual(['a', 'b']);
  });

  it('pads labels to a fixed width', () => {
    expect(padLabel('ab', 5)).toBe('ab   ');
    expect(padLabel('abcdef', 3)).toBe('abcdef');
  });

  it('preserves multi-segment lines when flattening', () => {
    const multi: TerminalLine = {
      segments: [
        { text: 'x', style: 'dim' as TerminalStyle },
        { text: 'y' },
      ],
    };
    const flattened = lines(multi);
    expect(flattened).toHaveLength(1);
    expect(flattened[0]?.segments).toHaveLength(2);
    expect(flattened[0]?.segments[0]?.style).toBe('dim');
  });
});

describe('createCommandRegistry', () => {
  it('registers every built-in command once', () => {
    const registry = createCommandRegistry();
    const names = registry.list().map((command) => command.name);
    // The original shell commands stay first and in order; the simulated Linux
    // command set is appended after them.
    expect(names.slice(0, 7)).toEqual(['help', 'date', 'time', 'clear', 'whoami', 'about', 'history']);
    expect(registry.resolve('?')?.name).toBe('help');
    expect(registry.resolve('cls')?.name).toBe('clear');
    expect(registry.size).toBe(names.length);
    expect(new Set(names).size).toBe(names.length);
  });

  it('does not leak duplicate commands between calls', () => {
    const first = createCommandRegistry();
    const second = createCommandRegistry();
    expect(first.size).toBe(second.size);
    expect(first.list()).not.toBe(second.list());
  });

  it('listBuiltinCommands matches the registry contents', () => {
    expect(listBuiltinCommands().map((command) => command.name)).toEqual(
      createCommandRegistry().list().map((command) => command.name),
    );
  });
});
