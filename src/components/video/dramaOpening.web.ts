import { warmVideoPlaybackTarget, type WarmableVideoItem, type WarmableWatchRecord } from './videoPlaybackWarmup';

export { scheduleDramaOpening } from './videoPlaybackWarmup';

export function DramaOpeningView() {
  return null;
}

export function warmVideoSelection(video: WarmableVideoItem, record?: WarmableWatchRecord | null) {
  warmVideoPlaybackTarget(video, record, { isWeb: true });
}
