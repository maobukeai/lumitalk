import {
  getCuratedPresetsByMediaKind,
  getSourceCatalogKey,
  type CuratedSourcePreset,
} from '../content/curatedBookSources';
import type { BookSourceConfig } from '../domain/types';
import { getNativePrefsStorage } from '../infrastructure/storage/nativePrefsStorage';
import { resolveMainlandComicDevUrl } from '../infrastructure/bookSource/mainlandComicWebTransport';
import { isFanqieOfficialManjuCatalogUrl } from '../infrastructure/video/fanqieDramaSource';
import {
  buildDevProxyUrl,
  getWebDevProxyOrigin,
} from '../infrastructure/video/macCmsClient';
import { buildLocalProxyUrl } from '../platform/desktopRuntime';

export type SmartRecommendChannel = 'video' | 'drama' | 'comic';
export type SourceProbeStatus = 'probing' | 'online' | 'timeout' | 'offline';
export type SourceSpeedTone = 'probing' | 'fast' | 'good' | 'slow' | 'offline';

export interface SourceProbeResult {
  presetId: string;
  status: Exclude<SourceProbeStatus, 'probing'>;
  latencyMs: number | null;
  checkedAt: number;
  httpStatus?: number;
}

export interface SmartRecommendedPreset {
  preset: CuratedSourcePreset;
  probe: SourceProbeResult | null;
  probing: boolean;
  isFastest: boolean;
}

export interface SourceProbePillDisplay {
  label: string;
  tone: SourceSpeedTone;
}

export interface SmartRecommendChannelResult {
  channel: SmartRecommendChannel;
  items: readonly SmartRecommendedPreset[];
  probing: boolean;
  probedCount: number;
  totalCandidates: number;
  onlineCount: number;
  checkedAt: number | null;
}

export const SMART_VIDEO_CANDIDATE_IDS = [
  '360zy-vod',
  'diyizy-vod',
  'bfzy-vod',
  'changzhang-vod',
  'hhzy-vod',
  'huya-vod',
  'jimohuaxue-cn-all',
  'best-fan-iptv',
  'iptv-cn-public',
  'vbskycn-iptv4',
] as const;

export const SMART_DRAMA_CANDIDATE_IDS = [
  'hongguo-official-drama',
  'fanqie-official-manju',
  '360zy-drama',
  'juliang-drama',
  'modu-drama',
  'uku-drama',
  'lzi-manju',
  'guangsu-manju',
] as const;

export const SMART_COMIC_CANDIDATE_IDS = [
  'zaimanhua-guoman',
  'bzmanga-guoman',
  'kanman-guoman',
  'guazimanhua-guoman',
  'manhuaku-zh-serials',
  'wmh1234-guoman',
] as const;

const CHANNEL_CANDIDATE_IDS: Record<SmartRecommendChannel, readonly string[]> = {
  video: SMART_VIDEO_CANDIDATE_IDS,
  drama: SMART_DRAMA_CANDIDATE_IDS,
  comic: SMART_COMIC_CANDIDATE_IDS,
};

const DEFAULT_FALLBACK_IDS: Record<SmartRecommendChannel, readonly string[]> = {
  video: ['360zy-vod', 'diyizy-vod', 'jimohuaxue-cn-all'],
  drama: ['hongguo-official-drama', '360zy-drama', 'fanqie-official-manju'],
  comic: ['zaimanhua-guoman', 'bzmanga-guoman', 'kanman-guoman'],
};

const PROBE_CACHE_TTL_MS = 5 * 60 * 1000;
const PERSISTED_PROBE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PROBE_STORAGE_KEY = 'lumitalk.sourceSpeedProbes.v1';
const PROBE_STORAGE_MAX_ENTRIES = 320;
const PROBE_TIMEOUT_MS = 4800;
const PROBE_MAX_SAMPLE_CHARS = 4096;

const probeResultCache = new Map<string, SourceProbeResult>();
const persistedSpeedSortedChannels = new Set<ProbeableSourceChannel>();
let probeStorageHydrated = false;

function getProbePrefsStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      const storage = globalThis.localStorage;
      if (
        storage &&
        typeof storage.getItem === 'function' &&
        typeof storage.setItem === 'function'
      ) {
        return storage;
      }
    }
  } catch {
    // 隐私模式或受限宿主下回退原生 SQLite 或内存
  }
  return getNativePrefsStorage();
}

function hydrateProbeCacheOnce(): void {
  if (probeStorageHydrated) return;
  probeStorageHydrated = true;
  const storage = getProbePrefsStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(PROBE_STORAGE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const obj = parsed as Record<string, unknown>;

    if (obj.speedSortedChannels && typeof obj.speedSortedChannels === 'object') {
      const flags = obj.speedSortedChannels as Record<string, unknown>;
      for (const ch of ['book', 'comic', 'video', 'drama'] as const) {
        if (flags[ch] === true) persistedSpeedSortedChannels.add(ch);
      }
    }

    if (obj.probes && typeof obj.probes === 'object' && !Array.isArray(obj.probes)) {
      const map = obj.probes as Record<string, unknown>;
      for (const [key, entry] of Object.entries(map)) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const item = entry as Record<string, unknown>;
        const status = item.status;
        const checkedAt = typeof item.checkedAt === 'number' ? item.checkedAt : 0;
        if (
          (status !== 'online' && status !== 'timeout' && status !== 'offline') ||
          !Number.isFinite(checkedAt) ||
          checkedAt <= 0
        ) {
          continue;
        }
        const latencyMs =
          status === 'online' && typeof item.latencyMs === 'number' && Number.isFinite(item.latencyMs)
            ? Math.max(1, Math.round(item.latencyMs))
            : null;
        const httpStatus =
          typeof item.httpStatus === 'number' && Number.isFinite(item.httpStatus)
            ? item.httpStatus
            : undefined;
        if (!probeResultCache.has(key)) {
          probeResultCache.set(key, {
            presetId: typeof item.presetId === 'string' && item.presetId ? item.presetId : key,
            status,
            latencyMs,
            checkedAt,
            ...(httpStatus !== undefined ? { httpStatus } : {}),
          });
        }
      }
    }
  } catch {
    // 忽略损坏的本地测速缓存
  }
}

function persistProbeState(): void {
  const storage = getProbePrefsStorage();
  if (!storage) return;
  try {
    const entries = [...probeResultCache.entries()]
      .sort((a, b) => b[1].checkedAt - a[1].checkedAt)
      .slice(0, PROBE_STORAGE_MAX_ENTRIES);
    const probes: Record<string, SourceProbeResult> = {};
    for (const [key, value] of entries) {
      probes[key] = value;
    }
    const speedSortedChannels: Partial<Record<ProbeableSourceChannel, boolean>> = {};
    for (const ch of persistedSpeedSortedChannels) {
      speedSortedChannels[ch] = true;
    }
    storage.setItem(
      PROBE_STORAGE_KEY,
      JSON.stringify({ probes, speedSortedChannels })
    );
  } catch {
    // 忽略配额或受限存储写失败
  }
}

export function clearSourceProbeCacheForTest(): void {
  probeResultCache.clear();
  persistedSpeedSortedChannels.clear();
  probeStorageHydrated = false;
  try {
    getProbePrefsStorage()?.removeItem(PROBE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/** 仅重置内存态以在测试中模拟关闭重开/冷启动恢复持久化缓存。 */
export function resetSourceProbeMemoryForTest(): void {
  probeResultCache.clear();
  persistedSpeedSortedChannels.clear();
  probeStorageHydrated = false;
}

export function hasPersistedChannelSpeedSort(channel: ProbeableSourceChannel): boolean {
  hydrateProbeCacheOnce();
  return persistedSpeedSortedChannels.has(channel);
}

export function markChannelSpeedSorted(
  channel: ProbeableSourceChannel,
  enabled = true
): void {
  hydrateProbeCacheOnce();
  if (enabled) {
    persistedSpeedSortedChannels.add(channel);
  } else {
    persistedSpeedSortedChannels.delete(channel);
  }
  persistProbeState();
}

export function getCachedSourceProbe(
  presetId: string,
  now = Date.now()
): SourceProbeResult | null {
  hydrateProbeCacheOnce();
  const hit = probeResultCache.get(presetId);
  if (!hit) return null;
  if (now - hit.checkedAt > PROBE_CACHE_TTL_MS) {
    return null;
  }
  return hit;
}

export function getPersistedSourceProbe(
  presetId: string,
  now = Date.now()
): SourceProbeResult | null {
  hydrateProbeCacheOnce();
  const hit = probeResultCache.get(presetId);
  if (!hit) return null;
  if (now - hit.checkedAt > PERSISTED_PROBE_TTL_MS) {
    probeResultCache.delete(presetId);
    return null;
  }
  return hit;
}

export function setCachedSourceProbe(
  result: SourceProbeResult,
  options?: { persist?: boolean }
): void {
  hydrateProbeCacheOnce();
  probeResultCache.set(result.presetId, result);
  if (options?.persist !== false) {
    persistProbeState();
  }
}

/**
 * 获取某频道参与智能测速优选的非成人 ready 候选源列表（含稳定默认兜底顺序）。
 */
export function getSmartOnboardingCandidates(
  channel: SmartRecommendChannel
): CuratedSourcePreset[] {
  const available = getCuratedPresetsByMediaKind(channel).filter(
    (p) => p.adapterStatus === 'ready' && !p.adult
  );
  const byId = new Map(available.map((p) => [p.id, p]));
  const picked: CuratedSourcePreset[] = [];
  const seen = new Set<string>();

  for (const id of CHANNEL_CANDIDATE_IDS[channel]) {
    const found = byId.get(id);
    if (found && !seen.has(found.id)) {
      picked.push(found);
      seen.add(found.id);
    }
  }

  for (const preset of available) {
    if (picked.length >= 8) break;
    if (!seen.has(preset.id)) {
      picked.push(preset);
      seen.add(preset.id);
    }
  }

  return picked;
}

/**
 * 测速尚未完成前的零闪烁首屏默认推荐（3 个均衡代表源）。
 */
export function getInitialOnboardingSelection(
  channel: SmartRecommendChannel,
  candidates: readonly CuratedSourcePreset[],
  limit = 3
): CuratedSourcePreset[] {
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const initial: CuratedSourcePreset[] = [];
  const seen = new Set<string>();

  for (const id of DEFAULT_FALLBACK_IDS[channel]) {
    const found = byId.get(id);
    if (found && !seen.has(found.id)) {
      initial.push(found);
      seen.add(found.id);
    }
  }
  for (const c of candidates) {
    if (initial.length >= limit) break;
    if (!seen.has(c.id)) {
      initial.push(c);
      seen.add(c.id);
    }
  }
  return initial.slice(0, limit);
}

function isLiveTvPreset(preset: CuratedSourcePreset): boolean {
  return preset.videoProtocol === 'm3u_iptv' || preset.categoryId === 'video_live_tv';
}

function computeEffectiveLatencyScore(
  preset: CuratedSourcePreset,
  probe: SourceProbeResult
): number {
  const baseMs = probe.latencyMs ?? 9999;
  let adjustment = 0;
  if (preset.officialBadge) adjustment -= 80;
  if (preset.videoQuality === 'premium') adjustment -= 50;
  if (preset.tags.some((t) => /高峰偏慢|停更|偏慢/.test(t))) adjustment += 450;
  return Math.max(10, baseMs + adjustment);
}

/**
 * 纯函数智能排序与互补名额分配：
 * 1) 在线可用永远优先于超时/离线；
 * 2) 在线源按「实测耗时 + 质量加权」升序排列；
 * 3) 影视保留「2 个最快高清点播 + 1 个最快直播」，短剧兼顾「真人短剧 + AI 漫剧」，漫画取最快 3 源。
 */
export function rankSmartOnboardingRecommendations(
  channel: SmartRecommendChannel,
  candidates: readonly CuratedSourcePreset[],
  probesById: Readonly<Record<string, SourceProbeResult>>,
  options?: { limit?: number; probing?: boolean }
): SmartRecommendedPreset[] {
  const limit = options?.limit ?? 3;
  const probing = Boolean(options?.probing);
  if (candidates.length === 0) return [];

  const hasAnyProbe = candidates.some((c) => Boolean(probesById[c.id]));
  if (!hasAnyProbe) {
    return getInitialOnboardingSelection(channel, candidates, limit).map((preset) => ({
      preset,
      probe: null,
      probing,
      isFastest: false,
    }));
  }

  const orderIndex = new Map(candidates.map((c, idx) => [c.id, idx]));

  const sorted = [...candidates].sort((a, b) => {
    const pa = probesById[a.id];
    const pb = probesById[b.id];
    const rankOf = (p?: SourceProbeResult) =>
      p?.status === 'online' ? 0 : !p ? 1 : p.status === 'timeout' ? 2 : 3;

    const ra = rankOf(pa);
    const rb = rankOf(pb);
    if (ra !== rb) return ra - rb;

    if (pa?.status === 'online' && pb?.status === 'online') {
      const scoreDiff =
        computeEffectiveLatencyScore(a, pa) - computeEffectiveLatencyScore(b, pb);
      if (scoreDiff !== 0) return scoreDiff;
    }

    return (orderIndex.get(a.id) ?? 99) - (orderIndex.get(b.id) ?? 99);
  });

  const selected: CuratedSourcePreset[] = [];
  const used = new Set<string>();

  const pushUnique = (preset: CuratedSourcePreset | undefined) => {
    if (!preset || used.has(preset.id) || selected.length >= limit) return;
    selected.push(preset);
    used.add(preset.id);
  };

  if (channel === 'video' && limit >= 3) {
    const vodSorted = sorted.filter((p) => !isLiveTvPreset(p));
    const liveSorted = sorted.filter((p) => isLiveTvPreset(p));
    const fastestOnlineLive = liveSorted.find(
      (p) => probesById[p.id]?.status === 'online'
    );

    // 先拿 2 个最快的点播源 + 1 个最快的在线直播源（保持「点播 + 直播」互补结构）
    pushUnique(vodSorted[0]);
    pushUnique(vodSorted[1]);
    if (fastestOnlineLive) {
      pushUnique(fastestOnlineLive);
    } else if (!probing) {
      pushUnique(vodSorted[2]);
    } else {
      pushUnique(liveSorted[0]);
    }
  } else if (channel === 'drama' && limit >= 3) {
    const onlineHot = sorted.find(
      (p) => p.categoryId === 'drama_hot' && probesById[p.id]?.status === 'online'
    );
    const onlineAi = sorted.find(
      (p) => p.categoryId === 'drama_ai' && probesById[p.id]?.status === 'online'
    );
    // 首位永远给全局最快的在线源；若前两名缺一类则保证另一类最快的在线源进榜
    pushUnique(sorted[0]);
    if (onlineHot && !used.has(onlineHot.id)) pushUnique(onlineHot);
    if (onlineAi && !used.has(onlineAi.id)) pushUnique(onlineAi);
  }

  for (const preset of sorted) {
    if (selected.length >= limit) break;
    pushUnique(preset);
  }

  // 最终按「在线且快者优先」给非直播条目自然排在前面（影视直播放在末尾更符合点播优先阅读习惯）
  const orderedSelected =
    channel === 'video'
      ? [
          ...selected.filter((p) => !isLiveTvPreset(p)),
          ...selected.filter((p) => isLiveTvPreset(p)),
        ]
      : selected;

  let minNonLiveLatencyMs = Infinity;
  for (const preset of orderedSelected) {
    if (isLiveTvPreset(preset)) continue;
    const p = probesById[preset.id];
    if (p?.status === 'online' && typeof p.latencyMs === 'number') {
      minNonLiveLatencyMs = Math.min(minNonLiveLatencyMs, p.latencyMs);
    }
  }

  const firstOnlineNonLive = orderedSelected.find(
    (p) => !isLiveTvPreset(p) && probesById[p.id]?.status === 'online'
  );
  const firstRawMs = firstOnlineNonLive ? probesById[firstOnlineNonLive.id]?.latencyMs : null;
  const firstIsTrulyFastest = Boolean(
    firstOnlineNonLive &&
      typeof firstRawMs === 'number' &&
      firstRawMs <= minNonLiveLatencyMs
  );

  return orderedSelected.map((preset) => {
    const probe = probesById[preset.id] ?? null;
    return {
      preset,
      probe,
      probing: probing && !probe,
      isFastest: Boolean(firstIsTrulyFastest && firstOnlineNonLive?.id === preset.id),
    };
  });
}

/**
 * 格式化展示在单张源卡上的实测状态徽章。
 */
export function formatSourceProbePill(
  probe: SourceProbeResult | null,
  probing: boolean
): SourceProbePillDisplay | null {
  if (!probe) {
    return probing ? { label: '测速中…', tone: 'probing' } : null;
  }
  if (probe.status === 'timeout') {
    return { label: '连接超时', tone: 'offline' };
  }
  if (probe.status === 'offline') {
    return { label: '暂不可用', tone: 'offline' };
  }
  const ms = Math.max(1, Math.round(probe.latencyMs ?? 0));
  if (ms < 600) {
    return { label: `极速 ${ms}ms`, tone: 'fast' };
  }
  if (ms < 1500) {
    return { label: `畅通 ${ms}ms`, tone: 'good' };
  }
  return { label: `可用 ${(Math.round(ms / 100) / 10).toFixed(1)}s`, tone: 'slow' };
}

/**
 * 为指定预设源构造轻量低流量探测 URL（MacCMS 仅拉 ~2KB 的 ac=list&pg=1）。
 */
export function buildLightweightProbeRequest(
  preset: CuratedSourcePreset,
  options?: { proxyOrigin?: string | null; disableAutoProxy?: boolean }
): { url: string; headers: Record<string, string>; kind: 'mac_cms' | 'iptv' | 'hongguo' | 'comic' } {
  const rawUrl = preset.catalogUrl.trim();
  const proxyOrigin =
    options?.disableAutoProxy
      ? null
      : options?.proxyOrigin !== undefined
        ? options.proxyOrigin
        : getWebDevProxyOrigin();

  if (preset.mediaKind === 'comic') {
    const resolved = options?.disableAutoProxy
      ? rawUrl
      : resolveMainlandComicDevUrl(rawUrl, { method: 'GET' }) ??
        buildLocalProxyUrl(rawUrl) ??
        rawUrl;
    return {
      url: resolved,
      headers: { Accept: 'application/json, text/html;q=0.9, */*;q=0.5' },
      kind: 'comic',
    };
  }

  if (isLiveTvPreset(preset)) {
    const url = proxyOrigin ? buildDevProxyUrl(proxyOrigin, rawUrl) : rawUrl;
    return {
      url,
      headers: { Accept: 'application/vnd.apple.mpegurl, text/plain, */*', Range: 'bytes=0-2047' },
      kind: 'iptv',
    };
  }

  if (isFanqieOfficialManjuCatalogUrl(rawUrl)) {
    const url = proxyOrigin ? buildDevProxyUrl(proxyOrigin, rawUrl) : rawUrl;
    return {
      url,
      headers: { Accept: 'text/html, application/xhtml+xml, */*;q=0.8' },
      kind: 'hongguo',
    };
  }

  // MacCMS 点播/短剧：仅请求超轻量的分类清单接口 ac=list&pg=1（约 1~3KB，不拉视频详情）
  let lightUrl = rawUrl;
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.set('ac', 'list');
    parsed.searchParams.set('pg', '1');
    lightUrl = parsed.href;
  } catch {
    // 保留原地址
  }

  const url = proxyOrigin ? buildDevProxyUrl(proxyOrigin, lightUrl) : lightUrl;
  return {
    url,
    headers: { Accept: 'application/json, text/plain, */*' },
    kind: 'mac_cms',
  };
}

function isValidProbePayload(
  kind: 'mac_cms' | 'iptv' | 'hongguo' | 'comic',
  sample: string
): boolean {
  const trimmed = sample.trim();
  if (!trimmed) return false;
  // 排除常见拦截/挑战页
  if (/Just a moment|cf-browser-verification|Attention Required! \| Cloudflare/i.test(trimmed)) {
    return false;
  }

  if (kind === 'mac_cms') {
    return /"code"\s*:\s*(?:1|"1")|"list"\s*:|"class"\s*:/i.test(trimmed);
  }
  if (kind === 'iptv') {
    return /#EXTM3U|#EXTINF/i.test(trimmed);
  }
  if (kind === 'hongguo') {
    return /__NEXT_DATA__|hongguo|category|<!doctype html|<html/i.test(trimmed);
  }
  // comic: JSON 接口或 HTML 目录页均可
  return trimmed.length >= 40 && !/^error\b/i.test(trimmed);
}

async function readProbeSample(response: Response, maxChars = PROBE_MAX_SAMPLE_CHARS): Promise<string> {
  const body = response.body;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let out = '';
    try {
      while (out.length < maxChars) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          out += decoder.decode(value, { stream: true });
        }
      }
    } finally {
      try {
        await reader.cancel();
      } catch {
        // 忽略提前取消流异常
      }
    }
    return out.slice(0, maxChars);
  }
  const text = await response.text();
  return text.slice(0, maxChars);
}

export async function probeSingleOnboardingPreset(
  preset: CuratedSourcePreset,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
    now?: () => number;
    forceRefresh?: boolean;
  }
): Promise<SourceProbeResult> {
  const nowFn = options?.now ?? (() => Date.now());
  if (!options?.forceRefresh) {
    const cached = getCachedSourceProbe(preset.id, nowFn());
    if (cached) return cached;
  }

  const fetchFn = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options?.timeoutMs ?? PROBE_TIMEOUT_MS;
  const req = buildLightweightProbeRequest(preset, {
    disableAutoProxy: Boolean(options?.fetchImpl),
  });

  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => controller.abort();
  if (options?.signal) {
    if (options.signal.aborted) {
      return {
        presetId: preset.id,
        status: 'timeout',
        latencyMs: null,
        checkedAt: nowFn(),
      };
    }
    options.signal.addEventListener('abort', onParentAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const startedAt = nowFn();
  try {
    const response = await fetchFn(req.url, {
      method: 'GET',
      headers: req.headers,
      credentials: 'omit',
      signal: controller.signal,
    });

    if (!response.ok) {
      const res: SourceProbeResult = {
        presetId: preset.id,
        status: 'offline',
        latencyMs: null,
        checkedAt: nowFn(),
        httpStatus: response.status,
      };
      setCachedSourceProbe(res);
      return res;
    }

    const sample = await readProbeSample(response);
    const latencyMs = Math.max(1, Math.round(nowFn() - startedAt));
    const valid = isValidProbePayload(req.kind, sample);
    const res: SourceProbeResult = {
      presetId: preset.id,
      status: valid ? 'online' : 'offline',
      latencyMs: valid ? latencyMs : null,
      checkedAt: nowFn(),
      httpStatus: response.status,
    };
    setCachedSourceProbe(res);
    return res;
  } catch {
    const res: SourceProbeResult = {
      presetId: preset.id,
      status: timedOut ? 'timeout' : 'offline',
      latencyMs: null,
      checkedAt: nowFn(),
    };
    if (!options?.signal?.aborted) {
      setCachedSourceProbe(res);
    }
    return res;
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener('abort', onParentAbort);
  }
}

async function runBoundedPool<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  let cursor = 0;

  const runWorker = async () => {
    while (cursor < items.length) {
      if (signal?.aborted) return;
      const item = items[cursor++]!;
      await worker(item);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
}

/**
 * 限流并发轻测频道候选池，支持每完成 1 个源即增量回调（避免撞上浏览器同域 6 连接上限导致排队误判超时）。
 */
export async function probeOnboardingChannelPresets(
  _channel: SmartRecommendChannel,
  candidates: readonly CuratedSourcePreset[],
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    concurrency?: number;
    forceRefresh?: boolean;
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
    now?: () => number;
    onUpdate?: (probesById: Record<string, SourceProbeResult>) => void;
  }
): Promise<Record<string, SourceProbeResult>> {
  const results: Record<string, SourceProbeResult> = {};
  if (candidates.length === 0) return results;

  await runBoundedPool(
    candidates,
    options?.concurrency ?? 4,
    async (preset) => {
      const result = await probeSingleOnboardingPreset(preset, {
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
        forceRefresh: options?.forceRefresh,
        fetchImpl: options?.fetchImpl,
        now: options?.now,
      });
      if (options?.signal?.aborted) return;
      results[preset.id] = result;
      options?.onUpdate?.({ ...results });
    },
    options?.signal
  );

  return results;
}

/**
 * 限流并发实测用户已添加的多源列表：
 * - 严格按并发槽位（Web 默认 4 路、原生 6 路）依次发包；
 * - 每个源只有真正拿到槽位开始请求时才启动超时倒计时，彻底杜绝几十个源挤爆同域 6 连接造成的「排队假超时」。
 */
export async function probeAddedSourcesInPool(
  sources: readonly BookSourceConfig[],
  channel: ProbeableSourceChannel,
  resolveMatchedPreset: (source: BookSourceConfig) => CuratedSourcePreset | undefined,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    concurrency?: number;
    forceRefresh?: boolean;
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
    now?: () => number;
    onItemResult?: (
      source: BookSourceConfig,
      result: SourceProbeResult,
      completedCount: number
    ) => void;
  }
): Promise<Record<string, SourceProbeResult>> {
  const results: Record<string, SourceProbeResult> = {};
  if (sources.length === 0) return results;
  let completedCount = 0;

  await runBoundedPool(
    sources,
    options?.concurrency ?? 4,
    async (src) => {
      const matchedPreset = resolveMatchedPreset(src);
      const result = await probeAddedSourceConfig(src, channel, matchedPreset, {
        signal: options?.signal,
        timeoutMs: options?.timeoutMs ?? 5000,
        forceRefresh: options?.forceRefresh,
        fetchImpl: options?.fetchImpl,
        now: options?.now,
      });
      if (options?.signal?.aborted) return;
      completedCount += 1;
      results[src.id] = result;
      options?.onItemResult?.(src, result, completedCount);
    },
    options?.signal
  );

  if (completedCount > 0) {
    markChannelSpeedSorted(channel, true);
  }

  return results;
}

export type ProbeableSourceChannel = 'book' | 'comic' | 'video' | 'drama';

function buildAddedSourceCacheKey(
  source: Pick<BookSourceConfig, 'catalogUrl' | 'mediaKind'>,
  matchedPreset?: CuratedSourcePreset
): string {
  return matchedPreset ? matchedPreset.id : `src:${getSourceCatalogKey(source)}`;
}

/**
 * 读取已添加源（内置预设或自定义源）在 5 分钟有效期内的鲜活测速缓存。
 */
export function getCachedAddedSourceProbe(
  source: Pick<BookSourceConfig, 'catalogUrl' | 'mediaKind'>,
  matchedPreset?: CuratedSourcePreset,
  now = Date.now()
): SourceProbeResult | null {
  return getCachedSourceProbe(buildAddedSourceCacheKey(source, matchedPreset), now);
}

/**
 * 读取已添加源在本地持久化有效期（7 天）内的最近一次测速结果，用于跨重开/切频道/重启稳定保持「速度快的在前面」。
 */
export function getPersistedAddedSourceProbe(
  source: Pick<BookSourceConfig, 'catalogUrl' | 'mediaKind'>,
  matchedPreset?: CuratedSourcePreset,
  now = Date.now()
): SourceProbeResult | null {
  return getPersistedSourceProbe(buildAddedSourceCacheKey(source, matchedPreset), now);
}

/**
 * 轻量实测任意已添加源的响应速度与可用性：
 * - 命中内置影音/漫画预设时，直接复用 probeSingleOnboardingPreset 与共享缓存；
 * - 书源或用户自定义源则向 catalogUrl 发起低流量限时 GET 探测（支持代理与超时中止）。
 */
export async function probeAddedSourceConfig(
  source: BookSourceConfig,
  channel: ProbeableSourceChannel,
  matchedPreset?: CuratedSourcePreset,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    forceRefresh?: boolean;
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
    now?: () => number;
  }
): Promise<SourceProbeResult> {
  if (matchedPreset && channel !== 'book') {
    return probeSingleOnboardingPreset(matchedPreset, options);
  }

  const cacheKey = buildAddedSourceCacheKey(source, matchedPreset);
  const nowFn = options?.now ?? (() => Date.now());
  if (!options?.forceRefresh) {
    const cached = getCachedSourceProbe(cacheKey, nowFn());
    if (cached) return cached;
  }

  const rawUrl = source.catalogUrl.trim();
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
    const res: SourceProbeResult = {
      presetId: cacheKey,
      status: 'offline',
      latencyMs: null,
      checkedAt: nowFn(),
    };
    setCachedSourceProbe(res);
    return res;
  }

  // 若是未匹配内置表但属于 MacCMS / 漫画 / 直播自定义源，沿用同一轻量协议构造
  const syntheticKind: 'mac_cms' | 'iptv' | 'hongguo' | 'comic' | 'generic' =
    channel === 'comic'
      ? 'comic'
      : channel === 'video' || channel === 'drama'
        ? /\.m3u8?(?:\?|$)/i.test(rawUrl) || /\biptv\b/i.test(rawUrl)
          ? 'iptv'
          : isFanqieOfficialManjuCatalogUrl(rawUrl)
            ? 'hongguo'
            : 'mac_cms'
        : 'generic';

  let targetUrl = rawUrl;
  const headers: Record<string, string> = {
    Accept: 'application/json, application/atom+xml, text/html;q=0.8, */*;q=0.5',
  };
  if (syntheticKind === 'mac_cms') {
    try {
      const parsed = new URL(rawUrl);
      parsed.searchParams.set('ac', 'list');
      parsed.searchParams.set('pg', '1');
      targetUrl = parsed.href;
    } catch {
      // 保留原地址
    }
  } else if (syntheticKind === 'iptv') {
    headers.Range = 'bytes=0-2047';
  }

  if (!options?.fetchImpl) {
    if (syntheticKind === 'comic') {
      targetUrl =
        resolveMainlandComicDevUrl(targetUrl, { method: 'GET' }) ??
        buildLocalProxyUrl(targetUrl) ??
        targetUrl;
    } else {
      const proxyOrigin = getWebDevProxyOrigin();
      targetUrl = proxyOrigin
        ? buildDevProxyUrl(proxyOrigin, targetUrl)
        : buildLocalProxyUrl(targetUrl) ?? targetUrl;
    }
  }

  const fetchFn = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options?.timeoutMs ?? PROBE_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => controller.abort();
  if (options?.signal) {
    if (options.signal.aborted) {
      return { presetId: cacheKey, status: 'timeout', latencyMs: null, checkedAt: nowFn() };
    }
    options.signal.addEventListener('abort', onParentAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const startedAt = nowFn();
  try {
    const response = await fetchFn(targetUrl, {
      method: 'GET',
      headers,
      credentials: 'omit',
      signal: controller.signal,
    });
    if (!response.ok) {
      const res: SourceProbeResult = {
        presetId: cacheKey,
        status: 'offline',
        latencyMs: null,
        checkedAt: nowFn(),
        httpStatus: response.status,
      };
      setCachedSourceProbe(res);
      return res;
    }
    const sample = await readProbeSample(response, 2048);
    const latencyMs = Math.max(1, Math.round(nowFn() - startedAt));
    const valid =
      syntheticKind === 'generic'
        ? sample.trim().length > 0 && !/Just a moment|cf-browser-verification/i.test(sample)
        : isValidProbePayload(syntheticKind, sample);
    const res: SourceProbeResult = {
      presetId: cacheKey,
      status: valid ? 'online' : 'offline',
      latencyMs: valid ? latencyMs : null,
      checkedAt: nowFn(),
      httpStatus: response.status,
    };
    setCachedSourceProbe(res);
    return res;
  } catch {
    const res: SourceProbeResult = {
      presetId: cacheKey,
      status: timedOut ? 'timeout' : 'offline',
      latencyMs: null,
      checkedAt: nowFn(),
    };
    if (!options?.signal?.aborted) setCachedSourceProbe(res);
    return res;
  } finally {
    clearTimeout(timer);
    options?.signal?.removeEventListener('abort', onParentAbort);
  }
}
