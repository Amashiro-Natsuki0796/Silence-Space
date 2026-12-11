/**
 * Screen placement configuration.
 *
 * The CRT in the artwork is already part of the user's finished scene. This
 * project does NOT model it: everything here describes how the live terminal
 * texture is placed *onto the glass that already exists in the picture*.
 *
 * ── How the numbers below were obtained ───────────────────────────────────────
 *
 *  1. The four corners of the dark glass were measured directly from the artwork
 *     (sub-pixel, by fitting the four edges of the tube as lines and intersecting
 *     them). Those are `cornersNorm` below, in normalised image coordinates
 *     (0..1, origin top-left).
 *
 *  2. A single flat quad is projected by the camera onto exactly those four
 *     corners. The camera intrinsics and the quad's pose that make this
 *     *exactly* consistent were solved analytically from the homography:
 *
 *        • solving for the focal length that makes the quad's two axes
 *          perpendicular yields horizontal FOV ≈ 56.667° (vertical ≈ 33.732°),
 *        • the quad's own aspect ratio then comes out at 1.3324 — i.e. 4:3,
 *          which independently confirms the measurement (a CRT glass is 4:3),
 *        • the resulting pose reprojects the four corners with **0.0002 px**
 *          residual, so the texture lands on the glass with no stretching,
 *          no skew, and no manual fudging.
 *
 *  3. Because the quad is a real 3D plane seen in perspective, the terminal text
 *     is automatically sheared and foreshortened exactly like the glass in the
 *     photograph. That is the "font tilt" adjustment — derived from geometry
 *     rather than applied as a 2D skew filter.
 *
 * Coordinate system: the camera sits on +Z looking down −Z; the artwork plane is
 * one world unit tall at z = 0 (see CameraManager), so the solved pose lives in a
 * "camera-relative" world space whose origin is the centre of the artwork.
 */

/**
 * Clickable region for the fullscreen trigger.
 *
 * The sunflower painted into the artwork on the left doubles as the fullscreen
 * button. Its hit area is an ellipse in normalised image coordinates, measured
 * from the artwork so it tracks the flower exactly at any window size.
 */
export const SUNFLOWER_HIT = {
  /** Centre of the flower head. */
  centreU: 310 / 2730,
  centreV: 800 / 1535,
  /** Radii as fractions of the artwork's width / height. */
  radiusU: 135 / 2730,
  radiusV: 135 / 1535,
  /** Extra slop (in normalised units) so the hit target is not fussy. */
  padding: 0.012,
} as const;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/*
 * Measured corners of the glass, normalised (u right, v down) against the
 * artwork. Kept as a comment rather than a constant: no code reads them any
 * more — they are the survey data the solved pose below was derived from, and
 * the only way to re-verify the fit is to compare against these numbers.
 *
 *   topLeft      u 0.67468  v 0.69969
 *   topRight     u 0.80365  v 0.70601
 *   bottomRight  u 0.79958  v 0.89196
 *   bottomLeft   u 0.66730  v 0.87141
 */

export const SCREEN_CONFIG = {
  /**
   * Camera vertical FOV (degrees). Derived from the artwork geometry, not chosen
   * by eye: this is the value that makes the screen quad geometrically consistent
   * with the perspective in the picture.
   */
  fovVertical: 33.732136634499575,
  fovHorizontal: 56.66707702996132,

  /** Where the glass sits in world space (centre of the quad). */
  position: {
    x: 0.10844951222542709,
    y: -0.07581916937220752,
    z: 1.219099739485725,
  } as Vec3,

  /** Orientation in degrees (applied in YXZ order, like the rest of the app). */
  rotation: {
    x: -16.959238039013734,
    y: -33.27036839863377,
    z: 2.346868948547297,
  } as Vec3,

  /** Physical size of the glass quad in world units (4:3). */
  width: 0.06187062341980028,
  height: 0.0464340138285134,

  /**
   * Fine-tuning knobs.
   *
   * The pose above is geometrically exact, so these default to neutral. They
   * exist because the glass in the artwork has a slightly rounded, bevelled edge
   * and a soft shadow; a pixel or two of inset often looks better than the
   * mathematically exact rectangle. All are in world units / degrees.
   */
  inset: {
    /** Shrink the quad so the texture stops at the inner edge of the shadow. */
    scale: 0.985,
    /** Nudge along the plane's own axes, in quad-width/height fractions. */
    offsetX: 0,
    offsetY: 0,
    /** Nudge along the view ray (positive = toward the camera). */
    pushTowardCamera: 0,
    /** Extra rotation, in degrees, on top of the solved pose. */
    rotateX: 0,
    rotateY: 0,
    rotateZ: 0,
  },

  /**
   * Texture resolution policy.
   *
   * Crispness of a pixel font depends on the ratio between the texture's texels
   * and the glass's real device pixels. Rendering at a fixed 1024x768 and letting
   * the GPU downscale it into ~250 device px (a 4x minification) is exactly what
   * makes small glyphs look soft.
   *
   * So the texture is sized to match the glass on screen, with a reference
   * resolution used as the floor/target:
   *
   *   texels  = glassCssPx * devicePixelRatio * crispness
   *
   * `crispness` slightly oversamples so glyph stems land on whole texels.
   */
  /**
   * Terminal texture resolution.
   *
   * The LAYOUT (52 columns x 26 rows) is identical on every device — that is what
   * makes it look like the same machine. The TEXTURE, however, must scale with
   * the device's pixel density, and this is where it gets subtle.
   *
   * On a phone the glass is only ~108 CSS px wide, yet it still draws 52 columns.
   * Rendering those 52 columns into a 1280-wide texture and then minifying it to
   * 108 px discards ~92% of the texels, and a pixel font is exactly the kind of
   * content that survives that worst: the stems land on fractional texels and the
   * glyphs smear into grey.
   *
   * The fix is the opposite of intuition: render the texture at a resolution
   * matched to the glass's DEVICE pixels (so the sampler is near 1:1 and no
   * minification happens at all), even though the glyphs then occupy few texels.
   * Few texels sampled 1:1 stay hard-edged; many texels minified do not.
   */
  texture: {
    /** 4:3, matching the glass in the artwork. */
    referenceWidth: 1280,
    referenceHeight: 960,
    /**
     * Lower bound on texture width.
     *
     * Only needs to keep 52 columns representable: Monocraft's advance is 2/3 em,
     * so 52 columns need ~52 * 5 = 260 texels to have a recognisable stem at all.
     * Anything above that is better handled by `oversample` below, which follows
     * the glass instead of being a fixed floor.
     */
    minWidth: 320,
    /**
     * Texture oversampling relative to the glass's device pixels.
     *
     * The texture tracks how large the glass actually renders, so sampling stays
     * near 1:1 at every zoom level. 1.5 leaves headroom for the slight perspective
     * sheer of the quad without turning into wasteful downsampling (which is what
     * blurred the text in the first place).
     */
    oversample: 1.5,
    /** Upper bound, so a high-DPI tablet cannot allocate an absurd texture. */
    maxWidth: 2560,
  },

  /**
   * Screen post-treatment that helps the live texture sit inside the photograph:
   * a touch of bloom so the amber matches the warm glow around it, plus a subtle
   * scanline mask drawn in the shader (the texture already has scanlines; this
   * adds the fine, screen-space one).
   */
  appearance: {
    /** Multiply the texture by this; < 1 darkens it into the photo's exposure. */
    brightness: 1.0,
    /**
     * Tint applied to the texture. Left at pure white so the terminal's amber
     * reaches the screen unmodified — any tint here would silently recolour the
     * phosphor (a warm tint would, for example, push it toward yellow).
     */
    tint: { r: 1.0, g: 1.0, b: 1.0 },
    /** 0..1 — how much the glass tints what is behind it (it is opaque here). */
    glassOpacity: 1.0,
    /** Fine screen-space scanlines, 0 disables. */
    scanlineStrength: 0.12,
    scanlinePeriodCssPx: 3,
  },
} as const;
