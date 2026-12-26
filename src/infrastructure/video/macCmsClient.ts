import { SharedRequestPool } from './sharedRequestPool';
import { createCatalogPreview } from './catalogPreview';
import { hasSensitiveCredentialsInUrl } from '../../domain/serviceAddress';
import { getLocalProxyOrigin } from '../../platform/desktopRuntime';
import { decodeXmlEntities } from '../bookSource/opdsParser';
import type { VideoSourceResolution } from './videoResolution';

export interface MacCmsEpisode {
  id: string;
  title: string;
  url: string;
  contentType: 'hls' | 'progressive';
}

export interface MacCmsPlaybackLine {
  id: string;
  label: string;
  episodes: MacCmsEpisode[];
}

export interface MacCmsCategory {
  id: string;
  label: string;
  parentId?: string;
  adult?: boolean;
}

export interface MacCmsVideo {
  id: string;
  title: string;
  category: string | null;
  rating: 'adult' | 'general' | 'unknown';
  posterUrl: string | null;
  description: string | null;
  updatedAt: string | null;
  remarks: string | null;
  year: string | null;
  actors?: string | null;
  director?: string | null;
  area?: string | null;
  language?: string | null;
  isLive?: boolean;
  verifiedLiveResolution?: VideoSourceResolution;
  lines: MacCmsPlaybackLine[];
}

export type VideoCatalogSortMode = 'hot' | 'new_rank' | 'latest';

export interface MacCmsCatalogPage {
  items: MacCmsVideo[];
  page: number;
  pageCount: number;
  total: number | null;
  nextPage: number | null;
  categories?: MacCmsCategory[];
  unavailableSections?: string[];
  updatedHint?: string;
}

export interface MacCmsCatalogParams {
  catalogUrl: string;
  page?: number;
  query?: string;
  categoryId?: string;
  sortMode?: VideoCatalogSortMode;
  adultSource?: boolean;
  /**
   * 跳过串行补拉 `ac=list` 分类清单（如固定单分类国漫源，或调用方已并行拉取分类时），
   * 拿到 `ac=detail` 后立刻返回影片，将冷启动耗时缩短近一半。
   * 注意：若触发父分类展开（`needsParentFanoutCheck`），仍会自动按需拉取分类确保子分类聚合正常。
   */
  skipCategoryHydrate?: boolean;
  /** 可选单次请求超时上限（毫秒），默认 VIDEO_REQUEST_TIMEOUT_MS (12s)；全源聚合检索可按阶段调优避免死源长占槽位。 */
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
}

export const VIDEO_MAX_RESPONSE_BYTES = 3 * 1024 * 1024;
export const M3U_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
export const VIDEO_REQUEST_TIMEOUT_MS = 12_000;
const MAX_URL_LENGTH = 2048;
const MAX_PAGE = 100_000;
const MAX_LINES = 24;
const MAX_EPISODES_PER_LINE = 1000;
const MAX_PARENT_FANOUT_CHILDREN = 4;
const PARENT_FANOUT_DIRECT_THRESHOLD = 2;
const CATEGORY_CACHE_TTL_MS = 10 * 60 * 1000;
const CATEGORY_HYDRATE_TIMEOUT_MS = 4_000;
const OPTIONAL_CATEGORY_DEADLINE_MARGIN_MS = 150;
const TRANSIENT_CATALOG_STATUSES = new Set([408, 502, 503, 504]);
const MAC_CMS_VOD_PATH = /(?:^|\/)(?:(?:api\.php|api)\/provide\/vod|inc\/apijson\.php)\/?$/i;
const UNSAFE_URL_CHARACTERS = /[\s\\<>\u0000-\u001f\u007f]|%(?:00|0a|0d|5c)/i;
const EXTRA_CREDENTIAL_KEYS = new Set(['pass', 'passwd', 'pwd', 'username', 'apitoken', 'api_token', '_token', 'cookie']);

// Rating comes from category names rather than titles or description keywords.
const ADULT_CATEGORY = /^(?:18\s*(?:\+|禁).*|r-?18\+?|adult(?:\s+movies?)?|nsfw|xxx|porn(?:ography)?|成人.*|色情.*|情色.*|倫理(?:片|電影)?|伦理(?:片|电影)?|理論片|理论片|福利片|写真|寫真|三級片|三级片)$/iu;
const GENERAL_CATEGORY = new Set([
  '电影', '電影', '动作', '動作', '喜剧', '喜劇', '爱情', '愛情', '科幻', '恐怖',
  '剧情', '劇情', '战争', '戰爭', '灾难', '災難', '悬疑', '懸疑', '犯罪', '动画',
  '動畫', '纪录', '紀錄', '记录', '奇幻', '惊悚', '驚悚', '短片', '预告片', '預告片',
  '体育赛事', '體育賽事', '少儿', '少兒',
]);
const GENERAL_SERIES = /^(?:(?:连续|連續|电视|電視|国产|國產|大陆|大陸|港台|港澳|香港|台湾|台灣|欧美|歐美|海外|韩国|韓國|日本|泰国|泰國|马泰|馬泰|日|韩|韓|网|網|短)[剧劇]|(?:国产|國產|中国|中國|大陆|大陸|港台|欧美|歐美|韩国|韓國|日韩|日韓|日本|海外)?(?:综艺|綜藝|动漫|動漫)(?:片)?)$/u;

const categoryRequests = new SharedRequestPool<MacCmsCategory[] | null>();
const categoryCache = new Map<string, { categories: MacCmsCategory[]; expiresAt: number }>();

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function toNonNegativeInteger(value: unknown): number | null {
  const parsed = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof parsed === 'number' && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function cleanVideoText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const cleaned = decodeXmlEntities(String(value))
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, maxLength) || null;
}

function isPublicHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  // Public names and IPv4 media hosts are supported. Local and IP-literal IPv6
  // destinations are excluded from curated catalog, image and playback requests.
  if (!host.includes('.') || /\.(?:localhost|local|internal|lan|home|test|invalid)$/.test(host)) {
    return false;
  }
  const ipv4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (!ipv4) return true;
  const first = Number(ipv4[1]);
  const second = Number(ipv4[2]);
  return first !== 0 && first !== 10 && first !== 127 && first < 224 &&
    !(first === 100 && second >= 64 && second <= 127) &&
    !(first === 169 && second === 254) &&
    !(first === 172 && second >= 16 && second <= 31) &&
    !(first === 192 && second === 168) &&
    !(first === 198 && (second === 18 || second === 19));
}

export function parsePublicVideoHttpUrl(value: unknown, base?: URL): URL | null {
  if (typeof value !== 'string') return null;
  const address = decodeXmlEntities(value.trim());
  if (!address || address.length > MAX_URL_LENGTH || UNSAFE_URL_CHARACTERS.test(address)) return null;
  if (!/^https?:\/\/[^/]/i.test(address) && (!base || /^(?:\/\/|[a-z][a-z\d+.-]*:)/i.test(address))) {
    return null;
  }

  try {
    const url = new URL(address, base);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') ||
      !isPublicHostname(url.hostname) || url.hash || hasSensitiveCredentialsInUrl(url.href)) {
      return null;
    }
    for (const key of url.searchParams.keys()) {
      if (EXTRA_CREDENTIAL_KEYS.has(key.trim().toLowerCase())) return null;
    }
    return url;
  } catch {
    return null;
  }
}

export function getWebDevProxyOrigin(): string | null {
  return getLocalProxyOrigin();
}

export function buildDevProxyUrl(proxyOrigin: string, targetUrl: string): string {
  return `${proxyOrigin}/__dev_opds_proxy?url=${encodeURIComponent(targetUrl)}`;
}

function parseCatalogUrl(value: string): URL | null {
  const url = parsePublicVideoHttpUrl(value);
  if (url?.protocol !== 'https:' || !MAC_CMS_VOD_PATH.test(url.pathname)) return null;
  if ((url.searchParams.get('at') ?? '').toLowerCase() === 'xml') return null;
  return url;
}

export function isMacCmsCatalogUrl(value: string): boolean {
  return parseCatalogUrl(value) !== null;
}

export function classifyVideoCategory(names: string[], adultSource: boolean): MacCmsVideo['rating'] {
  if (adultSource) return 'adult';
  const labels = names.flatMap((name) => name.split(/[,，、/|;；]/u).map((part) => part.trim().normalize('NFKC')));
  if (labels.some((label) => ADULT_CATEGORY.test(label))) return 'adult';
  const general = labels.some((label) => GENERAL_CATEGORY.has(label) ||
    GENERAL_CATEGORY.has(label.replace(/(?:片|电影|電影)$/u, '')) || GENERAL_SERIES.test(label));
  return general ? 'general' : 'unknown';
}

function parseLines(rawGroups: unknown, rawNames: unknown): MacCmsPlaybackLine[] {
  if (typeof rawGroups !== 'string') return [];
  const lineNames = typeof rawNames === 'string' ? rawNames.split('$$$', MAX_LINES) : [];
  const lines: MacCmsPlaybackLine[] = [];
  for (const [lineIndex, group] of rawGroups.split('$$$', MAX_LINES).entries()) {
    const lineId = `line-${lineIndex + 1}`;
    const episodes: MacCmsEpisode[] = [];
    for (const [episodeIndex, entry] of group.split('#', MAX_EPISODES_PER_LINE).entries()) {
      const value = entry.trim();
      const separator = /^https?:\/\//i.test(value) ? -1 : value.indexOf('$');
      const address = separator < 0 ? value : value.slice(separator + 1);
      const url = parsePublicVideoHttpUrl(address);
      if (url?.protocol !== 'https:' || !/\.(?:m3u8|mp4)$/i.test(url.pathname)) continue;
      episodes.push({
        id: `${lineId}-episode-${episodeIndex + 1}`,
        title: (separator < 0 ? null : cleanVideoText(value.slice(0, separator), 100)) ?? `第 ${episodeIndex + 1} 集`,
        url: url.href,
        contentType: /\.m3u8$/i.test(url.pathname) ? 'hls' : 'progressive',
      });
    }
    if (episodes.length > 0) {
      lines.push({
        id: lineId,
        label: cleanVideoText(lineNames[lineIndex], 60) ?? `线路 ${lineIndex + 1}`,
        episodes,
      });
    }
  }
  return lines;
}

function parseCategoriesFromClassList(rawClass: unknown, adultSource: boolean): {
  categoryNames: Map<number, string>;
  categories: MacCmsCategory[];
} {
  const categoryNames = new Map<number, string>();
  const categories: MacCmsCategory[] = [];
  const seenCategoryIds = new Set<string>();
  for (const entry of Array.isArray(rawClass) ? rawClass : []) {
    const category = asRecord(entry);
    const id = toNonNegativeInteger(category?.type_id);
    const pid = toNonNegativeInteger(category?.type_pid);
    const label = cleanVideoText(category?.type_name, 120);
    if (id !== null && label) {
      categoryNames.set(id, label);
      if (id > 0) {
        const key = String(id);
        if (!seenCategoryIds.has(key)) {
          seenCategoryIds.add(key);
          categories.push({
            id: key,
            label,
            ...(pid !== null && pid > 0 ? { parentId: String(pid) } : {}),
            adult: classifyVideoCategory([label], adultSource) === 'adult',
          });
        }
      }
    }
  }
  return { categoryNames, categories };
}

function parseCatalogPage(
  payload: unknown,
  source: URL,
  requestedPage: number,
  adultSource: boolean
): MacCmsCatalogPage {
  const data = asRecord(payload);
  if (!data || (data.code !== 1 && data.code !== '1') || !Array.isArray(data.list)) {
    throw new Error('影视源未返回有效的 MacCMS 影片目录。');
  }

  const { categoryNames, categories } = parseCategoriesFromClassList(data.class, adultSource);
  const derivedCategories: MacCmsCategory[] = [];
  const seenDerivedCategoryIds = new Set<string>();

  const items: MacCmsVideo[] = [];
  const seenIds = new Set<string>();
  for (const entry of data.list) {
    const video = asRecord(entry);
    if (!video) continue;
    const id = cleanVideoText(video.vod_id, 80);
    const title = cleanVideoText(video.vod_name, 200);
    if (!id || !title || seenIds.has(id)) continue;
    seenIds.add(id);

    const typeId = toNonNegativeInteger(video.type_id);
    const parentTypeId = toNonNegativeInteger(video.type_id_1);
    const rawTypeName = cleanVideoText(video.type_name, 120);
    if (categories.length === 0 && typeId !== null && typeId > 0 && rawTypeName) {
      const catKey = String(typeId);
      if (!seenDerivedCategoryIds.has(catKey)) {
        seenDerivedCategoryIds.add(catKey);
        derivedCategories.push({
          id: catKey,
          label: rawTypeName,
          ...(parentTypeId !== null && parentTypeId > 0 ? { parentId: String(parentTypeId) } : {}),
          adult: classifyVideoCategory([rawTypeName], adultSource) === 'adult',
        });
      }
    }
    const categoryNamesForItem = [
      rawTypeName,
      typeId === null ? null : categoryNames.get(typeId),
      parentTypeId === null ? null : categoryNames.get(parentTypeId),
      cleanVideoText(video.vod_class, 180),
    ].filter((label): label is string => Boolean(label));
    items.push({
      id,
      title,
      category: categoryNamesForItem[0] ?? null,
      rating: classifyVideoCategory(categoryNamesForItem, adultSource),
      posterUrl: parsePublicVideoHttpUrl(video.vod_pic, new URL('/', source))?.href ?? null,
      description: cleanVideoText(video.vod_content, 1800) ?? cleanVideoText(video.vod_blurb, 1800),
      updatedAt: cleanVideoText(video.vod_time, 80),
      remarks: cleanVideoText(video.vod_remarks, 120),
      year: cleanVideoText(video.vod_year, 16),
      actors: cleanVideoText(video.vod_actor, 300),
      director: cleanVideoText(video.vod_director, 160),
      area: cleanVideoText(video.vod_area, 80),
      language: cleanVideoText(video.vod_lang, 80),
      lines: parseLines(video.vod_play_url, video.vod_play_from),
    });
  }

  const page = toNonNegativeInteger(data.page) || requestedPage;
  const total = toNonNegativeInteger(data.total);
  const limit = toNonNegativeInteger(data.limit);
  const pageCount = toNonNegativeInteger(data.pagecount) ?? (
    total !== null && limit ? Math.ceil(total / limit) : page
  );
  const nextPage = page === requestedPage && data.list.length > 0 && page < pageCount && page < MAX_PAGE
    ? page + 1
    : null;
  return {
    items,
    page,
    pageCount,
    total,
    nextPage,
    categories: categories.length > 0 ? categories : derivedCategories,
  };
}

export async function readLimitedResponseText(
  response: Response,
  maxBytes = VIDEO_MAX_RESPONSE_BYTES
): Promise<string> {
  const oversized = new Error('影视目录超过大小上限，已停止读取。');
  const declaredLength = toNonNegativeInteger(response.headers.get('content-length'));
  if (declaredLength !== null && declaredLength > maxBytes) {
    void response.body?.cancel().catch(() => {});
    throw oversized;
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const chunks: string[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          void reader.cancel().catch(() => {});
          throw oversized;
        }
        chunks.push(decoder.decode(value, { stream: true }));
      }
      chunks.push(decoder.decode());
      return chunks.join('');
    } finally {
      reader.releaseLock();
    }
  }

  // React Native's fetch may expose only a buffered body.
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) throw oversized;
  return new TextDecoder().decode(buffer);
}

function parseCatalogBody(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    if (/暂不支持搜索|not\s*ser?arch|search\s+disabled/i.test(text.slice(0, 120))) {
      throw new Error('该影视源暂不支持关键词搜索，请浏览分类或切换其他片源。');
    }
    throw new Error('影视源未返回可解析的 JSON 目录。');
  }
}

/** Retry a lost connection once within the caller's original deadline. */
export async function fetchVideoCatalogText(params: {
  url: string;
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>;
  signal: AbortSignal;
  cancelledError: Error;
  accept: string;
  proxyOrigin: string | null;
  sourceLabel: '影视源' | '直播源';
  isAllowedResponseUrl: (url: string) => boolean;
  maxBytes?: number;
}): Promise<string> {
  const options: RequestInit = {
    method: 'GET',
    headers: { Accept: params.accept },
    credentials: 'omit',
    redirect: params.proxyOrigin ? 'follow' : 'error',
    signal: params.signal,
  };
  for (let attempt = 0; ; attempt += 1) {
    if (params.signal.aborted) throw params.cancelledError;
    let response: Response;
    try {
      response = await params.fetchFn(params.url, options);
    } catch {
      if (params.signal.aborted) throw params.cancelledError;
      if (attempt === 0) continue;
      throw new Error(`无法连接到${params.sourceLabel}，请稍后重试。`);
    }
    if (!params.isAllowedResponseUrl(response.url)) {
      void response.body?.cancel().catch(() => {});
      throw new Error(`${params.sourceLabel}响应跳转到了其他地址。`);
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (attempt === 0 && TRANSIENT_CATALOG_STATUSES.has(response.status) && !response.headers.has('retry-after')) {
        continue;
      }
      throw new Error(`${params.sourceLabel}请求失败（HTTP ${response.status}）。`);
    }
    try {
      return await readLimitedResponseText(response, params.maxBytes);
    } catch (error) {
      if (params.signal.aborted) throw params.cancelledError;
      if (!(error instanceof TypeError)) throw error;
      if (attempt === 0) continue;
      throw new Error(`${params.sourceLabel}目录传输中断，请稍后重试。`);
    }
  }
}

function isAllowedResponseUrl(responseUrl: string, sourceOrigin: string, proxyOrigin: string | null): boolean {
  if (!responseUrl) return true;
  if (proxyOrigin) {
    try {
      if (new URL(responseUrl).origin === proxyOrigin) return true;
    } catch {
      return false;
    }
  }
  return parseCatalogUrl(responseUrl)?.origin === sourceOrigin;
}

function getCategoryCacheKey(source: URL): string {
  return `${source.origin}${source.pathname.replace(/\/+$/, '')}`;
}

function rankPreferredChildren(children: MacCmsCategory[], parentLabel: string): MacCmsCategory[] {
  const normalized = parentLabel.trim();
  const score = (cat: MacCmsCategory): number => {
    const label = cat.label.trim();
    if (/^(?:电视剧|電視劇|连续剧|連續劇|剧集|劇集)$/u.test(normalized)) {
      if (/^(?:国产|國產|大陆|大陸|内地|內地)剧$/u.test(label)) return 100;
      if (/^(?:欧美|歐美|美)剧$/u.test(label)) return 90;
      if (/^(?:韩国|韓國|韩|韓)剧$/u.test(label)) return 85;
      if (/^(?:香港|港台|港)剧$/u.test(label)) return 80;
      if (/^(?:日本|日)剧$/u.test(label)) return 75;
      if (/短剧|短劇/u.test(label)) return 10;
    }
    if (/^(?:电影|電影)(?:片)?$/u.test(normalized)) {
      if (/^动作片|^動作片/u.test(label)) return 100;
      if (/^喜剧片|^喜劇片/u.test(label)) return 95;
      if (/^科幻片/u.test(label)) return 90;
      if (/^剧情片|^劇情片/u.test(label)) return 85;
      if (/^爱情片|^愛情片/u.test(label)) return 80;
    }
    return 50;
  };
  return [...children].sort((a, b) => score(b) - score(a));
}

function resolveChildCategoryIdsForParent(
  categories: readonly MacCmsCategory[],
  parentCategoryId: string,
  adultSource: boolean
): string[] {
  const isAllowedChild = (cat: MacCmsCategory) =>
    cat.id !== parentCategoryId && (adultSource || !cat.adult);

  const parentCat = categories.find((cat) => cat.id === parentCategoryId);
  const parentLabel = parentCat?.label.trim() ?? '';

  // (a) Explicit children via `type_pid`
  const explicitChildren = categories.filter(
    (cat) => cat.parentId === parentCategoryId && isAllowedChild(cat)
  );
  if (explicitChildren.length > 0) {
    return rankPreferredChildren(explicitChildren, parentLabel)
      .slice(0, MAX_PARENT_FANOUT_CHILDREN)
      .map((cat) => cat.id);
  }

  // (b) Semantic fallback when upstream omits `type_pid` (e.g. diyizy)
  if (!parentLabel) return [];
  let semanticChildren: MacCmsCategory[] = [];

  if (/^(?:电影|電影)(?:片)?$/u.test(parentLabel)) {
    semanticChildren = categories.filter(
      (cat) =>
        isAllowedChild(cat) &&
        /片$/u.test(cat.label) &&
        !/(?:预告片|預告片|伦理|倫理|福利|理论片|理論片|三级片|三級片|综艺片|綜藝片|动漫片|動漫片|动画片|動畫片)/u.test(cat.label)
    );
  } else if (/^(?:电视剧|電視劇|连续剧|連續劇|剧集|劇集)$/u.test(parentLabel)) {
    semanticChildren = categories.filter(
      (cat) =>
        isAllowedChild(cat) &&
        /[剧劇]$/u.test(cat.label) &&
        !/(?:短剧|短劇|爽剧|爽劇|漫剧|漫劇|电视剧|電視劇|连续剧|連續劇)/u.test(cat.label)
    );
  } else if (/^(?:综艺|綜藝)(?:片)?$/u.test(parentLabel)) {
    semanticChildren = categories.filter(
      (cat) => isAllowedChild(cat) && /(?:综艺|綜藝)/u.test(cat.label)
    );
  } else if (/^(?:动漫|動漫)(?:片)?$/u.test(parentLabel)) {
    semanticChildren = categories.filter(
      (cat) => isAllowedChild(cat) && /(?:动漫|動漫|动画|動畫)/u.test(cat.label)
    );
  } else if (/^(?:体育|體育)(?:赛事|賽事)?$/u.test(parentLabel)) {
    semanticChildren = categories.filter(
      (cat) => isAllowedChild(cat) && /(?:篮球|籃球|足球|台球|网球|賽事|赛事)/u.test(cat.label)
    );
  }

  return rankPreferredChildren(semanticChildren, parentLabel)
    .slice(0, MAX_PARENT_FANOUT_CHILDREN)
    .map((cat) => cat.id);
}

async function hydrateMacCmsCategories(
  source: URL,
  adultSource: boolean,
  proxyOrigin: string | null,
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<MacCmsCategory[] | null> {
  const cacheKey = getCategoryCacheKey(source);
  const cached = categoryCache.get(cacheKey);
  const now = Date.now();
  if (cached && cached.expiresAt > now) {
    return adultSource
      ? cached.categories.map((cat) => ({ ...cat, adult: true }))
      : cached.categories;
  }

  const listUrl = new URL(source);
  listUrl.search = '';
  listUrl.searchParams.set('ac', 'list');
  listUrl.searchParams.set('pg', '1');
  const fetchTarget = proxyOrigin ? buildDevProxyUrl(proxyOrigin, listUrl.href) : listUrl.href;

  if (signal.aborted) return null;
  const controller = new AbortController();
  let finish!: (result: null) => void;
  const cancelled = new Promise<null>((resolve) => { finish = resolve; });
  const onAbort = () => {
    finish(null);
    controller.abort();
  };
  signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(onAbort, timeoutMs);
  const load = async () => {
    const response = await fetchFn(fetchTarget, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      redirect: proxyOrigin ? 'follow' : 'error',
      signal: controller.signal,
    });
    if (!response.ok || !isAllowedResponseUrl(response.url, source.origin, proxyOrigin)) {
      return null;
    }
    const payload = parseCatalogBody(await readLimitedResponseText(response));
    const data = asRecord(payload);
    if (!data || (data.code !== 1 && data.code !== '1')) return null;
    const { categories } = parseCategoriesFromClassList(data.class, false);
    if (categories.length === 0 || controller.signal.aborted) return null;
    if (categoryCache.size >= 128 && !categoryCache.has(cacheKey)) {
      const oldest = categoryCache.keys().next().value;
      if (oldest) categoryCache.delete(oldest);
    }
    categoryCache.set(cacheKey, { categories, expiresAt: now + CATEGORY_CACHE_TTL_MS });
    return adultSource
      ? categories.map((cat) => ({ ...cat, adult: true }))
      : categories;
  };
  try {
    return await Promise.race([load(), cancelled]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

/** Read the source's class list without requesting playable URLs or paging through titles. */
export async function fetchMacCmsCategories(
  params: Pick<MacCmsCatalogParams, 'catalogUrl' | 'signal' | 'fetchImpl'>
): Promise<MacCmsCategory[] | null> {
  const source = parseCatalogUrl(params.catalogUrl);
  if (!source || params.signal?.aborted) return null;
  const load = (signal: AbortSignal) => hydrateMacCmsCategories(
    source, false, params.fetchImpl ? null : getWebDevProxyOrigin(),
    params.fetchImpl ?? globalThis.fetch.bind(globalThis), signal, CATEGORY_HYDRATE_TIMEOUT_MS
  );
  if (params.fetchImpl) return load(params.signal ?? new AbortController().signal);
  try {
    return await categoryRequests.run(getCategoryCacheKey(source), params.signal, load);
  } catch (error) {
    if (params.signal?.aborted) return null;
    throw error;
  }
}

export function clearMacCmsCategoryCache(): void {
  categoryCache.clear();
}

function compareUpdatedAtDesc(a: MacCmsVideo, b: MacCmsVideo): number {
  const timeA = a.updatedAt ?? '';
  const timeB = b.updatedAt ?? '';
  if (timeA === timeB) return 0;
  if (!timeA) return 1;
  if (!timeB) return -1;
  return timeB.localeCompare(timeA);
}

const detailTextRequests = new SharedRequestPool<string>();

async function fetchSingleMacCmsDetailPage(params: {
  shareRequest: boolean;
  source: URL;
  page: number;
  categoryId: number | null;
  query: string | undefined;
  adultSource: boolean;
  proxyOrigin: string | null;
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>;
  signal: AbortSignal;
  cancelledError: Error;
}): Promise<{ parsed: MacCmsCatalogPage; hasPayloadClasses: boolean }> {
  const requestUrl = new URL(params.source);
  requestUrl.search = '';
  requestUrl.searchParams.set('ac', 'detail');
  requestUrl.searchParams.set('pg', String(params.page));
  if (params.categoryId) requestUrl.searchParams.set('t', String(params.categoryId));
  if (params.query) requestUrl.searchParams.set('wd', params.query);

  const fetchTarget = params.proxyOrigin
    ? buildDevProxyUrl(params.proxyOrigin, requestUrl.href)
    : requestUrl.href;

  const read = (signal: AbortSignal) => fetchVideoCatalogText({
    url: fetchTarget,
    fetchFn: params.fetchFn,
    signal,
    cancelledError: params.cancelledError,
    accept: 'application/json',
    proxyOrigin: params.proxyOrigin,
    sourceLabel: '影视源',
    isAllowedResponseUrl: (url) => isAllowedResponseUrl(url, params.source.origin, params.proxyOrigin),
  });
  // 父分类和单独点击可能落在同一个接口，只共用相同地址和分级的在途正文。
  const content = params.shareRequest
    ? await detailTextRequests.run(`${params.adultSource ? 'adult' : 'general'}:${fetchTarget}`, params.signal, read)
    : await read(params.signal);
  const payload = parseCatalogBody(content);
  const parsed = parseCatalogPage(payload, params.source, params.page, params.adultSource);
  const payloadRecord = asRecord(payload);
  const hasPayloadClasses = Array.isArray(payloadRecord?.class) && payloadRecord.class.length > 0;
  return { parsed, hasPayloadClasses };
}

function mergeCategoryPages(parent: MacCmsCatalogPage, children: Array<MacCmsCatalogPage | undefined>): MacCmsCatalogPage {
  const items = new Map(parent.items.map((item) => [item.id, item]));
  let hasNext = false;
  let pageCount = parent.pageCount;
  let total: number | null = null;
  for (const child of children) {
    if (!child) continue;
    for (const item of child.items) {
      if (!items.has(item.id)) items.set(item.id, item);
    }
    if (child.nextPage !== null) hasNext = true;
    pageCount = Math.max(pageCount, child.pageCount);
    if (child.total !== null) total = (total ?? 0) + child.total;
  }
  if (items.size <= parent.items.length) return parent;
  return {
    ...parent,
    items: [...items.values()].sort(compareUpdatedAtDesc),
    pageCount: Math.max(parent.page, pageCount),
    total: Math.max(items.size, total ?? 0),
    nextPage: hasNext && parent.page < MAX_PAGE ? parent.page + 1 : null,
  };
}

export async function fetchMacCmsCatalog(
  params: MacCmsCatalogParams,
  onPreview?: (page: MacCmsCatalogPage) => void,
): Promise<MacCmsCatalogPage> {
  const source = parseCatalogUrl(params.catalogUrl);
  if (!source) throw new Error('请输入免登录的 HTTPS MacCMS 影视目录地址。');
  const page = params.page ?? 1;
  if (!Number.isSafeInteger(page) || page < 1 || page > MAX_PAGE) {
    throw new Error('影视目录页码超出范围。');
  }

  const explicitCategoryId = typeof params.categoryId === 'string' && /^\d+$/.test(params.categoryId.trim())
    ? toNonNegativeInteger(params.categoryId.trim())
    : null;
  const sourceCategoryId = toNonNegativeInteger(source.searchParams.get('t'));
  const resolvedCategoryId = explicitCategoryId && explicitCategoryId > 0
    ? explicitCategoryId
    : sourceCategoryId && sourceCategoryId > 0
      ? sourceCategoryId
      : null;

  const query = params.query?.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 100) || undefined;

  const fetchFn = params.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const proxyOrigin = params.fetchImpl ? null : getWebDevProxyOrigin();
  const adultSource = params.adultSource ?? false;

  const controller = new AbortController();
  const cancelled = new Error('已取消影视目录请求。');
  cancelled.name = 'AbortError';
  if (params.signal?.aborted) throw cancelled;
  let rejectInterrupted!: (error: Error) => void;
  const interruption = new Promise<never>((_resolve, reject) => { rejectInterrupted = reject; });
  const interrupt = (error: Error) => {
    rejectInterrupted(error);
    controller.abort();
  };
  const abort = () => interrupt(cancelled);
  params.signal?.addEventListener('abort', abort, { once: true });
  const effectiveTimeoutMs =
    typeof params.timeoutMs === 'number' && Number.isFinite(params.timeoutMs) && params.timeoutMs >= 1500
      ? Math.round(params.timeoutMs)
      : VIDEO_REQUEST_TIMEOUT_MS;
  const deadline = Date.now() + effectiveTimeoutMs;
  const timeout = setTimeout(() => interrupt(new Error('影视目录请求超时，请稍后重试。')), effectiveTimeoutMs);

  const preview = createCatalogPreview(controller.signal, page === 1 && !query ? onPreview : undefined);
  const load = async (): Promise<MacCmsCatalogPage> => {
    const cachedCategories = categoryCache.get(getCategoryCacheKey(source));
    const hasFreshCachedCategories = Boolean(cachedCategories && cachedCategories.expiresAt > Date.now());
    const shouldSpeculativelyHydrate =
      !hasFreshCachedCategories &&
      !params.skipCategoryHydrate &&
      page === 1 &&
      !query &&
      !params.fetchImpl;

    // 首屏无分类缓存时并发发起 `ac=detail` 与 `ac=list`（detail 优先发包），把不带 class 表的源首屏耗时降为 max(detail, list)
    const detailPromise = fetchSingleMacCmsDetailPage({
      shareRequest: !params.fetchImpl,
      source,
      page,
      categoryId: resolvedCategoryId,
      query,
      adultSource,
      proxyOrigin,
      fetchFn,
      signal: controller.signal,
      cancelledError: cancelled,
    });

    const speculativeCatController = shouldSpeculativelyHydrate ? new AbortController() : null;
    const abortSpeculativeCats = () => speculativeCatController?.abort();
    if (speculativeCatController) {
      controller.signal.addEventListener('abort', abortSpeculativeCats, { once: true });
    }
    const speculativeTimeout = Math.min(
      CATEGORY_HYDRATE_TIMEOUT_MS,
      Math.max(0, deadline - Date.now() - OPTIONAL_CATEGORY_DEADLINE_MARGIN_MS)
    );
    const speculativeCategoriesPromise =
      shouldSpeculativelyHydrate && speculativeCatController && speculativeTimeout > 0
        ? hydrateMacCmsCategories(
            source,
            adultSource,
            proxyOrigin,
            fetchFn,
            speculativeCatController.signal,
            speculativeTimeout,
          )
        : null;

    let detailResult: Awaited<ReturnType<typeof fetchSingleMacCmsDetailPage>>;
    try {
      detailResult = await detailPromise;
    } catch (err) {
      speculativeCatController?.abort();
      controller.signal.removeEventListener('abort', abortSpeculativeCats);
      throw err;
    }

    const { parsed, hasPayloadClasses } = detailResult;
    if (hasPayloadClasses && speculativeCatController) {
      speculativeCatController.abort();
    }

    const needsParentFanoutCheck = Boolean(
      explicitCategoryId &&
      explicitCategoryId > 0 &&
      !query &&
      parsed.items.length <= PARENT_FANOUT_DIRECT_THRESHOLD
    );

    // 优先命中本地分类缓存（0ms）
    if (!hasPayloadClasses && hasFreshCachedCategories && cachedCategories) {
      parsed.categories = adultSource
        ? cachedCategories.categories.map((cat) => ({ ...cat, adult: true }))
        : cachedCategories.categories;
    }

    const shouldHydrateCategories =
      !hasPayloadClasses &&
      !hasFreshCachedCategories &&
      (needsParentFanoutCheck || (!params.skipCategoryHydrate && page === 1 && !query));

    if (needsParentFanoutCheck && parsed.items.length) preview.schedule(() => parsed);

    // A working detail page is still usable if optional category metadata is slow.
    const categoryTimeout = needsParentFanoutCheck
      ? CATEGORY_HYDRATE_TIMEOUT_MS
      : Math.min(CATEGORY_HYDRATE_TIMEOUT_MS, deadline - Date.now() - OPTIONAL_CATEGORY_DEADLINE_MARGIN_MS);
    try {
      if (shouldHydrateCategories && speculativeCategoriesPromise) {
        const hydrated = await speculativeCategoriesPromise;
        if (hydrated && hydrated.length > 0) {
          parsed.categories = hydrated;
        }
      } else if (shouldHydrateCategories && categoryTimeout > 0 && (!params.fetchImpl || needsParentFanoutCheck)) {
        const hydrated = await hydrateMacCmsCategories(
          source,
          adultSource,
          proxyOrigin,
          fetchFn,
          controller.signal,
          categoryTimeout,
        );
        if (hydrated && hydrated.length > 0) {
          parsed.categories = hydrated;
        }
      }
    } finally {
      controller.signal.removeEventListener('abort', abortSpeculativeCats);
    }

    if (needsParentFanoutCheck && explicitCategoryId) {
      const childIds = resolveChildCategoryIdsForParent(
        parsed.categories ?? [],
        String(explicitCategoryId),
        adultSource
      );
      if (childIds.length > 0) {
        // 保持分组原顺序，先返回的一组可以立即播放；后续分组按更新日期合并、去重。
        const pages: Array<MacCmsCatalogPage | undefined> = [];
        const buildPage = () => mergeCategoryPages(parsed, pages);
        await Promise.allSettled(childIds.map(async (childId, index) => {
          const result = await fetchSingleMacCmsDetailPage({
            shareRequest: !params.fetchImpl,
            source,
            page,
            categoryId: Number(childId),
            query: undefined,
            adultSource,
            proxyOrigin,
            fetchFn,
            signal: controller.signal,
            cancelledError: cancelled,
          });
          if (controller.signal.aborted) return;
          pages[index] = result.parsed;
          if (result.parsed.items.length) preview.schedule(buildPage);
        }));
        return buildPage();
      }
    }

    return parsed;
  };

  try {
    return await Promise.race([load(), interruption]);
  } finally {
    preview.close();
    clearTimeout(timeout);
    params.signal?.removeEventListener('abort', abort);
  }
}
