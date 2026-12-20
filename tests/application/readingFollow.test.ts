import { describe, expect, it } from 'vitest';
import { paragraphScrollTarget } from '../../src/domain/readingFollow';

describe('朗读跟随', () => {
  const window = { top: 80, height: 740 };
  it('可见时保持位置，只有被播放器遮挡、超出屏幕或手动定位时才移动', () => {
    const p = { top: 450, height: 140 };
    expect(paragraphScrollTarget(window, p, 300, 640)).toBeNull();
    expect(paragraphScrollTarget(window, p, 300, 540)).toBe(571);
    expect(paragraphScrollTarget(window, p, 300, 640, true)).toBe(551);
    expect(paragraphScrollTarget(window, {top: -320, height: 45}, 300)).toBe(0);
  });
  it('超长段落优先保留开头，避免重复定位，忽略失效的布局', () => {
    expect(paragraphScrollTarget(window, { top: 540, height: 1300 }, 30, 550)).toBe(478);
    expect(paragraphScrollTarget(window, { top: 92, height: 1300 }, 478, 550)).toBeNull();
    expect(paragraphScrollTarget(window, { top: 540, height: 0 }, 490, 550)).toBeNull();
    expect(paragraphScrollTarget(window, { top: 540, height: 180 }, 490, 100)).toBeNull();
    expect(paragraphScrollTarget(window, { top: NaN, height: 180 }, 490, 550)).toBeNull();
  });
});
