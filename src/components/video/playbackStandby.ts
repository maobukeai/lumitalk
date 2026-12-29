/** 只有一个候播位。切集时把所有权交给当前播放组件，旧 effect 不再释放这个实例。 */
export class PlaybackStandby<T extends { release(): void; status: string }> {
  private pending: { url: string; player: T } | null = null;

  isReady(url: string): boolean {
    return this.pending?.url === url && this.pending.player.status === 'readyToPlay';
  }

  prepare(url: string, create: () => T): () => void {
    this.discard();
    const entry = { url, player: create() };
    this.pending = entry;
    return () => {
      if (this.pending === entry) this.discard();
    };
  }

  take(url: string): T | null {
    const entry = this.pending;
    if (!entry) return null;
    if (entry.url !== url || entry.player.status === 'error') {
      this.discard();
      return null;
    }
    this.pending = null;
    return entry.player;
  }

  private discard() {
    const previous = this.pending;
    this.pending = null;
    previous?.player.release();
  }
}

/** 按实际可看的秒数判断，让首帧、拖动和弱网恢复优先使用带宽。 */
export function hasPlaybackHeadroom(
  position: number, buffered: number, duration: number, rate: number, started: boolean, shortDrama = false,
): boolean {
  if (!Number.isFinite(position) || position < 0 || (!shortDrama && position === 0) ||
      !Number.isFinite(buffered) || buffered < position) return false;
  if (duration > 0 && buffered >= duration - 0.5) return true;
  const ahead = (buffered - position) / Math.max(1, rate);
  // 短剧首帧回调时播放时钟可能仍为零。保留起停差值，避免在阈值附近反复取消。
  if (shortDrama) return ahead >= (started ? 1.5 : 3);
  // 普通影视先给当前集攒够 15 秒实际观看时间，余量跌到 6 秒以内就让出带宽。
  return ahead >= (started ? 6 : 15);
}

/** 冷开只在一整段已落入缓冲，且本段的下载速度至少是播放速度四倍时提早准备邻集。 */
export function isFastOpeningSegment(duration: number, rate: number, elapsedMs: number): boolean {
  return Number.isFinite(duration) && duration >= 1.5 && Number.isFinite(rate) && rate > 0 &&
    elapsedMs > 0 && elapsedMs <= Math.min(650, duration * 250 / Math.max(1, rate));
}

/** 仅使用覆盖当前播放点的连续区间，不能跨越拖动后的空档。 */
export function hasWebPlaybackHeadroom(
  video: Pick<HTMLVideoElement, 'buffered' | 'currentTime' | 'duration' | 'playbackRate' | 'paused' | 'readyState' | 'HAVE_FUTURE_DATA'>,
  started: boolean, shortDrama: boolean, openingReady: boolean,
): boolean {
  const { buffered, currentTime } = video;
  // HLS 首帧已在播放时，首片的时间戳仍可能比播放时钟晚两三帧。
  // 仅对已缓冲且加载足够快的片头容许很小的起点偏移，计算余量时扣掉这段时间。
  const continuing = shortDrama && openingReady && currentTime >= 0 && currentTime < 0.5 &&
    !video.paused && video.readyState >= video.HAVE_FUTURE_DATA;
  for (let i = 0; i < buffered.length; i++) {
    const start = buffered.start(i);
    if (start > currentTime && !(continuing && i === 0 && start <= 0.125)) return false;
    const end = buffered.end(i);
    if (end < currentTime) continue;
    return hasPlaybackHeadroom(Math.max(start, currentTime), end, video.duration, video.playbackRate,
      started || continuing, shortDrama);
  }
  return false;
}
