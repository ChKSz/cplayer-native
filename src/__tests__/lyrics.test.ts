import { describe, expect, it } from 'vitest';
import { findActiveLyricIndex, lyricFormat, parseLrc, parseLyrics, parseYrc } from '../services/lyrics';

describe('Lyrics parser & time synchronization', () => {
  it('chooses a complete QRC over a truncated YRC and preserves YRC auxiliary lines', () => {
    const payload = { lrc: '', tlrc: '', ytlrc: '[00:03]译', yrc: '[1000,500](1000,500,0)甲',
      qrc: '[1000,500]甲(1000,500)\n[3000,500]乙(3000,500)' };
    expect(lyricFormat(payload)).toBe('QRC');
    expect(parseLyrics(payload)[1]).toMatchObject({ text: '乙', translation: '译' });
  });

  it('keeps short adjacent LRC lines, and merges the slightly shifted matching row once', () => {
    const mixed = parseLyrics({ lrc: '[00:01]甲\n[00:01.3]乙\n[00:03]丙', tlrc: '[00:03]译',
      qrc: '[1100,200]甲(1100,200)' });
    expect(mixed.map(l => l.text)).toEqual(['甲', '乙', '丙']);
    expect(mixed[0].words).toHaveLength(1);
    expect(mixed[1].words).toBeUndefined();
    expect(mixed[2].translation).toBe('译');
  });

  it('bounds every word by the line end and rejects absurd line lengths', () => {
    const lines = parseLyrics({ lrc: '[00:03]乙', tlrc: '',
      qrc: '[1000,500]甲(1200,900000)\n[3000,900000]乙(3000,900000)' });
    expect(lines[0].words?.[0].duration).toBe(0.3);
    expect(lines[1].words).toBeUndefined();
  });

  it('parses standard LRC, multi-timestamp lines, and skips JSON metadata', () => {
    const raw = [
      '{"t":0,"c":[{"tx":"meta"}]}',
      '[00:10.50]Line A',
      '[00:20.00][01:00.00]Chorus',
    ].join('\n');
    const lines = parseLrc(raw);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toEqual({ time: 10.5, text: 'Line A' });
    expect(lines[1]).toEqual({ time: 20, text: 'Chorus' });
    expect(lines[2]).toEqual({ time: 60, text: 'Chorus' });
  });

  it('matches TLRC translations within 0.5s tolerance', () => {
    const lrc = '[00:12.10]Hello world\n[00:18.00]Second line';
    const tlrc = '[00:12.35]你好世界\n[00:18.02]第二行';
    const parsed = parseLyrics(lrc, tlrc);
    expect(parsed[0].translation).toBe('你好世界');
    expect(parsed[1].translation).toBe('第二行');
    expect(findActiveLyricIndex(parsed, 15)).toBe(0);
    expect(findActiveLyricIndex(parsed, 18.5)).toBe(1);
  });

  it('parses NetEase YRC verbatim syllable timing and skips JSON metadata', () => {
    const yrc = [
      '{"t":0,"c":[{"tx":"作词: Test"}]}',
      '[1000,2000](1000,500,0)你(1500,1500,0)好',
      '[4000,1500](4000,700,0)世(4700,800,0)界',
    ].join('\n');
    const parsed = parseYrc(yrc);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].time).toBe(1);
    expect(parsed[0].duration).toBe(2);
    expect(parsed[0].text).toBe('你好');
    expect(parsed[0].words).toEqual([
      { startTime: 1, duration: 0.5, text: '你' },
      { startTime: 1.5, duration: 1.5, text: '好' },
    ]);
    expect(parsed[1].text).toBe('世界');
  });

  it('prefers valid YRC with ytlrc/yromalrc and falls back to LRC when YRC is empty', () => {
    const withYrc = parseLyrics({
      lrc: '[00:01.00]Fallback',
      tlrc: '[00:01.00]旧译文',
      yrc: '[1000,2000](1000,500,0)你(1500,1500,0)好',
      ytlrc: '[00:01.10]Hello',
      yromalrc: '[00:01.05]ni hao',
    });
    expect(withYrc).toHaveLength(1);
    expect(withYrc[0].words).toHaveLength(2);
    expect(withYrc[0].translation).toBe('Hello');
    expect(withYrc[0].romaji).toBe('ni hao');

    const fallback = parseLyrics({
      lrc: '[00:02.00]Line LRC',
      tlrc: '[00:02.10]行级译文',
      romalrc: '[00:02.00]hang ji',
      yrc: '',
      ytlrc: '[00:02.00]Should not override',
    });
    expect(fallback).toHaveLength(1);
    expect(fallback[0].words).toBeUndefined();
    expect(fallback[0].text).toBe('Line LRC');
    expect(fallback[0].translation).toBe('行级译文');
    expect(fallback[0].romaji).toBe('hang ji');
  });

  it('skips NetEase // translation placeholders and maps each translation to its closest lyric line', () => {
    const lrc = '[00:10.00]First line\n[00:10.50]Second line';
    const tlrc = '[00:10.00]//\n[00:10.48]第二句翻译';
    const parsed = parseLyrics(lrc, tlrc);
    expect(parsed[0].translation).toBeNull();
    expect(parsed[1].translation).toBe('第二句翻译');
  });

  it('reads absolute QRC suffixes, literal parentheses, spaces and aligned auxiliary lines', () => {
    const payload = {
      lrc: '', tlrc: '[00:04.02]翻译', romalrc: '[00:04]roman',
      qrc: '[ar:test]\r\n[4000,800](A) (4000,300)B(4300,500)',
    };
    expect(lyricFormat(payload)).toBe('QRC');
    expect(parseLyrics(payload)).toEqual([{
      time: 4, duration: 0.8, text: '(A) B', translation: '翻译', romaji: 'roman',
      words: [{ startTime: 4, duration: 0.3, text: '(A) ' }, { startTime: 4.3, duration: 0.5, text: 'B' }],
    }]);
  });

  it('recognizes relative TuneHub klyric and embedded YRC timing without double offsets', () => {
    for (const klyric of ['[5000,600]<0,200,0>A<200,400,0>B', '[5000,600](5000,200,0)A(5200,400,0)B']) {
      const payload = { lrc: '', tlrc: '[00:05]译', klyric };
      expect(lyricFormat(payload)).toBe('KLYRIC');
      expect(parseLyrics(payload)[0]).toMatchObject({
        text: 'AB', translation: '译', words: [{ startTime: 5 }, { startTime: 5.2 }],
      });
    }
  });

  it('falls through malformed or out-of-order timestamps and never treats opaque data as lyrics', () => {
    const data = {
      yrc: '[2000,500](2000,500,0)Y', qrc: '[2000,500]Q(2000,500)',
      klyric: '[2000,500]<0,500,0>K', lrc: '[00:02]L', tlrc: '',
    };
    expect(lyricFormat(data)).toBe('YRC');
    data.yrc = '[2000,500](2500,50,0)A(2100,30,0)B';
    expect(lyricFormat(data)).toBe('QRC');
    data.qrc = '[2000,500]Q(100,100)';
    expect(lyricFormat(data)).toBe('KLYRIC');
    data.klyric = 'unknown';
    expect(lyricFormat(data)).toBe('LRC');
    expect(parseLyrics(data)[0].text).toBe('L');
    data.lrc = '[ar:artist]';
    expect(lyricFormat(data)).toBeNull();
    expect(parseLyrics(data)).toEqual([]);
  });

  it('fills missing YRC translations and romaji from ordinary auxiliary timestamps', () => {
    const lines = parseLyrics({ lrc: '', yrc: '[1000,200](1000,200,0)A\n[3000,200](3000,200,0)B',
      tlrc: '[00:01]old\n[00:03]second', ytlrc: '[00:01]new\n[00:03]//',
      romalrc: '[00:03]roman', yromalrc: 'invalid' });
    expect(lines[0].translation).toBe('new');
    expect(lines[1]).toMatchObject({ translation: 'second', romaji: 'roman' });
  });
});
