import { preloadComponent } from '../preloadComponent';

export const { Component: LazyShortDramaPlayerSheet, preload: preloadDramaPlayer } = preloadComponent(() =>
  import('./ShortDramaPlayerSheet').then((m) => m.ShortDramaPlayerSheet)
);
export const { Component: LazyVideoDetailSheet, preload: preloadVideoPlayer } = preloadComponent(() =>
  import('./VideoDetailSheet').then((m) => m.VideoDetailSheet)
);
