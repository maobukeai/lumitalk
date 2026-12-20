import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seedSampleKnowledgeItems } from '../helpers/sampleBooks';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
  type CreateAppRuntimeOptions,
} from '../../src/bootstrap';
import type {
  BackupSnapshot,
  EndpointConfig,
  KnowledgeItem,
  VoiceTranscriptEntry,
} from '../../src/domain/types';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  PCM_INPUT_SAMPLE_RATE,
  PCM_OUTPUT_SAMPLE_RATE,
  pcm16ToBase64,
  type AudioBridge,
  type AudioCaptureHandle,
} from '../../src/infrastructure/voice/webAudioBridge';
import {
  setVoiceClipRecorderOverride,
  type RecordedVoiceClip,
  type VoiceClipRecorderController,
} from '../../src/platform/voiceClipRecorder';
import type { LLMProvider } from '../../src/ports/coach';
import type {
  VoiceConnectConfig,
  VoiceProvider,
  VoiceSessionHandle,
  VoiceToolCall,
} from '../../src/ports/voiceProvider';
import {
  GOOD_THING_MAX_LENGTH,
  ROLEPLAY_MESSAGE_MAX_LENGTH,
  resetAppStoreForTests,
  useAppStore,
} from '../../src/state/useAppStore';

function createSinePcm16Base64(
  durationSec: number,
  sampleRate: number,
  amplitude = 6000
): string {
  const totalSamples = Math.round(durationSec * sampleRate);
  const samples = new Int16Array(totalSamples);
  for (let i = 0; i < totalSamples; i += 1) {
    samples[i] = Math.round(
      Math.sin((2 * Math.PI * 440 * i) / sampleRate) * amplitude
    );
  }
  return pcm16ToBase64(samples);
}

function makeKnowledgeCard(
  overrides: Partial<KnowledgeItem> & { id: string; title: string }
): KnowledgeItem {
  return {
    id: overrides.id,
    title: overrides.title,
    dimension: overrides.dimension ?? 'expression',
    source: overrides.source ?? 'user',
    sourceLabel: overrides.sourceLabel ?? '我的笔记',
    summary: overrides.summary ?? '聚焦事实表达与结构化沟通的核心摘要',
    coreMechanism: overrides.coreMechanism ?? '先讲结论，再补依据，最后给行动建议',
    commonPitfall: overrides.commonPitfall ?? '铺垫太长导致听众抓不住重点',
    mantra: overrides.mantra ?? '结论先行，三点落地',
    exampleDialogue: overrides.exampleDialogue ?? '这次项目进度提前了两天，核心原因有三点。',
    userNote: overrides.userNote ?? '',
    mastery: overrides.mastery ?? 'new',
    nextReviewAt: overrides.nextReviewAt ?? null,
    reviewCount: overrides.reviewCount ?? 0,
    bookmarked: overrides.bookmarked ?? false,
    createdAt: overrides.createdAt ?? '2026-12-17T08:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-17T08:00:00.000Z',
    rawSourceText: overrides.rawSourceText ?? '',
    sourceGroupId: overrides.sourceGroupId ?? null,
    sectionTitle: overrides.sectionTitle ?? '',
    sectionIndex: overrides.sectionIndex ?? 0,
    contentHash: overrides.contentHash ?? null,
    lastReviewedDate: overrides.lastReviewedDate ?? null,
    localOnly: overrides.localOnly ?? false,
  };
}

interface MockAudioBridgeControls {
  bridge: AudioBridge;
  emitMicChunk: (pcm16Base64: string) => void;
  startCaptureCalls: number;
  stopCaptureCalls: number;
  playAudioChunkCalls: number;
  interruptPlaybackCalls: number;
  isMuted: boolean;
}

function createMockAudioBridge(): MockAudioBridgeControls {
  let onAudioChunkCb: ((b64: string) => void) | null = null;
  let active = false;
  const controls: MockAudioBridgeControls = {
    startCaptureCalls: 0,
    stopCaptureCalls: 0,
    playAudioChunkCalls: 0,
    interruptPlaybackCalls: 0,
    isMuted: false,
    emitMicChunk(pcm16Base64: string) {
      if (active && !controls.isMuted && onAudioChunkCb) {
        onAudioChunkCb(pcm16Base64);
      }
    },
    bridge: {
      async startCapture(onChunk): Promise<AudioCaptureHandle> {
        controls.startCaptureCalls += 1;
        onAudioChunkCb = onChunk;
        active = true;
        return {
          captureId: controls.startCaptureCalls,
          async stop() {
            controls.stopCaptureCalls += 1;
            active = false;
            onAudioChunkCb = null;
          },
        };
      },
      async stopCapture() {
        controls.stopCaptureCalls += 1;
        active = false;
        onAudioChunkCb = null;
        return null;
      },
      setMuted(muted: boolean) {
        controls.isMuted = muted;
      },
      playAudioChunk() {
        controls.playAudioChunkCalls += 1;
      },
      interruptPlayback() {
        controls.interruptPlaybackCalls += 1;
      },
      async close() {
        active = false;
        onAudioChunkCb = null;
      },
    },
  };
  return controls;
}

async function setupTestRuntime(options?: {
  audioBridge?: AudioBridge | null;
  resolveVoiceProvider?: CreateAppRuntimeOptions['resolveVoiceProvider'];
  createLLMProvider?: CreateAppRuntimeOptions['createLLMProvider'];
  clock?: () => Date;
}) {
  const repository = new IndexedDbRepository({
    dbName: `lumitalk_v29_store_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    indexedDB: new IDBFactory(),
  });
  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });
  const runtime = createAppRuntime({
    requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
    platform: 'web',
    repository,
    secretStore,
    endpointConfigStore,
    audioBridge: options?.audioBridge,
    clock: options?.clock ?? (() => new Date('2026-12-17T10:00:00.000Z')),
    resolveVoiceProvider: options?.resolveVoiceProvider,
    createLLMProvider: options?.createLLMProvider,
  });
  await runtime.initialize();
  await seedSampleKnowledgeItems(repository);
  setAppRuntimeForTests(runtime);
  resetAppStoreForTests();
  await useAppStore.getState().bootstrap();
  return { runtime, repository, secretStore, endpointConfigStore };
}

afterEach(async () => {
  vi.useRealTimers();
  setVoiceClipRecorderOverride(null);
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

describe('v2.9 Store 并发与安全核心回归', () => {
  it('1. Live 已开麦切换模式中途 setVoiceScreenFocused(false) + 1006 断线 → 新连接0、音频帧0、工具调用0、迟到播放0；且支持暂停/恢复收音', async () => {
    const mockBridge = createMockAudioBridge();
    let connectCount = 0;
    let sentAudioFrames = 0;
    let toolResponseCount = 0;
    let latestConfig: VoiceConnectConfig | null = null;
    let handleCloseCalls = 0;

    const fakeLiveProvider: VoiceProvider = {
      transport: 'gemini_live',
      async connect(config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
        connectCount += 1;
        latestConfig = config;
        const handle: VoiceSessionHandle = {
          transport: 'gemini_live',
          sendAudioChunk() {
            sentAudioFrames += 1;
          },
          sendToolResponse() {
            toolResponseCount += 1;
          },
          interrupt() {
            // noop
          },
          async close() {
            handleCloseCalls += 1;
          },
        };
        return handle;
      },
    };

    const { runtime, repository } = await setupTestRuntime({
      audioBridge: mockBridge.bridge,
      resolveVoiceProvider: async () => ({
        provider: fakeLiveProvider,
        transport: 'gemini_live',
        endpointId: 'ep-live-v29',
        isFallback: false,
      }),
    });

    await repository.knowledgeRepo.upsertItem(
      makeKnowledgeCard({ id: 'card-v29-focus', title: '离页守卫测试卡' })
    );
    await useAppStore.getState().refreshAll();

    // 开启 Live 会话并开麦
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'gemini_live',
      enableMicrophone: true,
    });
    expect(connectCount).toBe(1);
    expect(useAppStore.getState().voiceMicActive).toBe(true);
    expect(useAppStore.getState().voiceScreenFocused).toBe(true);

    // 验证暂停/恢复收音：暂停时真正停止采集且发帧为 0，仅在用户主动恢复后才重新采集
    const framesBeforePause = sentAudioFrames;
    await useAppStore.getState().pauseVoiceCapture();
    expect(useAppStore.getState().voiceCapturePaused).toBe(true);
    expect(useAppStore.getState().voiceMicActive).toBe(false);
    mockBridge.emitMicChunk(createSinePcm16Base64(0.1, PCM_INPUT_SAMPLE_RATE));
    useAppStore
      .getState()
      .sendVoiceAudioChunk(createSinePcm16Base64(0.1, PCM_INPUT_SAMPLE_RATE));
    expect(sentAudioFrames).toBe(framesBeforePause);

    const resumed = await useAppStore.getState().resumeVoiceCapture();
    expect(resumed).toBe(true);
    expect(useAppStore.getState().voiceCapturePaused).toBe(false);
    expect(useAppStore.getState().voiceMicActive).toBe(true);

    // 拦截 switchVoiceMode 使其在切换途中挂起
    const origSwitch = runtime.services.voice.switchVoiceMode;
    let releaseSwitch!: () => void;
    const switchStarted = new Promise<void>((resolve) => {
      runtime.services.voice.switchVoiceMode = async (input) => {
        const res = await origSwitch(input);
        resolve();
        await new Promise<void>((r) => {
          releaseSwitch = r;
        });
        return res;
      };
    });

    const listItemsSpy = vi.spyOn(repository.knowledgeRepo, 'listItems');

    const switchPromise = useAppStore
      .getState()
      .switchVoiceMode('doc_quiz', { loadedKnowledgeIds: ['card-v29-focus'] });
    await switchStarted;

    // 切换尚未完成前离页，并触发 1006 断线
    const playCallsBeforeLeave = mockBridge.playAudioChunkCalls;
    const framesBeforeLeave = sentAudioFrames;
    listItemsSpy.mockClear();

    useAppStore.getState().setVoiceScreenFocused(false);
    expect(useAppStore.getState().voiceScreenFocused).toBe(false);
    expect(useAppStore.getState().voiceMicActive).toBe(false);
    expect(handleCloseCalls).toBeGreaterThanOrEqual(1);

    // 模拟旧连接触发 1006 断线、迟到工具查库调用、迟到音频播放、迟到发帧
    latestConfig!.onDisconnect?.('1006 abnormal closure');
    const lateToolCall: VoiceToolCall = {
      id: 'tool-late-1',
      name: 'search_knowledge_base',
      args: { query: '离页守卫' },
    };
    await latestConfig!.onToolCall?.(lateToolCall);
    latestConfig!.onAudioOut(createSinePcm16Base64(0.2, PCM_OUTPUT_SAMPLE_RATE));
    mockBridge.emitMicChunk(createSinePcm16Base64(0.1, PCM_INPUT_SAMPLE_RATE));
    useAppStore
      .getState()
      .sendVoiceAudioChunk(createSinePcm16Base64(0.1, PCM_INPUT_SAMPLE_RATE));

    // 放行在途 switchVoiceMode
    releaseSwitch();
    const switchResult = await switchPromise;
    expect(switchResult).toBeNull();

    // 核心验收：离页后新连接0、发送音频帧0、工具查库0、迟到播放0
    expect(connectCount).toBe(1);
    expect(sentAudioFrames).toBe(framesBeforeLeave);
    expect(listItemsSpy).toHaveBeenCalledTimes(0);
    expect(toolResponseCount).toBe(0);
    expect(mockBridge.playAudioChunkCalls).toBe(playCallsBeforeLeave);

    // 回到页面后绝不自动开麦或自动重连
    useAppStore.getState().setVoiceScreenFocused(true);
    expect(useAppStore.getState().voiceScreenFocused).toBe(true);
    expect(useAppStore.getState().voiceMicActive).toBe(false);
    expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
    expect(connectCount).toBe(1);
  });

  it('2. 恢复同一 ID 空转写会话后放行旧 finishVoiceSession → 0 写入、0 复活、0 额外 XP', async () => {
    let resolveDelayedReview!: (text: string) => void;
    const delayedReviewStarted = new Promise<void>((resolve) => {
      // set inside createLLMProvider
      resolveDelayedReview = () => resolve();
    });
    let releaseReview!: (reply: string) => void;
    let notifyReviewCalled!: () => void;
    const reviewCalledPromise = new Promise<void>((resolve) => {
      notifyReviewCalled = resolve;
    });

    const fakeEndpoint: EndpointConfig = {
      id: 'ep-text-v29-review',
      name: '测试在线复盘端点',
      providerId: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-4o-mini',
      requiresApiKey: true,
      isActive: true,
      updatedAt: '2026-12-17T08:00:00.000Z',
    };

    const { runtime, repository } = await setupTestRuntime({
      createLLMProvider: (): LLMProvider => ({
        id: fakeEndpoint.id,
        async chat() {
          notifyReviewCalled();
          return new Promise<string>((resolve) => {
            releaseReview = resolve;
          });
        },
        async generateStructured(_messages, schema) {
          notifyReviewCalled();
          const raw = await new Promise<string>((resolve) => {
            releaseReview = resolve;
          });
          return schema.parse(JSON.parse(raw));
        },
        async testConnection() {
          return { ok: true, message: 'OK', latencyMs: 5 };
        },
      }),
    });

    await runtime.services.settings.saveEndpointAndKey({
      ...fakeEndpoint,
      apiKey: 'sk-test-v29-review-key',
      isActive: true,
    });
    await useAppStore.getState().refreshAll();

    // 启动离线会话并记录一句真实用户发言
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'device_speech',
    });
    const sessionId = useAppStore.getState().activeVoiceSessionId!;
    expect(sessionId).toBeTruthy();

    await useAppStore
      .getState()
      .sendVoiceText('今天汇报时我把核心结论提前到了第一句，同事反馈很清晰。');
    expect(useAppStore.getState().voiceTranscript.length).toBeGreaterThanOrEqual(2);

    // 构造包含同一 sessionId 但空转写（transcript: []）的合法备份快照
    const exported = await useAppStore.getState().exportBackup();
    const emptyTranscriptSnapshot: BackupSnapshot = {
      ...exported.snapshot,
      tables: {
        ...exported.snapshot.tables,
        voice_sessions: exported.snapshot.tables.voice_sessions.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                transcript: [],
                durationSec: 0,
                prosody: null,
                review: null,
                status: 'pending_review',
              }
            : s
        ),
        reward_events: [],
        xp_ledger: [],
      },
    };

    // 发起延迟的在线复盘（显式允许在线复盘以触发慢 LLM 窗口）
    const finishPromise = useAppStore.getState().finishVoiceSession({
      preferOfflineReview: false,
      allowOnlineReview: { confirmEndpointId: fakeEndpoint.id },
    });

    await reviewCalledPromise;

    // 复盘尚未返回时恢复包含同一 sessionId 的空转写备份
    const importRes = await useAppStore
      .getState()
      .importBackup(emptyTranscriptSnapshot);
    expect(importRes.ok).toBe(true);

    // 放行旧复盘响应
    releaseReview(
      JSON.stringify({
        overallScore: 92,
        dimensionScores: { expression: 92, empathy: 88, cognition: 90 },
        highlights: ['旧复盘不应回写'],
        suggestions: ['旧建议不应回写'],
        improvedReply: '旧改写不应回写',
        nextFocus: '旧重点不应回写',
      })
    );
    const finishRes = await finishPromise;
    expect(finishRes).toBeNull();

    // 核对数据库：同一 ID 会话仍保持空转写（0 复活、0 写入）、0 额外 XP
    const restoredSession = await repository.voiceRepo.getSession(sessionId);
    expect(restoredSession).not.toBeNull();
    expect(restoredSession!.transcript).toHaveLength(0);
    expect(restoredSession!.review).toBeNull();

    const xpTotals = await repository.growthRepo.getXpTotalsByDimension();
    const sumXp = Object.values(xpTotals).reduce((a, b) => a + b, 0);
    expect(sumXp).toBe(0);
    expect(useAppStore.getState().lastVoiceReview).toBeNull();
    void delayedReviewStarted;
    void resolveDelayedReview;
  });

  it('3. 连续快速切换话题 A → B 后立即按住说话使用最新话题 B；且 Live 早到第 2 轮音频绝不错挂第 1 轮', async () => {
    // Part A: 连续快速切换话题后立即按住说话
    const updatedInstructions: string[] = [];
    const committedInstructions: string[] = [];
    let currentInstruction = '';
    let turnConfig: VoiceConnectConfig | null = null;

    const fakeTurnProvider: VoiceProvider = {
      transport: 'turn_audio',
      async connect(config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
        turnConfig = config;
        currentInstruction = config.systemInstruction;
        return {
          transport: 'turn_audio',
          sendAudioChunk() {
            // buffered
          },
          sendToolResponse() {
            // noop
          },
          async commitUtterance() {
            committedInstructions.push(currentInstruction);
            turnConfig?.onTranscript('user', '今天我想练习如何结构化汇报项目进度');
            turnConfig?.onTranscript('assistant', '好的，我们先从结论先行的职场汇报框架练起。');
            turnConfig?.onTurnComplete?.();
          },
          updateContext(nextInstruction: string) {
            currentInstruction = nextInstruction;
            updatedInstructions.push(nextInstruction);
          },
          interrupt() {
            // noop
          },
          async close() {
            // noop
          },
        };
      },
    };

    let recording = false;
    const fakeRecorder: VoiceClipRecorderController = {
      get isRecording() {
        return recording;
      },
      async startHoldRecording() {
        recording = true;
      },
      async stopHoldRecording(): Promise<RecordedVoiceClip> {
        recording = false;
        return {
          audioUri: 'data:audio/webm;base64,VEVTVA==',
          audioBase64: 'VEVTVA==',
          mimeType: 'audio/webm',
          durationSec: 2,
          recognizedText: '今天我想练习如何结构化汇报项目进度',
        };
      },
      async cancelHoldRecording() {
        recording = false;
      },
      async playAudioUri() {
        // noop
      },
      stopAudioPlayback() {
        // noop
      },
      speakCoachText() {
        // noop
      },
      stopCoachSpeech() {
        // noop
      },
      async stopAll() {
        recording = false;
      },
    };
    setVoiceClipRecorderOverride(fakeRecorder);

    const { runtime } = await setupTestRuntime({
      resolveVoiceProvider: async () => ({
        provider: fakeTurnProvider,
        transport: 'turn_audio',
        endpointId: 'ep-turn-topic',
        isFallback: false,
      }),
    });

    // 人为给 updateVoiceSessionSettings 加一点异步抖动，模拟真实连续快速切换话题竞态
    const origUpdateSettings = runtime.services.voice.updateVoiceSessionSettings;
    const syncedTopics: string[] = [];
    runtime.services.voice.updateVoiceSessionSettings = async (sid, input) => {
      await new Promise((r) => setTimeout(r, 15));
      if (input.topicId) {
        syncedTopics.push(input.topicId);
      }
      return origUpdateSettings(sid, input);
    };

    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'turn_audio',
      topicId: 'free_chat',
    });

    // 连续快速切换话题：约会聊天(dating_coffee) → 职场汇报(work_prep) 后立即按住说话
    void useAppStore.getState().setVoiceTopicId('dating_coffee');
    void useAppStore.getState().setVoiceTopicId('work_prep');
    const startedHold = await useAppStore.getState().startHoldToSpeak();
    expect(startedHold).toBe(true);
    await useAppStore.getState().releaseHoldToSpeak();

    expect(useAppStore.getState().voiceTopicId).toBe('work_prep');
    expect(syncedTopics.at(-1)).toBe('work_prep');
    expect(committedInstructions).toHaveLength(1);
    expect(committedInstructions[0]).toContain('职场');
    expect(committedInstructions[0]).not.toContain('约会');
    expect(updatedInstructions.at(-1)).toContain('职场');

    // Part B: Live 先打字第 1 轮再开麦第 2 轮，第 2 轮模型音频早于用户转写到达时绝不错挂第 1 轮
    resetAppStoreForTests();
    await resetAppRuntimeForTests();

    let liveConfig: VoiceConnectConfig | null = null;
    const fakeLiveProvider: VoiceProvider = {
      transport: 'gemini_live',
      async connect(config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
        liveConfig = config;
        return {
          transport: 'gemini_live',
          sendAudioChunk() {
            // noop
          },
          sendToolResponse() {
            // noop
          },
          async sendTextTurn(text: string) {
            liveConfig?.onTranscript('user', text);
            // 第 1 轮文字回复（不带音频 WAV，且模拟未及时触发 onTurnComplete 或已结束后立即开麦）
            liveConfig?.onTranscript('assistant', '第一轮文字回复，没有原声');
            liveConfig?.onTurnComplete?.();
          },
          interrupt() {
            // noop
          },
          async close() {
            // noop
          },
        };
      },
    };

    await setupTestRuntime({
      resolveVoiceProvider: async () => ({
        provider: fakeLiveProvider,
        transport: 'gemini_live',
        endpointId: 'ep-live-turn-seq',
        isFallback: false,
      }),
    });

    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'gemini_live',
      enableMicrophone: false,
    });

    // 第 1 轮：纯打字发送
    await useAppStore.getState().sendVoiceText('第一轮打字提问');
    const afterTurn1 = useAppStore.getState().voiceTranscript;
    expect(afterTurn1).toHaveLength(2);
    expect(afterTurn1[1]?.role).toBe('assistant');
    expect(afterTurn1[1]?.audioUri).toBeUndefined();

    // 第 2 轮：发语音帧，模型第 2 轮音频早于第 2 轮用户转写到达
    useAppStore
      .getState()
      .sendVoiceAudioChunk(createSinePcm16Base64(0.3, PCM_INPUT_SAMPLE_RATE));
    liveConfig!.onAudioOut(createSinePcm16Base64(0.4, PCM_OUTPUT_SAMPLE_RATE));
    // 用户第 2 轮转写稍晚到达
    liveConfig!.onTranscript('user', '第二轮开口说话');
    // 助手第 2 轮转写到达并完成轮次
    liveConfig!.onTranscript('assistant', '第二轮语音回复');
    liveConfig!.onTurnComplete?.();

    const finalTranscript = useAppStore.getState().voiceTranscript;
    const assistantEntries = finalTranscript.filter(
      (e) => e.role === 'assistant'
    );
    expect(assistantEntries).toHaveLength(2);
    // 第 1 轮助手绝不被第 2 轮原声错挂
    expect(assistantEntries[0]!.text).toContain('第一轮文字回复');
    expect(assistantEntries[0]!.audioUri).toBeUndefined();
    // 第 2 轮原声准确挂在第 2 轮助手上
    expect(assistantEntries[1]!.text).toContain('第二轮语音回复');
    expect(assistantEntries[1]!.audioUri).toMatch(/^data:audio\/wav;base64,/);
  });

  it('4. 恢复备份期间迟到档案读取不覆盖新数据；切换人物清空上一人物勾选字段；预览与恢复统一 1:1 校验', async () => {
    const { runtime } = await setupTestRuntime();

    // 创建人物 B 并导出只含人物 B 的干净备份
    const profileB = await useAppStore.getState().createCareProfile({
      nickname: '人物B-林溪',
      relationship: '同事',
      likes: '手冲咖啡',
    });
    const backupOnlyB = await useAppStore.getState().exportBackup();

    // 再创建人物 A 并为其记一笔笔记
    const profileA = await useAppStore.getState().createCareProfile({
      nickname: '人物A-阿澈',
      relationship: '朋友',
      dislikesTaboos: '临时爽约',
    });
    await useAppStore.getState().addCareNote({
      profileId: profileA.id,
      noteType: 'detail',
      content: '人物 A 的旧观察笔记，恢复备份后不应再闪现',
    });

    // 验证切换人物清空上一人物已勾选的外发字段列表
    useAppStore.getState().selectAdvisorProfile(profileA.id);
    useAppStore
      .getState()
      .setAdvisorSelectedFields(['likes', 'dislikesTaboos']);
    expect(useAppStore.getState().advisorSelectedFields).toEqual([
      'likes',
      'dislikesTaboos',
    ]);

    useAppStore.getState().selectAdvisorProfile(profileB.id);
    expect(useAppStore.getState().advisorProfileId).toBe(profileB.id);
    expect(useAppStore.getState().advisorSelectedFields).toEqual([]);
    expect(useAppStore.getState().advisorDraftSummary).toBe('');
    expect(useAppStore.getState().advisorConfirmedSummary).toBeNull();

    // 同样验证 selectCareProfile 切换人物时清空勾选
    useAppStore.getState().selectAdvisorProfile(profileA.id);
    useAppStore.getState().setAdvisorSelectedFields(['dislikesTaboos']);
    await useAppStore.getState().selectCareProfile(profileB.id);
    expect(useAppStore.getState().advisorSelectedFields).toEqual([]);

    // 模拟迟到的 loadCareProfiles 和 selectCareProfile(profileA) 在恢复备份后才返回
    const origListProfiles = runtime.services.care.listCareProfiles;
    const origListNotes = runtime.services.care.listCareNotes;
    let releaseLateProfiles!: () => void;
    let releaseLateNotes!: () => void;

    runtime.services.care.listCareProfiles = async (opts) => {
      const result = await origListProfiles(opts);
      if (!releaseLateProfiles) {
        await new Promise<void>((r) => {
          releaseLateProfiles = r;
        });
      }
      return result;
    };
    runtime.services.care.listCareNotes = async (pid) => {
      const result = await origListNotes(pid);
      if (pid === profileA.id && !releaseLateNotes) {
        await new Promise<void>((r) => {
          releaseLateNotes = r;
        });
      }
      return result;
    };

    const staleProfilesPromise = useAppStore.getState().loadCareProfiles(false);
    const staleSelectPromise = useAppStore
      .getState()
      .selectCareProfile(profileA.id);

    // 等待两个旧读取进入挂起态
    await new Promise((r) => setTimeout(r, 10));

    // 恢复只含人物 B 的备份（先还原原始读取函数，使恢复后 refreshAll 立即拿到新数据）
    runtime.services.care.listCareProfiles = origListProfiles;
    runtime.services.care.listCareNotes = origListNotes;
    const restoreRes = await useAppStore
      .getState()
      .importBackup(backupOnlyB.snapshot);
    expect(restoreRes.ok).toBe(true);

    // 放行旧纪元迟到读取
    releaseLateProfiles();
    releaseLateNotes();
    await Promise.all([staleProfilesPromise, staleSelectPromise]);

    // 断言：新数据未被旧人物 A 或旧笔记污染
    expect(useAppStore.getState().careProfiles.map((p) => p.id)).toEqual([
      profileB.id,
    ]);
    expect(useAppStore.getState().careNotesByProfile[profileA.id]).toBeUndefined();

    // 验证 previewBackup 与 importBackup 统一 1:1 事件-流水校验（删除一条流水保留奖励事件 -> 双双拦截）
    await useAppStore.getState().completeCheckinSlot('energy');
    const withReward = await useAppStore.getState().exportBackup();
    const tamperedSnapshot: BackupSnapshot = {
      ...withReward.snapshot,
      tables: {
        ...withReward.snapshot.tables,
        xp_ledger: [],
      },
    };
    const previewRes = useAppStore.getState().previewBackup(tamperedSnapshot);
    const importTamperedRes = await useAppStore
      .getState()
      .importBackup(tamperedSnapshot);
    expect(previewRes.ok).toBe(false);
    expect(importTamperedRes.ok).toBe(false);
  });

  it('5. 前台跨午夜模拟时钟后打卡实时切换新自然日，绝不按旧日期与新日期双领 10 XP', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 设为本地时间 2026-12-17 23:59:50
    vi.setSystemTime(new Date(2026, 11, 17, 23, 59, 50));

    const { repository } = await setupTestRuntime({
      clock: () => new Date(),
    });
    expect(useAppStore.getState().todayDate).toBe('2026-12-17');

    // 前台保持打开，时间自然跨过本地午夜到 2026-12-18 00:00:10
    vi.setSystemTime(new Date(2026, 11, 18, 0, 0, 10));

    // 用户未手动刷新页面，直接点击能量打卡
    await useAppStore.getState().completeCheckinSlot('energy');
    expect(useAppStore.getState().todayDate).toBe('2026-12-18');

    // 再触发一次刷新并再次点击同一打卡项 -> 必须幂等，总 XP 严格为 5（绝非 10！）
    await useAppStore.getState().refreshDateIfNeeded();
    await useAppStore.getState().completeCheckinSlot('energy');

    const xpTotals = await repository.growthRepo.getXpTotalsByDimension();
    const totalXp = Object.values(xpTotals).reduce((a, b) => a + b, 0);
    expect(totalXp).toBe(5);
    expect(await repository.growthRepo.getCheckin('2026-12-17')).toBeNull();
    expect(
      (await repository.growthRepo.getCheckin('2026-12-18'))?.tasks.energy
        .completed
    ).toBe(true);
  });

  it('6. 撤销换题不重复发奖；saveGoodThings 301 字与 sendRoleplayMessage 2001 字中文拦截；题型标签对齐与个性化状态', async () => {
    const { repository } = await setupTestRuntime();

    // (a) 撤销换题切回上一题，不产生任何 XP 奖励
    const initialHeroId = useAppStore
      .getState()
      .dailyStudyQueue.find((r) => r.kind === 'new')?.item.id;
    expect(initialHeroId).toBeTruthy();

    await useAppStore.getState().shuffleTodayStudyCard();
    const swappedHeroId = useAppStore
      .getState()
      .dailyStudyQueue.find((r) => r.kind === 'new')?.item.id;
    expect(swappedHeroId).not.toBe(initialHeroId);
    expect(useAppStore.getState().previousHeroLessonId).toBe(initialHeroId);

    useAppStore.getState().undoSwapTodayLesson();
    const restoredHeroId = useAppStore
      .getState()
      .dailyStudyQueue.find((r) => r.kind === 'new')?.item.id;
    expect(restoredHeroId).toBe(initialHeroId);
    expect(useAppStore.getState().previousHeroLessonId).toBeNull();

    const xpAfterUndo = Object.values(
      await repository.growthRepo.getXpTotalsByDimension()
    ).reduce((a, b) => a + b, 0);
    expect(xpAfterUndo).toBe(0);

    // (b) saveGoodThings 301 字拦截返回 false 并给出清晰中文提示，绝不抛原始 Zod 英文 JSON
    const tooLongGoodThing = '晴'.repeat(GOOD_THING_MAX_LENGTH + 1);
    const saveOk = await useAppStore
      .getState()
      .saveGoodThings([tooLongGoodThing]);
    expect(saveOk).toBe(false);
    const goodErr = useAppStore.getState().goodThingsError;
    expect(goodErr).toBeTruthy();
    expect(goodErr).toContain('300');
    expect(goodErr).toContain('超出 1 字');
    expect(goodErr).not.toMatch(/ZodError|too_big|invalid_type|\{/i);

    // 正常长度可成功保存并清除错误
    const saveValid = await useAppStore
      .getState()
      .saveGoodThings(['今天完成了重要沟通复盘']);
    expect(saveValid).toBe(true);
    expect(useAppStore.getState().goodThingsError).toBeNull();

    // (c) sendRoleplayMessage 2001 字拦截返回 null（falsy），设置中文 coachInputError，不写入消息
    await useAppStore.getState().startRoleplay('preset-icebreak', true);
    const msgCountBefore = useAppStore.getState().roleplayMessages.length;
    const tooLongMsg = '话'.repeat(ROLEPLAY_MESSAGE_MAX_LENGTH + 1);
    const sendRes = await useAppStore.getState().sendRoleplayMessage(tooLongMsg);
    expect(sendRes).toBeNull();
    expect(useAppStore.getState().coachInputError).toContain('2000');
    expect(useAppStore.getState().coachInputError).toContain('超出 1 字');
    expect(useAppStore.getState().roleplayMessages).toHaveLength(msgCountBefore);

    // (d) 题型标签与实际首题 100% 对齐
    const firstCard = useAppStore.getState().knowledgeItems[0]!;
    const previewMeta = useAppStore
      .getState()
      .getFirstQuizPreviewMeta(firstCard.id);
    expect(previewMeta).not.toBeNull();
    const openedQuestion = await useAppStore
      .getState()
      .openKnowledgeQuiz(firstCard.id, { preferOffline: true });
    expect(openedQuestion.type).toBe(previewMeta!.type);

    // (e) 个性化学习强度、周报、收藏回复
    expect(useAppStore.getState().dailyIntensity).toBe('3min');
    useAppStore.getState().setDailyIntensity('10min');
    expect(useAppStore.getState().dailyIntensity).toBe('10min');
    expect(useAppStore.getState().weeklyGrowthReport).not.toBeNull();

    const added = useAppStore.getState().toggleFavoriteReply({
      source: 'voice',
      topicLabel: '职场汇报',
      text: '先说结论：本次版本延期风险已消除，核心靠两项预案。',
    });
    expect(added).toBe(true);
    expect(useAppStore.getState().favoriteReplies).toHaveLength(1);
    const favId = useAppStore.getState().favoriteReplies[0]!.id;
    useAppStore.getState().removeFavoriteReply(favId);
    expect(useAppStore.getState().favoriteReplies).toHaveLength(0);
  });

  it('录音清理只作用于正在查看且未被更新的已结束记录，保留复盘、文字与其他记录', async () => {
    const { repository } = await setupTestRuntime();
    const repo = repository.voiceRepo;
    const read = useAppStore.getState;
    const call = {
      id: 'saved-sample', endpointId: 'ep', voiceMode: 'doc_quiz' as const, transport: 'gemini_live' as const,
      durationSec: 7, loadedKnowledgeIds: [], citedKnowledgeIds: [], status: 'pending_review' as const,
      review: null, prosody: null, createdAt: '2026-12-17T00:00:00Z', updatedAt: '2026-12-17T00:00:01Z',
      transcript: [{ role: 'user' as const, text: '保留这句话。', audioUri: 'data:audio/wav;base64,AQID', audioDurationSec: 1 }],
    };
    await repo.upsertSession(call);
    await repo.upsertSession({...call, id:'active-sample',status:'active'});
    await repo.upsertSession({...call, id:'second-call'});
    await read().refreshAll();
    const active = await read().openHistoryVoiceSession('active-sample');
    expect(await read().removeViewedCallAudio(active!)).toBe(false);
    const before = await read().openHistoryVoiceSession(call.id);
    read().closeHistoryVoiceSession();
    expect(await read().removeViewedCallAudio(before!)).toBe(false);
    const old = await read().openHistoryVoiceSession(call.id);
    await repo.upsertSession({...call, updatedAt:'2026-12-17T00:00:02Z'});
    expect(await read().removeViewedCallAudio(old!)).toBe(false);
    const current = await read().openHistoryVoiceSession(call.id);
    expect(current?.transcript[0]?.audioUri).toBeTruthy();
    expect(await read().removeViewedCallAudio(current!)).toBe(true);
    const after = (await repo.getSession(call.id))!;
    expect(after.transcript).toEqual([{ role: 'user', text: '保留这句话。' }]);
    expect(after.durationSec).toBe(7);
    expect(after.review).toBe(call.review);
    expect((await repo.getSession('second-call'))!.transcript).toEqual(call.transcript);
    expect(read().viewingHistoryVoiceSession?.transcript).toEqual(after.transcript);
    expect(read().voiceSessions.find(s => s.id === call.id)).toMatchObject({clipCounts:{embeddedAudioCount:0}});
    expect(await read().removeViewedCallAudio(current!)).toBe(false);
  });

  it('关闭原声仍发送麦克风与播放模型声音，转写、备份和再次连接都不保留录音', async () => {
    const audio = createMockAudioBridge();
    const connections: VoiceConnectConfig[] = [];
    let sent = 0;
    const { endpointConfigStore, repository } = await setupTestRuntime({
      audioBridge: audio.bridge,
      resolveVoiceProvider: async () => ({
        transport: 'gemini_live', endpointId: 'ep-voice', isFallback: false,
        provider: {
          transport: 'gemini_live',
          async connect(config: VoiceConnectConfig) {
            connections.push(config);
            return { transport: 'gemini_live', sendToolResponse() {}, sendAudioChunk() { sent++; },
              interrupt() {}, async close() {} };
          },
        } as VoiceProvider,
      }),
    });
    const read = useAppStore.getState;
    await read().saveVoicePreferences({ saveCallAudio: false });
    await read().saveVoicePreferences({ ttsRate: 1.1 });
    expect((await endpointConfigStore.getVoicePreferences()).saveCallAudio).toBe(false);
    await read().startVoiceSession({voiceMode: 'free_talk', transport: 'gemini_live', enableMicrophone: true});
    const sessionId = read().activeVoiceSessionId!;
    for (const i of [0, 1]) {
      const config = connections[i]!;
      audio.emitMicChunk(createSinePcm16Base64(0.4, PCM_INPUT_SAMPLE_RATE));
      config.onTranscript('user', '我们可以先谈预算吗？');
      config.onAudioOut(createSinePcm16Base64(0.4, PCM_OUTPUT_SAMPLE_RATE));
      config.onTranscript('assistant', '当然。你有什么预期？');
      config.onTurnComplete?.();
      expect(read().voiceTranscript.some(t => t.audioUri)).toBe(false);
      if (!i) {
        config.onDisconnect?.('lost');
        await read().continueInterruptedVoiceSession();
      }
    }
    expect(sent).toBe(2);
    expect(audio.playAudioChunkCalls).toBe(2);
    await read().finishVoiceSession({preferOfflineReview:true});
    const json = JSON.stringify((await repository.exportSnapshot()).tables.voice_sessions);
    expect(json).toContain(sessionId);
    expect(json).toContain('先谈预算');
    expect(json).not.toMatch(/audioUri|data:audio/);
  });

  it.each(['audio', 'screen'] as const)('中断通知 %s 先到时保留字幕和情景，回前台不自行开麦', async (first) => {
    const audio = createMockAudioBridge();
    const failures: Array<(reason: string) => void> = [];
    const connections: VoiceConnectConfig[] = [];
    audio.bridge.startLiveCapture = (onFrame, onFailure) => {
      failures.push(onFailure);
      return audio.bridge.startCapture(onFrame);
    };
    const { repository } = await setupTestRuntime({
      audioBridge: audio.bridge,
      resolveVoiceProvider: async () => ({
        transport: 'gemini_live', endpointId: 'ep-interrupted', isFallback: false,
        provider: {
          transport: 'gemini_live',
          async connect(config: VoiceConnectConfig) {
            connections.push(config);
            let pending = connections.length === 1;
            config.signal?.addEventListener('abort', () => config.onDisconnect?.('aborted'));
            return {
              transport: 'gemini_live',
              sendToolResponse() {}, sendAudioChunk() {}, interrupt() {}, async close() {},
              flushPending() {
                if (pending) config.onTranscript('user', '我刚才想说的是……');
                pending = false;
              },
            };
          },
        } as VoiceProvider,
      }),
    });
    const read = useAppStore.getState;
    await read().startVoiceSession({
      voiceMode: 'free_talk', transport: 'gemini_live', enableMicrophone: true,
      scenarioPrompt: '请让我先说一遍', scenarioRole: '读书会主持人',
    });
    const sessionId = read().activeVoiceSessionId!;
    expect(sessionId).toBeTruthy();
    if (first === 'audio') {
      failures[0]!('系统中断了本次通话');
      expect(read().voiceScreenFocused).toBe(true);
      expect(read().interruptedVoiceSession?.reason).toContain('系统中断');
    }
    read().setVoiceScreenFocused(false);
    failures[0]!('应用在后台');
    connections[0]!.onDisconnect?.('1006');
    await read().continueInterruptedVoiceSession();
    expect(read().voiceMicActive).toBe(false);
    expect(read().activeVoiceSessionId).toBeNull();
    expect(read().interruptedVoiceSession).toMatchObject({
      sessionId, wasVoiceCall: true, scenarioRole: '读书会主持人', scenarioPrompt: '请让我先说一遍',
      transcript: [{ role: 'user', text: '我刚才想说的是……' }],
    });
    read().setVoiceScreenFocused(true);
    expect(failures).toHaveLength(1);
    expect(connections).toHaveLength(1);
    await read().continueInterruptedVoiceSession();
    expect(read().voiceMicActive).toBe(true);
    expect(failures).toHaveLength(2);
    failures[0]!('来自旧通话的迟到事件');
    expect(read().activeVoiceSessionId).toBe(sessionId);
    expect(read().voiceTranscript).toHaveLength(1);
    await read().finishVoiceSession({ preferOfflineReview: true });
    expect((await repository.voiceRepo.listSessions()).map(t => t.id)).toEqual([sessionId]);
  });

  it('7. 异常断线生成 interruptedVoiceSession 并收口 active 僵尸行，支持 save 与 continue 恢复', async () => {
    let activeConfig: VoiceConnectConfig | null = null;
    let connectTimes = 0;

    const fakeLiveProvider: VoiceProvider = {
      transport: 'gemini_live',
      async connect(config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
        connectTimes += 1;
        activeConfig = config;
        return {
          transport: 'gemini_live',
          sendAudioChunk() {
            // noop
          },
          sendToolResponse() {
            // noop
          },
          async sendTextTurn(text: string) {
            activeConfig?.onTranscript('user', text);
            activeConfig?.onTranscript('assistant', '收到，我们继续展开这个要点。');
            activeConfig?.onTurnComplete?.();
          },
          interrupt() {
            // noop
          },
          async close() {
            // noop
          },
        };
      },
    };

    const { repository } = await setupTestRuntime({
      resolveVoiceProvider: async () => ({
        provider: fakeLiveProvider,
        transport: 'gemini_live',
        endpointId: 'ep-live-interrupt',
        isFallback: false,
      }),
    });

    // 场景 A：异常断线 -> 保存已有内容至历史记录
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'gemini_live',
      topicId: 'work_prep',
      enableMicrophone: false,
    });
    const sessionAId = useAppStore.getState().activeVoiceSessionId!;
    await useAppStore
      .getState()
      .sendVoiceText('我在项目周会上希望更清晰地同步延期原因。');

    // 触发非用户主动异常断线
    activeConfig!.onDisconnect?.('1006 network drop');

    const interruptedA = useAppStore.getState().interruptedVoiceSession;
    expect(interruptedA).not.toBeNull();
    expect(interruptedA!.sessionId).toBe(sessionAId);
    expect(interruptedA!.mode).toBe('free_talk');
    expect(interruptedA!.topicId).toBe('work_prep');
    expect(interruptedA!.transcript.length).toBeGreaterThanOrEqual(2);

    // 等待后台持久化队列收口后，数据库不应残留 active 僵尸行
    await new Promise((r) => setTimeout(r, 30));
    const dbSessionAfterDrop = await repository.voiceRepo.getSession(sessionAId);
    expect(dbSessionAfterDrop?.status).not.toBe('active');

    await useAppStore
      .getState()
      .saveInterruptedVoiceSession({ preferOfflineReview: true });
    expect(useAppStore.getState().interruptedVoiceSession).toBeNull();
    const savedSession = await repository.voiceRepo.getSession(sessionAId);
    expect(savedSession?.status).toBe('reviewed');
    expect(savedSession?.review).not.toBeNull();

    // 场景 B：再次异常断线 -> 继续上次练习，保留上下文与 mode/topicId
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'gemini_live',
      topicId: 'dating_coffee',
      enableMicrophone: false,
    });
    await useAppStore
      .getState()
      .sendVoiceText('初次约会聊天时我想更自然地接住对方的话题。');
    const sessionBId = useAppStore.getState().activeVoiceSessionId!;
    const priorEntries: VoiceTranscriptEntry[] = [
      ...useAppStore.getState().voiceTranscript,
    ];
    activeConfig!.onDisconnect?.('1006 unexpected close');

    expect(useAppStore.getState().interruptedVoiceSession).not.toBeNull();
    const connectsBeforeContinue = connectTimes;
    await useAppStore.getState().continueInterruptedVoiceSession();

    expect(connectTimes).toBe(connectsBeforeContinue + 1);
    expect(useAppStore.getState().interruptedVoiceSession).toBeNull();
    expect(useAppStore.getState().activeVoiceSessionId).toBeTruthy();
    expect(useAppStore.getState().voiceMode).toBe('free_talk');
    expect(useAppStore.getState().voiceTopicId).toBe('dating_coffee');
    expect(useAppStore.getState().voiceTranscript.length).toBeGreaterThanOrEqual(
      priorEntries.length
    );
    expect(useAppStore.getState().voiceTranscript[0]?.text).toBe(
      priorEntries[0]?.text
    );
    expect(useAppStore.getState().activeVoiceSessionId).toBe(sessionBId);
    expect(useAppStore.getState().voiceTranscript).toHaveLength(priorEntries.length);
    const restarted = await repository.voiceRepo.getSession(sessionBId);
    expect(restarted?.transcript).toHaveLength(priorEntries.length);
    expect(restarted?.status).toBe('active');

    await useAppStore.getState().sendVoiceText('第二轮练习如何表达不同意见。');
    const beforeSecondDrop = useAppStore.getState().voiceTranscript.map(t => t.text);
    activeConfig!.onDisconnect?.('1006 again');
    await Promise.all([
      useAppStore.getState().continueInterruptedVoiceSession(),
      useAppStore.getState().continueInterruptedVoiceSession(),
    ]);
    expect(connectTimes).toBe(connectsBeforeContinue + 2);
    expect(useAppStore.getState().activeVoiceSessionId).toBe(sessionBId);
    const finished = await useAppStore.getState().finishVoiceSession({ preferOfflineReview: true });
    expect(finished?.session.transcript.map(t => t.text)).toEqual(beforeSecondDrop);
    const all = await repository.voiceRepo.listSessions();
    expect(all.map(t => t.id).sort()).toEqual([sessionAId, sessionBId].sort());
  });
});
