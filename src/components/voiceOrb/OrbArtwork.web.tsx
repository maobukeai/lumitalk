import { useEffect, useRef } from 'react';
import { drawOrb } from './canvasArtwork';
import { blendPose, orbPose } from './motion';
import type { OrbArtworkProps } from './types';

/** One frame loop for the visible design. Meter ticks never restart the animation. */
export default function OrbArtwork({
  orbStyle,
  preset,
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
        preset,
      );
    }

    const canvasEl = el;
    // Tab switches, not animation frames, own layout reads. Repeated geometry reads here
    // would flush layout while the prompt and the navigation bar are also animating.
    function isCanvasVisibleInTab() {
      if (!onScreen || document.hidden || !canvasEl.isConnected) return false;
      if (canvasEl.getClientRects().length === 0) return false;
      const style = window.getComputedStyle(canvasEl);
      return style.visibility !== 'hidden' && style.opacity !== '0';
    }

    function tick(now: number) {
      if (disposed || !onScreen || document.hidden) {
        frame = 0;
        return;
      }
      const interval = input.current.mode === 'idle' || diameter < 88 ? 1000 / 30 : 1000 / 60;
      if (now - last >= interval - 1) paint(now);
      frame = requestAnimationFrame(tick);
    }

    function updateLoop() {
      if (disposed) return;
      if (!isCanvasVisibleInTab()) {
        cancelAnimationFrame(frame);
        frame = 0;
      } else if (!frame) {
        last = 0;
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
    // visibility:hidden does not fire an intersection change. Observe the route's
    // ancestors as well, including deep stacks, and coalesce repeated style changes.
    let visibilityFrame = 0;
    const tabObserver =
      typeof MutationObserver === 'undefined'
        ? null
        : new MutationObserver(() => {
            if (disposed || visibilityFrame || !onScreen) return;
            visibilityFrame = requestAnimationFrame(() => {
              visibilityFrame = 0;
              updateLoop();
            });
          });
    if (tabObserver) {
      for (let ancestor = el.parentElement; ancestor; ancestor = ancestor.parentElement) {
        tabObserver.observe(ancestor, {
          attributes: true,
          attributeFilter: ['style', 'class', 'aria-hidden', 'hidden'],
        });
      }
    }
    updateLoop();
    return () => {
      disposed = true;
      cancelAnimationFrame(visibilityFrame);
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', updateLoop);
      observer?.disconnect();
      tabObserver?.disconnect();
    };
  }, [animated, diameter, height, orbStyle, preset, stillGlyph, stillMode, width]);

  return (
    <canvas
      ref={canvas}
      aria-hidden="true"
      style={{ width, height, flexShrink: 0, pointerEvents: 'none' }}
    />
  );
}
