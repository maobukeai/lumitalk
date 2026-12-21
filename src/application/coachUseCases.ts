/**
 * 晴语（LumiTalk）v2.0 文字对练（Roleplay）与知识库军师（Advisor）应用用例
 *
 * 核心安全与领域红线：
 * - 所有网络请求均在事务外执行；
 * - 对练复盘强制经 `validateRewriteOriginals` 核验所有 `rewrites[].original` 真实来自用户发言，绝不持久化虚构原句；
 * - 对练 XP 仅由 `calculateReward({ type: 'roleplay_review', ... })` 本地四项评分换算，绝不信任外部 XP；
 * - 军师外发自动检索本地知识库 Top-3 注入，且人物背景严格仅使用用户预览并确认过的 `confirmedProfileSummary` 快照（<= 400 字），严禁私自读取完整人际档案外发。
 */

import { z } from 'zod';
import { COACH_PRESETS, type RoleplayPreset } from '../content/coachPresets';
import { SCENARIOS, type ScenarioPack } from '../content/scenarios';
import { MAX_PROFILE_DRAFT_LENGTH } from '../domain/careEngine';
import {
  extractSentenceBoundarySnippet,
  isMeaningfulUtterance,
  validateRewriteOriginals,
} from '../domain/coachEngine';
import { calculateReward } from '../domain/growthEngine';
import { onlineReference, verifyTextDelivery, type TextDelivery } from './textReference';
import { sanitizeTextForExternal, searchKnowledge } from '../domain/knowledgeEngine';
import {
  AdvisorResultSchema,
  CoachMessageSchema,
  CoachSessionSchema,
  DynamicScenarioTurnSchema,
  RoleplayReviewSchema,
} from '../domain/schemas';
import {
  DIMENSION_META,
  type AdvisorResult,
  type CoachMessage,
  type CoachSession,
  type CoachSessionMode,
  type ContentGenerationSource,
  type Dimension,
  type DynamicScenarioTurn,
  type EndpointConfig,
  type KnowledgeItem,
  type RoleplayReview,
  type ScenarioOptionQuality,
} from '../domain/types';
import {
  LocalOfflineCoach,
  type OfflineReviewKnowledgeCandidate,
  type OfflineReviewOptions,
} from '../infrastructure/ai/offlineCoach';
import {
  LLMProviderError,
  OpenAICompatibleProvider,
} from '../infrastructure/ai/openaiProvider';
import {
  buildAdvisorMessages,
  buildDynamicScenarioTurnMessages,
  buildRoleplayReviewMessages,
  buildRoleplaySystemPrompt,
} from '../infrastructure/ai/prompts';
import type {
  AdvisorInput,
  AdvisorKnowledgeSnippet,
  DialogueTurn,
  DynamicScenarioInput,
  LLMMessage,
  LLMProvider,
  OfflineCoach,
} from '../ports/coach';
import {
  applyRewardInTransaction,
  defaultIdGenerator,
  extractErrorMessage,
  getNowIsoUtc,
  resolveActiveLLMProvider,
  type AppServiceDeps,
  type RewardSettlement,
} from './helpers';

export const MAX_ADVISOR_QUESTION_LENGTH = 4000;
export const MAX_ROLEPLAY_MESSAGE_LENGTH = 2000;
export const MAX_COACH_MESSAGE_CONTENT_LENGTH = 8000;

export class StaleCoachRequestError extends Error {
  readonly code = 'COACH_REQUEST_STALE';

  constructor(
    message = 'COACH_REQUEST_STALE: 数据集已切换或请求已中止，已丢弃过期回复'
  ) {
    super(message);
    this.name = 'StaleCoachRequestError';
  }
}

function assertCoachRequestCurrent(
  signal?: AbortSignal,
  isEpochCurrent?: () => boolean
): void {
  if (signal?.aborted || (isEpochCurrent && !isEpochCurrent())) {
    throw new StaleCoachRequestError();
  }
}

export interface StartRoleplaySessionInput {
  approval?: TextDelivery;
  presetId: string;
  focusCardId?: string | null;
  title?: string;
  preferOffline?: boolean;
  id?: string;
  signal?: AbortSignal;
  isEpochCurrent?: () => boolean;
}

export interface StartRoleplaySessionResult {
  session: CoachSession;
  messages: CoachMessage[];
}

export interface SendRoleplayMessageInput {
  sessionId: string;
  content: string;
  turnId?: string;
  fallbackToOfflineOnError?: boolean;
  /** 仅在用户显式确认将当前会话切换到指定在线端点 ID 时传入；默认严格沿用建连时锁定的 session.endpointId */
  allowEndpointSwitchTo?: string;
  signal?: AbortSignal;
  isEpochCurrent?: () => boolean;
}

export interface RoleplayAssistantStructuredMeta {
  source: ContentGenerationSource;
  citedKnowledgeIds: string[];
  fallbackReason: string | null;
  containsLocalOnly?: boolean;
}

export interface SendRoleplayMessageResult {
  userMessage: CoachMessage;
  assistantMessage: CoachMessage;
  usedOfflineFallback: boolean;
  fallbackReason?: string;
  endpointLockedNotice?: string;
  source: ContentGenerationSource;
  citedKnowledgeIds: string[];
}

export interface FinishRoleplaySessionInput {
  sessionId: string;
  preferOffline?: boolean;
  /** 仅在用户显式确认将当前会话复盘切换到指定在线端点 ID 时传入；默认严格沿用建连时锁定的 session.endpointId */
  allowEndpointSwitchTo?: string;
  signal?: AbortSignal;
  isEpochCurrent?: () => boolean;
}

export interface FinishRoleplaySessionResult {
  session: CoachSession;
  review: RoleplayReview | null;
  invalidRewriteCount: number;
  xpEarned: number;
  reward: RewardSettlement | null;
  noUserUtterance?: boolean;
  usedOfflineFallback: boolean;
  fallbackReason?: string;
  endpointLockedNotice?: string;
}

export interface RequestAdvisorReplyInput {
  approval?: TextDelivery;
  question: string;
  intent?: string;
  profileId?: string | null;
  /** 仅接受用户在 UI 预览并显式确认后的脱敏人物摘要快照（<= 400 字）；未确认时必须传 null/undefined */
  confirmedProfileSummary?: string | null;
  preferOffline?: boolean;
  topK?: number;
  signal?: AbortSignal;
  isEpochCurrent?: () => boolean;
}

export interface RequestAdvisorReplyResult {
  session: CoachSession;
  result: AdvisorResult;
  retrievedSnippets: AdvisorKnowledgeSnippet[];
  usedOfflineFallback: boolean;
  fallbackReason?: string;
}

export interface GenerateDynamicScenarioTurnInput {
  /** In connected mode the user selects one reference before sending. */
  sourceCardId?: string;
  confirmedService?: { id: string; model: string; baseUrl: string };
  /** 内置情景包 ID（如 sc-charm-1），或自定义情景标识 */
  scenarioId?: string;
  /** 自定义情景标题（未传时按 scenarioId 从内置 SCENARIOS 解析） */
  scenarioTitle?: string;
  /** 自定义情景背景（未传时按 scenarioId 从内置 SCENARIOS 解析） */
  customContext?: string;
  /** 当前已选历史路径 */
  historyTurns: DialogueTurn[];
  /** 目标维度（未传时按 scenarioId 推断，默认 empathy） */
  dimension?: Dimension;
  /** 下一回合序号（可选，默认基于 historyTurns 推断） */
  nextRoundIndex?: number;
  /** 是否强制走离线规则 */
  preferOffline?: boolean;
  /** 检索个人知识库条数（限制在 2–3，默认 3） */
  topK?: number;
  signal?: AbortSignal;
}

export interface GenerateDynamicScenarioTurnResult {
  turn: DynamicScenarioTurn;
  retrievedSnippets: AdvisorKnowledgeSnippet[];
  usedOfflineFallback: boolean;
  fallbackReason?: string;
}

export interface CoachUseCases {
  clearTextConsent?(): void;
  listCoachSessions(mode?: CoachSessionMode): Promise<CoachSession[]>;
  listSessionMessages(sessionId: string): Promise<CoachMessage[]>;
  startRoleplaySession(
    input: StartRoleplaySessionInput
  ): Promise<StartRoleplaySessionResult>;
  sendRoleplayMessage(
    input: SendRoleplayMessageInput
  ): Promise<SendRoleplayMessageResult>;
  finishRoleplaySession(
    input: FinishRoleplaySessionInput
  ): Promise<FinishRoleplaySessionResult>;
  requestAdvisorReply(
    input: RequestAdvisorReplyInput
  ): Promise<RequestAdvisorReplyResult>;
  generateDynamicScenarioTurn(
    input: GenerateDynamicScenarioTurnInput
  ): Promise<GenerateDynamicScenarioTurnResult>;
}

const PRESET_BY_ID = new Map<string, RoleplayPreset>(
  COACH_PRESETS.map((preset) => [preset.id, preset])
);

const SCENARIO_BY_ID = new Map<string, ScenarioPack>(
  SCENARIOS.map((pack) => [pack.id, pack])
);

const REQUIRED_SCENARIO_QUALITIES: readonly ScenarioOptionQuality[] = [
  'optimal',
  'good',
  'risky',
];

type KnowledgeAwareOfflineCoach = OfflineCoach & {
  replyRoleplay(
    presetId: string,
    history: DialogueTurn[],
    userInput: string,
    knowledgeSnippets?: AdvisorKnowledgeSnippet[]
  ): Promise<string>;
  reviewRoleplay(
    presetId: string,
    history: DialogueTurn[],
    options?: OfflineReviewOptions
  ): Promise<RoleplayReview>;
};

function toDialogueTurns(messages: readonly CoachMessage[]): DialogueTurn[] {
  return messages.map((msg) => ({
    turnId: msg.turnId,
    role: msg.role,
    content: msg.content,
    createdAt: msg.createdAt,
  }));
}

function normalizeConfirmedSummary(summary?: string | null): string | null {
  if (!summary) return null;
  const trimmed = summary.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length <= MAX_PROFILE_DRAFT_LENGTH) {
    return trimmed;
  }
  return `${trimmed.slice(0, MAX_PROFILE_DRAFT_LENGTH - 1)}…`;
}

function toKnowledgeSnippets(
  items: readonly KnowledgeItem[]
): AdvisorKnowledgeSnippet[] {
  return items.map((item) => ({
    id: item.id,
    title: item.title,
    mantra: item.mantra,
    summary: item.summary,
    coreMechanism: item.coreMechanism,
  }));
}

/** Build context only after the caller has selected the permitted source. */
function onlineSnippetsFor(items: readonly KnowledgeItem[]): AdvisorKnowledgeSnippet[] {
  return filterOnlineSafeKnowledge(items).map(onlineReference);
}

/** 在线模型外发前强制过滤掉标记为「只在本机使用（localOnly: true）」的个人知识卡片 */
function filterOnlineSafeKnowledge(
  items: readonly KnowledgeItem[]
): KnowledgeItem[] {
  return items.filter((item) => item.localOnly !== true);
}

interface LocalOnlyKnowledgeIndex {
  idSet: Set<string>;
  items: KnowledgeItem[];
}

function collectLocalOnlyKnowledge(
  items: readonly KnowledgeItem[]
): LocalOnlyKnowledgeIndex {
  const localOnlyItems = items.filter((item) => item.localOnly === true);
  return {
    idSet: new Set(localOnlyItems.map((item) => item.id)),
    items: localOnlyItems,
  };
}

function extractStructuredLocalOnlyMeta(
  structured: CoachMessage['structured']
): {
  containsLocalOnly: boolean;
  citedKnowledgeIds: string[];
} {
  if (!structured || typeof structured !== 'object' || Array.isArray(structured)) {
    return { containsLocalOnly: false, citedKnowledgeIds: [] };
  }
  const record = structured as Record<string, unknown>;
  const containsLocalOnly = record.containsLocalOnly === true;
  const citedKnowledgeIds = Array.isArray(record.citedKnowledgeIds)
    ? record.citedKnowledgeIds.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0
      )
    : [];
  return { containsLocalOnly, citedKnowledgeIds };
}

function contentMentionsLocalOnlyCard(
  content: string,
  localOnlyItems: readonly KnowledgeItem[],
  role: 'user' | 'assistant'
): boolean {
  if (!content || localOnlyItems.length === 0) {
    return false;
  }
  const minMantraLen = role === 'assistant' ? 4 : 6;
  for (const item of localOnlyItems) {
    const id = item.id.trim();
    if (id.length > 0 && content.includes(id)) {
      return true;
    }
    const title = item.title.trim();
    if (title.length >= 2 && content.includes(`《${title}》`)) {
      return true;
    }
    const mantra = item.mantra.trim();
    if (mantra.length >= minMantraLen) {
      if (content.includes(mantra)) {
        return true;
      }
      if (mantra.length > 26) {
        const prefix26 = mantra.slice(0, 26);
        if (content.includes(prefix26)) {
          return true;
        }
      }
    }
  }
  return false;
}

function isCoachMessageLocalOnlyTainted(
  msg: CoachMessage,
  localOnly: LocalOnlyKnowledgeIndex
): boolean {
  const meta = extractStructuredLocalOnlyMeta(msg.structured);
  if (meta.containsLocalOnly) {
    return true;
  }
  if (meta.citedKnowledgeIds.some((id) => localOnly.idSet.has(id))) {
    return true;
  }
  if (
    msg.role === 'assistant' &&
    contentMentionsLocalOnlyCard(msg.content, localOnly.items, 'assistant')
  ) {
    return true;
  }
  return false;
}

function isDialogueTurnLocalOnlyTainted(
  turn: DialogueTurn,
  localOnly: LocalOnlyKnowledgeIndex
): boolean {
  const record = turn as unknown as Record<string, unknown>;
  if (record.containsLocalOnly === true) {
    return true;
  }
  if (
    Array.isArray(record.citedKnowledgeIds) &&
    record.citedKnowledgeIds.some(
      (id) => typeof id === 'string' && localOnly.idSet.has(id)
    )
  ) {
    return true;
  }
  return contentMentionsLocalOnlyCard(turn.content, localOnly.items, turn.role);
}

const MAX_REVIEW_REWRITE_ORIGINAL_LEN = 440;
const MAX_REVIEW_REWRITE_IMPROVED_LEN = 460;
const MAX_REVIEW_REWRITE_REASON_LEN = 400;
const MAX_REVIEW_TEXT_LEN = 400;
const DEFAULT_REVIEW_HIGHLIGHT =
  '完成了本轮沟通演练，保持了基本互动秩序与表达节奏。';

function clampReviewScoreValue(value: unknown): unknown {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return value;
  }
  return Math.max(1, Math.min(5, Math.round(value)));
}

function normalizeRoleplayReviewCandidate(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return raw;
  }
  const out: Record<string, unknown> = { ...(raw as Record<string, unknown>) };

  if (out.scores && typeof out.scores === 'object' && !Array.isArray(out.scores)) {
    const s = { ...(out.scores as Record<string, unknown>) };
    s.empathy = clampReviewScoreValue(s.empathy);
    s.relaxation = clampReviewScoreValue(s.relaxation);
    s.clarity = clampReviewScoreValue(s.clarity);
    s.boundary = clampReviewScoreValue(s.boundary);
    out.scores = s;
  }

  if (Array.isArray(out.highlights)) {
    const normalizedHighlights = out.highlights
      .filter((item): item is string => typeof item === 'string')
      .map((item) =>
        extractSentenceBoundarySnippet(item, MAX_REVIEW_TEXT_LEN, {
          appendEllipsis: true,
        })
      )
      .filter((item) => item.length > 0)
      .slice(0, 6);
    out.highlights =
      normalizedHighlights.length > 0
        ? normalizedHighlights
        : [DEFAULT_REVIEW_HIGHLIGHT];
  }

  if (Array.isArray(out.rewrites)) {
    out.rewrites = out.rewrites
      .map((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          return item;
        }
        const r = { ...(item as Record<string, unknown>) };
        if (typeof r.original === 'string') {
          r.original = extractSentenceBoundarySnippet(
            r.original,
            MAX_REVIEW_REWRITE_ORIGINAL_LEN,
            { appendEllipsis: false }
          );
        }
        if (typeof r.improved === 'string') {
          r.improved = extractSentenceBoundarySnippet(
            r.improved,
            MAX_REVIEW_REWRITE_IMPROVED_LEN,
            { appendEllipsis: true }
          );
        }
        if (typeof r.reason === 'string') {
          r.reason = extractSentenceBoundarySnippet(
            r.reason,
            MAX_REVIEW_REWRITE_REASON_LEN,
            { appendEllipsis: true }
          );
        }
        return r;
      })
      .filter((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          return true;
        }
        const r = item as Record<string, unknown>;
        if (
          typeof r.original === 'string' &&
          typeof r.improved === 'string' &&
          typeof r.reason === 'string'
        ) {
          return (
            r.original.trim().length > 0 &&
            r.improved.trim().length > 0 &&
            r.reason.trim().length > 0
          );
        }
        return true;
      })
      .slice(0, 5);
  }

  if (typeof out.recommendedReason === 'string') {
    const safeReason = extractSentenceBoundarySnippet(
      out.recommendedReason,
      MAX_REVIEW_TEXT_LEN,
      { appendEllipsis: true }
    );
    out.recommendedReason = safeReason.length > 0 ? safeReason : null;
  }

  if (typeof out.fallbackReason === 'string') {
    const safeFallback = extractSentenceBoundarySnippet(
      out.fallbackReason,
      MAX_REVIEW_TEXT_LEN,
      { appendEllipsis: true }
    );
    out.fallbackReason = safeFallback.length > 0 ? safeFallback : null;
  }

  return out;
}

export const NormalizedRoleplayReviewSchema = z.preprocess(
  normalizeRoleplayReviewCandidate,
  RoleplayReviewSchema
) as unknown as z.ZodType<RoleplayReview>;

const HTTP_STATUS_IN_ERROR_REGEX =
  /\b(400|401|403|404|408|422|429|500|502|503|504)\b/;

/**
 * 将在线模型异常归一为干净的公开中文错误分类，严禁将原始第三方错误响应体或敏感凭证落库/写入备份 JSON。
 */
function toSafeChineseFallbackReason(
  err: unknown,
  defaultReason: string
): string {
  if (err instanceof z.ZodError) {
    return defaultReason;
  }

  if (err instanceof LLMProviderError) {
    const statusCode = err.info.statusCode;
    const statusTag =
      typeof statusCode === 'number' && statusCode >= 400 && statusCode <= 599
        ? `（HTTP ${statusCode}）`
        : '';
    switch (err.info.code) {
      case 'UNAUTHORIZED':
        return `在线接口鉴权失败${statusTag}，已自动切换本地离线模式，请检查 API Key 配置。`;
      case 'RATE_LIMITED':
        return `在线接口请求频率超限或额度已满${statusTag || '（HTTP 429）'}，已自动切换本地离线模式。`;
      case 'TIMEOUT':
        return `在线模型请求超时${statusTag}，已自动切换本地离线模式。`;
      case 'BAD_REQUEST':
        return `在线模型请求参数或模型配置不被接受${statusTag}，已自动切换本地离线模式。`;
      case 'INVALID_RESPONSE':
        return '在线模型返回内容格式异常，已自动切换本地离线模式。';
      case 'NETWORK_ERROR':
        return `远端 AI 服务暂时不可用或网络连接失败${statusTag}，已自动切换本地离线模式。`;
      default:
        return defaultReason;
    }
  }

  const rawMessage = extractErrorMessage(err);
  const statusMatch = HTTP_STATUS_IN_ERROR_REGEX.exec(rawMessage);
  const statusCode = statusMatch?.[1];
  const lower = rawMessage.toLowerCase();

  if (
    statusCode === '401' ||
    statusCode === '403' ||
    /unauthorized|forbidden|鉴权|密钥/.test(lower)
  ) {
    return `在线接口鉴权失败${statusCode ? `（HTTP ${statusCode}）` : ''}，已自动切换本地离线模式，请检查 API Key 配置。`;
  }
  if (
    statusCode === '429' ||
    /rate.?limit|频率|限流|配额/.test(lower)
  ) {
    return '在线接口请求频率超限或额度已满（HTTP 429），已自动切换本地离线模式。';
  }
  if (
    statusCode === '408' ||
    statusCode === '504' ||
    /timeout|timed?\s*out|超时/.test(lower)
  ) {
    return `在线模型请求超时${statusCode ? `（HTTP ${statusCode}）` : ''}，已自动切换本地离线模式。`;
  }
  if (
    statusCode === '500' ||
    statusCode === '502' ||
    statusCode === '503' ||
    /service unavailable|bad gateway|暂时不可用/.test(lower)
  ) {
    return `远端 AI 服务暂时不可用${statusCode ? `（HTTP ${statusCode}）` : ''}，已自动切换本地离线模式。`;
  }
  if (
    statusCode === '400' ||
    statusCode === '404' ||
    statusCode === '422' ||
    /bad request/.test(lower)
  ) {
    return `在线模型请求参数或模型配置不被接受${statusCode ? `（HTTP ${statusCode}）` : ''}，已自动切换本地离线模式。`;
  }
  if (/network|fetch|econn|enotfound|网络/.test(lower)) {
    return '在线网络连接失败，已自动切换本地离线模式。';
  }
  if (/abort|cancel|取消/.test(lower)) {
    return '在线模型请求已中止，已自动切换本地离线模式。';
  }
  if (/json|schema|格式/.test(lower)) {
    return '在线模型返回内容格式异常，已自动切换本地离线模式。';
  }

  return defaultReason;
}

function buildSafeFallbackReview(fallbackReason: string): RoleplayReview {
  return RoleplayReviewSchema.parse({
    scores: {
      empathy: 3,
      relaxation: 3,
      clarity: 3,
      boundary: 3,
    },
    highlights: [DEFAULT_REVIEW_HIGHLIGHT],
    rewrites: [],
    recommendedKnowledgeId: null,
    recommendedReason: null,
    source: 'offline_rule',
    fallbackReason: extractSentenceBoundarySnippet(
      fallbackReason,
      MAX_REVIEW_TEXT_LEN,
      { appendEllipsis: true }
    ),
  });
}

function selectRoleplayKnowledgeSnippets(
  knowledgePool: readonly KnowledgeItem[],
  content: string,
  preset?: RoleplayPreset
): AdvisorKnowledgeSnippet[] {
  const combinedKnowledgeQuery = [content, preset?.title, preset?.tag]
    .filter(Boolean)
    .join(' ');
  const combinedHits = searchKnowledge(
    knowledgePool,
    combinedKnowledgeQuery,
    2
  );
  const directUserHits = searchKnowledge(knowledgePool, content, 2);
  const topDirectUserCard = directUserHits.find(
    (hit) => hit.item.source === 'user'
  );

  const selectedKnowledgeItems: KnowledgeItem[] = [];
  const seenKnowledgeIds = new Set<string>();
  if (topDirectUserCard) {
    selectedKnowledgeItems.push(topDirectUserCard.item);
    seenKnowledgeIds.add(topDirectUserCard.item.id);
  }
  for (const hit of combinedHits) {
    if (selectedKnowledgeItems.length >= 2) break;
    if (!seenKnowledgeIds.has(hit.item.id)) {
      selectedKnowledgeItems.push(hit.item);
      seenKnowledgeIds.add(hit.item.id);
    }
  }

  return toKnowledgeSnippets(selectedKnowledgeItems);
}

function selectReviewKnowledgeCatalog(
  knowledgePool: readonly KnowledgeItem[],
  transcriptQuery: string,
  limit = 12
): {
  hits: ReturnType<typeof searchKnowledge>;
  catalogItems: KnowledgeItem[];
} {
  const hits = searchKnowledge(knowledgePool, transcriptQuery, limit);
  const catalogItems: KnowledgeItem[] = hits.map((hit) => hit.item);
  if (catalogItems.length < limit) {
    const seenIds = new Set(catalogItems.map((item) => item.id));
    for (const item of knowledgePool) {
      if (!seenIds.has(item.id)) {
        catalogItems.push(item);
        seenIds.add(item.id);
        if (catalogItems.length >= limit) break;
      }
    }
  }
  return { hits, catalogItems };
}

function selectDynamicScenarioSnippets(
  knowledgePool: readonly KnowledgeItem[],
  searchQuery: string,
  dimension: Dimension,
  topK: number
): AdvisorKnowledgeSnippet[] {
  const hits = searchKnowledge(knowledgePool, searchQuery, topK);
  const selectedItems: KnowledgeItem[] = hits.map((hit) => hit.item);
  if (selectedItems.length < topK) {
    const seenIds = new Set(selectedItems.map((item) => item.id));
    const sameDimCandidates = knowledgePool
      .filter((item) => item.dimension === dimension && !seenIds.has(item.id))
      .sort((a, b) => {
        if (a.source !== b.source) return a.source === 'user' ? -1 : 1;
        return a.id.localeCompare(b.id);
      });
    for (const item of sameDimCandidates) {
      selectedItems.push(item);
      seenIds.add(item.id);
      if (selectedItems.length >= topK) break;
    }
  }
  return toKnowledgeSnippets(selectedItems);
}

function createLLMForEndpoint(
  deps: Pick<AppServiceDeps, 'createLLMProvider'>,
  endpoint: EndpointConfig,
  apiKey: string | null
): LLMProvider {
  if (deps.createLLMProvider) {
    return deps.createLLMProvider(endpoint, apiKey);
  }
  return new OpenAICompatibleProvider({
    id: endpoint.id,
    baseUrl: endpoint.baseUrl,
    model: endpoint.model,
    apiKey,
    requiresApiKey: endpoint.requiresApiKey,
  });
}

type RoleplayLLMResolution =
  | {
      ok: true;
      endpoint: EndpointConfig;
      provider: LLMProvider;
      endpointLockedNotice?: string;
      switchedEndpointId?: string;
    }
  | {
      ok: false;
      fallbackReason: string;
    };

const LOCKED_ENDPOINT_UNAVAILABLE_REASON =
  '原会话锁定端点已不可用，已切换本地离线以防对话历史跨服务外发。';

async function resolveRoleplaySessionLLM(
  deps: Pick<
    AppServiceDeps,
    'endpointConfigStore' | 'secretStore' | 'createLLMProvider'
  >,
  session: CoachSession,
  allowEndpointSwitchTo?: string
): Promise<RoleplayLLMResolution> {
  const requestedSwitchId = allowEndpointSwitchTo?.trim() || null;

  if (requestedSwitchId) {
    const targetEndpoint =
      await deps.endpointConfigStore.getEndpoint(requestedSwitchId);
    if (!targetEndpoint) {
      return {
        ok: false,
        fallbackReason: LOCKED_ENDPOINT_UNAVAILABLE_REASON,
      };
    }
    const targetApiKey = await deps.secretStore.getApiKey(targetEndpoint.id);
    if (
      targetEndpoint.requiresApiKey &&
      (!targetApiKey || targetApiKey.trim().length === 0)
    ) {
      return {
        ok: false,
        fallbackReason: LOCKED_ENDPOINT_UNAVAILABLE_REASON,
      };
    }
    return {
      ok: true,
      endpoint: targetEndpoint,
      provider: createLLMForEndpoint(deps, targetEndpoint, targetApiKey),
      switchedEndpointId: targetEndpoint.id,
    };
  }

  const lockedEndpointId = session.endpointId?.trim() || null;
  if (!lockedEndpointId) {
    return {
      ok: false,
      fallbackReason: LOCKED_ENDPOINT_UNAVAILABLE_REASON,
    };
  }

  const [lockedEndpoint, currentActiveEndpoint] = await Promise.all([
    deps.endpointConfigStore.getEndpoint(lockedEndpointId),
    deps.endpointConfigStore.getActiveEndpoint(),
  ]);

  if (!lockedEndpoint) {
    return {
      ok: false,
      fallbackReason: LOCKED_ENDPOINT_UNAVAILABLE_REASON,
    };
  }

  const lockedApiKey = await deps.secretStore.getApiKey(lockedEndpoint.id);
  if (
    lockedEndpoint.requiresApiKey &&
    (!lockedApiKey || lockedApiKey.trim().length === 0)
  ) {
    return {
      ok: false,
      fallbackReason: LOCKED_ENDPOINT_UNAVAILABLE_REASON,
    };
  }

  const endpointLockedNotice =
    currentActiveEndpoint && currentActiveEndpoint.id !== lockedEndpoint.id
      ? `当前对练会话已锁定沿用建连时的「${lockedEndpoint.name}」，不会将历史对话发送到新切换的「${currentActiveEndpoint.name}」。`
      : undefined;

  return {
    ok: true,
    endpoint: lockedEndpoint,
    provider: createLLMForEndpoint(deps, lockedEndpoint, lockedApiKey),
    endpointLockedNotice,
  };
}

export function createCoachUseCases(
  deps: Pick<
    AppServiceDeps,
    | 'requireConnectedAI'
    | 'repository'
    | 'endpointConfigStore'
    | 'secretStore'
    | 'offlineCoach'
    | 'createLLMProvider'
    | 'clock'
    | 'idGenerator'
  >
): CoachUseCases {
  const clock = deps.clock ?? (() => new Date());
  const idGenerator = deps.idGenerator ?? defaultIdGenerator;

  // The text itself is only held while the approved conversation is active.
  // The endpoint URL and the approved excerpt must never enter the backup.
  let approvedChat: { sessionId: string; delivery: TextDelivery } | null = null;
  const verifyChat = (session: CoachSession, endpoint: EndpointConfig, allowed: KnowledgeItem[]) => {
    if (!deps.requireConnectedAI) return;
    const focus = allowed.find(item => item.id === session.context?.focusCardId);
    if (session.context?.focusCardId && !focus) throw new Error('本节权限已更改，请重新选书。');
    verifyTextDelivery(approvedChat?.sessionId === session.id ? approvedChat.delivery : undefined, endpoint, focus);
  };

  return {
    clearTextConsent() { approvedChat = null; },
    async listCoachSessions(mode?: CoachSessionMode): Promise<CoachSession[]> {
      return deps.repository.coachRepo.listSessions(mode);
    },

    async listSessionMessages(sessionId: string): Promise<CoachMessage[]> {
      return deps.repository.coachRepo.listMessages(sessionId);
    },

    async startRoleplaySession(
      input: StartRoleplaySessionInput
    ): Promise<StartRoleplaySessionResult> {
      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
      const preset = PRESET_BY_ID.get(input.presetId);
      const activeLlm = input.preferOffline
        ? null
        : await resolveActiveLLMProvider(deps);
      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
      const isOffline = input.preferOffline === true || activeLlm === null;

      const nowIso = getNowIsoUtc(clock);
      const sessionId = input.id?.trim() || idGenerator('rp');
      const isBookChat = input.presetId === 'read-together';
      const title = input.title?.trim() || preset?.title || (isBookChat ? '读书讨论' : '自由沟通角色扮演练习');
      const description = isBookChat
        ? '作为读书会朋友，先从选择的原文里提出一个具体问题。每次只问一件事，对照本节回应。找不到依据就说明本节未提及。'
        : preset?.desc ?? '自然交流';
      let openingText: string;
      if (deps.requireConnectedAI) {
        if (!activeLlm) throw new Error('请先连接文字 AI，再开始练习。');
        const focusId = input.focusCardId?.trim();
        const candidates = filterOnlineSafeKnowledge(await deps.repository.knowledgeRepo.listItems());
        const scope = focusId ? candidates.filter(item => item.id === focusId) :
          candidates.filter(item => item.source === 'builtin');
        if (focusId && !scope.length) throw new Error('本节尚未授权在线使用，请先调整权限或换一本书。');
        verifyTextDelivery(input.approval, activeLlm.endpoint, focusId ? scope[0] : null);
        const snippets = focusId ? onlineSnippetsFor(scope) : selectRoleplayKnowledgeSnippets(scope, title, preset);
        const system = buildRoleplaySystemPrompt({
          presetTitle: title,
          presetDesc: description,
          dimension: preset?.dimension,
          partnerPersona: preset?.personaPrompt,
          knowledgeSnippets: snippets,
        });
        assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
        openingText = (await activeLlm.provider.chat([
          { role: 'system', content: system },
          { role: 'user', content: '请以情景中的身份先开口，用一句自然的中文引出对话。不要替我回答。' },
        ], {signal:input.signal})).trim();
        if (!openingText) throw new Error('这次没有收到开场白，请重新连接。');
      } else {
        openingText = preset?.opening || '你好呀，今天想练习怎样的对话？';
      }

      const session: CoachSession = CoachSessionSchema.parse({
        id: sessionId,
        mode: 'roleplay',
        presetId: input.presetId.trim() || null,
        title,
        profileId: null,
        isOffline,
        endpointId: isOffline ? null : (activeLlm?.endpoint.id ?? null),
        context: preset || input.focusCardId
          ? {
              presetDesc: description,
              ...(preset ? { dimension: preset.dimension } : {}),
              ...(input.focusCardId ? { focusCardId: input.focusCardId } : {}),
            }
          : null,
        status: 'active',
        review: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const openingMessage: CoachMessage = CoachMessageSchema.parse({
        id: idGenerator('msg'),
        sessionId: session.id,
        turnId: idGenerator('turn-open'),
        seq: 0,
        role: 'assistant',
        content: openingText,
        structured: null,
        createdAt: nowIso,
      });

      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
      await deps.repository.runInTransaction(async (tx) => {
        assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
        await tx.coachRepo.upsertSession(session);
        await tx.coachRepo.insertMessage(openingMessage);
      });

      approvedChat = input.approval ? { sessionId: session.id, delivery: input.approval } : null;
      return {
        session,
        messages: [openingMessage],
      };
    },

    async sendRoleplayMessage(
      input: SendRoleplayMessageInput
    ): Promise<SendRoleplayMessageResult> {
      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
      const content = input.content.trim();
      if (content.length === 0) {
        throw new Error('请输入要发送的对练消息内容。');
      }
      if (content.length > MAX_ROLEPLAY_MESSAGE_LENGTH) {
        throw new Error(
          `发言内容过长（当前 ${content.length} 字），请精简至 ${MAX_ROLEPLAY_MESSAGE_LENGTH} 字以内再发送。`
        );
      }

      const session = await deps.repository.coachRepo.getSession(
        input.sessionId
      );
      if (!session || session.mode !== 'roleplay') {
        throw new Error(`找不到有效的角色扮演会话：${input.sessionId}`);
      }

      const historyBefore = await deps.repository.coachRepo.listMessages(
        session.id
      );
      const turnId = input.turnId?.trim() || idGenerator('turn');
      const userSeq =
        historyBefore.length > 0
          ? Math.max(...historyBefore.map((m) => m.seq)) + 1
          : 0;
      const userCreatedAt = getNowIsoUtc(clock);

      const userMessage: CoachMessage = CoachMessageSchema.parse({
        id: idGenerator('msg'),
        sessionId: session.id,
        turnId,
        seq: userSeq,
        role: 'user',
        content,
        structured: null,
        createdAt: userCreatedAt,
      });

      // AI 模式只在两条消息都准备好后提交，失败后保留编辑框原文，重试不产生重复用户消息。
      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
      if (!deps.requireConnectedAI) await deps.repository.runInTransaction(async (tx) => {
        assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
        await tx.coachRepo.insertMessage(userMessage);
        await tx.coachRepo.upsertSession({
          ...session,
          updatedAt: userCreatedAt,
        });
      });

      const preset = session.presetId
        ? PRESET_BY_ID.get(session.presetId)
        : undefined;
      const historyWithUser = [...historyBefore, userMessage];

      const allKnowledgeItems = await deps.repository.knowledgeRepo.listItems();
      const onlineKnowledgeItems = filterOnlineSafeKnowledge(allKnowledgeItems);
      const localOnlyKnowledge = collectLocalOnlyKnowledge(allKnowledgeItems);

      // 事务外请求在线 AI 或离线教练（严格锁定建连时的 session.endpointId，防止中途切换全局模型导致历史跨服务外发）
      let replyText = '';
      const shouldAttemptOnline =
        !session.isOffline || Boolean(input.allowEndpointSwitchTo?.trim());
      const isPureOfflineSession = !shouldAttemptOnline;
      let usedOfflineFallback = !shouldAttemptOnline;
      let fallbackReason: string | undefined;
      let endpointLockedNotice: string | undefined;
      let switchedEndpointId: string | undefined;
      let retrievedSnippets: AdvisorKnowledgeSnippet[] = [];

      if (shouldAttemptOnline) {
        const lockedLlm = await resolveRoleplaySessionLLM(
          deps,
          session,
          input.allowEndpointSwitchTo
        );
        if (lockedLlm.ok) {
          verifyChat(session, lockedLlm.endpoint, onlineKnowledgeItems);
          endpointLockedNotice = lockedLlm.endpointLockedNotice;
          switchedEndpointId = lockedLlm.switchedEndpointId;
          // 在线模式下检索前强制过滤 localOnly: true 卡片，并在组装历史前剔除任何含 localOnly 标记或引用的历史消息
          const focusId = session.context?.focusCardId;
          const scope = deps.requireConnectedAI
            ? onlineKnowledgeItems.filter(item => focusId ? item.id === focusId : item.source === 'builtin')
            : onlineKnowledgeItems;
          if (deps.requireConnectedAI && focusId && scope.length === 0) {
            throw new Error('本节权限已更改，请重新选书。');
          }
          const onlineSnippets = deps.requireConnectedAI && focusId
            ? onlineSnippetsFor(scope) : selectRoleplayKnowledgeSnippets(scope, content, preset);
          const onlineSafeHistory = historyWithUser.filter(
            (msg) => !isCoachMessageLocalOnlyTainted(msg, localOnlyKnowledge)
          );
          try {
            const systemPrompt = buildRoleplaySystemPrompt({
              presetTitle: preset?.title ?? session.title,
              presetDesc: session.presetId === 'read-together'
                ? '作为读书会朋友，继续围绕本节原文讨论。追问一个细节，不编造原文。'
                : preset?.desc ?? '日常高情商自然沟通练习',
              dimension: preset?.dimension,
              opening: preset?.opening,
              partnerPersona: preset?.personaPrompt,
              knowledgeSnippets: onlineSnippets,
            });
            const llmMessages: LLMMessage[] = [
              { role: 'system', content: systemPrompt },
              ...onlineSafeHistory.map((msg) => ({
                role: msg.role,
                content: sanitizeTextForExternal(msg.content),
              })),
            ];
            replyText = (
              await lockedLlm.provider.chat(llmMessages, {
                signal: input.signal,
              })
            ).trim();
            if (!replyText) {
              usedOfflineFallback = true;
              fallbackReason =
                '在线模型返回空回复，已自动切换离线教练接续对话。';
            } else {
              retrievedSnippets = onlineSnippets;
            }
          } catch (err) {
            assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
            if (input.fallbackToOfflineOnError === false) {
              throw err;
            }
            usedOfflineFallback = true;
            fallbackReason = toSafeChineseFallbackReason(
              err,
              '在线模型暂不可用，已自动切换离线教练接续对话。'
            );
          }
        } else {
          usedOfflineFallback = true;
          fallbackReason = lockedLlm.fallbackReason;
        }
      }

      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
      if (!replyText) {
        if (deps.requireConnectedAI) throw new Error('AI 暂未回复，输入已保留。请检查连接后重试。');
        // 隐私红线：只要会话是在线会话（!isPureOfflineSession），即使本轮超时/失败回落离线教练，也必须严格过滤 localOnly: true 卡片
        const offlineKnowledgePool = isPureOfflineSession
          ? allKnowledgeItems
          : onlineKnowledgeItems;
        retrievedSnippets = selectRoleplayKnowledgeSnippets(
          offlineKnowledgePool,
          content,
          preset
        );
        const offlineCoach = deps.offlineCoach as KnowledgeAwareOfflineCoach;
        replyText = await offlineCoach.replyRoleplay(
          session.presetId ?? 'preset-icebreak',
          toDialogueTurns(historyBefore),
          content,
          retrievedSnippets
        );
      }

      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);

      const citedKnowledgeIds = retrievedSnippets.map((s) => s.id);
      const containsLocalOnly =
        isPureOfflineSession &&
        citedKnowledgeIds.some((id) => localOnlyKnowledge.idSet.has(id));
      const source: ContentGenerationSource = usedOfflineFallback
        ? 'offline_rule'
        : 'ai';
      const structuredMeta: RoleplayAssistantStructuredMeta = {
        source,
        citedKnowledgeIds,
        fallbackReason: usedOfflineFallback ? (fallbackReason ?? null) : null,
        containsLocalOnly,
      };

      const trimmedReply = replyText.trim();
      const safeReplyContent =
        extractSentenceBoundarySnippet(
          trimmedReply,
          MAX_COACH_MESSAGE_CONTENT_LENGTH,
          { appendEllipsis: true }
        ) || trimmedReply.slice(0, MAX_COACH_MESSAGE_CONTENT_LENGTH);

      const assistantCreatedAt = getNowIsoUtc(clock);
      const assistantMessage: CoachMessage = CoachMessageSchema.parse({
        id: idGenerator('msg'),
        sessionId: session.id,
        turnId,
        seq: userSeq + 1,
        role: 'assistant',
        content: safeReplyContent,
        structured: { ...structuredMeta },
        createdAt: assistantCreatedAt,
      });

      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
      await deps.repository.runInTransaction(async (tx) => {
        assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
        const latestSession = await tx.coachRepo.getSession(session.id);
        if (!latestSession) {
          throw new StaleCoachRequestError();
        }
        if (deps.requireConnectedAI) await tx.coachRepo.insertMessage(userMessage);
        await tx.coachRepo.insertMessage(assistantMessage);
        await tx.coachRepo.upsertSession({
          ...latestSession,
          ...(switchedEndpointId
            ? { endpointId: switchedEndpointId, isOffline: false }
            : {}),
          updatedAt: assistantCreatedAt,
        });
      });

      return {
        userMessage,
        assistantMessage,
        usedOfflineFallback,
        fallbackReason,
        endpointLockedNotice,
        source,
        citedKnowledgeIds,
      };
    },

    async finishRoleplaySession(
      input: FinishRoleplaySessionInput
    ): Promise<FinishRoleplaySessionResult> {
      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
      const [session, messages, knowledgeItems] = await Promise.all([
        deps.repository.coachRepo.getSession(input.sessionId),
        deps.repository.coachRepo.listMessages(input.sessionId),
        deps.repository.knowledgeRepo.listItems(),
      ]);

      if (!session || session.mode !== 'roleplay') {
        throw new Error(`找不到有效的角色扮演会话：${input.sessionId}`);
      }

      const preset = session.presetId
        ? PRESET_BY_ID.get(session.presetId)
        : undefined;
      const dialogueTurns = toDialogueTurns(messages);
      const userUtterances = messages
        .filter((msg) => msg.role === 'user' && isMeaningfulUtterance(msg.content))
        .map((msg) => msg.content);

      // 评分防刷红线：零有效用户发言（含仅发句号/标点/单字敷衍）严禁生成评分、严禁发放 XP、严禁写入 reward_events
      if (userUtterances.length === 0) {
        const nowIso = getNowIsoUtc(clock);
        const noUtteranceReason =
          '本次对练尚未检测到有效用户发言，不生成复盘评分与成长 XP。';

        assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
        return deps.repository.runInTransaction(async (tx) => {
          assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
          const latest = await tx.coachRepo.getSession(session.id);
          if (!latest) {
            throw new Error(`角色扮演会话已不存在：${session.id}`);
          }

          const updatedSession: CoachSession = CoachSessionSchema.parse({
            ...latest,
            status: 'pending_review',
            review: null,
            updatedAt: nowIso,
          });

          await tx.coachRepo.upsertSession(updatedSession);

          return {
            session: updatedSession,
            review: null,
            invalidRewriteCount: 0,
            xpEarned: 0,
            reward: null,
            noUserUtterance: true,
            usedOfflineFallback: true,
            fallbackReason: noUtteranceReason,
          };
        });
      }

      const onlineKnowledgeItems = filterOnlineSafeKnowledge(knowledgeItems);
      const localOnlyKnowledge = collectLocalOnlyKnowledge(knowledgeItems);

      // 历史消息外发清洗：剔除任何 containsLocalOnly === true 或引用/命中 localOnly 卡片的历史消息
      const onlineSafeMessages = messages.filter(
        (msg) => !isCoachMessageLocalOnlyTainted(msg, localOnlyKnowledge)
      );
      const hasTaintedMessages = onlineSafeMessages.length < messages.length;
      const nonOpeningAssistantMessages = messages.filter(
        (msg) => msg.role === 'assistant' && msg.seq > 0
      );
      const onlineSafeNonOpeningAssistants = onlineSafeMessages.filter(
        (msg) => msg.role === 'assistant' && msg.seq > 0
      );
      const onlineSafeMeaningfulUsers = onlineSafeMessages.filter(
        (msg) => msg.role === 'user' && isMeaningfulUtterance(msg.content)
      );
      // 若整场会话与 localOnly 不可分离（纯离线含私密卡、无可用非污染上下文或全部助手回复均涉密），强制保留本地离线复盘绝不外发
      const sessionInseparableFromLocalOnly =
        hasTaintedMessages &&
        (session.isOffline ||
          onlineSafeMeaningfulUsers.length === 0 ||
          (nonOpeningAssistantMessages.length > 0 &&
            onlineSafeNonOpeningAssistants.length === 0));

      const onlineDialogueTurns = toDialogueTurns(onlineSafeMessages);
      const onlineTranscriptQuery = [
        preset?.title,
        preset?.tag,
        ...onlineDialogueTurns.map((turn) => turn.content),
      ]
        .filter(Boolean)
        .join(' ');
      const fullTranscriptQuery = [
        preset?.title,
        preset?.tag,
        ...dialogueTurns.map((turn) => turn.content),
      ]
        .filter(Boolean)
        .join(' ');

      let rawReview: RoleplayReview | null = null;
      const requestedOnline =
        input.preferOffline !== true &&
        (!session.isOffline || Boolean(input.allowEndpointSwitchTo?.trim()));
      const shouldAttemptOnline =
        requestedOnline && !sessionInseparableFromLocalOnly;
      let usedOfflineFallback = !shouldAttemptOnline;
      let fallbackReason: string | undefined =
        requestedOnline && sessionInseparableFromLocalOnly
          ? '当前会话包含仅本机使用的知识卡片记录，已强制采用本地离线复盘以防隐私外泄。'
          : undefined;
      let endpointLockedNotice: string | undefined;
      let switchedEndpointId: string | undefined;

      // 1. 事务外生成结构化复盘报告（严格沿用建连时锁定的 session.endpointId，绝不泄漏到新切换模型）
      if (shouldAttemptOnline) {
        const lockedLlm = await resolveRoleplaySessionLLM(
          deps,
          session,
          input.allowEndpointSwitchTo
        );
        if (lockedLlm.ok) {
          verifyChat(session, lockedLlm.endpoint, onlineKnowledgeItems);
          endpointLockedNotice = lockedLlm.endpointLockedNotice;
          switchedEndpointId = lockedLlm.switchedEndpointId;
          const onlineCatalog = selectReviewKnowledgeCatalog(
            deps.requireConnectedAI
              ? onlineKnowledgeItems.filter(item => session.context?.focusCardId
                  ? item.id === session.context.focusCardId : item.source === 'builtin')
              : onlineKnowledgeItems,
            onlineTranscriptQuery,
            12
          );
          try {
            const reviewMessages = buildRoleplayReviewMessages({
              presetTitle: preset?.title ?? session.title,
              presetDesc: preset?.desc,
              history: onlineDialogueTurns.map(turn => ({ ...turn, content: sanitizeTextForExternal(turn.content) })),
              knowledgeCatalog: onlineCatalog.catalogItems.map(item => {
                const source = onlineReference(item);
                return {
                  id: item.id, title: source.title, dimension: item.dimension, mantra: source.mantra,
                  excerpt: source.sourceExcerpt ? source.summary : undefined,
                };
              }),
            });
            rawReview = await lockedLlm.provider.generateStructured(
              reviewMessages,
              NormalizedRoleplayReviewSchema,
              { signal: input.signal }
            );
          } catch (err) {
            assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
            usedOfflineFallback = true;
            fallbackReason = toSafeChineseFallbackReason(
              err,
              '在线复盘结果格式异常，已自动切换本地离线教练完成复盘。'
            );
          }
        } else {
          usedOfflineFallback = true;
          fallbackReason = lockedLlm.fallbackReason;
        }
      }

      const allowLocalOnlyInOfflineReview =
        session.isOffline ||
        input.preferOffline === true ||
        sessionInseparableFromLocalOnly;

      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
      if (!rawReview && deps.requireConnectedAI) {
        throw new Error(sessionInseparableFromLocalOnly
          ? '这段对话包含仅限本机的内容，已停止发送。'
          : '暂未收到有效的 AI 复盘。对话已保存，请稍后重试。');
      }
      if (!rawReview) {
        const offlineReviewKnowledgePool = allowLocalOnlyInOfflineReview
          ? knowledgeItems
          : onlineKnowledgeItems;
        const offlineCatalog = selectReviewKnowledgeCatalog(
          offlineReviewKnowledgePool,
          allowLocalOnlyInOfflineReview
            ? fullTranscriptQuery
            : onlineTranscriptQuery,
          12
        );
        const offlineCoach = deps.offlineCoach as KnowledgeAwareOfflineCoach;
        const offlineCandidates: OfflineReviewKnowledgeCandidate[] =
          offlineCatalog.hits.map((hit) => ({
            id: hit.item.id,
            title: hit.item.title,
            mantra: hit.item.mantra,
            source: hit.item.source,
            score: hit.score,
          }));
        try {
          rawReview = await offlineCoach.reviewRoleplay(
            session.presetId ?? 'preset-icebreak',
            dialogueTurns,
            {
              relevantKnowledge: offlineCandidates,
              fallbackReason: fallbackReason ?? null,
            }
          );
        } catch (err) {
          usedOfflineFallback = true;
          fallbackReason = toSafeChineseFallbackReason(
            err,
            '本地复盘生成过程遇到异常，已自动切换为安全兜底复盘。'
          );
          rawReview = buildSafeFallbackReview(fallbackReason);
        }
      }

      // 2. 在校验与原句核验前对在线/离线复盘结果统一做安全上限截断归一化，防止超长发言触发 Zod 报错
      const normalizedCandidate = normalizeRoleplayReviewCandidate(
        rawReview
      ) as RoleplayReview;
      const candidateRewrites = Array.isArray(normalizedCandidate?.rewrites)
        ? normalizedCandidate.rewrites
        : [];

      // 严格核验 rewrites[].original 必须真实来自用户发言，拦截 AI 虚构原句
      const rewriteValidation = validateRewriteOriginals(
        candidateRewrites,
        userUtterances
      );
      const validKnowledgeIdSet = new Set(
        (usedOfflineFallback && allowLocalOnlyInOfflineReview
          ? knowledgeItems
          : onlineKnowledgeItems
        ).map((k) => k.id)
      );
      const safeRecommendedId =
        normalizedCandidate?.recommendedKnowledgeId &&
        validKnowledgeIdSet.has(normalizedCandidate.recommendedKnowledgeId)
          ? normalizedCandidate.recommendedKnowledgeId
          : null;

      const reviewSource: ContentGenerationSource = usedOfflineFallback
        ? 'offline_rule'
        : 'ai';
      const safeFallbackReasonForReview = usedOfflineFallback
        ? fallbackReason
          ? extractSentenceBoundarySnippet(fallbackReason, MAX_REVIEW_TEXT_LEN, {
              appendEllipsis: true,
            })
          : null
        : null;

      let sanitizedReview: RoleplayReview;
      try {
        sanitizedReview = RoleplayReviewSchema.parse(
          normalizeRoleplayReviewCandidate({
            scores: normalizedCandidate.scores,
            highlights: normalizedCandidate.highlights,
            rewrites: rewriteValidation.validRewrites,
            recommendedKnowledgeId: safeRecommendedId,
            recommendedReason: safeRecommendedId
              ? (normalizedCandidate.recommendedReason ?? null)
              : null,
            source: reviewSource,
            fallbackReason: safeFallbackReasonForReview,
          })
        );
      } catch (err) {
        usedOfflineFallback = true;
        fallbackReason = toSafeChineseFallbackReason(
          err,
          '复盘内容整理时遇到格式异常，已自动生成本地安全复盘。'
        );
        sanitizedReview = buildSafeFallbackReview(fallbackReason);
      }

      const nowIso = getNowIsoUtc(clock);

      // 3. 单事务落库复盘报告并按本地四项评分换算幂等发奖
      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
      return deps.repository.runInTransaction(async (tx) => {
        assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
        const latest = await tx.coachRepo.getSession(session.id);
        if (!latest) {
          throw new Error(`角色扮演会话已不存在：${session.id}`);
        }

        const updatedSession: CoachSession = CoachSessionSchema.parse({
          ...latest,
          ...(switchedEndpointId
            ? { endpointId: switchedEndpointId, isOffline: false }
            : {}),
          status: 'reviewed',
          review: sanitizedReview,
          updatedAt: nowIso,
        });

        await tx.coachRepo.upsertSession(updatedSession);

        const computedReward = calculateReward({
          type: 'roleplay_review',
          sessionId: updatedSession.id,
          review: sanitizedReview,
        });

        const reward = await applyRewardInTransaction(
          tx,
          computedReward,
          nowIso,
          idGenerator
        );

        return {
          session: updatedSession,
          review: sanitizedReview,
          invalidRewriteCount: rewriteValidation.invalidRewrites.length,
          xpEarned: reward.totalXp,
          reward,
          noUserUtterance: false,
          usedOfflineFallback,
          fallbackReason,
          endpointLockedNotice,
        };
      });
    },

    async requestAdvisorReply(
      input: RequestAdvisorReplyInput
    ): Promise<RequestAdvisorReplyResult> {
      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
      const question = input.question.trim();
      if (question.length === 0) {
        throw new Error('请先描述你遇到的沟通场景或问题。');
      }
      if (question.length > MAX_ADVISOR_QUESTION_LENGTH) {
        throw new Error(
          `提问内容过长（当前 ${question.length} 字），请精简至 ${MAX_ADVISOR_QUESTION_LENGTH} 字以内再发送。`
        );
      }

      const intent = input.intent?.trim() || undefined;
      // 隐私红线：严禁直接查询 CareProfile 原始字段外发，只接受用户预览确认过的摘要快照
      const confirmedSummary = normalizeConfirmedSummary(
        input.confirmedProfileSummary
      );

      // 1. 准备本地知识库（在线模式检索前必须先过滤 localOnly: true 卡片）
      const allKnowledge = await deps.repository.knowledgeRepo.listItems();
      const onlineKnowledge = filterOnlineSafeKnowledge(allKnowledge);
      const searchQuery = [question, intent].filter(Boolean).join(' ');
      const topK = Math.max(1, Math.min(5, input.topK ?? 3));

      let retrievedSnippets: AdvisorKnowledgeSnippet[] = [];
      let rawResult: AdvisorResult | null = null;
      let usedOfflineFallback = input.preferOffline === true;
      let fallbackReason: string | undefined;
      let activeEndpointId: string | null = null;

      // 2. 事务外请求在线 AI 或离线军师
      if (!usedOfflineFallback) {
        const activeLlm = await resolveActiveLLMProvider(deps);
        if (activeLlm) {
          activeEndpointId = activeLlm.endpoint.id;
          const focus = onlineKnowledge.find(item => item.id === input.approval?.reference?.id);
          verifyTextDelivery(input.approval, activeLlm.endpoint, focus);
          const onlineSnippets = deps.requireConnectedAI || input.approval
            ? (focus ? [onlineReference(focus)] : [])
            : onlineSnippetsFor(searchKnowledge(onlineKnowledge, searchQuery, topK).map(hit => hit.item));
          const onlineAdvisorInput: AdvisorInput = {
            question: sanitizeTextForExternal(question),
            intent: intent ? sanitizeTextForExternal(intent) : intent,
            confirmedProfileSummary: confirmedSummary ? sanitizeTextForExternal(confirmedSummary) : null,
            knowledgeSnippets: onlineSnippets,
          };
          try {
            const messages = buildAdvisorMessages(onlineAdvisorInput);
            rawResult = await activeLlm.provider.generateStructured(
              messages,
              AdvisorResultSchema,
              { signal: input.signal }
            );
            retrievedSnippets = onlineSnippets;
          } catch (err) {
            assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
            usedOfflineFallback = true;
            activeEndpointId = null;
            fallbackReason = toSafeChineseFallbackReason(
              err,
              '在线军师暂不可用，已自动切换离线军师拆解。'
            );
          }
        } else {
          usedOfflineFallback = true;
          fallbackReason = '当前无可用在线端点，已切换离线军师拆解。';
        }
      }

      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
      if (!rawResult) {
        if (deps.requireConnectedAI) throw new Error('AI 暂未返回建议，请检查文字服务后重试。');
        // 离线本地规则模式可正常检索本机全部卡片（含 localOnly 卡片）
        const offlineHits = searchKnowledge(allKnowledge, searchQuery, topK);
        retrievedSnippets = toKnowledgeSnippets(
          offlineHits.map((hit) => hit.item)
        );
        const offlineAdvisorInput: AdvisorInput = {
          question,
          intent,
          confirmedProfileSummary: confirmedSummary,
          knowledgeSnippets: retrievedSnippets,
        };
        rawResult = await deps.offlineCoach.advise(offlineAdvisorInput);
      }

      // 校验 citedKnowledgeIds 均真实存在于对应知识池中，防止幻觉引用或在线引用 localOnly 卡片
      const validIds = new Set(
        (deps.requireConnectedAI ? retrievedSnippets : usedOfflineFallback ? allKnowledge : onlineKnowledge).map(
          (item) => item.id
        )
      );
      const verifiedCitedIds = Array.from(
        new Set(rawResult.citedKnowledgeIds.filter((id) => validIds.has(id)))
      );

      const advisorSource: ContentGenerationSource = usedOfflineFallback
        ? 'offline_rule'
        : 'ai';
      const verifiedResult: AdvisorResult = AdvisorResultSchema.parse({
        ...rawResult,
        citedKnowledgeIds: verifiedCitedIds,
        source: advisorSource,
        fallbackReason: usedOfflineFallback ? (fallbackReason ?? null) : null,
      });

      const nowIso = getNowIsoUtc(clock);
      const sessionId = idGenerator('adv');
      const turnId = idGenerator('turn');

      // 若关联 profileId 存在则检查外键合法性，避免非法外键导致写入失败
      const validProfileId =
        input.profileId &&
        (await deps.repository.careRepo.getProfile(input.profileId)) !== null
          ? input.profileId
          : null;

      const session: CoachSession = CoachSessionSchema.parse({
        id: sessionId,
        mode: 'advisor',
        presetId: null,
        title: question.length > 36 ? `${question.slice(0, 35)}…` : question,
        profileId: validProfileId,
        isOffline: usedOfflineFallback,
        endpointId: activeEndpointId,
        context: {
          intent: intent ?? null,
          confirmedProfileSummary: confirmedSummary,
          retrievedKnowledgeIds: retrievedSnippets.map((s) => s.id),
        },
        status: 'answered',
        review: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const userMessage: CoachMessage = CoachMessageSchema.parse({
        id: idGenerator('msg'),
        sessionId: session.id,
        turnId,
        seq: 0,
        role: 'user',
        content: question,
        structured: null,
        createdAt: nowIso,
      });

      const assistantMessage: CoachMessage = CoachMessageSchema.parse({
        id: idGenerator('msg'),
        sessionId: session.id,
        turnId,
        seq: 1,
        role: 'assistant',
        content: verifiedResult.psychologyNote,
        structured: verifiedResult,
        createdAt: nowIso,
      });

      // 3. 单事务持久化军师会话与问答记录（写库前严格校验中止信号与数据集纪元）
      assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
      await deps.repository.runInTransaction(async (tx) => {
        assertCoachRequestCurrent(input.signal, input.isEpochCurrent);
        await tx.coachRepo.upsertSession(session);
        await tx.coachRepo.insertMessage(userMessage);
        await tx.coachRepo.insertMessage(assistantMessage);
      });

      return {
        session,
        result: verifiedResult,
        retrievedSnippets,
        usedOfflineFallback,
        fallbackReason,
      };
    },

    async generateDynamicScenarioTurn(
      input: GenerateDynamicScenarioTurnInput
    ): Promise<GenerateDynamicScenarioTurnResult> {
      const matchedPack = input.scenarioId?.trim()
        ? SCENARIO_BY_ID.get(input.scenarioId.trim())
        : undefined;

      const scenarioId =
        input.scenarioId?.trim() || matchedPack?.id || 'custom-scenario';
      const scenarioTitle =
        input.scenarioTitle?.trim() ||
        matchedPack?.title ||
        '自定义高情商情景演练';
      const context =
        input.customContext?.trim() ||
        matchedPack?.context ||
        '日常社交沟通动态进阶演练';
      const dimension: Dimension =
        input.dimension ?? matchedPack?.dimension ?? 'empathy';
      const nextRoundIndex =
        input.nextRoundIndex ??
        Math.max(1, Math.ceil(input.historyTurns.length / 2) + 1);
      const topK = Math.max(2, Math.min(3, input.topK ?? 3));

      // 1. 准备个人知识库（在线模式检索前必须过滤 localOnly: true 卡片，并清洗历史中的 localOnly 涉密轮次）
      const allKnowledge = await deps.repository.knowledgeRepo.listItems();
      const onlineKnowledge = filterOnlineSafeKnowledge(allKnowledge);
      const localOnlyKnowledge = collectLocalOnlyKnowledge(allKnowledge);
      const allValidKnowledgeIdSet = new Set(allKnowledge.map((item) => item.id));
      const onlineValidKnowledgeIdSet = new Set(
        onlineKnowledge.map((item) => item.id)
      );

      const onlineSafeHistoryTurns = input.historyTurns.filter(
        (turn) => !isDialogueTurnLocalOnlyTainted(turn, localOnlyKnowledge)
      );

      const onlineSearchQuery = [
        scenarioTitle,
        context,
        DIMENSION_META[dimension].label,
        ...onlineSafeHistoryTurns.map((turn) => turn.content),
      ]
        .filter(Boolean)
        .join(' ');

      const fullSearchQuery = [
        scenarioTitle,
        context,
        DIMENSION_META[dimension].label,
        ...input.historyTurns.map((turn) => turn.content),
      ]
        .filter(Boolean)
        .join(' ');

      let retrievedSnippets: AdvisorKnowledgeSnippet[] = [];
      let finalTurn: DynamicScenarioTurn | null = null;
      const isPureOfflineRequest = input.preferOffline === true;
      let usedOfflineFallback = isPureOfflineRequest;
      let fallbackReason: string | undefined;

      // 2. 在线端点可用时调用 LLM 生成下一轮动态情景与三档情商选项
      if (!usedOfflineFallback) {
        const activeLlm = await resolveActiveLLMProvider(deps);
        if (activeLlm) {
          const approved = input.confirmedService;
          if (deps.requireConnectedAI && (!approved ||
              approved.id !== activeLlm.endpoint.id || approved.model !== activeLlm.endpoint.model ||
              approved.baseUrl !== activeLlm.endpoint.baseUrl)) {
            throw new Error('文字 AI 服务已变更，请核对后再试。');
          }
          const allowed = deps.requireConnectedAI || input.sourceCardId
            ? onlineKnowledge.filter(item => item.id === input.sourceCardId)
            : onlineKnowledge;
          if ((deps.requireConnectedAI || input.sourceCardId) && !allowed.length) {
            throw new Error('请选择允许在线使用的参考内容。');
          }
          const onlineSnippets = input.sourceCardId ? onlineSnippetsFor(allowed) : selectDynamicScenarioSnippets(
            allowed,
            onlineSearchQuery,
            dimension,
            topK
          );
          const onlineFallbackCitedIds = onlineSnippets.map((s) => s.id);
          try {
            const messages = buildDynamicScenarioTurnMessages({
              scenarioId,
              scenarioTitle,
              context,
              dimension,
              history: onlineSafeHistoryTurns,
              knowledgeSnippets: onlineSnippets,
              nextRoundIndex,
            }).map(message => message.role === 'user'
              ? { ...message, content: sanitizeTextForExternal(message.content) }
              : message);
            if (input.signal?.aborted) throw new Error('已停止生成。');
            const rawTurn = await activeLlm.provider.generateStructured(
              messages,
              DynamicScenarioTurnSchema,
              { signal: input.signal }
            );

            const qualities = new Set(rawTurn.options.map((o) => o.quality));
            const missingQualities = REQUIRED_SCENARIO_QUALITIES.filter(
              (q) => !qualities.has(q)
            );
            if (missingQualities.length > 0) {
              throw new Error(
                `动态情景缺少必要情商档位（${missingQualities.join(', ')}）`
              );
            }

            const verifiedCitedIds = Array.from(
              new Set(
                rawTurn.citedKnowledgeIds.filter((id) =>
                  onlineValidKnowledgeIdSet.has(id) &&
                  (!deps.requireConnectedAI || onlineSnippets.some(s => s.id === id))
                )
              )
            );

            retrievedSnippets = onlineSnippets;
            finalTurn = DynamicScenarioTurnSchema.parse({
              ...rawTurn,
              source: 'ai',
              citedKnowledgeIds:
                deps.requireConnectedAI || verifiedCitedIds.length > 0
                  ? verifiedCitedIds
                  : onlineFallbackCitedIds,
            });
          } catch (err) {
            usedOfflineFallback = true;
            fallbackReason = toSafeChineseFallbackReason(
              err,
              '在线动态情景生成失败，已自动切换离线动态情景推进。'
            );
          }
        } else {
          usedOfflineFallback = true;
          fallbackReason = '当前无可用在线端点，已自动切换离线动态情景推进。';
        }
      }

      // 3. 离线或在线失败时平滑降级到本地知识库驱动的离线动态情景回合（仅纯离线请求允许检索 localOnly 卡片，在线失败回落严禁混入 localOnly 卡片）
      if (!finalTurn) {
        if (deps.requireConnectedAI) throw new Error('AI 没有生成新场景，请稍后重试。');
        const offlinePool = isPureOfflineRequest
          ? allKnowledge
          : onlineKnowledge;
        const offlineValidIdSet = isPureOfflineRequest
          ? allValidKnowledgeIdSet
          : onlineValidKnowledgeIdSet;
        retrievedSnippets = selectDynamicScenarioSnippets(
          offlinePool,
          isPureOfflineRequest ? fullSearchQuery : onlineSearchQuery,
          dimension,
          topK
        );
        const offlineFallbackCitedIds = retrievedSnippets.map((s) => s.id);
        const dynamicInput: DynamicScenarioInput = {
          scenarioId,
          scenarioTitle,
          context,
          history: isPureOfflineRequest
            ? input.historyTurns
            : onlineSafeHistoryTurns,
          knowledgeSnippets: retrievedSnippets,
          nextRoundIndex,
        };
        const offlineRaw = deps.offlineCoach.generateDynamicScenarioTurn
          ? await deps.offlineCoach.generateDynamicScenarioTurn(dynamicInput)
          : await new LocalOfflineCoach().generateDynamicScenarioTurn(
              dynamicInput
            );
        const verifiedCitedIds = Array.from(
          new Set(
            offlineRaw.citedKnowledgeIds.filter((id) =>
              offlineValidIdSet.has(id)
            )
          )
        );
        finalTurn = DynamicScenarioTurnSchema.parse({
          ...offlineRaw,
          source: 'offline_rule',
          citedKnowledgeIds:
            verifiedCitedIds.length > 0
              ? verifiedCitedIds
              : offlineFallbackCitedIds,
        });
      }

      return {
        turn: finalTurn,
        retrievedSnippets,
        usedOfflineFallback,
        fallbackReason,
      };
    },
  };
}
