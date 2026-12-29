import { getNativePrefsStorage } from '../storage/nativePrefsStorage';

const DRAMA_FAVORITES_STORAGE_KEY = 'lumitalk.drama.favorites.v1';
const MEDIA_FAVORITES_STORAGE_KEY = 'lumitalk.media.favorites.v1';
const MAX_FAVORITE_ENTRIES = 300;
const MAX_RICH_FAVORITES = 200;
const MAX_SNAPSHOT_LINES = 6;
const MAX_SNAPSHOT_EPISODES_PER_LINE = 150;
const MAX_SINGLE_SNAPSHOT_CHARS = 48_000;

export type MediaFavoriteKind = 'drama' | 'video';

export interface MediaFavoriteEpisodeSnapshot {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly contentType: 'hls' | 'progressive';
}

export interface MediaFavoriteLineSnapshot {
  readonly id: string;
  readonly label: string;
  readonly episodes: MediaFavoriteEpisodeSnapshot[];
}

export interface MediaFavoriteVideoSnapshot {
  readonly id: string;
  readonly title: string;
  readonly category: string | null;
  readonly rating: 'adult' | 'general' | 'unknown';
  readonly posterUrl: string | null;
  readonly description: string | null;
  readonly updatedAt: string | null;
  readonly remarks: string | null;
  readonly year: string | null;
  readonly actors?: string | null;
  readonly director?: string | null;
  readonly area?: string | null;
  readonly language?: string | null;
  readonly isLive?: boolean;
  readonly lines: MediaFavoriteLineSnapshot[];
}

export interface MediaFavoriteRecord {
  readonly key: string;
  readonly sourceId: string;
  readonly videoId: string;
  readonly kind: MediaFavoriteKind;
  readonly title: string;
  readonly posterUrl: string | null;
  readonly category: string | null;
  readonly remarks: string | null;
  readonly year: string | null;
  readonly description: string | null;
  readonly rating: 'adult' | 'general' | 'unknown';
  readonly sourceName: string | null;
  readonly isLive?: boolean;
  readonly actors?: string | null;
  readonly director?: string | null;
  readonly area?: string | null;
  readonly language?: string | null;
  readonly updatedAt: number;
  readonly videoSnapshot?: MediaFavoriteVideoSnapshot | null;
}

export interface MediaFavoriteVideoLike {
  readonly id: string;
  readonly title: string;
  readonly category: string | null;
  readonly rating: 'adult' | 'general' | 'unknown';
  readonly posterUrl: string | null;
  readonly description?: string | null;
  readonly updatedAt?: string | null;
  readonly remarks?: string | null;
  readonly year?: string | null;
  readonly actors?: string | null;
  readonly director?: string | null;
  readonly area?: string | null;
  readonly language?: string | null;
  readonly isLive?: boolean;
  readonly lines?: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly episodes: ReadonlyArray<{
      readonly id: string;
      readonly title: string;
      readonly url: string;
      readonly contentType: 'hls' | 'progressive';
    }>;
  }>;
}

export interface ToggleMediaFavoriteInput {
  readonly sourceId: string;
  readonly kind: MediaFavoriteKind;
  readonly video: MediaFavoriteVideoLike;
  readonly sourceName?: string | null;
}

let favoritesMemory: string[] = [];
let richFavoritesMemory = new Map<string, MediaFavoriteRecord>();
// 播放器每次开剧都会查收藏。原始内容未变时复用已校验的数据，跨窗口改动仍可即时识别。
let richFavoritesRaw: string | undefined;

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

function makeFavoriteKey(sourceId: string, videoId: string): string {
  return `${sourceId.trim()}::${videoId.trim()}`;
}

function sanitizeOptionalText(value: unknown, maxLen = 400): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function sanitizeRating(value: unknown): 'adult' | 'general' | 'unknown' {
  if (value === 'adult' || value === 'general' || value === 'unknown') return value;
  return 'unknown';
}

function sanitizeKind(value: unknown): MediaFavoriteKind {
  return value === 'video' ? 'video' : 'drama';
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

function sanitizeLines(rawLines: unknown): MediaFavoriteLineSnapshot[] {
  if (!Array.isArray(rawLines)) return [];
  const lines: MediaFavoriteLineSnapshot[] = [];
  for (const rawLine of rawLines) {
    if (lines.length >= MAX_SNAPSHOT_LINES) break;
    if (!rawLine || typeof rawLine !== 'object') continue;
    const lineObj = rawLine as Record<string, unknown>;
    const id = sanitizeOptionalText(lineObj.id, 120);
    const label = sanitizeOptionalText(lineObj.label, 80);
    if (!id || !label || !Array.isArray(lineObj.episodes)) continue;
    const episodes: MediaFavoriteEpisodeSnapshot[] = [];
    for (const rawEp of lineObj.episodes) {
      if (episodes.length >= MAX_SNAPSHOT_EPISODES_PER_LINE) break;
      if (!rawEp || typeof rawEp !== 'object') continue;
      const epObj = rawEp as Record<string, unknown>;
      const epId = sanitizeOptionalText(epObj.id, 160);
      const epTitle = sanitizeOptionalText(epObj.title, 120);
      const epUrl = sanitizeOptionalText(epObj.url, 2048);
      if (!epId || !epTitle || !epUrl) continue;
      episodes.push({
        id: epId,
        title: epTitle,
        url: epUrl,
        contentType: epObj.contentType === 'progressive' ? 'progressive' : 'hls',
      });
    }
    if (episodes.length > 0) {
      lines.push({ id, label, episodes });
    }
  }
  return lines;
}

function buildCompactSnapshot(video: MediaFavoriteVideoLike): MediaFavoriteVideoSnapshot | null {
  const id = sanitizeOptionalText(video.id, 160);
  const title = sanitizeOptionalText(video.title, 200);
  if (!id || !title) return null;
  const lines = sanitizeLines(video.lines);
  if (lines.length === 0) return null;
  const snapshot: MediaFavoriteVideoSnapshot = {
    id,
    title,
    category: sanitizeOptionalText(video.category, 80),
    rating: sanitizeRating(video.rating),
    posterUrl: sanitizeOptionalText(video.posterUrl, 2048),
    description: sanitizeOptionalText(video.description, 800),
    updatedAt: sanitizeOptionalText(video.updatedAt, 80),
    remarks: sanitizeOptionalText(video.remarks, 80),
    year: sanitizeOptionalText(video.year, 24),
    ...(video.actors ? { actors: sanitizeOptionalText(video.actors, 240) } : {}),
    ...(video.director ? { director: sanitizeOptionalText(video.director, 120) } : {}),
    ...(video.area ? { area: sanitizeOptionalText(video.area, 80) } : {}),
    ...(video.language ? { language: sanitizeOptionalText(video.language, 80) } : {}),
    ...(video.isLive ? { isLive: true } : {}),
    lines,
  };
  try {
    if (JSON.stringify(snapshot).length > MAX_SINGLE_SNAPSHOT_CHARS) {
      return null;
    }
  } catch {
    return null;
  }
  return snapshot;
}

function parseRichRecord(raw: unknown): MediaFavoriteRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const sourceId = sanitizeOptionalText(obj.sourceId, 160);
  const videoId = sanitizeOptionalText(obj.videoId, 160);
  const title = sanitizeOptionalText(obj.title, 200);
  if (!sourceId || !videoId || !title) return null;

  const key = makeFavoriteKey(sourceId, videoId);
  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt >= 0
      ? obj.updatedAt
      : 0;

  let videoSnapshot: MediaFavoriteVideoSnapshot | null = null;
  if (obj.videoSnapshot && typeof obj.videoSnapshot === 'object') {
    const snapObj = obj.videoSnapshot as Record<string, unknown>;
    const snapLines = sanitizeLines(snapObj.lines);
    if (snapLines.length > 0) {
      videoSnapshot = {
        id: sanitizeOptionalText(snapObj.id, 160) ?? videoId,
        title: sanitizeOptionalText(snapObj.title, 200) ?? title,
        category: sanitizeOptionalText(snapObj.category, 80),
        rating: sanitizeRating(snapObj.rating),
        posterUrl: sanitizeOptionalText(snapObj.posterUrl, 2048),
        description: sanitizeOptionalText(snapObj.description, 800),
        updatedAt: sanitizeOptionalText(snapObj.updatedAt, 80),
        remarks: sanitizeOptionalText(snapObj.remarks, 80),
        year: sanitizeOptionalText(snapObj.year, 24),
        ...(snapObj.actors ? { actors: sanitizeOptionalText(snapObj.actors, 240) } : {}),
        ...(snapObj.director ? { director: sanitizeOptionalText(snapObj.director, 120) } : {}),
        ...(snapObj.area ? { area: sanitizeOptionalText(snapObj.area, 80) } : {}),
        ...(snapObj.language ? { language: sanitizeOptionalText(snapObj.language, 80) } : {}),
        ...(snapObj.isLive === true ? { isLive: true } : {}),
        lines: snapLines,
      };
    }
  }

  return {
    key,
    sourceId,
    videoId,
    kind: sanitizeKind(obj.kind),
    title,
    posterUrl: sanitizeOptionalText(obj.posterUrl, 2048),
    category: sanitizeOptionalText(obj.category, 80),
    remarks: sanitizeOptionalText(obj.remarks, 80),
    year: sanitizeOptionalText(obj.year, 24),
    description: sanitizeOptionalText(obj.description, 800),
    rating: sanitizeRating(obj.rating),
    sourceName: sanitizeOptionalText(obj.sourceName, 120),
    ...(obj.isLive === true ? { isLive: true } : {}),
    ...(obj.actors ? { actors: sanitizeOptionalText(obj.actors, 240) } : {}),
    ...(obj.director ? { director: sanitizeOptionalText(obj.director, 120) } : {}),
    ...(obj.area ? { area: sanitizeOptionalText(obj.area, 80) } : {}),
    ...(obj.language ? { language: sanitizeOptionalText(obj.language, 80) } : {}),
    updatedAt,
    ...(videoSnapshot ? { videoSnapshot } : {}),
  };
}

function cloneRecord(record: MediaFavoriteRecord): MediaFavoriteRecord {
  return {
    ...record,
    ...(record.videoSnapshot
      ? {
          videoSnapshot: {
            ...record.videoSnapshot,
            lines: record.videoSnapshot.lines.map((line) => ({
              ...line,
              episodes: line.episodes.map((ep) => ({ ...ep })),
            })),
          },
        }
      : {}),
  };
}

function sortAndTrimRich(records: MediaFavoriteRecord[]): MediaFavoriteRecord[] {
  const deduped = new Map<string, MediaFavoriteRecord>();
  for (const rec of records) {
    const existing = deduped.get(rec.key);
    if (!existing || rec.updatedAt >= existing.updatedAt) {
      deduped.set(rec.key, rec);
    }
  }
  return Array.from(deduped.values())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_RICH_FAVORITES);
}

function readRichRecords(): MediaFavoriteRecord[] {
  const storage = getFavoritesStorage();
  if (storage) {
    try {
      const raw = storage.getItem(MEDIA_FAVORITES_STORAGE_KEY);
      if (raw && raw === richFavoritesRaw) return Array.from(richFavoritesMemory.values());
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const clean = sortAndTrimRich(
            parsed
              .map((entry) => parseRichRecord(entry))
              .filter((entry): entry is MediaFavoriteRecord => entry !== null)
          );
          richFavoritesMemory = new Map(clean.map((rec) => [rec.key, rec]));
          richFavoritesRaw = raw;
          return clean;
        }
      } else {
        richFavoritesMemory.clear();
        richFavoritesRaw = undefined;
        return [];
      }
    } catch {
      // Fall back to in-memory map on parse/storage failure.
    }
  }
  return sortAndTrimRich(Array.from(richFavoritesMemory.values()));
}

function persistRichRecords(records: MediaFavoriteRecord[]): void {
  const trimmed = sortAndTrimRich(records);
  richFavoritesRaw = undefined;
  richFavoritesMemory = new Map(trimmed.map((rec) => [rec.key, rec]));
  const storage = getFavoritesStorage();
  if (storage) {
    try {
      const raw = JSON.stringify(trimmed);
      storage.setItem(MEDIA_FAVORITES_STORAGE_KEY, raw);
      richFavoritesRaw = raw;
    } catch {
      // If quota exceeded due to large snapshots, retry persisting metadata-only entries.
      try {
        const compactOnly = trimmed.map(({ videoSnapshot: _drop, ...rest }) => rest);
        storage.setItem(MEDIA_FAVORITES_STORAGE_KEY, JSON.stringify(compactOnly));
      } catch {
        // Ignore storage write error; memory remains consistent.
      }
    }
  }
}

function persistLegacyDramaKeys(keys: string[]): void {
  const trimmed = sanitizeFavoriteKeys(keys).slice(0, MAX_FAVORITE_ENTRIES);
  favoritesMemory = trimmed;
  const storage = getFavoritesStorage();
  if (storage) {
    try {
      storage.setItem(DRAMA_FAVORITES_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // Keep in-memory state consistent when storage write fails.
    }
  }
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

export function loadMediaFavorites(kind?: MediaFavoriteKind): MediaFavoriteRecord[] {
  const all = readRichRecords();
  const filtered = kind ? all.filter((rec) => rec.kind === kind) : all;
  return filtered.map(cloneRecord);
}

export function isMediaFavorite(sourceId: string, videoId: string): boolean {
  if (!sourceId.trim() || !videoId.trim()) return false;
  const key = makeFavoriteKey(sourceId, videoId);
  if (readRichRecords().some((rec) => rec.key === key)) return true;
  return loadDramaFavoriteKeys().includes(key);
}

export function isDramaFavorite(sourceId: string, videoId: string): boolean {
  return isMediaFavorite(sourceId, videoId);
}

export function toggleDramaFavorite(sourceId: string, videoId: string): boolean {
  if (!sourceId.trim() || !videoId.trim()) return false;
  const key = makeFavoriteKey(sourceId, videoId);
  const currentKeys = loadDramaFavoriteKeys();
  const richRecords = readRichRecords();
  const exists = currentKeys.includes(key) || richRecords.some((rec) => rec.key === key);

  if (exists) {
    persistLegacyDramaKeys(currentKeys.filter((item) => item !== key));
    if (richRecords.some((rec) => rec.key === key)) {
      persistRichRecords(richRecords.filter((rec) => rec.key !== key));
    }
    return false;
  }

  persistLegacyDramaKeys([key, ...currentKeys.filter((item) => item !== key)]);
  return true;
}

export function toggleMediaFavorite(input: ToggleMediaFavoriteInput): {
  favorited: boolean;
  record: MediaFavoriteRecord | null;
} {
  const sourceId = input.sourceId.trim();
  const videoId = input.video.id.trim();
  if (!sourceId || !videoId) return { favorited: false, record: null };

  const key = makeFavoriteKey(sourceId, videoId);
  const richRecords = readRichRecords();
  const legacyKeys = loadDramaFavoriteKeys();
  const exists = richRecords.some((rec) => rec.key === key) || legacyKeys.includes(key);

  if (exists) {
    persistRichRecords(richRecords.filter((rec) => rec.key !== key));
    if (legacyKeys.includes(key)) {
      persistLegacyDramaKeys(legacyKeys.filter((item) => item !== key));
    }
    return { favorited: false, record: null };
  }

  const maxExistingTs = richRecords.reduce((max, rec) => Math.max(max, rec.updatedAt), 0);
  const now = Date.now();
  const updatedAt = now > maxExistingTs ? now : maxExistingTs + 1;
  const videoSnapshot = buildCompactSnapshot(input.video);
  const record: MediaFavoriteRecord = {
    key,
    sourceId,
    videoId,
    kind: input.kind,
    title: sanitizeOptionalText(input.video.title, 200) ?? videoId,
    posterUrl: sanitizeOptionalText(input.video.posterUrl, 2048),
    category: sanitizeOptionalText(input.video.category, 80),
    remarks: sanitizeOptionalText(input.video.remarks, 80),
    year: sanitizeOptionalText(input.video.year, 24),
    description: sanitizeOptionalText(input.video.description, 800),
    rating: sanitizeRating(input.video.rating),
    sourceName: sanitizeOptionalText(input.sourceName, 120),
    ...(input.video.isLive ? { isLive: true } : {}),
    ...(input.video.actors ? { actors: sanitizeOptionalText(input.video.actors, 240) } : {}),
    ...(input.video.director ? { director: sanitizeOptionalText(input.video.director, 120) } : {}),
    ...(input.video.area ? { area: sanitizeOptionalText(input.video.area, 80) } : {}),
    ...(input.video.language ? { language: sanitizeOptionalText(input.video.language, 80) } : {}),
    updatedAt,
    ...(videoSnapshot ? { videoSnapshot } : {}),
  };

  persistRichRecords([record, ...richRecords.filter((rec) => rec.key !== key)]);
  if (input.kind === 'drama') {
    persistLegacyDramaKeys([key, ...legacyKeys.filter((item) => item !== key)]);
  }
  return { favorited: true, record: cloneRecord(record) };
}

export function removeMediaFavorite(sourceId: string, videoId: string): void {
  if (!sourceId.trim() || !videoId.trim()) return;
  const key = makeFavoriteKey(sourceId, videoId);
  const richRecords = readRichRecords();
  if (richRecords.some((rec) => rec.key === key)) {
    persistRichRecords(richRecords.filter((rec) => rec.key !== key));
  }
  const legacyKeys = loadDramaFavoriteKeys();
  if (legacyKeys.includes(key)) {
    persistLegacyDramaKeys(legacyKeys.filter((item) => item !== key));
  }
}

export function clearDramaFavorites(): void {
  const storage = getFavoritesStorage();
  // Remove legacy key first so callers testing partial reset retry see any storage error
  // before memory caches are cleared.
  storage?.removeItem(DRAMA_FAVORITES_STORAGE_KEY);
  storage?.removeItem(MEDIA_FAVORITES_STORAGE_KEY);
  if (storage && (storage.getItem(DRAMA_FAVORITES_STORAGE_KEY) !== null ||
      storage.getItem(MEDIA_FAVORITES_STORAGE_KEY) !== null)) throw new Error('影视收藏未能清除。');
  favoritesMemory = [];
  richFavoritesMemory.clear();
  richFavoritesRaw = undefined;
}

export function clearMediaFavorites(): void {
  clearDramaFavorites();
}
