import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getCuratedVideoQuality,
  getCuratedVideoResolutions,
  getVideoSourceAccess,
  hasPlayableVideoItems,
} from '../../src/application/videoSourceAccess';
import { getVideoSourceSections } from '../../src/application/videoSourceSections';
import { probeAddedSourcesInPool } from '../../src/application/sourceRecommendationEngine';
import {
  CURATED_VIDEO_SOURCE_PRESETS,
  getCuratedPresetsByMediaKind,
  isAdultCuratedSource,
} from '../../src/content/curatedBookSources';
import {
  clearMacCmsCategoryCache,
  fetchMacCmsCategories,
  fetchMacCmsCatalog,
  isMacCmsCatalogUrl,
} from '../../src/infrastructure/video/macCmsClient';
import {
  clearM3uPlaylistCache,
  fetchM3uCatalog,
  fetchVideoSourceCatalog,
  isM3uPlaylistUrl,
  parseM3uPlaylist,
} from '../../src/infrastructure/video/m3uPlaylistClient';
import {
  clearVideoWatchHistory,
  getVideoWatchRecord,
  loadVideoWatchHistory,
  removeVideoWatchRecord,
  saveVideoWatchRecord,
  updateVideoSeriesPrefs,
} from '../../src/infrastructure/video/videoWatchHistory';
import { classifyVideoDimensions, selectBestHlsLevel, selectHdHlsLevels } from '../../src/infrastructure/video/videoResolution';

const catalogUrl = 'https://catalog.example/api.php/provide/vod/?ac=list&t=7';
const m3uCatalogUrl = 'https://iptv-org.github.io/iptv/countries/cn.m3u';

afterEach(() => {
  clearM3uPlaylistCache();
  clearMacCmsCategoryCache();
  clearVideoWatchHistory();
  vi.unstubAllGlobals();
});

describe('MacCMS video catalogs', () => {
  it('reads only the class list for the source switcher and reuses it across category URLs', async () => {
    const fetchImpl = vi.fn(async (_url: string) => new Response(JSON.stringify({
      code: 1, class: [{ type_id: 4, type_name: '动漫' }, { type_id: 23, type_pid: 4, type_name: '国产动漫' }],
    })));
    const categories = await fetchMacCmsCategories({ catalogUrl, fetchImpl });
    expect(categories).toEqual([
      { id: '4', label: '动漫', adult: false },
      { id: '23', label: '国产动漫', parentId: '4', adult: false },
    ]);
    expect(await fetchMacCmsCategories({ catalogUrl: catalogUrl.replace('t=7', 't=4'), fetchImpl })).toEqual(categories);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(new URL(fetchImpl.mock.calls[0]![0]).search).toBe('?ac=list&pg=1');
    const controller = new AbortController();
    controller.abort();
    expect(await fetchMacCmsCategories({ catalogUrl, fetchImpl, signal: controller.signal })).toBeNull();
  });

  it('recognizes an existing adult favorite by its endpoint and leaves unadapted sources as favorites', () => {
    const ready = CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.videoProtocol === 'mac_cms' && preset.adult)!;
    const preview = CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.id === 'fhzy-adult-vod')!;
    const oldSavedUrl = new URL(ready.catalogUrl);
    oldSavedUrl.search = '';
    expect(getVideoSourceAccess({ ...ready, catalogUrl: oldSavedUrl.toString() })).toEqual({
      canBrowse: true,
      adult: true,
      protocol: 'mac_cms',
    });
    expect(getVideoSourceAccess(preview)).toEqual({ canBrowse: false, adult: true, protocol: null });
    expect(getVideoSourceAccess({ ...ready, authType: 'bearer' })).toEqual({
      canBrowse: false,
      adult: true,
      protocol: null,
    });
    expect(getVideoSourceAccess({ mediaKind: 'video', authType: 'none', catalogUrl })).toEqual({
      canBrowse: true,
      adult: false,
      protocol: 'mac_cms',
    });
    expect(getVideoSourceAccess({
      mediaKind: 'video',
      authType: 'none',
      catalogUrl: 'https://api.juliang.live/api/provide/vod/?ac=detail',
    })).toEqual({
      canBrowse: true,
      adult: false,
      protocol: 'mac_cms',
    });
  });

  it('recognizes a dedicated adult category without tagging the rest of the same source', () => {
    const general = CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.id === 'hhzy-vod')!;
    const adult = CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.id === 'hhzy-adult-category-vod')!;
    expect(getVideoSourceAccess(general)).toEqual({ canBrowse: true, adult: false, protocol: 'mac_cms' });
    expect(getVideoSourceAccess(adult)).toEqual({ canBrowse: false, adult: true, protocol: null });
    const manualUrl = new URL(general.catalogUrl);
    manualUrl.searchParams.set('t', '08');
    expect(getVideoSourceAccess({ ...general, catalogUrl: manualUrl.href })).toEqual({
      canBrowse: false,
      adult: true,
      protocol: null,
    });
  });

  it('assigns a quality tier to audited sources and checks actual video dimensions in either orientation', () => {
    const premium = CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.id === 'lebo-adult-vod')!;
    const mixedHd = CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.id === '360zy-vod')!;
    const restored = CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.id === 'guangsu-vod')!;
    const retired = CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.id === 'lovedan-vod')!;
    expect(getCuratedVideoQuality(premium)).toBe('premium');
    expect(getCuratedVideoQuality(mixedHd)).toBe('hd');
    expect(getCuratedVideoQuality(restored)).toBe('hd');
    expect(getCuratedVideoQuality(retired)).toBeUndefined();
    expect(getCuratedVideoQuality({ catalogUrl, mediaKind: 'video', authType: 'none' })).toBeUndefined();
    expect(classifyVideoDimensions(1280, 720)).toBe('hd');
    expect(classifyVideoDimensions(1080, 1920)).toBe('hd');
    expect(classifyVideoDimensions(1920, 1080)).toBe('hd');
    expect(classifyVideoDimensions(1280, 700)).toBe('sd');
    expect(classifyVideoDimensions(854, 480)).toBe('sd');
    expect(classifyVideoDimensions(0, 0)).toBe('unknown');
  });

  it('starts at the highest HLS rendition and keeps adaptive alternatives above the HD floor', () => {
    const levels = [
      { width: 640, height: 360 },
      { width: 1920, height: 1080 },
      { width: 0, height: 0 },
      { width: 2160, height: 3840 },
      { width: 1280, height: 720 },
      { width: 1280, height: 640 },
    ];
    const selection = selectHdHlsLevels(levels)!;
    expect(selection).toEqual({ remove: [5, 2, 0], start: 1 });
    const retained = [...levels];
    selection.remove.forEach((index) => retained.splice(index, 1));
    expect(retained[selection.start]).toBe(levels[3]);
    expect(retained).toEqual([levels[1], levels[3], levels[4]]);
    // A media playlist may not advertise its resolution. Verify its decoded size instead.
    expect(selectHdHlsLevels([{ width: 0, height: 0 }])).toBeNull();
  });

  it('picks the sharpest available HLS variant without discarding fallback levels', () => {
    expect(selectBestHlsLevel([
      { width: 640, height: 360 },
      { width: 960, height: 720 },
      { width: 854, height: 480 },
    ])).toBe(1);
    expect(selectBestHlsLevel([
      { width: 1280, height: 544 },
      { width: 1920, height: 816 },
      { width: 0, height: 0 },
    ])).toBe(1);
    expect(selectBestHlsLevel([{ width: 0, height: 0 }])).toBeNull();
    expect(selectBestHlsLevel([])).toBeNull();
  });

  it('grants access to verified IPTV M3U presets and custom HTTPS M3U playlists', () => {
    const iptvCn = CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.id === 'iptv-cn-public')!;
    const iptvMovies = CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.id === 'iptv-movies')!;
    const nasa = CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.id === 'nasa-space-videos')!;
    const retiredVod = CURATED_VIDEO_SOURCE_PRESETS.find((preset) => preset.id === 'lovedan-vod')!;

    expect(iptvCn.adapterStatus).toBe('ready');
    expect(iptvCn.videoProtocol).toBe('m3u_iptv');
    expect(getVideoSourceAccess(iptvCn)).toEqual({ canBrowse: true, adult: false, protocol: 'm3u_iptv' });
    expect(getVideoSourceAccess(iptvMovies)).toEqual({ canBrowse: false, adult: false, protocol: null });
    expect(getVideoSourceAccess({
      mediaKind: 'video',
      authType: 'none',
      catalogUrl: 'https://live.example.org/channels.m3u8',
    })).toEqual({ canBrowse: true, adult: false, protocol: 'm3u_iptv' });
    expect(getVideoSourceAccess({
      mediaKind: 'video',
      authType: 'bearer',
      catalogUrl: m3uCatalogUrl,
    })).toEqual({ canBrowse: false, adult: false, protocol: null });
    expect(getVideoSourceAccess(nasa)).toEqual({ canBrowse: false, adult: false, protocol: null });
    expect(getVideoSourceAccess(retiredVod)).toEqual({ canBrowse: false, adult: false, protocol: null });
  });

  it('loads and paginates a Chinese search with a public anonymous request', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({
      code: '1',
      page: '2',
      pagecount: '3',
      total: '29',
      list: [{ vod_id: 22, vod_name: '山河', type_name: '国产剧', vod_time: '2026-12-20 16:05:00' }],
    }));
    const result = await fetchMacCmsCatalog({ catalogUrl, page: 2, query: '山河 & 湖', fetchImpl });
    const [requestedUrl, init] = fetchImpl.mock.calls[0]!;
    const request = new URL(requestedUrl);
    expect(Object.fromEntries(request.searchParams)).toEqual({ ac: 'detail', pg: '2', t: '7', wd: '山河 & 湖' });
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error', headers: { Accept: 'application/json' } });
    expect(result).toMatchObject({ page: 2, pageCount: 3, total: 29, nextPage: 3 });
    expect(result.items[0]).toMatchObject({ id: '22', title: '山河', rating: 'general', updatedAt: '2026-12-20 16:05:00' });
  });

  it('parses categories, overrides t= via categoryId, and extracts extended video metadata', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({
      code: 1,
      page: 1,
      pagecount: 2,
      total: 40,
      class: [
        { type_id: 1, type_name: '电影' },
        { type_id: 2, type_name: '连续剧' },
        { type_id: 8, type_name: '伦理片' },
        { type_id: 10, type_name: '   ' },
      ],
      list: [{
        vod_id: 501,
        vod_name: '星际远航',
        type_id: 1,
        type_name: '科幻片',
        vod_actor: '张三, <b>李四</b>',
        vod_director: '王五 &amp; 赵六',
        vod_area: '中国大陆',
        vod_lang: '国语',
        vod_year: '2026',
        vod_remarks: 'HD中字',
      }],
    }));

    const result = await fetchMacCmsCatalog({ catalogUrl, categoryId: '12', fetchImpl });
    const requested = new URL(fetchImpl.mock.calls[0]![0]);
    expect(requested.searchParams.get('t')).toBe('12');
    expect(result.categories).toEqual([
      { id: '1', label: '电影', adult: false },
      { id: '2', label: '连续剧', adult: false },
      { id: '8', label: '伦理片', adult: true },
    ]);
    expect(result.items[0]).toMatchObject({
      id: '501',
      title: '星际远航',
      actors: '张三, 李四',
      director: '王五 & 赵六',
      area: '中国大陆',
      language: '国语',
      year: '2026',
      remarks: 'HD中字',
    });
  });

  it('routes Web localhost requests through /__dev_opds_proxy when fetchImpl is omitted and preserves direct fetch otherwise', async () => {
    const proxyOrigin = 'http://localhost:8081';
    vi.stubGlobal('window', { location: { origin: proxyOrigin } });

    const globalFetch = vi.fn(async function (this: unknown, url: string, init?: RequestInit) {
      expect(this).toBe(globalThis);
      const resp = Response.json({
        code: 1,
        page: 1,
        pagecount: 1,
        total: 1,
        class: [{ type_id: 1, type_name: '电影' }],
        list: [{ vod_id: 1, vod_name: '代理影片', type_name: '电影' }],
      });
      Object.defineProperty(resp, 'url', { value: url });
      expect(init?.redirect).toBe('follow');
      return resp;
    });
    vi.stubGlobal('fetch', globalFetch);

    const proxied = await fetchMacCmsCatalog({ catalogUrl });
    expect(proxied.items[0]?.title).toBe('代理影片');
    const calledUrl = new URL(globalFetch.mock.calls[0]![0]);
    expect(calledUrl.origin).toBe(proxyOrigin);
    expect(calledUrl.pathname).toBe('/__dev_opds_proxy');
    expect(calledUrl.searchParams.get('url')).toBe('https://catalog.example/api.php/provide/vod/?ac=detail&pg=1&t=7');

    // Explicit fetchImpl must stay direct with redirect: 'error' even on localhost Web
    const directFetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({
      code: 1,
      page: 1,
      pagecount: 1,
      total: 1,
      class: [{ type_id: 1, type_name: '电影' }],
      list: [{ vod_id: 2, vod_name: '直连影片', type_name: '电影' }],
    }));
    const direct = await fetchMacCmsCatalog({ catalogUrl, fetchImpl: directFetch });
    expect(direct.items[0]?.title).toBe('直连影片');
    expect(directFetch.mock.calls[0]![0]).toBe('https://catalog.example/api.php/provide/vod/?ac=detail&pg=1&t=7');
    expect(directFetch.mock.calls[0]![1]?.redirect).toBe('error');

    // Reject unexpected third-party response.url even when proxying
    vi.stubGlobal('fetch', vi.fn(async () => {
      const resp = Response.json({ code: 1, list: [] });
      Object.defineProperty(resp, 'url', { value: 'https://evil.example/api.php/provide/vod/' });
      return resp;
    }));
    await expect(fetchMacCmsCatalog({ catalogUrl })).rejects.toThrow('跳转到其他地址'.replace('跳转到', '跳转到了'));
  });

  it('pairs groups and episodes and keeps only direct public HLS and MP4 addresses', async () => {
    const result = await fetchMacCmsCatalog({
      catalogUrl,
      fetchImpl: async () => Response.json({
        code: 1, page: 1, limit: 20, total: 1,
        list: [{
          vod_id: 123,
          vod_name: '测试 &amp; 影片',
          vod_pic: '/upload/cover.jpg',
          vod_content: '<p>第一段</p><script>ignored()</script><p>第二段</p>',
          vod_play_from: '网页$$$公开线路$$$清晰线路',
          vod_play_url: [
            '外链$https://player.example/watch?url=https%3A%2F%2Fmedia.example%2Fa.m3u8',
            [
              '第1集$https://media.example/1.M3U8?v=1&amp;format=2',
              '第2集$https://media.example/2.mp4',
              '明文线路$http://media.example/3.mp4',
              '带凭证$https://alice:secret@media.example/a.mp4',
              '私有参数$https://media.example/a.m3u8?token=private',
              '内网$http://127.0.0.1/local.mp4',
              '非法协议$file:///local.mp4',
              '无效地址$https://media.example/a.mp4?value=%0d%0a',
            ].join('#'),
            'https://second.example/movie.mp4',
          ].join('$$$'),
        }],
      }),
    });

    expect(result).toMatchObject({ pageCount: 1, nextPage: null, items: [{
      title: '测试 & 影片',
      posterUrl: 'https://catalog.example/upload/cover.jpg',
      description: '第一段 第二段',
      lines: [
        { id: 'line-2', label: '公开线路', episodes: [
          { id: 'line-2-episode-1', title: '第1集', url: 'https://media.example/1.M3U8?v=1&format=2', contentType: 'hls' },
          { title: '第2集', url: 'https://media.example/2.mp4', contentType: 'progressive' },
        ] },
        { id: 'line-3', label: '清晰线路', episodes: [
          { id: 'line-3-episode-1', url: 'https://second.example/movie.mp4', contentType: 'progressive' },
        ] },
      ],
    }] });
  });

  it('applies source and category ratings, keeping unknown types explicit', async () => {
    const fetchImpl = async () => Response.json({
      code: 1,
      class: [{ type_id: '9', type_name: '成人 18+' }],
      list: [
        { vod_id: 11, vod_name: '类别识别', type_id: 9 },
        { vod_id: 12, vod_name: '混合分类', type_id_1: 9, type_name: '电影' },
        { vod_id: 13, vod_name: '网站分类', type_name: '伦理片' },
        { vod_id: 14, vod_name: '通常分类', type_name: '纪录片' },
        { vod_id: 15, vod_name: '未知分类', type_name: '专区' },
      ],
    });
    const regular = await fetchMacCmsCatalog({ catalogUrl, fetchImpl });
    const adult = await fetchMacCmsCatalog({ catalogUrl, adultSource: true, fetchImpl });

    expect(regular.items.map((video) => video.rating)).toEqual(['adult', 'adult', 'adult', 'general', 'unknown']);
    expect(adult.items.every((video) => video.rating === 'adult')).toBe(true);
  });

  it('rejects unsupported and credentialed sources before requesting a catalog', async () => {
    const fetchImpl = vi.fn();
    for (const url of [
      'http://catalog.example/api.php/provide/vod/',
      'https://catalog.example/playlist.m3u8',
      'https://catalog.example/api.php/provide/vod/?at=xml',
      'https://catalog.example/api.php/provide/vod/?pass=private',
      'https://catalog.example/api.php/provide/vod/?apiKey=private',
      'https://catalog.example/api.php/provide/vod/#label',
      'https://192.168.1.10/api.php/provide/vod/',
    ]) {
      expect(isMacCmsCatalogUrl(url)).toBe(false);
      await expect(fetchMacCmsCatalog({ catalogUrl: url, fetchImpl })).rejects.toThrow('HTTPS MacCMS');
    }
    expect(isMacCmsCatalogUrl(catalogUrl)).toBe(true);
    expect(isMacCmsCatalogUrl('https://api.1080zyku.com/inc/apijson.php?ac=detail&t=117')).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports unusable catalogs and oversized responses without leaking response text', async () => {
    await expect(fetchMacCmsCatalog({
      catalogUrl,
      fetchImpl: async () => new Response('private error details', { status: 403 }),
    })).rejects.toThrow('HTTP 403');
    await expect(fetchMacCmsCatalog({ catalogUrl, fetchImpl: async () => new Response('<html>not JSON</html>') }))
      .rejects.toThrow('JSON');
    await expect(fetchMacCmsCatalog({ catalogUrl, fetchImpl: async () => Response.json({ code: 0, list: [] }) }))
      .rejects.toThrow('有效的 MacCMS');
    await expect(fetchMacCmsCatalog({
      catalogUrl,
      fetchImpl: async () => new Response('oversized', { headers: { 'Content-Length': '5000000' } }),
    })).rejects.toThrow('大小上限');
    await expect(fetchMacCmsCatalog({
      catalogUrl,
      fetchImpl: async () => new Response(new Uint8Array(3 * 1024 * 1024 + 1)),
    })).rejects.toThrow('大小上限');
  });

  it('retries a transient gateway failure against the same anonymous catalog URL', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({
      code: 1,
      list: [{ vod_id: 502, vod_name: '重试后恢复的影片', type_name: '电影' }],
    }));
    fetchImpl.mockResolvedValueOnce(new Response(null, { status: 502 }));

    const result = await fetchMacCmsCatalog({ catalogUrl, fetchImpl });
    expect(result.items[0]?.title).toBe('重试后恢复的影片');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1]).toEqual(fetchImpl.mock.calls[0]);
  });

  it('returns the usable detail page when optional categories would exceed the original deadline', async () => {
    vi.useFakeTimers();
    try {
      let detailAttempts = 0;
      const fetchImpl = vi.fn((url: string, _init?: RequestInit) => {
        if (new URL(url).searchParams.get('ac') === 'list') return new Promise<Response>(() => {});
        detailAttempts += 1;
        if (detailAttempts === 1) {
          return new Promise<Response>((resolve) => setTimeout(() => resolve(new Response(null, { status: 502 })), 5_000));
        }
        return new Promise<Response>((resolve) => setTimeout(() => resolve(Response.json({
          code: 1,
          list: [{ vod_id: 2, vod_name: '及时返回的片单', type_id: 9, type_name: '电影' }],
        })), 6_500));
      });
      vi.stubGlobal('fetch', fetchImpl);
      const check = expect(fetchMacCmsCatalog({ catalogUrl })).resolves.toMatchObject({
        items: [{ title: '及时返回的片单' }], categories: [{ id: '9', label: '电影' }],
      });

      await vi.advanceTimersByTimeAsync(12_000);
      await check;
      expect(fetchImpl).toHaveBeenCalledTimes(3);
      const listCall = fetchImpl.mock.calls.find(([url]) => new URL(url).searchParams.get('ac') === 'list');
      expect(listCall?.[1]?.signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fetches ac=list categories in parallel with ac=detail on cold page 1 loads', async () => {
    const events: string[] = [];
    let releaseDetail!: () => void;
    let releaseList!: () => void;
    const fetchImpl = vi.fn((url: string) => {
      const ac = new URL(url).searchParams.get('ac');
      events.push(`start:${ac}`);
      if (ac === 'list') {
        return new Promise<Response>((resolve) => {
          releaseList = () => resolve(Response.json({
            code: 1,
            class: [{ type_id: 52, type_name: 'AI漫剧' }, { type_id: 53, type_name: '甜宠' }],
            list: [],
          }));
        });
      }
      return new Promise<Response>((resolve) => {
        releaseDetail = () => resolve(Response.json({
          code: 1,
          page: 1,
          pagecount: 1,
          total: 1,
          list: [{ vod_id: 1, vod_name: '并发样片', type_id: 52, type_name: 'AI漫剧' }],
        }));
      });
    });
    vi.stubGlobal('fetch', fetchImpl);

    const task = fetchMacCmsCatalog({ catalogUrl: 'https://parallel-cats.example/api.php/provide/vod/?ac=detail&t=52' });
    // 两个请求应在 detail 返回之前就已并发发出
    expect(events).toEqual(['start:detail', 'start:list']);
    releaseDetail();
    releaseList();
    const res = await task;
    expect(res.items[0]?.title).toBe('并发样片');
    expect(res.categories?.map((c) => c.label)).toEqual(['AI漫剧', '甜宠']);
  });

  it('can reload a live playlist when its response stream is interrupted', async () => {
    const interruptedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new TypeError('connection lost'));
      },
    });
    const fetchImpl = vi.fn(async () => new Response('#EXTM3U\n#EXTINF:-1 group-title="综合",电视直播\nhttps://media.example/live.m3u8\n'));
    fetchImpl.mockResolvedValueOnce(new Response(interruptedStream));

    const result = await fetchM3uCatalog({ catalogUrl: 'https://catalog.example/channel.m3u', fetchImpl });
    expect(result.items[0]?.title).toBe('电视直播');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([
    [403, {}],
    [429, { 'Retry-After': '3' }],
    [503, { 'Retry-After': '3' }],
  ] as const)('honors terminal HTTP %s or upstream backoff without retrying', async (status, headers) => {
    const fetchImpl = vi.fn(async () => new Response(null, { status, headers }));
    await expect(fetchMacCmsCatalog({ catalogUrl, fetchImpl })).rejects.toThrow(`HTTP ${status}`);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('fans out parent categories with explicit type_pid when direct detail returns <= 2 items and excludes adult children', async () => {
    const hhzyUrl = 'https://hhzy.example/api.php/provide/vod/?ac=detail';
    const requestedUrls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      requestedUrls.push(url);
      const parsed = new URL(url);
      const ac = parsed.searchParams.get('ac');
      const t = parsed.searchParams.get('t');
      const pg = Number(parsed.searchParams.get('pg') ?? '1');

      if (ac === 'list') {
        return Response.json({
          code: 1,
          class: [
            { type_id: 2, type_pid: 0, type_name: '电影' },
            { type_id: 9, type_pid: 2, type_name: '动作片' },
            { type_id: 11, type_pid: 2, type_name: '喜剧片' },
            { type_id: 12, type_pid: 2, type_name: '科幻片' },
            { type_id: 34, type_pid: 2, type_name: '伦理片' },
          ],
          list: [],
        });
      }
      if (t === '2') {
        return Response.json({
          code: 1,
          page: pg,
          pagecount: 1,
          total: pg === 1 ? 1 : 0,
          list: pg === 1
            ? [{ vod_id: 100, vod_name: '父级直出电影', type_id: 2, type_name: '电影', vod_time: '2026-12-20 10:00:00' }]
            : [],
        });
      }
      if (t === '9') {
        return Response.json({
          code: 1,
          page: pg,
          pagecount: 3,
          total: 40,
          list: [
            { vod_id: 101, vod_name: '动作大片A', type_id: 9, type_name: '动作片', vod_time: '2026-12-20 15:00:00' },
            { vod_id: 100, vod_name: '父级直出电影', type_id: 9, type_name: '动作片', vod_time: '2026-12-20 10:00:00' },
          ],
        });
      }
      if (t === '11') {
        return Response.json({
          code: 1,
          page: pg,
          pagecount: 2,
          total: 30,
          list: [
            { vod_id: 102, vod_name: '喜剧大片B', type_id: 11, type_name: '喜剧片', vod_time: '2026-12-20 16:00:00' },
          ],
        });
      }
      if (t === '12') {
        return Response.json({
          code: 1,
          page: pg,
          pagecount: 1,
          total: 10,
          list: [
            { vod_id: 103, vod_name: '科幻大片C', type_id: 12, type_name: '科幻片', vod_time: '2026-12-20 12:00:00' },
          ],
        });
      }
      throw new Error(`Unexpected child category requested: ${t}`);
    });

    const page1 = await fetchMacCmsCatalog({ catalogUrl: hhzyUrl, categoryId: '2', page: 1, fetchImpl });
    expect(page1.items.map((v) => v.id)).toEqual(['102', '101', '103', '100']);
    expect(page1.nextPage).toBe(2);
    expect(page1.pageCount).toBe(3);
    expect(page1.categories?.find((c) => c.id === '9')?.parentId).toBe('2');
    expect(requestedUrls.some((u) => u.includes('t=34'))).toBe(false);

    // Page 2 fanout seamlessly uses cached categories without re-fetching ac=list
    const listCallsBefore = requestedUrls.filter((u) => u.includes('ac=list')).length;
    const page2 = await fetchMacCmsCatalog({ catalogUrl: hhzyUrl, categoryId: '2', page: 2, fetchImpl });
    const listCallsAfter = requestedUrls.filter((u) => u.includes('ac=list')).length;
    expect(listCallsAfter).toBe(listCallsBefore);
    expect(page2.page).toBe(2);
    expect(page2.items.length).toBeGreaterThanOrEqual(3);
    expect(page2.nextPage).toBe(3);
  });

  it('fans out parent categories via semantic fallback when upstream omits type_pid', async () => {
    const diyizyUrl = 'https://diyizy.example/api.php/provide/vod/?ac=detail';
    const requestedT: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      const parsed = new URL(url);
      const ac = parsed.searchParams.get('ac');
      const t = parsed.searchParams.get('t') ?? '';
      if (ac === 'list') {
        return Response.json({
          code: 1,
          class: [
            { type_id: 1, type_name: '电影' },
            { type_id: 2, type_name: '电视剧' },
            { type_id: 13, type_name: '国产剧' },
            { type_id: 14, type_name: '欧美剧' },
            { type_id: 15, type_name: '韩国剧' },
            { type_id: 16, type_name: '日本剧' },
            { type_id: 54, type_name: '短剧' },
            { type_id: 55, type_name: '伦理' },
          ],
          list: [],
        });
      }
      requestedT.push(t);
      if (t === '2') {
        return Response.json({ code: 1, page: 1, pagecount: 0, total: 0, list: [] });
      }
      return Response.json({
        code: 1,
        page: 1,
        pagecount: 2,
        total: 25,
        list: [
          {
            vod_id: Number(t) * 10 + 1,
            vod_name: `剧集-${t}`,
            type_id: Number(t),
            type_name: '国产剧',
            vod_time: `2026-12-20 1${t.slice(-1)}:00:00`,
          },
        ],
      });
    });

    const result = await fetchMacCmsCatalog({ catalogUrl: diyizyUrl, categoryId: '2', fetchImpl });
    expect(result.items).toHaveLength(4);
    expect(requestedT).toContain('13');
    expect(requestedT).toContain('14');
    expect(requestedT).toContain('15');
    expect(requestedT).toContain('16');
    expect(requestedT).not.toContain('54');
    expect(requestedT).not.toContain('55');
    expect(result.nextPage).toBe(2);
  });

  it('cancels pending requests and enforces a deadline', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn((_url: string, _init?: RequestInit) => new Promise<Response>(() => {}));
    const pending = fetchMacCmsCatalog({ catalogUrl, signal: controller.signal, fetchImpl });
    const abortCheck = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await abortCheck;
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);

    vi.useFakeTimers();
    try {
      const timeout = expect(fetchMacCmsCatalog({ catalogUrl, fetchImpl })).rejects.toThrow('超时');
      await vi.advanceTimersByTimeAsync(12_000);
      await timeout;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('M3U IPTV playlists and unified catalog dispatch', () => {
  const fixtureCatalogUrl = 'https://catalog.example.com/channels.m3u';

  it('validates public HTTPS M3U / M3U8 playlist URLs strictly', () => {
    expect(isM3uPlaylistUrl('https://iptv-org.github.io/iptv/countries/cn.m3u')).toBe(true);
    expect(isM3uPlaylistUrl('https://cdn.example.com/live/list.m3u8?v=2')).toBe(true);
    expect(isM3uPlaylistUrl('http://iptv-org.github.io/iptv/countries/cn.m3u')).toBe(false);
    expect(isM3uPlaylistUrl('https://127.0.0.1/live.m3u')).toBe(false);
    expect(isM3uPlaylistUrl('https://user:pass@cdn.example.com/live.m3u')).toBe(false);
    expect(isM3uPlaylistUrl('https://catalog.example/api.php/provide/vod/')).toBe(false);
  });

  it('parses #EXTINF metadata, enforces HTTPS public streams, filters by group/query, and paginates 60 per page', () => {
    const source = new URL(fixtureCatalogUrl);
    const sample = [
      '#EXTM3U',
      '#EXTINF:-1 tvg-id="CCTV1.cn" tvg-logo="https://img.example.com/cctv1.png" group-title="News",CCTV-1 综合 (1080p)',
      '#EXTVLCOPT:http-user-agent=Demo',
      'https://stream.example.com/live/cctv1.m3u8',
      '#EXTINF:-1 tvg-id="HTTPOnly" group-title="News",Insecure Stream',
      'http://stream.example.com/live/insecure.m3u8',
      '#EXTINF:-1 tvg-id="LocalOnly" group-title="News",Local Stream',
      'https://127.0.0.1/live/local.m3u8',
      '#EXTINF:-1 tvg-id="MovieHD" tvg-logo="https://img.example.com/movie.png" group-title="Movies",Classic Cinema MP4',
      'https://cdn.example.com/vod/classic.mp4',
      '#EXTINF:-1 tvg-id="AdultCh" group-title="XXX",Late Night',
      'https://adult.example.com/live/ch.m3u8',
    ].join('\n');

    const full = parseM3uPlaylist(sample, source);
    expect(full.total).toBe(3);
    expect(full.pageCount).toBe(1);
    expect(full.nextPage).toBeNull();
    expect(full.categories).toEqual([
      { id: 'News', label: 'News', adult: false },
      { id: 'Movies', label: 'Movies', adult: false },
      { id: 'XXX', label: 'XXX', adult: true },
    ]);
    expect(full.items[0]).toMatchObject({
      id: 'm3u-CCTV1.cn',
      title: 'CCTV-1 综合 (1080p)',
      category: 'News',
      rating: 'general',
      posterUrl: 'https://img.example.com/cctv1.png',
      remarks: '直播 · 1080p',
      isLive: true,
      lines: [{
        id: 'line-1',
        episodes: [{ url: 'https://stream.example.com/live/cctv1.m3u8', contentType: 'hls' }],
      }],
    });
    expect(full.items[1]?.lines[0]?.episodes[0]?.contentType).toBe('progressive');
    expect(full.items[2]?.rating).toBe('adult');

    const newsOnly = parseM3uPlaylist(sample, source, { categoryId: 'News' });
    expect(newsOnly.items).toHaveLength(1);
    expect(newsOnly.items[0]?.title).toContain('CCTV-1');
    expect(newsOnly.categories).toHaveLength(3);

    const queried = parseM3uPlaylist(sample, source, { query: 'classic' });
    expect(queried.items.map((item) => item.title)).toEqual(['Classic Cinema MP4']);

    // 65 channels -> page 1 has 60, page 2 has 5
    const manyLines = ['#EXTM3U'];
    for (let i = 1; i <= 65; i += 1) {
      manyLines.push(`#EXTINF:-1 group-title="General",Channel ${i}`);
      manyLines.push(`https://live.example.com/ch/${i}.m3u8`);
    }
    const page1 = parseM3uPlaylist(manyLines.join('\n'), source, { page: 1 });
    const page2 = parseM3uPlaylist(manyLines.join('\n'), source, { page: 2 });
    expect(page1.items).toHaveLength(60);
    expect(page1.total).toBe(65);
    expect(page1.pageCount).toBe(2);
    expect(page1.nextPage).toBe(2);
    expect(page2.items).toHaveLength(5);
    expect(page2.nextPage).toBeNull();
  });

  it('caches M3U playlists in memory and dispatches via fetchVideoSourceCatalog', async () => {
    const m3uBody = [
      '#EXTM3U',
      '#EXTINF:-1 group-title="News",News One',
      'https://live.example.com/news1.m3u8',
      '#EXTINF:-1 group-title="Movies",Movie One',
      'https://live.example.com/movie1.m3u8',
    ].join('\n');

    const m3uFetch = vi.fn(async () => new Response(m3uBody));
    const first = await fetchVideoSourceCatalog({ catalogUrl: fixtureCatalogUrl, fetchImpl: m3uFetch });
    const second = await fetchM3uCatalog({ catalogUrl: fixtureCatalogUrl, categoryId: 'Movies', fetchImpl: m3uFetch });
    expect(first.items).toHaveLength(2);
    expect(second.items.map((item) => item.title)).toEqual(['Movie One']);
    expect(m3uFetch).toHaveBeenCalledTimes(1);

    const vodFetch = vi.fn(async () => Response.json({
      code: 1,
      page: 1,
      pagecount: 1,
      total: 1,
      list: [{ vod_id: 9, vod_name: '点播电影', type_name: '电影' }],
    }));
    const vod = await fetchVideoSourceCatalog({ catalogUrl, fetchImpl: vodFetch });
    expect(vod.items[0]?.title).toBe('点播电影');
    expect(vodFetch).toHaveBeenCalledTimes(1);
  });

  it('uses the browser fetch receiver for live playlist requests through the local relay', async () => {
    const proxyOrigin = 'http://localhost:8091';
    vi.stubGlobal('window', { location: { origin: proxyOrigin } });
    const globalFetch = vi.fn(async function (this: unknown, url: string) {
      expect(this).toBe(globalThis);
      const response = new Response('#EXTM3U\n#EXTINF:-1 group-title="综合",直播频道\nhttps://media.example/live.m3u8\n');
      Object.defineProperty(response, 'url', { value: url });
      return response;
    });
    vi.stubGlobal('fetch', globalFetch);

    const result = await fetchM3uCatalog({ catalogUrl: fixtureCatalogUrl });
    expect(result.items[0]?.title).toBe('直播频道');
    const request = new URL(globalFetch.mock.calls[0]![0]);
    expect(request.origin).toBe(proxyOrigin);
    expect(request.pathname).toBe('/__dev_opds_proxy');
    expect(request.searchParams.get('url')).toBe(fixtureCatalogUrl);
  });
});

describe('videoWatchHistory persistence and LRU', () => {
  it('saves, updates, removes, and enforces 80-item LRU in memory and localStorage', () => {
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: vi.fn((k: string) => store.get(k) ?? null),
      setItem: vi.fn((k: string, v: string) => { store.set(k, v); }),
      removeItem: vi.fn((k: string) => { store.delete(k); }),
      clear: vi.fn(() => { store.clear(); }),
      key: vi.fn(() => null),
      length: 0,
    };
    vi.stubGlobal('localStorage', fakeStorage);

    const saved = saveVideoWatchRecord({
      sourceId: 'src-1',
      videoId: 'vid-1',
      title: '测试剧集',
      posterUrl: 'https://img.example.com/p.jpg',
      lineId: 'line-1',
      episodeId: 'line-1-episode-2',
      episodeTitle: '第2集',
      episodeIndex: 1,
      positionSec: 125.5,
      durationSec: 2400,
      rating: 'general',
    });

    expect(saved.key).toBe('src-1::vid-1');
    expect(store.has('lumitalk.video.watchHistory.v1')).toBe(true);
    expect(getVideoWatchRecord('src-1', 'vid-1')).toMatchObject({
      episodeTitle: '第2集',
      positionSec: 125.5,
    });

    // Save 85 distinct items to verify 80-item LRU cap (newest first)
    for (let i = 1; i <= 85; i += 1) {
      saveVideoWatchRecord({
        sourceId: 'src-lru',
        videoId: `v-${i}`,
        title: `影片 ${i}`,
        posterUrl: null,
        lineId: 'line-1',
        episodeId: 'ep-1',
        episodeTitle: '第1集',
        episodeIndex: 0,
        positionSec: i,
        durationSec: 1000,
        rating: 'general',
      });
    }

    const history = loadVideoWatchHistory();
    expect(history).toHaveLength(80);
    expect(history[0]?.videoId).toBe('v-85');
    expect(history[79]?.videoId).toBe('v-6');
    expect(getVideoWatchRecord('src-lru', 'v-1')).toBeNull();
    expect(getVideoWatchRecord('src-1', 'vid-1')).toBeNull();

    removeVideoWatchRecord('src-lru', 'v-85');
    expect(getVideoWatchRecord('src-lru', 'v-85')).toBeNull();
    expect(loadVideoWatchHistory()).toHaveLength(79);

    clearVideoWatchHistory();
    expect(loadVideoWatchHistory()).toEqual([]);
    expect(store.has('lumitalk.video.watchHistory.v1')).toBe(false);
  });

  it('falls back cleanly to in-memory Map when localStorage is absent', () => {
    vi.stubGlobal('localStorage', undefined);
    saveVideoWatchRecord({
      sourceId: 'rn-src',
      videoId: 'rn-vid',
      title: '原生影片',
      posterUrl: null,
      lineId: 'line-1',
      episodeId: 'ep-1',
      episodeTitle: 'HD',
      episodeIndex: 0,
      positionSec: 42,
      durationSec: 3600,
      rating: 'unknown',
    });
    expect(loadVideoWatchHistory()).toHaveLength(1);
    expect(getVideoWatchRecord('rn-src', 'rn-vid')?.positionSec).toBe(42);
    clearVideoWatchHistory();
    expect(loadVideoWatchHistory()).toEqual([]);
  });

  it('updates series prefs (skipIntroSec/skipOutroSec/playbackRate) and preserves them & watchedEpisodeIds across progress saves', () => {
    saveVideoWatchRecord({
      sourceId: 'src-drama',
      videoId: 'drama-1',
      title: '山河剧场',
      posterUrl: 'https://img.example.com/drama.jpg',
      lineId: 'line-1',
      episodeId: 'ep-1',
      episodeTitle: '第 1 集',
      episodeIndex: 0,
      positionSec: 120,
      durationSec: 2700,
      rating: 'general',
    });

    const withPrefs = updateVideoSeriesPrefs('src-drama', 'drama-1', {
      skipIntroSec: 90,
      skipOutroSec: 110,
      playbackRate: 1.5,
    });
    expect(withPrefs).toMatchObject({
      skipIntroSec: 90,
      skipOutroSec: 110,
      playbackRate: 1.5,
      watchedEpisodeIds: ['ep-1'],
    });

    // Updating progress to episode 2 must keep skipIntroSec/skipOutroSec/playbackRate and append ep-2
    const nextEp = saveVideoWatchRecord({
      sourceId: 'src-drama',
      videoId: 'drama-1',
      title: '山河剧场',
      posterUrl: 'https://img.example.com/drama.jpg',
      lineId: 'line-1',
      episodeId: 'ep-2',
      episodeTitle: '第 2 集',
      episodeIndex: 1,
      positionSec: 45,
      durationSec: 2700,
      rating: 'general',
    });
    expect(nextEp).toMatchObject({
      skipIntroSec: 90,
      skipOutroSec: 110,
      playbackRate: 1.5,
      watchedEpisodeIds: ['ep-1', 'ep-2'],
    });
    expect(updateVideoSeriesPrefs('src-drama', 'missing-id', { skipIntroSec: 30 })).toBeNull();
  });

  it('skips serial ac=list category hydration when skipCategoryHydrate is enabled', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const resp = Response.json({
        code: 1,
        page: 1,
        pagecount: 10,
        total: 200,
        list: [{ vod_id: 101, vod_name: '魔都国漫样片', type_id: 1, type_name: '国产动漫' }],
      });
      Object.defineProperty(resp, 'url', { value: url });
      return resp;
    });
    vi.stubGlobal('fetch', fetchMock);

    const fast = await fetchMacCmsCatalog({
      catalogUrl: 'https://caiji.moduapi.cc/api.php/provide/vod/?ac=detail&t=1',
      skipCategoryHydrate: true,
    });
    expect(fast.items[0]?.title).toBe('魔都国漫样片');
    // 只发了 1 次 ac=detail，不再串行等 ac=list
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('ac=detail');
  });

  it('keeps all 15 video_adult and 24 video_cn_vod offered presets compatible with project routing and adult isolation', () => {
    const offered = getCuratedPresetsByMediaKind('video');
    const adultPresets = offered.filter((p) => p.categoryId === 'video_adult');
    const vodPresets = offered.filter((p) => p.categoryId === 'video_cn_vod');

    expect(adultPresets).toHaveLength(15);
    expect(vodPresets).toHaveLength(24);

    for (const preset of adultPresets) {
      expect(isMacCmsCatalogUrl(preset.catalogUrl)).toBe(true);
      expect(getVideoSourceAccess(preset)).toEqual({ canBrowse: true, adult: true, protocol: 'mac_cms' });
      expect(isAdultCuratedSource(preset)).toBe(true);
      expect(getVideoSourceSections(preset, [])).toEqual([{ section: 'adult', categoryId: null }]);
      expect(getCuratedVideoQuality(preset)).toBe(preset.videoQuality);
      expect(getCuratedVideoResolutions(preset)?.length).toBeGreaterThan(0);
    }

    const nonCollidingVodIds = [
      'dytt-vod', 'subo-vod', 'xigua-vod', 'ikun-vod',
      'hongniu-vod', 'jszy-vod', 'jyzy-vod', 'maotai-vod',
    ];
    for (const id of nonCollidingVodIds) {
      const preset = vodPresets.find((p) => p.id === id);
      expect(preset, `missing ${id}`).toBeDefined();
      expect(isMacCmsCatalogUrl(preset!.catalogUrl)).toBe(true);
      expect(getVideoSourceAccess(preset!)).toEqual({ canBrowse: true, adult: false, protocol: 'mac_cms' });
      expect(isAdultCuratedSource(preset!)).toBe(false);
      expect(getVideoSourceSections(preset!, [])).toEqual([{ section: 'vod', categoryId: null }]);
    }
  });
});

describe.runIf(process.env.LUMITALK_LIVE_SOURCE_CHECK === '1')('Live MacCMS integration verification', () => {
  it('fetches playable catalogs, detects sections, and probes speed for all 15 18+ and 8 new/restored VOD sources', async () => {
    const offered = getCuratedPresetsByMediaKind('video');
    const targets = offered.filter((p) =>
      p.categoryId === 'video_adult' ||
      ['dytt-vod', 'subo-vod', 'xigua-vod', 'ikun-vod', 'hongniu-vod', 'jszy-vod', 'jyzy-vod', 'maotai-vod'].includes(p.id)
    );
    expect(targets).toHaveLength(23);

    const probes = await probeAddedSourcesInPool(
      targets.map((p) => ({
        id: p.id,
        name: p.name,
        catalogUrl: p.catalogUrl,
        authType: p.authType,
        mediaKind: p.mediaKind,
        enabled: true,
        createdAt: '2026-12-28T00:00:00Z',
        updatedAt: '2026-12-28T00:00:00Z',
      })),
      'video',
      (src) => targets.find((t) => t.id === src.id),
      { concurrency: 4, forceRefresh: true, timeoutMs: 8000 }
    );

    const results: Array<{
      id: string;
      name: string;
      adult: boolean;
      probeStatus: string;
      httpStatus: number | null;
      latencyMs: number | null;
      itemCount: number;
      playable: boolean;
      sections: string[];
      sampleStream: string | null;
    }> = [];

    for (let i = 0; i < targets.length; i += 4) {
      const batch = targets.slice(i, i + 4);
      const batchRes = await Promise.all(
        batch.map(async (preset) => {
          const probe = probes[preset.id];
          const page = await fetchVideoSourceCatalog({
            catalogUrl: preset.catalogUrl,
            page: 1,
            adultSource: preset.adult === true,
            timeoutMs: 12000,
          });
          const playable = hasPlayableVideoItems(page.items);
          const sections = getVideoSourceSections(preset, page.categories ?? []);
          return {
            id: preset.id,
            name: preset.name,
            adult: Boolean(preset.adult),
            probeStatus: probe?.status ?? 'missing',
            httpStatus: probe?.httpStatus ?? null,
            latencyMs: probe?.latencyMs ?? null,
            itemCount: page.items.length,
            playable,
            sections: sections.map((s) => s.section),
            sampleStream: page.items.find((it) => it.lines.length > 0)?.lines[0]?.episodes[0]?.url ?? null,
          };
        })
      );
      results.push(...batchRes);
    }

    console.table(results.map(({ id, name, adult, probeStatus, httpStatus, latencyMs, itemCount, playable, sections }) => ({
      id, name, adult, probeStatus, httpStatus, latencyMs, itemCount, playable, sections: sections.join(','),
    })));

    for (const r of results) {
      expect(r.probeStatus, `${r.id} probe`).toBe('online');
      expect(r.itemCount, `${r.id} items`).toBeGreaterThan(0);
      expect(r.playable, `${r.id} playable`).toBe(true);
      expect(r.sampleStream, `${r.id} stream`).toMatch(/^https:\/\/.*\.(?:m3u8|mp4)$/i);
      if (r.adult) {
        expect(r.sections).toEqual(['adult']);
      } else {
        expect(r.sections.length).toBeGreaterThan(0);
      }
    }
  }, 60_000);
});
