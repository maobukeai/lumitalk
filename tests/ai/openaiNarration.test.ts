import { describe, expect, it, vi } from 'vitest';
import {
  OPENAI_NARRATION_MAX_CHARS,
  requestOpenAINarration,
  splitOpenAINarration,
  streamOpenAISpeechNarration,
} from '../../src/infrastructure/voice/openaiNarration';
import type { OpenAIRealtimeWebSocket } from '../../src/infrastructure/voice/openaiRealtimeTransport';
import { base64ToBytes, base64ToPcm16, pcm16ToBase64 } from '../../src/infrastructure/voice/webAudioBridge';
import { createOpenAILiveBookReader, createOpenAIReader, createOpenAIStreamBookReader } from '../../src/platform/openAIReader';
import { createBookReaderTtsController } from '../../src/platform/bookReaderTts';
import type { playNarration } from '../../src/platform/clipPlayer';
import { OPENAI_OFFICIAL_BASE_URL, OPENAI_REALTIME_MODEL, type VoicePreferences } from '../../src/domain/types';

class Socket implements OpenAIRealtimeWebSocket {
  readyState = 1;
  onmessage: OpenAIRealtimeWebSocket['onmessage'] = null;
  onerror: OpenAIRealtimeWebSocket['onerror'] = null;
  onclose: OpenAIRealtimeWebSocket['onclose'] = null;
  sent: Record<string, unknown>[] = [];
  send(payload: string) { this.sent.push(JSON.parse(payload)); }
  close() { this.readyState = 3; }
  receive(event: unknown) { this.onmessage?.({ data: JSON.stringify(event) }); }
}

const session = { id: 'sess_book', type: 'realtime' };
const part = { item_id: 'item_1', response_id: 'response_1', content_index: 0 };
const original = '晴语，ＡＢＣ。';

function fixture() {
  const endpoint = {
    id: 'openai-narration',
    name: 'OpenAI voice',
    providerId: 'openai-realtime',
    baseUrl: 'https://broker.example.test',
    model: OPENAI_REALTIME_MODEL,
    requiresApiKey: true,
    isActive: false,
    updatedAt: '2026-12-22T00:00:00.000Z',
  };
  const prefs: VoicePreferences = { channel: 'openai_realtime', voiceEndpointId: endpoint.id };
  const access = {
    endpointConfigStore: {
      getActiveVoiceEndpoint: vi.fn(async () => endpoint),
      getVoicePreferences: vi.fn(async () => prefs),
    },
    secretStore: { getApiKey: vi.fn(async () => 'service-test-code') },
  };
  const socket = new Socket();
  const controller = new AbortController();
  const options = {
    expectedEndpointId: endpoint.id,
    beforeSend: vi.fn(() => true),
    fetchImpl: vi.fn(async () => Response.json({
      value: 'ek_example', expires_at: Math.floor(Date.now() / 1000) + 30,
    })),
    webSocketFactory: vi.fn(() => socket),
  };
  return { controller, socket, access, options, prefs, endpoint };
}

async function configure(socket: Socket) {
  await vi.waitFor(() => expect(socket.onmessage).not.toBeNull());
  socket.receive({ type: 'session.created', session });
  socket.receive({ type: 'session.updated', session });
}

function begin(socket: Socket) {
  socket.receive({
    type: 'response.created', response: { id: 'response_1', metadata: { qingyu_request: 'narration' } },
  });
}

function sendAudio(socket: Socket, sample: number) {
  socket.receive({ type: 'response.output_audio.delta', ...part, delta: pcm16ToBase64(Int16Array.of(sample)) });
}

function complete(socket: Socket, transcript: string, status = 'completed') {
  socket.receive({ type: 'response.output_audio.done', ...part });
  socket.receive({ type: 'response.output_audio_transcript.done', ...part, transcript });
  socket.receive({ type: 'response.done', response: { id: part.response_id, status } });
}

describe('OpenAI book narration', () => {
  it('原生 HTTP 连读逐段收齐超过 25 秒的数据，保留跨包拆开的最后一个采样', async () => {
    const { access, endpoint, options } = fixture();
    endpoint.baseUrl = OPENAI_OFFICIAL_BASE_URL;
    access.secretStore.getApiKey.mockResolvedValue('sk-stream-test-key-1234');
    const fetchImpl = vi.fn(async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(1_200_001));
        controller.enqueue(new Uint8Array(1));
        controller.close();
      },
    })));
    const play = vi.fn<typeof playNarration>(async () => {});
    const reader = createOpenAIStreamBookReader({
      access, ...options, mode: 'chapter', fetchImpl, play,
    });
    try {
      await new Promise<void>((onDone, onError) => reader.speak('晴'.repeat(201), {
        language: 'zh-CN', rate: 1, onDone, onError,
      }));
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(play.mock.calls.map(([data]) => base64ToBytes(data).byteLength)).toEqual([1_200_002, 1_200_002]);
    } finally {
      reader.dispose?.();
    }
  });

  it('HTTP 流以半个采样结束时报告失败', async () => {
    const { access, endpoint, options, controller } = fixture();
    endpoint.baseUrl = OPENAI_OFFICIAL_BASE_URL;
    access.secretStore.getApiKey.mockResolvedValue('sk-stream-test-key-1234');
    await expect(streamOpenAISpeechNarration(
      access, { text: original, signal: controller.signal, localOnly: false }, vi.fn(),
      { ...options, fetchImpl: async () => new Response(new Uint8Array(4801)) },
    )).rejects.toThrow('未返回完整朗读');
  });

  it('Realtime 流式回退缓存 30 秒完整声音', async () => {
    const { socket, access, options, controller } = fixture();
    const pending = streamOpenAISpeechNarration(
      access, { text: original, signal: controller.signal, localOnly: false }, vi.fn(), options,
    );
    await configure(socket);
    await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
    begin(socket);
    for (let i = 0; i < 30; i++) {
      socket.receive({ type: 'response.output_audio.delta', ...part, delta: 'A'.repeat(64_000) });
    }
    complete(socket, original);
    expect(base64ToBytes(await pending).byteLength).toBe(1_440_000);
  });

  it('原生 Live 顺序播放大包，改速和暂停继续不再请求，最后一批播完前不报告完成', async () => {
    const { socket, access, options } = fixture();
    const native = { pause: vi.fn(() => true), resume: vi.fn(), setRate: vi.fn() };
    let release!: () => void;
    const play = vi.fn<typeof playNarration>((_pcm, _rate, _signal, onPlayback) => {
      onPlayback?.(native);
      return new Promise<void>(resolve => { release = resolve; });
    });
    const reader = createOpenAILiveBookReader({ access, ...options, mode: 'chapter', play });
    const onDone = vi.fn();
    const onError = vi.fn();
    try {
      reader.speak(original, { rate: 1, language: 'zh-CN', onDone, onError });
      await configure(socket);
      await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
      const { metadata } = socket.sent[1]!.response as { metadata: object };
      socket.receive({ type: 'response.created', response: { id: part.response_id, metadata } });
      socket.receive({ type: 'response.output_audio.delta', ...part, delta: 'A'.repeat(1_600_008) });
      sendAudio(socket, 53);
      complete(socket, original);
      await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
      reader.setPlaybackRate?.(1.25);
      expect(reader.pause?.()).toBe(true);
      reader.resume?.();
      expect(native.setRate).toHaveBeenCalledWith(1.25);
      expect(native.resume).toHaveBeenCalledOnce();
      release();
      await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
      expect(play.mock.calls.map(([pcm, rate]) => [base64ToBytes(pcm).byteLength, rate]))
        .toEqual([[1_200_000, 1], [8, 1.25]]);
      expect(base64ToPcm16(play.mock.calls[1]![0]).at(-1)).toBe(53);
      expect(onDone).not.toHaveBeenCalled();
      release();
      await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
      expect(onError).not.toHaveBeenCalled();
      expect(socket.sent).toHaveLength(2);
    } finally {
      reader.dispose?.();
    }
  });

  it('uses a dedicated text-only turn and releases only completed, transcript-matched PCM', async () => {
    const { socket, access, options, controller } = fixture();
    const pending = requestOpenAINarration(access, { text: original, localOnly: false, signal: controller.signal }, options);
    await configure(socket);
    await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
    expect(socket.sent[0]).toMatchObject({
      type: 'session.update',
      session: { tools: [], tool_choice: 'none', audio: { input: { transcription: null, turn_detection: null } } },
    });
    expect(socket.sent[1]).toEqual({
      type: 'response.create', response: {
        conversation: 'none', metadata: { qingyu_request: 'narration' },
        input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: original }] }],
        output_modalities: ['audio'], tools: [], tool_choice: 'none',
      },
    });
    const available = vi.fn();
    void pending.then(available);
    begin(socket);
    socket.receive({ type: 'response.output_audio.delta', ...part, response_id: 'unrelated', delta: 'AAAA' });
    sendAudio(socket, 53);
    socket.receive({ type: 'response.output_audio_transcript.delta', ...part, delta: '晴语' });
    sendAudio(socket, -19);
    socket.receive({ type: 'response.output_audio_transcript.delta', ...part, delta: ' ABC' });
    await Promise.resolve();
    expect(available).not.toHaveBeenCalled();
    complete(socket, '晴语。ABC！');
    expect([...base64ToPcm16(await pending)]).toEqual([53, -19]);
    expect(socket.readyState).toBe(3);
    expect(options.fetchImpl.mock.calls[0]).toEqual([
      'https://broker.example.test/v1/realtime/client-secret',
      expect.objectContaining({ redirect: 'error', headers: { Authorization: 'Bearer service-test-code', Accept: 'application/json' } }),
    ]);
  });

  it.each([
    ['天气晴好，ABC。', 'completed', '与原文不一致'],
    ['晴语，ABC。', 'incomplete', '未返回完整朗读'],
  ])('passes unverified output to the reader error callback instead of playing it', async (transcript, status, error) => {
    const { socket, access, options } = fixture();
    const play = vi.fn(async () => {});
    const reader = createOpenAIReader({ access, ...options, play });
    const onError = vi.fn();
    const onDone = vi.fn();
    reader.speak(original, { language: 'zh-CN', rate: 1, onError, onDone });
    await configure(socket);
    await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
    begin(socket);
    sendAudio(socket, 53);
    complete(socket, transcript, status);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.stringContaining(error)));
    expect(play).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
    expect(socket.readyState).toBe(3);
    reader.dispose?.();
  });

  it.each([undefined, 'marin'] as const)(
    'uses the saved voice unless a candidate is explicitly requested (%s)',
    async previewVoice => {
      const { socket, access, options, prefs, controller } = fixture();
      prefs.openAIRealtimeVoiceId = 'cedar';
      const pending = requestOpenAINarration(access, {
        text: original, localOnly: false, signal: controller.signal,
      }, { ...options, voice: previewVoice });
      await configure(socket);
      await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
      expect(socket.sent[0]).toMatchObject({
        session: { audio: { output: { voice: previewVoice ?? 'cedar' } } },
      });
      begin(socket);
      sendAudio(socket, 53);
      complete(socket, original);
      expect([...base64ToPcm16(await pending)]).toEqual([53]);
      expect(prefs.openAIRealtimeVoiceId).toBe('cedar');
    },
  );

  it('resumes the verified clip in place, then preserves the original paragraph index when the next clip fails', async () => {
    const { socket, access, options } = fixture();
    const secondSocket = new Socket();
    options.webSocketFactory.mockReturnValueOnce(socket).mockReturnValueOnce(secondSocket);
    const playback = { pause: vi.fn(() => true), resume: vi.fn(), setRate: vi.fn() };
    let finishClip: () => void = () => {};
    const play = vi.fn<typeof playNarration>((_pcm, _rate, _signal, onPlayback) => new Promise<void>(resolve => {
      finishClip = resolve;
      onPlayback?.(playback);
    }));
    const backend = createOpenAIReader({ access, ...options, play });
    const controller = createBookReaderTtsController({ backend });
    const indices: number[] = [];
    const failures: number[] = [];
    controller.startParagraphs([original, '第二段原文。'], {
      onParagraphChange: index => indices.push(index),
      onError: () => failures.push(controller.getSnapshot().currentIndex),
    });

    await configure(socket);
    await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
    begin(socket);
    sendAudio(socket, 53);
    complete(socket, original);
    await vi.waitFor(() => expect(play).toHaveBeenCalledOnce());

    controller.pause();
    expect(controller.getSnapshot()).toMatchObject({ state: 'paused', currentIndex: 0 });
    controller.setRate(1.25);
    expect(playback.setRate).toHaveBeenCalledWith(1.25);
    controller.resume();
    expect(playback.pause).toHaveBeenCalledOnce();
    expect(playback.resume).toHaveBeenCalledOnce();
    expect(options.fetchImpl).toHaveBeenCalledOnce();
    expect(indices).toEqual([0]);

    finishClip();
    await configure(secondSocket);
    await vi.waitFor(() => expect(secondSocket.sent).toHaveLength(2));
    expect(secondSocket.sent[1]).toMatchObject({
      response: { input: [{ content: [{ text: '第二段原文。' }] }] },
    });
    begin(secondSocket);
    sendAudio(secondSocket, 53);
    complete(secondSocket, '错误朗读。');
    await vi.waitFor(() => expect(failures).toEqual([1]));
    expect(indices).toEqual([0, 1]);
    expect(play).toHaveBeenCalledOnce();
    controller.dispose();
  });

  it('cancels in-flight audio and drops all late events on abort', async () => {
    const { socket, access, options, controller } = fixture();
    const pending = requestOpenAINarration(access, { text: original, localOnly: false, signal: controller.signal }, options);
    const aborted = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await configure(socket);
    await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
    begin(socket);
    sendAudio(socket, 53);
    controller.abort();
    await aborted;
    expect(socket.sent.at(-1)).toEqual({ type: 'response.cancel', response_id: part.response_id });
    expect(socket.readyState).toBe(3);
    expect(socket.onmessage).toBeNull();
  });

  it('rejects omission of a percentage marker even when every digit matches', async () => {
    const { socket, access, options, controller } = fixture();
    const pending = requestOpenAINarration(access, {
      text: '增长 3.5％。', localOnly: false, signal: controller.signal,
    }, options);
    const rejected = expect(pending).rejects.toThrow('与原文不一致');
    await configure(socket);
    await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
    begin(socket);
    sendAudio(socket, 53);
    complete(socket, '增长 3.5。');
    await rejected;
  });

  it('makes no credential or endpoint reads for local-only, unapproved or oversized text', async () => {
    const { access, options, controller: { signal } } = fixture();
    await expect(requestOpenAINarration(access, { text: original, localOnly: true, signal }, options)).rejects.toThrow('仅本机');
    await expect(requestOpenAINarration(access, {
      text: '字'.repeat(OPENAI_NARRATION_MAX_CHARS + 1), localOnly: false, signal,
    }, options)).rejects.toThrow('一小段');
    options.beforeSend.mockReturnValue(false);
    await expect(requestOpenAINarration(access, { text: original, localOnly: false, signal }, options)).rejects.toThrow('权限');
    expect(access.endpointConfigStore.getActiveVoiceEndpoint).not.toHaveBeenCalled();
    expect(access.secretStore.getApiKey).not.toHaveBeenCalled();
    expect(options.fetchImpl).not.toHaveBeenCalled();
  });

  it('suppresses source transmission after the selected provider changes during setup', async () => {
    const { socket, access, options, prefs, controller: { signal } } = fixture();
    const pending = requestOpenAINarration(access, { text: original, localOnly: false, signal }, options);
    const changed = expect(pending).rejects.toThrow('绑定 OpenAI Realtime');
    await vi.waitFor(() => expect(socket.onmessage).not.toBeNull());
    prefs.channel = 'device_speech';
    await configure(socket);
    await changed;
    expect(socket.sent).toHaveLength(1);
    expect(JSON.stringify(socket.sent)).not.toContain(original);
    expect(socket.readyState).toBe(3);
  });

  it('splits at a sentence when possible and keeps supplementary characters intact', () => {
    const text = '字'.repeat(108) + '。' + '晴'.repeat(199) + '𠮷尾';
    const pieces = splitOpenAINarration(text);
    expect(pieces).toEqual(['字'.repeat(108) + '。', '晴'.repeat(199), '𠮷尾']);
    expect(pieces.join('')).toBe(text);
    expect(pieces.every(piece => piece.length <= OPENAI_NARRATION_MAX_CHARS)).toBe(true);
  });
});
