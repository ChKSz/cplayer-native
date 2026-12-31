import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { findActiveLyricIndex } from '../services/lyrics';
import '../styles/lyric-motion.css';
import { getAdjacentIndices } from '../services/queueOrder';
import { triggerHaptic } from '../services/transport';
import { DiscGestures } from '../services/discGestures';
import { useAppearance } from '../stores/appearance';
import {
  getPreciseAudioTime,
  trackCoverOrFallback,
  usePlayerStore,
} from '../stores/usePlayerStore';
import { QUALITY_OPTIONS, songSourceOf, type LyricLine, type Track } from '../types/music';
import {
  IconChevronDown,
  IconClose,
  IconHeart,
  IconLyrics,
  IconMore,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconRepeat,
  IconSettings,
  IconUser,
} from './Icons';

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const s = Math.floor(sec);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function lyricSeekTime(lineTime: number, offsetSec: number, duration: number) {
  const target = Math.max(0, lineTime - offsetSec);
  return duration > 0 ? Math.min(duration, target) : target;
}

// A start-only LRC gives no reliable end time. Avoid counting down over a sustained note.
export function lyricCountdown(lines: LyricLine[], active: number, time: number) {
  const next = lines[active + 1];
  if (!next || time >= next.time) return 0;
  const current = lines[active];
  let end = 0;
  if (current) {
    if (!current.duration && !current.words?.length) return 0;
    end = current.time + (current.duration ?? 0);
    for (const word of current.words ?? []) end = Math.max(end, word.startTime + word.duration);
  }
  return time >= end && next.time - end >= 4 ? Math.ceil(next.time - time) : 0;
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return reduced;
}

interface LyricRowProps {
  line: LyricLine;
  index: number;
  isActive: boolean;
  depthClass: string;
  fixedTime: number | null;
  offsetSec: number;
  lowPower: boolean;
  showVerbatim: boolean;
  showTranslation: boolean;
  showRomaji: boolean;
  lineRefs: MutableRefObject<(HTMLDivElement | null)[]>;
}

/**
 * Renders one lyric line.
 * Memoized so regular playback time ticks never re-render unchanged lines or fight
 * the 60fps verbatim syllable RAF loop (eliminating translation flicker on WebView).
 */
const LyricRow = memo(function LyricRow({
  line,
  index,
  isActive,
  depthClass,
  fixedTime,
  offsetSec,
  lowPower,
  showVerbatim,
  showTranslation,
  showRomaji,
  lineRefs,
}: LyricRowProps) {
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const hasWords = Boolean(showVerbatim && line.words && line.words.length > 0);

  useLayoutEffect(() => {
    if (!isActive || !hasWords || !line.words) return;

    const applyAtTime = (t: number) => {
      const words = line.words!;
      for (let i = 0; i < words.length; i++) {
        const span = wordRefs.current[i];
        if (!span) continue;
        const w = words[i];
        const elapsed = t - w.startTime;
        if (elapsed <= 0) {
          if (span.dataset.state !== 'future') {
            span.dataset.state = 'future';
            span.style.setProperty('--word-p', '0%');
          }
        } else if (elapsed >= w.duration) {
          if (span.dataset.state !== 'past') {
            span.dataset.state = 'past';
            span.style.setProperty('--word-p', '100%');
          }
        } else {
          const p = Math.max(0, Math.min(1, elapsed / w.duration));
          if (span.dataset.state !== 'active') span.dataset.state = 'active';
          span.style.setProperty('--word-p', `${(p * 100).toFixed(2)}%`);
        }
      }
    };

    const readPreciseTime = (): number => {
      if (fixedTime !== null) return fixedTime;
      const engineTime = getPreciseAudioTime();
      return (engineTime > 0 ? engineTime : usePlayerStore.getState().currentTime) + offsetSec;
    };

    applyAtTime(readPreciseTime());

    if (fixedTime !== null) return;

    // Avoid even waking on every vsync in battery saver mode.
    if (lowPower) {
      const timer = window.setInterval(() => {
        if (!document.hidden) applyAtTime(readPreciseTime());
      }, 50);
      return () => window.clearInterval(timer);
    }

    let rafId = 0;
    const tick = () => {
      applyAtTime(readPreciseTime());
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [hasWords, line.words, isActive, fixedTime, offsetSec, lowPower]);

  return (
    <div
      ref={(el) => {
        lineRefs.current[index] = el;
      }}
      className={`lyric-line ${depthClass}`}
    >
      <div className="lyric-main">
        {hasWords && line.words
          ? line.words.map((w, wi) => (
              <span
                key={`${wi}-${w.startTime}`}
                ref={(el) => {
                  wordRefs.current[wi] = el;
                }}
                className={w.duration >= 0.8 ? 'yrc-word sustained' : 'yrc-word'}
              >
                {w.text}
              </span>
            ))
          : line.text}
      </div>
      {showRomaji && line.romaji && <span className="lrc-romaji">{line.romaji}</span>}
      {showTranslation && line.translation && <span className="tlrc">{line.translation}</span>}
    </div>
  );
});

/** Minimalist white NetEase-style tonearm SVG proportionally anchored to --vinyl-size. */
function VinylTonearm({ engaged }: { engaged: boolean }) {
  return (
    <div
      className={`vinyl-tonearm ${engaged ? 'engaged' : ''}`}
      data-testid="vinyl-tonearm"
      aria-hidden="true"
    >
      <svg viewBox="0 0 186 204" width="100%" height="100%" fill="none">
        {/* Pivot collar */}
        <circle cx="26" cy="22" r="14" fill="rgba(255,255,255,0.20)" />
        <circle cx="26" cy="22" r="7.5" fill="#ffffff" />
        {/* Curved white tonearm shaft */}
        <path
          d="M 26 22 L 54 106 Q 58 119 70 127 L 95 144"
          stroke="#ffffff"
          strokeWidth="5.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {/* Stylus cartridge head resting squarely on black vinyl groove when engaged */}
        <g data-testid="tonearm-stylus" transform="translate(101 148) rotate(34)">
          <rect x="-11" y="-6.5" width="24" height="13" rx="3.2" fill="#ffffff" />
          <line x1="6" y1="-3.5" x2="6" y2="3.5" stroke="rgba(18,20,26,0.45)" strokeWidth="1.5" strokeLinecap="round" />
          <line x1="9.5" y1="-3.5" x2="9.5" y2="3.5" stroke="rgba(18,20,26,0.45)" strokeWidth="1.5" strokeLinecap="round" />
        </g>
      </svg>
    </div>
  );
}

export function PlayerPage() {
  const queue = usePlayerStore((s) => s.queue);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isBuffering = usePlayerStore((s) => s.isBuffering);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const playMode = usePlayerStore((s) => s.playMode);
  const quality = usePlayerStore((s) => s.qualities[songSourceOf(s.currentTrack?.id)]);
  const actualQualityText = usePlayerStore((s) => s.actualQualityText);
  const qqNative = usePlayerStore((s) => s.currentSongData?.qqNative && s.currentSongData.id === s.currentTrack?.id);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const showLyrics = usePlayerStore((s) => s.showLyrics);
  const user = usePlayerStore((s) => s.user);
  const syncStatus = usePlayerStore((s) => s.syncStatus);
  const showVerbatim = usePlayerStore((s) => s.showVerbatim);
  const offsetSec = usePlayerStore((s) => s.lyricOffset) / 1000;
  const lyricLowPower = usePlayerStore((s) => s.lyricLowPower);
  const reducedMotion = useReducedMotion();
  const quietLyrics = lyricLowPower || reducedMotion;
  const lyricVisible = usePlayerStore((s) => s.showLyrics && s.activeTab === 0 && !s.activeSheet);
  const showTranslation = usePlayerStore((s) => s.showTranslation);
  const showRomaji = usePlayerStore((s) => s.showRomaji);
  const lyricFontSize = usePlayerStore((s) => s.lyricFontSize);
  const sleepTimerMode = usePlayerStore((s) => s.sleepTimerMode);
  const savedCloudTrackIds = usePlayerStore((s) => s.savedCloudTrackIds);
  const failedTrackOffer = usePlayerStore((s) => s.failedTrackOffer);
  const fluidPalette = usePlayerStore((s) => s.fluidPalette);
  const playerStyle = useAppearance((s) => s.playerStyle);

  const setShowLyrics = usePlayerStore((s) => s.setShowLyrics);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const playPrev = usePlayerStore((s) => s.playPrev);
  const playNext = usePlayerStore((s) => s.playNext);
  const seekTo = usePlayerStore((s) => s.seekTo);
  const cyclePlayMode = usePlayerStore((s) => s.cyclePlayMode);
  const openSheet = usePlayerStore((s) => s.openSheet);
  const showToast = usePlayerStore((s) => s.showToast);
  const dismissFailedOffer = usePlayerStore((s) => s.dismissFailedOffer);
  const switchSourceForTrack = usePlayerStore((s) => s.switchSourceForTrack);

  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [userBrowsing, setUserBrowsing] = useState(false);
  const [focusedLineIdx, setFocusedLineIdx] = useState(0);
  const [draggingDisc, setDraggingDisc] = useState(false);
  const [flipAngle, setFlipAngle] = useState(() => (showLyrics ? 180 : 0));
  const [heartBurst, setHeartBurst] = useState<{ key: number; liked: boolean } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const discTrackRef = useRef<HTMLDivElement | null>(null);
  const lyricsBoxRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLDivElement | null)[]>([]);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const heartBurstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const qualityHoldRef = useRef<{
    timer: ReturnType<typeof setTimeout> | null;
    startX: number;
    startY: number;
    triggered: boolean;
    pointerId: number | null;
  }>({ timer: null, startX: 0, startY: 0, triggered: false, pointerId: null });

  const lyricsDownRef = useRef<{ x: number; y: number } | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; scrolled: boolean } | null>(null);
  const userBrowsingRef = useRef(false);
  const programmaticScrollRef = useRef(false);
  const lastProgrammaticTopRef = useRef(0);
  const scrollAnimRafRef = useRef<number | null>(null);
  const progScrollClearRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const userIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchingLyricsRef = useRef(false);

  const setBrowsingState = useCallback((val: boolean) => {
    userBrowsingRef.current = val;
    setUserBrowsing(val);
  }, []);

  const displayTime = scrubTime !== null ? scrubTime : currentTime;
  const ratio = duration > 0 ? Math.max(0, Math.min(1, displayTime / duration)) : 0;

  const lyricTime = displayTime + offsetSec;
  const activeLyricIdx = useMemo(
    () => findActiveLyricIndex(lyrics, lyricTime),
    [lyrics, lyricTime],
  );
  const countdown = lyricVisible && !userBrowsing ? lyricCountdown(lyrics, activeLyricIdx, lyricTime) : 0;
  const fixedTime = scrubTime !== null || !isPlaying || isBuffering ? lyricTime : null;
  // Normal playback ticks (including countdown changes) need no row reconciliation.
  const lyricRows = useMemo(() => {
    const center = userBrowsing ? focusedLineIdx : Math.max(0, activeLyricIdx);
    return lyrics.map((line, idx) => {
      const isActive = idx === activeLyricIdx;
      const dist = activeLyricIdx >= 0 ? Math.abs(idx - activeLyricIdx) : 0;
      let depthClass = '';
      if (isActive) depthClass = 'active';
      else if (userBrowsing && idx === focusedLineIdx) depthClass = 'focused';
      else if (!userBrowsing && dist >= 3) depthClass = 'far';
      else if (!userBrowsing && dist === 2) depthClass = 'mid';
      return (
        <LyricRow
          key={`${line.time}-${idx}`}
          line={line}
          index={idx}
          isActive={isActive}
          depthClass={depthClass}
          fixedTime={isActive ? fixedTime : null}
          offsetSec={offsetSec}
          lowPower={quietLyrics}
          showVerbatim={lyricVisible && showVerbatim && Math.abs(idx - center) <= 10}
          showTranslation={showTranslation}
          showRomaji={showRomaji}
          lineRefs={lineRefs}
        />
      );
    });
  }, [lyrics, activeLyricIdx, userBrowsing, focusedLineIdx, fixedTime, offsetSec, quietLyrics,
    lyricVisible, showVerbatim, showTranslation, showRomaji]);

  // Adjacent tracks for 3-disc carousel (1:1 parity with playPrev/playNext)
  const { prevTrack, nextTrack } = useMemo(() => {
    if (queue.length <= 1 || currentIndex < 0) {
      return { prevTrack: currentTrack, nextTrack: currentTrack };
    }
    const { prevIndex, nextIndex } = getAdjacentIndices(queue.length, currentIndex);
    return { prevTrack: queue[prevIndex], nextTrack: queue[nextIndex] };
  }, [queue, currentIndex, currentTrack]);

  // Synchronize external store `showLyrics` changes (e.g., Android back button) to 3D flipAngle
  useEffect(() => {
    setFlipAngle((prev) => {
      const isBackShowing = Math.abs(Math.round(prev / 180)) % 2 === 1;
      if (isBackShowing === showLyrics) return prev;
      return prev + 180;
    });
  }, [showLyrics]);

  const flipStage = useCallback(
    (clientX?: number) => {
      const rect = stageRef.current?.getBoundingClientRect();
      const goRight =
        rect && typeof clientX === 'number' ? clientX >= rect.left + rect.width / 2 : true;
      setFlipAngle((a) => a + (goRight ? 180 : -180));
      setShowLyrics(!showLyrics);
      void triggerHaptic('selection');
    },
    [setShowLyrics, showLyrics],
  );

  const cancelScrollAnim = useCallback(() => {
    if (scrollAnimRafRef.current !== null) {
      cancelAnimationFrame(scrollAnimRafRef.current);
      scrollAnimRafRef.current = null;
    }
    if (progScrollClearRef.current) {
      clearTimeout(progScrollClearRef.current);
      progScrollClearRef.current = null;
    }
    programmaticScrollRef.current = false;
  }, []);

  const animateScrollTop = useCallback(
    (box: HTMLDivElement, rawTargetTop: number, durationMs = 460) => {
      cancelScrollAnim();
      const maxScroll = Math.max(0, box.scrollHeight - box.clientHeight);
      const target = Math.max(0, Math.min(maxScroll, rawTargetTop));
      programmaticScrollRef.current = true;

      if (durationMs <= 0 || Math.abs(target - box.scrollTop) < 1) {
        box.scrollTop = target;
        lastProgrammaticTopRef.current = target;
        progScrollClearRef.current = setTimeout(() => {
          programmaticScrollRef.current = false;
        }, 80);
        return;
      }

      const startTop = box.scrollTop;
      const startTime = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - startTime) / durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        const nextTop = startTop + (target - startTop) * eased;
        box.scrollTop = nextTop;
        lastProgrammaticTopRef.current = nextTop;
        if (t < 1) {
          scrollAnimRafRef.current = requestAnimationFrame(step);
        } else {
          scrollAnimRafRef.current = null;
          progScrollClearRef.current = setTimeout(() => {
            programmaticScrollRef.current = false;
          }, 80);
        }
      };
      scrollAnimRafRef.current = requestAnimationFrame(step);
    },
    [cancelScrollAnim],
  );

  const scrollToActiveLyric = useCallback(
    (durationMs = 460) => {
      const box = lyricsBoxRef.current;
      const idx = activeLyricIdx >= 0 ? activeLyricIdx : 0;
      const lineEl = lineRefs.current[idx];
      if (!box || !lineEl) return;
      const targetTop = lineEl.offsetTop - box.clientHeight * 0.42 + lineEl.clientHeight / 2;
      animateScrollTop(box, targetTop, durationMs);
    },
    [activeLyricIdx, animateScrollTop],
  );

  const scrollToActiveRef = useRef(scrollToActiveLyric);
  scrollToActiveRef.current = scrollToActiveLyric;

  // Center active lyric cleanly whenever 3D-flipping onto lyrics face
  useEffect(() => {
    if (stageRef.current) stageRef.current.scrollLeft = 0;
    if (showLyrics) {
      setBrowsingState(false);
      if (userIdleTimerRef.current) clearTimeout(userIdleTimerRef.current);
      const t = setTimeout(() => scrollToActiveRef.current(0), 60);
      return () => clearTimeout(t);
    }
    setBrowsingState(false);
    return undefined;
  }, [showLyrics, setBrowsingState]);

  useEffect(() => {
    cancelScrollAnim();
    setBrowsingState(false);
    if (userIdleTimerRef.current) clearTimeout(userIdleTimerRef.current);
    if (lyricsBoxRef.current) {
      programmaticScrollRef.current = true;
      lyricsBoxRef.current.scrollTop = 0;
      lastProgrammaticTopRef.current = 0;
      progScrollClearRef.current = setTimeout(() => {
        programmaticScrollRef.current = false;
      }, 80);
    }
  }, [currentTrack?.id, cancelScrollAnim, setBrowsingState]);

  useEffect(() => {
    if (!lyricVisible || userBrowsing) return;
    scrollToActiveRef.current(quietLyrics ? 0 : 460);
    return cancelScrollAnim;
  }, [activeLyricIdx, lyricVisible, userBrowsing, quietLyrics, cancelScrollAnim,
    lyrics, lyricFontSize, showTranslation, showRomaji, showVerbatim]);

  useEffect(() => {
    return () => {
      cancelScrollAnim();
      if (userIdleTimerRef.current) clearTimeout(userIdleTimerRef.current);
      if (heartBurstTimerRef.current) clearTimeout(heartBurstTimerRef.current);
      if (qualityHoldRef.current.timer) clearTimeout(qualityHoldRef.current.timer);
    };
  }, [cancelScrollAnim]);

  const computeCenterLineIndex = () => {
    const box = lyricsBoxRef.current;
    if (!box || !lyrics.length) return 0;
    const targetY = box.scrollTop + box.clientHeight * 0.42;
    let bestIdx = 0;
    let bestDist = Infinity;
    // Row centers are ordered even with translations and multi-line wrapping.
    let lo = 0;
    let hi = lyrics.length - 1;
    while (lo <= hi) {
      const i = (lo + hi) >>> 1;
      const el = lineRefs.current[i];
      if (!el) break;
      const mid = el.offsetTop + el.clientHeight / 2;
      if (mid < targetY) lo = i + 1;
      else hi = i - 1;
      const d = Math.abs(mid - targetY);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const armAutoResumeTimer = () => {
    if (userIdleTimerRef.current) clearTimeout(userIdleTimerRef.current);
    userIdleTimerRef.current = setTimeout(() => {
      if (touchingLyricsRef.current) return;
      setBrowsingState(false);
    }, 2000);
  };

  const enterUserBrowsing = () => {
    cancelScrollAnim();
    setBrowsingState(true);
    setFocusedLineIdx(computeCenterLineIndex());
    armAutoResumeTimer();
  };

  const handleLyricsUserScroll = () => {
    if (programmaticScrollRef.current) return;
    const box = lyricsBoxRef.current;
    if (!box) return;
    // Ignore tiny passive layout drift when user has not actively dragged/scrolled
    if (
      !userBrowsingRef.current &&
      !touchStartRef.current?.scrolled &&
      Math.abs(box.scrollTop - lastProgrammaticTopRef.current) < 6
    ) {
      return;
    }
    enterUserBrowsing();
  };

  // ================= 3-Disc Horizontal Drag-to-Skip + Tap-to-Flip =================
  const doubleTap = useAppearance(s => s.doubleTap);
  const longPress = useAppearance(s => s.longPress);
  const [gestures] = useState(() => new DiscGestures());
  const collecting = useRef(false);
  const discActive = usePlayerStore(s => s.activeTab === 0 && !s.activeSheet && !s.showLyrics);
  useLayoutEffect(() => () => gestures.cancel(), [gestures, discActive, currentTrack?.id, doubleTap, longPress]);
  useEffect(() => {
    const cancel = () => gestures.cancel();
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, [gestures]);
  const discDragRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    velX: number;
    dragging: boolean;
    width: number;
    settling: boolean;
    shortcuts: boolean;
  } | null>(null);

  const pendingSnapResetRef = useRef(false);

  const setDiscTrackPosition = useCallback((offsetPx: number, animated = false) => {
    const el = discTrackRef.current;
    if (!el) return;
    el.style.transition = animated ? 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
    el.style.transform = `translate3d(calc(-33.333333% + ${offsetPx.toFixed(2)}px), 0, 0)`;
  }, []);

  // Reset carousel to center synchronously after React renders the newly active track cover (zero flash)
  useLayoutEffect(() => {
    if (pendingSnapResetRef.current) {
      pendingSnapResetRef.current = false;
      setDiscTrackPosition(0, false);
      setDraggingDisc(false);
    }
  }, [currentIndex, currentTrack?.id, setDiscTrackPosition]);

  const onDiscPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (discDragRef.current?.settling || !discActive || e.button !== 0) return;
    if (!e.isPrimary) { gestures.cancel(); return; }
    const shortcuts = !!currentTrack && !!(e.target as Element).closest('.vinyl-platter, .stage-interactive');
    gestures.down(e.clientX, e.clientY, shortcuts && longPress ? () => {
      const st = usePlayerStore.getState();
      if (!st.currentTrack || st.currentTrack.id !== currentTrack?.id) return;
      void triggerHaptic('light');
      if (st.user) st.openSheet('addToPlaylist', st.currentTrack);
      else st.openSheet('account');
    } : undefined);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* WebView fallback */ }
    const width = e.currentTarget.getBoundingClientRect().width || 352;
    discDragRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastTime: performance.now(),
      velX: 0,
      dragging: false,
      width,
      settling: false,
      shortcuts,
    };
  };

  const onDiscPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = discDragRef.current;
    if (!g || g.settling || e.pointerId !== g.id || gestures.consumed) return;

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (Math.hypot(dx, dy) > 10) gestures.cancel();
    const now = performance.now();
    const dt = Math.max(1, now - g.lastTime);

    if (!g.dragging && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      g.dragging = true;
      setDraggingDisc(true);
    }

    if (g.dragging) {
      const instVx = (e.clientX - g.lastX) / dt; // px/ms
      g.velX = g.velX * 0.55 + instVx * 0.45;
      const effectiveDx = queue.length > 1 ? dx : dx * 0.24;
      setDiscTrackPosition(effectiveDx, false);
    }

    g.lastX = e.clientX;
    g.lastTime = now;
  };

  const finishDiscGesture = (e: React.PointerEvent<HTMLDivElement>, canceled = false) => {
    const g = discDragRef.current;
    if (!g || g.settling || e.pointerId !== g.id) return;

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    const dist = Math.hypot(dx, dy);
    if (canceled || dist > 10 || g.dragging) gestures.cancel();

    if (!g.dragging) {
      discDragRef.current = null;
      const { clientX, clientY } = e;
      gestures.up(clientX, clientY, () => flipStage(clientX), g.shortcuts && doubleTap ? () => {
        const st = usePlayerStore.getState();
        if (!st.currentTrack || collecting.current) return;
        const wasFav = st.savedCloudTrackIds.includes(String(st.currentTrack.id));
        if (st.user) {
          setHeartBurst({ key: Date.now(), liked: !wasFav });
          if (heartBurstTimerRef.current) clearTimeout(heartBurstTimerRef.current);
          heartBurstTimerRef.current = setTimeout(() => setHeartBurst(null), 650);
        }
        collecting.current = true;
        void triggerHaptic('light');
        void st.toggleFavorite(st.currentTrack).finally(() => { collecting.current = false; });
      } : undefined);
      return;
    }

    const canSkip = queue.length > 1;
    const goNext = canSkip && !canceled && (dx < -Math.min(82, g.width * 0.24) || g.velX < -0.5);
    const goPrev = canSkip && !canceled && (dx > Math.min(82, g.width * 0.24) || g.velX > 0.5);

    if (goNext || goPrev) {
      g.settling = true;
      void triggerHaptic('light');
      const targetOffset = goNext ? -g.width : g.width;
      setDiscTrackPosition(targetOffset, true);
      setTimeout(() => {
        discDragRef.current = null;
        pendingSnapResetRef.current = true;
        if (goNext) void playNext();
        else void playPrev();
        // Fallback reset in case track index didn't change (e.g. 1-song edge case)
        requestAnimationFrame(() => {
          if (pendingSnapResetRef.current) {
            pendingSnapResetRef.current = false;
            setDiscTrackPosition(0, false);
            setDraggingDisc(false);
          }
        });
      }, 270);
      return;
    }

    discDragRef.current = null;
    setDiscTrackPosition(0, true);
    setTimeout(() => setDraggingDisc(false), 260);
  };

  const src = songSourceOf(currentTrack?.id);
  const qualityLabel =
    actualQualityText ||
    QUALITY_OPTIONS.find((q) => q.level === quality)?.name ||
    '无损';

  const calcScrub = (clientX: number) => {
    const el = progressRef.current;
    if (!el || duration <= 0) return 0;
    const rect = el.getBoundingClientRect();
    const r = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return r * duration;
  };

  const armEngaged = isPlaying && !draggingDisc && !showLyrics;
  const focusedLine = lyrics[focusedLineIdx];
  const focusedTime = focusedLine ? lyricSeekTime(focusedLine.time, offsetSec, duration) : 0;
  const isFavorite = Boolean(
    currentTrack && savedCloudTrackIds.includes(String(currentTrack.id)),
  );

  const clearQualityHold = () => {
    if (qualityHoldRef.current.timer) {
      clearTimeout(qualityHoldRef.current.timer);
      qualityHoldRef.current.timer = null;
    }
    qualityHoldRef.current.pointerId = null;
  };

  const onQualityPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !e.isPrimary) return;
    clearQualityHold();
    qualityHoldRef.current = {
      timer: setTimeout(() => {
        qualityHoldRef.current.timer = null;
        qualityHoldRef.current.triggered = true;
        void triggerHaptic('medium');
        void usePlayerStore.getState().cycleQualityForCurrentSource();
      }, 450),
      startX: e.clientX,
      startY: e.clientY,
      triggered: false,
      pointerId: e.pointerId,
    };
  };

  const onQualityPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const h = qualityHoldRef.current;
    if (!h.timer || h.pointerId !== e.pointerId) return;
    if (Math.hypot(e.clientX - h.startX, e.clientY - h.startY) > 10) {
      clearQualityHold();
    }
  };

  const renderStageSlot = (track: Track | null, slot: 'prev' | 'current' | 'next') => {
    const isCurrent = slot === 'current';
    const spinning = isCurrent && armEngaged;

    if (playerStyle === 'immersive') {
      return (
        <div
          className={`immersive-stage stage-interactive ${spinning ? 'playing' : 'paused'}`}
          data-testid={isCurrent ? 'immersive-stage-current' : undefined}
        >
          <img src={trackCoverOrFallback(track)} alt="" draggable={false} />
          <div className="immersive-glass-sheen" aria-hidden="true" />
        </div>
      );
    }

    if (playerStyle === 'minimal') {
      const prevLrc = isCurrent && activeLyricIdx > 0 ? lyrics[activeLyricIdx - 1] : null;
      const curLrc = isCurrent ? (activeLyricIdx >= 0 ? lyrics[activeLyricIdx] : lyrics[0] ?? null) : null;
      const nextLrc = isCurrent
        ? (activeLyricIdx >= 0 ? lyrics[activeLyricIdx + 1] : lyrics[1] ?? null)
        : null;
      const hasSynced = Boolean(isCurrent && curLrc);

      return (
        <div
          className={`minimal-stage stage-interactive ${spinning ? 'playing' : ''}`}
          data-testid={isCurrent ? 'minimal-stage-current' : undefined}
        >
          <div className="minimal-cover">
            <img src={trackCoverOrFallback(track)} alt="" draggable={false} />
          </div>
          {hasSynced && curLrc ? (
            <div className="minimal-lyrics">
              <p className="minimal-lyric-line muted">{prevLrc?.text || '\u00A0'}</p>
              <p className="minimal-lyric-line active">{curLrc.text}</p>
              <p className="minimal-lyric-line muted">{nextLrc?.text || '\u00A0'}</p>
            </div>
          ) : (
            <div className="minimal-fallback">
              <div className="minimal-track-name">{track?.name || 'CPlayer'}</div>
              <div className="minimal-track-sub">
                {track
                  ? `${track.artist}${track.album ? ` · ${track.album}` : ''}`
                  : '轻点翻看歌词 · 左右滑动切歌'}
              </div>
              {isCurrent && track && (
                <div className="minimal-track-hint">纯音乐或暂无同步歌词 · 轻点查看全屏歌词</div>
              )}
            </div>
          )}
        </div>
      );
    }

    if (playerStyle === 'cassette') {
      const coverSrc = trackCoverOrFallback(track);
      const reelSvg = (
        <svg viewBox="0 0 64 64" width="100%" height="100%" fill="none">
          <circle cx="32" cy="32" r="29" stroke="rgba(255,255,255,0.22)" strokeWidth="2.5" />
          <circle cx="32" cy="32" r="20" fill="rgba(16,18,24,0.86)" stroke="rgba(255,255,255,0.45)" strokeWidth="2" />
          <circle cx="32" cy="32" r="8" fill="rgba(255,255,255,0.88)" />
          <g stroke="rgba(255,255,255,0.84)" strokeWidth="2.6" strokeLinecap="round">
            <line x1="32" y1="14" x2="32" y2="21" />
            <line x1="32" y1="43" x2="32" y2="50" />
            <line x1="16.4" y1="23" x2="22.5" y2="26.5" />
            <line x1="41.5" y1="37.5" x2="47.6" y2="41" />
            <line x1="47.6" y1="23" x2="41.5" y2="26.5" />
            <line x1="22.5" y1="37.5" x2="16.4" y2="41" />
          </g>
        </svg>
      );

      return (
        <div
          className={`cassette-stage stage-interactive ${spinning ? 'playing' : ''}`}
          data-testid={isCurrent ? 'cassette-stage-current' : undefined}
        >
          <div className="cassette-shell">
            <span className="cassette-screw tl" aria-hidden="true" />
            <span className="cassette-screw tr" aria-hidden="true" />
            <span className="cassette-screw bl" aria-hidden="true" />
            <span className="cassette-screw br" aria-hidden="true" />

            <div
              className="cassette-label"
              style={{
                backgroundImage: `linear-gradient(125deg, rgba(${fluidPalette[0]}, 0.72), rgba(${fluidPalette[1]}, 0.62) 55%, rgba(${fluidPalette[2]}, 0.78))`,
              }}
            >
              <div className="cassette-label-top">
                <span className="cassette-side-tag">SIDE A</span>
                <span className="cassette-meta-tag">C-90 HI-RES</span>
              </div>
              <div className="cassette-label-title">{track?.name || 'CPlayer Tape'}</div>
              <div className="cassette-label-artist">{track?.artist || 'Liquid Glass Deck'}</div>
            </div>

            <div className="cassette-window">
              <img className="cassette-window-bg" src={coverSrc} alt="" draggable={false} />
              <div className="cassette-window-shade" aria-hidden="true" />
              <div className="cassette-reels">
                <div className={`cassette-reel ${spinning ? 'playing' : ''}`} aria-hidden="true">
                  {reelSvg}
                </div>
                <div className="cassette-tape-bridge" aria-hidden="true">
                  <span className="cassette-tape-line" />
                </div>
                <div className={`cassette-reel ${spinning ? 'playing' : ''}`} aria-hidden="true">
                  {reelSvg}
                </div>
              </div>
            </div>

            <div className="cassette-bottom-deck" aria-hidden="true">
              <span className="cassette-capstan" />
              <span className="cassette-notch" />
              <span className="cassette-capstan" />
            </div>
          </div>
        </div>
      );
    }

    // Default Style 1: 'vinyl' (经典黑胶)
    return (
      <div
        className="vinyl-platter"
        data-testid={isCurrent ? 'vinyl-platter-current' : undefined}
      >
        <div
          className={`vinyl-disc ${spinning ? 'playing' : ''}`}
          data-testid={isCurrent ? 'vinyl-disc-current' : undefined}
        >
          <div
            className="vinyl-cover"
            data-testid={isCurrent ? 'vinyl-cover-current' : undefined}
          >
            <img src={trackCoverOrFallback(track)} alt="" draggable={false} />
          </div>
        </div>
      </div>
    );
  };

  return (
    <section className="page" data-page="0">
      <header className="top-bar">
        <button
          type="button"
          className="pill-btn tap"
          onPointerDown={onQualityPointerDown}
          onPointerMove={onQualityPointerMove}
          onPointerUp={clearQualityHold}
          onPointerCancel={clearQualityHold}
          onPointerLeave={clearQualityHold}
          onContextMenu={(e) => e.preventDefault()}
          onClick={() => {
            if (qualityHoldRef.current.triggered) {
              qualityHoldRef.current.triggered = false;
              return;
            }
            openSheet('quality');
          }}
        >
          {src === 'qq' && qqNative ? (
            <span className="src-tag svip" aria-label="QQ 音乐 SVIP 专线">QQ SVIP</span>
          ) : <span className={`src-tag ${src}`}>{src.toUpperCase()}</span>}
          <span>{qualityLabel}</span>
          <IconChevronDown size={12} />
        </button>

        <div className="top-bar-actions">
          <button
            type="button"
            className="icon-btn tap"
            aria-label="账号与云同步"
            data-testid="account-btn"
            onClick={() => openSheet('account')}
          >
            <IconUser size={18} />
            <span
              className={`sync-dot ${
                !user
                  ? 'idle'
                  : syncStatus === 'conflict'
                    ? 'conflict'
                    : syncStatus === 'offline'
                      ? 'offline'
                      : ''
              }`}
            />
          </button>

          <button
            type="button"
            className="icon-btn tap"
            aria-label="应用设置"
            data-testid="settings-btn"
            onClick={() => openSheet('settings')}
          >
            <IconSettings size={18} />
            {sleepTimerMode !== 'off' && <span className="timer-dot" />}
          </button>
        </div>
      </header>

      {/* 3D Flip Stage: Front = 4 Selectable Player Styles | Back = NetEase Centerline Lyrics */}
      <div
        ref={stageRef}
        className="player-stage flip-scene"
        data-testid="player-stage"
      >
        <div
          className="flip-card"
          data-testid="flip-card"
          style={{ transform: `rotateY(${flipAngle}deg)` }}
        >
          {/* FRONT FACE: Vinyl / Immersive / Minimal / Cassette */}
          <div
            className="flip-face flip-front"
            data-testid="slide-vinyl"
            style={{ pointerEvents: showLyrics ? 'none' : 'auto' }}
            onPointerDown={onDiscPointerDown}
            onPointerMove={onDiscPointerMove}
            onPointerUp={(e) => finishDiscGesture(e, false)}
            onPointerCancel={(e) => finishDiscGesture(e, true)}
            onLostPointerCapture={(e) => finishDiscGesture(e, true)}
            onContextMenu={e => { if (longPress) e.preventDefault(); }}
          >
            <div className={`vinyl-stage-box style-${playerStyle}`}>
              {playerStyle === 'vinyl' && <VinylTonearm engaged={armEngaged} />}

              <div className="disc-carousel-viewport">
                <div ref={discTrackRef} className="disc-track">
                  <div className="disc-slot" data-testid="disc-slot-prev">
                    {renderStageSlot(prevTrack, 'prev')}
                  </div>

                  <div className="disc-slot" data-testid="disc-slot-current">
                    {renderStageSlot(currentTrack, 'current')}
                  </div>

                  <div className="disc-slot" data-testid="disc-slot-next">
                    {renderStageSlot(nextTrack, 'next')}
                  </div>
                </div>
              </div>

              {heartBurst && (
                <div
                  key={heartBurst.key}
                  className={`stage-heart-burst ${heartBurst.liked ? 'liked' : 'unliked'}`}
                  aria-hidden="true"
                >
                  <IconHeart size={56} filled={heartBurst.liked} />
                </div>
              )}
            </div>
          </div>

          {/* BACK FACE: Verbatim Lyrics + NetEase Centerline Scrubber */}
          <div
            className="flip-face flip-back"
            data-testid="slide-lyrics"
            style={{ pointerEvents: showLyrics ? 'auto' : 'none' }}
          >
            <div
              ref={lyricsBoxRef}
              className={`lyrics-box lyric-size-${lyricFontSize}${quietLyrics ? ' quiet-lyrics' : ''}`}
              data-testid="lyrics-box"
              onScroll={handleLyricsUserScroll}
              onWheel={() => enterUserBrowsing()}
              onTouchStart={(e) => {
                touchingLyricsRef.current = true;
                const t = e.touches[0];
                touchStartRef.current = t
                  ? { x: t.clientX, y: t.clientY, scrolled: false }
                  : null;
              }}
              onTouchMove={(e) => {
                touchingLyricsRef.current = true;
                const t = e.touches[0];
                const start = touchStartRef.current;
                if (t && start) {
                  if (!start.scrolled && Math.abs(t.clientY - start.y) > 8) {
                    start.scrolled = true;
                    enterUserBrowsing();
                  } else if (start.scrolled) {
                    enterUserBrowsing();
                  }
                }
              }}
              onTouchEnd={() => {
                touchingLyricsRef.current = false;
                if (userBrowsingRef.current) {
                  armAutoResumeTimer();
                }
              }}
              onTouchCancel={() => {
                touchingLyricsRef.current = false;
                if (userBrowsingRef.current) {
                  armAutoResumeTimer();
                }
              }}
              onPointerDown={(e) => {
                lyricsDownRef.current = { x: e.clientX, y: e.clientY };
              }}
              onClick={(e) => {
                const d = lyricsDownRef.current;
                const dragged = Boolean(touchStartRef.current?.scrolled);
                touchStartRef.current = null;
                if (dragged) return;
                if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) return;
                if (userIdleTimerRef.current) clearTimeout(userIdleTimerRef.current);
                setBrowsingState(false);
                flipStage(e.clientX);
              }}
            >
              {lyrics.length > 0 ? (
                lyricRows
              ) : (
                <div className="empty-box">
                  <span>{currentTrack ? '纯音乐，请欣赏' : '尚未开始播放'}</span>
                  <span style={{ fontSize: 12, opacity: 0.6 }}>轻点屏幕翻回黑胶唱片</span>
                  {!user && !currentTrack && (
                    <button
                      type="button"
                      className="pill-btn tap"
                      style={{ marginTop: 6 }}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        openSheet('account');
                      }}
                    >
                      登录 CPlayerSync 开启无损同步
                    </button>
                  )}
                </div>
              )}
            </div>

            {countdown > 0 && (
              <div className="lyric-countdown" role="timer">
                {activeLyricIdx < 0 ? '前奏' : '间奏'} · {countdown} 秒
              </div>
            )}
            {/* NetEase-style centerline scrubber shown ONLY while manually browsing lyrics */}
            {userBrowsing && lyrics.length > 0 && focusedLine && (
              <div className="lyric-scrub-line" data-testid="lyric-scrub-line">
                <span className="lyric-scrub-time">{fmtTime(focusedTime)}</span>
                <span className="lyric-scrub-rule" />
                <button
                  type="button"
                  className="lyric-scrub-play tap"
                  aria-label="跳转到此句并播放"
                  data-testid="lyric-scrub-play"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (userIdleTimerRef.current) clearTimeout(userIdleTimerRef.current);
                    setBrowsingState(false);
                    seekTo(focusedTime);
                    if (!isPlaying) void togglePlay();
                    void triggerHaptic('light');
                  }}
                >
                  <IconPlay size={12} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Song Metadata */}
      <div className="meta-row">
        <div className="meta-text">
          <h2 className="song-title">{currentTrack?.name || 'CPlayer'}</h2>
          <p className="song-artist">
            {currentTrack
              ? `${currentTrack.artist}${currentTrack.album ? ` · ${currentTrack.album}` : ''}`
              : user
                ? `已登录 · ${user.username}`
                : '登录账号开启云歌单与无损聆听'}
          </p>
        </div>
        {currentTrack ? (
          <div className="meta-actions">
            <button
              type="button"
              className={`icon-btn ghost tap heart-btn ${isFavorite ? 'active' : ''}`}
              aria-label={isFavorite ? '管理云歌单收藏' : '收藏到云歌单'}
              data-testid="favorite-btn"
              onClick={() => {
                void triggerHaptic('selection');
                if (!user) {
                  showToast('请先登录 CPlayerSync 以收藏到云歌单');
                  openSheet('account');
                  return;
                }
                openSheet('addToPlaylist', currentTrack);
              }}
            >
              <IconHeart size={18} filled={isFavorite} />
            </button>
            <button
              type="button"
              className="icon-btn ghost tap"
              aria-label="歌曲操作"
              onClick={() => openSheet('trackAction', currentTrack)}
            >
              <IconMore size={18} />
            </button>
          </div>
        ) : (
          !user && (
            <button
              type="button"
              className="pill-btn tap"
              onClick={() => openSheet('account')}
            >
              去登录
            </button>
          )
        )}
      </div>

      {failedTrackOffer && (
        <div className="failed-banner" data-testid="failed-track-banner">
          <span className="failed-banner-text">
            「{failedTrackOffer.name}」当前音源暂不可播
          </span>
          <button
            type="button"
            className="pill-btn tap"
            style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
            onClick={() => switchSourceForTrack(failedTrackOffer)}
          >
            换源试听
          </button>
          <button
            type="button"
            className="icon-btn ghost tap"
            style={{ width: 24, height: 24 }}
            aria-label="关闭提示"
            onClick={() => dismissFailedOffer()}
          >
            <IconClose size={14} />
          </button>
        </div>
      )}

      {/* 1:1 Pointer Scrub Progress Bar */}
      <div
        ref={progressRef}
        className={`progress-wrap ${scrubTime !== null ? 'scrubbing' : ''}`}
        onPointerDown={(e) => {
          if (duration <= 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setScrubTime(calcScrub(e.clientX));
        }}
        onPointerMove={(e) => {
          if (scrubTime !== null) setScrubTime(calcScrub(e.clientX));
        }}
        onPointerUp={(e) => {
          if (scrubTime !== null) {
            const target = calcScrub(e.clientX);
            setScrubTime(null);
            seekTo(target);
          }
        }}
        onPointerCancel={() => setScrubTime(null)}
      >
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${ratio * 100}%` }} />
        </div>
        <div className="time-row">
          <span>{fmtTime(displayTime)}</span>
          <span>{fmtTime(duration)}</span>
        </div>
      </div>

      {/* Restrained Transport Controls (Slot 5 toggles 3D lyrics flip) */}
      <div className="controls-row">
        <button
          type="button"
          className="ctrl-btn muted tap"
          aria-label="播放模式"
          onClick={() => {
            void triggerHaptic('selection');
            cyclePlayMode();
          }}
        >
          <IconRepeat mode={playMode} />
        </button>

        <button
          type="button"
          className="ctrl-btn tap"
          aria-label="上一首"
          onClick={() => {
            void triggerHaptic('light');
            void playPrev();
          }}
        >
          <IconPrev size={24} />
        </button>

        <button
          type="button"
          className="play-main tap"
          aria-label={isPlaying ? '暂停' : '播放'}
          onClick={() => {
            void triggerHaptic('light');
            void togglePlay();
          }}
        >
          {isBuffering ? (
            <span className="spinner dark" />
          ) : isPlaying ? (
            <IconPause size={24} />
          ) : (
            <IconPlay size={24} />
          )}
        </button>

        <button
          type="button"
          className="ctrl-btn tap"
          aria-label="下一首"
          onClick={() => {
            void triggerHaptic('light');
            void playNext();
          }}
        >
          <IconNext size={24} />
        </button>

        <button
          type="button"
          className={`ctrl-btn ${showLyrics ? '' : 'muted'} tap`}
          aria-label={showLyrics ? '切回黑胶唱片' : '查看歌词'}
          data-testid="lyrics-toggle-btn"
          onClick={() => flipStage()}
        >
          <IconLyrics size={20} />
        </button>
      </div>
    </section>
  );
}
