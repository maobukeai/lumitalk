import {
  buildDevProxyUrl,
  classifyVideoCategory,
  cleanVideoText,
  fetchMacCmsCatalog,
  isMacCmsCatalogUrl,
  fetchVideoCatalogText,
  getWebDevProxyOrigin,
  M3U_MAX_RESPONSE_BYTES,
  parsePublicVideoHttpUrl,
  VIDEO_REQUEST_TIMEOUT_MS,
  type MacCmsCatalogPage,
  type MacCmsCatalogParams,
  type MacCmsCategory,
  type MacCmsVideo,
} from './macCmsClient';
import {
  getVerifiedIptvChannels,
  IPTV_UNIFIED_CATALOG_URL,
  IPTV_UNIFIED_SECTIONS,
  isDynamicVerifiedIptvCatalog,
} from './verifiedIptvChannels';
import { yieldForInput } from '../yieldForInput';
import { SharedRequestPool } from './sharedRequestPool';
import { createCatalogPreview } from './catalogPreview';
import { getVideoResolutionTier } from './videoResolution';

const M3U_PLAYLIST_PATH = /\.(?:m3u8?)$/i;
const MEDIA_SEGMENT_PATH = /\.(?:ts|m4s|aac|key|vtt|srt)$/i;
const PROGRESSIVE_PATH = /\.(?:mp4|m4v|webm|mov)$/i;
const RESOLUTION_TAG = /\b(4K|2160p|1440p|1080p|720p|576p|480p|360p|HD|SD)\b/i;
const DYNAMIC_FOREIGN_REGION_TAG =
  /\((?:India|Pakistan|Romania|New Zealand|United States|United Kingdom|Turkiye|Turkey|France|Germany|Lebanon|Chile|Iraq|Czech Republic|Hungary|Indonesia|Thailand|Malaysia|Singapore|Vietnam|Philippines|Japan|Korea|Russia|Spain|Italy|Brazil|Mexico|Canada|Australia|Poland|Netherlands|Greece|Ukraine|Saudi Arabia|UAE|Qatar)\)/i;
const CCTV_STANDARD_CHANNEL =
  /^CCTV-?(\d{1,2})(?:\s*(?:综合|财经|综艺|中文国际|体育|电影|国防军事|电视剧|纪录|科教|戏曲|社会与法|新闻|少儿|音乐|农业农村|奥林匹克))?$/i;

function getDynamicChannelMergeKey(catKey: string, cleanedTitle: string): string {
  const cctv = CCTV_STANDARD_CHANNEL.exec(cleanedTitle);
  if (cctv) return `${catKey}::cctv-${cctv[1]}`;
  if (/^CCTV-?5\+/i.test(cleanedTitle)) return `${catKey}::cctv-5+`;
  if (/^CCTV-?4K\b/i.test(cleanedTitle)) return `${catKey}::cctv-4k`;
  const normalized = cleanedTitle
    .replace(/\s+/g, '')
    .replace(/(?:频道|台)$/u, '')
    .toLowerCase();
  return `${catKey}::${normalized || cleanedTitle.toLowerCase()}`;
}
const M3U_PAGE_SIZE = 60;
const M3U_CACHE_TTL_MS = 5 * 60 * 1000;
const M3U_CACHE_MAX_ENTRIES = 20;
const IPTV_SECTION_TIMEOUT_MS = 4_000;
const MAX_PAGE = 100_000;

export { IPTV_UNIFIED_CATALOG_URL, IPTV_UNIFIED_SECTIONS } from './verifiedIptvChannels';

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
  records: ParsedM3uRecords;
  expiresAt: number;
}

interface ParsedM3uRecords {
  items: MacCmsVideo[];
  categories: MacCmsCategory[];
  originalTitles: Map<string, string>;
}

const playlistCache = new Map<string, CachedPlaylist>();
const playlistRequests = new SharedRequestPool<ParsedM3uRecords>();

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

function* parseM3uPlaylistRecords(
  text: string,
  sourceUrl: URL,
  adultSource: boolean,
  allowYield: boolean,
): Generator<ParsedM3uRecords, ParsedM3uRecords> {
  const normalized = text.replace(/^\uFEFF/, '');
  const hasHeader = /#EXTM3U\b/i.test(normalized);
  const hasEntries = /#EXTINF:/i.test(normalized);
  if (!hasHeader && !hasEntries) {
    throw new Error('影视源未返回有效的 M3U 播放列表。');
  }

  const lines = normalized.split('\n');
  const allChannels: MacCmsVideo[] = [];
  const categories: MacCmsCategory[] = [];
  const seenCategories = new Set<string>();
  const seenStreamUrls = new Set<string>();
  const seenIds = new Set<string>();
  const originalTitles = new Map<string, string>();
  const mergedDynamicByKey = new Map<string, MacCmsVideo>();
  const originBase = new URL('/', sourceUrl);
  const verifiedChannels = getVerifiedIptvChannels(sourceUrl);
  const dynamicCatalog = isDynamicVerifiedIptvCatalog(sourceUrl);
  const verifiedByChannel = verifiedChannels && new Map(verifiedChannels.map((entry) => [`${entry[0]}\n${entry[1]}`, entry]));

  let pendingMeta: {
    title: string;
    logoUrl: string | null;
    group: string;
    tvgId: string | null;
  } | null = null;

  const parsed = { items: allChannels, categories, originalTitles };
  // 保留正在匹配的 EXTINF 元数据，让出主线程时即使切在频道名与地址之间也不会丢条目。
  let deadline = Date.now() + 8;
  let batchStart = 0;
  for (let i = 0; i < lines.length; i++) {
    if (allowYield && i > 0 && i % 128 === 0 && (i - batchStart >= 1536 || Date.now() >= deadline)) {
      yield parsed;
      batchStart = i;
      deadline = Date.now() + 8;
    }
    const line = lines[i]!.trim();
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
    const measured = verifiedByChannel?.get(`${meta.tvgId}\n${streamUrl.href}`);
    if (verifiedByChannel && !measured && !dynamicCatalog) continue;

    const cleanedTitle =
      meta.title
        .replace(/\s*\[(?:\d{3,4}p|4K|8K|HD|SD)\]/gi, '')
        .replace(/\s*\((?:\d{3,4}p|4K|HD|SD)\)$/i, '')
        .replace(/\s+(?:\d{3,4}p|4K|HD|SD)$/i, '')
        .trim() || meta.tvgId || '直播频道';

    if (dynamicCatalog && DYNAMIC_FOREIGN_REGION_TAG.test(cleanedTitle)) continue;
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

    const title = measured?.[5] ?? (measured || dynamicCatalog ? cleanedTitle : meta.title);
    const verifiedLiveResolution = measured ? getVideoResolutionTier(measured[2], measured[3]) : null;
    const resolution = verifiedLiveResolution ?? RESOLUTION_TAG.exec(meta.title)?.[1];
    const codecLabel = verifiedLiveResolution === '4K' && measured?.[4] === 'hevc' ? ' · HEVC' : '';
    const remarks = resolution ? `直播 · ${resolution}${codecLabel}` : '直播';
    const contentType: 'hls' | 'progressive' = PROGRESSIVE_PATH.test(streamUrl.pathname)
      ? 'progressive'
      : 'hls';

    const dynamicMergeKey = dynamicCatalog ? getDynamicChannelMergeKey(catKey, cleanedTitle) : null;
    if (dynamicMergeKey) {
      const existing = mergedDynamicByKey.get(dynamicMergeKey);
      if (existing) {
        if (!existing.posterUrl && meta.logoUrl) {
          existing.posterUrl = meta.logoUrl;
        }
        if (measured?.[5]) {
          existing.title = measured[5];
        } else if (
          cleanedTitle.length > existing.title.length &&
          cleanedTitle.toLowerCase().startsWith(existing.title.toLowerCase())
        ) {
          existing.title = cleanedTitle;
        }
        if (verifiedLiveResolution && !existing.verifiedLiveResolution) {
          existing.verifiedLiveResolution = verifiedLiveResolution;
          existing.remarks = remarks;
        }
        const prevRaw = originalTitles.get(existing.id) ?? '';
        const extraRaw = meta.title.replace(new RegExp(RESOLUTION_TAG.source, 'gi'), '').trim();
        if (extraRaw && !prevRaw.includes(extraRaw)) {
          originalTitles.set(existing.id, prevRaw ? `${prevRaw} ${extraRaw}` : extraRaw);
        }
        if (existing.lines.length < 8) {
          const lineIndex = existing.lines.length + 1;
          const lineId = `line-${lineIndex}`;
          existing.lines.push({
            id: lineId,
            label: resolution ? `线路 ${lineIndex} · ${resolution}` : `线路 ${lineIndex}`,
            episodes: [
              {
                id: `${lineId}-episode-1`,
                title: '正在直播',
                url: streamUrl.href,
                contentType,
              },
            ],
          });
        }
        continue;
      }
    }

    const baseId = meta.tvgId ? `m3u-${meta.tvgId}` : `m3u-${allChannels.length + 1}`;
    let id = baseId;
    if (seenIds.has(id)) {
      id = `${baseId}-${allChannels.length + 1}`;
    }
    seenIds.add(id);

    if (measured?.[5]) {
      originalTitles.set(id, meta.title.replace(new RegExp(RESOLUTION_TAG.source, 'gi'), '').trim());
    }

    const channelRecord: MacCmsVideo = {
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
          label: dynamicCatalog ? (resolution ? `线路 1 · ${resolution}` : '线路 1') : '直播线路',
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
    };
    if (dynamicMergeKey) {
      mergedDynamicByKey.set(dynamicMergeKey, channelRecord);
    }
    allChannels.push(channelRecord);
  }

  return parsed;
}

function filterAndPaginateM3uRecords(
  records: ParsedM3uRecords,
  options?: ParseM3uPlaylistOptions
): MacCmsCatalogPage {
  const categoryFilter = options?.categoryId?.trim().toLowerCase() ?? '';
  const queryFilter = options?.query?.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().toLowerCase().slice(0, 100) ?? '';

  const filtered = !categoryFilter && !queryFilter ? records.items : records.items.filter((channel) => {
    if (categoryFilter && (channel.category ?? '').toLowerCase() !== categoryFilter) {
      return false;
    }
    if (queryFilter) {
      const resolutionAlias = channel.verifiedLiveResolution === '4K' ? '2160p' : '';
      const originalTitle = records.originalTitles.get(channel.id) ?? '';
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
  // 仅复制当前页，调用方修改条目时不会污染已解析的缓存。
  const items = filtered.slice(start, start + M3U_PAGE_SIZE).map((item) => ({
    ...item,
    lines: item.lines.map((line) => ({ ...line, episodes: line.episodes.map((ep) => ({ ...ep })) })),
  }));
  const nextPage = page < pageCount && items.length > 0 ? page + 1 : null;

  return {
    items,
    page,
    pageCount,
    total,
    nextPage,
    categories: records.categories.map((category) => ({ ...category })),
  };
}

export function parseM3uPlaylist(
  text: string,
  sourceUrl: URL,
  options?: ParseM3uPlaylistOptions
): MacCmsCatalogPage {
  const parser = parseM3uPlaylistRecords(text, sourceUrl, options?.adultSource ?? false, false);
  return filterAndPaginateM3uRecords(parser.next().value, options);
}

function playlistKey(url: URL, adult?: boolean): string {
  return `${adult ? 'adult' : 'general'}:${url.href}`;
}

function getCachedPlaylist(urlKey: string): ParsedM3uRecords | null {
  const entry = playlistCache.get(urlKey);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    playlistCache.delete(urlKey);
    return null;
  }
  playlistCache.delete(urlKey);
  playlistCache.set(urlKey, entry);
  return entry.records;
}

function setCachedPlaylist(urlKey: string, records: ParsedM3uRecords): void {
  // 大型 IPTV 列表的对象比原始文本更占空间，按频道数和源数同时限制。
  const maxChannels = 25_000;
  if (records.items.length > maxChannels) return;
  if (playlistCache.has(urlKey)) {
    playlistCache.delete(urlKey);
  }
  playlistCache.set(urlKey, {
    records,
    expiresAt: Date.now() + M3U_CACHE_TTL_MS,
  });
  let channels = Array.from(playlistCache.values()).reduce((sum, entry) => sum + entry.records.items.length, 0);
  while (playlistCache.size > M3U_CACHE_MAX_ENTRIES || channels > maxChannels) {
    const oldestKey = playlistCache.keys().next().value;
    if (oldestKey === undefined) break;
    channels -= playlistCache.get(oldestKey)!.records.items.length;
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

export async function fetchM3uCatalog(
  params: MacCmsCatalogParams,
  onPreview?: (page: MacCmsCatalogPage) => void,
): Promise<MacCmsCatalogPage> {
  const source = parseM3uUrl(params.catalogUrl);
  if (!source) throw new Error('请输入免登录的 HTTPS M3U 播放列表地址。');

  const page = params.page ?? 1;
  if (!Number.isSafeInteger(page) || page < 1 || page > MAX_PAGE) {
    throw new Error('影视目录页码超出范围。');
  }

  const cancelled = new Error('已取消直播目录请求。');
  cancelled.name = 'AbortError';
  if (params.signal?.aborted) throw cancelled;

  const isUnifiedIptv = source.href === IPTV_UNIFIED_CATALOG_URL;
  if (!isUnifiedIptv) {
    const cached = getCachedPlaylist(playlistKey(source, params.adultSource));
    if (cached) {
      return filterAndPaginateM3uRecords(cached, {
        page,
        query: params.query,
        categoryId: params.categoryId,
        adultSource: params.adultSource,
      });
    }
  }

  const proxyOrigin = params.fetchImpl ? null : getWebDevProxyOrigin();
  const fetchFn = params.fetchImpl ?? globalThis.fetch.bind(globalThis);

  const controller = new AbortController();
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
  const timeout = setTimeout(() => interrupt(new Error('直播目录请求超时，请稍后重试。')), effectiveTimeoutMs);

  const loadSingle = async (target: URL, signal: AbortSignal): Promise<ParsedM3uRecords> => {
    if (signal.aborted) throw cancelled;
    const cacheKey = playlistKey(target, params.adultSource);
    const cached = getCachedPlaylist(cacheKey);
    if (cached) return cached;

    const read = async (sharedSignal: AbortSignal) => {
      const fetchTarget = proxyOrigin ? buildDevProxyUrl(proxyOrigin, target.href) : target.href;
      const text = await fetchVideoCatalogText({
        url: fetchTarget,
        fetchFn,
        signal: sharedSignal,
        cancelledError: cancelled,
        accept: 'application/vnd.apple.mpegurl, audio/mpegurl, text/plain, */*',
        proxyOrigin,
        sourceLabel: '直播源',
        isAllowedResponseUrl: (url) => isAllowedM3uResponseUrl(url, target.origin, proxyOrigin),
        maxBytes: M3U_MAX_RESPONSE_BYTES,
      });
      if (sharedSignal.aborted) throw cancelled;
      const parser = parseM3uPlaylistRecords(text, target, params.adultSource ?? false, true);
      let part = parser.next();
      let offered = false;
      while (!part.done) {
        if (!offered && !isUnifiedIptv && onPreview && !params.categoryId && !params.query &&
            page === 1 && part.value.items.length >= M3U_PAGE_SIZE && !controller.signal.aborted) {
          offered = true;
          onPreview({ ...filterAndPaginateM3uRecords(part.value, { page: 1 }), nextPage: null });
        }
        await yieldForInput();
        if (sharedSignal.aborted) throw cancelled;
        part = parser.next();
      }
      const records = part.value;
      setCachedPlaylist(cacheKey, records);
      return records;
    };
    // 分组筛选、翻页和搜索共享原始频道表，各自只复制需要显示的一页。
    return params.fetchImpl ? read(signal) : playlistRequests.run(cacheKey, signal, read);
  };

  const loadSection = async ([href, label]: readonly [string, string]) => {
    const section = new AbortController();
    let rejectSection!: (error: Error) => void;
    const interrupted = new Promise<never>((_resolve, reject) => { rejectSection = reject; });
    const interruptSection = (error: Error) => {
      rejectSection(error);
      section.abort();
    };
    const cancelSection = () => interruptSection(cancelled);
    controller.signal.addEventListener('abort', cancelSection, { once: true });
    const sectionTimeout = setTimeout(() => {
      interruptSection(new Error('直播分组请求超时，请稍后重试。'));
    }, IPTV_SECTION_TIMEOUT_MS);

    try {
      if (controller.signal.aborted) cancelSection();
      const records = await Promise.race([loadSingle(new URL(href), section.signal), interrupted]);
      return { label, records };
    } finally {
      clearTimeout(sectionTimeout);
      controller.signal.removeEventListener('abort', cancelSection);
    }
  };

  type Section = Awaited<ReturnType<typeof loadSection>>;
  const mergeSections = (sectionResults: Array<PromiseSettledResult<Section> | undefined>) => {
    const seenStreamUrls = new Set<string>();
    const seenIds = new Set<string>();
    const mergedItems: MacCmsVideo[] = [];
    const mergedCategories: MacCmsCategory[] = [];
    const mergedOriginalTitles = new Map<string, string>();
    const unavailableSections: string[] = [];
    let firstError: unknown = null;

    for (const [index, res] of sectionResults.entries()) {
      if (!res) continue;
      if (res.status === 'rejected') {
        const section = IPTV_UNIFIED_SECTIONS[index];
        if (section) unavailableSections.push(section[1]);
        if (!firstError) firstError = res.reason;
        continue;
      }
      const { label, records } = res.value;
      let addedInSection = 0;
      for (const item of records.items) {
        const streamUrl = item.lines[0]?.episodes[0]?.url;
        if (!streamUrl || seenStreamUrls.has(streamUrl)) continue;
        seenStreamUrls.add(streamUrl);
        let id = item.id;
        if (seenIds.has(id)) {
          id = `${item.id}-${mergedItems.length + 1}`;
        }
        seenIds.add(id);
        const origTitle = records.originalTitles.get(item.id);
        if (origTitle) mergedOriginalTitles.set(id, origTitle);
        mergedItems.push({
          ...item,
          id,
          category: label,
          description: `${label} · 公开直播频道`,
        });
        addedInSection += 1;
      }
      if (addedInSection > 0) {
        mergedCategories.push({ id: label, label, adult: false });
      }
    }

    if (mergedItems.length === 0 && firstError) {
      throw firstError instanceof Error ? firstError : new Error(String(firstError));
    }

    const unifiedRecords: ParsedM3uRecords = {
      items: mergedItems,
      categories: mergedCategories,
      originalTitles: mergedOriginalTitles,
    };
    const catalog = filterAndPaginateM3uRecords(unifiedRecords, {
      page,
      query: params.query,
      categoryId: params.categoryId,
      adultSource: params.adultSource,
    });
    // Recover from page 1. Missing groups may be inserted before the current page.
    return unavailableSections.length > 0
      ? { ...catalog, nextPage: null, unavailableSections }
      : catalog;
  };

  const preview = createCatalogPreview(controller.signal, page === 1 && !params.query ? onPreview : undefined);
  const load = async () => {
    if (!isUnifiedIptv) {
      const records = await loadSingle(source, controller.signal);
      return filterAndPaginateM3uRecords(records, {
        page, query: params.query, categoryId: params.categoryId, adultSource: params.adultSource,
      });
    }
    // 合并同时返回的分组。慢分组只影响完整目录，用户可先点击已返回的频道。
    const arrivals: Array<PromiseFulfilledResult<Section> | undefined> = [];
    const tasks = IPTV_UNIFIED_SECTIONS.map(async (section, index) => {
      const value = await loadSection(section);
      if (onPreview && page === 1 && !params.query && value.records.items.length && !controller.signal.aborted) {
        arrivals[index] = { status: 'fulfilled', value };
        preview.schedule(() => mergeSections(arrivals));
      }
      return value;
    });
    return mergeSections(await Promise.allSettled(tasks));
  };

  try {
    return await Promise.race([load(), interruption]);
  } finally {
    preview.close();
    clearTimeout(timeout);
    params.signal?.removeEventListener('abort', abort);
  }
}

import { fetchHuangguoCatalog, isHuangguoCatalogUrl } from './huangguoDramaSource';
import { fetchFanqieManjuCatalog, isFanqieOfficialManjuCatalogUrl } from './fanqieDramaSource';

const catalogRequests = new SharedRequestPool<MacCmsCatalogPage>();

export async function fetchVideoSourceCatalog(
  params: MacCmsCatalogParams, onPreview?: (page: MacCmsCatalogPage) => void,
): Promise<MacCmsCatalogPage> {
  if (onPreview && isM3uPlaylistUrl(params.catalogUrl)) return fetchM3uCatalog(params, onPreview);
  if (onPreview && params.categoryId && isMacCmsCatalogUrl(params.catalogUrl)) {
    return fetchMacCmsCatalog(params, onPreview);
  }
  if (params.fetchImpl) return requestCatalog(params);
  const key = JSON.stringify([
    params.catalogUrl, params.page ?? 1, params.categoryId, params.query, params.sortMode,
    Boolean(params.adultSource), Boolean(params.skipCategoryHydrate), params.timeoutMs,
  ]);
  return catalogRequests.run(key, params.signal, (signal) => requestCatalog({ ...params, signal }));
}

async function requestCatalog(params: MacCmsCatalogParams): Promise<MacCmsCatalogPage> {
  if (isFanqieOfficialManjuCatalogUrl(params.catalogUrl)) {
    return fetchFanqieManjuCatalog(params);
  }
  if (isHuangguoCatalogUrl(params.catalogUrl)) {
    return fetchHuangguoCatalog(params);
  }
  if (isM3uPlaylistUrl(params.catalogUrl)) {
    return fetchM3uCatalog(params);
  }
  return fetchMacCmsCatalog(params);
}
