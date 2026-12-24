/**
 * 番茄 / 红果官方短剧与漫剧适配器
 *
 * 混合架构（兼顾目录纯度、海量翻页与全集解密播放）：
 * - 目录浏览与翻页：优先抓取红果官网分类页 SSR（`hongguoduanju.com/category/{real-drama|comic-drama|ai-drama}?page=N`），
 *   Web 预览环境下经本地 `/__dev_opds_proxy` 转发；每页 24 部 × 34 页 = 800 部，零重复，分类纯净且自带真实题材标签与热度。
 *   若 SSR 不可用则自动回退到内置/本地红果引擎的频道推荐流（已修复 19 位 `cell_id` 精度截断）。
 * - 关键词搜索：`/api/v1/search?query={kw}&tab_type=11`（官方全库短剧/漫剧搜索）。
 * - 选集与播放：
 *   - Android 安装包：通过内置 Expo 原生模块 `QingyuFqapi`（Rust `libfqapi_embedded.so`，无 HTTP 端口、无明文回环流量）
 *     直接 JNI 内存调用并流式解密 MP4 到 App 私有缓存（280MB LRU 自动清理），返回 `file://` 给 `expo-video` 秒播；
 *   - Web 本地预览：继续通过 `metro.config.js` 的 `/__fqapi` 代理转发至本地 `fqapi-server`（127.0.0.1:18921）。
 */

import type { MacCmsCatalogPage, MacCmsCatalogParams, MacCmsEpisode, MacCmsVideo } from './macCmsClient';
import { buildDevProxyUrl, cleanVideoText, getWebDevProxyOrigin } from './macCmsClient';
import { tryLoadNativeFqapi } from '../../platform/nativeFqapi';
import { checkDramaAbort, runDramaRequest } from './dramaRequest';

export const FANQIE_OFFICIAL_MANJU_CATALOG_URL = 'https://hongguoduanju.com/category/comic-drama';
export const FANQIE_OFFICIAL_DRAMA_CATALOG_URL = 'https://hongguoduanju.com/category/real-drama';
export const FANQIE_EPISODE_PLACEHOLDER_PREFIX = 'https://hongguoduanju.com/__fanqie_ep__/';
export const FANQIE_SERIES_PLACEHOLDER_PREFIX = 'https://hongguoduanju.com/__fanqie_series__/';
const FQAPI_PROXY_PATH = '/__fqapi';
const REQUEST_TIMEOUT_MS = 35_000;
const SSR_TIMEOUT_MS = 18_000;
const MAX_EPISODE_COUNT = 2000;
const MANJU_TAB_TYPE = 24;
const REAL_DRAMA_TAB_TYPE = 8;
const MANJU_CELL_FALLBACK = '7436352644324540478';
const REAL_DRAMA_CELL_FALLBACK = '6952850996422770718';
const SSR_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

type HongguoCategorySlug = 'real-drama' | 'comic-drama' | 'ai-drama';

interface TargetChannelConfig {
  slug: HongguoCategorySlug;
  tabType: number;
  fallbackCellId: string;
  defaultCategory: string;
  lineLabel: string;
}

const feedCursorCache = new Map<string, { cellId: string; sessionId: string; nextOffset: number; seenIds: Set<string> }>();
const seriesEpisodesCache = new Map<string, { episodes: Map<number, string>; expiresAt: number }>();
const inflightSeriesEpisodes = new Map<string, Promise<Map<number, string>>>();
const resolvedPlaybackCache = new Map<string, { url: string; expiresAt: number }>();
const inflightPlaybackMap = new Map<string, Promise<string>>();
const EPISODES_CACHE_TTL_MS = 10 * 60 * 1000;
const PLAYBACK_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_PLAYBACK_CACHE_ENTRIES = 16;
let engineWarmupPromise: Promise<boolean> | null = null;

/**
 * 静默提前初始化内置红果 Rust 引擎（Android JNI / Tauri 桌面壳），
 * 让设备池与运行时在用户浏览目录期间就完成冷启动，避免首次点播干等 2~4 秒。
 */
export function warmFanqieEngine(): void {
  const native = tryLoadNativeFqapi();
  if (!native || typeof native.initEngine !== 'function') return;
  if (engineWarmupPromise) return;
  engineWarmupPromise = native.initEngine().catch(() => {
    engineWarmupPromise = null;
    return false;
  });
}

/**
 * 静默预拉某部红果短剧/漫剧的分集目录 JSON（仅数 KB，零大流量），
 * 点击播放时可直接跳过 `/api/v1/manga/videos/{id}` 这一轮网络往返。
 */
export function prefetchFanqieSeriesEpisodes(
  seriesId: string,
  options?: { signal?: AbortSignal; fetchImpl?: (url: string, init?: RequestInit) => Promise<Response> }
): void {
  const cleanId = seriesId.trim();
  if (!/^\d{6,24}$/.test(cleanId)) return;
  warmFanqieEngine();
  void resolveSeriesEpisodes(cleanId, options).catch(() => {
    // 预热失败静默忽略，用户真正点播时会正常重试
  });
}

export function isFanqieOfficialManjuCatalogUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return (
      parsed.protocol === 'https:' &&
      parsed.origin === 'https://hongguoduanju.com' &&
      !parsed.username &&
      !parsed.password &&
      /^\/category\/(?:real-drama|comic-drama|ai-drama)(?:\/catalog\.json)?\/?$/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

function getTargetTabConfig(catalogUrl: string): TargetChannelConfig {
  if (/\/category\/real-drama(?:\/catalog\.json)?\/?$/i.test(catalogUrl)) {
    return {
      slug: 'real-drama',
      tabType: REAL_DRAMA_TAB_TYPE,
      fallbackCellId: REAL_DRAMA_CELL_FALLBACK,
      defaultCategory: '真人短剧',
      lineLabel: '红果官方（1080p）',
    };
  }
  if (/\/category\/ai-drama(?:\/catalog\.json)?\/?$/i.test(catalogUrl)) {
    return {
      slug: 'ai-drama',
      tabType: MANJU_TAB_TYPE,
      fallbackCellId: MANJU_CELL_FALLBACK,
      defaultCategory: 'AI漫剧',
      lineLabel: '红果官方（1080p）',
    };
  }
  return {
    slug: 'comic-drama',
    tabType: MANJU_TAB_TYPE,
    fallbackCellId: MANJU_CELL_FALLBACK,
    defaultCategory: '漫剧',
    lineLabel: '红果官方（1080p）',
  };
}

/**
 * 词法级安全 JSON 解析：跳过字符串字面量、小数与科学计数法，
 * 仅将 >= 16 位的纯整数 token（如 19 位 `cell_id` / `series_id` / `item_id`）转为字符串，
 * 避免 JS `JSON.parse` 超出 `Number.MAX_SAFE_INTEGER` 时四舍五入抹零。
 */
export function parseJsonWithBigInts(raw: string): unknown {
  let out = '';
  let inStr = false;
  let esc = false;
  let i = 0;
  const len = raw.length;
  while (i < len) {
    const ch = raw[i]!;
    if (inStr) {
      out += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      i += 1;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || ch === '-') {
      let j = i;
      if (raw[j] === '-') j += 1;
      const intStart = j;
      while (j < len && raw[j]! >= '0' && raw[j]! <= '9') j += 1;
      const intDigits = j - intStart;
      let isFloat = false;
      if (raw[j] === '.') {
        isFloat = true;
        j += 1;
        while (j < len && raw[j]! >= '0' && raw[j]! <= '9') j += 1;
      }
      if (raw[j] === 'e' || raw[j] === 'E') {
        isFloat = true;
        j += 1;
        if (raw[j] === '+' || raw[j] === '-') j += 1;
        while (j < len && raw[j]! >= '0' && raw[j]! <= '9') j += 1;
      }
      const token = raw.slice(i, j);
      if (!isFloat && intDigits >= 16) {
        out += `"${token}"`;
      } else {
        out += token;
      }
      i = j;
      continue;
    }
    out += ch;
    i += 1;
  }
  return JSON.parse(out);
}

/**
 * 从红果官网分类页 HTML 中提取 `_ROUTER_DATA` 的 JSON 对象（大括号配平 + 跳过字符串）。
 */
export function parseHongguoSsrCategoryHtml(
  html: string,
  config: Pick<TargetChannelConfig, 'defaultCategory' | 'lineLabel'>,
  requestedPage: number
): MacCmsCatalogPage | null {
  const marker = '_ROUTER_DATA = ';
  const start = html.indexOf(marker);
  if (start < 0) return null;
  const end = html.indexOf('</script>', start);
  if (end < 0) return null;
  const slice = html.slice(start + marker.length, end).trim();
  let depth = 0;
  let inStr = false;
  let esc = false;
  let jsonEnd = -1;
  for (let i = 0; i < slice.length; i += 1) {
    const ch = slice[i]!;
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') {
      inStr = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        jsonEnd = i + 1;
        break;
      }
    }
  }
  if (jsonEnd < 0) return null;

  let parsed: Record<string, unknown>;
  try {
    const value = parseJsonWithBigInts(slice.slice(0, jsonEnd));
    parsed = asRecord(value) ?? {};
  } catch {
    return null;
  }

  const loaderData = asRecord(parsed.loaderData);
  if (!loaderData) return null;
  const payload = Object.values(loaderData)
    .map(asRecord)
    .find((entry) => entry && (Array.isArray(entry.recommendList) || asRecord(entry.pagination)));
  if (!payload) return null;

  const rawList = Array.isArray(payload.recommendList) ? payload.recommendList : [];
  const seen = new Set<string>();
  const items: MacCmsVideo[] = [];
  for (const row of rawList) {
    const mapped = mapSsrVideoEntry(row, seen, config);
    if (mapped) items.push(mapped);
  }

  const pag = asRecord(payload.pagination);
  const pageNum = Math.max(1, Number(pag?.pageNum ?? requestedPage) || requestedPage);
  const totalPages = Math.max(pageNum, Number(pag?.totalPages ?? pageNum) || pageNum);
  const rawTotal = Number(pag?.total);
  const total = Number.isFinite(rawTotal) && rawTotal >= 0 ? rawTotal : null;

  return {
    items,
    page: pageNum,
    pageCount: totalPages,
    total,
    nextPage: pageNum < totalPages && items.length > 0 ? pageNum + 1 : null,
    categories: [],
  };
}

export function isFanqiePlaybackPlaceholder(rawUrl: string): boolean {
  return (
    rawUrl.startsWith(FANQIE_EPISODE_PLACEHOLDER_PREFIX) ||
    rawUrl.startsWith(FANQIE_SERIES_PLACEHOLDER_PREFIX)
  );
}

export function buildFanqieSeriesPlaceholder(seriesId: string, epIndex: number): string {
  return `${FANQIE_SERIES_PLACEHOLDER_PREFIX}${encodeURIComponent(seriesId)}/${epIndex}.mp4`;
}

export function parseFanqiePlaceholder(rawUrl: string):
  | { kind: 'series'; seriesId: string; epIndex: number }
  | { kind: 'item'; itemId: string }
  | null {
  if (rawUrl.startsWith(FANQIE_EPISODE_PLACEHOLDER_PREFIX)) {
    const itemId = rawUrl.slice(FANQIE_EPISODE_PLACEHOLDER_PREFIX.length).replace(/\.mp4$/i, '').trim();
    return /^\d{6,24}$/.test(itemId) ? { kind: 'item', itemId } : null;
  }
  if (rawUrl.startsWith(FANQIE_SERIES_PLACEHOLDER_PREFIX)) {
    const tail = rawUrl.slice(FANQIE_SERIES_PLACEHOLDER_PREFIX.length).replace(/\.mp4$/i, '');
    const [sid, idxStr] = tail.split('/');
    const epIndex = Number(idxStr);
    if (sid && /^\d{6,24}$/.test(sid) && Number.isSafeInteger(epIndex) && epIndex >= 1) {
      return { kind: 'series', seriesId: sid, epIndex };
    }
  }
  return null;
}

function getFqApiBase(): string {
  const origin = getWebDevProxyOrigin();
  if (origin) return `${origin}${FQAPI_PROXY_PATH}`;
  throw new Error('当前环境未内置红果播放引擎（请安装新版 Android APK，或在电脑通过 localhost:8081 预览）。');
}

function splitPathAndQuery(pathWithQuery: string): { path: string; query: string } {
  const idx = pathWithQuery.indexOf('?');
  if (idx < 0) return { path: pathWithQuery, query: '' };
  return {
    path: pathWithQuery.slice(0, idx),
    query: pathWithQuery.slice(idx + 1),
  };
}

async function fetchFqJson(
  path: string,
  options: { signal?: AbortSignal; fetchImpl?: (url: string, init?: RequestInit) => Promise<Response> } = {}
): Promise<Record<string, unknown>> {
  checkDramaAbort(options.signal);
  if (!options.fetchImpl) {
    const native = tryLoadNativeFqapi();
    if (native) {
      const { path: cleanPath, query } = splitPathAndQuery(path);
      const envelopeRaw = await native.dispatchJson(cleanPath, query);
      checkDramaAbort(options.signal);
      const envelope = asRecord(parseJsonWithBigInts(envelopeRaw));
      const status = Number(envelope?.status ?? 500);
      if (status >= 400) {
        const detail = cleanVideoText(envelope?.error, 160);
        throw new Error(detail || `红果内置引擎请求异常（HTTP ${status}）。`);
      }
      const bodyStr = typeof envelope?.body === 'string' ? envelope.body : '';
      if (!bodyStr) return {};
      return asRecord(parseJsonWithBigInts(bodyStr)) ?? {};
    }
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const base = options.fetchImpl ? 'http://127.0.0.1:18921' : getFqApiBase();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const resp = await fetchFn(`${base}${path}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(
        resp.status === 502 || resp.status === 504
          ? '本地番茄/红果服务（127.0.0.1:18921）未启动或响应超时。'
          : `番茄/红果官方接口异常（HTTP ${resp.status}）。`
      );
    }
    const raw =
      typeof resp.text === 'function'
        ? parseJsonWithBigInts(await resp.text())
        : await resp.json();
    checkDramaAbort(options.signal);
    const json = asRecord(raw);
    return json ?? {};
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

async function fetchHongguoSsrCatalogPage(
  config: TargetChannelConfig,
  page: number,
  options: {
    categoryId?: string;
    signal?: AbortSignal;
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  }
): Promise<MacCmsCatalogPage | null> {
  const topicSlug = options.categoryId?.trim() ?? '';
  const path =
    topicSlug && /^[a-z0-9-]+$/i.test(topicSlug)
      ? `/category/${config.slug}/${encodeURIComponent(topicSlug)}`
      : `/category/${config.slug}`;
  const targetUrl = `https://hongguoduanju.com${path}${page > 1 ? `?page=${page}` : ''}`;
  const proxyOrigin = options.fetchImpl ? null : getWebDevProxyOrigin();
  const requestUrl = proxyOrigin ? buildDevProxyUrl(proxyOrigin, targetUrl) : targetUrl;
  const fetchFn = options.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SSR_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const resp = await fetchFn(requestUrl, {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        ...(proxyOrigin ? {} : { 'User-Agent': SSR_BROWSER_UA }),
      },
      signal: controller.signal,
    });
    if (!resp.ok || typeof resp.text !== 'function') return null;
    const html = await resp.text();
    if (!html || !html.includes('_ROUTER_DATA')) return null;
    return parseHongguoSsrCategoryHtml(html, config, page);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function buildEpisodePlaceholders(seriesId: string, epCount: number): MacCmsEpisode[] {
  const safeCount = Math.max(1, Math.min(MAX_EPISODE_COUNT, Number(epCount) || 1));
  const episodes: MacCmsEpisode[] = [];
  for (let i = 1; i <= safeCount; i += 1) {
    episodes.push({
      id: `fq-${seriesId}-ep-${i}`,
      title: `第${i}集`,
      url: buildFanqieSeriesPlaceholder(seriesId, i),
      contentType: 'progressive',
    });
  }
  return episodes;
}

function mapSsrVideoEntry(
  rawEntry: unknown,
  seen: Set<string>,
  config: Pick<TargetChannelConfig, 'defaultCategory' | 'lineLabel'>
): MacCmsVideo | null {
  const entry = asRecord(rawEntry);
  if (!entry) return null;
  const seriesId = cleanVideoText(entry.series_id, 40);
  if (!seriesId || !/^\d{6,24}$/.test(seriesId) || seen.has(seriesId)) return null;

  const title = cleanVideoText(entry.series_name ?? entry.title, 200);
  if (!title) return null;
  seen.add(seriesId);

  const epInfo = asRecord(entry.series_episode_info);
  const epCount = Math.max(
    1,
    Math.min(MAX_EPISODE_COUNT, Number(epInfo?.episode_cnt ?? epInfo?.episode_total_cnt ?? entry.episode_cnt ?? 1) || 1)
  );
  const cover = cleanVideoText(entry.series_cover ?? entry.cover, 1024);
  const posterUrl = cover && cover.startsWith('https://') ? cover : null;

  const tags = Array.isArray(entry.tags) ? entry.tags : [];
  const primaryTag = cleanVideoText(tags[0], 30);
  const category = primaryTag || config.defaultCategory;

  const hotScore = asRecord(entry.hot_score_data);
  const hotText = cleanVideoText(hotScore?.text, 40);
  const rightText = cleanVideoText(entry.episode_right_text, 40);
  const remarks = [hotText, rightText || `共 ${epCount} 集`].filter(Boolean).join(' · ') || `共 ${epCount} 集`;

  return {
    id: seriesId,
    title,
    category,
    rating: 'general',
    posterUrl,
    description: cleanVideoText(entry.series_intro ?? entry.abstract ?? entry.description, 800),
    updatedAt: null,
    remarks,
    year: null,
    lines: [
      {
        id: 'fanqie-official',
        label: config.lineLabel,
        episodes: buildEpisodePlaceholders(seriesId, epCount),
      },
    ],
  };
}

function mapVideoEntry(
  rawEntry: unknown,
  seen: Set<string>,
  config: Pick<TargetChannelConfig, 'defaultCategory' | 'lineLabel'>
): MacCmsVideo | null {
  const entry = asRecord(rawEntry);
  if (!entry) return null;
  const vdList = Array.isArray(entry.video_data) ? entry.video_data : [];
  if (vdList.length === 0 && !entry.series_id && !entry.book_id) return null;
  const vd = asRecord(vdList[0]) ?? entry;
  const rawId = vd.series_id ?? entry.book_id;
  const seriesId = cleanVideoText(rawId, 40);
  if (!seriesId || !/^\d{6,24}$/.test(seriesId) || seen.has(seriesId)) return null;

  const title = cleanVideoText(
    vd.title ?? vd.series_title ?? vd.series_name ?? vd.raw_book_name ?? entry.title,
    200
  );
  if (!title) return null;
  seen.add(seriesId);

  const epCount = Math.max(1, Math.min(MAX_EPISODE_COUNT, Number(vd.episode_cnt ?? 1) || 1));
  const cover = cleanVideoText(vd.cover ?? vd.series_cover ?? vd.horiz_cover, 1024);
  const posterUrl = cover && cover.startsWith('https://') ? cover : null;
  const subTitle = cleanVideoText(vd.sub_title, 80);
  const recText = cleanVideoText(vd.rec_text, 60);
  const remarks = [recText, `共 ${epCount} 集`].filter(Boolean).join(' · ') || `共 ${epCount} 集`;
  const category = subTitle ? subTitle.split('·')[0]?.trim() || config.defaultCategory : config.defaultCategory;

  return {
    id: seriesId,
    title,
    category,
    rating: 'general',
    posterUrl,
    description: cleanVideoText(vd.series_intro ?? vd.abstract ?? vd.description ?? subTitle, 800),
    updatedAt: null,
    remarks,
    year: null,
    lines: [
      {
        id: 'fanqie-official',
        label: config.lineLabel,
        episodes: buildEpisodePlaceholders(seriesId, epCount),
      },
    ],
  };
}

export async function fetchFanqieManjuCatalog(params: MacCmsCatalogParams): Promise<MacCmsCatalogPage> {
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const query = params.query?.trim() ?? '';
  const tabConfig = getTargetTabConfig(params.catalogUrl);
  const seen = new Set<string>();
  const items: MacCmsVideo[] = [];

  if (query) {
    const offset = (page - 1) * 10;
    const payload = await fetchFqJson(
      `/api/v1/search?query=${encodeURIComponent(query)}&tab_type=11&offset=${offset}`,
      { signal: params.signal, fetchImpl: params.fetchImpl }
    );
    const tabs = Array.isArray(payload.search_tabs) ? payload.search_tabs : [];
    const tab11 = tabs.map(asRecord).find((t) => Number(t?.tab_type) === 11);
    const rows = Array.isArray(tab11?.data) ? tab11!.data : [];
    for (const row of rows) {
      const mapped = mapVideoEntry(row, seen, tabConfig);
      if (mapped) items.push(mapped);
    }
    const hasMore = tab11?.has_more === true;
    return {
      items,
      page,
      pageCount: hasMore ? page + 1 : page,
      total: null,
      nextPage: hasMore && items.length > 0 ? page + 1 : null,
      categories: [],
    };
  }

  // 主通道：红果官网分类页 SSR（每页 24 部 × 34 页 = 800 部，分类纯净、零重复）
  const ssrPage = await fetchHongguoSsrCatalogPage(tabConfig, page, {
    categoryId: params.categoryId,
    signal: params.signal,
    fetchImpl: params.fetchImpl,
  });
  if (ssrPage && ssrPage.items.length > 0) {
    return ssrPage;
  }

  // 兜底通道：若官网 SSR 暂不可达，回退到本地 fqapi-server（已修复 19 位 cell_id 精度截断与默认分类标签）
  if (page === 1) {
    const ch = await fetchFqJson(`/api/v1/recommend/channels?tab_type=${tabConfig.tabType}`, {
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    const data = asRecord(ch.data);
    const tabItems = Array.isArray(data?.tab_item) ? data!.tab_item : [];
    const targetTab = tabItems.map(asRecord).find((t) => Number(t?.tab_type) === tabConfig.tabType);
    const cellData = Array.isArray(targetTab?.cell_data) ? targetTab!.cell_data : [];
    const primaryCell = asRecord(cellData[0]);
    const cellId = cleanVideoText(primaryCell?.cell_id, 40) ?? tabConfig.fallbackCellId;
    const rows = Array.isArray(primaryCell?.cell_data) ? primaryCell!.cell_data : [];
    for (const row of rows) {
      const mapped = mapVideoEntry(row, seen, tabConfig);
      if (mapped) items.push(mapped);
    }
    feedCursorCache.set(params.catalogUrl, {
      cellId,
      sessionId: '',
      nextOffset: 0,
      seenIds: new Set(items.map((item) => item.id)),
    });
    return {
      items,
      page: 1,
      pageCount: items.length > 0 ? 2 : 1,
      total: null,
      nextPage: items.length > 0 ? 2 : null,
      categories: [],
    };
  }

  const cursor = feedCursorCache.get(params.catalogUrl) ?? {
    cellId: tabConfig.fallbackCellId,
    sessionId: '',
    nextOffset: (page - 1) * 10,
    seenIds: new Set<string>(),
  };
  const q = new URLSearchParams({
    cell_id: cursor.cellId,
    tab_type: String(tabConfig.tabType),
    offset: String(cursor.nextOffset),
    ...(cursor.sessionId ? { session_id: cursor.sessionId } : {}),
  });
  const feed = await fetchFqJson(`/api/v1/recommend/series-feed?${q.toString()}`, {
    signal: params.signal,
    fetchImpl: params.fetchImpl,
  });
  const data = asRecord(feed.data);
  const cellView = asRecord(data?.cell_view);
  const rows = Array.isArray(cellView?.cell_data) ? cellView!.cell_data : [];
  for (const row of rows) {
    const mapped = mapVideoEntry(row, seen, tabConfig);
    if (mapped && !cursor.seenIds.has(mapped.id)) {
      cursor.seenIds.add(mapped.id);
      items.push(mapped);
    }
  }
  const nextOffset = Number(data?.next_offset ?? cursor.nextOffset + rows.length) || 0;
  const sessionId = cleanVideoText(data?.session_id, 120) ?? cursor.sessionId;
  const hasMore = data?.has_more === true && items.length > 0;
  feedCursorCache.set(params.catalogUrl, {
    cellId: cursor.cellId,
    sessionId,
    nextOffset,
    seenIds: cursor.seenIds,
  });
  return {
    items,
    page,
    pageCount: hasMore ? page + 1 : page,
    total: null,
    nextPage: hasMore ? page + 1 : null,
    categories: [],
  };
}

async function resolveSeriesEpisodes(
  seriesId: string,
  options?: { signal?: AbortSignal; fetchImpl?: (url: string, init?: RequestInit) => Promise<Response> }
): Promise<Map<number, string>> {
  const useCache = !options?.fetchImpl;
  if (useCache) {
    const cached = seriesEpisodesCache.get(seriesId);
    if (cached && cached.expiresAt > Date.now()) return cached.episodes;
  }

  return runDramaRequest(inflightSeriesEpisodes, seriesId, options, async () => {
    const payload = await fetchFqJson(`/api/v1/manga/videos/${seriesId}`, options);
    const data = asRecord(payload.data);
    const list = Array.isArray(data?.item_data_list) ? data!.item_data_list : [];
    // 按原始集号查找内容 ID，缺失的一集保留空位。
    const episodes = new Map<number, string>();
    for (let i = 0; i < list.length; i += 1) {
      const entry = asRecord(list[i]);
      const itemId = cleanVideoText(entry?.item_id, 40);
      if (!itemId || !/^\d{6,24}$/.test(itemId)) continue;
      episodes.set(i + 1, itemId);
    }
    if (episodes.size === 0) {
      throw new Error('番茄/红果官方未返回该剧集的分集列表。');
    }
    if (useCache) {
      seriesEpisodesCache.set(seriesId, { episodes, expiresAt: Date.now() + EPISODES_CACHE_TTL_MS });
    }
    return episodes;
  });
}

function getFanqieCacheKey(parsed: ReturnType<typeof parseFanqiePlaceholder>): string | null {
  if (!parsed) return null;
  return parsed.kind === 'item' ? `item:${parsed.itemId}` : `series:${parsed.seriesId}:${parsed.epIndex}`;
}

function rememberResolvedPlayback(cacheKey: string, url: string): void {
  if (resolvedPlaybackCache.size >= MAX_PLAYBACK_CACHE_ENTRIES && !resolvedPlaybackCache.has(cacheKey)) {
    const oldest = resolvedPlaybackCache.keys().next().value;
    if (oldest) resolvedPlaybackCache.delete(oldest);
  }
  resolvedPlaybackCache.set(cacheKey, { url, expiresAt: Date.now() + PLAYBACK_CACHE_TTL_MS });
}

/**
 * 同步查询已完成解析/预热的播放地址（0ms 命中，切集不闪加载圈）。
 */
export function peekResolvedFanqiePlaybackUrl(placeholderUrl: string): string | null {
  const parsed = parseFanqiePlaceholder(placeholderUrl);
  const key = getFanqieCacheKey(parsed);
  if (!key) return null;
  const cached = resolvedPlaybackCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  if (cached) resolvedPlaybackCache.delete(key);
  return null;
}

export async function resolveFanqiePlaybackUrl(
  placeholderUrl: string,
  options?: { signal?: AbortSignal; fetchImpl?: (url: string, init?: RequestInit) => Promise<Response> }
): Promise<string> {
  const parsed = parseFanqiePlaceholder(placeholderUrl);
  if (!parsed) return placeholderUrl;

  checkDramaAbort(options?.signal);
  const useCache = !options?.fetchImpl;
  const cacheKey = getFanqieCacheKey(parsed);
  if (useCache && cacheKey) {
    const cached = resolvedPlaybackCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.url;
  }

  return runDramaRequest(inflightPlaybackMap, cacheKey, options, async () => {
    let itemId: string;
    if (parsed.kind === 'item') {
      itemId = parsed.itemId;
    } else {
      const episodes = await resolveSeriesEpisodes(parsed.seriesId, options);
      const target = episodes.get(parsed.epIndex);
      if (!target) {
        throw new Error(`未找到第 ${parsed.epIndex} 集的官方视频 ID。`);
      }
      itemId = target;
    }

    const payload = await fetchFqJson(`/api/v1/videos/${itemId}`, options);
    const srcPath = cleanVideoText(payload.video_url, 256);
    if (!srcPath || !srcPath.startsWith('/src/')) {
      throw new Error('番茄/红果官方未返回可播放的解密视频流。');
    }
    let resolved: string;
    if (!options?.fetchImpl) {
      const native = tryLoadNativeFqapi();
      resolved = native
        ? await native.resolveMp4FileUri(itemId, srcPath)
        : `${getFqApiBase()}${srcPath}`;
    } else {
      resolved = `http://127.0.0.1:18921${srcPath}`;
    }
    checkDramaAbort(options?.signal);
    if (useCache && cacheKey) {
      rememberResolvedPlayback(cacheKey, resolved);
      rememberResolvedPlayback(`item:${itemId}`, resolved);
    }
    return resolved;
  });
}

export function invalidateFanqiePlaybackUrl(placeholderUrl: string): void {
  const parsed = parseFanqiePlaceholder(placeholderUrl);
  const key = getFanqieCacheKey(parsed);
  if (key) resolvedPlaybackCache.delete(key);
}

export function clearFanqieManjuCache(): void {
  feedCursorCache.clear();
  seriesEpisodesCache.clear();
  inflightSeriesEpisodes.clear();
  resolvedPlaybackCache.clear();
  inflightPlaybackMap.clear();
  engineWarmupPromise = null;
}
