/**
 * ScreenQuad
 *
 * A single flat plane carrying the live terminal texture, posed so that its
 * perspective projection lands exactly on the CRT glass that already exists in
 * the user's artwork.
 *
 * Why a plane and not a model
 * ───────────────────────────
 * The scene's CRT is part of the finished painting; it is not geometry we own.
 * Re-modelling it would mean drawing a second, competing monitor on top of the
 * author's own. What the terminal actually needs is *one* surface: the glass.
 * A quad gives exactly that, and because the camera sees it in perspective, the
 * text is sheared and foreshortened to match the screen in the photograph for
 * free — the "tilt" is geometry, not a filter.
 *
 * The pose is solved, not eyeballed: see src/config/screen.config.ts for the
 * derivation (0.0002 px corner reprojection residual).
 */

import * as THREE from 'three';
import { SCREEN_CONFIG } from '../config/screen.config.ts';

export class ScreenQuad {
  /** Plane mesh carrying the terminal texture. */
  public readonly mesh: THREE.Mesh;

  /**
   * Opaque black plate covering the glass.
   *
   * The artwork already has a screenful of amber text painted onto it. To show a
   * genuinely DARK machine before power-on, that painted text has to be covered.
   * This plate sits just in front of the glass, is exactly the glass rectangle,
   * and is the only thing visible while the terminal is off — so the black is
   * black across the whole screen, not a texture showing stale content.
   *
   * It is separate from `mesh` on purpose: `mesh` always carries the live
   * terminal texture, so the two visibilities are independent.
   */
  public readonly blackout: THREE.Mesh;

  /** Texture wrapping the terminal canvas. */
  public readonly texture: THREE.CanvasTexture;

  private readonly material: THREE.MeshBasicMaterial;

  private readonly geometry: THREE.PlaneGeometry;

  constructor(canvas: HTMLCanvasElement) {
    const cfg = SCREEN_CONFIG;
    const inset = cfg.inset;

    this.geometry = new THREE.PlaneGeometry(
      cfg.width * inset.scale,
      cfg.height * inset.scale,
      1,
      1,
    );

    // ── Texture ──────────────────────────────────────────────────────────
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    // Sampling strategy, tuned for a pixel font on a SMALL glass.
    //
    // On a phone the glass is only ~108 CSS px wide but still draws 52 columns, so
    // the texture is necessarily minified. The question is HOW it is minified:
    //
    //   • LINEAR averaging turns each glyph into a grey smear — this is what made
    //     the terminal unreadable on a phone.
    //   • NEAREST picks single texels, so stems keep hard edges. The glyph may
    //     lose whole texels (looks coarser) but it stays LEGIBLE, which is the
    //     whole point of a pixel font.
    //   • Mipmaps must be off: they pre-average the glyphs before the sampler even
    //     runs, which is the smear again by another route.
    //
    // Linear magnification on the desktop keeps stems solid where the texture is
    // displayed at roughly 1:1 or slightly enlarged.
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.anisotropy = 1;
    this.texture.needsUpdate = true;

    // ── Material ─────────────────────────────────────────────────────────
    // Unlit and tone-mapping-exempt: the amber must arrive at exactly the
    // configured colour, with no lighting or colour management in between.
    this.material = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: false,
      opacity: cfg.appearance.glassOpacity,
      toneMapped: false,
      side: THREE.FrontSide,
      depthTest: true,
      depthWrite: true,
      color: new THREE.Color(
        cfg.appearance.tint.r * cfg.appearance.brightness,
        cfg.appearance.tint.g * cfg.appearance.brightness,
        cfg.appearance.tint.b * cfg.appearance.brightness,
      ),
    });

    // ── Blackout plate ──────────────────────────────────────────────────
    // Slightly in front of the glass along the quad's local +Z (toward the
    // viewer) so it always wins the depth test against the texture plane.
    this.blackout = new THREE.Mesh(
      new THREE.PlaneGeometry(cfg.width * inset.scale, cfg.height * inset.scale),
      new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false }),
    );
    this.blackout.name = 'ScreenBlackout';

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'ScreenQuad';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.applyPose();
    this.addBlackout();
  }

  /**
   * Cover (or uncover) the painted screen contents.
   *
   * `true` while the machine is dark so the artwork's own screenful of text does
   * not show through; `false` once the terminal texture owns the glass.
   */
  setBlackedOut(covered: boolean): void {
    this.blackout.visible = covered;
  }

  /** Attach the plate just above the texture plane, inheriting the pose. */
  private addBlackout(): void {
    // Parent it to the mesh so it inherits the exact same pose: the plate then
    // tracks the glass through every transform without duplicated maths.
    this.blackout.position.set(0, 0, 0.0006);
    this.blackout.renderOrder = 2;
    this.mesh.add(this.blackout);
    this.blackout.visible = false;
  }

  /** Push the configured pose onto the mesh (call after editing the config). */
  applyPose(): void {
    const cfg = SCREEN_CONFIG;
    const { position, rotation, inset } = cfg;

    const rad = THREE.MathUtils.degToRad;
    this.mesh.position.set(position.x, position.y, position.z);
    this.mesh.rotation.set(
      rad(rotation.x + inset.rotateX),
      rad(rotation.y + inset.rotateY),
      rad(rotation.z + inset.rotateZ),
      'YXZ',
    );

    // Offsets are expressed as fractions of the quad's own size and applied in
    // the quad's local frame, so they stay intuitive when the pose is re-solved.
    if (inset.offsetX !== 0 || inset.offsetY !== 0) {
      this.mesh.translateX(inset.offsetX * cfg.width * inset.scale);
      this.mesh.translateY(inset.offsetY * cfg.height * inset.scale);
    }
    if (inset.pushTowardCamera !== 0) {
      // Local +Z points at the camera for a front-facing quad.
      this.mesh.translateZ(inset.pushTowardCamera);
    }

    this.mesh.updateMatrixWorld(true);
  }

  /** Call after the terminal canvas has been repainted. */
  markTextureDirty(): void {
    this.texture.needsUpdate = true;
  }

  setVisible(visible: boolean): void {
    this.mesh.visible = visible;
  }

  dispose(): void {
    this.blackout.geometry.dispose();
    (this.blackout.material as THREE.Material).dispose();
    this.texture.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
