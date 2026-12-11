/**
 * Session login recording.
 *
 * The page simulates a single "login" every time it is loaded: exactly one
 * LoginEvent is added to the repository, even if several modules ask for it
 * (boot sequence, terminal activation, etc.). The guard is module-level state,
 * which resets on every full page load by design.
 *
 * The event is generated from the browser's local clock. Nothing is fetched
 * from GitHub or any backend.
 */

import type { LoginEvent } from './LoginEvent.ts';
import { createLoginEvent } from './LoginEvent.ts';
import type { LoginEventRepository } from './LoginEventRepository.ts';

/** Outcome of a `recordSessionLogin` call. */
export interface SessionLoginResult {
  /** The single event belonging to this page load. */
  event: LoginEvent;
  /** True only for the call that actually created/wrote the event. */
  created: boolean;
}

/** The event for this page load, or null before the first call. */
let sessionEvent: LoginEvent | null = null;

/** Pending persistence promise, shared by concurrent callers. */
let sessionWrite: Promise<void> | null = null;

/**
 * Create a unique id. `crypto.randomUUID` is used when available (secure
 * contexts); otherwise a timestamp+random fallback still gives a very low
 * collision probability for this local-only data.
 */
export function createEventId(): string {
  try {
    const cryptoApi = globalThis.crypto;
    if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
      return cryptoApi.randomUUID();
    }
  } catch {
    // Fall through to the manual id.
  }
  return `login-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Ensure exactly one login event exists for this page load.
 *
 * Repeated calls return the already recorded event with `created: false`; the
 * repository is only written once. If persistence fails the guard is reset so a
 * later call can retry.
 */
export async function recordSessionLogin(
  repository: LoginEventRepository,
  now: Date = new Date(),
): Promise<SessionLoginResult> {
  if (sessionEvent) {
    const existing = sessionEvent;
    const pending = sessionWrite;
    if (pending) {
      try {
        await pending;
      } catch {
        // The write failed earlier; report the event as not newly created.
      }
    }
    return { event: existing, created: false };
  }

  const event = createLoginEvent(now, createEventId());
  // Claim the session synchronously so concurrent calls observe it.
  sessionEvent = event;

  const write = Promise.resolve(repository.record(event)).then(
    () => undefined,
    (error: unknown) => {
      // Allow a retry on a later call, then surface the failure.
      sessionEvent = null;
      sessionWrite = null;
      throw error;
    },
  );
  sessionWrite = write;

  await write;
  return { event, created: true };
}

/** True once this page load has already recorded its login event. */
export function hasRecordedSessionLogin(): boolean {
  return sessionEvent !== null;
}

/**
 * Reset the module-level guard. Intended for unit tests and full app reloads;
 * not used by the running page.
 */
export function resetSessionLoginState(): void {
  sessionEvent = null;
  sessionWrite = null;
}

/**
 * Convenience wrapper around `recordSessionLogin` for hosts that prefer an
 * object over a bare function import.
 */
export const sessionLoginRecorder = {
  record(repository: LoginEventRepository, now?: Date): Promise<SessionLoginResult> {
    return recordSessionLogin(repository, now);
  },
  get recorded(): boolean {
    return hasRecordedSessionLogin();
  },
  reset(): void {
    resetSessionLoginState();
  },
} as const;
