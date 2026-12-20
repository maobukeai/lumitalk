import { afterEach, describe, expect, it, vi } from 'vitest';
import { micLevel, startRecitation } from '../../src/platform/recitation';

function recorderHarness() {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] };
  const getUserMedia = vi.fn(async () => stream);
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  class Recorder {
    state = 'inactive';
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; }
    onstop?: () => void;
    onerror?: () => void;
    ondataavailable?: (event: { data: Blob }) => void;
    constructor() { active = this; }
  }
  let active!: Recorder;
  const session = new AbortController();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('document', { createElement: vi.fn() });
  vi.stubGlobal('MediaRecorder', Recorder);
  return { getUserMedia, track, create, session, recorder: () => active };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('朗读录音', () => {
  it('区分不支持检测、静音和高音量，并限制音量条范围', () => {
    expect(micLevel(undefined)).toBeNull();
    expect(micLevel(NaN)).toBeNull();
    expect(micLevel(-160)).toBe(0);
    expect(micLevel(-33)).toBe(.5);
    expect(micLevel(-2)).toBe(1);
  });

  it('等待权限时关闭页面，释放稍后获得的音轨', async () => {
    const { getUserMedia, session, track, recorder } = recorderHarness();
    const pending = startRecitation(session.signal);
    session.abort();
    expect(await pending).toBeNull();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(recorder()).toBeUndefined();
  });

  it('停止时立即关麦，等待浏览器返回尾段，重复操作只生成一个回放地址', async () => {
    const { session, track, recorder, create } = recorderHarness();
    const take = await startRecitation(session.signal);
    const one = take!.finish();
    const two = take!.finish();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
    recorder().ondataavailable!({ data: new Blob(['tail'], { type: 'audio/webm' }) });
    recorder().onstop!();
    expect(await one).toBe('blob:test');
    expect(await two).toBe('blob:test');
    expect(create).toHaveBeenCalledTimes(1);
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('保存过程中离开，迟到的录音数据不能重新出现', async () => {
    const { session, recorder, create, track } = recorderHarness();
    const take = await startRecitation(session.signal);
    const output = take!.finish();
    session.abort();
    recorder().ondataavailable!({ data: new Blob(['late']) });
    recorder().onstop!();
    expect(await output).toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('浏览器未返回停止事件也能结束等待', async () => {
    vi.useFakeTimers();
    const { session, track } = recorderHarness();
    const take = await startRecitation(session.signal);
    const pending = take!.finish();
    await vi.advanceTimersByTimeAsync(4000);
    expect(await pending).toBeNull();
    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('录音设备故障后释放资源', async () => {
    const { session, recorder, track, create } = recorderHarness();
    const take = await startRecitation(session.signal);
    recorder().onerror!();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(await take!.finish()).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});
