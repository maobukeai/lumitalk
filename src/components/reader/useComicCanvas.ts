import { useEffect, type RefObject } from 'react';
import { loadMediaRenderer } from '../../platform/loadMediaRenderer';
import { comicCanvasSize } from './comicClarity';

/** 使用已经显示的图片，不发起第二次网络请求。调度仅限停留在屏内的静态页。 */
export function useComicCanvas(
  ref: RefObject<HTMLImageElement | null>, src: string, enabled: boolean, zoom = 1, mime?: string,
) {
  useEffect(() => {
    const image = ref.current;
    if (!enabled || !image || !src || typeof window === 'undefined' ||
        /\.(gif|apng|svg)(?:$|[?#])|^data:image\/(gif|apng|svg)/i.test(src) ||
        /image\/(gif|apng|svg)/i.test(mime ?? '')) return;
    let overlay: HTMLCanvasElement | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let generation = 0;
    const clear = () => {
      generation++;
      clearTimeout(timer);
      if (!overlay) return;
      overlay.remove();
      overlay.width = overlay.height = 0;
      overlay = undefined;
    };
    const render = async () => {
      if (disposed || !image.complete || !image.naturalWidth || !image.isConnected || document.hidden) return;
      const rect = image.getBoundingClientRect();
      const parent = image.offsetParent;
      if (rect.bottom <= 0 || rect.top >= window.innerHeight || !parent) return;
      const origin = parent.getBoundingClientRect();
      if (!(zoom > 0)) return;
      const target = comicCanvasSize(rect.width, rect.height, window.devicePixelRatio || 1,
        image.naturalWidth, image.naturalHeight);
      if (!target) return;
      const canvas = document.createElement('canvas');
      try {
        // 不修改图片的 CORS 模式，也不读取或导出跨域像素。受限来源仅允许浏览器直接缩放。
        const url = new URL(image.currentSrc || image.src, document.baseURI);
        const permitted = url.origin === window.location.origin || url.protocol === 'data:' || !!image.crossOrigin;
        // Keep the model weights out of the reader's first-page bundle. A swipe
        // or a change of scale can invalidate the page while this chunk loads.
        const request = generation;
        const renderer = permitted ? await loadMediaRenderer().catch(() => null) : null;
        if (disposed || request !== generation || !image.isConnected || document.hidden) return;
        const enhanced = renderer?.drawEnhancedImage(image, canvas, target.width, target.height);
        if (!enhanced) {
          if (image.naturalWidth === target.width && image.naturalHeight === target.height) return;
          canvas.width = target.width;
          canvas.height = target.height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(image, 0, 0, target.width, target.height);
        }
        Object.assign(canvas.style, {
          position: 'absolute', pointerEvents: 'none',
          left: (rect.left - origin.left) / zoom + 'px', top: (rect.top - origin.top) / zoom + 'px',
          width: rect.width / zoom + 'px', height: rect.height / zoom + 'px',
        });
        canvas.setAttribute('aria-hidden', 'true');
        canvas.dataset.comicClarity = enhanced ? 'gpu' : 'canvas';
        image.after(canvas);
        overlay = canvas;
      } catch {
        // 浏览器不允许绘制、显存不足等情况均保留已显示的原图。
        canvas.width = canvas.height = 0;
      }
    };
    const schedule = () => {
      clear();
      if (!disposed && !document.hidden && image.complete) timer = setTimeout(render, 320);
    };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : undefined;
    // 滚动只推迟未开始的任务，已经完成的页面可复用到离开视口。
    const onScroll = () => { if (!overlay) schedule(); };
    observer?.observe(image);
    // 显隐工具栏会移动居中的小图，图片自身的宽高可能保持不变。
    if (image.parentElement) observer?.observe(image.parentElement);
    image.addEventListener('load', schedule);
    document.addEventListener('visibilitychange', schedule);
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      disposed = true;
      clear();
      observer?.disconnect();
      image.removeEventListener('load', schedule);
      document.removeEventListener('visibilitychange', schedule);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', schedule);
    };
  }, [ref, src, enabled, zoom, mime]);
}
