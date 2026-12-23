import { describe, expect, it } from 'vitest';
import {
  REHANMAN_CATALOG_URL,
  buildRehanmanChapterUrl,
  isRehanmanCatalogUrl,
  parseRehanmanCatalog,
  parseRehanmanChapterPages,
  parseRehanmanChapters,
  resolveRehanmanWorkId,
} from '../../src/infrastructure/bookSource/rehanmanComicSource';
import {
  JJMHW_CATALOG_URL,
  isJjmhwCatalogUrl,
  normalizeJjmhwImageUrl,
  parseJjmhwCatalog,
  parseJjmhwChapterPages,
  parseJjmhwChapters,
  resolveJjmhwWorkId,
} from '../../src/infrastructure/bookSource/jjmhwComicSource';
import {
  HENTAICLAP_CATALOG_URL,
  buildHentaiclapReaderUrl,
  buildHentaiclapWorkUrl,
  isHentaiclapCatalogUrl,
  isHentaiclapImageUrl,
  normalizeHentaiclapImageUrl,
  parseHentaiclapCatalog,
  parseHentaiclapGalleryChapters,
  parseHentaiclapReaderPages,
  resolveHentaiclapWorkId,
} from '../../src/infrastructure/bookSource/hentaiclapComicSource';
import { normalizeBookSourceCatalogUrl } from '../../src/infrastructure/bookSource/bookSourceClient';

describe('新增成人 18+ 漫画源适配器（Rehanman / 漫小肆 / HentaiClap）', () => {
  it('normalizeBookSourceCatalogUrl 不会给三家新成人源追加 /catalog.json', () => {
    for (const url of [REHANMAN_CATALOG_URL, JJMHW_CATALOG_URL, HENTAICLAP_CATALOG_URL]) {
      expect(normalizeBookSourceCatalogUrl(url)).not.toContain('catalog.json');
    }
  });

  it('Rehanman：解码 _next/image 封面、正序章节并过滤 thumbnail', () => {
    const url = new URL(REHANMAN_CATALOG_URL);
    expect(isRehanmanCatalogUrl(url)).toBe(true);
    const catalog = parseRehanmanCatalog(`
      <div class="sky-card">
        <a class="sky-card__cover" title="逆转食物链" href="/webtoon/5701616">
          <img src="/_next/image?url=https%3A%2F%2Fimg.rehanman.com%2Fuploads%2Fdata%2Fchina18sky%2F5701616%2Fthumbnail.jpg&amp;w=640&amp;q=65"/>
          <span class="sky-card__caption"><span>1 天前</span><span>已完结</span></span>
        </a>
        <a class="sky-card__title" href="/webtoon/5701616">逆转食物链</a>
        <a class="sky-card__text" href="/webtoon/5701616/00/ch-23">第23话</a>
      </div>
      <a href="/webtoon/manga-new?page=2">2</a>
    `, url);
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.coverUrl).toBe('https://img.rehanman.com/uploads/data/china18sky/5701616/thumbnail.jpg');
    expect(catalog.nextPageUrl).toContain('page=2');
    expect(resolveRehanmanWorkId(REHANMAN_CATALOG_URL, catalog.books[0]!)).toBe('5701616');
    expect(buildRehanmanChapterUrl('5701616', '00/ch-23')).toBe('https://rehanman.com/webtoon/5701616/00/ch-23');

    const chapters = parseRehanmanChapters(`
      <a href="/webtoon/5701616/00/ch-1">开始阅读 第1话</a>
      <a href="/webtoon/5701616/00/ch-2">第2话 测试</a>
      <a href="/webtoon/5701616/00/ch-1">第1话 起航</a>
    `, '5701616');
    expect(chapters.map((c) => c.id)).toEqual(['00/ch-1', '00/ch-2']);

    const pages = parseRehanmanChapterPages(`
      <img src="https://img.rehanman.com/uploads/data/china18sky/5701616/thumbnail.jpg"/>
      <img src="https://img.rehanman.com/uploads/data/china18sky/5701616/abc/0001.jpg"/>
      <img src="https://img.rehanman.com/uploads/data/china18sky/9999999/abc/0001.jpg"/>
    `, '5701616');
    expect(pages).toEqual([{ index: 0, src: 'https://img.rehanman.com/uploads/data/china18sky/5701616/abc/0001.jpg' }]);
  });

  it('漫小肆：归一化旧图片域名至 www.jjmhw.cc 并过滤封面图', () => {
    expect(normalizeJjmhwImageUrl('https://www.jjmhw13.one/static/upload/book/1277/cover.jpg'))
      .toBe('https://www.jjmhw.cc/static/upload/book/1277/cover.jpg');
    expect(normalizeJjmhwImageUrl('https://evil.example/static/upload/book/1/1.jpg')).toBeUndefined();

    const url = new URL(JJMHW_CATALOG_URL);
    expect(isJjmhwCatalogUrl(url)).toBe(true);
    const catalog = parseJjmhwCatalog(`
      <div class="mh-item">
        <a href="/book/1277" title="辦公室的戀愛遊戲">
          <p class="mh-cover" style="background-image: url(https://www.jjmhw13.one/static/upload/book/1277/cover.jpg)"></p>
        </a>
        <div class="mh-item-detali"><h2 class="title"><a href="/book/1277">辦公室的戀愛遊戲</a></h2></div>
      </div>
      <a href="/booklist?page=2">2</a>
    `, url);
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.coverUrl).toBe('https://www.jjmhw.cc/static/upload/book/1277/cover.jpg');
    expect(catalog.nextPageUrl).toContain('page=2');
    expect(resolveJjmhwWorkId(JJMHW_CATALOG_URL, catalog.books[0]!)).toBe('1277');

    const chapters = parseJjmhwChapters(`
      <ul id="detail-list-select">
        <li><a href="/chapter/59083" title="第1話-測試">第1話</a></li>
        <li><a href="/chapter/59092" title="第2話-續">第2話</a></li>
      </ul>
    `);
    expect(chapters.map((c) => c.id)).toEqual(['59083', '59092']);

    const pages = parseJjmhwChapterPages(`
      <img src="https://www.jjmhw13.one/static/upload/book/1277/cover.jpg">
      <img class="lazy" data-original="https://www.jjmhw13.one/static/upload/book/1277/59083/1.jpg">
    `);
    expect(pages).toEqual([{ index: 0, src: 'https://www.jjmhw.cc/static/upload/book/1277/59083/1.jpg' }]);
  });

  it('HentaiClap：解析中文列表、SM 搜索、g_th 页图索引与宽高', () => {
    const url = new URL(HENTAICLAP_CATALOG_URL);
    expect(isHentaiclapCatalogUrl(url)).toBe(true);
    expect(isHentaiclapCatalogUrl(new URL('https://hentaiclap.com/search/?key=%E8%B0%83%E6%95%99&page=2'))).toBe(true);
    expect(isHentaiclapCatalogUrl(new URL('https://hentaiclap.com/search/?q=test'))).toBe(false);
    expect(normalizeBookSourceCatalogUrl('https://hentaiclap.com/search/?key=%E8%B0%83%E6%95%99')).toBe('https://hentaiclap.com/search/?key=%E8%B0%83%E6%95%99');
    expect(() => normalizeBookSourceCatalogUrl('https://hentaiclap.com/search/?key=test&token=secret')).toThrow();
    expect(isHentaiclapImageUrl(new URL('https://m11.hentaiclap.com/034/3cgfin90by/1.webp'))).toBe(true);
    expect(isHentaiclapImageUrl(new URL('https://evil.example/034/3cgfin90by/1.webp'))).toBe(false);
    expect(normalizeHentaiclapImageUrl('data:image/svg+xml,...')).toBeUndefined();

    const catalog = parseHentaiclapCatalog(`
      <div class="thumb">
        <div class="g_c"><span class="g_t">60</span></div>
        <div class="inner_thumb">
          <a href="/gallery/1493640/">
            <img src="data:image/svg+xml,..." data-src="https://m11.hentaiclap.com/034/3cgfin90by/thumb.jpg" alt="测试"/>
          </a>
        </div>
        <a href="/gallery/1493640/"><h2>[测试汉化] 调教实录</h2></a>
      </div>
      <div>542 results</div>
      <a href="/language/chinese/?page=2">2</a>
    `, url);
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.coverUrl).toBe('https://m11.hentaiclap.com/034/3cgfin90by/thumb.jpg');
    expect(catalog.books[0]?.description).toBe('共 60 页 · 在线直读');
    expect(catalog.nextPageUrl).toBe('https://hentaiclap.com/language/chinese/?page=2');
    expect(resolveHentaiclapWorkId(HENTAICLAP_CATALOG_URL, catalog.books[0]!)).toBe('1493640');
    expect(buildHentaiclapWorkUrl('1493640')).toBe('https://hentaiclap.com/gallery/1493640/');
    expect(buildHentaiclapReaderUrl('1493640')).toBe('https://hentaiclap.com/read/1493640/1/');

    const chapters = parseHentaiclapGalleryChapters('<div>Pages: 60</div>', '1493640');
    expect(chapters).toEqual([{ id: '1493640', title: '完整本子（共 60 页）', chapterNumber: '1' }]);

    const pages = parseHentaiclapReaderPages(`
      <img src="https://m11.hentaiclap.com/034/3cgfin90by/1.webp"/>
      <script>var g_th = {"1":"w,1280,1944","2":"j,1200,800","3":"p,900,1400"};</script>
    `);
    expect(pages).toEqual([
      { index: 0, src: 'https://m11.hentaiclap.com/034/3cgfin90by/1.webp', width: 1280, height: 1944 },
      { index: 1, src: 'https://m11.hentaiclap.com/034/3cgfin90by/2.jpg', width: 1200, height: 800 },
      { index: 2, src: 'https://m11.hentaiclap.com/034/3cgfin90by/3.png', width: 900, height: 1400 },
    ]);
  });
});
