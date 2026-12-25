import { useEffect, useMemo, useState } from 'react';
import { Check, Download, Info, LoaderCircle, TriangleAlert } from 'lucide-react';
import { GButton } from '../components/glisse';
import { Modal } from '../components/Modal';
import { api } from './api';
import { cn } from '../lib/format';

export interface LyricCandidate {
  id: string;
  source: string;
  source_label: string;
  kind: string;
  kind_label: string;
  version: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  text: string;
}

export interface LyricSourceStatus {
  source: string;
  label: string;
  ok: boolean;
  count: number;
  error: string;
}

export interface LyricPickerTarget {
  key: string;
  mode: 'local' | 'online';
  name: string;
  artist?: string;
  album?: string;
  duration?: number;
  songId?: string;
  path?: string;
}

type LyricAction = 'save' | 'download' | 'remember';

interface LyricPickerProps {
  target: LyricPickerTarget | null;
  onClose: () => void;
  onApply: (candidate: LyricCandidate, action: LyricAction) => Promise<boolean>;
}

function durText(s?: number) {
  const n = Number(s || 0);
  if (!n) return '';
  return Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0');
}

function lineCount(text: string) {
  return text.split(/\r?\n/).filter((line) => line.trim().length > 0).length;
}

export function LyricPicker({ target, onClose, onApply }: LyricPickerProps) {
  const [candidates, setCandidates] = useState<LyricCandidate[]>([]);
  const [sources, setSources] = useState<LyricSourceStatus[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState<LyricAction | ''>('');

  useEffect(() => {
    if (!target) {
      setCandidates([]); setSources([]); setSelectedId(''); setError(''); setLoading(false); setSaving('');
      return;
    }
    let alive = true;
    setLoading(true); setError(''); setCandidates([]); setSources([]); setSelectedId(''); setSaving('');
    void (async () => {
      const res = await api<{ candidates: LyricCandidate[]; sources: LyricSourceStatus[] }>('/api/music/lyrics/search', 'POST', {
        name: target.name,
        artist: target.artist || '',
        album: target.album || '',
        duration: target.duration || 0,
        song_id: target.songId || '',
      });
      if (!alive) return;
      if (!res.ok) {
        setError(res.error || '歌词搜索失败');
        setLoading(false);
        return;
      }
      const list = res.data?.candidates || [];
      setCandidates(list);
      setSources(res.data?.sources || []);
      setSelectedId(list[0]?.id || '');
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [target?.key]);

  const selected = useMemo(() => candidates.find((c) => c.id === selectedId) || null, [candidates, selectedId]);
  const sourceErrors = sources.filter((s) => !s.ok && s.error).map((s) => s.label + '：' + s.error).join('；');

  const apply = async (action: LyricAction) => {
    if (!target || !selected || saving) return;
    setSaving(action);
    const ok = await onApply(selected, action);
    setSaving('');
    if (ok) onClose();
  };

  const close = () => { if (!saving) onClose(); };

  const footer = (
    <>
      <GButton type="button" className="btn btn-secondary btn-sm" onClick={close} disabled={!!saving}>取消</GButton>
      {target?.mode === 'online' ? (
        <>
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void apply('remember')} disabled={!selected || !!saving}>
            {saving === 'remember' ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />} 仅记住此版本
          </GButton>
          <GButton type="button" className="btn btn-primary btn-sm" onClick={() => void apply('download')} disabled={!selected || !!saving}>
            {saving === 'download' ? <LoaderCircle size={14} className="spin" /> : <Download size={14} />} 下载歌曲并使用此版本
          </GButton>
        </>
      ) : (
        <GButton type="button" className="btn btn-primary btn-sm" onClick={() => void apply('save')} disabled={!selected || !!saving}>
          {saving === 'save' ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />} 使用此版本
        </GButton>
      )}
    </>
  );

  return (
    <Modal
      open={!!target}
      onClose={close}
      title={target ? '歌词 · ' + target.name : '歌词'}
      description={target ? (target.artist || '未知歌手') + ' · 选择一个歌词版本，可在右侧预览全文' : undefined}
      size="xl"
      className="mo-lyric-modal"
      busy={!!saving}
      footer={target ? footer : undefined}
    >
      <div className="mo-lyric-modal-body">
        {sources.length > 0 && (
          <div className="mo-lyric-sources" aria-label="歌词来源状态">
            <span>来源</span>
            {sources.map((s) => (
              <span key={s.source} className={cn('badge', s.ok ? 'badge-good' : 'badge-danger')} title={s.error || undefined}>
                {s.label}{s.ok ? ' · ' + s.count + ' 个' : ' · 不可用'}
              </span>
            ))}
            {sourceErrors && <small className="mo-lyric-source-err">{sourceErrors}</small>}
          </div>
        )}
        {loading ? (
          <div className="mo-lyric-state" role="status"><LoaderCircle size={20} className="spin" /><span>正在搜索多个歌词版本…</span></div>
        ) : error ? (
          <div className="mo-lyric-state is-error" role="alert"><TriangleAlert size={18} /><span>{error}</span></div>
        ) : candidates.length === 0 ? (
          <div className="mo-lyric-state">
            <Info size={18} />
            <span>没有找到可用的歌词版本</span>
            <small>{sourceErrors || '可以回到搜索框用更准确的歌名或歌手再搜一次'}</small>
          </div>
        ) : (
          <div className="mo-lyric-grid">
            <div className="mo-lyric-cands" role="listbox" aria-label="歌词版本候选">
              {candidates.map((c) => (
                <GButton
                  key={c.id}
                  type="button"
                  role="option"
                  aria-selected={c.id === selectedId}
                  className={cn('mo-lyric-cand', c.id === selectedId && 'is-active')}
                  onClick={() => setSelectedId(c.id)}
                >
                  <span className="mo-lyric-cand-top">
                    <span className={cn('badge', c.source === 'netease' ? 'badge-accent' : 'badge-info')}>{c.source_label}</span>
                    <span className="mo-lyric-kind">{c.kind_label}</span>
                    {c.version && c.version !== '原版/其他' && <span className="mo-lyric-ver">{c.version}</span>}
                  </span>
                  <strong>{c.title || target?.name || '未知歌曲'}</strong>
                  <small>{[c.artist, c.album].filter(Boolean).join(' · ') || target?.artist || '未知歌手'}</small>
                  {c.duration ? <span className="mo-lyric-dur">{durText(c.duration)}</span> : null}
                </GButton>
              ))}
            </div>
            <div className="mo-lyric-preview" role="region" aria-label="歌词预览">
              {selected ? (
                <>
                  <div className="mo-lyric-preview-head">
                    <span className={cn('badge', selected.source === 'netease' ? 'badge-accent' : 'badge-info')}>{selected.source_label}</span>
                    <strong>{selected.title || target?.name}</strong>
                    <small>{selected.kind_label}{selected.version && selected.version !== '原版/其他' ? ' · ' + selected.version : ''} · {lineCount(selected.text)} 行</small>
                  </div>
                  <pre className="mo-lyric-text">{selected.text}</pre>
                </>
              ) : (
                <div className="mo-lyric-state"><span>选择左侧的一个歌词版本即可预览</span></div>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
