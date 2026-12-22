import { fetch as expoFetch } from 'expo/fetch';
import { describe, expect, it, vi } from 'vitest';
import { configureGoogle } from '../../src/application/googleSetup';
import { createSettingsUseCases } from '../../src/application/settingsUseCases';
import { createDefaultVoiceProviderResolver } from '../../src/bootstrap';
import { LocalOfflineCoach } from '../../src/infrastructure/ai/offlineCoach';
import { fetchCatalog, normalizeBookSourceCatalogUrl } from '../../src/infrastructure/bookSource';
import { liveDestination, serviceAddressIssue } from '../../src/domain/serviceAddress';
import {
  OPENAI_REALTIME_MODEL, OPENAI_REALTIME_PROVIDER_ID, OPENAI_REALTIME_TRANSPORT,
  type EndpointConfig,
} from '../../src/domain/types';
import type { AppRepository } from '../../src/ports/repository';
import type { LLMProvider } from '../../src/ports/coach';
import type { AudioBridge } from '../../src/infrastructure/voice/webAudioBridge';
import {
  createMemoryKeyValueStorage, LocalEndpointConfigStore, MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';

vi.mock('expo/fetch', () => ({ fetch: vi.fn() }));

const original = {
  providerId: 'custom', name: '我的服务', baseUrl: 'https://one.example/v1',
  model: 'old-model', requiresApiKey: true, isActive: true,
};
async function makeSettings(voiceRuntime?: Parameters<typeof createSettingsUseCases>[0]['voiceRuntime']) {
  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({ storage: createMemoryKeyValueStorage() });
  const testConnection = vi.fn(async () => ({ ok: true, latencyMs: 7, message: '已连接' }));
  const createLLMProvider = vi.fn((config: EndpointConfig, _key: string | null): LLMProvider => ({
    id: config.id, chat: vi.fn(), generateStructured: vi.fn(), testConnection,
  }));
  const settings = createSettingsUseCases({
    repository: {} as AppRepository, endpointConfigStore, secretStore, createLLMProvider, voiceRuntime,
  });
  const { config } = await settings.saveEndpointAndKey({ ...original, apiKey: 'original-credential' });
  return { settings, createLLMProvider, testConnection, endpointId: config.id, endpointConfigStore, secretStore };
}


describe('Google 快速设置', () => {
  async function quick(relay = false) {
    const { settings, endpointConfigStore, secretStore } = await makeSettings();
    const key = 'test-only'.repeat(3);
    const { config: voice } = await settings.saveVoiceEndpointConfig({
      providerId: 'gemini-live', name: 'voice', model: 'model', targetChannel: 'gemini_live',
      requiresApiKey: true, baseUrl: relay ? 'https://relay.example' : 'https://generativelanguage.googleapis.com',
      wsBaseUrl: relay ? 'wss://relay.example/live' : undefined, apiKey: key,
    });
    const text = await endpointConfigStore.getActiveEndpoint();
    const abort = new AbortController();
    const access = {
      endpointConfigStore, secretStore,
      testText: vi.fn(settings.testEndpointConnection),
      saveText: vi.fn(settings.saveEndpointAndKey),
      saveVoice: vi.fn(settings.saveVoiceEndpointConfig),
      checkLive: vi.fn(async () => {}), onStep: vi.fn(),
    };
    const options = { signal: abort.signal, voice, text, choice: 'text' as const,
      credential: { useSavedVoice: true as const } };
    return { access, options, key, abort, settings };
  }

  it('单独开启文字复盘不会连接或改写已有语音服务', async () => {
    const { access, options, key } = await quick();
    await configureGoogle(options, access);
    expect(access.onStep.mock.calls.flat()).toEqual(['text', 'saving']);
    expect(access.checkLive).not.toHaveBeenCalled();
    expect(access.saveVoice).not.toHaveBeenCalled();
    expect(access.testText).toHaveBeenCalledWith(expect.objectContaining({ apiKey: key,
      baseUrl: 'https://generativelanguage.googleapis.com' }));
    const saved = await access.endpointConfigStore.getActiveEndpoint();
    expect(saved?.id).not.toBe(options.voice.id);
    expect(await access.secretStore.getApiKey(saved!.id)).toBe(key);
    expect(await access.endpointConfigStore.getActiveVoiceEndpoint()).toEqual(options.voice);
  });

  it('拒绝复用自定义语音密钥，手动输入文字密钥时不读取中转密钥', async () => {
    const { access, options } = await quick(true);
    const read = vi.spyOn(access.secretStore, 'getApiKey');
    await expect(configureGoogle(options, access)).rejects.toThrow('直接连接');
    expect(read).not.toHaveBeenCalled();
    expect(access.testText).not.toHaveBeenCalled();
    await configureGoogle({ ...options, credential: { key: 'text'.repeat(6) } }, access);
    expect(read).not.toHaveBeenCalledWith(options.voice.id);
    expect(await access.endpointConfigStore.getActiveVoiceEndpoint()).toEqual(options.voice);
  });

  it('联合验证遇到文字限额时不保存任何更改，仍可单独接入语音', async () => {
    const { access, options } = await quick();
    const both = { ...options, choice: 'both' as const, credential: { key: 'fresh'.repeat(6) } };
    access.testText.mockResolvedValueOnce({ ok: false, errorCode: 'RATE_LIMITED', latencyMs: 1, message: '429' });
    await expect(configureGoogle(both, access)).rejects.toThrow('文字额度');
    expect(access.onStep.mock.calls.flat()).toEqual(['voice', 'text']);
    expect(access.saveVoice).not.toHaveBeenCalled();
    expect(access.saveText).not.toHaveBeenCalled();
    await configureGoogle({ ...both, choice: 'voice' }, access);
    expect(access.testText).toHaveBeenCalledTimes(1);
    expect(access.saveVoice).toHaveBeenCalledTimes(1);
    expect(await access.endpointConfigStore.getActiveEndpoint()).toEqual(options.text);
  });

  it('验证期间取消或切换服务，迟到的结果不能写入设置', async () => {
    const { access, options, abort, settings } = await quick();
    access.testText.mockImplementationOnce(async () => {
      await settings.saveEndpointAndKey({ ...original, name: 'another' });
      return { ok: true, latencyMs: 1, message: 'OK' };
    });
    await expect(configureGoogle(options, access)).rejects.toThrow('变化');
    const text = await access.endpointConfigStore.getActiveEndpoint();
    access.testText.mockImplementationOnce(async () => {
      abort.abort();
      return { ok: true, latencyMs: 1, message: 'OK' };
    });
    await expect(configureGoogle({ ...options, text }, access)).rejects.toThrow('取消');
    expect(access.saveText).not.toHaveBeenCalled();
  });
});

describe('自定义实时语音连接', () => {
  const relay = {
    providerId: 'gemini-live', name: '语音中转', model: 'test-model', requiresApiKey: true,
    baseUrl: 'https://relay.example', wsBaseUrl: 'wss://audio.example:7443/live',
    targetChannel: 'gemini_live' as const, apiKey: 'unique-voice-credential',
  };

  it('明确填写中转目的地，显示实际接收声音和凭证的主机', async () => {
    const { settings, secretStore } = await makeSettings();
    const saved = await settings.saveVoiceEndpointConfig(relay);
    expect(saved.config.wsBaseUrl).toBe(relay.wsBaseUrl);
    expect(await secretStore.getApiKey(saved.config.id)).toBe(relay.apiKey);
    expect(liveDestination(relay.baseUrl, relay.wsBaseUrl)).toEqual({ issue: null, host: 'audio.example:7443' });
    expect(liveDestination('https://generativelanguage.googleapis.com')).toEqual({
      issue: null, host: 'generativelanguage.googleapis.com',
    });
  });

  it('缺少中转语音地址或误用 Google 默认地址时不保存，旧连接仍可用', async () => {
    const { settings, endpointConfigStore, secretStore } = await makeSettings();
    const saved = await settings.saveVoiceEndpointConfig(relay);
    for (const wsBaseUrl of ['', 'wss://generativelanguage.googleapis.com/ws/test']) {
      await expect(settings.saveVoiceEndpointConfig({ ...relay, id: saved.config.id,
        wsBaseUrl, apiKey: 'changed-credential' })).rejects.toThrow(/实时语音地址/);
    }
    expect((await endpointConfigStore.getActiveVoiceEndpoint())?.wsBaseUrl).toBe(relay.wsBaseUrl);
    expect(await secretStore.getApiKey(saved.config.id)).toBe(relay.apiKey);
    expect(liveDestination(relay.baseUrl, undefined).host).toBe('');
  });

  it('中文输入法全角分隔符有具体提示，不推测或改写主机', () => {
    expect(liveDestination('https：／／relay.example', relay.wsBaseUrl).issue).toContain('全角');
    expect(liveDestination(relay.baseUrl, 'wss://example。org/stream').host).toBe('');
  });
});

describe('OpenAI Realtime 正式语音设置', () => {
  const openAI = {
    providerId: OPENAI_REALTIME_PROVIDER_ID,
    name: 'OpenAI Realtime',
    baseUrl: 'https://voice.example:8443',
    model: OPENAI_REALTIME_MODEL,
    apiKey: 'broker-access.test',
  };

  it('保存即切换当前实时语音，且原有文字和 Gemini 配置可以继续使用', async () => {
    const { settings, endpointId, secretStore } = await makeSettings({
      platform: 'android', nativeSupportsPcmStreaming: true,
    });
    const gemini = await settings.saveVoiceEndpointConfig({
      providerId: 'gemini-live', name: 'Gemini Live', model: 'gemini-live-model',
      baseUrl: 'https://generativelanguage.googleapis.com', targetChannel: 'gemini_live', apiKey: 'gemini-test',
    });
    const saved = await settings.saveVoiceEndpointConfig({ ...openAI, id: gemini.config.id });

    expect(saved.config.id).not.toBe(gemini.config.id);
    expect(saved.capabilities).toEqual([OPENAI_REALTIME_TRANSPORT]);
    expect(saved.voicePreferences.channel).toBe(OPENAI_REALTIME_TRANSPORT);
    expect(await settings.getChannelDiagnostics()).toMatchObject({
      text: { endpointId, ready: true },
      voice: { effectiveTransport: OPENAI_REALTIME_TRANSPORT, status: 'openai_realtime_ready' },
    });
    expect(await settings.getChannelDiagnostics({ platform: 'ios' })).toMatchObject({
      voice: { effectiveTransport: null, blockedCode: 'VOICE_ENDPOINT_MISMATCH' },
    });
    expect(await secretStore.getApiKey(endpointId)).toBe('original-credential');
    expect(await secretStore.getApiKey(saved.config.id)).toBe(openAI.apiKey);
    expect(await secretStore.getApiKey(gemini.config.id)).toBe('gemini-test');
    expect((await settings.saveVoiceEndpointConfig({ id: gemini.config.id })).voicePreferences.channel).toBe('gemini_live');
    expect((await settings.saveVoiceEndpointConfig({ id: saved.config.id })).voicePreferences.channel).toBe(OPENAI_REALTIME_TRANSPORT);
  });

  it('凭证服务模式拒绝非根路径、非法主机与原始 OpenAI API Key，同时支持官方直连与自定义中转安全校验', async () => {
    const { settings, endpointConfigStore, createLLMProvider } = await makeSettings();
    for (const baseUrl of [
      'http://voice.example', 'https://%61pi.openai.com',
      'https://voice.example/v1/..', 'https://voice.example?key=fake', 'https://a@voice.example',
    ]) {
      await expect(settings.saveVoiceEndpointConfig({ ...openAI, baseUrl })).rejects.toThrow(/HTTPS|地址/);
    }
    await expect(settings.saveVoiceEndpointConfig({ ...openAI, wsBaseUrl: 'ws://voice.example/realtime' })).rejects.toThrow(/服务地址|wss:\/\//);
    await expect(settings.saveVoiceEndpointConfig({ ...openAI, wsBaseUrl: 'https://voice.example/realtime' })).rejects.toThrow('wss://');
    await expect(settings.saveVoiceEndpointConfig({ ...openAI, apiKey: 'sk-fake-api-key' })).rejects.toThrow('访问码');
    expect(await endpointConfigStore.getActiveVoiceEndpoint()).toBeNull();

    // 自托管凭证服务模式保存成功，且不能被当成文字端点激活
    const saved = await settings.saveVoiceEndpointConfig(openAI);
    await expect(settings.setActiveEndpoint(saved.config.id)).rejects.toThrow('实时语音');
    expect(await settings.testEndpointConnection({ endpointId: saved.config.id })).toMatchObject({ ok: false });
    expect(createLLMProvider).not.toHaveBeenCalled();

    // 官方直连模式与带 wss:// 的自定义中转模式均允许自带 API Key 并通过校验
    const directSaved = await settings.saveVoiceEndpointConfig({
      ...openAI,
      id: saved.config.id,
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-realtime-2.1',
      apiKey: 'sk-direct-test-key-1234',
    });
    expect(directSaved.config.model).toBe('gpt-realtime-2.1');
    expect(directSaved.voicePreferences.channel).toBe(OPENAI_REALTIME_TRANSPORT);
  });

  it('Android 与 Web（带音频桥）随当前供应商切换，无音频桥时安全拒绝建连', async () => {
    const { settings, endpointConfigStore, secretStore } = await makeSettings();
    const testFetch = vi.mocked(expoFetch);
    testFetch.mockClear();
    const audioBridge: AudioBridge = {
      supportsPcmStreaming: true, supportsTrackedPcmPlayback: true,
      startCapture: vi.fn(), startLiveCapture: vi.fn(), setMuted: vi.fn(), close: vi.fn(),
      playAudioChunk: vi.fn(), playTrackedAudioChunk: vi.fn(),
      interruptPlayback: vi.fn(), interruptPlaybackAndGetFrames: vi.fn(),
    };
    const deps = { endpointConfigStore, secretStore, offlineCoach: new LocalOfflineCoach() };
    const android = createDefaultVoiceProviderResolver({ ...deps, platform: 'android', audioBridge });
    const webNoBridge = createDefaultVoiceProviderResolver({ ...deps, platform: 'web', audioBridge: null });
    const webWithBridge = createDefaultVoiceProviderResolver({ ...deps, platform: 'web', audioBridge });
    const options = { activeEndpoint: await endpointConfigStore.getActiveEndpoint(), apiKey: 'original-credential' };

    const gemini = await settings.saveVoiceEndpointConfig({
      providerId: 'gemini-live', name: 'Gemini Live', model: 'gemini-live-model',
      baseUrl: 'https://generativelanguage.googleapis.com', targetChannel: 'gemini_live', apiKey: 'gemini-test',
    });
    expect(await android(options)).toMatchObject({ endpointId: gemini.config.id, provider: { transport: 'gemini_live' } });
    expect(testFetch).not.toHaveBeenCalled();

    const saved = await settings.saveVoiceEndpointConfig(openAI);
    await expect(webNoBridge(options)).rejects.toThrow('音频桥未就绪');
    expect(await webWithBridge(options)).toMatchObject({
      endpointId: saved.config.id,
      provider: { transport: OPENAI_REALTIME_TRANSPORT },
    });
    const unsupportedAndroid = createDefaultVoiceProviderResolver({
      ...deps, platform: 'android', audioBridge: { ...audioBridge, supportsTrackedPcmPlayback: false },
    });
    await expect(unsupportedAndroid(options)).rejects.toThrow('需要更新');
    const selected = await android(options);
    expect(selected).toMatchObject({ endpointId: saved.config.id, provider: { transport: OPENAI_REALTIME_TRANSPORT } });
    expect(testFetch).not.toHaveBeenCalled();

    testFetch.mockRejectedValueOnce(new Error('synthetic broker failure'));
    await expect(selected.provider.connect({
      systemInstruction: '测试指令', tools: [],
      onAudioOut: vi.fn(), onTranscript: vi.fn(), onToolCall: vi.fn(), onError: vi.fn(),
    })).rejects.toThrow('无法连接凭证服务');
    expect(testFetch).toHaveBeenCalledExactlyOnceWith(`${openAI.baseUrl}/v1/realtime/client-secret`, expect.objectContaining({
      method: 'POST', redirect: 'error',
      headers: { Authorization: `Bearer ${openAI.apiKey}`, Accept: 'application/json' },
    }));

    await settings.saveVoiceEndpointConfig({ id: gemini.config.id });
    expect(await android(options)).toMatchObject({ endpointId: gemini.config.id, provider: { transport: 'gemini_live' } });
  });
});

describe('目录凭证保护', () => {
  it('链接中的明文凭证和非加密站点上的认证请求不会发出', async () => {
    const fetchImpl = vi.fn();
    for (const catalogUrl of [
      'https://reader:pass@catalog.example/catalog.json',
      'https://catalog.example/?access_token=sample',
      'https://catalog.example/catalog.json?X-Goog-Signature=sample',
      'http://catalog.example/catalog.json',
    ]) {
      await expect(fetchCatalog({
        catalogUrl, authType: 'bearer', secret: 'draft-access', fetchImpl,
      })).rejects.toThrow(/凭证|HTTPS/);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('保留目录路径和非敏感的版本号', () => {
    expect(normalizeBookSourceCatalogUrl('https://books.example/reading?v=2'))
      .toBe('https://books.example/reading/catalog.json?v=2');
  });
});

describe('文字服务连接验证', () => {
  it('仅同一配置可以沿用已保存在设备中的凭证', async () => {
    const { settings, createLLMProvider, endpointId } = await makeSettings();
    for (const changes of [
      { baseUrl: 'https://other.example/v1' }, { model: 'second' }, { providerId: 'different' },
      { requiresApiKey: false }, { baseUrl: 'http://one.example/v1' },
    ]) {
      expect((await settings.testEndpointConnection({ endpointId, ...changes })).ok).toBe(false);
    }
    expect(createLLMProvider).not.toHaveBeenCalled();
    expect((await settings.testEndpointConnection({ endpointId })).ok).toBe(true);
    expect(createLLMProvider).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: original.baseUrl }), 'original-credential',
    );
  });

  it('验证失败不替换旧配置，也不写入输入的密钥', async () => {
    const { settings, createLLMProvider, testConnection, endpointId, endpointConfigStore, secretStore } = await makeSettings();
    testConnection.mockResolvedValueOnce({ ok: false, message: '额度不足', latencyMs: 12 });
    const probe = await settings.testEndpointConnection({
      ...original, baseUrl: 'https://two.example/v1', apiKey: 'draft-credential',
    });
    expect(probe.ok).toBe(false);
    expect(createLLMProvider).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: 'https://two.example/v1' }), 'draft-credential',
    );
    expect((await endpointConfigStore.getActiveEndpoint())?.baseUrl).toBe(original.baseUrl);
    expect(await secretStore.getApiKey(endpointId)).toBe('original-credential');
  });

  it('拒绝把密钥或其他参数写进普通设置中的服务地址', async () => {
    const { settings, createLLMProvider, endpointId, endpointConfigStore } = await makeSettings();
    for (const baseUrl of [
      'https://user:pass@one.example/v1', 'https://one.example?secret=sample',
      'https://one.example/v1#draft', 'https:one.example', 'http://one.example/v1',
    ]) {
      await expect(settings.saveEndpointAndKey({ ...original, baseUrl, id: endpointId })).rejects.toThrow();
      expect((await settings.testEndpointConnection({
        ...original, baseUrl, apiKey: 'test-credential',
      })).ok).toBe(false);
    }
    expect((await endpointConfigStore.getActiveEndpoint())?.id).toBe(endpointId);
    expect(createLLMProvider).not.toHaveBeenCalled();
    expect(serviceAddressIssue('wss://one.example/live', 'socket')).toBeNull();
    expect(serviceAddressIssue('wss://one.example/live?key=secret', 'socket')).toBeTruthy();
    expect(serviceAddressIssue('ws://one.example/live', 'socket')).toBeTruthy();
  });

  it('允许本机免密模型，拒绝通过明文传输密钥', async () => {
    const { settings, createLLMProvider } = await makeSettings();
    const params = {
      providerId: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'model',
      requiresApiKey: false,
    };
    expect((await settings.testEndpointConnection({ ...params, apiKey: 'token' })).ok).toBe(false);
    expect((await settings.testEndpointConnection({ ...params, apiKey: null })).ok).toBe(true);
    expect(createLLMProvider).toHaveBeenCalledTimes(1);
    expect(createLLMProvider).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'ollama', requiresApiKey: false }), null,
    );
  });
});
