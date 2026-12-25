import { GButton, GlassPanel } from '../components/glisse';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, DownloadCloud, LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { api } from './api';
import { useMo } from './store';

interface UpdateAsset { name: string; size: number; digest?: string; url: string }
interface UpdateInfo {
  current: string; latest: string; has_update: boolean; name: string; notes: string;
  url: string; published_at: string; assets: UpdateAsset[];
  installer: UpdateAsset | null; platform: string; can_auto_install: boolean;
}
interface DownloadState {
  status: string; version: string; name: string; file: string; total: number;
  done: number; percent: number; error: string; message: string; sha256: string;
}

function mb(n: number) {
  const v = Number(n || 0);
  return v >= 1024 ** 3 ? (v / 1024 ** 3).toFixed(2) + ' GB' : (v / 1024 ** 2).toFixed(1) + ' MB';
}

export function UpdatePanel() {
  const { meta, toast } = useMo();
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [dl, setDl] = useState<DownloadState | null>(null);
  const [installing, setInstalling] = useState(false);

  const check = useCallback(async (force: boolean) => {
    setChecking(true);
    setError('');
    const res = await api<UpdateInfo>('/api/system/update' + (force ? '?force=1' : ''));
    setChecking(false);
    if (!res.ok || !res.data) { setError(res.error || '检查更新失败'); return; }
    setInfo(res.data);
  }, []);

  useEffect(() => { void check(false); }, [check]);

  useEffect(() => {
    if (!dl || !['downloading', 'verifying'].includes(dl.status)) return undefined;
    const timer = window.setInterval(async () => {
      const res = await api<{ download: DownloadState }>('/api/system/update/status');
      if (res.ok && res.data?.download) setDl(res.data.download);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [dl?.status]);

  const startDownload = async () => {
    const res = await api<DownloadState>('/api/system/update/download', 'POST', {});
    if (!res.ok || !res.data) { toast('开始下载失败', res.error, 'danger'); return; }
    setDl(res.data);
  };

  const install = async () => {
    setInstalling(true);
    const res = await api<{ started: boolean; manual?: boolean; message?: string }>('/api/system/update/install', 'POST', {});
    setInstalling(false);
    if (!res.ok) { toast('启动安装失败', res.error, 'danger'); return; }
    if (res.data?.started) toast('安装程序已启动', res.data.message, 'success');
    else toast('请手动更新', res.data?.message, 'info');
  };

  const current = meta?.version || info?.current || '…';
  const downloading = dl?.status === 'downloading' || dl?.status === 'verifying';
  const downloaded = dl?.status === 'completed';

  return (
    <GlassPanel className="panel mo-settings-group mo-update-card">
      <div className="panel-head">
        <div>
          <div className="panel-title">软件更新</div>
          <div className="panel-sub">当前版本 v{current} · 从 GitHub Releases 检查最新版本</div>
        </div>
        <GButton type="button" className="btn btn-secondary btn-sm" disabled={checking} onClick={() => void check(true)}>
          {checking ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />} 检查更新
        </GButton>
      </div>

      {error && <div className="mo-error-box">{error}</div>}

      {!error && info && !info.has_update && (
        <div className="mo-update-latest">
          <CheckCircle2 size={16} /><span>已是最新版本（v{info.current}）</span>
          {info.latest && info.latest !== info.current ? <span className="text-dim"> · 最新发布 v{info.latest}</span> : null}
        </div>
      )}

      {!error && info && info.has_update && (
        <div className="mo-update-available">
          <div className="mo-update-headline">
            <span className="badge badge-info">发现新版本 v{info.latest}</span>
            {info.published_at && <span className="text-dim"> · {info.published_at.slice(0, 10)}</span>}
            {info.url && <a className="link-btn" href={info.url} target="_blank" rel="noreferrer">查看 Release</a>}
          </div>
          <pre className="mo-update-notes">{String(info.notes || '').slice(0, 2000)}</pre>

          {info.can_auto_install ? (
            <>
              <div className="mo-update-download">
                {!dl && (
                  <GButton type="button" className="btn btn-primary btn-sm" onClick={() => void startDownload()}>
                    <DownloadCloud size={14} /> 下载并安装更新（{info.installer ? mb(info.installer.size) : ''}）
                  </GButton>
                )}
                {downloading && (
                  <div className="mo-update-progress">
                    <div className="mo-meter"><i style={{ transform: 'scaleX(' + Math.max(0.01, Math.min(1, (dl?.percent || 0) / 100)) + ')' }} /></div>
                    <span className="text-dim">{dl?.message || '正在下载…'} {dl?.percent ? dl.percent + '%' : ''}</span>
                  </div>
                )}
                {dl?.status === 'failed' && (
                  <div className="mo-error-box">下载失败：{dl.error || '未知错误'} <GButton type="button" className="link-btn" onClick={() => void startDownload()}>重试</GButton></div>
                )}
                {downloaded && (
                  <div className="mo-update-downloaded">
                    <span className="mo-update-okline"><ShieldCheck size={15} /> 安装包已下载并校验（{dl?.sha256?.slice(0, 20)}…）</span>
                    <GButton type="button" className="btn btn-primary btn-sm" disabled={installing} onClick={() => void install()}>
                      {installing ? <LoaderCircle size={14} className="spin" /> : <DownloadCloud size={14} />} 运行安装程序
                    </GButton>
                  </div>
                )}
              </div>
              <p className="mo-field-hint">下载并校验完成后点「运行安装程序」会自动启动 Setup.exe（静默安装）。安装完成后请重新打开应用。</p>
            </>
          ) : (
            <div className="mo-update-manual">
              <p>当前运行环境（{info.platform || '非 Windows'}）不支持自动安装。请在宿主机更新：</p>
              <pre className="mono">docker compose pull &amp;&amp; docker compose up -d</pre>
              <p>或到 <a className="link-btn" href={info.url} target="_blank" rel="noreferrer">GitHub Release</a> 下载最新安装包。</p>
            </div>
          )}
        </div>
      )}
    </GlassPanel>
  );
}
