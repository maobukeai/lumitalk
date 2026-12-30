import React, { useMemo, useState } from 'react';
import { localMatcher } from '../../application/librarySearch';
import type { ReaderSection } from './readerBookData';
import { IconBookmark } from './ReaderIcons';
import { ReaderPanelFilter } from './ReaderPanelFilter';
import { ReaderWindow } from './ReaderWindow';
import { readerChapterLabel, sectionLabel } from './tocRows';

type Props = {
  bookmarks: readonly ReaderSection[];
  activeId: string;
  open: boolean;
  onSelect: (section: ReaderSection) => void;
  onRemove?: (cardId: string) => void;
  colors: {
    ink: string; muted: string; accent: string; rim: string; amber: string;
    card: string; subtle: string; hover: string; soft: string; border: string;
  };
};

const truncate: React.CSSProperties = { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

export function ReaderBookmarkPanel({ bookmarks, activeId, open, colors, onSelect, onRemove }: Props) {
  const [query, setQuery] = useState('');
  const matches = useMemo(() => {
    const match = localMatcher(query);
    return !match ? bookmarks : bookmarks.filter(({ card, chapter }) =>
      match(chapter.chapterTitle, card.title, card.sectionTitle));
  }, [bookmarks, query]);

  if (!bookmarks.length) {
    return (
      <div style={{ textAlign: 'center', padding: '44px 16px', display: 'grid', justifyItems: 'center', gap: 10 }}>
        <div style={{ padding: 12, borderRadius: 14, background: colors.subtle, color: colors.amber, display: 'flex' }}>
          <IconBookmark size={18} />
        </div>
        <strong style={{ fontSize: 13.5, color: colors.ink }}>还没有书签</strong>
        <div style={{ fontSize: 12, color: colors.muted, lineHeight: 1.6, maxWidth: 220 }}>
          阅读时点击书签图标，即可把重要章节收入这里。
        </div>
      </div>
    );
  }

  const renderBookmark = (section: ReaderSection) => {
    const { card, chapter, indexInChapter } = section;
    const here = activeId === card.id;
    const multi = chapter.cards.length > 1;
    const title = multi ? chapter.chapterTitle : readerChapterLabel(chapter.chapterTitle, card.title);
    const subtitle = multi ? sectionLabel(chapter, card.title, indexInChapter) : '';
    const label = subtitle ? title + ' · ' + subtitle : title;
    return (
      <div style={{ display: 'flex', alignItems: 'center', height: 62, paddingRight: 4,
        background: here ? colors.soft : colors.card, border: '1px solid ' + (here ? colors.border : colors.rim),
        boxSizing: 'border-box', borderRadius: 14, '--lt-toc-hover-bg': colors.hover } as React.CSSProperties}>
        <button type="button" className="lt-toc-row" title={label}
          aria-current={here ? 'location' : undefined} onClick={() => onSelect(section)}
          style={{ flex: 1, minWidth: 0, height: '100%', textAlign: 'left', padding: '0 10px 0 12px',
            color: here ? colors.accent : colors.ink, cursor: 'pointer', border: 0, borderRadius: 13 }}>
          <span style={{ ...truncate, fontSize: 13, fontWeight: 700 }}>{title}</span>
          {subtitle && <span style={{ ...truncate, fontSize: 12, color: colors.muted, marginTop: 3 }}>{subtitle}</span>}
        </button>
        {onRemove && (
          <button type="button" className="lt-toc-row" title="取消书签" aria-label={'取消书签 ' + label}
            onClick={() => onRemove(card.id)}
            style={{ flexShrink: 0, display: 'grid', placeItems: 'center', height: 44, width: 44,
              color: colors.amber, border: 0, borderRadius: 12, cursor: 'pointer' }}>
            <IconBookmark size={16} filled />
          </button>
        )}
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {(bookmarks.length >= 6 || query) && (
        <ReaderPanelFilter kind="bookmarks" colors={colors} query={query} count={matches.length} onChange={setQuery} />
      )}
      <ReaderWindow rows={matches} open={open} focusIndex={-1} locate={0} rowHeight={70}
        query={query} label="本书书签" keyOf={section => section.card.id} render={renderBookmark} />
    </div>
  );
}
