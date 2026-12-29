import { buildNativeSeekTolerance } from './videoPlaybackTuning';

const toleranceBefore = buildNativeSeekTolerance().toleranceBefore ?? 0;

/** 每次播放尝试独立维护。设置 currentTime 后仍可能收到定位前排队的采样。 */
export class NativeVideoProgress {
  private target: number | undefined;
  private confirmed = false;

  begin(target: number) {
    this.target = target;
  }

  /** 只有播放器接受了用户的主动拖动后才能调用，允许明确回到零秒。 */
  userSeek() {
    this.confirmed = true;
  }

  get canSave() {
    return this.confirmed;
  }

  canFinish(rendered: boolean) {
    // 从头开始的超短片可能来不及上报第一次采样，续播则必须先确认定位。
    return this.confirmed || (this.target === 0 && rendered);
  }

  acceptSample(position: number, playing: boolean, rendered: boolean) {
    if (!Number.isFinite(position) || position <= 0) return false;
    if (this.confirmed) return true;
    if (this.target === undefined || !playing || !rendered || position < this.target - toleranceBefore) return false;
    this.confirmed = true;
    return true;
  }
}
