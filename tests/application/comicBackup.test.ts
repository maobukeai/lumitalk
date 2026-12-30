import 'fake-indexeddb/auto';
import { Buffer } from 'node:buffer';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseComicChapterManifest, serializeComicChapterManifest } from '../../src/components/reader/comicManifest';
import type { KnowledgeItem } from '../../src/domain/types';
import { comicBackupIssue, exportComicAssets, restoreSnapshotWithComics } from '../../src/infrastructure/backup/comicBackup';
import { createNodeSqliteDriver, SqliteRepository } from '../../src/infrastructure/database/sqliteRepository';
import { clearAllComicAssets, getComicAssetRecord } from '../../src/infrastructure/storage/comicAssetStore';
import * as comicStore from '../../src/infrastructure/storage/comicAssetStore';

let db: IDBDatabase;
let sql: DatabaseSync;
let repository: SqliteRepository;
const day = '2026-12-29';
const date = day + 'T09:00:00.000Z';
const mimeType = 'image/png';

beforeEach(async () => {
  await clearAllComicAssets();
  db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('lumitalk_comic_assets_v1');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  sql = new DatabaseSync(':memory:');
  repository = new SqliteRepository(createNodeSqliteDriver(sql));
  await repository.initialize();
});
afterEach(async () => {
  vi.restoreAllMocks();
  db.close();
  sql.close();
  await clearAllComicAssets();
});

function chapter(bookId: string, pages: number): KnowledgeItem {
  return {
    id: bookId + '-ch', title: '合成图册', bookTitle: '合成图册', bookId, chapterId: bookId + '-1',
    source: 'user', sourceLabel: '合成', dimension: 'expression', summary: '第一页',
    coreMechanism: '观察', commonPitfall: '略读', mantra: '慢慢看', exampleDialogue: '说说你的发现',
    userNote: '', mastery: 'new', bookmarked: false, localOnly: true, reviewCount: 0,
    nextReviewAt: day, createdAt: date, updatedAt: date,
    rawSourceText: serializeComicChapterManifest({
      v: 1,
      assetBookId: bookId,
      pages: Array.from({ length: pages }, (_, index) => ({ index, assetKey: 'p' + index, mimeType })),
    }),
  };
}

// 直接写浏览器存储，模拟冷启动时 JS 缓存尚未读过任何页。
async function seed(bookId: string, count: number, byteLength = 127) {
  const card = chapter(bookId, count);
  await repository.knowledgeRepo.upsertItems([card]);
  const expected: string[] = [];
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('pages', 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    for (let i = 0; i < count; i++) {
      const bytes = new Uint8Array(byteLength + i % 3).fill(i % 251);
      const assetKey = 'p' + i;
      tx.objectStore('pages').put({
        bookId, assetKey, id: bookId + '::' + assetKey, bytes: bytes.buffer, mimeType, createdAt: 0,
      });
      expected.push(Buffer.from(bytes).toString('base64'));
    }
  });
  return { card, expected };
}

function storedKeys() {
  return new Promise<IDBValidKey[]>((resolve, reject) => {
    const request = db.transaction('pages').objectStore('pages').getAllKeys();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

describe('本机漫画备份与恢复', () => {
  it('多页图片分批导入导出，顺序和字节不变，提交后清理旧目录', async () => {
    const bench = Boolean(process.env.QY_BACKUP_BENCH);
    const count = bench ? 640 : 97;
    const { card, expected } = await seed('source', count, bench ? 16384 : 127);
    const snapshot = await repository.exportSnapshot();
    const transactions = vi.spyOn(IDBDatabase.prototype, 'transaction');
    const start = performance.now();
    const assets = await exportComicAssets([card, card]);
    const exported = performance.now();
    const reads = transactions.mock.calls.length;
    const result = await restoreSnapshotWithComics(repository, { ...snapshot, comicAssets: assets });
    const restored = performance.now();
    const writes = transactions.mock.calls.filter(([, mode]) => mode === 'readwrite').length;
    if (bench) console.log(JSON.stringify({
      count, reads, writes, exportMs: Math.round(exported - start), restoreMs: Math.round(restored - exported),
    }));
    expect(result.cleanupFailed).toBe(false);
    expect(comicBackupIssue(result.snapshot)).toBeUndefined();
    expect(assets.map(a => a.base64)).toEqual(expected);
    expect(result.snapshot.comicAssets!.map(a => a.base64)).toEqual(expected);
    expect(result.snapshot.comicAssets![0]!.bookId).not.toBe('source');
    expect(assets[0]!.bookId).toBe('source');
    const current = await repository.knowledgeRepo.listItems();
    const namespace = parseComicChapterManifest(current[0]!.rawSourceText)!.assetBookId!;
    expect(namespace).toBe(result.snapshot.comicAssets![0]!.bookId);
    expect((await storedKeys()).every(key => String(key).startsWith(namespace + '::'))).toBe(true);
    expect((await exportComicAssets(current)).map(a => a.base64)).toEqual(expected);
    expect(reads).toBeLessThanOrEqual(Math.ceil(count / 32));
    expect(writes).toBeLessThanOrEqual(Math.ceil(count / 32) + 1);
  });

  it('大图按预计解码体积分批，超大单页独占一批，其余小图合并', async () => {
    const { card } = await seed('volume', 5);
    const assets = await exportComicAssets([card]);
    const sizes = [5, 5, 10, 1, 2];
    const comicAssets = assets.map((asset, i) => ({
      ...asset, base64: 'A'.repeat(Math.ceil(sizes[i]! * 1024 * 1024 / 3) * 4),
    }));
    const write = vi.spyOn(comicStore, 'saveComicAssets').mockImplementation(async (_, pages) => pages.length);
    vi.spyOn(repository, 'importSnapshot').mockResolvedValue(undefined);
    vi.spyOn(comicStore, 'deleteComicAssetsForBooks').mockResolvedValue(undefined);
    await restoreSnapshotWithComics(repository, { ...await repository.exportSnapshot(), comicAssets });
    expect(write.mock.calls.map(([, batch]) => batch.map(p => p.assetKey))).toEqual([
      ['p0'], ['p1'], ['p2'], ['p3', 'p4'],
    ]);
  });

  it('旧图册清理出错时报告失败，已提交的新图册仍可完整导出', async () => {
    const { card, expected } = await seed('old', 7);
    const source = { ...await repository.exportSnapshot(), comicAssets: await exportComicAssets([card]) };
    vi.spyOn(comicStore, 'deleteComicAssetsForBooks').mockRejectedValueOnce(new Error('暂时只读'));
    const result = await restoreSnapshotWithComics(repository, source);
    expect(result.cleanupFailed).toBe(true);
    expect(await storedKeys()).toHaveLength(14);
    expect((await exportComicAssets(await repository.knowledgeRepo.listItems())).map(p => p.base64)).toEqual(expected);
    expect(await getComicAssetRecord('old', 'p0')).not.toBeNull();
  });

  it('存储键匹配但实际书籍或页码不匹配时，避免导出其他图册的内容', async () => {
    const { card } = await seed('current', 3);
    for (const wrong of [{ bookId: 'other', assetKey: 'p1' }, { bookId: 'current', assetKey: 'p2' }]) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('pages', 'readwrite');
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        tx.objectStore('pages').put({ ...wrong, id: 'current::p1', bytes: new ArrayBuffer(6), mimeType, createdAt: 0 });
      });
      await expect(exportComicAssets([card])).rejects.toThrow(/合成图册.*不完整/);
    }
  });

  it('第 42 页写入失败时回收所有临时批次，保留原有图册、封面和正文', async () => {
    const { card, expected } = await seed('original', 72);
    const source = { ...await repository.exportSnapshot(), comicAssets: await exportComicAssets([card]) };
    const commit = vi.spyOn(repository, 'importSnapshot');
    const put = IDBObjectStore.prototype.put;
    let attempts = 0;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function(this: IDBObjectStore, data, key) {
      if (this.name === 'pages' && ++attempts === 42) throw new DOMException('模拟空间不足', 'QuotaExceededError');
      return put.call(this, data, key);
    });
    await expect(restoreSnapshotWithComics(repository, source)).rejects.toThrow(/保存漫画页图/);
    expect(commit).not.toHaveBeenCalled();
    expect(await storedKeys()).toHaveLength(72);
    expect((await repository.knowledgeRepo.getItem(card.id))?.rawSourceText).toBe(card.rawSourceText);
    expect((await exportComicAssets([card])).map(a => a.base64)).toEqual(expected);
  });

  it('交错的两套图册保留各自页序与同名页，缺页时提示具体书名', async () => {
    const a = await seed('book1', 4);
    const b = await seed('book2', 4, 81);
    const assets = await exportComicAssets([a.card, b.card]);
    const mixed = [0, 4, 1, 5, 6, 2, 7, 3].map(i => assets[i]!);
    const result = await restoreSnapshotWithComics(repository, {
      ...await repository.exportSnapshot(), comicAssets: mixed,
    });
    expect(result.snapshot.comicAssets!.map(item => item.base64)).toEqual(mixed.map(item => item.base64));
    expect(new Set(result.snapshot.comicAssets!.map(item => item.bookId)).size).toBe(2);
    expect(await getComicAssetRecord('book1', 'p0')).toBeNull();
    expect(await getComicAssetRecord('book2', 'p0')).toBeNull();
    await expect(exportComicAssets([chapter('missing', 1)])).rejects.toThrow(/合成图册.*不完整/);
  });
});
