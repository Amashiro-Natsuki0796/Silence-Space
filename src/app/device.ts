/**
 * Device / environment detection.
 *
 * These helpers answer one question each and are deliberately conservative: the
 * goal is not to fingerprint the visitor, but to decide whether the CRT should
 * ask them to rotate the device or expect an on-screen keyboard.
 *
 * Why not pure CSS
 * ────────────────
 * A `@media (orientation: portrait)` rule cannot tell a phone from a narrow
 * desktop window, and it misses portrait tablets because of the width breakpoint.
 * The overlay has to appear on real touch devices in portrait — and must NOT
 * appear when someone simply narrows their desktop browser — so the decision
 * needs a touch check, which CSS cannot express reliably.
 */

/** True when the device exposes a touch digitizer as its primary pointer. */
export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  // `maxTouchPoints` catches iPads that report a desktop UA.
  const touchPoints = navigator.maxTouchPoints ?? 0;
  if (touchPoints > 0) return true;
  return window.matchMedia('(pointer: coarse)').matches;
}

/** True when the viewport is taller than it is wide. */
export function isPortrait(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerHeight > window.innerWidth;
}

/**
 * Should the "rotate to landscape" overlay be shown?
 *
 * Only on touch devices held in portrait. A desktop window that happens to be
 * narrow keeps the normal (clipped) layout instead of being nagged.
 */
export function shouldShowRotateHint(): boolean {
  return isTouchDevice() && isPortrait();
}

/** True when an on-screen keyboard is likely, so the glass must focus an input. */
export function prefersSoftwareKeyboard(): boolean {
  return isTouchDevice();
}
