import { GButton, GInput } from '../components/glisse';
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { ChevronUp, ListMusic, Music2, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react';
import { api } from './api';
import type { MusicLibraryItem, Song } from './types';
import { getServerState, setServerState, useServerStateKey, useServerStateLoaded } from './serverState';

export interface AudioTrack {
  id: string; kind: 'local' | 'remote'; name: string; artist?: string; album?: string;
  cover?: string; src?: string; path?: string; song_id?: string; duration?: number;
}

export function trackFromSong(song: Song): AudioTrack {
  return {
    id: 'song:' + song.song_id, kind: 'remote', song_id: String(song.song_id || ''),
    name: song.name || '', artist: song.artist || '', album: song.album || '',
    cover: song.cover || '', duration: Number(song.duration) || 0,
  };
}
export function trackFromLocal(item: MusicLibraryItem): AudioTrack {
  return {
    id: 'local:' + item.id, kind: 'local', name: item.name || '', artist: item.artist || '',
    cover: item.cover || '', src: item.url, path: item.path,
  };
}

type Mode = 'order' | 'one' | 'shuffle';
interface AudioContextValue {
  queue: AudioTrack[]; index: number; current: AudioTrack | null; playing: boolean;
  time: number; duration: number; volume: number; muted: boolean; mode: Mode;
  playList: (tracks: AudioTrack[], index: number) => void;
  playIndex: (index: number, opts?: { seek?: number }) => void;
  enqueue: (tracks: AudioTrack[]) => void;
  toggle: () => void; next: (auto?: boolean) => void; prev: () => void;
  seek: (time: number) => void; setVolume: (v: number) => void; toggleMute: () => void;
  cycleMode: () => void; remove: (i: number) => void; clear: () => void; stop: () => void;
}
const AudioCtx = createContext<AudioContextValue | null>(null);
export function useAudio(): AudioContextValue {
  const v = useContext(AudioCtx); if (!v) throw new Error('useAudio outside AudioProvider'); return v;
}
interface AudioPrefsShape { volume?: number; muted?: boolean; mode?: string }
interface AudioSavedShape { tracks?: AudioTrack[]; index?: number; time?: number }
function readAudioPrefs(): AudioPrefsShape {
  const v = getServerState()['audio.prefs'];
  return v && typeof v === 'object' ? v as AudioPrefsShape : {};
}
function readAudioSaved(): AudioSavedShape | null {
  const v = getServerState()['audio.state'];
  return v && typeof v === 'object' ? v as AudioSavedShape : null;
}
function savedQueue(): AudioTrack[] {
  const saved = readAudioSaved();
  return saved && Array.isArray(saved.tracks) ? saved.tracks.slice(0, 100) : [];
}
function savedTime(q: AudioTrack[]): number {
  const saved = readAudioSaved();
  return q.length && saved && typeof saved.time === 'number' && isFinite(saved.time) ? saved.time : 0;
}
function savedIndex(q: AudioTrack[]): number {
  const saved = readAudioSaved();
  if (!q.length || !saved) return -1;
  return Math.min(q.length - 1, Math.max(0, Number(saved.index ?? 0) || 0));
}

export function AudioProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<AudioTrack[]>(() => savedQueue());
  const [index, setIndex] = useState<number>(() => savedIndex(savedQueue()));
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState<number>(() => savedTime(savedQueue()));
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState<number>(() => {
    const prefs = readAudioPrefs();
    return typeof prefs.volume === 'number' ? clampNum(prefs.volume, 0, 1) : 0.9;
  });
  const [muted, setMuted] = useState<boolean>(() => readAudioPrefs().muted === true);
  const [mode, setMode] = useState<Mode>(() => {
    const m = readAudioPrefs().mode;
    return m === 'one' || m === 'shuffle' || m === 'order' ? m : 'order';
  });
  const [queueOpen, setQueueOpen] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const queueRef = useRef<AudioTrack[]>([]); queueRef.current = queue;
  const indexRef = useRef(-1); indexRef.current = index;
  const modeRef = useRef<Mode>('order'); modeRef.current = mode;
  const timeRef = useRef(0); timeRef.current = time;
  const pendingSeekRef = useRef(0);
  const bootRef = useRef(false);
  if (!bootRef.current) { bootRef.current = true; pendingSeekRef.current = queue.length ? time : 0; }
  const cacheRef = useRef<Record<string, { src: string; at: number }>>({});
  const retriedRef = useRef<Record<string, boolean>>({});
  const saveRef = useRef(0);
  const saveTimerRef = useRef(0);

  /* 服务端快照：主题之外的音频偏好与队列/曲目/进度都从服务端读取并实时同步 */
  const serverLoaded = useServerStateLoaded();
  const serverPrefs = useServerStateKey<AudioPrefsShape | undefined>('audio.prefs', undefined);
  const serverSaved = useServerStateKey<AudioSavedShape | null | undefined>('audio.state', undefined) ?? null;

  useEffect(() => {
    if (!serverPrefs || typeof serverPrefs !== 'object') return;
    if (typeof serverPrefs.volume === 'number') setVolumeState(clampNum(serverPrefs.volume, 0, 1));
    if (typeof serverPrefs.muted === 'boolean') setMuted(serverPrefs.muted);
    if (serverPrefs.mode === 'one' || serverPrefs.mode === 'shuffle' || serverPrefs.mode === 'order') setMode(serverPrefs.mode);
  }, [serverPrefs]);

  const localStateJson = JSON.stringify(queue.length ? { tracks: queue.slice(0, 100), index, time: Math.round(time) } : null);
  const localStateJsonRef = useRef(localStateJson);
  localStateJsonRef.current = localStateJson;
  const lastSentAudioRef = useRef('');
  useEffect(() => {
    if (!serverLoaded) return; // 首屏用缓存初始化，等服务端返回后再做远端同步
    const incoming = JSON.stringify(serverSaved ?? null);
    if (incoming === localStateJsonRef.current || incoming === lastSentAudioRef.current) return;
    const saved = serverSaved;
    if (!saved || !Array.isArray(saved.tracks) || !saved.tracks.length) {
      if (queueRef.current.length) {
        audioRef.current?.pause();
        queueRef.current = []; indexRef.current = -1;
        setQueue([]); setIndex(-1); setTime(0); setDuration(0); setPlaying(false);
      }
      return;
    }
    const tracks = saved.tracks.slice(0, 100);
    const nextIndex = Math.min(tracks.length - 1, Math.max(0, Number(saved.index ?? 0) || 0));
    const nextTime = typeof saved.time === 'number' && isFinite(saved.time) ? saved.time : 0;
    const prevTrack = queueRef.current[indexRef.current];
    const nextTrack = tracks[nextIndex];
    const trackChanged = !prevTrack || !nextTrack || prevTrack.id !== nextTrack.id;
    queueRef.current = tracks; indexRef.current = nextIndex;
    setQueue(tracks); setIndex(nextIndex); setTime(nextTime);
    pendingSeekRef.current = nextTime;
    if (trackChanged) {
      const el = audioRef.current;
      if (el) { el.pause(); el.removeAttribute('src'); el.load(); }
      setPlaying(false); setDuration(0);
    } else if (audioRef.current && audioRef.current.src && Math.abs(audioRef.current.currentTime - nextTime) > 2) {
      audioRef.current.currentTime = nextTime;
    }
  }, [serverSaved, serverLoaded]);

  /* apply volume/muted to element */
  useEffect(() => {
    const el = audioRef.current; if (!el) return; el.volume = volume; el.muted = muted;
  }, [volume, muted]);

  useEffect(() => { if (audioRef.current) audioRef.current.volume = volume; /* initial */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateMediaSession = useCallback((track: AudioTrack) => {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.name || '未知歌曲', artist: track.artist || '', album: track.album || '',
        artwork: track.cover ? [{ src: track.cover, sizes: '512x512', type: 'image/jpeg' }] : [],
      });
    } catch { /* */ }
  }, []);

  const sourceOf = useCallback(async (track: AudioTrack): Promise<string> => {
    if (track.kind === 'local') return track.src || (track.path ? '/api/media/stream?path=' + encodeURIComponent(track.path) : '');
    const cached = cacheRef.current[track.id];
    if (cached && Date.now() - cached.at < 20 * 60 * 1000) return cached.src;
    const res = await api<{ url: string }>('/api/music/preview', 'POST', { song_id: track.song_id });
    if (!res.ok || !res.data?.url) throw new Error(res.error || '没有可播放的直链');
    cacheRef.current[track.id] = { src: res.data.url, at: Date.now() };
    return res.data.url;
  }, []);

  const playIndex = useCallback(async (i: number, opts?: { seek?: number }) => {
    const q = queueRef.current;
    if (i < 0 || i >= q.length) return;
    setIndex(i);
    const track = q[i];
    const el = audioRef.current; if (!el) return;
    try {
      const src = await sourceOf(track);
      if (el.src !== new URL(src, window.location.href).href) el.src = src;
      const seek = opts?.seek ?? pendingSeekRef.current ?? 0;
      pendingSeekRef.current = 0;
      if (seek > 0) {
        const onMeta = () => {
          el.removeEventListener('loadedmetadata', onMeta);
          if (isFinite(el.duration) && seek < el.duration - 2) el.currentTime = seek;
        };
        el.addEventListener('loadedmetadata', onMeta);
      }
      await el.play();
      updateMediaSession(track);
      retriedRef.current[track.id] = false;
    } catch (err: any) {
      // 浏览器自动播放被拦时，只是保持暂停，不弹错误
      if (err && err.name === 'NotAllowedError') return;
      throw err;
    }
  }, [sourceOf, updateMediaSession]);

  const playList = useCallback((tracks: AudioTrack[], start: number) => {
    const q = tracks.slice(0, 200);
    queueRef.current = q;
    setQueue(q);
    pendingSeekRef.current = 0;
    void playIndex(start).catch(() => undefined);
    setIndex(start);
  }, [playIndex]);

  const enqueue = useCallback((tracks: AudioTrack[]) => {
    setQueue((prev) => {
      const ids = new Set(prev.map((t) => t.id));
      return [...prev, ...tracks.filter((t) => !ids.has(t.id))].slice(0, 200);
    });
  }, []);

  const toggle = useCallback(() => {
    const el = audioRef.current; if (!el) return;
    if (indexRef.current < 0) { if (queueRef.current.length) void playIndex(0); return; }
    if (el.paused) { if (!el.src) void playIndex(indexRef.current); else void el.play().catch(() => undefined); }
    else el.pause();
  }, [playIndex]);

  const next = useCallback((auto = false) => {
    const q = queueRef.current; if (!q.length) return;
    if (auto && modeRef.current === 'one') { const el = audioRef.current; if (el) { el.currentTime = 0; void el.play(); } return; }
    let n: number;
    if (modeRef.current === 'shuffle' && q.length > 1) { do { n = Math.floor(Math.random() * q.length); } while (n === indexRef.current); }
    else { n = indexRef.current + 1; if (n >= q.length) { if (auto) { audioRef.current?.pause(); return; } n = 0; } }
    void playIndex(n);
  }, [playIndex]);

  const prev = useCallback(() => {
    const el = audioRef.current; const q = queueRef.current; if (!el || !q.length) return;
    if (el.currentTime > 3) { el.currentTime = 0; return; }
    void playIndex(indexRef.current <= 0 ? q.length - 1 : indexRef.current - 1);
  }, [playIndex]);

  const seek = useCallback((t: number) => { const el = audioRef.current; if (el) el.currentTime = t; }, []);
  const setVolume = useCallback((v: number) => { setVolumeState(clampNum(v, 0, 1)); setMuted(false); }, []);
  const toggleMute = useCallback(() => setMuted((m) => !m), []);
  const cycleMode = useCallback(() => {
    setMode((m) => (m === 'order' ? 'one' : m === 'one' ? 'shuffle' : 'order'));
  }, []);
  const remove = useCallback((i: number) => {
    setQueue((q) => {
      const nextQ = q.filter((_, idx) => idx !== i);
      if (i === indexRef.current) {
        if (nextQ.length) void playIndex(Math.min(i, nextQ.length - 1));
        else { audioRef.current?.pause(); setIndex(-1); }
      } else if (i < indexRef.current) setIndex((x) => x - 1);
      return nextQ;
    });
  }, [playIndex]);
  const clear = useCallback(() => { audioRef.current?.pause(); setQueue([]); setIndex(-1); setQueueOpen(false); }, []);
  const stop = useCallback(() => {
    const el = audioRef.current; if (el) { el.pause(); el.removeAttribute('src'); el.load(); }
    setIndex(-1); setPlaying(false); setTime(0); setDuration(0);
  }, []);

  /* 持久化到服务端（多端共享）：偏好立即合并；队列/进度 1.5s 节流 + 尾触发 */
  useEffect(() => {
    const cur = getServerState()['audio.prefs'];
    const next = { volume, muted, mode };
    if (JSON.stringify(cur) === JSON.stringify(next)) return;
    setServerState('audio.prefs', next);
  }, [mode, muted, volume]);

  const persistAudioState = useCallback(() => {
    const state = queueRef.current.length
      ? { tracks: queueRef.current.slice(0, 100), index: indexRef.current, time: timeRef.current }
      : null;
    const cur = getServerState()['audio.state'] ?? null;
    if (JSON.stringify(cur) === JSON.stringify(state)) return;
    lastSentAudioRef.current = JSON.stringify(state);
    setServerState('audio.state', state);
    saveRef.current = Date.now();
  }, []);
  const persistRef = useRef(persistAudioState);
  persistRef.current = persistAudioState;
  useEffect(() => {
    const elapsed = Date.now() - saveRef.current;
    if (elapsed >= 1500) {
      window.clearTimeout(saveTimerRef.current); saveTimerRef.current = 0;
      persistRef.current();
      return undefined;
    }
    if (!saveTimerRef.current) {
      saveTimerRef.current = window.setTimeout(() => { saveTimerRef.current = 0; persistRef.current(); }, 1500 - elapsed);
    }
    return undefined;
  }, [queue, index, time]);

  const onError = useCallback(() => {
    const track = queueRef.current[indexRef.current]; if (!track) return;
    if (track.kind === 'remote' && !retriedRef.current[track.id]) {
      retriedRef.current[track.id] = true;
      delete cacheRef.current[track.id];
      void playIndex(indexRef.current, { seek: audioRef.current?.currentTime || 0 });
    }
  }, [playIndex]);

  const current = index >= 0 && index < queue.length ? queue[index] : null;

  const value = useMemo<AudioContextValue>(() => ({
    queue, index, current, playing, time, duration, volume, muted, mode,
    playList, playIndex: (i, opts) => void playIndex(i, opts), enqueue, toggle, next, prev, seek,
    setVolume, toggleMute, cycleMode, remove, clear, stop,
  }), [queue, index, current, playing, time, duration, volume, muted, mode, playList, playIndex, enqueue, toggle, next, prev, seek, setVolume, toggleMute, cycleMode, remove, clear, stop]);

  return (
    <AudioCtx.Provider value={value}>
      {children}
      <audio
        ref={audioRef}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={() => { const el = audioRef.current; if (el) setTime(el.currentTime); }}
        onLoadedMetadata={() => { const el = audioRef.current; if (el) setDuration(isFinite(el.duration) ? el.duration : 0); }}
        onDurationChange={() => { const el = audioRef.current; if (el) setDuration(isFinite(el.duration) ? el.duration : 0); }}
        onEnded={() => next(true)}
        onError={onError}
      />
      <AudioDock queueOpen={queueOpen} setQueueOpen={setQueueOpen} />
    </AudioCtx.Provider>
  );
}

function clampNum(v: number, a: number, b: number) { return Math.min(b, Math.max(a, v)); }

function timeText(t: number) {
  if (!isFinite(t) || t < 0) return '0:00';
  const s = Math.floor(t); const m = Math.floor(s / 60); const sec = s % 60;
  return m + ':' + (sec < 10 ? '0' + sec : String(sec));
}

function AudioDock({ queueOpen, setQueueOpen }: { queueOpen: boolean; setQueueOpen: (v: boolean) => void }) {
  const a = useAudio();
  const cur = a.current;
  if (!cur) return null;
  const modeIcon = a.mode === 'one' ? <Repeat1 size={15} /> : a.mode === 'shuffle' ? <Shuffle size={15} /> : <Repeat size={15} />;
  const modeLabel = a.mode === 'one' ? '单曲循环' : a.mode === 'shuffle' ? '随机播放' : '顺序播放';
  const pct = a.duration > 0 ? (a.time / a.duration) : 0;
  return (
    <>
      <div className="mo-audio-dock" role="region" aria-label="音频播放器">
        <span className="mo-ad-cover">{cur.cover ? <img src={cur.cover} alt="" /> : <Music2 size={18} />}</span>
        <span className="mo-ad-info"><strong>{cur.name}</strong><small>{cur.artist || '未知歌手'}</small></span>
        <span className="mo-ad-time">{timeText(a.time)}</span>
        <GInput
          className="mo-ad-seek" type="range" min={0} max={1000} value={Math.round(pct * 1000)} aria-label="音频进度"
          style={{ background: 'linear-gradient(to right, var(--accent) ' + (pct * 100) + '%, var(--line) ' + (pct * 100) + '%)' }}
          onChange={(e) => { if (a.duration > 0) a.seek((Number(e.target.value) / 1000) * a.duration); }}
        />
        <span className="mo-ad-time">{timeText(a.duration)}</span>
        <GButton type="button" className="mo-ad-btn" onClick={a.prev} aria-label="上一首"><SkipBack size={16} /></GButton>
        <GButton type="button" className="mo-ad-btn play" onClick={a.toggle} aria-label={a.playing ? '暂停' : '播放'}>{a.playing ? <Pause size={16} /> : <Play size={16} />}</GButton>
        <GButton type="button" className="mo-ad-btn" onClick={() => a.next(false)} aria-label="下一首"><SkipForward size={16} /></GButton>
        <GButton type="button" className="mo-ad-btn" onClick={a.cycleMode} title={modeLabel} aria-label={modeLabel}>{modeIcon}</GButton>
        <GButton type="button" className="mo-ad-btn" onClick={a.toggleMute} aria-label="静音">{a.muted || a.volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}</GButton>
        <GInput className="mo-ad-vol" type="range" min={0} max={100} value={Math.round((a.muted ? 0 : a.volume) * 100)} aria-label="音量" onChange={(e) => a.setVolume(Number(e.target.value) / 100)} />
        <GButton type="button" className="mo-ad-btn" onClick={() => setQueueOpen(!queueOpen)} aria-label="播放队列"><ListMusic size={16} /><span className="mo-ad-count">{a.queue.length}</span></GButton>
        <GButton type="button" className="mo-ad-btn" onClick={a.stop} aria-label="停止"><X size={16} /></GButton>
      </div>
      {queueOpen && (
        <div className="mo-audio-queue" role="dialog" aria-label="播放队列">
          <div className="mo-aq-head"><ListMusic size={15} /> 播放队列 <span>{a.queue.length}</span><span className="grow" /><GButton type="button" onClick={a.clear}>清空</GButton><GButton type="button" onClick={() => setQueueOpen(false)} aria-label="收起"><X size={14} /></GButton></div>
          <div className="mo-aq-list">
            {a.queue.map((t, i) => (
              <div key={t.id + i} className={'mo-aq-row' + (i === a.index ? ' active' : '')} onClick={() => void a.playIndex(i)}>
                <span className="mo-aq-no">{i === a.index && a.playing ? '♪' : i + 1}</span>
                <span className="mo-aq-main"><strong>{t.name}</strong><small>{t.artist || ''}{t.kind === 'local' ? ' · 本地' : ''}</small></span>
                <GButton type="button" className="mo-aq-x" onClick={(e) => { e.stopPropagation(); a.remove(i); }} aria-label="移出队列"><X size={13} /></GButton>
              </div>
            ))}
          </div>
        </div>
      )}
      <GButton type="button" className="mo-audio-mini" onClick={() => setQueueOpen(!queueOpen)} aria-label="展开队列"><ChevronUp size={14} /></GButton>
    </>
  );
}
