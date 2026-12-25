import { GButton, GInput } from '../components/glisse';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Captions, Check, ChevronLeft, ChevronRight, Maximize, MessageSquareText, Minimize, Pause, PictureInPicture2, Play,
  Settings2, Volume2, VolumeX, X,
} from 'lucide-react';
import { api } from './api';
import { useMo, type VideoItem, type VideoRequest } from './store';
import { getServerState, setServerState, useServerStateKey } from './serverState';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

interface Prefs { volume?: number; muted?: boolean; rate?: number; subtitle?: boolean; danmaku?: boolean; danmakuOpacity?: number; danmakuScale?: number }
interface ResumeEntry { t: number; d?: number }
const EMPTY_PREFS: Prefs = {};
/* 视频偏好/续播位置都存在服务端（video.prefs / video.resume），多端共享并实时同步 */
function readPrefs(): Prefs {
  const v = getServerState()['video.prefs'];
  return v && typeof v === 'object' ? v as Prefs : {};
}
function patchPrefs(patch: Partial<Prefs>) {
  if (typeof window === 'undefined') return;
  setServerState('video.prefs', { ...readPrefs(), ...patch });
}
function resumeMap(): Record<string, ResumeEntry> {
  const v = getServerState()['video.resume'];
  return v && typeof v === 'object' ? v as Record<string, ResumeEntry> : {};
}
function readResumeEntry(key?: string): ResumeEntry | null {
  if (!key) return null;
  const entry = resumeMap()[key];
  return entry && typeof entry === 'object' && typeof entry.t === 'number' ? entry : null;
}
function writeResumeEntry(key: string | undefined, entry: ResumeEntry | null) {
  if (!key) return;
  const map = { ...resumeMap() };
  if (entry) map[key] = entry; else delete map[key];
  setServerState('video.resume', map);
}
function fmt(t: number): string {
  if (!isFinite(t) || t < 0) return '0:00';
  const total = Math.floor(t); const h = Math.floor(total / 3600); const m = Math.floor((total % 3600) / 60); const s = total % 60;
  const p = (n: number) => (n < 10 ? '0' + n : String(n));
  return h ? h + ':' + p(m) + ':' + p(s) : m + ':' + p(s);
}
function clamp(v: number, a: number, b: number) { return Math.min(b, Math.max(a, v)); }

/* ------------------------------ 弹幕画布 ------------------------------ */
interface DmItem { t: number; m: number; c: number; x: string; w?: number }

class DanmakuCanvas {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
  items: DmItem[] = [];
  enabled = true;
  opacity = 0.85;
  scale = 1;
  width = 1;
  height = 1;
  lanes = 16;
  lineHeight = 24;
  cursor = 0;
  lastTime = -1;
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }
  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width)); const h = Math.max(1, Math.round(rect.height));
    const dpr = window.devicePixelRatio || 1;
    this.width = w; this.height = h;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    if (this.ctx) this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.lineHeight = Math.max(20, Math.round(h * 0.052 * this.scale));
    this.lanes = Math.max(4, Math.floor((h * 0.78) / this.lineHeight));
    this.items.forEach((it) => { it.w = 0; });
  }
  clear() { this.ctx?.clearRect(0, 0, this.width, this.height); }
  draw(now: number) {
    const ctx = this.ctx; if (!ctx) return;
    ctx.clearRect(0, 0, this.width, this.height);
    if (!this.enabled || !this.items.length) return;
    if (now < this.lastTime - 1) this.cursor = 0;
    while (this.cursor < this.items.length && this.items[this.cursor].t < now - 9) this.cursor += 1;
    this.lastTime = now;
    const fontPx = Math.max(14, Math.round(this.height * 0.052 * this.scale));
    ctx.globalAlpha = this.opacity;
    ctx.font = '600 ' + fontPx + 'px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.lineWidth = Math.max(2, Math.round(fontPx / 8));
    ctx.strokeStyle = 'rgba(0,0,0,.72)';
    for (let i = this.cursor; i < this.items.length; i += 1) {
      const it = this.items[i]; if (it.t > now) break;
      const color = '#' + ('000000' + (it.c || 0xFFFFFF).toString(16)).slice(-6);
      if (it.m === 5 || it.m === 4) {
        if (now - it.t > 4) continue;
        if (!it.w) it.w = ctx.measureText(it.x).width;
        const fx = Math.max(0, (this.width - it.w) / 2);
        const fy = it.m === 5 ? 6 + (i % 3) * this.lineHeight : this.height - (3 - (i % 3)) * this.lineHeight - fontPx - 6;
        ctx.fillStyle = color; ctx.strokeText(it.x, fx, fy); ctx.fillText(it.x, fx, fy);
        continue;
      }
      const progress = (now - it.t) / 8; if (progress > 1) continue;
      if (!it.w) it.w = ctx.measureText(it.x).width;
      const x = this.width - progress * (this.width + it.w);
      const y = 6 + (i % this.lanes) * this.lineHeight;
      ctx.fillStyle = color; ctx.strokeText(it.x, x, y); ctx.fillText(it.x, x, y);
    }
    ctx.globalAlpha = 1;
  }
}

interface SubTrack { name: string; path: string; format: string; language?: string; url: string }
interface Props { request: VideoRequest; onClose: () => void }

export function VideoPlayer({ request, onClose }: Props) {
  const { toast } = useMo();
  const playlist = request.playlist;
  const [index, setIndex] = useState(request.index);
  const item: VideoItem | undefined = playlist[index];
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const hlsRef = useRef<any>(null);
  const dmRef = useRef<DanmakuCanvas | null>(null);
  const saveRef = useRef(0);
  const lastEndedRef = useRef(-1);

  const [mask, setMask] = useState<string | null>('正在准备播放…');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [rates, setRates] = useState<number[]>([]);
  const [rate, setRate] = useState(() => readPrefs().rate || 1);
  const [volume, setVolume] = useState(() => (readPrefs().volume ?? 1));
  const [muted, setMuted] = useState(() => !!readPrefs().muted);
  const [menu, setMenu] = useState<string>('');
  const [tracks, setTracks] = useState<SubTrack[]>([]);
  const [trackIndex, setTrackIndex] = useState<number>(-1);
  const [dmItems, setDmItems] = useState<DmItem[]>([]);
  const [dmOn, setDmOn] = useState(() => readPrefs().danmaku !== false);
  const [dmOpacity, setDmOpacityState] = useState(() => readPrefs().danmakuOpacity ?? 0.85);
  const [dmScale, setDmScaleState] = useState(() => readPrefs().danmakuScale ?? 1);
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [flash, setFlash] = useState('');
  const [idle, setIdle] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const idleTimer = useRef(0);
  const flashTimer = useRef(0);

  /* 服务端视频偏好：远端修改（或首次从服务端拉取）时同步到当前播放器 */
  const serverPrefs = useServerStateKey<Prefs | undefined>('video.prefs', undefined) || EMPTY_PREFS;
  useEffect(() => {
    if (!serverPrefs || typeof serverPrefs !== 'object') return;
    if (typeof serverPrefs.volume === 'number') setVolume(clamp(serverPrefs.volume, 0, 1));
    if (typeof serverPrefs.muted === 'boolean') setMuted(serverPrefs.muted);
    if (typeof serverPrefs.rate === 'number') setRate(serverPrefs.rate);
    if (typeof serverPrefs.danmaku === 'boolean') setDmOn(serverPrefs.danmaku);
    if (typeof serverPrefs.danmakuOpacity === 'number') setDmOpacityState(serverPrefs.danmakuOpacity);
    if (typeof serverPrefs.danmakuScale === 'number') setDmScaleState(serverPrefs.danmakuScale);
  }, [serverPrefs]);
  useEffect(() => {
    const video = videoRef.current; if (!video) return;
    video.volume = clamp(volume, 0, 1); video.muted = muted;
  }, [volume, muted, index]);
  useEffect(() => {
    const video = videoRef.current; if (!video) return;
    video.playbackRate = rate;
  }, [rate, index]);
  useEffect(() => {
    if (!tracks.length) return;
    setTrackIndex((prev) => {
      if (serverPrefs.subtitle === true && prev < 0) return 0;
      if (serverPrefs.subtitle === false && prev >= 0) return -1;
      return prev;
    });
  }, [serverPrefs.subtitle, tracks]);

  const stateRef = useRef({ index, duration, playlist, video: videoRef });
  stateRef.current = { index, duration, playlist, video: videoRef };

  const say = useCallback((text: string, ms = 1800) => {
    setFlash(text); window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(''), ms);
  }, []);

  /* ---------- danmaku canvas lifecycle ---------- */
  useEffect(() => {
    if (!canvasRef.current) return undefined;
    const dm = dmRef.current || (dmRef.current = new DanmakuCanvas(canvasRef.current));
    const onResize = () => dm.resize();
    dm.resize(); window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onResize);
    return () => { window.removeEventListener('resize', onResize); document.removeEventListener('fullscreenchange', onResize); };
  }, []);
  useEffect(() => {
    const dm = dmRef.current; if (!dm) return;
    dm.enabled = dmOn; dm.opacity = dmOpacity; dm.scale = dmScale;
    dm.resize();
    dm.draw(videoRef.current?.currentTime || 0);
  }, [dmOn, dmOpacity, dmScale]);
  useEffect(() => {
    const dm = dmRef.current; if (!dm) return;
    dm.items = dmItems; dm.cursor = 0; dm.lastTime = -1;
    dm.draw(videoRef.current?.currentTime || 0);
  }, [dmItems]);
  useEffect(() => {
    if (!playing) return undefined;
    let raf = 0;
    const tick = () => { dmRef.current?.draw(videoRef.current?.currentTime || 0); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  /* ---------- load item ---------- */
  useEffect(() => {
    const video = videoRef.current; if (!video || !item) return undefined;
    let cancelled = false;
    hlsRef.current?.destroy?.(); hlsRef.current = null;
    setRates([]); setTracks([]); setTrackIndex(-1); setDmItems([]);
    setTime(0); setDuration(0); setBuffered(0); setResumeAt(null); setCountdown(null); setPlaying(false);
    setMask('正在解析播放地址…');
    lastEndedRef.current = -1;

    const startNative = (src: string) => {
      if (cancelled) return;
      video.src = src; video.load();
    };
    const attach = async () => {
      let src = item.src || '';
      let isHls = false;
      if (item.remote) {
        const res = await api<{ url: string }>('/api/video/resolve', 'POST', {
          source_id: item.remote.source_id, episode_url: item.remote.episode_url, anime_url: item.remote.anime_url,
        });
        if (!res.ok || !res.data?.url) { if (!cancelled) setMask('解析失败：' + (res.error || '没有拿到地址')); return; }
        src = res.data.url; isHls = /\.m3u8(\?|$)/i.test(src);
        src = '/api/video/stream?url=' + encodeURIComponent(src);
      }
      if (cancelled) return;
      const Hls = window.Hls;
      if (isHls && Hls && Hls.isSupported()) {
        const hls = new Hls({ lowLatencyMode: false, maxBufferLength: 30, enableWorker: true });
        hlsRef.current = hls;
        hls.loadSource(src); hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (cancelled) return;
          setRates((hls.levels || []).map((l: any) => Number(l.height) || 0));
          setMask(null);
          hls.currentLevel = -1;
        });
        hls.on(Hls.Events.ERROR, (_e: any, data: any) => {
          if (!data?.fatal || cancelled) return;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) { try { hls.startLoad(); return; } catch { /* */ } }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) { try { hls.recoverMediaError(); return; } catch { /* */ } }
          setMask('播放失败：' + (data.details || data.type));
        });
      } else {
        startNative(src);
      }
      // sidecars
      if (item.path) {
        api<{ tracks: SubTrack[] }>('/api/media/subtitles?path=' + encodeURIComponent(item.path)).then((r) => {
          if (!cancelled && r.ok && r.data) {
            setTracks(r.data.tracks || []);
            setTrackIndex(readPrefs().subtitle === false ? -1 : (r.data.tracks?.length ? 0 : -1));
          }
        }).catch(() => undefined);
        api<{ items: DmItem[] }>('/api/media/danmaku?path=' + encodeURIComponent(item.path)).then((r) => {
          if (!cancelled && r.ok && r.data) setDmItems(r.data.items || []);
        }).catch(() => undefined);
      }
    };
    void attach();
    return () => { cancelled = true; hlsRef.current?.destroy?.(); hlsRef.current = null; };
  }, [item?.key]);

  /* ---------- track selection ---------- */
  useEffect(() => {
    const video = videoRef.current; if (!video) return;
    const list = video.textTracks;
    for (let i = 0; i < list.length; i += 1) {
      list[i].mode = i === trackIndex ? 'showing' : 'disabled';
    }
  }, [trackIndex, tracks]);

  /* ---------- video events ---------- */
  const onTime = () => {
    const v = videoRef.current; if (!v) return;
    setTime(v.currentTime);
    if (v.duration && isFinite(v.duration)) setDuration(v.duration);
    let end = 0; for (let i = 0; i < v.buffered.length; i += 1) end = Math.max(end, v.buffered.end(i));
    setBuffered(end);
    if (Date.now() - saveRef.current > 5000) { saveRef.current = Date.now(); savePos(); }
  };
  const savePos = () => {
    const v = videoRef.current; if (!v || !item) return;
    const d = v.duration; const t = v.currentTime;
    if (!isFinite(d) || d <= 0 || t < 5 || t > d - 5) return;
    writeResumeEntry(item.key, { t: Math.round(t), d: Math.round(d) });
  };
  const onLoadedMetadata = () => {
    const v = videoRef.current; if (!v) return;
    setDuration(isFinite(v.duration) ? v.duration : 0);
    setMask(null);
    const saved = readResumeEntry(item?.key);
    if (saved) {
      const d = v.duration;
      if (isFinite(d) && saved.t > Math.min(20, d * 0.1) && saved.t < d - 5) {
        setResumeAt(saved.t); v.pause(); return;
      }
    }
    void tryPlay();
  };
  const tryPlay = () => {
    const v = videoRef.current; if (!v) return;
    v.play().catch(() => { say('点一下画面开始播放', 4000); });
  };
  useEffect(() => {
    if (resumeAt !== null) return;
    if (playing) return;
  }, [resumeAt, playing]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      const v = videoRef.current; if (!v) return;
      const k = ev.key;
      const handled = true;
      if (k === ' ' || k === 'k' || k === 'K') { if (v.paused) tryPlay(); else v.pause(); }
      else if (k === 'ArrowLeft') v.currentTime = clamp(v.currentTime - (ev.shiftKey ? 10 : 5), 0, v.duration || 0);
      else if (k === 'ArrowRight') v.currentTime = clamp(v.currentTime + (ev.shiftKey ? 10 : 5), 0, v.duration || 0);
      else if (k === 'j' || k === 'J') v.currentTime = clamp(v.currentTime - 10, 0, v.duration || 0);
      else if (k === 'l' || k === 'L') v.currentTime = clamp(v.currentTime + 10, 0, v.duration || 0);
      else if (k === 'ArrowUp') { v.muted = false; v.volume = clamp(v.volume + 0.1, 0, 1); }
      else if (k === 'ArrowDown') { v.muted = false; v.volume = clamp(v.volume - 0.1, 0, 1); }
      else if (k === 'm' || k === 'M') { v.muted = !v.muted; patchPrefs({ muted: v.muted }); }
      else if (k === 'f' || k === 'F') toggleFullscreen();
      else if (k === 'p' || k === 'P') togglePip();
      else if (k === 'n' || k === 'N') go(1);
      else if (k === 'c' || k === 'C') setTrackIndex((prev) => (prev >= 0 ? -1 : (tracks.length ? 0 : -1)));
      else if (k === 'd' || k === 'D') setDmOn((prev) => { patchPrefs({ danmaku: !prev }); return !prev; });
      else if (k === '<' || k === ',') setRate((r) => { const n = clamp(r - 0.25, 0.5, 2); v.playbackRate = n; patchPrefs({ rate: n }); return n; });
      else if (k === '>' || k === '.') setRate((r) => { const n = clamp(r + 0.25, 0.5, 2); v.playbackRate = n; patchPrefs({ rate: n }); return n; });
      else if (k === 'Escape') { if (menu) setMenu(''); else onClose(); }
      else return;
      if (handled) ev.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu, tracks.length]);

  /* ---------- countdown next ---------- */
  useEffect(() => {
    if (countdown === null) return undefined;
    if (countdown <= 0) { go(1); return undefined; }
    const timer = window.setTimeout(() => setCountdown((n) => (n === null ? null : n - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  /* ---------- fullscreen ---------- */
  const toggleFullscreen = () => {
    const shell = shellRef.current; if (!shell) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void shell.requestFullscreen?.().catch(() => undefined);
  };
  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === shellRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const togglePip = () => {
    const v = videoRef.current; if (!v) return;
    if (document.pictureInPictureElement) void document.exitPictureInPicture?.();
    else if (document.pictureInPictureEnabled) void v.requestPictureInPicture?.().catch(() => say('这个浏览器不支持画中画'));
    else say('这个浏览器不支持画中画');
  };

  /* ---------- navigation ---------- */
  const go = (delta: number) => {
    setIndex((current) => {
      const next = current + delta;
      if (next < 0 || next >= playlist.length) return current;
      return next;
    });
  };
  const advance = () => { setCountdown(null); savePos(); if (index + 1 < playlist.length) setIndex(index + 1); };
  const onEnded = () => {
    setCountdown(null);
    writeResumeEntry(item?.key, null);
    if (index + 1 < playlist.length) setCountdown(5);
  };

  /* ---------- idle hide controls ---------- */
  const wake = () => {
    setIdle(false); window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => { if (!videoRef.current?.paused) setIdle(true); }, 2800);
  };
  useEffect(() => { wake(); return () => window.clearTimeout(idleTimer.current); }, []);
  useEffect(() => { if (!playing) setIdle(false); }, [playing]);

  const changeVolume = (v: number) => {
    const el = videoRef.current; if (!el) return;
    el.muted = false; el.volume = v; patchPrefs({ volume: v, muted: false });
  };
  const toggleMute = () => {
    const el = videoRef.current; if (!el) return;
    el.muted = !el.muted; patchPrefs({ muted: el.muted });
  };
  const selectTrack = (i: number) => { setTrackIndex(i); patchPrefs({ subtitle: i >= 0 }); setMenu(''); };
  const setSpeed = (r: number) => { setRate(r); const v = videoRef.current; if (v) v.playbackRate = r; patchPrefs({ rate: r }); setMenu(''); };
  const setQuality = (i: number) => { if (hlsRef.current) hlsRef.current.currentLevel = i; setMenu(''); };
  const setDmOpacity = (v: number) => { setDmOpacityState(v); patchPrefs({ danmakuOpacity: v }); };
  const setDmScale = (v: number) => { setDmScaleState(v); patchPrefs({ danmakuScale: v }); };

  if (!item) return null;

  const pct = duration ? clamp(time / duration, 0, 1) * 100 : 0;
  const bufPct = duration ? clamp(buffered / duration, 0, 1) * 100 : 0;
  const currentLevel = hlsRef.current ? hlsRef.current.currentLevel : -1;

  return createPortal(
    <div className="mo-vp-layer" role="dialog" aria-modal="true" aria-label="视频播放器">
      <div ref={shellRef} className={'mo-vp-shell' + (idle ? ' is-idle' : '')} onMouseMove={wake} onTouchStart={wake}>
        <video
          ref={videoRef}
          className="mo-vp-video"
          playsInline
          preload="metadata"
          onClick={() => { const v = videoRef.current; if (!v) return; if (v.paused) tryPlay(); else v.pause(); }}
          onTimeUpdate={onTime}
          onLoadedMetadata={onLoadedMetadata}
          onLoadedData={() => { setMask(null); setRate(videoRef.current?.playbackRate || rate); }}
          onCanPlay={() => setMask(null)}
          onWaiting={() => { if (!videoRef.current?.paused) setBuffered(0); }}
          onPlay={() => { setPlaying(true); wake(); }}
          onPause={() => { setPlaying(false); savePos(); }}
          onEnded={onEnded}
          onVolumeChange={() => { const v = videoRef.current; if (v) { setVolume(v.volume); setMuted(v.muted); patchPrefs({ volume: v.volume, muted: v.muted }); } }}
          onRateChange={() => { const v = videoRef.current; if (v) { setRate(v.playbackRate); patchPrefs({ rate: v.playbackRate }); } }}
          onError={() => { const e = videoRef.current?.error; setMask(e ? '播放出错（错误码 ' + e.code + '）' : '播放出错'); }}
        />
        <canvas ref={canvasRef} className="mo-vp-danmaku" aria-hidden="true" />
        {mask && <div className="mo-vp-mask"><span className="mo-spinner" aria-hidden="true" /><span>{mask}</span></div>}

        {!mask && !playing && resumeAt === null && countdown === null && (
          <GButton type="button" className="mo-vp-bigplay" onClick={tryPlay} aria-label="播放"><Play size={30} /></GButton>
        )}

        {resumeAt !== null && (
          <div className="mo-vp-resume">
            <span>上次看到 {fmt(resumeAt)}</span>
            <GButton type="button" className="mo-vp-chip" onClick={() => { const v = videoRef.current; if (v) v.currentTime = resumeAt; setResumeAt(null); tryPlay(); }}>继续播放</GButton>
            <GButton type="button" className="mo-vp-chip ghost" onClick={() => { writeResumeEntry(item.key, null); setResumeAt(null); tryPlay(); }}>从头开始</GButton>
          </div>
        )}

        {countdown !== null && (
          <div className="mo-vp-next">
            <div>即将播放：{playlist[index + 1]?.title || '下一集'}（{countdown} 秒）</div>
            <div className="mo-vp-next-ops">
              <GButton type="button" className="mo-vp-chip" onClick={advance}>立即播放</GButton>
              <GButton type="button" className="mo-vp-chip ghost" onClick={() => setCountdown(null)}>取消</GButton>
            </div>
          </div>
        )}

        {flash && <div className="mo-vp-flash">{flash}</div>}

        <div className="mo-vp-top">
          <div className="mo-vp-title">{request.heading || item.title}{playlist.length > 1 ? '　' + (index + 1) + ' / ' + playlist.length : ''}</div>
          <GButton type="button" className="mo-vp-icon" onClick={onClose} aria-label="关闭播放器"><X size={20} /></GButton>
        </div>

        <div className="mo-vp-controls" onClick={(e) => e.stopPropagation()}>
          <div className="mo-vp-progress">
            <div className="mo-vp-buffer" style={{ width: bufPct + '%' }} />
            <div className="mo-vp-played" style={{ width: pct + '%' }} />
            <GInput
              type="range" min={0} max={1000} step={1} value={Math.round(pct * 10)} aria-label="播放进度"
              onChange={(e) => { const v = videoRef.current; if (v && duration) v.currentTime = (Number(e.target.value) / 1000) * duration; }}
            />
          </div>
          <div className="mo-vp-row">
            <GButton type="button" className="mo-vp-icon" onClick={() => go(-1)} disabled={index <= 0} aria-label="上一集"><ChevronLeft size={20} /></GButton>
            <GButton type="button" className="mo-vp-icon main" onClick={() => { const v = videoRef.current; if (!v) return; if (v.paused) tryPlay(); else v.pause(); }} aria-label={playing ? '暂停' : '播放'}>
              {playing ? <Pause size={20} /> : <Play size={20} />}
            </GButton>
            <GButton type="button" className="mo-vp-icon" onClick={() => go(1)} disabled={index >= playlist.length - 1} aria-label="下一集"><ChevronRight size={20} /></GButton>
            <span className="mo-vp-clock">{fmt(time)} / {fmt(duration)}</span>
            <span className="mo-vp-grow" />

            <div className="mo-vp-pop-wrap">
              <GButton type="button" className="mo-vp-text" onClick={() => setMenu(menu === 'speed' ? '' : 'speed')}>{rate}x</GButton>
              {menu === 'speed' && (
                <div className="mo-vp-menu">
                  {SPEEDS.map((s) => (
                    <GButton key={s} type="button" className={'mo-vp-mi' + (Math.abs(s - rate) < 0.01 ? ' active' : '')} onClick={() => setSpeed(s)}>
                      <span>{s}x</span>{Math.abs(s - rate) < 0.01 && <Check size={14} />}
                    </GButton>
                  ))}
                </div>
              )}
            </div>

            {rates.length > 1 && (
              <div className="mo-vp-pop-wrap">
                <GButton type="button" className="mo-vp-text" onClick={() => setMenu(menu === 'quality' ? '' : 'quality')}>画质</GButton>
                {menu === 'quality' && (
                  <div className="mo-vp-menu">
                    <GButton type="button" className={'mo-vp-mi' + (currentLevel === -1 ? ' active' : '')} onClick={() => setQuality(-1)}><span>自动</span>{currentLevel === -1 && <Check size={14} />}</GButton>
                    {rates.map((h, i) => (
                      <GButton key={i} type="button" className={'mo-vp-mi' + (currentLevel === i ? ' active' : '')} onClick={() => setQuality(i)}>
                        <span>{h ? h + 'p' : '档位 ' + (i + 1)}</span>{currentLevel === i && <Check size={14} />}
                      </GButton>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tracks.length > 0 && (
              <div className="mo-vp-pop-wrap">
                <GButton type="button" className={'mo-vp-icon' + (trackIndex >= 0 ? ' on' : '')} onClick={() => setMenu(menu === 'subtitle' ? '' : 'subtitle')} aria-label="字幕" title="字幕 (C)"><Captions size={18} /></GButton>
                {menu === 'subtitle' && (
                  <div className="mo-vp-menu">
                    <GButton type="button" className={'mo-vp-mi' + (trackIndex < 0 ? ' active' : '')} onClick={() => selectTrack(-1)}><span>关闭字幕</span>{trackIndex < 0 && <Check size={14} />}</GButton>
                    {tracks.map((t, i) => (
                      <GButton key={i} type="button" className={'mo-vp-mi' + (trackIndex === i ? ' active' : '')} onClick={() => selectTrack(i)}>
                        <span>{t.language || t.name}</span>{trackIndex === i && <Check size={14} />}
                      </GButton>
                    ))}
                  </div>
                )}
              </div>
            )}

            {dmItems.length > 0 && (
              <div className="mo-vp-pop-wrap">
                <GButton type="button" className={'mo-vp-icon' + (dmOn ? ' on' : '')} onClick={() => setMenu(menu === 'danmaku' ? '' : 'danmaku')} aria-label="弹幕" title="弹幕 (D)">
                  <MessageSquareText size={18} /><span className="mo-vp-badge">{dmItems.length > 999 ? Math.round(dmItems.length / 100) / 10 + 'k' : dmItems.length}</span>
                </GButton>
                {menu === 'danmaku' && (
                  <div className="mo-vp-menu wide">
                    <GButton type="button" className={'mo-vp-mi' + (dmOn ? ' active' : '')} onClick={() => { setDmOn((p) => { patchPrefs({ danmaku: !p }); return !p; }); }}><span>弹幕：{dmOn ? '开' : '关'}</span>{dmOn && <Check size={14} />}</GButton>
                    <div className="mo-vp-menu-label">字号</div>
                    <div className="mo-vp-row2">
                      {[['小', 0.8], ['中', 1], ['大', 1.3]].map(([label, v]) => (
                        <GButton key={String(v)} type="button" className={'mo-vp-chip' + (Math.abs(dmScale - Number(v)) < 0.05 ? '' : ' ghost')} onClick={() => setDmScale(Number(v))}>{label}</GButton>
                      ))}
                    </div>
                    <div className="mo-vp-menu-label">透明度</div>
                    <div className="mo-vp-row2">
                      {[0.3, 0.55, 0.85, 1].map((v) => (
                        <GButton key={v} type="button" className={'mo-vp-chip' + (Math.abs(dmOpacity - v) < 0.05 ? '' : ' ghost')} onClick={() => setDmOpacity(v)}>{Math.round(v * 100)}%</GButton>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <GButton type="button" className="mo-vp-icon" onClick={toggleMute} aria-label="静音">{muted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}</GButton>
            <GInput
              className="mo-vp-vol" type="range" min={0} max={100} step={1} value={Math.round((muted ? 0 : volume) * 100)} aria-label="音量"
              onChange={(e) => changeVolume(Number(e.target.value) / 100)}
            />
            <GButton type="button" className="mo-vp-icon" onClick={togglePip} aria-label="画中画"><PictureInPicture2 size={18} /></GButton>
            <GButton type="button" className="mo-vp-icon" onClick={toggleFullscreen} aria-label="全屏">{fullscreen ? <Minimize size={18} /> : <Maximize size={18} />}</GButton>
            <GButton type="button" className="mo-vp-icon" onClick={() => setMenu(menu === 'help' ? '' : 'help')} aria-label="快捷键"><Settings2 size={17} /></GButton>
            {menu === 'help' && (
              <div className="mo-vp-menu wide help">
                <div>空格 播放/暂停 · ←→ 5 秒 · J/L 10 秒</div>
                <div>↑↓ 音量 · M 静音 · F 全屏 · P 画中画</div>
                <div>N 下一集 · C 字幕 · D 弹幕 · &lt; &gt; 倍速</div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function VideoPlayerHost() {
  const { video, closeVideo } = useMo();
  if (!video) return null;
  return <VideoPlayer request={video} onClose={closeVideo} />;
}
