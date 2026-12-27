import { isHuangguoPlaybackPlaceholder, peekResolvedHuangguoPlaybackUrl } from '../../infrastructure/video/huangguoDramaSource';
import { parsePublicVideoHttpUrl } from '../../infrastructure/video/macCmsClient';

const MAX_BYTES = 24 * 1024;
const MAX_AGE_MS = 8000;
const allowedHeader = /^#EXT-X-(?:(?:VERSION|TARGETDURATION|MEDIA-SEQUENCE):\d{1,10}|INDEPENDENT-SEGMENTS|PLAYLIST-TYPE:VOD)$/;
const dataPrefix = 'data:application/vnd.apple.mpegurl;base64,';

function playlistAddress(raw: string) {
  if (!/^[\x21-\x7e]+\.m3u8$/i.test(raw) || /[?#@\\]/.test(raw)) return;
  const url = parsePublicVideoHttpUrl(raw);
  return url?.href === raw && !url.username && !url.password ? url : undefined;
}

/** 限于短小的单码率、同源普通点播。任何其他格式交回原生播放器完整处理。 */
export function inlineDramaPlaylist(raw: string, source: string): string | undefined {
  const url = playlistAddress(raw);
  if (!url || !source || source.length > MAX_BYTES || typeof btoa !== 'function') return;
  const lines = source.trim().split(/\r?\n/);
  if (lines[0] !== '#EXTM3U' || lines.at(-1) !== '#EXT-X-ENDLIST') return;
  const dir = raw.slice(0, raw.lastIndexOf('/') + 1);
  let count = 0;
  let duration = false;
  let size = source.length;
  for (let n = 1; n < lines.length - 1; n++) {
    const line = lines[n]!;
    if (duration) {
      const path = line.startsWith(url.origin + '/') ? line.slice(url.origin.length) : line;
      if (!/^\/?[\w./-]+\.ts$/i.test(path) || path.includes('//') || /(^|\/)\.{1,2}\//.test(path)) return;
      const absolute = (path.startsWith('/') ? url.origin : dir) + path;
      size += absolute.length - line.length;
      if (++count > 180 || size > MAX_BYTES) return;
      lines[n] = absolute;
      duration = false;
    } else if (/^#EXTINF:\d{1,4}(?:\.\d{1,9})?,$/.test(line)) {
      duration = true;
    } else if (line && !allowedHeader.test(line)) return;
  }
  if (duration || !count || !lines.some(line => /^#EXT-X-TARGETDURATION:[1-9]/.test(line))) return;
  return dataPrefix + btoa(lines.join('\n') + '\n');
}

async function fetchPlaylist(url: string, signal: AbortSignal) {
  const { fetch } = require('expo/fetch') as typeof import('expo/fetch');
  const response = await fetch(url, { signal, credentials: 'omit', redirect: 'error' });
  const size = Number(response.headers.get('content-length'));
  if (response.status !== 200 || response.redirected || response.url !== url ||
      !/^(?:application\/(?:vnd\.apple\.mpegurl|x-mpegurl)|audio\/(?:x-)?mpegurl)(?:;|$)/i.test(response.headers.get('content-type') ?? '') ||
      size > MAX_BYTES || signal.aborted) return;
  const reader = response.body?.getReader();
  if (!reader) return;
  const bytes = new Uint8Array(MAX_BYTES);
  let used = 0;
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) return new TextDecoder().decode(bytes.subarray(0, used));
      if (used + value.byteLength > MAX_BYTES) return;
      bytes.set(value, used);
      used += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

type Job = {
  controller: AbortController;
  start: number;
  uri?: string;
  data?: string;
  pending?: Promise<void>;
};

type OpeningPlayer = { status: string; videoTrack?: unknown; bufferedPosition: number };

/** 安卓只预读小清单。分片和解码仍交给已有的候播位。 */
export class AndroidDramaPlaylists {
  private readonly jobs = new Map<string, Job>();
  private readonly prepared = new WeakSet<OpeningPlayer>();
  private current = '';
  private ahead: readonly string[] = [];
  private enabled = false;
  private paused = true;
  private unsupported = false;
  private slow = false;
  private maxConcurrent = 2;

  constructor(
    private readonly request = fetchPlaylist,
    private readonly resolve?: (url: string, signal: AbortSignal) => Promise<string>,
  ) {}

  reset() {
    this.disable();
    this.unsupported = false;
    this.enabled = false;
    this.slow = false;
    this.maxConcurrent = 2;
    this.current = '';
    this.ahead = [];
  }

  private disable() {
    this.unsupported = true;
    for (const job of this.jobs.values()) job.controller.abort();
    this.jobs.clear();
  }

  pause() {
    this.paused = true;
    for (const [key, job] of this.jobs) {
      if (!job.data) {
        this.jobs.delete(key);
        job.controller.abort();
      }
    }
  }

  mark(player: OpeningPlayer, prepared: boolean) {
    if (prepared) this.prepared.add(player);
    else this.prepared.delete(player);
  }

  /** 首帧前发生错误或一直没收到视频数据时，回到原地址。每次交接最多重试一次。 */
  monitor(player: OpeningPlayer, failed: boolean, onRetry: () => void) {
    if (!this.prepared.has(player)) return;
    const retry = () => {
      if (!this.prepared.delete(player)) return;
      this.disable();
      onRetry();
    };
    if (failed) return retry();
    const timer = setTimeout(() => {
      if (player.status !== 'readyToPlay' && !player.videoTrack && !(player.bufferedPosition > 0)) retry();
    }, 1300);
    return () => clearTimeout(timer);
  }

  opening(current: string, urls: readonly string[], preview = true) {
    if (isHuangguoPlaybackPlaceholder(current)) current = peekResolvedHuangguoPlaybackUrl(current) ?? '';
    if (!playlistAddress(current)) return;
    this.slow = preview;
    this.enabled = true;
    this.update(current, urls.slice(0, preview ? 2 : 4), true, 'opening');
  }

  preparing(key: string): Pick<Job, 'data' | 'pending' | 'uri'> | undefined {
    const job = this.jobs.get(key);
    return job && Date.now() - job.start < MAX_AGE_MS ? job : undefined;
  }

  delayed() {
    this.enabled = true;
    this.fill();
  }

  update(current: string, urls: readonly string[], run: boolean, phase: 'opening' | 'playing' | 'sliding' = 'playing') {
    this.current = current;
    // 仅当实测高延迟又在连续切集时，允许多读一份小清单。视频仍只交给两个候播位。
    const limit = phase === 'sliding' && this.maxConcurrent === 3 ? 5 : 4;
    const targets = urls.slice(0, limit);
    this.ahead = phase === 'opening' ? targets : targets.slice(2).filter(url => url !== urls[0] && url !== urls[1]);
    this.paused = !run;
    for (const [url, job] of this.jobs) {
      if (!targets.includes(url)) {
        this.jobs.delete(url);
        job.controller.abort();
      }
    }
    this.fill();
  }

  /** 未完成或过期就沿用原地址，不能让用户的当前操作等待预读。 */
  take(url: string, uri = url) {
    const job = this.jobs.get(url);
    if (!job) return;
    this.jobs.delete(url);
    if (!job.data) job.controller.abort();
    if (this.ahead.includes(url)) this.ahead = this.ahead.filter(other => other !== url);
    this.fill();
    return job.uri === uri && Date.now() - job.start < MAX_AGE_MS ? job.data : undefined;
  }

  private fill() {
    if (this.paused || !this.enabled || this.unsupported || !this.ahead.length) return;
    const current = playlistAddress(this.current);
    if (!current) return;
    let busy = [...this.jobs.values()].filter(job => !job.data).length;
    for (const url of this.slow ? this.ahead : this.ahead.slice(0, 1)) {
      if (busy >= this.maxConcurrent) break;
      if (this.jobs.has(url)) continue;
      if (!url || url === this.current) return;
      if (!(this.resolve && isHuangguoPlaybackPlaceholder(url)) && playlistAddress(url)?.origin !== current.origin) return;
      busy++;
      const job: Job = { controller: new AbortController(), start: Date.now() };
      this.jobs.set(url, job);
      job.pending = this.prepare(url, job, current.origin);
    }
  }

  private async prepare(url: string, job: Job, origin: string) {
    const timer = setTimeout(() => job.controller.abort(), 1200);
    try {
      const { signal } = job.controller;
      const uri = this.resolve && isHuangguoPlaybackPlaceholder(url) ? await this.resolve(url, signal) : url;
      if (signal.aborted || playlistAddress(uri)?.origin !== origin) return;
      job.uri = uri;
      const text = await this.request(uri, signal);
      if (text && !signal.aborted) job.data = inlineDramaPlaylist(uri, text);
    } catch {
      // 网络异常、无法解析或原生运行环境不支持时都走原地址。
    } finally {
      job.pending = undefined;
      clearTimeout(timer);
      job.controller.abort();
      if (this.jobs.get(url) === job) {
        if (!job.data) this.disable();
        else {
          const elapsed = Date.now() - job.start;
          if (elapsed >= 200) this.slow = true;
          // 地址解析和清单合计耗时已接近两次滑动，允许再并行一份。
          if (elapsed >= 500) this.maxConcurrent = 3;
          this.fill();
        }
      }
    }
  }
}
