import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildUnifiedStoreHistory } from '../../src/application/storeMediaHistory';
import { indexEpisodes } from '../../src/components/video/videoEpisodeGroups';
import {
  clearAllComicWatchData, clearComicWatchHistory, getComicWatchRecord, isComicFollowed,
  loadComicWatchHistory, removeComicWatchRecord, saveComicWatchRecord, toggleComicFollow,
} from '../../src/infrastructure/bookSource/comicWatchHistory';
import {
  buildFanqieSeriesPlaceholder, clearFanqieManjuCache, parseHongguoSsrCategoryHtml, resolveFanqiePlaybackUrl,
} from '../../src/infrastructure/video/fanqieDramaSource';
import {
  buildHuangguoPlaybackPlaceholder, clearHuangguoPlaybackCache, resolveHuangguoPlaybackUrl,
} from '../../src/infrastructure/video/huangguoDramaSource';

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('window', { location: new URL('http://localhost:8081') });
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('禁止真实网络请求')));
});
afterEach(() => {
  clearAllComicWatchData();
  clearFanqieManjuCache();
  clearHuangguoPlaybackCache();
  vi.unstubAllGlobals();
});

describe('清理历史时保留追漫', () => {
  const comic = { sourceId: 's', bookId: 'A', title: 'A', author: '作者' };
  const read = (bookId: string) => saveComicWatchRecord({
    ...comic, bookId, title: bookId, coverUrl: null, chapterId: 'c1',
    chapterTitle: '第1话', chapterIndex: 0, pageIndex: 0, totalPages: 10,
  });

  it('清空漫画历史不应删除未读的追漫', () => {
    toggleComicFollow(comic);
    read('B');
    const visible = buildUnifiedStoreHistory({
      bookShelf: [], readingProgressByBook: {}, comicWatchHistory: loadComicWatchHistory(),
      comicSources: [], videoWatchHistory: [], videoSources: [], activeVideoSourceId: null,
    });
    expect(visible.map(item => item.title)).toEqual(['B']);
    expect(isComicFollowed('s', 'A')).toBe(true);
    clearComicWatchHistory();
    expect(isComicFollowed('s', 'A')).toBe(true);
    expect(getComicWatchRecord('s', 'B')).toBeNull();
  });

  it('删除一条或清空全部历史后，旧版追漫保留作品信息，但不保留章页进度', () => {
    localStorage.setItem('lumitalk.comic.watchHistory.v1', JSON.stringify([{
      ...comic, followed: true, chapterId: 'c4', chapterIndex: 3, chapterTitle: '第4话',
      totalPages: 25, pageIndex: 7, updatedAt: 1, comicReadingHint: 'manga_rtl',
    }]));
    read('B');
    removeComicWatchRecord('s', 'A');
    const followedOnly = {
      ...comic, followed: true, chapterId: '', chapterIndex: 0, chapterTitle: '',
      totalPages: 0, pageIndex: 0, comicReadingHint: 'manga_rtl',
    };
    expect(getComicWatchRecord('s', 'A')).toMatchObject(followedOnly);
    expect(getComicWatchRecord('s', 'B')?.chapterId).toBe('c1');
    read('A');
    clearComicWatchHistory();
    expect(loadComicWatchHistory()).toMatchObject([followedOnly]);
    toggleComicFollow(comic);
    expect(loadComicWatchHistory()).toEqual([]);
  });

  it('另外阅读 80 本漫画不应取消之前的追漫', () => {
    toggleComicFollow(comic);
    for (let i = 0; i < 80; i++) read('B' + i);
    expect(isComicFollowed('s', 'A')).toBe(true);
    expect(loadComicWatchHistory()).toHaveLength(81);
  });
});

describe('短剧选集', () => {
  // 目录标明共三集，中间一集缺少有效内容 ID。使用和选集抽屉相同的索引。
  function playTile(number: number) {
    const info = { series_id: '555555', series_name: '测试剧', episode_cnt: 3 };
    const payload = { loaderData: { category: { recommendList: [info] } } };
    const page = parseHongguoSsrCategoryHtml(
      '<script>_ROUTER_DATA = ' + JSON.stringify(payload) + ';</script>',
      { defaultCategory: '测试', lineLabel: '测试' }, 1,
    );
    const line = page!.items[0]!.lines[0]!;
    const entry = indexEpisodes(line).groups[0]!.entries[number - 1]!;
    expect(entry.title).toBe('第' + number + '集');
    const fetchImpl = async (url: string) => Response.json(url.includes('/manga/videos/')
      ? { data: { item_data_list: [
          { item_id: '111111', title: '第1集' }, { item_id: null, title: '第2集' },
          { item_id: '333333', title: '第3集' },
        ] } }
      : { video_url: '/src/' + url.split('/').at(-1) + '.mp4' });
    return resolveFanqiePlaybackUrl(line.episodes[entry.index]!.url, { fetchImpl });
  }

  it('缺失的第2集应报错，不能播放第3集', async () => {
    await expect(playTile(2)).rejects.toThrow('未找到第 2 集');
  });
  it('第3集应保持原集号，不能回退到第1集', async () => {
    await expect(playTile(3)).resolves.toContain('/333333.mp4');
  });

  it('预取尚未完成时切到下一集，取消旧预取不应取消前台播放', async () => {
    const url = 'https://example.invalid/episode2.m3u8';
    const ok = () => Response.json({ data: { streams: { main: url } } });
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce((_url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('取消', 'AbortError')));
          queueMicrotask(() => resolve(ok()));
        }))
      .mockImplementation(async () => ok()));
    const next = buildHuangguoPlaybackPlaceholder('1001', 2);
    const controller = new AbortController();
    const prefetch = resolveHuangguoPlaybackUrl(next, { signal: controller.signal });
    // React 在同一次提交中先执行旧 effect 的清理，再执行新 effect，期间不等待微任务。
    controller.abort();
    const playback = resolveHuangguoPlaybackUrl(next);
    await Promise.all([
      expect(playback).resolves.toBe(url),
      expect(prefetch).rejects.toMatchObject({ name: 'AbortError' }),
    ]);
  });

  it('番茄播放和预取同时请求分集时，取消预取只影响该请求', async () => {
    const episode = buildFanqieSeriesPlaceholder('555555', 1);
    const controller = new AbortController();
    let releaseList!: (response: Response) => void;
    let sharedAborted = false;
    vi.stubGlobal('fetch', vi.fn()
      .mockImplementationOnce((_url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          releaseList = resolve;
          init.signal?.addEventListener('abort', () => {
            sharedAborted = true;
            reject(new DOMException('取消', 'AbortError'));
          });
        }))
      .mockResolvedValueOnce(Response.json({ video_url: '/src/111111.mp4' })));
    const prefetch = resolveFanqiePlaybackUrl(episode, { signal: controller.signal });
    const playback = resolveFanqiePlaybackUrl(episode);
    controller.abort();
    await expect(prefetch).rejects.toMatchObject({ name: 'AbortError' });
    expect(sharedAborted).toBe(false);
    releaseList(Response.json({ data: { item_data_list: [{ item_id: '111111' }] } }));
    await expect(playback).resolves.toContain('/src/111111.mp4');
  });

  it('分集请求失败后释放共享任务，允许立即重试', async () => {
    const episode = buildFanqieSeriesPlaceholder('555555', 1);
    vi.stubGlobal('fetch', vi.fn()
      .mockRejectedValueOnce(new Error('离线'))
      .mockResolvedValueOnce(Response.json({ data: { item_data_list: [{ item_id: '111111' }] } }))
      .mockResolvedValueOnce(Response.json({ video_url: '/src/111111.mp4' })));
    await expect(resolveFanqiePlaybackUrl(episode)).rejects.toThrow('离线');
    await expect(resolveFanqiePlaybackUrl(episode)).resolves.toContain('/src/111111.mp4');
  });
});
