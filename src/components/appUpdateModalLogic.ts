import type { UiPreset } from '../domain/types';
import { presets, tint } from '../theme/presets';
import {
  formatByteSize,
  formatReleaseNotes,
  type ApkDownloadProgress,
} from '../platform/appUpdater';

export type UpdateModalDownloadStatus =
  | 'idle'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'permission_required'
  | 'error';

export type UpdateMedallionMode = 'idle' | 'downloading' | 'ready' | 'error';

export interface ReleaseHighlightItem {
  readonly title: string;
  readonly summary: string;
  readonly tone: 'primary' | 'warm';
}

export interface ParsedReleaseNotesView {
  readonly highlights: readonly ReleaseHighlightItem[];
  readonly fullNotes: string;
  readonly hasExtraDetails: boolean;
}

export interface UpdateBrandMedallionStyle {
  readonly icon: UiPreset;
  readonly iconName: string;
  readonly themeName: string;
  readonly hasSpark: boolean;
  readonly eyeY: number;
  readonly medallionBg: string;
  readonly medallionBorder: string;
  readonly ringColor: string;
  readonly glowColor: string;
  readonly readyColor: string;
  readonly primaryAccent: string;
  readonly warmAccent: string;
}

export interface UpdatePrimaryActionState {
  readonly label: string;
  readonly liveMeta: string;
  readonly fillPercent: number;
  readonly showCancel: boolean;
  readonly medallionMode: UpdateMedallionMode;
  readonly iconKind: 'download' | 'spinner' | 'check' | 'warn' | 'external';
  readonly disabled: boolean;
}

const BRAND_EYE_Y: Record<UiPreset, number> = {
  iris: 100,
  classic: 101,
  mint: 98,
  sky: 100,
  coral: 107,
  twilight: 107,
};

function stripNoiseLine(rawLine: string): string {
  return rawLine
    .replace(/^\s{0,3}#{1,6}\s+/, '')
    .replace(/^\s*[-*+•·]\s+/, '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function isBoilerplateLine(line: string): boolean {
  if (!line) return true;
  if (/^晴语版本记录$/i.test(line)) return true;
  if (/^\d{4}-\d{2}-\d{2}\s*发布/.test(line)) return true;
  if (/^(?:Android\s*包名|包名为|版本码为|Windows\s*桌面端标识)/.test(line)) return true;
  if (/^[vV]?\d+\.\d+\.\d+$/.test(line)) return true;
  return false;
}

function splitHighlightTitleAndSummary(text: string): { title: string; summary: string } {
  const clean = text.replace(/\s+/g, ' ').trim();
  // 支持中文冒号、英文冒号或破折号分段，如「流式搜索引擎：新增...」
  const sepMatch = /^([^：:—–-]{2,22})\s*(?:：|:|—|–|\s-\s)\s*(.+)$/.exec(clean);
  if (sepMatch?.[1] && sepMatch[2]) {
    const title = sepMatch[1].trim();
    const rawSummary = sepMatch[2].trim();
    const summary =
      rawSummary.length > 56 ? `${rawSummary.slice(0, 55).replace(/[，、；：,\s]+$/, '')}…` : rawSummary;
    return { title, summary };
  }
  if (clean.length <= 24) {
    return { title: clean, summary: '' };
  }
  const punctIdx = clean.search(/[，。；、,.;]/);
  if (punctIdx >= 4 && punctIdx <= 22) {
    const title = clean.slice(0, punctIdx).trim();
    const rest = clean.slice(punctIdx + 1).trim();
    const summary =
      rest.length > 56 ? `${rest.slice(0, 55).replace(/[，、；：,\s]+$/, '')}…` : rest;
    return { title, summary };
  }
  return {
    title: `${clean.slice(0, 18)}…`,
    summary: clean.length > 56 ? `${clean.slice(0, 55)}…` : clean,
  };
}

/**
 * 将 GitHub Release Markdown 提炼为方案 A 的结构化亮点条目（默认最多 3 条）+ 完整可展开明细。
 * 保证无纯文本墙，且不丢任何原始说明。
 */
export function extractReleaseHighlights(
  rawBody: string,
  maxItems = 3
): ParsedReleaseNotesView {
  const fullNotes = formatReleaseNotes(rawBody);
  const raw = typeof rawBody === 'string' ? rawBody.trim() : '';
  if (!raw) {
    return {
      highlights: [
        {
          title: '功能优化与问题修复',
          summary: '包含全端稳定性加固与细节体验打磨，可前往 GitHub 查看完整说明。',
          tone: 'primary',
        },
      ],
      fullNotes,
      hasExtraDetails: false,
    };
  }

  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const bulletCandidates: string[] = [];
  const headingCandidates: string[] = [];
  const plainCandidates: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const cleaned = stripNoiseLine(trimmed);
    if (isBoilerplateLine(cleaned)) continue;

    if (/^[-*+•]\s+/.test(trimmed)) {
      bulletCandidates.push(cleaned);
    } else if (/^#{2,6}\s+/.test(trimmed)) {
      headingCandidates.push(cleaned);
    } else {
      plainCandidates.push(cleaned);
    }
  }

  const chosenRaw: string[] = [];
  const seen = new Set<string>();
  const pushUnique = (text: string) => {
    const key = text.toLowerCase();
    if (!text || seen.has(key) || chosenRaw.length >= maxItems) return;
    seen.add(key);
    chosenRaw.push(text);
  };

  // 优先取带「标题：说明」的要点列表，其次取分段小标题，最后兜底普通段落
  for (const b of bulletCandidates) pushUnique(b);
  for (const h of headingCandidates) pushUnique(h);
  for (const p of plainCandidates) pushUnique(p);

  if (chosenRaw.length === 0) {
    pushUnique(fullNotes.split('\n')[0] ?? fullNotes);
  }

  const highlights: ReleaseHighlightItem[] = chosenRaw.map((text, idx) => {
    const { title, summary } = splitHighlightTitleAndSummary(text);
    return {
      title,
      summary,
      tone: idx % 2 === 1 ? 'warm' : 'primary',
    };
  });

  const totalMeaningfulLines =
    bulletCandidates.length + headingCandidates.length + plainCandidates.length;
  const hasExtraDetails =
    totalMeaningfulLines > highlights.length || fullNotes.length > 130;

  return {
    highlights,
    fullNotes,
    hasExtraDetails,
  };
}

/**
 * 依据用户在「外观与图标」设置中选定的 6 套内置品牌图标（iris / classic / mint / sky / coral / twilight），
 * 推导更新弹窗徽章的真实色彩、呼吸环与星芒开关，确保切换图标设置后更新弹窗实时同步。
 */
export function resolveUpdateBrandStyle(
  icon: UiPreset,
  isDark: boolean
): UpdateBrandMedallionStyle {
  const safeIcon: UiPreset = Object.prototype.hasOwnProperty.call(presets, icon)
    ? icon
    : 'classic';
  const spec = presets[safeIcon];
  const primaryAccent = isDark ? spec.night.primary : spec.primary;
  const warmAccent = isDark ? spec.night.warm : spec.warm;

  return {
    icon: safeIcon,
    iconName: spec.iconName,
    themeName: spec.name,
    hasSpark: safeIcon !== 'classic' && safeIcon !== 'mint',
    eyeY: BRAND_EYE_Y[safeIcon] ?? 100,
    medallionBg: isDark ? tint(spec.light, 0.18) : spec.warmSoft,
    medallionBorder: isDark ? tint(spec.night.warm, 0.36) : tint(spec.warm, 0.32),
    ringColor: isDark ? tint(spec.night.warm, 0.42) : tint(spec.warm, 0.36),
    glowColor: isDark ? tint(spec.light, 0.28) : tint(spec.warm, 0.24),
    readyColor: primaryAccent,
    primaryAccent,
    warmAccent,
  };
}

/**
 * 计算方案 A 原地变形主按钮文案、流体填充宽度、副行实时状态与徽章模式（零布局跳动）。
 */
export function resolveUpdatePrimaryAction(params: {
  readonly downloadStatus: UpdateModalDownloadStatus;
  readonly downloadProgress: ApkDownloadProgress | null;
  readonly isDesktop: boolean;
  readonly targetPlatform: 'android' | 'desktop-windows' | 'web' | 'ios';
  readonly isInAppDownload: boolean;
  readonly hasCachedPackage: boolean;
  readonly checksumVerified: boolean;
  readonly targetVersion: string;
}): UpdatePrimaryActionState {
  const {
    downloadStatus,
    downloadProgress,
    isDesktop,
    targetPlatform,
    isInAppDownload,
    hasCachedPackage,
    checksumVerified,
    targetVersion,
  } = params;

  const percent =
    typeof downloadProgress?.percent === 'number' && Number.isFinite(downloadProgress.percent)
      ? Math.max(0, Math.min(100, Math.round(downloadProgress.percent)))
      : null;

  if (downloadStatus === 'downloading') {
    const written = downloadProgress ? formatByteSize(downloadProgress.bytesWritten) : '';
    const total =
      downloadProgress && downloadProgress.totalBytes > 0
        ? ` / ${formatByteSize(downloadProgress.totalBytes)}`
        : '';
    const speed =
      downloadProgress?.speedBps && downloadProgress.speedBps > 0
        ? ` · ${formatByteSize(downloadProgress.speedBps)}/s`
        : '';
    const route = downloadProgress?.sourceLabel ? ` · ${downloadProgress.sourceLabel}` : '';
    return {
      label: percent !== null ? `正在加速下载 ${percent}%` : '正在连接加速线路…',
      liveMeta: downloadProgress
        ? `${written}${total}${speed}${route}`
        : '正在优选最快下载节点…',
      fillPercent: percent !== null ? Math.max(10, percent) : 24,
      showCancel: true,
      medallionMode: 'downloading',
      iconKind: 'spinner',
      disabled: true,
    };
  }

  if (downloadStatus === 'installing') {
    return {
      label: isDesktop ? '正在启动安装向导…' : '正在拉起系统安装…',
      liveMeta: '请按系统提示完成更新，保留全部本地数据',
      fillPercent: 100,
      showCancel: false,
      medallionMode: 'downloading',
      iconKind: 'spinner',
      disabled: true,
    };
  }

  if (hasCachedPackage && downloadStatus === 'permission_required' && targetPlatform === 'android') {
    return {
      label: '去开启安装权限',
      liveMeta: '开启「安装未知应用」后返回即可直接安装已缓存包',
      fillPercent: 0,
      showCancel: false,
      medallionMode: 'error',
      iconKind: 'warn',
      disabled: false,
    };
  }

  if (hasCachedPackage && downloadStatus === 'downloaded') {
    if (isDesktop) {
      return {
        label: checksumVerified ? 'SHA-256 已验 · 安装并重启' : '立即安装并重启',
        liveMeta: checksumVerified
          ? '安装包完整性校验通过，点按自动退出并拉起安装向导'
          : '安装包已缓存到本地，点按立即启动安装程序',
        fillPercent: 0,
        showCancel: false,
        medallionMode: 'ready',
        iconKind: 'check',
        disabled: false,
      };
    }
    return {
      label: checksumVerified ? 'SHA-256 已验 · 立即安装' : '直接安装已下载包',
      liveMeta: checksumVerified
        ? '安装包完整性校验通过，免重复下载，点按即刻拉起安装'
        : '安装包已缓存就绪，若系统未自动弹出可点此直接安装',
      fillPercent: 0,
      showCancel: false,
      medallionMode: 'ready',
      iconKind: 'check',
      disabled: false,
    };
  }

  if (isInAppDownload) {
    if (downloadStatus === 'error') {
      return {
        label: '重新下载安装包',
        liveMeta: '可点击重试应用内下载，或改用浏览器直接获取',
        fillPercent: 0,
        showCancel: false,
        medallionMode: 'error',
        iconKind: 'download',
        disabled: false,
      };
    }
    return {
      label: targetVersion ? `立即更新 v${targetVersion}` : '立即下载安装包',
      liveMeta: '官方 GitHub Releases 加速通道 · 不上传任何个人记录',
      fillPercent: 0,
      showCancel: false,
      medallionMode: 'idle',
      iconKind: 'download',
      disabled: false,
    };
  }

  return {
    label: '前往 GitHub 发布页',
    liveMeta: '仅从 GitHub 官方 Releases 获取更新 · 不上传个人记录',
    fillPercent: 0,
    showCancel: false,
    medallionMode: 'idle',
    iconKind: 'external',
    disabled: false,
  };
}
