import { describe, it, expect, vi } from 'vitest';
import { createGoogleReader } from '../../src/platform/googleReader';
import { createBookReaderTtsController } from '../../src/platform/bookReaderTts';
import {
  narrationPieces, requestNarration, type NarrationPart, NARRATION_PRIVATE, NARRATION_SETUP,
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
});
