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
const objectUrlCache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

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
  return 'jpg';
}

function extToMime(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.avif')) return 'image/avif';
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
    for (const ext of ['jpg', 'png', 'webp', 'gif', 'avif']) {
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
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1]! : 0;
    const b2 = hasB2 ? bytes[i + 2]! : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += alphabet[(triplet >> 18) & 0x3f];
    out += alphabet[(triplet >> 12) & 0x3f];
    out += hasB1 ? alphabet[(triplet >> 6) & 0x3f] : '=';
    out += hasB2 ? alphabet[triplet & 0x3f] : '=';
  }
  return `data:${mimeType};base64,${out}`;
}

/**
 * 批量保存某本漫画的全部本地图片页到资产库。
 */
export async function saveComicAssets(
  bookId: string,
  assets: readonly ComicBinaryAssetInput[]
): Promise<number> {
  const cleanBookId = bookId.trim();
  if (!cleanBookId || assets.length === 0) return 0;

  const now = Date.now();
  const records: StoredComicAssetRecord[] = assets.map((item) => ({
    id: makeRecordId(cleanBookId, item.assetKey),
    bookId: cleanBookId,
    assetKey: item.assetKey,
    mimeType: item.mimeType || 'image/jpeg',
    bytes: toCleanArrayBuffer(item.bytes),
    ...(item.width ? { width: item.width } : {}),
    ...(item.height ? { height: item.height } : {}),
    createdAt: now,
  }));

  if (isTauriDesktop()) {
    try {
      for (const rec of records) {
        const dataBase64 = bytesToBase64DataUri(new Uint8Array(rec.bytes), rec.mimeType)
          .replace(/^data:[^;]+;base64,/, '');
        const absPath = await invokeDesktop<string>('comic_asset_save', {
          bookId: cleanBookId,
          assetKey: rec.assetKey,
          mimeType: rec.mimeType,
          dataBase64,
        });
        objectUrlCache.set(rec.id, toDesktopMediaUrl(absPath));
      }
      // 桌面端成功落盘后不再常驻整本图片 ArrayBuffer，后续读取走 qingyu-media 零拷贝协议
      return records.length;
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
    for (const rec of records) {
      const ext = mimeToExt(rec.mimeType);
      const file = new nativeFs.File(bookDir, `${sanitizeFsSegment(rec.assetKey)}.${ext}`);
      await file.write(new Uint8Array(rec.bytes));
      objectUrlCache.set(rec.id, file.uri);
    }
    return records.length;
  }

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
  for (const rec of records) putMemoryAssetLru(rec);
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
  if (inMem) return inMem;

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
        if (rec) putMemoryAssetLru(rec);
        resolve(rec);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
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
  if (cachedUrl) return cachedUrl;

  if (isTauriDesktop()) {
    try {
      const absPath = await invokeDesktop<string | null>('comic_asset_get_path', {
        bookId: cleanBookId,
        assetKey: cleanAssetKey,
      });
      if (absPath) {
        const mediaUrl = toDesktopMediaUrl(absPath);
        objectUrlCache.set(id, mediaUrl);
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
      objectUrlCache.set(id, found.file.uri);
      return found.file.uri;
    }
  }

  const rec = await getComicAssetRecord(cleanBookId, cleanAssetKey);
  if (!rec || owner?.aborted) return null;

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
        objectUrlCache.set(id, url);
      }
      return url;
    } catch {
      // 回退为 Data URI
    }
  }

  const dataUri = bytesToBase64DataUri(new Uint8Array(rec.bytes), rec.mimeType);
  if (!owner) objectUrlCache.set(id, dataUri);
  return dataUri;
}

/**
 * 释放某本漫画在当前会话创建的 Blob ObjectURL（退出阅读器时调用，不删除持久化文件）。
 */
export function revokeComicAssetUrlsForBook(bookId: string): void {
  const prefix = `${bookId.trim()}::`;
  for (const [id, url] of objectUrlCache.entries()) {
    if (!id.startsWith(prefix)) continue;
    if (
      url.startsWith('blob:') &&
      typeof URL !== 'undefined' &&
      typeof URL.revokeObjectURL === 'function'
    ) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // 忽略释放异常
      }
    }
    objectUrlCache.delete(id);
  }
}

/**
 * 彻底删除某本漫画在本地缓存的全部图片资产（由 `deleteBooksFromShelf` 调用）。
 */
export async function deleteComicAssetsForBook(bookId: string): Promise<void> {
  const cleanBookId = bookId.trim();
  if (!cleanBookId) return;

  revokeComicAssetUrlsForBook(cleanBookId);

  const prefix = `${cleanBookId}::`;
  for (const id of Array.from(memoryStore.keys())) {
    if (id.startsWith(prefix)) {
      deleteMemoryAssetLru(id);
    }
  }

  await removeStoredPages(cleanBookId);
}

async function removeStoredPages(bookId?: string) {
  // 桌面也可能留有旧的 IndexedDB 副本，两处都尝试后再报告结果。
  const tasks = [async () => {
    if (isTauriDesktop()) {
      if (bookId) await invokeDesktop<void>('comic_asset_delete_book', { bookId });
      else await invokeDesktop<void>('comic_asset_clear_all');
    }
  }, async () => {
    const fs = tryLoadExpoFs();
    if (fs) {
      const root = new fs.Directory(fs.Paths.document, NATIVE_COMIC_ROOT_DIR);
      const dir = bookId ? new fs.Directory(root, sanitizeFsSegment(bookId)) : root;
      if (dir.exists) await dir.delete();
      if (dir.exists) throw new Error('漫画页图目录未清除。');
      return;
    }
    const db = await openComicAssetDb();
    if (!db) {
      if (requiresDisk()) throw new Error('无法访问漫画页图存储。');
      return;
    }
    await changePages(db, store => {
      if (!bookId) {
        store.clear();
        return;
      }
      const request = store.index('by_bookId').openCursor(bookId);
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) { cursor.delete(); cursor.continue(); }
      };
    });
  }];
  const results = await Promise.allSettled(tasks.map(run => run()));
  if (results.some(result => result.status === 'rejected')) throw new Error('未能完整清除本机漫画页图。');
}

/**
 * 清空全部内存态漫画资产（供单元测试与隐私重置调用）。
 */
export async function clearAllComicAssets(): Promise<void> {
  for (const url of objectUrlCache.values()) {
    if (
      url.startsWith('blob:') &&
      typeof URL !== 'undefined' &&
      typeof URL.revokeObjectURL === 'function'
    ) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // 忽略
      }
    }
  }
  objectUrlCache.clear();
  memoryStore.clear();
  memoryStoreBytes = 0;

  await removeStoredPages();
}
