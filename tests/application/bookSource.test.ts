import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  createBookSourceUseCases,
  findAlreadyImportedBookId,
  findBookImportStatus,
} from '../../src/application';
import { createAppRuntime } from '../../src/bootstrap';
import {
  BookSourceBookItemSchema,
  BookSourceCatalogSchema,
  BookSourceConfigSchema,
} from '../../src/domain/schemas';
import type { BookSourceCatalog, KnowledgeItem } from '../../src/domain/types';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import {
  BOOK_SOURCE_MAX_BOOK_BYTES,
  buildBookSourceCatalogScopeFingerprint,
  buildBookSourceSecretId,
  computeSha256Hex,
  computeSha256HexSync,
  downloadBookBytes,
  encodeUtf8ToBase64,
  fetchCatalog,
  isSameBookSourceOrigin,
  LocalBookSourceStore,
  resolveBookDownloadUrl,
  type BookSourceFetchLike,
} from '../../src/infrastructure/bookSource';
import { MANHUAZHIJIA_CATALOG_URL } from '../../src/infrastructure/bookSource/manhuazhijiaComicSource';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
  type KeyValueStorage,
} from '../../src/infrastructure/storage/secretStore';

// ---------------------------------------------------------------------------
// 测试辅助：纯 TS 构造合法 EPUB（ZIP + container.xml + content.opf + xhtml）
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

function buildValidTestEpubBytes(): Uint8Array {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>高情商表达实践指南</dc:title>
    <dc:creator>晴语私藏书源作者</dc:creator>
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
        <li><a href="Text/ch1.xhtml">第一章 先接住情绪再谈方案</a></li>
        <li><a href="Text/ch2.xhtml">第二章 用具体细节赞美建立松弛感</a></li>
      </ol>
    </nav>
  </body>
</html>`;

  const ch1Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章 先接住情绪再谈方案</title></head>
  <body>
    <h1>第一章 先接住情绪再谈方案</h1>
    <p>当对方分享压力和委屈时，直接给建议容易让对方感到被否定。先用简短语言复述对方的处境与情绪，能迅速降低防备心理，让对话回到并肩解决问题的频道。</p>
    <p>实用句式：听起来你这周确实扛了不少事，换作是我也会觉得很消耗，你现在最想先喘口气还是先理一理头绪？</p>
  </body>
</html>`;

  const ch2Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第二章 用具体细节赞美建立松弛感</title></head>
  <body>
    <h1>第二章 用具体细节赞美建立松弛感</h1>
    <p>泛泛夸赞往往显得客套，而捕捉一个真实、具体的细节并说出它带来的正面影响，会让对方感到自己真的被看见，从而自然拉近彼此距离。</p>
    <p>例如比起你真细心，不如说你刚刚特意把空调调高两度还递来温水，让我一下轻松了很多。</p>
  </body>
</html>`;

  return buildZipBytes([
    { name: 'mimetype', content: 'application/epub+zip', compress: false },
    { name: 'META-INF/container.xml', content: containerXml, compress: true },
    { name: 'OEBPS/content.opf', content: contentOpf, compress: true },
    { name: 'OEBPS/nav.xhtml', content: navXhtml, compress: true },
    { name: 'OEBPS/Text/ch1.xhtml', content: ch1Xhtml, compress: true },
    { name: 'OEBPS/Text/ch2.xhtml', content: ch2Xhtml, compress: true },
  ]);
}

function createInspectableStorage(): {
  storage: KeyValueStorage;
  dumpRawMap: () => Record<string, string>;
} {
  const map = new Map<string, string>();
  return {
    storage: {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        map.set(k, v);
      },
      removeItem: (k) => {
        map.delete(k);
      },
    },
    dumpRawMap: () => Object.fromEntries(map.entries()),
  };
}

function createSampleCatalog(epubBytes: Uint8Array, sha256: string): BookSourceCatalog {
  return {
    schemaVersion: 1,
    sourceName: '我的私人成长书库',
    updatedAt: '2026-12-18T00:00:00.000Z',
    basePath: './books/',
    categories: [
      { id: 'cat-empathy', label: '共情情商', dimension: 'empathy' },
      { id: 'cat-charm', label: '魅力互动', dimension: 'charm' },
    ],
    books: [
      {
        id: 'book-src-001',
        code: '001',
        title: '高情商表达实践指南',
        author: '晴语私藏书源作者',
        year: 2026,
        categoryId: 'cat-empathy',
        dimension: 'empathy',
        format: 'epub',
        path: '001.epub',
        sizeBytes: epubBytes.byteLength,
        chapterCount: 2,
        sha256,
        parseStatus: 'ok',
        description: '从倾听共情到松弛感表达的实战笔记。',
        coverColor: '#3B82F6',
      },
    ],
  };
}

function createStreamResponse(
  chunks: Uint8Array[],
  headers: Record<string, string> = {},
  status = 200
): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  return new Response(stream, { status, headers });
}

// ---------------------------------------------------------------------------
// 测试套件
// ---------------------------------------------------------------------------

describe('v3.1 private book source protocol core', () => {
  it('1) enforces strict BookSourceConfigSchema, isolates tokens in SecretStore, and redacts secrets in errors', async () => {
    const validBase = {
      id: 'src-1',
      name: '私有 Cloudflare 书库',
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'bearer' as const,
      enabled: true,
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
    };

    expect(BookSourceConfigSchema.safeParse(validBase).success).toBe(true);

    // 严格拒绝任何包含 token / password / apiKey / secret 的对象
    for (const badField of ['token', 'password', 'apiKey', 'secret'] as const) {
      const res = BookSourceConfigSchema.safeParse({
        ...validBase,
        [badField]: 'SUPER_SECRET_VALUE_999',
      });
      expect(res.success).toBe(false);
    }

    // 仅允许 http:// 或 https://
    expect(
      BookSourceConfigSchema.safeParse({
        ...validBase,
        catalogUrl: 'file:///etc/passwd',
      }).success
    ).toBe(false);
    expect(
      BookSourceConfigSchema.safeParse({
        ...validBase,
        catalogUrl: 'ftp://books.example.com/catalog.json',
      }).success
    ).toBe(false);

    // saveBookSource 仅把非敏感配置写入 BookSourceStore，Token 隔离在 SecretStore
    const { storage, dumpRawMap } = createInspectableStorage();
    const store = new LocalBookSourceStore({ storage });
    const secretStore = new MemorySecretStore();
    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    await repository.initialize();

    const secretToken = 'lumitalk-ultra-secret-token-xyz-987654';
    const leakingFetch: BookSourceFetchLike = async () => {
      throw new Error(
        `Network failure with Authorization: Bearer ${secretToken} and raw ${secretToken}`
      );
    };

    const useCases = createBookSourceUseCases({
      store,
      secretStore,
      repository,
      fetchImpl: leakingFetch,
      clock: () => new Date('2026-12-18T08:00:00.000Z'),
    });

    const saved = await useCases.saveBookSource({
      id: 'src-private',
      name: '私有书源',
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'bearer',
      secret: secretToken,
    });

    expect(saved.hasSecret).toBe(true);
    expect(await secretStore.getApiKey(buildBookSourceSecretId('src-private'))).toBe(
      secretToken
    );

    // 检查底层 KV 存储中绝对不含明文 Token
    const dumped = JSON.stringify(dumpRawMap());
    expect(dumped).not.toContain(secretToken);
    expect(dumped).not.toContain('"token"');
    expect(dumped).not.toContain('"password"');

    // 直接向 store 注入带 token 的脏对象也必须被拦截
    await expect(
      store.saveSource({
        ...validBase,
        token: secretToken,
      } as unknown as Parameters<typeof store.saveSource>[0])
    ).rejects.toThrow();

    // 异常报错必须脱敏，绝不泄漏明文 Token
    const testResult = await useCases.testBookSourceConnection({
      sourceId: 'src-private',
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'bearer',
    });
    expect(testResult.ok).toBe(false);
    expect(testResult.message).not.toContain(secretToken);
    expect(testResult.message).toContain('[REDACTED]');

    // 删除书源同时清除 SecretStore 密钥与本地目录缓存
    await useCases.deleteBookSource('src-private');
    expect(await store.getSource('src-private')).toBeNull();
    expect(await secretStore.hasApiKey(buildBookSourceSecretId('src-private'))).toBe(
      false
    );
  });

  it('2) builds Bearer & Basic auth headers properly and returns clear Chinese error on 401/403', async () => {
    const epubBytes = buildValidTestEpubBytes();
    const sha = await computeSha256Hex(epubBytes);
    const catalog = createSampleCatalog(epubBytes, sha);

    const capturedHeaders: Array<Record<string, string>> = [];
    const fetchImpl: BookSourceFetchLike = async (_url, init) => {
      const headersObj = (init?.headers ?? {}) as Record<string, string>;
      capturedHeaders.push({ ...headersObj });

      if (headersObj.Authorization === 'Bearer good-bearer-token') {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      const expectedBasic = `Basic ${encodeUtf8ToBase64('晴语读者:pass#123')}`;
      if (headersObj.Authorization === expectedBasic) {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }

      return new Response('Unauthorized', { status: 401 });
    };

    // Bearer 成功
    const bearerRes = await fetchCatalog({
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'bearer',
      secret: 'good-bearer-token',
      fetchImpl,
    });
    expect(bearerRes.catalog.sourceName).toBe(catalog.sourceName);
    expect(capturedHeaders[0]?.Authorization).toBe('Bearer good-bearer-token');

    // Basic 成功（含中文用户名，验证纯 JS UTF-8 Base64 与 Node Buffer 一致）
    expect(encodeUtf8ToBase64('晴语读者:pass#123')).toBe(
      Buffer.from('晴语读者:pass#123', 'utf8').toString('base64')
    );
    const basicRes = await fetchCatalog({
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'basic',
      username: '晴语读者',
      secret: 'pass#123',
      fetchImpl,
    });
    expect(basicRes.catalog.books).toHaveLength(1);

    // 401 返回清晰中文鉴权提示且不泄漏错误 Token
    await expect(
      fetchCatalog({
        catalogUrl: 'https://books.example.com/catalog.json',
        authType: 'bearer',
        secret: 'wrong-secret-token',
        fetchImpl,
      })
    ).rejects.toThrow('鉴权失败：请检查书源访问 Token 或账号密码');
  });

  it('describes an anonymous catalog denial without asking for a saved credential', async () => {
    await expect(fetchCatalog({
      catalogUrl: 'https://api.mangadex.org/manga?limit=10',
      authType: 'none',
      fetchImpl: async () => new Response(null, { status: 403 }),
    })).rejects.toThrow('来源拒绝免登录访问（HTTP 403）');
  });

  it('3) blocks >200MB downloads, invalid non-ZIP EPUB bytes, SHA-256 tampering, and ../ path traversal', async () => {
    // 3.1 路径穿越与非法协议拦截
    expect(() =>
      resolveBookDownloadUrl(
        'https://books.example.com/catalog.json',
        './books/',
        '../secret.epub'
      )
    ).toThrow(/路径穿越|\.\./);

    expect(() =>
      resolveBookDownloadUrl(
        'https://books.example.com/catalog.json',
        './books/',
        '%2e%2e/secret.epub'
      )
    ).toThrow(/路径穿越|\.\./);

    expect(() =>
      resolveBookDownloadUrl(
        'https://books.example.com/catalog.json',
        './books/',
        'file:///etc/passwd'
      )
    ).toThrow(/相对路径|协议/);

    expect(
      BookSourceBookItemSchema.safeParse({
        id: 'bad-1',
        code: '999',
        title: '恶意路径',
        author: 'test',
        categoryId: 'cat-1',
        dimension: 'cognition',
        format: 'epub',
        path: '../secret',
        sizeBytes: 1024,
      }).success
    ).toBe(false);

    // 合法多部署形态 URL 拼接验证（Cloudflare Worker / Hugging Face / Localhost）
    expect(
      resolveBookDownloadUrl(
        'https://books.example.com/catalog.json',
        './books/',
        '001.epub'
      )
    ).toBe('https://books.example.com/books/001.epub');

    expect(
      resolveBookDownloadUrl(
        'https://huggingface.co/datasets/user/repo/resolve/main/catalog.json',
        './books/',
        '001.epub'
      )
    ).toBe('https://huggingface.co/datasets/user/repo/resolve/main/books/001.epub');

    expect(
      resolveBookDownloadUrl(
        'http://127.0.0.1:8788/catalog.json',
        './books/',
        'sub/001.epub'
      )
    ).toBe('http://127.0.0.1:8788/books/sub/001.epub');

    // 3.2 超过 200 MB 拦截（Content-Length 与流式分片双重验证），同时放行 80 MB 大型插图轻小说预检
    expect(BOOK_SOURCE_MAX_BOOK_BYTES).toBe(200 * 1024 * 1024);

    const largeAllowedBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
    const largeAllowedFetch: BookSourceFetchLike = async () =>
      new Response(largeAllowedBytes, {
        status: 200,
        headers: {
          'content-length': String(largeAllowedBytes.byteLength),
        },
      });
    const allowedResult = await downloadBookBytes({
      url: 'https://books.example.com/books/light-novel-80mb.epub',
      format: 'epub',
      expectedSizeBytes: 80 * 1024 * 1024,
      authType: 'none',
      fetchImpl: largeAllowedFetch,
    });
    expect(allowedResult.bytes.byteLength).toBe(largeAllowedBytes.byteLength);

    const oversizedHeaderFetch: BookSourceFetchLike = async () =>
      new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
        status: 200,
        headers: {
          'content-length': String(BOOK_SOURCE_MAX_BOOK_BYTES + 1),
        },
      });

    await expect(
      downloadBookBytes({
        url: 'https://books.example.com/books/huge.epub',
        format: 'epub',
        authType: 'none',
        fetchImpl: oversizedHeaderFetch,
      })
    ).rejects.toThrow(/超出上限/);

    // 流式分片超限拦截（无 Content-Length 头）
    const chunk1 = new Uint8Array(600);
    const chunk2 = new Uint8Array(600);
    const streamingOverLimitFetch: BookSourceFetchLike = async () =>
      createStreamResponse([chunk1, chunk2]);

    await expect(
      downloadBookBytes({
        url: 'https://books.example.com/books/stream-big.epub',
        format: 'epub',
        authType: 'none',
        maxBytes: 1024,
        fetchImpl: streamingOverLimitFetch,
      })
    ).rejects.toThrow(/超出上限/);

    // 3.3 非法非 ZIP（无 PK 魔数）EPUB 字节拦截
    const fakeHtmlEpubFetch: BookSourceFetchLike = async () =>
      new Response('<html><body>Cloudflare Access Blocked</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });

    await expect(
      downloadBookBytes({
        url: 'https://books.example.com/books/fake.epub',
        format: 'epub',
        authType: 'none',
        fetchImpl: fakeHtmlEpubFetch,
      })
    ).rejects.toThrow(/PK/);

    // 3.4 非法 PDF 魔数拦截
    const fakePdfFetch: BookSourceFetchLike = async () =>
      new Response('NOT_A_PDF_FILE_CONTENT', { status: 200 });

    await expect(
      downloadBookBytes({
        url: 'https://books.example.com/books/fake.pdf',
        format: 'pdf',
        authType: 'none',
        fetchImpl: fakePdfFetch,
      })
    ).rejects.toThrow(/%PDF-/);

    // 3.5 SHA-256 篡改拦截 + 纯 TS SHA-256 标准向量核验
    expect(computeSha256HexSync(new Uint8Array())).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
    expect(computeSha256HexSync(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );

    const validEpub = buildValidTestEpubBytes();
    const realSha = await computeSha256Hex(validEpub);
    expect(computeSha256HexSync(validEpub)).toBe(realSha);

    const tamperedSha = '0'.repeat(64);
    await expect(
      downloadBookBytes({
        url: 'https://books.example.com/books/001.epub',
        format: 'epub',
        expectedSha256: tamperedSha,
        authType: 'none',
        fetchImpl: async () =>
          new Response(validEpub.slice(), { status: 200 }),
      })
    ).rejects.toThrow(/SHA-256/);
  });

  it('joins a complete Wol EPUB and rejects ranges from a changed file', async () => {
    const chunkSize = 2 * 1024 * 1024;
    const bytes = new Uint8Array(chunkSize + 5);
    bytes.set([0x50, 0x4b, 0x03, 0x04]);
    bytes.set([2, 4, 6, 8, 10], chunkSize);
    const ranges: string[] = [];
    const progress: number[] = [];
    let lastEtag = '"volume-1"';
    const fetchImpl: BookSourceFetchLike = async (_url, init) => {
      const range = new Headers(init?.headers).get('range')!;
      ranges.push(range);
      const start = range === `bytes=0-${chunkSize - 1}` ? 0 : chunkSize;
      const end = start === 0 ? chunkSize - 1 : bytes.length - 1;
      return new Response(bytes.slice(start, end + 1), {
        status: 206,
        headers: {
          'content-type': 'application/epub+zip',
          'content-range': `bytes ${start}-${end}/${bytes.length}`,
          etag: start === 0 ? '"volume-1"' : lastEtag,
        },
      });
    };
    const params = {
      url: 'https://opds.wol.moe/zh_CN/epub/2614.epub',
      format: 'epub' as const,
      authType: 'none' as const,
      expectedSha256: await computeSha256Hex(bytes),
      fetchImpl,
    };

    const result = await downloadBookBytes({ ...params, onProgress: ({ ratio }) => progress.push(ratio!) });
    expect(ranges).toEqual([`bytes=0-${chunkSize - 1}`, `bytes=${chunkSize}-${bytes.length - 1}`]);
    expect(result.bytes.length).toBe(bytes.length);
    expect(result.bytes.subarray(chunkSize)).toEqual(bytes.subarray(chunkSize));
    expect(progress.at(-1)).toBe(1);

    lastEtag = '"volume-2"';
    await expect(downloadBookBytes(params)).rejects.toThrow('文件版本已变更');
  });

  it('reports an EPUB still being generated and allows a later download', async () => {
    let requests = 0;
    const fetchImpl: BookSourceFetchLike = async () => {
      requests += 1;
      return requests === 1
        ? new Response('Generating', { status: 202 })
        : new Response(new Uint8Array(buildValidTestEpubBytes()), { status: 200 });
    };
    const params = {
      url: 'https://books.example.com/books/generating.epub',
      format: 'epub' as const,
      authType: 'none' as const,
      fetchImpl,
    };
    await expect(downloadBookBytes(params)).rejects.toThrow('书籍文件正在由书源生成，请稍后再试。');
    const downloaded = await downloadBookBytes(params);
    expect(downloaded.bytes.byteLength).toBeGreaterThan(0);
    expect(requests).toBe(2);
  });

  it('4) serves cached catalog offline and falls back to stale cache with Chinese warning when refresh fails', async () => {
    const epubBytes = buildValidTestEpubBytes();
    const sha = await computeSha256Hex(epubBytes);
    const catalog = createSampleCatalog(epubBytes, sha);

    let online = true;
    const fetchSpy = vi.fn<BookSourceFetchLike>(async () => {
      if (!online) {
        throw new Error('Failed to fetch: offline');
      }
      return new Response(JSON.stringify(catalog), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const store = new LocalBookSourceStore({
      storage: createMemoryKeyValueStorage(),
    });
    const secretStore = new MemorySecretStore();
    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    await repository.initialize();

    const useCases = createBookSourceUseCases({
      store,
      secretStore,
      repository,
      fetchImpl: fetchSpy,
      clock: () => new Date('2026-12-18T10:00:00.000Z'),
    });

    await useCases.saveBookSource({
      id: 'src-offline-test',
      name: '离线缓存测试源',
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'none',
    });

    // 首次加载走网络并落盘缓存 + 更新 lastSyncedAt/lastBookCount
    const first = await useCases.loadCatalog('src-offline-test');
    expect(first.fromCache).toBe(false);
    expect(first.warning).toBeUndefined();
    expect(first.catalog.books).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const updatedSource = await store.getSource('src-offline-test');
    expect(updatedSource?.lastSyncedAt).toBe('2026-12-18T10:00:00.000Z');
    expect(updatedSource?.lastBookCount).toBe(1);

    // 默认再次加载优先命中本地缓存，不发网络请求
    const second = await useCases.loadCatalog('src-offline-test');
    expect(second.fromCache).toBe(true);
    expect(second.warning).toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // 断网强制刷新时回退旧缓存并附带中文告警
    online = false;
    const fallback = await useCases.loadCatalog('src-offline-test', {
      forceRefresh: true,
    });
    expect(fallback.fromCache).toBe(true);
    expect(fallback.catalog.sourceName).toBe(catalog.sourceName);
    expect(fallback.warning).toBeDefined();
    expect(fallback.warning).toContain('离线缓存');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('refreshes the saved bundled comic catalog to its browsable source directory', async () => {
    const store = new LocalBookSourceStore({ storage: createMemoryKeyValueStorage() });
    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    await repository.initialize();
    const fetchImpl = vi.fn<BookSourceFetchLike>(async () => new Response(`
      <a class="comics-card" href="/comic/yirenzhixia"><p class="title">一人之下</p></a>
      <a class="comics-card" href="/comic/new-series"><p class="title">新连载</p></a>
      <a class="page-btn" href="/category?region=%E5%9B%BD%E6%BC%AB&amp;page=2">下一页</a>
    `, { headers: { 'Content-Type': 'text/html' } }));
    const useCases = createBookSourceUseCases({ store, repository, secretStore: new MemorySecretStore(), fetchImpl });
    const source = await useCases.saveBookSource({
      id: 'manhuazhijia-saved', name: '漫画之家 国漫精选', catalogUrl: MANHUAZHIJIA_CATALOG_URL,
      authType: 'none', mediaKind: 'comic', enabled: true,
    });
    await store.saveCachedCatalog({
      sourceId: source.id,
      catalog: {
        schemaVersion: 1, protocol: 'manhuazhijia_html', sourceName: '漫画之家 · 国漫精选',
        updatedAt: '2026-01-01T00:00:00Z', basePath: './', totalResults: 1,
        categories: [], books: [],
      },
      fetchedAt: '2026-01-01T00:00:00Z',
      scopeFingerprint: buildBookSourceCatalogScopeFingerprint(source),
    });

    const refreshed = await useCases.loadCatalog(source.id);
    expect(refreshed.fromCache).toBe(false);
    expect(refreshed.catalog.sourceName).toBe('漫画之家');
    expect(refreshed.catalog.books.map(({ id }) => id)).toEqual(['manhuazhijia-yirenzhixia', 'manhuazhijia-new-series']);
    expect(refreshed.catalog.nextPageUrl).toContain('page=2');
    expect((await useCases.loadCatalog(source.id)).fromCache).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('previews Wikisource EPUB prose after skipping its generated cover and chapter navigation', async () => {
    const title = '文库例书';
    const body = '古人行於山道，見道路崎嶇，遂選擇清晨出發。';
    const cover = '<h1>文库例书</h1><p>以2026年12月21日从维基文库导出</p>';
    const editionAbout = '<h1>关于</h1><p>About this digital edition</p>';
    const chapter = '<p>目錄</p><p>文库例书</p><p>全書始</p><p>第一回</p><p>下一回▶</p>';
    const editions = [
      [{ name: title, text: cover }, { name: title, text: '<p>这是一段书目导航。</p>' },
        { name: '第一回', text: `${chapter}<p>${body}</p>` }, { name: '关于', text: editionAbout }],
      [{ name: title, text: cover }, { name: title, text: `<p>${body}</p>` }, { name: '关于', text: editionAbout }],
    ];
    const storage = createMemoryKeyValueStorage();
    const store = new LocalBookSourceStore({ storage });
    const repository = new SqliteRepository(createNodeSqliteDriver(new DatabaseSync(':memory:')));
    await repository.initialize();
    try {
      for (const sections of editions) {
        const manifest = sections.map((_, i) =>
          `<item id="file${i}" href="${i}.xhtml" media-type="application/xhtml+xml" />`).join('');
        const spine = sections.map((_, i) => `<itemref idref="file${i}" />`).join('');
        const bytes = buildZipBytes([
          { name: 'mimetype', content: 'application/epub+zip' },
          { name: 'META-INF/container.xml', content: '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>' },
          { name: 'book.opf', content: `<package><manifest>${manifest}</manifest><spine>${spine}</spine></package>` },
          ...sections.map((section, i) => ({ name: `${i}.xhtml`,
            content: `<html><head><title>${section.name}</title></head><body>${section.text}</body></html>` })),
        ]);
        const source = createBookSourceUseCases({ store, repository, secretStore: new MemorySecretStore(),
          fetchImpl: async () => createStreamResponse([bytes], { 'content-type': 'application/epub+zip' }) });
        const saved = await source.saveBookSource({ name: '文库小说', catalogUrl: 'https://books.example.com/catalog.json', authType: 'none' });
        const catalog = createSampleCatalog(bytes, await computeSha256Hex(bytes));
        const preview = await source.previewRemoteBook({ sourceId: saved.id, catalog, book: catalog.books[0]! });
        expect(preview.text).toBe(body);
      }
    } finally {
      await repository.close();
    }
  });

  it('5) completes end-to-end flow via AppRuntime: fetch catalog -> download EPUB -> previewDocumentImport & commitDocumentImport -> deduplicate on second check', async () => {
    const epubBytes = buildValidTestEpubBytes();
    const sha = await computeSha256Hex(epubBytes);
    const catalog = createSampleCatalog(epubBytes, sha);

    expect(BookSourceCatalogSchema.safeParse(catalog).success).toBe(true);

    const token = 'e2e-private-token-2026';
    const fetchImpl: BookSourceFetchLike = async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers.Authorization !== `Bearer ${token}`) {
        return new Response('Unauthorized', { status: 401 });
      }
      if (url === 'https://books.example.com/catalog.json') {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://books.example.com/books/001.epub') {
        const mid = Math.floor(epubBytes.byteLength / 2);
        return createStreamResponse(
          [epubBytes.slice(0, mid), epubBytes.slice(mid)],
          {
            'content-type': 'application/epub+zip',
            'content-length': String(epubBytes.byteLength),
          }
        );
      }
      return new Response('Not Found', { status: 404 });
    };

    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    const secretStore = new MemorySecretStore();
    const sharedStorage = createMemoryKeyValueStorage();
    const endpointConfigStore = new LocalEndpointConfigStore({
      storage: sharedStorage,
    });
    const bookSourceStore = new LocalBookSourceStore({
      storage: sharedStorage,
    });

    const runtime = createAppRuntime({
      platform: 'ios',
      repository,
      secretStore,
      endpointConfigStore,
      bookSourceStore,
      bookSourceFetch: fetchImpl,
      offlineCoach: new LocalOfflineCoach(),
      audioBridge: null,
      clock: () => new Date('2026-12-18T12:00:00.000Z'),
    });
    await runtime.initialize();

    try {
      // 1. 保存私有书源并测试连通性
      const savedSource = await runtime.services.bookSource.saveBookSource({
        id: 'src-e2e',
        name: '晴语私人书库',
        catalogUrl: 'https://books.example.com/catalog.json',
        authType: 'bearer',
        secret: token,
      });
      expect(savedSource.hasSecret).toBe(true);

      const list = await runtime.services.bookSource.listBookSources();
      expect(list).toHaveLength(1);
      expect(list[0]?.hasSecret).toBe(true);

      const conn = await runtime.services.bookSource.testBookSourceConnection({
        sourceId: 'src-e2e',
        catalogUrl: 'https://books.example.com/catalog.json',
        authType: 'bearer',
      });
      expect(conn.ok).toBe(true);
      expect(conn.bookCount).toBe(1);
      expect(conn.categoryCount).toBe(2);

      // 2. 拉取 catalog.json
      const loaded = await runtime.services.bookSource.loadCatalog('src-e2e');
      expect(loaded.fromCache).toBe(false);
      const targetBook = loaded.catalog.books[0]!;

      // 3. 首次下载合法 EPUB 并检查进度回调与尚未入架
      const progressEvents: number[] = [];
      const firstDownload =
        await runtime.services.bookSource.downloadBookForPreview({
          sourceId: 'src-e2e',
          book: targetBook,
          catalog: loaded.catalog,
          onProgress: (p) => {
            progressEvents.push(p.loadedBytes);
          },
        });

      expect(firstDownload.fileName).toBe('001.epub');
      expect(firstDownload.sha256).toBe(sha);
      expect(firstDownload.bytes.byteLength).toBe(epubBytes.byteLength);
      expect(firstDownload.bookTitle).toBe('高情商表达实践指南');
      expect(firstDownload.bookAuthor).toBe('晴语私藏书源作者');
      expect(firstDownload.dimension).toBe('empathy');
      expect(firstDownload.alreadyImportedBookId).toBeNull();
      expect(progressEvents.length).toBeGreaterThanOrEqual(2);
      expect(progressEvents[progressEvents.length - 1]).toBe(
        epubBytes.byteLength
      );

      // 4. 喂入 knowledgeUseCases.previewDocumentImport & commitDocumentImport 建书
      const preview = await runtime.services.knowledge.previewDocumentImport({
        fileName: firstDownload.fileName,
        bytes: firstDownload.bytes,
        bookTitle: firstDownload.bookTitle,
        bookAuthor: firstDownload.bookAuthor,
        dimension: firstDownload.dimension,
        preferOffline: true,
      });
      expect(preview.bookTitle).toBe('高情商表达实践指南');
      expect(preview.cards.length).toBeGreaterThanOrEqual(2);

      const canonicalBookId = `booksource:src-e2e:${targetBook.id}`;
      const committed = await runtime.services.knowledge.commitDocumentImport({
        cards: preview.cards,
        sourceGroupId: preview.sourceGroupId,
        bookId: canonicalBookId,
        bookTitle: preview.bookTitle,
        bookAuthor: preview.bookAuthor,
        bookCoverColor: preview.bookCoverColor,
      });
      expect(committed.createdItems.length).toBeGreaterThanOrEqual(2);
      expect(committed.createdItems[0]?.bookId).toBe(canonicalBookId);

      // 5. 二次下载检查返回 alreadyImportedBookId 去重
      const secondDownload =
        await runtime.services.bookSource.downloadBookForPreview({
          sourceId: 'src-e2e',
          book: targetBook,
          catalog: loaded.catalog,
        });
      expect(secondDownload.alreadyImportedBookId).toBe(canonicalBookId);
    } finally {
      await runtime.dispose();
    }
  });

  it('6. 支持按本地环境变量注入默认自用书源（自动补全 /catalog.json，且尊重用户删除不反复重生）', async () => {
    const storage = createMemoryKeyValueStorage();
    const store = new LocalBookSourceStore({ storage });
    const secretStore = new MemorySecretStore();
    const db = new DatabaseSync(':memory:');
    const repo = new SqliteRepository(createNodeSqliteDriver(db));
    await repo.initialize();

    try {
      const uc1 = createBookSourceUseCases({
        store,
        secretStore,
        repository: repo,
        defaultBookSource: {
          name: '我的私有书库',
          catalogUrl: 'https://pub-example.r2.dev',
        },
      });

      const initial = await uc1.listBookSources();
      expect(initial).toHaveLength(1);
      expect(initial[0]?.name).toBe('我的私有书库');
      expect(initial[0]?.catalogUrl).toBe(
        'https://pub-example.r2.dev/catalog.json'
      );
      expect(initial[0]?.authType).toBe('none');
      expect(initial[0]?.enabled).toBe(true);

      // 用户手动删除后，重建用例或重新冷启动绝不应再次自动塞回
      await uc1.deleteBookSource(initial[0]!.id);
      const uc2 = createBookSourceUseCases({
        store,
        secretStore,
        repository: repo,
        defaultBookSource: {
          name: '我的私有书库',
          catalogUrl: 'https://pub-example.r2.dev',
        },
      });
      const afterDelete = await uc2.listBookSources();
      expect(afterDelete).toHaveLength(0);
    } finally {
      await repo.close();
    }
  });
});

// ---------------------------------------------------------------------------
// v4.0 Wave 1 安全与书源回归测试套件
// ---------------------------------------------------------------------------

describe('v4.0 security & book source regressions', () => {
  function makeKnowledgeRecord(
    overrides: Partial<KnowledgeItem> = {}
  ): KnowledgeItem {
    return {
      id: 'kb-test-1',
      title: '测试章节',
      dimension: 'empathy',
      source: 'builtin',
      sourceLabel: '内置精读',
      summary: '摘要',
      coreMechanism: '机制',
      commonPitfall: '误区',
      mantra: '口诀',
      exampleDialogue: '示例对话',
      userNote: '',
      mastery: 'new',
      nextReviewAt: null,
      reviewCount: 0,
      bookmarked: false,
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
      ...overrides,
    };
  }

  it('7) builtin curated books with same title (e.g. 《非暴力沟通》/《掌控谈话》) never block downloading real books', async () => {
    const builtinItems: KnowledgeItem[] = [
      makeKnowledgeRecord({
        id: 'kb-builtin-nvc-1',
        source: 'builtin',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        bookAuthor: '晴语原创精读',
      }),
      makeKnowledgeRecord({
        id: 'kb-builtin-split-1',
        source: 'builtin',
        bookId: 'book-never-split',
        bookTitle: '掌控谈话',
        bookAuthor: '晴语原创精读',
      }),
    ];

    const catalogNvcBook = {
      id: '144',
      code: '144',
      title: '非暴力沟通',
      author: '马歇尔·卢森堡',
      categoryId: 'cat-empathy',
      dimension: 'empathy' as const,
      format: 'epub' as const,
      path: '144.epub',
      sizeBytes: 512_000,
      sha256: 'a'.repeat(64),
    };

    const catalogSplitBook = {
      id: '130',
      code: '130',
      title: '掌控谈话',
      author: '克里斯·沃斯',
      categoryId: 'cat-empathy',
      dimension: 'empathy' as const,
      format: 'epub' as const,
      path: '130.epub',
      sizeBytes: 420_000,
      sha256: 'b'.repeat(64),
    };

    // 1. 仅存在同名内置精读时：importedBookId 必须为 null（绝不挡住原书下载），matchedBuiltinBookId 返回内置精读 ID
    const nvcStatusBefore = findBookImportStatus(
      builtinItems,
      catalogNvcBook,
      'src-main'
    );
    expect(nvcStatusBefore).toEqual({
      importedBookId: null,
      matchedPersonalBookId: null,
      matchedBuiltinBookId: 'book-nvc',
    });
    expect(
      findAlreadyImportedBookId(builtinItems, catalogNvcBook, 'src-main')
    ).toBeNull();

    const splitStatusBefore = findBookImportStatus(
      builtinItems,
      catalogSplitBook,
      'src-main'
    );
    expect(splitStatusBefore).toEqual({
      importedBookId: null,
      matchedPersonalBookId: null,
      matchedBuiltinBookId: 'book-never-split',
    });
    expect(
      findAlreadyImportedBookId(builtinItems, catalogSplitBook, 'src-main')
    ).toBeNull();

    // 2. 用户按书源目录 ID / sourceGroupId 导入原书后：优先命中用户原书，同时保留 matchedBuiltinBookId
    const withUserBySourceGroup: KnowledgeItem[] = [
      ...builtinItems,
      makeKnowledgeRecord({
        id: 'kb-user-nvc-1',
        source: 'user',
        bookId: 'book-user-nvc-full',
        sourceGroupId: 'booksource:src-main:144',
        bookTitle: '非暴力沟通（全本）',
        bookAuthor: '马歇尔·卢森堡',
      }),
    ];
    expect(
      findBookImportStatus(withUserBySourceGroup, catalogNvcBook, 'src-main')
    ).toEqual({
      importedBookId: 'book-user-nvc-full',
      matchedPersonalBookId: null,
      matchedBuiltinBookId: 'book-nvc',
    });
    expect(
      findAlreadyImportedBookId(withUserBySourceGroup, catalogNvcBook, 'src-main')
    ).toBe('book-user-nvc-full');

    // 3. 用户通过文件哈希（contentHash === sha256）识别已导入原书
    const withUserByHash: KnowledgeItem[] = [
      ...builtinItems,
      makeKnowledgeRecord({
        id: 'kb-user-split-hash',
        source: 'user',
        bookId: 'book-user-split-sha',
        bookTitle: '谈判实战笔记',
        contentHash: 'b'.repeat(64),
      }),
    ];
    expect(
      findBookImportStatus(withUserByHash, catalogSplitBook, 'src-main')
    ).toEqual({
      importedBookId: 'book-user-split-sha',
      matchedPersonalBookId: null,
      matchedBuiltinBookId: 'book-never-split',
    });

    // 4. v5.2 契约：用户本地自建同名笔记（无 booksource: ID 且无哈希匹配）仅归入 matchedPersonalBookId，绝不冒充已下载书源原书
    const withUserByTitle: KnowledgeItem[] = [
      ...builtinItems,
      makeKnowledgeRecord({
        id: 'kb-user-nvc-title',
        source: 'user',
        bookId: 'book-user-nvc-21ch',
        bookTitle: '《非暴力沟通》',
        bookAuthor: '马歇尔·卢森堡',
      }),
    ];
    expect(
      findBookImportStatus(withUserByTitle, catalogNvcBook, 'src-main')
    ).toEqual({
      importedBookId: null,
      matchedPersonalBookId: 'book-user-nvc-21ch',
      matchedBuiltinBookId: 'book-nvc',
    });
  });

  it('8) isolates book source credentials across origin/username changes and blocks cross-origin Authorization forwarding', async () => {
    const epubBytes = buildValidTestEpubBytes();
    const sha = await computeSha256Hex(epubBytes);
    const seenRequests: Array<{ url: string; auth?: string }> = [];

    const crossOriginCatalog: BookSourceCatalog = {
      ...createSampleCatalog(epubBytes, sha),
      basePath: 'https://cdn-b.other-domain.example/books/',
    };
    const sameOriginCatalog: BookSourceCatalog = {
      ...createSampleCatalog(epubBytes, sha),
      basePath: './books/',
    };

    const fetchSpy = vi.fn<BookSourceFetchLike>(async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenRequests.push({ url, auth: headers.Authorization });

      if (url === 'https://site-a.example.com/catalog.json') {
        return new Response(JSON.stringify(sameOriginCatalog), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://site-a.example.com/books/001.epub') {
        return new Response(epubBytes.slice(), {
          status: 200,
          headers: { 'content-type': 'application/epub+zip' },
        });
      }
      if (url === 'https://cdn-b.other-domain.example/books/001.epub') {
        return new Response(epubBytes.slice(), {
          status: 200,
          headers: { 'content-type': 'application/epub+zip' },
        });
      }
      return new Response(JSON.stringify(sameOriginCatalog), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    const store = new LocalBookSourceStore({
      storage: createMemoryKeyValueStorage(),
    });
    const secretStore = new MemorySecretStore();
    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    await repository.initialize();

    try {
      const useCases = createBookSourceUseCases({
        store,
        secretStore,
        repository,
        fetchImpl: fetchSpy,
        clock: () => new Date('2026-12-18T08:00:00.000Z'),
      });

      // 1. 保存站点 A 的 Bearer 书源
      const savedA = await useCases.saveBookSource({
        id: 'src-auth-iso',
        name: '站点 A 书库',
        catalogUrl: 'https://site-a.example.com/catalog.json',
        authType: 'bearer',
        secret: 'token-only-for-site-a',
      });
      expect(savedA.hasSecret).toBe(true);

      // 2. testBookSourceConnection 切到站点 B 且未填新密钥 -> 绝不回退旧密钥，不发网络请求，返回明确提示
      const crossSiteTest = await useCases.testBookSourceConnection({
        sourceId: 'src-auth-iso',
        catalogUrl: 'https://site-b.example.com/catalog.json',
        authType: 'bearer',
      });
      expect(crossSiteTest.ok).toBe(false);
      expect(crossSiteTest.message).toContain(
        '切换了书源站点或账号，请重新填写该站点的访问凭证'
      );
      expect(fetchSpy).not.toHaveBeenCalled();

      // 3. 同源下载携带原站 Authorization；跨站 CDN 下载默认绝不转发原站 Authorization
      expect(
        isSameBookSourceOrigin(
          'https://site-a.example.com/catalog.json',
          'https://site-a.example.com/books/001.epub'
        )
      ).toBe(true);
      expect(
        isSameBookSourceOrigin(
          'https://site-a.example.com/catalog.json',
          'https://cdn-b.other-domain.example/books/001.epub'
        )
      ).toBe(false);

      await useCases.downloadBookForPreview({
        sourceId: 'src-auth-iso',
        book: sameOriginCatalog.books[0]!,
        catalog: sameOriginCatalog,
      });
      expect(seenRequests[seenRequests.length - 1]).toEqual({
        url: 'https://site-a.example.com/books/001.epub',
        auth: 'Bearer token-only-for-site-a',
      });

      await useCases.downloadBookForPreview({
        sourceId: 'src-auth-iso',
        book: crossOriginCatalog.books[0]!,
        catalog: crossOriginCatalog,
      });
      expect(seenRequests[seenRequests.length - 1]).toEqual({
        url: 'https://cdn-b.other-domain.example/books/001.epub',
        auth: undefined,
      });

      // 直接调用 downloadBookBytes 跨站时同样默认不发送 Authorization
      await downloadBookBytes({
        url: 'https://cdn-b.other-domain.example/books/001.epub',
        catalogUrl: 'https://site-a.example.com/catalog.json',
        format: 'epub',
        authType: 'bearer',
        secret: 'token-only-for-site-a',
        fetchImpl: fetchSpy,
      });
      expect(seenRequests[seenRequests.length - 1]?.auth).toBeUndefined();

      // 4. saveBookSource 换站（Origin 改变）且未提供新 secret -> 立即删除旧站点凭据
      const switchedSite = await useCases.saveBookSource({
        id: 'src-auth-iso',
        name: '站点 B 书库',
        catalogUrl: 'https://site-b.example.com/catalog.json',
        authType: 'bearer',
      });
      expect(switchedSite.hasSecret).toBe(false);
      expect(
        await secretStore.getApiKey(buildBookSourceSecretId('src-auth-iso'))
      ).toBeNull();

      // 5. Basic 认证切换 username：test 拦截复用旧密码，save 未传新密码立即清空旧密码
      await useCases.saveBookSource({
        id: 'src-basic-iso',
        name: 'Basic 书库',
        catalogUrl: 'https://basic.example.com/catalog.json',
        authType: 'basic',
        username: 'alice',
        secret: 'alice-pass-123',
      });
      expect(
        await secretStore.getApiKey(buildBookSourceSecretId('src-basic-iso'))
      ).toBe('alice-pass-123');

      const fetchCountBeforeBasic = fetchSpy.mock.calls.length;
      const switchedUserTest = await useCases.testBookSourceConnection({
        sourceId: 'src-basic-iso',
        catalogUrl: 'https://basic.example.com/catalog.json',
        authType: 'basic',
        username: 'bob',
      });
      expect(switchedUserTest.ok).toBe(false);
      expect(switchedUserTest.message).toContain(
        '切换了书源站点或账号，请重新填写该站点的访问凭证'
      );
      expect(fetchSpy.mock.calls.length).toBe(fetchCountBeforeBasic);

      const switchedUserSave = await useCases.saveBookSource({
        id: 'src-basic-iso',
        name: 'Basic 书库',
        catalogUrl: 'https://basic.example.com/catalog.json',
        authType: 'basic',
        username: 'bob',
      });
      expect(switchedUserSave.hasSecret).toBe(false);
      expect(
        await secretStore.getApiKey(buildBookSourceSecretId('src-basic-iso'))
      ).toBeNull();
    } finally {
      await repository.close();
    }
  });

  it('9) clears catalog cache on URL change and drops stale slow refresh after delete or edit without resurrecting deleted source', async () => {
    const epubBytes = buildValidTestEpubBytes();
    const sha = await computeSha256Hex(epubBytes);
    const catalogA: BookSourceCatalog = {
      ...createSampleCatalog(epubBytes, sha),
      sourceName: '站点 A 目录',
    };
    const catalogB: BookSourceCatalog = {
      ...createSampleCatalog(epubBytes, sha),
      sourceName: '站点 B 新目录',
    };

    const releaseQueue: Array<() => void> = [];
    let shouldDeferSiteA = false;

    const fetchImpl: BookSourceFetchLike = async (url) => {
      if (url === 'https://site-a.example.com/catalog.json') {
        if (shouldDeferSiteA) {
          await new Promise<void>((resolve) => {
            releaseQueue.push(resolve);
          });
        }
        return new Response(JSON.stringify(catalogA), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === 'https://site-b.example.com/catalog.json') {
        return new Response(JSON.stringify(catalogB), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const store = new LocalBookSourceStore({
      storage: createMemoryKeyValueStorage(),
    });
    const secretStore = new MemorySecretStore();
    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    await repository.initialize();

    try {
      let tick = 0;
      const useCases = createBookSourceUseCases({
        store,
        secretStore,
        repository,
        fetchImpl,
        clock: () => new Date(Date.parse('2026-12-18T10:00:00.000Z') + tick++ * 1000),
      });

      // A. 改地址立刻清旧目录缓存并重置 lastSyncedAt / lastBookCount
      await useCases.saveBookSource({
        id: 'src-url-switch',
        name: '测试源',
        catalogUrl: 'https://site-a.example.com/catalog.json',
        authType: 'none',
      });
      const firstLoad = await useCases.loadCatalog('src-url-switch');
      expect(firstLoad.catalog.sourceName).toBe('站点 A 目录');
      expect(await store.getCachedCatalog('src-url-switch')).not.toBeNull();

      const afterUrlChange = await useCases.saveBookSource({
        id: 'src-url-switch',
        name: '测试源',
        catalogUrl: 'https://site-b.example.com/catalog.json',
        authType: 'none',
      });
      expect(afterUrlChange.lastSyncedAt).toBeNull();
      expect(afterUrlChange.lastBookCount).toBeNull();
      expect(await store.getCachedCatalog('src-url-switch')).toBeNull();

      const loadSiteB = await useCases.loadCatalog('src-url-switch');
      expect(loadSiteB.fromCache).toBe(false);
      expect(loadSiteB.catalog.sourceName).toBe('站点 B 新目录');

      // B. 慢刷新期间删除书源 -> 慢刷新回包被丢弃，绝不复活刚删的书源，也不回写缓存
      await useCases.saveBookSource({
        id: 'src-slow-del',
        name: '待删书源',
        catalogUrl: 'https://site-a.example.com/catalog.json',
        authType: 'none',
      });
      shouldDeferSiteA = true;
      const slowDelPromise = useCases.loadCatalog('src-slow-del', {
        forceRefresh: true,
      });
      // 等待 fetchImpl 进入挂起状态
      await Promise.resolve();
      await Promise.resolve();

      await useCases.deleteBookSource('src-slow-del');
      expect(await store.getSource('src-slow-del')).toBeNull();

      releaseQueue.shift()?.();

      await expect(slowDelPromise).rejects.toThrow(/已删除|丢弃/);
      expect(await store.getSource('src-slow-del')).toBeNull();
      expect(await store.getCachedCatalog('src-slow-del')).toBeNull();

      // C. 慢刷新期间修改书源地址 -> 旧站慢刷新回包被丢弃，不污染新站目录缓存
      await useCases.saveBookSource({
        id: 'src-slow-edit',
        name: '改址竞态源',
        catalogUrl: 'https://site-a.example.com/catalog.json',
        authType: 'none',
      });
      const slowEditPromise = useCases.loadCatalog('src-slow-edit', {
        forceRefresh: true,
      });
      await Promise.resolve();
      await Promise.resolve();

      await useCases.saveBookSource({
        id: 'src-slow-edit',
        name: '改址竞态源',
        catalogUrl: 'https://site-b.example.com/catalog.json',
        authType: 'none',
      });

      releaseQueue.shift()?.();

      await expect(slowEditPromise).rejects.toThrow(/已变更|丢弃/);
      const currentAfterRace = await store.getSource('src-slow-edit');
      expect(currentAfterRace?.catalogUrl).toBe(
        'https://site-b.example.com/catalog.json'
      );
      expect(await store.getCachedCatalog('src-slow-edit')).toBeNull();
    } finally {
      await repository.close();
    }
  });

  it('10) blocks HTML login/error pages on unhashed txt/md book sources while allowing legitimate text/markdown', async () => {
    // 1. text/html Content-Type 拦截（即使正文看起来不像完整 HTML）
    await expect(
      downloadBookBytes({
        url: 'https://books.example.com/books/notes.txt',
        format: 'txt',
        authType: 'none',
        fetchImpl: async () =>
          new Response('Please sign in to continue', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
      })
    ).rejects.toThrow(/HTML|登录页/);

    // 2. 前 512 字节为 <!DOCTYPE html> / <html> 文档（即使 Content-Type 误报 text/plain）
    await expect(
      downloadBookBytes({
        url: 'https://books.example.com/books/guide.md',
        format: 'md',
        authType: 'none',
        fetchImpl: async () =>
          new Response(
            '  <!DOCTYPE html>\n<html lang="zh"><head><title>登录</title></head><body>请先登录</body></html>',
            {
              status: 200,
              headers: { 'content-type': 'text/plain; charset=utf-8' },
            }
          ),
      })
    ).rejects.toThrow(/HTML|登录页/);

    await expect(
      downloadBookBytes({
        url: 'https://books.example.com/books/plain.txt',
        format: 'txt',
        authType: 'none',
        fetchImpl: async () =>
          new Response('<html><body>Access Denied</body></html>', {
            status: 200,
            headers: { 'content-type': 'application/octet-stream' },
          }),
      })
    ).rejects.toThrow(/HTML|登录页/);

    // 3. 合法 Markdown（即便正文后半段提及 <html> 标签示例）正常放行
    const validMd =
      '# 高情商表达笔记\n\n第一段：先观察事实，再表达感受。\n\n示例说明：在网页中常用 `<html>` 标签。';
    const okRes = await downloadBookBytes({
      url: 'https://books.example.com/books/valid.md',
      format: 'md',
      authType: 'none',
      fetchImpl: async () =>
        new Response(validMd, {
          status: 200,
          headers: { 'content-type': 'text/markdown; charset=utf-8' },
        }),
    });
    expect(new TextDecoder().decode(okRes.bytes)).toBe(validMd);
  });
});
