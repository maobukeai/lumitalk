import { createRequire, Module } from 'node:module';
import { describe, it, expect, vi } from 'vitest';
import { createGoogleReader } from '../../src/platform/googleReader';
import { createLiveBookReader } from '../../src/platform/liveBookReader';
import { createBookReaderTtsController } from '../../src/platform/bookReaderTts';
import {
  createStreamingPcm24Player,
  playClip,
  type NativeClipPlayback,
  type StreamingPcm24Player,
} from '../../src/platform/clipPlayer';
import {
  buildChapterNarrationBatches,
  narrationPieces,
  requestNarration,
  resetNarrationModelCooldownsForTests,
  resolveChapterBatchParagraphIndex,
  streamNarration,
  type NarrationPart,
  NARRATION_PRIVATE,
  NARRATION_SETUP,
} from '../../src/infrastructure/voice/googleNarration';
import { speakCleanChunkedText } from '../../src/platform/ttsEngine';
import type { EndpointConfig } from '../../src/domain/types';

const endpoint: EndpointConfig = {
  id: 'voice01', providerId: 'gemini-live', name: '语音', isActive: true,
  baseUrl: 'https://generativelanguage.googleapis.com', model: 'voice',
  updatedAt: '2026-03-01T00:00:00.000Z', requiresApiKey: true,
};
function access(config: EndpointConfig | null = endpoint) {
  return {
    endpointConfigStore: { getActiveVoiceEndpoint: vi.fn(async () => config) },
    secretStore: { getApiKey: vi.fn(async () => 'test-only-credential') },
  };
}
const part = (): NarrationPart => ({
  text: '我喜欢在清晨读书。', localOnly: false, signal: new AbortController().signal, voice: 'Kore',
});
const pcm = 'AQAB'.repeat(1600);
function audioResponse(data = pcm, mimeType = 'audio/L16;codec=pcm;rate=24000', finishReason = 'STOP') {
  return Response.json({ candidates: [{ finishReason, content: { parts: [{ inlineData: { data, mimeType } }] } }] });
}

describe('真人跟读与示范朗读', () => {
  it('原生朗读暂停和继续使用同一播放器，暂停时到达的结束事件等到继续后生效', async () => {
    const requireNative = createRequire(import.meta.url);
    const audioPath = requireNative.resolve('expo-audio');
    const existingModule = requireNative.cache[audioPath];
    const audioModule = new Module(audioPath);
    let onStatus: (status: { didJustFinish: boolean }) => void = () => {};
    const removeStatus = vi.fn();
    const player = {
      addListener: vi.fn((_event: string, listener: typeof onStatus) => {
        onStatus = listener;
        return { remove: removeStatus };
      }),
      play: vi.fn(), pause: vi.fn(), remove: vi.fn(), setPlaybackRate: vi.fn(),
    };
    const createAudioPlayer = vi.fn(() => player);
    audioModule.exports = { createAudioPlayer, setAudioModeAsync: vi.fn(async () => {}) };
    requireNative.cache[audioPath] = audioModule;
    const controller = new AbortController();
    try {
      const playbackControl = vi.fn<(handle: NativeClipPlayback | null) => void>();
      const done = vi.fn();
      const playing = playClip('file:///verified.wav', 1, controller.signal, playbackControl).then(done);
      await vi.waitFor(() => expect(playbackControl).toHaveBeenCalledOnce());
      const playback = playbackControl.mock.calls[0]![0]!;
      expect(playback.pause()).toBe(true);
      playback.setRate(1.25);
      playback.resume();
      expect(createAudioPlayer).toHaveBeenCalledOnce();
      expect(player.play).toHaveBeenCalledTimes(2);
      expect(player.setPlaybackRate).toHaveBeenLastCalledWith(1.25, 'high');

      expect(playback.pause()).toBe(true);
      onStatus({ didJustFinish: true });
      await Promise.resolve();
      expect(done).not.toHaveBeenCalled();
      playback.resume();
      await playing;
      expect(player.play).toHaveBeenCalledTimes(2);
      expect(playbackControl).toHaveBeenLastCalledWith(null);
      expect(removeStatus).toHaveBeenCalledOnce();
      expect(player.remove).toHaveBeenCalledOnce();
    } finally {
      controller.abort();
      if (existingModule) requireNative.cache[audioPath] = existingModule;
      else delete requireNative.cache[audioPath];
    }
  });

  it('仅读取独立语音密钥，请求不含 URL 密钥、其他章节或设备数据', async () => {
    const auth = access();
    const post = vi.fn<typeof fetch>().mockResolvedValue(audioResponse());
    expect(await requestNarration(auth, part(), post)).toBe(pcm);
    expect(auth.secretStore.getApiKey).toHaveBeenCalledWith('voice01');
    const [url, init] = post.mock.calls[0]!;
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-tts-preview:generateContent');
    expect(init?.headers).toMatchObject({ 'x-goog-api-key': 'test-only-credential' });
    expect(init?.redirect).toBe('error');
    const body = String(init?.body);
    expect(body).toContain(part().text);
    expect(body).not.toContain('用自然、清晰的普通话朗读下文');
    expect(body).not.toContain('test-only-credential');
    expect(body).toContain('"voiceName":"Kore"');
  });
  it('仅本机章节连密钥都不读取', async () => {
    const auth = access();
    const post = vi.fn();
    await expect(requestNarration(auth, { ...part(), localOnly: true }, post)).rejects.toThrow(NARRATION_PRIVATE);
    expect(auth.endpointConfigStore.getActiveVoiceEndpoint).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
  it.each([null, { ...endpoint, providerId: 'custom' }, { ...endpoint, baseUrl: endpoint.baseUrl + '.example.org' },
    { ...endpoint, wsBaseUrl: 'wss://example.org/provider' }])('拒绝借用其他端点的语音配置 %#', async service => {
    const auth = access(service);
    const post = vi.fn();
    await expect(requestNarration(auth, part(), post)).rejects.toThrow(NARRATION_SETUP);
    expect(auth.secretStore.getApiKey).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });
  it('拒绝空白、异常采样率与不完整的语音，厂商错误不会原样显示', async () => {
    for (const response of [audioResponse(''), audioResponse(pcm, 'audio/mpeg'), audioResponse('A'.repeat(1256)),
      audioResponse(pcm, 'audio/L16;rate=16000'), audioResponse(pcm, undefined, 'MAX_TOKENS')]) {
      await expect(requestNarration(access(), part(), async () => response)).rejects.toThrow('没有收到完整语音');
    }
    await expect(requestNarration(access(), part(), async () =>
      new Response('vendor echoed test-only-credential', { status: 429 }))).rejects.toThrow(/^朗读额度不足或请求太频繁，请稍后重试。$/);
  });
  it('临近 200 个字时按句子分段，无截断或遗漏', () => {
    const text = '为了让人有时间理解，可以试着在重点之间稍作停顿。'.repeat(35);
    const pieces = narrationPieces(text);
    expect(pieces.every(x => x.length <= 200)).toBe(true);
    expect(pieces.join('')).toBe(text);
  });
  it('原生端不向未确认离线的系统语音引擎发送仅本机材料', async () => {
    const speak = vi.fn();
    const error = vi.fn();
    speakCleanChunkedText('个人读书笔记', {
      nativeSpeech: { stop() {}, speak }, synth: null, requireLocalVoiceOnly: true, onError: error,
    });
    await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
    expect(speak).not.toHaveBeenCalled();
  });
  it.each([0.85, 1.15, 1.3])('保留声音设置的 %s 倍速', rate => {
    const speak = vi.fn();
    const ctrl = createBookReaderTtsController({ backend: { isAvailable: () => true, stop() {}, speak } });
    ctrl.startParagraphs(['听书速度测试。'], { rate });
    expect(speak).toHaveBeenCalledWith('听书速度测试。', expect.objectContaining({ rate }));
    ctrl.dispose();
  });
  it('系统离线音色不可用时不自动发送给 Google', () => {
    const request = vi.fn();
    const error = vi.fn();
    const ctrl = createBookReaderTtsController({ backend: createGoogleReader({ request, voice: 'Aoede' }) });
    ctrl.startParagraphs(['私人笔记'], { requireLocalVoiceOnly: true, onError: error });
    expect(error).toHaveBeenCalledWith(NARRATION_PRIVATE);
    expect(request).not.toHaveBeenCalled();
    expect(ctrl.getSnapshot().state).toBe('idle');
    ctrl.dispose();
  });
  it('暂停会中止未完成请求，迟到的响应不能播放、不能触发已读', async () => {
    let resolve!: (v: string) => void;
    const deferred = new Promise<string>(done => { resolve = done; });
    const request = vi.fn((_input: NarrationPart) => deferred);
    const play = vi.fn(async () => {});
    const onComplete = vi.fn();
    const ctrl = createBookReaderTtsController({ backend: createGoogleReader({ request, voice: 'Aoede', play }) });
    ctrl.startParagraphs(['第一小段。', '第二小段。'], { onComplete });
    ctrl.pause();
    expect(request.mock.calls[0]![0].signal.aborted).toBe(true);
    resolve(pcm);
    await Promise.resolve();
    expect(play).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    ctrl.resume();
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    expect(play).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.map(([x]) => x.text)).toEqual(['第一小段。', '第一小段。', '第二小段。']);
    ctrl.dispose();
  });
  it('改速只重放已有声音，未成功播放时不会标记已读', async () => {
    const request = vi.fn(async () => pcm);
    const play = vi.fn((_audio: string, speed: number, signal: AbortSignal) =>
      speed === 1 ? new Promise<void>(r => signal.addEventListener('abort', () => r())) : Promise.reject(new Error('audio failed')));
    const onComplete = vi.fn();
    const onError = vi.fn();
    const ctrl = createBookReaderTtsController({ backend: createGoogleReader({ request, voice: 'Aoede', play }) });
    ctrl.startParagraphs(['发言之前，先留一点停顿。'], { onComplete, onError });
    await Promise.resolve();
    ctrl.setRate(1.25);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
    expect(request).toHaveBeenCalledOnce();
    expect(play).toHaveBeenCalledTimes(2);
    expect(onComplete).not.toHaveBeenCalled();
    ctrl.dispose();
  });

  it('不兼容音色返回 400 时自动回退默认兼容音色重试，仍失败则抛出提示', async () => {
    const voicesSent: string[] = [];
    const post = vi.fn<typeof fetch>(async (_url, init) => {
      const parsed = JSON.parse(String(init?.body)) as {
        generationConfig?: { speechConfig?: { voiceConfig?: { prebuiltVoiceConfig?: { voiceName?: string } } } };
      };
      const v = parsed.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName ?? '';
      voicesSent.push(v);
      if (v === 'RareLiveOnlyVoice') {
        return new Response('unsupported voice', { status: 400 });
      }
      return audioResponse();
    });
    const out = await requestNarration(access(), { ...part(), voice: 'RareLiveOnlyVoice' }, post);
    expect(out).toBe(pcm);
    expect(voicesSent).toEqual(['RareLiveOnlyVoice', 'Sulafat']);
  });

  it('长段落在线朗读在播放第 1 块时预取第 2 块，暂停时取消预取', async () => {
    const longParagraph = '在沟通中，先停顿一秒再回应，会让对方感受到你真的在倾听。'.repeat(10);
    const requested: Array<{ text: string; signal: AbortSignal }> = [];
    let releaseFirstPlay!: () => void;
    const play = vi.fn(
      (_audio: string, _rate: number, signal: AbortSignal) =>
        new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => resolve(), { once: true });
          releaseFirstPlay = resolve;
        })
    );
    const request = vi.fn(async (input: NarrationPart) => {
      requested.push({ text: input.text, signal: input.signal });
      return pcm;
    });
    const onComplete = vi.fn();
    const ctrl = createBookReaderTtsController({
      backend: createGoogleReader({ request, voice: 'Sulafat', play }),
    });
    ctrl.startParagraphs([longParagraph], { onComplete });
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    // 播放第 1 块的同时已并发预取第 2 块
    expect(requested.length).toBe(2);
    ctrl.pause();
    expect(requested[1]!.signal.aborted).toBe(true);
    releaseFirstPlay();
    await Promise.resolve();
    expect(onComplete).not.toHaveBeenCalled();
    ctrl.dispose();
  });

  it('Web 端离线听书：空闲开播不发多余 cancel，paused 自动 resume，长段落分句播完，speaking 冲突时延时安全切换', async () => {
    const g = globalThis as unknown as {
      speechSynthesis?: unknown;
      SpeechSynthesisUtterance?: unknown;
    };
    const prevSynth = g.speechSynthesis;
    const prevUtterance = g.SpeechSynthesisUtterance;

    class MockUtterance {
      lang = '';
      rate = 1;
      pitch = 1;
      voice?: unknown;
      onend: (() => void) | null = null;
      onerror: ((e?: { error?: string }) => void) | null = null;
      constructor(public readonly text: string) {}
    }

    const spoken: MockUtterance[] = [];
    const cancelSpy = vi.fn();
    const resumeSpy = vi.fn();
    const synthMock = {
      speaking: false,
      pending: false,
      paused: true,
      cancel: cancelSpy,
      resume: resumeSpy,
      speak: vi.fn((u: MockUtterance) => {
        spoken.push(u);
      }),
      getVoices: () => [
        {
          name: 'Microsoft Huihui - Chinese (Simplified, PRC)',
          lang: 'zh-CN',
          voiceURI: 'Microsoft Huihui - Chinese (Simplified, PRC)',
          localService: true,
        },
      ],
    };

    g.speechSynthesis = synthMock;
    g.SpeechSynthesisUtterance = MockUtterance;

    try {
      const ctrl = createBookReaderTtsController();
      const longPara =
        '第一句用于验证分句朗读稳定性，确保在浏览器中不会因为单段过长而静音卡死。'.repeat(4);
      const onComplete = vi.fn();
      ctrl.startParagraphs([longPara], { requireLocalVoiceOnly: true, onComplete });

      // 空闲首次开播：绝不发多余 cancel，自动调用 resume，且已开始第 1 句
      expect(cancelSpy).not.toHaveBeenCalled();
      expect(resumeSpy).toHaveBeenCalled();
      expect(spoken.length).toBe(1);

      // 模拟正在播报状态触发切段：应先 cancel 再延时开播
      synthMock.speaking = true;
      ctrl.startParagraphs(['新的短句测试。'], { requireLocalVoiceOnly: true });
      expect(cancelSpy).toHaveBeenCalled();
      await vi.waitFor(() => expect(spoken.length).toBe(2));
      expect(spoken[1]!.text).toBe('新的短句测试。');
      ctrl.dispose();
    } finally {
      g.speechSynthesis = prevSynth;
      g.SpeechSynthesisUtterance = prevUtterance;
    }
  });

  it('streamNarration 支持 SSE 逐块流式吐出 PCM、404 自动回退且严守 localOnly', async () => {
    const chunkA = 'AQAB'.repeat(400);
    const chunkB = 'AgAC'.repeat(400);
    const sseBody =
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data: chunkA, mimeType: 'audio/l16; rate=24000; channels=1' } }] } }] })}\n\n` +
      `data: ${JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ inlineData: { data: chunkB, mimeType: 'audio/l16; rate=24000; channels=1' } }] } }] })}\n\n`;

    const calledUrls: string[] = [];
    const sentBodies: string[] = [];
    const post = vi.fn<typeof fetch>(async (url, init) => {
      const urlStr = String(url);
      calledUrls.push(urlStr);
      sentBodies.push(String(init?.body ?? ''));
      if (urlStr.includes('gemini-3.8-flash-lite-tts')) {
        return new Response('not found', { status: 404 });
      }
      return new Response(sseBody, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const received: string[] = [];
    const merged = await streamNarration(
      access(),
      { ...part(), voice: 'Sulafat' },
      (chunk) => received.push(chunk),
      post
    );
    expect(calledUrls[0]).toContain('gemini-3.8-flash-lite-tts:streamGenerateContent?alt=sse');
    expect(calledUrls[1]).toContain('gemini-3.1-flash-tts-preview:streamGenerateContent?alt=sse');
    // 确认只发纯正文，绝不拼接中文提示词前缀导致 TTS 模型把它念出来
    expect(JSON.parse(sentBodies[0]!).contents[0].parts[0].text).toBe(part().text);
    expect(received).toEqual([chunkA, chunkB]);
    expect(merged.length).toBeGreaterThanOrEqual(chunkA.length + chunkB.length - 8);

    // localOnly 必须 0 次网络请求直接拦截
    const privatePost = vi.fn<typeof fetch>();
    await expect(
      streamNarration(access(), { ...part(), localOnly: true }, () => {}, privatePost)
    ).rejects.toThrow(NARRATION_PRIVATE);
    expect(privatePost).not.toHaveBeenCalled();
  });

  it('streamNarration 遇到单模型 429 额度用尽时自动无缝切换下一个 TTS 模型并记忆冷却', async () => {
    resetNarrationModelCooldownsForTests();
    const chunkA = 'AQAB'.repeat(400);
    const sseBody = `data: ${JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ inlineData: { data: chunkA, mimeType: 'audio/l16; rate=24000; channels=1' } }] } }] })}\n\n`;

    const calledUrls: string[] = [];
    const post = vi.fn<typeof fetch>(async (url) => {
      const urlStr = String(url);
      calledUrls.push(urlStr);
      if (urlStr.includes('gemini-3.8-flash-lite-tts')) {
        return new Response('quota exceeded', { status: 429 });
      }
      return new Response(sseBody, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    // 第 1 次：3.8-flash-lite-tts 429 -> 自动无缝切到 3.1-flash-tts-preview 成功
    const out1 = await streamNarration(access(), { ...part(), voice: 'Sulafat' }, () => {}, post);
    expect(out1.length).toBeGreaterThanOrEqual(1024);
    expect(calledUrls).toHaveLength(2);
    expect(calledUrls[0]).toContain('gemini-3.8-flash-lite-tts');
    expect(calledUrls[1]).toContain('gemini-3.1-flash-tts-preview');

    // 第 2 次：由于 3.8-flash-lite-tts 在冷却中，直接请求 3.1-flash-tts-preview（不重复撞 429）
    calledUrls.length = 0;
    const out2 = await streamNarration(access(), { ...part(), voice: 'Sulafat' }, () => {}, post);
    expect(out2.length).toBeGreaterThanOrEqual(1024);
    expect(calledUrls).toHaveLength(1);
    expect(calledUrls[0]).toContain('gemini-3.1-flash-tts-preview');
    resetNarrationModelCooldownsForTests();
  });

  it('createGoogleReader 真流式边收边播 + 跨段预取 + 实时无损倍速调节', async () => {
    const enqueued: string[] = [];
    const rates: number[] = [];
    const fakePlayer: StreamingPcm24Player = {
      enqueue: vi.fn((chunk: string) => {
        enqueued.push(chunk);
        return true;
      }),
      setRate: vi.fn((r: number) => {
        rates.push(r);
      }),
      waitUntilDrained: vi.fn(async () => {}),
      stop: vi.fn(),
    };

    const streamCalls: string[] = [];
    const bufferingStates: boolean[] = [];
    const onComplete = vi.fn();

    const ctrl = createBookReaderTtsController({
      backend: createGoogleReader({
        voice: 'Sulafat',
        request: vi.fn(async () => pcm),
        stream: vi.fn(async (input, onChunk) => {
          streamCalls.push(input.text);
          onChunk(pcm);
          return pcm;
        }),
        createStreamPlayer: vi.fn(async () => fakePlayer),
        onBuffering: (busy) => bufferingStates.push(busy),
      }),
    });

    ctrl.startParagraphs(['第一段正文用于测试流式首包即播。', '第二段正文应被提前预取零等待。'], {
      onComplete,
    });

    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    // 收到首包立即结束 buffering 并流式入队
    expect(bufferingStates).toContain(false);
    expect(enqueued.length).toBeGreaterThanOrEqual(1);
    // 两段文字各只请求 1 次（第 2 段命中预取缓存，无重复计费）
    expect(streamCalls).toEqual([
      '第一段正文用于测试流式首包即播。',
      '第二段正文应被提前预取零等待。',
    ]);

    // 实时调速验证：播放中改倍速直接调用 activePlayer.setRate，不重发请求
    let releaseDrain!: () => void;
    const holdPlayer: StreamingPcm24Player = {
      enqueue: vi.fn(() => true),
      setRate: vi.fn((r: number) => rates.push(r)),
      waitUntilDrained: vi.fn(
        () => new Promise<void>((resolve) => { releaseDrain = resolve; })
      ),
      stop: vi.fn(),
    };
    const rateStream = vi.fn(async (_input: NarrationPart, onChunk: (c: string) => void) => {
      onChunk(pcm);
      return pcm;
    });
    const ctrl2 = createBookReaderTtsController({
      backend: createGoogleReader({
        voice: 'Sulafat',
        request: vi.fn(async () => pcm),
        stream: rateStream,
        createStreamPlayer: vi.fn(async () => holdPlayer),
      }),
    });
    ctrl2.startParagraphs(['测试实时倍速调节。']);
    await vi.waitFor(() => expect(rateStream).toHaveBeenCalledTimes(1));
    ctrl2.setRate(1.25);
    expect(rates).toContain(1.25);
    expect(rateStream).toHaveBeenCalledTimes(1);
    releaseDrain();
    ctrl.dispose();
    ctrl2.dispose();
  });

  it('createLiveBookReader 持久长连接复用、收到首包立刻出声、实时调速且严守 localOnly', async () => {
    let connectCount = 0;
    const sentTurns: string[] = [];
    const closeSpy = vi.fn(async () => {});
    const enqueued: string[] = [];
    const rates: number[] = [];

    const fakePlayer: StreamingPcm24Player = {
      enqueue: vi.fn((chunk: string) => {
        enqueued.push(chunk);
        return true;
      }),
      setRate: vi.fn((r: number) => rates.push(r)),
      waitUntilDrained: vi.fn(async () => {}),
      stop: vi.fn(),
    };

    const fakeProviderFactory = vi.fn(() => ({
      transport: 'gemini_live' as const,
      connect: vi.fn(async (cfg: {
        onAudioOut: (chunk: string) => void;
        onTurnComplete?: () => void;
      }) => {
        connectCount += 1;
        return {
          transport: 'gemini_live' as const,
          sendAudioChunk: () => {},
          sendToolResponse: () => {},
          interrupt: () => {},
          sendTextTurn: (text: string) => {
            sentTurns.push(text);
            queueMicrotask(() => {
              cfg.onAudioOut(pcm);
              cfg.onTurnComplete?.();
            });
          },
          close: closeSpy,
        };
      }),
    }));

    // 1) localOnly 严格拦截，0 连接
    const privateError = vi.fn();
    const privateCtrl = createBookReaderTtsController({
      backend: createLiveBookReader({
        access: access(),
        voice: 'Sulafat',
        createStreamPlayer: vi.fn(async () => fakePlayer),
        providerFactory: fakeProviderFactory as never,
      }),
    });
    privateCtrl.startParagraphs(['私密笔记不可外发。'], {
      requireLocalVoiceOnly: true,
      onError: privateError,
    });
    expect(privateError).toHaveBeenCalledWith(NARRATION_PRIVATE);
    expect(connectCount).toBe(0);
    privateCtrl.dispose();

    // 2) 连续 2 段仅建立 1 次长连接并复用到第 2 段
    const onComplete = vi.fn();
    const liveCtrl = createBookReaderTtsController({
      backend: createLiveBookReader({
        access: access(),
        voice: 'Sulafat',
        createStreamPlayer: vi.fn(async () => fakePlayer),
        providerFactory: fakeProviderFactory as never,
      }),
    });
    liveCtrl.startParagraphs(['实时朗读第一段。', '实时朗读第二段。'], { onComplete });
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    expect(connectCount).toBe(1);
    expect(sentTurns).toEqual(['实时朗读第一段。', '实时朗读第二段。']);
    expect(enqueued).toHaveLength(2);
    liveCtrl.dispose();
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('整章连读：buildChapterNarrationBatches 按 1400 字合并多段，整章流式仅发 1 次请求且不预取浪费额度', async () => {
    const paragraphs = Array.from(
      { length: 12 },
      (_, idx) => `第${idx + 1}段：这是一段用于测试整章连读合并的正文内容，让听书不断开也不浪费次数。`
    );
    const batches = buildChapterNarrationBatches(paragraphs, 0, 1400);
    expect(batches).toHaveLength(1);
    expect(batches[0]!.startParagraphIndex).toBe(0);
    expect(batches[0]!.endParagraphIndex).toBe(11);

    // 从第 5 段起读只包含第 5~12 段
    const midBatches = buildChapterNarrationBatches(paragraphs, 4, 1400);
    expect(midBatches).toHaveLength(1);
    expect(midBatches[0]!.startParagraphIndex).toBe(4);
    expect(midBatches[0]!.endParagraphIndex).toBe(11);

    // 整章模式流式播放：传 collectPcm=false 边收边播、整个批次只触发 1 次 stream 调用
    const streamCalls: Array<{ text: string; collectPcm?: boolean }> = [];
    const enqueued: string[] = [];
    const fakePlayer: StreamingPcm24Player = {
      enqueue: vi.fn((chunk: string) => {
        enqueued.push(chunk);
        return true;
      }),
      setRate: vi.fn(),
      waitUntilDrained: vi.fn(async () => {}),
      stop: vi.fn(),
    };
    const onComplete = vi.fn();
    const ctrl = createBookReaderTtsController({
      backend: createGoogleReader({
        voice: 'Sulafat',
        mode: 'chapter',
        request: vi.fn(async () => pcm),
        stream: vi.fn(async (input, onChunk, opts) => {
          streamCalls.push({ text: input.text, collectPcm: opts?.collectPcm });
          onChunk(pcm);
          return '';
        }),
        createStreamPlayer: vi.fn(async () => fakePlayer),
      }),
    });

    ctrl.startParagraphs(
      batches.map((b) => b.text),
      { onComplete }
    );
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    expect(streamCalls).toHaveLength(1);
    expect(streamCalls[0]!.collectPcm).toBe(false);
    expect(streamCalls[0]!.text).toContain('第1段');
    expect(streamCalls[0]!.text).toContain('第12段');
    expect(enqueued).toHaveLength(1);
    ctrl.dispose();
  });

  it('整章连读高亮跟随：resolveChapterBatchParagraphIndex 随已播音频秒数平滑推进段落', () => {
    const paragraphs = [
      '第一段正文内容共二十个字用来验证起始段落定位。',
      '第二段正文内容同样约二十多个字用于测试中段跟随。',
      '第三段正文内容作为结尾段验证尾段精准高亮。',
    ];
    const batch = buildChapterNarrationBatches(paragraphs, 0, 1400)[0]!;
    // 流式结束、总音频 15 秒时按精确比例映射
    expect(resolveChapterBatchParagraphIndex(batch, 0.5, 15, true)).toBe(0);
    expect(resolveChapterBatchParagraphIndex(batch, 7.5, 15, true)).toBe(1);
    expect(resolveChapterBatchParagraphIndex(batch, 13.5, 15, true)).toBe(2);
    // 流式尚未结束时按校准后的中文自然口语速度（~5.15 单位/秒）推进
    expect(resolveChapterBatchParagraphIndex(batch, 0.2, 3, false)).toBe(0);
    expect(resolveChapterBatchParagraphIndex(batch, 8, 10, false)).toBe(1);
    expect(resolveChapterBatchParagraphIndex(batch, 14, 15, false)).toBe(2);

    // 含大量引号/括号/空白的段落不应虚增发音时长导致高亮滞后
    const quotedParagraphs = [
      '（“『第一段测试』” —— “   ” ）',
      '第二段紧接着开始朗读。',
    ];
    const quotedBatch = buildChapterNarrationBatches(quotedParagraphs, 0, 1400)[0]!;
    // 第一段仅 5 个有效汉字（~1.0s），播到 1.4s 时应已切入第二段而非仍停在第一段
    expect(resolveChapterBatchParagraphIndex(quotedBatch, 1.4, 3, false)).toBe(1);
  });

  it('Live 实时模式切段不卡死：旧轮次 abort 绝不静默杀死已建立的可复用长连接，切段立刻正常续播', async () => {
    const sentTurns: string[] = [];
    let connectCount = 0;

    const fakeProviderFactory = vi.fn(() => ({
      transport: 'gemini_live' as const,
      connect: vi.fn(async (cfg: {
        signal?: AbortSignal;
        onAudioOut: (chunk: string) => void;
        onTurnComplete?: () => void;
      }) => {
        connectCount += 1;
        let closedSilently = false;
        // 严格复刻真实 GeminiLiveVoiceProvider.abortConnect 行为：建连 signal 一旦 abort 就静默关闭 socket
        cfg.signal?.addEventListener('abort', () => {
          closedSilently = true;
        });
        return {
          transport: 'gemini_live' as const,
          sendAudioChunk: () => {},
          sendToolResponse: () => {},
          interrupt: () => {},
          sendTextTurn: (text: string) => {
            if (closedSilently) return; // 僵尸连接会吞掉所有后续文本
            sentTurns.push(text);
            queueMicrotask(() => {
              cfg.onAudioOut(pcm);
              cfg.onTurnComplete?.();
            });
          },
          close: vi.fn(async () => {
            closedSilently = true;
          }),
        };
      }),
    }));

    let releaseFirstDrain!: () => void;
    let drainCallCount = 0;
    const createStreamPlayer = vi.fn(async (_rate: number, signal: AbortSignal) => {
      drainCallCount += 1;
      const isFirst = drainCallCount === 1;
      return {
        enqueue: vi.fn(() => true),
        setRate: vi.fn(),
        getPlayedAudioSeconds: () => 2,
        getReceivedAudioSeconds: () => 5,
        waitUntilDrained: vi.fn(() =>
          isFirst
            ? new Promise<void>((resolve) => {
                releaseFirstDrain = resolve;
                signal.addEventListener('abort', () => resolve(), { once: true });
              })
            : Promise.resolve()
        ),
        stop: vi.fn(),
      };
    });

    const onComplete = vi.fn();
    const ctrl = createBookReaderTtsController({
      backend: createLiveBookReader({
        access: access(),
        voice: 'Sulafat',
        mode: 'chapter',
        createStreamPlayer,
        providerFactory: fakeProviderFactory as never,
      }),
    });

    // 1) 播放第一段，等其服务端 turnComplete 后停留在音频播放中（waitUntilDrained）
    ctrl.startParagraphs(['第一批整章内容。']);
    await vi.waitFor(() => expect(sentTurns).toEqual(['第一批整章内容。']));

    // 2) 播放中途用户点击正文切换到新段落：旧轮次被 abort，但绝不能把长连接杀死成僵尸 socket！
    ctrl.startParagraphs(['切换后的新段落内容。'], { onComplete });
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledOnce());

    expect(sentTurns).toEqual(['第一批整章内容。', '切换后的新段落内容。']);
    // 复用了同一健康长连接（仅建连 1 次）且顺利播完无卡死
    expect(connectCount).toBe(1);
    releaseFirstDrain?.();
    ctrl.dispose();
  });

  it('整章流式暂停/继续原位冻结不中断流、不二次请求不重头再读', async () => {
    let releaseDrain!: () => void;
    let isPaused = false;
    const pauseSpy = vi.fn(() => {
      isPaused = true;
      return true;
    });
    const resumeSpy = vi.fn(() => {
      isPaused = false;
    });
    const streamSignals: AbortSignal[] = [];
    const fakePlayer: StreamingPcm24Player = {
      enqueue: vi.fn(() => true),
      setRate: vi.fn(),
      pause: pauseSpy,
      resume: resumeSpy,
      getPlayedAudioSeconds: () => 4.2,
      getReceivedAudioSeconds: () => 12,
      waitUntilDrained: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            releaseDrain = resolve;
          })
      ),
      stop: vi.fn(),
    };
    const stream = vi.fn(async (input: NarrationPart, onChunk: (chunk: string) => void) => {
      streamSignals.push(input.signal);
      onChunk(pcm);
      return '';
    });
    const onComplete = vi.fn();
    const ctrl = createBookReaderTtsController({
      backend: createGoogleReader({
        voice: 'Sulafat',
        mode: 'chapter',
        request: vi.fn(async () => pcm),
        stream,
        createStreamPlayer: vi.fn(async () => fakePlayer),
      }),
    });

    ctrl.startParagraphs(['整章第一段。\n\n整章第二段。'], { onComplete });
    await vi.waitFor(() => expect(fakePlayer.enqueue).toHaveBeenCalledTimes(1));

    // 已收到音频后暂停：走原位暂停，绝不 abort 也不发第二次请求
    ctrl.pause();
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(isPaused).toBe(true);
    expect(streamSignals[0]!.aborted).toBe(false);
    expect(ctrl.getSnapshot().state).toBe('paused');

    // 继续播放：原位恢复，只调用过 1 次 stream
    ctrl.resume();
    expect(resumeSpy).toHaveBeenCalledTimes(1);
    expect(isPaused).toBe(false);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(ctrl.getSnapshot().state).toBe('playing');

    releaseDrain();
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    expect(stream).toHaveBeenCalledTimes(1);
    ctrl.dispose();
  });

  it('Live 实时整章暂停/继续原位续播，不断开长连接、不重发正文', async () => {
    const sentTurns: string[] = [];
    let releaseDrain!: () => void;
    const pauseSpy = vi.fn(() => true);
    const resumeSpy = vi.fn();
    const closeSpy = vi.fn(async () => {});

    const fakeProviderFactory = vi.fn(() => ({
      transport: 'gemini_live' as const,
      connect: vi.fn(async (cfg: {
        onAudioOut: (chunk: string) => void;
        onTurnComplete?: () => void;
      }) => ({
        transport: 'gemini_live' as const,
        sendAudioChunk: () => {},
        sendToolResponse: () => {},
        interrupt: () => {},
        sendTextTurn: (text: string) => {
          sentTurns.push(text);
          queueMicrotask(() => {
            cfg.onAudioOut(pcm);
            cfg.onTurnComplete?.();
          });
        },
        close: closeSpy,
      })),
    }));

    const fakePlayer: StreamingPcm24Player = {
      enqueue: vi.fn(() => true),
      setRate: vi.fn(),
      pause: pauseSpy,
      resume: resumeSpy,
      waitUntilDrained: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            releaseDrain = resolve;
          })
      ),
      stop: vi.fn(),
    };

    const onComplete = vi.fn();
    const ctrl = createBookReaderTtsController({
      backend: createLiveBookReader({
        access: access(),
        voice: 'Sulafat',
        mode: 'chapter',
        createStreamPlayer: vi.fn(async () => fakePlayer),
        providerFactory: fakeProviderFactory as never,
      }),
    });

    ctrl.startParagraphs(['实时整章暂停测试正文。'], { onComplete });
    await vi.waitFor(() => expect(fakePlayer.enqueue).toHaveBeenCalledTimes(1));

    ctrl.pause();
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).not.toHaveBeenCalled();

    ctrl.resume();
    expect(resumeSpy).toHaveBeenCalledTimes(1);
    expect(sentTurns).toEqual(['实时整章暂停测试正文。']);

    releaseDrain();
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
    expect(sentTurns).toHaveLength(1);
    ctrl.dispose();
  });

  it('流式首包尚未到达时暂停会直接中止在途请求，避免后台浪费额度', async () => {
    const streamSignals: AbortSignal[] = [];
    const pauseSpy = vi.fn(() => true);
    const fakePlayer: StreamingPcm24Player = {
      enqueue: vi.fn(() => true),
      setRate: vi.fn(),
      pause: pauseSpy,
      resume: vi.fn(),
      waitUntilDrained: vi.fn(async () => {}),
      stop: vi.fn(),
    };
    const stream = vi.fn(
      (input: NarrationPart) =>
        new Promise<string>((_resolve, reject) => {
          streamSignals.push(input.signal);
          input.signal.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          });
        })
    );
    const ctrl = createBookReaderTtsController({
      backend: createGoogleReader({
        voice: 'Sulafat',
        mode: 'chapter',
        request: vi.fn(async () => pcm),
        stream,
        createStreamPlayer: vi.fn(async () => fakePlayer),
      }),
    });

    ctrl.startParagraphs(['等待首包期间暂停测试。']);
    await vi.waitFor(() => expect(streamSignals).toHaveLength(1));

    ctrl.pause();
    expect(pauseSpy).not.toHaveBeenCalled();
    expect(streamSignals[0]!.aborted).toBe(true);
    expect(ctrl.getSnapshot().state).toBe('paused');
    ctrl.dispose();
  });

  it('createStreamingPcm24Player 原位 pause/resume 与暂停态 stop 自动恢复共享 AudioContext', async () => {
    const g = globalThis as unknown as {
      document?: unknown;
      AudioContext?: unknown;
    };
    const prevDoc = g.document;
    const prevAudioCtx = g.AudioContext;
    const sources: Array<{ onended: (() => void) | null; stop: ReturnType<typeof vi.fn> }> = [];
    const suspendSpy = vi.fn(async () => {
      mockCtx.state = 'suspended';
    });
    const resumeSpy = vi.fn(async () => {
      mockCtx.state = 'running';
    });
    const mockCtx = {
      state: 'running',
      currentTime: 0,
      destination: {},
      suspend: suspendSpy,
      resume: resumeSpy,
      createBuffer: vi.fn((_ch: number, len: number) => ({
        copyToChannel: vi.fn(),
        length: len,
      })),
      createBufferSource: vi.fn(() => {
        const src = {
          buffer: null,
          playbackRate: { value: 1 },
          onended: null as (() => void) | null,
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
          disconnect: vi.fn(),
        };
        sources.push(src);
        return src;
      }),
    };
    g.document = {};
    g.AudioContext = function MockAudioContext() {
      return mockCtx;
    };

    try {
      const ac = new AbortController();
      const player = await createStreamingPcm24Player(1, ac.signal);
      expect(player).not.toBeNull();

      // 尚未入队任何音频时，pause 返回 false
      expect(player!.pause?.()).toBe(false);
      expect(suspendSpy).not.toHaveBeenCalled();

      // 入队首包音频后，pause 挂起 AudioContext 并冻结 drain
      expect(player!.enqueue(pcm)).toBe(true);
      expect(sources.length).toBeGreaterThan(0);
      expect(player!.pause?.()).toBe(true);
      expect(suspendSpy).toHaveBeenCalledTimes(1);

      let drained = false;
      const drainPromise = player!.waitUntilDrained().then(() => {
        drained = true;
      });
      // 暂停状态下即使所有节点结束也不提前 drain
      for (const s of sources) s.onended?.();
      await Promise.resolve();
      expect(drained).toBe(false);

      // 恢复后立即恢复 AudioContext 并完成 drain
      player!.resume?.();
      expect(resumeSpy).toHaveBeenCalledTimes(1);
      await drainPromise;
      expect(drained).toBe(true);

      // 再次开播并在暂停态直接 stop：必须先停节点再 resume 共享 AudioContext，防止下次播放静音
      const ac2 = new AbortController();
      const player2 = await createStreamingPcm24Player(1, ac2.signal);
      expect(player2!.enqueue(pcm)).toBe(true);
      expect(player2!.pause?.()).toBe(true);
      expect(mockCtx.state).toBe('suspended');
      player2!.stop();
      expect(mockCtx.state).toBe('running');
    } finally {
      g.document = prevDoc;
      g.AudioContext = prevAudioCtx;
    }
  });
});
