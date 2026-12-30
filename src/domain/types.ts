/**
 * 晴语（LumiTalk）v2.2 领域核心类型定义
 * 纯 TypeScript，严禁引入 React / React Native / SQLite / 网络实现。
 */

// ---------------------------------------------------------------------------
// 1. 6 维能力体系与基础枚举
// ---------------------------------------------------------------------------

export const DIMENSIONS = [
  'sunshine',
  'expression',
  'empathy',
  'cognition',
  'charm',
  'care',
] as const;

export type Dimension = (typeof DIMENSIONS)[number];

export interface DimensionMeta {
  readonly key: Dimension;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
}

export const DIMENSION_META: Record<Dimension, DimensionMeta> = {
  sunshine: {
    key: 'sunshine',
    label: '阳光心态',
    shortLabel: '阳光',
    description: '每天阳光乐观、精力与情绪稳定',
  },
  expression: {
    key: 'expression',
    label: '表达逻辑',
    shortLabel: '表达',
    description: '说话能力、条理清晰、表达节奏',
  },
  empathy: {
    key: 'empathy',
    label: '共情情商',
    shortLabel: '共情',
    description: '情商、日常沟通、倾听与边界',
  },
  cognition: {
    key: 'cognition',
    label: '认知洞察',
    shortLabel: '认知',
    description: '提高认知能力、实用心理学',
  },
  charm: {
    key: 'charm',
    label: '魅力互动',
    shortLabel: '魅力',
    description: '自然吸引、具体细节夸赞与松弛感',
  },
  care: {
    key: 'care',
    label: '用心照顾',
    shortLabel: '照顾',
    description: '照顾人的能力、细心与体贴',
  },
};

/** 本地自然日 YYYY-MM-DD */
export type LocalDateString = string;

/** ISO-8601 UTC 时间戳 */
export type IsoUtcString = string;

/** 5 档情绪评分：1 低落 → 5 晴朗 */
export type MoodScore = 1 | 2 | 3 | 4 | 5;

export const CHECKIN_TASK_SLOTS = ['energy', 'action', 'gratitude'] as const;
export type CheckinTaskSlot = (typeof CHECKIN_TASK_SLOTS)[number];

export const CUSTOM_CHECKIN_SCHEDULES = ['daily', 'weekdays', 'once'] as const;
export type CustomCheckinSchedule = (typeof CUSTOM_CHECKIN_SCHEDULES)[number];

export interface CustomCheckinTask {
  id: string;
  title: string;
  dimension: Dimension;
  schedule: CustomCheckinSchedule;
  /** 仅 schedule === 'once' 时使用的目标自然日 YYYY-MM-DD */
  targetDate?: LocalDateString | null;
  createdAt: IsoUtcString;
  updatedAt: IsoUtcString;
}

export interface CustomCheckinCompletionState {
  completed: boolean;
  completedAt?: IsoUtcString | null;
  title?: string | null;
  dimension?: Dimension | null;
}

export const REWARD_SOURCE_TYPES = [
  'checkin',
  'thought',
  'scenario',
  'card',
  'knowledge',
  'quiz',
  'roleplay',
  'voice_session',
  'care_log',
] as const;
export type RewardSourceType = (typeof REWARD_SOURCE_TYPES)[number];

export const CURRICULUM_ITEM_TYPES = ['scenario', 'card'] as const;
export type CurriculumItemType = (typeof CURRICULUM_ITEM_TYPES)[number];

export const CURRICULUM_STATUSES = [
  'not_started',
  'in_progress',
  'completed',
] as const;
export type CurriculumStatus = (typeof CURRICULUM_STATUSES)[number];

export const IMPORTANT_DATE_KINDS = ['once', 'annual'] as const;
export type ImportantDateKind = (typeof IMPORTANT_DATE_KINDS)[number];

export const CARE_NOTE_TYPES = ['detail', 'action', 'review'] as const;
export type CareNoteType = (typeof CARE_NOTE_TYPES)[number];

export const COACH_SESSION_MODES = ['roleplay', 'advisor'] as const;
export type CoachSessionMode = (typeof COACH_SESSION_MODES)[number];

export const COACH_SESSION_STATUSES = [
  'active',
  'pending_review',
  'reviewed',
  'pending_advice',
  'answered',
] as const;
export type CoachSessionStatus = (typeof COACH_SESSION_STATUSES)[number];

export const CHAT_ROLES = ['user', 'assistant'] as const;
export type ChatRole = (typeof CHAT_ROLES)[number];

export const KNOWLEDGE_SOURCES = ['builtin', 'user'] as const;
export type KnowledgeSource = (typeof KNOWLEDGE_SOURCES)[number];

export const MASTERY_LEVELS = ['new', 'learning', 'review', 'mastered'] as const;
export type MasteryLevel = (typeof MASTERY_LEVELS)[number];

export const VOICE_MODES = ['kb_rag', 'doc_quiz', 'free_talk'] as const;
export type VoiceMode = (typeof VOICE_MODES)[number];

export const VOICE_CONVERSATION_TOPIC_IDS = [
  'free_chat',
  'icebreaker',
  'dating_coffee',
  'work_prep',
  'gentle_refusal',
  'comfort_empathy',
] as const;

export type VoiceConversationTopicId =
  (typeof VOICE_CONVERSATION_TOPIC_IDS)[number];

export interface VoiceConversationTopic {
  readonly id: VoiceConversationTopicId;
  readonly title: string;
  readonly shortLabel: string;
  readonly openingPrompt: string;
  readonly coachingFocus: string;
}

export const OPENAI_REALTIME_PROVIDER_ID = 'openai-realtime';
export const OPENAI_REALTIME_MODEL = 'gpt-realtime-2.1-mini';
export const OPENAI_OFFICIAL_BASE_URL = 'https://api.openai.com/v1';
export const OPENAI_OFFICIAL_REALTIME_WS_URL = 'wss://api.openai.com/v1/realtime';
export const OPENAI_REALTIME_TRANSPORT = 'openai_realtime';
export const OPENAI_REALTIME_MODEL_OPTIONS = [
  { id: 'gpt-realtime-2.1-mini', label: 'gpt-realtime-2.1-mini', badge: '推荐', desc: '轻量低延迟，性价比高' },
  { id: 'gpt-realtime-2.1', label: 'gpt-realtime-2.1', badge: '旗舰', desc: '语气细腻，复杂场景更稳' },
  { id: 'gpt-realtime', label: 'gpt-realtime', badge: '通用', desc: 'OpenAI GA 实时语音主线别名' },
  { id: 'gpt-4o-realtime-preview', label: 'gpt-4o-realtime-preview', badge: '兼容', desc: '兼容旧版权限与多数第三方中转站' },
] as const;
export const OPENAI_REALTIME_VOICE_OPTIONS = [
  { id: 'marin', label: 'Marin', tone: '自然温暖', desc: '推荐 · 清晰亲切，适合日常陪练与朗读' },
  { id: 'cedar', label: 'Cedar', tone: '沉稳松弛', desc: '推荐 · 温和低沉，适合深度读书讨论' },
  { id: 'coral', label: 'Coral', tone: '明快友善', desc: '语气活泼自然，适合情景对话' },
  { id: 'sage', label: 'Sage', tone: '冷静理性', desc: '条理清晰克制，适合逻辑复盘' },
  { id: 'alloy', label: 'Alloy', tone: '中性平衡', desc: '标准通透，适合各类沟通话题' },
  { id: 'ash', label: 'Ash', tone: '干练直接', desc: '节奏紧凑清晰，适合职场演练' },
  { id: 'ballad', label: 'Ballad', tone: '柔和抒情', desc: '语调温润舒缓，适合慢读与共情' },
  { id: 'echo', label: 'Echo', tone: '清朗男声', desc: '干净稳重，发音咬字清楚' },
  { id: 'shimmer', label: 'Shimmer', tone: '轻盈明亮', desc: '清脆柔和，轻松不压迫' },
  { id: 'verse', label: 'Verse', tone: '表现力强', desc: '情绪起伏丰富，适合角色扮演' },
] as const;
export type OpenAIRealtimeVoiceOption = (typeof OPENAI_REALTIME_VOICE_OPTIONS)[number];
export type OpenAIRealtimeVoiceId = OpenAIRealtimeVoiceOption['id'];
export const DEFAULT_OPENAI_REALTIME_VOICE_ID: OpenAIRealtimeVoiceId = 'marin';

export function resolveOpenAIRealtimeVoiceId(input: unknown): OpenAIRealtimeVoiceId {
  return OPENAI_REALTIME_VOICE_OPTIONS.find(option => option.id === input)?.id
    ?? DEFAULT_OPENAI_REALTIME_VOICE_ID;
}

export function getOpenAIRealtimeVoiceOption(input: unknown): OpenAIRealtimeVoiceOption {
  return OPENAI_REALTIME_VOICE_OPTIONS.find(option => option.id === input)
    ?? OPENAI_REALTIME_VOICE_OPTIONS[0];
}

export function getOpenAIRealtimeVoiceLabel(input: unknown): string {
  return getOpenAIRealtimeVoiceOption(input).label;
}

export const VOICE_TRANSPORTS = [
  'gemini_live',
  OPENAI_REALTIME_TRANSPORT,
  'turn_audio',
  'device_speech',
] as const;
export type VoiceTransport = (typeof VOICE_TRANSPORTS)[number];

export function isRealtimeVoiceTransport(
  transport?: VoiceTransport | null
): transport is 'gemini_live' | typeof OPENAI_REALTIME_TRANSPORT {
  return transport === 'gemini_live' || transport === OPENAI_REALTIME_TRANSPORT;
}

export const VOICE_AUDIO_MIME_TYPES = [
  'audio/pcm',
  'audio/wav',
  'audio/mp4',
  'audio/m4a',
  'audio/aac',
  'audio/webm',
  'audio/mpeg',
] as const;
export type VoiceAudioMimeType = (typeof VOICE_AUDIO_MIME_TYPES)[number];

export type VoiceChannelPreference = 'auto' | VoiceTransport;

export const GEMINI_LIVE_VOICE_NAMES = [
  'Aoede',
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
] as const;
export type GeminiLiveVoiceName = (typeof GEMINI_LIVE_VOICE_NAMES)[number];

export const VOICE_SESSION_STATUSES = [
  'active',
  'pending_review',
  'reviewed',
] as const;
export type VoiceSessionStatus = (typeof VOICE_SESSION_STATUSES)[number];

export const SCENARIO_OPTION_QUALITIES = ['optimal', 'good', 'risky'] as const;
export type ScenarioOptionQuality = (typeof SCENARIO_OPTION_QUALITIES)[number];

export const QUIZ_QUESTION_TYPES = ['open', 'choice'] as const;
export type QuizQuestionType = (typeof QUIZ_QUESTION_TYPES)[number];

export const ENDPOINT_CAPABILITIES = [
  'text',
  'gemini_live',
  OPENAI_REALTIME_TRANSPORT,
  'turn_audio',
] as const;
export type EndpointCapability = (typeof ENDPOINT_CAPABILITIES)[number];

export const CONTENT_GENERATION_SOURCES = ['ai', 'offline_rule'] as const;
export type ContentGenerationSource =
  (typeof CONTENT_GENERATION_SOURCES)[number];

export const DOCUMENT_IMPORT_SOURCE_MODES = [
  'ai',
  'offline_rule',
  'mixed',
] as const;
export type DocumentImportSourceMode =
  (typeof DOCUMENT_IMPORT_SOURCE_MODES)[number];

// ---------------------------------------------------------------------------
// 2. 结构化值对象
// ---------------------------------------------------------------------------

export interface DailyTaskSlotState {
  completed: boolean;
  completedAt?: IsoUtcString | null;
  actionId?: string | null;
  title?: string | null;
  dimension?: Dimension | null;
}

export interface DailyTasksPayload {
  energy: DailyTaskSlotState;
  action: DailyTaskSlotState;
  gratitude: DailyTaskSlotState;
  shownActionIds: string[];
  customCompletions?: Record<string, CustomCheckinCompletionState>;
}

export interface OnceImportantDate {
  id: string;
  label: string;
  kind: 'once';
  /** YYYY-MM-DD */
  date: LocalDateString;
}

export interface AnnualImportantDate {
  id: string;
  label: string;
  kind: 'annual';
  /** MM-DD */
  monthDay: string;
}

export type ImportantDate = OnceImportantDate | AnnualImportantDate;

export interface ProsodyMetrics {
  /** 语速（字/分） */
  wordsPerMin: number;
  /** 停顿与节奏反馈 */
  pauseNote: string;
  /** 口头禅/填充词计数 */
  fillerCount: number;
  /** 松弛度评分（1-5） */
  relaxationScore: number;
}

export interface VoiceTranscriptToolCallMeta {
  id?: string;
  name: 'search_knowledge_base' | 'update_mastery';
  args?: Record<string, unknown>;
  summary?: string;
  citedKnowledgeIds?: string[];
}

export interface VoiceTranscriptEntry {
  role: ChatRole;
  /** 只有确定由键盘提交的内容才标记。旧记录保持兼容。 */
  inputSource?: 'typed';
  text: string;
  timestamp?: IsoUtcString;
  toolCall?: VoiceTranscriptToolCallMeta;
  /** 对话过程中 AI 实时指出的表达/语气/情商改进提示 */
  coachingTip?: string;
  /** 录制的原声音频 URI（Web 为压缩音频 Data URL 或 Blob URL；原生为 file://...） */
  audioUri?: string;
  /** 录音时长（单位秒，四舍五入至少 1 秒） */
  audioDurationSec?: number;
  /** 录音音频 MIME 类型 */
  audioMimeType?: VoiceAudioMimeType;
}

export interface RoleplayScores {
  /** 1..5 */
  empathy: number;
  /** 1..5 */
  relaxation: number;
  /** 1..5 */
  clarity: number;
  /** 1..5 */
  boundary: number;
}

export interface RoleplayRewrite {
  original: string;
  improved: string;
  reason: string;
}

export interface RoleplayReview {
  scores: RoleplayScores;
  highlights: string[];
  rewrites: RoleplayRewrite[];
  recommendedKnowledgeId?: string | null;
  recommendedReason?: string | null;
  source?: ContentGenerationSource;
  fallbackReason?: string | null;
}

export interface AdvisorReplies {
  steady: string;
  playful: string;
  boundary: string;
}

export interface AdvisorResult {
  citedKnowledgeIds: string[];
  facts: string[];
  inferences: string[];
  replies: AdvisorReplies;
  psychologyNote: string;
  nextSignals: string;
  source?: ContentGenerationSource;
  fallbackReason?: string | null;
}

export interface KnowledgeDraft {
  title: string;
  dimension: Dimension;
  sourceLabel: string;
  summary: string;
  coreMechanism: string;
  commonPitfall: string;
  mantra: string;
  exampleDialogue: string;
  userNote?: string;
}

/** 抽查评语与进阶示范推荐长度上限（供引擎按上限安全截断，满足 QuizEvaluationSchema 严格校验） */
export const QUIZ_EVAL_LIMITS = {
  highlightMax: 300,
  improvedMax: 600,
} as const;

export interface QuizEvaluation {
  passed: boolean;
  matchedPoints: string[];
  /** 亮点点评（引擎按 QUIZ_EVAL_LIMITS.highlightMax=300 安全截断，Schema 严格上限 500 字） */
  highlight: string;
  /** 进阶示范表达（引擎按 QUIZ_EVAL_LIMITS.improvedMax=600 安全截断，Schema 严格上限 600 字） */
  improved: string;
  source?: ContentGenerationSource;
  inconclusive?: boolean;
  fallbackReason?: string | null;
  alreadyAdvancedToday?: boolean;
}

// ---------------------------------------------------------------------------
// 3. 11 张业务表对应实体类型（严格对齐 v2.0 规格第 4.1 节）
// ---------------------------------------------------------------------------

/** 表 1：daily_checkins */
export interface DailyCheckin {
  date: LocalDateString;
  mood: MoodScore | null;
  tasks: DailyTasksPayload;
  goodThings: string[];
  updatedAt: IsoUtcString;
}

/** 表 2：thought_records */
export interface ThoughtRecord {
  id: string;
  date: LocalDateString;
  fact: string;
  feeling: string;
  assumption: string;
  actionableStep: string;
  createdAt: IsoUtcString;
}

/** 表 3：reward_events */
export interface RewardEvent {
  eventKey: string;
  sourceType: RewardSourceType;
  sourceId: string;
  createdAt: IsoUtcString;
}

/** 表 4：xp_ledger */
export interface XpLedgerEntry {
  id: string;
  eventKey: string;
  dimension: Dimension;
  /** 必须 > 0 */
  delta: number;
}

/** 表 5：curriculum_progress */
export interface CurriculumProgress {
  itemId: string;
  itemType: CurriculumItemType;
  status: CurriculumStatus;
  attempts: number;
  activeAttemptId: string | null;
  lastChoicePath: string[];
  bookmarked: boolean;
  updatedAt: IsoUtcString;
}

/** 表 6：care_profiles */
export interface CareProfile {
  id: string;
  nickname: string;
  relationship: string;
  likes: string;
  dislikesTaboos: string;
  careDetails: string;
  recentEvents: string;
  importantDates: ImportantDate[];
  archived: boolean;
  updatedAt: IsoUtcString;
}

/** 表 7：care_notes */
export interface CareNote {
  id: string;
  profileId: string;
  noteType: CareNoteType;
  content: string;
  createdAt: IsoUtcString;
}

/** 表 8：coach_sessions */
export interface CoachSession {
  id: string;
  mode: CoachSessionMode;
  presetId: string | null;
  title: string;
  profileId: string | null;
  isOffline: boolean;
  endpointId: string | null;
  context: Record<string, unknown> | null;
  status: CoachSessionStatus;
  review: RoleplayReview | null;
  createdAt: IsoUtcString;
  updatedAt: IsoUtcString;
}

/** 表 9：coach_messages */
export interface CoachMessage {
  id: string;
  sessionId: string;
  turnId: string;
  seq: number;
  role: ChatRole;
  content: string;
  structured: AdvisorResult | Record<string, unknown> | null;
  createdAt: IsoUtcString;
}

/** 表 10：knowledge_items */
export interface KnowledgeItem {
  id: string;
  title: string;
  dimension: Dimension;
  source: KnowledgeSource;
  sourceLabel: string;
  summary: string;
  coreMechanism: string;
  commonPitfall: string;
  mantra: string;
  exampleDialogue: string;
  userNote: string;
  mastery: MasteryLevel;
  nextReviewAt: LocalDateString | null;
  reviewCount: number;
  bookmarked: boolean;
  createdAt: IsoUtcString;
  updatedAt: IsoUtcString;
  /** 完整未截断原文（v2 新增，默认 ''） */
  rawSourceText?: string;
  /** 同文档/同书分章多卡共享分组 ID（v2 新增，默认 null） */
  sourceGroupId?: string | null;
  /** 章节标题（v2 新增，默认 ''） */
  sectionTitle?: string;
  /** 章节序号（v2 新增，默认 0） */
  sectionIndex?: number;
  /** 规范化原文内容哈希，用于重复导入提醒（v2 新增，默认 null） */
  contentHash?: string | null;
  /** 最近一次推进掌握度的本地自然日 YYYY-MM-DD（v2 新增，默认 null） */
  lastReviewedDate?: LocalDateString | null;
  /** 是否仅限本机使用（v3 新增，默认 false）；为 true 时严禁发送给任何在线模型 */
  localOnly?: boolean;
  /** 所属图书 ID（v4 新增，默认 null），如 'book-nvc' 或 'book-user-xxx' */
  bookId?: string | null;
  /** 所属图书书名（v4 新增，默认 ''），如 '非暴力沟通' */
  bookTitle?: string;
  /** 作者或精读署名（v4 新增，默认 ''） */
  bookAuthor?: string;
  /** 书封主色 hex（v4 新增，默认 ''） */
  bookCoverColor?: string;
  /** 真实章节 ID（v4 新增，默认 null），长章节拆成多张卡时共享同一 chapterId */
  chapterId?: string | null;
  /** 真实 1-based 章节序号（v4 新增，默认 0） */
  chapterIndex?: number;
  /** 真实章节标题（v4 新增，默认 ''），如 '第一章 · 区分观察与评论' */
  chapterTitle?: string;
  /** 生活案例（v4 新增，默认 ''，<= 800 字） */
  lifeCase?: string;
  /** Set only after the model returned validated study notes. Missing on legacy imports. */
  aiRefinedAt?: IsoUtcString;
}

/** 表 11：voice_sessions */
export interface VoiceSession {
  id: string;
  voiceMode: VoiceMode;
  transport: VoiceTransport;
  endpointId: string | null;
  loadedKnowledgeIds: string[];
  citedKnowledgeIds: string[];
  durationSec: number;
  prosody: ProsodyMetrics | null;
  transcript: VoiceTranscriptEntry[];
  review: RoleplayReview | null;
  status: VoiceSessionStatus;
  /** 是否为演示体验会话（演示会话与正式练习分离，严禁发 XP） */
  isDemo?: boolean;
  createdAt: IsoUtcString;
  updatedAt: IsoUtcString;
}

// ---------------------------------------------------------------------------
// 4. 11 表备份快照与统计读模型
// ---------------------------------------------------------------------------

export interface BackupTables {
  daily_checkins: DailyCheckin[];
  thought_records: ThoughtRecord[];
  reward_events: RewardEvent[];
  xp_ledger: XpLedgerEntry[];
  curriculum_progress: CurriculumProgress[];
  care_profiles: CareProfile[];
  care_notes: CareNote[];
  coach_sessions: CoachSession[];
  coach_messages: CoachMessage[];
  knowledge_items: KnowledgeItem[];
  voice_sessions: VoiceSession[];
}

export type BackupSchemaVersion = 1 | 2 | 3 | 4;

export const READER_LINE_HEIGHT_PRESETS = [
  'compact',
  'standard',
  'relaxed',
] as const;
export type ReaderLineHeightPreset =
  (typeof READER_LINE_HEIGHT_PRESETS)[number];

export const READER_FONT_FAMILY_PRESETS = ['sans', 'serif'] as const;
export type ReaderFontFamilyPreset =
  (typeof READER_FONT_FAMILY_PRESETS)[number];

export const VOICE_ORB_STYLES = ['sunset', 'tide', 'sunny'] as const;
export type VoiceOrbStyle = (typeof VOICE_ORB_STYLES)[number];
export const DEFAULT_VOICE_ORB_STYLE: VoiceOrbStyle = 'tide';

/** 配色风格、应用图标和明暗模式独立保存。auto 表示使用风格的配套图标。 */
export const UI_PRESETS = ['iris', 'classic', 'mint', 'sky', 'coral', 'twilight'] as const;
export type UiPreset = (typeof UI_PRESETS)[number];
export type UiIcon = 'auto' | UiPreset;
export const DEFAULT_UI_PRESET: UiPreset = 'iris';

export interface UiAppearance {
  uiPreset: UiPreset;
  uiIcon: UiIcon;
  uiTheme: UiThemeMode;
}

/** 两种明暗模式可配合任意风格使用。 */
export const UI_THEMES = ['dawn', 'obsidian'] as const;
export type UiThemeMode = (typeof UI_THEMES)[number];
export const DEFAULT_UI_THEME: UiThemeMode = 'dawn';

/** 全站空间密度：紧凑（space.100）/ 舒展（space.200，默认） */
export const UI_DENSITIES = ['compact', 'comfortable'] as const;
export type UiDensityMode = (typeof UI_DENSITIES)[number];
export const DEFAULT_UI_DENSITY: UiDensityMode = 'comfortable';

/** v5.0 用户 7 大沟通成长兴趣方向 */
export const USER_INTEREST_IDS = [
  'empathy', // 高情商沟通
  'workplace', // 职场表达
  'intimacy', // 亲密关系
  'social', // 社交破冰
  'negotiation', // 谈判与说服
  'emotion', // 情绪管理
  'confidence', // 自信表达
] as const;
export type UserInterestId = (typeof USER_INTEREST_IDS)[number];

export interface BackupBookReadingProgress {
  bookId: string;
  cardId: string;
  chapterIndex: number;
  chapterTitle: string;
  scrollOffset: number;
  listeningParagraph?: number;
  readingAnchor?: import('./readingAnchor').ReadingAnchor;
  completedCardIds: string[];
  bookmarkedCardIds: string[];
  updatedAt: IsoUtcString;
}

export interface BackupReadingNoteItem {
  highlight?: import('./noteHighlight').NoteHighlightAppearance;
  id: string;
  bookId: string;
  bookTitle: string;
  chapterIndex: number;
  chapterTitle: string;
  /** 删书后保留的笔记仍带书名、章节和摘录，cardId 为空表示已解除关联。 */
  cardId: string;
  passage: string;
  note: string;
  createdAt: IsoUtcString;
}

export interface BackupFavoriteReplyItem {
  id: string;
  text: string;
  source: string;
  savedAt: IsoUtcString;
  topicLabel?: string;
  cardId?: string;
  rawExcerpt?: string;
}

export interface BackupReaderPreferences {
  readerFontSize: number;
  readerNightMode: boolean;
  showGrowthWidgets: boolean;
  readerLineHeight?: ReaderLineHeightPreset;
  readerFontFamily?: ReaderFontFamilyPreset;
  voiceOrbStyle?: VoiceOrbStyle;
  uiPreset?: UiPreset;
  uiIcon?: UiIcon;
  uiTheme?: UiThemeMode;
  uiDensity?: UiDensityMode;
}

export const MAX_COMIC_PAGE_PROGRESS_BOOKS = 80;
export const MAX_COMIC_PAGE_PROGRESS_CHAPTERS_PER_BOOK = 300;

/** 与图片目录解耦，恢复时只按稳定的书号与章节卡号匹配。 */
export interface BackupComicPageProgress {
  bookId: string;
  cardId: string;
  pageIndex: number;
  totalPages: number;
  updatedAt: number;
}

export interface BackupReadingState {
  readingProgressByBook: Record<string, BackupBookReadingProgress>;
  comicPageProgress?: BackupComicPageProgress[];
  webnovelDirectoriesByBookId?: Record<string, import('./webnovelDirectory').WebnovelDirectory>;
  readingNotes: BackupReadingNoteItem[];
  favoriteReplies: BackupFavoriteReplyItem[];
  readerPreferences?: BackupReaderPreferences;
  userInterests?: UserInterestId[];
  bookCoversByBookId?: Record<string, string>;
  /** Local JPEG thumbnails override, but do not replace, the source artwork. */
  personalCoversByBookId?: Record<string, string>;
  /** Custom daily/weekday check-in tasks preserved across backup round-trips. */
  customCheckinTasks?: CustomCheckinTask[];
}

/** 本机导入的漫画页。独立离线下载库不随学习数据迁移。 */
export interface BackupComicAsset {
  bookId: string;
  assetKey: string;
  mimeType: string;
  base64: string;
}

export interface BackupSnapshot {
  exportVersion: 1;
  schemaVersion: BackupSchemaVersion;
  exportedAt: IsoUtcString;
  tables: BackupTables;
  readingState?: BackupReadingState;
  comicAssets?: BackupComicAsset[];
  /** 仅记录已删卡片的 ID，以便保留学习奖励，不保留正文。 */
  archivedKnowledgeIds?: string[];
}

export type DimensionXpTotals = Record<Dimension, number>;
export type RadarScores = Record<Dimension, number>;

export interface UpcomingDateReminder {
  profileId: string;
  nickname: string;
  dateId: string;
  label: string;
  kind: ImportantDateKind;
  targetDate: LocalDateString;
  daysUntil: number;
}

export interface DailyStudyRecommendation {
  item: KnowledgeItem;
  kind: 'new' | 'review';
  reason: string;
}

export interface VoiceTrendSummary {
  totalMinutes: number;
  sessionCount: number;
  avgWordsPerMin: number | null;
  avgRelaxationScore: number | null;
  dailyMinutes: number[];
}

// ---------------------------------------------------------------------------
// 4.5 v3.0 成长图书馆：图书 / 章节 / 书架 / 继续学习读模型
// ---------------------------------------------------------------------------

/** 图书馆 6 大精选专题（与 6 维能力体系一一对应） */
export type BookCategory = Dimension;

export interface LibraryTopicMeta {
  readonly key: BookCategory;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly coverColor: string;
  readonly coverAccent: string;
}

/** 图书目录章节元数据（与精选图书内容包结构兼容） */
export interface BookCatalogChapterMeta {
  readonly id: string;
  readonly index: number;
  readonly title: string;
  readonly summary: string;
  readonly practiceScenario: string;
}

/** 图书目录元数据（与 CuratedBookDefinition 结构兼容） */
export interface BookCatalogMeta {
  readonly id: string;
  readonly title: string;
  readonly author: string;
  readonly subtitle: string;
  readonly dimension: Dimension;
  readonly categoryLabel: string;
  readonly coverColor: string;
  readonly coverAccent: string;
  readonly recommendedOrder: number;
  readonly chapters: readonly BookCatalogChapterMeta[];
}

/** 单章聚合摘要（长章节拆分的多张知识卡合并在同一章下） */
export interface BookChapterSummary {
  chapterId: string;
  chapterIndex: number;
  chapterTitle: string;
  summary: string;
  practiceScenario: string;
  cards: KnowledgeItem[];
  learnedCount: number;
  masteredCount: number;
  totalCount: number;
  progressPercent: number;
}

/** 书架单本图书读模型 */
export interface BookShelfItem {
  id: string;
  title: string;
  author: string;
  subtitle: string;
  dimension: Dimension;
  categoryLabel: string;
  coverColor: string;
  coverAccent: string;
  coverUri?: string | null;
  source: KnowledgeSource;
  localOnly: boolean;
  chapters: BookChapterSummary[];
  totalCards: number;
  learnedCards: number;
  masteredCards: number;
  progressPercent: number;
  continueChapter: BookChapterSummary | null;
  continueCard: KnowledgeItem | null;
  lastUpdatedAt: IsoUtcString;
  recommendedOrder: number;
}

/** 「继续学习」入口状态 */
export interface ContinueLearningState {
  book: BookShelfItem;
  chapter: BookChapterSummary | null;
  card: KnowledgeItem | null;
  progressPercent: number;
  label: string;
}

/** 成长图书馆顶部统计概览 */
export interface LibraryStats {
  totalCards: number;
  dueReviewCount: number;
  bookmarkedCount: number;
  totalBooks: number;
  learnedCards: number;
}

// ---------------------------------------------------------------------------
// 5. 内容包结构与非敏感端点配置类型
// ---------------------------------------------------------------------------

export interface ScenarioOption {
  id: string;
  label: string;
  quality: ScenarioOptionQuality;
  otherPartyFeeling: string;
  psychologyPrinciple: string;
  betterExample: string;
  xpReward: number;
  nextNodeId: string | null;
}

export interface ScenarioNode {
  id: string;
  speaker: string;
  prompt: string;
  options: ScenarioOption[];
}

export interface DynamicScenarioTurn {
  speaker: string;
  prompt: string;
  options: ScenarioOption[];
  source: ContentGenerationSource;
  citedKnowledgeIds: string[];
}

export interface ScenarioPack {
  id: string;
  dimension: Dimension;
  title: string;
  subtitle: string;
  estimatedMinutes: number;
  context: string;
  startNodeId: string;
  baseXp?: number;
  nodes: ScenarioNode[];
}

export interface MicroAction {
  id: string;
  dimension: Dimension;
  title: string;
  tip: string;
}

export interface QuizOption {
  id: string;
  label: string;
  isCorrect: boolean;
  feedback: string;
}

export interface QuizQuestion {
  id: string;
  knowledgeId: string;
  type: QuizQuestionType;
  tag: string;
  reason: string;
  scenario: string;
  question: string;
  sampleAnswer?: string;
  keyPoints?: string[];
  options?: QuizOption[];
}

export interface CoachPreset {
  id: string;
  title: string;
  desc: string;
  dimension: Dimension;
  tag: string;
  offlineAvailable: boolean;
  opening: string;
}

/** 非敏感端点配置（严禁包含 API Key / Token） */
export interface EndpointConfig {
  id: string;
  providerId: string;
  name: string;
  baseUrl: string;
  wsBaseUrl?: string;
  model: string;
  requiresApiKey: boolean;
  isActive: boolean;
  capabilities?: EndpointCapability[];
  updatedAt: IsoUtcString;
}

export type BookNarrationEngine = 'tts_stream' | 'live_realtime';
export type BookNarrationScope = 'chapter' | 'paragraph';

export interface VoicePreferences {
  channel: VoiceChannelPreference;
  /** 独立绑定的语音端点 ID，严禁默认复用非 Gemini 文字端点 */
  voiceEndpointId?: string | null;
  /** 是否允许语音工具 search_knowledge_base 透传用户个人批注（默认 false） */
  allowUserNoteInVoiceTools?: boolean;
  /** Gemini Live 实时语音默认人声（默认 'Aoede'） */
  geminiVoiceName?: GeminiLiveVoiceName;
  /** 可选：从 Google 官方音色目录选用的最新 Gemini Live 预置音色 ID（优先级高于默认 5 个经典音色） */
  geminiLiveVoiceId?: string | null;
  /** OpenAI 实时通话、试听和书页朗读使用的预置音色。 */
  openAIRealtimeVoiceId?: OpenAIRealtimeVoiceId | null;
  /** 情景对话是否按角色切换声线（默认关闭，全程保持选中的声音） */
  autoMatchRoleVoice?: boolean;
  /** 保留实时通话双方的语音片段用于本机回听，关闭后只保存文字。 */
  saveCallAudio?: boolean;
  /** 本地 / 设备 TTS 指定中文语音 ID（null 表示自动优选中文神经语音，默认 null） */
  localTtsVoiceId?: string | null;
  /** 语音朗读语速（0.75~1.6，默认 1.0） */
  ttsRate?: number;
  /** 收到回复后是否自动朗读（默认 true） */
  autoSpeakReplies?: boolean;
  /** 书籍 AI 朗读引擎：tts_stream（流式逐字 TTS，默认）或 live_realtime（Gemini Live 实时流） */
  bookNarrationEngine?: BookNarrationEngine;
  /** 书籍 AI 朗读粒度：chapter（整章连读省额度，默认）或 paragraph（逐段高亮跟随） */
  bookNarrationScope?: BookNarrationScope;
}

export type VoiceRoutingBlockedCode =
  | 'VOICE_ENDPOINT_MISMATCH'
  | 'VOICE_ENDPOINT_UNCONFIGURED';

/** 统一语音通道与端点路由决策结果 */
export interface VoiceRoutingDecision {
  effectiveTransport: VoiceTransport;
  selectedEndpoint: EndpointConfig | null;
  blockedReason: string | null;
  blockedCode: VoiceRoutingBlockedCode | null;
  statusLabel: string;
  detail: string;
  canStartOnline: boolean;
}

// ---------------------------------------------------------------------------
// 6. v3.1 私有在线书源协议 v1（非敏感本地偏好，Token 严格隔离于 SecretStore）
// ---------------------------------------------------------------------------

export const BOOK_SOURCE_AUTH_TYPES = ['none', 'bearer', 'basic'] as const;
export type BookSourceAuthType = (typeof BOOK_SOURCE_AUTH_TYPES)[number];

export const BOOK_SOURCE_PROTOCOLS = [
  'lumitalk_v1',
  'opds_1_2',
  'opds_2_0',
  'github_epub_tree',
  'haodoo_csv',
  'wikisource_zh_category',
  'mangadex_v5',
  'peppercarrot_json',
  'comic_rss',
  'bh3_html',
  'manhuazhijia_html',
  'manhuaku_html',
  'manwa_html',
  'kxmanhua_html',
  'zaimanhua_api',
  'guazimanhua_html',
  'bzmanga_html',
  'kanman_api',
  'rehanman_html',
  'jjmhw_html',
  'hentaiclap_html',
  'woimh_html',
  'goda_html',
  'manhuauo_html',
  'wmh1234_html',
  'wmanhua_html',
  'wordpress_comic',
  'novel_17k_html',
  'deqixs_html',
  'novel_zongheng_html',
  'novel_heiyan_html',
  'novel_quanben_html',
] as const;
export type BookSourceProtocol = (typeof BOOK_SOURCE_PROTOCOLS)[number];

/** 内容源主分类：书籍（已适配）、漫画（已适配条漫+日漫双模阅读）、影视（点播+直播）、短剧（竖屏微短剧） */
export const BOOK_SOURCE_MEDIA_KINDS = ['book', 'comic', 'video', 'drama'] as const;
export type BookSourceMediaKind = (typeof BOOK_SOURCE_MEDIA_KINDS)[number];

export const BOOK_SOURCE_FORMATS = [
  'epub',
  'pdf',
  'docx',
  'txt',
  'md',
  'cbz',
  'comic',
] as const;
export type BookSourceFormat = (typeof BOOK_SOURCE_FORMATS)[number];

export const COMIC_READING_HINTS = ['webtoon', 'manga_rtl', 'comic_ltr'] as const;
export type ComicReadingHint = (typeof COMIC_READING_HINTS)[number];

export const BOOK_SOURCE_PARSE_STATUSES = [
  'ok',
  'warning',
  'drm',
  'failed',
] as const;
export type BookSourceParseStatus = (typeof BOOK_SOURCE_PARSE_STATUSES)[number];

/** 非敏感私有书源配置（严格不含任何 token / password / apiKey / secret 字段） */
export interface BookSourceConfig {
  id: string;
  name: string;
  catalogUrl: string;
  /** 内容主源类型（缺省视为 'book' 书籍，预留 'comic' 漫画与 'video' 影视） */
  mediaKind?: BookSourceMediaKind;
  authType: BookSourceAuthType;
  username?: string;
  enabled: boolean;
  createdAt: IsoUtcString;
  updatedAt: IsoUtcString;
  lastSyncedAt?: IsoUtcString | null;
  lastBookCount?: number | null;
  /** 凭据变更版本号（换站/换号/换鉴权/换密时递增，用于强隔离凭据与目录缓存） */
  credentialRevision?: number;
  /** 凭据作用域标识（origin|authType|username，用于严格绑定 SecretStore 凭据） */
  credentialScopeKey?: string;
}

export interface BookSourceCategory {
  id: string;
  label: string;
  dimension: Dimension;
  /** 聚合书源中该子分类专属的远程下一页地址（可选） */
  nextPageUrl?: string;
}

export interface BookSourceBookItem {
  id: string;
  code: string;
  title: string;
  author: string;
  year?: number | null;
  categoryId: string;
  dimension: Dimension;
  format: BookSourceFormat;
  path: string;
  sizeBytes: number;
  chapterCount?: number;
  sha256?: string;
  parseStatus?: BookSourceParseStatus;
  description?: string;
  coverColor?: string;
  /** v5.0 真实书封相对安全路径（如 `001.jpg` / `001.png`） */
  coverPath?: string;
  /** v5.0 真实书封 SHA-256（64 位十六进制，用于版本化缓存防陈旧） */
  coverSha256?: string;
  /** v5.8 OPDS 第三方书源直连下载地址（严格校验 http/https 且无凭证） */
  downloadUrl?: string;
  /** 发行方单独提供的试读文件。原书下载地址保持独立。 */
  preview?: { url: string; format: BookSourceFormat; sizeBytes: number };
  /** v5.8 OPDS 第三方书源封面直连地址（严格校验 http/https 且无凭证） */
  coverUrl?: string;
  /** v6.0 漫画默认阅读方向建议（国漫/韩漫条漫 webtoon、日漫右向左 manga_rtl、美漫/欧美左向右 comic_ltr） */
  comicReadingHint?: ComicReadingHint;
  /** 发布方声明或已验证的漫画内容语言标签。 */
  comicLanguageTag?: string;
}

export interface BookSourceCoverEntry {
  path: string;
  sha256?: string;
  sizeBytes?: number;
}

export interface BookSourceCoversIndex {
  schemaVersion: 1;
  updatedAt: string;
  basePath: string;
  /** key 为书号 code（如 `"001"`） */
  covers: Record<string, BookSourceCoverEntry>;
}

export interface BookSourceCatalog {
  schemaVersion: 1;
  /** 协议类型（缺省视为 lumitalk_v1 晴语自有目录协议） */
  protocol?: BookSourceProtocol;
  sourceName: string;
  updatedAt: string;
  basePath: string;
  /** v5.0 封面基准目录（如 `./covers/`） */
  coversBasePath?: string;
  /** v5.0 独立封面索引相对路径（如 `./covers.json`） */
  coversIndexPath?: string;
  /** v5.9 OPDS 分页下一页链接（严格校验 http/https 且无凭证） */
  nextPageUrl?: string;
  /** v5.9 OPDS 远程搜索 URL 模板（含 `{searchTerms}` 占位符，严格校验 http/https） */
  searchUrlTemplate?: string;
  /** v5.9 书源声明的总书目数（如 opensearch:totalResults / OPDS 2.0 numberOfItems） */
  totalResults?: number;
  categories: BookSourceCategory[];
  books: BookSourceBookItem[];
}

export interface CachedBookSourceCatalog {
  sourceId: string;
  catalog: BookSourceCatalog;
  /** v5.0 可选缓存的独立封面索引 */
  coversIndex?: BookSourceCoversIndex | null;
  fetchedAt: IsoUtcString;
  /** 目录缓存作用域指纹（含归一化 catalogUrl + authType + username + credentialRevision） */
  scopeFingerprint?: string;
}

export interface BookSourceTestResult {
  ok: boolean;
  sourceId?: string;
  sourceName?: string;
  bookCount?: number;
  categoryCount?: number;
  latencyMs: number;
  message: string;
}
