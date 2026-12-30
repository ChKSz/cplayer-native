import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreAppearance } from '../stores/appearance';
import { DiscGestures } from '../services/discGestures';

describe('appearance preferences', () => {
  it('migrates motion and validates existing preferences independently', () => {
    expect(restoreAppearance(null, '0').mode).toBe('static');
    expect(restoreAppearance('{', '1').mode).toBe('dynamic');
    expect(restoreAppearance('{"mode":"x","playerStyle":"bad","doubleTap":1,"longPress":false}', '0')).toEqual({
      mode: 'static', playerStyle: 'vinyl', doubleTap: false, longPress: false,
    });
    expect(restoreAppearance('{"mode":"oled","playerStyle":"cassette","doubleTap":true}', null)).toEqual({
      mode: 'oled', playerStyle: 'cassette', doubleTap: true, longPress: true,
    });
    expect(restoreAppearance('{"mode":"custom","playerStyle":"minimal"}', null)).toEqual({
      mode: 'custom', playerStyle: 'minimal', doubleTap: false, longPress: true,
    });
  });
});

describe('disc gestures', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('does not delay a single tap unless double-tap is enabled', () => {
    const g = new DiscGestures();
    const flip = vi.fn();
    g.down(0, 0);
    g.up(0, 0, flip);
    expect(flip).toHaveBeenCalledTimes(1);
    g.down(0, 0);
    g.up(0, 0, flip, vi.fn());
    expect(flip).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(270);
    expect(flip).toHaveBeenCalledTimes(2);
  });

  it('double tap and hold are exclusive of single tap and each other', () => {
    const g = new DiscGestures();
    const flip = vi.fn(), like = vi.fn(), manage = vi.fn();
    g.down(0, 0, manage);
    g.up(0, 0, flip, like);
    vi.advanceTimersByTime(150);
    g.down(10, 5, manage);
    g.up(10, 5, flip, like);
    vi.advanceTimersByTime(600);
    expect(manage).not.toHaveBeenCalled();
    expect(like).toHaveBeenCalledTimes(1);
    g.down(0, 0, manage);
    vi.advanceTimersByTime(550);
    expect(g.consumed).toBe(true);
    g.up(0, 0, flip, like);
    vi.runAllTimers();
    expect(manage).toHaveBeenCalledTimes(1);
    expect(like).toHaveBeenCalledTimes(1);
    expect(flip).not.toHaveBeenCalled();
  });

  it('discards pending gestures on drag, cancel or track change', () => {
    const g = new DiscGestures();
    const action = vi.fn();
    g.down(2, 2, action);
    g.up(2, 2, action, action);
    g.cancel();
    g.down(2, 2, action);
    g.cancel();
    g.up(2, 2, action, action);
    vi.runAllTimers();
    expect(action).not.toHaveBeenCalled();
  });
});
