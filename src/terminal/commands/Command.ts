/**
 * Command model shared by every shell command module.
 */

import type { LoginEventRepository } from '../../data/LoginEventRepository.ts';
import type { VfsDirectory } from '../../data/vfs.ts';
import type { CommandResult, PrintOptions, TerminalLine } from '../types.ts';

/**
 * Minimal output surface a command may use. TerminalEmulator satisfies this
 * structurally, so commands can be unit-tested with a tiny fake.
 */
export interface TerminalOutputTarget {
  readonly columnCount: number;
  print(payload: string | TerminalLine | TerminalLine[], options?: PrintOptions): void;
  printStatic(payload: string | TerminalLine | TerminalLine[]): void;
  clear(): void;
}

export interface ShellIdentity {
  device: string;
  user: string;
  host: string;
}

/**
 * Mutable shell session state.
 *
 * Commands may read it freely; only `cd`-style commands write to it. The prompt
 * is derived from this state, so changing directory visibly moves the prompt.
 */
export interface ShellSession {
  /** Absolute current working directory, e.g. `/home/A`. */
  cwd: string;
  /** The simulated file tree this session walks. */
  readonly root: VfsDirectory;
  /** Absolute path of the user's home directory. */
  readonly home: string;
  /** Milliseconds since the page started, used by `uptime`. */
  uptimeMs(): number;
}

export interface CommandContext {
  /** Whitespace-split arguments, excluding the command name itself. */
  readonly args: readonly string[];
  /** The raw line the user submitted. */
  readonly raw: string;
  /** Current local time; injected so it can be faked in tests. */
  now(): Date;
  /** Data source for `history`. */
  readonly repository: LoginEventRepository;
  /** Fixed device/user identity. */
  readonly identity: ShellIdentity;
  /** Mutable shell session (cwd, file tree, uptime). */
  readonly session: ShellSession;
  /** Output target (rarely needed: most commands just return lines). */
  readonly output: TerminalOutputTarget;
  /**
   * Host power controls, when the command is allowed to use them.
   *
   * `poweroff`/`reboot` are the only commands that act on the machine rather than
   * on the screen, so they need this narrow channel to the app. Absent in unit
   * tests, which is why the commands degrade to an honest error instead of
   * pretending the machine shut down.
   */
  readonly system?: TerminalSystemControls;
}

/** The host actions a command may request. */
export interface TerminalSystemControls {
  /** False while the machine is off or still booting. */
  canPowerOff(): boolean;
}

export interface Command {
  readonly name: string;
  readonly aliases?: readonly string[];
  /** One-line description shown by `help`. */
  readonly description: string;
  /** Optional usage hint, e.g. "history". */
  readonly usage?: string;
  execute(context: CommandContext): CommandResult | Promise<CommandResult>;
}
