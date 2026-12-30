/**
 * 晴语（LumiTalk）全能双模漫画阅读器 —— Web 旗舰版
 *
 * 核心能力：
 * 1. **双模一键切换**：
 *    - **无间隙竖向条漫模式（Webtoon Strip）**：专为国漫/韩漫设计，0px 无缝纵向拼接，支持版面宽度调节（紧凑 720px / 舒适 860px / 宽屏 1040px / 铺满），滚动实时追踪当前页码与章节衔接；
 *    - **日漫单页 / 宽屏双页对开模式（Manga Paged / Spread）**：支持 **日漫右→左（RTL）** 与 **左→右（LTR）** 阅读方向切换，自动识别横向跨页大图全宽独显，支持「封面单页」偏移对齐，三区点按翻页（自动尊重 RTL/LTR 方向）、键盘 `←/→/Space` 与滚轮翻页、双击/按钮缩放。
 * 2. **三类图源全兼容**：
 *    - 本地 `.cbz` / 图片型 `.epub` 二进制资产（`comicAssetStore` IndexedDB ObjectURL，零卡顿）；
 *    - 在线直链漫画（Pepper&Carrot 中文全彩 / XKCD / SMBC / CommitStrip 等 RSS 条漫，自动兜底低清图与本地代理重试）；
 *    - MangaDex API v5 实时 `/at-home/server/{chapterId}` 动态取图（支持「高清原图 / 省流」实时切换）。
 * 3. **极简沉浸视觉（100% 统一 1.75px 线框 SVG 图标，零 Emoji）**：
 *    - 深邃暗夜影院画布（默认 `#0D0F12`）+ 中性影灰（`#23262B`）+ 柔和纸白（`#F4F3EE`）三档画布切换；
 *    - 点击画面中央随时隐藏/呼出顶部与底部悬浮控制栏，完整接入晴语的书签、章节目录与进度记录。
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { ReaderWindow } from './ReaderWindow';
import { comicDirectoryLabel, useComicDirectory, type ComicDirectoryProps } from './useComicDirectory';
import { useAppTheme } from '../useAppTheme';
import { Animated } from 'react-native';
import { useComicPageSwipe } from './useComicPageSwipe';
import { useReadingProgress } from './useReadingProgress';
import { resolveMangaDexChapterPages } from '../../infrastructure/bookSource/comicSourceParser';
import { revokeComicAssetUrlsForBook } from '../../infrastructure/storage/comicAssetStore';
import { useComicAsset } from './useComicAsset';
import { comicPageAtOffset } from './comicBuffer';
import {
  COMIC_AUTO_NEXT_DELAY_MS,
  shouldArmComicAutoNext,
  shouldCancelComicAutoNext,
} from './comicAutoNextLogic';
import { useComicConnection, useComicPageList, useComicWindow } from './useComicBuffer';
import { comicCrossOrigin, comicVariant, variantLabel, type ComicVariant } from './comicClarity';
import { useComicCanvas } from './useComicCanvas';
import { useComicClarity } from './useComicClarity';
import {
  buildComicSpreads,
  clampComicPageIndex,
  DEFAULT_COMIC_READER_PREFS,
  findSpreadIndexForPage,
  getCachedMangaDexChapterPages,
  loadComicPageProgress,
  parseComicChapterManifest,
  resolveComicImageUrlForWeb,
  resolveMangaDexChapterPagesCached,
  resolveRecommendedComicPrefs,
  saveComicPageProgress,
  shouldPreloadNextChapter,
  type ComicCanvasTheme,
  type ComicFitMode,
  type ComicPageRef,
  type ComicReaderPrefs,
  type ComicReadingDirection,
  type ComicReadingMode,
} from './comicManifest';
import type { ComicReaderProps } from './ComicReader';
import {
  IconBack,
  IconBookmark,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClose,
  IconColumns,
  IconDirectionLtr,
  IconDirectionRtl,
  IconMoon,
  IconQuiz,
  IconRefresh,
  IconScrollVertical,
  IconShield,
  IconSinglePage,
  IconSliders,
  IconSun,
  IconToc,
  IconZoomIn,
  IconZoomOut,
} from './ReaderIcons';
import {
  clampComicBrightness,
  clampComicEyeCare,
  COMIC_ATMOSPHERE_PRESETS,
  computeComicDimmerOpacity,
  computeComicEyeCareOpacity,
  FROSTED_GLASS_SHARED_CSS,
  FROSTED_GLASS_THEMES,
  getFloatingIslandGlassCss,
  comicControlTint,
  getFloatingIslandInnerChipBg,
  getFloatingIslandRimColor,
  getWebFrostedSurfaceCss,
  type ComicAtmospherePresetKey,
  type FrostedGlassTokens,
} from './frostedGlass';
import {
  computePillarDragFromY,
  computePillarFillPercent,
  resolveActiveAtmosphereKey,
} from './brightnessPillarLogic';

const COMIC_PREFS_STORAGE_KEY_V1 = 'lumitalk.comic.prefs.v1';
const COMIC_PREFS_STORAGE_KEY = 'lumitalk.comic.prefs.v2';
const COMIC_VISUAL_STORAGE_KEY = 'lumitalk.comic.visual.v2';
const COMIC_CSS_ID = 'lumitalk-comic-reader-css';

interface ComicWebTheme {
  label: string;
  bg: string;
  surface: string;
  ink: string;
  muted: string;
  border: string;
  accent: string;
  glass: FrostedGlassTokens;
}

function buildWebComicTheme(key: ComicCanvasTheme): ComicWebTheme {
  const glass = FROSTED_GLASS_THEMES[key];
  return {
    label: glass.label,
    bg: glass.canvas,
    surface: glass.glassDrawerFallback,
    ink: glass.ink,
    muted: glass.muted,
    border: glass.border,
    accent: glass.accent,
    glass,
  };
}

const CANVAS_THEMES: Record<ComicCanvasTheme, ComicWebTheme> = {
  paper: buildWebComicTheme('paper'),
  gray: buildWebComicTheme('gray'),
  dark: buildWebComicTheme('dark'),
};

function loadComicVisualSettings(): { brightness: number; eyeCare: number } {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { brightness: 100, eyeCare: 0 };
  }
  try {
    const raw = window.localStorage.getItem(COMIC_VISUAL_STORAGE_KEY);
    if (!raw) return { brightness: 100, eyeCare: 0 };
    const parsed = JSON.parse(raw) as { brightness?: number; eyeCare?: number };
    return {
      brightness: clampComicBrightness(parsed.brightness ?? 100),
      eyeCare: clampComicEyeCare(parsed.eyeCare ?? 0),
    };
  } catch {
    return { brightness: 100, eyeCare: 0 };
  }
}

function saveComicVisualSettings(next: { brightness: number; eyeCare: number }): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(COMIC_VISUAL_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function loadComicPrefsForBook(
  bookId: string,
  layoutHint: ReturnType<typeof parseComicChapterManifest> extends infer T
    ? T extends { layoutHint?: infer H }
      ? H
      : undefined
    : undefined,
  isWideScreen: boolean
): ComicReaderPrefs {
  const recommended = resolveRecommendedComicPrefs(layoutHint, isWideScreen);
  const fallback: ComicReaderPrefs = {
    ...DEFAULT_COMIC_READER_PREFS,
    ...recommended,
  };
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    const raw = window.localStorage.getItem(`${COMIC_PREFS_STORAGE_KEY}:${bookId}`);
    const globalRaw = window.localStorage.getItem(COMIC_PREFS_STORAGE_KEY);
    if (raw || globalRaw) {
      const parsedGlobal = globalRaw ? (JSON.parse(globalRaw) as Partial<ComicReaderPrefs>) : {};
      const parsedBook = raw ? (JSON.parse(raw) as Partial<ComicReaderPrefs>) : {};
      return {
        ...fallback,
        canvasTheme: parsedGlobal.canvasTheme ?? fallback.canvasTheme,
        webtoonMaxWidth: parsedGlobal.webtoonMaxWidth ?? fallback.webtoonMaxWidth,
        dataSaver: parsedGlobal.dataSaver ?? fallback.dataSaver,
        autoNextChapter: parsedGlobal.autoNextChapter ?? fallback.autoNextChapter,
        ...parsedBook,
      };
    }
    const legacyBookRaw = window.localStorage.getItem(`${COMIC_PREFS_STORAGE_KEY_V1}:${bookId}`);
    const legacyGlobalRaw = window.localStorage.getItem(COMIC_PREFS_STORAGE_KEY_V1);
    const parsedLegacyGlobal = legacyGlobalRaw
      ? (JSON.parse(legacyGlobalRaw) as Partial<ComicReaderPrefs>)
      : {};
    const parsedLegacyBook = legacyBookRaw
      ? (JSON.parse(legacyBookRaw) as Partial<ComicReaderPrefs>)
      : {};
    return {
      ...fallback,
      webtoonMaxWidth: parsedLegacyGlobal.webtoonMaxWidth ?? fallback.webtoonMaxWidth,
      dataSaver: parsedLegacyGlobal.dataSaver ?? fallback.dataSaver,
      ...parsedLegacyBook,
      canvasTheme: 'paper',
    };
  } catch {
    return fallback;
  }
}

function saveComicPrefsForBook(bookId: string, prefs: ComicReaderPrefs): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      `${COMIC_PREFS_STORAGE_KEY}:${bookId}`,
      JSON.stringify(prefs)
    );
    window.localStorage.setItem(
      COMIC_PREFS_STORAGE_KEY,
      JSON.stringify({
        canvasTheme: prefs.canvasTheme,
        webtoonMaxWidth: prefs.webtoonMaxWidth,
        dataSaver: prefs.dataSaver,
        autoNextChapter: prefs.autoNextChapter ?? true,
      })
    );
  } catch {
    // 忽略隐私模式写入失败
  }
}

const COMIC_READER_CSS = `
.lt-comic-root,
.lt-comic-root *,
.lt-comic-root *::before,
.lt-comic-root *::after {
  box-sizing: border-box;
}
.lt-comic-root {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  user-select: none;
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
}
@keyframes ltComicAutoNextFill {
  from { width: 0%; }
  to { width: 100%; }
}
.lt-comic-stage-scroll {
  flex: 1;
  width: 100%;
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  scroll-behavior: auto;
  -webkit-overflow-scrolling: touch;
}
.lt-comic-webtoon-column {
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0;
  padding: 0 0 88px 0;
}
.lt-comic-webtoon-page {
  position: relative;
  width: 100%;
  line-height: 0;
  font-size: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.lt-comic-webtoon-img {
  display: block;
  width: 100%;
  height: auto;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
}
.lt-comic-paged-stage {
  position: relative;
  flex: 1;
  width: 100%;
  height: 100%;
  overflow: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.lt-comic-spread-frame {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  transform-origin: center center;
}
.lt-comic-paged-img {
  display: block;
  object-fit: contain;
  user-select: none;
  -webkit-user-drag: none;
}
.lt-comic-topbar {
  position: fixed;
  top: calc(10px + env(safe-area-inset-top, 0px));
  left: calc(10px + env(safe-area-inset-left, 0px));
  right: calc(10px + env(safe-area-inset-right, 0px));
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  pointer-events: none;
}
.lt-comic-top-island {
  height: 50px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  overflow: hidden;
  pointer-events: auto;
  transition: transform 0.3s cubic-bezier(0.22, 1.18, 0.36, 1), opacity 0.22s ease, box-shadow 0.22s ease;
}
.lt-comic-topbar.hidden .lt-comic-top-island {
  transform: translate3d(0, -18px, 0) scale(0.95);
  opacity: 0;
  pointer-events: none;
}
.lt-comic-bottombar {
  position: fixed;
  left: calc(10px + env(safe-area-inset-left, 0px));
  right: calc(10px + env(safe-area-inset-right, 0px));
  bottom: calc(10px + env(safe-area-inset-bottom, 0px));
  max-width: 780px;
  margin: 0 auto;
  z-index: 40;
  border-radius: 24px;
  padding: 10px 14px 10px;
  overflow: hidden;
  transition: transform 0.32s cubic-bezier(0.22, 1.14, 0.36, 1), opacity 0.22s ease, box-shadow 0.22s ease;
}
.lt-comic-bottombar.hidden {
  transform: translate3d(0, 26px, 0) scale(0.95);
  opacity: 0;
  pointer-events: none;
}
.lt-comic-bottombar-inner {
  width: 100%;
  margin: 0 auto;
}
.lt-comic-icon-btn {
  border: 0;
  background: transparent;
  color: inherit;
  min-width: 40px;
  min-height: 40px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease, transform 0.18s cubic-bezier(0.22, 1.3, 0.36, 1);
}
.lt-comic-icon-btn:hover {
  background: rgba(128, 128, 128, 0.14);
}
.lt-comic-icon-btn:active {
  transform: scale(0.91);
}
.lt-comic-seg {
  position: relative;
  display: inline-grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  padding: 3px;
  border-radius: 12px;
}
.lt-comic-seg-thumb {
  position: absolute;
  top: 3px;
  bottom: 3px;
  left: 3px;
  border-radius: 9px;
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
}
.lt-comic-seg-btn {
  position: relative;
  z-index: 1;
  border: 0;
  background: transparent;
  color: inherit;
  min-height: 38px;
  padding: 0 12px;
  border-radius: 9px;
  font-size: 12.5px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  cursor: pointer;
  white-space: nowrap;
}
.lt-comic-drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
}
.lt-comic-drawer {
  width: min(370px, 86vw);
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.lt-comic-popover {
  position: fixed;
  right: calc(12px + env(safe-area-inset-right, 0px));
  bottom: calc(136px + env(safe-area-inset-bottom, 0px));
  z-index: 55;
  width: min(376px, calc(100vw - 24px));
  max-height: calc(100% - 156px - env(safe-area-inset-bottom, 0px) - env(safe-area-inset-top, 0px));
  overflow-y: auto;
  overscroll-behavior: contain;
  border-radius: 26px;
  padding: 15px;
  animation: ltComicPopIn 0.28s cubic-bezier(0.22, 1.18, 0.36, 1) backwards;
}
@media (max-height: 540px) {
  .lt-comic-popover {
    bottom: calc(10px + env(safe-area-inset-bottom, 0px));
    max-height: calc(100% - 20px - env(safe-area-inset-bottom, 0px) - env(safe-area-inset-top, 0px));
  }
}
.lt-comic-vpillar {
  position: relative;
  width: 64px;
  height: 164px;
  border-radius: 20px;
  overflow: hidden;
  cursor: ns-resize;
  touch-action: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  padding: 10px 6px;
  user-select: none;
  transition: transform 240ms cubic-bezier(0.22, 1.24, 0.36, 1), border-color 180ms ease, box-shadow 180ms ease;
}
.lt-comic-vpillar.dragging {
  transition: border-color 140ms ease, box-shadow 140ms ease;
}
.lt-comic-vpillar-fill {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  border-top-left-radius: 12px;
  border-top-right-radius: 12px;
  pointer-events: none;
  transition: height 280ms cubic-bezier(0.22, 1.16, 0.36, 1);
}
.lt-comic-vpillar.dragging .lt-comic-vpillar-fill {
  transition: none;
}
.lt-comic-tap {
  transition: transform 170ms cubic-bezier(0.22, 1.3, 0.36, 1), background-color 160ms ease, border-color 160ms ease;
}
.lt-comic-tap:active {
  transform: scale(0.94);
}
@keyframes ltComicPopIn {
  from { opacity: 0; transform: translate3d(0, 14px, 0) scale(0.95); }
  to { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@media (prefers-reduced-motion: reduce) {
  .lt-comic-top-island, .lt-comic-bottombar, .lt-comic-icon-btn, .lt-comic-popover, .lt-comic-vpillar, .lt-comic-vpillar-fill, .lt-comic-tap {
    transition: none !important;
    animation: none !important;
  }
}
.lt-comic-page-badge {
  position: fixed;
  right: 14px;
  bottom: 14px;
  z-index: 30;
  min-height: 44px;
  padding: 8px 14px;
  border-radius: 999px;
  font-size: 12px;
  line-height: 1.3;
  font-weight: 600;
  letter-spacing: 0.2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  white-space: nowrap;
}
.lt-comic-alt-caption {
  max-width: 680px;
  margin: 10px auto 18px;
  padding: 8px 14px;
  border-radius: 12px;
  font-size: 12.5px;
  line-height: 1.6;
  text-align: center;
}
.lt-comic-end-card {
  width: calc(100% - 24px);
  max-width: 560px;
  margin: 28px auto 12px;
  padding: 20px;
  border-radius: 18px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  overflow: hidden;
}
.lt-comic-paged-end-bar {
  position: fixed;
  left: 50%;
  z-index: 36;
  transform: translateX(-50%);
  width: min(640px, calc(100vw - 24px));
  padding: 10px 14px;
  border-radius: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  flex-wrap: wrap;
  cursor: default;
  overflow: hidden;
  transition: bottom 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}
${FROSTED_GLASS_SHARED_CSS}
`;

function ensureComicStyleTag(): void {
  if (typeof document === 'undefined') return;
  let tag = document.getElementById(COMIC_CSS_ID) as HTMLStyleElement | null;
  if (!tag) {
    tag = document.createElement('style');
    tag.id = COMIC_CSS_ID;
    document.head.appendChild(tag);
  }
  tag.textContent = COMIC_READER_CSS;
}

interface ComicSmartImageProps {
  page: ComicPageRef;
  clarity: boolean;
  zoom?: number;
  assetBookId?: string;
  className?: string;
  style?: React.CSSProperties;
  alt: string;
  slotKey?: string;
  current?: boolean;
  onSettled?: (key: string, width?: number, height?: number) => void;
  onMeasure?: (index: number, width: number, height: number, quality: ComicVariant) => void;
}

function ComicSmartImage({
  page,
  clarity,
  zoom,
  assetBookId,
  className,
  style,
  alt,
  onMeasure,
  slotKey,
  current = true,
  onSettled,
}: ComicSmartImageProps) {
  const [stage, setStage] = useState<'primary' | 'proxy' | 'fallback' | 'failed'>('primary');
  const [retry, setRetry] = useState(0);
  const assetUrl = useComicAsset(assetBookId, page.assetKey, retry);

  const primarySrc = useMemo(() => {
    if (page.assetKey) return assetUrl ?? '';
    return resolveComicImageUrlForWeb(page.src);
  }, [assetUrl, page.assetKey, page.src]);

  useEffect(() => {
    if (assetUrl === null) setStage('failed');
    if (slotKey && (stage === 'failed' || assetUrl === null)) onSettled?.(slotKey);
  }, [assetUrl, stage, slotKey, onSettled]);

  const effectiveSrc = useMemo(() => {
    if (stage === 'primary') return primarySrc;
    if (stage === 'proxy' && page.src) {
      return resolveComicImageUrlForWeb(page.src, { forceProxy: true });
    }
    if (stage === 'fallback' && page.fallbackSrc) {
      return resolveComicImageUrlForWeb(page.fallbackSrc, { forceProxy: true });
    }
    return '';
  }, [page.fallbackSrc, page.src, primarySrc, stage]);
  const imageRef = useRef<HTMLImageElement>(null);
  useComicCanvas(imageRef, effectiveSrc, current && clarity, zoom, page.mimeType);

  if (!effectiveSrc && stage !== 'failed') {
    return (
      <div
        style={{
          width: '100%',
          minHeight: className === 'lt-comic-webtoon-img' ? (style?.aspectRatio ? 0 : 560) : 280,
          aspectRatio: style?.aspectRatio,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#9CA3AF',
          fontSize: 13,
        }}
      >
        正在准备第 {page.index + 1} 页…
      </div>
    );
  }

  if (stage === 'failed') {
    return (
      <div
        style={{
          width: '100%',
          minHeight: 240,
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 10,
          color: '#9CA3AF',
          fontSize: 13,
          border: '1px dashed rgba(156,163,175,0.3)',
          borderRadius: 12,
          margin: '8px 0',
        }}
      >
        <span>第 {page.index + 1} 页图片加载失败</span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setStage('primary');
            setRetry((value) => value + 1);
          }}
          style={{
            border: '1px solid rgba(255,255,255,0.18)',
            background: 'rgba(255,255,255,0.08)',
            color: 'inherit',
            borderRadius: 999,
            padding: '5px 14px',
            fontSize: 12,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <IconRefresh size={13} /> 重新加载
        </button>
      </div>
    );
  }

  return (
    <img
      ref={imageRef}
      crossOrigin={comicCrossOrigin(effectiveSrc)}
      src={effectiveSrc}
      alt={alt}
      loading="eager"
      fetchPriority={current ? 'high' : 'low'}
      decoding="async"
      referrerPolicy="no-referrer"
      className={className}
      style={style}
      onLoad={(e) => {
        const img = e.currentTarget;
        if (!current) void img.decode?.().catch(() => {});
        if (slotKey) onSettled?.(slotKey, img.naturalWidth, img.naturalHeight);
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          onMeasure?.(page.index, img.naturalWidth, img.naturalHeight, comicVariant(page, stage === 'fallback'));
        }
      }}
      onError={() => {
        if (stage === 'primary' && page.src && !page.assetKey) {
          const proxied = resolveComicImageUrlForWeb(page.src, { forceProxy: true });
          if (proxied && proxied !== primarySrc) {
            setStage('proxy');
            return;
          }
        }
        if ((stage === 'primary' || stage === 'proxy') && page.fallbackSrc) {
          setStage('fallback');
          return;
        }
        setStage('failed');
      }}
    />
  );
}

interface WebtoonWindowedPageProps {
  page: ComicPageRef;
  clarity: boolean;
  index: number;
  slotKey?: string;
  current: boolean;
  onSettled: NonNullable<ComicSmartImageProps['onSettled']>;
  registerNode: (index: number, el: HTMLDivElement | null) => void;
  assetBookId?: string;
  alt: string;
  caption?: string;
  captionStyle: React.CSSProperties;
  onMeasure?: ComicSmartImageProps['onMeasure'];
}

/** 只更新窗口边缘的图片。远处的节点只承担布局和直接跳页定位。 */
const WebtoonWindowedPage = React.memo(function WebtoonWindowedPage({
  page,
  clarity,
  index,
  slotKey,
  current,
  onSettled,
  registerNode,
  assetBookId,
  alt,
  caption,
  captionStyle,
  onMeasure,
}: WebtoonWindowedPageProps) {
  const register = useCallback((el: HTMLDivElement | null) => registerNode(index, el), [index, registerNode]);
  const placeholderStyle: React.CSSProperties = page.width && page.height
    ? { aspectRatio: `${page.width} / ${page.height}`, width: '100%' }
    : { minHeight: 560, width: '100%' };

  return (
    <div
      ref={register}
      data-page={index}
      className="lt-comic-webtoon-page"
    >
      {slotKey ? (
        <ComicSmartImage
          page={page}
          clarity={clarity}
          slotKey={slotKey}
          onSettled={onSettled}
          assetBookId={assetBookId}
          current={current}
          className="lt-comic-webtoon-img"
          style={
            page.width && page.height
              ? { aspectRatio: `${page.width} / ${page.height}` }
              : undefined
          }
          alt={alt}
          onMeasure={onMeasure}
        />
      ) : (
        <div
          aria-hidden="true"
          style={{
            ...placeholderStyle,
            background: 'rgba(128,128,128,0.06)',
          }}
        />
      )}
      {caption ? (
        <div className="lt-comic-alt-caption" style={captionStyle}>
          {caption}
        </div>
      ) : null}
    </div>
  );
});

const COMIC_WEB_PILLAR_TICKS = [20, 40, 60, 80] as const;

function ComicWebVerticalPillar({
  kind,
  label,
  value,
  min,
  max,
  glass,
  accentColor,
  fillBg,
  meniscusColor,
  trackBg,
  rimColor,
  onChange,
}: {
  kind: 'brightness' | 'eyecare';
  label: string;
  value: number;
  min: number;
  max: number;
  glass: FrostedGlassTokens;
  accentColor: string;
  fillBg: string;
  meniscusColor: string;
  trackBg: string;
  rimColor: string;
  onChange: (next: number) => void;
}): React.JSX.Element {
  const [dragState, setDragState] = useState<{ active: boolean; rubberY: number; stretch: number }>({
    active: false,
    rubberY: 0,
    stretch: 0,
  });
  const pct = computePillarFillPercent(value, min, max);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture issues
    }
    const applyAt = (clientY: number) => {
      const rect = target.getBoundingClientRect();
      const res = computePillarDragFromY(clientY - rect.top, rect.height, min, max);
      setDragState({ active: true, rubberY: res.rubberBandY, stretch: res.stretchRatio });
      onChange(res.value);
    };
    applyAt(e.clientY);
    const onMove = (ev: PointerEvent) => applyAt(ev.clientY);
    const onUp = () => {
      setDragState({ active: false, rubberY: 0, stretch: 0 });
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const scaleX = dragState.active ? Math.max(0.99, 1.045 - dragState.stretch * 0.55) : 1;
  const scaleY = dragState.active ? 1.015 + dragState.stretch : 1;
  const sunDeg = Math.round((pct / 100) * 90);
  const iconScale = Number((0.9 + (pct / 100) * 0.22).toFixed(3));

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={kind === 'brightness' ? '画面亮度' : '暖黄滤蓝光'}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      className={`lt-comic-vpillar${dragState.active ? ' dragging' : ''}`}
      data-pillar-ctrl="1"
      onPointerDown={handlePointerDown}
      onKeyDown={(e) => {
        const step = kind === 'brightness' ? 5 : 3;
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
          e.preventDefault();
          onChange(Math.min(max, value + step));
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
          e.preventDefault();
          onChange(Math.max(min, value - step));
        }
      }}
      style={{
        background: trackBg,
        border: `1px solid ${dragState.active ? accentColor : rimColor}`,
        transform: `translate3d(0, ${dragState.rubberY}px, 0) scaleX(${scaleX}) scaleY(${scaleY})`,
        boxShadow: dragState.active
          ? `0 0 0 3px ${kind === 'brightness' ? 'rgba(27, 118, 85, 0.18)' : 'rgba(217, 136, 44, 0.22)'}, inset 0 1px 0 ${rimColor}`
          : `inset 0 1px 2px rgba(0, 0, 0, ${glass.isDark ? '0.26' : '0.05'})`,
      }}
    >
      {COMIC_WEB_PILLAR_TICKS.map((lvl) => (
        <span
          key={lvl}
          aria-hidden="true"
          style={{
            position: 'absolute',
            right: 6,
            bottom: `${lvl}%`,
            width: 5,
            height: 1.5,
            borderRadius: 1,
            background: glass.isDark ? 'rgba(255,255,255,0.16)' : 'rgba(20,40,32,0.12)',
            zIndex: 1,
            pointerEvents: 'none',
          }}
        />
      ))}
      <div
        className="lt-comic-vpillar-fill"
        style={{
          height: `${value > min || kind === 'brightness' ? pct : 0}%`,
          background: fillBg,
          opacity: value > min || kind === 'brightness' ? 1 : 0,
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: 2,
            background: meniscusColor,
            opacity: dragState.active ? 0.98 : 0.78,
          }}
        />
      </div>
      <span
        style={{
          position: 'relative',
          zIndex: 2,
          fontSize: 12,
          fontWeight: 700,
          fontVariantNumeric: 'tabular-nums',
          color: kind === 'eyecare' ? (value > 0 ? accentColor : glass.muted) : glass.ink,
          pointerEvents: 'none',
        }}
      >
        {value}%
      </span>
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 3,
          color: accentColor,
          pointerEvents: 'none',
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            transform:
              kind === 'brightness'
                ? `rotate(${sunDeg}deg) scale(${iconScale})`
                : `scale(${iconScale})`,
            transition: dragState.active ? 'none' : 'transform 220ms cubic-bezier(0.22, 1.2, 0.36, 1)',
          }}
        >
          {kind === 'brightness' ? <IconSun size={16} /> : <IconShield size={16} />}
        </span>
        <span style={{ fontSize: 12, fontWeight: 700 }}>{label}</span>
      </div>
    </div>
  );
}

function ComicDirectory(props: ComicDirectoryProps & { title: string; drawerStyle: React.CSSProperties }) {
  const { glass, activeCard, onNavigateSection, onClose, onOpenQuiz, completedCardIds, bookmarkedCardIds } = props;
  const { rows, focusIndex, query, setQuery, marked, setMarked, searchable, empty,
    locateCurrent, locate, filterKey } = useComicDirectory(props);
  const closeButton = useRef<HTMLButtonElement>(null);
  const chip: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 20,
    border: '1px solid ' + glass.border, background: glass.cardBg, color: glass.ink, minHeight: 40,
    padding: '0 11px', cursor: 'pointer', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap',
  };
  const accent = { color: glass.accentBright, background: glass.accentSoft, borderColor: glass.accentBorder };
  useLayoutEffect(() => { closeButton.current?.focus({ preventScroll: true }); }, []);
  return (
    <div className="lt-comic-drawer-backdrop" style={{ background: glass.backdrop }} onClick={onClose}>
      <aside className="lt-comic-drawer lt-frosted-grain" role="dialog" aria-modal="true" aria-label="漫画目录"
        style={props.drawerStyle} onClick={e => e.stopPropagation()} onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (query) setQuery('');
            else onClose();
          } else if (e.key === 'Tab') {
            const controls = e.currentTarget.querySelectorAll<HTMLElement>('button, input');
            const first = controls[0];
            const last = controls[controls.length - 1];
            if (e.shiftKey && e.target === first) { e.preventDefault(); last?.focus(); }
            if (!e.shiftKey && e.target === last) { e.preventDefault(); first?.focus(); }
          }
        }}>
        <div style={{ padding:'14px 12px 10px', borderBottom:'1px solid ' + glass.border }}>
          <div style={{ display:'flex', alignItems:'center', gap:8 }}>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ color:glass.ink, fontSize:15, fontWeight:700, overflow:'hidden', textOverflow:'ellipsis',
                whiteSpace:'nowrap' }} title={props.title}>{props.title}</div>
              <div style={{ fontSize:12, color:glass.muted, marginTop:4 }} aria-live="polite">
                {filterKey ? '找到 ' + rows.length + ' 项' : '共 ' + rows.length + ' 话 / 卷'}
              </div>
            </div>
            <button type="button" onClick={() => { onClose(); onOpenQuiz(); }} style={{ ...chip, ...accent }}>
              <IconQuiz size={16} />看图练习
            </button>
            <button type="button" className="lt-comic-icon-btn" ref={closeButton} aria-label="关闭目录"
              onClick={onClose} style={chip}><IconClose size={16} /></button>
          </div>
          {searchable && (
            <div style={{ display:'flex', alignItems:'center', marginTop:12, gap:6 }}>
              <input type="search" placeholder="话数或标题" value={query} maxLength={100} autoComplete="off"
                aria-label="搜索漫画章节" onChange={e => setQuery(e.target.value)}
                style={{ ...chip, display:'block', minWidth:0, flex:1, width:0, cursor:'text', fontWeight:400 }} />
              <button type="button" onClick={() => setMarked(v => !v)} aria-pressed={marked}
                aria-label="仅看书签" title="仅看书签" style={{ ...chip, ...(marked ? accent : {}) }}>
                <IconBookmark size={15} filled={marked} />
              </button>
              <button type="button" style={chip} onClick={locateCurrent} aria-label="定位当前章节">当前</button>
            </div>
          )}
        </div>
        <div className="lt-wr-scroll" style={{ flex:1, minHeight:0, overflowY:'auto', padding:10, overscrollBehavior:'contain' }}>
          {rows.length === 0 ? <p style={{ textAlign:'center', color:glass.muted, fontSize:14 }}>{empty}</p> : (
            <ReaderWindow rows={rows} rowHeight={50} label="漫画章节" locate={locate} query={filterKey}
              focusIndex={focusIndex} open keyOf={s => s.card.id} render={sec => {
                const id = sec.card.id;
                const active = id === activeCard.id;
                const label = comicDirectoryLabel(sec);
                return (
                  <button type="button" aria-current={active ? 'true' : undefined} title={label}
                    onClick={() => { onClose(); if (!active) onNavigateSection(sec); }}
                    style={{ ...chip, ...(active ? accent : {}), width:'100%', height:44, borderRadius:12,
                      fontWeight:active ? 700 : 500, justifyContent:'space-between', gap:8 }}>
                    <span style={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{label}</span>
                    <span style={{ display:'inline-flex', alignItems:'center', gap:5, flexShrink:0,
                      color:active ? glass.accentBright : glass.muted }}>
                      {bookmarkedCardIds.has(id) ? <span role="img" aria-label="书签"><IconBookmark size={13} filled /></span> : null}
                      {completedCardIds.has(id) ? <span role="img" aria-label="已读"><IconCheck size={14} /></span> : null}
                      {active ? <IconChevronDown size={13} /> : null}
                    </span>
                  </button>
                );
              }} />
          )}
        </div>
      </aside>
    </div>
  );
}

export function ComicReader({
  book,
  flatSections,
  activeCard,
  activeGlobalIndex,
  bookmarkedCardIds,
  completedCardIds,
  initialTocOpen,
  onBack,
  onOpenQuiz,
  onNavigateSection,
  onToggleBookmark,
  onMarkSectionRead,
  onShowToast,
}: ComicReaderProps) {
  useEffect(() => {
    ensureComicStyleTag();
  }, []);

  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () =>
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isWideScreen = viewport.w >= 900;

  const manifest = useMemo(
    () => parseComicChapterManifest(activeCard.rawSourceText),
    [activeCard.rawSourceText]
  );

  const [prefs, setPrefs] = useState<ComicReaderPrefs>(() =>
    loadComicPrefsForBook(book.id, manifest?.layoutHint, isWideScreen)
  );
  const [visualState, setVisualState] = useState(() => loadComicVisualSettings());
  const [chromeVisible, setChromeVisible] = useState(true);
  const [tocOpen, setTocOpen] = useState(Boolean(initialTocOpen));
  const tocButton = useRef<HTMLButtonElement>(null);
  const closeToc = useCallback(() => {
    setTocOpen(false);
    tocButton.current?.focus({ preventScroll:true });
  }, []);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const updateVisual = useCallback(
    (patch: Partial<{ brightness: number; eyeCare: number }>) => {
      setVisualState((prev) => {
        const next = {
          brightness:
            patch.brightness !== undefined
              ? clampComicBrightness(patch.brightness)
              : prev.brightness,
          eyeCare:
            patch.eyeCare !== undefined ? clampComicEyeCare(patch.eyeCare) : prev.eyeCare,
        };
        saveComicVisualSettings(next);
        return next;
      });
    },
    []
  );

  const [measuredDims, setMeasuredDims] = useState<
    Record<number, { width: number; height: number; displayedQuality: ComicVariant }>
  >({});
  const [clarity, toggleClarity] = useComicClarity();
  const connection = useComicConnection(prefs.dataSaver);
  const [loadingChapter, setLoadingChapter] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const progressKey = JSON.stringify([book.id, activeCard.id]);
  const chapterKey = progressKey + ':' + prefs.dataSaver + ':' + reloadNonce;
  const { pages, setPages } = useComicPageList(chapterKey);

  const [currentPageIdx, setCurrentPageIdx] = useState(0);
  const [zoomScale, setZoomScale] = useState(1);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageNodeRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const wheelCooldownRef = useRef(0);
  const webtoonTouchY = useRef<number | null>(null);
  const currentPageIdxRef = useRef(0);
  const restoredChapterIdRef = useRef<string | null>(null);
  const lastReloadNonceRef = useRef(reloadNonce);
  const pendingWebtoonScrollPageRef = useRef<number | null>(null);
  const isProgrammaticScrollRef = useRef(false);
  const programmaticScrollTimerRef = useRef<number | null>(null);
  const saveProgressTimerRef = useRef<number | null>(null);
  const pendingProgressSaveRef = useRef<{
    bookId: string;
    cardId: string;
    pageIndex: number;
    totalPages: number;
  } | null>(null);
  const preloadedNextKeysRef = useRef<Set<string>>(new Set());

  currentPageIdxRef.current = currentPageIdx;

  const flushPendingProgressSave = useCallback(() => {
    if (saveProgressTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(saveProgressTimerRef.current);
      saveProgressTimerRef.current = null;
    }
    const pending = pendingProgressSaveRef.current;
    pendingProgressSaveRef.current = null;
    if (pending && pending.totalPages > 0) {
      saveComicPageProgress(
        pending.bookId,
        pending.cardId,
        pending.pageIndex,
        pending.totalPages
      );
    }
  }, []);

  useEffect(() => {
    // 浏览器可能直接冻结页面，不保证执行卸载回调或尚未触发的 150ms 定时器。
    const saveWhenHidden = () => {
      if (document.visibilityState === 'hidden') flushPendingProgressSave();
    };
    document.addEventListener('visibilitychange', saveWhenHidden);
    window.addEventListener('pagehide', flushPendingProgressSave);
    return () => {
      document.removeEventListener('visibilitychange', saveWhenHidden);
      window.removeEventListener('pagehide', flushPendingProgressSave);
      flushPendingProgressSave();
      if (programmaticScrollTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(programmaticScrollTimerRef.current);
        programmaticScrollTimerRef.current = null;
      }
    };
  }, [flushPendingProgressSave]);

  const theme = CANVAS_THEMES[prefs.canvasTheme] ?? CANVAS_THEMES.dark;
  const isBookmarked = bookmarkedCardIds.has(activeCard.id);
  const isCompleted = completedCardIds.has(activeCard.id);
  const hasPrevChapter = activeGlobalIndex > 0;
  const hasNextChapter = activeGlobalIndex < flatSections.length - 1;
  const prevSection = hasPrevChapter ? flatSections[activeGlobalIndex - 1] ?? null : null;
  const nextSection = hasNextChapter ? flatSections[activeGlobalIndex + 1] ?? null : null;
  const nextChapterTitle = nextSection
    ? nextSection.card.chapterTitle?.trim() ||
      nextSection.card.title ||
      `第 ${activeGlobalIndex + 2} 话`
    : '';

  const updatePrefs = useCallback(
    (patch: Partial<ComicReaderPrefs>) => {
      setPrefs((prev) => {
        const next = { ...prev, ...patch };
        saveComicPrefsForBook(book.id, next);
        return next;
      });
    },
    [book.id]
  );

  // 卸载时释放本地 CBZ 创建的 ObjectURL
  useEffect(() => {
    const assetBookId = manifest?.assetBookId;
    return () => {
      if (assetBookId) {
        revokeComicAssetUrlsForBook(assetBookId);
      }
    };
  }, [manifest?.assetBookId]);

  // 加载当前章节图片列表（本地 CBZ / 远程直链 / MangaDex at-home 动态拉取 + 缓存复用 + 断页续读）
  useLayoutEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    // 加载失败或被取消的章节还没有恢复页码，重试时仍要读该话的记录。
    const isSameChapter = restoredChapterIdRef.current === progressKey;
    const isManualReload = reloadNonce !== lastReloadNonceRef.current;
    lastReloadNonceRef.current = reloadNonce;

    let desiredPage = currentPageIdxRef.current;
    if (!isSameChapter) {
      flushPendingProgressSave();
      pendingWebtoonScrollPageRef.current = null;
      restoredChapterIdRef.current = null;
      const saved = loadComicPageProgress(book.id, activeCard.id);
      desiredPage = saved?.pageIndex ?? 0;
      setZoomScale(1);
      setMeasuredDims({});
      if (desiredPage === 0 && scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
    }
    setLoadError(null);

    const applyLoadedPages = (loadedPages: ComicPageRef[]) => {
      const targetIdx = clampComicPageIndex(desiredPage, loadedPages.length);
      setPages(loadedPages);
      setCurrentPageIdx(targetIdx);
      currentPageIdxRef.current = targetIdx;
      restoredChapterIdRef.current = progressKey;
      pendingWebtoonScrollPageRef.current = targetIdx > 0 ? targetIdx : null;
    };

    async function loadCurrentChapter() {
      if (!manifest) {
        setPages([]);
        setLoadingChapter(false);
        setLoadError('当前章节缺少有效的漫画清单。');
        return;
      }

      if (manifest.pages.length > 0) {
        setLoadingChapter(false);
        applyLoadedPages(manifest.pages);
        return;
      }

      if (manifest.remoteResolver?.provider === 'mangadex') {
        const chapterId = manifest.remoteResolver.chapterId;
        if (!isManualReload) {
          const cached = getCachedMangaDexChapterPages(chapterId, prefs.dataSaver);
          if (cached && cached.length > 0) {
            setLoadingChapter(false);
            applyLoadedPages(cached);
            return;
          }
        }
        setLoadingChapter(true);
        setPages([]);
        try {
          const remotePages = await resolveMangaDexChapterPagesCached({
            chapterId,
            dataSaver: prefs.dataSaver,
            forceRefresh: isManualReload,
            signal: controller.signal,
            resolver: ({ chapterId: targetId, dataSaver }) =>
              resolveMangaDexChapterPages({
                chapterId: targetId,
                dataSaver,
              }),
          });
          if (!cancelled) {
            applyLoadedPages(remotePages);
          }
        } catch (err) {
          if (
            !cancelled &&
            !(err instanceof Error && err.name === 'AbortError')
          ) {
            setLoadError(
              err instanceof Error
                ? err.message
                : '获取 MangaDex 章节图片节点失败，请点击重试。'
            );
          }
        } finally {
          if (!cancelled) setLoadingChapter(false);
        }
      }
    }

    void loadCurrentChapter();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeCard.id, book.id, flushPendingProgressSave, manifest, prefs.dataSaver, reloadNonce, progressKey, setPages]);

  const enrichedPages = useMemo<ComicPageRef[]>(() => {
    return pages.map((p, idx) => {
      const dim = measuredDims[idx];
      if (!dim) return p;
      return { ...p, ...dim };
    });
  }, [measuredDims, pages]);

  const effectiveMode: ComicReadingMode =
    prefs.mode === 'spread' && !isWideScreen ? 'single' : prefs.mode;

  const prevEffectiveModeRef = useRef<ComicReadingMode>(effectiveMode);

  // 从翻页/双页切回条漫时同步定位到当前页
  useEffect(() => {
    const prevMode = prevEffectiveModeRef.current;
    prevEffectiveModeRef.current = effectiveMode;
    if (prevMode !== 'webtoon' && effectiveMode === 'webtoon' && currentPageIdxRef.current > 0) {
      pendingWebtoonScrollPageRef.current = currentPageIdxRef.current;
    }
  }, [effectiveMode]);

  // 条漫模式下恢复断页阅读位置
  useEffect(() => {
    if (effectiveMode !== 'webtoon' || loadingChapter || pages.length === 0) return;
    if (pendingWebtoonScrollPageRef.current === null) return;
    if (typeof window === 'undefined') return;
    const targetIdx = clampComicPageIndex(pendingWebtoonScrollPageRef.current, pages.length);
    let rafId = window.requestAnimationFrame(() => {
      const node = pageNodeRefs.current.get(targetIdx);
      if (!node) return;
      isProgrammaticScrollRef.current = true;
      node.scrollIntoView({ behavior: 'auto', block: 'start' });
      pendingWebtoonScrollPageRef.current = null;
      if (programmaticScrollTimerRef.current !== null) {
        window.clearTimeout(programmaticScrollTimerRef.current);
      }
      programmaticScrollTimerRef.current = window.setTimeout(() => {
        isProgrammaticScrollRef.current = false;
        programmaticScrollTimerRef.current = null;
      }, 160);
    });
    return () => {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    };
  }, [chapterKey, effectiveMode, loadingChapter, pages.length]);

  // 持久化当前章节页码进度（翻页即时保存，条漫滚动 150ms 防抖保存）
  useEffect(() => {
    if (
      loadingChapter ||
      pages.length === 0 ||
      restoredChapterIdRef.current !== progressKey
    ) {
      return;
    }
    pendingProgressSaveRef.current = {
      bookId: book.id,
      cardId: activeCard.id,
      pageIndex: clampComicPageIndex(currentPageIdx, pages.length),
      totalPages: pages.length,
    };
    if (effectiveMode !== 'webtoon' || typeof window === 'undefined') {
      flushPendingProgressSave();
      return;
    }
    if (saveProgressTimerRef.current !== null) {
      window.clearTimeout(saveProgressTimerRef.current);
    }
    saveProgressTimerRef.current = window.setTimeout(() => {
      flushPendingProgressSave();
    }, 150);
  }, [
    activeCard.id,
    book.id,
    currentPageIdx,
    effectiveMode,
    flushPendingProgressSave,
    loadingChapter,
    pages.length,
    progressKey,
  ]);

  // 阅读到 >= 70%（或最后 3 页）时静默预解析下一话 MangaDex 节点并预热前 2 页图片
  const shouldPreloadNext = Boolean(
    connection === 'normal' && nextSection &&
      !loadingChapter &&
      !loadError &&
      pages.length > 0 &&
      shouldPreloadNextChapter(currentPageIdx, pages.length)
  );

  useEffect(() => {
    if (!shouldPreloadNext || !nextSection) return;
    const nextManifest = parseComicChapterManifest(nextSection.card.rawSourceText);
    if (!nextManifest) return;
    const preloadKey = `${nextSection.card.id}::${prefs.dataSaver ? 'saver' : 'data'}`;
    if (preloadedNextKeysRef.current.has(preloadKey)) return;
    preloadedNextKeysRef.current.add(preloadKey);

    let cancelled = false;
    const warmImages: HTMLImageElement[] = [];

    const warmFirstTwoPages = (targetPages: readonly ComicPageRef[]) => {
      if (cancelled || typeof Image === 'undefined') return;
      for (const page of targetPages.slice(0, 2)) {
        if (page.assetKey || !page.src) continue;
        const url = resolveComicImageUrlForWeb(page.src);
        if (!url) continue;
        try {
          const img = new Image();
          const cors = comicCrossOrigin(url);
          if (cors) img.crossOrigin = cors;
          img.referrerPolicy = 'no-referrer';
          img.decoding = 'async';
          img.onload = () => {
            // 静默预热完成
          };
          img.onerror = () => {
            // 预热失败不影响当前阅读
          };
          img.src = url;
          warmImages.push(img);
        } catch {
          // 忽略异常环境 Image 构造失败
        }
      }
    };

    if (nextManifest.pages.length > 0) {
      warmFirstTwoPages(nextManifest.pages);
    } else if (nextManifest.remoteResolver?.provider === 'mangadex') {
      void resolveMangaDexChapterPagesCached({
        chapterId: nextManifest.remoteResolver.chapterId,
        dataSaver: prefs.dataSaver,
        resolver: ({ chapterId, dataSaver }) =>
          resolveMangaDexChapterPages({ chapterId, dataSaver }),
      })
        .then((nextPages) => {
          if (!cancelled) {
            warmFirstTwoPages(nextPages);
          }
        })
        .catch(() => {
          preloadedNextKeysRef.current.delete(preloadKey);
        });
    }

    return () => {
      cancelled = true;
      for (const img of warmImages) {
        img.onload = null;
        img.onerror = null;
      }
    };
  }, [nextSection, prefs.dataSaver, shouldPreloadNext]);

  const spreads = useMemo(
    () =>
      buildComicSpreads(enrichedPages, {
        mode: effectiveMode,
        direction: prefs.direction,
        coverAlone: prefs.coverAlone,
      }),
    [effectiveMode, enrichedPages, prefs.coverAlone, prefs.direction]
  );

  const activeSpreadIdx = useMemo(
    () => findSpreadIndexForPage(spreads, currentPageIdx),
    [currentPageIdx, spreads]
  );

  const activeSpread = spreads[activeSpreadIdx] ?? null;
  const registerNode = useCallback((index: number, el: HTMLDivElement | null) => {
    if (el) pageNodeRefs.current.set(index, el);
    else pageNodeRefs.current.delete(index);
  }, []);
  const captionStyle = useMemo<React.CSSProperties>(() => ({
    backgroundColor: theme.surface, border: '1px solid ' + theme.border, color: theme.muted,
  }), [theme.surface, theme.border, theme.muted]);
  const [inView, setInView] = useState<number[]>([]);
  const strip = effectiveMode === 'webtoon';
  useEffect(() => {
    if (!strip || loadingChapter || !scrollContainerRef.current || typeof IntersectionObserver !== 'function') return;
    // 一章共用一个观察器。可见页全部保留，屏幕外的解码与资产读取都由同一窗口限流。
    const visible = new Set<number>();
    const observer = new IntersectionObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const index = Number((entry.target as HTMLElement).dataset.page);
        if (visible.has(index) === entry.isIntersecting) continue;
        if (entry.isIntersecting) visible.add(index);
        else visible.delete(index);
        changed = true;
      }
      if (changed) setInView([...visible].sort((a, b) => a - b));
    }, { root: scrollContainerRef.current });
    pageNodeRefs.current.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [chapterKey, loadingChapter, strip, pages.length]);
  const displayIndices = useMemo(() => strip
    ? (inView.includes(currentPageIdx) ? inView : [currentPageIdx])
    : activeSpread?.displayOrderIndices ?? [], [strip, inView, currentPageIdx, activeSpread]);
  const { slots: pagedSlots, onSettled } = useComicWindow({
    chapterKey: chapterKey + (strip ? ':strip' : ':page'),
    total: enrichedPages.length, displayIndices, strip, connection,
  });
  const stripSlots = useMemo(() => new Map(pagedSlots.map((slot) => [slot.index, slot])), [pagedSlots]);

  const handleMeasurePage = useCallback(
    (index: number, width: number, height: number, displayedQuality: ComicVariant) => {
      setMeasuredDims((prev) => {
        const cur = prev[index];
        if (cur && cur.width === width && cur.height === height && cur.displayedQuality === displayedQuality) return prev;
        return { ...prev, [index]: { width, height, displayedQuality } };
      });
    },
    []
  );

  const jumpToPage = useCallback(
    (targetPage: number) => {
      if (enrichedPages.length === 0) return;
      const clamped = Math.max(0, Math.min(enrichedPages.length - 1, targetPage));
      setCurrentPageIdx(clamped);
      if (effectiveMode === 'webtoon') {
        const node = pageNodeRefs.current.get(clamped);
        if (node) {
          node.scrollIntoView({ behavior: 'auto', block: 'start' });
        }
      }
    },
    [effectiveMode, enrichedPages.length]
  );

  const goNextSpread = useCallback(() => {
    if (effectiveMode === 'webtoon') {
      const scroller = scrollContainerRef.current;
      if (scroller) {
        scroller.scrollBy({ top: Math.round(viewport.h * 0.82), behavior: 'smooth' });
      }
      return;
    }
    if (activeSpreadIdx < spreads.length - 1) {
      const nextSpread = spreads[activeSpreadIdx + 1]!;
      setCurrentPageIdx(nextSpread.pageIndices[0] ?? 0);
      setZoomScale(1);
    } else if (hasNextChapter) {
      onMarkSectionRead();
      onNavigateSection(flatSections[activeGlobalIndex + 1]!, { markPreviousRead: true });
    } else {
      onShowToast?.('已经是最后一页了', 'info');
    }
  }, [
    activeGlobalIndex,
    activeSpreadIdx,
    effectiveMode,
    flatSections,
    hasNextChapter,
    onMarkSectionRead,
    onNavigateSection,
    onShowToast,
    spreads,
    viewport.h,
  ]);

  const goPrevSpread = useCallback(() => {
    if (effectiveMode === 'webtoon') {
      const scroller = scrollContainerRef.current;
      if (scroller) {
        scroller.scrollBy({ top: -Math.round(viewport.h * 0.82), behavior: 'smooth' });
      }
      return;
    }
    if (activeSpreadIdx > 0) {
      const prevSpread = spreads[activeSpreadIdx - 1]!;
      setCurrentPageIdx(prevSpread.pageIndices[0] ?? 0);
      setZoomScale(1);
    } else if (hasPrevChapter) {
      onNavigateSection(flatSections[activeGlobalIndex - 1]!);
    } else {
      onShowToast?.('已经是第一页了', 'info');
    }
  }, [
    activeGlobalIndex,
    activeSpreadIdx,
    effectiveMode,
    flatSections,
    hasPrevChapter,
    onNavigateSection,
    onShowToast,
    spreads,
    viewport.h,
  ]);

  // 键盘导航（完全尊重 RTL / LTR 阅读方向：日漫按 ← 翻下一页、按 → 翻上一页）
  useFocusEffect(useCallback(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (tocOpen || settingsOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (tocOpen) closeToc();
          setSettingsOpen(false);
        }
        return;
      }
      const target = e.target;
      if (target instanceof HTMLElement && (target.isContentEditable ||
          target.closest('input,textarea,select,[role="dialog"]') ||
          (e.key === ' ' && target.closest('button,[role="button"]')))) return;
      if (e.key === 'Escape') {
        setChromeVisible((v) => !v);
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (effectiveMode !== 'webtoon' && prefs.direction === 'rtl') {
          goNextSpread();
        } else {
          goPrevSpread();
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (effectiveMode !== 'webtoon' && prefs.direction === 'rtl') {
          goPrevSpread();
        } else {
          goNextSpread();
        }
      } else if (e.key === ' ' || e.key === 'PageDown') {
        e.preventDefault();
        goNextSpread();
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        goPrevSpread();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    effectiveMode,
    goNextSpread,
    goPrevSpread,
    prefs.direction,
    settingsOpen,
    tocOpen,
    closeToc,
  ]));

  const prevScrollTopRef = useRef(0);
  const chapterEnteredAtRef = useRef(Date.now());
  const autoNextTimerRef = useRef<number | null>(null);
  const autoNextArmedRef = useRef(false);
  const autoNextTriggeredKeyRef = useRef('');
  const autoNextDismissedKeyRef = useRef('');
  const [autoNextArmed, setAutoNextArmed] = useState(false);

  const autoNextEnabled = prefs.autoNextChapter !== false;

  const cancelAutoNext = useCallback(
    (markDismissed = false) => {
      if (autoNextTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(autoNextTimerRef.current);
        autoNextTimerRef.current = null;
      }
      if (autoNextArmedRef.current) {
        autoNextArmedRef.current = false;
        setAutoNextArmed(false);
      }
      if (markDismissed) {
        autoNextDismissedKeyRef.current = chapterKey;
      }
    },
    [chapterKey]
  );

  useEffect(() => {
    chapterEnteredAtRef.current = Date.now();
    prevScrollTopRef.current = 0;
    autoNextTriggeredKeyRef.current = '';
    autoNextDismissedKeyRef.current = '';
    cancelAutoNext(false);
    const container = scrollContainerRef.current;
    if (container && pendingWebtoonScrollPageRef.current === null) {
      container.scrollTop = 0;
    }
  }, [chapterKey, cancelAutoNext]);

  useEffect(() => {
    return () => {
      if (autoNextTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(autoNextTimerRef.current);
        autoNextTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!autoNextArmedRef.current) return;
    if (!autoNextEnabled || !nextSection || effectiveMode !== 'webtoon' || tocOpen || settingsOpen || loadingChapter) {
      cancelAutoNext(false);
    }
  }, [autoNextEnabled, nextSection, effectiveMode, tocOpen, settingsOpen, loadingChapter, cancelAutoNext]);

  const armAutoNext = useCallback(() => {
    if (autoNextArmedRef.current || !autoNextEnabled || !nextSection || typeof window === 'undefined') return;
    autoNextArmedRef.current = true;
    setAutoNextArmed(true);
    const keySnapshot = chapterKey;
    const targetSection = nextSection;
    if (autoNextTimerRef.current !== null) window.clearTimeout(autoNextTimerRef.current);
    autoNextTimerRef.current = window.setTimeout(() => {
      autoNextTimerRef.current = null;
      autoNextArmedRef.current = false;
      setAutoNextArmed(false);
      autoNextTriggeredKeyRef.current = keySnapshot;
      const container = scrollContainerRef.current;
      if (container) container.scrollTop = 0;
      onMarkSectionRead();
      onNavigateSection(targetSection, { markPreviousRead: true });
    }, COMIC_AUTO_NEXT_DELAY_MS);
  }, [autoNextEnabled, nextSection, chapterKey, onMarkSectionRead, onNavigateSection]);

  // 条漫模式下随滚动同步当前页码 + 滑到底自动跳下一话
  const handleWebtoonScroll = useCallback(() => {
    if (effectiveMode !== 'webtoon' || isProgrammaticScrollRef.current) return;
    const container = scrollContainerRef.current;
    if (!container || enrichedPages.length === 0) return;
    const offsetY = container.scrollTop;
    const movementY = offsetY - prevScrollTopRef.current;
    prevScrollTopRef.current = offsetY;
    const viewportHeight = container.clientHeight;
    const contentHeight = container.scrollHeight;
    const blocked = tocOpen || settingsOpen || loadingChapter;

    if (autoNextArmedRef.current) {
      if (
        shouldCancelComicAutoNext({
          enabled: autoNextEnabled,
          hasNextChapter: Boolean(nextSection),
          mode: effectiveMode,
          blocked,
          offsetY,
          viewportHeight,
          contentHeight,
        })
      ) {
        cancelAutoNext(false);
      }
    } else if (
      shouldArmComicAutoNext({
        enabled: autoNextEnabled,
        hasNextChapter: Boolean(nextSection),
        mode: effectiveMode,
        blocked,
        pageCount: enrichedPages.length,
        offsetY,
        viewportHeight,
        contentHeight,
        movementY,
        elapsedSinceChapterEnterMs: Date.now() - chapterEnteredAtRef.current,
        alreadyTriggeredForChapter: autoNextTriggeredKeyRef.current === chapterKey,
        dismissedForChapter: autoNextDismissedKeyRef.current === chapterKey,
      })
    ) {
      armAutoNext();
    }

    const rect = container.getBoundingClientRect();
    const probeY = rect.top + rect.height * 0.35;
    const bestIdx = comicPageAtOffset(
      (index) => pageNodeRefs.current.get(index)?.getBoundingClientRect().top,
      enrichedPages.length,
      probeY,
    );
    if (bestIdx !== currentPageIdxRef.current) setCurrentPageIdx(bestIdx);
  }, [
    effectiveMode,
    enrichedPages.length,
    tocOpen,
    settingsOpen,
    loadingChapter,
    autoNextEnabled,
    nextSection,
    chapterKey,
    cancelAutoNext,
    armAutoNext,
  ]);

  // 翻页模式下支持滚轮快速切页
  const handlePagedWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (effectiveMode === 'webtoon' || zoomScale > 1.05) return;
      if (Math.abs(e.deltaY) < 24) return;
      const now = Date.now();
      if (now - wheelCooldownRef.current < 220) return;
      wheelCooldownRef.current = now;
      if (e.deltaY > 0) {
        goNextSpread();
      } else {
        goPrevSpread();
      }
    },
    [effectiveMode, goNextSpread, goPrevSpread, zoomScale]
  );

  const swipe = useComicPageSwipe(
    effectiveMode !== 'webtoon' && !tocOpen && !settingsOpen && zoomScale === 1,
    viewport.w, prefs.direction, delta => {
      setChromeVisible(false);
      if (delta > 0) goNextSpread();
      else goPrevSpread();
    },
  );
  // 翻页区三区点按（左 30% / 中 40% 切换工具栏 / 右 30%，按 RTL/LTR 自动映射上一页/下一页）
  const handlePagedClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (settingsOpen) { setSettingsOpen(false); return; }
      if (swipe.ignoreTap()) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
      if (relX < 0.28) {
        if (prefs.direction === 'rtl') goNextSpread();
        else goPrevSpread();
      } else if (relX > 0.72) {
        if (prefs.direction === 'rtl') goPrevSpread();
        else goNextSpread();
      } else {
        setSettingsOpen(false);
        setChromeVisible((v) => !v);
      }
    },
    [goNextSpread, goPrevSpread, prefs.direction, swipe, settingsOpen]
  );

  // 模式分段器索引（用于平滑滑动指示胶囊）
  const modeOptions: { key: ComicReadingMode; label: string; icon: React.ReactNode }[] =
    isWideScreen
      ? [
          { key: 'webtoon', label: '条漫竖滑', icon: <IconScrollVertical size={15} /> },
          { key: 'single', label: '单页翻页', icon: <IconSinglePage size={15} /> },
          { key: 'spread', label: '双页对开', icon: <IconColumns size={15} /> },
        ]
      : [
          { key: 'webtoon', label: '条漫竖滑', icon: <IconScrollVertical size={15} /> },
          { key: 'single', label: '单页翻页', icon: <IconSinglePage size={15} /> },
        ];
  const activeModeIndex = Math.max(
    0,
    modeOptions.findIndex((o) => o.key === effectiveMode)
  );

  const pageLabel = useMemo(() => {
    const total = enrichedPages.length;
    if (total === 0) return '0 / 0';
    if (effectiveMode === 'spread' && activeSpread && activeSpread.pageIndices.length === 2) {
      const a = activeSpread.pageIndices[0]! + 1;
      const b = activeSpread.pageIndices[1]! + 1;
      return `${a}-${b} / ${total}`;
    }
    return `${currentPageIdx + 1} / ${total}`;
  }, [activeSpread, currentPageIdx, effectiveMode, enrichedPages.length]);

  const chapterDisplayTitle =
    activeCard.chapterTitle?.trim() || activeCard.title || `第 ${activeGlobalIndex + 1} 话`;

  const isOnLastPagedSpread =
    effectiveMode !== 'webtoon' &&
    !loadingChapter &&
    !loadError &&
    enrichedPages.length > 0 &&
    spreads.length > 0 &&
    activeSpreadIdx === spreads.length - 1;

  const imgFitStyle = useMemo<React.CSSProperties>(() => {
    const isTwoUp =
      effectiveMode === 'spread' &&
      activeSpread !== null &&
      activeSpread.displayOrderIndices.length === 2;
    if (prefs.fit === 'width') {
      return {
        width: isTwoUp ? '49vw' : 'min(96vw, 1100px)',
        height: 'auto',
      };
    }
    if (prefs.fit === 'original') {
      return {
        width: 'auto',
        height: 'auto',
        maxWidth: isTwoUp ? '49.5vw' : '98vw',
      };
    }
    return {
      maxHeight: 'calc(100vh - 20px)',
      maxWidth: isTwoUp ? '49.5vw' : '98vw',
      width: 'auto',
      height: 'auto',
    };
  }, [activeSpread, effectiveMode, prefs.fit]);

  const { isDark: appIsDark, palette: appPalette } = useAppTheme();
  const canvasGlass = theme.glass;
  const chromeDark = appIsDark || canvasGlass.isDark;
  const baseGlass = chromeDark && !canvasGlass.isDark ? FROSTED_GLASS_THEMES.dark : canvasGlass;
  const glass = { ...baseGlass, islandBase: comicControlTint(baseGlass) };
  const chromeRim = chromeDark ? appPalette.specularRim : appPalette.hairlineStrong;
  const islandRim = getFloatingIslandRimColor(glass);
  const islandChipBg = getFloatingIslandInnerChipBg(glass);
  const webGlassBlur: React.CSSProperties = {
    backdropFilter: 'blur(20px) saturate(160%)',
    WebkitBackdropFilter: 'blur(20px) saturate(160%)',
  };
  const dimmerOpacity = computeComicDimmerOpacity(visualState.brightness);
  const eyeCareOpacity = computeComicEyeCareOpacity(visualState.eyeCare);
  const progress = useReadingProgress(
    Math.min(currentPageIdx, Math.max(0, enrichedPages.length - 1)), jumpToPage, activeCard.id,
  );
  const pageProgressPct =
    enrichedPages.length > 1
      ? Math.round(progress.web.value / (enrichedPages.length - 1) * 100)
      : enrichedPages.length === 1
        ? 100
        : 0;

  return (
    <div
      className="lt-comic-root"
      style={{ backgroundColor: canvasGlass.canvas, color: canvasGlass.ink }}
      data-testid="comic-reader-root"
      data-reader-theme={prefs.canvasTheme}
    >
      {/* 亮度与暖黄护眼实时滤镜层（低于磨砂顶底栏与抽屉） */}
      {dimmerOpacity > 0 ? (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 25,
            pointerEvents: 'none',
            backgroundColor: `rgba(0, 0, 0, ${dimmerOpacity})`,
          }}
        />
      ) : null}
      {eyeCareOpacity > 0 ? (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 26,
            pointerEvents: 'none',
            backgroundColor: `rgba(255, 174, 72, ${eyeCareOpacity})`,
            mixBlendMode: 'multiply',
          }}
        />
      ) : null}

      {/* 顶部冰透液态悬浮岛工具栏 */}
      <header
        className={`lt-comic-topbar${chromeVisible ? '' : ' hidden'}`}
        inert={!chromeVisible}
        style={{ color: glass.ink }}
      >
        <div
          className="lt-comic-top-island lt-frosted-grain"
          data-liquid-island="1"
          style={{
            ...getFloatingIslandGlassCss(glass, 'island'),
            border: `1px solid ${islandRim}`,
            padding: '0 14px 0 5px',
            gap: 6,
            minWidth: 0,
            flex: 1,
            maxWidth: isWideScreen ? 420 : undefined,
          }}
        >
          <button
            type="button"
            className="lt-comic-icon-btn"
            onClick={onBack}
            aria-label="返回书架"
            title="返回"
          >
            <IconBack size={19} />
          </button>
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontSize: 14,
                fontWeight: 650,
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
                fontSize: 11.5,
                lineHeight: 1.3,
                color: glass.muted,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {chapterDisplayTitle} · 第 {pageLabel} 页
              {measuredDims[currentPageIdx]?.displayedQuality ? ' · ' + variantLabel(measuredDims[currentPageIdx]?.displayedQuality) : ''}
            </div>
          </div>
        </div>

        {/* 桌面端顶栏快捷双模切换器（独立冰透悬浮胶囊） */}
        {isWideScreen ? (
          <div
            className="lt-comic-top-island lt-frosted-grain"
            data-liquid-island="1"
            style={{
              ...getFloatingIslandGlassCss(glass, 'island'),
              border: `1px solid ${islandRim}`,
              padding: 4,
              transitionDelay: chromeVisible ? '20ms' : '0ms',
            }}
          >
            <div
              className="lt-comic-seg"
              style={{
                width: 286,
                background: islandChipBg,
                border: `1px solid ${islandRim}`,
                borderRadius: 999,
              }}
              role="tablist"
              aria-label="漫画阅读模式"
            >
              <div
                className="lt-comic-seg-thumb"
                style={{
                  width: `calc((100% - 6px) / ${modeOptions.length})`,
                  borderRadius: 999,
                  background: glass.segActiveBg,
                  boxShadow: glass.segActiveShadow,
                  transform: `translateX(${activeModeIndex * 100}%)`,
                }}
              />
              {modeOptions.map((opt) => {
                const active = opt.key === effectiveMode;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className="lt-comic-seg-btn"
                    style={{ color: active ? glass.segActiveInk : glass.muted }}
                    onClick={() => updatePrefs({ mode: opt.key })}
                  >
                    {opt.icon}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div
          className="lt-comic-top-island lt-frosted-grain"
          data-liquid-island="1"
          style={{
            ...getFloatingIslandGlassCss(glass, 'island'),
            border: `1px solid ${islandRim}`,
            padding: '0 5px',
            gap: 2,
            flexShrink: 0,
            transitionDelay: chromeVisible ? '32ms' : '0ms',
          }}
        >
          {isWideScreen && effectiveMode !== 'webtoon' ? (
            <button
              type="button"
              className="lt-comic-icon-btn"
              onClick={() =>
                updatePrefs({
                  direction: prefs.direction === 'rtl' ? 'ltr' : 'rtl',
                })
              }
              title={
                prefs.direction === 'rtl'
                  ? '当前：日漫右→左翻页（点击切换左→右）'
                  : '当前：左→右翻页（点击切换日漫右→左）'
              }
              aria-label="切换阅读方向"
              style={{
                width: 'auto',
                padding: '0 10px',
                gap: 5,
                fontSize: 12,
                fontWeight: 600,
                whiteSpace: 'nowrap',
              }}
            >
              {prefs.direction === 'rtl' ? (
                <>
                  <IconDirectionRtl size={16} />
                  <span>右→左</span>
                </>
              ) : (
                <>
                  <IconDirectionLtr size={16} />
                  <span>左→右</span>
                </>
              )}
            </button>
          ) : null}

          <button
            type="button"
            className="lt-comic-icon-btn"
            onClick={onToggleBookmark}
            aria-label={isBookmarked ? '取消书签' : '添加书签'}
            title={isBookmarked ? '已加书签' : '加入书签'}
            style={{ color: isBookmarked ? glass.accentBright : glass.ink }}
          >
            <IconBookmark size={18} filled={isBookmarked} />
          </button>

          <button
            type="button"
            className="lt-comic-icon-btn"
            ref={tocButton}
            aria-expanded={tocOpen}
            aria-haspopup="dialog"
            onClick={() => {
              setSettingsOpen(false);
              setTocOpen(true);
            }}
            aria-label="章节目录"
            title="章节目录"
            style={{ color: glass.ink }}
          >
            <IconToc size={18} />
          </button>

          <button
            type="button"
            className="lt-comic-icon-btn"
            onClick={() => {
              setTocOpen(false);
              setSettingsOpen((v) => !v);
            }}
            aria-label="看漫设置"
            title="看漫设置"
            style={{ color: settingsOpen ? glass.accentBright : glass.ink }}
          >
            <IconSliders size={18} />
          </button>
        </div>
      </header>

      {/* 主阅读舞台 */}
      {loadingChapter ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          }}
        >
          <div
            className="lt-frosted-grain"
            style={{
              ...getWebFrostedSurfaceCss(glass, 'pill'),
              ...webGlassBlur,
              border: `1px solid ${chromeRim}`,
              borderRadius: 20,
              padding: '20px 28px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 10,
              color: glass.muted,
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 600, color: glass.ink }}>
              正在连接漫画图源节点…
            </div>
            <div style={{ fontSize: 12.5 }}>{chapterDisplayTitle}</div>
          </div>
        </div>
      ) : loadError ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            textAlign: 'center',
          }}
        >
          <div
            className="lt-frosted-grain"
            style={{
              ...getWebFrostedSurfaceCss(glass, 'pill'),
              ...webGlassBlur,
              border: `1px solid ${chromeRim}`,
              borderRadius: 20,
              padding: '22px 28px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 14,
              maxWidth: 420,
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 600, color: '#F87171' }}>
              {loadError}
            </div>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              style={{
                border: 'none',
                backgroundColor: glass.accent,
                color: '#FFFFFF',
                minHeight: 44,
                padding: '10px 22px',
                borderRadius: 999,
                fontSize: 13.5,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <IconRefresh size={15} /> 重新拉取本话
            </button>
          </div>
        </div>
      ) : effectiveMode === 'webtoon' ? (
        /* 模式 1：无间隙竖向条漫模式（国漫 / 韩漫） */
        <div
          ref={scrollContainerRef}
          className="lt-comic-stage-scroll"
          onScroll={handleWebtoonScroll}
          onTouchStart={event => {
            webtoonTouchY.current = event.touches[0]?.clientY ?? null;
          }}
          onTouchMove={event => {
            if (!chromeVisible || settingsOpen || event.touches.length !== 1) return;
            const firstY = webtoonTouchY.current;
            if (firstY !== null && Math.abs(event.touches[0]!.clientY - firstY) > 10) {
              setChromeVisible(false);
            }
          }}
          onClick={() => {
            if (settingsOpen) { setSettingsOpen(false); return; }
            setChromeVisible((v) => !v);
          }}
          data-testid="comic-webtoon-stage"
        >
          <div
            className="lt-comic-webtoon-column"
            style={{
              maxWidth:
                prefs.webtoonMaxWidth > 0
                  ? `${prefs.webtoonMaxWidth}px`
                  : '100%',
            }}
          >
            {enrichedPages.map((page, idx) => (
              <WebtoonWindowedPage
                key={`${activeCard.id}-${prefs.dataSaver}-${reloadNonce}-p-${idx}`}
                page={page}
                clarity={clarity}
                index={idx}
                current={stripSlots.get(idx)?.visible ?? false}
                slotKey={stripSlots.get(idx)?.key}
                onSettled={onSettled}
                registerNode={registerNode}
                assetBookId={manifest?.assetBookId}
                alt={page.alt || `${chapterDisplayTitle} 第 ${idx + 1} 页`}
                caption={page.alt}
                captionStyle={captionStyle}
                onMeasure={handleMeasurePage}
              />
            ))}

            {/* 话末无缝切换下一话磨砂卡片 */}
            <div
              className="lt-comic-end-card lt-frosted-grain"
              data-testid="comic-webtoon-end-bar"
              style={{
                ...getWebFrostedSurfaceCss(glass, 'pill'),
                ...webGlassBlur,
                border: `1px solid ${autoNextArmed && nextSection ? glass.accentBorder : chromeRim}`,
                color: glass.ink,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                style={{
                  fontSize: 13,
                  fontWeight: autoNextArmed && nextSection ? 600 : 400,
                  color: autoNextArmed && nextSection ? glass.accent : glass.muted,
                }}
              >
                {autoNextArmed && nextSection
                  ? `即将自动进入下一话 · ${nextChapterTitle}`
                  : `本话已读完 · ${chapterDisplayTitle}`}
              </div>
              {autoNextArmed && nextSection ? (
                <div
                  style={{
                    width: '100%',
                    height: 4,
                    borderRadius: 999,
                    background: glass.recessedBg,
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      height: '100%',
                      borderRadius: 999,
                      background: glass.accent,
                      animation: `ltComicAutoNextFill ${COMIC_AUTO_NEXT_DELAY_MS}ms linear forwards`,
                    }}
                  />
                </div>
              ) : null}
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                {autoNextArmed && nextSection ? (
                  <button
                    type="button"
                    onClick={() => cancelAutoNext(true)}
                    style={{
                      border: `1px solid ${appPalette.hairline}`,
                      background: glass.cardBg,
                      color: glass.ink,
                      minHeight: 44,
                      padding: '8px 16px',
                      borderRadius: 999,
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    <span>留在当前</span>
                  </button>
                ) : prevSection ? (
                  <button
                    type="button"
                    onClick={() => onNavigateSection(prevSection)}
                    style={{
                      border: `1px solid ${appPalette.hairline}`,
                      background: glass.cardBg,
                      color: glass.ink,
                      minHeight: 44,
                      padding: '8px 16px',
                      borderRadius: 999,
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    <IconBack size={14} />
                    <span>上一话</span>
                  </button>
                ) : null}
                {!isCompleted && !autoNextArmed ? (
                  <button
                    type="button"
                    onClick={onMarkSectionRead}
                    style={{
                      border: `1px solid ${appPalette.hairline}`,
                      background: glass.cardBg,
                      color: glass.ink,
                      minHeight: 44,
                      padding: '8px 16px',
                      borderRadius: 999,
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    <IconCheck size={14} /> 标记已看
                  </button>
                ) : null}
                {nextSection ? (
                  <button
                    type="button"
                    onClick={() => {
                      cancelAutoNext(false);
                      onMarkSectionRead();
                      onNavigateSection(nextSection, {
                        markPreviousRead: true,
                      });
                    }}
                    style={{
                      border: 'none',
                      backgroundColor: glass.accent,
                      color: '#FFFFFF',
                      minHeight: 44,
                      padding: '9px 22px',
                      borderRadius: 999,
                      fontSize: 13.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      maxWidth: '100%',
                    }}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {autoNextArmed ? '立即下一话' : `继续下一话：${nextChapterTitle}`}
                    </span>
                    <IconChevronRight size={15} />
                  </button>
                ) : (
                  <span style={{ fontSize: 12.5, color: glass.muted }}>
                    已是最新收录章节
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* 模式 2：日漫单页 / 宽屏双页对开模式（RTL / LTR） */
        <div
          className="lt-comic-paged-stage"
          {...swipe.handlers}
          style={{ touchAction: zoomScale === 1 ? 'pan-y pinch-zoom' : 'auto' }}
          onClick={handlePagedClick}
          onDoubleClick={(e) => {
            e.stopPropagation();
            setZoomScale((z) => (z > 1.1 ? 1 : 1.75));
          }}
          onWheel={handlePagedWheel}
          data-testid="comic-paged-stage"
          data-direction={prefs.direction}
          data-mode={effectiveMode}
        >
          {activeSpread ? (
            <Animated.View style={swipe.style}>
              <div
                className="lt-comic-spread-frame"
                style={{
                  transform: `scale(${zoomScale})`,
                }}
              >
                {pagedSlots.map((slot) => {
                  const pIdx = slot.index;
                  const page = enrichedPages[pIdx];
                  if (!page) return null;
                  return (
                    <div
                      key={slot.key}
                      aria-hidden={!slot.visible || undefined}
                      style={{
                        position: 'relative',
                        ...(!slot.visible && { position: 'absolute', opacity: 0, pointerEvents: 'none', inset: 0, overflow: 'hidden' }),
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                      }}
                    >
                      <ComicSmartImage
                        page={page}
                        clarity={clarity}
                        zoom={zoomScale}
                        assetBookId={manifest?.assetBookId}
                        slotKey={slot.key}
                        current={slot.visible}
                        onSettled={onSettled}
                        className="lt-comic-paged-img"
                        style={prefs.fit === 'original' && page.width
                          ? { ...imgFitStyle, width: page.width / (window.devicePixelRatio || 1) }
                          : imgFitStyle}
                        alt={page.alt || `${chapterDisplayTitle} 第 ${pIdx + 1} 页`}
                        onMeasure={handleMeasurePage}
                      />
                    </div>
                  );
                })}
              </div>
            </Animated.View>
          ) : null}
        </div>
      )}

      {/* 翻页 / 双页对开末页无缝衔接磨砂工具条 */}
      {isOnLastPagedSpread && chromeVisible && viewport.h >= 490 && !settingsOpen ? (
        <div
          className="lt-comic-paged-end-bar lt-frosted-grain"
          data-testid="comic-paged-end-bar"
          style={{
            bottom: 'calc(134px + env(safe-area-inset-bottom, 0px))',
            ...getWebFrostedSurfaceCss(glass, 'pill'),
            ...webGlassBlur,
            border: `1px solid ${chromeRim}`,
            color: glass.ink,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {prevSection ? (
            <button
              type="button"
              onClick={() => onNavigateSection(prevSection)}
              style={{
                border: `1px solid ${appPalette.hairline}`,
                background: glass.cardBg,
                color: glass.ink,
                minHeight: 44,
                padding: '7px 14px',
                borderRadius: 999,
                fontSize: 12.5,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                whiteSpace: 'nowrap',
              }}
            >
              <IconBack size={14} />
              <span>上一话</span>
            </button>
          ) : null}
          {!isCompleted ? (
            <button
              type="button"
              onClick={onMarkSectionRead}
              style={{
                border: `1px solid ${appPalette.hairline}`,
                background: glass.cardBg,
                color: glass.ink,
                minHeight: 44,
                padding: '7px 14px',
                borderRadius: 999,
                fontSize: 12.5,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                whiteSpace: 'nowrap',
              }}
            >
              <IconCheck size={14} />
              <span>标记已看</span>
            </button>
          ) : null}
          {nextSection ? (
            <button
              type="button"
              onClick={() => {
                onMarkSectionRead();
                onNavigateSection(nextSection, { markPreviousRead: true });
              }}
              style={{
                border: 'none',
                backgroundColor: glass.accent,
                color: '#FFFFFF',
                minHeight: 44,
                padding: '8px 18px',
                borderRadius: 999,
                fontSize: 13,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                maxWidth: '100%',
              }}
            >
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                继续下一话：{nextChapterTitle}
              </span>
              <IconChevronRight size={15} />
            </button>
          ) : (
            <span style={{ fontSize: 12.5, color: glass.muted }}>
              本话已读完 · 已是最新收录章节
            </span>
          )}
        </div>
      ) : null}

      {/* 沉浸态角落磨砂微浮标（工具栏隐藏时点击呼出） */}
      {!chromeVisible && enrichedPages.length > 0 ? (
        <button
          type="button"
          className="lt-comic-page-badge"
          data-liquid-island="1"
          onClick={() => setChromeVisible(true)}
          style={{
            ...getFloatingIslandGlassCss(glass, 'pill'),
            color: glass.ink,
            border: `1px solid ${islandRim}`,
          }}
        >
          {pageLabel}
          {effectiveMode !== 'webtoon'
            ? prefs.direction === 'rtl'
              ? ' · 右→左'
              : ' · 左→右'
            : ' · 条漫'}
        </button>
      ) : null}

      {/* 底部圆角冰透液态悬浮控制坞 */}
      <footer
        className={`lt-comic-bottombar lt-frosted-grain${chromeVisible ? '' : ' hidden'}`}
        inert={!chromeVisible}
        data-liquid-island="1"
        style={{
          ...getFloatingIslandGlassCss(glass, 'dock'),
          color: glass.ink,
          border: `1px solid ${islandRim}`,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lt-comic-bottombar-inner">
        {/* 进度滑块行（RTL 日漫翻页时翻转滑块视觉方向，符合右→左阅读直觉） */}
        <div style={{ display: 'flex', alignItems: 'center', gap: isWideScreen ? 10 : 6, marginBottom: 8 }}>
          <button
            type="button"
            disabled={!hasPrevChapter}
            onClick={() =>
              hasPrevChapter && onNavigateSection(flatSections[activeGlobalIndex - 1]!)
            }
            style={{
              border: 'none',
              background: 'transparent',
              color: hasPrevChapter ? glass.ink2 : glass.muted,
              opacity: hasPrevChapter ? 1 : 0.4,
              minHeight: 44,
              minWidth: 44,
              padding: '0 6px',
              fontSize: 12,
              fontWeight: 600,
              cursor: hasPrevChapter ? 'pointer' : 'default',
              whiteSpace: 'nowrap',
            }}
          >
            上一话
          </button>

          <input
            type="range"
            className="lt-frosted-slider"
            min={0}
            max={Math.max(0, enrichedPages.length - 1)}
            {...progress.web}
            disabled={enrichedPages.length <= 1}
            aria-valuetext={`第 ${progress.web.value + 1} 页，共 ${enrichedPages.length} 页`}
            aria-label="漫画页码进度"
            style={
              {
                flex: 1,
                minWidth: 0,
                width: '100%',
                direction:
                  effectiveMode !== 'webtoon' && prefs.direction === 'rtl'
                    ? 'rtl'
                    : 'ltr',
                background: `linear-gradient(${
                  effectiveMode !== 'webtoon' && prefs.direction === 'rtl' ? '270deg' : '90deg'
                }, ${glass.accent} ${pageProgressPct}%, ${glass.track} ${pageProgressPct}%)`,
                '--lt-thumb-color': glass.accent,
              } as React.CSSProperties
            }
          />

          <span
            style={{
              fontSize: 12,
              lineHeight: 1.35,
              fontWeight: 700,
              fontVariantNumeric: 'tabular-nums',
              minWidth: 50,
              padding: '4px 8px',
              borderRadius: 999,
              textAlign: 'center',
              flexShrink: 0,
              whiteSpace: 'nowrap',
              background: islandChipBg,
              border: `1px solid ${islandRim}`,
              color: glass.ink,
            }}
          >
            {progress.preview === null ? pageLabel : `${progress.preview + 1} / ${enrichedPages.length}`}
          </span>

          <button
            type="button"
            disabled={!hasNextChapter}
            onClick={() =>
              hasNextChapter &&
              onNavigateSection(flatSections[activeGlobalIndex + 1]!, {
                markPreviousRead: true,
              })
            }
            style={{
              border: 'none',
              background: 'transparent',
              color: hasNextChapter ? glass.ink2 : glass.muted,
              opacity: hasNextChapter ? 1 : 0.4,
              minHeight: 44,
              minWidth: 44,
              padding: '0 6px',
              fontSize: 12,
              fontWeight: 600,
              cursor: hasNextChapter ? 'pointer' : 'default',
              whiteSpace: 'nowrap',
            }}
          >
            下一话
          </button>
        </div>

        {/* 底部动作行 */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          {/* 移动端把双模切换放在底栏最顺手位置 */}
          {!isWideScreen ? (
            <div
              className="lt-comic-seg"
              style={{
                flex: 1,
                background: glass.recessedBg,
                border: `1px solid ${glass.border}`,
              }}
            >
              <div
                className="lt-comic-seg-thumb"
                style={{
                  width: `calc((100% - 6px) / ${modeOptions.length})`,
                  background: glass.segActiveBg,
                  boxShadow: glass.segActiveShadow,
                  transform: `translateX(${activeModeIndex * 100}%)`,
                }}
              />
              {modeOptions.map((opt) => {
                const active = opt.key === effectiveMode;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    className="lt-comic-seg-btn"
                    style={{ color: active ? glass.segActiveInk : glass.muted }}
                    onClick={() => updatePrefs({ mode: opt.key })}
                  >
                    {opt.icon}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div style={{ fontSize: 12, color: glass.muted }}>
              {effectiveMode === 'webtoon'
                ? '无间隙条漫 · 滚动或空格翻屏 · 点画面切换工具栏'
                : prefs.direction === 'rtl'
                  ? '日漫右→左 · 点左侧或按 ← 下一页 · 双击画面缩放'
                  : '左→右翻页 · 点右侧或按 → 下一页 · 双击画面缩放'}
            </div>
          )}

          {effectiveMode !== 'webtoon' && isWideScreen ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                className="lt-comic-icon-btn"
                onClick={() => setZoomScale((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))}
                title="缩小"
                aria-label="缩小画面"
              >
                <IconZoomOut size={16} />
              </button>
              <span
                style={{
                  fontSize: 12,
                  color: glass.muted,
                  minWidth: 44,
                  textAlign: 'center',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {Math.round(zoomScale * 100)}%
              </span>
              <button
                type="button"
                className="lt-comic-icon-btn"
                onClick={() => setZoomScale((z) => Math.min(2.5, +(z + 0.25).toFixed(2)))}
                title="放大"
                aria-label="放大画面"
              >
                <IconZoomIn size={16} />
              </button>
            </div>
          ) : null}
        </div>
        </div>
      </footer>

      {/* 看漫冰透玻璃偏好与亮度浮层 */}
      {settingsOpen ? (
        <div
          className="lt-comic-popover lt-frosted-grain"
          style={{
            ...getWebFrostedSurfaceCss(glass, 'popover'),
            color: glass.ink,
            border: `1px solid ${islandRim}`,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 14,
            }}
          >
            <div>
              <div style={{ fontSize: 14.5, fontWeight: 700, color: glass.ink }}>
                漫画排版与磨砂画布
              </div>
              <div style={{ fontSize: 12, lineHeight: 1.4, color: glass.muted, marginTop: 2 }}>
                默认朝霞浅色磨砂，随时切换护眼与阅读模式
              </div>
            </div>
            <button
              type="button"
              className="lt-comic-icon-btn"
              onClick={() => setSettingsOpen(false)}
              aria-label="关闭设置"
              style={{
                background: glass.cardBg,
                border: `1px solid ${appPalette.hairline}`,
                color: glass.ink,
              }}
            >
              <IconClose size={16} />
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* 方案 B · 竖向双光柱 + 一键氛围与画布底色 */}
            {(() => {
              const activePreset = resolveActiveAtmosphereKey(
                prefs.canvasTheme,
                visualState.brightness,
                visualState.eyeCare
              );
              const trackBg = glass.isDark
                ? 'rgba(255, 255, 255, 0.10)'
                : 'rgba(22, 42, 34, 0.08)';
              const fillBright = glass.isDark
                ? 'linear-gradient(0deg, rgba(48, 186, 134, 0.56) 0%, rgba(79, 214, 164, 0.30) 100%)'
                : 'linear-gradient(0deg, rgba(27, 118, 85, 0.32) 0%, rgba(46, 164, 120, 0.18) 100%)';
              const fillWarm = glass.isDark
                ? 'linear-gradient(0deg, rgba(235, 160, 68, 0.56) 0%, rgba(246, 184, 98, 0.28) 100%)'
                : 'linear-gradient(0deg, rgba(217, 136, 44, 0.34) 0%, rgba(240, 174, 86, 0.18) 100%)';
              const brightMeniscus = glass.isDark
                ? 'rgba(130, 245, 200, 0.85)'
                : 'rgba(27, 118, 85, 0.72)';
              const warmMeniscus = glass.isDark
                ? 'rgba(255, 210, 140, 0.88)'
                : 'rgba(217, 136, 44, 0.76)';
              const presetRows: ReadonlyArray<{ key: ComicAtmospherePresetKey; label: string; desc: string }> = [
                { key: 'day', label: '朝霞', desc: '100% 透亮' },
                { key: 'warm', label: '暖纸', desc: '柔暖防蓝光' },
                { key: 'night', label: '暗夜', desc: '低亮防眩' },
              ];
              const themeDots: ReadonlyArray<{ key: ComicCanvasTheme; label: string; swatch: string }> = [
                { key: 'paper', label: '朝霞', swatch: '#FAF8F3' },
                { key: 'gray', label: '影灰', swatch: '#2E3640' },
                { key: 'dark', label: '暗夜', swatch: '#10161D' },
              ];
              return (
                <div style={{ display: 'flex', alignItems: 'stretch', gap: 11 }}>
                  <div style={{ display: 'flex', gap: 7, flexShrink: 0 }}>
                    <ComicWebVerticalPillar
                      kind="brightness"
                      label="亮度"
                      value={visualState.brightness}
                      min={40}
                      max={100}
                      glass={glass}
                      accentColor={glass.accentBright}
                      fillBg={fillBright}
                      meniscusColor={brightMeniscus}
                      trackBg={trackBg}
                      rimColor={islandRim}
                      onChange={(val) => updateVisual({ brightness: val })}
                    />
                    <ComicWebVerticalPillar
                      kind="eyecare"
                      label="暖光"
                      value={visualState.eyeCare}
                      min={0}
                      max={45}
                      glass={glass}
                      accentColor={glass.amber}
                      fillBg={fillWarm}
                      meniscusColor={warmMeniscus}
                      trackBg={trackBg}
                      rimColor={islandRim}
                      onChange={(val) => updateVisual({ eyeCare: val })}
                    />
                  </div>
                  <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 7 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {presetRows.map((item) => {
                        const p = COMIC_ATMOSPHERE_PRESETS[item.key];
                        const active = activePreset === item.key;
                        return (
                          <button
                            key={item.key}
                            type="button"
                            className="lt-comic-tap"
                            onClick={() => {
                              updatePrefs({ canvasTheme: p.canvasTheme });
                              updateVisual({ brightness: p.brightness, eyeCare: p.eyeCare });
                            }}
                            style={{
                              minHeight: 34,
                              padding: '0 10px',
                              borderRadius: 12,
                              border: active
                                ? `1.5px solid ${glass.accentBorder}`
                                : `1px solid ${islandRim}`,
                              background: active ? glass.accentSoft : islandChipBg,
                              color: active ? glass.accentBright : glass.ink,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 6,
                              cursor: 'pointer',
                              fontSize: 12,
                            }}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: active ? 700 : 600 }}>
                              {item.key === 'day' ? (
                                <IconSun size={13} />
                              ) : item.key === 'warm' ? (
                                <IconShield size={13} />
                              ) : (
                                <IconMoon size={13} />
                              )}
                              {item.label}
                            </span>
                            <span style={{ fontSize: 12, opacity: 0.75 }}>{item.desc}</span>
                          </button>
                        );
                      })}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      {themeDots.map((dot) => {
                        const active = prefs.canvasTheme === dot.key;
                        return (
                          <button
                            key={dot.key}
                            type="button"
                            className="lt-comic-tap"
                            onClick={() => updatePrefs({ canvasTheme: dot.key })}
                            style={{
                              flex: 1,
                              minWidth: 0,
                              minHeight: 32,
                              padding: '0 6px',
                              borderRadius: 999,
                              border: active
                                ? `1.5px solid ${glass.accentBorder}`
                                : `1px solid ${islandRim}`,
                              background: active ? glass.accentSoft : islandChipBg,
                              color: active ? glass.accentBright : glass.ink,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 4,
                              fontSize: 12,
                              fontWeight: active ? 700 : 600,
                              cursor: 'pointer',
                            }}
                          >
                            <span
                              style={{
                                width: 10,
                                height: 10,
                                borderRadius: 999,
                                background: dot.swatch,
                                border: `1.5px solid ${active ? glass.accentBright : 'rgba(128,128,128,0.4)'}`,
                                flexShrink: 0,
                              }}
                            />
                            <span>{dot.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* 阅读模式 */}
            <div>
              <div style={{ fontSize: 12, color: glass.muted, marginBottom: 6, fontWeight: 600 }}>
                阅读模式
              </div>
              <div
                className="lt-comic-seg"
                style={{
                  width: '100%',
                  background: glass.recessedBg,
                  border: `1px solid ${glass.border}`,
                }}
              >
                <div
                  className="lt-comic-seg-thumb"
                  style={{
                    width: `calc((100% - 6px) / ${modeOptions.length})`,
                    background: glass.segActiveBg,
                    boxShadow: glass.segActiveShadow,
                    transform: `translateX(${activeModeIndex * 100}%)`,
                  }}
                />
                {modeOptions.map((opt) => {
                  const active = opt.key === effectiveMode;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      className="lt-comic-seg-btn"
                      style={{ color: active ? glass.segActiveInk : glass.muted }}
                      onClick={() => updatePrefs({ mode: opt.key })}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 翻页方向 + 封面单页 + 缩放适配 */}
            {effectiveMode !== 'webtoon' ? (
              <>
                <div>
                  <div style={{ fontSize: 12, color: glass.muted, marginBottom: 6, fontWeight: 600 }}>
                    翻页方向
                  </div>
                  <div
                    className="lt-comic-seg"
                    style={{
                      width: '100%',
                      background: glass.recessedBg,
                      border: `1px solid ${glass.border}`,
                    }}
                  >
                    <div
                      className="lt-comic-seg-thumb"
                      style={{
                        width: 'calc((100% - 6px) / 2)',
                        background: glass.segActiveBg,
                        boxShadow: glass.segActiveShadow,
                        transform: `translateX(${prefs.direction === 'rtl' ? 0 : 100}%)`,
                      }}
                    />
                    {(
                      [
                        ['rtl', '日漫 右 → 左'],
                        ['ltr', '国/美漫 左 → 右'],
                      ] as [ComicReadingDirection, string][]
                    ).map(([dir, label]) => (
                      <button
                        key={dir}
                        type="button"
                        className="lt-comic-seg-btn"
                        style={{
                          color: prefs.direction === dir ? glass.segActiveInk : glass.muted,
                        }}
                        onClick={() => updatePrefs({ direction: dir })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: 12, color: glass.muted, marginBottom: 6, fontWeight: 600 }}>
                    画面适配
                  </div>
                  <div
                    className="lt-comic-seg"
                    style={{
                      width: '100%',
                      background: glass.recessedBg,
                      border: `1px solid ${glass.border}`,
                    }}
                  >
                    <div
                      className="lt-comic-seg-thumb"
                      style={{
                        width: 'calc((100% - 6px) / 3)',
                        background: glass.segActiveBg,
                        boxShadow: glass.segActiveShadow,
                        transform: `translateX(${
                          (['contain', 'width', 'original'].indexOf(prefs.fit) || 0) * 100
                        }%)`,
                      }}
                    />
                    {(
                      [
                        ['contain', '整页适配'],
                        ['width', '撑满宽度'],
                        ['original', '原始尺寸'],
                      ] as [ComicFitMode, string][]
                    ).map(([fitKey, label]) => (
                      <button
                        key={fitKey}
                        type="button"
                        className="lt-comic-seg-btn"
                        style={{
                          color: prefs.fit === fitKey ? glass.segActiveInk : glass.muted,
                        }}
                        onClick={() => updatePrefs({ fit: fitKey })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {effectiveMode === 'spread' ? (
                  <label
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: 13,
                      color: glass.ink,
                      cursor: 'pointer',
                    }}
                  >
                    <span>封面单独成页（对齐双页跨图）</span>
                    <input
                      type="checkbox"
                      checked={prefs.coverAlone}
                      onChange={(e) => updatePrefs({ coverAlone: e.target.checked })}
                    />
                  </label>
                ) : null}
              </>
            ) : (
              /* 条漫版面宽度 */
              <div>
                <div style={{ fontSize: 12, color: glass.muted, marginBottom: 6, fontWeight: 600 }}>
                  条漫版面宽度
                </div>
                <div
                  className="lt-comic-seg"
                  style={{
                    width: '100%',
                    background: glass.recessedBg,
                    border: `1px solid ${glass.border}`,
                  }}
                >
                  {(
                    [
                      [720, '紧凑'],
                      [820, '适中'],
                      [1020, '宽屏'],
                      [0, '铺满'],
                    ] as [number, string][]
                  ).map(([w, label]) => {
                    const active = prefs.webtoonMaxWidth === w;
                    return (
                      <button
                        key={w}
                        type="button"
                        className="lt-comic-seg-btn"
                        style={{
                          background: active ? glass.segActiveBg : 'transparent',
                          boxShadow: active ? glass.segActiveShadow : 'none',
                          color: active ? glass.segActiveInk : glass.muted,
                        }}
                        onClick={() => updatePrefs({ webtoonMaxWidth: w })}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 滑到底部自动下一话开关 */}
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: 13,
                color: glass.ink,
                cursor: 'pointer',
              }}
            >
              <span>滑到底部自动下一话</span>
              <input
                type="checkbox"
                checked={autoNextEnabled}
                onChange={(e) => updatePrefs({ autoNextChapter: e.target.checked })}
              />
            </label>

            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13, color: glass.ink, cursor: 'pointer' }}>
              <span>清晰增强</span>
              <input type="checkbox" checked={clarity} onChange={toggleClarity} />
            </label>

            {/* MangaDex 画质开关 */}
            {manifest?.remoteResolver?.provider === 'mangadex' ? (
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: 13,
                  color: glass.ink,
                  cursor: 'pointer',
                }}
              >
                <span>省流画质（加载更快）</span>
                <input
                  type="checkbox"
                  checked={prefs.dataSaver}
                  onChange={(e) => updatePrefs({ dataSaver: e.target.checked })}
                />
              </label>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 磨砂玻璃章节目录抽屉（非模糊轻遮罩，后方漫图于玻璃边缘自然折射） */}
      {tocOpen ? (
        <ComicDirectory
          flatSections={flatSections} activeCard={activeCard} activeGlobalIndex={activeGlobalIndex}
          bookmarkedCardIds={bookmarkedCardIds} completedCardIds={completedCardIds}
          glass={glass} onClose={closeToc} onNavigateSection={onNavigateSection} onOpenQuiz={onOpenQuiz}
          title={book.title} drawerStyle={{
            ...getWebFrostedSurfaceCss(glass, 'sideDrawer'), ...webGlassBlur,
            color: glass.ink, borderRight: `1px solid ${chromeRim}`,
          }}
        />
      ) : null}
    </div>
  );
}
