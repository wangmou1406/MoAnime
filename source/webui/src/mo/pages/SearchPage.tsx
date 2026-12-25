import { GButton, GInput, GSelect, GlassPanel } from '../../components/glisse';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Download, Film, LoaderCircle, Play, Search, XCircle } from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { Modal } from '../../components/Modal';
import { useMo } from '../store';
import { api, coverSrc } from '../api';
import type { Episode, SearchPayload, SearchResult } from '../types';
import { cn } from '../../lib/format';
import { setServerState, useServerStateValue } from '../serverState';

interface Bucket { key: string; name: string; entries: SearchResult[] }
interface Progress { done: number; total: number; lines: Array<{ source: string; ok: boolean; text: string }> }
interface EpisodeSession { anime: SearchResult; episodes: Episode[]; selected: number[]; loading: boolean; error?: string }

export function SearchPage() {
  const { sources, settings, history, loadHistory, refreshTasks, openVideo, toast } = useMo();
  const [keyword, setKeyword] = useState('');
  const [mode, setMode] = useState<'aggregate' | 'single'>('aggregate');
  const [payload, setPayload] = useState<SearchPayload | null>(null);
  const [searching, setSearching] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [pickedIds, setPickedIds] = useState<number[] | null>(null);
  const [session, setSession] = useState<EpisodeSession | null>(null);
  const [pendingKeyword, setPendingKeyword] = useServerStateValue<string>('search.pending', '');
  const didInit = useRef(false);

  useEffect(() => { void loadHistory(); }, [loadHistory]);

  // 搜索待处理关键词存在服务端（search.pending）：从概览跳转、其它设备触发都能被这里消费
  useEffect(() => {
    const pending = String(pendingKeyword || '').trim();
    if (!pending) return;
    setKeyword(pending);
    setPendingKeyword('');
    window.setTimeout(() => void search(pending), 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingKeyword]);

  const enabledSources = useMemo(() => sources.filter((s) => s.enabled), [sources]);
  const activeSources = useMemo(() => {
    if (pickedIds === null) return enabledSources;
    const wanted = new Set(pickedIds);
    return sources.filter((s) => wanted.has(s.id));
  }, [pickedIds, sources, enabledSources]);

  const togglePick = (id: number) => {
    const current = new Set(activeSources.map((s) => s.id));
    if (current.has(id)) current.delete(id); else current.add(id);
    setPickedIds(Array.from(current));
  };

  async function search(raw?: string) {
    const t0 = Date.now();
    const kw = (raw ?? keyword).trim();
    if (!kw) { toast('请输入关键字', '例如：芙莉莲', 'warning'); return; }
    const ids = activeSources.map((s) => s.id);
    if (!ids.length) { toast('没有可用的动漫源', '请先在「动漫源」启用至少一个源', 'warning'); return; }
    setKeyword(kw); setSearching(true); setPayload(null); setErrorMsg('');
    setProgress({ done: 0, total: ids.length, lines: [] });
    let done: SearchPayload | null = null;
    try {
      const resp = await fetch('/api/search/stream', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyword: kw, mode: mode === 'single' ? 'single' : 'aggregate', source_ids: ids }),
      });
      if (!resp.ok || !resp.body) throw new Error('HTTP ' + resp.status);
      const reader = resp.body.getReader(); const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const chunk = await reader.read(); if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        const lines = buffer.split('\n'); buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          let obj: any; try { obj = JSON.parse(line); } catch { continue; }
          if (obj.type === 'source') {
            const ok = !!obj.ok; const count = Number(obj.count || 0);
            const text = !ok ? '检索失败 — ' + (obj.error || '未知错误') : count ? '命中 ' + count + ' 条（' + (obj.elapsed ?? '?') + 's）' : '没有匹配结果（' + (obj.elapsed ?? '?') + 's）';
            setProgress((p) => p ? { done: Number(obj.done ?? p.done), total: p.total, lines: [...p.lines, { source: obj.source || '未知源', ok, text }] } : p);
          } else if (obj.type === 'error') {
            setErrorMsg(obj.error || '检索失败');
          } else if (obj.type === 'done') {
            done = obj.payload || null;
          }
        }
      }
      if (!done) throw new Error(errorMsg || '没有收到完整结果');
      setPayload({ ...done, elapsed: Number(((Date.now() - t0) / 1000).toFixed(2)) });
      await loadHistory();
    } catch (err: any) {
      setErrorMsg(String(err?.message || err));
      toast('检索失败', String(err?.message || err), 'danger');
    } finally {
      setSearching(false);
    }
  }

  const buckets = useMemo<Bucket[]>(() => {
    if (!payload) return [];
    const merge = settings.merge_duplicates !== false;
    const map = new Map<string, Bucket>();
    for (const group of payload.groups || []) {
      for (const r of group.results || []) {
        const norm = String(r.name || '').trim().toLowerCase().replace(/\s+/g, ' ');
        const key = merge ? norm : String(r.source_id) + ':' + r.url;
        const existing = map.get(key);
        if (existing) existing.entries.push(r);
        else map.set(key, { key, name: r.name || '未命名', entries: [r] });
      }
    }
    return Array.from(map.values());
  }, [payload, settings.merge_duplicates]);

  const openEpisodes = async (anime: SearchResult) => {
    setSession({ anime, episodes: [], selected: [], loading: true });
    const res = await api<{ episodes: Episode[] }>('/api/episodes', 'POST', {
      source_id: anime.source_id, anime_url: anime.url, anime_name: anime.name,
    });
    if (!res.ok || !res.data) {
      setSession((s) => s ? { ...s, loading: false, error: res.error || '获取剧集失败' } : s);
      return;
    }
    const eps = res.data.episodes || [];
    setSession({ anime, episodes: eps, selected: eps.map((_, i) => i), loading: false });
  };

  const selectedEpisodes = session ? session.selected.map((i) => session.episodes[i]).filter(Boolean) : [];
  const downloadSelected = async () => {
    if (!session || !selectedEpisodes.length) return;
    const a = session.anime;
    const items = selectedEpisodes.map((ep) => ({
      anime_name: a.name, episode_name: ep.name, episode_url: ep.url,
      anime_url: a.url, source_id: a.source_id, source: a.source || '',
    }));
    const res = await api<{ created_count?: number }>('/api/download/batch', 'POST', { items });
    if (!res.ok) { toast('提交下载失败', res.error, 'danger'); return; }
    toast('已加入下载队列', (res.data?.created_count ?? items.length) + ' 集 · ' + a.name, 'success');
    await refreshTasks();
    setSession(null);
  };

  const quickDownload = async (anime: SearchResult) => {
    if (!anime.url) { toast('这条结果缺少地址', undefined, 'warning'); return; }
    const res = await api<{ episodes: Episode[] }>('/api/episodes', 'POST', { source_id: anime.source_id, anime_url: anime.url, anime_name: anime.name });
    if (!res.ok) { toast('解析剧集失败', res.error, 'danger'); return; }
    const eps = res.data?.episodes || [];
    if (!eps.length) { toast('这个源没有解析出剧集', undefined, 'warning'); return; }
    const items = eps.map((ep) => ({ anime_name: anime.name, episode_name: ep.name, episode_url: ep.url, anime_url: anime.url, source_id: anime.source_id, source: anime.source || '' }));
    const created = await api<{ created_count?: number }>('/api/download/batch', 'POST', { items });
    if (!created.ok) { toast('提交下载失败', created.error, 'danger'); return; }
    toast('已提交整部下载', (created.data?.created_count ?? items.length) + ' 集 · ' + anime.name, 'success');
    await refreshTasks();
  };

  const playEpisode = (index: number) => {
    if (!session) return;
    const a = session.anime;
    const playlist = session.episodes.map((ep, i) => ({
      title: ep.name || '第' + (i + 1) + '集', key: 'online:' + a.source_id + ':' + ep.url,
      remote: { source_id: Number(a.source_id), episode_url: ep.url, anime_url: a.url },
    }));
    openVideo({ playlist, index, heading: a.name + ' · ' + (a.source || '') });
    setSession(null);
  };

  const clearHistory = async () => {
    await api('/api/search/history', 'DELETE');
    await loadHistory();
  };

  const errorCount = (payload?.errors || []).length;
  const readyCount = activeSources.length;

  return (
    <>
      <PageHeader kicker="工作区" title="番剧检索" description="同时搜索所有已启用的动漫源；选择条目打开剧集、下载或在线播放" />

      <GlassPanel className="panel mo-search-panel">
        <form className="mo-search-form" onSubmit={(e) => { e.preventDefault(); void search(); }}>
          <div className="mo-search-input">
            <Search size={18} aria-hidden="true" />
            <GInput value={keyword} onChange={(e: any) => setKeyword(e.target.value)} placeholder="输入番剧名称，回车检索…" aria-label="检索关键字" autoFocus />
          </div>
          <GSelect className="select mo-search-mode" value={mode} onChange={(e: any) => setMode(e.target.value as 'aggregate' | 'single')} aria-label="检索模式">
            <option value="aggregate">聚合检索（所有源）</option>
            <option value="single">单源精确（第一个命中）</option>
          </GSelect>
          <GButton type="submit" className="btn btn-primary btn-md" disabled={searching}>
            {searching ? <LoaderCircle size={16} className="spin" /> : <Search size={16} />} {searching ? '检索中…' : '检索'}
          </GButton>
        </form>

        <details className="mo-source-picker">
          <summary>参与检索的源：{readyCount} / {sources.length} 个已启用</summary>
          <div className="mo-source-picker-list">
            {sources.map((s) => {
              const checked = activeSources.some((x) => x.id === s.id);
              return (
                <label key={s.id} className={cn('mo-check-chip', checked && 'is-checked')}>
                  <GInput type="checkbox" checked={checked} onChange={() => togglePick(s.id)} />
                  <span>{s.name}</span>
                  {s.last_error ? <span className="mo-chip-warn" title={s.last_error}>异常</span> : null}
                </label>
              );
            })}
            {sources.length === 0 && <span className="text-dim">还没有动漫源，请先到「动漫源」添加。</span>}
          </div>
        </details>

        {history.length > 0 && (
          <div className="mo-history-row">
            <span className="mo-history-label">搜索历史</span>
            {history.slice(0, 10).map((h) => (
              <GButton key={h.id ?? h.keyword} type="button" className="chip" onClick={() => { setKeyword(h.keyword); void search(h.keyword); }}>{h.keyword}</GButton>
            ))}
            <GButton type="button" className="chip chip-clear" onClick={clearHistory}>清空历史</GButton>
          </div>
        )}
      </GlassPanel>

      {searching && progress && (
        <GlassPanel className="panel mo-search-progress" aria-live="polite">
          <div className="mo-search-progress-head"><LoaderCircle size={16} className="spin" /><strong>正在检索「{keyword}」</strong><span>{progress.done} / {progress.total} 个源返回</span></div>
          <ul>
            {progress.lines.map((line, i) => (
              <li key={i} className={line.ok ? 'ok' : 'err'}>
                {line.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />} <strong>{line.source}</strong> {line.text}
              </li>
            ))}
          </ul>
        </GlassPanel>
      )}

      {errorMsg && !searching && <div className="mo-error-box">{errorMsg}</div>}

      {payload && !searching && (
        <div className="mo-search-summary">
          <span>「{payload.keyword}」命中 <strong>{payload.total}</strong> 条 · 合并为 <strong>{buckets.length}</strong> 部 · 来自 {payload.source_count} 个源</span>
          <span className="mo-search-elapsed">耗时 {payload.elapsed}s{errorCount ? ' · ' + errorCount + ' 个源未返回' : ''}</span>
        </div>
      )}

      {payload && !searching && buckets.length === 0 && (
        <GlassPanel className="panel mo-empty-block">
          <Film size={26} />
          <strong>没有检索到「{payload.keyword}」</strong>
          <span>换个关键词，或到「动漫源」测试一下各源是否可用。</span>
        </GlassPanel>
      )}

      <div className="mo-anime-list">
        {buckets.map((bucket, bi) => {
          const variants = bucket.entries;
          const first = variants[0];
          return (
            <GlassPanel key={bucket.key} className="panel mo-anime-card">
              <span className="mo-anime-rank">{String(bi + 1).padStart(2, '0')}</span>
              <div className="mo-anime-cover">{first.cover ? <img src={coverSrc(first.cover)} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} /> : <Film size={22} />}</div>
              <div className="mo-anime-main">
                <div className="mo-anime-title-row">
                  <h3>{bucket.name}</h3>
                  {first.year && <span className="badge badge-neutral">{first.year}</span>}
                  {variants.length > 1 && <span className="badge badge-accent">合并 {variants.length} 个源</span>}
                </div>
                <div className="mo-anime-meta">
                  {first.update_info && <span>{first.update_info}</span>}
                  {first.playable === false && <span>仅分享页</span>}
                  {first.episode_count ? <span>{first.episode_count} 集</span> : null}
                </div>
                <div className="mo-anime-variants">
                  {variants.map((v, i) => (
                    <GButton key={i} type="button" className={cn('mo-variant-chip', i === 0 && 'is-first')} onClick={() => void openEpisodes(v)} title={(v.source || '') + ' · 点击打开剧集'}>
                      <span className="mo-variant-source">{v.source || '未知源'}</span>
                      {v.update_info && <span className="mo-variant-sub">{v.update_info}</span>}
                    </GButton>
                  ))}
                </div>
              </div>
              <div className="mo-anime-actions">
                <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void openEpisodes(first)}><Play size={14} /> 剧集</GButton>
                <GButton type="button" className="btn btn-primary btn-sm" onClick={() => void quickDownload(first)}><Download size={14} /> 全部下载</GButton>
              </div>
            </GlassPanel>
          );
        })}
      </div>

      <Modal open={!!session} onClose={() => setSession(null)} size="lg"
             title={session ? (session.anime.name + ' · ' + (session.anime.source || '')) : '剧集'}
             description={session ? '勾选要下载的剧集；也可以直接在线播放某一集' : undefined}
             footer={session && !session.loading && session.episodes.length > 0 ? (
               <>
                 <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => setSession(null)}>取消</GButton>
                 <GButton type="button" className="btn btn-primary btn-sm" disabled={!selectedEpisodes.length} onClick={() => void downloadSelected()}>
                   <Download size={14} /> 下载所选（{selectedEpisodes.length} 集）
                 </GButton>
               </>
             ) : undefined}>
        {session && (
          <div className="mo-episode-body">
            {session.loading && <div className="mo-empty-line"><LoaderCircle className="spin" size={16} /> 正在解析剧集…</div>}
            {session.error && <div className="mo-error-box">{session.error}</div>}
            {!session.loading && !session.error && session.episodes.length === 0 && <div className="mo-empty-line">这个源没有解析出剧集。</div>}
            {!session.loading && session.episodes.length > 0 && (
              <>
                <div className="mo-episode-toolbar">
                  <GButton type="button" className="link-btn" onClick={() => setSession({ ...session, selected: session.episodes.map((_, i) => i) })}>全选</GButton>
                  <GButton type="button" className="link-btn" onClick={() => setSession({ ...session, selected: [] })}>全不选</GButton>
                  <span className="text-dim">共 {session.episodes.length} 集</span>
                </div>
                <div className="mo-episode-list">
                  {session.episodes.map((ep, i) => {
                    const checked = session.selected.includes(i);
                    return (
                      <div key={i} className={cn('mo-episode-row', checked && 'is-checked')}>
                        <label className="mo-episode-check">
                          <GInput type="checkbox" checked={checked} onChange={() => setSession({ ...session, selected: checked ? session.selected.filter((x) => x !== i) : [...session.selected, i] })} />
                          <span className="mo-episode-name">{ep.name || '第' + (i + 1) + '集'}</span>
                        </label>
                        <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => playEpisode(i)}><Play size={13} /> 在线播放</GButton>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
