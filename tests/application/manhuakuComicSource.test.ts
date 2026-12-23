import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchCatalog } from '../../src/infrastructure/bookSource/bookSourceClient';
import {
  detectComicPreviewProtocol,
  fetchComicChapterPreviewList,
  resolveOnlineComicChapterPages,
} from '../../src/infrastructure/bookSource/comicPreviewClient';
import { resolveMainlandComicDevUrl } from '../../src/infrastructure/bookSource/mainlandComicWebTransport';
import { MANHUAKU_CATALOG_URL } from '../../src/infrastructure/bookSource/manhuakuComicSource';

const ORIGIN = 'https://www.manhuaku.com.cn';
const series = '2327a7fb1b13402caafe1c19c76472bc';
const cdn = `https://image1.manhuaku.com.cn/mh/${series}`;
const source = { id: 'manhuaku-zh-serials', catalogUrl: MANHUAKU_CATALOG_URL, mediaKind: 'comic' } as const;
const workUrl = `${ORIGIN}/comic/442.html`;
const readerUrl = `${ORIGIN}/chapter/442-42803.html`;
const readerPage = (page: number) => `${cdn}/1.%E5%A7%90%E5%A7%901/${page}.webp`;

const catalogHtml = `
  <a class="book" href="/comic/442.html">
    <div class="thumb" style="background-image:url('${cdn}/cover.webp')"></div>
    <h3>一人之下</h3>
  </a>
  <a class="book" href="/comic/115.html">
    <div class="thumb" style="background-image:url('https://other.example/mh/${series}/cover.webp')"></div>
    <h3>未确认的作品</h3>
  </a>
  <a href="https://outside.example/categories?page=2">下一页</a>
  <a href="/categories?page=2">下一页</a>`;
const detailHtml = `
  <meta property="og:image" content="${cdn}/cover.webp">
  <a class="btn" id="readBtn" href="/chapter/442-81133.html">开始阅读</a>
  <a href="/chapter/442-42803.html">从第一章开始阅读</a>`;
const readerHtml = `
  <a href="/chapter/442-42810.html">回复</a>
  <div class="drawer-list">
    <a href="/chapter/442-42803.html" class="active">1.姐姐1</a>
    <a href="/chapter/442-42804.html">第2话 姐姐&amp;兄弟</a>
    <a href="/chapter/182-42805.html">其他作品章节</a>
  </div>
  <img class="chapter-image" data-src="${cdn}/1.姐姐1/2.webp" src="/resource/loading.gif">
  <img class="chapter-image" src="${cdn}/1.姐姐1/1.webp">
  <img src="${cdn}/cover.webp">`;

afterEach(() => vi.unstubAllGlobals());

describe('漫画库 中文连载', () => {
  it('follows the public catalog pagination, then reads the complete chapter list and reuses its HTML for the first chapter', async () => {
    const fetchImpl = vi.fn(async (address: string) => {
      if (address === MANHUAKU_CATALOG_URL) return new Response(catalogHtml);
      if (address === `${ORIGIN}/categories?page=2`) {
        return new Response(catalogHtml.replace('一人之下', '狐妖小红娘').replace('/comic/442.html', '/comic/1653.html'));
      }
      if (address === workUrl) return new Response(detailHtml);
      if (address === readerUrl) return new Response(readerHtml);
      throw new Error(`unexpected request ${address}`);
    });

    const { catalog } = await fetchCatalog({ catalogUrl: MANHUAKU_CATALOG_URL, authType: 'none', fetchImpl });
    expect(catalog.protocol).toBe('manhuaku_html');
    expect(catalog.books).toHaveLength(1);
    expect(catalog.nextPageUrl).toBe(`${ORIGIN}/categories?page=2`);
    expect(catalog.searchUrlTemplate).toBe(`${ORIGIN}/search?query={searchTerms}`);
    const next = await fetchCatalog({ catalogUrl: catalog.nextPageUrl!, authType: 'none', fetchImpl });
    expect(next.catalog.books[0]?.title).toBe('狐妖小红娘');
    expect(next.catalog.nextPageUrl).toBeUndefined();

    const book = catalog.books[0]!;
    expect(detectComicPreviewProtocol(book, source, catalog)).toBe('manhuaku_html');
    const first = await fetchComicChapterPreviewList({ book, source, catalog, fetchImpl, limit: 1, forceRefresh: true });
    expect(first).toMatchObject({ chapters: [{ id: '42803', title: '1.姐姐1', index: 0 }], totalCount: 2, nextOffset: 1 });
    const second = await fetchComicChapterPreviewList({ book, source, catalog, fetchImpl, offset: first.nextOffset });
    expect(second.chapters[0]).toMatchObject({ index: 1, id: '42804', title: '第2话 姐姐&兄弟' });

    const pages = await resolveOnlineComicChapterPages({ book, source, chapter: first.chapters[0]!, fetchImpl });
    expect(pages).toEqual([{ index: 0, src: readerPage(1) }, { index: 1, src: readerPage(2) }]);
    expect(fetchImpl.mock.calls.map(([address]) => address)).toEqual([
      MANHUAKU_CATALOG_URL, `${ORIGIN}/categories?page=2`, workUrl, readerUrl,
    ]);
  });

  it('rejects nonpublic relay routes and pages from a different work', async () => {
    vi.stubGlobal('window', { location: { hostname: 'localhost', origin: 'http://localhost:8091' } });
    vi.stubGlobal('document', {});
    vi.stubGlobal('__DEV__', true);
    expect(resolveMainlandComicDevUrl(MANHUAKU_CATALOG_URL)).toContain('/__dev_opds_proxy?url=');
    expect(resolveMainlandComicDevUrl(readerUrl)).toContain('/__dev_opds_proxy?url=');
    expect(resolveMainlandComicDevUrl(`${ORIGIN}/search?query=一人`)).toContain('/__dev_opds_proxy?url=');
    expect(resolveMainlandComicDevUrl(`${ORIGIN}/search?token=secret`)).toBeUndefined();
    expect(resolveMainlandComicDevUrl(`${ORIGIN}/categories?category=3&token=secret`)).toBeUndefined();
    expect(resolveMainlandComicDevUrl(`${ORIGIN}/categories?category=4`)).toBeUndefined();
    expect(resolveMainlandComicDevUrl(readerUrl, { method: 'POST' })).toBeUndefined();
    const { catalog } = await fetchCatalog({ catalogUrl: MANHUAKU_CATALOG_URL, authType: 'none', fetchImpl: async () => new Response(catalogHtml) });
    await expect(resolveOnlineComicChapterPages({
      book: catalog.books[0]!, source, chapter: { id: '42803', index: 0, title: '1.姐姐1' },
      fetchImpl: async () => new Response(readerHtml.replaceAll(series, '88888888888888888888888888888888')),
      forceRefresh: true,
    })).rejects.toThrow('其他作品的页图');
  });
});
