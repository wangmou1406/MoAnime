import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { api } from './api';
import { ensureServerState, refreshServerState, registerServerStateSocket, setServerStateErrorHandler } from './serverState';
import type {
  BrowserResolverStatus, FfmpegStatus, HistoryItem, LibraryData, LogEntry, Meta, MusicLibraryData,
  MusicTask, NetworkStatus, Settings, Source, SourceType, Stats, Task, TaskStats,
} from './types';

export type ToastTone = 'success' | 'info' | 'warning' | 'danger';
export interface ToastItem { id: number; title: string; description?: string; tone: ToastTone }
export interface ConfirmState { title: string; description?: string; confirmLabel?: string; danger?: boolean }

export interface VideoItem {
  title: string;
  key: string;
  path?: string;
  src?: string;
  remote?: { source_id: number; episode_url: string; anime_url: string };
}
export interface VideoRequest { playlist: VideoItem[]; index: number; heading?: string }

export interface MoContextValue {
  meta: Meta | null;
  settings: Settings;
  settingsDefaults: Settings;
  schemes: Record<string, string>;
  sourceTypes: SourceType[];
  sources: Source[];
  tasks: Task[];
  taskStats: TaskStats;
  stats: Stats | null;
  logs: LogEntry[];
  history: HistoryItem[];
  library: LibraryData | null;
  musicLibrary: MusicLibraryData | null;
  musicTasks: MusicTask[];
  toasts: ToastItem[];
  connected: boolean;
  activePage: string;
  setActivePage: (page: string) => void;
  ffmpegTick: number;
  disclaimer: { accepted: boolean } | null;
  acceptDisclaimer: () => Promise<boolean>;
  video: VideoRequest | null;
  openVideo: (req: VideoRequest) => void;
  closeVideo: () => void;
  confirmState: ConfirmState | null;
  confirm: (opts: ConfirmState) => Promise<boolean>;
  resolveConfirm: (value: boolean) => void;
  toast: (title: string, description?: string, tone?: ToastTone) => void;
  dismissToast: (id: number) => void;
  loadMeta: () => Promise<Meta | null>;
  loadSettings: () => Promise<void>;
  setSettings: (next: Settings) => void;
  loadSources: () => Promise<void>;
  refreshTasks: () => Promise<void>;
  refreshStats: () => Promise<void>;
  loadLogs: () => Promise<void>;
  loadHistory: () => Promise<void>;
  loadLibrary: () => Promise<void>;
  loadMusicLibrary: () => Promise<void>;
  loadMusicTasks: () => Promise<void>;
}

const EMPTY_STATS: TaskStats = {
  queued: 0, running: 0, paused: 0, canceled: 0, completed: 0, failed: 0, total: 0, speed: 0,
};

const MoContext = createContext<MoContextValue | null>(null);

export function useMo(): MoContextValue {
  const value = useContext(MoContext);
  if (!value) throw new Error('useMo must be used inside MoProvider');
  return value;
}

export function MoProvider({ children }: { children: ReactNode }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [settings, setSettings] = useState<Settings>({});
  const [settingsDefaults, setSettingsDefaults] = useState<Settings>({});
  const [schemes, setSchemes] = useState<Record<string, string>>({});
  const [sourceTypes, setSourceTypes] = useState<SourceType[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskStats, setTaskStats] = useState<TaskStats>(EMPTY_STATS);
  const [stats, setStats] = useState<Stats | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [library, setLibrary] = useState<LibraryData | null>(null);
  const [musicLibrary, setMusicLibrary] = useState<MusicLibraryData | null>(null);
  const [musicTasks, setMusicTasks] = useState<MusicTask[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [connected, setConnected] = useState(false);
  const [activePage, setActivePage] = useState('overview');
  const [ffmpegTick, setFfmpegTick] = useState(0);
  const [disclaimer, setDisclaimer] = useState<{ accepted: boolean } | null>(null);
  const [video, setVideo] = useState<VideoRequest | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);

  const toastSeq = useRef(0);
  const confirmResolver = useRef<((value: boolean) => void) | null>(null);
  const activePageRef = useRef(activePage);
  activePageRef.current = activePage;
  const tasksRef = useRef<Task[]>([]);
  tasksRef.current = tasks;
  const refreshTasksRef = useRef<() => Promise<void>>(async () => {});
  const refreshStatsRef = useRef<() => Promise<void>>(async () => {});
  const socketRef = useRef<any>(null);

  const dismissToast = useCallback((id: number) => {
    setToasts((previous) => previous.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback((title: string, description?: string, tone: ToastTone = 'success') => {
    toastSeq.current += 1;
    const id = toastSeq.current;
    setToasts((previous) => [...previous.slice(-5), { id, title, description, tone }]);
    window.setTimeout(() => setToasts((previous) => previous.filter((item) => item.id !== id)), 5200);
  }, []);

  const confirm = useCallback((opts: ConfirmState) => new Promise<boolean>((resolve) => {
    confirmResolver.current = resolve;
    setConfirmState(opts);
  }), []);

  const resolveConfirm = useCallback((value: boolean) => {
    const resolve = confirmResolver.current;
    confirmResolver.current = null;
    setConfirmState(null);
    resolve?.(value);
  }, []);

  const loadMeta = useCallback(async () => {
    const res = await api<Meta>('/api/meta');
    if (!res.ok || !res.data) {
      toast('无法连接后端服务', res.error || '请确认后端仍在运行', 'danger');
      return null;
    }
    setMeta(res.data);
    setSourceTypes(res.data.source_types || []);
    return res.data;
  }, [toast]);

  const loadSettings = useCallback(async () => {
    const res = await api<{ settings: Settings; defaults: Settings; schemes: Record<string, string> }>('/api/settings');
    if (res.ok && res.data) {
      setSettings(res.data.settings || {});
      setSettingsDefaults(res.data.defaults || {});
      if (res.data.schemes) setSchemes(res.data.schemes);
    }
  }, []);

  const loadSources = useCallback(async () => {
    const res = await api<{ sources: Source[] }>('/api/sources');
    if (res.ok && res.data) setSources(res.data.sources || []);
  }, []);

  const refreshTasks = useCallback(async () => {
    const res = await api<{ tasks: Task[]; stats: TaskStats }>('/api/tasks');
    if (res.ok && res.data) {
      setTasks(res.data.tasks || []);
      if (res.data.stats) setTaskStats(res.data.stats);
    }
  }, []);
  refreshTasksRef.current = refreshTasks;

  const refreshStats = useCallback(async () => {
    const res = await api<Stats>('/api/stats');
    if (res.ok && res.data) {
      setStats(res.data);
      if (res.data.tasks) setTaskStats(res.data.tasks);
    }
  }, []);
  refreshStatsRef.current = refreshStats;

  const loadLogs = useCallback(async () => {
    const res = await api<{ logs: LogEntry[] }>('/api/logs');
    if (res.ok && res.data) setLogs(res.data.logs || []);
  }, []);

  const loadHistory = useCallback(async () => {
    const res = await api<HistoryItem[]>('/api/search/history');
    if (res.ok && Array.isArray(res.data)) setHistory(res.data);
  }, []);

  const loadLibrary = useCallback(async () => {
    const res = await api<LibraryData>('/api/library');
    if (res.ok && res.data) setLibrary(res.data);
    else toast('读取番剧库失败', res.error || '', 'danger');
  }, [toast]);

  const loadMusicLibrary = useCallback(async () => {
    const res = await api<MusicLibraryData>('/api/music/library');
    if (res.ok && res.data) setMusicLibrary(res.data);
  }, []);

  const loadMusicTasks = useCallback(async () => {
    const res = await api<{ tasks: MusicTask[] }>('/api/music/tasks');
    if (res.ok && res.data) setMusicTasks(res.data.tasks || []);
  }, []);

  const acceptDisclaimer = useCallback(async () => {
    const res = await api('/api/disclaimer', 'POST', { accept: true });
    if (res.ok) setDisclaimer({ accepted: true });
    return res.ok;
  }, []);

  const openVideo = useCallback((req: VideoRequest) => setVideo(req), []);
  const closeVideo = useCallback(() => setVideo(null), []);

  /* ---------- initial load + disclaimer ---------- */
  useEffect(() => { void ensureServerState(); }, []);
  useEffect(() => {
    setServerStateErrorHandler((message) => toast('状态同步失败', message, 'warning'));
    return () => setServerStateErrorHandler(null);
  }, [toast]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const m = await loadMeta();
      if (!m || cancelled) return;
      const dis = await api<{ accepted: boolean }>('/api/disclaimer');
      if (!cancelled && dis.ok && dis.data) setDisclaimer({ accepted: !!dis.data.accepted });
      await Promise.all([loadSettings(), loadSources(), loadHistory(), refreshTasks(), loadLogs(), refreshStats()]);
    })();
    return () => { cancelled = true; };
  }, [loadMeta, loadSettings, loadSources, loadHistory, refreshTasks, loadLogs, refreshStats]);

  /* ---------- Socket.IO ---------- */
  useEffect(() => {
    const factory = (window as any).io;
    if (typeof factory !== 'function') return undefined;
    const socket = factory({ transports: ['websocket', 'polling'] });
    socketRef.current = socket;
    const unregisterState = registerServerStateSocket(socket);
    socket.on('connect', () => { setConnected(true); void refreshServerState(); });
    socket.on('disconnect', () => setConnected(false));
    socket.on('log', (entry: LogEntry) => {
      setLogs((previous) => [...previous.slice(-499), entry]);
      if (entry.level === 'ERROR' && activePageRef.current !== 'logs') {
        toast('后端错误', String(entry.message || '').slice(0, 120), 'danger');
      }
    });
    socket.on('task_update', (snap: Task) => {
      const previous = tasksRef.current.find((t) => t.id === snap.id);
      if (!previous) {
        void refreshTasksRef.current();
      } else {
        setTasks((list) => list.map((t) => (t.id === snap.id ? { ...t, ...snap } : t)));
      }
      if (snap.status === 'completed' && previous && previous.status !== 'completed') {
        toast('下载完成', (previous.anime_name || '') + ' ' + (previous.episode_name || ''), 'success');
      }
      if (snap.status === 'failed' && previous && previous.status !== 'failed') {
        toast('下载失败', String(snap.error || previous.message || '未知错误'), 'danger');
      }
      void refreshStatsRef.current();
    });
    socket.on('task_removed', () => void refreshTasksRef.current());
    socket.on('tasks_cleared', () => void refreshTasksRef.current());
    socket.on('music_update', (task: MusicTask) => {
      setMusicTasks((list) => {
        const i = list.findIndex((item) => item.id === task.id);
        if (i < 0) return [task, ...list];
        const next = list.slice();
        next[i] = { ...next[i], ...task };
        return next;
      });
    });
    socket.on('ffmpeg_status', () => setFfmpegTick((n) => n + 1));
    return () => { unregisterState(); socket.disconnect(); socketRef.current = null; };
  }, [toast]);

  /* ---------- polling ---------- */
  useEffect(() => {
    const statsTimer = window.setInterval(() => void refreshStatsRef.current(), 6000);
    const taskTimer = window.setInterval(() => {
      if (activePageRef.current === 'tasks' || activePageRef.current === 'overview') {
        void refreshTasksRef.current();
      }
    }, 2500);
    return () => { window.clearInterval(statsTimer); window.clearInterval(taskTimer); };
  }, []);

  const value = useMemo<MoContextValue>(() => ({
    meta, settings, settingsDefaults, schemes, sourceTypes, sources, tasks, taskStats, stats, logs, history,
    library, musicLibrary, musicTasks, toasts, connected, activePage, setActivePage, ffmpegTick,
    disclaimer, acceptDisclaimer, video, openVideo, closeVideo,
    confirmState, confirm, resolveConfirm, toast, dismissToast,
    loadMeta, loadSettings, setSettings, loadSources, refreshTasks, refreshStats, loadLogs, loadHistory,
    loadLibrary, loadMusicLibrary, loadMusicTasks,
  }), [
    meta, settings, settingsDefaults, schemes, sourceTypes, sources, tasks, taskStats, stats, logs, history,
    library, musicLibrary, musicTasks, toasts, connected, activePage, ffmpegTick, disclaimer, acceptDisclaimer,
    video, openVideo, closeVideo, confirmState, confirm, resolveConfirm, toast, dismissToast,
    loadMeta, loadSettings, loadSources, refreshTasks, refreshStats, loadLogs, loadHistory,
    loadLibrary, loadMusicLibrary, loadMusicTasks,
  ]);

  return <MoContext.Provider value={value}>{children}</MoContext.Provider>;
}
