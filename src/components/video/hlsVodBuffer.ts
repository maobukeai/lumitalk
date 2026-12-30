import type { Fragment, FragmentLoaderContext, HlsConfig, LevelDetails } from 'hls.js';
import { hasWarmHlsSegment, videoPrefetchConnection } from './videoPlaybackTuning';
import { HlsSegmentTransfer } from './hlsSegmentTransfer';

const BUFFER_SECONDS = 120;
const BUFFER_BYTES = 96 * 1024 * 1024;
const TRANSFER_SHARE = 0.45;

/** 只跟随 hls.js 实际选中的点播分片。播放顺序、解密、解封装和重试仍由播放器负责。 */
export class HlsVodBuffer {
  private readonly pending = new Map<Fragment, HlsSegmentTransfer>();
  private previousTarget = 0;
  private quotaLimit = Infinity;
  private retryAfter = 0;
  private conserveUntil = 0;
  private lastTransferRatio = 0;
  private openingTimer?: ReturnType<typeof setTimeout>;
  private rate = 1;

  constructor(private readonly config: HlsConfig) {}

  setRate(rate: number) {
    this.rate = Math.max(1, Math.min(4, Number.isFinite(rate) ? rate : 1));
    if (!this.previousTarget) return; // 还未确认是点播清单。
    this.tune();
  }

  private tune() {
    // 保留 hls.js 在 SourceBuffer 满时自行压低的上限，不能在长按倍速时把它重置。
    if (this.config.maxMaxBufferLength < this.previousTarget) {
      this.quotaLimit = Math.min(this.quotaLimit, this.config.maxMaxBufferLength);
    }
    this.previousTarget = Math.min(this.quotaLimit, Math.ceil(BUFFER_SECONDS * this.rate));
    this.config.maxMaxBufferLength = this.previousTarget;
    this.config.maxBufferSize = BUFFER_BYTES;
    this.config.abrBandWidthFactor = 0.95 / this.rate;
    this.config.abrBandWidthUpFactor = 0.7 / this.rate;
  }

  onLoaded(frag: Fragment) {
    if (!this.previousTarget || frag.type !== 'main' || typeof frag.sn !== 'number' || !frag.duration) return;
    const { first, end } = frag.stats.loading;
    // 比较纯传输耗时和可播放时长。切换倍速后用同一份测量重新估算。
    this.lastTransferRatio = first ? (end - first) / (frag.duration * 1000) : 0;
    if (this.lastTransferRatio * this.rate > TRANSFER_SHARE) this.conserveUntil = Date.now() + 10_000;
  }

  onLoading(frag: Fragment, details: LevelDetails | undefined, estimateBitrate = true) {
    if (frag.type !== 'main' || typeof frag.sn !== 'number') return;
    clearTimeout(this.openingTimer);
    if (!details || details.live || details.partList?.length || details.iframesOnly) {
      this.clear();
      return;
    }
    const first = !this.previousTarget;
    if (first) {
      // 只有缺少码率的单档清单需要估算，避免实测值改变多档清单的画质标识。
      this.config.abrMaxWithRealBitrate = estimateBitrate;
      this.tune();
    }
    const connection = videoPrefetchConnection();
    if (connection === 'limited' || frag.byteRange.length || frag.bitrateTest ||
        (typeof document !== 'undefined' && document.hidden && !document.pictureInPictureElement)) {
      this.clear();
      return;
    }

    // 传输较慢也保留一个紧邻请求，覆盖网络往返的空档，避免每片从零开始等响应。
    const index = frag.sn - details.startSN;
    const limit = first || connection === 'slow' || this.lastTransferRatio * this.rate > TRANSFER_SHARE ||
      Date.now() < this.conserveUntil;
    const count = limit ? 1 : this.rate > 1 ? 3 : 2;
    // 收窄并发时让同一播放方向的请求自然收尾，不能丢掉已下载的片段再重取。
    const next: readonly Fragment[] = details.fragments.slice(index + 1, index + 4);
    const nextSet = new Set<Fragment>(next);
    for (const [segment, request] of this.pending) {
      if (!nextSet.has(segment)) {
        this.pending.delete(segment);
        request.controller.abort();
      }
    }
    if (Date.now() < this.retryAfter || details.fragments[index] !== frag) return;
    // 高倍速冷开时给首片短暂独占带宽，避免刚解出第一批帧就追上下载。
    // 等待不超过首片可看时间的一半。已命中缓存的首片不用等，快源先进入下一片会清除计时器。
    if (first && this.rate > 1 && frag.loader && frag.stats.loading.start && next[0]) {
      const second = next[0];
      this.openingTimer = setTimeout(() => this.prepare(second), Math.min(320, 500 * frag.duration / this.rate));
      return;
    }
    for (const segment of next.slice(0, count)) this.prepare(segment);
  }

  private prepare(segment: Fragment) {
    if (segment.gap || segment.byteRange.length || segment.loader || this.pending.has(segment)) return;
    const url = segment.url;
    if (!/^https?:\/\//i.test(url) || hasWarmHlsSegment(url)) return;
    this.pending.set(segment, new HlsSegmentTransfer(url, (tooLarge) => {
      this.retryAfter = tooLarge ? Infinity : Math.max(this.retryAfter, Date.now() + 30_000);
    }));
  }

  /** 前台取走在途请求的所有权，后续调度不能再取消它，也不保留第二份数据。 */
  take(context: FragmentLoaderContext) {
    if (context.part || context.rangeStart || context.rangeEnd) return;
    const request = this.pending.get(context.frag);
    if (!request || request.url !== context.url) return;
    this.pending.delete(context.frag);
    return request;
  }

  /** 网络刚发生错误/抖动时立即中止全部后台预取并冷静退避，把全部连接让给主播放流。 */
  backoff(ms = 30_000) {
    this.retryAfter = Math.max(this.retryAfter, Date.now() + Math.max(0, ms));
    this.clear();
  }

  clear() {
    clearTimeout(this.openingTimer);
    for (const request of this.pending.values()) request.controller.abort();
    this.pending.clear();
  }
}
