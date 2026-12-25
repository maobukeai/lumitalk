import type { ComicReadingDirection, ComicReadingMode } from './comicManifest';

export type ComicBentoModeKey = 'webtoon' | 'rtl' | 'ltr' | 'spread';
export type ComicWidthPresetKey = 'compact' | 'comfort' | 'full';

export interface ComicWidthPreset {
  readonly key: ComicWidthPresetKey;
  readonly label: string;
  readonly value: number;
  /** 迷你版面示意图中竖向条漫的宽度百分比 */
  readonly schematicWidthPct: number;
}

export const COMIC_BENTO_WIDTH_PRESETS: readonly ComicWidthPreset[] = [
  { key: 'compact', label: '紧凑', value: 720, schematicWidthPct: 54 },
  { key: 'comfort', label: '适中', value: 860, schematicWidthPct: 74 },
  { key: 'full', label: '铺满', value: 0, schematicWidthPct: 94 },
] as const;

export interface ComicBentoModeMeta {
  readonly key: ComicBentoModeKey;
  readonly label: string;
  readonly shortCaption: string;
  readonly gestureHint: string;
}

export const COMIC_BENTO_MODES: readonly ComicBentoModeMeta[] = [
  {
    key: 'webtoon',
    label: '条漫',
    shortCaption: '竖向无缝',
    gestureHint: '上下顺滑滚动 · 自动衔接话末',
  },
  {
    key: 'rtl',
    label: '日漫 RTL',
    shortCaption: '右向左翻',
    gestureHint: '点画面左侧下一页 · 还原日漫翻页',
  },
  {
    key: 'ltr',
    label: '单页 LTR',
    shortCaption: '左向右翻',
    gestureHint: '点画面右侧下一页 · 常规左向阅读',
  },
  {
    key: 'spread',
    label: '双页',
    shortCaption: '宽屏对开',
    gestureHint: '宽屏/横屏自动展开双页跨页视图',
  },
] as const;

export function resolveBentoModeKey(
  mode: ComicReadingMode,
  direction: ComicReadingDirection
): ComicBentoModeKey {
  if (mode === 'webtoon') return 'webtoon';
  if (mode === 'spread') return 'spread';
  return direction === 'ltr' ? 'ltr' : 'rtl';
}

export function resolveBentoModePatch(
  key: ComicBentoModeKey
): { readonly mode: ComicReadingMode; readonly direction?: ComicReadingDirection } {
  switch (key) {
    case 'webtoon':
      return { mode: 'webtoon' };
    case 'rtl':
      return { mode: 'single', direction: 'rtl' };
    case 'ltr':
      return { mode: 'single', direction: 'ltr' };
    case 'spread':
      return { mode: 'spread' };
  }
}

export function resolveWebtoonWidthKey(webtoonMaxWidth: number): ComicWidthPresetKey {
  if (webtoonMaxWidth === 0) return 'full';
  if (webtoonMaxWidth > 0 && webtoonMaxWidth <= 760) return 'compact';
  return 'comfort';
}

export function resolveWebtoonWidthIndex(webtoonMaxWidth: number): number {
  const key = resolveWebtoonWidthKey(webtoonMaxWidth);
  return COMIC_BENTO_WIDTH_PRESETS.findIndex((item) => item.key === key);
}

export function resolveSchematicWidthPct(webtoonMaxWidth: number): number {
  const key = resolveWebtoonWidthKey(webtoonMaxWidth);
  const found = COMIC_BENTO_WIDTH_PRESETS.find((item) => item.key === key);
  return found ? found.schematicWidthPct : 74;
}
