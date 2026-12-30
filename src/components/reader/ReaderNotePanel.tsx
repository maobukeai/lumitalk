import React, { useMemo, useState } from 'react';
import { localMatcher } from '../../application/librarySearch';
import type { ReadingNoteItem } from '../../state/useAppStore';
import type { ReaderSection } from './readerBookData';
import { IconSpark } from './ReaderIcons';
import { ReaderPanelFilter } from './ReaderPanelFilter';
import { HIGHLIGHT_COLORS } from './readerVisualPrefs';

type Props = {
  notes: readonly ReadingNoteItem[];
  sections: readonly ReaderSection[];
  colors: {
    ink: string; muted: string; accent: string; rim: string;
    card: string; subtle: string; hover: string;
  };
  onSelect: (note: ReadingNoteItem, section: ReaderSection) => void;
  onEdit: (note: ReadingNoteItem) => void;
};

const PAGE_SIZE = 16;

export function ReaderNotePanel({ notes, sections, colors, onSelect, onEdit }: Props) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const byCard = useMemo(() => new Map(sections.map(s => [s.card.id, s])), [sections]);
  const matches = useMemo(() => {
    const match = localMatcher(query);
    if (!match) return notes;
    return notes.filter(note => {
      const section = byCard.get(note.cardId);
      return match(note.passage, note.note, note.chapterTitle, section?.chapter.chapterTitle,
        section?.card.title, section?.card.sectionTitle);
    });
  }, [query, notes, byCard]);

  function filter(text: string) {
    setQuery(text);
    setLimit(PAGE_SIZE);
  }

  const button: React.CSSProperties = {
    border: 'none', background: 'transparent', color: colors.accent, fontWeight: 700,
    fontSize: 12, minHeight: 36, padding: '4px 8px', cursor: 'pointer', flexShrink: 0,
  };
  if (!notes.length) {
    return (
      <div style={{ textAlign: 'center', padding: '44px 16px', display: 'grid', justifyItems: 'center', gap: 10 }}>
        <div style={{ padding: 12, borderRadius: 14, background: colors.subtle, color: colors.muted, display: 'flex' }}>
          <IconSpark size={18} />
        </div>
        <strong style={{ fontSize: 13.5, color: colors.ink }}>还没有划线或想法</strong>
        <div style={{ fontSize: 12, color: colors.muted, lineHeight: 1.6, maxWidth: 220 }}>
          在正文中选中一句话，就可以划线或记录想法。
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <ReaderPanelFilter kind="notes" colors={colors} query={query} count={matches.length} onChange={filter} />
      {matches.slice(0, limit).map(item => {
        const section = byCard.get(item.cardId);
        const bar = HIGHLIGHT_COLORS[item.highlight?.color ?? 'amber']?.hex ?? colors.accent;
        return (
          <div key={item.id} style={{
            padding: '3px 4px', borderRadius: 14, background: colors.card, border: '1px solid ' + colors.rim,
          }}>
            <button type="button" className="lt-toc-row" disabled={!section}
              onClick={() => section && onSelect(item, section)}
              style={{
                display: 'block', padding: '9px 9px 6px', width: '100%', textAlign: 'left', font: 'inherit',
                color: colors.ink, overflowWrap: 'anywhere', border: 0,
                borderRadius: 10, cursor: section ? 'pointer' : 'default', '--lt-toc-hover-bg': colors.hover,
              } as React.CSSProperties}>
              {item.passage ? (
                <span style={{
                  display: 'block', fontSize: 12.5, lineHeight: 1.58, color: colors.muted,
                  borderLeft: '3px solid ' + bar, paddingLeft: 8, marginBottom: item.note ? 6 : 0,
                }}>{item.passage}</span>
              ) : null}
              {item.note ? (
                <span style={{ display: 'block', fontSize: 13, lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
                  {item.note}
                </span>
              ) : null}
            </button>
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 4px 0 9px',
              gap: 6, fontSize: 12, color: colors.muted,
            }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {section ? item.chapterTitle : '原章节不可用'}
              </span>
              <button type="button" style={button} onClick={() => onEdit(item)}>编辑</button>
            </div>
          </div>
        );
      })}
      {limit < matches.length ? (
        <button type="button" style={{ ...button, minHeight: 42, borderRadius: 12, background: colors.subtle }}
          onClick={() => setLimit(prev => prev + PAGE_SIZE)}>
          加载更多笔记（还有 {matches.length - limit} 条）
        </button>
      ) : null}
    </div>
  );
}
