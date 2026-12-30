import React, { useRef } from 'react';
import { IconClose, IconSearch } from './ReaderIcons';

type Props = {
  kind: 'notes' | 'bookmarks';
  query: string;
  count: number;
  onChange: (text: string) => void;
  colors: { ink: string; muted: string; accent: string; rim: string; subtle: string };
};

export function ReaderPanelFilter({ kind, query, count, onChange, colors }: Props): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  const notes = kind === 'notes';
  const noun = notes ? '笔记' : '书签';
  return (
    <>
      <div className="lt-note-filter" data-search-shell={'reader-' + kind} style={{
        display: 'flex', alignItems: 'center', padding: '0 4px 0 12px', gap: 8, minHeight: 40,
        borderRadius: 12, background: colors.subtle, border: '1px solid ' + colors.rim, color: colors.accent,
      }}>
        <IconSearch size={15} style={{ color: colors.muted, flexShrink: 0 }} />
        <input
          ref={input}
          aria-label={'筛选本书' + noun}
          autoComplete="off"
          placeholder={notes ? '筛选原文、想法或章节' : '筛选章节或小节'}
          value={query}
          onChange={event => onChange(event.target.value)}
          style={{
            flex: 1, minWidth: 0, padding: 0, border: 0, outline: 'none', background: 'transparent',
            fontSize: 13, color: colors.ink, height: 36,
          }}
        />
        {query ? (
          <button type="button" aria-label={'清空' + noun + '筛选'}
            style={{ color: colors.accent, background: 'transparent', border: 0, cursor: 'pointer',
              width: 36, height: 36, flexShrink: 0 }}
            onClick={() => { onChange(''); input.current?.focus(); }}>
            <IconClose size={14} />
          </button>
        ) : null}
      </div>
      {query.trim() ? (
        <div role="status" style={{ padding: '2px 5px', fontSize: 12, color: colors.muted }}>
          {count ? '找到 ' + count + (notes ? ' 条笔记' : ' 个书签') : '没有匹配的' + noun}
        </div>
      ) : null}
    </>
  );
}
