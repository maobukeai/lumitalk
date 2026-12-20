import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { createBookSourceUseCases } from '../../src/application';
import {
  BookSourceCatalogSchema,
  BookSourceCoversIndexSchema,
  SafeBookCoverUriSchema,
} from '../../src/domain/schemas';
import type {
  BackupSnapshot,
  BookSourceCatalog,
  BookSourceCoversIndex,
} from '../../src/domain/types';
import {
  BACKUP_EXPORT_VERSION,
  BACKUP_SCHEMA_VERSION,
  hasSensitiveCredentialsInUrl,
  serializeBackupSnapshot,
} from '../../src/infrastructure/backup/backupSerializer';
import {
  buildBookSourceCatalogScopeFingerprint,
  LocalBookSourceStore,
  type BookSourceFetchLike,
} from '../../src/infrastructure/bookSource';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  MAX_EPUB_COVER_IMAGE_BYTES,
  parseDocument,
} from '../../src/infrastructure/documents/documentParser';
import {
  createMemoryKeyValueStorage,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import type {
  ExpoAudioModuleLike,
  ExpoAudioRecorderLike,
} from '../../src/platform/nativeModules';
import { createNativeVoiceClipRecorder } from '../../src/platform/voiceClipRecorder';
import {
  createWebVoiceClipRecorder,
  type WebSpeechRecognitionLike,
} from '../../src/platform/voiceClipRecorder.web';
import * as packScript from '../../scripts/pack-book-source.mjs';
import workerModule, {
  resolveObjectRoute,
} from '../../tools/book-source/cloudflare-worker/worker.js';

// ---------------------------------------------------------------------------
// Test helpers: minimal ZIP/EPUB & image fixtures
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

function makeFakeJpegOfSize(totalBytes: number): Uint8Array {
  const bytes = new Uint8Array(Math.max(16, totalBytes));
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  for (let i = 4; i < bytes.length - 2; i += 1) {
    bytes[i] = (i * 31) & 0xff;
  }
  bytes[bytes.length - 2] = 0xff;
  bytes[bytes.length - 1] = 0xd9;
  return bytes;
}

const VALID_SMALL_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52,
]);

const VALID_SMALL_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56,
  0x50, 0x38, 0x20,
]);

function buildEpubWithCover(coverBytes: Uint8Array, ext: 'jpg' | 'png' = 'jpg'): Uint8Array {
  const mediaType = ext === 'png' ? 'image/png' : 'image/jpeg';
  const coverHref = `images/cover.${ext}`;
  return buildZipBytes([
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
    <dc:title>v5.1 封面字节边界测试书</dc:title>
    <dc:creator>晴语测试作者</dc:creator>
  </metadata>
  <manifest>
    <item id="cover-img" href="${coverHref}" media-type="${mediaType}" properties="cover-image"/>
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
  <head><title>第一章 边界一致性</title></head>
  <body>
    <h1>第一章 边界一致性</h1>
    <p>内嵌封面字节上限必须严格对齐 Schema 字符上限，避免出现预览时看到封面、保存入架时被静默丢弃的体验撕裂问题。</p>
  </body>
</html>`,
      compress: true,
    },
    {
      name: `OEBPS/${coverHref}`,
      content: coverBytes,
      compress: false,
    },
  ]);
}

function buildEmptyBackupSnapshot(
  bookCoversByBookId?: Record<string, string>
): BackupSnapshot {
  return {
    exportVersion: BACKUP_EXPORT_VERSION,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: '2026-12-18T12:00:00.000Z',
    tables: {
      daily_checkins: [],
      thought_records: [],
      reward_events: [],
      xp_ledger: [],
      curriculum_progress: [],
      care_profiles: [],
      care_notes: [],
      coach_sessions: [],
      coach_messages: [],
      knowledge_items: [],
      voice_sessions: [],
    },
    readingState: {
      readingProgressByBook: {},
      readingNotes: [],
      favoriteReplies: [],
      ...(bookCoversByBookId !== undefined ? { bookCoversByBookId } : {}),
    },
  };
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

// ---------------------------------------------------------------------------
// 1. EPUB 370 KB limit aligned with SafeBookCoverUriSchema (512,000 chars)
// ---------------------------------------------------------------------------

describe('v5.1 [1] EPUB 内嵌封面 370 KB 上限与 SafeBookCoverUriSchema 512,000 字符上限对齐', () => {
  it('411 KB 封面在解析阶段即跳过返回 null，370 KB 边界与小图均完整通过 SafeBookCoverUriSchema', async () => {
    expect(MAX_EPUB_COVER_IMAGE_BYTES).toBe(370 * 1024);

    // 411 KB（此前 450 KB 上限会预览通过，但 Base64 超 512,000 字符入架被丢弃）
    const epub411Kb = buildEpubWithCover(makeFakeJpegOfSize(411 * 1024), 'jpg');
    const parsed411 = await parseDocument({
      fileName: 'cover-411kb.epub',
      mimeType: 'application/epub+zip',
      bytes: epub411Kb,
    });
    expect(parsed411.coverImageUri).toBeNull();

    // 恰好 370 KB 边界：提取成功且 Base64 Data URI 严格 <= 512,000 字符，完美通过 SafeBookCoverUriSchema
    const epub370Kb = buildEpubWithCover(makeFakeJpegOfSize(370 * 1024), 'jpg');
    const parsed370 = await parseDocument({
      fileName: 'cover-370kb.epub',
      mimeType: 'application/epub+zip',
      bytes: epub370Kb,
    });
    expect(parsed370.coverImageUri).toBeTruthy();
    expect(parsed370.coverImageUri!.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(parsed370.coverImageUri!.length).toBeLessThanOrEqual(512_000);
    expect(SafeBookCoverUriSchema.safeParse(parsed370.coverImageUri).success).toBe(
      true
    );

    // 合法小图 PNG：完整通过 Schema
    const epubSmallPng = buildEpubWithCover(VALID_SMALL_PNG, 'png');
    const parsedSmall = await parseDocument({
      fileName: 'cover-small.epub',
      mimeType: 'application/epub+zip',
      bytes: epubSmallPng,
    });
    expect(parsedSmall.coverImageUri).toBeTruthy();
    expect(parsedSmall.coverImageUri!.startsWith('data:image/png;base64,')).toBe(
      true
    );
    expect(SafeBookCoverUriSchema.safeParse(parsedSmall.coverImageUri).success).toBe(
      true
    );
  });
});

// ---------------------------------------------------------------------------
// 2. Backup sanitizer strips credentialed cover URLs
// ---------------------------------------------------------------------------

describe('v5.1 [2] 备份导出净化：剥离含临时凭据/签名/userinfo 的封面 URL，保留合法公开封面', () => {
  it('serializeBackupSnapshot 剥离 ?token=、?X-Amz-Signature=、user:pass@ 等敏感封面 URL，保留公开 ?v= 封面', () => {
    expect(
      hasSensitiveCredentialsInUrl('https://private.example/covers/001.jpg?token=secret')
    ).toBe(true);
    expect(
      hasSensitiveCredentialsInUrl(
        'https://r2.example/covers/002.jpg?X-Amz-Signature=abc&X-Amz-Credential=akid'
      )
    ).toBe(true);
    expect(
      hasSensitiveCredentialsInUrl('https://user:pass@host/covers/001.jpg')
    ).toBe(true);
    expect(
      hasSensitiveCredentialsInUrl('https://pub.r2.dev/covers/001.jpg?v=12345678')
    ).toBe(false);

    const snapshot = buildEmptyBackupSnapshot({
      'book-token': 'https://private.example/covers/001.jpg?token=secret',
      'book-amz': 'https://r2.example/covers/002.jpg?X-Amz-Signature=abc',
      'book-amz-cred': 'https://r2.example/covers/003.jpg?X-Amz-Credential=mycred',
      'book-userinfo': 'https://user:pass@host/covers/001.jpg',
      'book-apikey': 'https://api.example/covers/004.jpg?api_key=k123',
      'book-public': 'https://pub.r2.dev/covers/001.jpg?v=12345678',
      'book-data': 'data:image/png;base64,iVBORw0KGgo=',
    });

    const json = serializeBackupSnapshot(snapshot);
    expect(json).not.toContain('token=secret');
    expect(json).not.toContain('X-Amz-Signature');
    expect(json).not.toContain('X-Amz-Credential');
    expect(json).not.toContain('user:pass@');
    expect(json).not.toContain('api_key=k123');

    const parsed = JSON.parse(json) as BackupSnapshot;
    const covers = parsed.readingState?.bookCoversByBookId ?? {};
    expect(covers).toEqual({
      'book-public': 'https://pub.r2.dev/covers/001.jpg?v=12345678',
      'book-data': 'data:image/png;base64,iVBORw0KGgo=',
    });
  });
});

// ---------------------------------------------------------------------------
// 3. Private Cloudflare Worker covers routes + auth + traversal protection
// ---------------------------------------------------------------------------

describe('v5.1 [3] 私有书源 Cloudflare Worker 放行封面白名单与路径穿越/鉴权校验', () => {
  const VALID_TOKEN = 'lumitalk-private-worker-token-2026';

  function createMockR2Env() {
    const objects = new Map<string, { body: Uint8Array; httpEtag: string }>([
      [
        'covers.json',
        {
          body: new TextEncoder().encode(
            JSON.stringify({
              schemaVersion: 1,
              updatedAt: '2026-12-18T00:00:00.000Z',
              basePath: './covers/',
              covers: { '001': { path: '001.jpg' } },
            })
          ),
          httpEtag: '"etag-covers-json"',
        },
      ],
      [
        'covers/001.jpg',
        {
          body: makeFakeJpegOfSize(256),
          httpEtag: '"etag-001-jpg"',
        },
      ],
      [
        'covers/002.png',
        {
          body: VALID_SMALL_PNG,
          httpEtag: '"etag-002-png"',
        },
      ],
      [
        'covers/003.webp',
        {
          body: VALID_SMALL_WEBP,
          httpEtag: '"etag-003-webp"',
        },
      ],
    ]);

    return {
      BOOK_SOURCE_TOKEN: VALID_TOKEN,
      BOOK_BUCKET: {
        async head(key: string) {
          const item = objects.get(key);
          if (!item) return null;
          return { size: item.body.byteLength, httpEtag: item.httpEtag };
        },
        async get(key: string) {
          const item = objects.get(key);
          if (!item) return null;
          return {
            body: item.body,
            size: item.body.byteLength,
            httpEtag: item.httpEtag,
          };
        },
      },
    };
  }

  it('放行 /covers.json 与 /covers/<ascii>.(jpg|jpeg|png|webp)，拒绝穿越 404 与无 Token 401', async () => {
    expect(resolveObjectRoute('https://worker.example/covers.json')).toEqual({
      key: 'covers.json',
      contentType: 'application/json; charset=utf-8',
      cacheControl: 'private, max-age=300',
    });
    expect(
      resolveObjectRoute('https://worker.example/covers/001.jpg?v=a1b2c3d4')
    ).toEqual({
      key: 'covers/001.jpg',
      contentType: 'image/jpeg',
      cacheControl: 'private, max-age=86400',
    });
    expect(resolveObjectRoute('https://worker.example/covers/002.png')?.contentType).toBe(
      'image/png'
    );
    expect(resolveObjectRoute('https://worker.example/covers/003.webp')?.contentType).toBe(
      'image/webp'
    );
    expect(resolveObjectRoute('https://worker.example/covers/../secret')).toBeNull();
    expect(
      resolveObjectRoute('https://worker.example/covers/%2e%2e/secret.jpg')
    ).toBeNull();
    expect(resolveObjectRoute('https://worker.example/covers/001.svg')).toBeNull();

    const env = createMockR2Env();
    const authHeaders = { Authorization: `Bearer ${VALID_TOKEN}` };

    // 1. 无 Token -> 401
    const noTokenRes = await workerModule.fetch(
      new Request('https://worker.example/covers/001.jpg'),
      env
    );
    expect(noTokenRes.status).toBe(401);

    // 2. 携带正确 Token 访问 /covers.json -> 200 + JSON Content-Type
    const coversJsonRes = await workerModule.fetch(
      new Request('https://worker.example/covers.json', { headers: authHeaders }),
      env
    );
    expect(coversJsonRes.status).toBe(200);
    expect(coversJsonRes.headers.get('content-type')).toBe(
      'application/json; charset=utf-8'
    );
    expect(coversJsonRes.headers.get('cache-control')).toBe(
      'private, max-age=300'
    );

    // 3. 携带正确 Token 访问 /covers/001.jpg -> 200 + image/jpeg
    const coverJpgRes = await workerModule.fetch(
      new Request('https://worker.example/covers/001.jpg?v=a1b2c3d4', {
        headers: authHeaders,
      }),
      env
    );
    expect(coverJpgRes.status).toBe(200);
    expect(coverJpgRes.headers.get('content-type')).toBe('image/jpeg');
    expect(coverJpgRes.headers.get('cache-control')).toBe(
      'private, max-age=86400'
    );

    // 4. 携带正确 Token 访问 /covers/002.png 与 /covers/003.webp
    const coverPngRes = await workerModule.fetch(
      new Request('https://worker.example/covers/002.png', { headers: authHeaders }),
      env
    );
    expect(coverPngRes.status).toBe(200);
    expect(coverPngRes.headers.get('content-type')).toBe('image/png');

    const coverWebpRes = await workerModule.fetch(
      new Request('https://worker.example/covers/003.webp', { headers: authHeaders }),
      env
    );
    expect(coverWebpRes.status).toBe(200);
    expect(coverWebpRes.headers.get('content-type')).toBe('image/webp');

    // 5. 路径穿越 -> 404
    const traversalRes = await workerModule.fetch(
      new Request('https://worker.example/covers/../secret', {
        headers: authHeaders,
      }),
      env
    );
    expect(traversalRes.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// 4. Legacy cache auto-upgrade & authenticated same-origin cover fetch
// ---------------------------------------------------------------------------

describe('v5.1 [4] 旧版无封面缓存自动升级刷新与私有源同源鉴权封面读取', () => {
  const LEGACY_CATALOG: BookSourceCatalog = {
    schemaVersion: 1,
    sourceName: '老用户旧版书库',
    updatedAt: '2026-12-01T00:00:00.000Z',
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
        sizeBytes: 20480,
      },
    ],
  };

  const UPGRADED_CATALOG: BookSourceCatalog = {
    ...LEGACY_CATALOG,
    sourceName: '升级后带封面书库',
    updatedAt: '2026-12-18T12:00:00.000Z',
    coversBasePath: './covers/',
    coversIndexPath: './covers.json',
    books: [
      {
        ...LEGACY_CATALOG.books[0]!,
        coverPath: '001.jpg',
        coverSha256:
          'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
      },
    ],
  };

  const UPGRADED_COVERS_INDEX: BookSourceCoversIndex = {
    schemaVersion: 1,
    updatedAt: '2026-12-18T12:00:00.000Z',
    basePath: './covers/',
    covers: {
      '001': {
        path: '001.jpg',
        sha256: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
        sizeBytes: 12345,
      },
    },
  };

  it('命中缺 coversBasePath/coverPath 的旧缓存时自动静默刷新最新目录与封面索引，断网时优雅回退旧缓存不报错', async () => {
    const storage = createMemoryKeyValueStorage();
    const store = new LocalBookSourceStore({ storage });
    const secretStore = new MemorySecretStore();
    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    await repository.initialize();

    try {
      let online = true;
      let catalogFetchCount = 0;

      const fetchImpl: BookSourceFetchLike = async (url) => {
        if (!online) {
          throw new Error('network offline');
        }
        if (url.endsWith('/catalog.json')) {
          catalogFetchCount += 1;
          return new Response(JSON.stringify(UPGRADED_CATALOG), { status: 200 });
        }
        if (url.endsWith('/covers.json')) {
          return new Response(JSON.stringify(UPGRADED_COVERS_INDEX), { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      };

      const useCases = createBookSourceUseCases({
        store,
        secretStore,
        repository,
        fetchImpl,
        clock: () => new Date('2026-12-18T12:00:00.000Z'),
      });

      const saved = await useCases.saveBookSource({
        id: 'src-legacy-upgrade',
        name: '成长书库',
        catalogUrl: 'https://books.example.com/catalog.json',
        authType: 'none',
      });

      const fingerprint = buildBookSourceCatalogScopeFingerprint(saved);

      // 模拟老用户本地已有一份不含封面字段的旧版缓存
      await store.saveCachedCatalog({
        sourceId: saved.id,
        catalog: LEGACY_CATALOG,
        fetchedAt: '2026-12-01T00:00:00.000Z',
        scopeFingerprint: fingerprint,
      });

      // 场景 A：在线自动升级，无需 forceRefresh 即可拉取最新带封面目录与 covers.json
      const upgraded = await useCases.loadCatalog(saved.id);
      expect(upgraded.fromCache).toBe(false);
      expect(upgraded.catalog.coversBasePath).toBe('./covers/');
      expect(upgraded.catalog.books[0]?.coverPath).toBe('001.jpg');
      expect(upgraded.coversIndex?.covers['001']?.path).toBe('001.jpg');
      expect(catalogFetchCount).toBe(1);

      // 升级完成后再次加载命中新版缓存，不再重复请求网络
      const afterUpgradeHit = await useCases.loadCatalog(saved.id);
      expect(afterUpgradeHit.fromCache).toBe(true);
      expect(afterUpgradeHit.catalog.coversBasePath).toBe('./covers/');
      expect(catalogFetchCount).toBe(1);

      // 场景 B：断网状态下命中旧版无封面缓存 -> 优雅回退旧缓存且绝不抛错
      online = false;
      const offlineUseCases = createBookSourceUseCases({
        store,
        secretStore,
        repository,
        fetchImpl,
        clock: () => new Date('2026-12-18T12:05:00.000Z'),
      });
      await store.saveCachedCatalog({
        sourceId: saved.id,
        catalog: LEGACY_CATALOG,
        fetchedAt: '2026-12-01T00:00:00.000Z',
        scopeFingerprint: fingerprint,
      });

      const offlineFallback = await offlineUseCases.loadCatalog(saved.id);
      expect(offlineFallback.fromCache).toBe(true);
      expect(offlineFallback.catalog.sourceName).toBe(LEGACY_CATALOG.sourceName);
      expect(offlineFallback.warning).toBeUndefined();
    } finally {
      await repository.close?.();
    }
  });

  it('fetchBookCoverDataUri 仅对同源私有鉴权书源附带 Authorization，跨源不泄露，超限或非法内容返回 null', async () => {
    const store = new LocalBookSourceStore({
      storage: createMemoryKeyValueStorage(),
    });
    const secretStore = new MemorySecretStore();
    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    await repository.initialize();

    try {
      const receivedAuthByUrl = new Map<string, string | null>();
      const validJpg = makeFakeJpegOfSize(512);
      const oversizedJpg = makeFakeJpegOfSize(400 * 1024);

      const fetchImpl: BookSourceFetchLike = async (url, init) => {
        const headers = new Headers(init?.headers);
        receivedAuthByUrl.set(url, headers.get('authorization'));
        if (url === 'https://private.example/covers/001.jpg') {
          if (headers.get('authorization') !== 'Bearer private-cover-secret') {
            return new Response('Unauthorized', { status: 401 });
          }
          return new Response(validJpg.slice(), {
            status: 200,
            headers: { 'content-type': 'image/jpeg' },
          });
        }
        if (url === 'https://private.example/covers/oversized.jpg') {
          return new Response(oversizedJpg.slice(), {
            status: 200,
            headers: { 'content-type': 'image/jpeg' },
          });
        }
        if (url === 'https://other-cdn.example/covers/001.jpg') {
          return new Response(validJpg.slice(), {
            status: 200,
            headers: { 'content-type': 'image/jpeg' },
          });
        }
        return new Response('<html>not an image</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      };

      const useCases = createBookSourceUseCases({
        store,
        secretStore,
        repository,
        fetchImpl,
      });

      await useCases.saveBookSource({
        id: 'src-private-covers',
        name: '私有鉴权书源',
        catalogUrl: 'https://private.example/catalog.json',
        authType: 'bearer',
        secret: 'private-cover-secret',
      });

      // 1. 同源私有封面携带 Authorization 并返回合法 data:image/jpeg;base64,...
      const sameOriginUri = await useCases.fetchBookCoverDataUri({
        sourceId: 'src-private-covers',
        coverUrl: 'https://private.example/covers/001.jpg',
      });
      expect(receivedAuthByUrl.get('https://private.example/covers/001.jpg')).toBe(
        'Bearer private-cover-secret'
      );
      expect(sameOriginUri).toBeTruthy();
      expect(sameOriginUri!.startsWith('data:image/jpeg;base64,')).toBe(true);
      expect(SafeBookCoverUriSchema.safeParse(sameOriginUri).success).toBe(true);

      // 2. 跨源封面绝不转发 Authorization 头
      const crossOriginUri = await useCases.fetchBookCoverDataUri({
        sourceId: 'src-private-covers',
        coverUrl: 'https://other-cdn.example/covers/001.jpg',
      });
      expect(
        receivedAuthByUrl.get('https://other-cdn.example/covers/001.jpg')
      ).toBeNull();
      expect(crossOriginUri).toBeTruthy();

      // 3. 超过 370 KB 返回 null
      const oversizedResult = await useCases.fetchBookCoverDataUri({
        sourceId: 'src-private-covers',
        coverUrl: 'https://private.example/covers/oversized.jpg',
      });
      expect(oversizedResult).toBeNull();

      // 4. 返回非图片（HTML）返回 null
      const htmlResult = await useCases.fetchBookCoverDataUri({
        sourceId: 'src-private-covers',
        coverUrl: 'https://private.example/covers/not-image.jpg',
      });
      expect(htmlResult).toBeNull();
    } finally {
      await repository.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 5. pack-book-source.mjs thumbnail generation CLI & Windows batch resize
// ---------------------------------------------------------------------------

describe('v5.1 [5] pack-book-source.mjs 轻量缩略图参数解析与批量缩放校验', () => {
  it('默认 thumbWidth=360、thumbQuality=80，支持 --thumb-width 0 禁用，且 Windows 下真实大图等比缩放为轻量 JPEG', async () => {
    const defaults = packScript.parseArgs([]);
    expect(defaults.thumbWidth).toBe(360);
    expect(defaults.thumbQuality).toBe(80);

    const disabled = packScript.parseArgs([
      '--thumb-width',
      '0',
      '--thumb-quality=75',
    ]);
    expect(disabled.thumbWidth).toBe(0);
    expect(disabled.thumbQuality).toBe(75);

    expect(() => packScript.parseArgs(['--thumb-quality', '0'])).toThrow();
    expect(() => packScript.parseArgs(['--thumb-width', '-10'])).toThrow();

    if (process.platform !== 'win32') {
      return;
    }

    const workspace = createTempDir('lumitalk-v51-thumb-');
    const inputDir = path.join(workspace, '晴语书库');
    const catDir = path.join(inputDir, '01 口才表达');
    const coversDir = path.join(workspace, '晴语书库配套资料', '书籍封面');
    const outResizedDir = path.join(workspace, 'dist-resized');
    const outRawDir = path.join(workspace, 'dist-raw');

    fs.mkdirSync(catDir, { recursive: true });
    fs.mkdirSync(coversDir, { recursive: true });

    const epubPath = path.join(catDir, '001 - 开口就是机会 - Olga姐姐（2026）.epub');
    fs.writeFileSync(epubPath, buildEpubWithCover(VALID_SMALL_PNG, 'png'));

    // 生成一张 720x1000 的真实彩色 PNG 大图用于验证批量缩略图生成
    const bigCoverPath = path.join(coversDir, '001 - 开口就是机会.png');
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Add-Type -AssemblyName System.Drawing; $b = New-Object System.Drawing.Bitmap(720, 1000); $g = [System.Drawing.Graphics]::FromImage($b); $g.Clear([System.Drawing.Color]::FromArgb(42,111,104)); $p = New-Object System.Drawing.Pen([System.Drawing.Color]::Gold, 6); $g.DrawRectangle($p, 30, 30, 660, 940); $b.Save('${bigCoverPath.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png); $p.Dispose(); $g.Dispose(); $b.Dispose()`,
      ],
      { stdio: 'pipe', windowsHide: true }
    );
    const originalBytes = fs.readFileSync(bigCoverPath);

    // 1. 默认 --thumb-width 360：缩放生成 covers/001.jpg，且 catalog.json / covers.json 校验哈希严格一致
    const resizedResult = await packScript.packBookSource(
      packScript.parseArgs([
        '--input',
        inputDir,
        '--covers-dir',
        coversDir,
        '--output',
        outResizedDir,
      ])
    );

    const resizedCoverPath = path.join(outResizedDir, 'covers', '001.jpg');
    expect(fs.existsSync(resizedCoverPath)).toBe(true);
    const resizedBytes = fs.readFileSync(resizedCoverPath);
    const resizedSha = createHash('sha256').update(resizedBytes).digest('hex');

    const resizedCatalog = BookSourceCatalogSchema.parse(resizedResult.catalog);
    const resizedCoversIndex = BookSourceCoversIndexSchema.parse(
      resizedResult.coversIndex
    );

    expect(resizedBytes[0]).toBe(0xff);
    expect(resizedBytes[1]).toBe(0xd8);
    const dimensions = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.Drawing; $image = [System.Drawing.Image]::FromFile('${resizedCoverPath.replace(/'/g, "''")}'); try { '{0}x{1}' -f $image.Width, $image.Height } finally { $image.Dispose() }`,
      ],
      { encoding: 'utf8', stdio: 'pipe', windowsHide: true }
    );
    expect(dimensions.trim()).toBe('360x500');
    expect(resizedCatalog.books[0]?.coverPath).toBe('001.jpg');
    expect(resizedCatalog.books[0]?.coverSha256).toBe(resizedSha);
    expect(resizedCoversIndex.covers['001']).toEqual({
      path: '001.jpg',
      sha256: resizedSha,
      sizeBytes: resizedBytes.byteLength,
    });

    // 2. --thumb-width 0：禁用缩放，直接保留原图 001.png 与原始哈希
    const rawResult = await packScript.packBookSource(
      packScript.parseArgs([
        '--input',
        inputDir,
        '--covers-dir',
        coversDir,
        '--output',
        outRawDir,
        '--thumb-width',
        '0',
      ])
    );
    const rawCoverPath = path.join(outRawDir, 'covers', '001.png');
    expect(fs.existsSync(rawCoverPath)).toBe(true);
    const rawSha = createHash('sha256').update(originalBytes).digest('hex');
    const rawCatalog = BookSourceCatalogSchema.parse(rawResult.catalog);
    const rawCoversIndex = BookSourceCoversIndexSchema.parse(
      rawResult.coversIndex
    );
    expect(rawCatalog.books[0]?.coverPath).toBe('001.png');
    expect(rawCatalog.books[0]?.coverSha256).toBe(rawSha);
    expect(rawCoversIndex.covers['001']?.sizeBytes).toBe(
      originalBytes.byteLength
    );
    expect(fs.readFileSync(rawCoverPath)).toEqual(originalBytes);
    // 真实编解码会启动三个 Windows PowerShell 进程，给并行构建时的冷启动留出时间。
  }, 20_000);
});

// ---------------------------------------------------------------------------
// 6. Native & Web speech recognition capability honest self-check
// ---------------------------------------------------------------------------

describe('v5.1 [6] 原生与 Web 端语音转写能力诚实自检与端侧识别器接入', () => {
  function createMockExpoAudio(): ExpoAudioModuleLike {
    class MockAudioRecorder implements ExpoAudioRecorderLike {
      uri: string | null = 'file:///mock/voice-clip.m4a';
      async prepareToRecordAsync(): Promise<void> {}
      record(): void {}
      async stop(): Promise<void> {}
    }

    return {
      async requestRecordingPermissionsAsync() {
        return { granted: true, status: 'granted' };
      },
      async setAudioModeAsync() {},
      AudioModule: {
        AudioRecorder: MockAudioRecorder,
      },
    };
  }

  it('原生默认环境诚实返回 mode="record_only", supported=false，绝不虚报支持端侧转写', () => {
    const nativeRecorder = createNativeVoiceClipRecorder();
    const capability = nativeRecorder.getSpeechRecognitionCapability();
    expect(capability.supported).toBe(false);
    expect(capability.mode).toBe('record_only');
    expect(capability.label).toContain('原声录音');
    expect(capability.detail).toContain('绝不会悄悄上传云端');
  });

  it('原生注入端侧识别器时返回 mode="native_stt", supported=true，并在录音结束产出非空 recognizedText', async () => {
    const interimReceived: string[] = [];
    let tick = 1000;

    const nativeRecorder = createNativeVoiceClipRecorder({
      audioModule: createMockExpoAudio(),
      readUriAsBase64: async () => 'AAAAHGZ0eXBNNEEgAAAAAA==',
      now: () => {
        tick += 2000;
        return tick;
      },
      speechRecognizer: {
        isAvailable: () => true,
        start: (opts) => {
          opts?.onInterimTranscript?.('我其实有点担心');
        },
        stop: async () => '我其实有点担心，我们可以先聊聊彼此的期待吗？',
      },
    });

    const capability = nativeRecorder.getSpeechRecognitionCapability();
    expect(capability.supported).toBe(true);
    expect(capability.mode).toBe('native_stt');

    await nativeRecorder.startHoldRecording({
      language: 'zh-CN',
      requireLocalOnly: true,
      onInterimTranscript: (text) => interimReceived.push(text),
    });

    const clip = await nativeRecorder.stopHoldRecording();
    expect(interimReceived).toEqual(['我其实有点担心']);
    expect(clip).not.toBeNull();
    expect(clip!.recognizedText).toBe(
      '我其实有点担心，我们可以先聊聊彼此的期待吗？'
    );
    expect(clip!.audioUri).toBe('file:///mock/voice-clip.m4a');
  });

  it('Web 端根据 SpeechRecognition 是否存在诚实返回 web_speech 或 record_only', () => {
    const noSttWeb = createWebVoiceClipRecorder({
      SpeechRecognitionCtor: null,
    });
    const capOff = noSttWeb.getSpeechRecognitionCapability();
    expect(capOff.supported).toBe(false);
    expect(capOff.mode).toBe('record_only');
    expect(capOff.label).toContain('录音 + 补字模式');

    class MockWebSpeechRecognition implements WebSpeechRecognitionLike {
      lang = 'zh-CN';
      continuous = true;
      interimResults = true;
      onresult = null;
      onerror = null;
      onend = null;
      start(): void {}
      stop(): void {}
      abort(): void {}
    }

    const withSttWeb = createWebVoiceClipRecorder({
      SpeechRecognitionCtor: MockWebSpeechRecognition,
    });
    const capOn = withSttWeb.getSpeechRecognitionCapability();
    expect(capOn.supported).toBe(true);
    expect(capOn.mode).toBe('web_speech');
    expect(capOn.label).toContain('浏览器本地语音识别可用');
  });
});
