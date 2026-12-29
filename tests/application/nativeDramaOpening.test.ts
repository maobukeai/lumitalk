import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AndroidDramaPlaylists } from '../../src/components/video/androidDramaPlaylists';
import {
  createPlaybackPlayer, dramaSourceBinding, dramaSessionArtwork, nativeDramaQueue, scheduleDramaOpening,
  warmVideoSelection, takeNativeDrama, releasePlaybackPlayer,
} from '../../src/components/video/dramaOpening';

const appState = vi.hoisted(() => {
  const listeners = new Set<(name: string) => void>();
  const pressure = new Set<(name: string) => void>();
  return { currentState: 'active', listeners, pressure,
    addEventListener(name: string, listener: (state: string) => void) {
      const set = name === 'memoryWarning' ? pressure : listeners;
      set.add(listener);
      return { remove: () => set.delete(listener) };
    },
  };
});
vi.mock('react-native', () => ({ AppState: appState, Platform: { OS: 'android' } }));

const video = {
  id: 'a', title: '剧名',
  lines: [{ id: 'main', episodes: [1, 2].map((i) => ({
    id: String(i), title: '第' + i + '集', url: 'https://test.example/' + i + '.m3u8',
  })) }],
};
const owner = {};

describe('安卓影视与短剧的本地片源', () => {
  const source = { uri: 'file:///cache/first.mp4' };
  function playerFactory() {
    const replace = vi.fn();
    const player = { replace } as unknown as import('expo-video').VideoPlayer;
    const create = vi.fn((_source: import('expo-video').VideoSource) => player);
    return { player, create, replace };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => setTimeout(() => run(0), 16));
    vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('布局前不启动本地解码，连续布局不重复加载，交给前台后也不重置片源', () => {
    const { player, create, replace } = playerFactory();
    expect(createPlaybackPlayer(create, source, true)).toBe(player);
    expect(create).toHaveBeenCalledWith(null);
    const binding = dramaSourceBinding(player)!;
    vi.advanceTimersByTime(500);
    binding.onLayout();
    vi.advanceTimersByTime(16);
    expect(replace).not.toHaveBeenCalled();
    binding.onLayout();
    vi.advanceTimersByTime(16);
    expect(replace).toHaveBeenCalledWith(source, true);
    binding.onLayout();
    vi.advanceTimersByTime(500);
    expect(replace).toHaveBeenCalledOnce();
    expect(dramaSourceBinding(player)).toBeUndefined();
  });

  it('离开时撤销待执行的工作，重新挂到前台可以接管同一片源', () => {
    const { player, create, replace } = playerFactory();
    createPlaybackPlayer(create, source, true);
    const preview = dramaSourceBinding(player)!;
    preview.onLayout();
    vi.advanceTimersByTime(16);
    preview.dispose();
    vi.advanceTimersByTime(50);
    expect(replace).not.toHaveBeenCalled();
    dramaSourceBinding(player)!.onLayout();
    vi.advanceTimersByTime(32);
    expect(replace).toHaveBeenCalledOnce();
  });

  it('原生视图缺少布局回调时限时装入，卸载后的过期布局不会启动播放', () => {
    const { player, create, replace } = playerFactory();
    createPlaybackPlayer(create, source, true);
    const binding = dramaSourceBinding(player)!;
    binding.mount();
    binding.dispose();
    binding.onLayout();
    vi.advanceTimersByTime(600);
    expect(replace).not.toHaveBeenCalled();
    binding.mount();
    vi.advanceTimersByTime(480);
    expect(replace).toHaveBeenCalledWith(source, true);
    binding.onLayout();
    vi.advanceTimersByTime(500);
    expect(replace).toHaveBeenCalledOnce();
    binding.dispose();
  });

  it.each([false, true])('候播先于视图释放，跳过残留的布局和超时回调（已布局 %s）', laidOut => {
    const { player, create, replace } = playerFactory();
    player.release = vi.fn();
    createPlaybackPlayer(create, source, true);
    const failed = vi.fn();
    const binding = dramaSourceBinding(player, failed)!;
    binding.mount();
    if (laidOut) binding.onLayout();
    vi.advanceTimersByTime(17);
    releasePlaybackPlayer(player);
    binding.onLayout();
    vi.advanceTimersByTime(600);
    expect(dramaSourceBinding(player)).toBeUndefined();
    expect(player.release).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
    expect(failed).not.toHaveBeenCalled();
    binding.dispose();
  });

  it('同步装入失败告知当前集，不会再被超时回调触发', () => {
    const { player, create, replace } = playerFactory();
    createPlaybackPlayer(create, source, true);
    replace.mockImplementation(() => { throw new Error('unavailable'); });
    const error = vi.fn();
    const binding = dramaSourceBinding(player, error)!;
    binding.mount();
    binding.onLayout();
    vi.advanceTimersByTime(800);
    expect(error).toHaveBeenCalledOnce();
    expect(replace).toHaveBeenCalledOnce();
    binding.dispose();
  });

  it.each([
    'file:///downloads/video.mp4', 'file:///downloads/index.m3u8', 'content://media/video/12',
    'asset:///video.mp4', 'android.resource://local/raw/video',
  ])('影视前台播放 %s 时，先挂载视图，再一次性装入带元数据的片源', (uri) => {
    const { create, player, replace } = playerFactory();
    const movie = { uri, metadata: { title: '第 12 集' } };
    expect(createPlaybackPlayer(create, movie)).toBe(player);
    expect(create).toHaveBeenCalledWith(null);
    const binding = dramaSourceBinding(player)!;
    binding.mount();
    vi.advanceTimersByTime(120);
    expect(replace).not.toHaveBeenCalled();
    binding.onLayout();
    vi.advanceTimersByTime(32);
    expect(replace).toHaveBeenCalledWith(movie, true);
    binding.onLayout();
    vi.advanceTimersByTime(1000);
    expect(replace).toHaveBeenCalledOnce();
    binding.dispose();
  });

  it('无视图的候播和网络片源不等待布局', () => {
    const { create, player } = playerFactory();
    const stream = { uri: 'https://fixture.example/first.m3u8' };
    createPlaybackPlayer(create, source, false);
    createPlaybackPlayer(create, stream, true);
    createPlaybackPlayer(create, stream);
    expect(create.mock.calls).toEqual([[source], [stream], [stream]]);
    expect(dramaSourceBinding(player)).toBeUndefined();
  });
});

describe('原生短剧首卡预览与点击交接', () => {
  beforeEach(() => {
    appState.currentState = 'active';
    vi.useFakeTimers();
    vi.spyOn(nativeDramaQueue, 'update').mockImplementation(() => {});
    vi.spyOn(nativeDramaQueue, 'close');
  });

  afterEach(() => {
    for (const callback of appState.listeners) callback('background');
    nativeDramaQueue.close(owner);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('安卓短剧系统媒体信息不重复请求远程封面，仍可使用本地封面', () => {
    expect(dramaSessionArtwork('https://image.example/series.jpg')).toBeUndefined();
    expect(dramaSessionArtwork('HTTP://image.example/series.jpg')).toBeUndefined();
    expect(dramaSessionArtwork('file:///cache/cover.jpg')).toBe('file:///cache/cover.jpg');
    expect(dramaSessionArtwork(null)).toBeUndefined();
  });

  it('停留才准备，焦点离开不会迟到启动，直播、省流量和有进度时不启动片头', () => {
    const cancel = scheduleDramaOpening(video);
    vi.advanceTimersByTime(270);
    cancel?.();
    scheduleDramaOpening({ ...video, isLive: true });
    scheduleDramaOpening(video, { positionSec: 30 });
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    scheduleDramaOpening(video);
    vi.advanceTimersByTime(1000);
    expect(nativeDramaQueue.update).not.toHaveBeenCalled();
    expect(appState.listeners.size).toBe(0);
  });

  it.each([45, 500])('停留 %i 毫秒按首卡，立即准备且只创建一个播放器', delay => {
    const cancel = scheduleDramaOpening(video);
    vi.advanceTimersByTime(delay);
    scheduleDramaOpening(video, null, 'press')?.();
    expect(nativeDramaQueue.update).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(400);
    expect(nativeDramaQueue.update).toHaveBeenCalledOnce();
    expect(nativeDramaQueue.close).not.toHaveBeenCalled();
    cancel?.();
    expect(nativeDramaQueue.close).toHaveBeenCalledOnce();
    expect(appState.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('点击立即准备正确集，旧卡片卸载不取消，交接后拆除计时器和监听', () => {
    const cancel = scheduleDramaOpening(video, { episodeIndex: 1 });
    warmVideoSelection(video, { episodeIndex: 1 });
    expect(nativeDramaQueue.update).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({ url: 'https://test.example/2.m3u8', title: '剧名 第2集' }),
    ], 'ready');
    cancel?.();
    vi.advanceTimersByTime(400);
    expect(nativeDramaQueue.close).not.toHaveBeenCalled();
    takeNativeDrama(owner, 'https://test.example/2.m3u8');
    expect(appState.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([true, false])('首卡只有确认点击后才交给队列决定是否启动邻集，省流量 %s', limited => {
    const hls = { ...video, lines: [{ id: 'main', episodes: video.lines[0]!.episodes.map(ep => ({
      ...ep, contentType: 'hls' as const,
    })) }] };
    const opening = vi.spyOn(AndroidDramaPlaylists.prototype, 'opening').mockImplementation(() => {});
    const select = vi.spyOn(nativeDramaQueue, 'selectNext').mockImplementation(() => {});
    vi.spyOn(nativeDramaQueue, 'previews').mockReturnValue([{ status: 'loading' }] as ReturnType<typeof nativeDramaQueue.previews>);
    scheduleDramaOpening(hls);
    vi.advanceTimersByTime(670);
    expect(opening).toHaveBeenCalledOnce();
    scheduleDramaOpening(hls, null, 'press');
    expect(select).not.toHaveBeenCalled();
    if (limited) vi.stubGlobal('navigator', { connection: { saveData: true } });
    warmVideoSelection(hls);
    if (limited) expect(select).not.toHaveBeenCalled();
    else expect(select).toHaveBeenCalledExactlyOnceWith(expect.anything(),
      expect.objectContaining({ url: 'https://test.example/2.m3u8', type: 'hls', title: '剧名 第2集' }));
  });

  it('内存告警时立即释放列表预览，退出后不残留监听', () => {
    scheduleDramaOpening(video);
    vi.advanceTimersByTime(330);
    expect(appState.pressure.size).toBe(1);
    for (const notify of appState.pressure) notify('memoryWarning');
    expect(nativeDramaQueue.close).toHaveBeenCalledOnce();
    expect(appState.listeners.size).toBe(0);
    expect(appState.pressure.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('切到其他卡片、后台或长时间没有观看都会清理候播', () => {
    scheduleDramaOpening(video);
    vi.advanceTimersByTime(330);
    expect(nativeDramaQueue.update).toHaveBeenCalledTimes(1);
    warmVideoSelection(video, { episodeIndex: 1 });
    expect(appState.listeners.size).toBe(0);
    scheduleDramaOpening(video, null, 'press');
    for (const callback of appState.listeners) callback('background');
    expect(appState.listeners.size).toBe(0);
    scheduleDramaOpening(video);
    vi.advanceTimersByTime(31_000);
    expect(appState.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
