import { prepareBrowserShell } from './browserShell';
import { yieldForInput } from '../yieldForInput';
import { getMediaDisk, type MediaDisk } from './storage';
import {
  type DownloadRow, type MediaPart, type SavedMedia, type SavedFile,
  compareSavedParts, ensureActive, partKey, readableIssue, DownloadIssue, workKey, type WorkIdentity,
} from './model';

type Progress = Partial<Pick<DownloadRow, 'received' | 'finished' | 'total' | 'totalBytes' | 'message'>>;
export type QueueAction = 'pause' | 'resume' | 'retry';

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
  writingId?: string;
  peerCopy?: SavedMedia;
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
  private removals = new Map<string, Promise<void>>();
  private progress = new Map<string, Progress>();
  private progressTimer?: ReturnType<typeof setTimeout>;
  private state: LibrarySnapshot = { rows: new Map(), loaded: false };
  private initialized?: Promise<void>;
  private refreshing?: Promise<void>;
  private refreshRequested = false;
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

  /** 合并并发页图、HLS 分段和写盘进度，避免每次更新都复制整个下载目录。 */
  private report(key: string, patch: Progress) {
    this.progress.set(key, { ...this.progress.get(key), ...patch });
    this.progressTimer ??= setTimeout(() => {
      this.progressTimer = undefined;
      if (this.progress.size === 0) return;
      const rows = new Map(this.state.rows);
      this.progress.forEach((update, id) => {
        const row = rows.get(id);
        if (row && (row.status === 'running' || row.status === 'paused')) {
          rows.set(id, { ...row, ...update });
        }
      });
      this.progress.clear();
      this.publish({ ...this.state, rows }, false);
    }, 100);
  }

  private forgetProgress(key: string) {
    this.progress.delete(key);
    if (!this.progress.size) {
      clearTimeout(this.progressTimer);
      this.progressTimer = undefined;
    }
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
  refreshBrowserLibrary() {
    if (!this.initialized || this.clearing) return Promise.resolve();
    this.refreshRequested = true;
    return this.refreshing ??= this.syncFromDisk();
  }

  private async syncFromDisk() {
    try {
      await this.initialized;
      while (this.refreshRequested && !this.clearing) {
        if (this.removals.size) await Promise.allSettled(this.removals.values());
        if (this.clearing) return;
        this.refreshRequested = false;
        const revision = this.revision;
        const saved = await this.disk().list();
        if (this.clearing) return;
        // 本窗口在读取期间有提交时再读一次，不能直接丢弃另一窗口的通知。
        if (this.revision !== revision) {
          this.refreshRequested = true;
          continue;
        }
        const rows = new Map<string, DownloadRow>();
        for (const item of saved) rows.set(partKey(item), savedRow(item));
        this.state.rows.forEach((row, key) => {
          if (row.status === 'removing' || (!row.saved && (row.status !== 'error' || !rows.has(key)))) {
            const task = this.tasks.get(key);
            const copy = rows.get(key)?.saved;
            if (task) task.peerCopy = copy?.id !== task.writingId ? copy : undefined;
            rows.set(key, row);
          } else if (row.status === 'error' && rows.has(key)) this.tasks.delete(key);
        });
        this.publish({ rows, loaded: true });
      }
    } finally {
      this.refreshing = undefined;
    }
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
      // 每次入队持有独立身份，旧的取消确认不能影响后来重下的同一集。
      rows.set(key, { part: { ...request.part }, status: 'waiting', received: 0, finished: 0 });
      this.tasks.set(key, { request, controller: new AbortController() });
      count++;
    }
    if (!count) return 0;
    this.publish({ ...this.state, rows }, false);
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
    task.writingId = id;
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
        update: patch => { if (!signal.aborted) this.report(key, patch); },
        save: async (file, bytes, offset) => {
          await checkpoint();
          await disk.write(id, file.name, file.mime, bytes, offset);
          ensureActive(signal);
          received += bytes.length;
          this.report(key, { received });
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
      if (!signal.aborted && task.peerCopy) {
        this.tasks.delete(key);
        this.set(key, savedRow(task.peerCopy));
      } else if (!signal.aborted) {
        this.patch(key, { status: 'error', message: readableIssue(err), received: 0, finished: 0 });
      }
    } finally {
      this.forgetProgress(key);
      this.runNext();
    }
  }

  pause(key: string) {
    this.applyToTasks('pause', [key]);
  }

  resume(key: string) {
    this.applyToTasks(this.state.rows.get(key)?.status === 'error' ? 'retry' : 'resume', [key]);
  }

  /** 先统一变更选定任务的状态，再调度一次，避免批量暂停时逐个启动排队中的下载。 */
  applyToTasks(action: QueueAction, keys: readonly string[]) {
    if (this.clearing || !keys.length) return 0;
    const rows = new Map(this.state.rows);
    let count = 0;
    for (const key of keys) {
      const task = this.tasks.get(key);
      const row = rows.get(key);
      if (!task || !row) continue;
      if (action === 'pause' && (row.status === 'waiting' || row.status === 'running')) {
        task.blocked ??= new Promise(resolve => { task.unblock = resolve; });
        rows.set(key, { ...row, ...this.progress.get(key), status: 'paused' });
        this.forgetProgress(key);
      } else if (action === 'resume' && row.status === 'paused') {
        rows.set(key, { ...row, status: 'waiting' });
      } else if (action === 'retry' && row.status === 'error') {
        this.tasks.set(key, { request: task.request, controller: new AbortController() });
        rows.set(key, { status: 'waiting', part: { ...task.request.part }, received: 0, finished: 0 });
      } else continue;
      count++;
    }
    if (!count) return 0;
    this.publish({ ...this.state, rows }, false);
    this.runNext();
    return count;
  }

  /** 只取消弹窗打开时的任务，或删除当时选中的那一份本机文件。 */
  async remove(key: string, expected?: DownloadRow) {
    const row = this.state.rows.get(key);
    if (!row || this.clearing) return;
    if (expected && (expected.saved?.id !== row.saved?.id ||
        (!row.saved && row.part !== expected.part))) return;
    const current = this.removals.get(key);
    if (current) return current;
    const removal = Promise.resolve().then(() => this.removeRow(key, row))
      .finally(() => { this.removals.delete(key); });
    this.removals.set(key, removal);
    this.tasks.get(key)?.controller.abort();
    this.patch(key, { status: 'removing' });
    return removal;
  }

  private async removeRow(key: string, row: DownloadRow) {
    const task = this.tasks.get(key);
    try {
      if (task) {
        task.unblock?.();
        await task.done;
        this.tasks.delete(key);
      }
      if (row.saved) await this.disk().remove(row.saved.id);
      this.set(key, task?.peerCopy ? savedRow(task.peerCopy) : undefined);
      if (row.saved) this.notifyPeers();
    } catch (error) {
      this.set(key, row);
      throw error;
    } finally { this.runNext(); }
  }

  /** 只处理确认时选中的已完成文件。开始和结束各刷新一次，失败项单独还原。 */
  async removeSaved(items: readonly DownloadRow[], progress?: (finished: number) => void): Promise<DownloadRow[]> {
    if (!items.length || this.clearing) return [];
    const rows = new Map(this.state.rows);
    const entries = new Map<string, DownloadRow>();
    const jobs = new Map<string, Promise<void>>();
    for (const item of items) {
      if (!item.saved) continue;
      const key = partKey(item.part);
      const row = rows.get(key);
      if (row?.saved?.id !== item.saved.id) continue;
      const pending = this.removals.get(key);
      if (pending) jobs.set(key, pending);
      else if (row.status === 'saved') {
        entries.set(key, row);
        rows.set(key, { ...row, status: 'removing' });
      }
    }
    if (entries.size) {
      const batch = Promise.resolve().then(() => this.removeFiles([...entries.values()], progress));
      for (const [key, row] of entries) {
        const job = batch.then(failed => {
          if (failed.has(row.saved!.id)) throw new DownloadIssue('本机文件未能移除。');
        });
        this.removals.set(key, job);
        jobs.set(key, job);
      }
      this.publish({ ...this.state, rows });
    }
    const results = await Promise.allSettled(jobs.values());
    const failedKeys = new Set([...jobs.keys()].filter((_, index) => results[index]?.status === 'rejected'));
    if (entries.size) {
      const next = new Map(this.state.rows);
      let changed = false;
      for (const [key, row] of entries) {
        this.removals.delete(key);
        if (failedKeys.has(key)) next.set(key, row);
        else { next.delete(key); changed = true; }
      }
      this.publish({ ...this.state, rows: next });
      if (changed) this.notifyPeers();
    }
    return items.filter(row => row.saved && failedKeys.has(partKey(row.part)));
  }

  private async removeFiles(entries: DownloadRow[], progress?: (finished: number) => void) {
    const disk = this.disk();
    const failed = new Set<string>();
    const size = disk.removeMany ? 64 : 8;
    for (let offset = 0; offset < entries.length; offset += size) {
      const ids = entries.slice(offset, offset + size).map(row => row.saved!.id);
      let done = false;
      if (disk.removeMany) {
        try { await disk.removeMany(ids); done = true; }
        catch { /* 批量事务已回滚，逐项重试以保留其余可移除的文件。 */ }
      }
      if (!done) {
        for (const id of ids) {
          try { await disk.remove(id); } catch { failed.add(id); }
        }
      }
      progress?.(offset + ids.length);
      if (offset + size < entries.length) await yieldForInput();
    }
    return failed;
  }

  clear() {
    if (this.clearing) return this.clearing;
    this.epoch++;
    this.clearing = Promise.resolve().then(async () => {
      await this.initialized;
      const tasks = [...this.tasks.values()];
      for (const task of tasks) { task.controller.abort(); task.unblock?.(); }
      await Promise.all(tasks.map(t => t.done));
      await Promise.allSettled(this.removals.values());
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
