import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enhancePlayback } from '../../src/components/video/videoDetailRenderer.web';

function fixture(anime = false) {
  const canvas = Object.assign(new EventTarget(), {
    style: { visibility: '' }, dataset: { videoDetail: '' }, setAttribute: vi.fn(), remove: vi.fn(),
  });
  const draw = vi.fn((_video: unknown, _width: number, _height: number, neural: boolean) =>
    neural ? 'anime4k' as const : 'cubic' as const);
  const create = () => ({ canvas: canvas as unknown as HTMLCanvasElement, lost: () => true, draw });
  let callback: VideoFrameRequestCallback | undefined;
  let dropped = 0, frames = 0;
  const video = Object.assign(new EventTarget(), {
    clientWidth: 1280, clientHeight: 720, videoWidth: 640, videoHeight: 360,
    readyState: 4, currentTime: 1, playbackRate: 1, paused: false, seeking: false,
    isConnected: true, currentSrc: 'https://local.test/v.mp4', after: vi.fn(),
    pause: vi.fn(), play: vi.fn(),
    requestVideoFrameCallback: (fn: VideoFrameRequestCallback) => { callback = fn; return 1; },
    cancelVideoFrameCallback: () => { callback = undefined; },
    getVideoPlaybackQuality: () => ({ droppedVideoFrames: dropped }),
  });
  const status = vi.fn();
  const stop = enhancePlayback(video as unknown as HTMLVideoElement, 'contain', anime, status, create);
  function render() {
    const fn = callback;
    callback = undefined;
    if (!fn) throw Error('Renderer is not scheduled');
    video.currentTime += 1 / 24;
    fn(performance.now(), { presentedFrames: ++frames } as VideoFrameCallbackMetadata);
  }
  function overload() {
    dropped += 4;
    for (let i = 0; i < 20; i++) render();
    expect(canvas.style.visibility).toBe('hidden');
    expect(status).toHaveBeenLastCalledWith(expect.stringContaining('自动重试'));
  }
  return { video, stop, render, overload, canvas, draw, callback: () => callback };
}

describe('桌面视频增强恢复', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('location', { origin: 'https://local.test' });
    vi.stubGlobal('document', Object.assign(new EventTarget(), {
      baseURI: 'https://local.test/', createElement: vi.fn(), hidden: false,
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('动画过载后本集自动改用轻量增强，持续过载延长重试，不控制正片', () => {
    const f = fixture(true);
    vi.advanceTimersByTime(420);
    f.overload();
    expect(f.draw.mock.calls[0]?.[3]).toBe(true);
    vi.advanceTimersByTime(1999);
    expect(f.callback()).toBeUndefined();
    vi.advanceTimersByTime(1);
    f.overload();
    expect(f.draw.mock.calls[20]?.[3]).toBe(false);
    vi.advanceTimersByTime(3999);
    expect(f.callback()).toBeUndefined();
    vi.advanceTimersByTime(1);
    f.render();
    expect(f.canvas.dataset.videoDetail).toBe('cubic');
    expect(f.canvas.style.visibility).toBe('visible');
    expect(f.video.pause).not.toHaveBeenCalled();
    expect(f.video.play).not.toHaveBeenCalled();
    f.stop();
  });

  it('手动暂停时保留用户选择，继续后再增强', () => {
    const f = fixture();
    vi.advanceTimersByTime(420);
    f.overload();
    f.video.paused = true;
    f.video.dispatchEvent(new Event('pause'));
    vi.advanceTimersByTime(35_000);
    expect(f.callback()).toBeUndefined();
    expect(f.video.play).not.toHaveBeenCalled();
    f.video.paused = false;
    f.video.dispatchEvent(new Event('playing'));
    vi.advanceTimersByTime(420);
    f.render();
    f.stop();
  });

  it('本集退避不传给下一集，关闭后不重建图层', () => {
    const first = fixture();
    vi.advanceTimersByTime(420);
    first.overload();
    first.stop();
    const second = fixture();
    vi.advanceTimersByTime(420);
    second.render();
    expect(second.canvas.style.visibility).toBe('visible');
    second.stop();
    vi.advanceTimersByTime(40_000);
    expect(first.callback()).toBeUndefined();
    expect(second.callback()).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('声音和进度继续时移除停住的画面，并忽略迟到的旧回调', () => {
    const f = fixture();
    vi.advanceTimersByTime(420);
    f.render();
    const stale = f.callback()!;
    vi.advanceTimersByTime(450);
    f.video.currentTime += 0.45;
    f.video.dispatchEvent(new Event('timeupdate'));
    expect(f.canvas.style.visibility).toBe('hidden');
    vi.advanceTimersByTime(2000);
    stale(performance.now(), { presentedFrames: 999 } as VideoFrameCallbackMetadata);
    expect(f.draw).toHaveBeenCalledTimes(1);
    f.render();
    expect(f.canvas.style.visibility).toBe('visible');
    f.stop();
  });

  it('缓冲结束时即使没有 playing 也能恢复', () => {
    const f = fixture();
    vi.advanceTimersByTime(420);
    f.render();
    f.video.readyState = 1;
    f.video.dispatchEvent(new Event('waiting'));
    expect(f.canvas.style.visibility).toBe('hidden');
    f.video.readyState = 4;
    f.video.dispatchEvent(new Event('timeupdate'));
    vi.advanceTimersByTime(420);
    f.render();
    expect(f.canvas.style.visibility).toBe('visible');
    f.stop();
  });
});
