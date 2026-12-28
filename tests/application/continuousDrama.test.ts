import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as nativeFqapiMod from '../../src/platform/nativeFqapi';
import {
  DramaEpisodeBuffer, NativeDramaFiles, canPrepareNativeFile, resolvePlaybackEpisode, scheduleDramaOpening, warmEpisode,
} from '../../src/components/video/videoPlaybackWarmup';
import {
  clearPrefetchCacheForTest, dramaStartBufferSeconds, getWarmDramaStart, lookupPrefetchedHlsResource,
  prefetchNextEpisodeManifest, rememberDramaTransfer,
} from '../../src/components/video/videoPlaybackTuning';
import { DramaWheelGesture, dramaPreviewTargets, resolveDramaReleaseDy } from '../../src/components/video/shortDramaPlayerLogic';
import { hasPlaybackHeadroom, hasWebPlaybackHeadroom, isFastOpeningSegment } from '../../src/components/video/playbackStandby';
import {
  buildHuangguoPlaybackPlaceholder, clearHuangguoPlaybackCache,
} from '../../src/infrastructure/video/huangguoDramaSource';
import {
  buildFanqieSeriesPlaceholder, clearFanqieManjuCache, resolveFanqiePlaybackUrl, peekResolvedFanqiePlaybackUrl,
} from '../../src/infrastructure/video/fanqieDramaSource';

const manifest = '#EXTM3U\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:2,\ns0.ts\n#EXTINF:2,\ns1.ts\n#EXT-X-ENDLIST';
const playlist = (i: number) => 'https://fixture.example/' + i + '/index.m3u8';
const segment = (i: number) => playlist(i).replace('index.m3u8', 's0.ts');
const urls = [1, 2, 3].map(playlist);
const video = {
  id: 'a',
  lines: [{ id: 'line', episodes: urls.map((url, i) => ({ url, title: String(i), id: String(i) })) }],
};
const canPlay = { canResolve: true, canPrefetch: true, isWeb: true, forceProxy: false };
const starting = { ...canPlay, canResolve: false, canPrefetch: false };
const fakeResource = (url: string) => new Response(url.endsWith('.m3u8') ? manifest : new Uint8Array([1]));
const tick = () => vi.advanceTimersByTimeAsync(0);

describe('按滑动方向准备短剧', () => {
  const list = [1, 2, 3, 4].map((id) => ({ id, contentType: 'hls' }));
  const nextDrama = { id: 10, contentType: 'hls' };

  it('回看换成上一集和下一集，继续向前时立即恢复原顺序', () => {
    expect(dramaPreviewTargets(list, 2, nextDrama, true)).toEqual([list[1], list[3]]);
    expect(dramaPreviewTargets(list, 1, nextDrama, true)).toEqual([list[0], list[2]]);
    expect(dramaPreviewTargets(list, 1, nextDrama, false)).toEqual([list[2], list[3]]);
    expect(dramaPreviewTargets(list, 0, nextDrama, true)).toEqual([list[1], list[2]]);
  });

  it('文件回看仅在缓存可用时调整方向，回到正向和边界时仍使用下一集', () => {
    const files = list.map(ep => ({ ...ep, contentType: 'progressive' }));
    expect(dramaPreviewTargets(files, 1, undefined, true)).toEqual([files[2], files[3]]);
    expect(dramaPreviewTargets(files, 1, undefined, true, true)).toEqual([files[0], files[2]]);
    expect(dramaPreviewTargets(files, 1, undefined, false, true)).toEqual([files[2], files[3]]);
    expect(dramaPreviewTargets(files, 0, undefined, true, true)).toEqual([files[1], files[2]]);
  });

  it('正向换剧、混合线路和无下一部时不重复准备同一集', () => {
    expect(dramaPreviewTargets(list, 2, nextDrama, false)).toEqual([list[3], nextDrama]);
    expect(dramaPreviewTargets(list, 3, nextDrama, false)).toEqual([nextDrama, undefined]);
    expect(dramaPreviewTargets(list, 3, undefined, false)).toEqual([undefined, undefined]);
    const mixed = [{ id: 0, contentType: 'progressive' }, ...list];
    expect(dramaPreviewTargets(mixed, 1, nextDrama, true)).toEqual([list[1], list[2]]);
  });
});

describe('短剧连续预取', () => {
  const buffer = new DramaEpisodeBuffer();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('MediaSource', class {});
    clearHuangguoPlaybackCache();
    clearFanqieManjuCache();
    clearPrefetchCacheForTest();
  });
  afterEach(() => {
    buffer.clear();
    clearPrefetchCacheForTest();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('安卓本地短剧文件', () => {
    const url = (index: number) => buildFanqieSeriesPlaceholder('730002', index);
    const local = 'file:///cache/video.mp4';
    function fixture(progress?: () => {
      latest: { at: number; ms: number } | undefined;
      previous: { at: number; ms: number } | undefined;
      free: number;
      waiting: number;
    }) {
      const ready = new Set([url(1)]);
      const pending = new Map<string, ReturnType<typeof Promise.withResolvers<string>>>();
      const prepare = vi.fn((key: string, signal?: AbortSignal) => {
        const task = Promise.withResolvers<string>();
        pending.set(key, task);
        signal?.addEventListener('abort', () => task.reject(new Error('cancelled')), { once: true });
        return task.promise;
      });
      const locate = vi.fn(async (_key: string, _signal?: AbortSignal) => {});
      const files = new NativeDramaFiles((key) => ready.has(key) ? local : null, prepare, locate, progress);
      const requests = () => prepare.mock.calls.map(([key]) => key);
      const aborted = () => prepare.mock.calls.map(([, signal]) => signal?.aborted);
      return { ready, files, requests, aborted, pending, locate };
    }

    it('回滑只调换已落盘的相邻候播，不为方向试探下载，省流或内存告警时不调换', () => {
      const { ready, files, requests, locate } = fixture();
      expect(files.canPreviewDirection(url(1), url(3), true)).toBe(true);
      expect(files.canPreviewDirection(url(1), url(3), false)).toBe(false);
      ready.add(url(3));
      expect(files.canPreviewDirection(url(1), url(3), false)).toBe(true);
      expect(files.canPreviewDirection(url(1), url(1), true)).toBe(false);
      expect(files.canPreviewDirection(undefined, url(3), false)).toBe(false);
      expect(files.canPreviewDirection(url(1), playlist(3), true)).toBe(false);
      const connection = { saveData: true };
      vi.stubGlobal('navigator', { connection });
      expect(files.canPreviewDirection(url(1), url(3), true)).toBe(false);
      connection.saveData = false;
      files.reduce();
      expect(files.canPreviewDirection(url(1), url(3), true)).toBe(false);
      expect(requests()).toEqual([]);
      expect(locate).not.toHaveBeenCalled();
    });

    it('只有已写完的本地片和相邻的红果地址才能在首帧前下载文件', () => {
      expect(canPrepareNativeFile(local, url(2))).toBe(true);
      expect(canPrepareNativeFile(local, playlist(2))).toBe(false);
      expect(canPrepareNativeFile(local)).toBe(false);
      expect(canPrepareNativeFile('https://fixture.example/a.mp4', url(2))).toBe(false);
      const { files, requests } = fixture();
      files.advance(url(2), url(3), url(4));
      files.advance(url(1), url(1), url(2));
      files.advance(url(1), playlist(2), url(3));
      expect(requests()).toEqual([]);
    });

    it('首次前进只准备一集，连滑扩至两集，连续落后就保留紧邻集并停止扩展', () => {
      const { files, requests, aborted } = fixture();
      files.advance(url(1), url(2), url(3));
      expect(requests()).toEqual([url(2)]);
      vi.advanceTimersByTime(450);
      files.advance(url(2), url(3), url(4));
      expect(requests()).toEqual([url(2), url(3), url(4)]);
      expect(aborted()).toEqual([true, false, false]);
      vi.advanceTimersByTime(300);
      files.advance(url(3), url(4), url(5));
      expect(requests()).toHaveLength(3);
      expect(aborted()).toEqual([true, true, false]);
      files.clear();
      expect(aborted()).toEqual([true, true, true]);
    });

    it('第一次滑动赶在文件写完前，上一集在下次滑动前就绪就只补紧邻文件', () => {
      const { ready, files, requests } = fixture();
      files.advance(url(2), url(3), url(4));
      expect(requests()).toEqual([]);
      ready.add(url(2));
      vi.advanceTimersByTime(310);
      files.advance(url(3), url(4), url(5));
      expect(requests()).toEqual([url(4)]);
      ready.add(url(3));
      vi.advanceTimersByTime(310);
      files.advance(url(4), url(5), url(6));
      expect(requests()).toEqual([url(4), url(5), url(6)]);
      files.clear();
    });

    it('首帧只接续下一集，上滑时准备再下一集，确认后不重复也不被手势清理误取消', () => {
      const { files, requests, aborted, ready } = fixture();
      files.begin(url(1), url(2));
      files.begin(url(1), url(2));
      expect(requests()).toEqual([url(2)]);
      vi.advanceTimersByTime(120);
      const release = files.anticipate(url(1), url(2), url(3));
      expect(release).toBeTypeOf('function');
      expect(files.anticipate(url(1), url(2), url(3))).toBeUndefined();
      expect(requests()).toEqual([url(2), url(3)]);
      ready.add(url(2));
      vi.advanceTimersByTime(100);
      files.advance(url(2), url(3), url(4));
      release?.();
      expect(requests()).toEqual([url(2), url(3), url(4)]);
      expect(aborted()).toEqual([true, false, false]);
      expect(files.anticipate(url(2), url(3), url(4))).toBeUndefined();
      files.clear();
      expect(aborted()).toEqual([true, true, true]);
    });

    it('上滑后撤回，或第二次手势尚未松手时旧回调到达，仍保留正确的预载', () => {
      const { files, requests, aborted } = fixture();
      files.begin(url(1), url(2));
      const cancel = files.anticipate(url(1), url(2), url(3));
      cancel?.();
      expect(aborted()).toEqual([false, true]);
      const current = files.anticipate(url(1), url(2), url(3));
      cancel?.();
      expect(requests()).toEqual([url(2), url(3), url(3)]);
      expect(aborted()).toEqual([false, true, false]);
      files.reduce();
      current?.();
      files.begin(url(1), url(2));
      expect(files.anticipate(url(1), url(2), url(3))).toBeUndefined();
      expect(aborted()).toEqual([true, true, true]);
    });

    it('下一集迟迟未完成、已缓存、跨来源或方向改变时，上滑不会挤占前台带宽', () => {
      const { files, ready, requests } = fixture();
      files.begin(url(1), url(2));
      vi.advanceTimersByTime(451);
      expect(files.anticipate(url(1), url(2), url(3))).toBeUndefined();
      ready.add(url(2));
      expect(files.anticipate(url(1), url(3), url(4))).toBeUndefined();
      expect(files.anticipate(url(2), url(1), url(3))).toBeUndefined();
      expect(files.anticipate(url(1), url(2), playlist(3))).toBeUndefined();
      expect(files.anticipate(url(1), url(2), url(1))).toBeUndefined();
      ready.add(url(3));
      expect(files.anticipate(url(1), url(2), url(3))).toBeUndefined();
      expect(requests()).toEqual([url(2)]);
      ready.delete(url(3));
      expect(files.anticipate(url(1), url(2), url(3))).toBeTypeOf('function');
      files.clear();
      expect(files.anticipate(url(1), url(2), url(3))).toBeUndefined();
    });

    it('冷开连滑没有任何本地文件就绪时不会扩大下载', () => {
      const { files, requests } = fixture();
      for (let i = 2; i <= 10; i++) {
        files.advance(url(i), url(i + 1), url(i + 2));
        vi.advanceTimersByTime(300);
      }
      expect(requests()).toEqual([]);
      files.clear();
    });

    it('上一集在手势之间写完时可补位，本集和下一集仍在写时先查地址', async () => {
      const { ready, files, requests, aborted, pending, locate } = fixture();
      files.advance(url(1), url(2), url(3), url(4));
      expect(locate).not.toHaveBeenCalled();
      vi.advanceTimersByTime(310);
      files.advance(url(2), url(3), url(4), url(5));
      ready.add(url(2));
      vi.advanceTimersByTime(310);
      files.advance(url(3), url(4), url(5), url(6));
      expect(requests()).toEqual([url(2), url(3), url(4)]);
      expect(aborted()).toEqual([true, false, false]);
      expect(locate.mock.calls.map(([key]) => key)).toEqual([url(5), url(6)]);
      pending.get(url(3))!.resolve(local);
      await tick();
      expect(requests()).toEqual([url(2), url(3), url(4), url(5)]);
      files.clear();
      expect(locate.mock.calls.every(([, signal]) => signal?.aborted)).toBe(true);
    });

    it.each([
      ['并发交付', 310, 600, 290, 280, 2, 0, 3],
      ['单次较快', 310, 440, 290, 280, 2, 0, 2],
      ['连续交付间隔长', 310, 680, 580, 200, 2, 0, 2],
      ['文件交付过慢', 310, 900, 250, 230, 2, 0, 1],
      ['最近没有交付', 310, 680, 310, 521, 2, 0, 1],
      ['任务已排队', 310, 680, 310, 180, 2, 1, 1],
      ['写入已满', 310, 680, 310, 180, 0, 0, 1],
      ['极快连点', 130, 680, 310, 180, 2, 0, 1],
      ['正常停留', 490, 680, 310, 180, 2, 0, 1],
    ] as const)('落后时只按实际文件完成速度调整预取范围（%s）', (_, interval, ms, gap, age, free, waiting, count) => {
      const { files, ready, requests, aborted, locate } = fixture(() => ({
        latest: { at: Date.now() - age, ms },
        previous: { at: Date.now() - age - gap, ms },
        free, waiting,
      }));
      files.begin(url(1), url(2));
      ready.add(url(2));
      vi.advanceTimersByTime(560);
      files.advance(url(2), url(3), url(4), url(5), url(6));
      vi.advanceTimersByTime(interval);
      files.advance(url(3), url(4), url(5), url(6), url(7));
      expect(requests()).toEqual([2, 3, 4, 5, 6].slice(0, 2 + count).map(url));
      if (count > 1) expect(locate.mock.calls.at(-1)?.[0]).toBe(url(4 + count));
      files.clear();
      expect(aborted().every(Boolean)).toBe(true);
    });

    it('前台文件完成后立刻退出，不再启动排队的下一份文件', async () => {
      const { ready, files, requests, pending } = fixture();
      files.advance(url(1), url(2), url(3));
      ready.add(url(2));
      vi.advanceTimersByTime(650);
      files.advance(url(2), url(3), url(4));
      vi.advanceTimersByTime(310);
      files.advance(url(3), url(4), url(5), url(6));
      pending.get(url(3))!.resolve(local);
      files.clear();
      await tick();
      expect(requests()).toEqual([url(2), url(3), url(4)]);
    });

    it('等待过久、退出或跳集后收回窗口，不预取缓存命中或已离开的集数', () => {
      const { ready, files, requests, aborted } = fixture();
      files.advance(url(1), url(2));
      vi.advanceTimersByTime(451);
      files.advance(url(2), url(3), url(4));
      expect(aborted()).toEqual([true]);
      ready.add(url(2));
      files.advance(url(1), url(2));
      vi.advanceTimersByTime(701);
      files.advance(url(2), url(3), url(4));
      expect(requests()).toEqual([url(2), url(3)]);
      files.clear();
      ready.add(url(3));
      files.advance(url(3), url(4), url(5));
      expect(requests()).toEqual([url(2), url(3), url(4)]);
      files.advance(url(1), url(2), url(3));
      expect(aborted()).toEqual([true, true, true]);
    });

    it('节流时跳过，内存告警后本次播放不再扩展', () => {
      const { files, requests, aborted } = fixture();
      const connection = { saveData: true };
      vi.stubGlobal('navigator', { connection });
      files.advance(url(1), url(2));
      expect(requests()).toEqual([]);
      connection.saveData = false;
      files.advance(url(1), url(2));
      files.reduce();
      files.advance(url(1), url(2));
      expect(aborted()).toEqual([true]);
    });

    it('手势接管后取消旧订阅，前台继续使用同一个在途文件', async () => {
      const reply = (body: object) => JSON.stringify({ status: 200, body: JSON.stringify(body) });
      const download = Promise.withResolvers<string>();
      const resolveMp4FileUri = vi.fn(() => download.promise);
      const dispatchJson = vi.fn(async (path: string) => path.includes('/manga/')
        ? reply({ data: { item_data_list: [{ item_id: '740001' }, { item_id: '740002' }] } })
        : reply({ video_url: '/src/740002.mp4' }));
      const spy = vi.spyOn(nativeFqapiMod, 'tryLoadNativeFqapi').mockReturnValue({
        isAvailable: () => true, initEngine: async () => true, dispatchJson, resolveMp4FileUri,
        decryptHuangguoCover: async (value) => value,
      });
      const files = new NativeDramaFiles((key) => key === url(1) ? local : null);
      try {
        files.advance(url(1), url(2));
        await tick();
        expect(resolveMp4FileUri).toHaveBeenCalledTimes(1);
        // 第三候选进入常规的两个地址位时，文件准备已经消耗了短效地址。
        buffer.update([url(2)], { ...canPlay, isWeb: false });
        await tick();
        expect(dispatchJson).toHaveBeenCalledTimes(2);
        warmEpisode(url(2), false);
        files.advance(url(2));
        const play = resolvePlaybackEpisode(url(2));
        download.resolve(local);
        await expect(play).resolves.toBe(local);
        expect(dispatchJson).toHaveBeenCalledTimes(2);
        expect(resolveMp4FileUri).toHaveBeenCalledTimes(1);
      } finally {
        files.clear();
        spy.mockRestore();
      }
    });
  });

  it('首帧前不抢下载，先清单后首片，双集有界且不重复', async () => {
    const fetch = vi.fn(async (url: string) => fakeResource(url));
    vi.stubGlobal('fetch', fetch);
    buffer.update(urls, starting);
    await tick();
    expect(fetch).not.toHaveBeenCalled();
    buffer.update(urls, { ...canPlay, canPrefetch: false });
    await tick();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([playlist(1), playlist(2)]);
    buffer.update(urls, canPlay);
    await tick();
    buffer.update(urls, canPlay);
    await tick();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([playlist(1), playlist(2), segment(1), segment(2)]);
    buffer.update(urls.slice(1), starting);
    await tick();
    expect(fetch).toHaveBeenCalledTimes(4);
    buffer.update(urls.slice(1), canPlay);
    await tick();
    expect(fetch.mock.calls.slice(-2).map(([url]) => url)).toEqual([playlist(3), segment(3)]);
  });

  it('接管预取目标时推进后续清单，等待新的可播余量再补首片', async () => {
    const fetch = vi.fn(async (url: string) => fakeResource(url));
    vi.stubGlobal('fetch', fetch);
    buffer.update(urls, canPlay);
    await tick();
    buffer.update(urls.slice(1), { ...starting, selected: urls[0] });
    await tick();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      playlist(1), playlist(2), segment(1), segment(2), playlist(3),
    ]);
    buffer.update(urls.slice(1), canPlay);
    await tick();
    expect(fetch.mock.calls.slice(5)).toHaveLength(1);
    expect(fetch.mock.calls[5]?.[0]).toEqual(segment(3));
  });

  it.each([false, true])('慢速首卡只额外读下一集的清单，点击可接管，离开取消 (选择首卡 %s)', async (selected) => {
    const pending = Promise.withResolvers<Response>();
    const next = Promise.withResolvers<Response>();
    const fetch = vi.fn((url: string, _init: RequestInit) =>
      url === playlist(1) ? pending.promise : url === playlist(2) ? next.promise : Promise.resolve(fakeResource(url)));
    vi.stubGlobal('fetch', fetch);
    const release = scheduleDramaOpening(video);
    await vi.advanceTimersByTimeAsync(400);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([playlist(1)]);
    pending.resolve(fakeResource(playlist(1)));
    await tick();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([playlist(1), segment(1), playlist(2)]);
    if (selected) warmEpisode(playlist(1));
    release?.();
    expect(fetch.mock.calls[2]?.[1].signal?.aborted).toBe(!selected);
    next.resolve(fakeResource(playlist(2)));
    await tick();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it.each([false, true])('高延迟首卡只取后两集清单，命中缓存从头点播才补下一集首片 (%s)', async (fromBeginning) => {
    const pending = Promise.withResolvers<Response>();
    const fetch = vi.fn(async (url: string) => url === playlist(1) ? pending.promise : fakeResource(url));
    vi.stubGlobal('fetch', fetch);
    const release = scheduleDramaOpening(video);
    await vi.advanceTimersByTimeAsync(580);
    pending.resolve(fakeResource(playlist(1)));
    await tick();
    const calls = () => fetch.mock.calls.map(([url]) => url);
    expect(calls()).toEqual([playlist(1), segment(1), playlist(2), playlist(3)]);
    warmEpisode(playlist(1));
    release?.();
    const current = new DramaEpisodeBuffer();
    try {
      current.update([playlist(2), playlist(3), playlist(4)], {
        ...starting, selected: playlist(1), fromBeginning,
      });
      await tick();
      expect(calls().includes(segment(2))).toBe(fromBeginning);
      expect(calls()).not.toContain(segment(3));
      expect(calls()).not.toContain(segment(4));
      expect(calls().filter((url) => url === playlist(2))).toHaveLength(1);
    } finally {
      current.clear();
    }
  });

  it('慢分片只准备紧邻一集首片，排队中的请求在切集时继续', async () => {
    const start = Promise.withResolvers<Response>();
    const next = Promise.withResolvers<Response>();
    const small = () => new Response(new Uint8Array(16), { headers: { 'content-length': '16' } });
    const fetch = vi.fn(async (url: string) => url === segment(0) ? start.promise
      : url === segment(1) ? next.promise : fakeResource(url));
    vi.stubGlobal('fetch', fetch);
    const initial = prefetchNextEpisodeManifest(playlist(0), { segmentCount: 1 });
    await vi.advanceTimersByTimeAsync(760);
    start.resolve(small());
    await initial;
    buffer.update(urls, { ...canPlay, selected: playlist(0) });
    await vi.advanceTimersByTimeAsync(720);
    expect(fetch.mock.calls.map(([url]) => url)).toContain(segment(1));
    expect(fetch.mock.calls.map(([url]) => url)).not.toContain(segment(2));
    warmEpisode(playlist(1));
    buffer.update(urls.slice(1), { ...starting, selected: playlist(1) });
    const playback = lookupPrefetchedHlsResource(segment(1), 'arraybuffer');
    await vi.advanceTimersByTimeAsync(620);
    next.resolve(small());
    await tick();
    expect((await playback)?.bytes).toBe(16);
    expect(fetch.mock.calls.filter(([url]) => url === segment(1))).toHaveLength(1);
    expect(fetch.mock.calls.map(([url]) => url)).not.toContain(segment(2));
  });

  it.each(['rapid', 'expired', 'resume', 'slow', 'large', 'switch'] as const)(
    '网页快源连滑仅在近期缓冲充足且上一集首片较小时提前补位 %s', async mode => {
      const pending = Promise.withResolvers<Response>();
      const fetch = vi.fn(async (url: string) => url === segment(0) ? pending.promise : fakeResource(url));
      vi.stubGlobal('fetch', fetch);
      const initial = prefetchNextEpisodeManifest(playlist(0), { segmentCount: 1 });
      await vi.advanceTimersByTimeAsync(mode === 'slow' ? 280 : 75);
      const bytes = mode === 'large' ? 640 * 1024 : 64;
      pending.resolve(new Response(new Uint8Array(bytes), { headers: { 'content-length': String(bytes) } }));
      await initial;
      buffer.update(urls, { ...canPlay, selected: playlist(0), fromBeginning: true });
      await tick();
      const calls = () => fetch.mock.calls.map(([url]) => url);
      expect(calls()).not.toContain(playlist(3));
      await vi.advanceTimersByTimeAsync(mode === 'expired' ? 1101 : 810);
      buffer.update(urls.slice(1), {
        ...starting, selected: playlist(1), forceProxy: mode === 'switch', fromBeginning: mode !== 'resume',
      });
      await tick();
      expect(calls().includes(segment(3))).toBe(mode === 'rapid');
      expect(calls().filter(url => url === segment(2))).toHaveLength(1);
    },
  );

  it('冷开在拿到播放地址后并发预取相邻清单，不抢占首片或下载整部文件', async () => {
    const fetch = vi.fn(async (url: string) => fakeResource(url));
    vi.stubGlobal('fetch', fetch);
    const session = new DramaEpisodeBuffer();
    try {
      session.update(urls, { ...starting, selected: playlist(0), fromBeginning: true });
      await tick();
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([playlist(1), playlist(2)]);
      await vi.advanceTimersByTimeAsync(600);
      expect(fetch).toHaveBeenCalledTimes(2);
      session.update(urls, { ...canPlay, selected: playlist(0), fromBeginning: true });
      await tick();
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([playlist(1), playlist(2), segment(1), segment(2)]);
    } finally {
      session.clear();
    }
  });

  it.each([
    { elapsed: 1400, age: 650, wait: 2040, reuse: true },
    { elapsed: 1400, age: 650, wait: 2210, reuse: false },
    { elapsed: 450, age: 650, wait: 1220, reuse: false },
    { elapsed: 1400, age: 1200, wait: 1220, reuse: false },
  ])('接管排队中的邻集首片时只使用近期同源小分片的耗时，$elapsed/$age/$wait', async ({ elapsed, age, wait, reuse }) => {
    const pending = Promise.withResolvers<Response>();
    const fetch = vi.fn(async (url: string) => url === segment(2) ? pending.promise : fakeResource(url));
    vi.stubGlobal('fetch', fetch);
    await prefetchNextEpisodeManifest(playlist(1), { warmSegments: false });
    const owner = new AbortController();
    const opening = prefetchNextEpisodeManifest(playlist(2), {
      signal: owner.signal, segmentCount: 1, drama: { previousPlaylist: playlist(1) },
    });
    await tick();
    rememberDramaTransfer(playlist(1), segment(1), 90_000, elapsed);
    await vi.advanceTimersByTimeAsync(age);
    warmEpisode(playlist(2));
    owner.abort();
    const result = lookupPrefetchedHlsResource(segment(2), 'arraybuffer');
    await vi.advanceTimersByTimeAsync(wait);
    pending.resolve(new Response(new Uint8Array(16), { headers: { 'content-length': '16' } }));
    await opening;
    expect((await result)?.bytes).toBe(reuse ? 16 : undefined);
    expect(fetch.mock.calls.filter(([url]) => url === segment(2))).toHaveLength(1);
  });

  it('直取首片的计时只对同一清单短时有效，不会使开播判断成缓存命中', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => fakeResource(url)));
    await prefetchNextEpisodeManifest(playlist(1), { warmSegments: false });
    rememberDramaTransfer(playlist(1), segment(2), 1200, 400);
    expect(getWarmDramaStart(playlist(1), true)).toBeUndefined();
    rememberDramaTransfer(playlist(1), segment(1), 1200, 400);
    expect(getWarmDramaStart(playlist(1))).toBeUndefined();
    expect(lookupPrefetchedHlsResource(segment(1), 'arraybuffer')).toBeNull();
    expect(getWarmDramaStart(playlist(1), true)).toEqual({ origin: 'https://fixture.example', elapsedMs: 400 });
    rememberDramaTransfer(playlist(1), segment(1), 800_000, 900);
    expect(getWarmDramaStart(playlist(1), true)).toEqual({ origin: undefined, elapsedMs: 900 });
    await vi.advanceTimersByTimeAsync(1101);
    expect(getWarmDramaStart(playlist(1), true)).toBeUndefined();
  });

  it.each(['正常', '离开', '切集', '省流', '网慢', '直播', '跨站', '长分片', '快清单'])(
    '首集开播仅在两份慢清单匹配时错开请求低优先级的下一集首片，%s', async (mode) => {
      const connection = { saveData: false, effectiveType: '4g', downlink: mode === '网慢' ? 2 : 8 };
      vi.stubGlobal('navigator', { connection });
      const session = new DramaEpisodeBuffer();
      const fetch = vi.fn(async (url: string, _options: RequestInit) => {
        if (!url.endsWith('.m3u8')) return fakeResource(url);
        await new Promise(resolve => setTimeout(resolve, mode === '快清单' ? 200 : 400));
        if (mode === '直播') return new Response(manifest.replace('PLAYLIST-TYPE:VOD', 'PLAYLIST-TYPE:EVENT').replace('#EXT-X-ENDLIST', ''));
        if (mode === '跨站') return new Response(manifest.replace('s0.ts', 'https://second.example/s0.ts'));
        if (mode === '长分片') return new Response(manifest.replace('EXTINF:2', 'EXTINF:12'));
        return fakeResource(url);
      });
      vi.stubGlobal('fetch', fetch);
      const selected = playlist(0);
      const primary = prefetchNextEpisodeManifest(selected, { warmSegments: false });
      session.update(urls, { ...starting, selected, fromBeginning: true });
      await vi.advanceTimersByTimeAsync(500);
      await primary;
      const media = () => fetch.mock.calls.filter(([url]) => url.endsWith('.ts'));
      expect(media()).toHaveLength(0);
      if (mode === '离开') session.clear();
      if (mode === '切集') session.update([playlist(6)], { ...starting, selected: playlist(5) });
      if (mode === '省流') connection.saveData = true;
      await vi.advanceTimersByTimeAsync(200);
      if (mode === '正常') {
        expect(media()).toEqual([
          [segment(0).replace('s0.ts', 's1.ts'), expect.anything()],
          [segment(1), expect.objectContaining({ priority: 'low' })],
        ]);
        expect(fetch.mock.calls.map(([url]) => url)).toContain(playlist(3));
      } else {
        expect(media()).toHaveLength(0);
      }
      session.clear();
    },
  );

  it.each([200, 1300])('慢清单只提前解析第三集，短时间连续接管可补首片 (%d ms)', async (elapsed) => {
    const initial = Promise.withResolvers<Response>();
    const fetch = vi.fn(async (url: string) => url === playlist(0) ? initial.promise : fakeResource(url));
    vi.stubGlobal('fetch', fetch);
    const opening = prefetchNextEpisodeManifest(playlist(0), { warmSegments: false });
    await vi.advanceTimersByTimeAsync(220);
    initial.resolve(fakeResource(playlist(0)));
    await opening;
    buffer.update(urls, { ...canPlay, selected: playlist(0) });
    await tick();
    const calls = () => fetch.mock.calls.map(([url]) => url);
    expect(calls()).toContain(playlist(3));
    expect(calls()).not.toContain(segment(3));
    await vi.advanceTimersByTimeAsync(elapsed);
    buffer.update([playlist(2), playlist(3), playlist(4)], { ...starting, selected: playlist(1) });
    await tick();
    expect(calls().includes(segment(3))).toBe(elapsed < 1100);
    expect(calls()).not.toContain(segment(4));
    expect(calls().filter((path) => path === playlist(3))).toHaveLength(1);
    buffer.clear();
    buffer.update([playlist(5), playlist(6), playlist(7)], { ...starting, selected: playlist(5) });
    await tick();
    expect(calls()).not.toContain(playlist(6));
  });

  it('卡片悬停只准备清单，按下复用清单，后台停止新增的下载', async () => {
    const fetch = vi.fn(async (url: string) => fakeResource(url));
    vi.stubGlobal('fetch', fetch);
    const hover = scheduleDramaOpening(video, null, 'hover');
    await tick();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([playlist(1)]);
    const press = scheduleDramaOpening(video, null, 'press');
    await tick();
    hover?.();
    press?.();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([playlist(1), segment(1)]);
    vi.stubGlobal('document', { hidden: true });
    buffer.update(urls.slice(1), canPlay);
    scheduleDramaOpening(video, { episodeIndex: 1 }, 'press')?.();
    await tick();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('切集时接管当前集，保留还在下载的下集，持续卡顿取消多余请求', async () => {
    const work = new Map<string, AbortSignal>();
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      work.set(url, init.signal!);
      if (url === playlist(1)) return first.promise;
      if (url === playlist(2)) return second.promise;
      return fakeResource(url);
    });
    vi.stubGlobal('fetch', fetch);
    buffer.update(urls, canPlay);
    await tick();
    warmEpisode(playlist(1));
    buffer.update(urls.slice(1), starting);
    await vi.advanceTimersByTimeAsync(200);
    expect(work.get(playlist(1))?.aborted).toBe(false);
    expect(work.get(playlist(2))?.aborted).toBe(false);
    buffer.update(urls.slice(1), canPlay);
    await vi.advanceTimersByTimeAsync(300);
    expect(work.get(playlist(2))?.aborted).toBe(false);
    expect(fetch.mock.calls.filter(([url]) => url === playlist(2))).toHaveLength(1);
    buffer.update(urls.slice(1), starting);
    await vi.advanceTimersByTimeAsync(401);
    expect(work.get(playlist(2))?.aborted).toBe(true);
    first.resolve(fakeResource(playlist(1)));
    second.resolve(fakeResource(playlist(2)));
    await tick();
  });

  const dynamicEpisodes = [1, 2, 3, 4].map((n) => ({
    url: buildHuangguoPlaybackPlaceholder('104039', n), id: String(n), title: String(n),
  }));
  const dynamic = { id: 'a', lines: [{ id: 'line', episodes: dynamicEpisodes }] };
  const addressResponse = (n: number) => Response.json({ data: { streams: { main: playlist(n) } } });

  it.each([false, true])('等待动态首卡清单时只解析后两集地址，点击可保留在途解析 (%s)', async (selected) => {
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    const fetch = vi.fn(async (url: string, _options: RequestInit) => {
      const episode = url.match(/episodes\/(\d+)\/playback/);
      if (episode) return episode[1] === '2' ? second.promise : addressResponse(Number(episode[1]));
      return url === playlist(1) ? first.promise : fakeResource(url);
    });
    vi.stubGlobal('fetch', fetch);
    const calls = () => fetch.mock.calls.map(([url]) => url);
    const release = scheduleDramaOpening(dynamic);
    await vi.advanceTimersByTimeAsync(415);
    expect(calls()).toEqual([expect.stringContaining('episodes/1/playback'), playlist(1)]);
    await vi.advanceTimersByTimeAsync(10);
    expect(calls().slice(2)).toEqual([expect.stringContaining('episodes/2/playback'), expect.stringContaining('episodes/3/playback')]);
    if (selected) warmEpisode(dynamicEpisodes[0]!.url);
    release?.();
    expect(fetch.mock.calls[2]?.[1].signal?.aborted).toBe(!selected);
    second.resolve(addressResponse(2));
    first.resolve(fakeResource(playlist(1)));
    await tick();
    expect(calls()).toHaveLength(4);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('动态首卡命中清单后复用已解析的地址，只为第一集请求首片', async () => {
    const first = Promise.withResolvers<Response>();
    const fetch = vi.fn(async (url: string) => {
      const episode = url.match(/episodes\/(\d+)\/playback/);
      if (episode) return addressResponse(Number(episode[1]));
      return url === playlist(1) ? first.promise : fakeResource(url);
    });
    vi.stubGlobal('fetch', fetch);
    const release = scheduleDramaOpening(dynamic);
    await vi.advanceTimersByTimeAsync(580);
    first.resolve(fakeResource(playlist(1)));
    await tick();
    const requests = fetch.mock.calls.map(([url]) => url);
    expect(requests.filter(url => url.includes('/playback'))).toHaveLength(3);
    expect(requests.filter(url => !url.includes('/playback'))).toEqual([playlist(1), segment(1), playlist(2), playlist(3)]);
    release?.();
  });

  it.each([210, 400])('只有高延迟动态清单才会多取第四份清单，不多拿视频（%d ms）', async (ms) => {
    const first = Promise.withResolvers<Response>();
    const fetch = vi.fn(async (url: string) => {
      const episode = url.match(/episodes\/(\d+)\/playback/);
      if (episode) return addressResponse(Number(episode[1]));
      return url === playlist(1) ? first.promise : fakeResource(url);
    });
    vi.stubGlobal('fetch', fetch);
    const episode = (n: number) => buildHuangguoPlaybackPlaceholder('104039', n);
    const selected = await resolvePlaybackEpisode(episode(1));
    const loading = prefetchNextEpisodeManifest(selected, { segmentCount: 1 });
    await vi.advanceTimersByTimeAsync(ms);
    first.resolve(fakeResource(playlist(1)));
    await loading;
    buffer.update([2, 3, 4, 5, 6].map(episode), { ...canPlay, selected: episode(1) });
    await tick();
    const calls = fetch.mock.calls.map(([url]) => url);
    expect(calls.includes(playlist(5))).toBe(ms === 400);
    expect(calls).not.toContain(playlist(6));
    expect(calls.filter(url => url.endsWith('.ts')).sort()).toEqual([1, 2, 3].map(segment));
  });

  it.each([240, 1300])('慢动态源的第四份清单只在实测小首片后短暂续接，首片仍只取两集（间隔 %d ms）', async interval => {
    const first = Promise.withResolvers<Response>();
    const fetch = vi.fn(async (url: string) => {
      const episode = url.match(/episodes\/(\d+)\/playback/);
      if (episode) return addressResponse(Number(episode[1]));
      return url === playlist(1) ? first.promise : fakeResource(url);
    });
    vi.stubGlobal('fetch', fetch);
    const ep = (n: number) => buildHuangguoPlaybackPlaceholder('104039', n);
    const selected = await resolvePlaybackEpisode(ep(1));
    const manifestOnly = prefetchNextEpisodeManifest(selected, { warmSegments: false });
    await vi.advanceTimersByTimeAsync(400);
    first.resolve(fakeResource(playlist(1)));
    await manifestOnly;
    rememberDramaTransfer(selected, segment(1), 100_000, 411);
    const session = new DramaEpisodeBuffer();
    session.update([2, 3, 4, 5].map(ep), { ...canPlay, selected: ep(1), fromBeginning: true });
    await tick();
    const calls = () => fetch.mock.calls.map(([url]) => url);
    expect(calls()).toContain(playlist(5));
    expect(calls().filter(url => url.endsWith('.ts')).sort()).toEqual([2, 3].map(segment));
    await vi.advanceTimersByTimeAsync(interval);
    session.update([3, 4, 5, 6].map(ep), { ...starting, selected: ep(2), fromBeginning: true });
    await tick();
    expect(calls().includes(playlist(6))).toBe(interval < 1100);
    expect(calls()).not.toContain(segment(5));
    expect(calls()).not.toContain(segment(6));
    session.clear();
  });

  it.each([85, 250, 1250])('动态源短时间内重复接管时多备一份清单，首片仍不超过两集（间隔 %d ms）', async (interval) => {
    const fetch = vi.fn(async (url: string) => {
      const episode = url.match(/episodes\/(\d+)\/playback/);
      return episode ? addressResponse(Number(episode[1])) : fakeResource(url);
    });
    vi.stubGlobal('fetch', fetch);
    const ep = (n: number) => buildHuangguoPlaybackPlaceholder('104039', n);
    const future = (n: number) => [1, 2, 3, 4].map(offset => ep(n + offset));
    const calls = () => fetch.mock.calls.map(([url]) => url);
    const current = await resolvePlaybackEpisode(ep(1));
    await prefetchNextEpisodeManifest(current, { segmentCount: 1 });
    buffer.update(future(1), { ...canPlay, selected: ep(1), fromBeginning: true });
    await tick();
    expect(calls()).not.toContain(playlist(4));
    await vi.advanceTimersByTimeAsync(210);
    buffer.update(future(2), { ...starting, selected: ep(2), fromBeginning: true });
    await tick();
    expect(calls()).toContain(playlist(5));
    expect(calls()).not.toContain(segment(5));
    expect(calls()).not.toContain(playlist(6));
    await vi.advanceTimersByTimeAsync(interval);
    buffer.update(future(3), { ...starting, selected: ep(3), fromBeginning: true });
    await tick();
    expect(calls().includes(playlist(6))).toBe(interval < 1100);
    expect(calls().includes(playlist(7))).toBe(interval <= 220);
    expect(calls().includes(segment(5))).toBe(interval < 890);
    expect(calls()).not.toContain(segment(6));
    expect(calls()).not.toContain(segment(7));
    expect(calls().filter(url => url === playlist(4))).toHaveLength(1);
  });

  it('原生端仅共享动态地址，不用 JS 抢占解码器的媒体下载', async () => {
    const fetch = vi.fn(async () => Response.json({ data: { streams: { main: playlist(1) } } }));
    vi.stubGlobal('fetch', fetch);
    const raw = buildHuangguoPlaybackPlaceholder('104039', 2);
    buffer.update([raw, playlist(2)], { ...canPlay, isWeb: false });
    await tick();
    expect(await resolvePlaybackEpisode(raw)).toBe(playlist(1));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('桌面文件首卡和后续剧集可先取元数据，播放时复用，不提前读文件本体', async () => {
    vi.stubGlobal('window', { location: { origin: 'http://localhost:8081' } });
    const fetch = vi.fn(async (url: string) => url.includes('/manga/videos/')
      ? Response.json({ data: { item_data_list: [{ item_id: '711111' }, { item_id: '722222' }] } })
      : Response.json({ video_url: '/src/' + url.split('/').at(-1) + '.mp4' }));
    vi.stubGlobal('fetch', fetch);
    const first = buildFanqieSeriesPlaceholder('300001', 1);
    const second = buildFanqieSeriesPlaceholder('300001', 2);
    const release = scheduleDramaOpening({ ...video, lines: [{ id: 'x', episodes: [{ id: '1', title: '', url: first }] }] });
    await vi.advanceTimersByTimeAsync(300);
    release?.();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(peekResolvedFanqiePlaybackUrl(first)).toBeNull();
    await expect(resolveFanqiePlaybackUrl(first)).resolves.toContain('/src/711111.mp4');
    buffer.update([first, second], canPlay);
    await tick();
    expect(peekResolvedFanqiePlaybackUrl(second)).toBeNull();
    await expect(resolveFanqiePlaybackUrl(second)).resolves.toContain('/src/722222.mp4');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls.some(([url]) => url.includes('/src/'))).toBe(false);
  });

  it('卡片预热延迟期间切到后台或打开省流量后取消', async () => {
    const document = Object.assign(new EventTarget(), { hidden: false });
    const connection = Object.assign(new EventTarget(), { saveData: false });
    const fetch = vi.fn(async (url: string) => fakeResource(url));
    vi.stubGlobal('document', document);
    vi.stubGlobal('navigator', { connection });
    vi.stubGlobal('fetch', fetch);
    scheduleDramaOpening(video);
    document.hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    document.hidden = false;
    scheduleDramaOpening(video);
    connection.saveData = true;
    connection.dispatchEvent(new Event('change'));
    connection.saveData = false;
    await vi.advanceTimersByTimeAsync(350);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('按下首卡跳过停留计时，松开不取消列表持有的首片', async () => {
    const fetch = vi.fn(async (url: string) => fakeResource(url));
    vi.stubGlobal('fetch', fetch);
    const release = scheduleDramaOpening(video);
    scheduleDramaOpening(video, null, 'hover')?.();
    await vi.advanceTimersByTimeAsync(35);
    expect(fetch).not.toHaveBeenCalled();
    scheduleDramaOpening(video, null, 'press')?.();
    await tick();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([playlist(1), segment(1)]);
    await vi.advanceTimersByTimeAsync(240);
    expect(fetch).toHaveBeenCalledTimes(2);
    release?.();
    scheduleDramaOpening(video, null, 'press')?.();
    await tick();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('首卡停留才取一次首片，快速划走、弱网、直播不发起', async () => {
    const fetch = vi.fn(async (url: string) => fakeResource(url));
    vi.stubGlobal('fetch', fetch);
    scheduleDramaOpening(video)?.();
    scheduleDramaOpening({ ...video, isLive: true });
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    buffer.update(urls, canPlay);
    scheduleDramaOpening(video);
    await vi.advanceTimersByTimeAsync(350);
    expect(fetch).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { connection: { effectiveType: '4g' } });
    const cancel = scheduleDramaOpening(video);
    await vi.advanceTimersByTimeAsync(300);
    cancel?.();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([playlist(1), segment(1)]);
    const release = scheduleDramaOpening(video, { episodeIndex: 1, positionSec: 42 });
    await vi.advanceTimersByTimeAsync(300);
    release?.();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([playlist(1), segment(1), playlist(2)]);
  });
});

describe('短剧手势和缓冲门槛', () => {
  it('原生手势丢失 move 事件时用按下和抬起补足，排除轻点、斜向拖动与反向回弹', () => {
    const start = { x: 160, y: 540 };
    const release = (dy: number, pageX: number, pageY: number) =>
      resolveDramaReleaseDy(dy, 72, start, { pageX, pageY });
    expect(release(0, 160, 182.5)).toBe(-357.5);
    expect(release(36, 156, 807)).toBe(267);
    expect(release(-140, 160, 182.5)).toBe(-140);
    expect(release(0, 162, 534)).toBe(0);
    expect(release(0, 280, 460)).toBe(0);
    expect(release(25, 160, 270)).toBe(25);
    expect(release(0, NaN, 216)).toBe(0);
  });

  it('独立滚动连续通过，小量触控板增量合并，惯性尾部不误切', () => {
    const wheel = new DramaWheelGesture();
    expect(wheel.push(0, 100, 0)).toBe('next');
    expect(wheel.push(230, 100, 0)).toBe('next');
    expect(wheel.push(460, 100, 0)).toBe('next');
    for (let i = 1; i < 30; i++) expect(wheel.push(460 + i * 16, 90 / i, 0)).toBeNull();
    expect(wheel.push(944, -15, 0)).toBeNull();
    expect(wheel.push(960, -26, 0)).toBe('prev');
    expect(wheel.push(970, 3, 1)).toBe('next');
    expect(wheel.push(1200, 1, 2)).toBe('next');
  });

  it('快速切集阶段按倍速保留至少五秒的可播内容', () => {
    expect([0.5, 1, 1.5, 2, 3, 4, NaN].map(dramaStartBufferSeconds)).toEqual([5, 5, 8, 10, 15, 20, 5]);
  });

  it('三倍速下按实际可播放时长判断是否开始或继续准备下一集', () => {
    expect(hasPlaybackHeadroom(0, 8.99, 60, 3, false, true)).toBe(false);
    expect(hasPlaybackHeadroom(0, 9, 60, 3, false, true)).toBe(true);
    expect(hasPlaybackHeadroom(2, 6.49, 60, 3, true, true)).toBe(false);
    expect(hasPlaybackHeadroom(2, 6.5, 60, 3, true, true)).toBe(true);
    expect(isFastOpeningSegment(2, 3, 166)).toBe(true);
    expect(isFastOpeningSegment(2, 3, 167)).toBe(false);
  });

  it('首段完整下载快于播放时才降低预取门槛，倍速和慢源仍需充足缓冲', () => {
    expect(isFastOpeningSegment(2, 1, 415)).toBe(true);
    expect(isFastOpeningSegment(2, 2, 415)).toBe(false);
    expect(isFastOpeningSegment(1.25, 1, 105)).toBe(false);
    expect(isFastOpeningSegment(2, 1, 600)).toBe(false);
    expect(isFastOpeningSegment(6, 1, 860)).toBe(false);
    expect(isFastOpeningSegment(2, 1, 0)).toBe(false);
    expect(isFastOpeningSegment(2, NaN, 340)).toBe(false);
  });

  it('首片命中后允许几帧的起点偏移，不跨越间隙或高估可用余量', () => {
    const range = (start: number, end: number) => ({ length: 1, start: () => start, end: () => end });
    const video = { buffered: range(2 / 24, 2 + 2 / 24), currentTime: 0.003, duration: 60,
      playbackRate: 1, paused: false, readyState: 4, HAVE_FUTURE_DATA: 3 as const };
    const check = (args: Partial<typeof video>) =>
      hasWebPlaybackHeadroom({ ...video, ...args }, false, true, true);
    expect(check({})).toBe(true);
    expect(check({ paused: true })).toBe(false);
    expect(check({ readyState: 2 })).toBe(false);
    expect(check({ playbackRate: 2 })).toBe(false);
    expect(check({ buffered: range(0.08, 1.55) })).toBe(false);
    expect(check({ buffered: range(1, 8) })).toBe(false);
    expect(check({ buffered: { length: 2, start: (i = 0) => i * 0.09, end: (i = 0) => i ? 3 : 0.001 } })).toBe(false);
    expect(hasWebPlaybackHeadroom(video, false, true, false)).toBe(false);
    expect(hasWebPlaybackHeadroom(video, false, false, true)).toBe(false);
  });

  it('短剧可在首帧时钟仍为零时预取，倍速和缓冲耗尽时优先播放', () => {
    expect(hasPlaybackHeadroom(0, 4, 60, 1, false, true)).toBe(true);
    expect(hasPlaybackHeadroom(0, 4, 60, 2, false, true)).toBe(false);
    expect(hasPlaybackHeadroom(0, 4, 60, 1, false)).toBe(false);
    expect(hasPlaybackHeadroom(3, 5, 60, 1, true, true)).toBe(true);
    expect(hasPlaybackHeadroom(3, 4, 60, 1, true, true)).toBe(false);
    expect(hasPlaybackHeadroom(0, -1, 60, 1, true, true)).toBe(false);
  });
});
