import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
  type CreateAppRuntimeOptions,
} from '../../src/bootstrap';
import type { BackupSnapshot, EndpointConfig, KnowledgeItem } from '../../src/domain/types';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  GeminiLiveVoiceProvider,
  type VoiceWebSocket,
} from '../../src/infrastructure/voice/geminiLiveVoiceProvider';
import {
  PCM_INPUT_SAMPLE_RATE,
  PCM_OUTPUT_SAMPLE_RATE,
  pcm16ToBase64,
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
} from '../../src/ports/voiceProvider';
import {
  resetAppStoreForTests,
  THOUGHT_FIELD_MAX_LENGTH,
  trimLeadingTrailingSilencePcm16,
  useAppStore,
  validateThoughtRecordInput,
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

function createSilencePcm16Base64(
  durationSec: number,
  sampleRate: number
): string {
  const totalSamples = Math.round(durationSec * sampleRate);
  return pcm16ToBase64(new Int16Array(totalSamples));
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

async function createTestRuntime(options?: {
  resolveVoiceProvider?: CreateAppRuntimeOptions['resolveVoiceProvider'];
  createLLMProvider?: (
    config: EndpointConfig,
    apiKey: string | null
  ) => LLMProvider;
  clockIso?: string;
}) {
  const repository = new IndexedDbRepository({
    dbName: `lumitalk_v28_store_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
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
    clock: () => new Date(options?.clockIso ?? '2026-12-17T10:00:00.000Z'),
    resolveVoiceProvider: options?.resolveVoiceProvider,
    createLLMProvider: options?.createLLMProvider,
  });
  await runtime.initialize();
  setAppRuntimeForTests(runtime);
  resetAppStoreForTests();
  await useAppStore.getState().refreshAll();
  return { runtime, repository, secretStore, endpointConfigStore };
}

class FakeLiveWebSocket implements VoiceWebSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event?: { code?: number; reason?: string }) => void) | null = null;
  sentMessages: string[] = [];
  closed = false;

  send(data: string): void {
    this.sentMessages.push(data);
    try {
      const parsed = JSON.parse(data) as Record<string, unknown>;
      if ('setup' in parsed) {
        queueMicrotask(() => {
          if (!this.closed) {
            this.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) });
          }
        });
      }
    } catch {
      // ignore
    }
  }

  close(): void {
    this.closed = true;
    this.readyState = 3;
  }

  emitOpen(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  emitServerJson(payload: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

describe('v2.8 Store & Security Regression Suite', () => {
  it('1. 跨会话 sendVoiceText 与 503 重试会话隔离：挂起 A 的设置同步后切至 B，放行同步后 B 零收到 A 的文本或旧音频', async () => {
    let connectCount = 0;
    const sessionASentTexts: string[] = [];
    const sessionBSentTexts: string[] = [];
    const sessionACommits: string[] = [];
    const sessionBCommits: string[] = [];
    let releaseSettingsSyncA!: () => void;
    const settingsSyncPromiseA = new Promise<void>((resolve) => {
      releaseSettingsSyncA = resolve;
    });
    let sessionAShould503 = true;

    const provider: VoiceProvider = {
      transport: 'turn_audio',
      async connect(config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
        connectCount += 1;
        const idx = connectCount;
        let lastChunk = '';
        return {
          transport: 'turn_audio',
          sendAudioChunk: (b64) => {
            lastChunk = b64;
          },
          sendToolResponse: () => undefined,
          updateContext: async () => {
            if (idx === 1) {
              await settingsSyncPromiseA;
            }
          },
          sendTextTurn: async (text) => {
            if (idx === 1) {
              sessionASentTexts.push(text);
            } else {
              sessionBSentTexts.push(text);
            }
            config.onTranscript('user', text);
            config.onTranscript('assistant', `收到：${text}`);
            config.onTurnComplete?.();
          },
          commitUtterance: async () => {
            if (idx === 1) {
              if (sessionAShould503) {
                sessionAShould503 = false;
                throw new Error('503 Service Unavailable');
              }
              sessionACommits.push(lastChunk);
            } else {
              sessionBCommits.push(lastChunk);
            }
            config.onTranscript('user', '录音内容');
            config.onTranscript('assistant', '回复');
            config.onTurnComplete?.();
          },
          interrupt: () => undefined,
          close: async () => undefined,
        };
      },
    };

    await createTestRuntime({
      resolveVoiceProvider: async () => ({
        provider,
        endpointId: 'ep-turn-iso',
      }),
    });

    try {
      // 1) 启动会话 A
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'turn_audio',
      });
      const sessionAId = useAppStore.getState().activeVoiceSessionId;
      expect(sessionAId).toBeTruthy();

      // 挂起会话 A 的设置同步
      const syncPromise = useAppStore.getState().setVoiceTopicId('dating_coffee');
      // 发起属于 A 的 sendVoiceText（会在 pendingVoiceSettingsSync 处等待）
      const sendFromA = useAppStore.getState().sendVoiceText('来自会话A的私密文字');

      // 切换到会话 B
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'turn_audio',
      });
      const sessionBId = useAppStore.getState().activeVoiceSessionId;
      expect(sessionBId).toBeTruthy();
      expect(sessionBId).not.toBe(sessionAId);

      // 放行 A 的设置同步
      releaseSettingsSyncA();
      await syncPromise;
      const sendAResult = await sendFromA;

      expect(sendAResult).toBeNull();
      expect(sessionASentTexts).toHaveLength(0);
      expect(sessionBSentTexts).toHaveLength(0);
      expect(useAppStore.getState().voiceTranscript).toHaveLength(0);

      // 2) 测试 503 重试隔离：重启一个会话 A2，触发 503 留下 pendingVoiceClip，挂起同步并发起 retry，再切到新会话 B2
      connectCount = 0;
      sessionAShould503 = true;
      let releaseSyncA2!: () => void;
      const syncPromiseA2 = new Promise<void>((resolve) => {
        releaseSyncA2 = resolve;
      });
      const prevUpdate = provider.connect;
      provider.connect = async (cfg) => {
        const h = await prevUpdate.call(provider, cfg);
        const curIdx = connectCount;
        return {
          ...h,
          updateContext: async () => {
            if (curIdx === 1) {
              await syncPromiseA2;
            }
          },
        };
      };

      const fakeClip: RecordedVoiceClip = {
        audioUri: 'data:audio/wav;base64,UklGRg==',
        audioBase64: 'AAAA',
        mimeType: 'audio/wav',
        durationSec: 2,
        recognizedText: '会话A旧录音',
      };
      let recordingFlag = false;
      const recorderStub: VoiceClipRecorderController = {
        get isRecording() {
          return recordingFlag;
        },
        startHoldRecording: async () => {
          recordingFlag = true;
        },
        stopHoldRecording: async () => {
          recordingFlag = false;
          return fakeClip;
        },
        cancelHoldRecording: async () => {
          recordingFlag = false;
        },
        playAudioUri: async () => undefined,
        stopAudioPlayback: () => undefined,
        speakCoachText: () => undefined,
        stopCoachSpeech: () => undefined,
        stopAll: async () => {
          recordingFlag = false;
        },
      };
      setVoiceClipRecorderOverride(recorderStub);

      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'turn_audio',
      });
      await useAppStore.getState().startHoldToSpeak();
      await useAppStore.getState().releaseHoldToSpeak();
      // 首轮 503 后保留了 pendingVoiceClip
      expect(useAppStore.getState().pendingVoiceClip?.audioBase64).toBe('AAAA');

      const pendingSync2 = useAppStore.getState().setVoiceTopicId('gentle_refusal');
      const retryFromA = useAppStore.getState().retryPendingVoiceClip();

      // 切换到会话 B2
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'turn_audio',
      });
      releaseSyncA2();
      await pendingSync2;
      const retryResult = await retryFromA;

      expect(retryResult).toBe(false);
      expect(sessionBCommits).toHaveLength(0);
    } finally {
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('2. 中途结束语音练习（finishVoiceSession）：先 flushPending 再封口 PCM 并标记「（已中断）」，历史同时保留双方转写与原声', async () => {
    const sockets: FakeLiveWebSocket[] = [];
    const liveProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaV28MidFinishKey',
      awaitSetupComplete: true,
      webSocketFactory: () => {
        const ws = new FakeLiveWebSocket();
        sockets.push(ws);
        setTimeout(() => ws.emitOpen(), 0);
        return ws;
      },
    });

    const { runtime } = await createTestRuntime({
      resolveVoiceProvider: async () => ({
        provider: liveProvider,
        endpointId: 'ep-live-mid',
      }),
    });

    try {
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
      });
      const ws = sockets[0]!;
      const sessionId = useAppStore.getState().activeVoiceSessionId!;

      // 1) 用户发出 2 秒有效语音 + 用户转写
      useAppStore
        .getState()
        .sendVoiceAudioChunk(
          createSinePcm16Base64(2, PCM_INPUT_SAMPLE_RATE, 7000),
          'audio/pcm'
        );
      ws.emitServerJson({
        serverContent: {
          inputTranscription: { text: '你好晴语，我今天想练习自然聊天' },
        },
      });

      // 2) AI 正在流式回复中（收到音频帧 + 未 turnComplete 的流式文字）
      ws.emitServerJson({
        serverContent: {
          modelTurn: {
            parts: [
              {
                inlineData: {
                  mimeType: 'audio/pcm;rate=24000',
                  data: createSinePcm16Base64(1.2, PCM_OUTPUT_SAMPLE_RATE, 5000),
                },
              },
            ],
          },
          outputTranscription: { text: '没问题，我们先从一个轻松的日常话题' },
        },
      });
      await new Promise((r) => setTimeout(r, 10));

      // 3) 教练尚未说完（无 turnComplete），用户点击「结束复盘」
      const finished = await useAppStore.getState().finishVoiceSession({
        preferOfflineReview: true,
      });

      expect(finished).not.toBeNull();
      const persisted = await runtime.services.voice.getVoiceSession(sessionId);
      expect(persisted).not.toBeNull();

      const userTurns = persisted!.transcript.filter((t) => t.role === 'user');
      const assistantTurns = persisted!.transcript.filter(
        (t) => t.role === 'assistant'
      );

      expect(userTurns.length).toBeGreaterThanOrEqual(1);
      expect(userTurns[0]!.text).toContain('你好晴语');
      expect(userTurns[0]!.audioUri).toMatch(/^data:audio\/wav;base64,/);

      expect(assistantTurns.length).toBeGreaterThanOrEqual(1);
      expect(assistantTurns[0]!.text).toContain('没问题，我们先从一个轻松的日常话题');
      expect(assistantTurns[0]!.text.endsWith('（已中断）')).toBe(true);
      expect(assistantTurns[0]!.text).not.toContain('（已中断）（已中断）');
      expect(assistantTurns[0]!.audioUri).toMatch(/^data:audio\/wav;base64,/);
      expect(assistantTurns[0]!.audioDurationSec).toBeGreaterThanOrEqual(1);
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('3. 静音裁剪计算有效说话时长（5s 说话 + 10s 静音 -> 约 5s）+ 全程回放严格区分有/无原声的模型轮次', async () => {
    // 3A) 首尾静音裁剪算法验证
    const speech5s = createSinePcm16Base64(5, PCM_INPUT_SAMPLE_RATE, 6000);
    const silence10s = createSilencePcm16Base64(10, PCM_INPUT_SAMPLE_RATE);
    const trimmedTrail = trimLeadingTrailingSilencePcm16(
      [speech5s, silence10s],
      PCM_INPUT_SAMPLE_RATE
    );
    expect(trimmedTrail).not.toBeNull();
    expect(trimmedTrail!.wasTrimmed).toBe(true);
    expect(trimmedTrail!.originalDurationSec).toBeCloseTo(15, 1);
    expect(trimmedTrail!.effectiveDurationSec).toBeGreaterThanOrEqual(5);
    expect(trimmedTrail!.effectiveDurationSec).toBeLessThanOrEqual(5.5);

    // 前导静音裁剪验证
    const trimmedLead = trimLeadingTrailingSilencePcm16(
      [silence10s, speech5s],
      PCM_INPUT_SAMPLE_RATE
    );
    expect(trimmedLead!.wasTrimmed).toBe(true);
    expect(trimmedLead!.effectiveDurationSec).toBeLessThanOrEqual(5.5);

    // 全静音兜底不截断为空
    const allSilence = trimLeadingTrailingSilencePcm16(
      [createSilencePcm16Base64(3, PCM_INPUT_SAMPLE_RATE)],
      PCM_INPUT_SAMPLE_RATE
    );
    expect(allSilence).not.toBeNull();
    expect(allSilence!.wasTrimmed).toBe(false);
    expect(allSilence!.effectiveDurationSec).toBeCloseTo(3, 1);

    // 极短音频兜底不截断为空
    const tinyClip = trimLeadingTrailingSilencePcm16(
      [createSinePcm16Base64(0.2, PCM_INPUT_SAMPLE_RATE, 5000)],
      PCM_INPUT_SAMPLE_RATE
    );
    expect(tinyClip).not.toBeNull();
    expect(tinyClip!.wasTrimmed).toBe(false);

    // 3B) 全程连续回放严格区分真实模型原声与仅文字轮次（0 秒 audioDurationSec 也不误播）
    const playedUris: string[] = [];
    const spokenTexts: string[] = [];
    const recorderStub: VoiceClipRecorderController = {
      isRecording: false,
      startHoldRecording: async () => undefined,
      stopHoldRecording: async () => null,
      cancelHoldRecording: async () => undefined,
      playAudioUri: async (uri, opts) => {
        playedUris.push(uri);
        opts?.onEnded?.();
      },
      stopAudioPlayback: () => undefined,
      speakCoachText: (text, opts) => {
        spokenTexts.push(text);
        opts?.onEnded?.();
      },
      stopCoachSpeech: () => undefined,
      stopAll: async () => undefined,
    };

    await createTestRuntime();
    setVoiceClipRecorderOverride(recorderStub);
    try {
      await useAppStore.getState().togglePlayFullSessionReplay([
        {
          role: 'user',
          text: '我刚说完这句',
          audioUri: 'data:audio/wav;base64,USER1',
          audioDurationSec: 3,
        },
        {
          role: 'assistant',
          text: '这是带模型原声的回复',
          audioUri: 'data:audio/wav;base64,AI_REAL_1',
          audioDurationSec: 2,
        },
        {
          role: 'assistant',
          text: '这是仅文字的模型回复',
        },
        {
          role: 'assistant',
          text: '这是零时长假音频标记的文字回复',
          audioUri: 'data:audio/wav;base64,ZERO_DUR',
          audioDurationSec: 0,
        },
      ]);

      expect(playedUris).toEqual([
        'data:audio/wav;base64,USER1',
        'data:audio/wav;base64,AI_REAL_1',
      ]);
      expect(spokenTexts).toEqual([
        '这是仅文字的模型回复',
        '这是零时长假音频标记的文字回复',
      ]);
      expect(useAppStore.getState().isPlayingFullSession).toBe(false);
    } finally {
      setVoiceClipRecorderOverride(null);
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('4. 手动连续打断（interruptVoice）：助手音频严格绑定当前目标轮次，绝不把第 2 轮音频挂到第 1 轮', async () => {
    let capturedConfig: VoiceConnectConfig | null = null;
    let pendingTextInProvider = '';

    const mockLiveProvider: VoiceProvider = {
      transport: 'gemini_live',
      async connect(config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
        capturedConfig = config;
        return {
          transport: 'gemini_live',
          sendAudioChunk: () => undefined,
          sendToolResponse: () => undefined,
          interrupt: () => {
            if (pendingTextInProvider) {
              const txt = pendingTextInProvider;
              pendingTextInProvider = '';
              config.onTranscript('assistant', txt);
            }
          },
          close: async () => undefined,
        };
      },
    };

    await createTestRuntime({
      resolveVoiceProvider: async () => ({
        provider: mockLiveProvider,
        endpointId: 'ep-live-int',
      }),
    });

    try {
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
      });
      expect(capturedConfig).not.toBeNull();

      // 场景 A：第 1 轮只有文字无音频，用户打断；第 2 轮有音频+文字，用户再打断 -> 第 2 轮音频绝不能挂到第 1 轮！
      capturedConfig!.onTranscript('assistant', '第一轮纯文字回应');
      useAppStore.getState().interruptVoice();

      const turn2Pcm = createSinePcm16Base64(1.4, PCM_OUTPUT_SAMPLE_RATE, 4500);
      capturedConfig!.onAudioOut(turn2Pcm);
      pendingTextInProvider = '第二轮带原声被手动打断的回应';
      useAppStore.getState().interruptVoice();

      const transcript = useAppStore.getState().voiceTranscript;
      expect(transcript).toHaveLength(2);
      expect(transcript[0]!.text).toBe('第一轮纯文字回应');
      expect(transcript[0]!.audioUri).toBeUndefined();
      expect(transcript[1]!.text).toBe('第二轮带原声被手动打断的回应');
      expect(transcript[1]!.audioUri).toMatch(/^data:audio\/wav;base64,/);

      // 场景 B：紧接着第 3 轮与第 4 轮连续有声打断，各自绑定各自不同长度的原声，不混拼
      const turn3Pcm = createSinePcm16Base64(1.0, PCM_OUTPUT_SAMPLE_RATE, 4000);
      capturedConfig!.onAudioOut(turn3Pcm);
      pendingTextInProvider = '第三轮有声打断';
      useAppStore.getState().interruptVoice();

      const turn4Pcm = createSinePcm16Base64(3.0, PCM_OUTPUT_SAMPLE_RATE, 6000);
      capturedConfig!.onAudioOut(turn4Pcm);
      pendingTextInProvider = '第四轮有声打断';
      useAppStore.getState().interruptVoice();

      const finalTranscript = useAppStore.getState().voiceTranscript;
      expect(finalTranscript).toHaveLength(4);
      expect(finalTranscript[2]!.audioDurationSec).toBe(1);
      expect(finalTranscript[3]!.audioDurationSec).toBe(3);
      expect(finalTranscript[2]!.audioUri).not.toBe(finalTranscript[3]!.audioUri);
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('5. 握手建连期间切换主题或实时提示开关：建连完成后自动同步最新配置到底层 provider', async () => {
    let releaseConnect!: () => void;
    const connectGate = new Promise<void>((resolve) => {
      releaseConnect = resolve;
    });
    let markConnectEntered!: () => void;
    const connectEntered = new Promise<void>((resolve) => {
      markConnectEntered = resolve;
    });
    const updatedInstructions: string[] = [];

    const slowProvider: VoiceProvider = {
      transport: 'turn_audio',
      async connect(): Promise<VoiceSessionHandle> {
        markConnectEntered();
        await connectGate;
        return {
          transport: 'turn_audio',
          sendAudioChunk: () => undefined,
          sendToolResponse: () => undefined,
          updateContext: async (instruction) => {
            updatedInstructions.push(instruction);
          },
          interrupt: () => undefined,
          close: async () => undefined,
        };
      },
    };

    await createTestRuntime({
      resolveVoiceProvider: async () => ({
        provider: slowProvider,
        endpointId: 'ep-handshake-sync',
      }),
    });

    try {
      const startPromise = useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'turn_audio',
        topicId: 'icebreaker',
        enableLiveCoachingTips: true,
      });

      // 等待真正进入 provider.connect 握手阶段后，切换主题并关闭实时提示
      await connectEntered;
      expect(useAppStore.getState().voiceStatus).toBe('connecting');

      useAppStore.getState().setVoiceTopicId('dating_coffee');
      useAppStore.getState().setVoiceLiveCoachingEnabled(false);

      // 放行建连
      releaseConnect();
      await startPromise;

      expect(useAppStore.getState().activeVoiceSessionId).toBeTruthy();
      expect(updatedInstructions.length).toBeGreaterThanOrEqual(1);
      const latestInstruction = updatedInstructions.at(-1)!;
      expect(latestInstruction).toContain('ID=dating_coffee');
      expect(latestInstruction).not.toContain('边聊边指正');
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('6. 恢复备份彻底清理 careNotesByProfile 缓存 + startRoleplay 纪元守卫阻断孤儿会话写入', async () => {
    let releaseLlm!: () => void;
    const llmGate = new Promise<void>((resolve) => {
      releaseLlm = resolve;
    });

    const slowLlm: LLMProvider = {
      id: 'slow-llm',
      chat: async () => {
        await llmGate;
        return '延迟返回的对练开场白';
      },
      generateStructured: async () => {
        await llmGate;
        throw new Error('not used');
      },
      testConnection: async () => ({ ok: true, latencyMs: 1, message: 'OK' }),
    };

    const { runtime, repository } = await createTestRuntime({
      createLLMProvider: () => slowLlm,
    });

    try {
      // 准备一个激活端点以触发异步 LLM 调用（或离线也可测）
      await useAppStore.getState().saveEndpointAndKey({
        id: 'ep-roleplay-guard',
        providerId: 'openai-compatible',
        name: 'Test LLM',
        baseUrl: 'https://api.example.com/v1',
        model: 'test-model',
        requiresApiKey: true,
        apiKey: 'sk-test-guard-key',
      });

      // 1) 创建人际档案并添加 2 条笔记，加载到 careNotesByProfile 缓存
      const profile = await useAppStore.getState().createCareProfile({
        nickname: '林微',
        relationship: '挚友',
        likes: '热乌龙茶',
      });
      await useAppStore.getState().addCareNote({
        profileId: profile.id,
        noteType: 'detail',
        content: '旧笔记 1',
      });
      await useAppStore.getState().addCareNote({
        profileId: profile.id,
        noteType: 'detail',
        content: '旧笔记 2',
      });
      await useAppStore.getState().selectCareProfile(profile.id);
      expect(useAppStore.getState().careNotesByProfile[profile.id]).toHaveLength(
        2
      );

      // 构造一份同 ID 人物但 care_notes 为 0 条的合法备份快照
      const exported = await useAppStore.getState().exportBackup();
      const emptyNotesSnapshot: BackupSnapshot = {
        ...exported.snapshot,
        tables: {
          ...exported.snapshot.tables,
          care_notes: [],
          coach_sessions: [],
          coach_messages: [],
        },
      };

      // 2) 发起 startRoleplay（会在 resolve/LLM 期间挂起），同时恢复备份
      const epochBefore = useAppStore.getState().datasetEpoch;
      const roleplayPromise = useAppStore
        .getState()
        .startRoleplay('preset-wechat-icebreak', false);

      // 立刻执行备份恢复
      const importRes = await useAppStore
        .getState()
        .importBackup(emptyNotesSnapshot);
      expect(importRes.ok).toBe(true);

      releaseLlm();
      await roleplayPromise;

      // 断言：datasetEpoch 已递增，careNotesByProfile 已清空，同 ID 人物重新加载为 0 条
      expect(useAppStore.getState().datasetEpoch).toBeGreaterThan(epochBefore);
      expect(useAppStore.getState().careNotesByProfile).toEqual({});
      await useAppStore.getState().selectCareProfile(profile.id);
      expect(useAppStore.getState().careNotesByProfile[profile.id]).toEqual([]);

      // 断言：备份恢复期间在途的 startRoleplay 没有向新库写入任何孤儿会话行
      const persistedSessions = await repository.coachRepo.listSessions();
      expect(persistedSessions).toHaveLength(0);
      expect(useAppStore.getState().activeRoleplaySession).toBeNull();
      expect(runtime.services).toBeDefined();
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('7. 语音工具纪元守卫接线：握手期间恢复备份后，旧 Live 连接无法通过工具读取恢复后的新知识库', async () => {
    const sockets: FakeLiveWebSocket[] = [];
    const liveProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaV28EpochToolKey',
      awaitSetupComplete: true,
      webSocketFactory: () => {
        const ws = new FakeLiveWebSocket();
        // 暂不自动回复 setupComplete，模拟 setup 已发出但尚未完成交付页面的窗口
        ws.send = (data: string) => {
          ws.sentMessages.push(data);
        };
        sockets.push(ws);
        setTimeout(() => ws.emitOpen(), 0);
        return ws;
      },
    });

    const { repository } = await createTestRuntime({
      resolveVoiceProvider: async () => ({
        provider: liveProvider,
        endpointId: 'ep-live-epoch',
      }),
    });

    try {
      const exported = await useAppStore.getState().exportBackup();
      const restoredCard = makeKnowledgeCard({
        id: 'kb-restored-secret',
        title: '恢复后的全新笔记',
        summary: '恢复后机密摘要ALPHA99',
        rawSourceText: '恢复后机密原文ALPHA99',
      });
      const snapshotWithNewCard: BackupSnapshot = {
        ...exported.snapshot,
        tables: {
          ...exported.snapshot.tables,
          knowledge_items: [
            ...exported.snapshot.tables.knowledge_items,
            restoredCard,
          ],
        },
      };

      // 劫持 send 使 setupComplete 延迟，模拟 setup 已发出但在交付页面前恢复备份
      let holdSetupResolve!: () => void;
      const origConnect = liveProvider.connect.bind(liveProvider);
      liveProvider.connect = async (cfg) => {
        const handle = await origConnect(cfg);
        return handle;
      };

      const startPromise = useAppStore.getState().startVoiceSession({
        voiceMode: 'kb_rag',
        transport: 'gemini_live',
      });
      // 等 ws 创建后立刻恢复备份
      await new Promise((r) => setTimeout(r, 15));
      const importRes = await useAppStore
        .getState()
        .importBackup(snapshotWithNewCard);
      expect(importRes.ok).toBe(true);
      await startPromise;

      expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
      // 验证哪怕旧 socket 伪造 toolCall，也不会向旧 socket 发送 toolResponse
      const oldWs = sockets[0];
      if (oldWs) {
        const sentCountBefore = oldWs.sentMessages.length;
        oldWs.emitServerJson({
          toolCall: {
            functionCalls: [
              {
                id: 'call-stale-1',
                name: 'search_knowledge_base',
                args: { query: 'ALPHA99' },
              },
            ],
          },
        });
        await new Promise((r) => setTimeout(r, 20));
        expect(oldWs.sentMessages.length).toBe(sentCountBefore);
      }

      // 确认新库中确实存在恢复后的卡片（说明是守卫生效，而非查无此卡）
      const inDb = await repository.knowledgeRepo.getItem('kb-restored-secret');
      expect(inDb?.title).toBe('恢复后的全新笔记');
      void holdSetupResolve;
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('9. 认知排雷超长校验：返回中文逐字段错误且 submitThoughtRecord 返回 false（不清空草稿、不暴露英文 Zod 报错）', async () => {
    await createTestRuntime();
    try {
      const overLimitFact = '事'.repeat(THOUGHT_FIELD_MAX_LENGTH + 1);
      const validation = validateThoughtRecordInput({
        fact: overLimitFact,
        feeling: '焦虑',
        assumption: '他是不是生我气了',
        actionableStep: '先放下手机喝杯水',
      });
      expect(validation.ok).toBe(false);
      if (!validation.ok) {
        expect(validation.field).toBe('fact');
        expect(validation.message).toContain('客观事实');
        expect(validation.message).toContain('1000');
        expect(validation.message).toContain('1001');
        expect(validation.fieldErrors.fact).toContain('1001');
      }

      const savedFail = await useAppStore.getState().submitThoughtRecord({
        fact: overLimitFact,
        feeling: '焦虑',
        assumption: '他是不是生我气了',
        actionableStep: '先放下手机喝杯水',
      });
      expect(savedFail).toBe(false);
      expect(useAppStore.getState().recentThoughts).toHaveLength(0);
      const toastMsg = useAppStore.getState().toast?.message ?? '';
      expect(toastMsg).toContain('客观事实');
      expect(toastMsg).toContain('1001');
      expect(toastMsg).not.toMatch(/ZodError|String must contain|too_big/i);

      // 合法 4 项保存成功，返回 true 并写入记录与 +5 认知 XP
      const savedOk = await useAppStore.getState().submitThoughtRecord({
        fact: '消息发出两小时未回复',
        feeling: '有点紧张',
        assumption: '担心说错话了',
        actionableStep: '先专注做完手头的事',
      });
      expect(savedOk).toBe(true);
      expect(useAppStore.getState().recentThoughts).toHaveLength(1);
      expect(useAppStore.getState().xpTotals.cognition).toBe(5);
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('混合通话不把键盘前后的麦克风采样塞进文字回显，后续语音仍能独立回放', async () => {
    const socket = new FakeLiveWebSocket();
    const provider = new GeminiLiveVoiceProvider({
      apiKey: 'local-test-only',
      awaitSetupComplete: true,
      webSocketFactory: () => { setTimeout(() => socket.emitOpen(), 0); return socket; },
    });
    const { runtime } = await createTestRuntime({
      resolveVoiceProvider: async () => ({ provider, endpointId: 'ep-input-source' }),
    });
    try {
      const store = useAppStore.getState;
      await store().startVoiceSession({ voiceMode: 'free_talk', transport: 'gemini_live' });
      const frame = (s: number) => createSinePcm16Base64(s, PCM_INPUT_SAMPLE_RATE, 6500);
      store().sendVoiceAudioChunk(frame(3));
      await store().sendVoiceText('我是打字的');
      expect(store().voiceTranscript.at(-1)).toMatchObject({ text: '我是打字的', inputSource: 'typed' });
      expect(store().voiceTranscript.at(-1)?.audioUri).toBeUndefined();
      store().sendVoiceAudioChunk(frame(2));
      socket.emitServerJson({ serverContent: {
        modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: frame(0.4) } }] },
      } });
      socket.emitServerJson({ serverContent: { outputTranscription: { text: '收到了' }, turnComplete: true } });
      await new Promise(resolve => setTimeout(resolve, 15));
      store().sendVoiceAudioChunk(frame(1));
      socket.emitServerJson({ serverContent: { inputTranscription: { text: '这句才是语音' }, turnComplete: true } });
      await new Promise(resolve => setTimeout(resolve, 15));
      const users = store().voiceTranscript.filter(item => item.role === 'user');
      expect(users).toHaveLength(2);
      expect(users[0]?.audioUri).toBeUndefined();
      expect(users[1]?.audioDurationSec).toBe(1);
      expect(users[1]?.audioUri).toMatch(/^data:audio\/wav/);
      const id = store().activeVoiceSessionId!;
      const result = await store().finishVoiceSession({ preferOfflineReview: true });
      expect(result?.session.id).toBe(id);
      const persisted = await runtime.services.voice.getVoiceSession(id);
      const saved = persisted?.transcript.filter(item => item.role === 'user');
      expect(saved).toHaveLength(2);
      expect(saved?.[0]).toMatchObject({ text: '我是打字的', inputSource: 'typed' });
      expect(saved?.[0]?.audioUri).toBeUndefined();
      expect(saved?.[1]?.audioDurationSec).toBe(1);
      await store().openHistoryVoiceSession(id);
      expect(store().viewingHistoryVoiceSession?.transcript.filter(t => t.role === 'user')).toEqual(saved);
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });

  it('10. 端到端语音静音裁剪语速校验：5 秒说话 + 10 秒静音在 Store 侧裁剪为 5 秒并算出正常语速', async () => {
    const sockets: FakeLiveWebSocket[] = [];
    const liveProvider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaV28SilenceTrimKey',
      awaitSetupComplete: true,
      webSocketFactory: () => {
        const ws = new FakeLiveWebSocket();
        sockets.push(ws);
        setTimeout(() => ws.emitOpen(), 0);
        return ws;
      },
    });

    await createTestRuntime({
      resolveVoiceProvider: async () => ({
        provider: liveProvider,
        endpointId: 'ep-live-trim',
      }),
    });

    try {
      await useAppStore.getState().startVoiceSession({
        voiceMode: 'free_talk',
        transport: 'gemini_live',
      });
      const ws = sockets[0]!;

      // 发送 5 秒有效语音 + 10 秒尾部静音（共 15 秒原始 PCM）
      useAppStore
        .getState()
        .sendVoiceAudioChunk(
          createSinePcm16Base64(5, PCM_INPUT_SAMPLE_RATE, 6500),
          'audio/pcm'
        );
      useAppStore
        .getState()
        .sendVoiceAudioChunk(
          createSilencePcm16Base64(10, PCM_INPUT_SAMPLE_RATE),
          'audio/pcm'
        );

      // 15 个汉字：按 5 秒应为 ~180 字/分；若未裁剪按 15 秒则会被错误拉低到 60 字/分
      ws.emitServerJson({
        serverContent: {
          inputTranscription: { text: '今天天气真好我们一起去喝杯咖啡' },
          turnComplete: true,
        },
      });
      await new Promise((r) => setTimeout(r, 15));

      const userEntry = useAppStore
        .getState()
        .voiceTranscript.find((e) => e.role === 'user');
      expect(userEntry).toBeDefined();
      expect(userEntry!.audioDurationSec).toBe(5);
      const prosody = useAppStore.getState().voiceProsody;
      expect(prosody).not.toBeNull();
      expect(prosody!.wordsPerMin).toBeGreaterThanOrEqual(160);
      expect(prosody!.wordsPerMin).toBeLessThanOrEqual(210);
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });
});
