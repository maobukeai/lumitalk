import { DownloadIssue, partKey, type LocalUri, type SavedFile, type SavedMedia } from './model';

const DB = 'qingyu_downloads_v1';
const ROOT = 'offline-media-v1';
const indexFile = 'complete.json';
const FILE_NAME = /^(?:p\d+\.(?:jpg|png|gif|webp|avif|bmp|bin)|s\d+\.(?:ts|m4s|mp4|aac|vtt|mp3)|video\.(?:mp4|mov|webm|m4v)|(?:index|track\d+)\.m3u8)$/;
const FOLDER = /^d[a-z0-9]{8,48}$/;
const missing = () => new DownloadIssue('离线文件已丢失或不完整，请删除后重新下载。');
const noStorage = () => new DownloadIssue('无法访问本机存储，请检查可用空间和浏览器存储权限。');

export function assertPath(id: string, name?: string) {
  if (!FOLDER.test(id) || (name != null && !FILE_NAME.test(name))) throw missing();
}

function validEntry(item: SavedMedia, id: string) {
  return item?.id === id && typeof id === 'string' && FOLDER.test(id) && typeof item.title === 'string' &&
    typeof item.partId === 'string' && typeof item.partTitle === 'string' &&
    typeof item.sourceId === 'string' && typeof item.workId === 'string' &&
    typeof item.sourceName === 'string' && Number.isFinite(item.savedAt) && Number.isFinite(item.index) &&
    (item.lineId == null || typeof item.lineId === 'string') &&
    (item.lineName == null || typeof item.lineName === 'string') &&
    (item.kind === 'comic' ? item.format === 'comic' :
      item.kind === 'video' && (item.format === 'hls' || item.format === 'progressive')) &&
    Number.isSafeInteger(item.bytes) && item.bytes > 0 &&
    Array.isArray(item.files) && item.files.length > 0 &&
    item.files.every(f => f && typeof f.name === 'string' && FILE_NAME.test(f.name) &&
      typeof f.mime === 'string' && Number.isSafeInteger(f.size) && f.size > 0) &&
    (item.format !== 'hls' || (Array.isArray(item.playlists) && item.playlists.length > 0 &&
      item.playlists.every(p => p && typeof p.name === 'string' && FILE_NAME.test(p.name) && typeof p.text === 'string')));
}

export interface MediaDisk {
  list(): Promise<SavedMedia[]>;
  begin(id: string): Promise<void>;
  write(id: string, name: string, mime: string, bytes: Uint8Array, offset?: number): Promise<void>;
  commit(item: SavedMedia): Promise<void>;
  open(id: string, file: SavedFile): Promise<LocalUri>;
  /** 浏览器以一笔只读事务按传入顺序取得多份文件，不创建需要释放的 URL。 */
  readBlobs?(id: string, files: readonly SavedFile[]): Promise<Blob[]>;
  remove(id: string): Promise<void>;
  removeMany?(ids: readonly string[]): Promise<void>;
  clear(): Promise<void>;
}

export function blobUri(blob: Blob): LocalUri {
  const url = URL.createObjectURL(blob);
  return { url, release: () => URL.revokeObjectURL(url) };
}

export function browserMediaDisk(dbName = DB): MediaDisk {
  let pending: Promise<IDBDatabase> | undefined;
  const database = () => pending ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, 2);
    req.onupgradeneeded = event => {
      if (!event.oldVersion) {
        req.result.createObjectStore('items');
        req.result.createObjectStore('files');
      }
      const items = req.transaction!.objectStore('items');
      items.createIndex('byPart', 'localPart');
      if (event.oldVersion) {
        const cursor = items.openCursor();
        cursor.onsuccess = () => {
          const current = cursor.result;
          if (!current) return;
          const entry = current.value;
          if (validEntry(entry, String(current.key))) current.update({ ...entry, localPart: partKey(entry) });
          current.continue();
        };
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); pending = undefined; };
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? noStorage());
    req.onblocked = () => reject(noStorage());
  }).catch(e => { pending = undefined; throw e; });

  async function transact<T>(
    stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => IDBRequest<T>
  ) {
    const db = await database();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      tx.onabort = () => reject(tx.error ?? noStorage());
      try {
        const result = work(tx);
        // 等待事务真正提交，防止在存储配额耗尽时提前标记完成。
        tx.oncomplete = () => resolve(result.result);
      } catch (err) {
        tx.abort();
        reject(err);
      }
    });
  }

  const removeIn = (t: IDBTransaction, id: string) => {
    t.objectStore('files').delete(IDBKeyRange.bound([id], [id, []]));
    return t.objectStore('items').delete(id);
  };

  async function readBlobs(id: string, files: readonly SavedFile[]) {
    if (!files.length) return [];
    const requests: IDBRequest<Blob[]>[] = [];
    await transact(['files'], 'readonly', t => {
      const store = t.objectStore('files');
      for (const { name } of files) {
        assertPath(id, name);
        const range = IDBKeyRange.bound([id, name], [id, name, Number.MAX_SAFE_INTEGER]);
        requests.push(store.getAll(range));
      }
      return requests[0]!;
    });
    return files.map((file, i) => {
      const chunks = requests[i]!.result;
      const blob = chunks.length === 1 && chunks[0]?.type === file.mime
        ? chunks[0] : new Blob(chunks, { type: file.mime });
      if (blob.size !== file.size) throw missing();
      return blob;
    });
  }

  const disk: MediaDisk = {
    async list() {
      const entries: (SavedMedia | { id: string; startedAt: number })[] =
        await transact(['items'], 'readonly', t => t.objectStore('items').getAll());
      const saved: SavedMedia[] = [];
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') continue;
        if ('startedAt' in entry) {
          if (typeof entry.id !== 'string' || !FOLDER.test(entry.id) || !Number.isFinite(entry.startedAt) ||
              Date.now() - entry.startedAt <= 86400000) continue;
          // 读取列表后另一个窗口可能刚好提交了文件。只在同一事务内复查并清理旧临时项。
          await transact(['items', 'files'], 'readwrite', t => {
            const pending = t.objectStore('items').get(entry.id);
            pending.onsuccess = () => {
              if (pending.result?.startedAt === entry.startedAt) removeIn(t, entry.id);
            };
            return pending;
          });
        } else if (validEntry(entry, entry.id)) saved.push(entry);
      }
      return saved;
    },
    async begin(id) {
      assertPath(id);
      await transact(['items'], 'readwrite', t => t.objectStore('items').add({ id, startedAt: Date.now() }, id));
    },
    async write(id, name, mime, bytes, offset = 0) {
      assertPath(id, name);
      const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime });
      await transact(['items', 'files'], 'readwrite', t => {
        const pending = t.objectStore('items').get(id);
        pending.onsuccess = () => {
          // 另一窗口清空本机数据后，旧任务不得再写入孤立分段。
          if (!pending.result?.startedAt) { t.abort(); return; }
          t.objectStore('files').put(blob, [id, name, offset]);
        };
        return pending;
      });
    },
    async commit(item) {
      if (!validEntry(item, item.id)) throw missing();
      await transact(['items', 'files'], 'readwrite', t => {
        const items = t.objectStore('items');
        const pending = items.get(item.id);
        pending.onsuccess = () => {
          if (!pending.result?.startedAt) { t.abort(); return; }
          const localPart = partKey(item);
          const existing = items.index('byPart').getAllKeys(localPart);
          existing.onsuccess = () => {
            // 不同标签页下载同一集时，仅保留一份完整内容，替换和回收在同一个事务内。
            for (const id of existing.result) if (typeof id === 'string' && id !== item.id) removeIn(t, id);
            items.put({ ...item, localPart }, item.id);
          };
        };
        return pending;
      });
    },
    readBlobs,
    async open(id, file) { return blobUri((await readBlobs(id, [file]))[0]!); },
    async remove(id) {
      assertPath(id);
      await transact(['items', 'files'], 'readwrite', t => removeIn(t, id));
    },
    async removeMany(ids) {
      if (!ids.length) return;
      ids.forEach(id => assertPath(id));
      await transact(['items', 'files'], 'readwrite', t => {
        let request!: IDBRequest<undefined>;
        for (const id of ids) request = removeIn(t, id);
        return request;
      });
    },
    async clear() {
      await transact(['items', 'files'], 'readwrite', t => {
        t.objectStore('files').clear();
        return t.objectStore('items').clear();
      });
    },
  };
  return disk;
}

export function nativeMediaDisk(
  fs: typeof import('expo-file-system'), prepareRoot?: () => Promise<void>
): MediaDisk {
  const { File, Directory, Paths } = fs;
  const root = new Directory(Paths.document, ROOT);
  let prepared: Promise<void> | undefined;
  const folder = (id: string) => {
    assertPath(id);
    return new Directory(root, id);
  };
  return {
    async list() {
      if (!root.exists) return [];
      const entries: SavedMedia[] = [];
      for (const dir of root.list()) {
        if (!(dir instanceof Directory) || !FOLDER.test(dir.name)) continue;
        const index = new File(dir, indexFile);
        try {
          if (!index.exists) {
            // 上次进程被终止，没有完成标记的临时目录不能当成离线内容。
            dir.delete();
            continue;
          }
          const entry = JSON.parse(await index.text());
          if (validEntry(entry, dir.name)) entries.push(entry);
        } catch { /* 独立索引保证单个损坏文件不影响其他下载。 */ }
      }
      return entries;
    },
    async begin(id) {
      if (prepareRoot) {
        if (!root.exists) root.create({ intermediates: true, idempotent: true });
        await (prepared ??= prepareRoot().catch(error => { prepared = undefined; throw error; }));
      }
      folder(id).create({ intermediates: true });
    },
    async write(id, name, _mime, bytes, offset = 0) {
      assertPath(id, name);
      if (Paths.availableDiskSpace < bytes.byteLength + 4 * 1024 * 1024) {
        throw new DownloadIssue('本机存储空间不足，请释放空间后重试。');
      }
      const file = new File(folder(id), name);
      if (offset === 0) {
        file.create({ overwrite: true });
        await file.write(bytes);
      } else {
        if (file.size !== offset) throw missing();
        const handle = file.open();
        try {
          handle.offset = offset;
          await handle.writeBytes(bytes);
        } finally { handle.close(); }
      }
      if (file.size !== offset + bytes.byteLength) throw missing();
    },
    async commit(entry) {
      if (!validEntry(entry, entry.id)) throw missing();
      const dir = folder(entry.id);
      const stamp = new File(dir, 'partial.json');
      stamp.create({ overwrite: true });
      await stamp.write(JSON.stringify(entry));
      await stamp.move(new File(dir, indexFile));
    },
    async open(id, file) {
      assertPath(id, file.name);
      const target = new File(folder(id), file.name);
      if (!target.exists || target.size !== file.size) throw missing();
      return { url: target.uri, release: () => {} };
    },
    async remove(id) {
      const dir = folder(id);
      if (dir.exists) dir.delete();
    },
    async clear() {
      if (root.exists) root.delete();
      prepared = undefined;
    },
  };
}

let mediaDisk: MediaDisk | undefined;
export function getMediaDisk(): MediaDisk {
  if (mediaDisk) return mediaDisk;
  if (typeof indexedDB !== 'undefined') return mediaDisk = browserMediaDisk();
  if (typeof navigator !== 'undefined' && navigator.product === 'ReactNative') {
    const fs = require('expo-file-system') as typeof import('expo-file-system');
    const ios = (require('react-native') as typeof import('react-native')).Platform.OS === 'ios';
    return mediaDisk = nativeMediaDisk(fs, ios ? async () => {
      const { requireOptionalNativeModule } = require('expo') as typeof import('expo');
      await requireOptionalNativeModule<{ excludeFromBackupAsync: () => Promise<void> }>(
        'QingyuOffline'
      )?.excludeFromBackupAsync();
    } : undefined);
  }
  throw noStorage();
}
