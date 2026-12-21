/**
 * 晴语（LumiTalk）本地漫画二进制图片资产库
 *
 * - Web 端持久化存储到独立 IndexedDB (`lumitalk_comic_assets_v1`)，避免把数十 MB 图片塞进 localStorage / SQLite；
 * - 非浏览器或无 IndexedDB 环境（Vitest / Node / 降级运行态）优雅使用内存 Map；
 * - 删除书籍时调用 `deleteComicAssetsForBook(bookId)` 彻底回收磁盘与内存 ObjectURL，不留孤儿缓存。
 */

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

const memoryStore = new Map<string, StoredComicAssetRecord>();
const objectUrlCache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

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
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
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

  for (const rec of records) {
    memoryStore.set(rec.id, rec);
  }

  const db = await openComicAssetDb();
  if (!db) {
    return records.length;
  }

  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const rec of records) {
        store.put(rec);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('保存漫画本地图片失败'));
    } catch (err) {
      reject(err);
    }
  }).catch(() => {
    // IndexedDB 写入异常时保留内存副本，避免阻断本次阅读
  });

  return records.length;
}

/**
 * 读取指定漫画页二进制记录。
 */
export async function getComicAssetRecord(
  bookId: string,
  assetKey: string
): Promise<StoredComicAssetRecord | null> {
  const id = makeRecordId(bookId.trim(), assetKey.trim());
  const inMem = memoryStore.get(id);
  if (inMem) return inMem;

  const db = await openComicAssetDb();
  if (!db) return null;

  return new Promise<StoredComicAssetRecord | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => {
        const rec = (req.result as StoredComicAssetRecord | undefined) ?? null;
        if (rec) memoryStore.set(id, rec);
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
  assetKey: string
): Promise<string | null> {
  const id = makeRecordId(bookId.trim(), assetKey.trim());
  const cachedUrl = objectUrlCache.get(id);
  if (cachedUrl) return cachedUrl;

  const rec = await getComicAssetRecord(bookId, assetKey);
  if (!rec) return null;

  if (
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function' &&
    typeof Blob !== 'undefined'
  ) {
    try {
      const blob = new Blob([rec.bytes], { type: rec.mimeType });
      const url = URL.createObjectURL(blob);
      objectUrlCache.set(id, url);
      return url;
    } catch {
      // 回退为 Data URI
    }
  }

  const dataUri = bytesToBase64DataUri(new Uint8Array(rec.bytes), rec.mimeType);
  objectUrlCache.set(id, dataUri);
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
      memoryStore.delete(id);
    }
  }

  const db = await openComicAssetDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('by_bookId');
      const cursorReq = index.openCursor(IDBKeyRange.only(cleanBookId));
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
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

  const db = await openComicAssetDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
