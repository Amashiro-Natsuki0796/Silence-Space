/**
 * SafeStorage — a defensive, namespaced wrapper around `localStorage`.
 *
 * Browsers can make Web Storage unusable in many ways: Safari private mode,
 * disabled site data, per-origin quota exhaustion, or a thrown exception when
 * merely reading the `localStorage` getter. This module never lets any of that
 * escape: every operation is wrapped in try/catch and degrades to an in-memory
 * no-op (reads return the caller's fallback, writes report failure).
 *
 * Values are stored as JSON under a namespaced key, e.g.:
 *   `crt-vt220:login-events`
 *
 * A backend may be injected (see the second constructor argument) which keeps
 * the wrapper fully unit-testable without touching global browser state.
 */

/** The subset of the Web Storage API this wrapper relies on. */
export type StorageBackend = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'
>;

/** Default namespace used by the shared `storage` singleton. */
export const DEFAULT_STORAGE_NAMESPACE = 'crt-vt220';

/** Normalise a namespace: trim, strip a trailing colon and fall back if empty. */
function normalizeNamespace(namespace: string | undefined): string {
  const cleaned = (namespace ?? '').trim().replace(/:+$/, '');
  return cleaned.length > 0 ? cleaned : DEFAULT_STORAGE_NAMESPACE;
}

export class SafeStorage {
  private readonly namespace: string;

  /**
   * `undefined` = auto-detect the global localStorage lazily (the default),
   * `null` = storage is unavailable, an object = an injected test backend.
   */
  private readonly explicitBackend: StorageBackend | null | undefined;

  /** Cached auto-detection result; `undefined` means "not probed yet". */
  private detectedBackend: StorageBackend | null | undefined;

  constructor(namespace: string = DEFAULT_STORAGE_NAMESPACE, backend?: StorageBackend | null) {
    this.namespace = normalizeNamespace(namespace);
    this.explicitBackend = backend;
  }

  /** Prefix shared by all keys owned by this instance, e.g. `crt-vt220:`. */
  get prefix(): string {
    return `${this.namespace}:`;
  }

  /** Fully qualified storage key for a logical key. */
  keyFor(key: string): string {
    return `${this.prefix}${key}`;
  }

  /**
   * Read and JSON-parse a value. Returns `fallback` when storage is unavailable,
   * the key is missing, the payload is not valid JSON, or parsing throws.
   */
  get<T>(key: string, fallback: T): T {
    const raw = this.readRaw(key);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  /** Store a value as JSON. Returns false when nothing could be written. */
  set(key: string, value: unknown): boolean {
    const backend = this.resolveBackend();
    if (!backend) return false;
    try {
      backend.setItem(this.keyFor(key), JSON.stringify(value));
      return true;
    } catch {
      // Quota exceeded, cyclic structure, disabled storage, ...
      return false;
    }
  }

  /** Remove one namespaced key. Never throws. */
  remove(key: string): void {
    const backend = this.resolveBackend();
    if (!backend) return;
    try {
      backend.removeItem(this.keyFor(key));
    } catch {
      // Ignore: storage may have become unavailable.
    }
  }

  /** Remove every key owned by this namespace. Never throws. */
  clearNamespace(): void {
    const backend = this.resolveBackend();
    if (!backend) return;
    try {
      const doomed: string[] = [];
      for (let index = 0; index < backend.length; index += 1) {
        const key = backend.key(index);
        if (key !== null && key.startsWith(this.prefix)) doomed.push(key);
      }
      for (const key of doomed) backend.removeItem(key);
    } catch {
      // Ignore: enumeration may be blocked by the browser.
    }
  }

  /** Raw string value without JSON parsing, or null when unavailable/missing. */
  readRaw(key: string): string | null {
    const backend = this.resolveBackend();
    if (!backend) return null;
    try {
      const value = backend.getItem(this.keyFor(key));
      return value === null || value === undefined ? null : value;
    } catch {
      return null;
    }
  }

  /** True when the logical key currently exists in storage. */
  has(key: string): boolean {
    return this.readRaw(key) !== null;
  }

  /**
   * Resolve the storage backend. Auto-detection probes a throwaway key once,
   * because merely accessing `window.localStorage` can throw in some browsers.
   */
  private resolveBackend(): StorageBackend | null {
    if (this.explicitBackend !== undefined) return this.explicitBackend;
    if (this.detectedBackend !== undefined) return this.detectedBackend;

    let detected: StorageBackend | null = null;
    try {
      const candidate = globalThis.localStorage as StorageBackend | undefined;
      if (candidate) {
        const probeKey = `${this.prefix}__probe__`;
        candidate.setItem(probeKey, '1');
        candidate.removeItem(probeKey);
        detected = candidate;
      }
    } catch {
      detected = null;
    }

    this.detectedBackend = detected;
    return detected;
  }
}

/** Shared storage instance for the whole application. */
export const storage = new SafeStorage(DEFAULT_STORAGE_NAMESPACE);
