/**
 * SceneManager
 *
 * Owns the Three.js scene graph.
 *
 * There is deliberately NO lighting rig. The only 3D object in this project is
 * the screen quad, which uses an unlit material so the terminal's amber arrives
 * at exactly the configured colour. The artwork itself is never in this graph —
 * it lives in the DOM beneath a transparent canvas, so nothing here can modify
 * its pixels.
 */

import * as THREE from 'three';

export class SceneManager {
  public readonly scene: THREE.Scene;

  constructor() {
    this.scene = new THREE.Scene();
    // Transparent canvas: the DOM artwork must show through everywhere the
    // screen quad does not cover.
    this.scene.background = null;
  }

  add(object: THREE.Object3D): void {
    this.scene.add(object);
  }

  remove(object: THREE.Object3D): void {
    this.scene.remove(object);
  }

  dispose(): void {
    this.scene.clear();
  }
}
