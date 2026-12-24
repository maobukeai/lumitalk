import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearPrefetchCacheForTest,
  isHlsStreamLikeUrl,
  isMp4StreamLikeUrl,
  lookupPrefetchedHlsResource,
  prefetchNextEpisodeManifest,
  rememberProxyPreferredHost,
  resolveWebPrefetchUrl,
} from '../../src/components/video/videoPlaybackTuning';
import { getComicImageHeaders } from '../../src/components/reader/comicManifest';

describe('videoPlaybackTuning 短剧预加载与代理缓存键一致性', () => {
  beforeEach(() => {
    clearPrefetchCacheForTest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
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
});
