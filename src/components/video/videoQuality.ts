import { canStartHlsLevel, classifyVideoDimensions, selectBestHlsLevel, type HlsVideoLevel } from '../../infrastructure/video/videoResolution';
import type { VideoFrameResolution } from './videoPlayerTypes';

export interface VideoQualityChoice extends VideoFrameResolution {
  /** Stable across playlist reordering. Never persist a manifest's numeric index. */
  id: string;
  level?: number;
  bitrate?: number;
  codec?: string;
  frameRate?: number;
}

export interface VideoQualityInfo {
  mode: 'level' | 'limit';
  choices: VideoQualityChoice[];
  /** Bit rate advertised for the current stream, not a bandwidth measurement. */
  bitrate?: number;
  sourceSizeOnly?: boolean;
}

interface QualityLevel extends HlsVideoLevel {
  videoRange?: string;
}

interface NativeTrack {
  size: VideoFrameResolution;
  isSupported?: boolean;
}

function validSize(size: VideoFrameResolution) {
  return Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0;
}

export function declaredBitrate(...rates: (number | null | undefined)[]): number | undefined {
  return rates.find((rate): rate is number => typeof rate === 'number' && Number.isFinite(rate) && rate > 0);
}

export function formatDeclaredBitrate(bps?: number) {
  if (!bps || !Number.isFinite(bps) || bps <= 0) return '';
  return bps >= 1_000_000 ? `${+(bps / 1_000_000).toFixed(2)} Mbps` : `${Math.round(bps / 1000)} kbps`;
}

function descending(a: VideoQualityChoice, b: VideoQualityChoice) {
  return b.width * b.height - a.width * a.height || (b.bitrate ?? 0) - (a.bitrate ?? 0);
}

/** A manually chosen variant may move in a new episode. Keep its identity, never the URL. */
export function webQualityChoices(levels: readonly QualityLevel[]) {
  const best = selectBestHlsLevel(levels, { limited: false });
  const distinct = new Map<string, VideoQualityChoice>();
  levels.forEach((item, level) => {
    if (!validSize(item) || !canStartHlsLevel(item)) return;
    const { width, height, videoCodec, frameRate, videoRange } = item;
    const bitrate = declaredBitrate(item.averageBitrate, item.bitrate);
    const id = [width, height, bitrate, videoCodec, frameRate, videoRange].join('-');
    if (distinct.has(id) && level !== best) return;
    distinct.set(id, { id: level === best ? 'highest' : id, width, height, level, bitrate,
      codec: videoCodec?.split('.')[0], frameRate });
  });
  return [...distinct.values()].sort(descending);
}

/** expo-video constrains both axes of the actual track. Do not transpose portrait streams. */
export function nativeQualityChoices(tracks: readonly NativeTrack[], enforceHd: boolean) {
  const distinct = new Map<string, VideoQualityChoice>();
  for (const { size, isSupported } of tracks) {
    if (isSupported === false || !validSize(size)) continue;
    const { width, height } = size;
    if (enforceHd && classifyVideoDimensions(width, height) !== 'hd') continue;
    const id = `${width}x${height}`;
    distinct.set(id, { id, width, height });
  }
  const choices = [...distinct.values()].sort(descending);
  if (choices[0]) choices[0].id = 'highest';
  return choices;
}

export function selectedQualityChoice(choices: readonly VideoQualityChoice[] | undefined, preference: string) {
  return choices && choices.length > 1 ? choices.find(choice => choice.id === preference) : undefined;
}
