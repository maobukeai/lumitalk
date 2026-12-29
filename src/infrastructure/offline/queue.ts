import { prepareBrowserShell } from './browserShell';
import { getMediaDisk, type MediaDisk } from './storage';
import {
  type DownloadRow, type MediaPart, type SavedMedia, type SavedFile,
  compareSavedParts, ensureActive, partKey, readableIssue, DownloadIssue, workKey, type WorkIdentity,
} from './model';

export interface TransferContext {
  signal: AbortSignal;
  checkpoint: () => Promise<void>;
  update: (patch: Partial<Pick<DownloadRow, 'finished' | 'total' | 'totalBytes' | 'message'>>) => void;
  save: (file: Pick<SavedFile, 'name' | 'mime'>, bytes: Uint8Array, offset?: number) => Promise<void>;
}

export interface MediaRequest {
  part: MediaPart;
  run: (ctx: TransferContext) => Promise<Pick<SavedMedia, 'format' | 'files' | 'playlists' | 'videoQuality'>>;
}

interface Task {
  request: MediaRequest;
  controller: AbortController;
  done?: Promise<void>;
  unblock?: () => void;
  blocked?: Promise<void>;
  removal?: Promise<void>;
}

export interface LibrarySnapshot {
  rows: ReadonlyMap<string, DownloadRow>;
  loaded: boolean;
  error?: string;
}

function savedRow(saved: SavedMedia): DownloadRow {
  return { part: saved, saved, received: saved.bytes, finished: saved.files.length, status: 'saved' };
}

/** 下载与页面的生命周期分离，离开详情页不会停止队列。只有完整的单话、单集进入持久化目录。 */
export class MediaDownloads {
  private listeners = new Set<() => void>();
  private works?: Map<string, SavedMedia[]>;
  private tasks = new Map<string, Task>();
  private state: LibrarySnapshot = { rows: new Map(), loaded: false };
  private initialized?: Promise<void>;
  private clearing?: Promise<void>;
  private epoch = 0;
  private revision = 0;
  constructor(
    private disk: () => MediaDisk = getMediaDisk, private concurrency = 2,
    private notifyPeers: () => void = () => {},
  ) {}

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** 多张追漫卡片共用索引。下载进度刷新时不需要反复遍历整个书架。 */
  savedWork(work: WorkIdentity) {
    if (!this.works) {
      const groups = new Map<string, SavedMedia[]>();
      this.state.rows.forEach(({ saved, status }) => {
        if (!saved || status !== 'saved') return;
        const key = workKey(saved);
        const list = groups.get(key) ?? [];
        list.push(saved);
        groups.set(key, list);
      });
      this.works = groups;
    }
    return this.works.get(workKey(work));
  }

  localParts(work: WorkIdentity) {
    return (this.savedWork(work) ?? []).slice().sort(compareSavedParts);
  }

  private publish(next: LibrarySnapshot, libraryChanged = true) {
    if (libraryChanged) {
      this.works = undefined;
      this.revision++;
    }
    this.state = next;
    this.listeners.forEach(listener => listener());
  }

  private set(key: string, row?: DownloadRow) {
    const rows = new Map(this.state.rows);
    if (row) rows.set(key, row);
    else rows.delete(key);
    this.publish({ ...this.state, rows }, Boolean(row?.saved || this.state.rows.get(key)?.saved));
  }

  private patch(key: string, update: Partial<DownloadRow>) {
    const row = this.state.rows.get(key);
    if (row) this.set(key, { ...row, ...update });
  }

  load() {
    if (!this.initialized) {
      this.initialized = Promise.resolve().then(() => this.disk().list()).then(items => {
        const rows = new Map<string, DownloadRow>();
        for (const item of items.sort((a, b) => a.savedAt - b.savedAt)) rows.set(partKey(item), savedRow(item));
        if (rows.size) prepareBrowserShell();
        this.publish({ rows, loaded: true });
      }).catch(() => {
        this.initialized = undefined;
        this.publish({ ...this.state, loaded: true, error: '无法读取下载目录，请检查本机存储权限和空间。' });
      });
    }
    return this.initialized;
  }

  /** 仅 Web 的其他标签页会发出本机库变更。保留当前窗口的在途任务。 */
  async refreshBrowserLibrary() {
    if (!this.initialized || this.clearing) return;
    await this.initialized;
    const revision = ++this.revision;
    const saved = await this.disk().list();
    if (revision !== this.revision || this.clearing) return;
    const rows = new Map<string, DownloadRow>();
    for (const item of saved) rows.set(partKey(item), savedRow(item));
    this.state.rows.forEach((row, key) => {
      if (row.status === 'removing' || (!row.saved && (row.status !== 'error' || !rows.has(key)))) {
        rows.set(key, row);
      } else if (row.status === 'error' && rows.has(key)) this.tasks.delete(key);
    });
    this.publish({ rows, loaded: true });
  }

  async enqueue(requests: MediaRequest[]) {
    prepareBrowserShell();
    const version = this.epoch;
    await this.load();
    if (this.state.error) throw new DownloadIssue(this.state.error);
    if (this.clearing || version !== this.epoch) return 0;
    const rows = new Map(this.state.rows);
    let count = 0;
    for (const request of requests) {
      const key = partKey(request.part);
      const current = rows.get(key);
      if (current && current.status !== 'error') continue;
      rows.set(key, { part: request.part, status: 'waiting', received: 0, finished: 0 });
      this.tasks.set(key, { request, controller: new AbortController() });
      count++;
    }
    this.publish({ ...this.state, rows });
    this.runNext();
    return count;
  }

  private runNext() {
    if (this.clearing) return;
    let running = 0;
    for (const key of this.tasks.keys()) if (this.state.rows.get(key)?.status === 'running') running++;
    for (const [key, task] of this.tasks) {
      if (running >= this.concurrency) break;
      if (this.state.rows.get(key)?.status !== 'waiting') continue;
      running++;
      this.patch(key, { status: 'running' });
      task.unblock?.();
      task.blocked = task.unblock = undefined;
      task.done ??= this.execute(key, task);
    }
  }

  private async execute(key: string, task: Task) {
    const disk = this.disk();
    const id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    const { signal } = task.controller;
    let started = false;
    let received = 0;
    const checkpoint = async () => {
      while (task.blocked && !signal.aborted) await task.blocked;
      ensureActive(signal);
    };
    try {
      await disk.begin(id);
      started = true;
      await checkpoint();
      const output = await task.request.run({
        signal, checkpoint,
        update: patch => { if (!signal.aborted) this.patch(key, patch); },
        save: async (file, bytes, offset) => {
          await checkpoint();
          await disk.write(id, file.name, file.mime, bytes, offset);
          ensureActive(signal);
          received += bytes.length;
          this.patch(key, { received });
        },
      });
      await checkpoint();
      const saved: SavedMedia = { ...task.request.part, ...output, id, bytes: received, savedAt: Date.now() };
      await disk.commit(saved);
      ensureActive(signal);
      this.tasks.delete(key);
      this.set(key, savedRow(saved));
      this.notifyPeers();
    } catch (err) {
      if (started) {
        try { await disk.remove(id); }
        catch { /* 未提交的临时文件将在下次读取目录时回收。 */ }
      }
      if (!signal.aborted) {
        this.patch(key, { status: 'error', message: readableIssue(err), received: 0, finished: 0 });
      }
    } finally {
      this.runNext();
    }
  }

  pause(key: string) {
    const task = this.tasks.get(key);
    const row = this.state.rows.get(key);
    if (!task || !row || (row.status !== 'waiting' && row.status !== 'running')) return;
    task.blocked ??= new Promise(resolve => { task.unblock = resolve; });
    this.patch(key, { status: 'paused' });
    this.runNext();
  }

  resume(key: string) {
    const task = this.tasks.get(key);
    const status = this.state.rows.get(key)?.status;
    if (!task || (status !== 'paused' && status !== 'error')) return;
    if (status === 'error') {
      this.tasks.set(key, { request: task.request, controller: new AbortController() });
      this.set(key, { status: 'waiting', part: task.request.part, received: 0, finished: 0 });
    } else this.patch(key, { status: 'waiting' });
    this.runNext();
  }

  async remove(key: string) {
    const row = this.state.rows.get(key);
    if (!row) return;
    const task = this.tasks.get(key);
    if (row.status === 'removing') return task?.removal;
    this.patch(key, { status: 'removing' });
    try {
      if (task) {
        task.controller.abort();
        task.unblock?.();
        task.removal = task.done;
        await task.done;
        this.tasks.delete(key);
      }
      if (row.saved) await this.disk().remove(row.saved.id);
      this.set(key);
      if (row.saved) this.notifyPeers();
    } catch (error) {
      this.set(key, row);
      throw error;
    } finally { this.runNext(); }
  }

  clear() {
    if (this.clearing) return this.clearing;
    this.epoch++;
    this.clearing = Promise.resolve().then(async () => {
      await this.initialized;
      const tasks = [...this.tasks.values()];
      for (const task of tasks) { task.controller.abort(); task.unblock?.(); }
      await Promise.all(tasks.map(t => t.done));
      this.tasks.clear();
      try {
        await this.disk().clear();
        this.publish({ rows: new Map(), loaded: true });
        this.notifyPeers();
      } catch (error) {
        this.initialized = undefined;
        await this.load();
        throw error;
      }
    }).finally(() => { this.clearing = undefined; });
    return this.clearing;
  }
}

// 广播只带失效通知，不包含作品信息和任何媒体地址。
let updates: BroadcastChannel | undefined;
export const mediaDownloads = new MediaDownloads(getMediaDisk, 2, () => {
  try { updates?.postMessage('changed'); } catch { /* 快照仍可在下次打开时恢复。 */ }
});
if (typeof document !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
  try {
    updates = new BroadcastChannel('qingyu-offline-media');
    updates.onmessage = event => {
      if (event.data === 'changed') void mediaDownloads.refreshBrowserLibrary().catch(() => {});
    };
  } catch { /* 部分浏览器无跨窗口通信权限。 */ }
}
