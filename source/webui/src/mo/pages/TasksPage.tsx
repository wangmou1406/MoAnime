import { GButton, GInput, GlassPanel } from '../../components/glisse';
import { useEffect, useMemo, useState } from 'react';
import { DownloadCloud, Eraser, Pause, Play, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { Modal } from '../../components/Modal';
import { useMo } from '../store';
import { api } from '../api';
import type { Task } from '../types';
import { cn } from '../../lib/format';

const FILTERS: Array<{ value: string; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'running', label: '下载中' },
  { value: 'queued', label: '排队' },
  { value: 'paused', label: '已暂停' },
  { value: 'completed', label: '已完成' },
  { value: 'failed', label: '失败 / 取消' },
];
const STATUS_LABEL: Record<string, string> = {
  running: '下载中', queued: '排队中', paused: '已暂停', completed: '已完成', failed: '失败', canceled: '已取消',
};
function bytesText(n?: number) {
  const v = Number(n || 0);
  if (v >= 1024 ** 3) return (v / 1024 ** 3).toFixed(2) + ' GB';
  if (v >= 1024 ** 2) return (v / 1024 ** 2).toFixed(1) + ' MB';
  if (v >= 1024) return (v / 1024).toFixed(0) + ' KB';
  return v.toFixed(0) + ' B';
}
function speedText(n?: number) { const v = Number(n || 0); if (!v) return '—'; return bytesText(v) + '/s'; }
function badgeClass(status: string) {
  return status === 'completed' ? 'good' : status === 'failed' || status === 'canceled' ? 'danger' : status === 'running' ? 'info' : status === 'paused' ? 'warn' : 'neutral';
}

export function TasksPage() {
  const { tasks, taskStats, refreshTasks, toast, confirm } = useMo();
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(80);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [deleteFile, setDeleteFile] = useState(false);
  const [busy, setBusy] = useState<string>('');

  useEffect(() => { void refreshTasks(); }, [refreshTasks]);

  const counts = useMemo(() => ({
    all: tasks.length,
    running: tasks.filter((t) => t.status === 'running').length,
    queued: tasks.filter((t) => t.status === 'queued').length,
    paused: tasks.filter((t) => t.status === 'paused').length,
    completed: tasks.filter((t) => t.status === 'completed').length,
    failed: tasks.filter((t) => t.status === 'failed' || t.status === 'canceled').length,
  }), [tasks]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => {
      if (filter === 'failed' ? !['failed', 'canceled'].includes(t.status) : (filter !== 'all' && t.status !== filter)) return false;
      if (q && !((t.anime_name || '') + ' ' + (t.episode_name || '') + ' ' + (t.source || '')).toLowerCase().includes(q)) return false;
      return true;
    }).slice().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }, [tasks, filter, query]);
  const shown = filtered.slice(0, limit);

  const act = async (task: Task, action: string) => {
    setBusy(task.id + action);
    const res = await api('/api/tasks/' + encodeURIComponent(task.id) + '/' + action, 'POST', {});
    setBusy('');
    if (!res.ok) { toast('操作失败', res.error, 'danger'); return; }
    await refreshTasks();
  };

  const bulk = async (action: string, label: string, extra: Record<string, unknown> = {}) => {
    setBusy('bulk:' + action);
    const res = await api<any>('/api/tasks/bulk', 'POST', { action, ...extra });
    setBusy('');
    if (!res.ok) { toast('批量操作失败', res.error, 'danger'); return; }
    toast(label, res.data?.count !== undefined ? String(res.data.count) + ' 个任务' : undefined, 'success');
    await refreshTasks();
  };

  const retryAll = async () => {
    const ids = tasks.filter((t) => ['failed', 'canceled'].includes(t.status)).map((t) => t.id);
    if (!ids.length) { toast('没有可重试的任务', undefined, 'warning'); return; }
    setBusy('bulk:retry');
    const res = await api<any>('/api/tasks/bulk', 'POST', { action: 'retry', ids });
    setBusy('');
    if (!res.ok) { toast('重试失败', res.error, 'danger'); return; }
    toast('已重新提交 ' + (res.data?.count ?? 0) + ' 个任务', res.data?.skipped ? (res.data.skipped + ' 个跳过') : undefined);
    await refreshTasks();
  };

  const askDelete = (task: Task) => { setDeleteFile(false); setDeleting(task); };
  const doDelete = async () => {
    if (!deleting) return;
    setBusy(deleting.id + 'delete');
    const res = await api('/api/tasks/' + encodeURIComponent(deleting.id) + '/delete', 'POST', { delete_file: deleteFile });
    setBusy('');
    if (!res.ok) { toast('删除失败', res.error, 'danger'); return; }
    toast('已删除任务记录', deleteFile ? '同时删除了已下载文件' : '下载文件保留');
    setDeleting(null); await refreshTasks();
  };

  const clearCompleted = async () => {
    const yes = await confirm({ title: '清理已完成任务记录？', description: '只移除任务记录，不删除已下载的文件。', confirmLabel: '清理记录' });
    if (yes) await bulk('clear_completed', '已清理完成任务');
  };
  const clearFailed = async () => {
    const yes = await confirm({ title: '清理失败 / 已取消任务记录？', description: '只移除任务记录，不删除已下载的文件。', confirmLabel: '清理记录' });
    if (yes) await bulk('clear_failed', '已清理失败任务');
  };
  const clearAll = async () => {
    const yes = await confirm({ title: '清空全部任务记录？', description: '进行中的任务会先取消；已下载的文件保留。', confirmLabel: '清空全部', danger: true });
    if (yes) await bulk('clear_all', '已清空全部任务记录', { delete_file: false });
  };

  return (
    <>
      <PageHeader kicker="工作区" title="下载任务" description="下载队列实时进度；支持暂停、继续、取消、重试与批量清理"
        actions={<>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void refreshTasks()}><RefreshCw size={15} /> 刷新</GButton>
        </>} />

      <section className="metric-grid mo-task-stats" aria-label="任务统计">
        <GlassPanel className="panel metric-card"><div className="metric-head"><span>下载中</span><span className="metric-glyph"><DownloadCloud size={16} /></span></div><div className="metric-value">{taskStats.running || 0}</div><div className="metric-foot"><span className="metric-meta">速度 {speedText(taskStats.speed)}</span></div></GlassPanel>
        <GlassPanel className="panel metric-card"><div className="metric-head"><span>排队 / 暂停</span><span className="metric-glyph"><Pause size={16} /></span></div><div className="metric-value">{taskStats.queued || 0} <span className="metric-denom">/ {taskStats.paused || 0}</span></div><div className="metric-foot"><span className="metric-meta">等待调度或已暂停</span></div></GlassPanel>
        <GlassPanel className="panel metric-card"><div className="metric-head"><span>已完成</span><span className="metric-glyph"><Play size={16} /></span></div><div className="metric-value">{taskStats.completed || 0}</div><div className="metric-foot"><span className="metric-meta">总计 {taskStats.total || 0} 条记录</span></div></GlassPanel>
        <GlassPanel className="panel metric-card"><div className="metric-head"><span>失败 / 取消</span><span className="metric-glyph"><X size={16} /></span></div><div className="metric-value">{taskStats.failed || 0} <span className="metric-denom">/ {taskStats.canceled || 0}</span></div><div className="metric-foot"><span className="metric-meta">可手动重试</span></div></GlassPanel>
      </section>

      <GlassPanel className="panel mo-tasks-panel">
        <div className="mo-task-toolbar">
          <div className="mo-filter-row" role="group" aria-label="状态筛选">
            {FILTERS.map((f) => (
              <GButton key={f.value} type="button" className={cn('mo-filter-pill', filter === f.value && 'is-active')} onClick={() => { setFilter(f.value); setLimit(80); }}>
                {f.label}<span className="mo-filter-count">{(counts as any)[f.value]}</span>
              </GButton>
            ))}
          </div>
          <div className="search-box"><GInput className="input" type="search" placeholder="搜索番剧 / 剧集 / 源…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="搜索任务" /></div>
        </div>

        <div className="mo-task-bulk">
          <GButton type="button" className="btn btn-secondary btn-sm" disabled={busy === 'bulk:pause_all'} onClick={() => void bulk('pause_all', '已暂停全部进行中的任务')}><Pause size={14} /> 全部暂停</GButton>
          <GButton type="button" className="btn btn-secondary btn-sm" disabled={busy === 'bulk:resume_all'} onClick={() => void bulk('resume_all', '已继续全部暂停的任务')}><Play size={14} /> 全部继续</GButton>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void retryAll()}><RotateCcw size={14} /> 重试失败 / 取消</GButton>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void clearCompleted()}><Eraser size={14} /> 清理已完成记录</GButton>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void clearFailed()}>清理失败记录</GButton>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void bulk('clean_empty_dirs', '已清理空目录')}>清理空目录</GButton>
          <GButton type="button" className="btn btn-danger btn-sm" disabled={!tasks.length} onClick={() => void clearAll()}><Trash2 size={14} /> 清空全部</GButton>
        </div>

        <div className="mo-task-list">
          {filtered.length === 0 && <div className="mo-empty-block"><DownloadCloud size={26} /><strong>{tasks.length ? '没有符合条件的任务' : '还没有下载任务'}</strong><span>{tasks.length ? '换个筛选或关键字试试' : '到检索页找一部番剧开始下载。'}</span></div>}
          {shown.map((task) => {
            const pct = Math.max(0, Math.min(100, Number(task.progress || 0)));
            const active = task.status === 'running';
            return (
              <article key={task.id} className={cn('mo-task-card', 'st-' + task.status)}>
                <div className="mo-task-head">
                  <span className="mo-task-name"><strong>{task.anime_name || '未命名'}</strong><span>{task.episode_name || ''}</span></span>
                  <span className="mo-task-badges">
                    <span className={'badge badge-' + badgeClass(task.status)}>{STATUS_LABEL[task.status] || task.status}</span>
                    <span className="badge badge-outline">{task.source || '未知源'}</span>
                    {task.retries ? <span className="badge badge-neutral">重试 {task.retries}</span> : null}
                  </span>
                </div>
                <div className="mo-task-progress">
                  <div className="mo-task-bar"><i style={{ transform: 'scaleX(' + (pct / 100) + ')' }} /><span className="mo-task-bar-text">{active ? speedText(task.speed) : pct >= 100 ? '完成' : pct.toFixed(0) + '%'}</span></div>
                  <span className="mo-task-pct">{pct.toFixed(0)}%</span>
                </div>
                <div className="mo-task-meta">
                  <span>{bytesText(task.done_bytes)} / {task.total_bytes ? bytesText(task.total_bytes) : '大小未知'}</span>
                  {task.created_at && <span>创建 {task.created_at}</span>}
                  {task.save_path && <span className="mono" title={task.save_path}>{task.save_path}</span>}
                  {task.message && <span>{task.message}</span>}
                  {task.error && <span className="mo-task-error">{task.error}</span>}
                </div>
                <div className="mo-task-ops">
                  {task.status === 'running' && <GButton type="button" className="btn btn-secondary btn-sm" disabled={busy === task.id + 'pause'} onClick={() => void act(task, 'pause')}><Pause size={13} /> 暂停</GButton>}
                  {task.status === 'paused' && <GButton type="button" className="btn btn-secondary btn-sm" disabled={busy === task.id + 'resume'} onClick={() => void act(task, 'resume')}><Play size={13} /> 继续</GButton>}
                  {task.status === 'queued' && <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void act(task, 'cancel')}><X size={13} /> 取消</GButton>}
                  {(task.status === 'running' || task.status === 'paused') && <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void act(task, 'cancel')}><X size={13} /> 取消</GButton>}
                  {['failed', 'canceled'].includes(task.status) && <GButton type="button" className="btn btn-primary btn-sm" disabled={busy === task.id + 'retry'} onClick={() => void act(task, 'retry')}><RotateCcw size={13} /> 重试</GButton>}
                  <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => askDelete(task)}><Trash2 size={13} /> 删除</GButton>
                </div>
              </article>
            );
          })}
          {filtered.length > shown.length && (
            <GButton type="button" className="btn btn-secondary btn-sm mo-load-more" onClick={() => setLimit((n) => n + 80)}>再显示 80 条（剩余 {filtered.length - shown.length}）</GButton>
          )}
        </div>
      </GlassPanel>

      <Modal open={!!deleting} onClose={() => setDeleting(null)} size="sm" title="删除任务" description={deleting ? (deleting.anime_name || '') + ' · ' + (deleting.episode_name || '') : undefined}
             footer={<>
               <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => setDeleting(null)}>取消</GButton>
               <GButton type="button" className={cn('btn btn-sm', deleteFile ? 'btn-danger' : 'btn-primary')} disabled={busy === (deleting?.id || '') + 'delete'} onClick={() => void doDelete()}>
                 {deleteFile ? '删除记录并删除文件' : '仅删除任务记录'}
               </GButton>
             </>}>
        <label className="mo-check-chip"><GInput type="checkbox" checked={deleteFile} onChange={(e) => setDeleteFile(e.target.checked)} /><span>同时删除已下载的文件（不可恢复）</span></label>
        <p className="text-dim">不勾选时只删除任务记录，已下载的文件会保留在下载目录中。</p>
      </Modal>
    </>
  );
}
