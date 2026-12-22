import { describe, expect, it } from 'vitest';
import {
  CURATED_DRAMA_SOURCE_PRESETS,
  CURATED_VIDEO_SOURCE_PRESETS,
  getCuratedPresetsByMediaKind,
  getSourceCatalogKey,
} from '../../src/content/curatedBookSources';
import { BookSourceConfigSchema } from '../../src/domain/schemas';
import {
  buildDramaSearchCatalogUrl,
  filterDramaCategories,
  getCuratedVideoQuality,
  getCuratedVideoResolutions,
  getVideoSourceAccess,
} from '../../src/application/videoSourceAccess';
import { buildUnifiedStoreHistory } from '../../src/application/storeMediaHistory';
import type { MacCmsCategory } from '../../src/infrastructure/video/macCmsClient';
import type { VideoWatchRecord } from '../../src/infrastructure/video/videoWatchHistory';

describe('短剧频道（drama）源配置、访问隔离、分类过滤与历史分离', () => {
  it('精选短剧源保留已复查来源且一站点一卡片', () => {
    const offered = getCuratedPresetsByMediaKind('drama');
    const ready = offered.filter((p) => p.adapterStatus === 'ready');
    expect(ready.map((p) => p.id)).toEqual([
      '360zy-drama',
      'changzhang-drama',
      'uku-drama',
      'ffzy-drama',
      'guangsu-manju',
      'bfzy-manju',
      'wujin-manju',
    ]);
    // 仍排除未通过/重复的旧源
    for (const removedId of [
      'wujin-drama',
      'niuniu-drama',
      'diyizy-drama',
      'baidu-ai-drama',
      'hhzy-manju',
      'jinying-manju',
    ]) {
      expect(offered.some((p) => p.id === removedId)).toBe(false);
    }

    const seenHosts = new Set<string>();
    for (const preset of CURATED_DRAMA_SOURCE_PRESETS) {
      expect(preset.mediaKind).toBe('drama');
      const parsed = BookSourceConfigSchema.parse({
        id: `test-${preset.id}`,
        name: preset.name,
        catalogUrl: preset.catalogUrl,
        mediaKind: preset.mediaKind,
        authType: preset.authType,
        enabled: true,
        createdAt: '2026-12-22T12:00:00Z',
        updatedAt: '2026-12-22T12:00:00Z',
      });
      expect(parsed.mediaKind).toBe('drama');

      const host = new URL(preset.catalogUrl).hostname.toLowerCase();
      expect(seenHosts.has(host)).toBe(false);
      seenHosts.add(host);
    }
  });

  it('buildDramaSearchCatalogUrl 去掉默认 t= 分类锁以便跨全站分区搜索短剧', () => {
    expect(
      buildDramaSearchCatalogUrl('https://api.guangsuapi.com/api.php/provide/vod/?ac=detail&t=52')
    ).toBe('https://api.guangsuapi.com/api.php/provide/vod/?ac=detail');
    expect(
      buildDramaSearchCatalogUrl('https://360zy.com/api.php/provide/vod/?ac=detail&t=46')
    ).toBe('https://360zy.com/api.php/provide/vod/?ac=detail');
    expect(buildDramaSearchCatalogUrl('not-a-url')).toBe('not-a-url');
  });

  it('同域名下短剧源与影视源键隔离，quality/resolution/access 互不串扰', () => {
    const drama360 = CURATED_DRAMA_SOURCE_PRESETS.find((p) => p.id === '360zy-drama')!;
    const video360 = CURATED_VIDEO_SOURCE_PRESETS.find((p) => p.id === '360zy-vod')!;
    expect(getSourceCatalogKey(drama360)).not.toBe(getSourceCatalogKey(video360));

    expect(getVideoSourceAccess({
      catalogUrl: drama360.catalogUrl,
      authType: 'none',
      mediaKind: 'drama',
    })).toEqual({ canBrowse: true, adult: false, protocol: 'mac_cms' });

    expect(getCuratedVideoQuality({
      catalogUrl: drama360.catalogUrl,
      authType: 'none',
      mediaKind: 'drama',
    })).toBe('hd');
    expect(getCuratedVideoResolutions({
      catalogUrl: drama360.catalogUrl,
      authType: 'none',
      mediaKind: 'drama',
    })).toEqual(['720p']);

    expect(getCuratedVideoQuality(video360)).toBe('hd');
    expect(getCuratedVideoResolutions(video360)).toEqual(['1080p', '720p']);

    // 同一 URL 错误标记为 video 时不得命中 drama 的专属分辨率标记
    expect(getCuratedVideoResolutions({
      catalogUrl: drama360.catalogUrl,
      authType: 'none',
      mediaKind: 'video',
    })).toBeUndefined();
  });

  it('filterDramaCategories 仅保留短剧垂直类目，严格剔除电影与擦边/成人分类', () => {
    const zy360Categories: MacCmsCategory[] = [
      { id: '1', label: '电影' },
      { id: '2', label: '连续剧' },
      { id: '46', label: '爽文短剧' },
      { id: '47', label: '现代都市', parentId: '46' },
      { id: '48', label: '脑洞悬疑', parentId: '46' },
      { id: '49', label: '年代穿越', parentId: '46' },
      { id: '50', label: '古装仙侠', parentId: '46' },
      { id: '51', label: '反转爽剧', parentId: '46' },
      { id: '52', label: '女频恋爱', parentId: '46' },
      { id: '53', label: '成长逆袭', parentId: '46' },
      { id: '99', label: '擦边短剧', parentId: '46' },
    ];
    expect(
      filterDramaCategories(zy360Categories, 'https://360zy.com/api.php/provide/vod/?ac=detail&t=46')
        .map((c) => c.label)
    ).toEqual([
      '现代都市',
      '脑洞悬疑',
      '年代穿越',
      '古装仙侠',
      '反转爽剧',
      '女频恋爱',
      '成长逆袭',
    ]);

    const wujinCategories: MacCmsCategory[] = [
      { id: '1', label: '动作片' },
      { id: '41', label: '短剧' },
      { id: '54', label: '女频恋爱' },
      { id: '55', label: '反转爽剧' },
      { id: '62', label: '擦边短剧' },
      { id: '63', label: '福利片', adult: true },
    ];
    expect(
      filterDramaCategories(wujinCategories, 'https://api.wujinapi.me/api.php/provide/vod/?ac=detail&t=54')
        .map((c) => c.label)
    ).toEqual(['短剧', '女频恋爱', '反转爽剧']);

    const ffzyCategories: MacCmsCategory[] = [
      { id: '1', label: '电影' },
      { id: '36', label: '短剧' },
    ];
    expect(
      filterDramaCategories(ffzyCategories, 'https://api.ffzyapi.com/api.php/provide/vod/?ac=detail&t=36')
    ).toEqual([]);

    // 锁定在 AI 漫剧子类（如暴风 t=68、光速 t=52）时，自动展示同父级全部短剧/漫剧题材并置顶 AI 漫剧
    const guangsuCategories: MacCmsCategory[] = [
      { id: '1', label: '电影' },
      { id: '31', label: '短剧' },
      { id: '44', label: '古装仙侠', parentId: '31' },
      { id: '45', label: '现代都市', parentId: '31' },
      { id: '46', label: '穿越年代', parentId: '31' },
      { id: '49', label: '反转爽剧', parentId: '31' },
      { id: '52', label: 'AI漫剧', parentId: '31' },
      { id: '99', label: '擦边短剧', parentId: '31' },
    ];
    expect(
      filterDramaCategories(guangsuCategories, 'https://api.guangsuapi.com/api.php/provide/vod/?ac=detail&t=52')
        .map((c) => c.label)
    ).toEqual(['AI漫剧', '古装仙侠', '现代都市', '穿越年代', '反转爽剧']);
  });

  it('buildUnifiedStoreHistory 将短剧观看记录与影视观看记录分开归类', () => {
    const records: VideoWatchRecord[] = [
      {
        key: 'vid-1::100',
        sourceId: 'vid-1',
        videoId: '100',
        title: '流浪地球',
        posterUrl: null,
        rating: 'general',
        lineId: 'line-1',
        episodeId: 'ep-1',
        episodeIndex: 0,
        episodeTitle: 'HD',
        positionSec: 120,
        durationSec: 600,
        updatedAt: 2000,
      },
      {
        key: 'drama-1::200',
        sourceId: 'drama-1',
        videoId: '200',
        title: '我在古代当首富',
        posterUrl: null,
        rating: 'general',
        lineId: 'line-1',
        episodeId: 'ep-5',
        episodeIndex: 4,
        episodeTitle: '第5集',
        positionSec: 45,
        durationSec: 90,
        updatedAt: 3000,
      },
    ];

    const history = buildUnifiedStoreHistory({
      bookShelf: [],
      readingProgressByBook: {},
      comicWatchHistory: [],
      comicSources: [],
      videoWatchHistory: records,
      videoSources: [{ id: 'vid-1', name: '360 影视' }],
      activeVideoSourceId: 'vid-1',
      dramaSources: [{ id: 'drama-1', name: '360 短剧库' }],
      activeDramaSourceId: 'drama-1',
    });

    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({
      kind: 'drama',
      id: 'drama::drama-1::200',
      title: '我在古代当首富',
      sourceName: '360 短剧库',
      progressPercent: 50,
    });
    expect(history[1]).toMatchObject({
      kind: 'video',
      id: 'video::vid-1::100',
      title: '流浪地球',
      sourceName: '360 影视',
      progressPercent: 20,
    });
  });
});
