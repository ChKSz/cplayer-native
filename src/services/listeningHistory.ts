import type { AuthUser, Track } from '../types/music';

const KEY = 'cp_listening_history_v1';
const PINS = 'cp_pinned_playlists_v1';
const RECENT_PLAYLISTS = 'cp_recent_playlists_v1';
const PLAYLIST_ORDER = 'cp_playlist_order_v1';
export const HISTORY_LIMIT = 200;
const RECENT_PLAYLISTS_LIMIT = 20;
const listeners = new Set<() => void>();
const snapshots = new Map<string, Track[]>();

export function libraryScope(user: AuthUser | null): string {
  if (!user) return ':guest';
  return user.id != null ? `:id:${user.id}` : `:name:${user.username}`;
}

function readArray(key: string): unknown[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function writeArray(key: string, data: unknown[]): boolean {
  try {
    if (data.length) localStorage.setItem(key, JSON.stringify(data));
    else localStorage.removeItem(key);
    return true;
  } catch { return false; }
}

// Never persist the playback response (signed audio URLs, expiration etc.).
function metadata(value: unknown): Track | null {
  if (!value || typeof value !== 'object') return null;
  const { id, name, artist, album, cover } = value as Partial<Track>;
  if ((typeof id !== 'string' && typeof id !== 'number') || !String(id).trim() ||
      typeof name !== 'string' || !name.trim()) return null;
  const trimmedCover = typeof cover === 'string' ? cover.trim() : '';
  return {
    id, name,
    artist: typeof artist === 'string' ? artist : '',
    album: typeof album === 'string' ? album : '',
    cover: /^https?:\/\//i.test(trimmedCover)
      ? trimmedCover.replace(/^http:\/\//i, 'https://')
      : '',
  };
}

export function listeningHistory(user: AuthUser | null): Track[] {
  const key = KEY + libraryScope(user);
  let snapshot = snapshots.get(key);
  if (!snapshot) {
    const unique = new Map<string, Track>();
    for (const entry of readArray(key)) {
      const track = metadata(entry);
      if (track && !unique.has(String(track.id))) unique.set(String(track.id), track);
      if (unique.size === HISTORY_LIMIT) break;
    }
    snapshot = [...unique.values()];
    snapshots.set(key, snapshot);
  }
  return snapshot;
}

export function subscribeHistory(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function recordPlayed(track: Track, user: AuthUser | null = null): void {
  const entry = metadata(track);
  if (!entry) return;
  const old = listeningHistory(user);
  const previous = old.find(t => String(t.id) === String(entry.id));
  if (previous) {
    entry.cover ||= previous.cover;
    entry.album ||= previous.album;
    entry.artist ||= previous.artist;
  }
  const snapshot = [entry, ...old.filter(t => t !== previous)].slice(0, HISTORY_LIMIT);
  const key = KEY + libraryScope(user);
  snapshots.set(key, snapshot);
  writeArray(key, snapshot);
  listeners.forEach(notify => notify());
}

export function removeFromListeningHistory(user: AuthUser | null, trackId: string | number): boolean {
  const old = listeningHistory(user);
  const target = String(trackId);
  const next = old.filter(t => String(t.id) !== target);
  if (next.length === old.length) return false;
  const key = KEY + libraryScope(user);
  snapshots.set(key, next);
  const saved = writeArray(key, next);
  listeners.forEach(notify => notify());
  return saved;
}

export function clearListeningHistory(user: AuthUser | null): boolean {
  const key = KEY + libraryScope(user);
  const cleared = writeArray(key, []);
  snapshots.set(key, []);
  listeners.forEach(notify => notify());
  return cleared;
}

export function recentPlaylists(user: AuthUser | null): string[] {
  return [...new Set(
    readArray(RECENT_PLAYLISTS + libraryScope(user))
      .filter((id): id is string => typeof id === 'string' && !!id.trim()),
  )].slice(0, RECENT_PLAYLISTS_LIMIT);
}

export function recordRecentPlaylist(user: AuthUser | null, playlistId: string): void {
  const id = typeof playlistId === 'string' ? playlistId.trim() : '';
  if (!id) return;
  const next = [id, ...recentPlaylists(user).filter(item => item !== id)].slice(0, RECENT_PLAYLISTS_LIMIT);
  writeArray(RECENT_PLAYLISTS + libraryScope(user), next);
}

export function sortPlaylistsRecentFirst<T extends { id: string }>(lists: T[], recentIds: string[]): T[] {
  const ranks = new Map(recentIds.map((id, i) => [id, i]));
  return [...lists].sort((a, b) => (ranks.get(a.id) ?? recentIds.length) - (ranks.get(b.id) ?? recentIds.length));
}

export function pinnedPlaylists(user: AuthUser | null): string[] {
  return [...new Set(readArray(PINS + libraryScope(user)).filter((id): id is string => typeof id === 'string' && !!id))];
}

export function savePins(user: AuthUser | null, ids: string[]) { return writeArray(PINS + libraryScope(user), ids); }

export function pinnedFirst<T extends { id: string }>(lists: T[], pins: string[]): T[] {
  const ranks = new Map(pins.map((id, i) => [id, i]));
  return [...lists].sort((a, b) => (ranks.get(a.id) ?? pins.length) - (ranks.get(b.id) ?? pins.length));
}

export function playlistOrder(user: AuthUser | null): string[] {
  return [...new Set(
    readArray(PLAYLIST_ORDER + libraryScope(user))
      .filter((id): id is string => typeof id === 'string' && !!id.trim()),
  )];
}

export function savePlaylistOrder(user: AuthUser | null, ids: string[]): boolean {
  const clean = [...new Set(ids.filter((id): id is string => typeof id === 'string' && !!id.trim()))];
  return writeArray(PLAYLIST_ORDER + libraryScope(user), clean);
}

export function orderPlaylists<T extends { id: string }>(lists: T[], pins: string[], order: string[]): T[] {
  const pinRank = new Map<string, number>();
  pins.forEach((id) => {
    if (!pinRank.has(id)) pinRank.set(id, pinRank.size);
  });
  const orderRank = new Map<string, number>();
  order.forEach((id) => {
    if (!pinRank.has(id) && !orderRank.has(id)) orderRank.set(id, orderRank.size);
  });
  const pinned: T[] = [];
  const ordered: T[] = [];
  const rest: T[] = [];
  for (const item of lists) {
    if (pinRank.has(item.id)) pinned.push(item);
    else if (orderRank.has(item.id)) ordered.push(item);
    else rest.push(item);
  }
  pinned.sort((a, b) => pinRank.get(a.id)! - pinRank.get(b.id)!);
  ordered.sort((a, b) => orderRank.get(a.id)! - orderRank.get(b.id)!);
  return [...pinned, ...ordered, ...rest];
}

export function selectedTracks(tracks: Track[], selected: Set<string>): Track[] {
  const remaining = new Set(selected);
  return tracks.filter(track => remaining.delete(String(track.id)));
}
