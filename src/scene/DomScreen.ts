/**
 * DomScreen — draws the terminal onto the CRT glass with a plain DOM <canvas>.
 *
 * Why this exists
 * ───────────────
 * The terminal used to be a WebGL quad carrying a CanvasTexture. On mobile that
 * path failed in a way that could not be diagnosed from the outside: the layout,
 * drawing buffer, texture size and GL context all measured correct, yet the glass
 * rendered empty in fullscreen and only recovered on exit. Twenty-odd attempts to
 * fix it (buffer preservation, context-loss hooks, compositor layers, rAF
 * watchdogs, premultiplied alpha, fullscreen targets) did not help.
 *
 * The artwork itself is a plain <img> and never had this problem, which is the
 * clue: DOM compositing is reliable on that device, WebGL is not. So the screen is
 * now a DOM element too.
 *
 * How the pose is reproduced without WebGL
 * ────────────────────────────────────────
 * The glass is a rectangle seen in perspective. We keep the solved 3D pose for its
 * geometry, project its four corners through the camera into CSS pixels, then map
 * the canvas rectangle onto those corners with a CSS `matrix3d` — i.e. a projective
 * (homography) transform. That reproduces the same sheared/foreshortened quad the
 * GPU used to draw, with no GPU involved.
 *
 * Benefits beyond the bug
 * ───────────────────────
 *  • No texture upload: the terminal canvas IS the visible element, so a repaint is
 *    visible immediately. The whole class of "texture not re-uploaded" bugs is gone.
 *  • Works identically in fullscreen, in an iframe and in an in-app webview.
 */

import * as THREE from 'three';
import type { BackgroundManager } from './BackgroundManager.ts';
import type { CameraManager } from './CameraManager.ts';
import type { ScreenQuad } from './ScreenQuad.ts';

/** Corners of the glass in CSS pixels, relative to the artwork wrapper. */
interface CornerQuad {
  tl: [number, number];
  tr: [number, number];
  br: [number, number];
  bl: [number, number];
}

/**
 * Solve the 2D projective transform that maps four source points to four
 * destination points.
 *
 * The result `[a,b,c,d,e,f,g,h]` satisfies
 *     x' = (a·x + b·y + c) / (g·x + h·y + 1)
 *     y' = (d·x + e·y + f) / (g·x + h·y + 1)
 * which is exactly what a CSS `matrix3d` can express, including the perspective
 * division.
 */
function solveHomography(
  src: ReadonlyArray<readonly [number, number]>,
  dst: ReadonlyArray<readonly [number, number]>,
): number[] | null {
  // 8 equations, 8 unknowns.
  const A: number[][] = [];
  for (let i = 0; i < 4; i += 1) {
    const [x, y] = src[i]!;
    const [u, v] = dst[i]!;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }

  // Gaussian elimination with partial pivoting.
  for (let col = 0; col < 8; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < 8; row += 1) {
      if (Math.abs(A[row]![col]!) > Math.abs(A[pivot]![col]!)) pivot = row;
    }
    if (Math.abs(A[pivot]![col]!) < 1e-12) return null;
    if (pivot !== col) {
      const tmp = A[pivot]!;
      A[pivot] = A[col]!;
      A[col] = tmp;
    }
    const p = A[col]![col]!;
    for (let k = col; k <= 8; k += 1) A[col]![k] = A[col]![k]! / p;
    for (let row = 0; row < 8; row += 1) {
      if (row === col) continue;
      const f = A[row]![col]!;
      if (f === 0) continue;
      for (let k = col; k <= 8; k += 1) A[row]![k] = A[row]![k]! - f * A[col]![k]!;
    }
  }

  return A.map((row) => row[8]!);
}

export class DomScreen {
  /** Wrapper that carries the projected transform. */
  public readonly root: HTMLDivElement;

  private readonly canvas: HTMLCanvasElement;

  private readonly blackout: HTMLDivElement;

  private readonly background: BackgroundManager;

  private readonly camera: CameraManager;

  private readonly quad: ScreenQuad;

  private showCanvas = true;

  private covered = false;

  private lastTransform = '';

  constructor(
    terminalCanvas: HTMLCanvasElement,
    container: HTMLElement,
    background: BackgroundManager,
    camera: CameraManager,
    quad: ScreenQuad,
  ) {
    this.canvas = terminalCanvas;
    this.background = background;
    this.camera = camera;
    this.quad = quad;

    this.root = document.createElement('div');
    this.root.className = 'dom-screen';
    this.root.setAttribute('aria-hidden', 'true');

    // The terminal canvas is moved straight into the DOM: it IS the visible screen
    // from now on, so a repaint needs no upload step.
    this.canvas.classList.add('dom-screen__canvas');
    this.root.appendChild(this.canvas);

    this.blackout = document.createElement('div');
    this.blackout.className = 'dom-screen__blackout';
    this.root.appendChild(this.blackout);

    container.appendChild(this.root);
    this.update();
  }

  /** Recompute the projected quad and apply it. Call after any layout/pose change. */
  update(): void {
    const buffer = this.canvas;
    // Source box for the homography = the canvas's own pixel grid. The transform
    // maps that grid onto the projected corners, so the element's CSS size and the
    // homography's source size MUST be the same numbers — they are both `width`/
    // `height` here. (An earlier version set the CSS size in device pixels while
    // projecting into CSS pixels, which scaled the screen by the device pixel ratio
    // on high-DPI phones and pushed it outside the glass.)
    const width = buffer.width || 1;
    const height = buffer.height || 1;

    this.root.style.width = `${width}px`;
    this.root.style.height = `${height}px`;

    const corners = this.computeCorners();
    if (!corners) {
      this.root.style.transform = 'none';
      return;
    }

    // Map the canvas's own pixel box onto the projected corners. The homography
    // already carries any scale/shear/perspective, so the destination corners are
    // used verbatim — no extra offset maths is needed here.
    const h = solveHomography(
      [
        [0, 0],
        [width, 0],
        [width, height],
        [0, height],
      ],
      [corners.tl, corners.tr, corners.br, corners.bl],
    );
    if (!h) {
      this.root.style.transform = 'none';
      return;
    }

    const [a, b, c, d, e, f, g, hh] = h as [number, number, number, number, number, number, number, number];
    // Debug: expose the destination corners and matrix for diagnostics.
    (this.root as HTMLDivElement & { __corners?: CornerQuad }).__corners = corners;
    // Column-major CSS matrix3d. The last row supplies the projective denominator.
    const transform =
      `matrix3d(${a},${d},0,${g},` +
      ` ${b},${e},0,${hh},` +
      ` 0,0,1,0,` +
      ` ${c},${f},0,1)`;
    if (transform !== this.lastTransform) {
      this.lastTransform = transform;
      this.root.style.transform = transform;
    }
  }

  setVisible(visible: boolean): void {
    this.showCanvas = visible;
    this.syncDisplay();
  }

  setBlackedOut(covered: boolean): void {
    this.covered = covered;
    this.syncDisplay();
  }

  /** Kept for API compatibility: the DOM canvas needs no upload. */
  markTextureDirty(): void {
    // No-op by design — the canvas is the visible element.
  }

  private syncDisplay(): void {
    // The wrapper must be present if either the live screen or the blackout plate
    // is meant to be visible; otherwise the artwork's own painted screen shows.
    this.root.style.display = this.showCanvas || this.covered ? 'block' : 'none';
    this.canvas.style.visibility = this.showCanvas ? 'visible' : 'hidden';
    this.blackout.style.display = this.covered ? 'block' : 'none';
  }

  /** Project the glass corners into CSS pixels of the untransformed artwork box. */
  private computeCorners(): CornerQuad | null {
    const mesh = this.quad.mesh;
    mesh.updateMatrixWorld(true);

    const camera = this.camera.camera;
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();

    const geometry = mesh.geometry as THREE.PlaneGeometry;
    const halfW = geometry.parameters.width / 2;
    const halfH = geometry.parameters.height / 2;

    // `layoutRect` deliberately EXCLUDES the user's zoom/pan: the wrapper this
    // element lives in already carries that CSS transform, so including it here
    // would apply the zoom twice.
    const rect = this.background.layoutRect;
    if (rect.width <= 0 || rect.height <= 0) return null;

    const project = (lx: number, ly: number): [number, number] => {
      const p = new THREE.Vector3(lx, ly, 0).applyMatrix4(mesh.matrixWorld).project(camera);
      return [
        rect.left + (p.x * 0.5 + 0.5) * rect.width,
        rect.top + (0.5 - p.y * 0.5) * rect.height,
      ];
    };

    return {
      tl: project(-halfW, halfH),
      tr: project(halfW, halfH),
      br: project(halfW, -halfH),
      bl: project(-halfW, -halfH),
    };
  }

  dispose(): void {
    this.root.remove();
  }
}
