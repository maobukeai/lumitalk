import { describe, expect, it, vi } from 'vitest';

import { fetchCatalog, fetchNextCatalogPage } from '../../src/infrastructure/bookSource/bookSourceClient';
import {
  detectComicPreviewProtocol,
  fetchComicChapterPreviewList,
  resolveOnlineComicChapterPages,
} from '../../src/infrastructure/bookSource/comicPreviewClient';
import {
  MANHUAZHIJIA_CATALOG_URL,
  parseManhuazhijiaPages,
  parseManhuazhijiaWorkPage,
} from '../../src/infrastructure/bookSource/manhuazhijiaComicSource';

const source = { id: 'manhuazhijia-guoman', catalogUrl: MANHUAZHIJIA_CATALOG_URL, mediaKind: 'comic' } as const;
const workUrl = 'https://www.manhuazhijia.cc/comic/douluodaluiijueshitangmen';
const imageBase = 'https://s2.bzcdn.net/scomic/douluodaluiijueshitangmen-shenmanjun/0/1-1rve';
const page2Url = 'https://www.manhuazhijia.cc/category?theme=%E5%85%A8%E9%83%A8&region=%E5%9B%BD%E6%BC%AB&page=2';
const newWorkUrl = 'https://www.manhuazhijia.cc/comic/jueshishenhuangqiwendongman';
const newWorkCdn = 'https://s2.bzcdn.net/scomic/jueshishenhuang-miguyuedu/0/1-rng/1.jpg';
const catalogPage = `
  <a href="/comic/douluodaluiijueshitangmen" class="comics-card"><p class="title">斗罗大陆 II 绝世唐门</p></a>
  <a href="/category?theme=全部&amp;region=国漫&amp;page=2" class="page-btn">下一页</a>`;
const nextCatalogPage = `
  <a href="/comic/jueshishenhuangqiwendongman" class="comics-card"><p class="title">绝世神皇 &amp;#40奇文动漫&amp;#41</p></a>
  <a href="/category?theme=全部&amp;region=国漫&amp;page=1" class="page-btn">上一页</a>`;
const readerHeading = (title: string) => `<div id="topBar"><a href="/comic/157472">返回</a><div class="title">${title}</div></div>`;
const chapterHtml = `
  <h1>斗罗大陆 II 绝世唐门</h1>
  <a href="/chapter/8694402" class="action-btn">开始阅读</a>
  <div class="chapters-grid" id="chapterGrid">
    <a href="/chapter/8693808" class="chapter-item" title="595 龙雩集舞刀法">595 龙雩集舞刀法</a>
    <a href="/chapter/8694401" class="chapter-item">第2话 史莱克 &amp; 唐门</a>
    <a href="/chapter/8694402" class="chapter-item" title="1 灵眸少年">1 灵眸少年</a>
    <a href="/chapter/8694402" class="chapter-item" title="重复链接">重复链接</a>
  </div>`;
const pageHtml = `
  ${readerHeading('斗罗大陆 II 绝世唐门')}
  <div id="reader-container">
    <img src="${imageBase}/1.jpg" referrerpolicy="no-referrer" class="manga-img active" data-index="0" alt="P1">
    <img src="data:image/gif;base64,AAAA" data-src="${imageBase}/2.jpg" class="manga-img " data-index="1" alt="P2">
    <img src="data:image/gif;base64,AAAA" data-src="https://static-tw.baozimh.com/cover/recommendation.jpg" class="manga-img " data-index="2" alt="P3">
  </div>`;

describe('漫画之家在线漫画源', () => {
  it('opens an approved Chinese comic from the source catalog and resolves its chosen episode in-app', async () => {
    const fetchImpl = vi.fn(async (address: string) => {
      if (address === workUrl) return new Response(chapterHtml);
      if (address === source.catalogUrl) return new Response(catalogPage);
      if (address.endsWith('/chapter/8694402')) return new Response(pageHtml);
      throw new Error(`unexpected request: ${address}`);
    });
    const { catalog } = await fetchCatalog({ catalogUrl: source.catalogUrl, authType: 'none', fetchImpl });
    expect(catalog.books).toHaveLength(1);
    expect(catalog.nextPageUrl).toBe(page2Url);
    expect(catalog.searchUrlTemplate).toBeUndefined();
    const book = catalog.books.find(({ downloadUrl }) => downloadUrl === workUrl)!;
    expect(book.comicLanguageTag).toBe('zh-CN');
    expect(detectComicPreviewProtocol(book, source, catalog)).toBe('manhuazhijia_html');
    expect(detectComicPreviewProtocol({ ...book, downloadUrl: 'https://other.example/comic/unverified-series' }, source, catalog)).toBeNull();

    const first = await fetchComicChapterPreviewList({ book, source, catalog, fetchImpl, limit: 1, forceRefresh: true });
    expect(first).toMatchObject({
      chapters: [{ id: '8694402', title: '1 灵眸少年', chapterNumber: '1', index: 0 }],
      totalCount: 2,
      isOnlineStream: true,
      hasMoreChapters: true,
      nextOffset: 1,
    });
    const second = await fetchComicChapterPreviewList({ book, source, catalog, fetchImpl, offset: first.nextOffset, limit: 1 });
    expect(second.chapters[0]).toMatchObject({ id: '8694401', title: '第2话 史莱克 & 唐门', index: 1 });
    const pages = await resolveOnlineComicChapterPages({ book, source, chapter: first.chapters[0]!, fetchImpl });
    expect(pages).toEqual([{ index: 0, src: `${imageBase}/1.jpg` }, { index: 1, src: `${imageBase}/2.jpg` }]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl).toHaveBeenNthCalledWith(2, workUrl, expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
  });

  it('stops with an explicit error if the source returns another work or unverified image hosts', () => {
    const { work } = parseManhuazhijiaWorkPage(chapterHtml, workUrl);
    expect(() => parseManhuazhijiaPages(
      pageHtml.replace('douluodaluiijueshitangmen-shenmanjun', 'meishaonianbangjiashijian-aojianyixi2'), work,
    )).toThrow('当前作品不符');
    expect(() => parseManhuazhijiaPages(pageHtml.replaceAll('s2.bzcdn.net', 'example.com'), work))
      .toThrow('未返回可读的正文图片');
  });

  it('reads the separately published comic image directory with the same exact work check', () => {
    const url = 'https://www.manhuazhijia.cc/comic/touxingjiuyuetian';
    const page = 'https://s1.bzcdn.net/fcomic/touxingjiuyuetian-zhouhongbingongzuoshi/0/0-ejrn/1.jpg';
    const { work } = parseManhuazhijiaWorkPage(chapterHtml.replace('斗罗大陆 II 绝世唐门', '偷星九月天'), url);
    const reader = `${readerHeading('偷星九月天')}<img class="manga-img" src="${page}" alt="P1">`;
    expect(parseManhuazhijiaPages(reader, work)).toEqual([{ index: 0, src: page }]);
    expect(() => parseManhuazhijiaPages(reader.replace('touxingjiuyuetian-zhouhongbingongzuoshi', 'touxingjiuyuetian-other'), work))
      .toThrow('当前作品不符');
  });

  it('paginates to an unfamiliar work and checks its reader against the published cover and chapter listing', async () => {
    const newReaderUrl = 'https://www.manhuazhijia.cc/chapter/443322';
    const fetchImpl = vi.fn(async (address: string) => {
      if (address === page2Url) return new Response(nextCatalogPage);
      if (address === newWorkUrl) return new Response(`
        <h1>绝世神皇 - 奇文动漫</h1>
        <div class="cover-wrapper"><img src="https://static-tw.baozimh.com/cover/jueshishenhuang-miguyuedu.jpg?w=285"></div>
        <a href="/chapter/443322" class="chapter-item">第一话</a>`);
      if (address === newReaderUrl) return new Response(`${readerHeading('绝世神皇 - 奇文动漫')}<img class="manga-img" src="${newWorkCdn}">`);
      throw new Error(`unexpected request: ${address}`);
    });
    const { catalog } = await fetchNextCatalogPage({
      catalogUrl: source.catalogUrl, nextPageUrl: page2Url, authType: 'none', fetchImpl,
    });
    expect(catalog.nextPageUrl).toBeUndefined();
    const book = catalog.books[0]!;
    expect(book.id).toBe('manhuazhijia-jueshishenhuangqiwendongman');
    expect(book.title).toBe('绝世神皇 (奇文动漫)');
    expect(book.comicLanguageTag).toBeUndefined();
    const pages = await resolveOnlineComicChapterPages({
      book, source, chapter: { id: '443322', index: 0, title: '第一话' }, fetchImpl,
    });
    expect(pages).toEqual([{ index: 0, src: newWorkCdn }]);
    await expect(resolveOnlineComicChapterPages({
      book, source, chapter: { id: '992233', index: 0, title: '第一话' }, fetchImpl,
    })).rejects.toThrow('未在当前作品中找到该章节');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});
