/**
 * Unit tests for SafeStorage.
 */

import { describe, expect, it } from 'vitest';
import { SafeStorage } from '../Storage.ts';
import type { StorageBackend } from '../Storage.ts';

/** Minimal in-memory Web Storage implementation. */
function createMemoryBackend(): StorageBackend & { dump(): Record<string, string> } {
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
    dump: (): Record<string, string> => Object.fromEntries(map),
  };
}

/** Backend that throws on every operation (private mode / disabled storage). */
function createBrokenBackend(): StorageBackend {
  const boom = (): never => {
    throw new Error('storage disabled');
  };
  return {
    length: 0,
    getItem: boom,
    setItem: boom,
    removeItem: boom,
    key: boom,
  };
}

describe('SafeStorage', () => {
  it('namespaces keys', () => {
    const storage = new SafeStorage('crt-vt220', createMemoryBackend());
    expect(storage.prefix).toBe('crt-vt220:');
    expect(storage.keyFor('login-events')).toBe('crt-vt220:login-events');
  });

  it('round-trips JSON values', () => {
    const storage = new SafeStorage('app', createMemoryBackend());
    expect(storage.set('x', { a: 1, b: [true, null] })).toBe(true);
    expect(storage.get('x', { a: 0 })).toEqual({ a: 1, b: [true, null] });
    expect(storage.has('x')).toBe(true);
  });

  it('returns the fallback for missing keys', () => {
    const storage = new SafeStorage('app', createMemoryBackend());
    expect(storage.get('missing', 'fallback')).toBe('fallback');
  });

  it('returns the fallback for corrupt JSON', () => {
    const backend = createMemoryBackend();
    backend.setItem('app:bad', '{not json');
    const storage = new SafeStorage('app', backend);
    expect(storage.get('bad', 42)).toBe(42);
  });

  it('never throws when the backend throws', () => {
    const storage = new SafeStorage('app', createBrokenBackend());
    expect(storage.get('k', 'fallback')).toBe('fallback');
    expect(storage.set('k', 1)).toBe(false);
    expect(() => storage.remove('k')).not.toThrow();
    expect(() => storage.clearNamespace()).not.toThrow();
    expect(storage.readRaw('k')).toBeNull();
  });

  it('clearNamespace only removes its own keys', () => {
    const backend = createMemoryBackend();
    const app = new SafeStorage('app', backend);
    const other = new SafeStorage('other', backend);
    app.set('a', 1);
    app.set('b', 2);
    other.set('c', 3);

    app.clearNamespace();

    expect(app.get('a', null)).toBeNull();
    expect(app.get('b', null)).toBeNull();
    expect(other.get('c', null)).toBe(3);
  });

  it('falls back to the default namespace for an empty one', () => {
    const storage = new SafeStorage('  : ', createMemoryBackend());
    expect(storage.prefix).toBe('crt-vt220:');
  });
});
