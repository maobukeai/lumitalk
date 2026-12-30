import {
  compareSavedParts,
  formatBytes,
  partKey,
  rowFraction,
  workKey,
  type DownloadRow,
  type MediaKind,
  type SavedMedia,
} from '../../infrastructure/offline/model';
import type { QueueAction } from '../../infrastructure/offline/queue';
import { localMatcher } from '../../application/librarySearch';

export type DownloadsFilter = 'all' | MediaKind;

export interface DownloadWorkGroup {
  readonly id: string;
  readonly first: SavedMedia;
  readonly items: readonly SavedMedia[];
  readonly keys: readonly string[];
  readonly sizeBytes: number;
  readonly sizeLabel: string;
  readonly latestSavedAt: number;
  readonly monogram: string;
  readonly subtitle: string;
}

export interface DownloadsScreenModel {
  readonly tasks: readonly DownloadRow[];
  readonly taskKeys: Readonly<Record<QueueAction, readonly string[]>>;
  readonly works: readonly DownloadWorkGroup[];
  readonly savedKeys: readonly string[];
  readonly totalBytes: number;
  readonly totalSizeLabel: string;
  readonly counts: {
    readonly all: number;
    readonly comic: number;
    readonly video: number;
  };
  readonly hasRestricted: boolean;
}

export interface SelectedRemovalSummary {
  readonly count: number;
  readonly totalBytes: number;
  readonly sizeLabel: string;
}

export type DownloadListEntry =
  | { kind: 'task'; id: string; task: DownloadRow }
  | { kind: 'work'; id: string; group: DownloadWorkGroup; workIndex: number }
  | { kind: 'parts'; id: string; group: DownloadWorkGroup; workIndex: number; offset: number; items: readonly SavedMedia[] };

/** 把长目录拆成小组交给同一个 FlatList 回收。短目录保留整组展开的动效。 */
export function downloadListEntries(
  tasks: readonly DownloadRow[],
  works: readonly DownloadWorkGroup[],
  expanded: ReadonlySet<string>,
): DownloadListEntry[] {
  const entries: DownloadListEntry[] = tasks.map(task => ({
    kind: 'task', id: 'task:' + partKey(task.part), task,
  }));
  const pageSize = 8;
  works.forEach((group, workIndex) => {
    entries.push({ kind: 'work', id: 'work:' + group.id, group, workIndex });
    if (group.items.length < 2 || !expanded.has(group.id)) return;
    for (let offset = 0; offset < group.items.length; offset += pageSize) {
      entries.push({
        kind: 'parts', id: 'parts:' + group.id + ':' + offset, group, workIndex, offset,
        items: group.items.slice(offset, offset + pageSize),
      });
    }
  });
  return entries;
}

/** 提取用于 28x38 微缩精装书封薄片的首字印记，过滤书名号与括号 */
export function extractWorkMonogram(title: string): string {
  const cleaned = title.replace(/^[\s《〈「『【\[("'"“‘]+/, '').trim();
  if (!cleaned) return '阅';
  const chars = Array.from(cleaned);
  const first = chars[0] ?? '阅';
  return /[a-z]/.test(first) ? first.toUpperCase() : first;
}

/** 生成极简 1 行副文案（漫画 · 3 话 / 漫画 · 第1回 猫妖-上） */
export function formatWorkSubtitle(items: readonly SavedMedia[]): string {
  const first = items[0];
  if (!first) return '';
  const isComic = first.kind === 'comic';
  const kindLabel = isComic ? '漫画' : '影视';
  if (items.length > 1) {
    return `${kindLabel} · ${items.length} ${isComic ? '话' : '集'}`;
  }
  const partTitle = first.partTitle.trim();
  return partTitle ? `${kindLabel} · ${partTitle}` : kindLabel;
}

/** 将正在进行/暂停/出错的下载任务格式化为极简状态短语 */
export function formatTaskStatusLabel(row: DownloadRow): string {
  const { part, status } = row;
  if (status === 'error') {
    return row.message?.trim() || '下载中断';
  }
  if (status === 'waiting') return '排队中';
  if (status === 'paused') return '已暂停';
  if (status === 'removing') return '移除中';
  if (row.total) {
    return `${row.finished}/${row.total}${part.kind === 'comic' ? ' 页' : ' 段'}`;
  }
  if (row.totalBytes) {
    return `${Math.max(1, Math.floor(rowFraction(row) * 100))}%`;
  }
  return row.message?.trim() || '下载中';
}

/** 汇总离线下载页面所需的任务队列、按作品聚合列表、去重计数与体积统计 */
export function buildDownloadsScreenModel(
  rows: ReadonlyMap<string, DownloadRow>,
  filter: DownloadsFilter,
  showRestricted: boolean,
  query = ''
): DownloadsScreenModel {
  const match = localMatcher(query);
  const groups = new Map<string, SavedMedia[]>();
  const tasks: DownloadRow[] = [];
  const taskKeys: Record<QueueAction, string[]> = { pause: [], resume: [], retry: [] };
  const savedKeys: string[] = [];
  const workSets: Record<MediaKind, Set<string>> = {
    comic: new Set<string>(),
    video: new Set<string>(),
  };
  let totalBytes = 0;
  let hasRestricted = false;

  rows.forEach((row, key) => {
    if (row.part.rating === 'adult') {
      if (filter === 'all' || row.part.kind === filter) hasRestricted = true;
      if (!showRestricted) return;
    }
    if (match) {
      const { title, partTitle, author, sourceName, lineName } = row.part;
      if (!match(title, partTitle, author, sourceName, lineName)) return;
    }
    const wId = workKey(row.part);
    workSets[row.part.kind].add(wId);

    if (filter !== 'all' && row.part.kind !== filter) return;
    totalBytes += row.saved ? row.saved.bytes : row.received;

    if (!row.saved) {
      tasks.push(row);
      if (row.status === 'waiting' || row.status === 'running') taskKeys.pause.push(key);
      else if (row.status === 'paused') taskKeys.resume.push(key);
      else if (row.status === 'error') taskKeys.retry.push(key);
      return;
    }

    savedKeys.push(key);
    const list = groups.get(wId) ?? [];
    list.push(row.saved);
    groups.set(wId, list);
  });

  const works: DownloadWorkGroup[] = [...groups]
    .map(([id, rawItems]) => {
      const items = rawItems.sort(compareSavedParts);
      const first = items[0]!;
      const sizeBytes = items.reduce((sum, item) => sum + item.bytes, 0);
      const latestSavedAt = items.reduce((latest, item) => Math.max(latest, item.savedAt), first.savedAt);
      return {
        id,
        first,
        items,
        keys: items.map(partKey),
        sizeBytes,
        sizeLabel: formatBytes(sizeBytes),
        latestSavedAt,
        monogram: extractWorkMonogram(first.title),
        subtitle: formatWorkSubtitle(items),
      };
    })
    .sort((a, b) => b.latestSavedAt - a.latestSavedAt);

  const comicCount = workSets.comic.size;
  const videoCount = workSets.video.size;

  return {
    tasks,
    taskKeys,
    works,
    savedKeys,
    totalBytes,
    totalSizeLabel: totalBytes > 0 ? formatBytes(totalBytes) : '',
    counts: {
      all: comicCount + videoCount,
      comic: comicCount,
      video: videoCount,
    },
    hasRestricted,
  };
}

/** 切换一组 key 的选中态（全在集合里则取消，否则全部勾选） */
export function toggleKeysSelection(
  current: ReadonlySet<string>,
  targetKeys: readonly string[]
): Set<string> {
  const next = new Set(current);
  if (targetKeys.length === 0) return next;
  const allSelected = targetKeys.every((key) => current.has(key));
  for (const key of targetKeys) {
    if (allSelected) next.delete(key);
    else next.add(key);
  }
  return next;
}

/** 计算当前勾选移除的总项数与预计释放空间 */
export function computeSelectedRemoval(
  selected: ReadonlySet<string>,
  rows: ReadonlyMap<string, DownloadRow>
): SelectedRemovalSummary {
  let count = 0;
  let totalBytes = 0;
  selected.forEach((key) => {
    const row = rows.get(key);
    if (!row?.saved) return;
    count += 1;
    totalBytes += row.saved.bytes;
  });
  return {
    count,
    totalBytes,
    sizeLabel: totalBytes > 0 ? formatBytes(totalBytes) : '',
  };
}
