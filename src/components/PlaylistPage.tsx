import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  HISTORY_LIMIT,
  libraryScope,
  listeningHistory,
  orderPlaylists,
  pinnedPlaylists,
  playlistOrder,
  savePins,
  selectedTracks,
  subscribeHistory,
} from '../services/listeningHistory';
import '../styles/library.css';
import { triggerHaptic } from '../services/transport';
import { usePlayerStore } from '../stores/usePlayerStore';
import { SwipeTrackRow } from './SwipeTrackRow';
import { TrackCover } from './TrackCover';
import { songSourceOf } from '../types/music';
import {
  IconCheck,
  IconClose,
  IconCloud,
  IconEdit,
  IconMore,
  IconPlus,
  IconSearch,
  IconSettings,
} from './Icons';

const PAGE_CHUNK = 80;
export const PLAYLIST_ORDER_EVENT = 'cplayer:playlist-order-changed';
export const BATCH_ADD_DONE_EVENT = 'cplayer:batch-add-done';

let batchSourceCloudId: string | null = null;
let trackActionOpenedFromHistory = false;

export function getBatchSourceCloudId(): string | null {
  return batchSourceCloudId;
}

export function getTrackActionOpenedFromHistory(): boolean {
  return trackActionOpenedFromHistory;
}

export function resetTrackActionContext(): void {
  trackActionOpenedFromHistory = false;
}

export function PlaylistPage() {
  const scope = usePlayerStore(s => libraryScope(s.user));
  return <PlaylistLibrary key={scope} />;
}

function PlaylistLibrary() {
  const user = usePlayerStore((s) => s.user);
  const syncStatus = usePlayerStore((s) => s.syncStatus);
  const pendingAddCount = usePlayerStore((s) => s.pendingAddCount);
  const sleepTimerMode = usePlayerStore((s) => s.sleepTimerMode);
  const lists = usePlayerStore((s) => s.cloudPlaylists);
  const playlistCovers = usePlayerStore((s) => s.playlistCovers);

  const [pins, setPins] = useState(() => pinnedPlaylists(user));
  const [customOrder, setCustomOrder] = useState(() => playlistOrder(user));
  const cloudPlaylists = useMemo(
    () => orderPlaylists(lists, pins, customOrder),
    [lists, pins, customOrder],
  );

  const [history, setHistory] = useState(false);
  const recent = useSyncExternalStore(subscribeHistory, () => listeningHistory(user));
  const activePlaylistKey = usePlayerStore((s) => (history ? 'history' : s.activePlaylistKey));
  const activePlaylistName = usePlayerStore((s) => (history ? '最近播放' : s.activePlaylistName));
  const activePlaylistTracks = usePlayerStore((s) => (history ? recent : s.activePlaylistTracks));
  const activeCloudPlaylistId = usePlayerStore((s) => (history ? null : s.activeCloudPlaylistId));
  const activeNeteasePlaylistId = usePlayerStore((s) => (history ? null : s.activeNeteasePlaylistId));
  const loadingPlaylist = usePlayerStore((s) => !history && s.loadingPlaylist);
  const showToast = usePlayerStore((s) => s.showToast);

  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [removingBatch, setRemovingBatch] = useState(false);
  const chosen = useMemo(
    () => (selection ? selectedTracks(activePlaylistTracks, selection) : []),
    [selection, activePlaylistTracks],
  );
  const pinned = !!activeCloudPlaylistId && pins.includes(activeCloudPlaylistId);

  useEffect(() => {
    const onOrderChanged = () => {
      setPins(pinnedPlaylists(user));
      setCustomOrder(playlistOrder(user));
    };
    const onBatchAddDone = () => {
      setSelection(null);
    };
    window.addEventListener(PLAYLIST_ORDER_EVENT, onOrderChanged);
    window.addEventListener(BATCH_ADD_DONE_EVENT, onBatchAddDone);
    return () => {
      window.removeEventListener(PLAYLIST_ORDER_EVENT, onOrderChanged);
      window.removeEventListener(BATCH_ADD_DONE_EVENT, onBatchAddDone);
    };
  }, [user]);

  const togglePin = () => {
    if (!activeCloudPlaylistId) return;
    const rest = pins.filter((id) => id !== activeCloudPlaylistId);
    const next = pinned ? rest : [activeCloudPlaylistId, ...rest];
    setPins(next);
    if (!savePins(user, next)) showToast('本机存储不可用，置顶仅本次有效');
    else showToast(pinned ? '已取消置顶' : '已在本机置顶');
    window.dispatchEvent(new Event(PLAYLIST_ORDER_EVENT));
  };

  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);

  const selectCloudPlaylist = usePlayerStore((s) => s.selectCloudPlaylist);
  const saveImportedPlaylistToCloud = usePlayerStore((s) => s.saveImportedPlaylistToCloud);
  const playTrackList = usePlayerStore((s) => s.playTrackList);
  const playNextInQueue = usePlayerStore((s) => s.playNextInQueue);
  const enqueueTracksNext = usePlayerStore((s) => s.enqueueTracksNext);
  const toggleFavorite = usePlayerStore((s) => s.toggleFavorite);
  const removeTracksFromCloudPlaylist = usePlayerStore((s) => s.removeTracksFromCloudPlaylist);
  const openSheet = usePlayerStore((s) => s.openSheet);
  const openBatchAddSheet = usePlayerStore((s) => s.openBatchAddSheet);

  const isQQPlaylist = !history && activePlaylistKey.startsWith('qq:');

  const [filterQuery, setFilterQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_CHUNK);
  const [savingToCloud, setSavingToCloud] = useState(false);
  const [isListScrolling, setIsListScrolling] = useState(false);
  const [draggingThumb, setDraggingThumb] = useState(false);
  const [scrubPreview, setScrubPreview] = useState<{
    index: number;
    total: number;
    title: string;
  } | null>(null);

  const listRef = useRef<HTMLDivElement | null>(null);
  const activeRowRef = useRef<HTMLDivElement | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const scrollIdleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const thumbDragRef = useRef<{
    id: number;
    ratio: number;
    lastHapticBucket: number;
  } | null>(null);

  useEffect(() => {
    setFilterQuery('');
    setVisibleCount(PAGE_CHUNK);
    setSelection(null);
    listRef.current?.scrollTo({ top: 0 });
  }, [activePlaylistKey]);

  const filteredEntries = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    const mapped = activePlaylistTracks.map((track, originalIndex) => ({
      track,
      originalIndex,
    }));
    if (!q) return mapped;
    return mapped.filter(
      ({ track }) =>
        track.name.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        (track.album && track.album.toLowerCase().includes(q)),
    );
  }, [activePlaylistTracks, filterQuery]);

  const allSelected =
    !!selection &&
    filteredEntries.length > 0 &&
    filteredEntries.every(({ track }) => selection.has(String(track.id)));

  const changeSelection = (ids: string[], select: boolean) => {
    setSelection((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (select) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  // Expand progressive window if active track is below initial chunk so auto-scroll finds it
  useEffect(() => {
    if (!currentTrack || filterQuery.trim()) return;
    const idx = filteredEntries.findIndex(
      ({ track }) => String(track.id) === String(currentTrack.id),
    );
    if (idx >= visibleCount) {
      setVisibleCount(Math.min(filteredEntries.length, idx + 40));
    }
  }, [currentTrack?.id, filteredEntries, visibleCount, filterQuery]);

  // Automatically locate the currently playing track when opening/switching a playlist
  useEffect(() => {
    if (!currentTrack || filterQuery.trim() || history || selection) return;
    const t = setTimeout(() => {
      const scroller = listRef.current;
      const row = activeRowRef.current;
      if (!scroller || !row) return;
      const targetTop = row.offsetTop - scroller.clientHeight * 0.25;
      scroller.scrollTo({ top: Math.max(0, targetTop), behavior: 'auto' });
    }, 60);
    return () => clearTimeout(t);
  }, [activePlaylistKey, activePlaylistTracks.length, currentTrack?.id, filterQuery, history, !!selection]);

  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleCount),
    [filteredEntries, visibleCount],
  );

  const showFastScroll = !loadingPlaylist && filteredEntries.length > 10;

  const positionThumbAtRatio = useCallback((ratio: number) => {
    const rail = railRef.current;
    const thumb = thumbRef.current;
    if (!rail || !thumb) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    const pad = 8;
    const thumbH = thumb.offsetHeight || 44;
    const travel = Math.max(0, rail.clientHeight - pad * 2 - thumbH);
    const y = pad + clamped * travel;
    thumb.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0)`;
  }, []);

  const syncThumbFromScroll = useCallback(() => {
    if (thumbDragRef.current) return;
    const el = listRef.current;
    if (!el || filteredEntries.length === 0) return;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    if (maxScroll <= 0) {
      positionThumbAtRatio(0);
      return;
    }
    const loadedFrac = Math.min(1, visibleCount / filteredEntries.length);
    const ratio = (el.scrollTop / maxScroll) * loadedFrac;
    positionThumbAtRatio(ratio);
  }, [filteredEntries.length, positionThumbAtRatio, visibleCount]);

  useEffect(() => {
    syncThumbFromScroll();
  }, [syncThumbFromScroll, activePlaylistKey]);

  useLayoutEffect(() => {
    const drag = thumbDragRef.current;
    const el = listRef.current;
    if (!drag || !el) return;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    el.scrollTop = drag.ratio * maxScroll;
    positionThumbAtRatio(drag.ratio);
  }, [visibleCount, positionThumbAtRatio]);

  useEffect(() => {
    return () => {
      if (scrollIdleRef.current) clearTimeout(scrollIdleRef.current);
    };
  }, []);

  const applyThumbDragAt = (clientY: number, pointerId: number) => {
    const rail = railRef.current;
    const el = listRef.current;
    if (!rail || !el || filteredEntries.length === 0) return;

    const rect = rail.getBoundingClientRect();
    const pad = 8;
    const thumbH = thumbRef.current?.offsetHeight || 44;
    const travel = Math.max(1, rect.height - pad * 2 - thumbH);
    const ratio = Math.max(0, Math.min(1, (clientY - rect.top - pad - thumbH / 2) / travel));

    if (visibleCount < filteredEntries.length) {
      setVisibleCount(filteredEntries.length);
    }

    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    el.scrollTop = ratio * maxScroll;
    positionThumbAtRatio(ratio);

    const targetIdx = Math.min(
      filteredEntries.length - 1,
      Math.max(0, Math.round(ratio * (filteredEntries.length - 1))),
    );
    const bucket = Math.floor(ratio * 20);
    if (thumbDragRef.current && thumbDragRef.current.id === pointerId) {
      thumbDragRef.current.ratio = ratio;
      if (bucket !== thumbDragRef.current.lastHapticBucket) {
        thumbDragRef.current.lastHapticBucket = bucket;
        void triggerHaptic('selection');
      }
    }

    const targetTrack = filteredEntries[targetIdx]?.track;
    setScrubPreview({
      index: targetIdx + 1,
      total: filteredEntries.length,
      title: targetTrack?.name || '',
    });
  };

  const onThumbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!showFastScroll) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    thumbDragRef.current = { id: e.pointerId, ratio: 0, lastHapticBucket: -1 };
    setDraggingThumb(true);
    setIsListScrolling(true);
    void triggerHaptic('light');
    applyThumbDragAt(e.clientY, e.pointerId);
  };

  const onThumbPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = thumbDragRef.current;
    if (!drag || drag.id !== e.pointerId) return;
    e.stopPropagation();
    applyThumbDragAt(e.clientY, e.pointerId);
  };

  const onThumbPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = thumbDragRef.current;
    if (!drag || drag.id !== e.pointerId) return;
    e.stopPropagation();
    thumbDragRef.current = null;
    setDraggingThumb(false);
    setScrubPreview(null);
    if (scrollIdleRef.current) clearTimeout(scrollIdleRef.current);
    scrollIdleRef.current = setTimeout(() => setIsListScrolling(false), 900);
  };

  const handleListScroll = () => {
    const el = listRef.current;
    if (!el) return;
    if (visibleCount < filteredEntries.length) {
      const remaining = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (remaining < 360) {
        setVisibleCount((prev) => Math.min(filteredEntries.length, prev + PAGE_CHUNK));
      }
    }
    syncThumbFromScroll();
    setIsListScrolling(true);
    if (scrollIdleRef.current) clearTimeout(scrollIdleRef.current);
    scrollIdleRef.current = setTimeout(() => {
      if (!thumbDragRef.current) setIsListScrolling(false);
    }, 900);
  };

  const onSaveImported = async () => {
    setSavingToCloud(true);
    try {
      await saveImportedPlaylistToCloud();
    } finally {
      setSavingToCloud(false);
    }
  };

  const onBatchRemove = async () => {
    if (!activeCloudPlaylistId || !chosen.length || removingBatch) return;
    setRemovingBatch(true);
    try {
      const ok = await removeTracksFromCloudPlaylist(
        activeCloudPlaylistId,
        chosen.map((t) => t.id),
      );
      if (ok) setSelection(null);
    } finally {
      setRemovingBatch(false);
    }
  };

  const statusText = !user
    ? '点击登录'
    : syncStatus === 'syncing'
      ? '同步中...'
      : syncStatus === 'conflict'
        ? '待处理冲突'
        : pendingAddCount > 0
          ? `${pendingAddCount} 首待同步`
          : syncStatus === 'offline'
            ? '离线镜像'
            : '云端已同步';

  const statusDotColor = !user
    ? 'rgba(255,255,255,0.4)'
    : syncStatus === 'conflict'
      ? '#fb7185'
      : pendingAddCount > 0 || syncStatus === 'offline'
        ? '#f59e0b'
        : '#34d399';

  const activeCustomCover = activeCloudPlaylistId ? playlistCovers[activeCloudPlaylistId] : undefined;

  return (
    <section className="page" data-page="1">
      <div className="page-header">
        <h2 className="page-title">歌单</h2>
        <div className="top-bar-actions">
          <button
            type="button"
            className="pill-btn tap"
            onClick={() => openSheet('account')}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: statusDotColor,
              }}
            />
            <span>{statusText}</span>
          </button>

          <button
            type="button"
            className="icon-btn tap"
            aria-label="应用设置"
            onClick={() => openSheet('settings')}
          >
            <IconSettings size={18} />
            {sleepTimerMode !== 'off' && <span className="timer-dot" />}
          </button>
        </div>
      </div>

      {/* Keep import reachable even with many cloud playlists. */}
      <div className="chip-row">
        <button
          type="button"
          className={`chip tap ${history ? 'active' : ''}`}
          aria-pressed={history}
          onClick={() => setHistory(!history)}
        >
          最近播放 <span style={{ opacity: 0.7 }}>{recent.length}</span>
        </button>
        <button
          type="button"
          className={`chip tap ${!history && (isQQPlaylist || activeNeteasePlaylistId) ? 'active' : ''}`}
          onClick={() => {
            setHistory(false);
            openSheet('importPlaylist');
          }}
        >
          <IconPlus size={14} />
          <span>导入歌单</span>
        </button>
        {cloudPlaylists.map((pl) => {
          const isAct = !history && activePlaylistKey === `cloud:${pl.id}`;
          const customCover = playlistCovers[pl.id];
          return (
            <button
              key={pl.id}
              type="button"
              className={`chip tap ${isAct ? 'active' : ''}`}
              onClick={() => {
                setHistory(false);
                void selectCloudPlaylist(pl.id);
              }}
            >
              {customCover && (
                <img
                  className="chip-cover-thumb"
                  src={customCover}
                  alt=""
                />
              )}
              {pins.includes(pl.id) && <span aria-label="已置顶">↑</span>}
              <span>{pl.name}</span>
              <span style={{ opacity: 0.65, fontSize: 11 }}>{pl.trackCount}</span>
            </button>
          );
        })}

        <button
          type="button"
          className="chip tap"
          onClick={() => {
            setHistory(false);
            openSheet('createPlaylist');
          }}
        >
          <IconPlus size={14} />
          <span>新建云歌单</span>
        </button>
      </div>

      {/* In-Playlist Filter & Management Toolbar */}
      {(activePlaylistTracks.length > 0 || activeCloudPlaylistId) && !loadingPlaylist && (
        <div className="playlist-toolbar library-toolbar">
          {activeCustomCover && !selection && (
            <button
              type="button"
              className="playlist-cover-btn tap"
              aria-label="编辑歌单封面与设置"
              onClick={() => openSheet('playlistManage')}
            >
              <img src={activeCustomCover} alt={activePlaylistName} />
            </button>
          )}
          <div className="filter-input-wrap">
            <IconSearch size={14} />
            <input
              type="search"
              value={filterQuery}
              onChange={(e) => {
                setFilterQuery(e.target.value);
                setVisibleCount(PAGE_CHUNK);
              }}
              placeholder={`筛选「${activePlaylistName}」(${activePlaylistTracks.length})...`}
              autoComplete="off"
            />
            {filterQuery && (
              <button
                type="button"
                className="icon-btn ghost tap"
                style={{ width: 22, height: 22 }}
                aria-label="清空筛选"
                onClick={() => setFilterQuery('')}
              >
                <IconClose size={12} />
              </button>
            )}
          </div>

          <div className="library-toolbar-actions">
            {!!activePlaylistTracks.length && (
              <button
                type="button"
                className="pill-btn tap library-action"
                onClick={() => setSelection(selection ? null : new Set())}
              >
                {selection ? '取消' : '多选'}
              </button>
            )}
            {history && !selection && recent.length > 0 && (
              <button
                type="button"
                className="pill-btn tap library-action"
                onClick={() => openSheet('confirmClearHistory')}
              >
                清空
              </button>
            )}
            {activeCloudPlaylistId && !selection && (
              <button
                type="button"
                className="pill-btn tap library-action"
                aria-pressed={pinned}
                onClick={togglePin}
              >
                {pinned ? '取消置顶' : '置顶'}
              </button>
            )}
            {activeCloudPlaylistId && !selection && (
              <button
                type="button"
                className="pill-btn tap library-action-icon"
                aria-label="管理歌单"
                onClick={() => openSheet('playlistManage')}
              >
                <IconEdit size={13} />
              </button>
            )}

            {!selection && (activeNeteasePlaylistId || isQQPlaylist) && (
              <button
                type="button"
                className="pill-btn tap library-action"
                disabled={savingToCloud}
                onClick={() => void onSaveImported()}
              >
                <IconCloud size={14} />
                <span>{savingToCloud ? '保存中...' : '存为云歌单'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {selection && (
        <div className="playlist-toolbar library-batch">
          <div className="library-batch-left">
            <button
              type="button"
              className="pill-btn tap library-action"
              disabled={!filteredEntries.length}
              onClick={() =>
                changeSelection(
                  filteredEntries.map(({ track }) => String(track.id)),
                  !allSelected,
                )
              }
            >
              {allSelected ? '取消全选' : filterQuery.trim() ? '全选结果' : '全选'}
            </button>
            <span className="library-batch-count">已选 {chosen.length} 首</span>
          </div>
          <div className="library-batch-actions">
            <button
              type="button"
              className="pill-btn tap library-action"
              disabled={!chosen.length}
              onClick={() => {
                enqueueTracksNext(chosen);
                setSelection(null);
              }}
            >
              下一首
            </button>
            <button
              type="button"
              className="pill-btn tap library-action"
              disabled={!chosen.length}
              onClick={() => {
                if (!user) return openSheet('account');
                if (!cloudPlaylists.some((pl) => pl.id !== activeCloudPlaylistId)) {
                  return showToast('请先创建其他云歌单');
                }
                batchSourceCloudId = activeCloudPlaylistId;
                openBatchAddSheet(chosen);
              }}
            >
              加入歌单
            </button>
            {activeCloudPlaylistId && (
              <button
                type="button"
                className="pill-btn tap library-action library-action-danger"
                disabled={!chosen.length || removingBatch}
                onClick={() => void onBatchRemove()}
              >
                {removingBatch ? '移出中...' : '移出'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Track List + Draggable Dynamic Fast-Scroll Thumb */}
      <div className="track-list-wrap">
        <div
          ref={listRef}
          className="track-list"
          style={{ position: 'relative' }}
          onScroll={handleListScroll}
        >
          {loadingPlaylist ? (
            <div className="empty-box">
              <span className="spinner" />
              <span>正在加载歌单...</span>
            </div>
          ) : visibleEntries.length > 0 ? (
            <>
              {visibleEntries.map(({ track, originalIndex }) => {
                const isCur = currentTrack && String(currentTrack.id) === String(track.id);
                const src = songSourceOf(track.id);
                const checked = selection?.has(String(track.id));
                const toggle = () => changeSelection([String(track.id)], !checked);
                return (
                  <SwipeTrackRow
                    key={`${track.id}-${originalIndex}`}
                    rowRef={isCur ? activeRowRef : undefined}
                    className={`track-row tap-soft ${isCur ? 'playing' : ''}`}
                    disabled={Boolean(selection)}
                    leftActionLabel="下一首"
                    rightActionLabel="喜欢"
                    onSwipeLeft={() => playNextInQueue(track)}
                    onSwipeRight={() => void toggleFavorite(track)}
                    onLongPress={() => setSelection(new Set([String(track.id)]))}
                    onClick={() => {
                      if (selection) return toggle();
                      if (history) {
                        return void playTrackList(activePlaylistTracks, originalIndex, {
                          kind: 'history',
                        });
                      }
                      void playTrackList(activePlaylistTracks, originalIndex, {
                        kind: activeCloudPlaylistId ? 'cloud' : isQQPlaylist ? undefined : 'netease',
                        playlistId: activeCloudPlaylistId,
                      });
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
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {track.name}
                        </span>
                      </div>
                      <div className="track-sub">
                        {track.artist}
                        {track.album ? ` · ${track.album}` : ''}
                      </div>
                    </div>
                    {selection ? (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        aria-label={`选择 ${track.name}`}
                        className="library-check tap"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggle();
                        }}
                      >
                        {checked && <IconCheck size={16} />}
                      </button>
                    ) : history ? (
                      <>
                        <button
                          type="button"
                          className="icon-btn ghost tap"
                          aria-label={`添加到歌单：${track.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!user) return openSheet('account');
                            openSheet('addToPlaylist', track);
                          }}
                        >
                          <IconPlus size={16} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn ghost tap"
                          aria-label={`更多操作：${track.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            trackActionOpenedFromHistory = true;
                            openSheet('trackAction', track);
                          }}
                        >
                          <IconMore size={16} />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="icon-btn ghost tap"
                        aria-label="更多操作"
                        onClick={(e) => {
                          e.stopPropagation();
                          trackActionOpenedFromHistory = false;
                          openSheet('trackAction', track);
                        }}
                      >
                        <IconMore size={16} />
                      </button>
                    )}
                  </SwipeTrackRow>
                );
              })}

              {visibleCount < filteredEntries.length && (
                <div style={{ display: 'flex', justifyContent: 'center', padding: '12px 0' }}>
                  <button
                    type="button"
                    className="pill-btn tap"
                    onClick={() =>
                      setVisibleCount((prev) => Math.min(filteredEntries.length, prev + PAGE_CHUNK))
                    }
                  >
                    已显示 {visibleEntries.length} / {filteredEntries.length} 首 · 加载更多
                  </button>
                </div>
              )}
            </>
          ) : activePlaylistTracks.length > 0 && filterQuery.trim() ? (
            <div className="empty-box">
              <span>未找到匹配「{filterQuery.trim()}」的歌曲</span>
              <button
                type="button"
                className="pill-btn tap"
                onClick={() => setFilterQuery('')}
              >
                清空筛选
              </button>
            </div>
          ) : history ? (
            <div className="empty-box">
              <span>还没有播放记录</span>
              <span>本机保留最近播放的 {HISTORY_LIMIT} 首歌曲</span>
            </div>
          ) : (
            <div className="empty-box">
              <span>{activePlaylistName || '暂无歌单'}</span>
              <span style={{ fontSize: 12, opacity: 0.72 }}>
                {user
                  ? '导入 QQ 音乐、网易云歌单，或新建云歌单'
                  : '登录 CPlayerSync 账号以同步云歌单并解锁无损播放'}
              </span>
              <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
                {!user ? (
                  <button
                    type="button"
                    className="primary-btn tap"
                    onClick={() => openSheet('account')}
                  >
                    登录 CPlayerSync
                  </button>
                ) : (
                  <button
                    type="button"
                    className="primary-btn tap"
                    onClick={() => openSheet('importPlaylist')}
                  >
                    导入歌单
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {showFastScroll && (
          <div
            ref={railRef}
            className={`playlist-fastscroll-rail ${isListScrolling || draggingThumb ? 'active' : ''} ${draggingThumb ? 'dragging' : ''}`}
            data-testid="playlist-fastscroll"
            aria-label="歌单快速定位滑块"
            onPointerDown={onThumbPointerDown}
            onPointerMove={onThumbPointerMove}
            onPointerUp={onThumbPointerUp}
            onPointerCancel={onThumbPointerUp}
          >
            <div ref={thumbRef} className="playlist-fastscroll-thumb">
              <span className="fastscroll-pill" />
              {draggingThumb && scrubPreview && (
                <div className="fastscroll-bubble" data-testid="fastscroll-bubble">
                  <span className="fastscroll-count">
                    {scrubPreview.index} / {scrubPreview.total}
                  </span>
                  {scrubPreview.title && (
                    <span className="fastscroll-title">{scrubPreview.title}</span>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
