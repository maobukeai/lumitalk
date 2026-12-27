import { describe, expect, it } from 'vitest';
import { smoothLaunchTrack } from '../../src/components/launch/launchCurve';
import {
  LAUNCH_FADE_MS,
  LAUNCH_HOLD_MS,
  LAUNCH_MARK_SIZE,
  LAUNCH_MOTION_MS,
  LAUNCH_TIMEOUT_MS,
  launchGeometry,
  launchWaitMs,
} from '../../src/components/launch/launchTiming';

describe('晴语开屏', () => {
  const visible = LAUNCH_MOTION_MS + LAUNCH_HOLD_MS;

  it('页面提前完成时只补足本次动效的剩余时间', () => {
    expect(launchWaitMs(250, true, false, false)).toBe(visible - 250);
    expect(launchWaitMs(visible + 60, true, false, false)).toBe(0);
    expect(visible + LAUNCH_FADE_MS).toBeLessThanOrEqual(920);
    expect(LAUNCH_MOTION_MS).toBeGreaterThanOrEqual(600);
  });

  it('慢启动的等待有固定上限，准备好后无需再播一遍', () => {
    expect(launchWaitMs(1700, false, false, false)).toBe(LAUNCH_TIMEOUT_MS - 1700);
    expect(launchWaitMs(1750, true, false, false)).toBe(0);
    expect(launchWaitMs(LAUNCH_TIMEOUT_MS + 100, false, false, false)).toBe(0);
  });

  it('初始化失败直接让出错误提示', () => {
    expect(launchWaitMs(10, false, true, false)).toBe(0);
    expect(launchWaitMs(10, false, true, true)).toBe(0);
  });

  it('减少动态效果时不为播放动画额外等待，加载也有超时保护', () => {
    expect(launchWaitMs(0, true, false, true)).toBe(0);
    expect(launchWaitMs(50, false, false, true)).toBe(LAUNCH_TIMEOUT_MS - 50);
    expect(launchWaitMs(LAUNCH_TIMEOUT_MS, false, false, true)).toBe(0);
  });

  it('转折点保留原位置，相邻帧连续且没有额外的反弹', () => {
    const { times, track } = smoothLaunchTrack([0, 0.2, 0.6, 1], {
      y: [0, 6, -54, -52],
      opacity: [0, 0.1, 1, 1],
    });
    expect(times.length).toBeGreaterThanOrEqual(40);
    expect(track.y).toHaveLength(times.length);
    expect(track.opacity).toHaveLength(times.length);
    expect(Math.min(...track.y!)).toBe(-54);
    expect(Math.max(...track.y!)).toBe(6);
    expect(track.opacity!.every(value => value >= 0 && value <= 1)).toBe(true);
    for (let i = 1; i < times.length; i++) {
      expect(times[i]!).toBeGreaterThan(times[i - 1]!);
      expect(track.opacity![i]!).toBeGreaterThanOrEqual(track.opacity![i - 1]!);
    }
  });

  it('眨眼闭合时保持短暂停顿，开合都由慢到快再减速', () => {
    const { times, track } = smoothLaunchTrack([0.04, 0.14, 0.19, 0.3], {
      scaleY: [1, 0.14, 0.14, 1],
    });
    const scale = track.scaleY!;
    expect(scale[0]).toBe(1);
    expect(scale[scale.length - 1]).toBe(1);
    expect(scale[0]! - scale[1]!).toBeLessThan(scale[1]! - scale[2]!);
    times.forEach((t, i) => {
      if (t >= 0.14 && t <= 0.19) expect(scale[i]).toBeCloseTo(0.14);
    });
  });

  it('正常屏幕从系统开屏图的实际可见尺寸开始', () => {
    expect(launchGeometry(400, 852).size).toBeCloseTo(122.275);
    expect(launchGeometry(1280, 820).size).toBe(LAUNCH_MARK_SIZE);
  });

  it.each([[320, 568], [360, 791], [844, 390], [576, 240], [320, 200], [1024, 768]])(
    '%i × %i 的图标和双行字标都留在屏内',
    (width, height) => {
      const { size, lift } = launchGeometry(width, height);
      const center = height / 2 - lift;
      expect(center - size / 2 - 10).toBeGreaterThan(0);
      expect(center + size * 1.2).toBeLessThan(height);
      expect(size * 1.8).toBeLessThan(width);
    },
  );
});
