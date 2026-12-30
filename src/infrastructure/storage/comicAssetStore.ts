/**
 * 晴语（LumiTalk）本地漫画二进制图片资产库
 *
 * - Web 端持久化存储到独立 IndexedDB (`lumitalk_comic_assets_v1`)，避免把数十 MB 图片塞进 localStorage / SQLite；
 * - 无浏览器、无原生文件系统的 Node 单测可使用内存 Map。实际客户端仅在落盘后确认成功。
 * - 删除书籍时调用 `deleteComicAssetsForBook(bookId)` 彻底回收磁盘与内存 ObjectURL，不留孤儿缓存。
 */

import {
  invokeDesktop,
  isTauriDesktop,
  toDesktopMediaUrl,
} from '../../platform/desktopRuntime';
import { base64ToBytes, bytesToBase64 } from '../base64';

export interface ComicBinaryAssetInput {
  assetKey: string;
  mimeType: string;
  bytes: Uint8Array;
  width?: number;
  height?: number;
}

interface StoredComicAssetRecord {
  id: string;
  bookId: string;
  assetKey: string;
  mimeType: string;
  bytes: ArrayBuffer;
  width?: number;
  height?: number;
  createdAt: number;
}

const DB_NAME = 'lumitalk_comic_assets_v1';
const DB_VERSION = 1;
const STORE_NAME = 'pages';
const NATIVE_COMIC_ROOT_DIR = 'comic-assets';
/** 内存镜像上限（64MB），超出后按 LRU 淘汰最久未读页，防止百页高清条漫撑爆 Web/JS 堆内存 */
const MEMORY_STORE_MAX_BYTES = 64 * 1024 * 1024;

const memoryStore = new Map<string, StoredComicAssetRecord>();
let memoryStoreBytes = 0;
const objectUrlCache = new Map<string, { bookId: string; url: string }>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function dropAssetUrl(id: string) {
  const cached = objectUrlCache.get(id);
  if (!cached) return;
  objectUrlCache.delete(id);
  if (cached.url.startsWith('blob:') && typeof URL !== 'undefined') {
    try { URL.revokeObjectURL?.(cached.url); } catch { /* 已释放 */ }
  }
}

function cacheAssetUrl(id: string, bookId: string, url: string) {
  dropAssetUrl(id);
  objectUrlCache.set(id, { bookId, url });
}

function putMemoryAssetLru(rec: StoredComicAssetRecord): void {
  const prev = memoryStore.get(rec.id);
  if (prev) {
    memoryStoreBytes = Math.max(0, memoryStoreBytes - (prev.bytes?.byteLength ?? 0));
    memoryStore.delete(rec.id);
  }
  const incomingBytes = rec.bytes?.byteLength ?? 0;
  // 单张超过总上限一半时直接交给 IndexedDB，不挤爆内存池
  if (incomingBytes > MEMORY_STORE_MAX_BYTES / 2) return;
  while (memoryStore.size > 0 && memoryStoreBytes + incomingBytes > MEMORY_STORE_MAX_BYTES) {
    const oldestKey = memoryStore.keys().next().value;
    if (!oldestKey) break;
    const oldest = memoryStore.get(oldestKey);
    memoryStore.delete(oldestKey);
    if (oldest) {
      memoryStoreBytes = Math.max(0, memoryStoreBytes - (oldest.bytes?.byteLength ?? 0));
    }
  }
  memoryStore.set(rec.id, rec);
  memoryStoreBytes += incomingBytes;
}

function deleteMemoryAssetLru(id: string): void {
  const prev = memoryStore.get(id);
  if (!prev) return;
  memoryStoreBytes = Math.max(0, memoryStoreBytes - (prev.bytes?.byteLength ?? 0));
  memoryStore.delete(id);
}

function touchMemoryAssetLru(id: string): StoredComicAssetRecord | undefined {
  const hit = memoryStore.get(id);
  if (!hit) return undefined;
  memoryStore.delete(id);
  memoryStore.set(id, hit);
  return hit;
}

type ExpoFsLike = Pick<typeof import('expo-file-system'), 'File' | 'Directory' | 'Paths'>;

function tryLoadExpoFs(): ExpoFsLike | null {
  if (hasIndexedDb()) return null;
  try {
    if (typeof navigator !== 'undefined' && navigator.product === 'ReactNative') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('expo-file-system') as Partial<ExpoFsLike>;
      if (mod?.File && mod?.Directory && mod?.Paths?.document) {
        return mod as ExpoFsLike;
      }
    }
  } catch {
    // Node / Vitest or unavailable native module
  }
  return null;
}

function sanitizeFsSegment(raw: string): string {
  const cleaned = raw.trim().replace(/[^A-Za-z0-9._-]/g, '_').replace(/\.{2,}/g, '_').replace(/^\.+/, '');
  return cleaned.slice(0, 96) || 'item';
}

function mimeToExt(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  if (lower.includes('avif')) return 'avif';
  if (lower.includes('bmp')) return 'bmp';
  return 'jpg';
}

function extToMime(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'image/jpeg';
}

function findNativeComicAssetFile(
  fsMod: ExpoFsLike,
  bookId: string,
  assetKey: string
): { file: InstanceType<ExpoFsLike['File']>; mimeType: string } | null {
  try {
    const dir = new fsMod.Directory(
      fsMod.Paths.document,
      NATIVE_COMIC_ROOT_DIR,
      sanitizeFsSegment(bookId)
    );
    if (!dir.exists) return null;
    const base = sanitizeFsSegment(assetKey);
    for (const ext of ['jpg', 'png', 'webp', 'gif', 'avif', 'bmp']) {
      const name = `${base}.${ext}`;
      const candidate = new fsMod.File(dir, name);
      if (candidate.exists) {
        return { file: candidate, mimeType: extToMime(name) };
      }
    }
  } catch {
    // ignore fs probe errors
  }
  return null;
}

function makeRecordId(bookId: string, assetKey: string): string {
  return `${bookId}::${assetKey}`;
}

function hasIndexedDb(): boolean {
  return (
    typeof globalThis !== 'undefined' &&
    typeof (globalThis as { indexedDB?: IDBFactory }).indexedDB !== 'undefined'
  );
}

function openComicAssetDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('by_bookId', 'bookId', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); dbPromise = null; };
        resolve(db);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  }).then(db => {
    if (!db) dbPromise = null;
    return db;
  });
  return dbPromise;
}

function requiresDisk(): boolean {
  return hasIndexedDb() || typeof document !== 'undefined' ||
    (typeof navigator !== 'undefined' && navigator.product === 'ReactNative');
}

/** 同步 put 抛错也要中止整批写入，避免只提交前几页。 */
async function changePages(db: IDBDatabase, work: (store: IDBObjectStore) => void) {
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('漫画页图操作已中止。'));
    try {
      work(tx.objectStore(STORE_NAME));
    } catch (error) {
      try { tx.abort(); } catch { /* 事务可能已中止。 */ }
      reject(error);
    }
  });
}

function toCleanArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function bytesToBase64DataUri(bytes: Uint8Array, mimeType: string): string {
  return `data:${mimeType};base64,${bytesToBase64(bytes)}`;
}

type EncodedPage = { assetKey: string; mimeType: string; base64: string };
/**
 * 批量保存某本漫画的全部本地图片页到资产库。
 */
export async function saveComicAssets(
  bookId: string,
  assets: readonly (ComicBinaryAssetInput | EncodedPage)[]
): Promise<number> {
  const cleanBookId = bookId.trim();
  if (!cleanBookId || assets.length === 0) return 0;

  if (isTauriDesktop()) {
    try {
      for (const rec of assets) {
        const dataBase64 = 'base64' in rec ? rec.base64 : bytesToBase64(rec.bytes);
        const absPath = await invokeDesktop<string>('comic_asset_save', {
          bookId: cleanBookId,
          assetKey: rec.assetKey,
          mimeType: rec.mimeType || 'image/jpeg',
          dataBase64,
        });
        cacheAssetUrl(makeRecordId(cleanBookId, rec.assetKey), cleanBookId, toDesktopMediaUrl(absPath));
      }
      // 桌面端成功落盘后不再常驻整本图片 ArrayBuffer，后续读取走 qingyu-media 零拷贝协议
      return assets.length;
    } catch {
      // 桌面文件系统失败后允许回退到 IndexedDB，但不能只保留内存副本。
      if (!hasIndexedDb()) throw new Error('漫画页图未写入本机，请检查可用空间。');
    }
  }

  const nativeFs = tryLoadExpoFs();
  if (nativeFs) {
    const bookDir = new nativeFs.Directory(
      nativeFs.Paths.document,
      NATIVE_COMIC_ROOT_DIR,
      sanitizeFsSegment(cleanBookId)
    );
    bookDir.create({ intermediates: true, idempotent: true });
    for (const rec of assets) {
      const ext = mimeToExt(rec.mimeType);
      const file = new nativeFs.File(bookDir, `${sanitizeFsSegment(rec.assetKey)}.${ext}`);
      if ('base64' in rec) await file.write(rec.base64, { encoding: 'base64' });
      else await file.write(new Uint8Array(toCleanArrayBuffer(rec.bytes)));
      cacheAssetUrl(makeRecordId(cleanBookId, rec.assetKey), cleanBookId, file.uri);
    }
    return assets.length;
  }

  const now = Date.now();
  const records: StoredComicAssetRecord[] = assets.map((item) => ({
    id: makeRecordId(cleanBookId, item.assetKey),
    bookId: cleanBookId,
    assetKey: item.assetKey,
    mimeType: item.mimeType || 'image/jpeg',
    bytes: toCleanArrayBuffer('base64' in item ? base64ToBytes(item.base64) : item.bytes),
    ...('width' in item && item.width ? { width: item.width } : {}),
    ...('height' in item && item.height ? { height: item.height } : {}),
    createdAt: now,
  }));
  const db = await openComicAssetDb();
  if (db) {
    try {
      await changePages(db, store => {
        for (const record of records) store.put(record);
      });
    } catch {
      throw new Error('未能保存漫画页图。请检查本机可用空间和存储权限后重试。');
    }
  } else if (requiresDisk()) {
    throw new Error('本机存储不可用，未能保存漫画页图。');
  }
  for (const rec of records) {
    dropAssetUrl(rec.id);
    putMemoryAssetLru(rec);
  }
  return records.length;
}

/**
 * 读取指定漫画页二进制记录。
 */
export async function getComicAssetRecord(
  bookId: string,
  assetKey: string
): Promise<StoredComicAssetRecord | null> {
  const cleanBookId = bookId.trim();
  const cleanAssetKey = assetKey.trim();
  const id = makeRecordId(cleanBookId, cleanAssetKey);
  const inMem = touchMemoryAssetLru(id);
  if (inMem && inMem.bookId === cleanBookId && inMem.assetKey === cleanAssetKey) return inMem;

  if (isTauriDesktop()) {
    try {
      const path = await invokeDesktop<string | null>('comic_asset_get_path', {
        bookId: cleanBookId, assetKey: cleanAssetKey,
      });
      if (path) {
        const response = await fetch(toDesktopMediaUrl(path));
        if (response.ok && response.status === 200) {
          const bytes = await response.arrayBuffer();
          if (bytes.byteLength) return {
            id, bookId: cleanBookId, assetKey: cleanAssetKey,
            bytes, mimeType: extToMime(path), createdAt: Date.now(),
          };
        }
      }
    } catch { /* 旧版桌面应用可能将页图保存在 IndexedDB。 */ }
  }

  const nativeFs = tryLoadExpoFs();
  if (nativeFs) {
    const found = findNativeComicAssetFile(nativeFs, cleanBookId, cleanAssetKey);
    if (found) {
      try {
        const bytes = await found.file.bytes();
        return {
          id,
          bookId: cleanBookId,
          assetKey: cleanAssetKey,
          mimeType: found.mimeType,
          bytes: toCleanArrayBuffer(bytes),
          createdAt: Date.now(),
        };
      } catch {
        return null;
      }
    }
    return null;
  }

  const db = await openComicAssetDb();
  if (!db) return null;

  return new Promise<StoredComicAssetRecord | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => {
        const rec = (req.result as StoredComicAssetRecord | undefined) ?? null;
        if (rec && rec.bookId === cleanBookId && rec.assetKey === cleanAssetKey) {
          putMemoryAssetLru(rec);
          resolve(rec);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * 备份直接读已提交的页图。浏览器在同一事务内逐页转换，避免缓存整批原图或挤掉阅读缓存。
 * 每个返回值与请求下标对应，缺页保留空位以便调用方指出具体书名。
 */
export async function readEncodedComicAssets(
  refs: readonly { bookId: string; assetKey: string }[]
): Promise<(EncodedPage | null)[]> {
  if (!refs.length) return [];
  const encode = (record: StoredComicAssetRecord | null) => record?.bytes?.byteLength ? {
    assetKey: record.assetKey,
    mimeType: record.mimeType,
    base64: bytesToBase64(new Uint8Array(record.bytes)),
  } : null;
  const results: (EncodedPage | null)[] = [];
  const db = isTauriDesktop() ? null : await openComicAssetDb();
  if (!db) {
    const fs = tryLoadExpoFs();
    for (const { bookId, assetKey } of refs) {
      if (fs) {
        const match = findNativeComicAssetFile(fs, bookId, assetKey);
        const base64 = match ? await match.file.base64().catch(() => '') : '';
        results.push(match && base64 ? { assetKey, mimeType: match.mimeType, base64 } : null);
      } else {
        results.push(encode(await getComicAssetRecord(bookId, assetKey)));
      }
    }
    return results;
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    tx.onabort = () => reject(new Error('读取漫画页图失败，请重新导出备份。'));
    tx.oncomplete = () => resolve();
    const next = () => {
      const ref = refs[results.length];
      if (!ref) return;
      const request = store.get(makeRecordId(ref.bookId, ref.assetKey));
      request.onsuccess = () => {
        try {
          const record = request.result as StoredComicAssetRecord | undefined;
          results.push(record && record.bookId === ref.bookId && record.assetKey === ref.assetKey
            ? encode(record)
            : null);
          next();
        } catch (error) {
          reject(error);
          tx.abort();
        }
      };
    };
    next();
  });
  return results;
}

/**
 * 获取可直接用于 `<img>` / `<Image>` 渲染的图片 URI（Web 优先 Blob ObjectURL，RN/Node 回退 Data URI）。
 */
export async function getComicAssetUrl(
  bookId: string,
  assetKey: string,
  // 阅读窗口持有的临时 Blob 随页图卸载立即释放。无 owner 的调用仍沿用书籍级缓存。
  owner?: AbortSignal
): Promise<string | null> {
  const cleanBookId = bookId.trim();
  const cleanAssetKey = assetKey.trim();
  const id = makeRecordId(cleanBookId, cleanAssetKey);
  if (owner?.aborted) return null;
  const cachedUrl = objectUrlCache.get(id);
  if (cachedUrl?.bookId === cleanBookId) return cachedUrl.url;

  if (isTauriDesktop()) {
    try {
      const absPath = await invokeDesktop<string | null>('comic_asset_get_path', {
        bookId: cleanBookId,
        assetKey: cleanAssetKey,
      });
      if (owner?.aborted) return null;
      if (absPath) {
        const mediaUrl = toDesktopMediaUrl(absPath);
        cacheAssetUrl(id, cleanBookId, mediaUrl);
        return mediaUrl;
      }
    } catch {
      // 忽略桌面查询失败，继续回退缓存/IndexedDB
    }
  }

  const nativeFs = tryLoadExpoFs();
  if (nativeFs) {
    const found = findNativeComicAssetFile(nativeFs, cleanBookId, cleanAssetKey);
    if (found) {
      cacheAssetUrl(id, cleanBookId, found.file.uri);
      return found.file.uri;
    }
  }

  const rec = await getComicAssetRecord(cleanBookId, cleanAssetKey);
  if (!rec || owner?.aborted) return null;
  const shared = objectUrlCache.get(id);
  if (shared?.bookId === cleanBookId) return shared.url;

  if (
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function' &&
    typeof Blob !== 'undefined'
  ) {
    try {
      const blob = new Blob([rec.bytes], { type: rec.mimeType });
      const url = URL.createObjectURL(blob);
      if (owner) {
        owner.addEventListener('abort', () => URL.revokeObjectURL?.(url), { once: true });
      } else {
        cacheAssetUrl(id, cleanBookId, url);
      }
      return url;
    } catch {
      // 回退为 Data URI
    }
  }

  const dataUri = bytesToBase64DataUri(new Uint8Array(rec.bytes), rec.mimeType);
  if (!owner) cacheAssetUrl(id, cleanBookId, dataUri);
  return dataUri;
}

/**
 * 释放某本漫画在当前会话创建的 Blob ObjectURL（退出阅读器时调用，不删除持久化文件）。
 */
export function revokeComicAssetUrlsForBook(bookId: string): void {
  const target = bookId.trim();
  for (const [id, entry] of objectUrlCache) {
    if (entry.bookId === target) dropAssetUrl(id);
  }
}

function evictAssets(targets: ReadonlySet<string> | 'all') {
  for (const [id, entry] of objectUrlCache) {
    if (targets === 'all' || targets.has(entry.bookId)) dropAssetUrl(id);
  }
  for (const [id, rec] of memoryStore) {
    if (targets === 'all' || targets.has(rec.bookId)) deleteMemoryAssetLru(id);
  }
}

export function deleteComicAssetsForBook(bookId: string): Promise<void> {
  return deleteComicAssetsForBooks([bookId]);
}

/** 空选择始终是空操作。按原始书号匹配，不让相似前缀影响其他书。 */
export async function deleteComicAssetsForBooks(bookIds: Iterable<string>): Promise<void> {
  const targets = new Set([...bookIds].map(id => id.trim()).filter(Boolean));
  if (targets.size) await removeStoredPages(targets);
}

async function removeInBatches(ids: readonly string[], size: number, remove: (batch: string[]) => Promise<void>) {
  let failed = false;
  for (let i = 0; i < ids.length; i += size) {
    const batch = ids.slice(i, i + size);
    try {
      await remove(batch);
    } catch {
      // 批量事务出错后逐本重试，其他本仍可清除。
      if (batch.length === 1) failed = true;
      else {
        for (const id of batch) {
          try { await remove([id]); } catch { failed = true; }
        }
      }
    }
  }
  if (failed) throw new Error('部分漫画页图未能清除。');
}

async function removeStoredPages(targets: ReadonlySet<string> | 'all') {
  const ids = targets === 'all' ? [] : [...targets];
  evictAssets(targets);
  // 桌面可能同时存有旧的浏览器副本。分批处理，避免同时创建几百个系统调用。
  const tasks = [async () => {
    if (!isTauriDesktop()) return;
    if (targets === 'all') return invokeDesktop<void>('comic_asset_clear_all');
    await removeInBatches(ids, 8, async batch => {
      const result = await Promise.allSettled(batch.map(bookId => invokeDesktop<void>('comic_asset_delete_book', { bookId })));
      if (result.some(r => r.status === 'rejected')) throw new Error('桌面页图清理失败。');
    });
  }, async () => {
    const fs = tryLoadExpoFs();
    if (fs) {
      const root = new fs.Directory(fs.Paths.document, NATIVE_COMIC_ROOT_DIR);
      const remove = async (dir: InstanceType<ExpoFsLike['Directory']>) => {
        if (dir.exists) await dir.delete();
        if (dir.exists) throw new Error('漫画页图目录未清除。');
      };
      if (targets === 'all') return remove(root);
      return removeInBatches(ids, 8, async batch => {
        const result = await Promise.allSettled(batch.map(id => remove(new fs.Directory(root, sanitizeFsSegment(id)))));
        if (result.some(r => r.status === 'rejected')) throw new Error('漫画页图目录未清除。');
      });
    }
    const db = await openComicAssetDb();
    if (!db) {
      if (requiresDisk()) throw new Error('无法访问漫画页图存储。');
      return;
    }
    if (targets === 'all') return changePages(db, store => { store.clear(); });
    await removeInBatches(ids, 64, batch => changePages(db, store => {
      const index = store.index('by_bookId');
      for (const bookId of batch) {
        // 只读取键，避免删除时把每一页的图片内容再次传回 JS。
        const request = index.getAllKeys(bookId);
        request.onsuccess = () => {
          for (const key of request.result) store.delete(key);
        };
      }
    }));
  }];
  const results = await Promise.allSettled(tasks.map(run => run()));
  // 清掉删除之前已开始、在事务期间才返回的读请求写入的缓存。
  evictAssets(targets);
  if (results.some(result => result.status === 'rejected')) throw new Error('未能完整清除本机漫画页图。');
}

export async function clearAllComicAssets(): Promise<void> {
  await removeStoredPages('all');
}
