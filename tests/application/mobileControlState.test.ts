import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { act, createElement, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useReadingProgress } from '../../src/components/reader/useReadingProgress';
import { useVideoOverlayControls } from '../../src/components/video/useVideoOverlayControls';
import { VIDEO_BUFFERING_DEBOUNCE_MS } from '../../src/components/video/videoPlaybackTuning';

// 只挂载状态和 effect，避免依赖原生播放器、计时精度和视频源。
function mountControls<T>(read: () => T) {
  const { createRoot } = createRequire(import.meta.url)('react-dom/client') as {
    createRoot: (container: unknown) => { render(node: ReactNode): void; unmount(): void };
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { HTMLIFrameElement: class {} }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { nodeType: 9, defaultView: window }));
  const root = createRoot({ nodeType: 1, tagName: 'DIV', addEventListener: vi.fn(), ownerDocument: document });
  let value: T;
  function Probe() {
    value = read();
    return null;
  }
  const render = () => act(() => { root.render(createElement(Probe)); });
  render();
  return { current: () => value, render, dispose: () => act(() => root.unmount()) };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const normalPlayback = {
  ready: true, playing: true, buffering: false, dragging: false,
  boosting: false, fullScreen: false, screenLocked: false, paneActive: false,
};

it.each([true, false])('长按前播放栏可见为 %s，升档、松手和重复取消后只有主动轻点才能唤回', (visible) => {
  vi.useFakeTimers();
  let boost: number | null = null;
  const controls = mountControls(() => useVideoOverlayControls({
    ...normalPlayback, boosting: boost !== null, onBoostRateChange: rate => { boost = rate; },
  }));
  const rate = (target: number | null) => {
    act(() => controls.current().applyBoostRate(target));
    controls.render();
    expect(boost).toBe(target);
    expect(controls.current().shouldShowHud).toBe(false);
  };
  try {
    if (!visible) act(() => { vi.advanceTimersByTime(3500); });
    expect(controls.current().shouldShowHud).toBe(visible);
    rate(2);
    rate(3);
    rate(null);
    rate(null);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(controls.current().visible).toBe(false);
    act(() => controls.current().reveal());
    expect(controls.current().shouldShowHud).toBe(true);
    act(() => { vi.advanceTimersByTime(3300); });
    expect(controls.current().visible).toBe(false);
  } finally {
    controls.dispose();
  }
});

it('缓冲期间保持画面，暂停后显示控件，锁定时仅短暂显示解锁入口', () => {
  vi.useFakeTimers();
  const playback = { ...normalPlayback, fullScreen: true };
  const controls = mountControls(() => useVideoOverlayControls(playback));
  try {
    act(() => controls.current().hide());
    playback.playing = false;
    playback.buffering = true;
    controls.render();
    expect(controls.current().visible).toBe(false);
    playback.buffering = false;
    controls.render();
    expect(controls.current().shouldShowHud).toBe(true);
    playback.screenLocked = true;
    controls.render();
    expect(controls.current().shouldShowHud).toBe(false);
    expect(controls.current().visible).toBe(true);
    act(() => { vi.advanceTimersByTime(1900); });
    expect(controls.current().visible).toBe(false);
  } finally {
    controls.dispose();
  }
});

it.each([110, 700])('原生快进等待 %i 毫秒时，不闪暂停图标、不唤起播放栏，之后仍能主动暂停', (delay) => {
  vi.useFakeTimers();
  const playback = { ...normalPlayback, waitingForData: false };
  const controls = mountControls(() => useVideoOverlayControls(playback));
  const checkHidden = () => {
    controls.render();
    expect(controls.current().paused).toBe(false);
    expect(controls.current().shouldShowHud).toBe(false);
  };
  try {
    act(() => controls.current().hide());
    playback.dragging = true;
    playback.playing = false;
    playback.waitingForData = true;
    checkHidden();
    playback.dragging = false;
    checkHidden();
    act(() => { vi.advanceTimersByTime(delay); });
    playback.buffering = delay >= VIDEO_BUFFERING_DEBOUNCE_MS;
    checkHidden();
    playback.waitingForData = false;
    playback.playing = true;
    playback.buffering = false;
    checkHidden();
    playback.playing = false;
    controls.render();
    expect(controls.current().paused).toBe(true);
    expect(controls.current().shouldShowHud).toBe(true);
  } finally {
    controls.dispose();
  }
});

it('拖动阅读进度只预览，失焦、换章和取消后抬手不提交，后续有效拖动仅提交一次', () => {
  const commit = vi.fn();
  let chapter = 'one';
  const slider = mountControls(() => useReadingProgress(2, commit, chapter));
  const drag = () => act(() => {
    slider.current().begin(1);
    slider.current().change(3);
    slider.current().change(8);
  });
  try {
    drag();
    expect(slider.current().preview).toBe(8);
    expect(commit).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new Event('blur')); });
    expect(slider.current().web.value).toBe(2);
    act(() => slider.current().finish());
    drag();
    chapter = 'two';
    slider.render();
    act(() => slider.current().finish());
    drag();
    act(() => slider.current().cancel());
    act(() => slider.current().finish());
    expect(commit).not.toHaveBeenCalled();
    drag();
    act(() => slider.current().finish());
    act(() => slider.current().finish());
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith(8);
  } finally {
    slider.dispose();
  }
});

it('选完倍速关闭面板并收起或拖拉进度期间不会把播放栏反手弹回可见', () => {
  vi.useFakeTimers();
  const playback = { ...normalPlayback, fullScreen: true, paneActive: true };
  const controls = mountControls(() => useVideoOverlayControls(playback));
  try {
    expect(controls.current().visible).toBe(true);
    // 选完倍速：关闭面板同时隐藏播放栏，paneActive: true -> false 绝不反手拉回 visible: true
    playback.paneActive = false;
    act(() => {
      controls.current().hide();
    });
    controls.render();
    expect(controls.current().visible).toBe(false);
    expect(controls.current().shouldShowHud).toBe(false);

    // 拖动或长按倍速期间即使状态瞬变也不弹回播放栏
    playback.dragging = true;
    playback.playing = false;
    controls.render();
    expect(controls.current().visible).toBe(false);

    playback.dragging = false;
    playback.boosting = true;
    controls.render();
    expect(controls.current().visible).toBe(false);
  } finally {
    controls.dispose();
  }
});

it('松手后播放栏抑制回弹与指针余震防误唤规范检查', () => {
  const overlaySrc = fs.readFileSync(
    path.resolve(__dirname, '../../src/components/video/VideoPlayerOverlay.tsx'),
    'utf8',
  );
  expect(overlaySrc).toContain('hideQuietly()');
  expect(overlaySrc).toContain('suppressHoverRevealUntilRef');
  expect(overlaySrc).toContain('scrubKeepHiddenRef');

  const previewSrc = fs.readFileSync(
    path.resolve(__dirname, '../../src/components/video/VideoSeekPreview.tsx'),
    'utf8',
  );
  expect(previewSrc).toContain('keepControlsHidden = false');
});
