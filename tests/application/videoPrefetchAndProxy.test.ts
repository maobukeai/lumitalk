import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HlsConfig } from 'hls.js';
import {
  clearPrefetchCacheForTest,
  createPrefetchAwareHlsLoader,
  forgetProxyPreferredHost,
  getWarmDramaStart,
  isHlsStreamLikeUrl,
  isMp4StreamLikeUrl,
  lookupPrefetchedHlsResource,
  prefetchNextEpisodeManifest,
  rememberProxyPreferredHost,
  resolveWebPlaybackStart,
  resolveWebPrefetchUrl,
  shouldPreferProxyForUrl,
  shouldSwitchSlowDirectToProxy,
} from '../../src/components/video/videoPlaybackTuning';
import { getComicImageHeaders } from '../../src/components/reader/comicManifest';

describe('videoPlaybackTuning 短剧预加载与代理缓存键一致性', () => {
  beforeEach(() => {
    clearPrefetchCacheForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('首次取片与断点、片头跳过用同一目标，不为极短视频跳过片头', () => {
    expect(resolveWebPlaybackStart(15, 10, 24)).toEqual({ seconds: 15, skippedIntro: false });
    expect(resolveWebPlaybackStart(0, 60, 24)).toEqual({ seconds: 19, skippedIntro: true });
    expect(resolveWebPlaybackStart(0, 60, 9).seconds).toBe(0);
    expect(resolveWebPlaybackStart(100, 0, 24).seconds).toBe(22);
    expect(resolveWebPlaybackStart(3, 0, 120).seconds).toBe(0);
    expect(resolveWebPlaybackStart(NaN, Infinity).seconds).toBe(0);
    expect(resolveWebPlaybackStart(0, 60).seconds).toBe(60);
  });

  it('普通片源的滚动清单只交接一次，不缓存窗口开头的旧分片，点播仍可复用', async () => {
    vi.useFakeTimers();
    const url = 'https://fixture.example/live/index.m3u8';
    const playlist = '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:40\n#EXTINF:2,\nf.ts\n';
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(playlist))
      .mockResolvedValueOnce(new Response(playlist.replace(':40', ':41')))
      .mockResolvedValueOnce(new Response(playlist + '#EXT-X-ENDLIST\n'));
    vi.stubGlobal('fetch', fetch);
    await prefetchNextEpisodeManifest(url);
    expect(fetch).toHaveBeenCalledOnce();
    expect((await lookupPrefetchedHlsResource(url, 'text'))?.data).toContain('SEQUENCE:40');
    expect(lookupPrefetchedHlsResource(url, 'text')).toBeNull();
    await prefetchNextEpisodeManifest(url);
    await vi.advanceTimersByTimeAsync(1_010);
    expect(lookupPrefetchedHlsResource(url, 'text')).toBeNull();
    await prefetchNextEpisodeManifest(url, { warmSegments: false });
    await vi.advanceTimersByTimeAsync(2_000);
    for (let i = 0; i < 2; i++) {
      expect((await lookupPrefetchedHlsResource(url, 'text'))?.data).toContain('#EXT-X-ENDLIST');
    }
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('主清单可升级为首片预热，完整 0/0 分片通过 progressive 回调只交付一次，字节范围另走网络', async () => {
    const url = 'https://fixture.example/show/index.m3u8';
    const fragment = 'https://fixture.example/show/s0.ts';
    const bytes = new Uint8Array([0x47, 1, 2, 3]);
    const fetchMock = vi.fn(async (path: string) =>
      new Response(path === url ? '#EXTM3U\n#EXTINF:2,\ns0.ts\n#EXT-X-ENDLIST' : bytes));
    vi.stubGlobal('fetch', fetchMock);
    await prefetchNextEpisodeManifest(url, { warmSegments: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await prefetchNextEpisodeManifest(url);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const network = vi.fn();
    class Loader {
      stats = { loading: {} };
      load(...args: unknown[]) { network(...args); }
      abort() {}
      destroy() {}
    }
    const onMediaCacheHit = vi.fn();
    const Wrapped = createPrefetchAwareHlsLoader(Loader as unknown as HlsConfig['loader'], {
      onMediaLoadProgress: vi.fn(), onMediaCacheHit,
    });
    const create = () => new Wrapped({} as HlsConfig);
    type LoadArgs = Parameters<InstanceType<HlsConfig['loader']>['load']>;
    const onProgress = vi.fn();
    const onSuccess = vi.fn();
    const args = [
      { url: fragment, responseType: 'arraybuffer', rangeStart: 0, rangeEnd: 0, type: 'media-fragment', frag: { sn: 0 } },
      { highWaterMark: 10_000 },
      { onProgress, onSuccess },
    ] as unknown as LoadArgs;
    create().load(...args);
    await Promise.resolve();
    expect(network).not.toHaveBeenCalled();
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(new Uint8Array(onProgress.mock.calls[0]![2])).toEqual(bytes);
    expect(onSuccess.mock.calls[0]![0].data.byteLength).toBe(0);
    const cancelled = create();
    cancelled.load(...args);
    cancelled.abort();
    await Promise.resolve();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    create().load({ ...args[0], rangeEnd: 2 }, args[1], { ...args[2], onProgress: undefined });
    expect(network).toHaveBeenCalledTimes(1);
    expect(network.mock.calls[0]![2].onProgress).toBeUndefined();
    expect(onMediaCacheHit).toHaveBeenCalledOnce();
    for (const change of [{ frag: { sn: 'initSegment' } }, { type: 'key' }]) {
      create().load({ ...args[0], ...change } as LoadArgs[0], args[1], args[2]);
    }
    await Promise.resolve();
    expect(onMediaCacheHit).toHaveBeenCalledOnce();
  });

  it('切集先接管正在下载的清单，随后旧播放器退出不会造成重新请求', async () => {
    const url = 'https://fixture.example/next.m3u8';
    const response = Promise.withResolvers<Response>();
    const fetchMock = vi.fn((_url: string, _init: RequestInit) => response.promise);
    vi.stubGlobal('fetch', fetchMock);
    const previous = new AbortController();
    const background = prefetchNextEpisodeManifest(url, { signal: previous.signal });
    const clicked = prefetchNextEpisodeManifest(url, { preconnectOnlySegments: true });
    previous.abort();
    const foreground = lookupPrefetchedHlsResource(url, 'text');
    expect(fetchMock.mock.calls[0]![1].signal?.aborted).toBe(false);
    response.resolve(new Response('#EXTM3U\n#EXTINF:2,\ns0.ts'));
    await Promise.all([background, clicked]);
    expect((await foreground)?.data).toContain('#EXTM3U');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['small', 'large', 'stalled'])('接管已选择剧集的小分片，大分片和停滞请求交还流式下载 (%s)', async (scenario) => {
    vi.useFakeTimers();
    const url = 'https://fixture.example/next.m3u8';
    const segment = 'https://fixture.example/s0.ts';
    const response = Promise.withResolvers<Response>();
    const fetchMock = vi.fn(async (path: string, _init: RequestInit) =>
      path === url ? new Response('#EXTM3U\n#EXTINF:2,\ns0.ts') : response.promise);
    vi.stubGlobal('fetch', fetchMock);
    const previous = new AbortController();
    const background = prefetchNextEpisodeManifest(url, { signal: previous.signal });
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const clicked = prefetchNextEpisodeManifest(url, { preconnectOnlySegments: true });
    previous.abort();
    const foreground = lookupPrefetchedHlsResource(segment, 'arraybuffer');
    expect(foreground).not.toBeNull();
    if (scenario === 'stalled') await vi.advanceTimersByTimeAsync(350);
    response.resolve(new Response(new Uint8Array(16), {
      headers: { 'content-length': scenario === 'large' ? '1000000' : '16' },
    }));
    await Promise.all([background, clicked]);
    if (scenario === 'small') {
      expect((await foreground)?.bytes).toBe(16);
    } else {
      expect(await foreground).toBeNull();
      expect(fetchMock.mock.calls[1]![1].signal?.aborted).toBe(true);
      expect(lookupPrefetchedHlsResource(segment, 'arraybuffer')).toBeNull();
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    { host: 'fixture.example', playlistMs: 410, elapsed: 0, wait: 424, reused: true },
    { host: 'other.example', playlistMs: 410, elapsed: 0, wait: 340, reused: false },
    { host: 'fixture.example', playlistMs: 410, elapsed: 230, wait: 340, reused: false },
    { host: 'fixture.example', playlistMs: 900, elapsed: 0, wait: 660, reused: false },
    { host: 'fixture.example', playlistMs: 160, elapsed: 0, wait: 850, reused: true, busy: true },
    { host: 'fixture.example', playlistMs: 160, elapsed: 0, wait: 910, reused: false, busy: true },
    { host: 'other.example', playlistMs: 160, elapsed: 0, wait: 340, reused: false, busy: true },
  ])('按同源清单响应时间接管首片 $host +$playlistMs/$elapsed/$wait', async ({ host, playlistMs, elapsed, wait, reused, busy }) => {
    vi.useFakeTimers();
    const url = 'https://fixture.example/index.m3u8';
    const segment = 'https://' + host + '/s0.ts';
    const manifest = Promise.withResolvers<Response>();
    const body = Promise.withResolvers<Response>();
    const fetch = vi.fn((path: string, _init: RequestInit) => path === url ? manifest.promise : body.promise);
    vi.stubGlobal('fetch', fetch);
    const warming = prefetchNextEpisodeManifest(url, {
      previousStart: busy ? { origin: 'https://fixture.example', elapsedMs: 780 } : undefined,
    });
    await vi.advanceTimersByTimeAsync(playlistMs);
    manifest.resolve(new Response('#EXTM3U\n#EXTINF:2,\n' + segment));
    await vi.advanceTimersByTimeAsync(elapsed + 1);
    await prefetchNextEpisodeManifest(url, { preconnectOnlySegments: true });
    const foreground = lookupPrefetchedHlsResource(segment, 'arraybuffer');
    expect(foreground).not.toBeNull();
    await vi.advanceTimersByTimeAsync(wait);
    expect(fetch.mock.calls[1]?.[1].signal?.aborted).toBe(!reused);
    body.resolve(new Response(new Uint8Array(16), { headers: { 'content-length': '16' } }));
    await warming;
    expect((await foreground)?.bytes).toBe(reused ? 16 : undefined);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('大首片的实际耗时会限制后续并发，但不会延长首片的等待上限', async () => {
    vi.useFakeTimers();
    const url = 'https://fixture.example/big/index.m3u8';
    const body = Promise.withResolvers<Response>();
    vi.stubGlobal('fetch', vi.fn(async (path: string) =>
      path === url ? new Response('#EXTM3U\n#EXTINF:2,\ns0.ts') : body.promise));
    const warm = prefetchNextEpisodeManifest(url);
    await vi.advanceTimersByTimeAsync(760);
    body.resolve(new Response(new Uint8Array(800_000), { headers: { 'content-length': '800000' } }));
    await warm;
    expect(getWarmDramaStart(url)).toEqual({ elapsedMs: 760, origin: undefined });
  });

  it('预取网络忽略取消时，前台等待有上限，迟到的清单不能写回缓存', async () => {
    vi.useFakeTimers();
    const url = 'https://fixture.example/slow.m3u8';
    const response = Promise.withResolvers<Response>();
    const fetchMock = vi.fn((_url: string, _init: RequestInit) => response.promise);
    vi.stubGlobal('fetch', fetchMock);
    const background = prefetchNextEpisodeManifest(url);
    const joined = lookupPrefetchedHlsResource(url, 'text');
    expect(joined).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1_250);
    await expect(joined).resolves.toBeNull();
    expect(fetchMock.mock.calls[0]![1].signal?.aborted).toBe(true);
    response.resolve(new Response('#EXTM3U\n#EXTINF:2,\ns0.ts'));
    await background;
    expect(lookupPrefetchedHlsResource(url, 'text')).toBeNull();
  });

  it('不缓存错误页、部分响应、超大切片，不把 BYTERANGE 当完整文件预取', async () => {
    const url = 'https://fixture.example/bad.m3u8';
    const manifest = '#EXTM3U\n#EXTINF:2,\ns0.ts\n#EXTINF:2,\ns1.ts';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('<html>Bad Gateway</html>'))
      .mockResolvedValueOnce(new Response(manifest))
      .mockResolvedValueOnce(new Response('half', { status: 206 }))
      .mockResolvedValueOnce(new Response('oversized', { headers: { 'content-length': '7000000' } }))
      .mockResolvedValueOnce(new Response('#EXTM3U\n#EXTINF:3,\n#EXT-X-BYTERANGE:256@0\nbig.mp4'));
    vi.stubGlobal('fetch', fetchMock);
    await prefetchNextEpisodeManifest(url);
    expect(lookupPrefetchedHlsResource(url, 'text')).toBeNull();
    await prefetchNextEpisodeManifest(url);
    expect(lookupPrefetchedHlsResource('https://fixture.example/s0.ts', 'arraybuffer')).toBeNull();
    expect(lookupPrefetchedHlsResource('https://fixture.example/s1.ts', 'arraybuffer')).toBeNull();
    await prefetchNextEpisodeManifest('https://fixture.example/range.m3u8');
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('3G 网络不抢先下载高码率子清单，网络恢复后可继续预热', async () => {
    const master = 'https://fixture.example/master.m3u8';
    const playlist = '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=640x360\nlow.m3u8\n' +
      '#EXT-X-STREAM-INF:RESOLUTION=1920x1080\nhigh.m3u8\n';
    const connection = { effectiveType: '3g' };
    vi.stubGlobal('navigator', { connection });
    const fetch = vi.fn(async (url: string) => new Response(url === master ? playlist : '#EXTM3U\n#EXT-X-ENDLIST'));
    vi.stubGlobal('fetch', fetch);
    await prefetchNextEpisodeManifest(master, { preconnectOnlySegments: true });
    expect(fetch).toHaveBeenCalledOnce();
    connection.effectiveType = '4g';
    await prefetchNextEpisodeManifest(master);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([master, 'https://fixture.example/high.m3u8']);
  });

  it('省流量时不预取分片或 MP4 文件，过期清单可以重新拉取', async () => {
    vi.useFakeTimers();
    const url = 'https://fixture.example/save.m3u8';
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    const fetchMock = vi.fn(async () => new Response('#EXTM3U\n#EXTINF:3,\ns.ts'));
    vi.stubGlobal('fetch', fetchMock);
    await prefetchNextEpisodeManifest(url);
    await prefetchNextEpisodeManifest('https://fixture.example/file.mp4');
    await prefetchNextEpisodeManifest(url);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(181_000);
    expect(lookupPrefetchedHlsResource(url, 'text')).toBeNull();
    await prefetchNextEpisodeManifest(url);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('桌面端已准备好的本地媒体不再额外拷贝开头的文件内容', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await prefetchNextEpisodeManifest('http://qingyu-media.localhost/file?path=demo.mp4');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('同时识别裸 URL 与本地开发代理 rewrite=hls URL', () => {
    const rawHls = 'https://cdn.example.com/play/ep2/index.m3u8?auth=1';
    const proxiedHls = `http://localhost:8081/__dev_opds_proxy?url=${encodeURIComponent(rawHls)}&rewrite=hls`;
    const rawMp4 = 'http://localhost:8081/__fqapi/src/7716029262456687640.mp4';
    const proxiedMp4 = `http://localhost:8081/__dev_opds_proxy?url=${encodeURIComponent('https://cdn.example.com/ep2.mp4')}`;

    expect(isHlsStreamLikeUrl(rawHls)).toBe(true);
    expect(isHlsStreamLikeUrl(proxiedHls)).toBe(true);
    expect(isMp4StreamLikeUrl(rawMp4)).toBe(true);
    expect(isMp4StreamLikeUrl(proxiedMp4)).toBe(true);
    expect(isHlsStreamLikeUrl(rawMp4)).toBe(false);
  });

  it('本地开发模式下对已记住的代理域名输出与播放器一致的 rewrite=hls 地址', () => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost:8081' } });
    const raw = 'https://play.modujx17.com/20261223/ep2/index.m3u8';
    expect(resolveWebPrefetchUrl(raw)).toBe(raw);
    rememberProxyPreferredHost(raw);
    expect(resolveWebPrefetchUrl(raw)).toBe(
      `http://localhost:8081/__dev_opds_proxy?url=${encodeURIComponent(raw)}&rewrite=hls`
    );
  });

  it('代理 AES-128 HLS 预热会顺序拉取主清单、子清单、密钥与前 2 个分片', async () => {
    const masterUrl =
      'http://localhost:8081/__dev_opds_proxy?url=https%3A%2F%2Fcdn.example.com%2Fep2%2Findex.m3u8&rewrite=hls';
    const variantPath =
      '/__dev_opds_proxy?url=https%3A%2F%2Fcdn.example.com%2Fep2%2F1080p.m3u8&rewrite=hls';
    const keyPath = '/__dev_opds_proxy?url=https%3A%2F%2Fcdn.example.com%2Fep2%2Fenc.key';
    const seg0Path = '/__dev_opds_proxy?url=https%3A%2F%2Fcdn.example.com%2Fep2%2F000.ts';
    const seg1Path = '/__dev_opds_proxy?url=https%3A%2F%2Fcdn.example.com%2Fep2%2F001.ts';
    const seg2Path = '/__dev_opds_proxy?url=https%3A%2F%2Fcdn.example.com%2Fep2%2F002.ts';

    const fetchMock = vi.fn(async (url: string) => {
      if (url === masterUrl) {
        return {
          ok: true,
          text: async () => `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\n${variantPath}\n`,
        };
      }
      if (url.endsWith('1080p.m3u8&rewrite=hls')) {
        return {
          ok: true,
          text: async () =>
            `#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="${keyPath}"\n#EXTINF:2,\n${seg0Path}\n#EXTINF:2,\n${seg1Path}\n#EXTINF:2,\n${seg2Path}\n`,
        };
      }
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(16) };
    });
    vi.stubGlobal('fetch', fetchMock);

    prefetchNextEpisodeManifest(masterUrl);
    await new Promise((r) => setTimeout(r, 40));

    const called = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(called).toEqual([
      masterUrl,
      `http://localhost:8081${variantPath}`,
      `http://localhost:8081${keyPath}`,
      `http://localhost:8081${seg0Path}`,
      `http://localhost:8081${seg1Path}`,
    ]);
  });

  it('预热中断或失败时回滚去重记录，后续仍可重新预热', async () => {
    const url = 'https://cdn.example.com/ep3/index.m3u8';
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('network abort'))
      .mockResolvedValueOnce({
        ok: true,
        text: async () => '#EXTM3U\n#EXTINF:2,\n000.ts\n',
      })
      .mockResolvedValueOnce({
        ok: true,
        arrayBuffer: async () => new ArrayBuffer(8),
      });
    vi.stubGlobal('fetch', fetchMock);

    prefetchNextEpisodeManifest(url);
    await new Promise((r) => setTimeout(r, 30));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    prefetchNextEpisodeManifest(url);
    await new Promise((r) => setTimeout(r, 30));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('原生漫画与黄果封面防盗链域名返回与开发代理一致的 Referer 头', () => {
    expect(getComicImageHeaders('https://img.guazicdn.com/a/1.jpg')).toEqual({
      Referer: 'https://www.guazimanhua.com/',
    });
    expect(getComicImageHeaders('https://mhpic.yqmh.com/comic/1.jpg')).toEqual({
      Referer: 'https://www.kanman.com/',
    });
    expect(getComicImageHeaders('https://c-nd2-1.6wm.top/chapter/1.webp')).toEqual({
      Referer: 'https://baozimh.org/',
    });
    expect(getComicImageHeaders('https://pic.hfdqcn.cn/cover/1.jpg')).toEqual({
      Referer: 'https://huangguoai.com/',
    });
    expect(getComicImageHeaders('https://cdn.example.com/1.jpg')).toBeUndefined();
    expect(getComicImageHeaders('http://img.guazicdn.com/a/1.jpg')).toBeUndefined();
  });

  it('HLS 预热写入内存缓存并支持在途合并，hls.js 复用时返回独立副本且零重复请求', async () => {
    const m3u8Url = 'https://play.modujx17.com/demo/index.m3u8';
    const segUrl = 'https://bf.modujx17.com/demo/seg0.ts';
    const segBytes = new Uint8Array([0x47, 0x40, 0x11, 0x22]).buffer;
    const fetchMock = vi.fn(async (url: string) => {
      if (url === m3u8Url) {
        return {
          ok: true,
          url,
          text: async () => `#EXTM3U\n#EXTINF:4,\n${segUrl}\n`,
        };
      }
      return {
        ok: true,
        url,
        arrayBuffer: async () => segBytes.slice(0),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    prefetchNextEpisodeManifest(m3u8Url);
    // 发起瞬间即可命中在途 Promise，无需重复 fetch
    const inflightHit = lookupPrefetchedHlsResource(m3u8Url, 'text');
    expect(inflightHit).not.toBeNull();
    const manifestHit = await inflightHit;
    expect(manifestHit?.data).toContain('#EXTM3U');

    await new Promise((r) => setTimeout(r, 30));
    const segHit1 = await lookupPrefetchedHlsResource(segUrl, 'arraybuffer');
    const segHit2 = await lookupPrefetchedHlsResource(segUrl, 'arraybuffer');
    expect(segHit1?.bytes).toBe(4);
    expect(segHit2?.bytes).toBe(4);
    // 两次取出的是独立 ArrayBuffer 副本，Worker 转移所有权不会污染缓存
    expect(segHit1?.data).not.toBe(segHit2?.data);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('在途大体积切片被播放器接管时主动取消非流式预热，交给 hls.js 原生 progressive 流式下载', async () => {
    const segUrl = 'https://bf.modujx17.com/demo/slow_seg0.ts';
    const m3u8Url = 'https://play.modujx17.com/demo/slow_ep.m3u8';
    let aborted = false;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url === m3u8Url) {
        return Promise.resolve({
          ok: true,
          url,
          text: async () => `#EXTM3U\n#EXTINF:4,\n${segUrl}\n`,
        });
      }
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          reject(new Error('aborted'));
        });
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    prefetchNextEpisodeManifest(m3u8Url);
    await new Promise((r) => setTimeout(r, 20));
    expect(lookupPrefetchedHlsResource(segUrl, 'arraybuffer')).toBeNull();
    expect(aborted).toBe(true);
  });

  it('点击预热模式 preconnectOnlySegments 仅预拉清单与密钥，不发整段切片 arrayBuffer 请求', async () => {
    const m3u8Url = 'https://play.modujx17.com/click/index.m3u8';
    const keyUrl = 'https://play.modujx17.com/click/enc.key';
    const segUrl = 'https://bf.modujx17.com/click/seg0.ts';
    const fetchMock = vi.fn(async (url: string) => {
      if (url === m3u8Url) {
        return {
          ok: true,
          url,
          text: async () => `#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="${keyUrl}"\n#EXTINF:4,\n${segUrl}\n`,
        };
      }
      return { ok: true, url, arrayBuffer: async () => new ArrayBuffer(16) };
    });
    vi.stubGlobal('fetch', fetchMock);

    prefetchNextEpisodeManifest(m3u8Url, { preconnectOnlySegments: true });
    await new Promise((r) => setTimeout(r, 30));
    const called = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(called).toEqual([m3u8Url, keyUrl]);
  });

  it('持久化代理偏好主机并正确判定首帧直连过慢切换', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });

    const url = 'https://play.modujx17.com/20261224/ep1/index.m3u8';
    rememberProxyPreferredHost(url);
    expect(shouldPreferProxyForUrl(url)).toBe(true);
    expect(store.size).toBe(1);
    forgetProxyPreferredHost(url);
    expect(shouldPreferProxyForUrl(url)).toBe(false);

    // 3.2s 无任何字节 -> 切代理
    expect(shouldSwitchSlowDirectToProxy({ elapsedMs: 3200, loadedBytes: 0 })).toBe(true);
    // 2.2s 仅下载 180KB (约 82 KB/s) 且总长 1MB -> 切代理
    expect(shouldSwitchSlowDirectToProxy({ elapsedMs: 2200, loadedBytes: 180 * 1024, totalBytes: 1024 * 1024 })).toBe(true);
    // 2.2s 已下载 600KB (约 272 KB/s) -> 保持直连
    expect(shouldSwitchSlowDirectToProxy({ elapsedMs: 2200, loadedBytes: 600 * 1024, totalBytes: 1024 * 1024 })).toBe(false);
    // 2.2s 已经下完 -> 保持直连
    expect(shouldSwitchSlowDirectToProxy({ elapsedMs: 2200, loadedBytes: 126 * 1024, totalBytes: 126 * 1024 })).toBe(false);
  });
});
