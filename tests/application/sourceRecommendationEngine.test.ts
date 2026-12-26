import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CuratedSourcePreset } from '../../src/content/curatedBookSources';
import {
  buildLightweightProbeRequest,
  clearSourceProbeCacheForTest,
  formatSourceProbePill,
  getCachedAddedSourceProbe,
  getPersistedAddedSourceProbe,
  getSmartOnboardingCandidates,
  hasPersistedChannelSpeedSort,
  markChannelSpeedSorted,
  probeAddedSourceConfig,
  probeAddedSourcesInPool,
  probeOnboardingChannelPresets,
  probeSingleOnboardingPreset,
  rankSmartOnboardingRecommendations,
  resetSourceProbeMemoryForTest,
  type SourceProbeResult,
} from '../../src/application/sourceRecommendationEngine';

function makePreset(partial: Partial<CuratedSourcePreset> & { id: string; name: string }): CuratedSourcePreset {
  return {
    mediaKind: 'video',
    categoryId: 'video_cn_vod',
    categoryLabel: '电影剧集',
    label: partial.name,
    catalogUrl: `https://${partial.id}.example.com/api.php/provide/vod/?ac=detail`,
    authType: 'none',
    protocolLabel: 'MacCMS JSON',
    language: 'zh',
    adapterStatus: 'ready',
    videoProtocol: 'mac_cms',
    videoQuality: 'hd',
    description: '测试片源',
    tags: ['中文影视'],
    ...partial,
  };
}

describe('sourceRecommendationEngine 智能测速与可用性推荐引擎', () => {
  beforeEach(() => {
    clearSourceProbeCacheForTest();
  });

  it('从真实内置源库为影视/短剧/漫画提取非成人 ready 候选池', () => {
    const video = getSmartOnboardingCandidates('video');
    const drama = getSmartOnboardingCandidates('drama');
    const comic = getSmartOnboardingCandidates('comic');

    expect(video.length).toBeGreaterThanOrEqual(4);
    expect(video.every((p) => !p.adult && p.adapterStatus === 'ready')).toBe(true);
    expect(video.some((p) => p.videoProtocol === 'm3u_iptv')).toBe(true);

    expect(drama.length).toBeGreaterThanOrEqual(4);
    expect(drama.every((p) => !p.adult && p.adapterStatus === 'ready')).toBe(true);
    expect(drama.some((p) => p.id === 'hongguo-official-drama')).toBe(true);

    expect(comic.length).toBeGreaterThanOrEqual(3);
    expect(comic.every((p) => !p.adult && p.adapterStatus === 'ready')).toBe(true);
  });

  it('影视频道按实测速度淘汰离线源并保持「2 最快点播 + 1 最快直播」互补推荐', () => {
    const vodSlow = makePreset({ id: 'vod-slow', name: '慢点播' });
    const vodDead = makePreset({ id: 'vod-dead', name: '离线点播' });
    const vodFast = makePreset({ id: 'vod-fast', name: '极速点播', videoQuality: 'premium' });
    const vodMid = makePreset({ id: 'vod-mid', name: '流畅点播' });
    const liveSlow = makePreset({
      id: 'live-slow',
      name: '慢直播',
      categoryId: 'video_live_tv',
      videoProtocol: 'm3u_iptv',
    });
    const liveFast = makePreset({
      id: 'live-fast',
      name: '快直播',
      categoryId: 'video_live_tv',
      videoProtocol: 'm3u_iptv',
    });

    const probes: Record<string, SourceProbeResult> = {
      'vod-slow': { presetId: 'vod-slow', status: 'online', latencyMs: 1450, checkedAt: 1000 },
      'vod-dead': { presetId: 'vod-dead', status: 'offline', latencyMs: null, checkedAt: 1000 },
      'vod-fast': { presetId: 'vod-fast', status: 'online', latencyMs: 210, checkedAt: 1000 },
      'vod-mid': { presetId: 'vod-mid', status: 'online', latencyMs: 420, checkedAt: 1000 },
      'live-slow': { presetId: 'live-slow', status: 'online', latencyMs: 1100, checkedAt: 1000 },
      'live-fast': { presetId: 'live-fast', status: 'online', latencyMs: 280, checkedAt: 1000 },
    };

    const ranked = rankSmartOnboardingRecommendations(
      'video',
      [vodSlow, vodDead, vodFast, vodMid, liveSlow, liveFast],
      probes
    );

    expect(ranked.map((r) => r.preset.id)).toEqual(['vod-fast', 'vod-mid', 'live-fast']);
    expect(ranked[0]?.isFastest).toBe(true);
    expect(ranked[1]?.isFastest).toBe(false);
  });

  it('短剧频道自动把高峰偏慢与超时源后置，同时兼顾真人短剧与 AI 漫剧', () => {
    const guangsu = makePreset({
      id: 'guangsu-manju',
      name: '光速漫剧',
      mediaKind: 'drama',
      categoryId: 'drama_ai',
      tags: ['AI漫剧', '高峰偏慢'],
    });
    const dramaFast = makePreset({
      id: '360zy-drama',
      name: '360 短剧',
      mediaKind: 'drama',
      categoryId: 'drama_hot',
    });
    const manjuFast = makePreset({
      id: 'lzi-manju',
      name: '量子漫剧',
      mediaKind: 'drama',
      categoryId: 'drama_ai',
    });
    const dramaTimeout = makePreset({
      id: 'dead-drama',
      name: '超时短剧',
      mediaKind: 'drama',
      categoryId: 'drama_hot',
    });

    const probes: Record<string, SourceProbeResult> = {
      'guangsu-manju': { presetId: 'guangsu-manju', status: 'online', latencyMs: 360, checkedAt: 1000 },
      '360zy-drama': { presetId: '360zy-drama', status: 'online', latencyMs: 220, checkedAt: 1000 },
      'lzi-manju': { presetId: 'lzi-manju', status: 'online', latencyMs: 320, checkedAt: 1000 },
      'dead-drama': { presetId: 'dead-drama', status: 'timeout', latencyMs: null, checkedAt: 1000 },
    };

    const ranked = rankSmartOnboardingRecommendations(
      'drama',
      [guangsu, dramaTimeout, dramaFast, manjuFast],
      probes
    );

    expect(ranked.map((r) => r.preset.id)).toEqual(['360zy-drama', 'lzi-manju', 'guangsu-manju']);
    expect(ranked[0]?.isFastest).toBe(true);

    // 若官方加权让首卡排第一但原始耗时略高于下方源，则不误标「实测最快」（避免与毫秒数矛盾）
    const officialDrama = makePreset({
      id: 'official-drama',
      name: '官方短剧',
      mediaKind: 'drama',
      categoryId: 'drama_hot',
      officialBadge: true,
      videoQuality: 'premium',
    });
    const weightedRanked = rankSmartOnboardingRecommendations(
      'drama',
      [officialDrama, dramaFast, manjuFast],
      {
        'official-drama': { presetId: 'official-drama', status: 'online', latencyMs: 260, checkedAt: 1000 },
        '360zy-drama': { presetId: '360zy-drama', status: 'online', latencyMs: 220, checkedAt: 1000 },
        'lzi-manju': { presetId: 'lzi-manju', status: 'online', latencyMs: 320, checkedAt: 1000 },
      }
    );
    expect(weightedRanked[0]?.preset.id).toBe('official-drama');
    expect(weightedRanked[0]?.isFastest).toBe(false);
  });

  it('MacCMS 探测自动改用轻量 ac=list&pg=1 接口并识别 Cloudflare 拦截页与缓存命中', async () => {
    const preset = makePreset({
      id: 'demo-vod',
      name: '演示片源',
      catalogUrl: 'https://demo.example.com/api.php/provide/vod/?ac=detail&t=1',
    });

    const req = buildLightweightProbeRequest(preset, { disableAutoProxy: true });
    expect(req.url).toContain('ac=list');
    expect(req.url).toContain('pg=1');

    let clock = 1000;
    const fetchMock = vi.fn(async () => {
      clock += 185;
      return new Response('{"code":1,"class":[{"type_id":1,"type_name":"电影"}]}', { status: 200 });
    });

    const first = await probeSingleOnboardingPreset(preset, {
      fetchImpl: fetchMock,
      now: () => clock,
    });
    expect(first.status).toBe('online');
    expect(first.latencyMs).toBe(185);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 5 分钟缓存内不再重复发请求
    const cached = await probeSingleOnboardingPreset(preset, {
      fetchImpl: fetchMock,
      now: () => clock + 5000,
    });
    expect(cached.latencyMs).toBe(185);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Cloudflare 拦截页即便返回 200 也必须判为 offline
    const blockedPreset = makePreset({ id: 'cf-blocked', name: '拦截源' });
    const cfFetch = vi.fn(async () => new Response('<html><title>Just a moment...</title></html>', { status: 200 }));
    const blocked = await probeSingleOnboardingPreset(blockedPreset, {
      fetchImpl: cfFetch,
      forceRefresh: true,
    });
    expect(blocked.status).toBe('offline');
  });

  it('并发测速支持增量回调并输出清晰分档徽章文案', async () => {
    const a = makePreset({ id: 'fast-a', name: '源A' });
    const b = makePreset({ id: 'bad-b', name: '源B' });
    const updates: number[] = [];

    const map = await probeOnboardingChannelPresets('video', [a, b], {
      fetchImpl: async (url) => {
        if (url.includes('fast-a')) {
          return new Response('{"code":1,"list":[]}', { status: 200 });
        }
        return new Response('server error', { status: 502 });
      },
      onUpdate: (partial) => updates.push(Object.keys(partial).length),
    });

    expect(updates.length).toBe(2);
    expect(map['fast-a']?.status).toBe('online');
    expect(map['bad-b']?.status).toBe('offline');

    expect(formatSourceProbePill(null, true)).toEqual({ label: '测速中…', tone: 'probing' });
    expect(formatSourceProbePill({ presetId: 'a', status: 'online', latencyMs: 240, checkedAt: 1 }, false)).toEqual({
      label: '极速 240ms',
      tone: 'fast',
    });
    expect(formatSourceProbePill({ presetId: 'a', status: 'online', latencyMs: 920, checkedAt: 1 }, false)).toEqual({
      label: '畅通 920ms',
      tone: 'good',
    });
    expect(formatSourceProbePill({ presetId: 'a', status: 'online', latencyMs: 2150, checkedAt: 1 }, false)).toEqual({
      label: '可用 2.2s',
      tone: 'slow',
    });
    expect(formatSourceProbePill({ presetId: 'a', status: 'timeout', latencyMs: null, checkedAt: 1 }, false)).toEqual({
      label: '连接超时',
      tone: 'offline',
    });
  });

  it('probeAddedSourceConfig 支持书源与自定义源轻量实测并命中 5 分钟缓存', async () => {
    let clock = 2000;
    const bookSrc = {
      id: 'custom-book-1',
      name: '我的成长书库',
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'none' as const,
      enabled: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const fetchMock = vi.fn(async () => {
      clock += 94;
      return new Response('{"books":[{"id":"1"}]}', { status: 200 });
    });

    const res = await probeAddedSourceConfig(bookSrc, 'book', undefined, {
      fetchImpl: fetchMock,
      now: () => clock,
    });
    expect(res.status).toBe('online');
    expect(res.latencyMs).toBe(94);
    expect(getCachedAddedSourceProbe(bookSrc, undefined, clock + 1000)?.latencyMs).toBe(94);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('probeAddedSourcesInPool 严格限制并发槽位（<=4），避免几十个源挤爆同域连接池误判超时', async () => {
    const sources = Array.from({ length: 12 }, (_, idx) => ({
      id: `v-${idx}`,
      name: `片源 ${idx}`,
      catalogUrl: `https://v${idx}.example.com/api.php/provide/vod/?ac=detail`,
      authType: 'none' as const,
      enabled: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    }));

    let inFlight = 0;
    let peakInFlight = 0;
    const progress: number[] = [];

    const map = await probeAddedSourcesInPool(sources, 'video', () => undefined, {
      concurrency: 4,
      forceRefresh: true,
      fetchImpl: async () => {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 15));
        inFlight -= 1;
        return new Response('{"code":1,"list":[]}', { status: 200 });
      },
      onItemResult: (_src, _res, done) => progress.push(done),
    });

    expect(peakInFlight).toBeLessThanOrEqual(4);
    expect(Object.keys(map)).toHaveLength(12);
    expect(Object.values(map).every((item) => item.status === 'online')).toBe(true);
    expect(progress[progress.length - 1]).toBe(12);
  });

  it('四大频道测速结果与按速排序标记可持久化恢复，关闭重开或重启后不恢复默认排序', async () => {
    const store = new Map<string, string>();
    const prevLocalStorage = (globalThis as { localStorage?: Storage }).localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, val: string) => {
          store.set(key, val);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
    });

    try {
      clearSourceProbeCacheForTest();
      let clock = 1_700_000_000_000;
      const channels = ['book', 'comic', 'video', 'drama'] as const;

      for (const ch of channels) {
        const src = {
          id: `${ch}-1`,
          name: `${ch} 测试源`,
          catalogUrl: `https://${ch}.example.com/catalog.json`,
          authType: 'none' as const,
          enabled: true,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        };
        await probeAddedSourcesInPool([src], ch, () => undefined, {
          forceRefresh: true,
          now: () => clock,
          fetchImpl: async () => {
            clock += 160;
            return new Response('{"code":1,"list":[],"books":[{"id":"1"}],"items":[]}', {
              status: 200,
            });
          },
        });
        expect(hasPersistedChannelSpeedSort(ch)).toBe(true);
      }

      // 模拟关闭抽屉 / 重启应用：彻底清空内存态，仅从本地持久化恢复
      resetSourceProbeMemoryForTest();

      for (const ch of channels) {
        const src = {
          id: `${ch}-1`,
          name: `${ch} 测试源`,
          catalogUrl: `https://${ch}.example.com/catalog.json`,
          authType: 'none' as const,
          enabled: true,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        };
        expect(hasPersistedChannelSpeedSort(ch)).toBe(true);
        // 即使超过 5 分钟（例如 2 小时后重新打开），持久化排序测速结果依然可用
        const persisted = getPersistedAddedSourceProbe(src, undefined, clock + 2 * 60 * 60 * 1000);
        expect(persisted?.status).toBe('online');
        expect(persisted?.latencyMs).toBe(160);
      }

      markChannelSpeedSorted('video', false);
      resetSourceProbeMemoryForTest();
      expect(hasPersistedChannelSpeedSort('video')).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: prevLocalStorage,
      });
    }
  });
});
