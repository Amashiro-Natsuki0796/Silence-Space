/**
 * Device detection + rotate hint tests.
 *
 * These guard the two rules that are easy to get wrong and hard to notice:
 *   • a narrow DESKTOP window must never be told to rotate,
 *   • a touch device in portrait always must be.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isPortrait,
  isTouchDevice,
  prefersSoftwareKeyboard,
  shouldShowRotateHint,
} from '../device.ts';

/**
 * Stub the browser globals these helpers read.
 *
 * The suite runs in the plain node environment (no jsdom dependency), so the
 * globals are installed by hand with vi.stubGlobal. Stubbing is enough here
 * because the helpers only read a handful of scalar values.
 */
function setEnvironment(options: {
  touchPoints?: number;
  coarse?: boolean;
  width?: number;
  height?: number;
}): void {
  const { touchPoints = 0, coarse = false, width = 1024, height = 768 } = options;

  // The helper reads `window.matchMedia`, so it must be attached to the stubbed
  // window object rather than only to the global scope.
  const matchMedia = (query: string) => ({
    matches: query === '(pointer: coarse)' ? coarse : false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
    onchange: null,
  });

  vi.stubGlobal('window', { innerWidth: width, innerHeight: height, matchMedia });
  vi.stubGlobal('navigator', { maxTouchPoints: touchPoints });
  vi.stubGlobal('matchMedia', matchMedia);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isTouchDevice', () => {
  it('is false for a desktop with no touch points', () => {
    setEnvironment({ touchPoints: 0, coarse: false });
    expect(isTouchDevice()).toBe(false);
  });

  it('is true when the device reports touch points', () => {
    setEnvironment({ touchPoints: 5 });
    expect(isTouchDevice()).toBe(true);
  });

  it('is true for a coarse primary pointer even with no reported points', () => {
    // e.g. some Android devices report maxTouchPoints but no touchstart chain.
    setEnvironment({ touchPoints: 0, coarse: true });
    expect(isTouchDevice()).toBe(true);
  });
});

describe('isPortrait', () => {
  it('detects a taller-than-wide viewport', () => {
    setEnvironment({ width: 390, height: 844 });
    expect(isPortrait()).toBe(true);
  });

  it('detects landscape', () => {
    setEnvironment({ width: 844, height: 390 });
    expect(isPortrait()).toBe(false);
  });

  it('treats a square viewport as landscape (not needing the prompt)', () => {
    setEnvironment({ width: 600, height: 600 });
    expect(isPortrait()).toBe(false);
  });
});

describe('shouldShowRotateHint', () => {
  it('shows the prompt on a phone held in portrait', () => {
    setEnvironment({ touchPoints: 5, width: 390, height: 844 });
    expect(shouldShowRotateHint()).toBe(true);
  });

  it('hides the prompt once the phone is rotated', () => {
    setEnvironment({ touchPoints: 5, width: 844, height: 390 });
    expect(shouldShowRotateHint()).toBe(false);
  });

  it('shows the prompt on a portrait tablet wider than the old 900px breakpoint', () => {
    // Regression: the CSS media query used to cap at 900px, so an iPad in
    // portrait (1024px wide) never got the hint.
    setEnvironment({ touchPoints: 5, width: 1024, height: 1366 });
    expect(shouldShowRotateHint()).toBe(true);
  });

  it('never nags a narrow desktop window', () => {
    // The important negative case: a desktop user who simply made the window
    // tall and narrow must not be told to rotate their device.
    setEnvironment({ touchPoints: 0, coarse: false, width: 500, height: 900 });
    expect(shouldShowRotateHint()).toBe(false);
  });
});

describe('prefersSoftwareKeyboard', () => {
  it('is true on touch devices', () => {
    setEnvironment({ touchPoints: 2 });
    expect(prefersSoftwareKeyboard()).toBe(true);
  });

  it('is false on desktop', () => {
    setEnvironment({ touchPoints: 0, coarse: false });
    expect(prefersSoftwareKeyboard()).toBe(false);
  });
});
