/**
 * 书城四频道（图书 / 漫画 / 影视 / 短剧）AC-2 极简禅意灵动岛与续看微丸纯函数模块
 */

import type { StoreHistoryKind, StoreMediaHistoryItem } from '../../application/storeMediaHistory';

export type StoreHeaderChannel = StoreHistoryKind;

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
  if (params.isAllSources) return '全站书源';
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
