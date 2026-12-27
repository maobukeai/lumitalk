import type { CuratedSourcePreset } from '../../content/curatedBookSources';

export type OnboardingChannelKind = 'video' | 'drama' | 'comic';
export type OnboardingIconKind = 'film' | 'tv' | 'bolt' | 'book' | 'spark';

export interface OnboardingChannelCopy {
  eyebrow: string;
  title: string;
  subtitle: string;
  marketLabel: string;
  enableAllLabel: string;
  extraActionLabel: string | null;
  isCoral: boolean;
}

export interface OnboardingPresetDisplay {
  id: string;
  name: string;
  badge: string | null;
  shortDesc: string;
  tags: readonly string[];
  icon: OnboardingIconKind;
  isPrimary: boolean;
}

interface PresetEditorialOverride {
  name?: string;
  badge?: string;
  shortDesc: string;
  tags: readonly [string, string];
  icon: OnboardingIconKind;
}

const PRESET_EDITORIAL_OVERRIDES: Record<string, PresetEditorialOverride> = {
  '360zy-vod': {
    badge: '首选推荐',
    shortDesc: '院线热片与高分剧集，高清直连',
    tags: ['1080P 全高清', '院线 · 剧集'],
    icon: 'film',
  },
  'diyizy-vod': {
    badge: '高清备用',
    shortDesc: '稳定全高清片库，主力互补备选',
    tags: ['1080P', '横竖屏通看'],
    icon: 'spark',
  },
  'bfzy-vod': {
    badge: '极速高清',
    shortDesc: '海量全高清片库，日更稳定',
    tags: ['1080P 全高清', '独立高速线'],
    icon: 'film',
  },
  'changzhang-vod': {
    badge: '全高清源',
    shortDesc: '热门电影与新剧齐全，画质细腻',
    tags: ['1080P 全高清', '日更片库'],
    icon: 'film',
  },
  'hhzy-vod': {
    badge: '高清片库',
    shortDesc: '剧集综艺同步上新，直连流畅',
    tags: ['1080P', '剧集 · 综艺'],
    icon: 'spark',
  },
  'huya-vod': {
    badge: '高速片源',
    shortDesc: '院线热片与热门剧集，起播迅捷',
    tags: ['1080P', '高清直连'],
    icon: 'spark',
  },
  'jimohuaxue-cn-all': {
    name: '中文全台全覆盖',
    badge: '全台聚合',
    shortDesc: '央视全套、全国 31 省卫视与港澳台直连',
    tags: ['4K / 1080P', '央视 · 卫视'],
    icon: 'tv',
  },
  'best-fan-iptv': {
    name: 'Best-Fan 央卫高清',
    badge: '央卫精简',
    shortDesc: '主流央视与各省高清卫视直连',
    tags: ['1080P', '央视 · 卫视'],
    icon: 'tv',
  },
  'iptv-cn-public': {
    name: 'IPTV 电视直播',
    badge: '4K 直播',
    shortDesc: '央视与卫视高清频道，秒切直播',
    tags: ['4K / 1080P', '央视 · 卫视'],
    icon: 'tv',
  },
  'vbskycn-iptv4': {
    name: '央卫 4K 直播',
    badge: '4K 直播',
    shortDesc: '央视与卫视 4K 高清直播',
    tags: ['真 4K 频道', '每日更新'],
    icon: 'tv',
  },
  'hongguo-official-drama': {
    badge: '官方首选',
    shortDesc: '官方 1080P 真人短剧，实时日更',
    tags: ['1080P 真人', '实时日更'],
    icon: 'bolt',
  },
  'fanqie-official-manju': {
    badge: '官方漫剧',
    shortDesc: '官方 1080P 精品漫剧，全库可搜',
    tags: ['1080P 漫剧', '实时日更'],
    icon: 'bolt',
  },
  'juliang-drama': {
    badge: '海量全题材',
    shortDesc: '多题材竖屏短剧，分类纯净',
    tags: ['多题材分类', '每日更新'],
    icon: 'film',
  },
  'modu-drama': {
    badge: '竖屏高清',
    shortDesc: '1080P 竖屏热剧，直连流畅',
    tags: ['1080P 竖屏', '支持搜剧'],
    icon: 'film',
  },
  'lzi-manju': {
    badge: 'AI 漫剧库',
    shortDesc: '海量 AI 漫剧日更，支持搜索',
    tags: ['AI 漫剧', '每日更新'],
    icon: 'bolt',
  },
  'guangsu-manju': {
    badge: '全题材漫剧',
    shortDesc: '热门竖屏短剧与 AI 漫剧全题材',
    tags: ['竖屏全集', 'AI 漫剧'],
    icon: 'bolt',
  },
  '360zy-drama': {
    badge: '日更主力',
    shortDesc: '每日上新爽文都市，高清连刷',
    tags: ['1080P 竖屏', '每日更新'],
    icon: 'film',
  },
  'uku-drama': {
    badge: '超清热剧',
    shortDesc: '超清竖屏热剧直连，支持搜剧',
    tags: ['超清竖屏', '支持搜剧'],
    icon: 'spark',
  },
  'ffzy-drama': {
    badge: '大库补充',
    shortDesc: '经典竖屏与 AI 短剧存量大库',
    tags: ['存量大库', 'AI 短剧'],
    icon: 'film',
  },
  'zaimanhua-guoman': {
    badge: '首选国漫',
    shortDesc: '海量全彩国漫条漫，原图直读',
    tags: ['全彩条漫', '每日更新'],
    icon: 'book',
  },
  'bzmanga-guoman': {
    badge: '人气大库',
    shortDesc: '热门简中漫画大库，支持搜漫',
    tags: ['简体中文', '支持搜漫'],
    icon: 'spark',
  },
  'kanman-guoman': {
    badge: '高清国漫',
    shortDesc: '全彩高清国漫接口，翻页加载快',
    tags: ['高清全彩', '每日更新'],
    icon: 'book',
  },
  'guazimanhua-guoman': {
    badge: '免费直读',
    shortDesc: '热门连载国漫直读，支持搜索',
    tags: ['全集直读', '支持搜漫'],
    icon: 'spark',
  },
  'manhuaku-zh-serials': {
    name: '漫画库 全站',
    badge: '日韩 · 国漫',
    shortDesc: '日漫国漫韩漫齐全，高清图床',
    tags: ['日韩 · 国漫', '每日更新'],
    icon: 'book',
  },
  'wmh1234-guoman': {
    badge: '高清竖漫',
    shortDesc: '纯国漫竖漫，独立高清图床',
    tags: ['高清条漫', '支持搜漫'],
    icon: 'spark',
  },
};

const CHANNEL_COPY_MAP: Record<OnboardingChannelKind, OnboardingChannelCopy> = {
  video: {
    eyebrow: '晴语影院 · 精选片源',
    title: '开启在线影视',
    subtitle: '院线电影、热播剧集与 4K 直播，支持断点续播。',
    marketLabel: '浏览全部精选片源',
    enableAllLabel: '一键全开推荐',
    extraActionLabel: null,
    isCoral: false,
  },
  drama: {
    eyebrow: '竖屏剧场 · 爽看连刷',
    title: '开启在线短剧',
    subtitle: '爽文逆袭、甜宠古装与 AI 漫剧，全集点开即刷。',
    marketLabel: '浏览全部精选剧源',
    enableAllLabel: '一键全开推荐',
    extraActionLabel: null,
    isCoral: true,
  },
  comic: {
    eyebrow: '双模漫画馆 · 条漫 & 日漫',
    title: '开启在线追漫',
    subtitle: '适配条漫竖滑与日漫双页，按需预读更省流量。',
    marketLabel: '浏览全部精选漫源',
    enableAllLabel: '一键全开推荐',
    extraActionLabel: '导入本地 CBZ 漫画',
    isCoral: false,
  },
};

export function getOnboardingChannelCopy(
  channel: OnboardingChannelKind
): OnboardingChannelCopy {
  return CHANNEL_COPY_MAP[channel];
}

/**
 * 清洗预设源原始说明里的抓包/质检调试词（如 CDN 域名、zone=、抽查比例、超时注记等），
 * 确保未来新加入的预设也能呈现清晰自然的大白话短句。
 */
export function sanitizeOnboardingDescription(raw: string, fallback = '精选实测可用，一键启用即可浏览。'): string {
  const cleaned = raw
    .replace(/[（(][^）)]*(?:cdn|zone=|region=|acao|hevc|kb\/s|超时|复检|搜「|\.[a-z]{2,})[^）)]*[）)]/gi, '')
    .replace(/注[：:].*$/g, '')
    .replace(/独立\s*CDN\s*[,，]?/gi, '')
    .replace(/(?:实测|抽查|复检)[^，。；;]*[，。；;]?/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[，,、；;.\s]+|[，,、；;\s]+$/g, '')
    .trim();

  if (!cleaned) return fallback;
  return cleaned.length > 42 ? `${cleaned.slice(0, 41).trimEnd()}…` : cleaned;
}

function inferIconKind(
  preset: Pick<CuratedSourcePreset, 'videoProtocol' | 'categoryId' | 'tags'>,
  channel: OnboardingChannelKind,
  index: number
): OnboardingIconKind {
  if (preset.videoProtocol === 'm3u_iptv' || preset.categoryId === 'video_live_tv') {
    return 'tv';
  }
  if (channel === 'comic') {
    return index === 0 ? 'book' : 'spark';
  }
  if (channel === 'drama') {
    if (preset.categoryId === 'drama_ai' || preset.tags.some((t) => /AI|漫剧/i.test(t))) {
      return 'bolt';
    }
    return index === 0 ? 'bolt' : 'film';
  }
  return index === 0 ? 'film' : 'spark';
}

function inferTags(
  preset: Pick<CuratedSourcePreset, 'videoProtocol' | 'videoResolutions' | 'tags' | 'dailyUpdateLabel'>,
  channel: OnboardingChannelKind
): readonly string[] {
  const tags: string[] = [];
  if (preset.videoProtocol === 'm3u_iptv') {
    tags.push('高清直播');
  } else if (preset.videoResolutions?.includes('1080p')) {
    tags.push(channel === 'drama' ? '1080P 竖屏' : '1080P 全高清');
  } else if (preset.videoResolutions?.includes('720p')) {
    tags.push('高清流畅');
  }

  for (const tag of preset.tags) {
    if (tags.length >= 2) break;
    const trimmed = tag.trim();
    if (!trimmed || /偏慢|采集接口|待复核|18\+/.test(trimmed)) continue;
    if (!tags.includes(trimmed)) tags.push(trimmed);
  }

  if (tags.length === 0) {
    tags.push(channel === 'comic' ? '条漫 · 日漫' : channel === 'drama' ? '竖屏短剧' : '高清点播');
  }
  return tags.slice(0, 2);
}

export function buildOnboardingPresetDisplay(
  preset: Pick<
    CuratedSourcePreset,
    'id' | 'name' | 'description' | 'tags' | 'videoProtocol' | 'videoResolutions' | 'categoryId' | 'dailyUpdateLabel'
  >,
  index: number,
  channel: OnboardingChannelKind
): OnboardingPresetDisplay {
  const override = PRESET_EDITORIAL_OVERRIDES[preset.id];
  const isPrimary = index === 0;
  const isLiveTv = preset.videoProtocol === 'm3u_iptv' || preset.categoryId === 'video_live_tv';

  if (override) {
    return {
      id: preset.id,
      name: override.name ?? preset.name,
      badge: isPrimary || isLiveTv ? override.badge ?? null : null,
      shortDesc: override.shortDesc,
      tags: override.tags,
      icon: override.icon,
      isPrimary,
    };
  }

  return {
    id: preset.id,
    name: preset.name,
    badge: isPrimary ? '首选推荐' : isLiveTv ? '高清直播' : null,
    shortDesc: sanitizeOnboardingDescription(preset.description),
    tags: inferTags(preset, channel),
    icon: inferIconKind(preset, channel, index),
    isPrimary,
  };
}
