import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  buildVirtualFoliateBook,
  type FoliateVirtualBook,
} from './foliateBookAdapter';
import {
  HIGHLIGHT_COLORS,
  PAPER_TEXTURE_OPTIONS,
  READER_FONT_STACKS,
  WEREAD_PRESET_THEME_LIST,
  WEREAD_THEMES,
  computeContrastRatio,
  isNightPaperTheme,
  loadNoteHighlightStyles,
  loadReaderVisualPrefs,
  removeNoteHighlightStyle,
  resolveWeReadTheme,
  saveNoteHighlightStyle,
  saveReaderVisualPrefs,
  type DesktopReaderLayout,
  type HighlightColorKey,
  type HighlightStyleKey,
  type MobileReaderFlow,
  type NoteHighlightAppearance,
  type PaperTexturePreset,
  type ReaderExtendedFontFamily,
  type ReaderVisualPrefs,
  type WeReadPaperTheme,
} from './readerVisualPrefs';
import type {
  ReaderLineHeightPreset,
  ReadingNoteItem,
} from '../../state/useAppStore';
import { buildWebnovelTocEntries } from '../../domain/webnovelDirectory';
import type { WeReadFoliateReaderProps } from './WeReadFoliateReader';
import {
  IconBack,
  IconBookmark,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconChevronUp,
  IconClose,
  IconColumns,
  IconHeadphones,
  IconLock,
  IconMic,
  IconMoon,
  IconMore,
  IconQuiz,
  IconSearch,
  IconShield,
  IconSpark,
  IconSun,
  IconToc,
} from './ReaderIcons';
import {
  buildTintedFrostedTokens,
  FROSTED_GLASS_SHARED_CSS,
  FROSTED_GLASS_THEMES,
  getWebFrostedSurfaceCss,
} from './frostedGlass';
import { useAppTheme } from '../useAppTheme';

interface FoliateOverlayerStatic {
  squiggly: (rects: DOMRectList | DOMRect[], opts?: Record<string, unknown>) => SVGElement;
  highlight: (rects: DOMRectList | DOMRect[], opts?: Record<string, unknown>) => SVGElement;
  underline: (rects: DOMRectList | DOMRect[], opts?: Record<string, unknown>) => SVGElement;
}

interface FoliateRendererLike {
  getAttribute: (name: string) => string | null;
  hasAttribute: (name: string) => boolean;
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
  setStyles?: (css: string) => void;
  getContents?: () => Array<{ doc?: Document; index: number; overlayer?: unknown }>;
  scrollToAnchor?: (anchor: unknown, select?: boolean) => void;
  page?: number;
  pages?: number;
  scrolled?: boolean;
  addEventListener?: (type: string, listener: EventListener) => void;
}

interface FoliateViewElement extends HTMLElement {
  renderer?: FoliateRendererLike;
  open: (book: FoliateVirtualBook) => Promise<void>;
  init: (opts?: { lastLocation?: string; showTextStart?: boolean }) => Promise<void>;
  close: () => void;
  goTo: (target: string | number) => Promise<unknown>;
  goToFraction: (frac: number) => Promise<void>;
  goLeft: () => Promise<void>;
  goRight: () => Promise<void>;
  getCFI: (index: number, range?: Range) => string;
  deselect: () => void;
  addAnnotation: (annotation: Record<string, unknown>, remove?: boolean) => Promise<unknown>;
  deleteAnnotation: (annotation: Record<string, unknown>) => Promise<unknown>;
}

interface ActiveSelectionState {
  cardId: string;
  sectionIndex: number;
  paraIdx: number | null;
  text: string;
  cfi: string;
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number };
  existingNote: ReadingNoteItem | null;
}

const LINE_HEIGHT_MAP: Record<ReaderLineHeightPreset, number> = {
  compact: 1.62,
  standard: 1.85,
  relaxed: 2.08,
};

let foliateLoaderPromise: Promise<{ Overlayer: FoliateOverlayerStatic }> | null = null;

export function isDomWebViewAvailable(): boolean {
  return true;
}

function dynamicImportUrl(url: string): Promise<Record<string, unknown>> {
  const importer = new Function('u', 'return import(u)') as (
    u: string
  ) => Promise<Record<string, unknown>>;
  return importer(url);
}

function loadFoliateModules(): Promise<{ Overlayer: FoliateOverlayerStatic }> {
  const preloaded = (
    globalThis as {
      __LUMITALK_FOLIATE_PRELOADED__?: { Overlayer?: FoliateOverlayerStatic };
    }
  ).__LUMITALK_FOLIATE_PRELOADED__;
  if (preloaded?.Overlayer) {
    foliateLoaderPromise = Promise.resolve({ Overlayer: preloaded.Overlayer });
    return foliateLoaderPromise;
  }
  if (!foliateLoaderPromise) {
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : '';
    const viewUrl = `${origin}/vendor/foliate-js/view.js`;
    const overlayerUrl = `${origin}/vendor/foliate-js/overlayer.js`;
    foliateLoaderPromise = Promise.all([
      dynamicImportUrl(viewUrl),
      dynamicImportUrl(overlayerUrl),
    ])
      .then(([, overlayerMod]) => ({
        Overlayer: overlayerMod.Overlayer as FoliateOverlayerStatic,
      }))
      .catch((err) => {
        foliateLoaderPromise = null;
        throw err;
      });
  }
  return foliateLoaderPromise;
}

function findTextRangeInDoc(doc: Document, phrase: string): Range | null {
  const clean = phrase.trim();
  if (!clean || !doc.body) return null;
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  let full = '';
  const offsets: Array<{ node: Text; start: number; end: number }> = [];
  let n: Node | null;
  while ((n = walker.nextNode())) {
    const t = n as Text;
    const val = t.nodeValue ?? '';
    if (!val) continue;
    const start = full.length;
    full += val;
    offsets.push({ node: t, start, end: full.length });
    nodes.push(t);
  }
  if (nodes.length === 0) return null;

  let hitIdx = full.indexOf(clean);
  let matchLen = clean.length;
  if (hitIdx < 0 && clean.length > 18) {
    const prefix = clean.slice(0, 18);
    hitIdx = full.indexOf(prefix);
    matchLen = Math.min(clean.length, full.length - Math.max(0, hitIdx));
  }
  if (hitIdx < 0) return null;

  const endIdx = hitIdx + matchLen;
  const startEntry = offsets.find((o) => hitIdx >= o.start && hitIdx < o.end);
  const endEntry = offsets.find((o) => endIdx > o.start && endIdx <= o.end);
  if (!startEntry || !endEntry) return null;

  try {
    const range = doc.createRange();
    range.setStart(startEntry.node, hitIdx - startEntry.start);
    range.setEnd(endEntry.node, endIdx - endEntry.start);
    return range;
  } catch {
    return null;
  }
}

function getRangeViewportRect(range: Range): ActiveSelectionState['rect'] {
  const doc = range.startContainer.ownerDocument;
  const frame = doc?.defaultView?.frameElement as HTMLElement | null;
  const fRect = frame ? frame.getBoundingClientRect() : { left: 0, top: 0 };
  const r = range.getBoundingClientRect();
  return {
    left: fRect.left + r.left,
    top: fRect.top + r.top,
    right: fRect.left + r.right,
    bottom: fRect.top + r.bottom,
    width: r.width,
    height: r.height,
  };
}

function createHitWrappedDraw(
  Overlayer: FoliateOverlayerStatic,
  style: HighlightStyleKey,
  colorHex: string
) {
  return (rects: DOMRectList | DOMRect[], opts?: Record<string, unknown>) => {
    const svgNS = 'http://www.w3.org/2000/svg';
    const wrapper = document.createElementNS(svgNS, 'g');
    const fn =
      style === 'highlight'
        ? Overlayer.highlight
        : style === 'underline'
          ? Overlayer.underline
          : Overlayer.squiggly;
    const visual = fn(rects, {
      ...(opts ?? {}),
      color: colorHex,
      width: style === 'squiggly' ? 1.8 : 2,
    });
    wrapper.appendChild(visual);
    // 透明整行命中层：点在波浪线/底线上方的文字任意位置也能轻松唤起编辑/删除气泡
    for (const r of Array.from(rects)) {
      const hitRect = document.createElementNS(svgNS, 'rect');
      hitRect.setAttribute('x', String(r.left));
      hitRect.setAttribute('y', String(r.top));
      hitRect.setAttribute('width', String(r.width));
      hitRect.setAttribute('height', String(r.height));
      hitRect.setAttribute('fill', 'transparent');
      wrapper.appendChild(hitRect);
    }
    return wrapper;
  };
}

const STYLE_TAG_ID = 'lumitalk-weread-foliate-css';

function ensureReaderStyleTag(): void {
  if (typeof document === 'undefined') return;
  let style = document.getElementById(STYLE_TAG_ID) as HTMLStyleElement | null;
  if (!style) {
    style = document.createElement('style');
    style.id = STYLE_TAG_ID;
    document.head.appendChild(style);
  }
  style.textContent = `
.lt-wr-shell,
.lt-wr-shell *,
.lt-wr-shell *::before,
.lt-wr-shell *::after {
  box-sizing: border-box;
}
.lt-wr-shell {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  display: flex;
  overflow: hidden;
  font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, sans-serif;
  transition: background-color 0.22s ease, color 0.22s ease;
}
.lt-wr-dimmer {
  position: absolute;
  inset: 0;
  background: #080807;
  pointer-events: none;
  z-index: 48;
}
.lt-wr-sidebar {
  width: 292px;
  flex-shrink: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  z-index: 20;
  user-select: none;
  transition: margin-left 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
}
.lt-wr-sidebar.collapsed {
  margin-left: -292px;
  opacity: 0;
  pointer-events: none;
}
.lt-wr-main {
  flex: 1;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  position: relative;
}
.lt-wr-main.desktop {
  padding: 0 84px 18px 28px;
}
.lt-wr-main.mobile {
  padding: 0;
}
.lt-wr-paper {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: clip;
  transition: max-width 0.24s ease, background-color 0.22s ease;
}
.lt-wr-paper.desktop {
  border-radius: 14px;
}
.lt-wr-paper.desktop.single-col {
  max-width: 790px;
}
.lt-wr-foliate-host {
  flex: 1;
  min-height: 0;
  width: 100%;
  position: relative;
  overflow: hidden;
}
.lt-wr-foliate-host foliate-view {
  display: block;
  width: 100%;
  height: 100%;
}
.lt-wr-controls {
  position: absolute;
  right: 18px;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  flex-direction: column;
  gap: 12px;
  z-index: 26;
  user-select: none;
}
.lt-wr-ctrl-btn {
  position: relative;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: transform 0.14s ease, border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
}
.lt-wr-ctrl-btn:hover {
  transform: translateY(-1px);
}
.lt-wr-ctrl-btn::after {
  content: attr(data-tip);
  position: absolute;
  right: 54px;
  top: 50%;
  transform: translateY(-50%) translateX(4px);
  background: #1F2422;
  color: #F6F3EC;
  font-size: 12px;
  font-weight: 600;
  padding: 5px 10px;
  border-radius: 8px;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transition: all 0.14s ease;
  box-shadow: 0 6px 16px rgba(0,0,0,0.22);
}
.lt-wr-ctrl-btn:hover::after {
  opacity: 1;
  transform: translateY(-50%) translateX(0);
}
.lt-wr-range {
  -webkit-appearance: none;
  appearance: none;
  height: 4px;
  border-radius: 2px;
  outline: none;
  cursor: pointer;
}
.lt-wr-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  background: var(--lt-accent, #195E47);
  border: 2.5px solid var(--lt-surface, #FFF);
  box-shadow: 0 2px 6px rgba(0,0,0,0.22);
}
.lt-wr-popover {
  position: fixed;
  z-index: 55;
  max-width: calc(100vw - 20px);
  border-radius: 16px;
  padding: 8px 9px;
  backdrop-filter: blur(28px) saturate(195%);
  -webkit-backdrop-filter: blur(28px) saturate(195%);
  box-shadow: 0 14px 36px rgba(0,0,0,0.32), inset 0 1px 0 rgba(255,255,255,0.22);
  border: 1px solid rgba(255,255,255,0.16);
  display: flex;
  flex-direction: column;
  gap: 6px;
  user-select: none;
  animation: ltWrPopIn 0.15s cubic-bezier(0.22, 1, 0.36, 1);
}
@keyframes ltWrPopIn {
  from { opacity: 0; transform: translateY(5px) scale(0.96); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.lt-wr-scroll::-webkit-scrollbar { width: 5px; }
.lt-wr-scroll::-webkit-scrollbar-thumb { background: rgba(128,128,128,0.24); border-radius: 4px; }
${FROSTED_GLASS_SHARED_CSS}
.lt-wr-paper-tex {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 12;
  transition: opacity 0.28s ease;
}
.lt-wr-paper-tex-xuan {
  background-image:
    radial-gradient(120% 105% at 50% 45%, transparent 56%, rgba(128, 96, 56, 0.14) 100%),
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0.15'/%3E%3C/filter%3E%3Crect width='180' height='180' filter='url(%23n)' opacity='0.34'/%3E%3C/svg%3E");
}
.lt-wr-paper-tex-linen {
  background-image:
    radial-gradient(112% 102% at 50% 50%, transparent 48%, rgba(108, 74, 34, 0.24) 100%),
    repeating-linear-gradient(0deg, rgba(110, 82, 46, 0.055) 0px, rgba(110, 82, 46, 0.055) 1px, transparent 1px, transparent 4px),
    repeating-linear-gradient(90deg, rgba(110, 82, 46, 0.042) 0px, rgba(110, 82, 46, 0.042) 1px, transparent 1px, transparent 6px),
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Cfilter id='f'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.58' numOctaves='4' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0.28'/%3E%3C/filter%3E%3Crect width='200' height='200' filter='url(%23f)' opacity='0.44'/%3E%3C/svg%3E");
}
.lt-wr-paper-tex-dark {
  mix-blend-mode: soft-light;
}
.lt-wr-paper-tex-light {
  mix-blend-mode: multiply;
}
.lt-wr-warmth-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 47;
  background: #FF9C3B;
  mix-blend-mode: multiply;
  transition: opacity 0.14s linear;
}
.lt-wr-theme-rail {
  display: flex;
  flex-direction: row;
  align-items: stretch;
  gap: 8px;
  overflow-x: auto;
  overflow-y: visible;
  padding: 4px 2px 6px;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
  scroll-snap-type: x proximity;
}
.lt-wr-theme-rail::-webkit-scrollbar {
  display: none;
}
.lt-wr-theme-card {
  position: relative;
  flex: 0 0 64px;
  width: 64px;
  border-radius: 11px;
  padding: 7px 6px 6px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  cursor: pointer;
  scroll-snap-align: start;
  transition: transform 0.14s ease, box-shadow 0.16s ease, border-color 0.16s ease;
}
.lt-wr-theme-card:hover {
  transform: translateY(-1px);
}
`;
  if (!style.parentNode) document.head.appendChild(style);
}

export function WeReadFoliateReader(
  props: WeReadFoliateReaderProps
): React.JSX.Element {
  const {
    book,
    flatSections,
    activeCard,
    activeChapter,
    activeGlobalIndex,
    readerFontSize,
    readerLineHeight,
    readerFontFamily,
    readerNightMode,
    bookmarkedCardIds,
    completedCardIds,
    bookReadingNotes,
    audiobookOpen,
    audiobookParagraphIndex,
    audiobookSpeaking,
    locateSpeakingNonce = 0,
    modalOpen = false,
    searchLocate,
    initialTocOpen,
    canRefineChapter,
    distillingChapter,
    onBack,
    onNavigateSection,
    onSyncSectionFromEngine,
    onVisibleParagraphChange,
    onSpeakingVisibilityChange,
    onSetFontSize,
    onSetLineHeight,
    onSetFontFamily,
    onToggleNightMode,
    onToggleBookmark,
    onOpenSearch,
    onStepSearchHit,
    onClearSearchLocate,
    onToggleAudiobook,
    onJumpToAudiobookParagraph,
    onAskAi,
    onPractice,
    onSaveHighlightNote,
    onUpdateHighlightNote,
    onDeleteHighlightNote,
    onEditNoteInModal,
    onToggleLocalOnly,
    onRequestDistillChapter,
    onOpenQuiz,
    onMarkSectionRead,
    onShowToast,
    webnovelContinuation,
    webnovelDirectory,
    webnovelPendingChapterIndex,
    onOpenWebnovelChapter,
  } = props;

  useEffect(() => {
    ensureReaderStyleTag();
  }, []);

  // ---- 响应式双端判定（容器 >= 900px 桌面微信读书 Web × Readest；< 900px 手机微信读书 App） ----
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [paperCardWidth, setPaperCardWidth] = useState<number>(1000);
  const isDesktop = viewportWidth >= 900;

  useEffect(() => {
    const el = shellRef.current;
    if (el && typeof ResizeObserver !== 'undefined') {
      let rafId = 0;
      const update = () => {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          if (el.clientWidth > 0) setViewportWidth(el.clientWidth);
        });
      };
      if (el.clientWidth > 0) setViewportWidth(el.clientWidth);
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
        ro.disconnect();
      };
    }
    if (typeof window === 'undefined') return;
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // ---- 视觉偏好（5 套护眼纸张 / 排版模式 / 亮度 / 缩进 / 楷体 / 划线样式） ----
  const [visualPrefs, setVisualPrefs] = useState<ReaderVisualPrefs>(() =>
    loadReaderVisualPrefs()
  );
  const [noteStyles, setNoteStyles] = useState<
    Record<string, NoteHighlightAppearance>
  >(() => loadNoteHighlightStyles());

  const updateVisualPrefs = useCallback(
    (patch: Partial<ReaderVisualPrefs>) => {
      setVisualPrefs((prev) => {
        const next = { ...prev, ...patch };
        saveReaderVisualPrefs(next);
        return next;
      });
    },
    []
  );

  const { isDark: appIsDark, palette: appPalette } = useAppTheme();
  const activeThemeKey: WeReadPaperTheme = readerNightMode
    ? visualPrefs.nightPaperTheme
    : visualPrefs.dayPaperTheme;
  const theme = useMemo(
    () => resolveWeReadTheme(activeThemeKey, visualPrefs.customColors),
    [activeThemeKey, visualPrefs.customColors]
  );
  const chromeDark = appIsDark || theme.isDark;
  const chromeRim = chromeDark ? appPalette.specularRim : appPalette.hairlineStrong;
  const webGlassBlur: React.CSSProperties = {
    backdropFilter: 'blur(20px) saturate(160%)',
    WebkitBackdropFilter: 'blur(20px) saturate(160%)',
  };
  const glass = useMemo(() => {
    if (chromeDark && !theme.isDark) {
      return FROSTED_GLASS_THEMES.dark;
    }
    return buildTintedFrostedTokens({
      paperBg: theme.paperBg,
      isDark: theme.isDark,
      accent: theme.accent,
      warm: theme.warm,
      ink: theme.ink,
      inkMuted: theme.inkMuted,
    });
  }, [
    chromeDark,
    theme.paperBg,
    theme.isDark,
    theme.accent,
    theme.warm,
    theme.ink,
    theme.inkMuted,
  ]);
  const extendedFont: ReaderExtendedFontFamily = visualPrefs.useKaiFont
    ? 'kai'
    : readerFontFamily === 'serif'
      ? 'serif'
      : 'sans';

  const handleSelectPaperTheme = useCallback(
    (next: WeReadPaperTheme) => {
      if (isNightPaperTheme(next)) {
        updateVisualPrefs({ nightPaperTheme: next });
        if (!readerNightMode) onToggleNightMode();
        return;
      }
      updateVisualPrefs({ dayPaperTheme: next });
      if (readerNightMode) onToggleNightMode();
    },
    [readerNightMode, onToggleNightMode, updateVisualPrefs]
  );

  const handleSelectFont = useCallback(
    (font: ReaderExtendedFontFamily) => {
      if (font === 'kai') {
        updateVisualPrefs({ useKaiFont: true });
      } else {
        updateVisualPrefs({ useKaiFont: false });
        onSetFontFamily(font);
      }
    },
    [onSetFontFamily, updateVisualPrefs]
  );

  // ---- UI 局部交互态 ----
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState<boolean>(() =>
    Boolean(initialTocOpen)
  );
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(() =>
    Boolean(initialTocOpen)
  );
  const [panelTab, setPanelTab] = useState<'toc' | 'notes' | 'bookmarks' | 'tools'>('toc');
  const [desktopAaOpen, setDesktopAaOpen] = useState(false);
  const [mobileChromeOpen, setMobileChromeOpen] = useState(false);
  const [mobileAaOpen, setMobileAaOpen] = useState(false);
  const [engineReady, setEngineReady] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [bookFraction, setBookFraction] = useState<number>(0);

  // 划选浮层与写想法抽屉
  const [selection, setSelection] = useState<ActiveSelectionState | null>(null);
  const [hlColor, setHlColor] = useState<HighlightColorKey>(
    visualPrefs.defaultHlColor
  );
  const [hlStyle, setHlStyle] = useState<HighlightStyleKey>(
    visualPrefs.defaultHlStyle
  );
  const [thoughtOpen, setThoughtOpen] = useState(false);
  const [thoughtDraft, setThoughtDraft] = useState('');
  const [savingThought, setSavingThought] = useState(false);

  // ---- Refs 供异步事件安全读取最新值 ----
  const foliateHostRef = useRef<HTMLDivElement | null>(null);
  const paperCardRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<FoliateViewElement | null>(null);
  const overlayerStaticRef = useRef<FoliateOverlayerStatic | null>(null);
  const virtualBookRef = useRef<FoliateVirtualBook | null>(null);
  const renderedCfiToNoteIdRef = useRef<Map<string, string>>(new Map());
  const engineCurrentCardIdRef = useRef<string>(activeCard.id);
  const isDesktopRef = useRef(isDesktop);
  isDesktopRef.current = isDesktop;
  const mobileChromeOpenRef = useRef(mobileChromeOpen);
  mobileChromeOpenRef.current = mobileChromeOpen;
  const desktopAaOpenRef = useRef(desktopAaOpen);
  desktopAaOpenRef.current = desktopAaOpen;
  const mobileAaOpenRef = useRef(mobileAaOpen);
  mobileAaOpenRef.current = mobileAaOpen;
  const visualPrefsRef = useRef(visualPrefs);
  visualPrefsRef.current = visualPrefs;
  const flatSectionsRef = useRef(flatSections);
  flatSectionsRef.current = flatSections;
  const bookChaptersRef = useRef(book.chapters);
  bookChaptersRef.current = book.chapters;
  const webnovelDirectoryRef = useRef(webnovelDirectory);
  webnovelDirectoryRef.current = webnovelDirectory;
  const webnovelContinuationRef = useRef(webnovelContinuation);
  webnovelContinuationRef.current = webnovelContinuation;
  const webnovelPendingChapterIndexRef = useRef(webnovelPendingChapterIndex);
  webnovelPendingChapterIndexRef.current = webnovelPendingChapterIndex;
  const onOpenWebnovelChapterRef = useRef(onOpenWebnovelChapter);
  onOpenWebnovelChapterRef.current = onOpenWebnovelChapter;

  const findAdjacentUnloadedChapter = useCallback((dir: -1 | 1): number | null => {
    const dirMeta = webnovelDirectoryRef.current;
    if (!dirMeta) return null;
    const sections = flatSectionsRef.current;
    const curId = engineCurrentCardIdRef.current;
    const curIdx = sections.findIndex((s) => s.card.id === curId);
    const curSec = curIdx >= 0 ? sections[curIdx] : null;
    if (!curSec) return null;
    const neighborSec = sections[curIdx + dir];
    // 当前章内部还有同章小节时，正常翻到同章下一节/上一节
    if (neighborSec && neighborSec.chapter.chapterIndex === curSec.chapter.chapterIndex) {
      return null;
    }
    const targetChapter = curSec.chapter.chapterIndex + dir;
    if (targetChapter < 1 || targetChapter > dirMeta.totalChapters) return null;
    const alreadyLoaded = bookChaptersRef.current.some(
      (ch) => ch.chapterIndex === targetChapter && ch.cards.length > 0
    );
    return alreadyLoaded ? null : targetChapter;
  }, []);

  const handleDirectionalTurn = useCallback((dir: -1 | 1) => {
    const view = viewRef.current;
    // 引擎尚未完成初始化或正在切换/加载在线章节时忽略连续翻页，避免抢跑重置回第 1 章
    if (
      !view ||
      !engineInitializedRef.current ||
      webnovelPendingChapterIndexRef.current != null ||
      webnovelContinuationRef.current?.loading
    ) {
      return;
    }
    const renderer = view.renderer;
    const atSectionPageEdge =
      renderer &&
      !renderer.scrolled &&
      typeof renderer.page === 'number' &&
      typeof renderer.pages === 'number' &&
      renderer.pages >= 3
        ? dir > 0
          ? renderer.page >= renderer.pages - 2
          : renderer.page <= 1
        : false;
    if (atSectionPageEdge) {
      const unloadedTarget = findAdjacentUnloadedChapter(dir);
      if (unloadedTarget !== null) {
        onOpenWebnovelChapterRef.current?.(unloadedTarget);
        return;
      }
      if (dir > 0 && !webnovelDirectoryRef.current && webnovelContinuationRef.current?.hasMore) {
        const curIdx = flatSectionsRef.current.findIndex(
          (s) => s.card.id === engineCurrentCardIdRef.current
        );
        if (curIdx >= flatSectionsRef.current.length - 1) {
          webnovelContinuationRef.current.onLoadMore();
          return;
        }
      }
    }
    if (dir > 0) void view.goRight();
    else void view.goLeft();
  }, [findAdjacentUnloadedChapter]);
  const handleDirectionalTurnRef = useRef(handleDirectionalTurn);
  handleDirectionalTurnRef.current = handleDirectionalTurn;
  const bookReadingNotesRef = useRef(bookReadingNotes);
  bookReadingNotesRef.current = bookReadingNotes;
  const noteStylesRef = useRef(noteStyles);
  noteStylesRef.current = noteStyles;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const justHitAnnotationRef = useRef(false);
  const onSyncSectionRef = useRef(onSyncSectionFromEngine);
  onSyncSectionRef.current = onSyncSectionFromEngine;
  const onVisibleParagraphChangeRef = useRef(onVisibleParagraphChange);
  onVisibleParagraphChangeRef.current = onVisibleParagraphChange;
  const onSpeakingVisibilityChangeRef = useRef(onSpeakingVisibilityChange);
  onSpeakingVisibilityChangeRef.current = onSpeakingVisibilityChange;
  const modalOpenRef = useRef(modalOpen);
  modalOpenRef.current = modalOpen;
  const thoughtOpenRef = useRef(thoughtOpen);
  thoughtOpenRef.current = thoughtOpen;
  const onJumpToAudiobookParagraphRef = useRef(onJumpToAudiobookParagraph);
  onJumpToAudiobookParagraphRef.current = onJumpToAudiobookParagraph;
  const engineInitializedRef = useRef(false);
  const pendingGoToCardIdRef = useRef<string | null>(null);
  const lastScrolledSpeakKeyRef = useRef<string | null>(null);
  const lastScrolledSearchKeyRef = useRef<string | null>(null);
  const prevAudiobookOpenRef = useRef(audiobookOpen);

  // 监测纸书卡片实际宽度，准确控制双栏书脊显隐（与 foliate-paginator 断行宽度同步）
  useEffect(() => {
    const el = paperCardRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let rafId = 0;
    const update = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        setPaperCardWidth(el.clientWidth);
      });
    };
    setPaperCardWidth(el.clientWidth);
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [isDesktop, desktopSidebarOpen]);

  // ---- 构建注入到 foliate-js iframe 的实时 CSS ----
  const buildInjectedCss = useCallback((): string => {
    const t = theme;
    const ff = READER_FONT_STACKS[extendedFont];
    const lh = LINE_HEIGHT_MAP[readerLineHeight] ?? 1.85;
    const clampedSize = Math.max(14, Math.min(28, readerFontSize));
    return `
      @namespace epub "http://www.idpf.org/2007/ops";
      html, body {
        background: transparent !important;
        color: ${t.ink} !important;
        font-family: ${ff} !important;
        font-size: ${clampedSize}px !important;
        line-height: ${lh} !important;
        -webkit-font-smoothing: antialiased;
      }
      p, li, blockquote, dd {
        font-family: ${ff} !important;
        font-size: ${clampedSize}px !important;
        line-height: ${lh} !important;
        text-align: justify !important;
        text-indent: ${visualPrefs.indent ? '2em' : '0'} !important;
        line-break: strict;
      }
      .lt-kicker { color: ${t.accent} !important; }
      .lt-title, .lt-subheading, h1, h2, h3 {
        color: ${t.ink} !important;
        text-indent: 0 !important;
      }
      .lt-lead {
        border-left-color: ${t.accent} !important;
        color: ${t.inkMuted} !important;
      }
      [data-para-idx].lt-speaking-active {
        background: ${t.accentSoft} !important;
        box-shadow: -6px 0 0 ${t.accentSoft}, 6px 0 0 ${t.accentSoft};
      }
      .lt-audiobook-mode [data-para-idx] {
        cursor: pointer !important;
        border-radius: 6px;
        transition: background 0.09s ease, box-shadow 0.09s ease;
      }
      .lt-audiobook-mode [data-para-idx]:hover:not(.lt-speaking-active) {
        background: ${t.isDark ? 'rgba(92, 224, 174, 0.10)' : 'rgba(20, 108, 86, 0.07)'} !important;
        box-shadow: -6px 0 0 ${t.isDark ? 'rgba(92, 224, 174, 0.10)' : 'rgba(20, 108, 86, 0.07)'}, 6px 0 0 ${t.isDark ? 'rgba(92, 224, 174, 0.10)' : 'rgba(20, 108, 86, 0.07)'};
      }
      [data-para-idx].lt-search-active {
        background: rgba(242, 178, 86, 0.28) !important;
        box-shadow: -6px 0 0 rgba(242, 178, 86, 0.28), 6px 0 0 rgba(242, 178, 86, 0.28);
      }
      a:link { color: ${t.accent} !important; }
      ::selection {
        background: ${t.selBg} !important;
        color: ${t.selInk} !important;
      }
    `;
  }, [theme, extendedFont, readerLineHeight, readerFontSize, visualPrefs.indent]);

  // ---- 应用 foliate-js 布局属性与样式 ----
  const syncFoliateLayoutAndStyles = useCallback(() => {
    const view = viewRef.current;
    const renderer = view?.renderer;
    if (!renderer) return;
    const setAttrIfChanged = (name: string, value: string) => {
      if (renderer.getAttribute(name) !== value) {
        renderer.setAttribute(name, value);
      }
    };
    if (!isDesktop) {
      setAttrIfChanged('flow', visualPrefs.mobileFlow);
      setAttrIfChanged('max-column-count', '1');
      setAttrIfChanged('max-inline-size', '640px');
      setAttrIfChanged('margin', '18px');
      setAttrIfChanged('gap', '5%');
      if (visualPrefs.mobileFlow === 'paginated') {
        if (!renderer.hasAttribute('animated')) renderer.setAttribute('animated', '');
      } else if (renderer.hasAttribute('animated')) {
        renderer.removeAttribute('animated');
      }
    } else {
      const isScroll = visualPrefs.desktopLayout === 'scroll';
      const isSpread = visualPrefs.desktopLayout === 'spread';
      setAttrIfChanged('flow', isScroll ? 'scrolled' : 'paginated');
      setAttrIfChanged('max-column-count', isSpread ? '2' : '1');
      setAttrIfChanged('max-inline-size', isSpread ? '560px' : '690px');
      setAttrIfChanged('margin', isScroll ? '34px' : '42px');
      setAttrIfChanged('gap', isSpread ? '7%' : '6%');
      if (!isScroll) {
        if (!renderer.hasAttribute('animated')) renderer.setAttribute('animated', '');
      } else if (renderer.hasAttribute('animated')) {
        renderer.removeAttribute('animated');
      }
    }
    renderer.setStyles?.(buildInjectedCss());
  }, [isDesktop, visualPrefs.desktopLayout, visualPrefs.mobileFlow, buildInjectedCss]);

  // ---- 将已保存读书笔记渲染为真实 foliate-js SVG 波浪线/荧光高亮（串行队列防并发删插重影） ----
  const highlightPaintQueueRef = useRef<Promise<void>>(Promise.resolve());
  const activeHighlightStateRef = useRef({
    activeCardId: activeCard.id,
    audiobookOpen,
    audiobookSpeaking,
    audiobookParagraphIndex,
    searchLocate,
  });
  activeHighlightStateRef.current = {
    activeCardId: activeCard.id,
    audiobookOpen,
    audiobookSpeaking,
    audiobookParagraphIndex,
    searchLocate,
  };

  const extractVisibleParagraphIndex = useCallback(
    (range: Range | null | undefined, doc: Document | null | undefined): number | null => {
      const readIdxFromNode = (node: Node | null | undefined): number | null => {
        if (!node) return null;
        const el =
          node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
        const paraEl = el?.closest?.('[data-para-idx]') as HTMLElement | null;
        const raw = paraEl?.getAttribute?.('data-para-idx');
        if (raw !== null && raw !== undefined && raw !== '') {
          const parsed = Number(raw);
          if (Number.isFinite(parsed) && parsed >= 0) return parsed;
        }
        return null;
      };

      if (range) {
        const direct = readIdxFromNode(range.startContainer);
        if (direct !== null) return direct;
        const ownerDoc =
          doc ??
          (range.startContainer.nodeType === 9
            ? (range.startContainer as Document)
            : range.startContainer.ownerDocument);
        if (ownerDoc) {
          const paras = ownerDoc.querySelectorAll('[data-para-idx]');
          for (let i = 0; i < paras.length; i += 1) {
            const p = paras[i] as HTMLElement;
            try {
              // 找到第一个与当前可见 Range 相交或位于其起始位置之后的段落
              if (range.intersectsNode(p) || range.comparePoint(p, 0) >= 0) {
                const raw = p.getAttribute('data-para-idx');
                const parsed = raw !== null ? Number(raw) : NaN;
                if (Number.isFinite(parsed) && parsed >= 0) return parsed;
              }
            } catch {
              // ignore cross-document compare errors
            }
          }
        }
      }
      return null;
    },
    []
  );

  const isElementInVisibleRange = useCallback(
    (el: HTMLElement): boolean => {
      const lastRange = (
        viewRef.current as unknown as { lastLocation?: { range?: Range } } | null
      )?.lastLocation?.range;
      if (!lastRange) return false;
      try {
        // 段落起点在当前可见 range 内，或段落与当前页相交，则说明已在视野内，无需强行重滚
        return lastRange.comparePoint(el, 0) === 0 || lastRange.intersectsNode(el);
      } catch {
        return false;
      }
    },
    []
  );

  const applyActiveParagraphClasses = useCallback(
    (doc: Document, sectionIndex: number) => {
      const sec = flatSectionsRef.current[sectionIndex];
      if (!sec) return;
      doc.querySelectorAll('.lt-speaking-active').forEach((el) =>
        el.classList.remove('lt-speaking-active')
      );
      doc.querySelectorAll('.lt-search-active').forEach((el) =>
        el.classList.remove('lt-search-active')
      );
      const st = activeHighlightStateRef.current;
      doc.documentElement.classList.toggle(
        'lt-audiobook-mode',
        Boolean(st.audiobookOpen && sec.card.id === st.activeCardId)
      );
      if (sec.card.id !== st.activeCardId) return;
      if (st.audiobookOpen && st.audiobookSpeaking) {
        const speakEl = doc.getElementById(`p-${st.audiobookParagraphIndex}`);
        if (speakEl) {
          speakEl.classList.add('lt-speaking-active');
          const scrollKey = `${sec.card.id}::${st.audiobookParagraphIndex}`;
          if (
            lastScrolledSpeakKeyRef.current !== scrollKey &&
            !isElementInVisibleRange(speakEl)
          ) {
            lastScrolledSpeakKeyRef.current = scrollKey;
            viewRef.current?.renderer?.scrollToAnchor?.(speakEl, false);
          }
        }
      }
      if (st.searchLocate && st.searchLocate.cardId === st.activeCardId) {
        const hitEl = doc.getElementById(`p-${st.searchLocate.index}`);
        if (hitEl) {
          hitEl.classList.add('lt-search-active');
          const searchKey = `${sec.card.id}::${st.searchLocate.index}::${st.searchLocate.query}`;
          if (lastScrolledSearchKeyRef.current !== searchKey) {
            lastScrolledSearchKeyRef.current = searchKey;
            viewRef.current?.renderer?.scrollToAnchor?.(hitEl, false);
          }
        }
      }
    },
    [isElementInVisibleRange]
  );

  const paintHighlightsForSection = useCallback((sectionIndex: number): Promise<void> => {
    const task = highlightPaintQueueRef.current.then(async () => {
      const view = viewRef.current;
      if (!view?.renderer?.getContents) return;
      const entry = view.renderer.getContents().find((c) => c.index === sectionIndex);
      if (!entry?.doc) return;
      const section = flatSectionsRef.current[sectionIndex];
      if (!section) return;

      // 先清理该节旧的注释映射
      for (const [cfi, noteId] of Array.from(renderedCfiToNoteIdRef.current.entries())) {
        const note = bookReadingNotesRef.current.find((n) => n.id === noteId);
        if (!note || note.cardId === section.card.id) {
          try {
            await view.deleteAnnotation({ value: cfi });
          } catch {
            // ignore
          }
          renderedCfiToNoteIdRef.current.delete(cfi);
        }
      }

      const sectionNotes = bookReadingNotesRef.current.filter(
        (n) => n.cardId === section.card.id && n.passage.trim().length >= 2
      );
      for (const note of sectionNotes) {
        const range = findTextRangeInDoc(entry.doc, note.passage);
        if (!range) continue;
        try {
          const cfi = view.getCFI(sectionIndex, range);
          const app = noteStylesRef.current[note.id] ?? {
            color: visualPrefsRef.current.defaultHlColor,
            style: visualPrefsRef.current.defaultHlStyle,
          };
          renderedCfiToNoteIdRef.current.set(cfi, note.id);
          await view.addAnnotation({
            value: cfi,
            noteId: note.id,
            color: app.color,
            style: app.style,
          });
        } catch {
          // ignore unresolvable range
        }
      }
    });
    highlightPaintQueueRef.current = task.catch(() => undefined);
    return task;
  }, []);

  // ---- 挂载并打开真实 foliate-js 引擎 ----
  const bookStructureKey = useMemo(
    () => `${book.id}::${flatSections.length}`,
    [book.id, flatSections.length]
  );

  useEffect(() => {
    let cancelled = false;
    const host = foliateHostRef.current;
    if (!host || flatSections.length === 0) return;

    setEngineReady(false);
    setEngineError(null);

    const mountEngine = async () => {
      try {
        const { Overlayer } = await loadFoliateModules();
        if (cancelled) return;
        overlayerStaticRef.current = Overlayer;

        if (viewRef.current) {
          try {
            viewRef.current.close();
          } catch {
            // ignore
          }
          viewRef.current.remove();
          viewRef.current = null;
        }
        if (virtualBookRef.current) {
          virtualBookRef.current.destroy();
          virtualBookRef.current = null;
        }
        renderedCfiToNoteIdRef.current.clear();

        const vBook = buildVirtualFoliateBook({
          id: book.id,
          title: book.title,
          author: book.author,
          chapters: book.chapters,
          sections: flatSectionsRef.current,
        });
        virtualBookRef.current = vBook;

        const view = document.createElement('foliate-view') as FoliateViewElement;
        host.innerHTML = '';
        host.appendChild(view);
        viewRef.current = view;

        let wheelLock = 0;

        view.addEventListener('load', (ev: Event) => {
          const { doc, index } = (ev as CustomEvent<{ doc: Document; index: number }>).detail;
          if (!doc) return;
          applyActiveParagraphClasses(doc, index);

          let down: {
            x: number;
            y: number;
            hadSel: boolean;
            hadPop: boolean;
          } | null = null;

          doc.addEventListener('mousedown', (e: MouseEvent) => {
            const sel = doc.defaultView?.getSelection();
            down = {
              x: e.screenX,
              y: e.screenY,
              hadSel: Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0),
              hadPop: Boolean(selectionRef.current),
            };
          });

          const handleSelectionEnd = () => {
            setTimeout(() => {
              const sel = doc.defaultView?.getSelection();
              if (!sel || sel.isCollapsed) return;
              const text = sel.toString().replace(/\s+/g, ' ').trim();
              if (text.length < 2) return;
              const range = sel.getRangeAt(0);
              const section = flatSectionsRef.current[index];
              if (!section) return;
              const node = range.startContainer;
              const el = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
              const paraEl = el?.closest?.('[data-para-idx]');
              const paraIdxRaw = paraEl?.getAttribute('data-para-idx');
              const paraIdx =
                paraIdxRaw !== null && paraIdxRaw !== undefined && Number.isFinite(Number(paraIdxRaw))
                  ? Number(paraIdxRaw)
                  : null;
              const cfi = view.getCFI(index, range);
              const rect = getRangeViewportRect(range);
              const existingNote =
                bookReadingNotesRef.current.find(
                  (n) => n.cardId === section.card.id && n.passage.trim() === text
                ) ?? null;
              if (existingNote) {
                const app = noteStylesRef.current[existingNote.id];
                if (app) {
                  setHlColor(app.color);
                  setHlStyle(app.style);
                }
              }
              setDesktopAaOpen(false);
              setMobileAaOpen(false);
              setSelection({
                cardId: section.card.id,
                sectionIndex: index,
                paraIdx,
                text,
                cfi,
                rect,
                existingNote,
              });
            }, 24);
          };

          doc.addEventListener('mouseup', handleSelectionEnd);
          doc.addEventListener('touchend', handleSelectionEnd);

          doc.addEventListener('click', (e: MouseEvent) => {
            if (justHitAnnotationRef.current) return;
            const target = e.target as HTMLElement | null;
            if (target?.closest?.('a[href]')) return;

            const sel = doc.defaultView?.getSelection();
            const hasSelNow = Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
            const moved = down ? Math.hypot(e.screenX - down.x, e.screenY - down.y) : 0;
            const hadPop = Boolean(down?.hadPop || down?.hadSel);
            down = null;
            if (moved > 6 || hasSelNow) return;
            if (hadPop) {
              setSelection(null);
              return;
            }
            if (desktopAaOpenRef.current) {
              setDesktopAaOpen(false);
              return;
            }
            if (mobileAaOpenRef.current) {
              setMobileAaOpen(false);
              return;
            }
            const hlState = activeHighlightStateRef.current;
            const currentSection = flatSectionsRef.current[index];
            if (
              hlState.audiobookOpen &&
              currentSection &&
              currentSection.card.id === hlState.activeCardId &&
              onJumpToAudiobookParagraphRef.current
            ) {
              const paraEl = target?.closest?.('[data-para-idx], .lt-para[id^="p-"]') as HTMLElement | null;
              const attrIdx = paraEl?.getAttribute?.('data-para-idx');
              const idMatch = paraEl?.id?.match(/^p-(\d+)$/);
              const rawIdx = attrIdx ?? idMatch?.[1] ?? null;
              if (rawIdx !== null) {
                const clickedIdx = Number(rawIdx);
                if (
                  Number.isFinite(clickedIdx) &&
                  (clickedIdx !== hlState.audiobookParagraphIndex || !hlState.audiobookSpeaking)
                ) {
                  if (mobileChromeOpenRef.current) {
                    setMobileChromeOpen(false);
                  }
                  onJumpToAudiobookParagraphRef.current(clickedIdx);
                  return;
                }
              }
            }
            if (!isDesktopRef.current) {
              if (mobileChromeOpenRef.current) {
                setMobileChromeOpen(false);
                return;
              }
              if (visualPrefsRef.current.mobileFlow === 'scrolled') {
                setMobileChromeOpen(true);
                return;
              }
              const cardRect = paperCardRef.current?.getBoundingClientRect();
              const frame = doc.defaultView?.frameElement as HTMLElement | null;
              const fRect = frame ? frame.getBoundingClientRect() : cardRect;
              if (cardRect && fRect && cardRect.width > 0) {
                const vx = fRect.left + e.clientX;
                const ratio = (vx - cardRect.left) / cardRect.width;
                if (ratio < 0.28) handleDirectionalTurnRef.current(-1);
                else if (ratio > 0.64) handleDirectionalTurnRef.current(1);
                else setMobileChromeOpen(true);
              }
            }
          });

          doc.addEventListener(
            'wheel',
            (e: WheelEvent) => {
              const isScroll = isDesktopRef.current
                ? visualPrefsRef.current.desktopLayout === 'scroll'
                : visualPrefsRef.current.mobileFlow === 'scrolled';
              if (isScroll) return;
              if (Math.abs(e.deltaY) < 18 && Math.abs(e.deltaX) < 18) return;
              e.preventDefault();
              const now = Date.now();
              if (now - wheelLock < 240) return;
              wheelLock = now;
              const dir =
                Math.abs(e.deltaX) > Math.abs(e.deltaY)
                  ? Math.sign(e.deltaX)
                  : Math.sign(e.deltaY);
              setSelection(null);
              if (dir > 0) handleDirectionalTurnRef.current(1);
              else if (dir < 0) handleDirectionalTurnRef.current(-1);
            },
            { passive: false }
          );

          doc.addEventListener('keydown', (e: KeyboardEvent) => {
            if (modalOpenRef.current) return;
            if (e.key === 'ArrowRight' || e.key === ' ') {
              const isScroll = isDesktopRef.current
                ? visualPrefsRef.current.desktopLayout === 'scroll'
                : visualPrefsRef.current.mobileFlow === 'scrolled';
              if (!isScroll) {
                e.preventDefault();
                setSelection(null);
                handleDirectionalTurnRef.current(1);
              }
            } else if (e.key === 'ArrowLeft') {
              const isScroll = isDesktopRef.current
                ? visualPrefsRef.current.desktopLayout === 'scroll'
                : visualPrefsRef.current.mobileFlow === 'scrolled';
              if (!isScroll) {
                e.preventDefault();
                setSelection(null);
                handleDirectionalTurnRef.current(-1);
              }
            } else if (e.key === 'Escape') {
              setSelection(null);
              setDesktopAaOpen(false);
              setMobileAaOpen(false);
              setMobileChromeOpen(false);
              setThoughtOpen(false);
            }
          });
        });

        view.addEventListener('create-overlay', (ev: Event) => {
          const { index } = (ev as CustomEvent<{ index: number }>).detail;
          requestAnimationFrame(() => {
            void paintHighlightsForSection(index);
          });
        });

        view.addEventListener('draw-annotation', (ev: Event) => {
          const { draw, annotation } = (
            ev as CustomEvent<{
              draw: (fn: unknown, opts?: Record<string, unknown>) => void;
              annotation: { color?: HighlightColorKey; style?: HighlightStyleKey };
            }>
          ).detail;
          const colorKey = annotation.color ?? 'amber';
          const styleKey = annotation.style ?? 'squiggly';
          const colorHex = HIGHLIGHT_COLORS[colorKey]?.hex ?? HIGHLIGHT_COLORS.amber.hex;
          draw(createHitWrappedDraw(Overlayer, styleKey, colorHex), {});
        });

        view.addEventListener('show-annotation', (ev: Event) => {
          const { value, range, index } = (
            ev as CustomEvent<{ value: string; range: Range; index: number }>
          ).detail;
          const noteId = renderedCfiToNoteIdRef.current.get(value);
          const existingNote = noteId
            ? bookReadingNotesRef.current.find((n) => n.id === noteId) ?? null
            : null;
          if (!existingNote) return;
          justHitAnnotationRef.current = true;
          setTimeout(() => {
            justHitAnnotationRef.current = false;
          }, 140);
          const app = noteStylesRef.current[existingNote.id] ?? {
            color: visualPrefsRef.current.defaultHlColor,
            style: visualPrefsRef.current.defaultHlStyle,
          };
          setHlColor(app.color);
          setHlStyle(app.style);
          const rect = getRangeViewportRect(range);
          setSelection({
            cardId: existingNote.cardId,
            sectionIndex: index,
            paraIdx: null,
            text: existingNote.passage,
            cfi: value,
            rect,
            existingNote,
          });
        });

        view.addEventListener('relocate', (ev: Event) => {
          // 引擎尚未完成初始定位前忽略早期 0 号节 relocate，防止把外部恢复好的目标章节反向拉回第一章
          if (!engineInitializedRef.current) return;
          const detail = (
            ev as CustomEvent<{
              fraction?: number;
              section?: { current: number; total: number };
              range?: Range;
            }>
          ).detail;
          if (typeof detail.fraction === 'number' && Number.isFinite(detail.fraction)) {
            setBookFraction(Math.max(0, Math.min(1, detail.fraction)));
          }
          const secIdx = detail.section?.current;
          if (typeof secIdx === 'number' && flatSectionsRef.current[secIdx]) {
            const targetSec = flatSectionsRef.current[secIdx]!;
            // 若正在异步跳转目标章节，忽略旧章节在切出前残留的 relocate，避免把页面反向拉回旧章/第一章
            if (pendingGoToCardIdRef.current) {
              if (targetSec.card.id !== pendingGoToCardIdRef.current) {
                return;
              }
              pendingGoToCardIdRef.current = null;
            }
            const prevId = engineCurrentCardIdRef.current;
            if (targetSec.card.id !== prevId) {
              const prevIdx = flatSectionsRef.current.findIndex(
                (s) => s.card.id === prevId
              );
              const prevSec = prevIdx >= 0 ? flatSectionsRef.current[prevIdx] : null;
              const movedForward = prevIdx >= 0 && secIdx > prevIdx;
              // 若用户非目录跳转（手势划翻）跨过了未加载章节缺口（例如第 1 章直接滑进已缓存的第 500 章），自动改为加载紧邻的第 2 章
              const dirMeta = webnovelDirectoryRef.current;
              if (dirMeta && prevSec) {
                const delta = targetSec.chapter.chapterIndex - prevSec.chapter.chapterIndex;
                if (movedForward && delta > 1) {
                  const expectedNext = prevSec.chapter.chapterIndex + 1;
                  const loadedNext = bookChaptersRef.current.some(
                    (ch) => ch.chapterIndex === expectedNext && ch.cards.length > 0
                  );
                  if (!loadedNext && expectedNext <= dirMeta.totalChapters) {
                    onOpenWebnovelChapterRef.current?.(expectedNext);
                    return;
                  }
                } else if (!movedForward && delta < -1) {
                  const expectedPrev = prevSec.chapter.chapterIndex - 1;
                  const loadedPrev = bookChaptersRef.current.some(
                    (ch) => ch.chapterIndex === expectedPrev && ch.cards.length > 0
                  );
                  if (!loadedPrev && expectedPrev >= 1) {
                    onOpenWebnovelChapterRef.current?.(expectedPrev);
                    return;
                  }
                }
              }
              engineCurrentCardIdRef.current = targetSec.card.id;
              onSyncSectionRef.current(
                targetSec,
                movedForward ? prevId : null
              );
            }
            // 提取当前屏幕上最上方真实可见的段落号，供点「朗读」时精准从当前页起读
            const activeContent = view.renderer?.getContents?.().find(
              (c) => c.index === secIdx
            );
            const visibleParaIdx = extractVisibleParagraphIndex(
              detail.range,
              activeContent?.doc
            );
            if (visibleParaIdx !== null) {
              onVisibleParagraphChangeRef.current?.(targetSec.card.id, visibleParaIdx);
            }
            // 同步当前朗读段是否仍在当前可见页内，用户手翻离页时显示「回到朗读处」
            const hlSt = activeHighlightStateRef.current;
            if (
              hlSt.audiobookOpen &&
              hlSt.audiobookSpeaking &&
              targetSec.card.id === hlSt.activeCardId &&
              activeContent?.doc &&
              detail.range
            ) {
              const speakEl = activeContent.doc.getElementById(
                `p-${hlSt.audiobookParagraphIndex}`
              );
              if (speakEl) {
                let inView = false;
                try {
                  inView =
                    detail.range.comparePoint(speakEl, 0) === 0 ||
                    detail.range.intersectsNode(speakEl);
                } catch {
                  inView = false;
                }
                onSpeakingVisibilityChangeRef.current?.(inView);
              }
            }
          }
        });

        await view.open(vBook);
        if (cancelled) return;
        view.renderer?.addEventListener?.('boundary-turn', (ev: Event) => {
          if (
            !engineInitializedRef.current ||
            webnovelPendingChapterIndexRef.current != null ||
            webnovelContinuationRef.current?.loading
          ) {
            return;
          }
          const dir = (ev as CustomEvent<{ dir?: -1 | 1 }>).detail?.dir;
          if (dir !== 1 && dir !== -1) return;
          const unloaded = findAdjacentUnloadedChapter(dir);
          if (unloaded !== null) {
            onOpenWebnovelChapterRef.current?.(unloaded);
          } else if (dir === 1 && !webnovelDirectoryRef.current && webnovelContinuationRef.current?.hasMore) {
            webnovelContinuationRef.current.onLoadMore();
          }
        });
        syncFoliateLayoutAndStyles();

        // 永远使用最新的 activeCardId，避免异步挂载完成时旧闭包把页面拉回第一章第 1 节
        const targetInitCardId = activeHighlightStateRef.current.activeCardId;
        engineCurrentCardIdRef.current = targetInitCardId;
        engineInitializedRef.current = false;
        await view.init({ lastLocation: targetInitCardId });
        if (!cancelled) {
          engineInitializedRef.current = true;
          setEngineReady(true);
          const initLoc = (
            view as unknown as { lastLocation?: { range?: Range } }
          ).lastLocation;
          const initDoc = view.renderer?.getContents?.()[0]?.doc;
          const initPara = extractVisibleParagraphIndex(initLoc?.range, initDoc);
          if (initPara !== null) {
            onVisibleParagraphChangeRef.current?.(targetInitCardId, initPara);
          }
        }
      } catch (err) {
        if (!cancelled) {
          console.error('[WeReadFoliateReader] init failed:', err);
          setEngineError(err instanceof Error ? err.message : '阅读引擎加载失败');
        }
      }
    };

    void mountEngine();

    return () => {
      cancelled = true;
      engineInitializedRef.current = false;
      pendingGoToCardIdRef.current = null;
      if (viewRef.current) {
        try {
          viewRef.current.close();
        } catch {
          // ignore
        }
        viewRef.current.remove();
        viewRef.current = null;
      }
      if (virtualBookRef.current) {
        virtualBookRef.current.destroy();
        virtualBookRef.current = null;
      }
    };
    // 仅在切换书或章节总数变化时重建引擎，绝不在翻页/书签/样式切换时销毁重建
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookStructureKey]);

  // ---- 排版样式、纸张色、双栏/单栏/滚动变化时热更新 ----
  useEffect(() => {
    if (!engineReady) return;
    syncFoliateLayoutAndStyles();
  }, [engineReady, syncFoliateLayoutAndStyles]);

  // ---- 外部切换章节（目录/搜索/上一章下一章）时通知 foliate-js 跳转 ----
  useEffect(() => {
    if (!engineReady || !viewRef.current) return;
    const targetHref =
      searchLocate && searchLocate.cardId === activeCard.id
        ? `${activeCard.id}#p-${searchLocate.index}`
        : activeCard.id;
    if (engineCurrentCardIdRef.current !== activeCard.id) {
      const targetId = activeCard.id;
      engineCurrentCardIdRef.current = targetId;
      pendingGoToCardIdRef.current = targetId;
      void viewRef.current.goTo(targetHref).finally(() => {
        if (pendingGoToCardIdRef.current === targetId) {
          pendingGoToCardIdRef.current = null;
        }
      });
    } else if (searchLocate && searchLocate.cardId === activeCard.id) {
      void viewRef.current.goTo(targetHref);
    }
  }, [engineReady, activeCard.id, searchLocate]);

  // ---- 读书笔记变化时同步重绘当前可见章节的 SVG 划线 ----
  useEffect(() => {
    if (!engineReady || !viewRef.current?.renderer?.getContents) return;
    const contents = viewRef.current.renderer.getContents();
    for (const c of contents) {
      void paintHighlightsForSection(c.index);
    }
  }, [engineReady, bookReadingNotes, noteStyles, paintHighlightsForSection]);

  // ---- 听书伴读 & 搜索高亮段落同步 ----
  useEffect(() => {
    if (!engineReady || !viewRef.current?.renderer?.getContents) return;
    const justOpenedAudiobook = audiobookOpen && !prevAudiobookOpenRef.current;
    prevAudiobookOpenRef.current = audiobookOpen;
    if (!audiobookOpen || !audiobookSpeaking) {
      lastScrolledSpeakKeyRef.current = null;
      onSpeakingVisibilityChangeRef.current?.(true);
    }
    if (!searchLocate) {
      lastScrolledSearchKeyRef.current = null;
    }
    const syncOnce = (forceScrollToSpeak: boolean) => {
      const contents = viewRef.current?.renderer?.getContents?.() ?? [];
      for (const c of contents) {
        const doc = c.doc;
        const sec = flatSectionsRef.current[c.index];
        if (!doc || !sec) continue;
        doc.querySelectorAll('.lt-speaking-active').forEach((el) =>
          el.classList.remove('lt-speaking-active')
        );
        doc.querySelectorAll('.lt-search-active').forEach((el) =>
          el.classList.remove('lt-search-active')
        );
        doc.documentElement.classList.toggle(
          'lt-audiobook-mode',
          Boolean(audiobookOpen && sec.card.id === activeCard.id)
        );
        if (sec.card.id === activeCard.id) {
          if (audiobookOpen && audiobookSpeaking) {
            const speakEl = doc.getElementById(`p-${audiobookParagraphIndex}`);
            if (speakEl) {
              speakEl.classList.add('lt-speaking-active');
              const scrollKey = `${sec.card.id}::${audiobookParagraphIndex}`;
              const inView = isElementInVisibleRange(speakEl);
              if (
                forceScrollToSpeak ||
                (lastScrolledSpeakKeyRef.current !== scrollKey && !inView)
              ) {
                lastScrolledSpeakKeyRef.current = scrollKey;
                viewRef.current?.renderer?.scrollToAnchor?.(speakEl, false);
                onSpeakingVisibilityChangeRef.current?.(true);
              } else {
                onSpeakingVisibilityChangeRef.current?.(inView);
              }
            }
          }
          if (searchLocate && searchLocate.cardId === activeCard.id) {
            const hitEl = doc.getElementById(`p-${searchLocate.index}`);
            if (hitEl) {
              hitEl.classList.add('lt-search-active');
              const searchKey = `${sec.card.id}::${searchLocate.index}::${searchLocate.query}`;
              if (lastScrolledSearchKeyRef.current !== searchKey) {
                lastScrolledSearchKeyRef.current = searchKey;
                viewRef.current?.renderer?.scrollToAnchor?.(hitEl, false);
              }
            }
          }
        }
      }
    };

    syncOnce(false);
    // 刚打开听书条时底部留白会收缩阅读区高度，等重排两帧后复核当前段是否被挤到下一页
    if (justOpenedAudiobook && audiobookSpeaking) {
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => {
          lastScrolledSpeakKeyRef.current = null;
          syncOnce(false);
        });
      });
      return () => {
        cancelAnimationFrame(raf1);
        if (raf2) cancelAnimationFrame(raf2);
      };
    }
  }, [
    engineReady,
    activeCard.id,
    audiobookOpen,
    audiobookSpeaking,
    audiobookParagraphIndex,
    searchLocate,
    isElementInVisibleRange,
  ]);

  // ---- 点击「回到朗读处」时主动把视口滚回当前正在朗读的段落 ----
  useEffect(() => {
    if (!engineReady || locateSpeakingNonce <= 0 || !audiobookOpen) return;
    const contents = viewRef.current?.renderer?.getContents?.() ?? [];
    for (const c of contents) {
      const sec = flatSectionsRef.current[c.index];
      if (!c.doc || !sec || sec.card.id !== activeCard.id) continue;
      const speakEl = c.doc.getElementById(`p-${audiobookParagraphIndex}`);
      if (speakEl) {
        lastScrolledSpeakKeyRef.current = `${sec.card.id}::${audiobookParagraphIndex}`;
        viewRef.current?.renderer?.scrollToAnchor?.(speakEl, false);
        onSpeakingVisibilityChangeRef.current?.(true);
      }
    }
  }, [engineReady, locateSpeakingNonce, audiobookOpen, activeCard.id, audiobookParagraphIndex]);

  // ---- 全局键盘快捷键 ----
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if (e.key === 'Escape') setThoughtOpen(false);
        return;
      }
      // 弹窗开启或焦点停在按钮上时不拦截空格/方向键，避免穿透背景翻页或抢走按钮操作
      if (
        modalOpenRef.current ||
        thoughtOpenRef.current ||
        tag === 'BUTTON' ||
        targetEl?.closest?.('[role="button"], [role="dialog"], [aria-modal="true"]') ||
        document.querySelector('[aria-modal="true"]')
      ) {
        return;
      }
      const isScroll = isDesktop
        ? visualPrefs.desktopLayout === 'scroll'
        : visualPrefs.mobileFlow === 'scrolled';
      if ((e.key === 'ArrowRight' || e.key === ' ') && !isScroll) {
        e.preventDefault();
        setSelection(null);
        handleDirectionalTurnRef.current(1);
      } else if (e.key === 'ArrowLeft' && !isScroll) {
        e.preventDefault();
        setSelection(null);
        handleDirectionalTurnRef.current(-1);
      } else if (e.key === 'Escape') {
        setSelection(null);
        setDesktopAaOpen(false);
        setMobileAaOpen(false);
        setMobileChromeOpen(false);
        setThoughtOpen(false);
        setMobileDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isDesktop, visualPrefs.desktopLayout, visualPrefs.mobileFlow]);

  // ---- 划选操作（复制 / 划线 / 实时换色换样式 / 删除 / 写想法 / 问AI / 开口练） ----
  const handleCopySelection = () => {
    if (!selection) return;
    try {
      const pending = navigator.clipboard?.writeText(selection.text);
      if (pending && typeof pending.catch === 'function') {
        pending.catch(() => {});
      }
    } catch {
      // ignore
    }
    viewRef.current?.deselect();
    setSelection(null);
    onShowToast('已复制选中文字', 'info');
  };

  const applyHighlightStyleLive = async (
    nextColor: HighlightColorKey,
    nextStyle: HighlightStyleKey,
    keepPopover: boolean
  ) => {
    setHlColor(nextColor);
    setHlStyle(nextStyle);
    updateVisualPrefs({ defaultHlColor: nextColor, defaultHlStyle: nextStyle });
    if (!selection) return;

    if (selection.existingNote) {
      const nextMap = saveNoteHighlightStyle(selection.existingNote.id, {
        color: nextColor,
        style: nextStyle,
      });
      setNoteStyles(nextMap);
      await onUpdateHighlightNote(
        selection.existingNote,
        selection.existingNote.note,
        nextColor,
        nextStyle
      );
      if (!keepPopover) setSelection(null);
    } else {
      const created = await onSaveHighlightNote({
        cardId: selection.cardId,
        passage: selection.text,
        note: '原文划线摘录',
        color: nextColor,
        style: nextStyle,
      });
      viewRef.current?.deselect();
      if (created) {
        const nextMap = saveNoteHighlightStyle(created.id, {
          color: nextColor,
          style: nextStyle,
        });
        setNoteStyles(nextMap);
        if (keepPopover) {
          setSelection((prev) => (prev ? { ...prev, existingNote: created } : null));
        } else {
          setSelection(null);
        }
      } else if (!keepPopover) {
        setSelection(null);
      }
    }
  };

  const handleToggleHighlight = async () => {
    if (!selection) return;
    if (selection.existingNote) {
      const target = selection.existingNote;
      const nextMap = removeNoteHighlightStyle(target.id);
      setNoteStyles(nextMap);
      setSelection(null);
      await onDeleteHighlightNote(target);
      onShowToast('已删除划线', 'info');
    } else {
      await applyHighlightStyleLive(hlColor, hlStyle, false);
    }
  };

  const handleOpenThoughtComposer = () => {
    if (!selection) return;
    const existingText =
      selection.existingNote && selection.existingNote.note !== '原文划线摘录'
        ? selection.existingNote.note
        : '';
    setThoughtDraft(existingText);
    setThoughtOpen(true);
  };

  const handleSaveThought = async () => {
    if (!selection || savingThought) return;
    setSavingThought(true);
    try {
      const finalNote = thoughtDraft.trim() || '原文划线摘录';
      if (selection.existingNote) {
        const nextMap = saveNoteHighlightStyle(selection.existingNote.id, {
          color: hlColor,
          style: hlStyle,
        });
        setNoteStyles(nextMap);
        await onUpdateHighlightNote(
          selection.existingNote,
          finalNote,
          hlColor,
          hlStyle
        );
      } else {
        const created = await onSaveHighlightNote({
          cardId: selection.cardId,
          passage: selection.text,
          note: finalNote,
          color: hlColor,
          style: hlStyle,
        });
        if (created) {
          setNoteStyles(
            saveNoteHighlightStyle(created.id, { color: hlColor, style: hlStyle })
          );
        }
      }
      viewRef.current?.deselect();
      setThoughtOpen(false);
      setSelection(null);
    } finally {
      setSavingThought(false);
    }
  };

  const cycleDesktopLayout = () => {
    const order: DesktopReaderLayout[] = ['spread', 'single', 'scroll'];
    const next = order[(order.indexOf(visualPrefs.desktopLayout) + 1) % order.length]!;
    updateVisualPrefs({ desktopLayout: next });
    const labels: Record<DesktopReaderLayout, string> = {
      spread: '双栏纸书',
      single: '单栏纸卡',
      scroll: '上下滚动',
    };
    onShowToast(`已切换为「${labels[next]}」`, 'info');
  };

  const isBookmarked = bookmarkedCardIds.has(activeCard.id);
  const isCompleted = completedCardIds.has(activeCard.id);
  const displayPct = Math.max(
    1,
    Math.min(
      100,
      Math.round(
        (bookFraction > 0
          ? bookFraction
          : (activeGlobalIndex + 1) / Math.max(1, flatSections.length)) * 100
      )
    )
  );
  const showSpreadSpine =
    isDesktop && visualPrefs.desktopLayout === 'spread' && paperCardWidth >= 880;

  const bookmarkedSections = useMemo(
    () => flatSections.filter((s) => bookmarkedCardIds.has(s.card.id)),
    [flatSections, bookmarkedCardIds]
  );

  // ---- 共享：排版与护眼设置面板（复用 V3 浅色磨砂玻璃控件，桌面悬浮卡 & 手机底抽屉共用） ----
  const renderAaControls = (onClose: () => void, showHandle = false) => {
    const brightPct = ((visualPrefs.brightness - 45) / 55) * 100;
    const fontPct = ((Math.max(16, Math.min(28, readerFontSize)) - 16) / 12) * 100;
    const warmPct = visualPrefs.warmth;
    return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {showHandle ? (
        <div
          style={{
            width: 36,
            height: 4,
            borderRadius: 999,
            background: glass.ink,
            opacity: 0.22,
            margin: '-2px auto 2px',
          }}
        />
      ) : null}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <div style={{ fontSize: 14.5, fontWeight: 700, color: glass.ink }}>
            排版与磨砂护眼纸张
          </div>
          <div style={{ fontSize: 12, lineHeight: 1.4, color: glass.muted, marginTop: 2 }}>
            实时调节亮度、暖光色温、排版与纸张质感
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭排版面板"
          style={{
            width: 44,
            height: 44,
            borderRadius: 999,
            border: `1px solid ${appPalette.hairline}`,
            background: glass.cardBg,
            color: glass.ink,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <IconClose size={16} />
        </button>
      </div>

      {/* 磨砂滑块组合卡：亮度 + 暖光色温 */}
      <div
        style={{
          borderRadius: 16,
          background: glass.cardBg,
          border: `1px solid ${glass.border}`,
          padding: '11px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {/* 亮度 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ width: 34, flexShrink: 0, whiteSpace: 'nowrap', fontSize: 12, fontWeight: 600, color: glass.ink2 }}>
            亮度
          </span>
          <span style={{ color: glass.muted, display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
            <IconSun size={15} />
          </span>
          <input
            className="lt-frosted-slider"
            type="range"
            min={45}
            max={100}
            value={visualPrefs.brightness}
            aria-label="阅读亮度"
            onChange={(e) => updateVisualPrefs({ brightness: Number(e.target.value) })}
            style={
              {
                flex: 1,
                minWidth: 0,
                width: '100%',
                background: `linear-gradient(90deg, ${glass.accent} ${brightPct}%, ${glass.track} ${brightPct}%)`,
                '--lt-thumb-color': glass.accent,
              } as React.CSSProperties
            }
          />
          <span
            style={{
              width: 40,
              flexShrink: 0,
              whiteSpace: 'nowrap',
              fontSize: 12,
              fontWeight: 700,
              fontVariantNumeric: 'tabular-nums',
              color: glass.ink,
              textAlign: 'right',
            }}
          >
            {visualPrefs.brightness}%
          </span>
        </div>

        <div style={{ height: 1, background: glass.border }} />

        {/* 护眼色温暖光 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ width: 34, flexShrink: 0, whiteSpace: 'nowrap', fontSize: 12, fontWeight: 600, color: glass.ink2 }}>
            色温
          </span>
          <span
            style={{
              width: 15,
              height: 15,
              borderRadius: 8,
              background: 'linear-gradient(135deg, #F6FAFF 0%, #FFB76B 100%)',
              border: `1px solid ${glass.border}`,
              flexShrink: 0,
            }}
          />
          <input
            className="lt-frosted-slider"
            type="range"
            min={0}
            max={100}
            value={visualPrefs.warmth}
            aria-label="暖黄护眼色温"
            onChange={(e) => updateVisualPrefs({ warmth: Number(e.target.value) })}
            style={
              {
                flex: 1,
                minWidth: 0,
                width: '100%',
                background: `linear-gradient(90deg, ${glass.amber} ${warmPct}%, ${glass.track} ${warmPct}%)`,
                '--lt-thumb-color': glass.amber,
              } as React.CSSProperties
            }
          />
          <span
            style={{
              width: 40,
              flexShrink: 0,
              whiteSpace: 'nowrap',
              fontSize: 12,
              fontWeight: 700,
              fontVariantNumeric: 'tabular-nums',
              color: visualPrefs.warmth > 0 ? glass.amber : glass.muted,
              textAlign: 'right',
            }}
          >
            {visualPrefs.warmth === 0 ? '自然' : `${visualPrefs.warmth}%`}
          </span>
        </div>
      </div>

      {/* 字号 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ width: 34, flexShrink: 0, whiteSpace: 'nowrap', fontSize: 12, fontWeight: 600, color: glass.muted }}>
          字号
        </span>
        <button
          type="button"
          onClick={() => onSetFontSize(Math.max(16, readerFontSize - 1))}
          style={{
            minWidth: 44,
            minHeight: 44,
            flexShrink: 0,
            borderRadius: 10,
            border: `1px solid ${appPalette.hairline}`,
            background: glass.cardBg,
            color: glass.ink,
            fontSize: 12,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          A-
        </button>
        <input
          className="lt-frosted-slider"
          type="range"
          min={16}
          max={28}
          value={Math.max(16, Math.min(28, readerFontSize))}
          aria-label="正文字号"
          onChange={(e) => onSetFontSize(Number(e.target.value))}
          style={
            {
              flex: 1,
              minWidth: 0,
              width: '100%',
              background: `linear-gradient(90deg, ${glass.accent} ${fontPct}%, ${glass.track} ${fontPct}%)`,
              '--lt-thumb-color': glass.accent,
            } as React.CSSProperties
          }
        />
        <button
          type="button"
          onClick={() => onSetFontSize(Math.min(28, readerFontSize + 1))}
          style={{
            minWidth: 44,
            minHeight: 44,
            flexShrink: 0,
            borderRadius: 10,
            border: `1px solid ${appPalette.hairline}`,
            background: glass.cardBg,
            color: glass.ink,
            fontSize: 12,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          A+
        </button>
        <span
          style={{
            width: 28,
            flexShrink: 0,
            whiteSpace: 'nowrap',
            fontSize: 12,
            fontWeight: 700,
            fontVariantNumeric: 'tabular-nums',
            color: glass.ink,
            textAlign: 'right',
          }}
        >
          {readerFontSize}
        </span>
      </div>

      {/* 行距 + 缩进（晶白磨砂分段槽） */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ width: 34, fontSize: 12, fontWeight: 600, color: glass.muted }}>
          行距
        </span>
        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            gap: 4,
            padding: 3,
            borderRadius: 12,
            background: glass.recessedBg,
            border: `1px solid ${glass.border}`,
          }}
        >
          {(
            [
              { key: 'compact', label: '紧凑' },
              { key: 'standard', label: '适中' },
              { key: 'relaxed', label: '宽松' },
            ] as const
          ).map((opt) => {
            const active = readerLineHeight === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => onSetLineHeight(opt.key)}
                style={{
                  height: 30,
                  borderRadius: 9,
                  border: 'none',
                  background: active ? glass.segActiveBg : 'transparent',
                  boxShadow: active ? glass.segActiveShadow : 'none',
                  color: active ? glass.segActiveInk : glass.muted,
                  fontSize: 12,
                  fontWeight: active ? 700 : 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {opt.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => updateVisualPrefs({ indent: !visualPrefs.indent })}
            style={{
              height: 30,
              borderRadius: 9,
              border: visualPrefs.indent ? `1px solid ${glass.accentBorder}` : 'none',
              background: visualPrefs.indent ? glass.accentSoft : 'transparent',
              color: visualPrefs.indent ? glass.accentBright : glass.muted,
              fontSize: 12,
              fontWeight: visualPrefs.indent ? 700 : 500,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            缩进
          </button>
        </div>
      </div>

      {/* 字体（晶白磨砂分段槽） */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ width: 34, fontSize: 12, fontWeight: 600, color: glass.muted }}>
          字体
        </span>
        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: 4,
            padding: 3,
            borderRadius: 12,
            background: glass.recessedBg,
            border: `1px solid ${glass.border}`,
          }}
        >
          {(
            [
              { key: 'sans', label: '系统黑体' },
              { key: 'serif', label: '书韵宋体' },
              { key: 'kai', label: '温润楷体' },
            ] as const
          ).map((opt) => {
            const active = extendedFont === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => handleSelectFont(opt.key)}
                style={{
                  height: 30,
                  borderRadius: 9,
                  border: 'none',
                  background: active ? glass.segActiveBg : 'transparent',
                  boxShadow: active ? glass.segActiveShadow : 'none',
                  color: active ? glass.segActiveInk : glass.muted,
                  fontSize: 12,
                  fontWeight: active ? 700 : 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 版式（晶白磨砂分段槽） */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ width: 34, fontSize: 12, fontWeight: 600, color: glass.muted }}>
          版式
        </span>
        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: isDesktop ? 'repeat(3, 1fr)' : 'repeat(2, 1fr)',
            gap: 4,
            padding: 3,
            borderRadius: 12,
            background: glass.recessedBg,
            border: `1px solid ${glass.border}`,
          }}
        >
          {isDesktop ? (
            (
              [
                { key: 'spread', label: '双栏纸书' },
                { key: 'single', label: '单栏纸卡' },
                { key: 'scroll', label: '上下滚动' },
              ] as const
            ).map((opt) => {
              const active = visualPrefs.desktopLayout === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => updateVisualPrefs({ desktopLayout: opt.key })}
                  style={{
                    height: 30,
                    borderRadius: 9,
                    border: 'none',
                    background: active ? glass.segActiveBg : 'transparent',
                    boxShadow: active ? glass.segActiveShadow : 'none',
                    color: active ? glass.segActiveInk : glass.muted,
                    fontSize: 12,
                    fontWeight: active ? 700 : 500,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {opt.label}
                </button>
              );
            })
          ) : (
            (
              [
                { key: 'paginated', label: '左右翻页' },
                { key: 'scrolled', label: '上下滚动' },
              ] as const
            ).map((opt) => {
              const active = visualPrefs.mobileFlow === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() =>
                    updateVisualPrefs({ mobileFlow: opt.key as MobileReaderFlow })
                  }
                  style={{
                    height: 30,
                    borderRadius: 9,
                    border: 'none',
                    background: active ? glass.segActiveBg : 'transparent',
                    boxShadow: active ? glass.segActiveShadow : 'none',
                    color: active ? glass.segActiveInk : glass.muted,
                    fontSize: 12,
                    fontWeight: active ? 700 : 500,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {opt.label}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* 纸张主题工作室（10 套出版级主题 + 纸张肌理 + 自定义调色） */}
      <div
        style={{
          marginTop: 2,
          paddingTop: 12,
          borderTop: `1px solid ${glass.border}`,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span style={{ fontSize: 12.5, fontWeight: 700, color: glass.ink }}>
            纸张与质感
          </span>
          {(() => {
            const texIdx = Math.max(
              0,
              PAPER_TEXTURE_OPTIONS.findIndex(
                (opt) => opt.key === visualPrefs.paperTexture
              )
            );
            return (
              <div
                style={{
                  position: 'relative',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  width: 196,
                  background: glass.recessedBg,
                  border: `1px solid ${glass.border}`,
                  borderRadius: 999,
                  padding: 2,
                }}
              >
                {/* 丝滑滑动晶白胶囊滑块 */}
                <div
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: 2,
                    bottom: 2,
                    left: 2,
                    width: 'calc((100% - 4px) / 3)',
                    borderRadius: 999,
                    background: glass.segActiveBg,
                    boxShadow: glass.segActiveShadow,
                    transform: `translateX(${texIdx * 100}%)`,
                    transition: 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
                    pointerEvents: 'none',
                  }}
                />
                {PAPER_TEXTURE_OPTIONS.map((opt) => {
                  const active = visualPrefs.paperTexture === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() =>
                        updateVisualPrefs({
                          paperTexture: opt.key as PaperTexturePreset,
                        })
                      }
                      style={{
                        position: 'relative',
                        zIndex: 1,
                        border: 'none',
                        borderRadius: 999,
                        padding: '5px 4px',
                        fontSize: 12,
                        fontWeight: active ? 700 : 500,
                        background: 'transparent',
                        color: active ? glass.segActiveInk : glass.muted,
                        transition: 'color 0.2s ease',
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            );
          })()}
        </div>

        {/* 10 套出版级微缩书页主题卡 + 自定义主题卡（单行顺滑横向滚动） */}
        <div
          className="lt-wr-theme-rail"
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
              e.currentTarget.scrollLeft += e.deltaY;
            }
          }}
        >
          {WEREAD_PRESET_THEME_LIST.map((key) => {
            const t = WEREAD_THEMES[key];
            const active = activeThemeKey === key;
            return (
              <button
                key={key}
                type="button"
                className="lt-wr-theme-card"
                onClick={() => handleSelectPaperTheme(key)}
                style={{
                  borderRadius: 11,
                  background: t.swatchBg,
                  color: t.swatchFg,
                  border: active
                    ? `2px solid ${theme.accent}`
                    : `1px solid ${t.isDark ? 'rgba(255,255,255,0.14)' : 'rgba(34,37,42,0.12)'}`,
                  boxShadow: active
                    ? `0 0 0 2px ${theme.accentSoft}, 0 3px 8px rgba(0,0,0,0.08)`
                    : '0 1px 2px rgba(0,0,0,0.04)',
                }}
              >
                {active ? (
                  <span
                    style={{
                      position: 'absolute',
                      top: 4,
                      right: 4,
                      width: 14,
                      height: 14,
                      borderRadius: 7,
                      background: theme.accent,
                      color: '#FFFFFF',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <IconCheck size={9} strokeWidth={2.7} />
                  </span>
                ) : null}
                {/* 微缩书页排印预览 */}
                <div
                  style={{
                    width: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 3,
                    padding: '1px 2px',
                  }}
                >
                  <span
                    style={{
                      fontSize: 13.5,
                      fontWeight: 700,
                      lineHeight: 1.15,
                      fontFamily: READER_FONT_STACKS.serif,
                      color: t.swatchFg,
                    }}
                  >
                    永
                  </span>
                  <div
                    style={{
                      width: '72%',
                      height: 2,
                      borderRadius: 1,
                      background: t.swatchFg,
                      opacity: 0.26,
                    }}
                  />
                  <div
                    style={{
                      width: '50%',
                      height: 2,
                      borderRadius: 1,
                      background: t.swatchFg,
                      opacity: 0.16,
                    }}
                  />
                </div>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: active ? 700 : 500,
                    color: t.swatchFg,
                    opacity: active ? 1 : 0.85,
                    whiteSpace: 'nowrap',
                  }}
                >
                  {t.label}
                </span>
              </button>
            );
          })}

          {/* 自定义调色主题卡 */}
          {(() => {
            const customActive = activeThemeKey === 'custom';
            const cBg = visualPrefs.customColors.paperBg;
            const cInk = visualPrefs.customColors.ink;
            return (
              <button
                type="button"
                className="lt-wr-theme-card"
                onClick={() => handleSelectPaperTheme('custom')}
                style={{
                  borderRadius: 11,
                  background: cBg,
                  color: cInk,
                  border: customActive
                    ? `2px solid ${theme.accent}`
                    : `1px dashed ${theme.inkMuted}`,
                  boxShadow: customActive
                    ? `0 0 0 2px ${theme.accentSoft}, 0 3px 8px rgba(0,0,0,0.08)`
                    : 'none',
                }}
              >
                {customActive ? (
                  <span
                    style={{
                      position: 'absolute',
                      top: 4,
                      right: 4,
                      width: 14,
                      height: 14,
                      borderRadius: 7,
                      background: theme.accent,
                      color: '#FFFFFF',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <IconCheck size={9} strokeWidth={2.7} />
                  </span>
                ) : null}
                <div
                  style={{
                    width: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 3,
                    padding: '1px 2px',
                  }}
                >
                  <span
                    style={{
                      fontSize: 13.5,
                      fontWeight: 700,
                      lineHeight: 1.15,
                      fontFamily: READER_FONT_STACKS.serif,
                      color: cInk,
                    }}
                  >
                    调
                  </span>
                  <div
                    style={{
                      width: '72%',
                      height: 3,
                      borderRadius: 2,
                      background:
                        'linear-gradient(90deg, #E8963B 0%, #46B284 50%, #5E9CE8 100%)',
                      opacity: 0.85,
                    }}
                  />
                </div>
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: customActive ? 700 : 500,
                    color: cInk,
                    whiteSpace: 'nowrap',
                  }}
                >
                  自定义
                </span>
              </button>
            );
          })()}
        </div>

        {/* 选中自定义主题时展开专属调色面板 */}
        {activeThemeKey === 'custom' ? (() => {
          const ratio = computeContrastRatio(
            visualPrefs.customColors.paperBg,
            visualPrefs.customColors.ink
          );
          const ratioLabel = ratio >= 7 ? '极佳' : ratio >= 4.5 ? '舒适' : '偏低';
          return (
            <div
              style={{
                padding: '9px 11px',
                borderRadius: 11,
                background: glass.cardBg,
                border: `1px solid ${appPalette.hairline}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  color: glass.ink,
                  cursor: 'pointer',
                }}
              >
                <span>纸色</span>
                <input
                  type="color"
                  value={visualPrefs.customColors.paperBg}
                  onChange={(e) =>
                    updateVisualPrefs({
                      customColors: {
                        ...visualPrefs.customColors,
                        paperBg: e.target.value,
                      },
                    })
                  }
                  style={{
                    width: 24,
                    height: 24,
                    border: 'none',
                    background: 'transparent',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                />
              </label>

              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  color: glass.ink,
                  cursor: 'pointer',
                }}
              >
                <span>墨色</span>
                <input
                  type="color"
                  value={visualPrefs.customColors.ink}
                  onChange={(e) =>
                    updateVisualPrefs({
                      customColors: {
                        ...visualPrefs.customColors,
                        ink: e.target.value,
                      },
                    })
                  }
                  style={{
                    width: 24,
                    height: 24,
                    border: 'none',
                    background: 'transparent',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                />
              </label>

              <span
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  padding: '3px 9px',
                  borderRadius: 999,
                  background: ratio >= 4.5 ? glass.accentSoft : 'rgba(209,75,63,0.14)',
                  color: ratio >= 4.5 ? glass.accentBright : theme.danger,
                }}
              >
                对比度 {ratio.toFixed(1)} · {ratioLabel}
              </span>
            </div>
          );
        })() : null}
      </div>
    </div>
    );
  };

  // ---- 共享：侧边栏/手机抽屉内容（目录 / 笔记 / 书签 / 本节） ----
  const tocEntries = useMemo(
    () => buildWebnovelTocEntries(book.chapters, webnovelDirectory ?? null),
    [book.chapters, webnovelDirectory]
  );
  const pendingChapterBusy = Boolean(webnovelPendingChapterIndex) || Boolean(webnovelContinuation?.loading);

  const renderSidebarBody = (closeOnSelect: boolean) => {
    if (panelTab === 'toc') {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {webnovelDirectory ? (
            <div
              style={{
                fontSize: 12,
                color: glass.muted,
                padding: '2px 8px 8px',
                display: 'flex',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <span>共 {webnovelDirectory.totalChapters} 章</span>
              <span>
                已缓存 {webnovelContinuation?.loadedChapters ?? book.chapters.length} 章 · 点任意章节实时加载
              </span>
            </div>
          ) : null}
          {tocEntries.map((entry) => {
            if (entry.kind === 'pending') {
              const isOpening = webnovelPendingChapterIndex === entry.index;
              return (
                <button
                  key={`pending-ch-${entry.index}`}
                  type="button"
                  disabled={pendingChapterBusy || !onOpenWebnovelChapter}
                  onClick={() => {
                    onOpenWebnovelChapter?.(entry.index);
                    if (closeOnSelect) setMobileDrawerOpen(false);
                  }}
                  title="点击实时加载这一章"
                  style={{
                    width: '100%',
                    minHeight: 44,
                    border: 'none',
                    textAlign: 'left',
                    padding: '9px 10px',
                    borderRadius: 9,
                    background: 'transparent',
                    color: glass.muted,
                    fontWeight: 500,
                    fontSize: 13,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    cursor: pendingChapterBusy ? 'wait' : 'pointer',
                    opacity: isOpening ? 0.6 : 0.82,
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {entry.title}
                  </span>
                  <span style={{ flexShrink: 0, fontSize: 12, whiteSpace: 'nowrap' }}>
                    {isOpening ? '加载中…' : '在线'}
                  </span>
                </button>
              );
            }
            const chapter = entry.chapter;
            return (
              <div key={chapter.chapterId} style={{ marginBottom: 6 }}>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 700,
                    color: glass.muted,
                    padding: '6px 8px 4px',
                    display: 'flex',
                    justifyContent: 'space-between',
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {chapter.chapterTitle}
                  </span>
                  <span style={{ flexShrink: 0, marginLeft: 8, opacity: 0.7 }}>
                    {chapter.readCardsCount}/{chapter.totalCount}
                  </span>
                </div>
                {chapter.cards.map((card) => {
                  const isCur = card.id === activeCard.id;
                  const isBm = bookmarkedCardIds.has(card.id);
                  const isDone = completedCardIds.has(card.id);
                  const sec = flatSections.find((s) => s.card.id === card.id);
                  return (
                    <button
                      key={card.id}
                      type="button"
                      onClick={() => {
                        if (sec) {
                          const targetId = sec.card.id;
                          engineCurrentCardIdRef.current = targetId;
                          pendingGoToCardIdRef.current = targetId;
                          void viewRef.current?.goTo(targetId).finally(() => {
                            if (pendingGoToCardIdRef.current === targetId) {
                              pendingGoToCardIdRef.current = null;
                            }
                          });
                          onNavigateSection(sec);
                        }
                        if (closeOnSelect) setMobileDrawerOpen(false);
                      }}
                      style={{
                        width: '100%',
                        minHeight: 44,
                        border: 'none',
                        textAlign: 'left',
                        padding: '10px 10px',
                        borderRadius: 9,
                        cursor: 'pointer',
                        background: isCur ? glass.accentSoft : 'transparent',
                        color: isCur ? glass.accentBright : glass.ink,
                        fontWeight: isCur ? 700 : 500,
                        fontSize: 13.2,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {card.title}
                      </span>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          flexShrink: 0,
                        }}
                      >
                        {isBm ? (
                          <IconBookmark size={13} filled style={{ color: glass.amber }} />
                        ) : null}
                        {isDone ? (
                          <IconCheck size={13} style={{ color: glass.accentBright, opacity: 0.85 }} />
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
          {webnovelContinuation?.hasMore && !webnovelDirectory ? (
            <div style={{ padding: '10px 4px 16px' }}>
              <button
                type="button"
                disabled={webnovelContinuation.loading || Boolean(webnovelPendingChapterIndex)}
                onClick={webnovelContinuation.onLoadMore}
                style={{
                  width: '100%',
                  minHeight: 44,
                  border: `1px solid ${glass.accentBorder}`,
                  background: glass.accentSoft,
                  color: glass.accentBright,
                  borderRadius: 10,
                  padding: '10px 12px',
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: webnovelContinuation.loading || webnovelPendingChapterIndex ? 'wait' : 'pointer',
                  opacity: webnovelContinuation.loading || webnovelPendingChapterIndex ? 0.65 : 1,
                }}
              >
                {webnovelContinuation.loading ? '正在加载下一章…' : '加载下一章'}
              </button>
              {webnovelContinuation.error ? (
                <div style={{ marginTop: 6, fontSize: 12, color: '#C64B38', padding: '0 4px' }}>
                  {webnovelContinuation.error}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      );
    }

    if (panelTab === 'notes') {
      if (bookReadingNotes.length === 0) {
        return (
          <div style={{ textAlign: 'center', padding: '36px 14px', fontSize: 13, color: glass.muted }}>
            还没有划线或想法，拖动选中正文任意一句话即可划线或记录想法。
          </div>
        );
      }
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {bookReadingNotes.map((item) => {
            const app = noteStyles[item.id];
            const barColor =
              HIGHLIGHT_COLORS[app?.color ?? 'amber']?.hex ?? glass.amber;
            const sec = flatSections.find((s) => s.card.id === item.cardId);
            return (
              <div
                key={item.id}
                onClick={() => {
                  if (sec) onNavigateSection(sec);
                  if (closeOnSelect) setMobileDrawerOpen(false);
                }}
                style={{
                  padding: '11px 12px',
                  borderRadius: 12,
                  background: glass.cardBg,
                  border: `1px solid ${appPalette.hairline}`,
                  cursor: 'pointer',
                }}
              >
                {item.passage ? (
                  <div
                    style={{
                      fontSize: 12.5,
                      lineHeight: 1.58,
                      color: glass.muted,
                      borderLeft: `2.5px solid ${barColor}`,
                      paddingLeft: 8,
                      marginBottom: 6,
                    }}
                  >
                    {item.passage}
                  </div>
                ) : null}
                <div style={{ fontSize: 13, color: glass.ink, lineHeight: 1.55 }}>
                  {item.note}
                </div>
                <div
                  style={{
                    marginTop: 7,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 12,
                    color: glass.muted,
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.chapterTitle}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditNoteInModal(item);
                    }}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: glass.accentBright,
                      fontWeight: 600,
                      fontSize: 12,
                      minHeight: 36,
                      padding: '4px 8px',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    编辑
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    if (panelTab === 'bookmarks') {
      if (bookmarkedSections.length === 0) {
        return (
          <div style={{ textAlign: 'center', padding: '36px 14px', fontSize: 13, color: glass.muted }}>
            还没有书签，点击书签图标即可标记当前章节。
          </div>
        );
      }
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
          {bookmarkedSections.map((sec) => (
            <button
              key={sec.card.id}
              type="button"
              onClick={() => {
                onNavigateSection(sec);
                if (closeOnSelect) setMobileDrawerOpen(false);
              }}
              style={{
                width: '100%',
                minHeight: 44,
                textAlign: 'left',
                padding: '11px 12px',
                borderRadius: 12,
                background: glass.cardBg,
                border: `1px solid ${appPalette.hairline}`,
                cursor: 'pointer',
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700, color: glass.accentBright, marginBottom: 3 }}>
                {sec.chapter.chapterTitle}
              </div>
              <div style={{ fontSize: 13, color: glass.ink }}>{sec.card.title}</div>
            </button>
          ))}
        </div>
      );
    }

    // 本节工具（AI 精炼 / 隐私权限 / 抽一题 / 标已读）
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div
          style={{
            padding: 12,
            borderRadius: 14,
            background: glass.cardBg,
            border: `1px solid ${appPalette.hairline}`,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 700, color: glass.ink, marginBottom: 4 }}>
            本节权限与隐私
          </div>
          <div style={{ fontSize: 12, color: glass.muted, lineHeight: 1.55, marginBottom: 10 }}>
            {activeCard.localOnly
              ? '当前为「仅本机」模式，正文不会发送到在线 AI 服务。'
              : '当前允许在你主动提问、朗读或精炼时使用在线 AI。'}
          </div>
          <button
            type="button"
            onClick={onToggleLocalOnly}
            style={{
              width: '100%',
              minHeight: 44,
              borderRadius: 10,
              border: `1px solid ${glass.accentBorder}`,
              background: glass.accentSoft,
              color: glass.accentBright,
              fontSize: 12.5,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            {activeCard.localOnly ? <IconLock size={14} /> : <IconShield size={14} />}
            <span>
              {activeCard.localOnly
                ? '当前仅本机（点此切换权限）'
                : '当前允许 AI（点此改为仅本机）'}
            </span>
          </button>
        </div>

        <div
          style={{
            padding: 12,
            borderRadius: 14,
            background: glass.cardBg,
            border: `1px solid ${appPalette.hairline}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 700, color: glass.ink }}>
            晴语伴读闭环
          </div>
          <button
            type="button"
            onClick={() => {
              if (closeOnSelect) setMobileDrawerOpen(false);
              onMarkSectionRead();
            }}
            style={{
              minHeight: 44,
              borderRadius: 10,
              border: `1px solid ${appPalette.hairline}`,
              background: glass.recessedBg,
              color: isCompleted ? glass.accentBright : glass.ink,
              fontSize: 12.5,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            <IconCheck size={14} />
            <span>{isCompleted ? '本节已标记为已读' : '标记本节已读'}</span>
          </button>
          <button
            type="button"
            disabled={distillingChapter}
            onClick={() => {
              if (closeOnSelect) setMobileDrawerOpen(false);
              onRequestDistillChapter();
            }}
            style={{
              minHeight: 44,
              borderRadius: 10,
              border: `1px solid ${appPalette.hairline}`,
              background: glass.recessedBg,
              color: glass.ink,
              fontSize: 12.5,
              fontWeight: 600,
              cursor: 'pointer',
              opacity: distillingChapter ? 0.6 : 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            <IconSpark size={14} style={{ color: glass.accentBright }} />
            <span>
              {distillingChapter
                ? '正在精炼本章…'
                : canRefineChapter
                  ? 'AI 精炼本章学习要点'
                  : '查看/设置本章 AI 精炼'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (closeOnSelect) setMobileDrawerOpen(false);
              onOpenQuiz();
            }}
            style={{
              minHeight: 44,
              borderRadius: 10,
              border: `1px solid ${appPalette.hairline}`,
              background: glass.recessedBg,
              color: glass.ink,
              fontSize: 12.5,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            <IconQuiz size={14} style={{ color: glass.muted }} />
            <span>针对本节抽一题测验</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (closeOnSelect) setMobileDrawerOpen(false);
              onPractice();
            }}
            style={{
              minHeight: 44,
              borderRadius: 999,
              border: 'none',
              background: appPalette.warm,
              color: '#FFFFFF',
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            <IconMic size={15} />
            <span>用本节实时语音开口练</span>
          </button>
        </div>
      </div>
    );
  };

  // ---- 计算划选气泡定位 ----
  const popoverStyle = useMemo<React.CSSProperties | null>(() => {
    if (!selection) return null;
    const estW = 308;
    const estH = 82;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const centerX = selection.rect.left + selection.rect.width / 2;
    const left = Math.max(10, Math.min(vw - estW - 10, centerX - estW / 2));
    const placeBottom = selection.rect.top - estH - 14 < 12;
    const top = placeBottom ? selection.rect.bottom + 12 : selection.rect.top - estH - 12;
    return {
      left,
      top: Math.max(10, top),
      background: theme.isDark
        ? 'rgba(34, 42, 40, 0.80)'
        : 'rgba(24, 34, 30, 0.80)',
      color: theme.bubbleInk,
    };
  }, [selection, theme.isDark, theme.bubbleInk]);

  const layoutLabelMap: Record<DesktopReaderLayout, string> = {
    spread: '双栏纸书',
    single: '单栏纸卡',
    scroll: '上下滚动',
  };

  return (
    <div
      ref={shellRef}
      className="lt-wr-shell"
      data-testid="weread-foliate-reader"
      style={
        {
          backgroundColor: isDesktop ? theme.canvasBg : theme.paperBg,
          color: theme.ink,
          '--lt-accent': theme.accent,
          '--lt-surface': theme.surface,
        } as React.CSSProperties
      }
    >
      {/* 护眼亮度遮罩 */}
      {visualPrefs.brightness < 100 ? (
        <div
          className="lt-wr-dimmer"
          style={{ opacity: ((100 - visualPrefs.brightness) / 100) * 0.68 }}
        />
      ) : null}

      {/* 护眼暖光色温遮罩 */}
      {visualPrefs.warmth > 0 ? (
        <div
          className="lt-wr-warmth-layer"
          style={{ opacity: (visualPrefs.warmth / 100) * 0.22 }}
        />
      ) : null}

      {/* ============ 形态一：桌面网页端左侧磨砂玻璃可折叠边栏 ============ */}
      {isDesktop ? (
        <aside
          className={`lt-wr-sidebar lt-frosted-grain${desktopSidebarOpen ? '' : ' collapsed'}`}
          style={{
            ...getWebFrostedSurfaceCss(glass, 'sideDrawer'),
            ...webGlassBlur,
            color: glass.ink,
            borderRight: `1px solid ${chromeRim}`,
          }}
        >
          <div
            style={{
              padding: '16px 14px 12px',
              borderBottom: `1px solid ${appPalette.hairline}`,
              display: 'flex',
              alignItems: 'center',
              gap: 11,
            }}
          >
            {book.coverUri ? (
              <img
                src={book.coverUri}
                alt={book.title}
                style={{
                  width: 42,
                  height: 58,
                  borderRadius: 6,
                  objectFit: 'cover',
                  boxShadow: '0 3px 10px rgba(0,0,0,0.14)',
                  flexShrink: 0,
                }}
              />
            ) : (
              <div
                style={{
                  width: 42,
                  height: 58,
                  borderRadius: 6,
                  background: book.coverColor || glass.accent,
                  color: '#FFF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 12,
                  fontWeight: 700,
                  padding: 4,
                  textAlign: 'center',
                  flexShrink: 0,
                }}
              >
                {book.title.slice(0, 4)}
              </div>
            )}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                style={{
                  fontSize: 13.5,
                  fontWeight: 700,
                  color: glass.ink,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {book.title}
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: glass.muted,
                  marginTop: 3,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {book.author || '本地书籍'} · 已读 {book.readProgressPercent}%
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDesktopSidebarOpen(false)}
              aria-label="收起侧边栏"
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                border: 'none',
                background: 'transparent',
                color: glass.muted,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <IconClose size={16} />
            </button>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, 1fr)',
              padding: '4px 10px 0',
              borderBottom: `1px solid ${appPalette.hairline}`,
            }}
          >
            {(
              [
                { key: 'toc', label: '目录' },
                { key: 'notes', label: `笔记 ${bookReadingNotes.length}` },
                { key: 'bookmarks', label: `书签 ${bookmarkedSections.length}` },
                { key: 'tools', label: '本节' },
              ] as const
            ).map((t) => {
              const active = panelTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setPanelTab(t.key)}
                  style={{
                    minHeight: 44,
                    border: 'none',
                    background: 'transparent',
                    color: active ? glass.accentBright : glass.muted,
                    borderBottom: active ? `2px solid ${glass.accentBright}` : '2px solid transparent',
                    fontSize: 12,
                    fontWeight: 700,
                    padding: '9px 2px',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <div
            className="lt-wr-scroll"
            style={{ flex: 1, overflowY: 'auto', padding: '10px 10px 24px' }}
          >
            {renderSidebarBody(false)}
          </div>
        </aside>
      ) : null}

      {/* ============ 主阅读舞台（桌面居中书页卡片 / 手机全屏无边框纸张） ============ */}
      <main className={`lt-wr-main ${isDesktop ? 'desktop' : 'mobile'}`}>
        {/* 桌面顶部极简栏 */}
        {isDesktop ? (
          <header
            style={{
              width: '100%',
              maxWidth: 1120,
              minHeight: 54,
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              userSelect: 'none',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              <button
                type="button"
                onClick={onBack}
                aria-label="返回书架"
                style={{
                  ...getWebFrostedSurfaceCss(glass, 'pill'),
                  ...webGlassBlur,
                  border: `1px solid ${chromeRim}`,
                  color: glass.ink,
                  borderRadius: 999,
                  minHeight: 44,
                  minWidth: 44,
                  padding: '6px 14px 6px 10px',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  flexShrink: 0,
                }}
              >
                <IconBack size={14} />
                <span>书架</span>
              </button>
              <button
                type="button"
                onClick={() => setDesktopSidebarOpen((prev) => !prev)}
                aria-label="展开或收起目录栏"
                style={{
                  ...(desktopSidebarOpen
                    ? { background: glass.accentSoft }
                    : getWebFrostedSurfaceCss(glass, 'pill')),
                  ...webGlassBlur,
                  border: `1px solid ${desktopSidebarOpen ? glass.accentBorder : chromeRim}`,
                  color: desktopSidebarOpen ? glass.accentBright : glass.ink2,
                  borderRadius: 999,
                  minHeight: 44,
                  minWidth: 44,
                  padding: '6px 14px',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                目录栏
              </button>
              <span
                style={{
                  fontSize: 13.5,
                  fontWeight: 700,
                  color: theme.ink,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {book.title}
              </span>
              <span
                style={{
                  fontSize: 12,
                  color: theme.inkSubtle,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                · {activeChapter.chapterTitle}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
              <button
                type="button"
                onClick={cycleDesktopLayout}
                style={{
                  ...getWebFrostedSurfaceCss(glass, 'pill'),
                  ...webGlassBlur,
                  border: `1px solid ${glass.accentBorder}`,
                  backgroundImage: 'none',
                  backgroundColor: glass.accentSoft,
                  color: glass.accentBright,
                  borderRadius: 999,
                  minHeight: 44,
                  minWidth: 44,
                  padding: '6px 14px',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {layoutLabelMap[visualPrefs.desktopLayout]}
              </button>
              <span style={{ fontSize: 12, color: theme.inkMuted, minWidth: 36, textAlign: 'right' }}>
                {displayPct}%
              </span>
            </div>
          </header>
        ) : null}

        {/* 纸书卡片容器 */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            width: '100%',
            maxWidth: isDesktop ? 1120 : 'none',
            display: 'flex',
            justifyContent: 'center',
            position: 'relative',
          }}
        >
          <div
            ref={paperCardRef}
            className={`lt-wr-paper ${isDesktop ? 'desktop' : 'mobile'}${
              isDesktop && visualPrefs.desktopLayout !== 'spread' ? ' single-col' : ''
            }`}
            style={{
              backgroundColor: theme.paperBg,
              boxShadow: isDesktop ? theme.cardShadow : 'none',
              border: isDesktop ? `1px solid ${theme.divider}` : 'none',
            }}
          >
            {/* 纸张微纹理层（宣纸细纹 / 古籍肌理，叠于书页之上并随质感丝滑淡入淡出） */}
            <div
              className={`lt-wr-paper-tex lt-wr-paper-tex-xuan ${
                theme.isDark ? 'lt-wr-paper-tex-dark' : 'lt-wr-paper-tex-light'
              }`}
              style={{
                opacity: visualPrefs.paperTexture === 'xuan' ? (theme.isDark ? 0.55 : 0.78) : 0,
              }}
            />
            <div
              className={`lt-wr-paper-tex lt-wr-paper-tex-linen ${
                theme.isDark ? 'lt-wr-paper-tex-dark' : 'lt-wr-paper-tex-light'
              }`}
              style={{
                opacity: visualPrefs.paperTexture === 'linen' ? (theme.isDark ? 0.65 : 0.92) : 0,
              }}
            />

            {/* 页角橙色丝带书签 */}
            <div
              style={{
                position: 'absolute',
                top: 0,
                right: isDesktop ? 22 : 12,
                width: isDesktop ? 14 : 11,
                height: isDesktop ? 30 : 22,
                backgroundColor: theme.warm,
                clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% 76%, 0 100%)',
                boxShadow: '0 3px 10px rgba(227, 120, 58, 0.36)',
                zIndex: 14,
                opacity: isBookmarked ? 1 : 0,
                transform: isBookmarked ? 'translateY(0)' : 'translateY(-10px)',
                transition: 'all 0.2s cubic-bezier(0.22, 1, 0.36, 1)',
                pointerEvents: 'none',
              }}
            />

            {/* 手机端极简页眉 */}
            {!isDesktop ? (
              <div
                style={{
                  height: 32,
                  flexShrink: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '6px 20px 0',
                  fontSize: 12,
                  color: theme.inkSubtle,
                  userSelect: 'none',
                }}
              >
                <span
                  style={{
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    paddingRight: 18,
                  }}
                >
                  {activeChapter.chapterTitle}
                </span>
                <span style={{ flexShrink: 0, marginRight: isBookmarked ? 14 : 0 }}>
                  {visualPrefs.mobileFlow === 'scrolled' ? '上下滚动' : '左右翻页'}
                </span>
              </div>
            ) : null}

            {/* 桌面双栏书脊光影（仅在真正双栏宽度 >= 880px 时显示） */}
            {showSpreadSpine ? (
              <div
                style={{
                  position: 'absolute',
                  top: 24,
                  bottom: audiobookOpen ? 168 : 48,
                  left: '50%',
                  width: 24,
                  transform: 'translateX(-50%)',
                  pointerEvents: 'none',
                  zIndex: 4,
                  background: `linear-gradient(90deg, transparent, rgba(0,0,0,0.032) 48%, ${theme.divider} 50%, rgba(0,0,0,0.022) 52%, transparent)`,
                }}
              />
            ) : null}

            {/* 真正的 foliate-js EPUB 渲染宿主 */}
            <div ref={foliateHostRef} className="lt-wr-foliate-host" />

            {/* 在线连载 TXT 读到当前章末节且下一章尚未缓存时，底部提供实时进入下一章入口 */}
            {(() => {
              const nextChIdx = findAdjacentUnloadedChapter(1);
              const nextChTitle =
                nextChIdx !== null
                  ? webnovelDirectory?.chapters.find((c) => c.index === nextChIdx)?.title ||
                    `第 ${nextChIdx} 章`
                  : null;
              const showLegacy = !webnovelDirectory && Boolean(webnovelContinuation?.hasMore) && activeGlobalIndex >= flatSections.length - 1;
              if (nextChIdx === null && !showLegacy) return null;
              const isBusy = Boolean(webnovelPendingChapterIndex) || Boolean(webnovelContinuation?.loading);
              return (
                <div
                  style={{
                    flexShrink: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 10,
                    padding: isDesktop ? '8px 20px 6px' : '6px 16px 4px',
                    zIndex: 12,
                  }}
                >
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      if (nextChIdx !== null) onOpenWebnovelChapter?.(nextChIdx);
                      else webnovelContinuation?.onLoadMore();
                    }}
                    style={{
                      border: `1px solid ${theme.accent}`,
                      background: theme.accentSoft,
                      color: theme.accent,
                      borderRadius: 999,
                      padding: '7px 18px',
                      fontSize: 12.5,
                      fontWeight: 700,
                      cursor: isBusy ? 'wait' : 'pointer',
                      opacity: isBusy ? 0.65 : 1,
                      maxWidth: '90%',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {webnovelPendingChapterIndex
                      ? `正在加载第 ${webnovelPendingChapterIndex} 章…`
                      : webnovelContinuation?.loading
                        ? '正在加载下一章…'
                        : nextChTitle
                          ? `下一章：${nextChTitle}`
                          : '加载下一章'}
                  </button>
                </div>
              );
            })()}

            {/* 听书控制条开启时为底部悬浮条预留净空区，防止遮挡正文底部文字 */}
            {audiobookOpen ? (
              <div
                aria-hidden="true"
                data-testid="audiobook-dock-spacer"
                style={{
                  height: isDesktop ? 118 : 112,
                  flexShrink: 0,
                  pointerEvents: 'none',
                }}
              />
            ) : null}

            {engineError ? (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 24,
                  backgroundColor: theme.paperBg,
                }}
              >
                <div
                  className="lt-frosted-grain"
                  style={{
                    ...getWebFrostedSurfaceCss(glass, 'pill'),
                    ...webGlassBlur,
                    border: `1px solid ${chromeRim}`,
                    borderRadius: 20,
                    padding: '20px 24px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 12,
                    color: glass.muted,
                    fontSize: 13.5,
                    maxWidth: 420,
                  }}
                >
                  <span style={{ color: glass.ink, fontWeight: 600 }}>阅读引擎加载异常：{engineError}</span>
                  <button
                    type="button"
                    onClick={onBack}
                    style={{
                      border: 'none',
                      borderRadius: 999,
                      background: glass.accent,
                      color: '#FFF',
                      minHeight: 44,
                      minWidth: 44,
                      padding: '10px 22px',
                      cursor: 'pointer',
                      fontWeight: 700,
                      fontSize: 13,
                    }}
                  >
                    返回书架
                  </button>
                </div>
              </div>
            ) : null}

            {/* 手机端极简页脚 */}
            {!isDesktop ? (
              <div
                style={{
                  height: 32,
                  flexShrink: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '2px 20px 8px',
                  fontSize: 12,
                  color: theme.inkSubtle,
                  userSelect: 'none',
                }}
              >
                <span>
                  第 {activeGlobalIndex + 1} / {flatSections.length} 节
                </span>
                <span>{displayPct}%</span>
              </div>
            ) : null}

            {/* 桌面端卡片磨砂底栏（‹ 上一页 / 进度条 / 下一页 ›） */}
            {isDesktop ? (
              <footer
                className="lt-frosted-grain"
                style={{
                  minHeight: 54,
                  flexShrink: 0,
                  padding: '5px 22px',
                  ...getWebFrostedSurfaceCss(glass, 'bottom'),
                  ...webGlassBlur,
                  borderTop: `1px solid ${chromeRim}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 14,
                  fontSize: 12,
                  color: glass.muted,
                  userSelect: 'none',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelection(null);
                    handleDirectionalTurn(-1);
                  }}
                  style={{
                    border: `1px solid ${appPalette.hairline}`,
                    background: glass.cardBg,
                    color: glass.ink2,
                    borderRadius: 999,
                    minHeight: 44,
                    minWidth: 44,
                    padding: '6px 14px 6px 10px',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 3,
                  }}
                >
                  <IconBack size={13} />
                  <span>上一页</span>
                </button>

                <div style={{ flex: 1, maxWidth: 460, display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span
                    style={{
                      whiteSpace: 'nowrap',
                      maxWidth: 160,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      color: glass.ink2,
                      fontWeight: 600,
                    }}
                  >
                    第 {activeGlobalIndex + 1}/{flatSections.length} 节
                  </span>
                  <input
                    className="lt-frosted-slider"
                    type="range"
                    min={0}
                    max={1000}
                    value={Math.round(
                      (bookFraction > 0
                        ? bookFraction
                        : activeGlobalIndex / Math.max(1, flatSections.length)) * 1000
                    )}
                    onChange={(e) => {
                      const frac = Math.max(0, Math.min(1, Number(e.target.value) / 1000));
                      setBookFraction(frac);
                      void viewRef.current?.goToFraction(frac);
                    }}
                    style={
                      {
                        flex: 1,
                        background: `linear-gradient(90deg, ${glass.accent} ${displayPct}%, ${glass.track} ${displayPct}%)`,
                        '--lt-thumb-color': glass.accent,
                      } as React.CSSProperties
                    }
                  />
                  <span
                    style={{
                      minWidth: 42,
                      textAlign: 'center',
                      padding: '3px 8px',
                      borderRadius: 999,
                      background: glass.cardBg,
                      border: `1px solid ${appPalette.hairline}`,
                      color: glass.ink,
                      fontSize: 12,
                      fontWeight: 700,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {displayPct}%
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setSelection(null);
                    handleDirectionalTurn(1);
                  }}
                  style={{
                    border: `1px solid ${appPalette.hairline}`,
                    background: glass.cardBg,
                    color: glass.ink2,
                    borderRadius: 999,
                    minHeight: 44,
                    minWidth: 44,
                    padding: '6px 10px 6px 14px',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 3,
                  }}
                >
                  <span>下一页</span>
                  <IconChevronRight size={13} />
                </button>
              </footer>
            ) : null}

            {/* ============ 手机端磨砂玻璃上下夹击菜单（复用 V3 磨砂玻璃系统） ============ */}
            {!isDesktop ? (
              <>
                <div
                  className="lt-frosted-grain"
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    padding: '8px 10px',
                    ...getWebFrostedSurfaceCss(glass, 'bar'),
                    ...webGlassBlur,
                    borderBottom: `1px solid ${chromeRim}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 4,
                    zIndex: 30,
                    transform: mobileChromeOpen ? 'translateY(0)' : 'translateY(-108%)',
                    visibility: mobileChromeOpen ? 'visible' : 'hidden',
                    pointerEvents: mobileChromeOpen ? 'auto' : 'none',
                    transition: 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
                    userSelect: 'none',
                  }}
                >
                  <button
                    type="button"
                    onClick={onBack}
                    aria-label="返回书架"
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 22,
                      border: 'none',
                      background: 'transparent',
                      color: glass.ink,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <IconBack size={20} />
                  </button>
                  <span
                    style={{
                      flex: 1,
                      fontSize: 14.5,
                      fontWeight: 600,
                      color: glass.ink,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {book.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileChromeOpen(false);
                      onOpenSearch();
                    }}
                    aria-label="搜索本书"
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 22,
                      border: 'none',
                      background: 'transparent',
                      color: glass.ink,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <IconSearch size={18} />
                  </button>
                  <button
                    type="button"
                    onClick={onToggleBookmark}
                    aria-label={isBookmarked ? '取消书签' : '添加书签'}
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 22,
                      border: 'none',
                      background: isBookmarked ? appPalette.warmSoft : 'transparent',
                      color: isBookmarked ? appPalette.warm : glass.ink,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <IconBookmark size={18} filled={isBookmarked} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileChromeOpen(false);
                      setPanelTab('tools');
                      setMobileDrawerOpen(true);
                    }}
                    aria-label="更多选项"
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 22,
                      border: 'none',
                      background: 'transparent',
                      color: glass.ink,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <IconMore size={18} />
                  </button>
                </div>

                <div
                  className="lt-frosted-grain"
                  style={{
                    position: 'absolute',
                    bottom: 0,
                    left: 0,
                    right: 0,
                    ...getWebFrostedSurfaceCss(glass, 'bottom'),
                    ...webGlassBlur,
                    borderTop: `1px solid ${chromeRim}`,
                    padding: '10px 14px 16px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    zIndex: 30,
                    transform: mobileChromeOpen ? 'translateY(0)' : 'translateY(108%)',
                    visibility: mobileChromeOpen ? 'visible' : 'hidden',
                    pointerEvents: mobileChromeOpen ? 'auto' : 'none',
                    transition: 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
                    userSelect: 'none',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {(() => {
                      const prevUnloaded = findAdjacentUnloadedChapter(-1);
                      const prevDisabled = activeGlobalIndex <= 0 && prevUnloaded === null;
                      return (
                        <button
                          type="button"
                          disabled={prevDisabled}
                          onClick={() => {
                            if (prevUnloaded !== null) {
                              onOpenWebnovelChapter?.(prevUnloaded);
                              return;
                            }
                            const prev = flatSections[activeGlobalIndex - 1];
                            if (prev) onNavigateSection(prev);
                          }}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: glass.ink2,
                            minHeight: 44,
                            minWidth: 44,
                            padding: '0 6px',
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: prevDisabled ? 'default' : 'pointer',
                            opacity: prevDisabled ? 0.35 : 1,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {prevUnloaded !== null ? '上一章' : '上一节'}
                        </button>
                      );
                    })()}
                    <input
                      className="lt-frosted-slider"
                      type="range"
                      min={0}
                      max={1000}
                      value={Math.round(
                        (bookFraction > 0
                          ? bookFraction
                          : activeGlobalIndex / Math.max(1, flatSections.length)) * 1000
                      )}
                      onChange={(e) => {
                        const frac = Math.max(0, Math.min(1, Number(e.target.value) / 1000));
                        setBookFraction(frac);
                        void viewRef.current?.goToFraction(frac);
                      }}
                      style={
                        {
                          flex: 1,
                          minWidth: 0,
                          width: '100%',
                          background: `linear-gradient(90deg, ${glass.accent} ${displayPct}%, ${glass.track} ${displayPct}%)`,
                          '--lt-thumb-color': glass.accent,
                        } as React.CSSProperties
                      }
                    />
                    {(() => {
                      const nextUnloaded = findAdjacentUnloadedChapter(1);
                      const nextDisabled = activeGlobalIndex >= flatSections.length - 1 && nextUnloaded === null;
                      return (
                        <button
                          type="button"
                          disabled={nextDisabled}
                          onClick={() => {
                            if (nextUnloaded !== null) {
                              onOpenWebnovelChapter?.(nextUnloaded);
                              return;
                            }
                            const next = flatSections[activeGlobalIndex + 1];
                            if (next) onNavigateSection(next, { markPreviousRead: true });
                          }}
                          style={{
                            border: 'none',
                            background: 'transparent',
                            color: glass.ink2,
                            minHeight: 44,
                            minWidth: 44,
                            padding: '0 6px',
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: nextDisabled ? 'default' : 'pointer',
                            opacity: nextDisabled ? 0.35 : 1,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {nextUnloaded !== null ? '下一章' : '下一节'}
                        </button>
                      );
                    })()}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileChromeOpen(false);
                        setPanelTab('toc');
                        setMobileDrawerOpen(true);
                      }}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: glass.ink,
                        minHeight: 48,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        padding: '4px 0',
                        fontSize: 12,
                        fontWeight: 500,
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ height: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                        <IconToc size={20} />
                      </span>
                      <span>目录</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileChromeOpen(false);
                        onToggleAudiobook();
                      }}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: audiobookOpen ? glass.accentBright : glass.ink,
                        minHeight: 48,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        padding: '4px 0',
                        fontSize: 12,
                        fontWeight: 500,
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ height: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                        <IconHeadphones size={20} />
                      </span>
                      <span>朗读</span>
                    </button>
                    <button
                      type="button"
                      onClick={onToggleNightMode}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: readerNightMode ? glass.accentBright : glass.ink,
                        minHeight: 48,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        padding: '4px 0',
                        fontSize: 12,
                        fontWeight: 500,
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ height: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                        {readerNightMode ? <IconSun size={19} /> : <IconMoon size={19} />}
                      </span>
                      <span>{readerNightMode ? '日间' : '夜间'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileChromeOpen(false);
                        setMobileAaOpen(true);
                      }}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: glass.ink,
                        minHeight: 48,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        padding: '4px 0',
                        fontSize: 12,
                        fontWeight: 500,
                        cursor: 'pointer',
                      }}
                    >
                      <span
                        style={{
                          height: 22,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 16,
                          fontWeight: 600,
                          letterSpacing: '-0.3px',
                        }}
                      >
                        Aa
                      </span>
                      <span>排版</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMobileChromeOpen(false);
                        onPractice();
                      }}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: appPalette.warm,
                        minHeight: 48,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        padding: '4px 0',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      <span style={{ height: 22, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                        <IconMic size={19} />
                      </span>
                      <span>开口练</span>
                    </button>
                  </div>
                </div>

                {/* 手机磨砂玻璃底部 Aa 排版抽屉（非模糊轻遮罩，后方文字于玻璃边缘折射） */}
                {mobileAaOpen ? (
                  <div
                    onClick={() => setMobileAaOpen(false)}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      background: glass.backdrop,
                      zIndex: 35,
                    }}
                  />
                ) : null}
                <div
                  className="lt-frosted-grain"
                  style={{
                    position: 'absolute',
                    left: 0,
                    right: 0,
                    bottom: 0,
                    maxHeight: 'calc(100% - 64px)',
                    overflowY: 'auto',
                    ...getWebFrostedSurfaceCss(glass, 'drawer'),
                    ...webGlassBlur,
                    color: glass.ink,
                    borderTop: `1px solid ${chromeRim}`,
                    borderRadius: '28px 28px 0 0',
                    padding: '14px 18px 22px',
                    zIndex: 36,
                    transform: mobileAaOpen ? 'translateY(0)' : 'translateY(106%)',
                    visibility: mobileAaOpen ? 'visible' : 'hidden',
                    pointerEvents: mobileAaOpen ? 'auto' : 'none',
                    transition: 'transform 0.25s cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                >
                  {renderAaControls(() => setMobileAaOpen(false), true)}
                </div>

                {/* 手机左侧滑出磨砂玻璃目录/笔记/书签抽屉 */}
                {mobileDrawerOpen ? (
                  <div
                    onClick={() => setMobileDrawerOpen(false)}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      background: glass.backdrop,
                      zIndex: 42,
                    }}
                  />
                ) : null}
                <div
                  className="lt-frosted-grain"
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: 0,
                    width: '86%',
                    maxWidth: 344,
                    ...getWebFrostedSurfaceCss(glass, 'sideDrawer'),
                    ...webGlassBlur,
                    color: glass.ink,
                    borderRight: `1px solid ${chromeRim}`,
                    zIndex: 45,
                    display: 'flex',
                    flexDirection: 'column',
                    transform: mobileDrawerOpen ? 'translateX(0)' : 'translateX(-104%)',
                    visibility: mobileDrawerOpen ? 'visible' : 'hidden',
                    pointerEvents: mobileDrawerOpen ? 'auto' : 'none',
                    transition: 'transform 0.25s cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                >
                  <div style={{ padding: '18px 16px 10px', borderBottom: `1px solid ${appPalette.hairline}` }}>
                    <div style={{ fontSize: 15, fontWeight: 700, color: glass.ink }}>
                      {book.title}
                    </div>
                    <div style={{ fontSize: 12, color: glass.muted, marginTop: 3 }}>
                      {book.author || '本地书籍'} · 已读 {book.readProgressPercent}%
                    </div>
                  </div>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(4, 1fr)',
                      padding: '4px 10px 0',
                      borderBottom: `1px solid ${appPalette.hairline}`,
                    }}
                  >
                    {(
                      [
                        { key: 'toc', label: '目录' },
                        { key: 'notes', label: `笔记 ${bookReadingNotes.length}` },
                        { key: 'bookmarks', label: '书签' },
                        { key: 'tools', label: '本节' },
                      ] as const
                    ).map((t) => {
                      const active = panelTab === t.key;
                      return (
                        <button
                          key={t.key}
                          type="button"
                          onClick={() => setPanelTab(t.key)}
                          style={{
                            minHeight: 44,
                            border: 'none',
                            background: 'transparent',
                            color: active ? glass.accentBright : glass.muted,
                            borderBottom: active ? `2px solid ${glass.accentBright}` : '2px solid transparent',
                            fontSize: 12,
                            fontWeight: 700,
                            padding: '9px 2px',
                            cursor: 'pointer',
                          }}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="lt-wr-scroll" style={{ flex: 1, overflowY: 'auto', padding: '10px 10px 24px' }}>
                    {renderSidebarBody(true)}
                  </div>
                </div>
              </>
            ) : null}

            {/* 磨砂悬浮查找条（从 BookSearch 定位回来后出现） */}
            {searchLocate ? (
              <div
                className="lt-frosted-grain"
                style={{
                  position: 'absolute',
                  bottom: isDesktop ? 62 : 46,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  maxWidth: 'calc(100% - 20px)',
                  zIndex: 28,
                  ...getWebFrostedSurfaceCss(glass, 'pill'),
                  ...webGlassBlur,
                  border: `1px solid ${chromeRim}`,
                  borderRadius: 999,
                  padding: '2px 6px 2px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 2,
                  fontSize: 12,
                  color: glass.ink,
                  whiteSpace: 'nowrap',
                }}
              >
                <span
                  style={{
                    fontWeight: 600,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  「{searchLocate.query}」{' '}
                  {searchLocate.totalHits > 0
                    ? `${searchLocate.hitIndex + 1}/${searchLocate.totalHits}`
                    : `第 ${searchLocate.index + 1} 段`}
                </span>
                <button
                  type="button"
                  onClick={() => onStepSearchHit(-1)}
                  disabled={searchLocate.totalHits <= 1}
                  aria-label="上一处搜索结果"
                  style={{
                    width: 44,
                    height: 44,
                    flexShrink: 0,
                    borderRadius: 22,
                    border: 'none',
                    background: 'transparent',
                    color: glass.ink,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: searchLocate.totalHits <= 1 ? 0.35 : 1,
                  }}
                >
                  <IconChevronUp size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => onStepSearchHit(1)}
                  disabled={searchLocate.totalHits <= 1}
                  aria-label="下一处搜索结果"
                  style={{
                    width: 44,
                    height: 44,
                    flexShrink: 0,
                    borderRadius: 22,
                    border: 'none',
                    background: 'transparent',
                    color: glass.ink,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: searchLocate.totalHits <= 1 ? 0.35 : 1,
                  }}
                >
                  <IconChevronDown size={16} />
                </button>
                <button
                  type="button"
                  onClick={onClearSearchLocate}
                  aria-label="关闭查找条"
                  style={{
                    width: 44,
                    height: 44,
                    flexShrink: 0,
                    borderRadius: 22,
                    border: 'none',
                    background: 'transparent',
                    color: glass.muted,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <IconClose size={15} />
                </button>
              </div>
            ) : null}

            {/* 写想法磨砂玻璃轻抽屉 */}
            {thoughtOpen && selection ? (
              <div
                className="lt-frosted-grain"
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  zIndex: 48,
                  ...getWebFrostedSurfaceCss(glass, 'drawer'),
                  ...webGlassBlur,
                  color: glass.ink,
                  borderTop: `1px solid ${chromeRim}`,
                  borderRadius: '26px 26px 0 0',
                  padding: '16px 20px 22px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 14.5, fontWeight: 700, color: glass.ink }}>
                    写下你的想法
                  </span>
                  <button
                    type="button"
                    onClick={() => setThoughtOpen(false)}
                    aria-label="关闭写想法"
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 22,
                      border: 'none',
                      background: 'transparent',
                      color: glass.muted,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <IconClose size={16} />
                  </button>
                </div>
                <div
                  style={{
                    fontSize: 12.5,
                    lineHeight: 1.6,
                    color: glass.muted,
                    borderLeft: `2.5px solid ${HIGHLIGHT_COLORS[hlColor].hex}`,
                    paddingLeft: 9,
                    maxHeight: 62,
                    overflow: 'hidden',
                  }}
                >
                  {selection.text}
                </div>
                <textarea
                  value={thoughtDraft}
                  onChange={(e) => setThoughtDraft(e.target.value)}
                  placeholder="记下读到这里时的启发，或打算怎么用在下次沟通里…"
                  autoFocus
                  style={{
                    width: '100%',
                    minHeight: 84,
                    borderRadius: 11,
                    border: `1px solid ${appPalette.hairline}`,
                    background: glass.recessedBg,
                    color: glass.ink,
                    padding: '10px 12px',
                    fontFamily: 'inherit',
                    fontSize: 13.5,
                    lineHeight: 1.6,
                    resize: 'none',
                    outline: 'none',
                  }}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setThoughtOpen(false)}
                    style={{
                      border: `1px solid ${appPalette.hairline}`,
                      background: glass.cardBg,
                      color: glass.ink,
                      borderRadius: 999,
                      minHeight: 44,
                      minWidth: 44,
                      padding: '8px 16px',
                      fontSize: 12.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={savingThought}
                    onClick={() => void handleSaveThought()}
                    style={{
                      border: 'none',
                      background: glass.accent,
                      color: '#FFF',
                      borderRadius: 999,
                      minHeight: 44,
                      minWidth: 44,
                      padding: '8px 20px',
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: 'pointer',
                      opacity: savingThought ? 0.6 : 1,
                    }}
                  >
                    {savingThought ? '保存中…' : '保存想法'}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* ============ 桌面端右侧磨砂玻璃竖排圆形悬浮工具条 ============ */}
        {isDesktop ? (
          <>
            <div className="lt-wr-controls" aria-label="磨砂玻璃悬浮阅读工具栏">
              <button
                type="button"
                className="lt-wr-ctrl-btn"
                data-tip="目录与笔记"
                aria-label="目录与笔记"
                onClick={() => {
                  setDesktopAaOpen(false);
                  setDesktopSidebarOpen((prev) => !prev);
                }}
                style={{
                  ...getWebFrostedSurfaceCss(glass, 'pill'),
                  ...webGlassBlur,
                  ...(desktopSidebarOpen ? { backgroundImage: 'none', backgroundColor: glass.accentSoft } : {}),
                  color: desktopSidebarOpen ? glass.accentBright : glass.ink,
                  border: `1px solid ${desktopSidebarOpen ? glass.accentBorder : chromeRim}`,
                }}
              >
                <IconToc size={19} />
              </button>

              <button
                type="button"
                className="lt-wr-ctrl-btn"
                data-tip="搜索本书"
                aria-label="搜索本书"
                onClick={() => {
                  setDesktopAaOpen(false);
                  onOpenSearch();
                }}
                style={{
                  ...getWebFrostedSurfaceCss(glass, 'pill'),
                  ...webGlassBlur,
                  ...(searchLocate ? { backgroundImage: 'none', backgroundColor: glass.accentSoft } : {}),
                  color: searchLocate ? glass.accentBright : glass.ink,
                  border: `1px solid ${searchLocate ? glass.accentBorder : chromeRim}`,
                }}
              >
                <IconSearch size={18} />
              </button>

              <button
                type="button"
                className="lt-wr-ctrl-btn"
                data-tip="排版与纸张"
                aria-label="排版与纸张"
                onClick={() => setDesktopAaOpen((prev) => !prev)}
                style={{
                  ...getWebFrostedSurfaceCss(glass, 'pill'),
                  ...webGlassBlur,
                  ...(desktopAaOpen ? { backgroundImage: 'none', backgroundColor: glass.accentSoft } : {}),
                  color: desktopAaOpen ? glass.accentBright : glass.ink,
                  border: `1px solid ${desktopAaOpen ? glass.accentBorder : chromeRim}`,
                  fontSize: 14.5,
                  fontWeight: 600,
                }}
              >
                Aa
              </button>

              <button
                type="button"
                className="lt-wr-ctrl-btn"
                data-tip="双栏 / 单栏 / 滚动"
                aria-label="切换版式"
                onClick={cycleDesktopLayout}
                style={{
                  ...getWebFrostedSurfaceCss(glass, 'pill'),
                  ...webGlassBlur,
                  color: glass.ink,
                  border: `1px solid ${chromeRim}`,
                }}
              >
                <IconColumns size={18} />
              </button>

              <button
                type="button"
                className="lt-wr-ctrl-btn"
                data-tip={isBookmarked ? '取消书签' : '添加书签'}
                aria-label={isBookmarked ? '取消书签' : '添加书签'}
                onClick={onToggleBookmark}
                style={{
                  ...getWebFrostedSurfaceCss(glass, 'pill'),
                  ...webGlassBlur,
                  ...(isBookmarked
                    ? { backgroundImage: 'none', backgroundColor: appPalette.warmSoft }
                    : {}),
                  color: isBookmarked ? appPalette.warm : glass.ink,
                  border: `1px solid ${isBookmarked ? appPalette.warmBorder : chromeRim}`,
                }}
              >
                <IconBookmark size={17} filled={isBookmarked} />
              </button>

              <button
                type="button"
                className="lt-wr-ctrl-btn"
                data-tip={audiobookOpen ? '关闭朗读' : 'AI 听书朗读'}
                aria-label="AI 听书朗读"
                onClick={onToggleAudiobook}
                style={{
                  ...getWebFrostedSurfaceCss(glass, 'pill'),
                  ...webGlassBlur,
                  ...(audiobookOpen ? { backgroundImage: 'none', backgroundColor: glass.accentSoft } : {}),
                  color: audiobookOpen ? glass.accentBright : glass.ink,
                  border: `1px solid ${audiobookOpen ? glass.accentBorder : chromeRim}`,
                }}
              >
                <IconHeadphones size={18} />
              </button>

              <button
                type="button"
                className="lt-wr-ctrl-btn"
                data-tip={readerNightMode ? '切换日间纸张' : '切换深夜模式'}
                aria-label="切换深浅色"
                onClick={onToggleNightMode}
                style={{
                  ...getWebFrostedSurfaceCss(glass, 'pill'),
                  ...webGlassBlur,
                  ...(readerNightMode ? { backgroundImage: 'none', backgroundColor: glass.accentSoft } : {}),
                  color: readerNightMode ? glass.accentBright : glass.ink,
                  border: `1px solid ${readerNightMode ? glass.accentBorder : chromeRim}`,
                }}
              >
                {readerNightMode ? <IconSun size={18} /> : <IconMoon size={18} />}
              </button>

              <button
                type="button"
                className="lt-wr-ctrl-btn"
                data-tip="晴语实时语音开口练"
                aria-label="晴语实时语音开口练"
                onClick={() => onPractice()}
                style={{
                  background: theme.warm,
                  color: '#FFFFFF',
                  border: 'none',
                  boxShadow: theme.btnShadow,
                }}
              >
                <IconMic size={18} />
              </button>
            </div>

            {/* 桌面悬浮磨砂玻璃 Aa 排版卡片 */}
            {desktopAaOpen ? (
              <div
                className="lt-frosted-grain"
                style={{
                  position: 'absolute',
                  right: 74,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 392,
                  maxHeight: 'calc(100vh - 76px)',
                  overflowY: 'auto',
                  ...getWebFrostedSurfaceCss(glass, 'popover'),
                  ...webGlassBlur,
                  color: glass.ink,
                  border: `1px solid ${chromeRim}`,
                  borderRadius: 24,
                  padding: '16px 18px 18px',
                  zIndex: 42,
                }}
              >
                {renderAaControls(() => setDesktopAaOpen(false))}
              </div>
            ) : null}
          </>
        ) : null}
      </main>

      {/* ============ 共享：微信读书 × Readest 双行划词气泡 ============ */}
      {selection && popoverStyle && !thoughtOpen ? (
        <div
          className="lt-wr-popover"
          style={popoverStyle}
          onMouseDown={(e) => e.preventDefault()}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 2, overflowX: 'auto', maxWidth: '100%' }}>
            <button
              type="button"
              onClick={handleCopySelection}
              style={{
                border: 'none',
                background: 'transparent',
                color: theme.bubbleInk,
                fontSize: 12,
                fontWeight: 600,
                padding: '6px 8px',
                borderRadius: 8,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              复制
            </button>
            <span style={{ width: 1, height: 13, background: 'rgba(255,255,255,0.16)', flexShrink: 0 }} />
            <button
              type="button"
              onClick={() => void handleToggleHighlight()}
              style={{
                border: 'none',
                background: 'transparent',
                color: selection.existingNote ? '#FF958A' : theme.bubbleInk,
                fontSize: 12,
                fontWeight: 600,
                padding: '6px 8px',
                borderRadius: 8,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {selection.existingNote ? '删除' : '划线'}
            </button>
            <span style={{ width: 1, height: 13, background: 'rgba(255,255,255,0.16)', flexShrink: 0 }} />
            <button
              type="button"
              onClick={handleOpenThoughtComposer}
              style={{
                border: 'none',
                background: 'transparent',
                color: theme.bubbleInk,
                fontSize: 12,
                fontWeight: 600,
                padding: '6px 8px',
                borderRadius: 8,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              想法
            </button>
            <span style={{ width: 1, height: 13, background: 'rgba(255,255,255,0.16)', flexShrink: 0 }} />
            <button
              type="button"
              onClick={() => {
                const { text, paraIdx } = selection;
                viewRef.current?.deselect();
                setSelection(null);
                onAskAi(text, paraIdx);
              }}
              style={{
                border: 'none',
                background: 'transparent',
                color: theme.bubbleInk,
                fontSize: 12,
                fontWeight: 600,
                padding: '6px 8px',
                borderRadius: 8,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                whiteSpace: 'nowrap',
                gap: 4,
              }}
            >
              <IconSpark size={13} />
              <span>问AI</span>
            </button>
            <span style={{ width: 1, height: 13, background: 'rgba(255,255,255,0.16)' }} />
            <button
              type="button"
              onClick={() => {
                const { text, paraIdx } = selection;
                viewRef.current?.deselect();
                setSelection(null);
                onPractice(text, paraIdx);
              }}
              style={{
                border: 'none',
                background: theme.warm,
                color: '#FFFFFF',
                fontSize: 12,
                fontWeight: 700,
                padding: '6px 10px',
                borderRadius: 9,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
              }}
            >
              <IconMic size={13} />
              <span>练这句</span>
            </button>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              paddingTop: 5,
              borderTop: '1px solid rgba(255,255,255,0.12)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {(Object.keys(HIGHLIGHT_COLORS) as HighlightColorKey[]).map((cKey) => (
                <button
                  key={cKey}
                  type="button"
                  title={HIGHLIGHT_COLORS[cKey].label}
                  onClick={() => void applyHighlightStyleLive(cKey, hlStyle, true)}
                  style={{
                    width: 17,
                    height: 17,
                    borderRadius: '50%',
                    background: HIGHLIGHT_COLORS[cKey].hex,
                    border: hlColor === cKey ? '2px solid #FFF' : '2px solid transparent',
                    transform: hlColor === cKey ? 'scale(1.15)' : 'none',
                    cursor: 'pointer',
                    padding: 0,
                  }}
                />
              ))}
            </div>
            <div style={{ display: 'flex', gap: 4 }}>
              {(
                [
                  { key: 'squiggly', label: '波浪线' },
                  { key: 'highlight', label: '荧光底' },
                  { key: 'underline', label: '实底线' },
                ] as const
              ).map((st) => {
                const active = hlStyle === st.key;
                return (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() => void applyHighlightStyleLive(hlColor, st.key, true)}
                    style={{
                      border: 'none',
                      borderRadius: 999,
                      padding: '4px 9px',
                      fontSize: 12,
                      fontWeight: active ? 700 : 500,
                      background: active ? '#FFF' : 'rgba(255,255,255,0.1)',
                      color: active ? '#1A221E' : '#DCE2DF',
                      cursor: 'pointer',
                    }}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
