import { describe, expect, it, vi } from 'vitest';
import { BookSourceCatalogSchema } from '../../src/domain/schemas';
import { resolveBuiltinSearchUrlTemplate } from '../../src/infrastructure/bookSource/builtinSearchTemplates';
import { resolveMainlandComicDevUrl } from '../../src/infrastructure/bookSource/mainlandComicWebTransport';
import {
  buildWmanhuaChaptersApiUrl,
  buildWmanhuaChapterUrl,
  buildWmanhuaWorkUrl,
  isWmanhuaCatalogUrl,
  isWmanhuaImageUrl,
  isWmanhuaPublicPageUrl,
  parseWmanhuaCatalog,
  parseWmanhuaChapterPages,
  parseWmanhuaChaptersHtml,
  parseWmanhuaChaptersJson,
  resolveWmanhuaWorkId,
  WMANHUA_CATALOG_URL,
  WMANHUA_SEARCH_URL_TEMPLATE,
} from '../../src/infrastructure/bookSource/wmanhuaComicSource';

const LIST_HTML = `
  <section class="catalog">
    <a class="book" href="/comic/3307.html">
      <div class="thumb" role="img" aria-label="斗罗大陆 5 重生唐三" style="background-image:url('https://image4.wmanhua.com/mh/abc123/cover.webp')"></div>
      <h3>斗罗大陆 5 重生唐三</h3>
    </a>
    <a class="book" href="/comic/9098.html">
      <div class="thumb" role="img" aria-label="我的模拟长生路" style="background-image:url('https://image4.wmanhua.com/mh/def456/cover.webp')"></div>
      <h3>我的模拟长生路</h3>
    </a>
  </section>
  <nav class="pager">
    <input type="number" class="pager-input" value="1" min="1" max="48">
    <span>/ 48 页</span>
  </nav>
`;

const CHAPTERS_JSON = JSON.stringify({
  code: 0,
  message: '',
  data: {
    chapters: [
      { id: 944053, contentId: 3307, chapterName: '1.序章' },
      { id: 1059672, contentId: 3307, chapterName: '314 超级拍卖会' },
    ],
  },
});

const CHAPTERS_HTML = `
  <div id="chaptersList">
    <a href="/chapter/3307-1059672.html">314 超级拍卖会</a>
    <a href="/chapter/3307-1058472.html">313 影魔</a>
  </div>
`;

const READER_HTML = `
  <script>
    var totalPages = parseInt('3');
    var imgBaseUrl = 'https://image4.wmanhua.com/mh/abc123/' + ('uuid-ch-1' || '314 超级拍卖会') + '/';
  </script>
`;

describe('wmanhuaComicSource（W漫画 · 国漫直读）', () => {
  it('严格校验国漫目录、详情/章节接口、搜索模板与图床白名单', () => {
    expect(isWmanhuaCatalogUrl(new URL(WMANHUA_CATALOG_URL))).toBe(true);
    expect(isWmanhuaCatalogUrl(new URL('https://www.wmanhua.com/sort?page=48&order=desc&category=3'))).toBe(true);
    expect(isWmanhuaCatalogUrl(new URL('https://www.wmanhua.com/search?query=斗罗&page=1'))).toBe(true);
    expect(isWmanhuaCatalogUrl(new URL('https://www.wmanhua.com/sort?page=1&category=1'))).toBe(false);
    expect(isWmanhuaPublicPageUrl(new URL(buildWmanhuaWorkUrl('3307')))).toBe(true);
    expect(isWmanhuaPublicPageUrl(new URL(buildWmanhuaChaptersApiUrl('3307')))).toBe(true);
    expect(isWmanhuaPublicPageUrl(new URL(buildWmanhuaChapterUrl('3307', '1059672')))).toBe(true);
    expect(isWmanhuaImageUrl(new URL('https://image4.wmanhua.com/mh/abc123/1.webp'))).toBe(true);
    expect(isWmanhuaImageUrl(new URL('https://evil.example.com/mh/abc123/1.webp'))).toBe(false);
    expect(resolveBuiltinSearchUrlTemplate(WMANHUA_CATALOG_URL)).toBe(WMANHUA_SEARCH_URL_TEMPLATE);

    vi.stubGlobal('__DEV__', true);
    vi.stubGlobal('window', { location: { hostname: 'localhost', origin: 'http://localhost:8081' } });
    vi.stubGlobal('document', {});
    expect(
      resolveMainlandComicDevUrl('https://www.wmanhua.com/comic/3307', { method: 'POST' })
    ).toBe('http://localhost:8081/__dev_opds_proxy?url=https%3A%2F%2Fwww.wmanhua.com%2Fcomic%2F3307');
    vi.unstubAllGlobals();
  });

  it('解析国漫列表、分页、JSON/HTML 章节与阅读页图片序列', () => {
    const catalog = BookSourceCatalogSchema.parse(parseWmanhuaCatalog(LIST_HTML, new URL(WMANHUA_CATALOG_URL)));
    expect(catalog.protocol).toBe('wmanhua_html');
    expect(catalog.books.map((b) => b.title)).toEqual(['斗罗大陆 5 重生唐三', '我的模拟长生路']);
    expect(catalog.books[0]?.coverUrl).toBe('https://image4.wmanhua.com/mh/abc123/cover.webp');
    expect(catalog.nextPageUrl).toBe('https://www.wmanhua.com/sort?page=2&order=desc&category=3');
    expect(resolveWmanhuaWorkId(WMANHUA_CATALOG_URL, catalog.books[0]!)).toBe('3307');

    const jsonChapters = parseWmanhuaChaptersJson(CHAPTERS_JSON, '3307');
    expect(jsonChapters.map((c) => c.title)).toEqual(['1.序章', '314 超级拍卖会']);
    expect(jsonChapters[1]?.chapterNumber).toBe('314');

    const htmlChapters = parseWmanhuaChaptersHtml(CHAPTERS_HTML, '3307');
    expect(htmlChapters.map((c) => c.id)).toEqual(['1059672', '1058472']);

    const pages = parseWmanhuaChapterPages(READER_HTML);
    expect(pages.map((p) => p.src)).toEqual([
      'https://image4.wmanhua.com/mh/abc123/uuid-ch-1/1.webp',
      'https://image4.wmanhua.com/mh/abc123/uuid-ch-1/2.webp',
      'https://image4.wmanhua.com/mh/abc123/uuid-ch-1/3.webp',
    ]);
  });
});
