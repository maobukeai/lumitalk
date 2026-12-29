import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isLocalDramaFile, prepareLocalDramaVideo, selectLocalDramaVideo, takeLocalDramaVideo,
} from '../../src/components/video/localVideoStandby';

const urls = [1, 2].map((i) => 'http://qingyu-media.localhost/file?path=' + i + '.mp4');
class Preview extends EventTarget {
  muted = false;
  crossOrigin = '';
  src = '';
  error = false;
  removeAttribute(key: string) { if (key === 'src') this.src = ''; }
  load = vi.fn();
  play = vi.fn();
}

describe('桌面短剧文件预读', () => {
  const videos: Preview[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('document', { hidden: false, createElement(tag: string) {
      expect(tag).toBe('video');
      const video = new Preview();
      videos.push(video);
      return video;
    } });
  });
  afterEach(() => {
    urls.forEach(takeLocalDramaVideo);
    videos.length = 0;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('只读本机桥接文件，不播出声音，不在后台启动', () => {
    const controller = new AbortController();
    for (const url of ['https://other.example/a.mp4', 'http://qingyu-media.localhost.other.example/file?path=1']) {
      expect(isLocalDramaFile(url)).toBe(false);
      prepareLocalDramaVideo(url, controller.signal);
    }
    expect(videos).toHaveLength(0);
    prepareLocalDramaVideo(urls[0]!, controller.signal);
    expect(videos[0]!.muted).toBe(true);
    expect(videos[0]!.crossOrigin).toBe('anonymous');
    expect(videos[0]!.play).not.toHaveBeenCalled();
    controller.abort();
    expect(videos[0]!.src).toBe('');
    expect(takeLocalDramaVideo(urls[0]!)).toBeUndefined();
    vi.stubGlobal('document', { hidden: true });
    prepareLocalDramaVideo(urls[1]!, new AbortController().signal);
    expect(videos).toHaveLength(1);
  });

  it('只有被点击的目标能跨弹层交接，旧清理和超时不再触碰前台播放器', () => {
    const controller = new AbortController();
    prepareLocalDramaVideo(urls[0]!, controller.signal);
    selectLocalDramaVideo(urls[0]!);
    controller.abort();
    expect(takeLocalDramaVideo(urls[1]!)).toBeUndefined();
    expect(takeLocalDramaVideo(urls[0]!)).toBe(videos[0]);
    expect(takeLocalDramaVideo(urls[0]!)).toBeUndefined();
    vi.advanceTimersByTime(2000);
    expect(videos[0]!.src).toBe(urls[0]);
    expect(videos[0]!.load).not.toHaveBeenCalled();
  });

  it('淘汰、读取失败或没有及时接管时及时回收', () => {
    const signal = new AbortController().signal;
    prepareLocalDramaVideo(urls[0]!, signal);
    prepareLocalDramaVideo(urls[1]!, signal);
    expect(videos[0]!.load).toHaveBeenCalledTimes(1);
    videos[1]!.dispatchEvent(new Event('error'));
    expect(videos[1]!.load).toHaveBeenCalledTimes(1);
    prepareLocalDramaVideo(urls[0]!, signal);
    selectLocalDramaVideo(urls[0]!);
    vi.advanceTimersByTime(1501);
    expect(videos[2]!.load).toHaveBeenCalledTimes(1);
    expect(takeLocalDramaVideo(urls[0]!)).toBeUndefined();
  });
});
