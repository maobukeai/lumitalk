import { describe, expect, it, vi } from 'vitest';
import { createSettingsUseCases } from '../../src/application/settingsUseCases';
import {
  fetchGeminiPrebuiltVoices,
  fetchGeminiPrebuiltVoicesWithKey,
  requestLiveVoicePreview,
  resolveGoogleVoicesUrl,
} from '../../src/infrastructure/voice/geminiVoices';
import { localizeVoiceItem } from '../../src/infrastructure/voice/voiceLocalization';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
  WebSessionSecretStore,
} from '../../src/infrastructure/storage/secretStore';
import {
  pcm16ToBase64,
  WebPcm24Player,
  type WebAudioBufferSourceLike,
  type WebAudioContextLike,
} from '../../src/infrastructure/voice/webAudioBridge';
import type { AppRepository } from '../../src/ports/repository';
import { GeminiLiveVoiceProvider } from '../../src/infrastructure/voice/geminiLiveVoiceProvider';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('geminiVoices 官方预置音色目录与实时试听', () => {
  it('拉取 /v1beta/voices?type=prebuilt、绑定 globalThis、通过请求头传密钥并优先排列最新中文音色', async () => {
    expect(
      resolveGoogleVoicesUrl('https://generativelanguage.googleapis.com/')
    ).toBe(
      'https://generativelanguage.googleapis.com/v1beta/voices?type=prebuilt&pageSize=1000'
    );

    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const strictFetch = function (
      this: unknown,
      input: RequestInfo | URL,
      init?: RequestInit
    ) {
      if (this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      }
      const url = String(input);
      calls.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      return Promise.resolve(
        jsonResponse({
          voices: [
            {
              id: 'Aoede',
              displayName: 'Aoede',
              type: 'prebuilt',
              gender: 'FEMALE',
              languageCodes: ['en-US', 'zh-Hans'],
            },
            {
              name: 'voices/zephyr-zh-natural-1',
              displayName: '清风女声',
              type: 'prebuilt',
              gender: 'FEMALE',
              languageCodes: ['zh-Hans'],
              description: '自然亲切的中文对话人声',
            },
            {
              id: 'en-only-voice',
              displayName: 'English Voice',
              type: 'prebuilt',
              gender: 'MALE',
              languageCodes: ['en-GB'],
            },
            {
              id: 'custom-clone-1',
              displayName: 'Should Skip',
              type: 'replicated',
            },
          ],
        })
      );
    } as unknown as typeof fetch;

    const res = await fetchGeminiPrebuiltVoicesWithKey({
      baseUrl: 'https://generativelanguage.googleapis.com',
      apiKey: 'AIzaVoiceCatalogTestKey1234',
      fetchImpl: strictFetch,
    });

    expect(res.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).not.toContain('AIzaVoiceCatalogTestKey1234');
    expect(calls[0]!.headers['x-goog-api-key']).toBe('AIzaVoiceCatalogTestKey1234');
    // 跳过非 prebuilt 克隆音色，最新中文音色排在最前
    expect(res.voices.map((v) => v.id)).toEqual([
      'zephyr-zh-natural-1',
      'Aoede',
      'en-only-voice',
    ]);
    expect(res.voices[0]!.isClassic).toBe(false);
    expect(res.voices[0]!.isExplicitChinese).toBe(true);
    expect(res.voices[0]!.gender).toBe('female');
    expect(res.voices[1]!.isClassic).toBe(true);
  });

  it('通过当前 Gemini Live 端点拉取音色目录并持久化 geminiLiveVoiceId 偏好', async () => {
    const secretStore = new MemorySecretStore();
    const endpointConfigStore = new LocalEndpointConfigStore({
      storage: createMemoryKeyValueStorage(),
    });
    const settings = createSettingsUseCases({
      repository: {} as AppRepository,
      endpointConfigStore,
      secretStore,
    });

    await settings.saveVoiceEndpointConfig({
      providerId: 'gemini-live',
      name: 'Gemini Live',
      baseUrl: 'https://generativelanguage.googleapis.com',
      model: 'gemini-4-live',
      requiresApiKey: true,
      targetChannel: 'gemini_live',
      apiKey: 'AIzaSavedVoiceKey999999',
    });

    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        voices: [
          {
            id: 'nova-zh-warm',
            displayName: 'Nova Warm',
            type: 'prebuilt',
            gender: 'FEMALE',
          },
        ],
      })
    ) as unknown as typeof fetch;

    const listRes = await fetchGeminiPrebuiltVoices(
      { endpointConfigStore, secretStore },
      { fetchImpl }
    );
    expect(listRes.ok).toBe(true);
    expect(listRes.voices[0]?.id).toBe('nova-zh-warm');
    expect(listRes.voices[0]?.isChineseFriendly).toBe(true);

    // 持久化自定义最新音色 ID，再切回经典音色时清空
    const savedCustom = await settings.saveVoicePreferences({
      geminiLiveVoiceId: 'nova-zh-warm',
      autoMatchRoleVoice: false,
    });
    expect(savedCustom.geminiLiveVoiceId).toBe('nova-zh-warm');

    const clearedToClassic = await settings.saveVoicePreferences({
      geminiVoiceName: 'Kore',
      geminiLiveVoiceId: null,
    });
    expect(clearedToClassic.geminiVoiceName).toBe('Kore');
    expect(clearedToClassic.geminiLiveVoiceId).toBeUndefined();
  });

  it('requestLiveVoicePreview 直接用当前 Live 模型试听并拼接 24kHz PCM 音频后关闭连接', async () => {
    const secretStore = new MemorySecretStore();
    const endpointConfigStore = new LocalEndpointConfigStore({
      storage: createMemoryKeyValueStorage(),
    });
    const settings = createSettingsUseCases({
      repository: {} as AppRepository,
      endpointConfigStore,
      secretStore,
    });

    await settings.saveVoiceEndpointConfig({
      providerId: 'gemini-live',
      name: 'Gemini Live',
      baseUrl: 'https://generativelanguage.googleapis.com',
      model: 'gemini-4-live',
      requiresApiKey: true,
      targetChannel: 'gemini_live',
      apiKey: 'AIzaPreviewTestKey888888',
    });

    const chunk1 = pcm16ToBase64(new Int16Array([100, 200, -100, -200]));
    const chunk2 = pcm16ToBase64(new Int16Array([300, 400, -300, -400]));
    const closeSpy = vi.fn(async () => {});
    const sendTextSpy = vi.fn();
    let capturedVoiceName = '';
    let capturedModel = '';

    const pcm = await requestLiveVoicePreview(
      { endpointConfigStore, secretStore },
      {
        voiceName: 'nova-zh-warm',
        text: '你好呀，今天过得怎么样？',
        signal: new AbortController().signal,
        providerFactory: (opts) => {
          capturedVoiceName = opts?.voiceName ?? '';
          capturedModel = opts?.model ?? '';
          return {
            connect: async (cfg: Parameters<GeminiLiveVoiceProvider['connect']>[0]) => ({
              sendAudioChunk: () => {},
              sendToolResponse: () => {},
              sendTextTurn: (t: string) => {
                sendTextSpy(t);
                cfg.onAudioOut(chunk1);
                cfg.onAudioOut(chunk2);
                cfg.onTurnComplete?.();
              },
              close: closeSpy,
            }),
          } as unknown as GeminiLiveVoiceProvider;
        },
      }
    );

    expect(capturedModel).toBe('gemini-4-live');
    expect(capturedVoiceName).toBe('nova-zh-warm');
    expect(sendTextSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(pcm.length).toBeGreaterThan(0);
  });

  it('在 provider.connect() 建连阶段中止试听时不会产生未捕获的 Promise rejection', async () => {
    const secretStore = new MemorySecretStore();
    const endpointConfigStore = new LocalEndpointConfigStore({
      storage: createMemoryKeyValueStorage(),
    });
    const settings = createSettingsUseCases({
      repository: {} as AppRepository,
      endpointConfigStore,
      secretStore,
    });

    await settings.saveVoiceEndpointConfig({
      providerId: 'gemini-live',
      name: 'Gemini Live',
      baseUrl: 'https://generativelanguage.googleapis.com',
      model: 'gemini-4-live',
      requiresApiKey: true,
      targetChannel: 'gemini_live',
      apiKey: 'AIzaAbortConnectKey777777',
    });

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    const abort = new AbortController();
    try {
      await expect(
        requestLiveVoicePreview(
          { endpointConfigStore, secretStore },
          {
            voiceName: 'nova-zh-warm',
            text: '你好',
            signal: abort.signal,
            providerFactory: () =>
              ({
                connect: () =>
                  new Promise((_resolve, reject) => {
                    abort.signal.addEventListener(
                      'abort',
                      () => reject(new Error('VOICE_CONNECT_ABORTED')),
                      { once: true }
                    );
                    setTimeout(() => abort.abort(), 5);
                  }),
              }) as unknown as GeminiLiveVoiceProvider,
          }
        )
      ).rejects.toThrow(/ABORTED|取消/);

      await new Promise((r) => setTimeout(r, 25));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('WebSessionSecretStore 在页面刷新后保留密钥并支持删除与清空', async () => {
    const backing = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backing.set(k, v);
      },
      removeItem: (k: string) => {
        backing.delete(k);
      },
      clear: () => backing.clear(),
      key: () => null,
      get length() {
        return backing.size;
      },
    } as Storage;

    const storeBeforeReload = new WebSessionSecretStore({ storage: fakeStorage });
    await storeBeforeReload.setApiKey('ep-voice-1', 'AIzaPersistAcrossReload123');
    expect(await storeBeforeReload.hasApiKey('ep-voice-1')).toBe(true);

    // 模拟浏览器 F5 刷新后重新实例化 Store
    const storeAfterReload = new WebSessionSecretStore({ storage: fakeStorage });
    expect(await storeAfterReload.getApiKey('ep-voice-1')).toBe(
      'AIzaPersistAcrossReload123'
    );

    await storeAfterReload.deleteApiKey('ep-voice-1');
    expect(await storeAfterReload.hasApiKey('ep-voice-1')).toBe(false);
    expect(backing.size).toBe(0);
  });

  it('WebPcm24Player 提供起播抖动缓冲、连续无缝拼接并在欠载时自适应扩容', async () => {
    let nowSec = 1.0;
    const scheduledStarts: number[] = [];

    const mockContext: WebAudioContextLike = {
      sampleRate: 24_000,
      get currentTime() {
        return nowSec;
      },
      state: 'running',
      destination: {},
      resume: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      createBuffer: (_ch, length) => {
        const data = new Float32Array(length);
        return { getChannelData: () => data };
      },
      createBufferSource: (): WebAudioBufferSourceLike => ({
        buffer: null,
        onended: null,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn((when?: number) => {
          scheduledStarts.push(when ?? 0);
        }),
        stop: vi.fn(),
      }),
      createMediaStreamSource: vi.fn() as never,
      createScriptProcessor: vi.fn() as never,
    };

    const player = new WebPcm24Player({
      audioContextFactory: () => mockContext,
      initialBufferLeadSec: 0.18,
      maxJitterLeadSec: 0.34,
    });

    // 2400 samples @ 24kHz = 0.1s
    const chunk100ms = pcm16ToBase64(new Int16Array(2400).fill(500));
    player.enqueue(chunk100ms);
    // 冷启动应预留 0.18s 抖动缓冲
    expect(scheduledStarts[0]).toBeCloseTo(1.18, 4);

    // 紧接着到达第二包（即使网络抖动了 0.12s，仍在缓冲区内，样本精确无缝拼接）
    nowSec = 1.12;
    player.enqueue(chunk100ms);
    expect(scheduledStarts[1]).toBeCloseTo(1.28, 4);

    // 模拟大幅网络卡顿导致欠载（now > nextPlayTime=1.38），自动扩大缓冲至 0.22s
    nowSec = 1.5;
    player.enqueue(chunk100ms);
    expect(scheduledStarts[2]).toBeCloseTo(1.72, 4);

    await player.close();
  });

  it('GeminiLiveVoiceProvider 在 minimalPreviewMode 下省略工具声明与转写以降低试听延迟', async () => {
    const sentFrames: string[] = [];
    const provider = new GeminiLiveVoiceProvider({
      apiKey: 'AIzaMinimalPreviewTest12345',
      providerId: 'gemini-live',
      model: 'gemini-4-live',
      voiceName: 'Aoede',
      awaitSetupComplete: false,
      minimalPreviewMode: true,
      webSocketFactory: () => {
        const fakeWs = {
          readyState: 1,
          binaryType: 'arraybuffer',
          onopen: null as (() => void) | null,
          onmessage: null,
          onerror: null,
          onclose: null,
          send: (data: string) => sentFrames.push(data),
          close: () => {},
        };
        setTimeout(() => fakeWs.onopen?.(), 0);
        return fakeWs;
      },
    });

    const handle = await provider.connect({
      systemInstruction: '读出句子',
      tools: [],
      onAudioOut: () => {},
      onTranscript: () => {},
      onToolCall: () => {},
      onError: () => {},
    });
    await handle.close();

    expect(sentFrames).toHaveLength(1);
    const setup = JSON.parse(sentFrames[0]!).setup as Record<string, unknown>;
    expect(setup.tools).toBeUndefined();
    expect(setup.inputAudioTranscription).toBeUndefined();
    expect(setup.outputAudioTranscription).toBeUndefined();
  });

  it('localizeVoiceItem 将 Google 英文音色名、描述与重复语种标签自然转译为中文', () => {
    const shanghai = localizeVoiceItem({
      id: 'zh-cn-techagent-1',
      displayName: 'Tech Advisor 1',
      gender: 'female',
      languageCodes: ['zh-CN'],
      description:
        '23-year-old Tech Support Agent from Shanghai, China. Speaks Mandarin. Voice is bright, polite, and helpful.',
      tags: ['Mandarin'],
      isClassic: false,
      isExplicitChinese: true,
      isChineseFriendly: true,
    });
    expect(shanghai.title).toBe('zh-cn-techagent-1');
    expect(shanghai.description).toContain('科技顾问');
    expect(shanghai.description).toContain('23岁 · 上海');
    expect(shanghai.description).toContain('明亮、礼貌、热心');
    expect(shanghai.badges).toEqual(['女声', '普通话']);

    const cantonese = localizeVoiceItem({
      id: 'yue-hk-advisor-1',
      displayName: 'Authoritative Advisor 1',
      gender: 'female',
      languageCodes: ['yue-HK'],
      description:
        'Early 50s Career advisor from Guangzhou. Speaks Cantonese. Voice is rich and resonant.',
      tags: ['Cantonese'],
      isClassic: false,
      isExplicitChinese: true,
      isChineseFriendly: true,
    });
    expect(cantonese.title).toBe('yue-hk-advisor-1');
    expect(cantonese.description).toContain('权威顾问');
    expect(cantonese.description).toContain('50岁出头 · 广州');
    expect(cantonese.badges).toEqual(['女声', '粤语']);

    const studio = localizeVoiceItem({
      id: 'Achernar',
      displayName: 'Achernar',
      gender: 'unknown',
      languageCodes: [],
      description:
        'Soft, calm, and soothing voice with a higher pitch. Recommended for quiet or personal storytelling.',
      tags: [],
      isClassic: false,
      isExplicitChinese: true,
      isChineseFriendly: true,
    });
    expect(studio.title).toBe('Achernar');
    expect(studio.description).toContain('柔静女声');
    expect(studio.description).toContain('柔和、沉静、治愈');
    expect(studio.badges).toEqual(['多语自然声']);
  });
});
