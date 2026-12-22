import { beforeEach, describe, expect, it } from 'vitest';
import {
  cycleDramaPlaybackRate,
  formatDramaEpisodeBadge,
  isDramaFavorite,
  loadDramaFavoriteKeys,
  resetDramaFavoritesForTest,
  resolveDramaInitialPlayback,
  resolveDramaSwipeAction,
  toggleDramaFavorite,
} from '../../src/components/video/shortDramaPlayerLogic';
import type { VideoItemLike } from '../../src/components/video/VideoPosterCard';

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

  it('cycleDramaPlaybackRate 按抖音/红果常见档位循环切换', () => {
    expect(cycleDramaPlaybackRate(1)).toBe(1.25);
    expect(cycleDramaPlaybackRate(1.25)).toBe(1.5);
    expect(cycleDramaPlaybackRate(1.5)).toBe(2);
    expect(cycleDramaPlaybackRate(2)).toBe(0.75);
    expect(cycleDramaPlaybackRate(0.75)).toBe(1);
    expect(cycleDramaPlaybackRate(3)).toBe(1.25);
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
});
