/**
 * CRTApp — the application orchestrator.
 *
 * Wires the independent subsystems together:
 *
 *   SceneManager / CameraManager / RendererManager   → the transparent stage
 *   ScreenQuad                                        → the glass surface
 *   TerminalRenderer                                  → the canvas texture
 *   TerminalEmulator / Commands                       → shell behaviour
 *   LocalLoginEventRepository                         → login history
 *   TerminalInput                                     → keyboard capture
 *
 * It owns the frame loop and, crucially, the *dirty-flag* discipline: the canvas
 * texture is only re-uploaded when the terminal canvas actually changed, and the
 * WebGL frame is only requested when something is dirty. An idle terminal
 * therefore costs one repaint per cursor blink, not a full 60fps pipeline.
 */

import type { BackgroundManager } from '../scene/BackgroundManager.ts';
import type { CameraManager } from '../scene/CameraManager.ts';
import type { SceneManager } from '../scene/SceneManager.ts';
import type { RendererManager } from '../scene/RendererManager.ts';
import { APP_CONFIG } from '../config/app.config.ts';
import { SCREEN_CONFIG } from '../config/screen.config.ts';
import { TERMINAL_CONFIG } from '../config/terminal.config.ts';
import * as THREE from 'three';
import { ScreenQuad } from '../scene/ScreenQuad.ts';
import { DomScreen } from '../scene/DomScreen.ts';
import { TerminalRenderer } from '../terminal/TerminalRenderer.ts';
import { TerminalEmulator } from '../terminal/TerminalEmulator.ts';
import { TerminalInput } from '../terminal/TerminalInput.ts';
import { CommandRegistry, parseCommandLine } from '../terminal/CommandParser.ts';
import { createCommandRegistry } from '../terminal/commands/index.ts';
import { LocalLoginEventRepository } from '../data/LocalLoginEventRepository.ts';
import { recordSessionLogin } from '../data/SessionLogin.ts';
import { LOGIN_IDENTITY } from '../data/LoginEvent.ts';
import type { CommandContext, ShellIdentity, ShellSession } from '../terminal/commands/Command.ts';
import { BootController, type PowerState } from '../terminal/BootController.ts';
import { ProgramRunner } from './ProgramRunner.ts';
import type { InteractiveProgram, ProgramScreen } from '../terminal/programs/InteractiveProgram.ts';
import { createFileSystem } from '../data/virtualMachine.ts';
import { HOME_PATH } from '../data/virtualMachine.ts';

export interface CRTAppDependencies {
  scene: SceneManager;
  camera: CameraManager;
  renderer: RendererManager;
  background: BackgroundManager;
  /**
   * The artwork wrapper that carries the zoom/pan transform.
   *
   * The terminal screen is a DOM element inside it, so it inherits the same
   * transform as the artwork and stays locked to the painted glass.
   */
  artworkLayer: HTMLElement;
  /** Optional DOM hint element removed once the terminal is activated. */
  hint: HTMLElement | null;
  /**
   * Top-most pointer layer. It receives all clicks (it has to, so the painted
   * sunflower can be clicked), which makes it the element the terminal must
   * listen on to be activated.
   */
  interactionLayer?: HTMLElement | null;
}

const IDENTITY: ShellIdentity = {
  // The login record stays "Github login: A"; the shell prompt is the mirror of
  // it: user A on host Github, i.e. `A@Github:~$`.
  device: LOGIN_IDENTITY.device,
  user: LOGIN_IDENTITY.user,
  host: LOGIN_IDENTITY.device,
};

/** Aspect of the terminal texture: 4:3, matching the glass. */
const SCREEN_ASPECT = 4 / 3;

export class CRTApp {
  private readonly deps: CRTAppDependencies;

  private readonly repository: LocalLoginEventRepository;

  private readonly emulator: TerminalEmulator;

  private readonly terminalRenderer: TerminalRenderer;

  private readonly registry: CommandRegistry;

  private readonly screen: ScreenQuad;

  /**
   * The visible terminal surface (a DOM canvas, not a WebGL texture).
   *
   * `screen` is kept only for its solved geometry — its mesh is never added to the
   * scene. See DomScreen.ts for why the GPU path was abandoned on mobile.
   */
  private readonly domScreen: DomScreen;

  private readonly input: TerminalInput;

  private readonly hitArea: HTMLElement;

  private mounted = false;

  private lastFrameTime = 0;

  private cursorTimer = 0;

  private cursorVisible = true;

  private screenDirty = true;

  private isDisposed = false;

  private powerRamp = 0;

  private powerOnStartedAt = 0;

  private historyIndex = -1;

  private historyDraft = '';

  /** True while a command is executing / output is printing. */
  private executing = false;

  /** Power state machine: the CRT starts dark and boots on click. */
  private readonly boot: BootController;

  /** Hosts interactive programs (log / top / snake) on the glass. */
  private readonly programs: ProgramRunner;

  /** Shell session state (cwd + the simulated file tree). */
  private readonly session: ShellSession;

  /** When the simulated machine "booted", for uptime. */
  private bootedAt = 0;

  constructor(deps: CRTAppDependencies) {
    this.deps = deps;
    this.repository = new LocalLoginEventRepository();

    // ── Terminal canvas + renderer ──────────────────────────────────────
    // Start at the reference resolution; `syncTextureResolution()` then matches
    // it to the glass's real device pixels on every layout change.
    this.terminalRenderer = new TerminalRenderer({
      width: SCREEN_CONFIG.texture.referenceWidth,
      height: SCREEN_CONFIG.texture.referenceHeight,
      preferredColumns: TERMINAL_CONFIG.preferredColumns,
    });

    // ── Screen surface ──────────────────────────────────────────────────
    // `ScreenQuad` still solves the glass pose (its geometry drives the projection),
    // but its mesh is deliberately NOT added to the scene: the visible screen is a
    // DOM canvas on top of the artwork. WebGL-composited screens failed on mobile in
    // a way that resisted every diagnostic (see DomScreen.ts).
    this.screen = new ScreenQuad(this.terminalRenderer.canvas);
    this.screen.applyPose();
    this.domScreen = new DomScreen(
      this.terminalRenderer.canvas,
      deps.artworkLayer,
      deps.background,
      deps.camera,
      this.screen,
    );

    // ── Shell session ───────────────────────────────────────────────────
    // Must exist BEFORE the emulator: the emulator's initial prompt is derived
    // from the session's cwd.
    this.session = {
      cwd: HOME_PATH,
      root: createFileSystem(IDENTITY.user),
      home: HOME_PATH,
      uptimeMs: () => performance.now() - this.bootedAt,
    };

    // ── Emulator ────────────────────────────────────────────────────────
    this.emulator = new TerminalEmulator({
      columns: this.terminalRenderer.metrics.columns,
      prompt: this.promptText(),
      onChange: () => {
        this.screenDirty = true;
        this.deps.renderer.requestRender();
      },
    });

    // ── Boot state machine: the machine starts DARK ─────────────────────
    this.boot = new BootController({
      printer: this.emulator,
      onStateChange: (state) => this.onPowerStateChange(state),
      onLoginComplete: () => {
        this.bootedAt = performance.now();
        this.promptUpdated();
        this.deps.renderer.requestRender();
      },
    });
    // ── Interactive program host ────────────────────────────────────────
    // Owns the glass while `log` / `top` / `snake` run, and restores the prompt
    // once they stop (including via Ctrl+C).
    this.programs = new ProgramRunner({
      screen: this.createProgramScreen(),
      onExit: () => {
        // Drop the program's full-screen frame FIRST, otherwise the glass keeps
        // showing the last frame and the restored prompt is drawn into a screen
        // the program still owns.
        this.emulator.clearScreenFrame();
        this.emulator.setPromptVisible(true);
        this.emulator.clearInput();
        this.promptUpdated();
        this.screenDirty = true;
        this.deps.renderer.requestRender();
      },
    });

    // No shell exists before login: no prompt row, no blinking cursor.
    this.emulator.setPromptVisible(false);

    // Nothing is on the glass until the visitor presses the power button.
    this.domScreen.setVisible(false);

    // ── Command registry ────────────────────────────────────────────────
    this.registry = createCommandRegistry();

    // ── Input ───────────────────────────────────────────────────────────
    // Clicks are captured by #interaction-layer, which sits ABOVE the WebGL
    // canvas (it has to, so the sunflower can be clicked). Registering the
    // canvas as the hit element would therefore never fire — the terminal would
    // silently stop accepting keyboard input. The interaction layer is the
    // element that actually receives pointer events.
    this.hitArea = deps.interactionLayer ?? deps.renderer.canvas;

    this.input = new TerminalInput({
      hitElement: this.hitArea,
      // The interaction layer covers the whole window, so gate activation on the
      // glass itself: clicking the sky must not steal keyboard focus.
      isWithinHitArea: (clientX, clientY) => this.isOverTerminal(clientX, clientY),
      // A dark machine treats the first glass click as the POWER BUTTON. The
      // press is consumed here rather than focusing the input, so typing cannot
      // race the boot sequence.
      shouldSwallowPress: (clientX, clientY) => {
        if (!this.isOverTerminal(clientX, clientY)) return false;
        if (this.boot.isOff) {
          this.powerOn();
          // On a touch device the boot finishes ~10 s later, long after the user
          // gesture has ended, so the keyboard cannot be summoned here. The glass
          // is focused by the next tap instead (see below).
          return true;
        }
        // While booting the press is consumed: no shell exists yet.
        return !this.boot.isReady;
      },
      root: document.getElementById('stage') ?? document.body,
      handlers: {
        // While a program owns the glass every key belongs to it.
        onProgramKey: (key) => {
          if (!this.programs.isRunning) return false;
          this.programs.handleKey(key);
          return true;
        },
        onCharacter: (char) => {
          this.emulator.insertInput(char);
          this.resetHistoryNavigation();
        },
        onBackspace: () => {
          this.emulator.backspace();
          this.resetHistoryNavigation();
        },
        onEnter: () => {
          void this.submit();
        },
        onHistoryPrevious: () => this.navigateHistory(-1),
        onHistoryNext: () => this.navigateHistory(1),
        onClear: () => this.clearScreen(),
        onEscape: () => {
          this.emulator.clearInput();
          this.resetHistoryNavigation();
        },
        onActivity: () => this.resetCursorBlink(),
      },
      onActiveChange: (active) => {
        if (active && APP_CONFIG.page.hideHintOnActivate) {
          this.deps.hint?.classList.add('is-hidden');
        }
      },
    });
    // NOTE: the quad stays HIDDEN here — the machine powers on dark and only
    // `powerOn()` reveals the glass. (A stray `setVisible(true)` at the end of
    // this constructor used to undo the dark start.)
  }

  // ────────────────────────────────────────────────────────────────── lifecycle

  /** Attach the CRT to the scene (idempotent). */
  mount(): void {
    if (this.mounted) return;
    this.mounted = true;
    // The CRT starts DARK. The artwork already has amber text painted on its
    // screen, so a blackout plate covers the glass: the machine reads as
    // genuinely switched off until the visitor powers it on.
    this.domScreen.setVisible(true);
    this.domScreen.setBlackedOut(true);
  }

  /**
   * Prepare the machine: it stays DARK until the visitor presses power.
   *
   * The session login is recorded on page load (so `history` knows about this
   * visit), but nothing is printed — the glass is off.
   */
  async start(): Promise<void> {
    this.resizeTerminal();
    this.screen.applyPose();

    // Record exactly one login event for this page load (idempotent).
    await recordSessionLogin(this.repository, new Date());

    // Force a dark paint so the texture is not left showing stale content, then
    // hide the quad: the artwork shows through perfectly until power-on.
    this.screenDirty = true;
    this.deps.renderer.requestRender();
  }

  /**
   * Power the CRT on. Safe to call repeatedly: only the first press does
   * anything, and the boot proceeds on its own.
   */
  powerOn(): boolean {
    if (!this.boot.powerOn()) return false;
    // The tube stays black through the warm-up; the POST text is what lights it.
    // `onPowerStateChange('post')` drops the blackout.
    this.domScreen.setVisible(true);
    this.powerOnStartedAt = performance.now();
    this.powerRamp = 0;
    this.deps.renderer.requestRender();
    return true;
  }

  /** Current power state (drives the click hint and input gating). */
  get powerState(): PowerState {
    return this.boot.powerState;
  }

  /**
   * Focus the terminal so a mobile device raises its on-screen keyboard.
   *
   * MUST be called synchronously from a user gesture: iOS only opens the keyboard
   * while the gesture is still active, never afterwards.
   */
  focusForKeyboard(): void {
    if (!this.boot.isReady || this.programs.isRunning) return;
    this.input.activate();
  }

  /** True when the machine is dark and waiting for a click. */
  get isPoweredOff(): boolean {
    return this.boot.isOff;
  }

  /** Repaint the prompt from the live session (user@host:cwd). */
  private promptUpdated(): void {
    this.emulator.setPrompt(this.promptText());
    this.screenDirty = true;
    this.deps.renderer.requestRender();
  }

  /** Show/set the bottom-right activation hint (null hides it). */
  private updateHint(text: string | null): void {
    const el = this.deps.hint;
    if (!el) return;
    if (text === null) {
      el.classList.add('is-hidden');
      return;
    }
    const label = el.querySelector('.terminal-hint__text');
    if (label) label.textContent = text;
    el.classList.remove('is-hidden');
  }

  private onPowerStateChange(state: PowerState): void {
    // As soon as the firmware starts writing, the phosphor is lit and the
    // blackout must go — otherwise it would hide the boot text too.
    if (state === 'post') {
      this.domScreen.setBlackedOut(false);
    }
    if (state === 'ready') {
      // The getty has logged the user in: now the shell prompt belongs on screen.
      this.emulator.setPromptVisible(true);
      this.promptUpdated();
      this.updateHint('Click the CRT to type');
    } else if (state !== 'off') {
      this.updateHint(null);
    }
    this.screenDirty = true;
    this.deps.renderer.requestRender();
  }

  /** Called by main.ts whenever the viewport / background rect changed. */
  /**
   * Scroll the terminal viewport. Positive `deltaRows` scrolls back into the
   * history; the view snaps to the tail again as soon as new output arrives.
   * Returns true when the window actually moved.
   */
  scrollTerminal(deltaRows: number): boolean {
    const moved = this.terminalRenderer.scrollBy(deltaRows, this.emulator.getSnapshot().lines.length);
    if (moved) {
      this.screenDirty = true;
      this.deps.renderer.requestRender();
    }
    return moved;
  }

  onViewportChanged(): void {
    this.syncTextureResolution();
    this.resizeTerminal();
    // The artwork rectangle just changed, so the glass corners moved: re-project
    // the DOM screen. This is what keeps the terminal glued to the painted glass
    // through resizes, zoom and fullscreen.
    this.domScreen.update();
    this.screenDirty = true;
    this.deps.renderer.requestRender();
    // Repaint and re-upload immediately.
    //
    // `syncTextureResolution()` only marks the texture dirty when the texel grid
    // CHANGES, yet entering fullscreen often leaves the grid identical while the
    // GPU has already dropped the uploaded texture (the mobile compositor rebuilt
    // its layers). The glass then stayed blank until the content happened to
    // change — which is why leaving fullscreen "fixed" it. Repainting here covers
    // that case without waiting for the next content change.
    this.forceTextureRepaint();
  }

  /**
   * True when a viewport point falls inside the glass quad.
   *
   * Used to route the wheel: inside the glass it scrolls the terminal buffer,
   * outside it zooms the scene. The test is done against the *projected* quad, so
   * it stays correct under zoom/pan (the caller supplies viewport coordinates).
   */
  isOverTerminal(clientX: number, clientY: number): boolean {
    const camera = this.deps.camera.camera;
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();

    const mesh = this.screen.mesh;
    mesh.updateMatrixWorld(true);

    // The artwork (and therefore the canvas) may be zoomed/panned by a CSS
    // transform on its wrapper. Undo it so viewport coordinates map to the
    // canvas's own coordinate space before building the ray.
    const view = this.deps.background.getViewTransform();
    // Use the STAGE size, not window.innerWidth/Height: those can lag during a
    // fullscreen transition, which made every tap miss the glass — the CRT looked
    // "dead" in fullscreen even though it rendered fine.
    const vw = this.viewportWidth();
    const vh = this.viewportHeight();
    const cx = vw / 2;
    const cy = vh / 2;
    const unX = cx + (clientX - cx - view.offsetX) / view.scale;
    const unY = cy + (clientY - cy - view.offsetY) / view.scale;

    // Build a world-space ray from the camera through the (untransformed) point.
    const ndc = new THREE.Vector2(
      (unX / vw) * 2 - 1,
      -(unY / vh) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);

    // The quad is a single plane: intersect the ray with it directly. Using the
    // mesh's own material side keeps the result consistent with what is drawn.
    const hits = raycaster.intersectObject(mesh, false);
    return hits.length > 0;
  }

  /**
   * Pin the terminal to a FIXED resolution on every device.
   *
   * The CRT must look like the same machine everywhere: exactly
   * `TERMINAL_CONFIG.preferredColumns` columns by the reference texel grid. An
   * earlier version adapted the column count to the glass's on-screen width (so a
   * phone, whose glass is physically smaller, got fewer columns and a visibly
   * different terminal). That consistency is worth more than per-device glyph
   * sharpness here.
   *
   * Trade-off, stated plainly: on a small glass a fixed 52-column layout gives
   * each glyph fewer CSS pixels, so text is softer than a device-tuned layout
   * would be. The texture is still generated at the full reference resolution, so
   * the glyphs are drawn at high density — only their on-screen size shrinks.
   */
  private syncTextureResolution(): void {
    const cfg = SCREEN_CONFIG.texture;

    // ── Layout: always the same grid, regardless of viewport ─────────────
    // 52x26 on every device: the machine must look identical everywhere.
    this.terminalRenderer.setPreferredColumns(TERMINAL_CONFIG.preferredColumns);

    // ── Texel grid: match the glass's ON-SCREEN device pixels ────────────
    // The glass is projected in world space, but the whole artwork can also be
    // CSS-scaled (zoom / pinch). What matters for sharpness is how many DEVICE
    // pixels the glass finally covers, so the zoom factor has to be included —
    // measuring the unzoomed projection was why a zoomed-in phone still showed a
    // blurry terminal: the texture was sized for the small fit view and then
    // magnified.
    // Include the scene zoom: the glass covers `scale`x more device pixels after
    // a pinch or wheel zoom, and the texture must follow or the zoom merely
    // magnifies a low-resolution image. `BackgroundManager` holds the live
    // transform because the controller mirrors it there on every change.
    const zoom = this.deps.background.getViewTransform().scale;
    const glassCss = this.measureGlassCssWidth() * zoom;
    const dpr = Math.min(window.devicePixelRatio || 1, APP_CONFIG.page.maxPixelRatio);
    const targetWidth = glassCss * dpr * cfg.oversample;

    const clamped = Math.max(cfg.minWidth, Math.min(cfg.maxWidth, targetWidth));
    // Even numbers keep the 4:3 division exact and avoid half-texel sampling.
    const width = Math.round(clamped / 2) * 2;
    const height = Math.round((width / SCREEN_ASPECT) / 2) * 2;

    if (this.terminalRenderer.resize(width, height)) {
      this.domScreen.markTextureDirty();
      // The quad keeps its world size; only the texel grid changed.
      this.screen.applyPose();
      this.domScreen.update();
    }
  }

  /**
   * Repaint the terminal and re-upload its texture to the GPU.
   *
   * Needed after a WebGL context restore, which hands back a blank GPU state —
   * every uploaded texture is lost. Also useful when the compositor discarded the
   * drawing buffer (mobile fullscreen), where the idle frame loop would otherwise
   * never redraw because the terminal content has not changed.
   */
  forceTextureRepaint(): void {
    // While the machine is off the glass must stay covered by the blackout plate;
    // painting the buffer would show the terminal through it.
    if (this.boot.isOff) {
      this.screenDirty = true;
      this.deps.renderer.requestRender();
      return;
    }
    this.terminalRenderer.invalidate();
    this.screenDirty = true;
    this.terminalRenderer.draw(this.emulator.getSnapshot(), {
      cursorVisible: this.cursorVisible,
      powerOn: this.powerRamp,
    });
    this.domScreen.markTextureDirty();
    this.deps.renderer.requestRender();
  }

  /**
   * Current viewport width in CSS pixels, from the stage element.
   *
   * `window.innerWidth` can lag during fullscreen transitions, so the DOM
   * element that actually fills the screen is the reliable source.
   */
  private viewportWidth(): number {
    const stage = document.getElementById('stage');
    return stage?.clientWidth || window.innerWidth || 1;
  }

  /** Current viewport height, from the stage element (see `viewportWidth`). */
  private viewportHeight(): number {
    const stage = document.getElementById('stage');
    return stage?.clientHeight || window.innerHeight || 1;
  }

  /**
   * Measure the glass width in CSS pixels.
   *
   * The quad's world size is known and the camera is fixed, so the projection is
   * computed directly instead of relying on DOM geometry (the canvas has no DOM
   * element of its own to measure).
   */
  private measureGlassCssWidth(): number {
    const camera = this.deps.camera.camera;
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();

    const mesh = this.screen.mesh;
    mesh.updateMatrixWorld(true);

    const half = (mesh.geometry as THREE.PlaneGeometry).parameters.width / 2;
    const e = mesh.matrixWorld.elements;
    const ce = camera.matrixWorldInverse.elements;
    const pe = camera.projectionMatrix.elements;

    const project = (lx: number): number | null => {
      const ly = 0;
      const lz = 0;
      const wx = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
      const wy = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
      const wz = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
      const cx = ce[0] * wx + ce[4] * wy + ce[8] * wz + ce[12];
      const cy = ce[1] * wx + ce[5] * wy + ce[9] * wz + ce[13];
      const cz = ce[2] * wx + ce[6] * wy + ce[10] * wz + ce[14];
      const cw = ce[3] * wx + ce[7] * wy + ce[11] * wz + ce[15];
      const px = pe[0] * cx + pe[4] * cy + pe[8] * cz + pe[12] * cw;
      const pw = pe[3] * cx + pe[7] * cy + pe[11] * cz + pe[15] * cw;
      // NDC -> CSS pixels uses the STAGE width.
      //
      // This must NOT use `renderer.currentRect.width`: that rect is derived from
      // the very measurement being computed here, so feeding it back makes the
      // result self-referential (and the texture size drift on desktop). The stage
      // element is an independent, always-correct source of the viewport size.
      return pw !== 0 ? ((px / pw) * 0.5 + 0.5) * this.viewportWidth() : null;
    };

    const left = project(-half);
    const right = project(half);
    if (left === null || right === null) return 250;
    return Math.max(32, Math.abs(right - left));
  }


  /**
   * Per-frame tick.
   *
   * Returns `{ needsRender, keepAnimating }`:
   *  • `needsRender`    — the scene changed, so the WebGL frame must be redrawn,
   *  • `keepAnimating`  — the terminal is mid-animation (typewriter, cursor
   *                       blink, power-on), so the host must keep ticking.
   *
   * An idle terminal therefore costs a cheap no-op tick, never a full redraw.
   */
  frame(): { needsRender: boolean; keepAnimating: boolean } {
    if (this.isDisposed) return { needsRender: false, keepAnimating: false };

    const now = performance.now();
    const delta = this.lastFrameTime === 0 ? 16 : Math.min(now - this.lastFrameTime, 100);
    this.lastFrameTime = now;

    // Power-on: 620ms ramp.
    if (this.powerRamp < 1) {
      this.powerRamp = Math.min(1, (now - this.powerOnStartedAt) / 620);
      this.screenDirty = true;
    }

    // Interactive program (log / top / snake) drives its own frames.
    if (this.programs.isRunning) {
      if (this.programs.update(delta)) {
        this.screenDirty = true;
      }
    }

    // Typewriter.
    if (this.emulator.hasPendingOutput) {
      this.emulator.update(delta);
    }

    // Cursor blink (only when idle).
    this.cursorTimer += delta;
    if (this.cursorTimer >= TERMINAL_CONFIG.cursorBlinkMs) {
      this.cursorTimer = 0;
      this.cursorVisible = !this.cursorVisible;
      this.screenDirty = true;
    }

    let needsRender = false;

    if (this.screenDirty) {
      const changed = this.terminalRenderer.draw(this.emulator.getSnapshot(), {
        cursorVisible: this.cursorVisible && this.input.isActive,
        powerOn: this.powerRamp,
      });
      this.screenDirty = false;
      if (changed) {
        this.domScreen.markTextureDirty();
        needsRender = true;
      }
    }

    const keepAnimating =
      this.programs.isRunning ||
      this.powerRamp < 1 ||
      this.emulator.hasPendingOutput ||
      (this.input.isActive && this.snapshotHasCursor());

    return { needsRender, keepAnimating };
  }

  /** True when the terminal currently shows a cursor (i.e. blinking matters). */
  private snapshotHasCursor(): boolean {
    return !this.emulator.isBusy;
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.input.dispose();
    this.terminalRenderer.dispose();
    this.screen.dispose();
  }

  // ────────────────────────────────────────────────────────────────── terminal

  /**
   * The shell prompt: `A@Github:~$`, with `~` collapsed for the home directory
   * and the trailing `$`/`#` reflecting the user, exactly like bash.
   */
  private promptText(): string {
    return `${IDENTITY.user}@${IDENTITY.host}:${this.displayPath()}$`;
  }

  /** cwd with the home directory abbreviated to `~`. */
  private displayPath(): string {
    const cwd = this.session.cwd;
    const home = this.session.home;
    if (cwd === home) return '~';
    if (cwd.startsWith(`${home}/`)) return `~${cwd.slice(home.length)}`;
    return cwd;
  }

  /** Submit the current input line. */
  private async submit(): Promise<void> {
    if (this.executing) return;
    // A booting (or dark) machine does not accept commands.
    if (!this.boot.isReady) return;
    // An interactive program owns the glass; it handles its own keys.
    if (this.programs.isRunning) return;

    const raw = this.emulator.getInput();
    this.emulator.clearInput();
    this.resetHistoryNavigation();

    // Echo the submitted line exactly as typed.
    this.emulator.printStatic({
      segments: [
        { text: this.promptText() + ' ', style: 'prompt' },
        { text: raw, style: 'normal' },
      ],
    });

    this.emulator.pushCommandHistory(raw);

    // A new command means the user is done reading history: snap to the tail.
    this.terminalRenderer.scrollToBottom();

    const parsed = parseCommandLine(raw);
    if (parsed.kind === 'empty') {
      this.deps.renderer.requestRender();
      return;
    }

    if (parsed.kind === 'unknown') {
      this.emulator.print({ segments: [{ text: 'Command not found.', style: 'error' }] });
      this.deps.renderer.requestRender();
      return;
    }

    const command = this.registry.resolve(parsed.name);
    if (!command) {
      this.emulator.print({ segments: [{ text: 'Command not found.', style: 'error' }] });
      this.deps.renderer.requestRender();
      return;
    }

    this.executing = true;
    try {
      const context = this.buildCommandContext(parsed.args, raw);
      const result = await command.execute(context);

      if (result.clear) {
        this.emulator.clear();
      }
      if (result.lines.length > 0) {
        this.emulator.print(result.lines, {
          cps: TERMINAL_CONFIG.print.cps,
          lineDelayMs: TERMINAL_CONFIG.print.lineDelayMs,
        });
      }

      // Power actions run AFTER the shutdown transcript has been queued, so the
      // last lines the user sees are the ones describing the shutdown.
      if (result.power) {
        this.afterOutput(() => this.performPowerAction(result.power!.action));
        return;
      }

      // An interactive program takes over the glass once the shell is idle.
      if (result.program) {
        const startProgram = result.program;
        this.afterOutput(() => this.startProgram(startProgram()));
      }
    } catch (error) {
      console.error('[crt] command failed', error);
      this.emulator.print({ segments: [{ text: 'Command failed.', style: 'error' }] });
    } finally {
      this.executing = false;
      // `cd` (and any future stateful command) may have moved the prompt.
      this.promptUpdated();
      this.deps.renderer.requestRender();
    }
  }

  private buildCommandContext(args: readonly string[], raw: string): CommandContext {
    return {
      args,
      raw,
      now: () => new Date(),
      repository: this.repository,
      identity: IDENTITY,
      session: this.session,
      output: this.emulator,
      system: { canPowerOff: () => this.boot.isReady },
    };
  }

  /** Run `action` once all queued output has been revealed. */
  private afterOutput(action: () => void): void {
    const tick = (): void => {
      if (this.isDisposed) return;
      if (this.emulator.hasPendingOutput) {
        window.setTimeout(tick, 60);
        return;
      }
      action();
    };
    window.setTimeout(tick, 60);
  }

  /**
   * The glass as an interactive program sees it.
   *
   * `setFrame` replaces the visible screen (top/snake); `appendLine` pushes into
   * the scrollback (log). Both mark the texture dirty and request a frame, so the
   * programs themselves never touch rendering.
   */
  private createProgramScreen(): ProgramScreen {
    // Capture `this` in the closure: an object literal's getters would otherwise
    // see their own `this`, not the CRTApp instance.
    const app = this;
    return {
      setFrame: (rows) => {
        this.emulator.setScreenFrame(rows);
        this.screenDirty = true;
        this.deps.renderer.requestRender();
      },
      appendLine: (line) => {
        this.emulator.printStatic(line);
        this.screenDirty = true;
        this.deps.renderer.requestRender();
      },
      clear: () => {
        this.emulator.clear();
        this.screenDirty = true;
        this.deps.renderer.requestRender();
      },
      get columns() {
        return app.emulator.columnCount;
      },
      get rows() {
        return app.terminalRenderer.metrics.rows;
      },
    };
  }

  /** Hand the glass to an interactive program (`log`, `top`, `snake`). */
  private startProgram(program: InteractiveProgram): void {
    if (this.isDisposed) return;
    this.emulator.clearInput();
    this.emulator.setPromptVisible(false);
    this.programs.start(program);
    this.screenDirty = true;
    this.deps.renderer.requestRender();
  }

  /**
   * Carry out `poweroff` / `reboot`.
   *
   * Both fall back to a dark machine: the blackout plate returns, the shell
   * prompt disappears, and (for reboot) the boot sequence starts again.
   */
  private performPowerAction(action: 'poweroff' | 'reboot'): void {
    if (this.isDisposed) return;
    this.emulator.setPromptVisible(false);
    this.domScreen.setBlackedOut(true);
    this.screenDirty = true;
    this.deps.renderer.requestRender();

    if (action === 'reboot') {
      // Small pause so the black is visible, then boot again from scratch.
      window.setTimeout(() => {
        if (this.isDisposed) return;
        this.emulator.clear();
        this.boot.restart();
        this.domScreen.setBlackedOut(false);
        this.powerOnStartedAt = performance.now();
        this.powerRamp = 0;
        this.deps.renderer.requestRender();
      }, 900);
      return;
    }

    // Power off: the machine stays dark until the visitor clicks it awake again.
    this.boot.powerOff();
    this.emulator.clear();
    this.screenDirty = true;
    this.deps.renderer.requestRender();
    this.updateHint('Click the CRT to power on');
  }

  private clearScreen(): void {
    this.emulator.clear();
    this.deps.renderer.requestRender();
  }

  private resetCursorBlink(): void {
    this.cursorTimer = 0;
    this.cursorVisible = true;
    this.screenDirty = true;
  }

  private resetHistoryNavigation(): void {
    this.historyIndex = -1;
    this.historyDraft = '';
  }

  private navigateHistory(direction: -1 | 1): void {
    const history = this.emulator.getCommandHistory();
    if (history.length === 0) return;

    if (this.historyIndex === -1) {
      this.historyDraft = this.emulator.getInput();
      this.historyIndex = history.length;
    }

    const next = this.historyIndex + direction;
    if (next < 0) {
      this.historyIndex = 0;
    } else if (next >= history.length) {
      this.historyIndex = -1;
      this.emulator.setInput(this.historyDraft);
      return;
    } else {
      this.historyIndex = next;
    }

    const entry = history[this.historyIndex];
    if (entry !== undefined) this.emulator.setInput(entry);
  }

  /** Keep the terminal's column count in sync with the rendered texture. */
  private resizeTerminal(): void {
    this.emulator.setColumns(this.terminalRenderer.metrics.columns);
  }

  /** Expose internals for automated acceptance screenshots. */
  /** Debug: raw geometry used to size the terminal texture. */
  debugTextureInputs(): { glassCss: number; zoom: number; target: number; min: number; max: number } {
    const zoom = this.deps.background.getViewTransform().scale;
    const glass = this.measureGlassCssWidth();
    const cfg = SCREEN_CONFIG.texture;
    const dpr = Math.min(window.devicePixelRatio || 1, APP_CONFIG.page.maxPixelRatio);
    return {
      glassCss: glass,
      zoom,
      target: glass * zoom * dpr * cfg.oversample,
      min: cfg.minWidth,
      max: cfg.maxWidth,
    };
  }

  /** Debug: the glass width (CSS px) the renderer would size its texture for. */
  debugGlassCssWidth(): number {
    const zoom = this.deps.background.getViewTransform().scale;
    return this.measureGlassCssWidth() * zoom;
  }

  get debug(): {
    emulator: TerminalEmulator;
    /** The visible terminal surface (a DOM canvas). */
    domScreen: DomScreen;
    renderer: TerminalRenderer;
    screen: ScreenQuad;
    input: TerminalInput;
    programs: ProgramRunner;
    boot: BootController;
    three: { camera: CameraManager };
  } {
    return {
      emulator: this.emulator,
      domScreen: this.domScreen,
      renderer: this.terminalRenderer,
      screen: this.screen,
      input: this.input,
      programs: this.programs,
      boot: this.boot,
      three: { camera: this.deps.camera },
    };
  }

  /** Mark the terminal texture dirty (used after a font swap). */
  invalidateScreen(): void {
    this.terminalRenderer.invalidate();
    this.screenDirty = true;
    this.deps.renderer.requestRender();
  }
}
