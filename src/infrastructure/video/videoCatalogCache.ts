/**
 * 影视 / 短剧片单第 1 页 SWR（Stale-While-Revalidate）持久化快照缓存。
 *
 * 作用：
 * - 重启桌面端/手机端或切回近期看过的源（如「魔都国漫」）时，10ms 内秒出上次片单与封面，
 *   同时后台静默刷新最新第 1 页，彻底消除“每次点开都干等 2~5 秒白屏转圈”的卡顿感；
 * - 有界 LRU（最多 8 个源/分类快照，单源最多保留 24 部、30 分钟有效期），体积克制；
 * - 隐私清空（clearVideoWatchHistory / clearAllData）时一并清除。
 */

import { getNativePrefsStorage } from '../storage/nativePrefsStorage';
import type { MacCmsCategory, MacCmsVideo } from './macCmsClient';

const STORAGE_KEY = 'lumitalk.v5.video_catalog_snapshots.v1';
const MAX_SNAPSHOT_ENTRIES = 32;
const MAX_ITEMS_PER_SNAPSHOT = 24;
/** 展示有效期（7 天）：重启或切回片源时 10ms 秒出上次片单，随后后台静默刷新 */
export const VIDEO_SNAPSHOT_DISPLAY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** 后台静默刷新阈值（3 分钟）：3 分钟内直接复用，超过 3 分钟后台 SWR 静默更新 */
export const VIDEO_SNAPSHOT_STALE_MS = 3 * 60 * 1000;
const SNAPSHOT_TTL_MS = VIDEO_SNAPSHOT_DISPLAY_TTL_MS;
const MAX_SERIALIZED_BYTES = 2_400_000;

export function isVideoCatalogSnapshotStale(
  snapshot: Pick<VideoCatalogSnapshot, 'loadedAt'>,
  now = Date.now()
): boolean {
  return now - snapshot.loadedAt >= VIDEO_SNAPSHOT_STALE_MS;
}

export interface VideoCatalogSnapshot {
  cacheKey: string;
  items: MacCmsVideo[];
  categories: MacCmsCategory[];
  page: number;
  nextPage: number | null;
  loadedAt: number;
  unavailableSections?: string[];
  updatedHint?: string;
}

type SnapshotMap = Record<string, VideoCatalogSnapshot>;

let memorySnapshots: SnapshotMap | null = null;

function readRawStorage(): string | null {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      return localStorage.getItem(STORAGE_KEY);
    }
  } catch {
    // ignore browser storage errors
  }
  try {
    const native = getNativePrefsStorage();
    return native?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

function writeRawStorage(serialized: string | null): void {
  try {
    if (typeof localStorage !== 'undefined') {
      if (serialized === null) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, serialized);
    }
  } catch {
    // quota exceeded or restricted storage
  }
  try {
    const native = getNativePrefsStorage();
    if (!native) return;
    if (serialized === null) native.removeItem(STORAGE_KEY);
    else native.setItem(STORAGE_KEY, serialized);
  } catch {
    // ignore native storage errors
  }
}

function isValidSnapshot(value: unknown): value is VideoCatalogSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.cacheKey === 'string' &&
    rec.cacheKey.length > 0 &&
    Array.isArray(rec.items) &&
    rec.items.length > 0 &&
    Array.isArray(rec.categories) &&
    typeof rec.page === 'number' &&
    typeof rec.loadedAt === 'number' &&
    Number.isFinite(rec.loadedAt)
  );
}

function loadAllSnapshots(now = Date.now()): SnapshotMap {
  if (memorySnapshots !== null) {
    return pruneExpired(memorySnapshots, now);
  }
  const raw = readRawStorage();
  if (!raw) {
    memorySnapshots = {};
    return memorySnapshots;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      memorySnapshots = {};
      return memorySnapshots;
    }
    const valid: SnapshotMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (isValidSnapshot(v) && now - v.loadedAt <= SNAPSHOT_TTL_MS) {
        valid[k] = v;
      }
    }
    memorySnapshots = valid;
    return valid;
  } catch {
    memorySnapshots = {};
    return memorySnapshots;
  }
}

function pruneExpired(map: SnapshotMap, now: number): SnapshotMap {
  let changed = false;
  for (const [k, v] of Object.entries(map)) {
    if (now - v.loadedAt > SNAPSHOT_TTL_MS) {
      delete map[k];
      changed = true;
    }
  }
  if (changed) {
    persistSnapshots(map);
  }
  return map;
}

function persistSnapshots(map: SnapshotMap): void {
  const entries = Object.values(map).sort((a, b) => b.loadedAt - a.loadedAt);
  const kept = entries.slice(0, MAX_SNAPSHOT_ENTRIES);
  const next: SnapshotMap = {};
  for (const item of kept) {
    next[item.cacheKey] = item;
  }
  memorySnapshots = next;

  // 若序列化体积超过上限，从最旧快照开始逐条淘汰
  let list = [...kept];
  while (list.length > 0) {
    const obj: SnapshotMap = {};
    for (const item of list) obj[item.cacheKey] = item;
    const serialized = JSON.stringify(obj);
    if (serialized.length <= MAX_SERIALIZED_BYTES) {
      writeRawStorage(serialized);
      return;
    }
    list.pop();
  }
  writeRawStorage(null);
}

/** 读取指定片源/分类的有效第 1 页快照（未命中或已过期返回 null）。 */
export function loadVideoCatalogSnapshot(
  cacheKey: string,
  now = Date.now()
): VideoCatalogSnapshot | null {
  if (!cacheKey) return null;
  const map = loadAllSnapshots(now);
  const entry = map[cacheKey];
  if (!entry || now - entry.loadedAt > SNAPSHOT_TTL_MS) return null;
  return entry;
}

/** 保存某片源/分类的第 1 页快照供下次秒开（仅保留前 24 部，避免占用过大存储）。 */
export function saveVideoCatalogSnapshot(snapshot: VideoCatalogSnapshot): void {
  if (!snapshot.cacheKey || snapshot.page !== 1 || snapshot.items.length === 0) return;
  const now = Date.now();
  const map = loadAllSnapshots(now);
  map[snapshot.cacheKey] = {
    cacheKey: snapshot.cacheKey,
    items: snapshot.items.slice(0, MAX_ITEMS_PER_SNAPSHOT),
    categories: snapshot.categories,
    page: 1,
    nextPage: snapshot.nextPage,
    loadedAt: snapshot.loadedAt || now,
    ...(snapshot.unavailableSections ? { unavailableSections: snapshot.unavailableSections } : {}),
    ...(snapshot.updatedHint ? { updatedHint: snapshot.updatedHint } : {}),
  };
  persistSnapshots(map);
}

/** 清除全部片单持久化快照（隐私清空或测试重置时调用）。 */
export function clearVideoCatalogSnapshots(): void {
  memorySnapshots = {};
  writeRawStorage(null);
}

export function resetVideoCatalogSnapshotsMemoryForTest(): void {
  memorySnapshots = null;
}
