import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { useFocusEffect } from 'expo-router';
import type { DomWebViewProps, DomWebViewRef } from '@expo/dom-webview';
import { useAppTheme } from '../useAppTheme';
import { readerDynamicPatch, readerNotesChange } from './readerBridgeUpdates';
import { packReaderBook, sameReaderBook, type ReaderBookData, type ReaderSection } from './readerBookData';
import { getNativePrefsStorage } from '../../infrastructure/storage/nativePrefsStorage';
import type { KnowledgeItem } from '../../domain/types';
import type { EnhancedBookChapterSummary } from '../../domain/libraryEngine';
import type {
  ReaderFontFamilyPreset,
  ReaderLineHeightPreset,
  ReadingNoteItem,
} from '../../state/useAppStore';
import { noteHighlight, type NoteHighlightAppearance } from '../../domain/noteHighlight';
import {
  READER_WEBVIEW_HTML,
  READER_WEBVIEW_HTML_HASH,
} from './generated/readerWebViewHtml';

export interface WeReadFlatSection {
  readonly card: KnowledgeItem;
  readonly chapter: EnhancedBookChapterSummary;
  readonly globalIndex: number;
  readonly indexInChapter: number;
}

export interface WeReadSearchLocateState {
  readonly cardId: string;
  readonly index: number;
  readonly offset?: number;
  readonly requestId?: number;
  readonly query: string;
  readonly totalHits: number;
  readonly scanning?: boolean;
  readonly hitIndex: number;
}

export interface WeReadWebnovelContinuation {
  readonly loadedChapters: number;
  readonly totalChapters: number | null;
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onLoadMore: () => void;
}

export interface WeReadFoliateReaderProps<Section extends ReaderSection = WeReadFlatSection> {
  readonly book: ReaderBookData['book'];
  readonly flatSections: readonly Section[];
  readonly activeCard: Section['card'];
  readonly activeChapter: Section['chapter'];
  readonly activeGlobalIndex: number;
  readonly readerFontSize: number;
  readonly readerLineHeight: ReaderLineHeightPreset;
  readonly readerFontFamily: ReaderFontFamilyPreset;
  readonly readerNightMode: boolean;
  /** 沉浸纸色全屏延伸时的顶部与底部安全区留白（dp），由外层 SafeAreaInsets 注入 */
  readonly safeAreaTop?: number;
  /** 菜单/抽屉展开时避让系统/模拟状态栏的顶部留白（dp），默认回退到 safeAreaTop */
  readonly chromeSafeAreaTop?: number;
  readonly safeAreaBottom?: number;
  readonly bookmarkedCardIds: ReadonlySet<string>;
  readonly completedCardIds: ReadonlySet<string>;
  readonly bookReadingNotes: readonly ReadingNoteItem[];
  readonly audiobookOpen: boolean;
  readonly audiobookParagraphIndex: number;
  readonly audiobookSpeaking: boolean;
  /** 递增该序号以主动把视口滚回当前朗读段落（用于「回到朗读处」） */
  readonly locateSpeakingNonce?: number;
  /** 是否有上层弹窗打开（打开时屏蔽键盘翻页快捷键，防止穿透） */
  readonly modalOpen?: boolean;
  readonly searchLocate: WeReadSearchLocateState | null;
  readonly initialTocOpen?: boolean;
  readonly initialReadingAnchor?: import('../../domain/readingAnchor').ReadingAnchor;
  readonly initialNoteId?: string;
  readonly canRefineChapter: boolean;
  readonly reviewPlan?: { readonly date: string | null; readonly saving: boolean } | null;
  readonly onReviewSection?: () => void;
  readonly distillingChapter: boolean;
  readonly onBack: () => void;
  readonly onNavigateSection: (
    section: Section,
    options?: { markPreviousRead?: boolean }
  ) => void;
  readonly onSyncSectionFromEngine: (
    section: Section,
    markPreviousCardId?: string | null
  ) => void;
  /** 同步当前页面最上方可见的正文段落索引，供点「朗读」时从当前正在看的页面起读 */
  readonly onVisibleParagraphChange?: (cardId: string, paragraphIndex: number, offset?: number, pagePercent?: number) => void;
  /** 汇报当前朗读段落是否仍在屏幕可见区内（false 时提示「回到朗读处」） */
  readonly onSpeakingVisibilityChange?: (inView: boolean) => void;
  /** 汇报阅读器沉浸状态栏偏好与菜单显隐状态，供宿主控制原生/模拟状态栏 */
  readonly onStatusBarPreferenceChange?: (state: {
    hideStatusBar: boolean;
    chromeVisible: boolean;
  }) => void;
  readonly onSetFontSize: (size: number) => void;
  readonly onSetLineHeight: (preset: ReaderLineHeightPreset) => void;
  readonly onSetFontFamily: (preset: ReaderFontFamilyPreset) => void;
  readonly onToggleNightMode: () => void;
  readonly onToggleBookmark: () => void;
  readonly onRemoveBookmark?: (cardId: string) => void;
  readonly onOpenSearch: () => void;
  readonly onStepSearchHit: (delta: -1 | 1) => void;
  readonly onClearSearchLocate: () => void;
  readonly onToggleAudiobook: () => void;
  readonly onJumpToAudiobookParagraph?: (paragraphIndex: number) => void;
  readonly onAskAi: (passage: string, paraIdx: number | null) => void;
  readonly onPractice: (passage?: string, paraIdx?: number | null) => void;
  readonly onSaveHighlightNote: (input: {
    cardId: string;
    passage: string;
    note: string;
    highlight: NoteHighlightAppearance;
  }) => Promise<ReadingNoteItem | null>;
  readonly onUpdateHighlightNote: (
    item: ReadingNoteItem,
    nextNote: string,
    highlight: NoteHighlightAppearance
  ) => Promise<boolean>;
  readonly onEditNoteInModal: (item: ReadingNoteItem, confirmDelete?: boolean) => void;
  readonly onToggleLocalOnly: () => void;
  readonly onRequestDistillChapter: () => void;
  readonly onOpenQuiz: () => void;
  readonly onMarkSectionRead: () => void;
  readonly onShowToast: (msg: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
  readonly webnovelContinuation?: WeReadWebnovelContinuation | null;
  /** 在线 TXT 网文的完整章节目录（仅元数据）；未提供时目录只列已载入章节 */
  readonly webnovelDirectory?: ReaderBookData['webnovelDirectory'];
  /** 正在按目录懒加载的章节序号（1-based），用于高亮“加载中” */
  readonly webnovelPendingChapterIndex?: number | null;
  /** 点击目录中尚未载入的章节：按批懒加载并跳转 */
  readonly onOpenWebnovelChapter?: (chapterIndex: number) => void;
}

const ALLOWED_READER_STORAGE_KEYS = new Set<string>([
  'lumitalk.reader.visualPrefs.v1',
]);

const READER_HTML_FILE_PREFIX = 'lumitalk-reader-';
const READER_HTML_FILE_NAME = `${READER_HTML_FILE_PREFIX}${READER_WEBVIEW_HTML_HASH}.html`;

let cachedHtmlUri: string | null = null;

function ensureCachedReaderHtmlUri(): string {
  if (cachedHtmlUri) {
    try {
      const existing = new File(cachedHtmlUri);
      if (existing.exists) return cachedHtmlUri;
    } catch {
      cachedHtmlUri = null;
    }
  }

  try {
    const cacheDir = new Directory(Paths.cache);
    if (cacheDir.exists) {
      for (const entry of cacheDir.list()) {
        const name = entry.uri.split(/[\\/]/).pop() ?? '';
        if (
          name !== READER_HTML_FILE_NAME &&
          name.startsWith(READER_HTML_FILE_PREFIX) &&
          name.endsWith('.html')
        ) {
          try {
            entry.delete();
          } catch {
            // ignore cleanup failure
          }
        }
      }
    }
  } catch {
    // ignore scan failure
  }

  const target = new File(Paths.cache, READER_HTML_FILE_NAME);
  // 文件名已包含内容 SHA-256 前缀，只需确认文件存在且非空即可（避免 UTF-16 length 与 UTF-8 字节数不等导致每次重写入盘）
  if (!target.exists || (target.size ?? 0) === 0) {
    target.write(READER_WEBVIEW_HTML, { encoding: 'utf8' });
  }
  cachedHtmlUri = target.uri;
  return target.uri;
}

function serializeForInject(payload: unknown): string {
  return JSON.stringify(payload)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function loadDomWebViewComponent(): React.ComponentType<
  DomWebViewProps & React.RefAttributes<DomWebViewRef>
> | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@expo/dom-webview') as {
      default?: React.ComponentType<DomWebViewProps & React.RefAttributes<DomWebViewRef>>;
      WebView?: React.ComponentType<DomWebViewProps & React.RefAttributes<DomWebViewRef>>;
    };
    return mod.default ?? mod.WebView ?? null;
  } catch {
    return null;
  }
}

function readSeededReaderStorage(): Record<string, string | null> {
  const storage = getNativePrefsStorage();
  const seed: Record<string, string | null> = {};
  for (const key of ALLOWED_READER_STORAGE_KEYS) {
    try {
      seed[key] = storage?.getItem(key) ?? null;
    } catch {
      seed[key] = null;
    }
  }
  return seed;
}

interface IncomingWebViewMessage {
  type?: string;
  event?: string;
  requestId?: number;
  handled?: boolean;
  key?: string;
  value?: string;
  message?: string;
  args?: Record<string, unknown>;
}

export function isDomWebViewAvailable(): boolean {
  return loadDomWebViewComponent() !== null;
}

/**
 * Native 端统一阅读器：通过内置 `@expo/dom-webview` 托管与 Web/桌面端完全一致的
 * `WeReadFoliateReader.web.tsx` + `foliate-js` 引擎，100% 离线、零本地 HTTP 服务。
 */
export function WeReadFoliateReader(
  props: WeReadFoliateReaderProps
): React.JSX.Element {
  const { theme: hostThemeMode, preset: hostPreset, palette } = useAppTheme();
  const DomWebView = useMemo(() => loadDomWebViewComponent(), []);
  const webViewRef = useRef<DomWebViewRef | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const [htmlUri, setHtmlUri] = useState<string | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [webViewReady, setWebViewReady] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const lastSyncRef = useRef<{
    source: ReaderBookData;
    dyn: Record<string, unknown> & { bookReadingNotes: readonly ReadingNoteItem[] };
    notesRevision: number;
  } | null>(null);
  const pendingBackResolversRef = useRef<Map<number, (handled: boolean) => void>>(new Map());
  const backReqSeqRef = useRef(1);

  useEffect(() => {
    try {
      const uri = ensureCachedReaderHtmlUri();
      setHtmlUri(uri);
      setInitError(null);
    } catch (err) {
      setInitError(
        err instanceof Error && err.message.trim()
          ? err.message
          : '无法初始化离线阅读引擎。'
      );
    }
  }, []);

  const pendingBackTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const source = useMemo<ReaderBookData>(() => ({
    book: props.book, flatSections: props.flatSections, webnovelDirectory: props.webnovelDirectory,
  }), [props.book, props.flatSections, props.webnovelDirectory]);

  const bookmarked = useMemo(() => Array.from(props.bookmarkedCardIds), [props.bookmarkedCardIds]);
  const completed = useMemo(() => Array.from(props.completedCardIds), [props.completedCardIds]);
  const dynPayload = useMemo(() => {
    const p = props;
    return {
      activeCardId: p.activeCard.id,
      activeChapterId: p.activeChapter.chapterId,
      activeGlobalIndex: p.activeGlobalIndex,
      readerFontSize: p.readerFontSize,
      readerLineHeight: p.readerLineHeight,
      readerFontFamily: p.readerFontFamily,
      readerNightMode: p.readerNightMode,
      safeAreaTop: p.safeAreaTop ?? 0,
      chromeSafeAreaTop: p.chromeSafeAreaTop ?? p.safeAreaTop ?? 0,
      safeAreaBottom: p.safeAreaBottom ?? 0,
      bookmarkedCardIds: bookmarked,
      completedCardIds: completed,
      bookReadingNotes: p.bookReadingNotes,
      audiobookOpen: p.audiobookOpen,
      audiobookParagraphIndex: p.audiobookParagraphIndex,
      audiobookSpeaking: p.audiobookSpeaking,
      locateSpeakingNonce: p.locateSpeakingNonce,
      modalOpen: p.modalOpen,
      searchLocate: p.searchLocate,
      canRefineChapter: p.canRefineChapter,
      reviewPlan: p.reviewPlan ?? null,
      distillingChapter: p.distillingChapter,
      webnovelContinuation: p.webnovelContinuation
        ? {
            loadedChapters: p.webnovelContinuation.loadedChapters,
            totalChapters: p.webnovelContinuation.totalChapters,
            hasMore: p.webnovelContinuation.hasMore,
            loading: p.webnovelContinuation.loading,
            error: p.webnovelContinuation.error,
          }
        : null,
      webnovelPendingChapterIndex: p.webnovelPendingChapterIndex ?? null,
      hostThemeMode,
      hostPreset,
    };
  }, [
    props.activeCard.id, props.activeChapter.chapterId, props.activeGlobalIndex,
    props.readerFontSize, props.readerLineHeight, props.readerFontFamily, props.readerNightMode,
    props.safeAreaTop, props.chromeSafeAreaTop, props.safeAreaBottom,
    bookmarked, completed, props.bookReadingNotes,
    props.audiobookOpen, props.audiobookParagraphIndex, props.audiobookSpeaking,
    props.locateSpeakingNonce, props.modalOpen, props.searchLocate, props.canRefineChapter, props.reviewPlan,
    props.distillingChapter, props.webnovelContinuation?.loadedChapters,
    props.webnovelContinuation?.totalChapters, props.webnovelContinuation?.hasMore,
    props.webnovelContinuation?.loading, props.webnovelContinuation?.error,
    props.webnovelPendingChapterIndex, hostThemeMode, hostPreset,
  ]);

  const postToWebView = useCallback((message: Record<string, unknown>) => {
    const ref = webViewRef.current;
    if (!ref) return;
    const json = serializeForInject(message);
    ref.injectJavaScript(
      `window.__LUMITALK_READER_BRIDGE__ && window.__LUMITALK_READER_BRIDGE__.receive(${json}); true;`
    );
  }, []);

  useEffect(() => {
    if (!webViewReady) return;
    const previous = lastSyncRef.current;
    if (!previous || !sameReaderBook(previous.source, source)) {
      lastSyncRef.current = { source, dyn: dynPayload, notesRevision: 0 };
      // 阅读锚点、目录和笔记入口只用于打开书籍。进度回写时不应重新定位。
      const { initialTocOpen, initialReadingAnchor, initialNoteId } = propsRef.current;
      postToWebView({
        ...(previous ? { type: 'syncBook' } : {
          type: 'init', storageSeed: readSeededReaderStorage(), hostThemeMode, hostPreset,
        }),
        bookData: packReaderBook(source),
        dyn: { ...dynPayload, initialTocOpen, initialReadingAnchor, initialNoteId },
      });
      return;
    }
    const patch = readerDynamicPatch(previous.dyn, dynPayload);
    if (!patch) {
      previous.source = source;
      return;
    }
    let notesRevision = previous.notesRevision;
    let notesChange;
    if (patch.bookReadingNotes) {
      notesChange = readerNotesChange(previous.dyn.bookReadingNotes, dynPayload.bookReadingNotes, notesRevision);
      if (notesChange) delete patch.bookReadingNotes;
      patch.notesRevision = ++notesRevision;
    }
    lastSyncRef.current = { source, dyn: dynPayload, notesRevision };
    postToWebView({ type: 'patchDyn', patch, notesChange });
  }, [webViewReady, source, dynPayload, postToWebView, hostThemeMode, hostPreset]);

  // Android 物理返回键：优先关闭阅读器内抽屉/排版浮层，再退回上一页
  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'android') return;
    const timers = pendingBackTimersRef.current;
    const resolvers = pendingBackResolversRef.current;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (propsRef.current.modalOpen) return false;
      if (resolvers.size > 0) return true;
      if (!webViewReady || !webViewRef.current) {
        propsRef.current.onBack();
        return true;
      }
      const requestId = backReqSeqRef.current++;
      let settled = false;
      const timeout = setTimeout(() => {
        pendingBackTimersRef.current.delete(timeout);
        if (settled) return;
        settled = true;
        pendingBackResolversRef.current.delete(requestId);
        propsRef.current.onBack();
      }, 260);
      pendingBackTimersRef.current.add(timeout);
      pendingBackResolversRef.current.set(requestId, (handled) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        pendingBackTimersRef.current.delete(timeout);
        if (!handled) propsRef.current.onBack();
      });
      postToWebView({ type: 'handleBack', requestId });
      return true;
    });
    return () => {
      sub.remove();
      for (const t of timers) clearTimeout(t);
      timers.clear();
      resolvers.clear();
    };
  }, [webViewReady, postToWebView]));

  const handleMessage = useCallback(
    (event: { nativeEvent: { data: string } }) => {
      let msg: IncomingWebViewMessage;
      try {
        msg = JSON.parse(event.nativeEvent.data) as IncomingWebViewMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ready') {
        setWebViewReady(true);
        return;
      }

      if (msg.type === 'refreshNotes') {
        const latest = lastSyncRef.current;
        if (latest) postToWebView({ type: 'patchDyn', patch: {
          bookReadingNotes: latest.dyn.bookReadingNotes, notesRevision: latest.notesRevision,
        } });
        return;
      }

      if (msg.type === 'backHandled' && typeof msg.requestId === 'number') {
        const resolver = pendingBackResolversRef.current.get(msg.requestId);
        if (resolver) {
          pendingBackResolversRef.current.delete(msg.requestId);
          resolver(msg.handled === true);
        }
        return;
      }

      if (msg.type === 'storageSet') {
        if (
          typeof msg.key === 'string' &&
          ALLOWED_READER_STORAGE_KEYS.has(msg.key) &&
          typeof msg.value === 'string' &&
          msg.value.length <= 262_144
        ) {
          try {
            getNativePrefsStorage()?.setItem(msg.key, msg.value);
          } catch {
            // ignore native prefs write error
          }
        }
        return;
      }

      if (msg.type === 'storageRemove') {
        if (typeof msg.key === 'string' && ALLOWED_READER_STORAGE_KEYS.has(msg.key)) {
          try {
            getNativePrefsStorage()?.removeItem(msg.key);
          } catch {
            // ignore native prefs remove error
          }
        }
        return;
      }

      if (msg.type === 'fatalError') {
        if (typeof msg.message === 'string' && msg.message.trim()) {
          setInitError(msg.message.trim());
        }
        return;
      }

      if (msg.type !== 'event' || typeof msg.event !== 'string') return;
      const args = msg.args ?? {};
      const p = propsRef.current;

      switch (msg.event) {
        case 'back':
          p.onBack();
          break;
        case 'navigateSection': {
          const cardId = typeof args.cardId === 'string' ? args.cardId : '';
          const sec = p.flatSections.find((s) => s.card.id === cardId);
          if (sec) {
            p.onNavigateSection(
              sec,
              args.options && typeof args.options === 'object'
                ? (args.options as { markPreviousRead?: boolean })
                : undefined
            );
          }
          break;
        }
        case 'syncSectionFromEngine': {
          const cardId = typeof args.cardId === 'string' ? args.cardId : '';
          const sec = p.flatSections.find((s) => s.card.id === cardId);
          if (sec) {
            p.onSyncSectionFromEngine(
              sec,
              typeof args.markPreviousCardId === 'string'
                ? args.markPreviousCardId
                : null
            );
          }
          break;
        }
        case 'visibleParagraphChange':
          if (typeof args.cardId === 'string' && typeof args.paragraphIndex === 'number') {
            p.onVisibleParagraphChange?.(args.cardId, args.paragraphIndex,
              typeof args.offset === 'number' ? args.offset : 0,
              typeof args.pagePercent === 'number' ? args.pagePercent : undefined);
          }
          break;
        case 'speakingVisibilityChange':
          if (typeof args.inView === 'boolean') {
            p.onSpeakingVisibilityChange?.(args.inView);
          }
          break;
        case 'statusBarChange':
          if (
            typeof args.hideStatusBar === 'boolean' &&
            typeof args.chromeVisible === 'boolean'
          ) {
            p.onStatusBarPreferenceChange?.({
              hideStatusBar: args.hideStatusBar,
              chromeVisible: args.chromeVisible,
            });
          }
          break;
        case 'setFontSize':
          if (typeof args.size === 'number') p.onSetFontSize(args.size);
          break;
        case 'setLineHeight':
          if (typeof args.preset === 'string') {
            p.onSetLineHeight(args.preset as ReaderLineHeightPreset);
          }
          break;
        case 'setFontFamily':
          if (typeof args.preset === 'string') {
            p.onSetFontFamily(args.preset as ReaderFontFamilyPreset);
          }
          break;
        case 'toggleNightMode':
          p.onToggleNightMode();
          break;
        case 'toggleBookmark':
          p.onToggleBookmark();
          break;
        case 'removeBookmark': {
          const id = args.cardId;
          if (typeof id === 'string' && p.bookmarkedCardIds.has(id) && p.flatSections.some(s => s.card.id === id)) {
            p.onRemoveBookmark?.(id);
          }
          break;
        }
        case 'openSearch':
          p.onOpenSearch();
          break;
        case 'stepSearchHit':
          if (args.delta === -1 || args.delta === 1) p.onStepSearchHit(args.delta);
          break;
        case 'clearSearchLocate':
          p.onClearSearchLocate();
          break;
        case 'toggleAudiobook':
          p.onToggleAudiobook();
          break;
        case 'jumpToAudiobookParagraph':
          if (typeof args.paragraphIndex === 'number') {
            p.onJumpToAudiobookParagraph?.(args.paragraphIndex);
          }
          break;
        case 'askAi':
          if (typeof args.passage === 'string') {
            p.onAskAi(
              args.passage,
              typeof args.paraIdx === 'number' ? args.paraIdx : null
            );
          }
          break;
        case 'practice':
          p.onPractice(
            typeof args.passage === 'string' ? args.passage : undefined,
            typeof args.paraIdx === 'number' ? args.paraIdx : null
          );
          break;
        case 'saveHighlightNote': {
          const requestId = typeof msg.requestId === 'number' ? msg.requestId : null;
          const input = args.input as Parameters<WeReadFoliateReaderProps['onSaveHighlightNote']>[0] | undefined;
          if (!input || typeof input !== 'object') {
            if (requestId !== null) {
              postToWebView({ type: 'resolvePromise', requestId, result: null });
            }
            break;
          }
          void p
            .onSaveHighlightNote(input)
            .then((saved) => {
              if (requestId !== null) {
                postToWebView({ type: 'resolvePromise', requestId, result: saved });
              }
            })
            .catch(() => {
              if (requestId !== null) {
                postToWebView({ type: 'resolvePromise', requestId, result: null });
              }
            });
          break;
        }
        case 'updateHighlightNote': {
          const requestId = typeof msg.requestId === 'number' ? msg.requestId : null;
          const item = args.item as ReadingNoteItem | undefined;
          const nextNote = typeof args.nextNote === 'string' ? args.nextNote : '';
          const highlight = noteHighlight(args.highlight);
          const reply = (result: boolean) => {
            if (requestId !== null) postToWebView({ type: 'resolvePromise', requestId, result });
          };
          if (item && typeof item === 'object' && highlight) {
            void p.onUpdateHighlightNote(item, nextNote, highlight).then(reply, () => reply(false));
          } else {
            reply(false);
          }
          break;
        }
        case 'editNoteInModal':
          if (args.item && typeof args.item === 'object') {
            p.onEditNoteInModal(args.item as ReadingNoteItem, args.confirmDelete === true);
          }
          break;
        case 'toggleLocalOnly':
          p.onToggleLocalOnly();
          break;
        case 'requestDistillChapter':
          p.onRequestDistillChapter();
          break;
        case 'openQuiz':
          p.onOpenQuiz();
          break;
        case 'reviewSection':
          if (p.reviewPlan && !p.reviewPlan.saving && args.cardId === p.activeCard.id &&
              args.date === p.reviewPlan.date) {
            p.onReviewSection?.();
          }
          break;
        case 'markSectionRead':
          p.onMarkSectionRead();
          break;
        case 'showToast':
          if (typeof args.msg === 'string') {
            p.onShowToast(
              args.msg,
              args.type === 'success' || args.type === 'warning' || args.type === 'error'
                ? args.type
                : 'info'
            );
          }
          break;
        case 'webnovelLoadMore':
          p.webnovelContinuation?.onLoadMore();
          break;
        case 'openWebnovelChapter':
          if (typeof args.chapterIndex === 'number') {
            p.onOpenWebnovelChapter?.(args.chapterIndex);
          }
          break;
        default:
          break;
      }
    },
    [postToWebView]
  );

  const handleProcessGone = useCallback(() => {
    setWebViewReady(false);
    lastSyncRef.current = null;
    setReloadKey((k) => k + 1);
  }, []);

  if (!DomWebView) {
    return (
      <View style={[styles.fallback, { backgroundColor: palette.canvas }]}>
        <Text style={[styles.fallbackText, { color: palette.muted }]}>
          当前运行环境不支持内置阅读引擎组件
        </Text>
      </View>
    );
  }

  if (initError) {
    return (
      <View style={[styles.fallback, { backgroundColor: palette.canvas }]}>
        <Text style={[styles.fallbackText, { color: palette.muted }]}>
          阅读器加载失败：{initError}
        </Text>
      </View>
    );
  }

  if (!htmlUri) {
    return (
      <View style={[styles.fallback, { backgroundColor: palette.canvas }]}>
        <ActivityIndicator color={palette.pine} />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <DomWebView
        key={reloadKey}
        ref={webViewRef}
        source={{ uri: htmlUri }}
        style={styles.webview}
        containerStyle={styles.webviewContainer}
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled
        bounces={false}
        useExpoModulesBridge={false}
        onMessage={handleMessage}
        onRenderProcessGone={handleProcessGone}
        onContentProcessDidTerminate={handleProcessGone}
      />
      {!webViewReady ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            styles.loadingOverlay,
            { backgroundColor: props.readerNightMode ? '#1C1D1F' : '#F7F1E4' },
          ]}
        >
          <ActivityIndicator color={palette.pine} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    width: '100%',
    height: '100%',
    position: 'relative',
  },
  webviewContainer: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
  webview: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: 'transparent',
  },
  loadingOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  fallbackText: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 22,
  },
});
