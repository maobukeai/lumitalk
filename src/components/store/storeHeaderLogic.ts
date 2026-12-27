/**
 * 书城四频道（图书 / 漫画 / 影视 / 短剧）AC-2 极简禅意灵动岛与续看微丸纯函数模块
 */

import type { StoreHistoryKind, StoreMediaHistoryItem } from '../../application/storeMediaHistory';

export type StoreHeaderChannel = StoreHistoryKind;

/** 先为四个频道、基础工具和完整的选源标签留位，宽度充足时再放下载快捷入口。 */
export function storeHeaderLayout(width: number, horizontalPadding: number, wide: boolean, downloads = false) {
  const tiny = width < 352;
  const compact = width <= 375;
  const narrow = width < 440;
  const inset = tiny ? Math.max(2, Math.min(10, (width - 300) / 2)) : horizontalPadding;
  const gap = tiny ? 6 : 8;
  const slot = wide ? 54 : !narrow ? 44 : !compact ? 39 : !tiny ? 37 : width < 320 ? 32 : 35;
  const toolWidth = width < 320 ? 24 : 28;
  const islandPadding = wide ? 5 : 4;
  const sourcePadding = tiny ? 2 : compact ? 5 : wide ? 9 : 7;
  const room = width - 2 * inset - slot * 4 - gap - (2 + 5 + 2 * islandPadding + 3 * toolWidth);
  const downloadTool = downloads && room - toolWidth >= 2 * sourcePadding + 12 + 3 * 12;
  const sourceMaxWidth = Math.min(
    wide ? 136 : compact ? 74 : 88,
    Math.max(0, room - (downloadTool ? toolWidth : 0)),
  );
  return {
    downloadTool,
    margin: inset - horizontalPadding,
    gap,
    slot,
    toolWidth,
    islandPadding,
    sourceMaxWidth,
    sourcePadding,
    maxLength: Math.max(3, Math.floor((sourceMaxWidth - 2 * sourcePadding - 12) / 12)),
    activeSize: wide ? 19 : width < 320 ? 14.5 : tiny ? 15.5 : narrow ? 16.5 : 17.5,
    sourceFontScale: tiny ? 1.05 : 1.12,
    inactiveSize: wide ? 14.5 : narrow ? 13 : 13.5,
  };
}

const EMPTY_SOURCE_FALLBACK: Record<StoreHeaderChannel, string> = {
  book: '选书源',
  comic: '选漫源',
  video: '选片源',
  drama: '选剧源',
};

const RESUME_KICKER_MAP: Record<StoreHeaderChannel, string> = {
  book: '续读',
  comic: '续漫',
  video: '续播',
  drama: '续刷',
};

/**
 * 为 AC-2 顶行灵动岛精简源名称，去掉冗余前缀/后缀，兼顾窄屏可读性与完整语义：
 * - `我的成长书库` -> `成长书库`
 * - `360 影视资源` -> `360影视`
 * - `光速漫剧 & 短剧` -> `光速短剧`
 * - `再漫画 内地国漫` -> `再漫画`
 */
export function formatCompactStoreSourceLabel(params: {
  readonly sourceName?: string | null;
  readonly channel: StoreHeaderChannel;
  readonly isAllSources?: boolean;
  readonly maxLength?: number;
}): string {
  if (params.isAllSources) return (params.maxLength ?? 4) < 4 ? '全站' : '全站书源';
  const raw = (params.sourceName ?? '').trim();
  if (!raw) return EMPTY_SOURCE_FALLBACK[params.channel];

  let label = raw
    .replace(/^我的(?=[\u4e00-\u9fa5]{2,})/, '')
    .replace(/\s*[·|｜]\s*.*$/, '')
    .replace(/官方(?=短剧|漫剧|影视|漫画|书库|小说)/u, '')
    .replace(/\s*&\s*短剧$/i, '短剧')
    .replace(/漫剧短剧$/, '短剧')
    .replace(/\s+(?:内地国漫|国漫|日漫|韩漫|全彩|高清|极速|精品|在线)$/u, '')
    .replace(/(?:影视资源|视频资源|资源站|片源库|书源库)$/u, (m) =>
      m.startsWith('影视') ? '影视' : ''
    )
    .replace(/\s+/g, '')
    .trim();

  if (!label) label = raw;
  const limit = params.maxLength ?? 8;
  if (label.length > limit) {
    return `${label.slice(0, Math.max(2, limit - 1))}…`;
  }
  return label;
}

export interface CompactResumeDisplay {
  readonly kicker: string;
  readonly title: string;
  readonly suffix: string | null;
  readonly accessibilityLabel: string;
}

/**
 * 为 AC-2 36px 极简悬浮续看微丸构建零重复单行文案：
 * 自动过滤与标题重复的副文案（解决旧版「说话的力量…」上下重复显示两遍的问题）。
 */
export function buildCompactResumeDisplay(
  channel: StoreHeaderChannel,
  item: Pick<StoreMediaHistoryItem, 'title' | 'progressText' | 'progressPercent'>
): CompactResumeDisplay {
  const kicker = RESUME_KICKER_MAP[channel];
  const title = item.title.trim() || '未命名作品';
  const rawProgress = (item.progressText ?? '').trim();

  // 若 progressText 与书名高度重复（如包含完整书名或前 8 字一致），退回百分比或省略
  const normalizedTitle = title.replace(/[《》\s]/g, '');
  const normalizedProg = rawProgress.replace(/[《》\s]/g, '');
  const isDuplicateTitle =
    normalizedProg.length > 0 &&
    normalizedTitle.length >= 4 &&
    (normalizedProg.includes(normalizedTitle.slice(0, Math.min(8, normalizedTitle.length))) ||
      normalizedTitle.includes(normalizedProg.slice(0, Math.min(8, normalizedProg.length))));

  let suffix: string | null = null;
  if (channel === 'book') {
    if (item.progressPercent > 0) {
      suffix = `${Math.round(item.progressPercent)}%`;
    } else if (rawProgress && !isDuplicateTitle && rawProgress.length <= 16) {
      suffix = rawProgress;
    }
  } else if (rawProgress && !isDuplicateTitle) {
    // 漫画/影视/短剧优先保留简短话数/集数（如 `第 09 话`、`第 6 集`）
    const firstSegment = rawProgress.split('·')[0]?.trim() ?? rawProgress;
    if (firstSegment && firstSegment.length <= 14) {
      suffix = firstSegment;
    } else if (item.progressPercent > 0) {
      suffix = `${Math.round(item.progressPercent)}%`;
    }
  } else if (item.progressPercent > 0) {
    suffix = `${Math.round(item.progressPercent)}%`;
  }

  return {
    kicker,
    title,
    suffix,
    accessibilityLabel: suffix
      ? `${kicker}《${title}》，${suffix}`
      : `${kicker}《${title}》`,
  };
}

/**
 * 统一四频道主色调（短剧采用珊瑚橘，图书/漫画/影视采用松绿），确保顶栏滑条、分类选中与续看微丸色系一致。
 */
export function isCoralChannelAccent(channel: StoreHeaderChannel): boolean {
  return channel === 'drama';
}
