import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildDramaBottomMetaLine,
  computeLandscapeSeekTarget,
  computeLandscapeVerticalLevel,
  cycleDramaPlaybackRate,
  dramaRailBottom,
  formatDramaCompactTopBadge,
  formatDramaEpisodeBadge,
  isDramaFavorite,
  isLandscapeVideoResolution,
  loadDramaFavoriteKeys,
  mapDramaGestureDelta,
  resetDramaFavoritesForTest,
  resolveDramaAspectMode,
  resolveDramaGestureAxis,
  resolveDramaInitialPlayback,
  resolveDramaStageLayout,
  resolveDramaSwipeAction,
  resolveDramaVisualPoint,
  resolveLandscapeGestureAxis,
  resolveLandscapeTapZone,
  toggleDramaFavorite,
} from '../../src/components/video/shortDramaPlayerLogic';
import type { VideoItemLike } from '../../src/components/video/VideoPosterCard';

describe('短剧横竖屏的手势方向', () => {
  const axis = (visualDx: number, visualDy: number, landscape = false, startX = 60) =>
    resolveDramaGestureAxis({ landscape, stageWidth: 360, startX, visualDx, visualDy });

  it('竖屏保留上下滑切集，忽略轻触和没有明确方向的手势', () => {
    expect(axis(3, 6)).toBe('none');
    expect(axis(12, 12)).toBe('none');
    expect(axis(-40, 5)).toBe('seek');
    expect(axis(80, -15)).toBe('seek');
    expect(axis(12, -68)).toBe('episode');
    expect(axis(-15, 60)).toBe('episode');
  });

  it('横屏保留左右分区的亮度、音量手势', () => {
    expect(axis(-64, 6, true)).toBe('seek');
    expect(axis(4, -44, true)).toBe('brightness');
    expect(axis(-2, 42, true, 300)).toBe('volume');
  });
});

const sampleDrama: VideoItemLike = {
  id: 'drama-101',
  title: '我家神仙萌宝超不靠谱',
  category: '现代都市',
  rating: 'general',
  posterUrl: null,
  description: '简介测试',
  updatedAt: '2026-12-22',
  remarks: '全3集',
  year: '2026',
  lines: [
    {
      id: 'line-1',
      label: '线路 1',
      episodes: [
        { id: 'ep-1', title: '第1集', url: 'https://example.com/1.m3u8', contentType: 'hls' },
        { id: 'ep-2', title: '第2集', url: 'https://example.com/2.m3u8', contentType: 'hls' },
        { id: 'ep-3', title: '第3集', url: 'https://example.com/3.m3u8', contentType: 'hls' },
      ],
    },
  ],
};

describe('短剧沉浸式竖屏播放器逻辑（shortDramaPlayerLogic）', () => {
  beforeEach(() => {
    resetDramaFavoritesForTest();
  });

  it('resolveDramaSwipeAction 正确处理集内切换、跨剧切换与首尾边界', () => {
    // 剧集中间向上滑 -> 下一集
    expect(
      resolveDramaSwipeAction({
        direction: 'next',
        activeEpisodeIndex: 0,
        episodeCount: 3,
        currentDramaIndex: 1,
        catalogLength: 5,
      })
    ).toEqual({ type: 'episode', index: 1 });

    // 最后一集向上滑 -> 下一部短剧
    expect(
      resolveDramaSwipeAction({
        direction: 'next',
        activeEpisodeIndex: 2,
        episodeCount: 3,
        currentDramaIndex: 1,
        catalogLength: 5,
      })
    ).toEqual({ type: 'drama', index: 2 });

    // 第一集向下滑 -> 上一部短剧
    expect(
      resolveDramaSwipeAction({
        direction: 'prev',
        activeEpisodeIndex: 0,
        episodeCount: 3,
        currentDramaIndex: 1,
        catalogLength: 5,
      })
    ).toEqual({ type: 'drama', index: 0 });

    // 中间集向下滑 -> 上一集
    expect(
      resolveDramaSwipeAction({
        direction: 'prev',
        activeEpisodeIndex: 2,
        episodeCount: 3,
        currentDramaIndex: 1,
        catalogLength: 5,
      })
    ).toEqual({ type: 'episode', index: 1 });

    // 单集（合全集）上下滑直接切剧
    expect(
      resolveDramaSwipeAction({
        direction: 'next',
        activeEpisodeIndex: 0,
        episodeCount: 1,
        currentDramaIndex: 0,
        catalogLength: 3,
      })
    ).toEqual({ type: 'drama', index: 1 });

    // 第一部第一集向下滑 / 最后一部最后一集向上滑 -> none
    expect(
      resolveDramaSwipeAction({
        direction: 'prev',
        activeEpisodeIndex: 0,
        episodeCount: 1,
        currentDramaIndex: 0,
        catalogLength: 3,
      })
    ).toEqual({ type: 'none' });
    expect(
      resolveDramaSwipeAction({
        direction: 'next',
        activeEpisodeIndex: 2,
        episodeCount: 3,
        currentDramaIndex: 2,
        catalogLength: 3,
      })
    ).toEqual({ type: 'none' });
  });

  it('cycleDramaPlaybackRate 按抖音/红果常见档位循环切换（含 3.0x 极速档）', () => {
    expect(cycleDramaPlaybackRate(1)).toBe(1.25);
    expect(cycleDramaPlaybackRate(1.25)).toBe(1.5);
    expect(cycleDramaPlaybackRate(1.5)).toBe(2);
    expect(cycleDramaPlaybackRate(2)).toBe(3);
    expect(cycleDramaPlaybackRate(3)).toBe(0.75);
    expect(cycleDramaPlaybackRate(0.75)).toBe(1);
    expect(cycleDramaPlaybackRate(4)).toBe(1.25);
  });

  it('resolveDramaInitialPlayback 支持续播、已完成归零和默认首集', () => {
    expect(resolveDramaInitialPlayback(sampleDrama, null)).toEqual({
      lineId: 'line-1',
      episodeId: 'ep-1',
      episodeIndex: 0,
      positionSec: 0,
    });

    expect(
      resolveDramaInitialPlayback(sampleDrama, {
        lineId: 'line-1',
        episodeId: 'ep-2',
        episodeIndex: 1,
        episodeTitle: '第2集',
        positionSec: 42.8,
        durationSec: 120,
      })
    ).toEqual({
      lineId: 'line-1',
      episodeId: 'ep-2',
      episodeIndex: 1,
      positionSec: 42,
    });

    // 接近播完（剩余 <= 2s）时从 0s 开始播该集
    expect(
      resolveDramaInitialPlayback(sampleDrama, {
        lineId: 'line-1',
        episodeId: 'ep-3',
        episodeIndex: 2,
        episodeTitle: '第3集',
        positionSec: 119,
        durationSec: 120,
      })
    ).toEqual({
      lineId: 'line-1',
      episodeId: 'ep-3',
      episodeIndex: 2,
      positionSec: 0,
    });
  });

  it('toggleDramaFavorite 正确切换并持久化追剧收藏', () => {
    expect(loadDramaFavoriteKeys()).toEqual([]);
    expect(isDramaFavorite('src-drama', 'd-1')).toBe(false);

    expect(toggleDramaFavorite('src-drama', 'd-1')).toBe(true);
    expect(isDramaFavorite('src-drama', 'd-1')).toBe(true);
    expect(loadDramaFavoriteKeys()).toEqual(['src-drama::d-1']);

    expect(toggleDramaFavorite('src-drama', 'd-2')).toBe(true);
    expect(loadDramaFavoriteKeys()).toEqual(['src-drama::d-2', 'src-drama::d-1']);

    expect(toggleDramaFavorite('src-drama', 'd-1')).toBe(false);
    expect(isDramaFavorite('src-drama', 'd-1')).toBe(false);
    expect(loadDramaFavoriteKeys()).toEqual(['src-drama::d-2']);
  });

  it('formatDramaEpisodeBadge 格式化多集与合全集文案', () => {
    expect(formatDramaEpisodeBadge('第1集', 0, 72)).toBe('第 1 / 72 集');
    expect(formatDramaEpisodeBadge('第5集', 4, 72)).toBe('第 5 / 72 集');
    expect(formatDramaEpisodeBadge('合全集', 0, 1)).toBe('合全集');
    expect(formatDramaEpisodeBadge('超长的一段剧集标题文字超过十个字', 0, 1)).toBe('全集');
  });

  it('竖屏操作栏避开画面下方长字幕，短屏和大字号保留顶部操作空间', () => {
    for (const [w, h, rail] of [[390, 844, 300], [320, 640, 345], [810, 1440, 300]] as const) {
      const end = h - dramaRailBottom(h, w, rail, 20, 10);
      expect(end).toBeLessThanOrEqual(h / 2 + Math.min(h, w * 16 / 9) * 0.19);
      expect(end - rail).toBeGreaterThanOrEqual(78);
    }
  });

  it('resolveDramaAspectMode 保护横屏和竖屏字幕，只在裁切不超过 5% 时自动铺满', () => {
    // 16:9 与 4:3 横屏漫剧：绝不放大裁切成竖屏
    expect(
      resolveDramaAspectMode({
        preference: 'auto',
        resolution: { width: 1920, height: 1080 },
        stageWidth: 390,
        stageHeight: 844,
      })
    ).toBe('contain');
    expect(
      resolveDramaAspectMode({
        preference: 'auto',
        resolution: { width: 1440, height: 1080 },
        stageWidth: 390,
        stageHeight: 844,
      })
    ).toBe('contain');
    // 1:1 方形画面也保持完整显示
    expect(
      resolveDramaAspectMode({
        preference: 'auto',
        resolution: { width: 1080, height: 1080 },
        stageWidth: 390,
        stageHeight: 844,
      })
    ).toBe('contain');
    // 9:16 在全面屏手机上铺满会裁掉约 18% 的源宽度。
    expect(
      resolveDramaAspectMode({
        preference: 'auto',
        resolution: { width: 1080, height: 1920 },
        stageWidth: 390,
        stageHeight: 844,
      })
    ).toBe('contain');
    expect(resolveDramaAspectMode({
      preference: 'auto', resolution: { width: 1080, height: 1920 }, stageWidth: 390, stageHeight: 700,
    })).toBe('cover');
    // 分辨率未就绪时先 contain，避免首帧闪一下放大裁切
    expect(
      resolveDramaAspectMode({
        preference: 'auto',
        resolution: null,
        stageWidth: 390,
        stageHeight: 844,
      })
    ).toBe('contain');
    // 用户手动切换强制生效
    expect(
      resolveDramaAspectMode({
        preference: 'cover',
        resolution: { width: 1920, height: 1080 },
        stageWidth: 390,
        stageHeight: 844,
      })
    ).toBe('cover');
    expect(
      resolveDramaAspectMode({
        preference: 'contain',
        resolution: { width: 1080, height: 1920 },
        stageWidth: 390,
        stageHeight: 844,
      })
    ).toBe('contain');
  });

  it('isLandscapeVideoResolution 与 resolveDramaStageLayout 正确支持手机旋转横屏与宽屏展开', () => {
    expect(isLandscapeVideoResolution({ width: 1920, height: 1080 })).toBe(true);
    expect(isLandscapeVideoResolution({ width: 1440, height: 1080 })).toBe(true);
    expect(isLandscapeVideoResolution({ width: 1080, height: 1080 })).toBe(false);
    expect(isLandscapeVideoResolution({ width: 1080, height: 1920 })).toBe(false);
    expect(isLandscapeVideoResolution(null)).toBe(false);

    // 竖握手机进入横屏模式 -> 交换宽高并顺时针旋转 90°
    expect(
      resolveDramaStageLayout({ windowWidth: 390, windowHeight: 844, landscapeMode: true })
    ).toEqual({
      isDesktopFrame: false,
      stageWidth: 844,
      stageHeight: 390,
      rotateCanvas: true,
    });

    // 宽屏电脑进入横屏模式 -> 释放 440px 竖框，全视口横屏展开不旋转
    expect(
      resolveDramaStageLayout({ windowWidth: 1280, windowHeight: 800, landscapeMode: true })
    ).toEqual({
      isDesktopFrame: false,
      stageWidth: 1280,
      stageHeight: 800,
      rotateCanvas: false,
    });

    // 宽屏电脑默认竖屏模式 -> 居中 9:16 竖框
    expect(
      resolveDramaStageLayout({ windowWidth: 1280, windowHeight: 800, landscapeMode: false })
    ).toEqual({
      isDesktopFrame: true,
      stageWidth: 450,
      stageHeight: 800,
      rotateCanvas: false,
    });

    // 大屏平板和桌面按视口高度显示完整竖画幅。
    expect(
      resolveDramaStageLayout({ windowWidth: 1024, windowHeight: 1366, landscapeMode: false })
    ).toEqual({
      isDesktopFrame: true,
      stageWidth: 768,
      stageHeight: 1366,
      rotateCanvas: false,
    });
    expect(resolveDramaStageLayout({ windowWidth: 2560, windowHeight: 1440, landscapeMode: false }))
      .toMatchObject({ stageWidth: 810, stageHeight: 1440, rotateCanvas: false });
  });

  it('formatDramaCompactTopBadge 与 buildDramaBottomMetaLine 精炼方案 B+ 顶栏与底部文案', () => {
    // 多集短剧：直接保留清晰集数进度
    expect(
      formatDramaCompactTopBadge({
        episodeBadge: '第 1 / 72 集',
        remarks: '全72集',
        episodeCount: 72,
      })
    ).toBe('第 1 / 72 集');

    // 单集合集且有简短完结备注：自动拼接且不重复
    expect(
      formatDramaCompactTopBadge({
        episodeBadge: '合全集',
        remarks: '全集完结',
        episodeCount: 1,
      })
    ).toBe('合全集 · 全集完结');

    // 单集备注包含同样词或过长时：去重保洁
    expect(
      formatDramaCompactTopBadge({
        episodeBadge: '合全集',
        remarks: '合全集高清版',
        episodeCount: 1,
      })
    ).toBe('合全集');
    expect(
      formatDramaCompactTopBadge({
        episodeBadge: '全集',
        remarks: '这是一段超过八个字的特别长的状态备注信息',
        episodeCount: 1,
      })
    ).toBe('全集');

    // 底部标签与副文案：单集合集显示「上滑切剧」，多集显示「上滑切集」，无下一部时提示倍速
    expect(
      buildDramaBottomMetaLine({
        category: 'AI漫剧',
        sourceName: '光速漫剧 & 短剧',
        hasNextAction: true,
        isSingleEpisode: true,
      })
    ).toEqual({
      tag: 'AI漫剧',
      subline: '光速漫剧 & 短剧 · 上滑切剧',
    });

    expect(
      buildDramaBottomMetaLine({
        category: '甜宠逆袭',
        sourceName: '红果精选',
        hasNextAction: true,
        isSingleEpisode: false,
      })
    ).toEqual({
      tag: '甜宠逆袭',
      subline: '红果精选 · 上滑切集',
    });

    expect(
      buildDramaBottomMetaLine({
        category: '  ',
        sourceName: '',
        hasNextAction: false,
        isSingleEpisode: true,
      })
    ).toEqual({
      tag: null,
      subline: '长按 2.0x 倍速',
    });
  });

  it('横屏旋转坐标映射、三分区双击、进度拖动与亮度/音量调节纯函数计算精准', () => {
    // 未旋转（桌面/真横屏）与 90° 顺时针旋转手机（物理向下=视觉向右，物理向右=视觉向上）
    expect(mapDramaGestureDelta({ dx: 40, dy: -20, rotated: false })).toEqual({
      visualDx: 40,
      visualDy: -20,
    });
    expect(mapDramaGestureDelta({ dx: 30, dy: 80, rotated: true })).toEqual({
      visualDx: 80,
      visualDy: -30,
    });

    // 意图锁定：微小抖动 -> none；水平滑 -> seek；左半屏竖滑 -> brightness；右半屏竖滑 -> volume
    expect(
      resolveLandscapeGestureAxis({ visualDx: 5, visualDy: 4, startX: 100, stageWidth: 800 })
    ).toBe('none');
    expect(
      resolveLandscapeGestureAxis({ visualDx: 42, visualDy: 8, startX: 100, stageWidth: 800 })
    ).toBe('seek');
    expect(
      resolveLandscapeGestureAxis({ visualDx: 6, visualDy: -36, startX: 220, stageWidth: 800 })
    ).toBe('brightness');
    expect(
      resolveLandscapeGestureAxis({ visualDx: 4, visualDy: 40, startX: 620, stageWidth: 800 })
    ).toBe('volume');

    // 进度拖动：180s 短剧 span=108s，右滑 1/4 屏约 +27s；边界严格夹紧 [0, duration]
    expect(
      computeLandscapeSeekTarget({ startSec: 30, durationSec: 180, visualDx: 200, stageWidth: 800 })
    ).toEqual({ targetSec: 57, deltaSec: 27 });
    const fine = computeLandscapeSeekTarget({
      startSec: 10.25, durationSec: 30, visualDx: -25, stageWidth: 400,
    });
    expect(fine.targetSec).toBeCloseTo(8.375);
    expect(fine.deltaSec).toBeCloseTo(-1.875);
    expect(
      computeLandscapeSeekTarget({ startSec: 10, durationSec: 180, visualDx: -500, stageWidth: 800 })
    ).toEqual({ targetSec: 0, deltaSec: -10 });

    // 亮度/音量上下滑：向上滑增大，向下滑减小，严格夹紧 [min, max]
    expect(
      computeLandscapeVerticalLevel({ startLevel: 0.6, visualDy: -100, stageHeight: 400, min: 0.25, max: 1 })
    ).toBeGreaterThan(0.8);
    expect(
      computeLandscapeVerticalLevel({ startLevel: 0.4, visualDy: 500, stageHeight: 400, min: 0.25, max: 1 })
    ).toBe(0.25);
    expect(
      computeLandscapeVerticalLevel({ startLevel: 0.5, visualDy: -500, stageHeight: 400, min: 0, max: 1 })
    ).toBe(1);

    // 三分区双击判定
    expect(resolveLandscapeTapZone({ tapX: 120, stageWidth: 800 })).toBe('left');
    expect(resolveLandscapeTapZone({ tapX: 400, stageWidth: 800 })).toBe('center');
    expect(resolveLandscapeTapZone({ tapX: 680, stageWidth: 800 })).toBe('right');

    // Web 端 90° 顺时针旋转画布：物理 locationY 映射为视觉 visualX，物理 locationX 映射为视觉底→顶
    expect(
      resolveDramaVisualPoint({
        locationX: 195,
        locationY: 720,
        stageWidth: 844,
        stageHeight: 390,
        rotated: true,
        isWeb: true,
      })
    ).toEqual({ visualX: 720, visualY: 195 });
    expect(
      resolveDramaVisualPoint({
        locationX: 120,
        locationY: 200,
        stageWidth: 844,
        stageHeight: 390,
        rotated: true,
        isWeb: false,
      })
    ).toEqual({ visualX: 120, visualY: 200 });
  });
});
