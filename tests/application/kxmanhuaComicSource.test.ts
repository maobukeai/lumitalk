import { describe, expect, it, vi } from 'vitest';

import { CURATED_COMIC_SOURCE_PRESETS } from '../../src/content/curatedBookSources';
import { fetchCatalog, searchOpdsCatalog, downloadBookBytes } from '../../src/infrastructure/bookSource/bookSourceClient';
import {
  detectComicPreviewProtocol,
  fetchComicChapterPreviewList,
  resolveOnlineComicChapterPages,
} from '../../src/infrastructure/bookSource/comicPreviewClient';
import {
  buildKxManhuaChapterUrl,
  isKxManhuaCatalogUrl,
  isKxManhuaImageUrl,
  parseKxManhuaChapterPages,
  parseKxManhuaChapters,
  parseKxManhuaCatalog,
  KXMANHUA_ADULT_CATALOG_URL,
} from '../../src/infrastructure/bookSource/kxmanhuaComicSource';

const source = { id: 'kxmanhua-18-cn', catalogUrl: KXMANHUA_ADULT_CATALOG_URL, mediaKind: 'comic' } as const;
const workUrl = 'https://kxmanhua.com/manga/7063';
const firstChapterUrl = buildKxManhuaChapterUrl('7063', '173592');
const latestChapterUrl = buildKxManhuaChapterUrl('7063', '175509');
const page1 = 'https://img.imh99.top/webtoon/content/4081/116330/000_1797823017851.webp';
const page2 = 'https://img.imh99.top/webtoon/content/4081/116330/001_1797823017851.webp';

const listingHtml = [
  '<div class="product__item">',
  '<div class="product__item__pic set-bg" data-setbg="https://img.imh99.top/webtoon/cover-image/2344_1750036972140.webp"></div>',
  '<h6><a href="/manga/7063" title="漫画无人岛之主">无人岛之主</a></h6>',
  '</div>',
  '<a href="/manga/library?type=2&amp;complete=1&amp;page=2&amp;orderby=1">下一页</a>',
].join('');

const workHtml = [
  '<h1>无人岛之主</h1>',
  '<a href="/manga/7063/detail/173592">开始阅读</a>',
  '<a href="/manga/7063/detail/175509">第18话</a>',
  '<a href="/manga/7063/detail/173592">第1话</a>',
].join('');

function chapterHtml(images: string[]): string {
  return images.map((image) => '<img class="chapter-image" src="' + image + '">').join('');
}

function makeFetch() {
  return vi.fn(async (url: string) => {
    if (url === KXMANHUA_ADULT_CATALOG_URL || url.includes('/manga/search?keyword=')) {
      return new Response(listingHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    if (url === workUrl) return new Response(workHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (url === firstChapterUrl || url === latestChapterUrl) {
      return new Response(chapterHtml([page1, page2]), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    throw new Error('unexpected request ' + url);
  });
}

describe('开心看漫画简中成人条漫源', () => {
  it('parses the simplified adult catalog, search route, pagination, and safe image URLs', async () => {
    expect(isKxManhuaCatalogUrl(new URL(KXMANHUA_ADULT_CATALOG_URL))).toBe(true);
    expect(isKxManhuaCatalogUrl(new URL(KXMANHUA_ADULT_CATALOG_URL.replace('type=2', 'type=1')))).toBe(false);
    expect(isKxManhuaImageUrl(new URL(page1))).toBe(true);
    expect(isKxManhuaImageUrl(new URL('https://evil.example/webtoon/content/4081/116330/000_1.webp'))).toBe(false);

    const catalog = parseKxManhuaCatalog(listingHtml, new URL(KXMANHUA_ADULT_CATALOG_URL));
    expect(catalog).toMatchObject({
      protocol: 'kxmanhua_html',
      nextPageUrl: expect.stringContaining('page=2'),
      books: [{
        id: 'kxmanhua-7063',
        title: '无人岛之主',
        comicLanguageTag: 'zh-CN',
        downloadUrl: workUrl,
      }],
    });
    expect(catalog.searchUrlTemplate).toContain('/manga/search?keyword={searchTerms}');

    const fetchImpl = makeFetch();
    const fetched = await fetchCatalog({ catalogUrl: KXMANHUA_ADULT_CATALOG_URL, authType: 'none', fetchImpl });
    const searched = await searchOpdsCatalog({
      catalogUrl: KXMANHUA_ADULT_CATALOG_URL,
      searchUrlTemplate: fetched.catalog.searchUrlTemplate!,
      query: '无人岛之主',
      authType: 'none',
      fetchImpl,
    });
    expect(searched.catalog.books[0]?.title).toBe('无人岛之主');
  });

  it('lists chapters, reads page images, and builds a full comic download manifest', async () => {
    const entries = parseKxManhuaChapters(workHtml, '7063');
    expect(entries).toEqual([
      { id: '175509', title: '第18话', chapterNumber: '18' },
      { id: '173592', title: '第1话', chapterNumber: '1' },
    ]);
    expect(parseKxManhuaChapterPages(chapterHtml([page1, page2]), latestChapterUrl, '7063')).toEqual([
      { index: 0, src: page1, alt: '第 1 页' },
      { index: 1, src: page2, alt: '第 2 页' },
    ]);

    const fetchImpl = makeFetch();
    const initial = await fetchCatalog({ catalogUrl: KXMANHUA_ADULT_CATALOG_URL, authType: 'none', fetchImpl });
    const book = initial.catalog.books[0]!;
    expect(detectComicPreviewProtocol(book, source, initial.catalog)).toBe('kxmanhua_html');
    const chapterList = await fetchComicChapterPreviewList({ book, source, catalog: initial.catalog, fetchImpl, forceRefresh: true });
    expect(chapterList).toMatchObject({
      totalCount: 2,
      chapters: [{ id: '175509', chapterNumber: '18', language: 'zh-CN' }, { id: '173592', chapterNumber: '1' }],
    });
    const pages = await resolveOnlineComicChapterPages({
      protocol: 'kxmanhua_html', book, source, chapter: chapterList.chapters[0]!, fetchImpl, forceRefresh: true,
    });
    expect(pages.map((page) => page.src)).toEqual([page1, page2]);

    const downloaded = await downloadBookBytes({
      url: workUrl,
      format: 'comic',
      authType: 'none',
      catalogUrl: KXMANHUA_ADULT_CATALOG_URL,
      fetchImpl,
    });
    const payload = JSON.parse(new TextDecoder().decode(downloaded.bytes));
    expect(payload.chapters.map((chapter: { chapterTitle: string }) => chapter.chapterTitle)).toEqual(['第1话', '第18话']);
    expect(payload.chapters[1].pages).toHaveLength(2);
  });

  it('is listed under adult 18+ with the premium badge', () => {
    const preset = CURATED_COMIC_SOURCE_PRESETS.find((entry) => entry.id === 'kxmanhua-18-cn');
    expect(preset).toMatchObject({
      adult: true,
      requireAgeConfirmation: true,
      bookQuality: 'premium',
      adapterStatus: 'ready',
      language: 'zh',
    });
  });
});
