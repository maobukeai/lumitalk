import type { BookSourceProtocol, ComicReadingHint } from '../../domain/types';

export type MediaKind = 'comic' | 'video';

/** 以稳定的目录 ID 区分来源、作品、播放线路和单话。临时媒体地址不参与标识，也不写入离线目录。 */
export interface PartIdentity {
  kind: MediaKind;
  sourceId: string;
  workId: string;
  lineId?: string;
  partId: string;
}

export interface MediaPart extends PartIdentity {
  sourceName: string;
  title: string;
  partTitle: string;
  index: number;
  lineName?: string;
  author?: string;
  readingHint?: ComicReadingHint;
  protocol?: BookSourceProtocol;
  rating?: 'adult' | 'general' | 'unknown';
  credit?: string;
}

export type WorkIdentity = Pick<PartIdentity, 'kind' | 'sourceId' | 'workId'>;

export function workKey(part: WorkIdentity) {
  return JSON.stringify([part.kind, part.sourceId, part.workId]);
}

export function partKey(part: PartIdentity) {
  return JSON.stringify([part.kind, part.sourceId, part.workId, part.lineId ?? '', part.partId]);
}

export interface SavedFile {
  name: string;
  size: number;
  mime: string;
  width?: number;
  height?: number;
  comicVariant?: 'original' | 'saver' | 'fallback';
  /** 文件头实测值，与来源提供的版面尺寸分开记录。 */
  comicPixels?: { width: number; height: number };
  contentTransform?: import('../../components/reader/comicManifest').ComicPageRef['contentTransform'];
}

export interface SavedMedia extends MediaPart {
  /** 本地目录仅使用应用生成的短 ID，不使用来源提供的任意字符串作文件名。 */
  id: string;
  bytes: number;
  savedAt: number;
  format: 'comic' | 'progressive' | 'hls';
  /** 本地保存的 HLS 档位，以清单声明为准。旧下载、单流缺少信息时不显示。 */
  videoQuality?: { width: number; height: number; codec?: string; bitrate?: number };
  files: SavedFile[];
  /** 从属播放列表在前。仅含本地文件名，原始清单、请求头和签名链接不落盘。 */
  playlists?: { name: string; text: string }[];
}

export type DownloadQuality = 'best' | '1080' | '720' | 'compatible';

export function savedVideoQuality(saved?: SavedMedia) {
  const level = saved?.videoQuality;
  if (!level || !Number.isSafeInteger(level.width) || !Number.isSafeInteger(level.height) ||
      level.width <= 0 || level.height <= 0) return '';
  return level.width + '×' + level.height + (level.codec ? ' · ' + level.codec : '');
}

export function compareSavedParts(a: SavedMedia, b: SavedMedia) {
  return (a.lineId ?? '').localeCompare(b.lineId ?? '') || a.index - b.index;
}

export interface LocalUri {
  url: string;
  release: () => void;
}

export type MediaStatus = 'waiting' | 'running' | 'paused' | 'error' | 'saved' | 'removing';

export interface DownloadRow {
  part: MediaPart;
  status: MediaStatus;
  received: number;
  totalBytes?: number;
  finished: number;
  total?: number;
  message?: string;
  saved?: SavedMedia;
}

export class DownloadIssue extends Error {}

export function readableIssue(error: unknown) {
  if (error instanceof DownloadIssue) return error.message;
  if (error instanceof Error && /quota|disk.+full|enospc|not enough space|storage.+full/i.test(error.name + error.message)) {
    return '本机存储空间不足，请释放空间后重试。';
  }
  return '下载中断，请检查网络、来源和可用空间后重试。';
}

export function formatBytes(bytes: number) {
  const unit = bytes < 1024 ? 0 : Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)));
  return (bytes / 1024 ** unit).toFixed(unit > 1 ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB'][unit];
}

export function rowFraction(row: DownloadRow) {
  if (row.status === 'saved') return 1;
  return Math.min(0.99, row.totalBytes ? row.received / row.totalBytes : row.total ? row.finished / row.total : 0);
}

export function ensureActive(signal: AbortSignal) {
  if (signal.aborted) throw new DownloadIssue('下载已取消');
}
