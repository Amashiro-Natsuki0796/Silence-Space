/**
 * ViewportController — wheel zoom, drag pan, and terminal scroll routing.
 *
 * Responsibilities
 * ────────────────
 *  • Wheel over the CRT glass  → scroll the terminal buffer.
 *  • Wheel anywhere else       → zoom the whole scene about the pointer.
 *  • Drag                      → pan the scene.
 *
 * The critical constraint
 * ───────────────────────
 * The CRT glass is painted INTO the artwork, and the terminal quad is a separate
 * transparent WebGL layer aligned to the background rectangle. If zoom/pan were
 * applied to only one of them, the live text would slide off the painted glass.
 *
 * So both layers receive the SAME CSS transform. The transform is applied to the
 * stage's artwork wrapper, which contains the <img> and the <canvas>; because the
 * canvas is already pixel-aligned to the image rectangle, one shared transform
 * keeps them locked together at every zoom level and offset.
 *
 * The transform is also mirrored into BackgroundManager.layout()'s coordinate
 * space, so hit-testing (the sunflower fullscreen target) keeps working through
 * `BackgroundManager.currentRect`, which reports the *transformed* rect.
 */

export interface ViewportControllerOptions {
  /** Wrapper element that holds the artwork image + WebGL canvas. */
  transformTarget: HTMLElement;
  /** Element that receives the gestures (the stage). */
  gestureLayer: HTMLElement;
  /** Maps a viewport point to a terminal-scroll decision. */
  isOverTerminal(clientX: number, clientY: number): boolean;
  /** Scroll the terminal by `deltaRows`; may be negative. */
  onTerminalScroll(deltaRows: number): void;
  /** Called whenever the view transform changes. */
  onTransformChange(): void;
  /** Called when a drag begins/ends (used to suppress the CRT click). */
  onDragStateChange?(dragging: boolean): void;
  /**
   * Optional starting view, applied once on construction.
   *
   * Used on phones: the CRT is a small part of a wide artwork, so at the default
   * fit its glass is only ~90 px wide — far too little for 52 columns of text.
   * Starting zoomed toward the screen makes the terminal legible without
   * changing the layout.
   */
  initialView?: { scale: number; centreX: number; centreY: number };
}

export interface ViewTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

/**
 * Zoom range. The scene is never shrunk below its fitting size — shrinking would
 * expose the letterbox and make the artwork smaller than the window for no
 * benefit. Zooming in past 4x turns the 2730px artwork into visible mosaic.
 */
const MIN_SCALE = 1;
const MAX_SCALE = 4;
const ZOOM_STEP = 1.12;

export class ViewportController {
  private transform: ViewTransform = { scale: 1, offsetX: 0, offsetY: 0 };

  private readonly options: ViewportControllerOptions;

  private readonly disposers: Array<() => void> = [];

  private dragging = false;

  private dragStart = { x: 0, y: 0, offsetX: 0, offsetY: 0 };

  private movedDuringDrag = false;

  private applied = '';

  /**
   * The pointer currently down, if any.
   *
   * Deliberately a single slot rather than a set: accumulating ids would let a
   * missed `pointerup` (from an automated event, a cancelled gesture, or a
   * release outside the layer) make every later drag look like a pinch. Tracking
   * one id means a stale value is always overwritten by the next press.
   */
  private activePointerId: number | null = null;

  /** Live pointers, used to measure a two-finger pinch. */
  private readonly pointers = new Map<number, { x: number; y: number }>();

  /** Distance between the two fingers when the current pinch began. */
  private pinchStartDistance = 0;

  /** Scene scale when the current pinch began. */
  private pinchStartScale = 1;

  private pinching = false;

  /** Accumulated wheel delta for the terminal, so trackpads feel natural. */
  private wheelAccumulator = 0;

  constructor(options: ViewportControllerOptions) {
    this.options = options;
    this.bind();
    if (options.initialView) this.applyInitialView(options.initialView);
  }

  /**
   * Zoom so that a viewport point ends up centred.
   *
   * `centreX/centreY` are in viewport pixels. The maths mirrors `zoomAt()`, then
   * shifts the point to the middle of the screen.
   */
  applyInitialView(view: { scale: number; centreX: number; centreY: number }): void {
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.scale));
    this.transform.scale = scale;

    // Move the target point to the viewport centre, accounting for the scale
    // about the centre that `applyTransform` performs.
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const px = view.centreX - cx;
    const py = view.centreY - cy;
    this.transform.offsetX = -px * scale;
    this.transform.offsetY = -py * scale;

    this.clampOffset();
    this.applyTransform();
  }

  /** Current scale, for the host to decide whether the glass is legible. */
  get scale(): number {
    return this.transform.scale;
  }

  /** Current zoom/pan. */
  get current(): ViewTransform {
    return { ...this.transform };
  }

  /** True while a pan gesture is in progress. */
  get isDragging(): boolean {
    return this.dragging;
  }

  /** Reset to the untouched, fitting view. */
  reset(): void {
    this.transform = { scale: 1, offsetX: 0, offsetY: 0 };
    this.applyTransform();
  }

  /** Re-apply the bounds after a viewport change (keeps a pan legal). */
  revalidate(): void {
    this.clampOffset();
    this.applyTransform();
  }

  dispose(): void {
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
  }

  // ─────────────────────────────────────────────────────────────── internals

  private bind(): void {
    // ── Wheel: terminal scroll inside the glass, zoom outside ─────────────
    const onWheel = (event: WheelEvent): void => {
      // Normalise: line mode (~3 lines per notch) and page mode.
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
      const delta = event.deltaY * unit;

      if (this.options.isOverTerminal(event.clientX, event.clientY)) {
        event.preventDefault();
        this.wheelAccumulator += delta;
        // One terminal row per ~40 px of wheel/trackpad travel.
        const rows = Math.trunc(this.wheelAccumulator / 40);
        if (rows !== 0) {
          this.wheelAccumulator -= rows * 40;
          this.options.onTerminalScroll(-rows);
        }
        return;
      }

      event.preventDefault();
      this.zoomAt(event.clientX, event.clientY, delta < 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
    };
    this.options.gestureLayer.addEventListener('wheel', onWheel, { passive: false });
    this.disposers.push(() => this.options.gestureLayer.removeEventListener('wheel', onWheel));

    // ── Pan: drag anywhere that is not the terminal ───────────────────────
    const onPointerDown = (event: PointerEvent): void => {
      this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

      // ── Second finger: begin a pinch-zoom of the scene ─────────────────
      if (this.pointers.size === 2) {
        // Abandon any one-finger pan: the gesture has become a pinch.
        if (this.dragging) {
          this.dragging = false;
          this.options.onDragStateChange?.(false);
          this.options.gestureLayer.style.cursor = '';
        }
        const [a, b] = [...this.pointers.values()];
        if (a && b) {
          this.pinchStartDistance = Math.hypot(b.x - a.x, b.y - a.y);
          this.pinchStartScale = this.transform.scale;
          this.pinching = this.pinchStartDistance > 0;
        }
        return;
      }

      // Three or more fingers: ignore entirely.
      if (this.pointers.size > 2) return;

      this.activePointerId = event.pointerId;

      if (event.button !== 0) return;
      if (this.options.isOverTerminal(event.clientX, event.clientY)) return;
      this.dragging = true;
      this.movedDuringDrag = false;
      this.dragStart = {
        x: event.clientX,
        y: event.clientY,
        offsetX: this.transform.offsetX,
        offsetY: this.transform.offsetY,
      };
      this.options.gestureLayer.setPointerCapture?.(event.pointerId);
      this.options.onDragStateChange?.(true);
      this.options.gestureLayer.style.cursor = 'grabbing';
    };

    const onPointerMove = (event: PointerEvent): void => {
      // Track every finger so the pinch maths always has fresh positions.
      if (this.pointers.has(event.pointerId)) {
        this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      }

      // ── Pinch-zoom the scene ──────────────────────────────────────────
      if (this.pinching && this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        if (!a || !b || this.pinchStartDistance <= 0) return;

        const distance = Math.hypot(b.x - a.x, b.y - a.y);
        const factor = distance / this.pinchStartDistance;

        // Zoom about the midpoint between the fingers, mirroring how the desktop
        // wheel zooms about the cursor.
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;

        const target = Math.min(MAX_SCALE, Math.max(MIN_SCALE, this.pinchStartScale * factor));
        if (target !== this.transform.scale) {
          this.zoomAt(midX, midY, target / this.transform.scale);
        }
        return;
      }

      if (!this.dragging) return;
      const dx = event.clientX - this.dragStart.x;
      const dy = event.clientY - this.dragStart.y;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) this.movedDuringDrag = true;
      this.transform.offsetX = this.dragStart.offsetX + dx;
      this.transform.offsetY = this.dragStart.offsetY + dy;
      // Clamp live so the scene can never be pulled off its edges mid-drag.
      this.clampOffset();
      this.applyTransform();
    };

    const endDrag = (event: PointerEvent): void => {
      this.pointers.delete(event.pointerId);
      if (this.activePointerId === event.pointerId) this.activePointerId = null;

      // A pinch ends as soon as either finger lifts.
      if (this.pinching && this.pointers.size < 2) {
        this.pinching = false;
        this.pinchStartDistance = 0;
      }

      if (!this.dragging) return;
      this.dragging = false;
      this.options.gestureLayer.releasePointerCapture?.(event.pointerId);
      this.options.onDragStateChange?.(false);
      this.options.gestureLayer.style.cursor = '';
      // Clamp the offset back into a sane range for the current zoom.
      this.clampOffset();
      this.applyTransform();
    };

    // A pointer that never delivers `pointerup` (capture lost, window blurred,
    // browser gesture cancelled) would otherwise stay registered and make every
    // later single-finger drag look like a pinch. Clear the set defensively.
    const clearPointers = (): void => {
      this.activePointerId = null;
      this.pointers.clear();
      this.pinching = false;
      this.pinchStartDistance = 0;
      if (this.dragging) {
        this.dragging = false;
        this.options.onDragStateChange?.(false);
        this.options.gestureLayer.style.cursor = '';
      }
    };
    this.options.gestureLayer.addEventListener('lostpointercapture', clearPointers);
    window.addEventListener('blur', clearPointers);
    this.disposers.push(() => {
      this.options.gestureLayer.removeEventListener('lostpointercapture', clearPointers);
      window.removeEventListener('blur', clearPointers);
    });

    this.options.gestureLayer.addEventListener('pointerdown', onPointerDown);
    this.options.gestureLayer.addEventListener('pointermove', onPointerMove);
    // Listen for release on the WINDOW, not just the gesture layer. A pointer can
    // be released outside the element (or after the layer lost capture), and a
    // missed `pointerup` leaves a stale id behind — which then makes the next
    // ordinary drag look like a multi-touch pinch and silently does nothing.
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    this.disposers.push(() => {
      this.options.gestureLayer.removeEventListener('pointerdown', onPointerDown);
      this.options.gestureLayer.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
    });

    // ── Double-click a non-terminal area to reset the view ────────────────
    const onDoubleClick = (event: MouseEvent): void => {
      if (this.options.isOverTerminal(event.clientX, event.clientY)) return;
      this.reset();
    };
    this.options.gestureLayer.addEventListener('dblclick', onDoubleClick);
    this.disposers.push(() => this.options.gestureLayer.removeEventListener('dblclick', onDoubleClick));
  }

  /** Zoom keeping the point under the cursor stationary. */
  private zoomAt(clientX: number, clientY: number, factor: number): void {
    const previous = this.transform.scale;
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, previous * factor));
    if (next === previous) return;

    // The transform is applied about the stage centre, so convert the pointer
    // into that coordinate space before compensating.
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const px = clientX - cx;
    const py = clientY - cy;

    const ratio = next / previous;
    this.transform.offsetX = px - (px - this.transform.offsetX) * ratio;
    this.transform.offsetY = py - (py - this.transform.offsetY) * ratio;
    this.transform.scale = next;

    this.clampOffset();
    this.applyTransform();
  }

  /**
   * Keep the artwork covering the window: no gaps at any edge.
   *
   * The transform is applied about the viewport centre, so at scale s the
   * artwork extends `(s − 1) · size / 2` beyond each edge. Panning may consume
   * exactly that overhang and not one pixel more — otherwise a black gap would
   * appear at the edge of the scene.
   */
  private clampOffset(): void {
    const overflowX = Math.max(0, (window.innerWidth * (this.transform.scale - 1)) / 2);
    const overflowY = Math.max(0, (window.innerHeight * (this.transform.scale - 1)) / 2);
    this.transform.offsetX = Math.max(-overflowX, Math.min(overflowX, this.transform.offsetX));
    this.transform.offsetY = Math.max(-overflowY, Math.min(overflowY, this.transform.offsetY));
  }

  private applyTransform(): void {
    const { scale, offsetX, offsetY } = this.transform;
    const identity = scale === 1 && offsetX === 0 && offsetY === 0;

    // At the identity view, write NO transform at all.
    //
    // `translate3d(...)` (even with all-zero values) forces the element onto its
    // own GPU compositor layer. This wrapper contains the WebGL canvas, and mobile
    // browsers rebuild the layer tree when entering fullscreen — a promoted layer
    // comes back blank, which is exactly the "artwork fine, CRT glass black"
    // symptom. Only transform when there is a transform to apply.
    const css = identity
      ? ''
      : `translate3d(${offsetX.toFixed(2)}px, ${offsetY.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
    // Skip redundant writes: this runs on every pointermove.
    if (css === this.applied) return;
    this.applied = css;

    this.options.transformTarget.style.transform = css;
    this.options.transformTarget.style.transformOrigin = 'center center';
    this.options.onTransformChange();
  }

  /** True when the last drag actually moved (so a following click is not a tap). */
  get didDrag(): boolean {
    return this.movedDuringDrag;
  }
}
