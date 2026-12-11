/**
 * `sl` — the classic steam-locomotive easter egg, adapted to a line terminal.
 *
 * The real joke animates a train across the screen; this emulator is line-based
 * and cannot scroll frames, so the train is a single small ASCII drawing with a
 * dim caption that explains the typo. Everything stays inside 72 columns.
 */

import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

/** A small side-view steam locomotive with smoke trailing upward. */
const TRAIN: readonly string[] = [
  '       (  ) (  )',
  '        (    )',
  '    __________',
  '   |  ______  |__',
  '   | |      | |  |',
  '   |_|______|_|__|',
  '     o  o    o  o',
];

/** Caption shown under the art so the joke is not mistaken for a failure. */
const CAPTION = '(you typed sl instead of ls)';

export const slCommand: Command = {
  name: 'sl',
  description: 'Steam locomotive (you typed sl instead of ls)',
  usage: 'sl',
  execute(_context: CommandContext): CommandResult {
    const out: TerminalLine[] = [];
    for (const row of TRAIN) out.push(line(row, 'bright'));
    out.push(line(CAPTION, 'dim'));
    return { lines: out };
  },
};
