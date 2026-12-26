import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
} from '../../src/bootstrap';
import { CURATED_COMIC_SOURCE_PRESETS } from '../../src/content/curatedBookSources';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import {
  computeSha256Hex,
  LocalBookSourceStore,
  type BookSourceFetchLike,
} from '../../src/infrastructure/bookSource';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import { DeviceSpeechVoiceProvider } from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';
import {
  resetAppStoreForTests,
  useAppStore,
  type BookDownloadProgressState,
  type BookSourceAuthType,
  type BookSourceBookItem,
  type BookSourceCatalog,
  type BookSourceCategory,
  type BookSourceConfig,
  type BookSourceSummary,
  type BookSourceTestResult,
  type DownloadBookForPreviewResult,
  type SaveBookSourceInput,
  type TestBookSourceConnectionInput,
} from '../../src/state/useAppStore';

// ---------------------------------------------------------------------------
// 测试辅助：最小合法 EPUB 二进制构造器 & 流式 Response 构造器
// ---------------------------------------------------------------------------

function writeUint16LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
}

function writeUint32LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
  buf[offset + 2] = (value >>> 16) & 0xff;
  buf[offset + 3] = (value >>> 24) & 0xff;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i]!;
    for (let b = 0; b < 8; b += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBytes(
  entries: Array<{ name: string; content: string; compress?: boolean }>
): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const rawBytes = encoder.encode(entry.content);
    const useDeflate = entry.compress === true;
    const compBytes = useDeflate
      ? new Uint8Array(deflateRawSync(rawBytes))
      : rawBytes;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(rawBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    writeUint32LE(localHeader, 0, 0x04034b50);
    writeUint16LE(localHeader, 4, 20);
    writeUint16LE(localHeader, 6, 0x0800);
    writeUint16LE(localHeader, 8, method);
    writeUint32LE(localHeader, 14, checksum);
    writeUint32LE(localHeader, 18, compBytes.length);
    writeUint32LE(localHeader, 22, rawBytes.length);
    writeUint16LE(localHeader, 26, nameBytes.length);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    writeUint32LE(centralHeader, 0, 0x02014b50);
    writeUint16LE(centralHeader, 4, 20);
    writeUint16LE(centralHeader, 6, 20);
    writeUint16LE(centralHeader, 8, 0x0800);
    writeUint16LE(centralHeader, 10, method);
    writeUint32LE(centralHeader, 16, checksum);
    writeUint32LE(centralHeader, 20, compBytes.length);
    writeUint32LE(centralHeader, 24, rawBytes.length);
    writeUint16LE(centralHeader, 28, nameBytes.length);
    writeUint32LE(centralHeader, 42, offset);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, compBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + compBytes.length;
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0);
  const eocd = new Uint8Array(22);
  writeUint32LE(eocd, 0, 0x06054b50);
  writeUint16LE(eocd, 8, entries.length);
  writeUint16LE(eocd, 10, entries.length);
  writeUint32LE(eocd, 12, centralSize);
  writeUint32LE(eocd, 16, offset);

  const out = new Uint8Array(offset + centralSize + eocd.length);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

function buildValidTestEpubBytes(options?: {
  title?: string;
  author?: string;
  includeDrmEncryptionXml?: boolean;
}): Uint8Array {
  const title = options?.title ?? '深度共情与松弛表达实战';
  const author = options?.author ?? '晴语私藏书源作者';

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="Text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="nav"/>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`;

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>目录</title></head>
  <body>
    <nav epub:type="toc">
      <ol>
        <li><a href="Text/ch1.xhtml">第一章 先接住情绪再展开沟通</a></li>
        <li><a href="Text/ch2.xhtml">第二章 用具体细节赞美建立松弛感</a></li>
      </ol>
    </nav>
  </body>
</html>`;

  const ch1Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章 先接住情绪再展开沟通</title></head>
  <body>
    <h1>第一章 先接住情绪再展开沟通</h1>
    <p>当对方倾诉压力或委屈时，先不急着评判对错或立刻抛出建议，而是用温和稳定的语气复述对方的核心感受，能迅速卸下防御，让对话回到协作频道。</p>
    <p>落地句式：听起来你最近确实扛了不少压力，换作是我也会觉得特别消耗，你想先吐槽两句还是我们一起梳理第一步？</p>
  </body>
</html>`;

  const ch2Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第二章 用具体细节赞美建立松弛感</title></head>
  <body>
    <h1>第二章 用具体细节赞美建立松弛感</h1>
    <p>真正让人舒服的赞美不是空泛吹捧，而是精准捕捉一个真实细节并说出它带来的正面感受，让对方确信自己被认真看见。</p>
    <p>示例：你刚才特意把日程冲突提前标出来还附了备选方案，一下帮大家省了好多反复确认的精力。</p>
  </body>
</html>`;

  const entries: Array<{ name: string; content: string; compress?: boolean }> = [
    { name: 'mimetype', content: 'application/epub+zip', compress: false },
    { name: 'META-INF/container.xml', content: containerXml, compress: true },
    { name: 'OEBPS/content.opf', content: contentOpf, compress: true },
    { name: 'OEBPS/nav.xhtml', content: navXhtml, compress: true },
    { name: 'OEBPS/Text/ch1.xhtml', content: ch1Xhtml, compress: true },
    { name: 'OEBPS/Text/ch2.xhtml', content: ch2Xhtml, compress: true },
  ];

  if (options?.includeDrmEncryptionXml) {
    entries.push({
      name: 'META-INF/encryption.xml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#">
    <EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
    <CipherData><CipherReference URI="OEBPS/Text/ch1.xhtml"/></CipherData>
  </EncryptedData>
</encryption>`,
      compress: true,
    });
  }

  return buildZipBytes(entries);
}

function createChunkedStreamResponse(
  bytes: Uint8Array,
  chunkCount = 3,
  headers: Record<string, string> = {}
): Response {
  const chunkSize = Math.max(1, Math.ceil(bytes.byteLength / chunkCount));
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
    chunks.push(bytes.subarray(offset, Math.min(bytes.byteLength, offset + chunkSize)));
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'content-length': String(bytes.byteLength),
      'content-type': 'application/epub+zip',
      ...headers,
    },
  });
}

function createSampleCatalog(
  epubBytes: Uint8Array,
  sha256: string,
  options?: {
    sourceName?: string;
    updatedAt?: string;
    bookId?: string;
    title?: string;
    author?: string;
  }
): BookSourceCatalog {
  const category: BookSourceCategory = {
    id: 'cat-empathy',
    label: '共情情商',
    dimension: 'empathy',
  };
  const book: BookSourceBookItem = {
    id: options?.bookId ?? 'book-src-001',
    code: '001',
    title: options?.title ?? '深度共情与松弛表达实战',
    author: options?.author ?? '晴语私藏书源作者',
    year: 2026,
    categoryId: category.id,
    dimension: 'empathy',
    format: 'epub',
    path: '001.epub',
    sizeBytes: epubBytes.byteLength,
    chapterCount: 2,
    sha256,
    parseStatus: 'ok',
    description: '高情商倾听与松弛感表达的实战笔记。',
    coverColor: '#3B82F6',
  };

  return {
    schemaVersion: 1,
    sourceName: options?.sourceName ?? '我的私有成长书库',
    updatedAt: options?.updatedAt ?? '2026-12-18T00:00:00.000Z',
    basePath: './books/',
    categories: [category],
    books: [book],
  };
}

function setupStoreRuntime(options?: {
  bookSourceFetch?: BookSourceFetchLike;
  bookSourceStore?: LocalBookSourceStore;
  secretStore?: MemorySecretStore;
  clock?: () => Date;
}) {
  const db = new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  const secretStore = options?.secretStore ?? new MemorySecretStore();
  const storage = createMemoryKeyValueStorage();
  const endpointConfigStore = new LocalEndpointConfigStore({ storage });
  const bookSourceStore =
    options?.bookSourceStore ?? new LocalBookSourceStore({ storage });
  const offlineCoach = new LocalOfflineCoach();

  let seq = 0;
  const runtime = createAppRuntime({
    platform: 'ios',
    repository,
    secretStore,
    endpointConfigStore,
    bookSourceStore,
    bookSourceFetch: options?.bookSourceFetch,
    offlineCoach,
    audioBridge: null,
    clock: options?.clock ?? (() => new Date('2026-12-18T09:00:00.000Z')),
    idGenerator: (prefix: string) => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
    resolveVoiceProvider: async () => ({
      provider: new DeviceSpeechVoiceProvider({
        offlineCoach,
        speechAdapter: {
          speak: () => undefined,
          stop: () => undefined,
        },
      }),
      endpointId: null,
    }),
  });

  setAppRuntimeForTests(runtime);
  return { runtime, secretStore, bookSourceStore };
}

function serializeStoreDataState(): string {
  const state = useAppStore.getState();
  const dataEntries: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(state)) {
    if (typeof value !== 'function') {
      dataEntries[key] = value;
    }
  }
  return JSON.stringify(dataEntries);
}

afterEach(async () => {
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

describe('v3.1 私有在线书源 Store 接线与状态流转回归', () => {
  it('冷启动读取源不等建库，重复启动只读一次且不会覆盖启动期间的源切换', async () => {
    const { runtime, bookSourceStore } = setupStoreRuntime();
    const timestamp = '2026-12-18T09:00:00Z';
    for (const id of ['a', 'b']) {
      await bookSourceStore.saveSource({
        id, name: id, catalogUrl: `https://${id}.example.com/catalog.json`, authType: 'none', enabled: true,
        mediaKind: 'book', createdAt: timestamp, updatedAt: timestamp, lastSyncedAt: null, lastBookCount: null,
      });
    }
    const initialize = runtime.initialize.bind(runtime);
    let proceed!: () => void;
    const gate = new Promise<void>((resolve) => { proceed = resolve; });
    const init = vi.spyOn(runtime, 'initialize').mockImplementation(async () => {
      await gate;
      await initialize();
    });
    const list = vi.spyOn(runtime.services.bookSource, 'listBookSources');
    const start = useAppStore.getState().bootstrap;
    const pending = Promise.all([start('2026-12-18'), start('2026-12-18')]);
    try {
      await vi.waitFor(() => expect(useAppStore.getState().bookSources).toHaveLength(2));
      expect(useAppStore.getState().initialized).toBe(false);
      useAppStore.getState().selectBookSource('b');
    } finally {
      proceed();
      await pending;
    }
    expect(useAppStore.getState().initialized).toBe(true);
    expect(useAppStore.getState().activeBookSourceId).toBe('b');
    expect(init).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('skips an archived preset saved as a book while keeping its configuration accessible', async () => {
    const old = CURATED_COMIC_SOURCE_PRESETS.find((preset) => preset.id === 'mangadex-zh-latest')!;
    const { bookSourceStore } = setupStoreRuntime({
      bookSourceFetch: async () => Response.json(createSampleCatalog(new Uint8Array(), '0'.repeat(64))),
    });
    const timestamp = '2026-12-18T09:00:00Z';
    await bookSourceStore.saveSource({
      id: 'retired', name: old.name, catalogUrl: old.catalogUrl, authType: 'none', enabled: true,
      mediaKind: 'book', createdAt: timestamp, updatedAt: timestamp, lastSyncedAt: null, lastBookCount: null,
    });
    const store = useAppStore.getState();
    useAppStore.setState({ activeBookSourceId: 'retired' });
    await store.saveBookSource({
      id: 'private', name: '自建书库', catalogUrl: 'https://private.example/catalog.json', authType: 'none', enabled: true,
    });
    await store.loadBookSources();
    store.selectBookSource('retired');

    expect(useAppStore.getState().activeBookSourceId).toBe('private');
    expect(useAppStore.getState().bookSources.map((source) => source.id)).toContain('retired');
    expect(await store.loadBookSourceCatalog()).not.toBeNull();
  });

  it('分页快速读取书目缓存仍隔离返回值和凭据范围，外部改写后重新校验', async () => {
    const storage = createMemoryKeyValueStorage();
    const store = new LocalBookSourceStore({ storage, catalogCachePrefix: 'test.books.' });
    const catalog = createSampleCatalog(new Uint8Array(), '0'.repeat(64));
    await store.saveCachedCatalog({ sourceId: 'a', catalog, fetchedAt: '2026-12-18T09:00:00Z', scopeFingerprint: 'current' });
    const hit = await store.getCachedCatalog('a', 'current');
    expect(hit?.catalog.books).toHaveLength(1);
    hit!.catalog.books.splice(0);
    expect((await store.getCachedCatalog('a', 'current'))?.catalog.books).toHaveLength(1);
    expect(await store.getCachedCatalog('a', 'previous')).toBeNull();
    await storage.setItem('test.books.a', '{"sourceId":"a","catalog":{"books":[]}}');
    expect(await store.getCachedCatalog('a')).toBeNull();
    await store.clearCachedCatalog('a');
    expect(await store.getCachedCatalog('a')).toBeNull();
  });

  it.each([false, true])('OPDS 快分组先上屏且不落盘，最终按原目录补齐，首个分组慢 %s', async (slowFirst) => {
    const slow = Promise.withResolvers<Response>();
    const metadata = { title: '聚合书库', modified: '2026-12-20T12:00:00Z' };
    const group = (name: string) => Response.json({
      metadata,
      publications: [{
        metadata: { identifier: 'urn:catalog:' + name, title: name },
        links: [{ href: '/' + name + '.epub', type: 'application/epub+zip', rel: 'http://opds-spec.org/acquisition' }],
      }],
      links: [{ href: name === '一' ? '/opds/next' : '/opds/other', rel: 'next' }],
    });
    const fetch = vi.fn(async (url: string) => {
      if (url.endsWith('/opds/first')) return slowFirst ? slow.promise : group('一');
      if (url.endsWith('/opds/second')) return slowFirst ? group('二') : slow.promise;
      return Response.json({
        metadata,
        navigation: ['/opds/first', '/opds/second', 'https://other.example/opds/out'].map((href) =>
          ({ href, title: '分类', type: 'application/opds+json' })),
      });
    });
    const { bookSourceStore } = setupStoreRuntime({ bookSourceFetch: fetch });
    const store = useAppStore.getState();
    await store.saveBookSource({
      id: 'opds', name: '书库', catalogUrl: 'https://library.example/opds', authType: 'none', enabled: true,
    });
    const pending = store.loadBookSourceCatalog('opds');
    try {
      const first = () => useAppStore.getState().bookSourceCatalogStatusById.opds?.preview?.catalog;
      await vi.waitFor(() => expect(first()?.books.map((book) => book.title)).toEqual([slowFirst ? '二' : '一']));
      expect(first()?.nextPageUrl).toBeUndefined();
      expect(useAppStore.getState().bookSourceCatalogs.opds).toBeUndefined();
      expect(await bookSourceStore.getCachedCatalog('opds')).toBeNull();
    } finally {
      slow.resolve(group(slowFirst ? '一' : '二'));
    }
    const full = await pending;
    expect(full?.books.map((book) => book.title)).toEqual(['一', '二']);
    expect(full?.nextPageUrl).toBe('https://library.example/opds/next');
    expect(useAppStore.getState().bookSourceCatalogStatusById.opds?.preview).toBeUndefined();
    expect((await bookSourceStore.getCachedCatalog('opds'))?.catalog.books).toHaveLength(2);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('独立封面索引慢时可先浏览书目，加载目录只重读目标源', async () => {
    const covers = Promise.withResolvers<Response>();
    const { runtime } = setupStoreRuntime({
      bookSourceFetch: async (url) => url.endsWith('/covers.json')
        ? covers.promise
        : Response.json({ ...createSampleCatalog(new Uint8Array(), '0'.repeat(64)), coversIndexPath: './covers.json' }),
    });
    const store = useAppStore.getState();
    await store.saveBookSource({ id: 'first', name: '书架', catalogUrl: 'https://first.example/catalog.json', authType: 'none', enabled: true });
    const listSources = vi.spyOn(runtime.services.bookSource, 'listBookSources');
    const pending = store.loadBookSourceCatalog('first');
    try {
      await vi.waitFor(() => expect(useAppStore.getState().bookSourceCatalogStatusById.first?.preview?.catalog.books).toHaveLength(1));
      expect(useAppStore.getState().bookSourceCatalogs.first).toBeUndefined();
    } finally {
      covers.resolve(new Response(null, { status: 404 }));
    }
    expect((await pending)?.books).toHaveLength(1);
    expect(useAppStore.getState().bookSourceCatalogStatusById.first?.preview).toBeUndefined();
    expect(listSources).not.toHaveBeenCalled();
  });

  it('切换漫画后独立显示目录结果，并保留旧源错误供再次查看', async () => {
    const oldResponse = Promise.withResolvers<Response>();
    let oldRequests = 0;
    const newCatalog = createSampleCatalog(new Uint8Array(), '0'.repeat(64), { sourceName: '新漫画源' });
    setupStoreRuntime({
      bookSourceFetch: async (url) => {
        if (url.startsWith('https://old.example/')) {
          oldRequests += 1;
          return oldResponse.promise;
        }
        return Response.json(newCatalog);
      },
    });
    const store = useAppStore.getState();
    await store.saveBookSource({ id: 'old', name: '旧书源', catalogUrl: 'https://old.example/catalog.json', authType: 'none', enabled: true });
    await store.saveBookSource({ id: 'new', name: '新漫画源', catalogUrl: 'https://new.example/catalog.json', authType: 'none', mediaKind: 'comic', enabled: true });

    const stale = store.loadBookSourceCatalog('old');
    const duplicate = store.loadBookSourceCatalog('old');
    store.selectBookSource('new');
    expect(await store.loadBookSourceCatalog('new')).toMatchObject({ sourceName: '新漫画源' });
    expect(useAppStore.getState()).toMatchObject({
      activeBookSourceId: 'new',
      bookSourceCatalogStatusById: { old: { loading: true }, new: { loading: false, error: null } },
    });

    oldResponse.reject(new Error('旧源请求失败'));
    expect(await Promise.all([stale, duplicate])).toEqual([null, null]);
    expect(oldRequests).toBe(1);
    const state = useAppStore.getState();
    expect(state.activeBookSourceId).toBe('new');
    expect(state.bookSourceError).toBeNull();
    expect(state.bookSourceCatalogStatusById.old).toMatchObject({ loading: false, error: expect.stringContaining('旧源请求失败') });
    expect(state.toast?.message).not.toContain('旧源请求失败');
    await store.loadBookSources();
    expect(useAppStore.getState().activeBookSourceId).toBe('new');
  });

  it('OPDS 首屏跳过续页请求，不同来源可独立续页，刷新等待同源续页', async () => {
    const oldPage = Promise.withResolvers<Response>();
    const firstPageCalls: string[] = [];
    const pageCalls: string[] = [];
    let requestingMore = false;
    let offline = false;
    const makePage = (ids: string[], hasNext: boolean) => Response.json({
      metadata: { title: '测试目录' },
      links: hasNext ? [{ rel: 'next', href: '/next.json' }] : [],
      publications: ids.map((id) => ({
        metadata: { identifier: `urn:test:${id}`, title: `书目 ${id}` },
        links: [{ href: `/${id}.epub`, rel: 'http://opds-spec.org/acquisition/open-access', type: 'application/epub+zip' }],
      })),
    }, { headers: { 'Content-Type': 'application/opds+json' } });
    setupStoreRuntime({
      bookSourceFetch: async (url) => {
        const { hostname, pathname } = new URL(url);
        if (offline && hostname === 'new.example') return new Response(null, { status: 503 });
        if (pathname === '/next.json') {
          pageCalls.push(hostname);
          if (!requestingMore) return new Response(null, { status: 503 });
          return hostname === 'old.example' ? oldPage.promise : makePage(['new-page'], false);
        }
        firstPageCalls.push(hostname);
        const prefix = firstPageCalls.filter((host) => host === hostname).length > 1 ? 'refreshed' : 'first';
        return makePage([`${prefix}-0`, `${prefix}-1`], true);
      },
    });
    const store = useAppStore.getState();
    for (const id of ['old', 'new']) {
      await store.saveBookSource({ id, name: id, catalogUrl: `https://${id}.example/library.json`, authType: 'none', enabled: true });
      const firstPage = await store.loadBookSourceCatalog(id);
      expect(firstPage?.books).toHaveLength(2);
      expect(firstPage?.nextPageUrl).toContain('/next.json');
    }
    expect(pageCalls).toEqual([]);
    requestingMore = true;

    const oldMore = store.loadMoreBookSourceCatalog('old');
    const duplicate = store.loadMoreBookSourceCatalog('old');
    const refresh = store.loadBookSourceCatalog('old', { forceRefresh: true });
    store.selectBookSource('new');
    expect(await store.loadMoreBookSourceCatalog('new')).toMatchObject({ addedCount: 1, hasMore: false });
    expect(useAppStore.getState().bookSourceCatalogStatusById).toMatchObject({
      old: { loadingMore: true },
      new: { loadingMore: false },
    });
    expect(firstPageCalls).toEqual(['old.example', 'new.example']);

    oldPage.resolve(makePage(['old-page'], false));
    expect(await oldMore).toMatchObject({ addedCount: 1 });
    expect(await duplicate).toMatchObject({ addedCount: 1 });
    expect(pageCalls).toEqual(['old.example', 'new.example']);
    expect((await refresh)?.books[0]?.title).toBe('书目 refreshed-0');
    expect(useAppStore.getState().bookSourceCatalogs.old?.catalog.books[0]?.title).toBe('书目 refreshed-0');
    expect(useAppStore.getState().bookSourceLoadingMore).toBe(false);

    offline = true;
    const cached = await store.loadBookSourceCatalog('new', { forceRefresh: true });
    expect(cached?.books.map((book) => book.title)).toEqual(['书目 first-0', '书目 first-1', '书目 new-page']);
    expect(useAppStore.getState().bookSourceCatalogs.new?.fromCache).toBe(true);
  });

  it('1. 完整流转 saveBookSource -> testBookSourceConnection -> loadBookSourceCatalog（缓存与强刷）-> clearBookSourceTestResult -> deleteBookSource，且 Store 状态零明文 Token', async () => {
    const epubBytes = buildValidTestEpubBytes();
    const sha256 = await computeSha256Hex(epubBytes);
    const secretToken = 'lumitalk-v31-super-secret-bearer-token-998877';

    let catalogFetchCount = 0;
    let currentClockIso = '2026-12-18T09:00:00.000Z';

    const fetchImpl: BookSourceFetchLike = async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers.Authorization !== `Bearer ${secretToken}`) {
        return new Response('Unauthorized', { status: 401 });
      }
      if (url.endsWith('/catalog.json')) {
        catalogFetchCount += 1;
        const catalog = createSampleCatalog(epubBytes, sha256, {
          sourceName:
            catalogFetchCount >= 3
              ? '我的私有成长书库（已强刷）'
              : '我的私有成长书库',
          updatedAt:
            catalogFetchCount >= 3
              ? '2026-12-18T11:30:00.000Z'
              : '2026-12-18T09:00:00.000Z',
        });
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    setupStoreRuntime({
      bookSourceFetch: fetchImpl,
      clock: () => new Date(currentClockIso),
    });

    await useAppStore.getState().bootstrap('2026-12-18');
    expect(useAppStore.getState().bookSources).toEqual([]);
    expect(useAppStore.getState().activeBookSourceId).toBeNull();
    expect(useAppStore.getState().bookSourceCatalogs).toEqual({});
    expect(useAppStore.getState().bookSourceTestResult).toBeNull();
    expect(useAppStore.getState().bookDownloadProgress).toBeNull();

    // 类型重导出断言
    const authType: BookSourceAuthType = 'bearer';
    const saveInput: SaveBookSourceInput = {
      id: 'src-private-1',
      name: '私有 Cloudflare 书库',
      catalogUrl: 'https://books.example.com/catalog.json',
      authType,
      secret: secretToken,
      enabled: true,
    };

    // 1) 保存书源：自动设为 activeBookSourceId、弹出温和中文 Toast、Store 中绝无明文 Token
    const saved: BookSourceSummary | null = await useAppStore
      .getState()
      .saveBookSource(saveInput);
    expect(saved).not.toBeNull();
    const savedConfig: BookSourceConfig = saved!;
    expect(savedConfig.id).toBe('src-private-1');
    expect(saved!.hasSecret).toBe(true);
    expect(useAppStore.getState().bookSources).toHaveLength(1);
    expect(useAppStore.getState().activeBookSourceId).toBe('src-private-1');
    expect(useAppStore.getState().toast?.type).toBe('success');
    expect(useAppStore.getState().toast?.message).toContain('已保存');
    expect(serializeStoreDataState()).not.toContain(secretToken);

    // 2) 测试连通性：使用已保存隔离密钥（无需再传明文 secret）
    const testInput: TestBookSourceConnectionInput = {
      sourceId: 'src-private-1',
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'bearer',
    };
    const testRes: BookSourceTestResult = await useAppStore
      .getState()
      .testBookSourceConnection(testInput);
    expect(testRes.ok).toBe(true);
    expect(testRes.bookCount).toBe(1);
    expect(testRes.categoryCount).toBe(1);
    expect(useAppStore.getState().bookSourceTestResult).toEqual(testRes);
    expect(catalogFetchCount).toBe(1);

    // 3) 首次加载目录（走远端）并同步刷新 bookSources 的 lastSyncedAt / lastBookCount
    currentClockIso = '2026-12-18T10:00:00.000Z';
    const firstCatalog = await useAppStore
      .getState()
      .loadBookSourceCatalog('src-private-1');
    expect(firstCatalog).not.toBeNull();
    expect(firstCatalog!.books).toHaveLength(1);
    expect(catalogFetchCount).toBe(2);

    const firstEntry =
      useAppStore.getState().bookSourceCatalogs['src-private-1'];
    expect(firstEntry).toBeDefined();
    expect(firstEntry!.fromCache).toBe(false);
    expect(firstEntry!.fetchedAt).toBe('2026-12-18T10:00:00.000Z');
    const syncedSource = useAppStore
      .getState()
      .bookSources.find((s) => s.id === 'src-private-1');
    expect(syncedSource?.lastSyncedAt).toBe('2026-12-18T10:00:00.000Z');
    expect(syncedSource?.lastBookCount).toBe(1);

    // 4) 二次加载默认命中本地缓存（不增加网络请求）
    const cachedCatalog = await useAppStore
      .getState()
      .loadBookSourceCatalog();
    expect(cachedCatalog?.sourceName).toBe('我的私有成长书库');
    expect(catalogFetchCount).toBe(2);
    expect(
      useAppStore.getState().bookSourceCatalogs['src-private-1']?.fromCache
    ).toBe(true);

    // 5) 强刷（forceRefresh: true）重新拉取最新目录并更新时间戳
    currentClockIso = '2026-12-18T11:30:00.000Z';
    const refreshedCatalog = await useAppStore
      .getState()
      .loadBookSourceCatalog('src-private-1', { forceRefresh: true });
    expect(refreshedCatalog?.sourceName).toBe('我的私有成长书库（已强刷）');
    expect(catalogFetchCount).toBe(3);
    expect(
      useAppStore.getState().bookSourceCatalogs['src-private-1']?.fromCache
    ).toBe(false);
    expect(
      useAppStore.getState().bookSourceCatalogs['src-private-1']?.fetchedAt
    ).toBe('2026-12-18T11:30:00.000Z');

    // 6) 编辑字段时立即清空旧测试结果（延续 v2.9 反馈可信度标准）
    expect(useAppStore.getState().bookSourceTestResult).not.toBeNull();
    useAppStore.getState().clearBookSourceTestResult();
    expect(useAppStore.getState().bookSourceTestResult).toBeNull();

    // 新增第二个书源（不覆盖当前 activeBookSourceId），再删除第一个书源时应自动切换到第二个可用书源
    const secondSaved = await useAppStore.getState().saveBookSource({
      id: 'src-private-2',
      name: '备用书源',
      catalogUrl: 'https://backup.example.com/catalog.json',
      authType: 'none',
      enabled: true,
    });
    expect(secondSaved?.id).toBe('src-private-2');
    expect(useAppStore.getState().activeBookSourceId).toBe('src-private-1');

    // 7) 删除第一个书源：同步清除其内存目录缓存与测试态，并自动切换到剩余启用书源
    const deleted = await useAppStore
      .getState()
      .deleteBookSource('src-private-1');
    expect(deleted).toBe(true);
    expect(useAppStore.getState().bookSources).toHaveLength(1);
    expect(useAppStore.getState().activeBookSourceId).toBe('src-private-2');
    expect(
      useAppStore.getState().bookSourceCatalogs['src-private-1']
    ).toBeUndefined();
    expect(useAppStore.getState().bookSourceTestResult).toBeNull();

    // 失败保存（非法 URL）也不泄露任何明文 Token
    const failedSave = await useAppStore.getState().saveBookSource({
      name: '非法协议书源',
      catalogUrl: `file:///tmp/${secretToken}`,
      authType: 'bearer',
      secret: secretToken,
    });
    expect(failedSave).toBeNull();
    expect(useAppStore.getState().bookSourceError).toBeTruthy();
    expect(useAppStore.getState().bookSourceError).not.toContain(secretToken);
    expect(serializeStoreDataState()).not.toContain(secretToken);

    // selectBookSource 切换并清除 bookSourceError
    useAppStore.getState().selectBookSource('src-private-2');
    expect(useAppStore.getState().activeBookSourceId).toBe('src-private-2');
    expect(useAppStore.getState().bookSourceError).toBeNull();
  });

  it('2. downloadBookFromSource 下载合法 EPUB 并上报进度 -> 解析真实章节 -> previewDocumentImport & commitDocumentImport -> findImportedBookIdForCatalogBook 立即命中新 bookId', async () => {
    const epubBytes = buildValidTestEpubBytes({
      title: '深度共情与松弛表达实战',
      author: '晴语私藏书源作者',
    });
    const sha256 = await computeSha256Hex(epubBytes);
    const catalog = createSampleCatalog(epubBytes, sha256);
    const bookItem = catalog.books[0]!;

    const fetchImpl: BookSourceFetchLike = async (url) => {
      if (url === 'https://books.example.com/catalog.json') {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://books.example.com/books/001.epub') {
        return createChunkedStreamResponse(epubBytes, 4);
      }
      return new Response('Not Found', { status: 404 });
    };

    setupStoreRuntime({ bookSourceFetch: fetchImpl });
    await useAppStore.getState().bootstrap('2026-12-18');

    await useAppStore.getState().saveBookSource({
      id: 'src-epub',
      name: '晴语在线书库',
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'none',
    });
    await useAppStore.getState().loadBookSourceCatalog('src-epub');

    // 下载前尚未入架
    expect(
      useAppStore.getState().findImportedBookIdForCatalogBook(bookItem)
    ).toBeNull();

    // 监听下载进度状态变化
    const observedProgress: BookDownloadProgressState[] = [];
    const unsubscribe = useAppStore.subscribe((state, prevState) => {
      if (
        state.bookDownloadProgress &&
        state.bookDownloadProgress !== prevState.bookDownloadProgress
      ) {
        observedProgress.push({ ...state.bookDownloadProgress });
      }
    });

    const downloadRes = await useAppStore.getState().downloadBookFromSource({
      sourceId: 'src-epub',
      book: bookItem,
    });
    unsubscribe();

    expect(downloadRes).not.toBeNull();
    const previewDownload: DownloadBookForPreviewResult = downloadRes!;
    expect(previewDownload.fileName).toBe('001.epub');
    expect(previewDownload.sha256).toBe(sha256);
    expect(previewDownload.bookTitle).toBe('深度共情与松弛表达实战');
    expect(previewDownload.bookAuthor).toBe('晴语私藏书源作者');
    expect(previewDownload.dimension).toBe('empathy');
    expect(previewDownload.alreadyImportedBookId).toBeNull();

    // 进度已多次上报且最终在 finally 清零
    expect(observedProgress.length).toBeGreaterThanOrEqual(2);
    expect(observedProgress.some((p) => p.loadedBytes > 0)).toBe(true);
    expect(observedProgress[observedProgress.length - 1]!.loadedBytes).toBe(
      epubBytes.byteLength
    );
    expect(observedProgress[observedProgress.length - 1]!.ratio).toBe(1);
    expect(useAppStore.getState().bookDownloadProgress).toBeNull();

    // 与本地选文件一致的 parseDocument 真实章节解析结果
    expect(downloadRes!.parsed.format).toBe('epub');
    expect(downloadRes!.parsed.totalRealChapters).toBe(2);
    expect(downloadRes!.parsed.chapters).toHaveLength(2);
    expect(downloadRes!.parsed.chapters![0]!.chapterTitle).toContain(
      '先接住情绪再展开沟通'
    );
    expect(downloadRes!.parsed.chapters![1]!.chapterTitle).toContain(
      '用具体细节赞美建立松弛感'
    );

    // 喂给现有 previewDocumentImport 与 commitDocumentImport
    const preview = await useAppStore.getState().previewDocumentImport({
      fileName: downloadRes!.fileName,
      bytes: downloadRes!.bytes,
      bookTitle: downloadRes!.bookTitle,
      bookAuthor: downloadRes!.bookAuthor,
      bookCoverColor: bookItem.coverColor,
      dimension: downloadRes!.dimension,
      requiresLocalReview: downloadRes!.parsed.requiresLocalReview,
      warnings: downloadRes!.parsed.warnings,
      preferOffline: true,
      localOnly: true,
    });
    expect(preview.totalRealChapters).toBe(2);
    expect(preview.cards.length).toBe(2);

    const committed = await useAppStore.getState().commitDocumentImport({
      sourceGroupId: preview.sourceGroupId,
      bookId: `booksource:src-epub:${bookItem.id}`,
      bookTitle: preview.bookTitle,
      bookAuthor: preview.bookAuthor,
      bookCoverColor: preview.bookCoverColor,
      cards: preview.cards,
    });
    expect(committed.createdItems).toHaveLength(2);
    expect(committed.bookId).toBeTruthy();

    // 同步查重立即命中新入架的 bookId（即使切换筛选条件也能命中）
    await useAppStore.getState().setKnowledgeFilter({ dimension: 'charm' });
    const matchedBookId = useAppStore
      .getState()
      .findImportedBookIdForCatalogBook(bookItem);
    expect(matchedBookId).toBe(committed.bookId);
    expect(useAppStore.getState().getBookById(matchedBookId!)).not.toBeNull();
  });

  it('3. 透传 DRM/requiresLocalReview 解析风险告警，并在 importBackup 时保留书源非敏感配置同时清理陈旧测试态与下载进度', async () => {
    const drmEpubBytes = buildValidTestEpubBytes({
      title: '受保护测试书',
      author: '版权测试作者',
      includeDrmEncryptionXml: true,
    });
    const sha256 = await computeSha256Hex(drmEpubBytes);
    const catalog = createSampleCatalog(drmEpubBytes, sha256, {
      bookId: 'book-drm-001',
      title: '受保护测试书',
      author: '版权测试作者',
    });

    const fetchImpl: BookSourceFetchLike = async (url) => {
      if (url === 'https://books.example.com/catalog.json') {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://books.example.com/books/001.epub') {
        return createChunkedStreamResponse(drmEpubBytes, 2);
      }
      return new Response('Not Found', { status: 404 });
    };

    setupStoreRuntime({ bookSourceFetch: fetchImpl });
    await useAppStore.getState().bootstrap('2026-12-18');

    await useAppStore.getState().saveBookSource({
      id: 'src-keep',
      name: '保留书源',
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'none',
    });
    await useAppStore.getState().testBookSourceConnection({
      sourceId: 'src-keep',
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'none',
    });
    expect(useAppStore.getState().bookSourceTestResult?.ok).toBe(true);

    const drmRes = await useAppStore.getState().downloadBookFromSource({
      sourceId: 'src-keep',
      book: catalog.books[0]!,
      catalog,
    });
    expect(drmRes).not.toBeNull();
    expect(drmRes!.parsed.requiresLocalReview).toBe(true);
    expect(drmRes!.parsed.warnings.length).toBeGreaterThan(0);

    // 导出备份并模拟存在陈旧测试态与进行中的下载进度
    const backup = await useAppStore.getState().exportBackup();
    useAppStore.setState({
      bookSourceTestResult: {
        ok: true,
        sourceId: 'src-keep',
        latencyMs: 12,
        message: '旧测试结果',
      },
      bookDownloadProgress: {
        sourceId: 'src-keep',
        bookId: 'book-drm-001',
        title: '受保护测试书',
        loadedBytes: 128,
        totalBytes: 512,
        ratio: 0.25,
      },
    });

    const importRes = await useAppStore.getState().importBackup(backup.json);
    expect(importRes.ok).toBe(true);

    // 备份恢复后：非敏感书源配置保留，陈旧测试态与下载进度被清理
    const afterRestore = useAppStore.getState();
    expect(afterRestore.bookSources).toHaveLength(1);
    expect(afterRestore.bookSources[0]!.id).toBe('src-keep');
    expect(afterRestore.activeBookSourceId).toBe('src-keep');
    expect(afterRestore.bookSourceTestResult).toBeNull();
    expect(afterRestore.bookDownloadProgress).toBeNull();
  });
});
