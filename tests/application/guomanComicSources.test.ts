import { describe, expect, it } from 'vitest';
import {
  BZMANGA_CATALOG_URL,
  buildBzmangaChapterUrl,
  isBzmangaCatalogUrl,
  parseBzmangaCatalog,
  parseBzmangaChapterPages,
  parseBzmangaChapters,
  resolveBzmangaWorkSlug,
} from '../../src/infrastructure/bookSource/bzmangaComicSource';
import {
  GUAZIMANHUA_CATALOG_URL,
  isGuazimanhuaCatalogUrl,
  parseGuazimanhuaCatalog,
  parseGuazimanhuaChapterPages,
  parseGuazimanhuaChapters,
  resolveGuazimanhuaWorkId,
} from '../../src/infrastructure/bookSource/guazimanhuaComicSource';
import {
  ZAIMANHUA_CATALOG_URL,
  isZaimanhuaCatalogUrl,
  parseZaimanhuaCatalog,
  parseZaimanhuaChapterPages,
  parseZaimanhuaChapters,
  resolveZaimanhuaWorkId,
} from '../../src/infrastructure/bookSource/zaimanhuaComicSource';
import {
  KANMAN_CATALOG_URL,
  isKanmanCatalogUrl,
  parseKanmanCatalog,
  parseKanmanChapterPages,
  parseKanmanChapters,
  resolveKanmanWorkId,
} from '../../src/infrastructure/bookSource/kanmanComicSource';
import { normalizeBookSourceCatalogUrl } from '../../src/infrastructure/bookSource/bookSourceClient';
import { isMainlandComicProtocol } from '../../src/domain/comicSourceMetadata';

describe('新增国漫直读适配器（再漫画 / 瓜子漫画 / 包子漫画）', () => {
  it('normalizeBookSourceCatalogUrl 不会给三家新国漫源追加 /catalog.json', () => {
    for (const url of [ZAIMANHUA_CATALOG_URL, GUAZIMANHUA_CATALOG_URL, BZMANGA_CATALOG_URL, KANMAN_CATALOG_URL]) {
      expect(normalizeBookSourceCatalogUrl(url)).not.toContain('catalog.json');
    }
    expect(isMainlandComicProtocol('zaimanhua_api')).toBe(true);
    expect(isMainlandComicProtocol('guazimanhua_html')).toBe(true);
    expect(isMainlandComicProtocol('bzmanga_html')).toBe(true);
    expect(isMainlandComicProtocol('kanman_api')).toBe(true);
  });

  it('再漫画：解析目录、过滤付费章节并提取原图', () => {
    const url = new URL(ZAIMANHUA_CATALOG_URL);
    expect(isZaimanhuaCatalogUrl(url)).toBe(true);
    const catalog = parseZaimanhuaCatalog(JSON.stringify({
      errno: 0,
      data: {
        totalNum: 20137,
        comicList: [
          {
            id: 89684,
            name: '下垂眼小剧场',
            authors: '王小立',
            status: '连载中',
            last_update_chapter_name: '22 叶子，叶子',
            cover: 'https://images.zaimanhua.com/img/webpic/17/1796179161.jpg',
            isFee: false,
          },
          {
            id: 99999,
            name: '付费测试作',
            isFee: true,
          },
        ],
      },
    }), url);
    expect(catalog.books).toHaveLength(1);
    expect(catalog.nextPageUrl).toContain('page=2');
    expect(resolveZaimanhuaWorkId(ZAIMANHUA_CATALOG_URL, catalog.books[0]!)).toBe('89684');

    const chapters = parseZaimanhuaChapters(JSON.stringify({
      errno: 0,
      data: {
        data: {
          chapters: [
            {
              title: '连载',
              data: [
                { chapter_id: 2, chapter_name: '第2话', chapter_order: 20, is_fee: false, canRead: true },
                { chapter_id: 3, chapter_name: '第3话', chapter_order: 30, is_fee: true, canRead: false },
                { chapter_id: 1, chapter_name: '第1话', chapter_order: 10, is_fee: false, canRead: true },
              ],
            },
          ],
        },
      },
    }));
    expect(chapters.map((c) => c.id)).toEqual(['1', '2']);

    const pages = parseZaimanhuaChapterPages(JSON.stringify({
      errno: 0,
      data: {
        data: {
          page_url: ['https://images.zaimanhua.com/img/a.jpg', 'https://evil.example/b.jpg'],
        },
      },
    }));
    expect(pages).toEqual([{ index: 0, src: 'https://images.zaimanhua.com/img/a.jpg' }]);
    expect(() => parseZaimanhuaChapters(JSON.stringify({ errno: 2, errmsg: '漫画不存在或已被删除', data: {} })))
      .toThrow(/已下架或删除/);
  });

  it('瓜子漫画：解析国漫卡片、反转正序章节并仅提取 /chapters/ 页图', () => {
    const url = new URL(GUAZIMANHUA_CATALOG_URL);
    expect(isGuazimanhuaCatalogUrl(url)).toBe(true);
    const catalog = parseGuazimanhuaCatalog(`
      <article class="card">
        <a class="cover-wrap" href="/comic.php?id=30637"><img src="https://img.guazicdn.com/th/comics/cover/1/cover.webp"><span class="genre">连载</span></a>
        <h3><a href="/comic.php?id=30637">恶之环</a></h3>
        <div class="meta">作者甲 · 科幻</div>
      </article>
      <a href="/category.php?city=338&amp;sort=update&amp;page=2">2</a>
    `, url);
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.title).toBe('恶之环');
    expect(catalog.nextPageUrl).toContain('page=2');
    expect(resolveGuazimanhuaWorkId(GUAZIMANHUA_CATALOG_URL, catalog.books[0]!)).toBe('30637');

    const chapters = parseGuazimanhuaChapters(`
      <div class="mobile-chapter-grid" data-mobile-chapter-list>
        <a href="/chapter.php?id=100">开始阅读</a>
        <a href="/chapter.php?id=102">第2话 测试</a>
        <a href="/chapter.php?id=101">第1话 起航</a>
      </div>
    `);
    expect(chapters.map((c) => c.id)).toEqual(['101', '102']);

    const pages = parseGuazimanhuaChapterPages(`
      <img src="https://img.guazicdn.com/th/comics/cover/1/cover.webp">
      <script>var list = ["https:\\/\\/img.guazicdn.com\\/th\\/comics\\/chapters\\/1\\/1_1.webp"];</script>
    `);
    expect(pages).toEqual([{ index: 0, src: 'https://img.guazicdn.com/th/comics/chapters/1/1_1.webp' }]);
  });

  it('包子漫画：跳过 Vue 模板、过滤串图并透传图片宽高', () => {
    const url = new URL(BZMANGA_CATALOG_URL);
    expect(isBzmangaCatalogUrl(url)).toBe(true);
    const catalog = parseBzmangaCatalog(`
      <div class="comics-card"><a href="/comic/{{slug}}" title="{{name}}"></a></div>
      <div class="comics-card">
        <a href="/comic/yaoshenji-taxuedongman" title="妖神记">
          <amp-img src="https://static-tw.baozimh.com/cover/yaoshenji-taxuedongman.jpg?w=285&amp;h=375&amp;q=100"></amp-img>
        </a>
        <small class="tags">踏雪动漫</small>
      </div>
    `, url);
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.title).toBe('妖神记');
    expect(resolveBzmangaWorkSlug(BZMANGA_CATALOG_URL, catalog.books[0]!)).toBe('yaoshenji-taxuedongman');
    expect(buildBzmangaChapterUrl('yaoshenji-taxuedongman', '0_1005'))
      .toBe('https://cn.bzmanga.com/comic/chapter/yaoshenji-taxuedongman/0_1005.html');

    const chapters = parseBzmangaChapters(`
      <a href="/user/page_direct?comic_id=yaoshenji-taxuedongman&amp;section_slot=0&amp;chapter_slot=1005">第541回</a>
      <a href="/user/page_direct?comic_id=yaoshenji-taxuedongman&amp;section_slot=0&amp;chapter_slot=0">第1话</a>
      <a href="/user/page_direct?comic_id=other-comic&amp;section_slot=0&amp;chapter_slot=1">串链</a>
    `, 'yaoshenji-taxuedongman');
    expect(chapters.map((c) => c.id)).toEqual(['0_0', '0_1005']);

    const pages = parseBzmangaChapterPages(`
      <img src="https://s1.bzcdn.net/scomic/meishaonian/0/2/1.jpg" width="800" height="1200">
      <img src="https://s2.bzcdn.net/scomic/yaoshenji-taxuedongman/0/1005-2war/001.jpg" width="800" height="1133">
    `, 'yaoshenji-taxuedongman');
    expect(pages).toEqual([{
      index: 0,
      src: 'https://s2.bzcdn.net/scomic/yaoshenji-taxuedongman/0/1005-2war/001.jpg',
      width: 800,
      height: 1133,
    }]);
  });

  it('看漫：解析 JSON 目录、正序章节并按规则合成高清 WebP 页图', () => {
    const url = new URL(KANMAN_CATALOG_URL);
    expect(isKanmanCatalogUrl(url)).toBe(true);
    const catalog = parseKanmanCatalog(JSON.stringify({
      page: { current_page: 1, total_page: 57, count: 1689 },
      data: [
        {
          comic_id: 94560,
          comic_name: '星武神诀',
          comic_author: '踏雪动漫',
          comic_type: 'xuanhuan,玄幻|rexue,热血',
          last_chapter_name: '第1025话',
        },
      ],
    }), url);
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.coverUrl).toBe('https://image.yqmh.com/mh/94560.jpg-300x400.webp');
    expect(catalog.nextPageUrl).toContain('page=2');
    expect(resolveKanmanWorkId(KANMAN_CATALOG_URL, catalog.books[0]!)).toBe('94560');

    const detailJson = JSON.stringify({
      comic_chapter: [
        {
          chapter_id: 'ch2',
          chapter_name: '第2话',
          chapter_order_num: 20,
          chapter_domain: 'yqmh.com',
          rule: '/comic/X/星武/2/$$.jpg',
          start_num: 1,
          end_num: 2,
        },
        {
          chapter_id: 'ch1',
          chapter_name: '第1话',
          chapter_order_num: 10,
          chapter_domain: 'yqmh.com',
          rule: '/comic/X/星武/1/$$.jpg',
          start_num: 1,
          end_num: 1,
        },
      ],
    });
    expect(parseKanmanChapters(detailJson).map((c) => c.id)).toEqual(['ch1', 'ch2']);
    expect(parseKanmanChapterPages(detailJson, 'ch2')).toEqual([
      {
        index: 0,
        src: 'https://mhpic.yqmh.com/comic/X/星武/2/1.jpg-kmh.middle.webp',
        fallbackSrc: 'https://mhpic.yqmh.com/comic/X/星武/2/1.jpg',
      },
      {
        index: 1,
        src: 'https://mhpic.yqmh.com/comic/X/星武/2/2.jpg-kmh.middle.webp',
        fallbackSrc: 'https://mhpic.yqmh.com/comic/X/星武/2/2.jpg',
      },
    ]);
  });
});
