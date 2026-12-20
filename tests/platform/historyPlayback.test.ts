import { describe, expect, it, vi } from 'vitest';
import { replaySource } from '../../src/platform/voiceClipRecorderShared';
import { createNativeVoiceClipRecorder } from '../../src/platform/voiceClipRecorder';
import { createWebVoiceClipRecorder } from '../../src/platform/voiceClipRecorder.web';
import { materializeReplay, removePrivateClip } from '../../src/platform/clipPlayer';

vi.mock('../../src/platform/clipPlayer', () => ({
  materializeReplay: vi.fn(),
  removePrivateClip: vi.fn(),
}));

const root = 'file:///data/app/cache/';
const wav = 'data:audio/wav;base64,UklGRg==';
const native = () => {
  const player = { play: vi.fn(), pause: vi.fn(), remove: vi.fn() };
  const create = vi.fn(() => player);
  const recorder = createNativeVoiceClipRecorder({
    audioModule: {
      requestRecordingPermissionsAsync: async () => ({ granted: true }),
      setAudioModeAsync: async () => {},
      createAudioPlayer: create,
    },
    speechModule: null,
    replayCache: root,
  });
  return { create, player, recorder };
};

describe('history playback is always local', () => {
  it('rejects off-device and out-of-cache files before creating a player', async () => {
    const { create, recorder } = native();
    const browser = createWebVoiceClipRecorder({ AudioCtor: null });
    const onError = vi.fn();
    const blocked = ['https://example.com/track.m4a', 'file:///other/cache/sample.m4a',
      root + '../sample.wav', root + 'Audio/%2E%2E%2Fsecret.m4a', 'data:text/html;base64,Qg=='];
    for (const uri of blocked) {
      await recorder.playAudioUri(uri, { onError });
      await browser.playAudioUri(uri, { onError });
    }
    expect(onError).toHaveBeenCalledTimes(blocked.length * 2);
    expect(create).not.toHaveBeenCalled();
    expect(replaySource('idb-clip://clip-123-xyz', 'web')).toBe(true);
    expect(replaySource(root + 'ExpoAudio/recording-ab1.m4a', 'native', root)).toBe(true);
  });

  it('releases a temporary file when stopped or replaced', async () => {
    const { create, player, recorder } = native();
    const temp = root + 'qingyu-voice-1-1.wav';
    vi.mocked(materializeReplay).mockResolvedValueOnce(temp);
    await recorder.playAudioUri(wav);
    expect(create).toHaveBeenCalledWith(temp);
    await recorder.playAudioUri(root + 'Audio/recording-1.m4a');
    expect(player.remove).toHaveBeenCalledOnce();
    expect(removePrivateClip).toHaveBeenCalledWith(temp);
    recorder.stopAudioPlayback();
    expect(removePrivateClip).not.toHaveBeenCalledWith(root + 'Audio/recording-1.m4a');
  });

  it('a late file write after leaving the page cannot resume playback', async () => {
    let resolve!: (path: string) => void;
    const { create, recorder } = native();
    const temp = root + 'qingyu-voice-1-2.wav';
    vi.mocked(materializeReplay).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    const call = recorder.playAudioUri(wav);
    await vi.waitFor(() => expect(resolve).toBeTypeOf('function'));
    recorder.stopAudioPlayback();
    resolve(temp);
    await call;
    expect(create).not.toHaveBeenCalled();
    expect(removePrivateClip).toHaveBeenCalledWith(temp);
  });
});
