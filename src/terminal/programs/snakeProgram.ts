/**
 * `snake` — the classic Snake game, drawn in place on the amber glass.
 *
 * Simulates a 1970s Snake cabinet running on the fake VT220: a one-row HUD at the
 * top (score + controls), a dim `+ - |` border box filling the rest of the glass,
 * and inside it a bright snake (`@` head, `o` body) chasing `*` food.
 *
 * The host `ProgramRunner` ticks this program every 50 ms, so the game keeps its
 * own clock: it accumulates time and only advances the snake every ~140 ms, and
 * never more than one cell per tick, so a stalled tab cannot teleport the snake.
 * `setFrame` is called only when the drawn text actually changes, which keeps CRT
 * repaints cheap while the game is idle.
 *
 * Collisions end the round but not the program: the glass keeps showing the final
 * field plus a game-over line until the player presses `r` (restart) or `q`
 * (quit). Sizes come entirely from `screen.columns`/`screen.rows`; a glass too
 * small for the playfield shows one short dim notice and exits. Everything is
 * closure state — randomness is injectable, there is no DOM access, no timer and
 * no clock — so tests can replay exact games.
 */

import type { TerminalLine, TerminalSegment, TerminalStyle } from '../types.ts';
import { PROGRAM_MAX_DELTA_MS } from './InteractiveProgram.ts';
import type { InteractiveProgram, ProgramKey, ProgramScreen } from './InteractiveProgram.ts';

/** Milliseconds of accumulated time between two snake steps (~7 cells / s). */
const MOVE_INTERVAL_MS = 140;

/** The snake starts as three cells so it already has a neck to turn against. */
const START_LENGTH = 3;

/** Smallest playable interior, in cells; anything below shows the notice. */
const MIN_FIELD_WIDTH = 10;
const MIN_FIELD_HEIGHT = 6;

/** Design size of the glass this screen is built for. */
const DEFAULT_COLUMNS = 52;
const DEFAULT_ROWS = 26;

/** Rows reserved above and around the playfield box. */
const HUD_ROWS = 1;
const BORDER_ROWS = 2;

const GLYPH_HEAD = '@';
const GLYPH_BODY = 'o';
const GLYPH_FOOD = '*';
const GLYPH_CORNER = '+';
const GLYPH_HORIZONTAL = '-';
const GLYPH_VERTICAL = '|';

type Direction = 'up' | 'down' | 'left' | 'right';

/** One playfield cell; (0, 0) is the top-left cell inside the border. */
interface Cell {
  readonly x: number;
  readonly y: number;
}

const DELTAS: Record<Direction, Cell> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/** The direction that would fold the snake back into its own neck. */
function opposite(direction: Direction): Direction {
  switch (direction) {
    case 'up':
      return 'down';
    case 'down':
      return 'up';
    case 'left':
      return 'right';
    case 'right':
      return 'left';
  }
}

/** Truncate text to at most `width` characters (never wraps a frame row). */
function fit(text: string, width: number): string {
  if (width <= 0) return '';
  return text.length > width ? text.slice(0, width) : text;
}

/** Pad or clip text to exactly `width` characters. */
function exact(text: string, width: number): string {
  return fit(text, width).padEnd(Math.max(0, width), ' ');
}

/** Map a key to a direction, or null when it is not a movement key. */
function directionForKey(key: ProgramKey): Direction | null {
  if (key.ctrl) return null;
  const char = key.char ?? key.key;
  const lower = char.toLowerCase();
  if (key.key === 'ArrowUp' || lower === 'w' || lower === 'arrowup') return 'up';
  if (key.key === 'ArrowDown' || lower === 's' || lower === 'arrowdown') return 'down';
  if (key.key === 'ArrowLeft' || lower === 'a' || lower === 'arrowleft') return 'left';
  if (key.key === 'ArrowRight' || lower === 'd' || lower === 'arrowright') return 'right';
  return null;
}

/**
 * Create one `snake` program instance.
 *
 * `random` is injectable so tests can seed food placement and replay a game
 * exactly; it defaults to `Math.random`.
 */
export function createSnakeProgram(options: { random?: () => number } = {}): InteractiveProgram {
  const random = options.random ?? Math.random;

  let screen: ProgramScreen | null = null;
  let columns = DEFAULT_COLUMNS;
  let rows = DEFAULT_ROWS;
  let fieldWidth = DEFAULT_COLUMNS - 2;
  let fieldHeight = DEFAULT_ROWS - HUD_ROWS - BORDER_ROWS;

  let mode: 'playing' | 'gameover' | 'tooSmall' = 'playing';
  let snake: Cell[] = [];
  let direction: Direction = 'right';
  let pendingDirection: Direction | null = null;
  let food: Cell | null = null;
  let score = 0;
  let accumulatorMs = 0;
  let finished = false;
  let lastSignature: string | null = null;

  // ─────────────────────────────────────────────────────────────── game state

  /** Floor a dimension, falling back when the host reports nonsense. */
  const normaliseSize = (value: number, fallback: number): number => {
    if (!Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
  };

  /** Pick a uniformly random free cell, or null when the board is full. */
  const pickFreeCell = (): Cell | null => {
    const free: Cell[] = [];
    for (let y = 0; y < fieldHeight; y += 1) {
      for (let x = 0; x < fieldWidth; x += 1) {
        if (!snake.some((cell) => cell.x === x && cell.y === y)) free.push({ x, y });
      }
    }
    if (free.length === 0) return null;
    const raw = random();
    const value = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.9999999) : 0;
    const index = Math.min(free.length - 1, Math.floor(value * free.length));
    return free[index] ?? null;
  };

  /** Place food on a cell the snake does not occupy. */
  const spawnFood = (): void => {
    food = pickFreeCell();
    // A completely full board is a win in spirit; treat it as the end of the round.
    if (!food) mode = 'gameover';
  };

  /** Start (or restart) a round: centre the snake, reset score, place food. */
  const resetGame = (): void => {
    fieldWidth = Math.max(0, columns - 2);
    fieldHeight = Math.max(0, rows - HUD_ROWS - BORDER_ROWS);
    accumulatorMs = 0;
    pendingDirection = null;
    direction = 'right';
    score = 0;
    snake = [];
    food = null;
    lastSignature = null;

    if (fieldWidth < MIN_FIELD_WIDTH || fieldHeight < MIN_FIELD_HEIGHT) {
      mode = 'tooSmall';
      finished = true;
      return;
    }

    mode = 'playing';
    finished = false;

    // Start length 3 in the centre, moving right: head first, body trailing.
    const centreX = Math.floor(fieldWidth / 2);
    const centreY = Math.floor(fieldHeight / 2);
    for (let index = 0; index < START_LENGTH; index += 1) {
      snake.push({ x: centreX - index, y: centreY });
    }
    spawnFood();
  };

  /** Advance the snake one cell, or end the round on a collision. */
  const stepSnake = (): void => {
    if (pendingDirection !== null) {
      if (pendingDirection !== opposite(direction)) direction = pendingDirection;
      pendingDirection = null;
    }

    const head = snake[0];
    if (!head) return;
    const delta = DELTAS[direction];
    const next: Cell = { x: head.x + delta.x, y: head.y + delta.y };
    const eats = food !== null && next.x === food.x && next.y === food.y;
    // The tail moves away on a normal step, so it is not an obstacle unless the
    // snake is growing into the food this turn.
    const body = eats ? snake : snake.slice(0, Math.max(0, snake.length - 1));
    const hitsBody = body.some((cell) => cell.x === next.x && cell.y === next.y);
    const hitsWall = next.x < 0 || next.x >= fieldWidth || next.y < 0 || next.y >= fieldHeight;

    if (hitsWall || hitsBody) {
      mode = 'gameover';
      pendingDirection = null;
      return;
    }

    snake.unshift(next);
    if (eats) {
      score += 1;
      spawnFood();
    } else {
      snake.pop();
    }
  };

  // ──────────────────────────────────────────────────────────────── rendering

  /** HUD text, with shorter variants for a narrow glass. */
  const hudText = (): string => {
    const variants =
      mode === 'gameover'
        ? [
            `GAME OVER — score ${score} — press r to restart, q to quit`,
            `GAME OVER — score ${score} — r restart, q quit`,
            `GAME OVER  score ${score}`,
            'GAME OVER',
          ]
        : [
            `SNAKE  score ${score}  len ${snake.length}   arrows/WASD move   q quit`,
            `SNAKE  score ${score}  len ${snake.length}   arrows move   q quit`,
            `SNAKE  score ${score}   q quit`,
            `SNAKE ${score}`,
          ];
    const chosen = variants.find((variant) => variant.length <= columns);
    return exact(chosen ?? (variants[variants.length - 1] as string), columns);
  };

  /** Top border row, exactly `columns` cells wide. */
  const borderLine = (): TerminalLine => ({
    segments: [
      {
        text: `${GLYPH_CORNER}${GLYPH_HORIZONTAL.repeat(Math.max(0, fieldWidth))}${GLYPH_CORNER}`,
        style: 'dim',
      },
    ],
  });

  /** A blank, glass-width row (used to pad a frame defensively). */
  const blankRow = (): TerminalLine => ({ segments: [{ text: ' '.repeat(Math.max(0, columns)) }] });

  /** One row of the playfield box, with border rims and run-length styled cells. */
  const fieldRow = (y: number, snakeKeys: ReadonlySet<string>, headKey: string, foodKey: string): TerminalLine => {
    const parts: TerminalSegment[] = [{ text: GLYPH_VERTICAL, style: 'dim' }];
    let runText = '';
    let runStyle: TerminalStyle | null = null;
    for (let x = 0; x < fieldWidth; x += 1) {
      const key = `${x},${y}`;
      let glyph = ' ';
      let style: TerminalStyle = 'normal';
      if (key === headKey) {
        glyph = GLYPH_HEAD;
        style = 'bright';
      } else if (snakeKeys.has(key)) {
        glyph = GLYPH_BODY;
        style = 'bright';
      } else if (key === foodKey) {
        glyph = GLYPH_FOOD;
        style = 'bright';
      }
      if (runStyle === null) {
        runStyle = style;
        runText = glyph;
      } else if (runStyle === style) {
        runText += glyph;
      } else {
        parts.push({ text: runText, style: runStyle });
        runStyle = style;
        runText = glyph;
      }
    }
    if (runStyle !== null && runText.length > 0) parts.push({ text: runText, style: runStyle });
    parts.push({ text: GLYPH_VERTICAL, style: 'dim' });
    return { segments: parts };
  };

  /** The "too small" frame: one short dim notice, padded to the full glass. */
  const buildTooSmallFrame = (): TerminalLine[] => {
    const needed = `${MIN_FIELD_WIDTH + 2}x${MIN_FIELD_HEIGHT + HUD_ROWS + BORDER_ROWS}`;
    const variants = [`Terminal too small for snake — needs ${needed} cells`, 'Terminal too small', 'too small', 'small'];
    const chosen =
      variants.find((variant) => variant.length <= columns) ?? (variants[variants.length - 1] as string);
    const frame: TerminalLine[] = [
      { segments: [{ text: exact(chosen, columns), style: 'dim' }] },
    ];
    while (frame.length < rows) frame.push(blankRow());
    return frame.slice(0, rows);
  };

  /** Compose a whole frame, guaranteed to be exactly `rows` rows. */
  const buildFrame = (): TerminalLine[] => {
    if (mode === 'tooSmall') return buildTooSmallFrame();

    const snakeKeys = new Set(snake.map((cell) => `${cell.x},${cell.y}`));
    const head = snake[0];
    const headKey = head ? `${head.x},${head.y}` : '';
    const foodKey = food ? `${food.x},${food.y}` : '';

    const frame: TerminalLine[] = [{ segments: [{ text: hudText(), style: mode === 'gameover' ? 'error' : 'bright' }] }];
    frame.push(borderLine());
    for (let y = 0; y < fieldHeight; y += 1) {
      frame.push(fieldRow(y, snakeKeys, headKey, foodKey));
    }
    frame.push(borderLine());

    // Defensive: geometry should already produce exactly `rows` rows.
    const framed = frame.slice(0, rows);
    while (framed.length < rows) framed.push(blankRow());
    return framed;
  };

  /** Push the frame to the glass only when its text/styles actually changed. */
  const draw = (): void => {
    if (!screen) return;
    const frame = buildFrame();
    const signature = JSON.stringify(frame);
    if (signature === lastSignature) return;
    lastSignature = signature;
    screen.setFrame(frame);
  };

  // ─────────────────────────────────────────────────────────────── public api

  return {
    name: 'snake',
    help: 'Arrow keys / WASD to move. q or Ctrl+C to quit.',

    start(target: ProgramScreen): void {
      screen = target;
      columns = normaliseSize(target.columns, DEFAULT_COLUMNS);
      rows = normaliseSize(target.rows, DEFAULT_ROWS);
      resetGame();
      draw();
    },

    tick(deltaMs: number): boolean {
      if (mode === 'tooSmall') return true;
      if (!screen) return finished;

      if (mode === 'playing') {
        // The runner clamps this too; be defensive when driven directly.
        const delta = Number.isFinite(deltaMs) ? Math.min(Math.max(deltaMs, 0), PROGRAM_MAX_DELTA_MS) : 0;
        accumulatorMs += delta;
        if (accumulatorMs >= MOVE_INTERVAL_MS) {
          accumulatorMs -= MOVE_INTERVAL_MS;
          // At most one step per tick, even after a long stall.
          if (accumulatorMs >= MOVE_INTERVAL_MS) accumulatorMs = MOVE_INTERVAL_MS - 1;
          stepSnake();
        }
        draw();
      }
      return finished;
    },

    onKey(key: ProgramKey): boolean {
      const char = key.char ?? key.key;
      const lower = char.toLowerCase();
      const quits = lower === 'q' || (key.ctrl && (lower === 'c' || key.key === 'c' || key.key === 'C'));
      if (quits) {
        finished = true;
        return true;
      }
      if (mode === 'gameover' && lower === 'r') {
        resetGame();
        draw();
        return false;
      }
      if (mode !== 'playing') return false;
      const wanted = directionForKey(key);
      if (wanted === null) return false;
      // Classic rule: the snake may not fold straight back into its neck.
      if (wanted === opposite(direction)) return false;
      pendingDirection = wanted;
      return false;
    },

    stop(): void {
      screen = null;
    },

    get finished(): boolean {
      return finished;
    },
  };
}
