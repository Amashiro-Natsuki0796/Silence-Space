/**
 * BackgroundManager
 *
 * Owns the ORIGINAL artwork element. This is the most safety-critical module in
 * the project: it is responsible for displaying `src/assets/background.jpg`
 * unmodified, at its native aspect ratio, with no cropping.
 *
 * Rules enforced here:
 *  • the <img> source is the original asset — never a canvas re-render,
 *  • sizing is pure contain-fit maths (uniform scale, centred),
 *  • no CSS filters, tints, blend modes or image-rendering overrides,
 *  • the resulting rectangle is published so the WebGL canvas can be aligned
 *    to it pixel-for-pixel.
 */

import { APP_CONFIG } from '../config/app.config.ts';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type BackgroundRectListener = (rect: Rect, viewport: { width: number; height: number }) => void;

export class BackgroundManager {
  public readonly element: HTMLImageElement;

  private readonly listeners = new Set<BackgroundRectListener>();

  private rect: Rect = { left: 0, top: 0, width: 0, height: 0 };

  /** Current viewport size, needed to reproduce CSS transform maths. */
  private viewport = { width: 1, height: 1 };

  /** Mirror of the CSS view transform applied to the artwork wrapper. */
  private view = { scale: 1, offsetX: 0, offsetY: 0 };

  private loaded = false;

  constructor(img: HTMLImageElement) {
    this.element = img;
    this.configureElement();
  }

  /** Begin loading the original artwork. */
  async load(): Promise<{ width: number; height: number }> {
    const { src } = APP_CONFIG.background;

    const done = new Promise<{ width: number; height: number }>((resolve, reject) => {
      const onLoad = (): void => {
        cleanup();
        this.loaded = true;
        resolve({
          width: this.element.naturalWidth,
          height: this.element.naturalHeight,
        });
      };
      const onError = (): void => {
        cleanup();
        reject(new Error(`Failed to load background image: ${src}`));
      };
      const cleanup = (): void => {
        this.element.removeEventListener('load', onLoad);
        this.element.removeEventListener('error', onError);
      };
      this.element.addEventListener('load', onLoad, { once: true });
      this.element.addEventListener('error', onError, { once: true });
    });

    if (this.element.getAttribute('src') !== src) {
      this.element.setAttribute('src', src);
    }
    // A cached image may already be complete before listeners attach.
    if (this.element.complete && this.element.naturalWidth > 0) {
      this.loaded = true;
      return Promise.resolve({
        width: this.element.naturalWidth,
        height: this.element.naturalHeight,
      });
    }
    return done;
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  /** Natural artwork size in pixels. */
  get naturalSize(): { width: number; height: number } {
    return {
      width: this.element.naturalWidth || APP_CONFIG.background.nativeWidth,
      height: this.element.naturalHeight || APP_CONFIG.background.nativeHeight,
    };
  }

  get aspectRatio(): number {
    const { width, height } = this.naturalSize;
    return height > 0 ? width / height : 16 / 9;
  }

  /**
   * Recompute the contain-fit rectangle for the current viewport and apply it to
   * the <img>. Returns the rectangle in CSS pixels relative to the stage.
   */
  layout(viewportWidth: number, viewportHeight: number): Rect {
    const aspect = this.aspectRatio;
    const viewportAspect = viewportHeight > 0 ? viewportWidth / viewportHeight : aspect;

    // Contain fit only: the artwork is NEVER cropped. This is the
    // background-protection contract, and it holds in fullscreen too — letterbox
    // bars are the acceptable price (a cropped painting is not).
    let width: number;
    let height: number;
    if (viewportAspect >= aspect) {
      height = viewportHeight;
      width = height * aspect;
    } else {
      width = viewportWidth;
      height = width / aspect;
    }

    // Round to whole CSS pixels so the WebGL canvas maps 1:1 onto the bitmap,
    // and re-centre on the (possibly odd) leftover pixels.
    width = Math.max(1, Math.round(width));
    height = Math.max(1, Math.round(height));

    const left = Math.round((viewportWidth - width) / 2);
    const top = Math.round((viewportHeight - height) / 2);

    this.viewport = { width: viewportWidth, height: viewportHeight };
    this.rect = { left, top, width, height };
    this.applyRect(this.rect);
    this.emit(viewportWidth, viewportHeight);
    return { ...this.rect };
  }

  /**
   * The artwork rectangle in *viewport* coordinates.
   *
   * Reports the rect AFTER the current view transform (zoom/pan), so hit-testing
   * against painted features (e.g. the sunflower) keeps working while the user
   * has zoomed or dragged. Pass `{ untransformed: true }` for the raw layout box.
   */
  get currentRect(): Rect {
    return this.transformedRect();
  }

  /** The raw contain-fit rect, before any view transform. */
  get layoutRect(): Rect {
    return { ...this.rect };
  }

  /**
   * Current view transform (zoom + pan), mirrored from ViewportController.
   * The transform is applied about the viewport centre by CSS, so the same
   * maths is reproduced here for coordinate mapping.
   */
  setViewTransform(scale: number, offsetX: number, offsetY: number): void {
    this.view = { scale, offsetX, offsetY };
  }

  /** Current view transform, for callers that must undo it (e.g. hit-testing). */
  getViewTransform(): { scale: number; offsetX: number; offsetY: number } {
    return { ...this.view };
  }

  /**
   * Map the layout rect through the view transform.
   *
   * CSS `transform: translate(...) scale(...)` with `transform-origin: center`
   * maps a point p to:  c + (p − c) · s + t   where c is the viewport centre.
   */
  private transformedRect(): Rect {
    const { scale, offsetX, offsetY } = this.view;
    if (scale === 1 && offsetX === 0 && offsetY === 0) return { ...this.rect };

    const cx = this.viewport.width / 2;
    const cy = this.viewport.height / 2;
    const left = cx + (this.rect.left - cx) * scale + offsetX;
    const top = cy + (this.rect.top - cy) * scale + offsetY;
    return { left, top, width: this.rect.width * scale, height: this.rect.height * scale };
  }

  /** Register a listener for layout changes (used by RendererManager). */
  onLayout(listener: BackgroundRectListener): () => void {
    this.listeners.add(listener);
    if (this.rect.width > 0) {
      listener({ ...this.rect }, { width: this.rect.width, height: this.rect.height });
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Convert a normalised image coordinate (u,v in 0..1) to CSS pixels. */
  imageToCss(u: number, v: number): { x: number; y: number } {
    // Uses the transformed rect so the mapping follows zoom/pan.
    const rect = this.transformedRect();
    return {
      x: rect.left + u * rect.width,
      y: rect.top + v * rect.height,
    };
  }

  dispose(): void {
    this.listeners.clear();
    this.element.removeAttribute('src');
  }

  // ─────────────────────────────────────────────────────────────── internals

  private configureElement(): void {
    const el = this.element;
    el.draggable = false;
    el.decoding = 'async';
    // Preserve the artwork verbatim: no filters, no blend modes, no tinting.
    el.style.filter = 'none';
    el.style.mixBlendMode = 'normal';
    el.style.opacity = '1';
    el.style.objectFit = 'fill'; // geometry already encodes the aspect ratio
    el.style.objectPosition = 'center center';
    el.style.transform = 'none';
    el.style.imageRendering = 'auto';
  }

  private applyRect(rect: Rect): void {
    const style = this.element.style;
    style.left = `${rect.left}px`;
    style.top = `${rect.top}px`;
    style.width = `${rect.width}px`;
    style.height = `${rect.height}px`;
  }

  private emit(viewportWidth: number, viewportHeight: number): void {
    for (const listener of this.listeners) {
      listener({ ...this.rect }, { width: viewportWidth, height: viewportHeight });
    }
  }
}
