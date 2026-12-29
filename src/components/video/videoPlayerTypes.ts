export interface VideoFrameResolution {
  width: number;
  height: number;
}

export interface VideoPlayerDisplayControls {
  /** 对应的播放地址，避免切集的一帧里复用上一集的缓存状态。 */
  mediaUrl?: string;
  ready: boolean;
  /** 正在显示可交互的播放失败提示。 */
  failed?: boolean;
  /** 原生播放器等待数据时会先报告停止播放，界面不能将这段时间当作用户暂停。 */
  waitingForData?: boolean;
  /** 首帧之后的缓冲状态，仅用于现有控件的状态文案。 */
  buffering?: boolean;
  /** 已出首帧且没有缓冲，允许后台加载下一集。 */
  canPrefetch: boolean;
  /** 短剧首帧已出，允许先取后续的轻量地址。 */
  canResolve?: boolean;
  playing: boolean;
  muted: boolean;
  volume: number;
  togglePlayback: () => void;
  seekTo: (seconds: number) => void;
  toggleMute: () => void;
  setVolume: (level: number) => void;
  outroCountdownActive?: boolean;
  mediaFormat: 'hls' | 'progressive';
  resolution?: VideoFrameResolution;
  quality?: import('./videoQuality').VideoQualityInfo;
  enhancementStatus?: string;
  viaProxy: boolean;
  enterFullscreen?: () => Promise<void>;
  togglePictureInPicture?: () => Promise<void>;
  pictureInPictureActive: boolean;
}

export interface VideoPlayerProps {
  mediaUrl: string;
  type: 'hls' | 'progressive';
  title: string;
  enforceHd?: boolean;
  qualityPreference?: string;
  onQualityFallback?: (preference: 'auto') => void;
  posterUrl?: string | null;
  isLive?: boolean;
  autoPlay?: boolean;
  initialPositionSec?: number;
  initialMuted?: boolean;
  initialVolume?: number;
  playbackRate?: number;
  skipIntroSec?: number;
  skipOutroSec?: number;
  aspectMode?: 'contain' | 'cover';
  /** Android 12+ / iOS 退回桌面自动进入画中画 */
  autoPipOnBackground?: boolean;
  integratedControls?: boolean;
  showToolbar?: boolean;
  hasPrevEpisode?: boolean;
  hasNextEpisode?: boolean;
  /** 短剧的快速连滑需要更早准备下一集。 */
  shortDrama?: boolean;
  /** 快速切集时，给已准备的播放器几帧时间直接出画。 */
  deferFeedback?: boolean;
  nextEpisodeUrl?: string | null;
  nextEpisodeType?: 'hls' | 'progressive';
  nextEpisodeTitle?: string;
  nextEpisodePosterUrl?: string | null;
  followingDrama?: import('./nativeDramaQueue').DramaTarget & { playlists?: readonly string[] };
  onPrevEpisode?: () => void;
  onNextEpisode?: () => void;
  onPlaybackRateChange?: (rate: number) => void;
  onDisplayControlsChange?: (controls: VideoPlayerDisplayControls | null) => void;
  onTimeSnapshot?: (currentSec: number, durationSec: number) => void;
  onProgress?: (currentSec: number, durationSec: number) => void;
  onEnded?: () => void;
  onSwitchLine?: () => void;
  hasAlternateLines?: boolean;
}
