import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearVideoCatalogSnapshots,
  loadVideoCatalogSnapshot,
  resetVideoCatalogSnapshotsMemoryForTest,
  saveVideoCatalogSnapshot,
} from '../../src/infrastructure/video/videoCatalogCache';
import { clearVideoWatchHistory } from '../../src/infrastructure/video/videoWatchHistory';
import type { MacCmsVideo } from '../../src/infrastructure/video/macCmsClient';

function makeVideo(id: string): MacCmsVideo {
  return {
    id,
    title: `测试影片 ${id}`,
    category: '国漫',
    rating: 'general',
    posterUrl: `https://img.example.com/${id}.jpg`,
    description: null,
    updatedAt: '2026-12-24 12:00:00',
    remarks: '更新至24集',
    year: '2026',
    lines: [
      {
        id: 'line-1',
        label: '线路 1',
        episodes: [{ id: 'ep-1', title: '第1集', url: `https://cdn.example.com/${id}.m3u8`, contentType: 'hls' }],
      },
    ],
  };
}

describe('videoCatalogCache 影视/短剧片单 SWR 持久化快照', () => {
  const backing = new Map<string, string>();

  beforeEach(() => {
    backing.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => backing.set(k, v),
      removeItem: (k: string) => backing.delete(k),
    });
    clearVideoCatalogSnapshots();
    resetVideoCatalogSnapshotsMemoryForTest();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('保存第 1 页片单并在重启内存重置后立刻恢复（截断至 24 条）', () => {
    const items = Array.from({ length: 30 }, (_, idx) => makeVideo(`v-${idx + 1}`));
    const now = Date.now();
    saveVideoCatalogSnapshot({
      cacheKey: 'modu-cn::',
      items,
      categories: [{ id: '1', label: '国产动漫' }],
      page: 1,
      nextPage: 2,
      loadedAt: now,
    });

    // 模拟重启 App：清空内存态，仅从 localStorage 读取
    resetVideoCatalogSnapshotsMemoryForTest();
    const restored = loadVideoCatalogSnapshot('modu-cn::', now + 10_000);
    expect(restored).not.toBeNull();
    expect(restored!.items).toHaveLength(24);
    expect(restored!.items[0]?.id).toBe('v-1');
    expect(restored!.nextPage).toBe(2);
    expect(restored!.categories).toEqual([{ id: '1', label: '国产动漫' }]);
  });

  it('超过 7 天过期失效，且 LRU 最多保留 32 个最近访问的源', () => {
    const base = 1_700_000_000_000;
    for (let i = 0; i < 34; i += 1) {
      saveVideoCatalogSnapshot({
        cacheKey: `src-${i}::`,
        items: [makeVideo(`v-${i}`)],
        categories: [],
        page: 1,
        nextPage: 2,
        loadedAt: base + i * 1000,
      });
    }
    resetVideoCatalogSnapshotsMemoryForTest();
    // 最旧的 src-0 / src-1 被淘汰，保留最近 32 个
    expect(loadVideoCatalogSnapshot('src-0::', base + 40_000)).toBeNull();
    expect(loadVideoCatalogSnapshot('src-1::', base + 40_000)).toBeNull();
    expect(loadVideoCatalogSnapshot('src-33::', base + 40_000)?.items[0]?.id).toBe('v-33');
    // 超过 7 天返回 null
    expect(loadVideoCatalogSnapshot('src-33::', base + 7 * 24 * 60 * 60 * 1000 + 60_000)).toBeNull();
  });

  it('清空观看历史时同步清空片单持久化快照', () => {
    const now = Date.now();
    saveVideoCatalogSnapshot({
      cacheKey: 'modu-cn::',
      items: [makeVideo('v-1')],
      categories: [],
      page: 1,
      nextPage: null,
      loadedAt: now,
    });
    expect(loadVideoCatalogSnapshot('modu-cn::', now)).not.toBeNull();

    clearVideoWatchHistory();
    resetVideoCatalogSnapshotsMemoryForTest();
    expect(loadVideoCatalogSnapshot('modu-cn::', now)).toBeNull();
  });
});
