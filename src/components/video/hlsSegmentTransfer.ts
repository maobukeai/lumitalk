import type { LoaderStats } from 'hls.js';

const SEGMENT_LIMIT = 12 * 1024 * 1024;
const PREFETCH_TIMEOUT_MS = 10_000;

interface SegmentHit {
  url: string;
  data: ArrayBuffer;
  bytes: number;
  transferMs: number;
  firstByteMs: number;
}

/** 当前集的单个请求。播放接管前只读入有限的内存，接管后允许边接收边解码。 */
export class HlsSegmentTransfer {
  readonly controller = new AbortController();
  readonly result: Promise<SegmentHit | null>;
  private readonly start = performance.now();
  private timer?: ReturnType<typeof setTimeout>;
  private first = 0;
  private loaded = 0;
  private total = 0;
  private chunks: Uint8Array[] = [];
  private queued = 0;
  private stats?: LoaderStats;
  private mark = Infinity;
  private send?: (data: ArrayBuffer) => void;
  delivered = false;
  timedOut = false;

  constructor(readonly url: string, private readonly onFailure: (tooLarge: boolean) => void) {
    this.setDeadline(PREFETCH_TIMEOUT_MS);
    this.result = this.download();
  }

  private setDeadline(ms: number, fromNow = false) {
    clearTimeout(this.timer);
    const remaining = fromNow ? Math.max(0, ms) : Math.max(0, this.start + ms - performance.now());
    this.timer = setTimeout(() => {
      this.timedOut = true;
      this.controller.abort();
    }, remaining);
  }

  attach(stats: LoaderStats, timeout?: number, mark?: number, send?: (data: ArrayBuffer) => void) {
    if (this.timer === undefined || this.controller.signal.aborted) return;
    // 前台接管时给予从当前时刻起算的完整超时窗口，避免低优先级后台排队耗光前台超时预算。
    if (timeout && Number.isFinite(timeout)) this.setDeadline(timeout, true);
    this.stats = stats;
    stats.loading.start = this.start;
    if (send && mark && mark > 0 && Number.isFinite(mark)) {
      this.mark = mark;
      this.send = send;
    }
    // hls.js 在 loader.load 返回后才派发 FRAG_LOADING。已到达的块也要等到此后才能交接。
    void Promise.resolve().then(() => this.progress());
  }

  private progress() {
    if (!this.stats || this.controller.signal.aborted) return;
    this.stats.loading.first = this.first;
    this.stats.total = this.total;
    this.stats.loaded = this.loaded;
    if (this.send && this.queued >= this.mark) {
      this.delivered = true;
      this.send(this.drain());
    }
  }

  private drain() {
    // 解码线程会转移 ArrayBuffer 的所有权，只交出本轮字节，不能再访问已交出的块。
    const data = new Uint8Array(this.queued);
    let offset = 0;
    for (const chunk of this.chunks) {
      data.set(chunk, offset);
      offset += chunk.byteLength;
    }
    this.chunks = [];
    this.queued = 0;
    return data.buffer;
  }

  private async download(): Promise<SegmentHit | null> {
    const { signal } = this.controller;
    let tooLarge = false;
    try {
      const response = await fetch(this.url, { signal, mode: 'cors', credentials: 'same-origin', priority: 'low' });
      if (signal.aborted) return null;
      if (response.status !== 200 || !response.body) throw new Error('Missing full segment');
      this.first = performance.now();
      this.total = Number(response.headers.get('content-length')) || 0;
      // 已知超大文件且播放器尚未接管时直接回退，避免后台预取抢占内存。
      if (this.total > SEGMENT_LIMIT && !this.send) {
        tooLarge = true;
        throw new Error('Large segment');
      }
      this.progress();
      const reader = response.body.getReader();
      try {
        while (!signal.aborted) {
          const { done, value } = await reader.read();
          if (done || signal.aborted) break;
          this.loaded += value.byteLength;
          this.queued += value.byteLength;
          if (this.queued > SEGMENT_LIMIT && !this.send) {
            tooLarge = true;
            throw new Error('Large segment');
          }
          this.chunks.push(value);
          this.progress();
        }
      } finally {
        reader.releaseLock();
      }
      if (signal.aborted || !this.loaded || (this.loaded < this.total && !response.headers.get('content-encoding'))) {
        throw new Error('Interrupted segment');
      }
      return {
        url: response.url || this.url, data: this.drain(), bytes: this.loaded,
        transferMs: performance.now() - this.start, firstByteMs: this.first - this.start,
      };
    } catch {
      if (!signal.aborted || this.timedOut) this.onFailure(tooLarge);
      this.controller.abort();
      return null;
    } finally {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.send = undefined;
      this.stats = undefined;
      this.chunks = [];
    }
  }
}
