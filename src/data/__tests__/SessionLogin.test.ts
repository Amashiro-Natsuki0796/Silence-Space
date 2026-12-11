/**
 * Unit tests for SessionLogin: exactly one login event per page load.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { createLoginEvent } from '../LoginEvent.ts';
import type { LoginEvent } from '../LoginEvent.ts';
import type { LoginEventRepository } from '../LoginEventRepository.ts';
import {
  createEventId,
  hasRecordedSessionLogin,
  recordSessionLogin,
  resetSessionLoginState,
  sessionLoginRecorder,
} from '../SessionLogin.ts';

/** In-memory repository double. */
function createFakeRepository(): LoginEventRepository & { events: LoginEvent[] } {
  const events: LoginEvent[] = [];
  return {
    events,
    async list(): Promise<LoginEvent[]> {
      return [...events];
    },
    async record(event: LoginEvent): Promise<void> {
      events.push(event);
    },
    async clear(): Promise<void> {
      events.length = 0;
    },
  };
}

describe('recordSessionLogin', () => {
  beforeEach(() => {
    resetSessionLoginState();
  });

  it('records exactly one event across repeated calls', async () => {
    const repository = createFakeRepository();
    const now = new Date(2026, 11, 10, 9, 5, 7);

    const first = await recordSessionLogin(repository, now);
    const second = await recordSessionLogin(repository, now);
    const third = await recordSessionLogin(repository, now);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(third.created).toBe(false);
    expect(second.event).toEqual(first.event);
    expect(repository.events).toHaveLength(1);
    expect(first.event.timestamp).toBe('09:05:07');
    expect(first.event.message).toBe('Github login: A');
  });

  it('does not duplicate concurrent calls', async () => {
    const repository = createFakeRepository();
    const results = await Promise.all([
      recordSessionLogin(repository),
      recordSessionLogin(repository),
      recordSessionLogin(repository),
    ]);
    expect(repository.events).toHaveLength(1);
    expect(results.filter((result) => result.created)).toHaveLength(1);
  });

  it('reports the session state helper and object wrapper', async () => {
    const repository = createFakeRepository();
    expect(hasRecordedSessionLogin()).toBe(false);
    await sessionLoginRecorder.record(repository);
    expect(hasRecordedSessionLogin()).toBe(true);
    expect(sessionLoginRecorder.recorded).toBe(true);
    await sessionLoginRecorder.record(repository);
    expect(repository.events).toHaveLength(1);
    sessionLoginRecorder.reset();
    expect(hasRecordedSessionLogin()).toBe(false);
  });

  it('allows a retry after a failed write', async () => {
    let failures = 1;
    const events: LoginEvent[] = [];
    const repository: LoginEventRepository = {
      list: async () => [...events],
      record: async (event) => {
        if (failures > 0) {
          failures -= 1;
          throw new Error('disk full');
        }
        events.push(event);
      },
      clear: async () => {
        events.length = 0;
      },
    };

    await expect(recordSessionLogin(repository)).rejects.toThrow('disk full');
    expect(hasRecordedSessionLogin()).toBe(false);
    const retry = await recordSessionLogin(repository);
    expect(retry.created).toBe(true);
    expect(events).toHaveLength(1);
  });
});

describe('createEventId', () => {
  it('returns unique non-empty ids', () => {
    const ids = new Set(Array.from({ length: 50 }, () => createEventId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id.length).toBeGreaterThan(0);
  });

  it('matches the shape of a recorded event id', () => {
    const event = createLoginEvent(new Date(), createEventId());
    expect(event.id.length).toBeGreaterThan(8);
    expect(event.message).toBe('Github login: A');
  });
});
