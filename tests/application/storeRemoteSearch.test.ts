import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createBookSourceUseCases } from '../../src/application/bookSourceUseCases';
import {
  buildDramaSearchCatalogUrl,
  buildVideoFallbackSearchCatalogUrl,
} from '../../src/application/videoSourceAccess';
import {
  ALL_CURATED_SOURCE_PRESETS,
} from '../../src/content/curatedBookSources';
import {
  buildOpdsSearchUrl,
  LocalBookSourceStore,
  resolveBuiltinSearchUrlTemplate,
  resolveEffectiveSearchUrlTemplate,
  type BookSourceFetchLike,
} from '../../src/infrastructure/bookSource';
import {
  BZMANGA_CATALOG_URL,
  BZMANGA_ORIGIN,
} from '../../src/infrastructure/bookSource/bzmangaComicSource';
import {
  QUANBEN_IO_CATALOG_URL,
  QUANBEN_IO_SEARCH_TEMPLATE,
  quanbenIoSource,
} from '../../src/infrastructure/bookSource/generalLibrarySources';
import {
  DEQITXT_CATALOG_URL,
  DEQITXT_SEARCH_URL_TEMPLATE,
  deqitxtWebnovelSource,
} from '../../src/infrastructure/bookSource/jieqiNovelSources';
import {
  MANWA_ADULT_CATALOG_URL,
  MANWA_SEARCH_URL_TEMPLATE,
  parseManwaAdultCatalog,
} from '../../src/infrastructure/bookSource/manwaComicSource';
import {
  BOOKSTACK_CATALOG_URL,
  BOOKSTACK_SEARCH_URL_TEMPLATE,
  bookstackSource,
} from '../../src/infrastructure/bookSource/publishedBookSourcesRound2';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';

describe('全频道远程搜索模板注册表与未加载源检索能力', () => {
  it('所有支持在线搜索的精选漫源与书源无需先加载目录即可静态推断合法 searchUrlTemplate', () => {
    const mustHaveRemoteSearchIds = [
      // 漫源（14 个）
      'mangadex-zh-library',
      'zaimanhua-guoman',
      'guazimanhua-guoman',
      'bzmanga-guoman',
      'kanman-guoman',
      'woimh-serial-cn',
      'goda-serial-cn',
      'mangadex-zh-adult',
      'manwa-18-cn',
      '177-comic-18-cn',
      'kxmanhua-18-cn',
      'jjmhw-18-cn',
      'hentaiclap-18-sm',
      'manhuauo-webstrip-cn',
      // 书源
      'libgen-chinese-epub',
      'archive-org-chinese-epub',
      'bookstack-tech-books',
      'gutenberg-zh-new',
      'gutenberg-zh',
      'quanben-io-classics',
      'miaoshuge-updates',
      'luoba-completed',
      'yuanqi-updates',
      'kaixinguo-updates',
      'zaobook-updates',
      'deqitxt-updates',
      'wenku8-zh-cn-anime',
      'wenku8-zh-cn-fullflag',
      'wenku8-zh-cn-update',
      'wenku8-zh-cn-new-arrivals',
      'alicesw-adult',
    ];

    for (const id of mustHaveRemoteSearchIds) {
      const preset = ALL_CURATED_SOURCE_PRESETS.find((p) => p.id === id);
      expect(preset, `缺少精选源预设: ${id}`).toBeDefined();
      const tpl = resolveBuiltinSearchUrlTemplate(preset!.catalogUrl);
      expect(tpl, `预设 ${id} 应静态解析出 searchUrlTemplate`).toBeTruthy();
      expect(tpl).toMatch(/\{searchTerms\}/i);

      const built = buildOpdsSearchUrl(tpl!, '测试关键词', preset!.catalogUrl);
      expect(built).toContain(encodeURIComponent('测试关键词'));
    }
  });

  it('resolveEffectiveSearchUrlTemplate 优先使用目录声明模板，未加载时无缝回退静态内置模板', () => {
    const customUrl = 'https://example.com/opds/root.xml';
    expect(resolveEffectiveSearchUrlTemplate(customUrl, null)).toBeUndefined();
    expect(
      resolveEffectiveSearchUrlTemplate(customUrl, {
        searchUrlTemplate: 'https://example.com/opds/search?q={searchTerms}',
      })
    ).toBe('https://example.com/opds/search?q={searchTerms}');

    expect(resolveEffectiveSearchUrlTemplate(BOOKSTACK_CATALOG_URL, null)).toBe(
      BOOKSTACK_SEARCH_URL_TEMPLATE
    );
    expect(resolveEffectiveSearchUrlTemplate(MANWA_ADULT_CATALOG_URL, null)).toBe(
      MANWA_SEARCH_URL_TEMPLATE
    );
  });

  it('全本小说网修复 {searchTerms} 占位符并可正常构造与解析搜索结果', () => {
    expect(QUANBEN_IO_SEARCH_TEMPLATE).toContain('{searchTerms}');
    const searchUrl = buildOpdsSearchUrl(
      QUANBEN_IO_SEARCH_TEMPLATE,
      '斗破',
      QUANBEN_IO_CATALOG_URL
    );
    const parsed = new URL(searchUrl);
    expect(quanbenIoSource.matchesCatalogUrl(parsed)).toBe(true);

    const html = `
      <div class="list2">
        <a href="/n/doupocangqiong/">斗破苍穹</a>
        <span itemprop="author">天蚕土豆</span>
        <p itemprop="description">三十年河东，三十年河西。</p>
      </div>
    `;
    const catalog = quanbenIoSource.parseCatalog(html, parsed);
    expect(catalog.searchUrlTemplate).toBe(QUANBEN_IO_SEARCH_TEMPLATE);
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.title).toBe('斗破苍穹');
    expect(catalog.books[0]?.author).toBe('天蚕土豆');
  });

  it('书栈网支持远程搜索结果解析且空结果不抛错', () => {
    const searchUrl = buildOpdsSearchUrl(
      BOOKSTACK_SEARCH_URL_TEMPLATE,
      '架构',
      BOOKSTACK_CATALOG_URL
    );
    const parsed = new URL(searchUrl);
    expect(bookstackSource.matchesCatalogUrl(parsed)).toBe(true);

    const html = `
      <ul>
        <li class="clearfix">
          <div>
            <a href="/books/fenixsoft-awesome-fenix" title="凤凰架构 - 构建可靠的大型分布式系统">
              <img src="https://static.bookstack.cn/projects/fenixsoft-awesome-fenix/cover.jpg" />
            </a>
          </div>
          <div>
            <a href="/books/fenixsoft-awesome-fenix"><h4>凤凰架构 - 构建可靠的大型分布式系统</h4></a>
            <div class="help-block description">分布式系统架构演进指南</div>
          </div>
        </li>
      </ul>
    `;
    const catalog = bookstackSource.parseCatalog(html, parsed);
    expect(catalog.searchUrlTemplate).toBe(BOOKSTACK_SEARCH_URL_TEMPLATE);
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.title).toContain('凤凰架构');
    expect(catalog.books[0]?.coverUrl).toBe(
      'https://static.bookstack.cn/projects/fenixsoft-awesome-fenix/cover.jpg'
    );

    const empty = bookstackSource.parseCatalog('<ul></ul>', parsed);
    expect(empty.books).toEqual([]);
  });

  it('得奇小说网（新站）支持远程搜索结果解析且空结果不抛错', () => {
    const searchUrl = buildOpdsSearchUrl(
      DEQITXT_SEARCH_URL_TEMPLATE,
      '神宠',
      DEQITXT_CATALOG_URL
    );
    const parsed = new URL(searchUrl);
    expect(deqitxtWebnovelSource.matchesCatalogUrl(parsed)).toBe(true);

    const html = `
      <div class="container">
        <div class="item">
          <a href="/85/"><img src="https://www.deqitxt.com/files/cover/202610/cover.jpg" /></a>
          <div class="itemtxt">
            <h3><a href="/85/">神宠供应商</a></h3>
            <p><span>连载中</span><span>轻小说</span></p>
            <p><a href="/zuozhe/?tag=轻泉流响">作者：轻泉流响</a></p>
          </div>
        </div>
      </div>
    `;
    const catalog = deqitxtWebnovelSource.parseCatalog(html, parsed);
    expect(catalog.searchUrlTemplate).toBe(DEQITXT_SEARCH_URL_TEMPLATE);
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.title).toBe('神宠供应商');
    expect(catalog.books[0]?.author).toBe('轻泉流响');
    expect(catalog.books[0]?.coverUrl).toBe(
      'https://www.deqitxt.com/files/cover/202610/cover.jpg'
    );

    const empty = deqitxtWebnovelSource.parseCatalog(
      '<div class="container"><div class="page">共0本小说</div></div>',
      parsed
    );
    expect(empty.books).toEqual([]);
  });

  it('漫蛙远程搜索无匹配结果时返回空数组而不抛错', () => {
    const searchUrl = new URL(
      buildOpdsSearchUrl(MANWA_SEARCH_URL_TEMPLATE, '不存在的关键词', MANWA_ADULT_CATALOG_URL)
    );
    const catalog = parseManwaAdultCatalog('<html><body><div>暂无结果</div></body></html>', searchUrl);
    expect(catalog.books).toEqual([]);
    expect(catalog.searchUrlTemplate).toBe(MANWA_SEARCH_URL_TEMPLATE);
  });

  it('未加载过目录的漫源与书源可直接通过 searchRemoteCatalog 发起在线搜索', async () => {
    const requestedUrls: string[] = [];
    const fetchImpl: BookSourceFetchLike = async (input) => {
      requestedUrls.push(input);
      if (input.startsWith(`${BZMANGA_ORIGIN}/search?q=`)) {
        return new Response(
          `<html><body>
            <div class="comics-card">
              <a href="/comic/douluodalu" title="斗罗大陆">
                <amp-img src="https://static-tw.baozimh.com/cover/douluodalu.jpg" alt="斗罗大陆"></amp-img>
              </a>
            </div>
          </body></html>`,
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
      if (input.startsWith('https://www.bookstack.cn/search/result?wd=')) {
        return new Response(
          `<ul><li class="clearfix"><a href="/books/rust-book" title="Rust 权威指南"><h4>Rust 权威指南</h4></a></li></ul>`,
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        );
      }
      return new Response('not found', { status: 404 });
    };

    const store = new LocalBookSourceStore({
      storage: createMemoryKeyValueStorage(),
    });
    const secretStore = new MemorySecretStore();
    const db = new DatabaseSync(':memory:');
    const repo = new SqliteRepository(createNodeSqliteDriver(db));
    await repo.initialize();

    try {
      const useCases = createBookSourceUseCases({
        store,
        secretStore,
        repository: repo,
        fetchImpl,
      });

      const comicSource = await useCases.saveBookSource({
        name: '包子漫画',
        catalogUrl: BZMANGA_CATALOG_URL,
        mediaKind: 'comic',
        authType: 'none',
      });
      const bookSource = await useCases.saveBookSource({
        name: '书栈网',
        catalogUrl: BOOKSTACK_CATALOG_URL,
        mediaKind: 'book',
        authType: 'none',
      });

      // 注意：此处从未调用 loadCatalog，直接发起 searchRemoteCatalog
      const comicRes = await useCases.searchRemoteCatalog(comicSource.id, '斗罗');
      expect(comicRes.books).toHaveLength(1);
      expect(comicRes.books[0]?.title).toBe('斗罗大陆');

      const bookRes = await useCases.searchRemoteCatalog(bookSource.id, 'Rust');
      expect(bookRes.books).toHaveLength(1);
      expect(bookRes.books[0]?.title).toBe('Rust 权威指南');

      expect(requestedUrls.some((u) => u.includes('bzmanga.com/search?q='))).toBe(true);
      expect(requestedUrls.some((u) => u.includes('bookstack.cn/search/result?wd='))).toBe(true);
    } finally {
      await repo.close();
    }
  });

  it('影视分区源支持在无结果时生成去掉 t 参数的全站回退搜索地址', () => {
    expect(
      buildVideoFallbackSearchCatalogUrl('https://api.juliang.live/api/provide/vod/?ac=detail&t=301')
    ).toBe('https://api.juliang.live/api/provide/vod/?ac=detail');
    expect(
      buildVideoFallbackSearchCatalogUrl('https://api.juliang.live/api/provide/vod/?ac=detail')
    ).toBeNull();
    expect(
      buildDramaSearchCatalogUrl('https://api.guangsuapi.com/api/provide/vod/?ac=detail&t=52')
    ).toBe('https://api.guangsuapi.com/api/provide/vod/?ac=detail');
  });
});
