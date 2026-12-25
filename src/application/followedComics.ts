/**
 * 晴语（LumiTalk）跨源「我的追漫」纯领域/应用编排与续读辅助
 *
 * 将分散在各在线漫源下的 `ComicWatchRecord`（followed=true）统一整合成
 * 书架「在线追漫」分区和书城「我的追漫」抽屉共用的数据结构与续读参数，
 * 并确保取消追漫、搜索筛选、跨源名称映射与无下载秒开续读一致可靠。
 */

import type {
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceFormat,
  Dimension,
} from '../domain/types';
import type { ComicWatchRecord } from '../infrastructure/bookSource/comicWatchHistory';

export interface FollowedComicEntry {
  readonly key: string;
  readonly record: ComicWatchRecord;
  readonly sourceName: string;
  readonly sourceAvailable: boolean;
  readonly hasProgress: boolean;
  readonly progressLabel: string;
  readonly actionLabel: '继续看' | '开始看';
  readonly progressPercent: number;
}

export interface FollowedComicSourceRef {
  readonly id: string;
  readonly name: string;
  readonly enabled?: boolean;
}

export function formatFollowedComicProgress(record: ComicWatchRecord): {
  hasProgress: boolean;
  progressLabel: string;
  actionLabel: '继续看' | '开始看';
  progressPercent: number;
} {
  const hasProgress = Boolean(
    record.chapterId?.trim() || record.pageIndex > 0 || record.totalPages > 0
  );
  if (!hasProgress) {
    return {
      hasProgress: false,
      progressLabel: '刚加入追漫 · 未开始',
      actionLabel: '开始看',
      progressPercent: 0,
    };
  }
  const chapterLabel =
    record.chapterTitle?.trim() || `第 ${Math.max(0, record.chapterIndex) + 1} 话`;
  const pageIndex = Math.max(0, record.pageIndex);
  const totalPages = Math.max(0, record.totalPages);
  const progressPercent =
    totalPages > 0
      ? Math.max(0, Math.min(100, Math.round(((pageIndex + 1) / totalPages) * 100)))
      : 0;
  const pageLabel =
    totalPages > 0 ? `${pageIndex + 1}/${totalPages}页` : `第${pageIndex + 1}页`;
  return {
    hasProgress: true,
    progressLabel: `${chapterLabel} · ${pageLabel}`,
    actionLabel: '继续看',
    progressPercent,
  };
}

/**
 * 提取全部已追漫记录（跨所有漫源，按最近追漫/续看时间倒序），可选关键词搜索。
 */
export function buildFollowedComicEntries(params: {
  records: readonly ComicWatchRecord[];
  sources: readonly FollowedComicSourceRef[];
  query?: string;
}): FollowedComicEntry[] {
  const sourceById = new Map<string, FollowedComicSourceRef>();
  for (const src of params.sources) {
    if (!sourceById.has(src.id)) sourceById.set(src.id, src);
  }
  const q = params.query?.trim().toLowerCase() ?? '';

  const followed = params.records
    .filter((rec) => rec.followed === true)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const entries: FollowedComicEntry[] = [];
  for (const record of followed) {
    const src = sourceById.get(record.sourceId);
    const sourceName = src?.name?.trim() || '在线漫源';
    const sourceAvailable = Boolean(src && src.enabled !== false);
    if (q) {
      const hay = `${record.title} ${record.author} ${sourceName} ${record.chapterTitle}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    const progress = formatFollowedComicProgress(record);
    entries.push({
      key: record.key,
      record,
      sourceName,
      sourceAvailable,
      ...progress,
    });
  }
  return entries;
}

/**
 * 将 `ComicWatchRecord` 还原成可直接交给 `<OnlineComicReader />` 打开的 `BookSourceBookItem`。
 * 若当前内存中已有目录缓存则优先复用目录元数据，否则无缝用追漫快照兜底秒开。
 */
export function resolveBookItemFromComicRecord(
  record: ComicWatchRecord,
  catalog: BookSourceCatalog | null | undefined
): BookSourceBookItem {
  const matched = catalog?.books.find((b) => b.id === record.bookId);
  if (matched) return matched;
  return {
    id: record.bookId,
    code: record.bookId,
    title: record.title,
    author: record.author,
    categoryId: 'comic',
    dimension: 'cognition' as Dimension,
    format: 'comic' as BookSourceFormat,
    path: record.bookId,
    sizeBytes: 0,
    coverUrl: record.coverUrl ?? undefined,
    comicReadingHint: record.comicReadingHint,
    downloadUrl: record.downloadUrl,
  };
}
