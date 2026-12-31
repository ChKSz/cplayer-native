import { getCachedLyric, setCachedLyric, type CachedLyric } from './cacheDb';
import { compareCoverage, decodeLyrics } from './lyrics';
import type { MusicService } from './musicApi';
import { songSourceOf, type LyricLine } from '../types/music';

type Snapshot = { lyrics: LyricLine[]; lyricStatus: string };
type Listener = (snapshot: Snapshot) => void;
type Job = { controller: AbortController; listener?: Listener; latest?: Snapshot; done: Promise<void> };
const HOUR = 3600_000;
const rank = { LRC: 1, KLYRIC: 2, QRC: 3, YRC: 4 };

// One foreground player and one speculative track. Promote a preload without
// restarting its request, including when it has already shown stale data.
export class LyricLoader {
  private jobs = new Map<string, Job>();
  private memory = new Map<string, CachedLyric>();
  private current = '';

  constructor(private service: Pick<MusicService, 'getLyric' | 'getEmbeddedLyric'>) {}

  select(id?: string | number) {
    this.current = id == null ? '' : String(id);
    this.cancelPreload();
  }

  cancelPreload() {
    for (const [key, job] of this.jobs) {
      if (key === this.current) continue;
      this.jobs.delete(key);
      job.controller.abort();
    }
  }

  clear() {
    this.select();
    this.memory.clear();
  }

  load(id: string | number, listener?: Listener): Promise<void> {
    const key = String(id);
    if (listener) this.select(id);
    const running = this.jobs.get(key);
    if (running) {
      if (listener) {
        running.listener = listener;
        if (running.latest) listener(running.latest);
      }
      return running.done;
    }
    if (!listener) this.cancelPreload();
    const job: Job = { controller: new AbortController(), listener, done: Promise.resolve() };
    this.jobs.set(key, job);
    job.done = this.run(key, job).catch(() => {
      if (!job.controller.signal.aborted && !job.latest) {
        job.listener?.({ lyrics: [], lyricStatus: '歌词加载失败' });
      }
    }).finally(() => {
      if (this.jobs.get(key) === job) this.jobs.delete(key);
    });
    return job.done;
  }

  private async run(key: string, job: Job) {
    const { signal } = job.controller;
    const source = songSourceOf(key);
    const label = source === 'qq' ? 'QQ' : source === 'kg' ? '酷狗' : '网易云';
    const publish = (lyrics: LyricLine[], status: string) => {
      if (signal.aborted) return;
      job.latest = { lyrics, lyricStatus: `${label} · ${status}` };
      job.listener?.(job.latest);
    };
    const show = ({ lyrics, format }: ReturnType<typeof decodeLyrics>, suffix = '') => {
      const mode = lyrics.some(line => !line.words?.length) ? '混合' : '逐字';
      publish(lyrics, (format === 'LRC' ? '逐行' : `${mode} ${format}`) + suffix);
    };
    const save = async (entry: CachedLyric) => {
      if (signal.aborted) return;
      this.memory.set(key, entry);
      if (this.memory.size > 16) this.memory.delete(this.memory.keys().next().value!);
      await setCachedLyric(key, entry);
    };
    const cached = this.memory.get(key) ?? await getCachedLyric(key);
    if (signal.aborted) return;
    const decoded = cached && decodeLyrics(cached);
    const format = decoded?.format;
    const age = cached ? Date.now() - cached.timestamp : Infinity;
    if (decoded && format) {
      show(decoded, ' · 本地缓存');
      const complete = decoded.lyrics.every(line => line.words?.length);
      if (!cached?.embedded && age >= 0 && age < (complete ? 168 : 6) * HOUR) return;
    } else {
      const embedded = this.service.getEmbeddedLyric(key);
      const initial = embedded && decodeLyrics(embedded);
      if (initial?.format) show(initial, ' · 音源附带');
      if (cached?.missing && age >= 0 && age < HOUR / 6) {
        if (!initial?.format) publish([], '暂无歌词 · 本地缓存');
        return;
      }
    }
    const result = await this.service.getLyric(key, signal);
    if (signal.aborted) return;
    const best = result && {
      ...result,
      lrc: result.lrc || cached?.lrc || this.service.getEmbeddedLyric(key)?.lrc || '',
      tlrc: result.tlrc || cached?.tlrc || '',
      romalrc: result.romalrc || cached?.romalrc,
      ytlrc: result.ytlrc || cached?.ytlrc,
      yromalrc: result.yromalrc || cached?.yromalrc,
    };
    // Preserve cached timings when a later response only supplies missing plain lines.
    if (best && !best.embedded && cached && format && format !== 'LRC') {
      best.yrc ||= cached.yrc;
      best.qrc ||= cached.qrc;
      best.klyric ||= cached.klyric;
    }
    const next = best && decodeLyrics(best);
    if (!best || !next?.format) {
      if (!job.latest) {
        publish([], result ? '歌词格式暂不支持' : '暂无歌词');
        if (!result && source !== 'kg') await save({ lrc: '', tlrc: '', missing: true, timestamp: Date.now() });
      }
      return;
    }
    if (best.embedded) {
      if (!format) {
        if (!job.latest) show(next, ' · 音源附带');
        await save({ ...best, timestamp: 0 });
      }
      return;
    }
    if (decoded && format) {
      const coverage = compareCoverage(next.lyrics, decoded.lyrics);
      if (coverage < 0 || (coverage === 0 && rank[next.format] < rank[format])) return;
      if (format !== 'LRC' && !result?.yrc && !result?.qrc && !result?.klyric && coverage === 0) return;
    }
    show(next);
    await save({ ...best, timestamp: Date.now() });
  }
}
