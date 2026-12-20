import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
  type AppRuntime,
} from '../../src/bootstrap';
import { DEFAULT_VOICE_SAMPLE_TEXT } from '../../src/domain/speechFormatting';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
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
import type { AudioBridge } from '../../src/infrastructure/voice/webAudioBridge';
import type { VoiceProviderResolver } from '../../src/application';
import type {
  VoiceConnectConfig,
  VoiceProvider,
  VoiceSessionHandle,
} from '../../src/ports/voiceProvider';
import * as ttsEngine from '../../src/platform/ttsEngine';
import {
  getRuntimeSpeechPreferences,
  type WebTtsSynthesisLike,
  type WebTtsUtteranceLike,
} from '../../src/platform/ttsEngine';
import { voiceClipRecorder } from '../../src/platform/voiceClipRecorder';
import {
  resetAppStoreForTests,
  setAppPreferencesStorageForTests,
  useAppStore,
} from '../../src/state/useAppStore';

const FIXED_NOW = '2026-12-19T10:00:00.000Z';

function createFixedClock(iso = FIXED_NOW): () => Date {
  return () => new Date(iso);
}

interface MockAudioBridgeBundle {
  bridge: AudioBridge;
  playAudioChunkSpy: ReturnType<typeof vi.fn>;
  interruptPlaybackSpy: ReturnType<typeof vi.fn>;
  setMutedSpy: ReturnType<typeof vi.fn>;
  startCaptureSpy: ReturnType<typeof vi.fn>;
  stopCaptureSpy: ReturnType<typeof vi.fn>;
  closeSpy: ReturnType<typeof vi.fn>;
}

function createMockAudioBridge(): MockAudioBridgeBundle {
  const playAudioChunkSpy = vi.fn();
  const interruptPlaybackSpy = vi.fn();
  const setMutedSpy = vi.fn();
  const startCaptureSpy = vi.fn(async () => ({
    captureId: 1,
    stop: async () => undefined,
  }));
  const stopCaptureSpy = vi.fn(async () => null);
  const closeSpy = vi.fn(async () => undefined);

  const bridge: AudioBridge = {
    startCapture: startCaptureSpy,
    stopCapture: stopCaptureSpy,
    setMuted: setMutedSpy,
    playAudioChunk: playAudioChunkSpy,
    interruptPlayback: interruptPlaybackSpy,
    close: closeSpy,
  };

  return {
    bridge,
    playAudioChunkSpy,
    interruptPlaybackSpy,
    setMutedSpy,
    startCaptureSpy,
    stopCaptureSpy,
    closeSpy,
  };
}

interface MockVoiceHandleBundle {
  handle: VoiceSessionHandle;
  config: VoiceConnectConfig;
  sendTextTurnSpy: ReturnType<typeof vi.fn>;
  closeSpy: ReturnType<typeof vi.fn>;
  interruptSpy: ReturnType<typeof vi.fn>;
  emitAudioOut: (pcm24Base64: string) => void;
  emitTranscript: (role: 'user' | 'assistant', text: string) => void;
  emitTurnComplete: () => void;
}

function createOnlineVoiceProviderHarness(): {
  resolveVoiceProvider: VoiceProviderResolver;
  handles: MockVoiceHandleBundle[];
} {
  const handles: MockVoiceHandleBundle[] = [];

  const resolveVoiceProvider: VoiceProviderResolver = async () => {
    const provider: VoiceProvider = {
      transport: 'gemini_live',
      async connect(config: VoiceConnectConfig): Promise<VoiceSessionHandle> {
        const sendTextTurnSpy = vi.fn(async (text: string) => {
          config.onTranscript('user', text);
          config.onTranscript('assistant', `收到：${text}`);
          config.onTurnComplete?.();
        });
        const interruptSpy = vi.fn();
        const closeSpy = vi.fn(async () => undefined);

        const handle: VoiceSessionHandle = {
          transport: 'gemini_live',
          sendAudioChunk: vi.fn(),
          sendToolResponse: vi.fn(),
          sendTextTurn: sendTextTurnSpy,
          commitUtterance: vi.fn(async () => undefined),
          interrupt: interruptSpy,
          close: closeSpy,
        };

        handles.push({
          handle,
          config,
          sendTextTurnSpy,
          closeSpy,
          interruptSpy,
          emitAudioOut: (pcm24Base64: string) => config.onAudioOut(pcm24Base64),
          emitTranscript: (role, text) => config.onTranscript(role, text),
          emitTurnComplete: () => config.onTurnComplete?.(),
        });

        return handle;
      },
    };

    return {
      provider,
      transport: 'gemini_live',
      endpointId: 'ep-gemini-v54',
    };
  };

  return { resolveVoiceProvider, handles };
}

interface TestEnv {
  runtime: AppRuntime;
  repository: SqliteRepository;
  storage: KeyValueStorage;
  endpointStore: LocalEndpointConfigStore;
  secretStore: MemorySecretStore;
  audioBridgeBundle: MockAudioBridgeBundle;
  voiceHarness: ReturnType<typeof createOnlineVoiceProviderHarness>;
}

async function setupEnv(options?: {
  seedVoicePrefs?: Partial<
    Parameters<LocalEndpointConfigStore['saveVoicePreferences']>[0]
  >;
}): Promise<TestEnv> {
  const db = new DatabaseSync(':memory:');
  const repository = new SqliteRepository(createNodeSqliteDriver(db));
  await repository.initialize();

  const storage = createMemoryKeyValueStorage();
  const prefsStorage = createMemoryKeyValueStorage();
  const endpointStore = new LocalEndpointConfigStore({ storage });
  const secretStore = new MemorySecretStore();

  await endpointStore.saveEndpoint({
    id: 'ep-gemini-v54',
    name: 'Gemini Live 测试端点',
    providerId: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    wsBaseUrl:
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
    model: 'gemini-live-2.5-flash',
    requiresApiKey: true,
    isActive: true,
    updatedAt: FIXED_NOW,
  });
  await secretStore.setApiKey('ep-gemini-v54', 'test-voice-key-v54');
  await endpointStore.saveVoicePreferences({
    channel: 'gemini_live',
    voiceEndpointId: 'ep-gemini-v54',
    allowUserNoteInVoiceTools: false,
    ...(options?.seedVoicePrefs ?? {}),
  });

  const audioBridgeBundle = createMockAudioBridge();
  const voiceHarness = createOnlineVoiceProviderHarness();

  const runtime = createAppRuntime({
    repository,
    endpointConfigStore: endpointStore,
    secretStore,
    defaultBookSource: null,
    resolveVoiceProvider: voiceHarness.resolveVoiceProvider,
    offlineCoach: new LocalOfflineCoach(),
    audioBridge: audioBridgeBundle.bridge,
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
    endpointStore,
    secretStore,
    audioBridgeBundle,
    voiceHarness,
  };
}

interface MockWebSpeechEnv {
  utterances: Array<WebTtsUtteranceLike & { text: string }>;
  cancelSpy: ReturnType<typeof vi.fn>;
  speakSpy: ReturnType<typeof vi.fn>;
  restore: () => void;
}

function installMockWebSpeech(): MockWebSpeechEnv {
  const g = globalThis as Record<string, unknown>;
  const hadSynth = 'speechSynthesis' in g;
  const prevSynth = g.speechSynthesis;
  const hadUtterance = 'SpeechSynthesisUtterance' in g;
  const prevUtterance = g.SpeechSynthesisUtterance;

  const utterances: Array<WebTtsUtteranceLike & { text: string }> = [];
  const cancelSpy = vi.fn();
  const speakSpy = vi.fn((utterance: WebTtsUtteranceLike) => {
    utterances.push(utterance as WebTtsUtteranceLike & { text: string });
  });

  const synth: WebTtsSynthesisLike = {
    cancel: cancelSpy,
    speak: speakSpy,
    getVoices: () => [
      {
        name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
        lang: 'zh-CN',
        voiceURI: 'Microsoft Xiaoxiao Online (Natural)',
      },
      {
        name: 'Microsoft Yunxi Online (Natural) - Chinese (Mainland)',
        lang: 'zh-CN',
        voiceURI: 'Microsoft Yunxi Online (Natural)',
      },
    ],
  };

  class MockUtterance implements WebTtsUtteranceLike {
    text: string;
    lang = 'zh-CN';
    rate = 1.0;
    pitch = 1.0;
    voice: unknown = undefined;
    onend: (() => void) | null = null;
    onerror: ((event?: unknown) => void) | null = null;

    constructor(text: string) {
      this.text = text;
    }
  }

  g.speechSynthesis = synth;
  g.SpeechSynthesisUtterance = MockUtterance;

  return {
    utterances,
    cancelSpy,
    speakSpy,
    restore: () => {
      if (hadSynth) {
        g.speechSynthesis = prevSynth;
      } else {
        delete g.speechSynthesis;
      }
      if (hadUtterance) {
        g.SpeechSynthesisUtterance = prevUtterance;
      } else {
        delete g.SpeechSynthesisUtterance;
      }
    },
  };
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
  vi.restoreAllMocks();
  resetAppStoreForTests();
  setAppPreferencesStorageForTests(null);
  resetAppRuntimeForTests();
});

describe('v5.4.0 Store 语音偏好同步、一键静音、零延迟打断与试听（Wave 2B）', () => {
  it('1. bootstrap 与 saveVoicePreferences 读写合并 5 个新字段、同步运行时偏好，且绝不断开活跃在线语音会话', async () => {
    const env = await setupEnv({
      seedVoicePrefs: {
        geminiVoiceName: 'Kore',
        autoMatchRoleVoice: false,
        localTtsVoiceId: 'Microsoft Xiaoxiao Online (Natural)',
        ttsRate: 1.15,
        autoSpeakReplies: true,
      },
    });

    await useAppStore.getState().bootstrap('2026-12-19');

    // bootstrap 必须将持久化偏好同步到运行时 ttsEngine
    expect(getRuntimeSpeechPreferences()).toEqual({
      localTtsVoiceId: 'Microsoft Xiaoxiao Online (Natural)',
      ttsRate: 1.15,
      autoSpeakReplies: true,
    });
    expect(useAppStore.getState().voicePreferences).toMatchObject({
      channel: 'gemini_live',
      voiceEndpointId: 'ep-gemini-v54',
      geminiVoiceName: 'Kore',
      autoMatchRoleVoice: false,
      localTtsVoiceId: 'Microsoft Xiaoxiao Online (Natural)',
      ttsRate: 1.15,
      autoSpeakReplies: true,
    });

    // 启动活跃在线语音会话
    useAppStore.getState().setVoiceScreenFocused(true);
    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'gemini_live',
    });

    const activeSessionId = useAppStore.getState().activeVoiceSessionId;
    expect(activeSessionId).not.toBeNull();
    expect(env.voiceHarness.handles).toHaveLength(1);
    const activeBundle = env.voiceHarness.handles[0]!;

    // 仅修改 5 个新字段（音色、角色自动匹配、本机音色、语速、静音）不应断开在线会话
    const saved1 = await useAppStore.getState().saveVoicePreferences({
      geminiVoiceName: 'Charon',
      autoMatchRoleVoice: true,
      localTtsVoiceId: 'Microsoft Yunxi Online (Natural)',
      ttsRate: 1.3,
    });

    expect(saved1).toMatchObject({
      channel: 'gemini_live',
      voiceEndpointId: 'ep-gemini-v54',
      allowUserNoteInVoiceTools: false,
      geminiVoiceName: 'Charon',
      autoMatchRoleVoice: true,
      localTtsVoiceId: 'Microsoft Yunxi Online (Natural)',
      ttsRate: 1.3,
      autoSpeakReplies: true,
    });
    expect(useAppStore.getState().activeVoiceSessionId).toBe(activeSessionId);
    expect(activeBundle.closeSpy).not.toHaveBeenCalled();
    expect(useAppStore.getState().toast?.message).not.toBe('语音通道偏好已保存');
    expect(getRuntimeSpeechPreferences()).toEqual({
      localTtsVoiceId: 'Microsoft Yunxi Online (Natural)',
      ttsRate: 1.3,
      autoSpeakReplies: true,
    });

    // 再次单独关闭 autoSpeakReplies：立刻打断播放但仍不断开活跃会话，且已设的 4 个字段保持不丢
    const stopCleanSpy = vi.spyOn(ttsEngine, 'stopCleanSpeech');
    const stopCoachSpy = vi.spyOn(voiceClipRecorder, 'stopCoachSpeech');

    const saved2 = await useAppStore.getState().saveVoicePreferences({
      autoSpeakReplies: false,
    });
    expect(saved2).toMatchObject({
      geminiVoiceName: 'Charon',
      autoMatchRoleVoice: true,
      localTtsVoiceId: 'Microsoft Yunxi Online (Natural)',
      ttsRate: 1.3,
      autoSpeakReplies: false,
    });
    expect(useAppStore.getState().activeVoiceSessionId).toBe(activeSessionId);
    expect(activeBundle.closeSpy).not.toHaveBeenCalled();
    expect(stopCleanSpy).toHaveBeenCalled();
    expect(stopCoachSpy).toHaveBeenCalled();
    expect(env.audioBridgeBundle.interruptPlaybackSpy).toHaveBeenCalled();
    expect(getRuntimeSpeechPreferences().autoSpeakReplies).toBe(false);

    // 修改 channel 时仍按安全红线断开活跃在线会话并弹出通道提示/断线提示
    await useAppStore.getState().saveVoicePreferences({
      channel: 'device_speech',
    });
    expect(useAppStore.getState().activeVoiceSessionId).toBeNull();
    expect(activeBundle.closeSpy).toHaveBeenCalledTimes(1);
  });

  it('2. toggleVoiceAutoSpeak 独立于 voiceMuted：静音态下 onAudioOut 跳过扬声器播放但保持会话活跃与录音转写，再次点击恢复播报', async () => {
    const env = await setupEnv();
    await useAppStore.getState().bootstrap('2026-12-19');
    useAppStore.getState().setVoiceScreenFocused(true);

    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'gemini_live',
    });

    const activeSessionId = useAppStore.getState().activeVoiceSessionId;
    expect(activeSessionId).not.toBeNull();
    const activeBundle = env.voiceHarness.handles[0]!;
    expect(useAppStore.getState().voiceMuted).toBe(false);
    expect(useAppStore.getState().voicePreferences.autoSpeakReplies).toBe(true);

    // 未静音时收到 onAudioOut 正常送入 audioBridge.playAudioChunk
    activeBundle.emitAudioOut('AAAA');
    expect(env.audioBridgeBundle.playAudioChunkSpy).toHaveBeenCalledTimes(1);
    expect(env.audioBridgeBundle.playAudioChunkSpy).toHaveBeenLastCalledWith(
      'AAAA'
    );

    // 切换为全局静音态：立刻打断播放、会话保持活跃、voiceMuted 不被改动
    const stopCleanSpy = vi.spyOn(ttsEngine, 'stopCleanSpeech');
    const mutedResult = await useAppStore.getState().toggleVoiceAutoSpeak();
    expect(mutedResult).toBe(false);
    expect(useAppStore.getState().voicePreferences.autoSpeakReplies).toBe(false);
    expect(useAppStore.getState().voiceMuted).toBe(false);
    expect(useAppStore.getState().activeVoiceSessionId).toBe(activeSessionId);
    expect(activeBundle.closeSpy).not.toHaveBeenCalled();
    expect(stopCleanSpy).toHaveBeenCalled();
    expect(env.audioBridgeBundle.interruptPlaybackSpy).toHaveBeenCalled();
    expect(getRuntimeSpeechPreferences().autoSpeakReplies).toBe(false);
    expect(useAppStore.getState().toast?.message).toBe(
      '已开启静音模式（仅看字幕，可单句点播朗读）'
    );

    // 静音态下 onAudioOut 必须跳过 audioBridge.playAudioChunk，但保留转写
    env.audioBridgeBundle.playAudioChunkSpy.mockClear();
    activeBundle.emitAudioOut('BBBB');
    activeBundle.emitTranscript('assistant', '这是一段静音态下仍可看到的回复字幕');
    activeBundle.emitTurnComplete();

    expect(env.audioBridgeBundle.playAudioChunkSpy).not.toHaveBeenCalled();
    expect(useAppStore.getState().activeVoiceSessionId).toBe(activeSessionId);
    expect(
      useAppStore
        .getState()
        .voiceTranscript.some((item) =>
          item.text.includes('这是一段静音态下仍可看到的回复字幕')
        )
    ).toBe(true);

    // 再次点击 toggleVoiceAutoSpeak 恢复自动播报
    const restoredResult = await useAppStore.getState().toggleVoiceAutoSpeak();
    expect(restoredResult).toBe(true);
    expect(useAppStore.getState().voicePreferences.autoSpeakReplies).toBe(true);
    expect(getRuntimeSpeechPreferences().autoSpeakReplies).toBe(true);
    expect(useAppStore.getState().toast?.message).toBe('已恢复自动语音播报');

    activeBundle.emitAudioOut('CCCC');
    expect(env.audioBridgeBundle.playAudioChunkSpy).toHaveBeenCalledTimes(1);
    expect(env.audioBridgeBundle.playAudioChunkSpy).toHaveBeenLastCalledWith(
      'CCCC'
    );
  });

  it('3. 静音态下手动点击消息气泡「朗读」（toggleSpeakCoachReply）仍按用户 ttsRate 与 localTtsVoiceId 发声（respectAutoSpeak: false）', async () => {
    await setupEnv({
      seedVoicePrefs: {
        localTtsVoiceId: 'Microsoft Yunxi Online (Natural)',
        ttsRate: 1.25,
        autoSpeakReplies: false,
      },
    });
    await useAppStore.getState().bootstrap('2026-12-19');

    const speakSpy = vi
      .spyOn(voiceClipRecorder, 'speakCoachText')
      .mockImplementation((_text, options) => {
        options?.onEnded?.();
      });

    useAppStore
      .getState()
      .toggleSpeakCoachReply('bubble-1', '请把这句话按设定语速和音色单独读出来。');

    expect(speakSpy).toHaveBeenCalledTimes(1);
    const [spokenText, spokenOptions] = speakSpy.mock.calls[0]!;
    expect(spokenText).toBe('请把这句话按设定语速和音色单独读出来。');
    expect(spokenOptions).toMatchObject({
      language: 'zh-CN',
      rate: 1.25,
      voiceId: 'Microsoft Yunxi Online (Natural)',
      respectAutoSpeak: false,
    });
  });

  it('4. 说话即零延迟打断：startHoldToSpeak 与 sendVoiceText 开头立刻调用 stopCleanSpeech、stopCoachSpeech 与 audioBridge.interruptPlayback', async () => {
    const env = await setupEnv();
    await useAppStore.getState().bootstrap('2026-12-19');
    useAppStore.getState().setVoiceScreenFocused(true);

    await useAppStore.getState().startVoiceSession({
      voiceMode: 'free_talk',
      transport: 'gemini_live',
    });

    const stopCleanSpy = vi.spyOn(ttsEngine, 'stopCleanSpeech');
    const stopCoachSpy = vi.spyOn(voiceClipRecorder, 'stopCoachSpeech');
    env.audioBridgeBundle.interruptPlaybackSpy.mockClear();

    // (a) startHoldToSpeak 立刻打断
    await useAppStore.getState().startHoldToSpeak();
    expect(stopCleanSpy).toHaveBeenCalled();
    expect(stopCoachSpy).toHaveBeenCalled();
    expect(env.audioBridgeBundle.interruptPlaybackSpy).toHaveBeenCalled();

    // (b) sendVoiceText 开头立刻打断
    stopCleanSpy.mockClear();
    stopCoachSpy.mockClear();
    env.audioBridgeBundle.interruptPlaybackSpy.mockClear();

    const reply = await useAppStore
      .getState()
      .sendVoiceText('帮我顺一下开场白');
    expect(reply).not.toBeNull();
    expect(stopCleanSpy).toHaveBeenCalled();
    expect(stopCoachSpy).toHaveBeenCalled();
    expect(env.audioBridgeBundle.interruptPlaybackSpy).toHaveBeenCalled();
  });

  it('5. previewVoicePreferenceSample 启停、自定义参数覆盖、结束/异常自动复位与 stopVoiceTonePreview', async () => {
    await setupEnv({
      seedVoicePrefs: {
        localTtsVoiceId: 'Microsoft Yunxi Online (Natural)',
        ttsRate: 1.15,
        autoSpeakReplies: false, // 即便处于静音态，试听一句也必须发声
      },
    });
    await useAppStore.getState().bootstrap('2026-12-19');

    const speechMock = installMockWebSpeech();
    cleanups.push(speechMock.restore);

    expect(useAppStore.getState().isPreviewingVoiceTone).toBe(false);

    // 首次点击试听：置 true，按当前偏好音色与语速朗读默认示范句
    useAppStore.getState().previewVoicePreferenceSample();
    expect(useAppStore.getState().isPreviewingVoiceTone).toBe(true);
    expect(speechMock.speakSpy).toHaveBeenCalledTimes(1);
    const firstUtterance = speechMock.utterances[0]!;
    expect(firstUtterance.rate).toBe(1.15);
    expect((firstUtterance.voice as { voiceURI?: string })?.voiceURI).toBe(
      'Microsoft Yunxi Online (Natural)'
    );
    expect(DEFAULT_VOICE_SAMPLE_TEXT).toContain(firstUtterance.text);

    // 正在试听且未传强切参数时再次点击 -> 立刻停止并置回 false
    useAppStore.getState().previewVoicePreferenceSample();
    expect(useAppStore.getState().isPreviewingVoiceTone).toBe(false);
    expect(speechMock.cancelSpy).toHaveBeenCalled();

    // 传入强切参数重新试听，直到所有分片 onend 完成自动置回 false
    speechMock.utterances.length = 0;
    useAppStore.getState().previewVoicePreferenceSample({
      voiceId: 'Microsoft Xiaoxiao Online (Natural)',
      rate: 0.85,
      text: '试听自定义语速与音色。',
    });
    expect(useAppStore.getState().isPreviewingVoiceTone).toBe(true);
    expect(speechMock.utterances).toHaveLength(1);
    expect(speechMock.utterances[0]!.rate).toBe(0.85);
    expect(
      (speechMock.utterances[0]!.voice as { voiceURI?: string })?.voiceURI
    ).toBe('Microsoft Xiaoxiao Online (Natural)');

    speechMock.utterances[0]!.onend?.();
    expect(useAppStore.getState().isPreviewingVoiceTone).toBe(false);

    // 再次开启试听并调用 stopVoiceTonePreview（模拟设置页卸载）
    useAppStore.getState().previewVoicePreferenceSample({
      text: '页面卸载前试听文本。',
    });
    expect(useAppStore.getState().isPreviewingVoiceTone).toBe(true);
    useAppStore.getState().stopVoiceTonePreview();
    expect(useAppStore.getState().isPreviewingVoiceTone).toBe(false);
  });
});
