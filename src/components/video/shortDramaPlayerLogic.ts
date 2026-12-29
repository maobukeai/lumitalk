import type { VideoItemLike, VideoWatchHintLike } from './VideoPosterCard';

export const DRAMA_PLAYBACK_RATES = [1, 1.25, 1.5, 2, 3, 0.75] as const;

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
  clearMediaFavorites,
  isDramaFavorite,
  isMediaFavorite,
  loadDramaFavoriteKeys,
  loadMediaFavorites,
  removeMediaFavorite,
  toggleDramaFavorite,
  toggleMediaFavorite,
  type MediaFavoriteKind,
  type MediaFavoriteRecord,
} from '../../infrastructure/video/dramaFavorites';

export function cycleDramaPlaybackRate(current: number): number {
  const idx = DRAMA_PLAYBACK_RATES.findIndex((rate) => Math.abs(rate - current) < 0.01);
  if (idx < 0) return DRAMA_PLAYBACK_RATES[1];
  return DRAMA_PLAYBACK_RATES[(idx + 1) % DRAMA_PLAYBACK_RATES.length] ?? 1;
}

export function formatDramaRateLabel(rate: number): string {
  return Number.isInteger(rate) ? `${rate.toFixed(1)}x` : `${rate}x`;
}

/** 同一次触控板手势会带一串递减的惯性事件。方向反转或出现新的独立滚动才重新计数。 */
export class DramaWheelGesture {
  private lastTime = -Infinity;
  private distance = 0;
  private consumed = false;

  push(now: number, deltaY: number, deltaMode: number): 'next' | 'prev' | null {
    if (!Number.isFinite(deltaY) || !deltaY) return null;
    const pixels = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 480 : 1);
    if (now - this.lastTime >= 125 || this.distance * pixels < 0) {
      this.distance = 0;
      this.consumed = false;
    }
    this.lastTime = now;
    this.distance += pixels;
    if (this.consumed || Math.abs(this.distance) < 40) return null;
    this.consumed = true;
    return pixels > 0 ? 'next' : 'prev';
  }
}

/** 原生线程繁忙时 move 事件可能被合并，松手时仍有按下/抬起的屏幕坐标。 */
export function resolveDramaReleaseDy(
  dy: number,
  threshold: number,
  start: { x: number; y: number },
  end: { pageX: number; pageY: number },
): number {
  if (Math.abs(dy) >= threshold) return dy;
  const dx = end.pageX - start.x;
  const travel = end.pageY - start.y;
  if (!Number.isFinite(dx) || !Number.isFinite(travel) || Math.abs(travel) <= threshold ||
      Math.abs(travel) < Math.abs(dx) * 1.3) return dy;
  if (Math.abs(dy) >= 10 && travel * dy < 0) return dy;
  return travel;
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

/** 回滑时优先上一集。只有已落盘的分集文件才允许在单候播位换方向。 */
export function dramaPreviewTargets<T extends { contentType: string }>(
  episodes: readonly T[], index: number, nextDrama: T | undefined, movingBack: boolean, cachedPrevious = false,
): [T | undefined, T | undefined] {
  const next = episodes[index + 1];
  const previous = episodes[index - 1];
  if (movingBack && previous && next && (cachedPrevious || (previous.contentType === 'hls' && next.contentType === 'hls'))) {
    return [previous, next];
  }
  return [next ?? nextDrama, next ? episodes[index + 2] ?? nextDrama : undefined];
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
 *   - 仅当铺满会裁掉的总宽度或总高度不超过 5% 时才自动铺满，保护两侧文字与字幕。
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
  if (videoRatio >= 1) {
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
    const visibleFraction = Math.min(videoRatio / stageRatio, stageRatio / videoRatio);
    return visibleFraction >= 0.95 ? 'cover' : 'contain';
  }
  return 'contain';
}

export interface DramaStageLayout {
  isDesktopFrame: boolean;
  stageWidth: number;
  stageHeight: number;
  rotateCanvas: boolean;
}

/** Leave the lower third of a centred portrait frame free of the persistent side controls.
 * A short screen or larger accessibility font must still leave room for the top bar.
 */
export function dramaRailBottom(stageHeight: number, stageWidth: number, railHeight: number,
  topInset: number, bottomInset: number) {
  const pictureHeight = Math.min(stageHeight, stageWidth * 16 / 9);
  const subtitleClearance = Math.ceil(stageHeight / 2 - pictureHeight * 0.15);
  const available = stageHeight - topInset - 58 - railHeight;
  return Math.max(bottomInset + 52, Math.min(subtitleClearance, available));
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

/** 低矮的横屏窗口放不下纵向操作栏，沿用横屏播放器，避免和顶部按键重叠。 */
export function isCompactDramaLandscape(width: number, height: number): boolean {
  return Number.isFinite(width + height) && height > 0 && height <= 500 &&
    width >= 480 && width >= height * 1.25;
}

/**
 * 计算短剧播放器的舞台尺寸与旋转状态：
 * - 竖屏模式：宽屏设备按可用高度居中展示 9:16 竖框，手机窄屏满屏；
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
  const stageWidth = isDesktopFrame
    ? Math.min(Math.max(340, Math.round((safeH * 9) / 16)), safeW)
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

/**
 * 方案 B+ 左上极简冰透集数微标：不重复剧名，精炼展示当前集数或完结状态。
 */
export function formatDramaCompactTopBadge(params: {
  readonly episodeBadge: string;
  readonly remarks?: string | null;
  readonly episodeCount: number;
}): string {
  const badge = params.episodeBadge.trim() || '全集';
  const remarks = (params.remarks ?? '').trim();
  if (params.episodeCount <= 1 && remarks && !remarks.includes(badge) && remarks.length <= 8) {
    return `${badge} · ${remarks}`;
  }
  return badge;
}

export interface DramaBottomMetaDisplay {
  readonly tag: string | null;
  readonly subline: string;
}

/**
 * 方案 B+ 左下角精炼标签与副文案：提取单一类别轻标 + 来源/上滑引导，彻底去重。
 */
export function buildDramaBottomMetaLine(params: {
  readonly category?: string | null;
  readonly sourceName?: string | null;
  readonly hasNextAction: boolean;
  readonly isSingleEpisode: boolean;
}): DramaBottomMetaDisplay {
  const cleanTag = (params.category ?? '').trim();
  const cleanSource = (params.sourceName ?? '').trim();
  const swipeCopy = params.hasNextAction
    ? params.isSingleEpisode
      ? '上滑切剧'
      : '上滑切集'
    : '长按 2.0x 倍速';
  const subline = [cleanSource, swipeCopy].filter(Boolean).join(' · ');
  return {
    tag: cleanTag && cleanTag.length <= 12 ? cleanTag : null,
    subline,
  };
}

export type LandscapeGestureAxis = 'none' | 'seek' | 'brightness' | 'volume';
export type DramaGestureAxis = LandscapeGestureAxis | 'episode';
export type LandscapeTapZone = 'left' | 'center' | 'right';

/**
 * 将 PanResponder 屏幕坐标系位移 (dx, dy) 映射为短剧横屏画布的视觉位移 (visualDx, visualDy)：
 * - 未旋转（桌面宽屏 / 真横屏）：visualDx = dx（右滑为正），visualDy = dy（下滑为正）；
 * - 手机顺时针旋转 90° 伪横屏：物理向下(+dy) 对应视觉向右(+visualDx)，物理向左(-dx) 对应视觉向下(+visualDy)。
 */
export function mapDramaGestureDelta(params: {
  dx: number;
  dy: number;
  rotated: boolean;
}): { visualDx: number; visualDy: number } {
  const safeDx = Number.isFinite(params.dx) ? params.dx : 0;
  const safeDy = Number.isFinite(params.dy) ? params.dy : 0;
  if (!params.rotated) {
    return { visualDx: safeDx, visualDy: safeDy };
  }
  return {
    visualDx: safeDy,
    visualDy: -safeDx,
  };
}

/**
 * 将点击事件中的 (locationX, locationY) 还原为画布本地视觉坐标 (visualX, visualY)：
 * - 原生端（iOS/Android）或未旋转画布：locationX / locationY 已经是本地视觉坐标；
 * - Web 端 90° 顺时针旋转画布（react-native-web 使用旋转后物理 boundingClientRect 计算）：
 *   物理 locationY（从屏顶到屏底）对应视觉左→右 visualX，物理 locationX（从屏左到屏右）对应视觉底→顶，
 *   因此 visualX = locationY，visualY = stageHeight - locationX。
 */
export function resolveDramaVisualPoint(params: {
  locationX?: number;
  locationY?: number;
  pageX?: number;
  pageY?: number;
  stageWidth: number;
  stageHeight: number;
  rotated: boolean;
  isWeb: boolean;
}): { visualX: number; visualY: number } {
  const w = Number.isFinite(params.stageWidth) && params.stageWidth > 0 ? params.stageWidth : 1;
  const h = Number.isFinite(params.stageHeight) && params.stageHeight > 0 ? params.stageHeight : 1;
  const clamp = (val: number, max: number) => Math.max(0, Math.min(max, val));

  if (params.rotated && params.isWeb) {
    const rawPhysY =
      typeof params.locationY === 'number' && Number.isFinite(params.locationY)
        ? params.locationY
        : typeof params.pageY === 'number' && Number.isFinite(params.pageY)
          ? params.pageY
          : w / 2;
    const rawPhysX =
      typeof params.locationX === 'number' && Number.isFinite(params.locationX)
        ? params.locationX
        : typeof params.pageX === 'number' && Number.isFinite(params.pageX)
          ? params.pageX
          : h / 2;
    return {
      visualX: clamp(rawPhysY, w),
      visualY: clamp(h - rawPhysX, h),
    };
  }

  const rawX =
    typeof params.locationX === 'number' && Number.isFinite(params.locationX)
      ? params.locationX
      : typeof params.pageX === 'number' && Number.isFinite(params.pageX)
        ? params.pageX
        : w / 2;
  const rawY =
    typeof params.locationY === 'number' && Number.isFinite(params.locationY)
      ? params.locationY
      : typeof params.pageY === 'number' && Number.isFinite(params.pageY)
        ? params.pageY
        : h / 2;
  return {
    visualX: clamp(rawX, w),
    visualY: clamp(rawY, h),
  };
}

/**
 * 锁定横屏滑动手势意图：水平为主 → 快进快退；左半屏垂直 → 调亮度；右半屏垂直 → 调音量。
 */
export function resolveLandscapeGestureAxis(params: {
  visualDx: number;
  visualDy: number;
  startX: number;
  stageWidth: number;
  threshold?: number;
}): LandscapeGestureAxis {
  const threshold = params.threshold ?? 14;
  const absX = Math.abs(params.visualDx);
  const absY = Math.abs(params.visualDy);
  if (Math.hypot(absX, absY) < threshold) return 'none';
  if (absX >= absY * 1.15) return 'seek';
  if (absY >= absX * 1.15) {
    const safeWidth = params.stageWidth > 0 ? params.stageWidth : 1;
    return params.startX < safeWidth * 0.5 ? 'brightness' : 'volume';
  }
  return 'none';
}

/** Resolve once per gesture. A horizontal drag must never turn into an episode swipe. */
export function resolveDramaGestureAxis(params: {
  landscape: boolean;
  visualDx: number;
  visualDy: number;
  startX: number;
  stageWidth: number;
}): DramaGestureAxis {
  if (params.landscape) return resolveLandscapeGestureAxis(params);
  const x = Math.abs(params.visualDx);
  const y = Math.abs(params.visualDy);
  if (x >= 12 && x > y * 1.2) return 'seek';
  if (y >= 10 && y > x * 1.2) return 'episode';
  return 'none';
}

/** 计算横滑的目标秒数与相对偏移量，跨度随剧集长度调整。 */
export function computeLandscapeSeekTarget(params: {
  startSec: number;
  durationSec: number;
  visualDx: number;
  stageWidth: number;
}): { targetSec: number; deltaSec: number } {
  const duration =
    Number.isFinite(params.durationSec) && params.durationSec > 0 ? params.durationSec : 0;
  if (duration <= 0) return { targetSec: 0, deltaSec: 0 };
  const safeStart = Math.max(0, Math.min(duration, Number.isFinite(params.startSec) ? params.startSec : 0));
  const safeWidth = Number.isFinite(params.stageWidth) && params.stageWidth > 0 ? params.stageWidth : 640;
  const spanSec = Math.min(duration, Math.max(45, Math.min(180, duration * 0.6)));
  const rawDelta = (params.visualDx / safeWidth) * spanSec;
  const targetSec = Math.max(0, Math.min(duration, safeStart + rawDelta));
  return {
    targetSec,
    deltaSec: targetSec - safeStart,
  };
}

/**
 * 计算横屏左/右半屏上下滑动的目标亮度或音量（向上滑增大，向下滑减小）。
 */
export function computeLandscapeVerticalLevel(params: {
  startLevel: number;
  visualDy: number;
  stageHeight: number;
  min: number;
  max: number;
}): number {
  const min = Math.min(params.min, params.max);
  const max = Math.max(params.min, params.max);
  const safeStart = Math.max(min, Math.min(max, Number.isFinite(params.startLevel) ? params.startLevel : max));
  const travel = Math.max(140, (Number.isFinite(params.stageHeight) && params.stageHeight > 0 ? params.stageHeight : 390) * 0.62);
  const deltaRatio = -params.visualDy / travel;
  const next = Math.max(min, Math.min(max, safeStart + deltaRatio * (max - min)));
  return Math.round(next * 100) / 100;
}

/**
 * 将横屏点击横坐标划分为三区：左区快退、中区暂停/播放、右区快进。
 */
export function resolveLandscapeTapZone(params: {
  tapX: number;
  stageWidth: number;
}): LandscapeTapZone {
  const safeWidth = Number.isFinite(params.stageWidth) && params.stageWidth > 0 ? params.stageWidth : 1;
  const ratio = Math.max(0, Math.min(1, params.tapX / safeWidth));
  if (ratio < 0.32) return 'left';
  if (ratio > 0.68) return 'right';
  return 'center';
}
