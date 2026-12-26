import { useEffect, useRef } from 'react';
import { drawOrb } from './canvasArtwork';
import { blendPose, orbPose } from './motion';
import type { OrbArtworkProps } from './types';

/** One frame loop for the visible design. Meter ticks never restart the animation. */
export default function OrbArtwork({
  orbStyle,
  mode,
  diameter,
  animated,
  hideGlyph,
  audioLevel,
}: OrbArtworkProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const input = useRef({ mode, audioLevel, hideGlyph });
  const width = Math.round(1.9 * diameter);
  const height = Math.round(1.32 * diameter);

  useEffect(() => {
    input.current = { mode, audioLevel, hideGlyph };
  }, [mode, audioLevel, hideGlyph]);

  // While motion is disabled, changing the state still needs to repaint the static frame.
  const stillMode = animated ? null : mode;
  const stillGlyph = !animated && hideGlyph;
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    const ratio = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    el.width = Math.round(width * ratio);
    el.height = Math.round(height * ratio);
    const scale = (diameter * ratio) / 212;
    let frame = 0;
    let last = 0;
    let seconds = 0.15;
    let changedAt = seconds;
    let current = input.current.mode;
    let pose = orbPose(current);
    let from = pose;
    let target = pose;
    let level = input.current.audioLevel;
    let onScreen = true;
    let disposed = false;

    function paint(now: number) {
      if (!ctx || !el) return;
      const dt = last ? Math.min(0.08, (now - last) / 1000) : 0;
      last = now;
      seconds += dt;
      const sample = input.current;
      if (current !== sample.mode) {
        current = sample.mode;
        changedAt = seconds;
        from = pose;
        target = orbPose(current);
      }
      pose = blendPose(from, target, seconds - changedAt);
      // A real zero is silence. Only a missing meter uses the demo cadence.
      if (sample.audioLevel === undefined || level === undefined) {
        level = sample.audioLevel;
      } else {
        const rate = sample.audioLevel > level ? 22 : 11;
        level += (sample.audioLevel - level) * (1 - Math.exp(-dt * rate));
      }
      ctx.resetTransform();
      ctx.clearRect(0, 0, el.width, el.height);
      ctx.setTransform(scale, 0, 0, scale, el.width / 2, el.height / 2);
      drawOrb(
        ctx,
        orbStyle,
        seconds,
        pose,
        animated ? level : undefined,
        sample.hideGlyph,
        diameter < 88,
      );
    }

    const canvasEl = el;
    function isCanvasVisibleInTab(): boolean {
      if (document.hidden || !canvasEl.isConnected) return false;
      // Expo Router Tabs hides inactive tabs via display:none or visibility:hidden
      if (canvasEl.offsetParent === null) return false;
      const rect = canvasEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const cs = window.getComputedStyle(canvasEl);
      if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') {
        return false;
      }
      return true;
    }

    function tick(now: number) {
      if (!isCanvasVisibleInTab()) {
        frame = 0;
        return;
      }
      // A calm idle state and small header icons do not need full refresh rate.
      const interval = input.current.mode === 'idle' || diameter < 88 ? 1000 / 30 : 1000 / 60;
      if (now - last >= interval - 1) paint(now);
      frame = requestAnimationFrame(tick);
    }

    function updateLoop() {
      cancelAnimationFrame(frame);
      frame = 0;
      last = 0;
      if (!disposed && onScreen && isCanvasVisibleInTab()) {
        frame = requestAnimationFrame(tick);
      }
    }

    paint(0);
    if (!animated) return;
    document.addEventListener('visibilitychange', updateLoop);
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(([entry]) => {
            onScreen = !!entry?.isIntersecting;
            updateLoop();
          });
    observer?.observe(el);
    // 兜底监听祖先 tab 容器 style/class/aria-hidden 切回可见时唤醒 rAF
    const tabObserver =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            if (!disposed && onScreen && frame === 0 && isCanvasVisibleInTab()) {
              updateLoop();
            }
          });
    if (tabObserver) {
      let ancestor: HTMLElement | null = el.parentElement;
      for (let depth = 0; ancestor && depth < 12; depth += 1) {
        tabObserver.observe(ancestor, {
          attributes: true,
          attributeFilter: ['style', 'class', 'aria-hidden', 'hidden'],
        });
        ancestor = ancestor.parentElement;
      }
    }
    updateLoop();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', updateLoop);
      observer?.disconnect();
      tabObserver?.disconnect();
    };
  }, [animated, diameter, height, orbStyle, stillGlyph, stillMode, width]);

  return (
    <canvas
      ref={canvas}
      aria-hidden="true"
      style={{ width, height, flexShrink: 0, pointerEvents: 'none' }}
    />
  );
}
