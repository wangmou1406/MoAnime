/* MoAnime 业务数据类型（按 Flask /api 实际返回整理）。 */

export interface Meta {
  version: string;
  platform: string;
  python: string;
  ffmpeg: boolean;
  ffmpeg_path?: string;
  data_dir: string;
  download_dir: string;
  root_dir?: string;
  naming_schemes: Record<string, string>;
  source_types: SourceType[];
}

export interface SourceTypeField {
  key: string; label?: string; type?: string; default?: unknown;
  placeholder?: string; hint?: string;
  options?: Array<[string, string] | { value: string; label: string }>;
}
export interface SourceType {
  type: string; display_name: string; description?: string;
  config_schema?: SourceTypeField[]; builtin_sample?: boolean;
}

export interface Source {
  id: number; name: string; type: string; type_label?: string;
  base_url?: string; note?: string; enabled: boolean; builtin?: boolean;
  hidden?: boolean; config?: Record<string, any>; sort_order?: number;
  health?: string; quality?: number; hit_count?: number;
  ok_count?: number; fail_count?: number; last_error?: string;
  last_ms?: number; last_ok_at?: string; updated_at?: string;
  ad_flag?: boolean; ad_kind?: string;
}

export interface Task {
  id: string; anime_name: string; episode_name: string;
  source?: string; source_id?: number;
  status: string;
  progress?: number; total_bytes?: number; done_bytes?: number; speed?: number;
  message?: string; error?: string; save_path?: string; url?: string;
  episode_url?: string; anime_url?: string;
  created_at?: string; started_at?: string; finished_at?: string;
  retries?: number; episode_num?: number; priority?: number;
  [k: string]: any;
}

export interface TaskStats {
  queued: number; running: number; paused: number; canceled: number;
  completed: number; failed: number; total: number; speed: number;
  total_bytes?: number; done_bytes?: number;
  [k: string]: number | undefined;
}

export interface LibrarySubtitle { name: string; path: string; size?: number }
export interface LibraryDanmaku { name: string; path: string; size?: number; dir?: string }
export interface LibraryEpisode {
  id?: number; anime_name: string; episode_name: string;
  path: string; size?: number; exists?: boolean; source?: string;
  created_at?: string; subtitles?: LibrarySubtitle[]; danmaku?: LibraryDanmaku[];
  [k: string]: any;
}
export interface LibraryItem {
  anime_name: string; episode_count: number; size: number;
  source?: string; episodes: LibraryEpisode[];
  media_type?: 'anime' | 'movie' | 'tv' | string; media_type_label?: string;
}
export interface LibraryData {
  download_dir: string; items: LibraryItem[]; total_size: number;
  media_dirs?: Record<string, string>; media_count?: Record<string, number>; exclude_dirs?: string[];
}

export interface LogEntry {
  id?: number | string; level: string; message: string;
  name?: string; service?: string; time?: string; [k: string]: any;
}

export interface HistoryItem { id: number; keyword: string; created_at?: string }

export interface SearchResult {
  anime_id?: number; cover?: string; name: string; url: string;
  source?: string; source_id?: number; source_type?: string;
  year?: string | number; update_info?: string; playable?: boolean;
  [k: string]: any;
}
export interface SearchGroup {
  source_id: number; source: string; type?: string;
  ok: boolean; count: number; elapsed?: number; empty?: boolean; results: SearchResult[];
  error?: string;
}
export interface SearchPayload {
  keyword: string; elapsed: number; errors: any[]; groups: SearchGroup[];
  source_count: number; total: number;
}
export interface Episode { episode?: number; name: string; title?: string; url: string; source?: string }

export interface Song {
  song_id: string; name: string; artist?: string; album?: string;
  cover?: string; duration?: number; [k: string]: any;
}
export interface MusicTask {
  id: string; name: string; artist?: string; status: string;
  progress?: number; done_bytes?: number; total_bytes?: number; speed?: number;
  message?: string; error?: string; save_path?: string; [k: string]: any;
}
export interface MusicLibraryItem {
  id: string; path: string; name: string; artist: string; ext: string;
  size: number; mtime?: number; has_lyric?: boolean; cover?: string; url: string;
}
export interface MusicLibraryData { root: string; items: MusicLibraryItem[]; total: number }

export interface FfmpegStatus { available: boolean; path?: string; job?: { running?: boolean; ok?: boolean; message?: string }; [k: string]: any }
export interface BrowserResolverStatus { ok: boolean; usable?: boolean; enabled?: boolean; reason?: string; detail?: string; browser?: string; node?: string; builtin_browser?: boolean; builtin_node?: boolean; cache?: number; [k: string]: any }
export interface NetworkStatus {
  addresses?: Array<{ address?: string; url?: string; [k: string]: any }> | string[];
  host?: string; lan_enabled?: boolean; local_url?: string; platform?: string; port?: number | string; token_enabled?: boolean;
  [k: string]: any;
}
export interface Stats {
  version: string; uptime: number; sources_total: number; sources_enabled: number;
  tasks: TaskStats; disk: { total?: number; used?: number; free?: number };
  download_dir: string; ffmpeg?: boolean | string; [k: string]: any;
}

export type Settings = Record<string, any>;


export interface FsEntry { name: string; path: string; is_dir: boolean }
export interface FsList {
  path: string; parent?: string; is_drive_list?: boolean; entries: FsEntry[];
  writable?: boolean; free?: { total?: number; used?: number; free?: number } | null;
}
