import { getNativePrefsStorage } from '../infrastructure/storage/nativePrefsStorage';

export type StoreSourceChannel = 'book' | 'comic' | 'video' | 'drama';
export type StoreVideoMode = 'vod' | 'live';

export interface StoreSourceSelectionPrefs {
  activeChannel: StoreSourceChannel;
  hasSavedChannel: boolean;
  sourceIdByChannel: Record<StoreSourceChannel, string | null>;
  videoSourceIdByMode: Partial<Record<StoreVideoMode, string>>;
  bookBrowseAllSources: boolean;
  marketSwitchSection: string;
  marketDiscoverFilterByChannel: Partial<Record<StoreSourceChannel, string>>;
  marketDiscoverResolutionByChannel: Partial<Record<StoreSourceChannel, string>>;
  videoCategoryBySourceId: Record<string, string | null>;
  bookCategoryByKey: Record<string, string>;
}

export interface StoreSourceSelectionPatch {
  activeChannel?: StoreSourceChannel;
  sourceIdByChannel?: Partial<Record<StoreSourceChannel, string | null>>;
  videoSourceIdByMode?: Partial<Record<StoreVideoMode, string | null>>;
  bookBrowseAllSources?: boolean;
  marketSwitchSection?: string | null;
  marketDiscoverFilterByChannel?: Partial<Record<StoreSourceChannel, string | null>>;
  marketDiscoverResolutionByChannel?: Partial<Record<StoreSourceChannel, string | null>>;
  videoCategoryBySourceId?: Record<string, string | null>;
  bookCategoryByKey?: Record<string, string | null>;
}

const STORAGE_KEY = 'lumitalk.store.sourceSelection.v1';
const VALID_CHANNELS = new Set<StoreSourceChannel>(['book', 'comic', 'video', 'drama']);

let memoryFallback: string | null = null;

function createDefaultPrefs(): StoreSourceSelectionPrefs {
  return {
    activeChannel: 'book',
    hasSavedChannel: false,
    sourceIdByChannel: {
      book: null,
      comic: null,
      video: null,
      drama: null,
    },
    videoSourceIdByMode: {},
    bookBrowseAllSources: true,
    marketSwitchSection: 'all',
    marketDiscoverFilterByChannel: {},
    marketDiscoverResolutionByChannel: {},
    videoCategoryBySourceId: {},
    bookCategoryByKey: {},
  };
}

function getPrefsStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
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
    // 隐私模式或受限宿主下可能抛错，继续回退原生 SQLite 或内存
  }
  return getNativePrefsStorage();
}

function normalizeSourceId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseChannelStringMap(raw: unknown): Partial<Record<StoreSourceChannel, string>> {
  const result: Partial<Record<StoreSourceChannel, string>> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  const obj = raw as Record<string, unknown>;
  for (const ch of VALID_CHANNELS) {
    const val = normalizeSourceId(obj[ch]);
    if (val) result[ch] = val;
  }
  return result;
}

function parseCategoryMap<T extends string | null>(raw: unknown, allowNull: boolean): Record<string, T> {
  const result: Record<string, T> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  const obj = raw as Record<string, unknown>;
  for (const [rawKey, rawVal] of Object.entries(obj)) {
    const cleanKey = normalizeSourceId(rawKey);
    if (!cleanKey) continue;
    if (rawVal === null && allowNull) {
      result[cleanKey] = null as T;
    } else {
      const cleanVal = normalizeSourceId(rawVal);
      if (cleanVal) result[cleanKey] = cleanVal as T;
    }
  }
  return result;
}

function parsePrefs(raw: string | null): StoreSourceSelectionPrefs {
  const defaults = createDefaultPrefs();
  if (!raw) return defaults;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaults;
    }
    const obj = parsed as Record<string, unknown>;
    const rawChannel =
      typeof obj.activeChannel === 'string' ? obj.activeChannel.trim() : '';
    const hasSavedChannel = VALID_CHANNELS.has(rawChannel as StoreSourceChannel);
    const activeChannel: StoreSourceChannel = hasSavedChannel
      ? (rawChannel as StoreSourceChannel)
      : 'book';

    const rawByChannel =
      obj.sourceIdByChannel &&
      typeof obj.sourceIdByChannel === 'object' &&
      !Array.isArray(obj.sourceIdByChannel)
        ? (obj.sourceIdByChannel as Record<string, unknown>)
        : {};

    const rawByMode =
      obj.videoSourceIdByMode &&
      typeof obj.videoSourceIdByMode === 'object' &&
      !Array.isArray(obj.videoSourceIdByMode)
        ? (obj.videoSourceIdByMode as Record<string, unknown>)
        : {};
    const videoSourceIdByMode: Partial<Record<StoreVideoMode, string>> = {};
    const vodId = normalizeSourceId(rawByMode.vod);
    const liveId = normalizeSourceId(rawByMode.live);
    if (vodId) videoSourceIdByMode.vod = vodId;
    if (liveId) videoSourceIdByMode.live = liveId;

    return {
      activeChannel,
      hasSavedChannel,
      sourceIdByChannel: {
        book: normalizeSourceId(rawByChannel.book),
        comic: normalizeSourceId(rawByChannel.comic),
        video: normalizeSourceId(rawByChannel.video),
        drama: normalizeSourceId(rawByChannel.drama),
      },
      videoSourceIdByMode,
      bookBrowseAllSources:
        typeof obj.bookBrowseAllSources === 'boolean'
          ? obj.bookBrowseAllSources
          : true,
      marketSwitchSection: normalizeSourceId(obj.marketSwitchSection) ?? 'all',
      marketDiscoverFilterByChannel: parseChannelStringMap(obj.marketDiscoverFilterByChannel),
      marketDiscoverResolutionByChannel: parseChannelStringMap(obj.marketDiscoverResolutionByChannel),
      videoCategoryBySourceId: parseCategoryMap<string | null>(obj.videoCategoryBySourceId, true),
      bookCategoryByKey: parseCategoryMap<string>(obj.bookCategoryByKey, false),
    };
  } catch {
    return defaults;
  }
}

/** 同步读取发现页记忆的频道、各频道上次使用的源 ID 及图书全站聚合开关。 */
export function loadStoreSourceSelectionPrefs(): StoreSourceSelectionPrefs {
  const storage = getPrefsStorage();
  if (storage) {
    try {
      return parsePrefs(storage.getItem(STORAGE_KEY));
    } catch {
      return createDefaultPrefs();
    }
  }
  return parsePrefs(memoryFallback);
}

/** 增量保存发现页频道与源选择记忆，避免切换某一个频道时冲掉其他频道的记忆。 */
export function saveStoreSourceSelectionPrefs(
  patch: StoreSourceSelectionPatch
): StoreSourceSelectionPrefs {
  const current = loadStoreSourceSelectionPrefs();
  const nextChannel =
    patch.activeChannel && VALID_CHANNELS.has(patch.activeChannel)
      ? patch.activeChannel
      : current.activeChannel;
  const hasSavedChannel =
    current.hasSavedChannel ||
    Boolean(patch.activeChannel && VALID_CHANNELS.has(patch.activeChannel));

  const nextSourceIdByChannel: Record<StoreSourceChannel, string | null> = {
    ...current.sourceIdByChannel,
  };
  if (patch.sourceIdByChannel) {
    for (const ch of VALID_CHANNELS) {
      if (ch in patch.sourceIdByChannel) {
        nextSourceIdByChannel[ch] = normalizeSourceId(
          patch.sourceIdByChannel[ch]
        );
      }
    }
  }

  const nextVideoByMode: Partial<Record<StoreVideoMode, string>> = {
    ...current.videoSourceIdByMode,
  };
  if (patch.videoSourceIdByMode) {
    if ('vod' in patch.videoSourceIdByMode) {
      const vod = normalizeSourceId(patch.videoSourceIdByMode.vod);
      if (vod) nextVideoByMode.vod = vod;
      else delete nextVideoByMode.vod;
    }
    if ('live' in patch.videoSourceIdByMode) {
      const live = normalizeSourceId(patch.videoSourceIdByMode.live);
      if (live) nextVideoByMode.live = live;
      else delete nextVideoByMode.live;
    }
  }

  const nextDiscoverFilterByChannel: Partial<Record<StoreSourceChannel, string>> = {
    ...current.marketDiscoverFilterByChannel,
  };
  if (patch.marketDiscoverFilterByChannel) {
    for (const ch of VALID_CHANNELS) {
      if (ch in patch.marketDiscoverFilterByChannel) {
        const clean = normalizeSourceId(patch.marketDiscoverFilterByChannel[ch]);
        if (clean && clean !== 'all') nextDiscoverFilterByChannel[ch] = clean;
        else delete nextDiscoverFilterByChannel[ch];
      }
    }
  }

  const nextDiscoverResolutionByChannel: Partial<Record<StoreSourceChannel, string>> = {
    ...current.marketDiscoverResolutionByChannel,
  };
  if (patch.marketDiscoverResolutionByChannel) {
    for (const ch of VALID_CHANNELS) {
      if (ch in patch.marketDiscoverResolutionByChannel) {
        const clean = normalizeSourceId(patch.marketDiscoverResolutionByChannel[ch]);
        if (clean && clean !== 'all') nextDiscoverResolutionByChannel[ch] = clean;
        else delete nextDiscoverResolutionByChannel[ch];
      }
    }
  }

  const nextVideoCategoryBySourceId: Record<string, string | null> = {
    ...current.videoCategoryBySourceId,
  };
  if (patch.videoCategoryBySourceId) {
    for (const [rawSid, rawCid] of Object.entries(patch.videoCategoryBySourceId)) {
      const cleanSid = normalizeSourceId(rawSid);
      if (!cleanSid) continue;
      if (rawCid === null) {
        delete nextVideoCategoryBySourceId[cleanSid];
      } else {
        const cleanCid = normalizeSourceId(rawCid);
        if (cleanCid) nextVideoCategoryBySourceId[cleanSid] = cleanCid;
        else delete nextVideoCategoryBySourceId[cleanSid];
      }
    }
  }

  const nextBookCategoryByKey: Record<string, string> = {
    ...current.bookCategoryByKey,
  };
  if (patch.bookCategoryByKey) {
    for (const [rawKey, rawTab] of Object.entries(patch.bookCategoryByKey)) {
      const cleanKey = normalizeSourceId(rawKey);
      if (!cleanKey) continue;
      const cleanTab = normalizeSourceId(rawTab);
      if (cleanTab) nextBookCategoryByKey[cleanKey] = cleanTab;
      else delete nextBookCategoryByKey[cleanKey];
    }
  }

  const nextMarketSwitchSection =
    patch.marketSwitchSection !== undefined
      ? (normalizeSourceId(patch.marketSwitchSection) ?? 'all')
      : current.marketSwitchSection;

  const next: StoreSourceSelectionPrefs = {
    activeChannel: nextChannel,
    hasSavedChannel,
    sourceIdByChannel: nextSourceIdByChannel,
    videoSourceIdByMode: nextVideoByMode,
    bookBrowseAllSources:
      typeof patch.bookBrowseAllSources === 'boolean'
        ? patch.bookBrowseAllSources
        : current.bookBrowseAllSources,
    marketSwitchSection: nextMarketSwitchSection,
    marketDiscoverFilterByChannel: nextDiscoverFilterByChannel,
    marketDiscoverResolutionByChannel: nextDiscoverResolutionByChannel,
    videoCategoryBySourceId: nextVideoCategoryBySourceId,
    bookCategoryByKey: nextBookCategoryByKey,
  };

  const serialized = JSON.stringify({
    activeChannel: next.hasSavedChannel ? next.activeChannel : undefined,
    sourceIdByChannel: next.sourceIdByChannel,
    videoSourceIdByMode: next.videoSourceIdByMode,
    bookBrowseAllSources: next.bookBrowseAllSources,
    marketSwitchSection:
      next.marketSwitchSection !== 'all' ? next.marketSwitchSection : undefined,
    marketDiscoverFilterByChannel: next.marketDiscoverFilterByChannel,
    marketDiscoverResolutionByChannel: next.marketDiscoverResolutionByChannel,
    videoCategoryBySourceId: next.videoCategoryBySourceId,
    bookCategoryByKey: next.bookCategoryByKey,
  });

  const storage = getPrefsStorage();
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, serialized);
    } catch {
      memoryFallback = serialized;
    }
  } else {
    memoryFallback = serialized;
  }
  return next;
}

/**
 * 按优先级解析某个频道应恢复的源 ID：
 * 1. 组件当前已选中的源 ID；
 * 2. 内存 ref 记住的同频道源 ID；
 * 3. 本地持久化（localStorage / 原生 SQLite）记录的同频道源 ID；
 * 4. 仅当以上均未命中当前可用源列表时，才回退到列表第一个默认源。
 */
export function resolveChannelSourceId<T extends { readonly id: string }>(options: {
  readonly channel: StoreSourceChannel;
  readonly candidates: readonly T[];
  readonly selectedId?: string | null;
  readonly rememberedId?: string | null;
  readonly fallbackId?: string | null;
  readonly prefs?: StoreSourceSelectionPrefs | null;
}): string | null {
  const { channel, candidates, selectedId, rememberedId, fallbackId, prefs } = options;
  if (candidates.length === 0) return null;
  const persistedId = prefs?.sourceIdByChannel?.[channel] ?? null;
  const orderedIds = [selectedId, rememberedId, persistedId, fallbackId];
  for (const rawId of orderedIds) {
    const cleanId = normalizeSourceId(rawId);
    if (!cleanId) continue;
    if (candidates.some((item) => item.id === cleanId)) {
      return cleanId;
    }
  }
  return candidates[0]?.id ?? null;
}

/** 清空发现页源选择记忆（供测试或重置使用）。 */
export function clearStoreSourceSelectionPrefs(): void {
  memoryFallback = null;
  const storage = getPrefsStorage();
  if (storage) {
    try {
      storage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}
