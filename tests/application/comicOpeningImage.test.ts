import { afterEach, describe, expect, it, vi } from 'vitest';
import { AndroidComicFiles, prepareAndroidOpening, prepareOpeningImage } from '../../src/components/reader/comicOpeningImage';

const { Image, Platform } = vi.hoisted(() => ({
  Image: { prefetch: vi.fn(), abortPrefetch: vi.fn(), getSizeWithHeaders: vi.fn() },
  Platform: { OS: 'android' },
}));
vi.mock('react-native', () => ({ Image, Platform }));
const page = { index: 0, src: 'https://img.guazicdn.com/test.jpg' };
const ordinary = { index: 3, src: 'https://fixture.test/4.jpg' };

afterEach(() => {
  Platform.OS = 'android';
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

describe('漫画详情页的首图准备', () => {
  it('Android 预取沿用阅读器的地址和请求头，未完成的旧请求失败后可继续', async () => {
    const pending = Promise.withResolvers<void>();
    Image.getSizeWithHeaders.mockReturnValueOnce(pending.promise);
    const controller = new AbortController();
    const first = prepareOpeningImage(page, controller.signal);
    controller.abort();
    const next = { ...page, src: 'https://img.guazicdn.com/second.jpg' };
    await prepareOpeningImage(next, new AbortController().signal);
    expect(Image.getSizeWithHeaders).toHaveBeenCalledTimes(1);
    expect(Image.getSizeWithHeaders).toHaveBeenCalledWith(page.src, { Referer: 'https://www.guazimanhua.com/' });
    pending.reject(new Error('网络超时'));
    await expect(first).rejects.toThrow('网络超时');
    await prepareOpeningImage(next, new AbortController().signal);
    expect(Image.getSizeWithHeaders).toHaveBeenCalledTimes(2);
    expect(Image.prefetch).not.toHaveBeenCalled();
  });

  it('Android 不需要附加请求头时，取消未完成的普通预取', async () => {
    const pending = Promise.withResolvers<boolean>();
    Image.prefetch.mockImplementationOnce((_uri, onRequest) => {
      onRequest(42);
      return pending.promise;
    });
    const controller = new AbortController();
    const opening = prepareOpeningImage(ordinary, controller.signal);
    controller.abort();
    expect(Image.abortPrefetch).toHaveBeenCalledWith(42);
    pending.resolve(false);
    await opening;
    expect(Image.getSizeWithHeaders).not.toHaveBeenCalled();
  });

  it('iOS 只使用默认的普通图片预取', async () => {
    Platform.OS = 'ios';
    const { signal } = new AbortController();
    await prepareOpeningImage(page, signal);
    await prepareOpeningImage(ordinary, signal);
    expect(Image.prefetch).toHaveBeenCalledExactlyOnceWith(ordinary.src);
    expect(Image.getSizeWithHeaders).not.toHaveBeenCalled();
  });

  it('请求已取消、地址含凭据、非网络图片和特殊处理图片都不预载', async () => {
    const controller = new AbortController();
    const { signal } = controller;
    await prepareOpeningImage({ index: 0, src: 'file:///test.jpg' }, signal);
    await prepareOpeningImage({ index: 0, src: 'https://user@fixture.test/image' }, signal);
    await prepareOpeningImage({ ...ordinary, contentTransform: 'manwa_aes128_cbc' }, signal);
    controller.abort();
    await prepareOpeningImage(page, signal);
    await prepareOpeningImage(ordinary, signal);
    expect(Image.getSizeWithHeaders).not.toHaveBeenCalled();
    expect(Image.prefetch).not.toHaveBeenCalled();
  });

  it('网页端低优先级加载后移除提示，取消时也要清理', async () => {
    Platform.OS = 'web';
    const link = { remove: vi.fn(), onload: vi.fn() };
    const appendChild = vi.fn();
    vi.stubGlobal('document', { createElement: () => link, head: { appendChild } });
    const controller = new AbortController();
    await prepareOpeningImage(ordinary, controller.signal);
    expect(appendChild).toHaveBeenCalledWith(expect.objectContaining({
      as: 'image', rel: 'preload', fetchPriority: 'low', href: ordinary.src,
    }));
    link.onload();
    controller.abort();
    expect(link.remove).toHaveBeenCalledTimes(1);
    const other = new AbortController();
    await prepareOpeningImage(ordinary, other.signal);
    other.abort();
    expect(link.remove).toHaveBeenCalledTimes(2);
  });
});

describe('安卓单页预载范围', () => {
  const pages = Array.from({ length: 18 }, (_, index) => ({ index, src: 'https://fixture.test/' + index + '.jpg' }));
  const requests = () => Image.prefetch.mock.calls.map(([uri]) => uri);
  const expected = (...indices: number[]) => indices.map(i => pages[i]!.src);

  const specialPages = pages.map(({ index }) => ({ index, src: 'https://img.guazicdn.com/' + index + '.jpg' }));

  it('带请求头的图片按地址共享上限，旧请求结束之前不在新页面继续扩展', async () => {
    const requests = Array.from({ length: 5 }, () => Promise.withResolvers<void>());
    let n = 0;
    Image.getSizeWithHeaders.mockImplementation(() => requests[n++]?.promise);
    const old = new AbortController();
    const current = new AbortController();
    const inflight = specialPages.slice(0, 4).map(p => prepareOpeningImage(p, old.signal));
    await prepareOpeningImage(specialPages[0], current.signal);
    await prepareOpeningImage(specialPages[4], current.signal);
    expect(Image.getSizeWithHeaders).toHaveBeenCalledTimes(4);
    old.abort();
    requests[1]!.resolve();
    await inflight[1];
    await prepareOpeningImage(specialPages[4], current.signal);
    expect(n).toBe(4);
    requests[0]!.reject(new Error('图片不可用'));
    requests[2]!.resolve();
    requests[3]!.resolve();
    await Promise.allSettled(inflight);
    requests[4]!.resolve();
    await prepareOpeningImage(specialPages[4], current.signal);
    expect(n).toBe(5);
    expect(Image.prefetch).not.toHaveBeenCalled();
  });

  it.each(['stay', 'open', 'cancel'])('需要来源请求头的慢源只在仍停留且空出位置后补第 5 页 %s', async action => {
    vi.useFakeTimers();
    const extended = vi.fn();
    const ctrl = new AbortController();
    const first = Promise.withResolvers<void>();
    let allowed = true;
    Image.getSizeWithHeaders.mockReturnValue(first.promise);
    const loading = prepareAndroidOpening(specialPages, 3, ctrl.signal, () => allowed, extended);
    await vi.advanceTimersByTimeAsync(475);
    expect(Image.getSizeWithHeaders).toHaveBeenCalledTimes(4);
    expect(extended).toHaveBeenCalledOnce();
    if (action === 'cancel') ctrl.abort();
    if (action === 'open') allowed = false;
    first.resolve();
    await loading;
    const count = action === 'stay' ? 5 : 4;
    expect(Image.getSizeWithHeaders.mock.calls).toEqual(specialPages.slice(3, 3 + count)
      .map(p => [p.src, { Referer: 'https://www.guazimanhua.com/' }]));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('平板双页图片较慢时按跨补齐第 4、5 页，仍停在详情也不会再多请求一页', async () => {
    vi.useFakeTimers();
    const pending = Promise.withResolvers<void>();
    const ctrl = new AbortController();
    Image.getSizeWithHeaders.mockReturnValue(pending.promise);
    const opening = prepareAndroidOpening(specialPages, 0, ctrl.signal, () => true, vi.fn(), true);
    await vi.advanceTimersByTimeAsync(449);
    expect(Image.getSizeWithHeaders).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    await prepareOpeningImage(specialPages[5], ctrl.signal);
    expect(Image.getSizeWithHeaders.mock.calls.map(([url]) => url))
      .toEqual(specialPages.slice(0, 5).map(p => p.src));
    pending.resolve();
    await opening;
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['resume', 'exit', 'jump'])('平板双页快翻等待空位时只继续取窗口内的文件 %s', async mode => {
    vi.useFakeTimers();
    const files = new AndroidComicFiles();
    const first = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<void>();
    Image.getSizeWithHeaders.mockReturnValue(pending.promise).mockReturnValueOnce(first.promise);
    const current = new AbortController();
    const busy = Promise.all(specialPages.slice(12, 16).map(p => prepareOpeningImage(p, current.signal)));
    files.update(specialPages, 0, { full: false, spread: { count: 1, mounted: [0, 1] } });
    await vi.advanceTimersByTimeAsync(210);
    const pair = { full: false, spread: { count: 2, mounted: [2, 1] } };
    files.update(specialPages, 1, pair);
    files.update(specialPages, 1, pair);
    expect(Image.getSizeWithHeaders).toHaveBeenCalledTimes(6);
    if (mode === 'jump') files.update(specialPages, 12, { full: false, spread: { count: 2, mounted: [12, 13] } });
    if (mode === 'exit') files.clear();
    first.resolve();
    await vi.advanceTimersByTimeAsync(0);
    const calls = () => Image.getSizeWithHeaders.mock.calls.slice(4).map(([url]) => url);
    expect(calls()).toEqual(specialPages.slice(3, mode === 'resume' ? 6 : 5).map(p => p.src));
    pending.resolve();
    await busy;
    await vi.advanceTimersByTimeAsync(0);
    expect(calls()).toEqual(specialPages.slice(3, mode === 'resume' ? 9 : 5).map(p => p.src));
    files.clear();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('条漫的预读文件使用阅读器请求头，跳转后等待旧请求结束再补位', async () => {
    const files = new AndroidComicFiles();
    const pending = Promise.withResolvers<void>();
    Image.getSizeWithHeaders.mockReturnValue(pending.promise);
    files.update(specialPages, 0, { full: true, strip: true });
    files.update(specialPages, 1, { full: true, strip: true });
    files.update(specialPages, 10, { full: true, strip: true });
    expect(Image.getSizeWithHeaders.mock.calls.map(([url]) => url)).toEqual([5, 6, 7].map(i => specialPages[i]!.src));
    pending.resolve();
    await pending.promise;
    files.update(specialPages, 11, { full: true, strip: true });
    expect(Image.getSizeWithHeaders).toHaveBeenLastCalledWith(specialPages[17]!.src, { Referer: 'https://www.guazimanhua.com/' });
    expect(Image.prefetch).not.toHaveBeenCalled();
    files.clear();
  });

  it('带来源请求头时，优先接续详情页还没来得及准备的第 5 张', async () => {
    const pending = Promise.withResolvers<void>();
    Image.getSizeWithHeaders.mockReturnValue(pending.promise);
    const files = new AndroidComicFiles();
    files.update(specialPages, 0, { full: false, extended: true });
    files.update(specialPages, 0, { full: false, extended: true });
    const calls = () => Image.getSizeWithHeaders.mock.calls.map(([url]) => url);
    expect(calls()).toEqual([4, 5, 6].map(i => specialPages[i]!.src));
    files.clear();
    pending.resolve();
    await pending.promise;
  });

  it('条漫测得页高后，补上详情页占满位置时暂未预取的两张图片', async () => {
    const pending = Promise.withResolvers<void>();
    Image.getSizeWithHeaders.mockReturnValue(pending.promise);
    const controller = new AbortController();
    const loading = Promise.all(specialPages.slice(0, 4).map(p => prepareOpeningImage(p, controller.signal)));
    const files = new AndroidComicFiles();
    files.update(specialPages, 0, { full: false, strip: true, extended: true });
    expect(Image.getSizeWithHeaders).toHaveBeenCalledTimes(4);
    pending.resolve();
    await loading;
    const sized = specialPages.map(p => ({ ...p, height: 1600 }));
    files.update(sized, 0, { full: true, strip: true });
    expect(Image.getSizeWithHeaders.mock.calls.slice(4).map(([url]) => url)).toEqual([5, 6].map(i => specialPages[i]!.src));
    files.clear();
  });

  it.each([true, false])('连续快速前翻时最多额外允许两张带请求头的图片，条漫 %s', async strip => {
    vi.useFakeTimers();
    const pending = Promise.withResolvers<void>();
    const files = new AndroidComicFiles();
    Image.getSizeWithHeaders.mockReturnValue(pending.promise);
    const controller = new AbortController();
    const first = Promise.all(specialPages.slice(0, 4).map(p => prepareOpeningImage(p, controller.signal)));
    files.update(specialPages, 0, { full: true, strip });
    await vi.advanceTimersByTimeAsync(strip ? 351 : 221);
    files.update(specialPages, 1, { full: true, strip });
    expect(Image.getSizeWithHeaders).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(strip ? 350 : 220);
    files.update(specialPages, 2, { full: true, strip });
    await vi.advanceTimersByTimeAsync(100);
    files.update(specialPages, 3, { full: true, strip });
    await vi.advanceTimersByTimeAsync(100);
    files.update(specialPages, 4, { full: true, strip });
    expect(Image.getSizeWithHeaders).toHaveBeenCalledTimes(6);
    pending.resolve();
    await first;
    files.clear();
  });

  it('从续读页开始，首批很快完成时不追加请求', async () => {
    vi.useFakeTimers();
    Image.prefetch.mockResolvedValue(true);
    const extended = vi.fn();
    await prepareAndroidOpening(pages, 4, new AbortController().signal, () => true, extended);
    await vi.advanceTimersByTimeAsync(800);
    expect(requests()).toEqual(expected(4, 5, 6));
    expect(extended).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('慢源才补两张，关闭详情时五个在途请求都能取消', async () => {
    vi.useFakeTimers();
    const stalled = Promise.withResolvers<boolean>();
    let sequence = 0;
    Image.prefetch.mockImplementation((_url, callback) => {
      callback(++sequence);
      return stalled.promise;
    });
    const extended = vi.fn();
    const ctrl = new AbortController();
    const loading = prepareAndroidOpening(pages, 3, ctrl.signal, () => true, extended);
    await vi.advanceTimersByTimeAsync(124);
    expect(requests()).toEqual(expected(3, 4));
    await vi.advanceTimersByTimeAsync(325);
    expect(requests()).toEqual(expected(3, 4, 5));
    await vi.advanceTimersByTimeAsync(1);
    expect(requests()).toEqual(expected(3, 4, 5, 6, 7));
    expect(extended).toHaveBeenCalledOnce();
    ctrl.abort();
    expect(Image.abortPrefetch.mock.calls.flat()).toEqual([1, 2, 3, 4, 5]);
    stalled.resolve(false);
    await loading;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('进入阅读器、切后台或退出后不再补发慢请求', async () => {
    vi.useFakeTimers();
    for (const aborted of [true, false]) {
      const ctrl = new AbortController();
      const stalled = Promise.withResolvers<boolean>();
      Image.prefetch.mockClear().mockReturnValue(stalled.promise);
      const extended = vi.fn();
      let active = true;
      const loading = prepareAndroidOpening(pages, 0, ctrl.signal, () => active, extended);
      if (aborted) ctrl.abort();
      else active = false;
      await vi.advanceTimersByTimeAsync(500);
      expect(requests()).toEqual(expected(0, 1));
      expect(extended).not.toHaveBeenCalled();
      stalled.resolve(false);
      await loading;
    }
  });

  it('到达话尾、请求头要求改变或遇到特殊处理的图片时停止扩展', async () => {
    const signal = new AbortController().signal;
    Image.prefetch.mockResolvedValue(true);
    const special = [page, { ...ordinary, assetKey: 'book' }, { ...ordinary, contentTransform: 'manwa_aes128_cbc' as const },
      { ...ordinary, src: 'data:image/jpeg;base64,AA==' }, { ...ordinary, src: 'https://u:p@fixture.test/img' },
      { ...ordinary, src: 'https://[bad-host/image.jpg' }];
    for (const invalid of special) {
      Image.prefetch.mockClear();
      await prepareAndroidOpening([pages[0]!, invalid, pages[2]!], 0, signal, () => true, vi.fn());
      expect(requests()).toEqual(expected(0));
    }
    expect(Image.getSizeWithHeaders).not.toHaveBeenCalled();
    await prepareAndroidOpening([page, ...pages], 0, signal, () => true, vi.fn());
    expect(Image.getSizeWithHeaders).toHaveBeenCalledExactlyOnceWith(page.src, { Referer: 'https://www.guazimanhua.com/' });
    Image.prefetch.mockClear();
    await prepareAndroidOpening(pages, 17, signal, () => true, vi.fn());
    expect(requests()).toEqual(expected(17));
  });

  it('大图只能同时解码四张时，快翻补后续文件，离开立即停止远端预取', async () => {
    vi.useFakeTimers();
    Image.prefetch.mockResolvedValue(true);
    const files = new AndroidComicFiles();
    const options = { full: false, measuredBytes: 11_200_000 };
    files.update(pages, 0, options);
    expect(requests()).toEqual(expected(4));
    vi.advanceTimersByTime(130);
    files.update(pages, 1, options);
    files.update(pages, 1, options);
    expect(requests()).toEqual(expected(4, 5, 6, 7));
    vi.advanceTimersByTime(500);
    files.update(pages, 5, options);
    expect(requests()).toEqual(expected(4, 5, 6, 7, 9));
    files.clear();
    await vi.advanceTimersByTimeAsync(1000);
    expect(Image.prefetch).toHaveBeenCalledTimes(5);
  });

  it('单张已超过解码预算时仅准备下一张的文件，普通尺寸和未知尺寸不触发', () => {
    vi.useFakeTimers();
    Image.prefetch.mockResolvedValue(true);
    const files = new AndroidComicFiles();
    files.update(pages, 2, { full: false, measuredBytes: 0 });
    files.update(pages, 2, { full: false, measuredBytes: 6_300_000 });
    expect(requests()).toEqual([]);
    files.update(pages, 2, { full: false, measuredBytes: 45_000_000 });
    expect(requests()).toEqual(expected(3));
    files.clear();
    vi.advanceTimersByTime(800);
    expect(requests()).toEqual(expected(3));
  });

  it('进入解码窗口后继续共用文件，回退和跳页只取消已离开范围的请求', async () => {
    const files = new AndroidComicFiles();
    let sequence = 0;
    const pending = Promise.withResolvers<boolean>();
    Image.prefetch.mockImplementation((_url, callback) => {
      callback(++sequence);
      return pending.promise;
    });
    files.update(pages, 0, { full: false });
    expect(Image.prefetch).not.toHaveBeenCalled();
    files.update(pages, 0, { full: false, extended: true });
    files.update(pages, 0, { full: true, extended: true });
    files.update(pages, 1, { full: true });
    files.update(pages, 2, { full: true });
    expect(requests()).toEqual(expected(5, 6, 7, 8));
    expect(Image.abortPrefetch).not.toHaveBeenCalled();
    files.update(pages, 1, { full: false });
    expect(Image.abortPrefetch.mock.calls.flat()).toEqual([4]);
    files.update(pages, 11, { full: true });
    expect(Image.abortPrefetch.mock.calls.flat()).toEqual([4, 1, 2, 3]);
    expect(requests()).toEqual(expected(5, 6, 7, 8, 17));
    files.clear();
    files.clear();
    expect(Image.abortPrefetch.mock.calls.flat()).toEqual([4, 1, 2, 3, 5]);
    pending.resolve(false);
    await pending.promise;
  });

  it('直接打开首屏时只分批补文件，首屏就绪即停止排队', async () => {
    vi.useFakeTimers();
    Image.prefetch.mockResolvedValue(true);
    const files = new AndroidComicFiles();
    files.update(pages, 0, { full: false });
    await vi.advanceTimersByTimeAsync(64);
    expect(requests()).toEqual([]);
    files.update(pages, 0, { full: false });
    await vi.advanceTimersByTimeAsync(1);
    expect(requests()).toEqual(expected(2));
    await vi.advanceTimersByTimeAsync(145);
    expect(requests()).toEqual(expected(2, 3, 4));
    files.update(pages, 0, { full: true });
    await vi.advanceTimersByTimeAsync(500);
    expect(requests()).toEqual(expected(2, 3, 4, 6));
    expect(vi.getTimerCount()).toBe(0);
    files.clear();
  });

  it('首图还在传输时减小并发，切换话或离开时恢复', async () => {
    vi.useFakeTimers();
    Image.prefetch.mockResolvedValue(true);
    const onPacing = vi.fn();
    const files = new AndroidComicFiles(onPacing);
    files.update(pages, 2, { full: false });
    await vi.advanceTimersByTimeAsync(100);
    files.onProgress({ nativeEvent: { loaded: 3, total: 17 } });
    files.onProgress({ nativeEvent: { loaded: 4, total: 17 } });
    await vi.advanceTimersByTimeAsync(550);
    expect(requests()).toEqual(expected(4, 5));
    expect(onPacing.mock.calls).toEqual([[true]]);
    files.update(pages, 2, { full: true });
    expect(requests()).toEqual(expected(4, 5));
    files.clear();
    files.clear();
    expect(onPacing.mock.calls).toEqual([[true], [false]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('只有完整进度时不减速，快速跳页或退后台不会迟到补发', async () => {
    vi.useFakeTimers();
    Image.prefetch.mockResolvedValue(true);
    const onPacing = vi.fn();
    const files = new AndroidComicFiles(onPacing);
    files.update(pages, 0, { full: false });
    files.onProgress({ nativeEvent: { loaded: 0, total: 0 } });
    files.onProgress({ nativeEvent: { loaded: 99, total: 100 } });
    await vi.advanceTimersByTimeAsync(395);
    expect(requests()).toEqual(expected(2, 3, 4, 5, 6));
    expect(onPacing).not.toHaveBeenCalled();
    files.clear();
    for (const action of ['close', 'jump', 'chapter']) {
      files.update(pages, 0, { full: false });
      if (action === 'close') files.clear();
      else if (action === 'chapter') files.update([], 0, { full: false });
      else files.update(pages, 11, { full: false });
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(500);
      files.clear();
    }
    expect(requests()).toEqual(expected(2, 3, 4, 5, 6));
  });

  it('原生预取取消后没有完成回调也能退出等待，不取消第二次请求', async () => {
    const native = Promise.withResolvers<boolean>();
    Image.prefetch.mockImplementationOnce((_url, callback) => {
      callback(7);
      return native.promise;
    });
    const controller = new AbortController();
    const pending = prepareOpeningImage(ordinary, controller.signal);
    controller.abort();
    await expect(pending).resolves.toBe(false);
    expect(Image.abortPrefetch).toHaveBeenCalledExactlyOnceWith(7);
    native.reject(new Error('迟到的失败'));
  });

  it('测量图片后保留同一地址的请求和慢源的开读记录，换话重置', () => {
    vi.useFakeTimers();
    const files = new AndroidComicFiles();
    const pending = Promise.withResolvers<boolean>();
    let id = 0;
    Image.prefetch.mockImplementation((_url, callback) => {
      callback(++id);
      return pending.promise;
    });
    files.update([], 0, { full: false, strip: true });
    files.update(pages, 0, { full: false, extended: true, strip: true });
    const sized = pages.map(page => ({ ...page, width: 700 }));
    files.update(sized, 0, { full: true, strip: true });
    expect(requests()).toEqual(expected(5, 6));
    expect(Image.abortPrefetch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    files.update(sized, 1, { full: true, strip: true });
    expect(requests()).toEqual(expected(5, 6, 7));
    files.update([], 0, { full: false, strip: true });
    expect(Image.abortPrefetch.mock.calls.flat()).toEqual([1, 2, 3]);
    files.update(pages, 0, { full: true, strip: true });
    expect(requests()).toEqual(expected(5, 6, 7, 5));
    files.clear();
    pending.resolve(false);
  });

  it('下一话无法进入解码窗口时连续快翻最多取前四页，切换时接管文件且不重取已挂载的页面', async () => {
    vi.useFakeTimers();
    const files = new AndroidComicFiles();
    let id = 0;
    const pending = Promise.withResolvers<boolean>();
    Image.prefetch.mockImplementation((_url, callback) => {
      callback(++id);
      return pending.promise;
    });
    const current = pages.slice(0, 12);
    const next = pages.slice(12);
    const options = { chapter: 'a', full: false, measuredBytes: 44_800_000, upcoming: { pages: next, mounted: [] } };
    files.update(current, 5, options);
    expect(requests()).not.toContain(next[0]!.src);
    vi.advanceTimersByTime(175);
    files.update(current, 6, options);
    expect(requests()).toContain(next[0]!.src);
    expect(requests()).not.toContain(next[1]!.src);
    vi.advanceTimersByTime(175);
    files.update(current, 7, options);
    const first = requests().indexOf(next[0]!.src) + 1;
    const second = requests().indexOf(next[1]!.src) + 1;
    expect(second).toBeGreaterThan(first);
    expect(requests()).not.toContain(next[2]!.src);
    vi.advanceTimersByTime(175);
    files.update(current, 8, options);
    vi.advanceTimersByTime(175);
    files.update(current, 9, options);
    expect(requests()).toContain(next[2]!.src);
    expect(requests()).toContain(next[3]!.src);
    expect(requests()).not.toContain(next[4]!.src);
    files.update(next, 0, { chapter: 'b', full: false, direct: true });
    expect(Image.abortPrefetch.mock.calls.flat()).not.toContain(first);
    expect(Image.abortPrefetch.mock.calls.flat()).not.toContain(second);
    expect(requests().filter(url => url === next[0]!.src)).toHaveLength(1);
    files.clear();
    expect(Image.abortPrefetch.mock.calls.flat()).toEqual(expect.arrayContaining([first, second]));
    const mounted = { ...options, upcoming: { pages: next, mounted: [0, 1] } };
    files.update(current, 11, mounted);
    expect(requests().filter(url => url === next[0]!.src || url === next[1]!.src)).toHaveLength(2);
    files.clear();
    pending.resolve(true);
    await vi.advanceTimersByTimeAsync(1000);
  });

  it.each([
    { gap: 280, bytes: 44_800_000, step: 1, count: 3 },
    { gap: 350, bytes: 22_400_000, step: 1, count: 3 },
    { gap: 285, bytes: 11_200_000, step: 1, count: 3 },
    { gap: 285, bytes: 9_000_000, step: 1, count: 2 },
    { gap: 351, bytes: 44_800_000, step: 1, count: 2 },
    { gap: 280, bytes: 6_300_000, step: 1, count: 2 },
    { gap: 280, bytes: 44_800_000, step: 3, count: 2 },
  ])('连续单页翻到最后一页，按间隔 $gap 和尺寸 $bytes 补下一话开头，不为跳页扩窗（步长 $step）', ({ gap, bytes, step, count }) => {
    vi.useFakeTimers();
    Image.prefetch.mockResolvedValue(true);
    const files = new AndroidComicFiles();
    const current = pages.slice(0, 12);
    const next = pages.slice(12);
    const upcoming = { pages: next, mounted: [] };
    files.update(current, 11 - step, { full: false, upcoming, measuredBytes: bytes });
    expect(requests()).not.toContain(next[2]!.src);
    vi.advanceTimersByTime(gap);
    files.update(current, 11, { full: false, upcoming });
    // 当前页的实际大小可能晚于手势抵达。重算相同位置应沿用翻页间隔。
    files.update(current, 11, { full: false, upcoming, measuredBytes: bytes });
    const urls = requests().filter(url => next.some(page => page.src === url));
    expect(urls).toEqual(next.slice(0, count).map(page => page.src));
    files.clear();
  });

  it('回看两页再前翻时接管下一话的在途文件，离开话尾才取消', () => {
    vi.useFakeTimers();
    let id = 0;
    Image.prefetch.mockImplementation((_url, callback) => {
      callback(++id);
      return new Promise(() => {});
    });
    const files = new AndroidComicFiles();
    const current = pages.slice(0, 12);
    const next = pages.slice(12);
    const options = { full: false, measuredBytes: 44_800_000, upcoming: { pages: next, mounted: [] } };
    for (const index of [5, 6, 7, 6, 5, 6, 7]) {
      vi.advanceTimersByTime(195);
      files.update(current, index, options);
    }
    const firstTwo = next.slice(0, 2).map(page => page.src);
    expect(requests().filter(url => next.some(page => page.src === url))).toEqual(firstTwo);
    const ids = firstTwo.map(url => requests().indexOf(url) + 1);
    for (const requestId of ids) expect(Image.abortPrefetch).not.toHaveBeenCalledWith(requestId);
    files.update(current, 2, options);
    for (const requestId of ids) expect(Image.abortPrefetch).toHaveBeenCalledWith(requestId);
    files.clear();
  });

  it('跨话预取随远跳取消，慢翻不会提前挤掉本话图片', () => {
    vi.useFakeTimers();
    const files = new AndroidComicFiles();
    let id = 0;
    Image.prefetch.mockImplementation((_url, callback) => {
      callback(++id);
      return new Promise(() => {});
    });
    const current = pages.slice(0, 14);
    const options = { full: false, measuredBytes: 44_800_000, upcoming: { pages: pages.slice(14), mounted: [] } };
    files.update(current, 10, options);
    expect(requests()).toEqual(expected(11));
    vi.advanceTimersByTime(500);
    files.update(current, 11, options);
    expect(requests()).toContain(pages[14]!.src);
    expect(requests()).not.toContain(pages[15]!.src);
    const first = requests().indexOf(pages[14]!.src) + 1;
    files.update(current, 0, { full: false, measuredBytes: 44_800_000 });
    expect(Image.abortPrefetch).toHaveBeenCalledWith(first);
    files.clear();
  });

  it('条漫校正页高短暂回退一页再向前，不重复下载窗口边缘的文件', () => {
    vi.useFakeTimers();
    const files = new AndroidComicFiles();
    const pending = Promise.withResolvers<boolean>();
    let id = 0;
    Image.prefetch.mockImplementation((_url, callback) => {
      callback(++id);
      return pending.promise;
    });
    files.update(pages, 0, { full: true, strip: true });
    vi.advanceTimersByTime(205);
    files.update(pages, 1, { full: true, strip: true });
    files.update(pages, 0, { full: true, strip: true });
    files.update(pages, 1, { full: true, strip: true });
    expect(requests()).toEqual(expected(5, 6, 7));
    expect(Image.abortPrefetch).not.toHaveBeenCalled();
    files.clear();
    expect(Image.abortPrefetch.mock.calls.flat()).toEqual([1, 2, 3]);
    pending.resolve(false);
  });

  it('直接打开时提前发起首图，等到首屏布局后才按传输进度补位', () => {
    vi.useFakeTimers();
    Image.prefetch.mockResolvedValue(true);
    const files = new AndroidComicFiles();
    files.update(pages, 0, { full: false, direct: true });
    vi.advanceTimersByTime(249);
    expect(requests()).toEqual(expected(0));
    vi.advanceTimersByTime(1);
    expect(requests()).toEqual(expected(0, 2));
    vi.advanceTimersByTime(120);
    files.onProgress({ nativeEvent: { loaded: 1, total: 15 } });
    vi.advanceTimersByTime(300);
    expect(requests()).toEqual(expected(0, 2, 3));
    files.clear();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('首图已有传输时让出带宽，跳页立即取消后续批次', () => {
    vi.useFakeTimers();
    Image.prefetch.mockResolvedValue(true);
    const files = new AndroidComicFiles();
    files.update(pages, 5, { full: false, direct: true });
    files.onProgress({ nativeEvent: { loaded: 25, total: 100 } });
    vi.advanceTimersByTime(489);
    expect(requests()).toEqual(expected(5));
    vi.advanceTimersByTime(1);
    expect(requests()).toEqual(expected(5, 7));
    files.update(pages, 0, { full: false, direct: true });
    vi.advanceTimersByTime(1000);
    expect(requests()).toEqual(expected(5, 7));
    files.clear();
  });

  it('双页首屏未加载时让出带宽，大图快翻时补齐三跨文件，已挂载或已准备的图片不重取', async () => {
    vi.useFakeTimers();
    Image.prefetch.mockResolvedValue(true);
    const files = new AndroidComicFiles();
    const first = { full: false, spread: { count: 1, mounted: [0, 1, 2, 3] } };
    files.update(pages, 0, first);
    expect(requests()).toEqual([]);
    const measuredBytes = 11_200_000;
    files.update(pages, 0, { ...first, measuredBytes });
    expect(requests()).toEqual(expected(4));
    await vi.advanceTimersByTimeAsync(240);
    files.update(pages, 1, { full: false, spread: { count: 2, mounted: [2, 1, 3, 4] } });
    expect(requests()).toEqual(expected(4, 5, 6, 7, 8));
    await vi.advanceTimersByTimeAsync(280);
    files.update(pages, 3, { full: false, spread: { count: 2, mounted: [4, 3, 5, 6] } });
    expect(requests()).toEqual(expected(4, 5, 6, 7, 8, 9, 10));
    await vi.advanceTimersByTimeAsync(421);
    files.update(pages, 5, { full: false, measuredBytes, spread: { count: 2, mounted: [6, 5, 7, 8] } });
    expect(requests()).toHaveLength(7);
    files.clear();
  });

  it('从详情打开双页，续读一跨后维持预载，跳页和新的章节不沿用快翻状态', async () => {
    vi.useFakeTimers();
    Image.prefetch.mockResolvedValue(true);
    const files = new AndroidComicFiles();
    const first = { full: true, extended: true, spread: { count: 2, mounted: [3, 2, 4, 5, 6, 7] } };
    files.update(pages, 2, first);
    expect(requests()).toEqual(expected(8, 9));
    await vi.advanceTimersByTimeAsync(850);
    files.update(pages, 4, { full: true, spread: { count: 2, mounted: [5, 4, 6, 7, 8, 9] } });
    expect(requests()).toEqual(expected(8, 9, 10, 11));
    await vi.advanceTimersByTimeAsync(160);
    const jumped = { full: true, spread: { count: 2, mounted: [9, 8, 10, 11, 12, 13] } };
    files.update(pages, 8, jumped);
    files.clear();
    files.update(pages, 10, { full: false, spread: { count: 1, mounted: [10] } });
    expect(requests()).toEqual(expected(8, 9, 10, 11));
    files.clear();
  });

  it('条漫短暂回滑三页后仍接管最远的在途文件，跳到远处则撤销', () => {
    vi.useFakeTimers();
    const files = new AndroidComicFiles();
    let sequence = 0;
    const pending = Promise.withResolvers<boolean>();
    Image.prefetch.mockImplementation((_url, callback) => {
      callback(++sequence);
      return pending.promise;
    });
    files.update(pages, 6, { full: true, strip: true, extended: true });
    files.update(pages, 3, { full: false, strip: true });
    expect(Image.abortPrefetch).not.toHaveBeenCalled();
    files.update(pages, 6, { full: true, strip: true, extended: true });
    expect(requests()).toEqual(expected(11, 12));
    files.update(pages, 0, { full: false, strip: true });
    expect(Image.abortPrefetch.mock.calls.flat()).toEqual([1, 2]);
    files.clear();
    pending.resolve(false);
  });

  it('条漫滚动时先多备一个文件，快速前进时增加一张，停顿后恢复', () => {
    vi.useFakeTimers();
    const files = new AndroidComicFiles();
    Image.prefetch.mockResolvedValue(true);
    files.update(pages, 0, { full: true, strip: true });
    expect(requests()).toEqual(expected(5));
    vi.advanceTimersByTime(600);
    files.update(pages, 1, { full: true, strip: true });
    expect(requests()).toEqual(expected(5, 6));
    vi.advanceTimersByTime(350);
    files.update(pages, 2, { full: true, strip: true });
    expect(requests()).toEqual(expected(5, 6, 7, 8));
    vi.advanceTimersByTime(351);
    files.update(pages, 3, { full: true, strip: true });
    expect(requests()).toEqual(expected(5, 6, 7, 8));
    files.clear();
    files.update(pages, 4, { full: true, strip: true });
    expect(requests()).toEqual(expected(5, 6, 7, 8, 9));
    files.clear();
  });
});
