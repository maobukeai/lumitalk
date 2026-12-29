import { getNativePrefsStorage } from '../storage/nativePrefsStorage';
import { clearVideoCatalogSnapshots } from './videoCatalogCache';

export type VideoWatchRecord = {
  key: string;
  sourceId: string;
  videoId: string;
  title: string;
  posterUrl: string | null;
  lineId: string;
  episodeId: string;
  episodeTitle: string;
  episodeIndex: number;
  positionSec: number;
  durationSec: number;
  updatedAt: number;
  rating: 'adult' | 'general' | 'unknown';
  skipIntroSec?: number;
  skipOutroSec?: number;
  playbackRate?: number;
  watchedEpisodeIds?: string[];
};

export interface VideoSeriesPrefs {
  skipIntroSec?: number;
  skipOutroSec?: number;
  playbackRate?: number;
}

const STORAGE_KEY = 'lumitalk.video.watchHistory.v1';
const MAX_WATCH_RECORDS = 80;
const MAX_WATCHED_EPISODE_IDS = 500;

const memoryStore = new Map<string, VideoWatchRecord>();
// 同一次进度更新会触发写入、读取和视图同步。原文未变化时复用已校验的结果。
let lastStored: string | undefined;

function makeWatchKey(sourceId: string, videoId: string): string {
  return `${sourceId.trim()}::${videoId.trim()}`;
}

function getWatchStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    const storage = globalThis.localStorage;
    if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
      return storage;
    }
  } catch {
    // Access to browser storage can throw in private or restricted contexts.
  }
  return getNativePrefsStorage();
}

function sanitizeNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function sanitizeOptionalSeconds(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.min(Math.round(value), 3600);
}

function sanitizeOptionalPlaybackRate(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0.25 || value > 4) {
    return undefined;
  }
  return Math.round(value * 100) / 100;
}

function sanitizeWatchedEpisodeIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    deduped.push(trimmed);
    if (deduped.length >= MAX_WATCHED_EPISODE_IDS) break;
  }
  return deduped;
}

function mergeWatchedEpisodeIds(
  existing: readonly string[] | undefined,
  incoming: readonly string[] | undefined,
  currentEpisodeId: string
): string[] | undefined {
  const combined: string[] = [];
  const seen = new Set<string>();
  const push = (id: string | undefined) => {
    const trimmed = id?.trim() ?? '';
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    combined.push(trimmed);
  };
  if (existing) {
    for (const id of existing) push(id);
  }
  if (incoming) {
    for (const id of incoming) push(id);
  }
  push(currentEpisodeId);
  if (combined.length === 0) return undefined;
  return combined.slice(-MAX_WATCHED_EPISODE_IDS);
}

function sanitizeRating(value: unknown): VideoWatchRecord['rating'] {
  if (value === 'adult' || value === 'general' || value === 'unknown') return value;
  return 'unknown';
}

function cloneRecord(record: VideoWatchRecord): VideoWatchRecord {
  return {
    ...record,
    ...(record.watchedEpisodeIds ? { watchedEpisodeIds: [...record.watchedEpisodeIds] } : {}),
  };
}

function parseStoredRecord(raw: unknown): VideoWatchRecord | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const sourceId = typeof obj.sourceId === 'string' ? obj.sourceId.trim() : '';
  const videoId = typeof obj.videoId === 'string' ? obj.videoId.trim() : '';
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  if (!sourceId || !videoId || !title) return null;

  const key = makeWatchKey(sourceId, videoId);
  const episodeIndexRaw = sanitizeNumber(obj.episodeIndex, 0);
  const skipIntroSec = sanitizeOptionalSeconds(obj.skipIntroSec);
  const skipOutroSec = sanitizeOptionalSeconds(obj.skipOutroSec);
  const playbackRate = sanitizeOptionalPlaybackRate(obj.playbackRate);
  const watchedEpisodeIds = sanitizeWatchedEpisodeIds(obj.watchedEpisodeIds);

  return {
    key,
    sourceId,
    videoId,
    title,
    posterUrl: typeof obj.posterUrl === 'string' && obj.posterUrl.trim() ? obj.posterUrl.trim() : null,
    lineId: typeof obj.lineId === 'string' ? obj.lineId.trim() : '',
    episodeId: typeof obj.episodeId === 'string' ? obj.episodeId.trim() : '',
    episodeTitle: typeof obj.episodeTitle === 'string' ? obj.episodeTitle.trim() : '',
    episodeIndex: Math.floor(episodeIndexRaw),
    positionSec: sanitizeNumber(obj.positionSec, 0),
    durationSec: sanitizeNumber(obj.durationSec, 0),
    updatedAt: sanitizeNumber(obj.updatedAt, 0),
    rating: sanitizeRating(obj.rating),
    ...(skipIntroSec !== undefined ? { skipIntroSec } : {}),
    ...(skipOutroSec !== undefined ? { skipOutroSec } : {}),
    ...(playbackRate !== undefined ? { playbackRate } : {}),
    ...(watchedEpisodeIds !== undefined ? { watchedEpisodeIds } : {}),
  };
}

function sortAndTrim(records: VideoWatchRecord[]): VideoWatchRecord[] {
  const deduped = new Map<string, VideoWatchRecord>();
  for (const record of records) {
    const existing = deduped.get(record.key);
    if (!existing || record.updatedAt >= existing.updatedAt) {
      deduped.set(record.key, record);
    }
  }
  return Array.from(deduped.values())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_WATCH_RECORDS);
}

function readRecords(): VideoWatchRecord[] {
  const storage = getWatchStorage();
  if (storage) {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw && raw === lastStored) return Array.from(memoryStore.values());
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = sortAndTrim(
            parsed
              .map((entry) => parseStoredRecord(entry))
              .filter((entry): entry is VideoWatchRecord => entry !== null)
          );
          memoryStore.clear();
          for (const rec of valid) memoryStore.set(rec.key, rec);
          lastStored = raw;
          return valid;
        }
      } else {
        memoryStore.clear();
        lastStored = undefined;
        return [];
      }
    } catch {
      // Fall through to in-memory store if storage read or JSON parse fails.
    }
  }
  return sortAndTrim(Array.from(memoryStore.values()));
}

function persistRecords(records: VideoWatchRecord[]): void {
  const trimmed = sortAndTrim(records);
  memoryStore.clear();
  for (const rec of trimmed) {
    memoryStore.set(rec.key, rec);
  }
  const storage = getWatchStorage();
  if (storage) {
    try {
      const raw = JSON.stringify(trimmed);
      storage.setItem(STORAGE_KEY, raw);
      lastStored = raw;
    } catch {
      // Ignore storage quota or private-mode write errors; memoryStore remains consistent.
    }
  }
}

export function loadVideoWatchHistory(): VideoWatchRecord[] {
  return readRecords().map(cloneRecord);
}

export function getVideoWatchRecord(sourceId: string, videoId: string): VideoWatchRecord | null {
  const key = makeWatchKey(sourceId, videoId);
  const found = readRecords().find((record) => record.key === key);
  return found ? cloneRecord(found) : null;
}

export function saveVideoWatchRecord(
  input: Omit<VideoWatchRecord, 'key' | 'updatedAt'>
): VideoWatchRecord {
  const sourceId = input.sourceId.trim();
  const videoId = input.videoId.trim();
  const key = makeWatchKey(sourceId, videoId);
  const existing = readRecords();
  const prior = existing.find((item) => item.key === key);
  const maxExistingTs = existing.reduce((max, item) => Math.max(max, item.updatedAt), 0);
  const now = Date.now();
  const updatedAt = now > maxExistingTs ? now : maxExistingTs + 1;

  const episodeId = input.episodeId.trim();
  const skipIntroSec = input.skipIntroSec !== undefined
    ? sanitizeOptionalSeconds(input.skipIntroSec)
    : prior?.skipIntroSec;
  const skipOutroSec = input.skipOutroSec !== undefined
    ? sanitizeOptionalSeconds(input.skipOutroSec)
    : prior?.skipOutroSec;
  const playbackRate = input.playbackRate !== undefined
    ? sanitizeOptionalPlaybackRate(input.playbackRate)
    : prior?.playbackRate;
  const watchedEpisodeIds = mergeWatchedEpisodeIds(
    prior?.watchedEpisodeIds,
    input.watchedEpisodeIds,
    episodeId
  );

  const record: VideoWatchRecord = {
    key,
    sourceId,
    videoId,
    title: input.title.trim(),
    posterUrl: input.posterUrl && input.posterUrl.trim() ? input.posterUrl.trim() : null,
    lineId: input.lineId.trim(),
    episodeId,
    episodeTitle: input.episodeTitle.trim(),
    episodeIndex: Math.max(0, Math.floor(sanitizeNumber(input.episodeIndex, 0))),
    positionSec: sanitizeNumber(input.positionSec, 0),
    durationSec: sanitizeNumber(input.durationSec, 0),
    updatedAt,
    rating: sanitizeRating(input.rating),
    ...(skipIntroSec !== undefined ? { skipIntroSec } : {}),
    ...(skipOutroSec !== undefined ? { skipOutroSec } : {}),
    ...(playbackRate !== undefined ? { playbackRate } : {}),
    ...(watchedEpisodeIds !== undefined ? { watchedEpisodeIds } : {}),
  };

  const next = [record, ...existing.filter((item) => item.key !== key)];
  persistRecords(next);
  return cloneRecord(record);
}

export interface VideoSeriesPrefsSeed {
  title: string;
  posterUrl?: string | null;
  lineId?: string;
  episodeId?: string;
  episodeTitle?: string;
  episodeIndex?: number;
  rating?: VideoWatchRecord['rating'];
}

export function updateVideoSeriesPrefs(
  sourceId: string,
  videoId: string,
  prefs: VideoSeriesPrefs,
  seed?: VideoSeriesPrefsSeed
): VideoWatchRecord | null {
  const cleanSourceId = sourceId.trim();
  const cleanVideoId = videoId.trim();
  const key = makeWatchKey(cleanSourceId, cleanVideoId);
  const existing = readRecords();
  const prior = existing.find((item) => item.key === key);
  if (!prior && !seed?.title?.trim()) return null;

  const maxExistingTs = existing.reduce((max, item) => Math.max(max, item.updatedAt), 0);
  const now = Date.now();
  const updatedAt = now > maxExistingTs ? now : maxExistingTs + 1;

  const skipIntroSec = prefs.skipIntroSec !== undefined
    ? sanitizeOptionalSeconds(prefs.skipIntroSec)
    : prior?.skipIntroSec;
  const skipOutroSec = prefs.skipOutroSec !== undefined
    ? sanitizeOptionalSeconds(prefs.skipOutroSec)
    : prior?.skipOutroSec;
  const playbackRate = prefs.playbackRate !== undefined
    ? sanitizeOptionalPlaybackRate(prefs.playbackRate)
    : prior?.playbackRate;

  const base: VideoWatchRecord = prior ?? {
    key,
    sourceId: cleanSourceId,
    videoId: cleanVideoId,
    title: seed!.title.trim(),
    posterUrl: seed?.posterUrl && seed.posterUrl.trim() ? seed.posterUrl.trim() : null,
    lineId: seed?.lineId?.trim() ?? '',
    episodeId: seed?.episodeId?.trim() ?? '',
    episodeTitle: seed?.episodeTitle?.trim() ?? '',
    episodeIndex: Math.max(0, Math.floor(sanitizeNumber(seed?.episodeIndex, 0))),
    positionSec: 0,
    durationSec: 0,
    updatedAt,
    rating: sanitizeRating(seed?.rating),
  };

  const updated: VideoWatchRecord = {
    ...base,
    updatedAt,
    ...(skipIntroSec !== undefined ? { skipIntroSec } : {}),
    ...(skipOutroSec !== undefined ? { skipOutroSec } : {}),
    ...(playbackRate !== undefined ? { playbackRate } : {}),
  };

  const next = [updated, ...existing.filter((item) => item.key !== key)];
  persistRecords(next);
  return cloneRecord(updated);
}

export function removeVideoWatchRecord(sourceId: string, videoId: string): void {
  const key = makeWatchKey(sourceId, videoId);
  const next = readRecords().filter((item) => item.key !== key);
  persistRecords(next);
}

export function clearVideoWatchHistory(options?: { verify?: boolean }): void {
  memoryStore.clear();
  lastStored = undefined;
  clearVideoCatalogSnapshots();
  const storage = getWatchStorage();
  if (storage) {
    try {
      storage.removeItem(STORAGE_KEY);
      if (options?.verify && storage.getItem(STORAGE_KEY) !== null) {
        throw new Error('观看历史仍在本机存储中。');
      }
    } catch (error) {
      if (options?.verify) throw error;
    }
  }
}
