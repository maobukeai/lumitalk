import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  attachStorageBridge,
  installWebViewLocalStorageShim,
  seedWebViewStorage,
} from './readerWebViewStorageShim';
import {
  setWebViewHostThemeMode,
  type UiThemeMode,
} from './readerWebViewThemeShim';
import type { KnowledgeItem, UiPreset } from '../../../domain/types';
import type {
  EnhancedBookChapterSummary,
  EnhancedBookShelfItem,
} from '../../../domain/libraryEngine';
import type { WebnovelDirectory } from '../../../domain/webnovelDirectory';
import type {
  ReaderFontFamilyPreset,
  ReaderLineHeightPreset,
  ReadingNoteItem,
} from '../../../state/useAppStore';
import type {
  WeReadFlatSection,
  WeReadSearchLocateState,
} from '../WeReadFoliateReader';
import type {
  HighlightColorKey,
  HighlightStyleKey,
} from '../readerVisualPrefs';

// 安装内存 + 桥接同步的 localStorage 垫片（避免 Android WebView file:// 下 domStorage 缺失或抛异常）
installWebViewLocalStorageShim();

// 内联加载 foliate-js 引擎（注册 <foliate-view> 并暴露 Overlayer），零 HTTP 依赖、100% 离线可用
import '../../../../public/vendor/foliate-js/view.js';
import { Overlayer } from '../../../../public/vendor/foliate-js/overlayer.js';

(
  globalThis as unknown as {
    __LUMITALK_FOLIATE_PRELOADED__?: { Overlayer: unknown };
  }
).__LUMITALK_FOLIATE_PRELOADED__ = { Overlayer };

import { WeReadFoliateReader } from '../WeReadFoliateReader.web';

interface SlimChapter {
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  cardIds: string[];
}

interface BookPayload {
  book: Omit<EnhancedBookShelfItem, 'chapters'> & { chapters: SlimChapter[] };
  flatSections: Array<{
    card: KnowledgeItem;
    chapterId: string;
    globalIndex: number;
    indexInChapter: number;
  }>;
  webnovelDirectory: WebnovelDirectory | null;
}

function hydrateBookPayload(payload: BookPayload): {
  book: EnhancedBookShelfItem;
  flatSections: WeReadFlatSection[];
  webnovelDirectory: WebnovelDirectory | null;
} {
  const cardById = new Map<string, KnowledgeItem>();
  for (const sec of payload.flatSections) {
    cardById.set(sec.card.id, sec.card);
  }
  const chapterById = new Map<string, EnhancedBookChapterSummary>();
  const chapters: EnhancedBookChapterSummary[] = payload.book.chapters.map((ch) => {
    const cards = ch.cardIds
      .map((id) => cardById.get(id))
      .filter((c): c is KnowledgeItem => Boolean(c));
    const hydrated = {
      chapterId: ch.chapterId,
      chapterIndex: ch.chapterIndex,
      chapterTitle: ch.chapterTitle,
      cards,
    } as EnhancedBookChapterSummary;
    chapterById.set(ch.chapterId, hydrated);
    return hydrated;
  });
  const book = {
    ...payload.book,
    chapters,
  } as EnhancedBookShelfItem;
  const flatSections: WeReadFlatSection[] = payload.flatSections
    .map((sec) => {
      const chapter = chapterById.get(sec.chapterId);
      if (!chapter) return null;
      return {
        card: sec.card,
        chapter,
        globalIndex: sec.globalIndex,
        indexInChapter: sec.indexInChapter,
      };
    })
    .filter((s): s is WeReadFlatSection => s !== null);
  return {
    book,
    flatSections,
    webnovelDirectory: payload.webnovelDirectory,
  };
}

interface DynamicPropsPayload {
  activeCardId: string;
  activeChapterId: string;
  activeGlobalIndex: number;
  readerFontSize: number;
  readerLineHeight: ReaderLineHeightPreset;
  readerFontFamily: ReaderFontFamilyPreset;
  readerNightMode: boolean;
  safeAreaTop?: number;
  chromeSafeAreaTop?: number;
  safeAreaBottom?: number;
  bookmarkedCardIds: string[];
  completedCardIds: string[];
  bookReadingNotes: ReadingNoteItem[];
  audiobookOpen: boolean;
  audiobookParagraphIndex: number;
  audiobookSpeaking: boolean;
  locateSpeakingNonce?: number;
  modalOpen?: boolean;
  searchLocate: WeReadSearchLocateState | null;
  initialTocOpen?: boolean;
  initialReadingAnchor?: import('../../../domain/readingAnchor').ReadingAnchor;
  canRefineChapter: boolean;
  distillingChapter: boolean;
  webnovelContinuation?: {
    loadedChapters: number;
    totalChapters: number | null;
    hasMore: boolean;
    loading: boolean;
    error: string | null;
  } | null;
  webnovelPendingChapterIndex?: number | null;
  hostThemeMode?: UiThemeMode;
  hostPreset?: UiPreset;
}

interface BridgeState {
  bookData: {
    book: EnhancedBookShelfItem;
    flatSections: WeReadFlatSection[];
    webnovelDirectory: WebnovelDirectory | null;
  } | null;
  dyn: DynamicPropsPayload | null;
}

type HostMessage =
  | {
      type: 'init';
      storageSeed?: Record<string, string | null | undefined>;
      hostThemeMode?: UiThemeMode;
      hostPreset?: UiPreset;
      bookData: BookPayload;
      dyn: DynamicPropsPayload;
    }
  | {
      type: 'syncBook';
      bookData: BookPayload;
      dyn: DynamicPropsPayload;
    }
  | {
      type: 'syncProps';
      dyn: DynamicPropsPayload;
    }
  | {
      type: 'patchDyn';
      patch: Partial<DynamicPropsPayload>;
    }
  | {
      type: 'resolvePromise';
      requestId: number;
      result: unknown;
    }
  | {
      type: 'handleBack';
      requestId: number;
    };

const pendingRequests = new Map<number, (val: unknown) => void>();
let reqSeq = 1;

function postToHost(payload: Record<string, unknown>): void {
  const rn = (
    window as unknown as {
      ReactNativeWebView?: { postMessage?: (s: string) => void };
    }
  ).ReactNativeWebView;
  if (typeof rn?.postMessage === 'function') {
    try {
      rn.postMessage(JSON.stringify(payload));
    } catch {
      // ignore serialization failure
    }
  }
}

attachStorageBridge(postToHost);

function callHostAsync<T>(event: string, args: Record<string, unknown>): Promise<T> {
  const requestId = reqSeq++;
  return new Promise<T>((resolve) => {
    pendingRequests.set(requestId, (val) => resolve(val as T));
    postToHost({ type: 'event', event, requestId, args });
  });
}

function sendHostEvent(event: string, args?: Record<string, unknown>): void {
  postToHost({ type: 'event', event, args: args ?? {} });
}

let stateSetter: ((next: BridgeState) => void) | null = null;
let latestState: BridgeState = { bookData: null, dyn: null };
let hasMountedReader = false;

function hasVisibleOverlay(): boolean {
  const selectors = [
    'button[aria-label="关闭排版面板"]',
    'button[aria-label="关闭写想法"]',
    'button[aria-label="关闭查找条"]',
    'button[aria-label="关闭"]',
  ];
  for (const sel of selectors) {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) continue;
    const style = window.getComputedStyle(el);
    if (style.visibility !== 'hidden' && style.display !== 'none' && el.offsetParent !== null) {
      return true;
    }
  }
  const sel = window.getSelection();
  return Boolean(sel && !sel.isCollapsed);
}

function applyHostMessage(raw: HostMessage): void {
  if (!raw || typeof raw !== 'object') return;

  if (raw.type === 'resolvePromise') {
    const resolver = pendingRequests.get(raw.requestId);
    if (resolver) {
      pendingRequests.delete(raw.requestId);
      resolver(raw.result);
    }
    return;
  }

  if (raw.type === 'handleBack') {
    const overlayOpen = hasVisibleOverlay();
    // 复用 WeReadFoliateReader 内置 Escape 逻辑，一次性干净关闭排版/目录/气泡/查找/写想法
    if (overlayOpen) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) sel.removeAllRanges();
    }
    postToHost({
      type: 'backHandled',
      requestId: raw.requestId,
      handled: overlayOpen,
    });
    return;
  }

  if (raw.type === 'init') {
    if (raw.storageSeed) seedWebViewStorage(raw.storageSeed);
    if (raw.hostThemeMode) setWebViewHostThemeMode(raw.hostThemeMode, raw.hostPreset);
    if (raw.dyn.hostThemeMode) setWebViewHostThemeMode(raw.dyn.hostThemeMode, raw.dyn.hostPreset);
    latestState = { bookData: hydrateBookPayload(raw.bookData), dyn: raw.dyn };
    stateSetter?.(latestState);
    return;
  }

  if (raw.type === 'syncBook') {
    if (raw.dyn.hostThemeMode) setWebViewHostThemeMode(raw.dyn.hostThemeMode, raw.dyn.hostPreset);
    latestState = { bookData: hydrateBookPayload(raw.bookData), dyn: raw.dyn };
    stateSetter?.(latestState);
    return;
  }

  if (raw.type === 'syncProps') {
    if (raw.dyn.hostThemeMode) setWebViewHostThemeMode(raw.dyn.hostThemeMode, raw.dyn.hostPreset);
    latestState = { bookData: latestState.bookData, dyn: raw.dyn };
    stateSetter?.(latestState);
    return;
  }

  if (raw.type === 'patchDyn' && latestState.dyn) {
    if (raw.patch.hostThemeMode) setWebViewHostThemeMode(raw.patch.hostThemeMode, raw.patch.hostPreset);
    latestState = {
      bookData: latestState.bookData,
      dyn: { ...latestState.dyn, ...raw.patch },
    };
    stateSetter?.(latestState);
  }
}

function ReaderWebViewHost(): React.JSX.Element {
  const [state, setState] = useState<BridgeState>(() => latestState);

  useEffect(() => {
    hasMountedReader = true;
    stateSetter = setState;
    setState(latestState);
    postToHost({ type: 'ready' });
    return () => {
      if (stateSetter === setState) stateSetter = null;
    };
  }, []);

  if (!state.bookData || !state.dyn) {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#6F7580',
          fontSize: 13,
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        正在加载阅读引擎…
      </div>
    );
  }

  const { book, flatSections, webnovelDirectory } = state.bookData;
  const { dyn } = state;

  const activeSection =
    flatSections.find((s) => s.card.id === dyn.activeCardId) ??
    flatSections[Math.min(Math.max(0, dyn.activeGlobalIndex), Math.max(0, flatSections.length - 1))];

  if (!activeSection) {
    return <div style={{ width: '100%', height: '100%' }} />;
  }

  const activeCard: KnowledgeItem = activeSection.card;
  const activeChapter: EnhancedBookChapterSummary = activeSection.chapter;
  const bookmarkedCardIds = new Set(dyn.bookmarkedCardIds);
  const completedCardIds = new Set(dyn.completedCardIds);

  return (
    <WeReadFoliateReader
      book={book}
      flatSections={flatSections}
      activeCard={activeCard}
      activeChapter={activeChapter}
      activeGlobalIndex={dyn.activeGlobalIndex}
      readerFontSize={dyn.readerFontSize}
      readerLineHeight={dyn.readerLineHeight}
      readerFontFamily={dyn.readerFontFamily}
      readerNightMode={dyn.readerNightMode}
      safeAreaTop={dyn.safeAreaTop}
      chromeSafeAreaTop={dyn.chromeSafeAreaTop}
      safeAreaBottom={dyn.safeAreaBottom}
      bookmarkedCardIds={bookmarkedCardIds}
      completedCardIds={completedCardIds}
      bookReadingNotes={dyn.bookReadingNotes}
      audiobookOpen={dyn.audiobookOpen}
      audiobookParagraphIndex={dyn.audiobookParagraphIndex}
      audiobookSpeaking={dyn.audiobookSpeaking}
      locateSpeakingNonce={dyn.locateSpeakingNonce}
      modalOpen={dyn.modalOpen}
      searchLocate={dyn.searchLocate}
      initialTocOpen={dyn.initialTocOpen}
      initialReadingAnchor={dyn.initialReadingAnchor}
      canRefineChapter={dyn.canRefineChapter}
      distillingChapter={dyn.distillingChapter}
      onBack={() => sendHostEvent('back')}
      onNavigateSection={(sec, opts) =>
        sendHostEvent('navigateSection', { cardId: sec.card.id, options: opts })
      }
      onSyncSectionFromEngine={(sec, markPreviousCardId) =>
        sendHostEvent('syncSectionFromEngine', {
          cardId: sec.card.id,
          markPreviousCardId: markPreviousCardId ?? null,
        })
      }
      onVisibleParagraphChange={(cardId, paragraphIndex, offset) =>
        sendHostEvent('visibleParagraphChange', { cardId, paragraphIndex, offset })
      }
      onSpeakingVisibilityChange={(inView) =>
        sendHostEvent('speakingVisibilityChange', { inView })
      }
      onStatusBarPreferenceChange={(statusState) =>
        sendHostEvent('statusBarChange', statusState)
      }
      onSetFontSize={(size) => {
        setState((prev) =>
          prev.dyn ? { ...prev, dyn: { ...prev.dyn, readerFontSize: size } } : prev
        );
        sendHostEvent('setFontSize', { size });
      }}
      onSetLineHeight={(preset) => {
        setState((prev) =>
          prev.dyn ? { ...prev, dyn: { ...prev.dyn, readerLineHeight: preset } } : prev
        );
        sendHostEvent('setLineHeight', { preset });
      }}
      onSetFontFamily={(preset) => {
        setState((prev) =>
          prev.dyn ? { ...prev, dyn: { ...prev.dyn, readerFontFamily: preset } } : prev
        );
        sendHostEvent('setFontFamily', { preset });
      }}
      onToggleNightMode={() => sendHostEvent('toggleNightMode')}
      onToggleBookmark={() => sendHostEvent('toggleBookmark')}
      onOpenSearch={() => sendHostEvent('openSearch')}
      onStepSearchHit={(delta) => sendHostEvent('stepSearchHit', { delta })}
      onClearSearchLocate={() => sendHostEvent('clearSearchLocate')}
      onToggleAudiobook={() => sendHostEvent('toggleAudiobook')}
      onJumpToAudiobookParagraph={(paragraphIndex) =>
        sendHostEvent('jumpToAudiobookParagraph', { paragraphIndex })
      }
      onAskAi={(passage, paraIdx) => sendHostEvent('askAi', { passage, paraIdx })}
      onPractice={(passage, paraIdx) => sendHostEvent('practice', { passage, paraIdx })}
      onSaveHighlightNote={(input: {
        cardId: string;
        passage: string;
        note: string;
        color: HighlightColorKey;
        style: HighlightStyleKey;
      }) => callHostAsync<ReadingNoteItem | null>('saveHighlightNote', { input })}
      onUpdateHighlightNote={(item, nextNote, color, style) =>
        callHostAsync<void>('updateHighlightNote', { item, nextNote, color, style })
      }
      onDeleteHighlightNote={(item) => callHostAsync<void>('deleteHighlightNote', { item })}
      onEditNoteInModal={(item) => sendHostEvent('editNoteInModal', { item })}
      onToggleLocalOnly={() => sendHostEvent('toggleLocalOnly')}
      onRequestDistillChapter={() => sendHostEvent('requestDistillChapter')}
      onOpenQuiz={() => sendHostEvent('openQuiz')}
      onMarkSectionRead={() => sendHostEvent('markSectionRead')}
      onShowToast={(msg, type) => sendHostEvent('showToast', { msg, type })}
      webnovelContinuation={
        dyn.webnovelContinuation
          ? {
              ...dyn.webnovelContinuation,
              onLoadMore: () => sendHostEvent('webnovelLoadMore'),
            }
          : null
      }
      webnovelDirectory={webnovelDirectory}
      webnovelPendingChapterIndex={dyn.webnovelPendingChapterIndex}
      onOpenWebnovelChapter={(chapterIndex) =>
        sendHostEvent('openWebnovelChapter', { chapterIndex })
      }
    />
  );
}

(
  window as unknown as {
    __LUMITALK_READER_BRIDGE__?: {
      receive: (msg: HostMessage) => void;
    };
  }
).__LUMITALK_READER_BRIDGE__ = {
  receive: applyHostMessage,
};

window.addEventListener('error', (event) => {
  if (!hasMountedReader) {
    postToHost({
      type: 'fatalError',
      message: event.message || String(event.error || 'Reader WebView error'),
    });
  }
});

window.addEventListener('unhandledrejection', (event) => {
  if (!hasMountedReader) {
    postToHost({
      type: 'fatalError',
      message: String(event.reason || 'Reader WebView unhandled rejection'),
    });
  }
});

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<ReaderWebViewHost />);
}
