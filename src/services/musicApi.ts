import { PlayerAuth } from './playerAuth';
import { resolveShortLinkRedirect } from './transport';
import {
  QUALITY_OPTIONS,
  QQ_SIZES,
  qqPreference,
  songSourceOf,
  stripSourcePrefix,
  type LyricPayload,
  type MusicSource,
  type QualityLevel,
  type SongPlaybackData,
  type Track,
} from '../types/music';

export const API_BASE_DEFAULT = 'https://api.chksz.com/api';

const QUALITY_LEVELS = new Set<string>(QUALITY_OPTIONS.map((o) => o.level));
const API_QUALITY_LEVELS = new Set<string>(
  QUALITY_OPTIONS.filter((o) => o.level !== 'auto').map((o) => o.level),
);

export function resolveQualityLevel(level: QualityLevel): Exclude<QualityLevel, 'auto'> {
  if (level !== 'auto' && API_QUALITY_LEVELS.has(level)) {
    return level as Exclude<QualityLevel, 'auto'>;
  }
  // Native Android APK defaults `auto` to lossless FLAC
  return 'lossless';
}

function qqMetadata(item: Record<string, any>) {
  const artists = item.singer || item.artists;
  const artist = Array.isArray(artists)
    ? artists.map((a) => typeof a === 'string' ? a : a?.name).filter(Boolean).join(', ')
    : artists;
  const cover = item.cover;
  return {
    name: String(item.name || '未知歌曲'),
    artist: String(artist || '未知歌手'),
    album: typeof item.album === 'string' ? item.album : item.album?.name || '',
    cover: String(typeof cover === 'string' ? cover : cover?.large || cover?.medium || cover?.small || '').replace(/^http:/, 'https:'),
    source: 'QQ Music',
  };
}

const QQ_LABELS: Record<string, string> = {
  '128k': '标准 128K', '320k': 'HQ 320K', flac: '无损 FLAC', hires: 'Hi-Res FLAC', master: '超清母带 FLAC',
};

export function inferFormatFromUrl(url: string): string | null {
  if (!url) return null;
  let pathname = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url.split(/[?#]/)[0] || '';
  }
  const lower = pathname.toLowerCase();
  if (lower.endsWith('.flac')) return 'FLAC';
  if (lower.endsWith('.mp3')) return 'MP3';
  if (lower.endsWith('.m4a')) return 'M4A';
  if (lower.endsWith('.ogg')) return 'OGG';
  if (lower.endsWith('.wav')) return 'WAV';
  return null;
}

export function extractQqShortLink(input: string): string | null {
  const match = input.match(/https?:\/\/c6\.y\.qq\.com\/[^\s"'<>，。！？；、【】（）]+/i);
  if (!match) return null;
  const raw = match[0].replace(/[),.;!\]]+$/, '');
  try {
    const parsed = new URL(raw);
    if (
      parsed.hostname.toLowerCase() !== 'c6.y.qq.com' ||
      parsed.username ||
      parsed.password ||
      parsed.port
    ) {
      return null;
    }
    if (parsed.protocol === 'http:') {
      parsed.protocol = 'https:';
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function qqPlaylistId(input: string): string | null {
  let id = input.trim();
  if (!/^\d+$/.test(id)) {
    const links = id.match(/https?:\/\/[^\s<>"'，。！？；、【】（）]+/gi);
    if (links?.length !== 1) return null;
    try {
      const url = new URL(links[0].replace(/[),.;!\]]+$/, ''));
      if (!/^(?:[a-z0-9-]+\.)*y\.qq\.com$/.test(url.hostname) || url.username || url.password || url.port) return null;
      const path = url.pathname.match(/\/(?:playlist|taoge)\/(\d+)(?:\.html)?\/?$/i) ?? url.pathname.match(/\/(\d+)\.html\/?$/);
      id = path?.[1] ?? url.searchParams.get('disstid') ?? url.searchParams.get('tid') ?? url.searchParams.get('id') ?? '';
    } catch { return null; }
  }
  return /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) && Number(id) > 0 ? String(Number(id)) : null;
}

export class MusicService {
  public auth: PlayerAuth;
  public baseUrl: string;
  public qualities: Record<MusicSource, QualityLevel>;
  public mobileQualities: Record<MusicSource, QualityLevel>;
  private sourceLyricCache = new Map<string, string>();
  private covers = new Map<string, string>();

  private rememberCover(mid: string, url: string) {
    if (!url) return;
    this.covers.set(mid, url);
    if (this.covers.size > 400) this.covers.delete(this.covers.keys().next().value!);
  }

  public cachedCover(id: Track['id']) {
    return songSourceOf(id) === 'qq' ? this.covers.get(stripSourcePrefix(id)) : undefined;
  }

  public async qqCover(id: Track['id'], signal: AbortSignal) {
    const mid = stripSourcePrefix(id);
    if (songSourceOf(id) !== 'qq' || !/^[a-zA-Z0-9]+$/.test(mid) || mid === 'undefined') return '';
    const cached = this.covers.get(mid);
    if (cached) return cached;
    const base = this.baseUrl;
    const res = await this.auth.fetch(this.apiUrl('/qq_detail', { mid }), { signal });
    const { data } = await res.json();
    if (signal.aborted || base !== this.baseUrl || data?.mid !== mid) return '';
    const url = qqMetadata(data).cover;
    if (!/^https:\/\//i.test(url)) return '';
    this.rememberCover(mid, url);
    return url;
  }

  constructor(auth?: PlayerAuth) {
    this.auth = auth || new PlayerAuth();
    this.baseUrl = (localStorage.getItem('cp_api_base') || API_BASE_DEFAULT).replace(/\/$/, '');
    const legacy = localStorage.getItem('cp_quality');
    const read = (source: MusicSource): QualityLevel => {
      const saved = localStorage.getItem(`cp_quality_${source}`) ?? (source === 'kg' ? null : legacy);
      const q = saved && QUALITY_LEVELS.has(saved) ? saved as QualityLevel : 'auto';
      return source === 'wy' ? q : qqPreference(q);
    };
    this.qualities = { wy: read('wy'), qq: read('qq'), kg: read('kg') };
    const readMobile = (source: MusicSource): QualityLevel => {
      const saved = localStorage.getItem(`cp_mobile_quality_${source}`);
      const q = saved && QUALITY_LEVELS.has(saved) ? saved as QualityLevel : 'exhigh';
      return source === 'wy' ? q : qqPreference(q);
    };
    this.mobileQualities = { wy: readMobile('wy'), qq: readMobile('qq'), kg: readMobile('kg') };
  }

  public setBaseUrl(url: string): void {
    const clean = (url || API_BASE_DEFAULT).trim().replace(/\/$/, '');
    this.covers.clear();
    this.sourceLyricCache.clear();
    this.baseUrl = clean;
    localStorage.setItem('cp_api_base', clean);
  }

  public setQuality(q: QualityLevel, source: MusicSource): void {
    if (!QUALITY_LEVELS.has(q)) return;
    const value = source === 'wy' ? q : qqPreference(q);
    this.qualities = { ...this.qualities, [source]: value };
    localStorage.setItem(`cp_quality_${source}`, value);
  }

  public setMobileQuality(q: QualityLevel, source: MusicSource): void {
    if (!QUALITY_LEVELS.has(q)) return;
    const value = source === 'wy' ? q : qqPreference(q);
    this.mobileQualities = { ...this.mobileQualities, [source]: value };
    localStorage.setItem(`cp_mobile_quality_${source}`, value);
  }

  public apiUrl(path: string, params: Record<string, string | number | undefined | null> = {}): string {
    const usp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') usp.set(k, String(v));
    }
    const qs = usp.toString();
    return `${this.baseUrl}${path}${qs ? `?${qs}` : ''}`;
  }

  private cacheSourceLyric(id: string | number, lrc: string | undefined | null): void {
    if (typeof lrc !== 'string' || !lrc.trim()) return;
    this.sourceLyricCache.delete(String(id));
    if (this.sourceLyricCache.size >= 50) {
      const oldest = this.sourceLyricCache.keys().next().value;
      if (oldest !== undefined) this.sourceLyricCache.delete(oldest);
    }
    this.sourceLyricCache.set(String(id), lrc);
  }

  public async searchBySource(source: MusicSource, query: string, signal?: AbortSignal): Promise<Track[]> {
    if (source === 'qq') return this.searchQQ(query, signal);
    if (source === 'kg') return this.searchKG(query, signal);
    return this.searchWY(query, signal);
  }

  public async searchWY(query: string, signal?: AbortSignal): Promise<Track[]> {
    const url = this.apiUrl('/163_search', { keyword: query, limit: 30 });
    const res = await this.auth.fetch(url, { signal });
    const json = await res.json();
    let items: Record<string, unknown>[] = [];
    if (json.code === 200) {
      if (Array.isArray(json.data)) items = json.data;
      else if (json.data && Array.isArray(json.data.songs)) items = json.data.songs;
      else if (json.result && Array.isArray(json.result.songs)) items = json.result.songs;
    }
    return items.map((item) => {
      const artists = item.artists as string | { name?: string } | { name?: string }[] | undefined;
      const artist = Array.isArray(artists)
        ? artists.map((a) => a.name || '').filter(Boolean).join(', ')
        : typeof artists === 'string'
          ? artists
          : artists?.name || '未知歌手';
      const albumObj = item.album as string | { name?: string; picUrl?: string } | undefined;
      const album = typeof albumObj === 'string' ? albumObj : albumObj?.name || '';
      const cover = String(item.picUrl || (typeof albumObj === 'object' ? albumObj?.picUrl : '') || '').replace(
        /^http:/,
        'https:',
      );
      return {
        id: item.id as string | number,
        name: String(item.name || '未知歌曲'),
        artist,
        album,
        cover,
        source: 'ChKSz',
      };
    });
  }

  public async searchQQ(query: string, signal?: AbortSignal): Promise<Track[]> {
    const url = this.apiUrl('/qq_music', { msg: query, num: 30 });
    const res = await this.auth.fetch(url, { signal });
    const json = await res.json();
    const list: Record<string, unknown>[] = Array.isArray(json.list) ? json.list : [];
    return list.filter((item) => item.mid || item.id).map((item) => {
      const mid = String(item.mid || item.id);
      const meta = qqMetadata(item);
      this.rememberCover(mid, meta.cover);
      return { id: `qq:${mid}`, ...meta, cover: meta.cover || this.covers.get(mid) || '' };
    });
  }

  public async searchKG(query: string, signal?: AbortSignal): Promise<Track[]> {
    const url = this.apiUrl('/kugou_music', { msg: query });
    const res = await this.auth.fetch(url, { signal });
    const json = await res.json();
    const list: Record<string, unknown>[] =
      json.code === 200 && Array.isArray(json.list) ? json.list : [];
    return list.map((item) => ({
      id: `kg:${item.id}`,
      name: String(item.SongName || '未知歌曲'),
      artist: String(item.SingerName || '未知歌手'),
      album: String(item.AlbumName || ''),
      cover: String(item.Image || '').replace(/^http:/, 'https:'),
      source: 'KuGou',
    }));
  }

  public async getSong(
    id: string | number,
    requestedLevel?: QualityLevel,
    signal?: AbortSignal,
  ): Promise<SongPlaybackData> {
    const source = songSourceOf(id);
    const level = resolveQualityLevel(requestedLevel || this.qualities[source]);
    if (source === 'qq') return this.getSongQQ(id, level, signal);
    if (source === 'kg') return this.getSongKG(id, level, signal);
    const url = this.apiUrl('/163_music', { id, level });
    const res = await this.auth.fetch(url, { signal });
    const json = await res.json();
    if (json.code === 200 && json.data) {
      const d = Array.isArray(json.data) ? json.data[0] : json.data;
      if (d?.url) {
        const playUrl = String(d.url).replace(/^http:/, 'https:');
        const format =
          typeof d.type === 'string' && d.type.trim()
            ? d.type.trim().toUpperCase()
            : inferFormatFromUrl(playUrl);
        const fileSize = Number(d.size) > 0 ? Number(d.size) : null;
        return {
          id: d.id ?? id,
          url: playUrl,
          name: String(d.name || '未知歌曲'),
          artist: String(d.artist || '未知歌手'),
          cover: String(d.picUrl || '').replace(/^http:/, 'https:'),
          source: 'ChKSz',
          requestedLevel: level,
          level: d.level || null,
          br: d.br || d.bitrate || null,
          format,
          fileSize,
        };
      }
    }
    throw new Error('获取网易云音源失败');
  }

  private async getSongQQ(id: string | number, preference: QualityLevel, signal?: AbortSignal): Promise<SongPlaybackData> {
    const mid = stripSourcePrefix(id);
    const level = qqPreference(preference);
    const requestedLevel = level === 'auto' ? 'lossless' : level;
    const url = this.apiUrl('/qq_music', { mid, size: QQ_SIZES[requestedLevel] });
    const res = await this.auth.fetch(url, { signal });
    const d = await res.json();
    if (!d?.url) throw new Error('获取 QQ 音源失败');
    this.cacheSourceLyric(id, d.lrc || d.lyric?.text);
    const bitrate = String(d.bitrate || '').toLowerCase();
    const actual = Object.hasOwn(QQ_LABELS, bitrate) ? bitrate : null;
    const tag = (String(d.url).match(/\/(F000|M800|M500|C600|C400|C200)/) || [])[1] || '';
    const legacyLabel =
      tag === 'F000'
        ? '无损 FLAC'
        : tag === 'M800'
          ? 'HQ 320K'
          : tag === 'C600'
            ? '192K'
            : tag === 'C400' || tag === 'C200'
              ? '128K M4A'
              : 'QQ 音源';

    const meta = qqMetadata(d);
    this.rememberCover(mid, meta.cover);
    const playUrl = String(d.url).replace(/^http:/, 'https:');
    const format =
      typeof d.format === 'string' && d.format.trim()
        ? d.format.trim().toUpperCase()
        : inferFormatFromUrl(playUrl);
    const fileSize = Number(d.size) > 0 ? Number(d.size) : null;
    return {
      id: `qq:${mid}`,
      url: playUrl,
      ...meta,
      cover: meta.cover || this.covers.get(mid) || '',
      qqNative: d.mid === mid && typeof d.singer === 'string' && typeof d.lrc === 'string' && !!actual &&
        (d.format === 'mp3' || d.format === 'flac'),
      requestedLevel,
      level: actual,
      br: actual === '128k' ? 128000 : actual === '320k' ? 320000 : null,
      format,
      fileSize,
      qualityText: actual ? QQ_LABELS[actual] : legacyLabel,
    };
  }

  /**
   * KuGou strictly prefers server-returned signed `d.streamUrl` + `d.streamExpiresAt`.
   * Do NOT concatenate unsigned `/kg_stream` relay URLs.
   */
  private async getSongKG(id: string | number, level: Exclude<QualityLevel, 'auto'>, signal?: AbortSignal): Promise<SongPlaybackData> {
    const songId = stripSourcePrefix(id);
    const requestedLevel = level === 'higher' ? 'exhigh' : level === 'sky' || level === 'jyeffect' ? 'lossless' : level;
    const url = this.apiUrl('/kugou_music', { id: songId, size: QQ_SIZES[requestedLevel] });
    const res = await this.auth.fetch(url, { signal });
    const json = await res.json();
    const d = json.code === 200 && json.data ? json.data : null;
    if (!d || (!d.streamUrl && !d.url)) throw new Error('获取酷狗音源失败');
    this.cacheSourceLyric(id, d.lyrics);
    const br = Number(d.bitRate) || 0;
    const ext = String(d.extName || '').toUpperCase();
    const qualityText =
      ext === 'FLAC' || br >= 900000
        ? `无损${ext ? ` ${ext}` : ''}`
        : br >= 320000
          ? `HQ ${Math.round(br / 1000)}K`
          : br > 0
            ? `${Math.round(br / 1000)}K`
            : '酷狗音源';

    const playUrl = d.streamUrl
      ? String(d.streamUrl)
      : String(d.url).replace(/^http:/, 'https:');
    const format =
      typeof d.extName === 'string' && d.extName.trim()
        ? d.extName.trim().toUpperCase()
        : typeof d.format === 'string' && d.format.trim()
          ? d.format.trim().toUpperCase()
          : inferFormatFromUrl(playUrl);
    const fileSize = Number(d.fileSize || d.size) > 0 ? Number(d.fileSize || d.size) : null;

    return {
      id: `kg:${songId}`,
      url: playUrl,
      streamExpiresAt: d.streamExpiresAt || null,
      name: String(d.songName || '未知歌曲'),
      artist: String(d.singerName || '未知歌手'),
      album: '',
      cover: String(d.albumImage || '').replace(/^http:/, 'https:'),
      source: 'KuGou',
      requestedLevel,
      level: null,
      br: d.bitRate || null,
      format,
      fileSize,
      qualityText,
    };
  }

  public getEmbeddedLyric(id: string | number): LyricPayload | null {
    const lrc = this.sourceLyricCache.get(String(id));
    if (!lrc) return null;
    return songSourceOf(id) === 'qq' ? { lrc, tlrc: '', embedded: true } : { lrc, tlrc: '' };
  }

  public async getLyric(id: string | number, signal?: AbortSignal): Promise<LyricPayload | null> {
    signal?.throwIfAborted();
    const source = songSourceOf(id);
    // KuGou only supplies lyrics with playback. Never resolve audio again for lyrics.
    if (source === 'kg') return this.getEmbeddedLyric(id);
    const url = source === 'qq'
      ? this.apiUrl('/qq_lyric', { mid: stripSourcePrefix(id) })
      : this.apiUrl('/163_lyric', { id });
    try {
      const res = await this.auth.fetch(url, { signal });
      signal?.throwIfAborted();
      if (res.status === 404 || res.status === 204) return this.getEmbeddedLyric(id);
      const json = await res.json();
      signal?.throwIfAborted();
      if (json.code === 404) return this.getEmbeddedLyric(id);
      if (json.code !== 200) throw new Error('获取歌词失败');
      const data = json.data;
      if (data === null) return this.getEmbeddedLyric(id);
      if (typeof data !== 'object' || Array.isArray(data)) throw new Error('歌词响应格式错误');
      const field = (key: string): string => typeof data[key] === 'string' ? data[key] : '';
      const lrc = field('lrc');
      const yrc = field('yrc');
      const qrc = field('qrc');
      const klyric = field('klyric');
      if (![lrc, yrc, qrc, klyric].some(text => text.trim())) return this.getEmbeddedLyric(id);
      return {
        lrc, yrc, qrc, klyric,
        tlrc: field('tlyric'), romalrc: field('romalrc'),
        ytlrc: field('ytlrc'), yromalrc: field('yromalrc'),
      };
    } catch (error) {
      signal?.throwIfAborted();
      const failure = error as { name?: string; status?: number };
      if (failure?.name === 'AbortError') throw error;
      const fallback = this.getEmbeddedLyric(id);
      if (fallback || failure?.status === 404) {
        return fallback;
      }
      throw error;
    }
  }

  public async fetchQQPlaylist(input: string, signal: AbortSignal, progress?: (count: number) => void) {
    let id = qqPlaylistId(input);
    if (!id) {
      const shortUrl = extractQqShortLink(input);
      if (shortUrl) {
        signal.throwIfAborted();
        const expanded = await resolveShortLinkRedirect(shortUrl, signal);
        id = expanded ? qqPlaylistId(expanded) : null;
        if (!id) {
          throw new Error('QQ 音乐短链接展开失败，请稍后重试或用浏览器打开后复制完整链接');
        }
      }
    }
    if (!id) throw new Error('请输入 QQ 歌单数字 ID 或含 ID 的完整分享链接');
    const tracks: Track[] = [];
    const seen = new Set<string>();
    let name = `QQ 音乐歌单 #${id}`;
    for (let offset = 0; offset < 10000; offset += 100) {
      signal.throwIfAborted();
      const url = this.apiUrl('/qq_playlist', { id, limit: 100, offset });
      const response = await this.auth.fetch(url, { signal });
      const { data } = await response.json();
      const page = data?.pagination;
      if (String(data?.id) !== id || !Array.isArray(data?.tracks) || page?.offset !== offset ||
          typeof page.hasMore !== 'boolean' || (page.hasMore && page.nextOffset !== offset + 100)) {
        throw new Error('QQ 歌单分页数据异常，请重试');
      }
      if (!offset && data.name) name = data.name;
      for (const item of data.tracks) {
        if (typeof item?.mid !== 'string' || !item.mid || seen.has(item.mid)) continue;
        seen.add(item.mid);
        const meta = qqMetadata(item);
        this.rememberCover(item.mid, meta.cover);
        tracks.push({ ...meta, id: `qq:${item.mid}` });
      }
      progress?.(tracks.length);
      if (!page.hasMore) {
        if (!tracks.length) throw new Error('歌单为空或没有可访问的歌曲');
        return { id, name, tracks };
      }
    }
    throw new Error('歌单超过 10000 首，请分成较小的歌单导入');
  }

  public async fetchNeteasePlaylist(listId: string): Promise<{ name: string; tracks: Track[] }> {
    const url = this.apiUrl('/163_playlist', { id: listId });
    const res = await this.auth.fetch(url);
    const json = await res.json();
    let rawTracks: Record<string, unknown>[] = [];
    let name = `网易云歌单 #${listId}`;

    if (json.data && Array.isArray(json.data.tracks)) {
      rawTracks = json.data.tracks;
      if (json.data.name) name = String(json.data.name);
    } else if (Array.isArray(json.data)) {
      rawTracks = json.data;
    } else if (json.playlist && Array.isArray(json.playlist.tracks)) {
      rawTracks = json.playlist.tracks;
      if (json.playlist.name) name = String(json.playlist.name);
    }

    const tracks: Track[] = rawTracks.map((item) => {
      const artists = item.artists as string | { name?: string }[] | undefined;
      const ar = item.ar as { name?: string }[] | undefined;
      const artist = artists
        ? typeof artists === 'string'
          ? artists
          : Array.isArray(artists)
            ? artists.map((a) => a.name).filter(Boolean).join(' / ')
            : '未知歌手'
        : ar
          ? ar.map((a) => a.name).filter(Boolean).join(' / ')
          : '未知歌手';

      const al = item.al as { name?: string; picUrl?: string } | undefined;
      const album = typeof item.album === 'string' ? item.album : al?.name || '';
      const cover = String(item.picUrl || al?.picUrl || '').replace(/^http:/, 'https:');
      return {
        id: item.id as string | number,
        name: String(item.name || '未知歌曲'),
        artist,
        album,
        cover,
        source: 'NetEase',
      };
    });

    return { name, tracks };
  }
}
