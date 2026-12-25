/**
 * 晴语（LumiTalk）跨源「在线追剧 & 影视收藏」纯领域/应用编排与续播辅助
 *
 * 将跨源收藏的短剧（drama）与影视（video）记录与本地观看历史合并，
 * 统一服务书城短剧「追剧」浮窗、书城影视「收藏」浮窗以及底部「书架」的「追剧与收藏」分区。
 */

import type {
  MediaFavoriteKind,
  MediaFavoriteRecord,
} from '../infrastructure/video/dramaFavorites';
import type { MacCmsVideo } from '../infrastructure/video/macCmsClient';
import type { VideoWatchRecord } from '../infrastructure/video/videoWatchHistory';

export interface FollowedMediaSourceRef {
  readonly id: string;
  readonly name: string;
  readonly enabled?: boolean;
}

export interface FollowedMediaEntry {
  readonly key: string;
  readonly record: MediaFavoriteRecord;
  readonly kind: MediaFavoriteKind;
  readonly kindLabel: '短剧' | '影视';
  readonly sourceName: string;
  readonly sourceAvailable: boolean;
  readonly watchRecord: VideoWatchRecord | null;
  readonly hasProgress: boolean;
  readonly progressLabel: string;
  readonly actionLabel: '继续看' | '开始看';
  readonly progressPercent: number;
  readonly sortTimestamp: number;
}

function formatMediaClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatFollowedMediaProgress(
  watchRecord: VideoWatchRecord | null | undefined,
  record: MediaFavoriteRecord
): {
  hasProgress: boolean;
  progressLabel: string;
  actionLabel: '继续看' | '开始看';
  progressPercent: number;
} {
  if (watchRecord && (watchRecord.positionSec > 0 || watchRecord.episodeTitle || watchRecord.episodeIndex > 0)) {
    const epLabel =
      watchRecord.episodeTitle?.trim() || `第 ${Math.max(0, watchRecord.episodeIndex) + 1} 集`;
    const pos = Math.max(0, Math.floor(watchRecord.positionSec));
    const dur = Math.max(0, Math.floor(watchRecord.durationSec));
    const progressPercent =
      dur > 0 ? Math.max(0, Math.min(100, Math.round((pos / dur) * 100))) : 0;
    const isFinished = dur > 0 && pos >= Math.max(1, dur - 3);
    const timeSuffix =
      dur > 0
        ? isFinished
          ? '已看完'
          : `${formatMediaClock(pos)} / ${formatMediaClock(dur)}`
        : pos > 0
          ? `已看至 ${formatMediaClock(pos)}`
          : '已看过';
    return {
      hasProgress: true,
      progressLabel: `${epLabel} · ${timeSuffix}`,
      actionLabel: '继续看',
      progressPercent,
    };
  }

  const remarks = record.remarks?.trim();
  if (remarks) {
    return {
      hasProgress: false,
      progressLabel: `${record.kind === 'drama' ? '已追剧' : '已收藏'} · ${remarks}`,
      actionLabel: '开始看',
      progressPercent: 0,
    };
  }
  return {
    hasProgress: false,
    progressLabel:
      record.kind === 'drama' ? '刚加入追剧 · 未开播' : '刚加入收藏 · 未观看',
    actionLabel: '开始看',
    progressPercent: 0,
  };
}

/**
 * 汇总全部已追短剧 / 已收藏影视条目（支持按频道过滤与关键词检索，按最近追剧/观看倒序）。
 */
export function buildFollowedMediaEntries(params: {
  favorites: readonly MediaFavoriteRecord[];
  watchRecords?: readonly VideoWatchRecord[];
  sources: readonly FollowedMediaSourceRef[];
  kind?: MediaFavoriteKind | 'all';
  query?: string;
}): FollowedMediaEntry[] {
  const sourceById = new Map<string, FollowedMediaSourceRef>();
  for (const src of params.sources) {
    if (!sourceById.has(src.id)) sourceById.set(src.id, src);
  }
  const watchByKey = new Map<string, VideoWatchRecord>();
  if (params.watchRecords) {
    for (const rec of params.watchRecords) {
      if (!watchByKey.has(rec.key)) watchByKey.set(rec.key, rec);
    }
  }
  const filterKind = params.kind && params.kind !== 'all' ? params.kind : null;
  const q = params.query?.trim().toLowerCase() ?? '';

  const entries: FollowedMediaEntry[] = [];
  for (const record of params.favorites) {
    if (filterKind && record.kind !== filterKind) continue;
    const src = sourceById.get(record.sourceId);
    const sourceName =
      src?.name?.trim() ||
      record.sourceName?.trim() ||
      (record.kind === 'drama' ? '在线短剧源' : '在线影视源');
    const sourceAvailable = Boolean(src && src.enabled !== false);
    const watchRecord = watchByKey.get(record.key) ?? null;
    const progress = formatFollowedMediaProgress(watchRecord, record);

    if (q) {
      const hay = [
        record.title,
        record.category,
        record.remarks,
        record.actors,
        sourceName,
        watchRecord?.episodeTitle,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const sortTimestamp = Math.max(record.updatedAt, watchRecord?.updatedAt ?? 0);
    entries.push({
      key: record.key,
      record,
      kind: record.kind,
      kindLabel: record.kind === 'drama' ? '短剧' : '影视',
      sourceName,
      sourceAvailable,
      watchRecord,
      ...progress,
      sortTimestamp,
    });
  }

  entries.sort((a, b) => b.sortTimestamp - a.sortTimestamp);
  return entries;
}

/**
 * 从内存目录缓存或收藏快照还原可立即播放的 `MacCmsVideo`。
 * 优先命中最新内存缓存；无缓存时直接复用收藏时保存的线路快照 0ms 秒开；
 * 若为无快照的旧条目，则返回 null 交由调用方触发片源精准查询回退。
 */
export function resolveVideoItemFromFavorite(
  record: MediaFavoriteRecord,
  cachedVideos?: readonly MacCmsVideo[] | null
): MacCmsVideo | null {
  if (cachedVideos && cachedVideos.length > 0) {
    const hit = cachedVideos.find((v) => v.id === record.videoId);
    if (hit && hit.lines.some((line) => line.episodes.length > 0)) {
      return hit;
    }
  }
  const snap = record.videoSnapshot;
  if (snap && snap.lines.length > 0) {
    return {
      id: snap.id,
      title: snap.title,
      category: snap.category,
      rating: snap.rating,
      posterUrl: snap.posterUrl,
      description: snap.description,
      updatedAt: snap.updatedAt,
      remarks: snap.remarks,
      year: snap.year,
      actors: snap.actors,
      director: snap.director,
      area: snap.area,
      language: snap.language,
      isLive: snap.isLive,
      lines: snap.lines.map((line) => ({
        id: line.id,
        label: line.label,
        episodes: line.episodes.map((ep) => ({ ...ep })),
      })),
    };
  }
  return null;
}
