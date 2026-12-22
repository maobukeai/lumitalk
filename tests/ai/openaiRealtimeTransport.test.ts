import { describe, expect, it, vi } from 'vitest';
import {
  connectOpenAIRealtime,
  type OpenAIRealtimeEvent,
  type OpenAIRealtimeWebSocket,
} from '../../src/infrastructure/voice/openaiRealtimeTransport';
import { OpenAIRealtimeVoiceProvider } from '../../src/infrastructure/voice/openaiRealtimeVoiceProvider';
import { base64ToPcm16, pcm16ToBase64 } from '../../src/infrastructure/voice/webAudioBridge';
import type { VoiceConnectConfig } from '../../src/ports/voiceProvider';
import type { OpenAIRealtimeVoiceId } from '../../src/domain/types';

class MockSocket implements OpenAIRealtimeWebSocket {
  readyState = 1;
  onmessage: OpenAIRealtimeWebSocket['onmessage'] = null;
  onerror: OpenAIRealtimeWebSocket['onerror'] = null;
  onclose: OpenAIRealtimeWebSocket['onclose'] = null;
  sent: unknown[] = [];

  receive(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }

  send(payload: string) {
    this.sent.push(JSON.parse(payload));
  }

  close() {
    this.readyState = 3;
    this.onclose?.();
  }
}

const session = { id: 'sess_test', type: 'realtime' };

function fixture(probe = false, voice?: OpenAIRealtimeVoiceId) {
  const controller = new AbortController();
  const socket = new MockSocket();
  const fetchImpl = vi.fn(async () => Response.json({
    value: 'ek_example', expires_at: Math.floor(Date.now() / 1000) + 30,
  }));
  const webSocketFactory = vi.fn(() => socket);
  const events: OpenAIRealtimeEvent[] = [];
  const pending = connectOpenAIRealtime({
    brokerUrl: 'https://broker.example.test',
    accessCode: 'service-test-code',
    signal: controller.signal,
    fetchImpl,
    webSocketFactory,
    probe,
    voice,
    onEvent: event => events.push(event),
  });
  return { controller, socket, fetchImpl, webSocketFactory, events, pending };
}

describe('OpenAI Realtime transport', () => {
  it('uses credentials only at their intended destination and waits for a matching session update', async () => {
    const { socket, fetchImpl, webSocketFactory, pending, events } = fixture();
    const ready = vi.fn();
    void pending.then(ready);
    await vi.waitFor(() => expect(webSocketFactory).toHaveBeenCalled());

    expect(fetchImpl).toHaveBeenCalledWith('https://broker.example.test/v1/realtime/client-secret', {
      method: 'POST',
      headers: { Authorization: 'Bearer service-test-code', Accept: 'application/json' },
      signal: expect.any(AbortSignal),
      redirect: 'error',
    });
    expect(webSocketFactory).toHaveBeenCalledWith(
      'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini',
      ['realtime', 'openai-insecure-api-key.ek_example'],
    );
    socket.receive({ type: 'session.created', session });
    expect(socket.sent[0]).toMatchObject({
      type: 'session.update', session: { audio: {
        input: {
          format: { type: 'audio/pcm', rate: 24_000 },
          transcription: { model: 'gpt-transcribe' },
          turn_detection: { type: 'server_vad', interrupt_response: true },
        },
        output: { format: { type: 'audio/pcm', rate: 24_000 }, voice: 'marin' },
      } },
    });
    socket.receive({ type: 'session.updated', session: { ...session, id: 'unrelated_session' } });
    await Promise.resolve();
    expect(ready).not.toHaveBeenCalled();
    socket.receive({ type: 'session.updated', session });
    const connection = await pending;
    socket.receive({ type: 'response.created', response: { id: 'response_1' } });
    socket.receive({
      type: 'response.output_audio.delta', item_id: 'item_assistant',
      response_id: 'response_1', content_index: 0, delta: 'AAA=',
    });
    socket.receive({ type: 'input_audio_buffer.speech_started', item_id: 'item_user' });
    expect(events).toEqual([
      { type: 'responseStarted', responseId: 'response_1' },
      { type: 'audio', itemId: 'item_assistant', responseId: 'response_1', contentIndex: 0, delta: 'AAA=' },
      { type: 'speechStarted', itemId: 'item_user' },
    ]);
    connection.appendAudio('AAA=');
    connection.truncateAudio('item_assistant', 0, 12.9);
    expect(socket.sent.slice(1)).toEqual([
      { type: 'input_audio_buffer.append', audio: 'AAA=' },
      { type: 'conversation.item.truncate', item_id: 'item_assistant', content_index: 0, audio_end_ms: 12 },
    ]);
    connection.close();
    expect(socket.readyState).toBe(3);
  });

  it('never sends microphone events from a connectivity probe', async () => {
    const { socket, webSocketFactory, pending } = fixture(true);
    await vi.waitFor(() => expect(webSocketFactory).toHaveBeenCalled());
    socket.receive({ type: 'session.created', session });
    socket.receive({ type: 'session.updated', session });
    const connection = await pending;
    connection.appendAudio('AAA=');
    expect(socket.sent).toHaveLength(1);
    expect(socket.sent[0]).toMatchObject({ session: { audio: { input: { transcription: null } } } });
    connection.close();
  });

  it('puts the selected voice in session setup before any audio is generated', async () => {
    const { socket, webSocketFactory, pending } = fixture(false, 'cedar');
    await vi.waitFor(() => expect(webSocketFactory).toHaveBeenCalled());
    socket.receive({ type: 'session.created', session });
    expect(socket.sent).toEqual([expect.objectContaining({
      type: 'session.update', session: expect.objectContaining({
        audio: expect.objectContaining({ output: expect.objectContaining({ voice: 'cedar' }) }),
      }),
    })]);
    socket.receive({ type: 'session.updated', session });
    (await pending).close();
  });

  it('closes and clears its listeners when aborted during setup', async () => {
    const { controller, socket, webSocketFactory, pending } = fixture();
    await vi.waitFor(() => expect(webSocketFactory).toHaveBeenCalled());
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await rejected;
    expect(socket.readyState).toBe(3);
    expect(socket.onmessage).toBeNull();
    socket.receive({ type: 'session.created', session });
    expect(socket.sent).toHaveLength(0);
  });

  it('sends no session setup after an asynchronous authorization denial', async () => {
    const socket = new MockSocket();
    let authorize: ((value: boolean) => void) | undefined;
    const beforeSendSetup = vi.fn(() => new Promise<boolean>(resolve => { authorize = resolve; }));
    const pending = connectOpenAIRealtime({
      brokerUrl: 'https://broker.example.test', accessCode: 'service-test-code', signal: new AbortController().signal,
      fetchImpl: async () => Response.json({ value: 'ek_example', expires_at: Math.floor(Date.now() / 1_000) + 30 }),
      webSocketFactory: () => socket, instructions: 'Private lesson', beforeSendSetup,
    });
    await vi.waitFor(() => expect(socket.onmessage).not.toBeNull());
    expect(beforeSendSetup).not.toHaveBeenCalled();
    socket.receive({ type: 'session.created', session });
    expect(beforeSendSetup).toHaveBeenCalledOnce();
    expect(socket.sent).toEqual([]);
    const denied = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    authorize?.(false);
    await denied;
    expect(socket.sent).toEqual([]);
    expect(socket.readyState).toBe(3);
  });

  it('rejects a broker redirect without opening the OpenAI socket', async () => {
    const webSocketFactory = vi.fn(() => new MockSocket());
    await expect(connectOpenAIRealtime({
      brokerUrl: 'https://broker.example.test',
      accessCode: 'service-test-code',
      signal: new AbortController().signal,
      fetchImpl: async () => new Response(null, {
        status: 302, headers: { Location: 'https://elsewhere.example.test' },
      }),
      webSocketFactory,
    })).rejects.toThrow('重定向');
    expect(webSocketFactory).not.toHaveBeenCalled();
  });
});

async function startVoice(config: Partial<VoiceConnectConfig> = {}, heard = vi.fn((): number | null => 0)) {
  const socket = new MockSocket();
  const callbacks = {
    onAudioOut: vi.fn(), onCaption: vi.fn(), onTranscript: vi.fn(), onError: vi.fn(),
    onToolCall: vi.fn(), onTurnComplete: vi.fn(), onInterrupted: vi.fn(), onDisconnect: vi.fn(),
  };
  const provider = new OpenAIRealtimeVoiceProvider({
    brokerUrl: 'https://broker.example.test', accessCode: 'service-test-code', interruptPlayback: heard,
    fetchImpl: async () => Response.json({ value: 'ek_example', expires_at: Math.floor(Date.now() / 1_000) + 30 }),
    webSocketFactory: () => socket,
  });
  const pending = provider.connect({ systemInstruction: 'Use our lesson plan', tools: [], ...callbacks, ...config });
  await vi.waitFor(() => expect(socket.onmessage).not.toBeNull());
  socket.receive({ type: 'session.created', session });
  await vi.waitFor(() => expect(socket.sent).toHaveLength(1));
  socket.receive({ type: 'session.updated', session });
  return { handle: await pending, callbacks, socket };
}

function audio(socket: MockSocket, responseId: string, itemId: string, frames: number) {
  socket.receive({
    type: 'response.output_audio.delta', item_id: itemId, response_id: responseId, content_index: 0,
    delta: pcm16ToBase64(new Int16Array(frames)),
  });
}

describe('OpenAI Realtime voice provider', () => {
  it('seals a completed reply and only the audible part of the barged-in reply', async () => {
    const onAssistantPlayback = vi.fn();
    const interruptPlayback = vi.fn(() => 600).mockReturnValueOnce(600).mockReturnValueOnce(120);
    const { socket, handle, callbacks } = await startVoice({ onAssistantPlayback }, interruptPlayback);
    socket.receive({ type: 'response.created', response: { id: 'r1' } });
    audio(socket, 'r1', 'a1', 480);
    socket.receive({
      type: 'response.output_audio_transcript.done', response_id: 'r1', item_id: 'a1', transcript: '完整的第一句',
    });
    socket.receive({ type: 'response.done', response: { id: 'r1', status: 'completed' } });
    expect(onAssistantPlayback).not.toHaveBeenCalled();

    socket.receive({ type: 'response.created', response: { id: 'r2' } });
    audio(socket, 'r2', 'a2', 480);
    socket.receive({
      type: 'response.output_audio_transcript.delta', response_id: 'r2', item_id: 'a2', delta: '这段转写包含未播放的文字',
    });
    socket.receive({ type: 'input_audio_buffer.speech_started', item_id: 'u1' });
    expect(onAssistantPlayback.mock.calls).toEqual([['r1', 480, false], ['r2', 120, true]]);
    expect(callbacks.onTranscript.mock.calls).toEqual([
      ['assistant', '完整的第一句', undefined, 'r1'],
      ['assistant', '语音回应（播放已中断）', undefined, 'r2'],
    ]);
    audio(socket, 'r2', 'a2', 480);
    socket.receive({ type: 'response.done', response: { id: 'r2', status: 'cancelled' } });

    socket.receive({ type: 'response.created', response: { id: 'r3' } });
    audio(socket, 'r3', 'a3', 480);
    handle.flushPending?.();
    await handle.close();
    expect(onAssistantPlayback.mock.calls).toEqual([['r1', 480, false], ['r2', 120, true], ['r3', 120, true]]);
    expect(interruptPlayback).toHaveBeenCalledTimes(2);
  });

  it('sends the lesson, resamples microphone PCM, clears mute, and greets without a fake user turn', async () => {
    const { socket, handle, callbacks } = await startVoice();
    expect(handle.transport).toBe('openai_realtime');
    expect(socket.sent[0]).toMatchObject({ type: 'session.update', session: { instructions: 'Use our lesson plan' } });
    handle.sendAudioChunk(pcm16ToBase64(Int16Array.of(0, 300)), 'audio/pcm');
    handle.sendAudioChunk(pcm16ToBase64(Int16Array.of(600)), 'audio/pcm');
    handle.endAudioStream?.();
    handle.sendAudioChunk(pcm16ToBase64(Int16Array.of(900)), 'audio/pcm');
    const sent = socket.sent.slice(1) as Array<{ type: string; audio?: string }>;
    expect(sent.map(event => event.type)).toEqual([
      'input_audio_buffer.append', 'input_audio_buffer.append', 'input_audio_buffer.clear', 'input_audio_buffer.append',
    ]);
    expect(sent.filter(event => event.audio).map(event => [...base64ToPcm16(event.audio!)])).toEqual([
      [0, 200], [400, 600], [900],
    ]);
    handle.greet?.();
    handle.greet?.();
    await vi.waitFor(() => expect(socket.sent.at(-1)).toMatchObject({
      type: 'response.create', response: { instructions: expect.stringContaining('Use our lesson plan') },
    }));
    expect(callbacks.onTranscript).not.toHaveBeenCalled();
    await handle.sendTextTurn?.(' 你好 ');
    expect(socket.sent).toContainEqual({
      type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '你好' }] },
    });
    expect(callbacks.onTranscript).toHaveBeenCalledExactlyOnceWith('user', '你好', 'typed');
    await handle.close();
    expect(socket.readyState).toBe(3);
  });

  it('truncates from measured queue offsets and suppresses later audio and captions from the interrupted response', async () => {
    const interruptPlayback = vi.fn(() => 600);
    const { socket, handle, callbacks } = await startVoice({}, interruptPlayback);
    socket.receive({ type: 'response.created', response: { id: 'r1' } });
    audio(socket, 'r1', 'a1', 480);
    socket.receive({ type: 'response.done', response: { id: 'r1', status: 'completed' } });
    socket.receive({ type: 'response.created', response: { id: 'r2' } });
    audio(socket, 'r2', 'a2', 480);
    socket.receive({ type: 'input_audio_buffer.speech_started', item_id: 'u1' });
    audio(socket, 'r2', 'a2', 480);
    audio(socket, 'r2', 'a3', 480);
    socket.receive({ type: 'response.output_audio_transcript.done', response_id: 'r2', item_id: 'a2', transcript: 'Late caption' });
    socket.receive({ type: 'response.done', response: { id: 'r2', status: 'cancelled' } });
    socket.receive({ type: 'response.created', response: { id: 'r3' } });
    audio(socket, 'r3', 'a4', 480);
    expect(callbacks.onAudioOut).toHaveBeenCalledTimes(3);
    expect(callbacks.onTranscript).not.toHaveBeenCalled();
    expect(callbacks.onInterrupted).toHaveBeenCalledOnce();
    expect(interruptPlayback).toHaveBeenCalledOnce();
    expect(socket.sent.slice(1)).toEqual([
      { type: 'conversation.item.truncate', item_id: 'a2', content_index: 0, audio_end_ms: 5 },
      { type: 'conversation.item.truncate', item_id: 'a3', content_index: 0, audio_end_ms: 0 },
    ]);
    await handle.close();
  });

  it('ends the socket when playback progress is unavailable without claiming a truncate point', async () => {
    const onAssistantPlayback = vi.fn();
    const { socket, callbacks } = await startVoice({ onAssistantPlayback }, vi.fn(() => null));
    socket.receive({ type: 'response.created', response: { id: 'r1' } });
    audio(socket, 'r1', 'a1', 480);
    socket.receive({ type: 'input_audio_buffer.speech_started', item_id: 'u1' });
    expect(socket.sent).toHaveLength(1);
    expect(socket.readyState).toBe(3);
    expect(callbacks.onDisconnect).toHaveBeenCalledOnce();
    expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'OPENAI_PLAYBACK_POSITION_UNKNOWN' }));
    expect(onAssistantPlayback).toHaveBeenCalledExactlyOnceWith('r1', 0, true);
    expect(callbacks.onTranscript).not.toHaveBeenCalled();
  });

  it('emits one final transcript per user item and assistant response', async () => {
    const { socket, handle, callbacks } = await startVoice();
    socket.receive({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'u1', delta: '想了解' });
    const userFinal = { type: 'conversation.item.input_audio_transcription.completed', item_id: 'u1', transcript: '想了解原理' };
    socket.receive(userFinal);
    socket.receive(userFinal);
    socket.receive({ type: 'response.created', response: { id: 'r1' } });
    socket.receive({ type: 'response.output_audio_transcript.delta', response_id: 'r1', item_id: 'a1', delta: '先说' });
    socket.receive({ type: 'response.output_audio_transcript.done', response_id: 'r1', item_id: 'a1', transcript: '先说背景' });
    expect(callbacks.onTranscript.mock.calls).toEqual([['user', '想了解原理']]);
    socket.receive({ type: 'response.done', response: { id: 'r1', status: 'completed' } });
    handle.flushPending?.();
    await handle.close();
    expect(callbacks.onCaption.mock.calls).toEqual([['user', '想了解'], ['assistant', '先说'], ['assistant', '先说背景']]);
    expect(callbacks.onTranscript.mock.calls).toEqual([['user', '想了解原理'], ['assistant', '先说背景']]);
    expect(callbacks.onTurnComplete).toHaveBeenCalledOnce();
  });

  it('runs only completed declared tool calls and checks current authorization before sending the batch', async () => {
    const beforeFollowUpRequest = vi.fn(() => true);
    const { socket, handle, callbacks } = await startVoice({
      beforeFollowUpRequest,
      tools: [{ name: 'search_knowledge_base', description: 'Local search', parameters: { type: 'object' } }],
    });
    expect(socket.sent[0]).toMatchObject({ session: { tools: [{ type: 'function', name: 'search_knowledge_base' }] } });
    const first = { type: 'function_call', id: 'f1', call_id: 'c1', name: 'search_knowledge_base', arguments: '{"query":"甲"}' };
    const second = { ...first, id: 'f2', call_id: 'c2', arguments: '{"query":"乙"}' };
    socket.receive({ type: 'response.created', response: { id: 'r1' } });
    socket.receive({ ...first, type: 'response.function_call_arguments.done', response_id: 'r1', item_id: 'f1' });
    expect(callbacks.onToolCall).not.toHaveBeenCalled();
    socket.receive({ type: 'response.done', response: { id: 'r1', status: 'completed', output: [first, second] } });
    expect(callbacks.onToolCall.mock.calls).toEqual([
      [{ id: 'c1', name: 'search_knowledge_base', args: { query: '甲' } }],
      [{ id: 'c2', name: 'search_knowledge_base', args: { query: '乙' } }],
    ]);
    handle.sendToolResponse('c1', 'search_knowledge_base', { answer: '甲' });
    expect(beforeFollowUpRequest).not.toHaveBeenCalled();
    handle.sendToolResponse('c2', 'search_knowledge_base', { answer: '乙' });
    await vi.waitFor(() => expect(socket.sent).toHaveLength(4));
    expect(socket.sent.slice(1)).toEqual([
      { type: 'conversation.item.create', item: { type: 'function_call_output', call_id: 'c1', output: '{"answer":"甲"}' } },
      { type: 'conversation.item.create', item: { type: 'function_call_output', call_id: 'c2', output: '{"answer":"乙"}' } },
      { type: 'response.create', response: { metadata: { qingyu_request: '1' } } },
    ]);
    expect(beforeFollowUpRequest).toHaveBeenCalledOnce();
    socket.receive({ type: 'response.created', response: { id: 'r2', metadata: { qingyu_request: '1' } } });
    socket.receive({ type: 'response.done', response: { id: 'r2', status: 'completed', output: [first] } });
    beforeFollowUpRequest.mockReturnValue(false);
    handle.sendToolResponse('c1', 'search_knowledge_base', { answer: 'Revoked data' });
    await vi.waitFor(() => expect(socket.readyState).toBe(3));
    expect(socket.sent).toHaveLength(4);
  });
});
