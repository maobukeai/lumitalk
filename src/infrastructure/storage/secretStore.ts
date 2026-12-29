/**
 * 晴语（LumiTalk）v2.0 凭证隔离与非敏感端点配置存储
 *
 * 安全红线（设计规格第 4.3、8.1 节）：
 * - NativeSecureSecretStore：仅在原生端封装 expo-secure-store，按 endpoint_id 隔离并禁止云备份迁移；
 * - MemorySecretStore：Web 预览进程内存存储，刷新即失效，绝不写入 localStorage / sessionStorage / SQLite / IndexedDB / 备份；
 * - LocalEndpointConfigStore：仅存储经 EndpointConfigSchema(.strict()) 强校验的非敏感端点配置，
 *   并在更换 baseUrl / wsBaseUrl / model / requiresApiKey 时生成新的 endpoint_id。
 */

import { z } from 'zod';
import {
  EndpointConfigSchema,
  LocalDateSchema,
  VoicePreferencesSchema,
} from '../../domain/schemas';
import {
  VOICE_TRANSPORTS,
  type EndpointConfig,
  type VoiceChannelPreference,
  type VoicePreferences,
} from '../../domain/types';
import type {
  EndpointConfigStore,
  SecretStore,
} from '../../ports/secretStore';
import { invokeDesktop, isTauriDesktop } from '../../platform/desktopRuntime';

// ---------------------------------------------------------------------------
// 1. expo-secure-store 结构化适配与安全键名编码
// ---------------------------------------------------------------------------

export interface ExpoSecureStoreOptionsLike {
  keychainService?: string;
  keychainAccessible?: number;
}

export interface ExpoSecureStoreLike {
  getItemAsync(
    key: string,
    options?: ExpoSecureStoreOptionsLike
  ): Promise<string | null>;
  setItemAsync(
    key: string,
    value: string,
    options?: ExpoSecureStoreOptionsLike
  ): Promise<void>;
  deleteItemAsync(
    key: string,
    options?: ExpoSecureStoreOptionsLike
  ): Promise<void>;
  isAvailableAsync?(): Promise<boolean>;
  WHEN_UNLOCKED_THIS_DEVICE_ONLY?: number;
}

const KEY_PREFIX = 'lumitalk.apikey.';
const KEYCHAIN_SERVICE = 'com.lumitalk.secrets';

function assertValidEndpointId(endpointId: string): string {
  const trimmed = endpointId.trim();
  if (trimmed.length === 0) {
    throw new Error('endpointId 不能为空。');
  }
  return trimmed;
}

function assertValidApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.length === 0) {
    throw new Error('API Key 不能为空。');
  }
  return trimmed;
}

/**
 * expo-secure-store 要求键名仅包含 [A-Za-z0-9._-]。
 * 将任意非安全字符按 UTF-8 字节编码为 _xHH_，保证无碰撞且符合平台限制。
 */
export function buildSecureStoreKey(endpointId: string): string {
  const cleanId = assertValidEndpointId(endpointId);
  const safePart = cleanId.replace(/[^A-Za-z0-9.-]/g, (ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return `_x${code.toString(16)}_`;
  });
  return `${KEY_PREFIX}${safePart}`;
}

export interface NativeSecureSecretStoreOptions {
  driver: ExpoSecureStoreLike;
  keychainService?: string;
}

/**
 * 原生安全凭证存储：封装 expo-secure-store，按 endpoint_id 隔离。
 * 所有异常提示均脱敏，绝不将 API Key 明文输出到错误或日志中。
 */
export class NativeSecureSecretStore implements SecretStore {
  readonly storageKind = 'device';
  private readonly driver: ExpoSecureStoreLike;
  private readonly keychainService: string;
  private readonly trackedEndpointIds = new Set<string>();

  constructor(options: NativeSecureSecretStoreOptions) {
    this.driver = options.driver;
    this.keychainService = options.keychainService ?? KEYCHAIN_SERVICE;
  }

  private getOptions(): ExpoSecureStoreOptionsLike {
    const opts: ExpoSecureStoreOptionsLike = {
      keychainService: this.keychainService,
    };
    if (typeof this.driver.WHEN_UNLOCKED_THIS_DEVICE_ONLY === 'number') {
      opts.keychainAccessible = this.driver.WHEN_UNLOCKED_THIS_DEVICE_ONLY;
    }
    return opts;
  }

  async getApiKey(endpointId: string): Promise<string | null> {
    const key = buildSecureStoreKey(endpointId);
    try {
      const value = await this.driver.getItemAsync(key, this.getOptions());
      return value && value.length > 0 ? value : null;
    } catch (err) {
      const detail = err instanceof Error ? err.message : '未知错误';
      throw new Error(
        `读取系统安全存储中的 API Key 失败（endpoint=${endpointId}）：${detail}`
      );
    }
  }

  async setApiKey(endpointId: string, apiKey: string): Promise<void> {
    const cleanId = assertValidEndpointId(endpointId);
    const cleanKey = assertValidApiKey(apiKey);
    const storeKey = buildSecureStoreKey(cleanId);
    try {
      await this.driver.setItemAsync(storeKey, cleanKey, this.getOptions());
      this.trackedEndpointIds.add(cleanId);
    } catch (err) {
      const detail = err instanceof Error ? err.message : '未知错误';
      throw new Error(
        `保存 API Key 至系统安全存储失败（endpoint=${cleanId}）：${detail}`
      );
    }
  }

  async deleteApiKey(endpointId: string): Promise<void> {
    const cleanId = assertValidEndpointId(endpointId);
    const storeKey = buildSecureStoreKey(cleanId);
    try {
      await this.driver.deleteItemAsync(storeKey, this.getOptions());
      this.trackedEndpointIds.delete(cleanId);
    } catch (err) {
      const detail = err instanceof Error ? err.message : '未知错误';
      throw new Error(
        `从系统安全存储删除 API Key 失败（endpoint=${cleanId}）：${detail}`
      );
    }
  }

  async hasApiKey(endpointId: string): Promise<boolean> {
    const value = await this.getApiKey(endpointId);
    return value !== null;
  }

  async clearAll(): Promise<void> {
    const ids = [...this.trackedEndpointIds];
    for (const id of ids) {
      await this.deleteApiKey(id);
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Web 预览进程内存凭证存储（刷新即失效，绝不落盘）
// ---------------------------------------------------------------------------

export class MemorySecretStore implements SecretStore {
  readonly storageKind = 'memory';
  private readonly secrets = new Map<string, string>();

  async getApiKey(endpointId: string): Promise<string | null> {
    const cleanId = assertValidEndpointId(endpointId);
    return this.secrets.get(cleanId) ?? null;
  }

  async setApiKey(endpointId: string, apiKey: string): Promise<void> {
    const cleanId = assertValidEndpointId(endpointId);
    const cleanKey = assertValidApiKey(apiKey);
    this.secrets.set(cleanId, cleanKey);
  }

  async deleteApiKey(endpointId: string): Promise<void> {
    const cleanId = assertValidEndpointId(endpointId);
    this.secrets.delete(cleanId);
  }

  async hasApiKey(endpointId: string): Promise<boolean> {
    const cleanId = assertValidEndpointId(endpointId);
    return this.secrets.has(cleanId);
  }

  async clearAll(): Promise<void> {
    this.secrets.clear();
  }
}

const WEB_SECRETS_STORAGE_KEY = 'lumitalk.web.secrets.v1';

function isLocalhostBrowserOrigin(): boolean {
  try {
    const loc = (globalThis as { location?: { hostname?: string } }).location;
    const host = (loc?.hostname ?? '').trim().toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  } catch {
    return false;
  }
}

function getWebSecretBackend(): {
  storage: Storage;
  storageKind: 'localStorage' | 'sessionStorage';
} | null {
  try {
    if (typeof globalThis === 'undefined' || typeof (globalThis as { window?: unknown }).window === 'undefined') {
      return null;
    }
    const g = globalThis as { localStorage?: Storage; sessionStorage?: Storage };
    // 本机开发预览（localhost）写入 localStorage，刷新或重开标签页均无需重复粘贴；
    // 非本机 Web 站点仅写入 sessionStorage（刷新保留，关闭标签页自动清除）。
    if (isLocalhostBrowserOrigin() && g.localStorage) {
      return { storage: g.localStorage, storageKind: 'localStorage' };
    }
    if (g.sessionStorage) {
      return { storage: g.sessionStorage, storageKind: 'sessionStorage' };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Web 浏览器凭证存储：
 * - 刷新页面（F5 / Metro 热重载）不丢失已保存的 API Key；
 * - 独立键存储，绝不进入 IndexedDB 或备份 JSON；
 * - 隐私模式或受限环境自动降级为内存 Map。
 */
export class WebSessionSecretStore implements SecretStore {
  readonly storageKind: 'localStorage' | 'sessionStorage' | 'memory';
  private readonly fallback = new Map<string, string>();
  private readonly storage: Storage | null;
  private readonly storageKey: string;

  constructor(options?: {
    storage?: Storage | null;
    storageKey?: string;
    storageKind?: 'localStorage' | 'sessionStorage';
  }) {
    const backend = options?.storage !== undefined ? options : getWebSecretBackend();
    this.storage = backend?.storage ?? null;
    this.storageKind = this.storage ? backend?.storageKind ?? 'sessionStorage' : 'memory';
    this.storageKey = options?.storageKey ?? WEB_SECRETS_STORAGE_KEY;
  }

  private readMap(): Record<string, string> {
    if (!this.storage) {
      return Object.fromEntries(this.fallback.entries());
    }
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {};
      }
      const clean: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'string' && v.trim().length > 0) {
          clean[k] = v;
        }
      }
      return clean;
    } catch {
      return Object.fromEntries(this.fallback.entries());
    }
  }

  private writeMap(map: Record<string, string>): void {
    this.fallback.clear();
    for (const [k, v] of Object.entries(map)) {
      this.fallback.set(k, v);
    }
    if (!this.storage) return;
    try {
      const entries = Object.keys(map);
      if (entries.length === 0) {
        this.storage.removeItem(this.storageKey);
      } else {
        this.storage.setItem(this.storageKey, JSON.stringify(map));
      }
    } catch {
      // 存储配额满或隐私模式受限时保留内存降级
    }
  }

  async getApiKey(endpointId: string): Promise<string | null> {
    const cleanId = assertValidEndpointId(endpointId);
    const map = this.readMap();
    return map[cleanId] ?? null;
  }

  async setApiKey(endpointId: string, apiKey: string): Promise<void> {
    const cleanId = assertValidEndpointId(endpointId);
    const cleanKey = assertValidApiKey(apiKey);
    const map = this.readMap();
    map[cleanId] = cleanKey;
    this.writeMap(map);
  }

  async deleteApiKey(endpointId: string): Promise<void> {
    const cleanId = assertValidEndpointId(endpointId);
    const map = this.readMap();
    if (cleanId in map) {
      delete map[cleanId];
      this.writeMap(map);
    }
  }

  async hasApiKey(endpointId: string): Promise<boolean> {
    const cleanId = assertValidEndpointId(endpointId);
    const map = this.readMap();
    return typeof map[cleanId] === 'string' && map[cleanId]!.length > 0;
  }

  async clearAll(): Promise<void> {
    this.writeMap({});
  }
}

/**
 * Tauri 2.0 桌面端安全凭证存储：通过 Rust 主进程接入 Windows 凭据管理器（keyring），
 * API Key 绝不写入 localStorage / sessionStorage / IndexedDB / 日志。
 */
export class TauriKeyringSecretStore implements SecretStore {
  readonly storageKind = 'windows';
  async getApiKey(endpointId: string): Promise<string | null> {
    const cleanId = assertValidEndpointId(endpointId);
    const val = await invokeDesktop<string | null>('secret_get', {
      endpointId: cleanId,
    });
    return typeof val === 'string' && val.length > 0 ? val : null;
  }

  async setApiKey(endpointId: string, apiKey: string): Promise<void> {
    const cleanId = assertValidEndpointId(endpointId);
    const cleanKey = assertValidApiKey(apiKey);
    await invokeDesktop<void>('secret_set', {
      endpointId: cleanId,
      apiKey: cleanKey,
    });
  }

  async deleteApiKey(endpointId: string): Promise<void> {
    const cleanId = assertValidEndpointId(endpointId);
    await invokeDesktop<void>('secret_delete', { endpointId: cleanId });
  }

  async hasApiKey(endpointId: string): Promise<boolean> {
    const cleanId = assertValidEndpointId(endpointId);
    return invokeDesktop<boolean>('secret_has', { endpointId: cleanId });
  }

  async clearAll(): Promise<void> {
    await invokeDesktop<void>('secret_clear_all');
  }
}

export function createWebDefaultSecretStore(): SecretStore {
  if (isTauriDesktop()) {
    return new TauriKeyringSecretStore();
  }
  const backend = getWebSecretBackend();
  return backend ? new WebSessionSecretStore(backend) : new MemorySecretStore();
}

// ---------------------------------------------------------------------------
// 3. 非敏感端点配置存储与版本管理（LocalEndpointConfigStore）
// ---------------------------------------------------------------------------

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
}

export function createMemoryKeyValueStorage(): KeyValueStorage {
  const map = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      map.set(key, value);
    },
    removeItem(key: string): void {
      map.delete(key);
    },
  };
}

export function createBrowserLocalStorage(): KeyValueStorage | null {
  try {
    if (
      typeof globalThis !== 'undefined' &&
      'localStorage' in globalThis &&
      globalThis.localStorage
    ) {
      const ls = globalThis.localStorage;
      return {
        getItem: (key: string) => ls.getItem(key),
        setItem: (key: string, value: string) => ls.setItem(key, value),
        removeItem: (key: string) => ls.removeItem(key),
      };
    }
  } catch {
    // 隐私模式或受限环境可能禁止访问 localStorage
  }
  return null;
}

const DEFAULT_ENDPOINTS_KEY = 'lumitalk.v2.endpoints';
const DEFAULT_VOICE_PREFS_KEY = 'lumitalk.v2.voice_preferences';
export const DEFAULT_CALL_AUDIO_KEY = DEFAULT_VOICE_PREFS_KEY + '.saveCallAudio';
export const DEFAULT_VOICE_PRIVACY_KEY = 'lumitalk.voice.privacy.v1';
const DEFAULT_RECENT_RECOMMENDED_KEY = 'lumitalk.v2.recent_recommended_history';
const MAX_RECOMMENDED_HISTORY_ITEMS_PER_KEY = 10_000;

export interface VoicePrivacyRecord {
  allowUserNoteInVoiceTools: boolean;
  version: number;
  updatedAt: string;
}

export interface VoicePrivacyVersionSnapshot {
  allowUserNoteInVoiceTools: boolean;
  version: number;
}

const VoicePrivacyRecordSchema = z
  .object({
    allowUserNoteInVoiceTools: z.boolean(),
    version: z.number().int().nonnegative(),
    updatedAt: z.string().min(1),
  })
  .strict();

const PartialVoicePreferencesSchema = VoicePreferencesSchema.partial().strict();

// Instances in one runtime can share the same backing store. A rejected write
// must reach its caller without blocking the next independent patch.
const pendingVoiceWrites = new Map<string, Promise<void>>();
function serializeVoiceWrite<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const next = (pendingVoiceWrites.get(key) ?? Promise.resolve()).then(operation);
  const finish = () => {
    if (pendingVoiceWrites.get(key) === settled) pendingVoiceWrites.delete(key);
  };
  const settled = next.then(finish, finish);
  pendingVoiceWrites.set(key, settled);
  return next;
}

const StoredRecentRecommendedHistorySchema = z.record(
  LocalDateSchema,
  z
    .array(z.string().trim().min(1).max(120))
    .max(MAX_RECOMMENDED_HISTORY_ITEMS_PER_KEY)
);

const ALLOWED_VOICE_CHANNELS: readonly VoiceChannelPreference[] = [
  'auto',
  ...VOICE_TRANSPORTS,
];

function cloneEndpoint(config: EndpointConfig): EndpointConfig {
  return {
    ...config,
    ...(config.capabilities !== undefined
      ? { capabilities: [...config.capabilities] }
      : {}),
  };
}

function normalizeUrl(url: string | undefined): string {
  return (url ?? '').trim().replace(/\/+$/, '');
}

/**
 * 判断端点核心连接/鉴权身份是否变化（baseUrl / wsBaseUrl / model / requiresApiKey）。
 * 任一项变化均要求生成新的 endpoint_id，确保密钥与历史会话配置版本严格隔离。
 */
export function hasEndpointIdentityChanged(
  previous: EndpointConfig,
  next: Pick<
    EndpointConfig,
    'baseUrl' | 'wsBaseUrl' | 'model' | 'requiresApiKey'
  >
): boolean {
  return (
    normalizeUrl(previous.baseUrl) !== normalizeUrl(next.baseUrl) ||
    normalizeUrl(previous.wsBaseUrl) !== normalizeUrl(next.wsBaseUrl) ||
    previous.model.trim() !== next.model.trim() ||
    previous.requiresApiKey !== next.requiresApiKey
  );
}

/** 生成新的端点配置版本 ID（仅含平台安全字符） */
export function generateEndpointId(providerId: string): string {
  const safeProvider =
    providerId
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 24) || 'custom';
  const rand = Math.random().toString(36).slice(2, 8);
  return `ep_${safeProvider}_${Date.now().toString(36)}_${rand}`;
}

export interface SaveEndpointVersionResult {
  readonly config: EndpointConfig;
  readonly rotated: boolean;
  readonly previousEndpointId: string | null;
}

export interface LocalEndpointConfigStoreOptions {
  storage?: KeyValueStorage;
  endpointsKey?: string;
  voicePrefsKey?: string;
  voicePrivacyKey?: string;
  recentRecommendedKey?: string;
  idGenerator?: (providerId: string) => string;
}

/**
 * 非敏感端点配置与语音通道偏好本地存储：
 * - 写入前强制通过 EndpointConfigSchema(.strict()) 校验，杜绝任何 apiKey/token 混入；
 * - 独立管理文字激活端点与语音绑定端点（voiceEndpointId），严禁默认复用非 Gemini 文字端点；
 * - 独立物理隔离存储私人批注授权（DEFAULT_VOICE_PRIVACY_KEY），杜绝多标签页偏好覆盖撤权；
 * - 提供 saveEndpointWithVersioning，在更改 baseUrl/wsBaseUrl/model/requiresApiKey 时自动签发新 endpoint_id。
 */
export class LocalEndpointConfigStore implements EndpointConfigStore {
  private readonly storage: KeyValueStorage;
  private readonly endpointsKey: string;
  private readonly voicePrefsKey: string;
  private readonly callAudioKey: string;
  private readonly voicePrivacyKey: string;
  private readonly recentRecommendedKey: string;
  private readonly idGenerator: (providerId: string) => string;

  constructor(options: LocalEndpointConfigStoreOptions = {}) {
    this.storage =
      options.storage ??
      createBrowserLocalStorage() ??
      createMemoryKeyValueStorage();
    this.endpointsKey = options.endpointsKey ?? DEFAULT_ENDPOINTS_KEY;
    this.voicePrefsKey = options.voicePrefsKey ?? DEFAULT_VOICE_PREFS_KEY;
    this.callAudioKey = this.voicePrefsKey + '.saveCallAudio';
    this.voicePrivacyKey = options.voicePrivacyKey ?? DEFAULT_VOICE_PRIVACY_KEY;
    this.recentRecommendedKey =
      options.recentRecommendedKey ?? DEFAULT_RECENT_RECOMMENDED_KEY;
    this.idGenerator = options.idGenerator ?? generateEndpointId;
  }

  private async readAllEndpoints(): Promise<EndpointConfig[]> {
    try {
      const raw = await this.storage.getItem(this.endpointsKey);
      if (!raw) {
        return [];
      }
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        throw new Error('端点配置存储格式损坏（非数组）。');
      }
      const validated: EndpointConfig[] = [];
      for (const item of parsed) {
        const res = EndpointConfigSchema.safeParse(item);
        if (!res.success) {
          throw new Error(
            `读取到本地存在非法端点配置：${res.error.issues[0]?.message ?? '结构不合法'}`
          );
        }
        validated.push(res.data);
      }
      return validated;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`读取本地端点配置失败：${detail}`);
    }
  }

  private async writeAllEndpoints(configs: EndpointConfig[]): Promise<void> {
    const validated = configs.map((item) => {
      const parsed = EndpointConfigSchema.safeParse(item);
      if (!parsed.success) {
        const msg = parsed.error.issues
          .map((i) => `${i.path.map(String).join('.') || '配置'}: ${i.message}`)
          .join('；');
        throw new Error(`端点配置校验失败（严禁含敏感密钥字段）：${msg}`);
      }
      return parsed.data;
    });

    try {
      await this.storage.setItem(this.endpointsKey, JSON.stringify(validated));
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`保存本地端点配置失败：${detail}`);
    }
  }

  async listEndpoints(): Promise<EndpointConfig[]> {
    const list = await this.readAllEndpoints();
    return list
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(cloneEndpoint);
  }

  async getEndpoint(endpointId: string): Promise<EndpointConfig | null> {
    const cleanId = assertValidEndpointId(endpointId);
    const list = await this.readAllEndpoints();
    const found = list.find((item) => item.id === cleanId);
    return found ? cloneEndpoint(found) : null;
  }

  async getActiveEndpoint(): Promise<EndpointConfig | null> {
    const list = await this.readAllEndpoints();
    const active = list.find((item) => item.isActive);
    return active ? cloneEndpoint(active) : null;
  }

  async saveEndpoint(config: EndpointConfig): Promise<void> {
    const parsed = EndpointConfigSchema.safeParse(config);
    if (!parsed.success) {
      const msg = parsed.error.issues
        .map((i) => `${i.path.map(String).join('.') || '配置'}: ${i.message}`)
        .join('；');
      throw new Error(`保存端点配置失败（校验未通过）：${msg}`);
    }

    const validConfig = parsed.data;
    const list = await this.readAllEndpoints();
    const nextList = list.map((item) =>
      validConfig.isActive && item.id !== validConfig.id
        ? { ...item, isActive: false }
        : item
    );

    const existingIdx = nextList.findIndex((item) => item.id === validConfig.id);
    if (existingIdx >= 0) {
      nextList[existingIdx] = validConfig;
    } else {
      nextList.push(validConfig);
    }

    await this.writeAllEndpoints(nextList);
  }

  /**
   * 带版本隔离的端点保存：
   * - 若已存在同 ID 配置且更换了 baseUrl / wsBaseUrl / model / requiresApiKey，
   *   自动生成新的 endpoint_id 并保留旧版本记录（置为非激活），返回 rotated=true；
   * - 若仅更新名称/时间戳等非身份字段，则在原 ID 上就地更新，返回 rotated=false。
   */
  async saveEndpointWithVersioning(
    config: EndpointConfig
  ): Promise<SaveEndpointVersionResult> {
    const parsed = EndpointConfigSchema.safeParse(config);
    if (!parsed.success) {
      const msg = parsed.error.issues
        .map((i) => `${i.path.map(String).join('.') || '配置'}: ${i.message}`)
        .join('；');
      throw new Error(`保存端点配置失败（校验未通过）：${msg}`);
    }

    const candidate = parsed.data;
    const list = await this.readAllEndpoints();
    const existing = list.find((item) => item.id === candidate.id);

    if (existing && hasEndpointIdentityChanged(existing, candidate)) {
      let newId = this.idGenerator(candidate.providerId);
      while (
        newId === existing.id ||
        list.some((item) => item.id === newId)
      ) {
        newId = this.idGenerator(candidate.providerId);
      }

      const rotatedConfig: EndpointConfig = {
        ...candidate,
        id: newId,
      };

      const nextList = list.map((item) =>
        rotatedConfig.isActive ? { ...item, isActive: false } : item
      );
      nextList.push(rotatedConfig);
      await this.writeAllEndpoints(nextList);

      return {
        config: cloneEndpoint(rotatedConfig),
        rotated: true,
        previousEndpointId: existing.id,
      };
    }

    await this.saveEndpoint(candidate);
    return {
      config: cloneEndpoint(candidate),
      rotated: false,
      previousEndpointId: null,
    };
  }

  async setActiveEndpoint(endpointId: string): Promise<void> {
    const cleanId = assertValidEndpointId(endpointId);
    const list = await this.readAllEndpoints();
    if (!list.some((item) => item.id === cleanId)) {
      throw new Error(`找不到指定的端点配置，无法激活：${cleanId}`);
    }

    const updatedAt = new Date().toISOString();
    const nextList = list.map((item) => ({
      ...item,
      isActive: item.id === cleanId,
      updatedAt: item.id === cleanId ? updatedAt : item.updatedAt,
    }));

    await this.writeAllEndpoints(nextList);
  }

  async deleteEndpoint(endpointId: string): Promise<void> {
    const cleanId = assertValidEndpointId(endpointId);
    const list = await this.readAllEndpoints();
    const nextList = list.filter((item) => item.id !== cleanId);
    await this.writeAllEndpoints(nextList);

    // 若删除的端点正是当前独立绑定的语音端点，同步解绑避免悬空引用（局部 patch，绝不触碰隐私键）
    try {
      const prefs = await this.getVoicePreferences();
      if (prefs.voiceEndpointId === cleanId) {
        await this.patchVoicePreferences({
          voiceEndpointId: null,
        });
      }
    } catch {
      // 忽略损坏的旧偏好，避免阻塞删除端点
    }
  }

  /**
   * 获取独立绑定的语音端点配置。
   * 安全基线：仅返回显式绑定到 voiceEndpointId 的端点，严禁隐式回退复用文字激活端点。
   */
  async getActiveVoiceEndpoint(): Promise<EndpointConfig | null> {
    const prefs = await this.getVoicePreferences();
    if (!prefs.voiceEndpointId) {
      return null;
    }
    const list = await this.readAllEndpoints();
    const found = list.find((item) => item.id === prefs.voiceEndpointId);
    return found ? cloneEndpoint(found) : null;
  }

  async setActiveVoiceEndpoint(endpointId: string | null): Promise<void> {
    let nextEndpointId: string | null = null;
    if (endpointId !== null) {
      const cleanId = assertValidEndpointId(endpointId);
      const list = await this.readAllEndpoints();
      if (!list.some((item) => item.id === cleanId)) {
        throw new Error(`找不到指定的语音端点配置，无法绑定：${cleanId}`);
      }
      nextEndpointId = cleanId;
    }

    await this.patchVoicePreferences({
      voiceEndpointId: nextEndpointId,
    });
  }

  async getRecentRecommendedHistory(): Promise<Record<string, string[]>> {
    try {
      const raw = await this.storage.getItem(this.recentRecommendedKey);
      if (!raw) {
        return {};
      }
      const parsed: unknown = JSON.parse(raw);
      const validated = StoredRecentRecommendedHistorySchema.safeParse(parsed);
      if (!validated.success) {
        throw new Error(
          validated.error.issues[0]?.message ?? '每日推荐去重记录结构不合法'
        );
      }
      const cloned: Record<string, string[]> = {};
      for (const [dateKey, ids] of Object.entries(validated.data)) {
        cloned[dateKey] = [...ids];
      }
      return cloned;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`读取每日推荐去重历史失败：${detail}`);
    }
  }

  async saveRecentRecommendedHistory(
    history: Record<string, string[]>
  ): Promise<void> {
    const validated = StoredRecentRecommendedHistorySchema.safeParse(history);
    if (!validated.success) {
      const msg = validated.error.issues
        .map((i) => `${i.path.map(String).join('.') || '历史记录'}: ${i.message}`)
        .join('；');
      throw new Error(`保存每日推荐去重历史失败（校验未通过）：${msg}`);
    }
    try {
      await this.storage.setItem(
        this.recentRecommendedKey,
        JSON.stringify(validated.data)
      );
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`保存每日推荐去重历史失败：${detail}`);
    }
  }

  /**
   * 读取独立隐私授权记录：
   * - 未写入返回 null（仅此时允许兼容回读旧 voicePrefsKey 中的 allowUserNoteInVoiceTools）；
   * - 存在合法记录时作为唯一真相；
   * - 若隐私键存在但损坏/非法，fail-closed 返回 false，严禁回退读取旧键。
   */
  private async readVoicePrivacyRecord(): Promise<VoicePrivacyRecord | null> {
    const raw = await this.storage.getItem(this.voicePrivacyKey);
    if (!raw) {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      const validated = VoicePrivacyRecordSchema.safeParse(parsed);
      if (validated.success) {
        return validated.data;
      }
      return {
        allowUserNoteInVoiceTools: false,
        version: 0,
        updatedAt: '',
      };
    } catch {
      return {
        allowUserNoteInVoiceTools: false,
        version: 0,
        updatedAt: '',
      };
    }
  }

  private async writeVoicePrivacyRecord(
    allowUserNoteInVoiceTools: boolean
  ): Promise<VoicePrivacyRecord> {
    const existing = await this.readVoicePrivacyRecord();
    const nextRecord: VoicePrivacyRecord = {
      allowUserNoteInVoiceTools,
      version: (existing?.version ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    };
    try {
      await this.storage.setItem(
        this.voicePrivacyKey,
        JSON.stringify(nextRecord)
      );
      return nextRecord;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`保存本地语音隐私授权失败：${detail}`);
    }
  }

  async getVoicePrivacyVersion(): Promise<VoicePrivacyVersionSnapshot> {
    const privacyRecord = await this.readVoicePrivacyRecord();
    if (privacyRecord !== null) {
      return {
        allowUserNoteInVoiceTools: privacyRecord.allowUserNoteInVoiceTools,
        version: privacyRecord.version,
      };
    }

    // 隐私键尚未写入时兼容回读旧 voicePrefsKey（version 为 0）
    try {
      const raw = await this.storage.getItem(this.voicePrefsKey);
      if (raw) {
        const parsed = VoicePreferencesSchema.safeParse(JSON.parse(raw));
        if (
          parsed.success &&
          parsed.data.allowUserNoteInVoiceTools !== undefined
        ) {
          return {
            allowUserNoteInVoiceTools: parsed.data.allowUserNoteInVoiceTools,
            version: 0,
          };
        }
      }
    } catch {
      // 忽略损坏旧偏好，fail-closed 返回 false
    }

    return {
      allowUserNoteInVoiceTools: false,
      version: 0,
    };
  }

  private async readCallAudioChoice(): Promise<boolean | undefined> {
    try {
      const raw = await this.storage.getItem(this.callAudioKey);
      // Only a missing key means a legacy installation or a fresh default.
      return raw === null ? undefined : raw === 'true';
    } catch {
      return false;
    }
  }

  async getVoicePreferences(): Promise<VoicePreferences> {
    try {
      const [rawPrefs, privacyRecord, audioChoice] = await Promise.all([
        this.storage.getItem(this.voicePrefsKey),
        this.readVoicePrivacyRecord(),
        this.readCallAudioChoice(),
      ]);

      if (!rawPrefs) {
        const result: VoicePreferences = { channel: 'auto' };
        if (audioChoice !== undefined) result.saveCallAudio = audioChoice;
        if (privacyRecord !== null) {
          result.allowUserNoteInVoiceTools =
            privacyRecord.allowUserNoteInVoiceTools;
        }
        return result;
      }

      const parsed: unknown = JSON.parse(rawPrefs);
      const validated = VoicePreferencesSchema.safeParse(parsed);
      if (validated.success) {
        const result: VoicePreferences = { channel: validated.data.channel };
        if (validated.data.voiceEndpointId !== undefined) {
          result.voiceEndpointId = validated.data.voiceEndpointId;
        }
        if (privacyRecord !== null) {
          // 独立隐私键存在时为唯一真相，完全忽略旧键中的残留字段
          result.allowUserNoteInVoiceTools =
            privacyRecord.allowUserNoteInVoiceTools;
        } else if (validated.data.allowUserNoteInVoiceTools !== undefined) {
          // 仅当独立隐私键尚未写入时兼容回读旧键
          result.allowUserNoteInVoiceTools =
            validated.data.allowUserNoteInVoiceTools;
        }
        if (validated.data.geminiVoiceName !== undefined) {
          result.geminiVoiceName = validated.data.geminiVoiceName;
        }
        if (validated.data.geminiLiveVoiceId !== undefined) {
          result.geminiLiveVoiceId = validated.data.geminiLiveVoiceId;
        }
        if (validated.data.openAIRealtimeVoiceId !== undefined) {
          result.openAIRealtimeVoiceId = validated.data.openAIRealtimeVoiceId;
        }
        if (validated.data.autoMatchRoleVoice !== undefined) {
          result.autoMatchRoleVoice = validated.data.autoMatchRoleVoice;
        }
        if (validated.data.localTtsVoiceId !== undefined) {
          result.localTtsVoiceId = validated.data.localTtsVoiceId;
        }
        if (validated.data.ttsRate !== undefined) {
          result.ttsRate = validated.data.ttsRate;
        }
        const saveAudio = audioChoice ?? validated.data.saveCallAudio;
        if (saveAudio !== undefined) result.saveCallAudio = saveAudio;
        if (validated.data.autoSpeakReplies !== undefined) {
          result.autoSpeakReplies = validated.data.autoSpeakReplies;
        }
        if (validated.data.bookNarrationEngine !== undefined) {
          result.bookNarrationEngine = validated.data.bookNarrationEngine;
        }
        if (validated.data.bookNarrationScope !== undefined) {
          result.bookNarrationScope = validated.data.bookNarrationScope;
        }
        return result;
      }
      throw new Error('语音通道偏好值不合法。');
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`读取本地语音通道偏好失败：${detail}`);
    }
  }

  async patchVoicePreferences(
    partial: Partial<VoicePreferences>
  ): Promise<VoicePreferences> {
    if (
      partial.channel !== undefined &&
      !ALLOWED_VOICE_CHANNELS.includes(partial.channel)
    ) {
      throw new Error(
        `无效的语音通道偏好 "${String(partial.channel)}"，仅允许：${ALLOWED_VOICE_CHANNELS.join(', ')}`
      );
    }

    const validated = PartialVoicePreferencesSchema.safeParse(partial);
    if (!validated.success) {
      const msg = validated.error.issues
        .map((i) => `${i.path.map(String).join('.') || '语音偏好'}: ${i.message}`)
        .join('；');
      throw new Error(`保存本地语音通道偏好失败（严禁含敏感密钥字段）：${msg}`);
    }

    return serializeVoiceWrite(this.voicePrefsKey, () => this.applyVoicePatch(validated.data));
  }

  private async applyVoicePatch(patch: Partial<VoicePreferences>): Promise<VoicePreferences> {
    // Other tabs updating voice/rate/endpoint never write the recording key.
    if (patch.saveCallAudio === false) {
      await this.storage.setItem(this.callAudioKey, 'false');
    }
    const hasNonPrivacyPatch =
      patch.channel !== undefined ||
      patch.voiceEndpointId !== undefined ||
      patch.geminiVoiceName !== undefined ||
      patch.geminiLiveVoiceId !== undefined ||
      patch.openAIRealtimeVoiceId !== undefined ||
      patch.autoMatchRoleVoice !== undefined ||
      patch.localTtsVoiceId !== undefined ||
      patch.ttsRate !== undefined ||
      patch.autoSpeakReplies !== undefined ||
      patch.bookNarrationEngine !== undefined ||
      patch.bookNarrationScope !== undefined;

    if (hasNonPrivacyPatch) {
      const raw = await this.storage.getItem(this.voicePrefsKey);
      // Never overwrite unreadable settings with defaults. Legacy audio choices
      // remain intact until the user explicitly changes the dedicated setting.
      const existing = raw === null ? null : VoicePreferencesSchema.parse(JSON.parse(raw));

      // 绝不把 allowUserNoteInVoiceTools 写入 voicePrefsKey，顺带清除旧键残留
      const merged: VoicePreferences = {
        channel: patch.channel ?? existing?.channel ?? 'auto',
      };

      const nextVoiceEndpointId =
        patch.voiceEndpointId !== undefined
          ? patch.voiceEndpointId
          : existing?.voiceEndpointId;
      if (nextVoiceEndpointId !== undefined) {
        merged.voiceEndpointId = nextVoiceEndpointId;
      }

      const nextGeminiVoiceName =
        patch.geminiVoiceName !== undefined
          ? patch.geminiVoiceName
          : existing?.geminiVoiceName;
      if (nextGeminiVoiceName !== undefined) {
        merged.geminiVoiceName = nextGeminiVoiceName;
      }

      const nextGeminiLiveVoiceId =
        patch.geminiLiveVoiceId !== undefined
          ? patch.geminiLiveVoiceId
          : existing?.geminiLiveVoiceId;
      if (nextGeminiLiveVoiceId) {
        merged.geminiLiveVoiceId = nextGeminiLiveVoiceId;
      }

      const nextOpenAIRealtimeVoiceId = patch.openAIRealtimeVoiceId !== undefined
        ? patch.openAIRealtimeVoiceId
        : existing?.openAIRealtimeVoiceId;
      if (nextOpenAIRealtimeVoiceId) {
        merged.openAIRealtimeVoiceId = nextOpenAIRealtimeVoiceId;
      }

      const nextAutoMatchRoleVoice =
        patch.autoMatchRoleVoice !== undefined
          ? patch.autoMatchRoleVoice
          : existing?.autoMatchRoleVoice;
      if (nextAutoMatchRoleVoice !== undefined) {
        merged.autoMatchRoleVoice = nextAutoMatchRoleVoice;
      }

      if (existing?.saveCallAudio !== undefined) merged.saveCallAudio = existing.saveCallAudio;

      const nextLocalTtsVoiceId =
        patch.localTtsVoiceId !== undefined
          ? patch.localTtsVoiceId
          : existing?.localTtsVoiceId;
      if (nextLocalTtsVoiceId !== undefined) {
        merged.localTtsVoiceId = nextLocalTtsVoiceId;
      }

      const nextTtsRate =
        patch.ttsRate !== undefined ? patch.ttsRate : existing?.ttsRate;
      if (nextTtsRate !== undefined) {
        merged.ttsRate = nextTtsRate;
      }
      const nextBookNarrationEngine =
        patch.bookNarrationEngine !== undefined
          ? patch.bookNarrationEngine
          : existing?.bookNarrationEngine;
      if (nextBookNarrationEngine !== undefined) {
        merged.bookNarrationEngine = nextBookNarrationEngine;
      }
      const nextBookNarrationScope =
        patch.bookNarrationScope !== undefined
          ? patch.bookNarrationScope
          : existing?.bookNarrationScope;
      if (nextBookNarrationScope !== undefined) {
        merged.bookNarrationScope = nextBookNarrationScope;
      }

      const nextAutoSpeakReplies =
        patch.autoSpeakReplies !== undefined
          ? patch.autoSpeakReplies
          : existing?.autoSpeakReplies;
      if (nextAutoSpeakReplies !== undefined) {
        merged.autoSpeakReplies = nextAutoSpeakReplies;
      }

      try {
        await this.storage.setItem(this.voicePrefsKey, JSON.stringify(merged));
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(`保存本地语音通道偏好失败：${detail}`);
      }
    }

    // 仅当显式传入 allowUserNoteInVoiceTools 时才写入独立隐私键（物理零触碰隔离）
    if (patch.allowUserNoteInVoiceTools !== undefined) {
      await this.writeVoicePrivacyRecord(patch.allowUserNoteInVoiceTools);
    }
    if (patch.saveCallAudio === true) {
      await this.storage.setItem(this.callAudioKey, 'true');
    }

    return this.getVoicePreferences();
  }

  async saveVoicePreferences(prefs: VoicePreferences): Promise<void> {
    if (!ALLOWED_VOICE_CHANNELS.includes(prefs.channel)) {
      throw new Error(
        `无效的语音通道偏好 "${String(prefs.channel)}"，仅允许：${ALLOWED_VOICE_CHANNELS.join(', ')}`
      );
    }
    const validated = VoicePreferencesSchema.safeParse(prefs);
    if (!validated.success) {
      const msg = validated.error.issues
        .map((i) => `${i.path.map(String).join('.') || '语音偏好'}: ${i.message}`)
        .join('；');
      throw new Error(`保存本地语音通道偏好失败（严禁含敏感密钥字段）：${msg}`);
    }

    await this.patchVoicePreferences(validated.data);
  }
}
