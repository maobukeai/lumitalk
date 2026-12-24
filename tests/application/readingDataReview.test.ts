import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppRuntime, resetAppRuntimeForTests, setAppRuntimeForTests } from '../../src/bootstrap';
import { KnowledgeItemSchema } from '../../src/domain/schemas';
import type { WebnovelDirectory } from '../../src/domain/webnovelDirectory';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import { LocalBookSourceStore } from '../../src/infrastructure/bookSource';
import { buildMainlandNovelContinuationTrailer } from '../../src/infrastructure/bookSource/mainlandNovelSources';
import { createNodeSqliteDriver, SqliteRepository } from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  resetAppStoreForTests,
  setAppPreferencesStorageForTests,
  useAppStore,
} from '../../src/state/useAppStore';

const { downloadBatch, fetchDirectory } = vi.hoisted(() => ({
  downloadBatch: vi.fn(), fetchDirectory: vi.fn(),
}));
vi.mock('../../src/infrastructure/bookSource/mainlandNovelSources', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/infrastructure/bookSource/mainlandNovelSources')>();
  return { ...actual, downloadMainlandNovelChapterBatch: downloadBatch, fetchMainlandNovelFullDirectory: fetchDirectory };
});

const get = useAppStore.getState;
const bookId = 'book-reading-check';
const bookTitle = '测试图书';
const now = '2026-12-23T00:00:00.000Z';
const sourceUrl = 'https://www.luo8.cc/1/200/';
const directory: WebnovelDirectory = {
  version: 1,
  sourceUrl,
  sourceLabel: '测试书源',
  bookTitle,
  bookAuthor: '测试作者',
  totalChapters: 72,
  fetchedAt: now,
  chapters: Array.from({ length: 72 }, (_, i) => ({
    index: i + 1, id: String(i + 1), title: `第${i + 1}章`, url: `${sourceUrl}${i + 1}.html`,
  })),
};
const downloaded = {
  bookTitle, bookAuthor: directory.bookAuthor, sourceLabel: directory.sourceLabel, cleanUrl: sourceUrl,
  startChapterIndex: 1, fetchedChapterCount: 1, totalChapters: 72, hasMoreChapters: true,
  chapters: [{ chapterIndex: 2, title: '第2章 标题', body: '第2章正文内容，足够用来切分章节。' }],
};

async function setup() {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('禁止测试联网'); }));
  const db = new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  const kv = createMemoryKeyValueStorage();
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
    clock: () => new Date(now),
  });
  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(kv);
  await get().bootstrap('2026-12-23');
  const card = KnowledgeItemSchema.parse({
    id: 'card-web-1', title: '第1章 开篇', dimension: 'sunshine', source: 'user',
    sourceLabel: directory.sourceLabel, summary: '摘要', coreMechanism: '机制', commonPitfall: '误区',
    mantra: '口诀', exampleDialogue: '对话', userNote: '', mastery: 'new', nextReviewAt: null,
    reviewCount: 0, bookmarked: false, createdAt: now, updatedAt: now,
    rawSourceText: '第1章正文。' + buildMainlandNovelContinuationTrailer({
      cleanUrl: sourceUrl, loadedChapters: 1, totalChapters: 72,
    }),
    sourceGroupId: bookId, sectionTitle: '第1章 开篇', sectionIndex: 1, lastReviewedDate: null,
    localOnly: false, bookId, bookTitle, bookAuthor: directory.bookAuthor,
    chapterId: `${bookId}-ch-1`, chapterIndex: 1, chapterTitle: '第1章 开篇', lifeCase: '',
  });
  await repository.knowledgeRepo.upsertItems([card]);
  await get().reloadKnowledge();
  const dirs = { [bookId]: directory };
  await kv.setItem('lumitalk.v5.webnovel_directories.v1', JSON.stringify(dirs));
  useAppStore.setState({ webnovelDirectoriesByBookId: dirs });
  return { repository, kv };
}

afterEach(async () => {
  resetAppStoreForTests();
  setAppPreferencesStorageForTests(null);
  await resetAppRuntimeForTests();
  downloadBatch.mockReset();
  fetchDirectory.mockReset();
  vi.unstubAllGlobals();
});

function addNote(note: string) {
  return get().addReadingNote({
    bookId, bookTitle, chapterIndex: 1, chapterTitle: '第1章 开篇',
    cardId: 'card-web-1', passage: '第1章正文。', note,
  });
}

describe('阅读数据应在删除与恢复时保持一致', () => {
  it('用户明确保留的划线笔记在删书后仍可经备份迁移', async () => {
    await setup();
    await addNote('保留我的笔记');
    const originalNote = get().readingNotes[0]!;
    await get().deleteBookFromShelf(bookId, { deleteNotes: false });
    expect(get().readingNotes).toHaveLength(1);
    const { json } = await get().exportBackup();
    const snapshot = JSON.parse(json);
    expect(snapshot.readingState.webnovelDirectoriesByBookId).toBeUndefined();
    snapshot.readingState.readingNotes[0].cardId = 'missing';
    expect(get().previewBackup(snapshot).ok).toBe(false);
    setAppPreferencesStorageForTests(createMemoryKeyValueStorage());
    expect((await get().importBackup(json)).ok).toBe(true);
    expect(get().readingNotes).toEqual([{ ...originalNote, cardId: '' }]);
    expect(JSON.parse((await get().exportBackup()).json).readingState.readingNotes).toEqual(get().readingNotes);
  });

  it.each(['写入抛错', '写入未生效', '数据库事务失败'])('恢复时%s，应报告失败并保留原数据', async failure => {
    const { kv, repository } = await setup();
    await addNote('备份内容');
    const { json } = await get().exportBackup();
    await addNote('仅旧库有的笔记');
    const original = get().readingNotes;
    await get().saveKnowledgeNote('card-web-1', '备份后修改的批注');
    const dbImport = vi.spyOn(repository, 'importSnapshot');
    if (failure === '数据库事务失败') dbImport.mockRejectedValueOnce(new Error('数据库写入失败'));
    const write = kv.setItem.bind(kv);
    kv.setItem = (key, value) => {
      if (key === 'lumitalk.v4.reading_notes.v1') {
        if (failure === '写入抛错') throw new Error('QuotaExceededError');
        if (failure === '写入未生效') return;
      }
      return write(key, value);
    };
    const result = await get().importBackup(json);
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('失败') });
    expect(dbImport).toHaveBeenCalledTimes(failure === '数据库事务失败' ? 1 : 0);
    await get().refreshAll();
    expect(get().readingNotes).toEqual(original);
    expect((await repository.knowledgeRepo.getItem('card-web-1'))?.userNote).toBe('备份后修改的批注');
    expect(await kv.getItem('lumitalk.v4.reading_progress.v1')).toBeNull();
  });

  it.each(['删除该书', '清除学习数据'])('续章下载中途%s，迟到的响应不应重新入库', async action => {
    const { repository, kv } = await setup();
    let release!: (batch: typeof downloaded) => void;
    const response = new Promise<typeof downloaded>(resolve => { release = resolve; });
    downloadBatch.mockReturnValueOnce(response);
    const pending = get().loadMoreWebnovelChapters(bookId, { targetChapterIndex: 2 });
    expect(downloadBatch).toHaveBeenCalledTimes(1);
    if (action === '删除该书') {
      await get().deleteBookFromShelf(bookId);
    } else {
      expect(await get().resetLearningData()).toBe('cleared');
    }
    expect(get().getBookById(bookId)).toBeNull();
    release(downloaded);
    expect((await pending).ok).toBe(false);
    expect(get().webnovelDirectoriesByBookId).toEqual({});
    expect(await kv.getItem('lumitalk.v5.webnovel_directories.v1')).toBeNull();
    const rows = await repository.knowledgeRepo.listItems();
    expect(rows.filter(item => item.bookId === bookId).map(item => item.chapterIndex)).toEqual([]);
    expect(get().getBookById(bookId)).toBeNull();
  });

  it('删书前发起的目录补抓不能在删书后写回', async () => {
    const { kv } = await setup();
    await kv.removeItem('lumitalk.v5.webnovel_directories.v1');
    useAppStore.setState({ webnovelDirectoriesByBookId: {} });
    let finish!: (dir: WebnovelDirectory) => void;
    fetchDirectory.mockReturnValueOnce(new Promise<WebnovelDirectory>(resolve => { finish = resolve; }));
    const pending = get().loadWebnovelDirectoryForBook(bookId);
    expect(fetchDirectory).toHaveBeenCalledOnce();
    await get().deleteBookFromShelf(bookId);
    finish(directory);
    expect(await pending).toBeNull();
    expect(get().webnovelDirectoriesByBookId).toEqual({});
    expect(await kv.getItem('lumitalk.v5.webnovel_directories.v1')).toBeNull();
  });

  it('恢复同一书籍后旧请求失效且不清掉新请求的加载标记', async () => {
    await setup();
    const { json } = await get().exportBackup();
    let finishOld!: (value: typeof downloaded) => void;
    let finishNew!: (value: typeof downloaded) => void;
    downloadBatch.mockReturnValueOnce(new Promise(resolve => { finishOld = resolve; }))
      .mockReturnValueOnce(new Promise(resolve => { finishNew = resolve; }));
    const oldRequest = get().loadMoreWebnovelChapters(bookId);
    expect((await get().importBackup(json)).ok).toBe(true);
    const newRequest = get().loadMoreWebnovelChapters(bookId);
    finishOld(downloaded);
    expect((await oldRequest).ok).toBe(false);
    expect((await get().loadMoreWebnovelChapters(bookId)).ok).toBe(false);
    expect(downloadBatch).toHaveBeenCalledTimes(2);
    await get().saveKnowledgeNote('card-web-1', '下载时写的批注');
    finishNew(downloaded);
    expect((await newRequest).ok).toBe(true);
    expect(get().getBookById(bookId)?.chapters[0]?.cards[0]?.userNote).toBe('下载时写的批注');
  });

  it('网文目录只接受连续编号、无查询参数的同源章节', async () => {
    await setup();
    const { json } = await get().exportBackup();
    const snapshot = JSON.parse(json);
    const first = snapshot.readingState.webnovelDirectoriesByBookId[bookId].chapters[0];
    first.index = 2;
    expect(get().previewBackup(snapshot).ok).toBe(false);
    first.index = 1;
    first.url = 'https://example.invalid/ch1.html';
    expect(get().previewBackup(snapshot).ok).toBe(false);
    first.url = sourceUrl + '1.html?private=1';
    expect(get().previewBackup(snapshot).ok).toBe(false);
  });

  it('恢复前等待尚未完成的收藏写入，避免刷新后旧收藏重新出现', async () => {
    const { kv } = await setup();
    const { json } = await get().exportBackup();
    const write = kv.setItem.bind(kv);
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    kv.setItem = async (key, value) => {
      if (key === 'lumitalk.v4.favorite_replies.v1' && value.includes('旧收藏')) await pending;
      await write(key, value);
    };
    get().toggleFavoriteReply({ text: '旧收藏', topicLabel: '话题', source: 'roleplay' });
    const restoring = get().importBackup(json);
    await new Promise<void>(resolve => setImmediate(resolve));
    release();
    expect((await restoring).ok).toBe(true);
    await get().refreshAll();
    expect(get().favoriteReplies).toEqual([]);
  });

  it.each([2, 5])('加载第 %i 章并换机恢复后，可从尚未载入的章节继续阅读', async loaded => {
    await setup();
    const batch = (index: number) => ({
      ...downloaded,
      chapters: [{ ...downloaded.chapters[0], chapterIndex: index, title: `第${index}章 标题` }],
    });
    downloadBatch.mockResolvedValueOnce(batch(loaded));
    expect((await get().loadMoreWebnovelChapters(bookId, { targetChapterIndex: loaded })).ok).toBe(true);
    const progress = { loadedChapters: 2, totalChapters: 72, hasMore: true };
    expect(get().getWebnovelContinuationForBook(bookId)).toMatchObject(progress);
    const { json } = await get().exportBackup();
    setAppPreferencesStorageForTests(createMemoryKeyValueStorage());
    expect((await get().importBackup(json)).ok).toBe(true);
    expect(get().getBookById(bookId)?.totalCards).toBe(2);
    expect(get().getWebnovelContinuationForBook(bookId)).toMatchObject(progress);
    const next = loaded === 2 ? 3 : 2;
    downloadBatch.mockResolvedValueOnce(batch(next));
    expect((await get().loadMoreWebnovelChapters(bookId)).ok).toBe(true);
    expect(downloadBatch).toHaveBeenLastCalledWith(expect.objectContaining({ startChapterIndex: next - 1, chapterCount: 1 }));
    expect(get().getBookById(bookId)?.chapters.map(chapter => chapter.chapterIndex)).toEqual([1, loaded, next].sort());
  });
});
