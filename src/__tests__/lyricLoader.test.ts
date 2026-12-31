import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LyricLoader } from '../services/lyricLoader';
import { getCachedLyric, setCachedLyric } from '../services/cacheDb';
import type { LyricPayload } from '../types/music';

vi.mock('../services/cacheDb', () => ({ getCachedLyric: vi.fn(), setCachedLyric: vi.fn() }));
const basic = { lrc: '[00:01]甲', tlrc: '' };
const timed = { ...basic, qrc: '[1000,500]甲(1000,500)' };
function setup() {
  const getLyric = vi.fn<(key: string | number, signal?: AbortSignal) => Promise<LyricPayload | null>>().mockResolvedValue(timed);
  const getEmbeddedLyric = vi.fn<() => LyricPayload | null>().mockReturnValue(null);
  const loader = new LyricLoader({ getLyric, getEmbeddedLyric });
  return { loader, getLyric, getEmbeddedLyric, display: vi.fn() };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getCachedLyric).mockResolvedValue(null);
});

describe('lyric loading policy', () => {
  it('upgrades stale truncated YRC to complete QRC, and rejects same-format truncation', async () => {
    const { loader, getLyric, display } = setup();
    const full = { ...timed, qrc: timed.qrc + '\n[3000,500]乙(3000,500)' };
    vi.mocked(getCachedLyric).mockResolvedValueOnce({ ...basic, timestamp: 0, yrc: '[1000,500](1000,500,0)甲' })
      .mockResolvedValueOnce({ ...full, timestamp: 0 });
    getLyric.mockResolvedValueOnce(full);
    await loader.load('qq:a', display);
    expect(display.mock.lastCall?.[0].lyricStatus).toContain('QRC');
    await loader.load('qq:b', display);
    expect(display.mock.lastCall?.[0].lyrics).toHaveLength(2);
    expect(setCachedLyric).toHaveBeenCalledOnce();
  });

  it('skips the network for fresh word timings and upgrades legacy LRC', async () => {
    const { loader, getLyric, display } = setup();
    vi.mocked(getCachedLyric).mockResolvedValueOnce({ ...timed, timestamp: Date.now() })
      .mockResolvedValueOnce({ ...basic, timestamp: 0 });
    await loader.load('qq:a', display);
    expect(getLyric).not.toHaveBeenCalled();
    expect(display.mock.lastCall?.[0].lyricStatus).toContain('QRC · 本地缓存');
    await loader.load('qq:b', display);
    expect(getLyric).toHaveBeenCalledOnce();
    expect(display.mock.lastCall?.[0].lyrics[0].words[0].duration).toBe(0.5);
    expect(setCachedLyric).toHaveBeenCalledWith('qq:b', expect.objectContaining(timed));
  });

  it('does not downgrade stale timings, even when only a playback fallback is available', async () => {
    const { loader, getLyric, display } = setup();
    vi.mocked(getCachedLyric).mockResolvedValue({ ...timed, timestamp: 0 });
    getLyric.mockResolvedValueOnce(basic).mockResolvedValueOnce({ ...basic, embedded: true });
    await loader.load('qq:a', display);
    await loader.load('qq:b', display);
    expect(display).toHaveBeenCalledTimes(2);
    expect(display.mock.lastCall?.[0].lyricStatus).toContain('QRC');
    expect(setCachedLyric).not.toHaveBeenCalled();
  });

  it('promotes an in-flight preload, and cancels outdated work even if transport resolves late', async () => {
    const { loader, getLyric, display } = setup();
    let finish!: (data: LyricPayload) => void;
    getLyric.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const task = loader.load('qq:a');
    await Promise.resolve();
    expect(loader.load('qq:a', display)).toBe(task);
    expect(getLyric).toHaveBeenCalledOnce();
    const signal = getLyric.mock.calls[0][1];
    expect(signal?.aborted).toBe(false);
    loader.select('qq:b');
    expect(signal?.aborted).toBe(true);
    finish(timed);
    await task;
    expect(display).not.toHaveBeenCalled();
    expect(setCachedLyric).not.toHaveBeenCalled();
  });

  it('does not negative-cache a network failure, but caches a confirmed miss for ten minutes', async () => {
    const { loader, getLyric, display } = setup();
    const now = vi.spyOn(Date, 'now').mockReturnValue(100000000);
    try {
      getLyric.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(null);
      await loader.load('qq:a', display);
      expect(setCachedLyric).not.toHaveBeenCalled();
      await loader.load('qq:a', display);
      await loader.load('qq:a', display);
      expect(getLyric).toHaveBeenCalledTimes(2);
      now.mockReturnValue(100600001);
      await loader.load('qq:a', display);
      expect(getLyric).toHaveBeenCalledTimes(3);
    } finally { now.mockRestore(); }
  });

  it('shows playback lyrics immediately, retries for an upgrade and honors clearing', async () => {
    const { loader, getLyric, getEmbeddedLyric, display } = setup();
    const fallback = { ...basic, embedded: true };
    getEmbeddedLyric.mockReturnValue(fallback);
    getLyric.mockResolvedValueOnce(fallback);
    await loader.load('qq:a', display);
    expect(display.mock.lastCall?.[0].lyricStatus).toContain('音源附带');
    await loader.load('qq:a', display);
    expect(display.mock.lastCall?.[0].lyricStatus).toContain('QRC');
    await loader.load('qq:a', display);
    expect(getLyric).toHaveBeenCalledTimes(2);
    loader.clear();
    await loader.load('qq:a', display);
    expect(getLyric).toHaveBeenCalledTimes(3);
  });
});
