import { describe, expect, it, vi } from 'vitest';
import { RealtimePcmUpsampler, startOpenAIAndroidCheck } from '../../src/application/openAIAndroidVoiceCheck';
import { connectOpenAIRealtime, type OpenAIRealtimeEvent } from '../../src/infrastructure/voice/openaiRealtimeTransport';
import { base64ToPcm16, pcm16ToBase64 } from '../../src/infrastructure/voice/webAudioBridge';
import type { LivePcmModule } from '../../src/platform/livePcm';

vi.mock('expo/fetch', () => ({ fetch: vi.fn() }));
vi.mock('../../src/infrastructure/voice/openaiRealtimeTransport', () => ({ connectOpenAIRealtime: vi.fn() }));

describe('Android OpenAI voice check', () => {
  it('continues 16→24 kHz interpolation across arbitrarily split microphone packets', () => {
    const tone = Int16Array.from([0, 300, 600, 900, 1200]);
    const onePacket = new RealtimePcmUpsampler().convert(tone);
    const stream = new RealtimePcmUpsampler();
    const split = [tone.subarray(0, 1), tone.subarray(1, 3), tone.subarray(3)]
      .flatMap((packet) => Array.from(stream.convert(packet)));
    expect(Array.from(onePacket)).toEqual([0, 200, 400, 600, 800, 1000, 1200]);
    expect(split).toEqual(Array.from(onePacket));
  });

  it('archives only played assistant frames, truncates the right item, and ignores late audio', async () => {
    let received: ((event: OpenAIRealtimeEvent) => void) | undefined;
    const connection = {
      appendAudio: vi.fn(), clearInputAudio: vi.fn(), sendText: vi.fn(), createResponse: vi.fn(),
      cancelResponse: vi.fn(), sendToolOutput: vi.fn(), deleteItem: vi.fn(), truncateAudio: vi.fn(), close: vi.fn(),
    };
    vi.mocked(connectOpenAIRealtime).mockImplementationOnce(async (options) => {
      received = options.onEvent;
      return connection;
    });

    const listeners = new Map<Parameters<LivePcmModule['addListener']>[0],
      Parameters<LivePcmModule['addListener']>[1]>();
    const native = {
      startInput: vi.fn(async (_id: number) => {}), stopInput: vi.fn(async () => {}),
      enqueue: vi.fn(), interrupt: vi.fn(), close: vi.fn(async () => {}),
      enqueueTracked: vi.fn(() => true), playedFrames: vi.fn(() => 0),
      interruptAndGetPlayedFrames: vi.fn().mockReturnValueOnce(240).mockReturnValueOnce(480),
      addListener: vi.fn<LivePcmModule['addListener']>((name, handler) => {
        listeners.set(name, handler);
        return { remove: () => { listeners.delete(name); } };
      }),
    } satisfies LivePcmModule;
    const ended = vi.fn();
    const interrupted = vi.fn();
    const call = await startOpenAIAndroidCheck({
      brokerUrl: 'https://voice.example.com', accessCode: 'test-service-access',
      audio: native, signal: new AbortController().signal,
      onRoute: vi.fn(), onInterrupt: interrupted, onTranscript: vi.fn(), onFinish: ended,
    });
    const id = native.startInput.mock.calls[0]![0];
    listeners.get('onPcm')?.({ id, data: pcm16ToBase64(Int16Array.of(25, 50, 75)) });
    const first = pcm16ToBase64(new Int16Array(600).fill(100));
    const second = pcm16ToBase64(new Int16Array(480).fill(200));
    received?.({ type: 'responseStarted', responseId: 'r1' });
    received?.({ type: 'audio', itemId: 'i1', contentIndex: 0, responseId: 'r1', delta: first });
    received?.({ type: 'speechStarted', itemId: 'u2' });
    received?.({ type: 'audio', itemId: 'i1', contentIndex: 0, responseId: 'r1', delta: first });
    received?.({ type: 'responseDone', responseId: 'r1', status: 'cancelled' });
    received?.({ type: 'responseStarted', responseId: 'r2' });
    received?.({ type: 'audio', itemId: 'i2', contentIndex: 0, responseId: 'r2', delta: second });
    await call.finish();

    expect(connection.truncateAudio).toHaveBeenCalledExactlyOnceWith('i1', 0, 10);
    expect(connection.appendAudio).toHaveBeenCalledOnce();
    expect(native.enqueueTracked.mock.calls).toHaveLength(2);
    expect(native.close).toHaveBeenCalledExactlyOnceWith(id);
    expect(interrupted).toHaveBeenCalledOnce();
    const wav = ended.mock.calls[0]?.[0];
    const replay = base64ToPcm16(wav.assistantUri.split(',')[1]).subarray(22);
    expect(replay).toHaveLength(720);
    expect(replay.subarray(0, 240).every((sample) => sample === 100)).toBe(true);
    expect(replay.subarray(240).every((sample) => sample === 200)).toBe(true);
  });
});
