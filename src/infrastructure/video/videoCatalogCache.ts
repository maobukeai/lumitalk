/**
 * 每份片单独立存储，首帧只读索引和选中的一份。内存即时可见，磁盘写入按源合并。
 * 旧版将全部片单放在同一个 JSON 中，多集片单会导致每次保存反复序列化数 MB。
 */
import { getNativePrefsStorage } from '../storage/nativePrefsStorage';
import type { MacCmsCategory, MacCmsVideo } from './macCmsClient';

const LEGACY_KEY = 'lumitalk.v5.video_catalog_snapshots.v1';
const INDEX_KEY = 'lumitalk.v5.video_catalog_snapshots.v2';
const MAX_SNAPSHOT_ENTRIES = 32;
const MAX_ITEMS_PER_SNAPSHOT = 24;
const MAX_SERIALIZED_LENGTH = 2_400_000;
export const VIDEO_SNAPSHOT_DISPLAY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const VIDEO_SNAPSHOT_STALE_MS = 3 * 60 * 1000;

export interface VideoCatalogSnapshot {
  cacheKey: string;
  catalogUrl?: string;
  items: MacCmsVideo[];
  categories: MacCmsCategory[];
  page: number;
  nextPage: number | null;
  loadedAt: number;
  unavailableSections?: string[];
  updatedHint?: string;
  /** 展示用快照可能没有完整第 1 页，不能直接跳到第 2 页。 */
  partial?: boolean;
  /** 切源时片单已返回、完整分类仍在路上，重新进入只补分类。 */
  pendingCategories?: boolean;
}

export function isVideoCatalogSnapshotStale(
  snapshot: Pick<VideoCatalogSnapshot, 'loadedAt' | 'partial'>,
  now = Date.now()
): boolean {
  return Boolean(snapshot.partial) || now - snapshot.loadedAt >= VIDEO_SNAPSHOT_STALE_MS;
}

type IndexEntry = { cacheKey: string; loadedAt: number; length: number; slot: number };
let index: IndexEntry[] | undefined;
const memory = new Map<string, VideoCatalogSnapshot>();
const pending = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let generation = 0;

/** 清理后，旧请求的结果只能更新当前画面，不能再次写到磁盘。 */
export function videoCatalogGeneration(): number {
  return generation;
}

function storage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // 受限浏览器仍然允许使用内存。
  }
  return getNativePrefsStorage();
}

function slotKey(slot: number) {
  return `${INDEX_KEY}.${slot}`;
}

function getIndex(): IndexEntry[] {
  if (index) return index;
  try {
    const db = storage();
    const raw = JSON.parse(db?.getItem(INDEX_KEY) ?? '[]') as unknown;
    if (Array.isArray(raw)) {
      index = raw.filter((v) => v && typeof v.cacheKey === 'string' && Number.isFinite(v.loadedAt) &&
        Number.isSafeInteger(v.length) && v.length > 0 && Number.isInteger(v.slot) &&
        v.slot >= 0 && v.slot < MAX_SNAPSHOT_ENTRIES).slice(0, MAX_SNAPSHOT_ENTRIES);
      return index;
    }
  } catch {
    // 损坏或不可用的索引按未命中处理。
  }
  return (index = []);
}

function persist(snapshot: VideoCatalogSnapshot) {
  const db = storage();
  if (!db) return;
  // v1 没有源地址，无法判断同一 ID 是否换站。写入新目录时才清理，读取时不改存储。
  if (!index?.length) db.removeItem(LEGACY_KEY);
  const entries = getIndex();
  const { cacheKey, loadedAt } = snapshot;
  const serialized = JSON.stringify(snapshot);
  // 超大单源不能驱逐所有正常片单。
  if (serialized.length > MAX_SERIALIZED_LENGTH) return;
  const kept = entries.filter((v) => v.cacheKey !== cacheKey && loadedAt - v.loadedAt <= VIDEO_SNAPSHOT_DISPLAY_TTL_MS);
  let total = kept.reduce((sum, v) => sum + v.length, serialized.length);
  while (kept.length >= MAX_SNAPSHOT_ENTRIES || total > MAX_SERIALIZED_LENGTH) {
    total -= kept.pop()!.length;
  }
  const used = new Set(kept.map((v) => v.slot));
  let slot = 0;
  while (used.has(slot)) slot++;
  for (const entry of entries) {
    if (!used.has(entry.slot) && entry.slot !== slot) db.removeItem(slotKey(entry.slot));
  }
  db.setItem(slotKey(slot), serialized);
  kept.push({ cacheKey, loadedAt, length: serialized.length, slot });
  kept.sort((a, b) => b.loadedAt - a.loadedAt);
  db.setItem(INDEX_KEY, JSON.stringify(kept));
  index = kept;
}

function flush() {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  for (const key of pending) {
    const snapshot = memory.get(key);
    if (!snapshot) continue;
    try {
      persist(snapshot);
    } catch {
      // 磁盘配额耗尽不能影响播放。
    }
  }
  pending.clear();
}

export function loadVideoCatalogSnapshot(
  cacheKey: string,
  now = Date.now()
): VideoCatalogSnapshot | null {
  if (!cacheKey) return null;
  const hit = memory.get(cacheKey);
  if (hit) {
    if (now - hit.loadedAt <= VIDEO_SNAPSHOT_DISPLAY_TTL_MS) return hit;
    memory.delete(cacheKey);
    return null;
  }
  const entry = getIndex().find((v) => v.cacheKey === cacheKey);
  if (!entry || now - entry.loadedAt > VIDEO_SNAPSHOT_DISPLAY_TTL_MS) return null;
  try {
    const snapshot = JSON.parse(storage()?.getItem(slotKey(entry.slot)) ?? 'null') as VideoCatalogSnapshot | null;
    if (!snapshot || snapshot.cacheKey !== cacheKey || snapshot.loadedAt !== entry.loadedAt ||
        snapshot.page !== 1 || !Array.isArray(snapshot.categories) || !Array.isArray(snapshot.items) ||
        !snapshot.items.length || !snapshot.items.every((v) => v && Array.isArray(v.lines) &&
          v.lines.every((line) => line && Array.isArray(line.episodes)))) return null;
    remember(snapshot);
    return snapshot;
  } catch {
    return null;
  }
}

function remember(snapshot: VideoCatalogSnapshot) {
  memory.delete(snapshot.cacheKey);
  memory.set(snapshot.cacheKey, snapshot);
  if (memory.size > MAX_SNAPSHOT_ENTRIES) memory.delete(memory.keys().next().value!);
}

export function saveVideoCatalogSnapshot(snapshot: VideoCatalogSnapshot, requestGeneration = generation): void {
  if (requestGeneration !== generation || !snapshot.cacheKey || snapshot.page !== 1 || snapshot.items.length === 0) return;
  const partial = snapshot.items.length > MAX_ITEMS_PER_SNAPSHOT;
  remember({
    ...snapshot,
    items: snapshot.items.slice(0, MAX_ITEMS_PER_SNAPSHOT),
    loadedAt: snapshot.loadedAt || Date.now(),
    ...(partial ? { partial: true } : {}),
  });
  pending.add(snapshot.cacheKey);
  if (timer === undefined) timer = setTimeout(flush, 50);
}

export function clearVideoCatalogSnapshots(): void {
  generation++;
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  pending.clear();
  memory.clear();
  index = [];
  try {
    const db = storage();
    db?.removeItem(LEGACY_KEY);
    db?.removeItem(INDEX_KEY);
    // 固定槽位也能清理索引损坏或写入中断时遗留的数据。
    for (let slot = 0; slot < MAX_SNAPSHOT_ENTRIES; slot++) db?.removeItem(slotKey(slot));
  } catch {
    // 存储被禁用时，内存已清空。
  }
}

export function resetVideoCatalogSnapshotsMemoryForTest(): void {
  flush();
  memory.clear();
  index = undefined;
}
