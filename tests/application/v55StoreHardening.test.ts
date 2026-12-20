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
  DEFAULT_VOICE_PRIVACY_KEY,
  LocalEndpointConfigStore,
  MemorySecretStore,
  type KeyValueStorage,
} from '../../src/infrastructure/storage/secretStore';
import { DeviceSpeechVoiceProvider } from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';
import type { VoiceProviderResolver } from '../../src/application';
import type {
  VoiceConnectConfig,
  VoiceProvider,
} from '../../src/ports/voiceProvider';
import { voiceClipRecorder } from '../../src/platform/voiceClipRecorder';
import {
  isCitationExcerptInInstruction,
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
// 极简合法 ZIP / EPUB 构造器（零外部依赖）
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

function buildSimpleThreeChapterEpub(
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
  sharedStorage?: KeyValueStorage;
}): Promise<TestEnv> {
  const db = new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  await repository.initialize();

  const storage = options?.sharedStorage ?? createMemoryKeyValueStorage();
  const prefsStorage = options?.prefsStorage ?? createMemoryKeyValueStorage();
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

async function seedOnlineVoiceEndpoint(
  env: TestEnv,
  allowUserNoteInVoiceTools = false
): Promise<void> {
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
    allowUserNoteInVoiceTools,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  resetAppStoreForTests();
  setAppPreferencesStorageForTests(null);
  resetAppRuntimeForTests();
});

describe('v5.5.0 Store 核心加固回归测试（Wave 2）', () => {
  // =========================================================================
  // P0-1：局部 saveVoicePreferences + 跨标签撤权同步 + 发送前重读隐私键
  // =========================================================================

  it('P0-1：双标签页模拟——A 端关闭 allowUserNoteInVoiceTools 后，B 端旧内存态点静音 toggleVoiceAutoSpeak 绝不复活隐私授权，且在线发送前拦截', async () => {
    const sharedStorage = createMemoryKeyValueStorage();
    const sentPayloads: string[] = [];
    let closedCount = 0;

    const mockLiveProvider: VoiceProvider = {
      transport: 'gemini_live',
      connect: vi.fn(async (config: VoiceConnectConfig) => ({
        transport: 'gemini_live' as const,
        sendAudioChunk: vi.fn(),
        sendToolResponse: vi.fn(),
        sendTextTurn: vi.fn(async (text: string) => {
          sentPayloads.push(text);
          config.onTranscript('user', text);
          config.onTranscript('assistant', '收到');
          config.onTurnComplete?.();
        }),
        interrupt: vi.fn(),
        close: vi.fn(async () => {
          closedCount += 1;
        }),
      })),
    };

    const env = await setupEnv({
      sharedStorage,
      resolveVoiceProvider: async () => ({
        provider: mockLiveProvider,
        transport: 'gemini_live',
        endpointId: 'ep-gemini-voice',
      }),
    });
    await seedOnlineVoiceEndpoint(env, true);
    await useAppStore.getState().bootstrap(TODAY);

    // B 端此刻内存态允许私人批注外发，并开启在线会话
    expect(
      useAppStore.getState().voicePreferences.allowUserNoteInVoiceTools
    ).toBe(true);
    useAppStore.getState().setVoiceScreenFocused(true);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'gemini_live',
    });
    expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();

    // 模拟 A 端（另一个标签页共享同一底层存储）关闭 allowUserNoteInVoiceTools
    const tabAEndpointStore = new LocalEndpointConfigStore({
      storage: sharedStorage,
    });
    await tabAEndpointStore.patchVoicePreferences({
      allowUserNoteInVoiceTools: false,
    });

    // B 端内存尚未同步（仍以为 allowUserNoteInVoiceTools === true）
    expect(
      useAppStore.getState().voicePreferences.allowUserNoteInVoiceTools
    ).toBe(true);

    // B 端用户此时点击静音（toggleVoiceAutoSpeak）
    const nextAutoSpeak = await useAppStore.getState().toggleVoiceAutoSpeak();
    expect(nextAutoSpeak).toBe(false);

    // 断言 1：落盘隐私授权仍为 false，绝未被 B 端旧内存态覆写回 true！
    const persistedPrefs = await env.endpointStore.getVoicePreferences();
    expect(persistedPrefs.allowUserNoteInVoiceTools).toBe(false);
    expect(persistedPrefs.autoSpeakReplies).toBe(false);
    expect(
      useAppStore.getState().voicePreferences.allowUserNoteInVoiceTools
    ).toBe(false);
    // 同步发现撤权后已自动断开旧在线会话
    expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
    expect(closedCount).toBeGreaterThanOrEqual(1);

    // 再次验证：若未点静音、直接在 B 端旧会话中调用 sendVoiceText，发送前实时核验落盘隐私键必须拦截并断开会话
    await env.endpointStore.patchVoicePreferences({
      allowUserNoteInVoiceTools: true,
    });
    await useAppStore.getState().refreshAll(TODAY);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'gemini_live',
    });
    expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();

    // A 端再次静默撤权
    await tabAEndpointStore.patchVoicePreferences({
      allowUserNoteInVoiceTools: false,
    });
    const sendRes = await useAppStore
      .getState()
      .sendVoiceText('撤权后不该发出这句话');
    expect(sendRes).toBeNull();
    expect(sentPayloads).toHaveLength(0);
    expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
  });

  it('P0-1：Web storage 跨标签撤权事件监听自动同步偏好并断开活跃在线会话，且修改语速/音色不断开会话', async () => {
    const sharedStorage = createMemoryKeyValueStorage();
    const listeners = new Map<string, Set<(e: StorageEvent) => void>>();
    const mockWindow = {
      addEventListener: vi.fn((type: string, fn: (e: StorageEvent) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      }),
      removeEventListener: vi.fn(
        (type: string, fn: (e: StorageEvent) => void) => {
          listeners.get(type)?.delete(fn);
        }
      ),
    };
    vi.stubGlobal('window', mockWindow);

    try {
      const mockLiveProvider: VoiceProvider = {
        transport: 'gemini_live',
        connect: vi.fn(async () => ({
          transport: 'gemini_live' as const,
          sendAudioChunk: vi.fn(),
          sendToolResponse: vi.fn(),
          sendTextTurn: vi.fn(),
          interrupt: vi.fn(),
          close: vi.fn(async () => undefined),
        })),
      };

      const env = await setupEnv({
        sharedStorage,
        resolveVoiceProvider: async () => ({
          provider: mockLiveProvider,
          transport: 'gemini_live',
          endpointId: 'ep-gemini-voice',
        }),
      });
      await seedOnlineVoiceEndpoint(env, true);
      await useAppStore.getState().bootstrap(TODAY);
      useAppStore.getState().setVoiceScreenFocused(true);
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
      });
      const sessionIdBefore = useAppStore.getState().activeVoiceSessionId;
      expect(sessionIdBefore).not.toBeNull();

      // 修改 ttsRate / geminiVoiceName 绝不断开活跃在线会话
      await useAppStore.getState().saveVoicePreferences({
        ttsRate: 1.15,
        geminiVoiceName: 'Aoede',
      });
      expect(useAppStore.getState().activeVoiceSessionId).toBe(sessionIdBefore);

      // 另一标签页撤权并触发 storage 事件
      const tabAStore = new LocalEndpointConfigStore({
        storage: sharedStorage,
      });
      await tabAStore.patchVoicePreferences({
        allowUserNoteInVoiceTools: false,
      });

      const storageHandlers = Array.from(listeners.get('storage') ?? []);
      expect(storageHandlers).toHaveLength(1);
      storageHandlers[0]!({
        key: DEFAULT_VOICE_PRIVACY_KEY,
      } as StorageEvent);

      // 等待异步 storage 监听处理完成
      await new Promise((r) => setTimeout(r, 30));
      expect(
        useAppStore.getState().voicePreferences.allowUserNoteInVoiceTools
      ).toBe(false);
      expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // =========================================================================
  // P0-2：切静音统一清空所有播报状态 + localOnly 朗读透传 requireLocalVoiceOnly
  // =========================================================================

  it('P0-2：toggleVoiceAutoSpeak 切静音立刻清零 playingAudioKey/isPlayingFullSession/fullSessionPlayingIndex，且 localOnly 单句/全程回听透传 requireLocalVoiceOnly', async () => {
    const env = await setupEnv();
    await useAppStore.getState().bootstrap(TODAY);

    const localCard = makeCard({
      id: 'kb-local-tts-1',
      title: '私密复盘卡片',
      bookId: 'book-local-tts',
      bookTitle: '私密日记书',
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

    const speakSpy = vi
      .spyOn(voiceClipRecorder, 'speakCoachText')
      .mockImplementation(() => {
        // 保持播放中不立即触发 onEnded
      });
    const stopCoachSpy = vi
      .spyOn(voiceClipRecorder, 'stopCoachSpeech')
      .mockImplementation(() => undefined);
    const stopAudioSpy = vi
      .spyOn(voiceClipRecorder, 'stopAudioPlayback')
      .mockImplementation(() => undefined);

    // 1. localOnly 单句点播透传 requireLocalVoiceOnly: true
    useAppStore.getState().toggleSpeakCoachReply('coach-0', '这是一句私密卡片的朗读内容');
    expect(speakSpy).toHaveBeenCalledTimes(1);
    expect(speakSpy.mock.calls[0]?.[1]?.requireLocalVoiceOnly).toBe(true);
    expect(useAppStore.getState().playingAudioKey).toBe('coach-0');

    // 2. 正在单句播放中点击静音 -> 立刻清零 playingAudioKey 与所有播报态
    await useAppStore.getState().toggleVoiceAutoSpeak();
    expect(useAppStore.getState().playingAudioKey).toBeNull();
    expect(useAppStore.getState().isPlayingFullSession).toBe(false);
    expect(useAppStore.getState().fullSessionPlayingIndex).toBeNull();
    expect(useAppStore.getState().isPreviewingVoiceTone).toBe(false);
    expect(stopCoachSpy).toHaveBeenCalled();
    expect(stopAudioSpy).toHaveBeenCalled();

    // 3. 恢复自动播报后启动全程回听（无原声 assistant 走 TTS），透传 requireLocalVoiceOnly: true；再切静音立刻停止并清零
    await useAppStore.getState().toggleVoiceAutoSpeak();
    const replayPromise = useAppStore.getState().togglePlayFullSessionReplay([
      {
        role: 'assistant',
        text: '私密全程回听第一句',
        timestamp: FIXED_NOW,
      },
    ]);
    await Promise.resolve();
    expect(useAppStore.getState().isPlayingFullSession).toBe(true);
    expect(useAppStore.getState().fullSessionPlayingIndex).toBe(0);
    expect(useAppStore.getState().playingAudioKey).toBe('full-replay-0');
    expect(speakSpy.mock.calls.at(-1)?.[1]?.requireLocalVoiceOnly).toBe(true);

    await useAppStore.getState().toggleVoiceAutoSpeak();
    await replayPromise;
    expect(useAppStore.getState().isPlayingFullSession).toBe(false);
    expect(useAppStore.getState().fullSessionPlayingIndex).toBeNull();
    expect(useAppStore.getState().playingAudioKey).toBeNull();
  });

  // =========================================================================
  // P0-3：书级原子事务升级、并发保护他书、书级回滚与诚实多书签恢复清单
  // =========================================================================

  it('P0-3：书级原子事务升级 bookA 期间并发写入 bookB 与新划线完全不受影响，且多书签无法匹配时如实返回 recoverySummary', async () => {
    const epubBytes = buildSimpleThreeChapterEpub('非暴力沟通', '马歇尔·卢森堡');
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
      chapterCount: 3,
      dimension: 'empathy',
    };
    const catalog: BookSourceCatalog = {
      schemaVersion: 1,
      sourceName: '经典书库',
      updatedAt: FIXED_NOW,
      basePath: '',
      categories: [
        { id: 'cat-empathy', label: '高情商沟通', dimension: 'empathy' },
      ],
      books: [catalogBook],
    };

    let onDownloadStart: (() => Promise<void>) | null = null;
    const mockFetch: BookSourceFetchLike = async (url) => {
      if (url.endsWith('/catalog.json')) {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/books/nvc.epub')) {
        if (onDownloadStart) await onDownloadStart();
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

    const bookAId = 'booksource:src-classic:144';
    const bookBId = 'book-other-concurrent';

    // bookA 有 1 张可精确命中第一章 + 3 张无法命中的旧书签卡（共 4 处旧书签）
    const bookACards: KnowledgeItem[] = [
      makeCard({
        id: 'kb-a-exact',
        title: '第一章 区分观察与评论',
        chapterTitle: '第一章 区分观察与评论',
        chapterId: `${bookAId}-ch-1`,
        chapterIndex: 1,
        bookId: bookAId,
        bookTitle: '非暴力沟通',
        bookmarked: true,
        userNote: '精确命中的批注',
      }),
      makeCard({
        id: 'kb-a-unmatched-1',
        title: '旧合并段甲',
        chapterTitle: '旧合并段甲',
        chapterId: `${bookAId}-ch-10`,
        chapterIndex: 10,
        bookId: bookAId,
        bookTitle: '非暴力沟通',
        bookmarked: true,
        rawSourceText: '旧合并段甲的独特旧内容，不与任何新章重合。',
      }),
      makeCard({
        id: 'kb-a-unmatched-2',
        title: '旧合并段乙',
        chapterTitle: '旧合并段乙',
        chapterId: `${bookAId}-ch-11`,
        chapterIndex: 11,
        bookId: bookAId,
        bookTitle: '非暴力沟通',
        bookmarked: true,
        rawSourceText: '旧合并段乙的独特旧内容，不与任何新章重合。',
      }),
      makeCard({
        id: 'kb-a-unmatched-3',
        title: '旧合并段丙',
        chapterTitle: '旧合并段丙',
        chapterId: `${bookAId}-ch-12`,
        chapterIndex: 12,
        bookId: bookAId,
        bookTitle: '非暴力沟通',
        bookmarked: true,
        rawSourceText: '旧合并段丙的独特旧内容，不与任何新章重合。',
      }),
    ];
    await env.repository.knowledgeRepo.upsertItems(bookACards);
    await useAppStore.getState().reloadKnowledge();

    // 确认 importSnapshot 绝对不被调用！
    const importSnapshotSpy = vi.spyOn(env.repository, 'importSnapshot');

    // 在下载 bookA 期间模拟另一标签页并发写入：新书 bookB + bookA 变为 localOnly + 新批注 + bookB 新划线与进度
    onDownloadStart = async () => {
      await env.repository.knowledgeRepo.upsertItems([
        makeCard({
          id: 'kb-b-concurrent-1',
          title: '并发新增书籍B第一章',
          chapterTitle: '第一章 投资安全边际',
          chapterId: `${bookBId}-ch-1`,
          chapterIndex: 1,
          bookId: bookBId,
          bookTitle: '并发新书B',
        }),
        {
          ...bookACards[0]!,
          localOnly: true,
          userNote: '并发期间新增的私密批注',
        },
      ]);
      await env.prefsStorage.setItem(
        'lumitalk.v4.reading_progress.v1',
        JSON.stringify({
          [bookBId]: {
            bookId: bookBId,
            cardId: 'kb-b-concurrent-1',
            chapterIndex: 0,
            chapterTitle: '第一章 投资安全边际',
            scrollOffset: 300,
            completedCardIds: ['kb-b-concurrent-1'],
            bookmarkedCardIds: ['kb-b-concurrent-1'],
            updatedAt: '2026-12-19T12:00:00.000Z',
          },
        })
      );
      await env.prefsStorage.setItem(
        'lumitalk.v4.reading_notes.v1',
        JSON.stringify([
          {
            id: 'rnote-bookb-concurrent',
            bookId: bookBId,
            bookTitle: '并发新书B',
            chapterIndex: 0,
            chapterTitle: '第一章 投资安全边际',
            cardId: 'kb-b-concurrent-1',
            passage: '安全边际是价值投资的基石',
            note: '他书并发划线绝不可被 bookA 升级抹掉',
            createdAt: FIXED_NOW,
          },
        ])
      );
    };

    const res = await useAppStore.getState().upgradeImportedBookStructure({
      sourceId: 'src-classic',
      book: catalogBook,
    });

    expect(res.ok).toBe(true);
    expect(importSnapshotSpy).not.toHaveBeenCalled();

    // 诚实多书签恢复清单：1 处精确恢复，3 处回迁合并至正文锚点
    expect(res.recoverySummary).toBeDefined();
    expect(res.recoverySummary!.exactMatchedBookmarks).toBe(1);
    expect(res.recoverySummary!.fallbackMergedBookmarks).toBe(3);
    expect(res.recoverySummary!.unmatchedTitles).toEqual(
      expect.arrayContaining(['旧合并段甲', '旧合并段乙', '旧合并段丙'])
    );
    expect(useAppStore.getState().toast?.message).toContain('精确恢复 1 处书签');
    expect(useAppStore.getState().toast?.message).toContain('3 处回迁合并至正文锚点');

    // bookB、新划线、新进度、bookA 的 localOnly 与新批注全部完好保留
    const allItemsAfter = await env.repository.knowledgeRepo.listItems();
    const bookBItemsAfter = allItemsAfter.filter((it) => it.bookId === bookBId);
    expect(bookBItemsAfter).toHaveLength(1);
    expect(bookBItemsAfter[0]!.id).toBe('kb-b-concurrent-1');

    const bookAItemsAfter = allItemsAfter.filter((it) => it.bookId === bookAId);
    expect(bookAItemsAfter.length).toBeGreaterThanOrEqual(3);
    expect(bookAItemsAfter.every((it) => it.localOnly === true)).toBe(true);
    expect(
      bookAItemsAfter.some((it) =>
        it.userNote.includes('并发期间新增的私密批注')
      )
    ).toBe(true);

    expect(useAppStore.getState().readingProgressByBook[bookBId]?.cardId).toBe(
      'kb-b-concurrent-1'
    );
    expect(
      useAppStore
        .getState()
        .readingNotes.some((n) => n.id === 'rnote-bookb-concurrent')
    ).toBe(true);
  });

  it('P0-3：存储配额不足触发书级事务回滚时，原书 bookA 完整恢复且绝不抹掉并发写入的 bookB', async () => {
    const epubBytes = buildSimpleThreeChapterEpub('非暴力沟通', '马歇尔·卢森堡');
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
      chapterCount: 3,
      dimension: 'empathy',
    };
    const catalog: BookSourceCatalog = {
      schemaVersion: 1,
      sourceName: '经典书库',
      updatedAt: FIXED_NOW,
      basePath: '',
      categories: [
        { id: 'cat-empathy', label: '高情商沟通', dimension: 'empathy' },
      ],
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
    let failProgressWrite = false;
    const quotaStorage: KeyValueStorage = {
      getItem: (k) => backingStorage.getItem(k),
      setItem: async (k, v) => {
        if (failProgressWrite && k === 'lumitalk.v4.reading_progress.v1') {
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

    const bookAId = 'booksource:src-classic:144';
    const bookBId = 'book-b-survives-rollback';
    await env.repository.knowledgeRepo.upsertItems([
      makeCard({
        id: 'kb-a-orig-1',
        title: '旧版唯一章节',
        chapterTitle: '旧版唯一章节',
        bookId: bookAId,
        bookTitle: '非暴力沟通',
        bookmarked: true,
        userNote: '配额回滚后必须完好无损的批注',
      }),
      makeCard({
        id: 'kb-b-survive-1',
        title: '另一本书B',
        chapterTitle: '另一本书B第一章',
        bookId: bookBId,
        bookTitle: '另一本书B',
      }),
    ]);
    await useAppStore.getState().reloadKnowledge();
    await useAppStore.getState().saveBookReadingPosition({
      bookId: bookAId,
      cardId: 'kb-a-orig-1',
      chapterIndex: 0,
      chapterTitle: '旧版唯一章节',
      scrollOffset: 100,
    });

    const importSnapshotSpy = vi.spyOn(env.repository, 'importSnapshot');
    failProgressWrite = true;
    const res = await useAppStore.getState().upgradeImportedBookStructure({
      sourceId: 'src-classic',
      book: catalogBook,
    });

    expect(res.ok).toBe(false);
    expect(res.message).toBe(
      '升级失败：本地存储空间不足，已回滚原书记录且不影响其他书籍'
    );
    expect(importSnapshotSpy).not.toHaveBeenCalled();

    const itemsAfter = await env.repository.knowledgeRepo.listItems();
    const bookAAfter = itemsAfter.filter((it) => it.bookId === bookAId);
    const bookBAfter = itemsAfter.filter((it) => it.bookId === bookBId);
    expect(bookAAfter).toHaveLength(1);
    expect(bookAAfter[0]!.id).toBe('kb-a-orig-1');
    expect(bookAAfter[0]!.userNote).toBe('配额回滚后必须完好无损的批注');
    expect(bookBAfter).toHaveLength(1);
    expect(bookBAfter[0]!.id).toBe('kb-b-survive-1');
  });

  // =========================================================================
  // P1-2：精确片段核验、改发文字失败留草稿、Gemini Live FIFO 多轮队列、新检索撤权阻断
  // =========================================================================

  it('P1-2：同前缀 32 字但后半段不同的 A 摘要与 B 原文绝不误判 isCitationExcerptInInstruction === true', () => {
    const sharedPrefix =
      '价值投资的核心在于把股票视为企业所有权的一部分并用安全边际抵御未知波动风险';
    expect(sharedPrefix.length).toBeGreaterThanOrEqual(32);

    const summaryA = `${sharedPrefix}，这是系统指令里仅包含的卡片A极简摘要结尾部分内容。`;
    const excerptB = `${sharedPrefix}，而卡片B真实原文后半段详细拆解了现金流折现模型与市场先生情绪周期的底层数学推导以及长期复利增长的护城河验证清单，整段远远超过八十字。`;
    expect(excerptB.length).toBeGreaterThan(80);

    // 系统指令仅含 A 摘要，不含 B 原文的中段和末尾 -> 必须判定为 false
    expect(
      isCitationExcerptInInstruction(
        {
          cardId: 'card-b',
          cardTitle: '卡片B',
          bookId: 'book-inv',
          bookTitle: '聪明的投资者',
          chapterTitle: '第20章 安全边际',
          excerpt: excerptB,
        },
        summaryA
      )
    ).toBe(false);

    // 系统指令完整包含 B 原文（开头 32 + 中段 24 + 末尾 32）-> 判定为 true
    expect(
      isCitationExcerptInInstruction(
        {
          cardId: 'card-b',
          cardTitle: '卡片B',
          bookId: 'book-inv',
          bookTitle: '聪明的投资者',
          chapterTitle: '第20章 安全边际',
          excerpt: excerptB,
        },
        `前置说明\n${excerptB}\n后续指令`
      )
    ).toBe(true);

    // <= 80 字的短摘录也必须完整去空白命中，仅前 32 字重合返回 false
    const shortExcerpt = `${sharedPrefix}并且后半句完全不同`;
    expect(shortExcerpt.length).toBeLessThanOrEqual(80);
    expect(
      isCitationExcerptInInstruction(
        {
          cardId: 'card-short',
          cardTitle: '短摘录',
          bookId: 'book-inv',
          bookTitle: '书',
          chapterTitle: '第1章',
          excerpt: shortExcerpt,
        },
        `${sharedPrefix}但指令里只有另一句话`
      )
    ).toBe(false);
  });

  it('P1-2：改发文字遇 503 失败时完整保留 pendingVoiceClip 原声草稿，仍可继续点击重试发送原声', async () => {
    let failTextTurnWith503 = true;
    const audioSent: string[] = [];

    const mockTurnAudioProvider: VoiceProvider = {
      transport: 'turn_audio',
      connect: vi.fn(async (config: VoiceConnectConfig) => ({
        transport: 'turn_audio' as const,
        sendAudioChunk: vi.fn((b64: string) => {
          audioSent.push(b64);
        }),
        sendToolResponse: vi.fn(),
        commitUtterance: vi.fn(async () => {
          config.onTranscript('user', '重试发送的原声内容');
          config.onTranscript('assistant', '已收到你的原声重试。');
          config.onTurnComplete?.();
        }),
        sendTextTurn: vi.fn(async () => {
          if (failTextTurnWith503) {
            const err = new Error('503 Service Unavailable: 模型服务暂时过载');
            config.onError?.({
              code: 'NETWORK_ERROR',
              message: err.message,
            });
            throw err;
          }
          config.onTranscript('user', '改发成功');
          config.onTranscript('assistant', '收到');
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
    await seedOnlineVoiceEndpoint(env, false);
    await useAppStore.getState().bootstrap(TODAY);
    useAppStore.getState().setVoiceScreenFocused(true);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'turn_audio',
    });

    const draftClip = {
      audioUri: 'data:audio/webm;base64,KEEP_ON_503_DRAFT',
      audioBase64: 'KEEP_ON_503_DRAFT',
      mimeType: 'audio/webm' as const,
      durationSec: 4,
      recognizedText: '我想练习如何委婉拒绝加班',
    };
    useAppStore.setState({ pendingVoiceClip: draftClip });

    // 改发文字遇 503 失败 -> 返回 false 且 pendingVoiceClip 完整保留！
    const textSentOk = await useAppStore.getState().sendPendingClipAsText();
    expect(textSentOk).toBe(false);
    expect(useAppStore.getState().pendingVoiceClip).toEqual(draftClip);

    // 用户仍可点击「重试发送原声」，成功发送原始 audioBase64 并清理草稿
    failTextTurnWith503 = false;
    const retryAudioOk = await useAppStore.getState().retryPendingVoiceClip();
    expect(retryAudioOk).toBe(true);
    expect(audioSent).toEqual(['KEEP_ON_503_DRAFT']);
    expect(useAppStore.getState().pendingVoiceClip).toBeNull();
  });

  it('P1-2：Gemini Live 连续发送两轮后按序回包，两轮引用按 FIFO 精确归属零串轮', async () => {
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
            // 仅立即触发 user 转写，助手回复稍后按 FIFO 异步到达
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
    await seedOnlineVoiceEndpoint(env, false);
    await useAppStore.getState().bootstrap(TODAY);

    const cardA = makeCard({
      id: 'kb-fifo-a',
      title: '琥珀情绪锚定术',
      bookId: 'book-fifo-a',
      bookTitle: '书A',
      rawSourceText: '琥珀情绪锚定术完整原文：先命名情绪再做深呼吸停顿三秒。',
    });
    const cardB = makeCard({
      id: 'kb-fifo-b',
      title: '琉璃边界拒绝法',
      bookId: 'book-fifo-b',
      bookTitle: '书B',
      rawSourceText: '琉璃边界拒绝法完整原文：温柔表达感谢同时坚定守住时间底线。',
    });
    await env.repository.knowledgeRepo.upsertItems([cardA, cardB]);
    await useAppStore.getState().reloadKnowledge();

    useAppStore.getState().setVoiceScreenFocused(true);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'kb_rag',
      bookScope: 'all',
      transport: 'gemini_live',
    });

    // 连续快速发送 Turn 1 和 Turn 2（此时 Turn 1 的助手回复尚未返回！）
    await useAppStore.getState().sendVoiceText('琥珀情绪锚定术怎么用？');
    await useAppStore.getState().sendVoiceText('琉璃边界拒绝法怎么用？');

    // 按序收到 Turn 1 助手回复 + onTurnComplete
    liveCallbacks!.onTranscript('assistant', '第一轮回复：用琥珀情绪锚定术先停顿三秒。');
    liveCallbacks!.onTurnComplete?.();

    // 按序收到 Turn 2 助手回复 + onTurnComplete
    liveCallbacks!.onTranscript('assistant', '第二轮回复：用琉璃边界拒绝法守住底线。');
    liveCallbacks!.onTurnComplete?.();

    const assistantMsgs = useAppStore
      .getState()
      .voiceTranscript.filter((m) => m.role === 'assistant');
    expect(assistantMsgs).toHaveLength(2);

    const turn1Citations = assistantMsgs[0]!.turnGrounding?.citations ?? [];
    const turn2Citations = assistantMsgs[1]!.turnGrounding?.citations ?? [];
    expect(turn1Citations.some((c) => c.cardId === cardA.id)).toBe(true);
    expect(turn1Citations.some((c) => c.cardId === cardB.id)).toBe(false);
    expect(turn2Citations.some((c) => c.cardId === cardB.id)).toBe(true);
    expect(turn2Citations.some((c) => c.cardId === cardA.id)).toBe(false);
    expect(assistantMsgs[0]!.turnId).not.toBe(assistantMsgs[1]!.turnId);
  });

  it('P1-2：sendVoiceText 透传 forceAskBookQuestion 给离线 DeviceSpeechVoiceProvider 与 resolveTurnGrounding', async () => {
    let providerInstance: DeviceSpeechVoiceProvider | null = null;
    const env = await setupEnv({
      resolveVoiceProvider: async () => {
        providerInstance = new DeviceSpeechVoiceProvider({
          voiceMode: 'doc_quiz',
          getKnowledgeBase: () => env.repository.knowledgeRepo.listItems(),
          speechAdapter: { speak: vi.fn(), stop: vi.fn() },
        });
        return {
          provider: providerInstance,
          transport: 'device_speech',
          endpointId: null,
        };
      },
    });
    await useAppStore.getState().bootstrap(TODAY);

    const card = makeCard({
      id: 'kb-force-ask-1',
      title: '价值投资安全边际',
      bookId: 'book-force-ask',
      bookTitle: '聪明的投资者',
      rawSourceText:
        '安全边际原则是指以显著低于内在价值的价格买入资产，从而在市场波动与判断偏差时留出充足的缓冲空间。',
    });
    await env.repository.knowledgeRepo.upsertItem(card);
    await useAppStore.getState().reloadKnowledge();

    useAppStore.getState().setVoiceScreenFocused(true);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'doc_quiz',
      bookId: card.bookId!,
      bookTitle: card.bookTitle!,
      cardId: card.id,
      loadedKnowledgeIds: [card.id],
      bookScope: 'book_only',
      transport: 'device_speech',
    });

    const groundingSpy = vi.spyOn(
      env.runtime.services.voice,
      'resolveTurnGrounding'
    );

    const reply = await useAppStore
      .getState()
      .sendVoiceText('帮我聊聊声音调小一点这个安全边际吗', undefined, {
        forceAskBookQuestion: true,
      });

    expect(reply).not.toBeNull();
    expect(groundingSpy).toHaveBeenCalledWith(
      expect.objectContaining({ forceAskBookQuestion: true })
    );
  });

  it('P1-2：本轮新检索跨书引用卡片刚在库中被撤权为 localOnly 时，sendVoiceText 拼接前直查剥离绝不外发原文', async () => {
    const wirePayloads: string[] = [];
    const mockTurnAudioProvider: VoiceProvider = {
      transport: 'turn_audio',
      connect: vi.fn(async (config: VoiceConnectConfig) => ({
        transport: 'turn_audio' as const,
        sendAudioChunk: vi.fn(),
        sendToolResponse: vi.fn(),
        sendTextTurn: vi.fn(async (text: string) => {
          wirePayloads.push(text);
          config.onTranscript('user', text);
          config.onTranscript('assistant', '收到');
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
    await seedOnlineVoiceEndpoint(env, false);
    await useAppStore.getState().bootstrap(TODAY);

    const cardSecretCross = makeCard({
      id: 'kb-fresh-revoke-b',
      title: '玄铁风控密码术',
      bookId: 'book-fresh-revoke-b',
      bookTitle: '私密风控手册',
      localOnly: false,
      rawSourceText: '绝密风控条款：玄铁风控密码术底线是单笔回撤绝不超过百分之一。',
    });
    await env.repository.knowledgeRepo.upsertItem(cardSecretCross);
    await useAppStore.getState().reloadKnowledge();

    useAppStore.getState().setVoiceScreenFocused(true);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'kb_rag',
      bookScope: 'all',
      transport: 'turn_audio',
    });

    // 在 resolveTurnGrounding 返回瞬间，另一标签页直接改库将 cardSecretCross 设为 localOnly: true
    const origResolve = env.runtime.services.voice.resolveTurnGrounding;
    vi.spyOn(
      env.runtime.services.voice,
      'resolveTurnGrounding'
    ).mockImplementationOnce(async (input) => {
      const res = await origResolve(input);
      await env.repository.knowledgeRepo.upsertItem({
        ...cardSecretCross,
        localOnly: true,
      });
      return res;
    });

    await useAppStore.getState().sendVoiceText('玄铁风控密码术怎么用？');
    // 即使发出了纯用户问题，绝不可附带已撤权卡片 B 的绝密正文！
    for (const payload of wirePayloads) {
      expect(payload).not.toContain('绝密风控条款');
      expect(payload).not.toContain('单笔回撤绝不超过百分之一');
    }
  });

  // =========================================================================
  // P1-3：首章过滤补强（编辑序 / 推荐与赞誉 / 专家赞誉 / 媒体赞誉 / 本书推荐 + 不跳过第1章）与 categoryId 透传
  // =========================================================================

  it('P1-3：pickFirstContentCardForBook 跳过编辑序/推荐与赞誉/专家赞誉/媒体赞誉/本书推荐，且有第1章时不误跳第7章', () => {
    const longBody =
      '这是一段超过八十个字的正文内容，用于验证首章挑选器能够可靠过滤各类前置赞誉与编辑序，并在真实第一章存在时稳定选中第一章而非误跳到后面的第七章。补充若干文字以稳定超过八十字门槛。';
    const cards: KnowledgeItem[] = [
      makeCard({
        id: 'c-ed-preface',
        title: '编辑序',
        chapterTitle: '编辑序',
        rawSourceText: longBody,
      }),
      makeCard({
        id: 'c-praise-1',
        title: '推荐与赞誉',
        chapterTitle: '推荐与赞誉',
        rawSourceText: longBody,
      }),
      makeCard({
        id: 'c-praise-2',
        title: '专家赞誉',
        chapterTitle: '专家赞誉',
        rawSourceText: longBody,
      }),
      makeCard({
        id: 'c-praise-3',
        title: '媒体赞誉',
        chapterTitle: '媒体赞誉',
        rawSourceText: longBody,
      }),
      makeCard({
        id: 'c-praise-4',
        title: '本书推荐',
        chapterTitle: '本书推荐',
        rawSourceText: longBody,
      }),
      makeCard({
        id: 'c-ch1',
        title: '第1章 投资的第一课',
        chapterTitle: '第1章 投资的第一课',
        chapterId: 'book-535-ch-1',
        chapterIndex: 1,
        rawSourceText: longBody,
      }),
      makeCard({
        id: 'c-ch7',
        title: '第7章 进阶估值策略',
        chapterTitle: '第7章 进阶估值策略',
        chapterId: 'book-535-ch-7',
        chapterIndex: 7,
        rawSourceText: longBody,
      }),
    ];

    const picked = pickFirstContentCardForBook(null, {
      fallbackItems: cards,
      preferReadingProgress: false,
    });
    expect(picked.cardId).toBe('c-ch1');
    expect(picked.chapterTitle).toBe('第1章 投资的第一课');

    // 当书前部已有非前置正文且后面很远处才出现「第7章」时，绝不跨越正文跳到第7章
    const cardsWithUnnumberedFirst = [
      makeCard({
        id: 'c-body-1',
        title: '价值锚点的起点',
        chapterTitle: '价值锚点的起点',
        chapterIndex: 1,
        rawSourceText: longBody,
      }),
      makeCard({
        id: 'c-body-2',
        title: '复利的魔力',
        chapterTitle: '复利的魔力',
        chapterIndex: 2,
        rawSourceText: longBody,
      }),
      makeCard({
        id: 'c-body-3',
        title: '风险控制框架',
        chapterTitle: '风险控制框架',
        chapterIndex: 3,
        rawSourceText: longBody,
      }),
      makeCard({
        id: 'c-body-4',
        title: '长期视角思考',
        chapterTitle: '长期视角思考',
        chapterIndex: 4,
        rawSourceText: longBody,
      }),
      makeCard({
        id: 'c-late-ch7',
        title: '第7章 市场情绪周期',
        chapterTitle: '第7章 市场情绪周期',
        chapterIndex: 7,
        rawSourceText: longBody,
      }),
    ];
    const pickedUnnumbered = pickFirstContentCardForBook(null, {
      fallbackItems: cardsWithUnnumberedFirst,
      preferReadingProgress: false,
    });
    expect(pickedUnnumbered.cardId).toBe('c-body-1');
  });

  it('P1-3：importBookFromBookSource 与 ensureCatalogBookReadyForDialogue 持久化并透传 categoryId（08-investing）至书架与对话场景', async () => {
    const epubBytes = buildSimpleThreeChapterEpub('投资最重要的事', '霍华德·马克斯');
    const epubSha = await computeSha256Hex(epubBytes);
    const investingBook: BookSourceBookItem = {
      id: '535',
      code: '535',
      title: '投资最重要的事',
      author: '霍华德·马克斯',
      categoryId: '08-investing',
      format: 'epub',
      path: 'books/investing.epub',
      sha256: epubSha,
      sizeBytes: epubBytes.byteLength,
      chapterCount: 3,
      dimension: 'cognition',
    };
    const catalog: BookSourceCatalog = {
      schemaVersion: 1,
      sourceName: '投资书库',
      updatedAt: FIXED_NOW,
      basePath: '',
      categories: [
        { id: '08-investing', label: '投资理财', dimension: 'cognition' },
      ],
      books: [investingBook],
    };

    const mockFetch: BookSourceFetchLike = async (url) => {
      if (url.endsWith('/catalog.json')) {
        return new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/books/investing.epub')) {
        return new Response(Buffer.from(epubBytes), {
          status: 200,
          headers: { 'Content-Type': 'application/epub+zip' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    await setupEnv({ bookSourceFetch: mockFetch });
    await useAppStore.getState().bootstrap(TODAY);
    await useAppStore.getState().saveBookSource({
      id: 'src-inv',
      name: '投资书库',
      catalogUrl: 'https://inv.example.com/catalog.json',
      authType: 'none',
    });
    await useAppStore.getState().loadBookSourceCatalog('src-inv');

    const ready = await useAppStore
      .getState()
      .ensureCatalogBookReadyForDialogue('src-inv', investingBook);
    expect(ready.ok).toBe(true);
    expect(ready.bookId).toBeDefined();

    const shelfBook = useAppStore.getState().getBookById(ready.bookId!)!;
    expect(shelfBook.categoryId).toBe('08-investing');
    expect(shelfBook.categoryLabel).toBe('投资理财');

    const activeScenario = useAppStore.getState().activeDialogueScenario;
    expect(activeScenario).not.toBeNull();
    expect(activeScenario?.categoryId).toBe('08-investing');
  });
});
