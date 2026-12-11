/**
 * Unit tests for the Snake interactive program.
 *
 * The program is pure closure state: no DOM, no timers, no clock. These tests
 * drive it exactly like `ProgramRunner` does — `start(screen)`, then `tick(50)`
 * or `onKey(key)` — and inspect the frames it pushes to a fake `ProgramScreen`.
 * Food placement is seeded with an LCG so every game is reproducible.
 */

import { describe, expect, it } from 'vitest';
import { createSnakeProgram } from '../programs/snakeProgram.ts';
import type {
  InteractiveProgram,
  ProgramKey,
  ProgramScreen,
} from '../programs/InteractiveProgram.ts';
import type { TerminalLine } from '../types.ts';
import { snakeCommand } from '../commands/snake.ts';
import { createCommandRegistry } from '../commands/index.ts';
import type { CommandContext } from '../commands/Command.ts';
import { createFileSystem } from '../../data/virtualMachine.ts';

const DESIGN_COLUMNS = 52;
const DESIGN_ROWS = 26;

/** A fake glass that records every frame the program draws. */
interface FakeScreen extends ProgramScreen {
  readonly frames: TerminalLine[][];
  frameCount: number;
}

function createScreen(columns = DESIGN_COLUMNS, rows = DESIGN_ROWS): FakeScreen {
  const frames: TerminalLine[][] = [];
  const screen: FakeScreen = {
    frames,
    frameCount: 0,
    setFrame(next: TerminalLine[]): void {
      // Clone so later program mutation cannot rewrite history.
      frames.push(next.map((row) => ({ segments: row.segments.map((segment) => ({ ...segment })) })));
      screen.frameCount += 1;
    },
    appendLine(): void {
      throw new Error('snake must not append scrollback');
    },
    clear(): void {
      throw new Error('snake must not clear the glass');
    },
    get columns(): number {
      return columns;
    },
    get rows(): number {
      return rows;
    },
  };
  return screen;
}

/** Flatten a frame into plain strings, one per physical row. */
function rowTexts(frame: TerminalLine[]): string[] {
  return frame.map((row) => row.segments.map((segment) => segment.text).join(''));
}

/** Last frame drawn, or fail the test when none was drawn. */
function latestFrame(screen: FakeScreen): TerminalLine[] {
  const frame = screen.frames[screen.frames.length - 1];
  if (!frame) throw new Error('program never drew a frame');
  return frame;
}

function key(name: string, ctrl = false, char: string | null = null): ProgramKey {
  return { key: name, char, ctrl };
}

/** Deterministic 32-bit LCG, the usual Numerical-Recipes constants. */
function createLcg(seed: number): () => number {
  let state = seed >>> 0;
  return (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Advance `steps` snake moves at the real cadence (140 ms per cell). */
function advance(program: InteractiveProgram, steps: number): void {
  for (let index = 0; index < steps; index += 1) program.tick?.(140);
}

/** Locate the snake head (`@`) in the latest frame. */
function findHead(frame: TerminalLine[]): { x: number; y: number } | null {
  const rows = rowTexts(frame);
  for (let y = 0; y < rows.length; y += 1) {
    const x = (rows[y] as string).indexOf('@');
    if (x >= 0) return { x, y };
  }
  return null;
}

/** Assert the frame invariants every frame must satisfy. */
function expectFrameInvariants(frame: TerminalLine[], columns: number, rows: number): void {
  expect(frame).toHaveLength(rows);
  for (const row of frame) {
    const text = row.segments.map((segment) => segment.text).join('');
    expect(text.length).toBeLessThanOrEqual(columns);
  }
}

/** Minimal context stub: `snake` only needs `lines: []` back. */
function createContext(): CommandContext {
  return {
    args: [],
    raw: 'snake',
    now: (): Date => new Date(0),
    repository: {
      async list() {
        return [];
      },
      async record() {
        return undefined;
      },
      async clear() {
        return undefined;
      },
    },
    identity: { device: 'VT220', user: 'A', host: 'Github' },
    session: {
      cwd: '/home/A',
      root: createFileSystem('A'),
      home: '/home/A',
      uptimeMs: (): number => 0,
    },
    output: {
      columnCount: 52,
      print(): void {},
      printStatic(): void {},
      clear(): void {},
    },
  };
}

describe('snake program — frames', () => {
  it('draws exactly 52×26 with a HUD, border and a centred snake', () => {
    const screen = createScreen();
    const program = createSnakeProgram({ random: () => 0 });
    program.start(screen);

    expect(screen.frames).toHaveLength(1);
    const frame = latestFrame(screen);
    expectFrameInvariants(frame, DESIGN_COLUMNS, DESIGN_ROWS);

    const rows = rowTexts(frame);
    expect(rows[0]).toContain('SNAKE');
    expect(rows[0]).toContain('score 0');
    expect(rows[1]).toBe('+'.padEnd(51, '-') + '+');
    expect(rows[DESIGN_ROWS - 1]).toBe('+'.padEnd(51, '-') + '+');
    // Head on the centre row, body trailing left (the snake moves right).
    const head = findHead(frame);
    expect(head).not.toBeNull();
    expect(head?.x).toBe(25 + 1); // one border cell offset
    expect(rows[2 + 11]).toContain('oo@');
  });

  it('keeps every row within the glass for many ticks at 52×26 and 40×20', () => {
    for (const [columns, rows] of [
      [DESIGN_COLUMNS, DESIGN_ROWS],
      [40, 20],
    ] as const) {
      const screen = createScreen(columns, rows);
      const program = createSnakeProgram({ random: createLcg(7) });
      program.start(screen);

      // Mixed real-cadence ticks and fast input changes; the snake will die and
      // stay on the game-over screen halfway through, so also restart it.
      for (let tick = 0; tick < 400; tick += 1) {
        if (tick % 40 === 0) program.onKey?.(key('ArrowDown'));
        if (tick % 40 === 20) program.onKey?.(key('ArrowRight'));
        if (tick === 300) program.onKey?.(key('r'));
        program.tick?.(50);
        expectFrameInvariants(latestFrame(screen), columns, rows);
      }
      expect(screen.frameCount).toBeGreaterThan(1);
    }
  });

  it('only repaints when the drawn frame changes', () => {
    const screen = createScreen();
    const program = createSnakeProgram({ random: () => 0 });
    program.start(screen);
    const initial = screen.frameCount;

    // Two 50 ms ticks do not reach the 140 ms move interval: nothing changes.
    program.tick?.(50);
    program.tick?.(50);
    expect(screen.frameCount).toBe(initial);

    // The third tick crosses the interval and the snake advances.
    program.tick?.(50);
    expect(screen.frameCount).toBe(initial + 1);
  });
});

describe('snake program — movement', () => {
  it('moves the head right over time and never moves more than one cell per tick', () => {
    const screen = createScreen();
    const program = createSnakeProgram({ random: () => 0 });
    program.start(screen);
    const start = findHead(latestFrame(screen));
    expect(start).not.toBeNull();

    advance(program, 1);
    const afterOne = findHead(latestFrame(screen));
    expect(afterOne).toEqual({ x: (start?.x ?? 0) + 1, y: start?.y });

    advance(program, 4);
    const afterFive = findHead(latestFrame(screen));
    expect(afterFive).toEqual({ x: (start?.x ?? 0) + 5, y: start?.y });
  });

  it('ignores a direction that would reverse into the neck', () => {
    const screen = createScreen();
    const program = createSnakeProgram({ random: () => 0 });
    program.start(screen);
    const start = findHead(latestFrame(screen));

    // Moving right, pressing left must be discarded (classic rule).
    expect(program.onKey?.(key('ArrowLeft'))).toBe(false);
    advance(program, 3);
    const head = findHead(latestFrame(screen));
    expect(head?.x).toBeGreaterThan(start?.x ?? 0);
    expect(head?.y).toBe(start?.y);
  });

  it('supports WASD as well as arrow keys', () => {
    const screen = createScreen();
    const program = createSnakeProgram({ random: () => 0 });
    program.start(screen);
    const start = findHead(latestFrame(screen));

    program.onKey?.(key('w', false, 'w'));
    advance(program, 2);
    const head = findHead(latestFrame(screen));
    expect(head?.x).toBe(start?.x);
    expect(head?.y).toBe((start?.y ?? 0) - 2);
  });

  it('is deterministic for a given seed', () => {
    const run = (seed: number): string[] => {
      const screen = createScreen();
      const program = createSnakeProgram({ random: createLcg(seed) });
      program.start(screen);
      for (let tick = 0; tick < 120; tick += 1) {
        if (tick === 10) program.onKey?.(key('ArrowDown'));
        if (tick === 20) program.onKey?.(key('ArrowRight'));
        if (tick === 30) program.onKey?.(key('ArrowUp'));
        program.tick?.(50);
      }
      return screen.frames.map((frame) => rowTexts(frame).join('\n'));
    };

    expect(run(1234)).toEqual(run(1234));
    expect(run(1234)).not.toEqual(run(9876));
  });
});

describe('snake program — food and growth', () => {
  it('grows and raises the score when the head reaches the food', () => {
    // Free cells at spawn: 50×23 grid minus the 3 snake cells = 1147 cells.
    // The cell directly in front of the head (26,11) is free index 573, so a
    // random value in [573/1147, 574/1147) puts the food exactly there.
    const foodRoll = (573 + 0.5) / (50 * 23 - 3);
    const screen = createScreen();
    const program = createSnakeProgram({ random: () => foodRoll });
    program.start(screen);

    const rowsBefore = rowTexts(latestFrame(screen));
    expect(rowsBefore[0]).toContain('score 0');
    expect(rowsBefore[0]).toContain('len 3');

    advance(program, 1);
    const frameAfter = latestFrame(screen);
    const rowsAfter = rowTexts(frameAfter);
    expect(rowsAfter[0]).toContain('score 1');
    expect(rowsAfter[0]).toContain('len 4');
    // Four contiguous cells on the centre row, head leading: ooo@.
    expect(rowsAfter[2 + 11]).toContain('ooo@');
  });

  it('never draws the food on a snake cell', () => {
    const screen = createScreen();
    const program = createSnakeProgram({ random: createLcg(42) });
    program.start(screen);

    for (let tick = 0; tick < 400; tick += 1) {
      program.tick?.(50);
      const rows = rowTexts(latestFrame(screen));
      expect(rows.join('').split('*').length - 1).toBeLessThanOrEqual(1);
    }
  });
});

describe('snake program — collisions and game over', () => {
  it('ends the round at the right wall and restarts on r', () => {
    const screen = createScreen();
    // random 0 puts the food in the top-left corner, out of the snake's path.
    const program = createSnakeProgram({ random: () => 0 });
    program.start(screen);

    // Head starts at field x = 25; 25 steps reach x = 50, the right wall.
    advance(program, 25);
    const overRows = rowTexts(latestFrame(screen));
    expect(overRows[0]).toContain('GAME OVER');
    expect(overRows[0]).toContain('score 0');
    expect(overRows[0]).toContain('r');
    expect(overRows[0]).toContain('q');
    // The program stays alive on the game-over screen.
    expect(program.finished).toBe(false);

    advance(program, 10);
    expect(rowTexts(latestFrame(screen))[0]).toContain('GAME OVER');

    const restart = program.onKey?.(key('r', false, 'r'));
    expect(restart).toBe(false);
    const restarted = rowTexts(latestFrame(screen));
    expect(restarted[0]).toContain('SNAKE');
    expect(restarted[0]).not.toContain('GAME OVER');
    expect(restarted[0]).toContain('score 0');
    expect(findHead(latestFrame(screen))?.x).toBe(26);
  });

  it('ends the round on self-collision', () => {
    // Grow the snake to length 5 by putting the first two foods directly in
    // front of the head, then curl it into its own body.
    //
    // Free-cell order is row-major, so the cell ahead of the head at (26,11)
    // is free index 573 of 1147; after the first bite the next cell ahead
    // (27,11) is free index 573 of 1146. Any value afterwards will do.
    const rolls = [(573 + 0.5) / 1147, (573 + 0.5) / 1146, 0];
    let roll = 0;
    const screen = createScreen();
    const program = createSnakeProgram({ random: () => rolls[Math.min(roll++, rolls.length - 1)] as number });
    program.start(screen);

    advance(program, 2);
    const grown = rowTexts(latestFrame(screen));
    expect(grown[0]).toContain('score 2');
    expect(grown[0]).toContain('len 5');
    expect(grown[2 + 11]).toContain('oooo@');

    // up, then left, then down: the fifth cell is already occupied by the body
    // (the cell before the tail), which is a collision, not a tail-follow.
    program.onKey?.(key('ArrowUp'));
    advance(program, 1);
    program.onKey?.(key('ArrowLeft'));
    advance(program, 1);
    const before = findHead(latestFrame(screen));
    program.onKey?.(key('ArrowDown'));
    advance(program, 1);

    const over = rowTexts(latestFrame(screen));
    expect(over[0]).toContain('GAME OVER');
    expect(over[0]).toContain('score 2');
    // The head did not move into the body cell.
    expect(findHead(latestFrame(screen))).toEqual(before);
    expect(program.finished).toBe(false);
  });
});

describe('snake program — input', () => {
  it('q returns true and marks the program finished', () => {
    const screen = createScreen();
    const program = createSnakeProgram({ random: () => 0 });
    program.start(screen);
    expect(program.onKey?.(key('q', false, 'q'))).toBe(true);
    expect(program.finished).toBe(true);
  });

  it('Ctrl+C returns true and marks the program finished', () => {
    const screen = createScreen();
    const program = createSnakeProgram({ random: () => 0 });
    program.start(screen);
    expect(program.onKey?.(key('c', true, 'c'))).toBe(true);
    expect(program.finished).toBe(true);
  });

  it('ignores unrelated keys without exiting', () => {
    const screen = createScreen();
    const program = createSnakeProgram({ random: () => 0 });
    program.start(screen);
    expect(program.onKey?.(key('x', false, 'x'))).toBe(false);
    expect(program.finished).toBe(false);
  });
});

describe('snake program — tiny glass', () => {
  it('does not crash on an 8×4 glass and finishes with a notice', () => {
    const screen = createScreen(8, 4);
    const program = createSnakeProgram({ random: () => 0 });
    program.start(screen);

    const frame = latestFrame(screen);
    expectFrameInvariants(frame, 8, 4);
    expect(program.finished).toBe(true);
    expect(program.tick?.(50)).toBe(true);
    expect(rowTexts(frame).join(' ').toLowerCase()).toContain('small');
  });

  it('still exits cleanly when a tiny glass is driven with keys', () => {
    const screen = createScreen(8, 4);
    const program = createSnakeProgram({ random: () => 0 });
    program.start(screen);
    expect(program.onKey?.(key('r', false, 'r'))).toBe(false);
    expect(program.finished).toBe(true);
  });
});

describe('snake command wrapper', () => {
  it('returns an empty result with a snake program factory', async () => {
    // `execute` is typed as `CommandResult | Promise<CommandResult>`.
    const result = await snakeCommand.execute(createContext());
    expect(result.lines).toEqual([]);
    expect(typeof result.program).toBe('function');
    const program = result.program?.();
    expect(program?.name).toBe('snake');
    expect(program?.help).toBe('Arrow keys / WASD to move. q or Ctrl+C to quit.');
  });

  it('is registered in the command registry', () => {
    const registry = createCommandRegistry();
    expect(registry.resolve('snake')?.name).toBe('snake');
  });
});
