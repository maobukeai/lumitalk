import React from 'react';
import { useAppTheme } from '../useAppTheme';
import type { KnowledgeItem } from '../../domain/types';
import type {
  EnhancedBookChapterSummary,
  EnhancedBookShelfItem,
} from '../../domain/libraryEngine';
import type { WebnovelDirectory } from '../../domain/webnovelDirectory';
import type {
  ReaderFontFamilyPreset,
  ReaderLineHeightPreset,
  ReadingNoteItem,
} from '../../state/useAppStore';
import type {
  HighlightColorKey,
  HighlightStyleKey,
} from './readerVisualPrefs';

export interface WeReadFlatSection {
  readonly card: KnowledgeItem;
  readonly chapter: EnhancedBookChapterSummary;
  readonly globalIndex: number;
  readonly indexInChapter: number;
}

export interface WeReadSearchLocateState {
  readonly cardId: string;
  readonly index: number;
  readonly query: string;
  readonly totalHits: number;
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

export interface WeReadFoliateReaderProps {
  readonly book: EnhancedBookShelfItem;
  readonly flatSections: readonly WeReadFlatSection[];
  readonly activeCard: KnowledgeItem;
  readonly activeChapter: EnhancedBookChapterSummary;
  readonly activeGlobalIndex: number;
  readonly readerFontSize: number;
  readonly readerLineHeight: ReaderLineHeightPreset;
  readonly readerFontFamily: ReaderFontFamilyPreset;
  readonly readerNightMode: boolean;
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
  readonly canRefineChapter: boolean;
  readonly distillingChapter: boolean;
  readonly onBack: () => void;
  readonly onNavigateSection: (
    section: WeReadFlatSection,
    options?: { markPreviousRead?: boolean }
  ) => void;
  readonly onSyncSectionFromEngine: (
    section: WeReadFlatSection,
    markPreviousCardId?: string | null
  ) => void;
  /** 同步当前页面最上方可见的正文段落索引，供点「朗读」时从当前正在看的页面起读 */
  readonly onVisibleParagraphChange?: (cardId: string, paragraphIndex: number) => void;
  /** 汇报当前朗读段落是否仍在屏幕可见区内（false 时提示「回到朗读处」） */
  readonly onSpeakingVisibilityChange?: (inView: boolean) => void;
  readonly onSetFontSize: (size: number) => void;
  readonly onSetLineHeight: (preset: ReaderLineHeightPreset) => void;
  readonly onSetFontFamily: (preset: ReaderFontFamilyPreset) => void;
  readonly onToggleNightMode: () => void;
  readonly onToggleBookmark: () => void;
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
    color: HighlightColorKey;
    style: HighlightStyleKey;
  }) => Promise<ReadingNoteItem | null>;
  readonly onUpdateHighlightNote: (
    item: ReadingNoteItem,
    nextNote: string,
    color: HighlightColorKey,
    style: HighlightStyleKey
  ) => Promise<void>;
  readonly onDeleteHighlightNote: (item: ReadingNoteItem) => Promise<void>;
  readonly onEditNoteInModal: (item: ReadingNoteItem) => void;
  readonly onToggleLocalOnly: () => void;
  readonly onRequestDistillChapter: () => void;
  readonly onOpenQuiz: () => void;
  readonly onMarkSectionRead: () => void;
  readonly onShowToast: (msg: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
  readonly webnovelContinuation?: WeReadWebnovelContinuation | null;
  /** 在线 TXT 网文的完整章节目录（仅元数据）；未提供时目录只列已载入章节 */
  readonly webnovelDirectory?: WebnovelDirectory | null;
  /** 正在按目录懒加载的章节序号（1-based），用于高亮“加载中” */
  readonly webnovelPendingChapterIndex?: number | null;
  /** 点击目录中尚未载入的章节：按批懒加载并跳转 */
  readonly onOpenWebnovelChapter?: (chapterIndex: number) => void;
}

/**
 * Native 端占位：实际 Native 端由 app/book/[id].tsx 渲染原生沉浸阅读视图，
 * Web 端由同目录的 WeReadFoliateReader.web.tsx 接管并运行真实 foliate-js 引擎。
 */
export function WeReadFoliateReader(
  _props: WeReadFoliateReaderProps
): React.JSX.Element | null {
  useAppTheme();
  return null;
}
