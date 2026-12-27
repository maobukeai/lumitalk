import { afterEach, describe, expect, it, vi } from 'vitest';
import { CURATED_VIDEO_SOURCE_PRESETS, getCuratedPresetsByMediaKind } from '../../src/content/curatedBookSources';
import {
  clearM3uPlaylistCache,
  fetchM3uCatalog,
  IPTV_UNIFIED_CATALOG_URL,
  IPTV_UNIFIED_SECTIONS,
  parseM3uPlaylist,
} from '../../src/infrastructure/video/m3uPlaylistClient';
import { getVerifiedIptvChannels, JIMOHUAXUE_CN_ALL_URL } from '../../src/infrastructure/video/verifiedIptvChannels';
import { loadVideoFirstPage } from '../../src/application/videoCatalogLoad';
import { clearVideoCatalogSnapshots, loadVideoCatalogSnapshot, type VideoCatalogSnapshot } from '../../src/infrastructure/video/videoCatalogCache';

const taiwan = new URL('https://iptv-org.github.io/iptv/countries/tw.m3u');

afterEach(() => {
  clearM3uPlaylistCache();
  clearVideoCatalogSnapshots();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function singleVerifiedChannel(catalogUrl: string) {
  const [id, stream] = getVerifiedIptvChannels(new URL(catalogUrl))![0]!;
  return new Response(`#EXTM3U\n#EXTINF:-1 tvg-id="${id}",${id}\n${stream}`);
}

describe('verified curated IPTV quality', () => {
  it('慢分组不阻塞可播放频道，预览不写盘，最终按原始分组顺序归并', async () => {
    vi.useFakeTimers();
    const first = Promise.withResolvers<Response>();
    const [fastUrl, fastLabel] = IPTV_UNIFIED_SECTIONS[1]!;
    const previews: VideoCatalogSnapshot[] = [];
    const results: VideoCatalogSnapshot[] = [];
    const pending = loadVideoFirstPage({
      catalogUrl: IPTV_UNIFIED_CATALOG_URL, cacheKey: 'test::', skipCategories: false,
      fetchImpl: async (url) => url === IPTV_UNIFIED_CATALOG_URL ? first.promise :
        url === fastUrl ? singleVerifiedChannel(url) : new Response('#EXTM3U\n'),
    }, (page) => results.push(page), vi.fn(), (page) => previews.push(page));
    await vi.advanceTimersByTimeAsync(65);
    expect(previews).toHaveLength(1);
    expect(previews[0]?.items[0]?.category).toBe(fastLabel);
    expect(previews[0]?.partial).toBe(true);
    expect(previews[0]?.nextPage).toBeNull();
    expect(results).toHaveLength(0);
    expect(loadVideoCatalogSnapshot('test::')).toBeNull();
    first.resolve(singleVerifiedChannel(IPTV_UNIFIED_CATALOG_URL));
    await pending;
    expect(results[0]?.items.map((item) => item.category)).toEqual(['中国电视', fastLabel]);
    expect(loadVideoCatalogSnapshot('test::')?.items).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(65);
    expect(previews).toHaveLength(1);
  });

  it('搜索和首页同时加载同一直播表，只下载一次并允许独立取消', async () => {
    const request = Promise.withResolvers<Response>();
    const fetchMock = vi.fn((_url: string, _options?: RequestInit) => request.promise);
    vi.stubGlobal('fetch', fetchMock);
    const catalogUrl = 'https://channels.example/live.m3u';
    const caller = new AbortController();
    const first = fetchM3uCatalog({ catalogUrl, signal: caller.signal });
    const search = fetchM3uCatalog({ catalogUrl, query: '新闻' });
    caller.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
    request.resolve(new Response('#EXTM3U\n#EXTINF:-1,晚间新闻\nhttps://news.example/live.m3u8'));
    expect((await search).items[0]?.title).toBe('晚间新闻');
  });

  it('returns working groups before the overall timeout and retries only a missing section on refresh', async () => {
    vi.useFakeTimers();
    const [slowUrl, slowLabel] = IPTV_UNIFIED_SECTIONS[1]!;
    let recovered = false;
    let timedOutSignal: AbortSignal | null | undefined;
    const fetchImpl = vi.fn(async (url: string, options?: RequestInit) => {
      if (url === slowUrl && !recovered) {
        timedOutSignal = options?.signal;
        // Some transports ignore abort. The section deadline must still settle.
        return new Promise<Response>(() => {});
      }
      if (url === IPTV_UNIFIED_CATALOG_URL || url === slowUrl) return singleVerifiedChannel(url);
      return new Response('#EXTM3U\n');
    });

    const partial = fetchM3uCatalog({ catalogUrl: IPTV_UNIFIED_CATALOG_URL, fetchImpl });
    let returned = false;
    void partial.then(() => { returned = true; });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(returned).toBe(true);
    const partialCatalog = await partial;
    expect(partialCatalog.categories?.map((category) => category.label)).toEqual(['中国电视']);
    expect(partialCatalog.unavailableSections).toEqual([slowLabel]);
    expect(partialCatalog.nextPage).toBeNull();
    expect(timedOutSignal?.aborted).toBe(true);

    recovered = true;
    const refreshed = await fetchM3uCatalog({ catalogUrl: IPTV_UNIFIED_CATALOG_URL, fetchImpl });
    expect(refreshed.categories?.map((category) => category.label)).toEqual(['中国电视', slowLabel]);
    expect(refreshed.total).toBe(2);
    expect(refreshed.unavailableSections).toBeUndefined();
    expect(fetchImpl.mock.calls.filter(([url]) => url === IPTV_UNIFIED_CATALOG_URL)).toHaveLength(1);
    expect(fetchImpl.mock.calls.filter(([url]) => url === slowUrl)).toHaveLength(2);
  });

  it('propagates caller cancellation to every pending unified section', async () => {
    const caller = new AbortController();
    const signals: AbortSignal[] = [];
    const fetchImpl = vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.signal) signals.push(options.signal);
      return new Promise<Response>(() => {});
    });
    const pending = fetchM3uCatalog({
      catalogUrl: IPTV_UNIFIED_CATALOG_URL,
      fetchImpl,
      signal: caller.signal,
    });
    const cancelled = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    caller.abort();
    await cancelled;
    expect(signals).toHaveLength(IPTV_UNIFIED_SECTIONS.length);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it('projects only the exact reviewed channel and labels it from the measured track', () => {
    const [tvgId, url] = getVerifiedIptvChannels(taiwan)!.find((track) => track[3] === 720)!;
    const playlist = [
      '#EXTM3U',
      `#EXTINF:-1 tvg-id="${tvgId}" group-title="Replacement",Same ID (4K)`,
      'https://new-stream.example.com/watch.m3u8',
      '#EXTINF:-1 tvg-id="wrong-id" group-title="Imitation",Same URL (1080p)',
      url,
      `#EXTINF:-1 tvg-id="${tvgId}" group-title="General",Verified Station 4K (2160p)`,
      url,
    ].join('\n');

    const catalog = parseM3uPlaylist(playlist, taiwan, { query: '720p' });
    expect(catalog.total).toBe(1);
    expect(catalog.categories?.map((category) => category.label)).toEqual(['General']);
    expect(catalog.items[0]).toMatchObject({ title: 'Verified Station', remarks: '直播 · 720p' });
    expect(catalog.items[0]?.lines[0]?.episodes[0]?.url).toBe(url);
    expect(parseM3uPlaylist(playlist, taiwan, { page: 2 }).items).toEqual([]);
    expect(parseM3uPlaylist(playlist, taiwan, { query: '2160p' }).items).toEqual([]);
    expect(parseM3uPlaylist(playlist, taiwan, { query: '4K' }).items).toEqual([]);

    const custom = parseM3uPlaylist(playlist, new URL('https://user.example.com/private.m3u'));
    expect(custom.total).toBe(2);
    expect(custom.unavailableSections).toBeUndefined();
    expect(custom.items[0]).toMatchObject({ title: 'Same ID (4K)', remarks: '直播 · 4K' });
  });

  it('allows dynamic aggregated live catalogs to pass new HTTPS channels and merge backup lines', () => {
    const dynamicUrl = new URL(JIMOHUAXUE_CN_ALL_URL);
    const playlist = [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="CCTV1.cn" group-title="央视频道",CCTV-1 综合 [1080p]',
      'https://shangyan-livod-cdn.cmsrict.com/gitv_live/G_CCTV-1-HQ/G_CCTV-1-HQ.m3u8',
      '#EXTINF:-1 tvg-id="CCTV1.cn" group-title="央视频道",CCTV-1 [720p]',
      'https://backup.example.com/cctv1/index.m3u8',
      '#EXTINF:-1 tvg-id="CCTV14.cn" group-title="央视频道",CCTV-4 [1080p]',
      'https://live.example.com/cctv4/index.m3u8',
      '#EXTINF:-1 tvg-id="CCTV14.cn" group-title="央视频道",CCTV-14 少儿 [1080p]',
      'https://live.example.com/cctv14/index.m3u8',
      '#EXTINF:-1 tvg-id="NewSat.cn" group-title="卫视频道",新上线卫视 [1080p]',
      'https://live.example.com/new_sat/index.m3u8',
      '#EXTINF:-1 tvg-id="BSTV.hk" group-title="港澳台",BSTV (India) [720p]',
      'https://live.example.com/bstv-india/index.m3u8',
      '#EXTINF:-1 tvg-id="GoodTV.tw" group-title="港澳台",Good TV (Taiwan) [720p]',
      'https://live.example.com/goodtv-tw/index.m3u8',
      '#EXTINF:-1 tvg-id="HttpOnly.cn" group-title="卫视频道",明文HTTP台 [1080p]',
      'http://insecure.example.com/live.m3u8',
    ].join('\n');

    const catalog = parseM3uPlaylist(playlist, dynamicUrl);
    expect(catalog.total).toBe(5);
    expect(catalog.categories?.map((c) => c.label)).toEqual(['央视频道', '卫视频道', '港澳台']);
    expect(catalog.items.map((item) => item.title)).toEqual([
      'CCTV-1 综合',
      'CCTV-4',
      'CCTV-14 少儿',
      '新上线卫视',
      'Good TV (Taiwan)',
    ]);
    expect(catalog.items[0]?.lines.map((line) => line.label)).toEqual(['线路 1 · 1080p', '线路 2 · 720p']);
    expect(catalog.items[0]?.remarks).toBe('直播 · 1080p');
    expect(catalog.items[2]?.lines[0]?.episodes[0]?.url).toBe('https://live.example.com/cctv14/index.m3u8');
    expect(catalog.items[3]?.remarks).toBe('直播 · 1080p');
  });

  it('keeps each curated public IPTV preset tied to enough measured HD channels', () => {
    const presets = CURATED_VIDEO_SOURCE_PRESETS.filter((preset) =>
      preset.videoProtocol === 'm3u_iptv' && preset.adapterStatus === 'ready');
    expect(presets.length).toBeGreaterThan(0);
    for (const preset of presets) {
      const channels = getVerifiedIptvChannels(new URL(preset.catalogUrl)) ?? [];
      expect(channels.length, preset.id).toBeGreaterThanOrEqual(2);
      expect(preset.videoQuality, preset.id).toMatch(/^(hd|premium)$/);
      for (const [, stream, width, height] of channels) {
        const premium = preset.videoQuality === 'premium';
        expect(new URL(stream).protocol).toBe('https:');
        expect(Math.max(width, height)).toBeGreaterThanOrEqual(premium ? 1920 : 1280);
        expect(Math.min(width, height)).toBeGreaterThanOrEqual(premium ? 1080 : 720);
      }
    }
  });

  it('keeps unverified 4K channels and retired lists out of discovery', () => {
    const discovery = getCuratedPresetsByMediaKind('video');
    const chinese = discovery.find((preset) => preset.id === 'iptv-cn-public')!;
    expect(chinese.videoResolutions).toEqual(['4K', '1080p', '720p']);
    expect(discovery.some((preset) => preset.videoResolutions?.includes('4K'))).toBe(true);
    expect(IPTV_UNIFIED_SECTIONS.map(([url]) => new URL(url).pathname)).toEqual([
      '/iptv/countries/cn.m3u',
      '/iptv/languages/zho.m3u',
      '/iptv/countries/tw.m3u',
    ]);
    const china = new URL(chinese.catalogUrl);
    const text = '#EXTM3U\n#EXTINF:-1 tvg-id="GuizhouTV.cn@SD",Guizhou TV (2160p)\nhttps://public.example.com/live.m3u8';
    expect(parseM3uPlaylist(text, china).items).toHaveLength(0);
    expect(discovery.some((preset) => preset.id === 'iptv-animation' || preset.id === 'iptv-tw-public')).toBe(false);
    expect(CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.id === 'iptv-animation')?.adapterStatus).toBe('preview_only');
  });
});
