import type { WorkloadStatus } from '../types';

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatMB(mb: number): string {
  if (mb >= 1024) return (mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1) + ' GB';
  return Math.round(mb) + ' MB';
}

export function formatSizeMB(mb: number): string {
  if (mb >= 1000) return (mb / 1000).toFixed(2) + ' GB';
  return mb.toFixed(1) + ' MB';
}

export function pct(part: number, whole: number): number {
  if (!whole) return 0;
  return Math.round((part / whole) * 100);
}

export function clampPct(value: number): number {
  return clamp(Math.round(value), 0, 100);
}

export function nowTime(): string {
  const date = new Date();
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds()) + '.' + pad(date.getMilliseconds(), 3);
}

export function todayISO(): string {
  const date = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
}

export function tagFromImage(image: string): string {
  const withoutDigest = image.split('@')[0];
  const lastSlash = withoutDigest.lastIndexOf('/');
  const lastColon = withoutDigest.lastIndexOf(':');
  if (lastColon > lastSlash) return withoutDigest.slice(lastColon + 1) || 'latest';
  return 'latest';
}

export function repoFromImage(image: string): string {
  const withoutDigest = image.split('@')[0];
  const lastSlash = withoutDigest.lastIndexOf('/');
  const lastColon = withoutDigest.lastIndexOf(':');
  return lastColon > lastSlash ? withoutDigest.slice(0, lastColon) : withoutDigest;
}

export function initials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  if (/[\u4e00-\u9fff]/.test(trimmed)) return trimmed.slice(-2, -1) || trimmed.slice(0, 1);
  const parts = trimmed.split(/\s+/);
  return (parts[0][0] + (parts[1]?.[0] ?? '')).toUpperCase();
}

export const STATUS_LABELS: Record<WorkloadStatus, string> = {
  running: '运行中',
  stopped: '已停止',
  error: '异常',
  restarting: '重启中',
};

export function statusTone(status: WorkloadStatus): 'good' | 'neutral' | 'danger' | 'warn' {
  if (status === 'running') return 'good';
  if (status === 'error') return 'danger';
  if (status === 'restarting') return 'warn';
  return 'neutral';
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
