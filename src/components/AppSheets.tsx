import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  APP_VERSION,
  isNativeApkUpdateSupported,
} from '../services/appUpdater';
import {
  clearListeningHistory,
  listeningHistory,
  orderPlaylists,
  pinnedPlaylists,
  playlistOrder,
  recentPlaylists,
  removeFromListeningHistory,
  savePins,
  savePlaylistOrder,
  sortPlaylistsRecentFirst,
  subscribeHistory,
} from '../services/listeningHistory';
import { compressImageFile } from '../stores/appearance';
import {
  cpSync,
  musicService,
  usePlayerStore,
  type LyricFontSize,
  type SleepTimerMode,
} from '../stores/usePlayerStore';
import { TrackCover } from './TrackCover';
import {
  QUALITY_OPTIONS,
  QQ_QUALITY_OPTIONS,
  SOURCE_META,
  songSourceOf,
  type MusicSource,
} from '../types/music';
import { AppearanceSettings } from './AppearanceSettings';
import {
  BATCH_ADD_DONE_EVENT,
  PLAYLIST_ORDER_EVENT,
  getBatchSourceCloudId,
  getTrackActionOpenedFromHistory,
  resetTrackActionContext,
} from './PlaylistPage';
import {
  IconCheck,
  IconClose,
  IconDownload,
  IconHeart,
  IconPlus,
  IconRefresh,
  IconSettings,
  IconSwap,
  IconTrash,
} from './Icons';

export function SheetContentRenderer({
  onRequestExpand,
}: {
  onRequestExpand?: () => void;
}) {
  const activeSheet = usePlayerStore((s) => s.activeSheet);

  switch (activeSheet) {
    case 'queue':
      return <QueueSheetBody />;
    case 'quality':
      return <QualitySheetBody />;
    case 'account':
      return <AccountSheetBody />;
    case 'settings':
      return <SettingsSheetBody onRequestExpand={onRequestExpand} />;
    case 'importPlaylist':
      return <ImportPlaylistSheetBody />;
    case 'createPlaylist':
      return <CreatePlaylistSheetBody />;
    case 'playlistManage':
      return <PlaylistManageSheetBody />;
    case 'trackAction':
      return <TrackActionSheetBody />;
    case 'addToPlaylist':
      return <AddToPlaylistSheetBody />;
    case 'batchAdd':
      return <BatchAddSheetBody />;
    case 'confirmClearHistory':
      return <ConfirmClearHistorySheetBody />;
    case 'appUpdate':
      return <AppUpdateSheetBody />;
    default:
      return null;
  }
}

export function useSheetHeaderMeta(): { title: string; subtitle: string } {
  const activeSheet = usePlayerStore((s) => s.activeSheet);
  const playMode = usePlayerStore((s) => s.playMode);
  const queueLen = usePlayerStore((s) => s.queue.length);
  const user = usePlayerStore((s) => s.user);
  const sheetTrackTarget = usePlayerStore((s) => s.sheetTrackTarget);
  const activePlaylistName = usePlayerStore((s) => s.activePlaylistName);

  switch (activeSheet) {
    case 'queue':
      return {
        title: '当前播放队列',
        subtitle:
          playMode === 'random'
            ? `${queueLen} 首 · 随机打乱队列`
            : `${queueLen} 首`,
      };
    case 'quality':
      return {
        title: '音质选择',
        subtitle: '各音源与网络独立保存，实际音质以歌曲和权限为准',
      };
    case 'account':
      return {
        title: user ? '账号与云同步' : '登录账号',
        subtitle: 'CPlayerSync 账号与歌单镜像',
      };
    case 'settings':
      return {
        title: '应用设置',
        subtitle: '播放、音质、歌词、网络缓存与更新',
      };
    case 'importPlaylist':
      return {
        title: '导入歌单',
        subtitle: '先预览，再选择是否存为云歌单',
      };
    case 'createPlaylist':
      return {
        title: '新建云歌单',
        subtitle: '自动同步至云端',
      };
    case 'playlistManage':
      return {
        title: '歌单管理',
        subtitle: activePlaylistName || '云歌单设置',
      };
    case 'trackAction':
      return {
        title: sheetTrackTarget?.name || '歌曲操作',
        subtitle: sheetTrackTarget?.artist || '',
      };
    case 'addToPlaylist':
      return {
        title: '收藏到云歌单',
        subtitle: sheetTrackTarget
          ? `${sheetTrackTarget.name} · ${sheetTrackTarget.artist}`
          : '选择或新建云歌单',
      };
    case 'batchAdd':
      return {
        title: '批量添加到歌单',
        subtitle: '选择目标云歌单',
      };
    case 'confirmClearHistory':
      return {
        title: '清空最近播放',
        subtitle: '仅清除本机记录',
      };
    case 'appUpdate':
      return {
        title: '发现新版本',
        subtitle: `当前 v${APP_VERSION} · 支持应用内下载安装`,
      };
    default:
      return { title: '', subtitle: '' };
  }
}

function QueueSheetBody() {
  const queue = usePlayerStore((s) => s.queue);
  const playMode = usePlayerStore((s) => s.playMode);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playQueueIndex = usePlayerStore((s) => s.playQueueIndex);
  const reshuffleQueue = usePlayerStore((s) => s.reshuffleQueue);
  const reorderQueueTrack = usePlayerStore((s) => s.reorderQueueTrack);
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue);
  const clearQueue = usePlayerStore((s) => s.clearQueue);
  const closeSheet = usePlayerStore((s) => s.closeSheet);

  const listRef = useRef<HTMLDivElement | null>(null);
  const activeRowRef = useRef<HTMLDivElement | null>(null);

  const activeIdx =
    currentIndex >= 0 && currentIndex < queue.length
      ? currentIndex
      : currentTrack
        ? queue.findIndex((t) => String(t.id) === String(currentTrack.id))
        : -1;

  useEffect(() => {
    if (activeIdx < 0) return;
    const timer = setTimeout(() => {
      const row = activeRowRef.current;
      const scroller = listRef.current?.parentElement;
      if (!row || !scroller) return;
      const targetTop = row.offsetTop - scroller.clientHeight * 0.22;
      scroller.scrollTo({
        top: Math.max(0, targetTop),
        behavior: 'auto',
      });
    }, 60);
    return () => clearTimeout(timer);
  }, [activeIdx, queue.length]);

  if (!queue.length) {
    return (
      <div className="empty-box">
        <span>播放队列为空</span>
        <span style={{ fontSize: 12, opacity: 0.65 }}>去歌单或搜索页点选歌曲即可加入队列</span>
      </div>
    );
  }

  return (
    <div ref={listRef} style={{ position: 'relative', paddingBottom: 140 }}>
      <div className="queue-toolbar">
        <span style={{ fontSize: 12, color: 'var(--ink-2)' }}>
          {playMode === 'random' ? '随机排序队列' : playMode === 'single' ? '单曲循环' : '顺序循环'}
        </span>
        <div style={{ display: 'flex', gap: 8 }}>
          {playMode === 'random' && queue.length > 1 && (
            <button
              type="button"
              className="pill-btn tap"
              style={{ height: 28, padding: '0 10px', fontSize: 11.5 }}
              onClick={() => reshuffleQueue()}
            >
              重新洗牌
            </button>
          )}
          <button
            type="button"
            className="pill-btn tap"
            style={{ height: 28, padding: '0 10px', fontSize: 11.5 }}
            onClick={() => {
              clearQueue();
              closeSheet();
            }}
          >
            <IconTrash size={12} />
            <span>清空</span>
          </button>
        </div>
      </div>

      {queue.map((track, idx) => {
        const isCur =
          idx === activeIdx ||
          (currentTrack !== null && String(currentTrack.id) === String(track.id));
        const src = songSourceOf(track.id);
        return (
          <div
            key={`${track.id}-${idx}`}
            ref={isCur ? activeRowRef : null}
            className={`track-row tap-soft ${isCur ? 'playing' : ''}`}
            onClick={() => {
              void playQueueIndex(idx);
              closeSheet();
            }}
          >
            <div className="track-thumb">
              <TrackCover track={track} />
              {isCur && (
                <div className={`eq-overlay ${isPlaying ? '' : 'paused'}`}>
                  <span className="eq-bar" />
                  <span className="eq-bar" />
                  <span className="eq-bar" />
                </div>
              )}
            </div>
            <div className="track-info">
              <div className="track-name">
                <span className={`src-tag ${src}`}>{src.toUpperCase()}</span>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{track.name}</span>
              </div>
              <div className="track-sub">{track.artist}</div>
            </div>
            <div className="queue-row-actions">
              {queue.length > 1 && (
                <>
                  <button
                    type="button"
                    className="queue-move-btn tap"
                    disabled={idx === 0}
                    aria-label={`上移 ${track.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      reorderQueueTrack(idx, idx - 1);
                    }}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="queue-move-btn tap"
                    disabled={idx === queue.length - 1}
                    aria-label={`下移 ${track.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      reorderQueueTrack(idx, idx + 1);
                    }}
                  >
                    ↓
                  </button>
                </>
              )}
              <button
                type="button"
                className="icon-btn ghost tap"
                style={{ width: 28, height: 28 }}
                aria-label={`移除 ${track.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  removeFromQueue(idx);
                }}
              >
                <IconClose size={14} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function QualitySheetBody() {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const currentSongData = usePlayerStore((s) => s.currentSongData);
  const audioInfo = usePlayerStore((s) => s.audioInfo);
  const current = usePlayerStore((s) =>
    s.currentTrack ? songSourceOf(s.currentTrack.id) : s.searchSource,
  );
  const isMeteredNetwork = usePlayerStore((s) => s.isMeteredNetwork);
  const mobileQualityLimit = usePlayerStore((s) => s.mobileQualityLimit);
  const setQuality = usePlayerStore((s) => s.setQuality);
  const setMobileQuality = usePlayerStore((s) => s.setMobileQuality);
  const setPreference = usePlayerStore((s) => s.setPreference);

  const [source, setSource] = useState<MusicSource>(current);
  const [netMode, setNetMode] = useState<'wifi' | 'mobile'>(() =>
    isMeteredNetwork && mobileQualityLimit ? 'mobile' : 'wifi',
  );
  const quality = usePlayerStore((s) =>
    netMode === 'mobile' ? s.mobileQualities[source] : s.qualities[source],
  );
  const sources: MusicSource[] = ['wy', 'qq', 'kg'];

  const curTrackSource = currentTrack ? songSourceOf(currentTrack.id) : null;
  const sourceLabel =
    curTrackSource === 'qq'
      ? currentSongData?.qqNative
        ? 'QQ 音乐 (SVIP)'
        : 'QQ 音乐'
      : curTrackSource
        ? SOURCE_META[curTrackSource].name
        : null;

  const formatLabel = audioInfo?.format ? audioInfo.format : '以解码流为准';
  const sampleRateLabel = audioInfo?.sampleRate
    ? `${(audioInfo.sampleRate / 1000).toFixed(audioInfo.sampleRate % 1000 === 0 ? 0 : 1)} kHz`
    : '播放后由设备返回';
  const bitDepthLabel = audioInfo?.bitDepth ? `${audioInfo.bitDepth} bit` : '播放后由设备返回';
  const bitrateLabel = audioInfo?.bitrate
    ? `${Math.round(audioInfo.bitrate / 1000)} kbps`
    : '未返回';
  const fileSizeLabel = audioInfo?.fileSize
    ? `${(audioInfo.fileSize / 1024 / 1024).toFixed(2)} MB`
    : null;

  return (
    <div>
      {currentTrack && (
        <div className="audio-info-card">
          <div className="audio-info-head">
            <span>实际音频信息</span>
            <span className="audio-info-track">{currentTrack.name}</span>
          </div>
          <div className="audio-info-grid">
            <div className="audio-info-item">
              <span>音源</span>
              <strong>{sourceLabel}</strong>
            </div>
            <div className="audio-info-item">
              <span>音频格式</span>
              <strong>{formatLabel}</strong>
            </div>
            <div className="audio-info-item">
              <span>采样率</span>
              <strong>{sampleRateLabel}</strong>
            </div>
            <div className="audio-info-item">
              <span>位深</span>
              <strong>{bitDepthLabel}</strong>
            </div>
            <div className="audio-info-item">
              <span>码率</span>
              <strong>{bitrateLabel}</strong>
            </div>
            {fileSizeLabel && (
              <div className="audio-info-item">
                <span>文件大小</span>
                <strong>{fileSizeLabel}</strong>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="seg-3" role="group" aria-label="配置音源" style={{ marginBottom: 8 }}>
        <div
          className="seg-3-thumb"
          style={{ transform: `translate3d(${sources.indexOf(source) * 100}%,0,0)` }}
        />
        {sources.map((src) => (
          <button
            type="button"
            key={src}
            aria-pressed={source === src}
            className={`seg-3-opt ${source === src ? 'active' : ''}`}
            onClick={() => setSource(src)}
          >
            {SOURCE_META[src].name}
          </button>
        ))}
      </div>

      <div className="seg-2" role="group" aria-label="网络环境" style={{ marginBottom: 10 }}>
        <div
          className="seg-2-thumb"
          style={{ transform: `translate3d(${netMode === 'mobile' ? 100 : 0}%,0,0)` }}
        />
        <button
          type="button"
          aria-pressed={netMode === 'wifi'}
          className={`seg-2-opt ${netMode === 'wifi' ? 'active' : ''}`}
          onClick={() => setNetMode('wifi')}
        >
          Wi-Fi 音质{!isMeteredNetwork ? ' · 当前' : ''}
        </button>
        <button
          type="button"
          aria-pressed={netMode === 'mobile'}
          className={`seg-2-opt ${netMode === 'mobile' ? 'active' : ''}`}
          onClick={() => setNetMode('mobile')}
        >
          移动网络{isMeteredNetwork ? ' · 当前' : ''}
        </button>
      </div>

      {netMode === 'mobile' && !mobileQualityLimit && (
        <div className="notice-banner" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <span>移动网络独立音质尚未开启，当前蜂窝网络仍沿用 Wi-Fi 音质</span>
          <button
            type="button"
            className="pill-btn tap"
            style={{ height: 26, padding: '0 10px', fontSize: 11.5, flexShrink: 0 }}
            onClick={() => setPreference('mobileQualityLimit', true)}
          >
            立即开启
          </button>
        </div>
      )}

      {netMode === 'wifi' && isMeteredNetwork && mobileQualityLimit && (
        <div className="notice-banner">
          当前处于移动网络，实际播放将优先应用「移动网络」档位设置
        </div>
      )}

      <div role="radiogroup" aria-label="音质选择">
        {(source === 'wy' ? QUALITY_OPTIONS : QQ_QUALITY_OPTIONS).map((q) => {
          const selected = q.level === quality;
          return (
            <button
              key={q.level}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`sheet-card tap-soft ${selected ? 'selected' : ''}`}
              style={{ width: '100%', textAlign: 'left', color: 'var(--ink)' }}
              onClick={() =>
                void (netMode === 'mobile'
                  ? setMobileQuality(q.level, source)
                  : setQuality(q.level, source))
              }
            >
              <div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>
                  {q.name}
                  <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--ink-2)', fontWeight: 500 }}>
                    {q.format}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--ink-2)', marginTop: 2 }}>
                  {q.spec} · {q.hint}
                </div>
              </div>
              {selected && <IconCheck size={18} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function AccountSheetBody() {
  const user = usePlayerStore((s) => s.user);
  const cloudPlaylists = usePlayerStore((s) => s.cloudPlaylists);
  const syncStatus = usePlayerStore((s) => s.syncStatus);
  const pending = usePlayerStore((s) => s.pendingAddCount);
  const activeSyncUrl = usePlayerStore((s) => s.activeSyncUrl);
  const musicApiError = usePlayerStore((s) => s.musicApiError);
  const login = usePlayerStore((s) => s.login);
  const register = usePlayerStore((s) => s.register);
  const logout = usePlayerStore((s) => s.logout);
  const refreshCloudPlaylists = usePlayerStore((s) => s.refreshCloudPlaylists);
  const resolveSyncConflict = usePlayerStore((s) => s.resolveSyncConflict);
  const openSheet = usePlayerStore((s) => s.openSheet);
  const showToast = usePlayerStore((s) => s.showToast);

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [resolving, setResolving] = useState(false);

  const isFailoverNode = Boolean(activeSyncUrl && activeSyncUrl !== cpSync.baseUrl);
  const hasConflictOrPending = pending > 0 || syncStatus === 'conflict';

  const submitAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      showToast('请输入用户名和密码');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        await login(username, password);
      } else {
        await register(username, password, inviteCode);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '认证失败');
    } finally {
      setBusy(false);
    }
  };

  const onSyncNow = async () => {
    setSyncing(true);
    try {
      await refreshCloudPlaylists();
    } finally {
      setSyncing(false);
    }
  };

  const onResolveConflict = async (action: 'merge' | 'discard') => {
    if (resolving) return;
    setResolving(true);
    try {
      await resolveSyncConflict(action);
    } finally {
      setResolving(false);
    }
  };

  const accountSubtitle =
    syncStatus === 'conflict'
      ? `同步冲突 · ${pending} 首待处理`
      : pending > 0
        ? `${pending} 首待同步`
        : syncStatus === 'offline'
          ? `同步服务离线 · ${cloudPlaylists.length} 个本地镜像歌单`
          : `已同步 ${cloudPlaylists.length} 个云歌单`;

  return (
    <div className="form-stack" style={{ gap: 12, paddingBottom: 18 }}>
      {user ? (
        <div className="miuix-card">
          <div className="account-card-head">
            <div className="avatar-badge">
              {user.username.slice(0, 1).toUpperCase()}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 15.5, fontWeight: 700, color: 'var(--ink)' }}>
                {user.username}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-2)', marginTop: 2 }}>
                {accountSubtitle}
              </div>
            </div>
            <button
              type="button"
              className="pill-btn tap"
              disabled={syncing || resolving}
              onClick={() => void onSyncNow()}
            >
              {syncing ? '同步中...' : hasConflictOrPending ? '重试同步' : '同步歌单'}
            </button>
          </div>

          {isFailoverNode && (
            <div className="info-panel" style={{ padding: '8px 12px' }}>
              <div className="info-row" style={{ fontSize: 11.5 }}>
                <span>同步备用节点已接管</span>
                <strong style={{ wordBreak: 'break-all' }}>{activeSyncUrl}</strong>
              </div>
            </div>
          )}

          {syncStatus === 'offline' && (
            <div className="notice-banner" style={{ marginBottom: 0 }}>
              同步服务暂不可达，已切换至本地镜像（不影响音乐播放音源）。
            </div>
          )}

          {hasConflictOrPending && (
            <div className="notice-banner" style={{ marginBottom: 0 }}>
              <div>
                {syncStatus === 'conflict'
                  ? '云歌单存在远端变动，已保留本机暂存添加。可合并到云端或放弃暂存。'
                  : `已有 ${pending} 首暂存在本机，联网后将自动重试，也可立即手动处理。`}
              </div>
              <div className="conflict-actions">
                <button
                  type="button"
                  className="primary-btn tap"
                  style={{ flex: 1, height: 34, fontSize: 12.5 }}
                  disabled={resolving || syncing}
                  onClick={() => void onResolveConflict('merge')}
                >
                  {resolving ? '处理中...' : '合并到云端'}
                </button>
                <button
                  type="button"
                  className="danger-btn tap"
                  style={{ flex: 1, height: 34, fontSize: 12.5 }}
                  disabled={resolving || syncing}
                  onClick={() => void onResolveConflict('discard')}
                >
                  放弃暂存
                </button>
              </div>
            </div>
          )}

          {musicApiError && (
            <div className="info-panel" style={{ padding: '9px 12px', borderColor: 'rgba(248, 113, 113, 0.28)' }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#fca5a5' }}>
                音乐音源 API 异常（与同步服务独立）
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-2)', lineHeight: 1.4 }}>
                {musicApiError}
              </div>
            </div>
          )}

          <button
            type="button"
            className="secondary-btn tap"
            style={{ width: '100%', height: 36, fontSize: 13 }}
            onClick={() => void logout()}
          >
            退出登录
          </button>
        </div>
      ) : (
        <form className="miuix-card form-stack" onSubmit={submitAuth}>
          <div className="source-segment" style={{ gridTemplateColumns: 'repeat(2, 1fr)', marginBottom: 4 }}>
            <div
              className="source-thumb"
              style={{
                width: 'calc((100% - 6px) / 2)',
                transform: `translate3d(${mode === 'login' ? 0 : 100}%, 0, 0)`,
              }}
            />
            <button
              type="button"
              className={`source-opt ${mode === 'login' ? 'active' : ''}`}
              onClick={() => setMode('login')}
            >
              登录
            </button>
            <button
              type="button"
              className={`source-opt ${mode === 'register' ? 'active' : ''}`}
              onClick={() => setMode('register')}
            >
              注册
            </button>
          </div>

          <input
            className="field"
            type="text"
            placeholder="用户名"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
          />
          <input
            className="field"
            type="password"
            placeholder="密码"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          />
          {mode === 'register' && (
            <input
              className="field"
              type="text"
              placeholder="邀请码（如有）"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
            />
          )}

          {musicApiError && (
            <div style={{ fontSize: 11.5, color: '#fca5a5', lineHeight: 1.4 }}>
              音乐音源 API 异常：{musicApiError}
            </div>
          )}

          <button type="submit" className="primary-btn tap" disabled={busy}>
            {busy ? <span className="spinner dark" /> : mode === 'login' ? '登录并同步' : '注册并登录'}
          </button>
        </form>
      )}

      <button
        type="button"
        className="miuix-card tap-soft"
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', textAlign: 'left' }}
        onClick={() => openSheet('settings')}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <IconSettings size={18} />
          <div className="pref-text">
            <span className="pref-title">应用设置</span>
            <span className="pref-sub">睡眠定时、音质保护、网络节点、边听边存与检查更新</span>
          </div>
        </div>
        <span style={{ fontSize: 13, color: 'var(--ink-2)' }}>→</span>
      </button>
    </div>
  );
}

const SLEEP_OPTIONS: { mode: SleepTimerMode; label: string }[] = [
  { mode: 'off', label: '关闭' },
  { mode: '15', label: '15分' },
  { mode: '30', label: '30分' },
  { mode: '60', label: '60分' },
  { mode: 'track', label: '播完本首' },
];

const LYRIC_SIZE_OPTIONS: { value: LyricFontSize; label: string }[] = [
  { value: 'sm', label: '小' },
  { value: 'md', label: '标准' },
  { value: 'lg', label: '大' },
];

const SETTINGS_CATEGORIES = [
  { id: 'playback', label: '播放与音质' },
  { id: 'lyrics', label: '歌词与视效' },
  { id: 'storage', label: '网络与缓存' },
  { id: 'about', label: '关于与更新' },
] as const;

function formatCountdown(endsAt: number | null): string {
  if (!endsAt) return '';
  const rem = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
  const m = Math.floor(rem / 60);
  const s = rem % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ToggleRow({
  title,
  subtitle,
  checked,
  onChange,
}: {
  title: string;
  subtitle: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className="pref-row tap-soft"
      onClick={() => onChange(!checked)}
    >
      <div className="pref-text">
        <span className="pref-title">{title}</span>
        <span className="pref-sub">{subtitle}</span>
      </div>
      <span className={`toggle-switch ${checked ? 'on' : ''}`}>
        <span className="toggle-thumb" />
      </span>
    </button>
  );
}

function SettingsSheetBody({ onRequestExpand }: { onRequestExpand?: () => void }) {
  const qualities = usePlayerStore((s) => s.qualities);
  const isMeteredNetwork = usePlayerStore((s) => s.isMeteredNetwork);
  const mobileQualityLimit = usePlayerStore((s) => s.mobileQualityLimit);
  const preloadNextEnabled = usePlayerStore((s) => s.preloadNextEnabled);
  const autoSkipFailed = usePlayerStore((s) => s.autoSkipFailed);

  const showVerbatim = usePlayerStore((s) => s.showVerbatim);
  const showTranslation = usePlayerStore((s) => s.showTranslation);
  const showRomaji = usePlayerStore((s) => s.showRomaji);
  const lyricFontSize = usePlayerStore((s) => s.lyricFontSize);

  const sleepTimerMode = usePlayerStore((s) => s.sleepTimerMode);
  const sleepTimerEndsAt = usePlayerStore((s) => s.sleepTimerEndsAt);

  const activeSyncUrl = usePlayerStore((s) => s.activeSyncUrl);
  const backupSyncUrls = usePlayerStore((s) => s.backupSyncUrls);
  const setBackupSyncUrls = usePlayerStore((s) => s.setBackupSyncUrls);

  const openSheet = usePlayerStore((s) => s.openSheet);
  const setPreference = usePlayerStore((s) => s.setPreference);
  const setLyricFontSize = usePlayerStore((s) => s.setLyricFontSize);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);
  const getCacheSummary = usePlayerStore((s) => s.getCacheSummary);
  const clearAudioCache = usePlayerStore((s) => s.clearAudioCache);
  const clearMetadataCache = usePlayerStore((s) => s.clearMetadataCache);
  const updateEndpoints = usePlayerStore((s) => s.updateEndpoints);
  const showToast = usePlayerStore((s) => s.showToast);
  const updateInfo = usePlayerStore((s) => s.updateInfo);
  const checkingUpdate = usePlayerStore((s) => s.checkingUpdate);
  const updateCheckError = usePlayerStore((s) => s.updateCheckError);
  const checkForUpdates = usePlayerStore((s) => s.checkForUpdates);

  const [activeCat, setActiveCat] = useState<(typeof SETTINGS_CATEGORIES)[number]['id']>('playback');
  const [, setClockTick] = useState(0);
  const [cacheStats, setCacheStats] = useState({ audioBytes: 0, playlistCount: 0, lyricCount: 0 });
  const [backupText, setBackupText] = useState(() => backupSyncUrls.join('\n'));

  // Hidden Easter Egg: tap version footer 5 times to unlock developer endpoints
  const [eggClicks, setEggClicks] = useState(0);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [apiBase, setApiBase] = useState(musicService.baseUrl);
  const [syncApi, setSyncApi] = useState(cpSync.baseUrl);

  const playbackRef = useRef<HTMLDivElement | null>(null);
  const lyricsRef = useRef<HTMLDivElement | null>(null);
  const storageRef = useRef<HTMLDivElement | null>(null);
  const aboutRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setBackupText(backupSyncUrls.join('\n'));
  }, [backupSyncUrls]);

  const refreshCacheSummary = useCallback(() => {
    void getCacheSummary().then((summary) => setCacheStats(summary));
  }, [getCacheSummary]);

  useEffect(() => {
    refreshCacheSummary();
  }, [refreshCacheSummary]);

  useEffect(() => {
    if (!sleepTimerEndsAt) return;
    const id = setInterval(() => setClockTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [sleepTimerEndsAt]);

  const jumpToCategory = (id: (typeof SETTINGS_CATEGORIES)[number]['id']) => {
    setActiveCat(id);
    const map = {
      playback: playbackRef.current,
      lyrics: lyricsRef.current,
      storage: storageRef.current,
      about: aboutRef.current,
    };
    map[id]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const onCheckUpdate = async () => {
    const res = await checkForUpdates({ silent: false });
    if (!res) {
      const err = usePlayerStore.getState().updateCheckError;
      if (err) showToast(err);
    }
  };

  const onVersionTap = () => {
    if (showAdvanced) return;
    const next = eggClicks + 1;
    setEggClicks(next);
    if (next >= 5) {
      setShowAdvanced(true);
      onRequestExpand?.();
      showToast('已解锁开发者接口设置');
    }
  };

  const onSaveBackupNodes = () => {
    const urls = backupText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    setBackupSyncUrls(urls);
  };

  const qualitySummary = (['wy', 'qq', 'kg'] as const)
    .map((src) => {
      const choice = QUALITY_OPTIONS.find((q) => q.level === qualities[src]);
      return `${SOURCE_META[src].label} ${choice?.level === 'auto' ? '自动' : choice?.name}`;
    })
    .join(' · ');
  const activeLyricSizeIdx = Math.max(
    0,
    LYRIC_SIZE_OPTIONS.findIndex((o) => o.value === lyricFontSize),
  );

  return (
    <div className="form-stack" style={{ gap: 12, paddingBottom: 24 }}>
      {/* Sticky Category Jump Nav */}
      <div className="settings-nav" role="tablist" aria-label="设置分类">
        {SETTINGS_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            role="tab"
            aria-selected={activeCat === cat.id}
            className={`chip tap ${activeCat === cat.id ? 'active' : ''}`}
            style={{ height: 30, fontSize: 12, padding: '0 12px' }}
            onClick={() => jumpToCategory(cat.id)}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Section 1: Playback & Quality */}
      <div ref={playbackRef} className="settings-group" data-testid="settings-group-playback">
        <div className="settings-group-title">播放与音质</div>
        <div className="miuix-card" style={{ gap: 4, padding: '8px 10px' }}>
          <button
            type="button"
            className="pref-row tap-soft"
            onClick={() => openSheet('quality')}
          >
            <div className="pref-text">
              <span className="pref-title">分音源与分网络音质</span>
              <span className="pref-sub">
                {qualitySummary}
                {isMeteredNetwork && mobileQualityLimit ? '（移动网独立音质生效中）' : ''}
              </span>
            </div>
            <span style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>切换 →</span>
          </button>

          <ToggleRow
            title="移动网络独立音质保护"
            subtitle={`当前：${isMeteredNetwork ? '移动网络' : 'Wi-Fi / 非计量网络'} · 蜂窝流量下使用移动网络档位`}
            checked={mobileQualityLimit}
            onChange={(v) => setPreference('mobileQualityLimit', v)}
          />

          <ToggleRow
            title="下一首预解析与无缝切歌"
            subtitle="提前解析链接并写入 ExoPlayer 队列，锁屏稳定连播"
            checked={preloadNextEnabled}
            onChange={(v) => setPreference('preloadNextEnabled', v)}
          />

          <ToggleRow
            title="失效歌曲自动跳过"
            subtitle="自动连播遇到版权受限或异常音源时顺延至下一首"
            checked={autoSkipFailed}
            onChange={(v) => setPreference('autoSkipFailed', v)}
          />
        </div>

        <div className="miuix-card">
          <div className="card-head-row">
            <span className="card-label">睡眠定时</span>
            <span className="card-hint">
              {sleepTimerMode === 'track'
                ? '本首结束后暂停'
                : sleepTimerEndsAt
                  ? `剩余 ${formatCountdown(sleepTimerEndsAt)}`
                  : '未开启'}
            </span>
          </div>
          <div className="sleep-chip-grid">
            {SLEEP_OPTIONS.map((opt) => (
              <button
                key={opt.mode}
                type="button"
                className={`sleep-chip tap ${sleepTimerMode === opt.mode ? 'active' : ''}`}
                onClick={() => setSleepTimer(opt.mode)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>
            由原生 Media3 后台服务执行，锁屏后到点自动音量淡出并暂停
          </div>
        </div>
      </div>

      {/* Section 2: Lyrics & Visuals */}
      <div ref={lyricsRef} className="settings-group" data-testid="settings-group-lyrics">
        <div className="settings-group-title">歌词与视效</div>
        <div className="miuix-card" style={{ gap: 4, padding: '8px 10px' }}>
          <ToggleRow
            title="逐字歌词动效"
            subtitle="开启流光逐字扫词与微浮韵律"
            checked={showVerbatim}
            onChange={(v) => setPreference('showVerbatim', v)}
          />
          <ToggleRow
            title="双语翻译歌词"
            subtitle="在歌词下方显示中文译文"
            checked={showTranslation}
            onChange={(v) => setPreference('showTranslation', v)}
          />
          <ToggleRow
            title="日韩罗马音"
            subtitle="展示外语歌词音译注音"
            checked={showRomaji}
            onChange={(v) => setPreference('showRomaji', v)}
          />

          <div style={{ padding: '8px 6px 6px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
              <span className="pref-title">歌词字号</span>
              <span className="pref-sub">即时预览生效</span>
            </div>
            <div className="seg-3">
              <div
                className="seg-3-thumb"
                style={{ transform: `translate3d(${activeLyricSizeIdx * 100}%, 0, 0)` }}
              />
              {LYRIC_SIZE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`seg-3-opt ${lyricFontSize === opt.value ? 'active' : ''}`}
                  onClick={() => setLyricFontSize(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <AppearanceSettings />
        </div>
      </div>

      {/* Section 3: Network & Cache */}
      <div ref={storageRef} className="settings-group" data-testid="settings-group-storage">
        <div className="settings-group-title">网络与缓存</div>
        <div className="miuix-card" style={{ gap: 10 }}>
          <div className="card-head-row" style={{ gap: 10 }}>
            <div className="pref-text">
              <span className="pref-title">音频边听边存（500 MB LRU）</span>
              <span className="pref-sub">
                已占用 {formatBytesMb(cacheStats.audioBytes)} · 听过的歌自动缓存秒开
              </span>
            </div>
            <button
              type="button"
              className="pill-btn tap"
              style={{ flexShrink: 0 }}
              onClick={() => {
                clearAudioCache();
                refreshCacheSummary();
              }}
            >
              清理音频
            </button>
          </div>

          <div className="card-head-row" style={{ gap: 10 }}>
            <div className="pref-text">
              <span className="pref-title">歌单与歌词本地缓存</span>
              <span className="pref-sub">
                已缓存 {cacheStats.playlistCount} 个歌单 · {cacheStats.lyricCount} 首歌词
              </span>
            </div>
            <button
              type="button"
              className="pill-btn tap"
              style={{ flexShrink: 0 }}
              onClick={() => {
                void clearMetadataCache().then(refreshCacheSummary);
              }}
            >
              清理数据
            </button>
          </div>
        </div>

        <div className="miuix-card form-stack" style={{ gap: 8 }}>
          <div className="card-head-row">
            <span className="card-label">同步备用节点</span>
            <span className="card-hint">
              {activeSyncUrl !== cpSync.baseUrl ? '备用节点接管中' : '主节点在线'}
            </span>
          </div>
          <div className="info-panel" style={{ padding: '8px 11px' }}>
            <div className="info-row" style={{ fontSize: 11.5 }}>
              <span>当前活动节点</span>
              <strong style={{ wordBreak: 'break-all' }}>{activeSyncUrl}</strong>
            </div>
          </div>
          <textarea
            className="field field-textarea"
            rows={3}
            value={backupText}
            onChange={(e) => setBackupText(e.target.value)}
            placeholder={'每行一个 HTTPS 备用同步地址\nhttps://sync-backup.example.com/api/v1'}
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>
              主同步节点超时或 502/503 时自动容灾切换
            </span>
            <button
              type="button"
              className="pill-btn tap"
              style={{ flexShrink: 0 }}
              onClick={onSaveBackupNodes}
            >
              保存节点
            </button>
          </div>
        </div>
      </div>

      {/* Section 4: About & Updates */}
      <div ref={aboutRef} className="settings-group" data-testid="settings-group-about">
        <div className="settings-group-title">关于与更新</div>
        <div className="miuix-card">
          <div className="card-head-row">
            <div className="pref-text">
              <span className="pref-title">检查版本更新</span>
              <span className="pref-sub">当前版本 v{APP_VERSION}</span>
            </div>
            <button
              type="button"
              className="pill-btn tap"
              disabled={checkingUpdate}
              onClick={() => void onCheckUpdate()}
            >
              <IconRefresh size={13} />
              <span>{checkingUpdate ? '检查中...' : '检查更新'}</span>
            </button>
          </div>

          {updateCheckError && (
            <div style={{ fontSize: 12, color: '#fca5a5' }}>{updateCheckError}</div>
          )}

          {updateInfo && (
            <div className="info-panel">
              {updateInfo.hasUpdate ? (
                <UpdateDownloadControls compact />
              ) : (
                <div style={{ fontSize: 12.5, color: 'var(--ink-2)' }}>
                  {updateInfo.noPublishedRelease
                    ? `当前版本 v${APP_VERSION}（GitHub Releases 暂未发布 Tag 版本）`
                    : `已是最新版本（v${APP_VERSION}）`}
                </div>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          className="version-footer"
          data-testid="version-footer"
          onClick={onVersionTap}
        >
          CPlayer Native v{APP_VERSION}
        </button>

        {showAdvanced && (
          <div className="miuix-card form-stack" data-testid="easter-egg-endpoints">
            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-2)' }}>
              开发者服务配置
            </div>
            <input
              className="field"
              value={apiBase}
              onChange={(e) => setApiBase(e.target.value)}
              placeholder="https://api.chksz.com/api"
            />
            <input
              className="field"
              value={syncApi}
              onChange={(e) => setSyncApi(e.target.value)}
              placeholder="https://sync.chksz.top/api/v1"
            />
            <button
              type="button"
              className="primary-btn tap"
              onClick={() => updateEndpoints(apiBase, syncApi)}
            >
              保存接口配置
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function ImportPlaylistSheetBody() {
  const importNeteasePlaylist = usePlayerStore((s) => s.importNeteasePlaylist);
  const importQQPlaylist = usePlayerStore((s) => s.importQQPlaylist);
  const initialQQ = usePlayerStore(
    (s) => s.searchSource === 'qq' || s.activePlaylistKey.startsWith('qq:'),
  );
  const [qq, setQQ] = useState(initialQQ);
  const [count, setCount] = useState(0);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !input.trim()) return;
    setBusy(true);
    try {
      if (qq) {
        setCount(0);
        request.current = new AbortController();
        await importQQPlaylist(input, request.current.signal, setCount);
      } else {
        await importNeteasePlaylist(input);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="form-stack" onSubmit={onSubmit}>
      <div role="group" aria-label="歌单来源" style={{ display: 'flex', gap: 8 }}>
        {[true, false].map((isQQ) => (
          <button
            key={String(isQQ)}
            type="button"
            aria-pressed={qq === isQQ}
            disabled={busy}
            className={`chip tap ${qq === isQQ ? 'active' : ''}`}
            style={{ flex: 1, justifyContent: 'center' }}
            onClick={() => setQQ(isQQ)}
          >
            {isQQ ? 'QQ 音乐' : '网易云'}
          </button>
        ))}
      </div>
      <input
        className="field"
        type="text"
        disabled={busy}
        placeholder={
          qq
            ? '粘贴 QQ 歌单 ID、完整链接或 c6.y.qq.com 短链'
            : '粘贴网易云歌单 ID 或分享链接'
        }
        value={input}
        onChange={(e) => {
          const text = e.target.value;
          setInput(text);
          if (/https?:\/\/(?:[\w-]+\.)*y\.qq\.com\//i.test(text)) setQQ(true);
          else if (/https?:\/\/(?:[\w-]+\.)*(?:music\.163\.com|163cn\.tv)\//i.test(text)) setQQ(false);
        }}
      />
      {qq && (
        <small style={{ color: 'var(--ink-2)', lineHeight: 1.45 }}>
          支持数字歌单 ID、完整分享链接及 c6.y.qq.com 短链（应用内将自动展开解析）；仅支持公开或有访问权限的歌单。
        </small>
      )}
      <button type="submit" className="primary-btn tap" disabled={busy || !input.trim()}>
        {busy ? (qq && count ? `已读取 ${count} 首…` : '读取中…') : '预览歌单'}
      </button>
    </form>
  );
}

function CreatePlaylistSheetBody() {
  const createCloudPlaylist = usePlayerStore((s) => s.createCloudPlaylist);
  const [name, setName] = useState('');

  return (
    <form
      className="form-stack"
      onSubmit={(e) => {
        e.preventDefault();
        void createCloudPlaylist(name);
      }}
    >
      <input
        className="field"
        type="text"
        placeholder="输入新歌单名称"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <button type="submit" className="primary-btn tap">
        创建
      </button>
    </form>
  );
}

function PlaylistManageSheetBody() {
  const user = usePlayerStore((s) => s.user);
  const cloudPlaylists = usePlayerStore((s) => s.cloudPlaylists);
  const playlistCovers = usePlayerStore((s) => s.playlistCovers);
  const activeCloudPlaylistId = usePlayerStore((s) => s.activeCloudPlaylistId);
  const activePlaylistName = usePlayerStore((s) => s.activePlaylistName);
  const renameCloudPlaylist = usePlayerStore((s) => s.renameCloudPlaylist);
  const deleteCloudPlaylist = usePlayerStore((s) => s.deleteCloudPlaylist);
  const setPlaylistCover = usePlayerStore((s) => s.setPlaylistCover);
  const clearPlaylistCover = usePlayerStore((s) => s.clearPlaylistCover);
  const showToast = usePlayerStore((s) => s.showToast);

  const [name, setName] = useState(activePlaylistName);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [orderTick, setOrderTick] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setName(activePlaylistName);
    setConfirmDelete(false);
  }, [activeCloudPlaylistId, activePlaylistName]);

  const orderInfo = useMemo(() => {
    if (!activeCloudPlaylistId) return null;
    const pins = pinnedPlaylists(user);
    const savedOrder = playlistOrder(user);
    const ordered = orderPlaylists(cloudPlaylists, pins, savedOrder);
    const isPinned = pins.includes(activeCloudPlaylistId);
    const groupIds = ordered
      .filter((p) => (isPinned ? pins.includes(p.id) : !pins.includes(p.id)))
      .map((p) => p.id);
    const groupIdx = groupIds.indexOf(activeCloudPlaylistId);
    return { isPinned, groupIds, groupIdx };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCloudPlaylistId, cloudPlaylists, user, orderTick]);

  if (!activeCloudPlaylistId) return null;

  const currentCover = playlistCovers[activeCloudPlaylistId];

  const onPickCover = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCoverBusy(true);
    try {
      const dataUrl = await compressImageFile(file, 512, 0.85);
      await setPlaylistCover(activeCloudPlaylistId, dataUrl);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '封面处理失败');
    } finally {
      setCoverBusy(false);
    }
  };

  const movePlaylistOrder = (delta: -1 | 1) => {
    if (!orderInfo) return;
    const { isPinned, groupIds, groupIdx } = orderInfo;
    const targetIdx = groupIdx + delta;
    if (groupIdx < 0 || targetIdx < 0 || targetIdx >= groupIds.length) return;
    const nextIds = [...groupIds];
    [nextIds[groupIdx], nextIds[targetIdx]] = [nextIds[targetIdx], nextIds[groupIdx]];
    const ok = isPinned ? savePins(user, nextIds) : savePlaylistOrder(user, nextIds);
    if (!ok) {
      showToast('本机存储不可用，排序仅本次有效');
    } else {
      showToast('歌单顺序已更新');
    }
    setOrderTick((t) => t + 1);
    window.dispatchEvent(new Event(PLAYLIST_ORDER_EVENT));
  };

  const onRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await renameCloudPlaylist(activeCloudPlaylistId, name);
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async () => {
    setBusy(true);
    try {
      await deleteCloudPlaylist(activeCloudPlaylistId);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="form-stack" style={{ gap: 14, paddingBottom: 24 }}>
      <form className="miuix-card form-stack" onSubmit={onRename}>
        <div className="card-label">重命名歌单</div>
        <input
          className="field"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="输入新的歌单名称"
        />
        <button type="submit" className="primary-btn tap" disabled={busy}>
          保存名称
        </button>
      </form>

      <div className="miuix-card form-stack" style={{ gap: 10 }}>
        <div className="card-head-row">
          <span className="card-label">歌单自定义封面</span>
          <span className="card-hint">{currentCover ? '已自定义' : '默认'}</span>
        </div>
        <div className="playlist-cover-row">
          <div className="playlist-cover-preview">
            {currentCover ? (
              <img src={currentCover} alt={activePlaylistName} />
            ) : (
              <span>默认</span>
            )}
          </div>
          <div className="playlist-cover-actions">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => void onPickCover(e)}
            />
            <button
              type="button"
              className="secondary-btn tap"
              style={{ height: 34, fontSize: 12.5 }}
              disabled={coverBusy}
              onClick={() => fileInputRef.current?.click()}
            >
              {coverBusy ? '处理中...' : '选择图片'}
            </button>
            {currentCover && (
              <button
                type="button"
                className="pill-btn tap"
                style={{ height: 34, fontSize: 12.5 }}
                disabled={coverBusy}
                onClick={() => void clearPlaylistCover(activeCloudPlaylistId)}
              >
                恢复默认
              </button>
            )}
          </div>
        </div>
      </div>

      {orderInfo && orderInfo.groupIds.length > 1 && (
        <div className="miuix-card form-stack" style={{ gap: 8 }}>
          <div className="card-head-row">
            <span className="card-label">歌单顺序调整</span>
            <span className="card-hint">
              {orderInfo.isPinned ? '置顶分组' : '歌单分组'} · 第 {orderInfo.groupIdx + 1} /{' '}
              {orderInfo.groupIds.length} 位
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="secondary-btn tap"
              style={{ flex: 1, height: 36, fontSize: 13 }}
              disabled={orderInfo.groupIdx <= 0}
              onClick={() => movePlaylistOrder(-1)}
            >
              上移一位
            </button>
            <button
              type="button"
              className="secondary-btn tap"
              style={{ flex: 1, height: 36, fontSize: 13 }}
              disabled={orderInfo.groupIdx >= orderInfo.groupIds.length - 1}
              onClick={() => movePlaylistOrder(1)}
            >
              下移一位
            </button>
          </div>
        </div>
      )}

      <div className="miuix-card">
        <div className="card-label" style={{ color: '#fca5a5' }}>危险操作</div>
        {confirmDelete ? (
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="secondary-btn tap"
              style={{ flex: 1, height: 38 }}
              disabled={busy}
              onClick={() => setConfirmDelete(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="danger-btn tap"
              style={{ flex: 1, height: 38 }}
              disabled={busy}
              onClick={() => void onDelete()}
            >
              确认永久删除
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="danger-btn tap"
            style={{ width: '100%', height: 38 }}
            onClick={() => setConfirmDelete(true)}
          >
            <IconTrash size={14} />
            <span>删除当前歌单</span>
          </button>
        )}
      </div>
    </div>
  );
}

function BatchAddSheetBody() {
  const user = usePlayerStore((s) => s.user);
  const cloudPlaylists = usePlayerStore((s) => s.cloudPlaylists);
  const batchTracksTarget = usePlayerStore((s) => s.batchTracksTarget);
  const addTracksToCloudPlaylist = usePlayerStore((s) => s.addTracksToCloudPlaylist);
  const closeSheet = usePlayerStore((s) => s.closeSheet);
  const showToast = usePlayerStore((s) => s.showToast);

  const [busyId, setBusyId] = useState<string | null>(null);
  const excludeCloudId = getBatchSourceCloudId();

  const recentIds = useMemo(() => recentPlaylists(user), [user]);
  const recentTopSet = useMemo(() => new Set(recentIds.slice(0, 2)), [recentIds]);
  const targetPlaylists = useMemo(() => {
    const filtered = cloudPlaylists.filter((pl) => pl.id !== excludeCloudId);
    return sortPlaylistsRecentFirst(filtered, recentIds);
  }, [cloudPlaylists, excludeCloudId, recentIds]);

  const onSelectPlaylist = async (playlistId: string) => {
    if (busyId || !batchTracksTarget.length) return;
    setBusyId(playlistId);
    try {
      const ok = await addTracksToCloudPlaylist(playlistId, batchTracksTarget);
      if (ok) {
        window.dispatchEvent(new Event(BATCH_ADD_DONE_EVENT));
        closeSheet();
      }
    } catch {
      showToast('批量添加失败，请重试');
    } finally {
      setBusyId(null);
    }
  };

  if (!batchTracksTarget.length) {
    return (
      <div className="empty-box">
        <span>未选择歌曲</span>
      </div>
    );
  }

  return (
    <div className="form-stack" style={{ gap: 10, paddingBottom: 24 }}>
      <div style={{ fontSize: 12.5, color: 'var(--ink-2)', padding: '0 4px' }}>
        将已选 {batchTracksTarget.length} 首歌曲添加到以下云歌单：
      </div>
      {targetPlaylists.length > 0 ? (
        <div className="miuix-card form-stack" style={{ gap: 6 }}>
          {targetPlaylists.map((pl) => {
            const isRecent = recentTopSet.has(pl.id);
            const isBusy = busyId === pl.id;
            return (
              <button
                key={pl.id}
                type="button"
                className="sheet-card tap-soft"
                disabled={Boolean(busyId)}
                style={{ width: '100%', color: 'var(--ink)', fontSize: 13.5 }}
                onClick={() => void onSelectPlaylist(pl.id)}
              >
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, maxWidth: '100%' }}>
                    <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {pl.name}
                    </span>
                    {isRecent && <span className="recent-badge">最近</span>}
                  </div>
                  <span style={{ fontSize: 11.5, color: 'var(--ink-2)' }}>{pl.trackCount} 首</span>
                </div>
                <span style={{ fontSize: 12, color: 'var(--ink-2)', flexShrink: 0 }}>
                  {isBusy ? '添加中...' : '加入'}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="empty-box">
          <span>暂无其他可用云歌单</span>
        </div>
      )}
    </div>
  );
}

function ConfirmClearHistorySheetBody() {
  const user = usePlayerStore((s) => s.user);
  const closeSheet = usePlayerStore((s) => s.closeSheet);
  const showToast = usePlayerStore((s) => s.showToast);
  const historyList = useSyncExternalStore(subscribeHistory, () => listeningHistory(user));

  const onConfirm = () => {
    const ok = clearListeningHistory(user);
    closeSheet();
    showToast(ok ? '已清空最近播放' : '本机存储不可用，仅清空本次记录');
  };

  return (
    <div className="form-stack" style={{ gap: 14, paddingBottom: 24 }}>
      <div className="miuix-card" style={{ gap: 8 }}>
        <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink)' }}>
          确认清空全部 {historyList.length} 首最近播放？
        </div>
        <div style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.5 }}>
          仅清除当前账号在本机的播放记录，不影响云歌单与当前播放队列。
        </div>
      </div>

      <div style={{ display: 'flex', gap: 10 }}>
        <button
          type="button"
          className="secondary-btn tap"
          style={{ flex: 1, height: 40 }}
          onClick={() => closeSheet()}
        >
          取消
        </button>
        <button
          type="button"
          className="danger-btn tap"
          style={{ flex: 1, height: 40 }}
          onClick={onConfirm}
        >
          <IconTrash size={14} />
          <span>确认清空</span>
        </button>
      </div>
    </div>
  );
}

function UpdateDownloadControls({ compact = false }: { compact?: boolean }) {
  const updateInfo = usePlayerStore((s) => s.updateInfo);
  const status = usePlayerStore((s) => s.updateDownloadStatus);
  const downloadedBytes = usePlayerStore((s) => s.updateDownloadedBytes);
  const totalBytes = usePlayerStore((s) => s.updateTotalBytes);
  const percent = usePlayerStore((s) => s.updatePercent);
  const downloadError = usePlayerStore((s) => s.updateDownloadError);
  const startAppUpdateDownload = usePlayerStore((s) => s.startAppUpdateDownload);
  const cancelAppUpdateDownload = usePlayerStore((s) => s.cancelAppUpdateDownload);
  const installDownloadedUpdate = usePlayerStore((s) => s.installDownloadedUpdate);
  const openExternalLink = usePlayerStore((s) => s.openExternalLink);

  if (!updateInfo) return null;

  const nativeSupported = isNativeApkUpdateSupported();
  const isDownloading = status === 'downloading';
  const isReadyOrPerm =
    status === 'ready' || status === 'permission_required' || status === 'installing';

  return (
    <div className="form-stack" style={{ gap: 10 }}>
      <div className="info-row">
        <span>发现新版本</span>
        <span className="update-version-badge">
          v{APP_VERSION} → v{updateInfo.latestVersion}
        </span>
      </div>

      {updateInfo.releaseNotes && (
        <div className={`update-notes-box ${compact ? 'compact' : ''}`}>
          {compact ? updateInfo.releaseNotes.slice(0, 360) : updateInfo.releaseNotes}
        </div>
      )}

      {isDownloading && (
        <div className="form-stack" style={{ gap: 6 }}>
          <div className="update-progress-bar">
            <div
              className={`update-progress-fill ${totalBytes <= 0 ? 'indeterminate' : ''}`}
              style={{ width: totalBytes > 0 ? `${Math.max(4, percent)}%` : '40%' }}
            />
          </div>
          <div className="info-row" style={{ fontSize: 11.5, color: 'var(--ink-2)' }}>
            <span>
              正在下载安装包… {formatBytesMb(downloadedBytes)}
              {totalBytes > 0 ? ` / ${formatBytesMb(totalBytes)}` : ''}
            </span>
            <strong>{totalBytes > 0 ? `${percent}%` : '连接中'}</strong>
          </div>
        </div>
      )}

      {downloadError && (
        <div
          style={{
            fontSize: 12,
            color: status === 'permission_required' ? '#fde68a' : '#fca5a5',
            lineHeight: 1.45,
          }}
        >
          {downloadError}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8 }}>
        {isDownloading ? (
          <button
            type="button"
            className="secondary-btn tap"
            style={{ flex: 1, height: 38, fontSize: 13 }}
            onClick={() => cancelAppUpdateDownload()}
          >
            取消下载
          </button>
        ) : isReadyOrPerm ? (
          <button
            type="button"
            className="primary-btn tap"
            style={{ flex: 1, height: 38, fontSize: 13 }}
            onClick={() => installDownloadedUpdate()}
          >
            <IconDownload size={14} />
            <span>{status === 'permission_required' ? '已授权，立即安装' : '立即安装新版'}</span>
          </button>
        ) : (
          <button
            type="button"
            className="primary-btn tap"
            style={{ flex: 1, height: 38, fontSize: 13 }}
            onClick={() => startAppUpdateDownload()}
          >
            <IconDownload size={14} />
            <span>{nativeSupported ? '应用内立即更新' : '前往下载新版 APK'}</span>
          </button>
        )}

        {nativeSupported && (
          <button
            type="button"
            className="secondary-btn tap"
            style={{ height: 38, padding: '0 12px', fontSize: 12.5, flexShrink: 0 }}
            onClick={() => openExternalLink(updateInfo.downloadUrl)}
          >
            浏览器下载
          </button>
        )}
      </div>
    </div>
  );
}

function AppUpdateSheetBody() {
  const updateInfo = usePlayerStore((s) => s.updateInfo);
  const status = usePlayerStore((s) => s.updateDownloadStatus);
  const dismissAppUpdate = usePlayerStore((s) => s.dismissAppUpdate);

  if (!updateInfo) return null;

  return (
    <div className="form-stack" style={{ gap: 14, paddingBottom: 28 }}>
      <div className="miuix-card">
        <UpdateDownloadControls />
      </div>

      {status !== 'downloading' && (
        <button
          type="button"
          className="secondary-btn tap"
          style={{ width: '100%', height: 40, fontSize: 13.5 }}
          onClick={() => dismissAppUpdate()}
        >
          暂不更新此版本
        </button>
      )}
    </div>
  );
}

function AddToPlaylistSheetBody() {
  const user = usePlayerStore((s) => s.user);
  const track = usePlayerStore((s) => s.sheetTrackTarget);
  const cloudPlaylists = usePlayerStore((s) => s.cloudPlaylists);
  const cloudTrackPlaylistMap = usePlayerStore((s) => s.cloudTrackPlaylistMap);
  const addTrackToCloudPlaylist = usePlayerStore((s) => s.addTrackToCloudPlaylist);
  const removeTrackFromCloudPlaylist = usePlayerStore((s) => s.removeTrackFromCloudPlaylist);
  const createCloudPlaylistWithTrack = usePlayerStore((s) => s.createCloudPlaylistWithTrack);

  const [newName, setNewName] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const recentIds = useMemo(() => recentPlaylists(user), [user]);
  const topRecentSet = useMemo(() => new Set(recentIds.slice(0, 2)), [recentIds]);
  const sortedPlaylists = useMemo(
    () => sortPlaylistsRecentFirst(cloudPlaylists, recentIds),
    [cloudPlaylists, recentIds],
  );

  if (!track) return null;

  const belongingIds = cloudTrackPlaylistMap[String(track.id)] || [];

  const onTogglePlaylist = async (playlistId: string, alreadyIn: boolean) => {
    if (busyId) return;
    setBusyId(playlistId);
    try {
      if (alreadyIn) {
        await removeTrackFromCloudPlaylist(playlistId, track.id);
      } else {
        await addTrackToCloudPlaylist(playlistId, track);
      }
    } finally {
      setBusyId(null);
    }
  };

  const onCreateAndSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || creating) return;
    setCreating(true);
    try {
      await createCloudPlaylistWithTrack(newName, track);
      setNewName('');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="form-stack" style={{ gap: 14, paddingBottom: 32 }}>
      <form className="miuix-card form-stack" onSubmit={onCreateAndSave}>
        <div className="card-label">新建云歌单并存入</div>
        <div className="inline-create-row">
          <input
            className="field"
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="输入新歌单名称..."
            style={{ flex: 1, minWidth: 0 }}
          />
          <button
            type="submit"
            className="primary-btn tap"
            disabled={creating || !newName.trim()}
            style={{
              height: 42,
              padding: '0 14px',
              flexShrink: 0,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
            }}
          >
            <IconPlus size={14} />
            <span>{creating ? '创建中...' : '新建并存入'}</span>
          </button>
        </div>
      </form>

      <div className="miuix-card form-stack" style={{ gap: 6 }}>
        <div className="card-label">添加到已有云歌单</div>
        {sortedPlaylists.length > 0 ? (
          sortedPlaylists.map((pl) => {
            const inThis = belongingIds.includes(pl.id);
            const isBusy = busyId === pl.id;
            const isRecent = topRecentSet.has(pl.id);
            return (
              <button
                key={pl.id}
                type="button"
                className={`sheet-card tap-soft ${inThis ? 'selected' : ''}`}
                disabled={Boolean(busyId)}
                style={{ width: '100%', color: 'var(--ink)', fontSize: 13.5 }}
                onClick={() => void onTogglePlaylist(pl.id, inThis)}
              >
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, maxWidth: '100%' }}>
                    <span
                      style={{
                        fontWeight: 600,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {pl.name}
                    </span>
                    {isRecent && <span className="recent-badge">最近使用</span>}
                  </div>
                  <span style={{ fontSize: 11.5, color: 'var(--ink-2)' }}>{pl.trackCount} 首</span>
                </div>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: 12,
                    fontWeight: 600,
                    color: inThis ? '#fb7185' : 'var(--ink-2)',
                    flexShrink: 0,
                  }}
                >
                  {isBusy ? (
                    '处理中...'
                  ) : inThis ? (
                    <>
                      <IconHeart size={15} filled />
                      <span>已收藏</span>
                    </>
                  ) : (
                    <>
                      <IconPlus size={14} />
                      <span>存入</span>
                    </>
                  )}
                </span>
              </button>
            );
          })
        ) : (
          <div style={{ fontSize: 12.5, color: 'var(--ink-2)', padding: '8px 4px' }}>
            暂无云歌单，可在上方直接输入名称新建并存入。
          </div>
        )}
      </div>
    </div>
  );
}

function TrackActionSheetBody() {
  const track = usePlayerStore((s) => s.sheetTrackTarget);
  const openSheet = usePlayerStore((s) => s.openSheet);
  const user = usePlayerStore((s) => s.user);
  const activePlaylistKey = usePlayerStore((s) => s.activePlaylistKey);
  const activePlaylistTracks = usePlayerStore((s) => s.activePlaylistTracks);
  const activeCloudPlaylistId = usePlayerStore((s) => s.activeCloudPlaylistId);
  const playTrackNow = usePlayerStore((s) => s.playTrackNow);
  const playNextInQueue = usePlayerStore((s) => s.playNextInQueue);
  const switchSourceForTrack = usePlayerStore((s) => s.switchSourceForTrack);
  const removeTrackFromActivePlaylist = usePlayerStore((s) => s.removeTrackFromActivePlaylist);
  const reorderCloudPlaylistTrack = usePlayerStore((s) => s.reorderCloudPlaylistTrack);
  const showToast = usePlayerStore((s) => s.showToast);
  const closeSheet = usePlayerStore((s) => s.closeSheet);

  const historyList = useSyncExternalStore(subscribeHistory, () => listeningHistory(user));
  const [reordering, setReordering] = useState(false);
  const [openedFromHistory] = useState(() => getTrackActionOpenedFromHistory());

  useEffect(() => {
    return () => {
      resetTrackActionContext();
    };
  }, []);

  if (!track) return null;

  const isHistoryContext = openedFromHistory || activePlaylistKey === 'history';
  const activeIdx = !isHistoryContext
    ? activePlaylistTracks.findIndex((t) => String(t.id) === String(track.id))
    : -1;
  const inActiveList = activeIdx >= 0;
  const inHistory =
    isHistoryContext ||
    historyList.some((t) => String(t.id) === String(track.id));

  const onMoveTrack = async (delta: -1 | 1) => {
    if (!activeCloudPlaylistId || !inActiveList || reordering) return;
    const targetIdx = activeIdx + delta;
    if (targetIdx < 0 || targetIdx >= activePlaylistTracks.length) return;
    setReordering(true);
    try {
      const ok = await reorderCloudPlaylistTrack(activeCloudPlaylistId, activeIdx, targetIdx);
      if (ok) showToast(delta < 0 ? '已在歌单中上移' : '已在歌单中下移');
    } finally {
      setReordering(false);
    }
  };

  return (
    <div className="form-stack">
      <button
        type="button"
        className="sheet-card tap-soft"
        style={{ width: '100%', color: 'var(--ink)', fontSize: 14, fontWeight: 600 }}
        onClick={() => {
          void playTrackNow(track);
          closeSheet();
        }}
      >
        <span>立即播放</span>
      </button>
      <button
        type="button"
        className="sheet-card tap-soft"
        style={{ width: '100%', color: 'var(--ink)', fontSize: 14, fontWeight: 600 }}
        onClick={() => {
          playNextInQueue(track);
          closeSheet();
        }}
      >
        <span>下一首播放</span>
      </button>
      <button
        type="button"
        className="sheet-card tap-soft"
        style={{ width: '100%', color: 'var(--ink)', fontSize: 14, fontWeight: 600 }}
        onClick={() => (user ? openSheet('addToPlaylist', track) : openSheet('account'))}
      >
        <span>添加到歌单</span>
        <IconPlus size={16} />
      </button>
      <button
        type="button"
        className="sheet-card tap-soft"
        style={{ width: '100%', color: 'var(--ink)', fontSize: 14, fontWeight: 600 }}
        onClick={() => switchSourceForTrack(track)}
      >
        <span>换源搜索（跨平台试听）</span>
        <IconSwap size={16} />
      </button>

      {activeCloudPlaylistId && inActiveList && activePlaylistTracks.length > 1 && (
        <div className="track-reorder-row">
          <button
            type="button"
            className="sheet-card tap-soft"
            disabled={reordering || activeIdx <= 0}
            style={{ flex: 1, justifyContent: 'center', color: 'var(--ink)', fontSize: 13.5, fontWeight: 600, marginBottom: 0 }}
            onClick={() => void onMoveTrack(-1)}
          >
            <span>↑ 歌单中上移</span>
          </button>
          <button
            type="button"
            className="sheet-card tap-soft"
            disabled={reordering || activeIdx >= activePlaylistTracks.length - 1}
            style={{ flex: 1, justifyContent: 'center', color: 'var(--ink)', fontSize: 13.5, fontWeight: 600, marginBottom: 0 }}
            onClick={() => void onMoveTrack(1)}
          >
            <span>↓ 歌单中下移</span>
          </button>
        </div>
      )}

      {inHistory && (
        <button
          type="button"
          className="sheet-card tap-soft"
          style={{ width: '100%', color: '#fde68a', fontSize: 14, fontWeight: 600 }}
          onClick={() => {
            removeFromListeningHistory(user, track.id);
            showToast('已从最近播放移除');
            closeSheet();
          }}
        >
          <span>从最近播放移除</span>
        </button>
      )}

      {activeCloudPlaylistId && inActiveList && (
        <button
          type="button"
          className="sheet-card tap-soft"
          style={{ width: '100%', color: '#fca5a5', fontSize: 14, fontWeight: 600 }}
          onClick={() => {
            void removeTrackFromActivePlaylist(track.id);
            closeSheet();
          }}
        >
          <span>从当前歌单移除</span>
        </button>
      )}
    </div>
  );
}
