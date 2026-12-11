/**
 * AnimationLoop
 *
 * A small, dependency-free ticker that drives time-based logic (the terminal's
 * typewriter, cursor blink, power-on ramp) and rendering separately.
 *
 * Why not a bare requestAnimationFrame loop?
 * ──────────────────────────────────────────
 * The terminal is a *time-based* user interface, not a video game. Coupling its
 * progression to rAF has two practical problems:
 *
 *  1. rAF is throttled or completely stopped in background tabs, embedded frames,
 *     and several headless/automation environments. The shell would then appear
 *     to hang mid-command.
 *  2. The terminal only needs a modest, steady update rate (~33 Hz) while the
 *     renderer should draw only when something actually changed.
 *
 * So the loop runs on a `setInterval` clock (which browsers keep firing at the
 * requested rate, clamped to 1 s in background tabs) and requests a WebGL frame
 * only when the frame callback reports a visible change. rAF is still used, by
 * the RendererManager, to coalesce those draw requests into one paint.
 */

export interface AnimationLoopCallbacks {
  /**
   * Advance time-based state.
   * @param deltaMs milliseconds since the previous tick (clamped to 100).
   * @returns true when the visual state may have changed (request a render).
   */
  tick(deltaMs: number): boolean;
}

export class AnimationLoop {
  private handle: ReturnType<typeof setInterval> | null = null;

  private lastTick = 0;

  private readonly callbacks: AnimationLoopCallbacks;

  private readonly intervalMs: number;

  private readonly pauseWhenHidden: boolean;

  private readonly onVisibilityChange: () => void;

  constructor(callbacks: AnimationLoopCallbacks, options?: { intervalMs?: number; pauseWhenHidden?: boolean }) {
    this.callbacks = callbacks;
    this.intervalMs = Math.max(8, options?.intervalMs ?? 30);
    this.pauseWhenHidden = options?.pauseWhenHidden ?? true;

    this.onVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') {
        // Reset the delta baseline so returning to the tab never produces a
        // huge jump that would flush the whole typewriter queue at once.
        this.lastTick = performance.now();
      }
    };
  }

  get isRunning(): boolean {
    return this.handle !== null;
  }

  start(): void {
    if (this.handle !== null) return;
    this.lastTick = performance.now();

    this.handle = setInterval(() => {
      const now = performance.now();
      const delta = this.lastTick === 0 ? this.intervalMs : Math.min(now - this.lastTick, 100);
      this.lastTick = now;

      if (this.pauseWhenHidden && document.visibilityState === 'hidden') return;

      this.callbacks.tick(delta);
    }, this.intervalMs);

    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  stop(): void {
    if (this.handle !== null) {
      clearInterval(this.handle);
      this.handle = null;
    }
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
  }
}
