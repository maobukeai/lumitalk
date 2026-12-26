import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { createBookSourceUseCases, type RemoteBookPreviewInput } from '../../src/application/bookSourceUseCases';
import {
  ALL_CURATED_SOURCE_PRESETS,
  CURATED_BOOK_SOURCE_PRESETS,
  CURATED_COMIC_SOURCE_PRESETS,
  MEDIA_KIND_TABS,
  getCuratedPresetsByMediaKind,
  getComicQuickStartPresets,
  getSourceCatalogKey,
  getSourceDisplayName,
  groupCuratedPresets,
  isAdultCuratedSource,
  isUnavailableCuratedSource,
  matchesCuratedSourceQuery,
} from '../../src/content/curatedBookSources';
import { resolveComicImageUrlForWeb } from '../../src/components/reader/comicManifest';
import { BookSourceConfigSchema } from '../../src/domain/schemas';
import {
  buildBookSourceCatalogScopeFingerprint,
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

  it('OPDS 嵌套导航只多读一个同源分组，首选分类成功后取消备用请求', async () => {
    const requested: string[] = [];
    const discarded = vi.fn();
    const nav = (...links: string[]) => Response.json({
      metadata: SAMPLE_OPDS_20_JSON.metadata,
      navigation: links.map((href) => ({ href, title: '分类', type: 'application/opds+json' })),
    });
    const fetchImpl: BookSourceFetchLike = async (url, init) => {
      const path = new URL(url).pathname;
      requested.push(path);
      if (path === '/opds') return nav('/top', '/top', '/extra', '/unused');
      if (path === '/top') return nav('/first');
      if (path === '/first') return Response.json(SAMPLE_OPDS_20_JSON);
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => {
          discarded(path);
          reject(new Error('abort'));
        }, { once: true });
      });
    };
    const { catalog } = await fetchCatalog({
      catalogUrl: 'https://library.example/opds', authType: 'none', fetchImpl,
    });
    expect(catalog.books.map((book) => book.title)).toEqual(['高效演讲指南']);
    expect(requested).toEqual(['/opds', '/top', '/extra', '/first']);
    expect(discarded).toHaveBeenCalledExactlyOnceWith('/extra');
  });

  it('切源后终止同一层尚未完成的 OPDS 分组，不再发送预览或访问剩余分组', async () => {
    const controller = new AbortController();
    const started: string[] = [];
    const stopped: string[] = [];
    const onCatalogPreview = vi.fn();
    const fetchImpl: BookSourceFetchLike = async (url, init) => {
      if (url.endsWith('/opds')) return Response.json({
        metadata: SAMPLE_OPDS_20_JSON.metadata,
        navigation: ['/a', '/b', '/c'].map((href) => ({ href, title: '分类', type: 'application/opds+json' })),
      });
      const path = new URL(url).pathname;
      started.push(path);
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => {
          stopped.push(path);
          reject(new Error('abort'));
        }, { once: true });
      });
    };
    const result = fetchCatalog({
      catalogUrl: 'https://library.example/opds', authType: 'none', signal: controller.signal, fetchImpl, onCatalogPreview,
    });
    await vi.waitFor(() => expect(started).toEqual(['/a', '/b']));
    controller.abort();
    await expect(result).rejects.toThrow('取消');
    expect(stopped).toEqual(['/a', '/b']);
    expect(started).toHaveLength(2);
    expect(onCatalogPreview).not.toHaveBeenCalled();
  });

  it('同一 OPDS 单书链接只请求一次，详情逆序抵达也按原书序展示', async () => {
    const first = Promise.withResolvers<Response>();
    const root = 'https://library.example/ebooks/search.opds';
    const entry = SAMPLE_OPDS_12_STUB_FEED.match(/<entry>[\s\S]+?<\/entry>/)?.[0] ?? '';
    const feed = SAMPLE_OPDS_12_STUB_FEED.replace(entry, entry + entry + entry.replaceAll('23962', '23963'));
    const detail = (text: string) => new Response(text, { headers: { 'Content-Type': 'application/atom+xml' } });
    const mock = vi.fn(async (url: string) => {
      if (url.startsWith(root)) return detail(feed);
      if (url.endsWith('23962.opds')) return first.promise;
      return detail(SAMPLE_OPDS_12_BOOK_DETAIL.replaceAll('23962', '23963').replaceAll('西遊記', '第二本'));
    });
    const onCatalogPreview = vi.fn();
    const result = fetchCatalog({ catalogUrl: root, authType: 'none', fetchImpl: mock, onCatalogPreview });
    try {
      await vi.waitFor(() => expect(onCatalogPreview).toHaveBeenCalledOnce());
      expect(onCatalogPreview).toHaveBeenCalledWith(expect.objectContaining({
        books: [expect.objectContaining({ title: '第二本' })],
      }));
    } finally {
      first.resolve(detail(SAMPLE_OPDS_12_BOOK_DETAIL));
    }
    const { catalog } = await result;
    expect(mock).toHaveBeenCalledTimes(3);
    expect(catalog.books.map((book) => book.title)).toEqual(['西遊記', '第二本']);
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

  it('uses a valid remote cover when a relative cover path is rejected', () => {
    const catalogUrl = 'https://books.example.net/public/catalog.json';
    const coverUrl = 'https://images.example.net/editions/novel.jpg';
    expect(resolveBookCoverUrl(catalogUrl, { code: '1', coverPath: '../invalid.jpg', coverUrl })).toBe(coverUrl);
    expect(resolveBookCoverUrl(catalogUrl, {
      code: '1',
      coverPath: '../invalid.jpg',
      coverUrl: 'https://images.example.net/editions/novel.jpg?token=do-not-send',
    })).toBeNull();
  });

  it('resolves named OPDS cover relations and images explicitly listed without a MIME type', () => {
    const feedUrl = 'https://books.example.net/opds/library';
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>小说</title><entry>
      <id>urn:book:cover</id><title>一部小说</title>
      <link rel="http://opds-spec.org/acquisition/open-access" type="application/epub+zip" href="book.epub" />
      <link rel="alternate https://opds-spec.org/image" href="covers/main.webp" />
    </entry></feed>`;
    expect(parseOpds12AtomXml(atom, feedUrl).books[0]?.coverUrl).toBe('https://books.example.net/opds/covers/main.webp');

    const opds = {
      metadata: { title: '小说' },
      publications: [{
        metadata: { title: '另一部小说' },
        links: [{ rel: 'http://opds-spec.org/acquisition/open-access', href: 'another.epub', type: 'application/epub+zip' }],
        images: [{ href: '/covers/another.jpg' }],
      }],
    };
    expect(parseOpds20Json(opds, feedUrl).books[0]?.coverUrl).toBe('https://books.example.net/covers/another.jpg');
  });

  it('keeps OPDS trials separate from full files and excludes sample-only publications from full reading', () => {
    const sampleUrl = 'https://cdn.example/reading/sample.txt';
    const entry = `<entry><id>urn:preview:1</id><title>试读小说</title>
      <link href="/full.epub" rel="http://opds-spec.org/acquisition/open-access" type="application/epub+zip" />
      <link href="${sampleUrl}" rel="http://opds-spec.org/acquisition/sample" type="text/plain" />
    </entry>`;
    const parsed = parseOpds12AtomXml(`<feed xmlns="http://www.w3.org/2005/Atom"><title>目录</title>${entry}
      <entry><id>urn:preview:2</id><title>仅有节选</title><link href="${sampleUrl}" rel="preview" type="text/plain" /></entry>
      </feed>`, 'https://source.example/catalog.opds');
    expect(parsed.books).toHaveLength(1);
    expect(parsed.books[0]).toMatchObject({
      downloadUrl: 'https://source.example/full.epub',
      preview: { url: sampleUrl, format: 'txt', sizeBytes: 0 },
    });

    const json = parseOpds20Json({ metadata: { title: '目录' }, publications: [{
      metadata: { title: '另一部小说' },
      links: [
        { href: '/full.epub', rel: 'http://opds-spec.org/acquisition', type: 'application/epub+zip' },
        { href: sampleUrl, rel: ['alternate', 'preview'], type: 'text/plain' },
      ],
    }] }, 'https://source.example/catalog.opds');
    expect(json.books[0]?.preview?.url).toBe(sampleUrl);
    expect(json.books[0]?.downloadUrl).toBe('https://source.example/full.epub');
  });

  it('opens real preview text without importing or forwarding source credentials to an external trial', async () => {
    const store = new LocalBookSourceStore({ storage: createMemoryKeyValueStorage() });
    const repo = new SqliteRepository(createNodeSqliteDriver(new DatabaseSync(':memory:')));
    await repo.initialize();
    const sourceUrl = 'https://source.example/books.opds';
    const fullUrl = 'https://source.example/full.md';
    const sampleUrl = 'https://cdn.example/sample.txt';
    const requests: { url: string; auth: string | null }[] = [];
    let sampleOffline = false;
    let fullText = `# 关于本书\n\n这里是书籍介绍。\n\n# 目錄\n\n${'本文目录及页码。'.repeat(25)}\n\n# 第一回\n\n这是原书中的真实正文。`;
    const uc = createBookSourceUseCases({ store, repository: repo, secretStore: new MemorySecretStore(),
      fetchImpl: async (url, options) => {
        requests.push({ url, auth: new Headers(options?.headers).get('authorization') });
        if (url === sampleUrl && sampleOffline) return new Response(null, { status: 503 });
        return new Response(url === sampleUrl
          ? '你读到了出版社提供的真实试读。'
          : fullText);
      },
    });
    try {
      const saved = await uc.saveBookSource({ name: '测试源', catalogUrl: sourceUrl, authType: 'bearer', secret: 'test-source-key' });
      const book = {
        id: 'novel', code: 'novel', title: '测试小说', author: '作者', categoryId: 'novels',
        dimension: 'cognition', format: 'md', path: 'full.md', sizeBytes: 0, downloadUrl: fullUrl,
        preview: { url: sampleUrl, format: 'txt', sizeBytes: 0 },
      } as const;
      const input: RemoteBookPreviewInput = { sourceId: saved.id, book, catalog: {
        schemaVersion: 1, sourceName: '测试源', updatedAt: '2026-12-21', basePath: './', categories: [], books: [book],
      } };
      expect(await uc.previewRemoteBook(input)).toMatchObject({
        text: '你读到了出版社提供的真实试读。', fromPublisherSample: true,
      });
      expect(requests).toEqual([{ url: sampleUrl, auth: null }]);
      sampleOffline = true;
      expect(await uc.previewRemoteBook(input)).toMatchObject({
        text: '这是原书中的真实正文。', chapterTitle: '第一回', fromPublisherSample: false,
      });
      expect(requests.slice(1)).toEqual([
        { url: sampleUrl, auth: null }, { url: fullUrl, auth: 'Bearer test-source-key' },
      ]);
      expect(await repo.knowledgeRepo.listItems()).toEqual([]);
      const abort = new AbortController();
      abort.abort();
      await expect(uc.previewRemoteBook({ ...input, signal: abort.signal })).rejects.toMatchObject({ name: 'AbortError' });
      expect(requests).toHaveLength(3);
      fullText = [
        'The Project Gutenberg eBook of Example',
        'Release date and redistribution information.',
        '*** START OF THE PROJECT GUTENBERG EBOOK EXAMPLE ***',
        '这段正文紧接在发布说明之后。',
      ].join('\n\n');
      expect(await uc.previewRemoteBook(input)).toMatchObject({ text: '这段正文紧接在发布说明之后。' });
    } finally {
      await repo.close();
    }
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
    expect(MEDIA_KIND_TABS.map((t) => t.key)).toEqual(['book', 'comic', 'video', 'drama']);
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
      expect(groupCuratedPresets(presets)).toHaveLength(
        key === 'book' ? 8 : key === 'video' ? 6 : key === 'drama' ? 4 : 5
      );
      const offered = getCuratedPresetsByMediaKind(key);
      expect(new Set(offered)).toEqual(new Set(presets.filter((preset) =>
        preset.showInMarket !== false && !isUnavailableCuratedSource(preset))));
      expect(offered.length).toBeGreaterThan(0);
      expect(offered.every((preset) => preset.adapterStatus === 'ready')).toBe(true);
      if (key === 'book' || key === 'comic') expect(offered.filter((preset) => preset.language !== 'zh').map((preset) => preset.id))
        .toEqual([]);
      if (key === 'book' || key === 'comic') expect(offered.filter((preset) =>
        preset.tags.some((tag) => /繁體|繁体|繁中|英文/.test(tag))).map((preset) => preset.id)).toEqual([]);
      if (key === 'video' || key === 'drama') expect(offered.filter((preset) => preset.adapterStatus === 'ready')
        .every((preset) => preset.videoQuality === 'hd' || preset.videoQuality === 'premium')).toBe(true);
    }
    expect(groupCuratedPresets(getCuratedPresetsByMediaKind('book')).map((group) => group.categoryLabel))
      .toEqual(['图书源', '热门网文', '轻小说', '综合书库', '成人 18+']);
    expect(groupCuratedPresets(getCuratedPresetsByMediaKind('comic')).map((group) => group.categoryLabel))
      .toEqual(['国漫直读', '连载与完结', '条漫与短篇', '成人 18+']);
    expect(groupCuratedPresets(getCuratedPresetsByMediaKind('video')).map((group) => group.categoryLabel))
      .toEqual(['国漫', '日漫', '电影剧集', '直播频道', '成人 18+']);
    expect(groupCuratedPresets(getCuratedPresetsByMediaKind('drama')).map((group) => group.categoryLabel))
      .toEqual(['热门短剧', '漫剧 · AI 漫剧', '短剧 18+']);
    expect(getCuratedPresetsByMediaKind('comic').map((preset) => preset.id))
      .toEqual([
        'zaimanhua-guoman',
        'bzmanga-guoman',
        'guazimanhua-guoman',
        'kanman-guoman',
        'wmh1234-guoman',
        'wmanhua-guoman',
        'manhuaku-zh-serials',
        'mangadex-zh-library',
        'woimh-serial-cn',
        'goda-serial-cn',
        'peppercarrot-open-comic',
        'manhuauo-webstrip-cn',
        'mangadex-zh-adult',
        '177-comic-18-cn',
        'kxmanhua-18-cn',
        'rehanman-18-cn',
        'jjmhw-18-cn',
        'hentaiclap-18-sm',
      ]);
    expect(getComicQuickStartPresets().map((preset) => preset.id))
      .toEqual(['zaimanhua-guoman', 'bzmanga-guoman']);
    expect(getCuratedPresetsByMediaKind('comic').some((preset) => preset.id === 'mixflavor-zh-rss')).toBe(false);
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

  it('retires unqualified comic listings and recognizes their existing catalog URLs', () => {
    const offeredIds = new Set(getCuratedPresetsByMediaKind('comic').map((preset) => preset.id));
    const retiredIds = [
      'mangadex-zh-latest', 'mangadex-zh-hk-adult', 'mangadex-manhua-cn',
    ];
    for (const id of retiredIds) {
      const preset = CURATED_COMIC_SOURCE_PRESETS.find((entry) => entry.id === id)!;
      expect(preset.adapterStatus).toBe('preview_only');
      expect(offeredIds.has(id)).toBe(false);
      expect(isUnavailableCuratedSource({ catalogUrl: preset.catalogUrl, mediaKind: 'comic' })).toBe(true);
    }
    const adult = CURATED_COMIC_SOURCE_PRESETS.find((entry) => entry.id === 'mangadex-zh-adult')!;
    expect(isAdultCuratedSource({ catalogUrl: normalizeBookSourceCatalogUrl(adult.catalogUrl), mediaKind: 'comic' })).toBe(true);
  });

  it('keeps only ready simplified-Chinese adult comic catalogs in the market', () => {
    const offered = getCuratedPresetsByMediaKind('comic');
    const adult = offered.filter((preset) => preset.categoryId === 'comic_adult');
    expect(adult.map((preset) => preset.id)).toEqual([
      'mangadex-zh-adult',
      '177-comic-18-cn',
      'kxmanhua-18-cn',
      'rehanman-18-cn',
      'jjmhw-18-cn',
      'hentaiclap-18-sm',
    ]);
    for (const preset of adult) {
      expect(preset).toMatchObject({
        categoryId: 'comic_adult',
        adult: true,
        language: 'zh',
        adapterStatus: 'ready',
      });
      if (preset.id === 'mangadex-zh-adult') {
        const url = new URL(preset.catalogUrl);
        expect(url.searchParams.getAll('availableTranslatedLanguage[]')).toContain('zh');
        expect(url.searchParams.getAll('availableTranslatedLanguage[]')).not.toContain('zh-hk');
      }
      expect(isAdultCuratedSource(preset)).toBe(true);
      expect(isUnavailableCuratedSource(preset)).toBe(false);
    }
    for (const id of [
      'renta-tw-gentleman-comics-official', 'toomics-tc-official',
      'mangadex-zh-hk-adult', 'mangadex-en-adult-latest',
      'mangadex-ja-zh-adult', 'mangadex-ko-zh-adult',
      'the-cummoner-adult-rss', 'wand-scum-adult-rss',
    ]) {
      const preset = CURATED_COMIC_SOURCE_PRESETS.find((entry) => entry.id === id)!;
      expect(preset.adapterStatus).toBe('preview_only');
      expect(getCuratedPresetsByMediaKind('comic')).not.toContain(preset);
      expect(isUnavailableCuratedSource(preset)).toBe(true);
    }
  });

  it('offers sources that need the Web proxy in the local preview', () => {
    const presetId = 'mangadex-zh-library';
    const isOffered = () => getCuratedPresetsByMediaKind('comic').some((preset) => preset.id === presetId);
    try {
      vi.stubEnv('EXPO_OS', 'web');
      vi.stubGlobal('__DEV__', false);
      vi.stubGlobal('window', { location: new URL('https://example.test') });
      expect(isOffered()).toBe(false);

      vi.stubGlobal('__DEV__', true);
      expect(isOffered()).toBe(false);

      vi.stubGlobal('window', { location: new URL('http://localhost:8083') });
      expect(isOffered()).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('keeps age labels on archived adult book sources and hides non-simplified or mixed catalogs', () => {
    const adultPresets = CURATED_BOOK_SOURCE_PRESETS.filter((preset) => preset.categoryId === 'book_adult');
    const combined = adultPresets.find((preset) => preset.id === 'gutenberg-adult-zh')!;
    const archived = adultPresets.find((preset) => preset.id === 'gutenberg-adult-en')!;
    const penana = adultPresets.find((preset) => preset.id === 'penana-r18-zh')!;
    const czbooks = adultPresets.find((preset) => preset.id === 'czbooks-adult-originals')!;
    const english = adultPresets.find((preset) => preset.id === 'lust-in-pages-en')!;
    const wikisource = adultPresets.find((preset) => preset.id === 'wikisource-adult-classics-zh')!;
    expect(isAdultCuratedSource(combined)).toBe(true);
    expect(isAdultCuratedSource(archived)).toBe(true);
    expect(isUnavailableCuratedSource(archived)).toBe(true);
    expect(isUnavailableCuratedSource(penana)).toBe(true);
    for (const preset of [czbooks, english, wikisource, combined]) {
      expect(isUnavailableCuratedSource(preset)).toBe(true);
      expect(getCuratedPresetsByMediaKind('book')).not.toContain(preset);
    }
    for (const query of ['18禁', '１８＋', '成人']) {
      const matched = getCuratedPresetsByMediaKind('book').filter((preset) => matchesCuratedSourceQuery(preset, query));
      expect(matched.length).toBeGreaterThanOrEqual(3);
      expect(matched.every((preset) => preset.categoryId === 'book_adult' && preset.adult === true)).toBe(true);
    }
  });

  it('matches the same source across market entries without folding catalog path or query case', () => {
    const url = 'https://source.example/Novel?page=ABC';
    const key = getSourceCatalogKey({ catalogUrl: url });
    expect(getSourceCatalogKey({ catalogUrl: 'https://SOURCE.example/Novel/?page=ABC' })).toBe(key);
    expect(getSourceCatalogKey({ catalogUrl: 'https://source.example/novel?page=ABC' })).not.toBe(key);
    expect(getSourceCatalogKey({ catalogUrl: 'https://source.example/Novel?page=abc' })).not.toBe(key);
    expect(getSourceCatalogKey({ catalogUrl: url, mediaKind: 'comic' })).not.toBe(key);
  });

  it('recognizes the saved Yuanqi updates feed as the curated book source', () => {
    const preset = CURATED_BOOK_SOURCE_PRESETS.find(({ id }) => id === 'yuanqi-updates')!;
    const savedUrl = 'https://www.yuanqinovel.com/feed/updates.atom';
    expect(getSourceCatalogKey({ catalogUrl: savedUrl })).toBe(getSourceCatalogKey(preset));
    expect(getSourceCatalogKey({ catalogUrl: `${preset.catalogUrl}?page=2` })).not.toBe(getSourceCatalogKey(preset));
    expect(getSourceCatalogKey({ catalogUrl: 'https://www.yuanqinovel.com/category/xianxia' })).not.toBe(getSourceCatalogKey(preset));
  });

  it('relabels the retired Mainland sample and preserves a saved custom name', () => {
    const old = CURATED_COMIC_SOURCE_PRESETS.find((preset) => preset.id === 'mangadex-manhua-cn')!;
    expect(getSourceDisplayName({ ...old, name: 'MangaDex 原创国漫' })).toBe('MangaDex 华语漫画');
    expect(getSourceDisplayName({ ...old, name: 'MangaDex 华语漫画旧选集' })).toBe('MangaDex 华语漫画');
    expect(getSourceDisplayName({ ...old, name: '我的漫画选集' })).toBe('我的漫画选集');
    expect(isUnavailableCuratedSource(old)).toBe(true);
  });

  it.each([
    {
      id: 'mangadex-manhua-cn',
      ids: [
        '6e5ddee5-eccb-48cc-b6bb-43488cc9791f', '37ca4917-8d4a-46e9-8396-47c556d4fb20',
        'de5b27de-30bb-4bd2-9b17-62b7d5dc71d9', '9e2c2f6f-8fc7-462c-adc6-b3f104b392bf',
        '9e1673f2-3122-4799-a60f-59f4c5952c6e', '64a8eb5b-aa6a-45d0-922a-daadb4904d68',
      ],
      languages: ['zh', 'zh-hk'],
      ratings: ['safe', 'suggestive'],
      adult: false,
    },
    {
      id: 'mangadex-ko-zh-adult',
      ids: [
        'a4a670a6-f924-49f7-a63d-2ec87db46852', '41cbe80b-fcf6-44ad-8d49-dacd252743f1',
        '34b9a98e-bee2-40ca-9e75-46af9b8610f7', '8b05f953-a61f-4352-bb3b-de88dbc241fc',
      ],
      languages: ['zh'],
      ratings: ['erotica', 'pornographic'],
      adult: true,
    },
  ])('opens the full $id stock listing and preserves custom subsets', async ({ id, ids, languages, ratings, adult }) => {
    const preset = CURATED_COMIC_SOURCE_PRESETS.find((entry) => entry.id === id)!;
    const legacyUrl = new URL(preset.catalogUrl);
    for (const workId of ids) legacyUrl.searchParams.append('ids[]', workId);
    legacyUrl.searchParams.sort();
    const legacySource = {
      id: 'saved-source', catalogUrl: legacyUrl.href, authType: 'none' as const, mediaKind: 'comic' as const,
    };

    const catalogUrl = normalizeBookSourceCatalogUrl(legacySource.catalogUrl);
    expect(catalogUrl).toBe(preset.catalogUrl);
    expect(getSourceCatalogKey(legacySource)).toBe(getSourceCatalogKey(preset));
    expect(isAdultCuratedSource(legacySource)).toBe(adult);
    expect(buildBookSourceCatalogScopeFingerprint(legacySource)).not.toContain('ids');

    const customized = new URL(legacyUrl);
    customized.searchParams.delete('ids[]');
    customized.searchParams.append('ids[]', ids[0]!);
    expect(normalizeBookSourceCatalogUrl(customized.href)).toBe(customized.href);
    expect(getSourceCatalogKey({ ...legacySource, catalogUrl: customized.href })).not.toBe(getSourceCatalogKey(preset));

    const fetchImpl = vi.fn<BookSourceFetchLike>(async () => new Response(JSON.stringify({
      result: 'ok', response: 'collection', limit: 1, offset: 0, total: 2,
      data: [{ id: ids[0], type: 'manga', attributes: { title: { zh: '样本漫画' }, availableTranslatedLanguages: ['zh'] } }],
    }), { headers: { 'content-type': 'application/json' } }));
    const { catalog } = await fetchCatalog({ ...legacySource, fetchImpl });
    const requested = new URL(fetchImpl.mock.calls[0]![0]);
    expect(requested.searchParams.has('ids[]')).toBe(false);
    expect(requested.searchParams.getAll('availableTranslatedLanguage[]')).toEqual(languages);
    expect(requested.searchParams.getAll('contentRating[]')).toEqual(ratings);
    expect(catalog.books[0]?.id).toBe(`md-${ids[0]}`);
    expect(new URL(catalog.nextPageUrl!).searchParams.get('offset')).toBe('1');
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
