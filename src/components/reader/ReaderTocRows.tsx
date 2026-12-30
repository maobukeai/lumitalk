import React, { useMemo } from 'react';
import type { WebnovelTocEntry } from '../../domain/webnovelDirectory';
import { IconBookmark, IconCheck, IconChevronRight } from './ReaderIcons';
import type { ReaderChapter } from './readerBookData';
import { ReaderWindow } from './ReaderWindow';
import { readerTocRows, type TocRow } from './tocRows';

type Props = {
  entries: readonly WebnovelTocEntry<ReaderChapter>[];
  expanded: Readonly<Record<string, boolean>>;
  bookmarks: ReadonlySet<string>;
  completed: ReadonlySet<string>;
  cardId: string;
  chapterId: string;
  query: string;
  searching: boolean;
  reversed: boolean;
  open: boolean;
  locate: number;
  loading: boolean;
  pendingIndex?: number | null;
  navigate(id: string): void;
  toggle(id: string): void;
  load?: (index: number) => void;
  colors: {
    ink: string; muted: string; accent: string; soft: string; border: string; dot: string;
    amber: string; card: string; subtle: string; hover: string; divider: string;
  };
};

const title: React.CSSProperties = {
  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textAlign: 'left',
};

export function ReaderTocRows({
  entries, expanded, bookmarks, completed, cardId, chapterId, query, searching, reversed, open, locate,
  loading, pendingIndex, navigate, toggle, load, colors,
}: Props) {
  const rows = useMemo(() => readerTocRows(entries, expanded, completed, query, reversed),
    [entries, expanded, completed, query, reversed]);
  const active = useMemo(() => {
    const section = rows.findIndex(row => row.kind === 'section' && row.id === cardId);
    if (section >= 0) return section;
    return rows.findIndex(row => row.kind === 'chapter' && row.id === chapterId);
  }, [rows, cardId, chapterId]);
  const count = useMemo(() => !query.trim() ? 0 :
    rows.reduce((n, row) => row.kind === 'section' && row.nested ? n : n + 1, 0), [query, rows]);

  if (rows.length === 0) {
    return (
      <div role="status" style={{ textAlign: 'center', padding: '40px 14px', fontSize: 13,
        color: colors.muted, overflowWrap: 'anywhere' }}>
        {query.trim() ? '没有找到匹配的章节或小节' : '暂无章节'}
      </div>
    );
  }
  const button: React.CSSProperties = {
    display: 'flex', alignItems: 'center', border: '1px solid transparent', borderRadius: 12,
    width: '100%', height: 44, gap: 8, padding: '0 12px', boxSizing: 'border-box', textAlign: 'left',
    color: colors.ink, fontSize: 13.5, fontWeight: 500, cursor: 'pointer',
    '--lt-toc-hover-bg': colors.hover,
  } as React.CSSProperties;
  const renderRow = (row: TocRow) => {
    if (row.kind === 'pending') {
      const opening = pendingIndex === row.index;
      return (
        <button type="button" className="lt-toc-row" title={row.title}
          disabled={loading || !load} aria-busy={opening} onClick={() => load?.(row.index)}
          style={{ ...button, color: colors.muted, cursor: loading ? 'wait' : 'pointer', opacity: opening ? 0.65 : 0.9 }}>
          <span style={{ ...title, flex: 1 }}>{row.title}</span>
          <span style={{ flexShrink: 0, borderRadius: 99, background: colors.subtle, fontSize: 11, padding: '2px 7px' }}>
            {opening ? '加载中…' : '在线'}
          </span>
        </button>
      );
    }
    if (row.kind === 'chapter') {
      const here = row.id === chapterId;
      return (
        <div style={{
          borderRadius: row.expanded ? '14px 14px 0 0' : 14, height: row.expanded ? '100%' : 44,
          background: here || row.expanded ? colors.card : undefined,
        }}>
          <button type="button" className="lt-toc-row" title={row.title}
            aria-expanded={row.expanded} aria-disabled={Boolean(query.trim())}
            data-toc-active={here && !row.expanded ? '1' : undefined}
            onClick={() => { if (!query.trim()) toggle(row.id); }}
            style={{ ...button, fontWeight: 600, color: here ? colors.accent : colors.ink,
              cursor: query.trim() ? 'default' : 'pointer' }}>
            <span style={title}>{row.title}</span>
            <span style={{ flexShrink: 0, padding: '2px 7px', borderRadius: 99, fontSize: 11,
              background: here ? colors.soft : colors.subtle, color: here ? colors.accent : colors.muted }}>
              {row.badge}
            </span>
            {!query.trim() && <span className="lt-toc-chev" style={{
              flexShrink: 0, marginLeft: 'auto', color: colors.muted,
              transform: row.expanded ? 'rotate(90deg)' : 'rotate(0deg)',
            }}><IconChevronRight size={14} /></span>}
          </button>
        </div>
      );
    }
    const here = row.id === cardId;
    const marked = bookmarks.has(row.id);
    const done = completed.has(row.id);
    const leaf = (
      <button type="button" title={row.title} aria-current={here ? 'location' : undefined}
        data-toc-active={here ? '1' : undefined}
        className={'lt-toc-row' + (here && locate ? ' lt-toc-locate-flash' : '')}
        onClick={() => navigate(row.id)}
        style={{ ...button, height: row.nested ? 40 : 44, paddingInline: row.nested ? 9 : 12,
          fontWeight: here ? 700 : 500, color: here ? colors.accent : colors.ink,
          borderColor: here ? colors.border : 'transparent', background: here ? colors.soft : undefined }}>
        {here && <span className="lt-toc-cur-dot" aria-hidden="true" style={{
          width: 6, height: 6, borderRadius: 20, flexShrink: 0, background: colors.accent,
          '--lt-toc-dot-ring': colors.dot,
        } as React.CSSProperties} />}
        <span style={{ ...title, flex: 1 }}>{row.title}</span>
        {marked && <IconBookmark size={13} filled style={{ color: colors.amber, flexShrink: 0 }} />}
        {done && <IconCheck size={13} style={{ color: colors.accent, flexShrink: 0 }} />}
      </button>
    );
    if (!row.nested) return leaf;
    return (
      <div style={{ padding: '0 8px 0 16px', background: colors.card, height: row.last ? 45 : '100%',
        borderRadius: row.last ? '0 0 14px 14px' : 0 }}>
        <div style={{ paddingLeft: 10, borderLeft: '1.5px solid ' + colors.divider, height: row.last ? 40 : '100%' }}>
          {leaf}
        </div>
      </div>
    );
  };
  return (
    <>
      {count > 0 && <div role="status" style={{ padding: '2px 10px 8px', fontSize: 12, color: colors.muted }}>
        找到 {count} 章
      </div>}
      <ReaderWindow rows={rows} rowHeight={47} label="章节目录" query={query}
        focusIndex={searching ? -1 : active} locate={locate} open={open} keyOf={row => row.key} render={renderRow} />
    </>
  );
}
