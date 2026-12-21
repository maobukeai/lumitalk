import { afterEach, assert, describe, expect, it, vi } from 'vitest';
import { resolveStoreChannelForSource } from '../../src/domain/storeCurator';
import {
  downloadBookBytes,
  fetchCatalog,
  normalizeBookSourceCatalogUrl,
  resolveBookItemDownloadUrl,
} from '../../src/infrastructure/bookSource/bookSourceClient';
import {
  clearComicPreviewCache,
  fetchComicChapterPreviewList,
  resolveOnlineComicChapterPages,
} from '../../src/infrastructure/bookSource/comicPreviewClient';
import { parseComicVolumeJsonBytes } from '../../src/infrastructure/documents/cbzParser';

const CATALOG_URL = 'https://comic.bh3.com/book';
const IMAGE_ROOT = 'https://act-webstatic.mihoyo.com/new_static_v2/comic';
const SOURCE = { id: 'mihoyo-bh3-official-comics', catalogUrl: CATALOG_URL };

function catalogCard(id: number, title: string): string {
  return `<a href="javascript:enterBookApp('${title}', '/book/${id}')">
    <div class='container-cover'><img src="${IMAGE_ROOT}/book_cover/${id}.jpg"></div>
    <div class='container-title'>${title}<div class='container-title-button'></div></div>
    <div class='container-description'>漫画 &amp; 短篇</div>
  </a>`;
}

const CATALOG_HTML = `${catalogCard(1007, '恩返篇')}
  <div class="extracomic">番外漫画</div>${catalogCard(1020, '武装人偶')}`;
const CHAPTER_LIST = JSON.stringify([
  { bookid: '1007', chapterid: '3', title: '第二话 重逢', page: '2' },
  { bookid: '1008', chapterid: '2', title: '另一部作品', page: '1' },
  { bookid: '1007', chapterid: '1', title: '第一话 封印', page: '2' },
]);

function chapterHtml(chapterId: string): string {
  const chapterRoot = `${IMAGE_ROOT}/book/1007/${chapterId}`;
  return `<img class = "lazy comic_img" data-original = ${chapterRoot}/0001.jpg>
    <img class="comic_img" data-original="https://example.org/new_static_v2/comic/book/1007/${chapterId}/0002.jpg">
    <img class="comic_img" data-original="${IMAGE_ROOT}/book/1008/${chapterId}/0002.jpg">
    <img class="comic_img" data-original="${chapterRoot}/0001.jpg">
    <img class="comic_img" data-original='${chapterRoot}/0002.jpg'>`;
}

function createFetch() {
  return vi.fn(async (url: string, init?: RequestInit) => {
    expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error' });
    expect(new Headers(init?.headers).has('authorization')).toBe(false);
    if (url === CATALOG_URL) return new Response(CATALOG_HTML);
    if (url === `${CATALOG_URL}/1007`) return new Response('<title>恩返篇—《崩坏3》IP站</title>');
    if (url === `${CATALOG_URL}/1007/get_chapter`) return new Response(CHAPTER_LIST);
    if (url === `${CATALOG_URL}/1007/1`) return new Response(chapterHtml('1'));
    if (url === `${CATALOG_URL}/1007/3`) return new Response(chapterHtml('3'));
    throw new Error(`unexpected request ${url}`);
  });
}

afterEach(clearComicPreviewCache);

describe('崩坏3 官方漫画源', () => {
  it('读取中文作品和官方封面，在晴语内按需预览完整章节列表和原图', async () => {
    const fetchImpl = createFetch();
    expect(normalizeBookSourceCatalogUrl(CATALOG_URL)).toBe(CATALOG_URL);
    const { catalog } = await fetchCatalog({ catalogUrl: CATALOG_URL, authType: 'none', fetchImpl });
    expect(resolveStoreChannelForSource(null, catalog)).toBe('comic');
    expect(catalog.categories.map(({ label }) => label)).toEqual(['主线', '番外']);
    expect(catalog.books[0]).toMatchObject({
      title: '恩返篇', comicLanguageTag: 'zh-cn', description: '漫画 & 短篇',
      coverUrl: `${IMAGE_ROOT}/book_cover/1007.jpg`,
    });

    const book = catalog.books[0];
    assert(book);
    const first = await fetchComicChapterPreviewList({ book, source: SOURCE, catalog, fetchImpl, limit: 1 });
    expect(first).toMatchObject({ isOnlineStream: true, totalCount: 2, nextOffset: 1 });
    expect(first.chapters[0]).toMatchObject({ id: '1', title: '第一话 封印', language: 'zh-cn', pagesCount: 2 });
    const next = await fetchComicChapterPreviewList({ book, source: SOURCE, catalog, fetchImpl, offset: 1 });
    expect(next).toMatchObject({ totalCount: 2, hasMoreChapters: false });
    expect(next.chapters.map(({ id }) => id)).toEqual(['3']);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([CATALOG_URL, `${CATALOG_URL}/1007/get_chapter`]);

    const chapter = next.chapters[0];
    assert(chapter);
    await expect(resolveOnlineComicChapterPages({ book, source: SOURCE, chapter, fetchImpl })).resolves.toEqual([
      { index: 0, src: `${IMAGE_ROOT}/book/1007/3/0001.jpg` },
      { index: 1, src: `${IMAGE_ROOT}/book/1007/3/0002.jpg` },
    ]);
  });

  it('拒绝带凭据的目录、外部作品地址和非法章节标识', async () => {
    const fetchImpl = createFetch();
    await expect(fetchCatalog({ catalogUrl: CATALOG_URL, authType: 'bearer', secret: 'test-secret', fetchImpl })).rejects.toThrow('仅支持匿名访问');
    expect(fetchImpl).not.toHaveBeenCalled();
    const { catalog } = await fetchCatalog({ catalogUrl: CATALOG_URL, authType: 'none', fetchImpl });
    const book = catalog.books[0];
    assert(book);
    const chapter = { index: 0, id: '../../chapter', title: '章节' };
    await expect(resolveOnlineComicChapterPages({ book, source: SOURCE, chapter, fetchImpl })).rejects.toThrow('章节地址无效');
    await expect(resolveOnlineComicChapterPages({
      protocol: 'bh3_html', book: { ...book, downloadUrl: 'https://example.org/book/1007' },
      source: SOURCE, chapter: { ...chapter, id: '1' }, fetchImpl,
    })).rejects.toThrow('作品地址无效');
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([CATALOG_URL]);
  });

  it('沿用现有在线漫画清单格式保存作品，并保留真实图页引用', async () => {
    const fetchImpl = createFetch();
    const { catalog } = await fetchCatalog({ catalogUrl: CATALOG_URL, authType: 'none', fetchImpl });
    const book = catalog.books[0];
    assert(book);
    const url = resolveBookItemDownloadUrl(CATALOG_URL, catalog, book);
    const { bytes } = await downloadBookBytes({ url, catalogUrl: CATALOG_URL, format: 'comic', authType: 'none', fetchImpl });
    const parsed = parseComicVolumeJsonBytes(bytes, '恩返篇.comic.json');
    expect(parsed).toMatchObject({ bookTitle: '恩返篇', totalRealChapters: 2 });
    expect(parsed.chapters[0]?.content).toContain(`${IMAGE_ROOT}/book/1007/1/0001.jpg`);
  });
});
