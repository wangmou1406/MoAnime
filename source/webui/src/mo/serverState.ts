/**
 * 服务端客户端状态（3.4.2）：
 *   GET/POST /api/client-state + socket event "client_state"
 *
 * 服务端（SQLite client_state 表）是唯一数据源：主题/个性化、播放器偏好与续播、
 * 音乐队列/音量/进度、搜索待处理关键词都存这里，多浏览器/设备共享并实时同步。
 * localStorage 只作为首屏缓存与旧版本数据的一次性迁移来源。
 */
import { useCallback, useSyncExternalStore } from 'react';
import { api } from './api';

export type ServerStateMap = Record<string, any>;
interface Snapshot { loaded: boolean; state: ServerStateMap }

const CACHE_KEY = 'moanime.v2.serverState';
const MIGRATED_KEY = 'moanime.v2.serverStateMigrated';
const RESUME_PREFIX = 'moanime.progress.';
const LEGACY_AUDIO_PREFS = 'moanime.audio.prefs';
const LEGACY_AUDIO_STATE = 'moanime.audio.state';
const LEGACY_VIDEO_PREFS = 'moanime.player.prefs';

function parseLocal(key: string): any {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** 旧版浏览器本地状态 → 服务端命名空间（用于首次加载迁移）。 */
export function collectLegacyState(): ServerStateMap {
  const out: ServerStateMap = {};
  const put = (key: string, value: any) => { if (value !== undefined && value !== null) out[key] = value; };
  put('ui.theme', parseLocal('ql.theme'));
  put('ui.mode', parseLocal('ql.mode'));
  put('ui.density', parseLocal('ql.density'));
  const pers = parseLocal('ql.v1.personalization');
  if (pers && typeof pers === 'object' && Object.keys(pers).length) put('ui.personalization', pers);
  const tabs = parseLocal('mo.v1.tabs');
  if (Array.isArray(tabs) && tabs.length) put('ui.tabs', tabs);
  put('video.prefs', parseLocal(LEGACY_VIDEO_PREFS));
  put('audio.prefs', parseLocal(LEGACY_AUDIO_PREFS));
  put('audio.state', parseLocal(LEGACY_AUDIO_STATE));
  const resume: Record<string, any> = {};
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i) || '';
      if (k.startsWith(RESUME_PREFIX)) {
        const v = parseLocal(k);
        if (v && typeof v === 'object') resume[k.slice(RESUME_PREFIX.length)] = v;
      }
    }
  } catch { /* ignore */ }
  if (Object.keys(resume).length) put('video.resume', resume);
  try {
    const pending = sessionStorage.getItem('mo.search.pending');
    if (pending && pending.trim()) out['search.pending'] = pending.trim();
  } catch { /* ignore */ }
  return out;
}

function readCache(): ServerStateMap {
  try {
    const parsed = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    return parsed && typeof parsed === 'object' ? parsed as ServerStateMap : {};
  } catch {
    return {};
  }
}
function writeCache(state: ServerStateMap) {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(state)); } catch { /* quota/private mode */ }
}
function migrated(): boolean {
  try { return localStorage.getItem(MIGRATED_KEY) === '1'; } catch { return false; }
}

const cached = readCache();
let snapshot: Snapshot = { loaded: false, state: Object.keys(cached).length ? cached : collectLegacyState() };
const listeners = new Set<() => void>();
function notify() { listeners.forEach((fn) => fn()); }
function commit(next: ServerStateMap, loaded = snapshot.loaded) {
  snapshot = { loaded, state: next };
  writeCache(next);
  notify();
}

export function subscribeServerState(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }
export function getServerStateSnapshot() { return snapshot; }
export function getServerState(): ServerStateMap { return snapshot.state; }

export function useServerStateSnapshot(): Snapshot {
  return useSyncExternalStore(subscribeServerState, getServerStateSnapshot, getServerStateSnapshot);
}

/**
 * 订阅单个 key 的值：只有该 key 的引用变化才会触发重渲染。
 * 注意：fallback 若是对象/数组，调用方必须传模块级常量（同一引用），
 * 否则每次 getSnapshot 返回新对象会触发 React 的不稳定快照警告/循环。
 */
export function useServerStateKey<T>(key: string, fallback: T): T {
  const getSelected = () => {
    const state = getServerStateSnapshot().state;
    return (key in state ? state[key] : fallback) as T;
  };
  return useSyncExternalStore(subscribeServerState, getSelected, getSelected);
}

export function useServerStateLoaded(): boolean {
  const getLoaded = () => getServerStateSnapshot().loaded;
  return useSyncExternalStore(subscribeServerState, getLoaded, getLoaded);
}

export function useServerStateValue<T>(key: string, fallback: T): [T, (next: T | ((prev: T) => T)) => void] {
  const value = useServerStateKey<T>(key, fallback);
  const set = useCallback((next: T | ((prev: T) => T)) => {
    const live = getServerState();
    const prev = (key in live ? live[key] : fallback) as T;
    const valueNext = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
    setServerState(key, valueNext);
  }, [key, fallback]);
  return [value, set];
}

/* ---------------- 同步队列 ---------------- */
let pending: ServerStateMap = {};
let flushTimer: number | undefined;
let inFlight = false;
let onSyncError: ((message: string) => void) | null = null;
export function setServerStateErrorHandler(fn: ((message: string) => void) | null) { onSyncError = fn; }

function scheduleFlush(delay = 120) {
  if (flushTimer !== undefined) return;
  flushTimer = window.setTimeout(() => { flushTimer = undefined; void flushPending(); }, delay);
}

async function flushPending() {
  if (inFlight) { scheduleFlush(); return; }
  const batch = pending;
  const keys = Object.keys(batch);
  if (!keys.length) return;
  pending = {};
  inFlight = true;
  try {
    const res = await api<{ state?: ServerStateMap }>('/api/client-state', 'POST', { state: batch });
    if (!res.ok) onSyncError?.(res.error || '同步客户端状态失败');
  } catch (err) {
    onSyncError?.(String(err));
  } finally {
    inFlight = false;
    if (Object.keys(pending).length) scheduleFlush();
  }
}

/** 乐观更新本地快照并排队 POST 到服务端（同一 key 的连续更新会被合并）。 */
export function setServerState(key: string, value: any) {
  let prevJson = '';
  try { prevJson = JSON.stringify(snapshot.state[key]); } catch { prevJson = ''; }
  let nextJson = '';
  try { nextJson = JSON.stringify(value); } catch { nextJson = ''; }
  if (prevJson === nextJson && key in snapshot.state) return;
  commit({ ...snapshot.state, [key]: value });
  pending[key] = value;
  scheduleFlush();
}

/** socket.io 收到 "client_state" 广播：合并远端变化；本地还没发出的 pending 键优先。 */
export function applyRemoteServerState(partial: ServerStateMap | null | undefined) {
  if (!partial || typeof partial !== 'object') return;
  const next = { ...snapshot.state };
  let changed = false;
  for (const key of Object.keys(partial)) {
    if (key in pending) continue;
    let same = false;
    try { same = JSON.stringify(next[key]) === JSON.stringify(partial[key]); } catch { same = false; }
    if (!same) { next[key] = partial[key]; changed = true; }
  }
  if (changed || !snapshot.loaded) commit(next, snapshot.loaded);
}

export function registerServerStateSocket(socket: any): () => void {
  if (!socket || typeof socket.on !== 'function') return () => undefined;
  const handler = (payload: any) => applyRemoteServerState(payload && payload.state);
  socket.on('client_state', handler);
  return () => { try { socket.off?.('client_state', handler); } catch { /* ignore */ } };
}

let initPromise: Promise<void> | null = null;
let refreshing: Promise<void> | null = null;

async function fetchAndMerge(includeMigration: boolean): Promise<void> {
  const res = await api<{ state?: ServerStateMap }>('/api/client-state');
  if (!res.ok || !res.data || typeof res.data.state !== 'object') {
    if (!snapshot.loaded) { snapshot = { loaded: true, state: snapshot.state }; notify(); }
    return;
  }
  let serverState: ServerStateMap = { ...(res.data.state || {}) };
  if (includeMigration && !migrated()) {
    const legacy = collectLegacyState();
    const missing: ServerStateMap = {};
    for (const key of Object.keys(legacy)) if (!(key in serverState)) missing[key] = legacy[key];
    if (Object.keys(missing).length) {
      const mig = await api<{ state?: ServerStateMap }>('/api/client-state', 'POST', { state: missing, only_missing: true });
      if (mig.ok && mig.data && typeof mig.data.state === 'object') serverState = { ...mig.data.state };
    }
    try { localStorage.setItem(MIGRATED_KEY, '1'); } catch { /* ignore */ }
  }
  const merged: ServerStateMap = { ...serverState };
  for (const key of Object.keys(pending)) merged[key] = pending[key];
  commit(merged, true);
}

/** 首次加载：GET 服务端状态；若本浏览器还没迁移过，把旧 localStorage 值一次性补进缺失键。 */
export function ensureServerState(): Promise<void> {
  if (initPromise) return initPromise;
  initPromise = fetchAndMerge(true).catch(() => {
    if (!snapshot.loaded) { snapshot = { loaded: true, state: snapshot.state }; notify(); }
  });
  return initPromise;
}

/** 断线重连后重新拉一次服务端状态（不做迁移）。 */
export function refreshServerState(): Promise<void> {
  if (!snapshot.loaded) return ensureServerState();
  if (refreshing) return refreshing;
  refreshing = fetchAndMerge(false).catch(() => undefined).finally(() => { refreshing = null; });
  return refreshing;
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    const keys = Object.keys(pending);
    if (!keys.length) return;
    try {
      const blob = new Blob([JSON.stringify({ state: pending })], { type: 'application/json' });
      navigator.sendBeacon?.('/api/client-state', blob);
    } catch { /* ignore */ }
  });
}
