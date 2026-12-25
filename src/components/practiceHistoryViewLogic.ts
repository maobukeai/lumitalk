import type { ConversationRecord, HistoryKind } from '../domain/practiceHistory';

export type HistoryCategoryId = HistoryKind | 'all' | 'favorites';

export interface HistoryDayGroup<T> {
  dayKey: string;
  dayLabel: string;
  items: T[];
}

export interface ParsedHistorySubtitle {
  modeLabel: string;
  duration: string;
  chapter: string;
}

export interface HistoryCategoryCounts {
  all: number;
  voice: number;
  text: number;
  favorites: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function startOfDayMs(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function formatHistoryDayLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '更早记录';
  const diffDays = Math.round((startOfDayMs(now) - startOfDayMs(date)) / 86_400_000);
  if (diffDays === 0) return '今天';
  if (diffDays === 1) return '昨天';
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
  }
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function formatHistoryClock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatHistoryWhenFull(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffDays = Math.round((startOfDayMs(now) - startOfDayMs(date)) / 86_400_000);
  const clock = `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  if (diffDays === 0) return `今天 ${clock}`;
  if (diffDays === 1) return `昨天 ${clock}`;
  const prefix =
    date.getFullYear() === now.getFullYear()
      ? `${date.getMonth() + 1}/${date.getDate()}`
      : `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
  return `${prefix} ${clock}`;
}

export function parseRecordSubtitleMeta(
  row: Pick<ConversationRecord, 'kind' | 'subtitle'>
): ParsedHistorySubtitle {
  const parts = (row.subtitle || '')
    .split(/\s*·\s*/u)
    .map((p) => p.trim())
    .filter(Boolean);

  let modeLabel = row.kind === 'voice' ? '语音对话' : '文字对话';
  let duration = '';
  const chapters: string[] = [];

  for (const part of parts) {
    if (/^\d+:\d{2}$/u.test(part)) {
      if (!duration) duration = part;
      continue;
    }
    if (
      part === '语音对话' ||
      part === '文字对话' ||
      part === '回复建议' ||
      part === '旧版演示' ||
      part === '旧版本机记录'
    ) {
      modeLabel = part;
      continue;
    }
    chapters.push(part);
  }

  return {
    modeLabel,
    duration,
    chapter: chapters.join(' · '),
  };
}

export function formatCompactRowPreview(
  row: Pick<ConversationRecord, 'preview' | 'kind' | 'subtitle'>
): string {
  const cleanPreview = (row.preview || '').replace(/\s+/gu, ' ').trim();
  if (cleanPreview) return cleanPreview;
  const meta = parseRecordSubtitleMeta(row);
  if (meta.chapter) return meta.chapter;
  return '回顾对话';
}

export function groupRecordsByDay<T>(
  items: readonly T[],
  getIso: (item: T) => string,
  now: Date = new Date()
): HistoryDayGroup<T>[] {
  const groups: HistoryDayGroup<T>[] = [];
  const indexByKey = new Map<string, number>();

  for (const item of items) {
    const iso = getIso(item);
    const date = new Date(iso);
    const dayKey = Number.isNaN(date.getTime()) ? 'unknown' : toDayKey(date);
    const existingIdx = indexByKey.get(dayKey);
    if (existingIdx !== undefined) {
      groups[existingIdx]!.items.push(item);
    } else {
      indexByKey.set(dayKey, groups.length);
      groups.push({
        dayKey,
        dayLabel: formatHistoryDayLabel(iso, now),
        items: [item],
      });
    }
  }

  return groups;
}

export function computeHistoryCategoryCounts(
  records: readonly Pick<ConversationRecord, 'kind'>[],
  favoritesCount: number
): HistoryCategoryCounts {
  let voice = 0;
  let text = 0;
  for (const record of records) {
    if (record.kind === 'voice') voice += 1;
    else text += 1;
  }
  return {
    all: records.length,
    voice,
    text,
    favorites: Math.max(0, favoritesCount),
  };
}
