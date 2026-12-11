/**
 * ProgramRunner unit tests.
 *
 * The runner is the seam between the shell and an interactive program, so these
 * tests focus on the contract rather than on any particular program:
 *   • ticks are accumulated at a fixed cadence, not one-per-host-frame,
 *   • Ctrl+C always stops the program, even if it ignores input,
 *   • a program that reports `finished` is unwound exactly once,
 *   • the prompt is restored through `onExit`.
 */

import { describe, expect, it, vi } from 'vitest';
import { ProgramRunner } from '../ProgramRunner.ts';
import {
  PROGRAM_TICK_MS,
  type InteractiveProgram,
  type ProgramKey,
  type ProgramScreen,
} from '../../terminal/programs/InteractiveProgram.ts';

function fakeScreen(): ProgramScreen {
  return {
    setFrame: vi.fn(),
    appendLine: vi.fn(),
    clear: vi.fn(),
    columns: 52,
    rows: 26,
  };
}

/** A program that records what the runner did to it. */
function makeProgram(overrides: Partial<InteractiveProgram> = {}): InteractiveProgram & {
  ticks: number[];
  keys: ProgramKey[];
  stops: number;
} {
  const state = {
    ticks: [] as number[],
    keys: [] as ProgramKey[],
    stops: 0,
  };
  return {
    name: 'demo',
    help: 'demo program',
    start: () => undefined,
    tick: (deltaMs: number) => {
      state.ticks.push(deltaMs);
      return false;
    },
    onKey: (key: ProgramKey) => {
      state.keys.push(key);
      return false;
    },
    stop: () => {
      state.stops += 1;
    },
    get ticks() {
      return state.ticks;
    },
    get keys() {
      return state.keys;
    },
    get stops() {
      return state.stops;
    },
    ...overrides,
  };
}

function makeRunner(program: InteractiveProgram, screen = fakeScreen()) {
  const exits: string[] = [];
  const runner = new ProgramRunner({
    screen,
    onExit: (name) => exits.push(name),
  });
  runner.start(program);
  return { runner, exits, screen };
}

describe('ProgramRunner', () => {
  it('starts a program and reports it as running', () => {
    const program = makeProgram();
    const onRunningChange = vi.fn();
    const runner = new ProgramRunner({ screen: fakeScreen(), onExit: () => undefined, onRunningChange });
    runner.start(program);

    expect(runner.isRunning).toBe(true);
    expect(runner.runningName).toBe('demo');
    expect(onRunningChange).toHaveBeenCalledWith(true);
  });

  it('accumulates host ticks into a fixed program cadence', () => {
    const program = makeProgram();
    const { runner } = makeRunner(program);

    // Four 25 ms host frames = one 50 ms program tick.
    for (let i = 0; i < 4; i += 1) runner.update(25);

    expect(program.ticks.length).toBe(2);
    expect(program.ticks.every((delta) => delta === PROGRAM_TICK_MS)).toBe(true);
  });

  it('clamps a huge delta so a stalled tab cannot fast-forward a game', () => {
    const program = makeProgram();
    const { runner } = makeRunner(program);

    // A 10-second stall must not produce 200 catch-up ticks.
    runner.update(10_000);
    expect(program.ticks.length).toBeLessThanOrEqual(8);
  });

  it('Ctrl+C stops the program even when it ignores keys', () => {
    const program = makeProgram({ onKey: () => false });
    const { runner, exits } = makeRunner(program);

    runner.handleKey({ key: 'c', char: 'c', ctrl: true });

    expect(runner.isRunning).toBe(false);
    expect(program.stops).toBe(1);
    expect(exits).toEqual(['demo']);
  });

  it('routes ordinary keys to the program', () => {
    const program = makeProgram();
    const { runner } = makeRunner(program);

    runner.handleKey({ key: 'ArrowUp', char: null, ctrl: false });

    expect(program.keys).toEqual([{ key: 'ArrowUp', char: null, ctrl: false }]);
  });

  it('unwinds a program that reports finished from onKey', () => {
    const program = makeProgram({ onKey: () => true });
    const { runner, exits } = makeRunner(program);

    runner.handleKey({ key: 'q', char: 'q', ctrl: false });

    expect(runner.isRunning).toBe(false);
    expect(exits).toEqual(['demo']);
  });

  it('unwinds a program that returns true from tick', () => {
    const program = makeProgram({ tick: () => true });
    const { runner, exits } = makeRunner(program);

    runner.update(PROGRAM_TICK_MS);

    expect(runner.isRunning).toBe(false);
    expect(exits).toEqual(['demo']);
  });

  it('stops exactly once even if stop is called repeatedly', () => {
    const program = makeProgram();
    const { runner, exits } = makeRunner(program);

    runner.stop();
    runner.stop();
    runner.handleKey({ key: 'c', char: 'c', ctrl: true });

    expect(program.stops).toBe(1);
    expect(exits).toEqual(['demo']);
  });

  it('stopping a previous program before starting a new one', () => {
    const first = makeProgram();
    const second = makeProgram();
    const { runner } = makeRunner(first);

    runner.start(second);

    expect(first.stops).toBe(1);
    expect(runner.runningName).toBe('demo');
  });
});
