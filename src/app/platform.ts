/**
 * Platform profiles.
 *
 * The desktop and mobile renderers need DIFFERENT WebGL and fullscreen settings,
 * and mixing them in shared conditionals caused repeated regressions: a flag that
 * fixed the mobile black screen broke desktop compositing, and removing it broke
 * mobile again.
 *
 * So the differences are declared in ONE place, as explicit profiles. Each
 * consumer (RendererManager, FullscreenController, main) reads the profile
 * instead of making its own `if (isTouch)` decision. Changing a mobile-only knob
 * can no longer affect desktop, because desktop reads a different object.
 *
 * What actually differs, and why
 * ──────────────────────────────
 *  • `preserveDrawingBuffer`
 *      Mobile compositors rebuild their layers when entering fullscreen and may
 *      discard the drawing buffer right after compositing. If it is not preserved
 *      the glass comes back blank (black CRT) while the DOM artwork — a plain
 *      `<img>` — is unaffected. Keeping the buffer fixes it.
 *      On desktop the same flag forces a full buffer copy every frame and is a
 *      known cause of compositing glitches on some GPUs, while desktop never
 *      showed the bug. So: on for touch, off for desktop.
 *
 */

import { isTouchDevice } from './device.ts';

export interface PlatformProfile {
  /** Human-readable name, handy in diagnostics. */
  readonly name: 'desktop' | 'mobile';
  /**
   * Keep the WebGL drawing buffer between composites.
   *
   * Required on touch devices (see the module comment); harmful on desktop.
   */
  readonly preserveDrawingBuffer: boolean;
  /** Whether an on-screen keyboard can be requested. */
  readonly softwareKeyboard: boolean;
}

const DESKTOP: PlatformProfile = {
  name: 'desktop',
  // Off: desktop GPUs composite fine, and enabling it costs a full buffer copy
  // per frame (and has caused blank canvases on some drivers).
  preserveDrawingBuffer: false,
  // `<html>`: letterbox-free and universally supported.
  softwareKeyboard: false,
};

const MOBILE: PlatformProfile = {
  name: 'mobile',
  // On: the mobile compositor discards the buffer when entering fullscreen, and
  // the idle frame loop does not redraw it — the glass goes black.
  preserveDrawingBuffer: true,
  softwareKeyboard: true,
};

/** Resolve the profile for this session. Evaluated once at startup. */
export function resolvePlatformProfile(): PlatformProfile {
  return isTouchDevice() ? MOBILE : DESKTOP;
}

/** Ready-made profiles, exported for tests. */
export const PLATFORM_PROFILES = { desktop: DESKTOP, mobile: MOBILE } as const;
