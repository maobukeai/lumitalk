/**
 * 晴语（LumiTalk）v2.0 应用层共享辅助工具与依赖契约
 *
 * 统一规范：
 * - 所有发奖操作均通过 `applyRewardInTransaction` 在单事务内严格执行 4 步幂等发奖契约：
 *   1. 写业务表（由调用方在进入本函数前完成）
 *   2. 纯领域本地计算奖励（`calculateReward`）
 *   3. 原子抢占 `reward_events`（`tryInsertRewardEvent`）
 *   4. 仅首次抢占成功时写入 `xp_ledger`（`insertXpLedgerEntries`）
 * - 所有网络请求与用户确认必须发生在事务之外。
 */

import type { ComputedReward, RewardGrant } from '../domain/growthEngine';
import type {
  EndpointConfig,
  IsoUtcString,
  LocalDateString,
  VoiceTransport,
  XpLedgerEntry,
} from '../domain/types';
import { OpenAICompatibleProvider } from '../infrastructure/ai/openaiProvider';
import type { LLMProvider, OfflineCoach } from '../ports/coach';
import type { AppRepository, TransactionRepository } from '../ports/repository';
import type { EndpointConfigStore, SecretStore } from '../ports/secretStore';
import type { VoiceProvider } from '../ports/voiceProvider';

export type ClockFn = () => Date;
export type IdGeneratorFn = (prefix: string) => string;

export interface VoiceProviderResolution {
  provider: VoiceProvider;
  endpointId: string | null;
}

export type VoiceProviderResolver = (options: {
  requestedTransport?: VoiceTransport;
  activeEndpoint: EndpointConfig | null;
  apiKey: string | null;
}) => Promise<VoiceProviderResolution> | VoiceProviderResolution;

export interface AppServiceDeps {
  /** Interactive AI requires a real provider. Legacy offline exercises are separate. */
  requireConnectedAI?: boolean;
  voiceRuntime?: { platform: 'ios' | 'android' | 'web'; nativeSupportsPcmStreaming: boolean };
  repository: AppRepository;
  secretStore: SecretStore;
  endpointConfigStore: EndpointConfigStore;
  offlineCoach: OfflineCoach;
  createLLMProvider?: (
    config: EndpointConfig,
    apiKey: string | null
  ) => LLMProvider;
  resolveVoiceProvider?: VoiceProviderResolver;
  clock?: ClockFn;
  idGenerator?: IdGeneratorFn;
}

export interface RewardSettlement {
  awarded: boolean;
  eventKey: string | null;
  grants: RewardGrant[];
  totalXp: number;
}

let idSequenceCounter = 0;

/** 默认唯一 ID 生成器（仅含平台安全字符，兼容 SQLite/IndexedDB/SecureStore） */
export function defaultIdGenerator(prefix: string): string {
  idSequenceCounter = (idSequenceCounter + 1) % 1_000_000;
  const cleanPrefix = prefix
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .replace(/-+/g, '-');
  const rand = Math.random().toString(36).slice(2, 8);
  const seq = idSequenceCounter.toString(36).padStart(2, '0');
  return `${cleanPrefix || 'id'}-${Date.now().toString(36)}-${seq}-${rand}`;
}

/** 格式化本地自然日 YYYY-MM-DD */
export function formatLocalDate(date: Date): LocalDateString {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 格式化 ISO-8601 UTC 时间戳 */
export function formatIsoUtc(date: Date): IsoUtcString {
  return date.toISOString();
}

export function getTodayLocalDate(clock: ClockFn = () => new Date()): LocalDateString {
  return formatLocalDate(clock());
}

export function getNowIsoUtc(clock: ClockFn = () => new Date()): IsoUtcString {
  return formatIsoUtc(clock());
}

export function extractErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message.trim();
  }
  return typeof err === 'string' && err.trim().length > 0
    ? err.trim()
    : '操作失败，请稍后重试';
}

/**
 * 统一 4 步幂等发奖契约的后两步（须在 `runInTransaction` 且业务表写入后调用）：
 * 3. `tryInsertRewardEvent` 原子抢占事件键
 * 4. 仅首次抢占成功时写入 `xp_ledger`
 */
export async function applyRewardInTransaction(
  tx: TransactionRepository,
  reward: ComputedReward | null,
  createdAt: IsoUtcString,
  idGenerator: IdGeneratorFn = defaultIdGenerator
): Promise<RewardSettlement> {
  if (!reward || reward.grants.length === 0) {
    return {
      awarded: false,
      eventKey: null,
      grants: [],
      totalXp: 0,
    };
  }

  const claimed = await tx.growthRepo.tryInsertRewardEvent({
    eventKey: reward.eventKey,
    sourceType: reward.sourceType,
    sourceId: reward.sourceId,
    createdAt,
  });

  if (!claimed) {
    return {
      awarded: false,
      eventKey: reward.eventKey,
      grants: [],
      totalXp: 0,
    };
  }

  const ledgerEntries: XpLedgerEntry[] = reward.grants.map((grant) => ({
    id: idGenerator('xp'),
    eventKey: reward.eventKey,
    dimension: grant.dimension,
    delta: grant.delta,
  }));

  await tx.growthRepo.insertXpLedgerEntries(ledgerEntries);

  const totalXp = reward.grants.reduce((sum, grant) => sum + grant.delta, 0);
  return {
    awarded: true,
    eventKey: reward.eventKey,
    grants: [...reward.grants],
    totalXp,
  };
}

export interface ActiveLLMResolution {
  endpoint: EndpointConfig;
  provider: LLMProvider;
}

/** 解析当前激活且凭据就绪的在线文字 LLMProvider（不可用时返回 null，交由上层优雅降级离线） */
export async function resolveActiveLLMProvider(
  deps: Pick<AppServiceDeps, 'endpointConfigStore' | 'secretStore' | 'createLLMProvider'>
): Promise<ActiveLLMResolution | null> {
  const endpoint = await deps.endpointConfigStore.getActiveEndpoint();
  if (!endpoint) {
    return null;
  }

  const apiKey = await deps.secretStore.getApiKey(endpoint.id);
  if (endpoint.requiresApiKey && (!apiKey || apiKey.trim().length === 0)) {
    return null;
  }

  const factory =
    deps.createLLMProvider ??
    ((cfg: EndpointConfig, key: string | null) =>
      new OpenAICompatibleProvider({
        id: cfg.id,
        baseUrl: cfg.baseUrl,
        model: cfg.model,
        apiKey: key,
        requiresApiKey: cfg.requiresApiKey,
      }));

  return {
    endpoint,
    provider: factory(endpoint, apiKey),
  };
}
