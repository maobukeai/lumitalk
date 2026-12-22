import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { createBookSourceUseCases } from '../../src/application/bookSourceUseCases';
import {
  CURATED_BOOK_SOURCE_PRESETS,
  CURATED_COMIC_SOURCE_PRESETS,
  CURATED_VIDEO_SOURCE_PRESETS,
  getCuratedPresetsByMediaKind,
  groupCuratedPresets,
  isAdultCuratedSource,
  isUnavailableCuratedSource,
  matchesCuratedSourceQuery,
} from '../../src/content/curatedBookSources';
import { BookSourceCatalogSchema } from '../../src/domain/schemas';
import { LocalBookSourceStore } from '../../src/infrastructure/bookSource';
import { buildOpdsSearchUrl, downloadBookBytes, fetchCatalog, fetchNextCatalogPage, searchOpdsCatalog } from '../../src/infrastructure/bookSource/bookSourceClient';
import { BQQUGE_CATALOG_URL } from '../../src/infrastructure/bookSource/bqqugeWebnovelSource';
import { LUOBA_CATALOG_URL } from '../../src/infrastructure/bookSource/luobaWebnovelSource';
import { CZBOOKS_ADULT_CATALOG_URL } from '../../src/infrastructure/bookSource/czbooksAdultWebnovelSource';
import { JIUXIAO_CATALOG_URL } from '../../src/infrastructure/bookSource/jiuxiaoWebnovelSource';
import { KAIXINGUO_CATALOG_URL } from '../../src/infrastructure/bookSource/kaixinguoWebnovelSource';
import { LITMEMO_CATALOG_URL } from '../../src/infrastructure/bookSource/litmemoWebnovelSource';
import { LUST_IN_PAGES_CATALOG_URL } from '../../src/infrastructure/bookSource/lustInPagesWebnovelSource';
import { MIAOSHUGE_CATALOG_URL } from '../../src/infrastructure/bookSource/miaoshugeWebnovelSource';
import { PENANA_CATALOG_URL } from '../../src/infrastructure/bookSource/penanaWebnovelSource';
import { SHUHAI_CATALOG_URL } from '../../src/infrastructure/bookSource/shuhaiWebnovelSource';
import { XINGCHAKE_CATALOG_URL } from '../../src/infrastructure/bookSource/xingchakeWebnovelSource';
import { YUANQI_CATALOG_URL } from '../../src/infrastructure/bookSource/yuanqiWebnovelSource';
import { ZAOBOOK_CATALOG_URL } from '../../src/infrastructure/bookSource/zaobookWebnovelSource';
import {
  NOVEL_17K_SEARCH_URL_TEMPLATE,
  NOVEL_17K_UNIFIED_CATALOG_URL,
  downloadMainlandNovelChapterBatch,
  downloadMainlandNovelTxtBytes,
  is17kBookListUrl,
  is17kCatalogUrl,
  is17kPublicPageUrl,
  is17kSearchUrl,
  isDeqixsBookUrl,
  isDeqixsCatalogUrl,
  isDeqixsPublicPageUrl,
  isMainlandNovelPublicUrl,
  parseMainlandNovelContinuationHint,
  stripMainlandNovelTrailer,
  parse17kCatalog,
  parse17kChapterBody,
  parse17kChapterList,
  parse17kSearchJson,
  parseDeqixsCatalog,
  parseDeqixsChapterBody,
  parseDeqixsChapterList,
} from '../../src/infrastructure/bookSource/mainlandNovelSources';
import {
  MANHUAKU_CATALOG_URL,
  parseManhuakuCatalog,
} from '../../src/infrastructure/bookSource/manhuakuComicSource';
import {
  mergeBookSourceCatalogPages,
  parseOpds12AtomXml,
} from '../../src/infrastructure/bookSource/opdsParser';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  IPTV_UNIFIED_CATALOG_URL,
  clearM3uPlaylistCache,
  fetchM3uCatalog,
} from '../../src/infrastructure/video/m3uPlaylistClient';
import { getVerifiedIptvChannels } from '../../src/infrastructure/video/verifiedIptvChannels';
import { splitDocumentTextIntoChapters } from '../../src/infrastructure/documents/documentParser';

const SAMPLE_17K_CATALOG_HTML = `
<html><body>
  <table>
    <tr class="bg0">
      <td class="td1">1</td>
      <td class="td2">[<a href="/all/book/2_21_8_0_0_2_1_0_1.html">东方玄幻</a>]</td>
      <td class="td3"><span><a class="jt" rel="#mydiv1" href="//www.17k.com/book/493239.html">修罗武神</a></span></td>
      <div style="display:none;" id="mydiv1">
        <img src="http://cdn.static.17k.com/book/189x272/39/32/493239.jpg-189x272?v=1" />
        <p>简介：<a href="//www.17k.com/list/493239.html">论潜力不算天才，以修罗成武神。</a></p>
      </div>
      <td class="td4"><a href="//www.17k.com/chapter/493239/50771618.html">第六千八百七十六章 可听闻过界染清</a></td>
      <td class="td6"><a href="//user.17k.com/see/www/4718065.html">善良的蜜蜂</a></td>
      <td class="td7">2026-12-21 23:32</td>
      <td class="td8"><em class="fc2">连载</em></td>
    </tr>
  </table>
  <div>共 334 页</div>
</body></html>
`;

const SAMPLE_17K_LIST_HTML = `
<html><body>
  <h1 class="Title">修罗武神</h1>
  <div>作者：<a href="//user.17k.com/see/www/4718065.html">善良的蜜蜂</a></div>
  <dl class="Volume">
    <dt><span class="tit">作品相关</span></dt>
    <dd>
      <a href="/chapter/493239/40999794.html"><span class="ellipsis">蜜蜂写给读者的信</span></a>
    </dd>
  </dl>
  <dl class="Volume">
    <dt><span class="tit">卷一 尊严之战</span></dt>
    <dd>
      <a href="/chapter/493239/10108402.html"><span class="ellipsis">第一章 外门弟子</span></a>
      <a href="/chapter/493239/10058682.html"><span class="ellipsis">第二章 美女长老</span></a>
      <a href="/chapter/493239/10060475.html"><span class="ellipsis vip">第三章 VIP章节</span></a>
      <a href="/chapter/493239/10060583.html"><span class="ellipsis">第四章 考核开始</span></a>
    </dd>
  </dl>
</body></html>
`;

const SAMPLE_17K_CHAPTER_HTML = `
<html><body>
  <div class="p">
    <p>清晨的山风吹过青龙宗演武场。</p>
    <p>楚风握紧木剑，目光平静而坚定。&nbsp;&nbsp;</p>
    <p class="copy">本书首发来自17K小说网，第一时间看正版内容！</p>
    <p>扫码下载17K客户端，看书更方便。</p>
  </div>
</body></html>
`;

const SAMPLE_DEQIXS_CATALOG_HTML = `
<html><body>
  <div class="item">
    <div class="image"><a href="/70/70080/"><img src="/img/70080.jpg" alt="测试玄幻"></a></div>
    <dl>
      <dt><span>团子滚滚</span><a href="/70/70080/">逼婚1001天</a></dt>
      <dd><a href="/70/70080/">他救了她，两人命运有了纠葛。</a></dd>
    </dl>
  </div>
  <ul>
    <li>
      <span class="s1">[玄幻小说]</span>
      <span class="s2"><a href="/461/461244/">太虚至尊</a></span>
      <span class="s3"><a href="/461/461244/999.html">第200章 大决战</a></span>
      <span class="s5"><a href="/author/苍天霸主.html">苍天霸主</a></span>
    </li>
    <li>
      <span class="s1">[玄幻小说]</span>
      <span class="s2"><a href="/70/70080/">逼婚1001天</a></span>
      <span class="s5"><a href="/author/团子滚滚.html">团子滚滚</a></span>
    </li>
  </ul>
  <a href="/fenlei/1/2.html">下一页</a>
</body></html>
`;

const SAMPLE_DEQIXS_LIST_HTML = `
<html>
<head>
  <meta property="og:title" content="太虚至尊" />
  <meta property="og:novel:author" content="苍天霸主" />
</head>
<body>
  <ul class="latest">
    <li><a href="/461/461244/900.html">第二卷 终局 第一百章 归来</a></li>
    <li><a href="/461/461244/899.html">第二卷 终局 第九十九章 破晓</a></li>
  </ul>
  <ul class="full">
    <li><a href="/461/461244/101.html">第一卷 少年起 楔子</a></li>
    <li><a href="/461/461244/102.html">第一卷 少年起 第一章 初入宗门</a></li>
    <li><a href="/461/461244/103.html">第一卷 少年起 第二章 古剑觉醒</a></li>
  </ul>
</body></html>
`;

const SAMPLE_DEQIXS_CHAPTER_HTML = `
<html><body>
  <div class="read_btn"><a href="/461/461244/">章节目录</a><a href="/461/461244/102.html">下一章</a></div>
  <p>山雨欲来，风满长街。</p>
  <p>少年踏出屋檐，抬手接住一滴冷雨。</p>
  <p>本章未完，点击下一页继续阅读。</p>
  <p>请勿开启浏览器阅读模式，否则将导致章节内容缺失及无法阅读下一章。</p>
  <p>相关推荐：<a href="/1/1/">书一</a>&nbsp;<a href="/2/2/">书二</a></p>
  <div class="read_btn"><a href="/461/461244/">章节目录</a></div>
  <div class="row row-section"><p>推荐小说摘要</p></div>
  <script>document.onkeydown = function(){};</script>
  <div class="footer" id="footer"><p>版权归作者所有</p></div>
</body></html>
`;

describe('国内活跃网文书源（17K / 得奇）', () => {
  it('严格校验证书/目录/章节公开 URL 与代理白名单', () => {
    expect(is17kCatalogUrl('https://www.17k.com/all/book/2_21_0_0_0_2_1_0_1.html')).toBe(true);
    expect(is17kCatalogUrl('https://www.17k.com/all/book/2_21_0_0_0_2_1_0_1.html?evil=1')).toBe(false);
    expect(is17kBookListUrl('https://www.17k.com/list/493239.html')).toBe(true);
    expect(is17kBookListUrl('https://www.17k.com/list/493239.html?lumitalk_preview=1')).toBe(true);
    expect(is17kBookListUrl('https://www.17k.com/list/493239.html?evil=1')).toBe(false);
    expect(is17kPublicPageUrl(new URL('https://www.17k.com/chapter/493239/10108402.html'))).toBe(true);
    expect(is17kPublicPageUrl(new URL('https://www.17k.com/list/493239.html?lumitalk_preview=1'))).toBe(false);

    expect(isDeqixsCatalogUrl('https://www.deqixs.com/fenlei/1/1.html')).toBe(true);
    expect(isDeqixsCatalogUrl('https://www.deqixs.com/fenlei/9/1.html')).toBe(false);
    expect(isDeqixsBookUrl('https://www.deqixs.com/461/461244/')).toBe(true);
    expect(isDeqixsBookUrl('https://www.deqixs.com/461/461244/?lumitalk_preview=1')).toBe(true);
    expect(isDeqixsPublicPageUrl(new URL('https://www.deqixs.com/461/461244/101.html'))).toBe(true);
    expect(isMainlandNovelPublicUrl(new URL('https://www.17k.com/all/book/2_0_0_0_1_0_1_0_1.html'))).toBe(true);
    expect(isMainlandNovelPublicUrl(new URL('https://www.deqixs.com/fenlei/1/1.html'))).toBe(true);
    expect(isMainlandNovelPublicUrl(new URL('https://evil.example.com/list/1.html'))).toBe(false);
  });

  it('解析 17K 目录、过滤公告与 VIP 章节、清洗正文页脚', () => {
    const catalog = BookSourceCatalogSchema.parse(
      parse17kCatalog(SAMPLE_17K_CATALOG_HTML, 'https://www.17k.com/all/book/2_21_0_0_0_2_1_0_1.html')
    );
    expect(catalog.protocol).toBe('novel_17k_html');
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.title).toBe('修罗武神');
    expect(catalog.books[0]?.author).toBe('善良的蜜蜂');
    expect(catalog.books[0]?.coverUrl).toMatch(/^https:\/\/cdn\.static\.17k\.com\//);
    expect(catalog.books[0]?.preview?.url).toBe('https://www.17k.com/list/493239.html?lumitalk_preview=1');
    expect(catalog.nextPageUrl).toBe('https://www.17k.com/all/book/2_21_0_0_0_2_1_0_2.html');

    const list = parse17kChapterList(SAMPLE_17K_LIST_HTML, '493239');
    expect(list.title).toBe('修罗武神');
    expect(list.chapters.map((c) => c.title)).toEqual(['第一章 外门弟子', '第二章 美女长老', '第四章 考核开始']);

    const body = parse17kChapterBody(SAMPLE_17K_CHAPTER_HTML);
    expect(body).toContain('清晨的山风吹过青龙宗演武场。');
    expect(body).toContain('楚风握紧木剑');
    expect(body).not.toContain('本书首发来自17K');
    expect(body).not.toContain('扫码下载');
  });

  it('解析得奇卡片与列表并去重，选取最长正序目录并截断页脚', () => {
    const catalog = BookSourceCatalogSchema.parse(
      parseDeqixsCatalog(SAMPLE_DEQIXS_CATALOG_HTML, 'https://www.deqixs.com/fenlei/1/1.html')
    );
    expect(catalog.protocol).toBe('deqixs_html');
    expect(catalog.books.map((b) => b.title)).toEqual(['逼婚1001天', '太虚至尊']);
    expect(catalog.books[0]?.coverUrl).toBe('https://www.deqixs.com/img/70080.jpg');
    expect(catalog.books[1]?.author).toBe('苍天霸主');
    expect(catalog.nextPageUrl).toBe('https://www.deqixs.com/fenlei/1/2.html');

    const list = parseDeqixsChapterList(SAMPLE_DEQIXS_LIST_HTML, '461', '461244');
    expect(list.title).toBe('太虚至尊');
    expect(list.author).toBe('苍天霸主');
    expect(list.chapters.map((c) => c.id)).toEqual(['101', '102', '103']);

    const body = parseDeqixsChapterBody(SAMPLE_DEQIXS_CHAPTER_HTML);
    expect(body).toBe('山雨欲来，风满长街。\n\n少年踏出屋檐，抬手接住一滴冷雨。');
  });

  it('试读仅抓 2 章且全量下载可被 splitDocumentTextIntoChapters 正确分章', async () => {
    const requested: string[] = [];
    const mockFetch = vi.fn(async (input: string) => {
      requested.push(input);
      if (input === 'https://www.deqixs.com/461/461244/') {
        return new Response(SAMPLE_DEQIXS_LIST_HTML, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (/\/(?:101|102|103)\.html$/.test(input)) {
        return new Response(SAMPLE_DEQIXS_CHAPTER_HTML, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      return new Response('not found', { status: 404 });
    });

    const previewBytes = await downloadMainlandNovelTxtBytes({
      url: 'https://www.deqixs.com/461/461244/?lumitalk_preview=1',
      fetchImpl: mockFetch,
    });
    const previewTxt = new TextDecoder('utf-8').decode(previewBytes);
    expect(requested).not.toContain('https://www.deqixs.com/461/461244/?lumitalk_preview=1');
    expect(requested).toContain('https://www.deqixs.com/461/461244/');
    expect(previewTxt).toContain('楔子');
    expect(previewTxt).toContain('第一章 初入宗门');
    expect(previewTxt).not.toContain('第二章 古剑觉醒');
    expect(previewTxt).toContain('本次已抓取前 2 章');

    const fullBytes = await downloadMainlandNovelTxtBytes({
      url: 'https://www.deqixs.com/461/461244/',
      fetchImpl: mockFetch,
    });
    const fullTxt = new TextDecoder('utf-8').decode(fullBytes);
    expect(fullTxt).toContain('楔子');
    const split = splitDocumentTextIntoChapters('太虚至尊', fullTxt);
    // 含「第一章/第二章」显式章标题时，楔子并入前置导读，显式正文章数为 2
    expect(split.totalRealChapters).toBe(2);
  });

  it('bookSourceClient 支持匿名 fetchCatalog 与 downloadBookBytes 并拒绝携带鉴权', async () => {
    const mockFetch = vi.fn(async (input: string) => {
      if (input.includes('/all/book/')) {
        return new Response(SAMPLE_17K_CATALOG_HTML, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (input === 'https://www.17k.com/list/493239.html') {
        return new Response(SAMPLE_17K_LIST_HTML, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      return new Response(SAMPLE_17K_CHAPTER_HTML, { status: 200, headers: { 'Content-Type': 'text/html' } });
    });

    const catRes = await fetchCatalog({
      catalogUrl: 'https://www.17k.com/all/book/2_21_0_0_0_2_1_0_1.html',
      authType: 'none',
      fetchImpl: mockFetch,
    });
    expect(catRes.catalog.books).toHaveLength(1);

    await expect(
      fetchCatalog({
        catalogUrl: 'https://www.17k.com/all/book/2_21_0_0_0_2_1_0_1.html',
        authType: 'bearer',
        secret: 'secret-token',
        fetchImpl: mockFetch,
      })
    ).rejects.toThrow('匿名');

    const dl = await downloadBookBytes({
      url: 'https://www.17k.com/list/493239.html?lumitalk_preview=1',
      format: 'txt',
      authType: 'none',
      fetchImpl: mockFetch,
    });
    expect(dl.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(new TextDecoder('utf-8').decode(dl.bytes)).toContain('第一章 外门弟子');
  });

  it.each([
    {
      label: '缘起书屋',
      catalogUrl: YUANQI_CATALOG_URL,
      bookUrl: 'https://www.yuanqinovel.com/novel/ab12',
      chapterUrl: 'https://www.yuanqinovel.com/novel/ab12/chapter/ch01',
      catalog: `<feed xmlns="http://www.w3.org/2005/Atom"><entry>
        <title>测试网文</title><updated>2026-12-22T06:37:26Z</updated>
        <author><name>测试作者</name></author><link rel="alternate" href="/novel/ab12"/>
      </entry></feed>`,
      book: `<h1 itemprop="name">测试网文</h1>
        <ul id="chapterList"><li><a href="/novel/ab12/chapter/ch01">第一章 出发</a></li>
        <li><a href="/novel/other/chapter/ch01">别的书</a></li></ul>`,
      chapter: '<div class="chapter-body"><p>公开章节正文。</p></div>',
      nextPageUrl: undefined,
    },
    {
      label: '开心果小说',
      catalogUrl: KAIXINGUO_CATALOG_URL,
      bookUrl: 'https://kxgxs.com/index.php/book/catalog/123',
      chapterUrl: 'https://kxgxs.com/index.php/book/read/123/1',
      catalog: `<article class="book-card update-book-card">
        <h3><a href="/index.php/book/info/123">测试网文</a></h3><p class="author">测试作者</p>
        <time datetime="2026-12-22T19:15"></time>
      </article><a rel="next" href="/index.php/library/updates/2">下一页</a>`,
      book: `<h1>测试网文</h1>
        <ol class="chapter-list"><li><a href="/index.php/book/read/123/1">第一章 出发</a></li>
        <li><a href="/index.php/book/read/321/1">别的书</a></li></ol>`,
      chapter: '<div class="chapter-content"><p>公开章节正文。</p></div><footer class="chapter-nav"></footer>',
      nextPageUrl: 'https://kxgxs.com/index.php/library/updates/2',
    },
    {
      label: '找书',
      catalogUrl: ZAOBOOK_CATALOG_URL,
      bookUrl: 'https://zaobook.com/xuanhuan/t187533',
      chapterUrl: 'https://zaobook.com/xuanhuan/t187533/info1',
      catalog: `<ul class="update-list"><li>
        <span class="cat-label">玄幻魔法</span><a class="book-name" href="/xuanhuan/t187533">测试网文</a>
        <a class="chapter-name" href="/xuanhuan/t187533/194">最新一章</a>
        <span class="author-name">测试作者</span><span class="update-date">12-22</span>
      </li></ul>`,
      book: `<h1>测试网文</h1><ul class="chapter-list catalog-page-list">
        <li><a href="/xuanhuan/t187533/info1">第一章 出发</a></li>
        <li><a href="/xuanhuan/t187534/info1">别的书</a></li></ul>`,
      chapter: '<div class="chapter-content"><h1 class="reader-content-title">第一章 出发</h1><p>公开章节正文。</p></div>',
      nextPageUrl: undefined,
    },
    {
      label: '星槎客小说连载',
      catalogUrl: XINGCHAKE_CATALOG_URL,
      bookUrl: 'https://dsltools.net/novel/radio/',
      chapterUrl: 'https://dsltools.net/novel/radio/01/',
      catalog: `<a class="nv-card" href="/novel/radio/"><h2>测试网文</h2><p class="latest">更新于今天</p></a>
        <a class="nv-card" href="/novel/future/"><h2>尚未连载</h2><p class="latest"></p></a>`,
      book: `<h1>测试网文</h1><ol class="nv-toc"><li><a href="/novel/radio/01/">
        <span class="lb">第一章</span><span class="ti">出发<span class="ex">目录摘要</span></span>
      </a></li><li><span class="off">还未发布</span></li></ol>`,
      chapter: '<article class="nv-text"><p>公开章节正文。</p></article>',
      nextPageUrl: undefined,
    },
    {
      label: 'LitMemo',
      catalogUrl: LITMEMO_CATALOG_URL,
      bookUrl: 'https://litmemo.com/read/aaaaaaaa',
      chapterUrl: 'https://litmemo.com/read/aaaaaaaa/bbbbbbbb/1',
      catalog: `<li class="sr-row"><h3 class="sr-row-title"><a href="/read/aaaaaaaa">测试网文</a></h3>
        <a class="sr-author-link">测试作者</a><ul class="sr-kinds"><li class="sr-kind">小說</li></ul></li>
        <li class="sr-row"><h3 class="sr-row-title"><a href="/read/cccccccc">视觉作品</a></h3>
        <ul class="sr-kinds"><li class="sr-kind">視覺小說</li></ul></li>
        <a rel="next" href="/read?kind=novel&amp;page=2">下一页</a>`,
      book: `<h1>测试网文</h1><a class="sr-author">测试作者</a><li class="sr-book">
        <a class="sr-book-link" href="/read/aaaaaaaa/bbbbbbbb">首卷</a><span class="sr-kind">小說</span></li>`,
      volume: {
        url: 'https://litmemo.com/read/aaaaaaaa/bbbbbbbb',
        markup: `<ol class="sr-list"><li><a href="/read/aaaaaaaa/bbbbbbbb/1">
          <span class="sr-list-title">第一章 出发</span></a></li></ol>`,
      },
      chapter: '<section class="sr-body-wrap"><div class="sr-prose"><p>公开章节正文。</p></div></section>',
      nextPageUrl: 'https://litmemo.com/read?kind=novel&page=2',
    },
  ])('$label 由目录启用后可试读公开正文', async (source) => {
    const pages = new Map([
      [source.catalogUrl, source.catalog], [source.bookUrl, source.book], [source.chapterUrl, source.chapter],
    ]);
    if (source.volume) pages.set(source.volume.url, source.volume.markup);
    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      expect(init?.credentials).toBe('omit');
      expect(init?.redirect).toBe('error');
      expect(pages.has(input)).toBe(true);
      return new Response(pages.get(input));
    });

    const { catalog } = await fetchCatalog({ catalogUrl: source.catalogUrl, authType: 'none', fetchImpl });
    expect(catalog.sourceName).toBe(source.label);
    expect(catalog.nextPageUrl).toBe(source.nextPageUrl);
    expect(catalog.books).toHaveLength(1);
    const book = catalog.books[0]!;
    expect(book).toMatchObject({ title: '测试网文', format: 'txt', downloadUrl: source.bookUrl });
    expect(book.preview?.url).toBe(`${source.bookUrl}?lumitalk_preview=1`);
    expect(isMainlandNovelPublicUrl(new URL(source.chapterUrl))).toBe(true);
    expect(isMainlandNovelPublicUrl(new URL(`${source.chapterUrl}?key=invalid`))).toBe(false);

    const result = await downloadBookBytes({
      url: book.preview!.url, format: 'txt', authType: 'none', fetchImpl,
    });
    expect(new TextDecoder().decode(result.bytes)).toContain('第一章 出发\n\n公开章节正文。');
    const expectedUrls = [source.catalogUrl, source.bookUrl, ...(source.volume ? [source.volume.url] : []), source.chapterUrl];
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(expectedUrls);

    await expect(fetchCatalog({
      catalogUrl: source.catalogUrl, authType: 'bearer', secret: 'test-only', fetchImpl,
    })).rejects.toThrow('匿名');
    await expect(downloadBookBytes({
      url: book.preview!.url, format: 'txt', authType: 'bearer', secret: 'test-only', fetchImpl,
    })).rejects.toThrow('匿名');
    expect(fetchImpl).toHaveBeenCalledTimes(expectedUrls.length);
  });

  it('找书通过公开搜索链接返回独立于最近更新榜的结果', async () => {
    const query = '玄鉴仙族';
    const url = `https://zaobook.com/search?q=${encodeURIComponent(query)}`;
    const fetchImpl = vi.fn(async (target: string, init?: RequestInit) => {
      expect(init?.credentials).toBe('omit');
      if (target === ZAOBOOK_CATALOG_URL) {
        return new Response(`<ul class="update-list"><li><a class="book-name" href="/xuanhuan/t12345">更新书目</a></li></ul>`);
      }
      expect(target).toBe(url);
      return new Response(`<section class="search-page"><p class="search-tip">找到1条结果。</p>
        <ul class="search-results"><li><div class="result-info">
          <h2><a href="/wuxia/t10456">玄鉴仙族</a></h2><p class="meta">作者：季越人　分类：武侠修真</p>
        </div></li></ul></section>`);
    });
    const recent = await fetchCatalog({ catalogUrl: ZAOBOOK_CATALOG_URL, authType: 'none', fetchImpl });
    expect(recent.catalog.searchUrlTemplate).toBe('https://zaobook.com/search?q={searchTerms}');
    const { catalog } = await searchOpdsCatalog({
      catalogUrl: ZAOBOOK_CATALOG_URL,
      searchUrlTemplate: recent.catalog.searchUrlTemplate!,
      query, authType: 'none', fetchImpl,
    });
    expect(catalog.books).toMatchObject([{
      title: query, author: '季越人', downloadUrl: 'https://zaobook.com/wuxia/t10456',
    }]);
  });

  it('笔趣阁支持公开书名搜索并顺序拼接同一章的分页', async () => {
    const bookUrl = new URL('/123', BQQUGE_CATALOG_URL).href;
    const chapterUrl = `${bookUrl}/10`;
    const nextPageUrl = `${chapterUrl}-2`;
    const searchUrl = new URL(`/so/${encodeURIComponent('测试网文')}`, BQQUGE_CATALOG_URL).href;
    const row = `<div class="item"><div class="itemtxt"><h3><a href="/123">测试网文</a></h3>
      <p><span>测试作者</span><span>玄幻</span></p><ul><li><i>1分钟前</i><a href="/123/10">第一章</a></li></ul></div></div>`;
    const pages = new Map([
      [BQQUGE_CATALOG_URL, `<h2><a href="/lianzai">最新更新</a></h2>${row}`],
      [searchUrl, row],
      [bookUrl, '<h1>测试网文</h1><div id="list" class="dir clear"><a href="/123/10">第一章 出发</a></div>'],
      [chapterUrl, '<div class="con"><p>首段正文。</p></div><div class="prenext"><a href="/123/10-2">下一页</a></div>'],
      [nextPageUrl, '<div class="con"><p>末段正文。</p></div><div class="prenext"><a href="/123/11">下一章</a></div>'],
    ]);
    const fetchImpl = vi.fn(async (url: string) => {
      expect(pages.has(url)).toBe(true);
      return new Response(pages.get(url));
    });
    const { catalog } = await fetchCatalog({ catalogUrl: BQQUGE_CATALOG_URL, authType: 'none', fetchImpl });
    const result = await searchOpdsCatalog({
      catalogUrl: BQQUGE_CATALOG_URL, searchUrlTemplate: catalog.searchUrlTemplate!,
      query: '测试网文', authType: 'none', fetchImpl,
    });
    expect(result.catalog.books[0]?.downloadUrl).toBe(bookUrl);
    const { bytes } = await downloadBookBytes({
      url: result.catalog.books[0]!.preview!.url, authType: 'none', format: 'txt', fetchImpl,
    });
    expect(new TextDecoder().decode(bytes)).toContain('第一章 出发\n\n首段正文。\n\n末段正文。');
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      BQQUGE_CATALOG_URL, searchUrl, bookUrl, bookUrl, chapterUrl, nextPageUrl,
    ]);
  });

  it('妙书阁从更新目录和书名搜索打开公开章节正文', async () => {
    const query = '测试连载';
    const searchUrl = new URL(`/search.html?searchkey=${encodeURIComponent(query)}`, MIAOSHUGE_CATALOG_URL).href;
    const bookUrl = new URL('/b_89539/', MIAOSHUGE_CATALOG_URL).href;
    const chapterUrl = `${bookUrl}1.html`;
    const chapterBodyUrl = new URL('/novelsearch/chapter/transcode.html', MIAOSHUGE_CATALOG_URL);
    const publicTextUrl = 'http://book.xs.com/files/article/txt/64/64733/1927533.txt';
    chapterBodyUrl.searchParams.set('siteid', '44');
    chapterBodyUrl.searchParams.set('url', publicTextUrl);
    const markup = new Map([
      [MIAOSHUGE_CATALOG_URL, `<div class="box new"><h2 class="title"><b>最新更新</b></h2>
        <div class="row tab-content"><div class="kind">[其他]</div>
        <div class="bookname"><a href="/b_89539/">${query}</a></div>
        <div class="chap"><a href="/b_89539/1.html">第1章 出发</a></div>
        <div class="author">测试作者</div><div class="time">2026-12-22 20:34:43</div></div></div>`],
      [searchUrl, `<h1 class="title"><b>${query}搜索结果</b></h1><dl>
        <dd><h3><a href="/b_89539/">${query}</a></h3></dd>
        <dd class="book_other">作者：<span>测试作者</span></dd>
        <dd class="book_other">更新时间：12-22 20:34</dd>
        <dd class="book_other">最新章节：<a href="/b_89539/1.html">第1章 出发</a></dd></dl>`],
      [bookUrl, `<meta property="og:novel:book_name" content="${query}">
        <meta property="og:novel:author" content="测试作者">
        <ul id="chapterRangeList"><li><a href="/b_89539/1.html">第1章 出发</a></li></ul>`],
      [chapterUrl, `<script>$.post('/novelsearch/chapter/transcode.html',
        {siteid:'44',url:'${publicTextUrl}'},function(res){});</script>`],
      [chapterBodyUrl.href, `<title>妙书阁 友情提示信息</title><h2>妙书阁成功提示</h2>
        <p class="success">示例正文一。<br/>示例正文二。</p>`],
    ]);
    const fetchImpl = vi.fn(async (url: string) => {
      expect(markup.has(url)).toBe(true);
      return new Response(markup.get(url));
    });
    const { catalog } = await fetchCatalog({ catalogUrl: MIAOSHUGE_CATALOG_URL, authType: 'none', fetchImpl });
    expect(catalog.books[0]).toMatchObject({ title: query, downloadUrl: bookUrl });
    const search = await searchOpdsCatalog({
      catalogUrl: MIAOSHUGE_CATALOG_URL, searchUrlTemplate: catalog.searchUrlTemplate!,
      authType: 'none', query, fetchImpl,
    });
    expect(search.catalog.books[0]).toMatchObject({ title: query, author: '测试作者', downloadUrl: bookUrl });
    const { bytes } = await downloadBookBytes({
      url: search.catalog.books[0]!.preview!.url, authType: 'none', format: 'txt', fetchImpl,
    });
    expect(new TextDecoder().decode(bytes)).toContain('示例正文一。\n\n示例正文二。');
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([...markup.keys()]);
    expect(isMainlandNovelPublicUrl(chapterBodyUrl)).toBe(true);
    chapterBodyUrl.searchParams.append('siteid', '44');
    expect(isMainlandNovelPublicUrl(chapterBodyUrl)).toBe(false);
    chapterBodyUrl.searchParams.set('siteid', '44');
    chapterBodyUrl.searchParams.set('url', `${publicTextUrl}?extra=1`);
    expect(isMainlandNovelPublicUrl(chapterBodyUrl)).toBe(false);
  });

  it('落吧从搜索结果跨过第 100 项目录，读完末章的全部分页', async () => {
    const catalogUrl = LUOBA_CATALOG_URL;
    const bookUrl = new URL('/0/925/', catalogUrl).href;
    const chapterUrl = (id: string | number) => `${bookUrl}${id}.html`;
    const searchUrl = new URL('/search.php', catalogUrl);
    searchUrl.searchParams.set('q', '测试长篇');
    const links = (ids: number[]) => ids.map((id) => `<li><a href="${chapterUrl(id)}">第${id}章</a></li>`).join('');
    const directory = (from: number, to: number) => `<meta property="og:novel:book_name" content="测试长篇">
      <meta property="og:novel:latest_chapter_url" content="${chapterUrl(101)}">
      <div class="book_list book_list2"><h2>章节列表，第${from}章~ ${to}章/共101章</h2>
      <ul>${links(Array.from({ length: to - from + 1 }, (_, index) => from + index))}</ul></div>`;
    const row = `<dl><dd><h3><a href="${bookUrl}">[科幻]测试长篇</a></h3></dd><dd class="book_other">作者：<span>测试作者</span></dd></dl>`;
    const pages = new Map([
      [catalogUrl, row], [searchUrl.href, row], [bookUrl, directory(1, 100)],
      [`${bookUrl}index_2.html`, directory(101, 101)],
      [chapterUrl(100), '<article class="font_max">第 100 章正文。</article>'],
      [chapterUrl(101), `<article class="font_max">末章第一页。</article><a id="next" href="${chapterUrl('101_2')}">下一章</a>`],
      [chapterUrl('101_2'), '<article class="font_max">末章第二页。<br>正文完。</article>'],
    ]);
    const fetchImpl = vi.fn(async (url: string) => new Response(pages.get(url), { status: pages.has(url) ? 200 : 404 }));
    const { catalog } = await fetchCatalog({ catalogUrl, authType: 'none', fetchImpl });
    const { catalog: results } = await searchOpdsCatalog({
      catalogUrl, authType: 'none', searchUrlTemplate: catalog.searchUrlTemplate!, query: '测试长篇', fetchImpl,
    });
    expect(results.books[0]).toMatchObject({ author: '测试作者', title: '测试长篇', downloadUrl: bookUrl });

    const result = await downloadMainlandNovelChapterBatch({ url: bookUrl, startChapterIndex: 99, chapterCount: 2, fetchImpl });
    expect(result).toMatchObject({ totalChapters: 101, hasMoreChapters: false, chapters: [
      { chapterIndex: 100, body: '第 100 章正文。' }, { chapterIndex: 101, body: '末章第一页。\n\n末章第二页。\n\n正文完。' },
    ] });
    pages.delete(chapterUrl('101_2'));
    const incomplete = await downloadMainlandNovelChapterBatch({ url: bookUrl, startChapterIndex: 99, chapterCount: 2, fetchImpl });
    expect(incomplete).toMatchObject({ fetchedChapterCount: 1, hasMoreChapters: true, chapters: [{ chapterIndex: 100 }] });
  });

  it('妙书阁从分页目录取回第 201 章，并以 data-total 与 data-last 的较大值作为整部章数', async () => {
    const bookUrl = new URL('/b_89539/', MIAOSHUGE_CATALOG_URL).href;
    const basePath = '/novelsearch/novel/range.html?novelid=89539&novelkey=test-novel';
    const rangeUrl = new URL(`${basePath}&start=201&end=400`, bookUrl);
    const chapterUrl = `${bookUrl}201.html`;
    const initialChapters = Array.from({ length: 200 }, (_, index) =>
      `<li><a href="${index + 1}.html">第${index + 1}章</a></li>`).join('');
    const initialBookPage = `<meta property="og:novel:book_name" content="测试作品">
        <div id="chapterRangeBox" data-total="144" data-last="201" data-url="${basePath}"></div>
        <ul id="chapterRangeList">${initialChapters}</ul>`;
    const responses = new Map([
      [bookUrl, initialBookPage],
      [rangeUrl.href, JSON.stringify({ status: 1, start: 201, data: [{ url_read: chapterUrl, name: '第201章 终章' }] })],
      [chapterUrl, '<h2>妙书阁成功提示</h2><p class="success">最终章节正文。</p>'],
    ]);
    const fetchImpl = vi.fn(async (url: string) => new Response(responses.get(url), { status: responses.has(url) ? 200 : 404 }));

    const result = await downloadMainlandNovelChapterBatch({ url: bookUrl, startChapterIndex: 200, chapterCount: 1, fetchImpl });
    expect(result).toMatchObject({ totalChapters: 201, hasMoreChapters: false, fetchedChapterCount: 1 });
    expect(result.chapters[0]).toMatchObject({ chapterIndex: 201, body: '最终章节正文。' });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([...responses.keys()]);
    expect(isMainlandNovelPublicUrl(rangeUrl)).toBe(true);
    rangeUrl.searchParams.set('end', '401');
    expect(isMainlandNovelPublicUrl(rangeUrl)).toBe(false);

    // data-total 小于 data-last 是原站常态（原站脚本取两者最大值）；但首屏目录缺章仍要拒绝。
    responses.set(bookUrl, initialBookPage.replace('<li><a href="1.html">第1章</a></li>', ''));
    fetchImpl.mockClear();
    await expect(downloadMainlandNovelChapterBatch({ url: bookUrl, fetchImpl })).rejects.toThrow('章节目录不完整');
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([bookUrl]);
  });

  it('落吧去除章节正文中的「第(n/m)页」标记，缘起书屋去除标题后的分类后缀', async () => {
    const luobaBook = 'https://www.luo8.cc/0/925/';
    const luobaFetch = vi.fn(async (url: string) => {
      if (url === luobaBook) {
        return new Response(`<meta property="og:novel:book_name" content="分页标记测试">
          <meta property="og:novel:latest_chapter_url" content="${luobaBook}1.html">
          <div class="book_list book_list2"><h2>章节列表，第1章~ 1章/共1章</h2>
          <ul><li><a href="/0/925/1.html">第1章 开篇</a></li></ul></div>`);
      }
      if (url === `${luobaBook}1.html`) {
        return new Response('<article class="font_max"><br>&nbsp;&nbsp;第(1/2)页<br><br>第一段正文。<br><br>第(1/2)页<br></article><a id="next" href="/0/925/1_2.html">下一章</a>');
      }
      if (url === `${luobaBook}1_2.html`) {
        return new Response('<article class="font_max"><br>第(2/2)页<br>第二段正文。<br>第(2/2)页<br></article><a id="next" href="/0/925/2.html">下一章</a>');
      }
      return new Response('not found', { status: 404 });
    });
    const luobaBatch = await downloadMainlandNovelChapterBatch({ url: luobaBook, chapterCount: 1, fetchImpl: luobaFetch });
    expect(luobaBatch.chapters[0]?.body).toBe('第一段正文。\n\n第二段正文。');

    const yuanqiBook = 'https://www.yuanqinovel.com/novel/ab12-%E6%B5%8B%E8%AF%95';
    const yuanqiFetch = vi.fn(async (url: string) => {
      if (url === yuanqiBook) {
        return new Response(`<h1 class="novel-title" itemprop="name">测试作品 · 言情小说</h1>
          <span class="pagination-desc">第1/1页，共1章</span>
          <ul id="chapterList"><li><a href="/novel/ab12/chapter/c1">第1章 开篇</a></li></ul>`);
      }
      if (url === 'https://www.yuanqinovel.com/novel/ab12/chapter/c1') {
        return new Response('<div class="chapter-body"><p>正文内容。</p></div>');
      }
      return new Response('not found', { status: 404 });
    });
    const yuanqiBatch = await downloadMainlandNovelChapterBatch({ url: yuanqiBook, chapterCount: 1, fetchImpl: yuanqiFetch });
    expect(yuanqiBatch.bookTitle).toBe('测试作品');
    expect(yuanqiBatch.chapters[0]?.body).toBe('正文内容。');
  });

  it('缘起书屋按首张目录的游标准确续读，且末页必须与原站末章一致', async () => {
    const origin = 'https://www.yuanqinovel.com';
    const bookUrl = `${origin}/novel/ab12`;
    const chapter = (number: number) => `${bookUrl}/chapter/c${number}`;
    const page = (number: number) => `${bookUrl}/chapters/c${number}`;
    const directory = (pageNumber: number, first: number, count: number) => `<h1 itemprop="name">测试作品</h1>
      <a class="btn-latest-chapter" href="${chapter(401)}">最新章节</a>
      <span class="chapter-count">(共401章)</span><span class="pagination-desc">第${pageNumber}/3页，共401章</span>
      <a href="${page(2)}#chapters" class="page-range-link">2</a><a href="${page(3)}#chapters" class="page-range-link">3</a>
      <ul id="chapterList">${Array.from({ length: count }, (_, index) =>
        `<li><a href="${chapter(first + index)}">第${first + index}章</a></li>`).join('')}</ul>`;
    const pages = new Map([
      [bookUrl, directory(1, 1, 200)], [page(2), directory(2, 201, 200)], [page(3), directory(3, 401, 1)],
      [chapter(200), '<div class="chapter-body"><p>目录首页最后一章。</p></div>'],
      [chapter(201), '<div class="chapter-body"><p>目录第二页第一章。</p></div>'],
      [chapter(401), '<div class="chapter-body"><p>全书末章正文。</p></div>'],
    ]);
    const fetchImpl = vi.fn(async (url: string) => new Response(pages.get(url), { status: pages.has(url) ? 200 : 404 }));

    const acrossPages = await downloadMainlandNovelChapterBatch({ url: bookUrl, startChapterIndex: 199, chapterCount: 2, fetchImpl });
    expect(acrossPages.chapters.map(({ chapterIndex, body }) => [chapterIndex, body])).toEqual([
      [200, '目录首页最后一章。'], [201, '目录第二页第一章。'],
    ]);
    fetchImpl.mockClear();
    const end = await downloadMainlandNovelChapterBatch({ url: bookUrl, startChapterIndex: 400, chapterCount: 1, fetchImpl });
    expect(end).toMatchObject({ totalChapters: 401, hasMoreChapters: false, chapters: [{ chapterIndex: 401, body: '全书末章正文。' }] });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([bookUrl, page(3), chapter(401)]);
    expect(isMainlandNovelPublicUrl(new URL(page(3)))).toBe(true);
    expect(isMainlandNovelPublicUrl(new URL(`${page(3)}?extra=1`))).toBe(false);

    pages.set(page(3), directory(3, 402, 1));
    await expect(downloadMainlandNovelChapterBatch({ url: bookUrl, startChapterIndex: 400, fetchImpl }))
      .rejects.toThrow('目录末章与原站最新章节不一致');
  });

  it('九霄从站内书名搜索读取作品目录和章节正文', async () => {
    const query = '玄鉴仙族';
    const bookId = '6ad54455b7390f140dbfdccc';
    const chapterId = '6ad54455b7390f140dbfdcd5';
    const bookUrl = new URL(`/sim/book/${bookId}`, JIUXIAO_CATALOG_URL).href;
    const chapterCatalogUrl = new URL(`/api/books/${bookId}/catalog`, JIUXIAO_CATALOG_URL).href;
    const chapterUrl = new URL(`/book/${bookId}/${chapterId}`, JIUXIAO_CATALOG_URL).href;
    const searchUrl = new URL(`/api/books?q=${encodeURIComponent(query)}&limit=24&page=1`, JIUXIAO_CATALOG_URL).href;
    const bookList = JSON.stringify([{
      id: bookId, title: query, author: '季越人', updatedAt: '2026-12-20T19:04:00.000Z',
      description: '作品简介。', latestChapter: '第1671章 测试章节',
    }]);
    const pages = new Map([
      [JIUXIAO_CATALOG_URL, bookList],
      [searchUrl, bookList],
      [bookUrl, `<h1>${query}</h1><a href="/sim/author/${chapterId}">季越人</a>`],
      [chapterCatalogUrl, JSON.stringify({ total: 1, offset: 0, rows: [
        { id: chapterId, title: '第一章 出发', chapter_number: 1 },
      ] })],
      [chapterUrl, '<p class="reader-paragraph"><span class="reader-paragraph-text">示例正文。</span></p>'],
    ]);
    const fetchImpl = vi.fn(async (url: string) => {
      expect(pages.has(url)).toBe(true);
      return new Response(pages.get(url));
    });
    const { catalog } = await fetchCatalog({ catalogUrl: JIUXIAO_CATALOG_URL, authType: 'none', fetchImpl });
    expect(catalog.books[0]).toMatchObject({ title: query, downloadUrl: bookUrl });
    const search = await searchOpdsCatalog({
      catalogUrl: JIUXIAO_CATALOG_URL, searchUrlTemplate: catalog.searchUrlTemplate!,
      authType: 'none', query, fetchImpl,
    });
    const result = search.catalog.books[0]!;
    expect(result).toMatchObject({ title: query, author: '季越人', downloadUrl: bookUrl });
    const { bytes } = await downloadBookBytes({ url: result.preview!.url, authType: 'none', format: 'txt', fetchImpl });
    expect(new TextDecoder().decode(bytes)).toContain('第一章 出发\n\n示例正文。');
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([...pages.keys()]);
  });

  it('Lust In Pages 支持目录翻页、书名搜索及同页章节试读', async () => {
    const query = 'Example Novel';
    const searchUrl = new URL(`/?s=${encodeURIComponent(query)}`, LUST_IN_PAGES_CATALOG_URL).href;
    const bookUrl = new URL('/2026/12/21/example-novel/', LUST_IN_PAGES_CATALOG_URL).href;
    const listing = `<li class="wp-block-post post-101 type-post status-publish category-story">
      <h3 class="wp-block-post-title"><a href="${bookUrl}">${query}</a></h3></li>`;
    const pages = new Map([
      [LUST_IN_PAGES_CATALOG_URL, `${listing}<a class="wp-block-query-pagination-next" href="?query-55-page=2">Next Page</a>`],
      [searchUrl, `<title>Search Results for Example Novel</title>${listing.replace('category-story', 'category-gothic-romance')}`],
      [bookUrl, `<h1 class="wp-block-post-title">${query}</h1><div class="entry-content wp-block-post-content">
        <p>Fiction for adults 18+ · Free to read.</p>
        <h2>Chapter 1: Opening</h2><p>First chapter.</p>
        <h2>Chapter 2: Crossing</h2><p>Second chapter.</p>
        <h2>Chapter 3: Home</h2><p>Third chapter.</p></div>`],
    ]);
    const fetchImpl = vi.fn(async (url: string) => {
      expect(pages.has(url)).toBe(true);
      return new Response(pages.get(url));
    });
    const { catalog } = await fetchCatalog({ catalogUrl: LUST_IN_PAGES_CATALOG_URL, authType: 'none', fetchImpl });
    expect(catalog.nextPageUrl).toBe(`${LUST_IN_PAGES_CATALOG_URL}?query-55-page=2`);
    const search = await searchOpdsCatalog({
      catalogUrl: LUST_IN_PAGES_CATALOG_URL, searchUrlTemplate: catalog.searchUrlTemplate!,
      authType: 'none', query, fetchImpl,
    });
    const book = search.catalog.books[0]!;
    expect(book).toMatchObject({ title: query, downloadUrl: bookUrl });
    const { bytes } = await downloadBookBytes({ url: book.preview!.url, authType: 'none', format: 'txt', fetchImpl });
    const preview = new TextDecoder().decode(bytes);
    expect(preview).toContain('Chapter 1: Opening\n\nFirst chapter.');
    expect(preview).toContain('Second chapter.');
    expect(preview).not.toContain('Third chapter.');
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([...pages.keys()]);
  });

  it('同页包含完整正文的书籍导入时保留第 24 章之后的内容', async () => {
    const url = new URL('/2026/12/21/complete-book/', LUST_IN_PAGES_CATALOG_URL).href;
    const sections = Array.from({ length: 25 }, (_, index) =>
      `<h2>Chapter ${index + 1}: Example</h2><p>正文 ${index + 1}。</p>`).join('');
    const fetchImpl = vi.fn(async () => new Response(`<h1 class="wp-block-post-title">Complete Book</h1>
      <div class="wp-block-post-content"><p>Fiction for adults 18+ · Free to read.</p>${sections}</div>`));
    const { bytes } = await downloadBookBytes({ url, authType: 'none', format: 'txt', fetchImpl });
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('Chapter 25: Example\n\n正文 25。');
    expect(text).not.toContain('本次已抓取前 24 章');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('小说狂人的搜索结果须核对成人分类，只试读公开章节', async () => {
    const query = '測試連載';
    const origin = new URL(CZBOOKS_ADULT_CATALOG_URL).origin;
    const adult = `${origin}/n/cr1234`;
    const general = `${origin}/n/cr5678`;
    const search = `${origin}/s/${encodeURIComponent(query)}?q=${encodeURIComponent(query)}`;
    const chapter = `${adult}/crabc`;
    const card = (book: string, state = '') => `<li class="novel-item-wrapper"><div class="novel-item">
      <a href="${book}"><div class="novel-item-state">${state}</div>
        <div class="novel-item-title">${query}</div></a>
      <div class="novel-item-date">2026-12-22</div></div></li>`;
    const book = `<h1>${query}</h1><a id="novel-category" href="/c/herotic">情色工口</a>
      <ul id="chapter-list"><li><a href="${chapter}?chapterNumber=0">第一章</a></li>
      <li><a href="${adult}/crdef?chapterNumber=1">第二章（付費試閱）</a></li></ul>`;
    const pages = new Map([
      [CZBOOKS_ADULT_CATALOG_URL, card(adult) + card(general, '試閱本')],
      [search, card(adult) + card(general)],
      [adult, book],
      [general, '<a id="novel-category" href="/c/romance">言情</a>'],
      [chapter, '<div class = "content">公开正文。<br />第二段。</div>'],
    ]);
    const fetchImpl = vi.fn(async (url: string) => {
      expect(pages.has(url)).toBe(true);
      return new Response(pages.get(url));
    });
    const options = { catalogUrl: CZBOOKS_ADULT_CATALOG_URL, authType: 'none' as const, fetchImpl };
    const { catalog } = await fetchCatalog(options);
    expect(catalog.books.map(({ downloadUrl }) => downloadUrl)).toEqual([adult]);
    expect(catalog.nextPageUrl).toBe(`${origin}/c/blerotic/1`);
    const result = await searchOpdsCatalog({ ...options, query, searchUrlTemplate: catalog.searchUrlTemplate! });
    expect(result.catalog.books.map(({ downloadUrl }) => downloadUrl)).toEqual([adult]);
    const { bytes } = await downloadBookBytes({
      url: result.catalog.books[0]!.preview!.url, authType: 'none', format: 'txt', fetchImpl,
    });
    expect(new TextDecoder().decode(bytes)).toContain('第一章\n\n公开正文。\n\n第二段。');
  });

  it('Penana 成人目录可翻页并在最后一页停止', async () => {
    const card = (id: number) => `<div class="newXbox storydata" data-id="${id}">
      <a class="newBookTitle" href="/story/${id}">測試書目 ${id}</a>
      <div class="storyTag"><a href="/tag/r18">r18</a></div></div>`;
    const nextPageUrl = `${PENANA_CATALOG_URL}&page=2`;
    const fetchImpl = vi.fn(async (url: string) => new Response(url === nextPageUrl
      ? card(21) : Array.from({ length: 12 }, (_, i) => card(i + 1)).join('')));
    const options = { catalogUrl: PENANA_CATALOG_URL, authType: 'none' as const, fetchImpl };
    const first = (await fetchCatalog(options)).catalog;
    expect(first.nextPageUrl).toBe(nextPageUrl);
    const second = (await fetchNextCatalogPage({ ...options, nextPageUrl })).catalog;
    expect(second.books.map(({ id }) => id)).toEqual(['penana-21']);
    expect(second.nextPageUrl).toBeUndefined();
  });

  it('Penana 成人书源把搜索限定在 R18 书目并试读公开章节', async () => {
    const query = '测试连载';
    const searchUrl = new URL(`/search.php?search=${encodeURIComponent(query)}&l=zh`, PENANA_CATALOG_URL).href;
    const bookUrl = new URL('/story/233208', PENANA_CATALOG_URL).href;
    const chapterPath = '/story/233208/test-story/issue/1';
    const chapterUrl = new URL(chapterPath, PENANA_CATALOG_URL).href;
    const publicCard = `<div class="newXbox p0 storydata" data-id="233208">
        <span title="最後更新" class="time">4 天前 · 更新至#8</span>
        <div class="newAuthorname">测试作者</div><a class="newBookTitle" href="/story/233208">${query}</a>
        <div class="storyTag"><a href="/tag/r18"><span class="story_tag">r18</span></a></div></div>`;
    const untaggedCard = `<div class="newXbox p0 storydata" data-id="98700">
        <a class="newBookTitle" href="/story/98700">${query}普通同名结果</a>
        <div class="storyTag"><a href="/tag/romance"><span class="story_tag">romance</span></a></div></div>`;
    const pages = new Map([
      [PENANA_CATALOG_URL, `<title>標籤（Tags） | Penana</title>${publicCard}`],
      [searchUrl, `<title>搜尋 | Penana</title>${untaggedCard}${publicCard}`],
      [bookUrl, `<title>${query} | Penana</title><a href="/tag?name=r18">r18</a>
        <a href="${chapterPath}" class="twrapper thbox hovergrey" id="issue_123">
          <div class="toc1">第一章 出发<span class="statusBadge"></span></div></a>
        <a href="/story/233208/test-story/issue/2" class="twrapper thbox hovergrey" id="issue_124">
          <div class="toc1">第二章<span class="statusBadge"><i class="greylock"></i></span></div></a>`],
      [chapterUrl, '<div class="readtext autolink overflowhidden"><p>示例正文。</p></div>'],
    ]);
    const fetchImpl = vi.fn(async (url: string) => {
      expect(pages.has(url)).toBe(true);
      return new Response(pages.get(url));
    });
    const { catalog } = await fetchCatalog({ catalogUrl: PENANA_CATALOG_URL, authType: 'none', fetchImpl });
    expect(catalog.books[0]).toMatchObject({ title: query, downloadUrl: bookUrl });
    const result = await searchOpdsCatalog({
      catalogUrl: PENANA_CATALOG_URL, searchUrlTemplate: catalog.searchUrlTemplate!,
      authType: 'none', query, fetchImpl,
    });
    expect(result.catalog.books).toMatchObject([{ title: query, author: '测试作者', downloadUrl: bookUrl }]);
    const { bytes } = await downloadBookBytes({
      url: result.catalog.books[0]!.preview!.url, authType: 'none', format: 'txt', fetchImpl,
    });
    expect(new TextDecoder().decode(bytes)).toContain('第一章 出发\n\n示例正文。');
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([...pages.keys()]);
  });

  it('书海阁保留更新目录翻页并拼接移动版章节正文', async () => {
    const bookUrl = new URL('/123/', SHUHAI_CATALOG_URL).href;
    const chapterUrl = `${bookUrl}10.html`;
    const nextPageUrl = `${bookUrl}10_2.html`;
    const pages = new Map([
      [SHUHAI_CATALOG_URL, `<ul><li><p class="bookname"><a href="/123/">测试网文</a></p></li></ul>
        <a href="/lastupdate/2.html">下一页</a>`],
      [bookUrl, '<h1>测试网文 列表</h1><ul class="read"><li><a href="/123/10.html">第一章 出发</a></li></ul>'],
      [chapterUrl, '<div class="content"><p>首段正文。</p></div><a href="/123/10_2.html">下一页</a>'],
      [nextPageUrl, '<div class="content"><p>末段正文。</p></div><a href="/123/11.html">下一章</a>'],
    ]);
    const fetchImpl = vi.fn(async (url: string) => {
      expect(pages.has(url)).toBe(true);
      return new Response(pages.get(url));
    });
    const { catalog } = await fetchCatalog({ catalogUrl: SHUHAI_CATALOG_URL, authType: 'none', fetchImpl });
    expect(catalog.nextPageUrl).toBe(new URL('/lastupdate/2.html', SHUHAI_CATALOG_URL).href);
    const { bytes } = await downloadBookBytes({
      url: catalog.books[0]!.preview!.url, authType: 'none', format: 'txt', fetchImpl,
    });
    expect(new TextDecoder().decode(bytes)).toContain('第一章 出发\n\n首段正文。\n\n末段正文。');
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      SHUHAI_CATALOG_URL, bookUrl, chapterUrl, nextPageUrl,
    ]);
  });

  it('fetchCatalog 拉取 17K 主入口时自动并发聚合多分类并容忍子频道失败', async () => {
    const mockFetch = vi.fn(async (input: string) => {
      if (input === NOVEL_17K_UNIFIED_CATALOG_URL) {
        return new Response(
          SAMPLE_17K_CATALOG_HTML.replace('493239', '100001').replace('修罗武神', '主榜独有新书'),
          { status: 200, headers: { 'Content-Type': 'text/html' } }
        );
      }
      if (input.includes('/2_21_0_0_0_2_1_0_1.html')) {
        return new Response(SAMPLE_17K_CATALOG_HTML, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (input.includes('/2_3_0_0_0_2_1_0_1.html')) {
        return new Response(
          SAMPLE_17K_CATALOG_HTML.replace(/493239/g, '200002').replace('修罗武神', '都市高手'),
          { status: 200, headers: { 'Content-Type': 'text/html' } }
        );
      }
      return new Response('temporary error', { status: 503 });
    });

    const res = await fetchCatalog({
      catalogUrl: NOVEL_17K_UNIFIED_CATALOG_URL,
      authType: 'none',
      fetchImpl: mockFetch,
    });
    expect(res.catalog.sourceName).toBe('17K 小说网');
    expect(res.catalog.categories.map((c) => c.label)).toEqual(['最新连载', '玄幻奇幻', '都市小说']);
    expect(res.catalog.books.map((b) => b.title)).toContain('主榜独有新书');
    expect(res.catalog.books.map((b) => b.title)).toContain('修罗武神');
    expect(res.catalog.books.map((b) => b.title)).toContain('都市高手');
  });

  it('精选源市场在图书、漫画、影视三频道均实现一网站一入口，并保留被隐藏旧预设的可用性', () => {
    const assertUniqueSites = (presets: ReturnType<typeof getCuratedPresetsByMediaKind>, label: string) => {
      const seenSiteKeys = new Set<string>();
      for (const preset of presets) {
        const url = new URL(preset.catalogUrl);
        const repoMatch =
          url.hostname === 'api.github.com' ? url.pathname.match(/^\/repos\/([^/]+\/[^/]+)/) : null;
        const baseKey = repoMatch?.[1] ? `github:${repoMatch[1].toLowerCase()}` : url.hostname.toLowerCase();
        const siteKey = preset.adult ? `adult:${baseKey}` : baseKey;
        expect(seenSiteKeys.has(siteKey), `${label} 重复站点: ${siteKey} (${preset.id})`).toBe(false);
        seenSiteKeys.add(siteKey);
      }
    };

    const bookVisible = getCuratedPresetsByMediaKind('book');
    const bookGroups = groupCuratedPresets(bookVisible);
    expect(bookGroups.map((g) => [g.categoryLabel, g.items.length])).toEqual([
      ['图书源', 1],
      ['热门网文', 5],
      ['轻小说', 1],
      ['综合书库', 6],
    ]);
    expect(bookVisible.every((preset) => preset.adapterStatus === 'ready')).toBe(true);
    expect(bookVisible.filter((preset) => preset.language !== 'zh').map(({ id }) => id)).toEqual([]);
    const adultBooks = bookGroups.find((group) => group.categoryId === 'book_adult')?.items ?? [];
    expect(adultBooks).toEqual([]);
    const fullBooks = bookGroups.find((group) => group.categoryId === 'zh_book_sources')?.items ?? [];
    expect(fullBooks.map(({ id }) => id)).toEqual(['cybercommy-chinese-tech-ebooks']);
    expect(isAdultCuratedSource({ catalogUrl: PENANA_CATALOG_URL, mediaKind: 'book' })).toBe(true);
    expect(bookVisible.filter((preset) => matchesCuratedSourceQuery(preset, '高质量')).map(({ id }) => id))
      .toEqual([]);
    assertUniqueSites(bookVisible, '图书');

    const comicVisible = getCuratedPresetsByMediaKind('comic');
    const comicGroups = groupCuratedPresets(comicVisible);
    expect(comicGroups.map((g) => [g.categoryLabel, g.items.length])).toEqual([
      ['国漫直读', 3],
      ['连载与完结', 1],
      ['条漫与短篇', 1],
      ['成人 18+', 1],
    ]);
    assertUniqueSites(comicVisible, '漫画');

    const videoVisible = getCuratedPresetsByMediaKind('video');
    const videoGroups = groupCuratedPresets(videoVisible);
    expect(videoGroups.map((g) => [g.categoryLabel, g.items.length])).toEqual([
      ['国漫', 1],
      ['电影剧集', 13],
      ['直播频道', 1],
      ['成人 18+', 4],
    ]);
    assertUniqueSites(videoVisible, '影视');
    expect(videoVisible.some((preset) => preset.id === 'baidu-vod')).toBe(true);
    for (const restoredId of ['huya-vod', 'guangsu-vod']) {
      expect(videoVisible.find((preset) => preset.id === restoredId)?.videoResolutions).toEqual(['1080p', '720p']);
    }

    for (const hiddenId of ['gutenberg-zh-new']) {
      const preset = CURATED_BOOK_SOURCE_PRESETS.find((p) => p.id === hiddenId)!;
      expect(preset.showInMarket).toBe(false);
      expect(isUnavailableCuratedSource(preset)).toBe(false);
    }
    for (const restoredId of [
      'netkiller-chinese-tutorials', 'saberongo-classics-zh-epub',
      'amusewiki-zh-library', 'gutenberg-zh', 'zaobook-updates', 'shuhai-updates',
      'wenku8-zh-cn-anime', 'miaoshuge-updates',
      'yuanqi-updates', 'luoba-completed',
    ]) {
      expect(bookVisible.some((preset) => preset.id === restoredId)).toBe(true);
    }
    for (const retiredId of [
      'bqquge-updates', 'jiuxiao-updates', 'deqixs-xuanhuan', 'kaixinguo-updates', 'litmemo-updates', 'penana-r18-zh',
      'czbooks-adult-originals', 'lust-in-pages-en', 'wikisource-adult-classics-zh', 'gutenberg-adult-zh',
      'haodoo-full-ebooks', 'cbeta-full-ebooks', 'occultschool-zh-ebooks', 'xingchake-serials',
      'wenku8-zh-cn-allvisit',
      '17k-free-latest', 'zongheng-hot-novels', 'heiyan-hot-novels',
      'wikisource-zh-ming-novels', 'wikisource-en-opds', 'gutenberg-popular', 'gutenberg-adult-en',
      'arxiv-cs-lg', 'standard-ebooks-patron',
    ]) {
      const preset = CURATED_BOOK_SOURCE_PRESETS.find((candidate) => candidate.id === retiredId)!;
      expect(bookVisible).not.toContain(preset);
      expect(isUnavailableCuratedSource(preset)).toBe(true);
    }
    expect(isUnavailableCuratedSource({ catalogUrl: 'https://zaobook.com/latest' })).toBe(false);
    expect(isUnavailableCuratedSource({ catalogUrl: `${PENANA_CATALOG_URL}&page=2` })).toBe(true);
    expect(isUnavailableCuratedSource({ catalogUrl: 'https://opds.wol.moe/zh_CN/anime.xml?page=2' })).toBe(false);
    expect(comicVisible.filter((preset) => preset.adult).map((preset) => preset.id)).toEqual([
      'mangadex-zh-adult',
    ]);
    for (const hiddenId of [
      'mangadex-zh-latest', 'mangadex-zh-hk-adult',
      'mangadex-ja-zh-adult', 'mangadex-ko-zh-adult',
      'renta-tw-gentleman-comics-official', 'toomics-tc-official',
      'mangadex-en-adult-latest', 'the-cummoner-adult-rss', 'wand-scum-adult-rss',
      'mangadex-ko-zh-adult-old-list', 'river-543-zh-atom', 'maruschai-zh-rss',
      'mixflavor-zh-rss', 'xkcd-tw-atom', 'heartmelt-four-panel-zh-rss',
    ]) {
      const preset = CURATED_COMIC_SOURCE_PRESETS.find((p) => p.id === hiddenId)!;
      expect(comicVisible).not.toContain(preset);
      expect(isUnavailableCuratedSource(preset)).toBe(true);
    }
    for (const hiddenId of ['iptv-zh-public', 'modu-domestic-animation']) {
      const preset = CURATED_VIDEO_SOURCE_PRESETS.find((p) => p.id === hiddenId)!;
      expect(preset.showInMarket).toBe(false);
      expect(isUnavailableCuratedSource(preset)).toBe(false);
    }
    expect(videoVisible.some((p) => p.id === 'modu-vod')).toBe(true);
    expect(videoVisible.some((p) => p.id === 'niuniu-domestic-animation')).toBe(true);
    expect(videoVisible.some((p) => p.id === 'niuniu-vod')).toBe(false);
  });

  it('无损聚合轻小说文库四榜与古腾堡多专题，并按 arXiv 学科标签分类', async () => {
    const makeWolFeed = (title: string, id: string) => `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>${title}</title>
        <entry>
          <id>urn:wol:${id}</id>
          <title>${title}示例</title>
          <author><name>作者</name></author>
          <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="https://opds.wol.moe/zh_CN/epub/${id}.epub"/>
        </entry>
      </feed>`;
    const wolFetch = vi.fn(async (input: string) => {
      if (input.includes('anime.xml')) return new Response(makeWolFeed('动画化', '101'), { status: 200, headers: { 'Content-Type': 'application/atom+xml' } });
      if (input.includes('lastUpdate.xml')) return new Response(makeWolFeed('更新', '102'), { status: 200, headers: { 'Content-Type': 'application/atom+xml' } });
      if (input.includes('fullFlag.xml')) return new Response(makeWolFeed('完本', '103'), { status: 200, headers: { 'Content-Type': 'application/atom+xml' } });
      if (input.includes('postDate.xml')) return new Response(makeWolFeed('新作', '104'), { status: 200, headers: { 'Content-Type': 'application/atom+xml' } });
      return new Response('missing', { status: 404 });
    });
    const wolRes = await fetchCatalog({
      catalogUrl: 'https://opds.wol.moe/zh_CN/anime.xml',
      authType: 'none',
      fetchImpl: wolFetch,
    });
    expect(wolRes.catalog.sourceName).toBe('轻小说文库');
    expect(wolRes.catalog.categories.map((c) => c.label)).toEqual(['动画化精选', '最近更新', '完本小说', '新作入库']);
    expect(wolRes.catalog.books).toHaveLength(4);

    const makePgStubFeed = (id: string, title: string) => `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Gutenberg</title>
        <entry>
          <id>https://www.gutenberg.org/ebooks/${id}.opds</id>
          <title>${title}</title>
          <content>Author ${id}</content>
          <link rel="subsection" type="application/atom+xml;profile=opds-catalog" href="https://www.gutenberg.org/ebooks/${id}.opds"/>
        </entry>
      </feed>`;
    const pgFetch = vi.fn(async (input: string) => {
      if (input.includes('sort_order=release_date')) return new Response(makePgStubFeed('1004', '新入库示例'), { status: 200, headers: { 'Content-Type': 'application/atom+xml' } });
      if (input.includes('query=l.zh')) return new Response(makePgStubFeed('1001', '红楼梦'), { status: 200, headers: { 'Content-Type': 'application/atom+xml' } });
      if (input.includes('subject/4292.opds')) return new Response(makePgStubFeed('1002', '儒林外史'), { status: 200, headers: { 'Content-Type': 'application/atom+xml' } });
      if (input.includes('query=philosophy')) return new Response(makePgStubFeed('1003', 'Republic'), { status: 200, headers: { 'Content-Type': 'application/atom+xml' } });
      return new Response('skip', { status: 503 });
    });
    const pgRes = await fetchCatalog({
      catalogUrl: 'https://www.gutenberg.org/ebooks/search.opds/?query=l.zh',
      authType: 'none',
      fetchImpl: pgFetch,
    });
    expect(pgRes.catalog.sourceName).toBe('古腾堡计划');
    expect(pgRes.catalog.categories.map((c) => c.label)).toEqual(['中文名著', '中文新入库', '清代小说', '哲学思想']);
    expect(pgRes.catalog.books.map((b) => b.title)).toEqual(['红楼梦', '新入库示例', '儒林外史', 'Republic']);
    // 确认子专题直接通过 stub 合成，没有发额外单书 .opds 请求
    expect(pgFetch.mock.calls.some(([url]) => /\/ebooks\/100[23]\.opds$/.test(String(url)))).toBe(false);

    const arxivXml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>arXiv</title>
        <entry>
          <id>http://arxiv.org/abs/2612.1</id>
          <title>AI Paper</title>
          <category term="cs.AI"/>
          <link href="https://arxiv.org/pdf/2612.1" rel="related" type="application/pdf"/>
        </entry>
        <entry>
          <id>http://arxiv.org/abs/2612.2</id>
          <title>NLP Paper</title>
          <category term="cs.CL"/>
          <link href="https://arxiv.org/pdf/2612.2" rel="related" type="application/pdf"/>
        </entry>
        <entry>
          <id>http://arxiv.org/abs/2612.3</id>
          <title>ML Paper</title>
          <category term="cs.LG"/>
          <link href="https://arxiv.org/pdf/2612.3" rel="related" type="application/pdf"/>
        </entry>
        <entry>
          <id>http://arxiv.org/abs/2612.4</id>
          <title>Quant Paper</title>
          <category term="q-fin.TR"/>
          <link href="https://arxiv.org/pdf/2612.4" rel="related" type="application/pdf"/>
        </entry>
      </feed>`;
    const parsedArxiv = parseOpds12AtomXml(arxivXml, 'https://export.arxiv.org/api/query?search_query=cat:cs.AI');
    expect(parsedArxiv.categories.map((c) => c.label)).toEqual(['人工智能', '大模型与 NLP', '机器学习', '量化金融']);
  });

  it('聚合 IPTV-org 国内高清频道并支持按中文分类筛选', async () => {
    clearM3uPlaylistCache();
    const cnTrack = getVerifiedIptvChannels(new URL('https://iptv-org.github.io/iptv/countries/cn.m3u'))![0]!;
    const twTrack = getVerifiedIptvChannels(new URL('https://iptv-org.github.io/iptv/countries/tw.m3u'))![0]!;
    const m3uFetch = vi.fn(async (input: string) => {
      if (input.endsWith('/countries/cn.m3u')) {
        return new Response(`#EXTM3U\n#EXTINF:-1 tvg-id="${cnTrack[0]}",Anhui TV\n${cnTrack[1]}\n`, { status: 200 });
      }
      if (input.endsWith('/countries/tw.m3u')) {
        return new Response(`#EXTM3U\n#EXTINF:-1 tvg-id="${twTrack[0]}",Taiwan TV\n${twTrack[1]}\n`, { status: 200 });
      }
      return new Response('#EXTM3U\n', { status: 200 });
    });

    const all = await fetchM3uCatalog({ catalogUrl: IPTV_UNIFIED_CATALOG_URL, fetchImpl: m3uFetch });
    expect(all.categories?.map((c) => c.label)).toEqual(['中国电视', '台湾电视']);
    expect(all.items).toHaveLength(2);

    const onlyTw = await fetchM3uCatalog({
      catalogUrl: IPTV_UNIFIED_CATALOG_URL,
      categoryId: '台湾电视',
      fetchImpl: m3uFetch,
    });
    expect(onlyTw.items).toHaveLength(1);
    expect(onlyTw.items[0]?.category).toBe('台湾电视');

    const fullHd = await fetchM3uCatalog({
      catalogUrl: IPTV_UNIFIED_CATALOG_URL,
      query: '1080p',
      fetchImpl: m3uFetch,
    });
    expect(fullHd.items).toHaveLength(1);
    expect(fullHd.items[0]?.title).toBe('安徽卫视');
    clearM3uPlaylistCache();
  });

  it('保留子分类独立 nextPageUrl 并支持按 categoryId 翻页合并', async () => {
    const make17kPage = (bookId: string, title: string) =>
      SAMPLE_17K_CATALOG_HTML.replace(/493239/g, bookId).replace('修罗武神', title);

    const mockFetch = vi.fn(async (input: string) => {
      if (input === NOVEL_17K_UNIFIED_CATALOG_URL) {
        return new Response(make17kPage('100001', '最新首本'), {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      if (input.includes('/2_3_0_0_0_2_1_0_1.html')) {
        return new Response(make17kPage('200001', '都市第1页'), {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      if (input.includes('/2_3_0_0_0_2_1_0_2.html')) {
        return new Response(make17kPage('200002', '都市第2页'), {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      return new Response('skip', { status: 503 });
    });

    const initial = await fetchCatalog({
      catalogUrl: NOVEL_17K_UNIFIED_CATALOG_URL,
      authType: 'none',
      fetchImpl: mockFetch,
    });
    const dushiCat = initial.catalog.categories.find((c) => c.id === '17k-dushi');
    expect(dushiCat?.nextPageUrl).toBe('https://www.17k.com/all/book/2_3_0_0_0_2_1_0_2.html');

    const page2 = parse17kCatalog(
      make17kPage('200002', '都市第2页'),
      'https://www.17k.com/all/book/2_3_0_0_0_2_1_0_2.html'
    );
    const merged = mergeBookSourceCatalogPages(initial.catalog, page2, {
      targetCategoryId: '17k-dushi',
    });
    expect(merged.addedCount).toBe(1);
    expect(merged.catalog.nextPageUrl).toBe(initial.catalog.nextPageUrl);
    expect(merged.catalog.categories.find((c) => c.id === '17k-dushi')?.nextPageUrl).toBe(
      'https://www.17k.com/all/book/2_3_0_0_0_2_1_0_3.html'
    );
    expect(merged.catalog.books.find((b) => b.title === '都市第2页')?.categoryId).toBe('17k-dushi');

    // 验证 BookSourceUseCases.loadMoreCatalog 支持按 categoryId 翻页
    const db = new DatabaseSync(':memory:');
    try {
      const repo = new SqliteRepository(createNodeSqliteDriver(db));
      await repo.initialize();
      const store = new LocalBookSourceStore({ storage: createMemoryKeyValueStorage() });
      const secretStore = new MemorySecretStore();
      const uc = createBookSourceUseCases({ store, secretStore, repository: repo, fetchImpl: mockFetch });
      const saved = await uc.saveBookSource({
        name: '17K 小说网',
        catalogUrl: NOVEL_17K_UNIFIED_CATALOG_URL,
        authType: 'none',
        mediaKind: 'book',
        enabled: true,
      });
      await uc.loadCatalog(saved.id, { forceRefresh: true });
      const more = await uc.loadMoreCatalog(saved.id, { categoryId: '17k-dushi' });
      expect(more.addedCount).toBe(1);
      expect(more.hasMore).toBe(true);
      expect(more.catalog.books.filter((b) => b.categoryId === '17k-dushi').map((b) => b.title)).toEqual([
        '都市第1页',
        '都市第2页',
      ]);
      expect(more.catalog.nextPageUrl).toBe('https://www.17k.com/all/book/2_0_0_0_1_0_1_0_2.html');
    } finally {
      db.close();
    }
  });

  it('漫画库目录解析自动解码双重转义的 HTML 实体标题', () => {
    const html = `
      <a class="book" href="/comic/999.html">
        <div class="thumb" style="background-image:url('https://image1.manhuaku.com.cn/mh/2327a7fb1b13402caafe1c19c76472bc/cover.webp')"></div>
        <h3>斗破苍穹&amp;#40;旧&amp;#41;</h3>
      </a>`;
    const catalog = parseManhuakuCatalog(html, new URL(MANHUAKU_CATALOG_URL));
    expect(catalog.books[0]?.title).toBe('斗破苍穹(旧)');
  });

  it('支持 17K 官方 H5 全站 JSON 搜索、严格域名校验与分页', async () => {
    expect(is17kSearchUrl('https://h5.17k.com/ck/book/search?keyword=%E4%BF%AE%E4%BB%99')).toBe(true);
    expect(is17kSearchUrl('https://h5.17k.com/ck/book/search?keyword=%E4%BF%AE%E4%BB%99&page=2')).toBe(true);
    expect(is17kSearchUrl('https://h5.17k.com/ck/book/search?keyword=')).toBe(false);
    expect(is17kSearchUrl('https://h5.17k.com/ck/book/search?keyword=a&evil=1')).toBe(false);
    expect(is17kSearchUrl('https://evil.example.com/ck/book/search?keyword=a')).toBe(false);
    expect(isMainlandNovelPublicUrl(new URL('https://h5.17k.com/ck/book/search?keyword=%E4%BF%AE%E4%BB%99'))).toBe(true);

    const searchUrl = buildOpdsSearchUrl(
      NOVEL_17K_SEARCH_URL_TEMPLATE,
      '修仙',
      NOVEL_17K_UNIFIED_CATALOG_URL
    );
    expect(searchUrl).toBe('https://h5.17k.com/ck/book/search?keyword=%E4%BF%AE%E4%BB%99');
    expect(() =>
      buildOpdsSearchUrl('https://evil.example.com/search?keyword={searchTerms}', '修仙', NOVEL_17K_UNIFIED_CATALOG_URL)
    ).toThrow(/同源/);

    const sampleJson = JSON.stringify({
      status: { code: 0, msg: 'succ' },
      data: {
        othersData: { num: 20, curPage: 1, totalNum: 5827, totalPage: 292, hasMore: 1 },
        lists: [
          {
            id: 84954,
            bookName: '混混小子修仙记',
            authorPenName: '笑笑星儿',
            coverImg: 'https://cdn.static.17k.com/book/189x272/54/49/84954.jpg-189x272?v=1565681395000',
            introduction: '平凡无奇的人间界中，少年觉醒神秘血脉。',
            lastUpdateChapterName: '后记',
            wordCount: 2588229,
            updateDate: 1775700016000,
            bookChannel: { name: '仙侠武侠' },
            bookCategory: { name: '现代修真' },
            bookStatus: { name: '完本' },
          },
        ],
      },
    });
    const parsed = parse17kSearchJson(sampleJson, searchUrl);
    expect(parsed.books).toHaveLength(1);
    expect(parsed.books[0]?.title).toBe('混混小子修仙记');
    expect(parsed.books[0]?.downloadUrl).toBe('https://www.17k.com/list/84954.html');
    expect(parsed.totalResults).toBe(5827);
    expect(parsed.nextPageUrl).toBe('https://h5.17k.com/ck/book/search?keyword=%E4%BF%AE%E4%BB%99&page=2');

    const res = await searchOpdsCatalog({
      catalogUrl: NOVEL_17K_UNIFIED_CATALOG_URL,
      searchUrlTemplate: NOVEL_17K_SEARCH_URL_TEMPLATE,
      query: '修仙',
      authType: 'none',
      fetchImpl: vi.fn(async () => new Response(sampleJson, { status: 200, headers: { 'content-type': 'application/json' } })),
    });
    expect(res.catalog.books[0]?.id).toBe('17k-84954');
  });

  it('公开网文源（LitMemo/缘起/找书/开心果）均返回真实封面与全站搜索模板并可远程搜索', async () => {
    const litmemoHtml = `<li class="sr-row">
      <h3 class="sr-row-title"><a href="/read/47u34yf7">落入他的溫柔陷阱</a></h3>
      <a class="sr-author-link">榴槤</a>
      <ul class="sr-kinds"><li class="sr-kind">小說</li></ul>
      <p class="sr-row-desc">校园故事</p>
    </li>`;
    const litmemoSearch = await searchOpdsCatalog({
      catalogUrl: LITMEMO_CATALOG_URL,
      searchUrlTemplate: 'https://litmemo.com/read/search?q={searchTerms}',
      query: '陷阱',
      authType: 'none',
      fetchImpl: vi.fn(async () => new Response(litmemoHtml, { status: 200, headers: { 'content-type': 'text/html' } })),
    });
    expect(litmemoSearch.catalog.books[0]?.coverUrl).toBe('https://litmemo.com/og/read/47u34yf7.jpg');
    expect(litmemoSearch.catalog.searchUrlTemplate).toBe('https://litmemo.com/read/search?q={searchTerms}');

    const yuanqiHtml = `<article class="novel-card">
      <a href="/novel/Eq2j-%e5%b8%9d%e9%9c%b8" class="novel-link"></a>
      <div class="novel-cover"><img src="/img/261110/151801742_t.webp" /></div>
      <div class="novel-info"><h3>帝霸</h3><p class="novel-author"><a class="author-link">厌笔萧生</a></p><p class="novel-desc">玄幻大作</p></div>
    </article><a href="/category/xuanhuan?page=2">下一页</a>`;
    const yuanqiCat = await fetchCatalog({
      catalogUrl: 'https://www.yuanqinovel.com/category/xuanhuan',
      authType: 'none',
      fetchImpl: vi.fn(async () => new Response(yuanqiHtml, { status: 200, headers: { 'content-type': 'text/html' } })),
    });
    expect(yuanqiCat.catalog.books[0]?.coverUrl).toBe('https://www.yuanqinovel.com/img/261110/151801742_t.webp');
    expect(yuanqiCat.catalog.nextPageUrl).toBe('https://www.yuanqinovel.com/category/xuanhuan?page=2');
    expect(yuanqiCat.catalog.searchUrlTemplate).toBe('https://www.yuanqinovel.com/search?keyword={searchTerms}');

    const zaobookHtml = `<ul class="update-list"><li>
      <span class="cat-label">[玄幻魔法]</span>
      <a class="book-name" href="/xuanhuan/t188459">测试找书</a>
      <span class="author-name">作者甲</span>
    </li></ul><a href="/latest">最新更新</a>`;
    const zaobookCat = await fetchCatalog({
      catalogUrl: ZAOBOOK_CATALOG_URL,
      authType: 'none',
      fetchImpl: vi.fn(async () => new Response(zaobookHtml, { status: 200, headers: { 'content-type': 'text/html' } })),
    });
    expect(zaobookCat.catalog.books[0]?.coverUrl).toBe('https://zaobook.com/xuanhuan/t188459/cover.webp');
    expect(zaobookCat.catalog.nextPageUrl).toBe('https://zaobook.com/latest');
    expect(zaobookCat.catalog.searchUrlTemplate).toBe('https://zaobook.com/search?q={searchTerms}');

    const kaixinguoSearchHtml = `<article class="book-card">
      <a class="cover" href="/index.php/book/info/10002242"><img src="/uploads/novel-covers/01/abc.jpg" /></a>
      <h3><a href="/index.php/book/info/10002242">简单的问卷调查</a></h3>
      <p class="author">镰池和马</p>
    </article>`;
    const kaixinguoFetch = vi.fn(async () => new Response(kaixinguoSearchHtml, { status: 200, headers: { 'content-type': 'text/html' } }));
    const kaixinguoSearch = await searchOpdsCatalog({
      catalogUrl: KAIXINGUO_CATALOG_URL,
      searchUrlTemplate: 'https://kxgxs.com/index.php/library/books?q={searchTerms}',
      query: '问卷',
      authType: 'none',
      fetchImpl: kaixinguoFetch,
    });
    expect(kaixinguoFetch).toHaveBeenCalledWith(
      'https://kxgxs.com/index.php/library/books?key=%E9%97%AE%E5%8D%B7',
      expect.anything()
    );
    expect(kaixinguoSearch.catalog.books[0]?.coverUrl).toBe('https://kxgxs.com/uploads/novel-covers/01/abc.jpg');
  });

  it('分页章节尾页空白/广告、嵌套 div/<br> 排版及偶发 502 均可正常提取正文', async () => {
    // 1. 书海阁：首页含嵌套广告 div 与 <br> 正文，第 2 页仅剩广告/空内容，不应再误报「小说章节分段缺少可读正文」
    const shuhaiBook = 'https://m.shuhaige.net/456/';
    const shuhaiCh1 = 'https://m.shuhaige.net/456/101.html';
    const shuhaiCh1P2 = 'https://m.shuhaige.net/456/101_2.html';
    let ch1Attempts = 0;
    const shuhaiFetch = vi.fn(async (url: string) => {
      if (url === shuhaiBook) {
        return new Response('<h1>分页容错测试 列表</h1><ul class="read"><li><a href="/456/101.html">第一章 开篇</a></li></ul>');
      }
      if (url === shuhaiCh1) {
        ch1Attempts += 1;
        if (ch1Attempts === 1) return new Response('bad gateway', { status: 502 });
        return new Response(
          '<div class="content"><div class="ad-box"><script>var x=1;</script></div>第一段正文。<br/>第二段正文。<p>喜欢分页容错测试请大家收藏</p></div><a href="/456/101_2.html">下一页</a>'
        );
      }
      if (url === shuhaiCh1P2) {
        return new Response('<div class="content"><p>本章未完，请点击下一页继续阅读</p></div><a href="/456/102.html">下一章</a>');
      }
      return new Response('not found', { status: 404 });
    });
    const shuhaiRes = await downloadBookBytes({
      url: `${shuhaiBook}?lumitalk_preview=1`,
      format: 'txt',
      authType: 'none',
      fetchImpl: shuhaiFetch,
    });
    const shuhaiTxt = new TextDecoder().decode(shuhaiRes.bytes);
    expect(ch1Attempts).toBe(2);
    expect(shuhaiTxt).toContain('第一章 开篇');
    expect(shuhaiTxt).toContain('第一段正文。');
    expect(shuhaiTxt).toContain('第二段正文。');
    expect(shuhaiTxt).not.toContain('请大家收藏');

    // 2. 笔趣阁：嵌套 div + <br> 排版 + 尾页仅提示语
    const bqBook = 'https://www.bqquge.org/789';
    const bqCh1 = 'https://www.bqquge.org/789/201';
    const bqCh1P2 = 'https://www.bqquge.org/789/201-2';
    const bqFetch = vi.fn(async (url: string) => {
      if (url === bqBook) {
        return new Response('<h1>笔趣阁容错</h1><div id="list"><a href="/789/201">第一章 启程</a></div>');
      }
      if (url === bqCh1) {
        return new Response(
          '<div class="con"><div class="tip"></div>山风呼啸。<br/>少年拔剑。</div><div class="prenext"><a href="/789/201-2">下一页</a></div>'
        );
      }
      if (url === bqCh1P2) {
        return new Response('<div class="con"><p>本章未完，点击下一页继续阅读</p></div><div class="prenext"><a href="/789/202">下一章</a></div>');
      }
      return new Response('not found', { status: 404 });
    });
    const bqRes = await downloadBookBytes({
      url: `${bqBook}?lumitalk_preview=1`,
      format: 'txt',
      authType: 'none',
      fetchImpl: bqFetch,
    });
    const bqTxt = new TextDecoder().decode(bqRes.bytes);
    expect(bqTxt).toContain('山风呼啸。');
    expect(bqTxt).toContain('少年拔剑。');
  });

  it('找书续读可跨过第一张目录，并在两页之间保持章节顺序', async () => {
    const bookUrl = 'https://zaobook.com/xuanhuan/t115049';
    const page = (start: number, end: number) => `<meta property="og:novel:latest_chapter_url" content="${bookUrl}/info102">
      <ul class="catalog-page-list">${Array.from({ length: end - start + 1 }, (_, index) => {
        const chapter = index + start;
        return `<li><a href="${bookUrl}/info${chapter}">第${chapter}章</a></li>`;
      }).join('')}</ul>`;
    const fetchImpl = vi.fn(async (url: string) => new Response(
      url === bookUrl ? page(1, 100) : url === `${bookUrl}/catalog-2` ? page(101, 102) :
        '<div class="chapter-content"><p>完整章节正文。</p></div>'
    ));
    const batch = await downloadMainlandNovelChapterBatch({ url: bookUrl, startChapterIndex: 99, chapterCount: 3, fetchImpl });
    expect(batch.chapters.map((chapter) => chapter.chapterIndex)).toEqual([100, 101, 102]);
    expect(batch.totalChapters).toBe(102);
    expect(batch.hasMoreChapters).toBe(false);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      bookUrl, `${bookUrl}/catalog-2`, `${bookUrl}/info100`, `${bookUrl}/info101`, `${bookUrl}/info102`,
    ]);
  });

  it('书海阁从最后一个目录页确定真实章数，失败的章节留待下次重试', async () => {
    const bookUrl = 'https://m.shuhaige.net/123/';
    const lastPage = 'https://m.shuhaige.net/123_2/';
    const page = (start: number, end: number) => `<select><option value="/123_1/">1–50</option>
      <option value="/123_2/">51–100</option></select><ul class="read">${Array.from({ length: end - start + 1 }, (_, index) => {
        const chapter = index + start;
        return `<li><a href="/123/${chapter}.html">第${chapter}章</a></li>`;
      }).join('')}</ul>`;
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === `${bookUrl}51.html`) return new Response('', { status: 503 });
      return new Response(url === bookUrl ? page(1, 50) : url === lastPage ? page(51, 52) :
        '<div class="content"><p>完整章节正文。</p></div>');
    });
    const batch = await downloadMainlandNovelChapterBatch({ url: bookUrl, startChapterIndex: 49, chapterCount: 3, fetchImpl });
    expect(batch.chapters.map((chapter) => chapter.chapterIndex)).toEqual([50]);
    expect(batch.fetchedChapterCount).toBe(1);
    expect(batch.totalChapters).toBe(52);
    expect(batch.hasMoreChapters).toBe(true);
    expect(fetchImpl.mock.calls.filter(([url]) => url === lastPage)).toHaveLength(1);
  }, 20_000);

  it('在线 TXT 网文支持分批续抓后续章节、识别旧版尾注、去除第X集前缀且支持 GB18030 TXT 自动解码', async () => {
    // 1. 兼容旧版 24 章截断尾注（无需删书重下即可续抓第 25 章起）
    const legacyText =
      '大斗魂场带来的震撼感更令人吃惊。\n\n---\n本次已抓取前 24 章，后续章节可前往原站继续阅读：https://zaobook.com/xuanhuan/t115049\n';
    const legacyHint = parseMainlandNovelContinuationHint(legacyText);
    expect(legacyHint).toEqual({
      sourceUrl: 'https://zaobook.com/xuanhuan/t115049',
      loadedChapters: 24,
    });
    expect(stripMainlandNovelTrailer(legacyText)).toBe('大斗魂场带来的震撼感更令人吃惊。');

    // 2. downloadMainlandNovelChapterBatch 支持从指定章续抓、汇报 unit: chapters，且去除「第四集 史莱克七怪 」前缀
    const bookUrl = 'https://zaobook.com/xuanhuan/t115049';
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === bookUrl) {
        return new Response(`<h1>斗罗大陆</h1><ul class="chapter-list catalog-page-list">
          <li><a href="/xuanhuan/t115049/info1">第一集 第一章 斗罗大陆</a></li>
          <li><a href="/xuanhuan/t115049/info2">第四集 史莱克七怪 第二十三章 魔女本色</a></li>
          <li><a href="/xuanhuan/t115049/info3">第四集 史莱克七怪 第二十四章 续章</a></li>
        </ul>`);
      }
      if (url.endsWith('/info2')) {
        return new Response('<div class="chapter-content"><p>第二十三章正文。</p></div>');
      }
      if (url.endsWith('/info3')) {
        return new Response('<div class="chapter-content"><p>第二十四章正文。</p></div>');
      }
      return new Response('not found', { status: 404 });
    });

    const units: Array<string | undefined> = [];
    const batch = await downloadMainlandNovelChapterBatch({
      url: bookUrl,
      startChapterIndex: 1,
      chapterCount: 2,
      fetchImpl,
      onProgress: (p) => units.push(p.unit),
    });
    expect(batch.totalChapters).toBe(3);
    expect(batch.fetchedChapterCount).toBe(2);
    expect(batch.hasMoreChapters).toBe(false);
    expect(batch.chapters.map((c) => c.title)).toEqual([
      '第二十三章 魔女本色',
      '第二十四章 续章',
    ]);
    expect(units.every((u) => u === 'chapters')).toBe(true);

    // 3. GB18030 / GBK 编码 TXT 文件自动识别解码（不再变乱码）
    const { parseDocument } = await import('../../src/infrastructure/documents/documentParser');
    // GBK bytes for "第一章 测试正文"
    const gbkBytes = new Uint8Array([
      0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xb2, 0xe2, 0xca, 0xd4, 0xd5, 0xfd, 0xce, 0xc4,
    ]);
    const parsedGbk = await parseDocument({ fileName: 'gbk-sample.txt', bytes: gbkBytes });
    expect(parsedGbk.text).toContain('第一章 测试正文');
  });

  it('章节页网络异常（连接/TLS 中断）退避重试，不直接截断整批章节', async () => {
    const bookUrl = 'https://zaobook.com/xuanhuan/t115049';
    let firstChapterAttempts = 0;
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === bookUrl) {
        return new Response(`<h1>网络异常重试</h1><ul class="chapter-list catalog-page-list">
          <li><a href="/xuanhuan/t115049/info1">第一章 开篇</a></li>
          <li><a href="/xuanhuan/t115049/info2">第二章 继续</a></li>
        </ul>`);
      }
      if (url.endsWith('/info1')) {
        firstChapterAttempts += 1;
        if (firstChapterAttempts === 1) throw new TypeError('fetch failed');
        return new Response('<div class="chapter-content"><p>第一章正文。</p></div>');
      }
      return new Response('<div class="chapter-content"><p>第二章正文。</p></div>');
    });
    const batch = await downloadMainlandNovelChapterBatch({ url: bookUrl, chapterCount: 2, fetchImpl });
    expect(firstChapterAttempts).toBe(2);
    expect(batch.fetchedChapterCount).toBe(2);
    expect(batch.chapters.map((chapter) => chapter.body)).toEqual(['第一章正文。', '第二章正文。']);
  });
});
