import type { ComicPageRef } from './comicManifest';

export type ComicVariant = ComicPageRef['displayedQuality'];

/** 自有桌面代理明确返回 Access-Control-Allow-Origin: *。直连图片仍使用既有请求模式。 */
export function comicCrossOrigin(url: string) {
  return /^https?:\/\/qingyu-proxy\.localhost\/__dev_opds_proxy\?/i.test(url) ? 'anonymous' as const : undefined;
}

/** 备用 CDN 不一定是压缩图，只有双档来源可以推断实际档位。 */
export function comicVariant(page: ComicPageRef, fallback = false): ComicVariant {
  if (page.offlineFile) return page.offlineFile.file.comicVariant;
  if (!fallback) return page.sourceQuality;
  return page.sourceQuality === 'original' ? 'saver'
    : page.sourceQuality === 'saver' ? 'original' : 'fallback';
}

export function variantLabel(variant: ComicVariant) {
  return variant === 'saver' ? '省流图' : variant === 'fallback' ? '备用图'
    : variant === 'original' ? '原图' : '';
}

/** 位图宽高各增加 50% 时内存变成 2.25 倍。高分屏和超长条漫不能无条件扩大。 */
export function nativeComicDecodeScale(width: number, height: number, density: number) {
  const w = width * density;
  const h = height * density;
  if (!(w > 0 && h > 0)) return 1;
  const scale = Math.min(1.5, 4096 / Math.max(w, h), Math.sqrt(3_500_000 / (w * h)));
  // 避免微小布局抖动引起多次重解码。
  return Math.max(1, Math.floor(scale * 8) / 8);
}

/** Web 直接按缩放后的显示矩形匹配物理像素。大页不创建第二张低分辨率位图。 */
export function comicCanvasSize(
  width: number, height: number, density: number, sourceWidth: number, sourceHeight: number,
) {
  const w = Math.round(width * density);
  const h = Math.round(height * density);
  if (!(w > 0 && h > 0 && sourceWidth > 0 && sourceHeight > 0) ||
      w * h > 4_194_304 || Math.max(w, h) > 8192 ||
      sourceWidth * sourceHeight > 12_000_000 || Math.max(sourceWidth, sourceHeight) > 8192) return;
  // contain 显示的图片如果带留白，不能让画布把图拉伸铺满。
  if (Math.abs(w * sourceHeight - h * sourceWidth) > 2 * Math.max(sourceWidth, sourceHeight)) return;
  return { width: w, height: h };
}
