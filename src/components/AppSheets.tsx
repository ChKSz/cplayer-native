import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  APP_VERSION,
  isNativeApkUpdateSupported,
} from '../services/appUpdater';
import { checkSyncHealth, type SyncHealth } from '../services/cpSync';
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
import { compressImageFile, useAppearance } from '../stores/appearance';
import {
  cpSync,
  musicService,
  usePlayerStore,
  type LyricFontSize,
  type SettingsSubPage,
  type SleepTimerMode,
} from '../stores/usePlayerStore';
import { TrackCover } from './TrackCover';
import {
  QUALITY_OPTIONS,
  QQ_QUALITY_OPTIONS,
  SOURCE_META,
  songSourceOf,
  type MusicSource,
  type QualityLevel,
} from '../types/music';
import {
  AppearanceSettings,
  BG_MODE_LABELS,
  PLAYER_STYLE_LABELS,
} from './AppearanceSettings';
import {
  BATCH_ADD_DONE_EVENT,
  PLAYLIST_ORDER_EVENT,
  getBatchSourceCloudId,
  getTrackActionOpenedFromHistory,
  resetTrackActionContext,
} from './PlaylistPage';
import {
  IconCheck,
  IconChevronRight,
  IconClose,
  IconCloud,
  IconDatabase,
  IconDisc,
  IconDownload,
  IconHeart,
  IconLyrics,
  IconMoon,
  IconPalette,
  IconPlus,
  IconRefresh,
  IconSettings,
  IconSliders,
  IconSparkles,
  IconSwap,
  IconTrash,
  IconUser,
} from './Icons';
import '../styles/lyric-settings.css';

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

const SETTINGS_SUBPAGE_TITLES: Record<Exclude<SettingsSubPage, null>, string> = {
  appearance: '外观与播放页',
  playback: '音质与播放',
  sleep: '睡眠定时',
  lyrics: '歌词显示',
  gestures: '交互手势',
  syncNodes: '同步与容灾',
  storage: '存储与缓存',
  updates: '关于与更新',
};

export function useSheetHeaderMeta(): { title: string; subtitle: string } {
  const activeSheet = usePlayerStore((s) => s.activeSheet);
  const settingsSubPage = usePlayerStore((s) => s.settingsSubPage);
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
        subtitle: '',
      };
    case 'account':
      return {
        title: user ? '账号与云同步' : '登录账号',
        subtitle: 'CPlayerSync 账号与歌单镜像',
      };
    case 'settings':
      return {
        title: settingsSubPage ? SETTINGS_SUBPAGE_TITLES[settingsSubPage] : '设置',
        subtitle: '',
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

function formatConciseQualitySpec(level: QualityLevel, source: MusicSource): string {
  switch (level) {
    case 'auto':
      return source === 'wy' ? '按设备匹配' : '默认无损';
    case 'standard':
      return '128 kbps';
    case 'higher':
      return '192 kbps';
    case 'exhigh':
      return '320 kbps';
    case 'lossless':
      return '48 kHz / 16 bit';
    case 'hires':
      return '192 kHz / 24 bit';
    case 'jyeffect':
      return '96 kHz / 24 bit';
    case 'sky':
      return '5.1 环绕';
    case 'jymaster':
      return source === 'wy' ? '192 kHz / 24 bit' : 'Master';
    default:
      return '';
  }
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
  const isQqSvip = curTrackSource === 'qq' && Boolean(currentSongData?.qqNative);
  const sourceTagClass = isQqSvip ? 'svip' : curTrackSource || 'wy';
  const sourceTagText = isQqSvip
    ? 'QQ SVIP'
    : curTrackSource
      ? SOURCE_META[curTrackSource].label
      : '';

  const specChips: string[] = [];
  if (audioInfo?.format) {
    specChips.push(audioInfo.format.trim().toUpperCase());
  }
  const srText = audioInfo?.sampleRate
    ? `${(audioInfo.sampleRate / 1000).toFixed(audioInfo.sampleRate % 1000 === 0 ? 0 : 1)} kHz`
    : null;
  const bdText = audioInfo?.bitDepth ? `${audioInfo.bitDepth} bit` : null;
  if (srText && bdText) {
    specChips.push(`${srText} / ${bdText}`);
  } else if (srText) {
    specChips.push(srText);
  } else if (bdText) {
    specChips.push(bdText);
  }
  if (audioInfo?.bitrate) {
    specChips.push(`${Math.round(audioInfo.bitrate / 1000)} kbps`);
  }
  if (audioInfo?.fileSize) {
    specChips.push(`${(audioInfo.fileSize / 1024 / 1024).toFixed(1)} MB`);
  }

  return (
    <div className="form-stack" style={{ gap: 10, paddingBottom: 20 }}>
      {currentTrack && (
        <div className="audio-spec-strip" data-testid="audio-spec-strip">
          <span className={`src-tag ${sourceTagClass}`}>{sourceTagText}</span>
          {specChips.length > 0 ? (
            <div className="audio-spec-chips">
              {specChips.map((chip, idx) => (
                <span key={`${chip}-${idx}`} className="audio-spec-item">
                  {idx > 0 && <span className="audio-spec-sep" aria-hidden="true">·</span>}
                  {chip}
                </span>
              ))}
            </div>
          ) : (
            <span className="audio-spec-placeholder">播放时显示真实解码参数</span>
          )}
        </div>
      )}

      <div className="seg-3" role="group" aria-label="配置音源">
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

      <div className="quality-net-bar">
        <span className="quality-net-label">
          {isMeteredNetwork ? '当前：移动网络' : '当前：Wi-Fi'}
        </span>
        <div className="net-pill-switch" role="group" aria-label="网络环境">
          <button
            type="button"
            aria-pressed={netMode === 'wifi'}
            className={`net-pill-opt ${netMode === 'wifi' ? 'active' : ''}`}
            onClick={() => setNetMode('wifi')}
          >
            Wi-Fi
          </button>
          <button
            type="button"
            aria-pressed={netMode === 'mobile'}
            className={`net-pill-opt ${netMode === 'mobile' ? 'active' : ''}`}
            onClick={() => setNetMode('mobile')}
          >
            移动网
          </button>
        </div>
      </div>

      {netMode === 'mobile' && !mobileQualityLimit && (
        <div className="quality-inline-notice">
          <span>未开启移动网独立档位</span>
          <button
            type="button"
            className="pill-btn tap"
            style={{ height: 26, padding: '0 10px', fontSize: 11.5, flexShrink: 0 }}
            onClick={() => setPreference('mobileQualityLimit', true)}
          >
            开启
          </button>
        </div>
      )}

      {netMode === 'wifi' && isMeteredNetwork && mobileQualityLimit && (
        <div className="quality-inline-notice subtle">
          <span>移动网络下优先使用「移动网」档位</span>
        </div>
      )}

      <div className="sys-group quality-list-group" role="radiogroup" aria-label="音质选择">
        {(source === 'wy' ? QUALITY_OPTIONS : QQ_QUALITY_OPTIONS).map((q) => {
          const selected = q.level === quality;
          return (
            <button
              key={q.level}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`quality-row tap-soft ${selected ? 'selected' : ''}`}
              onClick={() =>
                void (netMode === 'mobile'
                  ? setMobileQuality(q.level, source)
                  : setQuality(q.level, source))
              }
            >
              <span className="quality-row-left">
                <span className="quality-name">{q.name}</span>
                <span className="quality-fmt-pill">{q.format}</span>
              </span>
              <span className="quality-row-right">
                <span className="quality-spec">{formatConciseQualitySpec(q.level, source)}</span>
                <span className="quality-check" aria-hidden="true">
                  {selected && <IconCheck size={16} />}
                </span>
              </span>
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

      <div className="sys-group">
        <button
          type="button"
          className="sys-row tap-soft"
          onClick={() => openSheet('settings')}
        >
          <span className="sys-icon-badge slate">
            <IconSettings size={16} />
          </span>
          <span className="sys-row-title">应用设置</span>
          <span className="sys-row-right">
            <IconChevronRight size={15} />
          </span>
        </button>
      </div>
    </div>
  );
}

const SLEEP_OPTIONS: { mode: SleepTimerMode; label: string }[] = [
  { mode: 'off', label: '关闭' },
  { mode: '15', label: '15 分' },
  { mode: '30', label: '30 分' },
  { mode: '60', label: '60 分' },
  { mode: 'track', label: '播完本首' },
];

const LYRIC_SIZE_OPTIONS: { value: LyricFontSize; label: string }[] = [
  { value: 'sm', label: '小' },
  { value: 'md', label: '标准' },
  { value: 'lg', label: '大' },
];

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

function qualityShortName(level: QualityLevel): string {
  if (level === 'auto') return '自动';
  return QUALITY_OPTIONS.find((q) => q.level === level)?.name ?? level;
}

type BadgeTone = 'orange' | 'blue' | 'violet' | 'green' | 'pink' | 'cyan' | 'amber' | 'slate';

function SysNavRow({
  icon,
  tone,
  title,
  value,
  valueAccent = false,
  testId,
  onClick,
}: {
  icon: React.ReactNode;
  tone: BadgeTone;
  title: string;
  value?: string;
  valueAccent?: boolean;
  testId?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="sys-row tap-soft"
      data-testid={testId}
      onClick={onClick}
    >
      <span className={`sys-icon-badge ${tone}`} aria-hidden="true">
        {icon}
      </span>
      <span className="sys-row-title">{title}</span>
      <span className="sys-row-right">
        {value && <span className={`sys-value ${valueAccent ? 'accent' : ''}`}>{value}</span>}
        <IconChevronRight size={15} />
      </span>
    </button>
  );
}

function SysToggleRow({
  title,
  rightTag,
  checked,
  onChange,
}: {
  title: string;
  rightTag?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className="sys-row tap-soft"
      onClick={() => onChange(!checked)}
    >
      <span className="sys-row-title">{title}</span>
      <span className="sys-row-right">
        {rightTag && <span className="sys-tag">{rightTag}</span>}
        <span className={`toggle-switch ${checked ? 'on' : ''}`}>
          <span className="toggle-thumb" />
        </span>
      </span>
    </button>
  );
}

function SettingsSheetBody({ onRequestExpand }: { onRequestExpand?: () => void }) {
  const settingsSubPage = usePlayerStore((s) => s.settingsSubPage);
  const setSettingsSubPage = usePlayerStore((s) => s.setSettingsSubPage);

  const user = usePlayerStore((s) => s.user);
  const syncStatus = usePlayerStore((s) => s.syncStatus);
  const pendingAddCount = usePlayerStore((s) => s.pendingAddCount);

  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const searchSource = usePlayerStore((s) => s.searchSource);
  const qualities = usePlayerStore((s) => s.qualities);
  const mobileQualities = usePlayerStore((s) => s.mobileQualities);
  const isMeteredNetwork = usePlayerStore((s) => s.isMeteredNetwork);
  const mobileQualityLimit = usePlayerStore((s) => s.mobileQualityLimit);
  const preloadNextEnabled = usePlayerStore((s) => s.preloadNextEnabled);
  const autoSkipFailed = usePlayerStore((s) => s.autoSkipFailed);

  const showVerbatim = usePlayerStore((s) => s.showVerbatim);
  const showTranslation = usePlayerStore((s) => s.showTranslation);
  const showRomaji = usePlayerStore((s) => s.showRomaji);
  const lyricFontSize = usePlayerStore((s) => s.lyricFontSize);
  const lyricStatus = usePlayerStore((s) => s.lyricStatus);
  const lyricOffset = usePlayerStore((s) => s.lyricOffset);
  const setLyricOffset = usePlayerStore((s) => s.setLyricOffset);
  const lyricLowPower = usePlayerStore((s) => s.lyricLowPower);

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

  const playerStyle = useAppearance((s) => s.playerStyle);
  const bgMode = useAppearance((s) => s.mode);
  const doubleTap = useAppearance((s) => s.doubleTap);
  const longPress = useAppearance((s) => s.longPress);

  const [, setClockTick] = useState(0);
  const [cacheStats, setCacheStats] = useState({ audioBytes: 0, playlistCount: 0, lyricCount: 0 });
  const [newNodeUrl, setNewNodeUrl] = useState('');
  const [syncHealth, setSyncHealth] = useState<SyncHealth | 'checking' | null>(null);

  useEffect(() => {
    setSyncHealth(null);
  }, [activeSyncUrl]);

  const onCheckSync = async () => {
    if (syncHealth === 'checking') return;
    setSyncHealth('checking');
    const result = await checkSyncHealth(activeSyncUrl);
    if (usePlayerStore.getState().activeSyncUrl === activeSyncUrl) setSyncHealth(result);
  };

  // Hidden Easter Egg: tap version footer 5 times to unlock developer endpoints
  const [eggClicks, setEggClicks] = useState(0);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [apiBase, setApiBase] = useState(musicService.baseUrl);
  const [syncApi, setSyncApi] = useState(cpSync.baseUrl);

  const refreshCacheSummary = useCallback(() => {
    void getCacheSummary().then((summary) => setCacheStats(summary));
  }, [getCacheSummary]);

  useEffect(() => {
    refreshCacheSummary();
  }, [refreshCacheSummary, settingsSubPage]);

  useEffect(() => {
    if (!sleepTimerEndsAt) return;
    const id = setInterval(() => setClockTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [sleepTimerEndsAt]);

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

  const onAddBackupNode = (e: React.FormEvent) => {
    e.preventDefault();
    const candidate = newNodeUrl.trim();
    if (!candidate) return;
    if (!/^https?:\/\//i.test(candidate)) {
      showToast('请输入以 https:// 开头的节点地址');
      return;
    }
    if (backupSyncUrls.includes(candidate)) {
      showToast('该备用节点已存在');
      return;
    }
    setBackupSyncUrls([...backupSyncUrls, candidate]);
    setNewNodeUrl('');
  };

  const onRemoveBackupNode = (target: string) => {
    setBackupSyncUrls(backupSyncUrls.filter((u) => u !== target));
  };

  const curSource: MusicSource = currentTrack ? songSourceOf(currentTrack.id) : searchSource;
  const activeQualMap = isMeteredNetwork && mobileQualityLimit ? mobileQualities : qualities;
  const currentSourceQualitySummary = `${SOURCE_META[curSource].label} ${qualityShortName(activeQualMap[curSource])}`;
  const playbackQualitySummary = `WY ${qualityShortName(qualities.wy)} · QQ ${qualityShortName(qualities.qq)}`;

  const sleepSummary =
    sleepTimerMode === 'track'
      ? '播完本首'
      : sleepTimerEndsAt
        ? `剩余 ${formatCountdown(sleepTimerEndsAt)}`
        : '未开启';

  const lyricTokens = [
    showVerbatim && '逐字',
    showTranslation && '翻译',
    showRomaji && '罗马音',
  ].filter(Boolean) as string[];
  const lyricSummary = lyricTokens.length ? lyricTokens.slice(0, 2).join(' · ') : '标准';

  const gestureTokens = [doubleTap && '双击', longPress && '长按'].filter(Boolean) as string[];
  const gestureSummary = gestureTokens.length ? gestureTokens.join(' · ') : '滑动';

  const isFailover = Boolean(activeSyncUrl && activeSyncUrl !== cpSync.baseUrl);
  const syncNodeSummary = isFailover
    ? '备用节点'
    : backupSyncUrls.length > 0
      ? `${backupSyncUrls.length} 个备用`
      : '主节点';

  const accountSyncBadge: { label: string; tone: 'ok' | 'warn' | 'conflict' | 'muted' } = !user
    ? { label: '未登录', tone: 'muted' }
    : syncStatus === 'conflict'
      ? { label: '待处理冲突', tone: 'conflict' }
      : pendingAddCount > 0
        ? { label: `${pendingAddCount} 首待同步`, tone: 'warn' }
        : syncStatus === 'offline'
          ? { label: '离线镜像', tone: 'warn' }
          : { label: '已同步', tone: 'ok' };

  const activeLyricSizeIdx = Math.max(
    0,
    LYRIC_SIZE_OPTIONS.findIndex((o) => o.value === lyricFontSize),
  );

  const syncHealthRow = (
    <button
      type="button"
      className="sys-row tap-soft"
      disabled={syncHealth === 'checking'}
      onClick={() => void onCheckSync()}
    >
      <span className="sys-row-title">检测 Sync 在线状态</span>
      <span className="sys-row-right" aria-live="polite">
        {!syncHealth || syncHealth === 'checking' ? (
          <span className="sys-value">{syncHealth ? '检测中…' : '点击检测'}</span>
        ) : (
          <span className={`sys-sync-pill ${syncHealth.online ? 'ok' : 'warn'}`}>
            <i className="sys-sync-dot" />
            {syncHealth.online ? `在线 · ${syncHealth.latencyMs} ms` : syncHealth.reason}
          </span>
        )}
        <IconRefresh size={15} />
      </span>
    </button>
  );

  const developerCard = showAdvanced ? (
    <div className="sys-section" data-testid="easter-egg-endpoints">
      <div className="sys-section-label">开发者接口</div>
      <div className="sys-group sys-group-pad form-stack" style={{ gap: 8 }}>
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
          style={{ height: 38, fontSize: 13 }}
          onClick={() => updateEndpoints(apiBase, syncApi)}
        >
          保存接口配置
        </button>
      </div>
    </div>
  ) : null;

  // Sub-Pages
  if (settingsSubPage === 'appearance') {
    return (
      <div className="settings-subpage" key="appearance" style={{ paddingBottom: 24 }}>
        <AppearanceSettings mode="visuals" />
      </div>
    );
  }

  if (settingsSubPage === 'playback') {
    return (
      <div className="settings-subpage form-stack" key="playback" style={{ gap: 12, paddingBottom: 24 }}>
        <div className="sys-group">
          <button
            type="button"
            className="sys-row tap-soft"
            onClick={() => openSheet('quality')}
          >
            <span className="sys-row-title">分音源与分网络音质</span>
            <span className="sys-row-right">
              <span className="sys-value">{playbackQualitySummary}</span>
              <IconChevronRight size={15} />
            </span>
          </button>
        </div>

        <div className="sys-group">
          <SysToggleRow
            title="移动网络独立音质"
            rightTag={isMeteredNetwork ? '当前：移动网' : 'Wi-Fi'}
            checked={mobileQualityLimit}
            onChange={(v) => setPreference('mobileQualityLimit', v)}
          />
          <SysToggleRow
            title="下一首预加载"
            checked={preloadNextEnabled}
            onChange={(v) => setPreference('preloadNextEnabled', v)}
          />
          <SysToggleRow
            title="失效歌曲自动跳过"
            checked={autoSkipFailed}
            onChange={(v) => setPreference('autoSkipFailed', v)}
          />
        </div>
      </div>
    );
  }

  if (settingsSubPage === 'sleep') {
    return (
      <div className="settings-subpage form-stack" key="sleep" style={{ gap: 12, paddingBottom: 24 }}>
        <div className="sys-group sleep-status-hero">
          <div className="sleep-hero-value">
            {sleepTimerMode === 'track'
              ? '本首结束后暂停'
              : sleepTimerEndsAt
                ? `剩余 ${formatCountdown(sleepTimerEndsAt)}`
                : '已关闭'}
          </div>
          <div className="sleep-hero-sub">
            {sleepTimerMode === 'off' ? '选择下方时长自动暂停播放' : '睡眠定时运行中'}
          </div>
        </div>

        <div className="sys-group sys-group-pad">
          <div className="sleep-pill-grid">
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
        </div>

        <div className="sys-footnote">原生后台定时，锁屏自动淡出</div>
      </div>
    );
  }

  if (settingsSubPage === 'lyrics') {
    return (
      <div className="settings-subpage form-stack" key="lyrics" style={{ gap: 12, paddingBottom: 24 }}>
        <div className={`lyric-preview-box lyric-size-${lyricFontSize}`} aria-hidden="true">
          <div className="lyric-preview-active">
            {showVerbatim ? (
              <>
                <span className="lyric-preview-lit">夜空中最</span>
                <span className="lyric-preview-dim">亮的星</span>
              </>
            ) : (
              <span>夜空中最亮的星</span>
            )}
          </div>
          {showRomaji && <div className="lyric-preview-romaji">Yè kōng zhōng zuì liàng de xīng</div>}
          {showTranslation && (
            <div className="lyric-preview-tlrc">The brightest star in the night sky</div>
          )}
          <div className="lyric-preview-next">能否听清那仰望的人</div>
        </div>

        <div className="sys-group sys-group-pad">
          <div className="lyric-source-row">
            <span>当前歌词</span>
            <span role="status">{currentTrack ? lyricStatus || '加载中…' : '未选择歌曲'}</span>
          </div>
          <div className="sys-seg-head">
            <span className="sys-row-title">单曲时间校准</span>
            <output className="sys-value accent" aria-label="歌词偏移量">
              {lyricOffset > 0 ? '+' : ''}{lyricOffset} ms
            </output>
          </div>
          <div className="lyric-offset-actions">
            <button
              type="button"
              className="tap"
              disabled={!currentTrack || lyricOffset <= -5000}
              onClick={() => setLyricOffset(Math.max(-5000, lyricOffset - 100))}
            >
              延后 100 ms
            </button>
            <button
              type="button"
              className="tap"
              disabled={!currentTrack || lyricOffset === 0}
              onClick={() => setLyricOffset(0)}
            >
              重置
            </button>
            <button
              type="button"
              className="tap"
              disabled={!currentTrack || lyricOffset >= 5000}
              onClick={() => setLyricOffset(Math.min(5000, lyricOffset + 100))}
            >
              提前 100 ms
            </button>
          </div>
        </div>

        <div className="sys-group">
          <SysToggleRow
            title="逐字流光"
            checked={showVerbatim}
            onChange={(v) => setPreference('showVerbatim', v)}
          />
          <SysToggleRow
            title="低功耗模式"
            rightTag="降低动画帧率"
            checked={lyricLowPower}
            onChange={(v) => setPreference('lyricLowPower', v)}
          />
          <SysToggleRow
            title="中文翻译"
            checked={showTranslation}
            onChange={(v) => setPreference('showTranslation', v)}
          />
          <SysToggleRow
            title="日韩罗马音"
            checked={showRomaji}
            onChange={(v) => setPreference('showRomaji', v)}
          />
        </div>

        <div className="sys-group sys-group-pad">
          <div className="sys-seg-head">
            <span className="sys-row-title">歌词字号</span>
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
      </div>
    );
  }

  if (settingsSubPage === 'gestures') {
    return (
      <div className="settings-subpage form-stack" key="gestures" style={{ gap: 14, paddingBottom: 24 }}>
        <div className="sys-group">
          <SysToggleRow
            title="双击舞台快捷收藏"
            checked={doubleTap}
            onChange={(v) => useAppearance.setState({ doubleTap: v })}
          />
          <SysToggleRow
            title="长按舞台管理歌单"
            checked={longPress}
            onChange={(v) => useAppearance.setState({ longPress: v })}
          />
        </div>

        <div className="sys-section">
          <div className="sys-section-label">快捷手势</div>
          <div className="sys-group">
            <div className="sys-static-row">
              <span className="sys-row-title">左右滑舞台</span>
              <span className="sys-value">切歌</span>
            </div>
            <div className="sys-static-row">
              <span className="sys-row-title">左滑 / 右滑歌曲</span>
              <span className="sys-value">下一首 / 喜欢</span>
            </div>
            <div className="sys-static-row">
              <span className="sys-row-title">长按歌曲 / 搜索键</span>
              <span className="sys-value">多选 / 弹键盘</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (settingsSubPage === 'syncNodes') {
    return (
      <div className="settings-subpage form-stack" key="syncNodes" style={{ gap: 14, paddingBottom: 24 }}>
        <div className="sys-group">
          <div className="sys-static-row">
            <span className="sys-row-title">当前节点</span>
            <span className={`sys-sync-pill ${isFailover ? 'warn' : 'ok'}`}>
              <i className="sys-sync-dot" />
              {isFailover ? '备用节点接管中' : '主节点'}
            </span>
          </div>
          <div className="sys-static-row">
            <span className="node-url-text">{activeSyncUrl}</span>
          </div>
          {syncHealthRow}
        </div>

        <div className="sys-section">
          <div className="sys-section-label">备用同步节点</div>
          <div className="sys-group">
            {backupSyncUrls.length > 0 ? (
              backupSyncUrls.map((url) => (
                <div key={url} className="node-item-row">
                  <span className="node-url-text">{url}</span>
                  <button
                    type="button"
                    className="icon-btn ghost tap"
                    style={{ width: 28, height: 28, flexShrink: 0 }}
                    aria-label={`移除节点 ${url}`}
                    onClick={() => onRemoveBackupNode(url)}
                  >
                    <IconClose size={14} />
                  </button>
                </div>
              ))
            ) : (
              <div className="sys-static-row">
                <span className="sys-value">暂未配置备用节点</span>
              </div>
            )}
          </div>

          <form className="node-add-row" onSubmit={onAddBackupNode}>
            <input
              className="field"
              type="url"
              value={newNodeUrl}
              onChange={(e) => setNewNodeUrl(e.target.value)}
              placeholder="https://sync-backup.example.com/api/v1"
              style={{ flex: 1, minWidth: 0, height: 40, fontSize: 13 }}
            />
            <button
              type="submit"
              className="primary-btn tap"
              disabled={!newNodeUrl.trim()}
              style={{ height: 40, padding: '0 16px', flexShrink: 0, fontSize: 13 }}
            >
              添加
            </button>
          </form>
        </div>

        {developerCard}
      </div>
    );
  }

  if (settingsSubPage === 'storage') {
    return (
      <div className="settings-subpage form-stack" key="storage" style={{ gap: 12, paddingBottom: 24 }}>
        <div className="sys-group">
          <div className="sys-action-row">
            <div className="sys-action-meta">
              <span className="sys-row-title">音频缓存</span>
              <span className="sys-value">{formatBytesMb(cacheStats.audioBytes)}</span>
            </div>
            <button
              type="button"
              className="pill-btn tap"
              style={{ height: 30, padding: '0 12px', flexShrink: 0 }}
              onClick={() => {
                clearAudioCache();
                refreshCacheSummary();
              }}
            >
              清理
            </button>
          </div>

          <div className="sys-action-row">
            <div className="sys-action-meta">
              <span className="sys-row-title">歌单与歌词缓存</span>
              <span className="sys-value">
                {cacheStats.playlistCount} 歌单 · {cacheStats.lyricCount} 歌词
              </span>
            </div>
            <button
              type="button"
              className="pill-btn tap"
              style={{ height: 30, padding: '0 12px', flexShrink: 0 }}
              onClick={() => {
                void clearMetadataCache().then(refreshCacheSummary);
              }}
            >
              清理
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (settingsSubPage === 'updates') {
    return (
      <div className="settings-subpage form-stack" key="updates" style={{ gap: 14, paddingBottom: 24 }}>
        <div className="sys-group update-hero-card">
          <div className="update-hero-icon" aria-hidden="true">
            <IconDisc size={26} />
          </div>
          <div className="update-hero-name">CPlayer</div>
          <div className="update-hero-ver">v{APP_VERSION}</div>

          <button
            type="button"
            className="primary-btn tap"
            style={{ height: 38, padding: '0 22px', marginTop: 6 }}
            disabled={checkingUpdate}
            onClick={() => void onCheckUpdate()}
          >
            <IconRefresh size={14} />
            <span>{checkingUpdate ? '检查中...' : '检查更新'}</span>
          </button>

          {updateCheckError && (
            <div style={{ fontSize: 12, color: '#fca5a5', textAlign: 'center' }}>
              {updateCheckError}
            </div>
          )}

          {updateInfo && !updateInfo.hasUpdate && (
            <div className="sys-value" style={{ marginTop: 2 }}>
              {updateInfo.noPublishedRelease
                ? `当前 v${APP_VERSION} · 暂无发布版本`
                : `已是最新版本 v${APP_VERSION}`}
            </div>
          )}
        </div>

        {updateInfo?.hasUpdate && (
          <div className="sys-group sys-group-pad">
            <UpdateDownloadControls compact />
          </div>
        )}

        <button
          type="button"
          className="version-footer"
          data-testid="version-footer"
          onClick={onVersionTap}
        >
          CPlayer Native · v{APP_VERSION}
        </button>

        {developerCard}
      </div>
    );
  }

  // Settings Home (settingsSubPage === null)
  return (
    <div className="form-stack" style={{ gap: 12, paddingBottom: 24 }}>
      {/* Top Account & Sync Mini-Card */}
      <div className="sys-group">
        <button
          type="button"
          className="sys-row sys-account-row tap-soft"
          onClick={() => openSheet('account')}
        >
          <span className="sys-account-avatar" aria-hidden="true">
            {user ? user.username.slice(0, 1).toUpperCase() : <IconUser size={17} />}
          </span>
          <span className="sys-row-title" style={{ fontWeight: 600 }}>
            {user ? user.username : '登录 CPlayerSync'}
          </span>
          <span className="sys-row-right">
            <span className={`sys-sync-pill ${accountSyncBadge.tone}`}>
              <i className="sys-sync-dot" />
              {accountSyncBadge.label}
            </span>
            <IconChevronRight size={15} />
          </span>
        </button>
        {syncHealthRow}
      </div>

      {/* Group 1: 核心体验 */}
      <div className="sys-group" data-testid="settings-group-core">
        <SysNavRow
          icon={<IconPalette size={16} />}
          tone="orange"
          title="外观与播放页"
          value={`${PLAYER_STYLE_LABELS[playerStyle]} · ${BG_MODE_LABELS[bgMode]}`}
          onClick={() => setSettingsSubPage('appearance')}
        />
        <SysNavRow
          icon={<IconSliders size={16} />}
          tone="blue"
          title="音质与播放"
          value={currentSourceQualitySummary}
          onClick={() => setSettingsSubPage('playback')}
        />
        <SysNavRow
          icon={<IconMoon size={16} />}
          tone="violet"
          title="睡眠定时"
          value={sleepSummary}
          onClick={() => setSettingsSubPage('sleep')}
        />
      </div>

      {/* Group 2: 显示与操控 */}
      <div className="sys-group" data-testid="settings-group-display">
        <SysNavRow
          icon={<IconLyrics size={16} />}
          tone="green"
          title="歌词显示"
          value={lyricSummary}
          onClick={() => setSettingsSubPage('lyrics')}
        />
        <SysNavRow
          icon={<IconSparkles size={16} />}
          tone="pink"
          title="交互手势"
          value={gestureSummary}
          onClick={() => setSettingsSubPage('gestures')}
        />
      </div>

      {/* Group 3: 数据与网络 */}
      <div className="sys-group" data-testid="settings-group-network">
        <SysNavRow
          icon={<IconCloud size={16} />}
          tone="cyan"
          title="同步与容灾"
          value={syncNodeSummary}
          onClick={() => setSettingsSubPage('syncNodes')}
        />
        <SysNavRow
          icon={<IconDatabase size={16} />}
          tone="amber"
          title="存储与缓存"
          value={formatBytesMb(cacheStats.audioBytes)}
          onClick={() => setSettingsSubPage('storage')}
        />
      </div>

      {/* Group 4: 系统 */}
      <div className="sys-group" data-testid="settings-group-system">
        <SysNavRow
          icon={<IconRefresh size={16} />}
          tone="slate"
          title="关于与更新"
          value={updateInfo?.hasUpdate ? '有新版本' : `v${APP_VERSION}`}
          valueAccent={Boolean(updateInfo?.hasUpdate)}
          onClick={() => setSettingsSubPage('updates')}
        />
      </div>

      <button
        type="button"
        className="version-footer"
        data-testid="version-footer"
        onClick={onVersionTap}
      >
        CPlayer Native · v{APP_VERSION}
      </button>

      {developerCard}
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
