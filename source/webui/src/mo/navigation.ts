import type { LucideIcon } from 'lucide-react';
import {
  LayoutDashboard, Search, RadioTower, ListChecks, LibraryBig, Music2, Settings2, ScrollText,
} from 'lucide-react';

export type MoPage = 'overview' | 'search' | 'sources' | 'tasks' | 'library' | 'music' | 'settings' | 'logs';

export interface PageMeta { title: string; label: string; description: string; icon: LucideIcon }

export const PAGE_ORDER: MoPage[] = ['overview', 'search', 'sources', 'tasks', 'library', 'music', 'settings', 'logs'];

export const PAGE_META: Record<MoPage, PageMeta> = {
  overview: { title: '概览', label: '概览', description: '下载机运行状态、最近任务与快捷入口', icon: LayoutDashboard },
  search: { title: '番剧检索', label: '检索', description: '多源聚合检索，选一部番打开剧集并下载或在线播放', icon: Search },
  sources: { title: '动漫源', label: '动漫源', description: '内置与自定义源的启用、排序、测活与配置', icon: RadioTower },
  tasks: { title: '下载任务', label: '任务', description: '下载队列、实时进度、速度与重试控制', icon: ListChecks },
  library: { title: '媒体库', label: '媒体库', description: '番剧 / 电影 / 电视剧：视频、字幕、弹幕与整理工具', icon: LibraryBig },
  music: { title: '音乐', label: '音乐', description: '搜索、试听、下载，管理本地音乐与播放队列', icon: Music2 },
  settings: { title: '设置', label: '设置', description: '下载位置、命名、并发、网络、外观与维护', icon: Settings2 },
  logs: { title: '系统日志', label: '日志', description: '实时日志流，按级别筛选与清理', icon: ScrollText },
};

export const NAV_GROUPS: Array<{ label: string; ids: MoPage[] }> = [
  { label: '工作区', ids: ['overview', 'search', 'sources', 'tasks'] },
  { label: '媒体', ids: ['library', 'music'] },
  { label: '系统', ids: ['settings', 'logs'] },
];

export const NAV_ICONS: Record<MoPage, LucideIcon> = Object.fromEntries(
  PAGE_ORDER.map((id) => [id, PAGE_META[id].icon]),
) as Record<MoPage, LucideIcon>;
