import { describe, expect, it } from 'vitest';
import {
  MANHUAUO_CATALOG_URL,
  buildManhuauoChapterUrl,
  buildManhuauoWorkUrl,
  isManhuauoCatalogUrl,
  normalizeManhuauoImageUrl,
  parseManhuauoCatalog,
  parseManhuauoChapterPages,
  parseManhuauoChapters,
  resolveManhuauoWorkId,
} from '../../src/infrastructure/bookSource/manhuauoComicSource';
import { normalizeBookSourceCatalogUrl } from '../../src/infrastructure/bookSource/bookSourceClient';

describe('新增条漫与短篇漫画源适配器（喵趣漫画）', () => {
  it('normalizeBookSourceCatalogUrl 不会给喵趣漫画追加 /catalog.json', () => {
    expect(normalizeBookSourceCatalogUrl(MANHUAUO_CATALOG_URL)).not.toContain('catalog.json');
    expect(normalizeBookSourceCatalogUrl('https://www.manhuauo.com/search.html?wd=%E6%B5%B7%E8%B4%BC')).not.toContain('catalog.json');
  });

  it('校验 URL 白名单、解析列表/搜索/章节并过滤「开始阅读」按钮', () => {
    const url = new URL(MANHUAUO_CATALOG_URL);
    expect(isManhuauoCatalogUrl(url)).toBe(true);
    expect(isManhuauoCatalogUrl(new URL('https://www.manhuauo.com/type/cate/%E7%9F%AD%E7%AF%87.html?page=2'))).toBe(true);
    expect(isManhuauoCatalogUrl(new URL('https://www.manhuauo.com/search.html?wd=%E6%B5%B7%E8%B4%BC'))).toBe(true);
    expect(isManhuauoCatalogUrl(new URL('https://www.manhuauo.com/search.html?keyword=test'))).toBe(false);
    expect(normalizeManhuauoImageUrl('/uploads/covers/5/4566/a.jpg')).toBe('https://www.manhuauo.com/uploads/covers/5/4566/a.jpg');
    expect(normalizeManhuauoImageUrl('https://evil.example/a.jpg')).toBeUndefined();

    const catalog = parseManhuauoCatalog(`
      <li class="mg-vod-item">
        <div class="mg-vod-cover">
          <a class="mg-vod-thumb" href="/comic/15271.html" title="测试条漫" data-original="/uploads/covers/5/4566/a.jpg"></a>
        </div>
      </li>
      <a href="?page=2">2</a>
      <a href="?page=425">425</a>
    `, url);
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.coverUrl).toBe('https://www.manhuauo.com/uploads/covers/5/4566/a.jpg');
    expect(catalog.nextPageUrl).toBe('https://www.manhuauo.com/type/cate?page=2');
    expect(resolveManhuauoWorkId(MANHUAUO_CATALOG_URL, catalog.books[0]!)).toBe('15271');
    expect(buildManhuauoWorkUrl('15271')).toBe('https://www.manhuauo.com/comic/15271.html');
    expect(buildManhuauoChapterUrl('15271-1-1')).toBe('https://www.manhuauo.com/read/15271-1-1.html');

    const chapters = parseManhuauoChapters(`
      <a href="/read/15271-1-1.html"><img src="/uploads/covers/5/a.jpg"/></a>
      <a href="/read/15271-1-1.html">&nbsp;开始阅读</a>
      <a href="/read/15271-1-1.html">第1话</a>
      <a href="/read/15271-1-2.html">第2话</a>
    `, '15271');
    expect(chapters).toEqual([
      { id: '15271-1-1', title: '第1话', chapterNumber: '1' },
      { id: '15271-1-2', title: '第2话', chapterNumber: '2' },
    ]);

    const pages = parseManhuauoChapterPages(`
      <script>var player_aaaa = {"flag":"play","encrypt":0,"url":"/xinhmg/neirong/4575/187520/0.jpg|||/xinhmg/neirong/4575/187520/1.jpg"};</script>
    `);
    expect(pages).toEqual([
      { index: 0, src: 'https://www.manhuauo.com/xinhmg/neirong/4575/187520/0.jpg' },
      { index: 1, src: 'https://www.manhuauo.com/xinhmg/neirong/4575/187520/1.jpg' },
    ]);
  });
});
