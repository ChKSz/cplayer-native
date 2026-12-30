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
    id: `${2000 + i}`,
    name: `Song ${i + 1}`,
    artist: `Artist ${i + 1}`,
    album: 'Album',
    cover: '',
    source: 'ChKSz',
  }));
}

async function setupStore(metered = false) {
  vi.resetModules();
  const storage = createStorage();
  const nativeMedia: CPlayerNativeMediaApi = {
    isAvailable: () => true,
    loadAndPlay: vi.fn(),
    setNextMediaItem: vi.fn(),
    clearNextMediaItem: vi.fn(),
    setRepeatOne: vi.fn(),
    setSleepTimer: vi.fn(),
    getSleepTimerRemainingMs: () => 0,
    getAudioCacheBytes: () => 0,
    clearAudioCache: () => true,
    isMeteredNetwork: () => metered,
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
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'window', { value: mockWin, configurable: true, writable: true });

  const mod = await import('../stores/usePlayerStore');
  await mod.usePlayerStore.getState().init();
  return { ...mod, mockWin };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (originalWindowDesc) Object.defineProperty(globalThis, 'window', originalWindowDesc);
  else delete (globalThis as { window?: unknown }).window;
  if (originalLocalStorageDesc) Object.defineProperty(globalThis, 'localStorage', originalLocalStorageDesc);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('CPlayer v1.2.0 store features', () => {
  it('supports 5-second undo toast when removing a track from queue', async () => {
    vi.useFakeTimers();
    const { usePlayerStore, musicService } = await setupStore();
    vi.spyOn(musicService, 'getSong').mockImplementation(async (id) => ({
      id,
      url: `https://cdn.example.com/${id}.flac`,
      name: `Song ${id}`,
      artist: 'Artist',
      cover: '',
      source: 'ChKSz',
      requestedLevel: 'lossless',
      level: 'lossless',
      br: 900000,
      format: 'FLAC',
      fileSize: 12_345_678,
    }));

    const tracks = makeTracks(3);
    await usePlayerStore.getState().playTrackList(tracks, 0);
    usePlayerStore.getState().removeFromQueue(1);

    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual(['2000', '2002']);
    expect(usePlayerStore.getState().toastAction?.label).toBe('撤销');

    // Trigger undo within 5s window
    usePlayerStore.getState().triggerToastAction();
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual(['2000', '2001', '2002']);
    expect(usePlayerStore.getState().toastAction).toBeNull();
  });

  it('merges real ExoPlayer audioInfo with API metadata without guessing missing fields', async () => {
    const { usePlayerStore, musicService, mockWin } = await setupStore();
    vi.spyOn(musicService, 'getSong').mockResolvedValueOnce({
      id: '2000',
      url: 'https://cdn.example.com/2000.flac',
      name: 'Hi-Res Song',
      artist: 'Artist',
      cover: '',
      source: 'ChKSz',
      requestedLevel: 'hires',
      level: 'hires',
      br: 1411000,
      format: 'FLAC',
      fileSize: 33_554_432,
    });

    await usePlayerStore.getState().playTrackList(makeTracks(1), 0);
    expect(usePlayerStore.getState().audioInfo).toEqual({
      format: 'FLAC',
      mimeType: null,
      sampleRate: null,
      bitDepth: null,
      channelCount: null,
      bitrate: 1411000,
      fileSize: 33_554_432,
    });

    mockWin.__cplayerNativeBridge?.onAudioInfo?.(
      JSON.stringify({
        mimeType: 'audio/flac',
        sampleRate: 96000,
        bitDepth: 24,
        channelCount: 2,
        bitrate: 2800000,
      }),
    );

    expect(usePlayerStore.getState().audioInfo).toEqual({
      format: 'FLAC',
      mimeType: 'audio/flac',
      sampleRate: 96000,
      bitDepth: 24,
      channelCount: 2,
      bitrate: 2800000,
      fileSize: 33_554_432,
    });
  });

  it('enqueues multiple tracks next, reorders queue, and keeps currentIndex aligned', async () => {
    const { usePlayerStore, musicService } = await setupStore();
    vi.spyOn(musicService, 'getSong').mockImplementation(async (id) => ({
      id,
      url: `https://cdn.example.com/${id}.mp3`,
      name: `Song ${id}`,
      artist: 'Artist',
      cover: '',
      source: 'ChKSz',
      requestedLevel: 'exhigh',
      level: 'exhigh',
      br: 320000,
    }));

    const base = makeTracks(2);
    await usePlayerStore.getState().playTrackList(base, 0);

    const extra: Track[] = [
      { id: '9001', name: 'Next A', artist: 'A', album: '', cover: '' },
      { id: '9002', name: 'Next B', artist: 'B', album: '', cover: '' },
    ];
    usePlayerStore.getState().enqueueTracksNext(extra);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual(['2000', '9001', '9002', '2001']);
    expect(usePlayerStore.getState().currentIndex).toBe(0);

    usePlayerStore.getState().reorderQueueTrack(0, 2);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual(['9001', '9002', '2000', '2001']);
    expect(usePlayerStore.getState().currentIndex).toBe(2);
  });

  it('supports per-source mobile quality, quick quality cycle, backup sync URLs, and focusSearchPage', async () => {
    const { usePlayerStore } = await setupStore(true);
    await usePlayerStore.getState().setMobileQuality('lossless', 'wy');
    expect(usePlayerStore.getState().mobileQualities.wy).toBe('lossless');

    usePlayerStore.getState().setBackupSyncUrls(['https://backup1.example.com/api/v1/', 'http://insecure.invalid']);
    expect(usePlayerStore.getState().backupSyncUrls).toEqual(['https://backup1.example.com/api/v1']);

    usePlayerStore.getState().focusSearchPage();
    expect(usePlayerStore.getState().activeTab).toBe(2);
    expect(usePlayerStore.getState().searchFocusSeq).toBe(1);

    usePlayerStore.getState().openBatchAddSheet(makeTracks(2));
    expect(usePlayerStore.getState().activeSheet).toBe('batchAdd');
    expect(usePlayerStore.getState().batchTracksTarget).toHaveLength(2);
  });
});
