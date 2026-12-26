import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildVirtualFoliateBook } from '../../src/components/reader/foliateBookAdapter';
import { decodeManwaImage, decodeManwaImageAsync } from '../../src/infrastructure/bookSource/manwaImageDecoder';
import {
  clearAllComicAssets,
  getComicAssetRecord,
  saveComicAssets,
} from '../../src/infrastructure/storage/comicAssetStore';
import {
  clearPrefetchCacheForTest,
  prefetchNextEpisodeManifest,
} from '../../src/components/video/videoPlaybackTuning';
import {
  isVideoCatalogSnapshotStale,
  VIDEO_SNAPSHOT_DISPLAY_TTL_MS,
  VIDEO_SNAPSHOT_STALE_MS,
} from '../../src/infrastructure/video/videoCatalogCache';
import type { KnowledgeItem } from '../../src/domain/types';

describe('全栈性能优化核心不变量回归测试', () => {
  beforeEach(async () => {
    clearPrefetchCacheForTest();
    await clearAllComicAssets();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('foliateBookAdapter O(1) 章节体积估算不依赖全文正则扫描且满足最小下界', () => {
    const mkCard = (id: string, rawLen: number): KnowledgeItem => ({
      id,
      bookId: 'perf-book',
      bookTitle: '性能优化测试书',
      chapterId: `ch-${id}`,
      chapterIndex: 1,
      chapterTitle: '第一章',
      title: `节 ${id}`,
      dimension: 'empathy',
      source: 'user',
      sourceLabel: '测试',
      summary: '摘要',
      coreMechanism: '原理',
      lifeCase: '案例',
      exampleDialogue: '对话',
      commonPitfall: '误区',
      mantra: '口诀',
      rawSourceText: rawLen > 0 ? '测'.repeat(rawLen) : undefined,
      mastery: 'new',
      bookmarked: false,
      localOnly: false,
      userNote: '',
      nextReviewAt: null,
      reviewCount: 0,
      createdAt: '2026-12-26T00:00:00.000Z',
      updatedAt: '2026-12-26T00:00:00.000Z',
    });

    const sections = Array.from({ length: 120 }, (_, idx) => {
      const card = mkCard(`c-${idx}`, idx === 0 ? 0 : 1200);
      return {
        card,
        chapter: {
          chapterId: card.chapterId!,
          chapterIndex: idx + 1,
          chapterTitle: `第 ${idx + 1} 章`,
          cards: [card],
          masteredCount: 0,
          readCardsCount: 0,
          readProgressPercent: 0,
        },
        globalIndex: idx,
        indexInChapter: 0,
      };
    });

    const t0 = performance.now();
    const vbook = buildVirtualFoliateBook({
      id: 'perf-book',
      title: '性能优化测试书',
      author: '测试作者',
      chapters: sections.map((s) => s.chapter) as never,
      sections: sections as never,
    });
    const elapsed = performance.now() - t0;

    expect(vbook.sections).toHaveLength(120);
    expect(vbook.sections[0]!.size).toBeGreaterThanOrEqual(240);
    expect(vbook.sections[1]!.size).toBe(3600);
    expect(elapsed).toBeLessThan(250);
  });

  it('decodeManwaImageAsync 异步解密与同步解密字节完全一致，且可按需跳过 Base64 编码', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const syncRes = decodeManwaImage(pngBytes, { includeBase64: false });
    const asyncRes = await decodeManwaImageAsync(pngBytes, { includeBase64: false });

    expect(syncRes.mimeType).toBe('image/png');
    expect(syncRes.base64).toBe('');
    expect(asyncRes.mimeType).toBe('image/png');
    expect(asyncRes.base64).toBe('');
    expect(Array.from(asyncRes.bytes)).toEqual(Array.from(pngBytes));
  });

  it('comicAssetStore 内存缓存遵守 64MB LRU 有界淘汰上限，防止百页长漫 OOM', async () => {
    // 写入 5 张 18MB 图片（共 90MB > 64MB），早期图片应被内存 LRU 优雅淘汰
    const mkBytes = (tag: number) => {
      const b = new Uint8Array(18 * 1024 * 1024);
      b[0] = tag;
      return b;
    };
    for (let i = 0; i < 5; i += 1) {
      await saveComicAssets('big-manga', [
        { assetKey: `p-${i}`, mimeType: 'image/jpeg', bytes: mkBytes(i + 1) },
      ]);
    }
    const oldest = await getComicAssetRecord('big-manga', 'p-0');
    const newest = await getComicAssetRecord('big-manga', 'p-4');
    expect(oldest).toBeNull();
    expect(newest).not.toBeNull();
    expect(new Uint8Array(newest!.bytes)[0]).toBe(5);
  });

  it('prefetchNextEpisodeManifest 优先预热多码率主清单中的最高分辨率档位以对齐播放器 startLevel', async () => {
    const masterUrl = 'https://cdn.example.com/drama/master.m3u8';
    const fetchMock = vi.fn(async (url: string) => {
      if (url === masterUrl) {
        return {
          ok: true,
          url,
          text: async () =>
            [
              '#EXTM3U',
              '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
              '360p/index.m3u8',
              '#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1920x1080',
              '1080p/index.m3u8',
            ].join('\n'),
        };
      }
      if (url.endsWith('/1080p/index.m3u8')) {
        return {
          ok: true,
          url,
          text: async () => '#EXTM3U\n#EXTINF:2,\n000.ts\n',
        };
      }
      return { ok: true, url, arrayBuffer: async () => new ArrayBuffer(16) };
    });
    vi.stubGlobal('fetch', fetchMock);

    prefetchNextEpisodeManifest(masterUrl);
    await new Promise((r) => setTimeout(r, 40));

    const called = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(called).toContain('https://cdn.example.com/drama/1080p/index.m3u8');
    expect(called).toContain('https://cdn.example.com/drama/1080p/000.ts');
    expect(called).not.toContain('https://cdn.example.com/drama/360p/index.m3u8');
  });

  it('videoCatalogCache 解耦 7 天展示有效期与 3 分钟后台静默刷新阈值', () => {
    expect(VIDEO_SNAPSHOT_DISPLAY_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(VIDEO_SNAPSHOT_STALE_MS).toBe(3 * 60 * 1000);
    const now = 1_700_000_000_000;
    expect(isVideoCatalogSnapshotStale({ loadedAt: now - 60_000 }, now)).toBe(false);
    expect(isVideoCatalogSnapshotStale({ loadedAt: now - 3 * 60 * 1000 - 1 }, now)).toBe(true);
  });
});
