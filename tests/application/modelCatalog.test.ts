import { describe, expect, it, vi } from 'vitest';
import { createSettingsUseCases } from '../../src/application/settingsUseCases';
import {
  fetchAvailableModels,
  resolveGoogleModelsUrl,
  resolveOpenAIModelsUrl,
} from '../../src/infrastructure/ai/modelCatalog';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import type { AppRepository } from '../../src/ports/repository';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('modelCatalog 可用模型目录拉取', () => {
  it('解析 Google 原生 /v1beta/models、通过请求头传密钥并正确分类语音/文字能力', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      if (!url.includes('pageToken=')) {
        return jsonResponse({
          models: [
            {
              name: 'models/gemini-2.5-flash',
              displayName: 'Gemini 2.5 Flash',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/gemini-2.5-flash-native-audio-preview-12-2025',
              displayName: 'Gemini 2.5 Native Audio',
              supportedGenerationMethods: ['bidiGenerateContent'],
            },
            {
              name: 'models/gemini-3.1-flash-tts-preview',
              displayName: 'Gemini 3.1 TTS',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
          nextPageToken: 'page-2',
        });
      }
      return jsonResponse({
        models: [
          {
            name: 'models/gemini-3.1-flash-live-preview',
            displayName: 'Gemini 3.1 Flash Live',
            supportedGenerationMethods: ['bidiGenerateContent', 'generateContent'],
          },
          {
            name: 'models/text-embedding-004',
            displayName: 'Embedding',
            supportedGenerationMethods: ['embedContent'],
          },
        ],
      });
    }) as unknown as typeof fetch;

    const voiceRes = await fetchAvailableModels({
      channel: 'voice',
      providerId: 'gemini-live',
      baseUrl: 'https://generativelanguage.googleapis.com',
      apiKey: 'AIzaTestSecretKey123456',
      fetchImpl,
    });

    expect(voiceRes.ok).toBe(true);
    expect(voiceRes.source).toBe('google_native');
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200'
    );
    expect(calls[0]!.url).not.toContain('AIzaTestSecretKey123456');
    expect(calls[0]!.headers['x-goog-api-key']).toBe('AIzaTestSecretKey123456');

    // 语音模式下支持 bidiGenerateContent 的模型排在最前并标记 recommended
    expect(voiceRes.models.slice(0, 2).map((m) => m.id)).toEqual([
      'gemini-2.5-flash-native-audio-preview-12-2025',
      'gemini-3.1-flash-live-preview',
    ]);
    expect(voiceRes.models[0]!.supportsLive).toBe(true);
    expect(voiceRes.models[0]!.recommended).toBe(true);
    const ttsModel = voiceRes.models.find(
      (m) => m.id === 'gemini-3.1-flash-tts-preview'
    );
    expect(ttsModel?.supportsTts).toBe(true);
    expect(ttsModel?.supportsChat).toBe(false);
  });

  it('兼容 OpenAI 协议 /models 与本地免密端点，拒绝明文 HTTP 携带密钥', async () => {
    expect(
      resolveOpenAIModelsUrl('https://api.deepseek.com/v1/chat/completions')
    ).toBe('https://api.deepseek.com/v1/models');
    expect(
      resolveGoogleModelsUrl('https://generativelanguage.googleapis.com/')
    ).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200');

    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        data: [
          { id: 'deepseek-reasoner', owned_by: 'deepseek' },
          { id: 'deepseek-chat', owned_by: 'deepseek' },
        ],
      })
    ) as unknown as typeof fetch;

    const okRes = await fetchAvailableModels({
      channel: 'text',
      providerId: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-test-token-12345',
      fetchImpl,
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.source).toBe('openai_compatible');
    expect(okRes.models.map((m) => m.id)).toEqual([
      'deepseek-chat',
      'deepseek-reasoner',
    ]);

    // 拒绝通过 HTTP 发送密钥
    const httpKeyRes = await fetchAvailableModels({
      channel: 'text',
      providerId: 'ollama',
      baseUrl: 'http://localhost:11434/v1',
      apiKey: 'secret-token',
      requiresApiKey: false,
      fetchImpl,
    });
    expect(httpKeyRes.ok).toBe(false);

    // 允许本地免密拉取模型
    const localRes = await fetchAvailableModels({
      channel: 'text',
      providerId: 'ollama',
      baseUrl: 'http://localhost:11434/v1',
      apiKey: null,
      requiresApiKey: false,
      fetchImpl,
    });
    expect(localRes.ok).toBe(true);
  });

  it('自定义 Gemini 中转站不支持 /v1beta/models 时自动回退到 OpenAI /models，并对错误脱敏', async () => {
    const visited: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      visited.push(url);
      if (url.includes('/v1beta/models')) {
        return new Response('Not Found', { status: 404 });
      }
      return jsonResponse({
        data: [{ id: 'gemini-2.5-flash-native-audio-latest' }],
      });
    }) as unknown as typeof fetch;

    const res = await fetchAvailableModels({
      channel: 'voice',
      providerId: 'gemini-live',
      baseUrl: 'https://relay.example.com',
      apiKey: 'relay-secret-xyz',
      fetchImpl,
    });
    expect(res.ok).toBe(true);
    expect(res.source).toBe('openai_compatible');
    expect(visited).toHaveLength(2);
    expect(res.models[0]?.id).toBe('gemini-2.5-flash-native-audio-latest');

    const failFetch = vi.fn(
      async () =>
        new Response('invalid key relay-secret-xyz rejected', { status: 400 })
    ) as unknown as typeof fetch;
    const errRes = await fetchAvailableModels({
      channel: 'text',
      providerId: 'custom',
      baseUrl: 'https://relay.example.com/v1',
      apiKey: 'relay-secret-xyz',
      fetchImpl: failFetch,
    });
    expect(errRes.ok).toBe(false);
    expect(errRes.message).not.toContain('relay-secret-xyz');
    expect(errRes.message).toContain('[REDACTED]');
  });

  it('在浏览器环境下调用 fetch 时保持 globalThis 上下文，避免 Illegal invocation', async () => {
    const strictWindowFetch = function (
      this: unknown,
      _input: RequestInfo | URL
    ) {
      if (this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      }
      return Promise.resolve(
        jsonResponse({
          models: [
            {
              name: 'models/gemini-3.1-flash-live-preview',
              supportedGenerationMethods: ['bidiGenerateContent'],
            },
          ],
        })
      );
    } as unknown as typeof fetch;

    const res = await fetchAvailableModels({
      channel: 'voice',
      providerId: 'gemini-live',
      baseUrl: 'https://generativelanguage.googleapis.com',
      apiKey: 'AIzaTestWindowBind123456',
      fetchImpl: strictWindowFetch,
    });
    expect(res.ok).toBe(true);
    expect(res.models[0]?.id).toBe('gemini-3.1-flash-live-preview');
  });
});

describe('SettingsUseCases 模型拉取与安全切换', () => {
  async function setup() {
    const secretStore = new MemorySecretStore();
    const endpointConfigStore = new LocalEndpointConfigStore({
      storage: createMemoryKeyValueStorage(),
    });
    const settings = createSettingsUseCases({
      repository: {} as AppRepository,
      endpointConfigStore,
      secretStore,
    });
    const voice = await settings.saveVoiceEndpointConfig({
      providerId: 'gemini-live',
      name: 'Gemini Live',
      baseUrl: 'https://generativelanguage.googleapis.com',
      wsBaseUrl:
        'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
      model: 'gemini-3.1-flash-live-preview',
      requiresApiKey: true,
      targetChannel: 'gemini_live',
      apiKey: 'voice-secret-credential',
    });
    const text = await settings.saveEndpointAndKey({
      providerId: 'deepseek',
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      requiresApiKey: true,
      isActive: true,
      apiKey: 'text-secret-credential',
    });
    return { settings, secretStore, endpointConfigStore, voice: voice.config, text: text.config };
  }

  it('仅在主机配置完全一致时沿用已保存密钥拉取模型，更改地址后绝不复用旧密钥', async () => {
    const { settings, voice } = await setup();
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        models: [
          {
            name: 'models/gemini-2.5-flash-native-audio-preview-12-2025',
            supportedGenerationMethods: ['bidiGenerateContent'],
          },
        ],
      })
    ) as unknown as typeof fetch;

    const changedHost = await settings.listAvailableModels({
      channel: 'voice',
      endpointId: voice.id,
      providerId: voice.providerId,
      baseUrl: 'https://evil-relay.example',
      wsBaseUrl: 'wss://evil-relay.example/ws',
      requiresApiKey: true,
      fetchImpl,
    });
    expect(changedHost.ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();

    const sameHost = await settings.listAvailableModels({
      channel: 'voice',
      endpointId: voice.id,
      providerId: voice.providerId,
      baseUrl: voice.baseUrl,
      wsBaseUrl: voice.wsBaseUrl,
      requiresApiKey: true,
      fetchImpl,
    });
    expect(sameHost.ok).toBe(true);
    expect(sameHost.models[0]?.id).toBe(
      'gemini-2.5-flash-native-audio-preview-12-2025'
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('switchEndpointModel 轮换端点并迁移已保存密钥，且严格隔离语音与文字通道', async () => {
    const { settings, secretStore, endpointConfigStore, voice, text } = await setup();

    const switchedVoice = await settings.switchEndpointModel({
      endpointId: voice.id,
      channel: 'voice',
      model: 'gemini-2.5-flash-native-audio-preview-12-2025',
    });
    expect(switchedVoice.rotated).toBe(true);
    expect(switchedVoice.hasApiKey).toBe(true);
    expect(switchedVoice.config.model).toBe(
      'gemini-2.5-flash-native-audio-preview-12-2025'
    );
    expect(switchedVoice.config.id).not.toBe(voice.id);
    // 旧端点 ID 密钥已被销毁，新端点 ID 保留原语音密钥
    expect(await secretStore.getApiKey(voice.id)).toBeNull();
    expect(await secretStore.getApiKey(switchedVoice.config.id)).toBe(
      'voice-secret-credential'
    );
    // 文字端点丝毫未受影响
    expect((await endpointConfigStore.getActiveEndpoint())?.id).toBe(text.id);
    expect(await secretStore.getApiKey(text.id)).toBe('text-secret-credential');

    // 切换文字模型同理
    const switchedText = await settings.switchEndpointModel({
      endpointId: text.id,
      channel: 'text',
      model: 'deepseek-reasoner',
    });
    expect(switchedText.rotated).toBe(true);
    expect(switchedText.config.model).toBe('deepseek-reasoner');
    expect(await secretStore.getApiKey(text.id)).toBeNull();
    expect(await secretStore.getApiKey(switchedText.config.id)).toBe(
      'text-secret-credential'
    );
    expect((await endpointConfigStore.getActiveVoiceEndpoint())?.id).toBe(
      switchedVoice.config.id
    );
  });
});
