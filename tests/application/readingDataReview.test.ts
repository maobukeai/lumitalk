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

describe('自己对照后调整下次复习', () => {
  const cardId = 'card-web-1';
  const current = () => get().knowledgeItems.find(c => c.id === cardId)!;

  it('旧阅读窗口加入复习时核对当前原文，避免给同编号的新章节排期', async () => {
    const { repository } = await setup();
    const selected = current();
    const replacement = { ...selected, rawSourceText: '刚重新导入的章节。' };
    await repository.knowledgeRepo.upsertItem(replacement);
    const before = await repository.exportSnapshot();
    await expect(get().markKnowledgeUnderstood(cardId, selected)).rejects.toThrow(/章节已更新/);
    expect(await repository.knowledgeRepo.getItem(cardId)).toEqual(replacement);
    expect((await repository.exportSnapshot()).tables.xp_ledger).toEqual(before.tables.xp_ledger);
  });

  it('复习刷新只读取一次完整书库，筛选结果、队列和书架保持各自的范围', async () => {
    const { repository } = await setup();
    const source = current();
    const n = process.env.QY_REVIEW_STORE_BENCH ? 2000 : 12;
    const items = Array.from({ length: n }, (_, i) => ({
      ...source, id: 'scheduled-' + i, chapterIndex: i + 2, chapterId: 'ch-' + i,
      title: '沉静海湾' + i, rawSourceText: '清晨的海面和小船。'.repeat(85),
      mastery: 'learning' as const, nextReviewAt: i % 2 ? '2026-12-24' : '2026-12-20',
      bookmarked: i === 0,
    }));
    await repository.knowledgeRepo.upsertItems(items);
    await get().reloadKnowledge();
    await get().markKnowledgeUnderstood(cardId, current());
    const listing = vi.spyOn(repository.knowledgeRepo, 'listItems');
    const elapsed = [];
    const reads = [];
    for (let i = 0; i < (process.env.QY_REVIEW_STORE_BENCH ? 5 : 1); i++) {
      listing.mockClear();
      const start = performance.now();
      await get().rescheduleReadingReview(current(), i % 2 ? '2026-12-27' : '2026-12-28');
      elapsed.push(+(performance.now() - start).toFixed(1));
      reads.push(listing.mock.calls.length);
      expect(get().libraryStats.dueReviewCount).toBe(n / 2);
      expect(get().dailyStudyQueue.some(r => r.kind === 'review' && r.item.id.startsWith('scheduled-'))).toBe(true);
    }
    const reviewed = current();
    await get().setKnowledgeFilter({ bookmarked: true });
    listing.mockClear();
    await get().rescheduleReadingReview(reviewed, '2027-01-01');
    expect(get().knowledgeItems.map(item => item.id)).toEqual(['scheduled-0']);
    expect(get().libraryStats.totalCards).toBe(n + 1);
    expect(get().bookShelf.find(b => b.id === bookId)!.chapters.flatMap(c => c.cards)
      .find(item => item.id === cardId)?.nextReviewAt).toBe('2027-01-01');
    expect(get().libraryStats.dueReviewCount).toBe(n / 2);
    const filteredReads = listing.mock.calls.length;
    if (process.env.QY_REVIEW_STORE_BENCH) console.log(JSON.stringify({ n, elapsed, reads, filteredReads }));
    expect(new Set(reads)).toEqual(new Set([1]));
    expect(filteredReads).toBe(1);
  });

  it('只调整复习时间，保留批注、掌握度、积分、阅读位置和备份', async () => {
    const { repository } = await setup();
    await expect(get().rescheduleReadingReview(current(), '2026-12-26')).rejects.toThrow(/加入复习/);
    await get().markKnowledgeUnderstood(cardId);
    await get().saveBookReadingPosition({
      bookId, cardId, chapterIndex: 1, chapterTitle: '第1章 开篇', readingAnchor: { paragraphIndex: 2, offset: 19 },
    });
    const progress = get().readingProgressByBook[bookId];
    const old = current();
    expect(old.nextReviewAt).toBe('2026-12-24');
    const snapshot = await repository.exportSnapshot();
    await repository.knowledgeRepo.upsertItem({ ...old, bookmarked: true, userNote: '刚刚写下的批注' });
    await get().rescheduleReadingReview(old, '2026-12-30');
    expect(current()).toMatchObject({
      mastery: old.mastery, reviewCount: old.reviewCount, lastReviewedDate: old.lastReviewedDate,
      bookmarked: true, userNote: '刚刚写下的批注', nextReviewAt: '2026-12-30',
    });
    expect(get().readingProgressByBook[bookId]).toEqual(progress);
    const { snapshot: updated, json } = await get().exportBackup();
    expect(updated.tables.xp_ledger).toEqual(snapshot.tables.xp_ledger);
    expect(updated.tables.reward_events).toEqual(snapshot.tables.reward_events);
    expect((await get().importBackup(json)).ok).toBe(true);
    expect(current().nextReviewAt).toBe('2026-12-30');
    expect(get().readingProgressByBook[bookId]?.readingAnchor).toEqual(progress?.readingAnchor);
  });

  it.each(['reloadKnowledge', 'refreshAll'] as const)('较慢的 %s 不能覆盖后来保存的复习日期和队列', async action => {
    const { repository } = await setup();
    await repository.knowledgeRepo.upsertItem({
      ...current(), mastery: 'learning', nextReviewAt: '2026-12-23',
    });
    await get().refreshAll('2026-12-23');
    const original = current();
    const staleRows = await repository.knowledgeRepo.listItems();
    let wake!: () => void;
    let start!: () => void;
    const block = new Promise<void>(resolve => { wake = resolve; });
    const reading = new Promise<void>(resolve => { start = resolve; });
    vi.spyOn(repository.knowledgeRepo, 'listItems').mockImplementationOnce(async () => {
      start();
      await block;
      return staleRows;
    });
    const stale = action === 'reloadKnowledge' ? get().reloadKnowledge() : get().refreshAll('2026-12-23');
    await reading;
    try {
      await get().rescheduleReadingReview(original, '2026-12-28');
      expect(current().nextReviewAt).toBe('2026-12-28');
    } finally {
      wake();
      await stale;
    }
    expect(current().nextReviewAt).toBe('2026-12-28');
    expect(get().dailyStudyQueue.some(r => r.kind === 'review')).toBe(false);
    expect(get().libraryStats.dueReviewCount).toBe(0);
  });

  it('待复习卡改期后立即从今日复习队列移出，跨年后按新日期重新出现', async () => {
    const { repository } = await setup();
    await repository.knowledgeRepo.upsertItem({
      ...current(), mastery: 'mastered', reviewCount: 4, lastReviewedDate: '2026-11-22', nextReviewAt: '2026-12-22',
    });
    await get().refreshAll('2026-12-23');
    const due = () => get().dailyStudyQueue.some(r => r.kind === 'review' && r.item.id === cardId);
    expect(due()).toBe(true);
    const old = current();
    await get().rescheduleReadingReview(old, '2027-01-06');
    expect(current()).toMatchObject({ mastery: 'mastered', reviewCount: 4, lastReviewedDate: '2026-11-22' });
    expect(due()).toBe(false);
    await get().refreshAll('2027-01-05');
    expect(due()).toBe(false);
    await get().refreshAll('2027-01-06');
    expect(due()).toBe(true);
  });

  it('拒绝过期页面、无效日期和变更后的原文，旧界面不能覆盖其他设备的新计划', async () => {
    const { repository } = await setup();
    await get().markKnowledgeUnderstood(cardId);
    const old = current();
    for (const invalid of ['2026-12-23', '2026-12-21', '2027-02-29', '2027-01-01T12:00']) {
      await expect(get().rescheduleReadingReview(old, invalid)).rejects.toThrow(/日期/);
    }
    await expect(get().rescheduleReadingReview(old, '2026-12-25', '2026-12-22')).rejects.toThrow(/日期已更新/);
    expect(current().nextReviewAt).toBe(old.nextReviewAt);
    await get().rescheduleReadingReview(old, '2026-12-26');
    await expect(get().rescheduleReadingReview(old, '2027-01-06')).rejects.toThrow(/已更新/);
    const latest = current();
    await repository.knowledgeRepo.upsertItem({ ...latest, rawSourceText: '替换后的正文' });
    await expect(get().rescheduleReadingReview(latest, '2027-01-06')).rejects.toThrow(/已更新/);
    expect((await repository.knowledgeRepo.getItem(cardId))?.nextReviewAt).toBe('2026-12-26');
  });
});

describe('阅读数据应在删除与恢复时保持一致', () => {
  it('同一次精确划线重试只保存一次，重复段落的另一处和新想法各自保留', async () => {
    await setup();
    const input = {
      bookId, bookTitle, chapterIndex: 1, chapterTitle: '第1章 开篇',
      cardId: 'card-web-1', passage: '第1章正文。', note: '海边',
      highlight: { cfi: 'epubcfi(/6/2!/4/2/1:0)', color: 'mint', style: 'highlight' } as const,
    };
    const [first, retry] = await Promise.all([get().addReadingNote(input), get().addReadingNote(input)]);
    expect(retry.id).toBe(first.id);
    await get().addReadingNote({ ...input, highlight: { ...input.highlight, cfi: 'epubcfi(/6/2!/4/4/1:0)' } });
    await get().addReadingNote({ ...input, note: '另一条想法' });
    expect(get().readingNotes).toHaveLength(3);
    await get().editReadingNote(first.id, '新记录', '海边', input.highlight);
    await get().editReadingNote(first.id, '新记录', '海边', input.highlight);
    await expect(get().editReadingNote(first.id, '旧修改', '海边', input.highlight)).rejects.toThrow(/已变化/);
    await get().refreshAll('2026-12-23');
    expect(get().readingNotes.find(n => n.id === first.id)?.note).toBe('新记录');
  });

  it('整库刷新晚到也保留期间保存的原文位置和新笔记', async () => {
    const { repository } = await setup();
    await addNote('先前的想法');
    const list = repository.knowledgeRepo.listItems.bind(repository.knowledgeRepo);
    let wake!: () => void;
    const block = new Promise<void>(resolve => { wake = resolve; });
    vi.spyOn(repository.knowledgeRepo, 'listItems').mockImplementationOnce(async () => {
      const rows = await list();
      await block;
      return rows;
    });
    const reading = get().refreshAll('2026-12-23');
    await new Promise<void>(resolve => setImmediate(resolve));
    try {
      await addNote('边读边写');
      await get().saveBookReadingPosition({
        bookId, cardId: 'card-web-1', chapterIndex: 1, chapterTitle: '第1章 开篇',
        readingAnchor: { paragraphIndex: 3, offset: 8 },
      });
    } finally {
      wake();
      await reading;
    }
    expect(get().readingNotes.map(n => n.note)).toEqual(['边读边写', '先前的想法']);
    expect(get().readingProgressByBook[bookId]?.readingAnchor).toMatchObject({ paragraphIndex: 3, offset: 8 });
  });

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
