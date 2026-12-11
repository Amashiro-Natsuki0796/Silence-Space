/**
 * Repository contract for login events.
 *
 * The terminal NEVER talks to localStorage directly: it receives a repository
 * (see CommandContext). Today it is LocalLoginEventRepository; a future
 * ApiLoginEventRepository can implement the same interface without any change to
 * the renderer or the command modules.
 */

import type { LoginEvent } from './LoginEvent.ts';

export interface LoginEventRepository {
  /** All events, oldest first (chronological order). */
  list(): Promise<LoginEvent[]>;

  /** Persist a new event. Implementations must be idempotent by event id. */
  record(event: LoginEvent): Promise<void>;

  /** Remove all events (used by tests / a future "reset" command). */
  clear(): Promise<void>;
}
