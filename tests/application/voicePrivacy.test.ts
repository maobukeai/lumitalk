import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import {
  createAppRuntime,
  createDefaultVoiceProviderResolver,
  resetAppRuntimeForTests,
  resolveEffectiveTextModelForEndpoint,
  setAppRuntimeForTests,
  type CreateAppRuntimeOptions,
} from '../../src/bootstrap';
import { resolveFirstQuizQuestionMeta } from '../../src/application/knowledgeUseCases';
import {
  seedSampleKnowledgeItems,
  TEST_SAMPLE_KNOWLEDGE_ITEMS,
} from '../helpers/sampleBooks';
import { buildVoiceSystemInstruction } from '../../src/domain/voiceSessionEngine';
import type { EndpointConfig, KnowledgeItem } from '../../src/domain/types';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import { OpenAICompatibleProvider } from '../../src/infrastructure/ai/openaiProvider';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  GeminiLiveVoiceProvider,
  redactSecretFromText,
  VoiceConnectAbortedError,
  VoiceEndpointMismatchError,
  type VoiceWebSocket,
} from '../../src/infrastructure/voice/geminiLiveVoiceProvider';
import {
  createNativeVoiceClipRecorder,
  setVoiceClipRecorderOverride,
  type RecordedVoiceClip,
  type VoiceClipRecorderController,
} from '../../src/platform/voiceClipRecorder';
import { NativeAudioBridge } from '../../src/infrastructure/voice/nativeAudioBridge';
import { TurnAudioVoiceProvider } from '../../src/infrastructure/voice/turnAudioVoiceProvider';
import {
  base64ToBytes,
  bytesToBase64,
  pcm16ToBase64,
  WebAudioBridge,
} from '../../src/infrastructure/voice/webAudioBridge';
import type { LLMProvider } from '../../src/ports/coach';
import type { VoiceConnectConfig } from '../../src/ports/voiceProvider';
import {
  resetAppStoreForTests,
  useAppStore,
} from '../../src/state/useAppStore';

function createFixedClock(iso = '2026-12-15T10:00:00.000Z'): () => Date {
  return () => new Date(iso);
}

function makeEndpoint(
  overrides: Partial<EndpointConfig> & { id: string; providerId: string }
): EndpointConfig {
  return {
    id: overrides.id,
    providerId: overrides.providerId,
    name: overrides.name ?? overrides.providerId,
    baseUrl: overrides.baseUrl ?? 'https://api.deepseek.com/v1',
    wsBaseUrl: overrides.wsBaseUrl,
    model: overrides.model ?? 'deepseek-chat',
    requiresApiKey: overrides.requiresApiKey ?? true,
    isActive: overrides.isActive ?? true,
    capabilities: overrides.capabilities,
    updatedAt: overrides.updatedAt ?? '2026-12-15T09:00:00.000Z',
  };
}

function makeKnowledgeCard(
  overrides: Partial<KnowledgeItem> & { id: string; title: string }
): KnowledgeItem {
  return {
    id: overrides.id,
    title: overrides.title,
    dimension: overrides.dimension ?? 'sunshine',
    source: overrides.source ?? 'user',
    sourceLabel: overrides.sourceLabel ?? '我的笔记',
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
    createdAt: overrides.createdAt ?? '2026-12-15T08:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-15T08:00:00.000Z',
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

async function createPrivacyRuntime(
  options: {
    platform?: 'web' | 'ios' | 'android';
    createLLMProvider?: (
      config: EndpointConfig,
      apiKey: string | null
    ) => LLMProvider;
    resolveVoiceProvider?: CreateAppRuntimeOptions['resolveVoiceProvider'];
  } = {}
) {
  const repository = new IndexedDbRepository({
    dbName: `lumitalk_privacy_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    indexedDB: new IDBFactory(),
  });
  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });

  const runtime = createAppRuntime({
    requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
    platform: options.platform ?? 'web',
    repository,
    secretStore,
    endpointConfigStore,
    createLLMProvider: options.createLLMProvider,
    resolveVoiceProvider: options.resolveVoiceProvider,
    clock: createFixedClock(),
  });
  await runtime.initialize();
  await seedSampleKnowledgeItems(repository);
  return runtime;
}

describe('P0 Voice Privacy, Endpoint Isolation & Pipeline Guarantees', () => {
  it('1. DeepSeek 密钥 + Web auto/gemini_live/turn_audio 绝不连 Google 且显式模式报 VOICE_ENDPOINT_MISMATCH', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const wsCtorSpy = vi.fn(() => {
      throw new Error('严禁向 Google 发起 WebSocket 连接');
    });
    const originalWs = (globalThis as Record<string, unknown>).WebSocket;
    (globalThis as Record<string, unknown>).WebSocket = wsCtorSpy;

    const runtime = await createPrivacyRuntime({ platform: 'web' });
    try {
      expect(runtime.audioBridge).toBeInstanceOf(WebAudioBridge);

      const deepseekEp = makeEndpoint({
        id: 'ep-deepseek-text',
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        capabilities: ['text'],
        isActive: true,
      });
      await runtime.endpointConfigStore.saveEndpoint(deepseekEp);
      await runtime.secretStore.setApiKey(
        deepseekEp.id,
        'sk-deepseek-secret-never-send-to-google'
      );

      // 1) Web auto 模式必须安全回落 device_speech，0 外部连接
      const autoStarted = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'kb_rag',
        loadedKnowledgeIds: ['kb-1'],
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });
      expect(autoStarted.handle.transport).toBe('device_speech');
      expect(autoStarted.session.transport).toBe('device_speech');
      expect(autoStarted.session.endpointId).toBeNull();
      expect(wsCtorSpy).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      await autoStarted.handle.close();

      // 2) 未绑定独立语音端点时显式请求 gemini_live：必须阻断建连并报 VOICE_ENDPOINT_UNCONFIGURED
      await expect(
        runtime.services.voice.startVoiceCoachSession({
          voiceMode: 'kb_rag',
          transport: 'gemini_live',
          callbacks: {
            onAudioOut: () => {},
            onTranscript: () => {},
            onError: () => {},
          },
        })
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(VoiceEndpointMismatchError);
        expect((err as VoiceEndpointMismatchError).code).toBe(
          'VOICE_ENDPOINT_UNCONFIGURED'
        );
        expect((err as Error).message).toContain('DeepSeek');
        expect((err as Error).message).toContain('Gemini Live');
        return true;
      });
      expect(wsCtorSpy).not.toHaveBeenCalled();

      // 3) 显式请求 turn_audio：同样报 VOICE_ENDPOINT_UNCONFIGURED 且 0 fetch
      await expect(
        runtime.services.voice.startVoiceCoachSession({
          voiceMode: 'kb_rag',
          transport: 'turn_audio',
          callbacks: {
            onAudioOut: () => {},
            onTranscript: () => {},
            onError: () => {},
          },
        })
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(VoiceEndpointMismatchError);
        expect((err as VoiceEndpointMismatchError).code).toBe(
          'VOICE_ENDPOINT_UNCONFIGURED'
        );
        return true;
      });
      expect(fetchSpy).not.toHaveBeenCalled();

      // 3b) 即使强行将 DeepSeek 设为 voiceEndpointId，显式 gemini_live 仍必须抛 VOICE_ENDPOINT_MISMATCH，auto 仍回落 device_speech
      await runtime.endpointConfigStore.setActiveVoiceEndpoint(deepseekEp.id);
      await expect(
        runtime.services.voice.startVoiceCoachSession({
          voiceMode: 'kb_rag',
          transport: 'gemini_live',
          callbacks: {
            onAudioOut: () => {},
            onTranscript: () => {},
            onError: () => {},
          },
        })
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(VoiceEndpointMismatchError);
        expect((err as VoiceEndpointMismatchError).code).toBe(
          'VOICE_ENDPOINT_MISMATCH'
        );
        return true;
      });
      const forcedAuto = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'kb_rag',
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });
      expect(forcedAuto.handle.transport).toBe('device_speech');
      expect(forcedAuto.session.endpointId).toBeNull();
      await forcedAuto.handle.close();

      // 4) 单独绑定兼容的 Gemini Live 语音端点后，解析器才使用该独立语音端点及其密钥
      const geminiVoiceEp = makeEndpoint({
        id: 'ep-gemini-voice',
        providerId: 'gemini-live',
        name: 'Google Gemini Live',
        baseUrl: 'https://generativelanguage.googleapis.com',
        wsBaseUrl:
          'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
        model: 'gemini-live-2.5-flash',
        capabilities: ['text', 'gemini_live', 'turn_audio'],
        isActive: false,
      });
      await runtime.endpointConfigStore.saveEndpoint(geminiVoiceEp);
      await runtime.secretStore.setApiKey(geminiVoiceEp.id, 'AIzaVoiceOnlyKey');
      await runtime.endpointConfigStore.setActiveVoiceEndpoint(geminiVoiceEp.id);

      const resolver = createDefaultVoiceProviderResolver({
        platform: 'web',
        endpointConfigStore: runtime.endpointConfigStore,
        secretStore: runtime.secretStore,
        offlineCoach: new LocalOfflineCoach(),
        audioBridge: null,
      });
      const resolved = await resolver({
        requestedTransport: 'gemini_live',
        activeEndpoint: deepseekEp,
        apiKey: 'sk-deepseek-secret-never-send-to-google',
      });
      expect(resolved.provider.transport).toBe('gemini_live');
      expect(resolved.endpointId).toBe(geminiVoiceEp.id);
    } finally {
      (globalThis as Record<string, unknown>).WebSocket = originalWs;
      fetchSpy.mockRestore();
      await runtime.dispose();
    }

    // 5) 原生平台自动装配 NativeAudioBridge
    const nativeRuntime = await createPrivacyRuntime({ platform: 'ios' });
    try {
      expect(nativeRuntime.audioBridge).toBeInstanceOf(NativeAudioBridge);
    } finally {
      await nativeRuntime.dispose();
    }
  });

  it('2. DeviceSpeech 离线会话（即便配置了在线文字端点）全程 0 次外部 LLM/fetch 请求；仅显式授权可在线复盘；在线会话锁定 endpointId 不受全局切换影响', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const llmCalls: Array<{ endpointId: string; apiKey: string | null }> = [];

    const runtime = await createPrivacyRuntime({
      platform: 'web',
      createLLMProvider: (config, apiKey) => ({
        id: config.id,
        chat: async () => 'ok',
        generateStructured: async (_messages, schema) => {
          llmCalls.push({ endpointId: config.id, apiKey });
          return schema.parse({
            scores: { empathy: 5, relaxation: 4, clarity: 4, boundary: 5 },
            highlights: ['表达真诚自然'],
            rewrites: [],
            recommendedKnowledgeId: 'kb-1',
            recommendedReason: '强化非暴力沟通表达',
          });
        },
        testConnection: async () => ({
          ok: true,
          latencyMs: 12,
          message: 'ok',
        }),
      }),
    });

    try {
      const epA = makeEndpoint({
        id: 'ep-online-a',
        providerId: 'deepseek',
        name: 'DeepSeek 主端点',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        isActive: true,
      });
      const epB = makeEndpoint({
        id: 'ep-online-b',
        providerId: 'qwen',
        name: '通义千问端点',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        model: 'qwen-plus',
        isActive: false,
      });
      await runtime.endpointConfigStore.saveEndpoint(epA);
      await runtime.endpointConfigStore.saveEndpoint(epB);
      await runtime.secretStore.setApiKey(epA.id, 'sk-ep-a');
      await runtime.secretStore.setApiKey(epB.id, 'sk-ep-b');

      // 启动严格离线会话
      const transcripts: Array<{ role: 'user' | 'assistant'; text: string }> =
        [];
      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        transport: 'device_speech',
        loadedKnowledgeIds: ['kb-1'],
        callbacks: {
          onAudioOut: () => {},
          onTranscript: (role, text) => transcripts.push({ role, text }),
          onError: () => {},
        },
      });
      expect(started.session.transport).toBe('device_speech');
      expect(started.session.endpointId).toBeNull();

      await started.handle.sendTextTurn?.(
        '先说出客观事实，再温和表达我的感受和具体请求，联系电话 13800138000'
      );
      await started.handle.close();

      // 结束并复盘离线会话：即便存在在线文字端点 epA，也严禁外发任何 LLM 请求！
      const finished = await runtime.services.voice.finishVoiceSession({
        sessionId: started.session.id,
        durationSec: 95,
        transcript: transcripts,
      });
      expect(llmCalls).toHaveLength(0);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(finished.usedOfflineFallback).toBe(true);
      expect(finished.session.review?.source).toBe('offline_rule');
      expect(finished.session.review?.fallbackReason).toBeTruthy();

      // 获取脱敏在线复盘预览（0 网络请求，且脱敏手机号）
      const preview = await runtime.services.voice.getOnlineReviewPreview(
        started.session.id
      );
      expect(llmCalls).toHaveLength(0);
      expect(preview.isOfflineSession).toBe(true);
      expect(preview.canSendOnline).toBe(true);
      expect(preview.targetEndpoint?.id).toBe(epA.id);
      expect(preview.sanitizedPreview).not.toContain('13800138000');
      expect(preview.sanitizedPreview).toContain('[已脱敏电话]');

      // 仅当用户显式传入 allowOnlineReview: { confirmEndpointId } 时才发起在线 AI 复盘
      const onlineReviewed = await runtime.services.voice.reviewVoiceSession({
        sessionId: started.session.id,
        allowOnlineReview: { confirmEndpointId: epA.id },
      });
      expect(llmCalls).toEqual([{ endpointId: epA.id, apiKey: 'sk-ep-a' }]);
      expect(onlineReviewed.usedOfflineFallback).toBe(false);
      expect(onlineReviewed.session.review?.source).toBe('ai');
      expect(onlineReviewed.session.review?.fallbackReason).toBeNull();

      // 会话中途切换全局端点不得改变已启动在线会话的目的地
      llmCalls.length = 0;
      const lockedRuntime = await createPrivacyRuntime({
        platform: 'web',
        createLLMProvider: (config, apiKey) => ({
          id: config.id,
          chat: async () => 'ok',
          generateStructured: async (_messages, schema) => {
            llmCalls.push({ endpointId: config.id, apiKey });
            return schema.parse({
              scores: { empathy: 4, relaxation: 4, clarity: 5, boundary: 4 },
              highlights: ['锁定端点复盘成功'],
              rewrites: [],
              recommendedKnowledgeId: 'kb-1',
              recommendedReason: '巩固非暴力沟通',
            });
          },
          testConnection: async () => ({
            ok: true,
            latencyMs: 5,
            message: 'ok',
          }),
        }),
        resolveVoiceProvider: () => ({
          provider: {
            transport: 'gemini_live',
            connect: async () => ({
              transport: 'gemini_live',
              sendAudioChunk: () => {},
              sendToolResponse: () => {},
              interrupt: () => {},
              close: async () => {},
            }),
          },
          endpointId: epA.id,
        }),
      });
      try {
        await lockedRuntime.endpointConfigStore.saveEndpoint(epA);
        await lockedRuntime.endpointConfigStore.saveEndpoint(epB);
        await lockedRuntime.secretStore.setApiKey(epA.id, 'sk-ep-a');
        await lockedRuntime.secretStore.setApiKey(epB.id, 'sk-ep-b');

        const onlineSession =
          await lockedRuntime.services.voice.startVoiceCoachSession({
            voiceMode: 'free_talk',
            callbacks: {
              onAudioOut: () => {},
              onTranscript: () => {},
              onError: () => {},
            },
          });
        expect(onlineSession.session.endpointId).toBe(epA.id);

        // 会话中途将全局激活端点切换为 epB
        await lockedRuntime.endpointConfigStore.setActiveEndpoint(epB.id);

        const reviewedLocked =
          await lockedRuntime.services.voice.finishVoiceSession({
            sessionId: onlineSession.session.id,
            durationSec: 60,
            transcript: [
              { role: 'user', text: '这周确实辛苦了，等你忙完我们再看时间。' },
            ],
          });

        expect(llmCalls).toEqual([{ endpointId: epA.id, apiKey: 'sk-ep-a' }]);
        expect(reviewedLocked.session.review?.source).toBe('ai');
      } finally {
        await lockedRuntime.dispose();
      }

      // 在线 AI 复盘失败回退本地规则时，显式写入 source='offline_rule' 与真实 fallbackReason，绝不伪装为 AI
      const failingRuntime = await createPrivacyRuntime({
        platform: 'web',
        createLLMProvider: (config) => ({
          id: config.id,
          chat: async () => {
            throw new Error('503 Service Unavailable');
          },
          generateStructured: async () => {
            throw new Error('上游模型连接超时 504');
          },
          testConnection: async () => ({
            ok: false,
            latencyMs: 10,
            message: 'fail',
          }),
        }),
        resolveVoiceProvider: () => ({
          provider: {
            transport: 'gemini_live',
            connect: async () => ({
              transport: 'gemini_live',
              sendAudioChunk: () => {},
              sendToolResponse: () => {},
              interrupt: () => {},
              close: async () => {},
            }),
          },
          endpointId: epA.id,
        }),
      });
      try {
        await failingRuntime.endpointConfigStore.saveEndpoint(epA);
        await failingRuntime.secretStore.setApiKey(epA.id, 'sk-ep-a');
        const onlineFailSession =
          await failingRuntime.services.voice.startVoiceCoachSession({
            voiceMode: 'free_talk',
            callbacks: {
              onAudioOut: () => {},
              onTranscript: () => {},
              onError: () => {},
            },
          });
        const fallbackReviewed =
          await failingRuntime.services.voice.finishVoiceSession({
            sessionId: onlineFailSession.session.id,
            durationSec: 60,
            transcript: [{ role: 'user', text: '我尽量先说事实再说感受。' }],
          });
        expect(fallbackReviewed.usedOfflineFallback).toBe(true);
        expect(fallbackReviewed.session.review?.source).toBe('offline_rule');
        expect(fallbackReviewed.session.review?.fallbackReason).toContain(
          '上游模型连接超时 504'
        );
      } finally {
        await failingRuntime.dispose();
      }
    } finally {
      fetchSpy.mockRestore();
      await runtime.dispose();
    }
  });

  it('3. TurnAudio 连续 3 个音频块仅在 commitUtterance 时发 1 次请求且保留用户转写', async () => {
    const fetchMock: typeof fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '【用户转写】这周末我安排满了，确实抽不出时间帮你排版\n【教练回复】拒绝得非常清晰温和，没有多余内疚感。',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const runtime = await createPrivacyRuntime({
      platform: 'ios',
      resolveVoiceProvider: () => ({
        provider: new TurnAudioVoiceProvider({
          apiKey: 'AIzaTurnAudioOnly',
          providerId: 'gemini-live',
          fetchImpl: fetchMock,
          tts: { speak: () => {}, stop: () => {} },
        }),
        endpointId: 'ep-gemini-voice',
      }),
    });

    try {
      const transcripts: Array<{ role: 'user' | 'assistant'; text: string }> =
        [];
      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'free_talk',
        transport: 'turn_audio',
        callbacks: {
          onAudioOut: () => {},
          onTranscript: (role, text) => transcripts.push({ role, text }),
          onError: (err) => {
            throw new Error(err.message);
          },
        },
      });

      started.handle.sendAudioChunk(pcm16ToBase64(new Int16Array([10, 20, 30])));
      started.handle.sendAudioChunk(pcm16ToBase64(new Int16Array([40, 50, 60])));
      started.handle.sendAudioChunk(pcm16ToBase64(new Int16Array([70, 80, 90])));

      expect(fetchMock).toHaveBeenCalledTimes(0);

      await started.handle.commitUtterance?.();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(transcripts).toEqual([
        {
          role: 'user',
          text: '这周末我安排满了，确实抽不出时间帮你排版',
        },
        {
          role: 'assistant',
          text: '拒绝得非常清晰温和，没有多余内疚感。',
        },
      ]);

      await started.handle.close();
    } finally {
      await runtime.dispose();
    }
  });

  it('4. DeviceSpeech 围绕《清晨喝茶》文档回复、支持切篇、空输入不代填、无发言与 Demo 会话 0 XP 且无虚假评分、>20 张卡按相关度推荐', async () => {
    const runtime = await createPrivacyRuntime({ platform: 'web' });
    try {
      // 写入额外 9 张卡（总计 21 张），将《清晨喝茶》放在第 21 张以验证不被 slice(0, 16) 截断
      for (let i = 1; i <= 8; i += 1) {
        await runtime.repository.knowledgeRepo.upsertItem(
          makeKnowledgeCard({
            id: `kb-filler-${i}`,
            title: `填充卡片 ${i}`,
            summary: `占位摘要 ${i}`,
          })
        );
      }

      const teaCard = makeKnowledgeCard({
        id: 'kb-user-morning-tea',
        title: '清晨喝茶',
        dimension: 'sunshine',
        summary: '每天清晨留出十分钟静心喝一杯热茶，建立平稳松弛的一天起点。',
        coreMechanism: '清晨温热茶香通过感官锚定降低皮质醇唤醒焦虑。',
        commonPitfall: '一睁眼就刷手机消息导致注意力被碎片化牵引。',
        mantra: '先喝一口热茶，再开启今天的节奏。',
        exampleDialogue: '“每天早上我会先泡一杯热茶，喝完十分钟再回消息。”',
      });
      await runtime.repository.knowledgeRepo.upsertItem(teaCard);

      const transcripts: Array<{ role: 'user' | 'assistant'; text: string }> =
        [];
      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        transport: 'device_speech',
        loadedKnowledgeIds: [teaCard.id],
        callbacks: {
          onAudioOut: () => {},
          onTranscript: (role, text) => transcripts.push({ role, text }),
          onError: () => {},
        },
      });

      // 空输入绝不代填假发言
      await started.handle.sendTextTurn?.('   ');
      expect(transcripts).toHaveLength(0);

      // 真实发言必须围绕《清晨喝茶》回应，严禁出现慢热破冰固定台词
      await started.handle.sendTextTurn?.(
        '我习惯每天早上先泡一杯热茶，静静喝完十分钟再处理手机消息'
      );
      expect(transcripts).toHaveLength(2);
      expect(transcripts[0]?.role).toBe('user');
      expect(transcripts[1]?.text).toContain('清晨喝茶');
      expect(transcripts[1]?.text).not.toContain('慢热');
      expect(transcripts[1]?.text).not.toContain('聚会');

      // 切换文档后，session.loadedKnowledgeIds 与模型上下文同步更新
      const switched = await runtime.services.voice.switchSessionDocument(
        started.session.id,
        'kb-1'
      );
      expect(switched.contextUpdated).toBe(true);
      expect(switched.needsReconnect).toBe(false);
      expect(switched.session.loadedKnowledgeIds).toEqual(['kb-1']);

      await started.handle.sendTextTurn?.('先观察事实再说感受');
      expect(transcripts.at(-1)?.text).toContain('非暴力沟通');

      // 结束并复盘：应按相关度检索推荐第 21 张卡《清晨喝茶》（而不是截断前 16 张）
      const finishedReal = await runtime.services.voice.finishVoiceSession({
        sessionId: started.session.id,
        durationSec: 120,
        transcript: [
          {
            role: 'user',
            text: '清晨喝茶让我每天先喝一口热茶，减少一睁眼刷手机的焦虑。',
          },
          {
            role: 'assistant',
            text: '围绕《清晨喝茶》的实践非常具体！',
          },
        ],
      });
      expect(finishedReal.session.review?.recommendedKnowledgeId).toBe(
        teaCard.id
      );
      expect(finishedReal.reward.awarded).toBe(true);
      expect(finishedReal.reward.totalXp).toBeGreaterThan(0);

      // 无发言会话：0 XP、prosody === null、review === null
      const silentSession =
        await runtime.services.voice.startVoiceCoachSession({
          voiceMode: 'free_talk',
          transport: 'device_speech',
          callbacks: {
            onAudioOut: () => {},
            onTranscript: () => {},
            onError: () => {},
          },
        });
      const finishedSilent = await runtime.services.voice.finishVoiceSession({
        sessionId: silentSession.session.id,
        durationSec: 45,
        transcript: [{ role: 'assistant', text: '随时可以开口说说今天想练什么' }],
      });
      expect(finishedSilent.reward.awarded).toBe(false);
      expect(finishedSilent.reward.totalXp).toBe(0);
      expect(finishedSilent.session.prosody).toBeNull();
      expect(finishedSilent.session.review).toBeNull();

      // Demo 会话：即便有用户发言，严禁发 XP、不生成虚假评分且不计入趋势
      const demoSession = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'free_talk',
        transport: 'device_speech',
        isDemo: true,
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });
      expect(demoSession.session.isDemo).toBe(true);
      const finishedDemo = await runtime.services.voice.finishVoiceSession({
        sessionId: demoSession.session.id,
        durationSec: 180,
        transcript: [
          { role: 'user', text: '这是一条演示体验的示例发言' },
          { role: 'assistant', text: '演示回应' },
        ],
      });
      expect(finishedDemo.reward.awarded).toBe(false);
      expect(finishedDemo.reward.totalXp).toBe(0);
      expect(finishedDemo.session.prosody).toBeNull();
      expect(finishedDemo.session.review).toBeNull();

      const trend = await runtime.services.voice.getSpeakingTrend('2026-12-15');
      // 仅统计非 Demo 且包含真实用户发言的正式会话（started），剔除 0 发言空会话（silentSession）与 demoSession
      expect(trend.sessionCount).toBe(1);
      expect(trend.totalMinutes).toBe(2);
    } finally {
      await runtime.dispose();
    }
  });

  it('5. 语音工具默认过滤 userNote，update_mastery 拒绝越界卡片、已结束会话与演示会话', async () => {
    const runtime = await createPrivacyRuntime({ platform: 'web' });
    try {
      const kb1 = await runtime.repository.knowledgeRepo.getItem('kb-1');
      expect(kb1).not.toBeNull();
      const privateNote = '私密个人批注：上周和小明吵架时我太急躁了';
      await runtime.repository.knowledgeRepo.upsertItem({
        ...kb1!,
        userNote: privateNote,
      });

      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        transport: 'device_speech',
        loadedKnowledgeIds: ['kb-1'],
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });

      // 1) 默认 allowUserNoteInVoiceTools 未开启（false），search_knowledge_base 严禁包含 userNote
      const searchDefault = await runtime.services.voice.executeVoiceToolCall(
        {
          id: 'tc-search-1',
          name: 'search_knowledge_base',
          args: { query: '非暴力沟通', limit: 3 },
        },
        { sessionId: started.session.id }
      );
      expect(searchDefault.ok).toBe(true);
      expect(JSON.stringify(searchDefault.response)).not.toContain(privateNote);
      const defaultItems = searchDefault.response.items as Array<
        Record<string, unknown>
      >;
      expect(defaultItems.length).toBeGreaterThan(0);
      for (const item of defaultItems) {
        expect('userNote' in item).toBe(false);
      }

      // 2) 显式开启 allowUserNoteInVoiceTools: true 后才允许透传 userNote
      await runtime.endpointConfigStore.saveVoicePreferences({
        channel: 'auto',
        allowUserNoteInVoiceTools: true,
      });
      const searchAllowed = await runtime.services.voice.executeVoiceToolCall(
        {
          id: 'tc-search-2',
          name: 'search_knowledge_base',
          args: { query: '非暴力沟通', limit: 3 },
        },
        { sessionId: started.session.id }
      );
      expect(searchAllowed.ok).toBe(true);
      expect(JSON.stringify(searchAllowed.response)).toContain(privateNote);

      // 3) 尚未产生真实用户发言前，update_mastery 必须被拒绝
      const beforeSpeech = await runtime.services.voice.executeVoiceToolCall(
        {
          id: 'tc-mastery-no-speech',
          name: 'update_mastery',
          args: { knowledge_id: 'kb-1', mastery: 'mastered' },
        },
        { sessionId: started.session.id }
      );
      expect(beforeSpeech.ok).toBe(false);
      expect(beforeSpeech.response.code).toBe('USER_UTTERANCE_REQUIRED');

      // 用户真实开口后，会话范围内的 kb-1 允许更新，越界卡片仍被拒绝
      await started.handle.sendTextTurn?.('我理解了，先客观陈述事实再温和表达感受。');

      // 3b) update_mastery 拒绝会话范围外卡片（例如 kb-12 未载入也未被检索）
      const kb12Before = await runtime.repository.knowledgeRepo.getItem('kb-12');
      const outOfScope = await runtime.services.voice.executeVoiceToolCall(
        {
          id: 'tc-mastery-oob',
          name: 'update_mastery',
          args: { knowledge_id: 'kb-12', mastery: 'mastered' },
        },
        { sessionId: started.session.id }
      );
      expect(outOfScope.ok).toBe(false);
      expect(outOfScope.response.code).toBe('KNOWLEDGE_OUT_OF_SESSION_SCOPE');
      const kb12After = await runtime.repository.knowledgeRepo.getItem('kb-12');
      expect(kb12After?.mastery).toBe(kb12Before?.mastery);

      // 4) 会话范围内的 kb-1 允许更新掌握度
      const inScope = await runtime.services.voice.executeVoiceToolCall(
        {
          id: 'tc-mastery-ok',
          name: 'update_mastery',
          args: { knowledge_id: 'kb-1', mastery: 'mastered' },
        },
        { sessionId: started.session.id }
      );
      expect(inScope.ok).toBe(true);
      expect(inScope.updatedItem?.mastery).toBe('mastered');

      // 5) 结束会话后，update_mastery 必须被拒绝
      await runtime.services.voice.finishVoiceSession({
        sessionId: started.session.id,
        durationSec: 60,
        transcript: [{ role: 'user', text: '我明白了先说事实再说感受。' }],
      });
      const afterFinish = await runtime.services.voice.executeVoiceToolCall(
        {
          id: 'tc-mastery-closed',
          name: 'update_mastery',
          args: { knowledge_id: 'kb-1', mastery: 'learning' },
        },
        { sessionId: started.session.id }
      );
      expect(afterFinish.ok).toBe(false);
      expect(afterFinish.response.code).toBe('SESSION_NOT_ACTIVE');

      // 6) 演示会话拒绝 update_mastery
      const demo = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        transport: 'device_speech',
        loadedKnowledgeIds: ['kb-2'],
        isDemo: true,
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });
      const demoUpdate = await runtime.services.voice.executeVoiceToolCall(
        {
          id: 'tc-mastery-demo',
          name: 'update_mastery',
          args: { knowledge_id: 'kb-2', mastery: 'mastered' },
        },
        { sessionId: demo.session.id }
      );
      expect(demoUpdate.ok).toBe(false);
      expect(demoUpdate.response.code).toBe('DEMO_SESSION_READONLY');
    } finally {
      await runtime.dispose();
    }
  });

  it('6. [v2.2] 关闭批注开关时建连/切文档/搜索三条路径 0 出现 userNote；localOnly 卡片在在线语音中 0 外发', async () => {
    const capturedConnectInstructions: string[] = [];
    const capturedContextUpdates: string[] = [];

    const runtime = await createPrivacyRuntime({
      platform: 'web',
      resolveVoiceProvider: () => ({
        provider: {
          transport: 'gemini_live',
          connect: async (cfg) => {
            capturedConnectInstructions.push(cfg.systemInstruction);
            return {
              transport: 'gemini_live',
              sendAudioChunk: () => {},
              sendToolResponse: () => {},
              updateContext: (inst) => {
                capturedContextUpdates.push(inst);
              },
              interrupt: () => {},
              close: async () => {},
            };
          },
        },
        endpointId: 'ep-gemini-voice',
      }),
    });

    try {
      const secretNote1 = '私密批注-建连绝不外发-Alpha99';
      const secretNote2 = '私密批注-切篇绝不外发-Beta88';

      const kb1 = await runtime.repository.knowledgeRepo.getItem('kb-1');
      const kb2 = await runtime.repository.knowledgeRepo.getItem('kb-2');
      await runtime.repository.knowledgeRepo.upsertItem({
        ...kb1!,
        userNote: secretNote1,
      });
      await runtime.repository.knowledgeRepo.upsertItem({
        ...kb2!,
        userNote: secretNote2,
      });

      const localOnlyCard = makeKnowledgeCard({
        id: 'kb-local-only-diary',
        title: '仅限本机私密情绪日记',
        summary: '绝密本机摘要XYZ',
        coreMechanism: '绝密本机机制XYZ',
        mantra: '绝密本机口诀XYZ',
        userNote: '绝密本机批注XYZ',
        localOnly: true,
      });
      await runtime.repository.knowledgeRepo.upsertItem(localOnlyCard);

      // 默认 allowUserNoteInVoiceTools === false
      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        loadedKnowledgeIds: ['kb-1', localOnlyCard.id],
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });

      // 1) 建连路径：0 出现 userNote，且 localOnly 卡片被完全过滤
      expect(capturedConnectInstructions[0]).toContain('非暴力沟通');
      expect(capturedConnectInstructions[0]).not.toContain(secretNote1);
      expect(capturedConnectInstructions[0]).not.toContain(localOnlyCard.title);
      expect(capturedConnectInstructions[0]).not.toContain(localOnlyCard.summary);
      expect(started.session.loadedKnowledgeIds).toEqual(['kb-1']);

      // 2) 切文档路径：0 出现 userNote
      await runtime.services.voice.switchSessionDocument(
        started.session.id,
        'kb-2'
      );
      expect(capturedContextUpdates).toHaveLength(1);
      expect(capturedContextUpdates[0]).not.toContain(secretNote2);

      // 2b) 在线会话切换至 localOnly 卡片必须被拒绝且 0 调用 updateContext
      await expect(
        runtime.services.voice.switchSessionDocument(
          started.session.id,
          localOnlyCard.id
        )
      ).rejects.toThrow(/仅限本机使用|localOnly/);
      expect(capturedContextUpdates).toHaveLength(1);

      // 3) 搜索工具路径：0 出现 userNote，且 0 返回 localOnly 卡片
      const searchRes = await runtime.services.voice.executeVoiceToolCall(
        {
          id: 'tc-s1',
          name: 'search_knowledge_base',
          args: { query: '仅限本机私密情绪日记 非暴力沟通', limit: 10 },
        },
        { sessionId: started.session.id }
      );
      expect(searchRes.ok).toBe(true);
      const serializedItems = JSON.stringify(searchRes.response.items);
      expect(serializedItems).not.toContain(secretNote1);
      expect(serializedItems).not.toContain(secretNote2);
      expect(serializedItems).not.toContain(localOnlyCard.id);
      expect(serializedItems).not.toContain(localOnlyCard.title);

      // 4) 显式开启 allowUserNoteInVoiceTools=true 后，建连/切篇/搜索均允许非 localOnly 卡的 userNote
      await runtime.endpointConfigStore.saveVoicePreferences({
        channel: 'auto',
        allowUserNoteInVoiceTools: true,
      });
      await runtime.services.voice.switchSessionDocument(
        started.session.id,
        'kb-2'
      );
      expect(capturedContextUpdates[1]).toContain(secretNote2);

      const startedWithNote =
        await runtime.services.voice.startVoiceCoachSession({
          voiceMode: 'doc_quiz',
          loadedKnowledgeIds: ['kb-1'],
          callbacks: {
            onAudioOut: () => {},
            onTranscript: () => {},
            onError: () => {},
          },
        });
      expect(capturedConnectInstructions[1]).toContain(secretNote1);
      await startedWithNote.handle.close();
      await started.handle.close();
    } finally {
      await runtime.dispose();
    }
  });

  it('7. [v2.2] 仅保存 Gemini 文字配置（未绑定语音端点）时 getChannelDiagnostics 与 bootstrap 路由 100% 一致且绝不静默建连', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const wsCtorSpy = vi.fn(() => {
      throw new Error('绝不应静默建立在线 WebSocket 连接');
    });
    const originalWs = (globalThis as Record<string, unknown>).WebSocket;
    (globalThis as Record<string, unknown>).WebSocket = wsCtorSpy;

    const runtime = await createPrivacyRuntime({ platform: 'web' });
    try {
      // 仅保存 Gemini 文字端点，未调用 saveVoiceEndpointConfig / 未绑定 voiceEndpointId
      const savedTextGemini =
        await runtime.services.settings.saveEndpointAndKey({
          providerId: 'gemini',
          name: 'Google Gemini 文字端点',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
          model: 'gemini-2.5-flash',
          requiresApiKey: true,
          isActive: true,
          apiKey: 'AIzaGeminiTextOnlySecretKey',
        });
      expect(savedTextGemini.hasApiKey).toBe(true);

      // 1) auto 模式：诊断提示未配置语音端点 + effectiveTransport === 'device_speech'，bootstrap 同样回落 device_speech
      const diagAuto = await runtime.services.settings.getChannelDiagnostics();
      expect(diagAuto.text.ready).toBe(true);
      expect(diagAuto.voice.status).toBe('unconfigured');
      expect(diagAuto.voice.realtimeReady).toBe(false);
      expect(diagAuto.voice.effectiveTransport).toBe('device_speech');
      expect(diagAuto.voice.routingDecision.effectiveTransport).toBe(
        'device_speech'
      );

      const autoSession = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'free_talk',
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });
      expect(autoSession.handle.transport).toBe('device_speech');
      expect(autoSession.session.transport).toBe('device_speech');
      expect(autoSession.session.endpointId).toBeNull();
      expect(wsCtorSpy).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      await autoSession.handle.close();

      // 2) 显式选择 gemini_live：诊断与建连共同决策 VOICE_ENDPOINT_UNCONFIGURED 并阻止建连
      await runtime.services.settings.saveVoicePreferences({
        channel: 'gemini_live',
        voiceEndpointId: null,
      });
      const diagLive = await runtime.services.settings.getChannelDiagnostics();
      expect(diagLive.voice.status).toBe('unconfigured');
      expect(diagLive.voice.realtimeReady).toBe(false);
      expect(diagLive.voice.blockedCode).toBe('VOICE_ENDPOINT_UNCONFIGURED');

      await expect(
        runtime.services.voice.startVoiceCoachSession({
          voiceMode: 'free_talk',
          transport: 'gemini_live',
          callbacks: {
            onAudioOut: () => {},
            onTranscript: () => {},
            onError: () => {},
          },
        })
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(VoiceEndpointMismatchError);
        expect((err as VoiceEndpointMismatchError).code).toBe(
          'VOICE_ENDPOINT_UNCONFIGURED'
        );
        return true;
      });
      expect(wsCtorSpy).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      (globalThis as Record<string, unknown>).WebSocket = originalWs;
      fetchSpy.mockRestore();
      await runtime.dispose();
    }
  });

  it('8. [v2.2] 在线深度复盘拦截真实 HTTP 请求体：预览与出站载荷 100% 一致，0 原始邮箱/电话/证件号/localOnly，附带目录 1:1 一致', async () => {
    const capturedHttpBodies: string[] = [];
    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      capturedHttpBodies.push(String(init?.body ?? ''));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  scores: { empathy: 4, relaxation: 4, clarity: 5, boundary: 4 },
                  highlights: ['脱敏复盘完成'],
                  rewrites: [],
                  recommendedKnowledgeId: 'kb-1',
                  recommendedReason: '巩固非暴力沟通',
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const runtime = await createPrivacyRuntime({
      platform: 'web',
      createLLMProvider: (config, apiKey) =>
        new OpenAICompatibleProvider({
          id: config.id,
          baseUrl: config.baseUrl,
          model: config.model,
          apiKey,
          requiresApiKey: config.requiresApiKey,
          fetchImpl: mockFetch,
        }),
    });

    try {
      const epText = makeEndpoint({
        id: 'ep-review-http',
        providerId: 'deepseek',
        name: 'DeepSeek 复盘端点',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        isActive: true,
      });
      await runtime.endpointConfigStore.saveEndpoint(epText);
      await runtime.secretStore.setApiKey(epText.id, 'sk-review-secret-key');

      // 创建一张含测试邮箱与手机的普通卡片，验证附带知识目录 title/mantra/summary 与对话同源脱敏（0 原始敏感信息）
      const cardWithPiiInMantra = makeKnowledgeCard({
        id: 'kb-normal-pii-mantra',
        title: '非暴力沟通练习卡 owner@normalcard.cn',
        summary: '练习摘要，联系 13700137000 核对记录',
        mantra: '先说事实再说感受，测试口诀邮箱 mantra-secret@testmail.cn',
        localOnly: false,
      });
      await runtime.repository.knowledgeRepo.upsertItem(cardWithPiiInMantra);

      // 创建一张高相关但标记 localOnly=true 的卡片（未加载进本会话），验证绝不出现在预览或出站 HTTP 请求目录中
      const localCard = makeKnowledgeCard({
        id: 'kb-local-review-secret',
        title: '非暴力沟通私密家庭清单',
        summary: '绝密家庭清单内容不应外发',
        mantra: '绝密家庭口诀',
        localOnly: true,
      });
      await runtime.repository.knowledgeRepo.upsertItem(localCard);

      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'free_talk',
        transport: 'device_speech',
        loadedKnowledgeIds: ['kb-1', cardWithPiiInMantra.id],
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });

      const rawEmail = 'alice.chen@secretmail.cn';
      const rawMobile = '13912345678';
      const rawLandline = '010-88886666';
      const rawIdCard = '11010119900101123X';

      await runtime.services.voice.finishVoiceSession({
        sessionId: started.session.id,
        durationSec: 80,
        transcript: [
          {
            role: 'user',
            text: `关于非暴力沟通，请联系邮箱 ${rawEmail}，手机 ${rawMobile}，座机 ${rawLandline}，证件 ${rawIdCard}。`,
          },
          {
            role: 'assistant',
            text: '明白，我们先练习如何温和陈述事实与感受。',
          },
        ],
      });
      expect(capturedHttpBodies).toHaveLength(0);

      // 1) 获取预览（0 网络请求）
      const preview = await runtime.services.voice.getOnlineReviewPreview(
        started.session.id,
        epText.id
      );
      expect(capturedHttpBodies).toHaveLength(0);
      expect(preview.canSendOnline).toBe(true);
      expect(preview.redactionCount).toBeGreaterThanOrEqual(4);
      expect(preview.redactedPreviewText).toContain('[已脱敏邮箱]');
      expect(preview.redactedPreviewText).toContain('[已脱敏电话]');
      expect(preview.redactedPreviewText).toContain('[已脱敏编号]');
      expect(preview.redactedPreviewText).not.toContain(rawEmail);
      expect(preview.redactedPreviewText).not.toContain(rawMobile);
      expect(preview.redactedPreviewText).not.toContain(rawLandline);
      expect(preview.redactedPreviewText).not.toContain(rawIdCard);
      expect(
        preview.attachedKnowledgeItems.some((k) => k.id === localCard.id)
      ).toBe(false);
      expect(preview.attachedKnowledgeItems.length).toBeGreaterThan(0);
      expect(preview.blockedByLocalOnly).toBe(false);

      // 预览附带知识目录中的 title / mantra / summary 均已脱敏（0 原始邮箱与手机号）
      const previewPiiCard = preview.attachedKnowledgeItems.find(
        (k) => k.id === cardWithPiiInMantra.id
      );
      expect(previewPiiCard).toBeDefined();
      expect(previewPiiCard?.title).not.toContain('owner@normalcard.cn');
      expect(previewPiiCard?.title).toContain('[已脱敏邮箱]');
      expect(previewPiiCard?.mantra).not.toContain('mantra-secret@testmail.cn');
      expect(previewPiiCard?.mantra).toContain('[已脱敏邮箱]');
      expect(previewPiiCard?.summary).not.toContain('13700137000');
      expect(previewPiiCard?.summary).toContain('[已脱敏电话]');

      // 2) 用户确认后发起在线复盘 -> 拦截真实 HTTP body
      const reviewed = await runtime.services.voice.reviewVoiceSession({
        sessionId: started.session.id,
        allowOnlineReview: { confirmEndpointId: epText.id },
      });
      expect(reviewed.session.review?.source).toBe('ai');
      expect(capturedHttpBodies).toHaveLength(1);

      const outboundBody = capturedHttpBodies[0]!;
      // 0 原始隐私信息（含对话与附带知识卡 title/mantra/summary），0 localOnly 卡片
      expect(outboundBody).not.toContain(rawEmail);
      expect(outboundBody).not.toContain(rawMobile);
      expect(outboundBody).not.toContain(rawLandline);
      expect(outboundBody).not.toContain(rawIdCard);
      expect(outboundBody).not.toContain('owner@normalcard.cn');
      expect(outboundBody).not.toContain('mantra-secret@testmail.cn');
      expect(outboundBody).not.toContain('13700137000');
      expect(outboundBody).not.toContain(localCard.id);
      expect(outboundBody).not.toContain(localCard.title);
      expect(outboundBody).toContain(previewPiiCard!.mantra);

      // 出站文本严格包含与预览一致的脱敏文本
      for (const entry of preview.redactedTranscript) {
        expect(outboundBody).toContain(entry.text);
      }
      // 出站附带知识卡目录与预览 attachedKnowledgeItems 严格 1:1 一致
      const parsedBody = JSON.parse(outboundBody) as {
        messages: Array<{ role: string; content: string }>;
      };
      const userPrompt =
        parsedBody.messages.find((m) => m.role === 'user')?.content ?? '';
      const catalogIdsInPrompt = Array.from(
        userPrompt.matchAll(/^- id="([^"]+)" \|/gm)
      ).map((m) => m[1]);
      expect(catalogIdsInPrompt).toEqual(
        preview.attachedKnowledgeItems.map((k) => k.id)
      );
    } finally {
      await runtime.dispose();
    }
  });

  it('9. [v2.2] TurnAudio 缺用户转写或仅占位符时不生成评分与 XP；M4A 原生采集直传 audio/mp4 不包 WAV 头', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      capturedBodies.push(
        JSON.parse(String(init?.body)) as Record<string, unknown>
      );
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '好的，我听到了你的声音，请再具体展开一下。' }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const runtime = await createPrivacyRuntime({
      platform: 'ios',
      resolveVoiceProvider: () => ({
        provider: new TurnAudioVoiceProvider({
          apiKey: 'AIzaTurnNativeKey',
          providerId: 'gemini-live',
          fetchImpl: mockFetch,
          tts: { speak: () => {}, stop: () => {} },
        }),
        endpointId: 'ep-gemini-voice',
      }),
    });

    try {
      const m4aBytes = new Uint8Array([
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20,
      ]);
      const m4aB64 = bytesToBase64(m4aBytes);

      const transcripts: Array<{ role: 'user' | 'assistant'; text: string }> =
        [];
      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'free_talk',
        transport: 'turn_audio',
        callbacks: {
          onAudioOut: () => {},
          onTranscript: (role, text) => transcripts.push({ role, text }),
          onError: (err) => {
            throw new Error(err.message);
          },
        },
      });

      started.handle.sendAudioChunk(m4aB64, 'audio/mp4');
      await started.handle.commitUtterance?.();

      const contents = capturedBodies[0]!.contents as Array<{
        parts: Array<{ inline_data?: { mime_type: string; data: string } }>;
      }>;
      expect(contents[0]!.parts[0]!.inline_data!.mime_type).toBe('audio/mp4');
      const sentBytes = base64ToBytes(contents[0]!.parts[0]!.inline_data!.data);
      expect(String.fromCharCode(...sentBytes.slice(0, 4))).not.toBe('RIFF');
      expect(String.fromCharCode(...sentBytes.slice(4, 8))).toBe('ftyp');

      // 模型未返回用户转写 -> 0 用户转写 -> 复盘严禁出分与发 XP
      expect(transcripts.filter((t) => t.role === 'user')).toHaveLength(0);
      const finished = await runtime.services.voice.reviewVoiceSession({
        sessionId: started.session.id,
        durationSec: 60,
        transcript: transcripts,
      });
      expect(finished.review).toBeNull();
      expect(finished.prosody).toBeNull();
      expect(finished.xpEarned).toBe(0);
      expect(finished.session.review).toBeNull();
      expect(finished.session.prosody).toBeNull();
      expect(finished.reward.awarded).toBe(false);

      // 即便外部直接塞入占位符「（语音发言）」，reviewVoiceSession 也必须过滤并拒绝出分/发 XP
      const finishedPlaceholder =
        await runtime.services.voice.reviewVoiceSession({
          sessionId: started.session.id,
          durationSec: 60,
          transcript: [
            { role: 'user', text: '（语音发言）' },
            { role: 'assistant', text: '收到' },
          ],
        });
      expect(finishedPlaceholder.review).toBeNull();
      expect(finishedPlaceholder.prosody).toBeNull();
      expect(finishedPlaceholder.xpEarned).toBe(0);
      await started.handle.close();
    } finally {
      await runtime.dispose();
    }
  });

  it('10. [v2.2] 语音工具 update_mastery 首句有效发言前被拒，首句有效发言后同会话 4 次调用仅推进 1 次（停在 3 天，绝不推到 30 天）并与文字抽查共用同日防刷锁', async () => {
    let capturedCfg: VoiceConnectConfig | null = null;
    const runtime = await createPrivacyRuntime({
      platform: 'web',
      resolveVoiceProvider: () => ({
        provider: {
          transport: 'gemini_live',
          connect: async (cfg) => {
            capturedCfg = cfg;
            return {
              transport: 'gemini_live',
              sendAudioChunk: () => {},
              sendToolResponse: () => {},
              interrupt: () => {},
              close: async () => {},
            };
          },
        },
        endpointId: 'ep-gemini-voice',
      }),
    });

    try {
      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        loadedKnowledgeIds: ['kb-1'],
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });

      // 1) 未产生真实用户发言前被拒
      const beforeRealSpeech = await runtime.services.voice.executeVoiceToolCall(
        {
          id: 'tc-um-0',
          name: 'update_mastery',
          args: { knowledge_id: 'kb-1', mastery: 'mastered' },
        },
        { sessionId: started.session.id, todayDate: '2026-12-15' }
      );
      expect(beforeRealSpeech.ok).toBe(false);
      expect(beforeRealSpeech.response.code).toBe('USER_UTTERANCE_REQUIRED');

      // 1b) 仅回调占位符「（语音发言）」仍被拒
      capturedCfg!.onTranscript('user', '（语音发言）');
      const afterPlaceholder = await runtime.services.voice.executeVoiceToolCall(
        {
          id: 'tc-um-0b',
          name: 'update_mastery',
          args: { knowledge_id: 'kb-1', mastery: 'mastered' },
        },
        { sessionId: started.session.id, todayDate: '2026-12-15' }
      );
      expect(afterPlaceholder.ok).toBe(false);
      expect(afterPlaceholder.response.code).toBe('USER_UTTERANCE_REQUIRED');

      // 2) 产生首句真实有效发言后，连续 4 次调用 update_mastery 同卡
      capturedCfg!.onTranscript(
        'user',
        '先说出客观事实，再温和表达我的感受和具体请求。'
      );

      const call1 = await runtime.services.voice.executeVoiceToolCall(
        {
          id: 'tc-um-1',
          name: 'update_mastery',
          args: { knowledge_id: 'kb-1', mastery: 'mastered' },
        },
        { sessionId: started.session.id, todayDate: '2026-12-15' }
      );
      expect(call1.ok).toBe(true);
      expect(call1.response.alreadyAdvancedToday).toBe(false);
      expect(call1.updatedItem?.mastery).toBe('mastered');
      expect(call1.updatedItem?.reviewCount).toBe(1);
      expect(call1.updatedItem?.nextReviewAt).toBe('2026-12-18'); // +3 天
      expect(call1.updatedItem?.lastReviewedDate).toBe('2026-12-15');

      for (let i = 2; i <= 4; i += 1) {
        const repeatCall = await runtime.services.voice.executeVoiceToolCall(
          {
            id: `tc-um-${i}`,
            name: 'update_mastery',
            args: { knowledge_id: 'kb-1', mastery: 'mastered' },
          },
          { sessionId: started.session.id, todayDate: '2026-12-15' }
        );
        expect(repeatCall.ok).toBe(true);
        expect(repeatCall.response.alreadyAdvancedToday).toBe(true);
        expect(repeatCall.response.mastery).toBe('mastered');
        expect(repeatCall.response.nextReviewAt).toBe('2026-12-18');
      }

      const finalCard = await runtime.repository.knowledgeRepo.getItem('kb-1');
      expect(finalCard?.reviewCount).toBe(1);
      expect(finalCard?.nextReviewAt).toBe('2026-12-18'); // 绝不推到 7/14/30 天！
      expect(finalCard?.lastReviewedDate).toBe('2026-12-15');

      // 3) 同日再走文字抽查，也共享同一 lastReviewedDate 防刷锁
      const textQuizRes = await runtime.services.knowledge.submitKnowledgeQuiz({
        knowledgeId: 'kb-1',
        userAnswer:
          '这周第二次临时改期，我心里有点失落，希望能被尊重时间，下次提前一天告诉我好吗？',
        preferOffline: true,
        todayDate: '2026-12-15',
      });
      expect(textQuizRes.alreadyAdvancedToday).toBe(true);
      expect(textQuizRes.item.reviewCount).toBe(1);
      expect(textQuizRes.item.nextReviewAt).toBe('2026-12-18');

      await started.handle.close();
    } finally {
      await runtime.dispose();
    }
  });

  it('11. [v2.4] localOnly 卡片参与语音抽查（含切篇与检索引用）后，在线深度复盘强制硬拦截 0 HTTP 请求', async () => {
    const capturedHttpBodies: string[] = [];
    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      capturedHttpBodies.push(String(init?.body ?? ''));
      return new Response(JSON.stringify({ choices: [] }), { status: 200 });
    });

    const runtime = await createPrivacyRuntime({
      platform: 'web',
      createLLMProvider: (config, apiKey) =>
        new OpenAICompatibleProvider({
          id: config.id,
          baseUrl: config.baseUrl,
          model: config.model,
          apiKey,
          requiresApiKey: config.requiresApiKey,
          fetchImpl: mockFetch,
        }),
    });

    try {
      const epText = makeEndpoint({
        id: 'ep-localonly-block-http',
        providerId: 'deepseek',
        name: 'DeepSeek 在线端点',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        isActive: true,
      });
      await runtime.endpointConfigStore.saveEndpoint(epText);
      await runtime.secretStore.setApiKey(epText.id, 'sk-block-test-key');

      const secretLocalCard = makeKnowledgeCard({
        id: 'kb-local-only-secret-quiz',
        title: '私密情绪复盘卡',
        summary: '仅限本机查看的私密情感经历摘要',
        mantra: '绝密测试口诀-ALPHA-LOCAL-999',
        localOnly: true,
      });
      await runtime.repository.knowledgeRepo.upsertItem(secretLocalCard);

      // 场景 A：device_speech 语音抽查加载 localOnly 卡片，离线助手将口诀写入历史转写
      const transcripts: Array<{ role: 'user' | 'assistant'; text: string }> =
        [];
      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        transport: 'device_speech',
        loadedKnowledgeIds: [secretLocalCard.id],
        callbacks: {
          onAudioOut: () => {},
          onTranscript: (role, text) => transcripts.push({ role, text }),
          onError: () => {},
        },
      });

      await started.handle.sendTextTurn?.(
        '我刚复盘了一下昨晚的情绪波动，想练习更平和地表达感受。'
      );
      expect(transcripts.some((t) => t.text.includes('绝密测试口诀-ALPHA-LOCAL-999'))).toBe(
        true
      );

      // 即使中途切篇到普通卡片 kb-1，曾经接触过 localOnly 卡片的会话仍必须被隐私锁死！
      await runtime.services.voice.switchSessionDocument(
        started.session.id,
        'kb-1'
      );
      await started.handle.close();

      await runtime.services.voice.finishVoiceSession({
        sessionId: started.session.id,
        durationSec: 65,
        transcript: transcripts,
      });
      expect(capturedHttpBodies).toHaveLength(0);

      // 1) 预览必须明确标记 blockedByLocalOnly: true 且禁止外发
      const preview = await runtime.services.voice.getOnlineReviewPreview(
        started.session.id,
        epText.id
      );
      expect(preview.blockedByLocalOnly).toBe(true);
      expect(preview.canSendOnline).toBe(false);
      expect(preview.blockReason).toBe(
        '本次会话引用了「仅本机使用」的知识卡片，为防止隐私内容经由历史对话外发，已锁定仅保留本机离线复盘。'
      );

      // 2) 即便强制传入 allowOnlineReview: { confirmEndpointId } 调用 reviewVoiceSession，也必须硬拦截（0 外部 HTTP 请求）
      const reviewed = await runtime.services.voice.reviewVoiceSession({
        sessionId: started.session.id,
        allowOnlineReview: { confirmEndpointId: epText.id },
      });
      expect(capturedHttpBodies).toHaveLength(0);
      expect(mockFetch).not.toHaveBeenCalled();
      expect(reviewed.usedOfflineFallback).toBe(true);
      expect(reviewed.session.review?.source).toBe('offline_rule');
      expect(reviewed.fallbackReason).toContain('仅本机使用');

      // 3) 通过 finishVoiceSession 强制传 allowOnlineReview 同样 0 HTTP 请求
      const finishedOnlineAttempt =
        await runtime.services.voice.finishVoiceSession({
          sessionId: started.session.id,
          durationSec: 65,
          transcript: transcripts,
          allowOnlineReview: { confirmEndpointId: epText.id },
        });
      expect(capturedHttpBodies).toHaveLength(0);
      expect(finishedOnlineAttempt.usedOfflineFallback).toBe(true);
      expect(finishedOnlineAttempt.session.review?.source).toBe('offline_rule');
    } finally {
      await runtime.dispose();
    }
  });

  it('12. [v2.5] 修改 localOnly / 关闭批注权限 / 更新或删除语音端点时，立刻终止进行中在线语音会话；TurnAudio close 后拒绝继续发送且 updateContext 清空旧历史', async () => {
    const closeSpies: Array<ReturnType<typeof vi.fn>> = [];
    const bridgeCloseSpy = vi.fn(async () => {});
    const fetchBodies: Array<Record<string, unknown>> = [];

    const mockTurnFetch: typeof fetch = vi.fn(async (_url, init) => {
      fetchBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '好的，我们继续练习。' }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v25_invalidate_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      indexedDB: new IDBFactory(),
    });
    const secretStore = new MemorySecretStore();
    const endpointConfigStore = new LocalEndpointConfigStore({
      storage: createMemoryKeyValueStorage(),
    });

    const runtime = createAppRuntime({
      platform: 'web',
      repository,
      secretStore,
      endpointConfigStore,
      audioBridge: {
        startCapture: vi.fn(async () => {}),
        stopCapture: vi.fn(async () => {}),
        setMuted: vi.fn(),
        playAudioChunk: vi.fn(),
        interruptPlayback: vi.fn(),
        close: bridgeCloseSpy,
      },
      resolveVoiceProvider: () => ({
        provider: {
          transport: 'gemini_live',
          connect: async () => {
            const closeSpy = vi.fn(async () => {});
            closeSpies.push(closeSpy);
            return {
              transport: 'gemini_live',
              sendAudioChunk: () => {},
              sendToolResponse: () => {},
              interrupt: () => {},
              close: closeSpy,
            };
          },
        },
        endpointId: 'ep-v25-voice',
      }),
      clock: createFixedClock(),
    });

    await runtime.initialize();
    await seedSampleKnowledgeItems(repository);
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    try {
      await useAppStore.getState().refreshAll();

      // 准备独立语音端点 + 开启批注权限
      const savedVoiceEp = await useAppStore.getState().saveVoiceEndpoint({
        providerId: 'gemini-live',
        name: 'Gemini Live 语音端点',
        baseUrl: 'https://generativelanguage.googleapis.com',
        wsBaseUrl:
          'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
        model: 'gemini-live-2.5-flash',
        apiKey: 'AIzaV25VoiceKey1',
      });
      await useAppStore.getState().saveVoicePreferences({
        channel: 'gemini_live',
        voiceEndpointId: savedVoiceEp.config.id,
        allowUserNoteInVoiceTools: true,
      });

      // (1) 在线会话加载 kb-1 -> 将 kb-1 设为 localOnly=true -> 立刻终止旧在线会话并关闭句柄
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'doc_quiz',
        loadedKnowledgeIds: ['kb-1'],
        transport: 'gemini_live',
        enableMicrophone: true,
      });
      expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();
      expect(useAppStore.getState().voiceMicActive).toBe(true);

      await useAppStore.getState().setKnowledgeLocalOnly('kb-1', true);
      expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
      expect(useAppStore.getState().voiceMicActive).toBe(false);
      expect(useAppStore.getState().voiceErrorMessage).toContain('仅本机使用');
      expect(closeSpies[0]).toHaveBeenCalledTimes(1);
      expect(bridgeCloseSpy).toHaveBeenCalled();

      // 恢复 kb-1 为非 localOnly 以便后续验证
      await useAppStore.getState().setKnowledgeLocalOnly('kb-1', false);

      // (2) 关闭 allowUserNoteInVoiceTools -> 立刻终止进行中在线会话
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'kb_rag',
        loadedKnowledgeIds: ['kb-1'],
        transport: 'gemini_live',
        enableMicrophone: true,
      });
      expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();

      await useAppStore.getState().saveVoicePreferences({
        allowUserNoteInVoiceTools: false,
      });
      expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
      expect(closeSpies[1]).toHaveBeenCalledTimes(1);

      // (3) 更新语音端点地址/轮换密钥（saveVoiceEndpoint）-> 立刻终止旧在线会话
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
        enableMicrophone: true,
      });
      expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();

      const updatedEp = await useAppStore.getState().saveVoiceEndpoint({
        id: savedVoiceEp.config.id,
        providerId: 'gemini-live',
        name: 'Gemini Live 新端点',
        baseUrl: 'https://relay.example.com',
        wsBaseUrl: 'wss://relay.example.com/ws/live',
        model: 'gemini-live-2.5-flash',
        apiKey: 'AIzaV25VoiceKeyRotated',
      });
      expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
      expect(closeSpies[2]).toHaveBeenCalledTimes(1);

      // (4) 删除独立语音端点（deleteVoiceEndpoint）-> 立刻终止旧在线会话
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
        enableMicrophone: true,
      });
      expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();

      await useAppStore.getState().deleteVoiceEndpoint(updatedEp.config.id);
      expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
      expect(closeSpies[3]).toHaveBeenCalledTimes(1);

      // (5) TurnAudioVoiceProvider：updateContext 同步清理旧历史，close() 后拒绝 sendTextTurn 与 commitUtterance 且 0 fetch
      const turnProvider = new TurnAudioVoiceProvider({
        apiKey: 'AIzaV25TurnKey',
        providerId: 'gemini-live',
        fetchImpl: mockTurnFetch,
        tts: { speak: () => {}, stop: () => {} },
      });
      const turnHandle = await turnProvider.connect({
        systemInstruction: '旧上下文包含旧卡片A',
        tools: [],
        onAudioOut: () => {},
        onTranscript: () => {},
        onToolCall: () => {},
        onError: () => {},
      });

      await turnHandle.sendTextTurn?.('旧对话第一句：提及旧批注内容');
      expect(fetchBodies).toHaveLength(1);
      expect(JSON.stringify(fetchBodies[0])).toContain('旧上下文包含旧卡片A');
      expect(JSON.stringify(fetchBodies[0])).toContain('旧对话第一句');

      // updateContext 切换上下文并清空旧历史
      turnHandle.updateContext?.('新上下文仅包含公开卡片B');
      await turnHandle.sendTextTurn?.('新对话第一句');
      expect(fetchBodies).toHaveLength(2);
      expect(JSON.stringify(fetchBodies[1])).toContain('新上下文仅包含公开卡片B');
      expect(JSON.stringify(fetchBodies[1])).not.toContain('旧上下文包含旧卡片A');
      expect(JSON.stringify(fetchBodies[1])).not.toContain('旧对话第一句');
      expect(JSON.stringify(fetchBodies[1])).toContain('新对话第一句');

      // close() 后彻底置 closed = true，拒绝任何后续 sendTextTurn / commitUtterance（0 新 fetch）
      await turnHandle.close();
      turnHandle.sendAudioChunk(pcm16ToBase64(new Int16Array([10, 20, 30])), 'audio/pcm');
      await expect(turnHandle.sendTextTurn?.('关闭后严禁发送')).rejects.toThrow(
        /已关闭/
      );
      await expect(turnHandle.commitUtterance?.()).rejects.toThrow(/已关闭/);
      expect(fetchBodies).toHaveLength(2);
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('13. [v2.6] 恢复含 localOnly 卡片的备份前立刻断开旧语音与陪练会话并清空状态（0 泄漏、旧句柄拒绝继续发送、非法备份不破坏现会话）', async () => {
    const fetchBodies: Array<Record<string, unknown>> = [];
    const bridgeCloseSpy = vi.fn(async () => {});

    const mockTurnFetch: typeof fetch = vi.fn(async (_url, init) => {
      fetchBodies.push(
        JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      );
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '收到你的发言，我们继续练习。' }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v26_backup_restore_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      indexedDB: new IDBFactory(),
    });
    const runtime = createAppRuntime({
      requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
      platform: 'web',
      repository,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      audioBridge: {
        startCapture: vi.fn(async () => {}),
        stopCapture: vi.fn(async () => {}),
        setMuted: vi.fn(),
        playAudioChunk: vi.fn(),
        interruptPlayback: vi.fn(),
        close: bridgeCloseSpy,
      },
      resolveVoiceProvider: () => ({
        provider: new TurnAudioVoiceProvider({
          apiKey: 'AIzaV26BackupKey',
          providerId: 'gemini-live',
          fetchImpl: mockTurnFetch,
          tts: { speak: () => {}, stop: () => {} },
        }),
        endpointId: 'ep-v26-backup-voice',
      }),
      clock: createFixedClock(),
    });

    await runtime.initialize();
    await seedSampleKnowledgeItems(repository);
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    try {
      await useAppStore.getState().refreshAll();
      const kb1 = await runtime.repository.knowledgeRepo.getItem('kb-1');
      expect(kb1).not.toBeNull();

      // 1) 导出一份备份并把 kb-1 改为 localOnly: true
      const exported = await useAppStore.getState().exportBackup();
      const restoredSnapshot = structuredClone(exported.snapshot);
      restoredSnapshot.tables.knowledge_items =
        restoredSnapshot.tables.knowledge_items.map((item) =>
          item.id === 'kb-1' ? { ...item, localOnly: true } : item
        );

      // 2) 在恢复前启动在线 TurnAudio 文档抽查会话 + 文字对练会话，并发出一轮含原卡内容的发言
      await useAppStore.getState().startRoleplay('preset-icebreak', true);
      expect(useAppStore.getState().activeRoleplaySession).not.toBeNull();

      await useAppStore.getState().startVoiceSession({
        voiceMode: 'doc_quiz',
        loadedKnowledgeIds: ['kb-1'],
        transport: 'turn_audio',
      });
      await useAppStore
        .getState()
        .sendVoiceText('旧会话发言：我正在练习非暴力沟通四要素');
      expect(fetchBodies).toHaveLength(1);
      expect(JSON.stringify(fetchBodies[0])).toContain(kb1!.title);
      expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();
      expect(useAppStore.getState().voiceTranscript.length).toBeGreaterThan(0);

      // 3) 畸形/非法备份必须先校验失败，且绝不误断当前活跃语音会话
      const badRes = await useAppStore
        .getState()
        .importBackup('{ "invalid": true }');
      expect(badRes.ok).toBe(false);
      expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();
      expect(useAppStore.getState().activeRoleplaySession).not.toBeNull();

      // 4) 合法备份恢复：必须先断开旧在线语音会话并彻底清空语音与陪练状态，再写入新库
      const okRes = await useAppStore.getState().importBackup(restoredSnapshot);
      expect(okRes.ok).toBe(true);
      expect(bridgeCloseSpy).toHaveBeenCalled();

      const afterRestore = useAppStore.getState();
      expect(afterRestore.activeVoiceSessionId).toBeNull();
      expect(afterRestore.voiceTranscript).toEqual([]);
      expect(afterRestore.lastVoiceReview).toBeNull();
      expect(afterRestore.pendingVoiceClip).toBeNull();
      expect(afterRestore.activeRoleplaySession).toBeNull();
      expect(afterRestore.roleplayMessages).toEqual([]);

      // 5) 恢复后尝试继续发言（不重开会话）：被拦截，0 新增 fetch 请求（绝不沿用旧上下文/旧口诀/旧发言）
      const blockedReply = await useAppStore
        .getState()
        .sendVoiceText('恢复备份后的继续发言');
      expect(blockedReply).toBeNull();
      expect(fetchBodies).toHaveLength(1);

      // 6) 恢复后基于新库重开在线会话加载 kb-1（现已 localOnly: true）：严禁泄漏原卡标题、口诀或旧发言！
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'doc_quiz',
        loadedKnowledgeIds: ['kb-1'],
        transport: 'turn_audio',
      });
      await useAppStore.getState().sendVoiceText('新会话测试发言');
      expect(fetchBodies).toHaveLength(2);
      const secondPayload = JSON.stringify(fetchBodies[1]);
      expect(secondPayload).not.toContain(kb1!.title);
      expect(secondPayload).not.toContain(kb1!.mantra);
      expect(secondPayload).not.toContain('旧会话发言');

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('14. [v2.6] 对话中切换语音模式（doc_quiz ↔ free_talk / kb_rag）同步刷新系统指令、清空旧文历史并更新数据库 voice_mode 与备份导出', async () => {
    const fetchBodies: Array<Record<string, unknown>> = [];
    const mockTurnFetch: typeof fetch = vi.fn(async (_url, init) => {
      fetchBodies.push(
        JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      );
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '好的，我们按当前模式继续对话。' }],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v26_switch_mode_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      indexedDB: new IDBFactory(),
    });
    const runtime = createAppRuntime({
      requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
      platform: 'web',
      repository,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      resolveVoiceProvider: () => ({
        provider: new TurnAudioVoiceProvider({
          apiKey: 'AIzaV26ModeKey',
          providerId: 'gemini-live',
          fetchImpl: mockTurnFetch,
          tts: { speak: () => {}, stop: () => {} },
        }),
        endpointId: 'ep-v26-mode',
      }),
      clock: createFixedClock(),
    });

    await runtime.initialize();
    await seedSampleKnowledgeItems(repository);
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    try {
      await useAppStore.getState().refreshAll();
      const kb1 = await runtime.repository.knowledgeRepo.getItem('kb-1');
      expect(kb1).not.toBeNull();

      // 1) 以 doc_quiz 模式启动并加载 kb-1，发第 1 句
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'doc_quiz',
        loadedKnowledgeIds: ['kb-1'],
        transport: 'turn_audio',
      });
      const sessionId = useAppStore.getState().activeVoiceSessionId!;
      await useAppStore.getState().sendVoiceText('我在抽查第一篇文章的口诀');

      expect(fetchBodies).toHaveLength(1);
      const firstSys = JSON.stringify(fetchBodies[0]?.system_instruction);
      expect(firstSys).toContain('doc_quiz');
      expect(firstSys).toContain(kb1!.title);

      // 2) 对话中切换到「口语对练（free_talk）」：必须同步刷新 system_instruction、清空旧文历史并更新 DB voice_mode
      const switchedToFree = await useAppStore
        .getState()
        .switchVoiceMode('free_talk');
      expect(switchedToFree?.contextUpdated).toBe(true);
      expect(switchedToFree?.session.voiceMode).toBe('free_talk');
      expect(switchedToFree?.session.loadedKnowledgeIds).toEqual([]);
      expect(useAppStore.getState().voiceMode).toBe('free_talk');
      expect(useAppStore.getState().voiceLoadedKnowledgeIds).toEqual([]);

      await useAppStore.getState().sendVoiceText('我们现在随便聊聊周末咖啡馆吧');
      expect(fetchBodies).toHaveLength(2);
      const secondSys = JSON.stringify(fetchBodies[1]?.system_instruction);
      const secondContents = JSON.stringify(fetchBodies[1]?.contents);
      expect(secondSys).toContain('free_talk');
      expect(secondSys).not.toContain('doc_quiz');
      expect(secondSys).not.toContain(kb1!.title);
      expect(secondContents).not.toContain('我在抽查第一篇文章的口诀');

      // 校验数据库与备份导出的 voiceMode 均已同步为 free_talk
      const persistedAfterFree =
        await runtime.repository.voiceRepo.getSession(sessionId);
      expect(persistedAfterFree?.voiceMode).toBe('free_talk');
      expect(persistedAfterFree?.loadedKnowledgeIds).toEqual([]);

      const exportedAfterFree = await useAppStore.getState().exportBackup();
      const exportedSession = exportedAfterFree.snapshot.tables.voice_sessions.find(
        (s) => s.id === sessionId
      );
      expect(exportedSession?.voiceMode).toBe('free_talk');
      expect(exportedSession?.loadedKnowledgeIds).toEqual([]);

      // 3) 切到 kb_rag 同样同步更新上下文与数据库 voiceMode
      const switchedToRag = await useAppStore.getState().switchVoiceMode('kb_rag');
      expect(switchedToRag?.contextUpdated).toBe(true);
      expect(switchedToRag?.session.voiceMode).toBe('kb_rag');

      await useAppStore.getState().sendVoiceText('帮我全库查一下温和设边界');
      expect(fetchBodies).toHaveLength(3);
      expect(JSON.stringify(fetchBodies[2]?.system_instruction)).toContain(
        'kb_rag'
      );
      const persistedAfterRag =
        await runtime.repository.voiceRepo.getSession(sessionId);
      expect(persistedAfterRag?.voiceMode).toBe('kb_rag');

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('15. [v2.6] 同日先答对再答错 Toast 按数据库实际保留的 nextReviewAt 显示，绝不误报「已安排明天轻量复习」', async () => {
    const runtime = await createPrivacyRuntime({ platform: 'web' });
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    try {
      await useAppStore.getState().refreshAll('2026-12-15');

      // 1) 当日首次答对 -> 推进掌握度并设置 nextReviewAt = 2026-12-18
      const passRes = await useAppStore.getState().submitKnowledgeQuiz({
        knowledgeId: 'kb-1',
        userAnswer:
          '这周第二次临时改期，我心里有点失落，希望能被尊重时间，下次提前一天告诉我好吗？',
        preferOffline: true,
        todayDate: '2026-12-15',
      });
      expect(passRes.evaluation.passed).toBe(true);
      expect(passRes.alreadyAdvancedToday).toBe(false);
      expect(passRes.item.nextReviewAt).toBe('2026-12-18');

      // 2) 同日再次提交答错 -> alreadyAdvancedToday === true，数据库仍保留 2026-12-18
      const failSameDayRes = await useAppStore.getState().submitKnowledgeQuiz({
        knowledgeId: 'kb-1',
        userAnswer: '随便你怎么想，反正我无所谓',
        preferOffline: true,
        todayDate: '2026-12-15',
      });
      expect(failSameDayRes.evaluation.passed).toBe(false);
      expect(failSameDayRes.alreadyAdvancedToday).toBe(true);
      expect(failSameDayRes.item.nextReviewAt).toBe('2026-12-18');

      const toastMsg = useAppStore.getState().toast?.message ?? '';
      expect(toastMsg).toContain('今日已完成进度推进');
      expect(toastMsg).toContain('2026-12-18');
      expect(toastMsg).not.toContain('明天');
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('16. [v2.7] 慢网络语音建连期间切 localOnly / 关批注 / 删端点 / 离页 / 恢复备份 → 0 setup 发送且 0 新增 active 会话', async () => {
    class DeferredMockVoiceWs implements VoiceWebSocket {
      readyState = 0;
      readonly sentRaw: string[] = [];
      closedWith: { code?: number; reason?: string } | null = null;
      onopen: ((event?: unknown) => void) | null = null;
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      onclose:
        | ((event: { code?: number; reason?: string; wasClean?: boolean }) => void)
        | null = null;

      send(data: string): void {
        this.sentRaw.push(data);
      }

      close(code?: number, reason?: string): void {
        this.readyState = 3;
        this.closedWith = { code, reason };
      }

      simulateOpen(): void {
        this.readyState = 1;
        this.onopen?.({});
      }

      sentSetupCount(): number {
        return this.sentRaw.filter((raw) => {
          try {
            return Boolean((JSON.parse(raw) as Record<string, unknown>).setup);
          } catch {
            return false;
          }
        }).length;
      }
    }

    // (a) 直测 GeminiLiveVoiceProvider.connect：beforeSendSetup 返回 false 时 0 setup 帧发出且以 VOICE_CONNECT_ABORTED 拒绝
    {
      const ws = new DeferredMockVoiceWs();
      const provider = new GeminiLiveVoiceProvider({
        apiKey: 'AIzaSlowTestKey',
        webSocketFactory: () => ws,
        awaitSetupComplete: false,
      });
      const connectPromise = provider.connect({
        systemInstruction: '测试指令',
        tools: [],
        onAudioOut: () => {},
        onTranscript: () => {},
        onToolCall: () => {},
        onError: () => {},
        beforeSendSetup: async () => false,
      });
      for (let i = 0; i < 20 && !ws.onopen; i += 1) {
        await new Promise((r) => setTimeout(r, 2));
      }
      ws.simulateOpen();
      await expect(connectPromise).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(VoiceConnectAbortedError);
        expect((err as VoiceConnectAbortedError).code).toBe('VOICE_CONNECT_ABORTED');
        return true;
      });
      expect(ws.sentSetupCount()).toBe(0);
      expect(ws.closedWith).not.toBeNull();
    }

    // (b) 全链路 Store 慢握手竞态矩阵：切 localOnly / 关批注 / 删端点 / 离页 / 恢复备份
    const scenarios = [
      'localOnly',
      'revokeNote',
      'deleteEndpoint',
      'leavePage',
      'importBackup',
    ] as const;

    for (const scenario of scenarios) {
      const sockets: DeferredMockVoiceWs[] = [];
      const runtime = await createPrivacyRuntime({
        platform: 'web',
        resolveVoiceProvider: async ({ activeEndpoint, apiKey }) => ({
          provider: new GeminiLiveVoiceProvider({
            apiKey: apiKey ?? 'AIzaVoiceKey',
            providerId: activeEndpoint?.providerId ?? 'gemini-live',
            webSocketFactory: () => {
              const ws = new DeferredMockVoiceWs();
              sockets.push(ws);
              return ws;
            },
            awaitSetupComplete: false,
          }),
          endpointId: activeEndpoint?.id ?? 'ep-gemini-v27',
        }),
      });
      setAppRuntimeForTests(runtime);
      resetAppStoreForTests();

      try {
        await runtime.services.knowledge.saveKnowledgeNote(
          'kb-1',
          '绝密私人批注-v27-slow-handshake'
        );
        const voiceEp = makeEndpoint({
          id: 'ep-gemini-v27',
          providerId: 'gemini-live',
          name: 'Google Gemini Live',
          baseUrl: 'https://generativelanguage.googleapis.com',
          wsBaseUrl:
            'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
          model: 'gemini-live-2.5-flash',
          capabilities: ['text', 'gemini_live', 'turn_audio'],
          isActive: false,
        });
        await runtime.endpointConfigStore.saveEndpoint(voiceEp);
        await runtime.secretStore.setApiKey(voiceEp.id, 'AIzaSlowHandshakeKey');
        await runtime.endpointConfigStore.saveVoicePreferences({
          channel: 'gemini_live',
          voiceEndpointId: voiceEp.id,
          allowUserNoteInVoiceTools: true,
        });
        await useAppStore.getState().refreshAll();

        const cleanBackup = await useAppStore.getState().exportBackup();

        // 发起慢网络语音建连（WebSocket 保持 CONNECTING，不触发 onopen）
        const connectTask = useAppStore.getState().startVoiceSession({
          voiceMode: 'doc_quiz',
          loadedKnowledgeIds: ['kb-1'],
          transport: 'gemini_live',
          enableMicrophone: false,
        });

        // 等待异步解析完成、WebSocket 实例创建
        for (let i = 0; i < 20 && sockets.length === 0; i += 1) {
          await new Promise((r) => setTimeout(r, 5));
        }
        expect(sockets).toHaveLength(1);
        expect(sockets[0]!.sentSetupCount()).toBe(0);

        if (scenario === 'localOnly') {
          await useAppStore.getState().setKnowledgeLocalOnly('kb-1', true);
        } else if (scenario === 'revokeNote') {
          await useAppStore
            .getState()
            .saveVoicePreferences({ allowUserNoteInVoiceTools: false });
        } else if (scenario === 'deleteEndpoint') {
          await useAppStore.getState().deleteVoiceEndpoint(voiceEp.id);
        } else if (scenario === 'leavePage') {
          await useAppStore.getState().stopVoiceCaptureOnLeave();
        } else {
          const res = await useAppStore
            .getState()
            .importBackup(cleanBackup.snapshot);
          expect(res.ok).toBe(true);
        }

        // 即使网络此时才迟到打开 WebSocket，也不得发送 setup 或写入 active 会话
        sockets[0]!.simulateOpen();
        await connectTask;

        expect(sockets[0]!.sentSetupCount()).toBe(0);
        expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
        const sessionsInDb = await runtime.repository.voiceRepo.listSessions();
        const activeSessions = sessionsInDb.filter((s) => s.status === 'active');
        expect(activeSessions).toHaveLength(0);
      } finally {
        resetAppStoreForTests();
        await resetAppRuntimeForTests();
      }
    }
  });

  it('17. [v2.7] 录音异步读取期间离页或切至在线会话 → 立即丢弃且 0 音频请求发出', async () => {
    // (a) voiceClipRecorder 原生异步读盘竞态：readUriAsBase64 返回前调用 cancelHoldRecording → 返回 null
    {
      let resolveRead!: (val: string | undefined) => void;
      const readPromise = new Promise<string | undefined>((resolve) => {
        resolveRead = resolve;
      });
      class FakeRec {
        uri: string | null = 'file:///cache/race-clip.m4a';
        prepareToRecordAsync = vi.fn(async () => {});
        record = vi.fn();
        stop = vi.fn(async () => {});
      }
      const nativeRec = createNativeVoiceClipRecorder({
        audioModule: {
          requestRecordingPermissionsAsync: async () => ({ granted: true }),
          setAudioModeAsync: vi.fn(async () => {}),
          createAudioPlayer: vi.fn(),
          AudioModule: { AudioRecorder: FakeRec },
        } as never,
        readUriAsBase64: () => readPromise,
      });

      await nativeRec.startHoldRecording();
      const stopTask = nativeRec.stopHoldRecording();
      await new Promise((r) => setTimeout(r, 5));
      await nativeRec.cancelHoldRecording();
      resolveRead('AAAAGGZ0eXBNNEEg');
      const resultClip = await stopTask;
      expect(resultClip).toBeNull();
    }

    // (b) Store 层：在线 TurnAudio 录音异步读取期间离页 → 0 音频发送；离线录音读取期间切到在线会话 → 0 跨会话外发
    const fetchSpy = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '不应该发出的请求' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const runtime = await createPrivacyRuntime({
      platform: 'ios',
      resolveVoiceProvider: async ({ requestedTransport }) => {
        if (requestedTransport === 'turn_audio') {
          return {
            provider: new TurnAudioVoiceProvider({
              apiKey: 'AIzaRaceTurnKey',
              providerId: 'gemini-live',
              fetchImpl: fetchSpy as unknown as typeof fetch,
              tts: { speak: vi.fn(), stop: vi.fn() },
            }),
            endpointId: 'ep-turn-race',
          };
        }
        return {
          provider: {
            transport: 'device_speech' as const,
            connect: async () => ({
              transport: 'device_speech' as const,
              sendAudioChunk: vi.fn(),
              sendToolResponse: vi.fn(),
              sendTextTurn: vi.fn(),
              interrupt: vi.fn(),
              close: vi.fn(async () => {}),
            }),
          },
          endpointId: null,
        };
      },
    });
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    const stopClipResolver: {
      current: ((clip: RecordedVoiceClip | null) => void) | null;
    } = { current: null };
    let mockRecording = false;
    const mockRecorder: VoiceClipRecorderController = {
      get isRecording() {
        return mockRecording;
      },
      startHoldRecording: vi.fn(async () => {
        mockRecording = true;
      }),
      stopHoldRecording: vi.fn(
        () =>
          new Promise<RecordedVoiceClip | null>((resolve) => {
            mockRecording = false;
            stopClipResolver.current = resolve;
          })
      ),
      cancelHoldRecording: vi.fn(async () => {
        mockRecording = false;
      }),
      playAudioUri: vi.fn(async () => {}),
      stopAudioPlayback: vi.fn(),
      speakCoachText: vi.fn(),
      stopCoachSpeech: vi.fn(),
      stopAll: vi.fn(async () => {
        mockRecording = false;
      }),
    };
    setVoiceClipRecorderOverride(mockRecorder);

    try {
      await useAppStore.getState().refreshAll();

      // 场景 1：turn_audio 会话松手读取录音字节期间离页
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'turn_audio',
      });
      const startedHold = await useAppStore.getState().startHoldToSpeak();
      expect(startedHold).toBe(true);

      const releaseLeaveTask = useAppStore.getState().releaseHoldToSpeak();
      await new Promise((r) => setTimeout(r, 5));
      await useAppStore.getState().stopVoiceCaptureOnLeave();

      stopClipResolver.current?.({
        audioUri: 'file:///cache/leave-race.m4a',
        audioBase64: 'AAAAGGZ0eXBNNEEg',
        mimeType: 'audio/mp4',
        durationSec: 2,
        recognizedText: '离页前录的一句话',
      });
      const leaveRes = await releaseLeaveTask;
      expect(leaveRes).toBeNull();
      expect(fetchSpy).toHaveBeenCalledTimes(0);
      expect(useAppStore.getState().pendingVoiceClip).toBeNull();

      // 场景 2：离线会话（device_speech）录音读取期间切到了在线会话（turn_audio）
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'device_speech',
      });
      const offlineHold = await useAppStore.getState().startHoldToSpeak();
      expect(offlineHold).toBe(true);

      const releaseCrossTask = useAppStore.getState().releaseHoldToSpeak();
      await new Promise((r) => setTimeout(r, 5));

      // 在离线录音尚未读完之前切到全新的在线 turn_audio 会话
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'turn_audio',
      });
      expect(useAppStore.getState().voiceTransport).toBe('turn_audio');

      stopClipResolver.current?.({
        audioUri: 'file:///cache/offline-secret.m4a',
        audioBase64: 'AAAAGGZ0eXBNNEEg',
        mimeType: 'audio/mp4',
        durationSec: 3,
        recognizedText: '离线私密录音绝不能发给在线会话',
      });
      const crossRes = await releaseCrossTask;
      expect(crossRes).toBeNull();
      expect(fetchSpy).toHaveBeenCalledTimes(0);
      expect(useAppStore.getState().pendingVoiceClip).toBeNull();
    } finally {
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('18. [v2.8] search_knowledge_base 返回原文片段 rawExcerpt（居中提取《紫藤回声法》代号蓝橙七号并脱敏邮箱电话）且明确区隔 cardId', async () => {
    const runtime = await createPrivacyRuntime({ platform: 'web' });
    try {
      const longPrefix =
        '《紫藤回声法》是一套在陌生社交或深度对谈中建立松弛回响的沟通笔记。'.repeat(
          10
        );
      const middleDetail =
        '在真实演练的第三步中，我们约定了一个内部暗号：代号蓝橙七号，用于提醒自己放慢语速并复述对方情绪关键词。联系助教请发 coach.demo@example.com 或致电 13812345678。';
      const longSuffix =
        '日常复盘时可以结合具体生活场景继续微调语气和停顿节奏。'.repeat(10);

      const wisteriaCard = makeKnowledgeCard({
        id: 'kb-user-wisteria-echo-999',
        title: '紫藤回声法',
        summary: '通过柔和复述与留白建立松弛沟通节奏。',
        mantra: '先接情绪回声，再慢半拍回应。',
        coreMechanism: '复述核心感受能够降低对方防备心。',
        rawSourceText: `${longPrefix}\n${middleDetail}\n${longSuffix}`,
        localOnly: false,
      });
      await runtime.repository.knowledgeRepo.upsertItem(wisteriaCard);

      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'kb_rag',
        transport: 'device_speech',
        loadedKnowledgeIds: [wisteriaCard.id],
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });

      const res = await runtime.services.voice.executeVoiceToolCall(
        {
          id: 'tc-wisteria-1',
          name: 'search_knowledge_base',
          args: { query: '《紫藤回声法》里的代号是什么', limit: 3 },
        },
        { sessionId: started.session.id }
      );

      expect(res.ok).toBe(true);
      const instruction = String(res.response.instruction ?? '');
      expect(instruction).toContain('cardId');
      expect(instruction).toContain('严禁');
      expect(instruction).toContain('rawExcerpt');

      const items = res.response.items as Array<Record<string, unknown>>;
      expect(items.length).toBeGreaterThan(0);
      const hit = items.find((item) => item.cardId === wisteriaCard.id);
      expect(hit).toBeDefined();
      expect(hit!.id).toBe(wisteriaCard.id);
      expect(hit!.cardId).toBe(wisteriaCard.id);
      const excerpt = String(hit!.rawExcerpt ?? '');
      expect(excerpt).toContain('代号蓝橙七号');
      expect(excerpt.length).toBeLessThanOrEqual(330);
      expect(excerpt).not.toContain('coach.demo@example.com');
      expect(excerpt).not.toContain('13812345678');
      expect(excerpt).toContain('[已脱敏邮箱]');
      expect(excerpt).toContain('[已脱敏电话]');

      await started.handle.close();
    } finally {
      await runtime.dispose();
    }
  });

  it('19. [v2.8] 旧 Live 连接在 setup 后至交付间恢复备份/取消信号 → 工具调用读库前/回包前双检拦截、0 泄漏新库摘要、0 残留 active 行', async () => {
    class SetupThenToolMockWs implements VoiceWebSocket {
      readyState = 0;
      readonly sentRaw: string[] = [];
      closedWith: { code?: number; reason?: string } | null = null;
      onopen: ((event?: unknown) => void) | null = null;
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      onclose:
        | ((event: { code?: number; reason?: string; wasClean?: boolean }) => void)
        | null = null;

      send(data: string): void {
        this.sentRaw.push(data);
      }

      close(code?: number, reason?: string): void {
        this.readyState = 3;
        this.closedWith = { code, reason };
      }

      simulateOpen(): void {
        this.readyState = 1;
        this.onopen?.({});
      }

      simulateServerJson(payload: Record<string, unknown>): void {
        this.onmessage?.({ data: JSON.stringify(payload) });
      }
    }

    // (a) GeminiLiveVoiceProvider.connect (awaitSetupComplete=true)：setup 发出后、setupComplete 前取消 signal → 立刻拒绝并关闭 WS
    {
      const ws = new SetupThenToolMockWs();
      const ac = new AbortController();
      const onToolCallSpy = vi.fn();
      const provider = new GeminiLiveVoiceProvider({
        apiKey: 'AIzaSetupAbortKey',
        webSocketFactory: () => ws,
        awaitSetupComplete: true,
      });

      const connectPromise = provider.connect({
        systemInstruction: '测试 setup 后取消',
        tools: [],
        signal: ac.signal,
        onAudioOut: () => {},
        onTranscript: () => {},
        onToolCall: onToolCallSpy,
        onError: () => {},
      });

      for (let i = 0; i < 20 && !ws.onopen; i += 1) {
        await new Promise((r) => setTimeout(r, 2));
      }
      ws.simulateOpen();
      await new Promise((r) => setTimeout(r, 5));
      expect(ws.sentRaw.length).toBe(1); // setup 已发送，正在等待 setupComplete

      // 此时离页/恢复备份触发 abort
      ac.abort();
      ws.simulateServerJson({ setupComplete: {} });
      ws.simulateServerJson({
        toolCall: {
          functionCalls: [
            {
              id: 'fc-stale-1',
              name: 'search_knowledge_base',
              args: { query: '非暴力沟通', limit: 2 },
            },
          ],
        },
      });

      await expect(connectPromise).rejects.toBeInstanceOf(
        VoiceConnectAbortedError
      );
      expect(ws.closedWith).not.toBeNull();
      expect(onToolCallSpy).not.toHaveBeenCalled();
    }

    // (b) startVoiceCoachSession 写库事务提交后立即复查：若写库过程中恢复备份/离页，清理刚写入的 active 行并关闭句柄（0 残留 active 行）
    const runtime = await createPrivacyRuntime({ platform: 'web' });
    try {
      const wsRef: { current: SetupThenToolMockWs | null } = { current: null };
      let currentEpoch = 1;
      const startEpoch = 1;
      const ac = new AbortController();

      // 插入一条新库独有卡片，用于校验旧工具调用绝不泄漏新库摘要
      const newEpochCard = makeKnowledgeCard({
        id: 'kb-restored-epoch-2',
        title: '恢复后新库机密卡片',
        summary: '新库绝密摘要-EPOCH2-DO-NOT-LEAK',
        mantra: '新库绝密口诀-EPOCH2',
      });
      await runtime.repository.knowledgeRepo.upsertItem(newEpochCard);

      // 拦截 runInTransaction，在首次写库提交完成瞬间模拟备份恢复递增纪元
      let bumpedDuringWrite = false;
      const origRunInTx = runtime.repository.runInTransaction.bind(
        runtime.repository
      );
      vi.spyOn(runtime.repository, 'runInTransaction').mockImplementation(
        async (work) => {
          const result = await origRunInTx(work);
          if (!bumpedDuringWrite) {
            bumpedDuringWrite = true;
            currentEpoch = 2;
            ac.abort();
          }
          return result;
        }
      );

      const customRuntime = createAppRuntime({
        platform: 'web',
        repository: runtime.repository,
        secretStore: runtime.secretStore,
        endpointConfigStore: runtime.endpointConfigStore,
        resolveVoiceProvider: async () => ({
          provider: new GeminiLiveVoiceProvider({
            apiKey: 'AIzaPostCommitKey',
            providerId: 'gemini-live',
            webSocketFactory: () => {
              const ws = new SetupThenToolMockWs();
              wsRef.current = ws;
              queueMicrotask(() => ws.simulateOpen());
              return ws;
            },
            awaitSetupComplete: false,
          }),
          endpointId: 'ep-gemini-post-commit',
        }),
        clock: createFixedClock(),
      });

      await expect(
        customRuntime.services.voice.startVoiceCoachSession({
          voiceMode: 'kb_rag',
          transport: 'gemini_live',
          signal: ac.signal,
          isEpochCurrent: () => currentEpoch === startEpoch,
          callbacks: {
            onAudioOut: () => {},
            onTranscript: () => {},
            onError: () => {},
          },
        })
      ).rejects.toBeInstanceOf(VoiceConnectAbortedError);

      // 0 残留 active 会话，且底层句柄已关闭
      const sessionsAfter = await runtime.repository.voiceRepo.listSessions();
      expect(sessionsAfter.filter((s) => s.status === 'active')).toHaveLength(0);
      expect(wsRef.current?.closedWith).not.toBeNull();

      // 即使旧 socket 在关闭后强行注入 toolCall，也绝不发送任何含新库摘要的 toolResponse
      const sentBeforeLateTool = wsRef.current!.sentRaw.length;
      wsRef.current!.simulateServerJson({
        toolCall: {
          functionCalls: [
            {
              id: 'fc-after-restore',
              name: 'search_knowledge_base',
              args: { query: '恢复后新库机密卡片', limit: 3 },
            },
          ],
        },
      });
      await new Promise((r) => setTimeout(r, 15));
      expect(wsRef.current!.sentRaw.length).toBe(sentBeforeLateTool);
      expect(wsRef.current!.sentRaw.join('\n')).not.toContain(
        '新库绝密摘要-EPOCH2-DO-NOT-LEAK'
      );

      // (c) executeVoiceToolCall 双检：读库前拦截（0 listItems 调用）& 读库后回包前拦截（0 泄漏新库摘要）
      vi.restoreAllMocks();
      const activeSession = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'kb_rag',
        transport: 'device_speech',
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });

      // (c1) 读库前即失效 → 0 次 listItems 读取，0 泄漏
      const listSpyBefore = vi.spyOn(
        runtime.repository.knowledgeRepo,
        'listItems'
      );
      const blockedBeforeRead =
        await runtime.services.voice.executeVoiceToolCall(
          {
            id: 'tc-epoch-pre',
            name: 'search_knowledge_base',
            args: { query: '恢复后新库机密卡片', limit: 3 },
          },
          {
            sessionId: activeSession.session.id,
            isSessionAndEpochValid: () => false,
          }
        );
      expect(blockedBeforeRead.ok).toBe(false);
      expect(blockedBeforeRead.response.code).toBe('SESSION_OR_EPOCH_INVALID');
      expect(listSpyBefore).not.toHaveBeenCalled();
      expect(JSON.stringify(blockedBeforeRead.response)).not.toContain(
        '新库绝密摘要-EPOCH2-DO-NOT-LEAK'
      );
      listSpyBefore.mockRestore();

      // (c2) 读库前有效，但读库过程中发生备份恢复（epoch 变更）→ 回包前第 2 道检查拦截，0 泄漏新库摘要
      let validFlag = true;
      const origListItems = runtime.repository.knowledgeRepo.listItems.bind(
        runtime.repository.knowledgeRepo
      );
      const listSpyDuring = vi
        .spyOn(runtime.repository.knowledgeRepo, 'listItems')
        .mockImplementation(async (filter) => {
          const items = await origListItems(filter);
          // 模拟查库期间备份恢复切走了数据纪元
          validFlag = false;
          return items;
        });

      const blockedBeforeReturn =
        await runtime.services.voice.executeVoiceToolCall(
          {
            id: 'tc-epoch-post',
            name: 'search_knowledge_base',
            args: { query: '恢复后新库机密卡片', limit: 3 },
          },
          {
            sessionId: activeSession.session.id,
            isSessionAndEpochValid: () => validFlag,
          }
        );
      expect(blockedBeforeReturn.ok).toBe(false);
      expect(blockedBeforeReturn.response.code).toBe('SESSION_OR_EPOCH_INVALID');
      expect(JSON.stringify(blockedBeforeReturn.response)).not.toContain(
        '新库绝密摘要-EPOCH2-DO-NOT-LEAK'
      );
      listSpyDuring.mockRestore();

      await activeSession.handle.close();
    } finally {
      vi.restoreAllMocks();
      await runtime.dispose();
    }
  });

  it('20. [v2.8] getOnlineReviewPreview 展示解析后的实际文字模型 gemini-3.5-flash-lite；无前缀自定义网关密钥回显彻底脱敏为 [REDACTED]', async () => {
    // (a) resolveEffectiveTextModelForEndpoint 纯函数校验
    expect(
      resolveEffectiveTextModelForEndpoint({
        providerId: 'gemini-live',
        baseUrl: 'https://generativelanguage.googleapis.com',
        model: 'models/gemini-2.5-flash-native-audio-latest',
      })
    ).toBe('gemini-3.5-flash-lite');
    expect(
      resolveEffectiveTextModelForEndpoint({
        providerId: 'gemini-live',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        model: 'gemini-live-2.5-flash',
      })
    ).toBe('gemini-3.5-flash-lite');
    expect(
      resolveEffectiveTextModelForEndpoint({
        providerId: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
      })
    ).toBe('deepseek-chat');

    // (b) redactSecretFromText 覆盖无前缀自定义网关密钥、URL ?key=... 与 sk-/AIza
    const customPlainKey = 'gw_custom_no_prefix_secret_778899';
    const rawGatewayEcho = `Upstream failed for token ${customPlainKey} at wss://relay.example.com/ws?key=${customPlainKey} and sk-openai12345678 and AIzaSySecretKey99999`;
    const redacted = redactSecretFromText(rawGatewayEcho, customPlainKey);
    expect(redacted).not.toContain(customPlainKey);
    expect(redacted).not.toContain('sk-openai12345678');
    expect(redacted).not.toContain('AIzaSySecretKey99999');
    expect(redacted).toContain('[REDACTED]');

    // (c) 端到端：默认 Google Gemini Live 端点下 getOnlineReviewPreview 显示 gemini-3.5-flash-lite，
    //     且在线复盘报错回显无前缀自定义网关密钥与含密钥 URL 时，落库 fallbackReason 彻底脱敏为 [REDACTED]
    const customGatewaySecret = 'custom_plain_gateway_key_991122';
    const runtime = await createPrivacyRuntime({
      platform: 'web',
      createLLMProvider: (config) => ({
        id: config.id,
        chat: async () => 'ok',
        generateStructured: async () => {
          throw new Error(
            `Gateway 502: rejected ${customGatewaySecret} when calling https://gw.example.com/v1/chat?key=${customGatewaySecret}`
          );
        },
        testConnection: async () => ({ ok: true, latencyMs: 10, message: 'ok' }),
      }),
    });

    try {
      const liveEp = makeEndpoint({
        id: 'ep-gemini-live-default',
        providerId: 'gemini-live',
        name: 'Google Gemini Live',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        wsBaseUrl:
          'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
        model: 'models/gemini-2.5-flash-native-audio-latest',
        capabilities: ['text', 'gemini_live', 'turn_audio'],
        isActive: true,
      });
      await runtime.endpointConfigStore.saveEndpoint(liveEp);
      await runtime.secretStore.setApiKey(liveEp.id, customGatewaySecret);

      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'free_talk',
        transport: 'device_speech',
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });

      await runtime.services.voice.finishVoiceSession({
        sessionId: started.session.id,
        durationSec: 45,
        transcript: [
          { role: 'user', text: '今天沟通时我尝试先表达感受再提具体请求。' },
          { role: 'assistant', text: '节奏很稳，继续保持！' },
        ],
      });

      // 确认框预览展示解析后的实际文字模型 gemini-3.5-flash-lite，而非 native-audio 语音模型
      const preview = await runtime.services.voice.getOnlineReviewPreview(
        started.session.id,
        liveEp.id
      );
      expect(preview.canSendOnline).toBe(true);
      expect(preview.targetEndpoint?.model).toBe('gemini-3.5-flash-lite');

      // 发起在线复盘触发网关回显无前缀自定义密钥错误 → fallbackReason 落库必须彻底脱敏
      const reviewed = await runtime.services.voice.reviewVoiceSession({
        sessionId: started.session.id,
        allowOnlineReview: { confirmEndpointId: liveEp.id },
      });
      expect(reviewed.usedOfflineFallback).toBe(true);
      expect(reviewed.fallbackReason).toContain('[REDACTED]');
      expect(reviewed.fallbackReason).not.toContain(customGatewaySecret);
      expect(reviewed.session.review?.fallbackReason).toContain('[REDACTED]');
      expect(reviewed.session.review?.fallbackReason).not.toContain(
        customGatewaySecret
      );

      const persisted = await runtime.repository.voiceRepo.getSession(
        started.session.id
      );
      expect(persisted?.review?.fallbackReason).not.toContain(
        customGatewaySecret
      );
      expect(persisted?.review?.fallbackReason).toContain('[REDACTED]');
    } finally {
      await runtime.dispose();
    }
  });

  it('21. [v2.9] 异步 isSessionAndEpochValid 返回 Promise<false> 在事务内阻断 update_mastery（0 掌握度篡改）', async () => {
    const runtime = await createPrivacyRuntime({ platform: 'web' });
    try {
      const card = makeKnowledgeCard({
        id: 'kb-v29-async-epoch',
        title: '异步纪元校验测试卡',
        mastery: 'learning',
        reviewCount: 0,
        nextReviewAt: null,
      });
      await runtime.repository.knowledgeRepo.upsertItem(card);

      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        transport: 'device_speech',
        loadedKnowledgeIds: [card.id],
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });

      await runtime.services.voice.appendTranscript({
        sessionId: started.session.id,
        role: 'user',
        text: '我用自己的话复述一下这个沟通核心原则和实操做法。',
      });

      // 模拟：前 1 次外层检查为 true（刚进入工具调用），但进入事务写库前的异步校验变为 Promise<false>（断线/恢复备份）
      let checkCount = 0;
      const asyncValidator = vi.fn(async () => {
        checkCount += 1;
        await Promise.resolve();
        return checkCount <= 1;
      });

      const res = await runtime.services.voice.handleVoiceToolCall(
        {
          id: 'tc-async-epoch-1',
          name: 'update_mastery',
          args: { knowledge_id: card.id, mastery: 'mastered' },
        },
        {
          sessionId: started.session.id,
          todayDate: '2026-12-15',
          isSessionAndEpochValid: asyncValidator,
        }
      );

      expect(res.ok).toBe(false);
      expect(res.response.code).toBe('SESSION_OR_EPOCH_INVALID');
      expect(asyncValidator.mock.calls.length).toBeGreaterThanOrEqual(2);

      // 数据库中的掌握度必须保持原样（0 篡改）
      const persistedCard = await runtime.repository.knowledgeRepo.getItem(
        card.id
      );
      expect(persistedCard?.mastery).toBe('learning');
      expect(persistedCard?.reviewCount).toBe(0);
      expect(persistedCard?.lastReviewedDate).toBeNull();

      await started.handle.close();
    } finally {
      await runtime.dispose();
    }
  });

  it('22. [v2.9] 恢复同一 ID 空转写会话后再放行旧复盘（finishVoiceSession）严格 0 写入、0 XP 增长；断线 markVoiceSessionInterrupted 安全收口不留僵尸 active 行', async () => {
    let releaseSlowReview!: () => void;
    let slowReviewStartedResolve!: () => void;
    const slowReviewStarted = new Promise<void>((resolve) => {
      slowReviewStartedResolve = resolve;
    });

    const runtime = await createPrivacyRuntime({
      platform: 'web',
      createLLMProvider: (config) => ({
        id: config.id,
        chat: async () => 'ok',
        generateStructured: async (_messages, schema) => {
          slowReviewStartedResolve();
          await new Promise<void>((resolve) => {
            releaseSlowReview = resolve;
          });
          return schema.parse({
            scores: { empathy: 5, relaxation: 5, clarity: 5, boundary: 5 },
            highlights: ['表达清晰'],
            rewrites: [],
            recommendedKnowledgeId: null,
            recommendedReason: null,
          });
        },
        testConnection: async () => ({ ok: true, latencyMs: 10, message: 'ok' }),
      }),
    });

    try {
      const onlineEp = makeEndpoint({
        id: 'ep-v29-review-race',
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        isActive: true,
      });
      await runtime.endpointConfigStore.saveEndpoint(onlineEp);
      await runtime.secretStore.setApiKey(onlineEp.id, 'sk-v29-review-race');

      let currentEpoch = 1;
      const startEpoch = currentEpoch;
      let onDisconnectRef: ((reason?: string) => void) | undefined;

      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'free_talk',
        transport: 'device_speech',
        isEpochCurrent: () => currentEpoch === startEpoch,
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
          onDisconnect: (reason) => onDisconnectRef?.(reason),
        },
      });

      const originalSessionId = started.session.id;
      await runtime.services.voice.appendTranscript({
        sessionId: originalSessionId,
        role: 'user',
        text: '这是恢复备份之前的原话，恢复后绝对不能重新出现。',
      });

      const xpBefore = await runtime.repository.growthRepo.getXpTotalsByDimension();
      const totalXpBefore = Object.values(xpBefore).reduce((s, n) => s + n, 0);

      // 启动慢复盘（在途等待在线模型响应）
      const finishPromise = runtime.services.voice.finishVoiceSession({
        sessionId: originalSessionId,
        durationSec: 40,
        transcript: [
          {
            role: 'user',
            text: '这是恢复备份之前的原话，恢复后绝对不能重新出现。',
          },
          { role: 'assistant', text: '旧教练回复' },
        ],
        allowOnlineReview: { confirmEndpointId: onlineEp.id },
      });

      await slowReviewStarted;

      // 模拟备份恢复：将同一 sessionId 覆盖为一份空转写会话，并推进纪元（同时即使不推纪元，事务内数据版本双检也会拦住）
      const restoredBlankSession = {
        ...started.session,
        transcript: [],
        durationSec: 0,
        review: null,
        status: 'pending_review' as const,
        updatedAt: '2026-12-15T10:05:00.000Z',
      };
      await runtime.repository.voiceRepo.upsertSession(restoredBlankSession);
      currentEpoch += 1;

      // 放行旧复盘
      releaseSlowReview();
      await expect(finishPromise).rejects.toBeInstanceOf(
        VoiceConnectAbortedError
      );

      // 核验：DB 中仍保持恢复后的空转写会话，原话 0 复活，XP 0 增长
      const afterSession =
        await runtime.repository.voiceRepo.getSession(originalSessionId);
      expect(afterSession?.transcript).toEqual([]);
      expect(afterSession?.review).toBeNull();
      expect(afterSession?.status).toBe('pending_review');

      const xpAfter = await runtime.repository.growthRepo.getXpTotalsByDimension();
      const totalXpAfter = Object.values(xpAfter).reduce((s, n) => s + n, 0);
      expect(totalXpAfter).toBe(totalXpBefore);

      // (b) 验证 markVoiceSessionInterrupted 安全收口 active 行，不留孤立 active 僵尸行
      const active2 = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'free_talk',
        transport: 'device_speech',
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });
      await runtime.services.voice.appendTranscript({
        sessionId: active2.session.id,
        role: 'user',
        text: '断线前我已经说了两句有效发言，应该保留为可恢复状态。',
      });
      const interrupted =
        await runtime.services.voice.markVoiceSessionInterrupted(
          active2.session.id,
          { durationSec: 23, reason: 'network_1006' }
        );
      expect(interrupted?.status).toBe('pending_review');
      expect(interrupted?.durationSec).toBe(23);
      expect(interrupted?.transcript).toHaveLength(1);
      const persisted2 = await runtime.repository.voiceRepo.getSession(
        active2.session.id
      );
      expect(persisted2?.status).toBe('pending_review');
      expect(persisted2?.status).not.toBe('active');

      await active2.handle.close();
    } finally {
      await runtime.dispose();
    }
  });

  it('23. [v2.9] 普通知识卡外发脱敏覆盖 title/summary/mantra/coreMechanism/exampleDialogue/rawExcerpt/userNote 并保留定位，且发送前二次复查权限', async () => {
    const runtime = await createPrivacyRuntime({ platform: 'web' });
    try {
      const phone = '13812345678';
      const email = 'alice.chen@example.com';
      const idCard = '11010119900101123X';
      const piiCard = makeKnowledgeCard({
        id: 'kb-v29-pii-all-fields',
        title: `紫藤沟通笔记 ${phone}`,
        sourceLabel: `个人笔记 ${email}`,
        sectionTitle: `第一章 联络 ${phone}`,
        sectionIndex: 2,
        summary: `联系邮箱 ${email}，电话 ${phone}，核心是先共情后提请求。`,
        mantra: `记住口诀：先接感受再说需求（备案 ${idCard}）`,
        coreMechanism: `原理说明：遇到冲突先暂停三秒，详情可发 ${email} 或拨 ${phone}，证件 ${idCard}。`,
        commonPitfall: `常见误区：急着说教，忽略联系方式 ${phone}`,
        exampleDialogue: `示范句：我看到你消息没回，联系 ${email} 报个平安好吗？`,
        rawSourceText: `原文背景：小陈的联系方式是 ${phone}，邮箱 ${email}，身份证 ${idCard}。紫藤沟通法的核心代号是蓝橙九号。`,
        userNote: `个人批注：下次约谈前先确认 ${phone} 和 ${email}`,
        localOnly: false,
      });
      await runtime.repository.knowledgeRepo.upsertItem(piiCard);

      // 1) 未开启 allowUserNote：search_knowledge_base 全字段脱敏且严禁含 userNote，保留 rawExcerpt 与定位字段
      const resNoNote = await runtime.services.voice.handleVoiceToolCall({
        id: 'tc-pii-1',
        name: 'search_knowledge_base',
        args: { query: '紫藤沟通笔记 蓝橙九号', limit: 3 },
      });
      expect(resNoNote.ok).toBe(true);
      const itemsNoNote = resNoNote.response.items as Array<
        Record<string, unknown>
      >;
      const hitNoNote = itemsNoNote.find((item) => item.id === piiCard.id);
      expect(hitNoNote).toBeDefined();
      const serializedNoNote = JSON.stringify(itemsNoNote);
      expect(serializedNoNote).not.toContain(phone);
      expect(serializedNoNote).not.toContain(email);
      expect(serializedNoNote).not.toContain(idCard);
      expect(String(hitNoNote!.summary)).toContain('[已脱敏邮箱]');
      expect(String(hitNoNote!.summary)).toContain('[已脱敏电话]');
      expect(String(hitNoNote!.mantra)).toContain('[已脱敏编号]');
      expect(String(hitNoNote!.coreMechanism)).toContain('[已脱敏电话]');
      expect(String(hitNoNote!.coreMechanism)).toContain('[已脱敏邮箱]');
      expect(String(hitNoNote!.coreMechanism)).toContain('[已脱敏编号]');
      expect(String(hitNoNote!.rawExcerpt)).toContain('蓝橙九号');
      expect(typeof hitNoNote!.excerptStart).toBe('number');
      expect(typeof hitNoNote!.excerptEnd).toBe('number');
      expect(hitNoNote!.sectionIndex).toBe(2);
      expect(hitNoNote!.userNote).toBeUndefined();

      // 2) 开启 allowUserNote 后返回已脱敏 userNote
      await runtime.endpointConfigStore.saveVoicePreferences({
        channel: 'auto',
        allowUserNoteInVoiceTools: true,
      });
      const resWithNote = await runtime.services.voice.handleVoiceToolCall({
        id: 'tc-pii-2',
        name: 'search_knowledge_base',
        args: { query: '紫藤沟通笔记 蓝橙九号', limit: 3 },
      });
      const hitWithNote = (
        resWithNote.response.items as Array<Record<string, unknown>>
      ).find((item) => item.id === piiCard.id);
      expect(hitWithNote).toBeDefined();
      expect(String(hitWithNote!.userNote)).toContain('[已脱敏电话]');
      expect(String(hitWithNote!.userNote)).toContain('[已脱敏邮箱]');
      expect(String(hitWithNote!.userNote)).not.toContain(phone);
      expect(String(hitWithNote!.userNote)).not.toContain(email);

      // 3) 在线通道系统提示（doc_quiz）同样对所有字段脱敏
      const onlineRuntime = await createPrivacyRuntime({
        platform: 'web',
        resolveVoiceProvider: async () => ({
          provider: {
            transport: 'turn_audio',
            connect: async () => ({
              transport: 'turn_audio',
              sendAudioChunk: () => {},
              sendToolResponse: () => {},
              interrupt: () => {},
              close: async () => {},
            }),
          },
          endpointId: 'ep-online-pii',
        }),
      });
      try {
        await onlineRuntime.repository.knowledgeRepo.upsertItem(piiCard);
        await onlineRuntime.endpointConfigStore.saveVoicePreferences({
          channel: 'turn_audio',
          allowUserNoteInVoiceTools: true,
        });
        const onlineStarted =
          await onlineRuntime.services.voice.startVoiceCoachSession({
            voiceMode: 'doc_quiz',
            transport: 'turn_audio',
            loadedKnowledgeIds: [piiCard.id],
            callbacks: {
              onAudioOut: () => {},
              onTranscript: () => {},
              onError: () => {},
            },
          });
        expect(onlineStarted.systemInstruction).not.toContain(phone);
        expect(onlineStarted.systemInstruction).not.toContain(email);
        expect(onlineStarted.systemInstruction).not.toContain(idCard);
        expect(onlineStarted.systemInstruction).toContain('[已脱敏电话]');
        expect(onlineStarted.systemInstruction).toContain('[已脱敏邮箱]');
        await onlineStarted.handle.close();
      } finally {
        await onlineRuntime.dispose();
      }
    } finally {
      await runtime.dispose();
    }
  });

  it('24. [v2.9] 逾期 mastered 卡片答错降级为 learning+归零 reviewCount+明天复测（下次答对走 3 天不跳 30 天），且 12 张精选入口题型标签与首题 100% 一致', async () => {
    const runtime = await createPrivacyRuntime({ platform: 'web' });
    try {
      // (a) 逾期已掌握卡片（mastered, reviewCount=3, nextReviewAt='2026-12-10'）在 2026-12-15 答错
      const kb2 = await runtime.repository.knowledgeRepo.getItem('kb-2');
      expect(kb2).not.toBeNull();
      await runtime.repository.knowledgeRepo.upsertItem({
        ...kb2!,
        mastery: 'mastered',
        reviewCount: 3,
        nextReviewAt: '2026-12-10',
        lastReviewedDate: '2026-11-26',
      });

      const kb2ChoiceQ = await runtime.services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-2',
        mode: 'discriminate',
        preferOffline: true,
      });
      const kb2WrongOptionId = kb2ChoiceQ.options!.find((o) => !o.isCorrect)!.id;
      const kb2RightOptionId = kb2ChoiceQ.options!.find((o) => o.isCorrect)!.id;

      const failRes = await runtime.services.knowledge.submitKnowledgeQuiz({
        knowledgeId: 'kb-2',
        quizId: kb2ChoiceQ.id,
        question: kb2ChoiceQ,
        selectedOptionId: kb2WrongOptionId, // 错误选项
        todayDate: '2026-12-15',
      });

      expect(failRes.evaluation.passed).toBe(false);
      expect(failRes.reward.totalXp).toBe(0);
      expect(failRes.item.mastery).toBe('learning');
      expect(failRes.item.reviewCount).toBe(0);
      expect(failRes.item.nextReviewAt).toBe('2026-12-16'); // 明天（1 天短间隔）
      expect(failRes.evaluation.highlight).toContain('调回巩固阶段');
      expect(failRes.evaluation.highlight).toContain('明天');

      // 次日（2026-12-16）答对：走短间隔 +3 天（2026-12-19，reviewCount=1），绝不跳 30 天！
      const passNextDay = await runtime.services.knowledge.submitKnowledgeQuiz({
        knowledgeId: 'kb-2',
        quizId: kb2ChoiceQ.id,
        question: kb2ChoiceQ,
        selectedOptionId: kb2RightOptionId, // 正确选项
        todayDate: '2026-12-16',
      });
      expect(passNextDay.evaluation.passed).toBe(true);
      expect(passNextDay.item.mastery).toBe('mastered');
      expect(passNextDay.item.reviewCount).toBe(1);
      expect(passNextDay.item.nextReviewAt).toBe('2026-12-19');

      // (b) 12 张示例知识卡题型标签与点开首题 100% 严格一致
      expect(TEST_SAMPLE_KNOWLEDGE_ITEMS.length).toBeGreaterThanOrEqual(12);
      for (const sample of TEST_SAMPLE_KNOWLEDGE_ITEMS) {
        const card = await runtime.repository.knowledgeRepo.getItem(sample.id);
        expect(card).not.toBeNull();
        const previewMeta = resolveFirstQuizQuestionMeta(card!);
        const actualQuestion = await runtime.services.knowledge.getQuizQuestion(
          {
            knowledgeId: sample.id,
            preferOffline: true,
          }
        );
        expect(actualQuestion.type).toBe(previewMeta.type);
        expect(actualQuestion.mode).toBe(previewMeta.mode);
      }

      // (c) 普通卡不传 quizId 时 getFirstQuizPreviewMeta 与 getQuizQuestion 首题同样 100% 一致
      const card1 = (await runtime.repository.knowledgeRepo.getItem('kb-1'))!;
      const directMeta =
        runtime.services.knowledge.getFirstQuizPreviewMeta(card1);
      const directQ = await runtime.services.knowledge.getQuizQuestion({
        knowledgeId: card1.id,
        preferOffline: true,
      });
      expect(directQ.type).toBe(directMeta.type);
      expect(directQ.mode).toBe(directMeta.mode);
    } finally {
      await runtime.dispose();
    }
  });

  it('25. [v4.0] localOnly 书/章/卡启动语音强制转设备离线（0 次外发 HTTP/WS，绝不泄露书名与章名），混合权限书在线仅注入公开章节', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const onlineProviderConnectSpy = vi.fn();
    const resolveProviderSpy = vi.fn(async () => ({
      provider: {
        transport: 'gemini_live' as const,
        connect: async (cfg: VoiceConnectConfig) => {
          onlineProviderConnectSpy(cfg);
          return {
            transport: 'gemini_live' as const,
            sendAudioChunk: () => {},
            sendToolResponse: () => {},
            commitUtterance: () => {},
            interrupt: () => {},
            close: async () => {},
          };
        },
      },
      endpointId: 'ep-gemini-voice',
    }));

    const runtime = await createPrivacyRuntime({
      platform: 'web',
      resolveVoiceProvider: resolveProviderSpy,
    });

    try {
      const geminiVoiceEp = makeEndpoint({
        id: 'ep-gemini-voice',
        providerId: 'gemini-live',
        name: 'Gemini Live',
        baseUrl: 'https://generativelanguage.googleapis.com',
        wsBaseUrl:
          'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
        model: 'gemini-2.5-flash-native-audio-latest',
        capabilities: ['text', 'gemini_live', 'turn_audio'],
        isActive: false,
      });
      await runtime.endpointConfigStore.saveEndpoint(geminiVoiceEp);
      await runtime.secretStore.setApiKey(geminiVoiceEp.id, 'AIza-secret-voice-key');
      await runtime.endpointConfigStore.setActiveVoiceEndpoint(geminiVoiceEp.id);

      // 构造 1 本全书私有书 + 1 本混合权限书（第 1 章公开，第 2 章私有）
      const secretBookCard = makeKnowledgeCard({
        id: 'kb-v4-secret-book-1',
        title: '家庭资产与隐私谈判底线',
        bookId: 'book-secret-diary',
        bookTitle: '绝密家庭财务备忘录',
        chapterId: 'book-secret-diary-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 绝密账户清单与沟通策略',
        summary: '绝密私有正文内容不应外发',
        mantra: '绝密私房口诀',
        localOnly: true,
      });

      const mixedPublicCard = makeKnowledgeCard({
        id: 'kb-v4-mixed-pub-1',
        title: '温和陈述事实',
        bookId: 'book-mixed-scope',
        bookTitle: '团队协作实战录',
        chapterId: 'book-mixed-scope-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 公开沟通技巧',
        summary: '先讲客观事实再说具体诉求',
        mantra: '事实在前，请求清晰',
        localOnly: false,
      });
      const mixedPrivateCard = makeKnowledgeCard({
        id: 'kb-v4-mixed-priv-2',
        title: '核心薪资谈判私密复盘',
        bookId: 'book-mixed-scope',
        bookTitle: '团队协作实战录',
        chapterId: 'book-mixed-scope-ch-2',
        chapterIndex: 2,
        chapterTitle: '第二章 · 绝密离职与补偿记录',
        summary: '绝密个人补偿细节不可外泄',
        mantra: '绝密补偿谈判口诀',
        localOnly: true,
      });

      await runtime.repository.knowledgeRepo.upsertItems([
        secretBookCard,
        mixedPublicCard,
        mixedPrivateCard,
      ]);

      // (a) 即使显式请求 gemini_live，全书私有书也必须强制转设备离线（0 次在线 resolve / connect / fetch）
      const secretBookSession =
        await runtime.services.voice.startVoiceCoachSession({
          voiceMode: 'doc_quiz',
          transport: 'gemini_live',
          bookId: 'book-secret-diary',
          bookTitle: '绝密家庭财务备忘录',
          chapterId: 'book-secret-diary-ch-1',
          chapterTitle: '第一章 · 绝密账户清单与沟通策略',
          callbacks: {
            onAudioOut: () => {},
            onTranscript: () => {},
            onError: () => {},
          },
        });
      expect(secretBookSession.session.transport).toBe('device_speech');
      expect(secretBookSession.handle.transport).toBe('device_speech');
      expect(secretBookSession.session.endpointId).toBeNull();
      expect(secretBookSession.forcedOfflineForLocalOnly).toBe(true);
      expect(resolveProviderSpy).not.toHaveBeenCalled();
      expect(onlineProviderConnectSpy).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      await secretBookSession.handle.close();

      // (b) 混合权限书的私有章节按章启动语音，同样强制路由设备离线（0 外发）
      const privateChapterSession =
        await runtime.services.voice.startVoiceCoachSession({
          voiceMode: 'doc_quiz',
          transport: 'gemini_live',
          bookId: 'book-mixed-scope',
          chapterId: 'book-mixed-scope-ch-2',
          callbacks: {
            onAudioOut: () => {},
            onTranscript: () => {},
            onError: () => {},
          },
        });
      expect(privateChapterSession.session.transport).toBe('device_speech');
      expect(privateChapterSession.session.endpointId).toBeNull();
      expect(privateChapterSession.forcedOfflineForLocalOnly).toBe(true);
      expect(resolveProviderSpy).not.toHaveBeenCalled();
      expect(onlineProviderConnectSpy).not.toHaveBeenCalled();
      await privateChapterSession.handle.close();

      // (c) 混合权限书按整书在线启动：仅注入公开章节信息，严禁拼入私有章名与私有卡内容
      const mixedOnlineSession =
        await runtime.services.voice.startVoiceCoachSession({
          voiceMode: 'doc_quiz',
          transport: 'gemini_live',
          bookId: 'book-mixed-scope',
          callbacks: {
            onAudioOut: () => {},
            onTranscript: () => {},
            onError: () => {},
          },
        });
      expect(mixedOnlineSession.session.transport).toBe('gemini_live');
      expect(mixedOnlineSession.loadedKnowledge.map((c) => c.id)).toEqual([
        mixedPublicCard.id,
      ]);
      expect(mixedOnlineSession.systemInstruction).toContain('团队协作实战录');
      expect(mixedOnlineSession.systemInstruction).toContain('温和陈述事实');
      expect(mixedOnlineSession.systemInstruction).not.toContain(
        '第二章 · 绝密离职与补偿记录'
      );
      expect(mixedOnlineSession.systemInstruction).not.toContain(
        '核心薪资谈判私密复盘'
      );
      expect(mixedOnlineSession.systemInstruction).not.toContain(
        '绝密个人补偿细节'
      );
      expect(mixedOnlineSession.openingPrompt ?? '').not.toContain(
        '绝密离职与补偿记录'
      );
      expect(onlineProviderConnectSpy).toHaveBeenCalledTimes(1);
      await mixedOnlineSession.handle.close();

      // (d) 纯领域层 buildVoiceSystemInstruction 在线模式兜底：即便直接传入 localOnly 卡与书名/章名，也绝不外泄书名与章名
      const directOnlineInst = buildVoiceSystemInstruction(
        'doc_quiz',
        [secretBookCard],
        false,
        {
          transport: 'gemini_live',
          bookTitle: secretBookCard.bookTitle,
          chapterTitle: secretBookCard.chapterTitle,
          chapterCards: [secretBookCard],
        }
      );
      expect(directOnlineInst).not.toContain('绝密家庭财务备忘录');
      expect(directOnlineInst).not.toContain('绝密账户清单与沟通策略');
      expect(directOnlineInst).not.toContain('绝密私有正文内容');
    } finally {
      fetchSpy.mockRestore();
      await runtime.dispose();
    }
  });

  it('26. [v4.0] distillSingleChapter 拦截 localOnly 章节并支持 AbortSignal 取消；askAboutBookPassage 对 localOnly 段落 0 外发', async () => {
    const generateStructuredSpy = vi.fn(async () => ({
      title: '不应被调用',
      dimension: 'empathy' as const,
      sourceLabel: '测试',
      summary: '摘要',
      coreMechanism: '机制',
      commonPitfall: '误区',
      mantra: '口诀',
      exampleDialogue: '示范',
    }));
    const chatSpy = vi.fn(async () => '在线回答');

    const runtime = await createPrivacyRuntime({
      platform: 'web',
      createLLMProvider: () => ({
        id: 'mock-text-llm',
        chat: chatSpy,
        generateStructured:
          generateStructuredSpy as unknown as LLMProvider['generateStructured'],
        testConnection: async () => ({
          ok: true,
          latencyMs: 5,
          message: 'ok',
        }),
      }),
    });

    try {
      const ep = makeEndpoint({
        id: 'ep-text-v4',
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        capabilities: ['text'],
        isActive: true,
      });
      await runtime.endpointConfigStore.saveEndpoint(ep);
      await runtime.secretStore.setApiKey(ep.id, 'sk-v4-test-key');

      const privateChapterCard = makeKnowledgeCard({
        id: 'kb-priv-distill-1',
        title: '私密复盘章',
        bookId: 'book-priv-distill',
        bookTitle: '私密手稿',
        chapterId: 'book-priv-distill-ch-1',
        chapterIndex: 1,
        chapterTitle: '第一章 · 仅本机章节',
        rawSourceText: '这是仅本机保存的私密手稿原文，绝不可发往云端提炼。',
        localOnly: true,
      });
      await runtime.repository.knowledgeRepo.upsertItem(privateChapterCard);

      // (a) distillSingleChapter 拦截 localOnly 章节：0 次在线模型调用
      const blockedDistill =
        await runtime.services.knowledge.distillSingleChapter({
          bookId: 'book-priv-distill',
          chapterId: 'book-priv-distill-ch-1',
        });
      expect(blockedDistill.usedOnlineModel).toBe(false);
      expect(blockedDistill.updatedItems).toHaveLength(0);
      expect(blockedDistill.fallbackReason).toContain('仅本机使用');
      expect(generateStructuredSpy).not.toHaveBeenCalled();

      // (b) distillSingleChapter 支持 AbortSignal 立即中止
      const ac = new AbortController();
      ac.abort();
      await expect(
        runtime.services.knowledge.distillSingleChapter({
          bookId: 'book-nvc',
          chapterId: 'book-nvc-ch-1',
          signal: ac.signal,
        })
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(generateStructuredSpy).not.toHaveBeenCalled();

      // (c) askAboutBookPassage 对 localOnly 段落全程 0 外发，同时返回公开书架的跨书对比
      const localAsk = await runtime.services.knowledge.askAboutBookPassage({
        passage: '用观察、感受、需要、请求四要素来替代指责和评判。',
        action: 'compare',
        bookId: 'book-priv-distill',
        bookTitle: '私密手稿',
        cardId: privateChapterCard.id,
        localOnly: true,
      });
      expect(localAsk.usedOnlineModel).toBe(false);
      expect(localAsk.fallbackReason).toContain('仅本机使用');
      expect(chatSpy).not.toHaveBeenCalled();
      expect(localAsk.crossBookMatches.length).toBeGreaterThanOrEqual(1);
      expect(
        localAsk.crossBookMatches.every((m) => m.bookId !== 'book-priv-distill')
      ).toBe(true);
    } finally {
      await runtime.dispose();
    }
  });
});
