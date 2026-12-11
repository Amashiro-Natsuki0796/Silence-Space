/**
 * Command registry factory.
 *
 * `createCommandRegistry()` returns a fully wired registry: every command is
 * registered once, and `help`/`man` are bound to the registry itself so their
 * output always matches reality. The shell (main.ts) only needs this factory,
 * the parser and a repository.
 */

import { CommandRegistry } from '../CommandParser.ts';
import type { Command } from './Command.ts';
import { aboutCommand } from './about.ts';
import { catCommand } from './cat.ts';
import { cdCommand } from './cd.ts';
import { clearCommand } from './clear.ts';
import { dateCommand } from './date.ts';
import { dfCommand } from './df.ts';
import { echoCommand } from './echo.ts';
import { exitCommand } from './exit.ts';
import { fileCommand } from './file.ts';
import { freeCommand } from './free.ts';
import { grepCommand } from './grep.ts';
import { headCommand } from './head.ts';
import { createHelpCommand } from './help.ts';
import { historyCommand } from './history.ts';
import { logCommand } from './log.ts';
import { poweroffCommand, rebootCommand } from './power.ts';
import { lsCommand } from './ls.ts';
import { createManCommand } from './man.ts';
import { motdCommand } from './motd.ts';
import { neofetchCommand } from './neofetch.ts';
import { psCommand } from './ps.ts';
import { pwdCommand } from './pwd.ts';
import { slCommand } from './sl.ts';
import { snakeCommand } from './snake.ts';
import { sudoCommand } from './sudo.ts';
import { tailCommand } from './tail.ts';
import { timeCommand } from './time.ts';
import { topCommand } from './top.ts';
import { treeCommand } from './tree.ts';
import { unameCommand } from './uname.ts';
import { uptimeCommand } from './uptime.ts';
import { whoamiCommand } from './whoami.ts';

export { CommandRegistry, COMMAND_NOT_FOUND, parseCommandLine, tokenize } from '../CommandParser.ts';
export type { Command, CommandContext, ShellIdentity, ShellSession, TerminalOutputTarget } from './Command.ts';

/** Build a registry containing every built-in command. */
export function createCommandRegistry(): CommandRegistry {
  const registry = new CommandRegistry();

  // Help is registered first so it heads the listing and can see the registry.
  registry.register(createHelpCommand(() => registry.list()));
  registry.register(dateCommand);
  registry.register(timeCommand);
  registry.register(clearCommand);
  registry.register(whoamiCommand);
  registry.register(aboutCommand);
  registry.register(historyCommand);
  registry.register(poweroffCommand);
  registry.register(rebootCommand);

  // Simulated Linux command set (21), in a browse-then-inspect order.
  registry.register(lsCommand);
  registry.register(cdCommand);
  registry.register(pwdCommand);
  registry.register(catCommand);
  registry.register(headCommand);
  registry.register(tailCommand);
  registry.register(grepCommand);
  registry.register(treeCommand);
  registry.register(fileCommand);
  registry.register(echoCommand);
  registry.register(unameCommand);
  registry.register(uptimeCommand);
  registry.register(freeCommand);
  registry.register(psCommand);
  registry.register(dfCommand);
  registry.register(neofetchCommand);
  registry.register(motdCommand);
  registry.register(slCommand);
  registry.register(sudoCommand);
  registry.register(exitCommand);

  // Interactive programs: they own the glass until the user quits.
  registry.register(logCommand);
  registry.register(topCommand);
  registry.register(snakeCommand);

  registry.register(createManCommand(() => registry.list()));

  return registry;
}

/** All built-in commands, in their canonical display order (help first). */
export function listBuiltinCommands(): readonly Command[] {
  return createCommandRegistry().list();
}

export {
  poweroffCommand,
  rebootCommand,
  aboutCommand,
  catCommand,
  cdCommand,
  clearCommand,
  dateCommand,
  dfCommand,
  echoCommand,
  exitCommand,
  fileCommand,
  freeCommand,
  grepCommand,
  headCommand,
  historyCommand,
  logCommand,
  lsCommand,
  motdCommand,
  neofetchCommand,
  psCommand,
  pwdCommand,
  slCommand,
  snakeCommand,
  sudoCommand,
  tailCommand,
  timeCommand,
  topCommand,
  treeCommand,
  unameCommand,
  uptimeCommand,
  whoamiCommand,
};
export { createHelpCommand, helpCommand } from './help.ts';
export { createManCommand } from './man.ts';
