import { describe, expect, it, vi } from 'vitest';
import { comicCanvasSize, comicCrossOrigin, comicVariant, nativeComicDecodeScale, variantLabel } from '../../src/components/reader/comicClarity';
import { getStripOffsets, stripPageHeight } from '../../src/components/reader/comicBuffer';
import { parseComicChapterManifest, serializeComicChapterManifest } from '../../src/components/reader/comicManifest';
import { resolveMangaDexChapterPages } from '../../src/infrastructure/bookSource/comicSourceParser';
import { comicRequest, type ComicTarget } from '../../src/infrastructure/offline/requests';

describe('漫画实际画质和高清绘制', () => {
  it('只有明确允许 CORS 的内置代理会改变图片请求模式', () => {
    expect(comicCrossOrigin('http://qingyu-proxy.localhost/__dev_opds_proxy?url=test')).toBe('anonymous');
    expect(comicCrossOrigin('https://example.org/image.jpg')).toBeUndefined();
    expect(comicCrossOrigin('https://qingyu-proxy.localhost.example.org/__dev_opds_proxy?url=test')).toBeUndefined();
    expect(comicCrossOrigin('blob:https://example.org/1')).toBeUndefined();
  });
  it('基于原图、压缩图的真实供给判断档位，普通镜像不冒充省流图', async () => {
    const fetchImpl = async () => Response.json({
      baseUrl: 'https://img.mangadex.network',
      chapter: { hash: 'sample', data: [], dataSaver: ['small.jpg'] },
    });
    const [onlySaver] = await resolveMangaDexChapterPages({ chapterId: 'one', dataSaver: false, fetchImpl });
    expect(comicVariant(onlySaver!)).toBe('saver');
    expect(onlySaver!.fallbackSrc).toBeUndefined();
    expect(comicVariant({ index: 0, sourceQuality: 'original' }, true)).toBe('saver');
    expect(comicVariant({ index: 0, sourceQuality: 'saver' }, true)).toBe('original');
    expect(variantLabel(comicVariant({ index: 0 }, true))).toBe('备用图');
    expect(variantLabel(comicVariant({ index: 0 }))).toBe('');
    const manifest = serializeComicChapterManifest({
      v: 1, pages: [{ index: 0, sourceQuality: 'original', displayedQuality: 'saver' }],
    });
    expect(parseComicChapterManifest(manifest)?.pages[0]).toEqual({ index: 0, sourceQuality: 'original' });
  });

  it('下载主图失败后记录实际档位与像素，原始文件字节和布局尺寸不变', async () => {
    const target: ComicTarget = {
      book: { id: 'book', title: '示例', code: '', path: '', dimension: 'sunshine', author: '',
        format: 'comic', categoryId: '', chapterCount: 1, sizeBytes: 0 },
      source: { id: 'source', catalogUrl: 'https://example.org/', name: '示例', mediaKind: 'comic' },
      protocol: 'mangadex_v5',
    };
    const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRz8AAAAASUVORK5CYII=', 'base64'));
    const request = comicRequest(target, { id: 'a', title: '示例', index: 0 }, 0, {
      resolve: async () => [{
        index: 0, src: 'https://example.org/fail', fallbackSrc: 'https://example.org/small.png',
        sourceQuality: 'original', width: 720, height: 1440,
      }],
      proxy: null,
      fetchMedia: async url => url.endsWith('fail') ? new Response('', { status: 404 }) : new Response(png),
    });
    const save = vi.fn(async () => {});
    const result = await request.run({
      signal: new AbortController().signal, checkpoint: async () => {}, update: vi.fn(), save,
    });
    expect(result.files[0]).toMatchObject({
      comicVariant: 'saver', comicPixels: { width: 1, height: 1 }, width: 720, height: 1440,
    });
    expect(save).toHaveBeenCalledWith(result.files[0], png);
    expect(JSON.stringify(result)).not.toContain('example.org');
  });

  it('高分屏按物理像素绘制，横竖比不一致和超预算时不遮盖原图', () => {
    expect(comicCanvasSize(720, 960, 1.5, 1080, 1440)).toEqual({ width: 1080, height: 1440 });
    expect(comicCanvasSize(320, 640, 3, 480, 960)).toEqual({ width: 960, height: 1920 });
    expect(comicCanvasSize(720, 960, 1.5, 1920, 1080)).toBeUndefined();
    expect(comicCanvasSize(720, 960, 3, 1080, 1440)).toBeUndefined();
    expect(comicCanvasSize(300, 1800, 1, 2000, 12000)).toBeUndefined();
    expect(comicCanvasSize(0, 960, 3, 1080, 1440)).toBeUndefined();
    expect(nativeComicDecodeScale(360, 640, 2)).toBe(1.5);
    expect(nativeComicDecodeScale(360, 640, 3)).toBe(1.25);
    expect(nativeComicDecodeScale(360, 5000, 2)).toBe(1);
    expect(nativeComicDecodeScale(360, 0, 2)).toBe(1);
  });

  it('超长图、窄横条和缺尺寸页分别保留比例或占位，异常清单仍限制高度', () => {
    expect(getStripOffsets([
      { index: 0, width: 720, height: 28800 }, { index: 1, width: 720, height: 72 }, { index: 2 },
    ], 350, 800)).toEqual([0, 14000, 14035, 14535]);
    expect(stripPageHeight(350, 800, Number.NaN)).toBe(500);
    expect(stripPageHeight(350, 800, 1e-12)).toBe(131072);
  });
});
