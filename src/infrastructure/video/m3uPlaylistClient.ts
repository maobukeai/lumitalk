import {
  buildDevProxyUrl,
  classifyVideoCategory,
  cleanVideoText,
  fetchMacCmsCatalog,
  fetchVideoCatalogText,
  getWebDevProxyOrigin,
  parsePublicVideoHttpUrl,
  VIDEO_REQUEST_TIMEOUT_MS,
  type MacCmsCatalogPage,
  type MacCmsCatalogParams,
  type MacCmsCategory,
  type MacCmsVideo,
} from './macCmsClient';
import { getVerifiedIptvChannels } from './verifiedIptvChannels';
import { getVideoResolutionTier } from './videoResolution';

const M3U_PLAYLIST_PATH = /\.(?:m3u8?)$/i;
const MEDIA_SEGMENT_PATH = /\.(?:ts|m4s|aac|key|vtt|srt)$/i;
const PROGRESSIVE_PATH = /\.(?:mp4|m4v|webm|mov)$/i;
const RESOLUTION_TAG = /\b(4K|2160p|1440p|1080p|720p|576p|480p|360p|HD|SD)\b/i;
const M3U_PAGE_SIZE = 60;
const M3U_CACHE_TTL_MS = 5 * 60 * 1000;
const M3U_CACHE_MAX_ENTRIES = 20;
const MAX_PAGE = 100_000;

const GENERAL_M3U_GROUPS = new Set([
  'news', 'movies', 'movie', 'classic', 'documentary', 'animation', 'anime',
  'education', 'science', 'travel', 'music', 'sports', 'entertainment',
  'general', 'kids', 'family', 'comedy', 'culture', 'lifestyle', 'business',
  'cooking', 'weather', 'religious', 'shop', 'auto', 'outdoor', 'series',
  'legislative', 'public', 'relax', 'local', 'regional', 'national',
  '综合', '综合频道', '央视', '卫视', '新闻', '电影', '纪录片', '少儿',
  '科教', '体育', '音乐', '娱乐', '动漫', '戏曲', '其他频道',
]);

interface CachedPlaylist {
  text: string;
  expiresAt: number;
}

const playlistCache = new Map<string, CachedPlaylist>();

function parseM3uUrl(value: string): URL | null {
  const url = parsePublicVideoHttpUrl(value);
  if (url?.protocol !== 'https:' || !M3U_PLAYLIST_PATH.test(url.pathname)) return null;
  return url;
}

export function isM3uPlaylistUrl(url: string): boolean {
  return parseM3uUrl(url) !== null;
}

export function clearM3uPlaylistCache(): void {
  playlistCache.clear();
}

function splitExtInfHeaderAndTitle(line: string): { header: string; title: string } {
  const afterTag = line.slice('#EXTINF:'.length);
  let inQuotes = false;
  for (let i = 0; i < afterTag.length; i += 1) {
    const ch = afterTag[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      return {
        header: afterTag.slice(0, i),
        title: afterTag.slice(i + 1),
      };
    }
  }
  return { header: afterTag, title: '' };
}

function parseExtInfAttributes(header: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrPattern = /([a-zA-Z0-9_-]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = attrPattern.exec(header)) !== null) {
    const key = match[1]?.toLowerCase();
    const val = match[2] ?? '';
    if (key) attrs[key] = val;
  }
  return attrs;
}

function normalizeGroupLabel(rawGroup: string | undefined): string {
  const cleaned = cleanVideoText(rawGroup, 80);
  if (!cleaned) return '其他频道';
  const primary = cleaned.split(';').map((part) => part.trim()).find(Boolean) ?? '';
  if (!primary || /^undefined$/i.test(primary) || /^uncategorized$/i.test(primary)) {
    return '其他频道';
  }
  return primary;
}

function classifyM3uGroup(groupLabel: string, adultSource: boolean): MacCmsVideo['rating'] {
  const baseRating = classifyVideoCategory([groupLabel], adultSource);
  if (baseRating === 'adult' || baseRating === 'general') return baseRating;
  const parts = groupLabel
    .split(/[,，、/|;；]/u)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  if (parts.some((part) => GENERAL_M3U_GROUPS.has(part))) return 'general';
  return 'unknown';
}

export interface ParseM3uPlaylistOptions {
  page?: number;
  query?: string;
  categoryId?: string;
  adultSource?: boolean;
}

export function parseM3uPlaylist(
  text: string,
  sourceUrl: URL,
  options?: ParseM3uPlaylistOptions
): MacCmsCatalogPage {
  const normalized = text.replace(/^\uFEFF/, '');
  const hasHeader = /#EXTM3U\b/i.test(normalized);
  const hasEntries = /#EXTINF:/i.test(normalized);
  if (!hasHeader && !hasEntries) {
    throw new Error('影视源未返回有效的 M3U 播放列表。');
  }

  const adultSource = options?.adultSource ?? false;
  const lines = normalized.split(/\r?\n/);
  const allChannels: MacCmsVideo[] = [];
  const categories: MacCmsCategory[] = [];
  const seenCategories = new Set<string>();
  const seenStreamUrls = new Set<string>();
  const seenIds = new Set<string>();
  const originalTitles = new Map<string, string>();
  const originBase = new URL('/', sourceUrl);
  const verifiedChannels = getVerifiedIptvChannels(sourceUrl);

  let pendingMeta: {
    title: string;
    logoUrl: string | null;
    group: string;
    tvgId: string | null;
  } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^#EXTINF:/i.test(line)) {
      const { header, title: rawTitle } = splitExtInfHeaderAndTitle(line);
      const attrs = parseExtInfAttributes(header);
      const title = cleanVideoText(rawTitle, 180) ?? cleanVideoText(attrs['tvg-name'], 180) ?? '';
      const group = normalizeGroupLabel(attrs['group-title']);
      const logoUrl = parsePublicVideoHttpUrl(attrs['tvg-logo'], originBase)?.href ?? null;
      const tvgId = cleanVideoText(attrs['tvg-id'], 80);
      pendingMeta = { title, logoUrl, group, tvgId };
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    if (!pendingMeta) continue;
    const meta = pendingMeta;
    pendingMeta = null;

    if (!meta.title) continue;
    const streamUrl = parsePublicVideoHttpUrl(line, sourceUrl);
    if (!streamUrl || streamUrl.protocol !== 'https:') continue;
    if (MEDIA_SEGMENT_PATH.test(streamUrl.pathname)) continue;
    const measured = verifiedChannels?.find(([tvgId, href]) => tvgId === meta.tvgId && href === streamUrl.href);
    if (verifiedChannels && !measured) continue;
    if (seenStreamUrls.has(streamUrl.href)) continue;
    seenStreamUrls.add(streamUrl.href);

    const rating = classifyM3uGroup(meta.group, adultSource);
    const catKey = meta.group.toLowerCase();
    if (!seenCategories.has(catKey)) {
      seenCategories.add(catKey);
      categories.push({
        id: meta.group,
        label: meta.group,
        adult: rating === 'adult',
      });
    }

    const baseId = meta.tvgId ? `m3u-${meta.tvgId}` : `m3u-${allChannels.length + 1}`;
    let id = baseId;
    if (seenIds.has(id)) {
      id = `${baseId}-${allChannels.length + 1}`;
    }
    seenIds.add(id);

    const title = measured?.[5] ?? (measured
      ? meta.title
          .replace(/\s*\((?:\d{3,4}p|4K|HD|SD)\)$/i, '')
          .replace(/\s+(?:\d{3,4}p|4K|HD|SD)$/i, '')
          .trim() || meta.tvgId || '直播频道'
      : meta.title);
    if (measured?.[5]) {
      originalTitles.set(id, meta.title.replace(new RegExp(RESOLUTION_TAG.source, 'gi'), '').trim());
    }
    const verifiedLiveResolution = measured ? getVideoResolutionTier(measured[2], measured[3]) : null;
    const resolution = verifiedLiveResolution ?? RESOLUTION_TAG.exec(meta.title)?.[1];
    const codecLabel = verifiedLiveResolution === '4K' && measured?.[4] === 'hevc' ? ' · HEVC' : '';
    const remarks = resolution ? `直播 · ${resolution}${codecLabel}` : '直播';
    const contentType: 'hls' | 'progressive' = PROGRESSIVE_PATH.test(streamUrl.pathname)
      ? 'progressive'
      : 'hls';

    allChannels.push({
      id,
      title,
      category: meta.group,
      rating,
      posterUrl: meta.logoUrl,
      description: `${meta.group} · 公开直播频道`,
      updatedAt: null,
      remarks,
      year: null,
      actors: null,
      director: null,
      area: null,
      language: null,
      isLive: true,
      ...(verifiedLiveResolution ? { verifiedLiveResolution } : {}),
      lines: [
        {
          id: 'line-1',
          label: '直播线路',
          episodes: [
            {
              id: 'line-1-episode-1',
              title: '正在直播',
              url: streamUrl.href,
              contentType,
            },
          ],
        },
      ],
    });
  }

  const categoryFilter = options?.categoryId?.trim().toLowerCase() ?? '';
  const queryFilter = options?.query?.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().toLowerCase().slice(0, 100) ?? '';

  const filtered = allChannels.filter((channel) => {
    if (categoryFilter && (channel.category ?? '').toLowerCase() !== categoryFilter) {
      return false;
    }
    if (queryFilter) {
      const resolutionAlias = channel.verifiedLiveResolution === '4K' ? '2160p' : '';
      const originalTitle = originalTitles.get(channel.id) ?? '';
      const haystack = `${channel.title} ${originalTitle} ${channel.category ?? ''} ${channel.remarks ?? ''} ${resolutionAlias}`.toLowerCase();
      if (!haystack.includes(queryFilter)) return false;
    }
    return true;
  });

  const requestedPage = options?.page ?? 1;
  const page = Number.isSafeInteger(requestedPage) && requestedPage >= 1 && requestedPage <= MAX_PAGE
    ? requestedPage
    : 1;
  const total = filtered.length;
  const pageCount = Math.max(1, Math.ceil(total / M3U_PAGE_SIZE));
  const start = (page - 1) * M3U_PAGE_SIZE;
  const items = filtered.slice(start, start + M3U_PAGE_SIZE);
  const nextPage = page < pageCount && items.length > 0 ? page + 1 : null;

  return {
    items,
    page,
    pageCount,
    total,
    nextPage,
    categories,
  };
}

function getCachedPlaylist(urlKey: string): string | null {
  const entry = playlistCache.get(urlKey);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    playlistCache.delete(urlKey);
    return null;
  }
  return entry.text;
}

function setCachedPlaylist(urlKey: string, text: string): void {
  if (playlistCache.has(urlKey)) {
    playlistCache.delete(urlKey);
  }
  playlistCache.set(urlKey, {
    text,
    expiresAt: Date.now() + M3U_CACHE_TTL_MS,
  });
  while (playlistCache.size > M3U_CACHE_MAX_ENTRIES) {
    const oldestKey = playlistCache.keys().next().value;
    if (oldestKey === undefined) break;
    playlistCache.delete(oldestKey);
  }
}

function isAllowedM3uResponseUrl(responseUrl: string, sourceOrigin: string, proxyOrigin: string | null): boolean {
  if (!responseUrl) return true;
  if (proxyOrigin) {
    try {
      if (new URL(responseUrl).origin === proxyOrigin) return true;
    } catch {
      return false;
    }
  }
  return parsePublicVideoHttpUrl(responseUrl)?.origin === sourceOrigin;
}

export async function fetchM3uCatalog(params: MacCmsCatalogParams): Promise<MacCmsCatalogPage> {
  const source = parseM3uUrl(params.catalogUrl);
  if (!source) throw new Error('请输入免登录的 HTTPS M3U 播放列表地址。');

  const page = params.page ?? 1;
  if (!Number.isSafeInteger(page) || page < 1 || page > MAX_PAGE) {
    throw new Error('影视目录页码超出范围。');
  }

  const cachedText = getCachedPlaylist(source.href);
  if (cachedText !== null) {
    return parseM3uPlaylist(cachedText, source, {
      page,
      query: params.query,
      categoryId: params.categoryId,
      adultSource: params.adultSource,
    });
  }

  const proxyOrigin = params.fetchImpl ? null : getWebDevProxyOrigin();
  const fetchTarget = proxyOrigin ? buildDevProxyUrl(proxyOrigin, source.href) : source.href;

  const controller = new AbortController();
  const cancelled = new Error('已取消直播目录请求。');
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
  const timeout = setTimeout(() => interrupt(new Error('直播目录请求超时，请稍后重试。')), VIDEO_REQUEST_TIMEOUT_MS);

  const load = async () => {
    const text = await fetchVideoCatalogText({
      url: fetchTarget,
      fetchFn: params.fetchImpl ?? globalThis.fetch.bind(globalThis),
      signal: controller.signal,
      cancelledError: cancelled,
      accept: 'application/vnd.apple.mpegurl, audio/mpegurl, text/plain, */*',
      proxyOrigin,
      sourceLabel: '直播源',
      isAllowedResponseUrl: (url) => isAllowedM3uResponseUrl(url, source.origin, proxyOrigin),
    });
    const parsed = parseM3uPlaylist(text, source, {
      page,
      query: params.query,
      categoryId: params.categoryId,
      adultSource: params.adultSource,
    });
    setCachedPlaylist(source.href, text);
    return parsed;
  };

  try {
    return await Promise.race([load(), interruption]);
  } finally {
    clearTimeout(timeout);
    params.signal?.removeEventListener('abort', abort);
  }
}

export async function fetchVideoSourceCatalog(params: MacCmsCatalogParams): Promise<MacCmsCatalogPage> {
  if (isM3uPlaylistUrl(params.catalogUrl)) {
    return fetchM3uCatalog(params);
  }
  return fetchMacCmsCatalog(params);
}
