import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildFanqieSeriesPlaceholder,
  clearFanqieManjuCache,
  FANQIE_OFFICIAL_DRAMA_CATALOG_URL,
  FANQIE_OFFICIAL_MANJU_CATALOG_URL,
  fetchFanqieManjuCatalog,
  getFanqieWriteProgress,
  invalidateFanqiePlaybackUrl,
  isFanqieOfficialManjuCatalogUrl,
  isFanqiePlaybackPlaceholder,
  parseFanqiePlaceholder,
  parseHongguoCategoryToken,
  parseHongguoRankHtml,
  parseHongguoSsrCategoryHtml,
  parseJsonWithBigInts,
  peekResolvedFanqiePlaybackUrl,
  prepareFanqieEpisodeLocation,
  resolveFanqiePlaybackUrl,
} from '../../src/infrastructure/video/fanqieDramaSource';
import { fetchVideoSourceCatalog } from '../../src/infrastructure/video/m3uPlaylistClient';
import {
  filterDramaCategories,
  getVideoSourceAccess,
  supportsVideoCatalogSortModes,
} from '../../src/application/videoSourceAccess';
import * as nativeFqapiMod from '../../src/platform/nativeFqapi';

function buildSsrHtml(items: Record<string, unknown>[], pagination: Record<string, unknown>): string {
  const payload = {
    loaderData: {
      category_layout: null,
      category_$: {
        recommendList: items,
        pagination,
      },
    },
    errors: null,
  };
  return `<!doctype html><html><body><script>_ROUTER_DATA = ${JSON.stringify(payload)};window.__OTHER__ = 1;</script></body></html>`;
}

describe('fanqieDramaSource 番茄/红果官方短剧与漫剧适配器', () => {
  beforeEach(() => {
    clearFanqieManjuCache();
  });

  it('仅放行官方短剧/漫剧/AI剧分类 URL 并通过 drama 频道访问校验', () => {
    expect(isFanqieOfficialManjuCatalogUrl(FANQIE_OFFICIAL_MANJU_CATALOG_URL)).toBe(true);
    expect(isFanqieOfficialManjuCatalogUrl(FANQIE_OFFICIAL_DRAMA_CATALOG_URL)).toBe(true);
    expect(isFanqieOfficialManjuCatalogUrl('https://hongguoduanju.com/category/ai-drama')).toBe(true);
    expect(isFanqieOfficialManjuCatalogUrl('https://hongguoduanju.com/category/real-drama/catalog.json')).toBe(true);
    expect(isFanqieOfficialManjuCatalogUrl('http://hongguoduanju.com/category/comic-drama')).toBe(false);
    expect(isFanqieOfficialManjuCatalogUrl('https://evil.example/category/comic-drama')).toBe(false);

    expect(
      getVideoSourceAccess({
        catalogUrl: FANQIE_OFFICIAL_MANJU_CATALOG_URL,
        authType: 'none',
        mediaKind: 'drama',
      })
    ).toEqual({ canBrowse: true, adult: false, protocol: 'mac_cms' });
  });

  it('安全解析 19 位大整数而不损坏小数与字符串内容', () => {
    const raw =
      '{"cell_id":6952850996422770718,"ratio":1.3333333333333333,"note":"id:1234567890123456789","nested":{"item_id":7716029213534325784}}';
    const parsed = parseJsonWithBigInts(raw) as Record<string, unknown>;
    expect(parsed.cell_id).toBe('6952850996422770718');
    expect(parsed.ratio).toBeCloseTo(1.3333333333333333, 12);
    expect(parsed.note).toBe('id:1234567890123456789');
    expect((parsed.nested as Record<string, unknown>).item_id).toBe('7716029213534325784');
  });

  it('正确构造与解析剧集和单集占位地址', () => {
    const ph = buildFanqieSeriesPlaceholder('7617687367452724249', 10);
    expect(isFanqiePlaybackPlaceholder(ph)).toBe(true);
    expect(parseFanqiePlaceholder(ph)).toEqual({
      kind: 'series',
      seriesId: '7617687367452724249',
      epIndex: 10,
    });
    expect(parseFanqiePlaceholder('https://hongguoduanju.com/__fanqie_ep__/7617694487933897752.mp4')).toEqual({
      kind: 'item',
      itemId: '7617694487933897752',
    });
  });

  it('优先解析红果官网 SSR 分类页，保留真实标签、热度、千集上限与精确分页', () => {
    const ssrItems = Array.from({ length: 24 }, (_, idx) => ({
      series_id: String(7716027118269770000n + BigInt(idx)),
      series_name: `测试短剧 ${idx + 1}`,
      series_cover: `https://p6-novel.byteimg.com/novel-pic/cover_${idx + 1}.image`,
      series_intro: `简介 ${idx + 1}`,
      tags: idx === 0 ? ['爱情', '先婚后爱'] : [],
      episode_right_text: idx === 1 ? '全1000集' : '全84集',
      series_episode_info: { episode_cnt: idx === 1 ? 1000 : 84 },
      hot_score_data: { text: '6046万热度' },
    }));

    const html = buildSsrHtml(ssrItems, { total: 800, pageNum: 1, pageSize: 24, totalPages: 34 });
    const page1 = parseHongguoSsrCategoryHtml(
      html,
      { defaultCategory: '真人短剧', lineLabel: '红果官方（1080p）' },
      1
    );
    expect(page1).not.toBeNull();
    expect(page1?.items).toHaveLength(24);
    expect(page1?.total).toBe(800);
    expect(page1?.pageCount).toBe(34);
    expect(page1?.nextPage).toBe(2);
    expect(page1?.items[0]?.category).toBe('爱情');
    expect(page1?.items[0]?.remarks).toBe('6046万热度 · 全84集');
    expect(page1?.items[1]?.category).toBe('真人短剧');
    expect(page1?.items[1]?.lines[0]?.episodes).toHaveLength(1000);

    const lastHtml = buildSsrHtml(ssrItems.slice(0, 8), { total: 800, pageNum: 34, pageSize: 24, totalPages: 34 });
    const lastPage = parseHongguoSsrCategoryHtml(
      lastHtml,
      { defaultCategory: '真人短剧', lineLabel: '红果官方（1080p）' },
      34
    );
    expect(lastPage?.nextPage).toBeNull();
  });

  it('目录请求优先走 SSR，SSR 失败时回退到 fqapi 频道并保持 19 位 cell_id 与正确默认标签', async () => {
    const ssrHtml = buildSsrHtml(
      [
        {
          series_id: '7716027118269778969',
          series_name: '闪婚老公动了心',
          series_cover: 'https://p6-novel.byteimg.com/novel-pic/real.image',
          tags: ['爱情'],
          series_episode_info: { episode_cnt: 84 },
          episode_right_text: '全84集',
          hot_score_data: { text: '6046万热度' },
        },
      ],
      { total: 800, pageNum: 1, pageSize: 24, totalPages: 34 }
    );

    const fetchMock = vi
      .fn()
      // 1) real-drama SSR 成功
      .mockResolvedValueOnce({
        ok: true,
        text: async () => ssrHtml,
      } as Response)
      // 2) comic-drama page=2 SSR 失败 -> 回退 fqapi channels/series-feed
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        text: async () => '',
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          '{"data":{"tab_item":[{"tab_type":8,"cell_data":[{"cell_id":6952850996422770718,"cell_data":[{"video_data":[{"series_id":7705448833852902425,"title":"全能渔夫","episode_cnt":120}]}]}]}]}}',
      } as Response);

    const ssrCat = await fetchVideoSourceCatalog({
      catalogUrl: FANQIE_OFFICIAL_DRAMA_CATALOG_URL,
      page: 1,
      fetchImpl: fetchMock,
    });
    expect(ssrCat.items).toHaveLength(1);
    expect(ssrCat.items[0]?.title).toBe('闪婚老公动了心');
    expect(ssrCat.items[0]?.category).toBe('爱情');
    expect(ssrCat.nextPage).toBe(2);

    const fallbackCat = await fetchFanqieManjuCatalog({
      catalogUrl: FANQIE_OFFICIAL_DRAMA_CATALOG_URL,
      page: 1,
      fetchImpl: fetchMock,
    });
    expect(fallbackCat.items[0]?.title).toBe('全能渔夫');
    expect(fallbackCat.items[0]?.id).toBe('7705448833852902425');
    expect(fallbackCat.items[0]?.category).toBe('真人短剧');

    // 验证第 2 页兜底传入了未被抹零的 19 位 cell_id
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 503, text: async () => '' } as Response)
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          '{"data":{"has_more":true,"next_offset":6,"cell_view":{"cell_data":[{"video_data":[{"series_id":7705448833852902999,"title":"第二页新剧","episode_cnt":80}]}]}}}',
      } as Response);
    const fallbackPage2 = await fetchFanqieManjuCatalog({
      catalogUrl: FANQIE_OFFICIAL_DRAMA_CATALOG_URL,
      page: 2,
      fetchImpl: fetchMock,
    });
    const lastCallUrl = String(fetchMock.mock.calls[4]?.[0] ?? '');
    expect(lastCallUrl).toContain('cell_id=6952850996422770718');
    expect(fallbackPage2.items[0]?.category).toBe('真人短剧');

    const srch = await fetchFanqieManjuCatalog({
      catalogUrl: FANQIE_OFFICIAL_MANJU_CATALOG_URL,
      query: '万妖图录传',
      page: 1,
      fetchImpl: vi.fn().mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            search_tabs: [
              {
                tab_type: 11,
                has_more: true,
                data: [
                  {
                    book_id: '7617687367452724249',
                    video_data: [{ series_id: '7617687367452724249', title: '万妖图录传', episode_cnt: 60 }],
                  },
                ],
              },
            ],
          }),
      } as Response),
    });
    expect(srch.items[0]?.id).toBe('7617687367452724249');
    expect(srch.items[0]?.category).toBe('漫剧');
    expect(srch.nextPage).toBe(2);
  });

  it('按需拉取完整分集并解析 /src/{itemId}.mp4 解密流', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          '{"data":{"item_data_list":[{"item_id":7617694489640963096,"title":"第1集"},{"item_id":7617694487933897752,"title":"第2集"}]}}',
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ video_url: '/src/7617694487933897752.mp4' }),
      } as Response);

    const ph = buildFanqieSeriesPlaceholder('7617687367452724249', 2);
    const resolved = await resolveFanqiePlaybackUrl(ph, { fetchImpl: fetchMock });
    expect(resolved).toBe('http://127.0.0.1:18921/src/7617694487933897752.mp4');
  });

  it('Android 内置引擎可用时直走 JNI 内存调用并返回 file:// 本地解密 MP4', async () => {
    const dispatchJson = vi
      .fn()
      .mockResolvedValueOnce(
        JSON.stringify({
          status: 200,
          body: '{"data":{"item_data_list":[{"item_id":7617694489640963096,"title":"第1集"}]}}',
        })
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          status: 200,
          body: JSON.stringify({ video_url: '/src/7617694489640963096.mp4' }),
        })
      );
    const resolveMp4FileUri = vi
      .fn()
      .mockResolvedValueOnce('file:///data/user/0/com.lumitalk.app/cache/fqapi_plain/7617694489640963096.mp4');

    const spy = vi.spyOn(nativeFqapiMod, 'tryLoadNativeFqapi').mockReturnValue({
      isAvailable: () => true,
      initEngine: async () => true,
      dispatchJson,
      resolveMp4FileUri,
      decryptHuangguoCover: async (u) => u,
    });
    try {
      const ph = buildFanqieSeriesPlaceholder('7617687367452724248', 1);
      const [localUri, dedupedUri] = await Promise.all([
        resolveFanqiePlaybackUrl(ph),
        resolveFanqiePlaybackUrl(ph),
      ]);
      expect(localUri).toBe('file:///data/user/0/com.lumitalk.app/cache/fqapi_plain/7617694489640963096.mp4');
      expect(dedupedUri).toBe(localUri);
      expect(peekResolvedFanqiePlaybackUrl(ph)).toBe(localUri);
      expect(dispatchJson).toHaveBeenCalledTimes(2);
      expect(dispatchJson).toHaveBeenNthCalledWith(1, '/api/v1/manga/videos/7617687367452724248', '');
      expect(dispatchJson).toHaveBeenNthCalledWith(2, '/api/v1/videos/7617694489640963096', '');
      expect(resolveMp4FileUri).toHaveBeenCalledTimes(1);
      expect(resolveMp4FileUri).toHaveBeenCalledWith('7617694489640963096', '/src/7617694489640963096.mp4');
    } finally {
      spy.mockRestore();
    }
  });

  it('原生首播与邻集预读共享分集目录和同集地址，取消的预读不阻塞前台', async () => {
    const reply = (body: object) => JSON.stringify({ status: 200, body: JSON.stringify(body) });
    const episodes = Promise.withResolvers<string>();
    const location = Promise.withResolvers<string>();
    const dispatchJson = vi.fn(async (path: string) => {
      if (path.includes('/manga/')) return episodes.promise;
      if (path.endsWith('/710001')) return location.promise;
      return reply({ video_url: '/src/710002.mp4' });
    });
    const resolveMp4FileUri = vi.fn(async (id: string) => 'file:///cache/' + id + '.mp4');
    const spy = vi.spyOn(nativeFqapiMod, 'tryLoadNativeFqapi').mockReturnValue({
      isAvailable: () => true, initEngine: async () => true, dispatchJson, resolveMp4FileUri,
      decryptHuangguoCover: async (url) => url,
    });
    try {
      const one = buildFanqieSeriesPlaceholder('700000', 1);
      const two = buildFanqieSeriesPlaceholder('700000', 2);
      const old = new AbortController();
      const playing = resolveFanqiePlaybackUrl(one, { signal: new AbortController().signal });
      const loading = prepareFanqieEpisodeLocation(one, old.signal);
      const next = prepareFanqieEpisodeLocation(two);
      expect(dispatchJson).toHaveBeenCalledTimes(1);
      episodes.resolve(reply({ data: { item_data_list: [{ item_id: '710001' }, { item_id: '710002' }] } }));
      await next;
      expect(dispatchJson).toHaveBeenCalledTimes(3);
      expect(resolveMp4FileUri).not.toHaveBeenCalled();
      old.abort();
      location.resolve(reply({ video_url: '/src/710001.mp4' }));
      await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
      await expect(playing).resolves.toBe('file:///cache/710001.mp4');
      expect(resolveMp4FileUri).toHaveBeenCalledTimes(1);
      await expect(resolveFanqiePlaybackUrl(two)).resolves.toBe('file:///cache/710002.mp4');
      expect(dispatchJson).toHaveBeenCalledTimes(3);
    } finally {
      spy.mockRestore();
    }
  });

  it.each([false, true])('并行取分集目录时优先原先的开播请求，取消它不影响邻集（取消 %s）', async cancel => {
    const episodes = Promise.withResolvers<string>();
    const reply = (body: object) => JSON.stringify({ status: 200, body: JSON.stringify(body) });
    const dispatchJson = vi.fn(async (path: string) => path.includes('/manga/')
      ? episodes.promise : reply({ video_url: '/src/' + path.split('/').pop() + '.mp4' }));
    const spy = vi.spyOn(nativeFqapiMod, 'tryLoadNativeFqapi').mockReturnValue({
      isAvailable: () => true, initEngine: async () => true, dispatchJson,
      resolveMp4FileUri: async id => 'file:///cache/' + id + '.mp4', decryptHuangguoCover: async url => url,
    });
    const parse = vi.spyOn(JSON, 'parse');
    try {
      const url = (index: number) => buildFanqieSeriesPlaceholder('730021', index);
      const controller = new AbortController();
      const current = resolveFanqiePlaybackUrl(url(1), { signal: controller.signal });
      const next = [2, 3].map(index => prepareFanqieEpisodeLocation(url(index), new AbortController().signal));
      const done = cancel ? expect(current).rejects.toMatchObject({ name: 'AbortError' })
        : expect(current).resolves.toBe('file:///cache/731001.mp4');
      if (cancel) controller.abort();
      const body = { data: { item_data_list: [1, 2, 3].map(n => ({ item_id: String(731000 + n) })) } };
      episodes.resolve(reply(body));
      await Promise.all([done, ...next]);
      expect(parse.mock.calls.filter(([raw]) => raw === JSON.stringify(body))).toHaveLength(1);
      expect(dispatchJson.mock.calls.map(([path]) => path.split('/').pop())).toEqual(
        cancel ? ['730021', '731002', '731003'] : ['730021', '731001', '731002', '731003'],
      );
    } finally {
      parse.mockRestore();
      spy.mockRestore();
    }
  });

  it('清缓存后晚到的旧目录不覆盖重新开播时拿到的分集 ID', async () => {
    const old = Promise.withResolvers<string>();
    const reply = (body: object) => JSON.stringify({ status: 200, body: JSON.stringify(body) });
    const list = (base: number) => reply({
      data: { item_data_list: [1, 2, 3].map(n => ({ item_id: String(base + n) })) },
    });
    const dispatchJson = vi.fn(async (path: string) => path.includes('/manga/')
      ? list(737000) : reply({ video_url: '/src/' + path.split('/').pop() + '.mp4' }));
    dispatchJson.mockImplementationOnce(() => old.promise);
    const spy = vi.spyOn(nativeFqapiMod, 'tryLoadNativeFqapi').mockReturnValue({
      isAvailable: () => true, initEngine: async () => true, dispatchJson,
      resolveMp4FileUri: async id => 'file:///cache/' + id + '.mp4', decryptHuangguoCover: async url => url,
    });
    try {
      const url = (n: number) => buildFanqieSeriesPlaceholder('735001', n);
      const prefetch = prepareFanqieEpisodeLocation(url(1));
      clearFanqieManjuCache();
      const fresh = prepareFanqieEpisodeLocation(url(1));
      const current = resolveFanqiePlaybackUrl(url(1));
      await expect(resolveFanqiePlaybackUrl(url(2))).resolves.toBe('file:///cache/737002.mp4');
      old.resolve(list(736000));
      await Promise.all([prefetch, fresh]);
      await expect(current).resolves.toBe('file:///cache/737001.mp4');
      await expect(resolveFanqiePlaybackUrl(url(3))).resolves.toBe('file:///cache/737003.mp4');
    } finally {
      spy.mockRestore();
    }
  });

  it.each([false, true])('排满原生写入后跳过已划走的集，空位交给当前集，失败也会让位（失败 %s）', async (fail) => {
    const gate = Promise.withResolvers<string>();
    const full = Promise.withResolvers<void>();
    const tail = Promise.withResolvers<string>();
    const started = Promise.withResolvers<void>();
    const writes: string[] = [];
    const dispatchJson = vi.fn(async (path: string) => JSON.stringify({
      status: 200, body: JSON.stringify({ video_url: '/src/' + path.split('/').pop() + '.mp4' }),
    }));
    const resolveMp4FileUri = vi.fn((id: string) => {
      writes.push(id);
      if (writes.length === 4) full.resolve();
      if (id === '730006') {
        started.resolve();
        return tail.promise;
      }
      return gate.promise;
    });
    const spy = vi.spyOn(nativeFqapiMod, 'tryLoadNativeFqapi').mockReturnValue({
      isAvailable: () => true, initEngine: async () => true, dispatchJson, resolveMp4FileUri,
      decryptHuangguoCover: async (url) => url,
    });
    const play = (n: number, signal?: AbortSignal) =>
      resolveFanqiePlaybackUrl('https://hongguoduanju.com/__fanqie_ep__/73000' + n + '.mp4', { signal });
    try {
      const busy = Promise.allSettled([1, 2, 3, 4].map(n => play(n)));
      await full.promise;
      const stale = new AbortController();
      const skipped = play(5, stale.signal);
      const current = play(6, new AbortController().signal);
      const duplicate = play(6, new AbortController().signal);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(writes).toHaveLength(4);
      stale.abort();
      await expect(skipped).rejects.toMatchObject({ name: 'AbortError' });
      if (fail) gate.reject(new Error('write failed'));
      else gate.resolve('file:///cache/ready.mp4');
      await busy;
      await started.promise;
      tail.resolve('file:///cache/6.mp4');
      await expect(Promise.all([current, duplicate])).resolves.toEqual(['file:///cache/6.mp4', 'file:///cache/6.mp4']);
      expect(writes).toEqual(['730001', '730002', '730003', '730004', '730006']);
    } finally {
      gate.resolve('file:///cache/ready.mp4');
      tail.resolve('file:///cache/6.mp4');
      spy.mockRestore();
    }
  });

  it('按真实写入记录耗时，重复订阅、清缓存后的旧回调和远程地址不记一次新交付', async () => {
    vi.useFakeTimers();
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<string>();
    const dispatchJson = vi.fn(async (path: string) => JSON.stringify({
      status: 200, body: JSON.stringify({ video_url: '/src/' + path.split('/').pop() + '.mp4' }),
    }));
    const resolveMp4FileUri = vi.fn(async (id: string) => {
      if (id === '760003') return 'https://fixture.example/video.mp4';
      started.resolve();
      return finish.promise;
    });
    const spy = vi.spyOn(nativeFqapiMod, 'tryLoadNativeFqapi').mockReturnValue({
      isAvailable: () => true, initEngine: async () => true, dispatchJson, resolveMp4FileUri,
      decryptHuangguoCover: async (url) => url,
    });
    const play = (n: number) => resolveFanqiePlaybackUrl(
      'https://hongguoduanju.com/__fanqie_ep__/76000' + n + '.mp4', { signal: new AbortController().signal },
    );
    try {
      const busy = Promise.all([play(1), play(1)]);
      await started.promise;
      await vi.advanceTimersByTimeAsync(420);
      expect(getFanqieWriteProgress().free).toBe(3);
      finish.resolve('file:///cache/1.mp4');
      await busy;
      expect(resolveMp4FileUri).toHaveBeenCalledTimes(1);
      expect(getFanqieWriteProgress()).toEqual({
        latest: { at: Date.now(), ms: 420, skipped: false }, previous: undefined, free: 4, waiting: 0,
      });
      const late = Promise.withResolvers<string>();
      resolveMp4FileUri.mockReturnValueOnce(late.promise);
      const second = play(2);
      await vi.advanceTimersByTimeAsync(20);
      expect(getFanqieWriteProgress().free).toBe(3);
      clearFanqieManjuCache();
      late.resolve('file:///cache/2.mp4');
      await second;
      await play(3);
      expect(getFanqieWriteProgress().latest).toBeUndefined();
    } finally {
      finish.resolve('file:///cache/1.mp4');
      spy.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each(['busy', 'steady', 'delivered', 'clear', 'idle', 'jump', 'back', 'series'] as const)(
    '只有连续滑过并发变慢的文件时才合并后续连滑，停下能恢复播放（%s）', async mode => {
      vi.useFakeTimers();
      const pending = [Promise.withResolvers<string>(), Promise.withResolvers<string>(), Promise.withResolvers<string>()] as const;
      const dispatchJson = vi.fn(async (path: string) => JSON.stringify({
        status: 200,
        body: JSON.stringify(path.includes('/manga/')
          ? { data: { item_data_list: Array.from({ length: 7 }, (_, i) => ({ item_id: String(750001 + i) })) } }
          : { video_url: '/src/' + path.split('/').pop() + '.mp4' }),
      }));
      const resolveMp4FileUri = vi.fn(async (id: string) => {
        const job = pending[Number(id.slice(-1)) - 1];
        return job ? job.promise : 'file:///cache/' + id + '.mp4';
      });
      const spy = vi.spyOn(nativeFqapiMod, 'tryLoadNativeFqapi').mockReturnValue({
        isAvailable: () => true, initEngine: async () => true, dispatchJson, resolveMp4FileUri,
        decryptHuangguoCover: async (url) => url,
      });
      const play = (n: number, owner = new AbortController()) =>
        resolveFanqiePlaybackUrl(buildFanqieSeriesPlaceholder(mode === 'series' && n === 4 ? '750098' : '750099', n),
          { signal: owner.signal });
      const first = new AbortController();
      const second = new AbortController();
      const skip = new AbortController();
      try {
        const opening = play(1, first);
        await vi.advanceTimersByTimeAsync(300);
        const next = play(2, second);
        await vi.advanceTimersByTimeAsync(700);
        first.abort();
        pending[0].resolve('file:///cache/1.mp4');
        await expect(opening).rejects.toMatchObject({ name: 'AbortError' });
        await vi.advanceTimersByTimeAsync(200);
        const third = play(3);
        await vi.advanceTimersByTimeAsync(mode === 'steady' ? 100 : 300);
        if (mode !== 'delivered') second.abort();
        pending[1].resolve('file:///cache/2.mp4');
        if (mode === 'delivered') await expect(next).resolves.toContain('2.mp4');
        else await expect(next).rejects.toMatchObject({ name: 'AbortError' });
        if (mode === 'clear') clearFanqieManjuCache();
        if (mode === 'idle') await vi.advanceTimersByTimeAsync(500);
        const target = mode === 'jump' ? 7 : mode === 'back' ? 2 : 4;
        const fourth = play(target, skip);
        await vi.advanceTimersByTimeAsync(100);
        if (mode === 'busy') {
          expect(resolveMp4FileUri).toHaveBeenCalledTimes(3);
          skip.abort();
          await expect(fourth).rejects.toMatchObject({ name: 'AbortError' });
          const stopping = play(5);
          await vi.advanceTimersByTimeAsync(279);
          expect(resolveMp4FileUri).toHaveBeenCalledTimes(3);
          await vi.advanceTimersByTimeAsync(1);
          await expect(stopping).resolves.toContain('750005.mp4');
          await vi.advanceTimersByTimeAsync(20);
          await expect(play(6)).resolves.toContain('750006.mp4');
        } else {
          // 回看可以直接接管刚写完的文件。
          expect(resolveMp4FileUri).toHaveBeenCalledTimes(mode === 'back' ? 3 : 4);
          await expect(fourth).resolves.toContain(target + '.mp4');
        }
        pending[2].resolve('file:///cache/3.mp4');
        await expect(third).resolves.toContain('3.mp4');
      } finally {
        pending.forEach(job => job.resolve('file:///cache/cleanup.mp4'));
        spy.mockRestore();
        vi.useRealTimers();
      }
    },
  );

  it.each(['same', 'new', 'retry', 'reset', 'expired'])('刚取消的本地文件写完后，回看必须核对地址和有效期（%s）', async (mode) => {
    const file = Promise.withResolvers<string>();
    const started = Promise.withResolvers<void>();
    const url = 'https://hongguoduanju.com/__fanqie_ep__/760039.mp4';
    let src = '/src/760039.mp4';
    const dispatchJson = vi.fn(async () => JSON.stringify({
      status: 200, body: JSON.stringify({ video_url: src }),
    }));
    const resolveMp4FileUri = vi.fn().mockImplementationOnce(() => {
      started.resolve();
      return file.promise;
    }).mockResolvedValue('file:///cache/retry.mp4');
    const spy = vi.spyOn(nativeFqapiMod, 'tryLoadNativeFqapi').mockReturnValue({
      isAvailable: () => true, initEngine: async () => true, dispatchJson, resolveMp4FileUri,
      decryptHuangguoCover: async (value) => value,
    });
    vi.useFakeTimers();
    try {
      const gone = new AbortController();
      const old = resolveFanqiePlaybackUrl(url, { signal: gone.signal });
      await started.promise;
      gone.abort();
      if (mode === 'reset') clearFanqieManjuCache();
      file.resolve('file:///cache/previous.mp4');
      await expect(old).rejects.toMatchObject({ name: 'AbortError' });
      expect(peekResolvedFanqiePlaybackUrl(url)).toBeNull();
      if (mode === 'new') src = '/src/760039-new.mp4';
      if (mode === 'retry') invalidateFanqiePlaybackUrl(url);
      vi.advanceTimersByTime(mode === 'expired' ? 8000 : 1200);
      const expected = mode === 'same' ? 'file:///cache/previous.mp4' : 'file:///cache/retry.mp4';
      await expect(resolveFanqiePlaybackUrl(url)).resolves.toBe(expected);
      expect(dispatchJson).toHaveBeenCalledTimes(2);
      expect(resolveMp4FileUri).toHaveBeenCalledTimes(mode === 'same' ? 1 : 2);
    } finally {
      vi.useRealTimers();
      spy.mockRestore();
    }
  });

  it.each([false, true])('划回时复用仍在生成的同一份文件，地址变化时重新生成（换地址 %s）', async (changed) => {
    const file = Promise.withResolvers<string>();
    const creating = Promise.withResolvers<void>();
    let path = '/src/7617694487933897752.mp4';
    const dispatchJson = vi.fn(async () => JSON.stringify({
      status: 200, body: JSON.stringify({ video_url: path }),
    }));
    const resolveMp4FileUri = vi.fn().mockImplementationOnce(() => {
      creating.resolve();
      return file.promise;
    }).mockResolvedValue('file:///cache/new.mp4');
    const spy = vi.spyOn(nativeFqapiMod, 'tryLoadNativeFqapi').mockReturnValue({
      isAvailable: () => true, initEngine: async () => true, dispatchJson, resolveMp4FileUri,
      decryptHuangguoCover: async (url) => url,
    });
    try {
      const ph = 'https://hongguoduanju.com/__fanqie_ep__/7617694487933897752.mp4';
      const old = new AbortController();
      const first = resolveFanqiePlaybackUrl(ph, { signal: old.signal });
      await creating.promise;
      old.abort();
      if (changed) path = '/src/7617694487933897752-new.mp4';
      const next = resolveFanqiePlaybackUrl(ph);
      // 让两次已模拟的地址解析都完成，文件写入仍被上面的 Promise 挂起。
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(dispatchJson).toHaveBeenCalledTimes(2);
      file.resolve('file:///cache/first.mp4');
      await expect(first).rejects.toMatchObject({ name: 'AbortError' });
      const expected = changed ? 'file:///cache/new.mp4' : 'file:///cache/first.mp4';
      await expect(next).resolves.toBe(expected);
      expect(peekResolvedFanqiePlaybackUrl(ph)).toBe(expected);
      expect(resolveMp4FileUri).toHaveBeenCalledTimes(changed ? 2 : 1);
    } finally {
      file.resolve('file:///cache/first.mp4');
      spy.mockRestore();
    }
  });

  it('解析红果官网 selectorList 题材分类并放行全部官方短剧/漫剧题材', () => {
    expect(supportsVideoCatalogSortModes(FANQIE_OFFICIAL_MANJU_CATALOG_URL)).toBe(true);
    expect(supportsVideoCatalogSortModes(FANQIE_OFFICIAL_DRAMA_CATALOG_URL)).toBe(true);
    expect(supportsVideoCatalogSortModes('https://360zy.com/api.php/provide/vod')).toBe(false);

    expect(parseHongguoCategoryToken('fantasy::5967')).toEqual({
      topicSlug: 'fantasy',
      categoryJsonId: '5967',
    });

    const payload = {
      loaderData: {
        category_$: {
          selectorList: [
            {
              row_id: 1,
              row_name: '全部分类',
              items: [
                { selector_item_id: 'fantasy', show_name: '玄幻', category_json_ids: ['5967'] },
                { selector_item_id: 'romance', show_name: '爱情', category_json_ids: ['5876'] },
              ],
            },
          ],
          recommendList: [
            {
              series_id: '7717711678774709310',
              series_name: '天物觉醒',
              series_cover: 'https://p3-novel.byteimg.com/novel-pic/a.image',
              tags: ['奇幻'],
              series_episode_info: { episode_cnt: 80 },
              hot_score_data: { text: '8503万热度' },
            },
          ],
          pagination: { total: 800, pageNum: 1, pageSize: 24, totalPages: 34 },
        },
      },
    };
    const html = `<html><script>_ROUTER_DATA = ${JSON.stringify(payload)};</script></html>`;
    const parsed = parseHongguoSsrCategoryHtml(
      html,
      { defaultCategory: '漫剧', lineLabel: '红果官方（1080p）' },
      1
    );
    expect(parsed?.categories).toEqual([
      { id: 'fantasy::5967', label: '玄幻', parentId: '0', adult: false },
      { id: 'romance::5876', label: '爱情', parentId: '0', adult: false },
    ]);
    expect(filterDramaCategories(parsed?.categories ?? [], FANQIE_OFFICIAL_MANJU_CATALOG_URL)).toHaveLength(2);
  });

  it('支持红果官方「新剧榜 (new_rank)」与「最新上线 (latest)」实时排序接口与题材透传', async () => {
    const rankHtml = `<html><script>_ROUTER_DATA = ${JSON.stringify({
      loaderData: {
        'rank_new-comic-drama/page': {
          updatedText: '12月25日已更新·红果上架3天内的剧集热度排名',
          content: {
            rankList: [
              {
                seriesId: '7719999999999999001',
                title: '全球终考第四季',
                cover: 'https://p3-novel.byteimg.com/novel-pic/new1.image',
                primaryMetricText: '6799万热度',
                tags: ['冒险'],
                episodeCount: 60,
                description: '新剧简介',
              },
            ],
            pagination: { pageNum: 1, totalPages: 5 },
          },
        },
      },
    })};</script></html>`;

    const latestJson = JSON.stringify({
      isSuccess: true,
      pageNum: 1,
      pageSize: 24,
      total: 800,
      hasMore: true,
      recommendList: [
        {
          series_id: 7722102945671547928n.toString(),
          series_name: '刚上的新漫剧',
          series_cover: 'https://p6-novel.byteimg.com/novel-pic/latest1.image',
          tags: ['玄幻'],
          series_episode_info: { episode_cnt: 48 },
          episode_right_text: '全48集',
          hot_score_data: { text: '313万热度' },
        },
      ],
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, text: async () => rankHtml } as Response)
      .mockResolvedValueOnce({ ok: true, text: async () => latestJson } as Response);

    const directRank = parseHongguoRankHtml(
      rankHtml,
      { defaultCategory: '漫剧', lineLabel: '红果官方（1080p）' },
      1
    );
    expect(directRank?.items[0]?.title).toBe('全球终考第四季');
    expect(directRank?.updatedHint).toContain('12月25日已更新');

    const newRankRes = await fetchFanqieManjuCatalog({
      catalogUrl: FANQIE_OFFICIAL_MANJU_CATALOG_URL,
      sortMode: 'new_rank',
      page: 1,
      fetchImpl: fetchMock,
    });
    expect(newRankRes.items).toHaveLength(1);
    expect(newRankRes.items[0]?.title).toBe('全球终考第四季');
    expect(newRankRes.items[0]?.remarks).toBe('6799万热度 · 全60集');
    expect(newRankRes.nextPage).toBe(2);
    expect(newRankRes.updatedHint).toContain('12月25日已更新');
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://hongguoduanju.com/rank/new-comic-drama');

    const latestRes = await fetchFanqieManjuCatalog({
      catalogUrl: FANQIE_OFFICIAL_MANJU_CATALOG_URL,
      sortMode: 'latest',
      categoryId: 'fantasy::5967',
      page: 1,
      fetchImpl: fetchMock,
    });
    expect(latestRes.items).toHaveLength(1);
    expect(latestRes.items[0]?.title).toBe('刚上的新漫剧');
    expect(latestRes.nextPage).toBe(2);
    expect(latestRes.updatedHint).toContain('最新上架');
    const latestUrl = String(fetchMock.mock.calls[1]?.[0]);
    expect(latestUrl).toContain('/api/category/page/?');
    expect(latestUrl).toContain('content_type=3');
    expect(latestUrl).toContain('sort_type=2');
    expect(latestUrl).toContain('category_json_ids=5967');
  });
});
