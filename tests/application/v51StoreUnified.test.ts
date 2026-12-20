import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
  type AppRuntime,
} from '../../src/bootstrap';
import type {
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceCoversIndex,
  KnowledgeItem,
} from '../../src/domain/types';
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
  type KeyValueStorage,
} from '../../src/infrastructure/storage/secretStore';
import type { VoiceProviderResolver } from '../../src/application';
import type {
  VoiceConnectConfig,
  VoiceProvider,
  VoiceSessionHandle,
} from '../../src/ports/voiceProvider';
import {
  getSpeechRecognitionCapability,
  importBookFromBookSource,
  resetAppStoreForTests,
  setAppPreferencesStorageForTests,
  useAppStore,
} from '../../src/state/useAppStore';

const FIXED_NOW = '2026-12-18T10:00:00.000Z';
const TODAY = '2026-12-18';

function createFixedClock(iso = FIXED_NOW): () => Date {
  return () => new Date(iso);
}

// ---------------------------------------------------------------------------
// Minimal valid ZIP / multi-chapter EPUB builder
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
  entries: Array<{
    name: string;
    content: string | Uint8Array;
    compress?: boolean;
  }>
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

  const out = new Uint8Array(offset + centralSize + eocd.length);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

const FAKE_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02,
  0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
]);

function buildMultiChapterTestEpub(options?: {
  title?: string;
  author?: string;
  embedPngCover?: boolean;
}): Uint8Array {
  const title = options?.title ?? '非暴力沟通实战版';
  const author = options?.author ?? '马歇尔测试版';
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
    <dc:creator>${author}</dc:creator>
  </metadata>
  <manifest>
    ${coverManifest}
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="copyright" href="copyright.xhtml" media-type="application/xhtml+xml"/>
    <item id="part1" href="part1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="ch3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="copyright"/>
    <itemref idref="part1"/>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
</package>`,
    },
    {
      name: 'OEBPS/nav.xhtml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<body>
  <nav epub:type="toc">
    <ol>
      <li><a href="copyright.xhtml">版权信息</a></li>
      <li><a href="part1.xhtml">第一部分</a></li>
      <li><a href="ch1.xhtml">第一章 让爱融入生活</a></li>
      <li><a href="ch2.xhtml">第二章 区分观察与评论</a></li>
      <li><a href="ch3.xhtml">第三章 体会与表达感受</a></li>
    </ol>
  </nav>
</body>
</html>`,
    },
    {
      name: 'OEBPS/copyright.xhtml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>版权信息</title></head>
<body>
  <h1>版权信息</h1>
  <p>本书版权归测试出版社所有，未经书面许可禁止翻印与传播，书号 ISBN 978-0-000-00001-1。</p>
</body>
</html>`,
    },
    {
      // 模拟《非暴力沟通》#144：非版权标题但正文仅 12 字的目录过渡页！
      name: 'OEBPS/part1.xhtml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>第一部分</title></head>
<body>
  <h1>第一部分</h1>
  <p>核心四要素导览篇</p>
</body>
</html>`,
    },
    {
      name: 'OEBPS/ch1.xhtml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>第一章 让爱融入生活</title></head>
<body>
  <h1>第一章 让爱融入生活</h1>
  <p>非暴力沟通提醒我们专注于彼此的观察、感受、需要和请求，而不是在焦虑与指责中互相防卫。当我们放慢语速，诚实表达内在渴望，同时带着好奇倾听对方的处境，原本容易升级的冲突会转化为互相理解的契机。</p>
</body>
</html>`,
    },
    {
      name: 'OEBPS/ch2.xhtml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>第二章 区分观察与评论</title></head>
<body>
  <h1>第二章 区分观察与评论</h1>
  <p>将观察和评论混为一谈，别人往往会听到批评并产生抵触心理。具体陈述镜头能拍下的时间、次数与客观行为，例如这周有两次会议晚到十五分钟，比笼统地说你总是迟到更容易开启建设性讨论。</p>
</body>
</html>`,
    },
    {
      name: 'OEBPS/ch3.xhtml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>第三章 体会与表达感受</title></head>
<body>
  <h1>第三章 体会与表达感受</h1>
  <p>表达脆弱而真实的感受有助于化解冲突。区分真正的感受词汇和掺杂评判的想法，比如用我感到担心和无助来替代我觉得你根本不在乎我，能让对方听见情绪背后的需要而非指控。</p>
</body>
</html>`,
    },
  ];

  if (options?.embedPngCover) {
    entries.push({
      name: 'OEBPS/images/cover.png',
      content: FAKE_PNG_BYTES,
    });
  }

  return buildZipBytes(entries);
}

interface TestEnv {
  runtime: AppRuntime;
  repository: SqliteRepository;
  kvStorage: KeyValueStorage;
  db: DatabaseSync;
}

function createTestCard(overrides: Partial<KnowledgeItem>): KnowledgeItem {
  return {
    id: 'card-default',
    title: '默认章节',
    dimension: 'empathy',
    source: 'user',
    sourceLabel: '测试图书',
    summary: '默认摘要内容用于验证单测场景。',
    coreMechanism: '默认核心机制内容，确保具备完整可读正文。',
    commonPitfall: '默认误区',
    mantra: '默认口诀',
    exampleDialogue: '默认对话',
    userNote: '',
    mastery: 'new',
    nextReviewAt: '2026-12-25',
    reviewCount: 0,
    bookmarked: false,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    ...overrides,
  };
}

function setupStoreEnv(options?: {
  bookSourceFetch?: BookSourceFetchLike;
  kvStorage?: KeyValueStorage;
  resolveVoiceProvider?: VoiceProviderResolver;
}): TestEnv {
  const db = new DatabaseSync(':memory:');
  const driver = createNodeSqliteDriver(db);
  const repository = new SqliteRepository(driver);
  const kvStorage = options?.kvStorage ?? createMemoryKeyValueStorage();
  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });
  const bookSourceStore = new LocalBookSourceStore({
    storage: createMemoryKeyValueStorage(),
  });
  const offlineCoach = new LocalOfflineCoach();

  const runtime = createAppRuntime({
    requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
    platform: 'web',
    repository,
    secretStore,
    endpointConfigStore,
    bookSourceStore,
    offlineCoach,
    audioBridge: null,
    bookSourceFetch: options?.bookSourceFetch,
    resolveVoiceProvider: options?.resolveVoiceProvider,
    clock: createFixedClock(),
  });

  setAppRuntimeForTests(runtime);
  setAppPreferencesStorageForTests(kvStorage);
  resetAppStoreForTests();

  return { runtime, repository, kvStorage, db };
}

afterEach(() => {
  resetAppStoreForTests();
  setAppPreferencesStorageForTests(null);
  resetAppRuntimeForTests();
  vi.restoreAllMocks();
});

describe('v5.1 Wave 2 — 统一双入口导入、原子切换、每轮独立 turnId 与到期卡轮换回归测试', () => {
  it('1. 双入口 100% 一致：importBookFromBookSource 与 ensureCatalogBookReadyForDialogue 产出完全一致的章数/节数/分类/仅本机，且跳过版权页与 <30 字过渡页，支持私有源鉴权封面缓存与降级', async () => {
    const epubBytes = buildMultiChapterTestEpub({
      title: '非暴力沟通实战版',
      author: '马歇尔',
      embedPngCover: true,
    });
    const epubSha = await computeSha256Hex(epubBytes);

    const catalogBook: BookSourceBookItem = {
      id: 'nvc-epub-144',
      code: '144',
      title: '非暴力沟通实战版',
      author: '马歇尔',
      categoryId: 'cat-empathy',
      dimension: 'empathy',
      format: 'epub',
      path: './books/144-nvc.epub',
      sizeBytes: epubBytes.byteLength,
      sha256: epubSha,
      coverPath: '144.png',
    };

    const catalog: BookSourceCatalog = {
      schemaVersion: 1,
      sourceName: '私有书城',
      updatedAt: FIXED_NOW,
      basePath: './books/',
      coversBasePath: './covers/',
      coversIndexPath: './covers.json',
      categories: [
        { id: 'cat-empathy', label: '高情商沟通', dimension: 'empathy' },
      ],
      books: [catalogBook],
    };

    const coversIndex: BookSourceCoversIndex = {
      schemaVersion: 1,
      updatedAt: FIXED_NOW,
      basePath: './covers/',
      covers: {
        '144': { path: '144.png', sizeBytes: FAKE_PNG_BYTES.byteLength },
      },
    };

    let coverFetchStatus = 200;
    const createMockFetch = (): BookSourceFetchLike => async (url, init) => {
      if (url.endsWith('catalog.json')) {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('covers.json')) {
        return new Response(JSON.stringify(coversIndex), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('144-nvc.epub')) {
        return new Response(Buffer.from(epubBytes), {
          status: 200,
          headers: { 'content-type': 'application/epub+zip' },
        });
      }
      if (url.endsWith('144.png')) {
        const headers = new Headers(init?.headers);
        if (headers.get('authorization') !== 'Bearer secret-token-v51') {
          return new Response('unauthorized', { status: 401 });
        }
        if (coverFetchStatus !== 200) {
          return new Response('cover error', { status: coverFetchStatus });
        }
        return new Response(Buffer.from(FAKE_PNG_BYTES), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    // 入口 A：「加入书架」importBookFromBookSource（独立内存库 1）
    setupStoreEnv({ bookSourceFetch: createMockFetch() });
    await useAppStore.getState().bootstrap(TODAY);
    const savedSourceA = await useAppStore.getState().saveBookSource({
      name: '私有书城A',
      catalogUrl: 'https://private-books.example.com/catalog.json',
      authType: 'bearer',
      secret: 'secret-token-v51',
    });
    expect(savedSourceA).not.toBeNull();
    await useAppStore.getState().loadBookSourceCatalog(savedSourceA!.id);

    const resShelf = await importBookFromBookSource({
      sourceId: savedSourceA!.id,
      book: catalogBook,
    });
    expect(resShelf.ok).toBe(true);
    expect(resShelf.alreadyImported).toBe(false);
    expect(resShelf.bookId).toBe(
      `booksource:${savedSourceA!.id}:${catalogBook.id}`
    );

    const bookA = useAppStore.getState().getBookById(resShelf.bookId!);
    expect(bookA).not.toBeNull();
    const cardsA = bookA!.chapters.flatMap((ch) => ch.cards);
    // 私有鉴权同源封面已转为本地 Data URI 缓存
    expect(bookA!.coverUri?.startsWith('data:image/png;base64,')).toBe(true);

    // 重复导入幂等：直接返回 alreadyImported: true 且不覆盖用户笔记
    await useAppStore
      .getState()
      .saveKnowledgeNote(cardsA[0]!.id, '保留我的读书批注');
    const resShelfAgain = await useAppStore.getState().importBookFromBookSource({
      sourceId: savedSourceA!.id,
      book: catalogBook,
    });
    expect(resShelfAgain.ok).toBe(true);
    expect(resShelfAgain.alreadyImported).toBe(true);
    const noteAfterReimport = useAppStore
      .getState()
      .knowledgeItems.find((k) => k.id === cardsA[0]!.id)?.userNote;
    expect(noteAfterReimport).toBe('保留我的读书批注');

    // 验证 previewDocumentImport 即使误传 rawText 仍优先保留 EPUB 原始目录章节结构
    const previewWithAccidentalRawText = await useAppStore
      .getState()
      .previewDocumentImport({
        title: catalogBook.title,
        rawText: '误传的一段纯文本',
        fileName: '144-nvc.epub',
        mimeType: 'application/epub+zip',
        bytes: epubBytes,
        dimension: 'empathy',
        localOnly: true,
      });
    expect(previewWithAccidentalRawText.totalRealChapters).toBe(
      bookA!.chapters.length
    );
    expect(previewWithAccidentalRawText.cards.length).toBe(cardsA.length);

    // 入口 B：「用这本对话」ensureCatalogBookReadyForDialogue（独立内存库 2，同时验证封面请求失败时降级 EPUB 内嵌封面）
    coverFetchStatus = 500;
    setupStoreEnv({ bookSourceFetch: createMockFetch() });
    await useAppStore.getState().bootstrap(TODAY);
    const savedSourceB = await useAppStore.getState().saveBookSource({
      name: '私有书城B',
      catalogUrl: 'https://private-books.example.com/catalog.json',
      authType: 'bearer',
      secret: 'secret-token-v51',
    });
    expect(savedSourceB).not.toBeNull();
    await useAppStore.getState().loadBookSourceCatalog(savedSourceB!.id);

    const resDialogue = await useAppStore
      .getState()
      .ensureCatalogBookReadyForDialogue(savedSourceB!.id, catalogBook);
    expect(resDialogue.ok).toBe(true);
    expect(resDialogue.bookId).toBe(
      `booksource:${savedSourceB!.id}:${catalogBook.id}`
    );

    const bookB = useAppStore.getState().getBookById(resDialogue.bookId!);
    expect(bookB).not.toBeNull();
    const cardsB = bookB!.chapters.flatMap((ch) => ch.cards);

    // 核心断言：双入口产出的章数、节数、分类、localOnly 100% 完全一致！
    expect(bookB!.chapters.length).toBe(bookA!.chapters.length);
    expect(bookB!.totalCards).toBe(bookA!.totalCards);
    expect(bookB!.dimension).toBe('empathy');
    expect(bookB!.dimension).toBe(bookA!.dimension);
    expect(cardsB.every((c) => c.localOnly === true)).toBe(true);
    expect(cardsA.every((c) => c.localOnly === true)).toBe(true);
    expect(bookB!.privacyScope).toBe(bookA!.privacyScope);
    // 私有源封面拉取 500 失败后优雅降级到 EPUB 内嵌图 Data URI
    expect(bookB!.coverUri?.startsWith('data:image/png;base64,')).toBe(true);

    // 核心断言：选中的首节绝不是「版权信息」也绝不是仅 12 字的「第一部分」，正文非空白长度 >= 30 字
    const pickedCard = cardsB.find((c) => c.id === resDialogue.cardId);
    expect(pickedCard).toBeDefined();
    expect(pickedCard!.chapterTitle).toContain('第一章');
    const nonWsBody = (
      pickedCard!.rawSourceText ||
      pickedCard!.coreMechanism ||
      pickedCard!.summary ||
      ''
    ).replace(/\s+/g, '');
    expect(nonWsBody.length).toBeGreaterThanOrEqual(30);
  });

  it('2. 同书换章清旧选段 & 切仅本机章节立即关闭旧在线通道且后续发言绝不进入旧在线通道', async () => {
    let onlineCloseCount = 0;
    const onlineSentTexts: string[] = [];
    const onlineSentAudio: string[] = [];

    const mockOnlineProvider: VoiceProvider = {
      transport: 'turn_audio',
      async connect(config: VoiceConnectConfig) {
        const handle: VoiceSessionHandle = {
          transport: 'turn_audio',
          sendAudioChunk(pcm16Base64: string) {
            onlineSentAudio.push(pcm16Base64);
          },
          sendToolResponse() {},
          async sendTextTurn(text: string) {
            onlineSentTexts.push(text);
            config.onTranscript('user', text);
            config.onTranscript('assistant', `在线回复：${text}`);
            config.onTurnComplete?.();
          },
          interrupt() {},
          async close() {
            onlineCloseCount += 1;
          },
        };
        return handle;
      },
    };

    const env = setupStoreEnv({
      resolveVoiceProvider: async () => ({
        provider: mockOnlineProvider,
        transport: 'turn_audio' as const,
        endpointId: 'mock-online-ep',
      }),
    });
    await useAppStore.getState().bootstrap(TODAY);

    // 合成一本书：第 1 章「星光茶杯」（公开）+ 第 2 章「蓝莓钟表」（localOnly: true）
    const ch1Card = createTestCard({
      id: 'card-synth-ch1',
      bookId: 'book-synth',
      bookTitle: '双章隐私测试书',
      chapterId: 'book-synth-ch-1',
      chapterIndex: 1,
      chapterTitle: '第一章 · 星光茶杯',
      title: '星光茶杯观察法',
      summary: '星光茶杯代表温和开场与具象事实陈述。',
      rawSourceText: '星光茶杯观察法强调在对话前十秒先陈述镜头拍下的事实细节。',
      localOnly: false,
    });
    const ch2Card = createTestCard({
      id: 'card-synth-ch2',
      bookId: 'book-synth',
      bookTitle: '双章隐私测试书',
      chapterId: 'book-synth-ch-2',
      chapterIndex: 2,
      chapterTitle: '第二章 · 蓝莓钟表',
      title: '蓝莓钟表私密清单',
      summary: '蓝莓钟表是仅供本机离线练习的私密边界策略。',
      rawSourceText: '蓝莓钟表私密清单记录个人敏感边界，仅限本机离线练习严禁外发。',
      localOnly: true,
    });
    await env.repository.knowledgeRepo.upsertItem(ch1Card);
    await env.repository.knowledgeRepo.upsertItem(ch2Card);
    await useAppStore.getState().reloadKnowledge();

    // 2A：使用第 3 参数 options.boundPassage 原子绑定第 1 章目标与选段
    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId: 'book-synth',
        bookTitle: '双章隐私测试书',
        chapterId: 'book-synth-ch-1',
        chapterTitle: '第一章 · 星光茶杯',
        cardId: 'card-synth-ch1',
      },
      'section_only',
      {
        boundPassage: {
          passage: '星光茶杯专属选段：先说事实再说感受。',
          bookId: 'book-synth',
          bookTitle: '双章隐私测试书',
          chapterId: 'book-synth-ch-1',
          chapterTitle: '第一章 · 星光茶杯',
          cardId: 'card-synth-ch1',
          paragraphIndex: 0,
          localOnly: false,
        },
      }
    );
    expect(useAppStore.getState().activePracticePassage?.passage).toContain(
      '星光茶杯专属选段'
    );

    // 在公开第 1 章启动在线 turn_audio 会话
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: 'book-synth',
      bookTitle: '双章隐私测试书',
      chapterId: 'book-synth-ch-1',
      chapterTitle: '第一章 · 星光茶杯',
      cardId: 'card-synth-ch1',
      loadedKnowledgeIds: ['card-synth-ch1'],
      bookScope: 'section_only',
      transport: 'turn_audio',
    });
    expect(useAppStore.getState().activeVoiceSessionId).toBeTruthy();
    expect(useAppStore.getState().voiceTransport).toBe('turn_audio');

    await useAppStore.getState().sendVoiceText('星光茶杯怎么用？');
    expect(onlineSentTexts).toHaveLength(1);
    expect(onlineSentTexts[0]).toContain('星光茶杯怎么用？');
    expect(onlineSentTexts[0]).toContain('星光茶杯观察法');
    const latestUserBubble2A = useAppStore
      .getState()
      .voiceTranscript.filter((m) => m.role === 'user')
      .at(-1);
    expect(latestUserBubble2A?.text).toBe('星光茶杯怎么用？');

    // 2B：同书切到 localOnly 第 2 章「蓝莓钟表」（未传新 boundPassage）
    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId: 'book-synth',
        bookTitle: '双章隐私测试书',
        chapterId: 'book-synth-ch-2',
        chapterTitle: '第二章 · 蓝莓钟表',
        cardId: 'card-synth-ch2',
      },
      'section_only'
    );

    const afterSwitch = useAppStore.getState();
    // 同书换章必须自动清空旧选段与旧转写，且目标完整指向第 2 章
    expect(afterSwitch.activePracticePassage).toBeNull();
    expect(afterSwitch.pendingPracticePassage).toBeNull();
    expect(afterSwitch.voiceChapterId).toBe('book-synth-ch-2');
    expect(afterSwitch.voiceChapterTitle).toBe('第二章 · 蓝莓钟表');
    expect(afterSwitch.selectedKnowledgeId).toBe('card-synth-ch2');
    expect(afterSwitch.voiceTranscript).toEqual([]);
    expect(afterSwitch.lastTurnGrounding).toBeNull();

    // 旧在线会话必须立即关闭、transport 置空、仅本机强制离线标志就位
    expect(onlineCloseCount).toBeGreaterThanOrEqual(1);
    expect(afterSwitch.activeVoiceSessionId).toBeNull();
    expect(afterSwitch.voiceTransport).toBeNull();
    expect(afterSwitch.voiceForcedOfflineForLocalOnly).toBe(true);
    expect(afterSwitch.voiceLocalOnlyNotice).toContain('仅本机');

    // 后续任何发言/音频发送绝不能进入旧在线通道！
    const blockedReply = await useAppStore
      .getState()
      .sendVoiceText('蓝莓钟表里的私密边界内容');
    expect(blockedReply).toBeNull();
    useAppStore.getState().sendVoiceAudioChunk('AAAA');
    expect(onlineSentTexts).toHaveLength(1);
    expect(onlineSentTexts[0]).toContain('星光茶杯怎么用？');
    expect(onlineSentTexts[0]).not.toContain('蓝莓钟表');
    expect(onlineSentAudio).toEqual([]);
  });

  it('3. 跨书切换不串旧书复盘：A 书会话切 B 书时先按 A 书原范围结束旧会话，绝不先改旧会话范围为 B 书', async () => {
    const env = setupStoreEnv();
    await useAppStore.getState().bootstrap(TODAY);

    await env.repository.knowledgeRepo.upsertItem(
      createTestCard({
        id: 'card-cross-a',
        bookId: 'book-cross-a',
        bookTitle: '翡翠倾听手册',
        chapterId: 'book-cross-a-ch-1',
        chapterTitle: '第一章 · 翡翠倾听',
        title: '翡翠倾听三步法',
        summary: '翡翠倾听强调先复述情绪再核对事实。',
        rawSourceText: '翡翠倾听三步法：点头、复述情绪、确认对方期待。',
      })
    );
    await env.repository.knowledgeRepo.upsertItem(
      createTestCard({
        id: 'card-cross-b',
        bookId: 'book-cross-b',
        bookTitle: '黑曜石谈判宝典',
        chapterId: 'book-cross-b-ch-1',
        chapterTitle: '第一章 · 黑曜石锚定',
        title: '黑曜石报价锚定',
        summary: '黑曜石报价锚定用于在薪资谈判中守住底线。',
        rawSourceText: '黑曜石报价锚定：先给区间上限再拆解价值依据。',
      })
    );
    await useAppStore.getState().reloadKnowledge();

    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId: 'book-cross-a',
        bookTitle: '翡翠倾听手册',
        chapterId: 'book-cross-a-ch-1',
        chapterTitle: '第一章 · 翡翠倾听',
        cardId: 'card-cross-a',
      },
      'book_only'
    );
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: 'book-cross-a',
      bookTitle: '翡翠倾听手册',
      chapterId: 'book-cross-a-ch-1',
      chapterTitle: '第一章 · 翡翠倾听',
      cardId: 'card-cross-a',
      loadedKnowledgeIds: ['card-cross-a'],
      bookScope: 'book_only',
      transport: 'device_speech',
    });
    const sessionAId = useAppStore.getState().activeVoiceSessionId!;
    expect(sessionAId).toBeTruthy();

    await useAppStore
      .getState()
      .sendVoiceText('你总是打断我说话，我觉得很委屈，能不能听我讲完？');

    const setScopeSpy = vi.spyOn(
      env.runtime.services.voice,
      'setSessionBookScope'
    );
    const finishSpy = vi.spyOn(
      env.runtime.services.voice,
      'finishVoiceSession'
    );

    // 切到 B 书
    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId: 'book-cross-b',
        bookTitle: '黑曜石谈判宝典',
        chapterId: 'book-cross-b-ch-1',
        chapterTitle: '第一章 · 黑曜石锚定',
        cardId: 'card-cross-b',
      },
      'book_only'
    );

    // 严禁在结束 A 书会话前调用 setSessionBookScope 把旧会话范围改成 B 书！
    const mutatedOldSessionToB = setScopeSpy.mock.calls.some(
      ([sid, scopeArg]) =>
        sid === sessionAId && scopeArg.scopedBookId === 'book-cross-b'
    );
    expect(mutatedOldSessionToB).toBe(false);
    expect(finishSpy).toHaveBeenCalledTimes(1);

    // 核验 A 书旧会话落库记录与复盘推荐卡绝不含 B 书卡片
    const finishedA = useAppStore.getState().lastFinishedVoiceSession;
    expect(finishedA?.id).toBe(sessionAId);
    expect(finishedA?.citedKnowledgeIds ?? []).not.toContain('card-cross-b');
    const recId = finishedA?.review?.recommendedKnowledgeId ?? null;
    expect(recId).not.toBe('card-cross-b');
    const reviewJson = JSON.stringify(finishedA?.review ?? {});
    expect(reviewJson).not.toContain('黑曜石');

    // 新状态已原子切换到 B 书
    expect(useAppStore.getState().voiceBookId).toBe('book-cross-b');
    expect(useAppStore.getState().lastScopedBookTarget?.bookId).toBe(
      'book-cross-b'
    );
    expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
  });

  it('4. 先检索后回复 + 每轮独立 turnId + 第 2 轮缺失用户转写绝不跨轮借用第 1 轮问题与引用', async () => {
    const callOrder: string[] = [];
    let capturedConfig: VoiceConnectConfig | null = null;

    const mockLiveProvider: VoiceProvider = {
      transport: 'turn_audio',
      async connect(config: VoiceConnectConfig) {
        capturedConfig = config;
        return {
          transport: 'turn_audio',
          sendAudioChunk() {},
          sendToolResponse() {},
          async sendTextTurn(text: string) {
            callOrder.push('sendTextTurn');
            config.onTranscript('user', text);
            config.onTranscript('assistant', `已收到你的问题：${text}`);
            config.onTurnComplete?.();
          },
          interrupt() {},
          async close() {},
        };
      },
    };

    const env = setupStoreEnv({
      resolveVoiceProvider: async () => ({
        provider: mockLiveProvider,
        transport: 'turn_audio' as const,
        endpointId: 'mock-turn-ep',
      }),
    });
    await useAppStore.getState().bootstrap(TODAY);

    await env.repository.knowledgeRepo.upsertItem(
      createTestCard({
        id: 'card-turn-grounding-a',
        bookId: 'book-grounding',
        bookTitle: '共情回应专著',
        chapterId: 'book-grounding-ch-1',
        chapterTitle: '第一章 · 琥珀共情镜',
        title: '琥珀共情镜法则',
        summary: '琥珀共情镜法则帮助你在冲突中先稳住对方情绪。',
        rawSourceText: '琥珀共情镜法则的核心是先用温和语调映照对方核心感受。',
      })
    );
    await useAppStore.getState().reloadKnowledge();

    const origResolve = env.runtime.services.voice.resolveTurnGrounding.bind(
      env.runtime.services.voice
    );
    vi.spyOn(
      env.runtime.services.voice,
      'resolveTurnGrounding'
    ).mockImplementation(async (input) => {
      callOrder.push('resolveTurnGrounding');
      return origResolve(input);
    });

    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: 'book-grounding',
      bookTitle: '共情回应专著',
      chapterId: 'book-grounding-ch-1',
      chapterTitle: '第一章 · 琥珀共情镜',
      cardId: 'card-turn-grounding-a',
      loadedKnowledgeIds: ['card-turn-grounding-a'],
      bookScope: 'book_only',
      transport: 'turn_audio',
    });

    // 第 1 轮：文字提交 -> 必须先 resolveTurnGrounding 再 sendTextTurn
    await useAppStore.getState().sendVoiceText('请讲一下琥珀共情镜法则');
    expect(callOrder.slice(0, 2)).toEqual([
      'resolveTurnGrounding',
      'sendTextTurn',
    ]);

    const afterTurn1 = useAppStore.getState();
    const turn1User = afterTurn1.voiceTranscript.find((e) => e.role === 'user');
    const turn1Assistant = afterTurn1.voiceTranscript
      .filter((e) => e.role === 'assistant')
      .at(-1);
    expect(turn1User?.turnId).toBeTruthy();
    expect(turn1Assistant?.turnId).toBe(turn1User?.turnId);
    expect(turn1Assistant?.turnGrounding?.status).toBe('grounded');
    expect(turn1Assistant?.turnGrounding?.citations[0]?.cardId).toBe(
      'card-turn-grounding-a'
    );

    // 第 2 轮：纯音频无用户文字转写（仅收到助手回复 + onTurnComplete）
    expect(capturedConfig).not.toBeNull();
    capturedConfig!.onTranscript(
      'assistant',
      '好的，我听到了你的语气，我们继续围绕刚才的情景练一句。'
    );
    capturedConfig!.onTurnComplete?.();

    const afterTurn2 = useAppStore.getState();
    const assistantsAfter2 = afterTurn2.voiceTranscript.filter(
      (e) => e.role === 'assistant'
    );
    const turn2Assistant = assistantsAfter2.at(-1);
    expect(turn2Assistant?.turnId).toBeTruthy();
    expect(turn2Assistant?.turnId).not.toBe(turn1Assistant?.turnId);
    expect(turn2Assistant?.turnGrounding?.status).toBe('scenario_only');
    expect(turn2Assistant?.turnGrounding?.citations).toEqual([]);
    expect(afterTurn2.lastTurnGrounding?.status).toBe('scenario_only');
    expect(afterTurn2.lastTurnGrounding?.citations).toEqual([]);

    // 第 3 轮：仅有占位符转写（无有效文字）也绝不跨过第 2 轮助手消息借用第 1 轮问题
    capturedConfig!.onTranscript('user', '（语音发言）');
    capturedConfig!.onTranscript(
      'assistant',
      '这段录音未能识别出文字，你可以直接用文字补充一句。'
    );
    capturedConfig!.onTurnComplete?.();

    const afterTurn3 = useAppStore.getState();
    const turn3Assistant = afterTurn3.voiceTranscript
      .filter((e) => e.role === 'assistant')
      .at(-1);
    expect(turn3Assistant?.turnId).toBeTruthy();
    expect(turn3Assistant?.turnId).not.toBe(turn1Assistant?.turnId);
    expect(turn3Assistant?.turnGrounding?.status).toBe('scenario_only');
    expect(turn3Assistant?.turnGrounding?.citations).toEqual([]);
  });

  it('5. 3 张到期卡无新卡连续换题真正轮换（A → B → C → A），单张到期卡时温和提示无假成功', async () => {
    const env = setupStoreEnv();
    await useAppStore.getState().bootstrap(TODAY);

    // 把内置新卡全部置为 mastered 且未到期，制造「仅剩 3 张到期卡、0 张新卡」的真实场景
    const existingAll = await env.repository.knowledgeRepo.listItems();
    for (const item of existingAll) {
      await env.repository.knowledgeRepo.upsertItem({
        ...item,
        mastery: 'mastered',
        nextReviewAt: '2027-01-15',
      });
    }

    const dueIds = ['due-only-a', 'due-only-b', 'due-only-c'];
    for (let i = 0; i < dueIds.length; i += 1) {
      await env.repository.knowledgeRepo.upsertItem(
        createTestCard({
          id: dueIds[i]!,
          title: `到期复习卡_${i + 1}`,
          mastery: 'learning',
          nextReviewAt: `2026-12-1${5 + i}`,
          reviewCount: i + 1,
        })
      );
    }

    await useAppStore.getState().refreshAll(TODAY);

    const pickPrimary = () => {
      const q = useAppStore.getState().dailyStudyQueue;
      return (
        q.find((r) => r.kind === 'review') ??
        q.find((r) => r.kind === 'new') ??
        q[0] ??
        null
      );
    };

    const first = pickPrimary();
    expect(first?.kind).toBe('review');
    expect(first?.item.id).toBe('due-only-a');

    await useAppStore.getState().shuffleTodayStudyCard();
    const second = pickPrimary();
    expect(second?.item.id).toBe('due-only-b');

    await useAppStore.getState().shuffleTodayStudyCard();
    const third = pickPrimary();
    expect(third?.item.id).toBe('due-only-c');

    // 连续 3 次展示各不相同（A → B → C）
    expect(new Set([first?.item.id, second?.item.id, third?.item.id]).size).toBe(
      3
    );

    // 第 3 次换题绕回 A（不原地停留 C）
    await useAppStore.getState().shuffleTodayStudyCard();
    const fourth = pickPrimary();
    expect(fourth?.item.id).toBe('due-only-a');

    // 单卡场景：只保留 1 张到期卡，换题绝不弹出虚假「已换一篇」成功提示
    await env.repository.knowledgeRepo.upsertItem(
      createTestCard({
        id: 'due-only-b',
        title: '到期复习卡_2',
        mastery: 'mastered',
        nextReviewAt: '2027-01-15',
      })
    );
    await env.repository.knowledgeRepo.upsertItem(
      createTestCard({
        id: 'due-only-c',
        title: '到期复习卡_3',
        mastery: 'mastered',
        nextReviewAt: '2027-01-15',
      })
    );
    await useAppStore.getState().refreshAll(TODAY);
    expect(pickPrimary()?.item.id).toBe('due-only-a');

    await useAppStore.getState().shuffleTodayStudyCard();
    expect(pickPrimary()?.item.id).toBe('due-only-a');
    const latestToast = useAppStore.getState().toast?.message ?? '';
    expect(latestToast).toContain('当前只有这一张待复习卡片');
    expect(latestToast).not.toContain('已换一篇');
    expect(latestToast).not.toContain('已为你换一题');
  });

  it('6. voiceSpeechCapability 在初始化与 bootstrap 后正确暴露语音识别能力自检状态', async () => {
    setupStoreEnv();
    const initialCap = useAppStore.getState().voiceSpeechCapability;
    expect(initialCap).toEqual(getSpeechRecognitionCapability());
    expect(['web_speech', 'native_stt', 'record_only']).toContain(
      initialCap.mode
    );
    expect(typeof initialCap.supported).toBe('boolean');
    expect(initialCap.label.trim().length).toBeGreaterThan(0);
    expect(initialCap.detail.trim().length).toBeGreaterThan(0);

    await useAppStore.getState().bootstrap(TODAY);
    const afterBootstrapCap = useAppStore.getState().voiceSpeechCapability;
    expect(afterBootstrapCap).toEqual(getSpeechRecognitionCapability());
  });
});
