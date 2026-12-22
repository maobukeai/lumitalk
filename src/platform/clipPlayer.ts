import {
  base64ToPcm16,
  createWavFromPcm16Base64,
  pcm16ToFloat32,
} from '../infrastructure/voice/webAudioBridge';

let serial = 0;

interface WebAudioBufferLike {
  copyToChannel?(source: Float32Array, channelNumber: number): void;
  getChannelData?(channel: number): Float32Array;
}

interface WebAudioBufferSourceLike {
  buffer: WebAudioBufferLike | null;
  playbackRate: { value: number };
  onended: (() => void) | null;
  connect(destination: unknown): void;
  start(when?: number): void;
  stop(when?: number): void;
  disconnect(): void;
}

interface WebAudioContextLike {
  state?: string;
  currentTime?: number;
  destination: unknown;
  resume?: () => Promise<void> | void;
  suspend?: () => Promise<void> | void;
  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number
  ): WebAudioBufferLike;
  createBufferSource(): WebAudioBufferSourceLike;
}

export interface StreamingPcm24Player {
  enqueue(pcm24Base64: string): boolean;
  setRate(nextRate: number): void;
  /** 原位暂停当前流式播放，保留已缓冲音频与进度时钟；返回 true 表示支持原位续播 */
  pause?(): boolean;
  /** 从暂停处毫秒级原位恢复流式播放 */
  resume?(): void;
  /** 返回截至目前已经实际播放出的音频秒数（按原始音频时长计，天然随倍速推进） */
  getPlayedAudioSeconds?(): number;
  /** 返回当前已接收到的音频总秒数 */
  getReceivedAudioSeconds?(): number;
  waitUntilDrained(): Promise<void>;
  stop(): void;
}

let sharedNarrationCtx: WebAudioContextLike | null = null;

function getWebAudioContextCtor(): (new () => WebAudioContextLike) | null {
  const g = globalThis as unknown as {
    AudioContext?: new () => WebAudioContextLike;
    webkitAudioContext?: new () => WebAudioContextLike;
    window?: {
      AudioContext?: new () => WebAudioContextLike;
      webkitAudioContext?: new () => WebAudioContextLike;
    };
  };
  const Ctor =
    g.AudioContext ??
    g.webkitAudioContext ??
    g.window?.AudioContext ??
    g.window?.webkitAudioContext ??
    null;
  return typeof Ctor === 'function' ? Ctor : null;
}

function getOrCreateSharedNarrationContext(): WebAudioContextLike | null {
  if (typeof document === 'undefined') return null;
  if (sharedNarrationCtx && sharedNarrationCtx.state !== 'closed') {
    return sharedNarrationCtx;
  }
  const Ctor = getWebAudioContextCtor();
  if (!Ctor) return null;
  try {
    sharedNarrationCtx = new Ctor();
    return sharedNarrationCtx;
  } catch {
    return null;
  }
}

/**
 * 在用户同步点击手势内预先解锁 Web AudioContext，避免等待 AI 语音模型返回数秒后
 * 触发浏览器自动播放拦截（NotAllowedError）。
 */
export function primeNarrationAudio(): void {
  const ctx = getOrCreateSharedNarrationContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void Promise.resolve(ctx.resume()).catch(() => undefined);
    }
  } catch {
    // 忽略浏览器静音策略异常，播放时再尝试恢复或回退 HTMLAudio
  }
}

async function playPcm24ViaWebAudio(
  pcm: string,
  rate: number,
  signal: AbortSignal,
  onNativePlayback?: OnNativeClipPlayback
): Promise<boolean> {
  const ctx = getOrCreateSharedNarrationContext();
  if (!ctx) return false;
  try {
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      await Promise.resolve(ctx.resume());
    }
  } catch {
    return false;
  }
  if (signal.aborted) return true;
  if (ctx.state && ctx.state !== 'running') {
    return false;
  }

  const samples = pcm16ToFloat32(base64ToPcm16(pcm));
  if (samples.length === 0) return false;

  const totalSec = samples.length / 24_000;
  let currentRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
  const buffer = ctx.createBuffer(1, samples.length, 24_000);
  if (typeof buffer.copyToChannel === 'function') {
    buffer.copyToChannel(samples, 0);
  } else if (typeof buffer.getChannelData === 'function') {
    buffer.getChannelData(0).set(samples);
  } else {
    return false;
  }

  await new Promise<void>((resolve, reject) => {
    let source: WebAudioBufferSourceLike | null = null;
    let settled = false;
    let paused = false;
    let offsetSec = 0;
    let startedAtCtxTime = ctx.currentTime ?? 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const resetTimer = () => {
      if (timer) clearTimeout(timer);
      const remainingSec = Math.max(0, totalSec - offsetSec);
      const expectedMs = Math.ceil((remainingSec / currentRate) * 1000);
      const timeoutMs = Math.max(15_000, Math.min(185_000, expectedMs + 15_000));
      timer = setTimeout(() => cleanup(true), timeoutMs);
    };

    const stopActiveSource = () => {
      if (!source) return;
      const prev = source;
      source = null;
      prev.onended = null;
      try {
        prev.stop();
      } catch {
        // already stopped
      }
      try {
        prev.disconnect();
      } catch {
        // ignore
      }
    };

    const cleanup = (error?: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      onNativePlayback?.(null);
      stopActiveSource();
      if (error) reject(fail());
      else resolve();
    };

    const startFromOffset = () => {
      if (settled) return;
      const next = ctx.createBufferSource();
      source = next;
      next.buffer = buffer;
      next.playbackRate.value = currentRate;
      startedAtCtxTime = ctx.currentTime ?? 0;
      next.onended = () => {
        if (!paused) cleanup(false);
      };
      try {
        next.connect(ctx.destination);
        (next.start as (when?: number, offset?: number) => void)(0, offsetSec);
        resetTimer();
      } catch {
        cleanup(true);
      }
    };

    const onAbort = () => cleanup(false);
    signal.addEventListener('abort', onAbort, { once: true });

    onNativePlayback?.({
      pause() {
        if (settled || paused) return false;
        paused = true;
        if (timer) clearTimeout(timer);
        const now = ctx.currentTime ?? startedAtCtxTime;
        offsetSec = Math.min(totalSec, offsetSec + Math.max(0, now - startedAtCtxTime) * currentRate);
        stopActiveSource();
        return true;
      },
      resume() {
        if (settled || !paused) return;
        paused = false;
        if (offsetSec >= totalSec - 0.02) {
          cleanup(false);
          return;
        }
        startFromOffset();
      },
      setRate(nextRate: number) {
        if (settled || !Number.isFinite(nextRate) || nextRate <= 0) return;
        const now = ctx.currentTime ?? startedAtCtxTime;
        if (!paused) {
          offsetSec = Math.min(totalSec, offsetSec + Math.max(0, now - startedAtCtxTime) * currentRate);
          startedAtCtxTime = now;
        }
        currentRate = nextRate;
        if (source) {
          source.playbackRate.value = currentRate;
          if (!paused) resetTimer();
        }
      },
    });

    startFromOffset();
  });
  return true;
}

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

export interface NativeClipPlayback {
  pause(): boolean;
  resume(): void;
  setRate(rate: number): void;
}

type OnNativeClipPlayback = (playback: NativeClipPlayback | null) => void;

export async function playClip(
  uri: string,
  rate: number,
  signal: AbortSignal,
  onNativePlayback?: OnNativeClipPlayback,
): Promise<void> {
  if (signal.aborted) return;
  if (typeof Audio !== 'undefined' && typeof document !== 'undefined') {
    return new Promise((resolve, reject) => {
      const audio = new Audio(uri);
      let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => finish(true), 185_000);
      let ended = false;
      let paused = false;
      const stop = () => finish(false);
      function finish(error: boolean) {
        if (ended) return;
        ended = true;
        if (timer) clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        onNativePlayback?.(null);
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
      onNativePlayback?.({
        pause() {
          if (ended || paused) return false;
          paused = true;
          if (timer) clearTimeout(timer);
          audio.pause();
          return true;
        },
        resume() {
          if (ended || !paused) return;
          paused = false;
          timer = setTimeout(() => finish(true), 185_000);
          void audio.play().catch(() => finish(true));
        },
        setRate(nextRate: number) {
          if (!ended && Number.isFinite(nextRate) && nextRate > 0) {
            audio.playbackRate = nextRate;
          }
        },
      });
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
      let paused = false;
      let completedWhilePaused = false;
      let subscription: { remove(): void } | undefined;
      let timer = setTimeout(() => finish(true), 185_000);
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
          else if (status.didJustFinish) {
            if (paused) completedWhilePaused = true;
            else finish(false);
          }
        });
        player.shouldCorrectPitch = true;
        player.setPlaybackRate(rate, 'high');
        player.play();
        if (!finished) onNativePlayback?.({
          pause() {
            if (finished || paused) return false;
            paused = true;
            try {
              player.pause();
              clearTimeout(timer);
              return true;
            } catch {
              paused = false;
              return false;
            }
          },
          resume() {
            if (finished || !paused) return;
            paused = false;
            if (completedWhilePaused) {
              finish(false);
              return;
            }
            try {
              timer = setTimeout(() => finish(true), 185_000);
              player.play();
            } catch {
              finish(true);
            }
          },
          setRate(nextRate) {
            if (finished) return;
            try {
              player.setPlaybackRate(nextRate, 'high');
            } catch {
              finish(true);
            }
          },
        });
      } catch {
        finish(true);
      }
    });
  } finally {
    onNativePlayback?.(null);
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

/**
 * 创建实时流式 24kHz PCM16 播放器（Web Audio）。
 * - 收到首包立即出声（零等待整段下载完成）；
 * - 采用短前瞻队列（最多提前调度 2 块）+ 实时修改 playbackRate，实现 0 延迟变速与 0ms 打断。
 */
export async function createStreamingPcm24Player(
  initialRate: number,
  signal: AbortSignal
): Promise<StreamingPcm24Player | null> {
  if (signal.aborted) return null;
  const ctx = getOrCreateSharedNarrationContext();
  if (!ctx) return null;
  try {
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      await Promise.resolve(ctx.resume());
    }
  } catch {
    return null;
  }
  if (signal.aborted) return null;
  if (ctx.state && ctx.state !== 'running') {
    return null;
  }

  let currentRate =
    Number.isFinite(initialRate) && initialRate > 0 ? initialRate : 1;
  let stopped = false;
  let paused = false;
  let finishing = false;
  let emittedFirstChunk = false;
  let nextStartTime = 0;

  // 把过小的流式分片（如 20-40ms）适度合批到 ~180ms（4320 采样），首包立即播报
  const MIN_BATCH_SAMPLES = 4320;
  const MAX_LOOKAHEAD_NODES = 2;
  let stagingChunks: Float32Array[] = [];
  let stagingSamples = 0;
  let receivedSamples = 0;
  let completedSamples = 0;
  const readyQueue: Float32Array[] = [];
  const activeNodes = new Set<WebAudioBufferSourceLike>();
  const activeNodeMeta = new Map<
    WebAudioBufferSourceLike,
    {
      startAt: number;
      rateAnchorAt: number;
      playedBeforeRateChangeSec: number;
      sampleCount: number;
      rate: number;
    }
  >();
  let drainResolvers: Array<() => void> = [];

  const notifyDrainIfIdle = () => {
    if (
      !stopped &&
      (paused || !finishing || readyQueue.length > 0 || activeNodes.size > 0 || stagingSamples > 0)
    ) {
      return;
    }
    const resolvers = drainResolvers;
    drainResolvers = [];
    for (const resolve of resolvers) resolve();
  };

  const flushStagingToReady = () => {
    if (stagingSamples === 0) return;
    if (stagingChunks.length === 1) {
      readyQueue.push(stagingChunks[0]!);
    } else {
      const merged = new Float32Array(stagingSamples);
      let offset = 0;
      for (const chunk of stagingChunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      readyQueue.push(merged);
    }
    stagingChunks = [];
    stagingSamples = 0;
  };

  const scheduleFromQueue = () => {
    if (stopped || paused) return;
    while (activeNodes.size < MAX_LOOKAHEAD_NODES && readyQueue.length > 0) {
      const samples = readyQueue.shift()!;
      if (samples.length === 0) continue;
      const buffer = ctx.createBuffer(1, samples.length, 24_000);
      if (typeof buffer.copyToChannel === 'function') {
        buffer.copyToChannel(samples, 0);
      } else if (typeof buffer.getChannelData === 'function') {
        buffer.getChannelData(0).set(samples);
      } else {
        continue;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = currentRate;
      source.connect(ctx.destination);

      const now = typeof ctx.currentTime === 'number' ? ctx.currentTime : 0;
      const startAt = Math.max(now + 0.008, nextStartTime);
      const durationSec = samples.length / 24_000 / currentRate;
      nextStartTime = startAt + durationSec;

      activeNodes.add(source);
      activeNodeMeta.set(source, {
        startAt,
        rateAnchorAt: startAt,
        playedBeforeRateChangeSec: 0,
        sampleCount: samples.length,
        rate: currentRate,
      });
      source.onended = () => {
        source.onended = null;
        activeNodes.delete(source);
        const meta = activeNodeMeta.get(source);
        activeNodeMeta.delete(source);
        if (meta) {
          completedSamples += meta.sampleCount;
        }
        try {
          source.disconnect();
        } catch {
          // ignore
        }
        if (activeNodes.size === 0 && readyQueue.length === 0 && stagingSamples > 0) {
          flushStagingToReady();
        }
        scheduleFromQueue();
        notifyDrainIfIdle();
      };
      try {
        source.start(startAt);
      } catch {
        activeNodes.delete(source);
        activeNodeMeta.delete(source);
        try {
          source.disconnect();
        } catch {
          // ignore
        }
      }
    }
    notifyDrainIfIdle();
  };

  const stop = () => {
    if (stopped) return;
    const wasPaused = paused;
    stopped = true;
    paused = false;
    signal.removeEventListener('abort', stop);
    stagingChunks = [];
    stagingSamples = 0;
    readyQueue.length = 0;
    for (const node of Array.from(activeNodes)) {
      node.onended = null;
      try {
        node.stop();
      } catch {
        // already stopped
      }
      try {
        node.disconnect();
      } catch {
        // ignore
      }
    }
    activeNodes.clear();
    activeNodeMeta.clear();
    nextStartTime = 0;
    // 若在暂停状态下停止，先清空节点再恢复共享 AudioContext，避免下次播放被挂起静音
    if (wasPaused && typeof ctx.resume === 'function') {
      try {
        void Promise.resolve(ctx.resume()).catch(() => undefined);
      } catch {
        // ignore
      }
    }
    notifyDrainIfIdle();
  };

  signal.addEventListener('abort', stop, { once: true });

  return {
    enqueue(pcm24Base64: string): boolean {
      if (stopped || signal.aborted || !pcm24Base64) return false;
      let samples: Float32Array;
      try {
        samples = pcm16ToFloat32(base64ToPcm16(pcm24Base64));
      } catch {
        return false;
      }
      if (samples.length === 0) return false;
      receivedSamples += samples.length;
      stagingChunks.push(samples);
      stagingSamples += samples.length;
      if (!emittedFirstChunk || stagingSamples >= MIN_BATCH_SAMPLES || activeNodes.size === 0) {
        emittedFirstChunk = true;
        flushStagingToReady();
        if (!paused) {
          scheduleFromQueue();
        }
      }
      return true;
    },

    pause(): boolean {
      if (stopped || signal.aborted || paused) return false;
      if (typeof ctx.suspend !== 'function' || typeof ctx.resume !== 'function') {
        return false;
      }
      if (receivedSamples <= 0 && activeNodes.size === 0 && readyQueue.length === 0) {
        return false;
      }
      try {
        paused = true;
        void Promise.resolve(ctx.suspend()).catch(() => undefined);
        return true;
      } catch {
        paused = false;
        return false;
      }
    },

    resume(): void {
      if (stopped || signal.aborted || !paused) return;
      paused = false;
      try {
        if (typeof ctx.resume === 'function') {
          void Promise.resolve(ctx.resume()).catch(() => undefined);
        }
      } catch {
        // ignore
      }
      if (finishing && stagingSamples > 0) {
        flushStagingToReady();
      }
      scheduleFromQueue();
      notifyDrainIfIdle();
    },

    setRate(nextRate: number): void {
      if (stopped || !Number.isFinite(nextRate) || nextRate <= 0) return;
      currentRate = nextRate;
      const now = typeof ctx.currentTime === 'number' ? ctx.currentTime : 0;
      for (const node of activeNodes) {
        try {
          node.playbackRate.value = currentRate;
          const meta = activeNodeMeta.get(node);
          if (meta) {
            if (now > meta.rateAnchorAt) {
              const maxNodeSec = meta.sampleCount / 24_000;
              meta.playedBeforeRateChangeSec = Math.min(
                maxNodeSec,
                meta.playedBeforeRateChangeSec + (now - meta.rateAnchorAt) * meta.rate
              );
              meta.rateAnchorAt = now;
            }
            meta.rate = currentRate;
          }
        } catch {
          // ignore
        }
      }
      // 重置锚点避免增速后出现空隙，由剩余活跃节点自然推进
      if (nextStartTime > now + 0.35) {
        nextStartTime = now + 0.12;
      }
    },

    getPlayedAudioSeconds(): number {
      const now = typeof ctx.currentTime === 'number' ? ctx.currentTime : 0;
      let playedSec = completedSamples / 24_000;
      for (const meta of activeNodeMeta.values()) {
        if (now > meta.startAt) {
          const maxNodeSec = meta.sampleCount / 24_000;
          const delta =
            now > meta.rateAnchorAt ? (now - meta.rateAnchorAt) * meta.rate : 0;
          playedSec += Math.min(maxNodeSec, meta.playedBeforeRateChangeSec + delta);
        }
      }
      return playedSec;
    },

    getReceivedAudioSeconds(): number {
      return receivedSamples / 24_000;
    },

    waitUntilDrained(): Promise<void> {
      if (stopped || signal.aborted) return Promise.resolve();
      finishing = true;
      flushStagingToReady();
      scheduleFromQueue();
      if (readyQueue.length === 0 && activeNodes.size === 0 && stagingSamples === 0) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        drainResolvers.push(resolve);
      });
    },

    stop,
  };
}

/** 24 kHz, mono PCM16. One ephemeral playback file on native, no persistent cache. */
export async function playNarration(
  pcm: string,
  rate: number,
  signal: AbortSignal,
  onNativePlayback?: OnNativeClipPlayback,
) {
  if (signal.aborted) return;
  if (typeof document !== 'undefined') {
    const playedWithWebAudio = await playPcm24ViaWebAudio(
      pcm,
      rate,
      signal,
      onNativePlayback
    ).catch(() => false);
    if (playedWithWebAudio || signal.aborted) return;
    const wav = createWavFromPcm16Base64(pcm, 24_000);
    return playClip('data:audio/wav;base64,' + wav, rate, signal, onNativePlayback);
  }
  const wav = createWavFromPcm16Base64(pcm, 24_000);
  const { File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  const file = new File(Paths.cache, `qingyu-voice-${Date.now()}-${++serial}.wav`);
  try {
    await file.write(wav, { encoding: 'base64' });
    if (!signal.aborted) await playClip(file.uri, rate, signal, onNativePlayback);
  } finally {
    removePrivateClip(file.uri);
  }
}
