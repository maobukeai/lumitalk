import React from 'react';
import type { KnowledgeItem } from '../../domain/types';
import type {
  EnhancedBookChapterSummary,
  EnhancedBookShelfItem,
} from '../../domain/libraryEngine';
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
  readonly onSetFontSize: (size: number) => void;
  readonly onSetLineHeight: (preset: ReaderLineHeightPreset) => void;
  readonly onSetFontFamily: (preset: ReaderFontFamilyPreset) => void;
  readonly onToggleNightMode: () => void;
  readonly onToggleBookmark: () => void;
  readonly onOpenSearch: () => void;
  readonly onStepSearchHit: (delta: -1 | 1) => void;
  readonly onClearSearchLocate: () => void;
  readonly onToggleAudiobook: () => void;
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
}

/**
 * Native 端占位：实际 Native 端由 app/book/[id].tsx 渲染原生沉浸阅读视图，
 * Web 端由同目录的 WeReadFoliateReader.web.tsx 接管并运行真实 foliate-js 引擎。
 */
export function WeReadFoliateReader(
  _props: WeReadFoliateReaderProps
): React.JSX.Element | null {
  return null;
}
