/**
 * 晴语（LumiTalk）v3.1 非敏感私有书源配置存储与目录离线缓存
 *
 * 安全红线：
 * - `BookSourceConfig` 经 `BookSourceConfigSchema(.strict())` 强校验，严禁包含 token / password / apiKey / secret 字段；
 * - 书源访问密钥通过 `buildBookSourceSecretId(sourceId)` 独立写入现有 `SecretStore`（原生 expo-secure-store，Web 内存）；
 * - 书源配置与目录缓存仅属于非敏感本地偏好，绝不进入 11 张业务表与备份快照 JSON。
 */

import {
  BookSourceConfigSchema,
  CachedBookSourceCatalogSchema,
} from '../../domain/schemas';
import type {
  BookSourceAuthType,
  BookSourceConfig,
  CachedBookSourceCatalog,
} from '../../domain/types';
import {
  createBrowserLocalStorage,
  createMemoryKeyValueStorage,
  type KeyValueStorage,
} from '../storage/secretStore';
import { validateCachedCatalog } from './catalogValidation';
import { normalizeBookSourceCatalogUrl } from './bookSourceClient';

export type KeyValueStorageLike = KeyValueStorage;

const DEFAULT_BOOK_SOURCES_KEY = 'lumitalk.v31.book_sources';
const DEFAULT_CATALOG_CACHE_PREFIX = 'lumitalk.v31.book_source_catalog.';
const DEFAULT_SOURCE_SEEDED_KEY = 'lumitalk.v31.book_source_default_seeded';

function assertValidSourceId(sourceId: string): string {
  const cleanId = sourceId.trim();
  if (cleanId.length === 0) {
    throw new Error('书源 ID 不能为空。');
  }
  return cleanId;
}

export interface BookSourceCredentialScope {
  catalogUrl: string;
  authType: BookSourceAuthType;
  username?: string;
}

export interface BookSourceCatalogScope extends BookSourceCredentialScope {
  credentialRevision?: number;
}

function normalizeCatalogUrlForScope(rawUrl: string): string {
  try {
    return normalizeBookSourceCatalogUrl(rawUrl);
  } catch {
    return rawUrl.trim();
  }
}

function extractOriginForScope(rawUrl: string): string {
  const normalized = normalizeCatalogUrlForScope(rawUrl);
  try {
    return new URL(normalized).origin.toLowerCase();
  } catch {
    return normalized.toLowerCase();
  }
}

/**
 * 构造书源凭据作用域标识：`origin|authType|username`（Basic 账号敏感，其余 authType 用户名置空）。
 */
export function buildBookSourceCredentialScopeKey(
  scope: BookSourceCredentialScope
): string {
  const origin = extractOriginForScope(scope.catalogUrl);
  const normalizedUser =
    scope.authType === 'basic' ? (scope.username?.trim() ?? '') : '';
  return `${origin}|${scope.authType}|${normalizedUser}`;
}

/**
 * 构造书源目录缓存作用域指纹：`normalizedCatalogUrl|authType|username|rev:<credentialRevision>`。
 * 任一维度变更（换站/换目录路径/换鉴权/换 Basic 账号/换密）都会导致指纹变化，强制拒绝复用旧缓存。
 */
export function buildBookSourceCatalogScopeFingerprint(
  scope: BookSourceCatalogScope
): string {
  const normalizedUrl = normalizeCatalogUrlForScope(scope.catalogUrl);
  const normalizedUser =
    scope.authType === 'basic' ? (scope.username?.trim() ?? '') : '';
  const revision =
    typeof scope.credentialRevision === 'number' &&
    Number.isFinite(scope.credentialRevision) &&
    scope.credentialRevision >= 0
      ? Math.floor(scope.credentialRevision)
      : 0;
  return `${normalizedUrl}|${scope.authType}|${normalizedUser}|rev:${revision}`;
}

/**
 * 构造书源凭证在 SecretStore 中的隔离键名：
 * - 不传 `scope`：`booksource:${sourceId}`（兼容旧调用与清理历史键）；
 * - 传入 `scope`：`booksource:${sourceId}:${origin}|${authType}|${username}`（按站点/鉴权/账号严格隔离）。
 * 原生端经 `NativeSecureSecretStore.buildSecureStoreKey` 自动编码为 `expo-secure-store` 安全键名，
 * Web 端仅存于进程内存 `MemorySecretStore`。
 */
export function buildBookSourceSecretId(
  sourceId: string,
  scope?: BookSourceCredentialScope
): string {
  const cleanId = assertValidSourceId(sourceId);
  if (!scope) {
    return `booksource:${cleanId}`;
  }
  return `booksource:${cleanId}:${buildBookSourceCredentialScopeKey(scope)}`;
}

export interface BookSourceStore {
  listSources(): Promise<BookSourceConfig[]>;
  getSource(id: string): Promise<BookSourceConfig | null>;
  saveSource(config: BookSourceConfig): Promise<void>;
  deleteSource(id: string): Promise<void>;
  getCachedCatalog(
    sourceId: string,
    expectedFingerprint?: string
  ): Promise<CachedBookSourceCatalog | null>;
  saveCachedCatalog(entry: CachedBookSourceCatalog): Promise<void>;
  clearCachedCatalog(sourceId: string): Promise<void>;
  hasSeededDefaultSource?(): Promise<boolean>;
  getSeededDefaultSourceUrl?(): Promise<string | null>;
  markDefaultSourceSeeded?(seededUrl?: string): Promise<void>;
}

export interface LocalBookSourceStoreOptions {
  storage?: KeyValueStorageLike;
  sourcesKey?: string;
  catalogCachePrefix?: string;
}

function cloneSourceConfig(config: BookSourceConfig): BookSourceConfig {
  return { ...config };
}

function formatZodIssuesSafely(
  issues: readonly { path: readonly PropertyKey[]; message: string }[]
): string {
  return issues
    .map((issue) => `${issue.path.map(String).join('.') || '配置'}: ${issue.message}`)
    .join('；');
}

export class LocalBookSourceStore implements BookSourceStore {
  private readonly storage: KeyValueStorageLike;
  private readonly sourcesKey: string;
  private validatedSources?: { raw: string; list: BookSourceConfig[] };
  private readonly catalogCachePrefix: string;
  // 仅保留小量已验证的原始 JSON。每次读取仍与当前存储比对，并返回独立对象。
  private readonly verifiedCatalogs = new Map<string, string>();

  private rememberCatalog(key: string, raw: string) {
    this.verifiedCatalogs.delete(key);
    if (raw.length > 800_000) return;
    if (this.verifiedCatalogs.size >= 3) this.verifiedCatalogs.delete(this.verifiedCatalogs.keys().next().value!);
    this.verifiedCatalogs.set(key, raw);
  }

  constructor(options: LocalBookSourceStoreOptions = {}) {
    this.storage =
      options.storage ??
      createBrowserLocalStorage() ??
      createMemoryKeyValueStorage();
    this.sourcesKey = options.sourcesKey ?? DEFAULT_BOOK_SOURCES_KEY;
    this.catalogCachePrefix =
      options.catalogCachePrefix ?? DEFAULT_CATALOG_CACHE_PREFIX;
  }

  private getCatalogCacheKey(sourceId: string): string {
    return `${this.catalogCachePrefix}${assertValidSourceId(sourceId)}`;
  }

  private async readAllSources(): Promise<BookSourceConfig[]> {
    try {
      const raw = await this.storage.getItem(this.sourcesKey);
      if (this.validatedSources && raw === this.validatedSources.raw) return this.validatedSources.list.slice();
      if (!raw) {
        return [];
      }
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        throw new Error('书源配置存储格式损坏（非数组）。');
      }
      const validated: BookSourceConfig[] = [];
      for (const item of parsed) {
        const res = BookSourceConfigSchema.safeParse(item);
        if (!res.success) {
          throw new Error(
            `读取到本地存在非法书源配置：${res.error.issues[0]?.message ?? '结构不合法'}`
          );
        }
        validated.push(res.data);
      }
      this.validatedSources = { raw, list: validated.slice() };
      return validated;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`读取本地书源配置失败：${detail}`);
    }
  }

  private async writeAllSources(configs: BookSourceConfig[]): Promise<void> {
    const validated = configs.map((item) => {
      const res = BookSourceConfigSchema.safeParse(item);
      if (!res.success) {
        throw new Error(
          `书源配置校验失败（严禁含 token/password 等敏感字段）：${formatZodIssuesSafely(res.error.issues)}`
        );
      }
      return res.data;
    });

    try {
      const raw = JSON.stringify(validated);
      await this.storage.setItem(this.sourcesKey, raw);
      this.validatedSources = { raw, list: validated };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`保存本地书源配置失败：${detail}`);
    }
  }

  async listSources(): Promise<BookSourceConfig[]> {
    const list = await this.readAllSources();
    return list
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(cloneSourceConfig);
  }

  async getSource(id: string): Promise<BookSourceConfig | null> {
    const cleanId = assertValidSourceId(id);
    const list = await this.readAllSources();
    const found = list.find((item) => item.id === cleanId);
    return found ? cloneSourceConfig(found) : null;
  }

  async saveSource(config: BookSourceConfig): Promise<void> {
    const parsed = BookSourceConfigSchema.safeParse(config);
    if (!parsed.success) {
      throw new Error(
        `保存书源配置失败（严禁含敏感密钥字段）：${formatZodIssuesSafely(parsed.error.issues)}`
      );
    }

    const validConfig = parsed.data;
    const list = await this.readAllSources();
    const existingIdx = list.findIndex((item) => item.id === validConfig.id);
    const prevConfig = existingIdx >= 0 ? list[existingIdx] : undefined;
    if (existingIdx >= 0) {
      list[existingIdx] = validConfig;
    } else {
      list.push(validConfig);
    }

    await this.writeAllSources(list);
    if (
      prevConfig &&
      buildBookSourceCatalogScopeFingerprint(prevConfig) !==
        buildBookSourceCatalogScopeFingerprint(validConfig)
    ) {
      await this.clearCachedCatalog(validConfig.id);
    }
  }

  async deleteSource(id: string): Promise<void> {
    const cleanId = assertValidSourceId(id);
    const list = await this.readAllSources();
    const nextList = list.filter((item) => item.id !== cleanId);
    await this.writeAllSources(nextList);
    await this.clearCachedCatalog(cleanId);
  }

  async getCachedCatalog(
    sourceId: string,
    expectedFingerprint?: string
  ): Promise<CachedBookSourceCatalog | null> {
    const cacheKey = this.getCatalogCacheKey(sourceId);
    try {
      const raw = await this.storage.getItem(cacheKey);
      if (!raw) {
        this.verifiedCatalogs.delete(cacheKey);
        return null;
      }
      if (this.verifiedCatalogs.get(cacheKey) === raw) {
        const snapshot = JSON.parse(raw) as CachedBookSourceCatalog;
        return expectedFingerprint === undefined || snapshot.scopeFingerprint === expectedFingerprint
          ? snapshot : null;
      }
      this.verifiedCatalogs.delete(cacheKey);
      const parsed: unknown = JSON.parse(raw);
      const validated = await validateCachedCatalog(parsed);
      if (!validated.success) {
        return null;
      }
      if (
        expectedFingerprint !== undefined &&
        validated.data.scopeFingerprint !== expectedFingerprint
      ) {
        return null;
      }
      if (validated.data.sourceId !== sourceId.trim()) return null;
      // 有字段需要规范化的旧缓存保留完整校验流程。
      if (raw.length <= 800_000 && JSON.stringify(validated.data) === raw) this.rememberCatalog(cacheKey, raw);
      return validated.data;
    } catch {
      return null;
    }
  }

  async saveCachedCatalog(entry: CachedBookSourceCatalog): Promise<void> {
    const validated = CachedBookSourceCatalogSchema.safeParse(entry);
    if (!validated.success) {
      throw new Error(
        `保存书源目录缓存失败（结构校验未通过）：${formatZodIssuesSafely(validated.error.issues)}`
      );
    }
    const cacheKey = this.getCatalogCacheKey(validated.data.sourceId);
    try {
      const raw = JSON.stringify(validated.data);
      await this.storage.setItem(cacheKey, raw);
      this.rememberCatalog(cacheKey, raw);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`写入书源目录缓存失败：${detail}`);
    }
  }

  async clearCachedCatalog(sourceId: string): Promise<void> {
    const cacheKey = this.getCatalogCacheKey(sourceId);
    try {
      await this.storage.removeItem(cacheKey);
      this.verifiedCatalogs.delete(cacheKey);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`清理书源目录缓存失败：${detail}`);
    }
  }

  async hasSeededDefaultSource(): Promise<boolean> {
    try {
      const raw = await this.storage.getItem(DEFAULT_SOURCE_SEEDED_KEY);
      return Boolean(raw && raw.trim().length > 0);
    } catch {
      return false;
    }
  }

  async getSeededDefaultSourceUrl(): Promise<string | null> {
    try {
      const raw = await this.storage.getItem(DEFAULT_SOURCE_SEEDED_KEY);
      const trimmed = raw?.trim() ?? '';
      return trimmed.length > 0 ? trimmed : null;
    } catch {
      return null;
    }
  }

  async markDefaultSourceSeeded(seededUrl?: string): Promise<void> {
    try {
      const marker = seededUrl?.trim() || '1';
      await this.storage.setItem(DEFAULT_SOURCE_SEEDED_KEY, marker);
    } catch {
      // ignore storage write error for non-critical seed marker
    }
  }
}
