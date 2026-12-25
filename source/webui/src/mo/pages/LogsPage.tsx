import { GButton, GInput, GlassPanel } from '../../components/glisse';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, Download, Pause, Play, Trash2, SearchX } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { useMo } from '../store';
import { api } from '../api';
import { cn } from '../../lib/format';

const LEVELS = ['ALL', 'DEBUG', 'INFO', 'WARNING', 'ERROR'];

export function LogsPage() {
  const { logs, loadLogs, toast, confirm } = useMo();
  const [level, setLevel] = useState('ALL');
  const [search, setSearch] = useState('');
  const [live, setLive] = useState(true);
  const consoleRef = useRef<HTMLDivElement>(null);

  useEffect(() => { void loadLogs(); }, [loadLogs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((entry) => {
      if (level !== 'ALL' && String(entry.level || '').toUpperCase() !== level) return false;
      if (!q) return true;
      return ((entry.message || '') + ' ' + (entry.name || entry.service || '')).toLowerCase().includes(q);
    });
  }, [logs, level, search]);

  useEffect(() => {
    if (live && consoleRef.current) consoleRef.current.scrollTop = consoleRef.current.scrollHeight;
  }, [filtered.length, live]);

  const clear = async () => {
    const ok = await confirm({ title: '清空系统日志？', description: '会删除当前所有滚动日志记录，此操作不可恢复。', confirmLabel: '清空日志', danger: true });
    if (!ok) return;
    const res = await api('/api/logs', 'DELETE');
    if (res.ok) { toast('日志已清空'); await loadLogs(); } else toast('清空失败', res.error, 'danger');
  };

  const exportLogs = () => {
    const text = filtered.map((e) => (e.time || '') + ' [' + (e.level || '') + '] ' + (e.name || e.service || '') + ' ' + (e.message || '')).join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'moanime-logs.txt'; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <PageHeader kicker="运行与观测" title="系统日志" description="实时接收后端日志；可按级别筛选、搜索、导出与清理"
        actions={<>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void loadLogs()}><ArrowDownToLine size={15} /> 刷新</GButton>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={exportLogs}><Download size={15} /> 导出</GButton>
          <GButton type="button" className="btn btn-danger btn-sm" onClick={clear}><Trash2 size={15} /> 清空</GButton>
        </>} />

      <GlassPanel className="panel logs-panel mo-logs-panel">
        <div className="log-toolbar">
          <div className="log-level-filter" role="group" aria-label="日志级别">
            {LEVELS.map((lv) => (
              <GButton key={lv} type="button" className={cn('mo-filter-pill', level === lv && 'is-active')} onClick={() => setLevel(lv)}>
                {lv === 'ALL' ? '全部' : lv}
              </GButton>
            ))}
          </div>
          <div className="log-toolbar-secondary">
            <div className="search-box log-search">
              <GInput className="input" type="search" aria-label="搜索日志" placeholder="搜索消息或服务…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => setLive((v) => !v)}>{live ? <Pause size={14} /> : <Play size={14} />} {live ? '暂停跟随' : '继续实时'}</GButton>
          </div>
        </div>

        <div className="log-console-bar">
          <div className="log-console-title"><span className={cn('live-dot', live && 'is-live')} aria-hidden="true" /><strong>{live ? '实时接收中' : '已暂停跟随'}</strong><span>· {filtered.length} 条匹配 / {logs.length} 条总计</span></div>
        </div>

        <div className="log-console" ref={consoleRef} role="log" aria-live={live ? 'polite' : 'off'}>
          {filtered.length === 0 && (
            <div className="state-compact"><SearchX size={22} /><strong>没有符合条件的日志</strong><span>换个级别或关键字试试</span></div>
          )}
          {filtered.map((entry, i) => (
            <div key={(entry.id ?? i) + '-' + i} className={cn('log-row', 'log-' + String(entry.level || '').toLowerCase())}>
              <time className="log-time">{entry.time || ''}</time>
              <span className={cn('log-level-pill', 'level-' + String(entry.level || '').toLowerCase())}>{entry.level || 'INFO'}</span>
              <span className="log-service">{entry.name || entry.service || 'moanime'}</span>
              <span className="log-message">{entry.message || ''}</span>
            </div>
          ))}
        </div>
        <div className="log-foot"><span className="mono">format: time · level · logger · message</span><span>共 {logs.length} 条，保留最近 {logs.length} 条</span></div>
      </GlassPanel>
    </>
  );
}
