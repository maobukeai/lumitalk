import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ComicChapterBuffer, advanceComicPage, buildStripRows, comicPageAtOffset, getComicConnection, getStripOffsets,
  planComicWindow, reflowStrip, shouldPrepareComicChapter,
} from '../../src/components/reader/comicBuffer';

type WindowOptions = Parameters<typeof planComicWindow>[0];
function plan(overrides: Partial<WindowOptions> = {}) {
  return planComicWindow({
    chapterKey: 'a', total: 24, displayIndices: [0], strip: false, native: false,
    connection: 'normal', settled: new Map(), ...overrides,
  });
}
const mb = 1024 * 1024;
function complete(count: number, cost = 5 * mb) {
  return new Map(Array.from({ length: count }, (_, i) => ['a:' + i, cost]));
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('漫画连续阅读窗口', () => {
  it('横竖屏往返保留长图内同一行，开头和切话时不自动跳转', () => {
    const vertical = { offsets: [0, 1000, 3000], height: 1000, padding: 50 };
    const wide = { offsets: [0, 1500, 4500], height: 600, padding: 60 };
    const anchor = reflowStrip(vertical, wide, 1200);
    expect(anchor).toEqual({ pageIndex: 1, offset: 2100, withinPage: 600 });
    expect(reflowStrip(wide, vertical, anchor!.offset)?.offset).toBe(1200);
    expect(reflowStrip(vertical, wide, 0)).toBeUndefined();
    expect(reflowStrip(vertical, { ...wide, offsets: [0, 1500] }, 1200)).toBeUndefined();
  });

  it('长条漫在节省内存和倒退时保留精确滚动距离，下一话不占高度', () => {
    const pages = Array.from({ length: 400 }, (_, index) => ({
      index, width: 700, height: index % 2 ? 1000 : 2000,
    }));
    const offsets = getStripOffsets(pages, 350, 820);
    expect(offsets).toHaveLength(401);
    expect(offsets[400]).toBe(300_000);
    const slots = [9, 6, 8].map((index) => ({
      key: 'a:' + index, index, visible: index === 9, upcoming: false,
    }));
    const next = { key: 'b:0', index: 0, visible: false, upcoming: true };
    const rows = buildStripRows([...slots, next], offsets);
    expect(rows.map((row) => 'height' in row ? row.height : row.slot.key))
      .toEqual([4500, 'a:6', 500, 'a:8', 'a:9', 292_500, 'b:0']);
    expect(buildStripRows([], [0])).toEqual([]);
    expect(getStripOffsets([{ index: 0 }], 350, 820)).toEqual([0, 500]);
    expect(getStripOffsets([{ index: 0 }], 0, 820)).toEqual([0, 738]);
  });

  it('条漫滚动在超长章节和布局未完成时都能定位，越界落在首尾', () => {
    const y = Array.from({ length: 1000 }, (_, i) => i * 400);
    const readTop = vi.fn((index: number) => y[index]);
    expect(comicPageAtOffset(readTop, y.length, 239_999)).toBe(599);
    expect(readTop.mock.calls.length).toBeLessThanOrEqual(10);
    expect(comicPageAtOffset(y, y.length, 239_999)).toBe(599);
    expect(comicPageAtOffset(y, y.length, 240_000)).toBe(600);
    expect(comicPageAtOffset(y, 900, 400_000)).toBe(899);
    expect(comicPageAtOffset(y, 900, -1)).toBe(0);
    expect(comicPageAtOffset([], 900, 1)).toBe(0);
    for (let i = 1; i < y.length; i += 2) delete y[i];
    for (const index of [0, 2, 60, 140, 392, 500, 998]) {
      expect(comicPageAtOffset(y, y.length, index * 400 + 401)).toBe(index);
    }
  });

  it('当前图优先，按完成情况补位，长篇也不整章下载', () => {
    expect(plan({ total: 900 }).map((slot) => slot.index)).toEqual([0, 1, 2]);
    expect(plan({ hinted: true }).map((slot) => slot.index)).toEqual([0, 1, 2, 3, 4]);
    expect(plan({ hinted: true, native: true })).toHaveLength(2);
    expect(plan({ hinted: true, connection: 'limited' })).toHaveLength(1);
    expect(plan({ hinted: true, connection: 'limited', settled: complete(1) })).toHaveLength(2);
    expect(plan({ hinted: true, connection: 'paused' })).toHaveLength(1);
    expect(plan({ settled: complete(1, 0) }).map((slot) => slot.index)).toEqual([0, 1, 2, 3]);
    expect(plan({ settled: complete(1) }).map((slot) => slot.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(plan({ settled: complete(24) }).map((slot) => slot.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(plan({ settled: complete(24), native: true }).length).toBe(6);
    expect(plan({ native: true }).length).toBe(2);
    expect(plan({ total: 0 })).toEqual([]);
    expect(plan({ displayIndices: [] })).toEqual([]);
  });

  it('安卓首屏传输拥挤时最多允许三张未完成的图片，并保留已下载的页', () => {
    const slots = (loaded: number, paced: boolean, native = true) =>
      plan({ native, paced, settled: complete(loaded) }).map(({ index }) => index);
    expect(slots(0, true)).toEqual([0, 1]);
    expect(slots(1, true)).toEqual([0, 1, 2, 3]);
    expect(slots(2, true)).toEqual([0, 1, 2, 3, 4]);
    expect(slots(1, false)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(slots(1, true, false)).toEqual(slots(1, false, false));
    expect(plan({ native: true, paced: true, connection: 'limited', settled: complete(1) })).toHaveLength(2);
  });

  it('网页正常连接下根据实测解码尺寸准备六张以内的图片，跳页仍优先加载新位置', () => {
    const jobs = (cost: number, options: Partial<WindowOptions> = {}) => {
      const settled = complete(1, cost);
      return plan({ settled, ...options }).filter((s) => !settled.has(s.key)).map((s) => s.index);
    };
    expect(jobs(1050 * 1500 * 4)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(jobs(12 * mb)).toEqual([1, 2, 3, 4]);
    expect(jobs(30 * mb)).toEqual([1]);
    expect(jobs(62 * mb)).toEqual([]);
    expect(jobs(6 * mb, { displayIndices: [1, 2] })).toEqual([1, 2, 3, 4, 5, 6]);
    expect(jobs(6 * mb, { displayIndices: [14] })).toEqual([14, 15, 16]);
    expect(jobs(6 * mb, { connection: 'limited' })).toEqual([1]);
    expect(jobs(6 * mb, { connection: 'paused' })).toEqual([]);
  });

  it('宽屏双页从封面起提前准备四跨，保留前一跨，大图和省流模式不扩张', () => {
    const pairs = (options: Partial<WindowOptions>) => plan({
      spread: true, settled: complete(9, 1050 * 1500 * 4), ...options,
    }).map((slot) => slot.index);
    expect(pairs({ settled: new Map() })).toEqual([0, 1, 2]);
    expect(pairs({ settled: complete(1, 1050 * 1500 * 4) })).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(pairs({ displayIndices: [4, 3] })).toEqual([4, 3, 5, 6, 7, 8, 9, 10, 11, 12, 2, 1]);
    const retained = pairs({ displayIndices: [5, 6], settled: complete(11, 1050 * 1500 * 4) });
    expect(retained).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 4, 3, 2, 1]);
    expect(pairs({ displayIndices: [5, 6], settled: complete(10, 1050 * 1500 * 4) }))
      .toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 4, 3]);
    expect(pairs({ displayIndices: [3, 4], settled: complete(24, 12 * mb) })).toEqual([3, 4, 5, 6, 7]);
    expect(pairs({ connection: 'limited' })).toEqual([0, 1]);
    expect(pairs({ native: true })).toHaveLength(6);
    expect(pairs({ strip: true })).toHaveLength(7);
  });

  it('移动端首图完成后再按已知图片尺寸增加并发，跳到远处时重新从当前图开始', () => {
    const slots = (cost: number) => plan({ native: true, settled: complete(1, cost) }).map((s) => s.index);
    expect(slots(1050 * 1500 * 4)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(slots(8 * mb)).toEqual([0, 1, 2, 3]);
    expect(slots(12 * mb)).toEqual([0, 1, 2]);
    expect(slots(21 * mb)).toEqual([0, 1]);
    expect(slots(0)).toEqual([0, 1, 2]);
    expect(plan({ native: true, displayIndices: [12], settled: complete(2) }).map((s) => s.index)).toEqual([12, 13]);
  });

  it('前一页的测量可用于接续下载，窗口内的大图和省流模式限制并发', () => {
    const base = { native: true, displayIndices: [1], settled: complete(1, 6 * mb) };
    const inFlight = (opts: Partial<WindowOptions>) =>
      plan({ ...base, ...opts }).filter((s) => !base.settled.has(s.key)).map((s) => s.index);
    expect(inFlight({})).toEqual([1, 2, 3, 4]);
    expect(inFlight({ connection: 'limited' })).toEqual([1]);
    expect(inFlight({ strip: true })).toEqual([1, 2, 3, 4]);
    expect(inFlight({ chapterKey: 'b' })).toEqual([1, 2]);
    const mixed = complete(2, 6 * mb);
    mixed.set('a:0', 11 * mb);
    expect(plan({ ...base, settled: mixed }).filter((s) => !mixed.has(s.key)).map((s) => s.index)).toEqual([2, 3]);
  });

  it('条漫回滑在原有预算内先保留上两张，始终覆盖屏幕下沿', () => {
    const base = { native: true, strip: true, displayIndices: [4, 5], settled: complete(24, 1050 * 1500 * 4) };
    const ids = (opts: Partial<WindowOptions> = {}) =>
      plan({ ...base, reverse: true, ...opts }).map((slot) => slot.index);
    expect(ids({ reverse: false })).toEqual([4, 5, 6, 7, 8, 9]);
    expect(ids()).toEqual([4, 5, 6, 3, 2, 7]);
    expect(ids({ settled: complete(24, 20 * mb) })).toEqual([4, 5, 6]);
    expect(ids({ connection: 'limited' })).toEqual([4, 5, 6]);
    expect(ids({ connection: 'paused' })).toEqual([4, 5]);
    expect(ids({ native: false })).toEqual(ids({ native: false, reverse: false }));
    expect(ids({ displayIndices: [0] })).toEqual([0, 1, 2, 3, 4]);
  });

  it('条漫从屏内实测尺寸估算在途图，补位不会因下一张同尺寸图片就绪而撤回', () => {
    const cost = 1050 * 1500 * 4;
    const strip = (settled: Map<string, number>) =>
      plan({ native: true, strip: true, displayIndices: [0, 1, 2], settled }).map((s) => s.index);
    expect(strip(new Map())).toEqual([0, 1, 2, 3]);
    expect(strip(new Map([['a:1', cost]]))).toEqual([0, 1, 2, 3, 4]);
    for (let count = 2; count <= 6; count++) {
      expect(strip(complete(count, cost))).toEqual([0, 1, 2, 3, 4, 5]);
    }
    expect(strip(complete(1, 20 * mb))).toEqual([0, 1, 2, 3]);
    expect(strip(new Map([['old:1', cost]]))).toEqual([0, 1, 2, 3]);
  });

  it('只有连续向前快翻才沿用已测尺寸，停顿、跳转和退回会重新估计', () => {
    const first = advanceComicPage({ index: 0, at: 0, bytes: 0, rapid: false }, 1, 1000, 6 * mb);
    expect(first.rapid).toBe(false);
    const next = advanceComicPage(first, 2, 1140, 5 * mb);
    expect(next).toMatchObject({ rapid: true, bytes: 6 * mb });
    expect(advanceComicPage(next, 3, 1280)).toMatchObject({ rapid: true, bytes: 6 * mb });
    expect(advanceComicPage(next, 3, 1430)).toMatchObject({ rapid: false, bytes: 0 });
    expect(advanceComicPage(next, 12, 1210)).toMatchObject({ rapid: false, bytes: 0 });
    expect(advanceComicPage(next, 1)).toEqual({ index: 1, rapid: false, bytes: 0, at: 0 });
  });

  it('快翻复用回看位，所有页图在途也保持窗口，慢翻和章尾仍能回看', () => {
    const base = { native: true, displayIndices: [7], rapidBytes: 6 * mb };
    const indices = (opts: Partial<WindowOptions>) => plan({ ...base, ...opts }).map((s) => s.index);
    expect(indices({})).toEqual([7, 8, 9, 10, 11, 12]);
    expect(indices({ settled: complete(24) })).toEqual([7, 8, 9, 10, 11, 12]);
    expect(indices({ settled: complete(24), rapidBytes: 0 })).toEqual([7, 8, 9, 10, 11, 6]);
    expect(indices({ settled: complete(24), total: 12 })).toEqual([7, 8, 9, 10, 11, 6]);
    expect(indices({ rapidBytes: 14 * mb })).toEqual([7, 8]);
    expect(indices({ connection: 'limited' })).toEqual([7]);
    expect(indices({ connection: 'paused' })).toEqual([7]);
    expect(indices({ strip: true })).toEqual([7, 8]);
    expect(indices({ displayIndices: [7, 8] })).toEqual([7, 8]);
  });

  it('双页尊重从右到左的显示顺序，限制超长条漫的内存，保留屏内页', () => {
    const spread = plan({ displayIndices: [4, 3], settled: complete(24) });
    expect(spread.filter((s) => s.visible).map((s) => s.index)).toEqual([4, 3]);
    expect(spread.map((s) => s.index)).toEqual([4, 3, 5, 6, 7, 8, 9, 10, 2, 1]);
    expect(plan({ settled: complete(24, 21 * mb) })).toHaveLength(3);
    expect(plan({ native: true, settled: complete(24, 39 * mb) })).toHaveLength(1);
    expect(plan({ strip: true, settled: complete(24, 70 * mb) }).map((s) => s.visible)).toEqual([true, true]);
  });

  it('超大在线图片在浏览器保留首屏请求，翻进视口时沿用同一节点', () => {
    const large = { canKeepFile: () => true, settled: complete(1, 70 * mb) };
    const initial = plan({ hinted: true });
    const loaded = plan(large);
    expect(loaded.map(s => s.key)).toEqual(initial.map(s => s.key));
    expect(loaded.filter(s => s.fileOnly).map(s => s.index)).toEqual([1, 2, 3, 4]);
    const moved = plan({ ...large, displayIndices: [1], settled: complete(5, 70 * mb) });
    expect(moved[0]).toMatchObject({ key: loaded[1]!.key, visible: true });
    expect(moved[0]!.fileOnly).toBeUndefined();
    expect(moved.map(s => s.index)).toEqual([1, 2, 3, 4, 5, 0]);
    expect(moved.at(-1)).toMatchObject({ index: 0, fileOnly: true });
    expect(plan({ ...large, connection: 'limited' })).toHaveLength(1);
    expect(plan({ ...large, connection: 'paused' })).toHaveLength(1);
    expect(plan({ ...large, native: true })).toHaveLength(1);
    expect(plan({ ...large, canKeepFile: () => false })).toHaveLength(1);
  });

  it('网页单页只为紧邻的大图提前解码，翻页和跨话时可从文件窗口接替', () => {
    const large = { deviceMemory: 4, canKeepFile: () => true, settled: complete(6, 43 * mb) };
    const first = plan(large);
    const next = plan({ ...large, displayIndices: [1] });
    expect(first.filter(s => s.decodeAhead).map(s => s.index)).toEqual([1]);
    expect(first.find(s => s.index === 2)?.fileOnly).toBe(true);
    expect(next.filter(s => s.decodeAhead).map(s => s.index)).toEqual([2]);
    expect(next.find(s => s.index === 2)?.fileOnly).toBeUndefined();
    const ending = plan({
      ...large, total: 1, nextKey: 'b', nextCount: 4,
      settled: new Map([['a:0', 48 * mb], ['b:0', 48 * mb], ['b:1', 44 * mb]]),
    });
    expect(ending.filter(s => s.decodeAhead).map(s => s.key)).toEqual(['b:0']);
    const limited = plan({ ...large, deviceMemory: 2 });
    expect(limited.map(s => s.key)).toEqual(first.slice(0, 5).map(s => s.key));
    expect(first.slice(5)).toEqual([expect.objectContaining({ index: 5, fileOnly: true })]);
  });

  it('网页大图按相邻页的就绪情况和快翻速度填文件位，下一话不超过五页', () => {
    const files = (changes: Partial<WindowOptions> = {}) => plan({
      canKeepFile: () => true, deviceMemory: 4, settled: complete(2, 43 * mb), ...changes,
    }).filter(s => !s.visible);
    expect(files({ settled: complete(1, 43 * mb) })).toHaveLength(4);
    expect(files({ deviceMemory: 2 })).toHaveLength(4);
    expect(files()).toHaveLength(5);
    expect(files({ rapidBytes: 43 * mb })).toHaveLength(6);
    expect(files({ rapidBytes: 43 * mb }).filter(s => s.decodeAhead)).toHaveLength(1);
    expect(files({ rapidBytes: 43 * mb, displayIndices: [1], total: 2, nextKey: 'b', nextCount: 9 })
      .filter(s => s.upcoming).map(s => s.index)).toEqual([0, 1, 2, 3, 4]);
    expect(files({ rapidBytes: 43 * mb, connection: 'limited' })).toHaveLength(1);
    expect(files({ connection: 'paused' })).toEqual([]);
  });

  it('大图额外解码受设备、连接、阅读模式、尺寸和当前页是否就绪限制', () => {
    const changes: Partial<WindowOptions>[] = [
      { deviceMemory: undefined }, { deviceMemory: 2 }, { connection: 'limited' }, { connection: 'paused' },
      { strip: true }, { spread: true }, { native: true }, { canKeepFile: () => false },
      { settled: new Map([['a:1', 43 * mb]]) }, { settled: complete(1, 43 * mb) },
      { settled: complete(3, 30 * mb) }, { settled: new Map([['a:0', 49 * mb], ['a:1', 41 * mb]]) },
      { settled: new Map([['a:0', 44 * mb], ['a:1', 49 * mb]]) },
    ];
    for (const change of changes) {
      const slots = plan({ deviceMemory: 8, canKeepFile: () => true, settled: complete(6, 43 * mb), ...change });
      expect(slots.some(s => s.decodeAhead)).toBe(false);
    }
  });

  it('大图回翻保留刚看完的一跨，未请求、失败、原生或省流不会额外补图', () => {
    const settled = complete(7, 43 * mb);
    const previous = (options: Partial<WindowOptions>) => plan({
      displayIndices: [6, 5], spread: true, settled, canKeepFile: () => true, ...options,
    }).filter(s => s.index < 5);
    expect(previous({}).map(s => [s.index, s.fileOnly])).toEqual([[4, true], [3, true]]);
    expect(previous({ connection: 'limited' })).toEqual([]);
    expect(previous({ native: true })).toEqual([]);
    expect(previous({ canKeepFile: () => false })).toEqual([]);
    settled.set('a:4', 0);
    settled.delete('a:3');
    expect(previous({})).toEqual([]);
  });

  it('网页大图双页按跨页准备文件，不额外解码，不取屏前的远页', () => {
    const options = { canKeepFile: () => true, settled: complete(3, 70 * mb), spread: true };
    const spread = plan({ ...options, displayIndices: [2, 1] });
    expect(spread.filter(s => s.visible).map(s => s.index)).toEqual([2, 1]);
    expect(spread.filter(s => s.fileOnly).map(s => s.index)).toEqual([3, 4, 5, 6, 7, 8, 0]);
  });

  it('大图条漫下沿仍会显示，跨话的文件只提前准备下一话开头', () => {
    const options = { canKeepFile: () => true, settled: complete(24, 70 * mb) };
    const strip = plan({ ...options, strip: true });
    expect(strip.filter(s => s.visible).map(s => s.index)).toEqual([0, 1]);
    expect(strip.filter(s => s.fileOnly).map(s => s.index)).toEqual([2, 3, 4]);
    const end = plan({ ...options, displayIndices: [22], nextKey: 'b', nextCount: 20 });
    expect(end.filter(s => s.fileOnly).map(s => s.key)).toEqual(['a:23', 'b:0', 'b:1', 'b:2', 'a:21', 'a:20']);
  });

  it('网页跨话后仍能连翻，第四页开始只取普通在线文件，双页补齐后续跨页', () => {
    const next = {
      nextCount: 15, nextKey: 'b', displayIndices: [23], canKeepFile: () => true,
      settled: complete(24),
    };
    const pages = plan(next).filter(s => s.upcoming);
    expect(pages.map(p => p.index)).toEqual([0, 1, 2, 3, 4]);
    expect(pages.filter(p => p.fileOnly).map(p => p.index)).toEqual([3, 4]);
    const spread = plan({ ...next, spread: true });
    expect(spread.filter(s => s.fileOnly).map(s => s.index)).toEqual([3, 4, 5, 6]);
    const large = plan({ ...next, strip: true, settled: complete(24, 70 * mb) });
    expect(large.filter(s => s.upcoming && s.fileOnly).map(s => s.key)).toEqual(['b:0', 'b:1', 'b:2', 'b:3']);
    const beforeLast = plan({ ...next, displayIndices: [22] });
    expect(beforeLast.filter(s => s.upcoming).map(p => p.index)).toEqual([0, 1, 2, 3, 4]);
    const medium = plan({ ...next, displayIndices: [22], settled: complete(24, 12 * mb) });
    expect(medium.filter(s => s.upcoming).map(p => p.index)).toEqual([0, 1, 2]);
    expect(plan({ ...next, canKeepFile: () => false }).filter(s => s.upcoming)).toHaveLength(3);
    expect(plan({ ...next, native: true }).filter(s => s.upcoming)).toHaveLength(2);
    expect(plan({ ...next, connection: 'limited' }).some(s => s.upcoming)).toBe(false);
  });

  it('进入下一话前复用同一页图标识，不让新章节挤占当前话首屏', () => {
    const next = { nextCount: 10, nextKey: 'b', settled: complete(24) };
    expect(plan(next).some((slot) => slot.upcoming)).toBe(false);
    const end = plan({ ...next, displayIndices: [23] });
    const nextSlots = end.filter((s) => s.upcoming);
    expect(nextSlots).toHaveLength(3);
    expect(nextSlots[0]?.key).toBe(plan({ chapterKey: 'b' })[0]?.key);
    expect(plan({ ...next, displayIndices: [23], native: true }).filter((s) => s.upcoming)).toHaveLength(2);
    expect(shouldPrepareComicChapter(0, 9, false, 'normal')).toBe(true);
    expect(shouldPrepareComicChapter(0, 10, false, 'normal')).toBe(false);
    expect(shouldPrepareComicChapter(5, 24, true, 'normal')).toBe(false);
    expect(shouldPrepareComicChapter(67, 100, false, 'normal')).toBe(true);
    expect(shouldPrepareComicChapter(23, 24, true, 'limited')).toBe(false);
  });

  it('省流量时最多一页，后台不再预取', () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    const last = { displayIndices: [22], nextKey: 'b', nextCount: 1, settled: complete(24) };
    expect(plan({ ...last, connection: getComicConnection() }).map((s) => s.index)).toEqual([22, 23]);
    vi.stubGlobal('navigator', { connection: { effectiveType: '3g' } });
    expect(getComicConnection()).toBe('limited');
    vi.stubGlobal('document', { hidden: true });
    expect(plan({ ...last, connection: getComicConnection() }).map((s) => s.index)).toEqual([22]);
  });
});

describe('漫画清单接力', () => {
  it('从详情、预载切到阅读时共享在途任务，过期和手动刷新才重新解析', async () => {
    vi.useFakeTimers();
    const cache = new ComicChapterBuffer();
    const pages = [{ index: 0, src: 'one.jpg' }];
    const fetch = vi.fn(async () => pages);
    const prepared = cache.get('c', fetch);
    cache.retain('b', 'c');
    cache.retain('c', 'd');
    expect(cache.get('c', fetch)).toBe(prepared);
    await prepared;
    expect(cache.peek('c')).toBe(pages);
    await cache.get('c', fetch);
    expect(fetch).toHaveBeenCalledTimes(1);
    await cache.get('c', fetch, true);
    vi.advanceTimersByTime(600_001);
    expect(cache.peek('c')).toBeUndefined();
    await cache.get('c', fetch);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('跳读或退出时中止任务，迟到结果无法覆盖重试，缓存不无限增长', async () => {
    const cache = new ComicChapterBuffer();
    let finish!: () => void;
    let signal!: AbortSignal;
    const task = cache.get('a', async (s) => {
      signal = s;
      await new Promise<void>((resolve) => { finish = resolve; });
      return [{ index: 0, src: 'old' }];
    });
    await Promise.resolve();
    cache.retain('z');
    expect(signal.aborted).toBe(true);
    await cache.get('a', async () => [{ index: 0, src: 'new' }]);
    finish();
    await task;
    expect(cache.peek('a')?.[0]?.src).toBe('new');
    for (const key of ['b', 'c', 'd', 'e']) await cache.get(key, async () => [{ index: 0 }]);
    expect(cache.peek('a')).toBeUndefined();
    expect(cache.peek('e')).toBeDefined();
    cache.clear();
    expect(cache.peek('e')).toBeUndefined();
  });

  it('失败和空章节不污染缓存', async () => {
    const cache = new ComicChapterBuffer();
    await expect(cache.get('a', async () => { throw Error('network'); })).rejects.toThrow('network');
    await cache.get('a', async () => []);
    expect(cache.peek('a')).toBeUndefined();
    await cache.get('a', async () => [{ index: 1 }]);
    expect(cache.peek('a')).toEqual([{ index: 1 }]);
  });
});
