import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Fragment, FragmentLoaderContext, HlsConfig, LevelDetails } from 'hls.js';
import { HlsVodBuffer } from '../../src/components/video/hlsVodBuffer';
import {
  buildHlsTuningConfig, clearPrefetchCacheForTest, createPrefetchAwareHlsLoader, prefetchNextEpisodeManifest,
  shouldLimitVideoPrefetch,
} from '../../src/components/video/videoPlaybackTuning';

function fixture() {
  const config = buildHlsTuningConfig(false) as HlsConfig;
  const queue = new HlsVodBuffer(config);
  const fragments = Array.from({ length: 14 }, (_, i) => ({
    sn: 30 + i, type: 'main', duration: 2, byteRange: [], url: `https://vod.example/${i}.ts`,
  } as unknown as Fragment));
  const details = { fragments, startSN: 30, live: false } as LevelDetails;
  const load = (i: number) => queue.onLoading(fragments[i]!, details);
  const context = (i: number) => ({
    type: 'media-fragment', frag: fragments[i], url: fragments[i]!.url,
    responseType: 'arraybuffer', rangeStart: 0, rangeEnd: 0,
  } as FragmentLoaderContext);
  const fallback = vi.fn();
  class Base {
    stats = { loading: {} };
    load(...args: unknown[]) { fallback(...args); }
    destroy() {}
    abort() {}
  }
  const Loader = createPrefetchAwareHlsLoader(Base as unknown as HlsConfig['loader'], { vodBuffer: queue });
  const play = (i: number, progressive = true, timeout?: number) => {
    const loader = new Loader(config);
    const callbacks = {
      onProgress: progressive ? vi.fn() : undefined, onSuccess: vi.fn(), onAbort: vi.fn(),
      onTimeout: vi.fn(), onError: vi.fn(),
    };
    loader.load(context(i), { highWaterMark: 128 * 1024, loadPolicy: { maxLoadTimeMs: timeout } } as never, callbacks);
    return { loader, ...callbacks };
  };
  return { config, queue, fragments, details, context, load, play, fallback };
}

const bytes = () => new Response(new Uint8Array([0x47, 2, 3, 4]));
const blockSize = 128 * 1024;

function openSegment() {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, { signal }: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } });
    signal?.addEventListener('abort', () => stream.error(new Error('aborted')));
    return new Response(body);
  }));
  const fixtureData = fixture();
  fixtureData.load(0);
  return { ...fixtureData, stream };
}

afterEach(() => {
  clearPrefetchCacheForTest();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('当前集的 HLS 点播缓冲', () => {
  it('续播从选定的片段向前，倍速原地扩容，保留播放器因内存压力调低的上限', async () => {
    const { queue, context, load, config } = fixture();
    const fetch = vi.fn(async (_url: string) => bytes());
    vi.stubGlobal('fetch', fetch);
    load(4);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([context(5).url]);
    expect(config.maxMaxBufferLength).toBe(120);
    expect(config.abrMaxWithRealBitrate).toBe(true);
    queue.setRate(3);
    expect(config.maxMaxBufferLength).toBe(360);
    expect(config.abrBandWidthUpFactor).toBeLessThan(1 / 3);
    const hit = queue.take(context(5));
    load(5);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([5, 6, 7, 8].map(i => context(i).url));
    expect((await hit?.result)?.bytes).toBe(4);
    config.maxMaxBufferLength = 80;
    queue.setRate(1);
    queue.setRate(2);
    expect(config.maxMaxBufferLength).toBe(80);
    queue.clear();
  });

  it('跳转、切档和退出取消旧请求，已交给播放器的请求由播放器取消', async () => {
    const { queue, context, load, play, fallback } = fixture();
    const body = Promise.withResolvers<Response>();
    const fetch = vi.fn((_url: string, _options: RequestInit) => body.promise);
    vi.stubGlobal('fetch', fetch);
    load(0);
    const player = play(1);
    load(1);
    load(8);
    expect(fetch.mock.calls.map(([, init]) => init.signal?.aborted)).toEqual([false, true, true, false, false]);
    expect(queue.take({ ...context(9), url: 'https://other.example/9.ts' })).toBeUndefined();
    queue.clear();
    expect(fetch.mock.calls[0]![1].signal?.aborted).toBe(false);
    player.loader.abort();
    expect(fetch.mock.calls.every(([, init]) => init.signal?.aborted)).toBe(true);
    body.resolve(bytes());
    await vi.waitFor(() => expect(player.onAbort).toHaveBeenCalledOnce());
    expect(player.onSuccess).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });

  it.each([true, false])('复用在途请求，只交付一份数据并保留实际传输耗时，流式模式 %s', async progressive => {
    const { load, play, fallback } = fixture();
    vi.useFakeTimers();
    const body = Promise.withResolvers<Response>();
    const fetch = vi.fn(() => body.promise);
    vi.stubGlobal('fetch', fetch);
    load(0);
    await vi.advanceTimersByTimeAsync(450);
    const player = play(1, progressive);
    await vi.advanceTimersByTimeAsync(120);
    body.resolve(bytes());
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fallback).not.toHaveBeenCalled();
    expect(player.onSuccess).toHaveBeenCalledOnce();
    expect(player.onSuccess.mock.calls[0]![0].data.byteLength).toBe(progressive ? 0 : 4);
    if (progressive) {
      expect(player.onProgress).toHaveBeenCalledOnce();
      expect(player.onProgress!.mock.calls[0]![2].byteLength).toBe(4);
    }
    const timing = player.loader.stats.loading;
    expect(timing.end - timing.start).toBeGreaterThanOrEqual(570);
  });

  it('不抢下一集已经准备好的分片，不碰滚动清单、分段范围、音轨和省流量模式', async () => {
    const { queue, details, fragments, config, load } = fixture();
    const fetch = vi.fn(async (url: string) => url.endsWith('.ts') ? bytes() :
      new Response('#EXTM3U\n#EXTINF:2,\n0.ts\n#EXTINF:2,\n1.ts\n#EXT-X-ENDLIST\n'));
    vi.stubGlobal('fetch', fetch);
    await prefetchNextEpisodeManifest('https://vod.example/list.m3u8');
    fetch.mockClear();
    details.live = true;
    load(0);
    expect(config.maxMaxBufferLength).toBe(90);
    details.live = false;
    queue.onLoading({ ...fragments[0], type: 'audio' } as Fragment, details);
    load(0);
    Object.assign(fragments[2]!, { byteRange: [0, 12] });
    Object.assign(fragments[3]!, { gap: true });
    load(1);
    load(2);
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    load(5);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['network', 'timeout', 'partial', 'large'])('预取失败后交回原加载器，不重复争抢带宽 (%s)', async mode => {
    vi.useFakeTimers();
    const { load, play, fallback } = fixture();
    const fetch = vi.fn(async (_url: string, { signal }: RequestInit) => {
      if (mode === 'large') return new Response('x', { headers: { 'content-length': String(15 * 1024 * 1024) } });
      if (mode === 'partial') return new Response('x', { status: 206 });
      if (mode === 'timeout') return new Promise<Response>((_, reject) => {
        signal!.addEventListener('abort', () => reject(new Error('timeout')));
      });
      throw new Error('offline');
    });
    vi.stubGlobal('fetch', fetch);
    load(0);
    const player = play(1);
    await vi.advanceTimersByTimeAsync(10_100);
    expect(fallback).toHaveBeenCalledOnce();
    expect(player.loader.stats.loading.start).toBe(0);
    expect(player.onSuccess).not.toHaveBeenCalled();
    load(1);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('带宽紧张时只提前请求一片，传输恢复后再增加并发', async () => {
    vi.useFakeTimers();
    const { load, queue, fragments } = fixture();
    const fetch = vi.fn(async () => bytes());
    vi.stubGlobal('fetch', fetch);
    queue.setRate(3);
    load(0);
    const first = fragments[0]!;
    Object.assign(first, { stats: { loading: { first: 100, end: 600 } } });
    queue.onLoaded(first);
    load(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    Object.assign(fragments[1]!, { stats: { loading: { first: 100, end: 150 } } });
    queue.onLoaded(fragments[1]!);
    await vi.advanceTimersByTimeAsync(10_010);
    load(2);
    expect(fetch).toHaveBeenCalledTimes(5);
    queue.clear();
  });

  it('多码率清单保留来源声明的画质标识，倍速时不启用实测码率覆盖', () => {
    const { queue, config, fragments, details } = fixture();
    queue.onLoading(fragments.at(-1)!, details, false);
    queue.setRate(3);
    expect(config.abrMaxWithRealBitrate).toBe(false);
  });

  it.each(['wait', 'advance', 'close'])('倍速冷启动优先首片，不能在退出或切片后补发旧请求 (%s)', async mode => {
    vi.useFakeTimers();
    const { load, queue, fragments, context } = fixture();
    const fetch = vi.fn(async (_url: string) => bytes());
    vi.stubGlobal('fetch', fetch);
    queue.setRate(3);
    Object.assign(fragments[0]!, { loader: {}, stats: { loading: { start: 1 } } });
    load(0);
    await vi.advanceTimersByTimeAsync(150);
    expect(fetch).not.toHaveBeenCalled();
    if (mode === 'advance') load(1);
    if (mode === 'close') queue.clear();
    await vi.advanceTimersByTimeAsync(200);
    expect(fetch.mock.calls.filter(([url]) => url === context(1).url)).toHaveLength(mode === 'wait' ? 1 : 0);
    queue.clear();
  });

  it('接管后在整片完成前交付已到达的块，释放后只交接新增字节和尾部', async () => {
    vi.useFakeTimers();
    const { stream, play, fallback } = openSegment();
    stream.enqueue(new Uint8Array(blockSize).fill(1));
    await vi.advanceTimersByTimeAsync(10);
    const player = play(1);
    const sent: number[] = [];
    expect(player.onProgress).not.toHaveBeenCalled();
    player.onProgress!.mockImplementation((_stats, _context, data: ArrayBuffer) => {
      sent.push(new Uint8Array(data)[0]!);
      structuredClone(data, { transfer: [data] });
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([1]);
    expect(player.onSuccess).not.toHaveBeenCalled();
    stream.enqueue(new Uint8Array(blockSize / 2).fill(2));
    stream.enqueue(new Uint8Array(blockSize / 2).fill(3));
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([1, 2]);
    expect(player.loader.stats.loaded).toBe(2 * blockSize);
    stream.enqueue(new Uint8Array([4, 5]));
    stream.close();
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([1, 2, 4]);
    expect(player.loader.stats.loaded).toBe(2 * blockSize + 2);
    expect(player.onSuccess).toHaveBeenCalledOnce();
    expect(player.onSuccess.mock.calls[0]![0].data.byteLength).toBe(0);
    expect(fallback).not.toHaveBeenCalled();
  });

  it.each(['abort', 'error', 'timeout', 'destroy'])('已交付前缀后遇到 %s 不在同一解码上下文中重放', async mode => {
    vi.useFakeTimers();
    const { stream, play, fallback } = openSegment();
    const player = play(1, true, 12_000);
    stream.enqueue(new Uint8Array(blockSize));
    await vi.advanceTimersByTimeAsync(10_500);
    expect(player.onProgress).toHaveBeenCalledOnce();
    expect(player.onTimeout).not.toHaveBeenCalled();
    if (mode === 'abort') player.loader.abort();
    if (mode === 'destroy') player.loader.destroy();
    if (mode === 'error') stream.error(new Error('途中断流'));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(player.onProgress).toHaveBeenCalledOnce();
    expect(player.onAbort).toHaveBeenCalledTimes(mode === 'abort' ? 1 : 0);
    expect(player.onTimeout).toHaveBeenCalledTimes(mode === 'timeout' ? 1 : 0);
    expect(player.onError).toHaveBeenCalledTimes(mode === 'error' ? 1 : 0);
    expect(player.onSuccess).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });

  it.each(['encrypted', 'whole'])('必须整片处理时不交接半片数据 (%s)', async mode => {
    vi.useFakeTimers();
    const { stream, play, fragments } = openSegment();
    if (mode === 'encrypted') Object.assign(fragments[1]!, { encrypted: true });
    const player = play(1, mode === 'encrypted');
    stream.enqueue(new Uint8Array(blockSize));
    await vi.advanceTimersByTimeAsync(20);
    if (player.onProgress) expect(player.onProgress).not.toHaveBeenCalled();
    expect(player.onSuccess).not.toHaveBeenCalled();
    stream.enqueue(new Uint8Array([1]));
    stream.close();
    await vi.advanceTimersByTimeAsync(5);
    const data = player.onProgress?.mock.calls[0]?.[2] ?? player.onSuccess.mock.calls[0]![0].data;
    expect(data.byteLength).toBe(blockSize + 1);
  });

  it('已预取超大分片但尚未交接时停止读取，保留前台播放器的流式请求', async () => {
    vi.useFakeTimers();
    const { load, play, fallback } = fixture();
    const fetch = vi.fn(async () => new Response('x', { headers: { 'content-length': String(20 * 1024 * 1024) } }));
    vi.stubGlobal('fetch', fetch);
    load(0);
    await vi.advanceTimersByTimeAsync(2);
    const player = play(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fallback).toHaveBeenCalledOnce();
    expect(player.onProgress).not.toHaveBeenCalled();
    load(1);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('3G 只多取当前集的紧邻一片，2G 关闭并发，两种情况都跳过邻集预热', () => {
    const { load, queue, context } = fixture();
    const fetch = vi.fn(async (_url: string) => bytes());
    vi.stubGlobal('fetch', fetch);
    queue.setRate(3);
    vi.stubGlobal('navigator', { connection: { effectiveType: '2g' } });
    load(0);
    expect(shouldLimitVideoPrefetch()).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { connection: { effectiveType: '3g' } });
    load(3);
    expect(shouldLimitVideoPrefetch()).toBe(true);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([context(4).url]);
    queue.clear();
  });

  it('网络报错退避期间中止所有在途预取并冷静退让带宽，交接前台时给予新鲜超时预算', async () => {
    vi.useFakeTimers();
    const { queue, load, play } = fixture();
    const pendingBodies: PromiseWithResolvers<Response>[] = [];
    const fetch = vi.fn((_url: string, { signal }: RequestInit) => {
      const p = Promise.withResolvers<Response>();
      signal?.addEventListener('abort', () => p.reject(new Error('aborted')));
      pendingBodies.push(p);
      return p.promise;
    });
    vi.stubGlobal('fetch', fetch);

    // 1. 后台预取排队 8.5s 后才被前台以 12s 超时接管，应从接管时刻重算完整 12s 预算，而不是 3.5s 就误超时
    load(0);
    await vi.advanceTimersByTimeAsync(8_500);
    const player = play(1, false, 12_000);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(player.onTimeout).not.toHaveBeenCalled();
    pendingBodies[0]!.resolve(bytes());
    await vi.advanceTimersByTimeAsync(1);
    expect(player.onSuccess).toHaveBeenCalledOnce();

    // 2. 收到网络波动信号调用 backoff(30_000) 后，立停新预取，30s 冷静期满才恢复常规双路预取
    queue.backoff(30_000);
    fetch.mockClear();
    load(2);
    expect(fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30_005);
    load(3);
    expect(fetch).toHaveBeenCalledTimes(2);
    queue.clear();
  });
});
