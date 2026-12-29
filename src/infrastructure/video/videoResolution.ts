export const HD_QUALITY_ERROR = '这条线路未达到高清要求（至少 1280 × 720）。请切换线路或选择其他影片。';

export type VideoSourceResolution = '720p' | '1080p' | '4K';

export function getVideoResolutionTier(width: number, height: number): VideoSourceResolution | null {
  if (classifyVideoDimensions(width, height) !== 'hd') return null;
  const longEdge = Math.max(width, height);
  const shortEdge = Math.min(width, height);
  if (longEdge >= 3840 && shortEdge >= 2160) return '4K';
  if (longEdge >= 1920 && shortEdge >= 1080) return '1080p';
  return '720p';
}

export function classifyVideoDimensions(width: number, height: number): 'unknown' | 'sd' | 'hd' {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return 'unknown';
  return Math.max(width, height) >= 1280 && Math.min(width, height) >= 720 ? 'hd' : 'sd';
}

export interface HlsVideoLevel {
  width: number;
  height: number;
  bitrate?: number;
  averageBitrate?: number;
  videoCodec?: string;
  frameRate?: number;
  isSupported?: boolean;
}

/** HLS 的 CODECS 可能以音频开头，BANDWIDTH 与 AVERAGE-BANDWIDTH 也不能混用。 */
export function parseHlsVideoLevel(line: string): HlsVideoLevel {
  const attributes = new Map<string, string>();
  for (const item of line.matchAll(/(?:^|[:,])\s*([\w-]+)=(?:"([^"]*)"|([^,]*))/g)) {
    attributes.set(item[1]!.toUpperCase(), (item[2] ?? item[3] ?? '').trim());
  }
  const resolution = /^(\d{1,5})x(\d{1,5})$/i.exec(attributes.get('RESOLUTION') ?? '');
  const codecs = (attributes.get('CODECS') ?? '').split(',').map(c => c.trim());
  const videoCodec = codecs.find(c => c && !/^(?:mp4a|ac-3|ec-3|ac-4|opus|flac|alac|stpp|wvtt)(?:\.|$)/i.test(c));
  return {
    width: Number(resolution?.[1]) || 0, height: Number(resolution?.[2]) || 0,
    bitrate: positive(attributes.get('BANDWIDTH')),
    averageBitrate: positive(attributes.get('AVERAGE-BANDWIDTH')),
    frameRate: positive(attributes.get('FRAME-RATE')),
    videoCodec,
    // 单独的音频备选不能作为视频起播档。
    isSupported: !resolution && !videoCodec && attributes.get('CODECS') ? false : undefined,
  };
}

function positive(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function videoConnectionProfile(): 'limited' | 'slow' | 'normal' {
  const network = (globalThis.navigator as { connection?: {
    saveData?: boolean; effectiveType?: string; downlink?: number;
  } } | undefined)?.connection;
  if (network?.saveData || /^(slow-2g|2g)$/.test(network?.effectiveType ?? '')) return 'limited';
  return network?.effectiveType === '3g' || (network?.downlink && network.downlink < 1.5) ? 'slow' : 'normal';
}

/** 只排除明确不能交给 MSE 的视频编码。无编码元数据时交给播放器判定。 */
export function canStartHlsLevel(level: HlsVideoLevel): boolean {
  if (level.isSupported !== undefined) return level.isSupported;
  if (!level.videoCodec || typeof MediaSource === 'undefined' || !MediaSource.isTypeSupported) return true;
  try { return MediaSource.isTypeSupported('video/mp4; codecs="' + level.videoCodec + '"'); }
  catch { return true; }
}

export function selectHdHlsLevels(levels: readonly HlsVideoLevel[]): {
  remove: number[];
  start: number;
} | null {
  const remove: number[] = [];
  const retained = levels.filter((level, index) => {
    const keep = classifyVideoDimensions(level.width, level.height) === 'hd' && canStartHlsLevel(level);
    if (!keep) remove.push(index);
    return keep;
  });
  const start = selectBestHlsLevel(retained);
  return start === null ? null : { remove: remove.reverse(), start };
}

/**
 * 仅选起播档，保留 ABR 的全部降级空间。普通网络按像素、平均码率、峰值码率择优。
 * 省流模式选择最低档；慢网优先 480p 内的低码率档。离线和手动最高档不受当前网速影响。
 */
export function selectBestHlsLevel(
  levels: readonly HlsVideoLevel[], options: { limited?: boolean; targetHeight?: number } = {},
): number | null {
  const network = options.limited === undefined ? videoConnectionProfile() : options.limited ? 'limited' : 'normal';
  const target = positive(options.targetHeight) || (network === 'limited' ? 1 : network === 'slow' ? 480 : Infinity);
  let best: { index: number; fits: boolean; pixels: number; rate: number; peak: number } | undefined;
  levels.forEach((level, index) => {
    const { width, height } = level;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0 || !canStartHlsLevel(level)) return;
    const pixels = width * height;
    const peak = positive(level.bitrate);
    const rate = positive(level.averageBitrate) || peak;
    const fits = Math.min(width, height) <= target && (network !== 'slow' || rate <= 1_200_000);
    // 没有满足上限的档时取最小可用档。相同分辨率在慢网优先较小的码率。
    if (best) {
      if (fits !== best.fits) {
        if (!fits) return;
      } else if (pixels !== best.pixels) {
        if (fits ? pixels < best.pixels : pixels > best.pixels) return;
      } else {
        const delta = rate - best.rate || peak - best.peak;
        if (network === 'normal' ? delta <= 0 : delta >= 0) return;
      }
    }
    best = { index, fits, pixels, rate, peak };
  });
  return best?.index ?? null;
}
