import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  createAppServices,
  type AppServices,
  type BoundPracticePassage,
} from '../../src/application';
import {
  DIALOGUE_SCENARIOS,
  getScenariosForBook,
  getScenariosForCategory,
  pickNextScenarioForBook,
  rankBooksByInterests,
  USER_INTEREST_OPTIONS,
} from '../../src/content/dialogueScenarios';
import { KnowledgeItemSchema } from '../../src/domain/schemas';
import type { KnowledgeItem } from '../../src/domain/types';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import { parseDocument } from '../../src/infrastructure/documents/documentParser';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  DeviceSpeechVoiceProvider,
  type DeviceSpeechSessionHandle,
} from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';
import type { LLMProvider } from '../../src/ports/coach';
import type {
  VoiceConnectConfig,
  VoiceProvider,
  VoiceSessionHandle,
  VoiceToolCall,
} from '../../src/ports/voiceProvider';

function createFixedClock(iso = '2026-12-18T13:00:00.000Z'): () => Date {
  return () => new Date(iso);
}

// ---------------------------------------------------------------------------
// 构造最小合法 ZIP / EPUB 二进制样本（支持文本与二进制图片条目）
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

// 1x1 合法 PNG 样本（67 字节）
const MINIMAL_VALID_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
  0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00,
  0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

// 合法 JPEG SOI/APP0/EOI 最小头样本
const MINIMAL_VALID_JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

interface MockLiveHarness {
  provider: VoiceProvider;
  connectSpy: ReturnType<typeof vi.fn>;
  triggerToolCall: (call: VoiceToolCall) => Promise<void>;
  sentToolResponses: Array<{
    callId: string;
    name: string;
    response: Record<string, unknown>;
  }>;
}

function createMockLiveHarness(): MockLiveHarness {
  let latestConfig: VoiceConnectConfig | null = null;
  const sentToolResponses: MockLiveHarness['sentToolResponses'] = [];
  const connectSpy = vi.fn();

  const provider: VoiceProvider = {
    transport: 'gemini_live',
    async connect(config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
      connectSpy(config);
      latestConfig = config;
      return {
        transport: 'gemini_live',
        sendAudioChunk: () => undefined,
        sendToolResponse: (callId, name, response) => {
          sentToolResponses.push({
            callId,
            name,
            response: (response ?? {}) as Record<string, unknown>,
          });
        },
        updateContext: async () => undefined,
        interrupt: () => undefined,
        close: async () => undefined,
      };
    },
  };

  return {
    provider,
    connectSpy,
    sentToolResponses,
    triggerToolCall: async (call: VoiceToolCall) => {
      if (!latestConfig) {
        throw new Error('Mock Live provider is not connected yet');
      }
      await latestConfig.onToolCall(call);
    },
  };
}

async function createV50TestHarness(options?: {
  liveHarness?: MockLiveHarness;
  mockLlmProvider?: LLMProvider;
}): Promise<{
  repository: SqliteRepository;
  endpointConfigStore: LocalEndpointConfigStore;
  secretStore: MemorySecretStore;
  services: AppServices;
}> {
  const db = new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  await repository.initialize();

  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });
  const offlineCoach = new LocalOfflineCoach();

  let seq = 0;
  const services = createAppServices({
    repository,
    secretStore,
    endpointConfigStore,
    offlineCoach,
    clock: createFixedClock(),
    idGenerator: (prefix: string) => {
      seq += 1;
      return `${prefix}-${seq}`;
    },
    createLLMProvider: options?.mockLlmProvider
      ? () => options.mockLlmProvider!
      : undefined,
    resolveVoiceProvider: options?.liveHarness
      ? async (ctx) => {
          if (ctx.requestedTransport === 'device_speech') {
            return {
              provider: new DeviceSpeechVoiceProvider({
                offlineCoach,
                speechAdapter: { speak: () => undefined, stop: () => undefined },
              }),
              endpointId: null,
            };
          }
          return {
            provider: options.liveHarness!.provider,
            endpointId: 'ep-live-v50',
          };
        }
      : undefined,
  });

  return { repository, endpointConfigStore, secretStore, services };
}

function makeCard(
  overrides: Partial<KnowledgeItem> & {
    id: string;
    title: string;
  }
) {
  const nowIso = '2026-12-18T13:00:00.000Z';
  return KnowledgeItemSchema.parse({
    dimension: 'empathy',
    source: 'user',
    sourceLabel: overrides.bookTitle ?? '测试书目',
    summary: `${overrides.title}核心摘要说明。`,
    coreMechanism: `${overrides.title}核心机制解析。`,
    commonPitfall: '避免评判与说教。',
    mantra: `${overrides.title}落地口诀。`,
    exampleDialogue: '先说出具体观察，再表达真实感受。',
    rawSourceText: `${overrides.title}的原始正文内容。`,
    userNote: '',
    mastery: 'new',
    nextReviewAt: null,
    reviewCount: 0,
    bookmarked: false,
    localOnly: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  });
}

describe('v5.0 Wave 1B: 严格书籍依据、Fail-Closed 范围检索、长卡选段注入、情景库与 EPUB 封面提取', () => {
  it('1. Fail-Closed 书籍范围：book_only 缺 scopedBookId 返回 BOOK_SCOPE_TARGET_MISSING 且 matches=[]；section_only 仅命中当前节，绝不命中同书他节或他书', async () => {
    const { repository, services } = await createV50TestHarness();
    try {
      const bookASec1 = makeCard({
        id: 'kb-bookA-ch1-s1',
        title: '晨露观察法',
        bookId: 'book-alpha',
        bookTitle: '沟通精要甲',
        chapterId: 'book-alpha-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 客观观察',
        rawSourceText: '晨露观察法强调像镜头一样还原细节，不夹杂情绪标签。',
      });
      const bookASec2 = makeCard({
        id: 'kb-bookA-ch1-s2',
        title: '松风倾听术',
        bookId: 'book-alpha',
        bookTitle: '沟通精要甲',
        chapterId: 'book-alpha-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 客观观察',
        rawSourceText: '松风倾听术要求在对方停顿后再回应情绪背后的需要。',
      });
      const bookACh2 = makeCard({
        id: 'kb-bookA-ch2-s1',
        title: '星河边界锚',
        bookId: 'book-alpha',
        bookTitle: '沟通精要甲',
        chapterId: 'book-alpha-ch-2',
        chapterIndex: 2,
        chapterTitle: '第二章 · 清晰边界',
        rawSourceText: '星河边界锚帮助你在温和拒绝时守住底线。',
      });
      const bookBCard = makeCard({
        id: 'kb-bookB-ch1-s1',
        title: '焦糖安全池',
        bookId: 'book-beta',
        bookTitle: '谈判实务乙',
        chapterId: 'book-beta-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 安全氛围',
        rawSourceText: '焦糖安全池用于在高压谈判中快速化解防御姿态。',
      });

      await repository.knowledgeRepo.upsertItem(bookASec1);
      await repository.knowledgeRepo.upsertItem(bookASec2);
      await repository.knowledgeRepo.upsertItem(bookACh2);
      await repository.knowledgeRepo.upsertItem(bookBCard);

      // (a) Fail-Closed: bookScope='book_only' 但 scopedBookId=null -> 绝不放开成全库搜索！
      const missingBookRes = await services.voice.handleVoiceToolCall(
        {
          id: 'tc-missing-book',
          name: 'search_knowledge_base',
          args: { query: '晨露观察法', limit: 5 },
        },
        {
          bookScope: 'book_only',
          scopedBookId: null,
        }
      );
      expect(missingBookRes.ok).toBe(false);
      expect(missingBookRes.citedKnowledgeIds).toEqual([]);
      expect(missingBookRes.response.ok).toBe(false);
      expect(missingBookRes.response.code).toBe('BOOK_SCOPE_TARGET_MISSING');
      expect(missingBookRes.response.count).toBe(0);
      expect(missingBookRes.response.items).toEqual([]);
      expect(missingBookRes.response.matches).toEqual([]);
      expect(missingBookRes.response.message).toBe(
        '请先选择要围绕练习的书籍或章节'
      );

      // (b) Fail-Closed: bookScope='section_only' 且 scopedCardId 与 scopedChapterId 均为空 -> BOOK_SCOPE_TARGET_MISSING
      const missingSectionRes = await services.voice.handleVoiceToolCall(
        {
          id: 'tc-missing-section',
          name: 'search_knowledge_base',
          args: { query: '晨露观察法', limit: 5 },
        },
        {
          bookScope: 'section_only',
          scopedCardId: null,
          scopedChapterId: null,
        }
      );
      expect(missingSectionRes.ok).toBe(false);
      expect(missingSectionRes.response.code).toBe('BOOK_SCOPE_TARGET_MISSING');
      expect(missingSectionRes.response.matches).toEqual([]);

      // (c) section_only 绑定 bookASec1：命中当前节，绝不命中同章他节 (bookASec2)、同书他章 (bookACh2) 或他书 (bookBCard)
      const hitCurrentSection = await services.voice.handleVoiceToolCall(
        {
          id: 'tc-sec-hit',
          name: 'search_knowledge_base',
          args: { query: '晨露观察法', limit: 5 },
        },
        {
          bookScope: 'section_only',
          scopedBookId: 'book-alpha',
          scopedChapterId: 'book-alpha-ch-1',
          scopedCardId: bookASec1.id,
        }
      );
      expect(hitCurrentSection.ok).toBe(true);
      expect(hitCurrentSection.citedKnowledgeIds).toEqual([bookASec1.id]);

      const missSiblingSection = await services.voice.handleVoiceToolCall(
        {
          id: 'tc-sec-miss-sibling',
          name: 'search_knowledge_base',
          args: { query: '松风倾听术', limit: 5 },
        },
        {
          bookScope: 'section_only',
          scopedBookId: 'book-alpha',
          scopedChapterId: 'book-alpha-ch-1',
          scopedCardId: bookASec1.id,
        }
      );
      expect(missSiblingSection.response.count).toBe(0);
      expect(missSiblingSection.response.matches).toEqual([]);
      expect(String(missSiblingSection.response.message)).toContain(
        '这一节暂未提到该内容'
      );

      const missOtherChapter = await services.voice.handleVoiceToolCall(
        {
          id: 'tc-sec-miss-other-ch',
          name: 'search_knowledge_base',
          args: { query: '星河边界锚', limit: 5 },
        },
        {
          bookScope: 'section_only',
          scopedBookId: 'book-alpha',
          scopedChapterId: 'book-alpha-ch-1',
          scopedCardId: bookASec1.id,
        }
      );
      expect(missOtherChapter.response.count).toBe(0);
      expect(missOtherChapter.response.matches).toEqual([]);

      const missOtherBook = await services.voice.handleVoiceToolCall(
        {
          id: 'tc-sec-miss-other-book',
          name: 'search_knowledge_base',
          args: { query: '焦糖安全池', limit: 5 },
        },
        {
          bookScope: 'section_only',
          scopedBookId: 'book-alpha',
          scopedChapterId: 'book-alpha-ch-1',
          scopedCardId: bookASec1.id,
        }
      );
      expect(missOtherBook.response.count).toBe(0);
      expect(missOtherBook.response.matches).toEqual([]);

      // (d) prepareTurnGrounding / resolveTurnGrounding 同样严格 Fail-Closed
      const failClosedGrounding = await services.voice.prepareTurnGrounding({
        userUtterance: '晨露观察法怎么用？',
        bookScope: 'book_only',
        scopedBookId: null,
        isOffline: true,
      });
      expect(failClosedGrounding.status).toBe('not_found_in_scope');
      expect(failClosedGrounding.citations).toEqual([]);
      expect(failClosedGrounding.notice).toBe('请先选择要围绕练习的书籍或章节');

      // (e) DeviceSpeechVoiceProvider 在 kb_rag + book_only + scopedBookId=null 时也严格 Fail-Closed，绝不跨书返回卡片
      const offlineProvider = new DeviceSpeechVoiceProvider({
        voiceMode: 'kb_rag',
        loadedKnowledge: [bookASec1, bookBCard],
        bookScopeConfig: { bookScope: 'book_only', scopedBookId: null },
        speechAdapter: { speak: () => undefined, stop: () => undefined },
      });
      const offlineHandle = await offlineProvider.connect({
        systemInstruction: '当前模式：全库语音军师（kb_rag）。',
        tools: [],
        onAudioOut: vi.fn(),
        onTranscript: vi.fn(),
        onToolCall: vi.fn(),
        onError: vi.fn(),
      });
      const offlineMissingReply =
        await offlineHandle.submitSpokenText('请讲讲晨露观察法');
      expect(offlineMissingReply).toContain('请先选择要围绕练习的书籍或章节');
      expect(offlineMissingReply).not.toContain('晨露观察法');
      await offlineHandle.close();
    } finally {
      await repository.close?.();
    }
  });

  it('2. 复盘范围隔离：限定 A 书完成语音会话后调用 finishVoiceSession，即使对话文本提到 B 书唯一词，复盘结果与引用绝不含 B 书卡片', async () => {
    const { repository, services } = await createV50TestHarness();
    try {
      const bookACard = makeCard({
        id: 'kb-review-book-a',
        title: '青竹共情步',
        bookId: 'book-a',
        bookTitle: '共情训练甲',
        chapterId: 'book-a-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 温柔倾听',
        summary: '青竹共情步聚焦先复述对方情绪再确认需要。',
        rawSourceText: '青竹共情步是共情训练甲的核心方法。',
      });
      const bookBCard = makeCard({
        id: 'kb-review-book-b',
        title: '赤焰博弈锚点',
        bookId: 'book-b',
        bookTitle: '高压博弈乙',
        chapterId: 'book-b-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 价格锚定',
        summary: '赤焰博弈锚点专门用于高压商业价格博弈。',
        rawSourceText: '赤焰博弈锚点通过极端锚值压低对方心理预期。',
      });

      await repository.knowledgeRepo.upsertItem(bookACard);
      await repository.knowledgeRepo.upsertItem(bookBCard);

      const started = await services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        bookId: 'book-a',
        bookTitle: '共情训练甲',
        bookScope: 'book_only',
        transport: 'device_speech',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });

      // 故意先 close 句柄（模拟真实用户挂断后点击复盘），验证复盘依然严格继承 A 书范围！
      await started.handle.close();

      const finished = await services.voice.finishVoiceSession({
        sessionId: started.session.id,
        durationSec: 45,
        transcript: [
          {
            role: 'user',
            text: '我刚想问一下赤焰博弈锚点和价格锚定怎么用在商业博弈里？赤焰博弈锚点是不是特别有效？',
          },
          {
            role: 'assistant',
            text: '本书暂未提到该内容，我们继续聚焦当前书目的倾听练习。',
          },
        ],
        citedKnowledgeIds: [bookBCard.id],
      });

      expect(finished.review).not.toBeNull();
      expect(finished.review?.recommendedKnowledgeId).not.toBe(bookBCard.id);
      expect(finished.session.citedKnowledgeIds).not.toContain(bookBCard.id);
      if (finished.review?.recommendedKnowledgeId) {
        expect(finished.review.recommendedKnowledgeId).toBe(bookACard.id);
      }
    } finally {
      await repository.close?.();
    }
  });

  it('3. 长卡选段完整注入：828 字卡片末尾唯一词「紫檀回音标」作为 boundPassage 启动会话，systemInstruction 与 DeviceSpeechVoiceProvider 首轮上下文均完整包含，且 localOnly=true 强制走 device_speech', async () => {
    const liveHarness = createMockLiveHarness();
    const { repository, endpointConfigStore, secretStore, services } =
      await createV50TestHarness({ liveHarness });

    try {
      // 配置一个就绪的在线 Gemini Live 端点，验证 localOnly=true 仍 100% 强制离线且 0 次在线建连
      const nowIso = '2026-12-18T13:00:00.000Z';
      await endpointConfigStore.saveEndpoint({
        id: 'ep-live-v50',
        providerId: 'gemini-live',
        name: 'Gemini Live 测试',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        wsBaseUrl: 'wss://generativelanguage.googleapis.com/ws',
        model: 'gemini-2.0-flash-exp',
        requiresApiKey: true,
        isActive: true,
        capabilities: ['text', 'gemini_live', 'turn_audio'],
        updatedAt: nowIso,
      });
      await secretStore.setApiKey('ep-live-v50', 'AIzaTestFakeVoiceKey123456');
      await endpointConfigStore.saveVoicePreferences({
        channel: 'gemini_live',
        voiceEndpointId: 'ep-live-v50',
        allowUserNoteInVoiceTools: false,
      });

      // 构造精确 828 字的长选段，把唯一词「紫檀回音标」放在最末尾
      const uniqueTailToken = '紫檀回音标';
      const fillerSentence =
        '在真实沟通场景里，我们需要先放慢呼吸并留意对方话语中的具体事实与感受细节。';
      let longPassage = '';
      while (longPassage.length < 828 - uniqueTailToken.length) {
        longPassage += fillerSentence;
      }
      longPassage =
        longPassage.slice(0, 828 - uniqueTailToken.length) + uniqueTailToken;
      expect(longPassage.length).toBe(828);
      expect(longPassage.endsWith(uniqueTailToken)).toBe(true);

      const longCard = makeCard({
        id: 'kb-long-828',
        title: '长篇精读选段卡',
        bookId: 'book-long-private',
        bookTitle: '私人精读笔记',
        chapterId: 'book-long-private-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 细微信号',
        rawSourceText: longPassage,
        localOnly: false,
      });
      await repository.knowledgeRepo.upsertItem(longCard);

      const boundPassage: BoundPracticePassage = {
        passage: longPassage,
        bookId: longCard.bookId ?? null,
        bookTitle: longCard.bookTitle ?? null,
        chapterId: longCard.chapterId ?? null,
        chapterTitle: longCard.chapterTitle ?? null,
        cardId: longCard.id,
        paragraphIndex: 4,
        localOnly: true,
      };

      const transcripts: Array<{ role: string; text: string }> = [];
      const started = await services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        bookScope: 'section_only',
        boundPassage,
        scenarioRole: '开会迟到的同事',
        scenarioPrompt: '用这段原文的方法温和开启对话',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: (role, text) => {
            transcripts.push({ role, text });
          },
          onError: vi.fn(),
        },
      });

      // localOnly=true 强制路由到 device_speech，在线 Gemini Live 0 次连接
      expect(started.session.transport).toBe('device_speech');
      expect(started.session.endpointId).toBeNull();
      expect(started.forcedOfflineForLocalOnly).toBe(true);
      expect(liveHarness.connectSpy).toHaveBeenCalledTimes(0);

      // systemInstruction 与首轮开场完整包含 828 字末尾的唯一词「紫檀回音标」（绝不截断成 160 字！）
      expect(started.systemInstruction).toContain(uniqueTailToken);
      expect(started.openingPrompt ?? '').toContain(uniqueTailToken);

      // 离线 DeviceSpeechVoiceProvider 首轮上下文与第一轮口述回复均完整可见「紫檀回音标」
      expect(
        transcripts.some(
          (entry) =>
            entry.role === 'assistant' && entry.text.includes(uniqueTailToken)
        )
      ).toBe(true);

      const deviceHandle = started.handle as DeviceSpeechSessionHandle;
      const firstReply = await deviceHandle.submitSpokenText(
        '我想围绕刚才原文末尾的紫檀回音标练习一句自然开场白。'
      );
      expect(firstReply).toContain(uniqueTailToken);
    } finally {
      await repository.close?.();
    }
  });

  it('4. 逐轮独立引用：第 1 轮命中卡片 A 返回 grounded；第 2 轮提问范围外主题返回 not_found_in_scope 且 citations=[]（绝不把第 1 轮引用塞入第 2 轮）', async () => {
    const { repository, services } = await createV50TestHarness();
    try {
      const cardA = makeCard({
        id: 'kb-turn-card-a',
        title: '晨露观察法',
        bookId: 'book-nvc-turn',
        bookTitle: '非暴力沟通',
        chapterId: 'book-nvc-turn-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 区分观察与评论',
        summary: '用晨露观察法陈述可被镜头记录的具体行为。',
        rawSourceText:
          '晨露观察法要求我们把“你总是迟到”改写成“这周两次早会你在九点十五分进门”。',
      });
      const cardOtherBook = makeCard({
        id: 'kb-turn-card-b',
        title: '量子博弈定价术',
        bookId: 'book-quantum-finance',
        bookTitle: '金融博弈论',
        chapterId: 'book-quantum-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 衍生品对冲',
        summary: '介绍量子博弈定价术在期货市场中的应用。',
        rawSourceText: '量子博弈定价术结合随机微分方程分析衍生品风险。',
      });
      await repository.knowledgeRepo.upsertItem(cardA);
      await repository.knowledgeRepo.upsertItem(cardOtherBook);

      // 第 1 轮：在 section_only 范围内命中卡片 A
      const turn1 = await services.voice.resolveTurnGrounding({
        userUtterance: '怎么用晨露观察法把指责改成客观描述？',
        bookScope: 'section_only',
        scopedBookId: cardA.bookId,
        scopedChapterId: cardA.chapterId,
        scopedCardId: cardA.id,
        isOffline: true,
      });

      expect(turn1.status).toBe('grounded');
      expect(turn1.scope).toBe('section_only');
      expect(turn1.citations).toHaveLength(1);
      expect(turn1.citations[0]?.cardId).toBe(cardA.id);
      expect(turn1.citations[0]?.bookTitle).toBe('非暴力沟通');
      expect(turn1.citations[0]?.chapterTitle).toBe('第一章 · 区分观察与评论');
      expect(turn1.citations[0]?.excerpt).toContain('晨露观察法');

      // 第 2 轮：同一范围内追问范围外主题（他书「量子博弈定价术」）-> 必须 not_found_in_scope 且 citations=[]
      const turn2 = await services.voice.resolveTurnGrounding({
        userUtterance: '请问量子博弈定价术和衍生品对冲该怎么算？',
        bookScope: 'section_only',
        scopedBookId: cardA.bookId,
        scopedChapterId: cardA.chapterId,
        scopedCardId: cardA.id,
        isOffline: true,
      });

      expect(turn2.status).toBe('not_found_in_scope');
      expect(turn2.citations).toEqual([]);
      expect(turn2.notice).toContain('这一节暂未提到该内容');
    } finally {
      await repository.close?.();
    }
  });

  it('5. 不换书情景轮换 & 兴趣排序：pickNextScenarioForBook 连续轮换不重复且不换书；rankBooksByInterests 按兴趣精准排前', () => {
    expect(USER_INTEREST_OPTIONS).toHaveLength(7);
    expect(DIALOGUE_SCENARIOS.length).toBeGreaterThanOrEqual(48);

    // 覆盖全部 6 维度的书城「从一个场景开始」
    const dims = [
      'sunshine',
      'expression',
      'empathy',
      'cognition',
      'charm',
      'care',
    ] as const;
    for (const dim of dims) {
      const catScenarios = getScenariosForCategory(dim, 4);
      expect(catScenarios.length).toBeGreaterThanOrEqual(4);
      expect(catScenarios.every((s) => s.dimension === dim)).toBe(true);
    }

    // 同一本书连续轮换 4 次：每次都属于《非暴力沟通》，且 4 次不重复、角色不同
    const nvcBook = {
      title: '非暴力沟通',
      dimension: 'empathy' as const,
      chapterTitle: '第一章 · 区分观察与评论',
    };
    const bookPool = getScenariosForBook(nvcBook);
    expect(bookPool.length).toBeGreaterThanOrEqual(4);

    const recentIds: string[] = [];
    let currentId: string | null = null;
    const pickedRoles: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const next = pickNextScenarioForBook(nvcBook, recentIds, currentId);
      expect(next.bookTitleKeywords).toContain('非暴力沟通');
      expect(next.sampleExpression).toContain('练习示范');
      expect(recentIds).not.toContain(next.id);
      recentIds.push(next.id);
      pickedRoles.push(next.role);
      currentId = next.id;
    }
    expect(new Set(recentIds).size).toBe(4);
    expect(new Set(pickedRoles).size).toBe(4);

    // 第 5 次触发全轮回后按 LRU 轮换且绝不等于当前场景
    const fifth = pickNextScenarioForBook(nvcBook, recentIds, currentId);
    expect(fifth.id).not.toBe(currentId);
    expect(fifth.bookTitleKeywords).toContain('非暴力沟通');

    // rankBooksByInterests：选择「谈判与说服」时，《掌控谈话》排前；选择「亲密关系」时，《亲密关系》/《爱的五种语言》排前，且不修改原数组
    const sampleBooks = [
      { title: '自卑与超越', author: '阿德勒', dimension: 'sunshine' as const },
      { title: '金字塔原理', author: '芭芭拉·明托', dimension: 'expression' as const },
      { title: '亲密关系', author: '罗兰·米勒', dimension: 'care' as const },
      { title: '掌控谈话', author: '克里斯·沃斯', dimension: 'charm' as const },
      { title: '爱的五种语言', author: '盖瑞·查普曼', dimension: 'care' as const },
    ];
    const originalOrder = sampleBooks.map((b) => b.title);

    const rankedForNegotiation = rankBooksByInterests(sampleBooks, [
      'negotiation',
    ]);
    expect(rankedForNegotiation[0]?.title).toBe('掌控谈话');
    expect(sampleBooks.map((b) => b.title)).toEqual(originalOrder);

    const rankedForIntimacy = rankBooksByInterests(sampleBooks, ['intimacy']);
    expect(['亲密关系', '爱的五种语言']).toContain(rankedForIntimacy[0]?.title);
    expect(['亲密关系', '爱的五种语言']).toContain(rankedForIntimacy[1]?.title);
  });

  it('6. EPUB 内嵌封面提取：含内嵌 PNG/JPEG 封面的 EPUB 返回合法 data:image/... URI；无封面或超 450KB 封面返回 null 且正文正常', async () => {
    const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

    const chapterXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章</title></head>
  <body><h1>第一章 · 倾听的起点</h1><p>倾听不是等待发言的间隙，而是先看见对方话语里的真实情绪与需要。</p></body>
</html>`;

    // (a) EPUB 2 <meta name="cover" content="cover-img" /> + PNG 封面
    const opfWithPngCover = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>倾听样本书</dc:title>
    <dc:creator>晴语测试作者</dc:creator>
    <meta name="cover" content="cover-img" />
  </metadata>
  <manifest>
    <item id="cover-img" href="images/cover.png" media-type="image/png" />
    <item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml" />
  </manifest>
  <spine>
    <itemref idref="ch1" />
  </spine>
</package>`;

    const pngEpubBytes = buildZipBytes([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      { name: 'META-INF/container.xml', content: containerXml, compress: true },
      { name: 'OEBPS/content.opf', content: opfWithPngCover, compress: true },
      {
        name: 'OEBPS/images/cover.png',
        content: MINIMAL_VALID_PNG_BYTES,
        compress: false,
      },
      { name: 'OEBPS/text/ch1.xhtml', content: chapterXhtml, compress: true },
    ]);

    const parsedPng = await parseDocument({
      fileName: 'listening-png.epub',
      bytes: pngEpubBytes,
    });
    expect(parsedPng.bookTitle).toBe('倾听样本书');
    expect(parsedPng.coverImageUri).toMatch(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/);
    expect(parsedPng.chapters?.length).toBe(1);
    expect(parsedPng.text).toContain('倾听不是等待发言的间隙');

    // (b) EPUB 3 properties="cover-image" + JPEG 封面
    const opfWithJpegCover = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>表达样本书</dc:title>
  </metadata>
  <manifest>
    <item id="hero-cover" href="cover.jpg" media-type="image/jpeg" properties="cover-image" />
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml" />
  </manifest>
  <spine>
    <itemref idref="ch1" />
  </spine>
</package>`;

    const jpegEpubBytes = buildZipBytes([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      { name: 'META-INF/container.xml', content: containerXml, compress: true },
      { name: 'OEBPS/content.opf', content: opfWithJpegCover, compress: true },
      {
        name: 'OEBPS/cover.jpg',
        content: MINIMAL_VALID_JPEG_BYTES,
        compress: true,
      },
      { name: 'OEBPS/ch1.xhtml', content: chapterXhtml, compress: true },
    ]);

    const parsedJpeg = await parseDocument({
      fileName: 'expression-jpeg.epub',
      bytes: jpegEpubBytes,
    });
    expect(parsedJpeg.coverImageUri).toMatch(
      /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/
    );
    expect(parsedJpeg.chapters?.length).toBe(1);

    // (c) 无封面 EPUB -> coverImageUri === null 且章节提取完全正常
    const opfNoCover = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>无封面纯文本书</dc:title>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml" />
  </manifest>
  <spine>
    <itemref idref="ch1" />
  </spine>
</package>`;

    const noCoverEpubBytes = buildZipBytes([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      { name: 'META-INF/container.xml', content: containerXml, compress: true },
      { name: 'OEBPS/content.opf', content: opfNoCover, compress: true },
      { name: 'OEBPS/ch1.xhtml', content: chapterXhtml, compress: true },
    ]);

    const parsedNoCover = await parseDocument({
      fileName: 'no-cover.epub',
      bytes: noCoverEpubBytes,
    });
    expect(parsedNoCover.coverImageUri).toBeNull();
    expect(parsedNoCover.chapters?.length).toBe(1);
    expect(parsedNoCover.text).toContain('倾听不是等待发言的间隙');

    // (d) 超大封面（> 450 KB）-> 静默返回 null，不撑爆本地存储且正文不受影响
    const oversizedJpeg = new Uint8Array(460 * 1024);
    oversizedJpeg.set(MINIMAL_VALID_JPEG_BYTES, 0);
    const oversizedEpubBytes = buildZipBytes([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      { name: 'META-INF/container.xml', content: containerXml, compress: true },
      { name: 'OEBPS/content.opf', content: opfWithJpegCover, compress: true },
      { name: 'OEBPS/cover.jpg', content: oversizedJpeg, compress: false },
      { name: 'OEBPS/ch1.xhtml', content: chapterXhtml, compress: true },
    ]);

    const parsedOversized = await parseDocument({
      fileName: 'oversized-cover.epub',
      bytes: oversizedEpubBytes,
    });
    expect(parsedOversized.coverImageUri).toBeNull();
    expect(parsedOversized.chapters?.length).toBe(1);
    expect(parsedOversized.text).toContain('倾听不是等待发言的间隙');
  });
});
