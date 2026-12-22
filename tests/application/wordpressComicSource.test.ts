import { describe, expect, it, vi } from 'vitest';

import { CURATED_COMIC_SOURCE_PRESETS } from '../../src/content/curatedBookSources';
import { fetchCatalog, searchOpdsCatalog, downloadBookBytes } from '../../src/infrastructure/bookSource/bookSourceClient';
import {
  detectComicPreviewProtocol,
  fetchComicChapterPreviewList,
  resolveOnlineComicChapterPages,
} from '../../src/infrastructure/bookSource/comicPreviewClient';
import {
  buildWordPressComicPostApiUrl,
  isWordPressComicCatalogUrl,
  parseWordPressComicPages,
  WORDPRESS_COMIC_CATALOG_URL,
} from '../../src/infrastructure/bookSource/wordpressComicSource';

const source = { id: '177-comic-18-cn', catalogUrl: WORDPRESS_COMIC_CATALOG_URL, mediaKind: 'comic' } as const;
const post = {
  id: 7315,
  date: '2026-12-22T10:14:16',
  link: 'https://www.177picyy.com/sample-gallery/',
  categories: [30],
  title: { rendered: '简体中文测试图集' },
  excerpt: { rendered: '<p>简体中文成人漫画完整测试页。</p>' },
  content: {
    rendered: [
      '<figure><img data-orig-file="https://img.177picyy.com/001.jpg" src="https://img.177picyy.com/thumb-001.jpg"></figure>',
      '<img data-lazy-src="https://img.177picyy.com/002.webp">',
      '<img src="https://other.example/not-allowed.jpg">',
    ].join(''),
  },
  _embedded: { 'wp:featuredmedia': [{ source_url: 'https://img.177picyy.com/cover.jpg' }] },
};
const catalog = [post];
const postApiUrl = buildWordPressComicPostApiUrl(String(post.id));

function makeFetch() {
  return vi.fn(async (url: string) => {
    if (url === WORDPRESS_COMIC_CATALOG_URL) {
      return new Response(JSON.stringify(catalog), {
        headers: { 'Content-Type': 'application/json', 'X-WP-Total': '82', 'X-WP-TotalPages': '3' },
      });
    }
    if (url === `${WORDPRESS_COMIC_CATALOG_URL.replace('&page=1', '&page=1&search=%E7%AE%80%E4%BD%93')}`) {
      return new Response(JSON.stringify(catalog), { headers: { 'Content-Type': 'application/json' } });
    }
    if (url === postApiUrl) return new Response(JSON.stringify(post), { headers: { 'Content-Type': 'application/json' } });
    throw new Error(`unexpected request ${url}`);
  });
}

describe('177 漫画简中成人图集源', () => {
  it('parses the adult Chinese catalog, total count, pagination, and rejects unrelated post/image hosts', async () => {
    expect(isWordPressComicCatalogUrl(new URL(WORDPRESS_COMIC_CATALOG_URL))).toBe(true);
    expect(isWordPressComicCatalogUrl(new URL(WORDPRESS_COMIC_CATALOG_URL.replace('categories=30', 'categories=1')))).toBe(false);
    expect(parseWordPressComicPages(post)).toMatchObject([
      { index: 0, src: 'https://img.177picyy.com/001.jpg' },
      { index: 1, src: 'https://img.177picyy.com/002.webp' },
    ]);
    expect(parseWordPressComicPages(post)).toHaveLength(2);

    const fetchImpl = makeFetch();
    const result = await fetchCatalog({ catalogUrl: WORDPRESS_COMIC_CATALOG_URL, authType: 'none', fetchImpl });
    expect(result.catalog).toMatchObject({
      protocol: 'wordpress_comic',
      sourceName: '177 漫画 18+（简体中文）',
      totalResults: 82,
      nextPageUrl: expect.stringContaining('page=2'),
      books: [{ title: '简体中文测试图集', chapterCount: 1, comicLanguageTag: 'zh-CN', downloadUrl: postApiUrl }],
    });
  });

  it('supports remote title search, complete gallery preview, reading, and comic download payloads', async () => {
    const fetchImpl = makeFetch();
    const initial = await fetchCatalog({ catalogUrl: WORDPRESS_COMIC_CATALOG_URL, authType: 'none', fetchImpl });
    const searched = await searchOpdsCatalog({
      catalogUrl: WORDPRESS_COMIC_CATALOG_URL,
      searchUrlTemplate: initial.catalog.searchUrlTemplate!,
      query: '简体',
      authType: 'none',
      fetchImpl,
    });
    expect(searched.catalog.books[0]?.title).toBe('简体中文测试图集');

    const book = initial.catalog.books[0]!;
    expect(detectComicPreviewProtocol(book, source, initial.catalog)).toBe('wordpress_comic');
    const chapterList = await fetchComicChapterPreviewList({ book, source, catalog: initial.catalog, fetchImpl, forceRefresh: true });
    expect(chapterList).toMatchObject({ totalCount: 1, chapters: [{ id: '7315', pagesCount: 2, language: 'zh-CN' }] });
    const pages = await resolveOnlineComicChapterPages({
      protocol: 'wordpress_comic', book, source, chapter: chapterList.chapters[0]!, fetchImpl, forceRefresh: true,
    });
    expect(pages.map((page) => page.src)).toEqual([
      'https://img.177picyy.com/001.jpg',
      'https://img.177picyy.com/002.webp',
    ]);
    const downloaded = await downloadBookBytes({ url: postApiUrl, format: 'comic', authType: 'none', catalogUrl: WORDPRESS_COMIC_CATALOG_URL, fetchImpl });
    const payload = JSON.parse(new TextDecoder().decode(downloaded.bytes));
    expect(payload.chapters[0].pages).toHaveLength(2);
  });

  it('is listed as an adult source and uses the premium quality badge animation', () => {
    const preset = CURATED_COMIC_SOURCE_PRESETS.find((entry) => entry.id === '177-comic-18-cn');
    expect(preset).toMatchObject({ adult: true, requireAgeConfirmation: true, bookQuality: 'premium', adapterStatus: 'ready' });
  });
});
