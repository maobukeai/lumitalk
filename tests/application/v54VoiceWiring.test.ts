import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSettingsUseCases } from '../../src/application/settingsUseCases';
import {
  createVoiceUseCases,
  type VoiceProviderResolutionInput,
} from '../../src/application/voiceUseCases';
import { createDefaultVoiceProviderResolver } from '../../src/bootstrap';
import { isComicBook, serializeComicChapterManifest } from '../../src/components/reader/comicManifest';
import { GOOGLE_CHAT_MODEL } from '../../src/content/googleModels';
import { DEFAULT_FEATURED_LIVE_VOICE } from '../../src/content/voicePalette';
import type { EndpointConfig, KnowledgeItem } from '../../src/domain/types';
import {
  buildVoiceSystemInstruction,
  MAX_DOC_QUIZ_INSTRUCTION_LENGTH,
} from '../../src/domain/voiceSessionEngine';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import { DeviceSpeechVoiceProvider } from '../../src/infrastructure/voice/deviceSpeechVoiceProvider';
import { GeminiLiveVoiceProvider } from '../../src/infrastructure/voice/geminiLiveVoiceProvider';
import { TurnAudioVoiceProvider } from '../../src/infrastructure/voice/turnAudioVoiceProvider';
import {
  setRuntimeSpeechPreferences,
  stopCleanSpeech,
} from '../../src/platform/ttsEngine';

function makeGeminiLiveEndpoint(): EndpointConfig {
  return {
    id: 'ep-voice-gemini-v54',
    providerId: 'google-gemini',
    name: 'Gemini Live v5.4',
    baseUrl: 'https://generativelanguage.googleapis.com',
    wsBaseUrl:
      'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
    model: 'models/gemini-2.5-flash-native-audio-latest',
    requiresApiKey: true,
    isActive: true,
    capabilities: ['text', 'gemini_live', 'turn_audio'],
    updatedAt: '2026-12-19T08:00:00.000Z',
  };
}

function makeCard(
  overrides: Partial<KnowledgeItem> & { id: string; title: string }
): KnowledgeItem {
  return {
    id: overrides.id,
    title: overrides.title,
    dimension: overrides.dimension ?? 'empathy',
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

interface MockUtteranceRecord {
  text: string;
  lang: string;
  rate: number;
  pitch: number;
  voice?: unknown;
  onend: (() => void) | null;
  onerror: ((event?: unknown) => void) | null;
}

function installMockWebSpeechSynthesis() {
  const g = globalThis as unknown as Record<string, unknown>;
  const prevSynth = g.speechSynthesis;
  const prevUtterance = g.SpeechSynthesisUtterance;
  const spokenUtterances: MockUtteranceRecord[] = [];
  const cancelSpy = vi.fn();
  const speakSpy = vi.fn((utterance: MockUtteranceRecord) => {
    spokenUtterances.push(utterance);
    // 立即模拟该句播报完成，驱动按句流式队列念完后续分句
    utterance.onend?.();
  });

  class FakeSpeechSynthesisUtterance implements MockUtteranceRecord {
    text: string;
    lang = 'zh-CN';
    rate = 1.0;
    pitch = 1.0;
    voice?: unknown;
    onend: (() => void) | null = null;
    onerror: ((event?: unknown) => void) | null = null;

    constructor(text: string) {
      this.text = text;
    }
  }

  g.speechSynthesis = {
    cancel: cancelSpy,
    speak: speakSpy,
    getVoices: () => [
      {
        name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
        lang: 'zh-CN',
        voiceURI: 'Microsoft Xiaoxiao Online (Natural)',
      },
    ],
  };
  g.SpeechSynthesisUtterance = FakeSpeechSynthesisUtterance;

  const restore = () => {
    stopCleanSpeech();
    if (prevSynth === undefined) {
      delete g.speechSynthesis;
    } else {
      g.speechSynthesis = prevSynth;
    }
    if (prevUtterance === undefined) {
      delete g.SpeechSynthesisUtterance;
    } else {
      g.SpeechSynthesisUtterance = prevUtterance;
    }
  };

  return {
    spokenUtterances,
    speakSpy,
    cancelSpy,
    restore,
  };
}

function extractGeminiVoiceName(provider: GeminiLiveVoiceProvider): string {
  return (provider as unknown as { voiceName: string }).voiceName;
}

describe('v5.4.0 Wave 2A: 语音通道接线（声线自动映射 + 清洗流式 TTS + 自然发声指令）', () => {
  afterEach(() => {
    stopCleanSpeech();
    setRuntimeSpeechPreferences({
      localTtsVoiceId: null,
      ttsRate: 1.0,
      autoSpeakReplies: true,
    });
  });

  describe('1. createDefaultVoiceProviderResolver：Gemini Live 音色偏好与角色声线映射', () => {
    async function setupResolver(prefs: {
      geminiVoiceName?: 'Aoede' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir';
      geminiLiveVoiceId?: string | null;
      autoMatchRoleVoice?: boolean;
    }) {
      const endpointConfigStore = new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      });
      const secretStore = new MemorySecretStore();
      const endpoint = makeGeminiLiveEndpoint();
      await endpointConfigStore.saveEndpoint(endpoint);
      await endpointConfigStore.saveVoicePreferences({
        channel: 'gemini_live',
        voiceEndpointId: endpoint.id,
        allowUserNoteInVoiceTools: false,
        ...prefs,
      });
      await secretStore.setApiKey(endpoint.id, 'AIza-test-v54-live-key');

      const resolver = createDefaultVoiceProviderResolver({
        platform: 'web',
        endpointConfigStore,
        secretStore,
        offlineCoach: new LocalOfflineCoach(),
        audioBridge: null,
      });

      return { resolver, endpoint };
    }

    it('autoMatchRoleVoice=false + geminiVoiceName="Kore" 时严格锁定 Kore，不受情景角色覆盖', async () => {
      const { resolver, endpoint } = await setupResolver({
        autoMatchRoleVoice: false,
        geminiVoiceName: 'Kore',
      });

      const res = await resolver({
        requestedTransport: 'gemini_live',
        activeEndpoint: endpoint,
        apiKey: 'AIza-test-v54-live-key',
        scenarioRole: '死咬低价不松口的采购方',
        dimension: 'expression',
      });

      expect(res.provider).toBeInstanceOf(GeminiLiveVoiceProvider);
      expect(extractGeminiVoiceName(res.provider as GeminiLiveVoiceProvider)).toBe(
        'Kore'
      );
    });

    it('autoMatchRoleVoice=true 时按情景角色自动匹配声线：强硬采购方→Fenrir/Charon，温和伴侣→Aoede', async () => {
      const { resolver, endpoint } = await setupResolver({
        autoMatchRoleVoice: true,
        geminiVoiceName: 'Puck',
      });

      const buyerRes = await resolver({
        requestedTransport: 'gemini_live',
        activeEndpoint: endpoint,
        apiKey: 'AIza-test-v54-live-key',
        scenarioRole: '死咬低价不松口的采购方',
        dimension: 'expression',
      });
      expect(buyerRes.provider).toBeInstanceOf(GeminiLiveVoiceProvider);
      const buyerVoice = extractGeminiVoiceName(
        buyerRes.provider as GeminiLiveVoiceProvider
      );
      expect(['Fenrir', 'Charon']).toContain(buyerVoice);
      expect(buyerVoice).toBe('Fenrir');

      const partnerRes = await resolver({
        requestedTransport: 'gemini_live',
        activeEndpoint: endpoint,
        apiKey: 'AIza-test-v54-live-key',
        scenarioRole: '温和倾听的伴侣',
        dimension: 'empathy',
      });
      expect(partnerRes.provider).toBeInstanceOf(GeminiLiveVoiceProvider);
      expect(
        extractGeminiVoiceName(partnerRes.provider as GeminiLiveVoiceProvider)
      ).toBe('Aoede');
    });

    it('startVoiceCoachSession 透传 scenarioRole 与公开卡片 dimension，且绝不泄露 localOnly 卡片/书名', async () => {
      const repository = new IndexedDbRepository({
        indexedDB: new IDBFactory(),
        dbName: `v54-voice-wiring-${Math.random().toString(36).slice(2)}`,
      });
      await repository.initialize();

      const endpointConfigStore = new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      });
      const secretStore = new MemorySecretStore();
      const ep = makeGeminiLiveEndpoint();
      await endpointConfigStore.saveEndpoint(ep);
      await endpointConfigStore.saveVoicePreferences({
        channel: 'gemini_live',
        voiceEndpointId: ep.id,
        allowUserNoteInVoiceTools: false,
      });
      await secretStore.setApiKey(ep.id, 'AIza-test-v54-key');

      const publicCard = makeCard({
        id: 'card-pub-v54',
        title: '边界谈判报价锚定',
        dimension: 'expression',
        bookId: 'book-v54-mix',
        bookTitle: '理性谈判手册',
        chapterId: 'ch-v54-1',
        chapterTitle: '第一章 · 守住底价',
        localOnly: false,
      });
      const privateCard = makeCard({
        id: 'card-priv-v54',
        title: '绝密私有卡标题',
        dimension: 'charm',
        bookId: 'book-v54-mix',
        bookTitle: '绝密私有书名',
        chapterId: 'ch-v54-2',
        chapterTitle: '第二章 · 绝密私有章',
        localOnly: true,
      });
      await repository.knowledgeRepo.upsertItem(publicCard);
      await repository.knowledgeRepo.upsertItem(privateCard);

      const capturedInputs: VoiceProviderResolutionInput[] = [];
      const voiceUseCases = createVoiceUseCases({
        repository,
        endpointConfigStore,
        secretStore,
        offlineCoach: new LocalOfflineCoach(),
        resolveVoiceProvider: async (input) => {
          capturedInputs.push(input);
          return {
            provider: new DeviceSpeechVoiceProvider({
              speechAdapter: { speak: () => undefined, stop: () => undefined },
            }),
            endpointId: null,
          };
        },
      });

      const started = await voiceUseCases.startVoiceCoachSession({
        voiceMode: 'free_talk',
        bookId: 'book-v54-mix',
        focusKnowledgeId: publicCard.id,
        scenarioRole: '死咬低价不松口的采购方',
        callbacks: {
          onAudioOut: () => undefined,
          onTranscript: () => undefined,
          onError: () => undefined,
        },
      });
      await started.handle.close();

      expect(capturedInputs).toHaveLength(1);
      expect(capturedInputs[0]).toMatchObject({
        scenarioRole: '死咬低价不松口的采购方',
        dimension: 'expression',
      });
      expect(JSON.stringify(capturedInputs[0])).not.toContain('绝密私有');

      // 当目标卡本身为 localOnly 时，强制离线且不调用在线 resolveVoiceProvider
      capturedInputs.length = 0;
      const localOnlyStarted = await voiceUseCases.startVoiceCoachSession({
        voiceMode: 'doc_quiz',
        focusKnowledgeId: privateCard.id,
        scenarioRole: '温和倾听的伴侣',
        callbacks: {
          onAudioOut: () => undefined,
          onTranscript: () => undefined,
          onError: () => undefined,
        },
      });
      await localOnlyStarted.handle.close();
      expect(localOnlyStarted.forcedOfflineForLocalOnly).toBe(true);
      expect(capturedInputs).toHaveLength(0);
    });
  });

  describe('2. DeviceSpeechVoiceProvider / TurnAudioVoiceProvider 默认 TTS 清洗与静音门控', () => {
    it('DeviceSpeechVoiceProvider 默认适配器自动剥离关联知识元数据与 Emoji，并受 autoSpeakReplies=false 静音门控', async () => {
      const mockSpeech = installMockWebSpeechSynthesis();
      try {
        setRuntimeSpeechPreferences({
          ttsRate: 1.15,
          autoSpeakReplies: true,
        });

        const provider = new DeviceSpeechVoiceProvider();
        const handle = await provider.connect({
          systemInstruction: '离线演练',
          tools: [],
          onAudioOut: () => undefined,
          onTranscript: () => undefined,
          onToolCall: () => undefined,
          onError: () => undefined,
        });

        mockSpeech.spokenUtterances.length = 0;
        mockSpeech.speakSpy.mockClear();

        await handle.speakText(
          '先稳住语气，真诚表达你的感受✨。\n📖 关联知识：《非暴力沟通》· 第一章 · 观察与评论\n🎙️ 示范说法（练习编写，非原书引文）：我注意到最近加班有点多，心里有点累。'
        );

        expect(mockSpeech.speakSpy).toHaveBeenCalled();
        const spokenCombined = mockSpeech.spokenUtterances
          .map((u) => u.text)
          .join(' ');
        expect(spokenCombined).toContain('先稳住语气');
        expect(spokenCombined).toContain('可以这样说');
        expect(spokenCombined).not.toContain('关联知识');
        expect(spokenCombined).not.toContain('练习编写');
        expect(spokenCombined).not.toContain('📖');
        expect(spokenCombined).not.toContain('✨');
        expect(spokenCombined).not.toContain('🎙');
        // 透传运行时用户语速
        expect(mockSpeech.spokenUtterances[0]?.rate).toBe(1.15);

        // 静音开关关闭后，不调用 speechSynthesis.speak
        mockSpeech.spokenUtterances.length = 0;
        mockSpeech.speakSpy.mockClear();
        setRuntimeSpeechPreferences({ autoSpeakReplies: false });

        await handle.speakText('静音状态下不应发声的回复内容。');
        expect(mockSpeech.speakSpy).not.toHaveBeenCalled();
        expect(mockSpeech.spokenUtterances).toHaveLength(0);

        await handle.close();
      } finally {
        mockSpeech.restore();
      }
    });

    it('TurnAudioVoiceProvider 默认 TTS 适配器自动剥离关联知识元数据与 Emoji，并受 autoSpeakReplies=false 静音门控', async () => {
      const mockSpeech = installMockWebSpeechSynthesis();
      try {
        setRuntimeSpeechPreferences({
          ttsRate: 1.25,
          autoSpeakReplies: true,
        });

        const fakeFetch = vi.fn(async () => {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: '【用户转写】我想先沟通一下截止时间\n【教练回复】听起来你很清楚自己的节奏😊。\n📖 关联知识：《关键对话》· 第三章 · 安全氛围\n示范说法（练习编写，非原书引文）：这个方案我明天上午十点前发你。',
                      },
                    ],
                  },
                },
              ],
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }) as unknown as typeof fetch;

        const provider = new TurnAudioVoiceProvider({
          apiKey: 'AIza-test-turn-tts',
          providerId: 'google-gemini',
          fetchImpl: fakeFetch,
        });

        const handle = await provider.connect({
          systemInstruction: '分段音频测试',
          tools: [],
          onAudioOut: () => undefined,
          onTranscript: () => undefined,
          onToolCall: () => undefined,
          onError: () => undefined,
        });

        await handle.sendTextTurn?.('我想先沟通一下截止时间');

        expect(mockSpeech.speakSpy).toHaveBeenCalled();
        const spokenCombined = mockSpeech.spokenUtterances
          .map((u) => u.text)
          .join(' ');
        expect(spokenCombined).toContain('听起来你很清楚自己的节奏');
        expect(spokenCombined).toContain('可以这样说');
        expect(spokenCombined).not.toContain('关联知识');
        expect(spokenCombined).not.toContain('练习编写');
        expect(spokenCombined).not.toContain('📖');
        expect(spokenCombined).not.toContain('😊');
        expect(mockSpeech.spokenUtterances[0]?.rate).toBe(1.25);

        // 静音开关关闭后，不调用 speechSynthesis.speak
        mockSpeech.spokenUtterances.length = 0;
        mockSpeech.speakSpy.mockClear();
        setRuntimeSpeechPreferences({ autoSpeakReplies: false });

        await handle.sendTextTurn?.('第二轮静音测试');
        expect(mockSpeech.speakSpy).not.toHaveBeenCalled();
        expect(mockSpeech.spokenUtterances).toHaveLength(0);

        await handle.close();
      } finally {
        mockSpeech.restore();
      }
    });
  });

  describe('3. buildVoiceSystemInstruction：在线语音自然停顿与禁念符号标签要求', () => {
    it('对 gemini_live 与 turn_audio（全模式）均包含自然停顿、禁念符号/元数据标签与角色点评区隔要求', () => {
      const sampleCard = makeCard({
        id: 'card-v54-doc',
        title: '清晰表达边界',
        dimension: 'expression',
      });

      for (const transport of ['gemini_live', 'turn_audio'] as const) {
        for (const mode of ['free_talk', 'kb_rag', 'doc_quiz'] as const) {
          const inst = buildVoiceSystemInstruction(mode, [sampleCard], false, {
            transport,
            scenarioRole: '死咬低价不松口的采购方',
          });
          expect(inst).toContain('自然清晰的普通话');
          expect(inst).toContain('句尾吐字完整');
          expect(inst).toContain('实际听到的语音');
          expect(inst).toContain('自然停顿');
          expect(inst).toContain('括号说明');
          expect(inst).toContain('Emoji');
          expect(inst).toContain('关联知识');
          expect(inst).toContain('练习编写，非原书引文');
          expect(inst).toContain('角色气质');
          if (mode === 'doc_quiz') {
            expect(inst.length).toBeLessThanOrEqual(
              MAX_DOC_QUIZ_INSTRUCTION_LENGTH
            );
          }
        }
      }

      // 离线 device_speech 不拼接该在线发声提示块（保持精简）
      const offlineInst = buildVoiceSystemInstruction('free_talk', null, false, {
        transport: 'device_speech',
      });
      expect(offlineInst).not.toContain('练习编写，非原书引文');
    });
  });

  describe('4. 新音色默认同步、turn_audio 回退模型与漫画书排除回归', () => {
    it('normalizeVoicePreferences 仅在未显式指定音色时默认使用 Sulafat，且保留旧枚举显式值与 null', async () => {
      const storage = createMemoryKeyValueStorage();
      const endpointConfigStore = new LocalEndpointConfigStore({ storage });
      const secretStore = new MemorySecretStore();
      const settings = createSettingsUseCases({
        endpointConfigStore,
        secretStore,
        repository: {
          knowledgeRepo: { listItems: async () => [] },
        } as unknown as Parameters<typeof createSettingsUseCases>[0]['repository'],
      });

      const fresh = (await settings.getVoiceEndpointState()).voicePreferences;
      expect(fresh.geminiLiveVoiceId).toBe(DEFAULT_FEATURED_LIVE_VOICE);

      await endpointConfigStore.saveVoicePreferences({
        channel: 'gemini_live',
        geminiVoiceName: 'Kore',
      });
      const legacyExplicit = (await settings.getVoiceEndpointState()).voicePreferences;
      expect(legacyExplicit.geminiVoiceName).toBe('Kore');
      expect(legacyExplicit.geminiLiveVoiceId).toBeUndefined();

      await endpointConfigStore.saveVoicePreferences({
        channel: 'gemini_live',
        geminiVoiceName: 'Aoede',
        geminiLiveVoiceId: null,
      });
      const legacyCleared = (await settings.getVoiceEndpointState()).voicePreferences;
      expect(legacyCleared.geminiVoiceName).toBe('Aoede');
      expect(legacyCleared.geminiLiveVoiceId).toBeUndefined();
    });

    it('reloads the selected OpenAI voice without changing Google or offline preferences', async () => {
      const storage = createMemoryKeyValueStorage();
      const endpointConfigStore = new LocalEndpointConfigStore({ storage });
      const settings = createSettingsUseCases({
        endpointConfigStore,
        secretStore: new MemorySecretStore(),
        repository: {
          knowledgeRepo: { listItems: async () => [] },
        } as unknown as Parameters<typeof createSettingsUseCases>[0]['repository'],
      });
      await settings.saveVoicePreferences({
        channel: 'gemini_live', geminiVoiceName: 'Kore', localTtsVoiceId: 'local-voice',
      });
      const selected = await settings.saveVoicePreferences({ openAIRealtimeVoiceId: 'cedar' });
      expect(selected.openAIRealtimeVoiceId).toBe('cedar');
      const reloaded = new LocalEndpointConfigStore({ storage });
      expect(await reloaded.getVoicePreferences()).toMatchObject({
        channel: 'gemini_live', geminiVoiceName: 'Kore', localTtsVoiceId: 'local-voice',
        openAIRealtimeVoiceId: 'cedar',
      });
      await settings.saveVoicePreferences({ openAIRealtimeVoiceId: 'marin' });
      expect((await reloaded.getVoicePreferences()).openAIRealtimeVoiceId).toBe('marin');
    });

    it('createDefaultVoiceProviderResolver 锁定 geminiLiveVoiceId=Sulafat，且 turn_audio 回退到 GOOGLE_CHAT_MODEL', async () => {
      const endpointConfigStore = new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      });
      const secretStore = new MemorySecretStore();
      const endpoint = makeGeminiLiveEndpoint();
      await endpointConfigStore.saveEndpoint(endpoint);
      await endpointConfigStore.saveVoicePreferences({
        channel: 'gemini_live',
        voiceEndpointId: endpoint.id,
        allowUserNoteInVoiceTools: false,
        geminiLiveVoiceId: DEFAULT_FEATURED_LIVE_VOICE,
        autoMatchRoleVoice: false,
      });
      await secretStore.setApiKey(endpoint.id, 'AIza-test-v54-live-key');

      const resolver = createDefaultVoiceProviderResolver({
        platform: 'web',
        endpointConfigStore,
        secretStore,
        offlineCoach: new LocalOfflineCoach(),
        audioBridge: null,
      });

      const liveRes = await resolver({
        requestedTransport: 'gemini_live',
        activeEndpoint: endpoint,
        apiKey: 'AIza-test-v54-live-key',
        scenarioRole: '温和倾听的伴侣',
        dimension: 'empathy',
      });
      expect(liveRes.provider).toBeInstanceOf(GeminiLiveVoiceProvider);
      expect(extractGeminiVoiceName(liveRes.provider as GeminiLiveVoiceProvider)).toBe(
        DEFAULT_FEATURED_LIVE_VOICE
      );

      const turnRes = await resolver({
        requestedTransport: 'turn_audio',
        activeEndpoint: endpoint,
        apiKey: 'AIza-test-v54-live-key',
        scenarioRole: '面试官',
        dimension: 'expression',
      });
      expect(turnRes.provider).toBeInstanceOf(TurnAudioVoiceProvider);
      expect(
        (turnRes.provider as unknown as { model?: string }).model
      ).toBe(GOOGLE_CHAT_MODEL);
    });

    it('isComicBook 准确识别漫画清单书籍（用于从对话选书列表排除）', () => {
      const comicManifest = serializeComicChapterManifest({
        v: 1,
        layoutHint: 'webtoon',
        chapterTitle: '第 1 话',
        pages: [{ index: 0, src: 'https://example.com/p1.jpg' }],
      });
      expect(
        isComicBook({
          id: 'comic-1',
          chapters: [
            {
              cards: [
                makeCard({
                  id: 'comic-card-1',
                  title: '第 1 话',
                  rawSourceText: comicManifest,
                }),
              ],
            },
          ],
        } as unknown as Parameters<typeof isComicBook>[0])
      ).toBe(true);
      expect(
        isComicBook({
          id: 'book-1',
          chapters: [
            {
              cards: [
                makeCard({
                  id: 'book-card-1',
                  title: '第一章',
                  rawSourceText: '普通文字章节正文内容。',
                }),
              ],
            },
          ],
        } as unknown as Parameters<typeof isComicBook>[0])
      ).toBe(false);
    });
  });
});
