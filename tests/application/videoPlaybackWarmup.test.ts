import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  pickTargetEpisodeForWarmup,
  resolvePlaybackEpisode,
  schedulePlaybackWarmup,
  warmEpisode,
  warmNextDramaCandidate,
  warmVideoChannelCatalog,
  warmVideoPlaybackTarget,
  type WarmableVideoItem,
} from '../../src/components/video/videoPlaybackWarmup';
import {
  clearPrefetchCacheForTest,
  lookupPrefetchedHlsResource,
  prefetchNextEpisodeManifest,
} from '../../src/components/video/videoPlaybackTuning';
import {
  buildFanqieSeriesPlaceholder,
  clearFanqieManjuCache,
  peekResolvedFanqiePlaybackUrl,
} from '../../src/infrastructure/video/fanqieDramaSource';
import {
  buildHuangguoPlaybackPlaceholder,
  clearHuangguoPlaybackCache,
} from '../../src/infrastructure/video/huangguoDramaSource';

function makeVodItem(id: string, urls: string[]): WarmableVideoItem {
  return {
    id,
    lines: [
      {
        id: 'line-1',
        episodes: urls.map((url, idx) => ({
          id: `${id}-ep-${idx + 1}`,
          title: `第${idx + 1}集`,
          url,
        })),
      },
    ],
  };
}

describe('videoPlaybackWarmup 播放全链路预热调度', () => {
  beforeEach(() => {
    clearPrefetchCacheForTest();
    clearFanqieManjuCache();
    clearHuangguoPlaybackCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('pickTargetEpisodeForWarmup 优先匹配续播记录中的集数，否则回退第 1 集', () => {
    const video = makeVodItem('v1', [
      'https://cdn.example.com/v1/ep1.m3u8',
      'https://cdn.example.com/v1/ep2.m3u8',
      'https://cdn.example.com/v1/ep3.m3u8',
    ]);
    expect(pickTargetEpisodeForWarmup(video)?.id).toBe('v1-ep-1');
    expect(
      pickTargetEpisodeForWarmup(video, { lineId: 'line-1', episodeId: 'v1-ep-3' })?.id
    ).toBe('v1-ep-3');
    expect(
      pickTargetEpisodeForWarmup(video, { lineId: 'line-1', episodeIndex: 1 })?.id
    ).toBe('v1-ep-2');
    expect(
      pickTargetEpisodeForWarmup(video, { lineId: 'line-1', episodeTitle: '第2集' })?.id
    ).toBe('v1-ep-2');
  });

  it('warmVideoPlaybackTarget 在点击影片瞬间立刻发起目标集 m3u8 预热且不提前阻塞拉取切片 body', async () => {
    const video = makeVodItem('vod-1', [
      'https://cdn.example.com/ep1/index.m3u8',
      'https://cdn.example.com/ep2/index.m3u8',
    ]);
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('index.m3u8')) {
        return {
          ok: true,
          text: async () => '#EXTM3U\n#EXTINF:2,\nseg0.ts\n#EXTINF:2,\nseg1.ts\n',
        };
      }
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(16) };
    });
    vi.stubGlobal('fetch', fetchMock);

    warmVideoPlaybackTarget(video, { lineId: 'line-1', episodeIndex: 1 });
    await new Promise((r) => setTimeout(r, 30));

    const called = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(called).toEqual(['https://cdn.example.com/ep2/index.m3u8']);
  });

  it('warmNextDramaCandidate 对下一部普通短剧仅预热 m3u8 清单而不下载分片，节省带宽', async () => {
    const nextDrama = makeVodItem('d2', ['https://cdn.example.com/drama2/ep1.m3u8']);
    const fetchMock = vi.fn(async (_url: string) => ({
      ok: true,
      text: async () => '#EXTM3U\n#EXTINF:2,\nseg0.ts\n',
    }));
    vi.stubGlobal('fetch', fetchMock);

    warmNextDramaCandidate(nextDrama);
    await new Promise((r) => setTimeout(r, 30));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://cdn.example.com/drama2/ep1.m3u8');
  });

  it.each(['manifest', 'segment', 'unknown-size'])('点击已解析的动态剧集时同步接管在途资源 %s', async (kind) => {
    const url = buildHuangguoPlaybackPlaceholder('100001', 2);
    const manifest = 'https://fixture.example/ep2.m3u8';
    const asset = kind === 'manifest' ? manifest : 'https://fixture.example/s0.ts';
    const text = '#EXTM3U\n#EXTINF:2,\ns0.ts\n#EXT-X-ENDLIST';
    const resource = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<AbortSignal | null | undefined>();
    const fetchMock = vi.fn(async (path: string, init: RequestInit) => {
      if (path === asset) {
        started.resolve(init.signal);
        return resource.promise;
      }
      if (path === manifest) return new Response(text);
      return Response.json({ data: { streams: { main: manifest } } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const resolved = await resolvePlaybackEpisode(url);
    const previous = new AbortController();
    const preload = prefetchNextEpisodeManifest(resolved, { signal: previous.signal });
    const signal = await started.promise;
    warmEpisode(url, true);
    previous.abort();
    const interrupted = signal?.aborted;
    const result = lookupPrefetchedHlsResource(asset, kind === 'manifest' ? 'text' : 'arraybuffer');
    resource.resolve(new Response(kind === 'manifest' ? text : new Uint8Array([1, 2, 3]), {
      headers: kind === 'segment' ? { 'content-length': '3' } : undefined,
    }));
    await preload;
    expect(interrupted).toBe(false);
    // 未知长度仍交还流式播放器，避免等待过大的分片。
    if (kind === 'unknown-size') expect(await result).toBeNull();
    else expect((await result)?.data).toBeDefined();
    expect(fetchMock.mock.calls.filter(([path]) => path === asset)).toHaveLength(1);
  });

  it('非末集不反复解析下一部的短效播放链接，末集才预热播放清单', async () => {
    const url = buildHuangguoPlaybackPlaceholder('100001', 1);
    const next = makeVodItem('100001', [url]);
    const main = 'https://fixture.example/next.m3u8';
    const fetchMock = vi.fn(async (path: string) => path === main
      ? new Response('#EXTM3U\n#EXT-X-ENDLIST')
      : Response.json({ data: { streams: { main } } }));
    vi.stubGlobal('fetch', fetchMock);
    warmNextDramaCandidate(next, { isWeb: true, warmSegments: false });
    warmNextDramaCandidate(next, { isWeb: false, warmSegments: false });
    expect(fetchMock).not.toHaveBeenCalled();
    warmNextDramaCandidate(next, { isWeb: true, warmSegments: true });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1]?.[0]).toBe(main);
  });

  it('连续切集优先准备下一集，末集之前不重复请求邻剧的分集列表', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('window', { location: { origin: 'http://localhost:8081' } });
      const next = makeVodItem('100001', [buildFanqieSeriesPlaceholder('100001', 1)]);
      const nextUrl = 'https://fixture.example/b.m3u8';
      const episodes = makeVodItem('1', ['https://fixture.example/a.m3u8', nextUrl]).lines[0]?.episodes;
      if (!episodes) throw new Error('测试数据缺少播放列表');
      const fetchMock = vi.fn(async (_url: string) => new Response('#EXTM3U\n#EXT-X-ENDLIST'));
      vi.stubGlobal('fetch', fetchMock);
      const cancel = schedulePlaybackWarmup({ episodes, currentIndex: 0, nextDrama: next, isWeb: true, forceProxy: false });
      await vi.advanceTimersByTimeAsync(350);
      cancel?.();
      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([nextUrl]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('末集按下一部观看记录提前解析红果地址，避免切剧后再等一次解析', async () => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost:8081' } });
    const id = '100001';
    const firstUrl = buildFanqieSeriesPlaceholder(id, 1);
    const secondUrl = buildFanqieSeriesPlaceholder(id, 2);
    const next = makeVodItem(id, [firstUrl, secondUrl]);
    const episode = next.lines[0]?.episodes[1];
    if (!episode) throw new Error('测试数据缺少第二集');
    const fetchMock = vi.fn(async (path: string) => path.includes('/manga/videos/')
      ? Response.json({ data: { item_data_list: [{ item_id: '200001' }, { item_id: '200002' }] } })
      : Response.json({ video_url: '/src/200002.mp4' }));
    vi.stubGlobal('fetch', fetchMock);
    warmNextDramaCandidate(next, { isWeb: true, warmSegments: true, episode });
    await vi.waitFor(() => expect(peekResolvedFanqiePlaybackUrl(secondUrl)).toContain('/src/200002.mp4'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toContain('/api/v1/videos/200002');
    expect(peekResolvedFanqiePlaybackUrl(firstUrl)).toBeNull();
  });

  it('省流量模式打开目录时不主动访问分集服务', () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    vi.stubGlobal('window', { location: { origin: 'http://localhost:8081' } });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    warmVideoChannelCatalog([makeVodItem('100001', [buildFanqieSeriesPlaceholder('100001', 1)])], { isWeb: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('warmVideoChannelCatalog 对红果短剧目录仅预拉首部推荐剧的分集目录 JSON', async () => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost:8081' } });
    const d1 = makeVodItem('7716027118269778969', [buildFanqieSeriesPlaceholder('7716027118269778969', 1)]);
    const d2 = makeVodItem('7716027118269778970', [buildFanqieSeriesPlaceholder('7716027118269778970', 1)]);
    const fetchMock = vi.fn(async (_url: string) => ({
      ok: true,
      text: async () => JSON.stringify({ data: { item_data_list: [{ item_id: '7716029213534325784', title: '第1集' }] } }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    warmVideoChannelCatalog([d1, d2]);
    await new Promise((r) => setTimeout(r, 30));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/__fqapi/api/v1/manga/videos/7716027118269778969');
  });
});
