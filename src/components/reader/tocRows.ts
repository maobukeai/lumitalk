import { localMatcher } from '../../application/librarySearch';
import type { WebnovelTocEntry } from '../../domain/webnovelDirectory';
import type { ReaderChapter } from './readerBookData';

export function readerChapterLabel(chapterTitle: string, cardTitle: string) {
  const ch = chapterTitle.trim();
  const cd = cardTitle.trim();
  if (!ch) return cd;
  if (cd.startsWith(ch)) {
    const tail = cd.slice(ch.length).replace(/^[\s·:：\-—]+/, '').trim();
    if (tail && !/^第\s*1\s*(?:\/\s*1\s*)?节$/.test(tail)) return cd;
  }
  return ch;
}

export function sectionLabel(chapter: ReaderChapter, cardTitle: string, index: number) {
  const title = chapter.chapterTitle.trim();
  const full = cardTitle.trim();
  const part = title && full.startsWith(title) ? full.slice(title.length).replace(/^[\s·:：\-—]+/, '').trim() : full;
  return part || '第 ' + (index + 1) + ' / ' + chapter.cards.length + ' 节';
}

export type TocRow =
  | { kind: 'pending'; key: string; title: string; index: number }
  | { kind: 'chapter'; key: string; title: string; id: string; expanded: boolean; badge: string }
  | { kind: 'section'; key: string; title: string; id: string; nested: boolean; last: boolean };

export function readerTocRows(
  entries: readonly WebnovelTocEntry<ReaderChapter>[],
  expanded: Readonly<Record<string, boolean>>,
  completed: ReadonlySet<string>,
  query: string,
  reversed: boolean,
): TocRow[] {
  const match = localMatcher(query);
  const rows: TocRow[] = [];
  for (const entry of reversed ? [...entries].reverse() : entries) {
    if (entry.kind === 'pending') {
      if (!match || match(entry.title)) {
        rows.push({ kind: 'pending', title: entry.title, key: 'pending:' + entry.index, index: entry.index });
      }
      continue;
    }
    const { chapter } = entry;
    const { cards, chapterId, chapterTitle } = chapter;
    const filterCards = match && !match(chapterTitle) ? match : null;
    if (cards.length <= 1) {
      const card = cards[0];
      if (card && (!filterCards || filterCards(chapterTitle, card.title, card.sectionTitle))) {
        rows.push({ kind: 'section', id: card.id, key: 'section:' + card.id,
          title: readerChapterLabel(chapterTitle, card.title), nested: false, last: true });
      }
      continue;
    }
    const open = Boolean(match || expanded[chapterId]);
    const header: TocRow = {
      kind: 'chapter', id: chapterId, key: 'chapter:' + chapterId, title: chapterTitle,
      expanded: open, badge: '',
    };
    rows.push(header);
    let read = 0;
    let lastChild: Extract<TocRow, { kind: 'section' }> | undefined;
    for (const [index, card] of cards.entries()) {
      if (completed.has(card.id)) read++;
      if (!open || (filterCards && !filterCards(chapterTitle, card.title, card.sectionTitle))) continue;
      lastChild = {
        kind: 'section', id: card.id, key: 'section:' + card.id,
        title: sectionLabel(chapter, card.title, index), nested: true, last: false,
      };
      rows.push(lastChild);
    }
    if (filterCards && !lastChild) rows.pop();
    if (lastChild) lastChild.last = true;
    header.badge = (read ? read + '/' : '') + cards.length + '节';
  }
  return rows;
}

export function rowWindow(count: number, first: number, visible: number) {
  const extra = 12;
  const size = Math.min(count, Math.max(1, Math.ceil(visible)) + extra * 2);
  const start = Math.min(count - size, Math.max(0, Math.floor(first) - extra));
  return { start, end: start + size };
}
