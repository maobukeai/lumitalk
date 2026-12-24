import type { VideoItemLike, VideoWatchHintLike } from './VideoPosterCard';

export const DRAMA_PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.75] as const;

export type DramaSwipeAction =
  | { type: 'episode'; index: number }
  | { type: 'drama'; index: number }
  | { type: 'none' };

export type DramaWatchRecordLike = VideoWatchHintLike & {
  lineId?: string;
  episodeId?: string;
  skipIntroSec?: number;
  skipOutroSec?: number;
  playbackRate?: number;
  watchedEpisodeIds?: string[];
};

export interface DramaInitialPlayback {
  lineId: string;
  episodeId: string;
  episodeIndex: number;
  positionSec: number;
}

export {
  clearDramaFavorites as resetDramaFavoritesForTest,
  isDramaFavorite,
  loadDramaFavoriteKeys,
  toggleDramaFavorite,
} from '../../infrastructure/video/dramaFavorites';

export function cycleDramaPlaybackRate(current: number): number {
  const idx = DRAMA_PLAYBACK_RATES.findIndex((rate) => Math.abs(rate - current) < 0.01);
  if (idx < 0) return DRAMA_PLAYBACK_RATES[1];
  return DRAMA_PLAYBACK_RATES[(idx + 1) % DRAMA_PLAYBACK_RATES.length] ?? 1;
}

export function formatDramaRateLabel(rate: number): string {
  return Number.isInteger(rate) ? `${rate.toFixed(1)}x` : `${rate}x`;
}

export function resolveDramaSwipeAction(params: {
  direction: 'next' | 'prev';
  activeEpisodeIndex: number;
  episodeCount: number;
  currentDramaIndex: number;
  catalogLength: number;
}): DramaSwipeAction {
  const { direction, activeEpisodeIndex, episodeCount, currentDramaIndex, catalogLength } = params;
  if (direction === 'next') {
    if (episodeCount > 1 && activeEpisodeIndex >= 0 && activeEpisodeIndex < episodeCount - 1) {
      return { type: 'episode', index: activeEpisodeIndex + 1 };
    }
    if (currentDramaIndex >= 0 && currentDramaIndex < catalogLength - 1) {
      return { type: 'drama', index: currentDramaIndex + 1 };
    }
    return { type: 'none' };
  }
  if (episodeCount > 1 && activeEpisodeIndex > 0) {
    return { type: 'episode', index: activeEpisodeIndex - 1 };
  }
  if (currentDramaIndex > 0 && catalogLength > 0) {
    return { type: 'drama', index: currentDramaIndex - 1 };
  }
  return { type: 'none' };
}

export function resolveDramaInitialPlayback(
  video: VideoItemLike,
  watchRecord?: DramaWatchRecordLike | null
): DramaInitialPlayback {
  const lines = video.lines.filter((line) => line.episodes.length > 0);
  const line = lines.find((entry) => entry.id === watchRecord?.lineId) ?? lines[0];
  if (!line || line.episodes.length === 0) {
    return { lineId: '', episodeId: '', episodeIndex: 0, positionSec: 0 };
  }
  const byIdIndex = line.episodes.findIndex((ep) => ep.id === watchRecord?.episodeId);
  const byTitleIndex =
    watchRecord?.episodeTitle && line.episodes[byIdIndex]?.title !== watchRecord.episodeTitle
      ? line.episodes.findIndex((ep) => ep.title === watchRecord.episodeTitle)
      : -1;
  const fallbackIndex =
    typeof watchRecord?.episodeIndex === 'number' &&
    watchRecord.episodeIndex >= 0 &&
    watchRecord.episodeIndex < line.episodes.length
      ? watchRecord.episodeIndex
      : 0;
  const episodeIndex = byTitleIndex >= 0 ? byTitleIndex : byIdIndex >= 0 ? byIdIndex : fallbackIndex;
  const episode = line.episodes[episodeIndex] ?? line.episodes[0]!;
  const canResume = Boolean(
    watchRecord &&
      !video.isLive &&
      watchRecord.positionSec > 3 &&
      (!watchRecord.episodeTitle || episode.title === watchRecord.episodeTitle) &&
      (watchRecord.durationSec <= 0 || watchRecord.positionSec < watchRecord.durationSec - 2)
  );
  return {
    lineId: line.id,
    episodeId: episode.id,
    episodeIndex,
    positionSec: canResume ? Math.floor(watchRecord!.positionSec) : 0,
  };
}

export type DramaAspectPreference = 'auto' | 'cover' | 'contain';

export interface DramaAspectResolution {
  width: number;
  height: number;
}

/**
 * 智能决定短剧播放器的画面适配方式：
 * - 用户手动选择 `cover` / `contain` 时直接遵守；
 * - 默认 `auto`：
 *   - 尚未测得视频分辨率时先用 `contain`，避免横屏短剧/漫剧首帧先被放大裁切再回缩；
 *   - 测得为横屏或近方形画面（宽高比 >= 1.02，如 16:9 / 4:3 漫剧）一律 `contain` 完整展示，绝不强行放大裁切；
 *   - 正常竖屏短剧（宽高比 < 1.02）在竖屏舞台比例接近时自动 `cover` 沉浸铺满。
 */
export function resolveDramaAspectMode(params: {
  preference: DramaAspectPreference;
  resolution?: DramaAspectResolution | null;
  stageWidth?: number;
  stageHeight?: number;
}): 'cover' | 'contain' {
  const { preference, resolution, stageWidth, stageHeight } = params;
  if (preference === 'cover' || preference === 'contain') {
    return preference;
  }
  if (!resolution || !Number.isFinite(resolution.width) || !Number.isFinite(resolution.height)) {
    return 'contain';
  }
  if (resolution.width <= 0 || resolution.height <= 0) {
    return 'contain';
  }
  const videoRatio = resolution.width / resolution.height;
  // 横屏（16:9 / 4:3 / 21:9）或方屏（1:1）：完整显示，禁止裁剪成竖屏
  if (videoRatio >= 1.02) {
    return 'contain';
  }
  // 竖屏视频：仅当舞台也是竖屏且纵横比差异不过大时启用 cover 沉浸铺满
  if (
    typeof stageWidth === 'number' &&
    typeof stageHeight === 'number' &&
    stageWidth > 0 &&
    stageHeight > 0
  ) {
    const stageRatio = stageWidth / stageHeight;
    if (stageRatio >= 1) {
      return 'contain';
    }
    const distortion = Math.max(videoRatio / stageRatio, stageRatio / videoRatio);
    if (distortion > 1.45) {
      return 'contain';
    }
  }
  return 'cover';
}

export interface DramaStageLayout {
  isDesktopFrame: boolean;
  stageWidth: number;
  stageHeight: number;
  rotateCanvas: boolean;
}

/**
 * 判断视频解码分辨率是否属于横屏画幅（16:9 / 4:3 等宽大于高，且宽高比 >= 1.15）。
 * 用于在竖屏短剧页自动展示「全屏横屏观看」入口。
 */
export function isLandscapeVideoResolution(
  resolution?: DramaAspectResolution | null
): boolean {
  if (!resolution || !Number.isFinite(resolution.width) || !Number.isFinite(resolution.height)) {
    return false;
  }
  if (resolution.width <= 0 || resolution.height <= 0) return false;
  return resolution.width / resolution.height >= 1.15;
}

/**
 * 计算短剧播放器的舞台尺寸与旋转状态：
 * - 竖屏模式：宽屏设备居中展示 9:16 竖框（340~440px），手机窄屏满屏；
 * - 横屏模式：
 *   - 竖握手机（windowHeight > windowWidth）：画布宽高互换并顺时针旋转 90° 满屏横看，无需销毁播放器；
 *   - 电脑/平板宽屏（windowWidth >= windowHeight）：释放竖框限制，展开为全视口横屏大画布。
 */
export function resolveDramaStageLayout(params: {
  windowWidth: number;
  windowHeight: number;
  landscapeMode: boolean;
}): DramaStageLayout {
  const safeW = Number.isFinite(params.windowWidth) && params.windowWidth > 0 ? params.windowWidth : 390;
  const safeH = Number.isFinite(params.windowHeight) && params.windowHeight > 0 ? params.windowHeight : 844;
  if (params.landscapeMode) {
    if (safeH > safeW) {
      return {
        isDesktopFrame: false,
        stageWidth: safeH,
        stageHeight: safeW,
        rotateCanvas: true,
      };
    }
    return {
      isDesktopFrame: false,
      stageWidth: safeW,
      stageHeight: safeH,
      rotateCanvas: false,
    };
  }
  const isDesktopFrame = safeW >= 600;
  const maxPortraitStageWidth = safeH >= 960 ? 540 : 440;
  const stageWidth = isDesktopFrame
    ? Math.min(maxPortraitStageWidth, Math.max(340, Math.floor((safeH * 9) / 16)), safeW)
    : safeW;
  return {
    isDesktopFrame,
    stageWidth,
    stageHeight: safeH,
    rotateCanvas: false,
  };
}

export function formatDramaEpisodeBadge(
  episodeTitle: string | undefined,
  episodeIndex: number,
  totalEpisodes: number
): string {
  const safeTotal = Math.max(0, totalEpisodes);
  const cleanTitle = (episodeTitle ?? '').trim();
  if (safeTotal <= 1) {
    if (/合全集|全集|完整/i.test(cleanTitle)) return '合全集';
    return cleanTitle && cleanTitle.length <= 10 ? cleanTitle : '全集';
  }
  const safeIndex = Math.max(0, Math.min(safeTotal - 1, episodeIndex));
  return `第 ${safeIndex + 1} / ${safeTotal} 集`;
}
