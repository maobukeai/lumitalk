import type { detailRenderer } from '../../platform/mediaSharpen.web';
import { detailOutput, overDetailBudget } from './detailBudget';

type Engine = ReturnType<typeof detailRenderer>;
let idle: Engine | undefined;
let expire: ReturnType<typeof setTimeout> | undefined;

/** The video is still the only decoder, clock, seek target and PiP source. */
export function enhancePlayback(
  video: HTMLVideoElement, fit: 'cover' | 'contain', anime: boolean, status: (s: string) => void,
  create: typeof detailRenderer,
) {
  let stopped = false;
  let engine: Engine | undefined;
  let frame: number | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  // Backoff belongs to this playback only. Never carry it into the next episode.
  let retryAt = 0, failures = 0, startedAt = 0;
  let generation = 0, lastDraw = 0, lastTime = 0;
  let useAnime = anime;
  let waiting = false;
  let samples = 0, blocked = 0, missing = 0, previous = 0, drops = 0;
  let shown = '';
  let output: ReturnType<typeof detailOutput>;
  const interrupt = ['pause', 'waiting', 'seeking', 'emptied', 'ended', 'error', 'enterpictureinpicture'];
  const resume = ['playing', 'seeked', 'resize', 'ratechange', 'leavepictureinpicture'];
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);

  function clearDrawing() {
    generation++;
    clearTimeout(timeout);
    timeout = undefined;
    if (frame !== undefined) video.cancelVideoFrameCallback(frame);
    frame = undefined;
    if (engine) engine.canvas.style.visibility = 'hidden';
    previous = 0;
    shown = '';
  }
  function suspend() {
    clearDrawing();
    waiting = true;
    if (video.paused && !video.ended) status('继续播放后按需增强');
    else status('原画 · 等待播放稳定');
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    clearDrawing();
    observer?.disconnect();
    for (const type of interrupt) video.removeEventListener(type, suspend);
    for (const type of resume) video.removeEventListener(type, schedule);
    video.removeEventListener('timeupdate', checkProgress);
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
    return document.hidden || video.paused || video.seeking || video.ended || video.readyState < 2 ||
      video.playbackRate > 1.25 || video.mediaKeys || video === document.pictureInPictureElement ||
      !video.isConnected;
  }
  function protect() {
    clearDrawing();
    // A slow or interrupted overlay must never keep its last frame over a moving video.
    // Retry at lower cost after a short break. Sustained overload gets longer breaks.
    const now = performance.now();
    if (now - startedAt >= 15_000) failures = 0;
    const delay = Math.min(30_000, 2_000 * 2 ** Math.min(failures++, 4));
    retryAt = now + delay;
    useAnime = false;
    waiting = false;
    status('原画 · 流畅度保护，稍后自动重试');
    timeout = setTimeout(start, delay);
  }
  function checkProgress() {
    if (stopped || unsuitable()) return;
    // Some WebViews continue advancing after waiting without a new playing event.
    if (waiting) schedule();
    else if (shown && performance.now() - lastDraw > 350 && video.currentTime - lastTime > 0.25) protect();
  }
  function nextFrame() {
    const ticket = generation;
    frame = video.requestVideoFrameCallback((now, info) => {
      if (ticket === generation) draw(now, info);
    });
  }
  function draw(_now: number, info: VideoFrameCallbackMetadata) {
    frame = undefined;
    if (stopped || !engine || !output) return;
    if (unsuitable()) return suspend();
    const t = performance.now();
    try {
      const mode = engine.draw(video, output.width, output.height, useAnime);
      if (!mode) return fallback();
      const { canvas } = engine;
      lastDraw = performance.now();
      lastTime = video.currentTime;
      if (previous) missing += Math.max(0, info.presentedFrames - previous - 1);
      previous = info.presentedFrames;
      samples++;
      if (lastDraw - t > 11) blocked++;
      const dropped = samples % 10 === 0 ? (video.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0) - drops : 0;
      if (overDetailBudget(samples, blocked, missing, dropped)) {
        return protect();
      }
      if (samples >= 60) {
        samples = blocked = missing = 0;
        drops = video.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0;
      }
      if (!shown) {
        canvas.style.visibility = 'visible';
        canvas.dataset.videoDetail = mode;
        shown = (mode === 'anime4k' ? 'Anime4K' : anime && !useAnime ? '流畅优先 · 细节增强' : '细节增强')
          + ' · 输出 ' + output.width + ' × ' + output.height;
        status(shown);
      }
      nextFrame();
    } catch { fallback(); }
  }
  function start() {
    timeout = undefined;
    if (stopped) return;
    if (unsuitable()) return suspend();
    const remaining = retryAt - performance.now();
    if (remaining > 0) {
      timeout = setTimeout(start, remaining);
      return;
    }
    waiting = false;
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
      startedAt = performance.now();
      drops = video.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0;
      nextFrame();
    } catch { fallback(); }
  }
  function schedule() {
    if (stopped) return;
    if (unsuitable()) return suspend();
    clearDrawing();
    waiting = false;
    const remaining = retryAt - performance.now();
    status(remaining > 0 ? '原画 · 流畅度保护，稍后自动重试' : '播放稳定后按需增强');
    timeout = setTimeout(start, Math.max(420, remaining));
  }
  observer?.observe(video);
  for (const type of interrupt) video.addEventListener(type, suspend);
  for (const type of resume) video.addEventListener(type, schedule);
  video.addEventListener('timeupdate', checkProgress);
  document.addEventListener('visibilitychange', schedule);
  schedule();
  return stop;
}
