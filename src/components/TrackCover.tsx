import { useEffect, useRef, useState } from 'react';
import { musicService, trackCoverOrFallback, usePlayerStore } from '../stores/usePlayerStore';
import { songSourceOf, type Track } from '../types/music';

type Listener = (url: string) => void;
type Job = { listeners: Set<Listener>; controller?: AbortController };
const jobs = new Map<string, Job>();
let running = 0;
let cooldown = 0;

function drain() {
  for (const [id, job] of jobs) {
    if (running >= 2) break;
    if (job.controller) continue;
    if (Date.now() < cooldown) { jobs.delete(id); continue; }
    const controller = job.controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    running++;
    void musicService.qqCover(id, controller.signal).then(url => {
      if (url) job.listeners.forEach(notify => notify(url));
    }).catch(error => {
      if ([403, 429, 503].includes(error?.status)) cooldown = Date.now() + 30000;
    }).finally(() => {
      clearTimeout(timeout);
      running--;
      if (jobs.get(id) === job) jobs.delete(id);
      drain();
    });
  }
}

function subscribe(id: string, notify: Listener) {
  const job: Job = jobs.get(id) ?? { listeners: new Set() };
  jobs.set(id, job);
  job.listeners.add(notify);
  drain();
  return () => {
    job.listeners.delete(notify);
    if (!job.listeners.size && jobs.get(id) === job) {
      jobs.delete(id);
      job.controller?.abort();
    }
  };
}

export function TrackCover({ track }: { track: Track }) {
  const ref = useRef<HTMLImageElement>(null);
  const [detail, setDetail] = useState<{id: string; url: string}>();
  const id = String(track.id);
  const playing = usePlayerStore(s => s.currentTrack?.id === track.id ? s.currentTrack.cover : '');
  const cover = playing || track.cover || musicService.cachedCover(id) || (detail?.id === id ? detail.url : '');
  useEffect(() => {
    if (cover || songSourceOf(id) !== 'qq' || !ref.current) return;
    let stop: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const cancel = () => { clearTimeout(timer); stop?.(); stop = undefined; };
    const observer = new IntersectionObserver(([entry]) => {
      cancel();
      if (entry.isIntersecting) timer = setTimeout(() => {
        stop = subscribe(id, url => setDetail({ id, url }));
      }, 150);
    });
    observer.observe(ref.current);
    return () => { observer.disconnect(); cancel(); };
  }, [id, cover]);
  return <img ref={ref} loading="lazy" alt="" src={cover || trackCoverOrFallback(track)}
    onError={e => {
      const fallback = trackCoverOrFallback({ ...track, cover: '' });
      if (e.currentTarget.getAttribute('src') !== fallback) e.currentTarget.src = fallback;
    }} />;
}
