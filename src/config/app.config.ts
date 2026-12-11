/**
 * Application-level configuration.
 *
 * Values here describe *how the page behaves*, never the artwork. The background
 * artwork itself is a fixed, read-only asset (src/assets/background.jpg) and the
 * settings below may not alter its pixels.
 */

import backgroundUrl from '../assets/background.jpg?url';

export const APP_CONFIG = {
  /**
   * ORIGINAL artwork — the user's finished Minecraft scene, used verbatim.
   *
   * The native size is only a fallback: BackgroundManager reads the real
   * dimensions from the decoded <img> (`naturalWidth`/`naturalHeight`), so the
   * layout stays correct even if the asset is ever re-exported at another size.
   * Never re-generate, crop, recolour or stylise this file.
   */
  background: {
    src: backgroundUrl,
    /** Fallback used only if the image has not decoded yet. */
    nativeWidth: 2730,
    nativeHeight: 1535,
  },

  /** Page-level behaviour */
  page: {
    /** Hide the DOM hint bubble after the terminal has been activated. */
    hideHintOnActivate: true,
    /** Stop the terminal clock and rendering while the tab is hidden. */
    pauseWhenHidden: true,
    /** Upper bound on the WebGL drawing-buffer pixel ratio. */
    maxPixelRatio: 2,
  },

  /** Debug affordances. */
  debug: {
    /** `?debug=1` exposes the debug API for the automated acceptance run. */
    exposeDebugApi: true,
  },
} as const;
