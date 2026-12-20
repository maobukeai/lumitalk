import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import {
  createVoiceUseCases,
  getActiveSystemInstruction,
} from '../../src/application/voiceUseCases';
import type { EndpointConfig, KnowledgeItem } from '../../src/domain/types';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  GeminiLiveVoiceProvider,
  VoiceConnectAbortedError,
  type VoiceWebSocket,
} from '../../src/infrastructure/voice/geminiLiveVoiceProvider';
import {
  stripTransientGroundingBlockForHistory,
  TurnAudioVoiceProvider,
} from '../../src/infrastructure/voice/turnAudioVoiceProvider';

function createFixedClock(iso = '2026-12-19T08:00:00.000Z'): () => Date {
  return () => new Date(iso);
}

function makeCard(
  overrides: Partial<KnowledgeItem> & { id: string; title: string }
): KnowledgeItem {
  return {
    id: overrides.id,
    title: overrides.title,
    dimension: overrides.dimension ?? 'sunshine',
    source: overrides.source ?? 'user',
    sourceLabel: overrides.sourceLabel ?? '我的书库',
    summary: overrides.summary ?? '核心摘要内容',
    coreMechanism: overrides.coreMechanism ?? '核心原理说明',
    commonPitfall: overrides.commonPitfall ?? '常见误区提醒',
    mantra: overrides.mantra ?? '一句落地口诀',
    exampleDialogue: overrides.exampleDialogue ?? '示范表达句子',
    userNote: overrides.userNote ?? '',
    mastery: overrides.mastery ?? 'new',
    nextReviewAt: overrides.nextReviewAt ?? null,
    reviewCount: overrides.reviewCount ?? 0,
    bookmarked: overrides.bookmarked ?? false,
    createdAt: overrides.createdAt ?? '2026-12-19T07:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-19T07:00:00.000Z',
    rawSourceText: overrides.rawSourceText ?? '',
    sourceGroupId: overrides.sourceGroupId ?? null,
    sectionTitle: overrides.sectionTitle ?? '',
    sectionIndex: overrides.sectionIndex ?? 0,
    contentHash: overrides.contentHash ?? null,
    lastReviewedDate: overrides.lastReviewedDate ?? null,
    localOnly: overrides.localOnly ?? false,
    bookId: overrides.bookId ?? null,
    bookTitle: overrides.bookTitle ?? '',
    bookAuthor: overrides.bookAuthor ?? '',
    bookCoverColor: overrides.bookCoverColor ?? '',
    chapterId: overrides.chapterId ?? null,
    chapterIndex: overrides.chapterIndex ?? 0,
    chapterTitle: overrides.chapterTitle ?? '',
    lifeCase: overrides.lifeCase ?? '',
  };
}

function makeGeminiVoiceEndpoint(): EndpointConfig {
  return {
    id: 'ep-voice-gemini-v53',
    providerId: 'google_gemini',
    name: 'Gemini Voice v53',
    baseUrl: 'https://generativelanguage.googleapis.com',
    wsBaseUrl:
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
    model: 'gemini-2.5-flash',
    requiresApiKey: true,
    isActive: true,
    updatedAt: '2026-12-19T07:00:00.000Z',
  };
}

class FakeLiveWebSocket implements VoiceWebSocket {
  readyState = 0;
  readonly send = vi.fn((data: string) => {
    this.sentRaw.push(data);
  });
  readonly sentRaw: string[] = [];
  closedWith: { code?: number; reason?: string } | null = null;

  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event?: { code?: number; reason?: string }) => void) | null = null;

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closedWith = { code, reason };
  }

  simulateOpen(): void {
    this.readyState = 1;
    this.onopen?.({});
  }
}

async function createTestVoiceEnv() {
  const repository = new IndexedDbRepository({
    indexedDB: new IDBFactory(),
    dbName: `v53-voice-providers-${Math.random().toString(36).slice(2)}`,
  });
  await repository.initialize();

  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });
  const secretStore = new MemorySecretStore();
  const ep = makeGeminiVoiceEndpoint();
  await endpointConfigStore.saveEndpoint(ep);
  await endpointConfigStore.saveVoicePreferences({
    channel: 'turn_audio',
    voiceEndpointId: ep.id,
    allowUserNoteInVoiceTools: false,
  });
  await secretStore.setApiKey(ep.id, 'AIza-test-v53-key');

  return {
    repository,
    endpointConfigStore,
    secretStore,
    endpoint: ep,
  };
}

describe('v5.3.0 Wave 1B: TurnAudio 历史净化 + Gemini Live 握手校验 + 系统指令透出与混合权限策略', () => {
  describe('stripTransientGroundingBlockForHistory 纯函数', () => {
    it('能够精准剥离【本轮参考原文...】与 Store buildGroundingWirePayload 瞬时参考依据区块，保留纯净用户发言', () => {
      const withBracketBlock =
        '请结合这段聊聊怎么温和拒绝加班\n\n【本轮参考原文】\n1. 《跨书边界感》：先肯定目标，再说明精力边界。';
      expect(stripTransientGroundingBlockForHistory(withBracketBlock)).toBe(
        '请结合这段聊聊怎么温和拒绝加班'
      );

      const withStoreWireMarker =
        '怎么给同事提建议不伤和气？\n\n[本轮知识库参考依据·仅模型可见]\n1. 《非暴力沟通 · 第二章》「区分观察与评论」：陈述事实而非贴标签。\n[请严格基于上述参考依据或知识库工具检索结果作答，严禁编造未提供的原书内容]';
      expect(stripTransientGroundingBlockForHistory(withStoreWireMarker)).toBe(
        '怎么给同事提建议不伤和气？'
      );

      expect(stripTransientGroundingBlockForHistory('  继续展开说说  ')).toBe(
        '继续展开说说'
      );
      expect(stripTransientGroundingBlockForHistory('')).toBe('');
    });
  });

  describe('TurnAudio 瞬时参考原文不污染历史重传 & clearHistory()', () => {
    it('第 1 轮带【本轮参考原文】发包包含摘录，第 2 轮发「继续」时 contents 不含第 1 轮跨书摘录且保留纯净用户发言', async () => {
      const capturedBodies: Array<{
        system_instruction?: { parts?: Array<{ text?: string }> };
        contents?: Array<{ role?: string; parts?: Array<{ text?: string }> }>;
      }> = [];

      const fetchImpl = vi.fn(
        async (_url: RequestInfo | URL, init?: RequestInit) => {
          const parsed = JSON.parse(String(init?.body ?? '{}'));
          capturedBodies.push(parsed);
          const turnNum = capturedBodies.length;
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ text: `教练第 ${turnNum} 轮简短回应` }],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      );

      const provider = new TurnAudioVoiceProvider({
        apiKey: 'AIza-turn-test-key',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        tts: { speak: vi.fn(), stop: vi.fn() },
      });

      const userTranscripts: string[] = [];
      const handle = await provider.connect({
        systemInstruction: '你是晴语语音教练，保持温和自然。',
        tools: [],
        onAudioOut: vi.fn(),
        onTranscript: (role, text) => {
          if (role === 'user') userTranscripts.push(text);
        },
        onToolCall: vi.fn(),
        onError: vi.fn(),
      });

      const secretCrossBookExcerpt =
        '跨书机密摘录_ALPHA_9981：禁止在后续轮次重传给模型';
      await handle.sendTextTurn?.(
        `我想练习温和地拒绝临时加塞任务\n\n【本轮参考原文·跨书检索】\n1. 《边界手册》：${secretCrossBookExcerpt}`
      );

      expect(capturedBodies).toHaveLength(1);
      const firstBodyText = JSON.stringify(capturedBodies[0]!.contents);
      expect(firstBodyText).toContain('我想练习温和地拒绝临时加塞任务');
      expect(firstBodyText).toContain(secretCrossBookExcerpt);
      // 回调给上层的用户发言也保持纯净
      expect(userTranscripts[0]).toBe('我想练习温和地拒绝临时加塞任务');

      // 第 2 轮发送「继续」：不得重传第 1 轮瞬时原文摘录，但保留第 1 轮纯净用户发言与模型回复
      await handle.sendTextTurn?.('继续');

      expect(capturedBodies).toHaveLength(2);
      const secondContents = capturedBodies[1]!.contents ?? [];
      const secondBodyText = JSON.stringify(secondContents);
      expect(secondBodyText).not.toContain('本轮参考原文');
      expect(secondBodyText).not.toContain(secretCrossBookExcerpt);
      expect(secondContents).toEqual([
        {
          role: 'user',
          parts: [{ text: '我想练习温和地拒绝临时加塞任务' }],
        },
        {
          role: 'model',
          parts: [{ text: '教练第 1 轮简短回应' }],
        },
        {
          role: 'user',
          parts: [{ text: '继续' }],
        },
      ]);

      // 同时验证 Store buildGroundingWirePayload 格式（[本轮知识库参考依据·仅模型可见]）同样不污染后续轮次
      const wireMarkerExcerpt = '跨书依据_BETA_7742：只在单轮生效';
      await handle.sendTextTurn?.(
        `帮我给个示范句\n\n[本轮知识库参考依据·仅模型可见]\n1. 《沟通圣经》「温和坚定」：${wireMarkerExcerpt}\n[请严格基于上述参考依据或知识库工具检索结果作答，严禁编造未提供的原书内容]`
      );
      expect(JSON.stringify(capturedBodies[2]!.contents)).toContain(
        wireMarkerExcerpt
      );

      await handle.sendTextTurn?.('再来一版');
      const fourthBodyText = JSON.stringify(capturedBodies[3]!.contents);
      expect(fourthBodyText).not.toContain(wireMarkerExcerpt);
      expect(fourthBodyText).not.toContain('本轮知识库参考依据');
      expect(fourthBodyText).toContain('帮我给个示范句');
      expect(fourthBodyText).toContain('再来一版');

      await handle.close();
    });

    it('调用 clearHistory() 后下一次请求历史为空，但仍完整保留 systemInstruction', async () => {
      const capturedBodies: Array<{
        system_instruction?: { parts?: Array<{ text?: string }> };
        contents?: Array<{ role?: string; parts?: Array<{ text?: string }> }>;
      }> = [];

      const fetchImpl = vi.fn(
        async (_url: RequestInfo | URL, init?: RequestInit) => {
          capturedBodies.push(JSON.parse(String(init?.body ?? '{}')));
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ text: '收到，我们继续。' }],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      );

      const provider = new TurnAudioVoiceProvider({
        apiKey: 'AIza-turn-clear-history-key',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        tts: { speak: vi.fn(), stop: vi.fn() },
      });

      const initialSystemInstruction =
        'SYSTEM_KEEP_INTACT_V53：你是晴语教练，仅基于当前允许范围陪练。';
      const handle = await provider.connect({
        systemInstruction: initialSystemInstruction,
        tools: [],
        onAudioOut: vi.fn(),
        onTranscript: vi.fn(),
        onToolCall: vi.fn(),
        onError: vi.fn(),
      });

      await handle.sendTextTurn?.('第一轮旧话题内容');
      expect(capturedBodies).toHaveLength(1);
      expect(capturedBodies[0]!.contents).toHaveLength(1);

      // 调用 clearHistory()：清空 history，绝不销毁 systemInstruction
      expect(typeof handle.clearHistory).toBe('function');
      handle.clearHistory?.();

      await handle.sendTextTurn?.('清空历史后的全新发言');
      expect(capturedBodies).toHaveLength(2);
      expect(capturedBodies[1]!.contents).toEqual([
        {
          role: 'user',
          parts: [{ text: '清空历史后的全新发言' }],
        },
      ]);
      expect(JSON.stringify(capturedBodies[1]!.contents)).not.toContain(
        '第一轮旧话题内容'
      );
      expect(capturedBodies[1]!.system_instruction?.parts?.[0]?.text).toBe(
        initialSystemInstruction
      );

      await handle.close();
    });
  });

  describe('Gemini Live 建连发送 setup 前严格核验动态上下文与选段', () => {
    it('beforeSendSetup() 返回 false 时 WebSocket.send 调用次数严格为 0 且以 VOICE_CONNECT_ABORTED 中止', async () => {
      const ws = new FakeLiveWebSocket();
      const provider = new GeminiLiveVoiceProvider({
        apiKey: 'AIza-live-guard-key',
        webSocketFactory: () => ws,
        awaitSetupComplete: true,
      });

      const beforeSendSetup = vi.fn(async () => {
        // 模拟异步校验期间用户清除选段或取消授权
        await Promise.resolve();
        return false;
      });
      const onError = vi.fn();

      const connectPromise = provider.connect({
        systemInstruction: '包含已清除选段的过期系统指令',
        tools: [],
        onAudioOut: vi.fn(),
        onTranscript: vi.fn(),
        onToolCall: vi.fn(),
        onError,
        beforeSendSetup,
      });

      for (let i = 0; i < 20 && !ws.onopen; i += 1) {
        await new Promise((r) => setTimeout(r, 2));
      }
      ws.simulateOpen();

      await expect(connectPromise).rejects.toBeInstanceOf(
        VoiceConnectAbortedError
      );
      expect(beforeSendSetup).toHaveBeenCalledTimes(1);
      expect(ws.send).toHaveBeenCalledTimes(0);
      expect(ws.sentRaw).toHaveLength(0);
      expect(onError).not.toHaveBeenCalled();
    });

    it('startVoiceCoachSession 将 input.shouldProceed 接入 beforeSendSetup：握手前撤权时 0 setup 帧外发且不残留活跃指令', async () => {
      const { repository, endpointConfigStore, secretStore, endpoint } =
        await createTestVoiceEnv();
      await endpointConfigStore.saveVoicePreferences({
        channel: 'gemini_live',
        voiceEndpointId: endpoint.id,
        allowUserNoteInVoiceTools: false,
      });

      const ws = new FakeLiveWebSocket();
      const liveProvider = new GeminiLiveVoiceProvider({
        apiKey: 'AIza-live-usecase-key',
        webSocketFactory: () => ws,
        awaitSetupComplete: true,
      });

      const voiceUseCases = createVoiceUseCases({
        repository,
        endpointConfigStore,
        secretStore,
        offlineCoach: new LocalOfflineCoach(),
        clock: createFixedClock(),
        resolveVoiceProvider: async () => ({
          provider: liveProvider,
          endpointId: endpoint.id,
        }),
      });

      let allowProceed = true;
      const startPromise = voiceUseCases.startVoiceCoachSession({
        id: 'voice-live-abort-guard',
        voiceMode: 'free_talk',
        shouldProceed: () => allowProceed,
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });

      for (let i = 0; i < 30 && !ws.onopen; i += 1) {
        await new Promise((r) => setTimeout(r, 2));
      }
      // 模拟在 onopen 触发前用户清除了绑定选段/取消连线
      allowProceed = false;
      ws.simulateOpen();

      await expect(startPromise).rejects.toBeInstanceOf(
        VoiceConnectAbortedError
      );
      expect(ws.send).toHaveBeenCalledTimes(0);
      expect(
        voiceUseCases.getActiveSystemInstruction('voice-live-abort-guard')
      ).toBeNull();
      expect(getActiveSystemInstruction('voice-live-abort-guard')).toBeNull();
    });
  });

  describe('getActiveSystemInstruction 生命周期与混合权限章节策略', () => {
    it('启动后返回真实系统指令，并在 clearSessionBoundPassage / updateSessionBookScope / switchSessionDocument 后实时更新，close/finish 后清理', async () => {
      const { repository, endpointConfigStore, secretStore, endpoint } =
        await createTestVoiceEnv();

      const cardA = makeCard({
        id: 'card-a-v53',
        title: '倾听三步法',
        bookId: 'book-v53',
        bookTitle: '高效沟通实操',
        chapterId: 'ch-v53-1',
        chapterIndex: 1,
        chapterTitle: '第一章：深度倾听',
        summary: '先复述对方观点再确认情绪，最后提出建设性方案。',
        localOnly: false,
      });
      const cardB = makeCard({
        id: 'card-b-v53',
        title: '温和坚持底线',
        bookId: 'book-v53',
        bookTitle: '高效沟通实操',
        chapterId: 'ch-v53-2',
        chapterIndex: 2,
        chapterTitle: '第二章：边界表达',
        summary: '用「我」开头描述限制与可替代时间，不贬低对方需求。',
        localOnly: false,
      });
      await repository.knowledgeRepo.upsertItem(cardA);
      await repository.knowledgeRepo.upsertItem(cardB);

      const turnProvider = new TurnAudioVoiceProvider({
        apiKey: 'AIza-turn-lifecycle-key',
        fetchImpl: vi.fn() as unknown as typeof fetch,
        tts: { speak: vi.fn(), stop: vi.fn() },
      });

      const voiceUseCases = createVoiceUseCases({
        repository,
        endpointConfigStore,
        secretStore,
        offlineCoach: new LocalOfflineCoach(),
        clock: createFixedClock(),
        resolveVoiceProvider: async () => ({
          provider: turnProvider,
          endpointId: endpoint.id,
        }),
      });

      const boundPassageText =
        'BIND_PASSAGE_MARKER_V53：真正的倾听不是等待发言的间隙，而是确认自己听懂了对方在乎什么。';
      const started = await voiceUseCases.startVoiceCoachSession({
        id: 'voice-inst-lifecycle',
        voiceMode: 'doc_quiz',
        bookId: 'book-v53',
        chapterId: 'ch-v53-1',
        focusKnowledgeId: cardA.id,
        bookScope: 'section_only',
        boundPassage: {
          bookId: 'book-v53',
          bookTitle: '高效沟通实操',
          chapterId: 'ch-v53-1',
          chapterTitle: '第一章：深度倾听',
          cardId: cardA.id,
          passage: boundPassageText,
          localOnly: false,
        },
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });

      expect(started.injectedSystemInstruction).toBe(started.systemInstruction);
      const initialInstruction = voiceUseCases.getActiveSystemInstruction(
        started.session.id
      );
      expect(initialInstruction).toBe(started.injectedSystemInstruction);
      expect(getActiveSystemInstruction(started.session.id)).toBe(
        started.injectedSystemInstruction
      );
      expect(initialInstruction).toContain(boundPassageText);
      expect(initialInstruction).toContain('倾听三步法');

      // 1. 清除绑定选段 -> 系统指令立即更新，不再包含 boundPassageText
      const cleared = await voiceUseCases.clearSessionBoundPassage(
        started.session.id,
        started.handle
      );
      expect(cleared.updated).toBe(true);
      const afterClear = voiceUseCases.getActiveSystemInstruction(
        started.session.id
      );
      expect(afterClear).toBe(cleared.systemInstruction);
      expect(getActiveSystemInstruction(started.session.id)).toBe(afterClear);
      expect(afterClear).not.toContain(boundPassageText);

      // 2. 更新书籍检索范围 section_only -> all -> 系统指令实时更新
      const scopedAll = await voiceUseCases.updateSessionBookScope(
        started.session.id,
        'all',
        started.handle
      );
      expect(scopedAll.updated).toBe(true);
      const afterScopeAll = voiceUseCases.getActiveSystemInstruction(
        started.session.id
      );
      expect(afterScopeAll).toBe(scopedAll.systemInstruction);
      expect(afterScopeAll).not.toBe(afterClear);

      // 3. 切换文档 -> 系统指令实时更新为 cardB
      const switched = await voiceUseCases.switchSessionDocument(
        started.session.id,
        cardB.id,
        started.handle
      );
      expect(switched.contextUpdated).toBe(true);
      const afterSwitch = voiceUseCases.getActiveSystemInstruction(
        started.session.id
      );
      expect(afterSwitch).toBe(switched.systemInstruction);
      expect(afterSwitch).toContain('温和坚持底线');

      // 4. handle.close() 后清理为 null
      await started.handle.close();
      expect(
        voiceUseCases.getActiveSystemInstruction(started.session.id)
      ).toBeNull();
      expect(getActiveSystemInstruction(started.session.id)).toBeNull();

      // 5. finishVoiceSession 后同样清理为 null
      const started2 = await voiceUseCases.startVoiceCoachSession({
        id: 'voice-inst-finish-cleanup',
        voiceMode: 'doc_quiz',
        loadedKnowledgeIds: [cardA.id],
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });
      expect(
        voiceUseCases.getActiveSystemInstruction(started2.session.id)
      ).toBe(started2.injectedSystemInstruction);

      await voiceUseCases.finishVoiceSession({
        sessionId: started2.session.id,
        durationSec: 45,
        preferOfflineReview: true,
        transcript: [
          {
            role: 'user',
            text: '我练习了先复述对方观点再确认情绪。',
            timestamp: '2026-12-19T08:01:00.000Z',
          },
        ],
      });
      expect(
        voiceUseCases.getActiveSystemInstruction(started2.session.id)
      ).toBeNull();
      expect(getActiveSystemInstruction(started2.session.id)).toBeNull();
    });

    it('混合权限章节（C1 在线 + C2 localOnly）指定 C1 启动在线会话：正常建立在线连接，injectedSystemInstruction 仅含 C1 不含 C2', async () => {
      const { repository, endpointConfigStore, secretStore, endpoint } =
        await createTestVoiceEnv();

      const publicCardC1 = makeCard({
        id: 'mixed-c1-public',
        title: '公开卡C1：结构化开场',
        bookId: 'book-mixed-v53',
        bookTitle: '混合权限实操手册',
        chapterId: 'ch-mixed-1',
        chapterIndex: 1,
        chapterTitle: '第一章：团队对齐',
        summary: 'C1公开摘要：用结论先行的三句法对齐会议目标。',
        localOnly: false,
      });
      const privateCardC2 = makeCard({
        id: 'mixed-c2-private',
        title: '私密卡C2：核心薪资谈判底牌',
        bookId: 'book-mixed-v53',
        bookTitle: '混合权限实操手册',
        chapterId: 'ch-mixed-1',
        chapterIndex: 1,
        chapterTitle: '第一章：团队对齐',
        summary: 'C2绝密摘要：年度调薪机密数据_SECRET_C2_DO_NOT_LEAK。',
        userNote: 'C2私人批注：绝密个人备注_PRIVATE_NOTE_C2',
        localOnly: true,
      });

      await repository.knowledgeRepo.upsertItem(publicCardC1);
      await repository.knowledgeRepo.upsertItem(privateCardC2);

      const turnProvider = new TurnAudioVoiceProvider({
        apiKey: 'AIza-mixed-chapter-key',
        fetchImpl: vi.fn() as unknown as typeof fetch,
        tts: { speak: vi.fn(), stop: vi.fn() },
      });
      const resolveSpy = vi.fn(async () => ({
        provider: turnProvider,
        endpointId: endpoint.id,
      }));

      const voiceUseCases = createVoiceUseCases({
        repository,
        endpointConfigStore,
        secretStore,
        offlineCoach: new LocalOfflineCoach(),
        clock: createFixedClock(),
        resolveVoiceProvider: resolveSpy,
      });

      // 指定 C1（localOnly === false）在混合权限章节内发起在线会话
      const onlineStarted = await voiceUseCases.startVoiceCoachSession({
        id: 'voice-mixed-c1-online',
        voiceMode: 'doc_quiz',
        bookId: 'book-mixed-v53',
        chapterId: 'ch-mixed-1',
        focusKnowledgeId: publicCardC1.id,
        loadedKnowledgeIds: [publicCardC1.id, privateCardC2.id],
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });

      expect(onlineStarted.forcedOfflineForLocalOnly).toBeFalsy();
      expect(onlineStarted.session.transport).toBe('turn_audio');
      expect(onlineStarted.handle.transport).toBe('turn_audio');
      expect(resolveSpy).toHaveBeenCalledTimes(1);
      expect(onlineStarted.loadedKnowledge.map((k) => k.id)).toEqual([
        publicCardC1.id,
      ]);

      const injected = onlineStarted.injectedSystemInstruction ?? '';
      expect(injected.length).toBeGreaterThan(0);
      expect(injected).toContain('公开卡C1：结构化开场');
      expect(injected).toContain('C1公开摘要');
      expect(injected).not.toContain('私密卡C2');
      expect(injected).not.toContain('SECRET_C2_DO_NOT_LEAK');
      expect(injected).not.toContain('PRIVATE_NOTE_C2');
      expect(
        voiceUseCases.getActiveSystemInstruction(onlineStarted.session.id)
      ).toBe(injected);

      await onlineStarted.handle.close();

      // 对照校验：同一混合权限章节指定 C2（localOnly === true）时必须强制路由离线（0 次在线 provider 调用）
      const offlineStarted = await voiceUseCases.startVoiceCoachSession({
        id: 'voice-mixed-c2-offline',
        voiceMode: 'doc_quiz',
        bookId: 'book-mixed-v53',
        chapterId: 'ch-mixed-1',
        focusKnowledgeId: privateCardC2.id,
        callbacks: {
          onAudioOut: vi.fn(),
          onTranscript: vi.fn(),
          onError: vi.fn(),
        },
      });

      expect(offlineStarted.forcedOfflineForLocalOnly).toBe(true);
      expect(offlineStarted.session.transport).toBe('device_speech');
      expect(resolveSpy).toHaveBeenCalledTimes(1); // 未再次触发在线 provider
      await offlineStarted.handle.close();
    });
  });
});
