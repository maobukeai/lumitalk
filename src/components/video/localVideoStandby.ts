import { DESKTOP_MEDIA_ORIGIN } from '../../platform/desktopRuntime';

/** 仅短剧桌面桥接的本地文件。远程 MP4 不使用 video.preload，以免浏览器读取整部影片。 */
export function isLocalDramaFile(url: string): boolean {
  return url.startsWith(`${DESKTOP_MEDIA_ORIGIN}/file?`);
}

type LocalPreview = {
  url: string;
  video: HTMLVideoElement;
  select: () => void;
  discard: () => void;
  detach: () => void;
};
let standby: LocalPreview | undefined;

export function prepareLocalDramaVideo(url: string, signal: AbortSignal): void {
  if (!isLocalDramaFile(url) || signal.aborted || typeof document === 'undefined' || document.hidden) return;
  standby?.discard();
  const video = document.createElement('video');
  let handoff: ReturnType<typeof setTimeout> | undefined;
  const detach = () => {
    if (handoff) clearTimeout(handoff);
    signal.removeEventListener('abort', discard);
    video.removeEventListener('error', discard);
  };
  const discard = () => {
    if (standby?.video !== video) return;
    standby = undefined;
    detach();
    video.removeAttribute('src');
    video.load();
  };
  // 弹层由根节点转交，旧面板的清理可能早于新节点挂载。只有选中的文件保留这一小段时间。
  const select = () => {
    if (handoff) return;
    signal.removeEventListener('abort', discard);
    handoff = setTimeout(discard, 1500);
  };
  standby = { url, video, discard, detach, select };
  signal.addEventListener('abort', discard, { once: true });
  video.addEventListener('error', discard, { once: true });
  video.muted = true;
  video.playsInline = true;
  // Match LocalDramaSurface before setting src so a handoff can reuse the same request.
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';
  video.src = url;
}

export function selectLocalDramaVideo(url: string): void {
  if (standby?.url === url) standby.select();
}

/** 切集时移交真实的解码节点。移交之后旧的清理函数不可再停止当前播放。 */
export function takeLocalDramaVideo(url: string): HTMLVideoElement | undefined {
  if (!standby || standby.url !== url) return;
  if (standby.video.error) {
    standby.discard();
    return;
  }
  const next = standby;
  standby = undefined;
  next.detach();
  return next.video;
}
