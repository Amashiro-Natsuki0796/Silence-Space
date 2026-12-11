/**
 * `poweroff` / `reboot` — simulated system power control.
 *
 * These are the only commands that drive the machine's power state, so they need
 * a way to reach the app rather than just return text. They do it through an
 * optional `system` field on the command context.
 *
 * A real `poweroff` closes services in reverse order; the shutdown transcript
 * below mirrors that shape (stop units, unmount, sync, halt) because the point is
 * the visual ritual, not the state change.
 */

import type { Command, CommandContext } from './Command.ts';
import { line } from './format.ts';
import type { CommandResult, TerminalLine } from '../types.ts';

/** Commands that shut the machine down, in the order a real system stops them. */
const POWEROFF_SEQUENCE: readonly string[] = [
  'Stopping user session...',
  'Stopped target Multi-User System.',
  'Stopping Login Service...',
  'Stopped Getty on ttyS0.',
  'Stopped Journal Service.',
  'Unmounting /home...',
  'Unmounting /var...',
  'Unmounting /...',
  'Syncing filesystems... done.',
  'systemd-shutdown[1]: Sending SIGTERM...',
  'systemd-shutdown[1]: Powering off.',
];

/** The same ritual, but ending in a restart instead of a halt. */
const REBOOT_SEQUENCE: readonly string[] = [
  'Stopping user session...',
  'Stopped target Multi-User System.',
  'Stopping Login Service...',
  'Stopped Getty on ttyS0.',
  'Stopped Journal Service.',
  'Unmounting /home...',
  'Unmounting /var...',
  'Unmounting /...',
  'Syncing filesystems... done.',
  'systemd-shutdown[1]: Rebooting.',
];

function transcript(steps: readonly string[]): TerminalLine[] {
  return steps.map((step, index) =>
    // First line bright so the command visibly "took", the rest dim like a
    // real shutdown stream.
    line(`  ${step}`, index === 0 ? 'bright' : 'dim'),
  );
}

export const poweroffCommand: Command = {
  name: 'poweroff',
  description: 'Shut the machine down',
  usage: 'poweroff',
  execute(context: CommandContext): CommandResult {
    if (!context.system) {
      // No power control wired in (e.g. a unit test): report honestly.
      return { lines: [line('poweroff: power control unavailable', 'error')] };
    }
    if (!context.system.canPowerOff()) {
      return { lines: [line('poweroff: the machine is not running', 'error')] };
    }
    return {
      lines: transcript(POWEROFF_SEQUENCE),
      power: { action: 'poweroff' },
    };
  },
};

export const rebootCommand: Command = {
  name: 'reboot',
  description: 'Restart the machine',
  usage: 'reboot',
  execute(context: CommandContext): CommandResult {
    if (!context.system) {
      return { lines: [line('reboot: power control unavailable', 'error')] };
    }
    if (!context.system.canPowerOff()) {
      return { lines: [line('reboot: the machine is not running', 'error')] };
    }
    return {
      lines: transcript(REBOOT_SEQUENCE),
      power: { action: 'reboot' },
    };
  },
};
