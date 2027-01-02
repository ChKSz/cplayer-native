import { nativeFetch } from './transport';
import type {
  AuthUser,
  PlaybackStateRecord,
  PlaylistDetail,
  PlaylistSummary,
  SyncStatusType,
  SyncTrack,
  Track,
} from '../types/music';

const DEFAULT_BASE_URL = 'https://sync.chksz.top/api/v1';
const TOKEN_KEY = 'cp_sync_token';
const MIRROR_KEY = 'cp_sync_mirror';
const BACKUP_APIS_KEY = 'cp_sync_backup_apis';

function normalizeBackupUrls(urls: unknown): string[] {
  if (!Array.isArray(urls)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of urls) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' || !parsed.host) continue;
    } catch {
      continue;
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

type PendingAdds = Record<string, { version: number; tracks: SyncTrack[] }>;
const emptyMirror = (): SyncMirror => ({ playlists: [], detail: {}, playbackState: null });

function isOfflineError(error: unknown): boolean {
  return (error as SyncError)?.offline === true;
}

// Bind cached data to this exact session, never to a display name or a shared guest key.
async function sessionKey(base: string, token: string) {
  if (!globalThis.crypto?.subtle) return '';
  const bytes = new TextEncoder().encode(JSON.stringify([base, token]));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export interface SyncMirror {
  playlists: PlaylistSummary[];
  detail: Record<string, PlaylistDetail>;
  playbackState: PlaybackStateRecord | null;
}

export interface SyncError extends Error {
  offline?: boolean;
  status?: number;
  payload?: unknown;
}

export type SyncHealth =
  | { online: true; latencyMs: number }
  | { online: false; reason: string };

// Probe only the displayed node, without credentials, failover or session changes.
export async function checkSyncHealth(baseUrl: string): Promise<SyncHealth> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  const start = performance.now();
  try {
    const res = await nativeFetch(`${baseUrl}/health`, {
      signal: controller.signal, redirect: 'error', cache: 'no-store', credentials: 'omit',
    });
    if (!res.ok) return { online: false, reason: `服务异常 (${res.status})` };
    const body = await res.json();
    if (body?.ok !== true || body.data?.status !== 'up') {
      return { online: false, reason: '响应异常' };
    }
    return { online: true, latencyMs: Math.round(performance.now() - start) };
  } catch (err) {
    if (controller.signal.aborted) return { online: false, reason: '连接超时' };
    return { online: false, reason: err instanceof SyntaxError ? '响应异常' : '无法连接' };
  } finally {
    clearTimeout(timer);
  }
}

export interface ConflictContext {
  local: PlaylistDetail;
  remote: PlaylistDetail;
}

export type ConflictResolution =
  | 'remote'
  | { name?: string; tracks?: SyncTrack[] }
  | null
  | undefined;

function now(): number {
  return Date.now();
}

export function shortId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export function validShortId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-z0-9]{6}$/.test(id);
}

function cleanName(value: unknown, fallback = '未命名歌单'): string {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, 60) : fallback;
}

export class CPSync extends EventTarget {
  public baseUrl: string;
  public backupBaseUrls: string[];
  public activeBaseUrl: string;
  public token: string;
  public user: AuthUser | null = null;
  public status: SyncStatusType = 'idle';
  public mirror = emptyMirror();
  private session = 0;
  private binding = '';
  private pending: PendingAdds = {};
  private replay: Promise<void> | null = null;
  private uploading = new Set<string>();
  private lastReconnect = 0;
  private readonly reconnect = () => {
    if (!this.pendingAddCount || this.replay || now() - this.lastReconnect < 15000) return;
    this.lastReconnect = now();
    void this.retryPendingAdds().catch(() => {});
  };
  public get pendingAddCount() {
    return Object.values(this.pending).reduce((total, p) => total + p.tracks.length, 0);
  }
  private playbackSyncTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: { baseUrl?: string; backupBaseUrls?: string[] } = {}) {
    super();
    this.baseUrl = (
      options.baseUrl ||
      localStorage.getItem('cp_sync_api') ||
      DEFAULT_BASE_URL
    ).replace(/\/+$/, '');
    this.backupBaseUrls = options.backupBaseUrls
      ? normalizeBackupUrls(options.backupBaseUrls)
      : this.loadBackupBaseUrls();
    this.activeBaseUrl = this.baseUrl;
    const storedBase = (localStorage.getItem('cp_sync_api') || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.token = this.baseUrl === storedBase ? localStorage.getItem(TOKEN_KEY) || '' : '';
    if (!this.token) this.mirror = this.loadMirror('');
  }

  private loadBackupBaseUrls(): string[] {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(BACKUP_APIS_KEY) || '[]');
      return normalizeBackupUrls(parsed);
    } catch {
      return [];
    }
  }

  public getBackupBaseUrls(): string[] {
    return [...this.backupBaseUrls];
  }

  public setBackupBaseUrls(urls: string[]): void {
    this.backupBaseUrls = normalizeBackupUrls(urls);
    if (this.activeBaseUrl !== this.baseUrl && !this.backupBaseUrls.includes(this.activeBaseUrl)) {
      this.activeBaseUrl = this.baseUrl;
    }
    try {
      localStorage.setItem(BACKUP_APIS_KEY, JSON.stringify(this.backupBaseUrls));
    } catch {
      // Ignore storage quota / availability errors
    }
  }

  public setBaseUrl(url: string): void {
    const clean = (url || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
    if (clean !== this.baseUrl) this.clearSession();
    this.baseUrl = clean;
    this.activeBaseUrl = clean;
    localStorage.setItem('cp_sync_api', clean);
  }

  private loadMirror(binding: string): SyncMirror {
    try {
      const data = JSON.parse(localStorage.getItem(MIRROR_KEY) || '{}');
      if (data.binding !== binding || data.base !== this.baseUrl) return emptyMirror();
      if (binding && (!data.user?.id || typeof data.user.username !== 'string')) return emptyMirror();
      const playlists: PlaylistSummary[] = (Array.isArray(data.playlists) ? data.playlists : []).filter(
        (p: PlaylistSummary) => validShortId(p?.id) && (binding || p.syncState === 'local'),
      );
      const detail: Record<string, PlaylistDetail> = {};
      if (data.detail && typeof data.detail === 'object') {
        for (const [id, value] of Object.entries(data.detail)) {
          const p = value as PlaylistDetail;
          if (validShortId(id) && p?.id === id && playlists.some(s => s.id === id) && Array.isArray(p.tracks)) {
            detail[id] = this.normalizePlaylistDetail(p);
          }
        }
      }
      if (binding) {
        this.user = { id: data.user.id, username: data.user.username };
        for (const id of Object.keys(detail)) {
          const item = data.pending?.[id];
          if (!Number.isSafeInteger(item?.version) || !Array.isArray(item.tracks)) continue;
          const tracks = CPSync.normalizeTracks(item.tracks);
          if (tracks.length) this.pending[id] = { version: item.version, tracks };
        }
      }
      return {
        playlists,
        detail,
        playbackState: this.normalizePlaybackState(data.playbackState),
      };
    } catch {
      return emptyMirror();
    }
  }

  private saveMirror(required = false): void {
    try {
      if (!this.token || (this.binding && this.user?.id)) {
        localStorage.setItem(MIRROR_KEY, JSON.stringify({
          ...this.mirror, binding: this.binding, base: this.baseUrl, pending: this.pending,
          user: this.user && { id: this.user.id, username: this.user.username },
        }));
      } else if (required) throw new Error('未绑定登录会话');
    } catch {
      if (required) throw new Error('无法保存离线收藏，请检查本地存储空间');
    }
    this.emit('mirror', this.mirror);
  }

  private setStatus(status: SyncStatusType, detail?: unknown): void {
    if (status === 'synced' && this.pendingAddCount) status = this.status === 'conflict' ? 'conflict' : 'offline';
    this.status = status;
    this.emit('status', { status, detail });
  }

  private emit(type: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  private headers(json = true): Record<string, string> {
    const h: Record<string, string> = {};
    if (json) h['Content-Type'] = 'application/json';
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }

  private async request<T = Record<string, unknown>>(
    path: string,
    options: Omit<RequestInit, 'body'> & { body?: unknown } = {},
  ): Promise<T> {
    const session = this.session;
    const jsonBody = options.body !== undefined && typeof options.body !== 'string';
    const init: RequestInit = {
      ...options,
      headers: {
        ...this.headers(jsonBody),
        ...((options.headers as Record<string, string>) || {}),
      },
      body: jsonBody ? JSON.stringify(options.body) : (options.body as string | undefined),
    };

    const candidates = Array.from(
      new Set([this.activeBaseUrl, this.baseUrl, ...this.backupBaseUrls].filter(Boolean)),
    );
    let lastOfflineError: SyncError | null = null;

    for (const base of candidates) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), path === '/auth/me' ? 4500 : 12000);
      try {
        const res = await nativeFetch(`${base}${path}`, { ...init, signal: controller.signal, redirect: 'error' });
        let payload: { ok?: boolean; error?: string; data?: T } | null = null;
        try {
          payload = await res.json();
        } catch {
          payload = null;
        }
        this.checkSession(session);
        if (!res.ok || !payload || payload.ok === false) {
          const err: SyncError = new Error(payload?.error || `请求失败 (${res.status})`);
          err.status = res.status;
          err.payload = payload;
          throw err;
        }
        if (this.activeBaseUrl !== base) this.activeBaseUrl = base;
        return payload.data as T;
      } catch (e) {
        this.checkSession(session);
        const err = e as SyncError;
        const businessError = (err.payload as { ok?: boolean } | null)?.ok === false;
        if (!err.status || (!businessError && [502, 503, 504].includes(err.status))) {
          lastOfflineError = err;
          continue;
        }
        const invalidSession = err.status === 401 && !path.startsWith('/auth/');
        if (this.token && (invalidSession || (path === '/auth/me' && [401, 403, 404].includes(err.status || 0)))) {
          this.clearSession();
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }

    this.checkSession(session);
    this.setStatus('offline', lastOfflineError);
    const netErr: SyncError = new Error('无法连接同步服务，请检查网络或稍后重试');
    netErr.offline = true;
    netErr.status = lastOfflineError?.status;
    throw netErr;
  }

  public async register(username: string, password: string, inviteCode?: string) {
    this.setStatus('syncing');
    const data = await this.request<{ token: string; user: AuthUser }>('/auth/register', {
      method: 'POST',
      body: { username, password, inviteCode: inviteCode || '' },
    });
    await this.applySession(data);
    await this.refreshAll();
    return data;
  }

  public async login(username: string, password: string) {
    this.setStatus('syncing');
    const data = await this.request<{ token: string; user: AuthUser }>('/auth/login', {
      method: 'POST',
      body: { username, password },
    });
    await this.applySession(data);
    await this.refreshAll();
    return data;
  }

  public async logout(): Promise<void> {
    if (this.token) void this.request('/auth/logout', { method: 'POST' }).catch(() => {});
    this.clearSession();
  }

  private checkSession(session: number) {
    if (session !== this.session) throw new Error('登录会话已切换');
  }

  private clearSession() {
    ++this.session;
    this.lastReconnect = 0;
    this.binding = '';
    this.pending = {};
    this.replay = null;
    this.uploading = new Set();
    if (typeof window !== 'undefined') window.removeEventListener?.('online', this.reconnect);
    if (this.playbackSyncTimer) clearTimeout(this.playbackSyncTimer);
    this.playbackSyncTimer = null;
    this.token = '';
    this.user = null;
    this.mirror = emptyMirror();
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(MIRROR_KEY);
    this.setStatus('idle');
    this.emit('auth', { user: null });
    this.emit('mirror', this.mirror);
  }

  private async applySession(data: { token: string; user: AuthUser }): Promise<void> {
    const session = this.session;
    const key = await sessionKey(this.baseUrl, data.token);
    this.checkSession(session);
    this.clearSession();
    this.binding = key;
    this.token = data.token;
    this.user = data.user;
    localStorage.setItem(TOKEN_KEY, this.token);
    if (typeof window !== 'undefined') window.addEventListener?.('online', this.reconnect);
    this.saveMirror();
    this.emit('auth', { user: this.user });
  }

  public async restoreSession(): Promise<AuthUser | null> {
    if (!this.token) return null;
    const session = this.session;
    let verified = false;
    try {
      const key = await sessionKey(this.baseUrl, this.token);
      this.checkSession(session);
      if (key && !this.binding) {
        this.binding = key;
        this.mirror = this.loadMirror(key);
      }
      if (typeof window !== 'undefined') window.addEventListener?.('online', this.reconnect);
      if (this.user) {
        this.emit('auth', { user: this.user });
        this.emit('mirror', this.mirror);
      }
      const data = await this.request<{ user: AuthUser }>('/auth/me', { method: 'GET' });
      this.checkSession(session);
      if (this.user && String(this.user.id) !== String(data.user.id)) {
        this.clearSession();
        return null;
      }
      verified = true;
      this.user = data.user;
      this.emit('auth', { user: this.user });
      this.saveMirror();
      await this.refreshAll();
      return this.user;
    } catch (e) {
      if (session !== this.session) return null;
      const status = (e as SyncError).status || 0;
      if (status === 401 || (!verified && [403, 404].includes(status))) {
        this.clearSession();
        return null;
      }
      if (isOfflineError(e) && this.user) {
        this.emit('auth', { user: this.user });
        this.emit('mirror', this.mirror);
        return this.user;
      }
      if (this.user) {
        this.setStatus('offline', e);
        return this.user;
      }
      this.user = null;
      this.mirror = emptyMirror();
      this.pending = {};
      this.binding = '';
      this.setStatus('offline', e);
      this.emit('auth', { user: null });
      this.emit('mirror', this.mirror);
      return null;
    }
  }

  public isLoggedIn(): boolean {
    return Boolean(this.token && this.user);
  }

  public async refreshAll(): Promise<PlaylistSummary[]> {
    if (!this.token) return this.mirror.playlists;
    const session = this.session;
    this.setStatus('syncing');
    const data = await this.request<{ playlists?: PlaylistSummary[] }>('/playlists', { method: 'GET' });
    if (!Array.isArray(data?.playlists)) throw new Error('云歌单列表格式错误');
    const remote = data.playlists.map((p) =>
      this.normalizePlaylistSummary({ ...p, syncState: 'cloud' }),
    );
    const localOnly = this.mirror.playlists.filter(p => p.syncState === 'local');
    this.mirror.playlists = [
      ...localOnly,
      ...remote.filter((r) => !localOnly.some((l) => String(l.id) === String(r.id))),
    ];
    for (const id of Object.keys(this.mirror.detail)) {
      if (!this.mirror.playlists.some(p => p.id === id)) {
        delete this.mirror.detail[id];
        delete this.pending[id]; // A deleted cloud list must never be recreated by replay.
      }
    }
    await this.refreshPlaybackState();
    this.checkSession(session);
    this.saveMirror();
    if (this.pendingAddCount) {
      // A failure to replay an addition must not discard a successfully verified mirror.
      try { await this.retryPendingAdds(); }
      catch (error) {
        this.checkSession(session);
        if (isOfflineError(error)) throw error;
        return this.mirror.playlists;
      }
    }
    this.checkSession(session);
    this.setStatus('synced');
    return this.mirror.playlists;
  }

  public async refreshPlaybackState(): Promise<PlaybackStateRecord | null> {
    if (!this.token) return this.mirror.playbackState || null;
    try {
      const data = await this.request<{ playbackState?: PlaybackStateRecord }>('/playback-state', {
        method: 'GET',
      });
      const remote = this.normalizePlaybackState(data.playbackState);
      const local = this.mirror.playbackState;
      if (remote && (!local || remote.updatedAt >= local.updatedAt)) {
        this.mirror.playbackState = remote;
        this.emit('playback', { state: remote, origin: 'remote' });
      }
      return this.mirror.playbackState || null;
    } catch (error) {
      const status = (error as SyncError).status;
      if (status === 404 || status === 405) return this.mirror.playbackState || null;
      throw error;
    }
  }

  public setPlaybackState(
    state: Partial<PlaybackStateRecord>,
    { remote = true }: { remote?: boolean } = {},
  ): PlaybackStateRecord | null {
    const normalized = this.normalizePlaybackState(state);
    if (!normalized) return null;
    this.mirror.playbackState = normalized;
    this.saveMirror();
    this.emit('playback', { state: normalized, origin: 'local' });
    if (remote && this.isLoggedIn()) this.queuePlaybackStateSync();
    return normalized;
  }

  private queuePlaybackStateSync(): void {
    if (this.playbackSyncTimer) clearTimeout(this.playbackSyncTimer);
    this.playbackSyncTimer = setTimeout(() => {
      this.playbackSyncTimer = null;
      this.flushPlaybackState().catch(() => {});
    }, 600);
  }

  public async flushPlaybackState(): Promise<PlaybackStateRecord | null> {
    const state = this.normalizePlaybackState(this.mirror.playbackState);
    if (!state || !this.isLoggedIn()) return state;
    const submittedAt = state.updatedAt;
    this.setStatus('syncing');
    try {
      const data = await this.request<{ playbackState?: PlaybackStateRecord }>('/playback-state', {
        method: 'PUT',
        body: state,
      });
      const remote = this.normalizePlaybackState(data.playbackState);
      if (remote && (this.mirror.playbackState?.updatedAt || 0) <= submittedAt) {
        this.mirror.playbackState = remote;
        this.saveMirror();
      }
      this.setStatus('synced');
      return remote || state;
    } catch (error) {
      const status = (error as SyncError).status;
      if (status === 404 || status === 405) {
        this.setStatus('synced');
        return state;
      }
      if (this.status !== 'offline') this.setStatus('conflict', error);
      throw error;
    }
  }

  private async readRemote(id: string): Promise<PlaylistDetail> {
    const data = await this.request<{ playlist: PlaylistDetail }>(
      `/playlists/${encodeURIComponent(id)}`,
      { method: 'GET' },
    );
    if (data?.playlist?.id !== id || !Array.isArray(data.playlist.tracks)) throw new Error('云歌单详情格式错误');
    return this.normalizePlaylistDetail({
      ...data.playlist,
      syncState: 'cloud',
      dirty: false,
    });
  }

  private cacheDetail(playlist: PlaylistDetail) {
    const pending = this.pending[playlist.id];
    if (pending) {
      const ids = new Set(playlist.tracks.map(t => String(t.id)));
      pending.tracks = pending.tracks.filter(t => !ids.has(String(t.id)));
      if (!pending.tracks.length) delete this.pending[playlist.id];
      else {
        const tracks = CPSync.mergeTracks(playlist.tracks, pending.tracks);
        playlist = { ...playlist, tracks, trackCount: tracks.length, syncState: 'dirty', dirty: true };
      }
    }
    this.mirror.detail[playlist.id] = playlist;
    this.upsertListSummary(playlist);
    this.saveMirror();
    return playlist;
  }

  public async fetchRemotePlaylist(id: string): Promise<PlaylistDetail> {
    const session = this.session;
    this.setStatus('syncing');
    const remote = await this.readRemote(id);
    this.checkSession(session);
    const playlist = this.cacheDetail(remote);
    this.setStatus('synced');
    return playlist;
  }

  public async fetchPublicPlaylist(id: string): Promise<PlaylistDetail> {
    const data = await this.request<{ playlist: PlaylistDetail }>(
      `/public/playlists/${encodeURIComponent(id)}`,
      { method: 'GET' },
    );
    return this.normalizePlaylistDetail({ ...data.playlist, syncState: 'public', dirty: false });
  }

  public async getPlaylist(id: string, force = false): Promise<PlaylistDetail> {
    const session = this.session;
    const cached = this.mirror.detail[id];
    const summary = this.mirror.playlists.find((p) => String(p.id) === String(id));
    if (cached && (summary?.syncState === 'local' || (!force && (this.status === 'offline' || summary?.version === cached.version)))) return cached;
    try { return await this.fetchRemotePlaylist(id); }
    catch (err) {
      this.checkSession(session);
      if (cached && isOfflineError(err)) return cached;
      throw err;
    }
  }

  public createLocalPlaylist(opts: {
    name: string;
    source?: string;
    sourceId?: string | null;
    tracks?: (Track | SyncTrack)[];
    id?: string;
  }): PlaylistDetail {
    const id = opts.id || shortId();
    const existing = this.mirror.detail[id];
    const playlist = this.normalizePlaylistDetail({
      ...existing,
      id,
      name: cleanName(opts.name),
      source: opts.source || 'custom',
      sourceId: opts.sourceId ?? null,
      tracks: CPSync.normalizeTracks(opts.tracks || []),
      version: existing?.version || 0,
      createdAt: existing?.createdAt || now(),
      updatedAt: now(),
      syncState: 'local',
      dirty: true,
    });
    this.mirror.detail[id] = playlist;
    this.upsertListSummary(playlist);
    this.saveMirror();
    return playlist;
  }

  public async createPlaylist(opts: {
    name: string;
    source?: string;
    sourceId?: string | null;
    tracks?: (Track | SyncTrack)[];
    id?: string;
  }): Promise<PlaylistDetail> {
    const id = opts.id || shortId();
    if (!this.isLoggedIn()) return this.createLocalPlaylist({ ...opts, id });
    this.setStatus('syncing');
    const body = {
      id,
      name: cleanName(opts.name),
      source: opts.source || 'custom',
      sourceId: opts.sourceId ?? null,
      tracks: CPSync.normalizeTracks(opts.tracks || []),
    };
    const data = await this.request<{ id?: string; version?: number }>('/playlists', {
      method: 'POST',
      body,
    });
    const cloudId = data.id || id;
    const playlist = this.normalizePlaylistDetail({
      ...body,
      id: cloudId,
      version: data.version || 1,
      syncState: 'cloud',
      dirty: false,
    });
    this.mirror.detail[playlist.id] = playlist;
    this.upsertListSummary(playlist);
    this.saveMirror();
    this.setStatus('synced');
    return playlist;
  }

  public async updatePlaylist(
    id: string,
    patch: { name?: string; tracks?: (Track | SyncTrack)[] },
    baseVersion: number,
    onConflict?: (ctx: ConflictContext) => Promise<ConflictResolution>,
  ): Promise<PlaylistDetail> {
    const current = this.mirror.detail[id];
    if (this.pending[id]) throw new Error('请先同步或取消暂存的收藏');
    const normalizedTracks = patch.tracks ? CPSync.normalizeTracks(patch.tracks) : current?.tracks || [];
    const local = this.normalizePlaylistDetail({
      ...current,
      ...patch,
      tracks: normalizedTracks,
      id,
    });

    if (current?.syncState === 'local') {
      local.syncState = 'local';
      local.dirty = true;
      local.updatedAt = now();
      this.mirror.detail[id] = local;
      this.upsertListSummary(local);
      this.saveMirror();
      return local;
    }

    this.setStatus('syncing');
    try {
      const body: Record<string, unknown> = { baseVersion };
      if (patch.name !== undefined) body.name = cleanName(patch.name);
      if (patch.tracks !== undefined) body.tracks = normalizedTracks;
      const data = await this.request<{ version: number }>(
        `/playlists/${encodeURIComponent(id)}`,
        { method: 'PUT', body },
      );
      const next = this.normalizePlaylistDetail({
        ...local,
        version: data.version,
        syncState: 'cloud',
        dirty: false,
      });
      this.mirror.detail[id] = next;
      this.upsertListSummary(next);
      this.saveMirror();
      this.setStatus('synced');
      return next;
    } catch (e) {
      if ((e as SyncError).status === 409) {
        this.setStatus('conflict', e);
        const remote = await this.fetchRemotePlaylist(id);
        if (typeof onConflict === 'function') {
          const resolved = await onConflict({ local, remote });
          if (resolved === 'remote') return remote;
          if (resolved && typeof resolved === 'object') {
            return this.updatePlaylist(id, resolved, remote.version);
          }
        }
      }
      throw e;
    }
  }

  public async deletePlaylist(id: string): Promise<void> {
    if (this.pending[id]) throw new Error('请先同步或取消暂存的收藏');
    const summary = this.mirror.playlists.find((p) => String(p.id) === String(id));
    if (summary && summary.syncState !== 'local') {
      this.setStatus('syncing');
      await this.request(`/playlists/${encodeURIComponent(id)}`, { method: 'DELETE' });
      this.setStatus('synced');
    }
    this.mirror.playlists = this.mirror.playlists.filter((p) => String(p.id) !== String(id));
    delete this.mirror.detail[id];
    if (String(this.mirror.playbackState?.playlistId || '') === String(id)) {
      this.mirror.playbackState = null;
    }
    this.saveMirror();
  }

  private changePending(detail: PlaylistDetail, tracks: SyncTrack[], pendingTracks: SyncTrack[]) {
    const id = detail.id;
    const before = this.pending;
    const mirror = this.mirror;
    this.pending = { ...before };
    if (pendingTracks.length) this.pending[id] = { version: before[id]?.version ?? detail.version, tracks: pendingTracks };
    else delete this.pending[id];
    const dirty = pendingTracks.length > 0;
    const next: PlaylistDetail = { ...detail, tracks, trackCount: tracks.length, dirty, syncState: dirty ? 'dirty' : 'cloud' };
    this.mirror = { ...mirror, playlists: [...mirror.playlists], detail: { ...mirror.detail, [id]: next } };
    this.upsertListSummary(next);
    try { this.saveMirror(true); }
    catch (error) { this.pending = before; this.mirror = mirror; throw error; }
    if (pendingTracks.length > 0) {
      this.setStatus('offline');
    } else if (this.status !== 'offline') {
      this.setStatus(this.pendingAddCount ? 'conflict' : 'synced');
    }
    return next;
  }

  public async resolvePendingConflict(id: string, action: 'merge' | 'discard'): Promise<void> {
    const session = this.session;
    const item = this.pending[id];
    if (!item) return;
    if (this.uploading.has(id)) throw new Error('正在同步收藏，请稍后重试');
    const locks = this.uploading;
    locks.add(id);
    try {
      if (action === 'discard') {
        const pendingIds = new Set(item.tracks.map(t => String(t.id)));
        delete this.pending[id];
        const cached = this.mirror.detail[id];
        if (cached) {
          const tracks = cached.tracks.filter(t => !pendingIds.has(String(t.id)));
          const rebuilt: PlaylistDetail = {
            ...cached,
            tracks,
            trackCount: tracks.length,
            dirty: false,
            syncState: 'cloud',
          };
          this.mirror.detail[id] = rebuilt;
          this.upsertListSummary(rebuilt);
        }
        this.saveMirror();
        if (!this.isLoggedIn()) {
          this.setStatus(this.pendingAddCount ? 'conflict' : 'synced');
          return;
        }
        try {
          const remote = await this.readRemote(id);
          this.checkSession(session);
          this.cacheDetail(remote);
          this.setStatus(this.pendingAddCount ? 'conflict' : 'synced');
        } catch (error) {
          this.checkSession(session);
          if (isOfflineError(error)) {
            this.setStatus('offline', error);
            return;
          }
          if ((error as SyncError).status === 404) {
            this.mirror.playlists = this.mirror.playlists.filter(p => String(p.id) !== String(id));
            delete this.mirror.detail[id];
            this.saveMirror();
          }
          this.setStatus(this.pendingAddCount ? 'conflict' : 'synced');
        }
        return;
      }

      this.setStatus('syncing');
      const remote = await this.readRemote(id);
      this.checkSession(session);
      const remoteIds = new Set(remote.tracks.map(t => String(t.id)));
      const remaining = item.tracks.filter(t => !remoteIds.has(String(t.id)));
      if (remaining.length > 0) {
        await this.request(`/playlists/${encodeURIComponent(id)}/tracks`, {
          method: 'POST',
          body: { tracks: remaining },
        });
        this.checkSession(session);
      }
      delete this.pending[id];
      const latest = remaining.length > 0 ? await this.readRemote(id) : remote;
      this.checkSession(session);
      this.cacheDetail(latest);
      this.setStatus(this.pendingAddCount ? 'conflict' : 'synced');
    } finally {
      locks.delete(id);
    }
  }

  public async resolveAllPendingConflicts(action: 'merge' | 'discard'): Promise<void> {
    const session = this.session;
    for (const id of Object.keys(this.pending)) {
      this.checkSession(session);
      await this.resolvePendingConflict(id, action);
    }
  }

  public retryPendingAdds(): Promise<void> {
    if (this.replay) return this.replay;
    if (!this.isLoggedIn() || !this.pendingAddCount) return Promise.resolve();
    const session = this.session;
    this.replay = this.replayOnce(session).catch(error => {
      if (session === this.session && !isOfflineError(error)) this.setStatus('conflict', error);
      throw error;
    }).finally(() => {
      if (session === this.session) this.replay = null;
    });
    return this.replay;
  }

  private async replayOnce(session: number) {
    const me = await this.request<{ user: AuthUser }>('/auth/me');
    this.checkSession(session);
    if (!me?.user?.id || String(me.user.id) !== String(this.user?.id)) {
      this.clearSession();
      throw new Error('登录会话不匹配，请重新登录');
    }
    for (const id of Object.keys(this.pending)) {
      this.checkSession(session);
      if (!this.pending[id] || this.uploading.has(id)) continue;
      const remote = await this.readRemote(id);
      this.checkSession(session);
      // A previous POST may have succeeded before the connection dropped.
      this.cacheDetail(remote);
      const item = this.pending[id];
      if (!item) continue;
      if (remote.version !== item.version) {
        this.setStatus('conflict');
        continue;
      }
      if (this.uploading.has(id)) continue;
      const locks = this.uploading;
      locks.add(id);
      try {
        // Append only; the server deduplicates by track ID. Never replay a whole playlist PUT.
        await this.request(`/playlists/${encodeURIComponent(id)}/tracks`, {
          method: 'POST', body: { tracks: item.tracks },
        });
        this.checkSession(session);
        await this.fetchRemotePlaylist(id);
      } finally { locks.delete(id); }
    }
    this.checkSession(session);
    this.setStatus(this.pendingAddCount ? 'conflict' : 'synced');
  }

  public async addTracks(id: string, tracks: (Track | SyncTrack)[]): Promise<{
    added?: number; total?: number; playlist: PlaylistDetail; queued?: boolean;
  }> {
    const session = this.session;
    let detail = await this.getPlaylist(id);
    this.checkSession(session);
    const clean = CPSync.normalizeTracks(tracks);
    if (detail.syncState === 'local') {
      const merged = CPSync.mergeTracks(detail.tracks || [], clean);
      const next = await this.updatePlaylist(id, { tracks: merged }, detail.version || 0);
      return { added: merged.length - (detail.tracks || []).length, total: merged.length, playlist: next };
    }

    let offlinePending = false;
    if (this.pending[id]) {
      try {
        await this.retryPendingAdds();
      } catch (error) {
        this.checkSession(session);
        if (isOfflineError(error)) {
          offlinePending = true;
        } else {
          throw error;
        }
      }
      this.checkSession(session);
      if (!offlinePending && this.pending[id]) {
        throw new Error('该歌单有冲突的暂存收藏，请先在账号页合并或放弃');
      }
      detail = this.mirror.detail[id] || (await this.getPlaylist(id));
      this.checkSession(session);
    }

    if (this.uploading.has(id)) throw new Error('正在同步收藏，请稍后重试');
    const merged = CPSync.mergeTracks(detail.tracks || [], clean);
    const additions = merged.slice(detail.tracks.length);
    if (!additions.length) return { added: 0, total: merged.length, playlist: detail, queued: false };

    if (offlinePending) {
      if (!this.isLoggedIn() || !this.binding || !validShortId(id) || !detail.version || !this.mirror.detail[id]) {
        const netErr: SyncError = new Error('无法连接同步服务，请检查网络或稍后重试');
        netErr.offline = true;
        throw netErr;
      }
      const current = this.mirror.detail[id];
      const all = CPSync.mergeTracks(current.tracks, additions);
      const pending = CPSync.mergeTracks(this.pending[id]?.tracks ?? [], all.slice(current.tracks.length));
      const playlist = this.changePending(current, all, pending);
      return { added: all.length - current.tracks.length, total: all.length, playlist, queued: true };
    }

    const locks = this.uploading;
    locks.add(id);
    try {
      let data: { added?: number; total?: number };
      this.setStatus('syncing');
      try {
        data = await this.request(`/playlists/${encodeURIComponent(id)}/tracks`,
          { method: 'POST', body: { tracks: additions } });
      } catch (error) {
        this.checkSession(session);
        if (!isOfflineError(error) || !this.isLoggedIn() || !this.binding || !validShortId(id) ||
            !detail.version || !this.mirror.detail[id]) throw error;
        const current = this.mirror.detail[id];
        const all = CPSync.mergeTracks(current.tracks, additions);
        const pending = CPSync.mergeTracks(this.pending[id]?.tracks ?? [], all.slice(current.tracks.length));
        const playlist = this.changePending(current, all, pending);
        return { added: all.length - current.tracks.length, total: all.length, playlist, queued: true };
      }
      this.checkSession(session);
      const remote = await this.fetchRemotePlaylist(id);
      this.setStatus('synced');
      return { ...data, playlist: remote };
    } finally {
      locks.delete(id);
    }
  }

  public async removeTrack(id: string, trackId: string | number) {
    const session = this.session;
    const detail = await this.getPlaylist(id);
    this.checkSession(session);
    if (this.uploading.has(id)) throw new Error('正在同步收藏，请稍后重试');
    const item = this.pending[id];
    if (item?.tracks.some(t => String(t.id) === String(trackId))) {
      const tracks = (detail.tracks || []).filter((t) => String(t.id) !== String(trackId));
      const next = this.changePending(detail, tracks, item.tracks.filter(t => String(t.id) !== String(trackId)));
      return { total: tracks.length, playlist: next };
    }
    if (detail.syncState === 'local') {
      const tracks = (detail.tracks || []).filter((t) => String(t.id) !== String(trackId));
      const next = await this.updatePlaylist(id, { tracks }, detail.version || 0);
      return { total: tracks.length, playlist: next };
    }
    if (this.pending[id]) {
      await this.retryPendingAdds();
      this.checkSession(session);
      if (this.pending[id]) {
        throw new Error('该歌单有冲突的暂存收藏，请先在账号页合并或放弃');
      }
    }
    if (this.uploading.has(id)) throw new Error('正在同步收藏，请稍后重试');
    const locks = this.uploading;
    locks.add(id);
    try {
      this.setStatus('syncing');
      const data = await this.request<{ total?: number }>(
        `/playlists/${encodeURIComponent(id)}/tracks/${encodeURIComponent(String(trackId))}`,
        { method: 'DELETE' },
      );
      this.checkSession(session);
      const remote = await this.fetchRemotePlaylist(id);
      this.setStatus('synced');
      return { ...data, playlist: remote };
    } finally {
      locks.delete(id);
    }
  }

  public async resolveShortLink(url: string): Promise<string> {
    const data = await this.request<{ playlistId: string }>(
      `/resolve_short_link?url=${encodeURIComponent(url)}`,
      { method: 'GET' },
    );
    return data.playlistId;
  }

  private normalizePlaylistSummary(p: Partial<PlaylistSummary> & { tracks?: SyncTrack[] }): PlaylistSummary {
    return {
      id: p.id || shortId(),
      name: cleanName(p.name),
      source: p.source || 'custom',
      sourceId: p.sourceId ?? null,
      version: p.version || 0,
      trackCount: p.trackCount ?? (p.tracks ? p.tracks.length : 0),
      updatedAt: p.updatedAt || now(),
      syncState: p.syncState || (p.dirty ? 'dirty' : 'cloud'),
      dirty: Boolean(p.dirty),
    };
  }

  private normalizePlaylistDetail(p: Partial<PlaylistDetail> & { created_at?: number }): PlaylistDetail {
    const tracks = CPSync.normalizeTracks(p.tracks || []);
    return {
      ...this.normalizePlaylistSummary({ ...p, tracks }),
      tracks,
      createdAt: p.createdAt || p.created_at || now(),
    };
  }

  private normalizePlaybackState(state: Partial<PlaybackStateRecord> | null | undefined): PlaybackStateRecord | null {
    if (!state || typeof state !== 'object') return null;
    const kind = state.kind && ['cloud', 'public', 'netease'].includes(state.kind) ? state.kind : null;
    if (!kind) return null;
    const pid = String(state.playlistId || '').toLowerCase();
    const playlistId = validShortId(pid) ? pid : null;
    const sourceId = state.sourceId == null ? null : String(state.sourceId).slice(0, 128);
    if ((kind === 'cloud' || kind === 'public') && !playlistId) return null;
    if (kind === 'netease' && !sourceId) return null;
    const rawIdx = Number(state.trackIndex);
    const trackIndex = Number.isFinite(rawIdx) ? Math.max(-1, Math.floor(rawIdx)) : -1;
    return {
      kind,
      playlistId,
      sourceId,
      trackIndex,
      trackId: state.trackId == null ? null : String(state.trackId).slice(0, 64),
      updatedAt: Number(state.updatedAt) || now(),
    };
  }

  private upsertListSummary(playlist: PlaylistDetail): void {
    const summary = this.normalizePlaylistSummary(playlist);
    const i = this.mirror.playlists.findIndex((p) => String(p.id) === String(summary.id));
    if (i >= 0) this.mirror.playlists.splice(i, 1, summary);
    else this.mirror.playlists.push(summary);
  }

  public static normalizeTracks(tracks: (Track | SyncTrack)[]): SyncTrack[] {
    return (Array.isArray(tracks) ? tracks : [])
      .filter((t) => t && t.id !== undefined)
      .map((t) => ({
        id: t.id,
        name: String(t.name || '未知歌曲'),
        artists: String('artists' in t && t.artists ? t.artists : ('artist' in t && t.artist ? t.artist : '未知歌手')),
        album: String(t.album || ''),
        picUrl: String('picUrl' in t && t.picUrl ? t.picUrl : ('cover' in t && t.cover ? t.cover : '')),
      }));
  }

  public static toPlayerTracks(tracks: (Track | SyncTrack)[]): Track[] {
    return (Array.isArray(tracks) ? tracks : []).map((t) => ({
      id: t.id,
      name: t.name || '未知歌曲',
      artist: ('artist' in t && t.artist) || ('artists' in t && t.artists) || '未知歌手',
      album: t.album || '',
      cover: ('cover' in t && t.cover) || ('picUrl' in t && t.picUrl) || '',
      source: 'Cloud',
    }));
  }

  public static mergeTracks(a: SyncTrack[], b: SyncTrack[]): SyncTrack[] {
    const map = new Map<string, SyncTrack>();
    [...(a || []), ...(b || [])].forEach((t) => {
      if (t && t.id !== undefined && !map.has(String(t.id))) {
        map.set(String(t.id), t);
      }
    });
    return Array.from(map.values());
  }
}
