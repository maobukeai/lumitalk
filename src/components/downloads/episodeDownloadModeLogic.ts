import {
  formatBytes,
  rowFraction,
  type DownloadRow,
  type MediaStatus,
} from '../../infrastructure/offline/model';

export const OFFLINE_LOCATION_HINT = '在「书架 → 离线下载」中查看';

export interface PartDownloadVisual {
  readonly status: MediaStatus | 'none';
  readonly progressPct: number;
  readonly locked: boolean;
  readonly badgeText: string;
}

export interface WorkDownloadSummary {
  readonly savedCount: number;
  readonly runningCount: number;
  readonly waitingCount: number;
  readonly pausedCount: number;
  readonly errorCount: number;
  readonly activeCount: number;
  readonly totalBytes: number;
  readonly totalSizeLabel: string;
  readonly firstErrorKey: string | null;
  readonly firstErrorMessage: string;
}

/** 未下载或失败状态允许加入勾选/重试；已下载、排队、下载中、暂停中、移除中不可重复勾选 */
export function canSelectPartForDownload(
  key: string,
  rows: ReadonlyMap<string, DownloadRow>
): boolean {
  const row = rows.get(key);
  return !row || row.status === 'error';
}

/** 解析单个剧集/章节格子的离线视觉状态 */
export function resolvePartDownloadVisual(row?: DownloadRow): PartDownloadVisual {
  if (!row) {
    return { status: 'none', progressPct: 0, locked: false, badgeText: '' };
  }
  switch (row.status) {
    case 'saved':
      return { status: 'saved', progressPct: 100, locked: true, badgeText: '已下' };
    case 'running': {
      const pct = Math.max(1, Math.min(99, Math.floor(rowFraction(row) * 100)));
      const hasProgress = Boolean(row.total || row.totalBytes || row.received > 0);
      return {
        status: 'running',
        progressPct: hasProgress ? pct : 12,
        locked: true,
        badgeText: hasProgress ? `${pct}%` : '下载中',
      };
    }
    case 'waiting':
      return { status: 'waiting', progressPct: 6, locked: true, badgeText: '等待' };
    case 'paused': {
      const pct = Math.max(0, Math.min(99, Math.floor(rowFraction(row) * 100)));
      return {
        status: 'paused',
        progressPct: pct,
        locked: true,
        badgeText: pct > 0 ? `停${pct}%` : '暂停',
      };
    }
    case 'removing':
      return { status: 'removing', progressPct: 0, locked: true, badgeText: '移除' };
    case 'error':
      return { status: 'error', progressPct: 0, locked: false, badgeText: '重试' };
  }
}

/** 汇总当前线路/漫画全部章节的离线下载统计与首条可提示错误 */
export function summarizePartDownloads(
  keys: readonly string[],
  rows: ReadonlyMap<string, DownloadRow>,
  preferredKey?: string | null
): WorkDownloadSummary {
  let savedCount = 0;
  let runningCount = 0;
  let waitingCount = 0;
  let pausedCount = 0;
  let errorCount = 0;
  let totalBytes = 0;
  let firstErrorKey: string | null = null;
  let firstErrorMessage = '';

  for (const key of keys) {
    const row = rows.get(key);
    if (!row) continue;
    switch (row.status) {
      case 'saved':
        savedCount += 1;
        totalBytes += row.saved?.bytes ?? row.received ?? 0;
        break;
      case 'running':
        runningCount += 1;
        break;
      case 'waiting':
        waitingCount += 1;
        break;
      case 'paused':
        pausedCount += 1;
        break;
      case 'error':
        errorCount += 1;
        if (!firstErrorKey || key === preferredKey) {
          firstErrorKey = key;
          firstErrorMessage = row.message || '下载中断，请检查网络或片源后重试。';
        }
        break;
      default:
        break;
    }
  }

  return {
    savedCount,
    runningCount,
    waitingCount,
    pausedCount,
    errorCount,
    activeCount: runningCount + waitingCount,
    totalBytes,
    totalSizeLabel: totalBytes > 0 ? formatBytes(totalBytes) : '',
    firstErrorKey,
    firstErrorMessage,
  };
}

/** 针对当前可见分段/列表执行「本段全选 / 取消全选」，不影响其他分段已勾选的项 */
export function toggleSelectVisibleParts(
  visibleKeys: readonly string[],
  selected: ReadonlySet<string>,
  rows: ReadonlyMap<string, DownloadRow>
): { nextSelected: Set<string>; allVisibleSelected: boolean; selectableCount: number } {
  const selectable = visibleKeys.filter((k) => canSelectPartForDownload(k, rows));
  const next = new Set(selected);
  const wasAllSelected =
    selectable.length > 0 && selectable.every((k) => selected.has(k));

  if (wasAllSelected) {
    for (const k of selectable) next.delete(k);
  } else {
    for (const k of selectable) next.add(k);
  }

  return {
    nextSelected: next,
    allVisibleSelected: !wasAllSelected && selectable.length > 0,
    selectableCount: selectable.length,
  };
}

/** 判断当前可见分段是否已全部选中 */
export function areAllVisiblePartsSelected(
  visibleKeys: readonly string[],
  selected: ReadonlySet<string>,
  rows: ReadonlyMap<string, DownloadRow>
): { allSelected: boolean; selectableCount: number } {
  const selectable = visibleKeys.filter((k) => canSelectPartForDownload(k, rows));
  return {
    allSelected: selectable.length > 0 && selectable.every((k) => selected.has(k)),
    selectableCount: selectable.length,
  };
}

/** 根据当前播放/阅读项的下载行状态生成「下当前集/话」快捷按钮文案 */
export function resolveCurrentPartQuickAction(
  row: DownloadRow | undefined,
  unit: '集' | '话'
): {
  readonly label: string;
  readonly kind: 'enqueue' | 'pause' | 'resume' | 'saved' | 'retry';
  readonly disabled: boolean;
} {
  if (!row) {
    return { label: `下当前${unit}`, kind: 'enqueue', disabled: false };
  }
  switch (row.status) {
    case 'saved':
      return { label: `当前${unit}已下`, kind: 'saved', disabled: true };
    case 'running':
    case 'waiting':
      return { label: `暂停当前${unit}`, kind: 'pause', disabled: false };
    case 'paused':
      return { label: `继续当前${unit}`, kind: 'resume', disabled: false };
    case 'error':
      return { label: `重试当前${unit}`, kind: 'retry', disabled: false };
    case 'removing':
      return { label: '移除中…', kind: 'saved', disabled: true };
  }
}
