import { describe, expect, it, vi } from 'vitest';
import { BookSourceCatalogSchema } from '../../src/domain/schemas';
import { resolveBuiltinSearchUrlTemplate } from '../../src/infrastructure/bookSource/builtinSearchTemplates';
import {
  buildWmh1234ChapterUrl,
  buildWmh1234WorkUrl,
  isWmh1234CatalogUrl,
  isWmh1234ImageUrl,
  isWmh1234PublicPageUrl,
  parseWmh1234Catalog,
  parseWmh1234ChapterPages,
  parseWmh1234Chapters,
  parseWmh1234ReaderRedirectUrl,
  resolveWmh1234WorkId,
  WMH1234_CATALOG_URL,
  WMH1234_SEARCH_URL_TEMPLATE,
} from '../../src/infrastructure/bookSource/wmh1234ComicSource';
import { resolveMainlandComicDevUrl } from '../../src/infrastructure/bookSource/mainlandComicWebTransport';

const LIST_HTML = `
  <h1 class="hot active">国漫漫画</h1>
  <p class="fr">共 <span class="hl">4106</span> 条筛选结果</p>
  <div class="cate-comic-list clearfix">
    <div class="common-comic-item">
      <a class="cover" href="/comic/58735.html" title="黑桃四在线阅读">
        <img class="lazy" data-original="https://wmh1234.wszwhg.net/fmtu/239949/cover.webp?st=abc&amp;e=1798156800" src="/template/pc/bb/images/bg_loadimg_3x4.png" alt="黑桃四">
      </a>
      <h2 class="comic__title"><a href="/comic/58735.html">黑桃四</a></h2>
      <p class="comic-update">更至80话</p>
    </div>
    <div class="common-comic-item">
      <a class="cover" href="/comic/57213.html" title="转生的典范在线阅读">
        <img class="lazy" data-original="https://wmh1234.wszwhg.net/fmtu/239950/cover2.webp?st=def&amp;e=1798156800" src="/template/pc/bb/images/bg_loadimg_3x4.png" alt="转生的典范">
      </a>
      <h2 class="comic__title"><a href="/comic/57213.html">转生的典范</a></h2>
    </div>
  </div>
  <a href="/lists/cn/2">2</a>
  <a href="/lists/cn/137">末页</a>
`;

const SEARCH_HTML = `
  <div class="comic-grid">
    <a href="/comic/23102.html" class="comic-card" title="斗破苍穹">
      <div class="comic-cover-wrap">
        <img data-original="https://wmh1234.wszwhg.net/images/o/1a/76/cover.webp?st=xyz&amp;e=1798156800" src="/template/pc/bb/images/bg_loadimg_3x4.png" alt="斗破苍穹">
      </div>
      <div class="comic-info">
        <h3 class="comic-title">斗破苍穹</h3>
        <p class="comic-update">任翔,知音漫客</p>
      </div>
    </a>
  </div>
`;

const DETAIL_HTML = `
  <a class="mint-button" href="/comic/58735/4054589.html"><span>开始阅读</span></a>
  <ul>
    <li><a href="/comic/58735/4054589.html">第1话</a></li>
    <li><a href="/comic/58735/4054666.html">第79话</a></li>
    <li><a href="/comic/58735/4054667.html">第80话</a></li>
  </ul>
`;

const INTERSTITIAL_HTML = `
  <script>location.replace("https://reader.hqread.cc/r/NTg3MzUtNDA1NDU4OS0wODRmOTdjYmI2");</script>
`;

const READER_HTML = `
  <img data-mint-comic-cover src="https://wmh1234.wszwhg.net/fmtu/239949/cover.webp?st=abc&amp;e=1798156800" alt="" hidden>
  <img src="/template/wap/modern/images/placeholder.svg" data-src="https://wmh1234.wszwhg.net/kantu/239949/7498062/p1.webp?st=1&amp;e=1798156800" class="reader-image lazy">
  <img src="/template/wap/modern/images/placeholder.svg" data-src="https://wmh1234.wszwhg.net/kantu/239949/7498062/p2.webp?st=2&amp;e=1798156800" class="reader-image lazy">
  <img src="/template/wap/modern/images/placeholder.svg" data-src="https://evil.example.com/kantu/bad.webp" class="reader-image lazy">
`;

describe('wmh1234ComicSource（漫画1234 · 国漫直读）', () => {
  it('严格校验公开目录、跳转、阅读器与图床白名单', () => {
    expect(isWmh1234CatalogUrl(new URL(WMH1234_CATALOG_URL))).toBe(true);
    expect(isWmh1234CatalogUrl(new URL('https://www.wmh1234.com/lists/cn/137'))).toBe(true);
    expect(isWmh1234CatalogUrl(new URL('https://www.wmh1234.com/index.php/search?key=斗破'))).toBe(true);
    expect(isWmh1234CatalogUrl(new URL('https://www.wmh1234.com/lists/kr'))).toBe(false);
    expect(isWmh1234PublicPageUrl(new URL(buildWmh1234WorkUrl('58735')))).toBe(true);
    expect(isWmh1234PublicPageUrl(new URL(buildWmh1234ChapterUrl('58735', '4054589')))).toBe(true);
    expect(isWmh1234PublicPageUrl(new URL('https://www.wmh1234.com/go/NTg3MzUtNDA1NDU4OS0wODRmOTdjYmI2'))).toBe(true);
    expect(isWmh1234PublicPageUrl(new URL('https://reader.hqread.cc/r/NTg3MzUtNDA1NDU4OS0wODRmOTdjYmI2'))).toBe(true);
    expect(isWmh1234PublicPageUrl(new URL('https://evil.example.com/r/NTg3MzUtNDA1NDU4OS0wODRmOTdjYmI2'))).toBe(false);
    expect(isWmh1234ImageUrl(new URL('https://wmh1234.wszwhg.net/kantu/1/2/3.webp?st=1&e=2'))).toBe(true);
    expect(isWmh1234ImageUrl(new URL('https://wmh1234.wszwhg.net/secret/1.webp'))).toBe(false);
    expect(resolveBuiltinSearchUrlTemplate(WMH1234_CATALOG_URL)).toBe(WMH1234_SEARCH_URL_TEMPLATE);
    vi.stubGlobal('__DEV__', true);
    expect(resolveMainlandComicDevUrl('https://reader.hqread.cc/r/NTg3MzUtNDA1NDU4OS0wODRmOTdjYmI2')).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it('解析国漫列表、分页、搜索、章节与 reader.hqread.cc 图片链', () => {
    const catalog = BookSourceCatalogSchema.parse(parseWmh1234Catalog(LIST_HTML, new URL(WMH1234_CATALOG_URL)));
    expect(catalog.protocol).toBe('wmh1234_html');
    expect(catalog.books.map((b) => b.title)).toEqual(['黑桃四', '转生的典范']);
    expect(catalog.nextPageUrl).toBe('https://www.wmh1234.com/lists/cn/2');
    expect(catalog.books[0]?.coverUrl).toContain('https://wmh1234.wszwhg.net/fmtu/');
    expect(resolveWmh1234WorkId(WMH1234_CATALOG_URL, catalog.books[0]!)).toBe('58735');

    const searchCatalog = BookSourceCatalogSchema.parse(
      parseWmh1234Catalog(SEARCH_HTML, new URL('https://www.wmh1234.com/index.php/search?key=%E6%96%97%E7%BD%97'))
    );
    expect(searchCatalog.books[0]?.title).toBe('斗破苍穹');
    expect(searchCatalog.books[0]?.author).toBe('任翔,知音漫客');

    const chapters = parseWmh1234Chapters(DETAIL_HTML, '58735');
    expect(chapters.map((c) => c.title)).toEqual(['第1话', '第79话', '第80话']);
    expect(chapters[2]?.chapterNumber).toBe('80');

    expect(parseWmh1234ReaderRedirectUrl(INTERSTITIAL_HTML)).toBe(
      'https://reader.hqread.cc/r/NTg3MzUtNDA1NDU4OS0wODRmOTdjYmI2'
    );
    const pages = parseWmh1234ChapterPages(READER_HTML);
    expect(pages.map((p) => p.src)).toEqual([
      'https://wmh1234.wszwhg.net/kantu/239949/7498062/p1.webp?st=1&e=1798156800',
      'https://wmh1234.wszwhg.net/kantu/239949/7498062/p2.webp?st=2&e=1798156800',
    ]);
  });
});
