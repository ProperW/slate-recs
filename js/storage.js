/**
 * Triple-redundant durable persistence for Slate on iOS Safari & Home Screen PWAs.
 *
 * Mirrors taste state across:
 *   1. localStorage (instant synchronous read/write)
 *   2. IndexedDB (survives aggressive iOS localStorage sweeps)
 *   3. CacheStorage dedicated 'slate-user-state-v1' bucket (never cleared by sw.js upgrades)
 *
 * Also supports compact URL-hash sync links (#sync=...) so users can transfer or merge
 * selections across Safari <-> iOS Home Screen icon or another device in one tap.
 */

export const STORAGE_KEY = 'slate_taste_state_v1';
export const USER_STATE_CACHE = 'slate-user-state-v1';
const USER_STATE_CACHE_URL = '/__slate_user_state_v1__.json';
const IDB_NAME = 'slate_durable_db';
const IDB_STORE = 'kv';
const IDB_KEY = 'taste_state_v1';

let persistRequested = false;

export function requestPersistentStorage() {
  if (persistRequested) return;
  persistRequested = true;
  try {
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      navigator.storage.persist().catch(() => {});
    }
  } catch {
    // ignore unsupported environments
  }
}

export function countUserSignals(state) {
  if (!state || typeof state !== 'object') return 0;
  const rCount = Object.keys(state.ratings || {}).length;
  const mlCount = Array.isArray(state.myList) ? state.myList.length : 0;
  const ni = state.notInterested || state.deferred || {};
  const niSet = new Set([
    ...Object.keys(ni.me || {}),
    ...Object.keys(ni.jess || {}),
    ...Object.keys(ni.parents || {})
  ]);
  return rCount + mlCount + niSet.size;
}

export function readLocalState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function writeLocalState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota/private-mode errors
  }
}

function openIDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readIDBState() {
  try {
    const db = await openIDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeIDBState(state) {
  try {
    const db = await openIDB();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(state, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

async function readCacheBackup() {
  try {
    if (typeof caches === 'undefined') return null;
    const cache = await caches.open(USER_STATE_CACHE);
    const res = await cache.match(USER_STATE_CACHE_URL);
    if (!res) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function writeCacheBackup(state) {
  try {
    if (typeof caches === 'undefined') return;
    const cache = await caches.open(USER_STATE_CACHE);
    const body = JSON.stringify(state);
    await cache.put(
      USER_STATE_CACHE_URL,
      new Response(body, {
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      })
    );
  } catch {
    // ignore
  }
}

/**
 * Writes state to all three durable layers (localStorage, IndexedDB, CacheStorage).
 */
export function persistStateEverywhere(state) {
  requestPersistentStorage();
  writeLocalState(state);
  writeIDBState(state);
  writeCacheBackup(state);
}

/**
 * Reads all durable stores and returns all non-empty snapshots so the engine can
 * recover or safely merge without ever letting an empty store overwrite saved work.
 */
export async function readAllDurableStates() {
  const [idb, cache] = await Promise.all([readIDBState(), readCacheBackup()]);
  const local = readLocalState();
  return [local, idb, cache].filter((s) => s && typeof s === 'object');
}

/**
 * Probes each of the 3 durable storage layers independently for Settings -> App Health.
 */
export async function getStorageDiagnostics() {
  let localAvailable = false;
  let localState = null;
  try {
    if (typeof localStorage !== 'undefined') {
      localAvailable = true;
      localState = readLocalState();
    }
  } catch {
    localAvailable = false;
  }

  let idbAvailable = false;
  let idbState = null;
  try {
    if (typeof indexedDB !== 'undefined') {
      const db = await openIDB();
      idbAvailable = Boolean(db);
      idbState = await readIDBState();
    }
  } catch {
    idbAvailable = false;
  }

  let cacheAvailable = false;
  let cacheState = null;
  try {
    if (typeof caches !== 'undefined') {
      await caches.open(USER_STATE_CACHE);
      cacheAvailable = true;
      cacheState = await readCacheBackup();
    }
  } catch {
    cacheAvailable = false;
  }

  let persisted = null;
  try {
    if (navigator.storage && typeof navigator.storage.persisted === 'function') {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    persisted = null;
  }

  return {
    localStorage: {
      ok: localAvailable,
      hasData: Boolean(localState),
      signals: countUserSignals(localState),
      updatedAt: localState?.updatedAt || 0
    },
    indexedDB: {
      ok: idbAvailable,
      hasData: Boolean(idbState),
      signals: countUserSignals(idbState),
      updatedAt: idbState?.updatedAt || 0
    },
    cacheStorage: {
      ok: cacheAvailable,
      hasData: Boolean(cacheState),
      signals: countUserSignals(cacheState),
      updatedAt: cacheState?.updatedAt || 0
    },
    persisted
  };
}

/**
 * Encodes compact user selections (ratings, My List, Not Interested, preferences) into a
 * shareable URL hash payload (#sync=...) for moving/merging between Safari & Home Screen PWA.
 */
export function encodeSyncHash(state) {
  const compact = {
    v: 3,
    r: {},
    ni: { me: [], jess: [], parents: [] },
    ml: []
  };

  for (const [id, entry] of Object.entries(state.ratings || {})) {
    if (!entry?.rating) continue;
    compact.r[id] = [entry.rating, entry.context || 'quiz', entry.imdb || ''];
  }
  for (const prof of ['me', 'jess', 'parents']) {
    compact.ni[prof] = Object.keys(state.notInterested?.[prof] || {});
  }
  compact.ml = (state.myList || []).map((e) => [e.id, e.context || 'me', e.imdb || '']);

  if (Array.isArray(state.disabledPlatforms) && state.disabledPlatforms.length > 0) {
    compact.dp = [...state.disabledPlatforms];
  }
  if (Array.isArray(state.customBlocklist) && state.customBlocklist.length > 0) {
    compact.cb = [...state.customBlocklist];
  }

  const json = JSON.stringify(compact);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `#sync=${b64}`;
}

export function decodeSyncHash(hashStr) {
  if (!hashStr || typeof hashStr !== 'string') return null;
  const idx = hashStr.indexOf('#sync=');
  if (idx === -1) return null;
  try {
    let b64 = hashStr.slice(idx + 6).trim().replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const compact = JSON.parse(new TextDecoder().decode(bytes));
    if (!compact || typeof compact !== 'object') return null;
    return compact;
  } catch {
    return null;
  }
}
