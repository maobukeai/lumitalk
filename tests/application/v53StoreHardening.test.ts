import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
  type AppRuntime,
} from '../../src/bootstrap';
import type { DialogueScenarioTemplate } from '../../src/content/dialogueScenarios';
import type {
  BookSourceBookItem,
  BookSourceCatalog,
  KnowledgeItem,
} from '../../src/domain/types';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import { DeviceSpeechVoiceProvider } from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';
import { TurnAudioVoiceProvider } from '../../src/infrastructure/voice/turnAudioVoiceProvider';
import { base64ToPcm16, pcm16ToBase64 } from '../../src/infrastructure/voice/webAudioBridge';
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
} from '../../src/ports/voiceProvider';
import { voiceClipRecorder } from '../../src/platform/voiceClipRecorder';
import {
  pickFirstContentCardForBook,
  resetAppStoreForTests,
  setAppPreferencesStorageForTests,
  useAppStore,
} from '../../src/state/useAppStore';

const FIXED_NOW = '2026-12-19T10:00:00.000Z';
const TODAY = '2026-12-19';

function createFixedClock(iso = FIXED_NOW): () => Date {
  return () => new Date(iso);
}

// ---------------------------------------------------------------------------
// 极简合法 ZIP / 多章 EPUB 构造器（零外部依赖）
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

const VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02,
  0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
]);

function buildCopyrightPlusThreeChapterEpub(
  title = '非暴力沟通',
  author = '马歇尔·卢森堡'
): Uint8Array {
  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cip" href="Text/cip.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch1" href="Text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="Text/ch2.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="Text/ch3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="nav"/>
    <itemref idref="cip"/>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
</package>`;

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>目录</title></head>
  <body>
    <nav epub:type="toc">
      <ol>
        <li><a href="Text/cip.xhtml">版权信息</a></li>
        <li><a href="Text/ch1.xhtml">第一章 区分观察与评论</a></li>
        <li><a href="Text/ch2.xhtml">第二章 体会和表达感受</a></li>
        <li><a href="Text/ch3.xhtml">第三章 提出具体可执行的请求</a></li>
      </ol>
    </nav>
  </body>
</html>`;

  const makeCh = (heading: string, body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>${heading}</title></head>
  <body><h1>${heading}</h1><p>${body}</p></body>
</html>`;

  return buildZipBytes([
    { name: 'mimetype', content: 'application/epub+zip', compress: false },
    { name: 'META-INF/container.xml', content: containerXml, compress: true },
    { name: 'OEBPS/content.opf', content: contentOpf, compress: true },
    { name: 'OEBPS/nav.xhtml', content: navXhtml, compress: true },
    {
      name: 'OEBPS/Text/cip.xhtml',
      content: makeCh(
        '版权信息',
        '图书在版编目（CIP）数据：非暴力沟通 / 马歇尔·卢森堡著；华夏出版社 2021 年第 1 版第 1 次印刷。ISBN 978-7-5080-9999-9。字数 180 千字。版权所有，翻印必究。'
      ),
      compress: true,
    },
    {
      name: 'OEBPS/Text/ch1.xhtml',
      content: makeCh(
        '第一章 区分观察与评论',
        '不带评论的观察是人类智力的最高形式。当我们把观察和评论混为一谈，别人就会倾向于听到批评并产生抵触情绪。请用像摄像机一样具体的镜头语言描述客观事实，避免泛化标签。'
      ),
      compress: true,
    },
    {
      name: 'OEBPS/Text/ch2.xhtml',
      content: makeCh(
        '第二章 体会和表达感受',
        '表达脆弱和真实感受有助于化解冲突。注意区分感受与想法，说出我感到失望、紧张或欣喜，而不是我感觉你不在乎我，这样更容易建立深度连接与彼此信任。'
      ),
      compress: true,
    },
    {
      name: 'OEBPS/Text/ch3.xhtml',
      content: makeCh(
        '第三章 提出具体可执行的请求',
        '使用正向、具体的行动语言提出请求，避免模糊抽象的愿望。如果对方拒绝，我们依然保持尊重与好奇，区分请求与命令的边界，让协作成为自愿的礼物。'
      ),
      compress: true,
    },
  ]);
}

function makeCard(
  overrides: Partial<KnowledgeItem> & { id: string; title: string }
): KnowledgeItem {
  const { id, title, ...rest } = overrides;
  return {
    id,
    title,
    dimension: 'empathy',
    source: 'user',
    sourceLabel: '测试书目',
    summary: `${title}的核心摘要说明与实战方法。`,
    coreMechanism: `${title}的核心机制：通过清晰结构让对方感到被理解与尊重。`,
    commonPitfall: '容易直接贴标签或急着讲道理。',
    mantra: '先观察事实，再表达感受与具体请求。',
    exampleDialogue:
      '示范：刚才开会晚了十分钟，我有点担心进度，下次我们提前五分钟同步好吗？',
    userNote: '',
    mastery: 'new',
    nextReviewAt: null,
    reviewCount: 0,
    bookmarked: false,
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    rawSourceText: `${title}：这是一段超过八十个字的真实正文内容，用于验证晴语知识库在检索、对话引用、首章挑选与结构升级场景中的完整行为逻辑与边界保护机制，确保每一轮都能提供真实可靠的原书依据。`,
    sourceGroupId: null,
    sectionTitle: title,
    sectionIndex: 0,
    contentHash: `hash-${id}`,
    lastReviewedDate: null,
    localOnly: false,
    bookId: 'book-default',
    bookTitle: '测试书目',
    bookAuthor: '测试作者',
    bookCoverColor: '#2F8F6B',
    chapterId: 'book-default-ch-1',
    chapterIndex: 1,
    chapterTitle: title,
    lifeCase: '',
    ...rest,
  };
}

interface TestEnv {
  runtime: AppRuntime;
  repository: SqliteRepository;
  storage: KeyValueStorage;
  prefsStorage: KeyValueStorage;
  endpointStore: LocalEndpointConfigStore;
  secretStore: MemorySecretStore;
  bookSourceStore: LocalBookSourceStore;
}

async function setupEnv(options?: {
  resolveVoiceProvider?: VoiceProviderResolver;
  bookSourceFetch?: BookSourceFetchLike;
  prefsStorage?: KeyValueStorage;
  audioBridge?: AppRuntime['audioBridge'];
  platform?: AppRuntime['platform'];
}): Promise<TestEnv> {
  const db = new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  await repository.initialize();

  const storage = createMemoryKeyValueStorage();
  const prefsStorage = options?.prefsStorage ?? createMemoryKeyValueStorage();
  const endpointStore = new LocalEndpointConfigStore({ storage });
  const secretStore = new MemorySecretStore();
  const bookSourceStore = new LocalBookSourceStore({ storage });

  const runtime = createAppRuntime({
    repository,
    endpointConfigStore: endpointStore,
    secretStore,
    bookSourceStore,
    bookSourceFetch: options?.bookSourceFetch,
    defaultBookSource: null,
    resolveVoiceProvider: options?.resolveVoiceProvider,
    offlineCoach: new LocalOfflineCoach(),
    audioBridge: options?.audioBridge ?? null,
    clock: createFixedClock(),
    platform: options?.platform ?? 'web',
  });

  setAppPreferencesStorageForTests(prefsStorage);
  setAppRuntimeForTests(runtime);
  resetAppStoreForTests();

  return {
    runtime,
    repository,
    storage,
    prefsStorage,
    endpointStore,
    secretStore,
    bookSourceStore,
  };
}

async function seedOnlineVoiceEndpoint(env: TestEnv): Promise<void> {
  await env.endpointStore.saveEndpoint({
    id: 'ep-gemini-voice',
    name: 'Gemini 测试语音端点',
    providerId: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    requiresApiKey: true,
    isActive: true,
    updatedAt: FIXED_NOW,
  });
  await env.secretStore.setApiKey('ep-gemini-voice', 'test-voice-key-123');
  await env.endpointStore.saveVoicePreferences({
    channel: 'gemini_live',
    voiceEndpointId: 'ep-gemini-voice',
    allowUserNoteInVoiceTools: false,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  resetAppStoreForTests();
  setAppPreferencesStorageForTests(null);
  resetAppRuntimeForTests();
});

describe('v5.3.0 Store 核心加固回归测试（Wave 2）', () => {
  it('archives played OpenAI frames against the exact response and drops disabled audio', async () => {
    let callbacks: VoiceConnectConfig | undefined;
    const provider: VoiceProvider = {
      transport: 'openai_realtime',
      async connect(config) {
        callbacks = config;
        return {
          transport: 'openai_realtime',
          sendAudioChunk: vi.fn(),
          sendToolResponse: vi.fn(),
          interrupt: vi.fn(),
          close: async () => {},
        };
      },
    };
    const playTrackedAudioChunk = vi.fn(() => true);
    const env = await setupEnv({
      platform: 'android',
      audioBridge: {
        supportsPcmStreaming: true,
        startCapture: async () => {},
        setMuted: vi.fn(),
        playAudioChunk: vi.fn(),
        playTrackedAudioChunk,
        interruptPlayback: vi.fn(),
        close: async () => {},
      },
      resolveVoiceProvider: async () => ({ provider, endpointId: 'openai-archive-test' }),
    });
    await env.runtime.services.settings.saveVoiceEndpointConfig({
      id: 'openai-archive-test', providerId: 'openai-realtime', name: '档案测试',
      baseUrl: 'https://voice.example.test', model: 'gpt-realtime-2.1-mini',
      targetChannel: 'openai_realtime', apiKey: 'test-only-access-code',
    });
    await useAppStore.getState().bootstrap(TODAY);
    useAppStore.getState().setVoiceScreenFocused(true);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk', transport: 'openai_realtime', enableMicrophone: false,
    });
    expect(callbacks).toBeDefined();
    const call = callbacks!;
    const pcm = (sample: number) => pcm16ToBase64(new Int16Array(480).fill(sample));
    call.onAudioOut(pcm(123), 'r1');
    call.onTranscript('assistant', '第一段完整的转写', undefined, 'r1');
    call.onTurnComplete?.();
    call.onAudioOut(pcm(456), 'r2');
    call.onTranscript('assistant', '第二段不应被覆盖', undefined, 'r2');
    call.onTurnComplete?.();
    expect(useAppStore.getState().voiceTranscript.every((entry) => !entry.audioUri)).toBe(true);
    call.onAssistantPlayback?.('r1', 240, true);
    call.onAssistantPlayback?.('r2', 480, false);

    call.onAudioOut(pcm(789), 'r3');
    call.onTranscript('assistant', '关闭存储时仍保留文字', undefined, 'r3');
    call.onTurnComplete?.();
    await useAppStore.getState().saveVoicePreferences({ saveCallAudio: false });
    await useAppStore.getState().saveVoicePreferences({ saveCallAudio: true });
    call.onAudioOut(pcm(987), 'r3');
    call.onAssistantPlayback?.('r3', 960, false);

    const result = await useAppStore.getState().finishVoiceSession();
    const stored = await env.repository.voiceRepo.getSession(result!.session.id);
    const assistant = stored?.transcript.filter((entry) => entry.role === 'assistant') ?? [];
    expect(assistant.map((entry) => entry.text)).toEqual([
      '语音回应（播放已中断）', '第二段不应被覆盖', '关闭存储时仍保留文字',
    ]);
    const frames = (uri: string) => Array.from(base64ToPcm16(uri.split(',')[1]!).subarray(22));
    expect(frames(assistant[0]!.audioUri!)).toEqual(new Array(240).fill(123));
    expect(frames(assistant[1]!.audioUri!)).toEqual(new Array(480).fill(456));
    expect(assistant[2]!.audioUri).toBeUndefined();
  });

  // =========================================================================
  // P0-A：无损目录升级零丢数据 + 并发不覆盖 + 配额回滚 + 续聊同步 + #144 提示
  // =========================================================================

  it('P0-A-1：书签/已读零丢失、长批注零截断（含 3×933 字与超 4000 字溢出）、版权页绝不抢占正文数据，且升级后同步对话目标与场景', async () => {
    const epubBytes = buildCopyrightPlusThreeChapterEpub('非暴力沟通', '马歇尔·卢森堡');
    const epubSha = await computeSha256Hex(epubBytes);
    const catalogBook: BookSourceBookItem = {
      id: '144',
      code: '144',
      title: '非暴力沟通',
      author: '马歇尔·卢森堡',
      categoryId: 'cat-empathy',
      format: 'epub',
      path: 'books/nvc.epub',
      sha256: epubSha,
      sizeBytes: epubBytes.byteLength,
      chapterCount: 4,
      dimension: 'empathy',
    };
    const catalog: BookSourceCatalog = {
      schemaVersion: 1,
      sourceName: '经典书库',
      updatedAt: FIXED_NOW,
      basePath: '',
      categories: [{ id: 'cat-empathy', label: '高情商沟通', dimension: 'empathy' }],
      books: [catalogBook],
    };

    const mockFetch: BookSourceFetchLike = async (url) => {
      if (url.endsWith('/catalog.json')) {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/books/nvc.epub')) {
        return new Response(Buffer.from(epubBytes), {
          status: 200,
          headers: { 'Content-Type': 'application/epub+zip' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const env = await setupEnv({ bookSourceFetch: mockFetch });
    await useAppStore.getState().bootstrap(TODAY);
    await useAppStore.getState().saveBookSource({
      id: 'src-classic',
      name: '经典书库',
      catalogUrl: 'https://classic.example.com/catalog.json',
      authType: 'none',
    });
    await useAppStore.getState().loadBookSourceCatalog('src-classic');

    // 先构造旧版混乱结构的书（4 张无法按标题精确命中的合并旧卡，含 3×933 字长批注 + 第 4 张 1800 字超 4000 溢出批注）
    const bookId = 'booksource:src-classic:144';
    const note1 = `甲批注_${'观'.repeat(929)}`; // 933 字
    const note2 = `乙批注_${'感'.repeat(929)}`; // 933 字
    const note3 = `丙批注_${'需'.repeat(929)}`; // 933 字
    const note4 = `丁溢出批注_${'请'.repeat(1794)}`; // 1800 字 -> 合并后超过 4000 字
    expect(note1.length).toBe(933);
    expect(note2.length).toBe(933);
    expect(note3.length).toBe(933);
    expect(note4.length).toBe(1800);

    const legacyCards: KnowledgeItem[] = [
      makeCard({
        id: 'kb-old-m1',
        title: '旧合并段一',
        chapterTitle: '旧合并段一',
        chapterId: `${bookId}-ch-1`,
        chapterIndex: 1,
        bookId,
        bookTitle: '非暴力沟通',
        userNote: note1,
        bookmarked: true,
        rawSourceText: '这是旧版合并段一的独特旧文本内容，不包含新版段落字样，用于测试无匹配回迁。',
      }),
      makeCard({
        id: 'kb-old-m2',
        title: '旧合并段二',
        chapterTitle: '旧合并段二',
        chapterId: `${bookId}-ch-1`,
        chapterIndex: 1,
        bookId,
        bookTitle: '非暴力沟通',
        userNote: note2,
        bookmarked: true,
        rawSourceText: '这是旧版合并段二的独特旧文本内容，用于验证第二条 933 字长批注完整无截断。',
      }),
      makeCard({
        id: 'kb-old-m3',
        title: '旧合并段三',
        chapterTitle: '旧合并段三',
        chapterId: `${bookId}-ch-1`,
        chapterIndex: 1,
        bookId,
        bookTitle: '非暴力沟通',
        userNote: note3,
        bookmarked: false,
        rawSourceText: '这是旧版合并段三的独特旧文本内容，用于验证第三条 933 字长批注完整无截断。',
      }),
      makeCard({
        id: 'kb-old-m4',
        title: '旧合并段四',
        chapterTitle: '旧合并段四',
        chapterId: `${bookId}-ch-1`,
        chapterIndex: 1,
        bookId,
        bookTitle: '非暴力沟通',
        userNote: note4,
        bookmarked: false,
        rawSourceText: '这是旧版合并段四的独特旧文本内容，超过 4000 字上限后必须零截断落入 ReadingNoteItem。',
      }),
    ];
    await env.repository.knowledgeRepo.upsertItems(legacyCards);
    await useAppStore.getState().reloadKnowledge();

    // 记录旧版阅读进度（含已读、书签）与未命中划线笔记，以及旧版对话目标与选段
    await useAppStore.getState().saveBookReadingPosition({
      bookId,
      cardId: 'kb-old-m2',
      chapterIndex: 0,
      chapterTitle: '旧合并段二',
      scrollOffset: 240,
    });
    await useAppStore.getState().markBookCardRead(bookId, 'kb-old-m1');
    await useAppStore.getState().markBookCardRead(bookId, 'kb-old-m2');
    await useAppStore.getState().toggleBookCardBookmark(bookId, 'kb-old-m1');
    await useAppStore.getState().toggleBookCardBookmark(bookId, 'kb-old-m2');
    await useAppStore.getState().addReadingNote({
      bookId,
      bookTitle: '非暴力沟通',
      chapterIndex: 0,
      chapterTitle: '旧合并段三',
      cardId: 'kb-old-m3',
      passage: '旧划线原句摘录',
      note: '旧划线笔记必须挂到真实正文首卡而非版权页',
    });
    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId,
        bookTitle: '非暴力沟通',
        chapterId: `${bookId}-ch-1`,
        chapterTitle: '旧合并段二',
        cardId: 'kb-old-m2',
      },
      'section_only',
      {
        boundPassage: {
          passage: '旧版选段内容',
          bookId,
          bookTitle: '非暴力沟通',
          chapterId: `${bookId}-ch-1`,
          chapterTitle: '旧合并段二',
          cardId: 'kb-old-m2',
          paragraphIndex: 0,
          localOnly: false,
        },
      }
    );
    useAppStore.setState({ selectedKnowledgeId: 'kb-old-m2' });

    const res = await useAppStore.getState().upgradeImportedBookStructure({
      sourceId: 'src-classic',
      book: catalogBook,
    });
    expect(res.ok).toBe(true);
    expect(res.preservedNotes).toBe(4);
    expect(res.preservedBookmarks).toBe(2);

    const upgradedBook = useAppStore.getState().getBookById(bookId)!;
    const allNewCards = upgradedBook.chapters.flatMap((c) => c.cards);
    const cipCard = allNewCards.find((c) =>
      (c.chapterTitle || c.title).includes('版权')
    );
    const realAnchorPicked = pickFirstContentCardForBook(upgradedBook, {
      preferReadingProgress: false,
    });
    const realAnchor = allNewCards.find((c) => c.id === realAnchorPicked.cardId)!;
    expect(realAnchor.chapterTitle).toContain('第一章');

    // 版权页严禁被抢占写入书签或批注
    if (cipCard) {
      expect(cipCard.bookmarked).toBe(false);
      expect(cipCard.userNote).toBe('');
    }

    // 3×933 字长批注全部零截断保留在 realAnchor.userNote（<=4000 字）
    expect(realAnchor.userNote.length).toBeLessThanOrEqual(4000);
    expect(realAnchor.userNote).toContain(note1);
    expect(realAnchor.userNote).toContain(note2);
    expect(realAnchor.userNote).toContain(note3);
    expect(realAnchor.bookmarked).toBe(true);

    // 超 4000 字的第 4 条长批注零截断落入 readingNotes，保留原章名并注明回迁
    const notesAfter = useAppStore.getState().readingNotes;
    const overflowNote = notesAfter.find((n) => n.note === note4);
    expect(overflowNote).toBeDefined();
    expect(overflowNote!.cardId).toBe(realAnchor.id);
    expect(overflowNote!.chapterTitle).toBe('旧合并段四');
    expect(overflowNote!.passage).toContain('回迁');

    // 未命中划线笔记挂到 realAnchor.id，而非版权页，且保留原 chapterTitle
    const migratedHighlight = notesAfter.find(
      (n) => n.note === '旧划线笔记必须挂到真实正文首卡而非版权页'
    );
    expect(migratedHighlight).toBeDefined();
    expect(migratedHighlight!.cardId).toBe(realAnchor.id);
    expect(migratedHighlight!.chapterTitle).toBe('旧合并段三');

    // 书签与已读零丢失
    const progressAfter = useAppStore.getState().readingProgressByBook[bookId]!;
    expect(progressAfter.bookmarkedCardIds).toContain(realAnchor.id);
    expect(progressAfter.completedCardIds).toContain(realAnchor.id);
    if (cipCard) {
      expect(progressAfter.bookmarkedCardIds).not.toContain(cipCard.id);
      expect(progressAfter.completedCardIds).not.toContain(cipCard.id);
    }

    // 升级后对话目标、选段与 selectedKnowledgeId 全部同步指向新卡，不再指向已删除旧卡
    const stateAfter = useAppStore.getState();
    const newIdSet = new Set(allNewCards.map((c) => c.id));
    expect(newIdSet.has(stateAfter.selectedKnowledgeId!)).toBe(true);
    expect(newIdSet.has(stateAfter.lastScopedBookTarget!.cardId!)).toBe(true);
    expect(newIdSet.has(stateAfter.activePracticePassage!.cardId!)).toBe(true);
    expect(stateAfter.activeDialogueScenario).not.toBeNull();
  });

  it('P0-A-2：多端并发在下载期间将书设为 localOnly 并写入新批注/划线，提交前二次刷新绝不回滚覆盖', async () => {
    const epubBytes = buildCopyrightPlusThreeChapterEpub('非暴力沟通', '马歇尔·卢森堡');
    const epubSha = await computeSha256Hex(epubBytes);
    const catalogBook: BookSourceBookItem = {
      id: '144',
      code: '144',
      title: '非暴力沟通',
      author: '马歇尔·卢森堡',
      categoryId: 'cat-empathy',
      format: 'epub',
      path: 'books/nvc.epub',
      sha256: epubSha,
      sizeBytes: epubBytes.byteLength,
      chapterCount: 4,
      dimension: 'empathy',
    };
    const catalog: BookSourceCatalog = {
      schemaVersion: 1,
      sourceName: '经典书库',
      updatedAt: FIXED_NOW,
      basePath: '',
      categories: [{ id: 'cat-empathy', label: '高情商沟通', dimension: 'empathy' }],
      books: [catalogBook],
    };

    const bookId = 'booksource:src-classic:144';
    let onDownloadTriggered: (() => Promise<void>) | null = null;
    const mockFetch: BookSourceFetchLike = async (url) => {
      if (url.endsWith('/catalog.json')) {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/books/nvc.epub')) {
        if (onDownloadTriggered) {
          await onDownloadTriggered();
        }
        return new Response(Buffer.from(epubBytes), {
          status: 200,
          headers: { 'Content-Type': 'application/epub+zip' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const env = await setupEnv({ bookSourceFetch: mockFetch });
    await useAppStore.getState().bootstrap(TODAY);
    await useAppStore.getState().saveBookSource({
      id: 'src-classic',
      name: '经典书库',
      catalogUrl: 'https://classic.example.com/catalog.json',
      authType: 'none',
    });
    await useAppStore.getState().loadBookSourceCatalog('src-classic');

    // 初始该书为 localOnly: false
    const oldCard = makeCard({
      id: 'kb-concurrent-old',
      title: '第一章 区分观察与评论',
      chapterTitle: '第一章 区分观察与评论',
      chapterId: `${bookId}-ch-1`,
      chapterIndex: 1,
      bookId,
      bookTitle: '非暴力沟通',
      localOnly: false,
      userNote: '旧批注',
    });
    await env.repository.knowledgeRepo.upsertItem(oldCard);
    await useAppStore.getState().reloadKnowledge();

    // 在下载期间模拟另一端直接改写 IndexedDB/SQLite（设为 localOnly: true + 更新批注）并写入持久化划线笔记与书签
    onDownloadTriggered = async () => {
      await env.repository.knowledgeRepo.upsertItem({
        ...oldCard,
        localOnly: true,
        userNote: '另一端在下载期间新增的私密批注',
        bookmarked: true,
      });
      await env.prefsStorage.setItem(
        'lumitalk.v4.reading_notes.v1',
        JSON.stringify([
          {
            id: 'rnote-remote-tab',
            bookId,
            bookTitle: '非暴力沟通',
            chapterIndex: 0,
            chapterTitle: '第一章 区分观察与评论',
            cardId: 'kb-concurrent-old',
            passage: '跨标签页新增划线',
            note: '另一端并发写入的珍贵划线笔记',
            createdAt: FIXED_NOW,
          },
        ])
      );
      await env.prefsStorage.setItem(
        'lumitalk.v4.reading_progress.v1',
        JSON.stringify({
          [bookId]: {
            bookId,
            cardId: 'kb-concurrent-old',
            chapterIndex: 0,
            chapterTitle: '第一章 区分观察与评论',
            scrollOffset: 500,
            completedCardIds: ['kb-concurrent-old'],
            bookmarkedCardIds: ['kb-concurrent-old'],
            updatedAt: '2026-12-19T12:00:00.000Z',
          },
        })
      );
    };

    const res = await useAppStore.getState().upgradeImportedBookStructure({
      sourceId: 'src-classic',
      book: catalogBook,
    });
    expect(res.ok).toBe(true);
    expect(res.preservedNotes).toBe(1);
    expect(res.preservedBookmarks).toBe(1);

    const upgradedItems = (await env.repository.knowledgeRepo.listItems()).filter(
      (it) => it.bookId === bookId
    );
    expect(upgradedItems.length).toBeGreaterThanOrEqual(3);
    // 必须沿用下载期间另一端写入的 localOnly: true，绝不回滚为 false！
    expect(upgradedItems.every((it) => it.localOnly === true)).toBe(true);
    expect(
      upgradedItems.some((it) =>
        it.userNote.includes('另一端在下载期间新增的私密批注')
      )
    ).toBe(true);
    expect(
      useAppStore
        .getState()
        .readingNotes.some((n) => n.note === '另一端并发写入的珍贵划线笔记')
    ).toBe(true);
  });

  it('P0-A-3：配额不足（QuotaExceededError）存储失败时自动完整回滚数据库与内存态，且 #144 26章 vs 21章触发升级提示', async () => {
    const epubBytes = buildCopyrightPlusThreeChapterEpub('非暴力沟通', '马歇尔·卢森堡');
    const epubSha = await computeSha256Hex(epubBytes);
    const catalogBook: BookSourceBookItem = {
      id: '144',
      code: '144',
      title: '非暴力沟通',
      author: '马歇尔·卢森堡',
      categoryId: 'cat-empathy',
      format: 'epub',
      path: 'books/nvc.epub',
      sha256: epubSha,
      sizeBytes: epubBytes.byteLength,
      chapterCount: 26,
      dimension: 'empathy',
    };
    const catalog: BookSourceCatalog = {
      schemaVersion: 1,
      sourceName: '经典书库',
      updatedAt: FIXED_NOW,
      basePath: '',
      categories: [{ id: 'cat-empathy', label: '高情商沟通', dimension: 'empathy' }],
      books: [catalogBook],
    };

    const mockFetch: BookSourceFetchLike = async (url) => {
      if (url.endsWith('/catalog.json')) {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/books/nvc.epub')) {
        return new Response(Buffer.from(epubBytes), {
          status: 200,
          headers: { 'Content-Type': 'application/epub+zip' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const backingStorage = createMemoryKeyValueStorage();
    let failReadingProgressWrite = false;
    const quotaStorage: KeyValueStorage = {
      getItem: (k) => backingStorage.getItem(k),
      setItem: async (k, v) => {
        if (failReadingProgressWrite && k === 'lumitalk.v4.reading_progress.v1') {
          const err = new Error('Storage quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        }
        return backingStorage.setItem(k, v);
      },
      removeItem: (k) => backingStorage.removeItem(k),
    };

    const env = await setupEnv({
      bookSourceFetch: mockFetch,
      prefsStorage: quotaStorage,
    });
    await useAppStore.getState().bootstrap(TODAY);
    await useAppStore.getState().saveBookSource({
      id: 'src-classic',
      name: '经典书库',
      catalogUrl: 'https://classic.example.com/catalog.json',
      authType: 'none',
    });
    await useAppStore.getState().loadBookSourceCatalog('src-classic');

    // 验证 #144 26 章 vs 21 章触发升级提示，26 章 vs 26 章不触发
    const bookId = 'booksource:src-classic:144';
    const twentyOneCards = Array.from({ length: 21 }, (_, idx) =>
      makeCard({
        id: `kb-144-old-${idx + 1}`,
        title: `第${idx + 1}章 旧章节`,
        chapterTitle: `第${idx + 1}章 旧章节`,
        chapterId: `${bookId}-ch-${idx + 1}`,
        chapterIndex: idx + 1,
        bookId,
        bookTitle: '非暴力沟通',
        userNote: idx === 0 ? '回滚后必须保留的原始批注' : '',
        bookmarked: idx === 0,
      })
    );
    await env.repository.knowledgeRepo.upsertItems(twentyOneCards);
    await useAppStore.getState().reloadKnowledge();

    const hint21vs26 = useAppStore
      .getState()
      .getBookStructureUpgradeHint('src-classic', catalogBook);
    expect(hint21vs26?.needsUpgrade).toBe(true);
    expect(hint21vs26?.existingChapters).toBe(21);
    expect(hint21vs26?.catalogChapters).toBe(26);

    const hint21vs21 = useAppStore
      .getState()
      .getBookStructureUpgradeHint('src-classic', {
        ...catalogBook,
        chapterCount: 21,
      });
    expect(hint21vs21?.needsUpgrade).toBe(false);

    await useAppStore.getState().saveBookReadingPosition({
      bookId,
      cardId: 'kb-144-old-1',
      chapterIndex: 0,
      chapterTitle: '第1章 旧章节',
      scrollOffset: 120,
    });
    await useAppStore.getState().markBookCardRead(bookId, 'kb-144-old-1');
    await useAppStore.getState().toggleBookCardBookmark(bookId, 'kb-144-old-1');

    // 触发配额不足异常 -> 必须回滚保留原 21 章与原批注/进度
    failReadingProgressWrite = true;
    const failedRes = await useAppStore.getState().upgradeImportedBookStructure({
      sourceId: 'src-classic',
      book: catalogBook,
    });
    expect(failedRes.ok).toBe(false);
    expect(failedRes.preservedNotes).toBe(0);
    expect(failedRes.message).toBe(
      '升级失败：本地存储空间不足，已回滚原书记录且不影响其他书籍'
    );

    const repoItemsAfterRollback = (
      await env.repository.knowledgeRepo.listItems()
    ).filter((it) => it.bookId === bookId);
    expect(repoItemsAfterRollback.length).toBe(21);
    expect(repoItemsAfterRollback[0]?.id).toBe('kb-144-old-1');
    expect(repoItemsAfterRollback[0]?.userNote).toBe('回滚后必须保留的原始批注');
    expect(
      useAppStore.getState().readingProgressByBook[bookId]?.cardId
    ).toBe('kb-144-old-1');
  });

  // =========================================================================
  // P0-B：语音隐私、范围与连接竞态 5 项全封堵
  // =========================================================================

  it('P0-B-1：连接中清除选段 clearActivePracticePassage 立即 abort 在途连接，发出 0 帧旧 setup 且安全复位 idle', async () => {
    let setupFramesSent = 0;
    let releaseConnect!: () => void;
    const connectGate = new Promise<void>((resolve) => {
      releaseConnect = resolve;
    });

    const mockLiveProvider: VoiceProvider = {
      transport: 'gemini_live',
      connect: vi.fn(async (config: VoiceConnectConfig) => {
        await connectGate;
        // 模拟 GeminiLiveVoiceProvider 在发 setup 帧前核验 beforeSendSetup / signal
        if (config.signal?.aborted || config.beforeSendSetup?.() === false) {
          throw new Error('aborted before setup');
        }
        setupFramesSent += 1;
        return {
          transport: 'gemini_live' as const,
          sendAudioChunk: vi.fn(),
          sendToolResponse: vi.fn(),
          interrupt: vi.fn(),
          close: vi.fn(async () => undefined),
        };
      }),
    };

    const env = await setupEnv({
      resolveVoiceProvider: async () => ({
        provider: mockLiveProvider,
        transport: 'gemini_live',
        endpointId: 'ep-gemini-voice',
      }),
    });
    await seedOnlineVoiceEndpoint(env);
    await useAppStore.getState().bootstrap(TODAY);

    const cardA = makeCard({
      id: 'kb-passage-a',
      title: '倾听练习',
      bookId: 'book-a',
      bookTitle: '书A',
    });
    await env.repository.knowledgeRepo.upsertItem(cardA);
    await useAppStore.getState().reloadKnowledge();
    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId: 'book-a',
        bookTitle: '书A',
        chapterId: cardA.chapterId!,
        chapterTitle: cardA.chapterTitle!,
        cardId: cardA.id,
      },
      'section_only',
      {
        boundPassage: {
          passage: '敏感旧选段，清除后绝不能进入 setup 帧',
          bookId: 'book-a',
          bookTitle: '书A',
          chapterId: cardA.chapterId!,
          chapterTitle: cardA.chapterTitle!,
          cardId: cardA.id,
          paragraphIndex: 0,
          localOnly: false,
        },
      }
    );
    useAppStore.getState().setVoiceScreenFocused(true);

    const startPromise = useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: 'book-a',
      bookTitle: '书A',
      chapterId: cardA.chapterId!,
      chapterTitle: cardA.chapterTitle!,
      cardId: cardA.id,
      bookScope: 'section_only',
      transport: 'gemini_live',
    });

    // 等到进入 connecting 阶段
    await vi.waitFor(() => {
      expect(useAppStore.getState().voiceStatus).toBe('connecting');
    });

    // 连接中立即清除选段
    await useAppStore.getState().clearActivePracticePassage();
    expect(useAppStore.getState().activePracticePassage).toBeNull();
    expect(useAppStore.getState().voiceStatus).toBe('idle');

    releaseConnect();
    await startPromise;

    expect(setupFramesSent).toBe(0);
    expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
    expect(useAppStore.getState().voiceStatus).toBe('idle');
  });

  it('P0-B-2：all -> section_only 检索在途缩范围时自动重算并二次校验，绝不附带他书原文', async () => {
    const wireSentPayloads: string[] = [];
    const mockTurnAudioProvider: VoiceProvider = {
      transport: 'turn_audio',
      connect: vi.fn(async (config: VoiceConnectConfig) => ({
        transport: 'turn_audio' as const,
        sendAudioChunk: vi.fn(),
        sendToolResponse: vi.fn(),
        sendTextTurn: vi.fn(async (text: string) => {
          wireSentPayloads.push(text);
          config.onTranscript('user', text);
          config.onTranscript('assistant', '已按当前节范围作答。');
          config.onTurnComplete?.();
        }),
        updateContext: vi.fn(),
        interrupt: vi.fn(),
        close: vi.fn(async () => undefined),
      })),
    };

    const env = await setupEnv({
      resolveVoiceProvider: async () => ({
        provider: mockTurnAudioProvider,
        transport: 'turn_audio',
        endpointId: 'ep-gemini-voice',
      }),
    });
    await seedOnlineVoiceEndpoint(env);
    await useAppStore.getState().bootstrap(TODAY);

    const cardA = makeCard({
      id: 'kb-scope-a',
      title: '观察事实基础',
      bookId: 'book-scope-a',
      bookTitle: '沟通书A',
      chapterId: 'book-scope-a-ch-1',
      chapterTitle: '第一章 观察',
      rawSourceText: '书A专属正文内容：用镜头语言描述事实。',
    });
    const cardB = makeCard({
      id: 'kb-scope-b',
      title: '翡翠指南针提问法',
      bookId: 'book-scope-b',
      bookTitle: '提问书B',
      chapterId: 'book-scope-b-ch-1',
      chapterTitle: '第一章 翡翠指南针',
      rawSourceText: '书B专属机密摘录：翡翠指南针开放式探索提问四步法。',
    });
    await env.repository.knowledgeRepo.upsertItems([cardA, cardB]);
    await useAppStore.getState().reloadKnowledge();

    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId: cardA.bookId!,
        bookTitle: cardA.bookTitle!,
        chapterId: cardA.chapterId!,
        chapterTitle: cardA.chapterTitle!,
        cardId: cardA.id,
      },
      'section_only'
    );
    useAppStore.getState().setVoiceScreenFocused(true);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'kb_rag',
      bookId: cardA.bookId!,
      bookTitle: cardA.bookTitle!,
      chapterId: cardA.chapterId!,
      chapterTitle: cardA.chapterTitle!,
      cardId: cardA.id,
      bookScope: 'all',
      transport: 'turn_audio',
    });

    // 拦截第一次 resolveTurnGrounding 使其挂起，挂起期间缩范围为 section_only
    const originalResolve = env.runtime.services.voice.resolveTurnGrounding;
    let resolveCallCount = 0;
    let releaseFirstResolve!: () => void;
    const firstResolveGate = new Promise<void>((resolve) => {
      releaseFirstResolve = resolve;
    });
    vi.spyOn(env.runtime.services.voice, 'resolveTurnGrounding').mockImplementation(
      async (input) => {
        resolveCallCount += 1;
        if (resolveCallCount === 1) {
          await firstResolveGate;
        }
        return originalResolve(input);
      }
    );

    const sendPromise = useAppStore
      .getState()
      .sendVoiceText('翡翠指南针提问法怎么用？');

    await vi.waitFor(() => {
      expect(resolveCallCount).toBe(1);
    });

    // 检索在途缩范围：all -> section_only（限定在书A卡A）
    const scopeSyncPromise = useAppStore
      .getState()
      .setVoiceBookScope('section_only');
    releaseFirstResolve();
    await Promise.all([sendPromise, scopeSyncPromise]);

    expect(resolveCallCount).toBeGreaterThanOrEqual(2);
    expect(wireSentPayloads.length).toBe(1);
    expect(wireSentPayloads[0]).not.toContain('翡翠指南针开放式探索');
    expect(wireSentPayloads[0]).not.toContain('提问书B');
    const lastGrounding = useAppStore.getState().lastTurnGrounding;
    expect(
      lastGrounding?.citations.some((c) => c.cardId === cardB.id)
    ).toBe(false);
  });

  it('P0-B-3：跨客户端撤回跨书引用卡片 B 联网权限后，发「继续」绝对 0 次重传 B 原文；撤回当前目标卡 A 则立即断开在线会话', async () => {
    const postedBodies: string[] = [];
    const mockTurnAudioFetch = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        const bodyStr = typeof init?.body === 'string' ? init.body : '';
        postedBodies.push(bodyStr);
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [{ text: '好的，我们继续这个话题。' }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    );

    const env = await setupEnv({
      resolveVoiceProvider: async (opts) => {
        if (opts.requestedTransport === 'turn_audio') {
          return {
            provider: new TurnAudioVoiceProvider({
              apiKey: 'test-key',
              baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
              model: 'gemini-2.5-flash',
              fetchImpl: mockTurnAudioFetch as unknown as typeof fetch,
            }),
            transport: 'turn_audio',
            endpointId: 'ep-gemini-voice',
          };
        }
        return {
          provider: new DeviceSpeechVoiceProvider({
            offlineCoach: new LocalOfflineCoach(),
          }),
          transport: 'device_speech',
          endpointId: null,
        };
      },
    });
    await seedOnlineVoiceEndpoint(env);
    await useAppStore.getState().bootstrap(TODAY);

    const cardA = makeCard({
      id: 'kb-revoke-a',
      title: '沟通基础A',
      bookId: 'book-revoke-a',
      bookTitle: '书A',
      rawSourceText: '书A公开正文：先共情再沟通。',
      localOnly: false,
    });
    const cardB = makeCard({
      id: 'kb-revoke-b',
      title: '琥珀共鸣法',
      bookId: 'book-revoke-b',
      bookTitle: '书B',
      rawSourceText: '书B独特隐私原句：琥珀共鸣三步镜像复述秘诀。',
      localOnly: false,
    });
    await env.repository.knowledgeRepo.upsertItems([cardA, cardB]);
    await useAppStore.getState().reloadKnowledge();

    useAppStore.getState().setVoiceScreenFocused(true);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'kb_rag',
      bookId: cardA.bookId!,
      bookTitle: cardA.bookTitle!,
      cardId: cardA.id,
      loadedKnowledgeIds: [cardA.id],
      bookScope: 'all',
      transport: 'turn_audio',
    });

    // 第 1 轮：跨书提问命中卡 B，此时卡 B 允许联网
    await useAppStore.getState().sendVoiceText('琥珀共鸣法怎么练？');
    expect(postedBodies.length).toBe(1);
    expect(postedBodies[0]).toContain('琥珀共鸣三步镜像复述秘诀');

    // 模拟跨客户端直接改库撤回卡 B 联网权限，再经 refreshKnowledge 同步
    await env.repository.knowledgeRepo.upsertItem({
      ...cardB,
      localOnly: true,
    });
    await useAppStore.getState().reloadKnowledge();

    // 会话仍在，但历史已被清理；随后发「继续」绝对 0 次重传卡 B 原文！
    expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();
    await useAppStore.getState().sendVoiceText('继续');
    expect(postedBodies.length).toBe(2);
    expect(postedBodies[1]).not.toContain('琥珀共鸣三步镜像复述秘诀');
    expect(postedBodies[1]).not.toContain('琥珀共鸣法');

    // 再模拟跨客户端将当前目标卡 A 设为 localOnly + refreshKnowledge -> 立即断开在线会话
    await env.repository.knowledgeRepo.upsertItem({
      ...cardA,
      localOnly: true,
    });
    await useAppStore.getState().reloadKnowledge();
    expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
  });

  it('P0-B-4：startVoiceSessionInternal 准备期（await stopAll）立即切 localOnly 书 B，不被旧目标 A 劫持', async () => {
    let connectCalledCount = 0;
    const mockOnlineProvider: VoiceProvider = {
      transport: 'turn_audio',
      connect: vi.fn(async () => {
        connectCalledCount += 1;
        return {
          transport: 'turn_audio' as const,
          sendAudioChunk: vi.fn(),
          sendToolResponse: vi.fn(),
          interrupt: vi.fn(),
          close: vi.fn(async () => undefined),
        };
      }),
    };

    const env = await setupEnv({
      resolveVoiceProvider: async () => ({
        provider: mockOnlineProvider,
        transport: 'turn_audio',
        endpointId: 'ep-gemini-voice',
      }),
    });
    await seedOnlineVoiceEndpoint(env);
    await useAppStore.getState().bootstrap(TODAY);

    const cardA = makeCard({
      id: 'kb-prep-a',
      title: '公开书A',
      bookId: 'book-prep-a',
      bookTitle: '公开书A',
      localOnly: false,
    });
    const cardB = makeCard({
      id: 'kb-prep-b',
      title: '私密书B',
      bookId: 'book-prep-b',
      bookTitle: '私密书B',
      localOnly: true,
    });
    await env.repository.knowledgeRepo.upsertItems([cardA, cardB]);
    await useAppStore.getState().reloadKnowledge();
    useAppStore.getState().setVoiceScreenFocused(true);

    // 挂起准备期的 voiceClipRecorder.stopAll()
    let releaseStopAll!: () => void;
    const stopAllGate = new Promise<void>((resolve) => {
      releaseStopAll = resolve;
    });
    vi.spyOn(voiceClipRecorder, 'stopAll').mockImplementationOnce(
      () => stopAllGate
    );

    const startAPromise = useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: cardA.bookId!,
      bookTitle: cardA.bookTitle!,
      chapterId: cardA.chapterId!,
      chapterTitle: cardA.chapterTitle!,
      cardId: cardA.id,
      transport: 'turn_audio',
    });

    // 此时仍在准备期（甚至还未进入 connecting），立刻切换至 localOnly 书 B
    await useAppStore.getState().selectDialogueBookTarget({
      bookId: cardB.bookId!,
      bookTitle: cardB.bookTitle!,
      chapterId: cardB.chapterId!,
      chapterTitle: cardB.chapterTitle!,
      cardId: cardB.id,
    });

    releaseStopAll();
    await startAPromise;

    expect(connectCalledCount).toBe(0);
    expect(useAppStore.getState().voiceBookId).toBe(cardB.bookId);
    expect(useAppStore.getState().voiceForcedOfflineForLocalOnly).toBe(true);
    expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
    expect(useAppStore.getState().voiceStatus).toBe('idle');
  });

  it.each([true, false])('P0-B-5：同章两节独立授权，所选一节起初仅本机 %s，授权后能连线', async (initiallyLocked) => {
    const mockOnlineProvider: VoiceProvider = {
      transport: 'turn_audio',
      connect: vi.fn(async () => ({
        transport: 'turn_audio' as const,
        sendAudioChunk: vi.fn(),
        sendToolResponse: vi.fn(),
        interrupt: vi.fn(),
        close: vi.fn(async () => undefined),
      })),
    };

    const env = await setupEnv({
      resolveVoiceProvider: async () => ({
        provider: mockOnlineProvider,
        transport: 'turn_audio',
        endpointId: 'ep-gemini-voice',
      }),
    });
    await seedOnlineVoiceEndpoint(env);
    await useAppStore.getState().bootstrap(TODAY);

    const cardC1 = makeCard({
      id: 'kb-mix-c1',
      title: '同章公开卡 C1',
      bookId: 'book-mix',
      bookTitle: '混合权限书',
      chapterId: 'book-mix-ch-1',
      chapterTitle: '第一章 混合权限',
      localOnly: initiallyLocked,
    });
    const cardC2 = makeCard({
      id: 'kb-mix-c2',
      title: '同章私密卡 C2',
      bookId: 'book-mix',
      bookTitle: '混合权限书',
      chapterId: 'book-mix-ch-1',
      chapterTitle: '第一章 混合权限',
      localOnly: true,
    });
    await env.repository.knowledgeRepo.upsertItems([cardC1, cardC2]);
    await useAppStore.getState().reloadKnowledge();

    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId: cardC1.bookId!,
        bookTitle: cardC1.bookTitle!,
        chapterId: cardC1.chapterId!,
        chapterTitle: cardC1.chapterTitle!,
        cardId: cardC1.id,
      },
      'section_only'
    );
    expect(useAppStore.getState().voiceForcedOfflineForLocalOnly).toBe(initiallyLocked);
    if (initiallyLocked) {
      await useAppStore.getState().setKnowledgeLocalOnly(cardC2.id, false);
      expect(useAppStore.getState().voiceForcedOfflineForLocalOnly).toBe(true);
      await useAppStore.getState().setKnowledgeLocalOnly(cardC2.id, true);
      await useAppStore.getState().setKnowledgeLocalOnly(cardC1.id, false);
      expect(useAppStore.getState().knowledgeItems.find(item => item.id === cardC2.id)?.localOnly).toBe(true);
    }
    expect(useAppStore.getState().voiceForcedOfflineForLocalOnly).toBe(false);

    useAppStore.getState().setVoiceScreenFocused(true);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: cardC1.bookId!,
      bookTitle: cardC1.bookTitle!,
      chapterId: cardC1.chapterId!,
      chapterTitle: cardC1.chapterTitle!,
      cardId: cardC1.id,
      loadedKnowledgeIds: [cardC1.id],
      bookScope: 'section_only',
      transport: 'turn_audio',
    });

    expect(useAppStore.getState().voiceStatus).toBe('listening');
    expect(useAppStore.getState().voiceTransport).toBe('turn_audio');
    expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();
  });

  // =========================================================================
  // P1-A：分离「重试发送原声」与「改发文字」+ 按录音 URI 清理草稿
  // =========================================================================

  it('P1-A：retryPendingVoiceClip 在 turn_audio 下真重发音频，sendPendingClipAsText 独立改发文字并原子清理旧草稿不挂下一条纯文字', async () => {
    const audioChunksSent: string[] = [];
    const textTurnsSent: string[] = [];

    const mockTurnAudioProvider: VoiceProvider = {
      transport: 'turn_audio',
      connect: vi.fn(async (config: VoiceConnectConfig) => ({
        transport: 'turn_audio' as const,
        sendAudioChunk: vi.fn((b64: string) => {
          audioChunksSent.push(b64);
        }),
        sendToolResponse: vi.fn(),
        commitUtterance: vi.fn(async () => {
          config.onTranscript('user', '重试发送的语音内容');
          config.onTranscript('assistant', '已收到你的原声重发。');
          config.onTurnComplete?.();
        }),
        sendTextTurn: vi.fn(async (text: string) => {
          textTurnsSent.push(text);
          config.onTranscript('user', text);
          config.onTranscript('assistant', '已收到文字消息。');
          config.onTurnComplete?.();
        }),
        interrupt: vi.fn(),
        close: vi.fn(async () => undefined),
      })),
    };

    const env = await setupEnv({
      resolveVoiceProvider: async () => ({
        provider: mockTurnAudioProvider,
        transport: 'turn_audio',
        endpointId: 'ep-gemini-voice',
      }),
    });
    await seedOnlineVoiceEndpoint(env);
    await useAppStore.getState().bootstrap(TODAY);
    useAppStore.getState().setVoiceScreenFocused(true);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'turn_audio',
    });

    // 1. retryPendingVoiceClip 必须真重发音频（audioBase64），绝不偷偷改成 sendTextTurn
    useAppStore.setState({
      pendingVoiceClip: {
        audioUri: 'data:audio/webm;base64,RETRY_RAW_AUDIO_1',
        audioBase64: 'RETRY_RAW_AUDIO_1',
        mimeType: 'audio/webm',
        durationSec: 4,
        recognizedText: '哪怕有识别文本也必须真重发原声',
      },
    });
    const retryOk = await useAppStore.getState().retryPendingVoiceClip();
    expect(retryOk).toBe(true);
    expect(audioChunksSent).toEqual(['RETRY_RAW_AUDIO_1']);
    expect(textTurnsSent).toHaveLength(0);
    expect(useAppStore.getState().pendingVoiceClip).toBeNull();

    // 2. sendPendingClipAsText 显式改发文字，按 audioUri 原子清理草稿，下一条纯文字绝不挂旧音频
    useAppStore.setState({
      pendingVoiceClip: {
        audioUri: 'data:audio/webm;base64,OLD_CLIP_URI_2',
        audioBase64: 'OLD_CLIP_URI_2',
        mimeType: 'audio/webm',
        durationSec: 3,
        recognizedText: '草稿改发文字测试',
      },
    });
    const sentAsText = await useAppStore.getState().sendPendingClipAsText();
    expect(sentAsText).toBe(true);
    expect(textTurnsSent).toHaveLength(1);
    expect(useAppStore.getState().pendingVoiceClip).toBeNull();

    await useAppStore.getState().sendVoiceText('这是紧接着的纯文字消息');
    const userMessages = useAppStore
      .getState()
      .voiceTranscript.filter((m) => m.role === 'user');
    const lastPureTextUser = userMessages.at(-1)!;
    expect(lastPureTextUser.text).toBe('这是紧接着的纯文字消息');
    expect(lastPureTextUser.audioUri).toBeUndefined();
  });

  // =========================================================================
  // P1-B：修复逐轮引用 4 类问题
  // =========================================================================

  it('P1-B-1 & P1-B-2 & P1-B-3：核验系统指令真实摘录、update_mastery 不伪造工具检索、音频 boundPassage A 不混标未发送的 B', async () => {
    const wirePayloads: string[] = [];
    let activeConfig: VoiceConnectConfig | null = null;
    let triggerMasteryToolOnNextTurn = false;

    const mockTurnAudioProvider: VoiceProvider = {
      transport: 'turn_audio',
      connect: vi.fn(async (config: VoiceConnectConfig) => {
        activeConfig = config;
        return {
          transport: 'turn_audio' as const,
          sendAudioChunk: vi.fn(),
          sendToolResponse: vi.fn(),
          commitUtterance: vi.fn(async () => {
            config.onTranscript('user', '翡翠指南针提问法怎么结合选段使用？');
            config.onTranscript('assistant', '已基于你选中的片段回复。');
            config.onTurnComplete?.();
          }),
          sendTextTurn: vi.fn(async (text: string) => {
            wirePayloads.push(text);
            config.onTranscript('user', text);
            if (triggerMasteryToolOnNextTurn) {
              triggerMasteryToolOnNextTurn = false;
              await config.onToolCall?.({
                id: 'tc-mastery-1',
                name: 'update_mastery',
                args: { knowledgeId: 'kb-p1b-a', mastery: 'familiar' },
              });
            }
            config.onTranscript('assistant', '好的，继续练习。');
            config.onTurnComplete?.();
          }),
          interrupt: vi.fn(),
          close: vi.fn(async () => undefined),
        };
      }),
    };

    const env = await setupEnv({
      resolveVoiceProvider: async () => ({
        provider: mockTurnAudioProvider,
        transport: 'turn_audio',
        endpointId: 'ep-gemini-voice',
      }),
    });
    await seedOnlineVoiceEndpoint(env);
    await useAppStore.getState().bootstrap(TODAY);

    const cardA = makeCard({
      id: 'kb-p1b-a',
      title: '观察事实心法',
      bookId: 'book-p1b-a',
      bookTitle: '书A',
      rawSourceText: '书A核心心法：星辰观察镜三要素完整原话摘录。',
    });
    const cardB = makeCard({
      id: 'kb-p1b-b',
      title: '翡翠指南针提问法',
      bookId: 'book-p1b-b',
      bookTitle: '书B',
      rawSourceText: '书B独特正文：翡翠指南针开放式提问绝招。',
    });
    await env.repository.knowledgeRepo.upsertItems([cardA, cardB]);
    await useAppStore.getState().reloadKnowledge();

    useAppStore.getState().setVoiceScreenFocused(true);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'kb_rag',
      bookId: cardA.bookId!,
      bookTitle: cardA.bookTitle!,
      cardId: cardA.id,
      loadedKnowledgeIds: [cardA.id],
      bookScope: 'all',
      boundPassage: {
        passage: '书A绑定选段：星辰观察镜三要素',
        bookId: cardA.bookId!,
        bookTitle: cardA.bookTitle!,
        chapterId: cardA.chapterId!,
        chapterTitle: cardA.chapterTitle!,
        cardId: cardA.id,
        paragraphIndex: 0,
        localOnly: false,
      },
      transport: 'turn_audio',
    });
    expect(activeConfig).not.toBeNull();

    // P1-B-1：故意让 getActiveSystemInstruction 返回不含 cardA 摘录的精简指令 -> 即使 cardA 在 voiceLoadedKnowledgeIds，也必须将真实摘录拼入 wireTextToSend！
    const getInstrSpy = vi
      .spyOn(env.runtime.services.voice, 'getActiveSystemInstruction')
      .mockReturnValue('精简系统指令，不包含任何原书正文摘录');
    await useAppStore.getState().sendVoiceText('星辰观察镜三要素怎么用？');
    expect(wirePayloads[0]).toContain('星辰观察镜三要素');
    expect(useAppStore.getState().lastTurnGrounding?.sentToModel).toBe(true);
    getInstrSpy.mockRestore();

    // P1-B-2：update_mastery 工具返回 citedKnowledgeIds 绝不伪造 tool_retrieved
    triggerMasteryToolOnNextTurn = true;
    await useAppStore.getState().sendVoiceText('我们随便聊两句天气吧');
    const afterMastery = useAppStore
      .getState()
      .voiceTranscript.filter((m) => m.role === 'assistant')
      .at(-1)!;
    expect(afterMastery.turnGrounding?.evidenceKind).not.toBe('tool_retrieved');

    // P1-B-3：音频提交带 boundPassage A，但语音识别问了跨书卡 B -> 绝不把未发送正文的 B 混标为 sentToModel: true！
    useAppStore.setState({
      activePracticePassage: {
        passage: '书A绑定选段：星辰观察镜三要素',
        bookId: cardA.bookId!,
        bookTitle: cardA.bookTitle!,
        chapterId: cardA.chapterId!,
        chapterTitle: cardA.chapterTitle!,
        cardId: cardA.id,
        paragraphIndex: 0,
        localOnly: false,
      },
      pendingVoiceClip: {
        audioUri: 'data:audio/webm;base64,AUDIO_WITH_BOUND_A',
        audioBase64: 'AUDIO_WITH_BOUND_A',
        mimeType: 'audio/webm',
        durationSec: 3,
        recognizedText: '翡翠指南针提问法怎么结合选段使用？',
      },
    });
    const audioRetryOk = await useAppStore.getState().retryPendingVoiceClip();
    expect(audioRetryOk).toBe(true);
    const groundingAfterAudio = useAppStore.getState().lastTurnGrounding!;
    expect(groundingAfterAudio.sentToModel).toBe(true);
    expect(
      groundingAfterAudio.citations.some((c) => c.cardId === cardB.id)
    ).toBe(false);
  });

  it('P1-B-4：Gemini Live 异步回包保留引用，且 Turn 2 早到工具调用绝不污染 Turn 1 并自动绑定到 Turn 2', async () => {
    let liveCallbacks: VoiceConnectConfig | null = null;
    const mockLiveProvider: VoiceProvider = {
      transport: 'gemini_live',
      connect: vi.fn(async (config: VoiceConnectConfig) => {
        liveCallbacks = config;
        return {
          transport: 'gemini_live' as const,
          sendAudioChunk: vi.fn(),
          sendToolResponse: vi.fn(),
          sendTextTurn: vi.fn(async (text: string) => {
            // 模拟 Gemini Live 真实异步行为：sendTextTurn 仅写入用户消息后立即返回，助手回复在后续异步帧到达！
            config.onTranscript('user', text);
          }),
          interrupt: vi.fn(),
          close: vi.fn(async () => undefined),
        };
      }),
    };

    const env = await setupEnv({
      resolveVoiceProvider: async () => ({
        provider: mockLiveProvider,
        transport: 'gemini_live',
        endpointId: 'ep-gemini-voice',
      }),
    });
    await seedOnlineVoiceEndpoint(env);
    await useAppStore.getState().bootstrap(TODAY);

    const cardA = makeCard({
      id: 'kb-live-a',
      title: '情绪命名法',
      bookId: 'book-live-a',
      bookTitle: '情绪书A',
      rawSourceText: '情绪命名法核心技巧：准确说出焦灼、委屈与期待。',
    });
    const cardB = makeCard({
      id: 'kb-live-b',
      title: '黄金边界法则',
      bookId: 'book-live-b',
      bookTitle: '边界书B',
      rawSourceText: '黄金边界法则：温柔而坚定地拒绝不合理要求。',
    });
    await env.repository.knowledgeRepo.upsertItems([cardA, cardB]);
    await useAppStore.getState().reloadKnowledge();

    useAppStore.getState().setVoiceScreenFocused(true);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'kb_rag',
      bookScope: 'all',
      transport: 'gemini_live',
    });

    // Turn 1：sendVoiceText 返回时尚未收到助手回复 -> 必须保留 pendingSendTurnGrounding
    await useAppStore.getState().sendVoiceText('情绪命名法怎么练？');

    // 异步到达 Turn 1 助手回复与 onTurnComplete
    liveCallbacks!.onTranscript('assistant', '我们可以先练习准确说出你的真实情绪。');
    liveCallbacks!.onTurnComplete?.();

    const assistantsAfterT1 = useAppStore
      .getState()
      .voiceTranscript.filter((m) => m.role === 'assistant');
    expect(assistantsAfterT1).toHaveLength(1);
    const turn1Assistant = assistantsAfterT1[0]!;
    expect(turn1Assistant.turnGrounding?.sentToModel).toBe(true);
    expect(
      turn1Assistant.turnGrounding?.citations.some((c) => c.cardId === cardA.id)
    ).toBe(true);
    const turn1OriginalEvidenceKind = turn1Assistant.turnGrounding?.evidenceKind;

    // Turn 2：工具调用早于 Turn 2 任何转写到达！绝不可回退覆盖 Turn 1！
    await liveCallbacks!.onToolCall?.({
      id: 'tc-live-turn2',
      name: 'search_knowledge_base',
      args: { query: '黄金边界法则' },
    });

    // 断言 Turn 1 未被 Turn 2 早到工具污染
    const turn1AfterEarlyTool = useAppStore
      .getState()
      .voiceTranscript.filter((m) => m.role === 'assistant')[0]!;
    expect(turn1AfterEarlyTool.turnGrounding?.evidenceKind).toBe(
      turn1OriginalEvidenceKind
    );
    expect(
      turn1AfterEarlyTool.turnGrounding?.citations.some(
        (c) => c.cardId === cardB.id
      )
    ).toBe(false);

    // 随后 Turn 2 用户/助手转写到达 -> 自动绑定 Turn 2 的 tool_retrieved (cardB)
    liveCallbacks!.onTranscript('user', '那怎么拒绝不合理要求？');
    liveCallbacks!.onTranscript('assistant', '按照黄金边界法则，先表达理解再明确底线。');
    liveCallbacks!.onTurnComplete?.();

    const assistantsAfterT2 = useAppStore
      .getState()
      .voiceTranscript.filter((m) => m.role === 'assistant');
    expect(assistantsAfterT2).toHaveLength(2);
    expect(
      assistantsAfterT2[0]!.turnGrounding?.citations.some(
        (c) => c.cardId === cardB.id
      )
    ).toBe(false);
    expect(assistantsAfterT2[1]!.turnGrounding?.evidenceKind).toBe(
      'tool_retrieved'
    );
    expect(
      assistantsAfterT2[1]!.turnGrounding?.citations.some(
        (c) => c.cardId === cardB.id
      )
    ).toBe(true);
  });

  // =========================================================================
  // P1-C & P2：preferredScenario 原子锁定、序言/赞誉过滤、自建笔记不借封面、私源封面版本守卫
  // =========================================================================

  it('P1-C & P2：preferredScenario 锁定、过滤 7 类序言/赞誉、同名自建笔记不借用书城原书封面、私源封面版本号守卫', async () => {
    const epubBytes = buildCopyrightPlusThreeChapterEpub('非暴力沟通', '马歇尔·卢森堡');
    const epubSha = await computeSha256Hex(epubBytes);
    const catalogBook: BookSourceBookItem = {
      id: '144',
      code: '144',
      title: '非暴力沟通',
      author: '马歇尔·卢森堡',
      categoryId: 'cat-empathy',
      format: 'epub',
      path: 'books/nvc.epub',
      coverPath: 'covers/144.png',
      sha256: epubSha,
      sizeBytes: epubBytes.byteLength,
      chapterCount: 4,
      dimension: 'empathy',
    };
    const catalog: BookSourceCatalog = {
      schemaVersion: 1,
      sourceName: '私有书库',
      updatedAt: FIXED_NOW,
      basePath: '',
      categories: [{ id: 'cat-empathy', label: '高情商沟通', dimension: 'empathy' }],
      books: [catalogBook],
    };

    let releaseCoverFetch!: () => void;
    const coverGate = new Promise<void>((resolve) => {
      releaseCoverFetch = resolve;
    });
    let holdCoverRequest = false;

    const mockFetch: BookSourceFetchLike = async (url) => {
      if (url.endsWith('/catalog.json')) {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/books/nvc.epub')) {
        return new Response(Buffer.from(epubBytes), {
          status: 200,
          headers: { 'Content-Type': 'application/epub+zip' },
        });
      }
      if (url.endsWith('/covers/144.png')) {
        if (holdCoverRequest) {
          await coverGate;
        }
        return new Response(Buffer.from(VALID_PNG_BYTES), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const env = await setupEnv({ bookSourceFetch: mockFetch });
    await useAppStore.getState().bootstrap(TODAY);
    await useAppStore.getState().saveBookSource({
      id: 'src-pub',
      name: '公开书库',
      catalogUrl: 'https://public.example.com/catalog.json',
      authType: 'none',
    });
    await useAppStore.getState().loadBookSourceCatalog('src-pub');

    // 1. 同名自建普通笔记（非 booksource:）绝不套用书城原书封面
    const personalNoteCard = makeCard({
      id: 'kb-personal-nvc',
      title: '我的读书感悟',
      bookId: 'user-personal-nvc',
      bookTitle: '非暴力沟通',
      source: 'user',
    });
    await env.repository.knowledgeRepo.upsertItem(personalNoteCard);
    await useAppStore.getState().reloadKnowledge();

    const personalShelfBook = useAppStore
      .getState()
      .getBookById('user-personal-nvc')!;
    expect(personalShelfBook.coverUri).toBeNull();

    // 2. ensureCatalogBookReadyForDialogue 原子锁定 preferredScenario
    const customScenario: DialogueScenarioTemplate = {
      id: 'custom-preview-scenario-144',
      dimension: 'empathy',
      interestIds: ['empathy', 'workplace'],
      tag: '和同事对齐延期风险',
      role: '项目负责人',
      promptLine1: '你刚发现需求评审会延迟两天，需要同步给研发同事。',
      promptLine2: '先陈述客观事实，再说明你的担忧和可执行请求。',
      openingLine: '听说这次评审会要往后推两天？',
      practiceGoal: '清晰同步客观变更并提出协作请求',
      sampleExpression: '因为联调环境今天刚就绪，我想把评审会调到周四下午两点，你看可以吗？',
      difficulty: 'realistic',
    };
    const ready = await useAppStore
      .getState()
      .ensureCatalogBookReadyForDialogue('src-pub', catalogBook, {
        preferredScenario: customScenario,
      });
    expect(ready.ok).toBe(true);
    expect(useAppStore.getState().activeDialogueScenario?.id).toBe(
      customScenario.id
    );
    expect(useAppStore.getState().activeDialogueScenario?.tag).toBe(
      '和同事对齐延期风险'
    );
    // 书源原书可以正常展示封面，而同名个人笔记依然为 null
    expect(
      useAppStore.getState().getBookById('booksource:src-pub:144')?.coverUri
    ).toBeTruthy();
    expect(
      useAppStore.getState().getBookById('user-personal-nvc')?.coverUri
    ).toBeNull();

    // 3. pickFirstContentCardForBook 过滤剩余 7 类序言/赞誉标题
    const prefaceCards = [
      '总序',
      '中文版序',
      '中文版自序',
      '推荐语',
      '各界推荐',
      '专家推荐',
      '媒体推荐',
      '名家推荐',
      '赞誉',
    ].map((heading, idx) =>
      makeCard({
        id: `kb-preface-${idx}`,
        title: heading,
        chapterTitle: heading,
        chapterIndex: idx + 1,
      })
    );
    const realMainCard = makeCard({
      id: 'kb-real-ch1',
      title: '第一章 核心心法',
      chapterTitle: '第一章 核心心法',
      chapterIndex: 10,
    });
    const picked = pickFirstContentCardForBook(null, {
      fallbackItems: [...prefaceCards, realMainCard],
      preferReadingProgress: false,
    });
    expect(picked.cardId).toBe('kb-real-ch1');

    // 4. resolvePrivateBookCover 版本号守卫：请求在途切书源地址/凭据后，迟到封面被丢弃绝不入缓存
    await useAppStore.getState().saveBookSource({
      id: 'src-priv',
      name: '私有鉴权源',
      catalogUrl: 'https://private-v1.example.com/catalog.json',
      authType: 'bearer',
      secret: 'token-v1',
    });
    await useAppStore.getState().loadBookSourceCatalog('src-priv');

    holdCoverRequest = true;
    const staleCoverPromise = useAppStore
      .getState()
      .resolvePrivateBookCover('src-priv', catalogBook);

    // 封面请求在途时修改书源凭据/地址
    await useAppStore.getState().saveBookSource({
      id: 'src-priv',
      name: '私有鉴权源',
      catalogUrl: 'https://private-v2.example.com/catalog.json',
      authType: 'bearer',
      secret: 'token-v2',
    });

    releaseCoverFetch();
    const staleResult = await staleCoverPromise;
    expect(staleResult).toBeNull();
    expect(
      useAppStore.getState().privateBookCoverDataUris['src-priv:144']
    ).toBeUndefined();
  });
});
