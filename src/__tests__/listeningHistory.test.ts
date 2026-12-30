import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Track } from '../types/music';

const a = { id: 1, username: 'alpha' };
const b = { id: 2, username: 'beta' };
function track(id: string | number): Track {
  return { id, name: `song ${id}`, artist: 'artist', album: 'album', cover: '' };
}

beforeEach(() => {
  vi.resetModules();
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('deduplicates by source-aware id, promotes repeats, and excludes playback fields', async () => {
  const h = await import('../services/listeningHistory');
  const notify = vi.fn();
  const unsubscribe = h.subscribeHistory(notify);
  const song = { ...track(1), url: 'not-persisted', cover: 'https://example.invalid/a' };
  h.recordPlayed(song, a);
  h.recordPlayed(track('qq:1'), a);
  unsubscribe();
  h.recordPlayed(track('1'), a);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(h.listeningHistory(a).map(t => t.id)).toEqual(['1', 'qq:1']);
  expect(h.listeningHistory(a)[0].cover).toBe(song.cover);
  expect(h.listeningHistory(a)[0]).not.toHaveProperty('url');
  expect(h.listeningHistory(null)).toEqual([]);
  h.recordPlayed(track('kg:1'), b);
  vi.resetModules();
  const fresh = await import('../services/listeningHistory');
  expect(fresh.listeningHistory(a)).toHaveLength(2);
  expect(fresh.clearListeningHistory(a)).toBe(true);
  expect(fresh.listeningHistory(a)).toEqual([]);
  expect(fresh.listeningHistory(b)).toHaveLength(1);
});

it('bounds history and tolerates unavailable storage', async () => {
  vi.stubGlobal('localStorage', null);
  const h = await import('../services/listeningHistory');
  for (let i = 0; i <= h.HISTORY_LIMIT; i++) h.recordPlayed(track(i), null);
  expect(h.listeningHistory(null)).toHaveLength(h.HISTORY_LIMIT);
  expect(h.listeningHistory(null).at(-1)?.id).toBe(1);
  expect(h.clearListeningHistory(null)).toBe(false);
});

it('orders local pins per user, preserving the original cloud list and selected track order', async () => {
  const h = await import('../services/listeningHistory');
  const lists = ['a', 'b', 'c', 'd'].map(id => ({ id }));
  h.savePins(a, ['d', 'b']);
  expect(h.pinnedFirst(lists, h.pinnedPlaylists(a)).map(l => l.id)).toEqual(['d', 'b', 'a', 'c']);
  expect(h.pinnedPlaylists(b)).toEqual([]);
  expect(h.pinnedPlaylists(null)).toEqual([]);
  expect(lists[0].id).toBe('a');
  const chosen = h.selectedTracks([track(1), track('2'), track('qq:1'), track('1')], new Set(['qq:1', '1']));
  expect(chosen.map(t => t.id)).toEqual([1, 'qq:1']);
});

it('upgrades http covers to https, rejects unsafe schemes, and removes single history entries', async () => {
  const h = await import('../services/listeningHistory');
  const notify = vi.fn();
  const unsubscribe = h.subscribeHistory(notify);
  h.recordPlayed({ ...track(1), cover: 'http://p1.music.126.net/a.jpg' }, a);
  h.recordPlayed({ ...track(2), cover: 'javascript:alert(1)' }, a);
  h.recordPlayed({ ...track(3), cover: 'data:image/png;base64,abc' }, a);

  expect(h.listeningHistory(a).find(t => t.id === 1)?.cover).toBe('https://p1.music.126.net/a.jpg');
  expect(h.listeningHistory(a).find(t => t.id === 2)?.cover).toBe('');
  expect(h.listeningHistory(a).find(t => t.id === 3)?.cover).toBe('');

  expect(h.removeFromListeningHistory(a, 'missing')).toBe(false);
  expect(notify).toHaveBeenCalledTimes(3);
  expect(h.removeFromListeningHistory(a, 2)).toBe(true);
  expect(notify).toHaveBeenCalledTimes(4);
  expect(h.listeningHistory(a).map(t => t.id)).toEqual([3, 1]);
  unsubscribe();

  vi.resetModules();
  const fresh = await import('../services/listeningHistory');
  expect(fresh.listeningHistory(a).map(t => t.id)).toEqual([3, 1]);
});

it('tracks recent playlists up to 20 per user and sorts recent-first', async () => {
  const h = await import('../services/listeningHistory');
  for (let i = 1; i <= 25; i++) {
    h.recordRecentPlaylist(a, `pl-${i}`);
  }
  h.recordRecentPlaylist(a, 'pl-10');
  const recent = h.recentPlaylists(a);
  expect(recent).toHaveLength(20);
  expect(recent[0]).toBe('pl-10');
  expect(recent[1]).toBe('pl-25');
  expect(h.recentPlaylists(b)).toEqual([]);

  const lists = ['pl-1', 'pl-10', 'pl-25', 'pl-99'].map(id => ({ id }));
  expect(h.sortPlaylistsRecentFirst(lists, recent).map(l => l.id)).toEqual([
    'pl-10',
    'pl-25',
    'pl-1',
    'pl-99',
  ]);
});

it('orders playlists by pins first, then custom order, then remaining in original order', async () => {
  const h = await import('../services/listeningHistory');
  const lists = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id }));
  expect(h.savePlaylistOrder(a, ['e', 'b', 'a'])).toBe(true);
  expect(h.playlistOrder(a)).toEqual(['e', 'b', 'a']);
  expect(h.playlistOrder(b)).toEqual([]);

  const ordered = h.orderPlaylists(lists, ['d', 'b'], h.playlistOrder(a));
  expect(ordered.map(l => l.id)).toEqual(['d', 'b', 'e', 'a', 'c']);
  expect(lists.map(l => l.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
});
