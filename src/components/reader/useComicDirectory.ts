import { useMemo, useState } from 'react';
import { localMatcher } from '../../application/librarySearch';
import type { ComicReaderProps } from './ComicReader';
import type { FrostedGlassTokens } from './frostedGlass';
import type { WeReadFlatSection } from './WeReadFoliateReader';

export type ComicDirectoryProps = Pick<ComicReaderProps, 'flatSections' | 'activeCard' |
  'activeGlobalIndex' | 'bookmarkedCardIds' | 'completedCardIds' | 'onOpenQuiz' | 'onNavigateSection'> & {
    glass: FrostedGlassTokens;
    onClose: () => void;
  };

export function comicDirectoryRows(
  sections: readonly WeReadFlatSection[],
  query: string,
  bookmarks: ReadonlySet<string> | null,
) {
  const match = localMatcher(query);
  if (!match && !bookmarks) return sections;
  return sections.filter(({ card, globalIndex }) => {
    if (bookmarks && !bookmarks.has(card.id)) return false;
    return !match || match(String(globalIndex + 1), card.chapterTitle, card.title, card.sectionTitle);
  });
}

export function comicDirectoryLabel({ card, globalIndex }: WeReadFlatSection) {
  return card.chapterTitle?.trim() || card.title.trim() || '第 ' + (globalIndex + 1) + ' 话';
}

/** 目录关闭时丢弃筛选状态。列表沿用原章节和全书索引，筛选后跳转不会错位。 */
export function useComicDirectory({ flatSections, bookmarkedCardIds, activeGlobalIndex }: ComicDirectoryProps) {
  const [query, setQuery] = useState('');
  const [marked, setMarked] = useState(false);
  const [locate, setLocate] = useState(0);
  const bookmarks = marked ? bookmarkedCardIds : null;
  const rows = useMemo(() => comicDirectoryRows(flatSections, query, bookmarks),
    [flatSections, query, bookmarks]);
  const filterKey = (marked ? '#' : '') + query.trim();
  const locateCurrent = () => {
    setMarked(false);
    setQuery('');
    setLocate(n => n + 1);
  };
  const empty = marked && !query.trim() ? '还没有书签' : '没有匹配的章节';
  return {
    rows, query, setQuery, marked, setMarked, filterKey, locate, locateCurrent, empty,
    searchable: flatSections.length > 8, focusIndex: filterKey ? 0 : activeGlobalIndex,
  };
}
