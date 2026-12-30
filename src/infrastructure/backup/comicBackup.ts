import {
  parseComicChapterManifest, serializeComicChapterManifest,
} from '../../components/reader/comicManifest';
import type { BackupComicAsset, BackupSnapshot, KnowledgeItem } from '../../domain/types';
import { MAX_COMIC_PAGE_PROGRESS_BOOKS, MAX_COMIC_PAGE_PROGRESS_CHAPTERS_PER_BOOK } from '../../domain/types';
import { shelfGroupId } from '../../domain/libraryEngine';
import type { AppRepository } from '../../ports/repository';
import { deleteComicAssetsForBooks, readEncodedComicAssets, saveComicAssets } from '../storage/comicAssetStore';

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
  const positions = snapshot.readingState?.comicPageProgress;
  if (positions?.length) {
    const cards = new Map(snapshot.tables.knowledge_items.map(card => [card.id, card]));
    const counts = new Map<string, number>();
    for (const { bookId, cardId, totalPages } of positions) {
      const card = cards.get(cardId);
      const manifest = card && parseComicChapterManifest(card.rawSourceText);
      if (!card || !manifest || shelfGroupId(card) !== bookId ||
          (manifest.pages.length && manifest.pages.length !== totalPages)) {
        return '漫画续读记录重复，或与书籍、章节和总页数不符。';
      }
      cards.delete(cardId);
      const count = (counts.get(bookId) ?? 0) + 1;
      counts.set(bookId, count);
      if (count > MAX_COMIC_PAGE_PROGRESS_CHAPTERS_PER_BOOK || counts.size > MAX_COMIC_PAGE_PROGRESS_BOOKS) {
        return '漫画续读记录超过本机可保留的数量。';
      }
    }
  }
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

const MAX_PAGES_PER_BATCH = 32;
const MAX_DECODED_BATCH_BYTES = 8 * 1024 * 1024;

export async function exportComicAssets(items: readonly KnowledgeItem[]) {
  const result: BackupComicAsset[] = [];
  const refs = [...localPages(items).values()];
  for (let i = 0; i < refs.length; i += MAX_PAGES_PER_BATCH) {
    const batch = refs.slice(i, i + MAX_PAGES_PER_BATCH);
    const encoded = await readEncodedComicAssets(batch);
    for (const [index, { bookId, assetKey, mimeType, title }] of batch.entries()) {
      const asset = encoded[index];
      if (!asset?.base64) {
        throw new Error(`《${title}》的本机漫画页图不完整。请重新导入原始 CBZ，或选择不含页图的备份。`);
      }
      result.push({ bookId, assetKey, mimeType: mimeType ?? asset.mimeType, base64: asset.base64 });
    }
  }
  return result;
}

async function removeBooks(ids: Iterable<string>) {
  try {
    await deleteComicAssetsForBooks(ids);
    return true;
  } catch {
    return false;
  }
}

// 同书相邻页按数量和预计解码体积双重限流，超过预算的单页独立处理。
async function stagePages(pages: readonly BackupComicAsset[]) {
  let batch: BackupComicAsset[] = [];
  let bytes = 0;
  const flush = async () => {
    if (batch.length) await saveComicAssets(batch[0]!.bookId, batch);
    batch = [];
    bytes = 0;
  };
  for (const page of pages) {
    const nextBytes = page.base64.length / 4 * 3;
    if (batch.length && (page.bookId !== batch[0]!.bookId ||
        batch.length >= MAX_PAGES_PER_BATCH || bytes + nextBytes > MAX_DECODED_BATCH_BYTES)) {
      await flush();
    }
    batch.push(page);
    bytes += nextBytes;
  }
  await flush();
}

/** 先分批写到新目录，主库确认提交前，原来的图片和清单始终可用。 */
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
        comicAssets.push({ ...page, bookId });
      }
      await stagePages(comicAssets);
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
