/**
 * Application entry point.
 *
 * Boot order matters:
 *   1. wait for the ORIGINAL artwork to decode (it is never regenerated),
 *   2. lay the artwork out with a contain fit and mirror that rect onto the
 *      transparent WebGL canvas,
 *   3. build the scene + CRT,
 *   4. start the terminal and wire input,
 *   5. start the on-demand render loop.
 */

import '@fontsource/monocraft/latin-400.css';

import { APP_CONFIG } from './config/app.config.ts';
import { BackgroundManager } from './scene/BackgroundManager.ts';
import { CameraManager } from './scene/CameraManager.ts';
import { SceneManager } from './scene/SceneManager.ts';
import { RendererManager } from './scene/RendererManager.ts';
import { CRTApp } from './app/CRTApp.ts';
import { AnimationLoop } from './scene/AnimationLoop.ts';
import { FullscreenController } from './app/FullscreenController.ts';
import { ViewportController } from './app/ViewportController.ts';
import { RotateHintController } from './app/RotateHintController.ts';
import { resolvePlatformProfile } from './app/platform.ts';

async function bootstrap(): Promise<void> {
  const stageElement = requireElement<HTMLDivElement>('stage');

  // One profile decides every desktop/mobile difference (see app/platform.ts).
  // Reading it once and passing it down keeps the two platforms independent:
  // a mobile-only setting can no longer leak into desktop behaviour.
  const platform = resolvePlatformProfile();
  const backgroundImg = requireElement<HTMLImageElement>('scene-background');
  const webglCanvas = requireElement<HTMLCanvasElement>('scene-webgl');
  const hint = document.getElementById('terminal-hint');
  const veil = document.getElementById('loading-veil');

  // ── Frosted veil schedule ──────────────────────────────────────────────
  // Started HERE, before any `await`, so the timing is measured from page load
  // and not from "after the app finished booting" (that delay made a 500 ms hold
  // actually fire at ~1.6 s).
  //
  // Two independent knobs:
  //   HOLD — how long the frosted sheet simply sits there (page "loading").
  //   FADE — how long the glass takes to dissolve into the sharp scene.
  // HOLD stays short so the page never feels slow; FADE is long because the slow
  // clearing IS the effect. FADE must match the CSS transition duration.
  if (veil) {
    const HOLD_MS = 500;
    const FADE_MS = 2600;
    const veilElement = veil;

    window.setTimeout(() => {
      veilElement.classList.add('is-hidden');
      // Remove only after the fade so it can never tint a later screenshot.
      window.setTimeout(() => veilElement.remove(), FADE_MS + 120);
    }, HOLD_MS);
  }

  const interactionLayer = document.getElementById('interaction-layer');
  const rotateOverlay = document.getElementById('rotate-overlay');
  let viewport: ViewportController | null = null;
  const fullscreenPrompt = document.getElementById('fullscreen-hint');
  // Declared before `applyLayout` (which reads it) and assigned later: `applyLayout`
  // runs during bootstrap, so a `const` here would be in its temporal dead zone.
  let fullscreen: FullscreenController | null = null;
  const artworkLayer = requireElement<HTMLDivElement>('scene-artwork');

  // ── Stage 1: original background + transparent WebGL layer ──────────────
  const background = new BackgroundManager(backgroundImg);
  const camera = new CameraManager();
  const scene = new SceneManager();
  const renderer = new RendererManager(webglCanvas, platform);

  await background.load();

  // ── Stage 2..6: CRT model + terminal application ────────────────────────
  // ── Rotate hint (touch devices in portrait) ─────────────────────────────
  // Created before the app so the prompt covers the scene immediately on load,
  // rather than appearing after the boot animation has started.
  let rotateHint: RotateHintController | null = null;

  const app = new CRTApp({ scene, camera, renderer, background, artworkLayer, hint, interactionLayer });

  // ── Mobile: tap the glass to raise the on-screen keyboard ───────────────
  // Handled here (not in the app) because iOS requires the focus() call to happen
  // inside the user gesture, and only the top-level pointer handler is guaranteed
  // to be. Powering on also goes through this path: the first tap lights the CRT
  // and, once the shell is ready, the next tap opens the keyboard.
  if (platform.softwareKeyboard && interactionLayer) {
    interactionLayer.addEventListener(
      'pointerdown',
      (event) => {
        if (!app.isOverTerminal(event.clientX, event.clientY)) return;
        app.focusForKeyboard();
      },
      { passive: true },
    );
  }
  app.mount();

  /**
   * Current viewport size, in CSS pixels.
   *
   * Measured from the stage element rather than `window.innerWidth/innerHeight`.
   * In fullscreen those window properties can lag the actual layout (and on some
   * mobile browsers keep reporting the pre-fullscreen size), which left the WebGL
   * canvas at its old dimensions while the page itself was fullscreen — the scene
   * rendered into a stale buffer and the CRT showed nothing. The stage is a
   * `fixed` element that always matches the real viewport, so measuring it is the
   * reliable source.
   */
  /**
   * The size the scene should be laid out for.
   *
   * In fullscreen the reliable number is the FULLSCREEN ELEMENT's own box, not
   * `window.innerWidth/innerHeight` and not `visualViewport`: on mobile those keep
   * reporting the pre-fullscreen (or URL-bar-reduced) size while the element
   * already fills the screen. Laying out from the wrong size produced a canvas
   * that was correctly rendered yet did not cover the glass — the black CRT.
   */
  /**
   * The viewport size to lay the scene out for, in CSS pixels.
   *
   * Measured from `#stage`, which is `position: fixed; inset: 0` and therefore
   * always matches whatever the browser actually gave the page. `window.innerWidth`
   * can lag during a fullscreen transition, and `screen.width` is in DEVICE pixels
   * on high-DPI phones (not comparable with CSS layout units) — both gave wrong
   * numbers here in earlier attempts.
   */
  const viewportSize = (): { width: number; height: number } => {
    const width = stageElement.clientWidth || window.innerWidth;
    const height = stageElement.clientHeight || window.innerHeight;
    return { width: Math.max(1, width), height: Math.max(1, height) };
  };

  const applyLayout = (): void => {
    const size = viewportSize();
    // ALWAYS contain-fit, fullscreen included.
    //
    // `cover` was tried in immersive mode and crops the artwork's edges — the user
    // explicitly rejected that ("画面被裁剪"). The scene is a finished painting, so
    // it must never be cropped; letterbox bars are the acceptable trade.
    const rect = background.layout(size.width, size.height);
    renderer.applyLayout(rect);
    camera.setAspect(renderer.aspect);
    app.onViewportChanged();
    // A pan that was legal at the old size may now expose an edge.
    viewport?.revalidate();
    // Resizing the drawing buffer CLEARS it. The terminal content itself did not
    // change, so the normal dirty-check would skip the repaint and the glass
    // would sit blank until something else changed — the fullscreen black screen.
    // Draw one frame synchronously so the resized buffer is never left empty.
    renderer.renderNow();
  };

  /**
   * The terminal clock and the renderer are driven separately:
   *  • the AnimationLoop ticks at a steady ~33 Hz so the typewriter never stalls
   *    when rAF is throttled (background tab, embedded frame, automation),
   *  • a WebGL frame is only requested when the tick reports a visible change,
   *    and RendererManager coalesces those requests through rAF.
   */
  renderer.setRenderCallback(() => {
    renderer.render(scene.scene, camera.camera);
  });

  // ── Rebuild state after a WebGL context restore ────────────────────────
  // A restored context comes back with an EMPTY GPU state: every uploaded texture
  // is gone. Mobile browsers drop the context when the compositor rebuilds its
  // layers for fullscreen, and without this hook nothing re-uploaded the terminal
  // texture — the CRT stayed black in fullscreen and only recovered on exit.
  //
  // NOTE: this callback is invoked from `RendererManager.applyLayout()`, so it
  // must NOT call `applyLayout()` again — doing so recursed until the stack blew
  // up (RangeError) and the whole page failed to boot. Rebuilding the texture is
  // all that is required; the layout that triggered it has already been applied.
  renderer.setResizeCallback(() => {
    app.forceTextureRepaint();
  });

  const loop = new AnimationLoop({
    tick: () => {
      const { needsRender } = app.frame();
      if (needsRender) renderer.requestRender();
      return needsRender;
    },
  }, { intervalMs: 30, pauseWhenHidden: APP_CONFIG.page.pauseWhenHidden });

  applyLayout();
  loop.start();
  window.addEventListener('resize', applyLayout, { passive: true });
  window.addEventListener('orientationchange', applyLayout, { passive: true });
  // Mobile browsers resize the VISUAL viewport (URL bar collapse, on-screen
  // keyboard, fullscreen) without always firing `resize` on the window. Watching
  // it keeps the canvas matched to what is actually on screen.
  window.visualViewport?.addEventListener('resize', applyLayout, { passive: true });

  await app.start();

  // ── Sunflower = fullscreen button ───────────────────────────────────────
  // The flower is part of the artwork, so its hit area is mapped from normalised
  // image coordinates; clicking it toggles fullscreen (a click is the only
  // gesture browsers reliably accept for this).
  fullscreen = new FullscreenController({
    background,
    // Per-platform (see app/platform.ts): mobile fullscreens `#stage`, desktop
    // fullscreens `<html>`. This is the setting that decides whether the mobile
    // glass survives the fullscreen compositor rebuild — it must stay split.
    target: document.documentElement,
    hitLayer: interactionLayer ?? (document.getElementById('stage') as HTMLElement),
    prompt: fullscreenPrompt,
    // Entering/leaving fullscreen resizes the viewport, but mobile browsers do
    // NOT reliably fire `resize` for it (the change is in the visual viewport,
    // and some in-app browsers never dispatch one at all). Without this the WebGL
    // canvas keeps its old size while the page reports a new one — the scene
    // renders into a stale buffer and the screen simply stays black until the
    // user leaves fullscreen. Re-run the layout explicitly on every transition.
    onChange: () => {
      // Two paths converge here:
      //  • the CSS immersive class applies instantly, and
      //  • the native Fullscreen API animates the viewport over several frames.
      // Re-lay-out now, then across the transition, so the canvas always ends up
      // matching the real viewport no matter how the browser paces it.
      applyLayout();
      renderer.renderNow();
      requestAnimationFrame(() => {
        applyLayout();
        renderer.renderNow();
      });
      for (const delay of [80, 200, 450]) {
        window.setTimeout(() => {
          applyLayout();
          renderer.renderNow();
        }, delay);
      }
    },
  });
  fullscreen.showInitialPrompt();

  // ── Wheel zoom / drag pan / terminal scroll ────────────────────────────
  // One transform drives BOTH the artwork and the WebGL canvas (they share
  // #scene-artwork), so the live terminal stays locked to the painted glass at
  // any zoom level. The controller also routes wheel events: inside the glass
  // they scroll the terminal, everywhere else they zoom.
  // Re-sync the terminal texture after the scene zoom settles. A pinch emits a
  // transform change per pointer move, and rebuilding a 2-3 MP canvas each time
  // would stutter, so coalesce them into one rebuild per quiet period.
  let textureRefreshTimer = 0;
  const scheduleTextureRefresh = (): void => {
    window.clearTimeout(textureRefreshTimer);
    textureRefreshTimer = window.setTimeout(() => {
      app.onViewportChanged();
    }, 140);
  };

  rotateHint = new RotateHintController({ overlay: rotateOverlay });

  // One view for every device: the same fit, the same zoom range, the same
  // gestures. Mobile gets no special initial view — the visitor zooms with a
  // pinch if they want a closer look, exactly like using the wheel on desktop.
  viewport = new ViewportController({
    transformTarget: artworkLayer,
    gestureLayer: interactionLayer ?? (document.getElementById('stage') as HTMLElement),
    isOverTerminal: (clientX, clientY) => app.isOverTerminal(clientX, clientY),
    onTerminalScroll: (deltaRows) => {
      app.scrollTerminal(deltaRows);
    },
    onTransformChange: () => {
      // Mirror the transform into the background manager so hit-testing (the
      // sunflower) follows the zoomed/panned artwork.
      //
      // NOTE: this can fire from INSIDE the constructor (`initialView`), before
      // the local binding exists. `controller` is assigned immediately after, and
      // the initial view is re-applied below — so guard rather than read it.
      if (!viewport) return;
      const t = viewport.current;
      background.setViewTransform(t.scale, t.offsetX, t.offsetY);

      // The glass now covers `scale`x more device pixels, so the texture must be
      // regenerated at the higher density or the zoom simply magnifies a blurry
      // image. Throttled: a pinch fires this on every pointer move.
      scheduleTextureRefresh();
    },
  });
  // Push the real transform and re-sync the texture for it.
  {
    const t = viewport.current;
    background.setViewTransform(t.scale, t.offsetX, t.offsetY);
    app.onViewportChanged();
  }

  // ── Teardown ────────────────────────────────────────────────────────────
  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    loop.stop();
    window.removeEventListener('resize', applyLayout);
    window.removeEventListener('orientationchange', applyLayout);
    window.visualViewport?.removeEventListener('resize', applyLayout);
    viewport?.dispose();
    rotateHint?.dispose();
    fullscreen.dispose();
    app.dispose();
    renderer.dispose();
    scene.dispose();
    camera.dispose();
    background.dispose();
  };
  window.addEventListener('pagehide', dispose, { once: true });
  window.addEventListener('beforeunload', dispose, { once: true });
  if (import.meta.hot) import.meta.hot.dispose(dispose);

  // ── On-device fullscreen diagnostics (?diag=1) ─────────────────────────
  // A phone cannot open devtools mid-gesture, so this prints the numbers that
  // decide whether the glass renders: viewport size, canvas size, texture size,
  // context state and the power state. Refresh the overlay live while toggling
  // fullscreen to see which value stops matching.
  if (new URLSearchParams(window.location.search).get('diag') === '1') {
    const box = document.createElement('pre');
    box.style.cssText = [
      'position:fixed', 'left:4px', 'top:4px', 'z-index:9999',
      'margin:0', 'padding:6px 8px', 'max-width:92vw',
      'background:rgba(0,0,0,.82)', 'color:#3f3', 'font:10px/1.35 monospace',
      'white-space:pre-wrap', 'pointer-events:none', 'border-radius:4px',
    ].join(';');
    // MUST live inside #stage: on touch devices the app fullscreens `#stage`, and
    // when an element is the fullscreen element the browser paints ONLY its
    // subtree. Attached to <body> (as before) the overlay disappeared the moment
    // fullscreen started — which is why the diagnostics could not be read exactly
    // when they were needed.
    (document.getElementById('stage') ?? document.body).appendChild(box);

    const glCanvas = renderer.canvas;
    const tick = (): void => {
      const stage = document.getElementById('stage');
      const tex = app.debug.renderer.textureSize;
      const rows = [
        `vv   ${window.visualViewport ? Math.round(window.visualViewport.width) + 'x' + Math.round(window.visualViewport.height) : 'n/a'}`,
        `win  ${window.innerWidth}x${window.innerHeight}`,
        `stg  ${stage?.clientWidth}x${stage?.clientHeight}`,
        `gl   ${glCanvas.style.width} ${glCanvas.style.height} buf ${glCanvas.width}x${glCanvas.height}`,
        `tex  ${tex.width}x${tex.height}`,
        `ctx  ${renderer.isContextLost ? 'LOST' : 'ok'}`,
        `glx  ${Math.round(glCanvas.getBoundingClientRect().left)},${Math.round(glCanvas.getBoundingClientRect().top)}`,
        `fs   ${document.fullscreenElement ? 'on' : 'off'}  vis ${document.visibilityState}`,
        `pow  ${app.powerState}`,
        `bo   ${app.debug.screen.blackout.visible ? 'ON' : 'off'}  mesh ${app.debug.screen.mesh.visible ? 'on' : 'OFF'}`,
        // Is the canvas FRAMEBUFFER actually non-blank? This separates "never
        // drew" from "drew but the compositor did not present it" — the two
        // remaining explanations for a black glass.
        `px   ${(() => {
          try {
            const gl = renderer.gl.getContext() as WebGLRenderingContext | null;
            if (!gl) return 'no-ctx';
            // Read a small strip across the CRT's screen area.
            const w = glCanvas.width;
            const h = glCanvas.height;
            const sw = Math.max(1, Math.min(64, w));
            const sh = Math.max(1, Math.min(64, h));
            const buf = new Uint8Array(sw * sh * 4);
            gl.readPixels(Math.floor(w * 0.7), Math.floor(h * 0.3), sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i += 4) sum += buf[i] + buf[i + 1] + buf[i + 2];
            return 'avg ' + Math.round(sum / (sw * sh * 3));
          } catch (e) {
            return 'err';
          }
        })()}`,
        `tf   ${document.getElementById('scene-artwork')?.style.transform || 'none'}`,
      ];
      box.textContent = rows.join('\n');
      window.setTimeout(tick, 250);
    };
    tick();
  }

  // Debug hooks for automated acceptance runs (?debug=1).
  const params = new URLSearchParams(window.location.search);
  if (APP_CONFIG.debug.exposeDebugApi && params.get('debug') === '1') {
    const debugTarget = window as unknown as Record<string, unknown>;
    debugTarget.__CRT_APP__ = app;
    debugTarget.__CRT_SCENE__ = { scene, camera, renderer, background, applyLayout };
    debugTarget.__CRT_FULLSCREEN__ = fullscreen;
    debugTarget.__CRT_VIEWPORT__ = viewport;
    document.body.classList.add('hide-ui');
    console.info('[crt] debug API exposed');

    // `?noscreen=1` hides the terminal quad. Used by the acceptance tooling to
    // capture the untouched artwork as a reference frame, so the pixel diff
    // isolates exactly the area the live terminal covers.
    if (params.get('noscreen') === '1' || params.get('nocrt') === '1') {
      // Hide the VISIBLE surface. The screen is a DOM element now, so hiding the
      // (unused) WebGL quad had no effect and the reference frame still contained
      // the terminal — which silently broke the pixel-diff mask.
      app.debug.domScreen.setVisible(false);
      app.debug.domScreen.setBlackedOut(false);
      renderer.requestRender();
      console.info('[crt] screen hidden for reference capture');
    }
  }
}

function requireElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing required element #${id}`);
  return element as T;
}

bootstrap().catch((error: unknown) => {
  console.error('[crt] bootstrap failed', error);
  // If the scene cannot start, say so instead of leaving the frost up forever.
  const veil = document.getElementById('loading-veil');
  if (veil) {
    veil.textContent = '启动失败: ' + (error instanceof Error ? error.message : String(error));
  }
});
