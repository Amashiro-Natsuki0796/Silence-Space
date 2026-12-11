/**
 * RotateHintController — asks touch users to hold their device in landscape.
 *
 * The scene is a wide cinematic artwork; on a phone in portrait the CRT shrinks
 * to an unreadable size, so the page asks for a rotation instead of showing a
 * poor version of itself.
 *
 * The overlay is an existing DOM element (`#rotate-overlay`). This controller
 * owns *when* it is visible, and deliberately leaves the styling to CSS. It is
 * driven by `shouldShowRotateHint()` rather than a media query, so a narrow
 * desktop window never shows it.
 */

import { shouldShowRotateHint } from './device.ts';

export interface RotateHintControllerOptions {
  overlay: HTMLElement | null;
  /** Called when the hint becomes visible or hidden (used to pause the scene). */
  onVisibilityChange?(visible: boolean): void;
}

export class RotateHintController {
  private readonly overlay: HTMLElement | null;

  private readonly options: RotateHintControllerOptions;

  private visible = false;

  private readonly disposers: Array<() => void> = [];

  constructor(options: RotateHintControllerOptions) {
    this.options = options;
    this.overlay = options.overlay;

    const update = (): void => this.update();

    // `resize` fires on rotation in every browser we support; `orientationchange`
    // is kept for older iOS. `visualViewport` covers the URL-bar collapse case.
    window.addEventListener('resize', update, { passive: true });
    window.addEventListener('orientationchange', update, { passive: true });
    window.visualViewport?.addEventListener('resize', update, { passive: true });

    this.disposers.push(() => window.removeEventListener('resize', update));
    this.disposers.push(() => window.removeEventListener('orientationchange', update));
    this.disposers.push(() => window.visualViewport?.removeEventListener('resize', update));

    this.update(true);
  }

  /** True while the rotation prompt covers the scene. */
  get isVisible(): boolean {
    return this.visible;
  }

  /** Force a re-evaluation (also called automatically on resize/orientation). */
  update(force = false): void {
    const next = shouldShowRotateHint();
    if (next === this.visible && !force) return;

    this.visible = next;
    if (this.overlay) {
      // The CSS uses `display: grid` for this class; toggling it here keeps the
      // element in the DOM so there is no layout churn on every rotation.
      this.overlay.classList.toggle('is-visible', next);
      this.overlay.setAttribute('aria-hidden', next ? 'false' : 'true');
    }
    this.options.onVisibilityChange?.(next);
  }

  dispose(): void {
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
  }
}
