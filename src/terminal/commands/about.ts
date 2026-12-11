/**
 * `about` — describe the terminal device and this demo.
 *
 * Every value is a fixed display string describing the simulated front-end
 * shell. No real GitHub account data is read, fetched or claimed.
 */

import { LOGIN_IDENTITY } from '../../data/LoginEvent.ts';
import type { Command, CommandContext } from './Command.ts';
import { line, lines } from './format.ts';
import type { CommandResult } from '../types.ts';

/** Displayed build label (kept as a fixed string; not read from a build step). */
const BUILD_LABEL = '1.0.0';

export const aboutCommand: Command = {
  name: 'about',
  description: 'Show terminal and device information',
  usage: 'about',
  execute(_context: CommandContext): CommandResult {
    // Kept short so every line survives the 28-column glass without wrapping.
    return {
      lines: lines(
        line('VT220 CRT TERMINAL', 'bright'),
        line('--------------------------', 'dim'),
        line(`device    ${LOGIN_IDENTITY.device}`),
        line(`user      ${LOGIN_IDENTITY.user}`),
        line('terminal  VT220'),
        line('renderer  Three.js / WebGL'),
        line('shell     simulated (no backend)'),
        line(`build     ${BUILD_LABEL}`),
        line(''),
        line('Minecraft sunset scene', 'dim'),
        line('with a live CRT terminal.', 'dim'),
      ),
    };
  },
};
