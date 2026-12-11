/**
 * CameraManager
 *
 * A fixed perspective camera that reproduces the first-person viewpoint of the
 * original screenshot. The camera never moves at runtime; it is only reconfigured
 * (aspect) when the viewport changes.
 *
 * Framing maths
 * ─────────────
 * The background artwork is the reference plane at z = 0. It is exactly one
 * world unit TALL, so the camera is placed at the distance
 * where the projected height of the plane equals the viewport height:
 *
 *     visibleHeightAtZ0 = 2 * distance * tan(fovY / 2)  =  1
 *     ⇒ distance = 0.5 / tan(fovY / 2)
 *
 * Therefore:
 *   • y ∈ [−0.5, +0.5] at z = 0 maps exactly onto the visible artwork height,
 *   • x ∈ [−aspect/2, +aspect/2] maps exactly onto its width,
 *   • anything at z > 0 is magnified by the classic 1/(1 − z/distance) factor,
 *     which is what lets the screen quad sit in perspective "inside" the picture.
 *
 * The FOV is VERTICAL (Three.js convention). Its value is not a design choice:
 * it is solved from the artwork so that the CRT glass in the picture is
 * geometrically consistent with one perspective camera (see screen.config.ts).
 */

import * as THREE from 'three';
import { SCREEN_CONFIG } from '../config/screen.config.ts';

export class CameraManager {
  public readonly camera: THREE.PerspectiveCamera;

  /** Distance from the camera to the artwork plane (z = 0). */
  public readonly planeDistance: number;

  constructor() {
    // The vertical FOV is SOLVED from the artwork, not chosen by eye: it is the
    // value that makes the CRT glass in the picture geometrically consistent
    // with a single perspective camera (see screen.config.ts).
    const fov = SCREEN_CONFIG.fovVertical;
    this.camera = new THREE.PerspectiveCamera(fov, 16 / 9, 0.001, 100);

    const halfFovRad = THREE.MathUtils.degToRad(fov) / 2;
    // The artwork plane is 1 world unit tall.
    this.planeDistance = 0.5 / Math.tan(halfFovRad);

    this.reset();
  }

  /** Restore the fixed first-person pose. */
  reset(): void {
    // Fixed first-person viewpoint: no offset, no movement at runtime.
    this.camera.position.set(0, 0, this.planeDistance);
    this.camera.rotation.set(0, 0, 0);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld(true);
  }

  /** Keep the projection consistent with the canvas aspect. Position is fixed. */
  setAspect(aspect: number): void {
    if (!Number.isFinite(aspect) || aspect <= 0) return;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Projected magnification for an object at depth `z` (z > 0 is toward the
   * viewer). Used by the pose tools to reason about placement.
   */
  magnificationAt(z: number): number {
    return this.planeDistance / (this.planeDistance - z);
  }

  get distance(): number {
    return this.camera.position.z;
  }

  dispose(): void {
    // A camera owns no GPU resources.
  }
}
