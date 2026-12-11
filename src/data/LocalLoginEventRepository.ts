/**
 * LocalLoginEventRepository — durable `LoginEventRepository` backed by
 * `localStorage` (through `SafeStorage`).
 *
 * Storage layout: a single namespaced key holding a JSON array of LoginEvent.
 * The repository is deliberately forgiving about its own payload: corrupt JSON,
 * a non-array value or malformed entries never throw — they are dropped and the
 * key is healed with only the valid records.
 *
 * Ordering contract: `list()` always returns events sorted chronologically
 * (oldest first) using the ISO timestamp, with a stable fallback to insertion
 * order for equal/invalid timestamps.
 */

import type { LoginEvent } from './LoginEvent.ts';
import type { LoginEventRepository } from './LoginEventRepository.ts';
import { SafeStorage, storage } from '../utils/Storage.ts';

/** Default logical storage key (namespaced by SafeStorage). */
export const LOGIN_EVENTS_KEY = 'login-events';

/** Default maximum number of retained events (newest are kept). */
export const MAX_LOGIN_EVENTS = 200;

function isLoginEvent(value: unknown): value is LoginEvent {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === 'string' &&
    typeof record.timestamp === 'string' &&
    typeof record.message === 'string' &&
    typeof record.iso === 'string'
  );
}

/** Pick only the known fields so unknown JSON properties never leak in. */
function toLoginEvent(value: LoginEvent): LoginEvent {
  return {
    id: value.id,
    timestamp: value.timestamp,
    message: value.message,
    iso: value.iso,
  };
}

/** Milliseconds for an ISO timestamp; invalid timestamps sort last. */
function isoTime(iso: string): number {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? Number.MAX_SAFE_INTEGER : time;
}

/**
 * Sort chronological + stable: equal (or invalid) timestamps keep their
 * existing relative order. Array.prototype.sort is stable in modern engines,
 * but the index tiebreaker makes the guarantee explicit.
 */
function sortChronologically(events: readonly LoginEvent[]): LoginEvent[] {
  return events
    .map((event, index) => ({ event, index, time: isoTime(event.iso) }))
    .sort((a, b) => a.time - b.time || a.index - b.index)
    .map((entry) => entry.event);
}

/** Remove duplicate ids, keeping the first occurrence. */
function dedupeById(events: readonly LoginEvent[]): LoginEvent[] {
  const seen = new Set<string>();
  const out: LoginEvent[] = [];
  for (const event of events) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    out.push(event);
  }
  return out;
}

export class LocalLoginEventRepository implements LoginEventRepository {
  private readonly storage: SafeStorage;

  private readonly key: string;

  private readonly maxEvents: number;

  constructor(
    storageInstance: SafeStorage = storage,
    key: string = LOGIN_EVENTS_KEY,
    maxEvents: number = MAX_LOGIN_EVENTS,
  ) {
    this.storage = storageInstance;
    this.key = key;
    this.maxEvents = Math.max(1, Math.floor(maxEvents));
  }

  async list(): Promise<LoginEvent[]> {
    return this.readStored();
  }

  async record(event: LoginEvent): Promise<void> {
    const events = this.readStored();
    if (events.some((existing) => existing.id === event.id)) return;

    const next = this.normalize([...events, toLoginEvent(event)]);
    this.write(next);
  }

  async clear(): Promise<void> {
    this.storage.remove(this.key);
  }

  // ────────────────────────────────────────────────────────────── internals

  /** Read, validate, dedupe, sort and trim the stored events. */
  private readStored(): LoginEvent[] {
    const raw = this.storage.readRaw(this.key);
    if (raw === null) return [];

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.storage.remove(this.key);
      return [];
    }

    if (!Array.isArray(parsed)) {
      this.storage.remove(this.key);
      return [];
    }

    const valid: LoginEvent[] = [];
    let dropped = false;
    for (const entry of parsed) {
      if (isLoginEvent(entry)) {
        valid.push(toLoginEvent(entry));
      } else {
        dropped = true;
      }
    }

    const normalized = this.normalize(valid);
    // Heal the payload when it contained malformed entries or duplicates.
    if (dropped || normalized.length !== valid.length) {
      this.write(normalized);
    }
    return normalized;
  }

  /** Dedupe, sort oldest-first and keep only the newest `maxEvents`. */
  private normalize(events: readonly LoginEvent[]): LoginEvent[] {
    const unique = dedupeById(events);
    const sorted = sortChronologically(unique);
    return sorted.length > this.maxEvents ? sorted.slice(sorted.length - this.maxEvents) : sorted;
  }

  private write(events: readonly LoginEvent[]): void {
    if (events.length === 0) {
      this.storage.remove(this.key);
      return;
    }
    this.storage.set(this.key, events);
  }
}
