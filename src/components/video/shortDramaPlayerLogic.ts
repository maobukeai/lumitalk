import { getNativePrefsStorage } from '../../infrastructure/storage/nativePrefsStorage';
import type { VideoItemLike, VideoWatchHintLike } from './VideoPosterCard';

export const DRAMA_PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.75] as const;

export type DramaSwipeAction =
  | { type: 'episode'; index: number }
  | { type: 'drama'; index: number }
  | { type: 'none' };

export type DramaWatchRecordLike = VideoWatchHintLike & {
  lineId?: string;
  episodeId?: string;
  skipIntroSec?: number;
  skipOutroSec?: number;
  playbackRate?: number;
  watchedEpisodeIds?: string[];
};

export interface DramaInitialPlayback {
  lineId: string;
  episodeId: string;
  episodeIndex: number;
  positionSec: number;
}

const DRAMA_FAVORITES_STORAGE_KEY = 'lumitalk.drama.favorites.v1';
const MAX_FAVORITE_ENTRIES = 300;

let favoritesMemory: string[] = [];

function getFavoritesStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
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
    // Browser storage may throw in private/restricted contexts.
  }
  return getNativePrefsStorage();
}

function sanitizeFavoriteKeys(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= MAX_FAVORITE_ENTRIES) break;
  }
  return out;
}

function makeFavoriteKey(sourceId: string, videoId: string): string {
  return `${sourceId.trim()}::${videoId.trim()}`;
}

export function loadDramaFavoriteKeys(): string[] {
  const storage = getFavoritesStorage();
  if (storage) {
    try {
      const raw = storage.getItem(DRAMA_FAVORITES_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        const clean = sanitizeFavoriteKeys(parsed);
        favoritesMemory = clean;
        return [...clean];
      }
      favoritesMemory = [];
      return [];
    } catch {
      // Fall back to in-memory copy on parse/storage read failure.
    }
  }
  return [...favoritesMemory];
}

export function isDramaFavorite(sourceId: string, videoId: string): boolean {
  if (!sourceId.trim() || !videoId.trim()) return false;
  const key = makeFavoriteKey(sourceId, videoId);
  return loadDramaFavoriteKeys().includes(key);
}

export function toggleDramaFavorite(sourceId: string, videoId: string): boolean {
  if (!sourceId.trim() || !videoId.trim()) return false;
  const key = makeFavoriteKey(sourceId, videoId);
  const current = loadDramaFavoriteKeys();
  const exists = current.includes(key);
  const next = exists
    ? current.filter((item) => item !== key)
    : [key, ...current].slice(0, MAX_FAVORITE_ENTRIES);
  favoritesMemory = next;
  const storage = getFavoritesStorage();
  if (storage) {
    try {
      storage.setItem(DRAMA_FAVORITES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Keep in-memory state consistent when storage write fails.
    }
  }
  return !exists;
}

export function resetDramaFavoritesForTest(): void {
  favoritesMemory = [];
  const storage = getFavoritesStorage();
  if (storage) {
    try {
      storage.removeItem(DRAMA_FAVORITES_STORAGE_KEY);
    } catch {
      // Ignore cleanup errors.
    }
  }
}

export function cycleDramaPlaybackRate(current: number): number {
  const idx = DRAMA_PLAYBACK_RATES.findIndex((rate) => Math.abs(rate - current) < 0.01);
  if (idx < 0) return DRAMA_PLAYBACK_RATES[1];
  return DRAMA_PLAYBACK_RATES[(idx + 1) % DRAMA_PLAYBACK_RATES.length] ?? 1;
}

export function formatDramaRateLabel(rate: number): string {
  return Number.isInteger(rate) ? `${rate.toFixed(1)}x` : `${rate}x`;
}

export function resolveDramaSwipeAction(params: {
  direction: 'next' | 'prev';
  activeEpisodeIndex: number;
  episodeCount: number;
  currentDramaIndex: number;
  catalogLength: number;
}): DramaSwipeAction {
  const { direction, activeEpisodeIndex, episodeCount, currentDramaIndex, catalogLength } = params;
  if (direction === 'next') {
    if (episodeCount > 1 && activeEpisodeIndex >= 0 && activeEpisodeIndex < episodeCount - 1) {
      return { type: 'episode', index: activeEpisodeIndex + 1 };
    }
    if (currentDramaIndex >= 0 && currentDramaIndex < catalogLength - 1) {
      return { type: 'drama', index: currentDramaIndex + 1 };
    }
    return { type: 'none' };
  }
  if (episodeCount > 1 && activeEpisodeIndex > 0) {
    return { type: 'episode', index: activeEpisodeIndex - 1 };
  }
  if (currentDramaIndex > 0 && catalogLength > 0) {
    return { type: 'drama', index: currentDramaIndex - 1 };
  }
  return { type: 'none' };
}

export function resolveDramaInitialPlayback(
  video: VideoItemLike,
  watchRecord?: DramaWatchRecordLike | null
): DramaInitialPlayback {
  const lines = video.lines.filter((line) => line.episodes.length > 0);
  const line = lines.find((entry) => entry.id === watchRecord?.lineId) ?? lines[0];
  if (!line || line.episodes.length === 0) {
    return { lineId: '', episodeId: '', episodeIndex: 0, positionSec: 0 };
  }
  const byIdIndex = line.episodes.findIndex((ep) => ep.id === watchRecord?.episodeId);
  const byTitleIndex =
    watchRecord?.episodeTitle && line.episodes[byIdIndex]?.title !== watchRecord.episodeTitle
      ? line.episodes.findIndex((ep) => ep.title === watchRecord.episodeTitle)
      : -1;
  const fallbackIndex =
    typeof watchRecord?.episodeIndex === 'number' &&
    watchRecord.episodeIndex >= 0 &&
    watchRecord.episodeIndex < line.episodes.length
      ? watchRecord.episodeIndex
      : 0;
  const episodeIndex = byTitleIndex >= 0 ? byTitleIndex : byIdIndex >= 0 ? byIdIndex : fallbackIndex;
  const episode = line.episodes[episodeIndex] ?? line.episodes[0]!;
  const canResume = Boolean(
    watchRecord &&
      !video.isLive &&
      watchRecord.positionSec > 3 &&
      (!watchRecord.episodeTitle || episode.title === watchRecord.episodeTitle) &&
      (watchRecord.durationSec <= 0 || watchRecord.positionSec < watchRecord.durationSec - 2)
  );
  return {
    lineId: line.id,
    episodeId: episode.id,
    episodeIndex,
    positionSec: canResume ? Math.floor(watchRecord!.positionSec) : 0,
  };
}

export function formatDramaEpisodeBadge(
  episodeTitle: string | undefined,
  episodeIndex: number,
  totalEpisodes: number
): string {
  const safeTotal = Math.max(0, totalEpisodes);
  const cleanTitle = (episodeTitle ?? '').trim();
  if (safeTotal <= 1) {
    if (/合全集|全集|完整/i.test(cleanTitle)) return '合全集';
    return cleanTitle && cleanTitle.length <= 10 ? cleanTitle : '全集';
  }
  const safeIndex = Math.max(0, Math.min(safeTotal - 1, episodeIndex));
  return `第 ${safeIndex + 1} / ${safeTotal} 集`;
}
