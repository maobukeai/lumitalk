import { describe, expect, it } from 'vitest';
import {
  comicDragAxis,
  comicScrollDistance,
  comicSwipeStep,
} from '../../src/components/reader/comicPageGesture';
import { isPlayerTap } from '../../src/components/video/videoGestureEngine';
import { hasPlaybackTimeline, LONG_PRESS_BOOST_DELAY_MS } from '../../src/components/video/videoPlaybackTuning';
import {
  isCompactDramaLandscape,
  resolveDramaStageLayout,
} from '../../src/components/video/shortDramaPlayerLogic';

describe('手机播放器的手势和播放状态', () => {
  it('安卓本地文件加载前的结束通知不能跳集，有实际内容后仍能连播', () => {
    for (const length of [0, -1, NaN, Infinity]) {
      expect(hasPlaybackTimeline(false, false, length)).toBe(false);
    }
    expect(hasPlaybackTimeline(true, false, 0)).toBe(true);
    expect(hasPlaybackTimeline(false, true, 0)).toBe(true);
    expect(hasPlaybackTimeline(false, false, 96)).toBe(true);
  });

  it('长按到倍速阈值时，松手不会再补发轻点，包括暂停时或长按计时器延后时', () => {
    const delay = LONG_PRESS_BOOST_DELAY_MS;
    expect(isPlayerTap(0, 0, delay - 1, delay)).toBe(true);
    expect(isPlayerTap(0, 0, delay, delay)).toBe(false);
    expect(isPlayerTap(1, 2, delay + 600, delay)).toBe(false);
    expect(isPlayerTap(0, 0, 330, 320)).toBe(false);
  });

  it('容忍正常手抖，水平或垂直拖动都不唤起工具栏', () => {
    expect(isPlayerTap(3, -6, 85, 260)).toBe(true);
    expect(isPlayerTap(11, -2, 66, 260)).toBe(false);
    expect(isPlayerTap(0, -11, 98, 260)).toBe(false);
    expect(isPlayerTap(NaN, 0, 22, 260)).toBe(false);
  });

  it.each([[568, 320], [667, 375], [844, 390], [932, 430]])(
    '短剧在 %i × %i 上直接展开横屏布局，不叠加竖排操作栏或二次旋转',
    (windowWidth, windowHeight) => {
      const landscapeMode = isCompactDramaLandscape(windowWidth, windowHeight);
      expect(landscapeMode).toBe(true);
      expect(resolveDramaStageLayout({ windowWidth, windowHeight, landscapeMode })).toEqual({
        stageWidth: windowWidth, stageHeight: windowHeight, rotateCanvas: false, isDesktopFrame: false,
      });
    },
  );

  it('竖屏、普通桌面和未测量的窗口保持原布局', () => {
    expect(isCompactDramaLandscape(390, 844)).toBe(false);
    expect(isCompactDramaLandscape(1280, 760)).toBe(false);
    expect(isCompactDramaLandscape(390, 0)).toBe(false);
    expect(isCompactDramaLandscape(Infinity, 375)).toBe(false);
  });
});

describe('手机漫画阅读', () => {
  const first = { x: 186, y: 231, at: 1000 };
  const drag = (dx: number, dy: number, duration = 250) =>
    ({ x: first.x + dx, y: first.y + dy, at: first.at + duration });

  it('横向滑动按阅读方向翻页，横屏下也只翻一页', () => {
    for (const width of [320, 390, 844]) {
      expect(comicSwipeStep(first, drag(-90, 4), width, 'ltr')).toBe(1);
      expect(comicSwipeStep(first, drag(-90, 4), width, 'rtl')).toBe(-1);
      expect(comicSwipeStep(first, drag(130, 1), width, 'ltr')).toBe(-1);
      expect(comicSwipeStep(first, drag(130, 1), width, 'rtl')).toBe(1);
    }
  });

  it('轻触、慢速短拖和斜向滚动不误翻，明确的短甩可翻页', () => {
    expect(comicDragAxis(4, 2)).toBeNull();
    expect(comicDragAxis(65, 62)).toBe('y');
    expect(comicSwipeStep(first, drag(-20, 1, 12), 390, 'ltr')).toBeNull();
    expect(comicSwipeStep(first, drag(-30, 1, 210), 390, 'ltr')).toBeNull();
    expect(comicSwipeStep(first, drag(-30, 1, 48), 390, 'ltr')).toBe(1);
    expect(comicSwipeStep(first, drag(-121, 155), 390, 'ltr')).toBeNull();
    expect(comicSwipeStep(first, drag(-50, 0), 0, 'ltr')).toBeNull();
  });

  it('相同速度在 60、90、120 Hz 屏一秒内移动相同距离，后台恢复不跨页', () => {
    for (const fps of [60, 90, 120]) {
      expect(comicScrollDistance(1.5, 1000 / fps) * fps).toBeCloseTo(90, 6);
    }
    expect(comicScrollDistance(2, 30000)).toBe(6);
    expect(comicScrollDistance(2, -1)).toBe(0);
    expect(comicScrollDistance(NaN, 16)).toBe(0);
  });
});
