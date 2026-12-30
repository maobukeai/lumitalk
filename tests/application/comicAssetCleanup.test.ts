import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearAllComicAssets, deleteComicAssetsForBook, deleteComicAssetsForBooks, getComicAssetRecord,
  getComicAssetUrl, revokeComicAssetUrlsForBook, saveComicAssets,
} from '../../src/infrastructure/storage/comicAssetStore';

const page = (n = 1) => ({ assetKey: 'one', mimeType: 'image/png', bytes: new Uint8Array([n]) });

afterEach(async () => {
  vi.restoreAllMocks();
  await clearAllComicAssets();
});

describe('本地漫画图片清理', () => {
  it('空集合不清库，相似书名前缀不会导致另一本书的网址失效', async () => {
    await saveComicAssets('a', [page()]);
    await saveComicAssets('a::b', [page(2)]);
    const first = await getComicAssetUrl('a', 'one');
    const other = await getComicAssetUrl('a::b', 'one');
    expect(first).toBeTruthy();
    expect(other).toBeTruthy();
    await deleteComicAssetsForBooks(['', '  ']);
    expect(await getComicAssetUrl('a', 'one')).toBe(first);
    revokeComicAssetUrlsForBook('a');
    await deleteComicAssetsForBook('a');
    expect(await getComicAssetRecord('a', 'one')).toBeNull();
    expect(await getComicAssetUrl('a::b', 'one')).toBe(other);
    expect(new Uint8Array((await getComicAssetRecord('a::b', 'one'))!.bytes)[0]).toBe(2);
  });

  it('重复保存同一页时重新生成图片网址，并发读取只生成一个共享网址', async () => {
    await saveComicAssets('a', [page()]);
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const urls = await Promise.all([getComicAssetUrl('a', 'one'), getComicAssetUrl('a', 'one')]);
    expect(urls[1]).toBe(urls[0]);
    await saveComicAssets('a', [page(2)]);
    expect(revoke).toHaveBeenCalledWith(urls[0]);
    expect(await getComicAssetUrl('a', 'one')).not.toBe(urls[0]);
  });

  it('只读取选中图书的页键，批量事务失败时尽量清除其余图书并报告问题', async () => {
    const ids = Array.from({ length: 135 }, (_, i) => 'book' + i);
    for (const id of ids) await saveComicAssets(id, [page()]);
    const tx = vi.spyOn(IDBDatabase.prototype, 'transaction');
    const cursor = vi.spyOn(IDBIndex.prototype, 'openCursor');
    await deleteComicAssetsForBooks([...ids.slice(0, 129), ' book0 ', 'book1']);
    expect(tx.mock.calls.filter(call => call[1] === 'readwrite')).toHaveLength(3);
    expect(cursor).not.toHaveBeenCalled();
    expect(await getComicAssetRecord('book128', 'one')).toBeNull();
    const read = IDBIndex.prototype.getAllKeys;
    vi.spyOn(IDBIndex.prototype, 'getAllKeys').mockImplementation(function(this: IDBIndex, ...args) {
      if (args[0] === 'book131') throw new Error('模拟异常');
      return read.apply(this, args);
    });
    await expect(deleteComicAssetsForBooks(ids.slice(129, 134))).rejects.toThrow(/页图/);
    expect(await getComicAssetRecord('book129', 'one')).toBeNull();
    expect(await getComicAssetRecord('book131', 'one')).toBeTruthy();
    expect(await getComicAssetRecord('book133', 'one')).toBeNull();
    expect(await getComicAssetRecord('book134', 'one')).toBeTruthy();
  });
});
