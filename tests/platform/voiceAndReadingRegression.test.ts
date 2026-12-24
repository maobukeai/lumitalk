import { afterEach, expect, it, vi } from 'vitest';
import { base64ToBytes, WebMicrophoneCapture, type WebAudioContextLike } from '../../src/infrastructure/voice/webAudioBridge';
import { buildChapterNarrationBatches, requestNarration } from '../../src/infrastructure/voice/googleNarration';
import { createLiveBookReader } from '../../src/platform/liveBookReader';
import { createGoogleReader } from '../../src/platform/googleReader';
import type { BookReaderTtsBackend } from '../../src/platform/bookReaderTts';
import * as player from '../../src/platform/clipPlayer';

afterEach(() => { vi.restoreAllMocks(); });

const access = {
  endpointConfigStore: {
    getActiveVoiceEndpoint: async () => ({
      id: 'mock', providerId: 'gemini-live', name: 'mock', isActive: true,
      baseUrl: 'https://generativelanguage.googleapis.com', model: 'voice',
      updatedAt: '2026-01-01T00:00:00.000Z', requiresApiKey: true,
    }),
  },
  secretStore: { getApiKey: async () => 'mock' },
};
const text = buildChapterNarrationBatches(['晴'.repeat(120), '语'.repeat(120)], 0, 1400)[0]!.text;

async function read(reader: BookReaderTtsBackend, content = text) {
  try {
    return await new Promise<string>(resolve => reader.speak(content, {
      rate: 1, language: 'zh-CN', onDone: () => resolve('完成'), onError: resolve,
    }));
  } finally {
    reader.dispose?.();
  }
}

it('Google 整章连读在没有 Web Audio 时仍能读完两段各 120 字的内容', async () => {
  const play = vi.spyOn(player, 'playNarration').mockResolvedValue(undefined);
  const data = 'B'.repeat(6400);
  const requested: string[] = [];
  const reader = createGoogleReader({
    voice: 'Kore', mode: 'chapter',
    request: vi.fn(),
    createStreamPlayer: async () => null,
    stream: async (part, push, options) => {
      expect(options?.collectPcm).toBe(true);
      requested.push(part.text);
      push(data);
      return data;
    },
  });
  expect(await read(reader)).toBe('完成');
  expect(play).toHaveBeenCalledTimes(2);
  expect(requested.join('')).toBe(text.replace(/\s/g, ''));
  expect(requested.every(piece => piece.length <= 200)).toBe(true);
});

it.each([200, 201, 1401])('无流式通道时按接口限制顺序读取 %i 字，播完全部短片后才完成', async length => {
  const content = Array.from({ length }, (_, i) => String.fromCharCode(0x4e00 + i)).join('');
  const requested: string[] = [];
  const play = vi.fn(async () => {});
  const reader = createGoogleReader({
    voice: 'Kore', mode: 'chapter',
    request: async part => {
      expect(part.text.length).toBeLessThanOrEqual(200);
      requested.push(part.text);
      return requestNarration(access, part, async () => Response.json({
        candidates: [{ finishReason: 'STOP', content: { parts: [
          { inlineData: { data: 'AQAB'.repeat(1600), mimeType: 'audio/L16;codec=pcm;rate=24000' } },
        ] } }],
      }));
    },
    play,
  });
  expect(await read(reader, content)).toBe('完成');
  expect(play).toHaveBeenCalledTimes(Math.ceil(length / 200));
  expect(requested.join('')).toBe(content);
});

function liveReader(disconnect = false) {
  return createLiveBookReader({
    access, voice: 'Kore', mode: 'chapter',
    providerFactory: () => ({
      connect: async (cfg: { onAudioOut(chunk: string): void; onTurnComplete(): void; onError(error: Error): void }) => ({
        close: async () => {},
        sendTextTurn: () => {
          for (let i = 0; i < 30; i++) cfg.onAudioOut('A'.repeat(64000));
          if (disconnect) cfg.onError(new Error('连接已断开'));
          else cfg.onTurnComplete();
        },
      }),
    }) as never,
  });
}

it('实时连读收到 30 秒数据且报告读完时，应已将全部 30 秒交给播放器', async () => {
  const play = vi.spyOn(player, 'playNarration').mockResolvedValue(undefined);
  expect(await read(liveReader())).toBe('完成');
  const sizes = play.mock.calls.map(([pcm]) => base64ToBytes(pcm).byteLength);
  expect(sizes.reduce((sum, bytes) => sum + bytes, 0)).toBe(30 * 24000 * 2);
  expect(sizes).toEqual([1_200_000, 240_000]);
});

it('实时朗读中途断开不播放残片、不报告完成', async () => {
  const play = vi.spyOn(player, 'playNarration').mockResolvedValue(undefined);
  expect(await read(liveReader(true))).toContain('断开');
  expect(play).not.toHaveBeenCalled();
});

it('原生第一批播放时停止，后续批次和完成通知都被取消', async () => {
  const reader = liveReader();
  const play = vi.spyOn(player, 'playNarration').mockImplementation(async () => reader.stop());
  const onDone = vi.fn();
  const onError = vi.fn();
  try {
    reader.speak(text, { rate: 1, language: 'zh-CN', onDone, onError });
    await vi.waitFor(() => expect(play).toHaveBeenCalledOnce());
    expect(onDone).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  } finally {
    reader.dispose?.();
  }
});

it('Web 麦克风已获授权，但 AudioContext 初始化失败时应报错并释放轨道', async () => {
  const stop = vi.fn();
  const capture = new WebMicrophoneCapture({
    getUserMedia: async () => ({ getTracks: () => [{ stop }] }),
    audioContextFactory() { throw new Error('AudioContext unavailable'); },
  });
  await expect(capture.start(() => {})).rejects.toMatchObject({ code: 'AUDIO_UNAVAILABLE' });
  expect(stop).toHaveBeenCalledOnce();
  expect(capture.isActive).toBe(false);
});

function microphoneFixture() {
  const track = { stop: vi.fn() };
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const processor = { ...source, disconnect: vi.fn(), onaudioprocess: null };
  const gain = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  const ctx = {
    sampleRate: 16_000, currentTime: 0, state: 'suspended', destination: {},
    resume: vi.fn(async () => {}), close: vi.fn(async () => {}),
    createMediaStreamSource: vi.fn(() => source),
    createScriptProcessor: vi.fn(() => processor),
    createGain: vi.fn(() => gain),
    createBuffer: vi.fn(), createBufferSource: vi.fn(),
  } satisfies WebAudioContextLike;
  const capture = new WebMicrophoneCapture({
    getUserMedia: async () => ({ getTracks: () => [track] }),
    audioContextFactory: () => ctx,
  });
  return { capture, ctx, source, processor, gain, track };
}

it.each(['resume', 'processor', 'gain'])('Web 麦克风初始化在 %s 失败时释放已创建的节点和轨道', async stage => {
  const { capture, ctx, source, processor, gain, track } = microphoneFixture();
  const fail = () => { throw new Error(stage); };
  if (stage === 'resume') ctx.resume.mockImplementation(fail);
  if (stage === 'processor') ctx.createScriptProcessor.mockImplementation(fail);
  if (stage === 'gain') gain.connect.mockImplementation(fail);
  await expect(capture.start(vi.fn())).rejects.toMatchObject({ code: 'AUDIO_UNAVAILABLE' });
  await capture.stop();
  expect(capture.isActive).toBe(false);
  expect(track.stop).toHaveBeenCalledOnce();
  expect(ctx.close).toHaveBeenCalledOnce();
  expect(source.disconnect).toHaveBeenCalledTimes(stage === 'resume' ? 0 : 1);
  expect(processor.disconnect).toHaveBeenCalledTimes(stage === 'gain' ? 1 : 0);
  expect(gain.disconnect).toHaveBeenCalledTimes(stage === 'gain' ? 1 : 0);
  expect(processor.onaudioprocess).toBeNull();
});

it('主动取消后迟到的麦克风初始化错误不再提示，也不会重复清理资源', async () => {
  const { capture, ctx, track } = microphoneFixture();
  let rejectResume!: (reason: Error) => void;
  ctx.resume.mockImplementation(() => new Promise<void>((_, reject) => { rejectResume = reject; }));
  const pending = capture.start(vi.fn());
  await vi.waitFor(() => expect(ctx.resume).toHaveBeenCalledOnce());
  await capture.stop();
  rejectResume(new Error('cancelled'));
  const handle = await pending;
  await handle.stop();
  expect(capture.isActive).toBe(false);
  expect(track.stop).toHaveBeenCalledOnce();
  expect(ctx.close).toHaveBeenCalledOnce();
  expect(ctx.createMediaStreamSource).not.toHaveBeenCalled();
});

it('旧麦克风上下文关闭期间重新开麦，旧清理不能停止新会话', async () => {
  const { capture, ctx, track } = microphoneFixture();
  let finishClose!: () => void;
  ctx.close.mockImplementationOnce(() => new Promise<void>(done => { finishClose = done; }));
  const old = await capture.start(vi.fn());
  const stopping = capture.stop();
  const current = await capture.start(vi.fn());
  finishClose();
  await stopping;
  await old.stop();
  expect(capture.isActive).toBe(true);
  expect(track.stop).toHaveBeenCalledOnce();
  await current.stop();
  expect(capture.isActive).toBe(false);
  expect(track.stop).toHaveBeenCalledTimes(2);
});
