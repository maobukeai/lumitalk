import { getVoicePaletteEntry } from '../content/voicePalette';

export type VoiceWaveMode = 'idle' | 'ambient' | 'playing';
export type VoiceWaveSize = 'mini' | 'pill' | 'row' | 'hero';
export type VoiceWaveCadence = 'warm' | 'bright' | 'calm' | 'lively';

export interface VoiceWaveGeometry {
  readonly boxWidth: number;
  readonly boxHeight: number;
  readonly barWidth: number;
  readonly gap: number;
  readonly minBarHeight: number;
  readonly maxBarHeight: number;
}

export interface VoiceWaveBarSpec {
  readonly index: number;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly opacity: number;
  readonly delayMs: number;
  readonly durationMs: number;
  readonly curveIndex: 0 | 1 | 2;
  readonly minScaleY: number;
  readonly maxScaleY: number;
  readonly isCore: boolean;
}

const SIZE_GEOMETRY: Record<VoiceWaveSize, VoiceWaveGeometry> = {
  mini: {
    boxWidth: 18,
    boxHeight: 15,
    barWidth: 2.2,
    gap: 1.7,
    minBarHeight: 4,
    maxBarHeight: 13,
  },
  pill: {
    boxWidth: 21,
    boxHeight: 17,
    barWidth: 2.4,
    gap: 2.0,
    minBarHeight: 5,
    maxBarHeight: 15,
  },
  row: {
    boxWidth: 24,
    boxHeight: 20,
    barWidth: 2.7,
    gap: 2.2,
    minBarHeight: 6,
    maxBarHeight: 18,
  },
  hero: {
    boxWidth: 29,
    boxHeight: 24,
    barWidth: 3.2,
    gap: 2.6,
    minBarHeight: 7,
    maxBarHeight: 22,
  },
};

/** 雕塑感五柱轮廓基准（外柔中挺，保证即使静止也比平直竖线更有层次） */
const SCULPTED_WEIGHTS: readonly number[] = [0.42, 0.78, 1.0, 0.72, 0.38];
const SCULPTED_WIDTH_SCALE: readonly number[] = [0.86, 0.96, 1.12, 0.96, 0.86];
const SCULPTED_OPACITY: readonly number[] = [0.62, 0.86, 1.0, 0.84, 0.6];
const CURVE_SEQUENCE: readonly (0 | 1 | 2)[] = [0, 1, 2, 0, 1];

const CADENCE_TIMING: Record<
  VoiceWaveCadence,
  {
    readonly ambientBaseMs: number;
    readonly ambientStepMs: number;
    readonly playingBaseMs: number;
    readonly playingStepMs: number;
    readonly ambientMinScale: number;
    readonly ambientMaxScale: number;
  }
> = {
  warm: {
    ambientBaseMs: 1580,
    ambientStepMs: 135,
    playingBaseMs: 620,
    playingStepMs: 80,
    ambientMinScale: 0.38,
    ambientMaxScale: 1.14,
  },
  bright: {
    ambientBaseMs: 1320,
    ambientStepMs: 110,
    playingBaseMs: 540,
    playingStepMs: 68,
    ambientMinScale: 0.35,
    ambientMaxScale: 1.16,
  },
  calm: {
    ambientBaseMs: 1880,
    ambientStepMs: 160,
    playingBaseMs: 700,
    playingStepMs: 90,
    ambientMinScale: 0.44,
    ambientMaxScale: 1.1,
  },
  lively: {
    ambientBaseMs: 1180,
    ambientStepMs: 96,
    playingBaseMs: 500,
    playingStepMs: 62,
    ambientMinScale: 0.32,
    ambientMaxScale: 1.18,
  },
};

/**
 * 按音色性格匹配有机声纹呼吸律动，让「温暖 / 清亮 / 松弛 / 灵动」各自有独特的节奏感。
 */
export function resolveVoiceWaveCadence(voiceId?: string | null): VoiceWaveCadence {
  const key = (voiceId ?? '').trim().toLowerCase();
  if (!key) return 'warm';
  if (
    key === 'sulafat' ||
    key === 'aoede' ||
    key === 'marin' ||
    key === 'ballad' ||
    key.includes('warm') ||
    key.includes('温暖') ||
    key.includes('柔和')
  ) {
    return 'warm';
  }
  if (
    key === 'zephyr' ||
    key === 'kore' ||
    key === 'shimmer' ||
    key === 'coral' ||
    key === 'echo' ||
    key.includes('清亮') ||
    key.includes('清晰')
  ) {
    return 'bright';
  }
  if (
    key === 'enceladus' ||
    key === 'orus' ||
    key === 'charon' ||
    key === 'cedar' ||
    key === 'sage' ||
    key === 'alloy' ||
    key.includes('松弛') ||
    key.includes('沉稳')
  ) {
    return 'calm';
  }
  if (
    key === 'leda' ||
    key === 'puck' ||
    key === 'fenrir' ||
    key === 'verse' ||
    key === 'ash' ||
    key.includes('灵动') ||
    key.includes('轻快')
  ) {
    return 'lively';
  }
  return 'warm';
}

export function resolveVoiceWaveGeometry(size: VoiceWaveSize): VoiceWaveGeometry {
  return SIZE_GEOMETRY[size];
}

/**
 * 计算 5 根声纹柱的尺寸、透明度层级与错峰呼吸节拍（纯函数，零 RN 依赖，100% 稳定无布局抖动）。
 */
export function resolveVoiceWaveBars(params: {
  readonly voiceId?: string | null;
  readonly customBars?: readonly number[];
  readonly size: VoiceWaveSize;
  readonly mode: VoiceWaveMode;
}): readonly VoiceWaveBarSpec[] {
  const { voiceId, customBars, size, mode } = params;
  const geom = SIZE_GEOMETRY[size];
  const cadence = resolveVoiceWaveCadence(voiceId);
  const timing = CADENCE_TIMING[cadence];

  let rawSource: readonly number[];
  if (customBars && customBars.length >= 5) {
    rawSource = customBars.slice(0, 5);
  } else if (voiceId?.trim()) {
    const [, , , , paletteBars] = getVoicePaletteEntry(voiceId);
    rawSource = paletteBars.length >= 5 ? paletteBars.slice(0, 5) : [9, 18, 24, 14, 8];
  } else {
    rawSource = [9, 18, 24, 14, 8];
  }

  const rawMax = Math.max(1, ...rawSource);

  return SCULPTED_WEIGHTS.map((sculptWeight, index) => {
    const normalized = Math.max(0.2, Math.min(1, (rawSource[index] ?? 12) / rawMax));
    // 将音色专属声纹特征与雕塑感黄金弧度 45%/55% 融合，既有音色区分又保持视觉均衡优雅
    const blended = normalized * 0.45 + sculptWeight * 0.55;
    const heightPx = Math.max(
      geom.minBarHeight,
      Math.min(
        geom.maxBarHeight,
        Math.round(geom.minBarHeight + blended * (geom.maxBarHeight - geom.minBarHeight))
      )
    );
    const widthPx =
      Math.round(geom.barWidth * (SCULPTED_WIDTH_SCALE[index] ?? 1) * 10) / 10;
    const isPlaying = mode === 'playing';
    const baseMs = isPlaying ? timing.playingBaseMs : timing.ambientBaseMs;
    const stepMs = isPlaying ? timing.playingStepMs : timing.ambientStepMs;
    // 左到右波浪式推进并带轻微非对称周期，杜绝机械节拍器感
    const durationJitter = (index % 3) * (isPlaying ? 55 : 140);
    const durationMs = baseMs + durationJitter;
    const delayMs = index * stepMs;

    return {
      index,
      widthPx,
      heightPx,
      opacity: isPlaying ? Math.min(1, (SCULPTED_OPACITY[index] ?? 0.85) + 0.12) : (SCULPTED_OPACITY[index] ?? 0.85),
      delayMs,
      durationMs,
      curveIndex: CURVE_SEQUENCE[index] ?? 0,
      minScaleY: isPlaying ? 0.28 : timing.ambientMinScale,
      maxScaleY: isPlaying ? 1.14 : timing.ambientMaxScale,
      isCore: index === 2,
    };
  });
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.replace('#', '').trim();
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      parseInt(clean[0]! + clean[0]!, 16),
      parseInt(clean[1]! + clean[1]!, 16),
      parseInt(clean[2]! + clean[2]!, 16),
    ];
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const n = parseInt(clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  return null;
}

export function hexToRgbaSafe(hex: string, alpha: number, fallbackRgb = '217, 109, 59'): string {
  const safeAlpha = Math.max(0, Math.min(1, alpha));
  const rgb = parseHexRgb(hex);
  if (!rgb) return `rgba(${fallbackRgb}, ${safeAlpha})`;
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${safeAlpha})`;
}

/**
 * 将主色与提亮/加深目标色柔和混合，用于构建声纹柱的立体高光渐变。
 */
export function mixHexColor(baseHex: string, targetHex: string, ratio: number): string {
  const a = parseHexRgb(baseHex);
  const b = parseHexRgb(targetHex);
  if (!a || !b) return baseHex;
  const t = Math.max(0, Math.min(1, ratio));
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `#${[r, g, bl].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
