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

import type {
  MacCmsCatalogPage,
  MacCmsCatalogParams,
  MacCmsCategory,
  MacCmsEpisode,
  MacCmsVideo,
  VideoCatalogSortMode,
} from './macCmsClient';
import { buildDevProxyUrl, cleanVideoText, getWebDevProxyOrigin } from './macCmsClient';
import { tryLoadNativeFqapi } from '../../platform/nativeFqapi';
import { checkDramaAbort, runDramaRequest } from './dramaRequest';
import { SharedRequestPool } from './sharedRequestPool';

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
  rpcContentType: 1 | 3 | 4;
  tabType: number;
  fallbackCellId: string;
  defaultCategory: string;
  lineLabel: string;
}

const feedCursorCache = new Map<string, { cellId: string; sessionId: string; nextOffset: number; seenIds: Set<string> }>();
const seriesEpisodesCache = new Map<string, { episodes: Map<number, string>; expiresAt: number }>();
let inflightSeriesEpisodes = new SharedRequestPool<Map<number, string>>();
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
      rpcContentType: 1,
      tabType: REAL_DRAMA_TAB_TYPE,
      fallbackCellId: REAL_DRAMA_CELL_FALLBACK,
      defaultCategory: '真人短剧',
      lineLabel: '红果官方（1080p）',
    };
  }
  if (/\/category\/ai-drama(?:\/catalog\.json)?\/?$/i.test(catalogUrl)) {
    return {
      slug: 'ai-drama',
      rpcContentType: 4,
      tabType: MANJU_TAB_TYPE,
      fallbackCellId: MANJU_CELL_FALLBACK,
      defaultCategory: 'AI漫剧',
      lineLabel: '红果官方（1080p）',
    };
  }
  return {
    slug: 'comic-drama',
    rpcContentType: 3,
    tabType: MANJU_TAB_TYPE,
    fallbackCellId: MANJU_CELL_FALLBACK,
    defaultCategory: '漫剧',
    lineLabel: '红果官方（1080p）',
  };
}

export function parseHongguoCategoryToken(categoryId?: string): {
  topicSlug: string;
  categoryJsonId: string;
} {
  const trimmed = categoryId?.trim() ?? '';
  if (!trimmed) return { topicSlug: '', categoryJsonId: '' };
  const parts = trimmed.split('::');
  if (parts.length === 2) {
    const slug = /^[a-z0-9-]+$/i.test(parts[0]!) ? parts[0]! : '';
    const jsonId = /^\d{1,12}$/.test(parts[1]!) ? parts[1]! : '';
    return { topicSlug: slug, categoryJsonId: jsonId };
  }
  if (/^\d{1,12}$/.test(trimmed)) {
    return { topicSlug: '', categoryJsonId: trimmed };
  }
  if (/^[a-z0-9-]+$/i.test(trimmed)) {
    return { topicSlug: trimmed, categoryJsonId: '' };
  }
  return { topicSlug: '', categoryJsonId: '' };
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

  const categories: MacCmsCategory[] = [];
  const rawSelectors = Array.isArray(payload.selectorList) ? payload.selectorList : [];
  const primarySelector = asRecord(rawSelectors[0]);
  const selectorItems = Array.isArray(primarySelector?.items) ? primarySelector.items : [];
  const seenCatIds = new Set<string>();
  for (const rawItem of selectorItems) {
    const item = asRecord(rawItem);
    if (!item) continue;
    const slug = cleanVideoText(item.selector_item_id, 40) ?? '';
    const label = cleanVideoText(item.show_name, 30) ?? '';
    if (!label || !/^[a-z0-9-]+$/i.test(slug)) continue;
    const jsonIds = Array.isArray(item.category_json_ids) ? item.category_json_ids : [];
    const firstJsonId = cleanVideoText(jsonIds[0], 20) ?? '';
    const token = /^\d{1,12}$/.test(firstJsonId) ? `${slug}::${firstJsonId}` : slug;
    if (seenCatIds.has(token)) continue;
    seenCatIds.add(token);
    categories.push({ id: token, label, parentId: '0', adult: false });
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
    categories,
    updatedHint: '按综合热度排序 · 官方实时更新',
  };
}

/**
 * 解析红果官网每日更新榜单 SSR（如 `/rank/new-real-drama`、`/rank/new-comic-drama`、`/rank/new-ai-drama`），
 * 对应官方「近 3 天上架新剧热榜」（每日更新，5 页 × 20 部 = 100 部）。
 */
export function parseHongguoRankHtml(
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
  const pageData = Object.values(loaderData)
    .map(asRecord)
    .find((entry) => entry && asRecord(entry.content) && Array.isArray(asRecord(entry.content)?.rankList));
  if (!pageData) return null;

  const content = asRecord(pageData.content);
  const rawList = Array.isArray(content?.rankList) ? content.rankList : [];
  const seen = new Set<string>();
  const items: MacCmsVideo[] = [];
  for (const row of rawList) {
    const entry = asRecord(row);
    if (!entry) continue;
    const seriesId = cleanVideoText(entry.seriesId ?? entry.id, 40);
    const title = cleanVideoText(entry.title, 200);
    if (!seriesId || !/^\d{6,24}$/.test(seriesId) || !title || seen.has(seriesId)) continue;
    seen.add(seriesId);

    const epCount = Math.max(
      1,
      Math.min(MAX_EPISODE_COUNT, Number(entry.episodeCount ?? entry.openEpisodeCount ?? 1) || 1)
    );
    const cover = cleanVideoText(entry.cover, 1024);
    const posterUrl = cover && cover.startsWith('https://') ? cover : null;
    const tags = Array.isArray(entry.tags) ? entry.tags : [];
    const primaryTag = cleanVideoText(tags[0], 30);
    const category = primaryTag || config.defaultCategory;
    const metric = cleanVideoText(entry.primaryMetricText ?? entry.heatText, 40);
    const remarks = [metric, `全${epCount}集`].filter(Boolean).join(' · ') || `共 ${epCount} 集`;

    items.push({
      id: seriesId,
      title,
      category,
      rating: 'general',
      posterUrl,
      description: cleanVideoText(entry.description, 800),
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
    });
  }

  const pag = asRecord(content?.pagination);
  const pageNum = Math.max(1, Number(pag?.pageNum ?? requestedPage) || requestedPage);
  const totalPages = Math.max(pageNum, Number(pag?.totalPages ?? pageNum) || pageNum);
  const rawUpdated = cleanVideoText(pageData.updatedText, 80) ?? '每日更新 · 上架3天内新剧热榜';

  return {
    items,
    page: pageNum,
    pageCount: totalPages,
    total: totalPages * 20,
    nextPage: pageNum < totalPages && items.length > 0 ? pageNum + 1 : null,
    categories: [],
    updatedHint: rawUpdated,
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
      // 分集目录和地址查询的原生任务不可取消。连滑时前台和预载只发一次，各自检查取消状态。
      const info = !query && /^\/api\/v1\/(?:manga\/)?videos\/\d{6,24}$/.test(cleanPath);
      const envelopeRaw = info
        ? await runDramaRequest(inflightPlaybackMap, `info:${cleanPath}`, undefined,
          () => native.dispatchJson(cleanPath, query))
        : await native.dispatchJson(cleanPath, query);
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
  const { topicSlug } = parseHongguoCategoryToken(options.categoryId);
  const path = topicSlug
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

async function fetchHongguoRankCatalogPage(
  config: TargetChannelConfig,
  page: number,
  options: {
    signal?: AbortSignal;
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  }
): Promise<MacCmsCatalogPage | null> {
  const targetUrl = `https://hongguoduanju.com/rank/new-${config.slug}${page > 1 ? `?page=${page}` : ''}`;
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
    return parseHongguoRankHtml(html, config, page);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', onAbort);
  }
}

async function fetchHongguoCategoryApiPage(
  config: TargetChannelConfig,
  page: number,
  options: {
    sortType: 1 | 2;
    categoryId?: string;
    signal?: AbortSignal;
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  }
): Promise<MacCmsCatalogPage | null> {
  const { categoryJsonId } = parseHongguoCategoryToken(options.categoryId);
  const qs = new URLSearchParams({
    content_type: String(config.rpcContentType),
    page_num: String(page),
    sort_type: String(options.sortType),
    tab: '1',
    gender: '2',
    min_first_visible_time: '0',
  });
  if (categoryJsonId) {
    qs.set('category_json_ids', categoryJsonId);
  }
  const targetUrl = `https://hongguoduanju.com/api/category/page/?${qs.toString()}`;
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
        Accept: 'application/json',
        ...(proxyOrigin
          ? {}
          : {
              'User-Agent': SSR_BROWSER_UA,
              Referer: `https://hongguoduanju.com/category/${config.slug}`,
            }),
      },
      signal: controller.signal,
    });
    if (!resp.ok || typeof resp.text !== 'function') return null;
    const raw = await resp.text();
    if (!raw) return null;
    const parsed = asRecord(parseJsonWithBigInts(raw));
    if (!parsed || parsed.isSuccess === false) return null;
    const rawList = Array.isArray(parsed.recommendList) ? parsed.recommendList : [];
    const seen = new Set<string>();
    const items: MacCmsVideo[] = [];
    for (const row of rawList) {
      const mapped = mapSsrVideoEntry(row, seen, config);
      if (mapped) items.push(mapped);
    }
    if (items.length === 0) return null;
    const pageNum = Math.max(1, Number(parsed.pageNum ?? page) || page);
    const pageSize = Math.max(1, Number(parsed.pageSize ?? 24) || 24);
    const rawTotal = Number(parsed.total);
    const total = Number.isFinite(rawTotal) && rawTotal >= 0 ? rawTotal : null;
    const hasMore = parsed.hasMore === true;
    const computedPages = total !== null ? Math.max(pageNum, Math.ceil(total / pageSize)) : hasMore ? pageNum + 1 : pageNum;

    return {
      items,
      page: pageNum,
      pageCount: computedPages,
      total,
      nextPage: hasMore ? pageNum + 1 : null,
      categories: [],
      updatedHint:
        options.sortType === 2
          ? '按最新上架时间排序 · 新剧实时置顶'
          : '按综合热度排序 · 官方实时更新',
    };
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

  const sortMode: VideoCatalogSortMode = params.sortMode ?? 'hot';

  // 新剧榜通道：每日更新·近 3 天上架新剧热榜（/rank/new-{slug}，5 页 × 20 部 = 100 部）
  if (sortMode === 'new_rank') {
    const rankPage = await fetchHongguoRankCatalogPage(tabConfig, page, {
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (rankPage && rankPage.items.length > 0) {
      return rankPage;
    }
    const latestFallback = await fetchHongguoCategoryApiPage(tabConfig, page, {
      sortType: 2,
      categoryId: params.categoryId,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (latestFallback && latestFallback.items.length > 0) {
      return latestFallback;
    }
  }

  // 最新上线通道：官方分类实时 JSON 接口（sort_type=2 按上架时间倒序，支持全部 25 个题材分类与翻页）
  if (sortMode === 'latest') {
    const latestPage = await fetchHongguoCategoryApiPage(tabConfig, page, {
      sortType: 2,
      categoryId: params.categoryId,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    });
    if (latestPage && latestPage.items.length > 0) {
      return latestPage;
    }
  }

  // 主通道（最热）：红果官网分类页 SSR（每页 24 部 × 34 页 = 800 部，带 25 个官方题材分类）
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

  // 同一目录只解析一次。开播先订阅时，会先于邻集拿到 ID，避免两个预读抢在它前面请求地址。
  const pool = inflightSeriesEpisodes;
  const read = async (signal?: AbortSignal) => {
    const payload = await fetchFqJson(`/api/v1/manga/videos/${seriesId}`, { ...options, signal });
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
    if (useCache && pool === inflightSeriesEpisodes) {
      if (seriesEpisodesCache.size >= 48 && !seriesEpisodesCache.has(seriesId)) {
        const oldest = seriesEpisodesCache.keys().next().value;
        if (oldest) seriesEpisodesCache.delete(oldest);
      }
      seriesEpisodesCache.set(seriesId, { episodes, expiresAt: Date.now() + EPISODES_CACHE_TTL_MS });
    }
    return episodes;
  };
  return useCache ? pool.run(seriesId, options?.signal, read) : read(options?.signal);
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

interface EpisodeLocation { itemId: string; srcPath: string }
type EpisodeTarget = NonNullable<ReturnType<typeof parseFanqiePlaceholder>>;
type PlaybackOptions = { signal?: AbortSignal; fetchImpl?: (url: string, init?: RequestInit) => Promise<Response> };
let locationRequests = new SharedRequestPool<EpisodeLocation>();
const preparedLocations = new Map<string, { expiresAt: number; value?: EpisodeLocation }>();

async function fetchEpisodeLocation(parsed: EpisodeTarget, options?: PlaybackOptions): Promise<EpisodeLocation> {
  let itemId: string;
  if (parsed.kind === 'item') {
    itemId = parsed.itemId;
  } else {
    const episodes = await resolveSeriesEpisodes(parsed.seriesId, options);
    checkDramaAbort(options?.signal);
    const target = episodes.get(parsed.epIndex);
    if (!target) throw new Error(`未找到第 ${parsed.epIndex} 集的官方视频 ID。`);
    itemId = target;
  }
  const payload = await fetchFqJson(`/api/v1/videos/${itemId}`, options);
  checkDramaAbort(options?.signal);
  const srcPath = cleanVideoText(payload.video_url, 256);
  if (!srcPath || !srcPath.startsWith('/src/')) throw new Error('番茄/红果官方未返回可播放的解密视频流。');
  return { itemId, srcPath };
}

function readEpisodeLocation(parsed: EpisodeTarget, key: string | null, options?: PlaybackOptions) {
  if (!key || options?.fetchImpl) return fetchEpisodeLocation(parsed, options);
  const prepared = preparedLocations.get(key);
  if (!prepared || prepared.expiresAt <= Date.now()) return fetchEpisodeLocation(parsed, options);
  if (prepared.value) return Promise.resolve(prepared.value);
  return locationRequests.run(key, options?.signal, async (signal) => {
    const value = await fetchEpisodeLocation(parsed, { signal });
    prepared.value = value;
    return value;
  });
}

/** 只读小体积的分集信息。生成本地文件仍由 resolveFanqiePlaybackUrl 负责。 */
export async function prepareFanqieEpisodeLocation(placeholderUrl: string, signal?: AbortSignal): Promise<void> {
  checkDramaAbort(signal);
  const parsed = parseFanqiePlaceholder(placeholderUrl);
  const key = getFanqieCacheKey(parsed);
  if (!parsed || !key || peekResolvedFanqiePlaybackUrl(placeholderUrl)) return;
  const existing = preparedLocations.get(key);
  if (!existing || existing.expiresAt <= Date.now()) {
    preparedLocations.delete(key);
    while (preparedLocations.size >= 4) preparedLocations.delete(preparedLocations.keys().next().value!);
    preparedLocations.set(key, { expiresAt: Date.now() + 60_000 });
  }
  await readEpisodeLocation(parsed, key, { signal });
}

// 安卓媒体线程池有四个位置。原生写入提交后无法取消，超出容量的任务留在这里，
// 滑过或退出时可以直接撤掉。已经开始的同一文件仍能被新播放器接管。
const MAX_NATIVE_WRITES = 4;
const writing = new Map<string, Promise<string>>();
const waitingForWrite = new Set<() => void>();
// 刚滑走时原生层可能仍在写。回滑仍要查询最新地址，仅相同地址可短暂接管已完成的文件。
let completedAfterLeave = new Map<string, { uri: string; expires: number }>();

// 只记录最近两次实际交付的耗时，不记录地址。被滑过的集仍能反映原生写入速度。
type FileWrite = { at: number; ms: number; skipped?: boolean };
let busyUntil = 0;
let lastFileIntent: { at: number; seriesId: string; epIndex: number } | undefined;
let lastWrite: FileWrite | undefined;
let previousWrite: FileWrite | undefined;

export function getFanqieWriteProgress() {
  return { latest: lastWrite, previous: previousWrite, free: MAX_NATIVE_WRITES - writing.size, waiting: waitingForWrite.size };
}

function resetWriteProgress() {
  completedAfterLeave = new Map();
  previousWrite = lastWrite = undefined;
  busyUntil = 0;
  lastFileIntent = undefined;
}

function noteFileWrite(began: number, skipped: boolean) {
  const at = Date.now();
  const ms = at - began;
  // 连续两份文件都在滑走后才完成，且并发时越来越慢，才认为旧下载正在争抢带宽。
  // 固定响应较慢时仍允许立即提交当前集。顺利交付一份文件后马上恢复。
  const slower = lastWrite?.skipped && lastWrite.ms >= 850 && ms - lastWrite.ms >= 150 &&
    began < lastWrite.at && at >= lastWrite.at && at - lastWrite.at <= 1500;
  busyUntil = skipped && ms >= 950 && (slower || at < busyUntil) ? at + 3600 : 0;
  previousWrite = lastWrite;
  lastWrite = { at, ms, skipped };
}

function waitForSelection(signal: AbortSignal, gap: number) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, Math.max(280, Math.min(460, gap + 85)));
    signal.addEventListener('abort', finish, { once: true });
  });
}

async function writeEpisodeFile(
  key: string, target: EpisodeTarget, signal: AbortSignal | undefined, start: () => Promise<string>,
) {
  const recent = completedAfterLeave;
  const finished = recent.get(key);
  if (finished && finished.expires > Date.now()) return finished.uri;
  if (signal && !writing.has(key)) {
    const now = Date.now();
    const previous = lastFileIntent;
    lastFileIntent = target.kind === 'series' ? { at: now, seriesId: target.seriesId, epIndex: target.epIndex } : undefined;
    // 只有同一部剧的连续前进才合并。换剧、回看和跨集跳转立即提交。
    const gap = previous && target.kind === 'series' && previous.seriesId === target.seriesId &&
      previous.epIndex + 1 === target.epIndex ? now - previous.at : 0;
    if (now < busyUntil && gap > 0 && gap <= 450) {
      await waitForSelection(signal, gap);
      checkDramaAbort(signal);
    }
  }
  while (!writing.has(key) && writing.size >= MAX_NATIVE_WRITES) {
    await new Promise<void>((resolve) => {
      const wake = () => {
        waitingForWrite.delete(wake);
        signal?.removeEventListener('abort', wake);
        resolve();
      };
      waitingForWrite.add(wake);
      signal?.addEventListener('abort', wake, { once: true });
    });
    checkDramaAbort(signal);
  }
  try {
    const uri = await runDramaRequest(writing, key, undefined, async () => {
      const began = Date.now();
      const result = await start();
      if (recent === completedAfterLeave && result.startsWith('file:///')) {
        noteFileWrite(began, Boolean(signal?.aborted));
      }
      return result;
    });
    if (signal?.aborted && uri.startsWith('file:///')) {
      recent.set(key, { uri, expires: Date.now() + 8_000 });
      if (recent.size > MAX_NATIVE_WRITES) recent.delete(recent.keys().next().value!);
    }
    return uri;
  } finally {
    // 同一文件可能有多个等候者，唤醒后重新判断地址和可用位置。
    for (const wake of waitingForWrite) wake();
  }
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

  const locations = locationRequests;
  return runDramaRequest(inflightPlaybackMap, cacheKey, options, async () => {
    const { itemId, srcPath } = await readEpisodeLocation(parsed, cacheKey, options);
    checkDramaAbort(options?.signal);
    if (useCache && cacheKey && locations === locationRequests) preparedLocations.delete(cacheKey);
    let resolved: string;
    if (!options?.fetchImpl) {
      const native = tryLoadNativeFqapi();
      // 原生写文件不会随上一次滑动取消。划回同集时复用在途写入，地址改变则另取。
      resolved = native
        ? await writeEpisodeFile(`${itemId}:${srcPath}`, parsed, options?.signal,
          () => native.resolveMp4FileUri(itemId, srcPath))
        : `${getFqApiBase()}${srcPath}`;
    } else {
      resolved = `http://127.0.0.1:18921${srcPath}`;
    }
    checkDramaAbort(options?.signal);
    if (useCache && cacheKey && locations === locationRequests) {
      rememberResolvedPlayback(cacheKey, resolved);
      rememberResolvedPlayback(`item:${itemId}`, resolved);
    }
    return resolved;
  });
}

export function invalidateFanqiePlaybackUrl(placeholderUrl: string): void {
  const parsed = parseFanqiePlaceholder(placeholderUrl);
  const key = getFanqieCacheKey(parsed);
  if (key) {
    resolvedPlaybackCache.delete(key);
    preparedLocations.delete(key);
    // 重试需绕过短时缓存，分离仍未完成的旧写入持有的引用。
    resetWriteProgress();
  }
}

export function clearFanqieManjuCache(): void {
  feedCursorCache.clear();
  seriesEpisodesCache.clear();
  // 已经在读取的旧目录或地址可以完成，但清缓存后的点击必须从新目录取 ID。
  inflightSeriesEpisodes = new SharedRequestPool();
  locationRequests = new SharedRequestPool();
  resolvedPlaybackCache.clear();
  inflightPlaybackMap.clear();
  resetWriteProgress();
  preparedLocations.clear();
  engineWarmupPromise = null;
}
