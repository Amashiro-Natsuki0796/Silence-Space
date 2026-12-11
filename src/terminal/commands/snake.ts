/**
 * `snake` — start the Snake game.
 *
 * Like `top` and `log`, this is a thin wrapper: it prints nothing and instead
 * returns an `InteractiveProgram` factory. The shell hands the glass over and
 * the program runs its own game loop until the player quits.
 */

import type { Command } from './Command.ts';
import type { CommandResult } from '../types.ts';
import { createSnakeProgram } from '../programs/snakeProgram.ts';

export const snakeCommand: Command = {
  name: 'snake',
  description: 'Play Snake (arrows to move, q to quit)',
  usage: 'snake',
  execute(): CommandResult {
    return { lines: [], program: () => createSnakeProgram() };
  },
};
