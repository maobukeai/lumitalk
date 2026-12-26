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
  position: number, buffered: number, duration: number, rate: number, started: boolean,
): boolean {
  if (position <= 0 || !Number.isFinite(buffered) || buffered < position) return false;
  if (duration > 0 && buffered >= duration - 0.5) return true;
  const ahead = (buffered - position) / Math.max(1, rate);
  return ahead >= (started ? 2 : 6);
}
