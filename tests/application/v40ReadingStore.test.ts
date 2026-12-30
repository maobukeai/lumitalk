import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as readerStyles from '../../src/components/reader/readerVisualPrefs';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
  type CreateAppRuntimeOptions,
} from '../../src/bootstrap';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import {
  computeSha256Hex,
  LocalBookSourceStore,
  type BookSourceFetchLike,
} from '../../src/infrastructure/bookSource';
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
import { DeviceSpeechVoiceProvider } from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';
import type { AudioBridge } from '../../src/infrastructure/voice/webAudioBridge';
import {
  setVoiceClipRecorderOverride,
  type RecordedVoiceClip,
  type VoiceClipRecorderController,
} from '../../src/platform/voiceClipRecorder';
import type {
  VoiceConnectConfig,
  VoiceProvider,
  VoiceSessionHandle,
} from '../../src/ports/voiceProvider';
import {
  BUILTIN_BOOKS,
  resetAppStoreForTests,
  setAppPreferencesStorageForTests,
  useAppStore,
  type BookSourceBookItem,
  type BookSourceCatalog,
  type BookSourceDownloadStage,
} from '../../src/state/useAppStore';
import { seedSampleKnowledgeItems } from '../helpers/sampleBooks';

function createFixedClock(iso = '2026-12-18T10:00:00.000Z'): () => Date {
  return () => new Date(iso);
}

interface TestRuntimeBundle {
  db: DatabaseSync;
  repository: SqliteRepository;
  kvStorage: KeyValueStorage;
  secretStore: MemorySecretStore;
  endpointConfigStore: LocalEndpointConfigStore;
  bookSourceStore: LocalBookSourceStore;
  offlineCoach: LocalOfflineCoach;
}

function setupStoreRuntime(options?: {
  db?: DatabaseSync;
  kvStorage?: KeyValueStorage;
  bookSourceFetch?: BookSourceFetchLike;
  audioBridge?: AudioBridge | null;
  resolveVoiceProvider?: CreateAppRuntimeOptions['resolveVoiceProvider'];
  createLLMProvider?: CreateAppRuntimeOptions['createLLMProvider'];
}): TestRuntimeBundle {
  const db = options?.db ?? new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  const kvStorage = options?.kvStorage ?? createMemoryKeyValueStorage();
  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: kvStorage,
  });
  const bookSourceStore = new LocalBookSourceStore({
    storage: kvStorage,
  });
  const offlineCoach = new LocalOfflineCoach();

  let seq = 0;
  const runtime = createAppRuntime({
    requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
    platform: 'ios',
    repository,
    secretStore,
    endpointConfigStore,
    bookSourceStore,
    bookSourceFetch: options?.bookSourceFetch,
    defaultBookSource: null,
    offlineCoach,
    audioBridge: options?.audioBridge ?? null,
    clock: createFixedClock(),
    idGenerator: (prefix: string) => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
    createLLMProvider: options?.createLLMProvider,
    resolveVoiceProvider:
      options?.resolveVoiceProvider ??
      (async () => ({
        provider: new DeviceSpeechVoiceProvider({
          offlineCoach,
          speechAdapter: {
            speak: () => undefined,
            stop: () => undefined,
          },
        }),
        endpointId: null,
      })),
  });

  const origInit = runtime.initialize.bind(runtime);
  const patchedRuntime = {
    ...runtime,
    async initialize() {
      await origInit();
      if (!options?.db) {
        const existing = await repository.knowledgeRepo.listItems();
        if (existing.length === 0) {
          await seedSampleKnowledgeItems(repository);
        }
      }
    },
  };

  setAppRuntimeForTests(patchedRuntime);
  return {
    db,
    repository,
    kvStorage,
    secretStore,
    endpointConfigStore,
    bookSourceStore,
    offlineCoach,
  };
}

function createSampleCatalog(
  sourceName: string,
  books: BookSourceBookItem[]
): BookSourceCatalog {
  return {
    schemaVersion: 1,
    sourceName,
    updatedAt: '2026-12-18T08:00:00.000Z',
    basePath: '/books',
    categories: [
      {
        id: 'cat-empathy',
        label: '高情商沟通',
        dimension: 'empathy',
      },
    ],
    books,
  };
}

afterEach(async () => {
  setVoiceClipRecorderOverride(null);
  setAppPreferencesStorageForTests(null);
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

describe('v4.0 useAppStore 阅读持久化、隐私/语音隔离、书源清理与阅读 AI 用例回归', () => {
  it('1. saveBookReadingPosition 持久化到第 4 节 -> 重建 store/刷新后 continueLearning 与 bookShelf 回到第 4 节（绝不回第 1 节），且 markBookCardRead 不改动 mastery/XP', async () => {
    const bundle = setupStoreRuntime();
    await useAppStore.getState().bootstrap('2026-12-18');

    const book = useAppStore.getState().bookShelf.find((b) => b.totalCards >= 4);
    expect(book).toBeDefined();
    const allCards = book!.chapters.flatMap((ch) => ch.cards);
    const firstCard = allCards[0]!;
    const fourthCard = allCards[3]!;
    const fourthChapter = book!.chapters.find((ch) =>
      ch.cards.some((c) => c.id === fourthCard.id)
    )!;

    await useAppStore.getState().saveBookReadingPosition({
      bookId: book!.id,
      cardId: fourthCard.id,
      chapterIndex: fourthChapter.chapterIndex,
      chapterTitle: fourthChapter.chapterTitle,
      scrollOffset: 420,
      listeningParagraph: 3,
      markRead: true,
    });

    const xpBeforeMarkRead = { ...useAppStore.getState().xpTotals };
    await useAppStore.getState().markBookCardRead(book!.id, allCards[1]!.id);

    const afterSave = useAppStore.getState();
    expect(afterSave.readingProgressByBook[book!.id]?.cardId).toBe(fourthCard.id);
    expect(afterSave.readingProgressByBook[book!.id]?.scrollOffset).toBe(420);
    expect(afterSave.readingProgressByBook[book!.id]?.completedCardIds).toEqual(
      expect.arrayContaining([fourthCard.id, allCards[1]!.id])
    );
    expect(afterSave.continueLearning?.book.id).toBe(book!.id);
    expect(afterSave.continueLearning?.card?.id).toBe(fourthCard.id);
    expect(afterSave.continueLearning?.card?.id).not.toBe(firstCard.id);
    // markBookCardRead 严禁修改 mastery 与刷 XP
    expect(afterSave.xpTotals).toEqual(xpBeforeMarkRead);
    expect(
      afterSave.knowledgeItems.find((c) => c.id === allCards[1]!.id)?.mastery
    ).toBe('new');

    // 同时验证阅读器排版偏好持久化与字号钳制 (16..30)
    await useAppStore.getState().setReaderFontSize(36);
    expect(useAppStore.getState().readerFontSize).toBe(30);
    await useAppStore.getState().setReaderFontSize(12);
    expect(useAppStore.getState().readerFontSize).toBe(16);
    await useAppStore.getState().setReaderFontSize(22);
    await useAppStore.getState().toggleReaderNightMode();
    await useAppStore.getState().setShowGrowthWidgets(false);

    // 模拟页面刷新 / Store 重建（使用同一底层数据库与持久化 KV Storage）
    resetAppStoreForTests();
    expect(useAppStore.getState().readingProgressByBook).toEqual({});
    expect(useAppStore.getState().lastStudiedCardId).toBeNull();

    setupStoreRuntime({ db: bundle.db, kvStorage: bundle.kvStorage });
    await useAppStore.getState().bootstrap('2026-12-18');

    const reloaded = useAppStore.getState();
    const reloadedBook = reloaded.getBookById(book!.id)!;
    expect(reloaded.readingProgressByBook[book!.id]?.cardId).toBe(fourthCard.id);
    expect(reloaded.readingProgressByBook[book!.id]?.chapterIndex).toBe(
      fourthChapter.chapterIndex
    );
    expect(reloaded.readingProgressByBook[book!.id]?.scrollOffset).toBe(420);
    expect(reloaded.readingProgressByBook[book!.id]?.listeningParagraph).toBe(3);
    expect(reloadedBook.readingContinueCard?.id).toBe(fourthCard.id);
    expect(reloadedBook.continueCard?.id).toBe(fourthCard.id);
    expect(reloadedBook.readCardsCount).toBe(2);
    expect(reloadedBook.masteryPercent).toBe(0);
    expect(reloaded.continueLearning?.book.id).toBe(book!.id);
    expect(reloaded.continueLearning?.card?.id).toBe(fourthCard.id);
    expect(reloaded.continueLearning?.card?.id).not.toBe(firstCard.id);
    expect(reloaded.readerFontSize).toBe(22);
    expect(reloaded.readerNightMode).toBe(true);
    expect(reloaded.showGrowthWidgets).toBe(false);
  });

  it('2. toggleBookCardBookmark 仅切换书签，绝不改写当前阅读位置 cardId/chapterIndex/scrollOffset', async () => {
    const bundle = setupStoreRuntime();
    await useAppStore.getState().bootstrap('2026-12-18');

    const book = useAppStore.getState().bookShelf.find((b) => b.totalCards >= 4)!;
    const allCards = book.chapters.flatMap((ch) => ch.cards);
    const firstCard = allCards[0]!;
    const fourthCard = allCards[3]!;
    const fourthChapter = book.chapters.find((ch) =>
      ch.cards.some((c) => c.id === fourthCard.id)
    )!;

    await useAppStore.getState().saveBookReadingPosition({
      bookId: book.id,
      cardId: fourthCard.id,
      chapterIndex: fourthChapter.chapterIndex,
      chapterTitle: fourthChapter.chapterTitle,
      scrollOffset: 360,
      listeningParagraph: 7,
    });

    // 收藏第 1 节：绝不可把阅读位置拉回第 1 节
    const added = await useAppStore
      .getState()
      .toggleBookCardBookmark(book.id, firstCard.id);
    expect(added).toBe(true);

    let progress = useAppStore.getState().readingProgressByBook[book.id]!;
    expect(progress.bookmarkedCardIds).toEqual([firstCard.id]);
    expect(progress.cardId).toBe(fourthCard.id);
    expect(progress.chapterIndex).toBe(fourthChapter.chapterIndex);
    expect(progress.chapterTitle).toBe(fourthChapter.chapterTitle);
    expect(progress.scrollOffset).toBe(360);
    expect(progress.listeningParagraph).toBe(7);
    expect(useAppStore.getState().continueLearning?.card?.id).toBe(fourthCard.id);

    // 取消收藏第 1 节，再收藏第 4 节，同样保持位置不变并持久化
    const removed = await useAppStore
      .getState()
      .toggleBookCardBookmark(book.id, firstCard.id);
    expect(removed).toBe(false);
    const addedFourth = await useAppStore
      .getState()
      .toggleBookCardBookmark(book.id, fourthCard.id);
    expect(addedFourth).toBe(true);

    // 不同窗口或桥接重复投递“添加”和“取消”时，结果取决于指定状态。
    const setBookmark = useAppStore.getState().toggleBookCardBookmark;
    await Promise.all([
      setBookmark(book.id, firstCard.id, true), setBookmark(book.id, firstCard.id, true),
      setBookmark(book.id, firstCard.id, false), setBookmark(book.id, firstCard.id, false),
      setBookmark(book.id, fourthCard.id, true),
    ]);
    expect(useAppStore.getState().readingProgressByBook[book.id]!.bookmarkedCardIds).toEqual([fourthCard.id]);

    resetAppStoreForTests();
    setupStoreRuntime({ db: bundle.db, kvStorage: bundle.kvStorage });
    await useAppStore.getState().bootstrap('2026-12-18');

    progress = useAppStore.getState().readingProgressByBook[book.id]!;
    expect(progress.bookmarkedCardIds).toEqual([fourthCard.id]);
    expect(progress.cardId).toBe(fourthCard.id);
    expect(progress.chapterIndex).toBe(fourthChapter.chapterIndex);
    expect(progress.scrollOffset).toBe(360);
    expect(progress.listeningParagraph).toBe(7);
  });

  it('长篇后段连续换章和标记已读，续读位置和每章进度保持一致', async () => {
    const { repository } = setupStoreRuntime();
    const get = useAppStore.getState;
    await get().bootstrap('2026-12-18');
    const bookId = 'long-reading';
    const n = process.env.QY_LIBRARY_BENCH ? 10000 : 96;
    const template = get().bookShelf[0]!.chapters[0]!.cards[0]!;
    const cards = Array.from({ length: n }, (_, i) => ({
      ...template, id: 'long-card-' + i, bookId, bookTitle: '长篇回归', sourceGroupId: bookId,
      title: '第' + (i + 1) + '节', chapterId: 'chapter-' + Math.floor(i / 2),
      chapterIndex: Math.floor(i / 2) + 1, chapterTitle: '第' + (Math.floor(i / 2) + 1) + '章',
      sectionIndex: (i % 2) + 1, contentHash: null,
    }));
    await repository.knowledgeRepo.upsertItems(cards);
    const start = Math.floor(n * 0.8);
    const completed = cards.slice(0, start).map(c => c.id);
    useAppStore.setState({ readingProgressByBook: {
      [bookId]: { bookId, cardId: cards[start - 1]!.id, chapterIndex: cards[start - 1]!.chapterIndex,
        chapterTitle: cards[start - 1]!.chapterTitle, scrollOffset: 4, completedCardIds: completed,
        bookmarkedCardIds: [cards[0]!.id], updatedAt: '2026-12-18T11:00:00.000Z' },
    } });
    await get().reloadKnowledge();
    const unrelated = get().bookShelf.find(book => book.id !== bookId)!;
    const originalBook = get().getBookById(bookId)!;
    const stats = get().libraryStats;
    const turns: number[] = [];
    const marks: number[] = [];
    for (let i = start; i < start + 7; i++) {
      const card = cards[i]!;
      const before = performance.now();
      await get().saveBookReadingPosition({ bookId, cardId: card.id, chapterIndex: card.chapterIndex,
        chapterTitle: card.chapterTitle, scrollOffset: 0 });
      const markedAt = performance.now();
      await get().markBookCardRead(bookId, card.id);
      turns.push(Math.round((markedAt - before) * 100) / 100);
      marks.push(Math.round((performance.now() - markedAt) * 100) / 100);
      const current = get().getBookById(bookId)!;
      expect(get().continueLearning?.card?.id).toBe(card.id);
      expect(current.readingContinueCard?.id).toBe(card.id);
      expect(current.readingContinueChapter).toBe(current.chapters[Math.floor(i / 2)]);
      expect(current.readingContinueChapter?.readCardsCount).toBe(i % 2 + 1);
      expect(current.readCardsCount).toBe(i + 1);
      expect(get().readingProgressByBook[bookId]?.bookmarkedCardIds).toEqual([cards[0]!.id]);
      expect(get().getBookById(unrelated.id)).toBe(unrelated);
      expect(get().libraryStats).toBe(stats);
      expect(current.chapters[0]).toBe(originalBook.chapters[0]);
    }
    const progress = get().readingProgressByBook[bookId]!;
    const shelf = get().bookShelf;
    await get().saveBookReadingPosition({ ...progress, scrollOffset: 60 });
    await get().markBookCardRead(bookId, progress.cardId);
    expect(get().bookShelf).toBe(shelf);
    expect(get().readingProgressByBook[bookId]!.bookmarkedCardIds).toBe(progress.bookmarkedCardIds);
    expect(get().readingProgressByBook[bookId]!.completedCardIds).toBe(progress.completedCardIds);
    if (process.env.QY_LIBRARY_BENCH) console.log(JSON.stringify({ cards: n, turns, marks }));
  }, 60000);

  it('edits the comment without losing the source and rejects stale deletion', async () => {
    const { db, kvStorage } = setupStoreRuntime();
    await useAppStore.getState().bootstrap('2026-12-18');
    const state = useAppStore.getState();
    const book = state.bookShelf[0]!;
    const chapter = book.chapters[0]!;
    const original = await state.addReadingNote({
      bookId: book.id, bookTitle: book.title, chapterIndex: 1, chapterTitle: chapter.chapterTitle,
      cardId: chapter.cards[0]!.id, passage: '原来的摘录', note: '旧的想法',
    });
    await state.editReadingNote(original.id, '  新的想法  ', original.note);
    await expect(state.editReadingNote(original.id, '覆盖', original.note)).rejects.toThrow('已变化');
    await expect(state.deleteReadingNote(original.id, original.note)).rejects.toThrow('已变化');
    await expect(state.editReadingNote(original.id, '   ')).rejects.toThrow('4000');
    await expect(state.editReadingNote(original.id, '长'.repeat(4001))).rejects.toThrow('4000');
    const expected = { ...original, note: '新的想法' };
    expect(useAppStore.getState().readingNotes).toEqual([expected]);
    const backup = await useAppStore.getState().exportBackup();
    expect(backup.snapshot.readingState?.readingNotes).toEqual([expected]);
    resetAppStoreForTests();
    setupStoreRuntime({ db, kvStorage });
    await useAppStore.getState().bootstrap('2026-12-19');
    expect(useAppStore.getState().readingNotes).toEqual([expected]);
    await useAppStore.getState().deleteReadingNote(original.id, expected.note);
    expect(useAppStore.getState().readingNotes).toHaveLength(0);
  });

  it('划线和想法一次写入，换颜色保留原句位置，备份可恢复并拒绝损坏的样式', async () => {
    const { db, kvStorage } = setupStoreRuntime();
    await useAppStore.getState().bootstrap('2026-12-18');
    const state = useAppStore.getState();
    const book = state.bookShelf[0]!;
    const chapter = book.chapters[0]!;
    const cfi = 'epubcfi(/6/2!/4/6/1,:6,:7)';
    const note = await state.addReadingNote({
      bookId: book.id, bookTitle: book.title, chapterIndex: 1, chapterTitle: chapter.chapterTitle,
      cardId: chapter.cards[0]!.id, passage: '重复句子', note: '记下这一处',
      highlight: { color: 'blue', style: 'underline', cfi },
    });
    expect(note.highlight?.cfi).toBe(cfi);
    await state.editReadingNote(note.id, note.note, note.note, { color: 'mint', style: 'underline' });
    await state.editReadingNote(note.id, '第二处', note.note);
    const expected = { ...note, note: '第二处', highlight: { color: 'mint', style: 'underline', cfi } };
    expect(useAppStore.getState().readingNotes).toEqual([expected]);
    const { json } = await useAppStore.getState().exportBackup();
    const backup = JSON.parse(json);
    expect(backup.readingState.readingNotes).toEqual([expected]);
    await state.deleteReadingNote(note.id);
    for (const malformed of [{ color: 'teal' }, { style: 'other' }, { cfi: 'other' }, { cfi: 'epubcfi(' + 'a'.repeat(1024) + ')' }]) {
      backup.readingState.readingNotes[0].highlight = { ...expected.highlight, ...malformed };
      expect((await state.importBackup(JSON.stringify(backup))).ok).toBe(false);
      expect(useAppStore.getState().readingNotes).toEqual([]);
    }
    expect((await state.importBackup(json)).ok).toBe(true);
    expect(useAppStore.getState().readingNotes).toEqual([expected]);
    resetAppStoreForTests();
    setupStoreRuntime({ db, kvStorage });
    await useAppStore.getState().bootstrap('2026-12-19');
    expect(useAppStore.getState().readingNotes).toEqual([expected]);
  });

  it('旧版分开存储的划线可迁移，导入不带样式的同 ID 笔记时不继承旧数据', async () => {
    const { db, kvStorage } = setupStoreRuntime();
    await useAppStore.getState().bootstrap('2026-12-18');
    const state = useAppStore.getState();
    const book = state.bookShelf[0]!;
    const chapter = book.chapters[0]!;
    const note = await state.addReadingNote({
      bookId: book.id, bookTitle: book.title, chapterIndex: 1, chapterTitle: chapter.chapterTitle,
      cardId: chapter.cards[0]!.id, passage: '旧版摘录', note: '迁移后保留',
    });
    const { json } = await useAppStore.getState().exportBackup();
    await kvStorage.setItem('lumitalk.v4.reading_notes.v1', JSON.stringify([note]));
    const highlight = { color: 'pink', style: 'highlight', cfi: 'epubcfi(/6/2!/4/6/1,:6,:7)' } as const;
    const legacy = vi.spyOn(readerStyles, 'loadNoteHighlightStyles').mockReturnValue({ [note.id]: highlight });
    try {
      resetAppStoreForTests();
      setupStoreRuntime({ db, kvStorage });
      await useAppStore.getState().bootstrap('2026-12-19');
      expect(useAppStore.getState().readingNotes).toEqual([{ ...note, highlight }]);
      expect(JSON.parse((await useAppStore.getState().exportBackup()).json)
        .readingState.readingNotes[0].highlight).toEqual(highlight);
      expect((await useAppStore.getState().importBackup(json)).ok).toBe(true);
      resetAppStoreForTests();
      setupStoreRuntime({ db, kvStorage });
      await useAppStore.getState().bootstrap('2026-12-20');
      expect(useAppStore.getState().readingNotes).toEqual([note]);
    } finally {
      legacy.mockRestore();
    }
  });

  it('keeps the last committed note on quota failure and serializes later edits', async () => {
    const { kvStorage } = setupStoreRuntime();
    await useAppStore.getState().bootstrap('2026-12-18');
    const state = useAppStore.getState();
    const book = state.bookShelf[0]!;
    const chapter = book.chapters[0]!;
    const source = {
      bookId: book.id, bookTitle: book.title, chapterIndex: 1, chapterTitle: chapter.chapterTitle,
      cardId: chapter.cards[0]!.id, passage: '第一句', note: '保留笔记',
    };
    const item = await state.addReadingNote(source);
    let fail = true;
    setAppPreferencesStorageForTests({
      ...kvStorage,
      setItem: async (key, value) => {
        if (fail && key.includes('reading_notes')) throw new Error('storage unavailable');
        await Promise.resolve();
        await kvStorage.setItem(key, value);
      },
    });
    await expect(state.editReadingNote(item.id, '无法保存')).rejects.toThrow('可用空间');
    await expect(state.editReadingNote(item.id, item.note, item.note, {
      color: 'pink', style: 'highlight',
    })).rejects.toThrow('可用空间');
    await expect(state.deleteReadingNote(item.id)).rejects.toThrow('可用空间');
    await expect(state.addReadingNote(source)).rejects.toThrow('可用空间');
    expect(useAppStore.getState().readingNotes).toEqual([item]);
    fail = false;
    const [added] = await Promise.all([
      state.addReadingNote({ ...source, note: '第二条' }),
      state.editReadingNote(item.id, '已修改', item.note),
    ]);
    expect(useAppStore.getState().readingNotes).toEqual([added, { ...item, note: '已修改' }]);
  });

  it('3. readingNotes 与 favoriteReplies 持久化存活，且 importBackup 恢复后旧数据集残留被彻底清空隔离', async () => {
    const bundle = setupStoreRuntime();
    await useAppStore.getState().bootstrap('2026-12-18');

    const book = useAppStore.getState().bookShelf[0]!;
    const card = book.chapters[0]!.cards[0]!;

    // 先导出干净备份快照
    const cleanBackup = await useAppStore.getState().exportBackup();

    // 在旧数据集中写入阅读位置、读书笔记与金句收藏
    await useAppStore.getState().saveBookReadingPosition({
      bookId: book.id,
      cardId: card.id,
      chapterIndex: 1,
      chapterTitle: book.chapters[0]!.chapterTitle,
      scrollOffset: 150,
    });
    const note1 = await useAppStore.getState().addReadingNote({
      bookId: book.id,
      bookTitle: book.title,
      chapterIndex: 1,
      chapterTitle: book.chapters[0]!.chapterTitle,
      cardId: card.id,
      passage: '区分观察与评论是清晰表达的第一步。',
      note: '下次开会反馈先说具体数据，不贴标签。',
    });
    const favAdded = useAppStore.getState().toggleFavoriteReply({
      source: 'voice',
      topicLabel: '温和拒绝',
      text: '我很重视这件事，不过本周排期已满，我们下周二再推进好吗？',
      cardId: card.id,
    });
    expect(favAdded).toBe(true);

    // 设置阅读器 UI 偏好（属跨数据集纯 UI 偏好）
    await useAppStore.getState().setReaderFontSize(24);
    await useAppStore.getState().toggleReaderNightMode();

    // 模拟刷新重建 -> readingNotes 与 favoriteReplies 必须持久化存活
    resetAppStoreForTests();
    setupStoreRuntime({ db: bundle.db, kvStorage: bundle.kvStorage });
    await useAppStore.getState().bootstrap('2026-12-18');

    expect(useAppStore.getState().readingNotes).toHaveLength(1);
    expect(useAppStore.getState().readingNotes[0]!.id).toBe(note1.id);
    expect(useAppStore.getState().favoriteReplies).toHaveLength(1);
    expect(useAppStore.getState().favoriteReplies[0]!.text).toContain(
      '本周排期已满'
    );

    // 删除笔记也能持久化生效，再重新添加一条以测试 importBackup 清理
    await useAppStore.getState().deleteReadingNote(note1.id);
    expect(useAppStore.getState().readingNotes).toHaveLength(0);
    await useAppStore.getState().addReadingNote({
      bookId: book.id,
      bookTitle: book.title,
      chapterIndex: 1,
      chapterTitle: book.chapters[0]!.chapterTitle,
      cardId: card.id,
      passage: '旧数据集残留段落',
      note: '恢复备份后必须彻底清除这条残留笔记',
    });

    // 执行备份恢复 -> 旧数据集的 readingProgressByBook / readingNotes / favoriteReplies 必须全部清空隔离
    const restoreRes = await useAppStore
      .getState()
      .importBackup(cleanBackup.json);
    expect(restoreRes.ok).toBe(true);

    const afterRestore = useAppStore.getState();
    expect(afterRestore.readingProgressByBook).toEqual({});
    expect(afterRestore.readingNotes).toEqual([]);
    expect(afterRestore.favoriteReplies).toEqual([]);
    // 纯 UI 排版偏好保留
    expect(afterRestore.readerFontSize).toBe(24);
    expect(afterRestore.readerNightMode).toBe(true);

    // 再次模拟刷新重建 -> KV Storage 中的旧残留也已被清掉，绝不幽灵复活
    resetAppStoreForTests();
    setupStoreRuntime({ db: bundle.db, kvStorage: bundle.kvStorage });
    await useAppStore.getState().bootstrap('2026-12-18');

    expect(useAppStore.getState().readingProgressByBook).toEqual({});
    expect(useAppStore.getState().readingNotes).toEqual([]);
    expect(useAppStore.getState().favoriteReplies).toEqual([]);
  });

  it('4. openHistoryVoiceSession 严格只读隔离，绝不污染当前 voiceTranscript、activeVoiceSessionId 与复盘态', async () => {
    setupStoreRuntime();
    await useAppStore.getState().bootstrap('2026-12-18');

    // 先完成一场历史语音会话 A
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'device_speech',
    });
    const sessionAId = useAppStore.getState().activeVoiceSessionId!;
    await useAppStore.getState().sendVoiceText('历史会话A的第一句练习');
    const finishedA = await useAppStore.getState().finishVoiceSession({
      preferOfflineReview: true,
    });
    expect(finishedA?.session.id).toBe(sessionAId);
    expect(useAppStore.getState().lastFinishedVoiceSession?.id).toBe(sessionAId);

    // 开启新的活跃会话 B
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'device_speech',
    });
    const sessionBId = useAppStore.getState().activeVoiceSessionId!;
    expect(sessionBId).not.toBe(sessionAId);
    await useAppStore.getState().sendVoiceText('当前活跃会话B的实时发言');

    const activeTranscriptSnapshot = [...useAppStore.getState().voiceTranscript];
    const lastFinishedSnapshot = useAppStore.getState().lastFinishedVoiceSession;
    const lastReviewSnapshot = useAppStore.getState().lastVoiceReview;
    expect(activeTranscriptSnapshot.length).toBeGreaterThanOrEqual(2);

    // 打开历史会话 A（按 ID）-> 仅写 viewingHistoryVoiceSession，严禁污染会话 B
    const opened = await useAppStore
      .getState()
      .openHistoryVoiceSession(sessionAId);
    expect(opened?.id).toBe(sessionAId);

    const stateWhileViewing = useAppStore.getState();
    expect(stateWhileViewing.viewingHistoryVoiceSession?.id).toBe(sessionAId);
    expect(
      stateWhileViewing.viewingHistoryVoiceSession?.transcript.some((e) =>
        e.text.includes('历史会话A的第一句练习')
      )
    ).toBe(true);
    expect(stateWhileViewing.activeVoiceSessionId).toBe(sessionBId);
    expect(stateWhileViewing.voiceTranscript).toEqual(activeTranscriptSnapshot);
    expect(stateWhileViewing.lastFinishedVoiceSession).toEqual(
      lastFinishedSnapshot
    );
    expect(stateWhileViewing.lastVoiceReview).toEqual(lastReviewSnapshot);

    // 关闭历史只读查看 -> 活跃会话 B 依然完整保留
    useAppStore.getState().closeHistoryVoiceSession();
    expect(useAppStore.getState().viewingHistoryVoiceSession).toBeNull();
    expect(useAppStore.getState().activeVoiceSessionId).toBe(sessionBId);
    expect(useAppStore.getState().voiceTranscript).toEqual(
      activeTranscriptSnapshot
    );
  });

  it('5. 通话中调用 openHistoryVoiceSession / pauseOrStopVoiceForViewSwitch / switchToQuietText 立即停麦（0 音频帧泄漏），切回后可正常开启对话', async () => {
    const sentChunks: string[] = [];
    const chunkHandlerRef: { current: ((b64: string) => void) | null } = {
      current: null,
    };
    let stopCaptureCalls = 0;
    const setMutedCalls: boolean[] = [];
    let interruptPlaybackCalls = 0;

    const fakeAudioBridge: AudioBridge = {
      startCapture: async (onAudioChunk) => {
        chunkHandlerRef.current = onAudioChunk;
        return {
          captureId: 1,
          stop: async () => {
            stopCaptureCalls += 1;
          },
        };
      },
      stopCapture: async () => {
        stopCaptureCalls += 1;
      },
      playAudioChunk: () => undefined,
      interruptPlayback: () => {
        interruptPlaybackCalls += 1;
      },
      setMuted: (muted: boolean) => {
        setMutedCalls.push(muted);
      },
      close: async () => undefined,
    };

    const liveProvider: VoiceProvider = {
      transport: 'gemini_live',
      async connect(_config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
        return {
          transport: 'gemini_live',
          sendAudioChunk: (pcm16Base64: string) => {
            sentChunks.push(pcm16Base64);
          },
          sendToolResponse: () => undefined,
          interrupt: () => undefined,
          close: async () => undefined,
        };
      },
    };

    setupStoreRuntime({
      audioBridge: fakeAudioBridge,
      resolveVoiceProvider: async () => ({
        provider: liveProvider,
        endpointId: 'ep-live-test',
      }),
    });
    await useAppStore.getState().bootstrap('2026-12-18');

    // 先写入一条历史记录以供打开
    const offlineSession = await useAppStore
      .getState()
      .loadVoiceSessionHistory(5);
    expect(offlineSession).toEqual([]);

    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'gemini_live',
      enableMicrophone: true,
    });
    expect(useAppStore.getState().voiceMicActive).toBe(true);
    expect(useAppStore.getState().voiceMuted).toBe(false);

    // 通话中发一帧验证链路正常
    chunkHandlerRef.current?.('FRAME_OK_1');
    expect(sentChunks).toEqual(['FRAME_OK_1']);

    // 1) 通话中调用 pauseOrStopVoiceForViewSwitch -> 立即停麦且 0 音频帧泄漏
    await useAppStore.getState().pauseOrStopVoiceForViewSwitch('切换视图');
    expect(stopCaptureCalls).toBeGreaterThanOrEqual(1);
    expect(setMutedCalls.at(-1)).toBe(true);
    expect(interruptPlaybackCalls).toBeGreaterThanOrEqual(1);
    expect(useAppStore.getState().voiceMicActive).toBe(false);
    expect(useAppStore.getState().voiceCapturePaused).toBe(true);
    expect(useAppStore.getState().voiceMuted).toBe(true);

    // 即使底层回调或外部仍推帧，也必须 0 泄漏
    chunkHandlerRef.current?.('LEAK_FRAME_AFTER_PAUSE');
    useAppStore.getState().sendVoiceAudioChunk('LEAK_FRAME_DIRECT');
    expect(sentChunks).toEqual(['FRAME_OK_1']);

    // 2) 恢复采集后再调用 openHistoryVoiceSession -> 同样立即停麦且 0 泄漏
    const resumed = await useAppStore.getState().resumeVoiceCapture();
    expect(resumed).toBe(true);
    expect(useAppStore.getState().voiceMicActive).toBe(true);
    chunkHandlerRef.current?.('FRAME_OK_2');
    expect(sentChunks).toEqual(['FRAME_OK_1', 'FRAME_OK_2']);

    await useAppStore.getState().openHistoryVoiceSession({
      id: 'hist-readonly-1',
      voiceMode: 'free_talk',
      transport: 'device_speech',
      endpointId: null,
      status: 'reviewed',
      isDemo: false,
      loadedKnowledgeIds: [],
      citedKnowledgeIds: [],
      transcript: [
        {
          role: 'user',
          text: '历史只读发言',
          timestamp: '2026-12-18T08:00:00.000Z',
        },
      ],
      prosody: null,
      review: null,
      durationSec: 12,
      createdAt: '2026-12-18T08:00:00.000Z',
      updatedAt: '2026-12-18T08:00:12.000Z',
    });

    expect(useAppStore.getState().voiceMicActive).toBe(false);
    expect(useAppStore.getState().voiceCapturePaused).toBe(true);
    expect(useAppStore.getState().viewingHistoryVoiceSession?.id).toBe(
      'hist-readonly-1'
    );
    chunkHandlerRef.current?.('LEAK_FRAME_IN_HISTORY');
    useAppStore.getState().sendVoiceAudioChunk('LEAK_FRAME_IN_HISTORY_2');
    expect(sentChunks).toEqual(['FRAME_OK_1', 'FRAME_OK_2']);

    // 3) 切换安静文字模式再切回语音模式 -> 清理悬空态并可立即恢复/重新开口
    await useAppStore.getState().switchToQuietText('切安静文字');
    expect(useAppStore.getState().voiceMicActive).toBe(false);

    useAppStore.getState().switchBackToVoiceFromQuietText();
    expect(useAppStore.getState().viewingHistoryVoiceSession).toBeNull();
    expect(useAppStore.getState().voiceScreenFocused).toBe(true);
    const resumedAgain = await useAppStore.getState().resumeVoiceCapture();
    expect(resumedAgain).toBe(true);
    expect(useAppStore.getState().voiceMicActive).toBe(true);
  });

  it('6. discardPendingVoiceClip 立即失效重试令牌，挂起中的延迟重试绝不再外发已放弃片段', async () => {
    let shouldFailFirst = true;
    let releaseContextSync!: () => void;
    const contextSyncPromise = new Promise<void>((resolve) => {
      releaseContextSync = resolve;
    });
    const sentTurnChunks: string[] = [];
    let commitCalls = 0;

    const turnProvider: VoiceProvider = {
      transport: 'turn_audio',
      async connect(_config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
        return {
          transport: 'turn_audio',
          sendAudioChunk: (b64: string) => {
            sentTurnChunks.push(b64);
          },
          commitUtterance: async () => {
            commitCalls += 1;
            if (shouldFailFirst) {
              shouldFailFirst = false;
              throw new Error('503 Service Unavailable');
            }
          },
          updateContext: async () => {
            await contextSyncPromise;
          },
          sendToolResponse: () => undefined,
          interrupt: () => undefined,
          close: async () => undefined,
        };
      },
    };

    const fakeClip: RecordedVoiceClip = {
      audioUri: 'data:audio/wav;base64,UklGRg==',
      audioBase64: 'DISCARD_ME_AUDIO_B64',
      mimeType: 'audio/wav',
      durationSec: 2,
      recognizedText: '这条录音将被放弃',
    };
    let recordingFlag = false;
    const recorderStub: VoiceClipRecorderController = {
      get isRecording() {
        return recordingFlag;
      },
      startHoldRecording: async () => {
        recordingFlag = true;
      },
      stopHoldRecording: async () => {
        recordingFlag = false;
        return fakeClip;
      },
      cancelHoldRecording: async () => {
        recordingFlag = false;
      },
      playAudioUri: async () => undefined,
      stopAudioPlayback: () => undefined,
      speakCoachText: () => undefined,
      stopCoachSpeech: () => undefined,
      stopAll: async () => {
        recordingFlag = false;
      },
    };
    setVoiceClipRecorderOverride(recorderStub);

    setupStoreRuntime({
      resolveVoiceProvider: async () => ({
        provider: turnProvider,
        endpointId: 'ep-turn-test',
      }),
    });
    await useAppStore.getState().bootstrap('2026-12-18');

    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'turn_audio',
    });

    // 首轮按住说话触发 503 -> 留下 pendingVoiceClip
    await useAppStore.getState().startHoldToSpeak();
    await useAppStore.getState().releaseHoldToSpeak();
    expect(useAppStore.getState().pendingVoiceClip?.audioBase64).toBe(
      'DISCARD_ME_AUDIO_B64'
    );
    expect(sentTurnChunks).toHaveLength(1);
    expect(commitCalls).toBe(1);

    // 挂起一次 topic 同步并立刻发起 retryPendingVoiceClip
    const pendingTopicSync = useAppStore
      .getState()
      .setVoiceTopicId('gentle_refusal');
    const retryPromise = useAppStore.getState().retryPendingVoiceClip();

    // 在重试等待期间用户放弃该片段
    useAppStore.getState().discardPendingVoiceClip();
    expect(useAppStore.getState().pendingVoiceClip).toBeNull();

    // 放行同步 -> 已放弃片段绝不可外发
    releaseContextSync();
    await pendingTopicSync;
    const retryOk = await retryPromise;

    expect(retryOk).toBe(false);
    expect(sentTurnChunks).toHaveLength(1);
    expect(commitCalls).toBe(1);
    expect(useAppStore.getState().pendingVoiceClip).toBeNull();
  });

  it('7. findBookImportStatusForCatalogBook 在无内置书时正常下载导入原书，且 4 阶段下载态与 previewDocumentImport 字段完整透传', async () => {
    expect(BUILTIN_BOOKS).toHaveLength(0);

    const mdText =
      '# 第一章 观察与评论\n\n当只陈述客观事实时，对方更容易听见你的真实想法，减少情绪对抗。\n\n# 第二章 表达需要与请求\n\n提出具体、正向、可执行的请求，能让关系合作更加轻松。';
    const mdBytes = new TextEncoder().encode(mdText);
    const sha256 = await computeSha256Hex(mdBytes);

    const catalogBook: BookSourceBookItem = {
      id: 'src-book-nvc-full',
      code: 'nvc-full',
      title: '非暴力沟通',
      author: '马歇尔·卢森堡',
      categoryId: 'cat-empathy',
      dimension: 'empathy',
      format: 'md',
      path: 'nvc.md',
      sizeBytes: mdBytes.byteLength,
      sha256,
      description: '完整原书',
      coverColor: '#C85A28',
    };
    const catalog = createSampleCatalog('晴语私藏书库', [catalogBook]);

    const fetchImpl: BookSourceFetchLike = async (url) => {
      if (url === 'https://books.example.com/catalog.json') {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://books.example.com/books/nvc.md') {
        return new Response(mdBytes, {
          status: 200,
          headers: {
            'content-type': 'text/markdown',
            'content-length': String(mdBytes.byteLength),
          },
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    setupStoreRuntime({ bookSourceFetch: fetchImpl });
    await useAppStore.getState().bootstrap('2026-12-18');

    await useAppStore.getState().saveBookSource({
      id: 'src-nvc',
      name: '私有书库',
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'none',
    });

    const statusBefore = useAppStore
      .getState()
      .findBookImportStatusForCatalogBook(catalogBook, 'src-nvc');
    expect(statusBefore.importedBookId).toBeNull();
    expect(statusBefore.matchedBuiltinBookId).toBeNull();
    expect(
      useAppStore.getState().findImportedBookIdForCatalogBook(catalogBook)
    ).toBeNull();

    // 监听下载 4 阶段状态流转（catalog -> downloading -> verifying -> ready）
    const observedStages: BookSourceDownloadStage[] = [];
    const unsub = useAppStore.subscribe((state, prev) => {
      if (state.bookSourceDownloadStage !== prev.bookSourceDownloadStage) {
        observedStages.push(state.bookSourceDownloadStage);
      }
    });

    const downloaded = await useAppStore.getState().downloadBookFromSource({
      sourceId: 'src-nvc',
      book: catalogBook,
    });
    unsub();

    expect(downloaded).not.toBeNull();
    expect(downloaded!.alreadyImportedBookId).toBeNull();
    expect(downloaded!.matchedBuiltinBookId).toBeNull();
    expect(observedStages).toEqual(
      expect.arrayContaining(['catalog', 'downloading', 'verifying', 'ready'])
    );
    expect(useAppStore.getState().bookSourceDownloadStage).toBe('ready');

    const preview = await useAppStore.getState().previewDocumentImport({
      fileName: downloaded!.fileName,
      bytes: downloaded!.bytes,
      bookTitle: downloaded!.bookTitle,
      bookAuthor: downloaded!.bookAuthor,
      dimension: downloaded!.dimension,
      localOnly: true,
      preferOffline: true,
    });
    expect(typeof preview.estimatedAiCalls).toBe('number');
    expect(preview.estimatedAiCalls).toBe(0);
    expect(Array.isArray(preview.warnings)).toBe(true);

    const committed = await useAppStore.getState().commitDocumentImport({
      sourceGroupId: preview.sourceGroupId,
      bookId: `booksource:src-nvc:${catalogBook.id}`,
      bookTitle: preview.bookTitle,
      bookAuthor: preview.bookAuthor,
      bookCoverColor: preview.bookCoverColor,
      cards: preview.cards,
    });
    expect(committed.bookId).toBeTruthy();

    const statusAfter = useAppStore
      .getState()
      .findBookImportStatusForCatalogBook(catalogBook, 'src-nvc');
    expect(statusAfter.importedBookId).toBe(committed.bookId);
    expect(statusAfter.matchedBuiltinBookId).toBeNull();
  });

  it('8. saveBookSource 改 URL 立即清内存缓存，慢 loadBookSourceCatalog 在改 URL 或删源后绝不回写复活', async () => {
    const catalogA = createSampleCatalog('旧站点A', [
      {
        id: 'book-a',
        code: 'a',
        title: '旧站书籍A',
        author: '作者A',
        categoryId: 'cat-empathy',
        dimension: 'empathy',
        format: 'md',
        path: 'a.md',
        sizeBytes: 120,
      },
    ]);
    const catalogB = createSampleCatalog('新站点B', [
      {
        id: 'book-b',
        code: 'b',
        title: '新站书籍B',
        author: '作者B',
        categoryId: 'cat-empathy',
        dimension: 'empathy',
        format: 'md',
        path: 'b.md',
        sizeBytes: 120,
      },
    ]);

    let slowFetchCallCount = 0;
    let releaseSlowFetchA!: () => void;
    const slowFetchAPromise = new Promise<void>((resolve) => {
      releaseSlowFetchA = resolve;
    });
    let releaseSlowFetchDel!: () => void;
    const slowFetchDelPromise = new Promise<void>((resolve) => {
      releaseSlowFetchDel = resolve;
    });

    const fetchImpl: BookSourceFetchLike = async (url) => {
      if (url === 'https://site-a.example.com/catalog.json') {
        slowFetchCallCount += 1;
        if (slowFetchCallCount >= 2) {
          await slowFetchAPromise;
        }
        return new Response(JSON.stringify(catalogA), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://site-b.example.com/catalog.json') {
        return new Response(JSON.stringify(catalogB), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://site-del.example.com/catalog.json') {
        await slowFetchDelPromise;
        return new Response(JSON.stringify(catalogA), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    setupStoreRuntime({ bookSourceFetch: fetchImpl });
    await useAppStore.getState().bootstrap('2026-12-18');

    // 场景 A：修改 catalogUrl 立即清理内存 bookSourceCatalogs，且在途慢刷新绝不复活旧目录
    await useAppStore.getState().saveBookSource({
      id: 'src-switch',
      name: '切换书源',
      catalogUrl: 'https://site-a.example.com/catalog.json',
      authType: 'none',
    });
    await useAppStore.getState().loadBookSourceCatalog('src-switch');
    expect(
      useAppStore.getState().bookSourceCatalogs['src-switch']?.catalog.sourceName
    ).toBe('旧站点A');

    const slowRefreshPromise = useAppStore
      .getState()
      .loadBookSourceCatalog('src-switch', { forceRefresh: true });

    // 立刻换站为 site-b -> 内存缓存立刻清空
    await useAppStore.getState().saveBookSource({
      id: 'src-switch',
      name: '切换书源',
      catalogUrl: 'https://site-b.example.com/catalog.json',
      authType: 'none',
    });
    expect(useAppStore.getState().bookSourceCatalogs['src-switch']).toBeUndefined();

    // 放行旧站点慢请求 -> 必须丢弃，绝不回写旧站点目录也不报误导性错误
    releaseSlowFetchA();
    const slowRes = await slowRefreshPromise;
    expect(slowRes).toBeNull();
    expect(useAppStore.getState().bookSourceCatalogs['src-switch']).toBeUndefined();
    expect(useAppStore.getState().bookSourceError).toBeNull();

    // 场景 B：删除书源后，在途慢刷新绝不复活已删书源或目录缓存
    await useAppStore.getState().saveBookSource({
      id: 'src-del',
      name: '待删书源',
      catalogUrl: 'https://site-del.example.com/catalog.json',
      authType: 'none',
    });
    const slowDelLoadPromise = useAppStore
      .getState()
      .loadBookSourceCatalog('src-del', { forceRefresh: true });

    await useAppStore.getState().deleteBookSource('src-del');
    expect(
      useAppStore.getState().bookSources.some((s) => s.id === 'src-del')
    ).toBe(false);

    releaseSlowFetchDel();
    const slowDelRes = await slowDelLoadPromise;
    expect(slowDelRes).toBeNull();
    expect(
      useAppStore.getState().bookSources.some((s) => s.id === 'src-del')
    ).toBe(false);
    expect(useAppStore.getState().bookSourceCatalogs['src-del']).toBeUndefined();
  });

  it('9. askAboutBookPassage、distillSingleChapter 与 startBookChapterVoicePractice（cardId 透传 + localOnly 强制离线提示）端到端打通', async () => {
    let llmCallCount = 0;
    const bundle = setupStoreRuntime({
      createLLMProvider: () => ({
        id: 'mock-llm',
        async chat() {
          llmCallCount += 1;
          return 'AI回答：先接住对方情绪再提出清晰请求。';
        },
        async generateStructured(_messages, schema) {
          llmCallCount += 1;
          return schema.parse({
            title: '先听懂感受再表达',
            dimension: 'empathy',
            sourceLabel: '共情对话笔记',
            summary: 'AI精炼摘要：通过观察与共情先安抚情绪再沟通行动。',
            coreMechanism:
              '情绪先于理性被大脑处理，共情复述能快速降低杏仁核防御。',
            commonPitfall: '一上来就给建议或指责对方太敏感。',
            mantra: '先接情绪再谈方案',
            exampleDialogue:
              '听起来这件事确实让你挺有压力，我们一起拆分第一步吧。',
          });
        },
        async testConnection() {
          return { ok: true, latencyMs: 10, message: 'OK' };
        },
      }),
      resolveVoiceProvider: async ({ requestedTransport }) => {
        if (requestedTransport === 'device_speech') {
          return {
            provider: new DeviceSpeechVoiceProvider({
              offlineCoach: bundle.offlineCoach,
              speechAdapter: {
                speak: () => undefined,
                stop: () => undefined,
              },
            }),
            endpointId: null,
          };
        }
        return {
          provider: {
            transport: 'turn_audio',
            async connect(): Promise<VoiceSessionHandle> {
              return {
                transport: 'turn_audio',
                sendAudioChunk: () => undefined,
                sendToolResponse: () => undefined,
                interrupt: () => undefined,
                close: async () => undefined,
              };
            },
          },
          endpointId: 'ep-online-voice',
        };
      },
    });
    await useAppStore.getState().bootstrap('2026-12-18');

    // 配置一个可用的在线文本端点用于验证 distillSingleChapter
    await useAppStore.getState().saveEndpointAndKey({
      name: '测试在线模型',
      providerId: 'openai_compatible',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      requiresApiKey: true,
      apiKey: 'sk-test-v40-key',
      isActive: true,
    });

    // 导入一本带 2 节内容的测试书
    const preview = await useAppStore.getState().previewDocumentImport({
      fileName: 'empathy-guide.md',
      rawText:
        '# 第一章 先听懂感受\n\n当伴侣表达疲惫时，先不要急着讲道理，而是复述你听到的感受，让对方感到被理解。\n\n# 第二章 提出清晰请求\n\n把抱怨转化成具体可执行的正向请求，例如说明今天晚上希望一起散步二十分钟。',
      bookTitle: '共情对话笔记',
      bookAuthor: '测试作者',
      dimension: 'empathy',
      preferOffline: true,
      localOnly: false,
    });
    const committed = await useAppStore.getState().commitDocumentImport({
      sourceGroupId: preview.sourceGroupId,
      bookId: preview.bookId,
      bookTitle: preview.bookTitle,
      bookAuthor: preview.bookAuthor,
      bookCoverColor: preview.bookCoverColor,
      cards: preview.cards,
    });
    const importedBook = useAppStore.getState().getBookById(committed.bookId!)!;
    const chapter1 = importedBook.chapters[0]!;
    const card1 = chapter1.cards[0]!;
    const chapter2 = importedBook.chapters[1]!;
    const card2 = chapter2.cards[0]!;

    // 1) askAboutBookPassage（localOnly=true 严格离线 0 外发）
    const askRes = await useAppStore.getState().askAboutBookPassage({
      passage: '当伴侣表达疲惫时，先不要急着讲道理，而是复述你听到的感受。',
      action: 'compare',
      bookId: importedBook.id,
      bookTitle: importedBook.title,
      chapterTitle: chapter1.chapterTitle,
      cardId: card1.id,
      localOnly: true,
    });
    expect(askRes.usedOnlineModel).toBe(false);
    expect(askRes.answer.length).toBeGreaterThan(0);
    expect(Array.isArray(askRes.crossBookMatches)).toBe(true);
    expect(llmCallCount).toBe(0);

    // 2) distillSingleChapter -> 更新该章卡片并自动刷新 knowledgeItems 与 bookShelf
    const distillRes = await useAppStore.getState().distillSingleChapter({
      bookId: importedBook.id,
      chapterId: chapter1.chapterId,
    });
    expect(distillRes.usedOnlineModel).toBe(true);
    expect(distillRes.updatedItems).toHaveLength(1);
    expect(llmCallCount).toBe(1);
    const refreshedCard1 = useAppStore
      .getState()
      .knowledgeItems.find((item) => item.id === card1.id)!;
    expect(refreshedCard1.summary).toContain('AI精炼摘要');
    expect(
      useAppStore
        .getState()
        .getBookById(importedBook.id)!
        .chapters[0]!.cards[0]!.summary
    ).toContain('AI精炼摘要');

    // 3) 将第 2 章设为 localOnly -> startBookChapterVoicePractice 完整透传 cardId 并强制离线 + 展示提示文案
    await useAppStore.getState().setKnowledgeLocalOnly(card2.id, true);
    await useAppStore.getState().startBookChapterVoicePractice({
      bookId: importedBook.id,
      chapterId: chapter2.chapterId,
      cardId: card2.id,
      loadedKnowledgeIds: [card1.id, card2.id],
      transport: 'turn_audio',
    });

    const voiceState = useAppStore.getState();
    expect(voiceState.voiceTransport).toBe('device_speech');
    expect(voiceState.voiceLoadedKnowledgeIds[0]).toBe(card2.id);
    expect(voiceState.voiceForcedOfflineForLocalOnly).toBe(true);
    expect(voiceState.voiceLocalOnlyNotice).toBe(
      '本节为「仅本机」。允许本节在线使用后，可以发起 AI 通话。'
    );
    expect(voiceState.toast?.message).toBe(
      '本节为「仅本机」。允许本节在线使用后，可以发起 AI 通话。'
    );
  });
});
