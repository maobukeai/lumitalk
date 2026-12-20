import { requestForegroundMicrophone } from './microphoneConsent';
import { removePrivateClip } from './clipPlayer';

/** Recitation is for comparing your own voice with the passage. No STT or remote service. */
export type Take = { finish(): Promise<string | null>; level(): number | null };

/** Normalize decibels for the meter only. This is not a pronunciation score. */
export function micLevel(db: number | undefined): number | null {
  if (db === undefined || !Number.isFinite(db)) return null;
  return Math.max(0, Math.min(1, (db + 58) / 50));
}

function webMeter(stream: MediaStream) {
  let context: AudioContext | undefined;
  try {
    context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    void context.resume().catch(() => {});
    return {
      level(): number | null {
        if (context?.state !== 'running') return null;
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const value of samples) sum += value * value;
        return micLevel(20 * Math.log10(Math.sqrt(sum / samples.length) + 1e-8));
      },
      close() {
        source.disconnect();
        analyser.disconnect();
        if (context && context.state !== 'closed') void context.close().catch(() => {});
      },
    };
  } catch {
    if (context && context.state !== 'closed') void context.close().catch(() => {});
    return null;
  }
}

async function webTake(signal: AbortSignal): Promise<Take | null> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  const meter = signal.aborted ? null : webMeter(stream);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    stream.getTracks().forEach(track => track.stop());
    meter?.close();
  };
  if (signal.aborted) { release(); return null; }
  try {
    const recorder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    let finishing: Promise<string | null> | undefined;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let resolve!: (blob: Blob | null) => void;
    const output = new Promise<Blob | null>(done => { resolve = done; });
    function settle(blob: Blob | null) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      release();
      resolve(signal.aborted ? null : blob);
      chunks.length = 0;
    }
    function stop() {
      if (settled) return;
      try {
        if (recorder.state !== 'inactive') recorder.stop();
        // Some engines never dispatch onstop if the microphone disappears.
        if (signal.aborted) settle(null);
        else if (!settled && !timer) timer = setTimeout(() => settle(null), 3500);
      } catch { settle(null); }
      finally { release(); }
    }
    recorder.ondataavailable = e => { if (!settled && e.data.size) chunks.push(e.data); };
    recorder.onerror = () => settle(null);
    recorder.onstop = () => {
      if (settled) return;
      if (signal.aborted || !chunks.length) { settle(null); return; }
      settle(new Blob(chunks, { type: recorder.mimeType || chunks[0]!.type }));
    };
    recorder.start();
    signal.addEventListener('abort', stop, { once: true });
    return {
      level: () => released ? null : meter?.level() ?? null,
      finish() {
        stop();
        return finishing ??= output.then(blob =>
          signal.aborted || !blob ? null : URL.createObjectURL(blob));
      },
    };
  } catch (e) {
    release();
    throw e;
  }
}

export async function startRecitation(signal: AbortSignal, onDialog?: (open: boolean) => void): Promise<Take | null> {
  if (signal.aborted) return null;
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') return webTake(signal);

  const { AudioModule, RecordingPresets, setAudioModeAsync } =
    require('expo-audio') as typeof import('expo-audio');
  await requestForegroundMicrophone(signal, onDialog);
  if (signal.aborted) return null;
  const options = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, isMeteringEnabled: true };
  const { Platform } = require('react-native') as typeof import('react-native');
  const recorder = new AudioModule.AudioRecorder({
    ...options, ...(Platform.OS === 'ios' ? options.ios : options.android),
  });
  let finishing: Promise<string | null> | undefined;
  async function end() {
    let clip: string | null = null;
    try {
      await recorder.stop();
      clip = recorder.uri;
    } catch {
      removePrivateClip(recorder.uri);
    } finally {
      signal.removeEventListener('abort', cancel);
      try { recorder.release(); } catch {}
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    }
    if (signal.aborted) {
      removePrivateClip(clip);
      return null;
    }
    return clip;
  }
  const finish = () => finishing ??= end();
  const cancel = () => { void finish(); };
  try {
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    if (!signal.aborted) await recorder.prepareToRecordAsync(options);
    if (signal.aborted) { await finish(); return null; }
    recorder.record();
    signal.addEventListener('abort', cancel, { once: true });
    return {
      finish,
      level() {
        try { return micLevel(recorder.getStatus().metering); }
        catch { return null; }
      },
    };
  } catch (err) {
    removePrivateClip(await finish());
    throw err;
  }
}
