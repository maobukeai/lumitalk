import { describe, expect, it } from 'vitest';
import {
  buildSeekRulerWindow,
  computeSeekRulerEdgeOpacity,
  formatVideoTime,
  resolveSeekBridgeGeometry,
  resolveSeekIslandWidth,
  resolveSeekRulerWidth,
  resolveSeekSemanticPalette,
  seekReadout,
} from '../../src/components/video/seekPreview';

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

  it('方案 A 三段式增量荧光桥精准区分快进与快退位移区间', () => {
    // 快进：origin=0.25 -> progress=0.60
    const fwd = resolveSeekBridgeGeometry(0.25, 0.6);
    expect(fwd.baseRatio).toBeCloseTo(0.25);
    expect(fwd.bridgeStart).toBeCloseTo(0.25);
    expect(fwd.bridgeWidth).toBeCloseTo(0.35);

    // 快退：origin=0.70 -> progress=0.40
    const rew = resolveSeekBridgeGeometry(0.7, 0.4);
    expect(rew.baseRatio).toBeCloseTo(0.4);
    expect(rew.bridgeStart).toBeCloseTo(0.4);
    expect(rew.bridgeWidth).toBeCloseTo(0.3);

    // readout 直接同步包含 bridge 几何信息
    const ro = seekReadout({ targetSec: 358, durationSec: 396, deltaSec: 18 });
    expect(ro.bridgeStart).toBeCloseTo(340 / 396);
    expect(ro.bridgeWidth).toBeCloseTo(18 / 396);
  });

  it('方案 A 语义色板区分影视快进、短剧快进、快退琥珀与取消珊瑚红', () => {
    const cinemaFwd = resolveSeekSemanticPalette({ drama: false, direction: 1 });
    const dramaFwd = resolveSeekSemanticPalette({ drama: true, direction: 1 });
    const rewind = resolveSeekSemanticPalette({ drama: false, direction: -1 });
    const cancelled = resolveSeekSemanticPalette({ drama: false, direction: 1, cancelled: true });

    expect(cinemaFwd.fill).toBe('#2ED497');
    expect(dramaFwd.fill).toBe('#FF7148');
    expect(rewind.fill).toBe('#F0A83A');
    expect(cancelled.fill).toBe('#FF6B63');
  });

  it('方案 A 灵动浮岛宽度在极窄屏、OPPO 360dp 与宽屏下自适应不溢出', () => {
    expect(resolveSeekIslandWidth(240)).toBe(220);
    expect(resolveSeekIslandWidth(360)).toBe(284);
    expect(resolveSeekIslandWidth(900)).toBe(312);
    expect(resolveSeekIslandWidth(0)).toBe(260);
  });

  it('B1 光学游标尺虚拟窗口恒定 O(1) 刻度数，精确同步起点白点、越界方向提示与边缘羽化', () => {
    // 3 小时超长电影也只渲染可视窗口内少量刻度
    const longMovie = buildSeekRulerWindow({
      targetSec: 3600,
      originSec: 3585,
      durationSec: 10800,
      widthPx: 240,
    });
    expect(longMovie.ticks.length).toBeGreaterThan(20);
    expect(longMovie.ticks.length).toBeLessThan(36);
    expect(longMovie.originVisible).toBe(true);
    expect(longMovie.originEdgeHint).toBeNull();
    // target=3600 在中心 120px，origin=3585 在左侧 15*4 = 60px 处 -> left=60px，光丝宽 60px
    expect(longMovie.originLeftPx).toBeCloseTo(60);
    expect(longMovie.spanLeftPx).toBeCloseTo(60);
    expect(longMovie.spanWidthPx).toBeCloseTo(60);

    // 主刻度（10s 倍数）识别准确且中心刻度聚焦加亮
    const centerTick = longMovie.ticks.find((t) => t.sec === 3600);
    expect(centerTick).toMatchObject({ isMajor: true, focusBoost: 1, edgeOpacity: 1 });

    // 大跨度快进超过视野范围时，起点白点滑出并在左侧点亮回归方向提示
    const farForward = buildSeekRulerWindow({
      targetSec: 280,
      originSec: 120,
      durationSec: 396,
      widthPx: 236,
    });
    expect(farForward.originVisible).toBe(false);
    expect(farForward.originEdgeHint).toBe('left');
    expect(farForward.spanLeftPx).toBe(0);
    expect(farForward.spanWidthPx).toBeCloseTo(118);

    // 大跨度快退时，右侧点亮回归提示
    const farRewind = buildSeekRulerWindow({
      targetSec: 40,
      originSec: 220,
      durationSec: 396,
      widthPx: 236,
    });
    expect(farRewind.originVisible).toBe(false);
    expect(farRewind.originEdgeHint).toBe('right');
    expect(farRewind.spanLeftPx).toBeCloseTo(118);
    expect(farRewind.spanWidthPx).toBeCloseTo(118);

    // 边缘羽化透明度单调平滑递减至 0
    expect(computeSeekRulerEdgeOpacity(0, 120)).toBe(1);
    expect(computeSeekRulerEdgeOpacity(60, 120)).toBe(1);
    expect(computeSeekRulerEdgeOpacity(100, 120)).toBeGreaterThan(0);
    expect(computeSeekRulerEdgeOpacity(100, 120)).toBeLessThan(0.7);
    expect(computeSeekRulerEdgeOpacity(120, 120)).toBe(0);

    // 标尺宽度响应式适配
    expect(resolveSeekRulerWidth(220)).toBe(184);
    expect(resolveSeekRulerWidth(360)).toBe(238);
    expect(resolveSeekRulerWidth(864)).toBe(268);
  });
});
