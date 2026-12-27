import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildHuangguoPlaybackPlaceholder } from '../../src/infrastructure/video/huangguoDramaSource';
import {
  AndroidDramaPlaylists, inlineDramaPlaylist,
} from '../../src/components/video/androidDramaPlaylists';

const address = (n: number) => 'https://cdn.example.com/show/' + n + '/index.m3u8';
const urls = [2, 3, 4, 5].map(address);
const source = [
  '#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:2', '#EXT-X-MEDIA-SEQUENCE:0',
  '#EXT-X-PLAYLIST-TYPE:VOD', '#EXTINF:2.0,', 'intro.ts', '#EXTINF:1.5,', '/outro.ts',
  '#EXT-X-ENDLIST', '',
].join('\n');

describe('安卓短剧的清单预读', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('同源普通点播保持分片顺序和目录，仅改写相对地址', () => {
    const uri = inlineDramaPlaylist(address(4), source.replaceAll('\n', '\r\n'))!;
    expect(uri).toMatch(/^data:application\/vnd\.apple\.mpegurl;base64,/);
    const full = source.replace('intro.ts', 'https://cdn.example.com/show/4/intro.ts')
      .replace('/outro.ts', 'https://cdn.example.com/outro.ts');
    expect(atob(uri.split(',')[1]!)).toBe(full);
    expect(inlineDramaPlaylist(address(4), full)).toBe(uri);
  });

  it('动态参数、认证、文件、内网和非清单地址不参加', () => {
    for (const url of [
      address(1) + '?v=x', address(1) + '#part', 'https://name:pass@host.example.com/file.m3u8',
      'file:///tmp/index.m3u8', 'http://127.0.0.1/hls.m3u8', 'http://192.168.0.1/1.m3u8',
      'https://cdn.example.com/play', 'https://cdn.example.com/trailer.mp4',
    ]) expect(inlineDramaPlaylist(url, source)).toBeUndefined();
  });

  it('不提前处理滚动、多码率、带密钥、附加标签、异常大小或跨来源清单', () => {
    for (const change of [
      '#EXT-X-KEY:METHOD=SAMPLE-AES', '#EXT-X-BYTERANGE:20@0', '#EXT-X-MAP:URI="init.mp4"',
      '#EXT-X-STREAM-INF:BANDWIDTH=123', '#EXT-X-DISCONTINUITY', '#EXT-X-PLAYLIST-TYPE:EVENT',
      '#EXT-X-GAP', '#EXT-X-START:TIME-OFFSET=1', 'bonus.ts', '#EXTINF:2,',
    ]) expect(inlineDramaPlaylist(address(1), source.replace('#EXT-X-VERSION:3', change))).toBeUndefined();
    for (const uri of ['//private.example.com/1.ts', '../1.ts', 'key.ts?query=1', 'file:///1.ts',
      'https://cdn.example.com.evil.org/i.ts', 'https://cdn.example.com@other.example.com/i.ts',
      'https://other.example.com/0.ts', 'frag.mp4', 'data:,bad', 'x'.repeat(24576) + '.ts',
    ]) expect(inlineDramaPlaylist(address(1), source.replace('intro.ts', uri))).toBeUndefined();
    expect(inlineDramaPlaylist(address(1), source.replace('#EXT-X-ENDLIST', ''))).toBeUndefined();
    expect(inlineDramaPlaylist(address(1), source.replace('intro.ts', ''))).toBeUndefined();
    expect(inlineDramaPlaylist(address(1), source.replace('#EXT-X-ENDLIST',
      '#EXTINF:1,\nf.ts\n'.repeat(181) + '#EXT-X-ENDLIST'))).toBeUndefined();
  });

  it('前台有余量且相邻集很慢才启动，首次只请求一份，确实较慢才增加到两份', async () => {
    const request = vi.fn(async (_url: string, _signal: AbortSignal) => {
      await new Promise<void>((done) => setTimeout(done, 400));
      return source;
    });
    const lead = new AndroidDramaPlaylists(request);
    lead.update(address(1), urls, true);
    expect(request).not.toHaveBeenCalled();
    lead.delayed();
    lead.update(address(1), urls, true);
    expect(request.mock.calls.map(([url]) => url)).toEqual([address(4)]);
    await vi.advanceTimersByTimeAsync(401);
    expect(request.mock.calls.map(([url]) => url)).toEqual([address(4), address(5)]);
    lead.update(address(2), [3, 4, 5, 6].map(address), true);
    expect(request).toHaveBeenCalledTimes(3);
    expect(lead.take(address(4))).toBe(inlineDramaPlaylist(address(4), source));
    expect(lead.take(address(4))).toBeUndefined();
    expect(request).toHaveBeenLastCalledWith(address(6), expect.any(AbortSignal));
    await vi.advanceTimersByTimeAsync(400);
    lead.update(address(3), [4, 5, 6, 7].map(address), false);
    expect(lead.take(address(5))).toBe(inlineDramaPlaylist(address(5), source));
    expect(request).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(8100);
    expect(lead.take(address(6))).toBeUndefined();
  });

  it('冷开先取一份，确认清单较慢后至多两份并行，补到第 5 集截止', async () => {
    const request = vi.fn(async (_uri: string, _signal: AbortSignal) => {
      await new Promise<void>(done => setTimeout(done, 250));
      return source;
    });
    const lead = new AndroidDramaPlaylists(request);
    const requested = () => request.mock.calls.map(([url]) => url);
    lead.opening(address(1), [...urls, address(6)], false);
    await vi.advanceTimersByTimeAsync(249);
    expect(requested()).toEqual([address(2)]);
    await vi.advanceTimersByTimeAsync(1);
    expect(requested()).toEqual([address(2), address(3), address(4)]);
    await vi.advanceTimersByTimeAsync(251);
    expect(requested()).toEqual(urls);
    await vi.advanceTimersByTimeAsync(300);
    expect(requested()).toEqual(urls);
    for (const url of urls) expect(lead.take(url)).toBe(inlineDramaPlaylist(url, source));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('前台卡顿时停止在途清单，已完成的仍可交接，迟到结果不会让队列停止', async () => {
    const delayed = Promise.withResolvers<string>();
    const request = vi.fn(async (url: string, _signal: AbortSignal) => url === address(3) ? delayed.promise : source);
    const lead = new AndroidDramaPlaylists(request);
    lead.opening(address(1), urls);
    await vi.advanceTimersByTimeAsync(10);
    lead.pause();
    expect(request.mock.calls[1]![1].aborted).toBe(true);
    delayed.resolve('');
    await vi.advanceTimersByTimeAsync(0);
    expect(lead.preparing(address(3))).toBeUndefined();
    expect(lead.take(address(2))).toBe(inlineDramaPlaylist(address(2), source));
    expect(request).toHaveBeenCalledTimes(2);
    lead.update(address(2), [3, 4, 5].map(address), true);
    await vi.advanceTimersByTimeAsync(0);
    expect(lead.take(address(5))).toBe(inlineDramaPlaylist(address(5), source));
    expect(request).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('切集早于清单返回就用原地址，不把过期结果传给同名的新任务', async () => {
    const pending = Promise.withResolvers<string>();
    const request = vi.fn(async (_url: string, _signal: AbortSignal) => pending.promise);
    const lead = new AndroidDramaPlaylists(request);
    lead.update(address(1), urls, true);
    lead.delayed();
    lead.update(address(2), [3, 4, 5, 6].map(address), true);
    expect(lead.take(address(4))).toBeUndefined();
    expect(request.mock.calls[0]![1].aborted).toBe(true);
    lead.reset();
    pending.resolve(source);
    await vi.advanceTimersByTimeAsync(0);
    expect(lead.take(address(4))).toBeUndefined();
    expect(lead.take(address(5))).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('跳转离开立即撤销，不支持的清单本次不继续探测，退出可清空', async () => {
    const request = vi.fn(async (_url: string, _signal: AbortSignal) => '#EXTM3U\n');
    const lead = new AndroidDramaPlaylists(request);
    lead.update(address(1), [address(2), address(3), 'https://other.example.com/x.m3u8'], true);
    lead.delayed();
    expect(request).not.toHaveBeenCalled();
    lead.update(address(1), urls, true);
    lead.update(address(4), [], false);
    expect(request.mock.calls[0]![1].aborted).toBe(true);
    lead.update(address(1), urls, true);
    await vi.advanceTimersByTimeAsync(1);
    lead.update(address(2), [3, 4, 5].map(address), true);
    expect(request).toHaveBeenCalledTimes(2);
    lead.reset();
    lead.update(address(1), urls, true);
    expect(request).toHaveBeenCalledTimes(2);
    lead.delayed();
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('列表只取相邻两份清单，点击后复用，预取总并发不超过两份', async () => {
    let active = 0;
    let peak = 0;
    const request = vi.fn(async (_uri: string, _signal: AbortSignal) => {
      peak = Math.max(peak, ++active);
      await new Promise<void>(done => setTimeout(done, 400));
      active--;
      return source;
    });
    const lead = new AndroidDramaPlaylists(request);
    lead.opening(address(1), urls);
    expect(request.mock.calls.map(([uri]) => uri)).toEqual([address(2), address(3)]);
    expect(lead.preparing(address(2))?.pending).toBeDefined();
    await vi.advanceTimersByTimeAsync(220);
    lead.update(address(1), urls, true);
    expect(request).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(220);
    expect(request.mock.calls.map(([uri]) => uri)).toEqual(urls);
    for (const url of urls.slice(0, 2)) expect(lead.take(url)).toBe(inlineDramaPlaylist(url, source));
    expect(peak).toBe(2);
    await vi.advanceTimersByTimeAsync(400);
    expect(lead.preparing(address(4))?.pending).toBeUndefined();
    expect(lead.preparing(address(4))?.data).toBeTruthy();
    lead.reset();
    expect(lead.take(address(5))).toBeUndefined();
  });

  it.each([499, 500])('清单用时 %i 毫秒时按延迟决定能否补第 3 份，范围仍限于后 4 集', async delay => {
    const request = vi.fn(async (_uri: string, _signal: AbortSignal) => {
      await new Promise<void>(done => setTimeout(done, delay));
      return source;
    });
    const lead = new AndroidDramaPlaylists(request);
    const requested = () => request.mock.calls.map(([uri]) => uri);
    lead.opening(address(1), urls);
    await vi.advanceTimersByTimeAsync(delay);
    lead.update(address(1), urls, true);
    expect(requested()).toEqual(urls);
    lead.update(address(2), [3, 4, 5, 6, 7].map(address), true);
    lead.update(address(3), [4, 5, 6, 7, 8].map(address), true);
    expect(requested()).toEqual(delay === 500 ? [...urls, address(6)] : urls);
    lead.pause();
    for (const [, signal] of request.mock.calls) expect(signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(delay);
    expect(lead.preparing(address(5))).toBeUndefined();
    lead.reset();
    request.mockClear();
    lead.opening(address(1), urls);
    lead.update(address(1), urls, true);
    expect(requested()).toEqual([address(2), address(3)]);
    lead.reset();
    await vi.advanceTimersByTimeAsync(delay);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([499, 500])('高延迟且正在连续上滑才取第 5 份清单，停止扩展时取消超出部分 (%i ms)', async delay => {
    const request = vi.fn(async (_uri: string, _signal: AbortSignal) => {
      await new Promise<void>(done => setTimeout(done, delay));
      return source;
    });
    const lead = new AndroidDramaPlaylists(request);
    const candidates = [2, 3, 4, 5, 6, 7].map(address);
    lead.opening(address(1), candidates);
    await vi.advanceTimersByTimeAsync(delay);
    lead.update(address(1), candidates, true);
    await vi.advanceTimersByTimeAsync(delay);
    expect(request.mock.calls.map(([uri]) => uri)).toEqual(urls);
    lead.update(address(1), candidates, true, 'sliding');
    expect(request.mock.calls.map(([uri]) => uri)).toEqual(delay < 500 ? urls : [...urls, address(6)]);
    lead.update(address(1), candidates, true);
    expect(lead.preparing(address(6))).toBeUndefined();
    if (delay === 500) expect(request.mock.calls.at(-1)?.[1].aborted).toBe(true);
    expect(lead.take(address(4))).toBe(inlineDramaPlaylist(address(4), source));
    lead.reset();
    await vi.advanceTimersByTimeAsync(delay);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('预读时解析动态地址，只有实际地址相同且同源才交接', async () => {
    const key = (n: number) => buildHuangguoPlaybackPlaceholder('12000', n);
    const resolve = vi.fn(async (raw: string) => raw === key(2) ? address(2) : address(3));
    const request = vi.fn(async (_uri: string, _signal: AbortSignal) => source);
    const lead = new AndroidDramaPlaylists(request, resolve);
    lead.opening(address(1), [key(2), key(3)]);
    await vi.advanceTimersByTimeAsync(1);
    lead.update(address(1), [key(2), key(3)], true);
    expect(lead.take(key(2), address(2))).toBe(inlineDramaPlaylist(address(2), source));
    expect(lead.take(key(3), address(5))).toBeUndefined();
    expect(request.mock.calls.map(([uri]) => uri)).toEqual([address(2), address(3)]);
    lead.reset();
    resolve.mockResolvedValueOnce('https://other.example.org/ad.m3u8');
    lead.opening(address(1), [key(4)]);
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(lead.take(key(4))).toBeUndefined();
  });

  it('超时放弃，收到的迟到内容不能参与播放', async () => {
    const request = vi.fn(async (_uri: string, _signal: AbortSignal) => {
      await new Promise<void>(done => setTimeout(done, 1500));
      return source;
    });
    const lead = new AndroidDramaPlaylists(request);
    lead.opening(address(1), [address(2)]);
    await vi.advanceTimersByTimeAsync(1201);
    expect(request.mock.calls[0]![1].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(lead.take(address(2))).toBeUndefined();
    lead.update(address(2), urls, true);
    expect(request).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('监测已使用清单的播放器，超时没有进展时只重试一次', async () => {
    const request = vi.fn(async () => source);
    const lead = new AndroidDramaPlaylists(request);
    const player = { status: 'loading', bufferedPosition: 0 };
    const retry = vi.fn();
    lead.monitor(player, true, retry);
    expect(retry).not.toHaveBeenCalled();
    lead.mark(player, true);
    lead.monitor(player, false, retry);
    await vi.advanceTimersByTimeAsync(1200);
    expect(retry).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(101);
    lead.monitor(player, true, retry);
    expect(retry).toHaveBeenCalledOnce();
    lead.opening(address(1), urls);
    expect(request).not.toHaveBeenCalled();
    lead.reset();
    lead.mark(player, true);
    lead.monitor(player, true, retry);
    expect(retry).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('切集、换回原地址、已有视频轨或缓冲时，旧计时器不触发重试', async () => {
    const lead = new AndroidDramaPlaylists();
    const retry = vi.fn();
    const player = { status: 'loading', bufferedPosition: 0 };
    lead.mark(player, true);
    const cancel = lead.monitor(player, false, retry);
    cancel?.();
    expect(vi.getTimerCount()).toBe(0);
    lead.monitor(player, false, retry);
    lead.mark(player, false);
    for (const active of [{ ...player, bufferedPosition: 0.01 }, { ...player, videoTrack: {} },
      { ...player, status: 'readyToPlay' }]) {
      lead.mark(active, true);
      lead.monitor(active, false, retry);
    }
    await vi.advanceTimersByTimeAsync(1400);
    expect(retry).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
