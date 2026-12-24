/**
 * 黄果短剧（huangguoai.com）专用适配器
 *
 * 特点：
 * - 公开 JSON API（非 MacCMS）：
 *   - 分类目录：`/api/videos/category/{ai-duanju|ai-manju}?page=N&size=20&sort=latest`
 *     （实测 2,302 部 AI 短剧 + 138 部 AI 漫剧 = 2,440 部，2026-12-23 实时更新；
 *      `ai-huanlian` / `ai-mogai` 站方已下线，不纳入）；
 *   - 关键词搜索：`/api/search?q={kw}&page=N&size=20`；
 *   - 剧集详情：`/api/videos/{id}`；
 *   - 动态播放：旧 `/play?ep=` 已返回空串，改用 `POST /api/videos/{id}/episodes/{ep}/playback`
 *     现取带 `auth_key` 签名的 `streams.main`（实测免登录返回完整剧集，ACAO=*，AES-128 HLS）。
 * - 封面图 `pic.hfdqcn.cn` 为 AES-CBC 加密原始二进制（密钥 `f5d965df75336270` / IV `97b60394abc2fbe1`），
 *   本地开发代理（`metro.config.js`）带 `&decrypt=huangguo` 自动解密为明文 JPEG/PNG/WebP/GIF。
 * - 所有作品强制标记 `rating: 'adult'`，仅置于「短剧 18+」分类并要求满 18 岁确认。
 */

import type { MacCmsCatalogPage, MacCmsCatalogParams, MacCmsCategory, MacCmsEpisode, MacCmsVideo } from './macCmsClient';
import { buildDevProxyUrl, cleanVideoText, getWebDevProxyOrigin } from './macCmsClient';

export const HUANGGUO_ORIGIN = 'https://huangguoai.com';
export const HUANGGUO_CATALOG_URL = `${HUANGGUO_ORIGIN}/api/videos/category/ai-duanju`;
export const HUANGGUO_PLAYBACK_PREFIX = `${HUANGGUO_ORIGIN}/__huangguo_playback__/`;
export const HUANGGUO_COVER_HOSTS = /(?:^|\.)(?:hfdqcn\.cn)$/i;

const HUANGGUO_CATEGORIES: readonly MacCmsCategory[] = [
  { id: 'ai-duanju', label: 'AI 成人短剧', adult: true },
  { id: 'ai-manju', label: 'AI 成人漫剧', adult: true },
];

const DEFAULT_PAGE_SIZE = 20;
const REQUEST_TIMEOUT_MS = 12_000;
const playbackUrlCache = new Map<string, { url: string; expiresAt: number }>();
const inflightPlaybackMap = new Map<string, Promise<string>>();
const PLAYBACK_CACHE_TTL_MS = 10 * 60 * 1000;

export function isHuangguoCatalogUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return (
      parsed.protocol === 'https:' &&
      parsed.origin === HUANGGUO_ORIGIN &&
      !parsed.username &&
      !parsed.password &&
      /^\/api\/videos\/category\/(?:ai-duanju|ai-manju)(?:\/catalog\.json)?\/?$/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function isHuangguoPlaybackPlaceholder(rawUrl: string): boolean {
  return rawUrl.startsWith(HUANGGUO_PLAYBACK_PREFIX);
}

export function buildHuangguoPlaybackPlaceholder(videoId: string, epNum: number): string {
  return `${HUANGGUO_PLAYBACK_PREFIX}${encodeURIComponent(videoId)}/${epNum}.m3u8`;
}

export function parseHuangguoPlaybackPlaceholder(rawUrl: string): { videoId: string; epNum: number } | null {
  if (!isHuangguoPlaybackPlaceholder(rawUrl)) return null;
  const tail = rawUrl.slice(HUANGGUO_PLAYBACK_PREFIX.length).replace(/\.m3u8$/i, '');
  const parts = tail.split('/');
  if (parts.length !== 2) return null;
  const videoId = decodeURIComponent(parts[0] ?? '').trim();
  const epNum = Number(parts[1]);
  if (!/^\d{1,12}$/.test(videoId) || !Number.isSafeInteger(epNum) || epNum <= 0) return null;
  return { videoId, epNum };
}

export function wrapHuangguoCoverUrl(rawCover: unknown): string | null {
  if (typeof rawCover !== 'string') return null;
  const trimmed = rawCover.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed, HUANGGUO_ORIGIN);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  const proxyOrigin = getWebDevProxyOrigin();
  if (proxyOrigin && HUANGGUO_COVER_HOSTS.test(parsed.hostname)) {
    return `${buildDevProxyUrl(proxyOrigin, parsed.href)}&decrypt=huangguo`;
  }
  return parsed.href;
}

async function fetchHuangguoJson(
  targetUrl: string,
  options: {
    method?: 'GET' | 'POST';
    body?: string;
    signal?: AbortSignal;
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  } = {}
): Promise<Record<string, unknown>> {
  const fetchFn = options.fetchImpl ?? fetch;
  const method = options.method ?? 'GET';
  const proxyOrigin = getWebDevProxyOrigin();
  const requestUrl = proxyOrigin ? buildDevProxyUrl(proxyOrigin, targetUrl) : targetUrl;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (proxyOrigin) {
      headers['X-Proxy-Referer'] = `${HUANGGUO_ORIGIN}/`;
    } else {
      headers.Referer = `${HUANGGUO_ORIGIN}/`;
    }
    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
    }
    const resp = await fetchFn(requestUrl, {
      method,
      headers,
      ...(method === 'POST' ? { body: options.body ?? '{}' } : {}),
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`黄果短剧接口请求失败（HTTP ${resp.status}）。`);
    }
    const json = (await resp.json()) as Record<string, unknown>;
    if (!json || typeof json !== 'object') {
      throw new Error('黄果短剧接口返回格式无效。');
    }
    return json;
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

function mapHuangguoItem(raw: unknown, fallbackCategory: string): MacCmsVideo | null {
  const item = asRecord(raw);
  if (!item) return null;
  const id = cleanVideoText(item.id, 40);
  const title = cleanVideoText(item.title, 200);
  if (!id || !/^\d{1,12}$/.test(id) || !title) return null;

  const episodeCount = Math.max(1, Math.min(500, Number(item.episode_count ?? item.total_episodes ?? 1) || 1));
  const episodes: MacCmsEpisode[] = [];
  for (let ep = 1; ep <= episodeCount; ep += 1) {
    episodes.push({
      id: `hg-${id}-ep-${ep}`,
      title: `第${ep}集`,
      url: buildHuangguoPlaybackPlaceholder(id, ep),
      contentType: 'hls',
    });
  }

  const tags = Array.isArray(item.tags)
    ? item.tags.map((t) => cleanVideoText(t, 32)).filter((t): t is string => Boolean(t))
    : [];
  const cateName = cleanVideoText(item.cate_name, 40) ?? fallbackCategory;
  const finished = item.is_finished === true;
  const remarks = finished ? `全 ${episodeCount} 集` : `更新至 ${episodeCount} 集`;
  const createdAt = cleanVideoText(item.updated_at ?? item.created_at, 40);
  const year = createdAt?.match(/^(\d{4})/)?.[1] ?? null;

  return {
    id,
    title,
    category: tags.length ? `${cateName} · ${tags.slice(0, 2).join('/')}` : cateName,
    rating: 'adult',
    posterUrl: wrapHuangguoCoverUrl(item.cover),
    description: cleanVideoText(item.description, 1200),
    updatedAt: createdAt,
    remarks,
    year,
    lines: [
      {
        id: 'huangguo-main',
        label: '黄果主线（动态签名）',
        episodes,
      },
    ],
  };
}

export async function fetchHuangguoCatalog(params: MacCmsCatalogParams): Promise<MacCmsCatalogPage> {
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const query = params.query?.trim() ?? '';
  const selectedCat =
    params.categoryId === 'ai-manju' || /\/ai-manju\/?$/i.test(params.catalogUrl)
      ? 'ai-manju'
      : 'ai-duanju';
  const catLabel = selectedCat === 'ai-manju' ? 'AI 成人漫剧' : 'AI 成人短剧';

  const targetUrl = query
    ? `${HUANGGUO_ORIGIN}/api/search?q=${encodeURIComponent(query)}&page=${page}&size=${DEFAULT_PAGE_SIZE}`
    : `${HUANGGUO_ORIGIN}/api/videos/category/${selectedCat}?page=${page}&size=${DEFAULT_PAGE_SIZE}&sort=latest`;

  const payload = await fetchHuangguoJson(targetUrl, {
    signal: params.signal,
    fetchImpl: params.fetchImpl,
  });
  const data = asRecord(payload.data);
  const rawItems = Array.isArray(data?.items) ? data!.items : [];
  const items = rawItems
    .map((entry) => mapHuangguoItem(entry, catLabel))
    .filter((entry): entry is MacCmsVideo => Boolean(entry));

  const pagination = asRecord(data?.pagination);
  const total = typeof pagination?.total === 'number' && Number.isFinite(pagination.total)
    ? pagination.total
    : null;
  const pageCount = typeof pagination?.pages === 'number' && Number.isFinite(pagination.pages) && pagination.pages >= 1
    ? pagination.pages
    : (items.length >= DEFAULT_PAGE_SIZE ? page + 1 : page);
  const nextPage = items.length > 0 && page < pageCount ? page + 1 : null;

  return {
    items,
    page,
    pageCount,
    total,
    nextPage,
    categories: [...HUANGGUO_CATEGORIES],
  };
}

export function peekResolvedHuangguoPlaybackUrl(placeholderUrl: string): string | null {
  const parsed = parseHuangguoPlaybackPlaceholder(placeholderUrl);
  if (!parsed) return null;
  const cacheKey = `${parsed.videoId}:${parsed.epNum}`;
  const cached = playbackUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  if (cached) playbackUrlCache.delete(cacheKey);
  return null;
}

export async function resolveHuangguoPlaybackUrl(
  placeholderUrl: string,
  options?: {
    signal?: AbortSignal;
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  }
): Promise<string> {
  const parsed = parseHuangguoPlaybackPlaceholder(placeholderUrl);
  if (!parsed) return placeholderUrl;

  const useCache = !options?.fetchImpl;
  const cacheKey = `${parsed.videoId}:${parsed.epNum}`;
  const cached = playbackUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }
  if (useCache) {
    const inflight = inflightPlaybackMap.get(cacheKey);
    if (inflight) return inflight;
  }

  const task = (async () => {
    const targetUrl = `${HUANGGUO_ORIGIN}/api/videos/${parsed.videoId}/episodes/${parsed.epNum}/playback`;
    const payload = await fetchHuangguoJson(targetUrl, {
      method: 'POST',
      body: '{}',
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    });
    const data = asRecord(payload.data);
    const streams = asRecord(data?.streams);
    const mainUrl = typeof streams?.main === 'string' && streams.main.trim().startsWith('https://')
      ? streams.main.trim()
      : '';
    if (!mainUrl) {
      throw new Error('黄果短剧未返回有效的播放地址，请稍后重试。');
    }
    playbackUrlCache.set(cacheKey, {
      url: mainUrl,
      expiresAt: Date.now() + PLAYBACK_CACHE_TTL_MS,
    });
    return mainUrl;
  })();

  if (useCache) {
    inflightPlaybackMap.set(cacheKey, task);
    void task.finally(() => {
      if (inflightPlaybackMap.get(cacheKey) === task) {
        inflightPlaybackMap.delete(cacheKey);
      }
    });
  }
  return task;
}

export function clearHuangguoPlaybackCache(): void {
  playbackUrlCache.clear();
  inflightPlaybackMap.clear();
}
