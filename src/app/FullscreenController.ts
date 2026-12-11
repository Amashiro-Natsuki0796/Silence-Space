/**
 * FullscreenController
 *
 * Makes the sunflower painted into the artwork act as the fullscreen button, and
 * shows a short prompt the first time the page opens.
 *
 * Why a click (and not a key)
 * ───────────────────────────
 * Browsers only grant fullscreen from a *user gesture*; a click is the most
 * reliable gesture there is, and it needs no explaining beyond one short hint.
 * The terminal already owns the keyboard, so a dedicated key would have had to
 * fight the shell for `f` anyway.
 *
 * The hit area is defined in NORMALISED image coordinates (see SUNFLOWER_HIT),
 * and mapped to screen pixels through BackgroundManager's layout rectangle. The
 * artwork is letterboxed with a contain fit, so this mapping is the only correct
 * way to keep the target glued to the flower at every window size.
 */

import { SUNFLOWER_HIT } from '../config/screen.config.ts';
import type { BackgroundManager } from '../scene/BackgroundManager.ts';

export interface FullscreenControllerOptions {
  /** Element to display fullscreen. Defaults to <html>. */
  target?: HTMLElement;
  /** Background manager, used to map artwork coordinates to screen pixels. */
  background: BackgroundManager;
  /** Element that receives the clicks (the stage, above the artwork). */
  hitLayer: HTMLElement;
  /** The prompt element shown on first load. */
  prompt: HTMLElement | null;
  /** Called after fullscreen state changes. */
  onChange?(isFullscreen: boolean): void;
}

export class FullscreenController {
  /** Element carrying the immersive class (the document element). */
  private readonly root: HTMLElement;

  private readonly background: BackgroundManager;

  private readonly hitLayer: HTMLElement;

  private readonly prompt: HTMLElement | null;

  private readonly onChange?: (isFullscreen: boolean) => void;

  private readonly disposers: Array<() => void> = [];

  private promptTimer = 0;

  private lastPointerMove = 0;

  /** Set by `pointerdown` so the paired `touchend` does not toggle twice. */
  private tapHandledByPointer = false;

  private lastToggleAt = 0;

  /** Minimum gap between accepted toggles: one tap sends two events on mobile. */
  private readonly dedupeMs = 400;

  constructor(options: FullscreenControllerOptions) {
    this.root = options.target ?? document.documentElement;
    this.background = options.background;
    this.hitLayer = options.hitLayer;
    this.prompt = options.prompt;
    this.onChange = options.onChange;

    this.bind();
    this.bindEscape();
  }

  /**
   * True while the scene is presented "full screen".
   *
   * This is the app's own immersive mode, NOT the Fullscreen API — see
   * `FullscreenController` for why the native API was abandoned on mobile.
   */
  /**
   * True when the scene is presented full screen.
   *
   * Two mechanisms can be active, and either one counts:
   *   • the browser's real Fullscreen API (hides the address bar / tab strip), or
   *   • our CSS immersive mode (fills the viewport when the API is unavailable).
   *
   * The API is preferred; immersive mode is the fallback for browsers/webviews
   * that refuse it.
   */
  isFullscreen(): boolean {
    return this.isNativeFullscreen() || this.root.classList.contains('is-immersive');
  }

  /** True only when the real Fullscreen API is engaged. */
  private isNativeFullscreen(): boolean {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      mozFullScreenElement?: Element | null;
    };
    return Boolean(document.fullscreenElement ?? doc.webkitFullscreenElement ?? doc.mozFullScreenElement);
  }

  toggle(): void {
    // One tap must never produce two toggles: mobile browsers deliver both
    // `pointerdown` and `touchend` for a single tap.
    const now = performance.now();
    if (now - this.lastToggleAt < this.dedupeMs) return;
    this.lastToggleAt = now;

    if (this.isFullscreen()) this.exit();
    else this.enter();
  }

  enter(): void {
    // Always apply the CSS immersive state: it fills the viewport immediately and
    // is what makes the scene edge-to-edge even after the native transition ends.
    this.root.classList.add('is-immersive');
    this.hidePrompt();
    this.onChange?.(true);

    // Then ask the browser for REAL fullscreen so the address bar / tab strip go
    // away. `requestFullscreen` must run inside the user gesture — the click
    // handler calls `toggle()` synchronously, so it does.
    const el = this.root as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
      mozRequestFullScreen?: () => Promise<void> | void;
    };
    try {
      if (typeof el.requestFullscreen === 'function') {
        void Promise.resolve(el.requestFullscreen({ navigationUI: 'hide' })).catch(() => {
          // Refused (common in embedded webviews): the immersive CSS already
          // gives a viewport-filling presentation, so nothing else to do.
        });
      } else if (typeof el.webkitRequestFullscreen === 'function') {
        void Promise.resolve(el.webkitRequestFullscreen()).catch(() => undefined);
      } else if (typeof el.mozRequestFullScreen === 'function') {
        void Promise.resolve(el.mozRequestFullScreen()).catch(() => undefined);
      }
    } catch {
      // Synchronous throw: the CSS immersive mode is already applied.
    }
  }

  exit(): void {
    this.root.classList.remove('is-immersive');
    this.onChange?.(false);

    // Leave native fullscreen too, if we are in it.
    const doc = document as Document & {
      webkitExitFullscreen?: () => Promise<void> | void;
      mozCancelFullScreen?: () => Promise<void> | void;
    };
    try {
      if (this.isNativeFullscreen()) {
        if (typeof document.exitFullscreen === 'function') void Promise.resolve(document.exitFullscreen()).catch(() => undefined);
        else if (typeof doc.webkitExitFullscreen === 'function') void Promise.resolve(doc.webkitExitFullscreen()).catch(() => undefined);
        else if (typeof doc.mozCancelFullScreen === 'function') void Promise.resolve(doc.mozCancelFullScreen()).catch(() => undefined);
      }
    } catch {
      // Already out.
    }
  }

  /** Show the "click the sunflower" prompt once, then fade it. */
  showInitialPrompt(): void {
    if (!this.prompt || this.isFullscreen()) return;
    this.prompt.classList.add('is-visible');
    this.prompt.setAttribute('aria-hidden', 'false');
    window.clearTimeout(this.promptTimer);
    this.promptTimer = window.setTimeout(() => this.hidePrompt(), 8000);
  }

  hidePrompt(): void {
    window.clearTimeout(this.promptTimer);
    if (!this.prompt) return;
    this.prompt.classList.remove('is-visible');
    this.prompt.setAttribute('aria-hidden', 'true');
  }

  dispose(): void {
    window.clearTimeout(this.promptTimer);
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
  }

  /** True when a viewport point falls inside the sunflower's hit ellipse. */
  isOverSunflower(clientX: number, clientY: number): boolean {
    return this.normalisedHitTest(clientX, clientY) !== null;
  }

  // ─────────────────────────────────────────────────────────────── internals

  /** Convert a viewport point to normalised artwork coords, or null if outside. */
  private normalisedHitTest(clientX: number, clientY: number): { u: number; v: number } | null {
    const rect = this.background.currentRect;
    if (rect.width <= 0 || rect.height <= 0) return null;

    const u = (clientX - rect.left) / rect.width;
    const v = (clientY - rect.top) / rect.height;
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;

    const cfg = SUNFLOWER_HIT;
    const du = (u - cfg.centreU) / (cfg.radiusU + cfg.padding);
    const dv = (v - cfg.centreV) / (cfg.radiusV + cfg.padding);
    // Ellipse test; the small pad makes the target forgiving without swallowing
    // clicks meant for the terminal.
    return du * du + dv * dv <= 1 ? { u, v } : null;
  }

  private bind(): void {
    // ── Click the sunflower to toggle fullscreen ──────────────────────────
    const onPointerDown = (event: PointerEvent): void => {
      if (event.button !== 0) return;
      if (!this.isOverSunflower(event.clientX, event.clientY)) return;
      event.preventDefault();
      event.stopPropagation();
      // Remember that this gesture is handled so the following `touchend` does not
      // toggle a second time (see `onTouchEnd`).
      this.tapHandledByPointer = true;
      void this.toggle();
    };
    this.hitLayer.addEventListener('pointerdown', onPointerDown, { capture: true });
    this.disposers.push(() =>
      this.hitLayer.removeEventListener('pointerdown', onPointerDown, { capture: true }),
    );

    // ── Pointer feedback: show that the flower is interactive ─────────────
    const onPointerMove = (event: PointerEvent): void => {
      const now = performance.now();
      if (now - this.lastPointerMove < 40) return; // throttle hit-testing
      this.lastPointerMove = now;
      const over = this.isOverSunflower(event.clientX, event.clientY);
      this.hitLayer.style.cursor = over ? 'pointer' : '';
      document.documentElement.classList.toggle('is-sunflower-hover', over);
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    this.disposers.push(() => window.removeEventListener('pointermove', onPointerMove));

    // Touch: same hit test on tap — BUT only when the press was not already
    // handled by the `pointerdown` above.
    //
    // A single tap fires BOTH `pointerdown` and `touchend`. Calling `toggle()` from
    // each meant one tap toggled twice: the page entered fullscreen and immediately
    // left it again (or ended up out of fullscreen), which looked exactly like
    // "fullscreen is black / broken on mobile".
    const onTouchEnd = (event: TouchEvent): void => {
      // `pointerdown` already ran for this gesture: swallow the duplicate.
      if (this.tapHandledByPointer) {
        this.tapHandledByPointer = false;
        return;
      }
      const touch = event.changedTouches[0];
      if (!touch) return;
      if (!this.isOverSunflower(touch.clientX, touch.clientY)) return;
      event.preventDefault();
      void this.toggle();
    };
    this.hitLayer.addEventListener('touchend', onTouchEnd, { passive: false });
    this.disposers.push(() => this.hitLayer.removeEventListener('touchend', onTouchEnd));
  }

  /**
   * Escape leaves immersive mode.
   *
   * The native Fullscreen API gave us Escape for free; since immersive mode is our
   * own state, the key has to be handled explicitly. Registered on `window` in the
   * capture phase so it wins over the terminal's own Escape handling.
   */
  private bindEscape(): void {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !this.isFullscreen()) return;
      // With native fullscreen the browser already exits on Escape; only our own
      // immersive class needs handling.
      if (this.isNativeFullscreen()) return;
      event.preventDefault();
      event.stopPropagation();
      this.exit();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    this.disposers.push(() => window.removeEventListener('keydown', onKeyDown, { capture: true }));

    // Native fullscreen can also end without our involvement (browser UI, Escape).
    // Drop the immersive class and re-lay-out so the scene returns to contain-fit.
    const onFullscreenChange = (): void => {
      if (this.isNativeFullscreen()) {
        // Entered natively: keep the immersive presentation.
        this.root.classList.add('is-immersive');
        this.onChange?.(true);
        return;
      }
      if (this.root.classList.contains('is-immersive')) {
        this.root.classList.remove('is-immersive');
        this.onChange?.(false);
      }
    };
    for (const name of ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange']) {
      document.addEventListener(name, onFullscreenChange);
      this.disposers.push(() => document.removeEventListener(name, onFullscreenChange));
    }
  }

}
