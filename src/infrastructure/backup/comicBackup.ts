import {
  parseComicChapterManifest, serializeComicChapterManifest,
} from '../../components/reader/comicManifest';
import type { BackupComicAsset, BackupSnapshot, KnowledgeItem } from '../../domain/types';
import type { AppRepository } from '../../ports/repository';
import { deleteComicAssetsForBook, getComicAssetRecord, saveComicAssets } from '../storage/comicAssetStore';
import { base64ToBytes, bytesToBase64 } from '../voice/webAudioBridge';

function localPages(items: readonly KnowledgeItem[]) {
  const refs = new Map<string, { bookId: string; assetKey: string; title: string; mimeType?: string }>();
  for (const item of items) {
    const manifest = parseComicChapterManifest(item.rawSourceText);
    if (!manifest?.assetBookId) continue;
    const bookId = manifest.assetBookId;
    for (const { assetKey, mimeType } of manifest.pages) {
      if (assetKey) refs.set(JSON.stringify([bookId, assetKey]), {
        bookId, assetKey, mimeType, title: item.bookTitle || item.title,
      });
    }
  }
  return refs;
}

/** 兼容仅含目录的旧备份。带页图的备份必须与所有本机引用一一对应。 */
export function comicBackupIssue(snapshot: BackupSnapshot): string | undefined {
  if (!snapshot.comicAssets) return;
  const refs = localPages(snapshot.tables.knowledge_items);
  for (const asset of snapshot.comicAssets) {
    const key = JSON.stringify([asset.bookId, asset.assetKey]);
    const ref = refs.get(key);
    if (!ref || (ref.mimeType && asset.mimeType !== ref.mimeType)) return '漫画页图重复或与章节清单不符。';
    refs.delete(key);
  }
  if (refs.size) return '漫画备份缺少部分页图，请重新导出完整文件。';
}

export function comicBackupWarning(snapshot: BackupSnapshot): string | undefined {
  if (snapshot.comicAssets) return;
  const pages = localPages(snapshot.tables.knowledge_items);
  if (!pages.size) return;
  const titles = [...new Set([...pages.values()].map(p => p.title))];
  return `这份备份没有附带《${titles.slice(0, 3).join('》《')}》${titles.length > 3 ? '等作品' : ''}的 ${pages.size} 张本机漫画页图。若本机也没有原页图，恢复后需重新导入原始 CBZ 才能阅读。请保留原文件。`;
}

export async function exportComicAssets(items: readonly KnowledgeItem[]) {
  const result: BackupComicAsset[] = [];
  for (const { bookId, assetKey, mimeType, title } of localPages(items).values()) {
    const asset = await getComicAssetRecord(bookId, assetKey);
    if (!asset?.bytes.byteLength) {
      throw new Error(`《${title}》的本机漫画页图不完整。请重新导入原始 CBZ，或选择不含页图的备份。`);
    }
    result.push({ bookId, assetKey, mimeType: mimeType ?? asset.mimeType, base64: bytesToBase64(new Uint8Array(asset.bytes)) });
  }
  return result;
}

async function removeBooks(ids: Iterable<string>) {
  const results = await Promise.allSettled([...ids].map(deleteComicAssetsForBook));
  return results.every(result => result.status === 'fulfilled');
}

/** 先逐页写到新目录，主库确认提交前，原来的图片和清单始终可用。 */
export async function restoreSnapshotWithComics(repository: AppRepository, source: BackupSnapshot) {
  const previous = localPages(await repository.knowledgeRepo.listItems());
  const obsolete = new Set([...previous.values()].map(ref => ref.bookId));
  const staged = new Map<string, string>();
  let snapshot = source;
  try {
    if (source.comicAssets?.length) {
      const prefix = `cbz-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const comicAssets: BackupComicAsset[] = [];
      for (const page of source.comicAssets) {
        const bookId = staged.get(page.bookId) ?? `${prefix}-${staged.size}`;
        staged.set(page.bookId, bookId);
        await saveComicAssets(bookId, [{
          assetKey: page.assetKey, mimeType: page.mimeType, bytes: base64ToBytes(page.base64),
        }]);
        comicAssets.push({ ...page, bookId });
      }
      const knowledge_items = source.tables.knowledge_items.map(item => {
        const manifest = parseComicChapterManifest(item.rawSourceText);
        if (!manifest?.assetBookId) return item;
        const assetBookId = staged.get(manifest.assetBookId);
        if (!assetBookId) return item;
        return { ...item, rawSourceText: serializeComicChapterManifest({ ...manifest, assetBookId }) };
      });
      snapshot = { ...source, comicAssets, tables: { ...source.tables, knowledge_items } };
    }
    for (const { bookId } of localPages(snapshot.tables.knowledge_items).values()) obsolete.delete(bookId);
    await repository.importSnapshot(snapshot);
  } catch (error) {
    if (!(await removeBooks(staged.values()))) {
      throw new Error('恢复失败，原库仍保留。部分临时漫画页图未能清理。');
    }
    throw error;
  }
  const cleanupFailed = !(await removeBooks(obsolete));
  return { snapshot, cleanupFailed };
}
