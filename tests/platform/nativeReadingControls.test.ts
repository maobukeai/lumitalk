import { expect, it, vi } from 'vitest';
import { createLiveBookReader } from '../../src/platform/liveBookReader';
import { createBookReaderTtsController } from '../../src/platform/bookReaderTts';
import * as player from '../../src/platform/clipPlayer';

it('原生实时听书使用原播放器变速、暂停和继续，同一段不应再次请求', async () => {
  const native = { pause: vi.fn(() => true), resume: vi.fn(), setRate: vi.fn() };
  const play = vi.spyOn(player, 'playNarration').mockImplementation((_data, _rate, signal, onNativePlayback) => {
    onNativePlayback?.(native);
    return new Promise<void>(done => signal.addEventListener('abort', () => done(), { once: true }));
  });
  const request = vi.fn();
  const backend = createLiveBookReader({
    access: {
      endpointConfigStore: {
        getActiveVoiceEndpoint: async () => ({
          id: 'mock', providerId: 'gemini-live', name: 'mock', isActive: true,
          baseUrl: 'https://generativelanguage.googleapis.com', model: 'voice',
          updatedAt: '2026-01-01T00:00:00.000Z', requiresApiKey: true,
        }),
      },
      secretStore: { getApiKey: async () => 'mock' },
    },
    voice: 'Kore', mode: 'chapter',
    providerFactory: () => ({
      connect: async (cfg: { onAudioOut(chunk: string): void; onTurnComplete(): void }) => ({
        close: async () => {},
        sendTextTurn: (text: string) => {
          request(text);
          cfg.onAudioOut('A'.repeat(6400));
          cfg.onTurnComplete();
        },
      }),
    }) as never,
  });
  const controller = createBookReaderTtsController({ backend });
  try {
    controller.startParagraphs(['这是一段朗读测试。']);
    await vi.waitFor(() => expect(play).toHaveBeenCalledOnce());
    controller.setRate(1.25);
    controller.pause();
    controller.resume();
    await vi.waitFor(() => expect(native.resume.mock.calls.length > 0 || request.mock.calls.length > 1).toBe(true));
    expect({
      requests: request.mock.calls.length,
      rates: native.setRate.mock.calls,
      pauses: native.pause.mock.calls.length,
      resumes: native.resume.mock.calls.length,
    }).toEqual({ requests: 1, rates: [[1.25]], pauses: 1, resumes: 1 });
  } finally {
    controller.dispose();
    play.mockRestore();
  }
});
