import fs from 'node:fs';
import path from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import {
  buildRedactedOnlineVoiceReviewPayload,
  calculateProsodyFromTranscript,
  estimateProsodyFromTranscript,
  isRealUserUtteranceText,
} from '../../src/application/voiceUseCases';
import { resolveVoiceRoutingDecision } from '../../src/domain/voiceSessionEngine';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
} from '../../src/bootstrap';
import {
  AdvisorResultSchema,
  KnowledgeDraftSchema,
  RoleplayReviewSchema,
  SearchKnowledgeToolArgsSchema,
  UpdateMasteryToolArgsSchema,
  VoiceTranscriptEntrySchema,
} from '../../src/domain/schemas';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import type { DialogueTurn } from '../../src/ports/coach';
import type {
  VoiceError,
  VoiceToolCall,
} from '../../src/ports/voiceProvider';
import {
  LocalOfflineCoach,
  OFFLINE_PRESET_IDS,
} from '../../src/infrastructure/ai/offlineCoach';
import {
  CONNECTION_PROBE_TEXT,
  LLMProviderError,
  OpenAICompatibleProvider,
  resolveChatCompletionsUrl,
} from '../../src/infrastructure/ai/openaiProvider';
import {
  buildAdvisorMessages,
  buildKnowledgeImportMessages,
  buildRoleplayReviewMessages,
  buildRoleplaySystemPrompt,
} from '../../src/infrastructure/ai/prompts';
import { parseStructuredJson } from '../../src/infrastructure/ai/structuredParser';
import { DeviceSpeechVoiceProvider } from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';
import {
  buildGeminiLiveWsUrl,
  DEFAULT_GEMINI_VOICE_TOOLS,
  GeminiLiveVoiceProvider,
  VoiceEndpointMismatchError,
  type VoiceWebSocket,
} from '../../src/infrastructure/voice/geminiLiveVoiceProvider';
import {
  NativeAudioBridge,
  detectAudioMimeFromBytes,
} from '../../src/infrastructure/voice/nativeAudioBridge';
import { TurnAudioVoiceProvider } from '../../src/infrastructure/voice/turnAudioVoiceProvider';
import { seedSampleKnowledgeItems } from '../helpers/sampleBooks';
import {
  AudioBridgeError,
  base64ToBytes,
  base64ToPcm16,
  buildPcmWavDataUri,
  bytesToBase64,
  concatPcm16Base64Chunks,
  createWavFromPcm16Base64,
  downsampleTo16kHz,
  float32ToPcm16,
  pcm16ToBase64,
  pcm16ToFloat32,
  WebAudioBridge,
  WebPcm24Player,
  type AudioBridge,
  type WebAudioBufferSourceLike,
  type WebAudioContextLike,
} from '../../src/infrastructure/voice/webAudioBridge';
import {
  tryLoadNativeAudio as tryLoadWebNativeAudio,
  tryLoadNativeSpeech as tryLoadWebNativeSpeech,
} from '../../src/platform/nativeModules.web';
import {
  createNativeVoiceClipRecorder,
  setVoiceClipRecorderOverride,
  type RecordedVoiceClip,
  type VoiceClipRecorderController,
} from '../../src/platform/voiceClipRecorder';
import {
  createWebVoiceClipRecorder,
  IDB_AUDIO_CLIP_SCHEME,
  loadWebAudioClipFromIndexedDb,
  MAX_INLINE_AUDIO_BYTES,
  type WebAudioElementLike,
  type WebMediaRecorderLike,
  type WebSpeechRecognitionLike,
} from '../../src/platform/voiceClipRecorder.web';
import {
  resetAppStoreForTests,
  useAppStore,
} from '../../src/state/useAppStore';

// ---------------------------------------------------------------------------
// 测试辅助：可控 MockWebSocket
// ---------------------------------------------------------------------------

class MockVoiceWebSocket implements VoiceWebSocket {
  readyState = 0; // CONNECTING
  readonly url: string;
  readonly sentRaw: string[] = [];
  closedWith: { code?: number; reason?: string } | null = null;

  onopen: ((event?: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose:
    | ((event: { code?: number; reason?: string; wasClean?: boolean }) => void)
    | null = null;

  constructor(url: string) {
    this.url = url;
  }

  send(data: string): void {
    this.sentRaw.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3; // CLOSED
    this.closedWith = { code, reason };
  }

  simulateOpen(): void {
    this.readyState = 1; // OPEN
    this.onopen?.({});
  }

  simulateServerJson(payload: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  simulateServerBinaryJson(payload: Record<string, unknown>): void {
    const encoded = new TextEncoder().encode(JSON.stringify(payload));
    this.onmessage?.({ data: encoded });
  }

  simulateClose(code: number, reason = ''): void {
    this.readyState = 3;
    this.onclose?.({ code, reason, wasClean: code === 1000 });
  }

  simulateError(): void {
    this.onerror?.({});
  }

  sentJson(): Array<Record<string, unknown>> {
    return this.sentRaw.map((raw) => JSON.parse(raw) as Record<string, unknown>);
  }
}

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

// ---------------------------------------------------------------------------
// 1. structuredParser 单元测试
// ---------------------------------------------------------------------------

describe('structuredParser', () => {
  const validReviewPayload = {
    scores: { empathy: 4, relaxation: 4, clarity: 5, boundary: 4 },
    highlights: ['能先共情接住情绪，再自然推进话题'],
    rewrites: [
      {
        original: '你周末一般干嘛？',
        improved: '看你聊咖啡挺开心的，周末是不是也爱找家安静的店发呆？',
        reason: '用观察猜想替代泛泛提问，降低接话门槛',
      },
    ],
    recommendedKnowledgeId: 'kb-3',
    recommendedReason: '巩固观察猜想与松弛感技巧',
  };

  it('可正确解析纯 JSON 并通过 Zod .strict() 校验', () => {
    const raw = JSON.stringify(validReviewPayload);
    const result = parseStructuredJson(raw, RoleplayReviewSchema);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.scores.clarity).toBe(5);
      expect(result.data.recommendedKnowledgeId).toBe('kb-3');
    }
  });

  it('可正确解析 Markdown 代码围栏 JSON（含前后说明文字）', () => {
    const raw = [
      '以下是本次对练的复盘结果：',
      '```json',
      JSON.stringify(validReviewPayload, null, 2),
      '```',
      '祝你继续保持松弛状态！',
    ].join('\n');

    const result = parseStructuredJson(raw, RoleplayReviewSchema);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.highlights).toHaveLength(1);
    }
  });

  it('遇到畸形 JSON 时优雅降级返回 { ok: false, rawText, reason }', () => {
    const raw = '```json\n{ "scores": { "empathy": 4, 坏掉的字段 }\n```';
    const result = parseStructuredJson(raw, RoleplayReviewSchema);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.rawText).toBe(raw);
      expect(result.reason).toContain('JSON');
    }
  });

  it('拦截未声明字段与越界分值（严格执行 .strict()）', () => {
    const withExtraField = JSON.stringify({
      ...validReviewPayload,
      bonusXp: 999,
    });
    const extraRes = parseStructuredJson(withExtraField, RoleplayReviewSchema);
    expect(extraRes.ok).toBe(false);
    if (!extraRes.ok) {
      expect(extraRes.reason).toContain('结构化字段校验未通过');
    }

    const outOfRange = JSON.stringify({
      ...validReviewPayload,
      scores: { empathy: 6, relaxation: 4, clarity: 5, boundary: 4 },
    });
    const rangeRes = parseStructuredJson(outOfRange, RoleplayReviewSchema);
    expect(rangeRes.ok).toBe(false);
  });

  it('可解析 AdvisorResultSchema 与 KnowledgeDraftSchema', () => {
    const draftRaw =
      '```\n' +
      JSON.stringify({
        title: '用具体观察替代泛泛夸赞',
        dimension: 'charm',
        sourceLabel: '我的笔记 · 沟通书摘',
        summary: '落到现场细节的夸赞更真诚且无压力。',
        coreMechanism: '具体细节证明你在认真倾听与观察。',
        commonPitfall: '只说“你真好”显得客套敷衍。',
        mantra: '夸具体细节，不夸空泛标签。',
        exampleDialogue: '“你今天挑的这家店光线特别舒服。”',
      }) +
      '\n```';

    const parsed = parseStructuredJson(draftRaw, KnowledgeDraftSchema);
    expect(parsed.ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. prompts 提示词红线与上下文注入测试
// ---------------------------------------------------------------------------

describe('prompts', () => {
  it('角色扮演系统提示词包含 1-3 句自然表达与禁 PUA 红线', () => {
    const prompt = buildRoleplaySystemPrompt({
      presetTitle: '咖啡厅初约 · 自然推拉与夸赞',
      presetDesc: '练习具体细节夸赞与松弛节奏',
      dimension: 'charm',
      opening: '这家店比照片里还安静呢。',
    });

    expect(prompt).toContain('1–3 句');
    expect(prompt).toContain('PUA');
    expect(prompt).toContain('松弛感');
    expect(prompt).toContain('咖啡厅初约');
  });

  it('军师提示词正确注入本地知识库片段与已确认的脱敏档案摘要', () => {
    const messages = buildAdvisorMessages({
      question: '对方说这周要加班，周末展览先改期，怎么回更自然？',
      intent: '体面撤掉压力并保留后续好感',
      confirmedProfileSummary: '偏好安静独立书店，不喜欢连续催问',
      knowledgeSnippets: [
        {
          id: 'kb-5',
          title: '课题分离与互惠压力释放',
          mantra: '我真诚递出温暖，也大方尊重你的节奏。',
          summary: '在对方低谷时撤掉压力更能建立信任。',
        },
      ],
    });

    expect(messages).toHaveLength(2);
    expect(messages[0]?.content).toContain('citedKnowledgeIds');
    expect(messages[1]?.content).toContain('kb-5');
    expect(messages[1]?.content).toContain('偏好安静独立书店');
  });

  it('复盘与笔记提炼提示词覆盖对应 Schema 约束', () => {
    const reviewMsgs = buildRoleplayReviewMessages({
      presetTitle: '安慰低落好友',
      history: [{ turnId: 't1', role: 'user', content: '听起来你最近确实绷得太紧了' }],
      knowledgeCatalog: [
        { id: 'kb-1', title: '非暴力沟通四要素', dimension: 'empathy', mantra: '先事实再感受' },
      ],
    });
    expect(reviewMsgs[0]?.content).toContain('original');
    expect(reviewMsgs[1]?.content).toContain('kb-1');

    const importMsgs = buildKnowledgeImportMessages({
      rawText: '沟通中先复述情绪，再讨论方案。',
      hintDimension: 'empathy',
    });
    expect(importMsgs[0]?.content).toContain('coreMechanism');
    expect(importMsgs[1]?.content).toContain('沟通中先复述情绪');
  });
});

// ---------------------------------------------------------------------------
// 3. OpenAICompatibleProvider 单元测试
// ---------------------------------------------------------------------------

describe('OpenAICompatibleProvider', () => {
  it('规范化主流兼容端点与 Gemini OpenAI 兼容层 URL', () => {
    expect(resolveChatCompletionsUrl('https://api.deepseek.com/v1/')).toBe(
      'https://api.deepseek.com/v1/chat/completions'
    );
    expect(
      resolveChatCompletionsUrl('https://dashscope.aliyuncs.com/compatible-mode/v1')
    ).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
    expect(
      resolveChatCompletionsUrl('https://generativelanguage.googleapis.com')
    ).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
    );
    expect(resolveChatCompletionsUrl('http://localhost:11434/v1')).toBe(
      'http://localhost:11434/v1/chat/completions'
    );
  });

  it('可正常完成 chat 与 generateStructured（支持免密本地 Ollama）', async () => {
    const capturedHeaders: Record<string, string>[] = [];
    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      capturedHeaders.push((init?.headers as Record<string, string>) ?? {});
      return createJsonResponse({
        choices: [
          {
            message: {
              content:
                '```json\n' +
                JSON.stringify({
                  citedKnowledgeIds: ['kb-5'],
                  facts: ['对方告知本周加班繁忙'],
                  inferences: ['对方当前精力较低需要空间'],
                  replies: {
                    steady: '这周辛苦了，先安心忙完好好歇歇。',
                    playful: '收到，本周电量全权批给工作和被窝。',
                    boundary: '理解，等你节奏松下来再告诉我。',
                  },
                  psychologyNote: '结合《课题分离》主动撤掉邀约压力。',
                  nextSignals: '若对方主动续约则顺势推进。',
                }) +
                '\n```',
            },
          },
        ],
      });
    });

    const provider = new OpenAICompatibleProvider({
      id: 'ep-ollama',
      baseUrl: 'http://localhost:11434/v1',
      model: 'qwen2.5:7b',
      requiresApiKey: false,
      fetchImpl: mockFetch,
    });

    const result = await provider.generateStructured(
      [{ role: 'user', content: '帮我拆解一下' }],
      AdvisorResultSchema
    );

    expect(result.citedKnowledgeIds).toEqual(['kb-5']);
    expect(capturedHeaders[0]?.Authorization).toBeUndefined();
  });

  it('401/403 精准归类为 UNAUTHORIZED 中文提示且绝不泄露 API Key', async () => {
    const secretKey = 'sk-super-secret-lumitalk-key-999';
    const mockFetch: typeof fetch = vi.fn(async () =>
      createJsonResponse({ error: { message: `Invalid key ${secretKey}` } }, 401)
    );

    const provider = new OpenAICompatibleProvider({
      id: 'ep-deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: secretKey,
      fetchImpl: mockFetch,
    });

    await expect(
      provider.chat([{ role: 'user', content: '你好' }])
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(LLMProviderError);
      const llmErr = err as LLMProviderError;
      expect(llmErr.info.code).toBe('UNAUTHORIZED');
      expect(llmErr.info.statusCode).toBe(401);
      expect(llmErr.info.message).toContain('鉴权失败');
      expect(llmErr.info.message).not.toContain(secretKey);
      return true;
    });
  });

  it('429 精准归类为 RATE_LIMITED 可重试中文错误', async () => {
    const mockFetch: typeof fetch = vi.fn(async () =>
      createJsonResponse({ error: { message: 'Rate limit exceeded' } }, 429)
    );

    const provider = new OpenAICompatibleProvider({
      id: 'ep-gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: 'gemini-2.5-flash',
      apiKey: 'AIzaSyFakeKeyForTestOnly',
      fetchImpl: mockFetch,
    });

    await expect(
      provider.chat([{ role: 'user', content: '测试' }])
    ).rejects.toSatisfy((err: unknown) => {
      const llmErr = err as LLMProviderError;
      expect(llmErr.info.code).toBe('RATE_LIMITED');
      expect(llmErr.info.retryable).toBe(true);
      expect(llmErr.info.message).toContain('429');
      return true;
    });
  });

  it('超时触发 TIMEOUT 中文错误，外部 AbortController 取消触发主动取消错误', async () => {
    const hangingFetch: typeof fetch = vi.fn(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        })
    );

    const provider = new OpenAICompatibleProvider({
      id: 'ep-timeout',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test',
      defaultTimeoutMs: 40,
      fetchImpl: hangingFetch,
    });

    // 1. 测试超时归类
    await expect(
      provider.chat([{ role: 'user', content: '超时测试' }])
    ).rejects.toSatisfy((err: unknown) => {
      const llmErr = err as LLMProviderError;
      expect(llmErr.info.code).toBe('TIMEOUT');
      expect(llmErr.aborted).toBe(false);
      expect(llmErr.info.message).toContain('超时');
      return true;
    });

    // 2. 测试外部主动取消
    const ac = new AbortController();
    const pending = provider.chat([{ role: 'user', content: '取消测试' }], {
      timeoutMs: 5_000,
      signal: ac.signal,
    });
    ac.abort();

    await expect(pending).rejects.toSatisfy((err: unknown) => {
      const llmErr = err as LLMProviderError;
      expect(llmErr.aborted).toBe(true);
      expect(llmErr.info.retryable).toBe(false);
      expect(llmErr.info.message).toContain('取消');
      return true;
    });
  });

  it('testConnection 仅发送固定探测文本且安全返回连通状态', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      capturedBodies.push(
        JSON.parse(String(init?.body)) as Record<string, unknown>
      );
      return createJsonResponse({
        choices: [{ message: { content: 'OK' } }],
      });
    });

    const provider = new OpenAICompatibleProvider({
      id: 'ep-probe',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-probe',
      fetchImpl: mockFetch,
    });

    const okResult = await provider.testConnection();
    expect(okResult.ok).toBe(true);
    expect(okResult.latencyMs).toBeGreaterThanOrEqual(0);
    expect(capturedBodies[0]?.messages).toEqual([
      { role: 'user', content: CONNECTION_PROBE_TEXT },
    ]);

    const failingProvider = new OpenAICompatibleProvider({
      id: 'ep-fail',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-fail',
      fetchImpl: vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    });

    const failResult = await failingProvider.testConnection();
    expect(failResult.ok).toBe(false);
    expect(failResult.errorCode).toBe('NETWORK_ERROR');
    expect(failResult.message).toContain('网络');
  });
});

// ---------------------------------------------------------------------------
// 4. OfflineCoach 零网络完整度测试
// ---------------------------------------------------------------------------

describe('OfflineCoach', () => {
  it('4 套离线剧本多轮推进、复盘与军师拆解全程零网络请求', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const coach = new LocalOfflineCoach();

    try {
      // 1. 验证全部 4 套离线预设均可多轮自然推进
      for (const presetId of OFFLINE_PRESET_IDS) {
        const history: DialogueTurn[] = [];
        const reply1 = await coach.replyRoleplay(
          presetId,
          history,
          '理解你这阵子挺辛苦的，咱们按舒服的节奏慢慢聊。'
        );
        expect(reply1.length).toBeGreaterThan(8);

        history.push({
          turnId: 't1',
          role: 'user',
          content: '理解你这阵子挺辛苦的，咱们按舒服的节奏慢慢聊。',
        });
        history.push({ turnId: 't1-a', role: 'assistant', content: reply1 });

        const reply2 = await coach.replyRoleplay(
          presetId,
          history,
          '你平时周末一般都干嘛呀？'
        );
        expect(reply2.length).toBeGreaterThan(8);
        expect(reply2).not.toBe(reply1);

        history.push({
          turnId: 't2',
          role: 'user',
          content: '你平时周末一般都干嘛呀？',
        });

        // 2. 验证复盘报告严格通过 RoleplayReviewSchema 且原句来自用户真实发言
        const review = await coach.reviewRoleplay(presetId, history);
        expect(() => RoleplayReviewSchema.parse(review)).not.toThrow();
        expect(review.rewrites.length).toBeGreaterThan(0);
        for (const rw of review.rewrites) {
          const existsInUserTurns = history.some(
            (turn) => turn.role === 'user' && turn.content.includes(rw.original)
          );
          expect(existsInUserTurns).toBe(true);
        }
      }

      // 3. 验证离线军师深度结合知识库片段并严格通过 AdvisorResultSchema
      const advice = await coach.advise({
        question: '她刚说这周要加班，周末看展要推后，怎么回比较松弛？',
        intent: '不施压且保留后续见面机会',
        knowledgeSnippets: [
          {
            id: 'kb-5',
            title: '课题分离与互惠压力释放',
            mantra: '我真诚递出温暖，也大方尊重你的节奏。',
            summary: '撤掉压力更能赢得安全感。',
          },
          {
            id: 'kb-user-1',
            title: '松弛感与不追问',
            mantra: '我真诚发出邀请，也大方接纳你的节奏。',
            summary: '对方忙碌时保持自身节奏。',
          },
        ],
      });

      expect(() => AdvisorResultSchema.parse(advice)).not.toThrow();
      expect(advice.citedKnowledgeIds).toEqual(['kb-5', 'kb-user-1']);
      expect(advice.psychologyNote).toContain('课题分离与互惠压力释放');
      expect(advice.replies.steady.length).toBeGreaterThan(5);
      expect(advice.replies.playful.length).toBeGreaterThan(5);
      expect(advice.replies.boundary.length).toBeGreaterThan(5);

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// 5. GeminiLiveVoiceProvider 全链路 Mock WebSocket 测试
// ---------------------------------------------------------------------------

describe('GeminiLiveVoiceProvider', () => {
  it('正确构造官网与自定义中转 WebSocket 地址', () => {
    expect(buildGeminiLiveWsUrl({ apiKey: 'test-key' })).toBe(
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=test-key'
    );

    expect(
      buildGeminiLiveWsUrl({
        wsBaseUrl: 'https://relay.lumitalk.local',
        apiKey: 'k1',
      })
    ).toBe(
      'wss://relay.lumitalk.local/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=k1'
    );
  });

  it('完整跑通建连 setup、发送 16kHz 音频、收 24kHz 音频/转写、双工具调用与回传、打断与关闭', async () => {
    let createdSocket: MockVoiceWebSocket | null = null;
    const onInterruptHook = vi.fn();

    const provider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaTestLiveKey',
      model: 'gemini-live-2.5-flash',
      onInterrupt: onInterruptHook,
      webSocketFactory: (url) => {
        createdSocket = new MockVoiceWebSocket(url);
        queueMicrotask(() => createdSocket?.simulateOpen());
        return createdSocket;
      },
    });

    const audioChunksOut: string[] = [];
    const transcripts: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    const toolCalls: VoiceToolCall[] = [];
    const errors: VoiceError[] = [];

    const handle = await provider.connect({
      systemInstruction: '你是晴语语音教练，保持松弛自然，1-3句回复。',
      tools: [],
      onAudioOut: (pcm) => audioChunksOut.push(pcm),
      onTranscript: (role, text) => transcripts.push({ role, text }),
      onToolCall: (call) => toolCalls.push(call),
      onError: (err) => errors.push(err),
    });

    expect(handle.transport).toBe('gemini_live');
    expect(createdSocket).not.toBeNull();
    const ws = createdSocket!;

    // 1. 校验建连首帧 setup 协议结构
    const sentAfterConnect = ws.sentJson();
    expect(sentAfterConnect).toHaveLength(1);
    const setupFrame = sentAfterConnect[0]!.setup as Record<string, unknown>;
    expect(setupFrame.model).toBe('models/gemini-live-2.5-flash');
    expect(
      (setupFrame.generationConfig as Record<string, unknown>)
        .responseModalities
    ).toEqual(['AUDIO']);
    expect(
      (
        (setupFrame.systemInstruction as { parts: Array<{ text: string }> })
          .parts[0]
      )?.text
    ).toContain('晴语语音教练');
    const declaredList = (
      setupFrame.tools as Array<{
        functionDeclarations: Array<{
          name: string;
          parameters: { properties?: Record<string, unknown>; required?: string[] };
        }>;
      }>
    )[0]!.functionDeclarations;
    const declaredTools = declaredList.map((d) => d.name);
    expect(declaredTools).toContain('search_knowledge_base');
    expect(declaredTools).toContain('update_mastery');

    // 校验工具参数声明与领域层 .strict() Schema 完全对齐（limit 而非 topK；仅 knowledge_id 与 mastery）
    const searchDecl = declaredList.find((d) => d.name === 'search_knowledge_base')!;
    expect(Object.keys(searchDecl.parameters.properties ?? {}).sort()).toEqual([
      'limit',
      'query',
    ]);
    const masteryDecl = declaredList.find((d) => d.name === 'update_mastery')!;
    expect(Object.keys(masteryDecl.parameters.properties ?? {}).sort()).toEqual([
      'knowledge_id',
      'mastery',
    ]);
    expect(DEFAULT_GEMINI_VOICE_TOOLS).toHaveLength(2);

    // 2. 校验 16kHz PCM 流式发送
    handle.sendAudioChunk('AAAAAQID');
    const audioFrame = ws.sentJson()[1]!.realtimeInput as {
      mediaChunks: Array<{ mimeType: string; data: string }>;
    };
    expect(audioFrame.mediaChunks[0]).toEqual({
      mimeType: 'audio/pcm;rate=16000',
      data: 'AAAAAQID',
    });

    // 3. 模拟服务端发回 search_knowledge_base 与 update_mastery 工具调用（严格匹配 Schema）
    const searchArgs = SearchKnowledgeToolArgsSchema.parse({
      query: '加班推辞邀约 怎么回更松弛',
      limit: 3,
    });
    const masteryArgs = UpdateMasteryToolArgsSchema.parse({
      knowledge_id: 'kb-1',
      mastery: 'mastered',
    });
    ws.simulateServerJson({
      toolCall: {
        functionCalls: [
          {
            id: 'fc-1',
            name: 'search_knowledge_base',
            args: searchArgs,
          },
          {
            id: 'fc-2',
            name: 'update_mastery',
            args: masteryArgs,
          },
        ],
      },
    });
    await Promise.resolve();

    expect(toolCalls).toEqual([
      {
        id: 'fc-1',
        name: 'search_knowledge_base',
        args: { query: '加班推辞邀约 怎么回更松弛', limit: 3 },
      },
      {
        id: 'fc-2',
        name: 'update_mastery',
        args: { knowledge_id: 'kb-1', mastery: 'mastered' },
      },
    ]);

    // 4. 回传 toolResponse
    handle.sendToolResponse('fc-1', 'search_knowledge_base', {
      items: [{ id: 'kb-5', title: '课题分离与互惠压力释放' }],
    });
    handle.sendToolResponse('fc-2', 'update_mastery', { updated: true });

    const sentToolFrames = ws.sentJson().slice(2, 4);
    expect(sentToolFrames[0]!.toolResponse).toEqual({
      functionResponses: [
        {
          id: 'fc-1',
          name: 'search_knowledge_base',
          response: {
            items: [{ id: 'kb-5', title: '课题分离与互惠压力释放' }],
          },
        },
      ],
    });
    expect(sentToolFrames[1]!.toolResponse).toEqual({
      functionResponses: [
        {
          id: 'fc-2',
          name: 'update_mastery',
          response: { updated: true },
        },
      ],
    });

    // 5. 模拟服务端发回 24kHz 音频帧与双端转写（含二进制 Uint8Array 帧兼容，并以 turnComplete 结束本轮）
    ws.simulateServerBinaryJson({
      serverContent: {
        inputTranscription: { text: '她这周加班说看展改期，我怎么回更自然？' },
        outputTranscription: { text: '结合《课题分离》，主动撤掉邀约压力最加分。' },
        modelTurn: {
          parts: [
            {
              inlineData: {
                mimeType: 'audio/pcm;rate=24000',
                data: 'PCM24_BASE64_CHUNK',
              },
            },
          ],
        },
        turnComplete: true,
      },
    });
    await Promise.resolve();

    expect(audioChunksOut).toEqual(['PCM24_BASE64_CHUNK']);
    expect(transcripts).toEqual([
      { role: 'user', text: '她这周加班说看展改期，我怎么回更自然？' },
      { role: 'assistant', text: '结合《课题分离》，主动撤掉邀约压力最加分。' },
    ]);

    // 6. 打断与主动关闭
    handle.interrupt();
    expect(onInterruptHook).toHaveBeenCalledTimes(1);
    expect(ws.sentJson().at(-1)).toEqual({
      clientContent: { turns: [], turnComplete: true },
    });

    await handle.close();
    expect(ws.closedWith?.code).toBe(1000);
    expect(errors).toHaveLength(0);
  });

  it('收到 serverContent.turnComplete 时按序先派发音频/转写，再触发 onTurnComplete 回调', async () => {
    let socket: MockVoiceWebSocket | null = null;
    const events: string[] = [];

    const provider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaTurnCompleteKey',
      providerId: 'gemini-live',
      webSocketFactory: (url) => {
        socket = new MockVoiceWebSocket(url);
        queueMicrotask(() => socket?.simulateOpen());
        return socket;
      },
    });

    const handle = await provider.connect({
      systemInstruction: '测试回合边界',
      tools: [],
      onAudioOut: () => events.push('audio'),
      onTranscript: (role) => events.push(`transcript:${role}`),
      onTurnComplete: () => events.push('turnComplete'),
      onToolCall: () => {},
      onError: () => {},
    });

    socket!.simulateServerJson({
      serverContent: {
        outputTranscription: { text: '这一句说得很自然！' },
        modelTurn: {
          parts: [
            {
              inlineData: {
                mimeType: 'audio/pcm;rate=24000',
                data: pcm16ToBase64(new Int16Array([100, -100, 200, -200])),
              },
            },
          ],
        },
        turnComplete: true,
      },
    });
    await Promise.resolve();

    expect(events).toEqual(['transcript:assistant', 'audio', 'turnComplete']);
    await handle.close();
  });

  it('精准映射 429 限流、鉴权失败与异常断连为清晰中文错误', async () => {
    const runCloseScenario = async (closeCode: number, reason: string) => {
      let socket: MockVoiceWebSocket | null = null;
      const errors: VoiceError[] = [];

      const provider = new GeminiLiveVoiceProvider({
        apiKey: 'AIzaTestKey',
        webSocketFactory: (url) => {
          socket = new MockVoiceWebSocket(url);
          queueMicrotask(() => socket?.simulateOpen());
          return socket;
        },
      });

      await provider.connect({
        systemInstruction: '测试',
        tools: [],
        onAudioOut: () => {},
        onTranscript: () => {},
        onToolCall: () => {},
        onError: (err) => errors.push(err),
      });

      socket!.simulateClose(closeCode, reason);
      return errors;
    };

    const rateErrors = await runCloseScenario(4029, 'RESOURCE_EXHAUSTED quota 429');
    expect(rateErrors[0]?.code).toBe('RATE_LIMITED');
    expect(rateErrors[0]?.message).toContain('429');

    const authErrors = await runCloseScenario(1008, 'API key not valid');
    expect(authErrors[0]?.code).toBe('UNAUTHORIZED');
    expect(authErrors[0]?.message).toContain('鉴权失败');

    const dropErrors = await runCloseScenario(1006, 'abnormal closure');
    expect(dropErrors[0]?.code).toBe('DISCONNECTED');
    expect(dropErrors[0]?.message).toContain('已断开');
  });

  it('协议与主机防线拦截非 Gemini 供应商连向 Google，并拦截非法 wsBaseUrl 协议', async () => {
    const wsFactory = vi.fn(() => {
      throw new Error('绝不应尝试建立 WebSocket 连接');
    });

    const deepseekProvider = new GeminiLiveVoiceProvider({
      apiKey: 'sk-deepseek-key',
      providerId: 'deepseek',
      webSocketFactory: wsFactory,
    });
    const errors1: VoiceError[] = [];
    await expect(
      deepseekProvider.connect({
        systemInstruction: '测试',
        tools: [],
        onAudioOut: () => {},
        onTranscript: () => {},
        onToolCall: () => {},
        onError: (err) => errors1.push(err),
      })
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(VoiceEndpointMismatchError);
      expect((err as VoiceEndpointMismatchError).code).toBe(
        'VOICE_ENDPOINT_MISMATCH'
      );
      return true;
    });
    expect(errors1[0]?.code).toBe('VOICE_ENDPOINT_MISMATCH');
    expect(wsFactory).not.toHaveBeenCalled();

    const badProtocolProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaTestKey',
      providerId: 'gemini-live',
      wsBaseUrl: 'ftp://evil.example.com/ws',
      webSocketFactory: wsFactory,
    });
    await expect(
      badProtocolProvider.connect({
        systemInstruction: '测试',
        tools: [],
        onAudioOut: () => {},
        onTranscript: () => {},
        onToolCall: () => {},
        onError: () => {},
      })
    ).rejects.toBeInstanceOf(VoiceEndpointMismatchError);
    expect(wsFactory).not.toHaveBeenCalled();
  });

  it('兼容旧版 Live 2.5 的 sendTextTurn、updateContext 与 onDisconnect 回调', async () => {
    let socket: MockVoiceWebSocket | null = null;
    const transcripts: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    const disconnects: Array<string | undefined> = [];

    const provider = new GeminiLiveVoiceProvider({
      apiKey: 'fixture-legacy',
      model: 'gemini-2.5-flash-native-audio-latest',
      providerId: 'gemini-live',
      webSocketFactory: (url) => {
        socket = new MockVoiceWebSocket(url);
        queueMicrotask(() => socket?.simulateOpen());
        return socket;
      },
    });

    const handle = await provider.connect({
      systemInstruction: '初始文档上下文',
      tools: [],
      onAudioOut: () => {},
      onTranscript: (role, text) => transcripts.push({ role, text }),
      onToolCall: () => {},
      onError: () => {},
      onDisconnect: (reason) => disconnects.push(reason),
    });

    await handle.sendTextTurn?.('请问我刚才那句如何更松弛？');
    await handle.sendTextTurn?.('   ');
    await handle.updateContext?.('新文档：清晨喝茶的专注练习');

    const sent = socket!.sentJson();
    expect(sent).toHaveLength(3); // setup + sendTextTurn + updateContext
    expect(sent[1]).toEqual({
      clientContent: {
        turns: [
          {
            role: 'user',
            parts: [{ text: '请问我刚才那句如何更松弛？' }],
          },
        ],
        turnComplete: true,
      },
    });
    expect(
      (
        (
          sent[2]!.clientContent as {
            turns: Array<{ parts: Array<{ text: string }> }>;
          }
        ).turns[0]!.parts[0]!.text
      )
    ).toContain('清晨喝茶');
    expect(transcripts).toEqual([
      { role: 'user', text: '请问我刚才那句如何更松弛？' },
    ]);

    socket!.simulateClose(1006, 'network_drop');
    expect(disconnects).toEqual(['network_drop']);
  });
});

// ---------------------------------------------------------------------------
// 6. TurnAudioVoiceProvider 与 DeviceSpeechVoiceProvider 通道测试
// ---------------------------------------------------------------------------

describe('TurnAudioVoiceProvider & DeviceSpeechVoiceProvider', () => {
  it('TurnAudioVoiceProvider 缓冲多段音频仅在 commitUtterance 发 1 次请求、保留用户转写并完成工具调用与 TTS 输出', async () => {
    const spokenTexts: string[] = [];
    let fetchRound = 0;

    const mockFetch: typeof fetch = vi.fn(async () => {
      fetchRound += 1;
      if (fetchRound === 1) {
        return createJsonResponse({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '【用户转写】帮我查一下非暴力沟通怎么说更温和',
                  },
                  {
                    functionCall: {
                      name: 'search_knowledge_base',
                      args: { query: '非暴力沟通' },
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      return createJsonResponse({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: '结合你的知识库《非暴力沟通四要素》，先陈述事实再说出感受。',
                },
              ],
            },
          },
        ],
      });
    });

    const provider = new TurnAudioVoiceProvider({
      apiKey: 'AIzaTurnTest',
      providerId: 'gemini-live',
      fetchImpl: mockFetch,
      tts: {
        speak: (text) => {
          spokenTexts.push(text);
        },
        stop: () => {},
      },
    });

    const transcripts: Array<{ role: string; text: string }> = [];
    const receivedCalls: VoiceToolCall[] = [];

    const handle = await provider.connect({
      systemInstruction: '你是 Expo Go 分段音频教练',
      tools: [],
      onAudioOut: () => {},
      onTranscript: (role, text) => transcripts.push({ role, text }),
      onToolCall: (call) => {
        receivedCalls.push(call);
        handle.sendToolResponse(call.id, call.name, {
          items: [{ id: 'kb-1', title: '非暴力沟通四要素' }],
        });
      },
      onError: (err) => {
        throw new Error(`不应触发错误: ${err.message}`);
      },
    });

    expect(handle.transport).toBe('turn_audio');
    // 连续发送 3 个音频块：只缓冲，绝不发 HTTP 请求
    handle.sendAudioChunk(pcm16ToBase64(new Int16Array([0, 1200, -1200, 500])));
    handle.sendAudioChunk(pcm16ToBase64(new Int16Array([300, -300, 600, -600])));
    handle.sendAudioChunk(pcm16ToBase64(new Int16Array([900, -900, 100, -100])));
    expect(mockFetch).toHaveBeenCalledTimes(0);

    // 整段提交后发起 1 次主请求 + 1 次工具回调请求
    await handle.commitUtterance?.();

    await vi.waitFor(() => {
      expect(spokenTexts).toHaveLength(1);
    });

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(receivedCalls).toHaveLength(1);
    expect(receivedCalls[0]?.name).toBe('search_knowledge_base');
    // 必须先回调用户转写，再回调教练回复
    expect(transcripts).toHaveLength(2);
    expect(transcripts[0]).toEqual({
      role: 'user',
      text: '帮我查一下非暴力沟通怎么说更温和',
    });
    expect(transcripts[1]?.role).toBe('assistant');
    expect(transcripts[1]?.text).toContain('非暴力沟通四要素');

    // 支持 sendTextTurn 直接发送文字轮次
    await handle.sendTextTurn?.('那如果对方很忙呢？');
    expect(transcripts[2]).toEqual({
      role: 'user',
      text: '那如果对方很忙呢？',
    });
    await handle.close();
  });

  it('TurnAudioVoiceProvider 收到 M4A(ftyp/audio/mp4) 与 AAC 直接以原始格式发送绝不包 WAV 头，且缺真实用户转写时严禁伪造占位发言', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      capturedBodies.push(
        JSON.parse(String(init?.body)) as Record<string, unknown>
      );
      // 模拟模型未返回「【用户转写】」直接回复，严禁伪造「（语音发言）」
      return createJsonResponse({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: '听起来你很在意对方的节奏，试着用更松弛的一句话表达。',
                },
              ],
            },
          },
        ],
      });
    });

    const provider = new TurnAudioVoiceProvider({
      apiKey: 'AIzaTurnM4aKey',
      providerId: 'gemini-live',
      fetchImpl: mockFetch,
      tts: { speak: () => {}, stop: () => {} },
    });

    const transcripts: Array<{ role: string; text: string }> = [];
    const handle = await provider.connect({
      systemInstruction: '你是分段音频教练',
      tools: [],
      onAudioOut: () => {},
      onTranscript: (role, text) => transcripts.push({ role, text }),
      onToolCall: () => {},
      onError: (err) => {
        throw new Error(`不应报错: ${err.message}`);
      },
    });

    // 1. 真实 M4A 魔数（offset 4 = "ftyp"）
    const m4aBytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20,
      0x00, 0x00, 0x00, 0x00,
    ]);
    const m4aB64 = bytesToBase64(m4aBytes);
    expect(detectAudioMimeFromBytes(m4aBytes)).toBe('audio/mp4');

    handle.sendAudioChunk(m4aB64, 'audio/mp4');
    await handle.commitUtterance?.();

    const firstContents = capturedBodies[0]!.contents as Array<{
      role: string;
      parts: Array<{ inline_data?: { mime_type: string; data: string } }>;
    }>;
    const inline1 = firstContents[0]!.parts[0]!.inline_data!;
    expect(inline1.mime_type).toBe('audio/mp4');
    expect(inline1.data).toBe(m4aB64);
    const decoded1 = base64ToBytes(inline1.data);
    expect(String.fromCharCode(...decoded1.slice(0, 4))).not.toBe('RIFF');
    expect(String.fromCharCode(...decoded1.slice(4, 8))).toBe('ftyp');

    // 缺少真实用户转写时，绝不回调 role='user' 的「（语音发言）」占位文本！
    expect(transcripts.filter((t) => t.role === 'user')).toHaveLength(0);
    expect(transcripts).toHaveLength(1);
    expect(transcripts[0]?.role).toBe('assistant');

    // 2. 即使调用方漏传 mimeType，仅凭 ftyp 魔数也必须识别为 audio/mp4 且绝不包 WAV 头
    handle.sendAudioChunk(m4aB64);
    await handle.commitUtterance?.();
    const secondContents = capturedBodies[1]!.contents as Array<{
      role: string;
      parts: Array<{ inline_data?: { mime_type: string; data: string } }>;
    }>;
    const lastUserTurn2 = secondContents.at(-1)!;
    expect(lastUserTurn2.parts[0]!.inline_data!.mime_type).toBe('audio/mp4');
    expect(lastUserTurn2.parts[0]!.inline_data!.data).toBe(m4aB64);

    // 3. 显式 audio/aac 不包 WAV 头
    const aacBytes = new Uint8Array([0xff, 0xf1, 0x50, 0x80, 0x01, 0x1f, 0xfc]);
    const aacB64 = bytesToBase64(aacBytes);
    handle.sendAudioChunk(aacB64, 'audio/aac');
    await handle.commitUtterance?.();
    const thirdContents = capturedBodies[2]!.contents as Array<{
      role: string;
      parts: Array<{ inline_data?: { mime_type: string; data: string } }>;
    }>;
    expect(thirdContents.at(-1)!.parts[0]!.inline_data!.mime_type).toBe(
      'audio/aac'
    );
    expect(thirdContents.at(-1)!.parts[0]!.inline_data!.data).toBe(aacB64);

    await handle.close();
  });

  it('DeviceSpeechVoiceProvider 全程零网络且支持朗读、离线演练、文档上下文回应与防空输入', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const spoken: string[] = [];
    const stopSpy = vi.fn();

    try {
      const provider = new DeviceSpeechVoiceProvider({
        presetId: 'preset-comfort',
        openingPrompt: '欢迎来到无网语音伴学，请按自己的节奏开口练习。',
        speechAdapter: {
          speak: (text) => {
            spoken.push(text);
          },
          stop: stopSpy,
        },
      });

      const transcripts: Array<{ role: string; text: string }> = [];
      const handle = await provider.connect({
        systemInstruction: '离线兜底',
        tools: [],
        onAudioOut: () => {},
        onTranscript: (role, text) => transcripts.push({ role, text }),
        onToolCall: () => {},
        onError: () => {},
      });

      expect(handle.transport).toBe('device_speech');
      expect(spoken[0]).toContain('无网语音伴学');

      // 空输入严禁代填假发言
      const emptyReply = await handle.submitSpokenText('   ');
      expect(emptyReply).toBe('');
      expect(transcripts).toHaveLength(1);

      const reply = await handle.submitSpokenText('听起来你最近确实绷得太紧了');
      expect(reply.length).toBeGreaterThan(5);
      expect(spoken).toHaveLength(2);
      expect(transcripts.some((t) => t.role === 'user')).toBe(true);

      // 切换到具体文档《清晨喝茶》后，回复必须围绕清晨喝茶而非慢热破冰
      await handle.updateContext?.(
        [
          '当前模式：当前文档语音抽查（doc_quiz）。',
          '【当前载入知识】ID=kb-tea | 维度=阳光心态 | 标题=清晨喝茶',
          '摘要：每天早晨用十分钟静心喝一杯热茶，帮大脑从容进入一天节奏。',
          '落地口诀：先喝一口热茶，再决定今天的节奏。',
          '核心机制：通过嗅觉与温热感官锚定当下，减少清晨焦虑。',
          '示范表达：“我早上会先泡一杯热乌龙，喝完再看手机消息。”',
        ].join('\n')
      );
      await handle.sendTextTurn?.('我打算明天早上先泡杯热茶再看手机');
      const teaReply = transcripts.at(-1)?.text ?? '';
      expect(teaReply).toContain('清晨喝茶');
      expect(teaReply).toContain('[教练提示：');
      expect(teaReply).not.toContain('慢热');
      expect(teaReply).not.toContain('聚会');

      // 检测离线真实微纠偏：多口头禅发言给出真实口头禅纠偏提示（零虚假评分）
      await handle.sendTextTurn?.('那个就是说然后我其实吧有点紧张');
      const fillerReply = transcripts.at(-1)?.text ?? '';
      expect(fillerReply).toContain('[教练提示：');
      expect(fillerReply).toContain('口头禅');

      handle.interrupt();
      expect(stopSpy).toHaveBeenCalledTimes(1);

      await handle.close();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// 7. WebAudioBridge 与 NativeAudioBridge 测试
// ---------------------------------------------------------------------------

describe('webAudioBridge & nativeAudioBridge', () => {
  it('WebAudioBridge 在麦克风权限被拒或设备不可用时抛 MIC_PERMISSION_DENIED', async () => {
    const deniedBridge = new WebAudioBridge({
      microphone: {
        getUserMedia: async () => {
          throw new Error('NotAllowedError: Permission denied');
        },
      },
    });

    await expect(deniedBridge.startCapture(() => {})).rejects.toSatisfy(
      (err: unknown) => {
        expect(err).toBeInstanceOf(AudioBridgeError);
        expect((err as AudioBridgeError).code).toBe('MIC_PERMISSION_DENIED');
        return true;
      }
    );
  });

  it('NativeAudioBridge 支持权限拒绝对齐 MIC_PERMISSION_DENIED、录音转 Base64 提交、播放与打断清理，且 Web 加载器返回 null', async () => {
    expect(tryLoadWebNativeAudio()).toBeNull();
    expect(tryLoadWebNativeSpeech()).toBeNull();

    // 1. 权限被拒必须抛 MIC_PERMISSION_DENIED
    const deniedNative = new NativeAudioBridge({
      audioModule: {
        requestRecordingPermissionsAsync: async () => ({ granted: false }),
      },
    });
    await expect(deniedNative.startCapture(() => {})).rejects.toSatisfy(
      (err: unknown) => {
        expect(err).toBeInstanceOf(AudioBridgeError);
        expect((err as AudioBridgeError).code).toBe('MIC_PERMISSION_DENIED');
        return true;
      }
    );

    // 2. 授权成功：录音 -> stopCapture 读取 Base64 -> sendAudioChunk + commitUtterance -> 播放与打断
    const stopRecorderSpy = vi.fn(async () => {});
    const recordSpy = vi.fn();
    const prepareSpy = vi.fn(async () => {});
    const playerPlaySpy = vi.fn();
    const playerPauseSpy = vi.fn();
    const playerRemoveSpy = vi.fn();
    const speechSpeakSpy = vi.fn();
    const speechStopSpy = vi.fn(async () => {});

    class FakeNativeRecorder {
      uri: string | null = 'file:///tmp/utterance-1.m4a';
      prepareToRecordAsync = prepareSpy;
      record = recordSpy;
      stop = stopRecorderSpy;
    }

    const chunks: Array<{ data: string; mimeType?: string }> = [];
    const commitSpy = vi.fn();

    const nativeBridge = new NativeAudioBridge({
      audioModule: {
        requestRecordingPermissionsAsync: async () => ({ granted: true }),
        setAudioModeAsync: vi.fn(async () => {}),
        createAudioPlayer: () => ({
          play: playerPlaySpy,
          pause: playerPauseSpy,
          remove: playerRemoveSpy,
        }),
        AudioModule: {
          AudioRecorder: FakeNativeRecorder,
        },
      },
      speechModule: {
        speak: speechSpeakSpy,
        stop: speechStopSpy,
      },
      readUriAsBase64: async (uri) => {
        expect(uri).toBe('file:///tmp/utterance-1.m4a');
        return 'NATIVE_AUDIO_B64';
      },
    });

    await nativeBridge.startCapture(
      (b64, mimeType) => chunks.push({ data: b64, mimeType }),
      commitSpy
    );
    expect(prepareSpy).toHaveBeenCalledTimes(1);
    expect(recordSpy).toHaveBeenCalledTimes(1);

    const captured = await nativeBridge.stopCapture();
    expect(captured).toBe('NATIVE_AUDIO_B64');
    expect(stopRecorderSpy).toHaveBeenCalledTimes(1);
    expect(chunks).toEqual([{ data: 'NATIVE_AUDIO_B64', mimeType: 'audio/mp4' }]);
    expect(nativeBridge.lastCapturedMimeType).toBe('audio/mp4');
    expect(commitSpy).toHaveBeenCalledTimes(1);

    // 3. 验证 restartCapture 可干净重启第二轮录音，不受上轮实例残留影响
    await nativeBridge.restartCapture();
    expect(nativeBridge.isRecording).toBe(true);
    expect(prepareSpy).toHaveBeenCalledTimes(2);
    expect(recordSpy).toHaveBeenCalledTimes(2);
    await nativeBridge.stopCapture();
    expect(nativeBridge.isRecording).toBe(false);
    expect(chunks).toHaveLength(2);
    expect(commitSpy).toHaveBeenCalledTimes(2);

    nativeBridge.playAudioChunk(pcm16ToBase64(new Int16Array([100, -100])));
    expect(playerPlaySpy).toHaveBeenCalledTimes(1);
    await nativeBridge.speakText('你好，这是原生语音播报');
    expect(speechSpeakSpy).toHaveBeenCalledTimes(1);

    nativeBridge.interruptPlayback();
    expect(playerPauseSpy).toHaveBeenCalledTimes(1);
    expect(playerRemoveSpy).toHaveBeenCalledTimes(1);
    expect(speechStopSpy).toHaveBeenCalled();

    await nativeBridge.close();
  });
  it('PCM16 / Float32 / Base64 / 16kHz 重采样与 WAV 封装往返一致', () => {
    const original = new Float32Array([0, 0.5, -0.5, 1.0, -1.0]);
    const pcm16 = float32ToPcm16(original);
    const b64 = pcm16ToBase64(pcm16);
    const decodedPcm16 = base64ToPcm16(b64);
    const restored = pcm16ToFloat32(decodedPcm16);

    expect(decodedPcm16.length).toBe(original.length);
    for (let i = 0; i < original.length; i += 1) {
      expect(restored[i]).toBeCloseTo(original[i]!, 3);
    }

    const downsampled = downsampleTo16kHz(new Float32Array(480), 48_000, 16_000);
    expect(downsampled.length).toBe(160);

    const wavB64 = createWavFromPcm16Base64(b64, 16_000);
    const wavBytes = base64ToBytes(wavB64);
    expect(String.fromCharCode(...wavBytes.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wavBytes.slice(8, 12))).toBe('WAVE');
    expect(wavBytes.byteLength).toBe(44 + pcm16.byteLength);
  });

  it('concatPcm16Base64Chunks 与 buildPcmWavDataUri 正确合并 16kHz / 24kHz PCM 并生成合法 WAV Data URI 与准确时长及上限保护', () => {
    // 16kHz: 2 秒 = 32000 采样 = 64000 字节（拆为 2 块）
    const userChunkA = pcm16ToBase64(new Int16Array(16_000).fill(512));
    const userChunkB = pcm16ToBase64(new Int16Array(16_000).fill(-512));

    const merged16 = concatPcm16Base64Chunks([userChunkA, '', userChunkB]);
    expect(base64ToBytes(merged16).byteLength).toBe(64_000);

    const wav16 = buildPcmWavDataUri([userChunkA, userChunkB], 16_000);
    expect(wav16).not.toBeNull();
    expect(wav16!.mimeType).toBe('audio/wav');
    expect(wav16!.durationSec).toBe(2);
    expect(wav16!.audioUri.startsWith('data:audio/wav;base64,')).toBe(true);

    const wav16Bytes = base64ToBytes(
      wav16!.audioUri.slice('data:audio/wav;base64,'.length)
    );
    const wav16View = new DataView(
      wav16Bytes.buffer,
      wav16Bytes.byteOffset,
      wav16Bytes.byteLength
    );
    expect(String.fromCharCode(...wav16Bytes.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wav16Bytes.slice(8, 12))).toBe('WAVE');
    expect(wav16View.getUint32(24, true)).toBe(16_000);
    expect(wav16View.getUint32(40, true)).toBe(64_000);
    expect(wav16Bytes.byteLength).toBe(44 + 64_000);

    // 24kHz: 3 秒 = 72000 采样 = 144000 字节（拆为 3 块）
    const aiChunk = pcm16ToBase64(new Int16Array(24_000).fill(256));
    const wav24 = buildPcmWavDataUri([aiChunk, aiChunk, aiChunk], 24_000);
    expect(wav24).not.toBeNull();
    expect(wav24!.durationSec).toBe(3);
    const wav24Bytes = base64ToBytes(
      wav24!.audioUri.slice('data:audio/wav;base64,'.length)
    );
    const wav24View = new DataView(
      wav24Bytes.buffer,
      wav24Bytes.byteOffset,
      wav24Bytes.byteLength
    );
    expect(wav24View.getUint32(24, true)).toBe(24_000);
    expect(wav24View.getUint32(40, true)).toBe(144_000);

    // 安全字节上限截断 + 2 字节对齐保护
    const capped = concatPcm16Base64Chunks([userChunkA, userChunkB], 1001);
    expect(base64ToBytes(capped).byteLength).toBe(1000);

    // 空输入或非法采样率返回 null
    expect(buildPcmWavDataUri([], 16_000)).toBeNull();
    expect(buildPcmWavDataUri(['   '], 16_000)).toBeNull();
    expect(buildPcmWavDataUri([userChunkA], 0)).toBeNull();
  });

  it('WebPcm24Player.interrupt() 立即停止并清空全部排队中的音频源', async () => {
    const stoppedSources: number[] = [];
    let sourceId = 0;

    const mockContext: WebAudioContextLike = {
      sampleRate: 24_000,
      currentTime: 1.0,
      state: 'running',
      destination: {},
      resume: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      createBuffer: (_ch, length) => {
        const data = new Float32Array(length);
        return { getChannelData: () => data };
      },
      createBufferSource: (): WebAudioBufferSourceLike => {
        const id = ++sourceId;
        return {
          buffer: null,
          onended: null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(() => {
            stoppedSources.push(id);
          }),
        };
      },
      createMediaStreamSource: vi.fn() as never,
      createScriptProcessor: vi.fn() as never,
    };

    const player = new WebPcm24Player({
      audioContextFactory: () => mockContext,
    });

    const sampleChunk = pcm16ToBase64(new Int16Array([100, -100, 200, -200]));
    player.enqueue(sampleChunk);
    player.enqueue(sampleChunk);
    expect(player.queuedSourceCount).toBe(2);

    player.interrupt();
    expect(player.queuedSourceCount).toBe(0);
    expect(stoppedSources).toEqual([1, 2]);

    await player.close();
  });
});

// ---------------------------------------------------------------------------
// 8. 按住说话录音元数据、跨平台录音回放引擎与 Store 闭环测试
// ---------------------------------------------------------------------------

describe('voiceClipRecorder, transcript audio metadata & PTT replay flow', () => {
  it('VoiceTranscriptEntrySchema 向后兼容旧转写并严格校验 audioUri / audioDurationSec / audioMimeType', () => {
    const legacyEntry = VoiceTranscriptEntrySchema.parse({
      role: 'user',
      text: '今天想练一下温和设边界的表达',
      timestamp: '2026-12-16T09:00:00.000Z',
    });
    expect(legacyEntry.audioUri).toBeUndefined();

    const withAudio = VoiceTranscriptEntrySchema.parse({
      role: 'user',
      text: '我先认真听完你的想法，再说说我的节奏。',
      timestamp: '2026-12-16T09:01:00.000Z',
      audioUri: 'data:audio/webm;base64,GkXfo59ChoEBQveBAULygQ==',
      audioDurationSec: 4,
      audioMimeType: 'audio/webm',
    });
    expect(withAudio.audioUri).toContain('data:audio/webm;base64,');
    expect(withAudio.audioDurationSec).toBe(4);
    expect(withAudio.audioMimeType).toBe('audio/webm');

    // 非法 MIME 与负数时长及未声明字段均被严格拦截
    expect(() =>
      VoiceTranscriptEntrySchema.parse({
        role: 'user',
        text: '测试',
        audioMimeType: 'audio/ogg',
      })
    ).toThrow();
    expect(() =>
      VoiceTranscriptEntrySchema.parse({
        role: 'user',
        text: '测试',
        audioDurationSec: -2,
      })
    ).toThrow();
    expect(() =>
      VoiceTranscriptEntrySchema.parse({
        role: 'user',
        text: '测试',
        unknownField: 123,
      })
    ).toThrow();
  });

  it('Web voiceClipRecorder：权限拒绝抛 MIC_PERMISSION_DENIED；正常录音输出 Data URL + 实时转写 + 零轨道残留；互斥回放与教练重听', async () => {
    // 1. 权限被拒抛 MIC_PERMISSION_DENIED
    const deniedRecorder = createWebVoiceClipRecorder({
      getUserMedia: async () => {
        throw new Error('NotAllowedError');
      },
      MediaRecorderCtor: class {} as never,
    });
    await expect(deniedRecorder.startHoldRecording()).rejects.toSatisfy(
      (err: unknown) => {
        expect(err).toBeInstanceOf(AudioBridgeError);
        expect((err as AudioBridgeError).code).toBe('MIC_PERMISSION_DENIED');
        return true;
      }
    );

    // 2. 正常按住录音 + SpeechRecognition 实时转写 + 松开释放全部轨道
    let fakeNow = 10_000;
    const trackStopSpy = vi.fn();
    const interimHistory: string[] = [];
    const recHolder: { current: WebSpeechRecognitionLike | null } = {
      current: null,
    };
    const mediaRecHolder: { current: FakeWebMediaRecorder | null } = {
      current: null,
    };

    class FakeWebMediaRecorder implements WebMediaRecorderLike {
      state = 'inactive';
      mimeType: string;
      ondataavailable: ((e: { data?: { size: number; type?: string; arrayBuffer: () => Promise<ArrayBuffer> } | null }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: ((e?: unknown) => void) | null = null;

      static isTypeSupported(mime: string): boolean {
        return mime === 'audio/webm;codecs=opus';
      }

      constructor(_stream: unknown, opts?: { mimeType?: string }) {
        this.mimeType = opts?.mimeType ?? 'audio/webm';
        mediaRecHolder.current = this;
      }

      start(): void {
        this.state = 'recording';
      }

      stop(): void {
        this.state = 'inactive';
        const sampleBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02]);
        this.ondataavailable?.({
          data: {
            size: sampleBytes.byteLength,
            type: this.mimeType,
            arrayBuffer: async () => sampleBytes.buffer,
          },
        });
        this.onstop?.();
      }
    }

    class FakeSpeechRecognition implements WebSpeechRecognitionLike {
      lang = '';
      continuous = false;
      interimResults = false;
      onresult: WebSpeechRecognitionLike['onresult'] = null;
      onerror: WebSpeechRecognitionLike['onerror'] = null;
      onend: (() => void) | null = null;

      constructor() {
        recHolder.current = this;
      }

      start(): void {
        // ready
      }

      stop(): void {
        this.onend?.();
      }

      abort(): void {
        this.onend?.();
      }
    }

    const createdAudios: Array<{
      src?: string;
      playSpy: ReturnType<typeof vi.fn>;
      pauseSpy: ReturnType<typeof vi.fn>;
      instance: WebAudioElementLike;
    }> = [];

    class FakeAudio implements WebAudioElementLike {
      currentTime = 0;
      onended: (() => void) | null = null;
      onerror: ((e?: unknown) => void) | null = null;
      play = vi.fn(async () => {});
      pause = vi.fn();

      constructor(src?: string) {
        createdAudios.push({
          src,
          playSpy: this.play,
          pauseSpy: this.pause,
          instance: this,
        });
      }
    }

    const synthCancelSpy = vi.fn();
    const synthSpeakSpy = vi.fn();
    class FakeUtterance {
      lang = '';
      rate = 1;
      pitch = 1;
      onend: (() => void) | null = null;
      onerror: ((e?: unknown) => void) | null = null;
      constructor(public readonly text: string) {}
    }

    const webRecorder = createWebVoiceClipRecorder({
      getUserMedia: async () => ({
        getTracks: () => [{ stop: trackStopSpy }],
      }),
      MediaRecorderCtor: FakeWebMediaRecorder as never,
      SpeechRecognitionCtor: FakeSpeechRecognition,
      AudioCtor: FakeAudio,
      speechSynthesis: { cancel: synthCancelSpy, speak: synthSpeakSpy },
      SpeechSynthesisUtteranceCtor: FakeUtterance as never,
      now: () => fakeNow,
    });

    await webRecorder.startHoldRecording({
      onInterimTranscript: (text) => interimHistory.push(text),
    });
    expect(webRecorder.isRecording).toBe(true);
    expect(mediaRecHolder.current?.mimeType).toBe('audio/webm;codecs=opus');

    // 模拟浏览器实时吐出中文中间与定稿字幕
    recHolder.current?.onresult?.({
      results: {
        length: 1,
        0: { isFinal: false, length: 1, 0: { transcript: '我今天想练习' } },
      },
    });
    recHolder.current?.onresult?.({
      results: {
        length: 1,
        0: { isFinal: true, length: 1, 0: { transcript: '我今天想练习夸具体细节' } },
      },
    });
    expect(interimHistory).toEqual(['我今天想练习', '我今天想练习夸具体细节']);

    fakeNow = 14_200; // 4.2s -> 四舍五入 4 秒
    const clip = await webRecorder.stopHoldRecording();
    expect(webRecorder.isRecording).toBe(false);
    expect(trackStopSpy).toHaveBeenCalledTimes(1);
    expect(clip).not.toBeNull();
    expect(clip?.audioUri.startsWith('data:audio/webm;base64,')).toBe(true);
    expect(clip?.mimeType).toBe('audio/webm');
    expect(clip?.durationSec).toBe(4);
    expect(clip?.recognizedText).toBe('我今天想练习夸具体细节');

    // 3. 互斥回放：播放第二段录音自动暂停第一段
    await webRecorder.playAudioUri(clip!.audioUri);
    expect(createdAudios).toHaveLength(1);
    expect(createdAudios[0]?.playSpy).toHaveBeenCalledTimes(1);

    await webRecorder.playAudioUri('data:audio/webm;base64,AAAA');
    expect(createdAudios[0]?.pauseSpy).toHaveBeenCalledTimes(1);
    expect(createdAudios[1]?.playSpy).toHaveBeenCalledTimes(1);

    // 4. 重听教练回复自动停掉当前录音播放并调用 speechSynthesis
    const coachEndSpy = vi.fn();
    webRecorder.speakCoachText('你刚才抓住了现场细节，语气很自然。', {
      onEnded: coachEndSpy,
    });
    expect(createdAudios[1]?.pauseSpy).toHaveBeenCalledTimes(1);
    expect(synthSpeakSpy).toHaveBeenCalledTimes(1);
    const spokenUtterance = synthSpeakSpy.mock.calls[0]?.[0] as FakeUtterance;
    spokenUtterance.onend?.();
    expect(coachEndSpy).toHaveBeenCalledTimes(1);

    // 5. 取消录音安全释放麦克风且不产出音频
    await webRecorder.startHoldRecording();
    await webRecorder.cancelHoldRecording();
    expect(webRecorder.isRecording).toBe(false);
    expect(trackStopSpy).toHaveBeenCalledTimes(2);
    expect(await webRecorder.stopHoldRecording()).toBeNull();
  });

  it('Native voiceClipRecorder：expo-audio 按住录 .m4a、保留 file:// URI 并支持原生回放与 expo-speech 重听', async () => {
    const deniedNative = createNativeVoiceClipRecorder({
      audioModule: {
        requestRecordingPermissionsAsync: async () => ({ granted: false }),
      },
    });
    await expect(deniedNative.startHoldRecording()).rejects.toSatisfy(
      (err: unknown) => {
        expect(err).toBeInstanceOf(AudioBridgeError);
        expect((err as AudioBridgeError).code).toBe('MIC_PERMISSION_DENIED');
        return true;
      }
    );

    let fakeNow = 20_000;
    const stopRecSpy = vi.fn(async () => {});
    const playSpy = vi.fn();
    const pauseSpy = vi.fn();
    const removeSpy = vi.fn();
    const speechSpeakSpy = vi.fn();
    const speechStopSpy = vi.fn(async () => {});
    const statusCbHolder: {
      current: ((s: { didJustFinish?: boolean }) => void) | null;
    } = { current: null };

    class FakeExpoRecorder {
      uri: string | null = 'file:///cache/hold-clip-1.m4a';
      prepareToRecordAsync = vi.fn(async () => {});
      record = vi.fn();
      stop = stopRecSpy;
    }

    const nativeRecorder = createNativeVoiceClipRecorder({
      replayCache: 'file:///cache/',
      audioModule: {
        requestRecordingPermissionsAsync: async () => ({ granted: true }),
        setAudioModeAsync: vi.fn(async () => {}),
        createAudioPlayer: () => ({
          play: playSpy,
          pause: pauseSpy,
          remove: removeSpy,
          addListener: (_ev: string, cb: (s: { didJustFinish?: boolean }) => void) => {
            statusCbHolder.current = cb;
            return { remove: vi.fn() };
          },
        }),
        AudioModule: { AudioRecorder: FakeExpoRecorder },
      } as never,
      speechModule: {
        speak: speechSpeakSpy,
        stop: speechStopSpy,
      },
      readUriAsBase64: async () => 'AAAAGGZ0eXBNNEEg',
      now: () => fakeNow,
    });

    await nativeRecorder.startHoldRecording();
    fakeNow = 23_100;
    const clip = await nativeRecorder.stopHoldRecording();
    expect(stopRecSpy).toHaveBeenCalledTimes(1);
    expect(clip).toEqual({
      audioUri: 'file:///cache/hold-clip-1.m4a',
      audioBase64: 'AAAAGGZ0eXBNNEEg',
      mimeType: 'audio/mp4',
      durationSec: 3,
      recognizedText: '',
    });

    const onEndedSpy = vi.fn();
    await nativeRecorder.playAudioUri(clip!.audioUri, { onEnded: onEndedSpy });
    expect(playSpy).toHaveBeenCalledTimes(1);
    statusCbHolder.current?.({ didJustFinish: true });
    expect(onEndedSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledTimes(1);

    nativeRecorder.speakCoachText('原生端教练语音重听');
    expect(speechSpeakSpy).toHaveBeenCalledTimes(1);
    await nativeRecorder.stopAll();
    expect(speechStopSpy).toHaveBeenCalled();
  });

  it('voiceUseCases：recordUserUtterance 落库录音元数据、即时测算真实语速，且在线脱敏载荷严禁外发 audioUri', async () => {
    const repository = new IndexedDbRepository({
      dbName: `lumitalk_ptt_uc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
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
      clock: () => new Date('2026-12-16T09:30:00.000Z'),
    });
    await runtime.initialize();

    try {
      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        loadedKnowledgeIds: ['kb-1'],
        transport: 'device_speech',
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });
      expect(started.session.prosody).toBeNull();

      // 落库带真实录音 URI 与 5 秒时长的用户发言，应立即测算出真实语速与松弛度
      const appended = await runtime.services.voice.recordUserUtterance({
        sessionId: started.session.id,
        text: '先说出我看到的客观事实，再温和表达我的感受和期待。',
        audioUri: 'data:audio/webm;base64,GkXfo59ChoEB',
        audioDurationSec: 5,
        audioMimeType: 'audio/webm',
        durationSec: 8,
      });

      expect(appended.entry.audioUri).toBe('data:audio/webm;base64,GkXfo59ChoEB');
      expect(appended.entry.audioDurationSec).toBe(5);
      expect(appended.entry.audioMimeType).toBe('audio/webm');
      expect(appended.prosody).not.toBeNull();
      expect(appended.prosody!.wordsPerMin).toBeGreaterThan(150);

      // 确认已真实落库 voice_sessions
      const persisted = await repository.voiceRepo.getSession(started.session.id);
      expect(persisted?.transcript).toHaveLength(1);
      expect(persisted?.transcript[0]?.audioUri).toBe(
        'data:audio/webm;base64,GkXfo59ChoEB'
      );
      expect(persisted?.transcript[0]?.audioDurationSec).toBe(5);
      expect(persisted?.prosody?.wordsPerMin).toBe(appended.prosody!.wordsPerMin);

      // 在线复盘脱敏载荷必须剥离 audioUri / audioDurationSec / audioMimeType，杜绝音频数据外泄
      const redacted = buildRedactedOnlineVoiceReviewPayload(
        persisted!,
        await repository.knowledgeRepo.listItems(),
        null
      );
      expect(redacted.redactedTranscript).toHaveLength(1);
      expect(redacted.redactedTranscript[0]?.audioUri).toBeUndefined();
      expect(redacted.redactedTranscript[0]?.audioDurationSec).toBeUndefined();

      // estimateProsodyFromTranscript 对带真实录音 URI 与时长的转写精确按真实时长测速
      const prosodyFromClip = estimateProsodyFromTranscript(
        [
          {
            role: 'user',
            text: '一共十个中文字符在这', // 10 chars in 3 sec = 200 字/分
            audioUri: 'data:audio/webm;base64,GkXfo59ChoEB',
            audioDurationSec: 3,
            audioMimeType: 'audio/webm',
          },
        ],
        60
      );
      expect(prosodyFromClip).not.toBeNull();
      expect(prosodyFromClip!.wordsPerMin).toBe(200);

      await started.handle.close();
    } finally {
      await runtime.dispose();
    }
  });

  it('useAppStore 闭环：按住说话自动建连、挂载录音回放、无 STT 保留 pendingVoiceClip 并在补文字后挂回、回放互斥与离页清理', async () => {
    const repository = new IndexedDbRepository({
      dbName: `lumitalk_ptt_store_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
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
      clock: () => new Date('2026-12-16T09:40:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);

    let nextClipToReturn: RecordedVoiceClip | null = null;
    let fakeRecording = false;
    const playAudioSpy = vi.fn(async (_uri: string, opts?: { onEnded?: () => void }) => {
      void opts;
    });
    const stopAudioSpy = vi.fn();
    const speakCoachSpy = vi.fn();
    const stopCoachSpy = vi.fn();
    const stopAllSpy = vi.fn(async () => {
      fakeRecording = false;
    });

    const mockController: VoiceClipRecorderController = {
      get isRecording() {
        return fakeRecording;
      },
      startHoldRecording: vi.fn(async (opts) => {
        fakeRecording = true;
        if (nextClipToReturn?.recognizedText) {
          opts?.onInterimTranscript?.(nextClipToReturn.recognizedText);
        }
      }),
      stopHoldRecording: vi.fn(async () => {
        fakeRecording = false;
        return nextClipToReturn;
      }),
      cancelHoldRecording: vi.fn(async () => {
        fakeRecording = false;
      }),
      playAudioUri: playAudioSpy,
      stopAudioPlayback: stopAudioSpy,
      speakCoachText: speakCoachSpy,
      stopCoachSpeech: stopCoachSpy,
      stopAll: stopAllSpy,
    };

    setVoiceClipRecorderOverride(mockController);

    try {
      // 场景 1：尚未开会话直接按住说话（带真实 STT 转写）-> 自动建连、发送、挂载 audioUri、实时更新韵律
      nextClipToReturn = {
        audioUri: 'data:audio/webm;base64,UkVDMQ==',
        audioBase64: 'UkVDMQ==',
        mimeType: 'audio/webm',
        durationSec: 4,
        recognizedText: '我觉得夸赞具体细节会比泛泛夸奖更真诚自然',
      };

      const startedOk = await useAppStore.getState().startHoldToSpeak({
        voiceMode: 'doc_quiz',
        loadedKnowledgeIds: ['kb-1'],
        transport: 'device_speech',
      });
      expect(startedOk).toBe(true);
      expect(useAppStore.getState().isHoldRecording).toBe(true);
      expect(useAppStore.getState().holdInterimTranscript).toContain('具体细节');

      await useAppStore.getState().releaseHoldToSpeak();
      expect(useAppStore.getState().isHoldRecording).toBe(false);
      expect(useAppStore.getState().pendingVoiceClip).toBeNull();

      const transcriptAfterTurn1 = useAppStore.getState().voiceTranscript;
      expect(transcriptAfterTurn1.length).toBeGreaterThanOrEqual(2);
      expect(transcriptAfterTurn1[0]?.role).toBe('user');
      expect(transcriptAfterTurn1[0]?.audioUri).toBe(
        'data:audio/webm;base64,UkVDMQ=='
      );
      expect(transcriptAfterTurn1[0]?.audioDurationSec).toBe(4);
      expect(transcriptAfterTurn1[1]?.role).toBe('assistant');
      expect(useAppStore.getState().voiceProsody).not.toBeNull();
      expect(useAppStore.getState().voiceProsody!.wordsPerMin).toBeGreaterThan(0);

      // 场景 2：离线无 STT（recognizedText 为空）-> 保留 pendingVoiceClip 供回放，绝不伪造假发言；补一句文字时一并挂载该原声
      nextClipToReturn = {
        audioUri: 'data:audio/webm;base64,UkVDMg==',
        audioBase64: 'UkVDMg==',
        mimeType: 'audio/webm',
        durationSec: 3,
        recognizedText: '',
      };

      const prevCount = useAppStore.getState().voiceTranscript.length;
      await useAppStore.getState().startHoldToSpeak();
      await useAppStore.getState().releaseHoldToSpeak();
      expect(useAppStore.getState().voiceTranscript.length).toBe(prevCount);
      expect(useAppStore.getState().pendingVoiceClip?.audioUri).toBe(
        'data:audio/webm;base64,UkVDMg=='
      );

      // 用户补一句文字发送 -> 自动挂载 pendingVoiceClip 的真实录音并清空 pending
      await useAppStore
        .getState()
        .sendVoiceText('这周你先专心忙完，下周有空再一起去喝咖啡');
      expect(useAppStore.getState().pendingVoiceClip).toBeNull();
      const userEntries = useAppStore
        .getState()
        .voiceTranscript.filter((e) => e.role === 'user');
      const latestUser = userEntries.at(-1);
      expect(latestUser?.audioUri).toBe('data:audio/webm;base64,UkVDMg==');
      expect(latestUser?.audioDurationSec).toBe(3);

      // 场景 3：回放用户录音 & 重听教练回复互斥状态切换 + 离页自动停止
      await useAppStore
        .getState()
        .togglePlayVoiceClip('user-clip-0', 'data:audio/webm;base64,UkVDMQ==');
      expect(useAppStore.getState().playingAudioKey).toBe('user-clip-0');
      expect(playAudioSpy).toHaveBeenCalledTimes(1);

      useAppStore
        .getState()
        .toggleSpeakCoachReply('coach-tts-1', '教练回复文本');
      expect(useAppStore.getState().playingAudioKey).toBe('coach-tts-1');
      expect(stopAudioSpy).toHaveBeenCalled();
      expect(speakCoachSpy).toHaveBeenCalledTimes(1);

      await useAppStore.getState().stopVoiceCaptureOnLeave();
      expect(useAppStore.getState().playingAudioKey).toBeNull();
      expect(stopAllSpy).toHaveBeenCalled();

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      setVoiceClipRecorderOverride(null);
      await resetAppRuntimeForTests();
    }
  });

  it('useAppStore + GeminiLive 双端自动原声录制（用户 16kHz + AI 24kHz WAV 挂载持久化）、coachingTip 拆分脱敏、全程连续回放与历史录音打开', async () => {
    let createdSocket: MockVoiceWebSocket | null = null;
    const repository = new IndexedDbRepository({
      dbName: `lumitalk_live_wav_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const secretStore = new MemorySecretStore();
    const endpointConfigStore = new LocalEndpointConfigStore({
      storage: createMemoryKeyValueStorage(),
    });

    const geminiProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaLiveDualRecordTest',
      providerId: 'gemini-live',
      webSocketFactory: (url) => {
        createdSocket = new MockVoiceWebSocket(url);
        queueMicrotask(() => createdSocket?.simulateOpen());
        return createdSocket;
      },
    });

    const runtime = createAppRuntime({
      platform: 'web',
      repository,
      secretStore,
      endpointConfigStore,
      resolveVoiceProvider: async () => ({
        provider: geminiProvider,
        endpointId: 'ep-gemini-live',
      }),
      clock: () => new Date('2026-12-16T10:15:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    const replayCalls: Array<{ kind: 'audio' | 'tts'; value: string }> = [];
    const pendingPlayCallbacks: Array<() => void> = [];
    const stopAudioSpy = vi.fn();
    const stopCoachSpy = vi.fn();

    const mockReplayController: VoiceClipRecorderController = {
      isRecording: false,
      startHoldRecording: vi.fn(async () => {}),
      stopHoldRecording: vi.fn(async () => null),
      cancelHoldRecording: vi.fn(async () => {}),
      playAudioUri: vi.fn(async (uri, opts) => {
        replayCalls.push({ kind: 'audio', value: uri });
        pendingPlayCallbacks.push(() => opts?.onEnded?.());
      }),
      stopAudioPlayback: stopAudioSpy,
      speakCoachText: vi.fn((text, opts) => {
        replayCalls.push({ kind: 'tts', value: text });
        pendingPlayCallbacks.push(() => opts?.onEnded?.());
      }),
      stopCoachSpeech: stopCoachSpy,
      stopAll: vi.fn(async () => {}),
    };
    setVoiceClipRecorderOverride(mockReplayController);

    try {
      // 1. 切换对聊主题并开启 Gemini Live 会话
      useAppStore.getState().setVoiceTopicId('dating_coffee');
      useAppStore.getState().setVoiceLiveCoachingEnabled(true);
      expect(useAppStore.getState().voiceTopicId).toBe('dating_coffee');
      expect(useAppStore.getState().voiceLiveCoachingEnabled).toBe(true);

      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
      });

      const activeId = useAppStore.getState().activeVoiceSessionId;
      expect(activeId).not.toBeNull();
      expect(useAppStore.getState().voiceTransport).toBe('gemini_live');
      expect(createdSocket).not.toBeNull();

      // 校验 setup systemInstruction 包含约会聊天主题与实时纠偏指令
      const setupPayload = createdSocket!.sentJson()[0]!.setup as {
        systemInstruction: { parts: Array<{ text: string }> };
      };
      const sysText = setupPayload.systemInstruction.parts[0]!.text;
      expect(sysText).toContain('ID=dating_coffee');
      expect(sysText).toContain('[教练提示：');

      // 2. 用户发送 2 秒 16kHz PCM 分片 -> 服务端回传 inputTranscription
      const userPcm1Sec = pcm16ToBase64(new Int16Array(16_000).fill(320));
      useAppStore.getState().sendVoiceAudioChunk(userPcm1Sec);
      useAppStore.getState().sendVoiceAudioChunk(userPcm1Sec);

      createdSocket!.simulateServerJson({
        serverContent: {
          inputTranscription: {
            text: '这家咖啡馆的光线挺舒服的，你平时周末也爱来这边吗？',
          },
        },
      });
      await Promise.resolve();

      // 3. 服务端返回 3 秒 24kHz PCM 分片 + 带 [教练提示：...] 的回复 + turnComplete
      const aiPcm1Sec = pcm16ToBase64(new Int16Array(24_000).fill(-240));
      createdSocket!.simulateServerJson({
        serverContent: {
          outputTranscription: {
            text: '是呀我超喜欢靠窗这排！你观察得好细。[教练提示：开场松弛又有具体观察，联系我 13800138000 可继续练。]',
          },
          modelTurn: {
            parts: [
              {
                inlineData: {
                  mimeType: 'audio/pcm;rate=24000',
                  data: aiPcm1Sec,
                },
              },
              {
                inlineData: {
                  mimeType: 'audio/pcm;rate=24000',
                  data: aiPcm1Sec,
                },
              },
            ],
          },
        },
      });
      await Promise.resolve();

      createdSocket!.simulateServerJson({
        serverContent: {
          modelTurn: {
            parts: [
              {
                inlineData: {
                  mimeType: 'audio/pcm;rate=24000',
                  data: aiPcm1Sec,
                },
              },
            ],
          },
          turnComplete: true,
        },
      });
      await Promise.resolve();

      // 4. 验证双端 WAV 原声与 coachingTip 实时挂载到 Store
      const liveTranscript = useAppStore.getState().voiceTranscript;
      expect(liveTranscript).toHaveLength(2);

      const userTurn = liveTranscript[0]!;
      expect(userTurn.role).toBe('user');
      expect(userTurn.audioUri?.startsWith('data:audio/wav;base64,')).toBe(true);
      expect(userTurn.audioMimeType).toBe('audio/wav');
      expect(userTurn.audioDurationSec).toBe(2);

      const aiTurn = liveTranscript[1]!;
      expect(aiTurn.role).toBe('assistant');
      expect(aiTurn.text).toBe('是呀我超喜欢靠窗这排！你观察得好细。');
      expect(aiTurn.coachingTip).toContain('开场松弛又有具体观察');
      expect(aiTurn.audioUri?.startsWith('data:audio/wav;base64,')).toBe(true);
      expect(aiTurn.audioMimeType).toBe('audio/wav');
      expect(aiTurn.audioDurationSec).toBe(3);

      // 5. 结束会话并验证 IndexedDB 持久化与脱敏载荷安全
      const finished = await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
      expect(finished).not.toBeNull();

      const persisted = await repository.voiceRepo.getSession(activeId!);
      expect(persisted?.transcript).toHaveLength(2);
      expect(persisted?.transcript[0]?.audioUri).toBe(userTurn.audioUri);
      expect(persisted?.transcript[0]?.audioDurationSec).toBe(2);
      expect(persisted?.transcript[1]?.audioUri).toBe(aiTurn.audioUri);
      expect(persisted?.transcript[1]?.audioDurationSec).toBe(3);
      expect(persisted?.transcript[1]?.coachingTip).toContain(
        '开场松弛又有具体观察'
      );

      // 在线脱敏载荷严禁外泄 audioUri，且必须脱敏 coachingTip 中的敏感手机号
      const redacted = buildRedactedOnlineVoiceReviewPayload(
        persisted!,
        await repository.knowledgeRepo.listItems(),
        null
      );
      expect(redacted.redactedTranscript[0]?.audioUri).toBeUndefined();
      expect(redacted.redactedTranscript[1]?.audioUri).toBeUndefined();
      expect(redacted.redactedTranscript[1]?.coachingTip).not.toContain(
        '13800138000'
      );
      expect(redacted.redactedTranscript[1]?.coachingTip).toContain(
        '[已脱敏电话]'
      );

      // 6. 历史录音列表加载与打开回放
      const recent = await useAppStore.getState().loadRecentVoiceSessions(5);
      expect(recent.length).toBeGreaterThanOrEqual(1);
      expect(recent[0]?.id).toBe(activeId);
      expect(useAppStore.getState().recentVoiceSessions[0]?.id).toBe(activeId);

      // 清空当前展示态再打开历史会话，应完整还原转写、双端原声与复盘
      useAppStore.setState({ voiceTranscript: [], lastVoiceReview: null });
      const reopened = await useAppStore
        .getState()
        .openHistoricalVoiceSession(activeId!);
      expect(reopened?.id).toBe(activeId);
      expect(useAppStore.getState().voiceTranscript).toHaveLength(2);
      expect(useAppStore.getState().voiceTranscript[0]?.audioUri).toBe(
        userTurn.audioUri
      );
      expect(useAppStore.getState().voiceTranscript[1]?.audioUri).toBe(
        aiTurn.audioUri
      );

      // 7. 全程连续回放：逐轮播放音频，无 audioUri 的教练句自动走 speakCoachText，再点即停
      const replayEntries = [
        userTurn,
        aiTurn,
        { role: 'assistant' as const, text: '最后补充一句离线教练鼓励。' },
      ];
      const replayPromise = useAppStore
        .getState()
        .togglePlayFullSessionReplay(replayEntries);

      expect(useAppStore.getState().isPlayingFullSession).toBe(true);
      expect(useAppStore.getState().fullSessionPlayingIndex).toBe(0);
      expect(replayCalls).toHaveLength(1);
      expect(replayCalls[0]?.kind).toBe('audio');

      // 推进第 1 条 -> 自动播放第 2 条（AI WAV）
      pendingPlayCallbacks.shift()?.();
      await Promise.resolve();
      expect(useAppStore.getState().fullSessionPlayingIndex).toBe(1);
      expect(replayCalls).toHaveLength(2);
      expect(replayCalls[1]?.kind).toBe('audio');

      // 推进第 2 条 -> 自动朗读第 3 条（无 audioUri 的教练回复）
      pendingPlayCallbacks.shift()?.();
      await Promise.resolve();
      expect(useAppStore.getState().fullSessionPlayingIndex).toBe(2);
      expect(replayCalls).toHaveLength(3);
      expect(replayCalls[2]).toEqual({
        kind: 'tts',
        value: '最后补充一句离线教练鼓励。',
      });

      // 中途点停即停
      await useAppStore.getState().togglePlayFullSessionReplay(replayEntries);
      await replayPromise;
      expect(useAppStore.getState().isPlayingFullSession).toBe(false);
      expect(useAppStore.getState().fullSessionPlayingIndex).toBeNull();
      expect(stopAudioSpy).toHaveBeenCalled();
      expect(stopCoachSpy).toHaveBeenCalled();
    } finally {
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });
});

// ---------------------------------------------------------------------------
// 9. [v2.4] 语音采集安全、长录音 IndexedDB 持久化、离线 ASR 边界、纯音频声学与 Live/TurnAudio 回归测试
// ---------------------------------------------------------------------------

describe('v2.4 voice safety, IndexedDB clip persistence, pure-audio prosody & streaming turn guards', () => {
  it('1. 迟到麦克风授权（Web/Native recorder 与 WebAudioBridge/NativeAudioBridge）在取消/停止后立即释放轨道且 0 录音器启动', async () => {
    // (a) Web voiceClipRecorder：getUserMedia 延迟返回前调用 cancelHoldRecording / stopHoldRecording
    let resolveDelayedStream!: (stream: { getTracks: () => Array<{ stop: () => void }> }) => void;
    const delayedTrackStop = vi.fn();
    const mediaRecorderCtorSpy = vi.fn();
    const speechStartSpy = vi.fn();

    class GuardedMediaRecorder implements WebMediaRecorderLike {
      state = 'inactive';
      mimeType = 'audio/webm';
      ondataavailable = null;
      onstop = null;
      onerror = null;
      constructor() {
        mediaRecorderCtorSpy();
      }
      start(): void {
        this.state = 'recording';
      }
      stop(): void {
        this.state = 'inactive';
      }
    }
    class GuardedSpeechRec implements WebSpeechRecognitionLike {
      lang = '';
      continuous = false;
      interimResults = false;
      onresult = null;
      onerror = null;
      onend = null;
      start = speechStartSpy;
      stop = vi.fn();
      abort = vi.fn();
    }

    const webRec = createWebVoiceClipRecorder({
      getUserMedia: () =>
        new Promise((resolve) => {
          resolveDelayedStream = resolve;
        }),
      MediaRecorderCtor: GuardedMediaRecorder as never,
      SpeechRecognitionCtor: GuardedSpeechRec,
    });

    const startPromise1 = webRec.startHoldRecording();
    // 授权尚未返回时用户离页/取消
    await webRec.cancelHoldRecording();
    // 迟到的授权此刻才返回
    resolveDelayedStream({ getTracks: () => [{ stop: delayedTrackStop }] });
    await startPromise1;

    expect(delayedTrackStop).toHaveBeenCalledTimes(1);
    expect(mediaRecorderCtorSpy).toHaveBeenCalledTimes(0);
    expect(speechStartSpy).toHaveBeenCalledTimes(0);
    expect(webRec.isRecording).toBe(false);

    // 同样覆盖：getUserMedia 延迟返回前直接调用 stopHoldRecording()
    const delayedTrackStop2 = vi.fn();
    const startPromise2 = webRec.startHoldRecording();
    const stoppedEarly = await webRec.stopHoldRecording();
    expect(stoppedEarly).toBeNull();
    resolveDelayedStream({ getTracks: () => [{ stop: delayedTrackStop2 }] });
    await startPromise2;
    expect(delayedTrackStop2).toHaveBeenCalledTimes(1);
    expect(mediaRecorderCtorSpy).toHaveBeenCalledTimes(0);
    expect(webRec.isRecording).toBe(false);

    // (b) WebAudioBridge：getUserMedia 延迟返回前调用 close()/stopCapture()
    let resolveBridgeStream!: (stream: { getTracks: () => Array<{ stop: () => void }> }) => void;
    const bridgeTrackStop = vi.fn();
    const audioCtxFactorySpy = vi.fn();
    const webBridge = new WebAudioBridge({
      microphone: {
        getUserMedia: () =>
          new Promise((resolve) => {
            resolveBridgeStream = resolve;
          }),
        audioContextFactory: audioCtxFactorySpy,
      },
    });
    const bridgeStart = webBridge.startCapture(() => {});
    await webBridge.close();
    resolveBridgeStream({ getTracks: () => [{ stop: bridgeTrackStop }] });
    await bridgeStart;
    expect(bridgeTrackStop).toHaveBeenCalledTimes(1);
    expect(audioCtxFactorySpy).toHaveBeenCalledTimes(0);
    expect(webBridge.microphone.isActive).toBe(false);

    // (c) Native voiceClipRecorder & NativeAudioBridge：prepareToRecordAsync / 权限延迟返回前取消/关闭
    let resolvePerm!: (res: { granted: boolean }) => void;
    const nativeRecordSpy = vi.fn();
    const nativeStopSpy = vi.fn(async () => {});
    class DelayedNativeRecorder {
      uri: string | null = 'file:///cache/late.m4a';
      prepareToRecordAsync = vi.fn(async () => {});
      record = nativeRecordSpy;
      stop = nativeStopSpy;
    }

    const nativeClipRec = createNativeVoiceClipRecorder({
      audioModule: {
        requestRecordingPermissionsAsync: () =>
          new Promise((resolve) => {
            resolvePerm = resolve;
          }),
        setAudioModeAsync: vi.fn(async () => {}),
        AudioModule: { AudioRecorder: DelayedNativeRecorder },
      } as never,
    });
    const nativeStartP = nativeClipRec.startHoldRecording();
    await nativeClipRec.cancelHoldRecording();
    resolvePerm({ granted: true });
    await nativeStartP;
    expect(nativeRecordSpy).toHaveBeenCalledTimes(0);
    expect(nativeClipRec.isRecording).toBe(false);

    // NativeAudioBridge 在 prepareToRecordAsync 期间被 close()：销毁录音器且绝不调用 record()
    let resolvePrepareFn: (() => void) | null = null;
    class DelayedPrepareBridgeRecorder {
      uri: string | null = 'file:///cache/late-bridge.m4a';
      prepareToRecordAsync = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolvePrepareFn = resolve;
          })
      );
      record = nativeRecordSpy;
      stop = nativeStopSpy;
    }

    const nativeBridge = new NativeAudioBridge({
      audioModule: {
        requestRecordingPermissionsAsync: async () => ({ granted: true }),
        setAudioModeAsync: vi.fn(async () => {}),
        AudioModule: { AudioRecorder: DelayedPrepareBridgeRecorder },
      },
    });
    const nativeBridgeStart = nativeBridge.startCapture(() => {});
    await vi.waitFor(() => {
      expect(resolvePrepareFn).not.toBeNull();
    });
    await nativeBridge.close();
    resolvePrepareFn!();
    await nativeBridgeStart;
    expect(nativeRecordSpy).toHaveBeenCalledTimes(0);
    expect(nativeStopSpy).toHaveBeenCalledTimes(1);
    expect(nativeBridge.isRecording).toBe(false);
  });

  it('2. Web 长录音（670KB >= 512KiB）持久化写入独立 IndexedDB（idb-clip://），模拟刷新重建实例后仍可完整回放并释放 ObjectURL', async () => {
    const sharedIdb = new IDBFactory();
    const longBytes = new Uint8Array(670 * 1024); // 670 KiB > 512 KiB
    longBytes[0] = 0x1a;
    longBytes[1] = 0x45;
    longBytes[2] = 0xdf;
    longBytes[3] = 0xa3;
    longBytes[longBytes.length - 1] = 0x7f;
    expect(longBytes.byteLength).toBeGreaterThan(MAX_INLINE_AUDIO_BYTES);

    class LongMediaRecorder implements WebMediaRecorderLike {
      state = 'inactive';
      mimeType = 'audio/webm;codecs=opus';
      ondataavailable: WebMediaRecorderLike['ondataavailable'] = null;
      onstop: (() => void) | null = null;
      onerror: ((e?: unknown) => void) | null = null;
      start(): void {
        this.state = 'recording';
      }
      stop(): void {
        this.state = 'inactive';
        this.ondataavailable?.({
          data: {
            size: longBytes.byteLength,
            type: this.mimeType,
            arrayBuffer: async () => longBytes.buffer,
          },
        });
        this.onstop?.();
      }
    }

    let fakeNow = 100_000;
    const recorderBeforeRefresh = createWebVoiceClipRecorder({
      getUserMedia: async () => ({ getTracks: () => [{ stop: vi.fn() }] }),
      MediaRecorderCtor: LongMediaRecorder as never,
      SpeechRecognitionCtor: null,
      indexedDB: sharedIdb,
      clipIdGenerator: () => 'clip-42s-670kb',
      now: () => fakeNow,
    });

    await recorderBeforeRefresh.startHoldRecording();
    fakeNow = 142_000; // 42 秒
    const clip = await recorderBeforeRefresh.stopHoldRecording();
    expect(clip).not.toBeNull();
    expect(clip!.audioUri).toBe(`${IDB_AUDIO_CLIP_SCHEME}clip-42s-670kb`);
    expect(clip!.audioUri.startsWith('blob:')).toBe(false);
    expect(clip!.durationSec).toBe(42);

    // 验证数据已真实写入独立 IndexedDB（lumitalk_audio_clips_v1 / clips）
    const stored = await loadWebAudioClipFromIndexedDb(
      sharedIdb,
      'clip-42s-670kb'
    );
    expect(stored).not.toBeNull();
    expect(stored?.mimeType).toBe('audio/webm');
    expect(stored?.durationSec).toBe(42);
    expect(stored?.bytes instanceof Uint8Array ? stored.bytes.byteLength : 0).toBe(
      longBytes.byteLength
    );

    // 模拟刷新/重开浏览器：用全新 recorder 实例（同 sharedIdb）读取 idb-clip:// 并回放
    const createdBlobs: Blob[] = [];
    const revokedUrls: string[] = [];
    const playedAudios: Array<{ src?: string; instance: WebAudioElementLike }> =
      [];

    class ReplayAudio implements WebAudioElementLike {
      currentTime = 0;
      onended: (() => void) | null = null;
      onerror: ((e?: unknown) => void) | null = null;
      play = vi.fn(async () => {});
      pause = vi.fn();
      constructor(src?: string) {
        playedAudios.push({ src, instance: this });
      }
    }

    const recorderAfterRefresh = createWebVoiceClipRecorder({
      indexedDB: sharedIdb,
      AudioCtor: ReplayAudio,
      createObjectURL: (blob) => {
        createdBlobs.push(blob);
        return `blob:lumitalk/rehydrated-${createdBlobs.length}`;
      },
      revokeObjectURL: (url) => {
        revokedUrls.push(url);
      },
    });

    const onEnded = vi.fn();
    await recorderAfterRefresh.playAudioUri(clip!.audioUri, { onEnded });
    expect(createdBlobs).toHaveLength(1);
    expect(createdBlobs[0]!.size).toBe(longBytes.byteLength);
    expect(playedAudios).toHaveLength(1);
    expect(playedAudios[0]!.src).toBe('blob:lumitalk/rehydrated-1');

    // 播完自动 revokeObjectURL 释放内存
    playedAudios[0]!.instance.onended?.();
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(revokedUrls).toEqual(['blob:lumitalk/rehydrated-1']);

    // 再次播放中途主动 stopAudioPlayback 也释放内存
    await recorderAfterRefresh.playAudioUri(clip!.audioUri);
    recorderAfterRefresh.stopAudioPlayback();
    expect(revokedUrls).toEqual([
      'blob:lumitalk/rehydrated-1',
      'blob:lumitalk/rehydrated-2',
    ]);

    // 无 IndexedDB 环境（indexedDB: null）优雅回落 Data URL，绝不返回临时 blob: URL
    const noIdbRecorder = createWebVoiceClipRecorder({
      getUserMedia: async () => ({ getTracks: () => [{ stop: vi.fn() }] }),
      MediaRecorderCtor: LongMediaRecorder as never,
      SpeechRecognitionCtor: null,
      indexedDB: null,
      now: () => fakeNow,
    });
    await noIdbRecorder.startHoldRecording();
    const fallbackClip = await noIdbRecorder.stopHoldRecording();
    expect(fallbackClip?.audioUri.startsWith('data:audio/webm;base64,')).toBe(
      true
    );
  });

  it('3. Web 离线模式 requireLocalOnly: true 禁止调用云端 SpeechRecognition.start()，仅在支持 processLocally=true 时启用', async () => {
    const cloudRecStartSpy = vi.fn();
    class CloudOnlySpeechRec implements WebSpeechRecognitionLike {
      lang = '';
      continuous = false;
      interimResults = false;
      onresult = null;
      onerror = null;
      onend = null;
      start = cloudRecStartSpy;
      stop = vi.fn();
      abort = vi.fn();
    }

    const localRecStartSpy = vi.fn();
    const localRecHolder: { current: LocalCapableSpeechRec | null } = {
      current: null,
    };
    class LocalCapableSpeechRec implements WebSpeechRecognitionLike {
      lang = '';
      continuous = false;
      interimResults = false;
      processLocally = false;
      onresult = null;
      onerror = null;
      onend = null;
      constructor() {
        localRecHolder.current = this;
      }
      start = localRecStartSpy;
      stop = vi.fn();
      abort = vi.fn();
    }

    class DummyMediaRecorder implements WebMediaRecorderLike {
      state = 'inactive';
      mimeType = 'audio/webm';
      ondataavailable = null;
      onstop = null;
      onerror = null;
      start(): void {
        this.state = 'recording';
      }
      stop(): void {
        this.state = 'inactive';
      }
    }

    // 1) 普通浏览器 SpeechRecognition 无 processLocally 属性 -> requireLocalOnly: true 严禁 start()
    const cloudGuardRec = createWebVoiceClipRecorder({
      getUserMedia: async () => ({ getTracks: () => [{ stop: vi.fn() }] }),
      MediaRecorderCtor: DummyMediaRecorder as never,
      SpeechRecognitionCtor: CloudOnlySpeechRec,
    });
    await cloudGuardRec.startHoldRecording({ requireLocalOnly: true });
    expect(cloudGuardRec.isRecording).toBe(true);
    expect(cloudRecStartSpy).toHaveBeenCalledTimes(0);
    await cloudGuardRec.cancelHoldRecording();

    // 2) 支持 processLocally 属性的浏览器 -> 成功设为 true 后允许本机离线识别
    const localAwareRec = createWebVoiceClipRecorder({
      getUserMedia: async () => ({ getTracks: () => [{ stop: vi.fn() }] }),
      MediaRecorderCtor: DummyMediaRecorder as never,
      SpeechRecognitionCtor: LocalCapableSpeechRec,
    });
    await localAwareRec.startHoldRecording({ requireLocalOnly: true });
    expect(localRecHolder.current?.processLocally).toBe(true);
    expect(localRecStartSpy).toHaveBeenCalledTimes(1);
    await localAwareRec.cancelHoldRecording();
  });

  it('4. 纯键盘打字语音会话 prosody === null；混合会话仅统计真实录音轮次；单标点拒绝作为有效发言', async () => {
    // 有效发言校验：拒绝单标点与少于 2 个有效中文/字母数字字符
    expect(isRealUserUtteranceText('。')).toBe(false);
    expect(isRealUserUtteranceText('...')).toBe(false);
    expect(isRealUserUtteranceText('？')).toBe(false);
    expect(isRealUserUtteranceText('嗯')).toBe(false);
    expect(isRealUserUtteranceText('好的')).toBe(true);
    expect(isRealUserUtteranceText('ok')).toBe(true);

    // 纯键盘打字（无 audioUri）：prosody 严格返回 null，绝不伪造 124 字/分或松弛度 4.2
    const typedOnlyProsody = calculateProsodyFromTranscript(
      [
        {
          role: 'user',
          text: '今天我想认真练习如何用温和且坚定的语气表达自己的边界和需求',
        },
        {
          role: 'assistant',
          text: '很棒的目标，我们一步步来。',
        },
      ],
      60
    );
    expect(typedOnlyProsody).toBeNull();

    // 混合会话：1 轮真实录音（10 字 / 3 秒 = 200 字/分）+ 1 轮键盘打字（30 字，无 audioUri）
    // 必须只拿带真实录音的轮次计算，严格得到 200 字/分而非被键盘文本稀释/放大
    const mixedProsody = calculateProsodyFromTranscript(
      [
        {
          role: 'user',
          text: '一共十个中文字符在这', // 10 chars / 3s => 200 wpm
          audioUri: 'data:audio/webm;base64,GkXfo59ChoEB',
          audioDurationSec: 3,
          audioMimeType: 'audio/webm',
        },
        {
          role: 'user',
          text: '这一句是用户通过键盘打字补充的很长一段说明文字绝不能计入声学语速',
        },
      ],
      120
    );
    expect(mixedProsody).not.toBeNull();
    expect(mixedProsody!.wordsPerMin).toBe(200);

    // 端到端通过 voiceUseCases.reviewVoiceSession 验证纯打字会话落库 prosody === null，单标点不给分不发 XP
    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v24_prosody_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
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
      clock: () => new Date('2026-12-16T11:00:00.000Z'),
    });
    await runtime.initialize();
    try {
      const typedSession = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'free_talk',
        transport: 'device_speech',
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });
      const reviewedTyped = await runtime.services.voice.reviewVoiceSession({
        sessionId: typedSession.session.id,
        durationSec: 90,
        transcript: [
          {
            role: 'user',
            text: '我先表达自己的感受，再给对方留出回应空间。',
          },
          { role: 'assistant', text: '很稳的表达节奏！' },
        ],
        preferOfflineReview: true,
      });
      expect(reviewedTyped.prosody).toBeNull();
      expect(reviewedTyped.session.prosody).toBeNull();
      expect(reviewedTyped.review).not.toBeNull();

      // 单标点 "。" 被判为无效发言：0 XP、review === null、prosody === null
      const punctSession = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'free_talk',
        transport: 'device_speech',
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onError: () => {},
        },
      });
      const reviewedPunct = await runtime.services.voice.reviewVoiceSession({
        sessionId: punctSession.session.id,
        durationSec: 30,
        transcript: [{ role: 'user', text: '。' }],
        preferOfflineReview: true,
      });
      expect(reviewedPunct.review).toBeNull();
      expect(reviewedPunct.prosody).toBeNull();
      expect(reviewedPunct.xpEarned).toBe(0);
    } finally {
      await runtime.dispose();
    }
  });

  it('5. GeminiLive 同轮两段流式转写合并为 1 条、拦截非 PCM 容器发送；原生路由校验兼容；TurnAudio 先工具调用后回复只记 1 条用户转写', async () => {
    // (a) 原生平台请求 gemini_live 且录音桥不支持 PCM 推流 -> 引导至 turn_audio（有 turn_audio 能力）或阻断（仅 gemini_live 能力）
    const geminiBothEp = {
      id: 'ep-g-both',
      providerId: 'gemini-live',
      name: 'Google Gemini Live',
      baseUrl: 'https://generativelanguage.googleapis.com',
      wsBaseUrl:
        'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
      model: 'gemini-live-2.5-flash',
      requiresApiKey: true,
      isActive: false,
      capabilities: ['text', 'gemini_live', 'turn_audio'] as const,
      updatedAt: '2026-12-16T00:00:00.000Z',
    };
    const iosLiveDecision = resolveVoiceRoutingDecision({
      requestedChannel: 'gemini_live',
      voiceEndpoint: { ...geminiBothEp, capabilities: [...geminiBothEp.capabilities] },
      voiceEndpointHasApiKey: true,
      platform: 'ios',
    });
    expect(iosLiveDecision.effectiveTransport).toBe('turn_audio');
    expect(iosLiveDecision.canStartOnline).toBe(true);
    expect(iosLiveDecision.detail).toContain('.m4a');

    const iosLiveOnlyDecision = resolveVoiceRoutingDecision({
      requestedChannel: 'gemini_live',
      voiceEndpoint: {
        ...geminiBothEp,
        capabilities: ['gemini_live'],
      },
      voiceEndpointHasApiKey: true,
      platform: 'android',
    });
    expect(iosLiveOnlyDecision.canStartOnline).toBe(false);
    expect(iosLiveOnlyDecision.blockedCode).toBe('VOICE_ENDPOINT_MISMATCH');

    // (b) GeminiLiveVoiceProvider：同轮两段 inputTranscription 与两段 outputTranscription 各自合并为 1 条，且拦截 .m4a 发送
    let liveSocket: MockVoiceWebSocket | null = null;
    const liveTranscripts: Array<{ role: string; text: string }> = [];
    const liveErrors: VoiceError[] = [];
    let turnCompletes = 0;

    const liveProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaMergeTestKey',
      providerId: 'gemini-live',
      webSocketFactory: (url) => {
        liveSocket = new MockVoiceWebSocket(url);
        queueMicrotask(() => liveSocket?.simulateOpen());
        return liveSocket;
      },
    });

    const liveHandle = await liveProvider.connect({
      systemInstruction: '合并流式转写测试',
      tools: [],
      onAudioOut: () => {},
      onTranscript: (role, text) => liveTranscripts.push({ role, text }),
      onToolCall: () => {},
      onTurnComplete: () => {
        turnCompletes += 1;
      },
      onError: (err) => liveErrors.push(err),
    });

    // 尝试把 .m4a 容器发给 Gemini Live Socket -> 严禁发送并回调 UNSUPPORTED_AUDIO_FORMAT
    const m4aBytes = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20,
    ]);
    const sentBeforeM4a = liveSocket!.sentRaw.length;
    liveHandle.sendAudioChunk(bytesToBase64(m4aBytes), 'audio/mp4');
    liveHandle.sendAudioChunk(bytesToBase64(m4aBytes)); // 漏传 mimeType 也能被魔数拦住
    expect(liveSocket!.sentRaw.length).toBe(sentBeforeM4a);
    expect(liveErrors.length).toBeGreaterThanOrEqual(2);
    expect(liveErrors[0]?.code).toBe('UNSUPPORTED_AUDIO_FORMAT');

    // 同轮两段用户转写 + 同轮两段助手转写 -> 各自合并为 1 条！
    liveSocket!.simulateServerJson({
      serverContent: { inputTranscription: { text: '今天开会时' } },
    });
    liveSocket!.simulateServerJson({
      serverContent: { inputTranscription: { text: '我有点紧张。' } },
    });
    liveSocket!.simulateServerJson({
      serverContent: { outputTranscription: { text: '先放慢语速，' } },
    });
    liveSocket!.simulateServerJson({
      serverContent: {
        outputTranscription: { text: '深吸一口气再说结论。' },
        turnComplete: true,
      },
    });
    await Promise.resolve();

    expect(liveTranscripts).toEqual([
      { role: 'user', text: '今天开会时我有点紧张。' },
      { role: 'assistant', text: '先放慢语速，深吸一口气再说结论。' },
    ]);
    expect(turnCompletes).toBe(1);
    await liveHandle.close();

    // (b2) voiceUseCases 持久化侧：gemini_live 会话在 onTurnComplete 之前连写两段同角色片段，合并进同一条 VoiceTranscriptEntry
    const liveMergeRepo = new IndexedDbRepository({
      dbName: `lumitalk_v24_livemerge_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    let capturedLiveTurnComplete: (() => void) | undefined;
    const liveMergeRuntime = createAppRuntime({
      platform: 'web',
      repository: liveMergeRepo,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      resolveVoiceProvider: () => ({
        provider: {
          transport: 'gemini_live',
          connect: async (cfg) => {
            capturedLiveTurnComplete = cfg.onTurnComplete;
            return {
              transport: 'gemini_live',
              sendAudioChunk: () => {},
              sendToolResponse: () => {},
              interrupt: () => {},
              close: async () => {},
            };
          },
        },
        endpointId: 'ep-gemini-live',
      }),
      clock: () => new Date('2026-12-16T11:30:00.000Z'),
    });
    await liveMergeRuntime.initialize();
    try {
      const liveSess =
        await liveMergeRuntime.services.voice.startVoiceCoachSession({
          voiceMode: 'free_talk',
          transport: 'gemini_live',
          callbacks: {
            onAudioOut: () => {},
            onTranscript: () => {},
            onError: () => {},
          },
        });
      await liveMergeRuntime.services.voice.appendTranscript({
        sessionId: liveSess.session.id,
        role: 'assistant',
        text: '先放慢语速，',
      });
      await liveMergeRuntime.services.voice.appendTranscript({
        sessionId: liveSess.session.id,
        role: 'assistant',
        text: '深吸一口气再说结论。',
      });
      const afterSameTurn = await liveMergeRepo.voiceRepo.getSession(
        liveSess.session.id
      );
      expect(afterSameTurn?.transcript).toHaveLength(1);
      expect(afterSameTurn?.transcript[0]?.text).toBe(
        '先放慢语速，深吸一口气再说结论。'
      );

      // onTurnComplete 后下一轮新开独立记录
      capturedLiveTurnComplete?.();
      await liveMergeRuntime.services.voice.appendTranscript({
        sessionId: liveSess.session.id,
        role: 'assistant',
        text: '下一轮我们练温和设边界。',
      });
      const afterNextTurn = await liveMergeRepo.voiceRepo.getSession(
        liveSess.session.id
      );
      expect(afterNextTurn?.transcript).toHaveLength(2);
    } finally {
      await liveMergeRuntime.dispose();
    }

    // (c) TurnAudioVoiceProvider：单次 commitUtterance 先工具调用、最终回复再次包含【用户转写】时，用户转写只回调 1 次且 onTurnComplete 仅在最终回复后触发 1 次
    let turnFetchCount = 0;
    const turnFetch: typeof fetch = vi.fn(async () => {
      turnFetchCount += 1;
      if (turnFetchCount === 1) {
        return createJsonResponse({
          candidates: [
            {
              content: {
                parts: [
                  { text: '【用户转写】我想温和拒绝周末加班帮忙' },
                  {
                    functionCall: {
                      name: 'search_knowledge_base',
                      args: { query: '温和拒绝' },
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      return createJsonResponse({
        candidates: [
          {
            content: {
              parts: [
                {
                  // 即使模型在最终回复又重复吐出【用户转写】，也绝不能重复回调 user 转写！
                  text: '【用户转写】我想温和拒绝周末加班帮忙\n【教练回复】先肯定对方辛苦，再温和说明你的边界与可行备选。',
                },
              ],
            },
          },
        ],
      });
    });

    const turnProvider = new TurnAudioVoiceProvider({
      apiKey: 'AIzaTurnDedupTest',
      providerId: 'gemini-live',
      fetchImpl: turnFetch,
      tts: { speak: () => {}, stop: () => {} },
    });

    const turnTranscripts: Array<{ role: string; text: string }> = [];
    let turnAudioCompleteCount = 0;

    const turnHandle = await turnProvider.connect({
      systemInstruction: 'TurnAudio 去重与回合完整性测试',
      tools: [],
      onAudioOut: () => {},
      onTranscript: (role, text) => turnTranscripts.push({ role, text }),
      onTurnComplete: () => {
        turnAudioCompleteCount += 1;
      },
      onToolCall: (call) => {
        // 工具调用中途绝不应提前触发 onTurnComplete
        expect(turnAudioCompleteCount).toBe(0);
        turnHandle.sendToolResponse(call.id, call.name, {
          items: [{ id: 'kb-2', title: '温和设定边界' }],
        });
      },
      onError: (err) => {
        throw new Error(`不应报错：${err.message}`);
      },
    });

    turnHandle.sendAudioChunk(pcm16ToBase64(new Int16Array([10, -10, 20, -20])));
    await turnHandle.commitUtterance?.();
    await vi.waitFor(() => {
      expect(turnAudioCompleteCount).toBe(1);
    });

    expect(turnTranscripts.filter((t) => t.role === 'user')).toHaveLength(1);
    expect(turnTranscripts).toEqual([
      { role: 'user', text: '我想温和拒绝周末加班帮忙' },
      {
        role: 'assistant',
        text: '先肯定对方辛苦，再温和说明你的边界与可行备选。',
      },
    ]);
    await turnHandle.close();
  });

  it('6. [Store] Gemini Live 启动走唯一连续 WebAudioBridge 流、实收音频帧 > 0 且绝不启动 voiceClipRecorder；静音停采与恢复重采生效', async () => {
    let createdSocket: MockVoiceWebSocket | null = null;
    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v24_store_live_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const secretStore = new MemorySecretStore();
    const endpointConfigStore = new LocalEndpointConfigStore({
      storage: createMemoryKeyValueStorage(),
    });

    const geminiProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaStoreLiveContinuousTest',
      providerId: 'gemini-live',
      webSocketFactory: (url) => {
        createdSocket = new MockVoiceWebSocket(url);
        queueMicrotask(() => createdSocket?.simulateOpen());
        return createdSocket;
      },
    });

    const micChunkHolder: { current: ((pcm16Base64: string) => void) | null } = {
      current: null,
    };
    const startCaptureSpy = vi.fn(async (onChunk: (b64: string) => void) => {
      micChunkHolder.current = onChunk;
    });
    const stopCaptureSpy = vi.fn(async () => {
      micChunkHolder.current = null;
    });
    const setMutedSpy = vi.fn();
    const closeBridgeSpy = vi.fn(async () => {
      micChunkHolder.current = null;
    });

    const mockAudioBridge: AudioBridge = {
      startCapture: startCaptureSpy,
      stopCapture: stopCaptureSpy,
      setMuted: setMutedSpy,
      playAudioChunk: vi.fn(),
      interruptPlayback: vi.fn(),
      close: closeBridgeSpy,
    };

    const runtime = createAppRuntime({
      platform: 'web',
      repository,
      secretStore,
      endpointConfigStore,
      audioBridge: mockAudioBridge,
      resolveVoiceProvider: async () => ({
        provider: geminiProvider,
        endpointId: 'ep-gemini-live',
      }),
      clock: () => new Date('2026-12-16T12:00:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    const clipStartSpy = vi.fn(async () => {});
    const mockClipRecorder: VoiceClipRecorderController = {
      isRecording: false,
      startHoldRecording: clipStartSpy,
      stopHoldRecording: vi.fn(async () => null),
      cancelHoldRecording: vi.fn(async () => {}),
      playAudioUri: vi.fn(async () => {}),
      stopAudioPlayback: vi.fn(),
      speakCoachText: vi.fn(),
      stopCoachSpeech: vi.fn(),
      stopAll: vi.fn(async () => {}),
    };
    setVoiceClipRecorderOverride(mockClipRecorder);

    try {
      // 哪怕通过 startHoldToSpeak 启动 gemini_live，也必须走唯一连续 WebAudioBridge 流且绝不碰 voiceClipRecorder
      const started = await useAppStore.getState().startHoldToSpeak({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
      });
      expect(started).toBe(true);
      expect(useAppStore.getState().voiceTransport).toBe('gemini_live');
      expect(useAppStore.getState().voiceStatus).toBe('listening');
      expect(useAppStore.getState().isHoldRecording).toBe(false);
      expect(startCaptureSpy).toHaveBeenCalledTimes(1);
      expect(clipStartSpy).toHaveBeenCalledTimes(0);

      // 连续推入 3 帧 16kHz PCM 音频，验证 Gemini Live Socket 实收音频帧 > 0 且 MIME 为 audio/pcm;rate=16000
      const frame = pcm16ToBase64(new Int16Array(1600).fill(512));
      micChunkHolder.current?.(frame);
      micChunkHolder.current?.(frame);
      micChunkHolder.current?.(frame);

      const frames = createdSocket!.sentJson().map(m => m.realtimeInput as
        { text?: string; audio?: { mimeType: string; data: string } } | undefined);
      expect(frames.filter(frame => frame?.text)).toHaveLength(1);
      const chunks = frames.map(frame => frame?.audio).filter(Boolean);
      expect(chunks).toHaveLength(3);
      expect(chunks.every(chunk => chunk?.data === frame)).toBe(true);
      expect(chunks[0]?.mimeType).toBe('audio/pcm;rate=16000');

      // 静音同步停采，取消静音自动恢复连续采集
      useAppStore.getState().toggleVoiceMute();
      expect(useAppStore.getState().voiceMuted).toBe(true);
      expect(stopCaptureSpy).toHaveBeenCalledTimes(1);

      useAppStore.getState().toggleVoiceMute();
      await vi.waitFor(() => {
        expect(startCaptureSpy).toHaveBeenCalledTimes(2);
      });
      expect(useAppStore.getState().voiceMuted).toBe(false);

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('7. [Store] 等待授权期间调用 stopVoiceCaptureOnLeave()，迟到授权返回后 0 启动录音器、0 启动计时器', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v24_store_gen_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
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
      clock: () => new Date('2026-12-16T12:10:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    let resolveLateHoldPerm!: () => void;
    const cancelHoldSpy = vi.fn(async () => {});
    const stopAllSpy = vi.fn(async () => {});
    let capturedRequireLocalOnly: boolean | undefined;

    const delayedClipController: VoiceClipRecorderController = {
      isRecording: false,
      startHoldRecording: vi.fn((opts) => {
        capturedRequireLocalOnly = opts?.requireLocalOnly;
        return new Promise<void>((resolve) => {
          resolveLateHoldPerm = resolve;
        });
      }),
      stopHoldRecording: vi.fn(async () => null),
      cancelHoldRecording: cancelHoldSpy,
      playAudioUri: vi.fn(async () => {}),
      stopAudioPlayback: vi.fn(),
      speakCoachText: vi.fn(),
      stopCoachSpeech: vi.fn(),
      stopAll: stopAllSpy,
    };
    setVoiceClipRecorderOverride(delayedClipController);

    try {
      // (a) device_speech 按住说话：先建连成功，然后卡在等待麦克风授权
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'device_speech',
      });
      const holdStartPromise = useAppStore.getState().startHoldToSpeak();
      await vi.waitFor(() => {
        expect(delayedClipController.startHoldRecording).toHaveBeenCalledTimes(1);
      });
      // 同时验证 device_speech 显式传入 requireLocalOnly: true
      expect(capturedRequireLocalOnly).toBe(true);

      // 授权尚未返回时用户离页
      await useAppStore.getState().stopVoiceCaptureOnLeave();

      // 迟到的授权此刻返回 -> Store 必须立即取消录音、0 进入录音态、0 启动 holdRecordingTimer
      resolveLateHoldPerm();
      const started = await holdStartPromise;
      expect(started).toBe(false);
      expect(cancelHoldSpy).toHaveBeenCalledTimes(1);
      expect(useAppStore.getState().isHoldRecording).toBe(false);
      expect(useAppStore.getState().holdRecordingSec).toBe(0);

      await vi.advanceTimersByTimeAsync(4000);
      expect(useAppStore.getState().holdRecordingSec).toBe(0);

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });

      // (b) Gemini Live startVoiceSession 等待 audioBridge.startCapture 期间调用 stopVoiceCaptureOnLeave()
      let resolveLateBridgePerm!: () => void;
      const lateStopCaptureSpy = vi.fn(async () => {});
      const lateBridgeCloseSpy = vi.fn(async () => {});
      const lateHandleCloseSpy = vi.fn(async () => {});

      const runtimeLive = createAppRuntime({
        platform: 'web',
        repository,
        secretStore: new MemorySecretStore(),
        endpointConfigStore: new LocalEndpointConfigStore({
          storage: createMemoryKeyValueStorage(),
        }),
        audioBridge: {
          startCapture: vi.fn(
            () =>
              new Promise<void>((resolve) => {
                resolveLateBridgePerm = resolve;
              })
          ),
          stopCapture: lateStopCaptureSpy,
          setMuted: vi.fn(),
          playAudioChunk: vi.fn(),
          interruptPlayback: vi.fn(),
          close: lateBridgeCloseSpy,
        },
        resolveVoiceProvider: () => ({
          provider: {
            transport: 'gemini_live',
            connect: async () => ({
              transport: 'gemini_live',
              sendAudioChunk: () => {},
              sendToolResponse: () => {},
              interrupt: () => {},
              close: lateHandleCloseSpy,
            }),
          },
          endpointId: 'ep-gemini-live',
        }),
        clock: () => new Date('2026-12-16T12:12:00.000Z'),
      });
      await runtimeLive.initialize();
      setAppRuntimeForTests(runtimeLive);
      resetAppStoreForTests();

      const liveStartPromise = useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
        enableMicrophone: true,
      });
      await vi.waitFor(() => {
        expect(resolveLateBridgePerm).toBeTypeOf('function');
      });

      await useAppStore.getState().stopVoiceCaptureOnLeave();
      resolveLateBridgePerm();
      await liveStartPromise;

      expect(lateStopCaptureSpy).toHaveBeenCalled();
      expect(lateHandleCloseSpy).toHaveBeenCalledTimes(1);
      expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
      expect(useAppStore.getState().voiceStatus).not.toBe('listening');
      expect(useAppStore.getState().voiceDurationSec).toBe(0);

      await vi.advanceTimersByTimeAsync(4000);
      expect(useAppStore.getState().voiceDurationSec).toBe(0);
    } finally {
      vi.useRealTimers();
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('8. [Store] 演示会话结束后再练一轮：voiceIsDemo 重置为 false 且正常复盘发放 XP', async () => {
    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v24_demo_reset_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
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
      clock: () => new Date('2026-12-16T12:20:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    try {
      // 1. 先跑一场演示会话（isDemo: true）-> 结束后 voiceIsDemo 为 true 且 0 XP
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'device_speech',
        isDemo: true,
      });
      expect(useAppStore.getState().voiceIsDemo).toBe(true);
      await useAppStore
        .getState()
        .sendVoiceText('今天咖啡店氛围好轻松，你平时也常来这边吗？');
      const demoFinished = await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
      expect(demoFinished).not.toBeNull();
      expect(demoFinished!.xpEarned).toBe(0);
      expect(demoFinished!.review).toBeNull();
      expect(useAppStore.getState().voiceIsDemo).toBe(true);

      // 2. 点击「再练一轮」调用 resetVoiceReviewState() -> voiceIsDemo 立刻归 false
      useAppStore.getState().resetVoiceReviewState();
      expect(useAppStore.getState().voiceIsDemo).toBe(false);

      // 3. 哪怕未手动重置，直接从演示结束态再次普通开场（startVoiceSession / startHoldToSpeak 未传 isDemo）也必须为 false 且正常发 XP
      useAppStore.setState({ voiceIsDemo: true });
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'device_speech',
      });
      expect(useAppStore.getState().voiceIsDemo).toBe(false);
      await useAppStore
        .getState()
        .sendVoiceText('我先认真听完你的想法，再慢慢说出我的感受和建议。');
      const realFinished = await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
      expect(realFinished).not.toBeNull();
      expect(realFinished!.session.isDemo).toBe(false);
      expect(realFinished!.review).not.toBeNull();
      expect(realFinished!.xpEarned).toBeGreaterThan(0);
      expect(useAppStore.getState().voiceIsDemo).toBe(false);
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('9. [Store] 同轮流式转写合并后整场回放每轮仅触发 1 次播放（绝不先 TTS 再播 WAV），且 TurnAudio 工具调用等待 onTurnComplete 后再清理缓冲', async () => {
    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v24_replay_merge_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });

    let liveSocket: MockVoiceWebSocket | null = null;
    const geminiProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaReplayMergeTest',
      providerId: 'gemini-live',
      webSocketFactory: (url) => {
        liveSocket = new MockVoiceWebSocket(url);
        queueMicrotask(() => liveSocket?.simulateOpen());
        return liveSocket;
      },
    });

    const runtime = createAppRuntime({
      platform: 'web',
      repository,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      resolveVoiceProvider: async () => ({
        provider: geminiProvider,
        endpointId: 'ep-gemini-live',
      }),
      clock: () => new Date('2026-12-16T12:30:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    const replayEvents: Array<{ kind: 'audio' | 'tts'; value: string }> = [];
    const mockReplayCtrl: VoiceClipRecorderController = {
      isRecording: false,
      startHoldRecording: vi.fn(async () => {}),
      stopHoldRecording: vi.fn(async () => null),
      cancelHoldRecording: vi.fn(async () => {}),
      playAudioUri: vi.fn(async (uri, opts) => {
        replayEvents.push({ kind: 'audio', value: uri });
        opts?.onEnded?.();
      }),
      stopAudioPlayback: vi.fn(),
      speakCoachText: vi.fn((text, opts) => {
        replayEvents.push({ kind: 'tts', value: text });
        opts?.onEnded?.();
      }),
      stopCoachSpeech: vi.fn(),
      stopAll: vi.fn(async () => {}),
    };
    setVoiceClipRecorderOverride(mockReplayCtrl);

    try {
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
      });

      const userPcm = pcm16ToBase64(new Int16Array(16_000).fill(200));
      const aiPcm = pcm16ToBase64(new Int16Array(24_000).fill(-200));
      useAppStore.getState().sendVoiceAudioChunk(userPcm);

      // 服务端同轮拆两段发送 inputTranscription 与 outputTranscription + 24kHz PCM WAV + turnComplete
      liveSocket!.simulateServerJson({
        serverContent: { inputTranscription: { text: '今天汇报时' } },
      });
      liveSocket!.simulateServerJson({
        serverContent: { inputTranscription: { text: '我语速有点快。' } },
      });
      liveSocket!.simulateServerJson({
        serverContent: {
          outputTranscription: { text: '先说结论，' },
          modelTurn: {
            parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: aiPcm } }],
          },
        },
      });
      liveSocket!.simulateServerJson({
        serverContent: {
          outputTranscription: { text: '句尾留半拍停顿会更稳。' },
          turnComplete: true,
        },
      });
      await Promise.resolve();

      const mergedTranscript = useAppStore.getState().voiceTranscript;
      expect(mergedTranscript).toHaveLength(2);
      expect(mergedTranscript[0]?.role).toBe('user');
      expect(mergedTranscript[0]?.text).toBe('今天汇报时我语速有点快。');
      expect(mergedTranscript[0]?.audioUri?.startsWith('data:audio/wav;base64,')).toBe(true);
      expect(mergedTranscript[1]?.role).toBe('assistant');
      expect(mergedTranscript[1]?.text).toBe('先说结论，句尾留半拍停顿会更稳。');
      expect(mergedTranscript[1]?.audioUri?.startsWith('data:audio/wav;base64,')).toBe(true);

      // 整场连续回放：2 轮共触发 2 次 audio 播放、0 次 TTS 朗读（绝不重复读 assistant）
      await useAppStore.getState().togglePlayFullSessionReplay(mergedTranscript);
      expect(replayEvents).toHaveLength(2);
      expect(replayEvents.map((e) => e.kind)).toEqual(['audio', 'audio']);

      // 额外验证防重逻辑：即便传入遗留的同轮未合并前导 assistant 片段（无 audioUri + 紧随带 audioUri 的合并句），也仅播放 1 次 WAV
      replayEvents.length = 0;
      await useAppStore.getState().togglePlayFullSessionReplay([
        mergedTranscript[0]!,
        {
          role: 'assistant',
          text: '先说结论，',
          timestamp: mergedTranscript[1]!.timestamp,
        },
        mergedTranscript[1]!,
      ]);
      expect(replayEvents).toHaveLength(2);
      expect(replayEvents.map((e) => e.kind)).toEqual(['audio', 'audio']);

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });

      // TurnAudio 带工具调用回合：releaseHoldToSpeak 在工具调用最终 onTurnComplete 后才清理缓冲，只记 1 条用户转写并正确挂载录音
      let turnCallIdx = 0;
      const turnToolFetch: typeof fetch = vi.fn(async () => {
        turnCallIdx += 1;
        if (turnCallIdx === 1) {
          return createJsonResponse({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionCall: {
                        name: 'search_knowledge_base',
                        args: { query: '温和拒绝' },
                      },
                    },
                  ],
                },
              },
            ],
          });
        }
        return createJsonResponse({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '【用户转写】我想温和地拒绝今晚临时加塞的任务\n【教练回复】先肯定对方的紧急感，再清晰说明你今晚的安排与明天可协助的时间。',
                  },
                ],
              },
            },
          ],
        });
      });

      const turnAudioProvider = new TurnAudioVoiceProvider({
        apiKey: 'AIzaTurnStoreBufferTest',
        providerId: 'gemini-live',
        fetchImpl: turnToolFetch,
        tts: { speak: () => {}, stop: () => {} },
      });

      const turnRuntime = createAppRuntime({
        platform: 'web',
        repository,
        secretStore: new MemorySecretStore(),
        endpointConfigStore: new LocalEndpointConfigStore({
          storage: createMemoryKeyValueStorage(),
        }),
        resolveVoiceProvider: async () => ({
          provider: turnAudioProvider,
          endpointId: 'ep-turn-audio',
        }),
        clock: () => new Date('2026-12-16T12:35:00.000Z'),
      });
      await turnRuntime.initialize();
      setAppRuntimeForTests(turnRuntime);
      resetAppStoreForTests();

      let turnRecActive = false;
      setVoiceClipRecorderOverride({
        get isRecording() {
          return turnRecActive;
        },
        startHoldRecording: vi.fn(async () => {
          turnRecActive = true;
        }),
        stopHoldRecording: vi.fn(async () => {
          turnRecActive = false;
          return {
            audioUri: 'data:audio/webm;base64,GkXfo59ChoEB',
            audioBase64: pcm16ToBase64(new Int16Array([12, -12, 24, -24])),
            mimeType: 'audio/pcm' as const,
            durationSec: 3,
            recognizedText: '我想温和地拒绝今晚临时加塞的任务',
          };
        }),
        cancelHoldRecording: vi.fn(async () => {
          turnRecActive = false;
        }),
        playAudioUri: vi.fn(async () => {}),
        stopAudioPlayback: vi.fn(),
        speakCoachText: vi.fn(),
        stopCoachSpeech: vi.fn(),
        stopAll: vi.fn(async () => {
          turnRecActive = false;
        }),
      });

      const turnHoldOk = await useAppStore.getState().startHoldToSpeak({
        voiceMode: 'kb_rag',
        transport: 'turn_audio',
      });
      expect(turnHoldOk).toBe(true);
      await useAppStore.getState().releaseHoldToSpeak();

      const turnTranscript = useAppStore.getState().voiceTranscript;
      const turnUserEntries = turnTranscript.filter((e) => e.role === 'user');
      expect(turnUserEntries).toHaveLength(1);
      expect(turnUserEntries[0]?.audioUri).toBe(
        'data:audio/webm;base64,GkXfo59ChoEB'
      );
      expect(turnTranscript.filter((e) => e.role === 'assistant')).toHaveLength(1);
      expect(useAppStore.getState().pendingVoiceClip).toBeNull();

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });
});

// ---------------------------------------------------------------------------
// 11. v2.5 语音稳定性全链路回归测试（1006 握手失败、断网重连、旧授权不杀新录音、离页静音重置、先打字后开麦、PCM -1793 防误判）
// ---------------------------------------------------------------------------

describe('v2.5 voice stability regressions', () => {
  it('1. 首次 WebSocket 1006 握手前断连（含回调异常保护）干净退出 connecting 进入 error，且允许一键重试建连', async () => {
    // (a) 底层 Provider 保护：即使外部 onError 抛异常，connect() Promise 也必定 reject，绝不永久悬挂
    const throwingProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaTest1006ThrowGuard',
      providerId: 'gemini-live',
      webSocketFactory: (url) => {
        const ws = new MockVoiceWebSocket(url);
        queueMicrotask(() => ws.simulateClose(1006, 'handshake failed'));
        return ws;
      },
    });
    await expect(
      throwingProvider.connect({
        systemInstruction: 'test',
        tools: [],
        onAudioOut: () => {},
        onTranscript: () => {},
        onToolCall: () => {},
        onError: () => {
          throw new Error('simulated callback crash');
        },
      })
    ).rejects.toThrow();

    // (b) Store 端到端：第 1 次连接 1006 握手失败不触发 TDZ 也不卡死 connecting -> 进入 error -> 第 2 次重试成功建连
    let connectAttempt = 0;
    const sockets: MockVoiceWebSocket[] = [];
    const geminiProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaTest1006StoreRetry',
      providerId: 'gemini-live',
      webSocketFactory: (url) => {
        connectAttempt += 1;
        const ws = new MockVoiceWebSocket(url);
        sockets.push(ws);
        if (connectAttempt === 1) {
          queueMicrotask(() => ws.simulateClose(1006, 'abnormal closure'));
        } else {
          queueMicrotask(() => ws.simulateOpen());
        }
        return ws;
      },
    });

    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v25_1006_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const runtime = createAppRuntime({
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
        close: vi.fn(async () => {}),
      },
      resolveVoiceProvider: async () => ({
        provider: geminiProvider,
        endpointId: 'ep-gemini-1006',
      }),
      clock: () => new Date('2026-12-16T14:00:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    try {
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
        enableMicrophone: true,
      });

      expect(useAppStore.getState().voiceStatus).toBe('error');
      expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
      expect(useAppStore.getState().voiceMicActive).toBe(false);
      expect(useAppStore.getState().voiceErrorMessage).toBeTruthy();

      // 一键重试 -> 成功建连
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
        enableMicrophone: true,
      });
      expect(connectAttempt).toBe(2);
      expect(useAppStore.getState().voiceStatus).toBe('listening');
      expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();
      expect(useAppStore.getState().voiceMicActive).toBe(true);

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('2. 已连接后断网（onDisconnect）立刻清空活跃会话与麦克风态并切入 error，再次点击可建立全新连接', async () => {
    const sockets: MockVoiceWebSocket[] = [];
    const bridgeCloseSpy = vi.fn(async () => {});
    const geminiProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaTestDisconnectReconnect',
      providerId: 'gemini-live',
      webSocketFactory: (url) => {
        const ws = new MockVoiceWebSocket(url);
        sockets.push(ws);
        queueMicrotask(() => ws.simulateOpen());
        return ws;
      },
    });

    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v25_disconnect_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const runtime = createAppRuntime({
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
      resolveVoiceProvider: async () => ({
        provider: geminiProvider,
        endpointId: 'ep-gemini-disconnect',
      }),
      clock: () => new Date('2026-12-16T14:05:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    try {
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
        enableMicrophone: true,
      });
      const firstSessionId = useAppStore.getState().activeVoiceSessionId;
      expect(firstSessionId).not.toBeNull();
      expect(useAppStore.getState().voiceStatus).toBe('listening');
      expect(useAppStore.getState().voiceMicActive).toBe(true);

      // 模拟通话中途断网
      sockets[0]!.simulateClose(1006, 'network lost');
      await Promise.resolve();

      expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
      expect(useAppStore.getState().voiceStatus).toBe('error');
      expect(useAppStore.getState().voiceMicActive).toBe(false);
      expect(useAppStore.getState().voiceErrorMessage).toBeTruthy();
      expect(bridgeCloseSpy).toHaveBeenCalled();

      // 重连 -> 创建全新连接与新会话
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
        enableMicrophone: true,
      });
      expect(sockets).toHaveLength(2);
      expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();
      expect(useAppStore.getState().activeVoiceSessionId).not.toBe(
        firstSessionId
      );
      expect(useAppStore.getState().voiceStatus).toBe('listening');
      expect(useAppStore.getState().voiceMicActive).toBe(true);

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('3. 过期授权不误杀新录音：第 1 次迟到授权在第 2 次新录音已开始后才返回，绝不调用 cancelHoldRecording 且第 2 次录音不受影响', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v25_stale_hold_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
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
      clock: () => new Date('2026-12-16T14:10:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    let callIdx = 0;
    let resolveFirstLatePerm!: () => void;
    let recordingActive = false;
    const cancelHoldSpy = vi.fn(async () => {
      recordingActive = false;
    });

    setVoiceClipRecorderOverride({
      get isRecording() {
        return recordingActive;
      },
      startHoldRecording: vi.fn(() => {
        callIdx += 1;
        if (callIdx === 1) {
          return new Promise<void>((resolve) => {
            resolveFirstLatePerm = resolve;
          });
        }
        recordingActive = true;
        return Promise.resolve();
      }),
      stopHoldRecording: vi.fn(async () => {
        recordingActive = false;
        return null;
      }),
      cancelHoldRecording: cancelHoldSpy,
      playAudioUri: vi.fn(async () => {}),
      stopAudioPlayback: vi.fn(),
      speakCoachText: vi.fn(),
      stopCoachSpeech: vi.fn(),
      stopAll: vi.fn(async () => {
        recordingActive = false;
      }),
    });

    try {
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'device_speech',
      });

      // 第 1 次按住录音卡在等待麦克风授权
      const firstHoldPromise = useAppStore.getState().startHoldToSpeak();
      await vi.waitFor(() => {
        expect(resolveFirstLatePerm).toBeTypeOf('function');
      });

      // 第 2 次新按住录音立即开始并进入录音态
      const secondHoldOk = await useAppStore.getState().startHoldToSpeak();
      expect(secondHoldOk).toBe(true);
      expect(useAppStore.getState().isHoldRecording).toBe(true);

      // 此刻第 1 次迟到授权才返回 -> 严禁调用全局 cancelHoldRecording()，第 2 次录音与计时器不受任何影响！
      resolveFirstLatePerm();
      const firstHoldOk = await firstHoldPromise;
      expect(firstHoldOk).toBe(false);
      expect(cancelHoldSpy).not.toHaveBeenCalled();
      expect(useAppStore.getState().isHoldRecording).toBe(true);
      expect(recordingActive).toBe(true);

      await vi.advanceTimersByTimeAsync(2000);
      expect(useAppStore.getState().holdRecordingSec).toBe(2);

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      vi.useRealTimers();
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('4. 先切页（触发 setMuted(true)）再新开 Gemini Live：真实 WebAudioBridge 重置静音且正常外发 PCM 帧', async () => {
    let createdSocket: MockVoiceWebSocket | null = null;
    const geminiProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaTestLeaveThenStart',
      providerId: 'gemini-live',
      webSocketFactory: (url) => {
        createdSocket = new MockVoiceWebSocket(url);
        queueMicrotask(() => createdSocket?.simulateOpen());
        return createdSocket;
      },
    });

    let processorCb: ((ev: { inputBuffer: { getChannelData: (c: number) => Float32Array } }) => void) | null = null;
    const realWebBridge = new WebAudioBridge({
      microphone: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop: vi.fn() }],
        }),
        audioContextFactory: () =>
          ({
            sampleRate: 16000,
            currentTime: 0,
            state: 'running',
            destination: {},
            resume: vi.fn(async () => {}),
            close: vi.fn(async () => {}),
            createMediaStreamSource: () => ({
              connect: vi.fn(),
              disconnect: vi.fn(),
            }),
            createScriptProcessor: () => {
              const node = {
                onaudioprocess: null as typeof processorCb,
                connect: vi.fn(() => {
                  processorCb = node.onaudioprocess;
                }),
                disconnect: vi.fn(),
              };
              return node;
            },
            createBuffer: () => ({
              getChannelData: () => new Float32Array(0),
            }),
            createBufferSource: () => ({
              buffer: null,
              onended: null,
              connect: vi.fn(),
              disconnect: vi.fn(),
              start: vi.fn(),
              stop: vi.fn(),
            }),
          }) as unknown as WebAudioContextLike,
      },
    });

    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v25_leave_mute_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const runtime = createAppRuntime({
      platform: 'web',
      repository,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      audioBridge: realWebBridge,
      resolveVoiceProvider: async () => ({
        provider: geminiProvider,
        endpointId: 'ep-gemini-leave-mute',
      }),
      clock: () => new Date('2026-12-16T14:15:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    try {
      // 模拟用户先切换离开页面 -> WebAudioBridge 内部 muted 置为 true
      await useAppStore.getState().stopVoiceCaptureOnLeave();
      expect(realWebBridge.microphone.isMuted).toBe(true);

      // 回到页面开启新的 Gemini Live 实时语音会话 -> 必须显式重置静音并发送真实 PCM 帧
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
        enableMicrophone: true,
      });
      expect(useAppStore.getState().voiceMuted).toBe(false);
      expect(useAppStore.getState().voiceMicActive).toBe(true);
      expect(realWebBridge.microphone.isMuted).toBe(false);

      // 触发真实音频采集回调
      expect(processorCb).toBeTypeOf('function');
      const sampleInput = new Float32Array(512).fill(0.25);
      processorCb!({
        inputBuffer: { getChannelData: () => sampleInput },
      });

      const audioFrames = createdSocket!
        .sentJson()
        .filter((msg) => Boolean(msg.realtimeInput));
      expect(audioFrames.length).toBeGreaterThan(0);

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('5. 先键盘打字建连 Gemini Live（voiceMicActive=false），再调用 enableLiveMic() 开麦后 voiceMicActive=true 且实收 PCM 帧 > 0', async () => {
    let createdSocket: MockVoiceWebSocket | null = null;
    const geminiProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaTestTypeThenMic',
      providerId: 'gemini-live',
      webSocketFactory: (url) => {
        createdSocket = new MockVoiceWebSocket(url);
        queueMicrotask(() => createdSocket?.simulateOpen());
        return createdSocket;
      },
    });

    const micChunkHolder: { current: ((b64: string) => void) | null } = {
      current: null,
    };
    const startCaptureSpy = vi.fn(async (onChunk: (b64: string) => void) => {
      micChunkHolder.current = onChunk;
    });
    const setMutedSpy = vi.fn();

    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v25_type_mic_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const runtime = createAppRuntime({
      platform: 'web',
      repository,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      audioBridge: {
        startCapture: startCaptureSpy,
        stopCapture: vi.fn(async () => {
          micChunkHolder.current = null;
        }),
        setMuted: setMutedSpy,
        playAudioChunk: vi.fn(),
        interruptPlayback: vi.fn(),
        close: vi.fn(async () => {
          micChunkHolder.current = null;
        }),
      },
      resolveVoiceProvider: async () => ({
        provider: geminiProvider,
        endpointId: 'ep-gemini-type-mic',
      }),
      clock: () => new Date('2026-12-16T14:20:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    try {
      // 模拟键盘发起 Live 会话（enableMicrophone: false）
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
        enableMicrophone: false,
      });
      await useAppStore.getState().sendVoiceText('我先用文字打个招呼');

      expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();
      expect(useAppStore.getState().voiceTransport).toBe('gemini_live');
      expect(useAppStore.getState().voiceMicActive).toBe(false);
      expect(startCaptureSpy).toHaveBeenCalledTimes(0);

      // 点击主按钮「开启麦克风开始对话」-> 调用 enableLiveMic()
      const enabled = await useAppStore.getState().enableLiveMic();
      expect(enabled).toBe(true);
      expect(useAppStore.getState().voiceMicActive).toBe(true);
      expect(useAppStore.getState().voiceStatus).toBe('listening');
      expect(startCaptureSpy).toHaveBeenCalledTimes(1);

      // 推入 PCM 帧 -> Socket 实收帧 > 0
      micChunkHolder.current?.(pcm16ToBase64(new Int16Array(320).fill(600)));
      const audioFrames = createdSocket!
        .sentJson()
        .filter(msg => (msg.realtimeInput as { audio?: unknown } | undefined)?.audio);
      expect(audioFrames.length).toBe(1);

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('6. 合法 PCM 帧首样本 -1793（0xFF 0xF8）以 audio/pcm 正常发送给 Gemini Live（0 误判），同时仍拦截显式非 PCM 与未声明多字节容器头', async () => {
    let createdSocket: MockVoiceWebSocket | null = null;
    const errors: VoiceError[] = [];

    const provider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaTestPcmNeg1793',
      providerId: 'gemini-live',
      webSocketFactory: (url) => {
        createdSocket = new MockVoiceWebSocket(url);
        queueMicrotask(() => createdSocket?.simulateOpen());
        return createdSocket;
      },
    });

    const handle = await provider.connect({
      systemInstruction: '测试合法 PCM 样本 -1793',
      tools: [],
      onAudioOut: () => {},
      onTranscript: () => {},
      onToolCall: () => {},
      onError: (err) => errors.push(err),
    });

    // Int16 little-endian: -1793 = 0xF8FF -> 首两字节为 [0xFF, 0xF8]，正是 ADTS 同步字碰撞样本！
    const pcmSamples = new Int16Array([-1793, 120, -450, 880, 0, -1793]);
    const rawBytes = new Uint8Array(pcmSamples.buffer);
    expect(rawBytes[0]).toBe(0xff);
    expect(rawBytes[1]).toBe(0xf8);
    expect(detectAudioMimeFromBytes(rawBytes)).toBe('audio/aac');

    const pcmBase64 = pcm16ToBase64(pcmSamples);
    const sentBefore = createdSocket!.sentRaw.length;

    // 显式声明 mimeType='audio/pcm' -> 必须信任裸 PCM 直接发送，0 错误
    handle.sendAudioChunk(pcmBase64, 'audio/pcm');
    expect(errors).toHaveLength(0);
    expect(createdSocket!.sentRaw.length).toBe(sentBefore + 1);

    // 未声明 mimeType 但字节仅为 -1793 PCM（非确定多字节容器头 ftyp/RIFF/EBML）-> 同样不被 ADTS 误判
    handle.sendAudioChunk(pcmBase64);
    expect(errors).toHaveLength(0);
    expect(createdSocket!.sentRaw.length).toBe(sentBefore + 2);

    // 显式声明非 PCM（audio/aac / audio/mp4）-> 必须拦截
    handle.sendAudioChunk(pcmBase64, 'audio/aac');
    expect(errors).toHaveLength(1);
    expect(errors[0]?.code).toBe('UNSUPPORTED_AUDIO_FORMAT');
    expect(createdSocket!.sentRaw.length).toBe(sentBefore + 2);

    // 未声明 mimeType 但命中确定多字节容器头（RIFF/WAVE、ftyp/MP4、EBML/WebM）-> 必须拦截
    const riffWavBytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
    ]);
    const ebmlWebmBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00]);
    handle.sendAudioChunk(bytesToBase64(riffWavBytes));
    handle.sendAudioChunk(bytesToBase64(ebmlWebmBytes));
    expect(errors).toHaveLength(3);
    expect(errors[1]?.code).toBe('UNSUPPORTED_AUDIO_FORMAT');
    expect(errors[2]?.code).toBe('UNSUPPORTED_AUDIO_FORMAT');
    expect(createdSocket!.sentRaw.length).toBe(sentBefore + 2);

    await handle.close();
  });
});

// ---------------------------------------------------------------------------
// 11. v2.6 语音边界、触摸系统取消、换篇防卡死、503 重试与 Live 资源隔离回归测试
// ---------------------------------------------------------------------------

describe('v2.6 Voice Edge Cases & Live Resource Isolation Regressions', () => {
  it('1. Web pointercancel / touchcancel 严格绑定 handleSystemCancelHoldGesture，授权前/短按(123ms)/长按(1.1s)取消均 0 音频请求 0 活动音轨', async () => {
    // 1) 校验 app/(tabs)/speak.tsx 静态绑定：pointercancel 与 touchcancel 严格绑定到 handleSystemCancelHoldGesture，绝不绑定到 finalizeHoldRelease / onGlobalRelease
    const speakSource = fs.readFileSync(
      path.resolve(process.cwd(), 'app/(tabs)/speak.tsx'),
      'utf8'
    );
    expect(speakSource).toContain('handleSystemCancelHoldGesture');
    expect(speakSource).toContain(
      "window.addEventListener('pointercancel', onGlobalSystemCancel, true)"
    );
    expect(speakSource).toContain(
      "window.addEventListener('touchcancel', onGlobalSystemCancel, true)"
    );
    expect(speakSource).not.toContain(
      "window.addEventListener('pointercancel', onGlobalRelease"
    );
    expect(speakSource).not.toContain(
      "window.addEventListener('touchcancel', onGlobalRelease"
    );
    expect(speakSource).toMatch(
      /nativeEvent\.type === 'pointercancel' \|\|\s*nativeEvent\.type === 'touchcancel'/
    );

    // 2) 端到端验证授权前取消、短按(123ms)取消、长按(1.1s)取消均确保 0 fetch POST、0 活动音轨、不进入轻点续录
    const fetchMock = vi.fn(async () =>
      createJsonResponse({
        candidates: [{ content: { parts: [{ text: '不应发出请求' }] } }],
      })
    );

    let activeTrackCount = 0;
    let delayedResolveStream: ((stream: { getTracks: () => Array<{ stop: () => void }> }) => void) | null = null;
    let mediaCallCount = 0;

    const createTrackedStream = () => {
      let stopped = false;
      activeTrackCount += 1;
      return {
        getTracks: () => [
          {
            stop: () => {
              if (!stopped) {
                stopped = true;
                activeTrackCount -= 1;
              }
            },
          },
        ],
      };
    };

    class CancelTestMediaRecorder implements WebMediaRecorderLike {
      state: 'inactive' | 'recording' | 'paused' = 'inactive';
      readonly mimeType = 'audio/webm';
      ondataavailable: WebMediaRecorderLike['ondataavailable'] = null;
      onstop: (() => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      start(): void {
        this.state = 'recording';
      }
      stop(): void {
        this.state = 'inactive';
        this.ondataavailable?.({
          data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], {
            type: 'audio/webm',
          }),
        });
        this.onstop?.();
      }
    }

    const webRecorder = createWebVoiceClipRecorder({
      getUserMedia: () => {
        mediaCallCount += 1;
        if (mediaCallCount === 1) {
          // 第 1 次：模拟授权前取消（延迟授权）
          return new Promise((resolve) => {
            delayedResolveStream = resolve;
          });
        }
        return Promise.resolve(createTrackedStream());
      },
      MediaRecorderCtor: CancelTestMediaRecorder as never,
      SpeechRecognitionCtor: null,
    });

    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v26_cancel_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const runtime = createAppRuntime({
      platform: 'web',
      repository,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      resolveVoiceProvider: async () => ({
        provider: new TurnAudioVoiceProvider({
          apiKey: 'AIzaTestCancelKey',
          providerId: 'gemini-live',
          fetchImpl: fetchMock as unknown as typeof fetch,
          tts: { speak: () => {}, stop: () => {} },
        }),
        endpointId: 'ep-turn-cancel',
      }),
      clock: () => new Date('2026-12-16T16:00:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();
    setVoiceClipRecorderOverride(webRecorder);

    try {
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'turn_audio',
      });

      // 场景 A：授权前 pointercancel/touchcancel -> 取消后迟到授权必须立即释放轨道，0 请求 0 活轨
      const beforeAuthPromise = useAppStore.getState().startHoldToSpeak();
      await vi.waitFor(() => {
        expect(delayedResolveStream).toBeTypeOf('function');
      });
      await useAppStore.getState().cancelHoldToSpeak();
      delayedResolveStream!(createTrackedStream());
      expect(await beforeAuthPromise).toBe(false);
      expect(useAppStore.getState().isHoldRecording).toBe(false);
      expect(activeTrackCount).toBe(0);
      expect(fetchMock).toHaveBeenCalledTimes(0);

      // 场景 B：短按（~123ms）收到 pointercancel / touchcancel -> 严格取消不续录，0 请求 0 活轨
      const shortStarted = await useAppStore.getState().startHoldToSpeak();
      expect(shortStarted).toBe(true);
      expect(useAppStore.getState().isHoldRecording).toBe(true);
      expect(activeTrackCount).toBe(1);
      await new Promise((r) => setTimeout(r, 25));
      await useAppStore.getState().cancelHoldToSpeak();
      expect(useAppStore.getState().isHoldRecording).toBe(false);
      expect(activeTrackCount).toBe(0);
      expect(fetchMock).toHaveBeenCalledTimes(0);

      // 场景 C：长按（~1.1s 模拟）收到 pointercancel / touchcancel -> 严格取消丢弃录音，0 请求 0 活轨
      const longStarted = await useAppStore.getState().startHoldToSpeak();
      expect(longStarted).toBe(true);
      expect(useAppStore.getState().isHoldRecording).toBe(true);
      expect(activeTrackCount).toBe(1);
      await useAppStore.getState().cancelHoldToSpeak();
      expect(useAppStore.getState().isHoldRecording).toBe(false);
      expect(useAppStore.getState().pendingVoiceClip).toBeNull();
      expect(activeTrackCount).toBe(0);
      expect(fetchMock).toHaveBeenCalledTimes(0);

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('2. TurnAudio 语音查库中途「换一篇」立即中止在途请求并解除 turnComplete 挂起，绝不卡死且可继续发言或结束复盘', async () => {
    let fetchCount = 0;
    let secondRequestAborted = false;
    let secondRequestStarted!: () => void;
    const secondRequestStartedPromise = new Promise<void>((resolve) => {
      secondRequestStarted = resolve;
    });
    const capturedBodies: Array<Record<string, unknown>> = [];

    const mockFetch: typeof fetch = vi.fn((_url, init) => {
      fetchCount += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      capturedBodies.push(body);

      if (fetchCount === 1) {
        // 第 1 次 POST：返回 search_knowledge_base 工具调用，触发 Store 等待 turnDonePromise
        return Promise.resolve(
          createJsonResponse({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionCall: {
                        name: 'search_knowledge_base',
                        args: { query: '非暴力沟通', limit: 2 },
                      },
                    },
                  ],
                },
              },
            ],
          })
        );
      }

      if (fetchCount === 2) {
        // 第 2 次 POST（工具回调后）：在途挂起，等待换篇中止
        secondRequestStarted();
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            secondRequestAborted = true;
            const abortErr = new Error('The operation was aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      }

      // 第 3 次 POST（换篇后的新发言）：正常返回
      return Promise.resolve(
        createJsonResponse({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '【用户转写】换到第二篇后我来练一句\n【教练回复】很好，已经切换到新文档继续练习！',
                  },
                ],
              },
            },
          ],
        })
      );
    });

    let clipCounter = 0;
    let recordingSwitchActive = false;
    const mockRecorder: VoiceClipRecorderController = {
      get isRecording() {
        return recordingSwitchActive;
      },
      startHoldRecording: vi.fn(async () => {
        recordingSwitchActive = true;
      }),
      stopHoldRecording: vi.fn(async () => {
        recordingSwitchActive = false;
        clipCounter += 1;
        return {
          audioUri: `data:audio/wav;base64,UklGRg==`,
          audioBase64: pcm16ToBase64(new Int16Array([100, 200, 300, 400])),
          mimeType: 'audio/pcm' as const,
          durationSec: 2,
          recognizedText: `第 ${clipCounter} 轮发言`,
        };
      }),
      cancelHoldRecording: vi.fn(async () => {
        recordingSwitchActive = false;
      }),
      playAudioUri: vi.fn(async () => {}),
      stopAudioPlayback: vi.fn(),
      speakCoachText: vi.fn(),
      stopCoachSpeech: vi.fn(),
      stopAll: vi.fn(async () => {
        recordingSwitchActive = false;
      }),
    };

    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v26_switch_doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const runtime = createAppRuntime({
      platform: 'web',
      repository,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      resolveVoiceProvider: async () => ({
        provider: new TurnAudioVoiceProvider({
          apiKey: 'AIzaTestSwitchDoc',
          providerId: 'gemini-live',
          fetchImpl: mockFetch,
          tts: { speak: () => {}, stop: () => {} },
        }),
        endpointId: 'ep-turn-switch',
      }),
      clock: () => new Date('2026-12-16T16:10:00.000Z'),
    });
    await runtime.initialize();
    await seedSampleKnowledgeItems(repository);
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();
    setVoiceClipRecorderOverride(mockRecorder);

    try {
      await useAppStore.getState().refreshAll();
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'doc_quiz',
        loadedKnowledgeIds: ['kb-1'],
        transport: 'turn_audio',
      });

      expect(await useAppStore.getState().startHoldToSpeak()).toBe(true);
      const releasePromise = useAppStore.getState().releaseHoldToSpeak();

      // 等到工具回调后的第 2 次 HTTP 请求真正发出并挂起
      await secondRequestStartedPromise;
      expect(useAppStore.getState().voiceSubmitting).toBe(true);

      // 查库中途点击「换一篇」切换到 kb-2
      const switched = await useAppStore.getState().switchVoiceDocument('kb-2');
      expect(switched?.contextUpdated).toBe(true);
      expect(secondRequestAborted).toBe(true);

      // releaseHoldToSpeak 必须立刻 resolve，严禁永久挂起！
      const releasedClip = await Promise.race([
        releasePromise,
        new Promise<'HUNG'>((resolve) => setTimeout(() => resolve('HUNG'), 800)),
      ]);
      expect(releasedClip).not.toBe('HUNG');
      expect(useAppStore.getState().voiceSubmitting).toBe(false);
      expect(useAppStore.getState().activeVoiceSessionId).not.toBeNull();
      expect(useAppStore.getState().voiceStatus).toBe('listening');

      // 换篇后可立刻继续按住说话并携带 kb-2 上下文成功提交，且可正常结束复盘
      expect(await useAppStore.getState().startHoldToSpeak()).toBe(true);
      await useAppStore.getState().releaseHoldToSpeak();
      expect(fetchCount).toBe(3);
      expect(JSON.stringify(capturedBodies[2]?.system_instruction)).toContain('kb-2');
      expect(useAppStore.getState().voiceSubmitting).toBe(false);

      const finished = await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
      expect(finished).not.toBeNull();
      expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
    } finally {
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('3. TurnAudio HTTP 503 失败后保留原声草稿且不摧毁会话，支持立即重试发送原声或直接再次按住说话恢复提交', async () => {
    let fetchCount = 0;
    const capturedBodies: Array<Record<string, unknown>> = [];

    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      fetchCount += 1;
      capturedBodies.push(
        JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      );

      // 第 1 次 & 第 3 次返回 HTTP 503；第 2 次（重试）& 第 4 次（重新按住说话）返回 200
      if (fetchCount === 1 || fetchCount === 3) {
        return createJsonResponse(
          { error: { message: 'Service Unavailable' } },
          503
        );
      }

      return createJsonResponse({
        candidates: [
          {
            content: {
              parts: [
                {
                  text:
                    fetchCount === 2
                      ? '【用户转写】第一轮重发原声成功\n【教练回复】收到你的第一轮原声了！'
                      : '【用户转写】报错后再次按住说话成功\n【教练回复】收到你的新一轮发言了！',
                },
              ],
            },
          },
        ],
      });
    });

    const pcmA = pcm16ToBase64(new Int16Array([11, 22, 33, 44]));
    const pcmB = pcm16ToBase64(new Int16Array([55, 66, 77, 88]));
    let recordSeq = 0;
    let recording503Active = false;

    const mockRecorder: VoiceClipRecorderController = {
      get isRecording() {
        return recording503Active;
      },
      startHoldRecording: vi.fn(async () => {
        recording503Active = true;
      }),
      stopHoldRecording: vi.fn(async () => {
        recording503Active = false;
        recordSeq += 1;
        const base64 = recordSeq === 1 ? pcmA : pcmB;
        return {
          audioUri: `data:audio/wav;base64,${base64}`,
          audioBase64: base64,
          mimeType: 'audio/pcm' as const,
          durationSec: 3,
          recognizedText: '',
        };
      }),
      cancelHoldRecording: vi.fn(async () => {
        recording503Active = false;
      }),
      playAudioUri: vi.fn(async () => {}),
      stopAudioPlayback: vi.fn(),
      speakCoachText: vi.fn(),
      stopCoachSpeech: vi.fn(),
      stopAll: vi.fn(async () => {
        recording503Active = false;
      }),
    };

    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v26_503_retry_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const runtime = createAppRuntime({
      platform: 'web',
      repository,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      resolveVoiceProvider: async () => ({
        provider: new TurnAudioVoiceProvider({
          apiKey: 'AIzaTest503Retry',
          providerId: 'gemini-live',
          fetchImpl: mockFetch,
          tts: { speak: () => {}, stop: () => {} },
        }),
        endpointId: 'ep-turn-503',
      }),
      clock: () => new Date('2026-12-16T16:15:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();
    setVoiceClipRecorderOverride(mockRecorder);

    try {
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'turn_audio',
      });
      const initialSessionId = useAppStore.getState().activeVoiceSessionId;
      expect(initialSessionId).not.toBeNull();

      // 1) 第 1 轮录音提交遇 HTTP 503：保留完整原声草稿且会话不被摧毁
      expect(await useAppStore.getState().startHoldToSpeak()).toBe(true);
      await useAppStore.getState().releaseHoldToSpeak();

      expect(fetchCount).toBe(1);
      expect(useAppStore.getState().activeVoiceSessionId).toBe(initialSessionId);
      expect(useAppStore.getState().voiceStatus).toBe('error');
      expect(useAppStore.getState().voiceErrorMessage).toContain('503');
      expect(useAppStore.getState().pendingVoiceClip).toMatchObject({
        audioBase64: pcmA,
        mimeType: 'audio/pcm',
        durationSec: 3,
      });

      // 2) 点击「重试发送原声」直接重提 pendingVoiceClip -> 成功且未重复堆叠失败的旧 user 轮次
      const retriedOk = await useAppStore.getState().retryPendingVoiceClip();
      expect(retriedOk).toBe(true);
      expect(fetchCount).toBe(2);
      expect((capturedBodies[1]?.contents as unknown[]).length).toBe(1);
      expect(useAppStore.getState().pendingVoiceClip).toBeNull();
      expect(useAppStore.getState().voiceErrorMessage).toBeNull();
      expect(useAppStore.getState().voiceStatus).toBe('listening');
      expect(
        useAppStore
          .getState()
          .voiceTranscript.some((e) => e.text.includes('第一轮重发原声成功'))
      ).toBe(true);

      // 3) 第 2 轮录音再次遇 HTTP 503，然后用户不点重试而是直接再次「按住说话」-> 清除错误态并立即录制提交成功
      expect(await useAppStore.getState().startHoldToSpeak()).toBe(true);
      await useAppStore.getState().releaseHoldToSpeak();
      expect(fetchCount).toBe(3);
      expect(useAppStore.getState().voiceStatus).toBe('error');
      expect(useAppStore.getState().pendingVoiceClip?.audioBase64).toBe(pcmB);

      const holdAgainOk = await useAppStore.getState().startHoldToSpeak();
      expect(holdAgainOk).toBe(true);
      expect(useAppStore.getState().isHoldRecording).toBe(true);
      expect(useAppStore.getState().voiceErrorMessage).toBeNull();
      await useAppStore.getState().releaseHoldToSpeak();

      expect(fetchCount).toBe(4);
      expect(useAppStore.getState().voiceStatus).toBe('listening');
      expect(
        useAppStore
          .getState()
          .voiceTranscript.some((e) => e.text.includes('报错后再次按住说话成功'))
      ).toBe(true);

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('4. Live 旧授权过期清理严格隔离自身捕获实例（绝不关闭新会话麦）& 建连后落库前断线阻止开麦（0 startCapture）', async () => {
    // 场景 A：旧会话 A 的 getUserMedia 延迟返回，期间新会话 B 已成功占用共享 WebAudioBridge 开麦
    let socketCounter = 0;
    const sockets: MockVoiceWebSocket[] = [];
    const geminiProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaTestLiveIsolation',
      providerId: 'gemini-live',
      webSocketFactory: (url) => {
        socketCounter += 1;
        const ws = new MockVoiceWebSocket(`${url}&s=${socketCounter}`);
        sockets.push(ws);
        queueMicrotask(() => ws.simulateOpen());
        return ws;
      },
    });

    const trackAStop = vi.fn();
    const trackBStop = vi.fn();
    let resolveMediaA!: (stream: { getTracks: () => Array<{ stop: () => void }> }) => void;
    let getUserMediaCalls = 0;
    let activeProcessorCb:
      | ((ev: { inputBuffer: { getChannelData: (c: number) => Float32Array } }) => void)
      | null = null;

    const sharedWebBridge = new WebAudioBridge({
      microphone: {
        getUserMedia: () => {
          getUserMediaCalls += 1;
          if (getUserMediaCalls === 1) {
            return new Promise((resolve) => {
              resolveMediaA = resolve;
            });
          }
          return Promise.resolve({
            getTracks: () => [{ stop: trackBStop }],
          });
        },
        audioContextFactory: () =>
          ({
            sampleRate: 16000,
            currentTime: 0,
            state: 'running',
            destination: {},
            resume: vi.fn(async () => {}),
            close: vi.fn(async () => {}),
            createMediaStreamSource: () => ({
              connect: vi.fn(),
              disconnect: vi.fn(),
            }),
            createScriptProcessor: () => {
              const node = {
                onaudioprocess: null as typeof activeProcessorCb,
                connect: vi.fn(() => {
                  activeProcessorCb = node.onaudioprocess;
                }),
                disconnect: vi.fn(),
              };
              return node;
            },
            createBuffer: () => ({
              getChannelData: () => new Float32Array(0),
            }),
            createBufferSource: () => ({
              buffer: null,
              onended: null,
              connect: vi.fn(),
              disconnect: vi.fn(),
              start: vi.fn(),
              stop: vi.fn(),
            }),
          }) as unknown as WebAudioContextLike,
      },
    });

    const repoA = new IndexedDbRepository({
      dbName: `lumitalk_v26_live_iso_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const runtimeA = createAppRuntime({
      platform: 'web',
      repository: repoA,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      audioBridge: sharedWebBridge,
      resolveVoiceProvider: async () => ({
        provider: geminiProvider,
        endpointId: 'ep-gemini-iso',
      }),
      clock: () => new Date('2026-12-16T16:20:00.000Z'),
    });
    await runtimeA.initialize();
    setAppRuntimeForTests(runtimeA);
    resetAppStoreForTests();

    try {
      // 会话 A 启动并在 getUserMedia 处挂起
      const startAPromise = useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
        enableMicrophone: true,
      });
      await vi.waitFor(() => {
        expect(resolveMediaA).toBeTypeOf('function');
      });

      // 会话 B 立即启动并获取麦克风 stream B 成功开麦
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
        enableMicrophone: true,
      });
      expect(useAppStore.getState().voiceMicActive).toBe(true);
      expect(sharedWebBridge.microphone.isActive).toBe(true);
      expect(trackBStop).toHaveBeenCalledTimes(0);

      // 此刻会话 A 的旧授权 stream A 迟到返回 -> 仅停止 stream A，绝不关闭会话 B 的 stream B 与共享采集！
      resolveMediaA({ getTracks: () => [{ stop: trackAStop }] });
      await startAPromise;

      expect(trackAStop).toHaveBeenCalledTimes(1);
      expect(trackBStop).toHaveBeenCalledTimes(0);
      expect(sharedWebBridge.microphone.isActive).toBe(true);
      expect(useAppStore.getState().voiceMicActive).toBe(true);

      // 会话 B 依然持续向 Socket B 正常推流 PCM 帧
      expect(activeProcessorCb).toBeTypeOf('function');
      activeProcessorCb!({
        inputBuffer: { getChannelData: () => new Float32Array(320).fill(0.2) },
      });
      // A was superseded while waiting for permission; only B may open a socket.
      expect(sockets).toHaveLength(1);
      const socketBAudioFrames = sockets[0]!
        .sentJson()
        .filter((msg) => Boolean(msg.realtimeInput));
      expect(socketBAudioFrames.length).toBeGreaterThan(0);

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }

    // 场景 B：connect() 成功之后、落库 upsertSession 返回之前触发 onDisconnect -> 严禁开麦（0 startCapture）
    const startCaptureSpy = vi.fn(async () => {});
    const handleCloseSpy = vi.fn(async () => {});
    let capturedOnDisconnect: ((reason?: string) => void) | undefined;

    const repoB = new IndexedDbRepository({
      dbName: `lumitalk_v26_live_drop_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    // 拦截 runInTransaction，在首次写入 voiceRepo.upsertSession 前模拟 WebSocket 瞬断
    const originalRunInTx = repoB.runInTransaction.bind(repoB);
    let droppedOnce = false;
    repoB.runInTransaction = (async <T,>(
      fn: Parameters<typeof repoB.runInTransaction<T>>[0]
    ): Promise<T> => {
      return originalRunInTx(async (tx) => {
        const origUpsert = tx.voiceRepo.upsertSession.bind(tx.voiceRepo);
        tx.voiceRepo.upsertSession = async (session) => {
          if (!droppedOnce && capturedOnDisconnect) {
            droppedOnce = true;
            capturedOnDisconnect('pre_persist_socket_drop');
          }
          return origUpsert(session);
        };
        return fn(tx);
      });
    }) as typeof repoB.runInTransaction;

    const runtimeB = createAppRuntime({
      platform: 'web',
      repository: repoB,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      audioBridge: {
        startCapture: startCaptureSpy,
        stopCapture: vi.fn(async () => {}),
        setMuted: vi.fn(),
        playAudioChunk: vi.fn(),
        interruptPlayback: vi.fn(),
        close: vi.fn(async () => {}),
      },
      resolveVoiceProvider: async () => ({
        provider: {
          transport: 'gemini_live' as const,
          connect: async (cfg) => {
            capturedOnDisconnect = cfg.onDisconnect;
            return {
              transport: 'gemini_live' as const,
              sendAudioChunk: () => {},
              sendToolResponse: () => {},
              interrupt: () => {},
              close: handleCloseSpy,
            };
          },
        },
        endpointId: 'ep-gemini-drop',
      }),
      clock: () => new Date('2026-12-16T16:22:00.000Z'),
    });
    await runtimeB.initialize();
    setAppRuntimeForTests(runtimeB);
    resetAppStoreForTests();

    try {
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
        enableMicrophone: true,
      });

      expect(droppedOnce).toBe(true);
      expect(startCaptureSpy).toHaveBeenCalledTimes(0);
      expect(handleCloseSpy).toHaveBeenCalledTimes(1);
      expect(useAppStore.getState().voiceMicActive).toBe(false);
      expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
      expect(useAppStore.getState().voiceStatus).toBe('error');
      expect(useAppStore.getState().voiceErrorMessage).toContain(
        'pre_persist_socket_drop'
      );
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });
});

// ---------------------------------------------------------------------------
// 9. v2.7 离线全库军师检索、口语对练主题/指正热同步、原生播错推进与 Live interrupted 分段收尾
// ---------------------------------------------------------------------------

describe('v2.7 Offline KB RAG, Live Topic/Coaching Sync, Native Playback Recovery & Live Interrupted Split', () => {
  it('1. 离线全库军师 (kb_rag) 按问题精准匹配书名号《细节赞美与低压力邀约校准》并记入 citedKnowledgeIds，未命中诚实告知绝不拿第 1 张卡硬答', async () => {
    const repo = new IndexedDbRepository({
      dbName: `lumitalk_v27_kb_rag_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const runtime = createAppRuntime({
      requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
      platform: 'web',
      repository: repo,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      clock: () => new Date('2026-12-17T09:00:00.000Z'),
    });
    await runtime.initialize();
    await seedSampleKnowledgeItems(repo);
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    try {
      await useAppStore.getState().refreshAll();
      // 即使启动时预置 loadedKnowledgeIds 仅为 kb-1（非暴力沟通四要素），kb_rag 也必须按用户提问检索全库
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'kb_rag',
        loadedKnowledgeIds: ['kb-1'],
        transport: 'device_speech',
      });
      const sessionId = useAppStore.getState().activeVoiceSessionId!;

      const reply1 = await useAppStore
        .getState()
        .sendVoiceText('请结合《细节赞美与低压力邀约校准》帮我举个具体的邀约例子。');
      expect(reply1).not.toBeNull();
      expect(reply1!).toContain('细节赞美与低压力邀约校准');
      expect(reply1!).toContain('焦糖色围巾');
      expect(reply1!).not.toContain('非暴力沟通四要素');

      // 核验 kb-11 已记入 Store 与数据库 citedKnowledgeIds
      expect(useAppStore.getState().voiceCitedKnowledgeIds).toContain('kb-11');
      const persisted = await runtime.repository.voiceRepo.getSession(sessionId);
      expect(persisted?.citedKnowledgeIds).toContain('kb-11');

      // 提问全库完全不存在的无关话题：诚实回复未找到，绝不拿 kb-1 硬答
      const replyUnrelated = await useAppStore
        .getState()
        .sendVoiceText('请帮我推导量子纠缠与广义相对论的张量方程');
      expect(replyUnrelated).not.toBeNull();
      expect(replyUnrelated!).toContain(
        '在当前本地知识库中暂未找到与这个问题直接对应的知识卡'
      );
      expect(replyUnrelated!).not.toContain('非暴力沟通');

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('2. 口语对练中途切换主题（icebreaker → dating_coffee）并关闭「边聊边指正」立即同步当前会话，下一条请求指令不含旧主题与纠偏要求', async () => {
    const fetchBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(
      async (_url: RequestInfo | URL, init?: RequestInit) => {
        if (typeof init?.body === 'string') {
          fetchBodies.push(JSON.parse(init.body) as Record<string, unknown>);
        }
        return createJsonResponse({
          candidates: [
            {
              content: {
                parts: [{ text: '好的，我们接着按最新主题自然聊下去。' }],
              },
            },
          ],
        });
      }
    );

    const repo = new IndexedDbRepository({
      dbName: `lumitalk_v27_topic_sync_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const runtime = createAppRuntime({
      platform: 'ios',
      repository: repo,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      resolveVoiceProvider: async () => ({
        provider: new TurnAudioVoiceProvider({
          apiKey: 'AIzaTopicSyncKey',
          providerId: 'gemini-live',
          fetchImpl: fetchMock as unknown as typeof fetch,
          tts: { speak: vi.fn(), stop: vi.fn() },
        }),
        endpointId: 'ep-v27-topic',
      }),
      clock: () => new Date('2026-12-17T09:30:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    try {
      await useAppStore.getState().refreshAll();
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'turn_audio',
        topicId: 'icebreaker',
        enableLiveCoachingTips: true,
      });

      await useAppStore.getState().sendVoiceText('嗨，我刚到现场，感觉氛围挺轻松的');
      expect(fetchBodies).toHaveLength(1);
      const sys1 = JSON.stringify(fetchBodies[0]?.system_instruction);
      expect(sys1).toContain('ID=icebreaker');
      expect(sys1).toContain('边聊边指正');

      // 会话进行中直接切换主题为约会聊天并关闭边聊边指正（无需重启会话）
      await useAppStore.getState().setVoiceTopicId('dating_coffee');
      await useAppStore.getState().setVoiceLiveCoachingEnabled(false);

      await useAppStore.getState().sendVoiceText('这家咖啡店光线真舒服，你常来吗？');
      expect(fetchBodies).toHaveLength(2);
      const sys2 = JSON.stringify(fetchBodies[1]?.system_instruction);
      expect(sys2).toContain('ID=dating_coffee');
      expect(sys2).not.toContain('ID=icebreaker');
      expect(sys2).not.toContain('边聊边指正');
      expect(sys2).not.toContain('[教练提示：');

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }

    // 同步核验离线 DeviceSpeech 切换主题与关闭边聊边指正立即生效
    const repoOffline = new IndexedDbRepository({
      dbName: `lumitalk_v27_topic_offline_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const runtimeOffline = createAppRuntime({
      requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
      platform: 'web',
      repository: repoOffline,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      clock: () => new Date('2026-12-17T09:35:00.000Z'),
    });
    await runtimeOffline.initialize();
    setAppRuntimeForTests(runtimeOffline);
    resetAppStoreForTests();

    try {
      await useAppStore.getState().refreshAll();
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'device_speech',
        topicId: 'icebreaker',
        enableLiveCoachingTips: true,
      });
      await useAppStore.getState().setVoiceTopicId('dating_coffee');
      await useAppStore.getState().setVoiceLiveCoachingEnabled(false);

      const offlineReply = await useAppStore
        .getState()
        .sendVoiceText('这家店的拿铁闻起来好香');
      expect(offlineReply).not.toBeNull();
      expect(offlineReply!).toContain('咖啡');
      expect(offlineReply!).not.toContain('[教练提示：');
      const lastEntry = useAppStore.getState().voiceTranscript.at(-1);
      expect(lastEntry?.coachingTip).toBeUndefined();

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('3. 原生播放失败（status.error / play 抛错 / 超时无进展）立即触发 onError 并推进全程回放不卡死', async () => {
    const playedUris: string[] = [];
    const removeSpies: ReturnType<typeof vi.fn>[] = [];

    const nativeRecorder = createNativeVoiceClipRecorder({
      replayCache: 'file:///cache/',
      playbackStallTimeoutMs: 25,
      audioModule: {
        requestRecordingPermissionsAsync: async () => ({ granted: true }),
        setAudioModeAsync: vi.fn(async () => {}),
        createAudioPlayer: (uri: string) => {
          playedUris.push(uri);
          const removeSpy = vi.fn();
          removeSpies.push(removeSpy);
          let statusCb: ((status: Record<string, unknown>) => void) | null = null;
          return {
            play: () => {
              if (uri.includes('throw-sync')) {
                throw new Error('decode failed synchronously');
              }
              if (uri.includes('status-error')) {
                setTimeout(() => {
                  statusCb?.({ error: 'AVPlayer item failed to load' });
                }, 5);
                return;
              }
              if (uri.includes('stall-hang')) {
                // 永不回调 didJustFinish，交由超时兜底推进
                return;
              }
              setTimeout(() => {
                statusCb?.({ playing: true, currentTime: 0.5 });
                statusCb?.({ didJustFinish: true });
              }, 5);
            },
            pause: vi.fn(),
            remove: removeSpy,
            addListener: (
              _ev: string,
              cb: (status: Record<string, unknown>) => void
            ) => {
              statusCb = cb;
              return { remove: vi.fn() };
            },
          };
        },
      } as never,
    });

    setVoiceClipRecorderOverride(nativeRecorder);
    resetAppStoreForTests();

    try {
      await useAppStore.getState().togglePlayFullSessionReplay([
        {
          role: 'user',
          text: '第一条 status.error 故障录音',
          timestamp: '2026-12-17T10:00:00.000Z',
          audioUri: 'file:///cache/1-status-error.m4a',
        },
        {
          role: 'user',
          text: '第二条 play 同步抛错录音',
          timestamp: '2026-12-17T10:00:02.000Z',
          audioUri: 'file:///cache/2-throw-sync.m4a',
        },
        {
          role: 'user',
          text: '第三条卡死超时录音',
          timestamp: '2026-12-17T10:00:04.000Z',
          audioUri: 'file:///cache/3-stall-hang.m4a',
        },
        {
          role: 'assistant',
          text: '第四条正常录音必须被播完',
          timestamp: '2026-12-17T10:00:06.000Z',
          audioUri: 'file:///cache/4-ok.m4a',
        },
      ]);

      expect(playedUris).toEqual([
        'file:///cache/1-status-error.m4a',
        'file:///cache/2-throw-sync.m4a',
        'file:///cache/3-stall-hang.m4a',
        'file:///cache/4-ok.m4a',
      ]);
      for (const rm of removeSpies) {
        expect(rm).toHaveBeenCalledTimes(1);
      }
      expect(useAppStore.getState().isPlayingFullSession).toBe(false);
      expect(useAppStore.getState().fullSessionPlayingIndex).toBeNull();
    } finally {
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
    }
  });

  it('4. Gemini Live 收到 serverContent.interrupted 时立即封装挂载第一段 24kHz PCM，绝不与下一轮合体且全程回放零 TTS 重复', async () => {
    const sockets: MockVoiceWebSocket[] = [];
    const repo = new IndexedDbRepository({
      dbName: `lumitalk_v27_live_interrupted_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const runtime = createAppRuntime({
      platform: 'web',
      repository: repo,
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
        close: vi.fn(async () => {}),
      },
      resolveVoiceProvider: async () => ({
        provider: new GeminiLiveVoiceProvider({
          apiKey: 'AIzaInterruptedKey',
          providerId: 'gemini-live',
          webSocketFactory: (url) => {
            const ws = new MockVoiceWebSocket(url);
            sockets.push(ws);
            return ws;
          },
          awaitSetupComplete: false,
        }),
        endpointId: 'ep-gemini-interrupted',
      }),
      clock: () => new Date('2026-12-17T10:20:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    const playedUris: string[] = [];
    const speakCoachSpy = vi.fn();
    setVoiceClipRecorderOverride({
      isRecording: false,
      startHoldRecording: vi.fn(async () => {}),
      stopHoldRecording: vi.fn(async () => null),
      cancelHoldRecording: vi.fn(async () => {}),
      playAudioUri: vi.fn(async (uri, opts) => {
        playedUris.push(uri);
        opts?.onEnded?.();
      }),
      stopAudioPlayback: vi.fn(),
      speakCoachText: speakCoachSpy,
      stopCoachSpeech: vi.fn(),
      stopAll: vi.fn(async () => {}),
    });

    try {
      await useAppStore.getState().refreshAll();
      const startTask = useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
        enableMicrophone: false,
      });
      for (let i = 0; i < 20 && sockets.length === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
      }
      sockets[0]!.simulateOpen();
      await startTask;

      const pcmTurn1 = pcm16ToBase64(new Int16Array(2400).fill(1200));
      const pcmTurn2 = pcm16ToBase64(new Int16Array(3600).fill(-900));

      // 第一段助手发言到一半被打断（仅收到 interrupted: true，无 turnComplete）
      sockets[0]!.simulateServerJson({
        serverContent: {
          outputTranscription: { text: '第一段刚说到一半被打断' },
          modelTurn: {
            parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcmTurn1 } }],
          },
        },
      });
      await new Promise((r) => setTimeout(r, 5));
      sockets[0]!.simulateServerJson({
        serverContent: {
          interrupted: true,
        },
      });
      await new Promise((r) => setTimeout(r, 15));

      const afterInterrupt = useAppStore.getState().voiceTranscript;
      expect(afterInterrupt).toHaveLength(1);
      expect(afterInterrupt[0]?.role).toBe('assistant');
      expect(afterInterrupt[0]?.text).toBe('第一段刚说到一半被打断');
      expect(afterInterrupt[0]?.audioUri).toMatch(/^data:audio\/wav;base64,/);

      // 第二段新回答正常 turnComplete 结束
      sockets[0]!.simulateServerJson({
        serverContent: {
          outputTranscription: { text: '第二段完整的新回应' },
          modelTurn: {
            parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcmTurn2 } }],
          },
          turnComplete: true,
        },
      });
      await new Promise((r) => setTimeout(r, 15));

      const finalTranscript = useAppStore.getState().voiceTranscript;
      expect(finalTranscript).toHaveLength(2);
      expect(finalTranscript[0]?.audioUri).toMatch(/^data:audio\/wav;base64,/);
      expect(finalTranscript[1]?.audioUri).toMatch(/^data:audio\/wav;base64,/);
      expect(finalTranscript[0]?.audioUri).not.toBe(finalTranscript[1]?.audioUri);

      // 校验两段 WAV 字节长度完全独立（44 字节 WAV 头 + 各自 PCM 字节数，绝未合体）
      const wav1Bytes = base64ToBytes(
        finalTranscript[0]!.audioUri!.replace(/^data:audio\/wav;base64,/, '')
      );
      const wav2Bytes = base64ToBytes(
        finalTranscript[1]!.audioUri!.replace(/^data:audio\/wav;base64,/, '')
      );
      expect(wav1Bytes.byteLength).toBe(44 + 2400 * 2);
      expect(wav2Bytes.byteLength).toBe(44 + 3600 * 2);

      // 全程回放逐段播放真实 WAV，0 次 TTS 朗读回退
      await useAppStore.getState().togglePlayFullSessionReplay(finalTranscript);
      expect(playedUris).toEqual([
        finalTranscript[0]!.audioUri,
        finalTranscript[1]!.audioUri,
      ]);
      expect(speakCoachSpy).toHaveBeenCalledTimes(0);

      await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });
    } finally {
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });
});

// ---------------------------------------------------------------------------
// v2.8 语音 RAG、流式中断刷出、录音实例隔离、原生播放卡 0 秒恢复与网关密钥脱敏回归测试
// ---------------------------------------------------------------------------

describe('v2.8 Voice RAG, Flush Pending, Chunk Isolation, Native Zero-Time Recovery & Secret Redaction', () => {
  it('1. 教练未说完调用 flushPending() / close() 时完整提交已收到的流式转写（不丢失、标注已中断、幂等不重复）', async () => {
    // (a) 先调用 flushPending()，再调用 close()
    {
      let socket: MockVoiceWebSocket | null = null;
      const transcripts: Array<{ role: 'user' | 'assistant'; text: string }> =
        [];
      const interruptedSpy = vi.fn();

      const provider = new GeminiLiveVoiceProvider({
        apiKey: 'AIzaFlushPendingKey',
        providerId: 'gemini-live',
        webSocketFactory: (url) => {
          socket = new MockVoiceWebSocket(url);
          queueMicrotask(() => socket?.simulateOpen());
          return socket;
        },
      });

      const handle = await provider.connect({
        systemInstruction: '测试中途结束刷出',
        tools: [],
        onAudioOut: () => {},
        onTranscript: (role, text) => transcripts.push({ role, text }),
        onToolCall: () => {},
        onInterrupted: interruptedSpy,
        onError: () => {},
      });

      // 服务端发来用户转写与半截教练流式转写（未发 turnComplete）
      socket!.simulateServerJson({
        serverContent: {
          inputTranscription: { text: '我刚才拒绝同事时有点紧张' },
        },
      });
      socket!.simulateServerJson({
        serverContent: {
          outputTranscription: { text: '先稳住呼吸，' },
        },
      });
      socket!.simulateServerJson({
        serverContent: {
          outputTranscription: { text: '其实你把边界说得很清楚' },
        },
      });
      await Promise.resolve();

      // 尚未收到 turnComplete，此时助手部分转写仍在缓冲中
      expect(transcripts).toEqual([
        { role: 'user', text: '我刚才拒绝同事时有点紧张' },
      ]);

      // 中途点击结束前调用 flushPending()：立刻刷出未说完的助手回复并标注（已中断）
      handle.flushPending?.();
      expect(transcripts).toEqual([
        { role: 'user', text: '我刚才拒绝同事时有点紧张' },
        { role: 'assistant', text: '先稳住呼吸，其实你把边界说得很清楚（已中断）' },
      ]);
      expect(interruptedSpy).toHaveBeenCalledTimes(1);

      // 随后调用 close() 必须幂等，绝不重复提交同一条转写
      await handle.close();
      expect(transcripts).toHaveLength(2);
    }

    // (b) 直接调用 close()（不先显式调 flushPending）：自动刷出待提交流式转写不丢失
    {
      let socket: MockVoiceWebSocket | null = null;
      const transcripts: Array<{ role: 'user' | 'assistant'; text: string }> =
        [];

      const provider = new GeminiLiveVoiceProvider({
        apiKey: 'AIzaCloseFlushKey',
        providerId: 'gemini-live',
        webSocketFactory: (url) => {
          socket = new MockVoiceWebSocket(url);
          queueMicrotask(() => socket?.simulateOpen());
          return socket;
        },
      });

      const handle = await provider.connect({
        systemInstruction: '测试直接 close 自动刷出',
        tools: [],
        onAudioOut: () => {},
        onTranscript: (role, text) => transcripts.push({ role, text }),
        onToolCall: () => {},
        onError: () => {},
      });

      socket!.simulateServerJson({
        serverContent: {
          outputTranscription: { text: '这一句说到一半用户直接点了结束' },
        },
      });
      await Promise.resolve();
      expect(transcripts).toHaveLength(0);

      await handle.close();
      expect(transcripts).toEqual([
        { role: 'assistant', text: '这一句说到一半用户直接点了结束（已中断）' },
      ]);
    }
  });

  it('2. 离线全库军师 (kb_rag) 问「请讲讲《时间简史》里的黑洞」诚实回复未收录（绝不答《细节赞美》），且会话中途新导入卡片立即可查', async () => {
    const repo = new IndexedDbRepository({
      dbName: `lumitalk_v28_kb_rag_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const runtime = createAppRuntime({
      requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
      platform: 'web',
      repository: repo,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      clock: () => new Date('2026-12-17T11:00:00.000Z'),
    });
    await runtime.initialize();

    try {
      const transcripts: Array<{ role: 'user' | 'assistant'; text: string }> =
        [];
      const started = await runtime.services.voice.startVoiceCoachSession({
        voiceMode: 'kb_rag',
        transport: 'device_speech',
        loadedKnowledgeIds: ['kb-1'],
        callbacks: {
          onAudioOut: () => {},
          onTranscript: (role, text) => transcripts.push({ role, text }),
          onError: () => {},
        },
      });

      // 1) 提问未收录的书名号主题《时间简史》：诚实告知未收录，绝不错误命中《细节赞美与低压力邀约校准》
      await started.handle.sendTextTurn?.('请讲讲《时间简史》里的黑洞');
      const replyBriefHistory = transcripts.at(-1)?.text ?? '';
      expect(replyBriefHistory).toContain(
        '本地知识库中暂未收录与《时间简史》相关的内容，你可以先导入相关笔记后再向我提问。'
      );
      expect(replyBriefHistory).not.toContain('细节赞美');
      expect(replyBriefHistory).not.toContain('邀约');

      // 2) 纯停用词/无关普通提问同样不强行返回无关卡片
      await started.handle.sendTextTurn?.('请帮我讲讲黑洞里的引力波的了');
      const replyStopwords = transcripts.at(-1)?.text ?? '';
      expect(replyStopwords).toContain(
        '在当前本地知识库中暂未找到与这个问题直接对应的知识卡'
      );
      expect(replyStopwords).not.toContain('细节赞美');

      // 3) 会话中途动态导入一张全新卡片《极光共振沟通法》，无需重启会话立即可被检索！
      await runtime.repository.knowledgeRepo.upsertItem({
        id: 'kb-user-aurora-live-add',
        title: '极光共振沟通法',
        dimension: 'empathy',
        source: 'user',
        sourceLabel: '我的笔记',
        summary: '在跨部门意见分歧时先复述对方顾虑再共创折中方案。',
        coreMechanism: '情绪先行同步能够显著降低防御对抗。',
        commonPitfall: '一上来就急着反驳细节。',
        mantra: '先听见顾虑，再共创方案。',
        exampleDialogue: '“我明白你最担心的是排期风险，我们一起把范围切小看看？”',
        userNote: '',
        mastery: 'new',
        nextReviewAt: null,
        reviewCount: 0,
        bookmarked: false,
        createdAt: '2026-12-17T11:01:00.000Z',
        updatedAt: '2026-12-17T11:01:00.000Z',
        rawSourceText: '极光共振沟通法：先听见顾虑，再共创方案。',
        sourceGroupId: null,
        sectionTitle: '',
        sectionIndex: 0,
        contentHash: null,
        lastReviewedDate: null,
        localOnly: false,
      });

      await started.handle.sendTextTurn?.('请讲讲《极光共振沟通法》的核心要点');
      const replyDynamic = transcripts.at(-1)?.text ?? '';
      expect(replyDynamic).toContain('极光共振沟通法');
      expect(replyDynamic).toContain('先听见顾虑，再共创方案');

      await started.handle.close();
    } finally {
      await runtime.dispose();
    }
  });

  it('3. Web 停录超 1.5s 后旧 MediaRecorder 延迟触发 ondataavailable 绝不混入下一段录音', async () => {
    vi.useFakeTimers();
    try {
      const createdRecorders: Array<{
        recorder: WebMediaRecorderLike;
        capturedOnDataAvailable:
          | ((event: { data?: { size: number; type?: string; arrayBuffer(): Promise<ArrayBuffer> } | null }) => void)
          | null;
      }> = [];

      let instanceIndex = 0;

      class DelayedChunkMediaRecorder implements WebMediaRecorderLike {
        state = 'inactive';
        mimeType = 'audio/webm';
        private _ondataavailable: WebMediaRecorderLike['ondataavailable'] = null;
        onstop: (() => void) | null = null;
        onerror: ((event?: unknown) => void) | null = null;
        readonly idx: number;

        constructor() {
          this.idx = ++instanceIndex;
          createdRecorders.push({
            recorder: this,
            capturedOnDataAvailable: null,
          });
        }

        get ondataavailable() {
          return this._ondataavailable;
        }

        set ondataavailable(fn: WebMediaRecorderLike['ondataavailable']) {
          this._ondataavailable = fn;
          if (fn) {
            const slot = createdRecorders[this.idx - 1];
            if (slot) {
              slot.capturedOnDataAvailable = fn;
            }
          }
        }

        start(): void {
          this.state = 'recording';
        }

        stop(): void {
          if (this.idx === 1) {
            // 第 1 段录音模拟浏览器停录卡顿超过 1.5s 不回调 onstop
            return;
          }
          this.state = 'inactive';
          this.onstop?.();
        }
      }

      const makeBlob = (bytes: number[]) => {
        const arr = new Uint8Array(bytes);
        return {
          size: arr.byteLength,
          type: 'audio/webm',
          arrayBuffer: async () => arr.buffer.slice(0),
        };
      };

      const webRecorder = createWebVoiceClipRecorder({
        getUserMedia: async () => ({
          getTracks: () => [{ stop: vi.fn() }],
        }),
        MediaRecorderCtor: DelayedChunkMediaRecorder as never,
        SpeechRecognitionCtor: null,
      });

      // 第 1 段录音：启动 -> 停止但停录超时 1.5s
      await webRecorder.startHoldRecording();
      const stopFirstPromise = webRecorder.stopHoldRecording();
      await vi.advanceTimersByTimeAsync(1600);
      const firstClip = await stopFirstPromise;
      expect(firstClip).toBeNull();

      // 启动第 2 段全新录音
      await webRecorder.startHoldRecording();
      const rec1SavedHandler = createdRecorders[0]!.capturedOnDataAvailable;
      const rec2 = createdRecorders[1]!.recorder;

      // 模拟第 1 段旧录音器迟到的 ondataavailable 试图在此时回调（注入 0xAA 污染分片）
      rec1SavedHandler?.({ data: makeBlob([0xaa, 0xaa, 0xaa, 0xaa]) });

      // 第 2 段录音正常产生 0x22 分片并停止
      rec2.ondataavailable?.({ data: makeBlob([0x22, 0x22, 0x22]) });
      const secondClip = await webRecorder.stopHoldRecording();

      expect(secondClip).not.toBeNull();
      const decodedBytes = Array.from(base64ToBytes(secondClip!.audioBase64!));
      expect(decodedBytes).toEqual([0x22, 0x22, 0x22]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('4. 原生播放器持续报告 playing=true 但 currentTime===0 超过阈值时触发 onError、销毁播放器并推进全程回放不卡死', async () => {
    const playedUris: string[] = [];
    const pauseSpies: ReturnType<typeof vi.fn>[] = [];
    const removeSpies: ReturnType<typeof vi.fn>[] = [];
    const activeIntervals: ReturnType<typeof setInterval>[] = [];

    const nativeRecorder = createNativeVoiceClipRecorder({
      replayCache: 'file:///cache/',
      playbackStallTimeoutMs: 30,
      audioModule: {
        requestRecordingPermissionsAsync: async () => ({ granted: true }),
        setAudioModeAsync: vi.fn(async () => {}),
        createAudioPlayer: (uri: string) => {
          playedUris.push(uri);
          const pauseSpy = vi.fn();
          const removeSpy = vi.fn();
          pauseSpies.push(pauseSpy);
          removeSpies.push(removeSpy);
          let statusCb: ((status: Record<string, unknown>) => void) | null = null;
          return {
            play: () => {
              if (uri.includes('stuck-at-zero')) {
                // 模拟 iOS/Android 故障播放器反复回报 playing=true 但 currentTime 始终停在 0
                statusCb?.({ playing: true, currentTime: 0 });
                const timer = setInterval(() => {
                  statusCb?.({ playing: true, currentTime: 0 });
                }, 5);
                activeIntervals.push(timer);
                return;
              }
              setTimeout(() => {
                statusCb?.({ playing: true, currentTime: 0.4 });
                statusCb?.({ didJustFinish: true });
              }, 5);
            },
            pause: pauseSpy,
            remove: () => {
              removeSpy();
              for (const t of activeIntervals.splice(0, activeIntervals.length)) {
                clearInterval(t);
              }
            },
            addListener: (
              _ev: string,
              cb: (status: Record<string, unknown>) => void
            ) => {
              statusCb = cb;
              return { remove: vi.fn() };
            },
          };
        },
      } as never,
    });

    // (a) 直测 playAudioUri：持续 playing=true, currentTime=0 必须触发 onError 且销毁播放器
    const directErrors: Error[] = [];
    await new Promise<void>((resolve) => {
      void nativeRecorder.playAudioUri('file:///cache/stuck-at-zero-direct.m4a', {
        onEnded: () => resolve(),
        onError: (err) => {
          directErrors.push(err);
          resolve();
        },
      });
    });
    expect(directErrors).toHaveLength(1);
    expect(pauseSpies[0]).toHaveBeenCalledTimes(1);
    expect(removeSpies[0]).toHaveBeenCalledTimes(1);

    // (b) 全程连续回放：第 1 条卡在 currentTime=0 超时跳过，第 2 条正常播完且收尾不卡死
    setVoiceClipRecorderOverride(nativeRecorder);
    resetAppStoreForTests();
    try {
      await useAppStore.getState().togglePlayFullSessionReplay([
        {
          role: 'user',
          text: '第一条卡在 0 秒的故障录音',
          timestamp: '2026-12-17T11:10:00.000Z',
          audioUri: 'file:///cache/stuck-at-zero-seq.m4a',
        },
        {
          role: 'assistant',
          text: '第二条正常录音必须继续播完',
          timestamp: '2026-12-17T11:10:02.000Z',
          audioUri: 'file:///cache/normal-next.m4a',
        },
      ]);

      expect(playedUris).toEqual([
        'file:///cache/stuck-at-zero-direct.m4a',
        'file:///cache/stuck-at-zero-seq.m4a',
        'file:///cache/normal-next.m4a',
      ]);
      expect(removeSpies[1]).toHaveBeenCalledTimes(1);
      expect(removeSpies[2]).toHaveBeenCalledTimes(1);
      expect(useAppStore.getState().isPlayingFullSession).toBe(false);
    } finally {
      for (const t of activeIntervals.splice(0, activeIntervals.length)) {
        clearInterval(t);
      }
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
    }
  });

  it('5. Gemini Live 断连 reason 回显无前缀自定义网关密钥与含密钥 URL 时彻底脱敏为 [REDACTED]', async () => {
    let socket: MockVoiceWebSocket | null = null;
    const disconnects: Array<string | undefined> = [];
    const customKey = 'plain_relay_secret_token_556677';

    const provider = new GeminiLiveVoiceProvider({
      apiKey: customKey,
      providerId: 'gemini-live',
      wsBaseUrl: 'wss://relay.example.com/ws/live',
      webSocketFactory: (url) => {
        socket = new MockVoiceWebSocket(url);
        queueMicrotask(() => socket?.simulateOpen());
        return socket;
      },
    });

    await provider.connect({
      systemInstruction: '测试断连密钥脱敏',
      tools: [],
      onAudioOut: () => {},
      onTranscript: () => {},
      onToolCall: () => {},
      onError: () => {},
      onDisconnect: (reason) => disconnects.push(reason),
    });

    socket!.simulateClose(
      1008,
      `Gateway rejected key ${customKey} on wss://relay.example.com/ws/live?key=${customKey}`
    );

    expect(disconnects).toHaveLength(1);
    expect(disconnects[0]).toContain('[REDACTED]');
    expect(disconnects[0]).not.toContain(customKey);
  });
});

describe('v2.9 Voice TurnAudio Cancel Rollback & Native Mid-Playback Stall/Cancel Regressions', () => {
  it('1. TurnAudio 语音上传中途 interrupt/中止后回滚未提交历史，后续仅发文字时 HTTP payload 严禁携带上次取消的 inline_data', async () => {
    const capturedPayloads: Array<Record<string, unknown>> = [];
    let abortFirstRequest: (() => void) | null = null;
    let firstFetchStartedResolve: (() => void) | null = null;
    const firstFetchStarted = new Promise<void>((resolve) => {
      firstFetchStartedResolve = resolve;
    });

    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<
        string,
        unknown
      >;
      capturedPayloads.push(body);

      if (capturedPayloads.length === 1) {
        firstFetchStartedResolve?.();
        return new Promise<Response>((_resolve, reject) => {
          const onAbort = () => {
            const err = new Error('The operation was aborted.');
            err.name = 'AbortError';
            reject(err);
          };
          abortFirstRequest = onAbort;
          if (init?.signal?.aborted) {
            onAbort();
            return;
          }
          init?.signal?.addEventListener('abort', onAbort, { once: true });
        });
      }

      return createJsonResponse({
        candidates: [
          {
            content: {
              parts: [{ text: '收到你的纯文字提问，这里给你两条直接建议。' }],
            },
          },
        ],
      });
    });

    const provider = new TurnAudioVoiceProvider({
      apiKey: 'AIzaTestTurnCancelRollback',
      providerId: 'gemini-live',
      fetchImpl: mockFetch,
      tts: { speak: () => {}, stop: () => {} },
    });

    const transcripts: Array<{ role: 'user' | 'assistant'; text: string }> = [];
    const errors: Array<{ code: string; message: string }> = [];
    const handle = await provider.connect({
      systemInstruction: '测试取消录音回滚',
      tools: [],
      onAudioOut: () => {},
      onTranscript: (role, text) => transcripts.push({ role, text }),
      onToolCall: () => {},
      onError: (err) => errors.push(err),
    });

    // 1) 录入并提交第一轮语音，请求在途时模拟离页调用 interrupt()
    const cancelledAudioBase64 = pcm16ToBase64(
      new Int16Array([1001, 1002, 1003, 1004, 1005, 1006])
    );
    handle.sendAudioChunk(cancelledAudioBase64, 'audio/pcm');
    const commitPromise = handle.commitUtterance?.();
    await firstFetchStarted;

    // 模拟离页/取消中止
    handle.interrupt?.();
    await commitPromise;

    expect(capturedPayloads).toHaveLength(1);
    expect(JSON.stringify(capturedPayloads[0]?.contents)).toContain(
      'inline_data'
    );
    expect(abortFirstRequest).not.toBeNull();

    // 2) 回到同一会话仅发送文字 -> 下一条 HTTP payload 的 contents 绝对不能包含 inline_data！
    await handle.sendTextTurn?.('我只想发一条纯文字消息，不要带刚才取消的录音');

    expect(capturedPayloads).toHaveLength(2);
    const secondContents = capturedPayloads[1]?.contents as Array<{
      role?: string;
      parts?: Array<Record<string, unknown>>;
    }>;
    expect(secondContents).toHaveLength(1);
    expect(secondContents[0]?.role).toBe('user');
    expect(JSON.stringify(secondContents)).not.toContain('inline_data');
    expect(JSON.stringify(secondContents)).toContain(
      '我只想发一条纯文字消息，不要带刚才取消的录音'
    );
    expect(errors).toHaveLength(0);
    expect(transcripts.some((t) => t.role === 'assistant')).toBe(true);

    await handle.close();
  });

  it('2. 原生播放推进到 0.25s 后中段停滞超过 2.5s 触发 onError 并销毁播放器；等待 restorePlaybackAudioMode 期间离页取消绝不创建/启动播放器', async () => {
    vi.useFakeTimers();
    try {
      // (a) 等待 setAudioModeAsync 期间调用 stopAudioPlayback() -> await 返回后 0 次 createAudioPlayer / play
      let resolveAudioMode!: () => void;
      const createPlayerSpyCancel = vi.fn(() => ({
        play: vi.fn(),
        pause: vi.fn(),
        remove: vi.fn(),
      }));
      const cancelRecorder = createNativeVoiceClipRecorder({
        replayCache: 'file:///cache/',
        audioModule: {
          requestRecordingPermissionsAsync: vi.fn(async () => ({
            granted: true,
          })),
          setAudioModeAsync: vi.fn(
            () =>
              new Promise<void>((resolve) => {
                resolveAudioMode = resolve;
              })
          ),
          createAudioPlayer: createPlayerSpyCancel,
        },
        playbackStallTimeoutMs: 2_500,
      });

      const playPromise = cancelRecorder.playAudioUri(
        'file:///cache/leave-during-audio-mode.m4a',
        {
          onEnded: vi.fn(),
          onError: vi.fn(),
        }
      );
      // 在等待音频模式切换期间模拟离页取消播放
      cancelRecorder.stopAudioPlayback();
      resolveAudioMode();
      await playPromise;

      expect(createPlayerSpyCancel).not.toHaveBeenCalled();

      // (b) 播放推进到 0.25s 后静默卡住超过 2.5s -> watchdog 触发 onError 并 pause + remove 销毁播放器
      let fakeNow = 10_000;
      const listeners: Array<(status: Record<string, unknown>) => void> = [];
      const pauseSpy1 = vi.fn();
      const removeSpy1 = vi.fn();
      const pauseSpy2 = vi.fn();
      const removeSpy2 = vi.fn();
      let playerIdx = 0;

      const stallRecorder = createNativeVoiceClipRecorder({
        replayCache: 'file:///cache/',
        now: () => fakeNow,
        playbackStallTimeoutMs: 2_500,
        audioModule: {
          requestRecordingPermissionsAsync: vi.fn(async () => ({
            granted: true,
          })),
          setAudioModeAsync: vi.fn(async () => {}),
          createAudioPlayer: vi.fn(() => {
            const idx = playerIdx++;
            return {
              addListener: (
                _event: 'playbackStatusUpdate',
                cb: (status: Record<string, unknown>) => void
              ) => {
                listeners[idx] = cb;
                return { remove: vi.fn() };
              },
              play: vi.fn(),
              pause: idx === 0 ? pauseSpy1 : pauseSpy2,
              remove: idx === 0 ? removeSpy1 : removeSpy2,
            };
          }),
        },
      });

      const errorsSilentStall: Error[] = [];
      await stallRecorder.playAudioUri('file:///cache/stall-silent-025.m4a', {
        onError: (err) => errorsSilentStall.push(err),
      });
      // 先推进到 0.25s
      fakeNow += 300;
      listeners[0]?.({ playing: true, currentTime: 0.25 });
      expect(errorsSilentStall).toHaveLength(0);

      // 此后停滞在 0.25s 且超过 2.5s 无进展
      fakeNow += 2_600;
      await vi.advanceTimersByTimeAsync(2_600);
      expect(errorsSilentStall).toHaveLength(1);
      expect(errorsSilentStall[0]?.message).toContain('0.25s');
      expect(pauseSpy1).toHaveBeenCalledTimes(1);
      expect(removeSpy1).toHaveBeenCalledTimes(1);

      // (c) 播放推进到 0.25s 后持续重复上报 { playing: true, currentTime: 0.25 } 超过 2.5s -> 同样触发 onError 并销毁播放器
      const errorsRepeatStall: Error[] = [];
      await stallRecorder.playAudioUri('file:///cache/stall-repeat-025.m4a', {
        onError: (err) => errorsRepeatStall.push(err),
      });
      fakeNow += 250;
      listeners[1]?.({ playing: true, currentTime: 0.25 });
      expect(errorsRepeatStall).toHaveLength(0);

      fakeNow += 2_600;
      listeners[1]?.({ playing: true, currentTime: 0.25 });
      expect(errorsRepeatStall).toHaveLength(1);
      expect(errorsRepeatStall[0]?.message).toContain('0.25s');
      expect(pauseSpy2).toHaveBeenCalledTimes(1);
      expect(removeSpy2).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
