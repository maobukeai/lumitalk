import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  pickTargetEpisodeForWarmup,
  warmNextDramaCandidate,
  warmVideoChannelCatalog,
  warmVideoPlaybackTarget,
  type WarmableVideoItem,
} from '../../src/components/video/videoPlaybackWarmup';
import { clearPrefetchCacheForTest } from '../../src/components/video/videoPlaybackTuning';
import {
  buildFanqieSeriesPlaceholder,
  clearFanqieManjuCache,
} from '../../src/infrastructure/video/fanqieDramaSource';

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

  it('warmVideoPlaybackTarget 在点击影片瞬间立刻发起目标集 m3u8 与首片预热', async () => {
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
    expect(called).toEqual([
      'https://cdn.example.com/ep2/index.m3u8',
      'https://cdn.example.com/ep2/seg0.ts',
      'https://cdn.example.com/ep2/seg1.ts',
    ]);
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
