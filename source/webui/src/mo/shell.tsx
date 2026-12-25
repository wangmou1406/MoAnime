import { GButton, GInput, GlassPanel, LGModal } from '../components/glisse';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Check, ChevronRight, CircleAlert, Clapperboard, Command, Info, LoaderCircle, Menu, Moon, PanelLeftClose,
  PanelLeftOpen, Palette, Plus, Search, ShieldCheck, Sun, TriangleAlert, Wifi, WifiOff, X,
} from 'lucide-react';
import type { ColorMode, Density, Personalization, ThemeId } from '../types';
import { THEME_INFO, THEME_ORDER } from '../lib/personalization';
import { cn } from '../lib/format';
import { useDialogFocus, Modal } from '../components/Modal';
import { useMo } from './store';
import { NAV_GROUPS, NAV_ICONS, PAGE_META, PAGE_ORDER, type MoPage } from './navigation';

/* ───────────────────────────── Sidebar ───────────────────────────── */
interface SidebarProps {
  page: MoPage;
  navigate: (page: MoPage) => void;
  mobileOpen: boolean;
  onClose: () => void;
  personalization: Personalization;
  updatePersonalization: (patch: Partial<Personalization>) => void;
}

export function Sidebar({ page, navigate, mobileOpen, onClose, personalization, updatePersonalization }: SidebarProps) {
  const { meta, taskStats, sources, library, connected } = useMo();
  const dialogRef = useDialogFocus(mobileOpen, onClose, true);
  const collapsed = !personalization.showRail;
  const counts: Partial<Record<MoPage, string>> = {
    sources: String(sources.filter((s) => s.enabled).length) + '/' + sources.length,
    tasks: taskStats.running ? String(taskStats.running) : '',
    library: library ? String(library.items.length) : '',
  };
  const go = (id: MoPage) => { navigate(id); onClose(); };
  const dirName = (meta?.download_dir || '').split(/[\\/]/).filter(Boolean).pop() || '下载目录';

  return (
    <>
      {mobileOpen && <div className="app-nav-scrim" aria-hidden="true" onClick={onClose} />}
      <aside className={cn('app-sidebar', mobileOpen && 'is-mobile-open')} aria-label="侧边导航">
        <GlassPanel
          ref={dialogRef} className="app-sidebar-inner glisse-chrome" tabIndex={-1}
          role={mobileOpen ? 'dialog' : undefined} aria-modal={mobileOpen ? true : undefined} aria-label={mobileOpen ? '主导航' : undefined}
        >
          <div className="sidebar-top">
            <a className="sidebar-brand" href="#/overview" aria-label="动漫下载机 · 返回概览"
               onClick={(event) => { event.preventDefault(); go('overview'); }}>
              <span className="sidebar-brand-mark"><Clapperboard size={20} /></span>
              <span className="sidebar-brand-copy"><strong>动漫下载机</strong><small>MOANIME CONSOLE</small></span>
            </a>
            <GButton type="button" className="icon-btn sidebar-collapse"
              onClick={() => updatePersonalization({ showRail: !personalization.showRail })}
              aria-label={collapsed ? '展开侧栏' : '折叠侧栏'} title={collapsed ? '展开侧栏' : '折叠侧栏'}>
              {collapsed ? <PanelLeftOpen size={18} aria-hidden="true" /> : <PanelLeftClose size={18} aria-hidden="true" />}
            </GButton>
            <GButton type="button" className="icon-btn sidebar-mobile-close" onClick={onClose} aria-label="关闭主导航">
              <X size={19} aria-hidden="true" />
            </GButton>
          </div>

          <div className="sidebar-workspace" title={meta?.download_dir || ''}>
            <span className="sidebar-workspace-mark" aria-hidden="true">漫</span>
            <span className="sidebar-workspace-copy"><strong>{dirName}</strong><small>{meta ? 'v' + meta.version + ' · ' + meta.platform : '连接中…'}</small></span>
            <span className="sidebar-workspace-status" title={connected ? '实时连接正常' : '轮询模式'}>
              <span className={cn('status-dot', connected ? 'status-dot-good' : 'status-dot-warn')} aria-hidden="true" />
            </span>
          </div>

          <nav className="sidebar-nav" aria-label="主导航">
            {NAV_GROUPS.map((group) => (
              <div className="sidebar-group" key={group.label}>
                <span className="sidebar-group-label">{group.label}</span>
                {group.ids.map((id) => {
                  const Icon = NAV_ICONS[id];
                  const active = page === id;
                  return (
                    <GButton key={id} type="button" variant={active ? 'filled' : 'glass'} className={cn('sidebar-link', active && 'is-active')}
                       aria-current={active ? 'page' : undefined} title={PAGE_META[id].title}
                       onClick={() => go(id)}>
                      <Icon size={18} aria-hidden="true" />
                      <span className="sidebar-link-label">{PAGE_META[id].label}</span>
                      {counts[id] && <span className="sidebar-link-count">{counts[id]}</span>}
                    </GButton>
                  );
                })}
              </div>
            ))}
          </nav>

          <div className="sidebar-foot">
            <span className="sidebar-kbd-hint"><kbd className="kbd">Ctrl</kbd> <kbd className="kbd">K</kbd> 快速跳转</span>
            <span className="sidebar-version">{meta ? 'MoAnime ' + meta.version : ''}</span>
          </div>
        </GlassPanel>
      </aside>
    </>
  );
}

/* ───────────────────────────── Topbar ───────────────────────────── */
interface TopbarProps {
  page: MoPage;
  navigate: (page: MoPage) => void;
  onOpenNav: () => void;
  onOpenCommand: () => void;
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
  mode: ColorMode;
  setMode: (mode: ColorMode) => void;
  resolvedMode: 'light' | 'dark';
  density: Density;
  setDensity: (density: Density) => void;
}

export function Topbar({ page, navigate, onOpenNav, onOpenCommand, theme, setTheme, mode, setMode, resolvedMode, density, setDensity }: TopbarProps) {
  const { meta, connected, taskStats, refreshTasks, toast } = useMo();
  const [menu, setMenu] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return undefined;
    const onDown = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) setMenu(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(false); };
    document.addEventListener('mousedown', onDown); document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [menu]);

  return (
    <header className="app-topbar">
      <GlassPanel className="app-topbar-inner glisse-chrome">
        <GButton type="button" className="app-nav-toggle app-icon-btn" onClick={onOpenNav} aria-label="打开主导航"><Menu size={19} /></GButton>
        <nav className="app-breadcrumb" aria-label="面包屑">
          <span className="app-breadcrumb-workspace">动漫下载机</span>
          <ChevronRight size={13} aria-hidden="true" />
          <span className="app-breadcrumb-current">{PAGE_META[page].title}</span>
        </nav>
        <GButton type="button" className="app-search" onClick={onOpenCommand} aria-label="搜索页面与命令（Ctrl K）">
          <Search size={15} aria-hidden="true" /><span>搜索页面与命令…</span><kbd className="kbd">Ctrl K</kbd>
        </GButton>
        <div className="app-topbar-actions" ref={ref}>
          <span className="app-conn-badge" title={connected ? '实时连接正常' : '轮询模式'}>
            {connected ? <Wifi size={14} /> : <WifiOff size={14} />}
            <span className="conn-text">{connected ? '实时' : '轮询'}</span>
            {taskStats.running > 0 && <span className="conn-running">{taskStats.running} 下载中</span>}
          </span>
          <GButton type="button" className="app-icon-btn app-mode-toggle" onClick={() => setMode(resolvedMode === 'dark' ? 'light' : 'dark')}
                  aria-label={resolvedMode === 'dark' ? '切换为浅色外观' : '切换为深色外观'}>
            {resolvedMode === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </GButton>
          <GButton type="button" className="app-icon-btn" aria-label="主题与外观" title="主题与外观" onClick={() => setMenu((v) => !v)}>
            <Palette size={18} />
          </GButton>
          {menu && (
            <div className="app-popover app-appearance-popover" role="dialog" aria-label="主题与外观">
              <div className="app-popover-head"><strong>主题与外观</strong><span>当前：{THEME_INFO[theme].name}</span></div>
              <div className="app-theme-grid" role="group" aria-label="主题家族">
                {THEME_ORDER.map((id) => (
                  <GButton key={id} type="button" className={cn('app-theme-option', theme === id && 'is-active')}
                          aria-pressed={theme === id} onClick={() => setTheme(id)}>
                    <span className={'app-theme-swatch theme-' + id} aria-hidden="true" />
                    <span className="app-theme-copy"><strong>{THEME_INFO[id].short}</strong><small>{THEME_INFO[id].sub}</small></span>
                  </GButton>
                ))}
              </div>
              <div className="app-mode-row" role="group" aria-label="外观模式">
                {([['light', '浅色'], ['dark', '深色'], ['system', '跟随系统']] as Array<[ColorMode, string]>).map(([value, label]) => (
                  <GButton key={value} type="button" className={cn('app-mode-option', mode === value && 'is-active')} onClick={() => setMode(value)}>{label}</GButton>
                ))}
              </div>
              <div className="app-mode-row" role="group" aria-label="密度">
                {([['comfortable', '舒适'], ['compact', '紧凑']] as Array<[Density, string]>).map(([value, label]) => (
                  <GButton key={value} type="button" className={cn('app-mode-option', density === value && 'is-active')} onClick={() => setDensity(value)}>{label}</GButton>
                ))}
              </div>
              <GButton type="button" className="app-popover-link" onClick={() => { setMenu(false); navigate('settings'); }}>
                打开完整外观与个性化设置 <ChevronRight size={13} />
              </GButton>
            </div>
          )}
          <GButton type="button" className="app-icon-btn" title="刷新任务" aria-label="刷新任务" onClick={() => { void refreshTasks(); toast('任务已刷新', undefined, 'info'); }}>
            <LoaderCircle size={17} />
          </GButton>
          <span className="app-version-chip">{meta ? 'v' + meta.version : '—'}</span>
        </div>
      </GlassPanel>
    </header>
  );
}

/* ───────────────────────────── Workspace tabs ───────────────────────────── */
interface TabsProps {
  page: MoPage;
  tabs: MoPage[];
  onSelect: (page: MoPage) => void;
  onClose: (page: MoPage) => void;
  onCloseAll: () => void;
}

export function WorkspaceTabs({ page, tabs, onSelect, onClose, onCloseAll }: TabsProps) {
  return (
    <div className="workspace-tabs" role="navigation" aria-label="已打开的页面">
      <div className="workspace-tabs-strip">
        {tabs.map((id) => {
          const active = page === id;
          const Icon = NAV_ICONS[id];
          return (
            <GlassPanel key={id} className={cn('workspace-tab', active && 'is-active')}>
              <GButton type="button" className="workspace-tab-main" aria-current={active ? 'page' : undefined} onClick={() => onSelect(id)}>
                <Icon size={14} aria-hidden="true" /><span>{PAGE_META[id].label}</span>
              </GButton>
              {id !== 'overview' && (
                <GButton type="button" className="workspace-tab-close" aria-label={'关闭 ' + PAGE_META[id].label + ' 标签'} onClick={(event) => { event.stopPropagation(); onClose(id); }}>
                  <X size={12} />
                </GButton>
              )}
            </GlassPanel>
          );
        })}
        <GButton type="button" className="workspace-tabs-clear" onClick={onCloseAll} title="关闭全部已打开页面，回到概览">关闭全部</GButton>
      </div>
    </div>
  );
}

/* ───────────────────────────── Command palette ───────────────────────────── */
interface CommandItem { id: string; label: string; hint?: string; run: () => void; icon?: ReactNode }

export function CommandPalette({ open, onClose, navigate, onToggleTheme }: { open: boolean; onClose: () => void; navigate: (page: MoPage) => void; onToggleTheme: () => void }) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (open) { setQuery(''); setCursor(0); window.setTimeout(() => inputRef.current?.focus(), 30); } }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = PAGE_ORDER.map((id) => {
      const Icon = NAV_ICONS[id];
      return { id: 'page:' + id, label: '前往 · ' + PAGE_META[id].title, hint: PAGE_META[id].description, run: () => navigate(id), icon: <Icon size={16} /> };
    });
    list.push({ id: 'theme', label: '切换浅色 / 深色', hint: '外观', run: onToggleTheme, icon: <Sun size={16} /> });
    list.push({ id: 'hash-search', label: '检索新番 → 搜索页', hint: '检索', run: () => navigate('search'), icon: <Search size={16} /> });
    return list;
  }, [navigate, onToggleTheme]);

  const filtered = items.filter((item) => !query.trim() || (item.label + ' ' + (item.hint || '')).toLowerCase().includes(query.trim().toLowerCase()));

  const run = (item: CommandItem | undefined) => { if (!item) return; item.run(); onClose(); };

  return (
    <LGModal
      open={open}
      onOpenChange={(next: boolean) => { if (!next) onClose(); }}
      title="命令面板"
      closeButton={false}
      size="md"
      className="mo-command-gmodal"
    >
      <div className="mo-command">
        <div className="mo-command-search">
          <Search size={16} aria-hidden="true" />
          <GInput
            ref={inputRef} value={query} placeholder="输入页面或命令…" aria-label="命令搜索"
            onChange={(e) => { setQuery(e.target.value); setCursor(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(filtered.length - 1, c + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); run(filtered[cursor]); }
              else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
            }}
          />
          <GButton type="button" className="icon-btn" onClick={onClose} aria-label="关闭命令面板"><X size={16} /></GButton>
        </div>
        <div className="mo-command-list" role="listbox" aria-label="命令">
          {filtered.length === 0 && <div className="mo-command-empty">没有匹配的命令</div>}
          {filtered.map((item, i) => (
            <GButton key={item.id} type="button" role="option" aria-selected={i === cursor}
                    className={cn('mo-command-item', i === cursor && 'is-active')}
                    onMouseEnter={() => setCursor(i)} onClick={() => run(item)}>
              <span className="mo-command-icon">{item.icon}</span>
              <span className="mo-command-copy"><strong>{item.label}</strong><small>{item.hint}</small></span>
              <kbd className="kbd">↵</kbd>
            </GButton>
          ))}
        </div>
        <div className="mo-command-foot"><span>↑↓ 选择 · Enter 执行 · Esc 关闭</span><span>Ctrl K 随时呼出</span></div>
      </div>
    </LGModal>
  );
}

/* ───────────────────────────── Toasts ───────────────────────────── */
export function MoToasts() {
  const { toasts, dismissToast } = useMo();
  const icons: Record<string, ReactNode> = {
    success: <Check size={17} />, info: <Info size={17} />, warning: <TriangleAlert size={17} />, danger: <CircleAlert size={17} />,
  };
  return (
    <div className="toast-viewport" aria-live="polite" aria-atomic="false">
      {toasts.map((t) => (
        <GlassPanel key={t.id} className={'toast toast-' + t.tone} role="status">
          <span className="toast-icon" aria-hidden="true">{icons[t.tone] || <Info size={17} />}</span>
          <div className="toast-copy"><strong>{t.title}</strong>{t.description && <p>{t.description}</p>}</div>
          <GButton type="button" className="toast-close" onClick={() => dismissToast(t.id)} aria-label="关闭通知"><X size={15} /></GButton>
        </GlassPanel>
      ))}
    </div>
  );
}

/* ───────────────────────────── Confirm dialog ───────────────────────────── */
export function MoConfirm() {
  const { confirmState, resolveConfirm } = useMo();
  if (!confirmState) return null;
  return (
    <Modal open onClose={() => resolveConfirm(false)} title={confirmState.title}
           description={confirmState.description} size="sm"
           footer={
             <>
               <GButton type="button" className="btn btn-secondary btn-sm" onClick={() => resolveConfirm(false)}>取消</GButton>
               <GButton type="button" className={cn('btn btn-sm', confirmState.danger ? 'btn-danger' : 'btn-primary')} onClick={() => resolveConfirm(true)}>
                 {confirmState.confirmLabel || '确认'}
               </GButton>
             </>
           }>
      {confirmState.description && <p className="text-2">{confirmState.description}</p>}
    </Modal>
  );
}

/* ───────────────────────────── Disclaimer ───────────────────────────── */
export function DisclaimerModal() {
  const { disclaimer, acceptDisclaimer, toast } = useMo();
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!disclaimer || disclaimer.accepted) return null;
  const submit = async () => {
    setBusy(true);
    const ok = await acceptDisclaimer();
    setBusy(false);
    if (ok) toast('已同意免责声明', '开始使用动漫下载机', 'success');
    else toast('保存失败', '请重试', 'danger');
  };
  return (
    <Modal open onClose={() => undefined} hideClose size="lg" title={<span className="mo-disclaimer-title"><ShieldCheck size={20} /> 使用前请阅读</span>} busy>
      <div className="mo-disclaimer">
        <p className="mo-disclaimer-lead">
          本程序（动漫下载机 Anime Downloader）是<strong>本地运行的下载与整理工具</strong>，本身<strong>不提供、不存储、不分发任何视频内容</strong>。
        </p>
        <h4>1. 内容来源与版权</h4>
        <ul>
          <li>程序仅根据你自行配置或内置的<strong>第三方站点地址</strong>抓取公开页面上的播放地址，所有视频内容均由第三方站点提供，与本程序无关。</li>
          <li>请仅下载你<strong>有权访问</strong>的内容。影视作品的著作权归其权利人所有，下载、传播受版权保护的作品可能违反法律。</li>
          <li>请支持正版，建议在合法授权的平台上观看。</li>
        </ul>
        <h4>2. 使用责任</h4>
        <ul>
          <li>你需自行确保使用行为符合<strong>所在地法律法规</strong>，因使用本程序产生的一切后果由使用者自行承担。</li>
          <li>本程序按<strong>「现状」</strong>提供，不附带任何明示或暗示的担保；不对可用性、稳定性、下载内容的合法性作任何承诺。</li>
        </ul>
        <h4>3. 第三方站点</h4>
        <ul>
          <li>内置源只是<strong>示例配置</strong>，程序不对其内容、安全性、可用性负责。</li>
          <li>第三方站点可能出现广告、诱导链接或恶意内容，请自行甄别。</li>
          <li>若你是权利人并认为某配置侵犯了你的权益，请自行移除相应源。</li>
        </ul>
        <h4>4. 隐私</h4>
        <ul>
          <li>所有数据（配置、下载记录、日志）都保存在<strong>本机</strong>，程序不上传任何信息到作者服务器。</li>
          <li>联网请求只发往你配置的第三方站点。</li>
        </ul>
        <label className="mo-disclaimer-check">
          <GInput type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>我已阅读并同意上述条款，并承诺仅将本程序用于合法用途。</span>
        </label>
      </div>
      <div className="mo-disclaimer-actions">
        <GButton type="button" className="btn btn-primary btn-md" disabled={!agree || busy} onClick={submit}>
          {busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />} 同意并进入
        </GButton>
      </div>
    </Modal>
  );
}
