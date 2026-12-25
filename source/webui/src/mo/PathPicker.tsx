import { GButton, GInput } from '../components/glisse';
import { useCallback, useEffect, useState } from 'react';
import { ArrowUp, Check, Folder, FolderPlus, HardDrive, LoaderCircle, X } from 'lucide-react';
import { Modal } from '../components/Modal';
import { api } from './api';
import type { FsList } from './types';

export interface PathShortcut { label: string; path: string }

interface PathPickerProps {
  title?: string;
  initialPath?: string;
  shortcuts?: PathShortcut[];
  onClose: () => void;
  onConfirm: (path: string) => void;
}

function sizeText(n?: number) {
  const v = Number(n || 0);
  if (v >= 1024 ** 4) return (v / 1024 ** 4).toFixed(1) + ' TB';
  if (v >= 1024 ** 3) return (v / 1024 ** 3).toFixed(1) + ' GB';
  if (v >= 1024 ** 2) return (v / 1024 ** 2).toFixed(0) + ' MB';
  return (v / 1024).toFixed(0) + ' KB';
}

export function PathPicker({ title = '选择路径', initialPath = '', shortcuts = [], onClose, onConfirm }: PathPickerProps) {
  const [current, setCurrent] = useState(initialPath || '');
  const [data, setData] = useState<FsList | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
  const [mkdirBusy, setMkdirBusy] = useState(false);

  const load = useCallback(async (path: string) => {
    setLoading(true);
    setError('');
    try {
      const url = '/api/fs/list' + (path ? '?path=' + encodeURIComponent(path) : '');
      const res = await api<FsList>(url);
      if (!res.ok || !res.data) {
        setError(res.error || '读取目录失败');
        return;
      }
      setData(res.data);
      setCurrent(res.data.path || '');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(initialPath); }, [initialPath, load]);

  const go = (path: string) => { setNewName(''); void load(path); };
  const goUp = () => { if (data?.parent) go(data.parent); };

  const makeDir = async () => {
    const name = newName.trim();
    if (!name || !data?.path) return;
    setMkdirBusy(true);
    setError('');
    const res = await api<{ path: string }>('/api/fs/mkdir', 'POST', { path: data.path, name });
    setMkdirBusy(false);
    if (!res.ok) { setError(res.error || '新建文件夹失败'); return; }
    setNewName('');
    if (res.data?.path) { void load(res.data.path); } else { void load(data.path); }
  };

  const free = data?.free as { total?: number; free?: number } | null | undefined;
  const entries = data?.entries || [];

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      size="xl"
      className="mo-picker-modal"
      footer={<>
        <GButton type="button" className="btn btn-secondary btn-sm" onClick={onClose}>取消</GButton>
        <GButton type="button" className="btn btn-primary btn-sm" disabled={loading || !data?.path}
                onClick={() => data?.path && onConfirm(data.path)}>
          <Check size={15} /> 选择此路径
        </GButton>
      </>}
    >
      <div className="mo-picker">
        <aside className="mo-picker-side" aria-label="快捷位置">
          <div className="mo-picker-side-title">快捷位置</div>
          {shortcuts.map((s) => (
            <GButton key={s.label + s.path} type="button" className="mo-picker-shortcut" onClick={() => go(s.path)} title={s.path}>
              <HardDrive size={15} /><span>{s.label}</span>
            </GButton>
          ))}
          <GButton type="button" className="mo-picker-shortcut" onClick={() => go('')} title="默认起始位置 / 盘符">
            <HardDrive size={15} /><span>我的电脑 / 根</span>
          </GButton>
        </aside>
        <section className="mo-picker-main">
          <div className="mo-picker-bar">
            <GButton type="button" className="btn btn-secondary btn-sm" onClick={goUp} disabled={!data?.parent || loading}>
              <ArrowUp size={14} /> 上一级
            </GButton>
            <code className="mo-picker-path" title={current}>{data?.is_drive_list ? '我的电脑' : (current || '…')}</code>
            {free?.total ? <span className="mo-picker-free">可用 {sizeText(free.free)} / {sizeText(free.total)}</span> : null}
          </div>

          {error && <div className="mo-error-box">{error}</div>}

          <div className="mo-picker-list" aria-busy={loading}>
            {loading && <div className="mo-picker-empty"><LoaderCircle size={16} className="spin" /> 正在读取目录…</div>}
            {!loading && !error && entries.length === 0 && <div className="mo-picker-empty">这个文件夹里没有子文件夹。</div>}
            {!loading && entries.map((entry) => (
              <GButton key={entry.path} type="button" className="mo-picker-row" onClick={() => go(entry.path)} title={entry.path}>
                <Folder size={18} /><span>{entry.name}</span>
              </GButton>
            ))}
          </div>

          <div className="mo-picker-mkdir">
            <GInput className="input" value={newName} onChange={(e) => setNewName(e.target.value)}
                   onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void makeDir(); } }}
                   placeholder="新建文件夹名称" aria-label="新建文件夹名称" disabled={!data?.path} />
            <GButton type="button" className="btn btn-secondary btn-sm" disabled={!newName.trim() || !data?.path || mkdirBusy}
                    onClick={() => void makeDir()}>
              {mkdirBusy ? <LoaderCircle size={14} className="spin" /> : <FolderPlus size={14} />} 新建文件夹
            </GButton>
          </div>
        </section>
      </div>
    </Modal>
  );
}
