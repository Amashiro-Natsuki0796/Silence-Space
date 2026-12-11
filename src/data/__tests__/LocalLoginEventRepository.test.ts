/**
 * Unit tests for LocalLoginEventRepository (in-memory SafeStorage backend).
 */

import { describe, expect, it } from 'vitest';
import { LocalLoginEventRepository, LOGIN_EVENTS_KEY } from '../LocalLoginEventRepository.ts';
import { createLoginEvent } from '../LoginEvent.ts';
import { SafeStorage } from '../../utils/Storage.ts';
import type { StorageBackend } from '../../utils/Storage.ts';

/** Minimal in-memory Web Storage backend. */
function createMemoryBackend(): StorageBackend {
  const map = new Map<string, string>();
  return {
    get length(): number {
      return map.size;
    },
    getItem: (key: string): string | null => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string): void => {
      map.set(key, value);
    },
    removeItem: (key: string): void => {
      map.delete(key);
    },
    key: (index: number): string | null => Array.from(map.keys())[index] ?? null,
  };
}

const NAMESPACE = 'test';

function setup(maxEvents?: number): {
  repository: LocalLoginEventRepository;
  storage: SafeStorage;
  raw(): string | null;
} {
  const backend = createMemoryBackend();
  const storage = new SafeStorage(NAMESPACE, backend);
  const repository =
    maxEvents === undefined
      ? new LocalLoginEventRepository(storage)
      : new LocalLoginEventRepository(storage, LOGIN_EVENTS_KEY, maxEvents);
  return {
    repository,
    storage,
    raw: () => backend.getItem(`${NAMESPACE}:${LOGIN_EVENTS_KEY}`),
  };
}

/** Build an event whose ISO timestamp is `secondsAgo` before a fixed epoch. */
function event(id: string, secondsAgo: number) {
  const base = new Date(2026, 11, 10, 12, 0, 0).getTime();
  return createLoginEvent(new Date(base - secondsAgo * 1000), id);
}

describe('LocalLoginEventRepository', () => {
  it('persists events as JSON under the namespaced key', async () => {
    const { repository, raw } = setup();
    await repository.record(event('a', 30));

    const stored = JSON.parse(raw() ?? 'null') as unknown;
    expect(Array.isArray(stored)).toBe(true);
    expect((stored as Array<{ id: string }>)[0]?.id).toBe('a');
  });

  it('lists events oldest first regardless of insertion order', async () => {
    const { repository } = setup();
    await repository.record(event('newest', 0));
    await repository.record(event('oldest', 120));
    await repository.record(event('middle', 60));

    const ids = (await repository.list()).map((entry) => entry.id);
    expect(ids).toEqual(['oldest', 'middle', 'newest']);
  });

  it('is idempotent by event id', async () => {
    const { repository } = setup();
    const first = event('same', 10);
    await repository.record(first);
    await repository.record(first);
    await repository.record({ ...first, timestamp: '99:99:99' });

    const events = await repository.list();
    expect(events).toHaveLength(1);
    expect(events[0]?.id).toBe('same');
    expect(events[0]?.timestamp).toBe(first.timestamp);
  });

  it('heals corrupt JSON into an empty list', async () => {
    const backend = createMemoryBackend();
    const storage = new SafeStorage(NAMESPACE, backend);
    backend.setItem(`${NAMESPACE}:${LOGIN_EVENTS_KEY}`, '{broken json');
    const repository = new LocalLoginEventRepository(storage);

    expect(await repository.list()).toEqual([]);
    expect(backend.getItem(`${NAMESPACE}:${LOGIN_EVENTS_KEY}`)).toBeNull();

    // The repository remains usable afterwards.
    await repository.record(event('recovered', 0));
    expect((await repository.list()).map((entry) => entry.id)).toEqual(['recovered']);
  });

  it('drops malformed entries and non-array payloads', async () => {
    const backend = createMemoryBackend();
    const storage = new SafeStorage(NAMESPACE, backend);
    const key = `${NAMESPACE}:${LOGIN_EVENTS_KEY}`;

    backend.setItem(key, JSON.stringify([event('ok', 10), { nope: true }, null]));
    const repository = new LocalLoginEventRepository(storage);
    expect((await repository.list()).map((entry) => entry.id)).toEqual(['ok']);

    backend.setItem(key, JSON.stringify({ not: 'an array' }));
    expect(await repository.list()).toEqual([]);
  });

  it('trims to maxEvents keeping the newest', async () => {
    const { repository } = setup(3);
    await repository.record(event('e1', 50));
    await repository.record(event('e2', 40));
    await repository.record(event('e3', 30));
    await repository.record(event('e4', 20));
    await repository.record(event('e5', 10));

    const ids = (await repository.list()).map((entry) => entry.id);
    expect(ids).toEqual(['e3', 'e4', 'e5']);
  });

  it('clears all events', async () => {
    const { repository, raw } = setup();
    await repository.record(event('a', 0));
    await repository.clear();
    expect(await repository.list()).toEqual([]);
    expect(raw()).toBeNull();
  });

  it('works when storage is unavailable', async () => {
    const brokenStorage = new SafeStorage(NAMESPACE, {
      length: 0,
      getItem: () => {
        throw new Error('disabled');
      },
      setItem: () => {
        throw new Error('disabled');
      },
      removeItem: () => {
        throw new Error('disabled');
      },
      key: () => {
        throw new Error('disabled');
      },
    });
    const repository = new LocalLoginEventRepository(brokenStorage);
    await expect(repository.record(event('a', 0))).resolves.toBeUndefined();
    expect(await repository.list()).toEqual([]);
    await expect(repository.clear()).resolves.toBeUndefined();
  });
});
