import { DatabaseSync } from 'node:sqlite';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  createAppServices,
  VoiceLocalOnlyBlockedError,
  type AppServices,
  type VoiceToolExecutionResult,
} from '../../src/application';
import { KnowledgeItemSchema } from '../../src/domain/schemas';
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
import type { LLMProvider } from '../../src/ports/coach';
import type {
  VoiceConnectConfig,
  VoiceProvider,
  VoiceSessionHandle,
  VoiceToolCall,
} from '../../src/ports/voiceProvider';

function createFixedClock(iso = '2026-12-18T11:30:00.000Z'): () => Date {
  return () => new Date(iso);
}

// ---------------------------------------------------------------------------
// 构造最小合法 ZIP / EPUB 二进制样本工具（纯标准库 zlib）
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

function buildTestZipBytes(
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

interface MockLiveHarness {
  provider: VoiceProvider;
  triggerToolCall: (call: VoiceToolCall) => Promise<void>;
  sentToolResponses: Array<{
    callId: string;
    name: string;
    response: Record<string, unknown>;
  }>;
  contextUpdates: string[];
}

function createMockGeminiLiveHarness(): MockLiveHarness {
  let latestConfig: VoiceConnectConfig | null = null;
  const sentToolResponses: MockLiveHarness['sentToolResponses'] = [];
  const contextUpdates: string[] = [];

  const provider: VoiceProvider = {
    transport: 'gemini_live',
    async connect(config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
      latestConfig = config;
      const handle: VoiceSessionHandle = {
        transport: 'gemini_live',
        sendAudioChunk: () => undefined,
        sendToolResponse: (callId, name, response) => {
          sentToolResponses.push({
            callId,
            name,
            response: (response ?? {}) as Record<string, unknown>,
          });
        },
        updateContext: async (nextInstruction: string) => {
          contextUpdates.push(nextInstruction);
        },
        interrupt: () => undefined,
        close: async () => undefined,
      };
      return handle;
    },
  };

  return {
    provider,
    sentToolResponses,
    contextUpdates,
    triggerToolCall: async (call: VoiceToolCall) => {
      if (!latestConfig) {
        throw new Error('Mock Live provider is not connected yet');
      }
      await latestConfig.onToolCall(call);
    },
  };
}

async function createV41TestHarness(options?: {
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
      ? async () => ({
          provider: options.liveHarness!.provider,
          endpointId: 'ep-live-v41',
        })
      : undefined,
  });

  return { repository, endpointConfigStore, secretStore, services };
}

describe('v4.1 Wave 1B: 语音限当前书硬隔离、伴读权限二次核验与去模板化、EPUB 序言保文字与防碎节', () => {
  it('1. 限当前书硬隔离：限定《非暴力沟通》时 search_knowledge_base 严禁命中《关键对话》；切到全库/切书/切无书与拦截 localOnly 行为准确', async () => {
    const liveHarness = createMockGeminiLiveHarness();
    const { repository, services } = await createV41TestHarness({
      liveHarness,
    });

    try {
      const nowIso = '2026-12-18T11:30:00.000Z';
      const nvcCard = KnowledgeItemSchema.parse({
        id: 'kb-v41-nvc-1',
        title: '晨露观察法',
        dimension: 'empathy',
        source: 'user',
        sourceLabel: '非暴力沟通',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        chapterId: 'book-nvc-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 区分观察与评论',
        summary: '使用晨露观察法把客观事实和情绪评判彻底拆开，先描述看到的画面。',
        coreMechanism: '晨露观察法强调还原时间、动作与原话，减少对方防御。',
        commonPitfall: '把推测当成事实直接指责。',
        mantra: '晨露观察法，先看事实再聊感受。',
        exampleDialogue: '昨天开会时你两次打断了我的汇报，我有点担心重点没讲完。',
        rawSourceText: '晨露观察法要求我们像镜头一样忠实记录发生过的细节，不夹杂评价。',
        userNote: '',
        mastery: 'new',
        nextReviewAt: null,
        reviewCount: 0,
        bookmarked: false,
        localOnly: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const crucialCard = KnowledgeItemSchema.parse({
        id: 'kb-v41-crucial-1',
        title: '焦糖安全池',
        dimension: 'empathy',
        source: 'user',
        sourceLabel: '关键对话',
        bookId: 'book-crucial',
        bookTitle: '关键对话',
        chapterId: 'book-crucial-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 守护对话安全感',
        summary: '通过焦糖安全池模型在高压冲突中重建共同目标与相互尊重。',
        coreMechanism: '焦糖安全池强调先修复安全氛围，再把双方观点放进共享观点池。',
        commonPitfall: '对方沉默或暴怒时仍继续硬推立场。',
        mantra: '先稳住焦糖安全池，再谈分歧方案。',
        exampleDialogue: '我希望这个项目既按时上线，也能守住你的工作节奏。',
        rawSourceText: '焦糖安全池是高压沟通时避免对抗和沉默的底层心法。',
        userNote: '',
        mastery: 'new',
        nextReviewAt: null,
        reviewCount: 0,
        bookmarked: false,
        localOnly: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const unbookedCard = KnowledgeItemSchema.parse({
        id: 'kb-v41-standalone',
        title: '散装随手笔记卡',
        dimension: 'expression',
        source: 'user',
        sourceLabel: '个人笔记',
        bookId: null,
        bookTitle: '',
        chapterId: null,
        chapterIndex: 0,
        chapterTitle: '',
        summary: '未归属任何书目的散装复盘笔记。',
        coreMechanism: '记录临时灵感',
        commonPitfall: '未分类遗忘',
        mantra: '随手记随时复盘',
        exampleDialogue: '今天试着用三点结构做了汇报。',
        userNote: '',
        mastery: 'new',
        nextReviewAt: null,
        reviewCount: 0,
        bookmarked: false,
        localOnly: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const localOnlyCard = KnowledgeItemSchema.parse({
        id: 'kb-v41-local-only',
        title: '仅本机私密卡片',
        dimension: 'sunshine',
        source: 'user',
        sourceLabel: '私密手记',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        chapterId: 'book-nvc-ch-2',
        chapterIndex: 2,
        chapterTitle: '第二章 · 私密日记',
        summary: '严禁外发到在线语音会话的私密记录。',
        coreMechanism: '仅本机保存',
        commonPitfall: '外发泄密',
        mantra: '仅本机留存',
        exampleDialogue: '私密自省内容',
        userNote: '',
        mastery: 'new',
        nextReviewAt: null,
        reviewCount: 0,
        bookmarked: false,
        localOnly: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      await repository.knowledgeRepo.upsertItem(nvcCard);
      await repository.knowledgeRepo.upsertItem(crucialCard);
      await repository.knowledgeRepo.upsertItem(unbookedCard);
      await repository.knowledgeRepo.upsertItem(localOnlyCard);

      const toolResults: VoiceToolExecutionResult[] = [];
      const started = await services.voice.startVoiceCoachSession({
        voiceMode: 'kb_rag',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
          onToolCallResult: (_call, result) => {
            toolResults.push(result);
          },
        },
      });

      expect(started.bookScope).toBe('book_only');
      expect(started.scopedBookId).toBe('book-nvc');
      expect(services.voice.getSessionBookScope(started.session.id)).toEqual({
        bookScope: 'book_only',
        scopedBookId: 'book-nvc',
        scopedChapterId: null,
      });

      // 1) 模拟 Live 工具调用搜索《关键对话》唯一词「焦糖安全池」-> 必须返回 0 条结果，绝不串味
      await liveHarness.triggerToolCall({
        id: 'tc-other-book',
        name: 'search_knowledge_base',
        args: { query: '焦糖安全池', limit: 5 },
      });
      const otherBookResp = liveHarness.sentToolResponses.at(-1)!;
      expect(otherBookResp.callId).toBe('tc-other-book');
      expect(otherBookResp.response.count).toBe(0);
      expect(otherBookResp.response.items).toEqual([]);
      expect(otherBookResp.response.matches).toEqual([]);
      expect(otherBookResp.response.message).toBe(
        '当前限定在当前书籍范围内，未检索到匹配内容'
      );
      expect(JSON.stringify(otherBookResp.response)).not.toContain('关键对话');
      expect(JSON.stringify(otherBookResp.response)).not.toContain('kb-v41-crucial-1');

      // 2) 搜索《非暴力沟通》唯一词「晨露观察法」-> 精准命中 1 条
      await liveHarness.triggerToolCall({
        id: 'tc-current-book',
        name: 'search_knowledge_base',
        args: { query: '晨露观察法', limit: 5 },
      });
      const currentBookResp = liveHarness.sentToolResponses.at(-1)!;
      expect(currentBookResp.response.count).toBe(1);
      const hitItems = currentBookResp.response.items as Array<
        Record<string, unknown>
      >;
      expect(hitItems).toHaveLength(1);
      expect(hitItems[0]?.id).toBe('kb-v41-nvc-1');
      expect(hitItems[0]?.bookId).toBe('book-nvc');

      // 3) 在线会话切换至 localOnly 卡片必须抛出带结构化错误码的错误，且绝不静默篡改上下文或范围
      let caughtLocalErr: unknown = null;
      try {
        await services.voice.switchSessionDocument(
          started.session.id,
          localOnlyCard.id
        );
      } catch (err) {
        caughtLocalErr = err;
      }
      expect(caughtLocalErr).toBeInstanceOf(VoiceLocalOnlyBlockedError);
      expect((caughtLocalErr as VoiceLocalOnlyBlockedError).code).toBe(
        'LOCAL_ONLY_ONLINE_BLOCKED'
      );
      expect(liveHarness.contextUpdates).toHaveLength(0);
      expect(
        services.voice.getSessionBookScope(started.session.id)?.scopedBookId
      ).toBe('book-nvc');

      // 4) 显式切到全库跨书检索 setSessionBookScope(sessionId, { bookScope: 'all' }) 后，再搜「焦糖安全池」正常命中
      services.voice.setSessionBookScope(started.session.id, {
        bookScope: 'all',
      });
      await liveHarness.triggerToolCall({
        id: 'tc-all-books',
        name: 'search_knowledge_base',
        args: { query: '焦糖安全池', limit: 5 },
      });
      const allBooksResp = liveHarness.sentToolResponses.at(-1)!;
      expect(allBooksResp.response.count).toBe(1);
      const allBookHits = allBooksResp.response.items as Array<
        Record<string, unknown>
      >;
      expect(allBookHits[0]?.id).toBe('kb-v41-crucial-1');
      expect(allBookHits[0]?.bookId).toBe('book-crucial');

      // 5) 切回 book_only 并用 switchSessionDocument 切到《关键对话》-> scopedBookId 同步切到 book-crucial
      services.voice.setSessionBookScope(started.session.id, {
        bookScope: 'book_only',
      });
      await services.voice.switchSessionDocument(
        started.session.id,
        crucialCard.id
      );
      expect(services.voice.getSessionBookScope(started.session.id)).toEqual({
        bookScope: 'book_only',
        scopedBookId: 'book-crucial',
        scopedChapterId: 'book-crucial-ch-1',
      });
      const switchedSearchOld = await services.voice.handleVoiceToolCall(
        {
          id: 'tc-after-switch-old',
          name: 'search_knowledge_base',
          args: { query: '晨露观察法', limit: 5 },
        },
        { sessionId: started.session.id }
      );
      expect(switchedSearchOld.response.count).toBe(0);
      expect(switchedSearchOld.response.matches).toEqual([]);

      // 6) switchSessionDocument 切到无书卡片 -> 自动解除 book_only
      await services.voice.switchSessionDocument(
        started.session.id,
        unbookedCard.id
      );
      expect(services.voice.getSessionBookScope(started.session.id)).toEqual({
        bookScope: 'all',
        scopedBookId: null,
        scopedChapterId: null,
      });

      // 7) 关闭会话后清理内存范围注册表
      await started.handle.close();
      expect(services.voice.getSessionBookScope(started.session.id)).toBeNull();
      expect(toolResults.length).toBeGreaterThanOrEqual(3);
    } finally {
      await repository.close?.();
    }
  });

  it('2. 伴读权限二次核验：第 1 节 localOnly=true、第 2 节 localOnly=false，未传 localOnly=true 但传第 1 节 cardId、或仅传同书 bookId+第 1 节原文、或误传第 2 节 cardId+第 1 节原文，均 100% 强制离线且在线模型调用 0 次', async () => {
    const chatSpy = vi.fn(async () => '在线模型返回内容（隐私场景严禁触发）');
    const mockLlm: LLMProvider = {
      id: 'mock-v41-llm',
      chat: chatSpy,
      generateStructured: vi.fn(),
      testConnection: vi.fn(async () => ({
        ok: true,
        latencyMs: 10,
        message: 'ok',
      })),
    };

    const { repository, endpointConfigStore, secretStore, services } =
      await createV41TestHarness({ mockLlmProvider: mockLlm });

    try {
      // 配置并激活一个可用在线 LLM 端点，确保若未拦截就会真正触发 chatSpy
      const epId = 'ep-v41-online-llm';
      await endpointConfigStore.saveEndpoint({
        id: epId,
        name: 'v4.1 测试在线端点',
        providerId: 'openai_compatible',
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-4o-mini',
        requiresApiKey: true,
        isActive: true,
        updatedAt: '2026-12-18T11:30:00.000Z',
      });
      await secretStore.setApiKey(epId, 'sk-test-v41-key');
      await endpointConfigStore.setActiveEndpoint(epId);

      const nowIso = '2026-12-18T11:30:00.000Z';
      const privateSec1 = KnowledgeItemSchema.parse({
        id: 'kb-mix-sec-1',
        title: '第一节 私密觉察日记',
        dimension: 'empathy',
        source: 'user',
        sourceLabel: '混合权限测试书',
        bookId: 'book-mix-privacy',
        bookTitle: '混合权限测试书',
        chapterId: 'book-mix-privacy-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 私密觉察',
        summary: '本节记录了仅本机暗号九九的个人心理边界复盘，不得外发。',
        coreMechanism: '仅本机暗号九九核心机制：先记录真实焦虑触发点。',
        commonPitfall: '忽略情绪信号',
        mantra: '守住边界',
        exampleDialogue: '我需要十分钟安静整理思绪。',
        rawSourceText:
          '这是第 1 节的私密正文：仅本机暗号九九代表我们在脆弱时刻需要为自己留出不被审视的安全空间。',
        userNote: '',
        mastery: 'new',
        nextReviewAt: null,
        reviewCount: 0,
        bookmarked: false,
        localOnly: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const publicSec2 = KnowledgeItemSchema.parse({
        id: 'kb-mix-sec-2',
        title: '第二节 公开沟通练习',
        dimension: 'expression',
        source: 'user',
        sourceLabel: '混合权限测试书',
        bookId: 'book-mix-privacy',
        bookTitle: '混合权限测试书',
        chapterId: 'book-mix-privacy-ch-2',
        chapterIndex: 2,
        chapterTitle: '第二章 · 公开练习',
        summary: '公开可讨论的日常结构化表达方法。',
        coreMechanism: '先结论后论据的结构化表达',
        commonPitfall: '铺垫过长抓不住重点',
        mantra: '结论先行',
        exampleDialogue: '我建议今天先确定核心目标，再讨论分工。',
        rawSourceText:
          '这是第 2 节公开正文：结构化表达能够帮助听众在三十秒内抓住你的核心结论。',
        userNote: '',
        mastery: 'new',
        nextReviewAt: null,
        reviewCount: 0,
        bookmarked: false,
        localOnly: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      await repository.knowledgeRepo.upsertItem(privateSec1);
      await repository.knowledgeRepo.upsertItem(publicSec2);

      // 场景 A：调用方未传 localOnly=true（甚至传 false），仅传第 1 节 cardId -> 必须回查仓库强制离线
      const resByCardId = await services.knowledge.askAboutBookPassage({
        passage: '仅本机暗号九九代表我们在脆弱时刻需要为自己留出不被审视的安全空间。',
        action: 'explain',
        bookId: 'book-mix-privacy',
        cardId: privateSec1.id,
        localOnly: false,
      });
      expect(resByCardId.usedOnlineModel).toBe(false);
      expect(resByCardId.fallbackReason).toContain('仅本机使用');
      expect(chatSpy).toHaveBeenCalledTimes(0);

      // 场景 B：未传 cardId，但传了同书 bookId 与第 1 节原文（>=12字子串）-> 额外防线命中强制离线
      const resByPassageMatch = await services.knowledge.askAboutBookPassage({
        passage: '仅本机暗号九九代表我们在脆弱时刻需要为自己留出不被审视的安全空间。',
        action: 'discuss',
        bookId: 'book-mix-privacy',
      });
      expect(resByPassageMatch.usedOnlineModel).toBe(false);
      expect(resByPassageMatch.fallbackReason).toContain('仅本机使用');
      expect(chatSpy).toHaveBeenCalledTimes(0);

      // 场景 C：模拟听书自动翻到第 2 节后，前端误带第 2 节 public cardId 提问第 1 节旧选段 -> 依然强制离线 0 外发
      const resByStaleCardTurn = await services.knowledge.askAboutBookPassage({
        passage: '仅本机暗号九九代表我们在脆弱时刻需要为自己留出不被审视的安全空间。',
        action: 'example',
        bookId: 'book-mix-privacy',
        cardId: publicSec2.id,
        localOnly: false,
      });
      expect(resByStaleCardTurn.usedOnlineModel).toBe(false);
      expect(resByStaleCardTurn.fallbackReason).toContain('仅本机使用');
      expect(chatSpy).toHaveBeenCalledTimes(0);

      // 对照验证：正常提问第 2 节公开段落 -> 可以正常调用在线模型
      const resPublic = await services.knowledge.askAboutBookPassage({
        passage: '结构化表达能够帮助听众在三十秒内抓住你的核心结论。',
        action: 'explain',
        bookId: 'book-mix-privacy',
        cardId: publicSec2.id,
      });
      expect(resPublic.usedOnlineModel).toBe(true);
      expect(chatSpy).toHaveBeenCalledTimes(1);
    } finally {
      await repository.close?.();
    }
  });

  it('3. 离线伴读去模板化：标题返回针对性阅读引导问题且绝不含「排期提前两天」；不同主题正文 explain/example 输出显著不同且紧扣原文关键词', async () => {
    const { repository, services } = await createV41TestHarness();

    try {
      const nowIso = '2026-12-18T11:30:00.000Z';
      const emotionCard = KnowledgeItemSchema.parse({
        id: 'kb-offline-emotion',
        title: '第二章 情绪的底层信号',
        dimension: 'sunshine',
        source: 'user',
        sourceLabel: '自我觉察手记',
        bookId: 'book-self-awareness',
        bookTitle: '自我觉察手记',
        chapterId: 'book-self-awareness-ch-2',
        chapterIndex: 2,
        chapterTitle: '第二章 情绪的底层信号',
        summary: '识别焦虑、烦躁与失落背后的真实生理与心理需求信号。',
        coreMechanism: '把情绪视作仪表盘提示灯而非敌人。',
        commonPitfall: '一感到情绪波动就压抑或自责。',
        mantra: '情绪是信号灯，不是裁判官。',
        exampleDialogue: '我现在有点焦躁，先停十秒看看自己在担心什么。',
        rawSourceText:
          '情绪并不是要拖垮我们，它更像身体发出的仪表盘信号，提醒我们某项重要需求正被忽视。',
        userNote: '',
        mastery: 'learning',
        nextReviewAt: null,
        reviewCount: 0,
        bookmarked: false,
        localOnly: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const weakRelatedCard = KnowledgeItemSchema.parse({
        id: 'kb-offline-weak',
        title: '第三章 夜间复盘与精力节律',
        dimension: 'sunshine',
        source: 'user',
        sourceLabel: '自我觉察手记',
        bookId: 'book-self-awareness',
        bookTitle: '自我觉察手记',
        chapterId: 'book-self-awareness-ch-3',
        chapterIndex: 3,
        chapterTitle: '第三章 夜间复盘与精力节律',
        summary: '通过固定睡眠节律稳定白天的注意力与情绪基线。',
        coreMechanism: '睡眠节律与前额叶恢复直接相关。',
        commonPitfall: '报复性熬夜',
        mantra: '先护好睡眠节律，再谈高效专注。',
        exampleDialogue: '今晚十一点前收尾，给大脑留出完整修复时间。',
        userNote: '',
        mastery: 'new',
        nextReviewAt: null,
        reviewCount: 0,
        bookmarked: false,
        localOnly: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      await repository.knowledgeRepo.upsertItem(emotionCard);
      await repository.knowledgeRepo.upsertItem(weakRelatedCard);

      // 3.1 短标题提问 -> 明确识别章节标题/短语，给出围绕「情绪的底层信号」的阅读引导问题，绝无旧模板台词
      const headingExplain = await services.knowledge.askAboutBookPassage({
        passage: '# 第二章 情绪的底层信号',
        action: 'explain',
        bookId: 'book-self-awareness',
        bookTitle: '自我觉察手记',
        chapterTitle: '第二章 情绪的底层信号',
        cardId: emotionCard.id,
      });
      const headingExample = await services.knowledge.askAboutBookPassage({
        passage: '# 第二章 情绪的底层信号',
        action: 'example',
        bookId: 'book-self-awareness',
        bookTitle: '自我觉察手记',
        chapterTitle: '第二章 情绪的底层信号',
        cardId: emotionCard.id,
      });

      for (const res of [headingExplain, headingExample]) {
        expect(res.usedOnlineModel).toBe(false);
        expect(res.answer).toContain('章节标题/短语');
        expect(res.answer).toContain('情绪的底层信号');
        expect(res.answer).toContain('阅读引导问题');
        expect(res.answer).not.toContain('排期提前两天');
        expect(res.answer).not.toContain('交付节点提前了两天');
        expect(res.answer).not.toContain('临时改期');
        expect(res.answer).not.toContain('先把注意力放在可观察的事实');
      }

      // 3.2 两段完全不同主题的自然正文（无引号包裹：睡眠与注意力恢复 vs 结构化演讲三步法）分别提问 explain 和 example
      const sleepPassage =
        '充足的深度睡眠是注意力恢复的生理前提。因为进入深睡阶段后，大脑会清理代谢废物并重整记忆；如果长期熬夜，前额叶控制力下降，白天很难维持专注。';
      const speechPassage =
        '做好一场结构化演讲可以遵循三步法：首先用一句话抛出核心结论，其次用三个并行论据展开支撑，最后给出清晰可执行的行动呼吁，避免信息散乱。';

      const sleepExplain = await services.knowledge.askAboutBookPassage({
        passage: sleepPassage,
        action: 'explain',
        bookId: 'book-self-awareness',
        bookTitle: '自我觉察手记',
      });
      const speechExplain = await services.knowledge.askAboutBookPassage({
        passage: speechPassage,
        action: 'explain',
        bookTitle: '表达力手册',
      });

      expect(sleepExplain.usedOnlineModel).toBe(false);
      expect(speechExplain.usedOnlineModel).toBe(false);
      expect(sleepExplain.answer).not.toBe(speechExplain.answer);
      expect(sleepExplain.answer).toContain('深度睡眠');
      expect(sleepExplain.answer).toContain('注意力恢复');
      expect(speechExplain.answer).toContain('结构化演讲');
      expect(speechExplain.answer).toContain('三步法');
      expect(sleepExplain.answer).not.toContain('结构化演讲');
      expect(speechExplain.answer).not.toContain('深度睡眠');

      const sleepExample = await services.knowledge.askAboutBookPassage({
        passage: sleepPassage,
        action: 'example',
        bookId: 'book-self-awareness',
        bookTitle: '自我觉察手记',
      });
      const speechExample = await services.knowledge.askAboutBookPassage({
        passage: speechPassage,
        action: 'example',
        bookTitle: '表达力手册',
      });

      expect(sleepExample.answer).not.toBe(speechExample.answer);
      expect(sleepExample.answer).toContain('深度睡眠');
      expect(speechExample.answer).toContain('结构化演讲');
      expect(sleepExample.answer).not.toContain('排期提前两天');
      expect(sleepExample.answer).not.toContain('交付节点提前了两天');
      expect(speechExample.answer).not.toContain('排期提前两天');
      expect(speechExample.answer).not.toContain('临时改期');

      // 3.3 discuss 联动同书薄弱/待复习卡片
      const sleepDiscuss = await services.knowledge.askAboutBookPassage({
        passage: sleepPassage,
        action: 'discuss',
        bookId: 'book-self-awareness',
        bookTitle: '自我觉察手记',
        cardId: emotionCard.id,
        customQuestion: '平时加班到十一点怎么补救专注力？',
      });
      expect(sleepDiscuss.answer).toContain('平时加班到十一点怎么补救专注力？');
      expect(sleepDiscuss.answer).toContain('第三章 夜间复盘与精力节律');
    } finally {
      await repository.close?.();
    }
  });

  it('4. EPUB 单文件多锚点：序言段落内联 <a href="#note1">核心方法论</a> 完整保文字同时剔除 <nav> 跳转栏；首锚点前 4 字短标题不凭空碎切成独立空节且文字零丢失', async () => {
    const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

    // 4A. 首锚点前同时包含 <nav> 跳转栏、纯目录 <ul> 和带内联 <a href="#note1">核心方法论</a> 的序言正文段落
    const opfInlineLink = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>序言内联链接保文字测试书</dc:title>
    <dc:creator>晴语解析测试</dc:creator>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="book" href="Text/book.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="book"/>
  </spine>
</package>`;

    const ncxInlineLink = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="np0" playOrder="1">
      <navLabel><text>序言导读</text></navLabel>
      <content src="Text/book.xhtml"/>
    </navPoint>
    <navPoint id="np1" playOrder="2">
      <navLabel><text>第一章 深度观察</text></navLabel>
      <content src="Text/book.xhtml#c1"/>
    </navPoint>
    <navPoint id="np2" playOrder="3">
      <navLabel><text>第二章 共情回应</text></navLabel>
      <content src="Text/book.xhtml#c2"/>
    </navPoint>
  </navMap>
</ncx>`;

    const xhtmlInlineLink = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>序言内联链接保文字测试书</title></head>
  <body>
    <nav><a href="#c1">目录跳转</a> | <a href="#c2">跳到第二章</a></nav>
    <div class="toc-nav"><ul><li><a href="#c1">页内目录项一</a></li><li><a href="#c2">页内目录项二</a></li></ul></div>
    <h2>序言导读</h2>
    <p>序言中提到的<a href="#note1">核心方法论</a>非常重要，足以展开完整讨论，并帮助读者建立清晰的结构框架。</p>
    <h2 id="c1">第一章 深度观察</h2>
    <p>深度观察要求我们先描述具体行为与细节，而不是急于贴上抽象评价标签。</p>
    <h2 id="c2">第二章 共情回应</h2>
    <p>共情回应先把对方当下的真实感受接住，再一步步确认彼此的共同需要。</p>
  </body>
</html>`;

    const epubInlineLinkBytes = buildTestZipBytes([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      { name: 'META-INF/container.xml', content: containerXml, compress: true },
      { name: 'OEBPS/content.opf', content: opfInlineLink, compress: true },
      { name: 'OEBPS/toc.ncx', content: ncxInlineLink, compress: true },
      { name: 'OEBPS/Text/book.xhtml', content: xhtmlInlineLink, compress: true },
    ]);

    const parsedInline = await parseDocument({
      fileName: 'preface-inline-link.epub',
      bytes: epubInlineLinkBytes,
    });

    expect(parsedInline.isEmpty).toBe(false);
    expect(parsedInline.warnings).toEqual([]);
    // 完整保留正文内联 <a> 内部文字，同时彻底剔除 <nav> 与纯目录跳转列表
    expect(parsedInline.text).toContain('核心方法论');
    expect(parsedInline.text).toContain('序言中提到的核心方法论非常重要');
    expect(parsedInline.text).not.toContain('目录跳转');
    expect(parsedInline.text).not.toContain('页内目录项一');
    expect(parsedInline.chapters).toBeDefined();
    expect(parsedInline.chapters!.length).toBe(3);
    expect(parsedInline.chapters![0]!.chapterTitle).toBe('序言导读');
    expect(parsedInline.chapters![0]!.content).toContain('核心方法论');

    // 4B. 首锚点前仅有 4 字短标题（<h2>序幕开篇</h2>）且 TOC 带 distinct baseTocTitle -> 绝不凭空切出 4 字独立空节，文字零丢失
    const opfShortStub = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>防四字碎节测试书</dc:title>
    <dc:creator>晴语解析测试</dc:creator>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="book" href="Text/story.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="book"/>
  </spine>
</package>`;

    const ncxShortStub = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="np0" playOrder="1">
      <navLabel><text>序幕开篇</text></navLabel>
      <content src="Text/story.xhtml"/>
    </navPoint>
    <navPoint id="np1" playOrder="2">
      <navLabel><text>第一章 打破沉默</text></navLabel>
      <content src="Text/story.xhtml#s1"/>
    </navPoint>
    <navPoint id="np2" playOrder="3">
      <navLabel><text>第二章 重建信任</text></navLabel>
      <content src="Text/story.xhtml#s2"/>
    </navPoint>
  </navMap>
</ncx>`;

    const xhtmlShortStub = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>防四字碎节测试书</title></head>
  <body>
    <h2>序幕开篇</h2>
    <h2 id="s1">第一章 打破沉默</h2>
    <p>很多重要对话之所以陷入僵局，并不是因为观点无法调和，而是双方在最初三分钟就失去了安全感。</p>
    <h2 id="s2">第二章 重建信任</h2>
    <p>当我们先表达共同目标再提出不同意见时，对方更容易听进真正的建议。</p>
  </body>
</html>`;

    const epubShortStubBytes = buildTestZipBytes([
      { name: 'mimetype', content: 'application/epub+zip', compress: false },
      { name: 'META-INF/container.xml', content: containerXml, compress: true },
      { name: 'OEBPS/content.opf', content: opfShortStub, compress: true },
      { name: 'OEBPS/toc.ncx', content: ncxShortStub, compress: true },
      { name: 'OEBPS/Text/story.xhtml', content: xhtmlShortStub, compress: true },
    ]);

    const parsedShortStub = await parseDocument({
      fileName: 'no-four-char-stub.epub',
      bytes: epubShortStubBytes,
    });

    expect(parsedShortStub.isEmpty).toBe(false);
    expect(parsedShortStub.warnings).toEqual([]);
    // 只切出 2 个实质章节，不凭空制造 4 字独立空节
    expect(parsedShortStub.totalRealChapters).toBe(2);
    expect(parsedShortStub.chapters).toHaveLength(2);
    expect(parsedShortStub.chapters!.map((c) => c.chapterTitle)).toEqual([
      '第一章 打破沉默',
      '第二章 重建信任',
    ]);
    // 「序幕开篇」4 字并入第 1 章开头，零丢字
    expect(parsedShortStub.chapters![0]!.content).toContain('序幕开篇');
    expect(parsedShortStub.chapters![0]!.content).toContain('很多重要对话之所以陷入僵局');
    expect(parsedShortStub.chapters!.every((c) => c.content.trim().length > 20)).toBe(
      true
    );
  });
});
