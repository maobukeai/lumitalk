import { describe, expect, it } from 'vitest';
import {
  findBookImportStatus,
  findImportedCatalogBookIds,
} from '../../src/application/bookSourceUseCases';
import type { KnowledgeItem } from '../../src/domain/types';

function makeUserItem(partial: Partial<KnowledgeItem>): KnowledgeItem {
  return {
    id: partial.id ?? 'k-1',
    title: partial.title ?? 'Chapter 1',
    dimension: partial.dimension ?? 'expression',
    source: partial.source ?? 'user',
    sourceLabel: partial.sourceLabel ?? '',
    summary: partial.summary ?? 'summary',
    coreMechanism: partial.coreMechanism ?? '',
    commonPitfall: partial.commonPitfall ?? '',
    mantra: partial.mantra ?? '',
    exampleDialogue: partial.exampleDialogue ?? '',
    userNote: partial.userNote ?? '',
    mastery: partial.mastery ?? 'learning',
    nextReviewAt: partial.nextReviewAt ?? null,
    reviewCount: partial.reviewCount ?? 0,
    bookmarked: partial.bookmarked ?? false,
    createdAt: partial.createdAt ?? '2026-01-01T00:00:00.000Z',
    updatedAt: partial.updatedAt ?? '2026-01-01T00:00:00.000Z',
    bookId: partial.bookId ?? null,
    bookTitle: partial.bookTitle ?? '',
    bookAuthor: partial.bookAuthor ?? '',
    sourceGroupId: partial.sourceGroupId ?? null,
    contentHash: partial.contentHash ?? null,
  };
}

describe('findImportedCatalogBookIds', () => {
  it('returns empty set immediately when no user items exist', () => {
    const builtinOnly = [
      makeUserItem({ id: 'b-1', source: 'builtin', bookId: 'builtin-1', bookTitle: '三体' }),
    ];
    const books = [{ id: '1', title: '三体', author: '刘慈欣' }];
    expect(findImportedCatalogBookIds(builtinOnly, books, 'src-a').size).toBe(0);
  });

  it('matches findBookImportStatus semantics across scoped IDs, cross-source isolation, and hashes', () => {
    const items: KnowledgeItem[] = [
      makeUserItem({
        id: 'u-1',
        bookId: 'booksource:src-a:bk-1',
        bookTitle: '沟通的艺术',
        bookAuthor: '罗纳德',
      }),
      makeUserItem({
        id: 'u-2',
        bookId: 'booksource:src-b:bk-2',
        bookTitle: '非暴力沟通',
        bookAuthor: '马歇尔',
      }),
      makeUserItem({
        id: 'u-3',
        bookId: 'local-hash-book',
        bookTitle: '另一种译名',
        bookAuthor: '某作者',
        contentHash: 'abc123def',
      }),
      makeUserItem({
        id: 'u-4',
        bookId: 'personal-note-1',
        bookTitle: '思考，快与慢',
        bookAuthor: '丹尼尔',
      }),
    ];

    const catalogBooks = [
      { id: 'bk-1', title: '沟通的艺术', author: '罗纳德' },
      { id: 'bk-2', title: '非暴力沟通', author: '马歇尔' },
      { id: 'bk-3', title: '全新书名', author: '某作者', sha256: 'ABC123DEF' },
      { id: 'bk-4', title: '思考，快与慢', author: '丹尼尔' },
    ];

    const batch = findImportedCatalogBookIds(items, catalogBooks, 'src-a');
    for (const book of catalogBooks) {
      const expected = Boolean(findBookImportStatus(items, book, 'src-a').importedBookId);
      expect(batch.has(book.id)).toBe(expected);
    }
    expect(Array.from(batch)).toEqual(['bk-1', 'bk-3']);
  });
});
