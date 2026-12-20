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

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveMangaDexChapterPages } from '../../infrastructure/bookSource/comicSourceParser';
import {
  getComicAssetUrl,
  revokeComicAssetUrlsForBook,
} from '../../infrastructure/storage/comicAssetStore';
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
  IconRefresh,
  IconScrollVertical,
  IconSinglePage,
  IconSliders,
  IconToc,
  IconZoomIn,
  IconZoomOut,
} from './ReaderIcons';

const COMIC_PREFS_STORAGE_KEY = 'lumitalk.comic.prefs.v1';
const COMIC_CSS_ID = 'lumitalk-comic-reader-css';

const CANVAS_THEMES: Record<
  ComicCanvasTheme,
  { label: string; bg: string; surface: string; ink: string; muted: string; border: string; accent: string }
> = {
  dark: {
    label: '暗夜影院',
    bg: '#0D0F12',
    surface: 'rgba(20, 23, 28, 0.92)',
    ink: '#F2F4F7',
    muted: '#9CA3AF',
    border: 'rgba(255, 255, 255, 0.11)',
    accent: '#2FA67A',
  },
  gray: {
    label: '中性影灰',
    bg: '#212429',
    surface: 'rgba(32, 36, 42, 0.94)',
    ink: '#F3F4F6',
    muted: '#A1A8B3',
    border: 'rgba(255, 255, 255, 0.12)',
    accent: '#2FA67A',
  },
  paper: {
    label: '柔白画纸',
    bg: '#F3F2ED',
    surface: 'rgba(255, 255, 255, 0.94)',
    ink: '#1A1E21',
    muted: '#66707A',
    border: 'rgba(15, 23, 42, 0.11)',
    accent: '#1E6B50',
  },
};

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
    const parsedGlobal = globalRaw ? (JSON.parse(globalRaw) as Partial<ComicReaderPrefs>) : {};
    const parsedBook = raw ? (JSON.parse(raw) as Partial<ComicReaderPrefs>) : {};
    return {
      ...fallback,
      canvasTheme: parsedGlobal.canvasTheme ?? fallback.canvasTheme,
      webtoonMaxWidth: parsedGlobal.webtoonMaxWidth ?? fallback.webtoonMaxWidth,
      dataSaver: parsedGlobal.dataSaver ?? fallback.dataSaver,
      ...parsedBook,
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
      })
    );
  } catch {
    // 忽略隐私模式写入失败
  }
}

const COMIC_READER_CSS = `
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
  top: 0;
  left: 0;
  right: 0;
  z-index: 40;
  height: 56px;
  padding: 0 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease;
}
.lt-comic-topbar.hidden {
  transform: translateY(-100%);
  opacity: 0;
  pointer-events: none;
}
.lt-comic-bottombar {
  position: fixed;
  left: 50%;
  bottom: 16px;
  z-index: 40;
  width: min(760px, calc(100vw - 24px));
  transform: translateX(-50%);
  border-radius: 18px;
  padding: 12px 16px 10px;
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.32);
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease;
}
.lt-comic-bottombar.hidden {
  transform: translate(-50%, 130%);
  opacity: 0;
  pointer-events: none;
}
.lt-comic-icon-btn {
  border: 0;
  background: transparent;
  color: inherit;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease;
}
.lt-comic-icon-btn:hover {
  background: rgba(128, 128, 128, 0.16);
}
.lt-comic-seg {
  position: relative;
  display: inline-grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  padding: 3px;
  border-radius: 12px;
  background: rgba(128, 128, 128, 0.14);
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
  height: 32px;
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
.lt-comic-slider {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 4px;
  border-radius: 999px;
  outline: none;
  cursor: pointer;
}
.lt-comic-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #2FA67A;
  border: 2px solid #FFFFFF;
  box-shadow: 0 1px 6px rgba(0, 0, 0, 0.35);
  cursor: pointer;
}
.lt-comic-drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
}
.lt-comic-drawer {
  width: min(360px, 86vw);
  height: 100%;
  display: flex;
  flex-direction: column;
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  box-shadow: 12px 0 36px rgba(0, 0, 0, 0.35);
}
.lt-comic-popover {
  position: fixed;
  right: 16px;
  bottom: 112px;
  z-index: 55;
  width: min(350px, calc(100vw - 24px));
  border-radius: 18px;
  padding: 16px;
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  box-shadow: 0 18px 46px rgba(0, 0, 0, 0.4);
}
.lt-comic-page-badge {
  position: fixed;
  right: 14px;
  bottom: 12px;
  z-index: 30;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.2px;
  pointer-events: none;
  backdrop-filter: blur(10px);
}
.lt-comic-alt-caption {
  max-width: 680px;
  margin: 10px auto 18px;
  padding: 8px 14px;
  border-radius: 10px;
  font-size: 12.5px;
  line-height: 1.6;
  text-align: center;
}
.lt-comic-end-card {
  width: 100%;
  max-width: 560px;
  margin: 28px auto 12px;
  padding: 20px;
  border-radius: 16px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}
.lt-comic-paged-end-bar {
  position: fixed;
  left: 50%;
  z-index: 36;
  transform: translateX(-50%);
  width: min(640px, calc(100vw - 24px));
  padding: 10px 14px;
  border-radius: 16px;
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.34);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  flex-wrap: wrap;
  cursor: default;
  transition: bottom 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}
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
  assetUrl?: string;
  className?: string;
  style?: React.CSSProperties;
  alt: string;
  onMeasure?: (index: number, width: number, height: number) => void;
}

function ComicSmartImage({
  page,
  assetUrl,
  className,
  style,
  alt,
  onMeasure,
}: ComicSmartImageProps) {
  const [stage, setStage] = useState<'primary' | 'proxy' | 'fallback' | 'failed'>('primary');
  const [loaded, setLoaded] = useState(false);

  const primarySrc = useMemo(() => {
    if (page.assetKey) return assetUrl ?? '';
    return resolveComicImageUrlForWeb(page.src);
  }, [assetUrl, page.assetKey, page.src]);

  useEffect(() => {
    setStage('primary');
    setLoaded(false);
  }, [primarySrc, page.index]);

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

  if (!effectiveSrc && stage !== 'failed') {
    return (
      <div
        style={{
          width: '100%',
          minHeight: 280,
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
      src={effectiveSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className={className}
      style={{
        ...style,
        opacity: loaded ? 1 : 0.35,
        transition: 'opacity 0.2s ease',
      }}
      onLoad={(e) => {
        setLoaded(true);
        const img = e.currentTarget;
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          onMeasure?.(page.index, img.naturalWidth, img.naturalHeight);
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

export function ComicReader({
  book,
  flatSections,
  activeCard,
  activeGlobalIndex,
  bookmarkedCardIds,
  completedCardIds,
  initialTocOpen,
  onBack,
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
  const [chromeVisible, setChromeVisible] = useState(true);
  const [tocOpen, setTocOpen] = useState(Boolean(initialTocOpen));
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [pages, setPages] = useState<ComicPageRef[]>(manifest?.pages ?? []);
  const [measuredDims, setMeasuredDims] = useState<
    Record<number, { width: number; height: number }>
  >({});
  const [assetUrls, setAssetUrls] = useState<Record<number, string>>({});
  const [loadingChapter, setLoadingChapter] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [currentPageIdx, setCurrentPageIdx] = useState(0);
  const [zoomScale, setZoomScale] = useState(1);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageNodeRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const wheelCooldownRef = useRef(0);
  const currentPageIdxRef = useRef(0);
  const restoredChapterIdRef = useRef<string | null>(null);
  const lastLoadedChapterIdRef = useRef<string | null>(null);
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
    return () => {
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
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const isSameChapter = lastLoadedChapterIdRef.current === activeCard.id;
    const isManualReload = reloadNonce !== lastReloadNonceRef.current;
    lastReloadNonceRef.current = reloadNonce;

    let desiredPage = currentPageIdxRef.current;
    if (!isSameChapter) {
      flushPendingProgressSave();
      lastLoadedChapterIdRef.current = activeCard.id;
      restoredChapterIdRef.current = null;
      const saved = loadComicPageProgress(book.id, activeCard.id);
      desiredPage = saved?.pageIndex ?? 0;
      setZoomScale(1);
      setMeasuredDims({});
      setAssetUrls({});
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
      restoredChapterIdRef.current = activeCard.id;
      if (!isSameChapter && targetIdx > 0) {
        pendingWebtoonScrollPageRef.current = targetIdx;
      }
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
        if (manifest.assetBookId) {
          const urls: Record<number, string> = {};
          for (let i = 0; i < manifest.pages.length; i += 1) {
            const p = manifest.pages[i]!;
            if (!p.assetKey) continue;
            const resolved = await getComicAssetUrl(manifest.assetBookId, p.assetKey);
            if (resolved && !cancelled) {
              urls[i] = resolved;
            }
          }
          if (!cancelled) setAssetUrls(urls);
        }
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
  }, [activeCard.id, book.id, flushPendingProgressSave, manifest, prefs.dataSaver, reloadNonce]);

  const enrichedPages = useMemo<ComicPageRef[]>(() => {
    return pages.map((p, idx) => {
      const dim = measuredDims[idx];
      if (!dim) return p;
      return {
        ...p,
        width: p.width ?? dim.width,
        height: p.height ?? dim.height,
      };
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
  }, [activeCard.id, effectiveMode, loadingChapter, pages.length]);

  // 持久化当前章节页码进度（翻页即时保存，条漫滚动 150ms 防抖保存）
  useEffect(() => {
    if (
      loadingChapter ||
      pages.length === 0 ||
      restoredChapterIdRef.current !== activeCard.id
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
  ]);

  // 阅读到 >= 70%（或最后 3 页）时静默预解析下一话 MangaDex 节点并预热前 2 页图片
  const shouldPreloadNext = Boolean(
    nextSection &&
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

  const handleMeasurePage = useCallback(
    (index: number, width: number, height: number) => {
      setMeasuredDims((prev) => {
        const cur = prev[index];
        if (cur && cur.width === width && cur.height === height) return prev;
        return { ...prev, [index]: { width, height } };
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
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (tocOpen || settingsOpen) {
        if (e.key === 'Escape') {
          setTocOpen(false);
          setSettingsOpen(false);
        }
        return;
      }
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
  ]);

  // 条漫模式下随滚动同步当前页码
  const handleWebtoonScroll = useCallback(() => {
    if (effectiveMode !== 'webtoon' || isProgrammaticScrollRef.current) return;
    const container = scrollContainerRef.current;
    if (!container || enrichedPages.length === 0) return;
    const rect = container.getBoundingClientRect();
    const probeY = rect.top + rect.height * 0.35;
    let bestIdx = currentPageIdx;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < enrichedPages.length; i += 1) {
      const node = pageNodeRefs.current.get(i);
      if (!node) continue;
      const r = node.getBoundingClientRect();
      if (r.top <= probeY && r.bottom >= probeY) {
        bestIdx = i;
        break;
      }
      const dist = Math.abs(r.top - probeY);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    if (bestIdx !== currentPageIdx) {
      setCurrentPageIdx(bestIdx);
    }
  }, [currentPageIdx, effectiveMode, enrichedPages.length]);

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

  // 翻页区三区点按（左 30% / 中 40% 切换工具栏 / 右 30%，按 RTL/LTR 自动映射上一页/下一页）
  const handlePagedClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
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
    [goNextSpread, goPrevSpread, prefs.direction]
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

  return (
    <div
      className="lt-comic-root"
      style={{ backgroundColor: theme.bg, color: theme.ink }}
      data-testid="comic-reader-root"
    >
      {/* 顶部悬浮工具栏 */}
      <header
        className={`lt-comic-topbar${chromeVisible ? '' : ' hidden'}`}
        style={{
          backgroundColor: theme.surface,
          borderBottom: `1px solid ${theme.border}`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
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
                fontSize: 14.5,
                fontWeight: 650,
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
                color: theme.muted,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {chapterDisplayTitle} · 第 {pageLabel} 页
            </div>
          </div>
        </div>

        {/* 桌面端顶栏快捷双模切换器 */}
        {isWideScreen ? (
          <div
            className="lt-comic-seg"
            style={{ width: 294 }}
            role="tablist"
            aria-label="漫画阅读模式"
          >
            <div
              className="lt-comic-seg-thumb"
              style={{
                width: `calc((100% - 6px) / ${modeOptions.length})`,
                backgroundColor: theme.accent,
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
                  style={{ color: active ? '#FFFFFF' : theme.ink }}
                  onClick={() => updatePrefs({ mode: opt.key })}
                >
                  {opt.icon}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          {effectiveMode !== 'webtoon' ? (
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
              style={{ width: 'auto', padding: '0 10px', gap: 5, fontSize: 12, fontWeight: 600 }}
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
            style={{ color: isBookmarked ? theme.accent : theme.ink }}
          >
            <IconBookmark size={18} filled={isBookmarked} />
          </button>

          <button
            type="button"
            className="lt-comic-icon-btn"
            onClick={() => {
              setSettingsOpen(false);
              setTocOpen(true);
            }}
            aria-label="章节目录"
            title="章节目录"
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
            style={{ color: settingsOpen ? theme.accent : theme.ink }}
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
            gap: 12,
            color: theme.muted,
          }}
        >
          <div style={{ fontSize: 15, fontWeight: 600, color: theme.ink }}>
            正在连接漫画图源节点…
          </div>
          <div style={{ fontSize: 12.5 }}>{chapterDisplayTitle}</div>
        </div>
      ) : loadError ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 14,
            padding: 24,
            textAlign: 'center',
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
              backgroundColor: theme.accent,
              color: '#FFFFFF',
              padding: '9px 20px',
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
      ) : effectiveMode === 'webtoon' ? (
        /* 模式 1：无间隙竖向条漫模式（国漫 / 韩漫） */
        <div
          ref={scrollContainerRef}
          className="lt-comic-stage-scroll"
          onScroll={handleWebtoonScroll}
          onClick={() => {
            setSettingsOpen(false);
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
              <div
                key={`${activeCard.id}-p-${idx}`}
                ref={(el) => {
                  if (el) pageNodeRefs.current.set(idx, el);
                  else pageNodeRefs.current.delete(idx);
                }}
                className="lt-comic-webtoon-page"
              >
                <ComicSmartImage
                  page={page}
                  assetUrl={assetUrls[idx]}
                  className="lt-comic-webtoon-img"
                  style={
                    page.width && page.height
                      ? { aspectRatio: `${page.width} / ${page.height}` }
                      : undefined
                  }
                  alt={page.alt || `${chapterDisplayTitle} 第 ${idx + 1} 页`}
                  onMeasure={handleMeasurePage}
                />
                {page.alt ? (
                  <div
                    className="lt-comic-alt-caption"
                    style={{
                      backgroundColor: theme.surface,
                      border: `1px solid ${theme.border}`,
                      color: theme.muted,
                    }}
                  >
                    {page.alt}
                  </div>
                ) : null}
              </div>
            ))}

            {/* 话末无缝切换下一话卡片 */}
            <div
              className="lt-comic-end-card"
              data-testid="comic-webtoon-end-bar"
              style={{
                backgroundColor: theme.surface,
                border: `1px solid ${theme.border}`,
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ fontSize: 13, color: theme.muted }}>
                本话已读完 · {chapterDisplayTitle}
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                {prevSection ? (
                  <button
                    type="button"
                    onClick={() => onNavigateSection(prevSection)}
                    style={{
                      border: `1px solid ${theme.border}`,
                      background: 'transparent',
                      color: theme.ink,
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
                {!isCompleted ? (
                  <button
                    type="button"
                    onClick={onMarkSectionRead}
                    style={{
                      border: `1px solid ${theme.border}`,
                      background: 'transparent',
                      color: theme.ink,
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
                      onMarkSectionRead();
                      onNavigateSection(nextSection, {
                        markPreviousRead: true,
                      });
                    }}
                    style={{
                      border: 'none',
                      backgroundColor: theme.accent,
                      color: '#FFFFFF',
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
                      继续下一话：{nextChapterTitle}
                    </span>
                    <IconChevronRight size={15} />
                  </button>
                ) : (
                  <span style={{ fontSize: 12.5, color: theme.muted }}>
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
            <div
              className="lt-comic-spread-frame"
              style={{
                transform: `scale(${zoomScale})`,
              }}
            >
              {activeSpread.displayOrderIndices.map((pIdx) => {
                const page = enrichedPages[pIdx];
                if (!page) return null;
                return (
                  <div
                    key={`${activeCard.id}-spread-p-${pIdx}`}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                    }}
                  >
                    <ComicSmartImage
                      page={page}
                      assetUrl={assetUrls[pIdx]}
                      className="lt-comic-paged-img"
                      style={imgFitStyle}
                      alt={page.alt || `${chapterDisplayTitle} 第 ${pIdx + 1} 页`}
                      onMeasure={handleMeasurePage}
                    />
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      )}

      {/* 翻页 / 双页对开末页无缝衔接工具条（独立于舞台避免嵌套交互元素） */}
      {isOnLastPagedSpread ? (
        <div
          className="lt-comic-paged-end-bar"
          data-testid="comic-paged-end-bar"
          style={{
            bottom: chromeVisible ? 116 : 24,
            backgroundColor: theme.surface,
            border: `1px solid ${theme.border}`,
            color: theme.ink,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {prevSection ? (
            <button
              type="button"
              onClick={() => onNavigateSection(prevSection)}
              style={{
                border: `1px solid ${theme.border}`,
                background: 'transparent',
                color: theme.ink,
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
                border: `1px solid ${theme.border}`,
                background: 'transparent',
                color: theme.ink,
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
                backgroundColor: theme.accent,
                color: '#FFFFFF',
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
            <span style={{ fontSize: 12.5, color: theme.muted }}>
              本话已读完 · 已是最新收录章节
            </span>
          )}
        </div>
      ) : null}

      {/* 沉浸态角落微页码角标（工具栏隐藏时依旧一眼可见页码与方向） */}
      {!chromeVisible && enrichedPages.length > 0 ? (
        <div
          className="lt-comic-page-badge"
          style={{
            backgroundColor: 'rgba(13, 15, 18, 0.72)',
            color: '#E5E7EB',
            border: '1px solid rgba(255,255,255,0.1)',
          }}
        >
          {pageLabel}
          {effectiveMode !== 'webtoon'
            ? prefs.direction === 'rtl'
              ? ' · 右→左'
              : ' · 左→右'
            : ' · 条漫'}
        </div>
      ) : null}

      {/* 底部悬浮进度条与快捷操作栏 */}
      <footer
        className={`lt-comic-bottombar${chromeVisible ? '' : ' hidden'}`}
        style={{
          backgroundColor: theme.surface,
          border: `1px solid ${theme.border}`,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 进度滑块行（RTL 日漫翻页时翻转滑块视觉方向，符合右→左阅读直觉） */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
          <button
            type="button"
            disabled={!hasPrevChapter}
            onClick={() =>
              hasPrevChapter && onNavigateSection(flatSections[activeGlobalIndex - 1]!)
            }
            style={{
              border: 'none',
              background: 'transparent',
              color: hasPrevChapter ? theme.ink : theme.muted,
              opacity: hasPrevChapter ? 1 : 0.4,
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
            className="lt-comic-slider"
            min={0}
            max={Math.max(0, enrichedPages.length - 1)}
            value={Math.min(currentPageIdx, Math.max(0, enrichedPages.length - 1))}
            onChange={(e) => jumpToPage(Number(e.target.value))}
            aria-label="漫画页码进度"
            style={{
              direction:
                effectiveMode !== 'webtoon' && prefs.direction === 'rtl'
                  ? 'rtl'
                  : 'ltr',
              background: `rgba(128,128,128,0.28)`,
            }}
          />

          <span
            style={{
              fontSize: 12,
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
              minWidth: 58,
              textAlign: 'center',
              color: theme.muted,
            }}
          >
            {pageLabel}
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
              color: hasNextChapter ? theme.ink : theme.muted,
              opacity: hasNextChapter ? 1 : 0.4,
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
            <div className="lt-comic-seg" style={{ flex: 1 }}>
              <div
                className="lt-comic-seg-thumb"
                style={{
                  width: `calc((100% - 6px) / ${modeOptions.length})`,
                  backgroundColor: theme.accent,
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
                    style={{ color: active ? '#FFFFFF' : theme.ink }}
                    onClick={() => updatePrefs({ mode: opt.key })}
                  >
                    {opt.icon}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div style={{ fontSize: 12, color: theme.muted }}>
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
                  fontSize: 11.5,
                  color: theme.muted,
                  minWidth: 40,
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
      </footer>

      {/* 看漫偏好设置浮层 */}
      {settingsOpen ? (
        <div
          className="lt-comic-popover"
          style={{
            backgroundColor: theme.surface,
            border: `1px solid ${theme.border}`,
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
            <span style={{ fontSize: 14, fontWeight: 700 }}>漫画排版与画布</span>
            <button
              type="button"
              className="lt-comic-icon-btn"
              onClick={() => setSettingsOpen(false)}
              aria-label="关闭设置"
            >
              <IconClose size={16} />
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* 阅读模式 */}
            <div>
              <div style={{ fontSize: 12, color: theme.muted, marginBottom: 6 }}>
                阅读模式
              </div>
              <div className="lt-comic-seg" style={{ width: '100%' }}>
                <div
                  className="lt-comic-seg-thumb"
                  style={{
                    width: `calc((100% - 6px) / ${modeOptions.length})`,
                    backgroundColor: theme.accent,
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
                      style={{ color: active ? '#FFFFFF' : theme.ink }}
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
                  <div style={{ fontSize: 12, color: theme.muted, marginBottom: 6 }}>
                    翻页方向
                  </div>
                  <div className="lt-comic-seg" style={{ width: '100%' }}>
                    <div
                      className="lt-comic-seg-thumb"
                      style={{
                        width: 'calc((100% - 6px) / 2)',
                        backgroundColor: theme.accent,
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
                          color: prefs.direction === dir ? '#FFFFFF' : theme.ink,
                        }}
                        onClick={() => updatePrefs({ direction: dir })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: 12, color: theme.muted, marginBottom: 6 }}>
                    画面适配
                  </div>
                  <div className="lt-comic-seg" style={{ width: '100%' }}>
                    <div
                      className="lt-comic-seg-thumb"
                      style={{
                        width: 'calc((100% - 6px) / 3)',
                        backgroundColor: theme.accent,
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
                          color: prefs.fit === fitKey ? '#FFFFFF' : theme.ink,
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
                <div style={{ fontSize: 12, color: theme.muted, marginBottom: 6 }}>
                  条漫版面宽度
                </div>
                <div className="lt-comic-seg" style={{ width: '100%' }}>
                  {(
                    [
                      [720, '紧凑'],
                      [820, '标准'],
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
                          backgroundColor: active ? theme.accent : 'transparent',
                          color: active ? '#FFFFFF' : theme.ink,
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

            {/* 画布底色 */}
            <div>
              <div style={{ fontSize: 12, color: theme.muted, marginBottom: 6 }}>
                阅读画布
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                {(Object.keys(CANVAS_THEMES) as ComicCanvasTheme[]).map((key) => {
                  const t = CANVAS_THEMES[key];
                  const active = prefs.canvasTheme === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => updatePrefs({ canvasTheme: key })}
                      style={{
                        border: active
                          ? `1.5px solid ${theme.accent}`
                          : `1px solid ${theme.border}`,
                        backgroundColor: t.bg,
                        color: t.ink,
                        borderRadius: 10,
                        padding: '8px 6px',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* MangaDex 画质开关 */}
            {manifest?.remoteResolver?.provider === 'mangadex' ? (
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: 13,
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

      {/* 章节目录抽屉 */}
      {tocOpen ? (
        <div
          className="lt-comic-drawer-backdrop"
          onClick={() => setTocOpen(false)}
        >
          <aside
            className="lt-comic-drawer"
            style={{
              backgroundColor: theme.surface,
              borderRight: `1px solid ${theme.border}`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                padding: '16px 16px 12px',
                borderBottom: `1px solid ${theme.border}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <div style={{ fontSize: 15, fontWeight: 700 }}>{book.title}</div>
                <div style={{ fontSize: 12, color: theme.muted, marginTop: 2 }}>
                  共 {flatSections.length} 话 / 卷
                </div>
              </div>
              <button
                type="button"
                className="lt-comic-icon-btn"
                onClick={() => setTocOpen(false)}
                aria-label="关闭目录"
              >
                <IconClose size={17} />
              </button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: 8 }}>
              {flatSections.map((sec, idx) => {
                const isActive = sec.card.id === activeCard.id;
                const done = completedCardIds.has(sec.card.id);
                const mark = bookmarkedCardIds.has(sec.card.id);
                return (
                  <button
                    key={sec.card.id}
                    type="button"
                    onClick={() => {
                      setTocOpen(false);
                      onNavigateSection(sec);
                    }}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      border: 'none',
                      backgroundColor: isActive
                        ? 'rgba(47, 166, 122, 0.16)'
                        : 'transparent',
                      color: isActive ? theme.accent : theme.ink,
                      borderRadius: 10,
                      padding: '11px 12px',
                      marginBottom: 2,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      cursor: 'pointer',
                      fontSize: 13.5,
                      fontWeight: isActive ? 650 : 450,
                    }}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {sec.card.chapterTitle || sec.card.title || `第 ${idx + 1} 话`}
                    </span>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        flexShrink: 0,
                        color: theme.muted,
                        fontSize: 11.5,
                      }}
                    >
                      {mark ? <IconBookmark size={13} filled /> : null}
                      {done ? <IconCheck size={14} /> : null}
                      {isActive ? <IconChevronDown size={13} /> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      ) : null}
    </div>
  );
}
