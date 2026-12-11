/**
 * Boot sequence content.
 *
 * The strings printed while the "machine" powers up: a VT220 power-on self test,
 * then a Linux-style kernel/initrd/systemd run, then the login banner.
 *
 * Everything is simulated display data. The kernel messages are modelled on a
 * real serial console's output but contain no real host information.
 *
 * Content rules
 * ─────────────
 *  • Every line must fit the glass: the terminal renders 72 columns, so lines
 *    are kept well under that (a wrapped boot log looks obviously fake).
 *  • Timing is expressed as `delayMs` (pause before the line) and `cps`
 *    (characters per second for the typewriter), so the sequence can be paced
 *    like real hardware — instant bursts for POST, slower streaming for kernel
 *    output.
 */

import type { TerminalStyle } from '../terminal/types.ts';

export interface BootLine {
  text: string;
  style?: TerminalStyle;
  /** Pause before this line starts, in milliseconds. */
  delayMs?: number;
  /** Typewriter speed override for this line. */
  cps?: number;
  /** When true the line appears instantly (used for dense kernel output). */
  instant?: boolean;
}

/**
 * VT220 power-on self test.
 *
 * Real hardware counts through memory in a fraction of a second; here the lines
 * are short, bright, and paced quickly so it reads as firmware rather than prose.
 */
export const POST_LINES: readonly BootLine[] = [
  { text: ' ', delayMs: 100, instant: true },
  { text: 'VT220 SERIAL TERMINAL', style: 'bright', cps: 1600 },
  { text: 'ROM V2.3  (C) 1983 DIGITAL', style: 'dim', cps: 1600 },
  { text: ' ', instant: true },
  { text: 'SELF TEST...', delayMs: 160, cps: 900 },
  { text: '  CPU  Z80A @ 4MHz ..... OK', delayMs: 180, instant: true },
  { text: '  RAM  512K BASE ....... OK', delayMs: 140, instant: true },
  { text: '  RAM  512K EXPANSION .. OK', delayMs: 140, instant: true },
  { text: '  NVR  CONFIG CHECKSUM . OK', delayMs: 120, instant: true },
  { text: '  ROM  CHECKSUM 0x8F2A . OK', delayMs: 120, instant: true },
  { text: '  KEYBOARD ............. OK', delayMs: 160, instant: true },
  { text: '  VIDEO  AMBER P1 ...... OK', delayMs: 180, instant: true },
  { text: '  SERIAL 8250 LOOPBACK . OK', delayMs: 160, instant: true },
  { text: ' ', instant: true },
  { text: 'MEMORY TEST', delayMs: 200, cps: 1200 },
  { text: '  0K    256K   512K   768K   1024K', delayMs: 220, instant: true },
  { text: '  ....  ....   ....   ....   ....', delayMs: 300, instant: true },
  { text: '  1024K OK', delayMs: 180, instant: true },
  { text: ' ', instant: true },
  { text: 'DEVICE SCAN', delayMs: 180, cps: 1200 },
  { text: '  ttyS0  serial console  9600 8N1', delayMs: 160, instant: true },
  { text: '  ttyS1  serial aux      unused', delayMs: 120, instant: true },
  { text: '  vda1   block device    2.0 GiB', delayMs: 120, instant: true },
  { text: ' ', instant: true },
  { text: 'BOOT DEVICE: ttyS0', delayMs: 200, cps: 700 },
  { text: 'READING BOOT SECTOR...', delayMs: 240, cps: 800 },
  { text: 'LOADING KERNEL...', delayMs: 320, cps: 600 },
  { text: ' ', instant: true },
];

/**
 * Linux boot: kernel ring buffer, then systemd-ish unit startup, then the getty.
 *
 * `[    0.000000]` style timestamps are generated at print time so they look
 * like a real dmesg rather than a fixed string.
 */
export interface KernelLine {
  /** Seconds to display inside the brackets. */
  at: number;
  text: string;
  style?: TerminalStyle;
}

export const KERNEL_LINES: readonly KernelLine[] = [
  { at: 0.0, text: 'Linux version 6.6.32-vt220', style: 'normal' },
  { at: 0.0, text: 'Command line: console=ttyS0 quiet', style: 'dim' },
  { at: 0.000087, text: 'x86/fpu: x87 FPU on chip', style: 'dim' },
  { at: 0.000221, text: 'BIOS-provided RAM map:', style: 'dim' },
  { at: 0.000402, text: '  00000000-0009fbff : System RAM', style: 'dim' },
  { at: 0.000611, text: '  00100000-001fffff : System RAM', style: 'dim' },
  { at: 0.001108, text: 'Zone ranges: DMA32 [0x100000]', style: 'dim' },
  { at: 0.041112, text: 'Memory: 495644K/524288K free', style: 'dim' },
  { at: 0.062887, text: 'PID hash table entries: 4096', style: 'dim' },
  { at: 0.081004, text: 'Dentry cache hash table: 131072', style: 'dim' },
  { at: 0.096551, text: 'Inode-cache hash table: 65536', style: 'dim' },
  { at: 0.120884, text: 'Serial: 8250/16550 driver up', style: 'dim' },
  { at: 0.141203, text: 'ttyS0 at I/O 0x3f8 (irq = 4)', style: 'dim' },
  { at: 0.168442, text: 'printk: console [ttyS0] enabled', style: 'normal' },
  { at: 0.208337, text: 'ACPI: Core revision 20230628', style: 'dim' },
  { at: 0.244019, text: 'clocksource: tsc-early: mask', style: 'dim' },
  { at: 0.289144, text: 'smpboot: CPU0: VTLinux (fam: 06)', style: 'dim' },
  { at: 0.331870, text: 'devtmpfs: initialized', style: 'dim' },
  { at: 0.362115, text: 'workingset: timestamp_bits=46', style: 'dim' },
  { at: 0.412311, text: 'vt220-fb: amber phosphor up', style: 'normal' },
  { at: 0.412902, text: 'vt220-fb: cell 14x21, 52x26', style: 'dim' },
  { at: 0.438117, text: 'Console: switching to colour dummy', style: 'dim' },
  { at: 0.501773, text: 'Block layer SCSI generic: ready', style: 'dim' },
  { at: 0.548002, text: 'io scheduler mq-deadline registered', style: 'dim' },
  { at: 0.598441, text: 'vda: vda1 vda2', style: 'normal' },
  { at: 0.688112, text: 'EXT4-fs (vda1): mounted rw', style: 'dim' },
  { at: 0.741009, text: 'systemd[1]: systemd 255 running', style: 'dim' },
  { at: 0.812337, text: 'systemd[1]: arch x86-64', style: 'dim' },
  { at: 0.901442, text: 'systemd[1]: Hostname set to Github', style: 'dim' },
  { at: 1.004773, text: 'systemd[1]: Created slice system.slice', style: 'dim' },
  { at: 1.108002, text: 'systemd[1]: dev-disk.device found', style: 'dim' },
  { at: 1.208844, text: 'systemd[1]: local-fs.target', style: 'normal' },
  { at: 1.312004, text: 'systemd[1]: systemd-journald.service', style: 'dim' },
  { at: 1.402119, text: 'systemd[1]: journald started', style: 'normal' },
  { at: 1.488771, text: 'systemd[1]: systemd-udevd.service', style: 'dim' },
  { at: 1.552003, text: 'systemd[1]: udevd started', style: 'dim' },
  { at: 1.618770, text: 'systemd[1]: basic.target', style: 'dim' },
  { at: 1.702441, text: 'systemd[1]: system-getty.slice', style: 'dim' },
  { at: 1.812004, text: 'systemd[1]: starting getty', style: 'normal' },
  { at: 1.908337, text: 'systemd[1]: getty@ttyS0.service', style: 'dim' },
  { at: 2.004119, text: 'systemd[1]: getty@ttyS0 up', style: 'normal' },
  { at: 2.110442, text: 'systemd[1]: multi-user.target', style: 'normal' },
  { at: 2.288019, text: 'systemd[1]: sysinit.target done', style: 'dim' },
  { at: 2.611730, text: 'systemd[1]: boot complete', style: 'bright' },
  { at: 2.688001, text: 'systemd[1]: Reached target login', style: 'dim' },
  { at: 2.741882, text: 'systemd[1]: Reached target sockets', style: 'dim' },
  { at: 2.802119, text: 'systemd[1]: Reached target timers', style: 'dim' },
  { at: 2.861004, text: 'systemd[1]: Reached target paths', style: 'dim' },
  { at: 2.902773, text: 'systemd[1]: Reached target slices', style: 'dim' },
  { at: 2.941228, text: 'systemd[1]: session-1.scope', style: 'dim' },
  { at: 2.988441, text: 'systemd[1]: Started Session 1 of A', style: 'normal' },
  { at: 3.024119, text: 'systemd-logind: New session 1', style: 'dim' },
  { at: 3.068002, text: 'systemd-logind: seat seat0', style: 'dim' },
  { at: 3.104773, text: 'agetty: ttyS0 9600 baud', style: 'dim' },
  { at: 3.148221, text: 'agetty: waiting for login', style: 'dim' },
  { at: 3.192004, text: 'login: session opened for A', style: 'normal' },
  { at: 3.241882, text: 'bash: reading /etc/profile', style: 'dim' },
  { at: 3.288441, text: 'bash: reading ~/.profile', style: 'dim' },
  { at: 3.334119, text: 'bash: reading ~/.bashrc', style: 'dim' },
  { at: 3.381004, text: 'bash: TERM=vt220 EDITOR=vi', style: 'dim' },
  { at: 3.428773, text: 'bash: alias ll=ls -l', style: 'dim' },
  { at: 3.471882, text: 'bash: shell ready for input', style: 'bright' },
];

/** Pause between kernel lines (they stream fast on real hardware). */
export const KERNEL_LINE_DELAY_MS = 55;

/**
 * Login banner, printed once boot completes.
 *
 * The auto-login means the user never types a password: the sequence ends with a
 * `login:` prompt, the username appearing by itself, and a shell prompt.
 */
export interface LoginLine extends BootLine {}

export const LOGIN_LINES: readonly LoginLine[] = [
  { text: ' ', instant: true },
  { text: 'VTLinux 1.0 (amber)', style: 'dim', delayMs: 220, cps: 900 },
  { text: ' ', instant: true },
  { text: 'Github login: A', delayMs: 420, cps: 420 },
  { text: 'Password: ', delayMs: 380, cps: 900 },
  { text: ' ', delayMs: 160, instant: true },
];

/** Message of the day printed after a successful login. */
export const LOGIN_MOTD: readonly LoginLine[] = [
  { text: 'Last login: today on ttyS0', style: 'dim', delayMs: 120, cps: 900 },
  { text: ' ', instant: true },
  { text: 'Welcome to VTLinux 1.0 (amber)', style: 'bright', delayMs: 120, cps: 900 },
  { text: ' ', instant: true },
  { text: ' System information as of boot:', style: 'dim', instant: true },
  { text: '   Host ....... Github', style: 'dim', instant: true },
  { text: '   Kernel ..... 6.6.32-vt220', style: 'dim', instant: true },
  { text: '   Shell ...... bash 5.2.15', style: 'dim', instant: true },
  { text: '   Terminal ... VT220 52x26', style: 'dim', instant: true },
  { text: ' ', instant: true },
  { text: ' Try these:', style: 'dim', instant: true },
  { text: '   help       list all commands', style: 'normal', instant: true },
  { text: '   neofetch   system summary', style: 'normal', instant: true },
  { text: '   ls  cd  cat  grep  tree', style: 'normal', instant: true },
  { text: ' ', instant: true },
  { text: ' Interactive:', style: 'dim', instant: true },
  { text: '   log        live activity stream', style: 'normal', instant: true },
  { text: '   top        system monitor', style: 'normal', instant: true },
  { text: '   snake      play a game', style: 'normal', instant: true },
  { text: '   (Ctrl+C stops any program)', style: 'dim', instant: true },
  { text: ' ', instant: true },
  { text: ' Power:', style: 'dim', instant: true },
  { text: '   poweroff   shut down', style: 'normal', instant: true },
  { text: '   reboot     restart', style: 'normal', instant: true },
  { text: ' ', instant: true },
  { text: ' Simulated shell, no backend.', style: 'dim', instant: true },
  { text: ' ', instant: true },
];

/** Format a kernel timestamp the way dmesg does: `[    1.208844]`. */
export function formatKernelStamp(seconds: number): string {
  const value = seconds.toFixed(6);
  return `[${value.padStart(12, ' ')}]`;
}
