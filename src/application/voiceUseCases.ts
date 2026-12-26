/**
 * 晴语（LumiTalk）v2.1 实时语音伴学、离线隐私边界与应用层工具闭环用例
 *
 * 核心安全与业务保障：
 * - `startVoiceCoachSession`：
 *   - 优先读取独立语音端点（`getActiveVoiceEndpoint`），严禁将纯文字端点密钥跨供应商外发；
 *   - `device_speech` 启动时锁定 `session.endpointId = null` 与 `session.transport = 'device_speech'`；
 *   - 支持 `isDemo`（默认 `false`）将演示会话与正式记录彻底隔离。
 * - `switchSessionDocument`：同步更新 `session.loadedKnowledgeIds` 并尝试即时刷新活跃会话上下文。
 * - `handleVoiceToolCall` / `executeVoiceToolCall`：
 *   - `search_knowledge_base` 读取 `VoicePreferences.allowUserNoteInVoiceTools`（默认 `false`），未开启时严禁透传 `userNote`；
 *   - `update_mastery` 严格校验 `sessionId` 对应会话存在且处于 `active`（非演示），且目标卡属于 `loadedKnowledgeIds` 或 `citedKnowledgeIds`。
 * - `getOnlineReviewPreview`：返回待外发目标端点与脱敏预览内容供 UI 确认（零网络请求）。
 * - `finishVoiceSession` / `reviewVoiceSession`：
 *   - 离线会话（`device_speech` 或 `endpointId === null`）全程零外部 LLM 请求，除非显式传入 `allowOnlineReview: { confirmEndpointId }`；
 *   - 在线会话优先使用建连时锁定的 `session.endpointId`，会话中途切换全局端点不得篡改目的地；
 *   - `isDemo === true` 或无真实用户发言时严禁发放 XP，且不生成虚假韵律/共情评分（`prosody: null`、`review: null`）；
 *   - 复盘推荐知识卡使用 `searchKnowledge` 按相关度检索，并显式写入 `review.source` 与 `review.fallbackReason`。
 */

import { BUILTIN_BOOK_MAP, BUILTIN_BOOKS } from '../content/knowledgeBase';
import { validateRewriteOriginals } from '../domain/coachEngine';
import { calculateReward } from '../domain/growthEngine';
import { advanceMastery, searchKnowledge } from '../domain/knowledgeEngine';
import {
  KnowledgeItemSchema,
  ProsodyMetricsSchema,
  RoleplayReviewSchema,
  SearchKnowledgeToolArgsSchema,
  UpdateMasteryToolArgsSchema,
  VoiceSessionSchema,
  VoiceTranscriptEntrySchema,
} from '../domain/schemas';
import type {
  ChatRole,
  Dimension,
  EndpointConfig,
  IsoUtcString,
  KnowledgeItem,
  LocalDateString,
  ProsodyMetrics,
  RoleplayReview,
  VoiceAudioMimeType,
  VoiceConversationTopicId,
  VoiceMode,
  VoiceSession,
  VoiceTranscriptEntry,
  VoiceTranscriptToolCallMeta,
  VoiceTransport,
} from '../domain/types';
import { isRealtimeVoiceTransport, OPENAI_REALTIME_PROVIDER_ID, OPENAI_REALTIME_TRANSPORT } from '../domain/types';
import { hasDirectChapterMethod } from '../content/dialogueScenarios';
import { NormalizedRoleplayReviewSchema } from './coachUseCases';
import {
  aggregateSpeakingTrend,
  buildBookChapterPracticeOpener,
  buildDeterministicRoleplayReview,
  buildOfflineVoiceReview,
  buildPermittedBookOutline,
  buildVoiceSystemInstruction,
  classifyUserUtteranceIntent,
  formatKnowledgeCitationLabel,
  getVoiceToolDeclarations,
  hasRealUserSpeech,
  isConversationalPracticeUtterance,
  MAX_BOUND_PASSAGE_INJECTION_LENGTH,
  splitCoachingTipFromText,
  type BoundPracticePassage,
  type BuildOfflineVoiceReviewInput,
  type SpeakingTrendSummary,
  type TurnGroundingCitation,
  type TurnGroundingEvidenceKind,
  type TurnGroundingSnapshot,
  type TurnGroundingStatus,
  type UserUtteranceIntent,
  type VoiceBookScope,
  type VoiceToolDeclarationSpec,
} from '../domain/voiceSessionEngine';

export {
  buildDeterministicRoleplayReview,
  buildOfflineVoiceReview,
  classifyUserUtteranceIntent,
};

export type {
  BoundPracticePassage,
  BuildOfflineVoiceReviewInput,
  TurnGroundingCitation,
  TurnGroundingEvidenceKind,
  TurnGroundingSnapshot,
  TurnGroundingStatus,
  UserUtteranceIntent,
  VoiceBookScope,
};
import { OpenAICompatibleProvider } from '../infrastructure/ai/openaiProvider';
import { buildRoleplayReviewMessages } from '../infrastructure/ai/prompts';
import { DeviceSpeechVoiceProvider } from '../infrastructure/voice/deviceSpeechVoiceProvider';
import {
  mergeStreamingTranscriptText,
  redactSecretFromText,
  resolveEffectiveTextModelForEndpoint,
  VoiceConnectAbortedError,
} from '../infrastructure/voice/geminiLiveVoiceProvider';

export { redactSecretFromText };
import type { DialogueTurn, LLMProvider } from '../ports/coach';
import type {
  VoiceError,
  VoiceConnectConfig,
  VoiceProvider,
  VoiceSessionHandle,
  VoiceToolCall,
} from '../ports/voiceProvider';
import {
  applyRewardInTransaction,
  defaultIdGenerator,
  extractErrorMessage,
  getNowIsoUtc,
  getTodayLocalDate,
  type AppServiceDeps,
  type RewardSettlement,
  type VoiceProviderResolution,
} from './helpers';

export interface VoiceProviderResolutionInput {
  requestedTransport?: VoiceTransport;
  activeEndpoint: EndpointConfig | null;
  apiKey: string | null;
  scenarioRole?: string | null;
  dimension?: Dimension | null;
}

export type VoiceUseCaseProviderResolver = (
  options: VoiceProviderResolutionInput
) => Promise<VoiceProviderResolution> | VoiceProviderResolution;

export interface VoiceSessionBookScopeState {
  bookScope: VoiceBookScope;
  scopedBookId: string | null;
  scopedChapterId?: string | null;
  scopedCardId?: string | null;
}

export interface SetSessionBookScopeInput {
  bookScope: VoiceBookScope;
  scopedBookId?: string | null;
  scopedChapterId?: string | null;
  scopedCardId?: string | null;
}

export interface SyncSessionContextResult {
  updated: boolean;
  needsReconnect: boolean;
  systemInstruction?: string;
  reason?: string;
}

export interface ResolveTurnGroundingInput {
  sessionId?: string | null;
  userUtterance: string;
  bookScope: VoiceBookScope;
  scopedBookId?: string | null;
  scopedChapterId?: string | null;
  scopedCardId?: string | null;
  boundPassage?: BoundPracticePassage | null;
  isOffline?: boolean;
  /** 可选：显式强制按向书本/知识库提问处理（如 UI「问原文」开关） */
  forceAskBookQuestion?: boolean;
  /** 可选：在线模型工具调用真实返回的引用，用于标记 evidenceKind='tool_retrieved' */
  toolCitations?: TurnGroundingCitation[];
}

export class VoiceLocalOnlyBlockedError extends Error {
  readonly code = 'LOCAL_ONLY_ONLINE_BLOCKED' as const;
  readonly sessionId: string;
  readonly knowledgeId: string;
  readonly knowledgeTitle: string;

  constructor(options: {
    sessionId: string;
    knowledgeId: string;
    knowledgeTitle: string;
    message?: string;
  }) {
    super(
      options.message ??
        `知识卡《${options.knowledgeTitle}》已标记为「仅限本机使用（localOnly）」，禁止发送至在线语音模型；请切换至设备离线语音后再练习。`
    );
    this.name = 'VoiceLocalOnlyBlockedError';
    this.sessionId = options.sessionId;
    this.knowledgeId = options.knowledgeId;
    this.knowledgeTitle = options.knowledgeTitle;
  }
}

export interface VoiceToolExecutionResult {
  ok: boolean;
  toolName: VoiceToolCall['name'];
  citedKnowledgeIds: string[];
  updatedItem?: KnowledgeItem;
  response: Record<string, unknown>;
}

export interface StartVoiceCoachCallbacks {
  onAudioOut: VoiceConnectConfig['onAudioOut'];
  /** 正在生成的字幕，只供当前通话显示，不作为已完成的回合。 */
  onCaption?: (role: 'user' | 'assistant', text: string) => void;
  /** typed 只标明键盘发送的回显。服务端转写不能与键盘回显共享录音。 */
  onTranscript: VoiceConnectConfig['onTranscript'];
  onAssistantPlayback?: VoiceConnectConfig['onAssistantPlayback'];
  onToolCall?: (call: VoiceToolCall) => void;
  onToolCallResult?: (
    call: VoiceToolCall,
    result: VoiceToolExecutionResult
  ) => void;
  onError: (err: VoiceError) => void;
  onTurnComplete?: () => void;
  onInterrupted?: () => void;
  onDisconnect?: (reason?: string) => void;
}

export interface StartVoiceCoachSessionInput {
  voiceMode: VoiceMode;
  loadedKnowledgeIds?: string[];
  /** 指定聚焦练习的卡片/小节 ID（与 focusKnowledgeId 等价，长章选第 2 节时确保置顶聚焦） */
  cardId?: string | null;
  /** 指定聚焦练习的卡片/小节 ID（优先级高于 loadedKnowledgeIds[0]） */
  focusKnowledgeId?: string | null;
  /** 指定严格限定的单节/卡片 ID（用于 bookScope='section_only'） */
  scopedCardId?: string | null;
  /** 指定陪练的图书 ID（可选，如 'book-nvc'） */
  bookId?: string | null;
  /** 指定陪练的图书书名（可选，如 '非暴力沟通'） */
  bookTitle?: string | null;
  /** 指定陪练的章节 ID（可选，如 'book-nvc-ch-1'） */
  chapterId?: string | null;
  /** 指定陪练的章节标题（可选，如 '第一章 · 区分观察与评论'） */
  chapterTitle?: string | null;
  /** 语音知识检索范围：'section_only' 仅限当前节，'book_only' 仅限当前书，'all' 允许跨书全库检索（按书/章启动且未显式传 'all' 时默认 'book_only'） */
  bookScope?: VoiceBookScope;
  /** 从阅读页直接绑定的完整选段原文（安全上限 1200 字，localOnly=true 时强制整场离线） */
  boundPassage?: BoundPracticePassage | null;
  /** 当前情景对话设定提示（v5.0 场景驱动） */
  scenarioPrompt?: string | null;
  /** 当前情景对话扮演角色（v5.0 场景驱动） */
  scenarioRole?: string | null;
  transport?: VoiceTransport;
  /** 真实生活对聊主题 ID（默认 free_chat） */
  topicId?: VoiceConversationTopicId;
  /** 是否开启边聊边指正实时纠偏提示（默认 true） */
  enableLiveCoachingTips?: boolean;
  /** 演示体验会话标记（默认 false；为 true 时严禁发 XP 与虚假评分） */
  isDemo?: boolean;
  /** 建连中断信号：撤回授权/离页/删端点/恢复备份时立即中止握手 */
  signal?: AbortSignal;
  /** 数据纪元校验回调：恢复备份等跨纪元变更时返回 false，立即中止写库与工具调用 */
  isEpochCurrent?: () => boolean;
  /** 握手发送 setup 及写库前的实时授权复查回调 */
  shouldProceed?: () => Promise<boolean> | boolean;
  callbacks: StartVoiceCoachCallbacks;
  id?: string;
  /** 恢复同一条中断的实时通话。旧记录只在本地续写，不进入联网请求。 */
  resumeInterruptedId?: string;
  /** Store 会等最后几帧音频和转写写入后统一收口。 */
  ownsInterruption?: boolean;
}

export interface StartVoiceCoachSessionResult {
  session: VoiceSession;
  handle: VoiceSessionHandle;
  systemInstruction: string;
  /** 真实注入给底层语音 provider 的初始系统指令（供调用方与 Store 精确核验已注入内容） */
  injectedSystemInstruction?: string;
  tools: VoiceToolDeclarationSpec[];
  loadedKnowledge: KnowledgeItem[];
  /** 指定图书/章节陪练时由教练生成的开场情景提示 */
  openingPrompt?: string;
  /** 当前绑定的图书书名 */
  bookTitle?: string;
  /** 当前绑定的章节标题 */
  chapterTitle?: string;
  /** 是否因目标卡/章/书标记为 localOnly 被强制路由至设备离线通道（0 外发） */
  forcedOfflineForLocalOnly?: boolean;
  /** 当前会话绑定的语音知识库检索范围 */
  bookScope?: VoiceBookScope;
  /** 当前会话限定的图书 ID（bookScope='book_only' 时强生效） */
  scopedBookId?: string | null;
  /** 当前会话限定的章节 ID */
  scopedChapterId?: string | null;
  /** 当前会话限定的卡片/小节 ID（bookScope='section_only' 时强生效） */
  scopedCardId?: string | null;
  /** 当前会话绑定的完整选段 */
  boundPassage?: BoundPracticePassage | null;
}

export interface SwitchSessionDocumentResult {
  session: VoiceSession;
  knowledgeItem: KnowledgeItem;
  systemInstruction: string;
  contextUpdated: boolean;
  needsReconnect: boolean;
  reason?: string;
}

export interface SwitchVoiceModeInput {
  sessionId: string;
  nextMode: VoiceMode;
  loadedKnowledgeIds?: string[];
  topicId?: VoiceConversationTopicId;
  enableLiveCoachingTips?: boolean;
  handle?: VoiceSessionHandle;
}

export interface SwitchVoiceModeResult {
  session: VoiceSession;
  voiceMode: VoiceMode;
  loadedKnowledge: KnowledgeItem[];
  systemInstruction: string;
  contextUpdated: boolean;
  needsReconnect: boolean;
  reason?: string;
}

export interface UpdateVoiceSessionSettingsInput {
  topicId?: VoiceConversationTopicId;
  enableLiveCoachingTips?: boolean;
  handle?: VoiceSessionHandle;
}

export interface UpdateVoiceSessionSettingsResult {
  session: VoiceSession;
  topicId: VoiceConversationTopicId;
  enableLiveCoachingTips: boolean;
  systemInstruction: string;
  contextUpdated: boolean;
  needsReconnect: boolean;
  reason?: string;
}

export interface HandleVoiceToolCallOptions {
  sessionId?: string;
  todayDate?: LocalDateString;
  /** 可选覆盖本次检索范围（默认读取 sessionId 对应的内存范围注册表） */
  bookScope?: VoiceBookScope;
  /** 可选覆盖本次限定的图书 ID */
  scopedBookId?: string | null;
  /** 可选覆盖本次限定的章节 ID */
  scopedChapterId?: string | null;
  /** 可选覆盖本次限定的卡片/小节 ID */
  scopedCardId?: string | null;
  /** 读库前与回包前双检会话活跃与 datasetEpoch 未变，阻断旧连接读取恢复后的新知识库 */
  isSessionAndEpochValid?: () => boolean | Promise<boolean>;
}

export type AllowOnlineReviewOption =
  | false
  | {
      confirmEndpointId: string;
      /** Snapshot explicitly inspected by the user before sending. */
      preview?: OnlineReviewPreview;
    };

export const LOCAL_ONLY_ONLINE_REVIEW_BLOCK_REASON =
  '本次会话引用了「仅本机使用」的知识卡片，为防止隐私内容经由历史对话外发，已锁定仅保留本机离线复盘。';

export interface RedactedOnlineVoiceReviewKnowledgeItem {
  id: string;
  title: string;
  mantra: string;
  summary: string;
}

export interface RedactedOnlineVoiceReviewPayload {
  endpointId: string | null;
  endpointName: string | null;
  model: string | null;
  baseUrl: string | null;
  redactedTranscript: VoiceTranscriptEntry[];
  redactedPreviewText: string;
  attachedKnowledgeItems: RedactedOnlineVoiceReviewKnowledgeItem[];
  /** 与 attachedKnowledgeItems 1:1 对应的已脱敏非 localOnly 卡片，仅用于构造 LLM Prompt */
  attachedKnowledgeCatalog: KnowledgeItem[];
  redactionCount: number;
}

export interface OnlineReviewPreview {
  sessionId: string;
  transport: VoiceTransport;
  isOfflineSession: boolean;
  isDemo: boolean;
  blockedByLocalOnly: boolean;
  targetEndpoint: {
    id: string;
    name: string;
    providerId: string;
    baseUrl: string;
    model: string;
  } | null;
  canSendOnline: boolean;
  blockReason?: string;
  sanitizedPreview: string;
  redactedPreviewText: string;
  redactedTranscript: VoiceTranscriptEntry[];
  attachedKnowledgeItems: RedactedOnlineVoiceReviewKnowledgeItem[];
  redactionCount: number;
  userTurnCount: number;
  totalTurnCount: number;
}

export interface FinishVoiceSessionInput {
  sessionId: string;
  durationSec: number;
  transcript: VoiceTranscriptEntry[];
  prosody?: ProsodyMetrics | null;
  citedKnowledgeIds?: string[];
  review?: RoleplayReview | null;
  preferOfflineReview?: boolean;
  /** 离线会话若需发起在线 AI 复盘，必须显式确认目标端点 ID（默认 false） */
  allowOnlineReview?: AllowOnlineReviewOption;
  signal?: AbortSignal;
  /** 数据纪元校验回调：恢复备份等跨纪元变更时返回 false，立即中止落库与 XP 结算 */
  isEpochCurrent?: () => boolean;
  /** 异步/同步会话与纪元有效性校验回调 */
  isSessionAndEpochValid?: () => boolean | Promise<boolean>;
}

export interface ReviewVoiceSessionInput {
  sessionId: string;
  durationSec?: number;
  transcript?: VoiceTranscriptEntry[];
  prosody?: ProsodyMetrics | null;
  citedKnowledgeIds?: string[];
  review?: RoleplayReview | null;
  preferOfflineReview?: boolean;
  /** 离线会话若需发起在线 AI 复盘，必须显式确认目标端点 ID（默认 false） */
  allowOnlineReview?: AllowOnlineReviewOption;
  signal?: AbortSignal;
  /** 数据纪元校验回调：恢复备份等跨纪元变更时返回 false，立即中止落库与 XP 结算 */
  isEpochCurrent?: () => boolean;
  /** 异步/同步会话与纪元有效性校验回调 */
  isSessionAndEpochValid?: () => boolean | Promise<boolean>;
}

export interface MarkVoiceSessionInterruptedOptions {
  discardIfEmpty?: boolean;
  durationSec?: number;
  transcript?: VoiceTranscriptEntry[];
  citedKnowledgeIds?: string[];
  reason?: string;
  signal?: AbortSignal;
  isEpochCurrent?: () => boolean;
  isSessionAndEpochValid?: () => boolean | Promise<boolean>;
}

export interface VoiceTranscriptAudioMeta {
  audioUri?: string;
  audioDurationSec?: number;
  audioMimeType?: VoiceAudioMimeType;
}

export interface AppendVoiceTranscriptInput extends VoiceTranscriptAudioMeta {
  sessionId: string;
  inputSource?: VoiceTranscriptEntry['inputSource'];
  role: ChatRole;
  text: string;
  timestamp?: IsoUtcString;
  toolCall?: VoiceTranscriptToolCallMeta;
  /** 可选实时纠偏提示（若 role='assistant' 且 text 中含标签则自动拆分） */
  coachingTip?: string;
  /** 可选传入当前会话已进行的总时长（秒） */
  durationSec?: number;
  /** 同轮流式转写片段是否合并至上一条同角色记录 */
  mergeWithPreviousSameRole?: boolean;
}

export interface RecordUserUtteranceInput extends VoiceTranscriptAudioMeta {
  sessionId: string;
  text: string;
  timestamp?: IsoUtcString;
  /** 可选传入当前会话已进行的总时长（秒） */
  durationSec?: number;
}

export interface AppendVoiceTranscriptResult {
  session: VoiceSession;
  entry: VoiceTranscriptEntry;
  prosody: ProsodyMetrics | null;
}

export interface FinishVoiceSessionResult {
  session: VoiceSession;
  reward: RewardSettlement;
  usedOfflineFallback: boolean;
  fallbackReason?: string;
  review: RoleplayReview | null;
  prosody: ProsodyMetrics | null;
  xpEarned: number;
}

export interface VoiceUseCases {
  listVoiceSessions(limit?: number, summary?: boolean): Promise<VoiceSession[]>;
  listRecentVoiceSessions(limit?: number): Promise<VoiceSession[]>;
  getVoiceSession(sessionId: string): Promise<VoiceSession | null>;
  startVoiceCoachSession(
    input: StartVoiceCoachSessionInput
  ): Promise<StartVoiceCoachSessionResult>;
  appendTranscript(
    input: AppendVoiceTranscriptInput
  ): Promise<AppendVoiceTranscriptResult>;
  attachAudioToLatestTurn(
    sessionId: string,
    role: ChatRole,
    audioMeta: VoiceTranscriptAudioMeta,
    target?: { timestamp: string; replacementText?: string }
  ): Promise<VoiceSession | null>;
  recordUserUtterance(
    input: RecordUserUtteranceInput
  ): Promise<AppendVoiceTranscriptResult>;
  switchSessionDocument(
    sessionId: string,
    knowledgeId: string,
    handle?: VoiceSessionHandle
  ): Promise<SwitchSessionDocumentResult>;
  switchVoiceMode(
    input: SwitchVoiceModeInput
  ): Promise<SwitchVoiceModeResult>;
  updateVoiceSessionSettings(
    sessionId: string,
    settings: UpdateVoiceSessionSettingsInput
  ): Promise<UpdateVoiceSessionSettingsResult>;
  /** 彻底清除指定语音会话的绑定选段，并同步到 DeviceSpeech / TurnAudio / Gemini Live */
  clearSessionBoundPassage(
    sessionId: string,
    handle?: VoiceSessionHandle | null
  ): Promise<SyncSessionContextResult>;
  /** 动态更新指定语音会话的书籍检索范围（仅限当前节 / 限当前书 / 全库跨书） */
  setSessionBookScope(
    sessionId: string,
    scope: SetSessionBookScopeInput
  ): void;
  /** 异步更新指定语音会话的书籍检索范围并跨通道同步（DeviceSpeech / TurnAudio / Gemini Live） */
  updateSessionBookScope(
    sessionId: string,
    scope: VoiceBookScope | SetSessionBookScopeInput,
    handle?: VoiceSessionHandle | null
  ): Promise<SyncSessionContextResult>;
  /** 查询指定语音会话当前生效的书籍检索范围 */
  getSessionBookScope(sessionId: string): VoiceSessionBookScopeState | null;
  /** 查询指定活跃语音会话当前真实注入模型的系统指令（未活跃或已结束时返回 null） */
  getActiveSystemInstruction(sessionId: string): string | null;
  /** 逐轮独立计算本轮语音依据与引用（严格按当前轮发言与范围过滤，绝不把上一轮引用带入下一轮） */
  resolveTurnGrounding(
    input: ResolveTurnGroundingInput
  ): Promise<TurnGroundingSnapshot>;
  /** `resolveTurnGrounding` 语义别名，供发问前预先准备本轮依据与 Fail-Closed 校验 */
  prepareTurnGrounding(
    input: ResolveTurnGroundingInput
  ): Promise<TurnGroundingSnapshot>;
  handleVoiceToolCall(
    call: VoiceToolCall,
    options?: HandleVoiceToolCallOptions
  ): Promise<VoiceToolExecutionResult>;
  executeVoiceToolCall(
    call: VoiceToolCall,
    options?: HandleVoiceToolCallOptions
  ): Promise<VoiceToolExecutionResult>;
  getOnlineReviewPreview(
    sessionId: string,
    endpointId?: string
  ): Promise<OnlineReviewPreview>;
  finishVoiceSession(
    input: FinishVoiceSessionInput
  ): Promise<FinishVoiceSessionResult>;
  reviewVoiceSession(
    input: ReviewVoiceSessionInput
  ): Promise<FinishVoiceSessionResult>;
  /** 语音意外断线或异常中止时，安全保留已有转写/录音并收口为可恢复状态（pending_review），避免导出残留孤立 active 行 */
  markVoiceSessionInterrupted(
    sessionId: string,
    options?: MarkVoiceSessionInterruptedOptions
  ): Promise<VoiceSession | null>;
  getSpeakingTrend(todayDate?: LocalDateString): Promise<SpeakingTrendSummary>;
}

const FILLER_REGEX = /(那个|就是说|就是|然后|呃|嗯|啊|其实吧)/g;

/**
 * 纯音频声学韵律测算（严禁对纯键盘打字轮次伪造语速/松弛度）：
 * - 仅统计真正带有录音的发言轮次（`role === 'user' && audioUri && audioDurationSec > 0`）；
 * - 若整个会话没有任何带真实录音的用户轮次（如纯键盘打字）：严格返回 `null`；
 * - 混合会话（部分录音、部分打字）：只拿带真实录音的轮次字数与录音时长测算语速和韵律。
 */
export function estimateProsodyFromTranscript(
  transcript: readonly VoiceTranscriptEntry[],
  _durationSec = 0
): ProsodyMetrics | null {
  const recordedUserEntries = transcript.filter(
    (entry) =>
      entry.role === 'user' &&
      isRealUserUtterance(entry) &&
      typeof entry.audioUri === 'string' &&
      entry.audioUri.trim().length > 0 &&
      typeof entry.audioDurationSec === 'number' &&
      Number.isFinite(entry.audioDurationSec) &&
      entry.audioDurationSec > 0
  );

  if (recordedUserEntries.length === 0) {
    return null;
  }

  const userTexts = recordedUserEntries.map((entry) => entry.text.trim());
  const combined = userTexts.join(' ');
  const charCount = combined.replace(/\s+/g, '').length;
  const fillerMatches = combined.match(FILLER_REGEX);
  const fillerCount = fillerMatches ? fillerMatches.length : 0;

  const totalRecordedSec = recordedUserEntries.reduce(
    (sum, entry) => sum + (entry.audioDurationSec ?? 0),
    0
  );
  const speakingMinutes = Math.max(1 / 60, totalRecordedSec / 60);

  const wordsPerMin =
    charCount > 0 ? Math.min(360, Math.round(charCount / speakingMinutes)) : 0;

  let pauseNote = '表达节奏自然平稳，句尾留白舒服';
  if (wordsPerMin === 0) {
    pauseNote = '本轮以聆听思考为主，下次可以多说几句练练语感';
  } else if (wordsPerMin > 235) {
    pauseNote = '语速偏快，句尾试着刻意停顿半拍会更显从容';
  } else if (wordsPerMin < 110) {
    pauseNote = '语速温和舒缓，保持清晰重音即可';
  } else if (fillerCount >= 4) {
    pauseNote = '节奏整体不错，用半秒安静停顿替代语气词会更有笃定感';
  }

  let relaxationScore = 4.2;
  if (wordsPerMin > 250) relaxationScore -= 0.7;
  if (fillerCount >= 5) relaxationScore -= 0.6;
  else if (fillerCount >= 2) relaxationScore -= 0.2;
  if (userTexts.length >= 2 && wordsPerMin >= 120 && wordsPerMin <= 220) {
    relaxationScore += 0.4;
  }
  const clampedScore =
    Math.round(Math.max(1, Math.min(5, relaxationScore)) * 10) / 10;

  return ProsodyMetricsSchema.parse({
    wordsPerMin,
    pauseNote,
    fillerCount,
    relaxationScore: clampedScore,
  });
}

export const calculateProsodyFromTranscript = estimateProsodyFromTranscript;

function getVoiceModeTitle(mode: VoiceMode): string {
  switch (mode) {
    case 'kb_rag':
      return '全库语音军师';
    case 'doc_quiz':
      return '当前文档语音抽查';
    case 'free_talk':
      return '口语对练通话';
  }
}

const PLACEHOLDER_USER_UTTERANCE_REGEX =
  /^(?:[（(\[【]\s*(?:语音发言|未识别语音|未检测到转写|音频|语音输入|无)\s*[）)\]】]|语音发言|无|none|n\/a|\.+|…+)$/i;

/**
 * 判定一条用户转写文本是否为真实有效非占位发言（过滤「（语音发言）」、空串、单标点如 "。"，至少含 2 个有效中文或字母数字字符）。
 */
export function isRealUserUtteranceText(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (PLACEHOLDER_USER_UTTERANCE_REGEX.test(trimmed)) return false;
  const effectiveChars = trimmed.match(/[\u4e00-\u9fffA-Za-z0-9]/g);
  return (effectiveChars?.length ?? 0) >= 2;
}

/**
 * 判定一条对话转写是否为有效非占位用户发言。
 */
export function isRealUserUtterance(entry: VoiceTranscriptEntry): boolean {
  return entry.role === 'user' && isRealUserUtteranceText(entry.text);
}

/**
 * 检测语音会话是否引用或接触过任意「仅本机使用（localOnly）」知识卡片，
 * 一旦命中必须彻底锁定仅保留本机离线复盘，杜绝经由历史对话外发隐私内容。
 */
export function detectLocalOnlyKnowledgeExposure(
  session: Pick<
    VoiceSession,
    'loadedKnowledgeIds' | 'citedKnowledgeIds' | 'transcript'
  >,
  allKnowledgeItems: readonly KnowledgeItem[]
): {
  blockedByLocalOnly: boolean;
  matchedKnowledgeIds: string[];
  blockReason?: string;
} {
  const localOnlyCards = allKnowledgeItems.filter(
    (card) => card.localOnly === true
  );
  if (localOnlyCards.length === 0) {
    const hasExplicitLocalOnlyMarker = session.transcript.some(
      (entry) =>
        /\[localOnly\]|仅限本机使用|仅本机使用/i.test(entry.text) ||
        (entry.toolCall?.summary
          ? /\[localOnly\]|仅限本机使用|仅本机使用/i.test(
              entry.toolCall.summary
            )
          : false)
    );
    return hasExplicitLocalOnlyMarker
      ? {
          blockedByLocalOnly: true,
          matchedKnowledgeIds: [],
          blockReason: LOCAL_ONLY_ONLINE_REVIEW_BLOCK_REASON,
        }
      : { blockedByLocalOnly: false, matchedKnowledgeIds: [] };
  }

  const localOnlyById = new Map(localOnlyCards.map((card) => [card.id, card]));
  const matchedIds = new Set<string>();

  for (const id of session.loadedKnowledgeIds ?? []) {
    if (localOnlyById.has(id)) {
      matchedIds.add(id);
    }
  }
  for (const id of session.citedKnowledgeIds ?? []) {
    if (localOnlyById.has(id)) {
      matchedIds.add(id);
    }
  }

  for (const entry of session.transcript ?? []) {
    for (const citedId of entry.toolCall?.citedKnowledgeIds ?? []) {
      if (localOnlyById.has(citedId)) {
        matchedIds.add(citedId);
      }
    }
    const haystacks = [
      entry.text,
      entry.coachingTip ?? '',
      entry.toolCall?.summary ?? '',
    ];
    for (const card of localOnlyCards) {
      const title = card.title.trim();
      const mantra = card.mantra.trim();
      const titleQuoted = title.length >= 2 ? `《${title}》` : '';
      const hitInTranscript = haystacks.some(
        (text) =>
          (titleQuoted && text.includes(titleQuoted)) ||
          (mantra.length >= 4 && text.includes(mantra))
      );
      if (hitInTranscript) {
        matchedIds.add(card.id);
      }
    }
  }

  if (matchedIds.size > 0) {
    return {
      blockedByLocalOnly: true,
      matchedKnowledgeIds: Array.from(matchedIds),
      blockReason: LOCAL_ONLY_ONLINE_REVIEW_BLOCK_REASON,
    };
  }

  return { blockedByLocalOnly: false, matchedKnowledgeIds: [] };
}

function sanitizeTextForOnlineReview(raw: string): {
  text: string;
  redactionCount: number;
} {
  let count = 0;
  const replaceAndCount = (
    input: string,
    regex: RegExp,
    replacement: string
  ): string =>
    input.replace(regex, () => {
      count += 1;
      return replacement;
    });

  let result = raw;
  result = replaceAndCount(
    result,
    /([?&](?:key|api_key|apikey|token|access_token)=)([^&#\s"'<>]+)/gi,
    '$1[REDACTED]'
  );
  result = replaceAndCount(
    result,
    /\b(?:sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{10,})\b/g,
    '[已脱敏密钥]'
  );
  result = replaceAndCount(
    result,
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    '[已脱敏邮箱]'
  );
  // 中国大陆手机号（含可选 +86 / 86 与连字符/空格分隔）
  result = replaceAndCount(
    result,
    /(?:\+?86[-\s]?)?(?<!\d)1[3-9]\d(?:[-\s]?\d{4}){2}(?!\d)/g,
    '[已脱敏电话]'
  );
  // 中国大陆座机号 / 400 电话
  result = replaceAndCount(
    result,
    /(?<!\d)(?:\(?0\d{2,3}\)?[-\s]?\d{7,8}|400[-\s]?\d{3}[-\s]?\d{4})(?!\d)/g,
    '[已脱敏电话]'
  );
  // 18 位身份证号（含末位 X/x）
  result = replaceAndCount(
    result,
    /(?<!\d)\d{17}[\dXx](?!\d)/g,
    '[已脱敏编号]'
  );
  // 其余 10-20 位连续长数字编号（银行卡/订单/证件号等）
  result = replaceAndCount(
    result,
    /(?<!\d)\d{10,20}(?!\d)/g,
    '[已脱敏编号]'
  );

  return { text: result, redactionCount: count };
}

/** 统一外发隐私脱敏入口（手机号、座机、邮箱、身份证/长数字编号、密钥与查询令牌） */
export function sanitizeTextForExternal(raw: string): string {
  return sanitizeTextForOnlineReview(raw).text;
}

/**
 * 外发知识卡统一脱敏与权限复查：
 * - 在线外发（isOnline=true）时强制复查 localOnly !== true，命中则拦截返回 null；
 * - 对所有可能外发字段（title/summary/mantra/coreMechanism/commonPitfall/exampleDialogue/sourceLabel/sectionTitle/rawSourceText/userNote）统一执行隐私脱敏；
 * - 严格复查 allowUserNote，未显式开启时一律清空 userNote。
 */
export function sanitizeKnowledgeItemForExternal(
  item: KnowledgeItem,
  options: { allowUserNote: boolean; isOnline: boolean }
): KnowledgeItem | null {
  if (options.isOnline && item.localOnly === true) {
    return null;
  }
  const allowNote = options.allowUserNote === true;
  if (!options.isOnline) {
    return allowNote ? item : { ...item, userNote: '' };
  }
  return {
    ...item,
    title: sanitizeTextForExternal(item.title),
    sourceLabel: sanitizeTextForExternal(item.sourceLabel),
    summary: sanitizeTextForExternal(item.summary),
    coreMechanism: sanitizeTextForExternal(item.coreMechanism),
    commonPitfall: sanitizeTextForExternal(item.commonPitfall),
    mantra: sanitizeTextForExternal(item.mantra),
    exampleDialogue: sanitizeTextForExternal(item.exampleDialogue),
    sectionTitle: sanitizeTextForExternal(item.sectionTitle ?? ''),
    rawSourceText: sanitizeTextForExternal(item.rawSourceText ?? ''),
    bookTitle: sanitizeTextForExternal(item.bookTitle ?? ''),
    bookAuthor: sanitizeTextForExternal(item.bookAuthor ?? ''),
    chapterTitle: sanitizeTextForExternal(item.chapterTitle ?? ''),
    lifeCase: sanitizeTextForExternal(item.lifeCase ?? ''),
    userNote: allowNote ? sanitizeTextForExternal(item.userNote ?? '') : '',
  };
}

/**
 * 在线复盘唯一脱敏载荷构建函数，供 `getOnlineReviewPreview` 与 `reviewVoiceSession` / `finishVoiceSession`
 * 100% 共用，确保“用户看到的预览”与“实际出站发给 LLM 的内容及附带知识卡目录”严格 1:1 一致：
 * - 统一脱敏邮箱（`[已脱敏邮箱]`）、中国手机号/座机号（`[已脱敏电话]`）、身份证/长数字串（`[已脱敏编号]`）；
 * - 过滤所有 `localOnly === true` 的知识卡后再按脱敏转写相关度检索附带目录。
 */
export function buildRedactedOnlineVoiceReviewPayload(
  session: Pick<
    VoiceSession,
    'transcript' | 'citedKnowledgeIds' | 'loadedKnowledgeIds'
  >,
  allKnowledgeItems: readonly KnowledgeItem[],
  targetEndpoint: EndpointConfig | null
): RedactedOnlineVoiceReviewPayload {
  let redactionCount = 0;
  const redactedTranscript: VoiceTranscriptEntry[] = [];

  for (const entry of session.transcript) {
    const trimmed = entry.text.trim();
    if (!trimmed) continue;
    const { text: sanitizedText, redactionCount: textCount } =
      sanitizeTextForOnlineReview(trimmed);
    redactionCount += textCount;

    let sanitizedToolCall = entry.toolCall;
    if (entry.toolCall?.summary) {
      const { text: sanitizedSummary, redactionCount: summaryCount } =
        sanitizeTextForOnlineReview(entry.toolCall.summary);
      redactionCount += summaryCount;
      sanitizedToolCall = {
        ...entry.toolCall,
        summary: sanitizedSummary,
      };
    }

    let sanitizedCoachingTip: string | undefined;
    if (entry.coachingTip?.trim()) {
      const { text: cleanTip, redactionCount: tipCount } =
        sanitizeTextForOnlineReview(entry.coachingTip.trim());
      redactionCount += tipCount;
      if (cleanTip) {
        sanitizedCoachingTip = cleanTip.slice(0, 400);
      }
    }

    // 在线复盘脱敏载荷仅保留文字对话、脱敏纠偏提示与工具摘要，严禁外发本机 audioUri 录音数据
    redactedTranscript.push({
      role: entry.role,
      text: sanitizedText,
      ...(entry.timestamp ? { timestamp: entry.timestamp } : {}),
      ...(sanitizedToolCall ? { toolCall: sanitizedToolCall } : {}),
      ...(sanitizedCoachingTip ? { coachingTip: sanitizedCoachingTip } : {}),
    });
  }

  const redactedPreviewText =
    redactedTranscript.length === 0
      ? '（暂无对话转写内容）'
      : redactedTranscript
          .map((entry) => {
            const roleLabel = entry.role === 'user' ? '我' : '教练';
            return `${roleLabel}：${entry.text}`;
          })
          .join('\n');

  // 严禁任何 localOnly 卡片进入在线复盘附带知识卡目录
  const onlineSafeKnowledge = allKnowledgeItems.filter(
    (card) => card.localOnly !== true
  );
  const transcriptQuery = redactedTranscript.map((e) => e.text).join(' ');
  const relevantHits = searchKnowledge(onlineSafeKnowledge, transcriptQuery, 12);
  const catalogMap = new Map<string, KnowledgeItem>();

  for (const hit of relevantHits) {
    catalogMap.set(hit.item.id, hit.item);
  }
  for (const id of [
    ...(session.citedKnowledgeIds ?? []),
    ...(session.loadedKnowledgeIds ?? []),
  ]) {
    if (catalogMap.size >= 12) break;
    const item = onlineSafeKnowledge.find((k) => k.id === id);
    if (item && !catalogMap.has(item.id)) {
      catalogMap.set(item.id, item);
    }
  }

  const rawCatalog = Array.from(catalogMap.values()).slice(0, 12);
  // 附带知识目录同源脱敏：对每张附带卡的 title / mantra / summary 全部执行与对话相同的敏感信息脱敏，
  // 确保预览结构体 attachedKnowledgeItems 与实际发送给 LLM 的目录文本 100% 一致，绝不夹带未脱敏口诀！
  const attachedKnowledgeCatalog: KnowledgeItem[] = [];
  const attachedKnowledgeItems: RedactedOnlineVoiceReviewKnowledgeItem[] = [];

  for (const item of rawCatalog) {
    const titleRedacted = sanitizeTextForOnlineReview(item.title);
    const mantraRedacted = sanitizeTextForOnlineReview(item.mantra);
    const summaryRedacted = sanitizeTextForOnlineReview(item.summary);
    const coreRedacted = sanitizeTextForOnlineReview(item.coreMechanism);
    const pitfallRedacted = sanitizeTextForOnlineReview(item.commonPitfall);
    const exampleRedacted = sanitizeTextForOnlineReview(item.exampleDialogue);

    redactionCount +=
      titleRedacted.redactionCount +
      mantraRedacted.redactionCount +
      summaryRedacted.redactionCount;

    attachedKnowledgeCatalog.push({
      ...item,
      title: titleRedacted.text,
      mantra: mantraRedacted.text,
      summary: summaryRedacted.text,
      coreMechanism: coreRedacted.text,
      commonPitfall: pitfallRedacted.text,
      exampleDialogue: exampleRedacted.text,
      userNote: '',
    });

    attachedKnowledgeItems.push({
      id: item.id,
      title: titleRedacted.text,
      mantra: mantraRedacted.text,
      summary: summaryRedacted.text,
    });
  }

  return {
    endpointId: targetEndpoint?.id ?? null,
    endpointName: targetEndpoint?.name ?? null,
    model: targetEndpoint
      ? resolveEffectiveTextModelForEndpoint(targetEndpoint)
      : null,
    baseUrl: targetEndpoint?.baseUrl ?? null,
    redactedTranscript,
    redactedPreviewText,
    attachedKnowledgeItems,
    attachedKnowledgeCatalog,
    redactionCount,
  };
}

const RAW_EXCERPT_SHORT_FULL_LIMIT = 320;
const RAW_EXCERPT_WINDOW_SIZE = 280;
const RAW_EXCERPT_STOPWORDS_REGEX =
  /(?:请帮我|麻烦帮我|请问一下|请问|请讲讲|帮我|给我|查一下|找一下|讲一下|讲讲|说说|介绍一下|解释一下|怎么解释|怎样解释|如何解释|能否解释|可以解释|帮我解释|这一节|本节|这一章|本章|这本书|本书|书里|书中|书上|这一段|这段原文|原文里|选段里|什么是|是什么|有没有提及|有没有提到|是否提到|是否提及|提没提到|有没有讲到?|讲没讲|讲的是什么|讲了什么|说了什么|写了什么|有哪些|相关内容|相关|内容|怎么|怎样|如何|为什么|为何|关于|里面有|里面|里的|中的|一下)/g;
const RAW_EXCERPT_TERM_SPLIT_REGEX =
  /[的了里帮我请讲说问查找看你他她它们是在有和与就也都这那个吧吗呢啊呀《》「」『』【】（）()“”"'，。！？、；：:,.!?\s]+/;

export interface RelevantRawExcerptWithLocation {
  rawExcerpt: string;
  excerptStart: number;
  excerptEnd: number;
}

/**
 * 从知识卡原始正文 `rawSourceText` 中提取与查询词最相关的原文片段（约 240–320 字）及其字符定位区间：
 * - 先执行邮箱/电话/身份证/密钥脱敏；
 * - 若原文较短（<= 320 字）直接完整返回；
 * - 若原文较长，优先围绕非标题细节查询词/专有代号居中截取窗口，确保 Live 语音与前端原文高亮抽屉可直接定位出处。
 */
export function extractRelevantRawExcerptWithLocation(
  rawSourceText: string | null | undefined,
  query: string,
  cardTitle = ''
): RelevantRawExcerptWithLocation {
  const normalized = (rawSourceText ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!normalized) {
    return { rawExcerpt: '', excerptStart: 0, excerptEnd: 0 };
  }

  const sanitized = sanitizeTextForOnlineReview(normalized).text;
  if (sanitized.length <= RAW_EXCERPT_SHORT_FULL_LIMIT) {
    return {
      rawExcerpt: sanitized,
      excerptStart: 0,
      excerptEnd: sanitized.length,
    };
  }

  const lowerText = sanitized.toLowerCase();
  const lowerTitle = cardTitle.trim().toLowerCase();
  const cleanedQuery = query.trim();

  // 收集候选锚点词：引号/书名号内短语、英文数字词元、中文内容词块及其 2-3 字 n-gram
  const termWeights = new Map<string, number>();
  const addTerm = (rawTerm: string, baseMultiplier = 1) => {
    const term = rawTerm.trim().toLowerCase();
    if (term.length < 2) return;
    const isDetailTerm = !lowerTitle || !lowerTitle.includes(term);
    const weight =
      Math.min(term.length, 8) * (isDetailTerm ? 3 : 1) * baseMultiplier;
    const existing = termWeights.get(term) ?? 0;
    if (weight > existing) {
      termWeights.set(term, weight);
    }
  };

  const quotedMatches =
    cleanedQuery.match(/[《「『“‘"]([^》」』”’"]{2,40})[》」』”’"]/g) ?? [];
  for (const m of quotedMatches) {
    addTerm(m.slice(1, -1), 1.5);
  }

  const stripped = cleanedQuery.replace(RAW_EXCERPT_STOPWORDS_REGEX, ' ').trim();
  const parts = stripped
    .split(RAW_EXCERPT_TERM_SPLIT_REGEX)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2);

  for (const part of parts) {
    addTerm(part, 1.4);
    const alphaTokens = part.match(/[A-Za-z0-9_-]{2,}/g) ?? [];
    for (const token of alphaTokens) {
      addTerm(token, 1.5);
    }
    const zhOnly = part.replace(/[^一-龥]/g, '');
    if (zhOnly.length >= 2) {
      addTerm(zhOnly, 1.4);
      if (zhOnly.length >= 3) {
        for (let i = 0; i <= zhOnly.length - 3; i += 1) {
          addTerm(zhOnly.slice(i, i + 3), 1.1);
        }
      }
      if (zhOnly.length >= 2) {
        for (let i = 0; i <= zhOnly.length - 2; i += 1) {
          addTerm(zhOnly.slice(i, i + 2), 0.9);
        }
      }
    }
  }

  const candidateCenters: number[] = [];
  const entries = Array.from(termWeights.entries()).sort((a, b) => b[1] - a[1]);

  for (const [term] of entries) {
    let searchFrom = 0;
    let foundForTerm = 0;
    while (foundForTerm < 4 && candidateCenters.length < 80) {
      const idx = lowerText.indexOf(term, searchFrom);
      if (idx === -1) break;
      candidateCenters.push(idx + Math.floor(term.length / 2));
      searchFrom = idx + term.length;
      foundForTerm += 1;
    }
  }

  if (candidateCenters.length === 0) {
    const end = Math.min(sanitized.length, RAW_EXCERPT_WINDOW_SIZE);
    return {
      rawExcerpt: `${sanitized.slice(0, end).trim()}…`,
      excerptStart: 0,
      excerptEnd: end,
    };
  }

  const halfWindow = Math.floor(RAW_EXCERPT_WINDOW_SIZE / 2);
  let bestStart = 0;
  let bestEnd = Math.min(sanitized.length, RAW_EXCERPT_WINDOW_SIZE);
  let bestScore = -1;

  for (const center of candidateCenters) {
    let start = Math.max(0, center - halfWindow);
    let end = Math.min(sanitized.length, start + RAW_EXCERPT_WINDOW_SIZE);
    if (end - start < RAW_EXCERPT_WINDOW_SIZE && end === sanitized.length) {
      start = Math.max(0, end - RAW_EXCERPT_WINDOW_SIZE);
    }
    const windowLower = lowerText.slice(start, end);
    let score = 0;
    for (const [term, weight] of entries) {
      if (windowLower.includes(term)) {
        score += weight;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestStart = start;
      bestEnd = end;
    }
  }

  const excerptBody = sanitized.slice(bestStart, bestEnd).trim();
  const prefix = bestStart > 0 ? '…' : '';
  const suffix = bestEnd < sanitized.length ? '…' : '';
  return {
    rawExcerpt: `${prefix}${excerptBody}${suffix}`,
    excerptStart: bestStart,
    excerptEnd: bestEnd,
  };
}

/**
 * 从知识卡原始正文 `rawSourceText` 中提取与查询词最相关的原文片段（约 240–320 字）。
 */
export function extractRelevantRawExcerpt(
  rawSourceText: string | null | undefined,
  query: string,
  cardTitle = ''
): string {
  return extractRelevantRawExcerptWithLocation(
    rawSourceText,
    query,
    cardTitle
  ).rawExcerpt;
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
    model: resolveEffectiveTextModelForEndpoint(endpoint),
    apiKey,
    requiresApiKey: endpoint.requiresApiKey,
  });
}

async function resolveLockedEndpointLLM(
  deps: Pick<
    AppServiceDeps,
    'endpointConfigStore' | 'secretStore' | 'createLLMProvider'
  >,
  endpointId: string
): Promise<
  | {
      ok: true;
      endpoint: EndpointConfig;
      provider: LLMProvider;
      apiKey: string | null;
    }
  | { ok: false; reason: string }
> {
  const cleanId = endpointId.trim();
  if (!cleanId) {
    return { ok: false, reason: '未指定有效的在线复盘端点 ID' };
  }
  const endpoint = await deps.endpointConfigStore.getEndpoint(cleanId);
  if (!endpoint) {
    return {
      ok: false,
      reason: `目标端点（${cleanId}）已不存在，已安全回落本地规则复盘`,
    };
  }
  if (endpoint.providerId === OPENAI_REALTIME_PROVIDER_ID) {
    return { ok: false, reason: '请使用独立配置的文字服务发起在线复盘。' };
  }
  const apiKey = await deps.secretStore.getApiKey(endpoint.id);
  if (endpoint.requiresApiKey && (!apiKey || apiKey.trim().length === 0)) {
    return {
      ok: false,
      reason: `端点「${endpoint.name}」未配置可用 API Key，已安全回落本地规则复盘`,
    };
  }
  return {
    ok: true,
    endpoint,
    provider: createLLMForEndpoint(deps, endpoint, apiKey),
    apiKey,
  };
}

// After restarting the app we may no longer have a chapter filter. Never
// expand a past call to the entire library, especially newly imported notes.
function previouslyUsedKnowledge(session: VoiceSession, all: KnowledgeItem[]): KnowledgeItem[] {
  const ids = new Set([...session.loadedKnowledgeIds, ...session.citedKnowledgeIds]);
  return all.filter(item => ids.has(item.id));
}

const BOOK_SCOPE_TARGET_MISSING_MESSAGE = '请先选择要围绕练习的书籍或章节';
const SECTION_NOT_FOUND_NOTICE =
  '这一节暂未提到该内容，可保持当前范围或手动放宽到全书/跨书';
const BOOK_NOT_FOUND_NOTICE =
  '本书暂未提到该内容，可保持当前范围或手动放宽到全书/跨书';

function normalizeVoiceBookScope(
  scope?: VoiceBookScope | null
): VoiceBookScope {
  if (scope === 'section_only' || scope === 'book_only' || scope === 'all') {
    return scope;
  }
  return 'all';
}

function filterItemsByBookScopeFailClosed(
  items: readonly KnowledgeItem[],
  scope: {
    bookScope: VoiceBookScope;
    scopedBookId?: string | null;
    scopedChapterId?: string | null;
    scopedCardId?: string | null;
  }
):
  | { ok: true; items: KnowledgeItem[] }
  | {
      ok: false;
      code: 'BOOK_SCOPE_TARGET_MISSING';
      message: string;
      items: KnowledgeItem[];
    } {
  const bookScope = normalizeVoiceBookScope(scope.bookScope);
  const scopedBookId = scope.scopedBookId?.trim() || null;
  const scopedChapterId = scope.scopedChapterId?.trim() || null;
  const scopedCardId = scope.scopedCardId?.trim() || null;

  if (bookScope === 'section_only') {
    if (!scopedCardId && !scopedChapterId) {
      return {
        ok: false,
        code: 'BOOK_SCOPE_TARGET_MISSING',
        message: BOOK_SCOPE_TARGET_MISSING_MESSAGE,
        items: [],
      };
    }
    return {
      ok: true,
      items: items.filter((item) =>
        scopedCardId
          ? item.id === scopedCardId
          : item.chapterId?.trim() === scopedChapterId
      ),
    };
  }

  if (bookScope === 'book_only') {
    if (!scopedBookId) {
      return {
        ok: false,
        code: 'BOOK_SCOPE_TARGET_MISSING',
        message: BOOK_SCOPE_TARGET_MISSING_MESSAGE,
        items: [],
      };
    }
    return {
      ok: true,
      items: items.filter((item) => item.bookId?.trim() === scopedBookId),
    };
  }

  return { ok: true, items: [...items] };
}

function extractGroundingContentChunks(query: string): string[] {
  const stripped = query.replace(RAW_EXCERPT_STOPWORDS_REGEX, ' ').trim();
  if (!stripped) return [];
  const rawParts = stripped
    .split(RAW_EXCERPT_TERM_SPLIT_REGEX)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const chunks: string[] = [];
  for (const part of rawParts) {
    const alphaMatches = part.match(/[A-Za-z0-9_-]{2,}/g) ?? [];
    for (const token of alphaMatches) {
      chunks.push(token.toLowerCase());
    }
    const zhOnly = part.replace(/[^一-龥]/g, '');
    if (zhOnly.length >= 2) {
      chunks.push(zhOnly);
      if (zhOnly.length >= 3) {
        for (let i = 0; i <= zhOnly.length - 2; i += 1) {
          chunks.push(zhOnly.slice(i, i + 2));
        }
      }
    }
  }
  return Array.from(new Set(chunks));
}

function buildGroundingCardHaystack(item: KnowledgeItem): string {
  return [
    item.title,
    item.bookTitle ?? '',
    item.bookAuthor ?? '',
    item.chapterTitle ?? '',
    item.sectionTitle ?? '',
    item.sourceLabel,
    item.summary,
    item.mantra,
    item.coreMechanism,
    item.commonPitfall,
    item.exampleDialogue,
    item.lifeCase ?? '',
    item.rawSourceText ?? '',
  ]
    .join('\n')
    .toLowerCase();
}

function toTurnGroundingCitation(
  item: KnowledgeItem,
  query: string,
  isOffline: boolean
): TurnGroundingCitation {
  const safeItem = isOffline
    ? item
    : sanitizeKnowledgeItemForExternal(item, {
        allowUserNote: false,
        isOnline: true,
      }) ?? item;
  const sourceText =
    safeItem.rawSourceText?.trim() ||
    safeItem.summary?.trim() ||
    safeItem.coreMechanism?.trim() ||
    safeItem.mantra?.trim() ||
    '';
  const excerpt =
    extractRelevantRawExcerpt(sourceText, query, safeItem.title) ||
    sourceText.slice(0, 280);
  return {
    cardId: safeItem.id,
    bookId: safeItem.bookId ?? null,
    bookTitle: safeItem.bookTitle?.trim() || safeItem.sourceLabel?.trim() || '',
    chapterTitle:
      safeItem.chapterTitle?.trim() || safeItem.sectionTitle?.trim() || '',
    cardTitle: safeItem.title.trim(),
    excerpt,
  };
}

const globalActiveSystemInstructions = new Map<string, string>();

/**
 * 查询指定活跃语音会话当前真实注入模型的系统指令（未活跃或已清理时返回 null）。
 * 供 Store 在 sendVoiceText 等路径精确核对摘录是否真实存在于模型系统指令中，避免仅凭 loadedIdSet 误报 sentToModel。
 */
export function getActiveSystemInstruction(sessionId: string): string | null {
  const cleanSessionId = sessionId.trim();
  if (!cleanSessionId) return null;
  return globalActiveSystemInstructions.get(cleanSessionId) ?? null;
}

export function createVoiceUseCases(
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
  > & {
    resolveVoiceProvider?: VoiceUseCaseProviderResolver;
  }
): VoiceUseCases {
  const clock = deps.clock ?? (() => new Date());
  const idGenerator = deps.idGenerator ?? defaultIdGenerator;
  const activeHandles = new Map<string, VoiceSessionHandle>();
  const activeProviders = new Map<string, VoiceProvider>();
  const activeSessionSystemInstructions = new Map<string, string>();
  interface VoiceSessionContextSnapshot {
    scenarioRole: string | null;
    scenarioPrompt: string | null;
    practiceScenario: string | null;
    bookScope: VoiceBookScope;
    scopedBookId: string | null;
    scopedChapterId: string | null;
    scopedCardId: string | null;
    boundPassage: BoundPracticePassage | null;
    bookTitle: string | null;
    chapterTitle: string | null;
    chapterCardIds: string[];
  }

  const activeSessionSettings = new Map<
    string,
    { topicId: VoiceConversationTopicId; enableLiveCoachingTips: boolean }
  >();
  const activeSessionContexts = new Map<string, VoiceSessionContextSnapshot>();
  /** 持久保留每个会话的完整上下文快照（即使 handle.close() 后仍可供复盘使用场景/书名/角色） */
  const sessionReviewContexts = new Map<string, VoiceSessionContextSnapshot>();
  const activeSessionBookScopes = new Map<string, VoiceSessionBookScopeState>();
  /** 持久保留每个会话最后生效的范围（即使 handle.close() 后仍可供 finishVoiceSession / reviewVoiceSession 严格隔离） */
  const sessionReviewBookScopes = new Map<string, VoiceSessionBookScopeState>();
  const sessionBoundPassages = new Map<string, BoundPracticePassage>();
  const sessionRealUserUtteranceCounts = new Map<string, number>();
  const activeLiveTurnRoles = new Map<string, ChatRole>();
  const sessionEpochGuards = new Map<string, () => boolean>();

  const rememberBoundedMapEntry = <V>(
    map: Map<string, V>,
    key: string,
    value: V,
    maxSize = 200
  ) => {
    map.set(key, value);
    if (map.size > maxSize) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) {
        map.delete(oldestKey);
      }
    }
  };

  const setActiveSystemInstruction = (
    sessionId: string,
    instruction: string
  ): void => {
    const cleanId = sessionId.trim();
    if (!cleanId) return;
    activeSessionSystemInstructions.set(cleanId, instruction);
    rememberBoundedMapEntry(
      globalActiveSystemInstructions,
      cleanId,
      instruction
    );
  };

  const deleteActiveSystemInstruction = (sessionId: string): void => {
    const cleanId = sessionId.trim();
    if (!cleanId) return;
    activeSessionSystemInstructions.delete(cleanId);
    globalActiveSystemInstructions.delete(cleanId);
  };

  const getSessionActiveSystemInstruction = (
    sessionId: string
  ): string | null => {
    const cleanId = sessionId.trim();
    if (!cleanId) return null;
    return activeSessionSystemInstructions.get(cleanId) ?? null;
  };

  const setSessionBookScope = (
    sessionId: string,
    scope: SetSessionBookScopeInput
  ): void => {
    const cleanSessionId = sessionId.trim();
    if (!cleanSessionId) return;
    const prev = activeSessionBookScopes.get(cleanSessionId);
    const nextBookScope: VoiceBookScope = normalizeVoiceBookScope(
      scope.bookScope
    );
    const nextScopedBookId =
      scope.scopedBookId !== undefined
        ? scope.scopedBookId?.trim() || null
        : prev?.scopedBookId ?? null;
    const nextScopedChapterId =
      scope.scopedChapterId !== undefined
        ? scope.scopedChapterId?.trim() || null
        : prev?.scopedChapterId ?? null;
    const includeScopedCardId =
      scope.scopedCardId !== undefined ||
      prev?.scopedCardId !== undefined ||
      nextBookScope === 'section_only';
    const nextScopedCardId =
      scope.scopedCardId !== undefined
        ? scope.scopedCardId?.trim() || null
        : prev?.scopedCardId ?? null;
    const nextState: VoiceSessionBookScopeState = {
      bookScope: nextBookScope,
      scopedBookId: nextScopedBookId,
      scopedChapterId: nextScopedChapterId,
      ...(includeScopedCardId ? { scopedCardId: nextScopedCardId } : {}),
    };
    activeSessionBookScopes.set(cleanSessionId, nextState);
    rememberBoundedMapEntry(sessionReviewBookScopes, cleanSessionId, nextState);

    const existingCtx =
      activeSessionContexts.get(cleanSessionId) ??
      sessionReviewContexts.get(cleanSessionId) ??
      null;
    if (existingCtx) {
      const updatedCtx: VoiceSessionContextSnapshot = {
        ...existingCtx,
        bookScope: nextBookScope,
        scopedBookId: nextScopedBookId,
        scopedChapterId: nextScopedChapterId,
        scopedCardId: nextScopedCardId,
      };
      if (activeSessionContexts.has(cleanSessionId)) {
        activeSessionContexts.set(cleanSessionId, updatedCtx);
      }
      rememberBoundedMapEntry(sessionReviewContexts, cleanSessionId, updatedCtx);
    }

    const activeProvider = activeProviders.get(cleanSessionId);
    if (activeProvider instanceof DeviceSpeechVoiceProvider) {
      activeProvider.setBookScopeConfig(nextState);
    }
  };

  const getSessionBookScope = (
    sessionId: string
  ): VoiceSessionBookScopeState | null => {
    const cleanSessionId = sessionId.trim();
    if (!cleanSessionId) return null;
    const state = activeSessionBookScopes.get(cleanSessionId);
    return state ? { ...state } : null;
  };

  const rebuildAndSyncSessionContext = async (
    cleanSessionId: string,
    explicitHandle?: VoiceSessionHandle | null,
    syncOptions?: { clearBoundPassage?: boolean; reasonLabel?: string }
  ): Promise<SyncSessionContextResult> => {
    const [existingSession, voicePrefs] = await Promise.all([
      deps.repository.voiceRepo.getSession(cleanSessionId),
      deps.endpointConfigStore.getVoicePreferences(),
    ]);

    const targetHandle =
      explicitHandle ?? activeHandles.get(cleanSessionId) ?? null;
    const activeProvider = activeProviders.get(cleanSessionId);
    const transport: VoiceTransport | null =
      targetHandle?.transport ??
      activeProvider?.transport ??
      existingSession?.transport ??
      null;
    const isOnlineTransport =
      transport !== null ? transport !== 'device_speech' : false;

    const allowUserNote = voicePrefs.allowUserNoteInVoiceTools === true;
    const prevSettings = activeSessionSettings.get(cleanSessionId) ?? {
      topicId: 'free_chat' as VoiceConversationTopicId,
      enableLiveCoachingTips: true,
    };
    const preservedCtx =
      activeSessionContexts.get(cleanSessionId) ??
      sessionReviewContexts.get(cleanSessionId) ??
      null;
    const currentScope =
      activeSessionBookScopes.get(cleanSessionId) ??
      sessionReviewBookScopes.get(cleanSessionId) ??
      null;
    const preservedBookScope: VoiceBookScope =
      currentScope?.bookScope ?? preservedCtx?.bookScope ?? 'all';
    const preservedScopedCardId =
      currentScope?.scopedCardId ?? preservedCtx?.scopedCardId ?? null;
    const rawPreservedPassage = syncOptions?.clearBoundPassage
      ? null
      : sessionBoundPassages.get(cleanSessionId) ??
        preservedCtx?.boundPassage ??
        null;
    const safePreservedPassage =
      rawPreservedPassage &&
      (!isOnlineTransport || rawPreservedPassage.localOnly !== true)
        ? rawPreservedPassage
        : null;

    const loadedIds = existingSession?.loadedKnowledgeIds ?? [];
    const loadedItems: KnowledgeItem[] = [];
    for (const id of loadedIds) {
      const item = await deps.repository.knowledgeRepo.getItem(id);
      if (item) loadedItems.push(item);
    }
    const effectiveLoadedKnowledge = isOnlineTransport
      ? loadedItems.filter((item) => item.localOnly !== true)
      : loadedItems;
    const instructionKnowledge = prepareLoadedKnowledgeForInstruction(
      effectiveLoadedKnowledge,
      isOnlineTransport,
      allowUserNote
    );

    const preservedBookTitle =
      preservedCtx?.bookTitle?.trim() ||
      safePreservedPassage?.bookTitle?.trim() ||
      effectiveLoadedKnowledge[0]?.bookTitle?.trim() ||
      undefined;
    const preservedChapterTitle =
      preservedCtx?.chapterTitle?.trim() ||
      safePreservedPassage?.chapterTitle?.trim() ||
      effectiveLoadedKnowledge[0]?.chapterTitle?.trim() ||
      undefined;
    const preservedPracticeScenario =
      preservedCtx?.practiceScenario?.trim() || undefined;
    const preservedScenarioRole =
      preservedCtx?.scenarioRole?.trim() || undefined;
    const preservedScenarioPrompt =
      preservedCtx?.scenarioPrompt?.trim() || undefined;

    let instructionChapterCards: KnowledgeItem[] | undefined;
    if (preservedCtx && preservedCtx.chapterCardIds.length > 0) {
      const chapterItems: KnowledgeItem[] = [];
      for (const cid of preservedCtx.chapterCardIds) {
        const card = await deps.repository.knowledgeRepo.getItem(cid);
        if (card && (!isOnlineTransport || card.localOnly !== true)) {
          chapterItems.push(card);
        }
      }
      if (chapterItems.length > 0) {
        instructionChapterCards = prepareLoadedKnowledgeForInstruction(
          chapterItems,
          isOnlineTransport,
          allowUserNote
        );
      }
    }

    let syncBookOutline = '';
    const syncScopedBookId = currentScope?.scopedBookId?.trim() || null;
    if (preservedBookScope === 'book_only' && syncScopedBookId) {
      const allCardsForOutline = await deps.repository.knowledgeRepo.listItems();
      const sameBookCards = allCardsForOutline.filter(
        (c) => c.bookId?.trim() === syncScopedBookId || c.sourceGroupId?.trim() === syncScopedBookId
      );
      syncBookOutline = buildPermittedBookOutline(sameBookCards, isOnlineTransport);
    }

    const nextInstruction = buildVoiceSystemInstruction(
      existingSession?.voiceMode ?? 'doc_quiz',
      instructionKnowledge,
      allowUserNote,
      {
        transport: transport ?? 'device_speech',
        topicId: prevSettings.topicId,
        enableLiveCoachingTips: prevSettings.enableLiveCoachingTips,
        bookScope: preservedBookScope,
        ...(syncBookOutline ? { bookOutline: syncBookOutline } : {}),
        ...(preservedScopedCardId
          ? { scopedCardId: preservedScopedCardId }
          : {}),
        ...(preservedBookTitle ? { bookTitle: preservedBookTitle } : {}),
        ...(preservedChapterTitle
          ? { chapterTitle: preservedChapterTitle }
          : {}),
        ...(preservedPracticeScenario
          ? { practiceScenario: preservedPracticeScenario }
          : {}),
        ...(instructionChapterCards
          ? { chapterCards: instructionChapterCards }
          : {}),
        ...(safePreservedPassage
          ? { boundPassage: safePreservedPassage }
          : {}),
        ...(preservedScenarioRole
          ? { scenarioRole: preservedScenarioRole }
          : {}),
        ...(preservedScenarioPrompt
          ? { scenarioPrompt: preservedScenarioPrompt }
          : {}),
      }
    );

    if (activeProvider instanceof DeviceSpeechVoiceProvider) {
      if (syncOptions?.clearBoundPassage) {
        activeProvider.clearBoundPassage();
      } else {
        activeProvider.setBoundPassage(safePreservedPassage);
      }
      if (currentScope) {
        activeProvider.setBookScopeConfig(currentScope);
      }
      const scopedKnowledgeItems =
        await loadKnowledgeBaseForSession(cleanSessionId);
      activeProvider.setKnowledgeBase(scopedKnowledgeItems);
      activeProvider.setKnowledgeBaseLoader(() =>
        loadKnowledgeBaseForSession(cleanSessionId)
      );
    }

    if (transport === 'device_speech') {
      if (targetHandle && typeof targetHandle.updateContext === 'function') {
        try {
          await targetHandle.updateContext(nextInstruction);
        } catch {
          // 离线 provider 状态已同步，句柄关闭时无需重连
        }
      }
      setActiveSystemInstruction(cleanSessionId, nextInstruction);
      return {
        updated: true,
        needsReconnect: false,
        systemInstruction: nextInstruction,
      };
    }

    // A new session keeps the previously authorized selection out of the current context.
    if (isRealtimeVoiceTransport(transport)) {
      if (transport === 'gemini_live' && targetHandle && typeof targetHandle.updateContext === 'function') {
        try {
          await targetHandle.updateContext(nextInstruction);
        } catch {
          // 连接关闭或握手未就绪时由 needsReconnect 兜底
        }
      }
      setActiveSystemInstruction(cleanSessionId, nextInstruction);
      return {
        updated: true,
        needsReconnect: true,
        systemInstruction: nextInstruction,
        reason:
          transport === OPENAI_REALTIME_TRANSPORT
            ? 'OpenAI Realtime 实时会话切换学习材料需平滑重连以彻底生效。'
            : 'Gemini Live 实时 WebSocket 协议不支持在线覆盖握手系统指令，需平滑重连以彻底生效。',
      };
    }

    // TurnAudio 或支持动态替换系统指令的在线通道：立即下发重建后的指令
    if (targetHandle && typeof targetHandle.updateContext === 'function') {
      try {
        await targetHandle.updateContext(nextInstruction);
        setActiveSystemInstruction(cleanSessionId, nextInstruction);
        return {
          updated: true,
          needsReconnect: false,
          systemInstruction: nextInstruction,
        };
      } catch (err) {
        return {
          updated: true,
          needsReconnect: true,
          systemInstruction: nextInstruction,
          reason: extractErrorMessage(err),
        };
      }
    }

    if (isOnlineTransport) {
      return {
        updated: true,
        needsReconnect: true,
        systemInstruction: nextInstruction,
        reason: `${syncOptions?.reasonLabel ?? '会话上下文'}已更新，当前在线通道不支持热替换系统指令，请平滑重连生效。`,
      };
    }

    setActiveSystemInstruction(cleanSessionId, nextInstruction);
    return {
      updated: true,
      needsReconnect: false,
      systemInstruction: nextInstruction,
    };
  };

  const clearSessionBoundPassage = async (
    sessionId: string,
    handle?: VoiceSessionHandle | null
  ): Promise<SyncSessionContextResult> => {
    const cleanSessionId = sessionId.trim();
    if (!cleanSessionId) {
      return { updated: false, needsReconnect: false };
    }

    const hadBoundPassage = sessionBoundPassages.delete(cleanSessionId);
    let hadContext = false;
    const activeCtx = activeSessionContexts.get(cleanSessionId);
    if (activeCtx) {
      hadContext = true;
      activeSessionContexts.set(cleanSessionId, {
        ...activeCtx,
        boundPassage: null,
      });
    }
    const reviewCtx = sessionReviewContexts.get(cleanSessionId);
    if (reviewCtx) {
      hadContext = true;
      rememberBoundedMapEntry(sessionReviewContexts, cleanSessionId, {
        ...reviewCtx,
        boundPassage: null,
      });
    }

    const activeProvider = activeProviders.get(cleanSessionId);
    if (activeProvider instanceof DeviceSpeechVoiceProvider) {
      activeProvider.clearBoundPassage();
    }

    const existingSession =
      await deps.repository.voiceRepo.getSession(cleanSessionId);
    const hasAnyTarget =
      hadBoundPassage ||
      hadContext ||
      Boolean(existingSession) ||
      Boolean(activeProvider) ||
      Boolean(handle ?? activeHandles.get(cleanSessionId));
    if (!hasAnyTarget) {
      return { updated: false, needsReconnect: false };
    }

    return rebuildAndSyncSessionContext(cleanSessionId, handle, {
      clearBoundPassage: true,
      reasonLabel: '绑定选段清除',
    });
  };

  const updateSessionBookScope = async (
    sessionId: string,
    scope: VoiceBookScope | SetSessionBookScopeInput,
    handle?: VoiceSessionHandle | null
  ): Promise<SyncSessionContextResult> => {
    const cleanSessionId = sessionId.trim();
    if (!cleanSessionId) {
      return { updated: false, needsReconnect: false };
    }
    const normalizedInput: SetSessionBookScopeInput =
      typeof scope === 'string' ? { bookScope: scope } : scope;

    setSessionBookScope(cleanSessionId, normalizedInput);
    return rebuildAndSyncSessionContext(cleanSessionId, handle, {
      reasonLabel: '书籍检索范围更新',
    });
  };

  const loadKnowledgeBaseForSession = async (
    sessionId: string
  ): Promise<KnowledgeItem[]> => {
    const allItems = await deps.repository.knowledgeRepo.listItems();
    const scope =
      activeSessionBookScopes.get(sessionId) ??
      sessionReviewBookScopes.get(sessionId) ??
      null;
    if (!scope || scope.bookScope === 'all') {
      return allItems;
    }
    // Fail-Closed：若限定单节或单书却缺少目标 ID，返回空数组，绝不退化为全库！
    const filtered = filterItemsByBookScopeFailClosed(allItems, scope);
    return filtered.items;
  };

  const resolveTurnGrounding = async (
    input: ResolveTurnGroundingInput
  ): Promise<TurnGroundingSnapshot> => {
    const cleanSessionId = input.sessionId?.trim() || null;
    const registeredScope = cleanSessionId
      ? activeSessionBookScopes.get(cleanSessionId) ??
        sessionReviewBookScopes.get(cleanSessionId) ??
        null
      : null;
    const registeredPassage = cleanSessionId
      ? sessionBoundPassages.get(cleanSessionId) ?? null
      : null;

    const activeSession = cleanSessionId
      ? await deps.repository.voiceRepo.getSession(cleanSessionId)
      : null;
    const effectiveIsOffline =
      input.isOffline !== undefined
        ? Boolean(input.isOffline)
        : activeSession?.transport === 'device_speech';

    const effectiveScope: VoiceBookScope = normalizeVoiceBookScope(
      input.bookScope
    );
    const effectiveBoundPassage =
      input.boundPassage !== undefined ? input.boundPassage : registeredPassage;

    const effectiveScopedBookId =
      input.scopedBookId !== undefined
        ? input.scopedBookId?.trim() || null
        : registeredScope?.scopedBookId ??
          effectiveBoundPassage?.bookId?.trim() ??
          null;
    const effectiveScopedChapterId =
      input.scopedChapterId !== undefined
        ? input.scopedChapterId?.trim() || null
        : registeredScope?.scopedChapterId ??
          effectiveBoundPassage?.chapterId?.trim() ??
          null;
    const effectiveScopedCardId =
      input.scopedCardId !== undefined
        ? input.scopedCardId?.trim() || null
        : registeredScope?.scopedCardId ??
          effectiveBoundPassage?.cardId?.trim() ??
          null;

    const canUseBoundPassage = Boolean(
      effectiveBoundPassage &&
        effectiveBoundPassage.passage.trim().length > 0 &&
        (effectiveIsOffline || effectiveBoundPassage.localOnly !== true)
    );
    const safeBoundPassageText = canUseBoundPassage
      ? (effectiveIsOffline
          ? effectiveBoundPassage!.passage.trim()
          : sanitizeTextForExternal(effectiveBoundPassage!.passage.trim())
        ).slice(0, MAX_BOUND_PASSAGE_INJECTION_LENGTH)
      : null;

    const explicitToolCitations =
      input.toolCitations && input.toolCitations.length > 0
        ? input.toolCitations
        : undefined;

    // 1. Fail-Closed 铁律：section_only / book_only 缺少目标时绝不回退全库
    if (
      effectiveScope === 'section_only' &&
      !effectiveScopedCardId &&
      !effectiveScopedChapterId &&
      !safeBoundPassageText
    ) {
      return {
        status: 'not_found_in_scope',
        scope: effectiveScope,
        citations: [],
        boundPassage: null,
        notice: BOOK_SCOPE_TARGET_MISSING_MESSAGE,
        evidenceKind: 'not_found_in_scope',
        sentToModel: false,
      };
    }
    if (effectiveScope === 'book_only' && !effectiveScopedBookId) {
      return {
        status: 'not_found_in_scope',
        scope: effectiveScope,
        citations: [],
        boundPassage: safeBoundPassageText,
        notice: BOOK_SCOPE_TARGET_MISSING_MESSAGE,
        evidenceKind: 'not_found_in_scope',
        sentToModel: false,
      };
    }

    const allItems = await deps.repository.knowledgeRepo.listItems();
    const privacySafeItems = allItems.filter(
      (item) => effectiveIsOffline || item.localOnly !== true
    );
    const scopedPoolResult =
      effectiveScope === 'section_only' &&
      !effectiveScopedCardId &&
      !effectiveScopedChapterId
        ? { ok: true as const, items: [] as KnowledgeItem[] }
        : filterItemsByBookScopeFailClosed(privacySafeItems, {
            bookScope: effectiveScope,
            scopedBookId: effectiveScopedBookId,
            scopedChapterId: effectiveScopedChapterId,
            scopedCardId: effectiveScopedCardId,
          });
    if (!scopedPoolResult.ok) {
      return {
        status: 'not_found_in_scope',
        scope: effectiveScope,
        citations: [],
        boundPassage: safeBoundPassageText,
        notice: scopedPoolResult.message,
        evidenceKind: 'not_found_in_scope',
        sentToModel: false,
      };
    }
    const candidateItems = scopedPoolResult.items;

    const rawUtterance = input.userUtterance.trim();
    const utteranceIntent = classifyUserUtteranceIntent(rawUtterance, {
      forceAskBookQuestion: input.forceAskBookQuestion,
    });
    const lowerUtterance = rawUtterance.toLowerCase();
    const contentChunks = extractGroundingContentChunks(rawUtterance);
    const primarySegments = rawUtterance
      .replace(RAW_EXCERPT_STOPWORDS_REGEX, ' ')
      .split(RAW_EXCERPT_TERM_SPLIT_REGEX)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length >= 2);
    const strippedForSearch = primarySegments.join(' ').trim();

    // 2. 独立本轮检索（绝不混入上一轮 session.citedKnowledgeIds！）
    const matchedItems: KnowledgeItem[] = [];
    const seenIds = new Set<string>();

    if (rawUtterance.length > 0 && candidateItems.length > 0) {
      // 2a. 标题直接命中
      for (const item of candidateItems) {
        const t = item.title.trim().toLowerCase();
        if (t.length >= 2 && lowerUtterance.includes(t) && !seenIds.has(item.id)) {
          seenIds.add(item.id);
          matchedItems.push(item);
        }
      }

      // 2b. 关键词检索 + 实质词块防误召回校验
      if (strippedForSearch.length > 0 && contentChunks.length > 0) {
        const hits = searchKnowledge(candidateItems, strippedForSearch, {
          limit: 5,
        });
        for (const hit of hits) {
          if (seenIds.has(hit.item.id)) continue;
          if (hit.score < 4.0) continue;
          const haystack = buildGroundingCardHaystack(hit.item);
          const hitChunks = contentChunks.filter((chunk) =>
            haystack.includes(chunk)
          );
          if (hitChunks.length === 0) continue;
          if (contentChunks.length >= 6 && hitChunks.length < 2 && hit.score < 8.0) {
            continue;
          }
          seenIds.add(hit.item.id);
          matchedItems.push(hit.item);
        }
      }
    }

    if (matchedItems.length > 0) {
      const citations = matchedItems
        .slice(0, 3)
        .map((item) =>
          toTurnGroundingCitation(item, rawUtterance, effectiveIsOffline)
        );
      return {
        status: 'grounded',
        scope: effectiveScope,
        citations,
        ...(safeBoundPassageText ? { boundPassage: safeBoundPassageText } : {}),
        evidenceKind: explicitToolCitations
          ? 'tool_retrieved'
          : effectiveIsOffline
            ? 'local_offline'
            : 'model_context',
        sentToModel: !effectiveIsOffline,
        ...(explicitToolCitations ? { toolCitations: explicitToolCitations } : {}),
      };
    }

    // 3. 若本轮明确围绕绑定选段对话或命中选段内关键词 -> grounded 到该选段
    // 注意：当用户明确在向书/节提问（asking_book_question）且携带具体概念词（如「量子纠缠」）时，
    // 必须真正命中选段原文中的实词，绝不能因为句子含「这一节/这段/原文」就误判 grounded！
    if (safeBoundPassageText) {
      const lowerPassage = safeBoundPassageText.toLowerCase();
      const matchedPassageChunks = contentChunks.filter((chunk) =>
        lowerPassage.includes(chunk)
      );
      const hasPassageTermMatch =
        primarySegments.some((seg) => lowerPassage.includes(seg)) ||
        (contentChunks.length >= 6
          ? matchedPassageChunks.length >= 2
          : matchedPassageChunks.length > 0);
      const allowsMetaPassageFallback =
        contentChunks.length === 0 ||
        (utteranceIntent === 'practicing_response' &&
          /(这段|这句|原文|上面那段|选段|刚才那句|帮我练|练一遍)/.test(
            rawUtterance
          ));
      const hitsBoundPassage = hasPassageTermMatch || allowsMetaPassageFallback;
      if (hitsBoundPassage) {
        const boundCard = effectiveScopedCardId
          ? candidateItems.find((item) => item.id === effectiveScopedCardId) ??
            null
          : candidateItems[0] ?? null;
        const boundCitation: TurnGroundingCitation = boundCard
          ? {
              ...toTurnGroundingCitation(
                boundCard,
                rawUtterance || safeBoundPassageText,
                effectiveIsOffline
              ),
              excerpt:
                extractRelevantRawExcerpt(
                  safeBoundPassageText,
                  rawUtterance,
                  boundCard.title
                ) || safeBoundPassageText.slice(0, 320),
            }
          : {
              cardId: effectiveBoundPassage?.cardId?.trim() || 'bound-passage',
              bookId: effectiveBoundPassage?.bookId ?? null,
              bookTitle: effectiveBoundPassage?.bookTitle?.trim() || '',
              chapterTitle: effectiveBoundPassage?.chapterTitle?.trim() || '',
              cardTitle:
                effectiveBoundPassage?.chapterTitle?.trim() || '当前选段原文',
              excerpt:
                extractRelevantRawExcerpt(
                  safeBoundPassageText,
                  rawUtterance,
                  ''
                ) || safeBoundPassageText.slice(0, 320),
            };
        return {
          status: 'grounded',
          scope: effectiveScope,
          citations: [boundCitation],
          boundPassage: safeBoundPassageText,
          evidenceKind: effectiveIsOffline ? 'local_offline' : 'model_context',
          sentToModel: !effectiveIsOffline,
          ...(explicitToolCitations ? { toolCitations: explicitToolCitations } : {}),
        };
      }
    }

    // 3.5 情景演练台词（如「你开会每次都不守时，我觉得你太散漫了。」）：
    // 绝不误报 not_found_in_scope（「这一节暂未提到该内容」），彻底消除与「关联知识」同轮自相矛盾！
    if (
      utteranceIntent === 'practicing_response' &&
      isConversationalPracticeUtterance(rawUtterance)
    ) {
      const matchedCard = effectiveScopedCardId
        ? candidateItems.find((item) => item.id === effectiveScopedCardId)
        : undefined;
      const matchedChapter = effectiveScopedChapterId
        ? candidateItems.find((item) => item.chapterId === effectiveScopedChapterId)
        : undefined;
      const activeCard = matchedCard ?? matchedChapter ?? candidateItems[0] ?? null;

      if (activeCard && hasDirectChapterMethod(activeCard)) {
        return {
          status: 'grounded',
          scope: effectiveScope,
          citations: [
            toTurnGroundingCitation(activeCard, rawUtterance, effectiveIsOffline),
          ],
          ...(safeBoundPassageText ? { boundPassage: safeBoundPassageText } : {}),
          evidenceKind: explicitToolCitations
            ? 'tool_retrieved'
            : effectiveIsOffline
              ? 'local_offline'
              : 'model_context',
          sentToModel: !effectiveIsOffline,
          ...(explicitToolCitations ? { toolCitations: explicitToolCitations } : {}),
        };
      }

      return {
        status: 'scenario_only',
        scope: effectiveScope,
        citations: [],
        ...(safeBoundPassageText ? { boundPassage: safeBoundPassageText } : {}),
        notice: '本轮以通用情景对话练习为主，未引用特定章节方法',
        evidenceKind: 'scenario_only',
        sentToModel: false,
      };
    }

    // 4. 未命中：严格区分范围内未找到（仅提问或明确离题查概念时）vs 全库情景练习（绝不回塞上一轮引用！）
    if (effectiveScope === 'section_only') {
      return {
        status: 'not_found_in_scope',
        scope: effectiveScope,
        citations: [],
        ...(safeBoundPassageText ? { boundPassage: safeBoundPassageText } : {}),
        notice: SECTION_NOT_FOUND_NOTICE,
        evidenceKind: 'not_found_in_scope',
        sentToModel: false,
      };
    }
    if (effectiveScope === 'book_only') {
      return {
        status: 'not_found_in_scope',
        scope: effectiveScope,
        citations: [],
        ...(safeBoundPassageText ? { boundPassage: safeBoundPassageText } : {}),
        notice: BOOK_NOT_FOUND_NOTICE,
        evidenceKind: 'not_found_in_scope',
        sentToModel: false,
      };
    }
    return {
      status: 'scenario_only',
      scope: effectiveScope,
      citations: [],
      ...(safeBoundPassageText ? { boundPassage: safeBoundPassageText } : {}),
      notice: '本轮以情景对话练习为主，未命中特定书摘',
      evidenceKind: 'scenario_only',
      sentToModel: false,
    };
  };

  const prepareLoadedKnowledgeForInstruction = (
    items: readonly KnowledgeItem[],
    isOnline: boolean,
    allowUserNote: boolean
  ): KnowledgeItem[] => {
    const out: KnowledgeItem[] = [];
    for (const item of items) {
      const sanitized = sanitizeKnowledgeItemForExternal(item, {
        allowUserNote,
        isOnline,
      });
      if (sanitized) {
        out.push(sanitized);
      }
    }
    return out;
  };

  const handleVoiceToolCall = async (
    call: VoiceToolCall,
    options?: HandleVoiceToolCallOptions
  ): Promise<VoiceToolExecutionResult> => {
    const today = options?.todayDate ?? getTodayLocalDate(clock);
    const nowIso = getNowIsoUtc(clock);

    const checkSessionAndEpochValid = async (): Promise<boolean> => {
      if (!options?.isSessionAndEpochValid) return true;
      try {
        return Boolean(await options.isSessionAndEpochValid());
      } catch {
        return false;
      }
    };

    const buildInvalidSessionOrEpochResult = (): VoiceToolExecutionResult => ({
      ok: false,
      toolName: call.name,
      citedKnowledgeIds: [],
      response: {
        ok: false,
        code: 'SESSION_OR_EPOCH_INVALID',
        error: '当前语音会话已失效或数据纪元已变更，已拦截本次工具调用。',
      },
    });

    // 读库前第 1 道防线：校验当前会话活跃且 datasetEpoch 未变更，防止旧连接读取恢复后的新库
    if (!(await checkSessionAndEpochValid())) {
      return buildInvalidSessionOrEpochResult();
    }

    if (call.name === 'search_knowledge_base') {
      const parsed = SearchKnowledgeToolArgsSchema.safeParse(call.args);
      if (!parsed.success) {
        const msg = parsed.error.issues
          .map((i) => `${i.path.map(String).join('.') || 'args'}: ${i.message}`)
          .join('；');
        return {
          ok: false,
          toolName: 'search_knowledge_base',
          citedKnowledgeIds: [],
          response: {
            ok: false,
            error: `search_knowledge_base 参数校验失败：${msg}`,
          },
        };
      }

      const activeSession = options?.sessionId
        ? await deps.repository.voiceRepo.getSession(options.sessionId)
        : null;
      if (
        options?.sessionId &&
        (!activeSession || activeSession.status !== 'active')
      ) {
        return {
          ok: false,
          toolName: 'search_knowledge_base',
          citedKnowledgeIds: [],
          response: {
            ok: false,
            code: 'SESSION_NOT_ACTIVE',
            error: '当前语音会话已结束或不存在，已拦截知识库检索调用。',
          },
        };
      }

      if (!(await checkSessionAndEpochValid())) {
        return buildInvalidSessionOrEpochResult();
      }

      const [allItems, voicePrefs] = await Promise.all([
        deps.repository.knowledgeRepo.listItems(),
        deps.endpointConfigStore.getVoicePreferences(),
      ]);

      // 回包/写库前第 2 道防线：防止检索期间发生恢复备份或离页导致泄漏新库摘要
      if (!(await checkSessionAndEpochValid())) {
        return buildInvalidSessionOrEpochResult();
      }

      const allowUserNote = voicePrefs.allowUserNoteInVoiceTools === true;
      // 仅确认属于本机离线通道（device_speech）时才允许检索 localOnly 卡片；在线通道或未知会话一律过滤 localOnly！
      const isOfflineDeviceSpeech = activeSession?.transport === 'device_speech';
      // 限当前节/限当前书硬隔离 + Fail-Closed 铁律：读取 options 覆盖或 sessionId 内存范围注册表
      const registeredScope = options?.sessionId
        ? activeSessionBookScopes.get(options.sessionId.trim()) ?? null
        : null;
      const effectiveBookScope: VoiceBookScope = normalizeVoiceBookScope(
        options?.bookScope ?? registeredScope?.bookScope ?? 'all'
      );
      const effectiveScopedBookId: string | null =
        options?.scopedBookId !== undefined
          ? options.scopedBookId?.trim() || null
          : registeredScope?.scopedBookId ?? null;
      const effectiveScopedChapterId: string | null =
        options?.scopedChapterId !== undefined
          ? options.scopedChapterId?.trim() || null
          : registeredScope?.scopedChapterId ?? null;
      const effectiveScopedCardId: string | null =
        options?.scopedCardId !== undefined
          ? options.scopedCardId?.trim() || null
          : registeredScope?.scopedCardId ?? null;

      const scopedPoolCheck = filterItemsByBookScopeFailClosed(
        allItems.filter(
          (item) => isOfflineDeviceSpeech || item.localOnly !== true
        ),
        {
          bookScope: effectiveBookScope,
          scopedBookId: effectiveScopedBookId,
          scopedChapterId: effectiveScopedChapterId,
          scopedCardId: effectiveScopedCardId,
        }
      );

      if (!scopedPoolCheck.ok) {
        return {
          ok: false,
          toolName: 'search_knowledge_base',
          citedKnowledgeIds: [],
          response: {
            ok: false,
            code: 'BOOK_SCOPE_TARGET_MISSING',
            count: 0,
            bookScope: effectiveBookScope,
            scopedBookId: effectiveScopedBookId,
            scopedChapterId: effectiveScopedChapterId,
            scopedCardId: effectiveScopedCardId,
            items: [],
            matches: [],
            message: BOOK_SCOPE_TARGET_MISSING_MESSAGE,
            instruction:
              '重要规则：当前限定在单节或单书范围，但尚未绑定目标书籍或章节。请提示用户先选择要围绕练习的书籍或章节，严禁放开成全库搜索或编造内容。',
          },
        };
      }

      const isSectionOnlyScope = effectiveBookScope === 'section_only';
      const isBookOnlyScope = effectiveBookScope === 'book_only';

      const candidateItems = scopedPoolCheck.items.map((item) =>
        allowUserNote ? item : { ...item, userNote: '' }
      );
      const limit = parsed.data.limit ?? 3;
      const rawQuery = parsed.data.query.trim();
      const lowerQuery = rawQuery.toLowerCase();
      const exactTitleMatches = candidateItems.filter((item) => {
        const titleLower = item.title.trim().toLowerCase();
        return titleLower.length > 0 && titleLower === lowerQuery;
      });
      const baseHits = searchKnowledge(candidateItems, rawQuery, limit);
      const hits =
        exactTitleMatches.length > 0
          ? [
              ...exactTitleMatches.map((item) => ({
                item,
                score: 1000,
                matchedFields: ['title'],
              })),
              ...baseHits.filter(
                (hit) =>
                  !exactTitleMatches.some((exact) => exact.id === hit.item.id)
              ),
            ].slice(0, limit)
          : baseHits;

      if (!(await checkSessionAndEpochValid())) {
        return buildInvalidSessionOrEpochResult();
      }

      // 发送/返回前再次复查最新权限开关、卡片 localOnly 状态与当前书范围边界，杜绝中途撤权、切私有或跨书串味
      const latestVoicePrefs =
        await deps.endpointConfigStore.getVoicePreferences();
      const finalAllowUserNote =
        allowUserNote && latestVoicePrefs.allowUserNoteInVoiceTools === true;
      const isOnlineExternal = !isOfflineDeviceSpeech;

      if (!(await checkSessionAndEpochValid())) {
        return buildInvalidSessionOrEpochResult();
      }

      const verifiedHits: Array<{
        item: KnowledgeItem;
        sanitized: KnowledgeItem;
        score: number;
      }> = [];
      for (const hit of hits) {
        const latestCard =
          (await deps.repository.knowledgeRepo.getItem(hit.item.id)) ??
          hit.item;
        // 回包二次断言校验：限定当前节或当前书时绝不放行任何范围外卡片
        if (isSectionOnlyScope) {
          const matchesSection = effectiveScopedCardId
            ? latestCard.id === effectiveScopedCardId
            : latestCard.chapterId?.trim() === effectiveScopedChapterId;
          if (!matchesSection) {
            continue;
          }
        }
        if (
          isBookOnlyScope &&
          latestCard.bookId?.trim() !== effectiveScopedBookId
        ) {
          continue;
        }
        // 在线模式二次断言：严禁放行 localOnly 卡片
        if (isOnlineExternal && latestCard.localOnly === true) {
          continue;
        }
        const sanitized = sanitizeKnowledgeItemForExternal(latestCard, {
          allowUserNote: finalAllowUserNote,
          isOnline: isOnlineExternal,
        });
        if (!sanitized) continue;
        verifiedHits.push({
          item: latestCard,
          sanitized,
          score: hit.score,
        });
      }

      if (!(await checkSessionAndEpochValid())) {
        return buildInvalidSessionOrEpochResult();
      }

      const verifiedCitedIds = verifiedHits.map((entry) => entry.item.id);

      if (options?.sessionId && verifiedCitedIds.length > 0) {
        await deps.repository.runInTransaction(async (tx) => {
          if (!(await checkSessionAndEpochValid())) return;
          const existing = await tx.voiceRepo.getSession(options.sessionId!);
          if (!existing || existing.status !== 'active') return;
          const mergedCited = Array.from(
            new Set([...existing.citedKnowledgeIds, ...verifiedCitedIds])
          ).slice(0, 50);
          const updated = VoiceSessionSchema.parse({
            ...existing,
            citedKnowledgeIds: mergedCited,
            updatedAt: nowIso,
          });
          if (!(await checkSessionAndEpochValid())) return;
          await tx.voiceRepo.upsertSession(updated);
        });
      }

      if (!(await checkSessionAndEpochValid())) {
        return buildInvalidSessionOrEpochResult();
      }

      const mappedItems = verifiedHits.map(
        ({ item: rawCard, sanitized, score }) => {
          const excerptMeta = extractRelevantRawExcerptWithLocation(
            rawCard.rawSourceText,
            rawQuery,
            sanitized.title
          );
          const citationLabel = formatKnowledgeCitationLabel(sanitized);
          const baseItem: Record<string, unknown> = {
            id: sanitized.id,
            cardId: sanitized.id,
            title: sanitized.title,
            dimension: sanitized.dimension,
            summary: sanitized.summary,
            mantra: sanitized.mantra,
            coreMechanism: sanitized.coreMechanism,
            commonPitfall: sanitized.commonPitfall,
            exampleDialogue: sanitized.exampleDialogue,
            lifeCase: sanitized.lifeCase ?? '',
            bookId: sanitized.bookId ?? null,
            bookTitle: sanitized.bookTitle ?? '',
            chapterIndex: sanitized.chapterIndex ?? 0,
            chapterTitle: sanitized.chapterTitle ?? '',
            citationLabel,
            rawExcerpt: excerptMeta.rawExcerpt,
            excerptStart: excerptMeta.excerptStart,
            excerptEnd: excerptMeta.excerptEnd,
            sectionTitle: sanitized.sectionTitle,
            sectionIndex: sanitized.sectionIndex,
            sourceLabel: sanitized.sourceLabel,
            score,
          };
          // 默认严禁透传个人批注 userNote，仅当用户显式开启 allowUserNoteInVoiceTools 且复查仍开启时返回已脱敏批注
          if (finalAllowUserNote) {
            baseItem.userNote = sanitized.userNote;
          }
          return baseItem;
        }
      );

      const emptyScopeMessage =
        isSectionOnlyScope && mappedItems.length === 0
          ? SECTION_NOT_FOUND_NOTICE
          : isBookOnlyScope && mappedItems.length === 0
            ? '当前限定在当前书籍范围内，未检索到匹配内容'
            : undefined;
      const emptyScopeNotice =
        isSectionOnlyScope && mappedItems.length === 0
          ? SECTION_NOT_FOUND_NOTICE
          : isBookOnlyScope && mappedItems.length === 0
            ? BOOK_NOT_FOUND_NOTICE
            : undefined;

      return {
        ok: true,
        toolName: 'search_knowledge_base',
        citedKnowledgeIds: verifiedCitedIds,
        response: {
          ok: true,
          query: parsed.data.query,
          count: mappedItems.length,
          bookScope: effectiveBookScope,
          scopedBookId:
            isBookOnlyScope || isSectionOnlyScope
              ? effectiveScopedBookId
              : null,
          ...(isSectionOnlyScope
            ? {
                scopedChapterId: effectiveScopedChapterId,
                scopedCardId: effectiveScopedCardId,
              }
            : {}),
          ...(emptyScopeMessage ? { message: emptyScopeMessage } : {}),
          ...(emptyScopeNotice ? { notice: emptyScopeNotice } : {}),
          instruction: emptyScopeMessage
            ? `重要规则：${emptyScopeNotice ?? emptyScopeMessage}。请直接告知用户在当前限定范围内未找到相关内容，严禁跨节/跨书编造或引入其他书目内容。`
            : '重要规则：cardId（与 id 相同）仅为数据库内部卡片标识，仅供调用 update_mastery 时传入，严禁把 cardId 当作正文答案、代号或编号复述给用户！请仅依据返回的正文（title、summary、mantra、coreMechanism、lifeCase）、书目章节溯源（bookTitle、chapterTitle、citationLabel）与原文片段（rawExcerpt）作答，并在跨书回答时明确标注出处（citationLabel）；若片段中未提及用户询问的具体细节，请明确告诉用户未找到。',
          items: mappedItems,
          matches: mappedItems,
        },
      };
    }

    if (call.name === 'update_mastery') {
      const parsed = UpdateMasteryToolArgsSchema.safeParse(call.args);
      if (!parsed.success) {
        const msg = parsed.error.issues
          .map((i) => `${i.path.map(String).join('.') || 'args'}: ${i.message}`)
          .join('；');
        return {
          ok: false,
          toolName: 'update_mastery',
          citedKnowledgeIds: [],
          response: {
            ok: false,
            error: `update_mastery 参数校验失败：${msg}`,
          },
        };
      }

      const sessionId = options?.sessionId?.trim();
      if (!sessionId) {
        return {
          ok: false,
          toolName: 'update_mastery',
          citedKnowledgeIds: [],
          response: {
            ok: false,
            code: 'SESSION_REQUIRED',
            error: '缺少有效的语音会话 ID，拒绝执行 update_mastery 写入。',
          },
        };
      }

      const { knowledge_id: knowledgeId, mastery } = parsed.data;

      const txResult = await deps.repository.runInTransaction(
        async (
          tx
        ): Promise<
          | { ok: true; item: KnowledgeItem; alreadyAdvancedToday: boolean }
          | { ok: false; code: string; error: string }
        > => {
          // 事务内首检：必须 await 异步 isSessionAndEpochValid()，防止恢复备份/断线后继续读取或修改掌握度
          if (!(await checkSessionAndEpochValid())) {
            return {
              ok: false,
              code: 'SESSION_OR_EPOCH_INVALID',
              error: '当前语音会话已失效或数据纪元已变更，已拦截本次掌握度写入。',
            };
          }
          const session = await tx.voiceRepo.getSession(sessionId);
          if (!session) {
            return {
              ok: false,
              code: 'SESSION_NOT_FOUND',
              error: `未找到语音会话 ${sessionId}，拒绝更新掌握度。`,
            };
          }
          if (session.status !== 'active') {
            return {
              ok: false,
              code: 'SESSION_NOT_ACTIVE',
              error: `语音会话 ${sessionId} 当前状态为 ${session.status}（非进行中），拒绝更新掌握度。`,
            };
          }
          if (session.isDemo === true) {
            return {
              ok: false,
              code: 'DEMO_SESSION_READONLY',
              error: '演示体验会话不允许修改真实知识卡掌握度。',
            };
          }

          // 首句有效发言门槛：必须至少存在 1 条真实有效非占位用户发言后才允许推进掌握度
          const liveRealUserCount =
            sessionRealUserUtteranceCounts.get(sessionId) ?? 0;
          const persistedRealUserCount = session.transcript.filter((entry) =>
            isRealUserUtterance(entry)
          ).length;
          if (Math.max(liveRealUserCount, persistedRealUserCount) < 1) {
            return {
              ok: false,
              code: 'USER_UTTERANCE_REQUIRED',
              error:
                '当前会话尚未检测到真实有效的用户口语发言，请先开口作答后再更新掌握度。',
            };
          }

          const allowedScope = new Set<string>([
            ...session.loadedKnowledgeIds,
            ...session.citedKnowledgeIds,
          ]);
          if (!allowedScope.has(knowledgeId)) {
            return {
              ok: false,
              code: 'KNOWLEDGE_OUT_OF_SESSION_SCOPE',
              error: `知识条目 ${knowledgeId} 不在当前语音会话已载入或已检索范围内，已拒绝越界写入掌握度。`,
            };
          }

          const existing = await tx.knowledgeRepo.getItem(knowledgeId);
          if (!existing) {
            return {
              ok: false,
              code: 'KNOWLEDGE_NOT_FOUND',
              error: `未找到知识条目：${knowledgeId}`,
            };
          }

          // 与文字抽查共用同一本地自然日防刷锁：同日已推进过则严禁再次推进 mastery / reviewCount / nextReviewAt
          if (existing.lastReviewedDate === today) {
            return {
              ok: true,
              item: existing,
              alreadyAdvancedToday: true,
            };
          }

          let nextItem: KnowledgeItem;
          let markReviewedToday = false;
          if (mastery === 'mastered') {
            nextItem = advanceMastery(existing, 'quiz_pass', today);
            markReviewedToday = true;
          } else if (mastery === 'learning') {
            nextItem = advanceMastery(
              existing,
              existing.mastery === 'new' ? 'read' : 'quiz_fail',
              today
            );
            markReviewedToday = true;
          } else if (mastery === 'review') {
            nextItem = {
              ...existing,
              mastery: 'review',
              nextReviewAt: today,
            };
          } else {
            nextItem = {
              ...existing,
              mastery: 'new',
              nextReviewAt: null,
            };
          }

          const validated = KnowledgeItemSchema.parse({
            ...nextItem,
            ...(markReviewedToday ? { lastReviewedDate: today } : {}),
            updatedAt: nowIso,
          });
          // 事务内落库前终检：统一 await checkSessionAndEpochValid()，并复查会话仍为同一 active 会话
          if (!(await checkSessionAndEpochValid())) {
            return {
              ok: false,
              code: 'SESSION_OR_EPOCH_INVALID',
              error: '当前语音会话已失效或数据纪元已变更，已拦截本次掌握度写入。',
            };
          }
          const latestSessionBeforeWrite = await tx.voiceRepo.getSession(sessionId);
          if (
            !latestSessionBeforeWrite ||
            latestSessionBeforeWrite.status !== 'active' ||
            latestSessionBeforeWrite.createdAt !== session.createdAt
          ) {
            return {
              ok: false,
              code: 'SESSION_OR_EPOCH_INVALID',
              error: '目标语音会话已变更或被重置，已拦截本次掌握度写入。',
            };
          }
          await tx.knowledgeRepo.upsertItem(validated);
          return { ok: true, item: validated, alreadyAdvancedToday: false };
        }
      );

      if (!(await checkSessionAndEpochValid())) {
        return buildInvalidSessionOrEpochResult();
      }

      if (!txResult.ok) {
        return {
          ok: false,
          toolName: 'update_mastery',
          citedKnowledgeIds: [],
          response: {
            ok: false,
            code: txResult.code,
            error: txResult.error,
          },
        };
      }

      const updatedItem = txResult.item;
      return {
        ok: true,
        toolName: 'update_mastery',
        citedKnowledgeIds: [updatedItem.id],
        updatedItem,
        response: {
          ok: true,
          ...(txResult.alreadyAdvancedToday
            ? { alreadyAdvancedToday: true }
            : { alreadyAdvancedToday: false }),
          knowledge_id: updatedItem.id,
          title: updatedItem.title,
          mastery: updatedItem.mastery,
          nextReviewAt: updatedItem.nextReviewAt,
          reviewCount: updatedItem.reviewCount,
        },
      };
    }

    return {
      ok: false,
      toolName: call.name,
      citedKnowledgeIds: [],
      response: {
        ok: false,
        error: `不支持的语音工具调用：${String(call.name)}`,
      },
    };
  };

  const executeReviewAndFinish = async (
    input: ReviewVoiceSessionInput,
    options?: { checkSessionEpochGuard?: boolean }
  ): Promise<FinishVoiceSessionResult> => {
    const checkReviewEpochValid = async (): Promise<boolean> => {
      if (input.signal?.aborted) return false;
      if (input.isEpochCurrent) {
        try {
          if (!input.isEpochCurrent()) return false;
        } catch {
          return false;
        }
      }
      if (options?.checkSessionEpochGuard) {
        const registeredGuard = sessionEpochGuards.get(input.sessionId);
        if (registeredGuard) {
          try {
            if (!registeredGuard()) return false;
          } catch {
            return false;
          }
        }
      }
      if (input.isSessionAndEpochValid) {
        try {
          if (!(await input.isSessionAndEpochValid())) return false;
        } catch {
          return false;
        }
      }
      return true;
    };

    const assertReviewEpochValid = async (): Promise<void> => {
      if (!(await checkReviewEpochValid())) {
        throw new VoiceConnectAbortedError(
          '当前语音会话已失效或数据纪元已变更（如已恢复备份），已中止复盘写入与 XP 结算。'
        );
      }
    };

    await assertReviewEpochValid();

    // 结束复盘前先刷出当前活跃通道尚未 turnComplete 的流式转写，保留教练未说完的部分回复
    const pendingHandle = activeHandles.get(input.sessionId);
    if (pendingHandle && typeof pendingHandle.flushPending === 'function') {
      try {
        pendingHandle.flushPending();
      } catch {
        // ignore flushPending error
      }
    }

    const [existingSession, knowledgeItems] = await Promise.all([
      deps.repository.voiceRepo.getSession(input.sessionId),
      deps.repository.knowledgeRepo.listItems(),
    ]);

    await assertReviewEpochValid();

    if (!existingSession) {
      throw new Error(`找不到指定语音会话：${input.sessionId}`);
    }

    // 捕获事务外快照版本，事务内落库前严格双检防止并发恢复备份覆盖同一 ID 后旧复盘仍写入
    const initialSnapshot = {
      createdAt: existingSession.createdAt,
      updatedAt: existingSession.updatedAt,
      status: existingSession.status,
      voiceMode: existingSession.voiceMode,
      transport: existingSession.transport,
      transcriptLength: existingSession.transcript.length,
      firstTranscriptText: existingSession.transcript[0]?.text ?? null,
      lastTranscriptText: existingSession.transcript.at(-1)?.text ?? null,
    };

    const assertSameSessionVersion = (latest: VoiceSession | null): VoiceSession => {
      if (!latest) {
        throw new Error(`语音会话已不存在：${existingSession.id}`);
      }
      const sameIdentity =
        latest.createdAt === initialSnapshot.createdAt &&
        latest.updatedAt === initialSnapshot.updatedAt &&
        latest.status === initialSnapshot.status &&
        latest.voiceMode === initialSnapshot.voiceMode &&
        latest.transport === initialSnapshot.transport &&
        latest.transcript.length === initialSnapshot.transcriptLength &&
        (latest.transcript[0]?.text ?? null) ===
          initialSnapshot.firstTranscriptText &&
        (latest.transcript.at(-1)?.text ?? null) ===
          initialSnapshot.lastTranscriptText;
      if (!sameIdentity) {
        throw new VoiceConnectAbortedError(
          `语音会话 ${existingSession.id} 在复盘期间已被恢复备份或并发重置，已中止写入与 XP 结算。`
        );
      }
      return latest;
    };

    // 捕获会话绑定的书籍/章节范围、完整上下文与选段隐私锁（必须在清理 active map 之前读取，且即使先 handle.close() 也能从 sessionReview* 恢复！）
    const reviewSessionBookScope =
      activeSessionBookScopes.get(existingSession.id) ??
      sessionReviewBookScopes.get(existingSession.id) ??
      null;
    const reviewSessionContext =
      activeSessionContexts.get(existingSession.id) ??
      sessionReviewContexts.get(existingSession.id) ??
      null;
    const reviewSessionBoundPassage =
      sessionBoundPassages.get(existingSession.id) ??
      reviewSessionContext?.boundPassage ??
      null;

    activeHandles.delete(existingSession.id);
    activeProviders.delete(existingSession.id);
    activeSessionSettings.delete(existingSession.id);
    activeSessionContexts.delete(existingSession.id);
    activeSessionBookScopes.delete(existingSession.id);
    deleteActiveSystemInstruction(existingSession.id);
    sessionRealUserUtteranceCounts.delete(existingSession.id);
    activeLiveTurnRoles.delete(existingSession.id);

    // 复盘严格继承会话书籍/章节范围（Fail-Closed：绝不跑去全库重新匹配另一本书的卡片！）
    const scopedReviewPool =
      reviewSessionBookScope && reviewSessionBookScope.bookScope !== 'all'
        ? filterItemsByBookScopeFailClosed(
            knowledgeItems,
            reviewSessionBookScope
          ).items
        : deps.requireConnectedAI && !reviewSessionBookScope
          ? previouslyUsedKnowledge(existingSession, knowledgeItems)
          : knowledgeItems;
    const scopedValidKnowledgeIds = new Set(
      scopedReviewPool.map((k) => k.id)
    );

    const rawDuration =
      input.durationSec !== undefined
        ? input.durationSec
        : existingSession.durationSec;
    const safeDurationSec = Math.max(
      0,
      Math.min(86400, Math.round(rawDuration))
    );

    const sourceTranscript =
      input.transcript !== undefined
        ? input.transcript
        : existingSession.transcript;
    const cleanedTranscript: VoiceTranscriptEntry[] = sourceTranscript
      .filter((entry) => entry.text.trim().length > 0)
      .slice(0, 500)
      .map((entry) => {
        const trimmedText = entry.text.trim();
        let nextText = trimmedText;
        let nextTip = entry.coachingTip?.trim() || undefined;
        if (entry.role === 'assistant') {
          const split = splitCoachingTipFromText(trimmedText);
          nextText = split.spokenReply || trimmedText;
          if (!nextTip && split.coachingTip) {
            nextTip = split.coachingTip;
          }
        }
        return VoiceTranscriptEntrySchema.parse({
          ...entry,
          text: nextText.slice(0, 4000),
          ...(nextTip ? { coachingTip: nextTip.slice(0, 400) } : {}),
        });
      });

    const transcriptCited = cleanedTranscript.flatMap(
      (entry) => entry.toolCall?.citedKnowledgeIds ?? []
    );
    const mergedCitedIds = Array.from(
      new Set([
        ...existingSession.citedKnowledgeIds,
        ...(input.citedKnowledgeIds ?? []),
        ...transcriptCited,
      ])
    )
      .filter((id) => scopedValidKnowledgeIds.has(id))
      .slice(0, 50);

    // 严格过滤掉「（语音发言）」等占位符转写，仅统计真实有效用户发言
    const userUtterances = cleanedTranscript
      .filter((entry) => isRealUserUtterance(entry))
      .map((entry) => entry.text);

    const isDemoSession = existingSession.isDemo === true;
    const hasRealUserSpeech = userUtterances.length > 0;

    // 1. 演示会话或用户从未真实发言：严禁发 XP、严禁发外部 LLM、严禁生成虚假韵律/共情评分
    if (isDemoSession || !hasRealUserSpeech) {
      const noScoreReason = isDemoSession
        ? '演示体验会话不计入成长 XP，也不生成真实口语评分'
        : '本次会话未检测到有效用户发言，不生成口语评分与成长 XP';
      const nowIso = getNowIsoUtc(clock);

      return deps.repository.runInTransaction(async (tx) => {
        await assertReviewEpochValid();
        const latest = assertSameSessionVersion(
          await tx.voiceRepo.getSession(existingSession.id)
        );

        const updatedSession: VoiceSession = VoiceSessionSchema.parse({
          ...latest,
          durationSec: safeDurationSec,
          prosody: null,
          transcript: cleanedTranscript,
          citedKnowledgeIds: mergedCitedIds,
          review: null,
          status: 'pending_review',
          isDemo: isDemoSession,
          updatedAt: nowIso,
        });

        await assertReviewEpochValid();
        await tx.voiceRepo.upsertSession(updatedSession);
        sessionEpochGuards.delete(existingSession.id);

        const reward = await applyRewardInTransaction(
          tx,
          null,
          nowIso,
          idGenerator
        );

        return {
          session: updatedSession,
          reward,
          usedOfflineFallback: true,
          fallbackReason: noScoreReason,
          review: null,
          prosody: null,
          xpEarned: 0,
        };
      });
    }

    // 2. 真实发言会话：仅对带真实录音的用户轮次计算声学韵律（纯键盘打字严格为 null），并按隐私与锁定端点边界决定复盘引擎
    const realTranscriptForProsody = cleanedTranscript.filter(
      (entry) => entry.role !== 'user' || isRealUserUtterance(entry)
    );
    const prosody: ProsodyMetrics | null = input.prosody
      ? ProsodyMetricsSchema.parse(input.prosody)
      : estimateProsodyFromTranscript(realTranscriptForProsody, safeDurationSec);

    const baseLocalOnlyExposure = detectLocalOnlyKnowledgeExposure(
      {
        loadedKnowledgeIds: existingSession.loadedKnowledgeIds,
        citedKnowledgeIds: mergedCitedIds,
        transcript: cleanedTranscript,
      },
      knowledgeItems
    );
    const localOnlyExposure =
      reviewSessionBoundPassage?.localOnly === true
        ? {
            blockedByLocalOnly: true,
            matchedKnowledgeIds: baseLocalOnlyExposure.matchedKnowledgeIds,
            blockReason:
              baseLocalOnlyExposure.blockReason ??
              LOCAL_ONLY_ONLINE_REVIEW_BLOCK_REASON,
          }
        : baseLocalOnlyExposure;

    const transcriptQuery = realTranscriptForProsody
      .map((e) => e.text)
      .join(' ');
    const relevantHits = searchKnowledge(scopedReviewPool, transcriptQuery, 12);

    const isOfflineLockedSession =
      existingSession.transport === 'device_speech' ||
      existingSession.endpointId === null;

    const explicitOnlineConfirmId =
      input.allowOnlineReview &&
      typeof input.allowOnlineReview === 'object' &&
      input.allowOnlineReview.confirmEndpointId.trim().length > 0
        ? input.allowOnlineReview.confirmEndpointId.trim()
        : null;

    let finalReview: RoleplayReview | null = null;
    let usedOfflineFallback = input.preferOfflineReview === true;
    let fallbackReason: string | undefined =
      input.preferOfflineReview === true ? '用户选择了本地离线规则复盘' : undefined;
    let redactedUserUtterances: string[] = [];

    // Live speech consent covers the call only. A second service never receives
    // the transcript until the learner has inspected and confirmed the preview.
    const confirmed = input.allowOnlineReview || undefined;
    if (deps.requireConnectedAI && !explicitOnlineConfirmId) {
      usedOfflineFallback = true;
      finalReview = existingSession.review?.source === 'ai' ? existingSession.review : null;
      fallbackReason = localOnlyExposure.blockedByLocalOnly
        ? '这次练习包含仅限本机的内容，不能发送给文字服务。'
        : undefined;
    } else if (input.review && !deps.requireConnectedAI) {
      const validatedRewrites = validateRewriteOriginals(
        input.review.rewrites,
        userUtterances
      );
      const source =
        input.review.source ?? (usedOfflineFallback ? 'offline_rule' : 'ai');
      finalReview = RoleplayReviewSchema.parse({
        ...input.review,
        rewrites: validatedRewrites.validRewrites,
        recommendedKnowledgeId:
          input.review.recommendedKnowledgeId &&
          scopedValidKnowledgeIds.has(input.review.recommendedKnowledgeId)
            ? input.review.recommendedKnowledgeId
            : null,
        source,
        fallbackReason:
          input.review.fallbackReason ??
          (source === 'offline_rule' ? (fallbackReason ?? null) : null),
      });
    } else {
      let rawReview: RoleplayReview | null = null;

      if (!usedOfflineFallback) {
        // 最高优先级隐私防线：只要会话引用/加载过任意 localOnly 卡片，强制拒绝在线深度复盘（0 外部 HTTP 请求）！
        if (localOnlyExposure.blockedByLocalOnly) {
          usedOfflineFallback = true;
          fallbackReason =
            localOnlyExposure.blockReason ??
            LOCAL_ONLY_ONLINE_REVIEW_BLOCK_REASON;
        } else if (isOfflineLockedSession && !explicitOnlineConfirmId) {
          // 严格离线边界：device_speech / endpointId === null 会话未经显式确认严禁外发任何 LLM 请求
          usedOfflineFallback = true;
          fallbackReason =
            '离线语音会话严格本地复盘，未向任何外部模型发送对话记录';
        } else {
          // 锁定端点边界：优先使用建连时锁定的 session.endpointId（或用户显式确认的 confirmEndpointId），绝不随全局端点切换漂移
          const targetEndpointId =
            explicitOnlineConfirmId ?? existingSession.endpointId;
          if (!targetEndpointId) {
            usedOfflineFallback = true;
            fallbackReason = '当前会话未绑定在线端点，已使用本地规则复盘';
          } else {
            const lockedLlm = await resolveLockedEndpointLLM(
              deps,
              targetEndpointId
            );
            await assertReviewEpochValid();
            if (lockedLlm.ok) {
              try {
                // 在线复盘与预览 100% 共用同一份脱敏载荷与已脱敏非 localOnly 附带知识卡目录，且严格受限于会话书籍/章节范围
                const onlinePayload = buildRedactedOnlineVoiceReviewPayload(
                  {
                    transcript: realTranscriptForProsody,
                    citedKnowledgeIds: mergedCitedIds,
                    loadedKnowledgeIds: existingSession.loadedKnowledgeIds,
                  },
                  scopedReviewPool,
                  lockedLlm.endpoint
                );
                if (deps.requireConnectedAI) {
                  const preview = confirmed?.preview;
                  const active = await deps.endpointConfigStore.getActiveEndpoint();
                  await assertReviewEpochValid();
                  // A switch of model, server or contents invalidates an old confirmation.
                  if (
                    !preview?.canSendOnline || preview.sessionId !== existingSession.id ||
                    preview.blockedByLocalOnly || !preview.targetEndpoint ||
                    active?.id !== lockedLlm.endpoint.id ||
                    active.baseUrl !== lockedLlm.endpoint.baseUrl ||
                    active.providerId !== lockedLlm.endpoint.providerId ||
                    resolveEffectiveTextModelForEndpoint(active) !== onlinePayload.model ||
                    preview.targetEndpoint.id !== onlinePayload.endpointId ||
                    preview.targetEndpoint.providerId !== lockedLlm.endpoint.providerId ||
                    preview.targetEndpoint.baseUrl !== onlinePayload.baseUrl ||
                    preview.targetEndpoint.model !== onlinePayload.model ||
                    preview.redactedPreviewText !== onlinePayload.redactedPreviewText ||
                    JSON.stringify(preview.attachedKnowledgeItems) !== JSON.stringify(onlinePayload.attachedKnowledgeItems)
                  ) {
                    throw new Error('Review preview changed');
                  }
                }
                redactedUserUtterances = onlinePayload.redactedTranscript
                  .filter((entry) => entry.role === 'user')
                  .map((entry) => entry.text);

                const redactedDialogueTurns: DialogueTurn[] =
                  onlinePayload.redactedTranscript.map((entry, idx) => ({
                    turnId: `vt-redacted-${idx}`,
                    role: entry.role,
                    content: entry.text,
                    createdAt: entry.timestamp,
                  }));

                const prosodySummary = prosody && !deps.requireConnectedAI
                  ? `语速 ${prosody.wordsPerMin} 字/分，口头禅 ${prosody.fillerCount} 次，松弛度 ${prosody.relaxationScore}/5（${prosody.pauseNote}）`
                  : undefined;

                const messages = buildRoleplayReviewMessages({
                  presetTitle: getVoiceModeTitle(existingSession.voiceMode),
                  history: redactedDialogueTurns,
                  ...(prosodySummary ? { prosodySummary } : {}),
                  knowledgeCatalog: onlinePayload.attachedKnowledgeCatalog.map(
                    (item) => ({
                      id: item.id,
                      title: item.title,
                      dimension: item.dimension,
                      mantra: item.mantra,
                    })
                  ),
                });
                rawReview = await lockedLlm.provider.generateStructured(
                  messages,
                  NormalizedRoleplayReviewSchema,
                  { signal: input.signal }
                );
                usedOfflineFallback = false;
                fallbackReason = undefined;
              } catch (err) {
                usedOfflineFallback = true;
                const safeErrMsg = redactSecretFromText(
                  extractErrorMessage(err),
                  lockedLlm.apiKey
                );
                fallbackReason = `在线 AI 复盘失败，已回落本地规则：${safeErrMsg}`;
              }
            } else {
              usedOfflineFallback = true;
              fallbackReason = lockedLlm.reason;
            }
          }
        }
      }

      const reviewSource = rawReview ? 'ai' : 'offline_rule';
      if (!rawReview && !deps.requireConnectedAI) {
        usedOfflineFallback = true;
        const citedItem = mergedCitedIds[0]
          ? scopedReviewPool.find((k) => k.id === mergedCitedIds[0])
          : undefined;
        const offlineRecCandidate =
          relevantHits[0]?.item ??
          citedItem ??
          (existingSession.loadedKnowledgeIds
            .map((id) => scopedReviewPool.find((k) => k.id === id))
            .find((item): item is KnowledgeItem => Boolean(item)) ?? null);
        rawReview = buildOfflineVoiceReview({
          userTurns: userUtterances,
          scenarioRole: reviewSessionContext?.scenarioRole ?? null,
          scenarioPrompt:
            reviewSessionContext?.scenarioPrompt ??
            reviewSessionContext?.practiceScenario ??
            null,
          bookTitle:
            reviewSessionContext?.bookTitle ??
            reviewSessionBoundPassage?.bookTitle ??
            offlineRecCandidate?.bookTitle ??
            null,
          chapterTitle:
            reviewSessionContext?.chapterTitle ??
            reviewSessionBoundPassage?.chapterTitle ??
            offlineRecCandidate?.chapterTitle ??
            null,
          boundPassage: reviewSessionBoundPassage?.passage ?? null,
          recommendedKnowledge: offlineRecCandidate,
          fallbackReason: fallbackReason ?? null,
        });
      }

      if (!rawReview) {
        // Preserve a completed review on failure, never fabricate scores or XP.
        finalReview = existingSession.review?.source === 'ai' ? existingSession.review : null;
        fallbackReason = localOnlyExposure.blockedByLocalOnly
          ? '这次练习包含仅限本机的内容，不能发送给文字服务。'
          : '暂时没有收到有效的 AI 反馈，记录已保留。请检查连接并重新确认。';
      } else {
        const validatedRewrites = validateRewriteOriginals(
          rawReview.rewrites,
          [...userUtterances, ...redactedUserUtterances]
        );

        // 按相关度检索推荐知识卡（严格受限于本会话书籍/章节范围，绝不串书推荐！）
        const relevantRecId =
          relevantHits[0]?.item.id ??
          mergedCitedIds[0] ??
          existingSession.loadedKnowledgeIds.find((id) =>
            scopedValidKnowledgeIds.has(id)
          ) ??
          null;

        const aiRecId =
          reviewSource === 'ai' &&
          rawReview.recommendedKnowledgeId &&
          scopedValidKnowledgeIds.has(rawReview.recommendedKnowledgeId)
            ? rawReview.recommendedKnowledgeId
            : null;

        const safeRecId =
          aiRecId ??
          relevantRecId ??
          (rawReview.recommendedKnowledgeId &&
          scopedValidKnowledgeIds.has(rawReview.recommendedKnowledgeId)
            ? rawReview.recommendedKnowledgeId
            : null);

        const recItem = safeRecId
          ? scopedReviewPool.find((k) => k.id === safeRecId)
          : null;

        finalReview = RoleplayReviewSchema.parse({
          scores: rawReview.scores,
          highlights: rawReview.highlights,
          rewrites: validatedRewrites.validRewrites,
          recommendedKnowledgeId: safeRecId,
          recommendedReason: safeRecId
            ? rawReview.recommendedReason &&
              (reviewSource === 'ai' ||
                rawReview.recommendedKnowledgeId === safeRecId)
              ? rawReview.recommendedReason
              : recItem
                ? `结合本次对话内容，推荐复习相关知识卡《${recItem.title}》`
                : '结合本次语音表达建议巩固该卡片'
            : rawReview.recommendedReason ?? null,
          source: reviewSource,
          fallbackReason:
            reviewSource === 'offline_rule'
              ? (fallbackReason ?? '已使用本地规则复盘')
              : null,
        });
      }
    }

    const nowIso = getNowIsoUtc(clock);

    // 3. 单事务落库 voice_sessions 并按四项评分幂等结算 XP（事务内双检纪元与会话版本）
    await assertReviewEpochValid();
    return deps.repository.runInTransaction(async (tx) => {
      await assertReviewEpochValid();
      const latest = assertSameSessionVersion(
        await tx.voiceRepo.getSession(existingSession.id)
      );

      const updatedSession: VoiceSession = VoiceSessionSchema.parse({
        ...latest,
        durationSec: safeDurationSec,
        prosody,
        transcript: cleanedTranscript,
        citedKnowledgeIds: mergedCitedIds,
        review: finalReview,
        status: finalReview ? 'reviewed' : 'pending_review',
        updatedAt: nowIso,
      });

      await assertReviewEpochValid();
      await tx.voiceRepo.upsertSession(updatedSession);
      sessionEpochGuards.delete(existingSession.id);

      const computedReward =
        finalReview && !updatedSession.isDemo
          ? calculateReward({
              type: 'voice_review',
              voiceSessionId: updatedSession.id,
              review: finalReview,
            })
          : null;

      const reward = await applyRewardInTransaction(
        tx,
        computedReward,
        nowIso,
        idGenerator
      );

      return {
        session: updatedSession,
        reward,
        usedOfflineFallback,
        fallbackReason,
        review: updatedSession.review,
        prosody: updatedSession.prosody,
        xpEarned: reward.totalXp,
      };
    });
  };

  const appendTranscript = async (
    input: AppendVoiceTranscriptInput
  ): Promise<AppendVoiceTranscriptResult> => {
    const cleanSessionId = input.sessionId.trim();
    const cleanedText = input.text.trim();
    if (!cleanSessionId) {
      throw new Error('缺少有效的语音会话 ID，无法记录转写内容');
    }
    if (!cleanedText) {
      throw new Error('转写文本不能为空');
    }

    const nowIso = getNowIsoUtc(clock);
    let finalText = cleanedText;
    let finalCoachingTip = input.coachingTip?.trim() || undefined;
    if (input.role === 'assistant') {
      const split = splitCoachingTipFromText(cleanedText);
      finalText = split.spokenReply || cleanedText;
      if (!finalCoachingTip && split.coachingTip) {
        finalCoachingTip = split.coachingTip;
      }
    }
    if (finalCoachingTip) {
      finalCoachingTip = finalCoachingTip.slice(0, 400);
    }

    const safeAudioUri = input.audioUri?.trim() || undefined;
    const safeAudioDurationSec =
      typeof input.audioDurationSec === 'number' &&
      Number.isFinite(input.audioDurationSec) &&
      input.audioDurationSec > 0
        ? Math.max(1, Math.min(3600, Math.round(input.audioDurationSec)))
        : undefined;
    const safeSessionDurationSec =
      typeof input.durationSec === 'number' &&
      Number.isFinite(input.durationSec) &&
      input.durationSec > 0
        ? Math.max(0, Math.min(86400, Math.round(input.durationSec)))
        : 0;

    const entry = VoiceTranscriptEntrySchema.parse({
      role: input.role,
      ...(input.role === 'user' && input.inputSource ? { inputSource: input.inputSource } : {}),
      text: finalText.slice(0, 4000),
      timestamp: input.timestamp ?? nowIso,
      ...(input.toolCall ? { toolCall: input.toolCall } : {}),
      ...(finalCoachingTip ? { coachingTip: finalCoachingTip } : {}),
      ...(safeAudioUri ? { audioUri: safeAudioUri } : {}),
      ...(safeAudioDurationSec !== undefined
        ? { audioDurationSec: safeAudioDurationSec }
        : {}),
      ...(input.audioMimeType ? { audioMimeType: input.audioMimeType } : {}),
    });

    let persistedEntry = entry;
    const updatedSession = await deps.repository.runInTransaction(
      async (tx) => {
        const existing = await tx.voiceRepo.getSession(cleanSessionId);
        if (!existing) {
          throw new Error(`找不到指定语音会话：${cleanSessionId}`);
        }

        const prevEntry = existing.transcript.at(-1);
        const shouldMergeSameTurn =
          Boolean(prevEntry) &&
          prevEntry!.role === entry.role &&
          entry.inputSource !== 'typed' && prevEntry?.inputSource !== 'typed' &&
          !(prevEntry!.audioUri && entry.audioUri && prevEntry!.audioUri !== entry.audioUri) &&
          (input.mergeWithPreviousSameRole === true ||
            (existing.status === 'active' &&
              (existing.transport !== OPENAI_REALTIME_TRANSPORT || entry.role !== 'assistant') &&
              isRealtimeVoiceTransport(existing.transport) &&
              activeLiveTurnRoles.get(cleanSessionId) === entry.role));

        let nextTranscript: VoiceTranscriptEntry[];
        if (shouldMergeSameTurn && prevEntry) {
          const combinedRaw = mergeStreamingTranscriptText(
            prevEntry.text,
            cleanedText
          );
          let mergedText = combinedRaw;
          let mergedTip =
            entry.coachingTip ?? prevEntry.coachingTip ?? undefined;
          if (entry.role === 'assistant') {
            const split = splitCoachingTipFromText(combinedRaw);
            mergedText = split.spokenReply || combinedRaw;
            if (split.coachingTip) {
              mergedTip = split.coachingTip;
            }
          }
          const mergedEntry = VoiceTranscriptEntrySchema.parse({
            ...prevEntry,
            text: mergedText.slice(0, 4000),
            timestamp: entry.timestamp ?? prevEntry.timestamp,
            ...(entry.toolCall ?? prevEntry.toolCall
              ? { toolCall: entry.toolCall ?? prevEntry.toolCall }
              : {}),
            ...(mergedTip ? { coachingTip: mergedTip.slice(0, 400) } : {}),
            ...(entry.audioUri ?? prevEntry.audioUri
              ? { audioUri: entry.audioUri ?? prevEntry.audioUri }
              : {}),
            ...(entry.audioDurationSec ?? prevEntry.audioDurationSec
              ? {
                  audioDurationSec:
                    entry.audioDurationSec ?? prevEntry.audioDurationSec,
                }
              : {}),
            ...(entry.audioMimeType ?? prevEntry.audioMimeType
              ? { audioMimeType: entry.audioMimeType ?? prevEntry.audioMimeType }
              : {}),
          });
          persistedEntry = mergedEntry;
          nextTranscript = [
            ...existing.transcript.slice(0, -1),
            mergedEntry,
          ].slice(-500);
        } else {
          persistedEntry = entry;
          nextTranscript = [...existing.transcript, entry].slice(-500);
        }

        if (existing.status === 'active' && isRealtimeVoiceTransport(existing.transport)) {
          activeLiveTurnRoles.set(cleanSessionId, entry.role);
        }

        const nextDurationSec = Math.max(
          existing.durationSec,
          safeSessionDurationSec,
          safeAudioDurationSec ?? 0
        );

        const realTranscript = nextTranscript.filter(
          (item) => item.role !== 'user' || isRealUserUtterance(item)
        );
        const hasRealSpeech = realTranscript.some((item) =>
          isRealUserUtterance(item)
        );

        // 演示会话或无真实录音用户发言时始终保持 prosody: null，仅对带真实录音的用户轮次测算语速与韵律
        const nextProsody: ProsodyMetrics | null =
          existing.isDemo === true || !hasRealSpeech
            ? null
            : estimateProsodyFromTranscript(realTranscript, nextDurationSec);

        const nextSession = VoiceSessionSchema.parse({
          ...existing,
          durationSec: nextDurationSec,
          transcript: nextTranscript,
          prosody: nextProsody,
          updatedAt: nowIso,
        });

        await tx.voiceRepo.upsertSession(nextSession);
        return nextSession;
      }
    );

    if (persistedEntry.role === 'user' && isRealUserUtterance(persistedEntry)) {
      sessionRealUserUtteranceCounts.set(
        cleanSessionId,
        (sessionRealUserUtteranceCounts.get(cleanSessionId) ?? 0) + 1
      );
    }

    return {
      session: updatedSession,
      entry: persistedEntry,
      prosody: updatedSession.prosody,
    };
  };

  const attachAudioToLatestTurn = async (
    sessionId: string,
    role: ChatRole,
    audioMeta: VoiceTranscriptAudioMeta,
    target?: { timestamp: string; replacementText?: string }
  ): Promise<VoiceSession | null> => {
    const cleanSessionId = sessionId.trim();
    const safeAudioUri = audioMeta.audioUri?.trim();
    if (!cleanSessionId || (!safeAudioUri && !target?.replacementText)) {
      return null;
    }

    const safeAudioDurationSec =
      typeof audioMeta.audioDurationSec === 'number' &&
      Number.isFinite(audioMeta.audioDurationSec) &&
      audioMeta.audioDurationSec > 0
        ? Math.max(1, Math.min(3600, Math.round(audioMeta.audioDurationSec)))
        : undefined;
    const nowIso = getNowIsoUtc(clock);

    return deps.repository.runInTransaction(async (tx) => {
      const existing = await tx.voiceRepo.getSession(cleanSessionId);
      if (!existing || existing.transcript.length === 0) {
        return null;
      }

      // Realtime playback can finish after a newer reply was added. Match its original turn when specified.
      let targetIdx = -1;
      for (let i = existing.transcript.length - 1; i >= 0; i -= 1) {
        const candidate = existing.transcript[i]!;
        if (candidate.role === role &&
            (target ? candidate.timestamp === target.timestamp : !candidate.audioUri)) {
          targetIdx = i;
          break;
        }
      }
      if (!target && targetIdx === -1) {
        for (let i = existing.transcript.length - 1; i >= 0; i -= 1) {
          if (existing.transcript[i]!.role === role) {
            targetIdx = i;
            break;
          }
        }
      }
      if (targetIdx === -1) {
        return null;
      }

      const original = existing.transcript[targetIdx]!;
      const updatedEntry = VoiceTranscriptEntrySchema.parse({
        ...original,
        ...(target?.replacementText ? { text: target.replacementText, coachingTip: undefined } : {}),
        ...(safeAudioUri ? { audioUri: safeAudioUri } : {}),
        ...(safeAudioDurationSec !== undefined
          ? { audioDurationSec: safeAudioDurationSec }
          : {}),
        ...(audioMeta.audioMimeType
          ? { audioMimeType: audioMeta.audioMimeType }
          : {}),
      });

      const nextTranscript = existing.transcript.map((item, idx) =>
        idx === targetIdx ? updatedEntry : item
      );
      const nextDurationSec = Math.max(
        existing.durationSec,
        safeAudioDurationSec ?? 0
      );

      const realTranscript = nextTranscript.filter(
        (item) => item.role !== 'user' || isRealUserUtterance(item)
      );
      const hasRealSpeech = realTranscript.some((item) =>
        isRealUserUtterance(item)
      );
      const nextProsody: ProsodyMetrics | null =
        existing.isDemo === true || !hasRealSpeech
          ? existing.prosody
          : estimateProsodyFromTranscript(realTranscript, nextDurationSec);

      const nextSession = VoiceSessionSchema.parse({
        ...existing,
        durationSec: nextDurationSec,
        transcript: nextTranscript,
        prosody: nextProsody,
        updatedAt: nowIso,
      });

      await tx.voiceRepo.upsertSession(nextSession);
      return nextSession;
    });
  };

  const markVoiceSessionInterrupted = async (
    sessionId: string,
    options?: MarkVoiceSessionInterruptedOptions
  ): Promise<VoiceSession | null> => {
    const cleanSessionId = sessionId.trim();
    if (!cleanSessionId) return null;

    const checkValid = async (): Promise<boolean> => {
      if (options?.signal?.aborted) return false;
      if (options?.isEpochCurrent) {
        try {
          if (!options.isEpochCurrent()) return false;
        } catch {
          return false;
        }
      }
      const registeredGuard = sessionEpochGuards.get(cleanSessionId);
      if (registeredGuard) {
        try {
          if (!registeredGuard()) return false;
        } catch {
          return false;
        }
      }
      if (options?.isSessionAndEpochValid) {
        try {
          if (!(await options.isSessionAndEpochValid())) return false;
        } catch {
          return false;
        }
      }
      return true;
    };

    activeHandles.delete(cleanSessionId);
    activeProviders.delete(cleanSessionId);
    activeSessionSettings.delete(cleanSessionId);
    activeSessionBookScopes.delete(cleanSessionId);
    deleteActiveSystemInstruction(cleanSessionId);
    sessionRealUserUtteranceCounts.delete(cleanSessionId);
    activeLiveTurnRoles.delete(cleanSessionId);

    if (!(await checkValid())) {
      return null;
    }

    const nowIso = getNowIsoUtc(clock);
    return deps.repository.runInTransaction(async (tx) => {
      if (!(await checkValid())) {
        return null;
      }
      const latest = await tx.voiceRepo.getSession(cleanSessionId);
      if (!latest || latest.status !== 'active') {
        return latest ?? null;
      }

      const rawTranscript =
        options?.transcript && options.transcript.length > 0
          ? options.transcript
          : latest.transcript;
      const cleanedTranscript: VoiceTranscriptEntry[] = rawTranscript
        .filter((entry) => entry.text.trim().length > 0)
        .slice(0, 500)
        .map((entry) => {
          const trimmedText = entry.text.trim();
          let nextText = trimmedText;
          let nextTip = entry.coachingTip?.trim() || undefined;
          if (entry.role === 'assistant') {
            const split = splitCoachingTipFromText(trimmedText);
            nextText = split.spokenReply || trimmedText;
            if (!nextTip && split.coachingTip) {
              nextTip = split.coachingTip;
            }
          }
          return VoiceTranscriptEntrySchema.parse({
            ...entry,
            text: nextText.slice(0, 4000),
            ...(nextTip ? { coachingTip: nextTip.slice(0, 400) } : {}),
          });
        });

      const safeDurationSec = Math.max(
        latest.durationSec,
        options?.durationSec !== undefined &&
          Number.isFinite(options.durationSec)
          ? Math.max(0, Math.min(86400, Math.round(options.durationSec)))
          : 0
      );

      const mergedCitedIds = Array.from(
        new Set([
          ...latest.citedKnowledgeIds,
          ...(options?.citedKnowledgeIds ?? []),
          ...cleanedTranscript.flatMap(
            (entry) => entry.toolCall?.citedKnowledgeIds ?? []
          ),
        ])
      ).slice(0, 50);

      const realTranscript = cleanedTranscript.filter(
        (entry) => entry.role !== 'user' || isRealUserUtterance(entry)
      );
      const hasRealSpeech = realTranscript.some((entry) =>
        isRealUserUtterance(entry)
      );
      const nextProsody: ProsodyMetrics | null =
        latest.isDemo === true || !hasRealSpeech
          ? latest.prosody
          : estimateProsodyFromTranscript(realTranscript, safeDurationSec);

      const interruptedSession = VoiceSessionSchema.parse({
        ...latest,
        durationSec: safeDurationSec,
        transcript: cleanedTranscript,
        citedKnowledgeIds: mergedCitedIds,
        prosody: nextProsody,
        status: 'pending_review',
        updatedAt: nowIso,
      });

      if (!(await checkValid())) {
        return null;
      }
      if (options?.discardIfEmpty && !safeDurationSec && !rawTranscript.length && !latest.review) {
        await tx.voiceRepo.discardEmptyAttempt(cleanSessionId);
        return null;
      }
      await tx.voiceRepo.upsertSession(interruptedSession);
      return interruptedSession;
    });
  };

  const recordUserUtterance = async (
    input: RecordUserUtteranceInput
  ): Promise<AppendVoiceTranscriptResult> =>
    appendTranscript({
      ...input,
      role: 'user',
    });

  return {
    async listVoiceSessions(limit?: number, summary = false): Promise<VoiceSession[]> {
      return deps.repository.voiceRepo.listSessions({ limit, summary });
    },

    async listRecentVoiceSessions(limit = 5): Promise<VoiceSession[]> {
      const safeLimit = Math.max(1, Math.min(50, Math.round(limit)));
      return deps.repository.voiceRepo.listSessions({ limit: safeLimit });
    },

    async getVoiceSession(sessionId: string): Promise<VoiceSession | null> {
      const cleanId = sessionId.trim();
      if (!cleanId) return null;
      return deps.repository.voiceRepo.getSession(cleanId);
    },

    appendTranscript,
    attachAudioToLatestTurn,
    recordUserUtterance,

    async startVoiceCoachSession(
      input: StartVoiceCoachSessionInput
    ): Promise<StartVoiceCoachSessionResult> {
      if (input.signal?.aborted) {
        throw new VoiceConnectAbortedError();
      }
      if (input.isEpochCurrent && !input.isEpochCurrent()) {
        throw new VoiceConnectAbortedError();
      }
      if (input.shouldProceed && !(await input.shouldProceed())) {
        throw new VoiceConnectAbortedError();
      }

      const incomingBoundPassage: BoundPracticePassage | null =
        input.boundPassage && input.boundPassage.passage.trim().length > 0
          ? {
              ...input.boundPassage,
              passage: input.boundPassage.passage
                .trim()
                .slice(0, MAX_BOUND_PASSAGE_INJECTION_LENGTH),
              bookId: input.boundPassage.bookId?.trim() || null,
              bookTitle: input.boundPassage.bookTitle?.trim() || null,
              chapterId: input.boundPassage.chapterId?.trim() || null,
              chapterTitle: input.boundPassage.chapterTitle?.trim() || null,
              cardId: input.boundPassage.cardId?.trim() || null,
              localOnly: input.boundPassage.localOnly === true,
            }
          : null;
      const requestedScenarioRole = input.scenarioRole?.trim() || null;
      const requestedScenarioPrompt = input.scenarioPrompt?.trim() || null;

      const requestedBookId =
        input.bookId?.trim() || incomingBoundPassage?.bookId || null;
      const requestedBookTitle =
        input.bookTitle?.trim() || incomingBoundPassage?.bookTitle || null;
      const requestedChapterId =
        input.chapterId?.trim() || incomingBoundPassage?.chapterId || null;
      const requestedChapterTitle =
        input.chapterTitle?.trim() || incomingBoundPassage?.chapterTitle || null;
      const explicitScopedCardId = input.scopedCardId?.trim() || null;
      const explicitFocusId =
        explicitScopedCardId ||
        input.focusKnowledgeId?.trim() ||
        input.cardId?.trim() ||
        incomingBoundPassage?.cardId ||
        null;
      const hasBookContextRequest = Boolean(
        requestedBookId ||
          requestedBookTitle ||
          requestedChapterId ||
          requestedChapterTitle ||
          incomingBoundPassage
      );

      let cachedAllKnowledgeItems: KnowledgeItem[] | null = null;
      const getAllKnowledgeItemsOnce = async (): Promise<KnowledgeItem[]> => {
        if (!cachedAllKnowledgeItems) {
          cachedAllKnowledgeItems =
            await deps.repository.knowledgeRepo.listItems();
        }
        return cachedAllKnowledgeItems;
      };

      const requestedIds = Array.from(
        new Set(
          (input.loadedKnowledgeIds ?? [])
            .map((id) => id.trim())
            .filter((id) => id.length > 0)
        )
      );

      const candidateFocusId =
        explicitFocusId ??
        (hasBookContextRequest && requestedIds.length > 0
          ? requestedIds[0]!
          : null);

      const loadedKnowledgeMap = new Map<string, KnowledgeItem>();
      let focusCard: KnowledgeItem | null = null;
      let bookPool: KnowledgeItem[] = [];
      let chapterPool: KnowledgeItem[] = [];
      let bookMatchedCards: KnowledgeItem[] = [];
      let resolvedBookTitle: string | undefined = requestedBookTitle ?? undefined;
      let resolvedChapterTitle: string | undefined =
        requestedChapterTitle ?? undefined;
      let resolvedPracticeScenario: string | null = null;

      const sortBookCards = (a: KnowledgeItem, b: KnowledgeItem) => {
        const chA = a.chapterIndex ?? 0;
        const chB = b.chapterIndex ?? 0;
        if (chA !== chB) return chA - chB;
        const secA = a.sectionIndex ?? 0;
        const secB = b.sectionIndex ?? 0;
        if (secA !== secB) return secA - secB;
        return a.id.localeCompare(b.id);
      };

      if (candidateFocusId) {
        if (hasBookContextRequest) {
          const allItems = await getAllKnowledgeItemsOnce();
          focusCard =
            allItems.find((item) => item.id === candidateFocusId) ?? null;
        } else {
          focusCard =
            await deps.repository.knowledgeRepo.getItem(candidateFocusId);
        }
      }

      if (hasBookContextRequest) {
        const allItems = await getAllKnowledgeItemsOnce();
        const effectiveSearchBookId =
          requestedBookId ?? focusCard?.bookId?.trim() ?? null;
        const effectiveSearchBookTitle =
          requestedBookTitle ?? focusCard?.bookTitle?.trim() ?? null;

        bookPool = allItems
          .filter((item) => {
            if (effectiveSearchBookId && item.bookId === effectiveSearchBookId)
              return true;
            if (
              effectiveSearchBookTitle &&
              item.bookTitle?.trim() === effectiveSearchBookTitle
            ) {
              return true;
            }
            if (
              !effectiveSearchBookId &&
              !effectiveSearchBookTitle &&
              requestedChapterId &&
              item.chapterId === requestedChapterId
            ) {
              return true;
            }
            return false;
          })
          .sort(sortBookCards);

        const effectiveChapterId =
          requestedChapterId ?? focusCard?.chapterId?.trim() ?? null;
        const effectiveChapterTitle =
          requestedChapterTitle ?? focusCard?.chapterTitle?.trim() ?? null;

        if (effectiveChapterId) {
          chapterPool = bookPool.filter(
            (item) => item.chapterId === effectiveChapterId
          );
          if (chapterPool.length === 0) {
            chapterPool = allItems
              .filter((item) => item.chapterId === effectiveChapterId)
              .sort(sortBookCards);
          }
        }
        if (
          chapterPool.length === 0 &&
          focusCard?.chapterIndex &&
          focusCard.chapterIndex > 0 &&
          !requestedChapterId &&
          !requestedChapterTitle
        ) {
          chapterPool = bookPool.filter(
            (item) => item.chapterIndex === focusCard!.chapterIndex
          );
        }
        if (chapterPool.length === 0 && effectiveChapterTitle) {
          chapterPool = bookPool.filter(
            (item) => item.chapterTitle?.trim() === effectiveChapterTitle
          );
        }

        // 严格优先级装卡（上限 50，彻底解决 55+ 章大书截取前 50 张丢末章 & 长章选第 2 节被第 1 节挤掉的问题）：
        // 1) 当前聚焦卡 focusCard（永远排第 1 位）
        // 2) 其余显式 requestedIds
        // 3) 当前 chapterPool 同章全部卡
        // 4) 同书其余卡片（按与 focusCard/当前章的相关度与章节邻近度排序）
        if (focusCard) {
          loadedKnowledgeMap.set(focusCard.id, focusCard);
        }
        for (const id of requestedIds) {
          if (loadedKnowledgeMap.size >= 50) break;
          if (loadedKnowledgeMap.has(id)) continue;
          const matched =
            allItems.find((item) => item.id === id) ??
            (await deps.repository.knowledgeRepo.getItem(id));
          if (matched) loadedKnowledgeMap.set(matched.id, matched);
        }
        for (const card of chapterPool) {
          if (loadedKnowledgeMap.size >= 50) break;
          if (!loadedKnowledgeMap.has(card.id)) {
            loadedKnowledgeMap.set(card.id, card);
          }
        }

        const remainingBookCards = bookPool.filter(
          (card) => !loadedKnowledgeMap.has(card.id)
        );
        let rankedRemainingBookCards = remainingBookCards;
        if (remainingBookCards.length > 0 && (focusCard || chapterPool[0])) {
          const anchor = focusCard ?? chapterPool[0]!;
          const querySeed = [
            anchor.title,
            anchor.chapterTitle ?? '',
            anchor.summary,
          ]
            .filter(Boolean)
            .join(' ')
            .slice(0, 160);
          const relevanceHits = querySeed
            ? searchKnowledge(remainingBookCards, querySeed, {
                limit: Math.min(remainingBookCards.length, 50),
              })
            : [];
          const scoreById = new Map<string, number>();
          for (const hit of relevanceHits) {
            scoreById.set(hit.item.id, hit.score);
          }
          const anchorChapterIdx = anchor.chapterIndex ?? 0;
          rankedRemainingBookCards = [...remainingBookCards].sort((a, b) => {
            const scoreDiff =
              (scoreById.get(b.id) ?? 0) - (scoreById.get(a.id) ?? 0);
            if (Math.abs(scoreDiff) > 0.001) return scoreDiff;
            if (anchorChapterIdx > 0) {
              const distA = Math.abs((a.chapterIndex ?? 0) - anchorChapterIdx);
              const distB = Math.abs((b.chapterIndex ?? 0) - anchorChapterIdx);
              if (distA !== distB) return distA - distB;
            }
            return sortBookCards(a, b);
          });
        }

        // 若未指定具体章节（按整书发起），把按相关度排序的同书卡装入上下文；若指定章节则优先只装本章卡（若还有空余也保留同章完整）
        const shouldFillOtherBookCards =
          !requestedChapterId && !requestedChapterTitle;
        if (shouldFillOtherBookCards) {
          for (const card of rankedRemainingBookCards) {
            if (loadedKnowledgeMap.size >= 50) break;
            loadedKnowledgeMap.set(card.id, card);
          }
        }

        // bookMatchedCards 同样把 focusCard 置顶，确保 openingPrompt 与 systemInstruction 主聚焦正确
        const primaryBookCards =
          chapterPool.length > 0 ? chapterPool : Array.from(loadedKnowledgeMap.values());
        if (focusCard) {
          bookMatchedCards = [
            focusCard,
            ...primaryBookCards.filter((c) => c.id !== focusCard!.id),
          ];
        } else {
          bookMatchedCards = primaryBookCards;
        }

        const effectiveBookId =
          requestedBookId ??
          focusCard?.bookId ??
          bookMatchedCards[0]?.bookId ??
          null;
        const catalogBook =
          (effectiveBookId ? BUILTIN_BOOK_MAP[effectiveBookId] : undefined) ??
          (requestedBookTitle
            ? BUILTIN_BOOKS.find((b) => b.title === requestedBookTitle)
            : undefined) ??
          (bookMatchedCards[0]?.bookTitle
            ? BUILTIN_BOOKS.find(
                (b) => b.title === bookMatchedCards[0]!.bookTitle
              )
            : undefined);

        if (!resolvedBookTitle) {
          resolvedBookTitle =
            catalogBook?.title ||
            focusCard?.bookTitle?.trim() ||
            bookMatchedCards[0]?.bookTitle?.trim() ||
            undefined;
        }

        const matchedChapterMeta = catalogBook
          ? (requestedChapterId
              ? catalogBook.chapters.find((c) => c.id === requestedChapterId)
              : undefined) ??
            (requestedChapterTitle
              ? catalogBook.chapters.find(
                  (c) => c.title === requestedChapterTitle
                )
              : undefined) ??
            (focusCard?.chapterId
              ? catalogBook.chapters.find((c) => c.id === focusCard!.chapterId)
              : undefined) ??
            (chapterPool[0]?.chapterIndex
              ? catalogBook.chapters.find(
                  (c) => c.index === chapterPool[0]!.chapterIndex
                )
              : undefined) ??
            (!requestedChapterId && !requestedChapterTitle
              ? catalogBook.chapters[0]
              : undefined)
          : undefined;

        if (
          !resolvedChapterTitle &&
          (requestedChapterId ||
            requestedChapterTitle ||
            Boolean(explicitFocusId && focusCard?.chapterTitle?.trim()))
        ) {
          resolvedChapterTitle =
            matchedChapterMeta?.title ||
            focusCard?.chapterTitle?.trim() ||
            chapterPool[0]?.chapterTitle?.trim() ||
            undefined;
        }

        resolvedPracticeScenario =
          matchedChapterMeta?.practiceScenario ?? null;
      } else {
        if (focusCard) {
          loadedKnowledgeMap.set(focusCard.id, focusCard);
        }
        const pendingIds: string[] = [];
        for (const id of requestedIds) {
          if (loadedKnowledgeMap.size + pendingIds.length >= 50) break;
          if (loadedKnowledgeMap.has(id) || pendingIds.includes(id)) continue;
          pendingIds.push(id);
        }
        if (pendingIds.length > 0) {
          const fetchedItems = await Promise.all(
            pendingIds.map((id) => deps.repository.knowledgeRepo.getItem(id))
          );
          for (const item of fetchedItems) {
            if (item && loadedKnowledgeMap.size < 50) {
              loadedKnowledgeMap.set(item.id, item);
            }
          }
        }
      }

      const loadedKnowledge: KnowledgeItem[] = Array.from(
        loadedKnowledgeMap.values()
      );

      // 隐私硬门禁（混合权限章节策略对齐 Store `isTargetLocalOnly`）：
      // 1) 当显式指定某张 `focusCard`（`localOnly === false`）而同章存在另一张 `localOnly === true` 卡片时，
      //    后续 `effectiveLoadedKnowledge` / `instructionKnowledge` 与在线工具检索池均严格过滤掉所有 `localOnly === true` 卡片，
      //    因此该允许联网卡片应正常建立在线连接，绝不因同章存在其它私有卡而误杀；
      // 2) 仅当目标聚焦卡自身为 `localOnly === true`、目标整章全部卡片为 `localOnly === true`、
      //    目标整书全部卡片为 `localOnly === true`、或绑定选段为 `localOnly === true` 时，
      //    才强制路由至设备离线通道（0 次外发 HTTP/WS 请求，绝不外泄书名与章名）。
      const isTargetCardLocalOnly = Boolean(
        (explicitFocusId || hasBookContextRequest) &&
          focusCard?.localOnly === true
      );
      const isTargetChapterAllLocalOnly = Boolean(
        (requestedChapterId || requestedChapterTitle) &&
          chapterPool.length > 0 &&
          chapterPool.every((c) => c.localOnly === true)
      );
      const isTargetBookAllLocalOnly = Boolean(
        (requestedBookId || requestedBookTitle) &&
          bookPool.length > 0 &&
          bookPool.every((c) => c.localOnly === true)
      );
      const isBoundPassageLocalOnly = Boolean(
        incomingBoundPassage?.localOnly === true
      );
      const forceDeviceOfflineForLocalOnly =
        isTargetCardLocalOnly ||
        isTargetChapterAllLocalOnly ||
        isTargetBookAllLocalOnly ||
        isBoundPassageLocalOnly;

      const voicePrefs = await deps.endpointConfigStore.getVoicePreferences();
      const allowUserNote = voicePrefs.allowUserNoteInVoiceTools === true;
      const initialVoiceChannel = voicePrefs.channel;
      const initialVoiceEndpointIdPref = voicePrefs.voiceEndpointId ?? null;

      let activeVoiceEndpoint: EndpointConfig | null = null;
      let apiKey: string | null = null;

      // 仅读取独立绑定的语音端点，绝不静默回退到文字端点；显式请求 device_speech 或命中 localOnly 隐私锁时零凭证接触
      if (
        !forceDeviceOfflineForLocalOnly &&
        input.transport !== 'device_speech'
      ) {
        activeVoiceEndpoint =
          await deps.endpointConfigStore.getActiveVoiceEndpoint();
        apiKey = activeVoiceEndpoint
          ? await deps.secretStore.getApiKey(activeVoiceEndpoint.id)
          : null;
      }

      // 仅传递公开卡片的维度用于声线自动匹配，绝不泄露 localOnly 书名或卡内容
      const safeDimensionForVoice: Dimension | null =
        (focusCard && focusCard.localOnly !== true
          ? focusCard.dimension
          : null) ??
        bookMatchedCards.find((card) => card.localOnly !== true)?.dimension ??
        bookPool.find((card) => card.localOnly !== true)?.dimension ??
        null;

      if (deps.requireConnectedAI && (forceDeviceOfflineForLocalOnly || input.isDemo ||
          input.transport === 'device_speech')) {
        throw new Error(forceDeviceOfflineForLocalOnly
          ? '本节仅允许在本机使用。请先调整本节权限或换一本书。'
          : '请先连接语音 AI，再开始通话。');
      }
      const resolved = forceDeviceOfflineForLocalOnly
        ? {
            provider: new DeviceSpeechVoiceProvider({
              offlineCoach: deps.offlineCoach,
              loadedKnowledge,
            }),
            endpointId: null,
          }
        : deps.resolveVoiceProvider
          ? await deps.resolveVoiceProvider({
              requestedTransport: input.transport,
              activeEndpoint: activeVoiceEndpoint,
              apiKey,
              scenarioRole: requestedScenarioRole ?? null,
              dimension: safeDimensionForVoice,
            })
          : {
              provider: new DeviceSpeechVoiceProvider({
                offlineCoach: deps.offlineCoach,
                loadedKnowledge,
              }),
              endpointId: null,
            };

      const isOnlineTransport = resolved.provider.transport !== 'device_speech';
      if (deps.requireConnectedAI && !isOnlineTransport) {
        throw new Error('当前未连接语音 AI，请在语音设置中检查连接。');
      }
      // 在线通道强制过滤 localOnly 卡片，确保混合权限书中私有章节/卡片正文与章名零外发
      const effectiveLoadedKnowledge = isOnlineTransport
        ? loadedKnowledge.filter((item) => item.localOnly !== true)
        : loadedKnowledge;
      const effectiveBookCards = isOnlineTransport
        ? bookMatchedCards.filter((item) => item.localOnly !== true)
        : bookMatchedCards;
      const effectiveFocusCard =
        focusCard && (!isOnlineTransport || focusCard.localOnly !== true)
          ? focusCard
          : null;

      // 在线模式下若整书为混合权限：绝不把私有章名或仅属私有卡的元数据拼入 systemInstruction / openingPrompt
      let safeBookTitle = resolvedBookTitle;
      let safeChapterTitle = resolvedChapterTitle;
      let safePracticeScenario = resolvedPracticeScenario;
      if (isOnlineTransport && hasBookContextRequest) {
        if (effectiveBookCards.length === 0 && effectiveLoadedKnowledge.length === 0) {
          safeBookTitle = undefined;
          safeChapterTitle = undefined;
          safePracticeScenario = null;
        } else if (safeChapterTitle) {
          const localOnlyChapterTitleSet = new Set(
            bookPool
              .filter((c) => c.localOnly === true && c.chapterTitle?.trim())
              .map((c) => c.chapterTitle!.trim())
          );
          const publicChapterTitleSet = new Set(
            effectiveBookCards
              .filter((c) => c.chapterTitle?.trim())
              .map((c) => c.chapterTitle!.trim())
          );
          if (
            localOnlyChapterTitleSet.has(safeChapterTitle) &&
            !publicChapterTitleSet.has(safeChapterTitle)
          ) {
            safeChapterTitle = undefined;
            safePracticeScenario = null;
          }
        }
      }

      const resolvedTopicId: VoiceConversationTopicId =
        input.topicId ?? 'free_chat';
      const resolvedEnableLiveCoaching = input.enableLiveCoachingTips !== false;
      const instructionKnowledge = prepareLoadedKnowledgeForInstruction(
        effectiveLoadedKnowledge,
        isOnlineTransport,
        allowUserNote
      );
      const instructionChapterCards = prepareLoadedKnowledgeForInstruction(
        effectiveBookCards.length > 0
          ? effectiveBookCards
          : effectiveLoadedKnowledge,
        isOnlineTransport,
        allowUserNote
      );

      const shouldFocusSpecificCardInOpener = Boolean(
        effectiveFocusCard &&
          (explicitFocusId !== null ||
            (requestedIds.length > 0 &&
              chapterPool.length > 1 &&
              chapterPool[0]?.id !== effectiveFocusCard.id))
      );
      const openerFocusCard = shouldFocusSpecificCardInOpener
        ? instructionChapterCards.find(
            (c) => c.id === effectiveFocusCard!.id
          ) ??
          instructionKnowledge.find((c) => c.id === effectiveFocusCard!.id) ??
          null
        : null;

      const effectiveBoundPassageForSession: BoundPracticePassage | null =
        incomingBoundPassage &&
        (!isOnlineTransport || incomingBoundPassage.localOnly !== true)
          ? incomingBoundPassage
          : null;

      const resolvedScopedBookId =
        requestedBookId ||
        focusCard?.bookId?.trim() ||
        bookMatchedCards[0]?.bookId?.trim() ||
        bookPool[0]?.bookId?.trim() ||
        (loadedKnowledge.length > 0 &&
        loadedKnowledge[0]?.bookId?.trim() &&
        loadedKnowledge.every(
          (card) => card.bookId?.trim() === loadedKnowledge[0]!.bookId?.trim()
        )
          ? loadedKnowledge[0]!.bookId!.trim()
          : null);
      const resolvedScopedChapterId =
        requestedChapterId || focusCard?.chapterId?.trim() || null;
      const initialBookScope: VoiceBookScope =
        input.bookScope === 'section_only'
          ? 'section_only'
          : input.bookScope === 'all'
            ? 'all'
            : input.bookScope === 'book_only'
              ? 'book_only'
              : hasBookContextRequest && resolvedScopedBookId
                ? 'book_only'
                : 'all';
      const initialScopedBookId: string | null =
        initialBookScope === 'book_only' ||
        initialBookScope === 'section_only' ||
        input.bookScope === 'all'
          ? resolvedScopedBookId
          : null;
      const shouldIncludeScopedCardId =
        initialBookScope === 'section_only' ||
        input.scopedCardId !== undefined ||
        Boolean(incomingBoundPassage?.cardId);
      const initialScopedCardId: string | null =
        explicitScopedCardId ||
        incomingBoundPassage?.cardId ||
        (initialBookScope === 'section_only'
          ? explicitFocusId || focusCard?.id || null
          : null);

      const openingPrompt =
        (hasBookContextRequest && safeBookTitle) ||
        effectiveBoundPassageForSession ||
        requestedScenarioPrompt ||
        requestedScenarioRole
          ? buildBookChapterPracticeOpener({
              bookTitle:
                safeBookTitle ||
                effectiveBoundPassageForSession?.bookTitle ||
                '当前精读书目',
              chapterTitle:
                safeChapterTitle ??
                effectiveBoundPassageForSession?.chapterTitle ??
                null,
              practiceScenario: safePracticeScenario,
              targetCards: instructionChapterCards,
              focusCard: openerFocusCard,
              ...(effectiveBoundPassageForSession
                ? { boundPassage: effectiveBoundPassageForSession }
                : {}),
              ...(requestedScenarioPrompt
                ? { scenarioPrompt: requestedScenarioPrompt }
                : {}),
              ...(requestedScenarioRole
                ? { scenarioRole: requestedScenarioRole }
                : {}),
              ...(initialScopedCardId
                ? { scopedCardId: initialScopedCardId }
                : {}),
            })
          : undefined;

      const safeBookOutline =
        initialBookScope === 'book_only' && bookPool.length > 0
          ? buildPermittedBookOutline(bookPool, isOnlineTransport)
          : '';

      const systemInstruction = buildVoiceSystemInstruction(
        input.voiceMode,
        instructionKnowledge,
        allowUserNote,
        {
          transport: resolved.provider.transport,
          topicId: resolvedTopicId,
          enableLiveCoachingTips: resolvedEnableLiveCoaching,
          bookScope: initialBookScope,
          ...(safeBookOutline ? { bookOutline: safeBookOutline } : {}),
          ...(safeBookTitle ? { bookTitle: safeBookTitle } : {}),
          ...(safeChapterTitle ? { chapterTitle: safeChapterTitle } : {}),
          ...(safePracticeScenario
            ? { practiceScenario: safePracticeScenario }
            : {}),
          ...(hasBookContextRequest
            ? { chapterCards: instructionChapterCards }
            : {}),
          ...(effectiveBoundPassageForSession
            ? { boundPassage: effectiveBoundPassageForSession }
            : {}),
          ...(requestedScenarioPrompt
            ? { scenarioPrompt: requestedScenarioPrompt }
            : {}),
          ...(requestedScenarioRole
            ? { scenarioRole: requestedScenarioRole }
            : {}),
          ...(initialScopedCardId ? { scopedCardId: initialScopedCardId } : {}),
        }
      );
      const tools = getVoiceToolDeclarations();

      const initialScopeState: VoiceSessionBookScopeState = {
        bookScope: initialBookScope,
        scopedBookId: initialScopedBookId,
        scopedChapterId: resolvedScopedChapterId,
        ...(shouldIncludeScopedCardId
          ? { scopedCardId: initialScopedCardId }
          : {}),
      };

      // 预备本地设备语音提供器的初始知识库快照（建连前会按 sessionId 绑定动态范围加载闭包，严格遵循 Fail-Closed）
      let initialDeviceSpeechKnowledgeBase: KnowledgeItem[] | null = null;
      if (resolved.provider instanceof DeviceSpeechVoiceProvider) {
        const allKnowledgeItems = await getAllKnowledgeItemsOnce();
        initialDeviceSpeechKnowledgeBase =
          initialBookScope === 'all'
            ? allKnowledgeItems
            : filterItemsByBookScopeFailClosed(
                allKnowledgeItems,
                initialScopeState
              ).items;
        resolved.provider.setKnowledgeBase(initialDeviceSpeechKnowledgeBase);
        resolved.provider.setLoadedKnowledge(effectiveLoadedKnowledge);
        resolved.provider.setBookScopeConfig(initialScopeState);
        resolved.provider.setBoundPassage(effectiveBoundPassageForSession);
        resolved.provider.setScenarioContext(
          requestedScenarioRole || requestedScenarioPrompt
            ? {
                scenarioRole: requestedScenarioRole,
                scenarioPrompt: requestedScenarioPrompt,
              }
            : null
        );
        resolved.provider.setBookContext(
          (hasBookContextRequest && safeBookTitle) ||
            effectiveBoundPassageForSession ||
            requestedScenarioPrompt ||
            requestedScenarioRole
            ? {
                bookTitle:
                  safeBookTitle ||
                  effectiveBoundPassageForSession?.bookTitle ||
                  '当前精读书目',
                chapterTitle:
                  safeChapterTitle ??
                  effectiveBoundPassageForSession?.chapterTitle ??
                  null,
                practiceScenario:
                  requestedScenarioPrompt ?? safePracticeScenario,
                openingPrompt: openingPrompt ?? null,
              }
            : null
        );
      }

      const verifyStillAuthorized = async (): Promise<boolean> => {
        if (input.signal?.aborted) {
          return false;
        }
        if (input.isEpochCurrent && !input.isEpochCurrent()) {
          return false;
        }
        if (input.shouldProceed) {
          try {
            const ok = await input.shouldProceed();
            if (!ok) return false;
          } catch {
            return false;
          }
        }
        if (isOnlineTransport) {
          // 1. 并发校验目标加载卡片、章节卡片与绑定选段卡片（取代逐条串行 N+1 数据库查询）+ 偏好与端点配置
          const cardsToVerifyIds = new Set<string>(
            effectiveLoadedKnowledge.map((card) => card.id)
          );
          for (const card of effectiveBookCards) {
            cardsToVerifyIds.add(card.id);
          }
          if (effectiveBoundPassageForSession?.cardId) {
            cardsToVerifyIds.add(effectiveBoundPassageForSession.cardId);
          }
          const cardIdsList = Array.from(cardsToVerifyIds);
          const [latestCards, latestPrefs, latestEndpoint] = await Promise.all([
            Promise.all(
              cardIdsList.map((cardId) =>
                deps.repository.knowledgeRepo.getItem(cardId)
              )
            ),
            deps.endpointConfigStore.getVoicePreferences(),
            activeVoiceEndpoint !== null
              ? deps.endpointConfigStore.getActiveVoiceEndpoint()
              : Promise.resolve(null),
          ]);
          for (const latestCard of latestCards) {
            if (latestCard?.localOnly === true) {
              return false;
            }
          }

          // 2. 语音偏好校验：批注外发权限不得从允许被撤回，且通道/绑定端点未变更
          if (allowUserNote && latestPrefs.allowUserNoteInVoiceTools !== true) {
            return false;
          }
          if (latestPrefs.channel !== initialVoiceChannel) {
            return false;
          }
          if (
            (latestPrefs.voiceEndpointId ?? null) !== initialVoiceEndpointIdPref
          ) {
            return false;
          }

          // 3. 独立语音端点与密钥校验：不得在慢握手期间被删除、替换或清空密钥
          if (activeVoiceEndpoint !== null) {
            if (!latestEndpoint) {
              return false;
            }
            if (
              latestEndpoint.id !== activeVoiceEndpoint.id ||
              latestEndpoint.providerId !== activeVoiceEndpoint.providerId ||
              latestEndpoint.baseUrl !== activeVoiceEndpoint.baseUrl ||
              (latestEndpoint.wsBaseUrl ?? '') !==
                (activeVoiceEndpoint.wsBaseUrl ?? '') ||
              latestEndpoint.model !== activeVoiceEndpoint.model
            ) {
              return false;
            }
            const latestApiKey = await deps.secretStore.getApiKey(
              latestEndpoint.id
            );
            if ((latestApiKey ?? null) !== (apiKey ?? null)) {
              return false;
            }
            if (
              latestEndpoint.requiresApiKey &&
              (!latestApiKey || latestApiKey.trim().length === 0)
            ) {
              return false;
            }
          }
        }

        if (input.signal?.aborted) {
          return false;
        }
        return true;
      };

      if (!(await verifyStillAuthorized())) {
        throw new VoiceConnectAbortedError();
      }

      const resumeId = input.resumeInterruptedId?.trim();
      const sessionId = resumeId || input.id?.trim() || idGenerator('voice');
      const prior = resumeId ? await deps.repository.voiceRepo.getSession(resumeId) : null;
      if (resumeId && (!prior || prior.status !== 'pending_review' || prior.review ||
          !isRealtimeVoiceTransport(prior.transport) || resolved.provider.transport !== prior.transport ||
          prior.endpointId !== resolved.endpointId || prior.voiceMode !== input.voiceMode ||
          prior.isDemo !== (input.isDemo === true) || activeHandles.has(sessionId))) {
        throw new Error('通话或连接设置已有变化，请保存上次记录后重新拨打。');
      }
      if (resumeId && !(await verifyStillAuthorized())) throw new VoiceConnectAbortedError();
      const initialSessionContext: VoiceSessionContextSnapshot = {
        scenarioRole: requestedScenarioRole,
        scenarioPrompt: requestedScenarioPrompt,
        practiceScenario: safePracticeScenario,
        bookScope: initialBookScope,
        scopedBookId: initialScopedBookId,
        scopedChapterId: resolvedScopedChapterId,
        scopedCardId: initialScopedCardId,
        boundPassage: effectiveBoundPassageForSession,
        bookTitle: safeBookTitle ?? effectiveBoundPassageForSession?.bookTitle ?? null,
        chapterTitle:
          safeChapterTitle ?? effectiveBoundPassageForSession?.chapterTitle ?? null,
        chapterCardIds: effectiveBookCards.map((c) => c.id),
      };
      sessionRealUserUtteranceCounts.set(sessionId, 0);
      activeSessionBookScopes.set(sessionId, initialScopeState);
      rememberBoundedMapEntry(
        sessionReviewBookScopes,
        sessionId,
        initialScopeState
      );
      activeSessionContexts.set(sessionId, initialSessionContext);
      rememberBoundedMapEntry(
        sessionReviewContexts,
        sessionId,
        initialSessionContext
      );
      if (effectiveBoundPassageForSession) {
        rememberBoundedMapEntry(
          sessionBoundPassages,
          sessionId,
          effectiveBoundPassageForSession
        );
      }
      if (resolved.provider instanceof DeviceSpeechVoiceProvider) {
        resolved.provider.setKnowledgeBaseLoader(() =>
          loadKnowledgeBaseForSession(sessionId)
        );
      }
      let handleRef: VoiceSessionHandle | null = null;
      let sessionClosedOrAborted = false;
      let registeredInActiveMaps = false;
      const touchedToolCardIds = new Set<string>();
      let toolResponseIncludedUserNote = false;

      const isLiveSessionAndEpochValid = async (): Promise<boolean> => {
        if (sessionClosedOrAborted) return false;
        if (input.signal?.aborted) return false;
        if (input.isEpochCurrent && !input.isEpochCurrent()) return false;
        if (registeredInActiveMaps) {
          return activeHandles.has(sessionId);
        }
        // 建连/写库尚未交付页面前仍处于握手窗口，复查 shouldProceed 拦截过期连接迟到工具调用
        if (input.shouldProceed) {
          try {
            if (!(await input.shouldProceed())) return false;
          } catch {
            return false;
          }
        }
        return true;
      };

      const verifyFollowUpAuthorized = async (): Promise<boolean> => {
        if (!(await isLiveSessionAndEpochValid())) {
          return false;
        }
        if (!isOnlineTransport) {
          return true;
        }

        const cardsToVerifyIds = new Set<string>(touchedToolCardIds);
        const latestSession =
          await deps.repository.voiceRepo.getSession(sessionId);
        if (latestSession) {
          if (latestSession.status !== 'active') {
            return false;
          }
          for (const id of latestSession.loadedKnowledgeIds) {
            cardsToVerifyIds.add(id);
          }
          for (const id of latestSession.citedKnowledgeIds) {
            cardsToVerifyIds.add(id);
          }
        } else {
          for (const card of effectiveLoadedKnowledge) {
            cardsToVerifyIds.add(card.id);
          }
          for (const card of effectiveBookCards) {
            cardsToVerifyIds.add(card.id);
          }
        }

        const currentCtx = activeSessionContexts.get(sessionId);
        if (currentCtx) {
          for (const cid of currentCtx.chapterCardIds) {
            cardsToVerifyIds.add(cid);
          }
          if (currentCtx.boundPassage?.cardId) {
            cardsToVerifyIds.add(currentCtx.boundPassage.cardId);
          }
        }

        for (const cardId of cardsToVerifyIds) {
          const latestCard =
            await deps.repository.knowledgeRepo.getItem(cardId);
          if (latestCard?.localOnly === true) {
            return false;
          }
        }

        const latestPrefs =
          await deps.endpointConfigStore.getVoicePreferences();
        if (
          (allowUserNote || toolResponseIncludedUserNote) &&
          latestPrefs.allowUserNoteInVoiceTools !== true
        ) {
          return false;
        }
        if (latestPrefs.channel !== initialVoiceChannel) {
          return false;
        }

        return true;
      };

      // 1. 事务外建立语音通道连接（透传 signal、beforeSendSetup 与 beforeFollowUpRequest，杜绝慢握手与工具续发窗口撤权泄露）
      let handle: VoiceSessionHandle;
      try {
        handle = await resolved.provider.connect({
          systemInstruction,
          tools,
          signal: input.signal,
          beforeSendSetup: verifyStillAuthorized,
          beforeFollowUpRequest: verifyFollowUpAuthorized,
          onAudioOut: input.callbacks.onAudioOut,
          onCaption: (role, text) => {
            if (!sessionClosedOrAborted) input.callbacks.onCaption?.(role, text);
          },
          onTranscript: (role, text, source, responseId) => {
            if (sessionClosedOrAborted) return;
            if (role === 'user' && isRealUserUtteranceText(text)) {
              sessionRealUserUtteranceCounts.set(
                sessionId,
                (sessionRealUserUtteranceCounts.get(sessionId) ?? 0) + 1
              );
            }
            if (responseId) input.callbacks.onTranscript(role, text, source, responseId);
            else if (source) input.callbacks.onTranscript(role, text, source);
            else input.callbacks.onTranscript(role, text);
          },
          onAssistantPlayback: input.callbacks.onAssistantPlayback,
          onError: (err) => {
            input.callbacks.onError({
              ...err,
              message: redactSecretFromText(err.message, apiKey),
            });
          },
          onTurnComplete: () => {
            if (sessionClosedOrAborted) return;
            activeLiveTurnRoles.delete(sessionId);
            input.callbacks.onTurnComplete?.();
          },
          onInterrupted: () => {
            if (sessionClosedOrAborted) return;
            activeLiveTurnRoles.delete(sessionId);
            input.callbacks.onInterrupted?.();
          },
          onDisconnect: (reason) => {
            if (sessionClosedOrAborted || (activeHandles.has(sessionId) && activeHandles.get(sessionId) !== handleRef)) return;
            sessionClosedOrAborted = true;
            activeHandles.delete(sessionId);
            activeProviders.delete(sessionId);
            activeSessionSettings.delete(sessionId);
            activeSessionContexts.delete(sessionId);
            activeSessionBookScopes.delete(sessionId);
            deleteActiveSystemInstruction(sessionId);
            activeLiveTurnRoles.delete(sessionId);
            // 由 Store 负责的连接须等原声写入队列完成。其余调用在这里直接收口。
            if (
              !input.ownsInterruption && !input.signal?.aborted &&
              (!input.isEpochCurrent || input.isEpochCurrent())
            ) {
              void markVoiceSessionInterrupted(sessionId, {
                reason,
                signal: input.signal,
                isEpochCurrent: input.isEpochCurrent,
              }).catch(() => {
                // ignore background cleanup error
              });
            }
            const safeReason =
              reason !== undefined
                ? redactSecretFromText(reason, apiKey)
                : undefined;
            input.callbacks.onDisconnect?.(safeReason);
          },
          onToolCall: (call) => {
            return (async () => {
              if (!(await isLiveSessionAndEpochValid())) {
                return;
              }
              input.callbacks.onToolCall?.(call);
              const execResult = await handleVoiceToolCall(call, {
                sessionId,
                isSessionAndEpochValid: isLiveSessionAndEpochValid,
              });
              for (const citedId of execResult.citedKnowledgeIds) {
                touchedToolCardIds.add(citedId);
              }
              const respItems = Array.isArray(
                (execResult.response as { items?: unknown[] })?.items
              )
                ? (
                    execResult.response as {
                      items: Array<Record<string, unknown>>;
                    }
                  ).items
                : [];
              if (
                respItems.some(
                  (entry) =>
                    entry &&
                    typeof entry === 'object' &&
                    'userNote' in entry &&
                    entry.userNote !== undefined
                )
              ) {
                toolResponseIncludedUserNote = true;
              }
              if (!(await isLiveSessionAndEpochValid())) {
                return;
              }
              handleRef?.sendToolResponse(
                call.id,
                call.name,
                execResult.response
              );
              input.callbacks.onToolCallResult?.(call, execResult);
            })().catch(async (err) => {
              if (!(await isLiveSessionAndEpochValid())) {
                return;
              }
              const message = redactSecretFromText(
                extractErrorMessage(err),
                apiKey
              );
              handleRef?.sendToolResponse(call.id, call.name, {
                ok: false,
                error: message,
              });
              input.callbacks.onError({
                code: 'TOOL_EXECUTION_ERROR',
                message: `本地语音工具执行失败：${message}`,
              });
            });
          },
        });
      } catch (err) {
        sessionClosedOrAborted = true;
        activeSessionContexts.delete(sessionId);
        activeSessionBookScopes.delete(sessionId);
        deleteActiveSystemInstruction(sessionId);
        sessionRealUserUtteranceCounts.delete(sessionId);
        activeLiveTurnRoles.delete(sessionId);
        throw err;
      }

      const originalClose = handle.close.bind(handle);
      handle.close = async () => {
        if (activeHandles.has(sessionId) && activeHandles.get(sessionId) !== handleRef) {
          sessionClosedOrAborted = true;
          await originalClose();
          return;
        }
        activeHandles.delete(sessionId);
        activeProviders.delete(sessionId);
        activeSessionSettings.delete(sessionId);
        activeSessionContexts.delete(sessionId);
        activeSessionBookScopes.delete(sessionId);
        deleteActiveSystemInstruction(sessionId);
        activeLiveTurnRoles.delete(sessionId);
        try {
          await originalClose();
        } finally {
          sessionClosedOrAborted = true;
        }
      };

      handleRef = handle;

      // 写库前二次复查实时授权、数据纪元与中止信号，确保 0 残留 active 会话入库
      const stillAuthorizedAfterConnect = await verifyStillAuthorized();
      if (!stillAuthorizedAfterConnect) {
        sessionClosedOrAborted = true;
        activeSessionContexts.delete(sessionId);
        activeSessionBookScopes.delete(sessionId);
        deleteActiveSystemInstruction(sessionId);
        sessionRealUserUtteranceCounts.delete(sessionId);
        activeLiveTurnRoles.delete(sessionId);
        try {
          await handle.close();
        } catch {
          // ignore
        }
        throw new VoiceConnectAbortedError();
      }

      const nowIso = getNowIsoUtc(clock);
      const lockedTransport: VoiceTransport = handle.transport;
      const lockedEndpointId: string | null =
        lockedTransport === 'device_speech' ? null : resolved.endpointId;

      const session: VoiceSession = VoiceSessionSchema.parse({
        id: sessionId,
        voiceMode: input.voiceMode,
        transport: lockedTransport,
        endpointId: lockedEndpointId,
        loadedKnowledgeIds: effectiveLoadedKnowledge.map((k) => k.id),
        citedKnowledgeIds: prior?.citedKnowledgeIds ?? [],
        durationSec: prior?.durationSec ?? 0,
        prosody: prior?.prosody ?? null,
        transcript: prior?.transcript ?? [],
        review: null,
        status: 'active',
        isDemo: input.isDemo === true,
        createdAt: prior?.createdAt ?? nowIso,
        updatedAt: nowIso,
      });

      // 2. 单事务写入初始 voice_sessions（事务内与事务提交后立即复查信号与纪元）
      try {
        await deps.repository.runInTransaction(async (tx) => {
          if (
            input.signal?.aborted ||
            (input.isEpochCurrent && !input.isEpochCurrent())
          ) {
            throw new VoiceConnectAbortedError();
          }
          if (prior) {
            const current = await tx.voiceRepo.getSession(prior.id);
            if (!current || current.status !== 'pending_review' || current.review ||
                current.updatedAt !== prior.updatedAt || current.createdAt !== prior.createdAt ||
                current.endpointId !== prior.endpointId || current.transcript.length !== prior.transcript.length ||
                lockedTransport !== prior.transport || lockedEndpointId !== prior.endpointId ||
                input.signal?.aborted || (input.isEpochCurrent && !input.isEpochCurrent())) {
              throw new Error('原通话已更新，请回到对话记录查看。');
            }
          }
          await tx.voiceRepo.upsertSession(session);
        });
      } catch (err) {
        sessionClosedOrAborted = true;
        activeSessionContexts.delete(sessionId);
        activeSessionBookScopes.delete(sessionId);
        deleteActiveSystemInstruction(sessionId);
        sessionRealUserUtteranceCounts.delete(sessionId);
        activeLiveTurnRoles.delete(sessionId);
        try {
          await handle.close();
        } catch {
          // ignore
        }
        throw err;
      }

      // 事务提交后立即复查：若写库过程中发生离页/撤权/恢复备份，立刻清理刚写入的 active 行并关闭句柄（0 残留 active 会话）
      const stillAuthorizedAfterCommit = await verifyStillAuthorized();
      if (!stillAuthorizedAfterCommit) {
        sessionClosedOrAborted = true;
        activeSessionContexts.delete(sessionId);
        activeSessionBookScopes.delete(sessionId);
        deleteActiveSystemInstruction(sessionId);
        sessionRealUserUtteranceCounts.delete(sessionId);
        activeLiveTurnRoles.delete(sessionId);
        try {
          await deps.repository.runInTransaction(async (tx) => {
            const persisted = await tx.voiceRepo.getSession(sessionId);
            if (persisted && persisted.status === 'active') {
              if (input.ownsInterruption && !prior && !persisted.durationSec && !persisted.transcript.length && !persisted.review) {
                await tx.voiceRepo.discardEmptyAttempt(sessionId);
                return;
              }
              await tx.voiceRepo.upsertSession(
                VoiceSessionSchema.parse({
                  ...persisted,
                  status: 'pending_review',
                  updatedAt: getNowIsoUtc(clock),
                })
              );
            }
          });
        } catch {
          // ignore cleanup error
        }
        try {
          await handle.close();
        } catch {
          // ignore
        }
        throw new VoiceConnectAbortedError();
      }

      activeHandles.set(sessionId, handle);
      activeProviders.set(sessionId, resolved.provider);
      activeSessionSettings.set(sessionId, {
        topicId: resolvedTopicId,
        enableLiveCoachingTips: resolvedEnableLiveCoaching,
      });
      setActiveSystemInstruction(sessionId, systemInstruction);
      if (input.isEpochCurrent) {
        sessionEpochGuards.set(sessionId, input.isEpochCurrent);
      }
      registeredInActiveMaps = true;

      return {
        session,
        handle,
        systemInstruction,
        injectedSystemInstruction: systemInstruction,
        tools,
        loadedKnowledge: effectiveLoadedKnowledge,
        ...(openingPrompt ? { openingPrompt } : {}),
        ...(safeBookTitle ? { bookTitle: safeBookTitle } : {}),
        ...(safeChapterTitle ? { chapterTitle: safeChapterTitle } : {}),
        ...(forceDeviceOfflineForLocalOnly
          ? { forcedOfflineForLocalOnly: true }
          : {}),
        bookScope: initialBookScope,
        scopedBookId: initialScopedBookId,
        scopedChapterId: resolvedScopedChapterId,
        ...(shouldIncludeScopedCardId
          ? { scopedCardId: initialScopedCardId }
          : {}),
        ...(effectiveBoundPassageForSession
          ? { boundPassage: effectiveBoundPassageForSession }
          : {}),
      };
    },

    async switchSessionDocument(
      sessionId: string,
      knowledgeId: string,
      explicitHandle?: VoiceSessionHandle
    ): Promise<SwitchSessionDocumentResult> {
      const cleanSessionId = sessionId.trim();
      const cleanKnowledgeId = knowledgeId.trim();
      const [existingSession, item, voicePrefs] = await Promise.all([
        deps.repository.voiceRepo.getSession(cleanSessionId),
        deps.repository.knowledgeRepo.getItem(cleanKnowledgeId),
        deps.endpointConfigStore.getVoicePreferences(),
      ]);

      if (!existingSession) {
        throw new Error(`找不到指定语音会话：${cleanSessionId}`);
      }
      if (existingSession.status !== 'active') {
        throw new Error(`语音会话已结束，无法切换文档：${cleanSessionId}`);
      }
      if (!item) {
        throw new Error(`找不到目标知识卡：${cleanKnowledgeId}`);
      }

      // 在线会话严禁切换加载 localOnly 卡片，杜绝任何正文/批注外发（抛出带结构化 code 的错误且不修改会话文档上下文）
      if (existingSession.transport !== 'device_speech' && item.localOnly === true) {
        throw new VoiceLocalOnlyBlockedError({
          sessionId: cleanSessionId,
          knowledgeId: item.id,
          knowledgeTitle: item.title,
        });
      }

      const isOnlineTransport = existingSession.transport !== 'device_speech';
      const allowUserNote = voicePrefs.allowUserNoteInVoiceTools === true;
      const sessionSettings = activeSessionSettings.get(cleanSessionId);
      const instructionItems = prepareLoadedKnowledgeForInstruction(
        [item],
        isOnlineTransport,
        allowUserNote
      );
      const nextBookTitle = item.bookTitle?.trim() || undefined;
      const nextChapterTitle = item.chapterTitle?.trim() || undefined;
      const nextSystemInstruction = buildVoiceSystemInstruction(
        existingSession.voiceMode,
        instructionItems,
        allowUserNote,
        {
          transport: existingSession.transport,
          topicId: sessionSettings?.topicId,
          enableLiveCoachingTips: sessionSettings?.enableLiveCoachingTips,
          ...(nextBookTitle ? { bookTitle: nextBookTitle } : {}),
          ...(nextChapterTitle ? { chapterTitle: nextChapterTitle } : {}),
          ...(nextBookTitle ? { chapterCards: instructionItems } : {}),
        }
      );
      const nowIso = getNowIsoUtc(clock);

      const updatedSession = await deps.repository.runInTransaction(
        async (tx) => {
          const latest = await tx.voiceRepo.getSession(cleanSessionId);
          if (!latest) {
            throw new Error(`语音会话已不存在：${cleanSessionId}`);
          }
          // 若切换前会话曾加载过 localOnly 卡片，将其 ID 保留至 citedKnowledgeIds，防止切篇后绕过在线复盘隐私锁
          const allCards = await tx.knowledgeRepo.listItems();
          const localOnlyIdSet = new Set(
            allCards.filter((c) => c.localOnly === true).map((c) => c.id)
          );
          const previousLocalOnlyIds = latest.loadedKnowledgeIds.filter((id) =>
            localOnlyIdSet.has(id)
          );
          const preservedCitedIds =
            previousLocalOnlyIds.length > 0
              ? Array.from(
                  new Set([
                    ...latest.citedKnowledgeIds,
                    ...previousLocalOnlyIds,
                  ])
                ).slice(0, 50)
              : latest.citedKnowledgeIds;

          const nextSession = VoiceSessionSchema.parse({
            ...latest,
            loadedKnowledgeIds: [item.id],
            citedKnowledgeIds: preservedCitedIds,
            updatedAt: nowIso,
          });
          await tx.voiceRepo.upsertSession(nextSession);
          return nextSession;
        }
      );

      // 同步更新该会话的书籍检索范围：切到另一本书时更新 scopedBookId；切到无书卡片则解除 book_only / section_only
      const nextBookId = item.bookId?.trim() || null;
      const nextChapterId = item.chapterId?.trim() || null;
      const prevBookScope = activeSessionBookScopes.get(cleanSessionId);
      const nextSwitchedScope: VoiceSessionBookScopeState = nextBookId
        ? {
            bookScope: prevBookScope?.bookScope ?? 'all',
            scopedBookId: nextBookId,
            scopedChapterId: nextChapterId,
            ...(prevBookScope?.bookScope === 'section_only' ||
            prevBookScope?.scopedCardId !== undefined
              ? { scopedCardId: item.id }
              : {}),
          }
        : {
            bookScope: 'all',
            scopedBookId: null,
            scopedChapterId: null,
          };
      activeSessionBookScopes.set(cleanSessionId, nextSwitchedScope);
      rememberBoundedMapEntry(
        sessionReviewBookScopes,
        cleanSessionId,
        nextSwitchedScope
      );
      // 换篇时彻底清空旧选段缓存，绝不沿用上一张卡片的 boundPassage，防止撤权重建时复活旧选段
      sessionBoundPassages.delete(cleanSessionId);
      const prevCtxForSwitch =
        activeSessionContexts.get(cleanSessionId) ??
        sessionReviewContexts.get(cleanSessionId) ??
        null;
      const nextSwitchedCtx: VoiceSessionContextSnapshot = {
        scenarioRole: prevCtxForSwitch?.scenarioRole ?? null,
        scenarioPrompt: prevCtxForSwitch?.scenarioPrompt ?? null,
        practiceScenario: null,
        bookScope: nextSwitchedScope.bookScope,
        scopedBookId: nextSwitchedScope.scopedBookId ?? null,
        scopedChapterId: nextSwitchedScope.scopedChapterId ?? null,
        scopedCardId: nextSwitchedScope.scopedCardId ?? null,
        boundPassage: null,
        bookTitle: nextBookTitle ?? null,
        chapterTitle: nextChapterTitle ?? null,
        chapterCardIds: [item.id],
      };
      activeSessionContexts.set(cleanSessionId, nextSwitchedCtx);
      rememberBoundedMapEntry(
        sessionReviewContexts,
        cleanSessionId,
        nextSwitchedCtx
      );

      const activeProvider = activeProviders.get(cleanSessionId);
      if (activeProvider instanceof DeviceSpeechVoiceProvider) {
        activeProvider.setBoundPassage(null);
        activeProvider.setBookScopeConfig(nextSwitchedScope);
        const scopedKnowledgeItems =
          await loadKnowledgeBaseForSession(cleanSessionId);
        activeProvider.setKnowledgeBase(scopedKnowledgeItems);
        activeProvider.setKnowledgeBaseLoader(() =>
          loadKnowledgeBaseForSession(cleanSessionId)
        );
        activeProvider.setLoadedKnowledge([item]);
        activeProvider.setBookContext(
          nextBookTitle
            ? {
                bookTitle: nextBookTitle,
                chapterTitle: nextChapterTitle ?? null,
                practiceScenario: null,
                openingPrompt: null,
              }
            : null
        );
      }

      const targetHandle = explicitHandle ?? activeHandles.get(cleanSessionId);
      if (targetHandle && typeof targetHandle.updateContext === 'function') {
        try {
          await targetHandle.updateContext(nextSystemInstruction);
          setActiveSystemInstruction(cleanSessionId, nextSystemInstruction);
          return {
            session: updatedSession,
            knowledgeItem: item,
            systemInstruction: nextSystemInstruction,
            contextUpdated: true,
            needsReconnect: false,
          };
        } catch (err) {
          return {
            session: updatedSession,
            knowledgeItem: item,
            systemInstruction: nextSystemInstruction,
            contextUpdated: false,
            needsReconnect: true,
            reason: extractErrorMessage(err),
          };
        }
      }
      if (activeProvider instanceof DeviceSpeechVoiceProvider) {
        setActiveSystemInstruction(cleanSessionId, nextSystemInstruction);
      }

      return {
        session: updatedSession,
        knowledgeItem: item,
        systemInstruction: nextSystemInstruction,
        contextUpdated: false,
        needsReconnect: true,
        reason: '当前语音通道不支持热更新上下文，请重新连线以加载新文档。',
      };
    },

    async switchVoiceMode(
      input: SwitchVoiceModeInput
    ): Promise<SwitchVoiceModeResult> {
      const cleanSessionId = input.sessionId.trim();
      const [existingSession, voicePrefs] = await Promise.all([
        deps.repository.voiceRepo.getSession(cleanSessionId),
        deps.endpointConfigStore.getVoicePreferences(),
      ]);

      if (!existingSession) {
        throw new Error(`找不到指定语音会话：${cleanSessionId}`);
      }
      if (existingSession.status !== 'active') {
        throw new Error(`语音会话已结束，无法切换模式：${cleanSessionId}`);
      }

      const isOnlineTransport = existingSession.transport !== 'device_speech';
      const allowUserNote = voicePrefs.allowUserNoteInVoiceTools === true;
      const requestedIds = Array.from(
        new Set(
          (input.loadedKnowledgeIds ?? [])
            .map((id) => id.trim())
            .filter((id) => id.length > 0)
        )
      );

      let effectiveLoadedKnowledge: KnowledgeItem[] = [];
      if (input.nextMode === 'doc_quiz') {
        const candidateIds =
          requestedIds.length > 0
            ? requestedIds
            : existingSession.loadedKnowledgeIds;
        const resolvedItems: KnowledgeItem[] = [];
        for (const id of candidateIds) {
          const item = await deps.repository.knowledgeRepo.getItem(id);
          if (item) resolvedItems.push(item);
        }
        if (
          isOnlineTransport &&
          requestedIds.length > 0 &&
          resolvedItems.length > 0 &&
          resolvedItems.every((item) => item.localOnly === true)
        ) {
          throw new VoiceLocalOnlyBlockedError({
            sessionId: cleanSessionId,
            knowledgeId: resolvedItems[0]!.id,
            knowledgeTitle: resolvedItems[0]!.title,
          });
        }
        const safeItems = isOnlineTransport
          ? resolvedItems.filter((item) => item.localOnly !== true)
          : resolvedItems;
        effectiveLoadedKnowledge = safeItems.slice(0, 1);
      } else if (input.nextMode === 'kb_rag') {
        const resolvedItems: KnowledgeItem[] = [];
        for (const id of requestedIds) {
          const item = await deps.repository.knowledgeRepo.getItem(id);
          if (item) resolvedItems.push(item);
        }
        effectiveLoadedKnowledge = isOnlineTransport
          ? resolvedItems.filter((item) => item.localOnly !== true)
          : resolvedItems;
      } else {
        // free_talk 严禁携带旧文档抽查卡片
        effectiveLoadedKnowledge = [];
      }

      const prevSettings = activeSessionSettings.get(cleanSessionId) ?? {
        topicId: 'free_chat' as VoiceConversationTopicId,
        enableLiveCoachingTips: true,
      };
      const resolvedTopicId = input.topicId ?? prevSettings.topicId;
      const resolvedLiveCoaching =
        input.enableLiveCoachingTips ?? prevSettings.enableLiveCoachingTips;
      activeSessionSettings.set(cleanSessionId, {
        topicId: resolvedTopicId,
        enableLiveCoachingTips: resolvedLiveCoaching,
      });

      const instructionKnowledge = prepareLoadedKnowledgeForInstruction(
        effectiveLoadedKnowledge,
        isOnlineTransport,
        allowUserNote
      );
      const nextSystemInstruction = buildVoiceSystemInstruction(
        input.nextMode,
        instructionKnowledge,
        allowUserNote,
        {
          transport: existingSession.transport,
          topicId: resolvedTopicId,
          enableLiveCoachingTips: resolvedLiveCoaching,
        }
      );
      const nowIso = getNowIsoUtc(clock);

      const updatedSession = await deps.repository.runInTransaction(
        async (tx) => {
          const latest = await tx.voiceRepo.getSession(cleanSessionId);
          if (!latest) {
            throw new Error(`语音会话已不存在：${cleanSessionId}`);
          }
          // 若切换前会话曾加载过 localOnly 卡片，将其 ID 保留至 citedKnowledgeIds，防止切模式绕过在线复盘隐私锁
          const allCards = await tx.knowledgeRepo.listItems();
          const localOnlyIdSet = new Set(
            allCards.filter((c) => c.localOnly === true).map((c) => c.id)
          );
          const previousLocalOnlyIds = latest.loadedKnowledgeIds.filter((id) =>
            localOnlyIdSet.has(id)
          );
          const preservedCitedIds =
            previousLocalOnlyIds.length > 0
              ? Array.from(
                  new Set([
                    ...latest.citedKnowledgeIds,
                    ...previousLocalOnlyIds,
                  ])
                ).slice(0, 50)
              : latest.citedKnowledgeIds;

          const nextSession = VoiceSessionSchema.parse({
            ...latest,
            voiceMode: input.nextMode,
            loadedKnowledgeIds: effectiveLoadedKnowledge.map((k) => k.id),
            citedKnowledgeIds: preservedCitedIds,
            updatedAt: nowIso,
          });
          await tx.voiceRepo.upsertSession(nextSession);
          return nextSession;
        }
      );

      const activeProvider = activeProviders.get(cleanSessionId);
      if (activeProvider instanceof DeviceSpeechVoiceProvider) {
        const scopedKnowledgeItems =
          await loadKnowledgeBaseForSession(cleanSessionId);
        activeProvider.setKnowledgeBase(scopedKnowledgeItems);
        activeProvider.setKnowledgeBaseLoader(() =>
          loadKnowledgeBaseForSession(cleanSessionId)
        );
        activeProvider.setLoadedKnowledge(effectiveLoadedKnowledge);
        const leadDoc =
          input.nextMode === 'doc_quiz' ? effectiveLoadedKnowledge[0] : null;
        const leadBookTitle = leadDoc?.bookTitle?.trim() || '';
        activeProvider.setBookContext(
          leadBookTitle
            ? {
                bookTitle: leadBookTitle,
                chapterTitle: leadDoc?.chapterTitle?.trim() || null,
                practiceScenario: null,
                openingPrompt: null,
              }
            : null
        );
      }

      const targetHandle = input.handle ?? activeHandles.get(cleanSessionId);
      if (targetHandle && typeof targetHandle.updateContext === 'function') {
        try {
          await targetHandle.updateContext(nextSystemInstruction);
          setActiveSystemInstruction(cleanSessionId, nextSystemInstruction);
          return {
            session: updatedSession,
            voiceMode: input.nextMode,
            loadedKnowledge: effectiveLoadedKnowledge,
            systemInstruction: nextSystemInstruction,
            contextUpdated: true,
            needsReconnect: false,
          };
        } catch (err) {
          return {
            session: updatedSession,
            voiceMode: input.nextMode,
            loadedKnowledge: effectiveLoadedKnowledge,
            systemInstruction: nextSystemInstruction,
            contextUpdated: false,
            needsReconnect: true,
            reason: extractErrorMessage(err),
          };
        }
      }
      if (activeProvider instanceof DeviceSpeechVoiceProvider) {
        setActiveSystemInstruction(cleanSessionId, nextSystemInstruction);
      }

      return {
        session: updatedSession,
        voiceMode: input.nextMode,
        loadedKnowledge: effectiveLoadedKnowledge,
        systemInstruction: nextSystemInstruction,
        contextUpdated: false,
        needsReconnect: true,
        reason: '当前实时语音通道不支持热切换模式，需要重新连线以加载新模式上下文。',
      };
    },

    async updateVoiceSessionSettings(
      sessionId: string,
      settings: UpdateVoiceSessionSettingsInput
    ): Promise<UpdateVoiceSessionSettingsResult> {
      const cleanSessionId = sessionId.trim();
      const [existingSession, voicePrefs] = await Promise.all([
        deps.repository.voiceRepo.getSession(cleanSessionId),
        deps.endpointConfigStore.getVoicePreferences(),
      ]);

      if (!existingSession) {
        throw new Error(`找不到指定语音会话：${cleanSessionId}`);
      }
      if (existingSession.status !== 'active') {
        throw new Error(`语音会话已结束，无法同步对练设置：${cleanSessionId}`);
      }

      const prevSettings = activeSessionSettings.get(cleanSessionId) ?? {
        topicId: 'free_chat' as VoiceConversationTopicId,
        enableLiveCoachingTips: true,
      };
      const nextTopicId = settings.topicId ?? prevSettings.topicId;
      const nextEnableLiveCoachingTips =
        settings.enableLiveCoachingTips ?? prevSettings.enableLiveCoachingTips;
      activeSessionSettings.set(cleanSessionId, {
        topicId: nextTopicId,
        enableLiveCoachingTips: nextEnableLiveCoachingTips,
      });

      const isOnlineTransport = existingSession.transport !== 'device_speech';
      const allowUserNote = voicePrefs.allowUserNoteInVoiceTools === true;
      const loadedItems: KnowledgeItem[] = [];
      for (const id of existingSession.loadedKnowledgeIds) {
        const item = await deps.repository.knowledgeRepo.getItem(id);
        if (item) loadedItems.push(item);
      }
      const effectiveLoadedKnowledge = isOnlineTransport
        ? loadedItems.filter((item) => item.localOnly !== true)
        : loadedItems;

      const instructionKnowledge = prepareLoadedKnowledgeForInstruction(
        effectiveLoadedKnowledge,
        isOnlineTransport,
        allowUserNote
      );

      // 完整复用会话启动上下文（角色、情景设定、书籍/章节范围、绑定选段、书名/章名），切换「边聊边指正」或主题时绝不丢失！
      const preservedCtx =
        activeSessionContexts.get(cleanSessionId) ??
        sessionReviewContexts.get(cleanSessionId) ??
        null;
      const currentScope =
        activeSessionBookScopes.get(cleanSessionId) ??
        sessionReviewBookScopes.get(cleanSessionId) ??
        null;
      const preservedBookScope: VoiceBookScope =
        currentScope?.bookScope ?? preservedCtx?.bookScope ?? 'all';
      const preservedScopedCardId =
        currentScope?.scopedCardId ?? preservedCtx?.scopedCardId ?? null;
      const rawPreservedPassage =
        sessionBoundPassages.get(cleanSessionId) ??
        preservedCtx?.boundPassage ??
        null;
      const safePreservedPassage =
        rawPreservedPassage &&
        (!isOnlineTransport || rawPreservedPassage.localOnly !== true)
          ? rawPreservedPassage
          : null;
      const preservedBookTitle =
        preservedCtx?.bookTitle?.trim() ||
        safePreservedPassage?.bookTitle?.trim() ||
        effectiveLoadedKnowledge[0]?.bookTitle?.trim() ||
        undefined;
      const preservedChapterTitle =
        preservedCtx?.chapterTitle?.trim() ||
        safePreservedPassage?.chapterTitle?.trim() ||
        effectiveLoadedKnowledge[0]?.chapterTitle?.trim() ||
        undefined;
      const preservedPracticeScenario =
        preservedCtx?.practiceScenario?.trim() || undefined;
      const preservedScenarioRole =
        preservedCtx?.scenarioRole?.trim() || undefined;
      const preservedScenarioPrompt =
        preservedCtx?.scenarioPrompt?.trim() || undefined;

      let instructionChapterCards: KnowledgeItem[] | undefined;
      if (preservedCtx && preservedCtx.chapterCardIds.length > 0) {
        const chapterItems: KnowledgeItem[] = [];
        for (const cid of preservedCtx.chapterCardIds) {
          const card = await deps.repository.knowledgeRepo.getItem(cid);
          if (card && (!isOnlineTransport || card.localOnly !== true)) {
            chapterItems.push(card);
          }
        }
        if (chapterItems.length > 0) {
          instructionChapterCards = prepareLoadedKnowledgeForInstruction(
            chapterItems,
            isOnlineTransport,
            allowUserNote
          );
        }
      }

      let settingsBookOutline = '';
      const settingsScopedBookId =
        activeSessionBookScopes.get(cleanSessionId)?.scopedBookId?.trim() || null;
      if (preservedBookScope === 'book_only' && settingsScopedBookId) {
        const allCardsForOutline = await deps.repository.knowledgeRepo.listItems();
        const sameBookCards = allCardsForOutline.filter(
          (c) =>
            c.bookId?.trim() === settingsScopedBookId ||
            c.sourceGroupId?.trim() === settingsScopedBookId
        );
        settingsBookOutline = buildPermittedBookOutline(
          sameBookCards,
          isOnlineTransport
        );
      }

      const newInstruction = buildVoiceSystemInstruction(
        existingSession.voiceMode,
        instructionKnowledge,
        allowUserNote,
        {
          transport: existingSession.transport,
          topicId: nextTopicId,
          enableLiveCoachingTips: nextEnableLiveCoachingTips,
          bookScope: preservedBookScope,
          ...(settingsBookOutline ? { bookOutline: settingsBookOutline } : {}),
          ...(preservedScopedCardId
            ? { scopedCardId: preservedScopedCardId }
            : {}),
          ...(preservedBookTitle ? { bookTitle: preservedBookTitle } : {}),
          ...(preservedChapterTitle
            ? { chapterTitle: preservedChapterTitle }
            : {}),
          ...(preservedPracticeScenario
            ? { practiceScenario: preservedPracticeScenario }
            : {}),
          ...(instructionChapterCards
            ? { chapterCards: instructionChapterCards }
            : {}),
          ...(safePreservedPassage
            ? { boundPassage: safePreservedPassage }
            : {}),
          ...(preservedScenarioRole
            ? { scenarioRole: preservedScenarioRole }
            : {}),
          ...(preservedScenarioPrompt
            ? { scenarioPrompt: preservedScenarioPrompt }
            : {}),
        }
      );

      const activeProvider = activeProviders.get(cleanSessionId);
      if (activeProvider instanceof DeviceSpeechVoiceProvider) {
        if (currentScope) {
          activeProvider.setBookScopeConfig(currentScope);
        }
        activeProvider.setBoundPassage(safePreservedPassage);
        if (preservedScenarioRole || preservedScenarioPrompt) {
          activeProvider.setScenarioContext({
            scenarioRole: preservedScenarioRole ?? null,
            scenarioPrompt: preservedScenarioPrompt ?? null,
          });
        }
        if (preservedBookTitle) {
          activeProvider.setBookContext({
            bookTitle: preservedBookTitle,
            chapterTitle: preservedChapterTitle ?? null,
            practiceScenario:
              preservedScenarioPrompt ?? preservedPracticeScenario ?? null,
            openingPrompt: null,
          });
        }
      }

      const targetHandle = settings.handle ?? activeHandles.get(cleanSessionId);
      if (targetHandle && typeof targetHandle.updateContext === 'function') {
        try {
          await targetHandle.updateContext(newInstruction);
          setActiveSystemInstruction(cleanSessionId, newInstruction);
          return {
            session: existingSession,
            topicId: nextTopicId,
            enableLiveCoachingTips: nextEnableLiveCoachingTips,
            systemInstruction: newInstruction,
            contextUpdated: true,
            needsReconnect: false,
          };
        } catch (err) {
          return {
            session: existingSession,
            topicId: nextTopicId,
            enableLiveCoachingTips: nextEnableLiveCoachingTips,
            systemInstruction: newInstruction,
            contextUpdated: false,
            needsReconnect: true,
            reason: extractErrorMessage(err),
          };
        }
      }
      if (activeProvider instanceof DeviceSpeechVoiceProvider) {
        setActiveSystemInstruction(cleanSessionId, newInstruction);
      }

      return {
        session: existingSession,
        topicId: nextTopicId,
        enableLiveCoachingTips: nextEnableLiveCoachingTips,
        systemInstruction: newInstruction,
        contextUpdated: false,
        needsReconnect: true,
        reason: '当前语音通道不支持热更新主题/指正设置，请重新连线生效。',
      };
    },

    clearSessionBoundPassage,
    setSessionBookScope,
    updateSessionBookScope,
    getSessionBookScope,
    getActiveSystemInstruction: getSessionActiveSystemInstruction,
    resolveTurnGrounding,
    prepareTurnGrounding: resolveTurnGrounding,
    handleVoiceToolCall,
    executeVoiceToolCall: handleVoiceToolCall,

    async getOnlineReviewPreview(
      sessionId: string,
      endpointId?: string
    ): Promise<OnlineReviewPreview> {
      const [session, allKnowledgeItems] = await Promise.all([
        deps.repository.voiceRepo.getSession(sessionId),
        deps.repository.knowledgeRepo.listItems(),
      ]);
      if (!session) {
        throw new Error(`找不到指定语音会话：${sessionId}`);
      }

      const isOfflineSession =
        session.transport === 'device_speech' || session.endpointId === null;
      const isDemo = session.isDemo === true;
      const realTranscript = session.transcript.filter(
        (entry) => entry.role !== 'user' || isRealUserUtterance(entry)
      );
      const userTurnCount = realTranscript.filter(
        (entry) => entry.role === 'user'
      ).length;

      let candidateEndpoint: EndpointConfig | null = null;
      if (deps.requireConnectedAI) {
        candidateEndpoint = await deps.endpointConfigStore.getActiveEndpoint();
        if (endpointId?.trim() && endpointId.trim() !== candidateEndpoint?.id) {
          candidateEndpoint = null;
        }
      } else if (endpointId?.trim()) {
        candidateEndpoint = await deps.endpointConfigStore.getEndpoint(
          endpointId.trim()
        );
      } else if (session.endpointId && !deps.requireConnectedAI) {
        candidateEndpoint = await deps.endpointConfigStore.getEndpoint(
          session.endpointId
        );
      } else {
        candidateEndpoint = await deps.endpointConfigStore.getActiveEndpoint();
      }
      if (candidateEndpoint?.providerId === OPENAI_REALTIME_PROVIDER_ID) candidateEndpoint = null;

      const basePreviewLocalOnly = detectLocalOnlyKnowledgeExposure(
        {
          loadedKnowledgeIds: session.loadedKnowledgeIds,
          citedKnowledgeIds: session.citedKnowledgeIds,
          transcript: session.transcript,
        },
        allKnowledgeItems
      );
      const previewBoundPassage = sessionBoundPassages.get(session.id) ?? null;
      const localOnlyExposure =
        previewBoundPassage?.localOnly === true
          ? {
              blockedByLocalOnly: true,
              matchedKnowledgeIds: basePreviewLocalOnly.matchedKnowledgeIds,
              blockReason:
                basePreviewLocalOnly.blockReason ??
                LOCAL_ONLY_ONLINE_REVIEW_BLOCK_REASON,
            }
          : basePreviewLocalOnly;

      const previewSessionScope =
        activeSessionBookScopes.get(session.id) ??
        sessionReviewBookScopes.get(session.id) ??
        null;
      const previewScopedKnowledgeItems =
        previewSessionScope && previewSessionScope.bookScope !== 'all'
          ? filterItemsByBookScopeFailClosed(
              allKnowledgeItems,
              previewSessionScope
            ).items
          : deps.requireConnectedAI && !previewSessionScope
            ? previouslyUsedKnowledge(session, allKnowledgeItems)
            : allKnowledgeItems;

      let canSendOnline = false;
      let blockReason: string | undefined;

      if (localOnlyExposure.blockedByLocalOnly) {
        canSendOnline = false;
        blockReason =
          localOnlyExposure.blockReason ?? LOCAL_ONLY_ONLINE_REVIEW_BLOCK_REASON;
      } else if (isDemo) {
        blockReason = '演示体验会话不允许发起在线 AI 复盘。';
      } else if (userTurnCount === 0) {
        blockReason = '当前会话暂无有效用户发言，无需发起在线复盘。';
      } else if (!candidateEndpoint) {
        blockReason = '尚未配置可用的在线文字端点，无法发起在线 AI 复盘。';
      } else {
        const hasKey = candidateEndpoint.requiresApiKey
          ? await deps.secretStore.hasApiKey(candidateEndpoint.id)
          : true;
        if (!hasKey) {
          blockReason = `端点「${candidateEndpoint.name}」尚未配置 API Key，请前往设置页填写后再确认发送。`;
        } else {
          canSendOnline = true;
        }
      }

      const payload = buildRedactedOnlineVoiceReviewPayload(
        {
          transcript: realTranscript,
          citedKnowledgeIds: session.citedKnowledgeIds,
          loadedKnowledgeIds: session.loadedKnowledgeIds,
        },
        previewScopedKnowledgeItems,
        candidateEndpoint
      );

      return {
        sessionId: session.id,
        transport: session.transport,
        isOfflineSession,
        isDemo,
        blockedByLocalOnly: localOnlyExposure.blockedByLocalOnly,
        targetEndpoint: candidateEndpoint
          ? {
              id: candidateEndpoint.id,
              name: candidateEndpoint.name,
              providerId: candidateEndpoint.providerId,
              baseUrl: candidateEndpoint.baseUrl,
              model: resolveEffectiveTextModelForEndpoint(candidateEndpoint),
            }
          : null,
        canSendOnline,
        blockReason,
        sanitizedPreview: payload.redactedPreviewText,
        redactedPreviewText: payload.redactedPreviewText,
        redactedTranscript: payload.redactedTranscript,
        attachedKnowledgeItems: payload.attachedKnowledgeItems,
        redactionCount: payload.redactionCount,
        userTurnCount,
        totalTurnCount: realTranscript.length,
      };
    },

    async finishVoiceSession(
      input: FinishVoiceSessionInput
    ): Promise<FinishVoiceSessionResult> {
      return executeReviewAndFinish(input, { checkSessionEpochGuard: true });
    },

    async reviewVoiceSession(
      input: ReviewVoiceSessionInput
    ): Promise<FinishVoiceSessionResult> {
      return executeReviewAndFinish(input, { checkSessionEpochGuard: false });
    },

    markVoiceSessionInterrupted,

    async getSpeakingTrend(
      todayDate?: LocalDateString
    ): Promise<SpeakingTrendSummary> {
      const today = todayDate ?? getTodayLocalDate(clock);
      const sessions = await deps.repository.voiceRepo.listSessions({summary: true});
      // 演示会话与 0 有效用户发言的空会话严禁混入真实口语表达趋势统计
      const realSessions = sessions.filter((s) => hasRealUserSpeech(s));
      return aggregateSpeakingTrend(realSessions, today);
    },
  };
}
