import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { createBookSourceUseCases } from '../../src/application';
import {
  BackupReadingStateSchema,
  BookSourceBookItemSchema,
  BookSourceCatalogSchema,
  BookSourceCoversIndexSchema,
  isSafeBookCoverUri,
  UserInterestIdSchema,
} from '../../src/domain/schemas';
import {
  USER_INTEREST_IDS,
  type BookSourceCatalog,
  type BookSourceCoversIndex,
} from '../../src/domain/types';
import {
  computeSha256Hex,
  fetchCoversIndex,
  LocalBookSourceStore,
  resolveBookCoverUrl,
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
import * as packScript from '../../scripts/pack-book-source.mjs';
import * as serveScript from '../../scripts/serve-book-source.mjs';
import * as uploadR2Script from '../../scripts/upload-r2.mjs';

// ---------------------------------------------------------------------------
// Test helpers: minimal valid ZIP/EPUB and fake JPEG/PNG bytes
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
  entries: Array<{ name: string; content: string | Uint8Array; compress?: boolean }>
): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const rawBytes =
      typeof entry.content === 'string'
        ? encoder.encode(entry.content)
        : entry.content;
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

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

const FAKE_JPG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff,
  0xd9,
]);

const FAKE_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52,
]);

function buildMinimalEpub(options?: {
  title?: string;
  embedPngCover?: boolean;
}): Uint8Array {
  const title = options?.title ?? '高情商倾听练习';
  const coverManifest = options?.embedPngCover
    ? '<item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>'
    : '';
  const entries: Array<{
    name: string;
    content: string | Uint8Array;
    compress?: boolean;
  }> = [
    { name: 'mimetype', content: 'application/epub+zip', compress: false },
    {
      name: 'META-INF/container.xml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    },
    {
      name: 'OEBPS/content.opf',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>晴语测试作者</dc:creator>
  </metadata>
  <manifest>
    ${coverManifest}
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>`,
    },
    {
      name: 'OEBPS/ch1.xhtml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章 温和表达</title></head>
  <body>
    <h1>第一章 温和表达</h1>
    <p>先确认对方的真实感受，再清晰说出自己的期待与边界，这是高情商沟通的第一步。每天花三分钟复盘一段真实对话，持续练习即可显著提升表达松弛度与信任感。</p>
  </body>
</html>`,
      compress: true,
    },
  ];
  if (options?.embedPngCover) {
    entries.push({
      name: 'OEBPS/images/cover.png',
      content: FAKE_PNG_BYTES,
      compress: false,
    });
  }
  return buildZipBytes(entries);
}

const tempDirsToCleanup: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirsToCleanup.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirsToCleanup.length > 0) {
    const dir = tempDirsToCleanup.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const SAMPLE_SHA256 =
  'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

// ---------------------------------------------------------------------------
// 1. Schema compatibility & security tests
// ---------------------------------------------------------------------------

describe('v5.0 书源封面协议与用户兴趣 Schema 校验', () => {
  it('BookSourceCatalogSchema 同时兼容旧版无封面目录与新版带 coversBasePath/coverPath/coverSha256 目录', () => {
    const legacyCatalog = {
      schemaVersion: 1,
      sourceName: '旧版私有书库',
      updatedAt: '2026-12-18T00:00:00.000Z',
      basePath: './books/',
      categories: [{ id: '01-expression', label: '口才表达', dimension: 'expression' }],
      books: [
        {
          id: 'book-001',
          code: '001',
          title: '开口就是机会',
          author: 'Olga姐姐',
          categoryId: '01-expression',
          dimension: 'expression',
          format: 'epub',
          path: '001.epub',
          sizeBytes: 12345,
        },
      ],
    };

    const legacyParsed = BookSourceCatalogSchema.safeParse(legacyCatalog);
    expect(legacyParsed.success).toBe(true);

    const v5Catalog = {
      ...legacyCatalog,
      sourceName: '晴语 v5.0 真实封面书库',
      coversBasePath: './covers/',
      coversIndexPath: './covers.json',
      books: [
        {
          ...legacyCatalog.books[0],
          coverPath: '001.jpg',
          coverSha256: SAMPLE_SHA256,
        },
      ],
    };

    const v5Parsed = BookSourceCatalogSchema.safeParse(v5Catalog);
    expect(v5Parsed.success).toBe(true);
    if (v5Parsed.success) {
      expect(v5Parsed.data.coversBasePath).toBe('./covers/');
      expect(v5Parsed.data.coversIndexPath).toBe('./covers.json');
      expect(v5Parsed.data.books[0]?.coverPath).toBe('001.jpg');
      expect(v5Parsed.data.books[0]?.coverSha256).toBe(SAMPLE_SHA256);
    }
  });

  it('拒绝封面路径穿越（../secret.jpg、编码穿越、绝对路径、协议注入）与非法 coverSha256', () => {
    const baseBook = {
      id: 'book-001',
      code: '001',
      title: '测试书',
      author: '作者',
      categoryId: '01-expression',
      dimension: 'expression',
      format: 'epub',
      path: '001.epub',
      sizeBytes: 1024,
    };

    const badCoverPaths = [
      '../secret.jpg',
      '..%2fsecret.jpg',
      'covers\\..\\secret.jpg',
      '/etc/passwd.jpg',
      '//evil.example/001.jpg',
      'https://evil.example/001.jpg',
      'javascript:alert(1)',
    ];

    for (const badPath of badCoverPaths) {
      expect(
        BookSourceBookItemSchema.safeParse({
          ...baseBook,
          coverPath: badPath,
        }).success,
        `expected coverPath "${badPath}" to be rejected`
      ).toBe(false);
    }

    expect(
      BookSourceBookItemSchema.safeParse({
        ...baseBook,
        coverPath: '001.jpg',
        coverSha256: 'not-a-64-hex',
      }).success
    ).toBe(false);

    expect(
      BookSourceCatalogSchema.safeParse({
        schemaVersion: 1,
        sourceName: '异常目录',
        updatedAt: '2026-12-18T00:00:00.000Z',
        basePath: './books/',
        coversBasePath: '../outside/',
        categories: [],
        books: [],
      }).success
    ).toBe(false);

    expect(
      BookSourceCatalogSchema.safeParse({
        schemaVersion: 1,
        sourceName: '异常索引路径',
        updatedAt: '2026-12-18T00:00:00.000Z',
        basePath: './books/',
        coversIndexPath: '../covers.json',
        categories: [],
        books: [],
      }).success
    ).toBe(false);

    expect(
      BookSourceCoversIndexSchema.safeParse({
        schemaVersion: 1,
        updatedAt: '2026-12-18T00:00:00.000Z',
        basePath: './covers/',
        covers: {
          '001': { path: '../secret.jpg' },
        },
      }).success
    ).toBe(false);
  });

  it('BackupReadingStateSchema 向后兼容旧备份并强校验 userInterests 与 bookCoversByBookId', () => {
    expect(USER_INTEREST_IDS).toEqual([
      'empathy',
      'workplace',
      'intimacy',
      'social',
      'negotiation',
      'emotion',
      'confidence',
    ]);
    expect(UserInterestIdSchema.safeParse('negotiation').success).toBe(true);
    expect(UserInterestIdSchema.safeParse('unknown-interest').success).toBe(false);

    const legacyState = {
      readingProgressByBook: {},
      readingNotes: [],
      favoriteReplies: [],
    };
    expect(BackupReadingStateSchema.safeParse(legacyState).success).toBe(true);

    const v5State = {
      ...legacyState,
      userInterests: ['empathy', 'workplace', 'confidence'],
      bookCoversByBookId: {
        'book-001': 'https://cdn.example.com/covers/001.jpg?v=a1b2c3d4',
        'book-002': 'http://127.0.0.1:8788/covers/002.png',
        'book-003': 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2w==',
        'book-004': 'data:image/png;base64,iVBORw0KGgo=',
        'book-005': 'data:image/webp;base64,UklGRh4AAABXRUJQ',
      },
    };
    const parsedV5 = BackupReadingStateSchema.safeParse(v5State);
    expect(parsedV5.success).toBe(true);

    // 拒绝非法兴趣方向
    expect(
      BackupReadingStateSchema.safeParse({
        ...legacyState,
        userInterests: ['empathy', 'hacker'],
      }).success
    ).toBe(false);

    // 拒绝危险 URI（SVG XSS / javascript / file / 超长）
    const unsafeUris = [
      'javascript:alert(1)',
      'data:image/svg+xml;base64,PHN2Zy8+',
      'file:///etc/passwd',
      'ftp://example.com/cover.jpg',
      `data:image/png;base64,${'A'.repeat(600_000)}`,
    ];
    for (const uri of unsafeUris) {
      expect(isSafeBookCoverUri(uri), `expected "${uri.slice(0, 40)}" to be unsafe`).toBe(
        false
      );
      expect(
        BackupReadingStateSchema.safeParse({
          ...legacyState,
          bookCoversByBookId: { 'book-bad': uri },
        }).success
      ).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. resolveBookCoverUrl, fetchCoversIndex, and bookSourceUseCases
// ---------------------------------------------------------------------------

describe('v5.0 封面地址解析、covers.json 拉取与 bookSourceUseCases 透传', () => {
  const coversIndex: BookSourceCoversIndex = {
    schemaVersion: 1,
    updatedAt: '2026-12-18T12:00:00.000Z',
    basePath: './covers/',
    covers: {
      '001': {
        path: '001.jpg',
        sha256: SAMPLE_SHA256,
        sizeBytes: 20480,
      },
      '002': {
        path: '002.png',
        sha256: 'deadbeef00112233445566778899aabbccddeeff00112233445566778899aabb',
        sizeBytes: 18000,
      },
    },
  };

  it('resolveBookCoverUrl 优先使用 book.coverPath，其次回退 coversIndex，拼接 ?v=前8位，非法路径返回 null', () => {
    const urlFromBook = resolveBookCoverUrl(
      'https://books.example.com/v1/catalog.json',
      {
        code: '001',
        coverPath: '001.jpg',
        coverSha256: SAMPLE_SHA256,
      },
      { coversBasePath: './covers/' },
      coversIndex
    );
    expect(urlFromBook).toBe(
      'https://books.example.com/v1/covers/001.jpg?v=a1b2c3d4'
    );

    // 省略 coversBasePath 时默认使用 ./covers/
    const urlDefaultBase = resolveBookCoverUrl(
      'https://books.example.com',
      { code: '001', coverPath: '001.jpg' }
    );
    expect(urlDefaultBase).toBe('https://books.example.com/covers/001.jpg');

    // book 无 coverPath 时自动回退 coversIndex
    const urlFromIndex = resolveBookCoverUrl(
      'https://books.example.com/catalog.json',
      { code: '002' },
      undefined,
      coversIndex
    );
    expect(urlFromIndex).toBe(
      'https://books.example.com/covers/002.png?v=deadbeef'
    );

    // 查无封面返回 null
    expect(
      resolveBookCoverUrl(
        'https://books.example.com/catalog.json',
        { code: '999' },
        undefined,
        coversIndex
      )
    ).toBeNull();

    // 非法路径穿越返回 null
    expect(
      resolveBookCoverUrl(
        'https://books.example.com/catalog.json',
        { code: '001', coverPath: '../secret.jpg' },
        { coversBasePath: './covers/' }
      )
    ).toBeNull();
  });

  it('fetchCoversIndex 正常解析 covers.json，遇 404/网络故障优雅返回 null 绝不阻断', async () => {
    const okIndex = await fetchCoversIndex({
      catalogUrl: 'https://books.example.com/catalog.json',
      coversIndexPath: './covers.json',
      authType: 'none',
      fetchImpl: async (url) => {
        expect(url).toBe('https://books.example.com/covers.json');
        return new Response(JSON.stringify(coversIndex), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    expect(okIndex).toEqual(coversIndex);

    const notFound = await fetchCoversIndex({
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'none',
      fetchImpl: async () => new Response('Not Found', { status: 404 }),
    });
    expect(notFound).toBeNull();

    const networkErr = await fetchCoversIndex({
      catalogUrl: 'https://books.example.com/catalog.json',
      authType: 'none',
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });
    expect(networkErr).toBeNull();
  });

  it('bookSourceUseCases 自动拉取/缓存 coversIndex 并在 downloadBookForPreview 中透传 coverUri', async () => {
    const epubBytes = buildMinimalEpub({ title: '真图封面测试书' });
    const epubSha = await computeSha256Hex(epubBytes);

    const catalog: BookSourceCatalog = {
      schemaVersion: 1,
      sourceName: '晴语 v5.0 测试书源',
      updatedAt: '2026-12-18T12:00:00.000Z',
      basePath: './books/',
      coversBasePath: './covers/',
      coversIndexPath: './covers.json',
      categories: [
        { id: '02-empathy', label: '高情商沟通', dimension: 'empathy' },
      ],
      books: [
        {
          id: 'book-001',
          code: '001',
          title: '带直链封面的书',
          author: '作者甲',
          categoryId: '02-empathy',
          dimension: 'empathy',
          format: 'epub',
          path: '001.epub',
          sizeBytes: epubBytes.byteLength,
          sha256: epubSha,
          coverPath: '001.jpg',
          coverSha256: SAMPLE_SHA256,
        },
        {
          id: 'book-002',
          code: '002',
          title: '靠 coversIndex 回退封面的书',
          author: '作者乙',
          categoryId: '02-empathy',
          dimension: 'empathy',
          format: 'epub',
          path: '002.epub',
          sizeBytes: epubBytes.byteLength,
          sha256: epubSha,
        },
      ],
    };

    const fetchImpl: BookSourceFetchLike = async (url) => {
      if (url.endsWith('/catalog.json')) {
        return new Response(JSON.stringify(catalog), { status: 200 });
      }
      if (url.endsWith('/covers.json')) {
        return new Response(JSON.stringify(coversIndex), { status: 200 });
      }
      if (url.endsWith('/books/001.epub') || url.endsWith('/books/002.epub')) {
        return new Response(epubBytes.slice(), { status: 200 });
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
      const useCases = createBookSourceUseCases({
        store,
        secretStore,
        repository,
        fetchImpl,
        clock: () => new Date('2026-12-18T12:00:00.000Z'),
      });

      await useCases.saveBookSource({
        id: 'src-v50',
        name: '晴语 v5.0 书源',
        catalogUrl: 'https://books.example.com/catalog.json',
        authType: 'none',
      });

      // 首次拉取应自动拉取并缓存 coversIndex
      const loaded = await useCases.loadCatalog('src-v50');
      expect(loaded.fromCache).toBe(false);
      expect(loaded.coversIndex).toEqual(coversIndex);

      // 缓存命中也保留 coversIndex
      const cached = await useCases.loadCatalog('src-v50');
      expect(cached.fromCache).toBe(true);
      expect(cached.coversIndex).toEqual(coversIndex);

      // 下载书 1：直接通过 book.coverPath + coverSha256 产出 coverUri
      const dl1 = await useCases.downloadBookForPreview({
        sourceId: 'src-v50',
        book: catalog.books[0]!,
        catalog,
      });
      expect(dl1.coverUri).toBe(
        'https://books.example.com/covers/001.jpg?v=a1b2c3d4'
      );

      // 下载书 2（无 book.coverPath）：自动从缓存的 coversIndex 回退产出 coverUri
      const dl2 = await useCases.downloadBookForPreview({
        sourceId: 'src-v50',
        book: catalog.books[1]!,
        catalog,
      });
      expect(dl2.coverUri).toBe(
        'https://books.example.com/covers/002.png?v=deadbeef'
      );
    } finally {
      await repository.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 3. pack-book-source.mjs, serve-book-source.mjs, upload-r2.mjs local tests
// ---------------------------------------------------------------------------

describe('v5.0 书源打包、本地服务与安全上传脚本回归测试（纯本地无外网）', () => {
  it('pack-book-source.mjs 默认使用 copy 模式，支持外部封面 + EPUB 内嵌封面回退并生成合法 catalog.json & covers.json', async () => {
    const defaultOpts = packScript.parseArgs([]);
    expect(defaultOpts.linkMode).toBe('copy');
    expect(packScript.extractCoverCodeFromFileName('001 - 开口就是机会.jpg')).toBe('001');
    expect(packScript.extractCoverCodeFromFileName('12.png')).toBe('012');
    expect(packScript.extractCoverCodeFromFileName('520_cover.webp')).toBe('520');
    expect(packScript.extractCoverCodeFromFileName('readme.txt')).toBeNull();

    const workspace = createTempDir('lumitalk-v50-pack-');
    const inputDir = path.join(workspace, '晴语书库');
    const catDir = path.join(inputDir, '01 口才表达');
    const coversDir = path.join(workspace, '晴语书库配套资料', '书籍封面');
    const outDir = path.join(workspace, 'book-source-dist');

    fs.mkdirSync(catDir, { recursive: true });
    fs.mkdirSync(path.join(coversDir, '01 口才表达'), { recursive: true });

    const epub1Path = path.join(catDir, '001 - 开口就是机会 - Olga姐姐（2026）.epub');
    const epub2Path = path.join(catDir, '002 - 内嵌封面测试 - 晴语作者（2025）.epub');
    fs.writeFileSync(epub1Path, buildMinimalEpub({ title: '开口就是机会', embedPngCover: false }));
    fs.writeFileSync(epub2Path, buildMinimalEpub({ title: '内嵌封面测试', embedPngCover: true }));
    fs.writeFileSync(
      path.join(coversDir, '01 口才表达', '001 - 开口就是机会.jpg'),
      FAKE_JPG_BYTES
    );

    const parsedArgs = packScript.parseArgs([
      '--input',
      inputDir,
      '--covers-dir',
      coversDir,
      '--output',
      outDir,
      '--source-name',
      '本地测试书库',
    ]);
    expect(parsedArgs.linkMode).toBe('copy');

    const result = await packScript.packBookSource(parsedArgs);

    // 验证 catalog.json & covers.json 均通过严格 Zod Schema 校验
    const parsedCatalog = BookSourceCatalogSchema.parse(result.catalog);
    const parsedCoversIndex = BookSourceCoversIndexSchema.parse(result.coversIndex);

    expect(parsedCatalog.coversBasePath).toBe('./covers/');
    expect(parsedCatalog.coversIndexPath).toBe('./covers.json');
    expect(parsedCatalog.books).toHaveLength(2);

    const book1 = parsedCatalog.books.find((b) => b.code === '001')!;
    const book2 = parsedCatalog.books.find((b) => b.code === '002')!;
    const expectedJpgSha = createHash('sha256').update(FAKE_JPG_BYTES).digest('hex');
    const expectedPngSha = createHash('sha256').update(FAKE_PNG_BYTES).digest('hex');

    expect(book1.coverPath).toBe('001.jpg');
    expect(book1.coverSha256).toBe(expectedJpgSha);
    expect(book2.coverPath).toBe('002.png');
    expect(book2.coverSha256).toBe(expectedPngSha);

    expect(parsedCoversIndex.covers['001']).toEqual({
      path: '001.jpg',
      sha256: expectedJpgSha,
      sizeBytes: FAKE_JPG_BYTES.byteLength,
    });
    expect(parsedCoversIndex.covers['002']).toEqual({
      path: '002.png',
      sha256: expectedPngSha,
      sizeBytes: FAKE_PNG_BYTES.byteLength,
    });

    expect(fs.existsSync(path.join(outDir, 'covers', '001.jpg'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'covers', '002.png'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'covers.json'))).toBe(true);

    // 验证默认 copy 模式下原始 EPUB 修改不会通过硬链接篡改 dist 文件
    const distEpub1Path = path.join(outDir, 'books', '001.epub');
    const beforeSha = createHash('sha256').update(fs.readFileSync(distEpub1Path)).digest('hex');
    fs.appendFileSync(epub1Path, Buffer.from('MUTATED_SOURCE'));
    const afterSha = createHash('sha256').update(fs.readFileSync(distEpub1Path)).digest('hex');
    expect(afterSha).toBe(beforeSha);

    // 验证 quality-report.md 包含封面统计
    const reportText = fs.readFileSync(result.reportPath, 'utf8');
    expect(reportText).toContain('真实书封匹配统计');
    expect(reportText).toContain('外部书封目录命中 | 1 本');
    expect(reportText).toContain('EPUB 内嵌封面回退 | 1 本');
  });

  it('本机书源保持本地预览，拒绝未授权的共享或不完整的凭证', async () => {
    const dir = createTempDir('lumitalk-serve-');
    const config = { dir, host: '127.0.0.1', port: 0, token: '', user: '', pass: '' };
    fs.writeFileSync(path.join(dir, 'catalog.json'), '{}');
    expect(() => serveScript.createBookSourceServer({ ...config, host: '0.0.0.0' })).toThrow('本机预览');
    expect(() => serveScript.createBookSourceServer({ ...config, user: 'reader' })).toThrow('Basic');
    expect(() => serveScript.createBookSourceServer({ ...config, token: ' ' })).toThrow('空白');
    const api = serveScript.createBookSourceServer(config);
    await new Promise<void>(resolve => api.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = api.address();
      if (!address || typeof address === 'string') throw new Error('本地书源未启动');
      const url = 'http://127.0.0.1:' + address.port + '/catalog.json';
      const local = await fetch(url, { headers: { Origin: 'http://localhost:8081' } });
      expect(local.status).toBe(200);
      expect(local.headers.get('vary')).toBe('Origin');
      expect(await local.json()).toEqual({});
      const remote = await fetch(url, { headers: { Origin: 'https://example.org' } });
      expect(remote.status).toBe(403);
      expect(remote.headers.has('access-control-allow-origin')).toBe(false);
      expect((await fetch(url, { headers: { Origin: 'null' } })).status).toBe(403);
    } finally {
      await new Promise<void>(resolve => api.close(() => resolve()));
    }
  });

  it('serve-book-source.mjs 放行 /covers.json 与 /covers/<ascii>.(jpg|jpeg|png|webp)，拒绝穿越并返回正确缓存与 MIME 头', async () => {
    const distDir = createTempDir('lumitalk-v50-serve-');
    fs.mkdirSync(path.join(distDir, 'books'), { recursive: true });
    fs.mkdirSync(path.join(distDir, 'covers'), { recursive: true });
    fs.writeFileSync(
      path.join(distDir, 'catalog.json'),
      JSON.stringify({ schemaVersion: 1, sourceName: 'srv', updatedAt: '2026-12-18T00:00:00Z', basePath: './books/', categories: [], books: [] })
    );
    fs.writeFileSync(
      path.join(distDir, 'covers.json'),
      JSON.stringify({ schemaVersion: 1, updatedAt: '2026-12-18T00:00:00Z', basePath: './covers/', covers: { '001': { path: '001.jpg' } } })
    );
    fs.writeFileSync(path.join(distDir, 'covers', '001.jpg'), FAKE_JPG_BYTES);
    fs.writeFileSync(path.join(distDir, 'covers', '002.png'), FAKE_PNG_BYTES);

    // 路由白名单断言
    expect(serveScript.resolveAllowedFile(distDir, '/covers.json')?.contentType).toBe(
      'application/json; charset=utf-8'
    );
    const jpgTarget = serveScript.resolveAllowedFile(distDir, '/covers/001.jpg?v=a1b2c3d4');
    expect(jpgTarget?.contentType).toBe('image/jpeg');
    expect(jpgTarget?.cacheControl).toBe('private, max-age=86400');

    expect(serveScript.resolveAllowedFile(distDir, '/covers/002.png')?.contentType).toBe(
      'image/png'
    );
    expect(serveScript.resolveAllowedFile(distDir, '/covers/003.webp')?.contentType).toBe(
      'image/webp'
    );

    // 严格拒绝路径穿越与非 ASCII / 非白名单扩展名
    expect(serveScript.resolveAllowedFile(distDir, '/covers/../catalog.json')).toBeNull();
    expect(serveScript.resolveAllowedFile(distDir, '/covers/%2e%2e/catalog.json')).toBeNull();
    expect(serveScript.resolveAllowedFile(distDir, '/covers/中文.jpg')).toBeNull();
    expect(serveScript.resolveAllowedFile(distDir, '/covers/001.svg')).toBeNull();

    // 真实启动本地临时 HTTP 服务（port: 0）验证响应头与鉴权
    const server = serveScript.createBookSourceServer({
      dir: distDir,
      host: '127.0.0.1',
      port: 0,
      token: 'test-token-v50',
      user: '',
      pass: '',
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const baseUrl = `http://127.0.0.1:${port}`;

      // 未鉴权返回 401
      const unauth = await fetch(`${baseUrl}/covers/001.jpg`);
      expect(unauth.status).toBe(401);

      // 携带 Bearer 可获取封面，私有缓存按鉴权隔离。
      const imgRes = await fetch(`${baseUrl}/covers/001.jpg?v=a1b2c3d4`, {
        headers: { Authorization: 'Bearer test-token-v50' },
      });
      expect(imgRes.status).toBe(200);
      expect(imgRes.headers.get('content-type')).toBe('image/jpeg');
      expect(imgRes.headers.get('cache-control')).toBe(
        'private, max-age=86400'
      );
      expect(imgRes.headers.get('vary')).toBe('Authorization');
      expect(imgRes.headers.get('access-control-allow-origin')).toBe('*');
      expect(new Uint8Array(await imgRes.arrayBuffer())).toEqual(FAKE_JPG_BYTES);

      // 获取 covers.json
      const idxRes = await fetch(`${baseUrl}/covers.json`, {
        headers: { Authorization: 'Bearer test-token-v50' },
      });
      expect(idxRes.status).toBe(200);
      expect(idxRes.headers.get('content-type')).toBe('application/json; charset=utf-8');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('upload-r2.mjs 纯离线校验：安全发布顺序（资产先、covers.json/catalog.json 后）与 Size + MD5(ETag) 精准变更检测', () => {
    const distDir = createTempDir('lumitalk-v50-r2-');
    fs.mkdirSync(path.join(distDir, 'books'), { recursive: true });
    fs.mkdirSync(path.join(distDir, 'covers'), { recursive: true });

    const bookPath = path.join(distDir, 'books', '001.epub');
    const coverPath = path.join(distDir, 'covers', '001.jpg');
    fs.writeFileSync(bookPath, Buffer.from('PK\x03\x04SAME_SIZE_V2'));
    fs.writeFileSync(coverPath, FAKE_JPG_BYTES);
    fs.writeFileSync(path.join(distDir, 'covers.json'), '{"schemaVersion":1,"updatedAt":"2026-12-18T00:00:00Z","basePath":"./covers/","covers":{}}');
    fs.writeFileSync(path.join(distDir, 'catalog.json'), '{"schemaVersion":1,"sourceName":"x","updatedAt":"2026-12-18T00:00:00Z","basePath":"./books/","categories":[],"books":[]}');

    const files = uploadR2Script.collectFilesToUpload(distDir);
    const { assetFiles, manifestFiles } = uploadR2Script.splitUploadPhases(files);

    // 资产阶段包含 covers/* 和 books/*，且不含 catalog.json / covers.json
    expect(assetFiles.map((f: { key: string }) => f.key)).toEqual([
      'covers/001.jpg',
      'books/001.epub',
    ]);
    // 原子发布阶段最后依次上传 covers.json -> catalog.json
    expect(manifestFiles.map((f: { key: string }) => f.key)).toEqual([
      'covers.json',
      'catalog.json',
    ]);
    expect(manifestFiles.every((f: { alwaysUpload: boolean }) => f.alwaysUpload)).toBe(true);

    // 验证 S3 ListObjectsV2 XML 同时解析 Size 与 ETag（含 &quot; 转义）
    const coverMd5 = uploadR2Script.fileMd5Hex(coverPath);
    const oldSameSizeBookMd5 = uploadR2Script.md5Hex(Buffer.from('PK\x03\x04SAME_SIZE_V1'));
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult>
  <IsTruncated>false</IsTruncated>
  <Contents>
    <Key>covers/001.jpg</Key>
    <Size>${FAKE_JPG_BYTES.byteLength}</Size>
    <ETag>&quot;${coverMd5}&quot;</ETag>
  </Contents>
  <Contents>
    <Key>books/001.epub</Key>
    <Size>${fs.statSync(bookPath).size}</Size>
    <ETag>"${oldSameSizeBookMd5}"</ETag>
  </Contents>
  <Contents>
    <Key>books/002.epub</Key>
    <Size>1024</Size>
    <ETag>"${coverMd5}-2"</ETag>
  </Contents>
</ListBucketResult>`;

    const parsed = uploadR2Script.parseS3ListObjectsXml(xml);
    expect(parsed.objects.get('covers/001.jpg')).toEqual({
      size: FAKE_JPG_BYTES.byteLength,
      etag: coverMd5,
    });
    expect(parsed.objects.get('books/001.epub')).toEqual({
      size: fs.statSync(bookPath).size,
      etag: oldSameSizeBookMd5,
    });

    const coverFile = assetFiles.find((f: { key: string }) => f.key === 'covers/001.jpg')!;
    const bookFile = assetFiles.find((f: { key: string }) => f.key === 'books/001.epub')!;

    // 同大小 + 同 MD5 -> 跳过
    expect(
      uploadR2Script.shouldUploadAssetFile(
        coverFile,
        parsed.objects.get('covers/001.jpg'),
        false
      )
    ).toBe(false);

    // 同大小 + 不同 MD5 -> 必须重新上传（修复同大小不同内容漏传）
    expect(
      uploadR2Script.shouldUploadAssetFile(
        bookFile,
        parsed.objects.get('books/001.epub'),
        false
      )
    ).toBe(true);

    // 分段 ETag（含 -2）无法确认单段 MD5 -> 保守重新上传
    expect(
      uploadR2Script.shouldUploadAssetFile(
        bookFile,
        { size: bookFile.size, etag: `${coverMd5}-2` },
        false
      )
    ).toBe(true);

    // catalog.json / covers.json 无论远端是否同大小同 MD5 始终重新上传
    for (const mf of manifestFiles) {
      expect(
        uploadR2Script.shouldUploadAssetFile(
          mf,
          { size: mf.size, etag: uploadR2Script.fileMd5Hex(mf.absPath) },
          false
        )
      ).toBe(true);
    }
  });
});
