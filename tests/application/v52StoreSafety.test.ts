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
  KnowledgeItem,
} from '../../src/domain/types';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import { DeviceSpeechVoiceProvider } from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';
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
import { voiceClipRecorder } from '../../src/platform/voiceClipRecorder';
import {
  pickFirstContentCardForBook,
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

function buildThreeChapterEpub(title = '非暴力沟通', author = '马歇尔·卢森堡'): Uint8Array {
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
    <item id="ch3" href="Text/ch3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="nav"/>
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
      name: 'OEBPS/Text/ch1.xhtml',
      content: makeCh(
        '第一章 区分观察与评论',
        '不带评论的观察是人类智力的最高形式。当我们把观察和评论混为一谈，别人就会倾向于听到批评并产生抵触情绪。请用像摄像机一样具体的镜头语言描述事实。'
      ),
      compress: true,
    },
    {
      name: 'OEBPS/Text/ch2.xhtml',
      content: makeCh(
        '第二章 体会和表达感受',
        '表达脆弱和真实感受有助于化解冲突。注意区分感受与想法，说出我感到失望、紧张或欣喜，而不是我感觉你不在乎我，这样更容易建立深度连接。'
      ),
      compress: true,
    },
    {
      name: 'OEBPS/Text/ch3.xhtml',
      content: makeCh(
        '第三章 提出具体可执行的请求',
        '使用正向、具体的行动语言提出请求，避免模糊抽象的愿望。如果对方拒绝，我们依然保持尊重与好奇，区分请求与命令的边界。'
      ),
      compress: true,
    },
  ]);
}

function makeCard(overrides: Partial<KnowledgeItem> & { id: string; title: string }): KnowledgeItem {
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
    exampleDialogue: '示范：刚才开会晚了十分钟，我有点担心进度，下次我们提前五分钟同步好吗？',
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
  endpointStore: LocalEndpointConfigStore;
  secretStore: MemorySecretStore;
  bookSourceStore: LocalBookSourceStore;
}

async function setupEnv(options?: {
  resolveVoiceProvider?: VoiceProviderResolver;
  bookSourceFetch?: BookSourceFetchLike;
}): Promise<TestEnv> {
  const db = new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  await repository.initialize();

  const storage = createMemoryKeyValueStorage();
  const endpointStore = new LocalEndpointConfigStore({ storage });
  const secretStore = new MemorySecretStore();
  const bookSourceStore = new LocalBookSourceStore({ storage });

  const runtime = createAppRuntime({
    requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
    repository,
    endpointConfigStore: endpointStore,
    secretStore,
    bookSourceStore,
    bookSourceFetch: options?.bookSourceFetch,
    defaultBookSource: null,
    resolveVoiceProvider: options?.resolveVoiceProvider,
    offlineCoach: new LocalOfflineCoach(),
    audioBridge: null,
    clock: createFixedClock(),
    platform: 'web',
  });

  setAppPreferencesStorageForTests(createMemoryKeyValueStorage());
  setAppRuntimeForTests(runtime);
  resetAppStoreForTests();

  const env: TestEnv = {
    runtime,
    repository,
    storage,
    endpointStore,
    secretStore,
    bookSourceStore,
  };
  return env;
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
    channel: 'turn_audio',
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

describe('v5.2 Wave 2 — Store 安全边界、跨通道同步、真实引用、首章挑选、混合轮换与书源升级', () => {
  it('1. [P1-1] 在线建连中（connecting, activeVoiceSessionId===null）切换至 localOnly 书籍 B：立即中止建连，迟到握手零写状态、零挂句柄、零外发消息', async () => {
    let resolveDelayedConnect!: (handle: VoiceSessionHandle) => void;
    let capturedAbortSignal: AbortSignal | undefined;
    let closeCalls = 0;
    const leakedTexts: string[] = [];

    const delayedTurnAudioProvider: VoiceProvider = {
      transport: 'turn_audio',
      connect: vi.fn(async (config: VoiceConnectConfig) => {
        capturedAbortSignal = config.signal;
        return await new Promise<VoiceSessionHandle>((resolve) => {
          resolveDelayedConnect = resolve;
        });
      }),
    };

    const env = await setupEnv({
      resolveVoiceProvider: async (opts) => {
        if (opts.requestedTransport === 'turn_audio') {
          return {
            provider: delayedTurnAudioProvider,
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
      id: 'card-public-a',
      title: '公开书 A 观察法',
      bookId: 'book-public-a',
      bookTitle: '公开沟通书A',
      chapterId: 'book-public-a-ch-1',
      chapterTitle: '第一章 公开观察',
      localOnly: false,
    });
    const cardB = makeCard({
      id: 'card-local-b',
      title: '私密书 B 仅本机笔记',
      bookId: 'book-local-b',
      bookTitle: '仅本机日记B',
      chapterId: 'book-local-b-ch-1',
      chapterTitle: '第一章 私密记录',
      localOnly: true,
    });
    await env.repository.knowledgeRepo.upsertItems([cardA, cardB]);
    await useAppStore.getState().reloadKnowledge();

    // 1. 先选公开书 A 并启动在线 turn_audio 会话（握手故意挂起，处于 connecting 且 activeVoiceSessionId === null）
    await useAppStore.getState().selectDialogueBookTarget({
      bookId: cardA.bookId!,
      bookTitle: cardA.bookTitle!,
      chapterId: cardA.chapterId!,
      chapterTitle: cardA.chapterTitle!,
      cardId: cardA.id,
    });

    const connectPromise = useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: cardA.bookId!,
      bookTitle: cardA.bookTitle!,
      chapterId: cardA.chapterId!,
      chapterTitle: cardA.chapterTitle!,
      cardId: cardA.id,
      loadedKnowledgeIds: [cardA.id],
      transport: 'turn_audio',
    });

    // 等待微任务推进到 provider.connect 挂起
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 15));

    expect(useAppStore.getState().voiceStatus).toBe('connecting');
    expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
    expect(capturedAbortSignal?.aborted).toBe(false);

    // 2. 在握手尚未完成时，用户切换到 localOnly 书籍 B
    await useAppStore.getState().selectDialogueBookTarget({
      bookId: cardB.bookId!,
      bookTitle: cardB.bookTitle!,
      chapterId: cardB.chapterId!,
      chapterTitle: cardB.chapterTitle!,
      cardId: cardB.id,
    });

    expect(capturedAbortSignal?.aborted).toBe(true);
    expect(useAppStore.getState().voiceStatus).toBe('idle');
    expect(useAppStore.getState().voiceBookId).toBe(cardB.bookId);
    expect(useAppStore.getState().voiceForcedOfflineForLocalOnly).toBe(true);

    // 3. 模拟书 A 的迟到握手竟然还是 resolve 返回了一个在线 handle
    const staleHandle: VoiceSessionHandle = {
      transport: 'turn_audio',
      sendAudioChunk: vi.fn(),
      sendToolResponse: vi.fn(),
      sendTextTurn: vi.fn(async (txt: string) => {
        leakedTexts.push(txt);
      }),
      interrupt: vi.fn(),
      close: vi.fn(async () => {
        closeCalls += 1;
      }),
    };
    resolveDelayedConnect(staleHandle);
    await connectPromise;

    // 4. 强断言：迟到握手必须静默关闭、零写状态、绝不劫持回书 A！
    expect(closeCalls).toBe(1);
    const stateAfterLateHandshake = useAppStore.getState();
    expect(stateAfterLateHandshake.activeVoiceSessionId).toBeNull();
    expect(stateAfterLateHandshake.voiceTransport).toBeNull();
    expect(stateAfterLateHandshake.voiceBookId).toBe(cardB.bookId);
    expect(stateAfterLateHandshake.voiceForcedOfflineForLocalOnly).toBe(true);
    expect(stateAfterLateHandshake.voiceStatus).toBe('idle');

    // 5. 后续发送消息绝不能进入旧在线通道
    const sentRes = await useAppStore.getState().sendVoiceText('私密书B测试消息');
    expect(sentRes).toBeNull();
    expect(leakedTexts).toEqual([]);
  });

  it('2. [P1-2] clearActivePracticePassage 清除选段 & setVoiceBookScope("all") 放宽范围实时同步到 TurnAudio，且 Gemini Live 自动平滑重连', async () => {
    const updatedInstructions: string[] = [];
    const connectedInstructions: string[] = [];
    let liveCloseCount = 0;

    const mockTurnAudioProvider: VoiceProvider = {
      transport: 'turn_audio',
      connect: vi.fn(async (config: VoiceConnectConfig) => {
        connectedInstructions.push(config.systemInstruction);
        return {
          transport: 'turn_audio' as const,
          sendAudioChunk: vi.fn(),
          sendToolResponse: vi.fn(),
          sendTextTurn: vi.fn(async (text: string) => {
            config.onTranscript('user', text);
            config.onTranscript('assistant', '好的，我们围绕当前范围继续。');
            config.onTurnComplete?.();
          }),
          updateContext: vi.fn(async (nextInstruction: string) => {
            updatedInstructions.push(nextInstruction);
          }),
          interrupt: vi.fn(),
          close: vi.fn(async () => undefined),
        };
      }),
    };

    const mockLiveProvider: VoiceProvider = {
      transport: 'gemini_live',
      connect: vi.fn(async (config: VoiceConnectConfig) => {
        connectedInstructions.push(config.systemInstruction);
        return {
          transport: 'gemini_live' as const,
          sendAudioChunk: vi.fn(),
          sendToolResponse: vi.fn(),
          sendTextTurn: vi.fn(),
          updateContext: vi.fn(),
          interrupt: vi.fn(),
          close: vi.fn(async () => {
            liveCloseCount += 1;
          }),
        };
      }),
    };

    const env = await setupEnv({
      resolveVoiceProvider: async (opts) => {
        if (opts.requestedTransport === 'turn_audio') {
          return {
            provider: mockTurnAudioProvider,
            transport: 'turn_audio',
            endpointId: 'ep-gemini-voice',
          };
        }
        if (opts.requestedTransport === 'gemini_live') {
          return {
            provider: mockLiveProvider,
            transport: 'gemini_live',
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

    const card1 = makeCard({
      id: 'card-sync-1',
      title: '清风回应法',
      bookId: 'book-sync',
      bookTitle: '同步测试书',
      chapterId: 'book-sync-ch-1',
      chapterTitle: '第一章 清风回应',
    });
    await env.repository.knowledgeRepo.upsertItem(card1);
    await useAppStore.getState().reloadKnowledge();

    // A) TurnAudio 场景：带绑定选段 + section_only 启动
    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId: card1.bookId!,
        bookTitle: card1.bookTitle!,
        chapterId: card1.chapterId!,
        chapterTitle: card1.chapterTitle!,
        cardId: card1.id,
      },
      'section_only',
      {
        boundPassage: {
          passage: '专属旧选段标记XYZ：先停顿两秒再轻声复述。',
          bookId: card1.bookId!,
          bookTitle: card1.bookTitle!,
          chapterId: card1.chapterId!,
          chapterTitle: card1.chapterTitle!,
          cardId: card1.id,
          localOnly: false,
        },
      }
    );

    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: card1.bookId!,
      bookTitle: card1.bookTitle!,
      chapterId: card1.chapterId!,
      chapterTitle: card1.chapterTitle!,
      cardId: card1.id,
      loadedKnowledgeIds: [card1.id],
      bookScope: 'section_only',
      transport: 'turn_audio',
    });
    expect(connectedInstructions[0]).toContain('专属旧选段标记XYZ');

    // 清除选段 -> 必须同步 updateContext 且新指令不含旧选段
    await useAppStore.getState().clearActivePracticePassage();
    expect(useAppStore.getState().activePracticePassage).toBeNull();
    expect(useAppStore.getState().pendingPracticePassage).toBeNull();
    expect(updatedInstructions.length).toBeGreaterThanOrEqual(1);
    expect(updatedInstructions[updatedInstructions.length - 1]).not.toContain(
      '专属旧选段标记XYZ'
    );

    // 放宽范围至 all -> 必须同步 updateContext 且新指令反映全库范围，并弹出切换成功提示
    const countBeforeScope = updatedInstructions.length;
    await useAppStore.getState().setVoiceBookScope('all');
    expect(useAppStore.getState().voiceBookScope).toBe('all');
    expect(updatedInstructions.length).toBeGreaterThan(countBeforeScope);
    const scopeInstruction =
      updatedInstructions[updatedInstructions.length - 1]!;
    expect(scopeInstruction).not.toContain('专属旧选段标记XYZ');
    expect(scopeInstruction).not.toContain('严禁跨书');
    expect(useAppStore.getState().toast?.message).toContain('全库');

    // B) Gemini Live 场景：clearActivePracticePassage 触发 needsReconnect 并平滑重连清除旧选段
    await useAppStore.getState().finishVoiceSession({ preferOfflineReview: true });
    await useAppStore.getState().selectDialogueBookTarget(
      {
        bookId: card1.bookId!,
        bookTitle: card1.bookTitle!,
        chapterId: card1.chapterId!,
        chapterTitle: card1.chapterTitle!,
        cardId: card1.id,
      },
      'section_only',
      {
        boundPassage: {
          passage: 'Live旧选段ABC：用眼神和停顿承接情绪。',
          bookId: card1.bookId!,
          bookTitle: card1.bookTitle!,
          chapterId: card1.chapterId!,
          chapterTitle: card1.chapterTitle!,
          cardId: card1.id,
          localOnly: false,
        },
      }
    );
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: card1.bookId!,
      bookTitle: card1.bookTitle!,
      chapterId: card1.chapterId!,
      chapterTitle: card1.chapterTitle!,
      cardId: card1.id,
      loadedKnowledgeIds: [card1.id],
      bookScope: 'section_only',
      transport: 'gemini_live',
    });
    const oldLiveSessionId = useAppStore.getState().activeVoiceSessionId;
    expect(oldLiveSessionId).toBeTruthy();

    await useAppStore.getState().clearActivePracticePassage();
    expect(liveCloseCount).toBeGreaterThanOrEqual(1);
    expect(useAppStore.getState().activeVoiceSessionId).not.toBe(
      oldLiveSessionId
    );
    expect(connectedInstructions[connectedInstructions.length - 1]).not.toContain(
      'Live旧选段ABC'
    );
  });

  it('3. [P1-3] 工具调用归集到当前轮（"再详细说一次吧"命中书 B 显示真实 tool_retrieved 引用）、模型请求真实携带跨书依据且用户气泡纯净、录音重试先检索 & requireLocalOnly 透传', async () => {
    const wireSentPayloads: string[] = [];
    let triggerToolCallOnNextTurn = false;
    let activeConfig: VoiceConnectConfig | null = null;

    const cardA = makeCard({
      id: 'card-book-a-1',
      title: '琥珀倾听法',
      bookId: 'book-a',
      bookTitle: '倾听实战手册A',
      chapterId: 'book-a-ch-1',
      chapterTitle: '第一章 琥珀倾听',
      rawSourceText:
        '琥珀倾听法的核心是在对方停顿的三秒内不急着打断，先用微表情和简短点头给出承接信号，让对方把真正担心的事情说完。',
    });
    const cardB = makeCard({
      id: 'card-book-b-1',
      title: '翡翠指南针提问法',
      bookId: 'book-b',
      bookTitle: '深度提问手册B',
      chapterId: 'book-b-ch-1',
      chapterTitle: '第一章 翡翠指南针',
      rawSourceText:
        '翡翠指南针提问法强调把封闭式质问改为开放式探索，例如从你为什么没做好，改为这一步最卡手的地方是什么，帮对方恢复掌控感。',
    });

    const mockTurnAudioProvider: VoiceProvider = {
      transport: 'turn_audio',
      connect: vi.fn(async (config: VoiceConnectConfig) => {
        activeConfig = config;
        return {
          transport: 'turn_audio' as const,
          sendAudioChunk: vi.fn(),
          sendToolResponse: vi.fn(),
          sendTextTurn: vi.fn(async (wireText: string) => {
            wireSentPayloads.push(wireText);
            config.onTranscript('user', wireText);
            if (triggerToolCallOnNextTurn) {
              triggerToolCallOnNextTurn = false;
              await config.onToolCall?.({
                id: 'tc-1',
                name: 'search_knowledge_base',
                args: { query: '翡翠指南针提问法' },
              });
            }
            config.onTranscript(
              'assistant',
              '好的，我结合《深度提问手册B》的翡翠指南针提问法为你展开说明。'
            );
            config.onTurnComplete?.();
          }),
          interrupt: vi.fn(),
          close: vi.fn(async () => undefined),
        };
      }),
    };

    const env = await setupEnv({
      resolveVoiceProvider: async (opts) => {
        if (opts.requestedTransport === 'turn_audio') {
          return {
            provider: mockTurnAudioProvider,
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
    await env.repository.knowledgeRepo.upsertItems([cardA, cardB]);
    await useAppStore.getState().reloadKnowledge();

    await useAppStore.getState().startVoiceSession({
      voiceMode: 'kb_rag',
      loadedKnowledgeIds: [cardA.id],
      bookScope: 'all',
      transport: 'turn_audio',
    });
    expect(activeConfig).not.toBeNull();

    // 3A. 工具调用归集："再详细说一次吧"（自身无书目关键词）命中 search_knowledge_base 返回书 B
    triggerToolCallOnNextTurn = true;
    await useAppStore.getState().sendVoiceText('再详细说一次吧');

    const transcriptAfterTool = useAppStore.getState().voiceTranscript;
    const assistantAfterTool = transcriptAfterTool
      .filter((m) => m.role === 'assistant')
      .at(-1)!;
    expect(assistantAfterTool.turnGrounding?.status).toBe('grounded');
    expect(assistantAfterTool.turnGrounding?.evidenceKind).toBe('tool_retrieved');
    expect(assistantAfterTool.turnGrounding?.sentToModel).toBe(true);
    expect(assistantAfterTool.turnGrounding?.citations.length).toBeGreaterThan(0);
    expect(assistantAfterTool.turnGrounding?.citations[0]?.cardId).toBe(cardB.id);
    expect(assistantAfterTool.turnGrounding?.toolCitations?.[0]?.cardId).toBe(
      cardB.id
    );
    expect(useAppStore.getState().lastTurnGrounding?.evidenceKind).toBe(
      'tool_retrieved'
    );

    // 3B. 模型真实收材与前端引用一致：前端引用书 B，模型请求负载里真的收到书 B 原文，且用户气泡只显示纯净原话！
    const prevPayloadCount = wireSentPayloads.length;
    await useAppStore.getState().sendVoiceText('翡翠指南针提问法怎么用？');
    const latestWirePayload = wireSentPayloads[prevPayloadCount]!;
    expect(latestWirePayload).toContain('翡翠指南针提问法');
    expect(latestWirePayload).toContain('开放式探索');

    const userBubbles = useAppStore
      .getState()
      .voiceTranscript.filter((m) => m.role === 'user');
    const latestUserBubble = userBubbles.at(-1)!;
    expect(latestUserBubble.text).toBe('翡翠指南针提问法怎么用？');
    expect(latestUserBubble.text).not.toContain('本轮知识库参考依据');

    const latestAssistantBubble = useAppStore
      .getState()
      .voiceTranscript.filter((m) => m.role === 'assistant')
      .at(-1)!;
    expect(latestAssistantBubble.turnGrounding?.status).toBe('grounded');
    expect(latestAssistantBubble.turnGrounding?.evidenceKind).toBe(
      'model_context'
    );
    expect(latestAssistantBubble.turnGrounding?.sentToModel).toBe(true);
    expect(
      latestAssistantBubble.turnGrounding?.citations.some(
        (c) => c.cardId === cardB.id
      )
    ).toBe(true);

    // 3C. 原声草稿改发文字（sendPendingClipAsText）带识别文本时先检索并对齐依据再发送
    useAppStore.setState({
      pendingVoiceClip: {
        audioUri: 'data:audio/webm;base64,AAAA',
        audioBase64: 'AAAA',
        mimeType: 'audio/webm',
        durationSec: 3,
        recognizedText: '翡翠指南针提问法如何帮对方恢复掌控感？',
      },
    });
    const retryCountBefore = wireSentPayloads.length;
    const retryOk = await useAppStore.getState().sendPendingClipAsText();
    expect(retryOk).toBe(true);
    expect(wireSentPayloads[retryCountBefore]).toContain('开放式探索');
    expect(useAppStore.getState().lastTurnGrounding?.sentToModel).toBe(true);
    expect(
      useAppStore
        .getState()
        .lastTurnGrounding?.citations.some((c) => c.cardId === cardB.id)
    ).toBe(true);

    // 3D. localOnly 离线按住说话透传 requireLocalOnly: true 给 voiceClipRecorder
    await useAppStore.getState().finishVoiceSession({ preferOfflineReview: true });
    const startRecSpy = vi
      .spyOn(voiceClipRecorder, 'startHoldRecording')
      .mockResolvedValueOnce(undefined);
    const localCard = makeCard({
      id: 'card-local-stt',
      title: '私密录音测试卡',
      bookId: 'book-local-stt',
      bookTitle: '私密书',
      localOnly: true,
    });
    await env.repository.knowledgeRepo.upsertItem(localCard);
    await useAppStore.getState().reloadKnowledge();
    await useAppStore.getState().selectDialogueBookTarget({
      bookId: localCard.bookId!,
      bookTitle: localCard.bookTitle!,
      chapterId: localCard.chapterId!,
      chapterTitle: localCard.chapterTitle!,
      cardId: localCard.id,
    });
    const startedHold = await useAppStore.getState().startHoldToSpeak({
      transport: 'device_speech',
    });
    expect(startedHold).toBe(true);
    expect(startRecSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        requireLocalOnly: true,
      })
    );
  });

  it('4. [P2-1] pickFirstContentCardForBook 彻底跳过 CIP 编目 / 作者简介 / 带空格序言 / 本书赞誉 / 短占位页，优先真实主章与有效阅读进度', () => {
    const cards: KnowledgeItem[] = [
      makeCard({
        id: 'c-cip',
        title: '版权页',
        chapterTitle: '版权信息',
        chapterIndex: 1,
        rawSourceText:
          '图书在版编目（CIP）数据\n高效沟通指南 / 张三著. — 北京：测试出版社，2025.6\nISBN 978-7-111-00000-1\n字数：280千字，第1次印刷。',
      }),
      makeCard({
        id: 'c-author',
        title: '作 者 简 介',
        chapterTitle: '作 者 简 介',
        chapterIndex: 2,
        rawSourceText:
          '作者毕业于知名心理学研究所，长期从事家庭沟通、情绪管理与组织领导力咨询工作，著有多部畅销作品并广受读者欢迎与好评。',
      }),
      makeCard({
        id: 'c-preface-spaced',
        title: '前 言',
        chapterTitle: '前 言',
        chapterIndex: 3,
        rawSourceText:
          '写这本书的初衷源于我在过去十年里收集到的数百个沟通故事，希望能陪伴每一位读者更从容地面对日常分歧与压力。',
      }),
      makeCard({
        id: 'c-self-preface',
        title: '自 序',
        chapterTitle: '自 序',
        chapterIndex: 4,
        rawSourceText:
          '回顾这几年的研究历程，我深深体会到倾听比说服更有力量，于是整理成册与大家分享我的思考和感悟。',
      }),
      makeCard({
        id: 'c-summary',
        title: '内 容 提 要',
        chapterTitle: '内 容 提 要',
        chapterIndex: 5,
        rawSourceText:
          '本书系统介绍了观察、感受、需要与请求四个维度的沟通原则，适合职场人士与家庭成员日常实践阅读。',
      }),
      makeCard({
        id: 'c-praise',
        title: '本书赞誉',
        chapterTitle: '本书赞誉',
        chapterIndex: 6,
        rawSourceText:
          '这是一部改变无数人沟通方式的经典之作，多位心理学家与企业管理者联袂推荐，值得案头常备反复翻阅。',
      }),
      makeCard({
        id: 'c-readers',
        title: '名人及读者好评',
        chapterTitle: '名人及读者好评',
        chapterIndex: 7,
        rawSourceText:
          '读完这本书后我第一次真正听懂了伴侣抱怨背后的脆弱，家庭氛围比以前温和轻松了许多，强烈推荐给所有人。',
      }),
      makeCard({
        id: 'c-toc',
        title: '总目录',
        chapterTitle: '总目录',
        chapterIndex: 8,
        rawSourceText:
          '第一章 先接住情绪\n第二章 说清事实\n第三章 表达需求\n第四章 提出请求\n第五章 冲突复盘',
      }),
      makeCard({
        id: 'c-short',
        title: '第一部',
        chapterTitle: '第一部',
        chapterIndex: 9,
        rawSourceText: '插图占位',
      }),
      makeCard({
        id: 'c-ch1',
        title: '第一章 先接住情绪再谈方案',
        chapterTitle: '第一章 先接住情绪再谈方案',
        chapterIndex: 10,
        rawSourceText:
          '当对方处于高压或委屈状态时，大脑杏仁核正处在警觉防御模式。此时直接抛出一连串解决方案，对方往往会觉得自己的感受被草率忽略。相反，先用一两句具体复述去接住对方的处境与情绪，能显著降低防备心，把对话重新拉回并肩合作的频道。',
      }),
      makeCard({
        id: 'c-ch2',
        title: '第二章 用具体事实替代笼统指责',
        chapterTitle: '第二章 用具体事实替代笼统指责',
        chapterIndex: 11,
        rawSourceText:
          '笼统的评价词如你总是迟到、你太不负责任，会瞬间触发对方的自我辩护。把语言切换成摄像机镜头拍下的可核验事实，比如本周两次例会分别晚了十分钟，再说出你的担心与期待，沟通效率会提升数倍。',
      }),
    ];

    // 默认挑选必须跳过全部 9 张前置/占位页，精准命中第一章
    const pickedDefault = pickFirstContentCardForBook(null, {
      fallbackItems: cards,
    });
    expect(pickedDefault.cardId).toBe('c-ch1');
    expect(pickedDefault.chapterTitle).toBe('第一章 先接住情绪再谈方案');

    // 第 0 优先：若用户阅读进度已读到第二章（真实正文卡），优先回到第二章
    const pickedFromProgress = pickFirstContentCardForBook(null, {
      fallbackItems: cards,
      preferReadingProgress: true,
      readingProgress: {
        bookId: 'book-default',
        cardId: 'c-ch2',
        chapterIndex: 10,
        chapterTitle: '第二章 用具体事实替代笼统指责',
        scrollOffset: 120,
        completedCardIds: ['c-ch1'],
        bookmarkedCardIds: [],
        updatedAt: FIXED_NOW,
      },
    });
    expect(pickedFromProgress.cardId).toBe('c-ch2');

    // 若阅读进度不小心停在 CIP 页，必须拒绝 CIP 并回退到第一章真实正文
    const pickedSkipCipProgress = pickFirstContentCardForBook(null, {
      fallbackItems: cards,
      preferReadingProgress: true,
      readingProgress: {
        bookId: 'book-default',
        cardId: 'c-cip',
        chapterIndex: 0,
        chapterTitle: '版权信息',
        scrollOffset: 0,
        completedCardIds: [],
        bookmarkedCardIds: [],
        updatedAt: FIXED_NOW,
      },
    });
    expect(pickedSkipCipProgress.cardId).toBe('c-ch1');
  });

  it('5. [P2-2] 3 张到期复习卡 A/B/C + 1 张新卡 X 连续换题顺滑形成 A -> B -> C -> X -> A 循环，绝不卡死在 X', async () => {
    const env = await setupEnv();
    await useAppStore.getState().bootstrap(TODAY);

    // 清空内置卡，构造严格可控的 3 张到期卡 + 1 张新卡数据集
    const snap = await env.repository.exportSnapshot();
    const cardA = makeCard({
      id: 'due-a',
      title: '到期卡A',
      mastery: 'review',
      nextReviewAt: '2026-12-17',
      reviewCount: 2,
    });
    const cardB = makeCard({
      id: 'due-b',
      title: '到期卡B',
      mastery: 'review',
      nextReviewAt: '2026-12-17',
      reviewCount: 2,
    });
    const cardC = makeCard({
      id: 'due-c',
      title: '到期卡C',
      mastery: 'review',
      nextReviewAt: '2026-12-17',
      reviewCount: 2,
    });
    const cardX = makeCard({
      id: 'new-x',
      title: '新知卡X',
      mastery: 'new',
      nextReviewAt: null,
      reviewCount: 0,
    });
    await env.repository.importSnapshot({
      ...snap,
      tables: {
        ...snap.tables,
        knowledge_items: [cardA, cardB, cardC, cardX],
      },
    });
    await useAppStore.getState().bootstrap(TODAY);

    const getDisplayedId = () => {
      const q = useAppStore.getState().dailyStudyQueue;
      const d =
        q.find((r) => r.kind === 'review') ??
        q.find((r) => r.kind === 'new') ??
        q[0];
      return d?.item.id ?? null;
    };

    const sequence: Array<string | null> = [getDisplayedId()];
    for (let step = 0; step < 5; step += 1) {
      await useAppStore.getState().shuffleTodayStudyCard();
      sequence.push(getDisplayedId());
      expect(useAppStore.getState().toast?.message).not.toContain(
        '当前只有这一张'
      );
    }

    // 应遍历全部 3 张到期卡 + 1 张新卡 X，并在 X 之后顺滑绕回到期卡而非卡死在 X
    const firstFour = sequence.slice(0, 4);
    expect(new Set(firstFour)).toEqual(
      new Set(['due-a', 'due-b', 'due-c', 'new-x'])
    );
    expect(sequence[3]).toBe('new-x');
    expect(sequence[4]).not.toBe('new-x');
    expect(['due-a', 'due-b', 'due-c']).toContain(sequence[4]);
    expect(sequence[5]).not.toBe(sequence[4]);
  });

  it('6. [P2-3] 私有鉴权书源封面缓存去重 & 拉取失败严禁把私源 HTTP URL 写入 bookCoversByBookId 或 bookShelf，改址/删源自动清缓存', async () => {
    const epubBytes = buildThreeChapterEpub('私源封面测试书', '测试作者');
    const sha256 = await computeSha256Hex(epubBytes);
    let coverShouldFail = true;
    let coverFetchCalls = 0;

    const bookItem: BookSourceBookItem = {
      id: 'priv-book-1',
      code: 'priv-1',
      title: '私源封面测试书',
      author: '测试作者',
      categoryId: 'cat-empathy',
      dimension: 'empathy',
      format: 'epub',
      path: 'books/priv-1.epub',
      coverPath: 'covers/priv-1.png',
      sizeBytes: epubBytes.byteLength,
      sha256,
    };

    const catalog: BookSourceCatalog = {
      schemaVersion: 1,
      sourceName: '私有书源',
      updatedAt: FIXED_NOW,
      basePath: '',
      categories: [
        { id: 'cat-empathy', label: '高情商沟通', dimension: 'empathy' },
      ],
      books: [bookItem],
    };

    const fetchImpl: BookSourceFetchLike = async (url, init) => {
      const headers = new Headers(init?.headers);
      if (headers.get('authorization') !== 'Bearer secret-token-xyz') {
        return new Response('Unauthorized', { status: 401 });
      }
      if (url.endsWith('/catalog.json')) {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/books/priv-1.epub')) {
        return new Response(Buffer.from(epubBytes), {
          status: 200,
          headers: { 'content-type': 'application/epub+zip' },
        });
      }
      if (url.endsWith('/covers/priv-1.png')) {
        coverFetchCalls += 1;
        if (coverShouldFail) {
          return new Response('Forbidden', { status: 403 });
        }
        return new Response(Buffer.from(VALID_PNG_BYTES), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    await setupEnv({ bookSourceFetch: fetchImpl });
    await useAppStore.getState().bootstrap(TODAY);

    await useAppStore.getState().saveBookSource({
      id: 'src-private',
      name: '私有鉴权书源',
      catalogUrl: 'https://private-books.example.com/catalog.json',
      authType: 'bearer',
      secret: 'secret-token-xyz',
    });
    await useAppStore.getState().loadBookSourceCatalog('src-private');

    // A) 私源封面拉取失败（403）且 EPUB 无内嵌封面 -> 导入成功，但绝不回退写入原始 HTTP URL！
    const importRes = await useAppStore.getState().importBookFromBookSource({
      sourceId: 'src-private',
      book: bookItem,
    });
    expect(importRes.ok).toBe(true);
    expect(importRes.bookId).toBe('booksource:src-private:priv-book-1');
    expect(
      useAppStore.getState().bookCoversByBookId[importRes.bookId!]
    ).toBeUndefined();
    const shelfBookAfterFail = useAppStore
      .getState()
      .getBookById(importRes.bookId!);
    expect(shelfBookAfterFail?.coverUri ?? null).toBeNull();

    // 防御性校验：即使显式尝试 setBookCoverUri 写入私有源原始 HTTP URL 也必须被拦截
    await useAppStore
      .getState()
      .setBookCoverUri(
        importRes.bookId!,
        'https://private-books.example.com/covers/priv-1.png'
      );
    expect(
      useAppStore.getState().bookCoversByBookId[importRes.bookId!]
    ).toBeUndefined();

    // B) 恢复封面可用 -> resolvePrivateBookCover 并发去重（双并发仅发 1 次请求）并写入内存 Data URI 缓存
    coverShouldFail = false;
    const callsBeforeResolve = coverFetchCalls;
    const [uri1, uri2] = await Promise.all([
      useAppStore
        .getState()
        .resolvePrivateBookCover('src-private', bookItem, { forceRetry: true }),
      useAppStore
        .getState()
        .resolvePrivateBookCover('src-private', bookItem, { forceRetry: true }),
    ]);
    expect(coverFetchCalls - callsBeforeResolve).toBe(1);
    expect(uri1).toMatch(/^data:image\/png;base64,/);
    expect(uri2).toBe(uri1);
    expect(
      useAppStore.getState().privateBookCoverDataUris['src-private:priv-book-1']
    ).toBe(uri1);

    // C) 书源改 URL 或删除 -> 立即清空该书源的私有封面内存缓存
    await useAppStore.getState().saveBookSource({
      id: 'src-private',
      name: '私有鉴权书源',
      catalogUrl: 'https://private-books-v2.example.com/catalog.json',
      authType: 'bearer',
      secret: 'secret-token-xyz',
    });
    expect(
      useAppStore.getState().privateBookCoverDataUris['src-private:priv-book-1']
    ).toBeUndefined();
  });

  it('7. [P2-5] 同名自建笔记《非暴力沟通.md》不阻挡书城原书 #144 下载；旧版拍平结构可被检测并无损升级（保留批注/收藏/掌握度/localOnly/阅读进度）', async () => {
    const epubBytes = buildThreeChapterEpub('非暴力沟通', '马歇尔·卢森堡');
    const sha256 = await computeSha256Hex(epubBytes);

    const catalogBook144: BookSourceBookItem = {
      id: '144',
      code: '144',
      title: '非暴力沟通',
      author: '马歇尔·卢森堡',
      categoryId: 'cat-empathy',
      dimension: 'empathy',
      format: 'epub',
      path: 'books/144.epub',
      sizeBytes: epubBytes.byteLength,
      sha256,
      chapterCount: 3,
    };

    const catalog: BookSourceCatalog = {
      schemaVersion: 1,
      sourceName: '经典书库',
      updatedAt: FIXED_NOW,
      basePath: '',
      categories: [
        { id: 'cat-empathy', label: '高情商沟通', dimension: 'empathy' },
      ],
      books: [catalogBook144],
    };

    const fetchImpl: BookSourceFetchLike = async (url) => {
      if (url.endsWith('/catalog.json')) {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/books/144.epub')) {
        return new Response(Buffer.from(epubBytes), {
          status: 200,
          headers: { 'content-type': 'application/epub+zip' },
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const env = await setupEnv({ bookSourceFetch: fetchImpl });
    await useAppStore.getState().bootstrap(TODAY);

    // 7A. 先导入用户自建本地笔记《非暴力沟通.md》
    const personalPreview = await useAppStore.getState().previewDocumentImport({
      fileName: '非暴力沟通.md',
      rawText:
        '# 我的非暴力沟通读书摘录\n\n这是我平时自己整理的一页沟通笔记，用来提醒自己先听情绪再谈问题。',
      bookTitle: '非暴力沟通',
      bookAuthor: '我自己的笔记',
      dimension: 'empathy',
      preferOffline: true,
    });
    const personalCommitted = await useAppStore.getState().commitDocumentImport({
      sourceGroupId: personalPreview.sourceGroupId,
      bookId: personalPreview.bookId,
      bookTitle: personalPreview.bookTitle,
      bookAuthor: personalPreview.bookAuthor,
      bookCoverColor: personalPreview.bookCoverColor,
      cards: personalPreview.cards,
    });
    expect(personalCommitted.bookId).toBeTruthy();

    await useAppStore.getState().saveBookSource({
      id: 'src-classic',
      name: '经典书库',
      catalogUrl: 'https://classic-books.example.com/catalog.json',
      authType: 'none',
    });
    await useAppStore.getState().loadBookSourceCatalog('src-classic');

    // 状态检查：仅命中 matchedPersonalBookId，importedBookId 必须为 null（绝不阻挡下载原书！）
    const statusBefore = useAppStore
      .getState()
      .findBookImportStatusForCatalogBook(catalogBook144, 'src-classic');
    expect(statusBefore.importedBookId).toBeNull();
    expect(statusBefore.matchedPersonalBookId).toBe(personalCommitted.bookId);

    // 下载并入架 #144 原书 -> 两本和平共存、互不覆盖
    const imported144 = await useAppStore.getState().importBookFromBookSource({
      sourceId: 'src-classic',
      book: catalogBook144,
    });
    expect(imported144.ok).toBe(true);
    expect(imported144.alreadyImported).toBe(false);
    expect(imported144.bookId).toBe('booksource:src-classic:144');
    expect(
      useAppStore.getState().getBookById(personalCommitted.bookId!)
    ).not.toBeNull();
    expect(
      useAppStore.getState().getBookById('booksource:src-classic:144')
    ).not.toBeNull();

    // 7B. 模拟旧版 v5.0 拍平结构（整本 3 章被压成 1 章 1 节）并带个人批注、收藏、掌握度与 localOnly
    const snap = await env.repository.exportSnapshot();
    const legacyFlattenedCard = makeCard({
      id: 'kb-legacy-flat-1',
      title: '第一章 区分观察与评论',
      bookId: 'booksource:src-classic:144',
      bookTitle: '非暴力沟通',
      bookAuthor: '马歇尔·卢森堡',
      chapterId: 'booksource:src-classic:144-ch-1',
      chapterIndex: 1,
      chapterTitle: '第一章 区分观察与评论',
      userNote: '这是我在旧版里珍贵的个人批注：开会时先说事实！',
      bookmarked: true,
      mastery: 'review',
      reviewCount: 4,
      nextReviewAt: '2026-12-25',
      localOnly: true,
    });
    await env.repository.importSnapshot({
      ...snap,
      tables: {
        ...snap.tables,
        knowledge_items: [
          ...snap.tables.knowledge_items.filter(
            (it) => it.bookId !== 'booksource:src-classic:144'
          ),
          legacyFlattenedCard,
        ],
      },
    });
    await useAppStore.getState().reloadKnowledge();
    await useAppStore.getState().saveBookReadingPosition({
      bookId: 'booksource:src-classic:144',
      cardId: legacyFlattenedCard.id,
      chapterIndex: 0,
      chapterTitle: legacyFlattenedCard.chapterTitle!,
      scrollOffset: 360,
    });

    const upgradeHint = useAppStore
      .getState()
      .getBookStructureUpgradeHint('src-classic', catalogBook144);
    expect(upgradeHint).not.toBeNull();
    expect(upgradeHint!.needsUpgrade).toBe(true);
    expect(upgradeHint!.existingChapters).toBe(1);
    expect(upgradeHint!.catalogChapters).toBe(3);

    const upgradeRes = await useAppStore.getState().upgradeImportedBookStructure({
      sourceId: 'src-classic',
      book: catalogBook144,
    });
    expect(upgradeRes.ok).toBe(true);
    expect(upgradeRes.bookId).toBe('booksource:src-classic:144');
    expect(upgradeRes.preservedNotes).toBe(1);

    const upgradedBook = useAppStore
      .getState()
      .getBookById('booksource:src-classic:144')!;
    expect(upgradedBook.chapters.length).toBe(3);
    const ch1Upgraded = upgradedBook.chapters[0]!.cards[0]!;
    expect(ch1Upgraded.userNote).toContain('珍贵的个人批注');
    expect(ch1Upgraded.bookmarked).toBe(true);
    expect(ch1Upgraded.mastery).toBe('review');
    expect(ch1Upgraded.reviewCount).toBe(4);
    expect(ch1Upgraded.localOnly).toBe(true);

    // 升级后结构偏差提示归零，阅读进度也已迁移到新 cardId
    const hintAfter = useAppStore
      .getState()
      .getBookStructureUpgradeHint('src-classic', catalogBook144);
    expect(hintAfter?.needsUpgrade).toBe(false);
    expect(
      useAppStore.getState().readingProgressByBook['booksource:src-classic:144']
        ?.cardId
    ).toBe(ch1Upgraded.id);
  });
});
