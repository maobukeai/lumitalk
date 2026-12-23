import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildHuangguoPlaybackPlaceholder,
  clearHuangguoPlaybackCache,
  fetchHuangguoCatalog,
  HUANGGUO_CATALOG_URL,
  isHuangguoCatalogUrl,
  isHuangguoPlaybackPlaceholder,
  parseHuangguoPlaybackPlaceholder,
  resolveHuangguoPlaybackUrl,
} from '../../src/infrastructure/video/huangguoDramaSource';
import { fetchVideoSourceCatalog } from '../../src/infrastructure/video/m3uPlaylistClient';
import { getVideoSourceAccess } from '../../src/application/videoSourceAccess';

describe('huangguoDramaSource 黄果短剧专用适配器', () => {
  beforeEach(() => {
    clearHuangguoPlaybackCache();
  });

  it('仅放行官方 HTTPS 分类 URL 并通过 drama 频道访问校验', () => {
    expect(isHuangguoCatalogUrl(HUANGGUO_CATALOG_URL)).toBe(true);
    expect(isHuangguoCatalogUrl('https://huangguoai.com/api/videos/category/ai-manju')).toBe(true);
    expect(isHuangguoCatalogUrl('https://huangguoai.com/api/videos/category/ai-huanlian')).toBe(false);
    expect(isHuangguoCatalogUrl('http://huangguoai.com/api/videos/category/ai-duanju')).toBe(false);

    expect(
      getVideoSourceAccess({
        catalogUrl: HUANGGUO_CATALOG_URL,
        authType: 'none',
        mediaKind: 'drama',
      })
    ).toEqual({ canBrowse: true, adult: true, protocol: 'mac_cms' });
  });

  it('正确构造与解析动态播放占位地址', () => {
    const ph = buildHuangguoPlaybackPlaceholder('12345', 3);
    expect(isHuangguoPlaybackPlaceholder(ph)).toBe(true);
    expect(parseHuangguoPlaybackPlaceholder(ph)).toEqual({ videoId: '12345', epNum: 3 });
    expect(parseHuangguoPlaybackPlaceholder('https://example.com/a.m3u8')).toBeNull();
  });

  it('拉取目录与关键词搜索并映射为 adult 短剧条目', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          items: [
            {
              id: 12,
              title: '神瞳觉醒 第一季',
              episode_count: 3,
              is_finished: false,
              tags: ['都市', '奇幻'],
              cover: 'https://pic.hfdqcn.cn/upload_01/a.jpg?auth_key=1',
              created_at: '2026-12-23 22:00:00',
              description: '简介内容',
            },
          ],
          pagination: { page: 1, pages: 10, total: 200 },
        },
      }),
    } as Response);

    const page = await fetchVideoSourceCatalog({
      catalogUrl: HUANGGUO_CATALOG_URL,
      page: 1,
      fetchImpl: fetchMock,
    });
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/api/videos/category/ai-duanju?page=1&size=20&sort=latest');
    expect(page.total).toBe(200);
    expect(page.nextPage).toBe(2);
    expect(page.categories?.map((c) => c.id)).toEqual(['ai-duanju', 'ai-manju']);
    expect(page.items[0]?.rating).toBe('adult');
    expect(page.items[0]?.lines[0]?.episodes).toHaveLength(3);
    expect(page.items[0]?.lines[0]?.episodes[1]?.title).toBe('第2集');
    expect(isHuangguoPlaybackPlaceholder(page.items[0]!.lines[0]!.episodes[1]!.url)).toBe(true);

    await fetchHuangguoCatalog({
      catalogUrl: HUANGGUO_CATALOG_URL,
      query: '神瞳',
      page: 2,
      fetchImpl: fetchMock,
    });
    expect(fetchMock.mock.calls[1]?.[0]).toContain('/api/search?q=%E7%A5%9E%E7%9E%B3&page=2&size=20');
  });

  it('通过 POST /episodes/{ep}/playback 动态解析真实 HLS 地址并缓存', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          streams: {
            main: 'https://yd-lphu-hls.bustvg.cn/videos5/demo/index.m3u8?auth_key=abc',
          },
        },
      }),
    } as Response);

    const ph = buildHuangguoPlaybackPlaceholder('12', 1);
    const first = await resolveHuangguoPlaybackUrl(ph, { fetchImpl: fetchMock });
    const second = await resolveHuangguoPlaybackUrl(ph, { fetchImpl: fetchMock });
    expect(first).toBe('https://yd-lphu-hls.bustvg.cn/videos5/demo/index.m3u8?auth_key=abc');
    expect(second).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/api/videos/12/episodes/1/playback');
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('POST');
  });
});
