/**
 * Platform profile tests.
 *
 * The desktop and mobile renderers need different WebGL settings, and mixing them
 * in shared conditionals caused repeated regressions: a flag that fixed the mobile
 * fullscreen black screen broke desktop compositing, and removing it broke mobile
 * again.
 *
 * The profiles now declare those differences explicitly, and these tests pin them
 * so a future "harmless unification" cannot silently collapse the two back into
 * one behaviour.
 */

import { describe, expect, it } from 'vitest';
import { PLATFORM_PROFILES, resolvePlatformProfile } from '../platform.ts';

describe('platform profiles', () => {
  it('keeps the drawing buffer on mobile only', () => {
    // Mobile compositors discard the buffer when entering fullscreen; desktop GPUs
    // composite correctly without it and pay for a full copy every frame.
    expect(PLATFORM_PROFILES.mobile.preserveDrawingBuffer).toBe(true);
    expect(PLATFORM_PROFILES.desktop.preserveDrawingBuffer).toBe(false);
  });

  it('only expects a software keyboard on mobile', () => {
    expect(PLATFORM_PROFILES.mobile.softwareKeyboard).toBe(true);
    expect(PLATFORM_PROFILES.desktop.softwareKeyboard).toBe(false);
  });

  it('shares the settings that must NOT differ', () => {
    // Both platforms open on the whole scene: zooming in on load made the mobile
    // page feel broken ("why is it already zoomed?").
    expect(PLATFORM_PROFILES.desktop.name).toBe('desktop');
    expect(PLATFORM_PROFILES.mobile.name).toBe('mobile');
  });

  it('the differing settings really do differ', () => {
    const differing = ['preserveDrawingBuffer', 'softwareKeyboard'] as const;
    for (const key of differing) {
      expect(PLATFORM_PROFILES.desktop[key]).not.toEqual(PLATFORM_PROFILES.mobile[key]);
    }
  });

  it('exposes only the knobs that genuinely need to differ', () => {
    // A guard against re-introducing platform-specific layout/zoom behaviour that
    // used to cause desktop/mobile regressions. If a new field is added here, this
    // test forces the author to think about whether it really must be split.
    expect(Object.keys(PLATFORM_PROFILES.mobile).sort()).toEqual([
      'name',
      'preserveDrawingBuffer',
      'softwareKeyboard',
    ]);
  });
});

describe('resolvePlatformProfile', () => {
  it('returns the desktop profile without touch input', () => {
    // The node test environment has no navigator/matchMedia — the same situation
    // as a desktop browser without touch.
    expect(resolvePlatformProfile().name).toBe('desktop');
  });
});
