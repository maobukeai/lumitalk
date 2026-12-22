import type { MacCmsCategory } from '../infrastructure/video/macCmsClient';

export interface VideoCategoryGroup {
  readonly id: string;
  readonly label: string;
  /** Clicking the group tab navigates to this category ID (umbrella category or first item). */
  readonly primaryCategoryId: string;
  readonly items: readonly MacCmsCategory[];
}

export interface VideoCategoryGroupingResult {
  /** True when there are enough categories to benefit from 2-level grouping. */
  readonly useGroups: boolean;
  readonly groups: readonly VideoCategoryGroup[];
}

type SemanticBucketId = 'movie' | 'drama' | 'variety' | 'anime' | 'short' | 'sport' | 'other';
type LiveBucketId = 'cctv' | 'satellite' | 'movie' | 'sport' | 'kids' | 'other';

interface BucketSpec<T extends string> {
  readonly id: T;
  readonly label: string;
  readonly umbrellaPattern: RegExp;
  readonly matchPattern: RegExp;
}

const VOD_BUCKETS: readonly BucketSpec<SemanticBucketId>[] = [
  {
    id: 'short',
    label: '微短剧',
    umbrellaPattern: /^(短剧|微短剧|爽文短剧|反转爽剧)$/,
    matchPattern: /(短剧|爽剧|爽文|现代都市|脑洞悬疑|年代穿越|古装仙侠|女频恋爱|成长逆袭|甜宠|战神|赘婿|重生|霸总|逆袭)/,
  },
  {
    id: 'anime',
    label: '动漫',
    umbrellaPattern: /^(动漫|动画|番剧|国漫)$/,
    matchPattern: /(动漫|动画片|动画电影|番剧|国漫|日漫|美漫|少儿|里番|动画)/,
  },
  {
    id: 'variety',
    label: '综艺',
    umbrellaPattern: /^(综艺|综艺片)$/,
    matchPattern: /(综艺|真人秀|脱口秀|晚会|音乐|演唱会)/,
  },
  {
    id: 'drama',
    label: '剧集',
    umbrellaPattern: /^(连续剧|电视剧|剧集)$/,
    matchPattern: /(连续剧|电视剧|国产剧|大陆剧|内地剧|香港剧|港剧|台湾剧|台剧|韩国剧|韩剧|日本剧|日剧|欧美剧|美剧|海外剧|泰国剧|泰剧|新马剧|剧集)/,
  },
  {
    id: 'movie',
    label: '电影',
    umbrellaPattern: /^(电影|电影片|影片)$/,
    matchPattern: /(电影|动作片|喜剧片|爱情片|科幻片|恐怖片|剧情片|战争片|惊悚片|家庭篇|家庭片|古装片|历史片|悬疑片|犯罪片|灾难片|西部片|奇幻片|武侠片|伦理片|福利片|纪录片|记录片|微电影|短片|院线|4K|蓝光|片$)/,
  },
  {
    id: 'sport',
    label: '体育',
    umbrellaPattern: /^(体育|体育赛事)$/,
    matchPattern: /(体育|NBA|CBA|足球|篮球|网球|电竞|赛事|英超|欧冠|格斗|斯诺克)/i,
  },
];

const LIVE_BUCKETS: readonly BucketSpec<LiveBucketId>[] = [
  {
    id: 'cctv',
    label: '央视',
    umbrellaPattern: /^(央视|CCTV)$/i,
    matchPattern: /(央视|CCTV|中央)/i,
  },
  {
    id: 'satellite',
    label: '卫视',
    umbrellaPattern: /^(卫视|卫视频道)$/,
    matchPattern: /(卫视)/,
  },
  {
    id: 'movie',
    label: '影视',
    umbrellaPattern: /^(影视|电影|影院)$/,
    matchPattern: /(影视|电影|影院|剧场|轮播|大片|热播)/,
  },
  {
    id: 'sport',
    label: '体育',
    umbrellaPattern: /^(体育|赛事)$/,
    matchPattern: /(体育|NBA|足球|篮球|赛事|电竞)/i,
  },
  {
    id: 'kids',
    label: '少儿',
    umbrellaPattern: /^(少儿|动漫|动画)$/,
    matchPattern: /(少儿|动漫|动画|卡通|亲子)/,
  },
];

function classifyLabel<T extends string>(
  label: string,
  buckets: readonly BucketSpec<T>[],
  fallback: T
): T {
  const clean = label.trim();
  for (const bucket of buckets) {
    if (bucket.umbrellaPattern.test(clean)) return bucket.id;
  }
  for (const bucket of buckets) {
    if (bucket.matchPattern.test(clean)) return bucket.id;
  }
  return fallback;
}

/**
 * 将影视/直播分类聚合为「一级大类 + 二级子类」，供方案 B 联动导航与双栏全览面板使用。
 * - 当分类较少（<= 7 个）时返回 `useGroups: false`，保持单行直达不过度分层；
 * - 优先识别片源自带的 `parentId` 映射，并结合语义归类确保 0 分类遗漏；
 * - 每个大类内自动将总览型分类（如「电影」「连续剧」「综艺」「动漫」）置顶。
 */
export function buildVideoCategoryGroups(
  categories: readonly MacCmsCategory[],
  options?: { live?: boolean }
): VideoCategoryGroupingResult {
  if (categories.length <= 7) {
    return { useGroups: false, groups: [] };
  }

  const isLive = Boolean(options?.live);
  const buckets = isLive ? LIVE_BUCKETS : VOD_BUCKETS;
  const fallbackId = 'other';

  const byId = new Map<string, MacCmsCategory>();
  for (const cat of categories) {
    byId.set(cat.id, cat);
  }

  const groupedMap = new Map<string, MacCmsCategory[]>();
  const labelMap = new Map<string, string>();
  const umbrellaMap = new Map<string, RegExp>();

  for (const spec of buckets) {
    labelMap.set(spec.id, spec.label);
    umbrellaMap.set(spec.id, spec.umbrellaPattern);
  }
  labelMap.set(fallbackId, isLive ? '地方/其他' : '其他');

  for (const cat of categories) {
    let bucketId: string;
    const direct = classifyLabel(cat.label, buckets as readonly BucketSpec<string>[], fallbackId);
    if (direct !== fallbackId) {
      bucketId = direct;
    } else if (cat.parentId && cat.parentId !== '0' && byId.has(cat.parentId)) {
      const parentCat = byId.get(cat.parentId)!;
      bucketId = classifyLabel(parentCat.label, buckets as readonly BucketSpec<string>[], fallbackId);
    } else {
      bucketId = fallbackId;
    }

    const list = groupedMap.get(bucketId) ?? [];
    list.push(cat);
    groupedMap.set(bucketId, list);
  }

  const orderedBucketIds = [
    ...(isLive
      ? ['cctv', 'satellite', 'movie', 'sport', 'kids', 'other']
      : ['movie', 'drama', 'variety', 'anime', 'short', 'sport', 'other']),
  ];

  const groups: VideoCategoryGroup[] = [];
  for (const bid of orderedBucketIds) {
    const rawItems = groupedMap.get(bid);
    if (!rawItems || rawItems.length === 0) continue;

    const umbrellaRe = umbrellaMap.get(bid);
    const items = [...rawItems];
    if (umbrellaRe) {
      const umbrellaIdx = items.findIndex((item) => umbrellaRe.test(item.label.trim()));
      if (umbrellaIdx > 0) {
        const [umbrella] = items.splice(umbrellaIdx, 1);
        items.unshift(umbrella!);
      }
    }

    groups.push({
      id: bid,
      label: labelMap.get(bid) ?? '其他',
      primaryCategoryId: items[0]!.id,
      items,
    });
  }

  // 如果全部落进同一个组（例如某个纯垂直片源），退回单行平铺，避免无意义的一级分组
  if (groups.length <= 1) {
    return { useGroups: false, groups: [] };
  }

  return { useGroups: true, groups };
}

export function findVideoCategoryGroupId(
  groups: readonly VideoCategoryGroup[],
  categoryId: string | null
): string | null {
  if (!categoryId) return null;
  for (const group of groups) {
    if (group.items.some((item) => item.id === categoryId)) {
      return group.id;
    }
  }
  return null;
}
