export type WeReadDayTheme =
  | 'white'
  | 'sepia'
  | 'kraft'
  | 'green'
  | 'sakura'
  | 'sky'
  | 'mist'
  | 'custom';

export type WeReadNightTheme = 'night' | 'slate' | 'oled';

export type WeReadPaperTheme = WeReadDayTheme | WeReadNightTheme;

export type PaperTexturePreset = 'none' | 'xuan' | 'linen';
export type DesktopReaderLayout = 'spread' | 'single' | 'scroll';
export type MobileReaderFlow = 'paginated' | 'scrolled';
export type ReaderExtendedFontFamily = 'sans' | 'serif' | 'kai';
export type HighlightColorKey = 'amber' | 'pink' | 'mint' | 'blue';
export type HighlightStyleKey = 'squiggly' | 'highlight' | 'underline';

export interface CustomThemeColors {
  paperBg: string;
  ink: string;
}

export interface WeReadThemeTokens {
  readonly key: WeReadPaperTheme;
  readonly label: string;
  readonly group: 'day' | 'night';
  readonly swatchBg: string;
  readonly swatchFg: string;
  readonly canvasBg: string;
  readonly paperBg: string;
  readonly surface: string;
  readonly surface2: string;
  readonly ink: string;
  readonly inkMuted: string;
  readonly inkSubtle: string;
  readonly divider: string;
  readonly accent: string;
  readonly accentSoft: string;
  readonly warm: string;
  readonly danger: string;
  readonly selBg: string;
  readonly selInk: string;
  readonly chromeBg: string;
  readonly bubbleBg: string;
  readonly bubbleInk: string;
  readonly cardShadow: string;
  readonly btnShadow: string;
  readonly isDark: boolean;
}

export const WEREAD_THEMES: Record<
  Exclude<WeReadPaperTheme, 'custom'>,
  WeReadThemeTokens
> = {
  white: {
    key: 'white',
    label: '素白',
    group: 'day',
    swatchBg: '#FFFFFF',
    swatchFg: '#22252A',
    canvasBg: '#F3F4F6',
    paperBg: '#FFFFFF',
    surface: '#FFFFFF',
    surface2: '#F1F3F5',
    ink: '#22252A',
    inkMuted: '#636974',
    inkSubtle: '#6B717B',
    divider: 'rgba(34, 37, 42, 0.085)',
    accent: '#195E47',
    accentSoft: 'rgba(25, 94, 71, 0.11)',
    warm: '#E3783A',
    danger: '#D14B3F',
    selBg: 'rgba(242, 166, 90, 0.25)',
    selInk: '#22252A',
    chromeBg: 'rgba(254, 253, 250, 0.76)',
    bubbleBg: '#1F2422',
    bubbleInk: '#F6F3EC',
    cardShadow: '0 8px 30px rgba(15, 23, 32, 0.06), 0 1px 3px rgba(15, 23, 32, 0.04)',
    btnShadow: '0 4px 14px rgba(15, 23, 32, 0.08), 0 1px 2px rgba(15, 23, 32, 0.05)',
    isDark: false,
  },
  sepia: {
    key: 'sepia',
    label: '羊皮',
    group: 'day',
    swatchBg: '#F7F1E4',
    swatchFg: '#3A2F24',
    canvasBg: '#E9E1D2',
    paperBg: '#F7F1E4',
    surface: '#FCF8F0',
    surface2: '#ECE3D3',
    ink: '#2F261D',
    inkMuted: '#6B5F50',
    inkSubtle: '#736656',
    divider: 'rgba(47, 38, 29, 0.09)',
    accent: '#195E47',
    accentSoft: 'rgba(25, 94, 71, 0.11)',
    warm: '#E3783A',
    danger: '#C9493B',
    selBg: 'rgba(226, 148, 68, 0.28)',
    selInk: '#2F261D',
    chromeBg: 'rgba(252, 248, 240, 0.76)',
    bubbleBg: '#231F1A',
    bubbleInk: '#F7F1E4',
    cardShadow: '0 8px 30px rgba(56, 40, 18, 0.08), 0 1px 3px rgba(56, 40, 18, 0.05)',
    btnShadow: '0 4px 14px rgba(56, 40, 18, 0.09), 0 1px 2px rgba(56, 40, 18, 0.05)',
    isDark: false,
  },
  kraft: {
    key: 'kraft',
    label: '古籍',
    group: 'day',
    swatchBg: '#EDE1CA',
    swatchFg: '#3E2E1E',
    canvasBg: '#DFD0B5',
    paperBg: '#EDE1CA',
    surface: '#F4EBD8',
    surface2: '#E1D2B6',
    ink: '#382A1C',
    inkMuted: '#6A553E',
    inkSubtle: '#725C43',
    divider: 'rgba(56, 42, 28, 0.11)',
    accent: '#1D5E46',
    accentSoft: 'rgba(29, 94, 70, 0.12)',
    warm: '#CE672D',
    danger: '#B94234',
    selBg: 'rgba(206, 128, 56, 0.28)',
    selInk: '#2E2115',
    chromeBg: 'rgba(244, 235, 217, 0.76)',
    bubbleBg: '#272018',
    bubbleInk: '#F4EBD8',
    cardShadow: '0 8px 30px rgba(62, 42, 16, 0.10), 0 1px 3px rgba(62, 42, 16, 0.06)',
    btnShadow: '0 4px 14px rgba(62, 42, 16, 0.11), 0 1px 2px rgba(62, 42, 16, 0.06)',
    isDark: false,
  },
  green: {
    key: 'green',
    label: '豆沙',
    group: 'day',
    swatchBg: '#E3EFE4',
    swatchFg: '#1E3224',
    canvasBg: '#D4E4D6',
    paperBg: '#E3EFE4',
    surface: '#ECF5ED',
    surface2: '#D2E4D4',
    ink: '#1E3123',
    inkMuted: '#4A6451',
    inkSubtle: '#526B58',
    divider: 'rgba(30, 49, 35, 0.09)',
    accent: '#195E47',
    accentSoft: 'rgba(25, 94, 71, 0.12)',
    warm: '#DE7438',
    danger: '#C9493B',
    selBg: 'rgba(74, 152, 112, 0.25)',
    selInk: '#1A2B1F',
    chromeBg: 'rgba(236, 246, 237, 0.76)',
    bubbleBg: '#1C2820',
    bubbleInk: '#EEF6F0',
    cardShadow: '0 8px 30px rgba(20, 52, 30, 0.07), 0 1px 3px rgba(20, 52, 30, 0.05)',
    btnShadow: '0 4px 14px rgba(20, 52, 30, 0.09), 0 1px 2px rgba(20, 52, 30, 0.05)',
    isDark: false,
  },
  sakura: {
    key: 'sakura',
    label: '绯樱',
    group: 'day',
    swatchBg: '#FAF0F2',
    swatchFg: '#3B242B',
    canvasBg: '#EFE1E4',
    paperBg: '#FAF0F2',
    surface: '#FFF7F8',
    surface2: '#F1E2E5',
    ink: '#362228',
    inkMuted: '#785A63',
    inkSubtle: '#7E6169',
    divider: 'rgba(54, 34, 40, 0.085)',
    accent: '#9E435B',
    accentSoft: 'rgba(158, 67, 91, 0.11)',
    warm: '#DC7244',
    danger: '#C9493B',
    selBg: 'rgba(222, 118, 144, 0.24)',
    selInk: '#362228',
    chromeBg: 'rgba(253, 246, 248, 0.76)',
    bubbleBg: '#2A1D21',
    bubbleInk: '#FDF3F5',
    cardShadow: '0 8px 30px rgba(72, 28, 42, 0.07), 0 1px 3px rgba(72, 28, 42, 0.04)',
    btnShadow: '0 4px 14px rgba(72, 28, 42, 0.08), 0 1px 2px rgba(72, 28, 42, 0.05)',
    isDark: false,
  },
  sky: {
    key: 'sky',
    label: '天青',
    group: 'day',
    swatchBg: '#EAF2F7',
    swatchFg: '#1F2F3D',
    canvasBg: '#DCE7EE',
    paperBg: '#EAF2F7',
    surface: '#F3F8FB',
    surface2: '#DAE6EE',
    ink: '#1E2D3A',
    inkMuted: '#4E6476',
    inkSubtle: '#566B7C',
    divider: 'rgba(30, 45, 58, 0.09)',
    accent: '#236387',
    accentSoft: 'rgba(35, 99, 135, 0.11)',
    warm: '#DE773C',
    danger: '#C9493B',
    selBg: 'rgba(78, 148, 206, 0.24)',
    selInk: '#1A2834',
    chromeBg: 'rgba(242, 248, 252, 0.76)',
    bubbleBg: '#1B252E',
    bubbleInk: '#F0F6FA',
    cardShadow: '0 8px 30px rgba(20, 46, 68, 0.07), 0 1px 3px rgba(20, 46, 68, 0.05)',
    btnShadow: '0 4px 14px rgba(20, 46, 68, 0.09), 0 1px 2px rgba(20, 46, 68, 0.05)',
    isDark: false,
  },
  mist: {
    key: 'mist',
    label: '墨水屏',
    group: 'day',
    swatchBg: '#ECEEF1',
    swatchFg: '#252A31',
    canvasBg: '#E1E4E9',
    paperBg: '#ECEEF1',
    surface: '#F5F6F8',
    surface2: '#DFE2E8',
    ink: '#252A31',
    inkMuted: '#58606B',
    inkSubtle: '#5F6671',
    divider: 'rgba(37, 42, 49, 0.085)',
    accent: '#195E47',
    accentSoft: 'rgba(25, 94, 71, 0.11)',
    warm: '#E3783A',
    danger: '#D14B3F',
    selBg: 'rgba(108, 152, 214, 0.24)',
    selInk: '#22262C',
    chromeBg: 'rgba(243, 245, 248, 0.76)',
    bubbleBg: '#1F2429',
    bubbleInk: '#F2F4F7',
    cardShadow: '0 8px 30px rgba(20, 28, 40, 0.07), 0 1px 3px rgba(20, 28, 40, 0.05)',
    btnShadow: '0 4px 14px rgba(20, 28, 40, 0.08), 0 1px 2px rgba(20, 28, 40, 0.05)',
    isDark: false,
  },
  night: {
    key: 'night',
    label: '深夜',
    group: 'night',
    swatchBg: '#1C1D1F',
    swatchFg: '#B8BAC0',
    canvasBg: '#111214',
    paperBg: '#1C1D1F',
    surface: '#222427',
    surface2: '#2A2D31',
    ink: '#B4B6BA',
    inkMuted: '#90949B',
    inkSubtle: '#868A91',
    divider: 'rgba(255, 255, 255, 0.08)',
    accent: '#67C59B',
    accentSoft: 'rgba(103, 197, 155, 0.14)',
    warm: '#F09458',
    danger: '#E26E62',
    selBg: 'rgba(240, 148, 88, 0.28)',
    selInk: '#ECEAE4',
    chromeBg: 'rgba(24, 27, 30, 0.72)',
    bubbleBg: '#2B2E33',
    bubbleInk: '#F2F3F5',
    cardShadow: '0 10px 36px rgba(0, 0, 0, 0.44)',
    btnShadow: '0 4px 16px rgba(0, 0, 0, 0.38)',
    isDark: true,
  },
  slate: {
    key: 'slate',
    label: '墨蓝',
    group: 'night',
    swatchBg: '#161E29',
    swatchFg: '#B5C4D6',
    canvasBg: '#0E141C',
    paperBg: '#161E29',
    surface: '#1C2634',
    surface2: '#243142',
    ink: '#B4C3D4',
    inkMuted: '#8495AA',
    inkSubtle: '#7C8C9F',
    divider: 'rgba(180, 206, 236, 0.09)',
    accent: '#6CB8E6',
    accentSoft: 'rgba(108, 184, 230, 0.14)',
    warm: '#F0975D',
    danger: '#E47266',
    selBg: 'rgba(108, 184, 230, 0.26)',
    selInk: '#E8F0F8',
    chromeBg: 'rgba(20, 28, 38, 0.72)',
    bubbleBg: '#243142',
    bubbleInk: '#EDF3FA',
    cardShadow: '0 10px 36px rgba(0, 0, 0, 0.48)',
    btnShadow: '0 4px 16px rgba(0, 0, 0, 0.40)',
    isDark: true,
  },
  oled: {
    key: 'oled',
    label: '纯黑',
    group: 'night',
    swatchBg: '#0A0B0C',
    swatchFg: '#9DA0A6',
    canvasBg: '#000000',
    paperBg: '#0A0B0C',
    surface: '#141517',
    surface2: '#1D1F22',
    ink: '#9FA2A6',
    inkMuted: '#83878E',
    inkSubtle: '#7D8086',
    divider: 'rgba(255, 255, 255, 0.085)',
    accent: '#67C59B',
    accentSoft: 'rgba(103, 197, 155, 0.14)',
    warm: '#EB8F54',
    danger: '#E26E62',
    selBg: 'rgba(235, 143, 84, 0.28)',
    selInk: '#E8E6E0',
    chromeBg: 'rgba(14, 17, 20, 0.72)',
    bubbleBg: '#232529',
    bubbleInk: '#EDEDEF',
    cardShadow: '0 10px 36px rgba(0, 0, 0, 0.65)',
    btnShadow: '0 4px 16px rgba(0, 0, 0, 0.52)',
    isDark: true,
  },
};

export const WEREAD_PRESET_THEME_LIST: readonly Exclude<
  WeReadPaperTheme,
  'custom'
>[] = [
  'white',
  'sepia',
  'kraft',
  'green',
  'sakura',
  'sky',
  'mist',
  'night',
  'slate',
  'oled',
];

/** 保留向后兼容导出 */
export const WEREAD_THEME_LIST = WEREAD_PRESET_THEME_LIST;

export function isNightPaperTheme(key: WeReadPaperTheme): key is WeReadNightTheme {
  return key === 'night' || key === 'slate' || key === 'oled';
}

function parseHexColor(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
}

export function computeContrastRatio(bgHex: string, fgHex: string): number {
  const bg = parseHexColor(bgHex);
  const fg = parseHexColor(fgHex);
  if (!bg || !fg) return 7;
  const l1 = relativeLuminance(bg);
  const l2 = relativeLuminance(fg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function shiftHex(hex: string, delta: number): string {
  const rgb = parseHexColor(hex);
  if (!rgb) return hex;
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v + delta)));
  const toHex = (v: number) => clamp(v).toString(16).padStart(2, '0');
  return `#${toHex(rgb[0])}${toHex(rgb[1])}${toHex(rgb[2])}`;
}

// Keep small page numbers and navigation legible even on a custom mid-tone paper.
function customPageInk(paperBg: string, targetRatio: number): string {
  const useWhite = computeContrastRatio(paperBg, '#ffffff') > computeContrastRatio(paperBg, '#000000');
  const end = useWhite ? '#ffffff' : '#000000';
  for (let offset = 144; offset > 0; offset -= 4) {
    const candidate = shiftHex(end, useWhite ? -offset : offset);
    if (computeContrastRatio(paperBg, candidate) >= targetRatio) return candidate;
  }
  return end;
}

export function resolveWeReadTheme(
  key: WeReadPaperTheme,
  customColors?: CustomThemeColors
): WeReadThemeTokens {
  if (key !== 'custom') {
    return WEREAD_THEMES[key];
  }
  const paperBg = parseHexColor(customColors?.paperBg ?? '') ? customColors!.paperBg : '#F5EFE2';
  const ink = parseHexColor(customColors?.ink ?? '') ? customColors!.ink : '#2E261E';
  const bgRgb = parseHexColor(paperBg)!;
  const isDark = relativeLuminance(bgRgb) < 0.24;
  return {
    key: 'custom',
    label: '自定义',
    group: isDark ? 'night' : 'day',
    swatchBg: paperBg,
    swatchFg: ink,
    canvasBg: shiftHex(paperBg, isDark ? -10 : -13),
    paperBg,
    surface: shiftHex(paperBg, isDark ? 8 : 6),
    surface2: shiftHex(paperBg, isDark ? 18 : -11),
    ink,
    inkMuted: customPageInk(paperBg, 5.4),
    inkSubtle: customPageInk(paperBg, 4.85),
    divider: isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(38, 32, 24, 0.09)',
    accent: isDark ? '#67C59B' : '#195E47',
    accentSoft: isDark ? 'rgba(103, 197, 155, 0.14)' : 'rgba(25, 94, 71, 0.11)',
    warm: isDark ? '#F09458' : '#E3783A',
    danger: isDark ? '#E26E62' : '#C9493B',
    selBg: isDark ? 'rgba(240, 148, 88, 0.28)' : 'rgba(226, 148, 68, 0.28)',
    selInk: ink,
    chromeBg: isDark ? 'rgba(22, 26, 30, 0.72)' : 'rgba(253, 251, 247, 0.76)',
    bubbleBg: isDark ? '#2B2E33' : '#1F2422',
    bubbleInk: '#F6F3EC',
    cardShadow: isDark
      ? '0 10px 36px rgba(0, 0, 0, 0.46)'
      : '0 8px 30px rgba(32, 24, 16, 0.08), 0 1px 3px rgba(32, 24, 16, 0.05)',
    btnShadow: isDark
      ? '0 4px 16px rgba(0, 0, 0, 0.38)'
      : '0 4px 14px rgba(32, 24, 16, 0.09), 0 1px 2px rgba(32, 24, 16, 0.05)',
    isDark,
  };
}

export const PAPER_TEXTURE_OPTIONS: readonly {
  readonly key: PaperTexturePreset;
  readonly label: string;
}[] = [
  { key: 'none', label: '纯净' },
  { key: 'xuan', label: '宣纸细纹' },
  { key: 'linen', label: '古籍肌理' },
];

export const HIGHLIGHT_COLORS: Record<
  HighlightColorKey,
  { readonly hex: string; readonly label: string }
> = {
  amber: { hex: '#E8963B', label: '暖琥珀' },
  pink: { hex: '#DE6981', label: '樱花粉' },
  mint: { hex: '#2E9B6E', label: '青碧绿' },
  blue: { hex: '#4B8BE0', label: '晴空蓝' },
};

export const READER_FONT_STACKS: Record<ReaderExtendedFontFamily, string> = {
  sans: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, sans-serif',
  serif:
    '"Songti SC", "Source Han Serif SC", "Noto Serif SC", "STSong", "SimSun", Georgia, serif',
  kai: '"Kaiti SC", "STKaiti", "KaiTi", "FangSong", serif',
};

export type PageTurnMode = 'slide' | 'cover' | 'curl' | 'none';
export type AutoReadMode = 'sweep' | 'paged';
export type AutoScrollSpeedKey = 'slow' | 'normal' | 'fast' | 'turbo';
export type AutoPageSeconds = 6 | 10 | 15 | 22;

export const AUTO_READ_SPEED_MIN = 1;
export const AUTO_READ_SPEED_MAX = 20;
export const DEFAULT_AUTO_READ_SPEED = 8;

export const PAGE_TURN_OPTIONS: ReadonlyArray<{
  key: PageTurnMode;
  label: string;
}> = [
  { key: 'slide', label: '滑动' },
  { key: 'cover', label: '覆盖' },
  { key: 'curl', label: '仿真' },
  { key: 'none', label: '无' },
];

export const AUTO_READ_MODE_OPTIONS: ReadonlyArray<{
  key: AutoReadMode;
  label: string;
}> = [
  { key: 'sweep', label: '扫描覆盖' },
  { key: 'paged', label: '整页定时' },
];

export function clampAutoReadSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return DEFAULT_AUTO_READ_SPEED;
  return Math.max(AUTO_READ_SPEED_MIN, Math.min(AUTO_READ_SPEED_MAX, Math.round(speed)));
}

/** 扫描覆盖速度（像素/秒）：1 档约 14px/s（慢读），8 档约 42px/s（舒适阅读），20 档约 132px/s（速览） */
export function computeAutoSweepPxPerSec(speed: number): number {
  const s = clampAutoReadSpeed(speed);
  const t = (s - AUTO_READ_SPEED_MIN) / (AUTO_READ_SPEED_MAX - AUTO_READ_SPEED_MIN);
  return Math.round(14 + Math.pow(t, 1.55) * 118);
}

/** 上下滚动匀速速度（像素/秒）：与扫描覆盖保持一致的阅读节奏 */
export function computeAutoScrollPxPerSec(speed: number): number {
  const s = clampAutoReadSpeed(speed);
  const t = (s - AUTO_READ_SPEED_MIN) / (AUTO_READ_SPEED_MAX - AUTO_READ_SPEED_MIN);
  return Math.round(16 + Math.pow(t, 1.55) * 124);
}

/** 整页定时翻页间隔（秒/页）：1 档 28s，8 档 14s，20 档 4s */
export function computeAutoPageSeconds(speed: number): number {
  const s = clampAutoReadSpeed(speed);
  const t = (s - AUTO_READ_SPEED_MIN) / (AUTO_READ_SPEED_MAX - AUTO_READ_SPEED_MIN);
  return Math.max(4, Math.round(28 - Math.pow(t, 0.85) * 24));
}

export const AUTO_SCROLL_SPEED_OPTIONS: ReadonlyArray<{
  key: AutoScrollSpeedKey;
  label: string;
  pxPerSec: number;
}> = [
  { key: 'slow', label: '慢', pxPerSec: 26 },
  { key: 'normal', label: '适中', pxPerSec: 44 },
  { key: 'fast', label: '快', pxPerSec: 72 },
  { key: 'turbo', label: '极快', pxPerSec: 112 },
];

export const AUTO_PAGE_SECONDS_OPTIONS: ReadonlyArray<{
  value: AutoPageSeconds;
  label: string;
}> = [
  { value: 6, label: '6s' },
  { value: 10, label: '10s' },
  { value: 15, label: '15s' },
  { value: 22, label: '22s' },
];

export interface ReaderVisualPrefs {
  dayPaperTheme: WeReadDayTheme;
  nightPaperTheme: WeReadNightTheme;
  paperTexture: PaperTexturePreset;
  warmth: number; // 0..100 护眼暖光色温滤镜
  customColors: CustomThemeColors;
  desktopLayout: DesktopReaderLayout;
  mobileFlow: MobileReaderFlow;
  pageTurnMode: PageTurnMode;
  autoReadMode: AutoReadMode;
  autoReadSpeed: number; // 1..20 细腻速度档位
  autoScrollSpeed: AutoScrollSpeedKey;
  autoPageSeconds: AutoPageSeconds;
  brightness: number;
  indent: boolean;
  useKaiFont: boolean;
  /** 手机阅读时默认隐藏系统状态栏（轻点屏幕唤出菜单时同步显示） */
  hideStatusBar: boolean;
  defaultHlColor: HighlightColorKey;
  defaultHlStyle: HighlightStyleKey;
}

export interface NoteHighlightAppearance {
  color: HighlightColorKey;
  style: HighlightStyleKey;
  /** Exact selection within a section, absent on notes created before range tracking. */
  cfi?: string;
}

export const DEFAULT_READER_VISUAL_PREFS: ReaderVisualPrefs = {
  dayPaperTheme: 'sepia',
  nightPaperTheme: 'night',
  paperTexture: 'xuan',
  warmth: 0,
  customColors: {
    paperBg: '#F4EDE0',
    ink: '#2E261E',
  },
  desktopLayout: 'spread',
  mobileFlow: 'paginated',
  pageTurnMode: 'slide',
  autoReadMode: 'sweep',
  autoReadSpeed: DEFAULT_AUTO_READ_SPEED,
  autoScrollSpeed: 'normal',
  autoPageSeconds: 10,
  brightness: 100,
  indent: true,
  useKaiFont: false,
  hideStatusBar: true,
  defaultHlColor: 'amber',
  defaultHlStyle: 'squiggly',
};

export interface ReaderStatusBarPolicyInput {
  readonly onBookRoute: boolean;
  readonly isComic?: boolean;
  readonly hideStatusBarPref: boolean;
  readonly chromeVisible: boolean;
  readonly systemSafeTop: number;
  readonly isFramedWebMobile: boolean;
  readonly isNativeDevice?: boolean;
}

export interface ReaderStatusBarPolicy {
  readonly hidden: boolean;
  /** 纸页与极简页眉顶部安全留白（不随菜单显隐变化，防止正文跳动重分页） */
  readonly contentTopInset: number;
  /** 顶部悬浮返回栏与抽屉的避让顶距（始终避开唤出后的状态栏） */
  readonly chromeTopInset: number;
}

/** Web 手机预览壳沉浸隐藏状态栏后，正文顶部仅留轻盈呼吸圆角距（px） */
export const READER_IMMERSIVE_WEB_TOP_PAD = 10;

/**
 * 统一解析电子书阅读页的状态栏显隐策略与顶部安全区留白：
 * - 非书籍阅读页或漫画页：保持系统状态栏常驻；
 * - 电子书阅读且开启「沉浸隐藏状态栏」：默认隐藏状态栏，轻点唤出菜单/抽屉/弹窗时同步恢复；
 * - contentTopInset 仅随偏好与设备形态计算、不依赖 chromeVisible，确保菜单显隐零抖动、零重排；
 * - 原生真机端保留物理挖孔/灵动岛安全顶距（微收 6dp 贴合页眉自带内距），杜绝正文撞孔。
 */
export function resolveReaderImmersiveStatusBar(
  input: ReaderStatusBarPolicyInput
): ReaderStatusBarPolicy {
  const safeTop =
    Number.isFinite(input.systemSafeTop) && input.systemSafeTop > 0
      ? Math.round(input.systemSafeTop)
      : 0;

  if (!input.onBookRoute || input.isComic) {
    return {
      hidden: false,
      contentTopInset: safeTop,
      chromeTopInset: safeTop,
    };
  }

  const hidden = input.hideStatusBarPref && !input.chromeVisible;

  if (!input.hideStatusBarPref) {
    return {
      hidden: false,
      contentTopInset: safeTop,
      chromeTopInset: safeTop,
    };
  }

  if (input.isFramedWebMobile) {
    return {
      hidden,
      contentTopInset: READER_IMMERSIVE_WEB_TOP_PAD,
      chromeTopInset: safeTop,
    };
  }

  if (input.isNativeDevice) {
    return {
      hidden,
      contentTopInset:
        safeTop > 0 ? Math.max(READER_IMMERSIVE_WEB_TOP_PAD, safeTop - 6) : READER_IMMERSIVE_WEB_TOP_PAD,
      chromeTopInset: safeTop,
    };
  }

  return {
    hidden,
    contentTopInset: safeTop,
    chromeTopInset: safeTop,
  };
}

import { getNativePrefsStorage } from '../../infrastructure/storage/nativePrefsStorage';

const VISUAL_PREFS_STORAGE_KEY = 'lumitalk.reader.visualPrefs.v1';
const NOTE_STYLES_STORAGE_KEY = 'lumitalk.reader.noteHighlightStyles.v1';

function getSafeWebStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    const win = (globalThis as { window?: Window }).window;
    if (win?.localStorage) return win.localStorage;
  } catch {
    // ignore
  }
  return getNativePrefsStorage();
}

export function clearNoteHighlightStyles(): void {
  const storage = getSafeWebStorage();
  if (storage) {
    try {
      storage.removeItem(NOTE_STYLES_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}

function isDayTheme(v: unknown): v is WeReadDayTheme {
  return (
    v === 'white' ||
    v === 'sepia' ||
    v === 'kraft' ||
    v === 'green' ||
    v === 'sakura' ||
    v === 'sky' ||
    v === 'mist' ||
    v === 'custom'
  );
}

function isNightTheme(v: unknown): v is WeReadNightTheme {
  return v === 'night' || v === 'slate' || v === 'oled';
}

function isPaperTexture(v: unknown): v is PaperTexturePreset {
  return v === 'none' || v === 'xuan' || v === 'linen';
}

function isDesktopLayout(v: unknown): v is DesktopReaderLayout {
  return v === 'spread' || v === 'single' || v === 'scroll';
}

function isMobileFlow(v: unknown): v is MobileReaderFlow {
  return v === 'paginated' || v === 'scrolled';
}

function isPageTurnMode(v: unknown): v is PageTurnMode {
  return v === 'slide' || v === 'cover' || v === 'curl' || v === 'none';
}

function isAutoReadMode(v: unknown): v is AutoReadMode {
  return v === 'sweep' || v === 'paged';
}

function isAutoScrollSpeedKey(v: unknown): v is AutoScrollSpeedKey {
  return v === 'slow' || v === 'normal' || v === 'fast' || v === 'turbo';
}

function isAutoPageSeconds(v: unknown): v is AutoPageSeconds {
  return v === 6 || v === 10 || v === 15 || v === 22;
}

function isHlColor(v: unknown): v is HighlightColorKey {
  return v === 'amber' || v === 'pink' || v === 'mint' || v === 'blue';
}

function isHlStyle(v: unknown): v is HighlightStyleKey {
  return v === 'squiggly' || v === 'highlight' || v === 'underline';
}

export function loadReaderVisualPrefs(): ReaderVisualPrefs {
  const storage = getSafeWebStorage();
  if (!storage) return { ...DEFAULT_READER_VISUAL_PREFS };
  try {
    const raw = storage.getItem(VISUAL_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_READER_VISUAL_PREFS };
    const parsed = JSON.parse(raw) as Partial<ReaderVisualPrefs>;
    const customPaper =
      parsed.customColors && parseHexColor(parsed.customColors.paperBg ?? '')
        ? parsed.customColors.paperBg
        : DEFAULT_READER_VISUAL_PREFS.customColors.paperBg;
    const customInk =
      parsed.customColors && parseHexColor(parsed.customColors.ink ?? '')
        ? parsed.customColors.ink
        : DEFAULT_READER_VISUAL_PREFS.customColors.ink;
    return {
      dayPaperTheme: isDayTheme(parsed.dayPaperTheme)
        ? parsed.dayPaperTheme
        : DEFAULT_READER_VISUAL_PREFS.dayPaperTheme,
      nightPaperTheme: isNightTheme(parsed.nightPaperTheme)
        ? parsed.nightPaperTheme
        : DEFAULT_READER_VISUAL_PREFS.nightPaperTheme,
      paperTexture: isPaperTexture(parsed.paperTexture)
        ? parsed.paperTexture
        : DEFAULT_READER_VISUAL_PREFS.paperTexture,
      warmth:
        typeof parsed.warmth === 'number' && Number.isFinite(parsed.warmth)
          ? Math.max(0, Math.min(100, Math.round(parsed.warmth)))
          : DEFAULT_READER_VISUAL_PREFS.warmth,
      customColors: { paperBg: customPaper, ink: customInk },
      desktopLayout: isDesktopLayout(parsed.desktopLayout)
        ? parsed.desktopLayout
        : DEFAULT_READER_VISUAL_PREFS.desktopLayout,
      mobileFlow: isMobileFlow(parsed.mobileFlow)
        ? parsed.mobileFlow
        : DEFAULT_READER_VISUAL_PREFS.mobileFlow,
      pageTurnMode: isPageTurnMode(parsed.pageTurnMode)
        ? parsed.pageTurnMode
        : DEFAULT_READER_VISUAL_PREFS.pageTurnMode,
      autoReadMode: isAutoReadMode(parsed.autoReadMode)
        ? parsed.autoReadMode
        : DEFAULT_READER_VISUAL_PREFS.autoReadMode,
      autoReadSpeed:
        typeof parsed.autoReadSpeed === 'number' && Number.isFinite(parsed.autoReadSpeed)
          ? clampAutoReadSpeed(parsed.autoReadSpeed)
          : DEFAULT_READER_VISUAL_PREFS.autoReadSpeed,
      autoScrollSpeed: isAutoScrollSpeedKey(parsed.autoScrollSpeed)
        ? parsed.autoScrollSpeed
        : DEFAULT_READER_VISUAL_PREFS.autoScrollSpeed,
      autoPageSeconds: isAutoPageSeconds(parsed.autoPageSeconds)
        ? parsed.autoPageSeconds
        : DEFAULT_READER_VISUAL_PREFS.autoPageSeconds,
      brightness:
        typeof parsed.brightness === 'number' && Number.isFinite(parsed.brightness)
          ? Math.max(45, Math.min(100, Math.round(parsed.brightness)))
          : DEFAULT_READER_VISUAL_PREFS.brightness,
      indent:
        typeof parsed.indent === 'boolean'
          ? parsed.indent
          : DEFAULT_READER_VISUAL_PREFS.indent,
      useKaiFont:
        typeof parsed.useKaiFont === 'boolean'
          ? parsed.useKaiFont
          : DEFAULT_READER_VISUAL_PREFS.useKaiFont,
      hideStatusBar:
        typeof parsed.hideStatusBar === 'boolean'
          ? parsed.hideStatusBar
          : DEFAULT_READER_VISUAL_PREFS.hideStatusBar,
      defaultHlColor: isHlColor(parsed.defaultHlColor)
        ? parsed.defaultHlColor
        : DEFAULT_READER_VISUAL_PREFS.defaultHlColor,
      defaultHlStyle: isHlStyle(parsed.defaultHlStyle)
        ? parsed.defaultHlStyle
        : DEFAULT_READER_VISUAL_PREFS.defaultHlStyle,
    };
  } catch {
    return { ...DEFAULT_READER_VISUAL_PREFS };
  }
}

export function saveReaderVisualPrefs(prefs: ReaderVisualPrefs): void {
  const storage = getSafeWebStorage();
  if (!storage) return;
  try {
    storage.setItem(VISUAL_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function loadNoteHighlightStyles(): Record<string, NoteHighlightAppearance> {
  const storage = getSafeWebStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(NOTE_STYLES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, NoteHighlightAppearance> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!v || typeof v !== 'object') continue;
      const obj = v as Record<string, unknown>;
      if (isHlColor(obj.color) && isHlStyle(obj.style)) {
        const cfi = typeof obj.cfi === 'string' && obj.cfi.length <= 1024 &&
          obj.cfi.startsWith('epubcfi(') && obj.cfi.endsWith(')') ? obj.cfi : undefined;
        out[k] = { color: obj.color, style: obj.style, ...(cfi ? { cfi } : {}) };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveNoteHighlightStyle(
  noteId: string,
  appearance: NoteHighlightAppearance
): Record<string, NoteHighlightAppearance> {
  const current = loadNoteHighlightStyles();
  // Recoloring a note from the bookshelf only supplies its new appearance.
  const next = { ...current, [noteId]: { ...current[noteId], ...appearance } };
  const storage = getSafeWebStorage();
  if (storage) {
    try {
      storage.setItem(NOTE_STYLES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  return next;
}

export function removeNoteHighlightStyle(
  noteId: string
): Record<string, NoteHighlightAppearance> {
  const current = loadNoteHighlightStyles();
  if (!(noteId in current)) return current;
  const next = { ...current };
  delete next[noteId];
  const storage = getSafeWebStorage();
  if (storage) {
    try {
      storage.setItem(NOTE_STYLES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  return next;
}
