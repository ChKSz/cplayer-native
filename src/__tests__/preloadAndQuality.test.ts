import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildAudioCacheKey,
  playbackCacheKey,
  PreloadCache,
  resolveEffectiveQuality,
} from '../services/preloadCache';
import { MusicService } from '../services/musicApi';
import {
  parseNativeAudioInfo,
  type CPlayerNativeMediaApi,
  type NativeMediaCallbacks,
} from '../engine/nativeMediaBridge';
import { AudioEngine } from '../engine/audioEngine';
import type { AudioStreamInfo, SongPlaybackData } from '../types/music';

const originalWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
const originalLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function createStorage(): Storage {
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

afterEach(() => {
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

function makeSong(id: string | number, overrides: Partial<SongPlaybackData> = {}): SongPlaybackData {
  return {
    id,
    url: `https://cdn.example.com/${id}?token=abc`,
    name: `Song ${id}`,
    artist: 'Artist',
    cover: '',
    source: 'ChKSz',
    requestedLevel: 'lossless',
    level: 'lossless',
    br: 999000,
    ...overrides,
  };
}

describe('PreloadCache, cache key, and mobile-network quality protection', () => {
  it('clamps lossless and higher tiers to exhigh on metered network when limit is enabled', () => {
    expect(resolveEffectiveQuality('auto', true, true)).toBe('exhigh');
    expect(resolveEffectiveQuality('lossless', true, true)).toBe('exhigh');
    expect(resolveEffectiveQuality('hires', true, true)).toBe('exhigh');
    expect(resolveEffectiveQuality('jymaster', true, true)).toBe('exhigh');
    expect(resolveEffectiveQuality('standard', true, true)).toBe('standard');
    expect(resolveEffectiveQuality('higher', true, true)).toBe('higher');
    expect(resolveEffectiveQuality('exhigh', true, true)).toBe('exhigh');

    // Unmetered or limit disabled keeps full requested quality
    expect(resolveEffectiveQuality('lossless', false, true)).toBe('lossless');
    expect(resolveEffectiveQuality('jymaster', true, false)).toBe('jymaster');
    expect(resolveEffectiveQuality('auto', false, true)).toBe('lossless');
  });

  it('applies per-source mobilePreferred override on metered networks while preserving auto clamp', () => {
    // Explicit mobilePreferred overrides metered quality independently (including lossless or 128K)
    expect(resolveEffectiveQuality('jymaster', true, true, 'lossless')).toBe('lossless');
    expect(resolveEffectiveQuality('lossless', true, true, 'standard')).toBe('standard');
    expect(resolveEffectiveQuality('hires', true, true, 'exhigh')).toBe('exhigh');

    // mobilePreferred === 'auto' falls back to clamp behavior
    expect(resolveEffectiveQuality('hires', true, true, 'auto')).toBe('exhigh');
    expect(resolveEffectiveQuality('standard', true, true, 'auto')).toBe('standard');

    // Unmetered network or mobile limit disabled ignores mobilePreferred
    expect(resolveEffectiveQuality('jymaster', false, true, 'standard')).toBe('jymaster');
    expect(resolveEffectiveQuality('jymaster', true, false, 'standard')).toBe('jymaster');
  });

  it('persists per-source mobileQualities in MusicService with exhigh defaults', () => {
    const storage = createStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: storage },
      configurable: true,
      writable: true,
    });

    const svc1 = new MusicService();
    expect(svc1.mobileQualities).toEqual({ wy: 'exhigh', qq: 'exhigh', kg: 'exhigh' });

    svc1.setMobileQuality('lossless', 'wy');
    svc1.setMobileQuality('standard', 'qq');
    svc1.setMobileQuality('higher', 'kg'); // normalized via qqPreference -> exhigh

    expect(svc1.mobileQualities).toEqual({ wy: 'lossless', qq: 'standard', kg: 'exhigh' });
    expect(storage.getItem('cp_mobile_quality_wy')).toBe('lossless');
    expect(storage.getItem('cp_mobile_quality_qq')).toBe('standard');
    expect(storage.getItem('cp_mobile_quality_kg')).toBe('exhigh');

    const svc2 = new MusicService();
    expect(svc2.mobileQualities).toEqual({ wy: 'lossless', qq: 'standard', kg: 'exhigh' });
  });

  it('builds deterministic ExoPlayer cache keys independent of CDN tokens', () => {
    expect(buildAudioCacheKey(12345, 'lossless')).toBe('cplayer:track:12345:lossless');
    expect(buildAudioCacheKey('kg:abc', 'KuGou')).toBe('cplayer:track:kg:abc:kugou');
    expect(buildAudioCacheKey('qq:xyz', null)).toBe('cplayer:track:qq:xyz:default');
  });

  it('playbackCacheKey uses actual returned level for both wy and qq and falls back to requestedLevel or default', () => {
    // WY downgraded from jymaster to exhigh -> cached under actual exhigh
    expect(
      playbackCacheKey(
        makeSong(12345, { requestedLevel: 'jymaster', level: 'exhigh' }),
      ),
    ).toBe('cplayer:track:12345:exhigh');

    // QQ downgraded from master to hires -> cached under actual hires
    expect(
      playbackCacheKey(
        makeSong('qq:mid1', { source: 'QQ Music', requestedLevel: 'jymaster', level: 'hires' }),
      ),
    ).toBe('cplayer:track:qq:mid1:hires');

    // Missing/blank actual level falls back to requestedLevel
    expect(
      playbackCacheKey(
        makeSong('kg:hash1', { source: 'KuGou', requestedLevel: 'lossless', level: null }),
      ),
    ).toBe('cplayer:track:kg:hash1:lossless');

    expect(
      playbackCacheKey(
        makeSong(999, { requestedLevel: 'exhigh', level: '   ' }),
      ),
    ).toBe('cplayer:track:999:exhigh');

    // Both level and requestedLevel missing -> default
    expect(
      playbackCacheKey(
        makeSong(888, { requestedLevel: null, level: null }),
      ),
    ).toBe('cplayer:track:888:default');
  });

  it('caches entries before TTL, respects streamExpiresAt margin, and evicts oldest past 24', async () => {
    let now = 1_000_000;
    const cache = new PreloadCache(() => now);

    const s1 = makeSong(1, { streamExpiresAt: now + 120_000 });
    cache.set(1, 'lossless', s1);
    expect(cache.getValid(1, 'lossless')).toEqual(s1);

    // 10s before streamExpiresAt is inside the 20s safety margin -> expired
    now += 105_000;
    expect(cache.getValid(1, 'lossless')).toBeNull();

    // Concurrent getOrFetch deduplicates network calls
    let calls = 0;
    const fetcher = vi.fn(async () => {
      calls++;
      return makeSong(2);
    });
    const [a, b] = await Promise.all([
      cache.getOrFetch(2, 'lossless', fetcher),
      cache.getOrFetch(2, 'lossless', fetcher),
    ]);
    expect(calls).toBe(1);
    expect(a.id).toBe(2);
    expect(b.id).toBe(2);

    // LRU cap at 24 entries
    for (let i = 10; i < 40; i++) {
      cache.set(i, 'lossless', makeSong(i));
    }
    expect(cache.size()).toBe(24);
    expect(cache.getValid(10, 'lossless')).toBeNull();
    expect(cache.getValid(39, 'lossless')).not.toBeNull();

    cache.invalidate(39);
    expect(cache.getValid(39, 'lossless')).toBeNull();
    cache.invalidate();
    expect(cache.size()).toBe(0);
  });
});

describe('Native audio metadata parsing and AudioEngine recovery fixes', () => {
  it('parseNativeAudioInfo parses full and partial ExoPlayer JSON payloads without fabricating fields', () => {
    const flac = parseNativeAudioInfo(
      JSON.stringify({
        mimeType: 'audio/flac',
        sampleRate: 96000,
        bitDepth: 24,
        channelCount: 2,
        bitrate: 2850000,
      }),
    );
    expect(flac).toEqual({
      format: 'FLAC',
      mimeType: 'audio/flac',
      sampleRate: 96000,
      bitDepth: 24,
      channelCount: 2,
      bitrate: 2850000,
      fileSize: null,
    });

    const partialMp3 = parseNativeAudioInfo(
      JSON.stringify({
        sampleMimeType: 'audio/mpeg',
        sampleRate: 44100,
        bitrate: -1,
        bitDepth: 0,
      }),
    );
    expect(partialMp3).toEqual({
      format: 'MP3',
      mimeType: 'audio/mpeg',
      sampleRate: 44100,
      bitDepth: null,
      channelCount: null,
      bitrate: null,
      fileSize: null,
    });

    expect(parseNativeAudioInfo('{}')).toBeNull();
    expect(parseNativeAudioInfo('not-json')).toBeNull();
    expect(parseNativeAudioInfo('[]')).toBeNull();
  });

  it('preserves wasPlaying across pre-error pause state, surfaces repeated errors, and forwards audio info', async () => {
    const loadCalls: { id: string; startMs: number }[] = [];
    const pauseSpy = vi.fn();
    const errorMessages: string[] = [];
    const audioInfoEvents: (AudioStreamInfo | null)[] = [];

    const mockWin: {
      CPlayerNativeMedia?: CPlayerNativeMediaApi;
      __cplayerNativeBridge?: NativeMediaCallbacks;
    } = {
      CPlayerNativeMedia: {
        isAvailable: () => true,
        loadAndPlay: (id, _url, _t, _a, _al, _c, startMs) => {
          loadCalls.push({ id, startMs });
        },
        play: vi.fn(),
        pause: pauseSpy,
        seekTo: vi.fn(),
        stop: vi.fn(),
      },
    };
    Object.defineProperty(globalThis, 'window', {
      value: mockWin,
      configurable: true,
      writable: true,
    });

    let resolveCount = 0;
    const engine = new AudioEngine({
      onTimeUpdate: vi.fn(),
      onPlayStateChange: vi.fn(),
      onEnded: vi.fn(),
      onBufferingChange: vi.fn(),
      onError: (msg) => errorMessages.push(msg),
      onPrev: vi.fn(),
      onNext: vi.fn(),
      onAudioInfo: (info) => audioInfoEvents.push(info),
      resolveExpiredSong: async (id) => {
        resolveCount++;
        return makeSong(id, {
          url: 'https://cdn.example.com/fresh.mp3',
          streamExpiresAt: Date.now() - 1000, // still expired to test repeated failure surfacing
        });
      },
    });

    const expiredSong = makeSong('kg:hash1', {
      source: 'KuGou',
      streamExpiresAt: Date.now() - 1000,
    });
    await engine.loadAndPlay(expiredSong, 0);
    expect(audioInfoEvents).toEqual([null]);

    // Native bridge reports real audio metadata
    mockWin.__cplayerNativeBridge?.onAudioInfo?.(
      JSON.stringify({ mimeType: 'audio/flac', sampleRate: 48000, bitDepth: 16, channelCount: 2 }),
    );
    expect(audioInfoEvents[1]).toMatchObject({
      format: 'FLAC',
      sampleRate: 48000,
      bitDepth: 16,
      channelCount: 2,
    });

    // Simulate active playback followed by ExoPlayer emitting onIsPlayingChanged(false) before onPlayerError
    mockWin.__cplayerNativeBridge?.onState(true, false, 30_000, 180_000);
    mockWin.__cplayerNativeBridge?.onState(false, false, 30_000, 180_000);
    mockWin.__cplayerNativeBridge?.onError('403 Forbidden');

    // Wait for async MediaRecovery.recover()
    await new Promise((r) => setTimeout(r, 10));

    expect(resolveCount).toBe(1);
    expect(loadCalls.length).toBe(2);
    expect(loadCalls[1].startMs).toBe(30_000);
    // Crucial: wasPlaying was preserved, so recovery did NOT pause playback!
    expect(pauseSpy).not.toHaveBeenCalled();

    // Repeated failure after recovery attempt must surface onError cleanly instead of silently swallowing
    mockWin.__cplayerNativeBridge?.onError('403 Forbidden again');
    expect(resolveCount).toBe(1);
    expect(errorMessages).toEqual(['403 Forbidden again']);

    engine.dispose();
  });
});
