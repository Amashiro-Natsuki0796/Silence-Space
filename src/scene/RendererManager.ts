/**
 * RendererManager
 *
 * A transparent WebGL canvas that is aligned pixel-for-pixel with the background
 * image rectangle computed by BackgroundManager.
 *
 * Key properties:
 *  • alpha: true and a fully transparent clear colour, so the untouched DOM
 *    background is visible wherever nothing is drawn;
 *  • the canvas CSS box matches the background rect exactly (no stretch, no
 *    letterbox mismatch);
 *  • the drawing buffer is sized in device pixels for crisp text;
 *  • rendering is on-demand: `requestRender()` schedules one frame, so an idle
 *    scene costs nothing.
 */

import * as THREE from 'three';
import { resolvePlatformProfile, type PlatformProfile } from '../app/platform.ts';
import { APP_CONFIG } from '../config/app.config.ts';
import type { Rect } from './BackgroundManager.ts';

export class RendererManager {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly canvas: HTMLCanvasElement;

  private rect: Rect = { left: 0, top: 0, width: 1, height: 1 };

  private pixelRatio = 1;

  private rafHandle = 0;

  /** Backup timer that draws a frame when rAF is starved (see `requestRender`). */
  private watchdogHandle = 0;

  /** True from `requestRender()` until the frame is actually drawn. */
  private framePending = false;

  private disposed = false;

  private renderCallback: (() => void) | null = null;

  private resizeCallback: (() => void) | null = null;

  /**
   * True while the GPU context is lost.
   *
   * Mobile browsers routinely drop the WebGL context when the page enters or
   * leaves fullscreen, because the compositor rebuilds its layers. The canvas
   * then stays permanently blank until the context is restored AND a fresh frame
   * is drawn — which is exactly the "black in fullscreen, fine once you exit"
   * symptom. Nothing was listening for these events before.
   */
  private contextLost = false;

  /** Platform-specific renderer settings (see src/app/platform.ts). */
  private readonly platform: PlatformProfile;

  constructor(canvas: HTMLCanvasElement, options: PlatformProfile = resolvePlatformProfile()) {
    this.canvas = canvas;
    this.platform = options;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      // Premultiplied alpha is the browser-native format for a composited canvas.
      // With `false`, the browser must un-premultiply the buffer every frame; on
      // several mobile compositors that path produced a canvas that read as fully
      // transparent (or black) once the layer tree was rebuilt for fullscreen —
      // the artwork showed through, the glass did not. `true` is the safe default
      // for a transparent overlay.
      premultipliedAlpha: true,
      // Comes from the platform profile, not from a guessed condition:
      // touch devices keep the buffer (their compositor discards it on
      // fullscreen), desktop does not (it costs a copy per frame and has caused
      // driver glitches). See src/app/platform.ts for the reasoning.
      preserveDrawingBuffer: options.preserveDrawingBuffer,
      powerPreference: 'high-performance',
      // No colour-management interference with the artwork.
      failIfMajorPerformanceCaveat: false,
    });

    // ── Context loss handling ─────────────────────────────────────────────
    // `preventDefault()` on `webglcontextlost` is REQUIRED: without it the
    // browser never fires `webglcontextrestored` and the canvas is dead for good.
    canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);

    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.autoClear = true;
    this.renderer.setPixelRatio(1);
  }

  private readonly onContextLost = (event: Event): void => {
    // Keep the page alive and tell the browser we intend to recover.
    event.preventDefault();
    this.contextLost = true;
    console.warn('[crt] WebGL context lost — waiting for restore');
  };

  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    console.info('[crt] WebGL context restored — redrawing');
    // Size and content must be re-established: the restore gives a blank buffer.
    this.resizeCallback?.();
    this.requestRender();
  };

  /** True while the GPU context is unavailable. */
  get isContextLost(): boolean {
    return this.contextLost;
  }

  /** The platform profile this renderer was built with. */
  get platformProfile(): PlatformProfile {
    return this.platform;
  }

  get gl(): THREE.WebGLRenderer {
    return this.renderer;
  }

  get currentRect(): Rect {
    return { ...this.rect };
  }

  /** Called once per scheduled frame. */
  setRenderCallback(callback: () => void): void {
    this.renderCallback = callback;
  }

  setResizeCallback(callback: () => void): void {
    this.resizeCallback = callback;
  }

  /**
   * Align the canvas to the background rectangle. `rect` is in CSS pixels inside
   * the stage; the canvas is absolutely positioned to that exact box.
   */
  applyLayout(rect: Rect): void {
    this.rect = { ...rect };

    const style = this.canvas.style;
    style.left = `${rect.left}px`;
    style.top = `${rect.top}px`;
    style.width = `${rect.width}px`;
    style.height = `${rect.height}px`;

    const maxRatio = Math.min(window.devicePixelRatio || 1, APP_CONFIG.page.maxPixelRatio);
    this.pixelRatio = Math.max(1, maxRatio);

    const bufferWidth = Math.max(1, Math.round(rect.width * this.pixelRatio));
    const bufferHeight = Math.max(1, Math.round(rect.height * this.pixelRatio));

    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(rect.width, rect.height, false);

    // setSize with updateStyle=false already sizes the buffer from the pixel
    // ratio; clamp to the rounded values for exactness.
    if (this.renderer.domElement.width !== bufferWidth || this.renderer.domElement.height !== bufferHeight) {
      this.renderer.setSize(rect.width, rect.height, false);
    }

    this.resizeCallback?.();
    this.requestRender();
  }

  /** Schedule exactly one frame (coalesces multiple calls per frame). */
  requestRender(): void {
    if (this.disposed || this.framePending) return;
    this.framePending = true;

    this.rafHandle = requestAnimationFrame(() => {
      this.rafHandle = 0;
      this.framePending = false;
      if (this.disposed) return;
      this.renderCallback?.();
    });

    // Timer fallback for rAF starvation.
    //
    // While a page enters/leaves fullscreen, mobile browsers can suspend
    // `requestAnimationFrame` entirely (the transition owns the compositor). A
    // frame scheduled then is never delivered, so the canvas keeps showing the
    // pre-fullscreen contents — the CRT looked black even though the layout, the
    // drawing buffer and the WebGL context were all perfectly healthy.
    // This timer guarantees the frame is drawn even when rAF is paused; the
    // duplicate draw is cheap because `rafHandle` is cleared either way.
    if (this.watchdogHandle !== 0) return;
    this.watchdogHandle = window.setTimeout(() => {
      this.watchdogHandle = 0;
      // Still pending means rAF never delivered the frame (it is suspended during
      // fullscreen transitions). Draw it ourselves so the canvas is not left stale.
      if (this.disposed || !this.framePending) return;
      if (this.rafHandle !== 0) cancelAnimationFrame(this.rafHandle);
      this.rafHandle = 0;
      this.framePending = false;
      this.renderCallback?.();
    }, 90);
  }

  /**
   * Draw one frame IMMEDIATELY, bypassing rAF.
   *
   * `requestRender()` defers to `requestAnimationFrame`, which a browser can pause
   * or drop while the page enters or leaves fullscreen. On mobile that left the
   * canvas showing a stale (black) buffer until something else forced a frame —
   * the terminal was clearly printing, just not being drawn. A synchronous draw
   * on those transitions guarantees the new size is presented at once.
   */
  renderNow(): void {
    if (this.disposed) return;
    // Drawing into a lost context is a no-op (and logs warnings); skip it.
    if (this.contextLost) return;
    if (this.rafHandle !== 0) {
      cancelAnimationFrame(this.rafHandle);
      this.rafHandle = 0;
    }
    this.renderCallback?.();
  }

  /** True when a frame is already scheduled. */
  get isFrameScheduled(): boolean {
    return this.rafHandle !== 0;
  }

  render(scene: THREE.Scene, camera: THREE.Camera): void {
    if (this.disposed) return;
    if (this.contextLost) return;
    this.renderer.render(scene, camera);
  }

  get aspect(): number {
    const { width, height } = this.rect;
    return height > 0 ? width / height : 16 / 9;
  }

  get cssSize(): { width: number; height: number } {
    return { width: this.rect.width, height: this.rect.height };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafHandle !== 0) {
      cancelAnimationFrame(this.rafHandle);
      this.rafHandle = 0;
    }
    if (this.watchdogHandle !== 0) {
      window.clearTimeout(this.watchdogHandle);
      this.watchdogHandle = 0;
    }
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
