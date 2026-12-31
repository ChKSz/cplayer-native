import type { LyricPayload, Track } from '../types/music';

const DB_NAME = 'CPlayer5DB';
const DB_VERSION = 4;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      const fail = () => {
        dbPromise = null;
        resolve(null);
      };
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onerror = fail;
        req.onblocked = fail;
        req.onsuccess = () => {
          const db = req.result;
          db.onclose = () => { dbPromise = null; };
          db.onversionchange = () => {
            db.close();
            dbPromise = null;
          };
          resolve(db);
        };
        req.onupgradeneeded = (e) => {
          const db = (e.target as IDBOpenDBRequest).result;
          if (!db.objectStoreNames.contains('playlists')) {
            const store = db.createObjectStore('playlists', { keyPath: 'id' });
            store.createIndex('timestamp', 'timestamp');
          }
          if (!db.objectStoreNames.contains('lyrics')) {
            db.createObjectStore('lyrics', { keyPath: 'songId' });
          }
          if (!db.objectStoreNames.contains('mediaAssets')) {
            db.createObjectStore('mediaAssets', { keyPath: 'key' });
          }
        };
      } catch {
        fail();
      }
    });
  }
  return dbPromise;
}

export async function getCachedPlaylist(
  id: string,
): Promise<{ id: string; name: string; songs: Track[]; timestamp: number } | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('playlists', 'readonly');
      const req = tx.objectStore('playlists').get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedPlaylist(id: string, name: string, songs: Track[]): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('playlists', 'readwrite');
      tx.objectStore('playlists').put({ id, name, songs, timestamp: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export type CachedLyric = LyricPayload & { timestamp: number; missing?: boolean };

export async function getCachedLyric(
  songId: string | number,
): Promise<CachedLyric | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('lyrics', 'readonly');
      const req = tx.objectStore('lyrics').get(String(songId));
      req.onsuccess = () => {
        const val = req.result;
        resolve(
          val
            ? {
                lrc: val.lrc || '',
                tlrc: val.tlrc || '',
                romalrc: val.romalrc || '',
                qrc: val.qrc || '',
                klyric: val.klyric || '',
                timestamp: val.version === 2 ? val.timestamp : 0,
                embedded: val.embedded === true,
                missing: val.missing === true,
                yrc: val.yrc || '',
                ytlrc: val.ytlrc || '',
                yromalrc: val.yromalrc || '',
              }
            : null,
        );
      };
      req.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedLyric(
  songId: string | number,
  payload: CachedLyric,
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('lyrics', 'readwrite');
      tx.objectStore('lyrics').put({
        songId: String(songId),
        ...payload,
        version: 2,
      });
      tx.oncomplete = () => resolve();
      tx.onabort = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getDbCacheStats(): Promise<{ playlistCount: number; lyricCount: number }> {
  const db = await openDb();
  if (!db) return { playlistCount: 0, lyricCount: 0 };
  const countStore = (storeName: string): Promise<number> =>
    new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).count();
        req.onsuccess = () => resolve(Number(req.result) || 0);
        req.onerror = () => resolve(0);
      } catch {
        resolve(0);
      }
    });
  const [playlistCount, lyricCount] = await Promise.all([
    countStore('playlists'),
    countStore('lyrics'),
  ]);
  return { playlistCount, lyricCount };
}

export async function clearDbCaches(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(['playlists', 'lyrics'], 'readwrite');
      tx.objectStore('playlists').clear();
      tx.objectStore('lyrics').clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getMediaAsset(key: string): Promise<string | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('mediaAssets', 'readonly');
      const req = tx.objectStore('mediaAssets').get(key);
      req.onsuccess = () => {
        const value = req.result as { dataUrl?: unknown } | undefined;
        resolve(typeof value?.dataUrl === 'string' ? value.dataUrl : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setMediaAsset(key: string, dataUrl: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('mediaAssets', 'readwrite');
      tx.objectStore('mediaAssets').put({ key, dataUrl, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteMediaAsset(key: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('mediaAssets', 'readwrite');
      tx.objectStore('mediaAssets').delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function listMediaAssetsByPrefix(prefix: string): Promise<Record<string, string>> {
  const db = await openDb();
  if (!db) return {};
  return new Promise((resolve) => {
    try {
      const result: Record<string, string> = {};
      const tx = db.transaction('mediaAssets', 'readonly');
      const store = tx.objectStore('mediaAssets');
      const range =
        typeof IDBKeyRange !== 'undefined' && prefix
          ? IDBKeyRange.bound(prefix, `${prefix}\uffff`, false, false)
          : undefined;
      const req = store.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve(result);
          return;
        }
        const value = cursor.value as { key?: unknown; dataUrl?: unknown } | undefined;
        if (typeof value?.key === 'string' && value.key.startsWith(prefix) && typeof value.dataUrl === 'string') {
          result[value.key] = value.dataUrl;
        }
        cursor.continue();
      };
      req.onerror = () => resolve(result);
    } catch {
      resolve({});
    }
  });
}
