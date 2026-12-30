import { useRef, useState, type ReactNode } from 'react';
import { triggerHaptic } from '../services/transport';

interface SwipeTrackRowProps {
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  leftActionLabel?: string;
  rightActionLabel?: string;
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
  onLongPress?: () => void;
  onClick?: () => void;
  rowRef?: React.Ref<HTMLDivElement>;
}

const SWIPE_THRESHOLD = 58;
const MAX_OFFSET = 88;
const LONG_PRESS_MS = 460;

/**
 * Liquid-glass track row supporting:
 * - Left swipe -> play next
 * - Right swipe -> favorite
 * - Long-press -> enter multi-select mode
 * Carefully yields to vertical list scrolling and suppresses accidental click after gestures.
 */
export function SwipeTrackRow({
  children,
  className = '',
  disabled = false,
  leftActionLabel = '下一首',
  rightActionLabel = '收藏',
  onSwipeLeft,
  onSwipeRight,
  onLongPress,
  onClick,
  rowRef,
}: SwipeTrackRowProps) {
  const [offsetX, setOffsetX] = useState(0);
  const [swiping, setSwiping] = useState(false);

  const gestureRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    locked: 'none' | 'horizontal' | 'vertical';
    offset: number;
    crossed: boolean;
    longPressed: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const suppressClickUntilRef = useRef(0);

  const clearHoldTimer = () => {
    if (gestureRef.current?.timer) {
      clearTimeout(gestureRef.current.timer);
      gestureRef.current.timer = null;
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0 || !e.isPrimary) return;
    if ((e.target as Element)?.closest('button, input, a')) return;

    const timer = onLongPress
      ? setTimeout(() => {
          const g = gestureRef.current;
          if (!g || g.locked !== 'none') return;
          g.longPressed = true;
          suppressClickUntilRef.current = Date.now() + 450;
          void triggerHaptic('medium');
          onLongPress();
        }, LONG_PRESS_MS)
      : null;

    gestureRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      locked: 'none',
      offset: 0,
      crossed: false,
      longPressed: false,
      timer,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.id !== e.pointerId) return;

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (Math.hypot(dx, dy) > 10) clearHoldTimer();
    if (g.longPressed) return;

    if (g.locked === 'none') {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
        g.locked = 'vertical';
        return;
      }
      if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.45) {
        if ((dx < 0 && !onSwipeLeft) || (dx > 0 && !onSwipeRight)) {
          g.locked = 'vertical';
          return;
        }
        g.locked = 'horizontal';
        setSwiping(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* WebView fallback */
        }
      }
    }

    if (g.locked !== 'horizontal') return;

    const raw = dx < 0 && !onSwipeLeft ? 0 : dx > 0 && !onSwipeRight ? 0 : dx;
    const damped =
      Math.abs(raw) <= MAX_OFFSET
        ? raw
        : Math.sign(raw) * (MAX_OFFSET + (Math.abs(raw) - MAX_OFFSET) * 0.25);

    g.offset = damped;
    setOffsetX(damped);

    const nowCrossed = Math.abs(damped) >= SWIPE_THRESHOLD;
    if (nowCrossed && !g.crossed) {
      g.crossed = true;
      void triggerHaptic('light');
    } else if (!nowCrossed && g.crossed) {
      g.crossed = false;
    }
  };

  const finishGesture = (e: React.PointerEvent<HTMLDivElement>, canceled: boolean) => {
    const g = gestureRef.current;
    if (!g || g.id !== e.pointerId) return;
    clearHoldTimer();
    gestureRef.current = null;

    if (g.locked === 'horizontal') {
      suppressClickUntilRef.current = Date.now() + 350;
      const finalOffset = g.offset;
      setSwiping(false);
      setOffsetX(0);
      if (!canceled) {
        if (finalOffset <= -SWIPE_THRESHOLD && onSwipeLeft) {
          onSwipeLeft();
        } else if (finalOffset >= SWIPE_THRESHOLD && onSwipeRight) {
          onSwipeRight();
        }
      }
    }
  };

  const activeSide = offsetX > 10 ? 'right' : offsetX < -10 ? 'left' : null;
  const armed = Math.abs(offsetX) >= SWIPE_THRESHOLD;

  return (
    <div
      ref={rowRef}
      className="swipe-row-wrap"
      onContextMenu={(e) => {
        if (onLongPress && !disabled) e.preventDefault();
      }}
    >
      {activeSide && (
        <div className={`swipe-row-bg ${activeSide} ${armed ? 'armed' : ''}`} aria-hidden="true">
          <span>{activeSide === 'right' ? rightActionLabel : leftActionLabel}</span>
        </div>
      )}
      <div
        className={`swipe-row-fg ${className} ${swiping ? 'swiping' : ''}`}
        style={
          offsetX !== 0
            ? { transform: `translate3d(${offsetX.toFixed(1)}px, 0, 0)` }
            : undefined
        }
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finishGesture(e, false)}
        onPointerCancel={(e) => finishGesture(e, true)}
        onLostPointerCapture={(e) => finishGesture(e, true)}
        onClick={() => {
          if (Date.now() < suppressClickUntilRef.current) return;
          onClick?.();
        }}
      >
        {children}
      </div>
    </div>
  );
}
