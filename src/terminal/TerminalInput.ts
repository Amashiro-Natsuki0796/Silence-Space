/**
 * TerminalInput — keyboard capture for the CRT.
 *
 * Focus model
 * ───────────
 * The terminal must not hijack the page's keyboard. Activation happens only when
 * the user clicks the CRT (or the on-screen hint); deactivation happens on Escape
 * or when focus leaves the page. While inactive, key events are ignored entirely.
 *
 * A hidden, focusable input element is used as a capture target so that mobile
 * browsers can raise their software keyboard, while all key handling itself is
 * done with keydown events (never with the input's value), so the emulator stays
 * the single source of truth for the input line.
 */

import type { ProgramKey } from './programs/InteractiveProgram.ts';

export interface TerminalInputHandlers {
  /** A printable character (already filtered) was typed. */
  onCharacter(char: string): void;
  /** Backspace. */
  onBackspace(): void;
  /** Enter. */
  onEnter(): void;
  /** ArrowUp. */
  onHistoryPrevious(): void;
  /** ArrowDown. */
  onHistoryNext(): void;
  /** Ctrl+L. */
  onClear(): void;
  /** Escape — deactivate. */
  onEscape(): void;
  /** Tab — optional completion hook. */
  onTab?(shift: boolean): void;
  /**
   * A key arrived while an interactive program owns the glass.
   *
   * Returning true means the program consumed it, so the shell must not act on
   * it (arrows must not walk command history while a game is running).
   */
  onProgramKey?(key: ProgramKey): boolean;
  /** Any key activity, used to reset the cursor blink. */
  onActivity?(): void;
}

export interface TerminalInputOptions {
  /** Element that receives the click that activates the terminal. */
  hitElement: HTMLElement;
  /**
   * Optional predicate: only activate when the press is inside this region.
   *
   * The hit element is the full-window interaction layer (it must be, so the
   * painted sunflower is clickable), but the terminal should only take keyboard
   * focus when the user actually clicks the glass — clicking the sky must not
   * silently steal the keyboard.
   */
  isWithinHitArea?(clientX: number, clientY: number): boolean;
  /**
   * Optional interceptor: return true to consume the press without activating
   * input (used as a hardware power button while the terminal is dark/booting).
   */
  shouldSwallowPress?(clientX: number, clientY: number): boolean;
  /** Root element used to attach the hidden capture input. */
  root: HTMLElement;
  handlers: TerminalInputHandlers;
  /** Called whenever the active state changes. */
  onActiveChange?(active: boolean): void;
}

const PRINTABLE = /^[\x20-\x7E]$/;

export class TerminalInput {
  private readonly hitElement: HTMLElement;

  private readonly isWithinHitArea?: (clientX: number, clientY: number) => boolean;

  private readonly shouldSwallowPress?: (clientX: number, clientY: number) => boolean;

  private readonly capture: HTMLInputElement;

  private readonly handlers: TerminalInputHandlers;

  private readonly onActiveChange?: (active: boolean) => void;

  private active = false;

  private readonly disposers: Array<() => void> = [];

  /** True when the last pointer interaction originated on the CRT hit area. */
  private pointerInside = false;

  /**
   * Set when a physical `keydown` produced a character.
   *
   * The browser then also fires `input`. Without this flag the character would be
   * typed twice (once from keydown, once from the field's value).
   */
  private characterHandledByKeydown = false;

  constructor(options: TerminalInputOptions) {
    this.hitElement = options.hitElement;
    this.isWithinHitArea = options.isWithinHitArea;
    this.shouldSwallowPress = options.shouldSwallowPress;
    this.handlers = options.handlers;
    this.onActiveChange = options.onActiveChange;

    // Hidden capture input: lets us focus on desktop and summon the mobile
    // keyboard, without ever reading its value.
    this.capture = document.createElement('input');
    this.capture.type = 'text';
    this.capture.className = 'terminal-capture-input';
    this.capture.autocomplete = 'off';
    this.capture.autocapitalize = 'off';
    this.capture.spellcheck = false;
    this.capture.setAttribute('aria-hidden', 'true');
    this.capture.tabIndex = -1;
    this.capture.inputMode = 'text';
    options.root.appendChild(this.capture);

    this.bind();
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Explicit activation (e.g. from a programmatic API). */
  activate(): void {
    if (this.active) return;
    this.active = true;
    this.capture.focus({ preventScroll: true });
    this.capture.value = '';
    this.onActiveChange?.(true);
  }

  /** Explicit deactivation. */
  deactivate(): void {
    if (!this.active) return;
    this.active = false;
    this.capture.blur();
    this.capture.value = '';
    this.onActiveChange?.(false);
  }

  toggle(): void {
    if (this.active) this.deactivate();
    else this.activate();
  }

  dispose(): void {
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
    this.capture.remove();
  }

  // ─────────────────────────────────────────────────────────────── internals

  private bind(): void {
    // ── Activation: clicking the CRT hit element ────────────────────────
    const onPointerDown = (event: PointerEvent): void => {
      // Only the primary button, and never when the user is selecting text.
      if (event.button !== 0) return;
      // Only the glass takes keyboard focus; clicks elsewhere leave the page alone.
      if (this.isWithinHitArea && !this.isWithinHitArea(event.clientX, event.clientY)) return;
      // Power-button semantics: consume the press while dark/booting.
      if (this.shouldSwallowPress?.(event.clientX, event.clientY)) {
        event.preventDefault();
        return;
      }
      this.pointerInside = true;
      this.activate();
      // Prevent the browser from moving focus away from the capture input.
      event.preventDefault();
    };
    this.hitElement.addEventListener('pointerdown', onPointerDown);
    this.disposers.push(() => this.hitElement.removeEventListener('pointerdown', onPointerDown));

    // ── Key handling: only while active ─────────────────────────────────
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!this.active) return;

      const { key, ctrlKey, metaKey, altKey, shiftKey } = event;

      // An interactive program owns the glass: route everything to it first, so
      // arrows drive a game instead of walking shell history.
      if (this.handlers.onProgramKey) {
        const char =
          key.length === 1 ? key : key === 'Space' ? ' ' : null;
        const consumed = this.handlers.onProgramKey({ key, char, ctrl: ctrlKey || metaKey });
        if (consumed) {
          event.preventDefault();
          this.handlers.onActivity?.();
          return;
        }
      }

      // Ctrl/Cmd+L clears the terminal (classic readline behaviour).
      if ((ctrlKey || metaKey) && (key === 'l' || key === 'L')) {
        event.preventDefault();
        this.handlers.onActivity?.();
        this.handlers.onClear();
        return;
      }

      // Ignore other modified shortcuts so browser commands still work.
      if (ctrlKey || metaKey || altKey) return;

      switch (key) {
        case 'Enter':
          event.preventDefault();
          this.handlers.onActivity?.();
          this.handlers.onEnter();
          return;
        case 'Backspace':
          event.preventDefault();
          this.handlers.onActivity?.();
          this.handlers.onBackspace();
          return;
        case 'Delete':
          event.preventDefault();
          this.handlers.onActivity?.();
          this.handlers.onBackspace();
          return;
        case 'ArrowUp':
          event.preventDefault();
          this.handlers.onActivity?.();
          this.handlers.onHistoryPrevious();
          return;
        case 'ArrowDown':
          event.preventDefault();
          this.handlers.onActivity?.();
          this.handlers.onHistoryNext();
          return;
        case 'Escape':
          event.preventDefault();
          this.handlers.onEscape();
          this.deactivate();
          return;
        case 'Tab':
          event.preventDefault();
          this.handlers.onActivity?.();
          this.handlers.onTab?.(shiftKey);
          return;
        default:
          break;
      }

      if (PRINTABLE.test(key)) {
        event.preventDefault();
        this.handlers.onActivity?.();
        // Mark it so the `input` event that follows this keystroke is ignored
        // instead of typing the same character a second time.
        this.characterHandledByKeydown = true;
        this.handlers.onCharacter(key);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    this.disposers.push(() => window.removeEventListener('keydown', onKeyDown));

    // ── Mobile soft keyboard ────────────────────────────────────────────
    // An on-screen keyboard usually fires no `keydown` for character keys (and
    // some Android IMEs fire none at all). The authoritative signal there is the
    // `input` event, so characters are read from the field and then fed to the
    // same handlers the physical keyboard uses. The field is cleared immediately
    // so it can never accumulate a value — the emulator stays the source of truth.
    const onInput = (): void => {
      const value = this.capture.value;
      // Clear first: this also stops Android's suggestion bar from re-emitting
      // the same text on the next keystroke.
      this.capture.value = '';

      // A hardware keyboard already delivered these characters through keydown;
      // replaying them here would double every letter. `keydown` sets a flag for
      // the current input event; skip the replay when it did.
      if (this.characterHandledByKeydown) {
        this.characterHandledByKeydown = false;
        return;
      }
      if (!value) return;

      this.handlers.onActivity?.();
      for (const char of value) {
        // Enter arrives as a newline in some IMEs; treat it as submit.
        if (char === '\n' || char === '\r') {
          this.handlers.onEnter();
          continue;
        }
        this.handlers.onCharacter(char);
      }
    };
    this.capture.addEventListener('input', onInput);
    this.disposers.push(() => this.capture.removeEventListener('input', onInput));

    // ── Mobile: suppress double-tap zoom, but ALLOW pinch ───────────────
    // A double tap on the glass would otherwise zoom the whole page (iOS/Android
    // both do this), which is jarring while typing.
    //
    // A two-finger pinch must NOT be blocked: zooming in to read the terminal is a
    // legitimate gesture on a small screen, and the meta viewport no longer
    // forbids it. So single-touch double taps are intercepted; multi-touch is
    // left entirely to the browser.
    let lastTapAt = 0;
    const onTouchStart = (event: TouchEvent): void => {
      if (event.touches.length > 1) {
        // Pinch in progress: clear the tap baseline so the gesture is untouched.
        lastTapAt = 0;
        return;
      }
      const now = performance.now();
      if (now - lastTapAt < 300) {
        // Second tap within the double-tap window: stop the zoom, let the tap
        // itself through so it can activate the terminal.
        event.preventDefault();
        lastTapAt = 0;
        return;
      }
      lastTapAt = now;
    };
    this.hitElement.addEventListener('touchstart', onTouchStart, { passive: false });
    this.disposers.push(() => this.hitElement.removeEventListener('touchstart', onTouchStart));

    // ── Deactivate when the page loses focus ────────────────────────────
    const onBlur = (): void => {
      if (document.visibilityState === 'hidden') this.deactivate();
    };
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') this.deactivate();
    };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    this.disposers.push(() => window.removeEventListener('blur', onBlur));
    this.disposers.push(() => document.removeEventListener('visibilitychange', onVisibility));

    // ── Click outside the capture input deactivates ─────────────────────
    const onDocumentPointerDown = (event: PointerEvent): void => {
      if (!this.active) return;
      const target = event.target as Node | null;
      if (target && this.capture.contains(target)) return;
      // `hitElement` may be a full-window layer, so containment is not a useful
      // test. When a region predicate exists, use it: a press outside the glass
      // releases the keyboard.
      if (this.isWithinHitArea) {
        if (!this.isWithinHitArea(event.clientX, event.clientY)) this.deactivate();
        return;
      }
      if (target && this.hitElement.contains(target)) return;
      this.deactivate();
    };
    document.addEventListener('pointerdown', onDocumentPointerDown);
    this.disposers.push(() => document.removeEventListener('pointerdown', onDocumentPointerDown));
  }

  /** True when a pointer press started inside the CRT hit area. */
  get wasPointerInside(): boolean {
    return this.pointerInside;
  }
}
