import React, { useEffect, useMemo, useState } from 'react';
import { applyReaderNotesChange, type ReaderNotesChange } from '../readerBridgeUpdates';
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
import type { UiPreset } from '../../../domain/types';
import { hydrateBookPayload, type BookPayload, type ReaderBookData } from '../readerBookData';
import type {
  ReaderFontFamilyPreset,
  ReaderLineHeightPreset,
  ReadingNoteItem,
} from '../../../state/useAppStore';
import type {
  WeReadFoliateReaderProps,
  WeReadSearchLocateState,
} from '../WeReadFoliateReader';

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
  notesRevision?: number;
  audiobookOpen: boolean;
  audiobookParagraphIndex: number;
  audiobookSpeaking: boolean;
  locateSpeakingNonce?: number;
  modalOpen?: boolean;
  searchLocate: WeReadSearchLocateState | null;
  initialTocOpen?: boolean;
  initialReadingAnchor?: import('../../../domain/readingAnchor').ReadingAnchor;
  initialNoteId?: string;
  canRefineChapter: boolean;
  reviewPlan?: WeReadFoliateReaderProps['reviewPlan'];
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
  bookData: ReaderBookData | null;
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
      notesChange?: ReaderNotesChange<ReadingNoteItem>;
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

// 保存回执丢失时恢复编辑，忽略超时后迟到的回执。重试沿用同一条笔记或同一精确划线。
function callHostAsync<T>(event: string, args: Record<string, unknown>, failure: T): Promise<T> {
  const requestId = reqSeq++;
  return new Promise<T>((resolve) => {
    const timeout = window.setTimeout(() => {
      if (!pendingRequests.delete(requestId)) return;
      sendHostEvent('showToast', { msg: '未收到保存结果，请先查看笔记再重试。', type: 'warning' });
      resolve(failure);
    }, 15_000);
    pendingRequests.set(requestId, val => {
      window.clearTimeout(timeout);
      resolve(val as T);
    });
    postToHost({ type: 'event', event, requestId, args });
  });
}

function sendHostEvent(event: string, args?: Record<string, unknown>): void {
  postToHost({ type: 'event', event, args: args ?? {} });
}

let stateSetter: ((next: BridgeState) => void) | null = null;
let latestState: BridgeState = { bookData: null, dyn: null };
let hasMountedReader = false;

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
    // 由阅读器按当前交互状态决定是否消费返回键，避免依赖按钮文案或 DOM 布局。
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    const handled = !window.dispatchEvent(escape);
    postToHost({ type: 'backHandled', requestId: raw.requestId, handled });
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
    const previous = latestState.dyn;
    const dyn = { ...previous, ...raw.patch };
    if (raw.notesChange) {
      const notes = applyReaderNotesChange(previous.bookReadingNotes, previous.notesRevision ?? 0, raw.notesChange);
      if (notes) dyn.bookReadingNotes = notes;
      else {
        // 进程重载或消息缺失时，不在过期列表上应用下标。
        dyn.notesRevision = previous.notesRevision;
        postToHost({ type: 'refreshNotes' });
      }
    }
    latestState = { bookData: latestState.bookData, dyn };
    stateSetter?.(latestState);
  }
}

function ReaderWebViewHost(): React.JSX.Element {
  const [state, setState] = useState<BridgeState>(() => latestState);
  const bookmarks = state.dyn?.bookmarkedCardIds;
  const completed = state.dyn?.completedCardIds;
  const bookmarkedCardIds = useMemo(() => new Set(bookmarks), [bookmarks]);
  const completedCardIds = useMemo(() => new Set(completed), [completed]);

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

  const atIndex = flatSections[Math.min(Math.max(0, dyn.activeGlobalIndex), Math.max(0, flatSections.length - 1))];
  const activeSection = atIndex?.card.id === dyn.activeCardId
    ? atIndex : flatSections.find(s => s.card.id === dyn.activeCardId) ?? atIndex;

  if (!activeSection) {
    return <div style={{ width: '100%', height: '100%' }} />;
  }

  const activeCard = activeSection.card;
  const activeChapter = activeSection.chapter;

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
      initialNoteId={dyn.initialNoteId}
      canRefineChapter={dyn.canRefineChapter}
      reviewPlan={dyn.reviewPlan}
      onReviewSection={() => sendHostEvent('reviewSection', { cardId: activeCard.id, date: dyn.reviewPlan?.date })}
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
      onVisibleParagraphChange={(cardId, paragraphIndex, offset, pagePercent) =>
        sendHostEvent('visibleParagraphChange', { cardId, paragraphIndex, offset, pagePercent })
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
      onRemoveBookmark={cardId => sendHostEvent('removeBookmark', { cardId })}
      onOpenSearch={() => sendHostEvent('openSearch')}
      onStepSearchHit={(delta) => sendHostEvent('stepSearchHit', { delta })}
      onClearSearchLocate={() => sendHostEvent('clearSearchLocate')}
      onToggleAudiobook={() => sendHostEvent('toggleAudiobook')}
      onJumpToAudiobookParagraph={(paragraphIndex) =>
        sendHostEvent('jumpToAudiobookParagraph', { paragraphIndex })
      }
      onAskAi={(passage, paraIdx) => sendHostEvent('askAi', { passage, paraIdx })}
      onPractice={(passage, paraIdx) => sendHostEvent('practice', { passage, paraIdx })}
      onSaveHighlightNote={input => callHostAsync<ReadingNoteItem | null>('saveHighlightNote', { input }, null)}
      onUpdateHighlightNote={(item, nextNote, highlight) =>
        callHostAsync<boolean>('updateHighlightNote', { item, nextNote, highlight }, false)
      }
      onEditNoteInModal={(item, confirmDelete) => sendHostEvent('editNoteInModal', { item, confirmDelete })}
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
