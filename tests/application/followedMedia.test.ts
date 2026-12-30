import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildFollowedMediaEntries,
  formatFollowedMediaProgress,
  resolveVideoItemFromFavorite,
} from '../../src/application/followedMedia';
import {
  clearMediaFavorites,
  isDramaFavorite,
  isMediaFavorite,
  loadDramaFavoriteKeys,
  loadMediaFavorites,
  removeMediaFavorite,
  toggleDramaFavorite,
  toggleMediaFavorite,
} from '../../src/infrastructure/video/dramaFavorites';
import type { MacCmsVideo } from '../../src/infrastructure/video/macCmsClient';
import type { VideoWatchRecord } from '../../src/infrastructure/video/videoWatchHistory';

const sampleDrama: MacCmsVideo = {
  id: 'drama-88',
  title: '夏至林初，澈予清甜入怀',
  category: 'AI漫剧',
  rating: 'general',
  posterUrl: 'https://example.com/drama.jpg',
  description: '初夏回到2007年结识林澈的甜蜜故事',
  updatedAt: '2026-12-25',
  remarks: '全集完结',
  year: '2026',
  lines: [
    {
      id: 'line-1',
      label: '光速线路',
      episodes: [
        { id: 'ep-1', title: '合全集', url: 'https://example.com/drama.m3u8', contentType: 'hls' },
      ],
    },
  ],
};

const sampleMovie: MacCmsVideo = {
  id: 'movie-42',
  title: '星际穿越',
  category: '科幻片',
  rating: 'general',
  posterUrl: 'https://example.com/interstellar.jpg',
  description: '穿越虫洞寻找人类新家园',
  updatedAt: '2026-12-24',
  remarks: 'HD中字',
  year: '2014',
  actors: '马修·麦康纳',
  director: '克里斯托弗·诺兰',
  lines: [
    {
      id: 'line-hd',
      label: '蓝光线路',
      episodes: [
        { id: 'ep-hd', title: 'HD中字', url: 'https://example.com/interstellar.m3u8', contentType: 'hls' },
      ],
    },
  ],
};

describe('影视收藏与短剧追剧全链路存储与编排（followedMedia + dramaFavorites）', () => {
  beforeEach(() => {
    clearMediaFavorites();
  });

  it('重复打开收藏复用已校验的分集，返回副本并识别其他窗口的改动', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    });
    try {
      toggleMediaFavorite({ sourceId: 'a', kind: 'video', video: sampleMovie });
      const key = 'lumitalk.media.favorites.v1';
      const first = data.get(key)!;
      const parse = vi.spyOn(JSON, 'parse');
      try {
        const copy = loadMediaFavorites()[0]!;
        copy.videoSnapshot!.lines[0]!.episodes.splice(0);
        expect(isMediaFavorite('a', sampleMovie.id)).toBe(true);
        expect(loadMediaFavorites()[0]!.videoSnapshot?.lines[0]!.episodes).toHaveLength(1);
        expect(parse.mock.calls.filter(([raw]) => raw === first)).toHaveLength(0);
        data.set(key, '[]');
        expect(isMediaFavorite('a', sampleMovie.id)).toBe(false);
        data.set(key, first);
        expect(loadMediaFavorites()).toHaveLength(1);
        expect(isMediaFavorite('a', sampleMovie.id)).toBe(true);
        expect(parse.mock.calls.filter(([raw]) => raw === first)).toHaveLength(1);
        data.delete(key);
        expect(loadMediaFavorites()).toEqual([]);
      } finally {
        parse.mockRestore();
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('toggleMediaFavorite 分别持久化短剧与影视收藏，并兼容旧版追剧键同步与移除', () => {
    expect(loadMediaFavorites()).toEqual([]);

    const dramaRes = toggleMediaFavorite({
      sourceId: 'src-drama',
      kind: 'drama',
      video: sampleDrama,
      sourceName: '光速漫剧',
    });
    expect(dramaRes.favorited).toBe(true);
    expect(dramaRes.record?.videoSnapshot?.lines).toHaveLength(1);
    expect(isMediaFavorite('src-drama', 'drama-88')).toBe(true);
    expect(isDramaFavorite('src-drama', 'drama-88')).toBe(true);
    expect(loadDramaFavoriteKeys()).toContain('src-drama::drama-88');

    const videoRes = toggleMediaFavorite({
      sourceId: 'src-movie',
      kind: 'video',
      video: sampleMovie,
      sourceName: '极速影院',
    });
    expect(videoRes.favorited).toBe(true);
    expect(isMediaFavorite('src-movie', 'movie-42')).toBe(true);

    // 按频道隔离读取
    expect(loadMediaFavorites('drama').map((r) => r.videoId)).toEqual(['drama-88']);
    expect(loadMediaFavorites('video').map((r) => r.videoId)).toEqual(['movie-42']);
    expect(loadMediaFavorites()).toHaveLength(2);

    // 移除单条收藏
    removeMediaFavorite('src-drama', 'drama-88');
    expect(isMediaFavorite('src-drama', 'drama-88')).toBe(false);
    expect(loadDramaFavoriteKeys()).not.toContain('src-drama::drama-88');
    expect(loadMediaFavorites('video')).toHaveLength(1);

    // 兼容旧版 2 参数 toggleDramaFavorite
    expect(toggleDramaFavorite('src-legacy', 'legacy-1')).toBe(true);
    expect(isDramaFavorite('src-legacy', 'legacy-1')).toBe(true);
    expect(toggleDramaFavorite('src-legacy', 'legacy-1')).toBe(false);
  });

  it('buildFollowedMediaEntries 合并观看进度、按最近时间排序并支持频道与关键词筛选', () => {
    toggleMediaFavorite({
      sourceId: 'src-drama',
      kind: 'drama',
      video: sampleDrama,
      sourceName: '光速漫剧',
    });
    toggleMediaFavorite({
      sourceId: 'src-movie',
      kind: 'video',
      video: sampleMovie,
      sourceName: '极速影院',
    });

    const favorites = loadMediaFavorites();
    const watchRecords: VideoWatchRecord[] = [
      {
        key: 'src-drama::drama-88',
        sourceId: 'src-drama',
        videoId: 'drama-88',
        title: sampleDrama.title,
        posterUrl: sampleDrama.posterUrl,
        lineId: 'line-1',
        episodeId: 'ep-1',
        episodeTitle: '第3集',
        episodeIndex: 2,
        positionSec: 90,
        durationSec: 180,
        updatedAt: Date.now() + 10_000,
        rating: 'general',
      },
    ];

    const all = buildFollowedMediaEntries({
      favorites,
      watchRecords,
      sources: [
        { id: 'src-drama', name: '光速短剧', enabled: true },
        { id: 'src-movie', name: '极速影院', enabled: false },
      ],
    });
    expect(all).toHaveLength(2);
    // 有更新观看进度的短剧排在最前
    expect(all[0]?.record.videoId).toBe('drama-88');
    expect(all[0]?.kindLabel).toBe('短剧');
    expect(all[0]?.sourceName).toBe('光速短剧');
    expect(all[0]?.sourceAvailable).toBe(true);
    expect(all[0]?.actionLabel).toBe('继续看');
    expect(all[0]?.progressPercent).toBe(50);
    expect(all[0]?.progressLabel).toBe('第3集 · 01:30 / 03:00');

    // 已停用片源保留收藏信息并标注 sourceAvailable=false
    expect(all[1]?.record.videoId).toBe('movie-42');
    expect(all[1]?.kindLabel).toBe('影视');
    expect(all[1]?.sourceAvailable).toBe(false);
    expect(all[1]?.actionLabel).toBe('开始看');
    expect(all[1]?.progressLabel).toBe('已收藏 · HD中字');

    // 频道与关键词过滤
    expect(
      buildFollowedMediaEntries({
        favorites,
        watchRecords,
        sources: [{ id: 'src-movie', name: '极速影院', enabled: true }],
        kind: 'video',
        query: '星际',
      }).map((e) => e.record.videoId)
    ).toEqual(['movie-42']);
    expect(buildFollowedMediaEntries({
      favorites, watchRecords, sources: [{ id: 'src-movie', name: '极速影院', enabled: true }],
      query: 'ＨＤ　星际  极速 影视',
    }).map(e => e.record.videoId)).toEqual(['movie-42']);
  });

  it('formatFollowedMediaProgress 与 resolveVideoItemFromFavorite 覆盖完播、缓存优先与快照回退', () => {
    const { record } = toggleMediaFavorite({
      sourceId: 'src-movie',
      kind: 'video',
      video: sampleMovie,
      sourceName: '极速影院',
    });
    expect(record).not.toBeNull();

    const finished = formatFollowedMediaProgress(
      {
        key: 'src-movie::movie-42',
        sourceId: 'src-movie',
        videoId: 'movie-42',
        title: sampleMovie.title,
        posterUrl: sampleMovie.posterUrl,
        lineId: 'line-hd',
        episodeId: 'ep-hd',
        episodeTitle: 'HD中字',
        episodeIndex: 0,
        positionSec: 5998,
        durationSec: 6000,
        updatedAt: Date.now(),
        rating: 'general',
      },
      record!
    );
    expect(finished.progressLabel).toBe('HD中字 · 已看完');
    expect(finished.progressPercent).toBe(100);

    // 优先命中内存缓存
    const freshMovie: MacCmsVideo = { ...sampleMovie, remarks: '4K修复版' };
    expect(resolveVideoItemFromFavorite(record!, [freshMovie])?.remarks).toBe('4K修复版');

    // 无内存缓存时直接从收藏快照 0ms 还原可播放线路
    const fromSnapshot = resolveVideoItemFromFavorite(record!, null);
    expect(fromSnapshot?.id).toBe('movie-42');
    expect(fromSnapshot?.lines[0]?.episodes[0]?.url).toBe('https://example.com/interstellar.m3u8');

    // 无快照且无缓存时返回 null 交由远程查源回退
    const { videoSnapshot: _drop, ...noSnapRecord } = record!;
    expect(resolveVideoItemFromFavorite(noSnapRecord, null)).toBeNull();
  });
});
