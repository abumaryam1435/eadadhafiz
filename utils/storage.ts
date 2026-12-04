/**
 * Smart Storage & Quota Resilience Utility
 *
 * Protects all browsers — especially iOS Safari & Chrome on iPhone (WebKit 5 MB localStorage limit) —
 * against QuotaExceededError ("The quota has been exceeded") without losing any user data:
 *
 * 1. Global localStorage guard intercepts QuotaExceededError across all direct localStorage.setItem calls.
 * 2. Automatically purges 100% rebuildable caches (e.g. mushaf_page_verses_v1_*).
 * 3. Stores large payloads (full app snapshot, custom logos, certificate & card template images)
 *    in IndexedDB (hundreds of MB quota on iOS) while keeping a compact, image-free copy in localStorage.
 * 4. Strictly protects critical keys (halaqaSyncQueue, user login session, theme) from ever being evicted.
 */

export const APP_DATA_CACHE_KEY = 'halaqaAppData_local_cache';
export const SYNC_QUEUE_KEY = 'halaqaSyncQueue';
export const CERTIFICATE_CONFIG_KEY = 'simpleCertificateConfig';
export const CARD_CONFIG_KEY = 'simpleCardConfig';

const CRITICAL_KEYS = new Set<string>([
  SYNC_QUEUE_KEY,
  'halaqaCurrentUser',
  'halaqaSessionStart',
  'halaqaTheme_v2',
]);

const REBUILDABLE_KEY_PREFIXES = ['mushaf_page_verses_v1_'];

// Strings larger than ~24 KB that look like base64 data URLs are kept in IndexedDB (not localStorage)
const LARGE_DATA_URL_THRESHOLD = 24 * 1024;
// Any single JSON write to localStorage larger than ~1.5 MB gets compacted for localStorage + mirrored to IndexedDB
const LARGE_PAYLOAD_THRESHOLD = 1.5 * 1024 * 1024;

const IDB_NAME = 'hafiz_safe_storage_v1';
const IDB_STORE = 'kv';
const IDB_VERSION = 1;

// In-memory fallback map when both localStorage and IndexedDB are restricted
const memoryFallback = new Map<string, string>();
let idbPromise: Promise<IDBDatabase | null> | null = null;
let rawSetItemFn: ((this: Storage, key: string, value: string) => void) | null = null;
let guardInstalled = false;

export function isQuotaExceededError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'object') {
    const e = err as { name?: string; code?: number; message?: string };
    const name = String(e.name || '');
    const msg = String(e.message || '').toLowerCase();
    if (
      name === 'QuotaExceededError' ||
      name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      e.code === 22 ||
      e.code === 1014 ||
      msg.includes('quota') ||
      msg.includes('exceeded') ||
      msg.includes('storage full')
    ) {
      return true;
    }
  }
  const str = String(err).toLowerCase();
  return str.includes('quota') || str.includes('exceeded');
}

function getNativeStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function nativeSetItem(storage: Storage, key: string, value: string): void {
  if (rawSetItemFn) {
    rawSetItemFn.call(storage, key, value);
  } else {
    storage.setItem(key, value);
  }
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.resolve(null);
  }
  if (idbPromise) return idbPromise;

  idbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {}
          idbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        idbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      idbPromise = null;
      resolve(null);
    }
  });

  return idbPromise;
}

export async function idbGetItem<T = any>(key: string): Promise<T | null> {
  try {
    const db = await openIdb();
    if (!db) {
      const mem = memoryFallback.get(key);
      return mem !== undefined ? (JSON.parse(mem) as T) : null;
    }
    return await new Promise<T | null>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const req = store.get(key);
        req.onsuccess = () => {
          resolve(req.result !== undefined ? (req.result as T) : null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

export async function idbSetItem(key: string, value: any): Promise<boolean> {
  try {
    const db = await openIdb();
    if (!db) {
      try {
        memoryFallback.set(key, typeof value === 'string' ? value : JSON.stringify(value));
      } catch {}
      return false;
    }
    return await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        store.put(value, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  } catch {
    return false;
  }
}

export async function idbRemoveItem(key: string): Promise<void> {
  memoryFallback.delete(key);
  try {
    const db = await openIdb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // Ignore
  }
}

/**
 * Recursively clones a JSON-serializable object and strips large base64 data URLs (>24 KB)
 * ONLY for the localStorage copy. Original object in memory, IndexedDB, and Firebase is untouched.
 */
export function stripLargeBase64ForLocalStorage<T>(
  input: T,
  threshold = LARGE_DATA_URL_THRESHOLD
): { compact: T; hadLargeAssets: boolean } {
  let hadLargeAssets = false;

  const visit = (val: any): any => {
    if (typeof val === 'string') {
      if (val.length > threshold && val.startsWith('data:')) {
        hadLargeAssets = true;
        return null;
      }
      return val;
    }
    if (Array.isArray(val)) {
      return val.map(visit);
    }
    if (val && typeof val === 'object') {
      const out: Record<string, any> = {};
      for (const k of Object.keys(val)) {
        out[k] = visit(val[k]);
      }
      return out;
    }
    return val;
  };

  return { compact: visit(input) as T, hadLargeAssets };
}

/**
 * Removes all 100% rebuildable cache keys (like Quran page verse layouts) from localStorage.
 */
export function purgeRebuildableCaches(storageArg?: Storage | null): number {
  const storage = storageArg ?? getNativeStorage();
  if (!storage) return 0;

  let removedCount = 0;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key) continue;
      if (REBUILDABLE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      try {
        storage.removeItem(key);
        removedCount++;
      } catch {}
    }
  } catch {}
  return removedCount;
}

/**
 * Compacts an existing JSON key in localStorage by mirroring its full content to IndexedDB first,
 * then replacing the localStorage entry with a base64-stripped version.
 */
function compactExistingKeyInLocalStorage(storage: Storage, key: string, minSizeBytes = 100_000): boolean {
  try {
    const raw = storage.getItem(key);
    if (!raw || raw.length < minSizeBytes) return false;
    const parsed = JSON.parse(raw);
    const { compact, hadLargeAssets } = stripLargeBase64ForLocalStorage(parsed);
    if (!hadLargeAssets) return false;

    // Mirror full unmodified data into IndexedDB before shrinking localStorage copy
    void idbSetItem(key, parsed);
    const compactStr = JSON.stringify(compact);
    if (compactStr.length < raw.length) {
      nativeSetItem(storage, key, compactStr);
      return true;
    }
  } catch {
    // Ignore parse or write errors
  }
  return false;
}

/**
 * Reclaims space in localStorage safely without losing user data:
 * 1. Purges rebuildable caches (mushaf_page_verses_v1_*).
 * 2. Offloads heavy base64 images inside simpleCertificateConfig, simpleCardConfig, and app cache to IndexedDB.
 * 3. If a critical key (like halaqaSyncQueue or login session) still needs room, moves the full app cache
 *    to IndexedDB and clears only the duplicate localStorage copy.
 */
export function reclaimLocalStorageSpace(targetKey?: string, aggressive = false): void {
  const storage = getNativeStorage();
  if (!storage) return;

  // Step 1: Always purge rebuildable Quran page caches first
  purgeRebuildableCaches(storage);

  // Step 2: Shrink heavy base64 images inside config/cache keys (after mirroring full copy to IndexedDB)
  const heavyKeys = [CERTIFICATE_CONFIG_KEY, CARD_CONFIG_KEY, APP_DATA_CACHE_KEY];
  for (const key of heavyKeys) {
    if (key === targetKey) continue;
    compactExistingKeyInLocalStorage(storage, key, 40_000);
  }

  // Step 3: If aggressive or target is a critical key, free duplicate large cache copies safely
  if (aggressive || (targetKey && CRITICAL_KEYS.has(targetKey))) {
    for (const key of [CERTIFICATE_CONFIG_KEY, CARD_CONFIG_KEY, APP_DATA_CACHE_KEY]) {
      if (key === targetKey) continue;
      try {
        const raw = storage.getItem(key);
        if (raw && raw.length > 50_000) {
          try {
            void idbSetItem(key, JSON.parse(raw));
          } catch {}
          storage.removeItem(key);
        }
      } catch {}
    }
  }
}

/**
 * Attempts to write a key/value to localStorage safely.
 * Automatically handles large base64 JSON payloads and QuotaExceededError without ever throwing.
 */
function safeWriteToLocalStorage(storage: Storage, key: string, value: string): boolean {
  // Never store rebuildable mushaf page caches in localStorage
  if (REBUILDABLE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
    return true;
  }

  let valueToWrite = value;

  // Proactively keep large base64 images out of localStorage while preserving full copy in IndexedDB
  if (
    value.length > LARGE_DATA_URL_THRESHOLD &&
    (key === APP_DATA_CACHE_KEY ||
      key === CERTIFICATE_CONFIG_KEY ||
      key === CARD_CONFIG_KEY ||
      value.length > LARGE_PAYLOAD_THRESHOLD) &&
    value.includes('data:')
  ) {
    try {
      const parsed = JSON.parse(value);
      const { compact, hadLargeAssets } = stripLargeBase64ForLocalStorage(parsed);
      if (hadLargeAssets) {
        void idbSetItem(key, parsed);
        valueToWrite = JSON.stringify(compact);
      }
    } catch {
      // Not JSON — fall through and try writing normally
    }
  }

  // Attempt 1: direct write
  try {
    nativeSetItem(storage, key, valueToWrite);
    memoryFallback.delete(key);
    return true;
  } catch (err1) {
    if (!isQuotaExceededError(err1)) {
      memoryFallback.set(key, value);
      return false;
    }
  }

  // Attempt 2: reclaim rebuildable caches & shrink other heavy base64 entries, then retry
  reclaimLocalStorageSpace(key, false);
  try {
    nativeSetItem(storage, key, valueToWrite);
    memoryFallback.delete(key);
    return true;
  } catch {
    // Continue to attempt 3
  }

  // Attempt 3: aggressively clear duplicate cached copies (after mirroring to IndexedDB) and retry
  reclaimLocalStorageSpace(key, true);
  try {
    nativeSetItem(storage, key, valueToWrite);
    memoryFallback.delete(key);
    return true;
  } catch {
    // Final fallback: keep full value safe in IndexedDB + memory so app NEVER crashes
    try {
      const parsed = JSON.parse(value);
      void idbSetItem(key, parsed);
    } catch {
      void idbSetItem(key, value);
    }
    memoryFallback.set(key, value);
    console.warn(`[SafeStorage] Offloaded "${key}" to IndexedDB because localStorage quota is full.`);
    return false;
  }
}

/**
 * Proactive startup maintenance:
 * Immediately frees old mushaf caches and compacts oversized base64 entries for existing iPhone users
 * so previously stuck sessions recover automatically on next load without losing any data.
 */
export function runStartupStorageMaintenance(): void {
  const storage = getNativeStorage();
  if (!storage) return;

  try {
    purgeRebuildableCaches(storage);
    compactExistingKeyInLocalStorage(storage, CERTIFICATE_CONFIG_KEY, 40_000);
    compactExistingKeyInLocalStorage(storage, CARD_CONFIG_KEY, 40_000);
    compactExistingKeyInLocalStorage(storage, APP_DATA_CACHE_KEY, 80_000);
  } catch (e) {
    console.warn('[SafeStorage] Startup maintenance warning:', e);
  }
}

/**
 * Installs a global Storage.prototype.setItem guard for window.localStorage
 * so NO localStorage.setItem call anywhere in the application can ever throw an uncaught QuotaExceededError.
 */
export function installSafeStorageGuard(): void {
  if (guardInstalled || typeof window === 'undefined') return;
  guardInstalled = true;

  try {
    const proto = typeof Storage !== 'undefined' ? Storage.prototype : null;
    if (proto && typeof proto.setItem === 'function') {
      rawSetItemFn = proto.setItem;
      proto.setItem = function guardedSetItem(this: Storage, key: string, value: string) {
        let isLocal = false;
        try {
          isLocal = this === window.localStorage;
        } catch {
          isLocal = false;
        }

        if (isLocal) {
          safeWriteToLocalStorage(this, String(key), String(value));
          return;
        }

        // sessionStorage or custom Storage: still guard against quota errors
        try {
          rawSetItemFn!.call(this, String(key), String(value));
        } catch (err) {
          if (isQuotaExceededError(err)) {
            console.warn(`[SafeStorage] Ignored sessionStorage quota error for "${key}".`);
          } else {
            throw err;
          }
        }
      };
    }
  } catch (e) {
    console.warn('[SafeStorage] Could not wrap Storage.prototype.setItem:', e);
  }

  runStartupStorageMaintenance();
}

export const safeLocalStorage = {
  getItem: (key: string): string | null => {
    try {
      const storage = getNativeStorage();
      if (storage) {
        const val = storage.getItem(key);
        if (val !== null) return val;
      }
      return memoryFallback.get(key) ?? null;
    } catch (e) {
      console.warn(`[SafeStorage] Failed to get item ${key}:`, e);
      return memoryFallback.get(key) ?? null;
    }
  },

  setItem: (key: string, value: string): boolean => {
    try {
      const storage = getNativeStorage();
      if (!storage) {
        memoryFallback.set(key, value);
        return false;
      }
      return safeWriteToLocalStorage(storage, key, value);
    } catch (e) {
      console.warn(`[SafeStorage] Failed to set item ${key}:`, e);
      memoryFallback.set(key, value);
      return false;
    }
  },

  removeItem: (key: string): void => {
    memoryFallback.delete(key);
    try {
      const storage = getNativeStorage();
      if (storage) storage.removeItem(key);
    } catch (e) {
      console.warn(`[SafeStorage] Failed to remove item ${key}:`, e);
    }
  },

  /**
   * Persists a large JSON object (which may contain high-resolution base64 images)
   * safely into IndexedDB in full, plus a compact image-free copy in localStorage.
   */
  setLargeJson: <T,>(key: string, value: T | null): void => {
    if (value === null || value === undefined) {
      safeLocalStorage.removeItem(key);
      void idbRemoveItem(key);
      return;
    }
    // 1. Always persist complete unmodified object in IndexedDB
    void idbSetItem(key, value);

    // 2. Persist compact copy (without >24 KB base64 strings) in localStorage for instant sync boot
    try {
      const { compact } = stripLargeBase64ForLocalStorage(value);
      safeLocalStorage.setItem(key, JSON.stringify(compact));
    } catch (e) {
      console.warn(`[SafeStorage] Failed to serialize compact JSON for ${key}:`, e);
    }
  },

  /**
   * Loads the full JSON object from IndexedDB first (preserving all large images),
   * falling back to localStorage if not yet in IndexedDB.
   */
  getLargeJson: async <T,>(key: string): Promise<T | null> => {
    const fromIdb = await idbGetItem<T>(key);
    if (fromIdb !== null && fromIdb !== undefined) {
      return fromIdb;
    }
    try {
      const raw = safeLocalStorage.getItem(key);
      if (raw) return JSON.parse(raw) as T;
    } catch {}
    return null;
  },

  removeLargeJson: (key: string): void => {
    safeLocalStorage.removeItem(key);
    void idbRemoveItem(key);
  },
};
