import { GButton, GInput, GSelect, GlassPanel, LGSwitch } from '../../components/glisse';
import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Check, DownloadCloud, FolderOpen, FolderPlus, FolderX, Globe2, HardDrive, Palette, Play, RefreshCw, RotateCcw, Save,
  SlidersHorizontal, Trash2, Wrench, X,
} from 'lucide-react';
import { PageHeader } from '../../components/PageHeader';
import { useMo } from '../store';
import { api } from '../api';
import type { FfmpegStatus, BrowserResolverStatus, NetworkStatus, Settings } from '../types';
import type { ColorMode, Density, Personalization, ThemeId } from '../../types';
import {
  ACCENT_SWATCHES, BACKGROUND_PRESETS, DEFAULT_PERSONALIZATION, PERSONALIZATION_MAX_CSS, THEME_INFO, THEME_ORDER,
  getThemeDefaults, sanitizePersonalization,
} from '../../lib/personalization';
import groups from '../settingGroups.json';
import { PathPicker } from '../PathPicker';
import { UpdatePanel } from '../UpdatePanel';
import { cn } from '../../lib/format';

interface FieldDef {
  key: string; label?: string; type?: string; span?: number; hint?: string; placeholder?: string;
  min?: number; max?: number; step?: number; unit?: string; options?: any[];
}
const GROUPS = groups as unknown as Array<{ title: string; fields: FieldDef[] }>;
const APPEARANCE_GROUP = GROUPS.find((g) => g.title.includes('外观'));
const OTHER_GROUPS = GROUPS.filter((g) => !g.title.includes('外观'));

function sizeText(n?: number) { const v = Number(n || 0); if (v >= 1024 ** 3) return (v / 1024 ** 3).toFixed(1) + ' GB'; if (v >= 1024 ** 2) return (v / 1024 ** 2).toFixed(0) + ' MB'; return (v / 1024).toFixed(0) + ' KB'; }

type Tab = 'general' | 'appearance' | 'system';

interface SetProps {
  personalization: Personalization;
  updatePersonalization: (patch: Partial<Personalization>) => void;
  replacePersonalization: (next: Partial<Personalization>) => void;
  resetAppearance: () => void;
  theme: ThemeId; setTheme: (t: ThemeId) => void;
  mode: ColorMode; setMode: (m: ColorMode) => void;
  density: Density; setDensity: (d: Density) => void;
}

export function SettingsPage(props: SetProps) {
  const { settings, settingsDefaults, schemes, meta, loadSettings, setSettings, toast, confirm, stats, ffmpegTick } = useMo();
  const [tab, setTab] = useState<Tab>('general');
  const [form, setForm] = useState<Settings>({});
  const [saving, setSaving] = useState(false);
  const [ffmpeg, setFfmpeg] = useState<FfmpegStatus | null>(null);
  const [resolver, setResolver] = useState<BrowserResolverStatus | null>(null);
  const [network, setNetwork] = useState<NetworkStatus | null>(null);
  const [busy, setBusy] = useState('');
  const [picker, setPicker] = useState<{ key: string; title: string } | null>(null);

  useEffect(() => { void loadSettings(); }, [loadSettings]);
  useEffect(() => { setForm({ ...settings }); }, [settings]);

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(settings), [form, settings]);

  useEffect(() => {
    void (async () => {
      const [f, r, n] = await Promise.all([api<FfmpegStatus>('/api/system/ffmpeg'), api<BrowserResolverStatus>('/api/system/browser-resolver'), api<NetworkStatus>('/api/system/network')]);
      if (f.ok && f.data) setFfmpeg(f.data);
      if (r.ok && r.data) setResolver(r.data);
      if (n.ok && n.data) setNetwork(n.data);
    })();
  }, [ffmpegTick, tab]);

  const setField = (key: string, value: unknown) => setForm((prev) => ({ ...prev, [key]: value }));
  const get = (key: string) => form[key];
  const excludeDirs: string[] = Array.isArray(form.exclude_dirs) ? form.exclude_dirs : [];
  const addExcludeDir = (dir: string) => {
    if (excludeDirs.some((x) => String(x).toLowerCase() === dir.toLowerCase())) { toast('这个文件夹已经在排除列表里了', undefined, 'info'); return; }
    setField('exclude_dirs', [...excludeDirs, dir]);
  };

  const save = async () => {
    if (!dirty) { toast('没有需要保存的修改', undefined, 'info'); return; }
    setSaving(true);
    const payload: Settings = { ...form };
    for (const k of Object.keys(payload)) if (k.startsWith('_') || k === 'disclaimer_accepted' || k === 'disclaimer_version') delete payload[k];
    const res = await api<{ settings: Settings }>('/api/settings', 'POST', payload);
    setSaving(false);
    if (!res.ok) { toast('保存设置失败', res.error, 'danger'); return; }
    if (res.data?.settings) setSettings(res.data.settings);
    toast('设置已保存', undefined, 'success');
  };

  const resetAll = async () => {
    const yes = await confirm({ title: '恢复所有设置为默认值？', description: '会重置下载位置、并发、命名、外观等全部服务端设置（不影响已下载文件）。', confirmLabel: '恢复默认', danger: true });
    if (!yes) return;
    const res = await api('/api/settings/reset', 'POST');
    if (!res.ok) { toast('恢复失败', res.error, 'danger'); return; }
    toast('已恢复默认设置'); await loadSettings();
  };

  const cleanTemp = async () => {
    const res = await api<any>('/api/settings/clean-temp', 'POST');
    if (!res.ok) { toast('清理失败', res.error, 'danger'); return; }
    toast('已清理临时分片', (res.data?.removed ?? 0) + ' 项 · 释放 ' + sizeText(res.data?.freed));
    await loadSettings();
  };
  const purgeTasks = async () => {
    const res = await api<any>('/api/settings/reset-tasks', 'POST');
    if (!res.ok) { toast('清理失败', res.error, 'danger'); return; }
    toast('已清理未完成任务记录', String(res.data?.removed ?? 0) + ' 条');
  };
  const factoryReset = async () => {
    const yes = await confirm({ title: '恢复出厂设置？', description: '将清空所有配置、动漫源与任务记录，并重新初始化。此操作不可恢复，请确认已备份重要数据。', confirmLabel: '恢复出厂（不可恢复）', danger: true });
    if (!yes) return;
    const res = await api('/api/settings/factory-reset', 'POST', { confirm: 'RESET' });
    if (!res.ok) { toast('恢复出厂失败', res.error, 'danger'); return; }
    toast('已恢复出厂设置'); await loadSettings();
  };

  const installFfmpeg = async () => {
    const yes = await confirm({ title: '下载安装 ffmpeg？', description: '将下载约 100 MB 的 ffmpeg 到 tools 目录，然后自动检测。', confirmLabel: '下载并安装' });
    if (!yes) return;
    const res = await api<any>('/api/system/ffmpeg/install', 'POST');
    if (!res.ok) { toast('安装失败', res.error, 'danger'); return; }
    toast('已开始安装 ffmpeg', res.data?.message);
  };
  const clearResolverCache = async () => {
    const res = await api<any>('/api/system/browser-resolver/clear-cache', 'POST');
    if (!res.ok) { toast('清空失败', res.error, 'danger'); return; }
    toast('已清空嗅探缓存', String(res.data?.cleared ?? 0) + ' 条');
  };

  const ffmpegInfo = ffmpeg?.available === true || ffmpeg?.available === 'true' as any;
  const net = network;
  const addresses: any[] = Array.isArray(net?.addresses) ? net!.addresses as any[] : [];

  const renderField = (field: FieldDef) => {
    const value = get(field.key);
    const id = 'set-' + field.key;
    const wide = (field.span || 6) >= 12;
    const span = wide ? 12 : Math.max(3, Math.min(12, Math.ceil((field.span || 6) / 3) * 3));
    const hint = field.hint ? <div className="mo-field-hint">{field.hint}</div> : null;
    const common = { id, value: value ?? '', onChange: (e: any) => setField(field.key, e.target.value) };

    let control: React.ReactNode;
    if (field.type === 'switch') {
      return (
        <div key={field.key} className={'mo-set-field mo-switch-field'} style={{ gridColumn: 'span ' + span }}>
          <LGSwitch id={id} checked={!!value} onCheckedChange={(checked) => setField(field.key, checked)} aria-label={field.label} />
          <span className="mo-set-switch-label">{field.label}</span>
          {hint}
        </div>
      );
    }
    if (field.type === 'scheme') {
      control = <GSelect id={id} className="select" value={String(value ?? '')} onChange={(e: any) => setField(field.key, e.target.value)}>{Object.entries(schemes).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</GSelect>;
    } else if (field.type === 'theme') {
      control = <GSelect id={id} className="select" value={value === 'dark' ? 'dark' : 'light'} onChange={(e: any) => setField(field.key, e.target.value)}><option value="light">亮色（默认）</option><option value="dark">暗色</option></GSelect>;
    } else if (field.type === 'color') {
      const text = String(value ?? '');
      const hex = /^#[0-9a-f]{6}$/i.test(text) ? text : '#2563eb';
      control = (
        <div className="mo-color-control">
          <GInput type="color" value={hex} onChange={(e: any) => setField(field.key, e.target.value)} aria-label={field.label + ' 取色'} />
          <GInput className="input" value={text} placeholder="留空跟随主题（#2563eb）" onChange={(e: any) => setField(field.key, e.target.value)} />
          <div className="mo-color-swatches">
            {(field.options || []).map((c: string) => <GButton key={c} type="button" className="mo-swatch" style={{ background: c }} onClick={() => setField(field.key, c)} title={c} aria-label={'用 ' + c} />)}
            <GButton type="button" className="mo-swatch none" onClick={() => setField(field.key, '')} title="清除，跟随主题" aria-label="清除">✕</GButton>
          </div>
        </div>
      );
    } else if (field.type === 'range') {
      const num = Number(value ?? field.min ?? 0);
      control = (
        <div className="mo-range-control">
          <GInput type="range" id={id} min={field.min ?? 0} max={field.max ?? 100} step={field.step ?? 1} value={Number.isFinite(num) ? num : 0} onChange={(e: any) => setField(field.key, Number(e.target.value))} />
          <span className="mono">{Number.isFinite(num) ? num : 0}{field.unit || ''}</span>
        </div>
      );
    } else if (field.type === 'select' || field.type === 'anim' || field.type === 'motion' || field.type === 'glass' || field.type === 'logLevel') {
      let opts: Array<[string, string]> = [];
      if (Array.isArray(field.options)) opts = field.options.map((o: any) => Array.isArray(o) ? [o[0], o[1]] : (o && typeof o === 'object' ? [o.value, o.label ?? o.value] : [o, o]));
      else if (field.type === 'anim') opts = [['full', '全部（推荐）'], ['subtle', '仅状态（少动效）'], ['off', '关闭（完全静止）']];
      else if (field.type === 'motion') opts = [['steady', '稳健（默认）'], ['apple', '苹果（弹簧回弹）']];
      else if (field.type === 'glass') opts = [['off', '关闭（纯色面板）'], ['soft', '标准（磨砂玻璃）'], ['strong', '强化（更透、模糊更重）'], ['liquid', '折射（边缘真实弯曲背景）']];
      else if (field.type === 'logLevel') opts = ['DEBUG', 'INFO', 'WARNING', 'ERROR'].map((x) => [x, x]);
      control = <GSelect id={id} className="select" value={String(value ?? '')} onChange={(e: any) => setField(field.key, e.target.value)}>{opts.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</GSelect>;
    } else if (field.type === 'number') {
      control = <GInput id={id} className="input" type="number" min={field.min} max={field.max} value={value ?? ''} onChange={(e: any) => setField(field.key, e.target.value === '' ? '' : Number(e.target.value))} />;
    } else if (field.type === 'palette') {
      control = <GInput id={id} className="input" value={String(value ?? '')} placeholder="配色方案名称（留空默认）" onChange={(e: any) => setField(field.key, e.target.value)} />;
    } else if (field.type === 'background') {
      control = <GInput id={id} className="input" value={String(value ?? '')} placeholder="http(s) 图片地址，或已上传文件名" onChange={(e: any) => setField(field.key, e.target.value)} />;
    } else if (field.type === 'folder') {
      control = (
        <div className="mo-folder-control">
          <GInput id={id} className="input mono" value={String(value ?? '')} placeholder={field.placeholder || ''} onChange={(e: any) => setField(field.key, e.target.value)} />
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => setPicker({ key: field.key, title: '选择路径 · ' + (field.label || field.key) })}>
            <FolderOpen size={14} /> 选择
          </GButton>
        </div>
      );
    } else {
      control = <GInput id={id} className="input" value={String(value ?? '')} placeholder={field.placeholder || ''} onChange={(e: any) => setField(field.key, e.target.value)} />;
    }
    return (
      <div key={field.key} className="mo-set-field" style={{ gridColumn: 'span ' + span }}>
        <label htmlFor={id} className="mo-set-label">{field.label}</label>
        {control}{hint}
      </div>
    );
  };

  return (
    <>
      <PageHeader kicker="系统" title="设置" description="下载位置、命名、并发与网络、外观个性化以及系统维护"
        actions={<>
          {dirty && <span className="badge badge-warn">有未保存修改</span>}
          <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void resetAll()}><RotateCcw size={15} /> 恢复默认</GButton>
          <GButton type="button" className="btn btn-primary btn-sm" disabled={!dirty || saving} onClick={() => void save()}><Save size={15} /> {saving ? '保存中…' : '保存设置'}</GButton>
        </>} />

      <nav className="mo-settings-tabs" role="tablist" aria-label="设置分区">
        {([['general', '常规设置', <SlidersHorizontal size={15} key="i1" />], ['appearance', '外观与个性化', <Palette size={15} key="i2" />], ['system', '系统与维护', <Wrench size={15} key="i3" />]] as Array<[Tab, string, React.ReactNode]>).map(([value, label, icon]) => (
          <GButton key={value} type="button" role="tab" aria-selected={tab === value} className={cn('mo-settings-tab', tab === value && 'is-active')} onClick={() => setTab(value)}>{icon}{label}</GButton>
        ))}
      </nav>

      {tab === 'general' && (
        <div className="mo-settings-groups">
          {OTHER_GROUPS.map((group) => (
            <GlassPanel className="panel mo-settings-group" key={group.title}>
              <div className="panel-head"><div className="panel-title">{group.title}</div></div>
              <div className="mo-settings-grid">{group.fields.map(renderField)}</div>
            </GlassPanel>
          ))}
          <GlassPanel className="panel mo-settings-group mo-exclude-card">
            <div className="panel-head">
              <div><div className="panel-title">排除文件夹</div><div className="panel-sub">这些目录不参与媒体库/音乐扫描、整理、去重，其中的文件受删除保护</div></div>
              <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => setPicker({ key: '__exclude__', title: '选择要排除的文件夹' })}>
                <FolderPlus size={14} /> 添加排除文件夹
              </GButton>
            </div>
            {excludeDirs.length === 0 ? <div className="mo-empty-line">还没有排除文件夹。</div> : (
              <div className="mo-exclude-list">
                {excludeDirs.map((dirPath, index) => (
                  <div key={dirPath + index} className="mo-exclude-row">
                    <FolderX size={15} />
                    <code>{dirPath}</code>
                    <GButton type="button" className="icon-btn is-danger" aria-label={'移除排除 ' + dirPath}
                            onClick={() => setField('exclude_dirs', excludeDirs.filter((_, i) => i !== index))}><X size={15} /></GButton>
                  </div>
                ))}
              </div>
            )}
            <p className="mo-field-hint">添加后记得点右上角「保存设置」。</p>
          </GlassPanel>
        </div>
      )}

      {tab === 'appearance' && (
        <>
          <GlassPanel className="panel mo-personalization">
            <div className="panel-head"><div><div className="panel-title">清岚界面 · 主题与个性化</div><div className="panel-sub">这些外观设置保存在服务端，多设备共享并实时同步</div></div>
              <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => props.resetAppearance()}>恢复默认外观</GButton></div>

            <div className="mo-pers-section">
              <h4>主题家族</h4>
              <div className="mo-theme-options">
                {THEME_ORDER.map((id) => (
                  <GButton key={id} type="button" className={cn('mo-theme-card', props.theme === id && 'is-active')} onClick={() => props.setTheme(id)} aria-pressed={props.theme === id}>
                    <span className={'app-theme-swatch theme-' + id} aria-hidden="true" />
                    <strong>{THEME_INFO[id].name}</strong><small>{THEME_INFO[id].sub}</small>
                  </GButton>
                ))}
              </div>
            </div>

            <div className="mo-pers-grid">
              <div className="mo-pers-section">
                <h4>明暗模式</h4>
                <div className="mo-pill-row">{(['light', 'dark', 'system'] as ColorMode[]).map((m) => <GButton key={m} type="button" className={cn('mo-filter-pill', props.mode === m && 'is-active')} onClick={() => props.setMode(m)}>{{ light: '浅色', dark: '深色', system: '跟随系统' }[m]}</GButton>)}</div>
              </div>
              <div className="mo-pers-section">
                <h4>密度</h4>
                <div className="mo-pill-row">{(['comfortable', 'compact'] as Density[]).map((d) => <GButton key={d} type="button" className={cn('mo-filter-pill', props.density === d && 'is-active')} onClick={() => props.setDensity(d)}>{d === 'comfortable' ? '舒适' : '紧凑'}</GButton>)}</div>
              </div>
              <div className="mo-pers-section">
                <h4>强调色</h4>
                <div className="mo-accent-row">
                  {ACCENT_SWATCHES.map((s) => (
                    <GButton key={s.name} type="button" className={cn('mo-accent-dot', (props.personalization.accent || null) === s.value && 'is-active')} title={s.name} style={{ background: s.value || 'var(--accent)' }} onClick={() => props.updatePersonalization({ accent: s.value })} aria-label={s.name} />
                  ))}
                  <GInput type="color" aria-label="自定义强调色" value={/^#[0-9a-f]{6}$/i.test(props.personalization.accent || '') ? props.personalization.accent! : '#126bdc'} onChange={(e: any) => props.updatePersonalization({ accent: e.target.value })} />
                </div>
              </div>
              <div className="mo-pers-section">
                <h4>动效</h4>
                <label className="mo-check-chip"><GInput type="checkbox" checked={props.personalization.reduceMotion} onChange={(e: any) => props.updatePersonalization({ reduceMotion: e.target.checked })} /><span>减弱动效（全部动画停止）</span></label>
              </div>
              <div className="mo-pers-section">
                <h4>侧栏</h4>
                <label className="mo-check-chip"><GInput type="checkbox" checked={props.personalization.showRail} onChange={(e: any) => props.updatePersonalization({ showRail: e.target.checked })} /><span>展开侧栏导航</span></label>
              </div>
            </div>

            <div className="mo-pers-section">
              <h4>背景</h4>
              <div className="mo-pill-row">
                {BACKGROUND_PRESETS.map((preset: any) => (
                  <GButton key={preset.value ?? preset.id ?? preset.key} type="button" className={cn('mo-filter-pill', props.personalization.background === (preset.value ?? preset.id ?? preset.key) && 'is-active')} onClick={() => props.updatePersonalization({ background: (preset.value ?? preset.id ?? preset.key) })}>{preset.label ?? preset.name ?? preset.value}</GButton>
                ))}
              </div>
              <label className="mo-set-label" htmlFor="mo-wallpaper">自定义壁纸地址（可选）</label>
              <GInput id="mo-wallpaper" className="input" value={props.personalization.wallpaper || ''} placeholder="https://… 图片地址" onChange={(e: any) => props.updatePersonalization({ wallpaper: e.target.value.trim() || null, background: e.target.value.trim() ? 'custom' : props.personalization.background })} />
              <div className="mo-range-control"><span>壁纸模糊</span><GInput type="range" min={0} max={40} value={props.personalization.wallpaperBlur} onChange={(e: any) => props.updatePersonalization({ wallpaperBlur: Number(e.target.value) })} /><span>{props.personalization.wallpaperBlur}px</span></div>
            </div>

            <div className="mo-pers-grid">
              {([
                ['面板不透明度', 'panelOpacity', 0.2, 0.98, 0.01],
                ['面板圆角', 'panelRadius', 0, 32, 1],
                ['面板模糊', 'panelBlur', 0, 60, 1],
                ['内容宽度', 'pageWidth', 1100, 1800, 20],
              ] as Array<[string, 'panelOpacity' | 'panelRadius' | 'panelBlur' | 'pageWidth', number, number, number]>).map(([label, key, min, max, step]) => (
                <div className="mo-pers-section" key={key}>
                  <h4>{label}</h4>
                  <div className="mo-range-control">
                    <GInput type="range" min={min} max={max} step={step} value={Number(props.personalization[key] ?? getThemeDefaults(props.theme, document.documentElement.dataset.mode === 'dark' ? 'dark' : 'light')[key === 'pageWidth' ? 'pageWidth' : key])} onChange={(e: any) => props.updatePersonalization({ [key]: Number(e.target.value) } as Partial<Personalization>)} />
                    <span className="mono">{String(props.personalization[key] ?? '自动')}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="mo-pers-section">
              <h4>自定义 CSS</h4>
              <textarea className="textarea mono" rows={4} maxLength={PERSONALIZATION_MAX_CSS} value={props.personalization.customCss} placeholder=".page-head { … }" onChange={(e: any) => props.updatePersonalization({ customCss: e.target.value })} />
              <div className="mo-field-hint">最多 {PERSONALIZATION_MAX_CSS} 字符，只作用于当前浏览器。</div>
            </div>
          </GlassPanel>

          {APPEARANCE_GROUP && (
            <details className="panel mo-legacy-appearance">
              <summary><strong>服务端外观设置（旧版兼容）</strong><span className="text-dim"> · {APPEARANCE_GROUP.fields.length} 项，仍可读写 settings.json</span></summary>
              <div className="mo-settings-grid">{APPEARANCE_GROUP.fields.map(renderField)}</div>
            </details>
          )}
        </>
      )}

      {tab === 'system' && (
        <div className="mo-settings-groups">
          <UpdatePanel />
          <GlassPanel className="panel mo-settings-group">
            <div className="panel-head"><div><div className="panel-title">运行状态</div><div className="panel-sub">本机 v{meta?.version || ''} · Python {meta?.python || ''} · {meta?.platform || ''}</div></div></div>
            <div className="mo-sys-grid">
              <div><span className="text-dim"><HardDrive size={14} /> 磁盘</span><strong>{sizeText(stats?.disk?.used)} / {sizeText(stats?.disk?.total)}</strong></div>
              <div><span className="text-dim">运行时长</span><strong>{Math.floor(Number(stats?.uptime || 0) / 60)} 分钟</strong></div>
              <div><span className="text-dim">下载目录</span><span className="mono">{stats?.download_dir || ''}</span></div>
              <div><span className="text-dim">数据目录</span><span className="mono">{meta?.data_dir || ''}</span></div>
            </div>
          </GlassPanel>

          <GlassPanel className="panel mo-settings-group">
            <div className="panel-head"><div><div className="panel-title">远程访问 · 其它电脑上看同一个库</div><div className="panel-sub">源、任务、下载历史都存在运行服务的这台机器上</div></div><span className={'badge ' + (net?.lan_enabled ? 'badge-good' : 'badge-neutral')}>{net?.lan_enabled ? '已开放局域网' : '仅本机'}</span></div>
            <div className="mo-sys-info">
              <div>本机地址：<code>{net?.local_url || '—'}</code></div>
              {net?.lan_enabled && addresses.length > 0 && addresses.map((a, i) => <div key={i}>局域网地址：<code>{typeof a === 'string' ? a : (a.url || a.address || '')}</code></div>)}
              {net?.lan_enabled && net?.token_enabled === false && <div className="mo-warn-line"><AlertTriangle size={14} /> 没有设置访问令牌 —— 同一网络里的任何设备都能打开并操作。</div>}
            </div>
            <div className="mo-toolbar-row">
              <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => { setField('web_host', '0.0.0.0'); toast('已把监听地址设为 0.0.0.0', '保存设置并重启服务后生效', 'info'); }}><Globe2 size={14} /> 允许局域网访问</GButton>
              <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => { setField('web_host', '127.0.0.1'); toast('已把监听地址设为 127.0.0.1', '保存设置并重启服务后生效', 'info'); }}>仅本机</GButton>
              <span className="text-dim">修改后需点击「保存设置」并重启服务生效。</span>
            </div>
          </GlassPanel>

          <GlassPanel className="panel mo-settings-group">
            <div className="panel-head"><div><div className="panel-title">外部依赖 · ffmpeg</div><div className="panel-sub">HLS 分片转封装 mp4 所需</div></div><span className={'badge ' + (ffmpegInfo ? 'badge-good' : 'badge-warn')}>{ffmpegInfo ? '可用' : '未就绪'}</span></div>
            <p className="text-dim">ffmpeg 用于把 HLS 分片转封装为标准 mp4；缺失时会把分片拼接为 .ts。路径：<span className="mono">{ffmpeg?.path || '—'}</span></p>
            <div className="mo-toolbar-row">
              <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void installFfmpeg()}><DownloadCloud size={14} /> 一键下载安装</GButton>
              <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => setTab('system')}><RefreshCw size={14} /> 重新检测</GButton>
              {ffmpeg?.job?.message && <span className="text-dim">{ffmpeg.job.message}</span>}
            </div>
          </GlassPanel>

          <GlassPanel className="panel mo-settings-group">
            <div className="panel-head"><div><div className="panel-title">浏览器取流 · 播放器嗅探</div><div className="panel-sub">用无头浏览器执行站点 JS 并截获真实 m3u8 / mp4</div></div><span className={'badge ' + (resolver?.usable ? 'badge-good' : 'badge-warn')}>{resolver?.usable ? '就绪' : '不可用'}</span></div>
            <p className="text-dim">需要 Node.js + Chromium 内核（可用已装的 Edge/Chrome）。{resolver?.reason ? ' 原因：' + resolver.reason : ''}</p>
            <div className="mo-sys-info">
              <div>浏览器：<span className="mono">{resolver?.browser || '未检测到'}</span></div>
              <div>Node：<span className="mono">{resolver?.node || '未检测到'}</span></div>
              <div>嗅探缓存：{resolver?.cache ?? 0} 条</div>
            </div>
            <div className="mo-toolbar-row">
              <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void clearResolverCache()}>清空嗅探缓存</GButton>
              <GButton type="button" className="btn btn-secondary btn-sm" onClick={async () => { const r = await api<BrowserResolverStatus>('/api/system/browser-resolver'); if (r.ok && r.data) { setResolver(r.data); toast(r.data.usable ? '浏览器取流就绪' : '不可用：' + (r.data.reason || ''), undefined, r.data.usable ? 'success' : 'warning'); } }}><RefreshCw size={14} /> 重新检测</GButton>
            </div>
          </GlassPanel>

          <GlassPanel className="panel mo-settings-group">
            <div className="panel-head"><div><div className="panel-title">维护</div><div className="panel-sub">清理与重置操作</div></div></div>
            <div className="mo-toolbar-row">
              <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void cleanTemp()}><Trash2 size={14} /> 清理临时分片</GButton>
              <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => void purgeTasks()}><Trash2 size={14} /> 清理未完成任务记录</GButton>
              <a className="btn btn-secondary btn-sm" href="/api/sources/export?download=1&include_builtin=1"><FolderOpen size={14} /> 导出全部源配置</a>
              <GButton type="button" className="btn btn-danger btn-sm" onClick={() => void factoryReset()}><AlertTriangle size={14} /> 恢复出厂设置</GButton>
            </div>
            <p className="text-dim">恢复出厂会清空所有配置、源和任务记录，请谨慎操作。</p>
          </GlassPanel>
        </div>
      )}

      {picker && (
        <PathPicker
          title={picker.title}
          initialPath={picker.key === '__exclude__' ? '' : String(form[picker.key] || '')}
          shortcuts={[
            { label: '下载目录', path: String(form.download_dir || '') },
            { label: '数据目录', path: String(meta?.data_dir || '') },
            { label: '程序目录', path: String(meta?.root_dir || '') },
          ].filter((x) => x.path)}
          onClose={() => setPicker(null)}
          onConfirm={(path) => {
            if (picker.key === '__exclude__') addExcludeDir(path);
            else setField(picker.key, path);
            setPicker(null);
          }}
        />
      )}
    </>
  );
}
