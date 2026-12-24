/**
 * 用户录音 PCM16 首尾静音裁剪（用于语速统计与回放）。
 * 纯函数，无副作用；从 useAppStore.ts 拆出，useAppStore 仍原样 re-export，调用方无需改动。
 */

import {
  base64ToBytes,
  buildPcmWavDataUri,
  concatPcm16Base64Chunks,
  pcm16ToBase64,
  PCM_INPUT_SAMPLE_RATE,
  type PcmWavDataUriResult,
} from '../infrastructure/voice/webAudioBridge';

export interface SilenceTrimOptions {
  /** 每帧分析窗口时长（毫秒），默认 20ms */
  frameMs?: number;
  /** 有效语音前后保留缓冲时长（毫秒），默认 150ms */
  padMs?: number;
  /** 归一化 Int16 RMS 能量阈值（0..1），默认 0.012 */
  rmsThreshold?: number;
}

export interface TrimPcmSilenceResult {
  trimmedChunks: string[];
  originalDurationSec: number;
  effectiveDurationSec: number;
  wasTrimmed: boolean;
}

/**
 * 对 16kHz PCM16 Base64 语音分片执行首尾静音帧裁剪（按 20ms/帧 RMS 能量判定有效发声边界，保留前后 150ms 缓冲）：
 * - 防止「5 秒说话 + 10 秒静音」被误算为 15 秒并拉低语速；
 * - 全静音或极短音频保持原始分片兜底，不返回空音频。
 */
export function trimLeadingTrailingSilencePcm16(
  chunks: readonly string[],
  sampleRate = PCM_INPUT_SAMPLE_RATE,
  options?: SilenceTrimOptions
): TrimPcmSilenceResult | null {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    return null;
  }
  const mergedBase64 = concatPcm16Base64Chunks(chunks);
  if (!mergedBase64) {
    return null;
  }
  const mergedBytes = base64ToBytes(mergedBase64);
  if (mergedBytes.byteLength < 2) {
    return null;
  }

  const hasRiffHeader =
    mergedBytes.byteLength >= 44 &&
    mergedBytes[0] === 0x52 &&
    mergedBytes[1] === 0x49 &&
    mergedBytes[2] === 0x46 &&
    mergedBytes[3] === 0x46;

  const pcmOffset = hasRiffHeader ? 44 : 0;
  const pcmByteLen = Math.floor((mergedBytes.byteLength - pcmOffset) / 2) * 2;
  if (pcmByteLen < 2) {
    return null;
  }

  const totalSamples = pcmByteLen / 2;
  const originalDurationSec = totalSamples / sampleRate;
  const frameMs = options?.frameMs ?? 20;
  const padMs = options?.padMs ?? 150;
  const rmsThreshold = options?.rmsThreshold ?? 0.012;

  const frameSamples = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
  const padFrames = Math.max(0, Math.ceil(padMs / frameMs));

  // 极短音频直接兜底保留
  if (totalSamples <= frameSamples * (padFrames * 2 + 1)) {
    return {
      trimmedChunks: [mergedBase64],
      originalDurationSec,
      effectiveDurationSec: originalDurationSec,
      wasTrimmed: false,
    };
  }

  const view = new DataView(
    mergedBytes.buffer,
    mergedBytes.byteOffset + pcmOffset,
    pcmByteLen
  );
  const samples = new Int16Array(totalSamples);
  for (let i = 0; i < totalSamples; i += 1) {
    samples[i] = view.getInt16(i * 2, true);
  }

  const numFrames = Math.ceil(totalSamples / frameSamples);
  let firstActiveFrame = -1;
  let lastActiveFrame = -1;

  for (let f = 0; f < numFrames; f += 1) {
    const start = f * frameSamples;
    const end = Math.min(totalSamples, start + frameSamples);
    const count = end - start;
    if (count <= 0) continue;
    let sumSq = 0;
    for (let i = start; i < end; i += 1) {
      const s = samples[i]!;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / count) / 32768;
    if (rms >= rmsThreshold) {
      if (firstActiveFrame === -1) {
        firstActiveFrame = f;
      }
      lastActiveFrame = f;
    }
  }

  // 全静音兜底：不截断为空
  if (firstActiveFrame === -1 || lastActiveFrame === -1) {
    return {
      trimmedChunks: [mergedBase64],
      originalDurationSec,
      effectiveDurationSec: originalDurationSec,
      wasTrimmed: false,
    };
  }

  const startSample = Math.max(0, (firstActiveFrame - padFrames) * frameSamples);
  const endSample = Math.min(
    totalSamples,
    (lastActiveFrame + 1 + padFrames) * frameSamples
  );

  if (startSample === 0 && endSample === totalSamples) {
    return {
      trimmedChunks: [mergedBase64],
      originalDurationSec,
      effectiveDurationSec: originalDurationSec,
      wasTrimmed: false,
    };
  }

  const trimmedSamples = samples.subarray(startSample, endSample);
  const trimmedBase64 = pcm16ToBase64(trimmedSamples);
  return {
    trimmedChunks: [trimmedBase64],
    originalDurationSec,
    effectiveDurationSec: trimmedSamples.length / sampleRate,
    wasTrimmed: true,
  };
}

export function buildTrimmedUserPcmWavDataUri(
  chunks: readonly string[],
  sampleRate = PCM_INPUT_SAMPLE_RATE
): PcmWavDataUriResult | null {
  const trimmed = trimLeadingTrailingSilencePcm16(chunks, sampleRate);
  if (!trimmed) {
    return null;
  }
  return buildPcmWavDataUri(trimmed.trimmedChunks, sampleRate);
}
