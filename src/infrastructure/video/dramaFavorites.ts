import { getNativePrefsStorage } from '../storage/nativePrefsStorage';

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

export function clearDramaFavorites(): void {
  favoritesMemory = [];
  getFavoritesStorage()?.removeItem(DRAMA_FAVORITES_STORAGE_KEY);
}
