import { afterEach, describe, expect, it, vi } from 'vitest';
import { matchingCatalogBooks, normalizeBookTitleForCoverMatch } from '../../src/application/catalogBookIndex';
import { loadVideoFirstPage, prepareOpeningVideoPage, putVideoPage, videoPageCacheKey } from '../../src/application/videoCatalogLoad';
import { hasPlaybackHeadroom, PlaybackStandby } from '../../src/components/video/playbackStandby';
import { validateBookCatalog, validateCachedCatalog } from '../../src/infrastructure/bookSource/catalogValidation';
import { SharedRequestPool } from '../../src/infrastructure/video/sharedRequestPool';
import { clearMacCmsCategoryCache, type MacCmsCategory } from '../../src/infrastructure/video/macCmsClient';
import { HUANGGUO_CATALOG_URL } from '../../src/infrastructure/video/huangguoDramaSource';
import { clearM3uPlaylistCache, fetchM3uCatalog, fetchVideoSourceCatalog } from '../../src/infrastructure/video/m3uPlaylistClient';
import { clearVideoCatalogSnapshots, loadVideoCatalogSnapshot, type VideoCatalogSnapshot } from '../../src/infrastructure/video/videoCatalogCache';

afterEach(() => {
  vi.useRealTimers();
  clearMacCmsCategoryCache();
  clearVideoCatalogSnapshots();
  clearM3uPlaylistCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const catalogUrl = 'https://catalog.example.com/api.php/provide/vod';
const catalog = () => Response.json({
  code: 1, page: 1, pagecount: 2,
  list: [{ vod_id: 'first', vod_name: '测试', type_id: 1, type_name: '国产剧' }],
});
const categories = () => Response.json({
  code: 1,
  class: [{ type_id: 1, type_name: '国产剧' }, { type_id: 2, type_name: '动漫' }],
});

describe('大书源目录', () => {
  const entry = { id: 'a', code: 'a', title: '  样书  ', author: ' 作者 ', categoryId: 'all',
    dimension: 'empathy', format: 'md', path: 'a.md', sizeBytes: 0 };
  const large = {
    schemaVersion: 1, sourceName: '目录', basePath: './', categories: [], updatedAt: '2026-12-01',
    books: Array.from({ length: 1701 }, (_, n) => ({ ...entry, id: String(n) })),
  };
  const cached = { sourceId: 'a', fetchedAt: '2026-12-01T00:00:00Z', catalog: large };

  it('分批校验网络目录和本地快照，保留排序、字段清理和原始报错行号', async () => {
    const postTask = vi.fn(async () => {});
    vi.stubGlobal('scheduler', { postTask });
    const full = await validateBookCatalog(large);
    const hit = await validateCachedCatalog(cached);
    expect(postTask.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(full.data?.books).toHaveLength(1701);
    expect(full.data?.books[1600]).toMatchObject({ id: '1600', title: '样书', author: '作者' });
    expect(hit.data?.catalog).toEqual(full.data);
    expect(large.books[1600]?.title).toBe('  样书  ');
    const bad = { ...large, books: [...large.books, { ...entry, path: '../bad' }] };
    expect((await validateBookCatalog(bad)).error?.issues[0]?.path).toEqual(['books', 1701, 'path']);
    expect((await validateCachedCatalog({ ...cached, catalog: bad })).error?.issues[0]?.path)
      .toEqual(['catalog', 'books', 1701, 'path']);
    expect((await validateBookCatalog({ ...large, unexpected: true })).success).toBe(false);
    expect((await validateCachedCatalog({ ...cached, unexpected: true })).success).toBe(false);
  });

  it('让出线程后收到取消，不再返回目录结果', async () => {
    const controller = new AbortController();
    vi.stubGlobal('scheduler', { postTask: async () => controller.abort() });
    await expect(validateBookCatalog(large, controller.signal)).rejects.toThrow('已取消');
  });
});

describe('切源和分页', () => {
  it('按住后滑走会取消请求，已交给页面的下载不受松手清理影响', async () => {
    const pending = Promise.withResolvers<Response>();
    const signals: AbortSignal[] = [];
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, options?: RequestInit) => {
      const signal = options!.signal!;
      signals.push(signal);
      if (signals.length === 1) {
        return new Promise<Response>((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(new Error('已取消')), { once: true }));
      }
      return pending.promise;
    });
    const request = { catalogUrl, fetchImpl, cacheKey: videoPageCacheKey('press'), skipCategories: true };
    const cancel = prepareOpeningVideoPage(request);
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    cancel?.();
    expect(signals[0]!.aborted).toBe(true);
    expect(loadVideoCatalogSnapshot(request.cacheKey)).toBeNull();
    const release = prepareOpeningVideoPage(request);
    const first = vi.fn();
    const page = loadVideoFirstPage(request, first, vi.fn());
    cancel?.();
    release?.();
    pending.resolve(catalog());
    await page;
    expect(signals[1]!.aborted).toBe(false);
    expect(first).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('源首页按排序和分类分开保存，排序改变时重新获取', async () => {
    expect(videoPageCacheKey('a', null, 'hot')).toBe('a::');
    expect(videoPageCacheKey('a', '12')).toBe('a::12');
    expect(videoPageCacheKey('a', null, 'latest')).toBe('a::::latest');
    expect(videoPageCacheKey('a', '12', 'new_rank')).toBe('a::12::new_rank');
    const fetchImpl = vi.fn(async () => catalog());
    const request = { catalogUrl, fetchImpl, cacheKey: 'a::', skipCategories: true };
    prepareOpeningVideoPage({ ...request, sortMode: 'hot' });
    await loadVideoFirstPage({ ...request, sortMode: 'latest' }, vi.fn(), vi.fn());
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    clearVideoCatalogSnapshots();
    prepareOpeningVideoPage({ ...request, sortMode: 'new_rank' });
    await loadVideoFirstPage({ ...request, sortMode: 'new_rank' }, vi.fn(), vi.fn());
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('已选动态源的启动请求被页面复用，保留源的分级', async () => {
    const fetchImpl = vi.fn(async () => Response.json({
      data: { items: [{ id: 12, title: '本地测试', episode_count: 2, is_finished: true }] },
    }));
    const request = {
      catalogUrl: HUANGGUO_CATALOG_URL, fetchImpl, adultSource: true,
      cacheKey: videoPageCacheKey('dynamic'), skipCategories: true,
    };
    const cancel = prepareOpeningVideoPage(request);
    expect(cancel).toBeTypeOf('function');
    const first = vi.fn();
    await loadVideoFirstPage(request, first, vi.fn());
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(first.mock.calls[0]?.[0].items[0]).toMatchObject({ title: '本地测试', rating: 'adult' });
  });

  it('不会提前下载直播频道大清单或未识别的地址', () => {
    const fetchImpl = vi.fn(async () => catalog());
    for (const file of ['live.m3u', 'unknown.json']) {
      expect(prepareOpeningVideoPage({
        cacheKey: videoPageCacheKey('live'), catalogUrl: 'https://catalog.example.com/' + file, fetchImpl,
      })).toBeUndefined();
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('路由准备时提前请求的片单被首屏消费一次，未进入页面前不写历史缓存', async () => {
    const fetchImpl = vi.fn(async () => catalog());
    const request = { catalogUrl, fetchImpl, cacheKey: 'open::', skipCategories: true };
    prepareOpeningVideoPage(request);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loadVideoCatalogSnapshot(request.cacheKey)).toBeNull();
    const first = vi.fn();
    await loadVideoFirstPage(request, first, vi.fn());
    expect(first).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledOnce();
    prepareOpeningVideoPage(request);
    expect(fetchImpl).toHaveBeenCalledOnce();
    await loadVideoFirstPage(request, first, vi.fn());
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('切换配置、分级或清除缓存后不沿用前一份启动请求', async () => {
    const fetchImpl = vi.fn(async () => catalog());
    const request = { catalogUrl, fetchImpl, cacheKey: 'open::', skipCategories: true };
    prepareOpeningVideoPage(request);
    await loadVideoFirstPage({ ...request, adultSource: true }, vi.fn(), vi.fn());
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    clearVideoCatalogSnapshots();
    prepareOpeningVideoPage(request);
    clearVideoCatalogSnapshots();
    await loadVideoFirstPage(request, vi.fn(), vi.fn());
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('父分类先展示可用的子分类，迟到的影片仍按时间排序、按 ID 去重', async () => {
    vi.useFakeTimers();
    const other = Promise.withResolvers<Response>();
    const previews: VideoCatalogSnapshot[] = [];
    const finished: VideoCatalogSnapshot[] = [];
    const row = (id: number, date: string) => ({
      vod_id: id, vod_name: `测试片${id}`, type_id: 9, type_name: '动作片', vod_time: date,
      vod_play_url: `正片$https://cdn.example/${id}.m3u8`,
    });
    const earlier = row(100, '2026-01-01');
    const later = row(101, '2026-01-03');
    const pending = loadVideoFirstPage({
      catalogUrl, cacheKey: 'test::2', categoryId: '2', skipCategories: false,
      fetchImpl: async (url) => {
        const query = new URL(url).searchParams;
        if (query.get('ac') === 'list') return Response.json({ code: 1, class: [
          { type_id: 2, type_name: '电影' }, { type_id: 9, type_pid: 2, type_name: '动作片' },
          { type_id: 11, type_pid: 2, type_name: '喜剧片' },
        ] });
        if (query.get('t') === '11') return other.promise;
        return Response.json({ code: 1, page: 1, pagecount: 2, list: query.get('t') === '9' ? [earlier] : [] });
      },
    }, (entry) => finished.push(entry), vi.fn(), (entry) => previews.push(entry));
    await vi.advanceTimersByTimeAsync(65);
    expect(finished).toEqual([]);
    expect(previews[0]?.items.map((i) => i.title)).toEqual(['测试片100']);
    expect(previews[0]?.nextPage).toBeNull();
    expect(loadVideoCatalogSnapshot('test::2')).toBeNull();
    other.resolve(Response.json({ code: 1, page: 1, pagecount: 2, list: [earlier, later] }));
    await pending;
    await vi.advanceTimersByTimeAsync(100);
    expect(previews).toHaveLength(1);
    expect(finished[0]?.items.map((i) => i.title)).toEqual(['测试片101', '测试片100']);
    expect(finished[0]?.nextPage).toBe(2);
    expect(loadVideoCatalogSnapshot('test::2')?.items).toHaveLength(2);
  });

  it.each([true, false])('片单不等分类也不丢分类，分类先返回 %s', async (early) => {
    const slow = Promise.withResolvers<Response>();
    const first = vi.fn<(entry: VideoCatalogSnapshot) => void>();
    const late = vi.fn<(categories: MacCmsCategory[]) => void>();
    const fetchImpl = vi.fn(async (url: string) => {
      const list = url.includes('ac=list');
      if (early !== list) return slow.promise;
      return list ? categories() : catalog();
    });
    const result = loadVideoFirstPage({
      catalogUrl, fetchImpl, cacheKey: 'test::', skipCategories: false,
    }, first, late);
    if (early) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(first).not.toHaveBeenCalled();
      slow.resolve(catalog());
      await result;
      expect(first.mock.calls[0]![0].categories).toHaveLength(2);
      expect(late).not.toHaveBeenCalled();
    } else {
      await result;
      expect(first.mock.calls[0]![0].items[0]?.title).toBe('测试');
      expect(loadVideoCatalogSnapshot('test::')?.pendingCategories).toBe(true);
      slow.resolve(categories());
      await vi.waitFor(() => expect(late).toHaveBeenCalledOnce());
    }
    expect(loadVideoCatalogSnapshot('test::')?.categories).toHaveLength(2);
    expect(loadVideoCatalogSnapshot('test::')?.pendingCategories).toBe(false);
  });

  it('切走后迟到的分类不污染当前页和持久化快照', async () => {
    const slow = Promise.withResolvers<Response>();
    const controller = new AbortController();
    const late = vi.fn();
    await loadVideoFirstPage({
      catalogUrl, cacheKey: 'test::', skipCategories: false, signal: controller.signal,
      fetchImpl: async (url) => url.includes('ac=list') ? slow.promise : catalog(),
    }, vi.fn(), late);
    controller.abort();
    slow.resolve(categories());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(late).not.toHaveBeenCalled();
    expect(loadVideoCatalogSnapshot('test::')?.categories).toHaveLength(1);
  });

  it('浏览不同分类时限制内存页数，直播重试只清本源的旧分类', () => {
    const page = (cacheKey: string): VideoCatalogSnapshot => ({
      cacheKey, items: [], page: 1, loadedAt: 123, nextPage: null, categories: [],
    });
    let cache = { 'keep::': page('keep::') } as Record<string, VideoCatalogSnapshot>;
    for (let i = 0; i < 20; i++) cache = putVideoPage(cache, page('live::' + i));
    expect(Object.keys(cache)).toHaveLength(16);
    cache = putVideoPage(cache, page('other::'));
    expect(Object.keys(putVideoPage(cache, page('live::'), 'live::'))).toEqual(['other::', 'live::']);
  });

  it('搜索和点击共享相同目录；筛选条件、内容分级不同则分开请求', async () => {
    const fetch = vi.fn(async () => catalog());
    vi.stubGlobal('fetch', fetch);
    const args = { catalogUrl, query: '影片', skipCategoryHydrate: true };
    await Promise.all([
      fetchVideoSourceCatalog(args), fetchVideoSourceCatalog({ ...args, page: 1 }),
      fetchVideoSourceCatalog({ ...args, categoryId: '2' }),
      fetchVideoSourceCatalog({ ...args, adultSource: true }),
    ]);
    expect(fetch).toHaveBeenCalledTimes(3);
    await fetchVideoSourceCatalog(args);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('大直播目录分批解析，首批可操作，切源取消后不缓存半份；跨批次的频道信息保持完整', async () => {
    const text = '#EXTM3U\r\n' + Array.from({ length: 2100 }, (_, i) =>
      '#EXTINF:-1 group-title="新闻",频道' + i + '\r\nhttps://video.example.com/' + i + '.m3u8'
    ).join('\r\n');
    const fetchImpl = vi.fn(async () => new Response(text));
    const args = { catalogUrl: 'https://catalog.example.com/big.m3u', fetchImpl };
    const pause = Promise.withResolvers<void>();
    const yielded = Promise.withResolvers<void>();
    vi.stubGlobal('scheduler', { postTask: () => { yielded.resolve(); return pause.promise; } });
    const preview = vi.fn();
    const controller = new AbortController();
    const pending = fetchVideoSourceCatalog({ ...args, signal: controller.signal }, preview);
    await yielded.promise;
    await vi.waitFor(() => expect(preview).toHaveBeenCalledOnce());
    expect(preview.mock.calls[0]![0].items).toHaveLength(60);
    expect(preview.mock.calls[0]![0].nextPage).toBeNull();
    controller.abort();
    pause.resolve();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    const all = await fetchM3uCatalog(args);
    expect(all.total).toBe(2100);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const boundary = await fetchM3uCatalog({ ...args, query: '频道767' });
    expect(boundary.items[0]!.lines[0]!.episodes[0]!.url).toBe('https://video.example.com/767.m3u8');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('大直播列表翻页不再解析 URL，返回值互不污染且分级隔离', async () => {
    const text = '#EXTM3U\n' + Array.from({ length: 123 }, (_, i) =>
      '#EXTINF:-1 group-title="News",台' + i + '\nhttps://video.example.com/' + i + '.m3u8'
    ).join('\n');
    const fetchImpl = vi.fn(async () => new Response(text));
    const args = { catalogUrl: 'https://catalog.example.com/a.m3u', fetchImpl };
    const first = await fetchM3uCatalog(args);
    first.items[0]!.lines[0]!.episodes[0]!.url = 'changed';
    const second = await fetchM3uCatalog({ ...args, page: 2 });
    expect(second.items[0]!.title).toBe('台60');
    const again = await fetchM3uCatalog({ ...args, query: '台0' });
    expect(again.items[0]!.lines[0]!.episodes[0]!.url).not.toBe('changed');
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect((await fetchM3uCatalog({ ...args, adultSource: true })).items[0]!.rating).toBe('adult');
    expect(again.items[0]!.rating).toBe('general');
  });
});

describe('播放器和预热交接', () => {
  it('启动时同步失败或取消也能释放请求，后续点播仍能重试', async () => {
    const pool = new SharedRequestPool<string>();
    await expect(pool.run('ep', undefined, () => { throw new Error('启动失败'); })).rejects.toThrow('启动失败');
    const owner = new AbortController();
    const start = vi.fn((_signal: AbortSignal) => {
      owner.abort();
      return new Promise<string>(() => {});
    });
    await expect(pool.run('ep', owner.signal, start)).rejects.toMatchObject({ name: 'AbortError' });
    expect(start.mock.calls[0]![0].aborted).toBe(true);
    await expect(pool.run('ep', undefined, async () => 'ok')).resolves.toBe('ok');
  });

  it('独立取消一个消费者不会取消播放，最后一个离开后立即允许重试', async () => {
    const pool = new SharedRequestPool<string>();
    const start = vi.fn((_signal: AbortSignal) => new Promise<string>(() => {}));
    const first = new AbortController();
    const second = new AbortController();
    const a = pool.run('ep', first.signal, start);
    const b = pool.run('ep', second.signal, start);
    expect(start).toHaveBeenCalledOnce();
    first.abort();
    await expect(a).rejects.toMatchObject({ name: 'AbortError' });
    expect(start.mock.calls[0]![0].aborted).toBe(false);
    second.abort();
    await expect(b).rejects.toMatchObject({ name: 'AbortError' });
    expect(start.mock.calls[0]![0].aborted).toBe(true);
    await expect(pool.run('ep', undefined, async () => 'ok')).resolves.toBe('ok');
  });

  it('只允许接管同一个播放地址，失败、跳集、关闭时释放未用实例', () => {
    const slot = new PlaybackStandby<{ release(): void; status: string }>();
    const ready = { release: vi.fn(), status: 'readyToPlay' };
    const stale = { release: vi.fn(), status: 'loading' };
    const error = { release: vi.fn(), status: 'error' };
    const closeOld = slot.prepare('a', () => ready);
    expect(slot.isReady('a')).toBe(true);
    expect(slot.isReady('b')).toBe(false);
    expect(slot.take('a')).toBe(ready);
    expect(slot.isReady('a')).toBe(false);
    slot.prepare('b', () => stale);
    expect(slot.isReady('b')).toBe(false);
    closeOld();
    expect(ready.release).not.toHaveBeenCalled();
    expect(stale.release).not.toHaveBeenCalled();
    expect(slot.take('c')).toBeNull();
    expect(stale.release).toHaveBeenCalledOnce();
    slot.prepare('c', () => error);
    expect(slot.take('c')).toBeNull();
    expect(error.release).toHaveBeenCalledOnce();
    const close = slot.prepare('d', () => stale);
    close();
    close();
    expect(stale.release).toHaveBeenCalledTimes(2);
  });

  it('根据实际倍速和缓冲余量暂停预热，接近片尾且已缓完时仍可接力', () => {
    expect(hasPlaybackHeadroom(1, 8, 100, 1, false)).toBe(false);
    expect(hasPlaybackHeadroom(1, 16, 100, 1, false)).toBe(true);
    expect(hasPlaybackHeadroom(1, 16, 100, 2, false)).toBe(false);
    expect(hasPlaybackHeadroom(1, 16, 100, 2, true)).toBe(true);
    expect(hasPlaybackHeadroom(1, 16, 100, 3, true)).toBe(false);
    expect(hasPlaybackHeadroom(1, 46, 100, 3, false)).toBe(true);
    expect(hasPlaybackHeadroom(10, 11, 100, 1, true)).toBe(false);
    expect(hasPlaybackHeadroom(99, 100, 100, 3, false)).toBe(true);
    expect(hasPlaybackHeadroom(0, -1, 0, 1, false)).toBe(false);
  });
});

it('书架索引每本书只规范化一次，保持原顺序和同名个人文档隔离', () => {
  const title = vi.fn(() => '测试 书');
  const books = Array.from({ length: 1000 }, (_, i) => ({
    id: String(i), get title() { return i === 3 ? title() : '其他' + i; },
  }));
  const query = normalizeBookTitleForCoverMatch('《测试书》');
  for (let i = 0; i < 100; i++) {
    expect(matchingCatalogBooks(books, 's', 'booksource:s:8', query).map((b) => b.id)).toEqual(['3', '8']);
  }
  expect(title).toHaveBeenCalledOnce();
  expect(matchingCatalogBooks(books, 's', 'private', '')).toEqual([]);
  expect(matchingCatalogBooks(books.slice(4), 's', 'booksource:s:8', query)).toEqual([books[8]]);
});
