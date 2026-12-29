import { describe, expect, it } from 'vitest';
import { detailOutput, overDetailBudget } from '../../src/components/video/detailBudget';

describe('画质增强的输出尺寸与播放保护', () => {
  it('横屏按实际容器、竖屏按物理像素等比计算', () => {
    expect(detailOutput(640, 360, 1280, 900, 1, 'contain')).toEqual({ width: 1280, height: 720 });
    expect(detailOutput(360, 640, 360, 800, 2, 'contain')).toEqual({ width: 720, height: 1280 });
    expect(detailOutput(360, 640, 360, 800, 2, 'cover')).toEqual({ width: 900, height: 1600 });
  });
  it('避免在未就绪、接近原尺寸、缩小、超高清片源时启动', () => {
    for (const width of [0, -1, NaN, Infinity, 600, 680]) {
      expect(detailOutput(640, 360, width, 720, 1, 'contain')).toBeUndefined();
    }
    expect(detailOutput(3840, 2160, 3840, 2160, 2, 'contain')).toBeUndefined();
  });
  it('大屏限制到 2.5 倍或 1440p 像素预算', () => {
    expect(detailOutput(360, 640, 1080, 1920, 3, 'contain')).toEqual({ width: 900, height: 1600 });
    expect(detailOutput(1920, 1080, 3840, 2160, 2, 'cover')).toEqual({ width: 2560, height: 1440 });
  });
  it('偶发波动可容忍，持续绘制慢、回调跟不上或视频丢帧时退回原画', () => {
    expect(overDetailBudget(60, 2, 6, 2)).toBe(false);
    expect(overDetailBudget(5, 3, 0, 0)).toBe(true);
    expect(overDetailBudget(40, 0, 5, 0)).toBe(true);
    expect(overDetailBudget(19, 0, 0, 1)).toBe(false);
    expect(overDetailBudget(20, 0, 0, 2)).toBe(true);
    expect(overDetailBudget(60, 0, 0, 3)).toBe(true);
  });
});
