import { afterEach, describe, expect, it, vi } from 'vitest';
import { NativeVideoProgress } from '../../src/components/video/nativeVideoProgress';
import { getVideoWatchRecord, saveVideoWatchRecord } from '../../src/infrastructure/video/videoWatchHistory';

afterEach(() => vi.unstubAllGlobals());

describe('原生点播进度', () => {
  it('有续播历史时，准备、首帧前退出和定位途中均不能覆盖旧记录', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    });
    const save = (positionSec: number, durationSec: number) => saveVideoWatchRecord({
      sourceId: 's', videoId: 'v', title: '样例', posterUrl: null, rating: 'general',
      lineId: '1', episodeId: 'e', episodeIndex: 0, episodeTitle: '首集',
      positionSec, durationSec,
    });
    save(600, 1800);
    const progress = new NativeVideoProgress();
    const sample = (position: number, duration: number, playing: boolean, rendered: boolean) => {
      if (progress.acceptSample(position, playing, rendered)) save(position, duration);
    };
    sample(0, 0, false, false);
    sample(1, 0, true, true);
    progress.begin(600);
    sample(600, 1800, false, true);
    sample(600, 1800, true, false);
    sample(1, 1800, true, true);
    expect(progress.canSave).toBe(false);
    expect(progress.canFinish(true)).toBe(false);
    expect(getVideoWatchRecord('s', 'v')).toMatchObject({ positionSec: 600, durationSec: 1800 });
    sample(601, 1800, true, true);
    expect(progress.canSave).toBe(true);
    expect(progress.canFinish(true)).toBe(true);
    sample(0, 0, false, false);
    expect(getVideoWatchRecord('s', 'v')).toMatchObject({ positionSec: 601, durationSec: 1800 });
  });

  it('首次定位允许原生 0.5 秒误差，之后可主动向前拖动', () => {
    const progress = new NativeVideoProgress();
    progress.begin(60);
    expect(progress.acceptSample(59.49, true, true)).toBe(false);
    expect(progress.acceptSample(59.5, true, true)).toBe(true);
    expect(progress.acceptSample(5, true, true)).toBe(true);
    expect(progress.acceptSample(Number.NaN, true, true)).toBe(false);
  });

  it('主动回到开头可立即保存，切集和重试各自重新等待首帧', () => {
    const previous = new NativeVideoProgress();
    previous.begin(600);
    previous.userSeek();
    expect(previous.canSave).toBe(true);
    expect(previous.acceptSample(1, true, true)).toBe(true);
    const next = new NativeVideoProgress();
    expect(next.canFinish(true)).toBe(false);
    next.begin(0);
    expect(next.canFinish(false)).toBe(false);
    expect(next.canFinish(true)).toBe(true);
    expect(next.acceptSample(0, true, true)).toBe(false);
    expect(next.acceptSample(1, true, false)).toBe(false);
    expect(next.canSave).toBe(false);
    expect(next.acceptSample(1, true, true)).toBe(true);
  });
});
