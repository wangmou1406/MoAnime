import { GButton, GInput, GlassPanel } from '../../components/glisse';
import { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowRight, Database, FolderOpen, HardDrive, ListChecks, Music2, RadioTower, Search, Wifi } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { AnimatedNumber } from '../../components/AnimatedNumber';
import { useMo } from '../store';
import { PAGE_META } from '../navigation';
import { setServerState } from '../serverState';

function gb(bytes?: number) {
  const n = Number(bytes || 0);
  if (n >= 1024 ** 4) return (n / 1024 ** 4).toFixed(2) + ' TB';
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(2) + ' GB';
  if (n >= 1024 ** 2) return (n / 1024 ** 2).toFixed(0) + ' MB';
  return (n / 1024).toFixed(0) + ' KB';
}
function speedText(n?: number) { const v = Number(n || 0); if (!v) return '0 B/s'; if (v > 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + ' MB/s'; if (v > 1024) return (v / 1024).toFixed(0) + ' KB/s'; return v.toFixed(0) + ' B/s'; }
const STATUS: Record<string, string> = { running: '下载中', queued: '排队', paused: '已暂停', completed: '已完成', failed: '失败', canceled: '已取消' };

export function OverviewPage() {
  const { meta, stats, taskStats, sources, library, musicLibrary, tasks, history, connected, loadLibrary, loadMusicLibrary } = useMo();
  useEffect(() => { void loadLibrary(); void loadMusicLibrary(); }, [loadLibrary, loadMusicLibrary]);
  const [keyword, setKeyword] = useState('');
  const recent = useMemo(() => {
    return tasks.slice().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))).slice(0, 6);
  }, [tasks]);
  const episodes = library?.items.reduce((n, item) => n + item.episode_count, 0) || 0;
  const disk = stats?.disk || {};
  const usedPct = disk.total ? Math.round((Number(disk.used || 0) / disk.total) * 100) : 0;
  const enabledSources = stats?.sources_enabled ?? sources.filter((s) => s.enabled).length;
  const totalSources = stats?.sources_total ?? sources.length;

  const goSearch = (event: React.FormEvent) => {
    event.preventDefault();
    if (keyword.trim()) setServerState('search.pending', keyword.trim());
    window.location.hash = '#/search';
  };

  return (
    <>
      <PageHeader kicker="工作台" title="概览" description={'动漫下载机 v' + (meta?.version || '…') + ' · 多源检索、下载与本地媒体库'} />

      <section className="mo-quick-search panel" aria-label="快速检索">
        <form onSubmit={goSearch} className="mo-quick-search-form">
          <div className="mo-quick-search-copy">
            <h2>想看点什么？</h2>
            <p>输入番剧名，一次检索所有已启用的动漫源。</p>
          </div>
          <div className="mo-quick-search-field">
            <Search size={18} aria-hidden="true" />
            <GInput value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="例如：芙莉莲、海贼王、孤独摇滚" aria-label="番剧关键字" />
            <GButton type="submit" className="btn btn-primary btn-md">开始检索 <ArrowRight size={16} /></GButton>
          </div>
        </form>
        {history.length > 0 && (
          <div className="mo-quick-history">
            <span>最近搜索</span>
            {history.slice(0, 6).map((h) => (
              <GButton key={h.id ?? h.keyword} type="button" className="chip" onClick={() => { setServerState('search.pending', h.keyword); window.location.hash = '#/search'; }}>{h.keyword}</GButton>
            ))}
          </div>
        )}
      </section>

      <section className="metric-grid" aria-label="关键指标">
        <GlassPanel className="panel metric-card">
          <div className="metric-head"><span>下载任务</span><span className="metric-glyph"><ListChecks size={16} /></span></div>
          <div className="metric-value"><AnimatedNumber value={taskStats.running || 0} /><span className="metric-denom"> 进行中</span></div>
          <div className="metric-foot"><span className="metric-meta">排队 {taskStats.queued || 0} · 完成 {taskStats.completed || 0} · 失败 {taskStats.failed || 0}</span></div>
          <div className="metric-foot"><span className="metric-meta">当前速度 {speedText(taskStats.speed)}</span></div>
        </GlassPanel>
        <GlassPanel className="panel metric-card">
          <div className="metric-head"><span>番剧库</span><span className="metric-glyph"><FolderOpen size={16} /></span></div>
          <div className="metric-value"><AnimatedNumber value={library?.items.length || 0} /><span className="metric-denom"> 部</span></div>
          <div className="metric-foot"><span className="metric-meta">{episodes} 集 · {gb(library?.total_size)}</span></div>
        </GlassPanel>
        <GlassPanel className="panel metric-card">
          <div className="metric-head"><span>动漫源</span><span className="metric-glyph"><RadioTower size={16} /></span></div>
          <div className="metric-value"><AnimatedNumber value={enabledSources} /><span className="metric-denom"> / {totalSources} 启用</span></div>
          <div className="metric-foot"><span className="metric-meta">{sources.filter((s) => s.last_error).length} 个源最近有错误</span></div>
        </GlassPanel>
        <GlassPanel className="panel metric-card">
          <div className="metric-head"><span>本地音乐</span><span className="metric-glyph"><Music2 size={16} /></span></div>
          <div className="metric-value"><AnimatedNumber value={musicLibrary?.total || 0} /><span className="metric-denom"> 首</span></div>
          <div className="metric-foot"><span className="metric-meta">{musicLibrary?.root ? '已扫描音乐目录' : '去音乐页下载'}</span></div>
        </GlassPanel>
      </section>

      <div className="mo-overview-grid">
        <GlassPanel className="panel mo-overview-card">
          <div className="panel-head">
            <div><div className="panel-title">最近任务</div><div className="panel-sub">按创建时间倒序 · 实时更新</div></div>
            <a className="link-btn" href="#/tasks">全部任务 <ArrowRight size={13} /></a>
          </div>
          {recent.length === 0 ? (
            <div className="mo-empty-line">还没有下载任务。<a href="#/search">去检索一部番剧</a>开始下载。</div>
          ) : (
            <div className="mo-recent-list">
              {recent.map((t) => (
                <div key={t.id} className="mo-recent-row">
                  <span className={'mo-status-dot st-' + t.status} aria-hidden="true" />
                  <span className="mo-recent-main"><strong>{t.anime_name || '未命名'}</strong><small>{t.episode_name || ''} · {t.source || '未知源'}</small></span>
                  <span className="mo-recent-side"><span className={'badge badge-' + (t.status === 'completed' ? 'good' : t.status === 'failed' ? 'danger' : t.status === 'running' ? 'info' : 'neutral')}>{STATUS[t.status] || t.status}</span><small>{t.progress != null ? Math.round(Number(t.progress)) + '%' : ''}</small></span>
                </div>
              ))}
            </div>
          )}
        </GlassPanel>

        <div className="mo-overview-side">
          <GlassPanel className="panel mo-overview-card">
            <div className="panel-head"><div><div className="panel-title">磁盘与运行</div><div className="panel-sub">{stats?.download_dir || ''}</div></div></div>
            <div className="mo-disk-row"><HardDrive size={16} /><span>已用 {gb(disk.used)} / {gb(disk.total)}</span><strong>{usedPct}%</strong></div>
            <div className="mo-meter" aria-hidden="true"><i style={{ transform: 'scaleX(' + Math.max(0.01, usedPct / 100) + ')' }} /></div>
            <div className="mo-meta-row"><span><Wifi size={13} /> {connected ? 'Socket.IO 实时连接' : '轮询模式'}</span><span><Activity size={13} /> 运行 {Math.floor(Number(stats?.uptime || 0) / 60)} 分钟</span></div>
            <div className="mo-meta-row"><span><Database size={13} /> ffmpeg {stats?.ffmpeg ? '可用' : '未就绪'}</span><span>Python {meta?.python || ''}</span></div>
          </GlassPanel>

          <GlassPanel className="panel mo-overview-card">
            <div className="panel-head"><div><div className="panel-title">快捷入口</div><div className="panel-sub">常用操作</div></div></div>
            <div className="mo-shortcuts">
              {(['search', 'tasks', 'library', 'music', 'sources', 'settings'] as const).map((id) => (
                <a key={id} className="mo-shortcut" href={'#/' + id}>
                  <span>{PAGE_META[id].label}</span><small>{PAGE_META[id].description}</small>
                </a>
              ))}
            </div>
          </GlassPanel>
        </div>
      </div>
    </>
  );
}
