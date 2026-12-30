import type { AudioStreamInfo } from '../types/music';

export interface CPlayerNativeMediaApi {
  isAvailable(): boolean;
  loadAndPlay(
    trackId: string,
    url: string,
    title: string,
    artist: string,
    album: string,
    coverUrl: string,
    startMs: number,
    cacheKey: string,
  ): void;
  setNextMediaItem?: (
    trackId: string,
    url: string,
    title: string,
    artist: string,
    album: string,
    coverUrl: string,
    cacheKey: string,
  ) => void;
  clearNextMediaItem?: () => void;
  setRepeatOne?: (enabled: boolean) => void;
  setSleepTimer?: (mode: string, durationMs: number) => void;
  getSleepTimerRemainingMs?: () => number;
  getAudioCacheBytes?: () => number;
  clearAudioCache?: () => boolean;
  isMeteredNetwork?: () => boolean;
  openExternalUrl?: (url: string) => boolean;
  downloadAndInstallApk?: (url: string, version: string) => boolean;
  cancelApkDownload?: () => boolean;
  installDownloadedApk?: () => boolean;
  play(): void;
  pause(): void;
  seekTo(ms: number): void;
  stop(): void;
}

export interface NativeMediaCallbacks {
  onState: (playing: boolean, buffering: boolean, positionMs: number, durationMs: number) => void;
  onEnded: () => void;
  onError: (message: string) => void;
  onRemoteCommand: (action: 'prev' | 'next') => void;
  onTrackTransition?: (mediaId: string) => void;
  onSleepTimerFired?: (mode: 'timed' | 'track') => void;
  onAudioInfo?: (infoJson: string) => void;
}

export interface NativeUpdateEventPayload {
  status: 'downloading' | 'ready' | 'permission_required' | 'installing' | 'cancelled' | 'error';
  downloadedBytes?: number;
  totalBytes?: number;
  percent?: number;
  message?: string;
}

declare global {
  interface Window {
    CPlayerNativeMedia?: CPlayerNativeMediaApi;
    __cplayerNativeBridge?: NativeMediaCallbacks;
    __cplayerUpdateBridge?: {
      onEvent?: (payloadJson: string) => void;
    };
  }
}

export function getNativeMediaApi(): CPlayerNativeMediaApi | null {
  if (typeof window === 'undefined') return null;
  const api = window.CPlayerNativeMedia;
  try {
    if (api && typeof api.isAvailable === 'function' && api.isAvailable()) {
      return api;
    }
  } catch {
    return null;
  }
  return null;
}

export function registerNativeMediaBridge(callbacks: NativeMediaCallbacks): () => void {
  if (typeof window === 'undefined') return () => {};
  window.__cplayerNativeBridge = callbacks;
  return () => {
    if (window.__cplayerNativeBridge === callbacks) {
      delete window.__cplayerNativeBridge;
    }
  };
}

function inferFormatFromMimeType(mimeType: string | null): string | null {
  if (!mimeType) return null;
  const lower = mimeType.toLowerCase();
  if (lower.includes('flac')) return 'FLAC';
  if (lower === 'audio/mpeg' || lower === 'audio/mp3') return 'MP3';
  if (lower === 'audio/mp4a-latm' || lower === 'audio/aac') return 'AAC';
  if (lower === 'audio/mp4') return 'M4A';
  if (lower.includes('alac')) return 'ALAC';
  if (lower.includes('opus')) return 'OPUS';
  if (lower.includes('vorbis') || lower.includes('ogg')) return 'OGG';
  if (lower.includes('wav')) return 'WAV';
  if (lower === 'audio/raw') return 'PCM';
  return null;
}

function positiveIntOrNull(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return Math.round(value);
}

export function parseNativeAudioInfo(json: string): AudioStreamInfo | null {
  if (!json || typeof json !== 'string') return null;
  try {
    const raw = JSON.parse(json) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

    const mimeCandidate =
      typeof raw.mimeType === 'string' && raw.mimeType.trim()
        ? raw.mimeType.trim()
        : typeof raw.sampleMimeType === 'string' && raw.sampleMimeType.trim()
          ? raw.sampleMimeType.trim()
          : null;
    const formatCandidate =
      typeof raw.format === 'string' && raw.format.trim()
        ? raw.format.trim().toUpperCase()
        : inferFormatFromMimeType(mimeCandidate);

    const info: AudioStreamInfo = {
      format: formatCandidate,
      mimeType: mimeCandidate,
      sampleRate: positiveIntOrNull(raw.sampleRate),
      bitDepth: positiveIntOrNull(raw.bitDepth),
      channelCount: positiveIntOrNull(raw.channelCount),
      bitrate: positiveIntOrNull(raw.bitrate),
      fileSize: positiveIntOrNull(raw.fileSize),
    };

    const hasAnyValue = Object.values(info).some((v) => v !== null && v !== undefined);
    return hasAnyValue ? info : null;
  } catch {
    return null;
  }
}
