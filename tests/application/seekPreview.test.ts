import { describe, expect, it } from 'vitest';
import { formatVideoTime, seekReadout } from '../../src/components/video/seekPreview';

describe('边缘进度提示', () => {
  it('目标时间、总时长和变化量与同一位置对应', () => {
    const readout = seekReadout({ targetSec: 94, durationSec: 3574, deltaSec: 36 });
    expect(readout).toMatchObject({ time: '01:34', duration: '59:34', label: '+36s', direction: 1 });
    expect(readout.origin).toBeCloseTo(58 / 3574);
    expect(readout.progress).toBeCloseTo(94 / 3574);
    expect(seekReadout({ targetSec: 100, durationSec: 400, deltaSec: -80 }).label).toBe('−01:20');
  });

  it('指示点保留小数，偏移量与起止时间的整秒读数一致', () => {
    const next = seekReadout({ targetSec: 25.65, durationSec: 140, deltaSec: 25.65 });
    expect(next).toMatchObject({ time: '00:25', label: '+25s', origin: 0 });
    expect(next.progress).toBeCloseTo(25.65 / 140);
    expect(seekReadout({ targetSec: 7.9, durationSec: 140, deltaSec: -0.2 }).label).toBe('−1s');
    expect(seekReadout({ targetSec: 66, durationSec: 60, deltaSec: 65 }).origin).toBeCloseTo(1 / 60);
  });

  it('支持超过一小时的影片和拖到头尾的情况', () => {
    expect(formatVideoTime(3700.9)).toBe('1:01:40');
    expect(formatVideoTime(-1)).toBe('00:00');
    expect(seekReadout({ targetSec: 66, durationSec: 60, deltaSec: 65 }).progress).toBe(1);
    expect(seekReadout({ targetSec: 0, durationSec: 30, deltaSec: 0 }).label).toBe('0s');
    expect(seekReadout({ targetSec: NaN, durationSec: Infinity, deltaSec: NaN }))
      .toMatchObject({ progress: 0, origin: 0, direction: 0, time: '00:00', duration: '00:00' });
  });

  it('上滑时保持预览，松手取消后回到原位置', () => {
    const value = { targetSec: 14, durationSec: 120, deltaSec: -26, cancelled: true };
    expect(seekReadout(value)).toMatchObject({ time: '00:14', label: '松手取消' });
    expect(seekReadout(value, true)).toMatchObject({ time: '00:40', label: '已取消', progress: 40 / 120 });
  });
});
