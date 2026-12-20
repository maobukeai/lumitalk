import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { createBookSourceUseCases } from '../../src/application/bookSourceUseCases';
import {
  ALL_CURATED_SOURCE_PRESETS,
  CURATED_BOOK_SOURCE_PRESETS,
  CURATED_COMIC_SOURCE_PRESETS,
  MEDIA_KIND_TABS,
  getCuratedPresetsByMediaKind,
  groupCuratedPresets,
  isAdultCuratedSource,
  isUnavailableCuratedSource,
  matchesCuratedSourceQuery,
} from '../../src/content/curatedBookSources';
import { resolveComicImageUrlForWeb } from '../../src/components/reader/comicManifest';
import { BookSourceConfigSchema } from '../../src/domain/schemas';
import {
  fetchCatalog,
  fetchNextCatalogPage,
  isExplicitOpdsOrFeedPath,
  LocalBookSourceStore,
  normalizeBookSourceCatalogUrl,
  parseOpds12AtomXml,
  parseOpds20Json,
  resolveBookCoverUrl,
  resolveBookItemDownloadUrl,
  type BookSourceFetchLike,
} from '../../src/infrastructure/bookSource';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';

const SAMPLE_OPDS_12_DIRECT = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dcterms="http://purl.org/dc/terms/">
  <title>Calibre 私人书库</title>
  <updated>2026-12-20T10:00:00Z</updated>
  <entry>
    <id>urn:uuid:book-1</id>
    <title>非暴力沟通 &amp; 共情表达</title>
    <author><name>马歇尔·卢森堡</name></author>
    <published>2021-05-01T00:00:00Z</published>
    <summary type="html">&lt;p&gt;温和而坚定地表达需求，建立深度共情连接。&lt;/p&gt;</summary>
    <category term="Psychology" label="心理学" />
    <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" length="512000" href="/opds/download/1/epub/" />
    <link rel="http://opds-spec.org/acquisition" type="application/pdf" length="1024000" href="/opds/download/1/pdf/" />
    <link rel="http://opds-spec.org/image" type="image/jpeg" href="/opds/cover/1.jpg" />
    <link rel="http://opds-spec.org/image/thumbnail" type="image/jpeg" href="/opds/thumb/1.jpg" />
  </entry>
  <entry>
    <id>urn:uuid:book-2</id>
    <title>思考，快与慢</title>
    <author><name>丹尼尔·卡尼曼</name></author>
    <dcterms:issued>2012</dcterms:issued>
    <content type="text">系统1与系统2双系统认知决策模型。</content>
    <link rel="http://opds-spec.org/acquisition/open-access" type="application/pdf" length="2048000" href="https://cdn.other.example/books/fast-slow.pdf" />
    <link rel="http://opds-spec.org/image/thumbnail" type="image/png" href="data:image/png;base64,iVBORw0KGgo=" />
  </entry>
</feed>`;

const SAMPLE_OPDS_12_STUB_FEED = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Books: Language: Chinese</title>
  <updated>2026-12-20T11:30:00Z</updated>
  <entry>
    <id>https://m.gutenberg.org/ebooks/23962.opds</id>
    <title>西遊記 (Chinese)</title>
    <link type="application/atom+xml;profile=opds-catalog" rel="subsection" href="/ebooks/23962.opds"/>
  </entry>
  <entry>
    <id>https://evil.example/ebooks/999.opds</id>
    <title>Cross Origin Should Skip</title>
    <link type="application/atom+xml;profile=opds-catalog" rel="subsection" href="https://evil.example/ebooks/999.opds"/>
  </entry>
</feed>`;

const SAMPLE_OPDS_12_BOOK_DETAIL = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>西遊記 by Cheng'en Wu</title>
  <updated>2026-12-20T11:30:01Z</updated>
  <entry>
    <id>urn:gutenberg:23962:2</id>
    <title>西遊記</title>
    <author><name>Wu, Cheng'en</name></author>
    <link type="application/epub+zip" rel="http://opds-spec.org/acquisition" title="EPUB (no images)" length="1147789" href="https://www.gutenberg.org/ebooks/23962.epub.noimages"/>
  </entry>
  <entry>
    <id>urn:gutenberg:23962:3</id>
    <title>西遊記</title>
    <author><name>Wu, Cheng'en</name></author>
    <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Summary: "西遊記" is a classic Chinese novel following Xuanzang and Sun Wukong. (This is an automatically generated summary.)</p><p>Author: Wu, Cheng'en</p></div></content>
    <published>2007-12-22T00:00:00+00:00</published>
    <link type="application/epub+zip" rel="http://opds-spec.org/acquisition" title="EPUB3 (images)" length="1098552" href="https://www.gutenberg.org/ebooks/23962.epub3.images"/>
    <link type="image/jpeg" rel="http://opds-spec.org/image" href="https://www.gutenberg.org/cache/epub/23962/pg23962.cover.medium.jpg"/>
  </entry>
</feed>`;

const SAMPLE_OPDS_20_JSON = {
  metadata: {
    title: 'Komga OPDS 2.0 书库',
    modified: '2026-12-20T12:00:00Z',
  },
  publications: [
    {
      metadata: {
        identifier: 'urn:komga:pub-101',
        title: '高效演讲指南',
        author: [{ name: '李明' }],
        published: '2024-03-10',
        description: '从开场破冰到即兴表达的实战训练。',
        subject: [{ name: '口才表达' }],
      },
      links: [
        {
          rel: 'http://opds-spec.org/acquisition',
          type: 'application/epub+zip',
          href: '/api/v1/books/101/file',
          length: 840000,
        },
      ],
      images: [
        {
          href: '/api/v1/books/101/thumbnail',
          type: 'image/jpeg',
        },
      ],
    },
  ],
};

describe('OPDS 1.2 / 2.0 第三方书源支持与安全隔离', () => {
  it('正确识别 OPDS 路径并保持晴语 v1 catalog.json 自动补全兼容', () => {
    expect(normalizeBookSourceCatalogUrl('https://pub-example.r2.dev')).toBe(
      'https://pub-example.r2.dev/catalog.json'
    );
    expect(normalizeBookSourceCatalogUrl('https://books.example/reading?v=2')).toBe(
      'https://books.example/reading/catalog.json?v=2'
    );

    expect(isExplicitOpdsOrFeedPath('/ebooks.opds/')).toBe(true);
    expect(isExplicitOpdsOrFeedPath('/opds')).toBe(true);
    expect(isExplicitOpdsOrFeedPath('/api/opds/v2/catalog')).toBe(true);
    expect(normalizeBookSourceCatalogUrl('https://example.com/api.php/provide/vod/?ac=detail'))
      .toBe('https://example.com/api.php/provide/vod/?ac=detail');
    expect(isExplicitOpdsOrFeedPath('/feeds/books.atom')).toBe(true);

    expect(
      normalizeBookSourceCatalogUrl('https://m.gutenberg.org/ebooks/search.opds/?query=l.zh')
    ).toBe('https://m.gutenberg.org/ebooks/search.opds/?query=l.zh');
    expect(
      normalizeBookSourceCatalogUrl('https://nas.example.com/opds')
    ).toBe('https://nas.example.com/opds');
    expect(
      normalizeBookSourceCatalogUrl('https://komga.example.com/opds/v2/catalog')
    ).toBe('https://komga.example.com/opds/v2/catalog');
  });

  it('解析 OPDS 1.2 直接获取流：优先 EPUB、提取高清封面、忽略 data: 图标并解码 HTML 实体', () => {
    const parsed = parseOpds12AtomXml(
      SAMPLE_OPDS_12_DIRECT,
      'https://calibre.example.com/opds/new'
    );
    expect(parsed.protocol).toBe('opds_1_2');
    expect(parsed.sourceName).toBe('Calibre 私人书库');
    expect(parsed.books).toHaveLength(2);

    const first = parsed.books[0]!;
    expect(first.title).toBe('非暴力沟通 & 共情表达');
    expect(first.author).toBe('马歇尔·卢森堡');
    expect(first.format).toBe('epub');
    expect(first.dimension).toBe('expression');
    expect(first.downloadUrl).toBe(
      'https://calibre.example.com/opds/download/1/epub/'
    );
    expect(first.coverUrl).toBe('https://calibre.example.com/opds/cover/1.jpg');
    expect(first.description).toBe('温和而坚定地表达需求，建立深度共情连接。');

    const second = parsed.books[1]!;
    expect(second.format).toBe('pdf');
    expect(second.year).toBe(2012);
    expect(second.coverUrl).toBeUndefined(); // 过滤掉 data: 占位图
  });

  it('fetchCatalog 自动跟随同源单书 OPDS 存根并去重优选 EPUB3 图文版，同时拒绝跨源抓取', async () => {
    const requestedUrls: string[] = [];
    const fetchImpl: BookSourceFetchLike = vi.fn(async (url) => {
      requestedUrls.push(url);
      if (url === 'https://m.gutenberg.org/ebooks/search.opds/?query=l.zh') {
        return new Response(SAMPLE_OPDS_12_STUB_FEED, {
          status: 200,
          headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' },
        });
      }
      if (url === 'https://m.gutenberg.org/ebooks/23962.opds') {
        return new Response(SAMPLE_OPDS_12_BOOK_DETAIL, {
          status: 200,
          headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    const { catalog } = await fetchCatalog({
      catalogUrl: 'https://m.gutenberg.org/ebooks/search.opds/?query=l.zh',
      authType: 'none',
      fetchImpl,
    });

    // 严禁跟随跨源 https://evil.example/ebooks/999.opds
    expect(requestedUrls).toEqual([
      'https://m.gutenberg.org/ebooks/search.opds/?query=l.zh',
      'https://m.gutenberg.org/ebooks/23962.opds',
    ]);
    expect(catalog.protocol).toBe('opds_1_2');
    expect(catalog.books).toHaveLength(1);
    const book = catalog.books[0]!;
    expect(book.title).toBe('西遊記');
    expect(book.downloadUrl).toBe(
      'https://www.gutenberg.org/ebooks/23962.epub3.images'
    );
    expect(book.coverUrl).toBe(
      'https://www.gutenberg.org/cache/epub/23962/pg23962.cover.medium.jpg'
    );
    expect(book.description).toContain('classic Chinese novel');
    expect(book.description).not.toContain('automatically generated summary');
  });

  it('解析 OPDS 2.0 JSON 并支持封面与直链地址解析', async () => {
    const parsed = parseOpds20Json(
      SAMPLE_OPDS_20_JSON,
      'https://komga.example.com/opds/v2/catalog'
    );
    expect(parsed.protocol).toBe('opds_2_0');
    expect(parsed.books).toHaveLength(1);
    const book = parsed.books[0]!;
    expect(book.title).toBe('高效演讲指南');
    expect(book.author).toBe('李明');
    expect(book.dimension).toBe('expression');
    expect(book.downloadUrl).toBe(
      'https://komga.example.com/api/v1/books/101/file'
    );
    expect(book.coverUrl).toBe(
      'https://komga.example.com/api/v1/books/101/thumbnail'
    );

    const fetchImpl: BookSourceFetchLike = vi.fn(async () =>
      new Response(JSON.stringify(SAMPLE_OPDS_20_JSON), {
        status: 200,
        headers: { 'Content-Type': 'application/opds+json' },
      })
    );
    const res = await fetchCatalog({
      catalogUrl: 'https://komga.example.com/opds/v2/catalog',
      authType: 'none',
      fetchImpl,
    });
    expect(res.catalog.protocol).toBe('opds_2_0');
    expect(
      resolveBookItemDownloadUrl(
        'https://komga.example.com/opds/v2/catalog',
        res.catalog,
        res.catalog.books[0]!
      )
    ).toBe('https://komga.example.com/api/v1/books/101/file');
    expect(
      resolveBookCoverUrl(
        'https://komga.example.com/opds/v2/catalog',
        res.catalog.books[0]!,
        res.catalog
      )
    ).toBe('https://komga.example.com/api/v1/books/101/thumbnail');
  });

  it('BookSourceUseCases 完整跑通 OPDS 测试连接、保存、加载目录、免探测 covers.json 与跨站下载零凭证泄漏', async () => {
    const store = new LocalBookSourceStore({
      storage: createMemoryKeyValueStorage(),
    });
    const secretStore = new MemorySecretStore();
    const db = new DatabaseSync(':memory:');
    const repo = new SqliteRepository(createNodeSqliteDriver(db));
    await repo.initialize();

    const receivedHeadersByUrl = new Map<string, Record<string, string>>();
    const minimalPdfBytes = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');

    const fetchImpl: BookSourceFetchLike = vi.fn(async (url, init) => {
      receivedHeadersByUrl.set(
        url,
        (init?.headers ?? {}) as Record<string, string>
      );
      if (url === 'https://calibre.example.com/opds/new') {
        return new Response(SAMPLE_OPDS_12_DIRECT, {
          status: 200,
          headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' },
        });
      }
      if (url === 'https://cdn.other.example/books/fast-slow.pdf') {
        return new Response(minimalPdfBytes, {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    try {
      const uc = createBookSourceUseCases({
        store,
        secretStore,
        repository: repo,
        fetchImpl,
      });

      const testRes = await uc.testBookSourceConnection({
        catalogUrl: 'https://calibre.example.com/opds/new',
        authType: 'basic',
        username: 'alice',
        secret: 'my-opds-pass',
      });
      expect(testRes.ok).toBe(true);
      expect(testRes.bookCount).toBe(2);
      expect(testRes.message).toContain('OPDS 1.2');

      const saved = await uc.saveBookSource({
        name: 'Calibre 私人书库',
        catalogUrl: 'https://calibre.example.com/opds/new',
        authType: 'basic',
        username: 'alice',
        secret: 'my-opds-pass',
      });

      const loaded = await uc.loadCatalog(saved.id, { forceRefresh: true });
      expect(loaded.catalog.protocol).toBe('opds_1_2');
      expect(loaded.coversIndex).toBeNull();
      // 确认 OPDS 不会多余请求 ./covers.json
      expect(receivedHeadersByUrl.has('https://calibre.example.com/opds/covers.json')).toBe(
        false
      );
      // 同源目录请求携带 Basic Authorization
      expect(
        receivedHeadersByUrl.get('https://calibre.example.com/opds/new')?.Authorization
      ).toMatch(/^Basic /);

      // 下载位于异域 CDN 的第二本书：绝不把 Calibre Basic 凭据转发给 cdn.other.example
      const pdfBook = loaded.catalog.books[1]!;
      const downloaded = await uc.downloadBookForPreview({
        sourceId: saved.id,
        catalog: loaded.catalog,
        book: pdfBook,
      });
      expect(downloaded.bytes.byteLength).toBe(minimalPdfBytes.byteLength);
      expect(
        receivedHeadersByUrl.get('https://cdn.other.example/books/fast-slow.pdf')
          ?.Authorization
      ).toBeUndefined();
    } finally {
      await repo.close();
    }
  });

  it('支持 OPDS 分页加载（不截断 25 本单页并可翻页追加）与远程搜索，拒绝跨源翻页', async () => {
    const stubEntriesPage1 = Array.from({ length: 25 }, (_, i) => {
      const id = 1000 + i;
      return `<entry>
        <id>https://www.gutenberg.org/ebooks/${id}.opds</id>
        <title>测试典籍第${i + 1}卷 (Chinese)</title>
        <content type="text">作者${i + 1}</content>
        <link type="application/atom+xml;profile=opds-catalog" rel="subsection" href="/ebooks/${id}.opds"/>
      </entry>`;
    }).join('\n');

    const page1Xml = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">
        <title>Books: Language: Chinese</title>
        <updated>2026-12-20T12:00:00Z</updated>
        <link rel="next" type="application/atom+xml;profile=opds-catalog" href="/ebooks/search.opds/?query=l.zh&amp;start_index=26"/>
        <opensearch:totalResults>444</opensearch:totalResults>
        ${stubEntriesPage1}
      </feed>`;

    const page2Xml = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/">
        <title>Books: Language: Chinese</title>
        <updated>2026-12-20T12:05:00Z</updated>
        <opensearch:totalResults>444</opensearch:totalResults>
        <entry>
          <id>urn:gutenberg:2001:3</id>
          <title>庄子 (Chinese)</title>
          <author><name>Zhuangzi</name></author>
          <summary>道家经典名著。</summary>
          <link type="application/epub+zip" rel="http://opds-spec.org/acquisition" length="520000" href="https://www.gutenberg.org/ebooks/2001.epub3.images"/>
        </entry>
      </feed>`;

    const searchResultXml = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Search: 孙子兵法</title>
        <updated>2026-12-20T12:10:00Z</updated>
        <entry>
          <id>urn:gutenberg:12407:3</id>
          <title>孫子兵法 (Chinese)</title>
          <author><name>Sunzi</name></author>
          <summary>中国古代著名兵书。</summary>
          <link type="application/epub+zip" rel="http://opds-spec.org/acquisition" length="310000" href="https://www.gutenberg.org/ebooks/12407.epub3.images"/>
        </entry>
      </feed>`;

    const fetchImpl: BookSourceFetchLike = vi.fn(async (url) => {
      if (url === 'https://www.gutenberg.org/ebooks/search.opds/?query=l.zh') {
        return new Response(page1Xml, {
          status: 200,
          headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' },
        });
      }
      if (
        url ===
        'https://www.gutenberg.org/ebooks/search.opds/?query=l.zh&start_index=26'
      ) {
        return new Response(page2Xml, {
          status: 200,
          headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' },
        });
      }
      if (url.includes('query=l.zh+') && url.includes(encodeURIComponent('孙子兵法'))) {
        return new Response(searchResultXml, {
          status: 200,
          headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' },
        });
      }
      const match = url.match(/\/ebooks\/(\d+)\.opds$/);
      if (match) {
        const id = match[1]!;
        return new Response(
          `<?xml version="1.0" encoding="utf-8"?>
           <feed xmlns="http://www.w3.org/2005/Atom">
             <title>Book ${id}</title>
             <updated>2026-12-20T12:00:00Z</updated>
             <entry>
               <id>urn:gutenberg:${id}:3</id>
               <title>测试典籍第${Number(id) - 999}卷 (Chinese)</title>
               <author><name>作者${Number(id) - 999}</name></author>
               <link type="application/epub+zip" rel="http://opds-spec.org/acquisition" length="240000" href="https://www.gutenberg.org/ebooks/${id}.epub3.images"/>
             </entry>
           </feed>`,
          {
            status: 200,
            headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' },
          }
        );
      }
      return new Response('Not Found', { status: 404 });
    });

    const store = new LocalBookSourceStore({
      storage: createMemoryKeyValueStorage(),
    });
    const secretStore = new MemorySecretStore();
    const db = new DatabaseSync(':memory:');
    const repo = new SqliteRepository(createNodeSqliteDriver(db));
    await repo.initialize();

    try {
      const uc = createBookSourceUseCases({
        store,
        secretStore,
        repository: repo,
        fetchImpl,
      });

      const saved = await uc.saveBookSource({
        name: '古腾堡中文公版书',
        catalogUrl: 'https://www.gutenberg.org/ebooks/search.opds/?query=l.zh',
        authType: 'none',
      });

      // 第一页应完整解析全部 25 本（不再截断到 18 本），并清洗 (Chinese) 后缀与生成 PG-编号
      const page1 = await uc.loadCatalog(saved.id, { forceRefresh: true });
      expect(page1.catalog.books).toHaveLength(25);
      expect(page1.catalog.books[0]?.title).toBe('测试典籍第1卷');
      expect(page1.catalog.books[0]?.code).toBe('PG-1000');
      expect(page1.catalog.totalResults).toBe(444);
      expect(page1.catalog.nextPageUrl).toBe(
        'https://www.gutenberg.org/ebooks/search.opds/?query=l.zh&start_index=26'
      );
      expect(page1.catalog.searchUrlTemplate).toContain('{searchTerms}');

      // 加载第二页并合并去重
      const page2 = await uc.loadMoreCatalog(saved.id);
      expect(page2.addedCount).toBe(1);
      expect(page2.catalog.books).toHaveLength(26);
      expect(page2.hasMore).toBe(false);
      expect(page2.catalog.books[25]?.title).toBe('庄子');

      // 在线远程检索全库
      const remoteRes = await uc.searchRemoteCatalog(saved.id, '孙子兵法');
      expect(remoteRes.books).toHaveLength(1);
      expect(remoteRes.books[0]?.title).toBe('孫子兵法');
      expect(remoteRes.books[0]?.code).toBe('PG-12407');

      // 远程搜索无结果时绝不误跟随导航子目录返回无关书目
      const emptySearchFetch: BookSourceFetchLike = vi.fn(async (url) => {
        if (url.includes('query=l.zh+')) {
          return new Response(
            `<?xml version="1.0" encoding="utf-8"?>
            <feed xmlns="http://www.w3.org/2005/Atom">
              <title>Search: No Match</title>
              <updated>2026-12-20T12:12:00Z</updated>
              <entry>
                <title>Popular Books</title>
                <link type="application/atom+xml;profile=opds-catalog" rel="subsection" href="/ebooks/search.opds/?sort_order=downloads"/>
              </entry>
            </feed>`,
            { status: 200, headers: { 'Content-Type': 'application/atom+xml' } }
          );
        }
        throw new Error(`Unexpected fallback fetch: ${url}`);
      });
      const ucEmpty = createBookSourceUseCases({
        store,
        secretStore,
        repository: repo,
        fetchImpl: emptySearchFetch,
      });
      const emptyRes = await ucEmpty.searchRemoteCatalog(saved.id, '不存在的书名XYZ');
      expect(emptyRes.books).toEqual([]);
      expect(emptySearchFetch).toHaveBeenCalledTimes(1);

      // 安全校验：严禁跨源翻页
      await expect(
        fetchNextCatalogPage({
          catalogUrl: 'https://www.gutenberg.org/ebooks/search.opds/?query=l.zh',
          nextPageUrl: 'https://evil.example/ebooks/search.opds/?start_index=26',
          authType: 'none',
          fetchImpl,
        })
      ).rejects.toThrow(/同源/);
    } finally {
      await repo.close();
    }
  });

  it('精选书籍/漫画主源仓库 URL 与协议全部合法，并支持 arXiv PDF Atom 自动分页与 mediaKind 持久化', async () => {
    expect(MEDIA_KIND_TABS.map((t) => t.key)).toEqual(['book', 'comic', 'video']);
    expect(CURATED_BOOK_SOURCE_PRESETS.length).toBeGreaterThanOrEqual(20);
    expect(CURATED_COMIC_SOURCE_PRESETS.length).toBeGreaterThanOrEqual(20);

    const seenIds = new Set<string>();
    const seenUrls = new Set<string>();
    for (const preset of ALL_CURATED_SOURCE_PRESETS) {
      expect(seenIds.has(preset.id)).toBe(false);
      seenIds.add(preset.id);
      expect(seenUrls.has(preset.catalogUrl)).toBe(false);
      seenUrls.add(preset.catalogUrl);

      const normalized = normalizeBookSourceCatalogUrl(preset.catalogUrl);
      expect(normalized).toBe(preset.catalogUrl);
      const parsedConfig = BookSourceConfigSchema.parse({
        id: `test-${preset.id}`,
        name: preset.name,
        catalogUrl: normalized,
        mediaKind: preset.mediaKind,
        authType: preset.authType,
        enabled: true,
        createdAt: '2026-12-20T12:00:00Z',
        updatedAt: '2026-12-20T12:00:00Z',
      });
      expect(parsedConfig.mediaKind).toBe(preset.mediaKind);
    }

    for (const { key } of MEDIA_KIND_TABS) {
      const presets = ALL_CURATED_SOURCE_PRESETS.filter((preset) => preset.mediaKind === key);
      expect(groupCuratedPresets(presets)).toHaveLength(key === 'book' ? 5 : 4);
      const offered = getCuratedPresetsByMediaKind(key);
      expect(offered).toEqual(presets.filter((preset) => !isUnavailableCuratedSource(preset)));
      expect(offered.some((preset) => preset.adapterStatus === 'ready')).toBe(true);
      if (key === 'comic') expect(offered.filter((preset) => preset.adapterStatus === 'ready')
        .every((preset) => preset.language === 'zh')).toBe(true);
      if (key === 'video') expect(offered.filter((preset) => preset.adapterStatus === 'ready')
        .every((preset) => preset.videoQuality === 'hd' || preset.videoQuality === 'premium')).toBe(true);
    }
    for (const group of groupCuratedPresets(ALL_CURATED_SOURCE_PRESETS)) {
      expect(group.items.every((item) => item.categoryLabel === group.categoryLabel)).toBe(true);
    }
    for (const preset of CURATED_COMIC_SOURCE_PRESETS.filter((item) => item.id.startsWith('mangadex-'))) {
      const ratings = new URL(preset.catalogUrl).searchParams.getAll('contentRating[]');
      if (preset.adult) {
        expect(ratings.length).toBeGreaterThan(0);
        expect(ratings.every((rating) => rating === 'erotica' || rating === 'pornographic')).toBe(true);
      } else {
        expect(ratings).toContain('safe');
        expect(ratings).not.toContain('erotica');
        expect(ratings).not.toContain('pornographic');
      }
    }

    // 验证 arXiv Atom rel="related" application/pdf 与自动分页解析
    const arxivXml = `<?xml version='1.0' encoding='UTF-8'?>
      <feed xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/" xmlns="http://www.w3.org/2005/Atom">
        <title>arXiv Query: cat:cs.AI</title>
        <updated>2026-12-20T12:00:00Z</updated>
        <opensearch:totalResults>500</opensearch:totalResults>
        <opensearch:startIndex>0</opensearch:startIndex>
        <opensearch:itemsPerPage>20</opensearch:itemsPerPage>
        <entry>
          <id>http://arxiv.org/abs/2612.00001v1</id>
          <title>Reasoning Models at Scale</title>
          <author><name>Ada Lovelace</name></author>
          <published>2026-12-19T00:00:00Z</published>
          <summary>An empirical study of test-time scaling.</summary>
          <link href="https://arxiv.org/abs/2612.00001v1" rel="alternate" type="text/html"/>
          <link href="https://arxiv.org/pdf/2612.00001v1" rel="related" type="application/pdf" title="pdf"/>
        </entry>
      </feed>`;
    const parsedArxiv = parseOpds12AtomXml(
      arxivXml,
      'https://export.arxiv.org/api/query?search_query=cat:cs.AI&max_results=20'
    );
    expect(parsedArxiv.books).toHaveLength(1);
    expect(parsedArxiv.books[0]?.format).toBe('pdf');
    expect(parsedArxiv.books[0]?.downloadUrl).toBe('https://arxiv.org/pdf/2612.00001v1');
    expect(parsedArxiv.nextPageUrl).toContain('start=20');
    expect(parsedArxiv.searchUrlTemplate).toContain('search_query=all:{searchTerms}');
  });

  it('finds the adult book and comic collections in ordinary market search and marks their saved configurations', () => {
    for (const [kind, adultCategory] of [['book', 'book_adult'], ['comic', 'comic_adult']] as const) {
      const visible = getCuratedPresetsByMediaKind(kind);
      const adultPresets = visible.filter((preset) => preset.categoryId === adultCategory);
      expect(adultPresets.length).toBeGreaterThan(0);
      for (const query of ['18禁', '１８＋', '成人']) {
        expect(visible.filter((preset) => matchesCuratedSourceQuery(preset, query))).toEqual(adultPresets);
      }
      for (const preset of adultPresets) {
        expect(preset.adult).toBe(true);
        expect(isAdultCuratedSource({ catalogUrl: normalizeBookSourceCatalogUrl(preset.catalogUrl), mediaKind: kind })).toBe(true);
      }
    }
    expect(getCuratedPresetsByMediaKind('comic').filter((preset) =>
      matchesCuratedSourceQuery(preset, '简中 18+')).some((preset) => preset.id === 'mangadex-zh-adult')).toBe(true);
  });

  it('小分页直接获取型 OPDS 目录自动并发预取 100 本（含顺序合并与末页收敛），并支持继续翻页', async () => {
    const buildPageXml = (baseUrl: string, pageNum: number, totalPages: number) => {
      const start = (pageNum - 1) * 10 + 1;
      const entries = Array.from({ length: 10 }, (_, idx) => {
        const num = start + idx;
        return `<entry>
          <id>urn:wenku8articleid:${num}</id>
          <title>轻小说第${num}卷</title>
          <author><name>作者${num}</name></author>
          <summary>第${num}卷简介</summary>
          <link rel="http://opds-spec.org/image" type="image/jpeg" href="https://opds.wol.moe/cover/${num}.jpg"/>
          <link rel="http://opds-spec.org/acquisition" type="application/epub+zip" href="https://opds.wol.moe/zh_CN/epub/${num}.epub"/>
        </entry>`;
      }).join('\n');
      const nextLink =
        pageNum < totalPages
          ? `<link rel="next" type="application/atom+xml;profile=opds-catalog" href="${baseUrl}?page=${pageNum + 1}"/>`
          : '';
      return `<?xml version="1.0" encoding="utf-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <title>总排行榜 - Wenku8 OPDS</title>
          <updated>2026-12-20T12:00:00Z</updated>
          ${nextLink}
          ${entries}
        </feed>`;
    };

    const baseUrl12 = 'https://opds.wol.moe/zh_CN/allVisit.xml';
    const fetch12: BookSourceFetchLike = vi.fn(async (url) => {
      const parsed = new URL(url);
      const pageParam = parsed.searchParams.get('page');
      const pageNum = pageParam ? Number.parseInt(pageParam, 10) : 1;
      if (pageNum < 1 || pageNum > 12) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(buildPageXml(baseUrl12, pageNum, 12), {
        status: 200,
        headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' },
      });
    });

    // 首次拉取自动并发预取第 1..10 页，按序返回 100 本，nextPageUrl 指向第 11 页
    const firstBatch = await fetchCatalog({
      catalogUrl: baseUrl12,
      authType: 'none',
      fetchImpl: fetch12,
    });
    expect(firstBatch.catalog.books).toHaveLength(100);
    expect(firstBatch.catalog.books[0]?.title).toBe('轻小说第1卷');
    expect(firstBatch.catalog.books[99]?.title).toBe('轻小说第100卷');
    expect(firstBatch.catalog.nextPageUrl).toBe(
      'https://opds.wol.moe/zh_CN/allVisit.xml?page=11'
    );

    // 翻页拉取剩余第 11..12 页（20 本），并在末尾清空 nextPageUrl
    const secondBatch = await fetchNextCatalogPage({
      catalogUrl: baseUrl12,
      nextPageUrl: firstBatch.catalog.nextPageUrl!,
      authType: 'none',
      fetchImpl: fetch12,
    });
    expect(secondBatch.catalog.books).toHaveLength(20);
    expect(secondBatch.catalog.books[0]?.title).toBe('轻小说第101卷');
    expect(secondBatch.catalog.books[19]?.title).toBe('轻小说第120卷');
    expect(secondBatch.catalog.nextPageUrl).toBeUndefined();

    // 总共仅 3 页的源应干净停止在 30 本且无 nextPageUrl、无抛错
    const baseUrl3 = 'https://opds.wol.moe/zh_CN/short.xml';
    const fetch3: BookSourceFetchLike = vi.fn(async (url) => {
      const parsed = new URL(url);
      const pageParam = parsed.searchParams.get('page');
      const pageNum = pageParam ? Number.parseInt(pageParam, 10) : 1;
      if (pageNum < 1 || pageNum > 3) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(buildPageXml(baseUrl3, pageNum, 3), {
        status: 200,
        headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' },
      });
    });
    const shortBatch = await fetchCatalog({
      catalogUrl: baseUrl3,
      authType: 'none',
      fetchImpl: fetch3,
    });
    expect(shortBatch.catalog.books).toHaveLength(30);
    expect(shortBatch.catalog.books[29]?.title).toBe('轻小说第30卷');
    expect(shortBatch.catalog.nextPageUrl).toBeUndefined();
  });

  it('resolveComicImageUrlForWeb 在本地 Web 预览下自动代理防盗链书封域名', () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    try {
      (globalThis as { window?: unknown }).window = {
        location: {
          hostname: 'localhost',
          origin: 'http://localhost:8081',
        },
      };
      expect(
        resolveComicImageUrlForWeb('https://opds.wol.moe/cover/1973.jpg')
      ).toBe(
        'http://localhost:8081/__dev_opds_proxy?url=https%3A%2F%2Fopds.wol.moe%2Fcover%2F1973.jpg'
      );
      expect(
        resolveComicImageUrlForWeb('https://unglue.it/media/cover/1.jpg')
      ).toBe(
        'http://localhost:8081/__dev_opds_proxy?url=https%3A%2F%2Funglue.it%2Fmedia%2Fcover%2F1.jpg'
      );
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });
});
