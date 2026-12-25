export interface VideoFrameResolution {
  width: number;
  height: number;
}

export interface VideoPlayerDisplayControls {
  ready: boolean;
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
  nextEpisodeUrl?: string | null;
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
