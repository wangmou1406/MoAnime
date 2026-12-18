import type { BackgroundPreset, ColorMode, Density, FontStyle, Personalization, ThemeId } from '../types';

export const PERSONALIZATION_STORAGE_KEY = 'ql.v1.personalization';
export const PERSONALIZATION_MAX_CSS = 16000;

export const DEFAULT_PERSONALIZATION: Personalization = {
  accent: null,
  pageWidth: null,
  panelOpacity: null,
  panelBlur: null,
  panelSaturate: null,
  panelRadius: null,
  fontStyle: 'theme',
  background: 'theme',
  wallpaper: null,
  wallpaperDim: 42,
  wallpaperBlur: 0,
  reduceMotion: false,
  showRail: true,
  customCss: '',
};

export const THEME_ORDER: ThemeId[] = ['glass', 'mica', 'classic'];

export interface ThemeInfo {
  short: string;
  name: string;
  sub: string;
  blurb: string;
  tags: string[];
}

export const THEME_INFO: Record<ThemeId, ThemeInfo> = {
  glass: { short: '玻璃', name: '苹果液态玻璃', sub: 'Liquid Glass', blurb: '更通透的层叠材质与柔和折射。', tags: ['折射高光', '柔和圆角', '通透层叠'] },
  mica: { short: '云母', name: 'Microsoft 云母', sub: 'Mica · Fluent', blurb: '更克制的 Fluent 表面与清晰边界。', tags: ['桌面色调', '清晰边界', '紧凑比例'] },
  classic: { short: 'PCL', name: 'PCL', sub: 'PCL CE · Lavender', blurb: '蓝紫色调、淡紫背景与扁平卡片。', tags: ['淡紫画布', '扁平卡片', '紧凑标签'] },
};

export function nextTheme(theme: ThemeId): ThemeId {
  const index = THEME_ORDER.indexOf(theme);
  return THEME_ORDER[(index + 1) % THEME_ORDER.length];
}

export interface ThemeDefaults {
  accent: string;
  pageWidth: number;
  panelOpacity: number;
  panelBlur: number;
  panelSaturate: number;
  panelRadius: number;
}

export const THEME_DEFAULTS: Record<ThemeId, { light: ThemeDefaults; dark: ThemeDefaults }> = {
  glass: {
    light: { accent: '#126bdc', pageWidth: 1480, panelOpacity: 0.52, panelBlur: 28, panelSaturate: 1.75, panelRadius: 24 },
    dark: { accent: '#67b7ff', pageWidth: 1480, panelOpacity: 0.55, panelBlur: 28, panelSaturate: 1.75, panelRadius: 24 },
  },
  mica: {
    light: { accent: '#146bc7', pageWidth: 1480, panelOpacity: 0.79, panelBlur: 34, panelSaturate: 1.22, panelRadius: 10 },
    dark: { accent: '#66b5ff', pageWidth: 1480, panelOpacity: 0.8, panelBlur: 34, panelSaturate: 1.22, panelRadius: 10 },
  },
  classic: {
    light: { accent: '#4d5ab5', pageWidth: 1480, panelOpacity: 0.9, panelBlur: 18, panelSaturate: 1.06, panelRadius: 7 },
    dark: { accent: '#9eabff', pageWidth: 1480, panelOpacity: 0.85, panelBlur: 18, panelSaturate: 1.06, panelRadius: 7 },
  },
};

export function getThemeDefaults(theme: ThemeId, mode: 'light' | 'dark'): ThemeDefaults {
  return THEME_DEFAULTS[theme][mode];
}

export interface BackgroundPresetInfo {
  id: BackgroundPreset;
  name: string;
  description: string;
  swatch: string;
}

export const BACKGROUND_PRESETS: BackgroundPresetInfo[] = [
  { id: 'theme', name: '跟随主题', description: '由当前主题家族决定氛围。', swatch: 'linear-gradient(135deg,#d9eafa,#e7f4ff 55%,#c7e2f4)' },
  { id: 'aurora', name: '极光', description: '青绿与冷蓝的光带交织。', swatch: 'linear-gradient(135deg,#c6f1ea,#d9f2ff 52%,#cfd8ff)' },
  { id: 'dawn', name: '晨曦', description: '暖橙、纸白与清晨天空。', swatch: 'linear-gradient(135deg,#ffe4cf,#fff3e6 48%,#d6e9ff)' },
  { id: 'dusk', name: '暮色', description: '紫霞与最后一缕暖光。', swatch: 'linear-gradient(135deg,#d4d2ff,#f4dff0 55%,#ffd8bd)' },
  { id: 'minimal', name: '静白', description: '接近纯色的安静工作底面。', swatch: 'linear-gradient(135deg,#f4f6fa,#e7edf5)' },
  { id: 'custom', name: '自定义壁纸', description: '上传图片，仅保存在本机浏览器。', swatch: 'linear-gradient(135deg,#223047,#4a5976)' },
];

export const ACCENT_SWATCHES: Array<{ name: string; value: string | null }> = [
  { name: '跟随主题', value: null },
  { name: '清岚蓝', value: '#126bdc' },
  { name: '紫蓝', value: '#5665c4' },
  { name: '青碧', value: '#0c8f8f' },
  { name: '琥珀', value: '#a55a12' },
  { name: '玫瑰', value: '#c33f63' },
  { name: '翡翠', value: '#137a58' },
  { name: '石墨', value: '#4b5563' },
];

export const FONT_STYLE_INFO: Array<{ value: FontStyle; label: string }> = [
  { value: 'theme', label: '主题默认' },
  { value: 'serif', label: '衬线 · 手记' },
  { value: 'mono', label: '等宽 · 极客' },
];

export const FONT_STACKS: Record<Exclude<FontStyle, 'theme'>, { ui: string; display: string }> = {
  serif: {
    ui: '"Noto Serif SC", "Songti SC", "STSong", "SimSun", "Times New Roman", serif',
    display: '"Noto Serif SC", "Songti SC", "STSong", "SimSun", "Times New Roman", serif',
  },
  mono: {
    ui: '"Cascadia Code", "SFMono-Regular", "Consolas", "Noto Sans Mono CJK SC", "Microsoft YaHei UI", monospace',
    display: '"Cascadia Code", "SFMono-Regular", "Consolas", "Noto Sans Mono CJK SC", "Microsoft YaHei UI", monospace',
  },
};

/* ── Colour helpers ─────────────────────────────────────────────────── */
export type RGB = [number, number, number];

export function normalizeHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let text = value.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(text)) text = text.split('').map((char) => char + char).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(text)) return null;
  return '#' + text.toLowerCase();
}

export function hexToRgb(hex: string): RGB {
  const normalized = normalizeHex(hex) ?? '#126bdc';
  return [parseInt(normalized.slice(1, 3), 16), parseInt(normalized.slice(3, 5), 16), parseInt(normalized.slice(5, 7), 16)];
}

export function rgbToHex([r, g, b]: RGB): string {
  const to = (value: number) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
  return '#' + to(r) + to(g) + to(b);
}

function rgbToHsl([r, g, b]: RGB): [number, number, number] {
  const rn = r / 255; const gn = g / 255; const bn = b / 255;
  const max = Math.max(rn, gn, bn); const min = Math.min(rn, gn, bn); const delta = max - min;
  let hue = 0;
  if (delta !== 0) {
    if (max === rn) hue = ((gn - bn) / delta) % 6;
    else if (max === gn) hue = (bn - rn) / delta + 2;
    else hue = (rn - gn) / delta + 4;
    hue *= 60; if (hue < 0) hue += 360;
  }
  const light = (max + min) / 2;
  const sat = delta === 0 ? 0 : delta / (1 - Math.abs(2 * light - 1));
  return [hue, sat, light];
}

function hslToRgb([h, s, l]: [number, number, number]): RGB {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let [r, g, b] = [0, 0, 0];
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

function linearChannel(value: number): number {
  const channel = value / 255;
  return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
}

export function luminance(rgb: RGB): number {
  return 0.2126 * linearChannel(rgb[0]) + 0.7152 * linearChannel(rgb[1]) + 0.0722 * linearChannel(rgb[2]);
}

export function contrastRatio(a: RGB, b: RGB): number {
  const la = luminance(a); const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function rgba(rgb: RGB, alpha: number): string {
  return 'rgba(' + Math.round(rgb[0]) + ', ' + Math.round(rgb[1]) + ', ' + Math.round(rgb[2]) + ', ' + alpha + ')';
}

export interface AccentPalette {
  accent: string;
  accentStrong: string;
  accentSoft: string;
  accentSofter: string;
  accentContrast: string;
  focus: string;
  selectionBg: string;
  chartLine: string;
}

/**
 * Derive a complete, readable accent palette from one hex colour.
 * Mirrors PCL CE's "one base hue → many derived tones" idea, with a simpler
 * WCAG-safe lightness correction so any user-picked accent stays readable.
 */
export function deriveAccent(hex: string, mode: 'light' | 'dark'): AccentPalette {
  const safe = normalizeHex(hex) ?? (mode === 'dark' ? '#67b7ff' : '#126bdc');
  const target: RGB = mode === 'light' ? [255, 255, 255] : [11, 21, 35];
  let rgb = hexToRgb(safe);
  let [h, s, l] = rgbToHsl(rgb);
  for (let step = 0; step < 70 && contrastRatio(rgb, target) < 4.5; step += 1) {
    l = Math.max(0.04, Math.min(0.96, l + (mode === 'light' ? -0.02 : 0.02)));
    rgb = hslToRgb([h, s, l]);
  }
  if (contrastRatio(rgb, target) < 4.5) {
    rgb = mode === 'light' ? hexToRgb('#1a4d8e') : hexToRgb('#a7c9ff');
    [h, s, l] = rgbToHsl(rgb);
  }
  const accent = rgbToHex(rgb);
  const strongL = mode === 'light' ? Math.max(0.12, l - 0.065) : Math.min(0.94, l + 0.06);
  const strong = rgbToHex(hslToRgb([h, s, strongL]));
  const onAccent = contrastRatio(rgb, [255, 255, 255]) >= contrastRatio(rgb, [5, 14, 26]) ? '#ffffff' : '#06131f';
  return {
    accent,
    accentStrong: strong,
    accentSoft: rgba(rgb, mode === 'light' ? 0.11 : 0.17),
    accentSofter: rgba(rgb, mode === 'light' ? 0.06 : 0.09),
    accentContrast: onAccent,
    focus: accent,
    selectionBg: rgba(rgb, mode === 'light' ? 0.18 : 0.28),
    chartLine: accent,
  };
}

export const ACCENT_CSS_VARS: Array<keyof AccentPalette> = [
  'accent', 'accentStrong', 'accentSoft', 'accentSofter', 'accentContrast', 'focus', 'selectionBg', 'chartLine',
];

/** All custom properties that a personalization effect may set. Clear this list before applying a fresh set. */
export const PERSONALIZATION_CSS_VARS = [
  '--accent', '--accent-strong', '--accent-soft', '--accent-softer', '--accent-contrast', '--focus', '--selection-bg', '--chart-line',
  '--page-max', '--panel', '--panel-2', '--panel-3', '--panel-blur', '--panel-saturate', '--radius-panel',
];

function surfaceBase(theme: ThemeId, mode: 'light' | 'dark'): RGB {
  if (theme === 'classic') return mode === 'dark' ? [25, 29, 54] : [255, 255, 255];
  if (theme === 'mica') return mode === 'dark' ? [27, 39, 57] : [250, 252, 255];
  return mode === 'dark' ? [17, 37, 55] : [255, 255, 255];
}

/** Build only the CSS variable overrides that the user has explicitly chosen. */
export function getPersonalizationVars(theme: ThemeId, mode: 'light' | 'dark', p: Personalization): Record<string, string> {
  const vars: Record<string, string> = {};
  if (p.accent) {
    const palette = deriveAccent(p.accent, mode);
    vars['--accent'] = palette.accent;
    vars['--accent-strong'] = palette.accentStrong;
    vars['--accent-soft'] = palette.accentSoft;
    vars['--accent-softer'] = palette.accentSofter;
    vars['--accent-contrast'] = palette.accentContrast;
    vars['--focus'] = palette.focus;
    vars['--selection-bg'] = palette.selectionBg;
    vars['--chart-line'] = palette.chartLine;
  }
  if (p.pageWidth !== null) vars['--page-max'] = p.pageWidth + 'px';
  if (p.panelOpacity !== null) {
    const base = surfaceBase(theme, mode);
    vars['--panel'] = rgba(base, p.panelOpacity);
    vars['--panel-2'] = rgba(base, Math.max(0.14, p.panelOpacity * 0.58));
    vars['--panel-3'] = rgba(base, Math.min(0.98, p.panelOpacity + 0.22));
  }
  if (p.panelBlur !== null) vars['--panel-blur'] = p.panelBlur + 'px';
  if (p.panelSaturate !== null) vars['--panel-saturate'] = String(p.panelSaturate);
  if (p.panelRadius !== null) vars['--radius-panel'] = p.panelRadius + 'px';
  return vars;
}

/* ── Sanitising stored / imported settings ──────────────────────────── */
const BACKGROUNDS: BackgroundPreset[] = ['theme', 'aurora', 'dawn', 'dusk', 'minimal', 'custom'];
const FONTS: FontStyle[] = ['theme', 'serif', 'mono'];

function clampNumber(value: unknown, min: number, max: number, integer = false): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const bounded = Math.max(min, Math.min(max, value));
  return integer ? Math.round(bounded) : Math.round(bounded * 1000) / 1000;
}

export function sanitizePersonalization(raw: unknown): Partial<Personalization> {
  if (!raw || typeof raw !== 'object') return {};
  const data = raw as Record<string, unknown>;
  const out: Partial<Personalization> = {};
  if ('accent' in data) {
    if (data.accent === null) out.accent = null;
    else { const hex = normalizeHex(data.accent); if (hex) out.accent = hex; }
  }
  const ranges: Array<[keyof Personalization, number, number, boolean]> = [
    ['pageWidth', 1120, 1760, true], ['panelOpacity', 0.25, 0.96, false], ['panelBlur', 0, 48, false],
    ['panelSaturate', 1, 2.4, false], ['panelRadius', 0, 32, true], ['wallpaperDim', 0, 80, true], ['wallpaperBlur', 0, 24, true],
  ];
  for (const [key, min, max, integer] of ranges) {
    if (key in data) {
      if (data[key] === null && ['pageWidth', 'panelOpacity', 'panelBlur', 'panelSaturate', 'panelRadius'].includes(key)) (out as Record<string, unknown>)[key] = null;
      else { const n = clampNumber(data[key], min, max, integer); if (n !== null) (out as Record<string, unknown>)[key] = n; }
    }
  }
  if (typeof data.fontStyle === 'string' && (FONTS as string[]).includes(data.fontStyle)) out.fontStyle = data.fontStyle as FontStyle;
  if (typeof data.background === 'string' && (BACKGROUNDS as string[]).includes(data.background)) out.background = data.background as BackgroundPreset;
  if ('wallpaper' in data) {
    if (data.wallpaper === null) out.wallpaper = null;
    else if (typeof data.wallpaper === 'string' && /^data:image\//.test(data.wallpaper) && data.wallpaper.length <= 3_000_000) out.wallpaper = data.wallpaper;
  }
  if (typeof data.reduceMotion === 'boolean') out.reduceMotion = data.reduceMotion;
  if (typeof data.showRail === 'boolean') out.showRail = data.showRail;
  if (typeof data.customCss === 'string') out.customCss = data.customCss.slice(0, PERSONALIZATION_MAX_CSS);
  return out;
}

export function countCustomizations(p: Personalization): number {
  let count = 0;
  for (const key of ['accent', 'pageWidth', 'panelOpacity', 'panelBlur', 'panelSaturate', 'panelRadius', 'wallpaper'] as const) {
    if (p[key] !== null) count += 1;
  }
  if (p.fontStyle !== 'theme') count += 1;
  if (p.background !== 'theme') count += 1;
  if (p.reduceMotion) count += 1;
  if (!p.showRail) count += 1;
  if (p.customCss.trim()) count += 1;
  return count;
}

/* ── Curated presets ────────────────────────────────────────────────── */
export interface PersonalizationPreset {
  id: string;
  name: string;
  description: string;
  theme: ThemeId;
  mode: ColorMode;
  density: Density;
  personalization: Personalization;
  preview: { bg: string; topbar: string; accent: string; surface: string };
}

function fullPersonalization(patch: Partial<Personalization>): Personalization {
  return { ...DEFAULT_PERSONALIZATION, ...patch };
}

export const PERSONALIZATION_PRESETS: PersonalizationPreset[] = [
  {
    id: 'qinglan-default', name: '清岚默认', description: '玻璃浅色 · 清晰呼吸感', theme: 'glass', mode: 'light', density: 'comfortable',
    personalization: fullPersonalization({}),
    preview: { bg: 'linear-gradient(135deg,#d4e9fb,#eaf6ff 54%,#c7e3f4)', topbar: 'rgba(255,255,255,.8)', accent: '#126bdc', surface: 'rgba(255,255,255,.7)' },
  },
  {
    id: 'midnight-aurora', name: '午夜极光', description: '云母深色 · 青绿极光', theme: 'mica', mode: 'dark', density: 'comfortable',
    personalization: fullPersonalization({ accent: '#24c7bd', background: 'aurora', panelOpacity: 0.7, panelBlur: 30, panelSaturate: 1.35, panelRadius: 12, pageWidth: 1520 }),
    preview: { bg: 'linear-gradient(135deg,#08192a,#103747 53%,#0a2333)', topbar: 'linear-gradient(180deg,#0f385d,#0b2b48)', accent: '#5fe0d2', surface: 'rgba(27,49,67,.8)' },
  },
  {
    id: 'warm-paper', name: '暖纸手记', description: '玻璃晨曦 · 衬线字体', theme: 'glass', mode: 'light', density: 'comfortable',
    personalization: fullPersonalization({ accent: '#a5532b', background: 'dawn', panelOpacity: 0.82, panelBlur: 12, panelSaturate: 1.1, panelRadius: 16, pageWidth: 1320, fontStyle: 'serif' }),
    preview: { bg: 'linear-gradient(135deg,#ffe6d2,#fff4e9 48%,#d7e9fb)', topbar: 'rgba(255,255,255,.76)', accent: '#a5532b', surface: 'rgba(255,250,244,.82)' },
  },
  {
    id: 'pcl-classic', name: '紫蓝经典', description: 'PCL · 淡紫画布', theme: 'classic', mode: 'light', density: 'comfortable',
    personalization: fullPersonalization({}),
    preview: { bg: 'linear-gradient(95deg,#e2def7,#f4f6ff 42%,#c8e2fb)', topbar: 'linear-gradient(180deg,#5b66b7,#4b57a7)', accent: '#4d5ab5', surface: 'rgba(255,255,255,.92)' },
  },
  {
    id: 'geek-terminal', name: '极客终端', description: '玻璃深色 · 等宽小圆角', theme: 'glass', mode: 'dark', density: 'compact',
    personalization: fullPersonalization({ accent: '#2fd6a0', background: 'minimal', panelOpacity: 0.76, panelBlur: 14, panelSaturate: 1.08, panelRadius: 6, pageWidth: 1600, fontStyle: 'mono' }),
    preview: { bg: 'linear-gradient(135deg,#0b141b,#101e28 60%,#0b141b)', topbar: 'rgba(22,42,57,.8)', accent: '#2fd6a0', surface: 'rgba(18,37,51,.84)' },
  },
];

/* ── File helpers ───────────────────────────────────────────────────── */
export async function prepareWallpaper(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('请选择 PNG、JPG、WebP 等图片文件。');
  if (file.size > 12 * 1024 * 1024) throw new Error('图片超过 12 MB，请先压缩或换一张更小的图片。');
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error('无法读取这张图片，请换一张 PNG / JPG / WebP 图片。'); }
  const maxDim = 1800;
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) { bitmap.close?.(); throw new Error('当前浏览器无法处理图片。'); }
  ctx.fillStyle = '#1b2434'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  let quality = 0.84; let data = '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    data = canvas.toDataURL('image/jpeg', quality);
    if (data.length <= 1_700_000) break;
    quality -= 0.1;
  }
  if (data.length > 2_800_000) throw new Error('压缩后的壁纸仍然过大，请选择更小的图片。');
  return data;
}