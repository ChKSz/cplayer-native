import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { lyricCountdown, lyricSeekTime, PlayerPage } from '../components/PlayerPage';

const lyrics = Array.from({ length: 100 }, (_, i) => ({
  time: i * 8,
  duration: 1,
  translation: null,
  text: `行${i}`,
  words: [{ text: `行${i}`, startTime: i * 8, duration: 2 }],
}));
const state = {
  lyrics, currentTime: 399.5, duration: 800, lyricOffset: 500, lyricLowPower: true,
  activeTab: 0, showVerbatim: true, showLyrics: true, queue: [], qualities: {},
};
vi.mock('../stores/usePlayerStore', () => ({
  usePlayerStore: (select: (s: typeof state) => unknown) => select(state),
  trackCoverOrFallback: () => '/test-cover',
}));
vi.mock('../stores/appearance', () => ({ useAppearance: () => 'vinyl' }));

describe('player lyric rendering', () => {
  it('aligns to the offset and renders a bounded word window without removing rows', () => {
    const html = renderToStaticMarkup(<PlayerPage />);
    expect(html.match(/class="lyric-line /g)).toHaveLength(100);
    expect(html.match(/class="yrc-word sustained"/g)).toHaveLength(21);
    expect(html).toMatch(/lyric-line active[^>]*><div class="lyric-main"><span[^>]*>行50</);
    expect(html).toContain('quiet-lyrics');
  });

  it('reverses the display offset when seeking, within the track', () => {
    expect(lyricSeekTime(400, 0.5, 800)).toBe(399.5);
    expect(lyricSeekTime(0, 0.5, 800)).toBe(0);
    expect(lyricSeekTime(799, -2, 800)).toBe(800);
  });

  it('counts real gaps only, after the final word and before the next row', () => {
    expect(lyricCountdown(lyrics, 0, 1.5)).toBe(0);
    expect(lyricCountdown(lyrics, 0, 2.1)).toBe(6);
    expect(lyricCountdown(lyrics, 0, 8)).toBe(0);
    expect(lyricCountdown(lyrics, 99, 799)).toBe(0);
    expect(lyricCountdown(lyrics.slice(1), -1, 5)).toBe(3);
    expect(lyricCountdown([{ time: 0, text: '行', translation: null }, lyrics[1]], 0, 5)).toBe(0);
  });
});
