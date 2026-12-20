import { describe, expect, it, vi } from 'vitest';
import { callOutput, CallOutput } from '../../src/infrastructure/voice/callOutput';
import { NativeAudioBridge } from '../../src/infrastructure/voice/nativeAudioBridge';
import { LiveMeter, rememberPcm } from '../../src/infrastructure/voice/liveMeter';
import { pcm16ToBase64 } from '../../src/infrastructure/voice/webAudioBridge';
import { GeminiLiveVoiceProvider, type VoiceWebSocket } from '../../src/infrastructure/voice/geminiLiveVoiceProvider';
import type { LivePcmModule } from '../../src/platform/livePcm';
import type { ExpoAudioModuleLike } from '../../src/platform/nativeModules';

function duplex(check?: () => Promise<{ granted: boolean }>) {
  type Event = { id: number; data?: string; code?: string };
  const events = new Map<string, (e: Event) => void>();
  const pcm: LivePcmModule = {
    startInput: vi.fn(async () => undefined),
    stopInput: vi.fn(async () => undefined),
    close: vi.fn(async () => undefined),
    enqueue: vi.fn(),
    interrupt: vi.fn(),
    addListener: (name, fn) => {
      events.set(name, fn);
      return { remove: () => events.delete(name) };
    }
  };
  const permission = vi.fn(async () => ({ granted: true }));
  const audio = { requestRecordingPermissionsAsync: permission, getRecordingPermissionsAsync: check } as unknown as ExpoAudioModuleLike;
  const bridge = new NativeAudioBridge({ pcmModule: pcm, audioModule: audio, speechModule: null });
  return { bridge, pcm, events, permission };
}

describe('Android / iOS 通话边界', () => {
  it('通话预授权后只读权限状态，首次和解除静音均不触发第二次系统弹窗', async () => {
    const check = vi.fn(async () => ({ granted: true }));
    const { bridge, permission } = duplex(check);
    await bridge.startLiveCapture(vi.fn(), vi.fn());
    bridge.setMuted(true);
    await bridge.stopCapture({ commit: false });
    bridge.setMuted(false);
    await bridge.startLiveCapture(vi.fn(), vi.fn());
    expect(check).toHaveBeenCalledTimes(2);
    expect(permission).not.toHaveBeenCalled();
    await bridge.close();
  });

  it('联网后如果权限已撤销则终止启动，不在通话中请求新权限', async () => {
    const { bridge, permission, pcm } = duplex(async () => ({ granted: false }));
    await expect(bridge.startLiveCapture(vi.fn(), vi.fn())).rejects.toMatchObject({ code: 'MIC_PERMISSION_DENIED' });
    expect(permission).not.toHaveBeenCalled();
    expect(pcm.startInput).not.toHaveBeenCalled();
    await bridge.close();
  });

  it('一条原始音频流，静音期间仍能听到对方，旧句柄不能关掉后来的通话', async () => {
    const { bridge, pcm, events } = duplex();
    const heard = vi.fn();
    const error = vi.fn();
    expect(bridge.supportsPcmStreaming).toBe(true);
    const first = await bridge.startLiveCapture(heard, error);
    const oldId = first!.captureId;
    const oldFrame = events.get('onPcm')!;
    oldFrame({ id: oldId, data: 'AQA=' });
    bridge.setMuted(true);
    oldFrame({ id: oldId, data: 'AgA=' });
    await bridge.stopCapture({ commit: false });
    expect(pcm.stopInput).toHaveBeenCalledWith(oldId);
    bridge.playAudioChunk('BAA=');
    expect(pcm.enqueue).toHaveBeenCalledWith(oldId, 'BAA=');
    bridge.interruptPlayback();
    expect(pcm.interrupt).toHaveBeenCalledWith(oldId);
    bridge.setMuted(false);
    const next = await bridge.startLiveCapture(heard, error);
    const id = next!.captureId;
    await first!.stop();
    oldFrame({ id: oldId, data: 'AwA=' });
    events.get('onPcm')!({ id: oldId, data: 'BAA=' });
    events.get('onPcm')!({ id, data: 'BQA=' });
    expect(heard.mock.calls).toEqual([['AQA='], ['BQA=']]);
    expect(bridge.lastCapturedMimeType).toBe('audio/pcm');
    expect(bridge.isRecording).toBe(true);
    events.get('onAudioFailure')!({ id, code: 'INTERRUPTED' });
    expect(bridge.isRecording).toBe(false);
    expect(events.size).toBe(0);
    expect(error).toHaveBeenCalledOnce();
    expect(pcm.close).toHaveBeenCalledWith(id);
    await bridge.close();
  });

  it('只有系统确认才点亮免提，重拨后不接受之前的路由回调', async () => {
    const { bridge, pcm, events } = duplex();
    const select = vi.fn(async (_id: number, _enabled: boolean) => true);
    pcm.setSpeaker = select;
    const first = await bridge.startLiveCapture(vi.fn(), vi.fn());
    const oldId = first!.captureId;
    const route = events.get('onOutputChange')!;
    route({ id: oldId, data: 'receiver' });
    const wait = callOutput.toggle();
    expect(select).toHaveBeenCalledWith(oldId, true);
    expect(callOutput.read()).toEqual({ route: 'receiver', busy: true });
    route({ id: oldId, data: 'speaker' });
    await expect(wait).resolves.toBe(true);
    expect(callOutput.read()).toEqual({ route: 'speaker', busy: false });
    bridge.setMuted(true);
    await bridge.stopCapture({ commit: false });
    select.mockResolvedValueOnce(false);
    await expect(callOutput.toggle()).resolves.toBe(false);
    expect(callOutput.read()).toEqual({ route: 'speaker', busy: false });
    bridge.setMuted(false);
    const second = await bridge.startLiveCapture(vi.fn(), vi.fn());
    const id = second!.captureId;
    route({ id: oldId, data: 'receiver' });
    expect(callOutput.read().route).toBe('system');
    events.get('onOutputChange')!({ id, data: 'speaker' });
    route({ id: oldId, data: 'receiver' });
    expect(callOutput.read().route).toBe('speaker');
    events.get('onOutputChange')!({ id, data: 'system' });
    await expect(callOutput.toggle()).resolves.toBe(false);
    await bridge.close();
    expect(events.size).toBe(0);
  });

  it('静音期间来电，晚到的麦克风许可不能重新开放录音', async () => {
    const { bridge, pcm, events, permission } = duplex();
    const failure = vi.fn();
    const first = await bridge.startLiveCapture(vi.fn(), failure);
    bridge.setMuted(true);
    await bridge.stopCapture({ commit: false });
    let grant!: (value: { granted: boolean }) => void;
    permission.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
    bridge.setMuted(false);
    const resuming = bridge.startLiveCapture(vi.fn(), failure);
    const late = events.get('onAudioFailure')!;
    late({ id: first!.captureId, code: 'INTERRUPTED' });
    grant({ granted: true });
    await resuming;
    expect(failure).toHaveBeenCalledWith(expect.stringContaining('系统中断'));
    expect(pcm.startInput).toHaveBeenCalledOnce();
    expect(bridge.isRecording).toBe(false);
    const next = await bridge.startLiveCapture(vi.fn(), failure);
    late({ id: first!.captureId, code: 'BACKGROUND' });
    expect(next!.captureId).not.toBe(first!.captureId);
    expect(failure).toHaveBeenCalledOnce();
    expect(bridge.isRecording).toBe(true);
    await bridge.close();
  });

  it('系统未确认时结束等待，不更改免提显示', async () => {
    vi.useFakeTimers();
    try {
      const control = new CallOutput();
      control.attach(100, async () => true);
      control.confirm(100, 'receiver');
      const result = control.toggle();
      await vi.advanceTimersByTimeAsync(2400);
      await expect(result).resolves.toBe(false);
      expect(control.read()).toEqual({ route: 'receiver', busy: false });
      control.clear(100);
    } finally {
      vi.useRealTimers();
    }
  });

  it('切后台或挂断后才返回的权限不得开麦', async () => {
    const { bridge, pcm, permission } = duplex();
    let grant!: (value: { granted: boolean }) => void;
    permission.mockImplementationOnce(() => new Promise((resolve) => { grant = resolve; }));
    const before = bridge.startLiveCapture(vi.fn(), vi.fn());
    await bridge.close();
    grant({ granted: true });
    await before;
    expect(pcm.startInput).not.toHaveBeenCalled();
    expect(bridge.isRecording).toBe(false);
  });

  it('拒绝权限或缺原生模块时不可用 M4A 冒充 PCM', async () => {
    const { bridge, pcm, permission } = duplex();
    permission.mockResolvedValue({ granted: false });
    await expect(bridge.startLiveCapture(vi.fn(), vi.fn())).rejects.toMatchObject({ code: 'MIC_PERMISSION_DENIED' });
    expect(pcm.startInput).not.toHaveBeenCalled();
    const missing = new NativeAudioBridge({ pcmModule: null });
    expect(missing.supportsPcmStreaming).toBe(false);
    await expect(missing.startLiveCapture(vi.fn(), vi.fn())).rejects.toMatchObject({ code: 'AUDIO_UNAVAILABLE' });
  });

  it('声波只取决于 PCM，播放在排队的实际时段显示，打断后清零', () => {
    const meter = new LiveMeter();
    const silence = pcm16ToBase64(new Int16Array(2400));
    const sound = pcm16ToBase64(new Int16Array(2400).fill(9000));
    meter.feed('mic', silence, 0);
    expect(meter.read(10).mic).toBe(0);
    meter.feed('mic', sound, 10);
    expect(meter.read(20).mic).toBeGreaterThan(0.5);
    meter.feed('speaker', silence, 20);
    meter.feed('speaker', sound, 20);
    expect(meter.read(110).speaker).toBe(0);
    expect(meter.read(170).speaker).toBeGreaterThan(0.5);
    meter.interrupt();
    expect(meter.read(195).playing).toBe(false);
    expect(meter.read(300)).toEqual({ mic: 0, speaker: 0, playing: false });
    const chunks: string[] = [];
    for (let i = 0; i < 400; i++) rememberPcm(chunks, silence);
    rememberPcm(chunks, sound);
    expect(chunks.at(-1)).toBe(sound);
    expect(chunks.join('').length).toBeLessThanOrEqual(1600000);
  });
});

function handshake() {
  const sent: any[] = [];
  const socket: VoiceWebSocket = {
    readyState: 1, send: (frame) => sent.push(JSON.parse(frame)),
    close: vi.fn(), onopen: null, onclose: null, onmessage: null, onerror: null,
  };
  const transcript = vi.fn();
  const onCaption = vi.fn();
  const onAudioOut = vi.fn();
  const onError = vi.fn();
  const provider = new GeminiLiveVoiceProvider({
    apiKey: 'fixture', model: 'gemini-3.1-flash-live-preview',
    webSocketFactory: () => socket, awaitSetupComplete: true,
  });
  const promise = provider.connect({
    tools: [], systemInstruction: '只谈这本书', onTranscript: transcript,
    onCaption, onAudioOut, onToolCall: vi.fn(), onError,
  });
  const receive = (event: object) => socket.onmessage?.({ data: JSON.stringify(event) });
  return { socket, sent, promise, transcript, onError, receive, onAudioOut, onCaption };
}

describe('Live 3.1 连接、开场与自动断句', () => {
  it('确认 setupComplete 后才能发音频，主动开场只触发一次，绝不伪造用户记录', async () => {
    const { socket, sent, promise, receive, transcript } = handshake();
    let ready = false;
    void promise.then(() => { ready = true; });
    await vi.waitFor(() => expect(socket.onopen).toBeTypeOf('function'));
    socket.onopen?.();
    expect(ready).toBe(false);
    receive({ setupComplete: {} });
    const handle = await promise;
    handle.greet?.();
    handle.greet?.();
    handle.sendAudioChunk('BAA=', 'audio/pcm');
    handle.endAudioStream?.();
    expect(sent).toHaveLength(4);
    expect(sent[1].realtimeInput.text).toMatch(/接通/);
    expect(sent[2].realtimeInput).toEqual({ audio: { mimeType: 'audio/pcm;rate=16000', data: 'BAA=' } });
    expect(sent[3].realtimeInput).toEqual({ audioStreamEnd: true });
    expect(transcript).not.toHaveBeenCalled();
    await handle.close();
    expect(socket.close).toHaveBeenCalledOnce();
  });

  it('字幕随服务端转写更新，用户和模型都只提交一个最终回合，打断不显示后续残句', async () => {
    const { socket, promise, receive, transcript, onCaption } = handshake();
    await vi.waitFor(() => expect(socket.onopen).toBeTypeOf('function'));
    socket.onopen?.();
    receive({ setupComplete: {} });
    const handle = await promise;
    receive({ serverContent: { inputTranscription: { text: '请举例' } } });
    await vi.waitFor(() => expect(onCaption).toHaveBeenLastCalledWith('user', '请举例'));
    expect(transcript).not.toHaveBeenCalled();
    receive({ serverContent: { outputTranscription: { text: '好，' } } });
    receive({ serverContent: { outputTranscription: { text: '好，我们来试' } } });
    await vi.waitFor(() => expect(onCaption).toHaveBeenLastCalledWith('assistant', '好，我们来试'));
    expect(transcript.mock.calls).toEqual([['user', '请举例']]);
    receive({ serverContent: { outputTranscription: { text: '一下。' }, turnComplete: true } });
    await vi.waitFor(() => expect(transcript.mock.calls[1]).toEqual(['assistant', '好，我们来试一下。']));
    receive({ serverContent: { outputTranscription: { text: '我想' } } });
    await vi.waitFor(() => expect(onCaption).toHaveBeenLastCalledWith('assistant', '我想'));
    handle.interrupt();
    receive({ serverContent: { outputTranscription: { text: '这句不能串进下一轮' } } });
    receive({ serverContent: { turnComplete: true } });
    receive({ serverContent: { inputTranscription: { text: '等等' }, turnComplete: true } });
    await vi.waitFor(() => expect(transcript.mock.calls.at(-1)).toEqual(['user', '等等']));
    expect(JSON.stringify([transcript.mock.calls, onCaption.mock.calls])).not.toContain('不能串');
    await handle.close();
  });

  it('切换书籍不能把系统指令当作另一个用户回合发送', async () => {
    const { socket, sent, promise, receive } = handshake();
    await vi.waitFor(() => expect(socket.onopen).toBeTypeOf('function'));
    socket.onopen?.();
    receive({setupComplete:{}});
    const handle = await promise;
    expect(() => handle.updateContext?.('不同书的片段')).toThrow(/重新连接/);
    expect(sent).toHaveLength(1);
    await handle.sendTextTurn?.('我们从哪里开始？');
    expect(sent[1]).toEqual({realtimeInput:{text:'我们从哪里开始？'}});
    await handle.close();
  });

  it.each([false, true])('打断时服务端是否已发完 %s，仅消除当前回合的尾音', async (finished) => {
    const { socket, promise, receive, onAudioOut } = handshake();
    await vi.waitFor(() => expect(socket.onopen).toBeTypeOf('function'));
    socket.onopen?.();
    receive({ setupComplete: {} });
    const handle = await promise;
    function frame(data: string, turnComplete = false) {
      receive({ serverContent: { modelTurn: { parts: [{ inlineData: { data, mimeType: 'audio/pcm;rate=24000' } }] }, turnComplete } });
    }
    frame('AQA=', finished);
    await vi.waitFor(() => expect(onAudioOut).toHaveBeenCalledOnce());
    handle.interrupt();
    if (!finished) frame('AgA=', true);
    frame('AwA=', true);
    await vi.waitFor(() => expect(onAudioOut.mock.calls).toEqual([['AQA='], ['AwA=']]));
    await handle.close();
  });

  it('握手失败立即停下，绝不等待 15 秒或把秘钥放入错误信息', async () => {
    const { socket, promise, receive, onError } = handshake();
    await vi.waitFor(() => expect(socket.onopen).toBeTypeOf('function'));
    socket.onopen?.();
    receive({ error: { code: 403, message: 'invalid key fixture' } });
    await expect(promise).rejects.toThrow(/鉴权/);
    expect(onError).toHaveBeenCalledOnce();
    expect(JSON.stringify(onError.mock.calls)).not.toContain('fixture');
    expect(socket.close).toHaveBeenCalledOnce();
  });
});
