import type { LyricLine, LyricPayload, LyricWord } from '../types/music';

interface RawLyricLine {
  time: number;
  text: string;
}

export function parseLrc(text: string): RawLyricLine[] {
  if (typeof text !== 'string' || !text) return [];
  const lines = text.split('\n');
  const res: RawLyricLine[] = [];
  const regex = /^\[(\d{1,3}):(\d{1,2})([.:]\d{1,3})?\](.*)/;

  for (let line of lines) {
    line = line.trim();
    if (!line || line.startsWith('{')) continue;

    // Support multiple timestamps on one line, e.g. [00:12.00][01:02.00]Lyrics
    let rest = line;
    const times: number[] = [];
    while (true) {
      const m = rest.match(regex);
      if (!m) break;
      const min = parseInt(m[1], 10);
      const sec = parseInt(m[2], 10);
      const msStr = m[3] ? m[3].substring(1) : '0';
      const ms = parseInt(msStr.padEnd(3, '0').substring(0, 3), 10);
      times.push(min * 60 + sec + ms / 1000);
      rest = m[4].trim();
    }
    if (times.length > 0 && rest) {
      for (const time of times) {
        res.push({ time, text: rest });
      }
    }
  }
  return res.sort((a, b) => a.time - b.time);
}

type WordFormat = 'YRC' | 'QRC' | 'KLYRIC';

// YRC prefixes words with absolute timestamps; QQ QRC puts them after the word.
// TuneHub klyric uses <offset,duration,flag> relative to the line start.
function parseTimed(text: string, format: WordFormat): LyricLine[] {
  if (typeof text !== 'string' || !text) return [];
  const result: LyricLine[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim().match(/^\[(\d+),(\d+)\](.*)$/);
    if (!line) continue;
    const start = Number(line[1]);
    const duration = Number(line[2]);
    if (!duration || duration > 120_000 || !Number.isSafeInteger(start + duration)) continue;
    const body = line[3].trim();
    const suffix = format === 'QRC';
    const angles = format === 'KLYRIC' && body.startsWith('<');
    const marker = suffix ? /\((\d+),(\d+)\)/g
      : angles ? /<(\d+),(\d+),\d+>/g : /\((\d+),(\d+),\d+\)/g;
    const tags = Array.from(body.matchAll(marker));
    if (!tags.length) continue;
    const last = tags[tags.length - 1];
    if (suffix ? last.index + last[0].length !== body.length : tags[0].index !== 0) continue;
    // Legacy klyric may also contain parenthesized YRC or line-relative markers.
    const relative = angles || (format === 'KLYRIC' && Number(tags[0][1]) < start);
    const words: LyricWord[] = [];
    let previous = start;
    for (const [i, tag] of tags.entries()) {
      const wordStart = Number(tag[1]) + (relative ? start : 0);
      const wordDuration = Number(tag[2]);
      if (!Number.isSafeInteger(wordStart + wordDuration) || wordStart < previous ||
          wordStart >= start + duration) break;
      const wordText = suffix
        ? body.slice(i ? tags[i - 1].index + tags[i - 1][0].length : 0, tag.index)
        : body.slice(tag.index + tag[0].length, tags[i + 1]?.index);
      if (!wordText) break;
      const bounded = Math.min(start + duration - wordStart, Math.max(50, wordDuration));
      words.push({ startTime: wordStart / 1000, duration: bounded / 1000, text: wordText });
      previous = wordStart;
    }
    if (words.length === tags.length && words.some(w => w.text.trim())) {
      result.push({
        time: start / 1000,
        duration: duration / 1000,
        text: words.map(w => w.text).join(''),
        translation: null,
        romaji: null,
        words,
      });
    }
  }

  return result.sort((a, b) => a.time - b.time);
}

export function parseYrc(text: string): LyricLine[] {
  return parseTimed(text, 'YRC');
}

export function parseQrc(text: string): LyricLine[] {
  return parseTimed(text, 'QRC');
}

export function parseKlyric(text: string): LyricLine[] {
  return parseTimed(text, 'KLYRIC');
}

function assignAuxLines(originTimes: number[], aux: RawLyricLine[]): (string | null)[] {
  const assigned: (string | null)[] = new Array(originTimes.length).fill(null);
  if (!originTimes.length || !aux.length) return assigned;

  const cleanAux = aux.filter((item) => {
    const t = item.text.trim();
    return Boolean(t) && t !== '//';
  });
  if (!cleanAux.length) return assigned;

  const bestDiffForOrigin = new Array<number>(originTimes.length).fill(Infinity);
  const assignedAuxIdx = new Array<number>(originTimes.length).fill(-1);

  // Assign each translation/romaji line to its single closest lyric line within 0.65s
  for (let ai = 0; ai < cleanAux.length; ai++) {
    const item = cleanAux[ai];
    let bestOriginIdx = -1;
    let bestDiff = 0.65;
    for (let i = 0; i < originTimes.length; i++) {
      const diff = Math.abs(originTimes[i] - item.time);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestOriginIdx = i;
      }
    }
    if (bestOriginIdx >= 0 && bestDiff < bestDiffForOrigin[bestOriginIdx]) {
      bestDiffForOrigin[bestOriginIdx] = bestDiff;
      assigned[bestOriginIdx] = item.text;
      assignedAuxIdx[bestOriginIdx] = ai;
    }
  }

  const usedAux = new Set(assignedAuxIdx.filter((idx) => idx >= 0));

  // Gentle fallback for rounded-second timestamps on still-unmatched lines using only unassigned aux entries
  for (let i = 0; i < originTimes.length; i++) {
    if (assigned[i] !== null) continue;
    const roundedIdx = cleanAux.findIndex(
      (t, ai) => !usedAux.has(ai) && Math.round(t.time) === Math.round(originTimes[i]),
    );
    if (roundedIdx >= 0) {
      usedAux.add(roundedIdx);
      assigned[i] = cleanAux[roundedIdx].text;
    }
  }

  return assigned;
}

// Prefer coverage over encoding. A stricter tie preserves the source order.
export function compareCoverage(a: RawLyricLine[], b: RawLyricLine[]) {
  const score = (lines: RawLyricLine[]) => {
    const timed = (lines as LyricLine[]).filter(l => l.words?.length);
    return [new Set(lines.map(l => l.time)).size, new Set(timed.map(l => l.time)).size,
      timed.reduce((n, l) => n + l.text.trim().length, 0),
      timed.reduce((n, l) => n + l.words!.length, 0)];
  };
  const left = score(a), right = score(b);
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

// Match each standard line at most once. Allow a wider clock skew only
// for matching text, so closely spaced different lines are not swallowed.
function fillGaps(timed: LyricLine[], plain: RawLyricLine[]) {
  if (!plain.length) return timed;
  const normalize = (s: string) => s.replace(/[\s\p{P}]/gu, '').toLowerCase();
  const occupied = new Set<number>();
  const merged: RawLyricLine[] = [...timed];
  let start = 0;
  for (const row of plain) {
    while (start < timed.length && timed[start].time < row.time - 0.65) start++;
    let match = -1, distance = Infinity;
    for (let i = start; i < timed.length && timed[i].time <= row.time + 0.65; i++) {
      if (occupied.has(i)) continue;
      const delta = Math.abs(timed[i].time - row.time);
      if (delta >= distance || (delta > 0.08 && normalize(row.text) !== normalize(timed[i].text))) continue;
      match = i;
      distance = delta;
    }
    if (match < 0) merged.push(row);
    else occupied.add(match);
  }
  return merged.sort((a, b) => a.time - b.time);
}

function selectLyrics(payload: LyricPayload): { format: WordFormat | 'LRC' | null; lines: RawLyricLine[] } {
  const plain = parseLrc(payload.lrc);
  let best: LyricLine[] = [];
  let chosen: WordFormat | null = null;
  for (const [format, text] of [['YRC', payload.yrc], ['QRC', payload.qrc], ['KLYRIC', payload.klyric]] as const) {
    if (!text) continue;
    const lines = parseTimed(text, format);
    if (lines.length && (!chosen || compareCoverage(lines, best) > 0)) {
      best = lines;
      chosen = format;
    }
  }
  if (chosen) return { format: chosen, lines: fillGaps(best, plain) };
  return { format: plain.length ? 'LRC' : null, lines: plain };
}

export function lyricFormat(payload: LyricPayload): WordFormat | 'LRC' | null {
  return selectLyrics(payload).format;
}

export function parseLyrics(
  lrcOrPayload: string | LyricPayload,
  tlrcFallback = '',
): LyricLine[] {
  const payload: LyricPayload =
    typeof lrcOrPayload === 'string'
      ? { lrc: lrcOrPayload, tlrc: tlrcFallback }
      : lrcOrPayload;

  return decodeLyrics(payload).lyrics;
}

export function decodeLyrics(payload: LyricPayload) {
  const { format, lines } = selectLyrics(payload);
  const times = lines.map((l) => l.time);
  function align(standard = '', yrc = '') {
    const preferred = format === 'YRC' ? yrc : standard;
    const assigned = assignAuxLines(times, parseLrc(preferred));
    const secondary = format === 'YRC' ? standard : format === 'LRC' ? '' : yrc;
    if (!secondary || !assigned.includes(null)) return assigned;
    const fallback = assignAuxLines(times, parseLrc(secondary));
    return assigned.map((value, i) => value ?? fallback[i]);
  }
  const transAssigned = align(payload.tlrc, payload.ytlrc);
  const romaAssigned = align(payload.romalrc, payload.yromalrc);
  const lyrics: LyricLine[] = lines.map((item, i) => ({
    ...item,
    translation: transAssigned[i],
    romaji: romaAssigned[i],
  }));
  return { format, lyrics };
}

export function findActiveLyricIndex(lines: LyricLine[], currentTime: number): number {
  let lo = 0, hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (currentTime + 0.04 >= lines[mid].time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
