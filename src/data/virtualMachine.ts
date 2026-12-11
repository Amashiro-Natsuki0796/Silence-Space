/**
 * The simulated Linux machine the terminal presents.
 *
 * Everything here is display data for a front-end mock: the host is a prop, the
 * files are decorative, and nothing is read from or written to the real system.
 * Keeping it in one module means the shell state and the commands agree about
 * what this machine "is".
 */

import { directory, file, type VfsDirectory } from './vfs.ts';

/** Host/OS props for the simulated machine. */
export const VIRTUAL_MACHINE = {
  /** Kernel release string shown by `uname -a`. */
  kernel: '6.6.32-vt220',
  /** Distribution name shown by `uname`/`about`/`neofetch`. */
  distro: 'VTLinux',
  distroVersion: '1.0 (amber)',
  /** Architecture string. */
  arch: 'x86_64',
  /** Simulated boot kernel parameters. */
  cmdline: 'BOOT_IMAGE=/vmlinuz-6.6.32-vt220 root=/dev/vda1 ro quiet console=ttyS0',
  /** Serial console the CRT is pretending to be. */
  console: 'ttyS0',
  /** Uptime baseline: the machine "booted" when the page loaded. */
  bootLabel: 'up 0 min',
} as const;

/** Default home directory for the fixed user. */
export const HOME_PATH = '/home/A';

/**
 * The decorative file tree.
 *
 * Deliberately small but plausible: the user can walk it with `cd`, read it with
 * `cat`, and list it with `ls`. Content is themed around the project itself.
 */
export function createFileSystem(user: string): VfsDirectory {
  const home = `/home/${user}`;

  return directory({
    home: directory({
      [user]: directory({
        '.bashrc': file(
          [
            '# ~/.bashrc — executed by bash for non-login shells',
            'export PS1="\\u@\\h:\\w\\$ "',
            'export TERM=vt220',
            'export EDITOR=vi',
            'alias ll="ls -l"',
            'alias ..="cd .."',
            '',
            '# the amber phosphor is the whole point',
            'unset COLORTERM',
          ].join('\n'),
          'bash startup file',
        ),
        '.profile': file(
          [
            '# ~/.profile — executed at login',
            'if [ -n "$BASH_VERSION" ]; then',
            '  [ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"',
            'fi',
          ].join('\n'),
          'login profile',
        ),
        'README.txt': file(
          [
            'VT220 SERIAL TERMINAL — simulated environment',
            '',
            'This is a front-end mock. There is no backend, no network and',
            'no real filesystem: every command you run here is simulated in',
            'JavaScript inside the browser tab.',
            '',
            'Type "help" to see the available commands.',
            'Type "neofetch" for a system summary.',
            'Type "motd" to print the message of the day.',
          ].join('\n'),
          'read me first',
        ),
        'notes.md': file(
          [
            '# Notes',
            '',
            '- the monitor is painted into the scene, not modelled in 3D',
            '- the terminal texture is sized to the glass device pixels',
            '- amber #ffb52e, monochrome, no exceptions',
          ].join('\n'),
          'scratch notes',
        ),
        projects: directory({
          'crt-terminal': directory({
            'main.ts': file(
              [
                "import { CRTApp } from './app/CRTApp.ts';",
                '',
                '// boot the simulated VT220',
                'const app = new CRTApp();',
                'await app.start();',
              ].join('\n'),
              'entry point',
            ),
            'README.md': file(
              [
                '# crt-terminal',
                '',
                'A VT220 rendered onto a Minecraft sunset, with a live shell.',
              ].join('\n'),
              'project readme',
            ),
          }),
        }),
      }),
    }),
    etc: directory({
      hostname: file(`${'Github'}\n`, 'static hostname'),
      'os-release': file(
        [
          'NAME="VTLinux"',
          'VERSION="1.0 (amber)"',
          'ID=vtlinux',
          'PRETTY_NAME="VTLinux 1.0 (amber)"',
          'HOME_URL="about:blank"',
        ].join('\n'),
        'OS identification',
      ),
      motd: file(
        [
          'Welcome to VTLinux 1.0 (amber)',
          '',
          ' * Documentation:  type "help"',
          ' * This is a simulated system running entirely in your browser',
        ].join('\n'),
        'message of the day',
      ),
      shells: file('/bin/sh\n/bin/bash\n', 'valid login shells'),
      passwd: file(
        [
          'root:x:0:0:root:/root:/bin/bash',
          `${user}:x:1000:1000:${user}:${home}:/bin/bash`,
          'nobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin',
        ].join('\n'),
        'user database',
      ),
    }),
    var: directory({
      log: directory({
        'boot.log': file(
          [
            '[    0.000000] Linux version 6.6.32-vt220 (build@vtlinux)',
            '[    0.000000] Command line: console=ttyS0',
            '[    0.412311] Serial: 8250/16550 driver, 4 ports, IRQ sharing enabled',
            '[    1.208844] vt220-fb: amber phosphor, 72x35 character cells',
            '[    2.004119] systemd[1]: Reached target Basic System.',
            '[    2.611730] systemd[1]: Reached target Multi-User System.',
          ].join('\n'),
          'kernel boot log',
        ),
        'auth.log': file(
          [
            'session opened for user A by LOGIN(uid=0)',
            'session closed for user A',
          ].join('\n'),
          'authentication log',
        ),
      }),
    }),
    bin: directory({
      bash: file('<ELF binary — not readable in this demo>\n', 'Bourne Again SHell'),
      ls: file('<ELF binary — not readable in this demo>\n', 'list directory contents'),
      cat: file('<ELF binary — not readable in this demo>\n', 'concatenate files'),
    }),
  });
}
