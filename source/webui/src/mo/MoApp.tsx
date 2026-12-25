import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMediaQuery } from '../lib/hooks';
import { useServerStateValue } from './serverState';
import type { ColorMode, Density, Personalization, ThemeId } from '../types';
import { DEFAULT_PERSONALIZATION, PERSONALIZATION_CSS_VARS, getPersonalizationVars } from '../lib/personalization';
import { cn } from '../lib/format';
import { MoProvider, useMo } from './store';
import { AudioProvider } from './Audio';
import { CommandPalette, DisclaimerModal, MoConfirm, MoToasts, Sidebar, Topbar, WorkspaceTabs } from './shell';
import { VideoPlayerHost } from './VideoPlayer';
import { PAGE_META, PAGE_ORDER, type MoPage } from './navigation';
import { OverviewPage } from './pages/OverviewPage';
import { SearchPage } from './pages/SearchPage';
import { SourcesPage } from './pages/SourcesPage';
import { TasksPage } from './pages/TasksPage';
import { LibraryPage } from './pages/LibraryPage';
import { MusicPage } from './pages/MusicPage';
import { SettingsPage } from './pages/SettingsPage';
import { LogsPage } from './pages/LogsPage';

const KNOWN = new Set<string>(PAGE_ORDER);
const EMPTY_PERSONALIZATION: Partial<Personalization> = {};
const DEFAULT_TABS: MoPage[] = ['overview'];

function parsePageFromHash(): MoPage {
  const raw = window.location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] || '';
  if (KNOWN.has(raw)) return raw as MoPage;
  return 'overview';
}

export default function MoApp() {
  // 主题 / 个性化 / 工作页签全部来自服务端状态（多端共享、实时同步）；localStorage 只做首屏缓存与旧数据迁移
  const [theme, setTheme] = useServerStateValue<ThemeId>('ui.theme', 'glass');
  const [mode, setMode] = useServerStateValue<ColorMode>('ui.mode', 'light');
  const [density, setDensity] = useServerStateValue<Density>('ui.density', 'comfortable');
  const [storedPersonalization, setStoredPersonalization] = useServerStateValue<Partial<Personalization>>('ui.personalization', EMPTY_PERSONALIZATION);
  const personalization = useMemo<Personalization>(() => ({ ...DEFAULT_PERSONALIZATION, ...storedPersonalization }), [storedPersonalization]);
  const [page, setPage] = useState<MoPage>(() => parsePageFromHash());
  const [storedTabs, setStoredTabs] = useServerStateValue<MoPage[]>('ui.tabs', DEFAULT_TABS);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)');
  const resolvedMode: 'light' | 'dark' = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode;

  const openTabs = useMemo<MoPage[]>(() => {
    const cleaned: MoPage[] = [];
    for (const raw of Array.isArray(storedTabs) ? storedTabs : []) {
      if (typeof raw === 'string' && KNOWN.has(raw) && !cleaned.includes(raw as MoPage)) cleaned.push(raw as MoPage);
    }
    if (!cleaned.includes('overview')) cleaned.unshift('overview');
    return cleaned.slice(-8);
  }, [storedTabs]);

  const navigate = useCallback((next: MoPage) => {
    const nextHash = '#/' + next;
    if (window.location.hash !== nextHash) window.history.replaceState(null, '', nextHash);
    setPage(next);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    if (!window.location.hash) window.history.replaceState(null, '', '#/overview');
    const onHash = () => { setPage(parsePageFromHash()); window.scrollTo({ top: 0, behavior: 'auto' }); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => { setMobileNavOpen(false); }, [page]);

  useEffect(() => {
    if (!openTabs.includes(page)) {
      setStoredTabs((previous) => {
        const base = Array.isArray(previous) ? previous.filter((id): id is MoPage => KNOWN.has(id)) : [];
        return Array.from(new Set<MoPage>(['overview', ...base, page])).slice(-8);
      });
    }
  }, [page, openTabs, setStoredTabs]);

  useEffect(() => { document.title = PAGE_META[page].title + ' · 动漫下载机'; }, [page]);

  /* ── 外观：主题 / 模式 / 密度 / 个性化 CSS vars ── */
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.mode = resolvedMode;
    root.dataset.modePref = mode;
    root.dataset.density = density;
    root.dataset.bg = personalization.background === 'custom' && !personalization.wallpaper ? 'theme' : personalization.background;
    root.dataset.font = personalization.fontStyle;
    root.dataset.motion = personalization.reduceMotion ? 'reduced' : 'system';
    root.dataset.accent = personalization.accent ? 'custom' : 'theme';
    // glisse 的暗/亮模式选择器是 [data-theme="light|dark"]；放到 body 上，原生 dialog 也能继承
    document.body.dataset.theme = resolvedMode;
    for (const prop of PERSONALIZATION_CSS_VARS) root.style.removeProperty(prop);
    const vars = getPersonalizationVars(theme, resolvedMode, personalization);
    for (const [prop, value] of Object.entries(vars)) root.style.setProperty(prop, value);
  }, [theme, mode, resolvedMode, density, personalization]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault(); setCommandOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const updatePersonalization = useCallback((patch: Partial<Personalization>) => {
    setStoredPersonalization((previous) => ({ ...previous, ...patch }));
  }, [setStoredPersonalization]);
  const replacePersonalization = useCallback((next: Partial<Personalization>) => {
    setStoredPersonalization({ ...DEFAULT_PERSONALIZATION, ...next });
  }, [setStoredPersonalization]);
  const resetPersonalization = useCallback(() => setStoredPersonalization({}), [setStoredPersonalization]);
  const resetAppearance = useCallback(() => {
    setTheme('glass'); setMode('light'); setDensity('comfortable'); resetPersonalization();
  }, [setTheme, setMode, setDensity, resetPersonalization]);

  const closeTab = useCallback((target: MoPage) => {
    const previous = openTabs;
    let next = previous.filter((id) => id !== target);
    if (next.length === 0) next = ['overview'];
    setStoredTabs(next);
    if (page === target) {
      const i = previous.indexOf(target);
      const candidate = previous[i + 1] ?? previous[i - 1] ?? 'overview';
      navigate(next.includes(candidate) ? candidate : 'overview');
    }
  }, [openTabs, page, navigate, setStoredTabs]);

  const closeAllTabs = useCallback(() => {
    setStoredTabs(['overview']);
    if (page !== 'overview') navigate('overview');
  }, [page, navigate, setStoredTabs]);

  const toggleMode = useCallback(() => setMode(resolvedMode === 'dark' ? 'light' : 'dark'), [resolvedMode, setMode]);

  const hasWallpaper = personalization.background === 'custom' && Boolean(personalization.wallpaper);

  return (
    <MoProvider>
      <AudioProvider>
        <AppInner
          page={page} navigate={navigate} openTabs={openTabs} closeTab={closeTab} closeAllTabs={closeAllTabs}
          theme={theme} setTheme={setTheme} mode={mode} setMode={setMode} resolvedMode={resolvedMode}
          density={density} setDensity={setDensity} personalization={personalization}
          updatePersonalization={updatePersonalization} replacePersonalization={replacePersonalization}
          resetAppearance={resetAppearance} mobileNavOpen={mobileNavOpen} setMobileNavOpen={setMobileNavOpen}
          commandOpen={commandOpen} setCommandOpen={setCommandOpen} hasWallpaper={hasWallpaper} toggleMode={toggleMode}
        />
      </AudioProvider>
    </MoProvider>
  );
}

interface InnerProps {
  page: MoPage; navigate: (p: MoPage) => void; openTabs: MoPage[]; closeTab: (p: MoPage) => void; closeAllTabs: () => void;
  theme: ThemeId; setTheme: (t: ThemeId) => void; mode: ColorMode; setMode: (m: ColorMode) => void; resolvedMode: 'light' | 'dark';
  density: Density; setDensity: (d: Density) => void; personalization: Personalization;
  updatePersonalization: (patch: Partial<Personalization>) => void;
  replacePersonalization: (next: Partial<Personalization>) => void; resetAppearance: () => void;
  mobileNavOpen: boolean; setMobileNavOpen: (v: boolean) => void;
  commandOpen: boolean; setCommandOpen: (v: boolean) => void;
  hasWallpaper: boolean; toggleMode: () => void;
}

function AppInner(p: InnerProps) {
  const { setActivePage, settings } = useMo();
  useEffect(() => { setActivePage(p.page); }, [p.page, setActivePage]);

  let content: React.ReactNode;
  if (p.page === 'search') content = <SearchPage />;
  else if (p.page === 'sources') content = <SourcesPage />;
  else if (p.page === 'tasks') content = <TasksPage />;
  else if (p.page === 'library') content = <LibraryPage />;
  else if (p.page === 'music') content = <MusicPage />;
  else if (p.page === 'settings') content = <SettingsPage personalization={p.personalization} updatePersonalization={p.updatePersonalization} replacePersonalization={p.replacePersonalization} resetAppearance={p.resetAppearance} theme={p.theme} setTheme={p.setTheme} mode={p.mode} setMode={p.setMode} density={p.density} setDensity={p.setDensity} />;
  else if (p.page === 'logs') content = <LogsPage />;
  else content = <OverviewPage />;

  return (
    <>
      {p.personalization.customCss.trim().length > 0 && <style id="ql-user-css">{p.personalization.customCss}</style>}
      <a className="skip-link" href="#main-content" onClick={(event) => { event.preventDefault(); document.getElementById('main-content')?.focus(); }}>跳到主要内容</a>
      <div className="app-shell koi-app">
        <div className={p.hasWallpaper ? 'ambient-bg has-wallpaper' : 'ambient-bg'} aria-hidden="true" data-glisse-backdrop="">
          {p.hasWallpaper && p.personalization.wallpaper && (
            <>
              <div className="wallpaper-layer" style={{ backgroundImage: 'url("' + p.personalization.wallpaper.replace(/"/g, '%22') + '")', filter: p.personalization.wallpaperBlur > 0 ? 'blur(' + p.personalization.wallpaperBlur + 'px)' : undefined, transform: p.personalization.wallpaperBlur > 0 ? 'scale(1.04)' : undefined }} />
              <div className="wallpaper-scrim" style={{ background: 'rgba(4, 12, 22, ' + p.personalization.wallpaperDim / 100 + ')' }} />
            </>
          )}
          <i className="ambient-orb orb-a" /><i className="ambient-orb orb-b" /><i className="ambient-orb orb-c" /><i className="ambient-orb orb-d" />
        </div>
        <div className={cn('app-frame', !p.personalization.showRail && 'is-collapsed')}>
          <Sidebar page={p.page} navigate={p.navigate} mobileOpen={p.mobileNavOpen} onClose={() => p.setMobileNavOpen(false)} personalization={p.personalization} updatePersonalization={p.updatePersonalization} />
          <div className="app-column">
            <div className="app-chrome">
              <Topbar page={p.page} navigate={p.navigate} onOpenNav={() => p.setMobileNavOpen(true)} onOpenCommand={() => p.setCommandOpen(true)} theme={p.theme} setTheme={p.setTheme} mode={p.mode} setMode={p.setMode} resolvedMode={p.resolvedMode} density={p.density} setDensity={p.setDensity} />
              <WorkspaceTabs page={p.page} tabs={p.openTabs} onSelect={p.navigate} onClose={p.closeTab} onCloseAll={p.closeAllTabs} />
            </div>
            <main id="main-content" className="page-content" tabIndex={-1}>
              <div className="page-transition" key={p.page}>{content}</div>
            </main>
            <footer className="app-footer">
              <span>MoAnime · 动漫下载机 · {settings.version || ''}</span>
              <span>界面基于 清岚 II v1.3.1 模板 · React 19 + Vite</span>
            </footer>
          </div>
        </div>
      </div>
      <MoToasts />
      <MoConfirm />
      <DisclaimerModal />
      <CommandPalette open={p.commandOpen} onClose={() => p.setCommandOpen(false)} navigate={p.navigate} onToggleTheme={p.toggleMode} />
      <VideoPlayerHost />
    </>
  );
}
