/**
 * 晴语 5.22.0 数据回归探针。放在 tests/audit/ 下单独运行。
 * npx --no-install vitest run tests/audit/data.probe.test.ts --maxWorkers=1
 * 所有库、偏好和文档均为本次测试创建的内存数据。
 */
import { DatabaseSync } from 'node:sqlite';
import { Buffer } from 'node:buffer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { IDBFactory, IDBKeyRange, IDBObjectStore } from 'fake-indexeddb';
import { createAppRuntime, resetAppRuntimeForTests, setAppRuntimeForTests } from '../../src/bootstrap';
import { previewBackupImportSummary } from '../../src/application/settingsUseCases';
import {
  COMIC_PAGE_PROGRESS_STORAGE_KEY, clearComicPageProgress, loadComicPageProgress,
  parseComicChapterManifest, saveComicPageProgress, serializeComicChapterManifest,
} from '../../src/components/reader/comicManifest';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import { LocalBookSourceStore } from '../../src/infrastructure/bookSource';
import { createNodeSqliteDriver, SqliteRepository } from '../../src/infrastructure/database/sqliteRepository';
import { clearAllComicAssets, getComicAssetRecord } from '../../src/infrastructure/storage/comicAssetStore';
import { createMemoryKeyValueStorage, LocalEndpointConfigStore, MemorySecretStore } from '../../src/infrastructure/storage/secretStore';
import { loadVideoWatchHistory, saveVideoWatchRecord } from '../../src/infrastructure/video/videoWatchHistory';
import { resetAppStoreForTests, setAppPreferencesStorageForTests, useAppStore } from '../../src/state/useAppStore';

const get = useAppStore.getState;
const fakeDb = new IDBFactory();
let kv: ReturnType<typeof createMemoryKeyValueStorage>;
let runtime: ReturnType<typeof createAppRuntime>;

beforeEach(async () => {
  kv = createMemoryKeyValueStorage();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('测试禁止联网'); }));
  vi.stubGlobal('localStorage', kv);
  vi.stubGlobal('sessionStorage', createMemoryKeyValueStorage());
  vi.stubGlobal('indexedDB', fakeDb);
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  runtime = createAppRuntime({
    platform: 'web',
    repository: new SqliteRepository(createNodeSqliteDriver(new DatabaseSync(':memory:'))),
    endpointConfigStore: new LocalEndpointConfigStore({ storage: kv }),
    bookSourceStore: new LocalBookSourceStore({ storage: kv }),
    secretStore: new MemorySecretStore(),
    offlineCoach: new LocalOfflineCoach(),
    defaultBookSource: null,
    audioBridge: null,
    requireConnectedAI: false,
  });
  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(kv);
  await get().bootstrap('2026-12-23');
});

afterEach(async () => {
  vi.restoreAllMocks();
  resetAppStoreForTests();
  setAppPreferencesStorageForTests(null);
  await resetAppRuntimeForTests();
  await clearAllComicAssets();
  clearComicPageProgress();
  vi.unstubAllGlobals();
});

// 含单个 1×1 PNG 的无压缩 ZIP，作为本机 CBZ 测试输入。
const cbz = 'UEsDBBQAAAAAAAAAAAAzMwpxRAAAAEQAAAAFAAAAMS5wbmeJUE5HDQoaCgAAAA1JSERSAAAAAQAAAAEIBAAAALUcDAIAAAALSURBVHjaY2T4DwABBQEBJxjjZgAAAABJRU5ErkJgglBLAQIUABQAAAAAAAAAAAAzMwpxRAAAAEQAAAAFAAAAAAAAAAAAAAAAAAAAAAAxLnBuZ1BLBQYAAAAAAQABADMAAABnAAAAAAA=';
async function addBook(comic = false) {
  const preview = await get().previewDocumentImport({
    ...(comic
      ? { fileName: 'example.cbz', bytes: new Uint8Array(Buffer.from(cbz, 'base64')) }
      : { title: '样书', rawText: '第一章 清晰表达\n\n先讲结论，再用一个具体事例支撑观点，最后给出可执行的下一步建议。' }),
    dimension: 'expression',
    localOnly: true,
  });
  const added = await get().commitDocumentImport({
    cards: preview.cards, sourceGroupId: preview.sourceGroupId, bookId: preview.bookId,
    bookTitle: preview.bookTitle, bookAuthor: preview.bookAuthor, localOnly: true,
  });
  expect(added.createdItems).toHaveLength(1);
  return { cardId: added.createdItems[0]!.id, bookId: preview.bookId };
}

it('段内阅读与朗读进度相互独立，书签并发写入、刷新和备份恢复后都能保留', async () => {
  const { cardId, bookId } = await addBook();
  const position = { bookId, cardId, chapterIndex: 1, chapterTitle: '第一章' };
  const readingAnchor = { paragraphIndex: 3, offset: 27, pagePercent: 43, sectionCount: 1 };
  await get().saveBookReadingPosition({ ...position, readingAnchor });
  await Promise.all([
    get().toggleBookCardBookmark(bookId, cardId),
    get().saveBookReadingPosition({ ...position, listeningParagraph: 5 }),
    get().markBookCardRead(bookId, cardId),
  ]);
  const progress = { readingAnchor, listeningParagraph: 5, bookmarkedCardIds: [cardId], completedCardIds: [cardId] };
  await get().refreshAll();
  expect(get().readingProgressByBook[bookId]).toMatchObject(progress);
  const { json } = await get().exportBackup();
  expect(await get().resetLearningData()).toBe('cleared');
  expect((await get().importBackup(json)).ok).toBe(true);
  expect(get().readingProgressByBook[bookId]).toMatchObject(progress);
  await get().saveBookReadingPosition({ ...position, cardId: 'next' });
  expect(get().readingProgressByBook[bookId]?.readingAnchor).toBeUndefined();
});

it('完整备份恢复后，已恢复的本地 CBZ 章节应能读取原页图', async () => {
  const { cardId } = await addBook(true);
  async function firstPage() {
    const item = await runtime.repository.knowledgeRepo.getItem(cardId);
    expect(item).toBeTruthy();
    const manifest = parseComicChapterManifest(item!.rawSourceText);
    expect(manifest?.pages[0]?.assetKey).toBeTruthy();
    return getComicAssetRecord(manifest!.assetBookId!, manifest!.pages[0]!.assetKey!);
  }
  const before = await firstPage();
  expect(before?.bytes.byteLength).toBeGreaterThan(0);
  const { json } = await get().exportBackup();
  expect(await get().resetLearningData()).toBe('cleared');
  expect((await get().importBackup(json)).ok).toBe(true);
  expect((await firstPage())?.bytes).toEqual(before!.bytes);
});

it('观看历史因存储错误未清除时，清理结果应报告部分失败', async () => {
  saveVideoWatchRecord({
    sourceId: 'src', videoId: 'video', title: '示例', rating: 'general', posterUrl: null,
    lineId: 'line', episodeId: 'first', episodeTitle: '第一集', episodeIndex: 0,
    positionSec: 30, durationSec: 90,
  });
  expect(loadVideoWatchHistory()).toHaveLength(1);
  const remove = kv.removeItem.bind(kv);
  vi.spyOn(kv, 'removeItem').mockImplementation(key => {
    if (key === 'lumitalk.video.watchHistory.v1') throw new Error('IOError');
    return remove(key);
  });
  const result = await get().resetLearningData();
  expect({ result, remaining: loadVideoWatchHistory().length }).toEqual({ result: 'partial', remaining: 1 });
});

it('整库替换已提交时，读取新书架的瞬时失败不应被报告为导入失败', async () => {
  const { cardId } = await addBook();
  const { json } = await get().exportBackup();
  expect(await get().resetLearningData()).toBe('cleared');
  expect(await runtime.repository.knowledgeRepo.getItem(cardId)).toBeNull();
  vi.spyOn(runtime.services.knowledge, 'listKnowledge').mockRejectedValueOnce(new Error('模拟刷新失败'));
  const result = await get().importBackup(json);
  const restored = await runtime.repository.knowledgeRepo.getItem(cardId);
  expect({ committed: !!restored, ok: result.ok }).toEqual({ committed: true, ok: true });
});

it('新增书签写入失败时，不应返回成功后在刷新时消失', async () => {
  const { cardId, bookId } = await addBook();
  await get().saveBookReadingPosition({ bookId, cardId, chapterIndex: 1, chapterTitle: '第一章', scrollOffset: 0 });
  const put = kv.setItem.bind(kv);
  vi.spyOn(kv, 'setItem').mockImplementation((key, value) => {
    if (key === 'lumitalk.v4.reading_progress.v1') throw new Error('QuotaExceededError');
    return put(key, value);
  });
  const reported = await get().toggleBookCardBookmark(bookId, cardId).catch(() => false);
  await get().refreshAll();
  const persisted = get().readingProgressByBook[bookId]?.bookmarkedCardIds.includes(cardId) ?? false;
  expect({ reported, persisted }).toEqual({ reported: false, persisted: false });
});

it('删书后保留的成长 XP 应与导出再恢复后的 XP 一致', async () => {
  const { cardId, bookId } = await addBook();
  await get().markKnowledgeUnderstood(cardId);
  expect(get().xpTotals.expression).toBeGreaterThan(0);
  await get().deleteBookFromShelf(bookId);
  const before = { ...get().xpTotals };
  const { json } = await get().exportBackup();
  expect((await get().importBackup(json)).ok).toBe(true);
  expect(get().xpTotals).toEqual(before);
});

it('Web 导入 CBZ 仅页图写入失败时，不应报告导入成功或提交空壳章节', async () => {
  const preview = await get().previewDocumentImport({
    fileName: 'example.cbz', bytes: new Uint8Array(Buffer.from(cbz, 'base64')), localOnly: true,
  });
  const manifest = parseComicChapterManifest(preview.cards[0]!.rawSourceText);
  expect(manifest?.pages).toHaveLength(1);
  const original = IDBObjectStore.prototype.put;
  let failedWrites = 0;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore, ...args: Parameters<typeof original>
  ) {
    if (this.name === 'pages') {
      failedWrites++;
      throw new DOMException('模拟漫画页图写入失败', 'QuotaExceededError');
    }
    return original.apply(this, args);
  });
  const result = await get().commitDocumentImport({
    cards: preview.cards, sourceGroupId: preview.sourceGroupId, bookId: preview.bookId,
    bookTitle: preview.bookTitle, bookAuthor: preview.bookAuthor, localOnly: true,
  }).catch(() => null);
  expect(failedWrites).toBeGreaterThan(0);
  const saved = await runtime.repository.knowledgeRepo.listItems();
  // 独立加载资产模块，模拟重启后只能从 IndexedDB 读取。
  vi.resetModules();
  const cold = await import('../../src/infrastructure/storage/comicAssetStore');
  const page = await cold.getComicAssetRecord(manifest!.assetBookId!, manifest!.pages[0]!.assetKey!);
  expect({
    created: result?.createdItems.length ?? 0,
    committed: saved.filter(row => row.bookId === preview.bookId).length,
    pageAvailableAfterRestart: !!page,
  }).toEqual({ created: 0, committed: 0, pageAvailableAfterRestart: false });
});

it('漫画按书与章节恢复到原页，数据库失败时回滚旧页码，删书时仅清理目标进度', async () => {
  const { cardId, bookId } = await addBook(true);
  const item = (await runtime.repository.knowledgeRepo.getItem(cardId))!;
  const original = parseComicChapterManifest(item.rawSourceText)!;
  const rawSourceText = serializeComicChapterManifest({
    ...original, pages: Array.from({ length: 8 }, (_, index) => ({ ...original.pages[0]!, index })),
  });
  await runtime.repository.knowledgeRepo.upsertItems([{ ...item, rawSourceText }]);
  await get().refreshAll();
  saveComicPageProgress(bookId, cardId, 6, 8);
  saveComicPageProgress('orphan', 'missing', 5, 9);
  const { snapshot, json } = await get().exportBackup();
  const positions = snapshot.readingState!.comicPageProgress!;
  expect(positions).toHaveLength(1);
  expect(positions[0]).toMatchObject({ bookId, cardId, pageIndex: 6, totalPages: 8 });
  expect((await get().exportBackup({ omitComicAssets: true })).snapshot.readingState?.comicPageProgress).toEqual(positions);
  const position = positions[0]!;
  for (const comicPageProgress of [
    [position, position], [{ ...position, bookId: 'wrong' }], [{ ...position, totalPages: 80 }],
    [{ ...position, cardId: 'wrong' }], [{ ...position, pageIndex: 8 }], [{ ...position, pageIndex: -1 }],
  ]) {
    const result = previewBackupImportSummary({
      ...snapshot, readingState: { ...snapshot.readingState!, comicPageProgress },
    });
    expect(result.ok).toBe(false);
  }
  saveComicPageProgress(bookId, cardId, 2, 8);
  const previous = kv.getItem(COMIC_PAGE_PROGRESS_STORAGE_KEY);
  vi.spyOn(runtime.repository, 'importSnapshot').mockRejectedValueOnce(new Error('模拟主库提交失败'));
  expect((await get().importBackup(json)).ok).toBe(false);
  expect(kv.getItem(COMIC_PAGE_PROGRESS_STORAGE_KEY)).toEqual(previous);
  expect(loadComicPageProgress(bookId, cardId)?.pageIndex).toBe(2);
  clearComicPageProgress();
  expect((await get().importBackup(json)).ok).toBe(true);
  expect(loadComicPageProgress(bookId, cardId)?.pageIndex).toBe(6);
  saveComicPageProgress('other', 'other-1', 3, 6);
  await get().deleteBookFromShelf(bookId);
  expect(loadComicPageProgress(bookId, cardId)).toBeNull();
  expect(loadComicPageProgress('other', 'other-1')?.pageIndex).toBe(3);
});

it('存储写满时仍能读取并导出刚翻到的页码，恢复可写后继续保存', async () => {
  const { cardId, bookId } = await addBook(true);
  const setItem = vi.spyOn(kv, 'setItem').mockImplementationOnce(() => { throw new Error('模拟空间不足'); });
  saveComicPageProgress(bookId, cardId, 0, 1);
  expect(loadComicPageProgress(bookId, cardId)?.pageIndex).toBe(0);
  expect((await get().exportBackup()).snapshot.readingState?.comicPageProgress?.[0]?.cardId).toBe(cardId);
  setItem.mockRestore();
  saveComicPageProgress('other', 'new', 1, 4);
  expect(await kv.getItem(COMIC_PAGE_PROGRESS_STORAGE_KEY)).toContain(cardId);
});

it('旧备份仅含漫画目录时，预览提示保留原件，恢复也保留本机匹配页图', async () => {
  await addBook(true);
  const { snapshot } = await get().exportBackup({ omitComicAssets: true });
  expect(snapshot.comicAssets).toBeUndefined();
  expect(previewBackupImportSummary(snapshot).comicWarning).toContain('原始 CBZ');
  expect((await get().importBackup(snapshot)).ok).toBe(true);
  const complete = await get().exportBackup({ omitAudio: true });
  expect(complete.snapshot.comicAssets).toHaveLength(1);
  expect(previewBackupImportSummary(complete.snapshot).comicWarning).toBeUndefined();
});

it('拒绝页图缺失、重复、数据损坏的备份，数据库失败时原图和原章节仍可读', async () => {
  const { cardId } = await addBook(true);
  const { snapshot } = await get().exportBackup();
  const page = snapshot.comicAssets![0]!;
  const persist = vi.spyOn(runtime.repository, 'importSnapshot');
  for (const comicAssets of [[], [page, page], [{ ...page, base64: '###' }]]) {
    expect((await get().importBackup({ ...snapshot, comicAssets })).ok).toBe(false);
  }
  expect(persist).not.toHaveBeenCalled();
  persist.mockRejectedValueOnce(new Error('模拟提交失败'));
  expect((await get().importBackup(snapshot)).ok).toBe(false);
  const staged = persist.mock.calls[0]![0].comicAssets![0]!;
  expect(staged.bookId).not.toBe(page.bookId);
  expect(await getComicAssetRecord(staged.bookId, staged.assetKey)).toBeNull();
  expect(await runtime.repository.knowledgeRepo.getItem(cardId)).toBeTruthy();
  expect((await get().exportBackup()).snapshot.comicAssets).toEqual([page]);
});

it('删除本机漫画资产失败时，仅重试剩余清理，不重复替换主库', async () => {
  await addBook(true);
  const replace = vi.spyOn(runtime.repository, 'importSnapshot');
  const clear = IDBObjectStore.prototype.clear;
  const broken = vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(function (this: IDBObjectStore) {
    if (this.name === 'pages') throw new Error('模拟清理失败');
    return clear.call(this);
  });
  expect(await get().resetLearningData()).toBe('partial');
  broken.mockRestore();
  const { cardId } = await addBook();
  expect(await get().resetLearningData({ retryCleanup: true })).toBe('cleared');
  expect(replace).toHaveBeenCalledTimes(1);
  expect(await runtime.repository.knowledgeRepo.getItem(cardId)).toBeTruthy();
});

it('持续刷新失败时仍应明确返回已提交，且只提交一次', async () => {
  const { cardId } = await addBook();
  const { json } = await get().exportBackup();
  await get().resetLearningData();
  const replace = vi.spyOn(runtime.repository, 'importSnapshot');
  vi.spyOn(runtime.services.knowledge, 'listKnowledge').mockRejectedValue(new Error('模拟持续刷新失败'));
  expect(await get().importBackup(json)).toMatchObject({ ok: true, refreshFailed: true });
  expect(replace).toHaveBeenCalledTimes(1);
  expect(await runtime.repository.knowledgeRepo.getItem(cardId)).toBeTruthy();
});

it('已删卡片奖励仅在明确归档时保留，缺失或多报归档 ID 仍拒绝导入', async () => {
  const { cardId, bookId } = await addBook();
  await get().markKnowledgeUnderstood(cardId);
  await get().deleteBookFromShelf(bookId);
  const { snapshot } = await get().exportBackup();
  expect(snapshot.archivedKnowledgeIds).toEqual([cardId]);
  for (const archivedKnowledgeIds of [undefined, [cardId, cardId], [cardId, 'other']]) {
    expect(get().previewBackup({ ...snapshot, archivedKnowledgeIds }).ok).toBe(false);
  }
  expect((await get().importBackup(snapshot)).ok).toBe(true);
  expect((await get().exportBackup()).snapshot.tables.xp_ledger).toEqual(snapshot.tables.xp_ledger);
});
