import { GButton, GInput, GlassPanel } from '../../components/glisse';
import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown, ChevronRight, DownloadCloud, Eraser, Film, FolderOpen, ListVideo, MessageSquareText, Play, RefreshCw, Scissors, Trash2, Wand2,
} from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { Modal } from '../../components/Modal';
import { useMo } from '../store';
import { api, mediaStreamUrl } from '../api';
import type { LibraryEpisode, LibraryItem } from '../types';
import { cn } from '../../lib/format';

function sizeText(n?: number) { const v = Number(n || 0); if (v >= 1024 ** 3) return (v / 1024 ** 3).toFixed(2) + ' GB'; if (v >= 1024 ** 2) return (v / 1024 ** 2).toFixed(1) + ' MB'; if (v >= 1024) return (v / 1024).toFixed(0) + ' KB'; return v + ' B'; }
function epNumber(name: string): number | undefined {
  const m = String(name || '').match(/(\d+(?:\.\d+)?)/g);
  if (!m || !m.length) return undefined;
  const n = Number(m[m.length - 1]);
  return Number.isFinite(n) ? n : undefined;
}

function libKey(item: LibraryItem) { return (item.media_type || 'anime') + ':' + item.anime_name; }

const MEDIA_FILTERS: Array<[string, string]> = [['all', '全部'], ['anime', '番剧'], ['movie', '电影'], ['tv', '电视剧']];

export function LibraryPage() {
  const { library, loadLibrary, refreshTasks, openVideo, toast, confirm } = useMo();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const [organizeOpen, setOrganizeOpen] = useState(false);
  const [dedupOpen, setDedupOpen] = useState(false);
  const [organizePlan, setOrganizePlan] = useState<any>(null);
  const [organizeLoading, setOrganizeLoading] = useState(false);
  const [dedupPlan, setDedupPlan] = useState<any>(null);
  const [dedupLoading, setDedupLoading] = useState(false);
  const [deletingAnime, setDeletingAnime] = useState<LibraryItem | null>(null);
  const [deleteAnimeFile, setDeleteAnimeFile] = useState(false);
  const [mediaFilter, setMediaFilter] = useState('all');

  useEffect(() => { void loadLibrary(); }, [loadLibrary]);

  const allItems = library?.items || [];
  const typeCounts: Record<string, number> = { all: allItems.length, anime: 0, movie: 0, tv: 0 };
  allItems.forEach((it) => { const ty = it.media_type || 'anime'; typeCounts[ty] = (typeCounts[ty] || 0) + 1; });
  const items = mediaFilter === 'all' ? allItems : allItems.filter((it) => (it.media_type || 'anime') === mediaFilter);
  const totalEpisodes = allItems.reduce((n, it) => n + it.episode_count, 0);
  const missingCount = allItems.reduce((n, it) => n + it.episodes.filter((e) => e.exists === false).length, 0);

  const toggleExpand = (key: string) => {
    setExpanded((prev) => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  };

  const playFrom = (item: LibraryItem, index: number) => {
    const playlist = item.episodes.map((ep, i) => ({
      title: ep.episode_name || '第' + (i + 1) + '集', key: 'local:' + ep.path,
      path: ep.path, src: mediaStreamUrl(ep.path),
    }));
    openVideo({ playlist, index, heading: item.anime_name });
  };

  const subtitlesFor = async (animeName: string, episodes: string[]) => {
    if (!episodes.length) { toast('没有可匹配的剧集', undefined, 'warning'); return; }
    setBusy('sub:' + animeName);
    const res = await api<any>('/api/subtitle/auto', 'POST', {
      keyword: animeName, anime_name: animeName, source: 'all', episodes: episodes.map((name) => ({ name })),
    });
    setBusy('');
    if (!res.ok) { toast('自动字幕失败', res.error, 'danger'); return; }
    const d = res.data || {};
    toast('字幕任务完成', '成功 ' + (d.saved?.length ?? 0) + ' 集 · 未匹配 ' + (d.skipped?.length ?? 0) + ' 集 · 失败 ' + (d.failed?.length ?? 0) + ' 集 · 检查了 ' + (d.entries ?? 0) + ' 个字幕条目', 'success');
    await loadLibrary();
  };

  const danmakuFor = async (animeName: string) => {
    setBusy('dm:' + animeName);
    const res = await api<any>('/api/danmaku/download', 'POST', { anime_name: animeName });
    setBusy('');
    if (!res.ok) { toast('弹幕下载失败', res.error, 'danger'); return; }
    const d = res.data || {};
    toast('弹幕下载完成', '成功 ' + (d.downloaded ?? 0) + ' 集 / ' + (d.count ?? 0) + ' 条' + (d.skipped?.length ? ' · 跳过 ' + d.skipped.length : '') + (d.failed?.length ? ' · 失败 ' + d.failed.length : ''), 'success');
    await loadLibrary();
  };

  const danmakuEpisode = async (item: LibraryItem, ep: LibraryEpisode) => {
    setBusy('dmep:' + ep.path);
    const num = epNumber(ep.episode_name) ?? (item.episodes.indexOf(ep) + 1);
    const res = await api<any>('/api/danmaku/episode', 'POST', { path: ep.path, anime_name: item.anime_name, number: num, source: 'auto' });
    setBusy('');
    if (!res.ok) { toast('抓弹幕失败', res.error, 'danger'); return; }
    toast('弹幕已保存', (res.data?.count ?? 0) + ' 条 → ' + ((res.data?.files || []).map((f: string) => String(f).split(/[\\/]/).pop()).join(', ') || '无文件'), 'success');
    await loadLibrary();
  };

  const removeEpisode = async (item: LibraryItem, ep: LibraryEpisode) => {
    const yes = await confirm({ title: '删除这一集？', description: (item.anime_name + ' · ' + ep.episode_name) + ' · 会同时删除磁盘上的视频文件，操作不可恢复。', confirmLabel: '删除文件', danger: true });
    if (!yes) return;
    const res = await api('/api/library/delete', 'POST', { paths: [ep.path], delete_file: true });
    if (!res.ok) { toast('删除失败', res.error, 'danger'); return; }
    toast('已删除文件', ep.episode_name); await loadLibrary();
  };

  const doDeleteAnime = async () => {
    if (!deletingAnime) return;
    setBusy('delanime');
    const res = await api<any>('/api/library/delete-anime', 'POST', { anime_name: deletingAnime.anime_name, media_type: deletingAnime.media_type || 'anime', delete_file: deleteAnimeFile });
    setBusy('');
    if (!res.ok) { toast('删除失败', res.error, 'danger'); return; }
    const d = res.data || {};
    toast(deleteAnimeFile ? '已删除番剧文件' : '已清除番剧记录', deleteAnimeFile ? (d.files ?? 0) + ' 个文件 · ' + sizeText(d.bytes) : '历史 ' + (d.history ?? 0) + ' 条 · 任务 ' + (d.tasks ?? 0) + ' 条（文件保留）');
    setDeletingAnime(null); await loadLibrary();
  };

  const cleanMissing = async () => {
    const yes = await confirm({ title: '清理缺失文件记录？', description: '磁盘上已经不存在的剧集记录会从番剧库中移除（不会删除任何现有文件）。', confirmLabel: '清理记录' });
    if (!yes) return;
    const res = await api<any>('/api/library/clean-missing', 'POST', {});
    if (!res.ok) { toast('清理失败', res.error, 'danger'); return; }
    toast('已清理缺失记录', String(res.data?.removed ?? res.data?.count ?? '') + ' 条');
    await loadLibrary();
  };

  const openOrganize = async () => {
    setOrganizeOpen(true); setOrganizeLoading(true); setOrganizePlan(null);
    const res = await api('/api/library/organize/plan', 'POST', { scheme: 'simple', season: Number(1) });
    setOrganizeLoading(false);
    if (!res.ok) { toast('整理扫描失败', res.error, 'danger'); return; }
    setOrganizePlan(res.data || {});
  };
  const applyOrganize = async () => {
    if (!organizePlan?.stats?.move) return;
    const yes = await confirm({ title: '执行自动整理？', description: '将移动 / 重命名 ' + organizePlan.stats.move + ' 个文件（' + sizeText(organizePlan.stats.bytes) + '）。只移动与改名，不删除文件。', confirmLabel: '执行整理' });
    if (!yes) return;
    setBusy('organize-apply');
    const res = await api<any>('/api/library/organize/apply', 'POST', { scheme: 'simple', season: Number(1) });
    setBusy('');
    if (!res.ok) { toast('整理失败', res.error, 'danger'); return; }
    const s = res.data?.stats || {};
    toast('整理完成', '移动 ' + (s.moved ?? 0) + ' · 失败 ' + (s.failed ?? 0) + ' · 跳过 ' + (s.skipped ?? 0), 'success');
    setOrganizeOpen(false); await loadLibrary();
  };

  const openDedup = async () => {
    setDedupOpen(true); setDedupLoading(true); setDedupPlan(null);
    const res = await api('/api/library/dedup/plan', 'POST', {});
    setDedupLoading(false);
    if (!res.ok) { toast('去重扫描失败', res.error, 'danger'); return; }
    setDedupPlan(res.data || {});
  };
  const applyDedup = async () => {
    if (!dedupPlan?.stats?.groups) return;
    const yes = await confirm({ title: '删除重复剧集？', description: '将删除 ' + dedupPlan.stats.duplicates + ' 个重复文件，可释放 ' + sizeText(dedupPlan.stats.bytes) + '。每组保留一份，此操作不可恢复。', confirmLabel: '删除重复文件', danger: true });
    if (!yes) return;
    setBusy('dedup-apply');
    const res = await api<any>('/api/library/dedup/apply', 'POST', { action: 'delete' });
    setBusy('');
    if (!res.ok) { toast('去重失败', res.error, 'danger'); return; }
    const s = res.data?.stats || {};
    toast('去重完成', '删除 ' + (s.handled ?? 0) + ' 个 · 失败 ' + (s.failed ?? 0));
    setDedupOpen(false); await loadLibrary();
  };

  return (
    <>
      <PageHeader kicker="媒体" title="媒体库" description={'番剧 ' + typeCounts.anime + ' 部 · 电影 ' + typeCounts.movie + ' 部 · 电视剧 ' + typeCounts.tv + ' 部 · 共 ' + totalEpisodes + ' 集 · ' + sizeText(library?.total_size) + (missingCount ? ' · ' + missingCount + ' 集缺失' : '')}
        actions={<>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void loadLibrary()}><RefreshCw size={15} /> 重新扫描</GButton>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void openOrganize()}><Wand2 size={15} /> 自动整理</GButton>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void openDedup()}><Scissors size={15} /> 去重</GButton>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void cleanMissing()}><Eraser size={15} /> 清理缺失</GButton>
        </>} />

      <div className="mo-filter-row mo-library-tabs" role="group" aria-label="媒体类型">
        {MEDIA_FILTERS.map(([value, label]) => (
          <GButton key={value} type="button" className={cn('mo-filter-pill', mediaFilter === value && 'is-active')} onClick={() => setMediaFilter(value)}>
            {label}<span className="mo-filter-count">{typeCounts[value] ?? 0}</span>
          </GButton>
        ))}
      </div>

      {allItems.length === 0 && (
        <GlassPanel className="panel mo-empty-block"><Film size={28} /><strong>媒体库还没有内容</strong><span>在检索页下载番剧，或把电影/电视剧放进对应目录后点「重新扫描」。</span></GlassPanel>
      )}
      {allItems.length > 0 && items.length === 0 && (
        <GlassPanel className="panel mo-empty-block"><Film size={28} /><strong>「{MEDIA_FILTERS.find((f) => f[0] === mediaFilter)?.[1]}」分类还没有内容</strong><span>可以在「设置 → 媒体目录」中选择对应目录。</span></GlassPanel>
      )}

      <div className="mo-library-list">
        {items.map((item) => {
          const open = expanded.has(libKey(item));
          const missing = item.episodes.filter((e) => e.exists === false).length;
          return (
            <GlassPanel key={libKey(item)} className="panel mo-lib-card">
              <div className="mo-lib-head">
                <GButton type="button" className="mo-lib-toggle" onClick={() => toggleExpand(libKey(item))} aria-expanded={open}>
                  {open ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                  <span className="mo-lib-title">{item.anime_name}</span>
                </GButton>
                <span className="mo-lib-meta"><span className="badge badge-info">{item.media_type_label || '番剧'}</span><span className="badge badge-neutral">{item.episode_count} 集</span><span className="badge badge-outline">{sizeText(item.size)}</span>{item.source && <span className="badge badge-accent">{item.source}</span>}{missing > 0 && <span className="badge badge-danger">{missing} 集缺失</span>}</span>
                <span className="grow" />
                <div className="mo-lib-ops">
                  <GButton type="button" className="btn btn-secondary btn-sm" disabled={busy === 'sub:' + item.anime_name} onClick={() => void subtitlesFor(item.anime_name, item.episodes.map((e) => e.episode_name))}><ListVideo size={14} /> {busy === 'sub:' + item.anime_name ? '匹配字幕中…' : '自动字幕'}</GButton>
                  <GButton type="button" className="btn btn-secondary btn-sm" disabled={busy === 'dm:' + item.anime_name} onClick={() => void danmakuFor(item.anime_name)}><MessageSquareText size={14} /> {busy === 'dm:' + item.anime_name ? '抓弹幕中…' : '下载弹幕'}</GButton>
                  <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => setDeletingAnime(item)}><Trash2 size={14} /> 删除</GButton>
                </div>
              </div>
              {open && (
                <div className="mo-lib-episodes">
                  {item.episodes.map((ep, i) => (
                    <div key={ep.path || i} className={cn('mo-lib-episode', ep.exists === false && 'is-missing')}>
                      <span className="mo-lib-ep-no">{String(i + 1).padStart(2, '0')}</span>
                      <span className="mo-lib-ep-main"><strong>{ep.episode_name}</strong><small>{sizeText(ep.size)}{ep.source ? ' · ' + ep.source : ''}{ep.exists === false ? ' · 文件缺失' : ''}</small></span>
                      <span className="mo-lib-ep-tags">
                        {(ep.subtitles?.length || 0) > 0 && <span className="badge badge-good">字幕 {ep.subtitles?.length}</span>}
                        {(ep.danmaku?.length || 0) > 0 && <span className="badge badge-good">弹幕 {ep.danmaku?.length}</span>}
                      </span>
                      <span className="mo-lib-ep-ops">
                        <GButton type="button" className="btn btn-primary btn-sm" onClick={() => playFrom(item, i)}><Play size={13} /> 播放</GButton>
                        <GButton type="button" className="btn btn-secondary btn-sm" disabled={busy === 'sub:' + item.anime_name} onClick={() => void subtitlesFor(item.anime_name, [ep.episode_name])}>字幕</GButton>
                        <GButton type="button" className="btn btn-secondary btn-sm" disabled={busy === 'dmep:' + ep.path} onClick={() => void danmakuEpisode(item, ep)}><MessageSquareText size={13} /> 弹幕</GButton>
                        <GButton type="button" className="icon-btn is-danger" onClick={() => void removeEpisode(item, ep)} aria-label={'删除 ' + ep.episode_name}><Trash2 size={15} /></GButton>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </GlassPanel>
          );
        })}
      </div>

      <Modal open={organizeOpen} onClose={() => setOrganizeOpen(false)} size="xl" title="自动整理（只移动和改名，不删除文件）"
             footer={<>
               <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => setOrganizeOpen(false)}>取消</GButton>
               <GButton type="button" className="btn btn-primary btn-sm" disabled={!organizePlan?.stats?.move || busy === 'organize-apply'} onClick={() => void applyOrganize()}>
                 执行整理（{organizePlan?.stats?.move ?? 0} 个）
               </GButton>
             </>}>
        {organizeLoading && <div className="mo-empty-line"><RefreshCw className="spin" size={16} /> 正在扫描下载目录…</div>}
        {organizePlan && (
          <>
            <div className="mo-plan-summary">共 {organizePlan.stats?.total ?? 0} 个视频 · 待整理 {organizePlan.stats?.move ?? 0} · 跳过 {organizePlan.stats?.skip ?? 0} · {sizeText(organizePlan.stats?.bytes)}</div>
            <div className="mo-plan-list">
              {(organizePlan.items || []).slice(0, 300).map((it: any, i: number) => (
                <div key={i} className={cn('mo-plan-row', it.action !== 'move' && 'is-skip')}>
                  <span className="mo-plan-from">{it.src_rel || it.src || ''}</span>
                  <span className="mo-plan-arrow">→</span>
                  <span className="mo-plan-to">{it.action === 'move' ? (it.dst_rel || it.dst || '') : (it.reason || '跳过')}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </Modal>

      <Modal open={dedupOpen} onClose={() => setDedupOpen(false)} size="xl" title="重复剧集去重"
             footer={<>
               <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => setDedupOpen(false)}>取消</GButton>
               <GButton type="button" className="btn btn-danger btn-sm" disabled={!dedupPlan?.stats?.groups || busy === 'dedup-apply'} onClick={() => void applyDedup()}>
                 删除 {dedupPlan?.stats?.duplicates ?? 0} 个重复文件
               </GButton>
             </>}>
        {dedupLoading && <div className="mo-empty-line"><RefreshCw className="spin" size={16} /> 正在扫描重复…</div>}
        {dedupPlan && (
          <>
            <div className="mo-plan-summary">{dedupPlan.stats?.groups ? dedupPlan.stats.groups + ' 组重复 · 多余 ' + dedupPlan.stats.duplicates + ' 个 · 可释放 ' + sizeText(dedupPlan.stats.bytes) : '共 ' + (dedupPlan.stats?.files ?? 0) + ' 个视频，没有重复'}</div>
            {(dedupPlan.groups || []).map((g: any, gi: number) => (
              <div key={gi} className="mo-dedup-group">
                <div className="mo-dedup-head">{g.anime} · 第{g.episode}集</div>
                <div className="mo-dedup-row keep">保留 {g.keep?.rel} <span className="text-dim">{sizeText(g.keep?.size)}</span></div>
                {(g.extras || []).map((e: any, ei: number) => <div key={ei} className="mo-dedup-row">多余 {e.rel} <span className="text-dim">{sizeText(e.size)}</span></div>)}
              </div>
            ))}
          </>
        )}
      </Modal>

      <Modal open={!!deletingAnime} onClose={() => setDeletingAnime(null)} size="sm" title={'删除番剧「' + (deletingAnime?.anime_name || '') + '」'}
             footer={<>
               <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => setDeletingAnime(null)}>取消</GButton>
               <GButton type="button" className={cn('btn btn-sm', deleteAnimeFile ? 'btn-danger' : 'btn-primary')} disabled={busy === 'delanime'} onClick={() => void doDeleteAnime()}>
                 {deleteAnimeFile ? '删除记录并删除文件' : '仅删除记录（保留文件）'}
               </GButton>
             </>}>
        <p className="text-dim">本地 {deletingAnime?.episode_count ?? 0} 个文件 · {sizeText(deletingAnime?.size)}</p>
        <label className="mo-check-chip"><GInput type="checkbox" checked={deleteAnimeFile} onChange={(e) => setDeleteAnimeFile(e.target.checked)} /><span>同时删除磁盘上的文件（不可恢复）</span></label>
      </Modal>
    </>
  );
}
