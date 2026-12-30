import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
} from '../../src/bootstrap';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import { LocalBookSourceStore } from '../../src/infrastructure/bookSource';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
  type KeyValueStorage,
} from '../../src/infrastructure/storage/secretStore';
import { readDialogue } from '../../src/state/dialogueResume';
import {
  resetAppStoreForTests,
  setAppPreferencesStorageForTests,
  useAppStore,
} from '../../src/state/useAppStore';
import { seedSampleKnowledgeItems, TEST_SAMPLE_KNOWLEDGE_ITEMS } from '../helpers/sampleBooks';
import { serializeComicChapterManifest } from '../../src/components/reader/comicManifest';
import { deleteComicAssetsForBook, getComicAssetRecord, saveComicAssets } from '../../src/infrastructure/storage/comicAssetStore';

function createRuntime(options?: { db?: DatabaseSync; kv?: KeyValueStorage }) {
  const db = options?.db ?? new DatabaseSync(':memory:');
  const kv = options?.kv ?? createMemoryKeyValueStorage();
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  const runtime = createAppRuntime({
    requireConnectedAI: false,
    platform: 'web',
    repository,
    secretStore: new MemorySecretStore(),
    endpointConfigStore: new LocalEndpointConfigStore({ storage: kv }),
    bookSourceStore: new LocalBookSourceStore({ storage: kv }),
    offlineCoach: new LocalOfflineCoach(),
    defaultBookSource: null,
    audioBridge: null,
    clock: () => new Date('2026-12-20T08:00:00.000Z'),
  });
  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(kv);
  return { db, kv, repository, runtime };
}

afterEach(async () => {
  setAppPreferencesStorageForTests(null);
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

describe('书架删除范围和异常恢复', () => {
  const get = useAppStore.getState;
  const sample = TEST_SAMPLE_KNOWLEDGE_ITEMS[0]!;
  const books = [
    { ...sample, id: 'primary-1', bookId: 'primary', bookTitle: '第一本', sourceGroupId: 'primary' },
    { ...sample, id: 'other-1', bookId: 'other', bookTitle: '另一本', sourceGroupId: 'other' },
  ];

  it('有独立 bookId 时只按该书归属删除，保留同一来源分组中的其他书和笔记', async () => {
    const { repository } = createRuntime();
    await get().bootstrap('2026-12-20');
    await repository.knowledgeRepo.upsertItems([
      books[0]!, { ...books[1]!, sourceGroupId: 'primary' },
      { ...books[0]!, id: 'group-only', bookId: undefined, sourceGroupId: 'primary' },
    ]);
    await get().reloadKnowledge();
    expect(get().getBookById('primary')?.totalCards).toBe(2);
    expect(get().getBookById('other')?.totalCards).toBe(1);
    await get().addReadingNote({ bookId: 'other', bookTitle: '另一本', cardId: 'other-1',
      chapterIndex: 1, chapterTitle: '第一章', passage: '另一本的原文', note: '另一本的想法' });
    const result = await get().deleteBooksFromShelf(['primary']);
    expect(result.deletedCardCount).toBe(2);
    expect(result.deletedBookCount).toBe(1);
    expect(result.deletedNoteCount).toBe(0);
    expect(await repository.knowledgeRepo.getItem('other-1')).toBeTruthy();
    expect(get().getBookById('other')?.totalCards).toBe(1);
    expect(get().readingNotes[0]?.note).toBe('另一本的想法');
  });

  it('共享本地漫画页的图书删至最后一本时才释放图片', async () => {
    const { repository } = createRuntime();
    await get().bootstrap('2026-12-20');
    const assetBookId = 'comic-assets-shared';
    const rawSourceText = serializeComicChapterManifest({ v: 1, assetBookId,
      pages: [{ assetKey: 'cover', index: 0 }] });
    await repository.knowledgeRepo.upsertItems(books.map(item => ({ ...item, rawSourceText })));
    await get().reloadKnowledge();
    await saveComicAssets(assetBookId, [{ mimeType: 'image/png', assetKey: 'cover', bytes: new Uint8Array([1, 2, 3]) }]);
    try {
      await get().deleteBookFromShelf('primary');
      expect((await getComicAssetRecord(assetBookId, 'cover'))?.bytes.byteLength).toBe(3);
      await get().deleteBookFromShelf('other');
      expect(await getComicAssetRecord(assetBookId, 'cover')).toBeNull();
    } finally {
      await deleteComicAssetsForBook(assetBookId);
    }
  });

  it('正文已删除但笔记存储失败时刷新书架并准确告知保留的笔记', async () => {
    const kv = createMemoryKeyValueStorage();
    let fail = false;
    const { repository } = createRuntime({ kv: { ...kv, setItem: async (key, value) => {
      if (fail && key.includes('reading_notes')) throw new Error('full');
      return kv.setItem(key, value);
    } } });
    await get().bootstrap('2026-12-20');
    await repository.knowledgeRepo.upsertItems(books);
    await get().reloadKnowledge();
    await get().addReadingNote({ bookId: 'primary', bookTitle: '第一本', cardId: 'primary-1',
      chapterIndex: 1, chapterTitle: '第一章', passage: '一段文字', note: '我希望删除的笔记' });
    fail = true;
    const result = await get().deleteBookFromShelf('primary');
    expect(result.deletedCardCount).toBe(1);
    expect(result.deletedNoteCount).toBe(0);
    expect(get().getBookById('primary')).toBeNull();
    expect(get().getBookById('other')).toBeTruthy();
    expect(get().readingNotes[0]?.note).toBe('我希望删除的笔记');
    expect(get().toast).toMatchObject({ type: 'warning', message: expect.stringMatching(/笔记.*保留|笔记.*未能/) });
  });
});

describe('deleteBookFromShelf 单本彻底删除', () => {
  it('彻底删除单本书：同步清理数据库正文、阅读进度、封面、对话挂载与划线笔记，绝不误伤其他书', async () => {
    const { db, kv, repository } = createRuntime();
    await useAppStore.getState().bootstrap('2026-12-20');
    await seedSampleKnowledgeItems(repository);
    await useAppStore.getState().refreshAll('2026-12-20');

    const nvcBook = useAppStore.getState().getBookById('book-nvc')!;
    const otherBook = useAppStore.getState().getBookById('book-fast-slow')!;
    expect(nvcBook).toBeTruthy();
    expect(otherBook).toBeTruthy();
    const nvcCard = nvcBook.chapters[0]!.cards[0]!;
    const otherCard = otherBook.chapters[0]!.cards[0]!;

    // 写入进度、封面、划线笔记与当前对话挂载
    await useAppStore.getState().saveBookReadingPosition({
      bookId: nvcBook.id,
      cardId: nvcCard.id,
      chapterIndex: 1,
      chapterTitle: nvcBook.chapters[0]!.chapterTitle,
      scrollOffset: 240,
      markRead: true,
    });
    await useAppStore.getState().saveBookReadingPosition({
      bookId: otherBook.id,
      cardId: otherCard.id,
      chapterIndex: 1,
      chapterTitle: otherBook.chapters[0]!.chapterTitle,
      scrollOffset: 120,
      markRead: true,
    });
    await useAppStore.getState().setBookCoverUri(nvcBook.id, 'https://cdn.example.com/nvc.jpg');
    await useAppStore.getState().setBookCoverUri(otherBook.id, 'https://cdn.example.com/fast.jpg');
    await useAppStore.getState().addReadingNote({
      bookId: nvcBook.id,
      bookTitle: nvcBook.title,
      chapterIndex: 1,
      chapterTitle: nvcBook.chapters[0]!.chapterTitle,
      cardId: nvcCard.id,
      passage: '区分观察与评论',
      note: '属于被删书籍的笔记',
    });
    await useAppStore.getState().addReadingNote({
      bookId: otherBook.id,
      bookTitle: otherBook.title,
      chapterIndex: 1,
      chapterTitle: otherBook.chapters[0]!.chapterTitle,
      cardId: otherCard.id,
      passage: '慢思考',
      note: '属于其他书籍的笔记',
    });
    await useAppStore.getState().selectDialogueBookTarget({
      bookId: nvcBook.id,
      bookTitle: nvcBook.title,
      chapterId: nvcBook.chapters[0]!.chapterId,
      chapterTitle: nvcBook.chapters[0]!.chapterTitle,
      cardId: nvcCard.id,
    });

    const result = await useAppStore.getState().deleteBookFromShelf(nvcBook.id);
    expect(result.bookId).toBe(nvcBook.id);
    expect(result.deletedCardCount).toBe(nvcBook.totalCards);
    expect(result.deletedNoteCount).toBe(1);

    const after = useAppStore.getState();
    expect(after.getBookById(nvcBook.id)).toBeNull();
    expect(after.readingProgressByBook[nvcBook.id]).toBeUndefined();
    expect(after.bookCoversByBookId[nvcBook.id]).toBeUndefined();
    expect(after.lastScopedBookTarget).toBeNull();
    expect(after.voiceBookId).toBeNull();
    expect(after.readingNotes.map((n) => n.bookId)).toEqual([otherBook.id]);
    expect(await readDialogue(kv)).toBeNull();

    // 其他书籍 100% 完好
    expect(after.getBookById(otherBook.id)?.totalCards).toBe(otherBook.totalCards);
    expect(after.readingProgressByBook[otherBook.id]?.scrollOffset).toBe(120);
    expect(after.bookCoversByBookId[otherBook.id]).toBe('https://cdn.example.com/fast.jpg');

    // 重启后确认已彻底删除，不会复现
    resetAppStoreForTests();
    createRuntime({ db, kv });
    await useAppStore.getState().bootstrap('2026-12-20');
    const reopened = useAppStore.getState();
    expect(reopened.getBookById(nvcBook.id)).toBeNull();
    expect(reopened.getBookById(otherBook.id)).not.toBeNull();
    expect(reopened.readingNotes.map((n) => n.bookId)).toEqual([otherBook.id]);
  });

  it('deleteNotes=false 时彻底删除书籍正文，但保留该书的划线笔记', async () => {
    const { repository } = createRuntime();
    await useAppStore.getState().bootstrap('2026-12-20');
    await seedSampleKnowledgeItems(repository);
    await useAppStore.getState().refreshAll('2026-12-20');

    const nvcBook = useAppStore.getState().getBookById('book-nvc')!;
    const nvcCard = nvcBook.chapters[0]!.cards[0]!;
    await useAppStore.getState().addReadingNote({
      bookId: nvcBook.id,
      bookTitle: nvcBook.title,
      chapterIndex: 1,
      chapterTitle: nvcBook.chapters[0]!.chapterTitle,
      cardId: nvcCard.id,
      passage: '先陈述客观事实',
      note: '删书但保留这条笔记',
    });

    const result = await useAppStore
      .getState()
      .deleteBookFromShelf(nvcBook.id, { deleteNotes: false });
    expect(result.deletedCardCount).toBe(nvcBook.totalCards);
    expect(result.deletedNoteCount).toBe(0);
    expect(useAppStore.getState().getBookById(nvcBook.id)).toBeNull();
    expect(useAppStore.getState().readingNotes).toHaveLength(1);
    expect(useAppStore.getState().readingNotes[0]?.note).toBe('删书但保留这条笔记');
  });

  it('deleteBooksFromShelf 单事务批量彻底删除多本书，保留未选中书籍并持久化生效', async () => {
    const { db, kv, repository } = createRuntime();
    await useAppStore.getState().bootstrap('2026-12-20');
    await seedSampleKnowledgeItems(repository);
    await useAppStore.getState().refreshAll('2026-12-20');

    const book1 = useAppStore.getState().getBookById('book-nvc')!;
    const book2 = useAppStore.getState().getBookById('book-fast-slow')!;
    const keptBook = useAppStore.getState().getBookById('book-courage')!;
    expect(book1 && book2 && keptBook).toBeTruthy();

    await useAppStore.getState().setBookCoverUri(book1.id, 'https://cdn.example.com/1.jpg');
    await useAppStore.getState().setBookCoverUri(book2.id, 'https://cdn.example.com/2.jpg');
    await useAppStore.getState().setBookCoverUri(keptBook.id, 'https://cdn.example.com/keep.jpg');
    await useAppStore.getState().addReadingNote({
      bookId: book1.id,
      bookTitle: book1.title,
      chapterIndex: 1,
      chapterTitle: book1.chapters[0]!.chapterTitle,
      cardId: book1.chapters[0]!.cards[0]!.id,
      passage: 'A',
      note: '笔记1',
    });
    await useAppStore.getState().addReadingNote({
      bookId: book2.id,
      bookTitle: book2.title,
      chapterIndex: 1,
      chapterTitle: book2.chapters[0]!.chapterTitle,
      cardId: book2.chapters[0]!.cards[0]!.id,
      passage: 'B',
      note: '笔记2',
    });
    await useAppStore.getState().addReadingNote({
      bookId: keptBook.id,
      bookTitle: keptBook.title,
      chapterIndex: 1,
      chapterTitle: keptBook.chapters[0]!.chapterTitle,
      cardId: keptBook.chapters[0]!.cards[0]!.id,
      passage: 'C',
      note: '保留的笔记',
    });

    const batchRes = await useAppStore
      .getState()
      .deleteBooksFromShelf([book1.id, book2.id, book1.id]);
    expect(batchRes.deletedBookCount).toBe(2);
    expect(batchRes.deletedCardCount).toBe(book1.totalCards + book2.totalCards);
    expect(batchRes.deletedNoteCount).toBe(2);

    const after = useAppStore.getState();
    expect(after.getBookById(book1.id)).toBeNull();
    expect(after.getBookById(book2.id)).toBeNull();
    expect(after.getBookById(keptBook.id)).not.toBeNull();
    expect(after.bookCoversByBookId[book1.id]).toBeUndefined();
    expect(after.bookCoversByBookId[book2.id]).toBeUndefined();
    expect(after.bookCoversByBookId[keptBook.id]).toBe('https://cdn.example.com/keep.jpg');
    expect(after.readingNotes.map((n) => n.bookId)).toEqual([keptBook.id]);

    // 重启后验证批量删除结果持久化
    resetAppStoreForTests();
    createRuntime({ db, kv });
    await useAppStore.getState().bootstrap('2026-12-20');
    expect(useAppStore.getState().getBookById(book1.id)).toBeNull();
    expect(useAppStore.getState().getBookById(book2.id)).toBeNull();
    expect(useAppStore.getState().getBookById(keptBook.id)).not.toBeNull();
    expect(useAppStore.getState().readingNotes.map((n) => n.bookId)).toEqual([keptBook.id]);
  });
});
