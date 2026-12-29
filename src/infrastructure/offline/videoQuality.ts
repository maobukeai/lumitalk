import {
  canStartHlsLevel, selectBestHlsLevel, type HlsVideoLevel,
} from '../video/videoResolution';
import { DownloadIssue, type DownloadQuality, type SavedMedia } from './model';

const VIDEO_CODECS: Readonly<Record<string, string>> = {
  avc1: 'AVC', avc3: 'AVC', hvc1: 'HEVC', hev1: 'HEVC', av01: 'AV1',
  vp09: 'VP9', vp9: 'VP9', dvhe: 'Dolby Vision', dvh1: 'Dolby Vision',
};

function codecName(codec?: string) {
  const family = codec?.split('.')[0]?.toLowerCase();
  return family && Object.prototype.hasOwnProperty.call(VIDEO_CODECS, family) ? VIDEO_CODECS[family] : undefined;
}

export function describeDownload(level: HlsVideoLevel): SavedMedia['videoQuality'] {
  const { width, height, videoCodec, averageBitrate, bitrate } = level;
  if (!width || !height) return undefined;
  return { width, height, codec: codecName(videoCodec), bitrate: averageBitrate || bitrate || undefined };
}

export interface DownloadVideoOptions {
  quality?: DownloadQuality;
  /** undefined 表示环境没有能力探测接口。 */
  supports?: (level: HlsVideoLevel) => Promise<boolean | undefined>;
}

/** 只在用户下载时调用。查询的是本机解码能力，不向外部发送片源信息。 */
async function supportsOfflineVideo(level: HlsVideoLevel): Promise<boolean | undefined> {
  const { width, height, videoCodec, frameRate, bitrate, averageBitrate } = level;
  if (!videoCodec || !width || !height) return undefined;
  if (!/^[\w.-]{1,96}$/.test(videoCodec) || !codecName(videoCodec)) return false;
  const fps = frameRate || 30;
  if (globalThis.navigator?.product !== 'ReactNative') {
    if (typeof document === 'undefined') return undefined;
    const mse = typeof MediaSource !== 'undefined' && globalThis.navigator?.vendor !== 'Apple Computer, Inc.';
    if (mse && !canStartHlsLevel(level)) return false;
    const caps = globalThis.navigator?.mediaCapabilities;
    if (!caps?.decodingInfo) return undefined;
    const info = await caps.decodingInfo({
      type: mse ? 'media-source' : 'file',
      video: {
        contentType: 'video/mp4; codecs="' + videoCodec + '"', width, height, framerate: fps,
        bitrate: averageBitrate || bitrate || Math.round(width * height * fps * 0.1),
      },
    });
    return info.supported && info.smooth;
  }
  const { requireOptionalNativeModule } = require('expo') as typeof import('expo');
  const native = requireOptionalNativeModule<{
    supportsVideoAsync?: (codec: string, width: number, height: number, fps: number) => Promise<boolean>;
  }>('QingyuOffline');
  return native?.supportsVideoAsync?.(videoCodec, width, height, fps);
}

/** 离线播放无法自适应降档，扩展编码只有在本机确认可解码后才进入候选。 */
export async function selectDownloadLevel<T extends HlsVideoLevel>(
  levels: readonly T[], { quality = 'best', supports = supportsOfflineVideo }: DownloadVideoOptions,
): Promise<T> {
  const candidates = await Promise.all(levels.map(async level => {
    if (level.isSupported === false) return null;
    const standard = !level.videoCodec || codecName(level.videoCodec) === 'AVC';
    let supported: boolean | undefined;
    try { supported = await supports(level); } catch { /* 旧版客户端只保留兼容档。 */ }
    if (supported === false || (!supported && !standard)) return null;
    return { ...level, isSupported: true, standard };
  }));
  const playable = candidates.filter(v => v !== null);
  if (!playable.length) throw new DownloadIssue('未确认本机可流畅播放这条线路的编码，请换一条线路下载。');
  const avc = playable.filter(v => v.standard && v.videoCodec);
  const pool = quality === 'compatible' && avc.length ? avc : playable;
  const targetHeight = quality === '1080' ? 1080 : quality === '720' ? 720 : undefined;
  const index = selectBestHlsLevel(pool, { limited: false, targetHeight });
  if (index !== null) return pool[index]!;
  // 无宽高的旧清单维持原有按带宽选择的兼容路径。
  return pool.reduce((a, b) => (b.bitrate || 0) > (a.bitrate || 0) ? b : a);
}
