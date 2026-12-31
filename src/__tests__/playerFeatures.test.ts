import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CPlayerNativeMediaApi, NativeMediaCallbacks } from '../engine/nativeMediaBridge';
import type { Track } from '../types/music';

const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function createStorage() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  } as Storage;
}

function makeTracks(count: number): Track[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${1000 + i}`,
    name: `Track ${i + 1}`,
    artist: `Artist ${i + 1}`,
    album: 'Album',
    cover: '',
    source: 'ChKSz',
  }));
}

async function setupHarness() {
  vi.resetModules();
  const storage = createStorage();
  const loadCalls: { trackId: string; url: string; cacheKey: string; startMs: number }[] = [];
  const nextCalls: { trackId: string; url: string; cacheKey: string }[] = [];
  const sleepCalls: { mode: string; durationMs: number }[] = [];
  const repeatCalls: boolean[] = [];
  let clearNextCalls = 0;

  const nativeMedia: CPlayerNativeMediaApi = {
    isAvailable: () => true,
    loadAndPlay: (trackId, url, _t, _a, _al, _c, _ms, cacheKey) => {
      loadCalls.push({ trackId, url, cacheKey, startMs: _ms });
    },
    setNextMediaItem: (trackId, url, _t, _a, _al, _c, cacheKey) => {
      nextCalls.push({ trackId, url, cacheKey });
    },
    clearNextMediaItem: () => {
      clearNextCalls++;
    },
    setRepeatOne: (enabled) => {
      repeatCalls.push(enabled);
    },
    setSleepTimer: (mode, durationMs) => {
      sleepCalls.push({ mode, durationMs });
    },
    getSleepTimerRemainingMs: () => 0,
    getAudioCacheBytes: () => 1024 * 1024 * 12,
    clearAudioCache: () => true,
    isMeteredNetwork: () => false,
    openExternalUrl: () => true,
    play: vi.fn(),
    pause: vi.fn(),
    seekTo: vi.fn(),
    stop: vi.fn(),
  };

  const mockWin = {
    localStorage: storage,
    CPlayerNativeMedia: nativeMedia,
    __cplayerNativeBridge: undefined as NativeMediaCallbacks | undefined,
  };

  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: mockWin,
    configurable: true,
    writable: true,
  });

  const storeMod = await import('../stores/usePlayerStore');
  await storeMod.usePlayerStore.getState().init();

  return {
    ...storeMod,
    mockWin,
    loadCalls,
    nextCalls,
    sleepCalls,
    repeatCalls,
    getClearNextCalls: () => clearNextCalls,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (originalWindowDesc) {
    Object.defineProperty(globalThis, 'window', originalWindowDesc);
  } else {
    delete (globalThis as { window?: unknown }).window;
  }
  if (originalLocalStorageDesc) {
    Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDesc);
  } else {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

describe('Player store v1.1 native preloading, sleep timer, queue, auto-skip & settings separation', () => {
  it('previews QQ pages in order using mid, without playing or saving', async () => {
    const h = await setupHarness();
    const { qqPlaylistId } = await import('../services/musicApi');
    expect(qqPlaylistId('https://y.qq.com/n/ryqq/playlist/321')).toBe('321');
    expect(qqPlaylistId('https://y.qq.com.evil.invalid/?id=321')).toBeNull();
    expect(qqPlaylistId('https://c6.y.qq.com/base/fcgi-bin/u?__=abc')).toBeNull();
    const store = h.usePlayerStore;
    const save = vi.spyOn(h.cpSync, 'createPlaylist');
    const fetch = vi.spyOn(h.musicService.auth, 'fetch').mockImplementation(async url => {
      const params = new URL(url);
      expect(params.pathname).toBe('/api/qq_playlist');
      expect(params.searchParams.get('id')).toBe('321');
      const offset = Number(params.searchParams.get('offset'));
      const tracks = (offset ? ['A','B'] : ['A']).map(mid => ({ mid, id: 10, name: mid, singer: 'Artist', cover: 'https://example.invalid/a' }));
      return Response.json({ data: { id: 321, name: 'List', tracks,
        pagination: { offset, hasMore: !offset, nextOffset: offset ? null : 100 } } });
    });
    store.getState().openSheet('importPlaylist');
    await store.getState().importQQPlaylist('分享 https://i.y.qq.com/list?disstid=321', new AbortController().signal, vi.fn());
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(store.getState().activePlaylistTracks.map(t => t.id)).toEqual(['qq:A','qq:B']);
    expect(store.getState().activePlaylistKey).toBe('qq:321');
    expect(store.getState().activeNeteasePlaylistId).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(h.loadCalls).toHaveLength(0);
    store.getState().openSheet('importPlaylist');
    fetch.mockResolvedValueOnce(Response.json({ data: { id: 123, tracks: [], pagination: { offset: 0, hasMore: true, nextOffset: 0 } } }));
    await store.getState().importQQPlaylist('123', new AbortController().signal, vi.fn());
    expect(store.getState().activePlaylistKey).toBe('qq:321');
    expect(store.getState().toastMessage).toContain('分页');
  });

  it('uses QQ mid, reloads at the current position and caches the returned quality', async () => {
    vi.useFakeTimers();
    const h = await setupHarness();
    const fetch = vi.spyOn(h.musicService.auth, 'fetch');
    const song = { mid: 'abc', id: 123, name: 'Test', singer: 'Artist', album: 'Album' };
    const data = { ...song, url: 'https://example.invalid/audio', lrc: '[00:00]test', bitrate: 'flac', format: 'flac' };
    fetch.mockImplementation(async input => {
      const url = new URL(input);
      if (url.pathname === '/api/qq_lyric') return Response.json({ code: 404 });
      if (!url.searchParams.has('mid')) return Response.json({ list: [song] });
      return Response.json(url.searchParams.get('size') === 'master' ? { ...data, bitrate: 'hires' } : data);
    });
    const tracks = await h.musicService.searchQQ('Test');
    expect(tracks[0]).toMatchObject({ id: 'qq:abc', artist: 'Artist', album: 'Album' });
    const store = h.usePlayerStore;
    await store.getState().playTrackList(tracks, 0);
    store.setState({ currentTime: 8 });
    await store.getState().setQuality('jymaster');
    const playback = fetch.mock.calls.map(([url]) => new URL(url)).filter(url => url.pathname === '/api/qq_music' && url.searchParams.has('mid'));
    expect(playback.map(url => url.searchParams.get('size'))).toEqual(['flac', 'master']);
    expect(h.loadCalls.map(c => c.cacheKey)).toEqual(['cplayer:track:qq:abc:flac', 'cplayer:track:qq:abc:hires']);
    expect(h.loadCalls[1].startMs).toBe(8000);
    expect(store.getState().actualQualityText).toBe('Hi-Res FLAC');
    expect(store.getState().currentSongData?.qqNative).toBe(true);
    expect(await h.musicService.getLyric('qq:abc')).toMatchObject({ lrc: data.lrc, embedded: true });
  });

  it('plays QQ word timings, restores per-track calibration and reuses preloaded lyrics', async () => {
    vi.useFakeTimers();
    const { musicService, usePlayerStore: store } = await setupHarness();
    const requests: string[] = [];
    vi.spyOn(musicService.auth, 'fetch').mockImplementation(async input => {
      const url = new URL(input);
      const mid = url.searchParams.get('mid')!;
      if (url.pathname === '/api/qq_lyric') {
        requests.push(mid);
        return Response.json({ code: 200, data: {
          qrc: `[1000,500]${mid}(1000,500)`, tlyric: '[00:01]测试',
        } });
      }
      return Response.json({ url: 'https://example.invalid/audio', lrc: '[00:01]临时' });
    });
    const tracks = makeTracks(2).map((track, i) => ({ ...track, id: `qq:test${i}` }));
    await store.getState().playTrackList(tracks, 0);
    await vi.advanceTimersByTimeAsync(200);
    expect(requests).toEqual(['test0', 'test1']);
    expect(store.getState().lyrics[0]).toMatchObject({ translation: '测试', words: [{ text: 'test0' }] });
    store.getState().setLyricOffset(6000);
    expect(store.getState().lyricOffset).toBe(5000);
    store.getState().setLyricOffset(-300);
    await store.getState().playTrackList(tracks, 1);
    await vi.advanceTimersByTimeAsync(200);
    expect(store.getState().lyricOffset).toBe(0);
    expect(store.getState().lyrics[0].text).toBe('test1');
    expect(store.getState().lyricStatus).toContain('QRC · 本地缓存');
    await store.getState().playTrackList(tracks, 0);
    await vi.advanceTimersByTimeAsync(200);
    expect(store.getState().lyricOffset).toBe(-300);
    expect(requests).toHaveLength(2);
  });

  it('prefers dedicated QQ lyrics, retaining word timing and auxiliary tracks', async () => {
    const { musicService: api } = await setupHarness();
    const signal = new AbortController().signal;
    const data = { qrc: '[100,200]A(100,200)', yrc: '[100,200](100,200,0)A', tlyric: '[00:00]B', romalrc: '[00:00]C' };
    const fetch = vi.spyOn(api.auth, 'fetch')
      .mockResolvedValueOnce(Response.json({ url: 'https://example.invalid/a', lyric: { text: '[00:00]A' } }))
      .mockResolvedValueOnce(Response.json({ code: 200, data }))
      .mockRejectedValueOnce(new Error('offline'));
    await api.getSong('qq:abc');
    const embedded = api.getEmbeddedLyric('qq:abc');
    expect(embedded).toMatchObject({ lrc: '[00:00]A', embedded: true });
    const lyrics = await api.getLyric('qq:abc', signal);
    expect(lyrics).toMatchObject({ lrc: '', qrc: data.qrc, yrc: data.yrc, tlrc: data.tlyric, romalrc: data.romalrc });
    expect(lyrics).not.toHaveProperty('embedded');
    expect(fetch).toHaveBeenNthCalledWith(2, `${api.baseUrl}/qq_lyric?mid=abc`, { signal });
    expect(await api.getLyric('qq:abc')).toEqual(embedded);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('distinguishes missing lyrics from temporary failures without fetching audio', async () => {
    const { musicService: api } = await setupHarness();
    const fetch = vi.spyOn(api.auth, 'fetch')
      .mockRejectedValueOnce(Object.assign(new Error('missing'), { status: 404 }))
      .mockResolvedValueOnce(Response.json({ code: 200, data: { lrc: ' ', qrc: '' } }))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ code: 503 }));
    expect(await api.getLyric('qq:abc')).toBeNull();
    expect(await api.getLyric('qq:abc')).toBeNull();
    await expect(api.getLyric('qq:abc')).rejects.toThrow('offline');
    await expect(api.getLyric('qq:abc')).rejects.toThrow();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(Array(4).fill(`${api.baseUrl}/qq_lyric?mid=abc`));
  });

  it('does not replace cancellation with embedded lyrics, even on a late response', async () => {
    const { musicService: api } = await setupHarness();
    const controller = new AbortController();
    const fetch = vi.spyOn(api.auth, 'fetch')
      .mockResolvedValueOnce(Response.json({ url: 'https://example.invalid/a', lrc: '[00:00]A' }))
      .mockResolvedValueOnce(Response.json({ code: 200, data: {} }));
    await api.getSong('qq:abc');
    const pending = api.getLyric('qq:abc', controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(api.getLyric('qq:abc', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps NetEase klyric and reads KuGou lyrics only from playback', async () => {
    const { musicService: api } = await setupHarness();
    const klyric = '[100,200](100,200,0)A';
    const fetch = vi.spyOn(api.auth, 'fetch')
      .mockResolvedValueOnce(Response.json({ code: 200, data: { klyric } }))
      .mockResolvedValueOnce(Response.json({ code: 200, data: { streamUrl: 'https://example.invalid/a', lyrics: '[00:00]B' } }));
    expect(await api.getLyric(123)).toMatchObject({ klyric });
    expect(fetch.mock.calls[0][0]).toBe(`${api.baseUrl}/163_lyric?id=123`);
    expect(await api.getLyric('kg:abc')).toBeNull();
    await api.getSong('kg:abc');
    expect(await api.getLyric('kg:abc')).toEqual({ lrc: '[00:00]B', tlrc: '' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('fills missing QQ artwork via detail once and rejects mismatched results', async () => {
    const { musicService: api } = await setupHarness();
    const cover = 'https://example.invalid/cover';
    const fetch = vi.spyOn(api.auth, 'fetch').mockImplementation(async () => Response.json({ data: { mid: 'abc', cover } }));
    const signal = new AbortController().signal;
    expect(await api.qqCover('qq:abc', signal)).toBe(cover);
    expect(await api.qqCover('qq:abc', signal)).toBe(cover);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toContain('/qq_detail?mid=abc');
    expect(await api.qqCover('qq:xyz', signal)).toBe('');
  });

  it('samples interior colors rather than black borders', async () => {
    const { quadrantPalette } = await import('../services/colorExtractor');
    const pixels = new Uint8ClampedArray(24 * 24 * 4);
    for (let i = 0; i < 576; i++) pixels.set(i % 24 < 3 ? [0,0,0,255] : [220,30,20,255], i * 4);
    for (const [r,g,b] of quadrantPalette(pixels)) {
      expect(r).toBe(140);
      expect(Math.max(g,b)).toBeLessThan(30);
    }
  });

  it('reads both native QQ strings and legacy nested metadata', async () => {
    const h = await setupHarness();
    const url = 'https://example.invalid/F000test';
    vi.spyOn(h.musicService.auth, 'fetch')
      .mockResolvedValueOnce(Response.json({ url, singer: 'A', cover: 'http://example.invalid/a', album: 'B' }))
      .mockResolvedValueOnce(Response.json({ url, artists: [{ name: 'A' }], cover: { large: 'http://example.invalid/a' }, album: { name: 'B' } }));
    for (const id of ['qq:a', 'qq:b']) {
      expect(await h.musicService.getSong(id)).toMatchObject({ artist: 'A', album: 'B', cover: 'https://example.invalid/a', qualityText: '无损 FLAC', qqNative: false });
    }
  });

  it('preloads next track into ExoPlayer and syncs native background transitions without re-calling loadAndPlay', async () => {
    vi.useFakeTimers();
    const h = await setupHarness();
    const getSongSpy = vi
      .spyOn(h.musicService, 'getSong')
      .mockImplementation(async (id) => ({
        id,
        url: `https://cdn.example.com/audio/${id}.flac`,
        name: `Song ${id}`,
        artist: 'Artist',
        cover: '',
        source: 'ChKSz',
        requestedLevel: 'lossless',
        level: 'lossless',
        br: 999000,
      }));

    const tracks = makeTracks(3);
    await h.usePlayerStore.getState().playTrackList(tracks, 0);
    expect(h.loadCalls.length).toBe(1);
    expect(h.loadCalls[0].trackId).toBe('1000');
    expect(h.loadCalls[0].cacheKey).toBe('cplayer:track:1000:lossless');

    // Advance timer to trigger next-track pre-resolution & ExoPlayer queue push
    await vi.advanceTimersByTimeAsync(1300);
    expect(h.nextCalls.length).toBe(1);
    expect(h.nextCalls[0].trackId).toBe('1001');
    expect(getSongSpy).toHaveBeenCalledTimes(2);

    // Simulate lock-screen automatic transition inside CPlayerPlaybackService
    h.mockWin.__cplayerNativeBridge?.onTrackTransition?.('1001');
    const afterTransition = h.usePlayerStore.getState();
    expect(afterTransition.currentIndex).toBe(1);
    expect(String(afterTransition.currentTrack?.id)).toBe('1001');
    expect(h.loadCalls.length).toBe(1); // NEVER restarted ExoPlayer!

    // Follows up by preloading track 3 ('1002')
    await vi.advanceTimersByTimeAsync(500);
    expect(h.nextCalls.length).toBe(2);
    expect(h.nextCalls[1].trackId).toBe('1002');
  });

  it('routes sleep timer to native Media3 service and handles native firing callbacks', async () => {
    const h = await setupHarness();
    h.usePlayerStore.getState().setSleepTimer('15');
    expect(h.sleepCalls.at(-1)).toEqual({ mode: 'timed', durationMs: 15 * 60_000 });
    expect(h.usePlayerStore.getState().sleepTimerMode).toBe('15');
    expect(h.usePlayerStore.getState().sleepTimerEndsAt).not.toBeNull();

    h.mockWin.__cplayerNativeBridge?.onSleepTimerFired?.('timed');
    expect(h.usePlayerStore.getState().sleepTimerMode).toBe('off');
    expect(h.usePlayerStore.getState().sleepTimerEndsAt).toBeNull();

    h.usePlayerStore.getState().setSleepTimer('track');
    expect(h.sleepCalls.at(-1)).toEqual({ mode: 'track', durationMs: 0 });
    expect(h.getClearNextCalls()).toBeGreaterThan(0);

    h.mockWin.__cplayerNativeBridge?.onSleepTimerFired?.('track');
    expect(h.usePlayerStore.getState().sleepTimerMode).toBe('off');
  });

  it('syncs single-repeat mode to native ExoPlayer and clears preloaded next item', async () => {
    const h = await setupHarness();
    // sequence -> random -> single
    h.usePlayerStore.getState().cyclePlayMode();
    expect(h.usePlayerStore.getState().playMode).toBe('random');
    expect(h.repeatCalls.at(-1)).toBe(false);

    h.usePlayerStore.getState().cyclePlayMode();
    expect(h.usePlayerStore.getState().playMode).toBe('single');
    expect(h.repeatCalls.at(-1)).toBe(true);
    expect(h.getClearNextCalls()).toBeGreaterThan(0);
  });

  it('maintains valid indices on queue item removal and clears queue cleanly', async () => {
    const h = await setupHarness();
    vi.spyOn(h.musicService, 'getSong').mockImplementation(async (id) => ({
      id,
      url: `https://cdn.example.com/${id}.mp3`,
      name: `Song ${id}`,
      artist: 'Artist',
      cover: '',
      source: 'ChKSz',
      requestedLevel: 'lossless',
      level: 'lossless',
      br: 320000,
    }));

    const tracks = makeTracks(4); // 1000, 1001, 1002, 1003
    await h.usePlayerStore.getState().playTrackList(tracks, 2); // active: 1002 (index 2)
    expect(h.usePlayerStore.getState().currentIndex).toBe(2);

    // Remove before active -> active index shifts down to 1
    h.usePlayerStore.getState().removeFromQueue(0);
    expect(h.usePlayerStore.getState().queue.length).toBe(3);
    expect(h.usePlayerStore.getState().currentIndex).toBe(1);
    expect(String(h.usePlayerStore.getState().currentTrack?.id)).toBe('1002');

    // Remove after active -> index remains 1
    h.usePlayerStore.getState().removeFromQueue(2);
    expect(h.usePlayerStore.getState().queue.length).toBe(2);
    expect(h.usePlayerStore.getState().currentIndex).toBe(1);

    h.usePlayerStore.getState().clearQueue();
    expect(h.usePlayerStore.getState().queue).toEqual([]);
    expect(h.usePlayerStore.getState().currentIndex).toBe(-1);
    expect(h.usePlayerStore.getState().currentTrack).toBeNull();
  });

  it('auto-skips broken tracks up to 3 consecutive failures then stops with failedTrackOffer', async () => {
    vi.useFakeTimers();
    const h = await setupHarness();
    let getCalls = 0;
    vi.spyOn(h.musicService, 'getSong').mockImplementation(async (id) => {
      getCalls++;
      if (id === '1000') {
        return {
          id,
          url: 'https://cdn.example.com/1000.mp3',
          name: 'Song 1000',
          artist: 'Artist',
          cover: '',
          source: 'ChKSz',
          requestedLevel: 'lossless',
          level: 'lossless',
          br: 320000,
        };
      }
      throw new Error('版权受限');
    });

    const tracks = makeTracks(5); // 1000 succeeds, 1001..1004 fail
    await h.usePlayerStore.getState().playTrackList(tracks, 0);

    // End of track 1 triggers autoAdvance playNext(true) -> fails 1001 (err 1) -> 1002 (err 2) -> 1003 (err 3) -> 1004 (stops & offers source switch)
    h.mockWin.__cplayerNativeBridge?.onEnded?.();
    await vi.advanceTimersByTimeAsync(2000);

    const st = h.usePlayerStore.getState();
    expect(getCalls).toBe(5); // 1 success + 4 failures (capped after 3 auto-skips)
    expect(st.failedTrackOffer?.id).toBe('1004');
    expect(st.isPlaying).toBe(false);
  });

  it('routes switchSourceForTrack to Search tab on an alternate music source and keeps settings/account sheets separate', async () => {
    const h = await setupHarness();
    vi.spyOn(h.musicService, 'searchBySource').mockResolvedValue([]);

    h.usePlayerStore.getState().openSheet('settings');
    expect(h.usePlayerStore.getState().activeSheet).toBe('settings');

    h.usePlayerStore.getState().openSheet('account');
    expect(h.usePlayerStore.getState().activeSheet).toBe('account');

    h.usePlayerStore.getState().switchSourceForTrack({
      id: '99999',
      name: '晴天',
      artist: '周杰伦',
      album: '叶惠美',
      cover: '',
    });

    const st = h.usePlayerStore.getState();
    expect(st.activeTab).toBe(2);
    expect(st.searchSource).toBe('qq'); // wy -> qq
    expect(st.searchQuery).toBe('晴天 周杰伦');
    expect(st.activeSheet).toBeNull();
  });

  it('immediately preloads the next track right after playback starts and marks cloud-playlist tracks as saved', async () => {
    vi.useFakeTimers();
    const h = await setupHarness();
    vi.spyOn(h.musicService, 'getSong').mockImplementation(async (id) => ({
      id,
      url: `https://cdn.example.com/audio/${id}.mp3`,
      name: `Song ${id}`,
      artist: 'Artist',
      cover: '',
      source: 'ChKSz',
      requestedLevel: 'lossless',
      level: 'lossless',
      br: 320000,
    }));

    const tracks = makeTracks(2);
    await h.usePlayerStore
      .getState()
      .playTrackList(tracks, 0, { kind: 'cloud', playlistId: 'pl-custom-1' });

    // Playing from ANY cloud playlist immediately lights up the saved cloud track set
    expect(h.usePlayerStore.getState().savedCloudTrackIds).toContain('1000');
    expect(h.usePlayerStore.getState().cloudTrackPlaylistMap['1000']).toContain('pl-custom-1');

    // Immediate next-track pre-resolution fires within 150ms of starting track 1
    await vi.advanceTimersByTimeAsync(150);
    expect(h.nextCalls.length).toBe(1);
    expect(h.nextCalls[0].trackId).toBe('1001');
  });

  it('drives in-app APK download progress, permission prompt, and native install via bridge', async () => {
    const h = await setupHarness();
    const downloadCalls: { url: string; version: string }[] = [];
    let cancelCalls = 0;
    let installCalls = 0;

    h.mockWin.CPlayerNativeMedia.downloadAndInstallApk = (url, version) => {
      downloadCalls.push({ url, version });
      return true;
    };
    h.mockWin.CPlayerNativeMedia.cancelApkDownload = () => {
      cancelCalls++;
      return true;
    };
    h.mockWin.CPlayerNativeMedia.installDownloadedApk = () => {
      installCalls++;
      return true;
    };

    h.usePlayerStore.setState({
      updateInfo: {
        hasUpdate: true,
        currentVersion: '1.1.1',
        latestVersion: '1.2.0',
        releaseName: 'CPlayer v1.2.0',
        releaseNotes: '中文更新日志',
        downloadUrl: 'https://github.com/ChKSz/cplayer-native/releases/download/v1.2.0/cplayer.apk',
        releaseUrl: 'https://github.com/ChKSz/cplayer-native/releases/tag/v1.2.0',
      },
    });

    h.usePlayerStore.getState().startAppUpdateDownload();
    expect(downloadCalls).toEqual([
      {
        url: 'https://github.com/ChKSz/cplayer-native/releases/download/v1.2.0/cplayer.apk',
        version: '1.2.0',
      },
    ]);
    expect(h.usePlayerStore.getState().updateDownloadStatus).toBe('downloading');

    const updateBridge = (h.mockWin as { __cplayerUpdateBridge?: { onEvent?: (j: string) => void } })
      .__cplayerUpdateBridge;
    updateBridge?.onEvent?.(
      JSON.stringify({ status: 'downloading', downloadedBytes: 5_000_000, totalBytes: 10_000_000, percent: 50 }),
    );
    expect(h.usePlayerStore.getState().updatePercent).toBe(50);

    updateBridge?.onEvent?.(
      JSON.stringify({ status: 'permission_required', downloadedBytes: 10_000_000, totalBytes: 10_000_000, percent: 100 }),
    );
    expect(h.usePlayerStore.getState().updateDownloadStatus).toBe('permission_required');

    h.usePlayerStore.getState().installDownloadedUpdate();
    expect(installCalls).toBe(1);

    h.usePlayerStore.getState().cancelAppUpdateDownload();
    expect(cancelCalls).toBe(1);
    expect(h.usePlayerStore.getState().updateDownloadStatus).toBe('idle');
  });
});
