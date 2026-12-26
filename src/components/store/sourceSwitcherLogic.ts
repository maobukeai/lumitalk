/**
 * 书城「切换源 / 发现新源」ABC 融合抽屉纯函数逻辑：
 * - 首字印章（Monogram）提取
 * - 紧凑副标题构建（零 URL 噪音）
 * - 实测延迟呼吸灯格式化
 * - 测速优选排序与最快备选推荐
 */

import type { CuratedSourcePreset, VideoSourceResolution } from '../../content/curatedBookSources';
import type { BookSourceConfig } from '../../domain/types';
import type { SourceProbeResult } from '../../application/sourceRecommendationEngine';

export type SourceSwitcherChannel = 'book' | 'comic' | 'video' | 'drama';
export type SourceLatencyTone = 'probing' | 'fast' | 'good' | 'slow' | 'offline';

export interface SourceLatencyBadgeDisplay {
  readonly label: string;
  readonly tone: SourceLatencyTone;
  readonly pulse: boolean;
}

export interface SourceProbeSummary {
  readonly total: number;
  readonly onlineCount: number;
  readonly fastestSourceId: string | null;
  readonly fastestSourceName: string | null;
  readonly fastestLatencyMs: number | null;
  readonly canSwitchToFaster: boolean;
}

/**
 * 仅在已添加源 >= 3 个时显示顶部搜索放大镜，1–2 个源保持顶部极简清爽。
 */
export function shouldShowCompactSearchButton(sourceCount: number): boolean {
  return sourceCount >= 3;
}

/**
 * 提取 1–2 字精装首字印章（Monogram），兼顾中英文与数字前缀：
 * - `再漫画 内地国漫` -> `再`
 * - `我的成长书库` -> `成`
 * - `360 影视资源` -> `36`
 * - `IPTV 央视卫视直播` -> `TV`
 * - `红果官方漫剧` -> `漫`（与 `红果官方短剧` 的 `红` 形成区分）
 */
export function extractSourceMonogram(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/^我的(?=[\u4e00-\u9fa5]{2,})/u, '')
    .trim();
  if (!cleaned) return '源';

  if (/^iptv\b/i.test(cleaned)) return 'TV';
  if (/官方漫剧/.test(cleaned)) return '漫';

  const digitsMatch = cleaned.match(/^(\d{2,3})/);
  if (digitsMatch?.[1]) {
    return digitsMatch[1].slice(0, 2);
  }

  const cjkMatch = cleaned.match(/[\u4e00-\u9fa5]/u);
  if (cjkMatch?.[0] && /^[\u4e00-\u9fa5]/u.test(cleaned)) {
    return cjkMatch[0];
  }

  const alphaNum = cleaned.match(/[A-Za-z0-9]/);
  if (alphaNum?.[0]) {
    return alphaNum[0].toUpperCase();
  }

  return Array.from(cleaned)[0] ?? '源';
}

/**
 * 为已添加源卡片生成克制、无裸 URL 噪音的单行副标题。
 */
export function buildSourceCardSubtitle(params: {
  readonly channel: SourceSwitcherChannel;
  readonly source: BookSourceConfig;
  readonly preset?: CuratedSourcePreset;
  readonly sectionLabels?: string;
  readonly resolutions?: readonly VideoSourceResolution[];
  readonly isPremium?: boolean;
  readonly countUnit: string;
}): { readonly primaryText: string; readonly qualityText: string | null } {
  const { channel, source, preset, sectionLabels, resolutions, isPremium, countUnit } = params;

  const qualityText =
    resolutions && resolutions.length > 0
      ? resolutions.slice(0, 2).join(' / ')
      : preset?.officialBadge
        ? '优质官方'
        : isPremium
          ? '优质源'
          : channel === 'book' && preset?.protocolLabel && preset.protocolLabel.length <= 10
            ? preset.protocolLabel
            : null;

  if (sectionLabels?.trim()) {
    return { primaryText: sectionLabels.trim(), qualityText };
  }

  if (preset) {
    const cleanTags = preset.tags
      .map((t) => t.trim())
      .filter((t) => {
        if (!t) return false;
        if (/^(?:18\+|adult|优质|优质官方|4k|1080p|720p)$/i.test(t)) return false;
        if (qualityText && t.toLowerCase() === qualityText.toLowerCase()) return false;
        return true;
      });
    // 优先展示有区分度的标签（若有 2 个以上标签，避免把通用「简体中文」占满最前面）
    const specificTags = cleanTags.filter((t) => t !== '简体中文');
    const chosenTags = (specificTags.length >= 2 ? specificTags : cleanTags).slice(0, 2);
    if (chosenTags.length > 0) {
      return { primaryText: chosenTags.join(' · '), qualityText };
    }
    if (preset.scaleLabel?.trim()) {
      return { primaryText: preset.scaleLabel.trim(), qualityText };
    }
  }

  if (channel !== 'comic' && typeof source.lastBookCount === 'number' && source.lastBookCount > 0) {
    return {
      primaryText: `已收录 ${source.lastBookCount} ${countUnit}`,
      qualityText,
    };
  }

  const fallbackByChannel: Record<SourceSwitcherChannel, string> = {
    book: '自定义书源 · 已启用',
    comic: '简中直读 · 已启用',
    video: '高清片源 · 已启用',
    drama: '竖屏剧源 · 已启用',
  };
  return {
    primaryText: fallbackByChannel[channel],
    qualityText,
  };
}

/**
 * 格式化单张源卡右侧的实测延迟呼吸灯徽章。
 */
export function resolveSourceLatencyBadge(
  probe: SourceProbeResult | null | undefined,
  probing: boolean
): SourceLatencyBadgeDisplay | null {
  if (!probe) {
    return probing ? { label: '测速中', tone: 'probing', pulse: false } : null;
  }
  if (probe.status === 'timeout') {
    return { label: '超时', tone: 'offline', pulse: false };
  }
  if (probe.status === 'offline') {
    return { label: '离线', tone: 'offline', pulse: false };
  }
  const ms = Math.max(1, Math.round(probe.latencyMs ?? 0));
  if (ms < 500) {
    return { label: `${ms}ms`, tone: 'fast', pulse: true };
  }
  if (ms < 1000) {
    return { label: `${ms}ms`, tone: 'good', pulse: false };
  }
  return { label: `${(Math.round(ms / 100) / 10).toFixed(1)}s`, tone: 'slow', pulse: false };
}

/**
 * 判定当前源列表是否应当自动启用「速度快的在前面」排序：
 * - 只要该频道曾测速过，或当前列表里存在任何实测延迟数据，就保持按速度从快到慢排序，
 *   避免关闭重开、切换源或切换频道后回退为未排序默认顺序。
 */
export function shouldAutoSortSourcesBySpeed(
  probesBySourceId: Readonly<Record<string, SourceProbeResult | undefined>>,
  channelSpeedSorted = false
): boolean {
  if (channelSpeedSorted) return true;
  for (const key in probesBySourceId) {
    if (probesBySourceId[key]) return true;
  }
  return false;
}

/**
 * 决定当前用于排序的测速映射：
 * - 非测速态：直接使用最新的实测映射；
 * - 重新测速进行中：继续沿用上一轮已排序的测速基线，避免一点击「重新测速」列表瞬间弹回默认顺序或随并发返回剧烈跳动。
 */
export function resolveEffectiveSortProbes(params: {
  readonly isProbing: boolean;
  readonly liveProbes: Readonly<Record<string, SourceProbeResult | undefined>>;
  readonly baselineProbes: Readonly<Record<string, SourceProbeResult | undefined>>;
}): Readonly<Record<string, SourceProbeResult | undefined>> {
  if (!params.isProbing) return params.liveProbes;
  for (const key in params.baselineProbes) {
    if (params.baselineProbes[key]) return params.baselineProbes;
  }
  return {};
}

/**
 * 对已添加源排序：
 * - 传入 activeSourceId 时置顶当前使用源；
 * - 开启测速优选（preferFastest）时，其余源严格按「在线低延迟升序 > 未测速 > 超时 > 离线」排序。
 */
export function sortSwitchableSources<T extends { readonly id: string }>(
  sources: readonly T[],
  activeSourceId: string | null | undefined,
  probesBySourceId: Readonly<Record<string, SourceProbeResult | undefined>>,
  preferFastest = false
): T[] {
  const indexById = new Map(sources.map((item, index) => [item.id, index]));
  return [...sources].sort((left, right) => {
    if (activeSourceId) {
      const leftActive = Number(left.id === activeSourceId);
      const rightActive = Number(right.id === activeSourceId);
      if (leftActive !== rightActive) return rightActive - leftActive;
    }

    if (preferFastest) {
      const lp = probesBySourceId[left.id];
      const rp = probesBySourceId[right.id];
      const rankOf = (p?: SourceProbeResult) =>
        p?.status === 'online' ? 0 : !p ? 1 : p.status === 'timeout' ? 2 : 3;
      const lr = rankOf(lp);
      const rr = rankOf(rp);
      if (lr !== rr) return lr - rr;
      if (lp?.status === 'online' && rp?.status === 'online') {
        const lMs = lp.latencyMs ?? 99999;
        const rMs = rp.latencyMs ?? 99999;
        if (lMs !== rMs) return lMs - rMs;
      }
    }

    return (indexById.get(left.id) ?? 0) - (indexById.get(right.id) ?? 0);
  });
}

/**
 * 汇总当前一轮测速的结果，用来渲染顶部轻量总结条与「切到最快」快捷操作。
 */
export function summarizeSourceProbeBatch<T extends { readonly id: string }>(
  sources: readonly T[],
  getName: (source: T) => string,
  activeSourceId: string | null | undefined,
  probesBySourceId: Readonly<Record<string, SourceProbeResult | undefined>>
): SourceProbeSummary {
  let onlineCount = 0;
  let fastest: { id: string; name: string; latencyMs: number } | null = null;

  for (const source of sources) {
    const probe = probesBySourceId[source.id];
    if (probe?.status === 'online' && typeof probe.latencyMs === 'number') {
      onlineCount += 1;
      if (!fastest || probe.latencyMs < fastest.latencyMs) {
        fastest = {
          id: source.id,
          name: getName(source),
          latencyMs: Math.max(1, Math.round(probe.latencyMs)),
        };
      }
    }
  }

  return {
    total: sources.length,
    onlineCount,
    fastestSourceId: fastest?.id ?? null,
    fastestSourceName: fastest?.name ?? null,
    fastestLatencyMs: fastest?.latencyMs ?? null,
    canSwitchToFaster: Boolean(fastest && fastest.id !== activeSourceId),
  };
}
