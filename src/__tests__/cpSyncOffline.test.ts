import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkSyncHealth, CPSync } from '../services/cpSync';
import { nativeFetch } from '../services/transport';
import type { SyncTrack } from '../types/music';

vi.mock('../services/transport', () => ({ nativeFetch: vi.fn() }));

const request = vi.mocked(nativeFetch);
const id = 'abc123';
const user = { id: 1, username: 'A' };
const song = { id: 'qq:test', name: 'Test', artist: 'Artist', album: 'Album', cover: '' };
const ok = (data: unknown) => Response.json({ ok: true, data });
const fail = (status: number) => Response.json({ ok: false, error: 'denied' }, { status });
let version: number;
let remote: SyncTrack[];
let writes: number;
let offline: boolean;

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  version = 1;
  remote = [];
  writes = 0;
  offline = false;
  request.mockReset().mockImplementation(async (url, init) => {
    if (offline) throw new TypeError('offline');
    const path = new URL(String(url)).pathname.replace('/api/v1', '');
    const list = { id, version, name: 'List', trackCount: remote.length };
    if (path === '/auth/login') return ok({ user, token: 'session-a' });
    if (path === '/auth/me') return ok({ user });
    if (path === '/playlists') return ok({ playlists: [list] });
    if (path === '/playback-state') return ok({ playbackState: null });
    if (path === `/playlists/${id}` && init?.method === 'GET') return ok({ playlist: { ...list, tracks: remote } });
    if (path === `/playlists/${id}/tracks` && init?.method === 'POST') {
      writes++;
      remote.push(...JSON.parse(String(init.body)).tracks);
      return ok({ version: ++version, added: 1 });
    }
    if (path.startsWith(`/playlists/${id}/tracks/`) && init?.method === 'DELETE') {
      const targetId = decodeURIComponent(path.split('/').pop() || '');
      remote = remote.filter(t => String(t.id) !== targetId);
      return ok({ version: ++version, total: remote.length });
    }
    return fail(400);
  });
});
afterEach(() => vi.unstubAllGlobals());

async function seed() {
  const api = new CPSync();
  await api.login('A', 'example');
  await api.getPlaylist(id);
  return api;
}

describe('Sync health check', () => {
  const node = 'https://backup.example.com/api/v1';

  it('checks only the selected node without authentication', async () => {
    request.mockResolvedValueOnce(ok({ status: 'up' }));
    expect(await checkSyncHealth(node)).toEqual({ online: true, latencyMs: expect.any(Number) });
    expect(request).toHaveBeenCalledTimes(1);
    const [url, init] = request.mock.calls[0];
    expect(url).toBe(`${node}/health`);
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-store' });
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);
  });

  it('rejects unhealthy nodes, unrelated success pages and network failures', async () => {
    request.mockResolvedValueOnce(fail(503))
      .mockResolvedValueOnce(new Response('<html>Login</html>'))
      .mockResolvedValueOnce(ok({ status: 'down' }))
      .mockRejectedValueOnce(new TypeError('offline'));
    for (const reason of ['服务异常 (503)', '响应异常', '响应异常', '无法连接']) {
      expect(await checkSyncHealth(node)).toEqual({ online: false, reason });
    }
  });

  it('aborts a stalled probe and allows a fresh check', async () => {
    vi.useFakeTimers();
    try {
      request.mockImplementationOnce((_, init) => new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      }));
      const probe = checkSyncHealth(node);
      await vi.advanceTimersByTimeAsync(4500);
      expect(await probe).toEqual({ online: false, reason: '连接超时' });
      request.mockResolvedValueOnce(ok({ status: 'up' }));
      expect((await checkSyncHealth(node)).online).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('CPSync offline mirror', () => {
  it('restores the bound account offline and coalesces concurrent retries into an append only', async () => {
    const api = await seed();
    offline = true;
    expect((await api.addTracks(id, [song])).queued).toBe(true);
    expect(api.pendingAddCount).toBe(1);
    expect(localStorage.getItem('cp_sync_mirror')).not.toContain('session-a');
    const restarted = new CPSync();
    expect(await restarted.restoreSession()).toEqual(user);
    expect(restarted.status).toBe('offline');
    expect((await restarted.getPlaylist(id, true)).tracks[0].id).toBe(song.id);
    offline = false;
    await Promise.all([restarted.retryPendingAdds(), restarted.retryPendingAdds()]);
    expect(writes).toBe(1);
    expect(restarted.pendingAddCount).toBe(0);
    expect(request.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  });

  it('cancels an unsent addition and does not replay it at startup', async () => {
    const api = await seed();
    offline = true;
    await api.addTracks(id, [song]);
    await api.removeTrack(id, song.id);
    offline = false;
    const next = new CPSync();
    await next.restoreSession();
    expect(next.pendingAddCount).toBe(0);
    expect(next.mirror.detail[id].tracks).toEqual([]);
    expect(writes).toBe(0);
  });

  it('does not replay a stale version, and recognizes an already committed addition', async () => {
    const api = await seed();
    offline = true;
    await api.addTracks(id, [song]);
    offline = false;
    version++;
    await api.retryPendingAdds();
    expect(api.status).toBe('conflict');
    expect(api.pendingAddCount).toBe(1);
    remote = CPSync.normalizeTracks([song]);
    await api.refreshAll();
    expect(api.pendingAddCount).toBe(0);
    expect(writes).toBe(0);
  });

  it.each([400, 401, 403, 409, 429, 503])('never queues business or authorization failure %i', async status => {
    const api = await seed();
    request.mockResolvedValueOnce(fail(status));
    await expect(api.addTracks(id, [song])).rejects.toThrow();
    expect(api.pendingAddCount).toBe(0);
  });

  it('does not expose an old mirror under a different token or server', async () => {
    const api = await seed();
    offline = true;
    localStorage.setItem('cp_sync_token', 'session-b');
    const next = new CPSync();
    expect(await next.restoreSession()).toBeNull();
    expect(next.mirror.playlists).toEqual([]);
    api.setBaseUrl('https://example.invalid/api/v1');
    expect(api.isLoggedIn()).toBe(false);
    expect(api.mirror.playlists).toEqual([]);
  });

  it('blocks replay if the server reports another owner and clears revoked sessions', async () => {
    const api = await seed();
    offline = true;
    await api.addTracks(id, [song]);
    offline = false;
    request.mockResolvedValueOnce(ok({ user: { id: 2, username: 'B' } }));
    await expect(api.retryPendingAdds()).rejects.toThrow();
    expect(writes).toBe(0);
    expect(api.mirror.playlists).toEqual([]);
    await seed();
    request.mockResolvedValueOnce(fail(401));
    const next = new CPSync();
    expect(await next.restoreSession()).toBeNull();
    expect(next.mirror.playlists).toEqual([]);
    expect(localStorage.getItem('cp_sync_token')).toBeNull();
  });

  it('replays pending additions before online addTracks and throws on unresolved conflict', async () => {
    const api = await seed();
    const song2 = { ...song, id: 'qq:test2', name: 'Test 2' };
    const song3 = { ...song, id: 'qq:test3', name: 'Test 3' };
    offline = true;
    await api.addTracks(id, [song]);
    // Still offline: adding duplicate returns queued: false, adding new song appends to pending
    expect(await api.addTracks(id, [song])).toMatchObject({ added: 0, queued: false });
    expect((await api.addTracks(id, [song2])).queued).toBe(true);
    expect(api.pendingAddCount).toBe(2);

    // Back online: addTracks replays pending first, then appends song3 cleanly without conflict
    offline = false;
    const res = await api.addTracks(id, [song3]);
    expect(res.queued).toBeUndefined();
    expect(api.pendingAddCount).toBe(0);
    expect(api.status).toBe('synced');
    expect(remote.map(t => t.id)).toEqual([song.id, song2.id, song3.id]);

    // Version conflict: online addTracks must not send a partial POST
    offline = true;
    const song4 = { ...song, id: 'qq:test4', name: 'Test 4' };
    const song5 = { ...song, id: 'qq:test5', name: 'Test 5' };
    await api.addTracks(id, [song4]);
    offline = false;
    version++;
    const writesBefore = writes;
    await expect(api.addTracks(id, [song5])).rejects.toThrow('该歌单有冲突的暂存收藏，请先在账号页合并或放弃');
    expect(writes).toBe(writesBefore);
    expect(api.status).toBe('conflict');
  });

  it('resolves pending conflicts via merge and discard, and restores synced status on last pending removal', async () => {
    const api = await seed();
    const remoteSong = { ...song, id: 'qq:remote', name: 'Remote' };
    const song2 = { ...song, id: 'qq:test2', name: 'Test 2' };

    // Conflict scenario -> merge
    offline = true;
    await api.addTracks(id, [song, song2]);
    offline = false;
    remote = CPSync.normalizeTracks([remoteSong, song]);
    version++;
    await api.retryPendingAdds();
    expect(api.status).toBe('conflict');

    await api.resolvePendingConflict(id, 'merge');
    expect(api.pendingAddCount).toBe(0);
    expect(api.status).toBe('synced');
    // Only deduplicated song2 was appended
    expect(remote.map(t => t.id)).toEqual([remoteSong.id, song.id, song2.id]);
    expect(api.mirror.detail[id].dirty).toBe(false);

    // Conflict scenario -> discard
    const song3 = { ...song, id: 'qq:test3', name: 'Test 3' };
    offline = true;
    await api.addTracks(id, [song3]);
    offline = false;
    version++;
    await api.retryPendingAdds();
    expect(api.status).toBe('conflict');

    await api.resolvePendingConflict(id, 'discard');
    expect(api.pendingAddCount).toBe(0);
    expect(api.status).toBe('synced');
    expect(api.mirror.detail[id].tracks.map(t => t.id)).toEqual([remoteSong.id, song.id, song2.id]);
    expect(api.mirror.detail[id].dirty).toBe(false);

    // Canceling last pending track while online (conflict status) returns to synced instead of offline
    const song4 = { ...song, id: 'qq:test4', name: 'Test 4' };
    offline = true;
    await api.addTracks(id, [song4]);
    offline = false;
    version++;
    await api.retryPendingAdds();
    expect(api.status).toBe('conflict');
    await api.removeTrack(id, song4.id);
    expect(api.pendingAddCount).toBe(0);
    expect(api.status).toBe('synced');
  });

  it('restores cached user and mirror local-first before /auth/me resolves and survives transient 500', async () => {
    await seed();
    let releaseMe!: () => void;
    const meGate = new Promise<void>(resolve => { releaseMe = resolve; });
    request.mockImplementationOnce(async () => {
      await meGate;
      return ok({ user });
    });
    // /playlists fails with 500 after /auth/me succeeds
    request.mockResolvedValueOnce(Response.json({ ok: false, error: 'server error' }, { status: 500 }));

    const next = new CPSync();
    const events: string[] = [];
    next.addEventListener('auth', (e) => {
      const detail = (e as CustomEvent<{ user: typeof user | null }>).detail;
      events.push(`auth:${detail.user?.id ?? 'null'}`);
    });
    next.addEventListener('mirror', () => events.push('mirror'));

    const restoring = next.restoreSession();
    // Wait for async sessionKey digest to complete while /auth/me is still blocked
    await vi.waitFor(() => {
      expect(events).toContain('auth:1');
      expect(events).toContain('mirror');
    });
    expect(next.user).toEqual(user);
    expect(next.mirror.playlists).toHaveLength(1);

    releaseMe();
    const restoredUser = await restoring;
    expect(restoredUser).toEqual(user);
    expect(next.user).toEqual(user);
    expect(next.mirror.playlists).toHaveLength(1);
    expect(next.status).toBe('offline');
  });

  it('fails over automatically to backup sync nodes on 503/network error while keeping primary session binding', async () => {
    const api = await seed();
    api.setBackupBaseUrls([
      'https://backup1.chksz.top/api/v1/',
      'http://insecure.example/api/v1',
      'https://backup1.chksz.top/api/v1',
      'https://backup2.chksz.top/api/v1///',
    ]);
    expect(api.getBackupBaseUrls()).toEqual([
      'https://backup1.chksz.top/api/v1',
      'https://backup2.chksz.top/api/v1',
    ]);

    const seenHosts: string[] = [];
    const baseImpl = request.getMockImplementation()!;
    request.mockImplementation(async (url, init) => {
      const parsed = new URL(String(url));
      seenHosts.push(parsed.host);
      if (parsed.host === 'sync.chksz.top') {
        return new Response('Bad Gateway', { status: 503 });
      }
      if (parsed.host === 'backup1.chksz.top') {
        throw new TypeError('network down');
      }
      return baseImpl(url, init);
    });

    await api.refreshAll();
    expect(api.activeBaseUrl).toBe('https://backup2.chksz.top/api/v1');
    expect(seenHosts.slice(0, 3)).toEqual([
      'sync.chksz.top',
      'backup1.chksz.top',
      'backup2.chksz.top',
    ]);

    // Session mirror remains bound to primary baseUrl across restarts
    const restarted = new CPSync();
    expect(restarted.getBackupBaseUrls()).toEqual([
      'https://backup1.chksz.top/api/v1',
      'https://backup2.chksz.top/api/v1',
    ]);
    expect(await restarted.restoreSession()).toEqual(user);
    expect(restarted.activeBaseUrl).toBe('https://backup2.chksz.top/api/v1');
  });
});
