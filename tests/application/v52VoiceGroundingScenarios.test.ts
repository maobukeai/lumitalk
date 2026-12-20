import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import {
  buildOfflineVoiceReview,
  createAppServices,
  type AppServices,
  type BoundPracticePassage,
} from '../../src/application';
import {
  DIALOGUE_SCENARIOS,
  getScenariosForBook,
  hasDirectChapterMethod,
} from '../../src/content/dialogueScenarios';
import {
  buildBookChapterPracticeOpener,
  isMantraRedundantWithTitle,
  resolveActionableMantraOrTip,
} from '../../src/domain/voiceSessionEngine';
import { KnowledgeItemSchema } from '../../src/domain/schemas';
import type { Dimension, KnowledgeItem } from '../../src/domain/types';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  DeviceSpeechVoiceProvider,
  type DeviceSpeechSessionHandle,
} from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';
import type {
  ExpoAudioModuleLike,
  ExpoAudioRecorderLike,
} from '../../src/platform/nativeModules';
import { createNativeVoiceClipRecorder } from '../../src/platform/voiceClipRecorder';
import {
  createWebVoiceClipRecorder,
  type WebMediaRecorderLike,
  type WebSpeechRecognitionLike,
} from '../../src/platform/voiceClipRecorder.web';
import type {
  VoiceConnectConfig,
  VoiceProvider,
  VoiceSessionHandle,
} from '../../src/ports/voiceProvider';

function createFixedClock(iso = '2026-12-18T17:00:00.000Z'): () => Date {
  return () => new Date(iso);
}

function makeCard(
  overrides: Partial<KnowledgeItem> & {
    id: string;
    title: string;
  }
): KnowledgeItem {
  const nowIso = '2026-12-18T17:00:00.000Z';
  return KnowledgeItemSchema.parse({
    dimension: 'empathy',
    source: 'user',
    sourceLabel: overrides.bookTitle ?? '非暴力沟通',
    summary:
      '用具体可观察的事实替代概括性评判与指责，再表达内心感受与明确请求。',
    coreMechanism:
      '非暴力沟通四要素包含观察、感受、需要和请求；剥离评判可以显著降低对方防御反应。',
    commonPitfall: '把「你总是/你每次/太散漫」这类评判当成客观事实直接抛出。',
    mantra: '先说镜头拍到的事实，再说心里的感受与具体请求。',
    exampleDialogue:
      '昨天和今天早会你都在开始十多分钟后进门，我有点着急，下次赶不上能提前五分钟说一声吗？',
    rawSourceText:
      '区分观察与评论：把“你每次开会都不守时”改成“这周两次早会你在九点十五分进门”。',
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

async function createV52Harness(options?: {
  resolveVoiceProvider?: Parameters<typeof createAppServices>[0]['resolveVoiceProvider'];
}): Promise<{
  repository: SqliteRepository;
  services: AppServices;
  deviceProviders: DeviceSpeechVoiceProvider[];
}> {
  const db = new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  await repository.initialize();

  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });
  const offlineCoach = new LocalOfflineCoach();
  const deviceProviders: DeviceSpeechVoiceProvider[] = [];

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
    resolveVoiceProvider:
      options?.resolveVoiceProvider ??
      (async () => {
        const provider = new DeviceSpeechVoiceProvider({
          offlineCoach,
          speechAdapter: { speak: () => undefined, stop: () => undefined },
        });
        deviceProviders.push(provider);
        return {
          provider,
          endpointId: null,
        };
      }),
  });

  return { repository, services, deviceProviders };
}

function createMockOnlineProvider(
  transport: 'turn_audio' | 'gemini_live',
  options?: { supportsUpdateContext?: boolean }
): {
  provider: VoiceProvider;
  connectConfigs: VoiceConnectConfig[];
  updatedInstructions: string[];
  updateContextSpy: ReturnType<typeof vi.fn>;
} {
  const connectConfigs: VoiceConnectConfig[] = [];
  const updatedInstructions: string[] = [];
  const updateContextSpy = vi.fn((instruction: string) => {
    updatedInstructions.push(instruction);
  });

  const provider: VoiceProvider = {
    transport,
    async connect(config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
      connectConfigs.push(config);
      const handle: VoiceSessionHandle = {
        transport,
        sendAudioChunk: vi.fn(),
        sendToolResponse: vi.fn(),
        sendTextTurn: vi.fn(),
        commitUtterance: vi.fn(),
        interrupt: vi.fn(),
        close: vi.fn(async () => undefined),
        ...(options?.supportsUpdateContext !== false
          ? { updateContext: updateContextSpy }
          : {}),
      };
      return handle;
    },
  };

  return {
    provider,
    connectConfigs,
    updatedInstructions,
    updateContextSpy,
  };
}

describe('v5.2 Wave 1A: 跨通道同步、真实引用依据、去重口诀、520 本书情景多样化与 3 档语音能力检测', () => {
  it('1. clearSessionBoundPassage 彻底清除 DeviceSpeech 选段并同步 TurnAudio / Gemini Live 在线通道', async () => {
    const passageText =
      '这是唯一选段标识词「琉璃灯塔选段」：请用镜头能拍到的具体行为开启对话。';
    const boundPassage: BoundPracticePassage = {
      passage: passageText,
      bookId: 'book-nvc',
      bookTitle: '非暴力沟通',
      chapterId: 'book-nvc-ch-1',
      chapterTitle: '第一章 · 区分观察与评论',
      cardId: 'kb-nvc-1',
      localOnly: false,
    };

    // 1A. DeviceSpeech 离线通道
    const offlineHarness = await createV52Harness();
    try {
      const card = makeCard({
        id: 'kb-nvc-1',
        title: '区分观察与评论',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        chapterId: 'book-nvc-ch-1',
        chapterTitle: '第一章 · 区分观察与评论',
      });
      await offlineHarness.repository.knowledgeRepo.upsertItem(card);

      const started = await offlineHarness.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        bookId: card.bookId,
        bookTitle: card.bookTitle,
        chapterId: card.chapterId,
        chapterTitle: card.chapterTitle,
        loadedKnowledgeIds: [card.id],
        bookScope: 'section_only',
        scopedCardId: card.id,
        boundPassage,
        scenarioRole: '开会迟到的同事',
        scenarioPrompt: '同事连续两次例会迟到，试着用观察开场。',
        transport: 'device_speech',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });

      const activeProvider = offlineHarness.deviceProviders[0]!;
      expect(activeProvider.getActiveContext().boundPassage?.passage).toContain(
        '琉璃灯塔选段'
      );

      const clearRes =
        await offlineHarness.services.voice.clearSessionBoundPassage(
          started.session.id,
          started.handle
        );
      expect(clearRes.updated).toBe(true);
      expect(clearRes.needsReconnect).toBe(false);
      expect(clearRes.systemInstruction).not.toContain('琉璃灯塔选段');
      expect(activeProvider.getActiveContext().boundPassage).toBeNull();

      // 清除选段后，下一轮离线发言与依据解析均不再夹带旧选段原文
      const deviceHandle = started.handle as DeviceSpeechSessionHandle;
      const replyAfterClear = await deviceHandle.submitSpokenText(
        '今天早会你九点十五分进门，我有点着急。'
      );
      expect(replyAfterClear).not.toContain('琉璃灯塔选段');

      const groundingAfterClear =
        await offlineHarness.services.voice.resolveTurnGrounding({
          sessionId: started.session.id,
          userUtterance: '请问琉璃灯塔选段是什么意思？',
          bookScope: 'section_only',
          scopedBookId: card.bookId,
          scopedChapterId: card.chapterId,
          scopedCardId: card.id,
          isOffline: true,
        });
      expect(groundingAfterClear.status).toBe('not_found_in_scope');
      expect(groundingAfterClear.boundPassage ?? null).toBeNull();

      await deviceHandle.close();
    } finally {
      await offlineHarness.repository.close?.();
    }

    // 1B. TurnAudio 在线通道 -> 动态调用 updateContext 且 needsReconnect=false
    const turnAudioMock = createMockOnlineProvider('turn_audio');
    const turnAudioHarness = await createV52Harness({
      resolveVoiceProvider: async () => ({
        provider: turnAudioMock.provider,
        endpointId: 'ep-turn-audio',
      }),
    });
    try {
      const card = makeCard({
        id: 'kb-nvc-1',
        title: '区分观察与评论',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        chapterId: 'book-nvc-ch-1',
        chapterTitle: '第一章 · 区分观察与评论',
      });
      await turnAudioHarness.repository.knowledgeRepo.upsertItem(card);

      const started =
        await turnAudioHarness.services.voice.startVoiceCoachSession({
          voiceMode: 'doc_quiz',
          bookId: card.bookId,
          bookTitle: card.bookTitle,
          chapterId: card.chapterId,
          chapterTitle: card.chapterTitle,
          loadedKnowledgeIds: [card.id],
          bookScope: 'section_only',
          scopedCardId: card.id,
          boundPassage,
          transport: 'turn_audio',
          callbacks: {
            onAudioOut: vi.fn(),
            onTranscript: vi.fn(),
            onError: vi.fn(),
          },
        });
      expect(turnAudioMock.connectConfigs[0]?.systemInstruction).toContain(
        '琉璃灯塔选段'
      );

      const res = await turnAudioHarness.services.voice.clearSessionBoundPassage(
        started.session.id,
        started.handle
      );
      expect(res.updated).toBe(true);
      expect(res.needsReconnect).toBe(false);
      expect(turnAudioMock.updateContextSpy).toHaveBeenCalledTimes(1);
      expect(turnAudioMock.updatedInstructions[0]).not.toContain('琉璃灯塔选段');
    } finally {
      await turnAudioHarness.repository.close?.();
    }

    // 1C. Gemini Live 实时 WebSocket 通道 -> 返回 needsReconnect=true 且新指令不含旧选段
    const geminiMock = createMockOnlineProvider('gemini_live');
    const geminiHarness = await createV52Harness({
      resolveVoiceProvider: async () => ({
        provider: geminiMock.provider,
        endpointId: 'ep-gemini-live',
      }),
    });
    try {
      const card = makeCard({
        id: 'kb-nvc-1',
        title: '区分观察与评论',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        chapterId: 'book-nvc-ch-1',
        chapterTitle: '第一章 · 区分观察与评论',
      });
      await geminiHarness.repository.knowledgeRepo.upsertItem(card);

      const started = await geminiHarness.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        bookId: card.bookId,
        bookTitle: card.bookTitle,
        chapterId: card.chapterId,
        chapterTitle: card.chapterTitle,
        loadedKnowledgeIds: [card.id],
        bookScope: 'section_only',
        scopedCardId: card.id,
        boundPassage,
        transport: 'gemini_live',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });

      const res = await geminiHarness.services.voice.clearSessionBoundPassage(
        started.session.id,
        started.handle
      );
      expect(res.updated).toBe(true);
      expect(res.needsReconnect).toBe(true);
      expect(res.systemInstruction).not.toContain('琉璃灯塔选段');
    } finally {
      await geminiHarness.repository.close?.();
    }
  });

  it('2. updateSessionBookScope 放宽 section_only -> all / book_only 后在 DeviceSpeech / TurnAudio / Gemini Live 跨通道生效', async () => {
    const cardA1 = makeCard({
      id: 'kb-book-a-1',
      title: '区分观察与评论',
      bookId: 'book-a',
      bookTitle: '非暴力沟通',
      chapterId: 'book-a-ch-1',
      chapterTitle: '第一章 · 区分观察与评论',
    });
    const cardA2 = makeCard({
      id: 'kb-book-a-2',
      title: '体会和表达感受',
      bookId: 'book-a',
      bookTitle: '非暴力沟通',
      chapterId: 'book-a-ch-2',
      chapterTitle: '第二章 · 体会和表达感受',
      summary: '区分真正的情绪感受与藏着指责的想法，用翡翠共鸣法表达感受。',
      rawSourceText: '翡翠共鸣法强调把“我觉得你不在乎我”还原成“我感到失落”。',
    });
    const cardB = makeCard({
      id: 'kb-book-b-1',
      title: '金字塔结论先行',
      bookId: 'book-b',
      bookTitle: '金字塔原理',
      chapterId: 'book-b-ch-1',
      chapterTitle: '第一章 · 为什么要用金字塔结构',
      summary: '汇报时先抛核心结论再给三点论据，即琥珀金字塔法。',
      rawSourceText: '琥珀金字塔法要求任何职场汇报先给中心思想。',
    });

    // 2A. DeviceSpeech 离线通道：section_only 查不到他书 -> updateSessionBookScope('all') 后立刻可查到
    const offlineHarness = await createV52Harness();
    try {
      await offlineHarness.repository.knowledgeRepo.upsertItem(cardA1);
      await offlineHarness.repository.knowledgeRepo.upsertItem(cardA2);
      await offlineHarness.repository.knowledgeRepo.upsertItem(cardB);

      const started = await offlineHarness.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        bookId: cardA1.bookId,
        bookTitle: cardA1.bookTitle,
        chapterId: cardA1.chapterId,
        chapterTitle: cardA1.chapterTitle,
        loadedKnowledgeIds: [cardA1.id],
        bookScope: 'section_only',
        scopedCardId: cardA1.id,
        transport: 'device_speech',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });

      const handle = started.handle as DeviceSpeechSessionHandle;
      const blockedReply = await handle.submitSpokenText(
        '请问琥珀金字塔法怎么用？'
      );
      expect(blockedReply).toContain('这一节暂未提到');

      const syncRes = await offlineHarness.services.voice.updateSessionBookScope(
        started.session.id,
        'all',
        started.handle
      );
      expect(syncRes.updated).toBe(true);
      expect(syncRes.needsReconnect).toBe(false);
      expect(syncRes.systemInstruction).not.toContain(
        '【严格范围约束：仅限当前小节】'
      );

      const relaxedReply = await handle.submitSpokenText(
        '请问琥珀金字塔法怎么用？'
      );
      expect(relaxedReply).toContain('金字塔结论先行');
      expect(relaxedReply).toContain('《金字塔原理》');
      await handle.close();
    } finally {
      await offlineHarness.repository.close?.();
    }

    // 2B. TurnAudio 在线通道：放宽到 all 后立即刷新系统指令且工具检索立刻命中他书
    const turnAudioMock = createMockOnlineProvider('turn_audio');
    const turnAudioHarness = await createV52Harness({
      resolveVoiceProvider: async () => ({
        provider: turnAudioMock.provider,
        endpointId: 'ep-turn-audio',
      }),
    });
    try {
      await turnAudioHarness.repository.knowledgeRepo.upsertItem(cardA1);
      await turnAudioHarness.repository.knowledgeRepo.upsertItem(cardB);

      const started =
        await turnAudioHarness.services.voice.startVoiceCoachSession({
          voiceMode: 'doc_quiz',
          bookId: cardA1.bookId,
          bookTitle: cardA1.bookTitle,
          chapterId: cardA1.chapterId,
          chapterTitle: cardA1.chapterTitle,
          loadedKnowledgeIds: [cardA1.id],
          bookScope: 'section_only',
          scopedCardId: cardA1.id,
          transport: 'turn_audio',
          callbacks: {
            onAudioOut: vi.fn(),
            onTranscript: vi.fn(),
            onError: vi.fn(),
          },
        });
      expect(turnAudioMock.connectConfigs[0]?.systemInstruction).toContain(
        '【严格范围约束：仅限当前小节】'
      );

      const toolBefore = await turnAudioHarness.services.voice.handleVoiceToolCall(
        {
          id: 'tc-1',
          name: 'search_knowledge_base',
          args: { query: '琥珀金字塔法', limit: 3 },
        },
        { sessionId: started.session.id }
      );
      expect(toolBefore.citedKnowledgeIds).toEqual([]);

      const syncRes =
        await turnAudioHarness.services.voice.updateSessionBookScope(
          started.session.id,
          'all',
          started.handle
        );
      expect(syncRes.updated).toBe(true);
      expect(syncRes.needsReconnect).toBe(false);
      expect(turnAudioMock.updateContextSpy).toHaveBeenCalledTimes(1);
      expect(turnAudioMock.updatedInstructions[0]).not.toContain(
        '【严格范围约束：仅限当前小节】'
      );

      const toolAfter = await turnAudioHarness.services.voice.handleVoiceToolCall(
        {
          id: 'tc-2',
          name: 'search_knowledge_base',
          args: { query: '琥珀金字塔法', limit: 3 },
        },
        { sessionId: started.session.id }
      );
      expect(toolAfter.citedKnowledgeIds).toContain(cardB.id);
    } finally {
      await turnAudioHarness.repository.close?.();
    }

    // 2C. Gemini Live 在线通道：section_only -> book_only 返回 needsReconnect=true，且工具检索同书第 2 章放行、他书仍隔离
    const geminiMock = createMockOnlineProvider('gemini_live');
    const geminiHarness = await createV52Harness({
      resolveVoiceProvider: async () => ({
        provider: geminiMock.provider,
        endpointId: 'ep-gemini-live',
      }),
    });
    try {
      await geminiHarness.repository.knowledgeRepo.upsertItem(cardA1);
      await geminiHarness.repository.knowledgeRepo.upsertItem(cardA2);
      await geminiHarness.repository.knowledgeRepo.upsertItem(cardB);

      const started = await geminiHarness.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        bookId: cardA1.bookId,
        bookTitle: cardA1.bookTitle,
        chapterId: cardA1.chapterId,
        chapterTitle: cardA1.chapterTitle,
        loadedKnowledgeIds: [cardA1.id],
        bookScope: 'section_only',
        scopedCardId: cardA1.id,
        transport: 'gemini_live',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });

      const syncRes = await geminiHarness.services.voice.updateSessionBookScope(
        started.session.id,
        'book_only',
        started.handle
      );
      expect(syncRes.updated).toBe(true);
      expect(syncRes.needsReconnect).toBe(true);
      expect(syncRes.systemInstruction).toContain('【严格范围约束：仅限当前书籍】');

      const siblingTool = await geminiHarness.services.voice.handleVoiceToolCall(
        {
          id: 'tc-sib',
          name: 'search_knowledge_base',
          args: { query: '翡翠共鸣法', limit: 3 },
        },
        { sessionId: started.session.id }
      );
      expect(siblingTool.citedKnowledgeIds).toContain(cardA2.id);

      const otherBookTool =
        await geminiHarness.services.voice.handleVoiceToolCall(
          {
            id: 'tc-other',
            name: 'search_knowledge_base',
            args: { query: '琥珀金字塔法', limit: 3 },
          },
          { sessionId: started.session.id }
        );
      expect(otherBookTool.citedKnowledgeIds).toEqual([]);
    } finally {
      await geminiHarness.repository.close?.();
    }
  });

  it('3. 消除同轮自相矛盾：「你开会每次都不守时，我觉得你太散漫了。」绝不同时出现关联知识与「这一节暂未提到该内容」', async () => {
    const harness = await createV52Harness();
    try {
      const nvcCard = makeCard({
        id: 'kb-nvc-contradiction',
        title: '区分观察与评论',
        bookId: 'book-nvc',
        bookTitle: '非暴力沟通',
        chapterId: 'book-nvc-ch-1',
        chapterTitle: '第一章 · 区分观察与评论',
        summary: '用具体事实替代评判，再说出感受与明确请求。',
        rawSourceText: '把评论剥离出观察，降低对方的防御反应。',
      });
      const bareGenericCard = makeCard({
        id: 'kb-bare-generic',
        title: '第二章提问练习',
        bookId: 'book-generic',
        bookTitle: '沟通入门',
        chapterId: 'book-generic-ch-2',
        chapterTitle: '第二章 · 提问练习',
        summary: '围绕本节内容自由练习。',
        coreMechanism: '暂无',
        commonPitfall: '暂无',
        mantra: '第二章提问练习',
        exampleDialogue: '暂无',
        rawSourceText: '',
      });
      await harness.repository.knowledgeRepo.upsertItem(nvcCard);
      await harness.repository.knowledgeRepo.upsertItem(bareGenericCard);

      const sampleUtterance = '你开会每次都不守时，我觉得你太散漫了。';

      // 3A. 有具体章节方法卡片：resolveTurnGrounding 返回 grounded，离线回复指出问题 + 示范 + 关联知识，严禁出现「这一节暂未提到该内容」
      const started = await harness.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        bookId: nvcCard.bookId,
        bookTitle: nvcCard.bookTitle,
        chapterId: nvcCard.chapterId,
        chapterTitle: nvcCard.chapterTitle,
        loadedKnowledgeIds: [nvcCard.id],
        bookScope: 'section_only',
        scopedCardId: nvcCard.id,
        scenarioRole: '开会迟到的同事',
        scenarioPrompt: '同事连续两次开会迟到，请你直接开口回应。',
        transport: 'device_speech',
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });

      const grounding = await harness.services.voice.resolveTurnGrounding({
        sessionId: started.session.id,
        userUtterance: sampleUtterance,
        bookScope: 'section_only',
        scopedBookId: nvcCard.bookId,
        scopedChapterId: nvcCard.chapterId,
        scopedCardId: nvcCard.id,
        isOffline: true,
      });
      expect(grounding.status).toBe('grounded');
      expect(grounding.evidenceKind).toBe('local_offline');
      expect(grounding.sentToModel).toBe(false);
      expect(grounding.citations).toHaveLength(1);
      expect(grounding.notice ?? '').not.toContain('这一节暂未提到');

      const deviceHandle = started.handle as DeviceSpeechSessionHandle;
      const reply = await deviceHandle.submitSpokenText(sampleUtterance);
      expect(reply).toContain('防御');
      expect(reply).toContain('示范说法（练习编写，非原书引文）');
      expect(reply).toContain('📖 关联知识');
      expect(reply).not.toContain('这一节暂未提到');

      // 同会话下真正向书本提问范围外概念 -> 仅此时允许 not_found_in_scope，且严禁出现关联知识
      const offTopicGrounding =
        await harness.services.voice.resolveTurnGrounding({
          sessionId: started.session.id,
          userUtterance: '这一节有没有讲量子计算原理？',
          bookScope: 'section_only',
          scopedBookId: nvcCard.bookId,
          scopedChapterId: nvcCard.chapterId,
          scopedCardId: nvcCard.id,
          isOffline: true,
        });
      expect(offTopicGrounding.status).toBe('not_found_in_scope');
      expect(offTopicGrounding.evidenceKind).toBe('not_found_in_scope');
      expect(offTopicGrounding.sentToModel).toBe(false);
      expect(offTopicGrounding.citations).toEqual([]);
      expect(offTopicGrounding.notice).toContain('这一节暂未提到该内容');

      const offTopicReply = await deviceHandle.submitSpokenText(
        '这一节有没有讲量子计算原理？'
      );
      expect(offTopicReply).toContain('这一节暂未提到');
      expect(offTopicReply).not.toContain('📖 关联知识');
      await deviceHandle.close();

      // 3B. 无具体章节方法的占位卡片：resolveTurnGrounding 返回 scenario_only，不报 not_found_in_scope 也不伪造关联知识
      expect(hasDirectChapterMethod(bareGenericCard)).toBe(false);
      const bareGrounding = await harness.services.voice.resolveTurnGrounding({
        userUtterance: sampleUtterance,
        bookScope: 'section_only',
        scopedBookId: bareGenericCard.bookId,
        scopedChapterId: bareGenericCard.chapterId,
        scopedCardId: bareGenericCard.id,
        isOffline: true,
      });
      expect(bareGrounding.status).toBe('scenario_only');
      expect(bareGrounding.evidenceKind).toBe('scenario_only');
      expect(bareGrounding.sentToModel).toBe(false);
      expect(bareGrounding.citations).toEqual([]);
      expect(bareGrounding.notice ?? '').not.toContain('这一节暂未提到');

      // 3C. 在线模式接地 snapshot 真实标记 model_context / tool_retrieved 与 sentToModel=true
      const onlineGrounding = await harness.services.voice.resolveTurnGrounding(
        {
          userUtterance: sampleUtterance,
          bookScope: 'section_only',
          scopedBookId: nvcCard.bookId,
          scopedChapterId: nvcCard.chapterId,
          scopedCardId: nvcCard.id,
          isOffline: false,
        }
      );
      expect(onlineGrounding.status).toBe('grounded');
      expect(onlineGrounding.evidenceKind).toBe('model_context');
      expect(onlineGrounding.sentToModel).toBe(true);
    } finally {
      await harness.repository.close?.();
    }
  });

  it('4. 修复重复口诀话术：doc.mantra === doc.title 时绝不重复拼接标题作为口诀', async () => {
    expect(isMantraRedundantWithTitle('第二章提问练习', '第二章提问练习')).toBe(
      true
    );
    expect(
      isMantraRedundantWithTitle('第二章 · 提问练习', '第二章提问练习')
    ).toBe(true);

    const tipWithPitfall = resolveActionableMantraOrTip({
      title: '第二章提问练习',
      mantra: '第二章提问练习',
      commonPitfall: '避免像查户口一样连抛封闭问题，先分享自己的观察。',
      summary: '第二章提问练习。',
    });
    expect(tipWithPitfall.isMantra).toBe(false);
    expect(tipWithPitfall.text).toContain('避免像查户口一样');
    expect(tipWithPitfall.text).not.toContain('第二章提问练习');

    const tipFallback = resolveActionableMantraOrTip({
      title: '第二章提问练习',
      mantra: '第二章提问练习',
      commonPitfall: '',
      summary: '第二章提问练习',
    });
    expect(tipFallback.isMantra).toBe(false);
    expect(tipFallback.text).toBe('先说具体事实，再说感受和明确请求');

    const dupCard = makeCard({
      id: 'kb-dup-mantra',
      title: '第二章提问练习',
      bookId: 'book-qa',
      bookTitle: '提问的艺术',
      chapterId: 'book-qa-ch-2',
      chapterTitle: '第二章 · 提问练习',
      mantra: '第二章提问练习',
      commonPitfall: '避免连续抛出封闭式查户口问题，先分享感受再提开放式提问。',
      summary: '用开放式提问替代质问，让对方愿意自然展开话题。',
      lifeCase: '',
    });

    const opener = buildBookChapterPracticeOpener({
      bookTitle: dupCard.bookTitle!,
      chapterTitle: dupCard.chapterTitle!,
      targetCards: [dupCard],
      focusCard: dupCard,
    });
    expect(opener).not.toContain('口诀：第二章提问练习');
    expect(opener).not.toContain('的口诀「第二章提问练习」');

    const offlineReview = buildOfflineVoiceReview({
      userTurns: ['我觉得今天讨论挺顺畅的，方便聊聊你最看重的部分吗？'],
      recommendedKnowledge: dupCard,
    });
    expect(offlineReview.recommendedReason).not.toContain(
      '口诀「第二章提问练习」'
    );
    expect(offlineReview.recommendedReason).not.toContain(
      '口诀：第二章提问练习'
    );

    // 验证 DeviceSpeechVoiceProvider 实时教练提示与文档回复不出现重复口诀话术
    const provider = new DeviceSpeechVoiceProvider({
      loadedKnowledge: [dupCard],
      speechAdapter: { speak: () => undefined, stop: () => undefined },
    });
    const handle = await provider.connect({
      systemInstruction: [
        '当前模式：当前文档语音抽查（doc_quiz）。',
        '【边聊边指正】开启',
        `知识标题：${dupCard.title}`,
        `落地口诀：${dupCard.mantra}`,
        `常见误区：${dupCard.commonPitfall}`,
        `核心摘要：${dupCard.summary}`,
      ].join('\n'),
      tools: [],
      onAudioOut: vi.fn(),
      onTranscript: vi.fn(),
      onToolCall: vi.fn(),
      onError: vi.fn(),
    });
    const reply = await handle.submitSpokenText(
      '我觉得咱们可以先轻松聊一下最近各自的想法。'
    );
    expect(reply).not.toContain('《第二章提问练习》的口诀「第二章提问练习」');
    expect(reply).not.toContain('口诀是：「第二章提问练习」');
    await handle.close();
  });

  it('5. 520 本书默认情景多样化：60+ 本不同书名/章节不再集中撞向同一个默认场景，且支持 hasDirectChapterMethod', () => {
    const dimensions: Dimension[] = [
      'empathy',
      'expression',
      'cognition',
      'sunshine',
      'charm',
      'care',
    ];

    // 每个维度都具备充足的通用/同维度多样化模板池（>= 14 个）
    for (const dim of dimensions) {
      const dimPool = DIALOGUE_SCENARIOS.filter((s) => s.dimension === dim);
      expect(dimPool.length).toBeGreaterThanOrEqual(14);
    }

    // 批量模拟 120 本不同书名与章节（其中 60 本为此前重灾区 cognition 维度）
    const cognitionBooks = Array.from({ length: 60 }, (_, idx) => ({
      title: `认知与决策精选第${idx + 1}册·主题${String.fromCharCode(65 + (idx % 26))}${idx}`,
      dimension: 'cognition' as Dimension,
      chapterTitle: `第${(idx % 12) + 1}章 · 场景专题${idx + 1}`,
    }));
    const otherDimBooks = Array.from({ length: 60 }, (_, idx) => ({
      title: `实战沟通书库第${idx + 1}本·案例${idx * 7}`,
      dimension: dimensions[idx % dimensions.length]!,
      chapterTitle: `第${(idx % 8) + 1}章 · 实战单元${idx + 1}`,
    }));
    const allSimulatedBooks = [...cognitionBooks, ...otherDimBooks];

    const roleCounts = new Map<string, number>();
    const cogScenarioCounts = new Map<string, number>();

    for (const book of allSimulatedBooks) {
      const list1 = getScenariosForBook(book);
      const list2 = getScenariosForBook(book);
      expect(list1.length).toBeGreaterThanOrEqual(6);
      // 确定性一致
      expect(list1[0]?.id).toBe(list2[0]?.id);

      const first = list1[0]!;
      roleCounts.set(first.role, (roleCounts.get(first.role) ?? 0) + 1);
      if (book.dimension === 'cognition') {
        cogScenarioCounts.set(
          first.id,
          (cogScenarioCounts.get(first.id) ?? 0) + 1
        );
      }
    }

    // 120 本书覆盖大量不同默认情景，绝不集中撞向「群里突然撤回消息的合作同事」
    expect(roleCounts.size).toBeGreaterThanOrEqual(25);
    const maxSingleRoleCount = Math.max(...roleCounts.values());
    expect(maxSingleRoleCount / allSimulatedBooks.length).toBeLessThan(0.15);

    const oldDominantCount =
      roleCounts.get('群里突然撤回消息的合作同事') ?? 0;
    expect(oldDominantCount).toBeLessThanOrEqual(12);

    // 单个 cognition 维度内 60 本书也均匀分散到至少 10 个不同场景
    expect(cogScenarioCounts.size).toBeGreaterThanOrEqual(10);

    // userInterests 影响默认情景排序
    const workPreferred = getScenariosForBook({
      title: '日常实践手册X',
      dimension: 'empathy',
      userInterests: ['workplace'],
    });
    expect(workPreferred[0]?.interestIds).toContain('workplace');

    // hasDirectChapterMethod 区分真实章节方法与空壳/目录卡片
    expect(
      hasDirectChapterMethod({
        title: '区分观察与评论',
        mantra: '先说具体事实，再说感受和请求',
      })
    ).toBe(true);
    expect(
      hasDirectChapterMethod({
        title: '序言',
        mantra: '序言',
        summary: '序言',
      })
    ).toBe(false);
    expect(hasDirectChapterMethod(null)).toBe(false);
  });

  it('6. Web 与原生端 3 档语音能力诚实检测及 requireLocalOnly 零外发拦截', async () => {
    // 6A. Web 端默认 SpeechRecognition（无 processLocally）-> canOfflineTranscribe=false, requiresNetworkForStt=true
    const cloudStartSpy = vi.fn();
    class CloudWebSpeechRec implements WebSpeechRecognitionLike {
      lang = 'zh-CN';
      continuous = true;
      interimResults = true;
      onresult = null;
      onerror = null;
      onend = null;
      start(): void {
        cloudStartSpy();
      }
      stop(): void {}
      abort(): void {}
    }

    class MockWebRecorder implements WebMediaRecorderLike {
      state = 'inactive';
      mimeType = 'audio/webm';
      ondataavailable: WebMediaRecorderLike['ondataavailable'] = null;
      onstop: WebMediaRecorderLike['onstop'] = null;
      onerror: WebMediaRecorderLike['onerror'] = null;
      start(): void {
        this.state = 'recording';
        this.ondataavailable?.({
          data: {
            size: 4,
            type: 'audio/webm',
            arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
          },
        });
      }
      stop(): void {
        this.state = 'inactive';
        this.onstop?.();
      }
    }

    const webCloudRec = createWebVoiceClipRecorder({
      getUserMedia: async () => ({ getTracks: () => [{ stop: vi.fn() }] }),
      MediaRecorderCtor: MockWebRecorder as never,
      SpeechRecognitionCtor: CloudWebSpeechRec,
    });
    const webCloudCap = webCloudRec.getSpeechRecognitionCapability();
    expect(webCloudCap.canRecordAudio).toBe(true);
    expect(webCloudCap.canOfflineTranscribe).toBe(false);
    expect(webCloudCap.requiresNetworkForStt).toBe(true);
    expect(webCloudCap.supported).toBe(true);

    // requireLocalOnly=true 严禁启动云端 Web SpeechRecognition，保留原声并诚实提示
    await webCloudRec.startHoldRecording({ requireLocalOnly: true });
    expect(cloudStartSpy).not.toHaveBeenCalled();
    const webLocalClip = await webCloudRec.stopHoldRecording();
    expect(webLocalClip).not.toBeNull();
    expect(webLocalClip!.recognizedText).toBe('');
    expect(webLocalClip!.offlineTranscribeSkipped).toBe(true);
    expect(webLocalClip!.notice).toContain('回放');
    expect(webLocalClip!.notice).toContain('手动补写');

    // 6B. Web 端支持 processLocally -> canOfflineTranscribe=true, requiresNetworkForStt=false
    class LocalWebSpeechRec implements WebSpeechRecognitionLike {
      lang = 'zh-CN';
      continuous = true;
      interimResults = true;
      processLocally = false;
      onresult = null;
      onerror = null;
      onend = null;
      start(): void {}
      stop(): void {}
      abort(): void {}
    }
    const webOfflineCap = createWebVoiceClipRecorder({
      getUserMedia: async () => ({ getTracks: () => [{ stop: vi.fn() }] }),
      MediaRecorderCtor: MockWebRecorder as never,
      SpeechRecognitionCtor: LocalWebSpeechRec,
    }).getSpeechRecognitionCapability();
    expect(webOfflineCap.canRecordAudio).toBe(true);
    expect(webOfflineCap.canOfflineTranscribe).toBe(true);
    expect(webOfflineCap.requiresNetworkForStt).toBe(false);

    // 6C. Web 端无录音与识别能力 -> canRecordAudio=false, canOfflineTranscribe=false
    const webNoneCap = createWebVoiceClipRecorder({
      MediaRecorderCtor: null,
      SpeechRecognitionCtor: null,
    }).getSpeechRecognitionCapability();
    expect(webNoneCap.canRecordAudio).toBe(false);
    expect(webNoneCap.canOfflineTranscribe).toBe(false);
    expect(webNoneCap.requiresNetworkForStt).toBe(false);

    // 6D. 原生端：缺失端侧识别模块 -> canOfflineTranscribe=false
    function createMockExpoAudio(): ExpoAudioModuleLike {
      class MockNativeAudioRecorder implements ExpoAudioRecorderLike {
        uri: string | null = 'file:///mock/v52-clip.m4a';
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
          AudioRecorder: MockNativeAudioRecorder,
        },
      };
    }

    const nativeRecordOnlyCap = createNativeVoiceClipRecorder({
      audioModule: createMockExpoAudio(),
      speechRecognizer: null,
    }).getSpeechRecognitionCapability();
    expect(nativeRecordOnlyCap.canRecordAudio).toBe(true);
    expect(nativeRecordOnlyCap.canOfflineTranscribe).toBe(false);
    expect(nativeRecordOnlyCap.requiresNetworkForStt).toBe(false);

    // 6E. 原生端：仅有云端识别（supportsOnDeviceRecognition=false）-> canOfflineTranscribe=false, requiresNetworkForStt=true，且 requireLocalOnly=true 绝不调用 start / transcribeFile
    const nativeCloudStartSpy = vi.fn();
    const nativeCloudTranscribeSpy = vi.fn(async () => '云端结果');
    const nativeCloudRec = createNativeVoiceClipRecorder({
      audioModule: createMockExpoAudio(),
      readUriAsBase64: async () => 'AAAAHGZ0eXBNNEEgAAAAAA==',
      speechRecognizer: {
        isAvailable: () => true,
        supportsOnDeviceRecognition: () => false,
        start: nativeCloudStartSpy,
        stop: async () => '云端结果',
        transcribeFile: nativeCloudTranscribeSpy,
      },
    });
    const nativeCloudCap = nativeCloudRec.getSpeechRecognitionCapability();
    expect(nativeCloudCap.canRecordAudio).toBe(true);
    expect(nativeCloudCap.canOfflineTranscribe).toBe(false);
    expect(nativeCloudCap.requiresNetworkForStt).toBe(true);

    await nativeCloudRec.startHoldRecording({ requireLocalOnly: true });
    const nativeClip = await nativeCloudRec.stopHoldRecording();
    expect(nativeCloudStartSpy).not.toHaveBeenCalled();
    expect(nativeCloudTranscribeSpy).not.toHaveBeenCalled();
    expect(nativeClip).not.toBeNull();
    expect(nativeClip!.recognizedText).toBe('');
    expect(nativeClip!.offlineTranscribeSkipped).toBe(true);
    expect(nativeClip!.notice).toContain('本机离线语音转写');

    // 6F. 原生端：真正支持端侧离线识别（supportsOnDeviceRecognition=true）-> canOfflineTranscribe=true, requiresNetworkForStt=false
    const nativeOnDeviceRec = createNativeVoiceClipRecorder({
      audioModule: createMockExpoAudio(),
      readUriAsBase64: async () => 'AAAAHGZ0eXBNNEEgAAAAAA==',
      speechRecognizer: {
        isAvailable: () => true,
        supportsOnDeviceRecognition: () => true,
        start: (opts) => {
          opts?.onInterimTranscript?.('端侧离线识别成功');
        },
        stop: async () => '端侧离线识别成功',
      },
    });
    const nativeOnDeviceCap =
      nativeOnDeviceRec.getSpeechRecognitionCapability();
    expect(nativeOnDeviceCap.canRecordAudio).toBe(true);
    expect(nativeOnDeviceCap.canOfflineTranscribe).toBe(true);
    expect(nativeOnDeviceCap.requiresNetworkForStt).toBe(false);

    await nativeOnDeviceRec.startHoldRecording({ requireLocalOnly: true });
    const nativeOnDeviceClip = await nativeOnDeviceRec.stopHoldRecording();
    expect(nativeOnDeviceClip?.recognizedText).toBe('端侧离线识别成功');
    expect(nativeOnDeviceClip?.offlineTranscribeSkipped).toBeUndefined();
  });
});
