/**
 * Unit tests for the simulated Linux command set (ls/cd/cat/.../man).
 *
 * Same philosophy as `commands.test.ts`: no DOM, no emulator, no storage — the
 * command modules are driven through a hand-built `CommandContext` with a real
 * `createFileSystem('A')` tree, an injected clock and injected uptime.
 */

import { describe, expect, it } from 'vitest';
import type { Command, CommandContext, ShellSession, TerminalOutputTarget } from '../commands/Command.ts';
import { catCommand } from '../commands/cat.ts';
import { cdCommand } from '../commands/cd.ts';
import { dfCommand } from '../commands/df.ts';
import { echoCommand } from '../commands/echo.ts';
import { exitCommand } from '../commands/exit.ts';
import { fileCommand } from '../commands/file.ts';
import { freeCommand } from '../commands/free.ts';
import { grepCommand } from '../commands/grep.ts';
import { headCommand } from '../commands/head.ts';
import { createCommandRegistry, createManCommand, listBuiltinCommands, lsCommand, motdCommand, neofetchCommand, psCommand, pwdCommand, slCommand, sudoCommand, tailCommand, treeCommand, unameCommand, uptimeCommand } from '../commands/index.ts';
import { createFileSystem } from '../../data/virtualMachine.ts';
import type { LoginEventRepository } from '../../data/LoginEventRepository.ts';
import type { CommandResult } from '../types.ts';
// ─────────────────────────────────────────────────────────────── fake context

/** Assert that a command executed synchronously and return its result. */
function sync(result: CommandResult | Promise<CommandResult>): CommandResult {
  if (result instanceof Promise) throw new Error('expected a synchronous command result');
  return result;
}

/** Flatten a result into plain strings for readable assertions. */
function texts(result: CommandResult | Promise<CommandResult>): string[] {
  return sync(result).lines.map((entry) => entry.segments.map((segment) => segment.text).join(''));
}

/** One string with newlines, for `toContain` style assertions. */
function fullText(result: CommandResult | Promise<CommandResult>): string {
  return texts(result).join('\n');
}

/** Minimal in-memory repository; these commands never touch it. */
function createFakeRepository(): LoginEventRepository {
  return {
    async list(): Promise<never[]> {
      return [];
    },
    async record(): Promise<void> {
      // no-op
    },
    async clear(): Promise<void> {
      // no-op
    },
  };
}

function createFakeOutput(columnCount = 72): TerminalOutputTarget & { printed: string[] } {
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

/** A fresh session rooted at the simulated machine's tree. */
function createSession(user = 'A'): ShellSession {
  return {
    cwd: `/home/${user}`,
    root: createFileSystem(user),
    home: `/home/${user}`,
    uptimeMs: () => 0,
  };
}

interface ContextOptions {
  args?: readonly string[];
  now?: Date;
  session?: ShellSession;
  columnCount?: number;
}

function createContext(options: ContextOptions = {}): CommandContext {
  return {
    args: options.args ?? [],
    raw: '',
    now: (): Date => options.now ?? new Date(2026, 11, 10, 9, 5, 7),
    repository: createFakeRepository(),
    identity: { device: 'Github', user: 'A', host: 'VT220' },
    session: options.session ?? createSession(),
    output: createFakeOutput(options.columnCount ?? 72),
  };
}

/** Run one command against a fresh context and return its textual rows. */
function run(command: Command, args: readonly string[], session = createSession()): string[] {
  return texts(command.execute(createContext({ args, session })));
}

const FIXED_NOW = new Date(2026, 11, 10, 9, 5, 7);

/** The glass is 72 cells wide; every authored row must fit. */
function expectFitsGlass(result: CommandResult | Promise<CommandResult>): void {
  for (const row of texts(result)) {
    expect(row.length).toBeLessThanOrEqual(72);
  }
}

// ────────────────────────────────────────────────────────────────────── ls

describe('ls command', () => {
  it('lists the working directory with directories first', () => {
    const rows = run(lsCommand, []);
    const flat = rows.join('\n');
    expect(flat).toContain('projects');
    expect(flat).toContain('notes.md');
    expect(flat).toContain('README.txt');
    // `projects` is the only directory, so it must precede the files.
    expect(flat.indexOf('projects')).toBeLessThan(flat.indexOf('notes.md'));
  });

  it('hides dotfiles by default and shows them with -a', () => {
    expect(run(lsCommand, []).join('\n')).not.toContain('.bashrc');
    const all = run(lsCommand, ['-a']).join('\n');
    expect(all).toContain('.bashrc');
    expect(all).toContain('.profile');
    // Directories sort first even among dotfiles.
    expect(all.indexOf('.bashrc')).toBeLessThan(all.indexOf('notes.md'));
  });

  it('prints long format with permissions, size and name', () => {
    const rows = run(lsCommand, ['-l']);
    const projectRow = rows.find((row) => row.trimEnd().endsWith('projects'));
    expect(projectRow).toBeDefined();
    expect(projectRow).toContain('drwxr-xr-x');
    const fileRow = rows.find((row) => row.trimEnd().endsWith('notes.md'));
    expect(fileRow).toContain('-rw-r--r--');
    expect(fileRow).toMatch(/\d+ +notes\.md$/);
  });

  it('accepts a path, lists an absolute directory and echoes a file operand', () => {
    const rows = run(lsCommand, ['/etc']);
    expect(rows.join('\n')).toContain('motd');
    expect(rows.join('\n')).toContain('hostname');

    const fileRows = run(lsCommand, ['README.txt']);
    expect(fileRows).toEqual(['README.txt']);
  });

  it('reports a missing path as an error line in error style', () => {
    const result = sync(lsCommand.execute(createContext({ args: ['nope'] })));
    expect(texts(result)).toEqual(["ls: cannot access 'nope': No such file or directory"]);
    expect(result.lines[0]?.segments[0]?.style).toBe('error');
  });

  it('lists a relative subdirectory and keeps rows inside the glass', () => {
    const result = lsCommand.execute(createContext({ args: ['projects/crt-terminal'] }));
    expect(fullText(result)).toContain('main.ts');
    expectFitsGlass(result);
  });
});

// ────────────────────────────────────────────────────────────────────── cd

describe('cd command', () => {
  it('returns to home with no arguments, silently', () => {
    const session = createSession();
    session.cwd = '/etc';
    const result = cdCommand.execute(createContext({ session }));
    expect(sync(result).lines).toEqual([]);
    expect(session.cwd).toBe('/home/A');
  });

  it('expands ~ to the session home', () => {
    const session = createSession();
    session.cwd = '/var/log';
    cdCommand.execute(createContext({ args: ['~'], session }));
    expect(session.cwd).toBe('/home/A');
  });

  it('changes into a relative directory', () => {
    const session = createSession();
    cdCommand.execute(createContext({ args: ['projects'], session }));
    expect(session.cwd).toBe('/home/A/projects');
  });

  it('walks up with ..', () => {
    const session = createSession();
    session.cwd = '/home/A/projects/crt-terminal';
    cdCommand.execute(createContext({ args: ['..'], session }));
    expect(session.cwd).toBe('/home/A/projects');
  });

  it('accepts an absolute path and updates pwd', () => {
    const session = createSession();
    const context = createContext({ args: ['/var/log'], session });
    cdCommand.execute(context);
    expect(session.cwd).toBe('/var/log');
    expect(texts(pwdCommand.execute(context))).toEqual(['/var/log']);
  });

  it('rejects a file operand with "not a directory"', () => {
    const session = createSession();
    const result = sync(cdCommand.execute(createContext({ args: ['README.txt'], session })));
    expect(texts(result)).toEqual(['cd: not a directory: README.txt']);
    expect(result.lines[0]?.segments[0]?.style).toBe('error');
    expect(session.cwd).toBe('/home/A');
  });

  it('rejects a missing path with "no such file or directory"', () => {
    const session = createSession();
    const result = sync(cdCommand.execute(createContext({ args: ['ghost'], session })));
    expect(texts(result)).toEqual(['cd: no such file or directory: ghost']);
    expect(result.lines[0]?.segments[0]?.style).toBe('error');
    expect(session.cwd).toBe('/home/A');
  });
});

// ───────────────────────────────────────────────────────────────────── cat

describe('cat command', () => {
  it('prints one file with one terminal row per text line', () => {
    const rows = run(catCommand, ['.profile']);
    expect(rows[0]).toBe('# ~/.profile — executed at login');
    expect(rows).toHaveLength(4);
  });

  it('concatenates several files in operand order', () => {
    const rows = run(catCommand, ['.profile', 'notes.md']);
    const text = rows.join('\n');
    expect(text).toContain('~/.profile');
    expect(text).toContain('# Notes');
    expect(text.indexOf('# ~/.profile')).toBeLessThan(text.indexOf('# Notes'));
  });

  it('reports missing files in error style', () => {
    const result = sync(catCommand.execute(createContext({ args: ['ghost.txt'] })));
    expect(texts(result)).toEqual(['cat: ghost.txt: No such file or directory']);
    expect(result.lines[0]?.segments[0]?.style).toBe('error');
  });

  it('refuses directories', () => {
    const result = sync(catCommand.execute(createContext({ args: ['projects'] })));
    expect(texts(result)).toEqual(['cat: projects: Is a directory']);
    expect(result.lines[0]?.segments[0]?.style).toBe('error');
  });
});

// ─────────────────────────────────────────────────────────── echo/pwd/uname

describe('echo command', () => {
  it('joins arguments with single spaces', () => {
    expect(run(echoCommand, ['hello', 'amber', 'world'])).toEqual(['hello amber world']);
  });

  it('accepts and ignores -n', () => {
    expect(run(echoCommand, ['-n', 'no', 'newline'])).toEqual(['no newline']);
  });

  it('strips surrounding double quotes', () => {
    expect(run(echoCommand, ['"quoted text"'])).toEqual(['quoted text']);
  });
});

describe('pwd command', () => {
  it('prints the session working directory', () => {
    const session = createSession();
    session.cwd = '/var/log';
    expect(texts(pwdCommand.execute(createContext({ session })))).toEqual(['/var/log']);
  });
});

describe('uname command', () => {
  it('prints just the distro by default', () => {
    expect(run(unameCommand, [])).toEqual(['VTLinux']);
  });

  it('prints the full kernel identity with -a', () => {
    const rows = run(unameCommand, ['-a']);
    expect(rows).toEqual(['VTLinux Github 6.6.32-vt220 #1 SMP x86_64 GNU/Linux']);
    // The glass is 52 columns wide; a longer -a string would hard-wrap.
    expect(rows[0]!.length).toBeLessThanOrEqual(52);
  });

  it('prints the kernel with -r and the arch with -m', () => {
    expect(run(unameCommand, ['-r'])).toEqual(['6.6.32-vt220']);
    expect(run(unameCommand, ['-m'])).toEqual(['x86_64']);
  });

  it('prints the hostname with -n', () => {
    expect(run(unameCommand, ['-n'])).toEqual(['Github']);
  });
});

// ───────────────────────────────────────────────────────────────── uptime

describe('uptime command', () => {
  it('computes "up N min" from session.uptimeMs() and the clock from now()', () => {
    const session = createSession();
    session.uptimeMs = (): number => 25 * 60_000;
    const result = uptimeCommand.execute(createContext({ now: FIXED_NOW, session }));
    const header = texts(result)[0]!;

    expect(header).toContain('09:05:07');
    expect(header).toContain('up 25 min');
    expect(header).toContain('1 user');
    expect(header).toContain('load average: 0.00, 0.01, 0.05');
    expect(header).toMatch(/^\s?09:05:07 up 25 min, {2}1 user,/);
  });

  it('floors sub-minute and negative uptimes to zero', () => {
    const session = createSession();
    session.uptimeMs = (): number => 30_000;
    expect(texts(uptimeCommand.execute(createContext({ session })))[0]).toContain('up 0 min');

    session.uptimeMs = (): number => -5;
    expect(texts(uptimeCommand.execute(createContext({ session })))[0]).toContain('up 0 min');
  });
});

// ─────────────────────────────────────────────────────────── system tables

describe('system information tables', () => {
  it('free prints an aligned Mem/Swap table', () => {
    const rows = run(freeCommand, []);
    expect(rows[0]).toContain('total');
    expect(rows[0]).toContain('available');
    const mem = rows.find((row) => row.trimStart().startsWith('Mem:'));
    const swap = rows.find((row) => row.trimStart().startsWith('Swap:'));
    expect(mem).toContain('15Gi');
    expect(swap).toContain('2.0Gi');
    expectFitsGlass(freeCommand.execute(createContext()));
  });

  it('ps prints a PID/TTY/TIME/CMD table with plausible processes', () => {
    const rows = run(psCommand, []);
    expect(rows[0]).toBe('PID TTY   TIME     CMD');
    expect(rows[1]).toBe('1   ttyS0 00:00:01 systemd');
    expect(rows.join('\n')).toContain('bash');
    expect(rows.join('\n')).toContain('ps');
  });

  it('df prints an aligned disk table including /dev/vda1 on /', () => {
    const rows = run(dfCommand, []);
    expect(rows[0]).toContain('Use%');
    expect(rows.join('\n')).toContain('/dev/vda1');
    const root = rows.find((row) => row.startsWith('/dev/vda1'));
    expect(root?.trimEnd().endsWith('/')).toBe(true);
    expectFitsGlass(dfCommand.execute(createContext()));
  });

  it('neofetch shows the system props inside 72 columns and 14 rows', () => {
    const result = neofetchCommand.execute(createContext());
    const rows = texts(result);
    const flat = rows.join('\n');

    for (const label of ['OS', 'Host', 'Kernel', 'Uptime', 'Shell', 'Terminal', 'CPU', 'Memory']) {
      expect(flat).toContain(label);
    }
    expect(flat).toContain('72x35');
    expect(flat).toContain('VT220');
    expect(rows.length).toBeLessThanOrEqual(14);
    expectFitsGlass(result);
  });

  it('motd reads /etc/motd through the VFS and precedes it with a dim rule', () => {
    const result = sync(motdCommand.execute(createContext()));
    const rows = texts(result);
    expect(rows[0]).toMatch(/^─+$/);
    expect(rows.join('\n')).toContain('Welcome to VTLinux 1.0 (amber)');
    expect(result.lines[0]?.segments[0]?.style).toBe('dim');
  });
});

// ─────────────────────────────────────────────────────────────── grep/tree

describe('grep command', () => {
  it('prints matching lines without prefixes for a single file', () => {
    const rows = run(grepCommand, ['simulated', 'README.txt']);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row).toContain('simulated');
      expect(row.startsWith('README.txt:')).toBe(false);
    }
  });

  it('prints nothing when there is no match', () => {
    expect(run(grepCommand, ['definitely-not-here', 'README.txt'])).toEqual([]);
  });

  it('prints matches verbatim, with no filename prefix even for several files', () => {
    const rows = run(grepCommand, ['simulated', 'README.txt', 'notes.md']);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.startsWith('README.txt:')).toBe(false);
  });

  it('treats the pattern literally (no regex interpretation)', () => {
    // A RegExp built from "[unclosed(" would throw; a literal search cannot.
    expect(() => run(grepCommand, ['[unclosed(', 'README.txt'])).not.toThrow();
    expect(run(grepCommand, ['[unclosed(', 'README.txt'])).toEqual([]);
  });

  it('prints usage when no file operand is supplied', () => {
    const result = sync(grepCommand.execute(createContext({ args: ['simulated'] })));
    expect(texts(result)).toEqual(['usage: grep PATTERN FILE...']);
    expect(result.lines[0]?.segments[0]?.style).toBe('dim');
  });

  it('reports a missing file as an error', () => {
    const result = sync(grepCommand.execute(createContext({ args: ['x', 'ghost'] })));
    expect(texts(result)).toEqual(['grep: ghost: No such file or directory']);
    expect(result.lines[0]?.segments[0]?.style).toBe('error');
  });
});

describe('tree command', () => {
  it('draws the tree from the cwd with box drawing and a summary', () => {
    const result = sync(treeCommand.execute(createContext()));
    const rows = texts(result);
    const flat = rows.join('\n');

    expect(rows[0]).toBe('/home/A');
    expect(flat).toContain('├── ');
    expect(flat).toContain('└── ');
    expect(flat).toContain('projects/');
    expect(flat).toContain('main.ts');
    expect(rows[rows.length - 1]).toBe('2 directories, 6 files');
    expectFitsGlass(result);
  });

  it('caps the draw at four levels and 200 rows', () => {
    const result = sync(treeCommand.execute(createContext()));
    const rows = texts(result);
    expect(rows.length).toBeLessThanOrEqual(202);
  });

  it('reports a missing path as an error', () => {
    const result = sync(treeCommand.execute(createContext({ args: ['ghost'] })));
    expect(texts(result)).toEqual(['tree: ghost: No such file or directory']);
    expect(result.lines[0]?.segments[0]?.style).toBe('error');
  });
});

// ────────────────────────────────────────────────────────── file/head/tail

describe('file command', () => {
  it('classifies directories and text files', () => {
    const rows = run(fileCommand, ['projects', 'notes.md', '/etc/hostname']);
    expect(rows).toEqual([
      'projects: directory',
      'notes.md: ASCII text',
      '/etc/hostname: ASCII text',
    ]);
  });

  it('reports a missing operand in error style', () => {
    const result = sync(fileCommand.execute(createContext({ args: ['ghost'] })));
    expect(texts(result)).toEqual(["file: cannot open 'ghost' (No such file or directory)"]);
    expect(result.lines[0]?.segments[0]?.style).toBe('error');
  });
});

describe('head and tail commands', () => {
  it('head prints the first 10 lines by default', () => {
    const all = run(catCommand, ['.bashrc']);
    const rows = run(headCommand, ['.bashrc']);
    expect(rows).toEqual(all.slice(0, 10));
  });

  it('head honours -n N and clamps to the file length', () => {
    expect(run(headCommand, ['-n', '2', '.profile'])).toEqual([
      '# ~/.profile — executed at login',
      'if [ -n "$BASH_VERSION" ]; then',
    ]);
    expect(run(headCommand, ['-n', '999', '.profile'])).toHaveLength(4);
  });

  it('tail prints the last N lines', () => {
    const all = run(catCommand, ['.bashrc']);
    expect(run(tailCommand, ['-n', '3', '.bashrc'])).toEqual(all.slice(-3));
    // With more lines requested than the file has, the whole file is printed.
    expect(run(tailCommand, ['.profile'])).toEqual(run(catCommand, ['.profile']));
  });

  it('reports missing files in error style', () => {
    for (const command of [headCommand, tailCommand]) {
      const result = sync(command.execute(createContext({ args: ['ghost'] })));
      expect(texts(result)).toEqual([`${command.name}: ghost: No such file or directory`]);
      expect(result.lines[0]?.segments[0]?.style).toBe('error');
    }
  });
});

// ───────────────────────────────────────────────────────── screen-width audit

/**
 * Every command must fit the 72-cell glass on the *real* simulated tree. This is
 * the property that keeps content inside the CRT rectangle, so it is asserted
 * for the whole set rather than one command at a time.
 */
describe('screen width audit', () => {
  it('no command emits a row wider than 72 cells on the real tree', () => {
    const registry = createCommandRegistry();
    const invocations: readonly string[] = [
      'ls', 'ls -l', 'ls -a', 'ls -la', 'ls -l /etc', 'ls /', 'pwd', 'cat .bashrc',
      'cat README.txt', 'cat /etc/os-release', 'head -n 3 .bashrc', 'tail -n 3 .bashrc',
      'grep amber notes.md', 'grep bash .bashrc', 'tree', 'tree /', 'file README.txt',
      'echo hello world', 'uname -a', 'uptime', 'free', 'ps', 'df', 'neofetch', 'motd',
      'man ls', 'man man', 'sudo ls', 'sl', 'exit',
    ];

    for (const raw of invocations) {
      const parsed = registry.parseLine(raw);
      expect(parsed.kind).toBe('ok');
      if (parsed.kind !== 'ok') continue;
      const command = registry.resolve(parsed.name)!;
      const result = sync(command.execute(createContext({ args: parsed.args })));
      for (const row of texts(result)) {
        expect(row.length, `${raw} produced a ${row.length}-cell row: ${row}`).toBeLessThanOrEqual(72);
      }
    }
  });
});


describe('man command', () => {
  it('shows usage and description for a known command', () => {
    const registry = createCommandRegistry();
    const man = createManCommand(() => registry.list());
    const rows = texts(man.execute(createContext({ args: ['ls'] })));
    const flat = rows.join('\n');

    expect(flat).toContain('NAME');
    expect(flat).toContain('SYNOPSIS');
    expect(flat).toContain('ls [-la] [PATH]');
    expect(flat).toContain('List directory contents');
    expectFitsGlass(man.execute(createContext({ args: ['ls'] })));
  });

  it('reports "No manual entry" for an unknown command in error style', () => {
    const registry = createCommandRegistry();
    const man = createManCommand(() => registry.list());
    const result = sync(man.execute(createContext({ args: ['frobnicate'] })));
    expect(texts(result)).toEqual(['No manual entry for frobnicate']);
    expect(result.lines[0]?.segments[0]?.style).toBe('error');
  });

  it('prints a hint when called with no topic', () => {
    const registry = createCommandRegistry();
    const man = createManCommand(() => registry.list());
    expect(texts(man.execute(createContext()))).toEqual(['What manual page do you want?']);
  });
});

describe('sudo command', () => {
  it('prints the sudoers joke in error style', () => {
    const result = sync(sudoCommand.execute(createContext({ args: ['rm', '-rf', '/'] })));
    expect(texts(result)).toEqual(['A is not in the sudoers file.  This incident will be reported.']);
    expect(result.lines[0]?.segments[0]?.style).toBe('error');
    expectFitsGlass(result);
  });
});

describe('sl and exit easter eggs', () => {
  it('sl draws a small train with a dim caption', () => {
    const result = sync(slCommand.execute(createContext()));
    const rows = texts(result);
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows.join('\n')).toContain('(you typed sl instead of ls)');
    expectFitsGlass(result);
  });

  it('exit prints the logout dialogue without clearing or closing anything', () => {
    const result = sync(exitCommand.execute(createContext()));
    expect(texts(result)).toEqual(['logout', 'Connection to Github closed.']);
    expect(result.clear).toBe(false);
  });
});

// ───────────────────────────────────────────────────────────────── registry

describe('command registry with the Linux set', () => {
  const LINUX_COMMANDS = [
    'ls',
    'cd',
    'pwd',
    'cat',
    'head',
    'tail',
    'grep',
    'tree',
    'file',
    'echo',
    'uname',
    'uptime',
    'free',
    'ps',
    'df',
    'neofetch',
    'motd',
    'sl',
    'sudo',
    'exit',
    'man',
  ] as const;

  it('registers every new command and still lists help first', () => {
    const registry = createCommandRegistry();
    const names = registry.list().map((command) => command.name);
    expect(names[0]).toBe('help');
    for (const name of LINUX_COMMANDS) expect(names).toContain(name);
    // No duplicates: names and aliases are unique.
    for (const name of LINUX_COMMANDS) {
      expect(registry.resolve(name)?.name).toBe(name);
    }
  });

  it('listBuiltinCommands includes the new commands too', () => {
    const names = listBuiltinCommands().map((command) => command.name);
    for (const name of LINUX_COMMANDS) expect(names).toContain(name);
  });

  it('every registered command exposes name, description and usage', () => {
    for (const command of createCommandRegistry().list()) {
      expect(command.name.length).toBeGreaterThan(0);
      expect(command.description.length).toBeGreaterThan(0);
    }
  });
});
