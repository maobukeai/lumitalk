import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AndroidDramaPlaylists } from '../../src/components/video/androidDramaPlaylists';
import { canReuseDramaPlayer, NativeDramaQueue, type DramaTarget } from '../../src/components/video/nativeDramaQueue';

class Player {
  status = 'loading';
  videoTrack?: unknown;
  release = vi.fn();
  listeners = new Set<(event: { status: string }) => void>();
  addListener(_event: string, listener: (event: { status: string }) => void) {
    this.listeners.add(listener);
    return { remove: () => this.listeners.delete(listener) };
  }
  change(status: string) {
    this.status = status;
    for (const listener of this.listeners) listener({ status });
  }
}
const targets: DramaTarget[] = ['b', 'c', 'd'].map((url) => ({ url, type: 'hls' }));
const advance = () => vi.advanceTimersByTimeAsync(0);
function fixture() {
  const resolve = vi.fn(async (key: string, _signal: AbortSignal) => key + '.m3u8');
  const create = vi.fn((_target: DramaTarget, _uri: string, _second: boolean, spare?: Player) => spare ?? new Player());
  const owner = {};
  const queue = new NativeDramaQueue(resolve, create);
  queue.take(owner, 'a.m3u8');
  return { queue, owner, create, resolve };
}

describe('原生短剧播放器交接', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('只为在线 HLS、直连视频和已挂载纹理的安卓短剧文件复用播放器', () => {
    expect(canReuseDramaPlayer('hls', 'https://example.org/playlist')).toBe(true);
    expect(canReuseDramaPlayer('progressive', 'https://example.org/video.mp4')).toBe(true);
    expect(canReuseDramaPlayer('progressive', 'file:///cache/episode.mp4')).toBe(false);
    expect(canReuseDramaPlayer('progressive', 'file:///cache/episode.mp4', true)).toBe(true);
    expect(canReuseDramaPlayer('progressive', 'file://remote/episode.mp4', true)).toBe(false);
    expect(canReuseDramaPlayer('progressive', 'content://private/episode', true)).toBe(false);
    expect(canReuseDramaPlayer('progressive', 'custom://content/episode')).toBe(false);
  });

  it.each(['reuse', 'timeout', 'regular', 'rejected'] as const)('安卓短剧接管本地文件后只复用已清空的显示位置 %s', async mode => {
    const { queue, owner, create, resolve } = fixture();
    const active = {};
    const stagedFile = mode !== 'regular';
    const target = (url: string): DramaTarget => ({ type: 'progressive', url, stagedFile });
    const path = (id: string) => 'file:///cache/' + id + '.mp4';
    resolve.mockImplementation(async id => path(id));
    const old = new Player();
    old.change('readyToPlay');
    queue.attach(owner, old);
    queue.update(owner, [target('b')], 'ready');
    await advance();
    const player = create.mock.results[0]!.value as Player;
    player.change('readyToPlay');
    expect(queue.take(active, path('b'), 'c')).toBe(player);
    queue.attach(active, player);
    const cleared = Promise.withResolvers<void>();
    queue.retire(owner, old, () => cleared.promise);
    queue.update(active, [target('c')], 'ready');
    await advance();
    if (mode !== 'regular') expect(create).toHaveBeenCalledTimes(1);
    if (mode === 'timeout') await vi.advanceTimersByTimeAsync(50);
    if (mode === 'rejected') cleared.reject(new Error('没有空闲的解码器'));
    else cleared.resolve();
    await advance();
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1]![1]).toBe(path('c'));
    expect(create.mock.calls[1]![3]).toBe(mode === 'reuse' ? old : undefined);
    expect(queue.previews(active)).toHaveLength(1);
    queue.close(active);
    expect(old.release).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('前台缓冲充足且下一集等待达到 300 毫秒时，第二个 HLS 提前开始，不重复发起', async () => {
    const { queue, owner, create } = fixture();
    queue.attach(owner, new Player());
    queue.update(owner, targets, 'ready');
    await vi.advanceTimersByTimeAsync(299);
    expect(create).toHaveBeenCalledTimes(1);
    queue.update(owner, targets, 'ready');
    await vi.advanceTimersByTimeAsync(1);
    expect(create.mock.calls.map(([, uri, extra]) => [uri, extra]))
      .toEqual([['b.m3u8', false], ['c.m3u8', true]]);
    const first = create.mock.results[0]!.value as Player;
    first.change('readyToPlay');
    await vi.advanceTimersByTimeAsync(350);
    expect(create).toHaveBeenCalledTimes(2);
    queue.close(owner);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['hold', 'stop', 'memory', 'close', 'swipe', 'change'] as const)('放弃等待中的第二个 HLS 请求 %s', async (event) => {
    const { queue, owner, create } = fixture();
    queue.attach(owner, new Player());
    queue.update(owner, targets, 'ready');
    await vi.advanceTimersByTimeAsync(250);
    const next = {};
    if (event === 'hold' || event === 'stop') queue.update(owner, targets, event);
    else if (event === 'memory') queue.reduce();
    else if (event === 'close') queue.close(owner);
    else if (event === 'change') queue.update(owner, targets.slice(0, 1), 'ready');
    else queue.take(next, 'b.m3u8', 'c');
    await vi.advanceTimersByTimeAsync(410);
    expect(create).toHaveBeenCalledTimes(1);
    queue.close(owner);
    queue.close(next);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('第一候播位就绪时立即准备第二个，原样接管并保留下一位，旧组件不能释放', async () => {
    const { queue, owner, create } = fixture();
    queue.update(owner, targets, 'ready');
    queue.update(owner, targets, 'ready');
    await advance();
    expect(create).toHaveBeenCalledTimes(1);
    const first = create.mock.results[0]!.value as Player;
    first.change('readyToPlay');
    await advance();
    const second = create.mock.results[1]!.value as Player;
    second.change('readyToPlay');
    await advance();
    expect(create.mock.calls.map(([, uri, extra]) => [uri, extra]))
      .toEqual([['b.m3u8', false], ['c.m3u8', true]]);
    const next = {};
    expect(queue.take(next, 'b.m3u8', 'c')).toBe(first);
    expect(first.listeners.size).toBe(0);
    queue.close(owner);
    queue.update(owner, [], 'stop');
    queue.update(next, targets.slice(1), 'ready');
    await advance();
    expect(create.mock.calls[2]?.[1]).toBe('d.m3u8');
    expect(second.release).not.toHaveBeenCalled();
    expect(queue.take({}, 'c.m3u8')).toBe(second);
    expect(first.release).not.toHaveBeenCalled();
    expect(create.mock.results[2]!.value.release).toHaveBeenCalledOnce();
  });

  it('连续上滑时允许在途候播与后一个任务重叠，当前集缓冲不足时不发新请求', async () => {
    const { queue, owner, create } = fixture();
    queue.update(owner, targets, 'ready');
    await advance();
    create.mock.results[0]!.value.change('readyToPlay');
    await advance();
    const active = {};
    queue.take(active, 'b.m3u8', 'c');
    queue.update(active, targets.slice(1), 'hold');
    await advance();
    expect(create).toHaveBeenCalledTimes(2);
    queue.update(active, targets.slice(1), 'ready');
    await advance();
    expect(create.mock.calls.map(([, uri]) => uri)).toEqual(['b.m3u8', 'c.m3u8', 'd.m3u8']);
    expect(create.mock.results[1]!.value.status).toBe('loading');
    queue.close(active);
  });

  it.each([
    ['https://test.example/', 500, 3],
    ['https://test.example/', 2500, 2],
    ['file:///cache/', 500, 2],
    ['custom://episode/', 500, 2],
  ] as const)('直连 MP4 仅在快速相邻换集时准备第二个视频 %s %i', async (prefix, elapsed, expected) => {
    const { queue, owner, create, resolve } = fixture();
    resolve.mockImplementation(async (url) => url);
    const direct = targets.map(({ url }) => ({ type: 'progressive' as const, url: prefix + url + '.mp4' }));
    queue.update(owner, direct, 'ready');
    await advance();
    create.mock.results[0]!.value.change('readyToPlay');
    await vi.advanceTimersByTimeAsync(elapsed);
    expect(create).toHaveBeenCalledTimes(1);
    const active = {};
    queue.take(active, direct[0]!.url, direct[1]!.url);
    queue.update(active, direct.slice(1), 'ready');
    await advance();
    create.mock.results[1]!.value.change('readyToPlay');
    await advance();
    expect(create).toHaveBeenCalledTimes(expected);
    queue.close(active);
  });

  it('列表、前台和旧组件只看见自己持有的候播画面', async () => {
    const { queue, owner, create } = fixture();
    const changed = vi.fn();
    const unsubscribe = queue.subscribe(changed);
    const opening = {};
    queue.take(opening, '');
    queue.update(opening, targets.slice(0, 1), 'ready');
    await advance();
    const first = create.mock.results[0]!.value;
    expect(queue.previews(null)).toEqual([first]);
    expect(queue.previews(owner)).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(1);
    first.change('readyToPlay');
    expect(queue.take(owner, 'b.m3u8', 'c')).toBe(first);
    expect(queue.previews(null)).toEqual([]);
    queue.update(owner, targets.slice(1), 'ready');
    await advance();
    const second = create.mock.results[1]!.value;
    second.change('readyToPlay');
    await advance();
    const third = create.mock.results[2]!.value;
    expect(queue.previews(owner)).toEqual([second, third]);
    expect(queue.previews(null)).toEqual([]);
    expect(queue.previews(opening)).toEqual([]);

    const next = {};
    const count = changed.mock.calls.length;
    expect(queue.take(next, 'c.m3u8', 'd')).toBe(second);
    expect(changed).toHaveBeenCalledTimes(count);
    await advance();
    expect(changed).toHaveBeenCalledTimes(count + 1);
    expect(queue.previews(owner)).toEqual([]);
    expect(queue.previews(next)).toEqual([third]);
    queue.close(owner);
    expect(queue.previews(next)).toEqual([third]);
    unsubscribe();
    queue.close(next);
    await advance();
    expect(queue.previews(next)).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(count + 1);
    expect(third.release).toHaveBeenCalledOnce();
    expect(second.release).not.toHaveBeenCalled();
  });

  async function handoff() {
    const state = fixture();
    state.queue.update(state.owner, targets, 'ready');
    await advance();
    const first = state.create.mock.results[0]!.value as Player;
    first.change('readyToPlay');
    await advance();
    state.create.mock.results[1]!.value.change('readyToPlay');
    const next = {};
    const previous = new Player();
    previous.change('readyToPlay');
    state.queue.attach(state.owner, previous);
    expect(state.queue.take(next, 'b.m3u8', 'c')).toBe(first);
    return { ...state, next, previous };
  }

  it('切集后仅用已清空的旧实例准备后续一集，旧组件退出不影响接管', async () => {
    const { queue, owner, create, previous, next } = await handoff();
    const reset = vi.fn(async (p: Player) => p.change('idle'));
    queue.close(owner);
    queue.retire(owner, previous, reset);
    await advance();
    expect(reset).toHaveBeenCalledOnce();
    queue.update(next, targets.slice(1), 'ready');
    await advance();
    expect(create.mock.calls[2]?.[3]).toBe(previous);
    await vi.advanceTimersByTimeAsync(700);
    expect(previous.release).not.toHaveBeenCalled();
    queue.close(next);
    expect(previous.release).toHaveBeenCalledOnce();
    expect(previous.listeners.size).toBe(0);
  });

  it.each(['failure', 'background', 'expired', 'memory', 'closed'])('回收应放弃已失效的空播放器 %s', async (reason) => {
    const { queue, owner, previous, next } = await handoff();
    queue.retire(owner, previous, async () => { if (reason === 'failure') throw new Error('reset'); });
    await advance();
    if (reason === 'background') queue.update(next, [], 'stop');
    if (reason === 'expired') await vi.advanceTimersByTimeAsync(600);
    if (reason === 'memory') queue.reduce();
    if (reason === 'closed') queue.close(next);
    expect(previous.release).toHaveBeenCalledOnce();
    queue.close(next);
    await vi.advanceTimersByTimeAsync(700);
    expect(previous.release).toHaveBeenCalledOnce();
  });

  async function twoSwipes(elapsed = 320) {
    const { queue, next, owner, previous, create } = await handoff();
    queue.retire(owner, previous);
    queue.attach(next, create.mock.results[0]!.value);
    queue.update(next, targets.slice(1), 'ready');
    await advance();
    await vi.advanceTimersByTimeAsync(elapsed);
    const current = {};
    const third = queue.take(current, 'c.m3u8', 'd');
    expect(third).toBe(create.mock.results[1]!.value);
    queue.retire(next, create.mock.results[0]!.value);
    return { queue, current, create, next, following: [targets[2]!, { url: 'e', type: 'hls' as const }] };
  }

  const chain = 'abcdefghij'.split('').map((id) => ({ url: id + '.m3u8', type: 'hls' as const }));

  it.each([
    ['quick', 215, 2, 3],
    ['slow', 755, 1, 2],
    ['memory', 215, 1, 2],
  ] as const)('第二候播还未开始就接管第一位时按滑动速度补位 %s', async (mode, gap, arriving, ready) => {
    const { queue, owner, create } = fixture();
    const previous = new Player();
    previous.change('readyToPlay');
    queue.attach(owner, previous);
    // 当前只拿到紧邻一集的地址，没有更远一集的请求。
    queue.update(owner, targets.slice(0, 1), 'ready');
    await vi.advanceTimersByTimeAsync(gap);
    expect(create).toHaveBeenCalledOnce();
    const next = {};
    const promoted = queue.take(next, 'b.m3u8', 'c');
    expect(promoted).toBe(create.mock.results[0]!.value);
    queue.retire(owner, previous);
    queue.attach(next, promoted!);
    if (mode === 'memory') queue.reduce();
    queue.update(next, targets.slice(1), 'arriving');
    await advance();
    expect(create).toHaveBeenCalledTimes(arriving);
    queue.update(next, targets.slice(1), 'ready');
    await advance();
    expect(create.mock.calls.map(([, uri]) => uri)).toEqual(['b.m3u8', 'c.m3u8', 'd.m3u8'].slice(0, ready));
    queue.close(next);
    expect(vi.getTimerCount()).toBe(0);
  });

  async function emptyStart(warm: boolean, gap = 315) {
    const create = vi.fn(() => new Player());
    const queue = new NativeDramaQueue(async (uri) => uri, create);
    let owner = {};
    let player = new Player();
    queue.take(owner, chain[0]!.url, chain[1]!.url);
    queue.attach(owner, player);
    if (warm) {
      // 前台曾有足够缓冲。模拟下一集仍在加载，暂停后已取消。
      player.change('readyToPlay');
      queue.update(owner, chain.slice(1, 3), 'ready');
      await advance();
      queue.update(owner, chain.slice(1, 3), 'hold');
      await vi.advanceTimersByTimeAsync(370);
      expect(queue.previews(owner)).toEqual([]);
      create.mockClear();
    } else {
      queue.update(owner, chain.slice(1, 3), 'arriving');
    }

    const swipe = async (index: number, state: 'hold' | 'arriving' | 'stop' = 'arriving') => {
      await vi.advanceTimersByTimeAsync(gap);
      const target = {};
      const waiting = queue.take(target, chain[index]!.url, chain[index + 1]!.url);
      queue.retire(owner, player);
      expect(player.release).toHaveBeenCalledOnce();
      owner = target;
      player = waiting ?? new Player();
      queue.attach(owner, player);
      queue.update(owner, chain.slice(index + 1, index + 3), state);
      await advance();
      return { owner, player, waiting };
    };
    const second = await swipe(1);
    expect(second.waiting).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
    return { queue, create, swipe };
  }

  it('已取消的相邻候播连续错过两集时可以恢复预载，前台不交还未接管的旧实例', async () => {
    const { queue, swipe, create } = await emptyStart(true);
    const third = await swipe(2);
    expect(third.waiting).toBeUndefined();
    expect(create).toHaveBeenCalledTimes(1);
    const fourth = await swipe(3);
    expect(fourth.waiting).toBe(create.mock.results[0]!.value);
    expect(create).toHaveBeenCalledTimes(2);
    queue.close(fourth.owner);
  });

  it.each(['hold', 'stop', 'slow', 'memory'] as const)('队列空缺时不为 %s 增加下载', async (reason) => {
    const { queue, swipe, create } = await emptyStart(true, reason === 'slow' ? 850 : 315);
    if (reason === 'memory') queue.reduce();
    const third = await swipe(2, reason === 'hold' || reason === 'stop' ? reason : 'arriving');
    expect(create).not.toHaveBeenCalled();
    queue.close(third.owner);
  });

  it('冷开时迅速跳过两集可短暂准备紧邻的一集，始终无进展时不能不断续期', async () => {
    const { queue, swipe, create } = await emptyStart(false);
    let last = await swipe(2);
    expect(last.waiting).toBeUndefined();
    expect(queue.previews(last.owner)).toHaveLength(1);
    for (let index = 3; index <= 7; index++) last = await swipe(index);
    expect(create).toHaveBeenCalledTimes(4);
    expect(queue.previews(last.owner)).toHaveLength(0);
    queue.close(last.owner);
  });

  it('冷开后停在第三集，缓冲仍然不足就释放该次补位', async () => {
    const { queue, swipe, create } = await emptyStart(false);
    const third = await swipe(2);
    await vi.advanceTimersByTimeAsync(651);
    expect(create.mock.results[0]!.value.release).toHaveBeenCalledOnce();
    expect(queue.previews(third.owner)).toHaveLength(0);
    queue.close(third.owner);
  });

  it('在前台已经拿到视频数据后，连滑可以继续补位直到下次失去进展', async () => {
    const { queue, swipe, create } = await emptyStart(false);
    await swipe(2);
    const fourth = await swipe(3);
    fourth.player.videoTrack = {};
    await swipe(4);
    const sixth = await swipe(5);
    expect(create).toHaveBeenCalledTimes(4);
    expect(queue.previews(sixth.owner)).toHaveLength(1);
    queue.close(sixth.owner);
  });

  async function skipLoadingPair(step = 310) {
    const { queue, owner, create } = fixture();
    const initial = new Player();
    initial.change('readyToPlay');
    queue.attach(owner, initial);
    queue.update(owner, targets, 'ready');
    await vi.advanceTimersByTimeAsync(910);
    expect(create).toHaveBeenCalledTimes(2);
    const second = {};
    const b = queue.take(second, 'b.m3u8', 'c')!;
    queue.attach(second, b);
    queue.retire(owner, initial);
    if (step > 550) await vi.advanceTimersByTimeAsync(step - 550);
    queue.update(second, targets.slice(1), 'arriving');
    await vi.advanceTimersByTimeAsync(Math.min(step, 550));
    const current = {};
    const c = queue.take(current, 'c.m3u8', 'd')!;
    expect(c.status).toBe('loading');
    queue.attach(current, c);
    queue.retire(second, b);
    return { queue, current, create, following: [targets[2]!, { url: 'e', type: 'hls' as const }] };
  }

  it('快速跳过两集仍在加载的 HLS 时只补紧邻的一集，前台恢复后才能准备第二位', async () => {
    const { queue, current, following, create } = await skipLoadingPair();
    queue.update(current, following, 'arriving');
    queue.update(current, following, 'arriving');
    await advance();
    const waiting = create.mock.results[2]!.value as Player;
    expect(queue.previews(current)).toEqual([waiting]);
    expect(create.mock.calls.map(([, url]) => url)).toEqual(['b.m3u8', 'c.m3u8', 'd.m3u8']);
    waiting.change('readyToPlay');
    await vi.advanceTimersByTimeAsync(850);
    expect(create).toHaveBeenCalledTimes(3);
    queue.update(current, following, 'ready');
    await advance();
    expect(create.mock.calls[3]![1]).toBe('e.m3u8');
    queue.close(current);
    expect(waiting.release).toHaveBeenCalledOnce();
  });

  it('连续上滑补位时前台持续没有可用缓冲，停止下载紧邻的一集', async () => {
    const { queue, current, following, create } = await skipLoadingPair();
    queue.update(current, following, 'arriving');
    await vi.advanceTimersByTimeAsync(649);
    expect(queue.previews(current)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(queue.previews(current)).toEqual([]);
    expect(create.mock.results[2]!.value.release).toHaveBeenCalledOnce();
    queue.close(current);
  });

  it.each(['hold', 'stop', 'memory', 'pause', 'file'] as const)('候播队列空缺时不为 %s 恢复下载', async (reason) => {
    const { queue, current, following, create } = await skipLoadingPair(reason === 'pause' ? 710 : 310);
    if (reason === 'memory') queue.reduce();
    const upcoming = reason === 'file'
      ? [{ type: 'progressive' as const, url: 'file:///d.mp4' }] : following;
    queue.update(current, upcoming, reason === 'hold' || reason === 'stop' ? reason : 'arriving');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(create).toHaveBeenCalledTimes(2);
    queue.close(current);
  });

  it('连续接管已在准备的 HLS 时只补一位，首帧短暂迟到也不必重新开队列', async () => {
    const { queue, current, following, create } = await twoSwipes();
    queue.update(current, following, 'arriving');
    queue.update(current, following, 'arriving');
    await advance();
    expect(create.mock.calls.map(([, uri]) => uri)).toEqual(['b.m3u8', 'c.m3u8', 'd.m3u8', 'e.m3u8']);
    const player = create.mock.results[3]!.value;
    await vi.advanceTimersByTimeAsync(400);
    expect(player.release).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(260);
    expect(player.release).toHaveBeenCalledOnce();
    expect(queue.previews(current)).toEqual([]);
    queue.close(current);
  });

  it.each([
    [320, 'hold'], [320, 'stop'], [850, 'arriving'],
  ] as const)('间隔 %i 毫秒，%s 时不抢占前台带宽', async (ms, state) => {
    const { queue, current, following, create } = await twoSwipes(ms);
    queue.update(current, following, state);
    await advance();
    expect(create).toHaveBeenCalledTimes(3);
    queue.close(current);
  });

  it.each([
    ['loading', 7, 'bcdefghijk'],
    ['loadingWithTrack', 8, 'bcdefghijkl'],
    ['readyToPlay', 8, 'bcdefghijkl'],
  ] as const)('最近一集状态为 %s，持续没有加载进展应停止扩展并取消在途任务', async (status, turns, expected) => {
    const { queue, current, create } = await twoSwipes();
    const episodes = 'cdefghijklmn'.split('').map((url) => ({ url, type: 'hls' as const }));
    let owner = current;
    let active = create.mock.results[1]!.value;
    active.change(status === 'loadingWithTrack' ? 'loading' : status);
    if (status === 'loadingWithTrack') active.videoTrack = {};
    for (let i = 0; i <= turns; i++) {
      if (i > 0) {
        await vi.advanceTimersByTimeAsync(520);
        const next = {};
        const player = queue.take(next, episodes[i]!.url + '.m3u8', episodes[i + 1]!.url);
        expect(player).toBeDefined();
        queue.retire(owner, active);
        owner = next;
        active = player!;
      }
      queue.attach(owner, active);
      queue.update(owner, episodes.slice(i + 1, i + 3), 'arriving');
      await advance();
    }
    // 上次前台有加载进展后已有 3640 ms，仍保留紧邻候播，但不再新增。
    expect(create.mock.calls.map(([, uri]) => uri)).toEqual(
      expected.split('').map((name) => name + '.m3u8'),
    );
    await vi.advanceTimersByTimeAsync(651);
    expect(queue.previews(owner)).toEqual([]);
    queue.close(owner);
  });

  it('单次接管时不再扩展，前台加载稍慢也不取消再重下已有的相邻集', async () => {
    const { queue, owner, create, previous, next } = await handoff();
    queue.retire(owner, previous);
    const adjacent = create.mock.results[1]!.value as Player;
    adjacent.change('loading');
    queue.update(next, targets.slice(1), 'arriving');
    await vi.advanceTimersByTimeAsync(410);
    expect(create).toHaveBeenCalledTimes(2);
    queue.update(next, targets.slice(1), 'ready');
    await vi.advanceTimersByTimeAsync(310);
    expect(create.mock.calls.map(([, uri]) => uri)).toEqual(['b.m3u8', 'c.m3u8', 'd.m3u8']);
    expect(adjacent.release).not.toHaveBeenCalled();
    queue.close(next);
  });

  it('快速切换时收到内存告警，保留已有的紧邻候播，取消多余任务', async () => {
    const { queue, current, following, create } = await twoSwipes();
    queue.update(current, following, 'arriving');
    await advance();
    queue.reduce();
    queue.update(current, following, 'ready');
    await advance();
    expect(create.mock.results[3]!.value.release).toHaveBeenCalledOnce();
    expect(queue.previews(current)).toEqual([create.mock.results[2]!.value]);
    expect(create).toHaveBeenCalledTimes(4);
    queue.close(current);
  });

  it('未加载完的前台播放器也要等到原生层清空才可再用', async () => {
    const { queue, owner, previous, next, create } = await handoff();
    previous.change('loading');
    const clearing = Promise.withResolvers<void>();
    queue.retire(owner, previous, () => clearing.promise);
    queue.update(next, targets.slice(1), 'ready');
    await advance();
    expect(create).toHaveBeenCalledTimes(2);
    previous.change('idle');
    clearing.resolve();
    await advance();
    expect(create.mock.calls[2]?.[3]).toBe(previous);
    queue.close(next);
    expect(previous.release).toHaveBeenCalledOnce();
  });

  it('退场、清空和再次候播共用同一视图，关闭播放后解除绑定', async () => {
    const { queue, owner, create, previous, next } = await handoff();
    expect(queue.previews(next)).toContain(previous);
    expect(queue.isRetiring(previous)).toBe(true);
    queue.update(next, targets.slice(1), 'ready');
    await advance();
    expect(create).toHaveBeenCalledTimes(2);
    queue.retire(owner, previous, async (p) => p.change('idle'));
    expect(queue.isRetiring(previous)).toBe(true);
    await advance();
    expect(create).toHaveBeenCalledTimes(3);
    expect(queue.isRetiring(previous)).toBe(false);
    expect(create.mock.calls[2]?.[3]).toBe(previous);
    expect(queue.previews(next)).toEqual([create.mock.results[1]!.value, previous]);
    queue.close(next);
    expect(queue.previews(next)).toEqual([]);
    expect(previous.release).toHaveBeenCalledOnce();
  });

  it('短暂等待清空时退出，不应再次分配候播资源', async () => {
    const { queue, owner, create, previous, next } = await handoff();
    queue.update(next, targets.slice(1), 'ready');
    await advance();
    queue.retire(owner, previous, async () => {});
    queue.close(next);
    await vi.advanceTimersByTimeAsync(800);
    expect(create).toHaveBeenCalledTimes(2);
    expect(previous.release).toHaveBeenCalledOnce();
  });

  it('清空超时另起新播放器，不把上集内容交回新目标', async () => {
    const { queue, owner, create, previous, next } = await handoff();
    const clearing = Promise.withResolvers<void>();
    queue.retire(owner, previous, () => clearing.promise);
    queue.update(next, targets.slice(1), 'ready');
    await vi.advanceTimersByTimeAsync(46);
    expect(create).toHaveBeenCalledTimes(3);
    expect(create.mock.calls[2]?.[3]).toBeUndefined();
    expect(queue.previews(next)).not.toContain(previous);
    expect(previous.release).not.toHaveBeenCalled();
    clearing.resolve();
    await advance();
    expect(previous.release).toHaveBeenCalledOnce();
    queue.close(next);
  });

  it('只有相邻集交接成功才清空并回收原播放器', async () => {
    const { queue, owner } = fixture();
    const old = new Player();
    old.change('readyToPlay');
    const reset = vi.fn(async () => {});
    queue.take({}, 'different.m3u8', 'c');
    queue.retire(owner, old, reset);
    await advance();
    expect(reset).not.toHaveBeenCalled();
    expect(old.release).toHaveBeenCalledOnce();
  });

  it('晚到的地址不能抢占播放器，离开页面后同时取消在途请求', async () => {
    const { queue, owner, create, resolve } = fixture();
    const pending = Promise.withResolvers<string>();
    resolve.mockReturnValueOnce(pending.promise);
    queue.update(owner, targets, 'ready');
    queue.update(owner, targets.slice(1), 'ready');
    expect(resolve.mock.calls[0]?.[1].aborted).toBe(true);
    pending.resolve('b.m3u8');
    await advance();
    expect(create.mock.calls.map(([, uri]) => uri)).toEqual(['c.m3u8']);
    queue.close(owner);
    expect(resolve.mock.calls[1]?.[1].aborted).toBe(true);
    expect(create.mock.results[0]!.value.release).toHaveBeenCalledOnce();
  });

  it('短暂停顿保留下一集，持续卡顿只取消未完成的候播，后台全部释放', async () => {
    const { queue, owner, create } = fixture();
    queue.update(owner, targets, 'ready');
    await advance();
    const first = create.mock.results[0]!.value as Player;
    first.change('readyToPlay');
    await advance();
    const extra = create.mock.results[1]!.value as Player;
    queue.update(owner, targets, 'hold');
    await vi.advanceTimersByTimeAsync(250);
    expect(extra.release).not.toHaveBeenCalled();
    queue.update(owner, targets, 'ready');
    await vi.advanceTimersByTimeAsync(400);
    expect(extra.release).not.toHaveBeenCalled();
    queue.update(owner, targets, 'hold');
    await vi.advanceTimersByTimeAsync(360);
    expect(extra.release).toHaveBeenCalledOnce();
    expect(first.release).not.toHaveBeenCalled();
    queue.update(owner, targets, 'stop');
    expect(first.release).toHaveBeenCalledOnce();
    expect(first.listeners.size).toBe(0);
  });

  it.each(['error', 'memory'])('资源不足时保留紧邻集，暂停额外候播 %s', async (reason) => {
    const { queue, owner, create } = fixture();
    queue.update(owner, targets, 'ready');
    await advance();
    const first = create.mock.results[0]!.value as Player;
    first.change('readyToPlay');
    await advance();
    const extra = create.mock.results[1]!.value as Player;
    if (reason === 'error') extra.change('error');
    else queue.reduce();
    expect(extra.release).toHaveBeenCalledOnce();
    const next = {};
    expect(queue.take(next, 'b.m3u8', 'c')).toBe(first);
    queue.update(next, targets.slice(1), 'ready');
    await advance();
    create.mock.results[2]!.value.change('readyToPlay');
    await advance();
    expect(create.mock.calls.map(([, uri]) => uri)).toEqual(['b.m3u8', 'c.m3u8', 'c.m3u8']);
    queue.close(next);
  });

  it('切到无关剧集、失败或地址与当前重复时，不复用错误内容', async () => {
    const { queue, owner, create, resolve } = fixture();
    resolve.mockResolvedValueOnce('a.m3u8');
    queue.update(owner, targets, 'ready');
    await advance();
    expect(create).not.toHaveBeenCalled();
    queue.update(owner, targets, 'ready');
    await advance();
    const player = create.mock.results[0]!.value as Player;
    player.change('error');
    expect(queue.take({}, 'b.m3u8')).toBeUndefined();
    expect(player.release).toHaveBeenCalledOnce();
  });
});

describe('安卓短剧清单和候播位联动', () => {
  const url = (n: number) => 'https://cdn.example.com/' + n + '/index.m3u8';
  const playlist = '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\n0.ts\n#EXT-X-ENDLIST\n';
  const episodes = [2, 3, 4, 5].map(n => ({ url: url(n), type: 'hls' as const }));
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function prepared(request: (uri: string, signal: AbortSignal) => Promise<string>) {
    const playlists = new AndroidDramaPlaylists(request);
    const open = vi.fn((_target: DramaTarget, _uri: string) => new Player());
    const queue = new NativeDramaQueue<Player>(
      async key => key,
      (target, uri) => open(target, playlists.take(target.url, uri) ?? uri),
      playlists,
    );
    const owner = {};
    queue.take(owner, url(1));
    queue.attach(owner, new Player());
    return { queue, owner, open, playlists };
  }

  it('停留列表只取邻集清单，选中首卡后立即使用，交接时沿用相邻候播', async () => {
    const request = vi.fn(async (_uri: string) => playlist);
    const { queue, owner, open, playlists } = prepared(request);
    queue.close(owner);
    queue.take(owner, '');
    queue.update(owner, [{ url: url(1), type: 'hls' }], 'ready');
    playlists.opening(url(1), episodes.map(ep => ep.url));
    queue.selectNext(owner, episodes[0]!);
    await advance();
    expect(open).toHaveBeenCalledOnce();
    expect(queue.previews(null)).toHaveLength(1);
    queue.selectNext({}, episodes[0]!);
    queue.selectNext(owner, { ...episodes[0]!, type: 'progressive' });
    await advance();
    expect(open).toHaveBeenCalledOnce();
    queue.selectNext(owner, episodes[0]!);
    queue.selectNext(owner, episodes[0]!);
    await advance();
    expect(open).toHaveBeenCalledTimes(2);
    expect(open.mock.calls[1]![1]).toMatch(/^data:/);
    const [first, next] = queue.previews(null);
    const viewer = {};
    expect(queue.take(viewer, url(1), url(2))).toBe(first);
    queue.close(owner);
    queue.attach(viewer, first!);
    queue.update(viewer, episodes, 'arriving');
    await advance();
    expect(request.mock.calls.map(([uri]) => uri)).toEqual([url(2), url(3), url(4), url(5)]);
    expect(queue.previews(viewer)).toEqual([next]);
    queue.update(viewer, episodes, 'ready');
    await advance();
    expect(open).toHaveBeenCalledTimes(3);
    expect(open.mock.calls[2]![1]).toMatch(/^data:/);
    expect(queue.previews(viewer)[0]).toBe(next);
    queue.close(viewer);
    expect(next?.release).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['stale', 'memory', 'close', 'cancel', 'other'] as const)('选中首卡遇到 %s 时取消或跳过额外候播', async reason => {
    const { queue, owner, open, playlists } = prepared(async () => playlist);
    queue.close(owner);
    queue.take(owner, '');
    queue.update(owner, [{ url: url(1), type: 'hls' }], 'ready');
    playlists.opening(url(1), episodes.map(ep => ep.url));
    await advance();
    if (reason === 'stale') await vi.advanceTimersByTimeAsync(8001);
    if (reason === 'memory') queue.reduce();
    if (reason === 'close') queue.close(owner);
    queue.selectNext(owner, episodes[0]!);
    if (reason === 'cancel') queue.reduce();
    if (reason === 'other') queue.take(owner, url(5), url(6));
    await advance();
    expect(open).toHaveBeenCalledOnce();
    queue.close(owner);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('冷开期间只取清单，前台稳定后再准备相邻集', async () => {
    const request = vi.fn(async (_uri: string) => playlist);
    const { queue, owner, open } = prepared(request);
    queue.update(owner, episodes, 'arriving');
    await advance();
    expect(request.mock.calls.map(([uri]) => uri)).toEqual([url(2)]);
    expect(open).not.toHaveBeenCalled();
    expect(queue.hasOpening(owner)).toBe(true);
    expect(queue.hasOpening({})).toBe(false);
    queue.update(owner, episodes, 'hold');
    await advance();
    expect(open).not.toHaveBeenCalled();
    queue.update(owner, episodes, 'ready');
    await advance();
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![1]).toMatch(/^data:application\/vnd\.apple\.mpegurl/);
    (open.mock.results[0]!.value as Player).change('readyToPlay');
    await advance();
    expect(open).toHaveBeenCalledTimes(2);
    expect(queue.previews(owner)).toHaveLength(2);
    queue.close(owner);
    expect(queue.hasOpening(owner)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('未出首帧就切集时只接管已完成的清单，后续滑动只补清单', async () => {
    const request = vi.fn(async (_uri: string) => playlist);
    const { queue, owner, open } = prepared(request);
    queue.update(owner, episodes, 'arriving');
    await advance();
    const viewer = {};
    const current = queue.take(viewer, url(2), url(3), true);
    expect(current).toBe(open.mock.results[0]?.value);
    expect(open).toHaveBeenCalledExactlyOnceWith(episodes[0], expect.stringMatching(/^data:application\/vnd\.apple\.mpegurl/));
    // 首份清单交给前台时，预读队列会自动推进到第 3 集。
    expect(request.mock.calls.map(([uri]) => uri)).toEqual([url(2), url(3)]);
    queue.attach(viewer, current!);
    queue.update(viewer, episodes.slice(1), 'arriving');
    await advance();
    expect(request.mock.calls.map(([uri]) => uri)).toEqual([url(2), url(3), url(5)]);
    expect(open).toHaveBeenCalledOnce();
    queue.close(viewer);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['not-ready', 'different', 'skip', 'memory', 'late'] as const)(
    '未启动候播时遇到 %s 不等待或误用邻集清单',
    async (reason) => {
      const response = Promise.withResolvers<string>();
      const request = vi.fn(async (_uri: string, _signal: AbortSignal) => response.promise);
      const { queue, owner, open } = prepared(request);
      queue.update(owner, episodes, 'arriving');
      if (reason !== 'not-ready') response.resolve(playlist);
      await advance();
      if (reason === 'memory') queue.reduce();
      if (reason === 'late') await vi.advanceTimersByTimeAsync(8001);
      const viewer = {};
      const target = reason === 'different' ? url(4) : url(2);
      expect(queue.take(viewer, target, url(3), reason !== 'skip')).toBeUndefined();
      queue.close(viewer);
      expect(request.mock.calls[0]?.[1].aborted).toBe(true);
      response.resolve(playlist);
      await advance();
      expect(open).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('系统拒绝使用预读清单时，前台仍能按原地址正常创建', async () => {
    const { queue, owner, open } = prepared(async () => playlist);
    queue.update(owner, episodes, 'arriving');
    await advance();
    open.mockImplementationOnce(() => { throw new Error('unsupported source'); });
    const viewer = {};
    expect(queue.take(viewer, url(2), url(3), true)).toBeUndefined();
    expect(open).toHaveBeenCalledOnce();
    queue.close(viewer);
  });

  it('第二位等候清单时切集或退出，不能再创建已跳过的播放器', async () => {
    const delayed = Promise.withResolvers<string>();
    const request = vi.fn(async (uri: string, _signal: AbortSignal) => uri === url(2) ? playlist : delayed.promise);
    const { queue, owner, open, playlists } = prepared(request);
    playlists.opening(url(1), episodes.map(ep => ep.url));
    await advance();
    queue.update(owner, episodes, 'ready');
    await advance();
    expect(open).toHaveBeenCalledTimes(1);
    const viewer = {};
    expect(queue.take(viewer, url(3), url(4))).toBeUndefined();
    queue.update(viewer, [], 'stop');
    expect(queue.hasOpening(owner)).toBe(false);
    expect(request.mock.calls[1]![1].aborted).toBe(true);
    delayed.resolve(playlist);
    await advance();
    expect(open).toHaveBeenCalledTimes(1);
    expect(queue.previews(viewer)).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['memory', 'stop', 'close'])('只读清单时遇到 %s 也立即取消', async reason => {
    const pending = Promise.withResolvers<string>();
    const request = vi.fn(async (_uri: string, _signal: AbortSignal) => pending.promise);
    const { queue, owner, open } = prepared(request);
    queue.update(owner, episodes, 'arriving');
    expect(request).toHaveBeenCalledTimes(1);
    if (reason === 'memory') queue.reduce();
    else if (reason === 'stop') queue.update(owner, [], 'stop');
    else queue.close(owner);
    expect(request.mock.calls[0]![1].aborted).toBe(true);
    pending.resolve(playlist);
    await advance();
    expect(queue.hasOpening(owner)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
