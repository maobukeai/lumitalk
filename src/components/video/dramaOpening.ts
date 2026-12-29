import { createElement, useLayoutEffect, useReducer } from 'react';
import { AppState, Platform } from 'react-native';
import type { VideoPlayer, VideoSourceObject } from 'expo-video';
import { isFanqiePlaybackPlaceholder } from '../../infrastructure/video/fanqieDramaSource';
import { AndroidDramaPlaylists } from './androidDramaPlaylists';
import { NativeDramaQueue, type DramaTarget } from './nativeDramaQueue';
import { buildNativeBufferOptions, isLocalVideoFile, shouldLimitVideoPrefetch } from './videoPlaybackTuning';
import {
  pickTargetEpisodeForWarmup, resolvePlaybackEpisode, scheduleDramaOpening as prepareMetadata,
  warmVideoPlaybackTarget, type WarmableVideoItem, type WarmableWatchRecord,
} from './videoPlaybackWarmup';

// 本地文件可能在画面挂载前完成解码。先把空播放器绑定到最终的纹理，再提供片源，
// 避免切换解码表面时出现周期性黑帧。已装载的候播无需再换源。
const waitingForView = new WeakMap<VideoPlayer, VideoSourceObject>();

export function createPlaybackPlayer(
  create: typeof import('expo-video').createVideoPlayer, source: VideoSourceObject, hasPlaybackView = true,
) {
  if (!hasPlaybackView || Platform.OS !== 'android' || !isLocalVideoFile(source.uri)) return create(source);
  const player = create(null);
  waitingForView.set(player, source);
  return player;
}

/** 原生候播会先于 React 视图释放。阻止排队中的布局与超时回调再装入文件。 */
export function releasePlaybackPlayer(player: VideoPlayer) {
  waitingForView.delete(player);
  player.release();
}

export function dramaSourceBinding(player: VideoPlayer, onError?: () => void) {
  const source = waitingForView.get(player);
  if (!source) return;
  let frame: number | undefined;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const cancel = () => {
    clearTimeout(fallback);
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  };
  const start = () => {
    cancel();
    if (disposed || waitingForView.get(player) !== source) return;
    waitingForView.delete(player);
    try {
      player.replace(source, true);
    } catch {
      // 同步失败时原生层可能没有机会发送状态通知，仍允许用户重试。
      onError?.();
    }
  };
  return {
    mount() {
      disposed = false;
      // 重挂时尺寸未变，部分原生视图不会再次报告布局。只给已挂载的视图兜底。
      if (waitingForView.has(player)) fallback = setTimeout(start, 480);
    },
    onLayout() {
      if (disposed || frame !== undefined || !waitingForView.has(player)) return;
      // onLayout 可能先于 Android 提交纹理。让完整的一帧通过后再启动本地解码。
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(start); });
    },
    dispose() {
      disposed = true;
      cancel();
    },
  };
}

export function createMutedStandby(
  target: DramaTarget, uri: string, maxMiB: number, seconds = 4, stage?: { spare?: VideoPlayer },
) {
  let spare = stage?.spare;
  // 书城冷启动无需装入视频组件，直到确实准备播放时才初始化原生播放器。
  const { createVideoPlayer } = require('expo-video') as typeof import('expo-video');
  const source: VideoSourceObject = {
    uri,
    contentType: /\.m3u8(?:\?|$)/i.test(uri) ? 'hls' : target.type,
    metadata: { title: target.title, artwork: target.posterUrl || undefined },
  };
  // 只在 Android 复用已清空的 ExoPlayer。该平台的 replace 和 replaceAsync 都异步装载媒体。
  if (spare) {
    try {
      spare.replace(source, true);
    } catch {
      spare.release();
      spare = undefined;
    }
  }
  const player = spare ?? createPlaybackPlayer(createVideoPlayer, source, !!stage);
  try {
    player.muted = true;
    player.bufferOptions = {
      ...buildNativeBufferOptions(false, uri),
      preferredForwardBufferDuration: seconds,
      maxBufferBytes: maxMiB * 1024 * 1024,
      prioritizeTimeOverSizeThreshold: false,
    };
    return player;
  } catch (error) {
    releasePlaybackPlayer(player);
    throw error;
  }
}

// Android 会为每个媒体会话重新下载远程封面，即使该集只在后台候播。
// 应用里的封面仍由界面显示。系统会话保留标题、本地封面和 iOS 的原有封面。
export function dramaSessionArtwork(url?: string | null) {
  return Platform.OS === 'android' && /^https?:\/\//i.test(url ?? '') ? undefined : url || undefined;
}

const playlists = Platform.OS === 'android' ? new AndroidDramaPlaylists(undefined, resolvePlaybackEpisode) : undefined;

export function monitorDramaOpening(player: VideoPlayer, failed: boolean, onRetry: () => void) {
  return playlists?.monitor(player, failed, onRetry);
}

const queue = new NativeDramaQueue<VideoPlayer>(
  resolvePlaybackEpisode,
  (target, uri, second, spare) => {
    const playlist = playlists?.take(target.url, uri);
    const player = createMutedStandby(
      { ...target, posterUrl: dramaSessionArtwork(target.posterUrl) }, playlist ?? uri, 3,
      playlist ? 1.5 : second ? 3 : 4, { spare },
    );
    playlists?.mark(player, Boolean(playlist));
    return player;
  },
  playlists,
  releasePlaybackPlayer,
);
let preview: { url: string; start: () => void; stop: () => void; select: () => void } | undefined;

export function takeNativeDrama(owner: object, mediaUrl: string, next?: string | null, allowPlaylist = false) {
  const player = queue.take(owner, mediaUrl, next, allowPlaylist);
  preview?.stop();
  return player;
}

export const nativeDramaQueue = queue;

export function useDramaPreviews(owner: object | null) {
  const [, refresh] = useReducer((revision: number) => revision + 1, 0);
  useLayoutEffect(() => queue.subscribe(refresh), []);
  return queue.previews(owner);
}

/** Android 预解码前就绑定纹理，避免从临时解码表面切换时只听见声音。 */
export function DramaOpeningView() {
  const [player] = useDramaPreviews(null);
  if (!player) return null;
  const { VideoView } = require('expo-video') as typeof import('expo-video');
  return createElement(VideoView, {
    player, nativeControls: false, surfaceType: 'textureView', contentFit: 'cover',
    pointerEvents: 'none', importantForAccessibility: 'no-hide-descendants',
    // 保持一个实际布局的微小纹理，透明度为零可能让系统跳过绘制。
    style: { position: 'absolute', left: 0, top: 0, width: 8, height: 14, opacity: 0.004 },
  });
}

/** 首卡只留一个静音候播位。打开时接管原生播放器，滑走、失焦或退后台立即取消。 */
export function scheduleDramaOpening(
  video: WarmableVideoItem & { title?: string; posterUrl?: string | null; rating?: string },
  record?: (WarmableWatchRecord & { positionSec?: number; skipIntroSec?: number }) | null,
  intent: 'first' | 'hover' | 'press' = 'first',
) {
  if (video.isLive || shouldLimitVideoPrefetch()) return;
  const target = pickTargetEpisodeForWarmup(video, record);
  if (!target) return;
  if (intent === 'hover' || (record?.positionSec ?? 0) >= 3 || (record?.skipIntroSec ?? 0) > 0 ||
      isFanqiePlaybackPlaceholder(target.url)) return prepareMetadata(video, record, intent);
  if (AppState.currentState && AppState.currentState !== 'active') return;
  if (intent === 'press' && preview?.url === target.url) {
    // 复用首卡已安排的播放器。按下立即启动，松手时仍由列表或打开后的播放器负责清理。
    preview.start();
    return;
  }
  preview?.stop();
  const owner = {};
  let selected = false;
  let started = false;
  let expire: ReturnType<typeof setTimeout>;
  let neighborTimer: ReturnType<typeof setTimeout> | undefined;
  let neighbor: DramaTarget | undefined;
  const stop = () => {
    clearTimeout(startTimer);
    clearTimeout(expire);
    clearTimeout(neighborTimer);
    subscription.remove();
    pressure.remove();
    queue.close(owner);
    if (preview?.stop === stop) preview = undefined;
  };
  const start = () => {
    if (started || preview?.stop !== stop || shouldLimitVideoPrefetch()) return;
    started = true;
    queue.take(owner, '');
    queue.update(owner, [{
      url: target.url, type: target.contentType ?? 'hls',
      title: [video.title, target.title].filter(Boolean).join(' '), posterUrl: video.posterUrl,
    }], 'ready');
    if (playlists && target.contentType === 'hls' && video.rating !== 'adult') {
      neighborTimer = setTimeout(() => {
        if (preview?.stop !== stop || queue.previews(null)[0]?.status !== 'loading' || shouldLimitVideoPrefetch()) return;
        const line = video.lines.find(({ episodes }) => episodes.includes(target))?.episodes;
        if (!line) return;
        const from = line.indexOf(target) + 1;
        const next = line[from];
        if (next?.contentType !== 'hls') return;
        neighbor = { url: next.url, type: 'hls',
          title: [video.title, next.title].filter(Boolean).join(' '), posterUrl: video.posterUrl };
        const urls = line.slice(from, from + 2).map(ep => ep.contentType === 'hls' ? ep.url : '');
        playlists.opening(target.url, urls);
      }, 300);
    }
  };
  const subscription = AppState.addEventListener('change', (state) => {
    if (state !== 'active') stop();
  });
  const pressure = AppState.addEventListener('memoryWarning', stop);
  const startTimer = intent === 'first' ? setTimeout(start, 320) : undefined;
  expire = setTimeout(stop, 30_000);
  preview = { url: target.url, start, stop, select: () => {
    selected = true;
    clearTimeout(startTimer);
    start();
    if (neighbor && !shouldLimitVideoPrefetch()) queue.selectNext(owner, neighbor);
    clearTimeout(expire);
    expire = setTimeout(stop, 1600);
  } };
  if (!startTimer) start();
  return () => { if (!selected) stop(); };
}

export function warmVideoSelection(video: WarmableVideoItem, record?: WarmableWatchRecord | null) {
  warmVideoPlaybackTarget(video, record, { isWeb: false });
  if (!preview) return;
  if (pickTargetEpisodeForWarmup(video, record)?.url === preview.url) preview.select();
  else preview.stop();
}
