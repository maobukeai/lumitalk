import { describe, expect, it } from 'vitest';
import { updateNativePlaybackStatus as advance, type NativePlaybackStatus } from '../../src/components/video/nativePlaybackStatus';

const ready: NativePlaybackStatus = { status: 'readyToPlay', seeking: false };

describe('Android 在线点播的跳转与卡顿', () => {
  it('主动跳转的 loading 保持跳转标记，恢复后下一次自然卡顿不会继承', () => {
    const seek = advance(ready, 'seek');
    const waiting = advance(seek, 'loading');
    expect(waiting).toEqual({ status: 'loading', seeking: true });
    expect(advance(waiting, 'buffered')).toBe(waiting);
    const playing = advance(waiting, 'readyToPlay');
    expect(playing).toEqual(ready);
    expect(advance(playing, 'loading')).toEqual({ status: 'loading', seeking: false });
  });

  it('正在卡顿时重新拖动及连续跳转，仍按主动定位处理', () => {
    const stalled = advance(ready, 'loading');
    const moved = advance(stalled, 'seek');
    expect(moved).toEqual({ status: 'loading', seeking: true });
    expect(advance(advance(moved, 'seek'), 'loading')).toBe(moved);
    expect(advance(moved, 'readyToPlay')).toEqual(ready);
  });

  it('已缓存区间内跳转没有状态事件时，就绪的进度采样也能清掉标记', () => {
    const seek = advance(ready, 'seek');
    expect(advance(seek, 'buffered')).toEqual(ready);
    expect(advance(seek, 'error')).toEqual({ status: 'error', seeking: false });
    expect(advance(seek, 'idle')).toEqual({ status: 'idle', seeking: false });
  });
});
