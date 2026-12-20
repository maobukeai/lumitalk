import { createWavFromPcm16Base64 } from '../infrastructure/voice/webAudioBridge';

let serial = 0;

export function removePrivateClip(uri: string | null | undefined) {
  if (!uri) return;
  try {
    if (uri.startsWith('blob:')) URL.revokeObjectURL(uri);
    if (uri.startsWith('file:')) {
      const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
      const clip = new File(uri);
      // Only remove temporary audio created by this app.
      if (clip.uri.startsWith(Paths.cache.uri.replace(/\/+$/, '') + '/') && clip.exists) clip.delete();
    }
  } catch {
    // OS may already have purged a cache file.
  }
}

const fail = () => new Error('此设备未能播放声音，请检查音频输出。');

export async function playClip(uri: string, rate: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  if (typeof Audio !== 'undefined' && typeof document !== 'undefined') {
    return new Promise((resolve, reject) => {
      const audio = new Audio(uri);
      const timer = setTimeout(() => finish(true), 185_000);
      let ended = false;
      const stop = () => finish(false);
      function finish(error: boolean) {
        if (ended) return;
        ended = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        audio.onended = audio.onerror = null;
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        if (error) reject(fail());
        else resolve();
      }
      signal.addEventListener('abort', stop, { once: true });
      audio.playbackRate = rate;
      audio.onended = stop;
      audio.onerror = () => finish(true);
      void audio.play().catch(() => finish(true));
    });
  }

  const { createAudioPlayer, setAudioModeAsync } = require('expo-audio') as typeof import('expo-audio');
  await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
  if (signal.aborted) return;
  const player = createAudioPlayer({ uri }, { updateInterval: 100 });
  try {
    await new Promise<void>((resolve, reject) => {
      let finished = false;
      let subscription: { remove(): void } | undefined;
      const timer = setTimeout(() => finish(true), 185_000);
      const cancel = () => finish(false);
      function finish(error: boolean) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        subscription?.remove();
        if (error) reject(fail());
        else resolve();
      }
      signal.addEventListener('abort', cancel, { once: true });
      try {
        subscription = player.addListener('playbackStatusUpdate', status => {
          if (status.error || status.playbackState === 'error') finish(true);
          else if (status.didJustFinish) finish(false);
        });
        player.shouldCorrectPitch = true;
        player.setPlaybackRate(rate, 'high');
        player.play();
      } catch {
        finish(true);
      }
    });
  } finally {
    try { player.pause(); } catch {}
    try { player.remove(); } catch {}
  }
}

/** The mobile player expects a file for embedded recordings on some devices. */
export async function materializeReplay(uri: string): Promise<string> {
  const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  const part = uri.slice(11, uri.indexOf(';')).toLowerCase();
  const ext = part === 'mpeg' ? 'mp3' : part === 'mp4' ? 'm4a' : part;
  const file = new File(Paths.cache, `qingyu-voice-${Date.now()}-${++serial}.${ext}`);
  try {
    await file.write(uri.slice(uri.indexOf(',') + 1), { encoding: 'base64' });
    return file.uri;
  } catch {
    removePrivateClip(file.uri);
    throw fail();
  }
}

/** 24 kHz, mono PCM16. One ephemeral playback file on native, no persistent cache. */
export async function playNarration(pcm: string, rate: number, signal: AbortSignal) {
  if (signal.aborted) return;
  const wav = createWavFromPcm16Base64(pcm, 24_000);
  if (typeof document !== 'undefined') return playClip('data:audio/wav;base64,' + wav, rate, signal);
  const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  const file = new File(Paths.cache, `qingyu-voice-${Date.now()}-${++serial}.wav`);
  try {
    await file.write(wav, { encoding: 'base64' });
    if (!signal.aborted) await playClip(file.uri, rate, signal);
  } finally {
    removePrivateClip(file.uri);
  }
}
