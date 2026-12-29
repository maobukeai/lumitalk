import type { detailRenderer } from '../../platform/mediaSharpen.web';
import { detailOutput, overDetailBudget } from './detailBudget';

type Engine = ReturnType<typeof detailRenderer>;
let idle: Engine | undefined;
let expire: ReturnType<typeof setTimeout> | undefined;
let coolUntil = 0;

/** The video is still the only decoder, clock, seek target and PiP source. */
export function enhancePlayback(
  video: HTMLVideoElement, fit: 'cover' | 'contain', anime: boolean, status: (s: string) => void,
  create: typeof detailRenderer,
) {
  let stopped = false;
  let engine: Engine | undefined;
  let frame: number | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let samples = 0, blocked = 0, missing = 0, previous = 0, drops = 0;
  let shown = '';
  let output: ReturnType<typeof detailOutput>;
  const interrupt = ['waiting', 'seeking', 'emptied', 'ended', 'error', 'enterpictureinpicture'];
  const resume = ['playing', 'seeked', 'resize', 'ratechange', 'leavepictureinpicture'];
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);

  function suspend() {
    clearTimeout(timeout);
    if (frame !== undefined) video.cancelVideoFrameCallback(frame);
    frame = undefined;
    if (engine) engine.canvas.style.visibility = 'hidden';
    previous = 0;
    if (shown) { shown = ''; status(''); }
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    shown = '';
    suspend();
    observer?.disconnect();
    for (const type of interrupt) video.removeEventListener(type, suspend);
    for (const type of resume) video.removeEventListener(type, schedule);
    document.removeEventListener('visibilitychange', schedule);
    if (!engine) return;
    const { canvas } = engine;
    canvas.removeEventListener('webglcontextlost', fallback);
    canvas.remove();
    if (!engine.lost()) {
      canvas.width = canvas.height = 1;
      idle = engine;
      clearTimeout(expire);
      expire = setTimeout(() => { idle = undefined; }, 15_000);
    }
    engine = undefined;
  }
  function fallback() {
    status('原画 · 当前播放环境不支持增强');
    stop();
  }
  function unsuitable() {
    return document.hidden || video.seeking || video.ended || video.readyState < 2 ||
      video.playbackRate > 1.25 || video.mediaKeys || video === document.pictureInPictureElement ||
      !video.isConnected;
  }
  function draw(_now: number, info: VideoFrameCallbackMetadata) {
    frame = undefined;
    if (stopped || !engine || !output) return;
    if (unsuitable()) return suspend();
    const t = performance.now();
    try {
      const mode = engine.draw(video, output.width, output.height, anime);
      if (!mode) return fallback();
      const { canvas } = engine;
      if (previous) missing += Math.max(0, info.presentedFrames - previous - 1);
      previous = info.presentedFrames;
      samples++;
      if (performance.now() - t > 11) blocked++;
      const dropped = samples % 10 === 0 ? (video.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0) - drops : 0;
      if (overDetailBudget(samples, blocked, missing, dropped)) {
        coolUntil = performance.now() + 30_000;
        status('原画 · 流畅度保护');
        stop();
        return;
      }
      if (samples >= 60) {
        samples = blocked = missing = 0;
        drops = video.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0;
      }
      if (!shown) {
        canvas.style.visibility = 'visible';
        canvas.dataset.videoDetail = mode;
        shown = (mode === 'anime4k' ? 'Anime4K' : '细节增强') + ' · 输出 ' + output.width + ' × ' + output.height;
        status(shown);
      }
      frame = video.requestVideoFrameCallback(draw);
    } catch { fallback(); }
  }
  function start() {
    if (stopped || unsuitable() || video.paused) return;
    if (performance.now() < coolUntil) return status('原画 · 流畅度保护');
    output = detailOutput(video.videoWidth, video.videoHeight, video.clientWidth, video.clientHeight,
      window.devicePixelRatio || 1, fit);
    if (!output) return status('原画 · 当前尺寸无需增强');
    try {
      const url = new URL(video.currentSrc || video.src, document.baseURI);
      if (!video.crossOrigin && url.origin !== location.origin && url.protocol !== 'data:') return fallback();
      if (!engine) {
        engine = idle && !idle.lost() ? idle : create(document.createElement('canvas'));
        idle = undefined;
        const canvas = engine.canvas;
        Object.assign(canvas.style, { position:'absolute', inset:'0', width:'100%', height:'100%', zIndex:'1',
          pointerEvents:'none', objectFit:fit, visibility:'hidden' });
        canvas.setAttribute('aria-hidden', 'true');
        canvas.addEventListener('webglcontextlost', fallback);
        video.after(canvas);
      }
      samples = blocked = missing = previous = 0;
      drops = video.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0;
      frame = video.requestVideoFrameCallback(draw);
    } catch { fallback(); }
  }
  function schedule() {
    suspend();
    if (!stopped && !document.hidden && !video.paused) timeout = setTimeout(start, 420);
  }
  observer?.observe(video);
  for (const type of interrupt) video.addEventListener(type, suspend);
  for (const type of resume) video.addEventListener(type, schedule);
  document.addEventListener('visibilitychange', schedule);
  schedule();
  return stop;
}
