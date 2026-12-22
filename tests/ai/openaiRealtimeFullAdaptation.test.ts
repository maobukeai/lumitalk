import { describe, expect, it, vi } from 'vitest';
import {
  OPENAI_OFFICIAL_BASE_URL,
  OPENAI_REALTIME_MODEL,
  OPENAI_REALTIME_PROVIDER_ID,
  OPENAI_REALTIME_TRANSPORT,
  OPENAI_REALTIME_VOICE_OPTIONS,
  getOpenAIRealtimeVoiceOption,
  resolveOpenAIRealtimeVoiceId,
  type VoicePreferences,
} from '../../src/domain/types';
import { getVoicePaletteEntry } from '../../src/content/voicePalette';
import { resolveOpenAIRealtimeVoiceForScenario } from '../../src/domain/speechFormatting';
import { fetchAvailableModels, resolveOpenAIModelsUrl } from '../../src/infrastructure/ai/modelCatalog';
import { resolveChatCompletionsUrl } from '../../src/infrastructure/ai/openaiProvider';
import {
  isOpenAIRealtimeDirectEndpoint,
  openAIRealtimeDirectAddressIssue,
  openAIRealtimeEndpointIssue,
  resolveOpenAIRealtimeWsUrl,
} from '../../src/domain/serviceAddress';
import { VoicePreferencesSchema } from '../../src/domain/schemas';
import {
  checkOpenAIRealtimeConnection,
  connectOpenAIRealtime,
  type OpenAIRealtimeEvent,
  type OpenAIRealtimeWebSocket,
} from '../../src/infrastructure/voice/openaiRealtimeTransport';
import {
  requestOpenAINarration,
  streamOpenAISpeechNarration,
} from '../../src/infrastructure/voice/openaiNarration';
import {
  OPENAI_DIRECT_PRONUNCIATION_MODEL,
  requestOpenAIPronunciationFeedback,
} from '../../src/infrastructure/voice/openaiPronunciation';
import { createOpenAILiveBookReader } from '../../src/platform/openAIReader';
import {
  WebAudioBridge,
  base64ToPcm16,
  pcm16ToBase64,
} from '../../src/infrastructure/voice/webAudioBridge';
import { playNarration, type NativeClipPlayback } from '../../src/platform/clipPlayer';
import { createSettingsUseCases } from '../../src/application/settingsUseCases';
import {
  LocalEndpointConfigStore,
  MemorySecretStore,
  createMemoryKeyValueStorage,
} from '../../src/infrastructure/storage/secretStore';
import { createNodeSqliteDriver, SqliteRepository } from '../../src/infrastructure/database/sqliteRepository';
import { DatabaseSync } from 'node:sqlite';

class FakeSocket implements OpenAIRealtimeWebSocket {
  readyState = 1;
  onmessage: OpenAIRealtimeWebSocket['onmessage'] = null;
  onerror: OpenAIRealtimeWebSocket['onerror'] = null;
  onclose: OpenAIRealtimeWebSocket['onclose'] = null;
  sent: Record<string, unknown>[] = [];

  receive(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close() {
    this.readyState = 3;
    this.onclose?.();
  }
}

describe('OpenAI Realtime 全端直连/中转、10 音色、Web 音频追踪与直连朗读/发音点评', () => {
  it('1. 支持全部 10 款官方 OpenAI Realtime 音色、中文标签与 Schema 校验', () => {
    expect(OPENAI_REALTIME_VOICE_OPTIONS).toHaveLength(10);
    const ids = OPENAI_REALTIME_VOICE_OPTIONS.map((v) => v.id);
    expect(ids).toEqual([
      'marin',
      'cedar',
      'coral',
      'sage',
      'alloy',
      'ash',
      'ballad',
      'echo',
      'shimmer',
      'verse',
    ]);
    for (const id of ids) {
      expect(resolveOpenAIRealtimeVoiceId(id)).toBe(id);
      const opt = getOpenAIRealtimeVoiceOption(id);
      expect(opt.tone.length).toBeGreaterThan(0);
      expect(opt.desc.length).toBeGreaterThan(0);
      const parsed = VoicePreferencesSchema.parse({
        channel: OPENAI_REALTIME_TRANSPORT,
        openAIRealtimeVoiceId: id,
      });
      expect(parsed.openAIRealtimeVoiceId).toBe(id);
    }
    expect(resolveOpenAIRealtimeVoiceId('unknown-voice')).toBe('marin');
  });

  it('2. 官方直连（GA）与自定义中转站跳过凭证服务，并正确区分 GA 与 Beta (gpt-4o-realtime-preview) 协议', async () => {
    // 2a. 官方直连 GA 模型
    const gaSocket = new FakeSocket();
    const gaFetch = vi.fn();
    const gaWsFactory = vi.fn(() => gaSocket);
    const gaPending = checkOpenAIRealtimeConnection({
      direct: true,
      baseUrl: OPENAI_OFFICIAL_BASE_URL,
      model: 'gpt-realtime-2.1',
      apiKey: 'sk-direct-ga-key-9999',
      voice: 'coral',
      signal: new AbortController().signal,
      fetchImpl: gaFetch,
      webSocketFactory: gaWsFactory,
    });
    await vi.waitFor(() => expect(gaWsFactory).toHaveBeenCalled());
    expect(gaFetch).not.toHaveBeenCalled();
    expect(gaWsFactory).toHaveBeenCalledWith(
      'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1',
      ['realtime', 'openai-insecure-api-key.sk-direct-ga-key-9999']
    );
    gaSocket.receive({ type: 'session.created', session: { id: 'sess_ga', type: 'realtime' } });
    expect(gaSocket.sent[0]).toMatchObject({
      type: 'session.update',
      session: {
        type: 'realtime',
        audio: { output: { voice: 'coral' } },
      },
    });
    gaSocket.receive({ type: 'session.updated', session: { id: 'sess_ga', type: 'realtime' } });
    await gaPending;
    expect(gaSocket.readyState).toBe(3);

    // 2b. 自定义中转站 + Beta 模型 (gpt-4o-realtime-preview)
    const betaSocket = new FakeSocket();
    const betaWsFactory = vi.fn(() => betaSocket);
    const events: OpenAIRealtimeEvent[] = [];
    const betaPending = connectOpenAIRealtime({
      direct: true,
      baseUrl: 'https://relay.example.test/v1',
      wsBaseUrl: 'wss://relay.example.test/v1/realtime',
      model: 'gpt-4o-realtime-preview',
      apiKey: 'relay-secret-token-8888',
      voice: 'verse',
      signal: new AbortController().signal,
      webSocketFactory: betaWsFactory,
      onEvent: (ev) => events.push(ev),
    });
    await vi.waitFor(() => expect(betaWsFactory).toHaveBeenCalled());
    expect(betaWsFactory).toHaveBeenCalledWith(
      'wss://relay.example.test/v1/realtime?model=gpt-4o-realtime-preview',
      [
        'realtime',
        'openai-insecure-api-key.relay-secret-token-8888',
        'openai-beta.realtime-v1',
      ]
    );
    betaSocket.receive({ type: 'session.created', session: { id: 'sess_beta' } });
    expect(betaSocket.sent[0]).toMatchObject({
      type: 'session.update',
      session: {
        modalities: ['text', 'audio'],
        voice: 'verse',
        input_audio_format: 'pcm16',
        output_audio_format: 'pcm16',
      },
    });
    betaSocket.receive({ type: 'session.updated', session: { id: 'sess_beta' } });
    const betaConn = await betaPending;
    betaSocket.receive({ type: 'response.created', response: { id: 'resp_beta_1' } });
    betaSocket.receive({
      type: 'response.audio.delta',
      item_id: 'item_b1',
      response_id: 'resp_beta_1',
      content_index: 0,
      delta: 'AAAB',
    });
    betaSocket.receive({
      type: 'response.audio_transcript.done',
      item_id: 'item_b1',
      response_id: 'resp_beta_1',
      content_index: 0,
      transcript: '中转站兼容回复',
    });
    expect(events).toContainEqual({
      type: 'audio',
      itemId: 'item_b1',
      contentIndex: 0,
      responseId: 'resp_beta_1',
      delta: 'AAAB',
    });
    expect(events).toContainEqual({
      type: 'transcript',
      itemId: 'item_b1',
      speaker: 'assistant',
      responseId: 'resp_beta_1',
      contentIndex: 0,
      text: '中转站兼容回复',
      final: true,
    });
    betaConn.close();
  });

  it('3. 校验直连与中转边界：自定义中转缺少 wss:// 时拒绝（防密钥误发官方）', () => {
    expect(openAIRealtimeDirectAddressIssue('https://relay.example.test/v1', undefined)).toContain('wss://');
    expect(
      openAIRealtimeDirectAddressIssue(
        'https://relay.example.test/v1',
        'wss://relay.example.test/v1/realtime'
      )
    ).toBeNull();
    expect(
      isOpenAIRealtimeDirectEndpoint({
        baseUrl: OPENAI_OFFICIAL_BASE_URL,
      })
    ).toBe(true);
    expect(
      isOpenAIRealtimeDirectEndpoint({
        baseUrl: 'https://broker.example.test',
      })
    ).toBe(false);
    expect(
      resolveOpenAIRealtimeWsUrl({
        baseUrl: OPENAI_OFFICIAL_BASE_URL,
        model: 'gpt-realtime-2.1',
      })
    ).toBe('wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1');
    expect(
      openAIRealtimeEndpointIssue({
        baseUrl: OPENAI_OFFICIAL_BASE_URL,
        model: 'gpt-realtime-2.1',
        requiresApiKey: true,
        isActive: false,
      })
    ).toBeNull();
  });

  it('4. WebAudioBridge 精确追踪已播 24kHz PCM 帧数，打断时返回准确听到的帧数并清空队列', () => {
    let fakeNow = 10.0;
    const fakeCtx = {
      get currentTime() {
        return fakeNow;
      },
      state: 'running',
      destination: {},
      resume: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      createBuffer: (_channels: number, length: number) => {
        const data = new Float32Array(length);
        return {
          getChannelData: () => data,
        };
      },
      createBufferSource: () => ({
        buffer: null,
        onended: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        disconnect: vi.fn(),
      }),
    };

    const bridge = new WebAudioBridge({
      player: {
        sampleRate: 24_000,
        initialBufferLeadSec: 0,
        audioContextFactory: () => fakeCtx as unknown as never,
      },
    });
    expect(bridge.supportsPcmStreaming).toBe(true);
    expect(bridge.supportsTrackedPcmPlayback).toBe(true);

    // 写入 2 段各 2400 帧（各 0.1 秒）的 24kHz PCM
    const chunk = pcm16ToBase64(new Int16Array(2400));
    expect(bridge.playTrackedAudioChunk(chunk)).toBe(true);
    expect(bridge.playTrackedAudioChunk(chunk)).toBe(true);

    // 推进时钟 0.15 秒 -> 第 1 段全播完（2400 帧）+ 第 2 段播了一半（1200 帧）= 3600 帧
    fakeNow = 10.15;
    expect(bridge.interruptPlaybackAndGetFrames()).toBe(3600);
    // 队列已清空，再次打断返回 0
    expect(bridge.interruptPlaybackAndGetFrames()).toBe(0);
  });

  it('5. 直连模式支持 OpenAI 在线朗读与 WAV 跟读发音点评（零自建服务器依赖）', async () => {
    const socket = new FakeSocket();
    const fetchMock = vi.fn();
    const endpoint = {
      id: 'openai-direct-read',
      name: 'OpenAI Realtime',
      providerId: OPENAI_REALTIME_PROVIDER_ID,
      baseUrl: OPENAI_OFFICIAL_BASE_URL,
      model: 'gpt-realtime-2.1',
      requiresApiKey: true,
      isActive: false,
      updatedAt: '2026-12-22T00:00:00.000Z',
    };
    const prefs: VoicePreferences = {
      channel: OPENAI_REALTIME_TRANSPORT,
      voiceEndpointId: endpoint.id,
      openAIRealtimeVoiceId: 'sage',
    };
    const pendingNarration = requestOpenAINarration(
      {
        endpointConfigStore: {
          getActiveVoiceEndpoint: vi.fn(async () => endpoint),
          getVoicePreferences: vi.fn(async () => prefs),
        },
        secretStore: { getApiKey: vi.fn(async () => 'sk-direct-narration-key') },
      },
      { text: '保持冷静。', localOnly: false, signal: new AbortController().signal },
      {
        expectedEndpointId: endpoint.id,
        fetchImpl: fetchMock,
        webSocketFactory: vi.fn(() => socket),
      }
    );
    await vi.waitFor(() => expect(socket.onmessage).not.toBeNull());
    expect(fetchMock).not.toHaveBeenCalled();
    socket.receive({ type: 'session.created', session: { id: 'sess_n', type: 'realtime' } });
    expect(socket.sent[0]).toMatchObject({
      session: { audio: { output: { voice: 'sage' } } },
    });
    socket.receive({ type: 'session.updated', session: { id: 'sess_n', type: 'realtime' } });
    await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
    socket.receive({
      type: 'response.created',
      response: { id: 'resp_n1', metadata: { qingyu_request: 'narration' } },
    });
    socket.receive({
      type: 'response.output_audio.delta',
      item_id: 'item_n1',
      response_id: 'resp_n1',
      content_index: 0,
      delta: pcm16ToBase64(Int16Array.of(42, -18)),
    });
    socket.receive({
      type: 'response.output_audio.done',
      item_id: 'item_n1',
      response_id: 'resp_n1',
      content_index: 0,
    });
    socket.receive({
      type: 'response.output_audio_transcript.done',
      item_id: 'item_n1',
      response_id: 'resp_n1',
      content_index: 0,
      transcript: '保持冷静。',
    });
    socket.receive({
      type: 'response.done',
      response: { id: 'resp_n1', status: 'completed' },
    });
    expect([...base64ToPcm16(await pendingNarration)]).toEqual([42, -18]);

    // 直连发音点评（WAV 格式）
    const directPronFetch = vi.fn(async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                kind: 'suggestion',
                word: '冷静',
                focus: 'tone',
                feedback: '“冷静”两个字的声调起伏可以再清晰一点。',
              }),
            },
          },
        ],
      })
    );
    const feedback = await requestOpenAIPronunciationFeedback({
      direct: true,
      baseUrl: OPENAI_OFFICIAL_BASE_URL,
      apiKey: 'sk-direct-pron-key-1234',
      referenceText: '遇事要先保持冷静，再慢慢回应。',
      audioBase64: 'UklGRg==',
      mimeType: 'audio/wav',
      signal: new AbortController().signal,
      fetchImpl: directPronFetch,
    });
    expect(feedback).toEqual({
      kind: 'suggestion',
      word: '冷静',
      feedback: '“冷静”两个字的声调起伏可以再清晰一点。',
    });
    expect(directPronFetch).toHaveBeenCalledWith(
      'https://api.openai.com/v1/chat/completions',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer sk-direct-pron-key-1234' }),
      })
    );
  });

  it('6. 直连端点支持在设置中拉取可用模型并原地切换模型，凭证服务模式继续锁定服务端模型', async () => {
    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    await repository.initialize();
    const endpointConfigStore = new LocalEndpointConfigStore({
      storage: createMemoryKeyValueStorage(),
    });
    const secretStore = new MemorySecretStore();
    const settings = createSettingsUseCases({
      repository,
      endpointConfigStore,
      secretStore,
      voiceRuntime: { platform: 'web', nativeSupportsPcmStreaming: true },
    });

    const saved = await settings.saveVoiceEndpointConfig({
      providerId: OPENAI_REALTIME_PROVIDER_ID,
      name: 'OpenAI Realtime',
      baseUrl: OPENAI_OFFICIAL_BASE_URL,
      model: OPENAI_REALTIME_MODEL,
      targetChannel: OPENAI_REALTIME_TRANSPORT,
      apiKey: 'sk-model-switch-test-1234',
    });

    const diag = await settings.getChannelDiagnostics({ platform: 'web' });
    expect(diag.voice.status).toBe('openai_realtime_ready');
    expect(diag.voice.effectiveTransport).toBe(OPENAI_REALTIME_TRANSPORT);

    const modelsRes = await settings.listAvailableModels({
      channel: 'voice',
      endpointId: saved.config.id,
      fetchImpl: vi.fn(async () =>
        Response.json({
          data: [
            { id: 'gpt-realtime-2.1', owned_by: 'openai' },
            { id: 'gpt-realtime-2.1-mini', owned_by: 'openai' },
          ],
        })
      ),
    });
    expect(modelsRes.ok).toBe(true);
    expect(modelsRes.models.map((m) => m.id)).toContain('gpt-realtime-2.1');

    const switched = await settings.switchEndpointModel({
      endpointId: saved.config.id,
      channel: 'voice',
      model: 'gpt-realtime-2.1',
    });
    expect(switched.config.model).toBe('gpt-realtime-2.1');
  });

  it('7. 兼容二进制 UTF-8 WebSocket 帧、细化鉴权/模型错误文案，并支持 Android 直连 M4A (/v1/responses) 与根域名 URL 补全', async () => {
    // 7a. 二进制 Uint8Array 帧解码 + 鉴权错误精准中文提示
    const binSocket = new FakeSocket();
    const pending = checkOpenAIRealtimeConnection({
      direct: true,
      baseUrl: OPENAI_OFFICIAL_BASE_URL,
      model: 'gpt-realtime-2.1',
      apiKey: 'sk-bad-key-1234',
      signal: new AbortController().signal,
      webSocketFactory: () => binSocket,
    });
    await vi.waitFor(() => expect(binSocket.onmessage).not.toBeNull());
    const errBytes = new TextEncoder().encode(
      JSON.stringify({
        type: 'error',
        error: { type: 'authentication_error', code: 'invalid_api_key', message: 'Invalid API key' },
      })
    );
    binSocket.onmessage?.({ data: errBytes.buffer });
    await expect(pending).rejects.toThrow('密钥鉴权失败');

    // 7b. Android 直连 M4A 自动走 OpenAI /v1/responses audio_url，根域名 https://api.openai.com 自动补齐 /v1
    const responsesFetch = vi.fn(async () =>
      Response.json({
        output_text: JSON.stringify({
          kind: 'clear',
          word: null,
          focus: 'none',
          feedback: '咬字清晰自然，可以继续下一句。',
        }),
      })
    );
    const m4aRes = await requestOpenAIPronunciationFeedback({
      direct: true,
      baseUrl: 'https://api.openai.com',
      apiKey: 'sk-direct-m4a-key-5678',
      referenceText: '先停一秒，再慢慢说。',
      audioBase64: 'AAAAHGZ0eXA=',
      mimeType: 'audio/mp4',
      signal: new AbortController().signal,
      fetchImpl: responsesFetch,
    });
    expect(m4aRes).toEqual({
      kind: 'clear',
      feedback: '咬字清晰自然，可以继续下一句。',
    });
    expect(responsesFetch).toHaveBeenCalledWith(
      'https://api.openai.com/v1/responses',
      expect.objectContaining({ method: 'POST' })
    );

    // 7c. 根域名 https://api.openai.com 拉取模型与对话 URL 自动补齐 /v1，且 10 款音色均拥有独立配色表
    expect(resolveOpenAIModelsUrl('https://api.openai.com')).toBe('https://api.openai.com/v1/models');
    expect(resolveChatCompletionsUrl('https://api.openai.com')).toBe('https://api.openai.com/v1/chat/completions');
    for (const opt of OPENAI_REALTIME_VOICE_OPTIONS) {
      const entry = getVoicePaletteEntry(opt.label);
      expect(entry[0]).toBe(opt.tone);
    }
  });

  it('8. Web 端 OpenAI 朗读播放支持原位暂停、续播与实时变速 (playNarration onNativePlayback)', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevDocument = g.document;
    const prevAudioContext = g.AudioContext;

    let fakeNow = 0;
    const startedOffsets: number[] = [];
    const createdSources: Array<{
      playbackRate: { value: number };
      onended: (() => void) | null;
      stop: ReturnType<typeof vi.fn>;
    }> = [];

    class FakeAudioContext {
      state = 'running';
      destination = {};
      get currentTime() {
        return fakeNow;
      }
      resume = vi.fn(async () => {});
      createBuffer(_channels: number, length: number) {
        const buf = new Float32Array(length);
        return {
          copyToChannel: (src: Float32Array) => buf.set(src),
          getChannelData: () => buf,
        };
      }
      createBufferSource() {
        const src = {
          buffer: null,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          start: vi.fn((_when?: number, offset?: number) => {
            startedOffsets.push(offset ?? 0);
          }),
          stop: vi.fn(),
          disconnect: vi.fn(),
        };
        createdSources.push(src);
        return src;
      }
    }

    g.document = {};
    g.AudioContext = FakeAudioContext;
    try {
      // 2 秒的 24kHz PCM 音频
      const pcm2s = pcm16ToBase64(new Int16Array(48_000));
      let playback: NativeClipPlayback | null = null;
      const pending = playNarration(
        pcm2s,
        1.0,
        new AbortController().signal,
        (next) => {
          playback = next;
        }
      );

      await vi.waitFor(() => expect(playback).not.toBeNull());
      expect(startedOffsets).toEqual([0]);

      // 播了 0.4 秒后变速为 1.5x，再播 0.2 秒（相当于原音频 +0.3s -> 0.7s）后暂停
      fakeNow = 0.4;
      playback!.setRate(1.5);
      expect(createdSources[0]?.playbackRate.value).toBe(1.5);

      fakeNow = 0.6;
      expect(playback!.pause()).toBe(true);
      expect(createdSources[0]?.stop).toHaveBeenCalledTimes(1);

      // 原位恢复：应从 ~0.7 秒处重新启动并保持 1.5x 速率
      playback!.resume();
      expect(createdSources).toHaveLength(2);
      expect(startedOffsets[1]).toBeCloseTo(0.7, 3);
      expect(createdSources[1]?.playbackRate.value).toBe(1.5);

      // 模拟自然播完
      createdSources[1]?.onended?.();
      await pending;
      expect(playback).toBeNull();
    } finally {
      if (prevDocument === undefined) delete g.document;
      else g.document = prevDocument;
      if (prevAudioContext === undefined) delete g.AudioContext;
      else g.AudioContext = prevAudioContext;
    }
  });

  it('9. OpenAI 流式朗读 (/v1/audio/speech PCM24) 与持久 Realtime 极速连读（复用长连接 + 段落进度 + 暂停变速）', async () => {
    const endpoint = {
      id: 'openai-stream-ep',
      name: 'OpenAI Realtime',
      providerId: OPENAI_REALTIME_PROVIDER_ID,
      baseUrl: OPENAI_OFFICIAL_BASE_URL,
      model: 'gpt-realtime-2.1-mini',
      requiresApiKey: true,
      isActive: false,
      updatedAt: '2026-12-22T00:00:00.000Z',
    };
    const prefs: VoicePreferences = {
      channel: OPENAI_REALTIME_TRANSPORT,
      voiceEndpointId: endpoint.id,
      openAIRealtimeVoiceId: 'coral',
    };
    const access = {
      endpointConfigStore: {
        getActiveVoiceEndpoint: vi.fn(async () => endpoint),
        getVoicePreferences: vi.fn(async () => prefs),
      },
      secretStore: { getApiKey: vi.fn(async () => 'sk-stream-test-key-1234') },
    };

    // 9a. 流式 TTS 走 /v1/audio/speech，自动按 2 字节对齐并流式回调
    const pcmBytes = new Uint8Array(9600);
    pcmBytes[0] = 10;
    pcmBytes[1] = 20;
    const chunksOut: string[] = [];
    const speechFetch = vi.fn(async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(pcmBytes.subarray(0, 5001)); // 故意给奇数长度测字节对齐
            controller.enqueue(pcmBytes.subarray(5001));
            controller.close();
          },
        }),
        { status: 200 }
      )
    );
    const fullPcm = await streamOpenAISpeechNarration(
      access,
      { text: '整章流式朗读测试。', localOnly: false, signal: new AbortController().signal },
      (chunk) => chunksOut.push(chunk),
      { expectedEndpointId: endpoint.id, fetchImpl: speechFetch }
    );
    expect(speechFetch).toHaveBeenCalledWith(
      'https://api.openai.com/v1/audio/speech',
      expect.objectContaining({ method: 'POST' })
    );
    expect(chunksOut.length).toBeGreaterThanOrEqual(2);
    expect(base64ToPcm16(fullPcm).length).toBe(4800);

    // 9b. 持久 OpenAI Realtime 极速连读：复用同一条 WebSocket 连读两段，支持暂停/续播/变速
    const socket = new FakeSocket();
    const wsFactory = vi.fn(() => socket);
    let pausedFlag = false;
    let rateVal = 1;
    const streamPlayers: Array<{ enqueued: string[]; rate: number }> = [];
    const reader = createOpenAILiveBookReader({
      access,
      expectedEndpointId: endpoint.id,
      mode: 'chapter',
      webSocketFactory: wsFactory,
      createStreamPlayer: async (rate) => {
        rateVal = rate;
        const entry = { enqueued: [] as string[], rate };
        streamPlayers.push(entry);
        return {
          enqueue(chunk) {
            entry.enqueued.push(chunk);
            return true;
          },
          setRate(r) {
            rateVal = r;
            entry.rate = r;
          },
          pause() {
            pausedFlag = true;
            return true;
          },
          resume() {
            pausedFlag = false;
          },
          getPlayedAudioSeconds: () => 0.5,
          getReceivedAudioSeconds: () => 1.0,
          waitUntilDrained: async () => {},
          stop() {},
        };
      },
    });

    const speakOnce = (text: string) =>
      new Promise<void>((resolve, reject) => {
        reader.speak(text, {
          language: 'zh-CN',
          rate: 1.25,
          onDone: resolve,
          onError: (e) => reject(new Error(e)),
        });
      });

    const firstTurn = speakOnce('第一段正文。');
    await vi.waitFor(() => expect(wsFactory).toHaveBeenCalledTimes(1));
    socket.receive({ type: 'session.created', session: { id: 'sess_live_book', type: 'realtime' } });
    await vi.waitFor(() => expect(socket.sent.length).toBeGreaterThanOrEqual(1));
    socket.receive({ type: 'session.updated', session: { id: 'sess_live_book', type: 'realtime' } });
    await vi.waitFor(() => expect(socket.sent.length).toBeGreaterThanOrEqual(2));
    const req1 = (socket.sent[1]?.response as { metadata?: { qingyu_request?: string } })?.metadata?.qingyu_request;
    socket.receive({ type: 'response.created', response: { id: 'resp_lb_1', metadata: { qingyu_request: req1 } } });
    socket.receive({
      type: 'response.output_audio.delta',
      item_id: 'it_1',
      response_id: 'resp_lb_1',
      content_index: 0,
      delta: pcm16ToBase64(Int16Array.of(12, 34)),
    });
    expect(reader.pause?.()).toBe(true);
    expect(pausedFlag).toBe(true);
    reader.setPlaybackRate?.(1.5);
    expect(rateVal).toBe(1.5);
    reader.resume?.();
    expect(pausedFlag).toBe(false);
    socket.receive({ type: 'response.done', response: { id: 'resp_lb_1', status: 'completed' } });
    await firstTurn;

    // 第二段应复用同一条 WebSocket（wsFactory 仍只调用 1 次）
    const secondTurn = speakOnce('第二段正文。');
    await vi.waitFor(() => expect(socket.sent.length).toBeGreaterThanOrEqual(3));
    expect(wsFactory).toHaveBeenCalledTimes(1);
    const req2 = (socket.sent[2]?.response as { metadata?: { qingyu_request?: string } })?.metadata?.qingyu_request;
    socket.receive({ type: 'response.created', response: { id: 'resp_lb_2', metadata: { qingyu_request: req2 } } });
    socket.receive({
      type: 'response.output_audio.delta',
      item_id: 'it_2',
      response_id: 'resp_lb_2',
      content_index: 0,
      delta: pcm16ToBase64(Int16Array.of(56, 78)),
    });
    socket.receive({ type: 'response.done', response: { id: 'resp_lb_2', status: 'completed' } });
    await secondTurn;
    expect(streamPlayers).toHaveLength(2);
    reader.dispose?.();
  });

  it('10. OpenAI 角色自动换声、默认发音模型 gpt-audio-mini 与实时模型目录排除 whisper/translate', async () => {
    expect(OPENAI_DIRECT_PRONUNCIATION_MODEL).toBe('gpt-audio-mini');
    expect(
      resolveOpenAIRealtimeVoiceForScenario({
        preferredVoiceId: 'marin',
        autoMatchRoleVoice: true,
        scenarioRole: '强势压价的甲方采购总监',
      })
    ).toBe('ash');
    expect(
      resolveOpenAIRealtimeVoiceForScenario({
        preferredVoiceId: 'marin',
        autoMatchRoleVoice: true,
        scenarioRole: '面试官',
      })
    ).toBe('cedar');
    expect(
      resolveOpenAIRealtimeVoiceForScenario({
        preferredVoiceId: 'sage',
        autoMatchRoleVoice: false,
        scenarioRole: '强势压价的甲方采购总监',
      })
    ).toBe('sage');

    const catalog = await fetchAvailableModels({
      providerId: OPENAI_REALTIME_PROVIDER_ID,
      baseUrl: OPENAI_OFFICIAL_BASE_URL,
      apiKey: 'sk-catalog-test-1234',
      channel: 'voice',
      fetchImpl: vi.fn(async () =>
        Response.json({
          data: [
            { id: 'gpt-realtime-2.1-mini' },
            { id: 'gpt-realtime-whisper' },
            { id: 'gpt-realtime-translate' },
          ],
        })
      ),
    });
    expect(catalog.ok).toBe(true);
    const liveIds = catalog.models.filter((m) => m.supportsLive).map((m) => m.id);
    expect(liveIds).toEqual(['gpt-realtime-2.1-mini']);
  });
});
