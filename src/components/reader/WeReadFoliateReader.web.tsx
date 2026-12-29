import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { finishedSection, resumeLocation } from '../../domain/readingAnchor';
import { useReadingProgress } from './useReadingProgress';
import {
  buildVirtualFoliateBook,
  type FoliateVirtualBook,
} from './foliateBookAdapter';
import {
  AUTO_READ_MODE_OPTIONS,
  AUTO_READ_SPEED_MAX,
  AUTO_READ_SPEED_MIN,
  HIGHLIGHT_COLORS,
  READER_FONT_STACKS,
  clampAutoReadSpeed,
  computeAutoPageSeconds,
  computeAutoScrollPxPerSec,
  computeAutoSweepPxPerSec,
  isNightPaperTheme,
  loadNoteHighlightStyles,
  loadReaderVisualPrefs,
  removeNoteHighlightStyle,
  resolveWeReadTheme,
  saveNoteHighlightStyle,
  saveReaderVisualPrefs,
  type AutoReadMode,
  type DesktopReaderLayout,
  type HighlightColorKey,
  type HighlightStyleKey,
  type NoteHighlightAppearance,
  type ReaderExtendedFontFamily,
  type ReaderVisualPrefs,
  type WeReadPaperTheme,
} from './readerVisualPrefs';
import type {
  ReaderLineHeightPreset,
  ReadingNoteItem,
} from '../../state/useAppStore';
import { buildWebnovelTocEntries } from '../../domain/webnovelDirectory';
import { ReaderAaIsland } from './ReaderAaIsland';
import { selectionPopoverLayout } from './selectionGeometry';
import type { WeReadFoliateReaderProps } from './WeReadFoliateReader';
import {
  IconAutoPlay,
  IconBack,
  IconBookmark,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconChevronUp,
  IconClose,
  IconColumns,
  IconCopy,
  IconHeadphones,
  IconHighlightPen,
  IconLock,
  IconMic,
  IconMoon,
  IconMore,
  IconPause,
  IconPlay,
  IconQuiz,
  IconSearch,
  IconShield,
  IconSpark,
  IconSun,
  IconThought,
  IconToc,
  IconTrash,
} from './ReaderIcons';
import {
  buildTintedFrostedTokens,
  FROSTED_GLASS_SHARED_CSS,
  getFloatingIslandGlassCss,
  getFloatingIslandInnerChipBg,
  getFloatingIslandRimColor,
  getWebFrostedSurfaceCss,
} from './frostedGlass';
import { getAppPalette } from '../../theme/tokens';
import { useAppTheme } from '../useAppTheme';

function formatReaderClock(now: Date = new Date()): string {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function readSectionPageInfo(
  renderer: FoliateRendererLike | undefined
): { current: number; total: number } | null {
  if (!renderer || renderer.scrolled) return null;
  const rawPages = renderer.pages;
  const rawPage = renderer.page;
  if (typeof rawPages !== 'number' || !Number.isFinite(rawPages) || rawPages < 3) {
    return null;
  }
  const total = Math.max(1, Math.round(rawPages) - 2);
  const current = Math.max(
    1,
    Math.min(
      total,
      typeof rawPage === 'number' && Number.isFinite(rawPage) ? Math.round(rawPage) : 1
    )
  );
  return { current, total };
}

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
  prevSection?: () => Promise<unknown> | void;
  nextSection?: () => Promise<unknown> | void;
  autoScrollBy?: (dy: number) => {
    atEnd: boolean;
    atStart: boolean;
    scrollPos: number;
    maxScroll: number;
  };
  getScrollState?: () => {
    scrolled: boolean;
    scrollPos: number;
    viewSize: number;
    viewportSize: number;
    atEnd: boolean;
    atStart: boolean;
  };
  hasAdjacentSection?: (dir: -1 | 1) => boolean;
  isAutoSweepActive?: () => boolean;
  startAutoSweep?: () => Promise<{
    ready: boolean;
    atBookEnd: boolean;
    totalSpan: number;
    isSpread: boolean;
  }>;
  setAutoSweepProgress?: (px: number) => {
    done: boolean;
    progressPx: number;
    totalSpan: number;
  };
  setAutoSweepPaused?: (paused: boolean) => void;
  isAutoSweepPaused?: () => boolean;
  commitAutoSweep?: () => Promise<boolean>;
  cancelAutoSweep?: () => void;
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
  resolveCFI: (cfi: string) => { index: number; anchor: (doc: Document) => Range };
  deselect: () => void;
  addAnnotation: (annotation: Record<string, unknown>, remove?: boolean) => Promise<unknown>;
  deleteAnnotation: (annotation: Record<string, unknown>) => Promise<unknown>;
}

interface ActiveSelectionState {
  touchSelection?: boolean;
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

const THOUGHT_QUICK_CHIPS: readonly { id: string; label: string; token: string; desktopOnly?: boolean }[] = [
  { id: 'inspire', label: '+ 启发', token: '【核心启发】' },
  { id: 'practice', label: '+ 实战', token: '【下次这样说】' },
  { id: 'quote', label: '+ 金句', token: '【金句】' },
  { id: 'question', label: '+ 疑问', token: '【疑问】', desktopOnly: true },
];

function hexToRgbaAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(25, 94, 71, ${alpha})`;
  const n = parseInt(clean, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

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
    const viewUrl = `${origin}/vendor/foliate-js/view.js?v=51608`;
    const overlayerUrl = `${origin}/vendor/foliate-js/overlayer.js?v=51608`;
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

function findNoteRange(
  view: FoliateViewElement,
  doc: Document,
  sectionIndex: number,
  passage: string,
  cfi?: string,
): Range | null {
  if (cfi) {
    try {
      const location = view.resolveCFI(cfi);
      const range = location.index === sectionIndex ? location.anchor(doc) : null;
      if (range && range.toString().replace(/\s+/g, ' ').trim() === passage.trim()) return range;
    } catch {
      // The chapter may have been reimported or reformatted.
    }
  }
  return findTextRangeInDoc(doc, passage);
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
  width: 308px;
  flex-shrink: 0;
  height: calc(100% - 20px);
  margin: 10px 0 10px 10px;
  border-radius: 22px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  z-index: 20;
  user-select: none;
  transform: translate3d(0, 0, 0) scale(1);
  transition:
    margin-left 0.32s cubic-bezier(0.22, 1, 0.36, 1),
    transform 0.32s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.22s ease;
}
.lt-wr-sidebar.collapsed {
  margin-left: -318px;
  transform: translate3d(-14px, 0, 0) scale(0.97);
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
  /* Match srcdoc's default scheme so Chromium keeps the iframe transparent.
     Paper and ink (including night mode) are painted by the reader itself. */
  color-scheme: light;
  flex: 1;
  min-height: 0;
  width: 100%;
  position: relative;
  overflow: hidden;
  z-index: 4;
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
  transition: transform 0.2s cubic-bezier(0.22, 1.28, 0.36, 1), border-color 0.16s ease, color 0.16s ease, background-color 0.16s ease, box-shadow 0.2s ease;
}
.lt-wr-ctrl-btn:hover {
  transform: translateY(-2px) scale(1.04);
}
.lt-wr-ctrl-btn:active {
  transform: scale(0.92);
}
.lt-wr-float-island {
  transition: transform 220ms cubic-bezier(0.2, 0.84, 0.28, 1), opacity 150ms ease, visibility 160ms, box-shadow 180ms ease;
}
.lt-wr-float-dock {
  transition: transform 240ms cubic-bezier(0.2, 0.84, 0.28, 1), opacity 160ms ease, visibility 165ms, box-shadow 180ms ease;
}
.lt-wr-dock-btn {
  border-radius: 14px;
  transition: transform 0.18s cubic-bezier(0.22, 1.3, 0.36, 1), background-color 0.16s ease, color 0.16s ease, opacity 0.16s ease;
}
.lt-wr-dock-btn:hover {
  background-color: rgba(128, 128, 128, 0.11);
}
.lt-wr-dock-btn:active {
  transform: scale(0.91);
}
.lt-wr-pill-btn {
  transition: transform 0.18s cubic-bezier(0.22, 1.28, 0.36, 1), box-shadow 0.18s ease, border-color 0.16s ease;
}
.lt-wr-pill-btn:hover {
  transform: translateY(-1px);
}
.lt-wr-pill-btn:active {
  transform: scale(0.94);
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
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  user-select: none;
  pointer-events: none;
}
.lt-pop-surface-light {
  background: rgba(252, 249, 243, 0.978);
  backdrop-filter: blur(26px) saturate(165%);
  -webkit-backdrop-filter: blur(26px) saturate(165%);
  border: 1px solid rgba(46, 38, 30, 0.095);
  box-shadow: 0 14px 36px rgba(34, 24, 14, 0.16), 0 2px 8px rgba(34, 24, 14, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.94);
  color: #241F1A;
}
.lt-pop-surface-dark {
  background: rgba(26, 30, 37, 0.978);
  backdrop-filter: blur(26px) saturate(165%);
  -webkit-backdrop-filter: blur(26px) saturate(165%);
  border: 1px solid rgba(255, 255, 255, 0.115);
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.58), inset 0 1px 0 rgba(255, 255, 255, 0.085);
  color: #F0F3F7;
}
.lt-pop-cabin {
  pointer-events: auto;
  position: relative;
  border-radius: 18px;
  padding: 5px 6px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: calc(100vw - 20px);
}
.lt-pop-sat {
  pointer-events: auto;
  position: relative;
  border-radius: 999px;
  padding: 5px 10px;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  max-width: calc(100vw - 20px);
}
@keyframes ltPopCabinInUp {
  0% { opacity: 0; transform: translate3d(0, 10px, 0) scale(0.92); }
  66% { opacity: 1; transform: translate3d(0, -2px, 0) scale(1.016); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltPopCabinInDown {
  0% { opacity: 0; transform: translate3d(0, -10px, 0) scale(0.92); }
  66% { opacity: 1; transform: translate3d(0, 2px, 0) scale(1.016); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltPopSatInUp {
  0% { opacity: 0; transform: translate3d(0, 8px, 0) scale(0.90); }
  68% { opacity: 1; transform: translate3d(0, -1.5px, 0) scale(1.02); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltPopSatInDown {
  0% { opacity: 0; transform: translate3d(0, -8px, 0) scale(0.90); }
  68% { opacity: 1; transform: translate3d(0, 1.5px, 0) scale(1.02); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltPopOutUp {
  from { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  to { opacity: 0; transform: translate3d(0, 7px, 0) scale(0.93); }
}
@keyframes ltPopOutDown {
  from { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  to { opacity: 0; transform: translate3d(0, -7px, 0) scale(0.93); }
}
@keyframes ltPopDotJelly {
  0% { transform: scale(1); }
  42% { transform: scale(1.28); }
  74% { transform: scale(0.94); }
  100% { transform: scale(1.10); }
}
@keyframes ltPopStrokePop {
  0% { transform: scale(0.84); }
  60% { transform: scale(1.12); }
  100% { transform: scale(1); }
}
@keyframes ltPopCheckPop {
  0% { opacity: 0; transform: scale(0.45) rotate(-14deg); }
  65% { opacity: 1; transform: scale(1.18) rotate(3deg); }
  100% { opacity: 1; transform: scale(1) rotate(0deg); }
}
@keyframes ltPopIconSwap {
  0% { opacity: 0; transform: scale(0.74) translateY(2px); }
  70% { opacity: 1; transform: scale(1.08) translateY(0); }
  100% { opacity: 1; transform: scale(1) translateY(0); }
}
.lt-pop-cabin-in-up {
  animation: ltPopCabinInUp 0.28s cubic-bezier(0.22, 1.30, 0.36, 1) both;
}
.lt-pop-cabin-in-down {
  animation: ltPopCabinInDown 0.28s cubic-bezier(0.22, 1.30, 0.36, 1) both;
}
.lt-pop-sat-in-up {
  animation: ltPopSatInUp 0.30s cubic-bezier(0.22, 1.32, 0.36, 1) 0.035s both;
}
.lt-pop-sat-in-down {
  animation: ltPopSatInDown 0.30s cubic-bezier(0.22, 1.32, 0.36, 1) 0.035s both;
}
.lt-pop-out-up {
  animation: ltPopOutUp 0.155s cubic-bezier(0.4, 0, 1, 1) forwards;
}
.lt-pop-out-down {
  animation: ltPopOutDown 0.155s cubic-bezier(0.4, 0, 1, 1) forwards;
}
.lt-pop-act-btn {
  border: none;
  background: transparent;
  min-width: 46px;
  height: 44px;
  padding: 0 7px;
  border-radius: 12px;
  cursor: pointer;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  white-space: nowrap;
  flex-shrink: 0;
  transition: transform 0.16s cubic-bezier(0.22, 1.32, 0.36, 1), background-color 0.16s ease, color 0.16s ease;
}
.lt-pop-act-btn svg {
  transition: transform 0.22s cubic-bezier(0.22, 1.30, 0.36, 1);
}
.lt-pop-act-btn-light:hover {
  background: rgba(46, 38, 30, 0.065);
}
.lt-pop-act-btn-dark:hover {
  background: rgba(255, 255, 255, 0.09);
}
.lt-pop-act-btn:hover svg {
  transform: translateY(-1px) scale(1.08);
}
.lt-pop-act-btn:active {
  transform: scale(0.91);
}
.lt-pop-ai-btn:hover svg {
  transform: translateY(-1px) rotate(16deg) scale(1.12);
}
.lt-pop-practice-btn {
  border: none;
  height: 36px;
  padding: 0 11px;
  border-radius: 13px;
  cursor: pointer;
  color: #FFFFFF;
  font-size: 12px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  white-space: nowrap;
  flex-shrink: 0;
  background: linear-gradient(135deg, #F0864B 0%, #DF652E 100%);
  box-shadow: 0 4px 12px rgba(223, 101, 46, 0.30);
  transition: transform 0.18s cubic-bezier(0.22, 1.32, 0.36, 1), box-shadow 0.2s ease, filter 0.18s ease;
}
.lt-pop-practice-btn:hover {
  transform: translateY(-1px) scale(1.02);
  box-shadow: 0 6px 16px rgba(223, 101, 46, 0.40);
}
.lt-pop-practice-btn:active {
  transform: scale(0.93);
}
.lt-pop-dot-hit {
  width: 26px;
  height: 26px;
  border-radius: 999px;
  border: none;
  background: transparent;
  padding: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.16s cubic-bezier(0.22, 1.32, 0.36, 1);
}
.lt-pop-dot-hit:hover {
  transform: scale(1.12);
}
.lt-pop-dot-hit:active {
  transform: scale(0.88);
}
.lt-pop-dot-core {
  width: 17px;
  height: 17px;
  border-radius: 999px;
  display: block;
  transition: transform 0.22s cubic-bezier(0.22, 1.32, 0.36, 1), box-shadow 0.22s ease;
}
.lt-pop-dot-jelly {
  animation: ltPopDotJelly 0.32s cubic-bezier(0.22, 1.35, 0.36, 1) forwards;
}
.lt-pop-seg-thumb {
  transition: transform 0.28s cubic-bezier(0.22, 1.26, 0.36, 1), background-color 0.2s ease;
}
.lt-pop-stroke-btn {
  position: relative;
  z-index: 2;
  flex: 1;
  height: 100%;
  border: none;
  background: transparent;
  padding: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
  transition: color 0.18s ease, transform 0.16s cubic-bezier(0.22, 1.32, 0.36, 1);
}
.lt-pop-stroke-btn:active {
  transform: scale(0.90);
}
.lt-pop-stroke-pop {
  animation: ltPopStrokePop 0.24s cubic-bezier(0.22, 1.30, 0.36, 1) both;
}
.lt-pop-check-pop {
  animation: ltPopCheckPop 0.24s cubic-bezier(0.22, 1.34, 0.36, 1) both;
}
.lt-pop-icon-swap {
  animation: ltPopIconSwap 0.22s cubic-bezier(0.22, 1.30, 0.36, 1) both;
}
@keyframes ltAutoPulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.48; transform: scale(0.86); }
}
@keyframes ltAutoPillIn {
  from { opacity: 0; transform: translate(-50%, 10px) scale(0.96); }
  to { opacity: 1; transform: translate(-50%, 0) scale(1); }
}
@keyframes ltAutoBackdropIn {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes ltAutoBackdropOut {
  from { opacity: 1; }
  to { opacity: 0; }
}
@keyframes ltAutoIslandIn {
  0% { opacity: 0; transform: translate3d(0, 24px, 0) scale(0.91); filter: blur(4px); }
  65% { opacity: 1; transform: translate3d(0, -3px, 0) scale(1.012); filter: blur(0); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); filter: blur(0); }
}
@keyframes ltAutoIslandOut {
  from { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  to { opacity: 0; transform: translate3d(0, 18px, 0) scale(0.93); }
}
@keyframes ltAutoModePillIn {
  0% { opacity: 0; transform: translate3d(0, 14px, 0) scale(0.86); }
  68% { opacity: 1; transform: translate3d(0, -2px, 0) scale(1.025); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltAutoModePillOut {
  from { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  to { opacity: 0; transform: translate3d(0, 10px, 0) scale(0.90); }
}
@keyframes ltAutoResumeHalo {
  0%, 100% { box-shadow: 0 4px 14px var(--lt-halo-soft, rgba(25, 94, 71, 0.34)), 0 0 0 0 var(--lt-halo-ring, rgba(25, 94, 71, 0.30)); }
  60% { box-shadow: 0 5px 18px var(--lt-halo-soft, rgba(25, 94, 71, 0.42)), 0 0 0 7px rgba(25, 94, 71, 0); }
}
@keyframes ltAutoTickWave {
  0% { transform: scaleY(0.25); opacity: 0.25; }
  65% { transform: scaleY(1.16); opacity: 1; }
  100% { transform: scaleY(1); opacity: 1; }
}
@keyframes ltAutoSpeedPop {
  0% { transform: scale(1); }
  45% { transform: scale(1.12); }
  100% { transform: scale(1); }
}
@keyframes ltAutoFillShimmer {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(220%); }
}
.lt-auto-dot-live {
  animation: ltAutoPulse 1.8s ease-in-out infinite;
}
.lt-auto-pill-enter {
  animation: ltAutoPillIn 0.2s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
.lt-auto-backdrop-in {
  animation: ltAutoBackdropIn 0.22s ease-out forwards;
}
.lt-auto-backdrop-out {
  animation: ltAutoBackdropOut 0.18s ease-in forwards;
}
.lt-auto-island-in {
  animation: ltAutoIslandIn 0.36s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
.lt-auto-island-out {
  animation: ltAutoIslandOut 0.18s cubic-bezier(0.4, 0, 1, 1) forwards;
}
.lt-auto-modepill-in {
  animation: ltAutoModePillIn 0.34s cubic-bezier(0.22, 1, 0.36, 1) 0.055s backwards;
}
.lt-auto-modepill-out {
  animation: ltAutoModePillOut 0.14s cubic-bezier(0.4, 0, 1, 1) forwards;
}
.lt-auto-mode-thumb {
  transition: transform 0.28s cubic-bezier(0.32, 1.18, 0.36, 1);
}
.lt-auto-resume-btn {
  animation: ltAutoResumeHalo 2.4s ease-in-out infinite;
  transition: transform 0.18s cubic-bezier(0.22, 1.32, 0.36, 1), filter 0.16s ease;
}
.lt-auto-resume-btn:hover {
  transform: scale(1.06);
  filter: brightness(1.06);
}
.lt-auto-resume-btn:active {
  transform: scale(0.90);
}
.lt-auto-exit-btn {
  transition: transform 0.18s cubic-bezier(0.22, 1.32, 0.36, 1), background-color 0.16s ease, color 0.16s ease;
}
.lt-auto-exit-btn svg {
  transition: transform 0.24s cubic-bezier(0.22, 1.25, 0.36, 1);
}
.lt-auto-exit-btn:hover {
  transform: scale(1.05);
}
.lt-auto-exit-btn:hover svg {
  transform: rotate(90deg);
}
.lt-auto-exit-btn:active {
  transform: scale(0.90);
}
.lt-auto-step-btn {
  transition: transform 0.16s cubic-bezier(0.22, 1.32, 0.36, 1), background-color 0.16s ease, opacity 0.16s ease;
}
.lt-auto-step-btn:hover {
  opacity: 1 !important;
}
.lt-auto-step-btn:active {
  transform: scale(0.84);
}
.lt-auto-track {
  transition: transform 0.22s cubic-bezier(0.22, 1.24, 0.36, 1), box-shadow 0.22s ease, border-color 0.2s ease;
}
.lt-auto-track.dragging {
  transform: scaleY(1.045);
}
.lt-auto-track-fill {
  transition: width 0.12s cubic-bezier(0.22, 1, 0.36, 1);
}
.lt-auto-track.dragging .lt-auto-track-fill {
  transition: none;
}
.lt-auto-track-shimmer {
  animation: ltAutoFillShimmer 1.35s ease-in-out infinite;
}
.lt-auto-tick {
  transform-origin: bottom center;
  animation: ltAutoTickWave 0.36s cubic-bezier(0.22, 1, 0.36, 1) backwards;
  transition: transform 0.18s cubic-bezier(0.22, 1.32, 0.36, 1), background-color 0.16s ease, opacity 0.16s ease;
}
.lt-auto-speed-pop {
  animation: ltAutoSpeedPop 0.22s cubic-bezier(0.22, 1.3, 0.36, 1);
}
@keyframes ltDrawerBackdropIn {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes ltDrawerBackdropOut {
  from { opacity: 1; }
  to { opacity: 0; }
}
@keyframes ltDrawerPanelIn {
  0% { opacity: 0; transform: translate3d(-104%, 0, 0) scale(0.96); }
  68% { opacity: 1; transform: translate3d(4px, 0, 0) scale(1.004); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltDrawerPanelOut {
  from { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  to { opacity: 0; transform: translate3d(-104%, 0, 0) scale(0.96); }
}
@keyframes ltDrawerProgSweep {
  from { transform: scaleX(0); }
  to { transform: scaleX(1); }
}
@keyframes ltDrawerTabFromRight {
  from { opacity: 0; transform: translate3d(12px, 0, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltDrawerTabFromLeft {
  from { opacity: 0; transform: translate3d(-12px, 0, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltTocCurDotPulse {
  0%, 100% { box-shadow: 0 0 0 0 var(--lt-toc-dot-ring, rgba(25, 94, 71, 0.38)); transform: scale(1); }
  60% { box-shadow: 0 0 0 5px rgba(25, 94, 71, 0); transform: scale(1.12); }
}
@keyframes ltTocLocateFlash {
  0% { box-shadow: 0 0 0 0 var(--lt-toc-dot-ring, rgba(25, 94, 71, 0.45)); }
  40% { box-shadow: 0 0 0 4px var(--lt-toc-dot-ring, rgba(25, 94, 71, 0.28)); }
  100% { box-shadow: 0 0 0 0 rgba(25, 94, 71, 0); }
}
@keyframes ltTocListSettle {
  from { opacity: 0.45; transform: translate3d(0, 6px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
.lt-drawer-backdrop-in {
  animation: ltDrawerBackdropIn 0.22s ease-out forwards;
}
.lt-drawer-backdrop-out {
  animation: ltDrawerBackdropOut 0.19s ease-in forwards;
}
.lt-drawer-panel-in {
  animation: ltDrawerPanelIn 0.36s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
.lt-drawer-panel-out {
  animation: ltDrawerPanelOut 0.19s cubic-bezier(0.4, 0, 1, 1) forwards;
}
.lt-drawer-prog-fill {
  transform-origin: left center;
  transition: width 0.34s cubic-bezier(0.22, 1, 0.36, 1);
  animation: ltDrawerProgSweep 0.48s cubic-bezier(0.22, 1, 0.36, 1) 0.1s backwards;
}
.lt-drawer-tab-thumb {
  transition: transform 0.28s cubic-bezier(0.32, 1.18, 0.36, 1);
}
.lt-drawer-tab-right {
  animation: ltDrawerTabFromRight 0.22s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
.lt-drawer-tab-left {
  animation: ltDrawerTabFromLeft 0.22s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
.lt-drawer-search-wrap {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition: grid-template-rows 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease, margin-bottom 0.24s ease;
  margin-bottom: 0;
}
.lt-drawer-search-wrap.open {
  grid-template-rows: 1fr;
  opacity: 1;
  margin-bottom: 8px;
}
.lt-drawer-search-inner {
  overflow: hidden;
}
.lt-toc-accordion-body {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition: grid-template-rows 0.26s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
}
.lt-toc-accordion-body.open {
  grid-template-rows: 1fr;
  opacity: 1;
}
.lt-toc-accordion-inner {
  overflow: hidden;
}
.lt-toc-chev {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.24s cubic-bezier(0.22, 1.25, 0.36, 1), opacity 0.18s ease;
}
.lt-toc-row {
  transition:
    transform 0.16s cubic-bezier(0.22, 1.28, 0.36, 1),
    background-color 0.16s ease,
    border-color 0.16s ease,
    color 0.16s ease;
}
.lt-toc-row:hover {
  background-color: var(--lt-toc-hover-bg, rgba(128, 128, 128, 0.08));
}
.lt-toc-row:active {
  transform: scale(0.982);
}
.lt-toc-cur-dot {
  animation: ltTocCurDotPulse 2.3s ease-in-out infinite;
}
.lt-toc-locate-flash {
  animation: ltTocLocateFlash 0.68s cubic-bezier(0.22, 1, 0.36, 1);
}
.lt-toc-list-settle {
  animation: ltTocListSettle 0.22s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
.lt-drawer-close-btn {
  transition: transform 0.18s cubic-bezier(0.22, 1.32, 0.36, 1), background-color 0.16s ease, color 0.16s ease;
}
.lt-drawer-close-btn svg {
  transition: transform 0.24s cubic-bezier(0.22, 1.25, 0.36, 1);
}
.lt-drawer-close-btn:hover svg {
  transform: rotate(90deg);
}
.lt-drawer-close-btn:active {
  transform: scale(0.88);
}
.lt-drawer-dock-btn {
  transition: transform 0.16s cubic-bezier(0.22, 1.32, 0.36, 1), background-color 0.16s ease, color 0.16s ease;
}
.lt-drawer-dock-btn:active {
  transform: scale(0.93);
}
.lt-toc-sort-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.28s cubic-bezier(0.22, 1.28, 0.36, 1);
}
@keyframes ltAaIslandIn {
  0% { opacity: 0; transform: translate3d(0, 26px, 0) scale(0.92); }
  65% { opacity: 1; transform: translate3d(0, -3px, 0) scale(1.012); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltAaIslandOut {
  from { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  to { opacity: 0; transform: translate3d(0, 18px, 0) scale(0.94); }
}
@keyframes ltAaDeskIn {
  0% { opacity: 0; transform: translate3d(20px, -50%, 0) scale(0.94); }
  66% { opacity: 1; transform: translate3d(-2px, -50%, 0) scale(1.008); }
  100% { opacity: 1; transform: translate3d(0, -50%, 0) scale(1); }
}
@keyframes ltAaDeskOut {
  from { opacity: 1; transform: translate3d(0, -50%, 0) scale(1); }
  to { opacity: 0; transform: translate3d(16px, -50%, 0) scale(0.95); }
}
@keyframes ltAaCabinRight {
  from { opacity: 0; transform: translate3d(14px, 0, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltAaCabinLeft {
  from { opacity: 0; transform: translate3d(-14px, 0, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltAaValPop {
  0% { transform: scale(1); }
  45% { transform: scale(1.13); }
  100% { transform: scale(1); }
}
@keyframes ltAaCheckPop {
  0% { transform: scale(0.45); opacity: 0.3; }
  65% { transform: scale(1.18); opacity: 1; }
  100% { transform: scale(1); opacity: 1; }
}
.lt-aa-island-in {
  animation: ltAaIslandIn 0.36s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
.lt-aa-island-out {
  animation: ltAaIslandOut 0.18s cubic-bezier(0.4, 0, 1, 1) forwards;
}
.lt-aa-desk-in {
  animation: ltAaDeskIn 0.32s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
.lt-aa-desk-out {
  animation: ltAaDeskOut 0.17s cubic-bezier(0.4, 0, 1, 1) forwards;
}
.lt-aa-cabin-right {
  animation: ltAaCabinRight 0.22s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
.lt-aa-cabin-left {
  animation: ltAaCabinLeft 0.22s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
.lt-aa-seg-thumb {
  transition: transform 0.28s cubic-bezier(0.32, 1.18, 0.36, 1);
}
.lt-aa-val-pop {
  display: inline-block;
  animation: ltAaValPop 0.22s cubic-bezier(0.22, 1.3, 0.36, 1);
}
.lt-aa-check-pop {
  animation: ltAaCheckPop 0.24s cubic-bezier(0.22, 1.32, 0.36, 1) backwards;
}
.lt-aa-wide-track {
  transition: transform 0.2s cubic-bezier(0.22, 1.24, 0.36, 1), box-shadow 0.2s ease, border-color 0.2s ease;
}
.lt-aa-wide-track.dragging {
  transform: scaleY(1.045);
}
.lt-aa-wide-fill {
  transition: width 0.12s cubic-bezier(0.22, 1, 0.36, 1);
}
.lt-aa-wide-track.dragging .lt-aa-wide-fill {
  transition: none;
}
.lt-aa-custom-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition: grid-template-rows 0.26s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
}
.lt-aa-custom-collapse.open {
  grid-template-rows: 1fr;
  opacity: 1;
}
.lt-aa-custom-inner {
  overflow: hidden;
}
.lt-aa-auto-card {
  transition: transform 0.18s cubic-bezier(0.22, 1.28, 0.36, 1), box-shadow 0.18s ease, background-color 0.18s ease;
}
.lt-aa-auto-card:hover {
  transform: translateY(-1px);
}
.lt-aa-auto-card:active {
  transform: scale(0.975);
}

/* ============ 写下想法 · 方案 C 清透冰玻浮岛增强动效 ============ */
@keyframes ltThoughtScrimIn {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes ltThoughtScrimOut {
  from { opacity: 1; }
  to { opacity: 0; }
}
@keyframes ltThoughtIslandIn {
  0% { opacity: 0; transform: translate3d(0, 26px, 0) scale(0.945); }
  64% { opacity: 1; transform: translate3d(0, -3px, 0) scale(1.008); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltThoughtIslandOut {
  0% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  100% { opacity: 0; transform: translate3d(0, 14px, 0) scale(0.965); }
}
@keyframes ltThoughtStagger {
  from { opacity: 0; transform: translate3d(0, 8px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltThoughtLiveDot {
  0%, 100% { transform: scale(1); opacity: 0.95; }
  50% { transform: scale(1.36); opacity: 0.52; }
}
@keyframes ltThoughtDotJelly {
  0% { transform: scale(1); }
  30% { transform: scale(0.80); }
  65% { transform: scale(1.24); }
  85% { transform: scale(0.95); }
  100% { transform: scale(1); }
}
@keyframes ltThoughtBarGlow {
  0% { transform: scaleY(0.86); filter: brightness(1.35); }
  55% { transform: scaleY(1.04); filter: brightness(1.18); }
  100% { transform: scaleY(1); filter: brightness(1); }
}
@keyframes ltThoughtCountPop {
  0% { transform: scale(1); }
  45% { transform: scale(1.18); }
  100% { transform: scale(1); }
}
@keyframes ltThoughtSaveBurst {
  0% { transform: scale(0.94); }
  55% { transform: scale(1.05); }
  100% { transform: scale(1); }
}
.lt-thought-scrim-in {
  animation: ltThoughtScrimIn 0.22s ease-out both;
}
.lt-thought-scrim-out {
  animation: ltThoughtScrimOut 0.16s ease-in forwards;
}
.lt-thought-island-in {
  animation: ltThoughtIslandIn 0.36s cubic-bezier(0.22, 1.18, 0.36, 1) both;
}
.lt-thought-island-out {
  animation: ltThoughtIslandOut 0.17s cubic-bezier(0.4, 0, 1, 1) forwards;
}
.lt-thought-stagger-1 {
  animation: ltThoughtStagger 0.28s cubic-bezier(0.22, 1, 0.36, 1) 0.02s both;
}
.lt-thought-stagger-2 {
  animation: ltThoughtStagger 0.30s cubic-bezier(0.22, 1, 0.36, 1) 0.055s both;
}
.lt-thought-stagger-3 {
  animation: ltThoughtStagger 0.32s cubic-bezier(0.22, 1, 0.36, 1) 0.09s both;
}
.lt-thought-stagger-4 {
  animation: ltThoughtStagger 0.32s cubic-bezier(0.22, 1, 0.36, 1) 0.12s both;
}
.lt-thought-live-dot {
  animation: ltThoughtLiveDot 2.6s ease-in-out infinite;
  transition: background-color 0.22s ease, box-shadow 0.22s ease;
}
.lt-thought-swatch-btn {
  transition: transform 0.2s cubic-bezier(0.22, 1.38, 0.36, 1);
}
.lt-thought-swatch-btn:hover {
  transform: scale(1.14);
}
.lt-thought-swatch-btn:active {
  transform: scale(0.88);
}
.lt-thought-dot-jelly {
  animation: ltThoughtDotJelly 0.36s cubic-bezier(0.22, 1.36, 0.36, 1);
}
.lt-thought-bar-glow {
  animation: ltThoughtBarGlow 0.32s cubic-bezier(0.22, 1.24, 0.36, 1);
}
.lt-thought-close-btn {
  transition: transform 0.22s cubic-bezier(0.22, 1.25, 0.36, 1), background-color 0.18s ease, opacity 0.18s ease;
}
.lt-thought-close-btn:hover {
  transform: rotate(90deg) scale(1.06);
}
.lt-thought-close-btn:active {
  transform: rotate(90deg) scale(0.92);
}
.lt-thought-quote-clamp {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.lt-thought-input-shell {
  transition: border-color 0.22s ease, box-shadow 0.24s ease, background-color 0.22s ease;
}
.lt-thought-chip {
  transition: transform 0.16s cubic-bezier(0.22, 1.36, 0.36, 1), background-color 0.16s ease, color 0.16s ease;
}
.lt-thought-chip:hover {
  transform: translateY(-1px);
}
.lt-thought-chip:active {
  transform: scale(0.93);
}
.lt-thought-count-pop {
  display: inline-block;
  animation: ltThoughtCountPop 0.24s cubic-bezier(0.22, 1.35, 0.36, 1);
}
.lt-thought-cancel-btn {
  transition: transform 0.16s cubic-bezier(0.22, 1.3, 0.36, 1), background-color 0.16s ease, opacity 0.16s ease;
}
.lt-thought-cancel-btn:active {
  transform: scale(0.95);
}
.lt-thought-save-btn {
  transition: transform 0.18s cubic-bezier(0.22, 1.35, 0.36, 1), filter 0.18s ease, box-shadow 0.22s ease, opacity 0.18s ease;
}
.lt-thought-save-btn:hover:not(:disabled) {
  filter: brightness(1.06);
  transform: translateY(-1px);
}
.lt-thought-save-btn:active:not(:disabled) {
  transform: scale(0.95);
}
.lt-thought-save-burst {
  animation: ltThoughtSaveBurst 0.28s cubic-bezier(0.22, 1.35, 0.36, 1);
}
@media (prefers-reduced-motion: reduce) {
  .lt-auto-dot-live,
  .lt-auto-pill-enter,
  .lt-auto-backdrop-in,
  .lt-auto-backdrop-out,
  .lt-auto-island-in,
  .lt-auto-island-out,
  .lt-auto-modepill-in,
  .lt-auto-modepill-out,
  .lt-auto-resume-btn,
  .lt-auto-track-shimmer,
  .lt-auto-tick,
  .lt-auto-speed-pop,
  .lt-drawer-backdrop-in,
  .lt-drawer-backdrop-out,
  .lt-drawer-panel-in,
  .lt-drawer-panel-out,
  .lt-drawer-prog-fill,
  .lt-drawer-tab-right,
  .lt-drawer-tab-left,
  .lt-toc-cur-dot,
  .lt-toc-locate-flash,
  .lt-toc-list-settle,
  .lt-aa-island-in,
  .lt-aa-island-out,
  .lt-aa-desk-in,
  .lt-aa-desk-out,
  .lt-aa-cabin-right,
  .lt-aa-cabin-left,
  .lt-aa-val-pop,
  .lt-aa-check-pop,
  .lt-pop-cabin-in-up,
  .lt-pop-cabin-in-down,
  .lt-pop-sat-in-up,
  .lt-pop-sat-in-down,
  .lt-pop-out-up,
  .lt-pop-out-down,
  .lt-pop-dot-jelly,
  .lt-pop-stroke-pop,
  .lt-pop-check-pop,
  .lt-pop-icon-swap,
  .lt-thought-scrim-in,
  .lt-thought-scrim-out,
  .lt-thought-island-in,
  .lt-thought-island-out,
  .lt-thought-stagger-1,
  .lt-thought-stagger-2,
  .lt-thought-stagger-3,
  .lt-thought-stagger-4,
  .lt-thought-live-dot,
  .lt-thought-dot-jelly,
  .lt-thought-bar-glow,
  .lt-thought-count-pop,
  .lt-thought-save-burst {
    animation: none !important;
  }
  .lt-wr-sidebar,
  .lt-auto-mode-thumb,
  .lt-auto-resume-btn,
  .lt-auto-exit-btn,
  .lt-auto-exit-btn svg,
  .lt-auto-step-btn,
  .lt-auto-track,
  .lt-auto-track-fill,
  .lt-auto-tick,
  .lt-wr-float-island,
  .lt-wr-float-dock,
  .lt-wr-dock-btn,
  .lt-wr-pill-btn,
  .lt-drawer-prog-fill,
  .lt-drawer-tab-thumb,
  .lt-drawer-search-wrap,
  .lt-toc-accordion-body,
  .lt-toc-chev,
  .lt-toc-row,
  .lt-drawer-close-btn,
  .lt-drawer-close-btn svg,
  .lt-drawer-dock-btn,
  .lt-toc-sort-icon,
  .lt-aa-seg-thumb,
  .lt-aa-wide-track,
  .lt-aa-wide-fill,
  .lt-aa-custom-collapse,
  .lt-aa-auto-card,
  .lt-wr-theme-card,
  .lt-pop-act-btn,
  .lt-pop-act-btn svg,
  .lt-pop-practice-btn,
  .lt-pop-dot-hit,
  .lt-pop-dot-core,
  .lt-pop-seg-thumb,
  .lt-pop-stroke-btn,
  .lt-thought-live-dot,
  .lt-thought-swatch-btn,
  .lt-thought-close-btn,
  .lt-thought-input-shell,
  .lt-thought-chip,
  .lt-thought-cancel-btn,
  .lt-thought-save-btn {
    transition: none !important;
  }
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
  flex: 0 0 60px;
  width: 60px;
  border-radius: 13px;
  padding: 8px 6px 7px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  cursor: pointer;
  scroll-snap-align: start;
  transition: transform 0.2s cubic-bezier(0.22, 1.28, 0.36, 1), box-shadow 0.18s ease, border-color 0.18s ease;
}
@media (max-width: 360px) {
  .lt-wr-theme-card { flex-basis: 54px; width: 54px; }
}
.lt-wr-theme-card:hover {
  transform: translateY(-2px);
}
.lt-wr-theme-card:active {
  transform: scale(0.94);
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
    safeAreaTop = 0,
    chromeSafeAreaTop,
    safeAreaBottom = 0,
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
    initialReadingAnchor,
    canRefineChapter,
    distillingChapter,
    onBack,
    onNavigateSection,
    onSyncSectionFromEngine,
    onVisibleParagraphChange,
    onSpeakingVisibilityChange,
    onStatusBarPreferenceChange,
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

  // 这里同时运行在浏览器和内嵌阅读 WebView 内，翻页动画由排版引擎控制。
  const [reduceMotion, setReduceMotion] = useState(() =>
    typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const sync = () => setReduceMotion(query.matches);
    sync();
    query.addEventListener?.('change', sync);
    return () => query.removeEventListener?.('change', sync);
  }, []);

  // ---- 响应式双端判定（容器 >= 900px 桌面微信读书 Web × Readest；< 900px 手机微信读书 App） ----
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280
  );
  const [viewportHeight, setViewportHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 800
  );
  const [paperCardWidth, setPaperCardWidth] = useState<number>(1000);
  // 大屏手机横放时也要保留触屏手势与浮动工具栏。
  const isDesktop = viewportWidth >= 900 && viewportHeight >= 500;

  useEffect(() => {
    const el = shellRef.current;
    if (el && typeof ResizeObserver !== 'undefined') {
      let rafId = 0;
      const measure = () => {
        if (el.clientWidth > 0) setViewportWidth(el.clientWidth);
        if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
      };
      const update = () => {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          measure();
        });
      };
      measure();
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
        ro.disconnect();
      };
    }
    if (typeof window === 'undefined') return;
    const onResize = () => {
      setViewportWidth(window.innerWidth);
      setViewportHeight(window.innerHeight);
    };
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

  const { palette: hostPalette } = useAppTheme();
  const activeThemeKey: WeReadPaperTheme = readerNightMode
    ? visualPrefs.nightPaperTheme
    : visualPrefs.dayPaperTheme;
  const theme = useMemo(
    () => resolveWeReadTheme(activeThemeKey, visualPrefs.customColors),
    [activeThemeKey, visualPrefs.customColors]
  );
  // 只让工具栏使用整套风格。纸张、正文和标注依然由阅读偏好控制。
  const appPalette = getAppPalette(theme.isDark ? 'obsidian' : 'dawn', hostPalette.preset);
  const chromeRim = theme.isDark ? appPalette.specularRim : appPalette.hairlineStrong;
  const webGlassBlur: React.CSSProperties = {
    backdropFilter: 'blur(20px) saturate(160%)',
    WebkitBackdropFilter: 'blur(20px) saturate(160%)',
  };
  const glass = useMemo(() => {
    const base = buildTintedFrostedTokens({
      paperBg: theme.paperBg,
      isDark: theme.isDark,
      accent: theme.accent,
      warm: theme.warm,
      ink: theme.ink,
      inkMuted: theme.inkMuted,
    });
    if (appPalette.preset === 'classic') return base;
    return {
      ...base,
      accent: appPalette.pine,
      accentBright: appPalette.pine,
      accentSoft: appPalette.pineSoftTint,
      accentBorder: appPalette.pineBorder,
      segActiveInk: appPalette.pine,
      amber: appPalette.warm,
      amberSoft: appPalette.warmSoft,
    };
  }, [
    appPalette,
    theme.paperBg,
    theme.isDark,
    theme.accent,
    theme.warm,
    theme.ink,
    theme.inkMuted,
  ]);
  const islandRim = getFloatingIslandRimColor(glass);
  const islandChipBg = getFloatingIslandInnerChipBg(glass);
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
  const [mobileDrawerMounted, setMobileDrawerMounted] = useState<boolean>(() =>
    Boolean(initialTocOpen)
  );
  const [panelTab, setPanelTab] = useState<'toc' | 'notes' | 'bookmarks' | 'tools'>('toc');
  const [panelTabDir, setPanelTabDir] = useState<'left' | 'right' | null>(null);
  const [panelTabSeq, setPanelTabSeq] = useState(0);
  const [tocExpandedChapters, setTocExpandedChapters] = useState<Record<string, boolean>>({});
  const [tocReversed, setTocReversed] = useState(false);
  const [tocOrderSeq, setTocOrderSeq] = useState(0);
  const [tocSearchOpen, setTocSearchOpen] = useState(false);
  const [tocSearchQuery, setTocSearchQuery] = useState('');
  const [tocLocateFlashSeq, setTocLocateFlashSeq] = useState(0);
  const [drawerOpenSeq, setDrawerOpenSeq] = useState(0);
  const tocScrollRef = useRef<HTMLDivElement | null>(null);
  const tocSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [desktopAaOpen, setDesktopAaOpen] = useState(false);
  const [mobileChromeOpen, setMobileChromeOpen] = useState(false);
  const [mobileAaOpen, setMobileAaOpen] = useState(false);
  const [engineReady, setEngineReady] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [bookFraction, setBookFraction] = useState<number>(0);
  const [clockText, setClockText] = useState<string>(() => formatReaderClock());
  const [sectionPage, setSectionPage] = useState<{ current: number; total: number } | null>(null);

  // 实时页眉时钟（精确对齐到整分钟刷新，后台唤醒立即校正，零高频重绘）
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let timerId: number | null = null;
    const syncClock = () => {
      const now = new Date();
      setClockText(formatReaderClock(now));
      const msToNextMin = (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 60;
      timerId = window.setTimeout(syncClock, Math.max(500, msToNextMin));
    };
    syncClock();
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        if (timerId !== null) window.clearTimeout(timerId);
        syncClock();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  // 自动阅读（翻页模式默认「扫描覆盖」/ 可选「整页定时」；滚动模式匀速下滑；阅读时全屏清屏、点屏暂停调速）
  const [autoReadActive, setAutoReadActive] = useState(false);
  const [autoReadPaused, setAutoReadPaused] = useState(false);
  const [autoReadWaitingChapter, setAutoReadWaitingChapter] = useState(false);
  const [autoSpeedFlash, setAutoSpeedFlash] = useState<string | null>(null);
  const [autoDockMounted, setAutoDockMounted] = useState(false);
  const [autoTrackDragging, setAutoTrackDragging] = useState(false);
  const [autoSpeedPulseTick, setAutoSpeedPulseTick] = useState(0);
  const autoSpeedFlashTimerRef = useRef<number | null>(null);
  const autoTrackRef = useRef<HTMLDivElement | null>(null);
  const autoTrackDragActiveRef = useRef(false);
  const autoProgressBarRef = useRef<HTMLDivElement | null>(null);
  const autoPageElapsedRef = useRef(0);
  const autoScrollCarryRef = useRef(0);
  const autoEndHoldMsRef = useRef(0);
  const autoSweepPxRef = useRef(0);
  const autoSweepBusyRef = useRef(false);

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
  const [thoughtSnapshot, setThoughtSnapshot] = useState<ActiveSelectionState | null>(null);
  const [thoughtClosing, setThoughtClosing] = useState(false);
  const [thoughtSeq, setThoughtSeq] = useState(0);
  const [thoughtQuoteExpanded, setThoughtQuoteExpanded] = useState(false);
  const [thoughtInputFocused, setThoughtInputFocused] = useState(false);
  const [thoughtDotPulseKey, setThoughtDotPulseKey] = useState('');
  const [thoughtSavedFlash, setThoughtSavedFlash] = useState(false);
  const thoughtTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const thoughtWasOpenRef = useRef(false);
  const [popoverSnapshot, setPopoverSnapshot] = useState<ActiveSelectionState | null>(null);
  const [popoverClosing, setPopoverClosing] = useState(false);
  const [popoverSeq, setPopoverSeq] = useState(0);
  const [copyDoneFlash, setCopyDoneFlash] = useState(false);
  const [dotPulseKey, setDotPulseKey] = useState('');
  const copyDoneTimerRef = useRef<number | null>(null);
  const popoverWasOpenRef = useRef(false);

  // 划词悬浮双舱：打开时捕获快照并递增进场序号；关闭时保留 160ms 完成轻盈回弹退场
  useEffect(() => {
    const active = Boolean(selection && !thoughtOpen);
    if (active && selection) {
      if (!popoverWasOpenRef.current) {
        popoverWasOpenRef.current = true;
        setPopoverSeq((n) => n + 1);
        setCopyDoneFlash(false);
      }
      setPopoverClosing(false);
      setPopoverSnapshot(selection);
      return;
    }
    popoverWasOpenRef.current = false;
    if (thoughtOpen) {
      setPopoverClosing(false);
      setPopoverSnapshot(null);
      setCopyDoneFlash(false);
      return;
    }
    if (!popoverSnapshot) return;
    setPopoverClosing(true);
    const timer = window.setTimeout(() => {
      setPopoverSnapshot(null);
      setPopoverClosing(false);
      setCopyDoneFlash(false);
    }, 160);
    return () => window.clearTimeout(timer);
  }, [selection, thoughtOpen, popoverSnapshot]);

  // 写下想法悬浮岛：打开时捕获快照并递增进场序号，关闭时保留 175ms 丝滑回弹退场
  useEffect(() => {
    const active = Boolean(thoughtOpen && selection);
    if (active && selection) {
      if (!thoughtWasOpenRef.current) {
        thoughtWasOpenRef.current = true;
        setThoughtSeq((n) => n + 1);
        setThoughtQuoteExpanded(false);
        setThoughtSavedFlash(false);
        setThoughtDotPulseKey('');
      }
      setThoughtClosing(false);
      setThoughtSnapshot(selection);
      return;
    }
    thoughtWasOpenRef.current = false;
    if (!thoughtSnapshot) return;
    setThoughtClosing(true);
    const timer = window.setTimeout(() => {
      setThoughtSnapshot(null);
      setThoughtClosing(false);
      setThoughtSavedFlash(false);
      setThoughtInputFocused(false);
    }, 175);
    return () => window.clearTimeout(timer);
  }, [thoughtOpen, selection, thoughtSnapshot]);

  useEffect(() => {
    return () => {
      if (copyDoneTimerRef.current) window.clearTimeout(copyDoneTimerRef.current);
    };
  }, []);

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
  const mobileDrawerOpenRef = useRef(mobileDrawerOpen);
  mobileDrawerOpenRef.current = mobileDrawerOpen;
  const thoughtOpenRefLocal = useRef(thoughtOpen);
  thoughtOpenRefLocal.current = thoughtOpen;
  const hasSelectionRef = useRef(false);
  hasSelectionRef.current = Boolean(selection);
  const autoReadActiveRef = useRef(autoReadActive);
  autoReadActiveRef.current = autoReadActive;
  const autoReadPausedRef = useRef(autoReadPaused);
  autoReadPausedRef.current = autoReadPaused;
  const autoReadWaitingRef = useRef(autoReadWaitingChapter);
  autoReadWaitingRef.current = autoReadWaitingChapter;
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
    if (autoReadActiveRef.current) {
      autoPageElapsedRef.current = 0;
      if (autoProgressBarRef.current) {
        autoProgressBarRef.current.style.transform = 'scaleX(0)';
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
        color-scheme: light;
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
  const isScrollFlow = isDesktop
    ? visualPrefs.desktopLayout === 'scroll'
    : visualPrefs.mobileFlow === 'scrolled';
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
      const isMobileScroll = visualPrefs.mobileFlow === 'scrolled';
      setAttrIfChanged('flow', visualPrefs.mobileFlow);
      setAttrIfChanged('max-column-count', '1');
      setAttrIfChanged('max-inline-size', '640px');
      setAttrIfChanged('margin', isMobileScroll ? '24px' : '60px');
      setAttrIfChanged('gap', isMobileScroll ? '5%' : '10%');
    } else {
      const isScroll = visualPrefs.desktopLayout === 'scroll';
      const isSpread = visualPrefs.desktopLayout === 'spread';
      setAttrIfChanged('flow', isScroll ? 'scrolled' : 'paginated');
      setAttrIfChanged('max-column-count', isSpread ? '2' : '1');
      setAttrIfChanged('max-inline-size', isSpread ? '560px' : '660px');
      setAttrIfChanged('margin', isScroll ? '34px' : '38px');
      setAttrIfChanged('gap', isSpread ? '9%' : '10%');
    }
    const pageTurn = reduceMotion ? 'none' : visualPrefs.pageTurnMode;
    if (!isScrollFlow && pageTurn !== 'none') {
      if (!renderer.hasAttribute('animated')) renderer.setAttribute('animated', '');
    } else if (renderer.hasAttribute('animated')) {
      renderer.removeAttribute('animated');
    }
    setAttrIfChanged('page-turn', pageTurn);
    setAttrIfChanged('page-bg', theme.paperBg);
    setAttrIfChanged('page-accent', theme.accent);
    renderer.setStyles?.(buildInjectedCss());
  }, [
    isDesktop,
    visualPrefs.desktopLayout,
    visualPrefs.mobileFlow,
    visualPrefs.pageTurnMode,
    reduceMotion,
    isScrollFlow,
    theme.paperBg,
    theme.accent,
    buildInjectedCss,
  ]);

  // ---- 将已保存读书笔记渲染为真实 foliate-js SVG 波浪线/荧光高亮（串行队列防并发删插重影） ----
  const highlightPaintQueueRef = useRef<Promise<void>>(Promise.resolve());
  const fractionJumps = useRef(0);
  const activeHighlightStateRef = useRef({
    activeCardId: activeCard.id,
    initialReadingAnchor,
    audiobookOpen,
    audiobookSpeaking,
    audiobookParagraphIndex,
    searchLocate,
  });
  activeHighlightStateRef.current = {
    activeCardId: activeCard.id,
    initialReadingAnchor,
    audiobookOpen,
    audiobookSpeaking,
    audiobookParagraphIndex,
    searchLocate,
  };

  // Foliate paragraphs are rendered as escaped plain text (one text node).
  const visibleOffset = (range: Range | undefined, index: number) =>
    range?.startContainer.nodeType === 3 && range.startContainer.parentElement?.id === 'p-' + index
      ? range.startOffset : 0;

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
        (n) => n.cardId === section.card.id && n.passage.trim().length > 0
      );
      for (const note of sectionNotes) {
        const range = findNoteRange(
          view, entry.doc, sectionIndex, note.passage, noteStylesRef.current[note.id]?.cfi
        );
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

          let selectionTimer: number | undefined;
          let touchSelection = false;
          let pausedOnTouchStart = false;
          let readingTouch: { x: number; y: number } | null = null;
          let draggingMouse = false;
          doc.addEventListener('pointerdown', e => {
            pausedOnTouchStart = false;
            touchSelection = e.pointerType === 'touch' || e.pointerType === 'pen';
            draggingMouse = e.pointerType === 'mouse' && e.button === 0;
          });
          doc.addEventListener('touchstart', () => { touchSelection = true; }, { passive: true });
          const readSelection = (delay: number) => {
            window.clearTimeout(selectionTimer);
            selectionTimer = window.setTimeout(() => {
              if (cancelled || view !== viewRef.current || !doc.defaultView ||
                thoughtOpenRef.current || modalOpenRef.current || draggingMouse) return;
              const sel = doc.defaultView?.getSelection();
              if (!sel || sel.isCollapsed || !sel.rangeCount) {
                const current = selectionRef.current;
                // Applying a color deselects the text but keeps the saved note's toolbar open.
                if (current?.touchSelection && !current.existingNote && current.sectionIndex === index) {
                  setSelection(null);
                }
                return;
              }
              const text = sel.toString().replace(/\s+/g, ' ').trim();
              if (!text) return;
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
              const renderedId = renderedCfiToNoteIdRef.current.get(cfi);
              const existingNote =
                bookReadingNotesRef.current.find(
                  (n) => n.cardId === section.card.id &&
                    (renderedId ? n.id === renderedId : noteStylesRef.current[n.id]?.cfi === cfi)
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
                touchSelection,
                cardId: section.card.id,
                sectionIndex: index,
                paraIdx,
                text,
                cfi,
                rect,
                existingNote,
              });
            }, delay);
          };

          // Android and iOS drag their own selection handles without sending
          // another touchend to the book frame. Wait for the range to settle.
          doc.addEventListener('selectionchange', () => readSelection(90));
          doc.addEventListener('mouseup', () => {
            draggingMouse = false;
            readSelection(24);
          });
          doc.addEventListener('pointercancel', () => { draggingMouse = false; });
          doc.addEventListener('touchend', () => readSelection(60));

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
            // 主流自动阅读交互：自动阅读进行中轻点正文任意位置立刻暂停并呼出底栏调速；暂停态再点正文继续阅读
            if (autoReadActiveRef.current) {
              // 滚动模式按下即暂停。同一手势随后合成的 click 不应立刻恢复。
              if (!pausedOnTouchStart) setAutoReadPaused((prev) => !prev);
              pausedOnTouchStart = false;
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
            } else if (visualPrefsRef.current.desktopLayout !== 'scroll') {
              // 桌面翻页模式下点击纸卡最左/最右 10% 边距可直接翻页，中间 80% 留给自由划词
              const cardRect = paperCardRef.current?.getBoundingClientRect();
              const frame = doc.defaultView?.frameElement as HTMLElement | null;
              const fRect = frame ? frame.getBoundingClientRect() : cardRect;
              if (cardRect && fRect && cardRect.width > 0) {
                const vx = fRect.left + e.clientX;
                const ratio = (vx - cardRect.left) / cardRect.width;
                if (ratio < 0.1) handleDirectionalTurnRef.current(-1);
                else if (ratio > 0.9) handleDirectionalTurnRef.current(1);
              }
            }
          });

          doc.addEventListener(
            'touchstart',
            e => {
              const finger = e.touches.length === 1 ? e.touches[0] : null;
              readingTouch = finger && !isDesktopRef.current && mobileChromeOpenRef.current
                ? { x: finger.screenX, y: finger.screenY } : null;
              const isScroll = isDesktopRef.current
                ? visualPrefsRef.current.desktopLayout === 'scroll'
                : visualPrefsRef.current.mobileFlow === 'scrolled';
              pausedOnTouchStart = isScroll && autoReadActiveRef.current && !autoReadPausedRef.current;
              if (pausedOnTouchStart) {
                setAutoReadPaused(true);
              }
            },
            { passive: true }
          );

          // 只监听书页文档，保留工具栏上连续拖进度、切章节的操作。
          doc.addEventListener('touchmove', e => {
            const finger = e.touches[0];
            if (!finger || !readingTouch || !mobileChromeOpenRef.current || hasSelectionRef.current) return;
            // 平移翻页时 iframe 跟着手指移动，文档内的 clientX 可能几乎不变。
            const dx = Math.abs(finger.screenX - readingTouch.x);
            const dy = Math.abs(finger.screenY - readingTouch.y);
            const scrolling = visualPrefsRef.current.mobileFlow === 'scrolled';
            if (scrolling ? dy >= 16 && dy > dx : dx >= 22 && dx > dy * 1.15) {
              readingTouch = null;
              setMobileChromeOpen(false);
            }
          }, { passive: true });

          doc.addEventListener(
            'wheel',
            (e: WheelEvent) => {
              const isScroll = isDesktopRef.current
                ? visualPrefsRef.current.desktopLayout === 'scroll'
                : visualPrefsRef.current.mobileFlow === 'scrolled';
              if (isScroll) {
                if (
                  Math.abs(e.deltaY) >= 4 &&
                  autoReadActiveRef.current &&
                  !autoReadPausedRef.current
                ) {
                  setAutoReadPaused(true);
                }
                return;
              }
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
            const isScroll = isDesktopRef.current
              ? visualPrefsRef.current.desktopLayout === 'scroll'
              : visualPrefsRef.current.mobileFlow === 'scrolled';
            if (e.key === ' ' && autoReadActiveRef.current) {
              e.preventDefault();
              setAutoReadPaused((p) => !p);
              return;
            }
            if (autoReadActiveRef.current && (e.key === '+' || e.key === '=' || e.key === 'ArrowUp')) {
              e.preventDefault();
              nudgeAutoReadSpeedRef.current(1);
              return;
            }
            if (autoReadActiveRef.current && (e.key === '-' || e.key === '_' || e.key === 'ArrowDown')) {
              e.preventDefault();
              nudgeAutoReadSpeedRef.current(-1);
              return;
            }
            if (e.key === 'ArrowRight' || e.key === ' ') {
              if (!isScroll) {
                e.preventDefault();
                setSelection(null);
                handleDirectionalTurnRef.current(1);
              }
            } else if (e.key === 'ArrowLeft') {
              if (!isScroll) {
                e.preventDefault();
                setSelection(null);
                handleDirectionalTurnRef.current(-1);
              }
            } else if (e.key === 'Escape') {
              const closedMenu =
                desktopAaOpenRef.current ||
                mobileAaOpenRef.current ||
                mobileChromeOpenRef.current ||
                mobileDrawerOpenRef.current ||
                thoughtOpenRefLocal.current ||
                hasSelectionRef.current;
              setSelection(null);
              setDesktopAaOpen(false);
              setMobileAaOpen(false);
              setMobileChromeOpen(false);
              setThoughtOpen(false);
              if (!closedMenu && autoReadActiveRef.current) {
                stopAutoReadRef.current();
              }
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
          const nextPageInfo = readSectionPageInfo(view.renderer);
          setSectionPage((prev) =>
            prev?.current === nextPageInfo?.current && prev?.total === nextPageInfo?.total
              ? prev
              : nextPageInfo
          );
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
              if (dirMeta && prevSec && !fractionJumps.current) {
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
                finishedSection(prevIdx, secIdx, fractionJumps.current > 0) ? prevId : null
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
              onVisibleParagraphChangeRef.current?.(targetSec.card.id, visibleParaIdx, visibleOffset(detail.range, visibleParaIdx));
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
        const initial = activeHighlightStateRef.current;
        await view.init({
          lastLocation: resumeLocation(targetInitCardId, initial.searchLocate ? undefined : initial.initialReadingAnchor),
        });
        if (!cancelled) {
          engineInitializedRef.current = true;
          setEngineReady(true);
          setSectionPage(readSectionPageInfo(view.renderer));
          const initLoc = (
            view as unknown as { lastLocation?: { range?: Range } }
          ).lastLocation;
          const initDoc = view.renderer?.getContents?.()[0]?.doc;
          const initPara = extractVisibleParagraphIndex(initLoc?.range, initDoc);
          if (initPara !== null) {
            onVisibleParagraphChangeRef.current?.(targetInitCardId, initPara, visibleOffset(initLoc?.range, initPara));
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
      const prevIdx = flatSectionsRef.current.findIndex(
        (s) => s.card.id === engineCurrentCardIdRef.current
      );
      const nextIdx = flatSectionsRef.current.findIndex(
        (s) => s.card.id === activeCard.id
      );
      const targetId = activeCard.id;
      engineCurrentCardIdRef.current = targetId;
      pendingGoToCardIdRef.current = targetId;
      const renderer = viewRef.current.renderer;
      const canAnimateAdjacent =
        !searchLocate &&
        prevIdx >= 0 &&
        nextIdx >= 0 &&
        Math.abs(nextIdx - prevIdx) === 1 &&
        Boolean(renderer?.nextSection && renderer?.prevSection);
      const navPromise = canAnimateAdjacent
        ? Promise.resolve(
            nextIdx > prevIdx ? renderer!.nextSection!() : renderer!.prevSection!()
          )
        : viewRef.current.goTo(targetHref);
      void navPromise.finally(() => {
        if (pendingGoToCardIdRef.current === targetId) {
          pendingGoToCardIdRef.current = null;
        }
      });
    } else if (searchLocate && searchLocate.cardId === activeCard.id) {
      void viewRef.current.goTo(targetHref);
    }
  }, [engineReady, activeCard.id, searchLocate]);

  // ---- 自动阅读控制与驱动引擎（扫描覆盖 / 整页定时 / 上下匀速滚动） ----
  const resetAutoReadProgress = useCallback((cancelSweep = true) => {
    autoPageElapsedRef.current = 0;
    autoScrollCarryRef.current = 0;
    autoEndHoldMsRef.current = 0;
    autoSweepPxRef.current = 0;
    if (cancelSweep) {
      viewRef.current?.renderer?.cancelAutoSweep?.();
    }
    if (autoProgressBarRef.current) {
      autoProgressBarRef.current.style.transform = 'scaleX(0)';
    }
  }, []);

  const flashAutoSpeedHint = useCallback((label: string) => {
    setAutoSpeedFlash(label);
    if (autoSpeedFlashTimerRef.current !== null) {
      window.clearTimeout(autoSpeedFlashTimerRef.current);
    }
    autoSpeedFlashTimerRef.current = window.setTimeout(() => {
      autoSpeedFlashTimerRef.current = null;
      setAutoSpeedFlash(null);
    }, 1100);
  }, []);

  const stopAutoRead = useCallback(() => {
    setAutoReadActive(false);
    setAutoReadPaused(false);
    setAutoReadWaitingChapter(false);
    setAutoSpeedFlash(null);
    if (autoSpeedFlashTimerRef.current !== null) {
      window.clearTimeout(autoSpeedFlashTimerRef.current);
      autoSpeedFlashTimerRef.current = null;
    }
    resetAutoReadProgress(true);
  }, [resetAutoReadProgress]);
  const stopAutoReadRef = useRef(stopAutoRead);
  stopAutoReadRef.current = stopAutoRead;

  const nudgeAutoReadSpeed = useCallback(
    (delta: -1 | 1) => {
      const next = clampAutoReadSpeed(visualPrefsRef.current.autoReadSpeed + delta);
      if (next === visualPrefsRef.current.autoReadSpeed) return;
      updateVisualPrefs({ autoReadSpeed: next });
      const hint =
        !isScrollFlow && visualPrefsRef.current.autoReadMode === 'paged'
          ? `速度 ${next} 档 · ${computeAutoPageSeconds(next)}秒/页`
          : `阅读速度 ${next} / ${AUTO_READ_SPEED_MAX}`;
      flashAutoSpeedHint(hint);
    },
    [flashAutoSpeedHint, isScrollFlow, updateVisualPrefs]
  );
  const nudgeAutoReadSpeedRef = useRef(nudgeAutoReadSpeed);
  nudgeAutoReadSpeedRef.current = nudgeAutoReadSpeed;

  // 自动阅读防息屏（支持浏览器/WebView 原生 Screen Wake Lock API，暂停/退出自动释放）
  useEffect(() => {
    if (!autoReadActive || autoReadPaused) return;
    const nav = typeof navigator !== 'undefined'
      ? (navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        })
      : null;
    if (!nav?.wakeLock?.request) return;
    let active = true;
    let sentinel: { release: () => Promise<void> } | null = null;
    const acquire = () => {
      if (!active || document.hidden) return;
      void nav.wakeLock!
        .request('screen')
        .then((s) => {
          if (!active) {
            void s.release().catch(() => {});
            return;
          }
          sentinel = s;
        })
        .catch(() => {});
    };
    acquire();
    const onVis = () => {
      if (!document.hidden && !sentinel) acquire();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVis);
      if (sentinel) {
        const s = sentinel;
        sentinel = null;
        void s.release().catch(() => {});
      }
    };
  }, [autoReadActive, autoReadPaused]);

  const startOrToggleAutoRead = useCallback(
    (closeMenus = false) => {
      if (closeMenus) {
        setDesktopAaOpen(false);
        setMobileAaOpen(false);
        setMobileChromeOpen(false);
        setMobileDrawerOpen(false);
      }
      if (!autoReadActiveRef.current) {
        if (audiobookOpen && audiobookSpeaking) {
          onToggleAudiobook();
          onShowToast('已暂停朗读，开始自动阅读', 'info');
        }
        resetAutoReadProgress(true);
        setAutoReadWaitingChapter(false);
        setAutoReadPaused(false);
        setAutoReadActive(true);
        return;
      }
      setAutoReadPaused((prev) => !prev);
    },
    [audiobookOpen, audiobookSpeaking, onToggleAudiobook, onShowToast, resetAutoReadProgress]
  );

  // 同步暂停态给扫描线（定格时柔光呼吸，恢复时复归稳态），并驱动悬浮岛平滑退场后再卸载
  const autoDockOpen = autoReadActive && autoReadPaused;
  const effectiveChromeTop = chromeSafeAreaTop ?? safeAreaTop;
  const readerChromeVisible =
    mobileChromeOpen ||
    mobileAaOpen ||
    mobileDrawerOpen ||
    autoDockOpen ||
    modalOpen ||
    Boolean(searchLocate);

  useEffect(() => {
    onStatusBarPreferenceChange?.({
      hideStatusBar: visualPrefs.hideStatusBar,
      chromeVisible: readerChromeVisible,
    });
  }, [visualPrefs.hideStatusBar, readerChromeVisible, onStatusBarPreferenceChange]);

  useEffect(() => {
    viewRef.current?.renderer?.setAutoSweepPaused?.(autoDockOpen);
  }, [autoDockOpen]);

  useEffect(() => {
    if (autoDockOpen) {
      setAutoDockMounted(true);
      return;
    }
    if (!autoDockMounted) return;
    setAutoTrackDragging(false);
    autoTrackDragActiveRef.current = false;
    const timer = window.setTimeout(() => {
      setAutoDockMounted(false);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [autoDockOpen, autoDockMounted]);

  const setAutoSpeedWithPulse = useCallback(
    (nextSpeed: number) => {
      const clamped = clampAutoReadSpeed(nextSpeed);
      if (clamped === visualPrefsRef.current.autoReadSpeed) return;
      updateVisualPrefs({ autoReadSpeed: clamped });
      setAutoSpeedPulseTick((n) => n + 1);
    },
    [updateVisualPrefs]
  );

  const updateAutoSpeedFromClientX = useCallback(
    (clientX: number) => {
      const el = autoTrackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const pad = 34;
      const usable = Math.max(1, rect.width - pad * 2);
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left - pad) / usable));
      const next = Math.round(
        AUTO_READ_SPEED_MIN + ratio * (AUTO_READ_SPEED_MAX - AUTO_READ_SPEED_MIN)
      );
      setAutoSpeedWithPulse(next);
    },
    [setAutoSpeedWithPulse]
  );

  // 切书时自动停止上一本书的自动阅读
  useEffect(() => {
    stopAutoRead();
  }, [book.id, stopAutoRead]);

  // 组件卸载时清理计时器与扫描层
  useEffect(() => {
    return () => {
      if (autoSpeedFlashTimerRef.current !== null) {
        window.clearTimeout(autoSpeedFlashTimerRef.current);
      }
      viewRef.current?.renderer?.cancelAutoSweep?.();
    };
  }, []);

  // 朗读开始发声时自动停止无声自动阅读，避免冲突
  useEffect(() => {
    if (audiobookOpen && audiobookSpeaking && autoReadActiveRef.current) {
      stopAutoRead();
    }
  }, [audiobookOpen, audiobookSpeaking, stopAutoRead]);

  // 在线新章加载完成时自动解除等待态并继续
  useEffect(() => {
    if (!autoReadWaitingChapter) return;
    if (webnovelContinuation?.error) {
      setAutoReadWaitingChapter(false);
      setAutoReadPaused(true);
      onShowToast('下一章加载失败，已暂停自动阅读', 'info');
      return;
    }
    const timer = window.setTimeout(() => {
      if (!autoReadWaitingRef.current) return;
      if (
        webnovelPendingChapterIndexRef.current == null &&
        !webnovelContinuationRef.current?.loading
      ) {
        resetAutoReadProgress(true);
        setAutoReadWaitingChapter(false);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [activeCard.id, autoReadWaitingChapter, webnovelContinuation?.error, webnovelPendingChapterIndex, resetAutoReadProgress, onShowToast]);

  // 排版/版式/纸张主题变化时重置扫描快照，确保下一帧使用最新字号与配色
  useEffect(() => {
    if (autoReadActiveRef.current) {
      resetAutoReadProgress(true);
    }
  }, [
    isScrollFlow,
    visualPrefs.autoReadMode,
    visualPrefs.desktopLayout,
    visualPrefs.mobileFlow,
    readerFontSize,
    readerLineHeight,
    extendedFont,
    theme.paperBg,
    resetAutoReadProgress,
  ]);

  useEffect(() => {
    if (!engineReady || !autoReadActive || autoReadPaused || autoReadWaitingChapter) {
      return;
    }
    let rafId = 0;
    let lastTs = 0;
    let cancelled = false;
    autoSweepBusyRef.current = false;

    const advanceToNextChapter = () => {
      const unloaded = findAdjacentUnloadedChapter(1);
      if (unloaded !== null) {
        setAutoReadWaitingChapter(true);
        onOpenWebnovelChapterRef.current?.(unloaded);
        return true;
      }
      if (!webnovelDirectoryRef.current && webnovelContinuationRef.current?.hasMore) {
        setAutoReadWaitingChapter(true);
        webnovelContinuationRef.current.onLoadMore();
        return true;
      }
      return false;
    };

    const tick = (now: number) => {
      if (cancelled) return;
      const blocked =
        document.hidden ||
        desktopAaOpenRef.current ||
        mobileAaOpenRef.current ||
        mobileChromeOpenRef.current ||
        mobileDrawerOpenRef.current ||
        thoughtOpenRefLocal.current ||
        hasSelectionRef.current ||
        modalOpenRef.current;
      if (blocked) {
        lastTs = 0;
        rafId = requestAnimationFrame(tick);
        return;
      }
      if (lastTs === 0) {
        lastTs = now;
        rafId = requestAnimationFrame(tick);
        return;
      }
      const dtMs = Math.min(120, Math.max(0, now - lastTs));
      lastTs = now;
      const renderer = viewRef.current?.renderer;
      if (!renderer) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      const speed = visualPrefsRef.current.autoReadSpeed;
      if (isScrollFlow) {
        const pxPerSec = computeAutoScrollPxPerSec(speed);
        autoScrollCarryRef.current += (pxPerSec * dtMs) / 1000;
        const step = Math.floor(autoScrollCarryRef.current);
        let atEnd = false;
        if (step >= 1) {
          autoScrollCarryRef.current -= step;
          const res = renderer.autoScrollBy?.(step);
          atEnd = Boolean(res?.atEnd);
        } else {
          atEnd = Boolean(renderer.getScrollState?.().atEnd);
        }

        if (atEnd) {
          autoEndHoldMsRef.current += dtMs;
          if (autoEndHoldMsRef.current >= 500) {
            autoEndHoldMsRef.current = 0;
            autoScrollCarryRef.current = 0;
            if (renderer.hasAdjacentSection?.(1)) {
              void renderer.nextSection?.();
            } else if (!advanceToNextChapter()) {
              stopAutoRead();
              onShowToast('已自动读完全书', 'info');
              return;
            }
          }
        } else {
          autoEndHoldMsRef.current = 0;
        }
      } else if (visualPrefsRef.current.autoReadMode === 'sweep' && renderer.startAutoSweep) {
        // 主流微信读书/番茄小说「扫描线渐进覆盖」：线上露出下一页，线下保持当前页
        if (autoSweepBusyRef.current) {
          rafId = requestAnimationFrame(tick);
          return;
        }
        if (!renderer.isAutoSweepActive?.()) {
          autoSweepBusyRef.current = true;
          autoSweepPxRef.current = 0;
          void renderer
            .startAutoSweep()
            .then((res) => {
              if (cancelled) return;
              if (!res.ready) {
                if (res.atBookEnd) {
                  if (!advanceToNextChapter()) {
                    stopAutoRead();
                    onShowToast('已自动读完全书', 'info');
                  }
                }
              }
            })
            .finally(() => {
              autoSweepBusyRef.current = false;
            });
          rafId = requestAnimationFrame(tick);
          return;
        }

        const pxPerSec = computeAutoSweepPxPerSec(speed);
        autoSweepPxRef.current += (pxPerSec * dtMs) / 1000;
        const stepRes = renderer.setAutoSweepProgress?.(autoSweepPxRef.current);
        if (stepRes?.done) {
          autoSweepBusyRef.current = true;
          autoSweepPxRef.current = 0;
          void renderer.commitAutoSweep?.().finally(() => {
            autoSweepBusyRef.current = false;
          });
        }
      } else {
        // 备选「整页定时」模式
        const totalMs = computeAutoPageSeconds(speed) * 1000;
        autoPageElapsedRef.current = Math.min(
          totalMs,
          autoPageElapsedRef.current + dtMs
        );
        const frac = totalMs > 0 ? autoPageElapsedRef.current / totalMs : 0;
        if (autoProgressBarRef.current) {
          autoProgressBarRef.current.style.transform = `scaleX(${frac.toFixed(4)})`;
        }
        if (autoPageElapsedRef.current >= totalMs) {
          autoPageElapsedRef.current = 0;
          if (autoProgressBarRef.current) {
            autoProgressBarRef.current.style.transform = 'scaleX(0)';
          }
          const st = renderer.getScrollState?.();
          if (st?.atEnd && !renderer.hasAdjacentSection?.(1)) {
            if (!advanceToNextChapter()) {
              stopAutoRead();
              onShowToast('已自动读完全书', 'info');
              return;
            }
          } else {
            handleDirectionalTurnRef.current(1);
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [
    engineReady,
    autoReadActive,
    autoReadPaused,
    autoReadWaitingChapter,
    isScrollFlow,
    visualPrefs.autoReadMode,
    findAdjacentUnloadedChapter,
    stopAutoRead,
    onShowToast,
  ]);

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
      if (e.key === ' ' && autoReadActiveRef.current) {
        e.preventDefault();
        setAutoReadPaused((p) => !p);
        return;
      }
      if (autoReadActiveRef.current && (e.key === '+' || e.key === '=' || e.key === 'ArrowUp')) {
        e.preventDefault();
        nudgeAutoReadSpeedRef.current(1);
        return;
      }
      if (autoReadActiveRef.current && (e.key === '-' || e.key === '_' || e.key === 'ArrowDown')) {
        e.preventDefault();
        nudgeAutoReadSpeedRef.current(-1);
        return;
      }
      if ((e.key === 'ArrowRight' || e.key === ' ') && !isScroll) {
        e.preventDefault();
        setSelection(null);
        handleDirectionalTurnRef.current(1);
      } else if (e.key === 'ArrowLeft' && !isScroll) {
        e.preventDefault();
        setSelection(null);
        handleDirectionalTurnRef.current(-1);
      } else if (e.key === 'Escape') {
        const closedMenu =
          desktopAaOpenRef.current ||
          mobileAaOpenRef.current ||
          mobileChromeOpenRef.current ||
          mobileDrawerOpenRef.current ||
          thoughtOpenRefLocal.current ||
          hasSelectionRef.current;
        setSelection(null);
        setDesktopAaOpen(false);
        setMobileAaOpen(false);
        setMobileChromeOpen(false);
        setThoughtOpen(false);
        setMobileDrawerOpen(false);
        if (!closedMenu && autoReadActiveRef.current) {
          stopAutoReadRef.current();
        }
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
    setCopyDoneFlash(true);
    onShowToast('已复制选中文字', 'info');
    if (copyDoneTimerRef.current) window.clearTimeout(copyDoneTimerRef.current);
    copyDoneTimerRef.current = window.setTimeout(() => {
      copyDoneTimerRef.current = null;
      viewRef.current?.deselect();
      setSelection(null);
    }, 185);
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
        cfi: selection.cfi,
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
          cfi: selection.cfi,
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
    if (selection.touchSelection) viewRef.current?.deselect();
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
          cfi: selection.cfi,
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
        if (!created) return;
        setNoteStyles(
          saveNoteHighlightStyle(created.id, { color: hlColor, style: hlStyle, cfi: selection.cfi })
        );
      }
      setThoughtSavedFlash(true);
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 210);
      });
      viewRef.current?.deselect();
      setThoughtOpen(false);
      setSelection(null);
    } finally {
      setSavingThought(false);
    }
  };

  const handleThoughtColorPick = (nextColor: HighlightColorKey) => {
    setHlColor(nextColor);
    updateVisualPrefs({ defaultHlColor: nextColor });
    setThoughtDotPulseKey(`${nextColor}-${Date.now()}`);
  };

  const handleInsertThoughtChip = (token: string) => {
    setThoughtDraft((prev) => {
      const sep = prev && !prev.endsWith(' ') && !prev.endsWith('\n') ? ' ' : '';
      return `${prev}${sep}${token}`;
    });
    window.requestAnimationFrame(() => {
      const el = thoughtTextareaRef.current;
      if (el) {
        el.focus();
        const end = el.value.length;
        try {
          el.setSelectionRange(end, end);
        } catch {
          // ignore selection range issues on older webviews
        }
      }
    });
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
  const progress = useReadingProgress(
    Math.round((bookFraction > 0 ? bookFraction : activeGlobalIndex / Math.max(1, flatSections.length)) * 1000),
    value => {
      const fraction = Math.max(0, Math.min(1, value / 1000));
      const view = viewRef.current;
      if (!view) return;
      fractionJumps.current++;
      void view.goToFraction(fraction)
        .finally(() => { fractionJumps.current--; })
        .catch(() => onShowToast('未能定位到该进度，请重试', 'warning'));
    },
    book.id + (isDesktop ? ':wide' : ':mobile'),
  );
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
  const previewPct = progress.preview === null ? displayPct : Math.round(progress.preview / 10);
  const showSpreadSpine =
    isDesktop && visualPrefs.desktopLayout === 'spread' && paperCardWidth >= 880;
  const mobileFullBleedPaged = !isDesktop && !isScrollFlow;
  const mobileHeaderRightText =
    !isScrollFlow && sectionPage && sectionPage.total > 1
      ? `${sectionPage.current}/${sectionPage.total} · ${clockText}`
      : clockText;

  // 同步手机端整页翻页快照所需的页眉/页脚文本（仅轻量属性，不触发重新排版）
  useEffect(() => {
    const renderer = viewRef.current?.renderer;
    if (!engineReady || !renderer) return;
    const setAttr = (name: string, value: string) => {
      if (renderer.getAttribute(name) !== value) {
        renderer.setAttribute(name, value);
      }
    };
    if (mobileFullBleedPaged) {
      setAttr('page-head', activeChapter.chapterTitle);
      setAttr('page-head-right', mobileHeaderRightText);
      setAttr('page-head-bm', isBookmarked ? '1' : '');
      setAttr('page-foot-left', `第 ${activeGlobalIndex + 1} / ${flatSections.length} 节`);
      setAttr('page-foot-right', `${displayPct}%`);
      setAttr('page-chrome-ink', theme.inkSubtle);
    } else {
      setAttr('page-head', '');
      setAttr('page-head-right', '');
      setAttr('page-head-bm', '');
      setAttr('page-foot-left', '');
      setAttr('page-foot-right', '');
    }
  }, [
    engineReady,
    mobileFullBleedPaged,
    activeChapter.chapterTitle,
    mobileHeaderRightText,
    isBookmarked,
    activeGlobalIndex,
    flatSections.length,
    displayPct,
    theme.inkSubtle,
  ]);

  const bookmarkedSections = useMemo(
    () => flatSections.filter((s) => bookmarkedCardIds.has(s.card.id)),
    [flatSections, bookmarkedCardIds]
  );

  // ---- 共享：方案 A 轻雾悬浮书架抽屉（目录 / 笔记 / 书签 / 本节） ----
  const tocEntries = useMemo(
    () => buildWebnovelTocEntries(book.chapters, webnovelDirectory ?? null),
    [book.chapters, webnovelDirectory]
  );
  const pendingChapterBusy = Boolean(webnovelPendingChapterIndex) || Boolean(webnovelContinuation?.loading);

  // 手机悬浮抽屉平滑退场后再卸载（200ms 弹性滑出 + 遮罩淡出）
  useEffect(() => {
    if (mobileDrawerOpen) {
      setMobileDrawerMounted(true);
      setDrawerOpenSeq((n) => n + 1);
      return;
    }
    if (!mobileDrawerMounted) return;
    const timer = window.setTimeout(() => {
      setMobileDrawerMounted(false);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [mobileDrawerOpen, mobileDrawerMounted]);

  useEffect(() => {
    if (desktopSidebarOpen) {
      setDrawerOpenSeq((n) => n + 1);
    }
  }, [desktopSidebarOpen]);

  // 自动展开当前所在的多节章节
  useEffect(() => {
    if (activeChapter.cards.length > 1) {
      setTocExpandedChapters((prev) =>
        prev[activeChapter.chapterId] ? prev : { ...prev, [activeChapter.chapterId]: true }
      );
    }
  }, [activeChapter.chapterId, activeChapter.cards.length]);

  // 抽屉打开时自动把当前正在读的章节平滑滚动到可视区中段
  useEffect(() => {
    const isOpen = isDesktop ? desktopSidebarOpen : mobileDrawerOpen;
    if (!isOpen || panelTab !== 'toc') return;
    const timer = window.setTimeout(() => {
      const activeEl = tocScrollRef.current?.querySelector?.('[data-toc-active="1"]') as
        | HTMLElement
        | null;
      activeEl?.scrollIntoView?.({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
    }, 140);
    return () => window.clearTimeout(timer);
  }, [isDesktop, desktopSidebarOpen, mobileDrawerOpen, panelTab, reduceMotion]);

  // 搜索框展开后自动聚焦
  useEffect(() => {
    if (!tocSearchOpen) return;
    const timer = window.setTimeout(() => {
      tocSearchInputRef.current?.focus();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [tocSearchOpen]);

  const PANEL_TAB_ORDER = ['toc', 'notes', 'bookmarks', 'tools'] as const;
  const handleSwitchPanelTab = (next: 'toc' | 'notes' | 'bookmarks' | 'tools') => {
    if (next === panelTab) return;
    const prevIdx = PANEL_TAB_ORDER.indexOf(panelTab);
    const nextIdx = PANEL_TAB_ORDER.indexOf(next);
    setPanelTabDir(nextIdx > prevIdx ? 'right' : 'left');
    setPanelTabSeq((n) => n + 1);
    setPanelTab(next);
  };

  const handleLocateCurrentChapter = () => {
    if (tocSearchQuery) setTocSearchQuery('');
    if (tocSearchOpen) setTocSearchOpen(false);
    if (activeChapter.cards.length > 1) {
      setTocExpandedChapters((prev) => ({ ...prev, [activeChapter.chapterId]: true }));
    }
    setTocLocateFlashSeq((n) => n + 1);
    window.setTimeout(() => {
      const activeEl = tocScrollRef.current?.querySelector?.('[data-toc-active="1"]') as
        | HTMLElement
        | null;
      activeEl?.scrollIntoView?.({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
    }, 60);
  };

  const resolveSingleChapterTitle = (chapterTitle: string, cardTitle: string) => {
    const ch = chapterTitle.trim();
    const cd = cardTitle.trim();
    if (!ch) return cd;
    if (!cd) return ch;
    if (ch === cd) return ch;
    if (/^第\s*1\s*(?:\/\s*1\s*)?节$/.test(cd)) return ch;
    if (cd.startsWith(ch)) {
      const tail = cd.slice(ch.length).replace(/^[\s·:：\-—]+/, '').trim();
      if (!tail || /^第\s*1\s*(?:\/\s*1\s*)?节$/.test(tail)) return ch;
      return cd;
    }
    if (ch.includes(cd)) return ch;
    return ch;
  };

  const resolveSubSectionTitle = (
    chapterTitle: string,
    cardTitle: string,
    idx: number,
    total: number
  ) => {
    const ch = chapterTitle.trim();
    let cd = cardTitle.trim();
    if (ch && cd.startsWith(ch)) {
      const stripped = cd.slice(ch.length).replace(/^[\s·:：\-—]+/, '').trim();
      if (stripped) cd = stripped;
    }
    return cd || `第 ${idx + 1} / ${total} 节`;
  };

  const drawerRim = theme.isDark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(46, 38, 30, 0.09)';
  const drawerDivider = theme.isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(46, 38, 30, 0.075)';
  const drawerSubtleBg = theme.isDark ? 'rgba(255, 255, 255, 0.068)' : 'rgba(46, 38, 30, 0.055)';
  const drawerCardBg = theme.isDark ? 'rgba(255, 255, 255, 0.045)' : 'rgba(46, 38, 30, 0.032)';
  const drawerHoverBg = theme.isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(46, 38, 30, 0.048)';
  const drawerThumbBg = theme.isDark ? 'rgba(255, 255, 255, 0.14)' : '#FFFFFF';
  const drawerAccentInk = theme.isDark ? appPalette.pine : glass.accent;
  const drawerDotRing = hexToRgbaAlpha(drawerAccentInk, theme.isDark ? 0.42 : 0.36);
  const fallbackCover = getAppPalette('dawn', appPalette.preset);
  const drawerSurfaceCss: React.CSSProperties = theme.isDark
    ? {
        backgroundColor: 'rgba(24, 27, 33, 0.975)',
        backdropFilter: 'blur(28px) saturate(165%)',
        WebkitBackdropFilter: 'blur(28px) saturate(165%)',
        boxShadow:
          '0 22px 52px rgba(0, 0, 0, 0.56), inset 0 1px 0 rgba(255, 255, 255, 0.09)',
      }
    : {
        backgroundColor: 'rgba(252, 249, 243, 0.975)',
        backdropFilter: 'blur(28px) saturate(165%)',
        WebkitBackdropFilter: 'blur(28px) saturate(165%)',
        boxShadow:
          '0 20px 48px rgba(34, 24, 14, 0.16), 0 2px 10px rgba(34, 24, 14, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.94)',
      };

  const renderSidebarBody = (closeOnSelect: boolean) => {
    if (panelTab === 'toc') {
      const normalizedQuery = tocSearchQuery.trim().toLowerCase();
      const filteredEntries = normalizedQuery
        ? tocEntries.filter((entry) => {
            if (entry.kind === 'pending') {
              return entry.title.toLowerCase().includes(normalizedQuery);
            }
            const ch = entry.chapter;
            return (
              ch.chapterTitle.toLowerCase().includes(normalizedQuery) ||
              ch.cards.some((c) => c.title.toLowerCase().includes(normalizedQuery))
            );
          })
        : tocEntries;
      const orderedEntries = tocReversed ? [...filteredEntries].reverse() : filteredEntries;

      const navigateToCard = (cardId: string) => {
        const sec = flatSections.find((s) => s.card.id === cardId);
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
      };

      return (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {/* 可折叠章节快速筛选输入（平滑 grid-template-rows 展开） */}
          <div className={`lt-drawer-search-wrap${tocSearchOpen ? ' open' : ''}`}>
            <div className="lt-drawer-search-inner">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  height: 36,
                  padding: '0 10px',
                  borderRadius: 12,
                  background: drawerSubtleBg,
                  border: `1px solid ${drawerRim}`,
                }}
              >
                <IconSearch size={14} style={{ color: glass.muted }} />
                <input
                  ref={tocSearchInputRef}
                  type="text"
                  value={tocSearchQuery}
                  onChange={(e) => setTocSearchQuery(e.target.value)}
                  placeholder="快速筛章节名…"
                  aria-label="输入关键词筛选章节"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    border: 'none',
                    background: 'transparent',
                    color: glass.ink,
                    fontSize: 12.5,
                    outline: 'none',
                  }}
                />
                {tocSearchQuery ? (
                  <button
                    type="button"
                    aria-label="清空章节筛选"
                    onClick={() => setTocSearchQuery('')}
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 12,
                      border: 'none',
                      background: 'transparent',
                      color: glass.muted,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    <IconClose size={12} />
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {webnovelDirectory ? (
            <div
              style={{
                fontSize: 12,
                color: glass.muted,
                padding: '2px 10px 8px',
                display: 'flex',
                justifyContent: 'space-between',
                gap: 8,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              <span>共 {webnovelDirectory.totalChapters} 章</span>
              <span>
                已缓存 {webnovelContinuation?.loadedChapters ?? book.chapters.length} 章 · 点即加载
              </span>
            </div>
          ) : null}

          {orderedEntries.length === 0 ? (
            <div
              style={{
                textAlign: 'center',
                padding: '40px 14px',
                fontSize: 13,
                color: glass.muted,
              }}
            >
              没有找到包含「{tocSearchQuery.trim()}」的章节
            </div>
          ) : (
            <div
              key={`toc-order-${tocOrderSeq}`}
              className={tocOrderSeq > 0 ? 'lt-toc-list-settle' : undefined}
              style={{ display: 'flex', flexDirection: 'column', gap: 3 }}
            >
              {orderedEntries.map((entry) => {
                if (entry.kind === 'pending') {
                  const isOpening = webnovelPendingChapterIndex === entry.index;
                  return (
                    <button
                      key={`pending-ch-${entry.index}`}
                      type="button"
                      className="lt-toc-row"
                      disabled={pendingChapterBusy || !onOpenWebnovelChapter}
                      onClick={() => {
                        onOpenWebnovelChapter?.(entry.index);
                        if (closeOnSelect) setMobileDrawerOpen(false);
                      }}
                      title="点击实时加载这一章"
                      style={
                        {
                          width: '100%',
                          minHeight: 44,
                          border: '1px solid transparent',
                          textAlign: 'left',
                          padding: '9px 12px',
                          borderRadius: 12,
                          background: 'transparent',
                          color: glass.muted,
                          fontWeight: 500,
                          fontSize: 13,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          cursor: pendingChapterBusy ? 'wait' : 'pointer',
                          opacity: isOpening ? 0.62 : 0.86,
                          '--lt-toc-hover-bg': drawerHoverBg,
                        } as React.CSSProperties
                      }
                    >
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {entry.title}
                      </span>
                      <span
                        style={{
                          flexShrink: 0,
                          fontSize: 11.5,
                          padding: '2px 7px',
                          borderRadius: 999,
                          background: drawerSubtleBg,
                          color: glass.muted,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {isOpening ? '加载中…' : '在线'}
                      </span>
                    </button>
                  );
                }

                const chapter = entry.chapter;
                const isMultiSection = chapter.cards.length > 1;

                // ---- 单节章节：彻底去重，合并为干净单行，消除「双标题重复」与「0/1 噪音」 ----
                if (!isMultiSection) {
                  const card = chapter.cards[0];
                  if (!card) return null;
                  const isCur = card.id === activeCard.id;
                  const isBm = bookmarkedCardIds.has(card.id);
                  const isDone = completedCardIds.has(card.id);
                  const rowTitle = resolveSingleChapterTitle(chapter.chapterTitle, card.title);
                  return (
                    <button
                      key={`${card.id}-${isCur ? tocLocateFlashSeq : 0}`}
                      type="button"
                      data-toc-active={isCur ? '1' : undefined}
                      className={`lt-toc-row${isCur && tocLocateFlashSeq > 0 ? ' lt-toc-locate-flash' : ''}`}
                      onClick={() => navigateToCard(card.id)}
                      style={
                        {
                          width: '100%',
                          minHeight: 44,
                          border: `1px solid ${isCur ? glass.accentBorder : 'transparent'}`,
                          textAlign: 'left',
                          padding: '10px 12px',
                          borderRadius: 12,
                          cursor: 'pointer',
                          background: isCur ? glass.accentSoft : 'transparent',
                          color: isCur ? drawerAccentInk : glass.ink,
                          fontWeight: isCur ? 700 : 500,
                          fontSize: 13.5,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          '--lt-toc-hover-bg': isCur ? glass.accentSoft : drawerHoverBg,
                          '--lt-toc-dot-ring': drawerDotRing,
                        } as React.CSSProperties
                      }
                    >
                      <span
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          minWidth: 0,
                          flex: 1,
                        }}
                      >
                        {isCur ? (
                          <span
                            className="lt-toc-cur-dot"
                            aria-hidden="true"
                            style={
                              {
                                width: 6,
                                height: 6,
                                borderRadius: 999,
                                background: drawerAccentInk,
                                flexShrink: 0,
                                '--lt-toc-dot-ring': drawerDotRing,
                              } as React.CSSProperties
                            }
                          />
                        ) : null}
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {rowTitle}
                        </span>
                      </span>
                      {isBm || isDone ? (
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
                            <IconCheck size={13} style={{ color: drawerAccentInk, opacity: 0.85 }} />
                          ) : null}
                        </span>
                      ) : null}
                    </button>
                  );
                }

                // ---- 多节章节：带平滑折叠动画与左侧竖导引线的手风琴分组 ----
                const containsCur = chapter.cards.some((c) => c.id === activeCard.id);
                const isExpanded = Boolean(normalizedQuery) || Boolean(tocExpandedChapters[chapter.chapterId]);
                const totalSecCount = chapter.cards.length;
                const readSecCount = chapter.cards.filter((c) => completedCardIds.has(c.id)).length;
                const sectionBadgeText =
                  readSecCount > 0
                    ? `${readSecCount}/${totalSecCount}节`
                    : `${totalSecCount}节`;

                return (
                  <div
                    key={chapter.chapterId}
                    style={{
                      borderRadius: 14,
                      background: isExpanded || containsCur ? drawerCardBg : 'transparent',
                      border: `1px solid ${isExpanded || containsCur ? drawerDivider : 'transparent'}`,
                      transition: 'background-color 0.2s ease, border-color 0.2s ease',
                      marginBottom: 2,
                    }}
                  >
                    <button
                      type="button"
                      className="lt-toc-row"
                      aria-expanded={isExpanded}
                      onClick={() =>
                        setTocExpandedChapters((prev) => ({
                          ...prev,
                          [chapter.chapterId]: !prev[chapter.chapterId],
                        }))
                      }
                      style={
                        {
                          width: '100%',
                          minHeight: 44,
                          border: 'none',
                          textAlign: 'left',
                          padding: '10px 12px',
                          borderRadius: 13,
                          background: 'transparent',
                          color: containsCur ? drawerAccentInk : glass.ink,
                          fontWeight: 600,
                          fontSize: 13.5,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          cursor: 'pointer',
                          '--lt-toc-hover-bg': drawerHoverBg,
                        } as React.CSSProperties
                      }
                    >
                      <span
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 7,
                          minWidth: 0,
                          flex: 1,
                        }}
                      >
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {chapter.chapterTitle}
                        </span>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            padding: '2px 7px',
                            borderRadius: 999,
                            background: containsCur ? glass.accentSoft : drawerSubtleBg,
                            color: containsCur ? drawerAccentInk : glass.muted,
                            fontVariantNumeric: 'tabular-nums',
                            flexShrink: 0,
                          }}
                        >
                          {sectionBadgeText}
                        </span>
                      </span>
                      <span
                        className="lt-toc-chev"
                        style={{
                          color: glass.muted,
                          opacity: isExpanded ? 0.9 : 0.62,
                          transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
                          flexShrink: 0,
                        }}
                      >
                        <IconChevronRight size={14} />
                      </span>
                    </button>

                    <div className={`lt-toc-accordion-body${isExpanded ? ' open' : ''}`}>
                      <div className="lt-toc-accordion-inner">
                        <div style={{ padding: '0 8px 8px 16px' }}>
                          <div
                            style={{
                              paddingLeft: 10,
                              borderLeft: `1.5px solid ${
                                containsCur ? glass.accentBorder : drawerDivider
                              }`,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 2,
                            }}
                          >
                            {chapter.cards.map((card, idx) => {
                              const isCur = card.id === activeCard.id;
                              const isBm = bookmarkedCardIds.has(card.id);
                              const isDone = completedCardIds.has(card.id);
                              const subLabel = resolveSubSectionTitle(
                                chapter.chapterTitle,
                                card.title,
                                idx,
                                chapter.cards.length
                              );
                              return (
                                <button
                                  key={`${card.id}-${isCur ? tocLocateFlashSeq : 0}`}
                                  type="button"
                                  data-toc-active={isCur ? '1' : undefined}
                                  className={`lt-toc-row${
                                    isCur && tocLocateFlashSeq > 0 ? ' lt-toc-locate-flash' : ''
                                  }`}
                                  onClick={() => navigateToCard(card.id)}
                                  style={
                                    {
                                      width: '100%',
                                      minHeight: 38,
                                      border: `1px solid ${
                                        isCur ? glass.accentBorder : 'transparent'
                                      }`,
                                      textAlign: 'left',
                                      padding: '8px 10px',
                                      borderRadius: 10,
                                      cursor: 'pointer',
                                      background: isCur ? glass.accentSoft : 'transparent',
                                      color: isCur ? drawerAccentInk : glass.muted,
                                      fontWeight: isCur ? 700 : 500,
                                      fontSize: 12.5,
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      gap: 8,
                                      '--lt-toc-hover-bg': isCur
                                        ? glass.accentSoft
                                        : drawerHoverBg,
                                      '--lt-toc-dot-ring': drawerDotRing,
                                    } as React.CSSProperties
                                  }
                                >
                                  <span
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: 7,
                                      minWidth: 0,
                                      flex: 1,
                                    }}
                                  >
                                    {isCur ? (
                                      <span
                                        className="lt-toc-cur-dot"
                                        aria-hidden="true"
                                        style={
                                          {
                                            width: 5,
                                            height: 5,
                                            borderRadius: 999,
                                            background: drawerAccentInk,
                                            flexShrink: 0,
                                            '--lt-toc-dot-ring': drawerDotRing,
                                          } as React.CSSProperties
                                        }
                                      />
                                    ) : null}
                                    <span
                                      style={{
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                      }}
                                    >
                                      {subLabel}
                                    </span>
                                  </span>
                                  {isBm || isDone ? (
                                    <span
                                      style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: 4,
                                        flexShrink: 0,
                                      }}
                                    >
                                      {isBm ? (
                                        <IconBookmark
                                          size={12}
                                          filled
                                          style={{ color: glass.amber }}
                                        />
                                      ) : null}
                                      {isDone ? (
                                        <IconCheck
                                          size={12}
                                          style={{ color: drawerAccentInk, opacity: 0.85 }}
                                        />
                                      ) : null}
                                    </span>
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {webnovelContinuation?.hasMore && !webnovelDirectory ? (
            <div style={{ padding: '10px 4px 12px' }}>
              <button
                type="button"
                className="lt-drawer-dock-btn"
                disabled={webnovelContinuation.loading || Boolean(webnovelPendingChapterIndex)}
                onClick={webnovelContinuation.onLoadMore}
                style={{
                  width: '100%',
                  minHeight: 44,
                  border: `1px solid ${glass.accentBorder}`,
                  background: glass.accentSoft,
                  color: drawerAccentInk,
                  borderRadius: 12,
                  padding: '10px 12px',
                  fontSize: 13,
                  fontWeight: 700,
                  cursor:
                    webnovelContinuation.loading || webnovelPendingChapterIndex
                      ? 'wait'
                      : 'pointer',
                  opacity:
                    webnovelContinuation.loading || webnovelPendingChapterIndex ? 0.65 : 1,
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
          <div style={{ textAlign: 'center', padding: '44px 16px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 14,
                background: drawerSubtleBg,
                color: glass.muted,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <IconSpark size={18} />
            </div>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: glass.ink }}>还没有划线或想法</div>
            <div style={{ fontSize: 12, color: glass.muted, lineHeight: 1.6, maxWidth: 220 }}>
              在正文拖动选中任意一句话，即可划线高亮或记录阅读想法。
            </div>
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
                className="lt-toc-row"
                onClick={() => {
                  if (sec) onNavigateSection(sec);
                  if (closeOnSelect) setMobileDrawerOpen(false);
                }}
                style={
                  {
                    padding: '12px 13px',
                    borderRadius: 14,
                    background: drawerCardBg,
                    border: `1px solid ${drawerRim}`,
                    cursor: 'pointer',
                    '--lt-toc-hover-bg': drawerHoverBg,
                  } as React.CSSProperties
                }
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
                      color: drawerAccentInk,
                      fontWeight: 700,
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
          <div style={{ textAlign: 'center', padding: '44px 16px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 14,
                background: drawerSubtleBg,
                color: glass.amber,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <IconBookmark size={18} />
            </div>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: glass.ink }}>还没有书签</div>
            <div style={{ fontSize: 12, color: glass.muted, lineHeight: 1.6, maxWidth: 220 }}>
              阅读时点击右上角书签图标，即可把重要章节收入这里。
            </div>
          </div>
        );
      }
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {bookmarkedSections.map((sec) => {
            const single = sec.chapter.cards.length <= 1;
            const mainTitle = single
              ? resolveSingleChapterTitle(sec.chapter.chapterTitle, sec.card.title)
              : sec.chapter.chapterTitle;
            return (
              <button
                key={sec.card.id}
                type="button"
                className="lt-toc-row"
                onClick={() => {
                  onNavigateSection(sec);
                  if (closeOnSelect) setMobileDrawerOpen(false);
                }}
                style={
                  {
                    width: '100%',
                    minHeight: 48,
                    textAlign: 'left',
                    padding: '11px 13px',
                    borderRadius: 14,
                    background: drawerCardBg,
                    border: `1px solid ${drawerRim}`,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    '--lt-toc-hover-bg': drawerHoverBg,
                  } as React.CSSProperties
                }
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 700,
                      color: glass.ink,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {mainTitle}
                  </div>
                  {!single ? (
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
                      {sec.card.title}
                    </div>
                  ) : null}
                </div>
                <IconBookmark size={14} filled style={{ color: glass.amber, flexShrink: 0 }} />
              </button>
            );
          })}
        </div>
      );
    }

    // 本节工具（AI 精炼 / 隐私权限 / 抽一题 / 标已读）
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div
          style={{
            padding: 13,
            borderRadius: 16,
            background: drawerCardBg,
            border: `1px solid ${drawerRim}`,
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
            className="lt-drawer-dock-btn"
            onClick={onToggleLocalOnly}
            style={{
              width: '100%',
              minHeight: 44,
              borderRadius: 12,
              border: `1px solid ${glass.accentBorder}`,
              background: glass.accentSoft,
              color: drawerAccentInk,
              fontSize: 12.5,
              fontWeight: 700,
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
            padding: 13,
            borderRadius: 16,
            background: drawerCardBg,
            border: `1px solid ${drawerRim}`,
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
            className="lt-drawer-dock-btn"
            onClick={() => startOrToggleAutoRead(closeOnSelect)}
            style={{
              minHeight: 44,
              borderRadius: 12,
              border: `1px solid ${autoReadActive ? glass.accentBorder : drawerRim}`,
              background: autoReadActive ? glass.accentSoft : drawerSubtleBg,
              color: autoReadActive ? drawerAccentInk : glass.ink,
              fontSize: 12.5,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            {autoReadActive && !autoReadPaused ? (
              <IconPause size={14} />
            ) : (
              <IconAutoPlay size={15} />
            )}
            <span>
              {autoReadActive
                ? autoReadPaused
                  ? '继续自动阅读'
                  : '暂停自动阅读'
                : isScrollFlow
                  ? '开启自动滚动阅读'
                  : '开启自动阅读'}
            </span>
          </button>
          <button
            type="button"
            className="lt-drawer-dock-btn"
            onClick={() => {
              if (closeOnSelect) setMobileDrawerOpen(false);
              onMarkSectionRead();
            }}
            style={{
              minHeight: 44,
              borderRadius: 12,
              border: `1px solid ${drawerRim}`,
              background: drawerSubtleBg,
              color: isCompleted ? drawerAccentInk : glass.ink,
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
            className="lt-drawer-dock-btn"
            disabled={distillingChapter}
            onClick={() => {
              if (closeOnSelect) setMobileDrawerOpen(false);
              onRequestDistillChapter();
            }}
            style={{
              minHeight: 44,
              borderRadius: 12,
              border: `1px solid ${drawerRim}`,
              background: drawerSubtleBg,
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
            <IconSpark size={14} style={{ color: drawerAccentInk }} />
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
            className="lt-drawer-dock-btn"
            onClick={() => {
              if (closeOnSelect) setMobileDrawerOpen(false);
              onOpenQuiz();
            }}
            style={{
              minHeight: 44,
              borderRadius: 12,
              border: `1px solid ${drawerRim}`,
              background: drawerSubtleBg,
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
            className="lt-drawer-dock-btn"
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

  const renderBookshelfDrawerContent = (closeOnSelect: boolean, onCloseDrawer: () => void) => {
    const drawerTabs = [
      { key: 'toc', label: '目录', count: 0 },
      { key: 'notes', label: '笔记', count: bookReadingNotes.length },
      { key: 'bookmarks', label: '书签', count: bookmarkedSections.length },
      { key: 'tools', label: '本节', count: 0 },
    ] as const;
    const activeTabIdx = drawerTabs.findIndex((t) => t.key === panelTab);
    const tabBodyAnimClass =
      panelTabDir === 'right'
        ? 'lt-drawer-tab-right'
        : panelTabDir === 'left'
          ? 'lt-drawer-tab-left'
          : undefined;

    return (
      <>
        {/* 1. 顶部精装书封 + 书名 + 阅读进度细条 + 4 格弹性滑块药丸 Tab */}
        <div
          style={{
            padding: closeOnSelect ? '16px 14px 12px' : '15px 14px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            flexShrink: 0,
            borderBottom: `1px solid ${drawerDivider}`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 11 }}>
            {book.coverUri ? (
              <img
                src={book.coverUri}
                alt={book.title}
                style={{
                  width: 40,
                  height: 54,
                  borderRadius: 8,
                  objectFit: 'cover',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.16)',
                  flexShrink: 0,
                }}
              />
            ) : (
              <div
                style={{
                  width: 40,
                  height: 54,
                  borderRadius: 8,
                  background: book.coverColor
                    ? `linear-gradient(145deg, ${book.coverColor} 0%, #123B2D 100%)`
                    : `linear-gradient(145deg, ${fallbackCover.pine} 0%, ${fallbackCover.pineDark} 100%)`,
                  color: '#FFF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 11,
                  fontWeight: 700,
                  lineHeight: 1.25,
                  padding: 4,
                  textAlign: 'center',
                  boxShadow: `0 4px 12px ${hexToRgbaAlpha(fallbackCover.pineDark, 0.24)}`,
                  flexShrink: 0,
                }}
              >
                {book.title.slice(0, 4)}
              </div>
            )}
            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                style={{
                  fontSize: 14,
                  fontWeight: 700,
                  lineHeight: 1.38,
                  color: glass.ink,
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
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
                {book.author || '本地书籍'}
              </div>
            </div>
            <button
              type="button"
              className="lt-drawer-close-btn"
              onClick={onCloseDrawer}
              aria-label="关闭目录抽屉"
              style={{
                width: 34,
                height: 34,
                borderRadius: 17,
                border: 'none',
                background: drawerSubtleBg,
                color: glass.muted,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <IconClose size={14} />
            </button>
          </div>

          {/* 纤细动态阅读进度条 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                flex: 1,
                height: 4,
                borderRadius: 999,
                background: drawerSubtleBg,
                overflow: 'hidden',
              }}
            >
              <div
                key={`prog-${drawerOpenSeq}`}
                className="lt-drawer-prog-fill"
                style={{
                  width: `${displayPct}%`,
                  height: '100%',
                  borderRadius: 999,
                  background: drawerAccentInk,
                }}
              />
            </div>
            <span
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: drawerAccentInk,
                fontVariantNumeric: 'tabular-nums',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              已读 {displayPct}%
            </span>
          </div>

          {/* 4 格弹性滑块胶囊 Tab */}
          <div
            role="tablist"
            aria-label="目录与阅读工具"
            style={{
              position: 'relative',
              display: 'grid',
              gridTemplateColumns: 'repeat(4, 1fr)',
              padding: 3,
              borderRadius: 999,
              background: drawerSubtleBg,
              border: `1px solid ${drawerDivider}`,
            }}
          >
            <div
              className="lt-drawer-tab-thumb"
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: 3,
                bottom: 3,
                left: 3,
                width: 'calc(25% - 1.5px)',
                borderRadius: 999,
                background: drawerThumbBg,
                boxShadow: theme.isDark
                  ? '0 2px 8px rgba(0, 0, 0, 0.34)'
                  : '0 2px 8px rgba(34, 24, 14, 0.08)',
                transform: `translateX(${Math.max(0, activeTabIdx) * 100}%)`,
                pointerEvents: 'none',
              }}
            />
            {drawerTabs.map((t) => {
              const active = panelTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSwitchPanelTab(t.key)}
                  style={{
                    position: 'relative',
                    zIndex: 1,
                    minHeight: 34,
                    border: 'none',
                    borderRadius: 999,
                    background: 'transparent',
                    color: active ? drawerAccentInk : glass.muted,
                    fontSize: 12,
                    fontWeight: active ? 700 : 600,
                    padding: '0 4px',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 3,
                    transition: 'color 0.2s ease',
                  }}
                >
                  <span>{t.label}</span>
                  {t.count > 0 ? (
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 700,
                        fontVariantNumeric: 'tabular-nums',
                        opacity: active ? 0.92 : 0.7,
                      }}
                    >
                      {t.count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. 主滚动列表区（切 Tab 带左右方向平滑淡入） */}
        <div
          ref={tocScrollRef}
          className="lt-wr-scroll"
          style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 10px 16px' }}
        >
          <div key={`${panelTab}-${panelTabSeq}`} className={tabBodyAnimClass}>
            {renderSidebarBody(closeOnSelect)}
          </div>
        </div>

        {/* 3. 目录底置快捷岛（定位当前章 / 筛章节 / 正倒序） */}
        {panelTab === 'toc' ? (
          <div
            style={{
              flexShrink: 0,
              padding: '10px 12px',
              borderTop: `1px solid ${drawerDivider}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <button
              type="button"
              className="lt-drawer-dock-btn"
              onClick={handleLocateCurrentChapter}
              aria-label="定位到当前章节"
              style={{
                minHeight: 36,
                padding: '0 12px',
                borderRadius: 999,
                border: `1px solid ${glass.accentBorder}`,
                background: glass.accentSoft,
                color: drawerAccentInk,
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                whiteSpace: 'nowrap',
              }}
            >
              <svg
                width={13}
                height={13}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.1}
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
              </svg>
              <span>当前章</span>
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="lt-drawer-dock-btn"
                aria-label={tocSearchOpen ? '收起章节筛选' : '打开章节筛选'}
                aria-pressed={tocSearchOpen}
                onClick={() => {
                  setTocSearchOpen((prev) => {
                    if (prev) setTocSearchQuery('');
                    return !prev;
                  });
                }}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  border: `1px solid ${tocSearchOpen ? glass.accentBorder : drawerRim}`,
                  background: tocSearchOpen ? glass.accentSoft : drawerSubtleBg,
                  color: tocSearchOpen ? drawerAccentInk : glass.muted,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <IconSearch size={14} />
              </button>

              <button
                type="button"
                className="lt-drawer-dock-btn"
                aria-label={tocReversed ? '切换为正序目录' : '切换为倒序目录'}
                onClick={() => {
                  setTocReversed((prev) => !prev);
                  setTocOrderSeq((n) => n + 1);
                }}
                style={{
                  minHeight: 36,
                  padding: '0 12px',
                  borderRadius: 999,
                  border: `1px solid ${drawerRim}`,
                  background: drawerSubtleBg,
                  color: glass.ink,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  whiteSpace: 'nowrap',
                }}
              >
                <span
                  className="lt-toc-sort-icon"
                  style={{ transform: tocReversed ? 'rotate(180deg)' : 'rotate(0deg)' }}
                >
                  <svg
                    width={13}
                    height={13}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M7 4v16M7 4l-3 3M7 4l3 3M17 20V4M17 20l-3-3M17 20l3-3" />
                  </svg>
                </span>
                <span>{tocReversed ? '倒序' : '正序'}</span>
              </button>
            </div>
          </div>
        ) : null}
      </>
    );
  };

  // ---- 计算方案 A 宣纸轻雾悬浮双舱定位与指向小三角偏移 ----
  const popoverLayout = useMemo(() => {
    if (!popoverSnapshot) return null;
    return selectionPopoverLayout(
      popoverSnapshot.rect, viewportWidth, viewportHeight, Boolean(popoverSnapshot.touchSelection),
    );
  }, [popoverSnapshot, viewportWidth, viewportHeight]);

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
          '--lt-reader-top': `max(${effectiveChromeTop}px, env(safe-area-inset-top, 0px))`,
          '--lt-reader-bottom': `max(${safeAreaBottom}px, env(safe-area-inset-bottom, 0px))`,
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

      {/* ============ 形态一：桌面网页端左侧方案 A 轻雾悬浮书架边栏 ============ */}
      {isDesktop ? (
        <aside
          id="lt-wr-desktop-toc"
          aria-label="目录与笔记"
          inert={!desktopSidebarOpen}
          data-toc-drawer="desktop"
          className={`lt-wr-sidebar lt-frosted-grain${desktopSidebarOpen ? '' : ' collapsed'}`}
          style={{
            ...drawerSurfaceCss,
            color: glass.ink,
            border: `1px solid ${drawerRim}`,
          }}
        >
          {renderBookshelfDrawerContent(false, () => setDesktopSidebarOpen(false))}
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
                className="lt-wr-pill-btn"
                onClick={onBack}
                aria-label="返回书架"
                style={{
                  ...getFloatingIslandGlassCss(glass, 'pill'),
                  border: `1px solid ${islandRim}`,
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
                className="lt-wr-pill-btn"
                onClick={() => setDesktopSidebarOpen((prev) => !prev)}
                aria-label="展开或收起目录栏"
                aria-expanded={desktopSidebarOpen}
                aria-controls="lt-wr-desktop-toc"
                style={{
                  ...(desktopSidebarOpen
                    ? { background: glass.accentSoft, backdropFilter: 'blur(14px) saturate(185%)', WebkitBackdropFilter: 'blur(14px) saturate(185%)' }
                    : getFloatingIslandGlassCss(glass, 'pill')),
                  border: `1px solid ${desktopSidebarOpen ? glass.accentBorder : islandRim}`,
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
                  color: theme.inkMuted,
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
                className="lt-wr-pill-btn"
                onClick={cycleDesktopLayout}
                style={{
                  ...getFloatingIslandGlassCss(glass, 'pill'),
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
              paddingTop: !isDesktop && safeAreaTop > 0 ? safeAreaTop : undefined,
              paddingBottom: !isDesktop && safeAreaBottom > 0 ? safeAreaBottom : undefined,
              boxSizing: 'border-box',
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

            {/* 手机端极简页眉（左：章名；右：本节页数 · 实时时间；整页翻页时透出在顶边距内并随翻页纸张一体切换） */}
            {!isDesktop ? (
              <div
                data-lt-mobile-header="1"
                style={{
                  ...(mobileFullBleedPaged
                    ? {
                        position: 'absolute',
                        top: safeAreaTop > 0 ? safeAreaTop : 0,
                        left: 0,
                        right: 0,
                        zIndex: 3,
                        pointerEvents: 'none',
                      }
                    : { flexShrink: 0 }),
                  height: 32,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '6px 20px 0',
                  fontSize: 12,
                  color: theme.inkSubtle,
                  userSelect: 'none',
                  opacity: readerChromeVisible ? 0 : 1,
                  transition: 'opacity 0.2s ease',
                }}
              >
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {activeChapter.chapterTitle}
                </span>
                <span
                  data-lt-mobile-header-right="1"
                  style={{
                    flexShrink: 0,
                    whiteSpace: 'nowrap',
                    fontVariantNumeric: 'tabular-nums',
                    letterSpacing: '0.01em',
                    marginRight: isBookmarked ? 14 : 0,
                    transition: 'margin-right 0.22s cubic-bezier(0.22, 1, 0.36, 1)',
                  }}
                >
                  {mobileHeaderRightText}
                </span>
              </div>
            ) : null}

            {/* 桌面双栏书脊光影（常规翻页时在翻页层下方以让纸页扫过中缝；扫描覆盖自动阅读时书页摊开不动，置顶于翻页层上方保持左右双栏中缝连续无断层） */}
            {showSpreadSpine ? (
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: audiobookOpen ? 168 : 54,
                  left: '50%',
                  width: 24,
                  transform: 'translateX(-50%)',
                  pointerEvents: 'none',
                  zIndex: autoReadActive && !isScrollFlow && visualPrefs.autoReadMode === 'sweep' ? 6 : 3,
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

            {/* 整页定时模式底边极细倒计时细线（运行时零胶囊遮挡，极安静地提示进度） */}
            {autoReadActive && !isScrollFlow && visualPrefs.autoReadMode === 'paged' ? (
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: isDesktop ? 54 : 0,
                  height: 2,
                  background: glass.track,
                  zIndex: 11,
                  pointerEvents: 'none',
                }}
              >
                <div
                  ref={autoProgressBarRef}
                  style={{
                    width: '100%',
                    height: '100%',
                    background: autoReadPaused ? glass.amber : glass.accent,
                    transformOrigin: 'left center',
                    transform: 'scaleX(0)',
                  }}
                />
              </div>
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
                      background: appPalette.primarySolid,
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

            {/* 手机端极简页脚（整页翻页时透出在底边距内并随翻页纸张一体切换） */}
            {!isDesktop ? (
              <div
                style={{
                  ...(mobileFullBleedPaged
                    ? {
                        position: 'absolute',
                        bottom: safeAreaBottom > 0 ? safeAreaBottom : 0,
                        left: 0,
                        right: 0,
                        zIndex: 3,
                        pointerEvents: 'none',
                      }
                    : { flexShrink: 0 }),
                  height: 32,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '2px 20px 8px',
                  fontSize: 12,
                  color: theme.inkSubtle,
                  userSelect: 'none',
                  opacity: autoDockOpen || mobileChromeOpen || mobileAaOpen ? 0 : 1,
                  transition: 'opacity 0.2s ease',
                }}
              >
                <span>
                  第 {activeGlobalIndex + 1} / {flatSections.length} 节
                </span>
                <span>{displayPct}%</span>
              </div>
            ) : null}

            {/* 桌面端卡片冰透悬浮底栏（‹ 上一页 / 进度条 / 下一页 ›） */}
            {isDesktop ? (
              <footer
                className="lt-frosted-grain lt-wr-float-dock"
                style={{
                  position: 'relative',
                  zIndex: 8,
                  minHeight: 54,
                  flexShrink: 0,
                  margin: '6px 16px 10px',
                  padding: '5px 16px',
                  borderRadius: 20,
                  ...getFloatingIslandGlassCss(glass, 'dock'),
                  border: `1px solid ${islandRim}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 14,
                  fontSize: 12,
                  color: glass.muted,
                  userSelect: 'none',
                  overflow: 'hidden',
                }}
              >
                <button
                  type="button"
                  className="lt-wr-pill-btn"
                  onClick={() => {
                    setSelection(null);
                    handleDirectionalTurn(-1);
                  }}
                  style={{
                    border: `1px solid ${islandRim}`,
                    background: islandChipBg,
                    color: glass.ink2,
                    borderRadius: 999,
                    minHeight: 40,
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
                    aria-label="全书阅读进度"
                    min={0}
                    max={1000}
                    {...progress.web}
                    aria-valuetext={previewPct + '%'}
                    style={
                      {
                        flex: 1,
                        background: `linear-gradient(90deg, ${glass.accent} ${previewPct}%, ${glass.track} ${previewPct}%)`,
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
                      background: islandChipBg,
                      border: `1px solid ${islandRim}`,
                      color: glass.ink,
                      fontSize: 12,
                      fontWeight: 700,
                      fontVariantNumeric: 'tabular-nums',
                    }}
                  >
                    {previewPct}%
                  </span>
                </div>

                <button
                  type="button"
                  className="lt-wr-pill-btn"
                  onClick={() => {
                    setSelection(null);
                    handleDirectionalTurn(1);
                  }}
                  style={{
                    border: `1px solid ${islandRim}`,
                    background: islandChipBg,
                    color: glass.ink2,
                    borderRadius: 999,
                    minHeight: 40,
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

            {/* ============ 手机端冰透液态悬浮双岛 + 圆角悬浮底栏 ============ */}
            {!isDesktop ? (
              <>
                <div
                  style={{
                    position: 'absolute',
                    top:
                      effectiveChromeTop > 0
                        ? effectiveChromeTop + 6
                        : 'max(8px, env(safe-area-inset-top, 8px))',
                    left: 10,
                    right: 10,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    zIndex: 30,
                    pointerEvents: 'none',
                    userSelect: 'none',
                  }}
                >
                  {/* 左侧主悬浮岛：返回 + 书名 */}
                  <div
                    className="lt-frosted-grain lt-wr-float-island"
                    data-liquid-island="1"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      height: 46,
                      borderRadius: 999,
                      padding: '0 14px 0 3px',
                      ...getFloatingIslandGlassCss(glass, 'island'),
                      border: `1px solid ${islandRim}`,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      overflow: 'hidden',
                      opacity: mobileChromeOpen ? 1 : 0,
                      transform: mobileChromeOpen
                        ? 'translate3d(0, 0, 0) scale(1)'
                        : 'translate3d(0, -18px, 0) scale(0.95)',
                      visibility: mobileChromeOpen ? 'visible' : 'hidden',
                      pointerEvents: mobileChromeOpen ? 'auto' : 'none',
                    }}
                  >
                    <button
                      type="button"
                      className="lt-wr-dock-btn"
                      onClick={onBack}
                      aria-label="返回书架"
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: 21,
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
                      <IconBack size={19} />
                    </button>
                    <span
                      style={{
                        flex: 1,
                        fontSize: 14,
                        fontWeight: 650,
                        color: glass.ink,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {book.title}
                    </span>
                  </div>

                  {/* 右侧操作悬浮岛：搜索 + 书签 + 更多（与左岛齐平 46px，错峰 26ms 入场） */}
                  <div
                    className="lt-frosted-grain lt-wr-float-island"
                    data-liquid-island="1"
                    style={{
                      flexShrink: 0,
                      height: 46,
                      borderRadius: 999,
                      padding: '0 4px',
                      ...getFloatingIslandGlassCss(glass, 'island'),
                      border: `1px solid ${islandRim}`,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 0,
                      overflow: 'hidden',
                      opacity: mobileChromeOpen ? 1 : 0,
                      transform: mobileChromeOpen
                        ? 'translate3d(0, 0, 0) scale(1)'
                        : 'translate3d(0, -18px, 0) scale(0.95)',
                      visibility: mobileChromeOpen ? 'visible' : 'hidden',
                      pointerEvents: mobileChromeOpen ? 'auto' : 'none',
                      transitionDelay: mobileChromeOpen ? '26ms' : '0ms',
                    }}
                  >
                    <button
                      type="button"
                      className="lt-wr-dock-btn"
                      onClick={() => {
                        setMobileChromeOpen(false);
                        onOpenSearch();
                      }}
                      aria-label="搜索本书"
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 20,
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
                      <IconSearch size={17} />
                    </button>
                    <button
                      type="button"
                      className="lt-wr-dock-btn"
                      onClick={onToggleBookmark}
                      aria-label={isBookmarked ? '取消书签' : '添加书签'}
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 20,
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
                      <IconBookmark size={17} filled={isBookmarked} />
                    </button>
                    <button
                      type="button"
                      className="lt-wr-dock-btn"
                      onClick={() => {
                        setMobileChromeOpen(false);
                        setPanelTab('tools');
                        setMobileDrawerOpen(true);
                      }}
                      aria-label="更多选项"
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 20,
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
                      <IconMore size={17} />
                    </button>
                  </div>
                </div>

                <div
                  className="lt-frosted-grain lt-wr-float-dock"
                  data-liquid-island="1"
                  style={{
                    position: 'absolute',
                    bottom:
                      safeAreaBottom > 0
                        ? safeAreaBottom + 8
                        : 'max(10px, env(safe-area-inset-bottom, 10px))',
                    left: 10,
                    right: 10,
                    borderRadius: 24,
                    ...getFloatingIslandGlassCss(glass, 'dock'),
                    border: `1px solid ${islandRim}`,
                    padding: '10px 12px 10px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    zIndex: 30,
                    overflow: 'hidden',
                    opacity: mobileChromeOpen ? 1 : 0,
                    transform: mobileChromeOpen
                      ? 'translate3d(0, 0, 0) scale(1)'
                      : 'translate3d(0, 26px, 0) scale(0.95)',
                    visibility: mobileChromeOpen ? 'visible' : 'hidden',
                    pointerEvents: mobileChromeOpen ? 'auto' : 'none',
                    userSelect: 'none',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {(() => {
                      const prevUnloaded = findAdjacentUnloadedChapter(-1);
                      const prevDisabled = activeGlobalIndex <= 0 && prevUnloaded === null;
                      return (
                        <button
                          type="button"
                          className="lt-wr-dock-btn"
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
                            minHeight: 40,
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
                      aria-label="全书阅读进度"
                      min={0}
                      max={1000}
                      {...progress.web}
                      aria-valuetext={previewPct + '%'}
                      style={
                        {
                          flex: 1,
                          minWidth: 0,
                          width: '100%',
                          background: `linear-gradient(90deg, ${glass.accent} ${previewPct}%, ${glass.track} ${previewPct}%)`,
                          '--lt-thumb-color': glass.accent,
                        } as React.CSSProperties
                      }
                    />
                    <span
                      style={{
                        minWidth: 40,
                        textAlign: 'center',
                        padding: '3px 7px',
                        borderRadius: 999,
                        background: islandChipBg,
                        border: `1px solid ${islandRim}`,
                        color: glass.ink,
                        fontSize: 11.5,
                        fontWeight: 700,
                        fontVariantNumeric: 'tabular-nums',
                        flexShrink: 0,
                      }}
                    >
                      {previewPct}%
                    </span>
                    {(() => {
                      const nextUnloaded = findAdjacentUnloadedChapter(1);
                      const nextDisabled = activeGlobalIndex >= flatSections.length - 1 && nextUnloaded === null;
                      return (
                        <button
                          type="button"
                          className="lt-wr-dock-btn"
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
                            minHeight: 40,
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

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 2 }}>
                    <button
                      type="button"
                      className="lt-wr-dock-btn"
                      data-dock-tab="1"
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
                      className="lt-wr-dock-btn"
                      data-dock-tab="1"
                      onClick={() => {
                        setMobileChromeOpen(false);
                        onToggleAudiobook();
                      }}
                      style={{
                        border: 'none',
                        background: audiobookOpen ? glass.accentSoft : 'transparent',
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
                      className="lt-wr-dock-btn"
                      data-dock-tab="1"
                      onClick={onToggleNightMode}
                      style={{
                        border: 'none',
                        background: readerNightMode ? glass.accentSoft : 'transparent',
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
                      className="lt-wr-dock-btn"
                      data-dock-tab="1"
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
                      className="lt-wr-dock-btn"
                      data-dock-tab="1"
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

                {/* 手机方案 A 轻雾悬浮三舱排版岛（高度减半、上方露正文实时预览、宽拉轨盲操） */}
                <ReaderAaIsland
                  open={mobileAaOpen}
                  isDesktop={false}
                  isScrollFlow={isScrollFlow}
                  theme={theme}
                  glass={glass}
                  visualPrefs={visualPrefs}
                  activeThemeKey={activeThemeKey}
                  readerFontSize={readerFontSize}
                  readerLineHeight={readerLineHeight}
                  extendedFont={extendedFont}
                  autoReadActive={autoReadActive}
                  autoReadPaused={autoReadPaused}
                  onClose={() => setMobileAaOpen(false)}
                  onUpdateVisualPrefs={updateVisualPrefs}
                  onSetFontSize={onSetFontSize}
                  onSetLineHeight={onSetLineHeight}
                  onSelectFont={handleSelectFont}
                  onSelectPaperTheme={handleSelectPaperTheme}
                  onStartOrToggleAutoRead={() => startOrToggleAutoRead(true)}
                  onShowToast={onShowToast}
                />

                {/* 手机左侧方案 A 轻雾悬浮书架抽屉（四周留白圆角 + 物理弹簧滑入滑出） */}
                {mobileDrawerMounted ? (
                  <>
                    <div
                      className={
                        mobileDrawerOpen ? 'lt-drawer-backdrop-in' : 'lt-drawer-backdrop-out'
                      }
                      onClick={() => {
                        if (mobileDrawerOpen) setMobileDrawerOpen(false);
                      }}
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        inset: 0,
                        background: theme.isDark
                          ? 'rgba(0, 0, 0, 0.46)'
                          : 'rgba(28, 22, 14, 0.22)',
                        zIndex: 42,
                        pointerEvents: mobileDrawerOpen ? 'auto' : 'none',
                      }}
                    />
                    <div
                      role="dialog"
                      aria-label="目录与阅读工具"
                      data-toc-drawer="mobile"
                      data-drawer-state={mobileDrawerOpen ? 'open' : 'closing'}
                      className={`lt-frosted-grain ${
                        mobileDrawerOpen ? 'lt-drawer-panel-in' : 'lt-drawer-panel-out'
                      }`}
                      style={{
                        position: 'absolute',
                        top: 'calc(10px + var(--lt-reader-top))',
                        bottom: 'calc(10px + var(--lt-reader-bottom))',
                        left: 'calc(10px + env(safe-area-inset-left, 0px))',
                        width: 'min(338px, calc(100% - 44px - env(safe-area-inset-left, 0px)))',
                        borderRadius: 24,
                        overflow: 'hidden',
                        ...drawerSurfaceCss,
                        color: glass.ink,
                        border: `1px solid ${drawerRim}`,
                        zIndex: 45,
                        display: 'flex',
                        flexDirection: 'column',
                        pointerEvents: mobileDrawerOpen ? 'auto' : 'none',
                      }}
                    >
                      {renderBookshelfDrawerContent(true, () => setMobileDrawerOpen(false))}
                    </div>
                  </>
                ) : null}
              </>
            ) : null}

            {/* 冰透悬浮查找条（从 BookSearch 定位回来后出现） */}
            {searchLocate ? (
              <div
                className="lt-frosted-grain lt-wr-float-island"
                data-liquid-island="1"
                style={{
                  position: 'absolute',
                  bottom: isDesktop ? 76 : 'calc(46px + var(--lt-reader-bottom))',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  maxWidth: 'calc(100% - 20px)',
                  zIndex: 28,
                  ...getFloatingIslandGlassCss(glass, 'pill'),
                  border: `1px solid ${islandRim}`,
                  borderRadius: 999,
                  padding: '2px 6px 2px 16px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 2,
                  fontSize: 12,
                  color: glass.ink,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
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

            {/* 写想法 · 方案 C 清透浅色冰玻浮岛（日夜主题自动适配 + 增强微动效） */}
            {thoughtSnapshot
              ? (() => {
                  const activeHlHex = HIGHLIGHT_COLORS[hlColor]?.hex ?? HIGHLIGHT_COLORS.amber.hex;
                  const darkIsland = glass.isDark;
                  const draftCount = thoughtDraft.trim().length;
                  const compactEditor = viewportHeight < 380;
                  const minimalEditor = viewportHeight < 265;
                  // Landscape Android WebViews can leave just 70 dp above the keyboard.
                  const inlineEditor = viewportHeight < 185;
                  const oneLine = viewportHeight < 96;
                  const canExpandQuote = thoughtSnapshot.text.trim().length > 42;
                  const quickChips = isDesktop
                    ? THOUGHT_QUICK_CHIPS
                    : THOUGHT_QUICK_CHIPS.filter((c) => !c.desktopOnly);
                  const islandSurfaceStyle: React.CSSProperties = darkIsland
                    ? {
                        background:
                          'linear-gradient(180deg, rgba(35, 42, 39, 0.94) 0%, rgba(24, 30, 28, 0.97) 100%)',
                        border: '1px solid rgba(255, 255, 255, 0.14)',
                        boxShadow:
                          '0 22px 46px rgba(0, 0, 0, 0.46), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
                      }
                    : {
                        ...getFloatingIslandGlassCss(glass, 'island'),
                        border: `1px solid ${islandRim}`,
                        boxShadow:
                          '0 20px 44px rgba(24, 32, 26, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.92)',
                      };
                  const quoteBoxBg = darkIsland
                    ? 'rgba(255, 255, 255, 0.06)'
                    : hexToRgbaAlpha(glass.accent, 0.052);
                  const quoteBoxBorder = darkIsland
                    ? 'rgba(255, 255, 255, 0.085)'
                    : hexToRgbaAlpha(glass.accent, 0.095);
                  const inputBg = darkIsland ? 'rgba(0, 0, 0, 0.24)' : 'rgba(255, 255, 255, 0.84)';
                  const inputBorder = thoughtInputFocused
                    ? hexToRgbaAlpha(activeHlHex, darkIsland ? 0.62 : 0.56)
                    : darkIsland
                      ? 'rgba(255, 255, 255, 0.10)'
                      : 'rgba(27, 38, 33, 0.10)';
                  const inputFocusHalo = thoughtInputFocused
                    ? `0 0 0 3px ${hexToRgbaAlpha(activeHlHex, darkIsland ? 0.18 : 0.13)}`
                    : 'none';
                  const innerDivider = darkIsland
                    ? 'rgba(255, 255, 255, 0.08)'
                    : 'rgba(27, 38, 33, 0.07)';
                  const chipBg = darkIsland
                    ? 'rgba(255, 255, 255, 0.09)'
                    : islandChipBg;
                  const chipColor = darkIsland ? 'rgba(255, 255, 255, 0.80)' : glass.ink;
                  const cancelBg = darkIsland
                    ? 'rgba(255, 255, 255, 0.08)'
                    : 'rgba(27, 38, 33, 0.06)';
                  const saveBg = darkIsland ? appPalette.pine : glass.accent;
                  const saveInk = darkIsland ? appPalette.canvas : '#FFFFFF';
                  const saveShadow = darkIsland
                    ? `0 8px 20px ${hexToRgbaAlpha(appPalette.pine, 0.28)}`
                    : `0 8px 20px ${hexToRgbaAlpha(glass.accent, 0.26)}`;

                  return (
                    <>
                      {/* 点击浮岛外部轻柔收起 */}
                      <div
                        data-testid="thought-composer-scrim"
                        className={thoughtClosing ? 'lt-thought-scrim-out' : 'lt-thought-scrim-in'}
                        onClick={() => {
                          if (!savingThought) setThoughtOpen(false);
                        }}
                        style={{
                          position: 'absolute',
                          inset: 0,
                          zIndex: 47,
                          background: darkIsland
                            ? 'rgba(0, 0, 0, 0.28)'
                            : 'rgba(28, 25, 18, 0.13)',
                        }}
                      />

                      <div
                        key={thoughtSeq}
                        role="dialog"
                        aria-modal="true"
                        aria-label="写下你的想法"
                        data-testid="thought-composer-island"
                        data-theme-mode={darkIsland ? 'dark' : 'light'}
                        className={`lt-frosted-grain ${
                          thoughtClosing ? 'lt-thought-island-out' : 'lt-thought-island-in'
                        }`}
                        style={{
                          position: 'absolute',
                          left: 12,
                          right: 12,
                          bottom: inlineEditor ? 4 : isDesktop
                            ? 22
                            : 'calc(12px + var(--lt-reader-bottom))',
                          maxWidth: inlineEditor ? 700 : isDesktop ? 520 : 460,
                          maxHeight: inlineEditor ? 'calc(100% - 8px)' :
                            'calc(100% - 24px - var(--lt-reader-bottom) - var(--lt-reader-top))',
                          boxSizing: 'border-box',
                          overflowY: 'auto',
                          overscrollBehavior: 'contain',
                          margin: '0 auto',
                          zIndex: 48,
                          ...islandSurfaceStyle,
                          backdropFilter: 'blur(24px) saturate(148%)',
                          WebkitBackdropFilter: 'blur(24px) saturate(148%)',
                          color: glass.ink,
                          borderRadius: 22,
                          padding: inlineEditor ? '4px 6px' : compactEditor ? '8px 12px' : isDesktop ? '16px 18px' : '14px 15px',
                          display: 'flex',
                          flexDirection: inlineEditor ? 'row' : 'column',
                          alignItems: inlineEditor ? 'center' : 'stretch',
                          gap: compactEditor ? 6 : 10,
                        }}
                      >
                        {/* 1. 紧凑顶栏：呼吸色点 + 标题 | 四色标 + 关闭 */}
                        <div
                          className="lt-thought-stagger-1"
                          style={{
                            display: inlineEditor ? 'none' : 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 8,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span
                              className="lt-thought-live-dot"
                              style={{
                                width: 8,
                                height: 8,
                                borderRadius: 4,
                                background: activeHlHex,
                                boxShadow: `0 0 8px ${hexToRgbaAlpha(activeHlHex, 0.58)}`,
                                flexShrink: 0,
                              }}
                            />
                            <span
                              style={{
                                fontSize: 14.5,
                                fontWeight: 700,
                                letterSpacing: '-0.01em',
                                color: glass.ink,
                              }}
                            >
                              写下想法
                            </span>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                            {(Object.keys(HIGHLIGHT_COLORS) as HighlightColorKey[]).map((cKey) => {
                              const hex = HIGHLIGHT_COLORS[cKey].hex;
                              const selected = hlColor === cKey;
                              const pulsing = thoughtDotPulseKey.startsWith(`${cKey}-`);
                              return (
                                <button
                                  key={cKey}
                                  type="button"
                                  data-testid={`thought-swatch-${cKey}`}
                                  aria-label={`批注色标：${HIGHLIGHT_COLORS[cKey].label}`}
                                  aria-pressed={selected}
                                  onClick={() => handleThoughtColorPick(cKey)}
                                  className="lt-thought-swatch-btn"
                                  style={{
                                    width: 32,
                                    height: 32,
                                    borderRadius: 16,
                                    border: 'none',
                                    background: 'transparent',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    padding: 0,
                                  }}
                                >
                                  <span
                                    key={pulsing ? thoughtDotPulseKey : cKey}
                                    className={pulsing ? 'lt-thought-dot-jelly' : undefined}
                                    style={{
                                      width: 18,
                                      height: 18,
                                      borderRadius: 9,
                                      background: hex,
                                      boxShadow: selected
                                        ? darkIsland
                                          ? '0 0 0 2px #1E2421, 0 0 0 4px rgba(255,255,255,0.86)'
                                          : `0 0 0 2px #FFFDF8, 0 0 0 4px ${hex}`
                                        : 'inset 0 0 0 1px rgba(0,0,0,0.08)',
                                      transition: 'box-shadow 0.2s ease',
                                    }}
                                  />
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() => setThoughtOpen(false)}
                              aria-label="关闭写想法"
                              className="lt-thought-close-btn"
                              style={{
                                width: 34,
                                height: 34,
                                marginLeft: 2,
                                borderRadius: 17,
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
                        </div>

                        {/* 2. 可展开柔和引文条（2 行优雅省略，绝不硬截半行） */}
                        <div
                          data-testid="thought-composer-quote"
                          className="lt-thought-stagger-2"
                          style={{
                            borderRadius: 13,
                            padding: compactEditor ? '4px 10px' : '8px 12px',
                            background: quoteBoxBg,
                            border: `1px solid ${quoteBoxBorder}`,
                            display: minimalEditor ? 'none' : 'flex',
                            flexShrink: 0,
                            alignItems: 'flex-start',
                            gap: 10,
                          }}
                        >
                          <div
                            key={thoughtDotPulseKey || hlColor}
                            className={thoughtDotPulseKey ? 'lt-thought-bar-glow' : undefined}
                            style={{
                              width: 3,
                              alignSelf: 'stretch',
                              borderRadius: 999,
                              background: activeHlHex,
                              flexShrink: 0,
                              transition: 'background-color 0.22s ease',
                            }}
                          />
                          <div
                            className={thoughtQuoteExpanded ? undefined : 'lt-thought-quote-clamp'}
                            style={{
                              flex: 1,
                              minWidth: 0,
                              fontSize: 12,
                              lineHeight: 1.62,
                              color: glass.muted,
                              maxHeight: thoughtQuoteExpanded ? 116 : undefined,
                              overflowY: thoughtQuoteExpanded ? 'auto' : 'hidden',
                            }}
                          >
                            {thoughtSnapshot.text}
                          </div>
                          {canExpandQuote ? (
                            <button
                              type="button"
                              data-testid="thought-quote-toggle"
                              onClick={() => setThoughtQuoteExpanded((v) => !v)}
                              style={{
                                border: 'none',
                                background: 'transparent',
                                color: glass.muted,
                                fontSize: 11,
                                fontWeight: 600,
                                cursor: 'pointer',
                                padding: '2px 4px',
                                flexShrink: 0,
                                opacity: 0.78,
                              }}
                            >
                              {thoughtQuoteExpanded ? '收起' : '展开'}
                            </button>
                          ) : null}
                        </div>

                        {/* 3. 内凹洁净写作舱 + 快捷灵感标签 + 实时字数 */}
                        <div
                          className="lt-thought-stagger-3 lt-thought-input-shell"
                          style={{
                            borderRadius: 14,
                            flex: inlineEditor ? '1 1 0' : '0 0 auto',
                            minWidth: 0,
                            padding: compactEditor ? '6px 10px' : '10px 12px 8px',
                            background: inputBg,
                            border: `1px solid ${inputBorder}`,
                            boxShadow: inputFocusHalo,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                          }}
                        >
                          <textarea
                            ref={thoughtTextareaRef}
                            data-testid="thought-composer-input"
                            aria-label="阅读想法"
                            rows={oneLine ? 1 : compactEditor ? 2 : 3}
                            value={thoughtDraft}
                            onFocus={() => setThoughtInputFocused(true)}
                            onBlur={() => setThoughtInputFocused(false)}
                            onChange={(e) => setThoughtDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                                e.preventDefault();
                                void handleSaveThought();
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setThoughtOpen(false);
                              }
                            }}
                            placeholder={inlineEditor ? '写下想法…' : '记下读到这里时的启发，或打算怎么用在下次沟通里…'}
                            autoFocus
                            style={{
                              width: '100%',
                              minHeight: oneLine ? 24 : compactEditor ? 48 : 74,
                              maxHeight: oneLine ? 24 : compactEditor ? 64 : 160,
                              border: 'none',
                              background: 'transparent',
                              color: glass.ink,
                              padding: 0,
                              fontFamily: 'inherit',
                              fontSize: isDesktop ? 14 : 16,
                              lineHeight: compactEditor ? 1.5 : 1.68,
                              resize: 'none',
                              outline: 'none',
                            }}
                          />
                          <div
                            style={{
                              display: minimalEditor ? 'none' : 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              paddingTop: 7,
                              borderTop: `1px solid ${innerDivider}`,
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                flexWrap: 'wrap',
                              }}
                            >
                              {quickChips.map((chip) => (
                                <button
                                  key={chip.id}
                                  type="button"
                                  data-testid={`thought-chip-${chip.id}`}
                                  onClick={() => handleInsertThoughtChip(chip.token)}
                                  className="lt-thought-chip"
                                  style={{
                                    border: 'none',
                                    background: chipBg,
                                    color: chipColor,
                                    borderRadius: 999,
                                    padding: '3px 9px',
                                    fontSize: 11,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    opacity: darkIsland ? 0.92 : 0.82,
                                  }}
                                >
                                  {chip.label}
                                </button>
                              ))}
                            </div>
                            <span
                              key={draftCount > 0 ? 'non-empty' : 'empty'}
                              data-testid="thought-composer-count"
                              className={draftCount > 0 ? 'lt-thought-count-pop' : undefined}
                              style={{
                                fontSize: 11,
                                fontVariantNumeric: 'tabular-nums',
                                color: glass.muted,
                                opacity: 1,
                                flexShrink: 0,
                              }}
                            >
                              {draftCount} 字
                            </span>
                          </div>
                        </div>

                        {/* 4. 底栏：提示 + 取消 / 保存想法 */}
                        <div
                          className="lt-thought-stagger-4"
                          onMouseDown={event => { if (inlineEditor) event.preventDefault(); }}
                          style={{
                            display: 'flex',
                            flexShrink: 0,
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                          }}
                        >
                          <span
                            style={{
                              fontSize: 11,
                              color: glass.muted,
                            }}
                          >
                            {inlineEditor ? null : isDesktop ? '⌘ / Ctrl + Enter 快速保存 · Esc 关闭' : '自动附带当前划线'}
                          </span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <button
                              type="button"
                              onClick={() => setThoughtOpen(false)}
                              className="lt-thought-cancel-btn"
                              style={{
                                border: 'none',
                                background: cancelBg,
                                color: glass.muted,
                                borderRadius: 999,
                                minHeight: 38,
                                padding: '0 15px',
                                fontSize: 12.5,
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              data-testid="thought-composer-save"
                              disabled={savingThought}
                              onClick={() => void handleSaveThought()}
                              className={`lt-thought-save-btn${
                                thoughtSavedFlash ? ' lt-thought-save-burst' : ''
                              }`}
                              style={{
                                border: 'none',
                                background: saveBg,
                                color: saveInk,
                                borderRadius: 999,
                                minHeight: 38,
                                padding: '0 18px',
                                fontSize: 13,
                                fontWeight: 700,
                                cursor: 'pointer',
                                boxShadow: saveShadow,
                                opacity: savingThought && !thoughtSavedFlash ? 0.72 : 1,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 5,
                              }}
                            >
                              {thoughtSavedFlash ? (
                                <>
                                  <IconCheck size={14} strokeWidth={2.6} />
                                  <span>已保存</span>
                                </>
                              ) : savingThought ? (
                                '保存中…'
                              ) : (
                                '保存想法'
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    </>
                  );
                })()
              : null}
          </div>
        </div>

        {/* ============ 桌面端右侧冰透玻璃竖排圆形悬浮工具条 ============ */}
        {isDesktop ? (
          <>
            <div className="lt-wr-controls" aria-label="冰透玻璃悬浮阅读工具栏">
              <button
                type="button"
                className="lt-wr-ctrl-btn"
                data-tip="目录与笔记"
                aria-label="目录与笔记"
                aria-expanded={desktopSidebarOpen}
                aria-controls="lt-wr-desktop-toc"
                onClick={() => {
                  setDesktopAaOpen(false);
                  setDesktopSidebarOpen((prev) => !prev);
                }}
                style={{
                  ...getFloatingIslandGlassCss(glass, 'pill'),
                  ...(desktopSidebarOpen ? { backgroundImage: 'none', backgroundColor: glass.accentSoft } : {}),
                  color: desktopSidebarOpen ? glass.accentBright : glass.ink,
                  border: `1px solid ${desktopSidebarOpen ? glass.accentBorder : islandRim}`,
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
                  ...getFloatingIslandGlassCss(glass, 'pill'),
                  ...(searchLocate ? { backgroundImage: 'none', backgroundColor: glass.accentSoft } : {}),
                  color: searchLocate ? glass.accentBright : glass.ink,
                  border: `1px solid ${searchLocate ? glass.accentBorder : islandRim}`,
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
                  ...getFloatingIslandGlassCss(glass, 'pill'),
                  ...(desktopAaOpen ? { backgroundImage: 'none', backgroundColor: glass.accentSoft } : {}),
                  color: desktopAaOpen ? glass.accentBright : glass.ink,
                  border: `1px solid ${desktopAaOpen ? glass.accentBorder : islandRim}`,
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
                  ...getFloatingIslandGlassCss(glass, 'pill'),
                  color: glass.ink,
                  border: `1px solid ${islandRim}`,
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
                  ...getFloatingIslandGlassCss(glass, 'pill'),
                  ...(isBookmarked
                    ? { backgroundImage: 'none', backgroundColor: appPalette.warmSoft }
                    : {}),
                  color: isBookmarked ? appPalette.warm : glass.ink,
                  border: `1px solid ${isBookmarked ? appPalette.warmBorder : islandRim}`,
                }}
              >
                <IconBookmark size={17} filled={isBookmarked} />
              </button>

              <button
                type="button"
                className="lt-wr-ctrl-btn"
                data-tip={
                  autoReadActive
                    ? autoReadPaused
                      ? '继续自动阅读'
                      : '暂停并调速'
                    : isScrollFlow
                      ? '自动匀速滚动'
                      : visualPrefs.autoReadMode === 'sweep'
                        ? '自动阅读（扫描覆盖）'
                        : '自动阅读（整页定时）'
                }
                aria-label={autoReadActive ? '暂停或继续自动阅读' : '开启自动阅读'}
                onClick={() => startOrToggleAutoRead(false)}
                style={{
                  ...getFloatingIslandGlassCss(glass, 'pill'),
                  ...(autoReadActive
                    ? { backgroundImage: 'none', backgroundColor: glass.accentSoft }
                    : {}),
                  color: autoReadActive ? glass.accentBright : glass.ink,
                  border: `1px solid ${autoReadActive ? glass.accentBorder : islandRim}`,
                }}
              >
                {autoReadActive && !autoReadPaused ? (
                  <IconPause size={16} />
                ) : (
                  <IconAutoPlay size={19} />
                )}
              </button>

              <button
                type="button"
                className="lt-wr-ctrl-btn"
                data-tip={audiobookOpen ? '关闭朗读' : 'AI 听书朗读'}
                aria-label="AI 听书朗读"
                onClick={onToggleAudiobook}
                style={{
                  ...getFloatingIslandGlassCss(glass, 'pill'),
                  ...(audiobookOpen ? { backgroundImage: 'none', backgroundColor: glass.accentSoft } : {}),
                  color: audiobookOpen ? glass.accentBright : glass.ink,
                  border: `1px solid ${audiobookOpen ? glass.accentBorder : islandRim}`,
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
                  ...getFloatingIslandGlassCss(glass, 'pill'),
                  ...(readerNightMode ? { backgroundImage: 'none', backgroundColor: glass.accentSoft } : {}),
                  color: readerNightMode ? glass.accentBright : glass.ink,
                  border: `1px solid ${readerNightMode ? glass.accentBorder : islandRim}`,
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

            {/* 桌面方案 A 轻雾悬浮三舱排版岛（右侧工具栏旁弹性浮出） */}
            <ReaderAaIsland
              open={desktopAaOpen}
              isDesktop
              isScrollFlow={isScrollFlow}
              theme={theme}
              glass={glass}
              visualPrefs={visualPrefs}
              activeThemeKey={activeThemeKey}
              readerFontSize={readerFontSize}
              readerLineHeight={readerLineHeight}
              extendedFont={extendedFont}
              autoReadActive={autoReadActive}
              autoReadPaused={autoReadPaused}
              onClose={() => setDesktopAaOpen(false)}
              onUpdateVisualPrefs={updateVisualPrefs}
              onSetFontSize={onSetFontSize}
              onSetLineHeight={onSetLineHeight}
              onSelectFont={handleSelectFont}
              onSelectPaperTheme={handleSelectPaperTheme}
              onStartOrToggleAutoRead={() => startOrToggleAutoRead(true)}
              onShowToast={onShowToast}
            />
          </>
        ) : null}
        {/* ============ 自动阅读快捷键微提示 / 等待下一章轻提示（仅在瞬时出现，不常驻挡屏） ============ */}
        {autoReadActive && !autoReadPaused && (autoReadWaitingChapter || autoSpeedFlash) ? (
          <div
            role="status"
            aria-live="polite"
            style={{
              position: 'absolute',
              left: '50%',
              transform: 'translateX(-50%)',
              bottom: isDesktop ? 82 : 48,
              padding: '6px 14px',
              borderRadius: 999,
              ...getFloatingIslandGlassCss(glass, 'pill'),
              border: `1px solid ${islandRim}`,
              color: glass.ink,
              fontSize: 12,
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              zIndex: 33,
              pointerEvents: 'none',
              whiteSpace: 'nowrap',
            }}
          >
            {autoReadWaitingChapter ? '正在加载下一章…' : autoSpeedFlash}
          </div>
        ) : null}

        {/* ============ A+B+C 融合自动阅读暂停悬浮岛（轻雾悬浮岛 + 44px 宽拉轨 + 12阶梯刻度 + 弹性模式药丸） ============ */}
        {autoDockMounted ? (
          <>
            {/* 点遮罩外部优雅收起面板并继续阅读 */}
            <div
              className={autoDockOpen ? 'lt-auto-backdrop-in' : 'lt-auto-backdrop-out'}
              onClick={() => {
                if (autoDockOpen) setAutoReadPaused(false);
              }}
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 0,
                background: theme.isDark
                  ? 'radial-gradient(120% 55% at 50% 100%, rgba(0, 0, 0, 0.34) 0%, transparent 72%)'
                  : 'radial-gradient(120% 55% at 50% 100%, rgba(36, 26, 14, 0.12) 0%, transparent 72%)',
                zIndex: 34,
                pointerEvents: autoDockOpen ? 'auto' : 'none',
              }}
            />

            <div
              role="region"
              aria-label="自动阅读控制"
              data-auto-dock-state={autoDockOpen ? 'open' : 'closing'}
              style={{
                position: 'absolute',
                left: isDesktop ? 'calc(50% - 28px)' : '50%',
                transform: 'translateX(-50%)',
                bottom: isDesktop
                  ? 88
                  : 'max(16px, calc(var(--lt-reader-bottom) + 12px))',
                width: isDesktop ? 'min(396px, calc(100% - 32px))' : 'min(372px, calc(100% - 24px))',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 8,
                zIndex: 36,
                userSelect: 'none',
                pointerEvents: autoDockOpen ? 'auto' : 'none',
              }}
            >
              {/* 上方迷你模式药丸（带物理弹性滑动底块，翻页模式下显示；滚动模式下仅显示精简提示） */}
              {!isScrollFlow ? (
                <div
                  className={`${autoDockOpen ? 'lt-auto-modepill-in' : 'lt-auto-modepill-out'} lt-frosted-grain`}
                  role="group"
                  aria-label="自动翻页方式"
                  style={{
                    position: 'relative',
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, 1fr)',
                    padding: 3,
                    borderRadius: 999,
                    ...getFloatingIslandGlassCss(glass, 'pill'),
                    border: `1px solid ${islandRim}`,
                    minWidth: 168,
                  }}
                >
                  {/* 弹性滑块底托 */}
                  <div
                    className="lt-auto-mode-thumb"
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      top: 3,
                      bottom: 3,
                      left: 3,
                      width: 'calc(50% - 3px)',
                      borderRadius: 999,
                      background: hexToRgbaAlpha(glass.accent, theme.isDark ? 0.22 : 0.13),
                      border: `1px solid ${
                        hexToRgbaAlpha(glass.accent, theme.isDark ? 0.28 : 0.16)
                      }`,
                      transform:
                        visualPrefs.autoReadMode === 'paged'
                          ? 'translateX(100%)'
                          : 'translateX(0%)',
                      pointerEvents: 'none',
                    }}
                  />
                  {AUTO_READ_MODE_OPTIONS.map((opt) => {
                    const active = visualPrefs.autoReadMode === opt.key;
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          if (visualPrefs.autoReadMode !== opt.key) {
                            resetAutoReadProgress(true);
                            updateVisualPrefs({ autoReadMode: opt.key as AutoReadMode });
                            setAutoSpeedPulseTick((n) => n + 1);
                          }
                        }}
                        style={{
                          position: 'relative',
                          zIndex: 1,
                          minHeight: 30,
                          padding: '0 14px',
                          borderRadius: 999,
                          border: 'none',
                          background: 'transparent',
                          color: active ? glass.accentBright : glass.muted,
                          fontSize: 12,
                          fontWeight: active ? 700 : 500,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                          transition: 'color 0.2s ease',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div
                  className={`${autoDockOpen ? 'lt-auto-modepill-in' : 'lt-auto-modepill-out'} lt-frosted-grain`}
                  style={{
                    padding: '5px 12px',
                    borderRadius: 999,
                    ...getFloatingIslandGlassCss(glass, 'pill'),
                    border: `1px solid ${islandRim}`,
                    fontSize: 12,
                    fontWeight: 600,
                    color: glass.muted,
                  }}
                >
                  上下滚动 · 匀速下滑
                </div>
              )}

              {/* 主悬浮轻雾岛：继续圆钮 + 44px 宽拉轨(含12根阶梯刻度) + 退出圆钮 */}
              {(() => {
                const spd = visualPrefs.autoReadSpeed;
                const pct =
                  ((spd - AUTO_READ_SPEED_MIN) / (AUTO_READ_SPEED_MAX - AUTO_READ_SPEED_MIN)) *
                  100;
                const fillPct = Math.max(14, pct);
                const activeBars = Math.max(1, Math.round((spd / AUTO_READ_SPEED_MAX) * 12));
                const speedWord =
                  spd <= 5 ? '慢读' : spd <= 11 ? '适中' : spd <= 16 ? '较快' : '速览';
                const speedText =
                  !isScrollFlow && visualPrefs.autoReadMode === 'paged'
                    ? `${computeAutoPageSeconds(spd)}s / 页`
                    : `${spd} 档 · ${speedWord}`;
                const trackBg = theme.isDark
                  ? 'rgba(255, 255, 255, 0.085)'
                  : 'rgba(46, 38, 30, 0.075)';
                const accentInk = theme.isDark ? appPalette.pine : glass.accent;
                const fillBg = hexToRgbaAlpha(accentInk, theme.isDark ? 0.24 : 0.16);

                return (
                  <div
                    className={`${autoDockOpen ? 'lt-auto-island-in' : 'lt-auto-island-out'} lt-frosted-grain`}
                    style={{
                      width: '100%',
                      borderRadius: 28,
                      ...getFloatingIslandGlassCss(glass, 'dock'),
                      border: `1px solid ${islandRim}`,
                      padding: 8,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      overflow: 'hidden',
                    }}
                  >
                    {/* 左侧：继续阅读主圆钮（44×44 + 呼吸光晕） */}
                    <button
                      type="button"
                      className="lt-auto-resume-btn"
                      onClick={() => setAutoReadPaused(false)}
                      aria-label="继续自动阅读"
                      title="继续自动阅读"
                      style={
                        {
                          width: 44,
                          height: 44,
                          minWidth: 44,
                          minHeight: 44,
                          borderRadius: 999,
                          border: 'none',
                          background: appPalette.primarySolid,
                          color: '#FFFFFF',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                          '--lt-halo-soft': hexToRgbaAlpha(glass.accent, theme.isDark ? 0.42 : 0.34),
                          '--lt-halo-ring': hexToRgbaAlpha(glass.accent, theme.isDark ? 0.36 : 0.28),
                        } as React.CSSProperties
                      }
                    >
                      <IconPlay size={14} style={{ marginLeft: 2 }} />
                    </button>

                    {/* 中间：44px iOS 宽拉轨 + 12根动态阶梯刻度 + 两端微调 */}
                    <div
                      ref={autoTrackRef}
                      role="slider"
                      tabIndex={0}
                      aria-label="自动阅读速度"
                      aria-valuemin={AUTO_READ_SPEED_MIN}
                      aria-valuemax={AUTO_READ_SPEED_MAX}
                      aria-valuenow={spd}
                      aria-valuetext={speedText}
                      className={`lt-auto-track${autoTrackDragging ? ' dragging' : ''}`}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                          e.preventDefault();
                          setAutoSpeedWithPulse(spd - 1);
                        } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                          e.preventDefault();
                          setAutoSpeedWithPulse(spd + 1);
                        }
                      }}
                      onPointerDown={(e) => {
                        autoTrackDragActiveRef.current = true;
                        setAutoTrackDragging(true);
                        try {
                          e.currentTarget.setPointerCapture(e.pointerId);
                        } catch {
                          /* ignore */
                        }
                        updateAutoSpeedFromClientX(e.clientX);
                      }}
                      onPointerMove={(e) => {
                        if (autoTrackDragActiveRef.current) {
                          updateAutoSpeedFromClientX(e.clientX);
                        }
                      }}
                      onPointerUp={(e) => {
                        autoTrackDragActiveRef.current = false;
                        setAutoTrackDragging(false);
                        try {
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        } catch {
                          /* ignore */
                        }
                      }}
                      onPointerCancel={() => {
                        autoTrackDragActiveRef.current = false;
                        setAutoTrackDragging(false);
                      }}
                      style={{
                        position: 'relative',
                        flex: 1,
                        minWidth: 0,
                        height: 44,
                        borderRadius: 999,
                        background: trackBg,
                        border: `1px solid ${
                          autoTrackDragging
                            ? hexToRgbaAlpha(accentInk, theme.isDark ? 0.48 : 0.34)
                            : theme.isDark
                              ? 'rgba(255, 255, 255, 0.06)'
                              : 'rgba(46, 38, 30, 0.06)'
                        }`,
                        boxShadow: autoTrackDragging
                          ? `0 0 0 3px ${hexToRgbaAlpha(accentInk, theme.isDark ? 0.14 : 0.10)}`
                          : 'none',
                        overflow: 'hidden',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '0 4px',
                        cursor: 'ew-resize',
                        touchAction: 'none',
                      }}
                    >
                      {/* 进度填充与拖动高光流光 */}
                      <div
                        className="lt-auto-track-fill"
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          top: 0,
                          bottom: 0,
                          left: 0,
                          width: `${fillPct}%`,
                          borderRadius: 999,
                          background: fillBg,
                          pointerEvents: 'none',
                          overflow: 'hidden',
                        }}
                      >
                        {autoTrackDragging ? (
                          <div
                            className="lt-auto-track-shimmer"
                            style={{
                              position: 'absolute',
                              inset: 0,
                              width: '48%',
                              background: theme.isDark
                                ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.22), transparent)'
                                : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.52), transparent)',
                            }}
                          />
                        ) : null}
                      </div>

                      {/* 减速微调键 */}
                      <button
                        type="button"
                        className="lt-auto-step-btn"
                        aria-label="减慢阅读速度"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          setAutoSpeedWithPulse(spd - 1);
                        }}
                        style={{
                          position: 'relative',
                          zIndex: 1,
                          width: 36,
                          height: 36,
                          borderRadius: 999,
                          border: 'none',
                          background: 'transparent',
                          color: glass.ink,
                          opacity: spd <= AUTO_READ_SPEED_MIN ? 0.3 : 0.78,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <svg
                          width={14}
                          height={14}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={2.3}
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <line x1="6" y1="12" x2="18" y2="12" />
                        </svg>
                      </button>

                      {/* 居中：12 根动态阶梯刻度 + 档位数值 */}
                      <div
                        style={{
                          position: 'relative',
                          zIndex: 1,
                          pointerEvents: 'none',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 3,
                          minWidth: 88,
                        }}
                      >
                        <div
                          aria-hidden="true"
                          style={{
                            display: 'flex',
                            alignItems: 'flex-end',
                            gap: 3,
                            height: 12,
                          }}
                        >
                          {Array.from({ length: 12 }, (_, idx) => {
                            const active = idx < activeBars;
                            const isLead = idx === activeBars - 1;
                            const isNeighbor = idx === activeBars - 2;
                            const barHeight = 4 + Math.round((idx / 11) * 8);
                            const scaleY =
                              autoTrackDragging && isLead
                                ? 1.32
                                : autoTrackDragging && isNeighbor
                                  ? 1.14
                                  : isLead
                                    ? 1.08
                                    : 1;
                            return (
                              <span
                                key={idx}
                                className="lt-auto-tick"
                                style={{
                                  width: 2,
                                  height: barHeight,
                                  borderRadius: 1,
                                  backgroundColor: active
                                    ? accentInk
                                    : theme.isDark
                                      ? 'rgba(255, 255, 255, 0.22)'
                                      : 'rgba(46, 38, 30, 0.18)',
                                  transform: `scaleY(${scaleY})`,
                                  animationDelay: `${idx * 16}ms`,
                                  opacity: active ? (isLead ? 1 : 0.88) : 0.72,
                                }}
                              />
                            );
                          })}
                        </div>
                        <span
                          key={autoSpeedPulseTick}
                          className="lt-auto-speed-pop"
                          style={{
                            display: 'inline-block',
                            fontSize: 12,
                            fontWeight: 700,
                            lineHeight: 1,
                            fontVariantNumeric: 'tabular-nums',
                            color: accentInk,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {speedText}
                        </span>
                      </div>

                      {/* 加速微调键 */}
                      <button
                        type="button"
                        className="lt-auto-step-btn"
                        aria-label="加快阅读速度"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          setAutoSpeedWithPulse(spd + 1);
                        }}
                        style={{
                          position: 'relative',
                          zIndex: 1,
                          width: 36,
                          height: 36,
                          borderRadius: 999,
                          border: 'none',
                          background: 'transparent',
                          color: glass.ink,
                          opacity: spd >= AUTO_READ_SPEED_MAX ? 0.3 : 0.78,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <svg
                          width={14}
                          height={14}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={2.3}
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <line x1="12" y1="6" x2="12" y2="18" />
                          <line x1="6" y1="12" x2="18" y2="12" />
                        </svg>
                      </button>
                    </div>

                    {/* 右侧：退出自动阅读圆钮（44×44 + hover 旋转叉号） */}
                    <button
                      type="button"
                      className="lt-auto-exit-btn"
                      onClick={stopAutoRead}
                      aria-label="退出自动阅读"
                      title="退出自动阅读"
                      style={{
                        width: 44,
                        height: 44,
                        minWidth: 44,
                        minHeight: 44,
                        borderRadius: 999,
                        border: `1px solid ${islandRim}`,
                        background: trackBg,
                        color: glass.ink2,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <IconClose size={16} strokeWidth={2.1} />
                    </button>
                  </div>
                );
              })()}
            </div>
          </>
        ) : null}
      </main>

      {/* ============ 共享：方案 A 宣纸轻雾悬浮双舱划词气泡 + 加强动效 ============ */}
      {popoverSnapshot && popoverLayout ? (() => {
        const popDark = theme.isDark;
        const popSurfaceClass = popDark ? 'lt-pop-surface-dark' : 'lt-pop-surface-light';
        const popActHoverClass = popDark ? 'lt-pop-act-btn-dark' : 'lt-pop-act-btn-light';
        const popInk = popDark ? '#F0F3F7' : '#241F1A';
        const popMuted = popDark ? 'rgba(240, 243, 247, 0.58)' : 'rgba(36, 31, 26, 0.56)';
        const popAiColor = appPalette.pine;
        const popDeleteColor = popDark ? '#FF8E82' : '#D93829';
        const popDivider = popDark ? 'rgba(255, 255, 255, 0.13)' : 'rgba(46, 38, 30, 0.11)';
        const popCaretBg = popDark ? 'rgba(26, 30, 37, 0.978)' : 'rgba(252, 249, 243, 0.978)';
        const popCaretBorder = popDark ? 'rgba(255, 255, 255, 0.115)' : 'rgba(46, 38, 30, 0.095)';
        const popRingBase = popDark ? '#1A1E25' : '#FCF9F3';
        const popTrackBg = popDark ? 'rgba(255, 255, 255, 0.085)' : 'rgba(46, 38, 30, 0.065)';
        const popThumbBg = popDark ? 'rgba(255, 255, 255, 0.16)' : '#FFFFFF';
        const popThumbShadow = popDark ? '0 1px 4px rgba(0,0,0,0.35)' : '0 1px 4px rgba(34,24,14,0.12)';
        const activeHex = HIGHLIGHT_COLORS[hlColor]?.hex ?? HIGHLIGHT_COLORS.amber.hex;
        const strokeOrder: HighlightStyleKey[] = ['squiggly', 'highlight', 'underline'];
        const strokeIdx = Math.max(0, strokeOrder.indexOf(hlStyle));
        const cabinAnimClass = popoverClosing
          ? popoverLayout.placeBottom
            ? 'lt-pop-out-down'
            : 'lt-pop-out-up'
          : popoverLayout.placeBottom
            ? 'lt-pop-cabin-in-down'
            : 'lt-pop-cabin-in-up';
        const satAnimClass = popoverClosing
          ? popoverLayout.placeBottom
            ? 'lt-pop-out-down'
            : 'lt-pop-out-up'
          : popoverLayout.placeBottom
            ? 'lt-pop-sat-in-down'
            : 'lt-pop-sat-in-up';
        const hasExisting = Boolean(popoverSnapshot.existingNote);

        return (
          <div
            key={`pop-${popoverSeq}`}
            className="lt-wr-popover"
            data-lt-popover={popoverClosing ? 'closing' : 'open'}
            data-lt-popover-place={popoverLayout.placeBottom ? 'bottom' : 'top'}
            style={{ left: popoverLayout.left, top: popoverLayout.top }}
            onMouseDown={(e) => e.preventDefault()}
          >
            {/* 上舱：宣纸轻雾主操作胶囊（零竖线、图标+标签+晴语暖橙练这句） */}
            <div
              className={`lt-pop-cabin ${popSurfaceClass} ${cabinAnimClass}`}
              data-lt-popover-cabin="main"
            >
              {/* 向上指向小三角（气泡位于选中文字下方时） */}
              {popoverLayout.placeBottom ? (
                <span
                  aria-hidden="true"
                  data-lt-popover-caret="top"
                  style={{
                    position: 'absolute',
                    top: -6,
                    left: `calc(50% + ${popoverLayout.caretDx}px)`,
                    width: 11,
                    height: 11,
                    transform: 'translateX(-50%) rotate(45deg)',
                    borderRadius: 2,
                    background: popCaretBg,
                    borderLeft: `1px solid ${popCaretBorder}`,
                    borderTop: `1px solid ${popCaretBorder}`,
                    pointerEvents: 'none',
                  }}
                />
              ) : null}

              <button
                type="button"
                className={`lt-pop-act-btn ${popActHoverClass}`}
                onClick={handleCopySelection}
                aria-label="复制选中文字"
                style={{ color: copyDoneFlash ? popAiColor : popInk }}
              >
                {copyDoneFlash ? (
                  <span key="copied" className="lt-pop-check-pop">
                    <IconCheck size={15} strokeWidth={2.4} />
                  </span>
                ) : (
                  <IconCopy size={15} strokeWidth={1.9} />
                )}
                <span style={{ fontSize: 12, fontWeight: 500, lineHeight: 1 }}>
                  {copyDoneFlash ? '已复制' : '复制'}
                </span>
              </button>

              <button
                type="button"
                className={`lt-pop-act-btn ${popActHoverClass}`}
                onClick={() => void handleToggleHighlight()}
                aria-label={hasExisting ? '删除划线' : '添加划线'}
                style={{ color: hasExisting ? popDeleteColor : popInk }}
              >
                <span key={hasExisting ? 'del' : 'hl'} className="lt-pop-icon-swap">
                  {hasExisting ? (
                    <IconTrash size={15} strokeWidth={1.95} />
                  ) : (
                    <IconHighlightPen size={15} strokeWidth={1.9} />
                  )}
                </span>
                <span style={{ fontSize: 12, fontWeight: hasExisting ? 600 : 500, lineHeight: 1 }}>
                  {hasExisting ? '删除' : '划线'}
                </span>
              </button>

              <button
                type="button"
                className={`lt-pop-act-btn ${popActHoverClass}`}
                onClick={handleOpenThoughtComposer}
                aria-label="写想法"
                style={{ color: popInk }}
              >
                <IconThought size={15} strokeWidth={1.9} />
                <span style={{ fontSize: 12, fontWeight: 500, lineHeight: 1 }}>想法</span>
              </button>

              <button
                type="button"
                className={`lt-pop-act-btn lt-pop-ai-btn ${popActHoverClass}`}
                onClick={() => {
                  const target = selection ?? popoverSnapshot;
                  viewRef.current?.deselect();
                  setSelection(null);
                  onAskAi(target.text, target.paraIdx);
                }}
                aria-label="问AI"
                style={{ color: popAiColor }}
              >
                <IconSpark size={15} strokeWidth={2.0} />
                <span style={{ fontSize: 12, fontWeight: 600, lineHeight: 1 }}>问AI</span>
              </button>

              <span
                aria-hidden="true"
                style={{
                  width: 1,
                  height: 22,
                  margin: '0 3px',
                  background: popDivider,
                  flexShrink: 0,
                }}
              />

              <button
                type="button"
                className="lt-pop-practice-btn"
                onClick={() => {
                  const target = selection ?? popoverSnapshot;
                  viewRef.current?.deselect();
                  setSelection(null);
                  onPractice(target.text, target.paraIdx);
                }}
                aria-label="开口练这句"
              >
                <IconMic size={13} strokeWidth={2.2} />
                <span>练这句</span>
              </button>
            </div>

            {/* 下舱：分离式墨珠 + 图标化笔触弹性滑块卫星条 */}
            <div
              className={`lt-pop-sat ${popSurfaceClass} ${satAnimClass}`}
              data-lt-popover-cabin="satellite"
            >
              {/* 4 枚触觉墨珠 */}
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                {(Object.keys(HIGHLIGHT_COLORS) as HighlightColorKey[]).map((cKey) => {
                  const active = hlColor === cKey;
                  const hex = HIGHLIGHT_COLORS[cKey].hex;
                  const jelly = dotPulseKey.startsWith(`${cKey}-`);
                  return (
                    <button
                      key={cKey}
                      type="button"
                      className="lt-pop-dot-hit"
                      title={HIGHLIGHT_COLORS[cKey].label}
                      aria-label={`划线颜色：${HIGHLIGHT_COLORS[cKey].label}`}
                      aria-pressed={active}
                      onClick={() => {
                        setDotPulseKey(`${cKey}-${Date.now()}`);
                        void applyHighlightStyleLive(cKey, hlStyle, true);
                      }}
                    >
                      <span
                        key={jelly ? dotPulseKey : cKey}
                        className={`lt-pop-dot-core${active ? ' lt-pop-dot-jelly' : ''}`}
                        style={{
                          background: hex,
                          transform: active ? 'scale(1.10)' : 'scale(1)',
                          boxShadow: active
                            ? `0 0 0 2px ${popRingBase}, 0 0 0 4px ${hex}`
                            : 'inset 0 0 0 1px rgba(0, 0, 0, 0.14)',
                        }}
                      />
                    </button>
                  );
                })}
              </div>

              <span
                aria-hidden="true"
                style={{ width: 1, height: 15, background: popDivider, flexShrink: 0 }}
              />

              {/* 3 档弹性笔触滑块（波浪线 / 荧光底 / 实底线） */}
              <div
                role="tablist"
                aria-label="划线样式"
                style={{
                  position: 'relative',
                  display: 'inline-flex',
                  alignItems: 'center',
                  width: 154,
                  height: 28,
                  padding: 2,
                  borderRadius: 999,
                  background: popTrackBg,
                }}
              >
                <span
                  aria-hidden="true"
                  className="lt-pop-seg-thumb"
                  data-lt-popover-thumb="stroke"
                  style={{
                    position: 'absolute',
                    top: 2,
                    left: 2,
                    width: 50,
                    height: 24,
                    borderRadius: 999,
                    background: popThumbBg,
                    boxShadow: popThumbShadow,
                    transform: `translateX(${strokeIdx * 50}px)`,
                    pointerEvents: 'none',
                  }}
                />
                {(
                  [
                    { key: 'squiggly', label: '波浪线' },
                    { key: 'highlight', label: '荧光底' },
                    { key: 'underline', label: '实底线' },
                  ] as const
                ).map((st) => {
                  const active = hlStyle === st.key;
                  const strokeColor = active ? activeHex : popMuted;
                  return (
                    <button
                      key={st.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      aria-label={st.label}
                      title={st.label}
                      className="lt-pop-stroke-btn"
                      onClick={() => void applyHighlightStyleLive(hlColor, st.key, true)}
                      style={{ color: strokeColor }}
                    >
                      <span
                        key={active ? `${st.key}-on` : st.key}
                        className={active ? 'lt-pop-stroke-pop' : undefined}
                        style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                      >
                        {st.key === 'squiggly' ? (
                          <svg width="17" height="11" viewBox="0 0 20 10" fill="none" aria-hidden="true">
                            <path
                              d="M1.5 6.4C3.5 2.4 5.5 2.4 7.5 6.4C9.5 10.4 11.5 2.4 13.5 6.4C15.5 10.4 17.5 2.4 19 5.5"
                              stroke="currentColor"
                              strokeWidth="2.1"
                              strokeLinecap="round"
                            />
                          </svg>
                        ) : st.key === 'highlight' ? (
                          <svg width="17" height="13" viewBox="0 0 20 14" fill="none" aria-hidden="true">
                            <rect
                              x="2"
                              y="2.5"
                              width="16"
                              height="9"
                              rx="2.6"
                              fill="currentColor"
                              fillOpacity={active ? '0.32' : '0.20'}
                            />
                            <line
                              x1="5"
                              y1="7"
                              x2="15"
                              y2="7"
                              stroke="currentColor"
                              strokeWidth="1.9"
                              strokeLinecap="round"
                            />
                          </svg>
                        ) : (
                          <svg width="17" height="12" viewBox="0 0 20 12" fill="none" aria-hidden="true">
                            <path
                              d="M6.8 8L10 2.2L13.2 8M7.9 6.2H12.1"
                              stroke="currentColor"
                              strokeWidth="1.7"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                            <line
                              x1="2.5"
                              y1="10.4"
                              x2="17.5"
                              y2="10.4"
                              stroke="currentColor"
                              strokeWidth="2.1"
                              strokeLinecap="round"
                            />
                          </svg>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* 向下指向小三角（气泡位于选中文字上方时） */}
              {!popoverLayout.placeBottom ? (
                <span
                  aria-hidden="true"
                  data-lt-popover-caret="bottom"
                  style={{
                    position: 'absolute',
                    bottom: -6,
                    left: `calc(50% + ${popoverLayout.caretDx}px)`,
                    width: 11,
                    height: 11,
                    transform: 'translateX(-50%) rotate(45deg)',
                    borderRadius: 2,
                    background: popCaretBg,
                    borderRight: `1px solid ${popCaretBorder}`,
                    borderBottom: `1px solid ${popCaretBorder}`,
                    pointerEvents: 'none',
                  }}
                />
              ) : null}
            </div>
          </div>
        );
      })() : null}
    </div>
  );
}
