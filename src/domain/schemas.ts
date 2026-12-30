/**
 * 晴语（LumiTalk）v2.0 Zod 强校验 Schemas
 * 所有外部输入（AI 输出、语音工具参数、备份导入、内容包）均需通过严格 .strict() 校验。
 * 纯 TypeScript + Zod，零 React / SQLite / 网络依赖。
 */

import { z } from 'zod';
import { HIGHLIGHT_COLOR_KEYS, HIGHLIGHT_STYLE_KEYS, isNoteCfi } from './noteHighlight';
import { COMIC_LANGUAGE_TAG_PATTERN } from './comicSourceMetadata';
import { openAIRealtimeEndpointIssue } from './serviceAddress';
import {
  BOOK_SOURCE_AUTH_TYPES,
  BOOK_SOURCE_FORMATS,
  BOOK_SOURCE_MEDIA_KINDS,
  BOOK_SOURCE_PARSE_STATUSES,
  BOOK_SOURCE_PROTOCOLS,
  COMIC_READING_HINTS,
  MAX_COMIC_PAGE_PROGRESS_BOOKS,
  MAX_COMIC_PAGE_PROGRESS_CHAPTERS_PER_BOOK,
  CARE_NOTE_TYPES,
  CHAT_ROLES,
  COACH_SESSION_MODES,
  COACH_SESSION_STATUSES,
  CONTENT_GENERATION_SOURCES,
  CURRICULUM_ITEM_TYPES,
  CURRICULUM_STATUSES,
  CUSTOM_CHECKIN_SCHEDULES,
  DEFAULT_UI_DENSITY,
  DEFAULT_UI_PRESET,
  DEFAULT_UI_THEME,
  DEFAULT_VOICE_ORB_STYLE,
  DIMENSIONS,
  DOCUMENT_IMPORT_SOURCE_MODES,
  ENDPOINT_CAPABILITIES,
  GEMINI_LIVE_VOICE_NAMES,
  KNOWLEDGE_SOURCES,
  MASTERY_LEVELS,
  OPENAI_REALTIME_PROVIDER_ID,
  OPENAI_REALTIME_TRANSPORT,
  OPENAI_REALTIME_VOICE_OPTIONS,
  QUIZ_EVAL_LIMITS,
  QUIZ_QUESTION_TYPES,
  READER_FONT_FAMILY_PRESETS,
  READER_LINE_HEIGHT_PRESETS,
  REWARD_SOURCE_TYPES,
  SCENARIO_OPTION_QUALITIES,
  UI_DENSITIES,
  UI_PRESETS,
  UI_THEMES,
  USER_INTEREST_IDS,
  VOICE_AUDIO_MIME_TYPES,
  VOICE_CONVERSATION_TOPIC_IDS,
  VOICE_MODES,
  VOICE_ORB_STYLES,
  VOICE_SESSION_STATUSES,
  VOICE_TRANSPORTS,
} from './types';

export { QUIZ_EVAL_LIMITS };

// ---------------------------------------------------------------------------
// 1. 基础枚举与日期/时间边界校验
// ---------------------------------------------------------------------------

const LOCAL_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_DAY_REGEX = /^\d{2}-\d{2}$/;

function isValidLocalDate(value: string): boolean {
  if (!LOCAL_DATE_REGEX.test(value)) return false;
  const parts = value.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function isValidMonthDay(value: string): boolean {
  if (!MONTH_DAY_REGEX.test(value)) return false;
  const parts = value.split('-');
  const month = Number(parts[0]);
  const day = Number(parts[1]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  // 使用闰年 2024 校验月日合法性，允许 02-29
  const d = new Date(Date.UTC(2024, month - 1, day));
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export const DimensionSchema = z.enum(DIMENSIONS);

export const LocalDateSchema = z
  .string()
  .refine(isValidLocalDate, { message: '日期必须为合法的 YYYY-MM-DD 格式' });

export const MonthDaySchema = z
  .string()
  .refine(isValidMonthDay, { message: '月日必须为合法的 MM-DD 格式' });

export const IsoUtcSchema = z
  .string()
  .datetime({ offset: true, message: '时间必须为合法的 ISO-8601 时间戳' });

export const MoodScoreSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
]);

export const RewardSourceTypeSchema = z.enum(REWARD_SOURCE_TYPES);
export const CurriculumItemTypeSchema = z.enum(CURRICULUM_ITEM_TYPES);
export const CurriculumStatusSchema = z.enum(CURRICULUM_STATUSES);
export const CareNoteTypeSchema = z.enum(CARE_NOTE_TYPES);
export const CoachSessionModeSchema = z.enum(COACH_SESSION_MODES);
export const CoachSessionStatusSchema = z.enum(COACH_SESSION_STATUSES);
export const ChatRoleSchema = z.enum(CHAT_ROLES);
export const KnowledgeSourceSchema = z.enum(KNOWLEDGE_SOURCES);
export const MasteryLevelSchema = z.enum(MASTERY_LEVELS);
export const VoiceModeSchema = z.enum(VOICE_MODES);
export const VoiceConversationTopicIdSchema = z.enum(
  VOICE_CONVERSATION_TOPIC_IDS
);
export const VoiceTransportSchema = z.enum(VOICE_TRANSPORTS);
export const VoiceAudioMimeTypeSchema = z.enum(VOICE_AUDIO_MIME_TYPES);
export const VoiceSessionStatusSchema = z.enum(VOICE_SESSION_STATUSES);
export const ScenarioOptionQualitySchema = z.enum(SCENARIO_OPTION_QUALITIES);
export const QuizQuestionTypeSchema = z.enum(QUIZ_QUESTION_TYPES);
export const EndpointCapabilitySchema = z.enum(ENDPOINT_CAPABILITIES);
export const ContentGenerationSourceSchema = z.enum(CONTENT_GENERATION_SOURCES);
export const DocumentImportSourceModeSchema = z.enum(
  DOCUMENT_IMPORT_SOURCE_MODES
);
export const VoiceChannelPreferenceSchema = z.union([
  z.literal('auto'),
  VoiceTransportSchema,
]);
export const GeminiLiveVoiceNameSchema = z.enum(GEMINI_LIVE_VOICE_NAMES);
export const SUPPORTED_BACKUP_SCHEMA_VERSIONS = [1, 2, 3, 4] as const;
export const LATEST_BACKUP_SCHEMA_VERSION = 4 as const;

export const BackupSchemaVersionSchema = z.union([
  z.literal(SUPPORTED_BACKUP_SCHEMA_VERSIONS[0]),
  z.literal(SUPPORTED_BACKUP_SCHEMA_VERSIONS[1]),
  z.literal(SUPPORTED_BACKUP_SCHEMA_VERSIONS[2]),
  z.literal(SUPPORTED_BACKUP_SCHEMA_VERSIONS[3]),
]);

// ---------------------------------------------------------------------------
// 2. AI 结构化输出与语音韵律 Schemas（严格 .strict()）
// ---------------------------------------------------------------------------

export const ProsodyMetricsSchema = z
  .object({
    wordsPerMin: z.number().min(0).max(600),
    pauseNote: z.string().min(1).max(200),
    fillerCount: z.number().int().min(0).max(500),
    relaxationScore: z.number().min(1).max(5),
  })
  .strict();

export const VoiceTranscriptToolCallMetaSchema = z
  .object({
    id: z.string().min(1).optional(),
    name: z.enum(['search_knowledge_base', 'update_mastery']),
    args: z.record(z.string(), z.unknown()).optional(),
    summary: z.string().max(500).optional(),
    citedKnowledgeIds: z.array(z.string().min(1)).optional(),
  })
  .strict();

export const VoiceTranscriptEntrySchema = z
  .object({
    role: ChatRoleSchema,
    text: z.string().min(1).max(4000),
    timestamp: IsoUtcSchema.optional(),
    toolCall: VoiceTranscriptToolCallMetaSchema.optional(),
    inputSource: z.literal('typed').optional(),
    coachingTip: z.string().max(400).optional(),
    audioUri: z.string().min(1).max(2_000_000).optional(),
    audioDurationSec: z.number().min(0).max(3600).optional(),
    audioMimeType: VoiceAudioMimeTypeSchema.optional(),
  })
  .strict();

export const RoleplayScoresSchema = z
  .object({
    empathy: z.number().int().min(1).max(5),
    relaxation: z.number().int().min(1).max(5),
    clarity: z.number().int().min(1).max(5),
    boundary: z.number().int().min(1).max(5),
  })
  .strict();

export const RoleplayRewriteSchema = z
  .object({
    original: z.string().trim().min(1).max(500),
    improved: z.string().trim().min(1).max(500),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const RoleplayReviewSchema = z
  .object({
    scores: RoleplayScoresSchema,
    highlights: z.array(z.string().trim().min(1).max(400)).min(1).max(6),
    rewrites: z.array(RoleplayRewriteSchema).max(5),
    recommendedKnowledgeId: z.string().min(1).nullable().optional(),
    recommendedReason: z.string().max(400).nullable().optional(),
    source: ContentGenerationSourceSchema.optional(),
    fallbackReason: z.string().max(400).nullable().optional(),
  })
  .strict();

export const AdvisorRepliesSchema = z
  .object({
    steady: z.string().trim().min(1).max(600),
    playful: z.string().trim().min(1).max(600),
    boundary: z.string().trim().min(1).max(600),
  })
  .strict();

export const AdvisorResultSchema = z
  .object({
    citedKnowledgeIds: z.array(z.string().min(1)).max(10),
    facts: z.array(z.string().trim().min(1).max(400)).min(1).max(6),
    inferences: z.array(z.string().trim().min(1).max(400)).min(1).max(6),
    replies: AdvisorRepliesSchema,
    psychologyNote: z.string().trim().min(1).max(800),
    nextSignals: z.string().trim().min(1).max(600),
    source: ContentGenerationSourceSchema.optional(),
    fallbackReason: z.string().max(400).nullable().optional(),
  })
  .strict();

export const KnowledgeDraftSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    dimension: DimensionSchema,
    sourceLabel: z.string().trim().min(1).max(120),
    summary: z.string().trim().min(1).max(300),
    coreMechanism: z.string().trim().min(1).max(2000),
    commonPitfall: z.string().trim().min(1).max(600),
    mantra: z.string().trim().min(1).max(200),
    exampleDialogue: z.string().trim().min(1).max(600),
    userNote: z.string().max(1500).optional(),
  })
  .strict();

/**
 * 知识抽查点评结果校验（严格 .strict()）：
 * - highlight：引擎推荐按 QUIZ_EVAL_LIMITS.highlightMax（300）截断，Schema 严格上限 500 字；
 * - improved：引擎按 QUIZ_EVAL_LIMITS.improvedMax（600）截断，Schema 严格上限 600 字。
 */
export const QuizEvaluationSchema = z
  .object({
    passed: z.boolean(),
    matchedPoints: z.array(z.string().trim().min(1).max(300)).max(8),
    highlight: z.string().trim().min(1).max(500),
    improved: z.string().trim().min(1).max(QUIZ_EVAL_LIMITS.improvedMax),
    source: ContentGenerationSourceSchema.optional(),
    inconclusive: z.boolean().optional(),
    fallbackReason: z.string().max(400).nullable().optional(),
    alreadyAdvancedToday: z.boolean().optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// 3. 内容包 Schemas（ScenarioPack 等）
// ---------------------------------------------------------------------------

export const ScenarioOptionSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(500),
    quality: ScenarioOptionQualitySchema,
    otherPartyFeeling: z.string().trim().min(1).max(600),
    psychologyPrinciple: z.string().trim().min(1).max(600),
    betterExample: z.string().trim().min(1).max(600),
    xpReward: z.number().int().positive().max(100),
    nextNodeId: z.string().trim().min(1).nullable(),
  })
  .strict();

export const ScenarioNodeSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    speaker: z.string().trim().min(1).max(120),
    prompt: z.string().trim().min(1).max(800),
    options: z.array(ScenarioOptionSchema).min(2).max(5),
  })
  .strict();

export const DynamicScenarioTurnSchema = z
  .object({
    speaker: z.string().trim().min(1).max(120),
    prompt: z.string().trim().min(1).max(800),
    options: z.array(ScenarioOptionSchema).min(2).max(5),
    source: ContentGenerationSourceSchema,
    citedKnowledgeIds: z.array(z.string().min(1)).max(10),
  })
  .strict();

export const ScenarioPackSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    dimension: DimensionSchema,
    title: z.string().trim().min(1).max(120),
    subtitle: z.string().trim().min(1).max(300),
    estimatedMinutes: z.number().int().min(1).max(30),
    context: z.string().trim().min(1).max(1000),
    startNodeId: z.string().trim().min(1).max(80),
    baseXp: z.number().int().positive().max(100).optional(),
    nodes: z.array(ScenarioNodeSchema).min(1).max(10),
  })
  .strict()
  .superRefine((pack, ctx) => {
    const nodeIds = new Set<string>();
    for (let i = 0; i < pack.nodes.length; i += 1) {
      const node = pack.nodes[i]!;
      if (nodeIds.has(node.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['nodes', i, 'id'],
          message: `情景节点 ID 重复：${node.id}`,
        });
      }
      nodeIds.add(node.id);
    }

    if (!nodeIds.has(pack.startNodeId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['startNodeId'],
        message: `startNodeId 不存在：${pack.startNodeId}`,
      });
    }

    let hasTerminal = false;
    for (let i = 0; i < pack.nodes.length; i += 1) {
      const node = pack.nodes[i]!;
      const optionIds = new Set<string>();
      for (let j = 0; j < node.options.length; j += 1) {
        const opt = node.options[j]!;
        if (optionIds.has(opt.id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['nodes', i, 'options', j, 'id'],
            message: `节点 ${node.id} 内选项 ID 重复：${opt.id}`,
          });
        }
        optionIds.add(opt.id);

        if (opt.nextNodeId === null) {
          hasTerminal = true;
        } else if (!nodeIds.has(opt.nextNodeId)) {
          ctx.addIssue({
            code: 'custom',
            path: ['nodes', i, 'options', j, 'nextNodeId'],
            message: `无效的 nextNodeId：${opt.nextNodeId}`,
          });
        }
      }
    }

    if (!hasTerminal) {
      ctx.addIssue({
        code: 'custom',
        path: ['nodes'],
        message: '情景关卡至少需要一个可到达终点（nextNodeId: null）的选项',
      });
    }
  });

// ---------------------------------------------------------------------------
// 4. 11 张业务表实体 Schemas（严格 .strict()）
// ---------------------------------------------------------------------------

export const DailyTaskSlotStateSchema = z
  .object({
    completed: z.boolean(),
    completedAt: IsoUtcSchema.nullable().optional(),
    actionId: z.string().min(1).nullable().optional(),
    title: z.string().max(300).nullable().optional(),
    dimension: DimensionSchema.nullable().optional(),
  })
  .strict();

export const CustomCheckinScheduleSchema = z.enum(CUSTOM_CHECKIN_SCHEDULES);

export const CustomCheckinTaskSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    title: z.string().trim().min(1).max(80),
    dimension: DimensionSchema,
    schedule: CustomCheckinScheduleSchema,
    targetDate: LocalDateSchema.nullable().optional(),
    createdAt: IsoUtcSchema,
    updatedAt: IsoUtcSchema,
  })
  .strict();

export const CustomCheckinCompletionStateSchema = z
  .object({
    completed: z.boolean(),
    completedAt: IsoUtcSchema.nullable().optional(),
    title: z.string().max(120).nullable().optional(),
    dimension: DimensionSchema.nullable().optional(),
  })
  .strict();

export const DailyTasksPayloadSchema = z
  .object({
    energy: DailyTaskSlotStateSchema,
    action: DailyTaskSlotStateSchema,
    gratitude: DailyTaskSlotStateSchema,
    shownActionIds: z.array(z.string().min(1)).max(100),
    customCompletions: z
      .record(z.string().min(1).max(80), CustomCheckinCompletionStateSchema)
      .refine((rec) => Object.keys(rec).length <= 30, {
        message: '单日自定义打卡记录数量超限',
      })
      .optional(),
  })
  .strict();

/** 表 1：daily_checkins */
export const DailyCheckinSchema = z
  .object({
    date: LocalDateSchema,
    mood: MoodScoreSchema.nullable(),
    tasks: DailyTasksPayloadSchema,
    goodThings: z.array(z.string().trim().min(1).max(300)).max(3),
    updatedAt: IsoUtcSchema,
  })
  .strict();

/** 表 2：thought_records */
export const ThoughtRecordSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    date: LocalDateSchema,
    fact: z.string().trim().min(1).max(1000),
    feeling: z.string().trim().min(1).max(1000),
    assumption: z.string().trim().min(1).max(1000),
    actionableStep: z.string().trim().min(1).max(1000),
    createdAt: IsoUtcSchema,
  })
  .strict();

/** 表 3：reward_events */
export const RewardEventSchema = z
  .object({
    eventKey: z.string().trim().min(1).max(255),
    sourceType: RewardSourceTypeSchema,
    sourceId: z.string().trim().min(1).max(200),
    createdAt: IsoUtcSchema,
  })
  .strict();

/** 表 4：xp_ledger */
export const XpLedgerEntrySchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    eventKey: z.string().trim().min(1).max(255),
    dimension: DimensionSchema,
    delta: z.number().int().positive().max(1000),
  })
  .strict();

/** 表 5：curriculum_progress */
export const CurriculumProgressSchema = z
  .object({
    itemId: z.string().trim().min(1).max(120),
    itemType: CurriculumItemTypeSchema,
    status: CurriculumStatusSchema,
    attempts: z.number().int().min(0).max(10000),
    activeAttemptId: z.string().trim().min(1).nullable(),
    lastChoicePath: z.array(z.string().min(1)).max(50),
    bookmarked: z.boolean(),
    updatedAt: IsoUtcSchema,
  })
  .strict();

export const OnceImportantDateSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    label: z.string().trim().min(1).max(100),
    kind: z.literal('once'),
    date: LocalDateSchema,
  })
  .strict();

export const AnnualImportantDateSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    label: z.string().trim().min(1).max(100),
    kind: z.literal('annual'),
    monthDay: MonthDaySchema,
  })
  .strict();

export const ImportantDateSchema = z.discriminatedUnion('kind', [
  OnceImportantDateSchema,
  AnnualImportantDateSchema,
]);

/** 表 6：care_profiles */
export const CareProfileSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    nickname: z.string().trim().min(1).max(80),
    relationship: z.string().trim().min(1).max(80),
    likes: z.string().max(1000),
    dislikesTaboos: z.string().max(1000),
    careDetails: z.string().max(1000),
    recentEvents: z.string().max(1000),
    importantDates: z.array(ImportantDateSchema).max(30),
    archived: z.boolean(),
    updatedAt: IsoUtcSchema,
  })
  .strict();

/** 表 7：care_notes */
export const CareNoteSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    profileId: z.string().trim().min(1).max(120),
    noteType: CareNoteTypeSchema,
    content: z.string().trim().min(1).max(2000),
    createdAt: IsoUtcSchema,
  })
  .strict();

/** 表 8：coach_sessions */
export const CoachSessionSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    mode: CoachSessionModeSchema,
    presetId: z.string().trim().min(1).nullable(),
    title: z.string().trim().min(1).max(200),
    profileId: z.string().trim().min(1).nullable(),
    isOffline: z.boolean(),
    endpointId: z.string().trim().min(1).nullable(),
    context: z.record(z.string(), z.unknown()).nullable(),
    status: CoachSessionStatusSchema,
    review: RoleplayReviewSchema.nullable(),
    createdAt: IsoUtcSchema,
    updatedAt: IsoUtcSchema,
  })
  .strict();

/** 表 9：coach_messages */
export const CoachMessageSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    sessionId: z.string().trim().min(1).max(120),
    turnId: z.string().trim().min(1).max(120),
    seq: z.number().int().min(0),
    role: ChatRoleSchema,
    content: z.string().min(1).max(8000),
    structured: z.union([AdvisorResultSchema, z.record(z.string(), z.unknown())]).nullable(),
    createdAt: IsoUtcSchema,
  })
  .strict();

/** 表 10：knowledge_items（向后兼容 v1/v2/v3 老数据，缺失字段自动回落默认值） */
export const KnowledgeItemSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(120),
    dimension: DimensionSchema,
    source: KnowledgeSourceSchema,
    sourceLabel: z.string().trim().min(1).max(120),
    summary: z.string().trim().min(1).max(400),
    coreMechanism: z.string().trim().min(1).max(4000),
    commonPitfall: z.string().trim().min(1).max(1000),
    mantra: z.string().trim().min(1).max(300),
    exampleDialogue: z.string().trim().min(1).max(1000),
    userNote: z.string().max(4000),
    mastery: MasteryLevelSchema,
    nextReviewAt: LocalDateSchema.nullable(),
    reviewCount: z.number().int().min(0).max(100000),
    bookmarked: z.boolean(),
    createdAt: IsoUtcSchema,
    updatedAt: IsoUtcSchema,
    rawSourceText: z.string().max(2_000_000).default(''),
    sourceGroupId: z.string().trim().min(1).max(120).nullable().default(null),
    sectionTitle: z.string().max(200).default(''),
    sectionIndex: z.number().int().min(0).max(100000).default(0),
    contentHash: z.string().trim().min(1).max(128).nullable().default(null),
    lastReviewedDate: LocalDateSchema.nullable().default(null),
    localOnly: z.boolean().default(false),
    bookId: z.string().trim().min(1).max(120).nullable().default(null),
    bookTitle: z.string().max(200).default(''),
    bookAuthor: z.string().max(160).default(''),
    bookCoverColor: z.string().max(32).default(''),
    chapterId: z.string().trim().min(1).max(160).nullable().default(null),
    chapterIndex: z.number().int().min(0).max(100000).default(0),
    chapterTitle: z.string().max(200).default(''),
    lifeCase: z.string().max(800).default(''),
    aiRefinedAt: IsoUtcSchema.optional(),
  })
  .strict();

/** 表 11：voice_sessions */
export const VoiceSessionSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    voiceMode: VoiceModeSchema,
    transport: VoiceTransportSchema,
    endpointId: z.string().trim().min(1).nullable(),
    loadedKnowledgeIds: z.array(z.string().min(1)).max(50),
    citedKnowledgeIds: z.array(z.string().min(1)).max(50),
    durationSec: z.number().int().min(0).max(86400),
    prosody: ProsodyMetricsSchema.nullable(),
    transcript: z.array(VoiceTranscriptEntrySchema).max(500),
    review: RoleplayReviewSchema.nullable(),
    status: VoiceSessionStatusSchema,
    isDemo: z.boolean().default(false),
    createdAt: IsoUtcSchema,
    updatedAt: IsoUtcSchema,
  })
  .strict();

// ---------------------------------------------------------------------------
// 5. 11 表备份快照与引用完整性校验
// ---------------------------------------------------------------------------

export const BackupTablesSchema = z
  .object({
    daily_checkins: z.array(DailyCheckinSchema),
    thought_records: z.array(ThoughtRecordSchema),
    reward_events: z.array(RewardEventSchema),
    xp_ledger: z.array(XpLedgerEntrySchema),
    curriculum_progress: z.array(CurriculumProgressSchema),
    care_profiles: z.array(CareProfileSchema),
    care_notes: z.array(CareNoteSchema),
    coach_sessions: z.array(CoachSessionSchema),
    coach_messages: z.array(CoachMessageSchema),
    knowledge_items: z.array(KnowledgeItemSchema),
    voice_sessions: z.array(VoiceSessionSchema),
  })
  .strict();

function assertUniqueKey<T>(
  rows: readonly T[],
  keyFn: (row: T) => string,
  tableName: string,
  fieldLabel: string,
  ctx: z.RefinementCtx
): Set<string> {
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i += 1) {
    const key = keyFn(rows[i]!);
    if (seen.has(key)) {
      ctx.addIssue({
        code: 'custom',
        path: ['tables', tableName, i],
        message: `${tableName} 存在重复的 ${fieldLabel}：${key}`,
      });
    }
    seen.add(key);
  }
  return seen;
}

export const ReaderLineHeightPresetSchema = z.enum(READER_LINE_HEIGHT_PRESETS);
export const ReaderFontFamilyPresetSchema = z.enum(READER_FONT_FAMILY_PRESETS);
// 新版本备份中未识别的外观可安全回退，不阻止其余阅读记录恢复。
export const VoiceOrbStylePreferenceSchema = z.enum(VOICE_ORB_STYLES).catch(DEFAULT_VOICE_ORB_STYLE);
export const UiPresetSchema = z.enum(UI_PRESETS).catch(DEFAULT_UI_PRESET);
export const UiIconSchema = z.enum(['auto', ...UI_PRESETS]).catch('auto');
export const UiThemeModeSchema = z.enum(UI_THEMES).catch(DEFAULT_UI_THEME);
export const UiDensityModeSchema = z.enum(UI_DENSITIES).catch(DEFAULT_UI_DENSITY);
export const UserInterestIdSchema = z.enum(USER_INTEREST_IDS);

const MAX_BOOK_COVER_HTTP_URL_LENGTH = 2048;
const MAX_BOOK_COVER_DATA_URI_LENGTH = 512_000;
const SAFE_DATA_IMAGE_URI_REGEX =
  /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export function isSafeBookCoverUri(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return false;
  if (/[\0\r\n]/.test(trimmed)) return false;

  if (trimmed.startsWith('data:')) {
    if (trimmed.length > MAX_BOOK_COVER_DATA_URI_LENGTH) return false;
    return SAFE_DATA_IMAGE_URI_REGEX.test(trimmed);
  }

  if (trimmed.length > MAX_BOOK_COVER_HTTP_URL_LENGTH) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const SafeBookCoverUriSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_BOOK_COVER_DATA_URI_LENGTH)
  .refine(isSafeBookCoverUri, {
    message:
      '封面 URI 仅允许合法的 http(s):// 地址或受限长度的 data:image/(jpeg|jpg|png|webp);base64,... 数据地址',
  });

export function isPersonalCoverUri(uri: string) {
  return uri.startsWith('data:image/jpeg;base64,/9j/') && isSafeBookCoverUri(uri);
}

export const BackupBookReadingProgressSchema = z
  .object({
    bookId: z.string().trim().min(1).max(120),
    cardId: z.string().trim().max(120),
    chapterIndex: z.number().int().min(0).max(100_000),
    chapterTitle: z.string().max(200),
    scrollOffset: z.number().finite().min(0).max(10_000_000),
    readingAnchor: z.object({
      paragraphIndex: z.number().int().min(0).max(100_000),
      offset: z.number().int().min(0).max(10_000_000),
      pagePercent: z.number().int().min(1).max(100).optional(),
      sectionCount: z.number().int().min(1).max(1_000_000).optional(),
    }).optional(),
    listeningParagraph: z.number().int().min(0).max(100_000).optional(),
    completedCardIds: z.array(z.string().trim().min(1).max(120)).max(20_000),
    bookmarkedCardIds: z.array(z.string().trim().min(1).max(120)).max(20_000),
    updatedAt: IsoUtcSchema,
  })
  .strict();

export const BackupReadingNoteItemSchema = z
  .object({
    highlight: z.object({
      color: z.enum(HIGHLIGHT_COLOR_KEYS),
      style: z.enum(HIGHLIGHT_STYLE_KEYS),
      cfi: z.string().refine(isNoteCfi).optional(),
    }).strict().optional(),
    id: z.string().trim().min(1).max(120),
    bookId: z.string().trim().min(1).max(120),
    bookTitle: z.string().max(200),
    chapterIndex: z.number().int().min(0).max(100_000),
    chapterTitle: z.string().max(200),
    cardId: z.literal('').or(z.string().trim().min(1).max(120)),
    passage: z.string().max(4000),
    note: z.string().trim().min(1).max(4000),
    createdAt: IsoUtcSchema,
  })
  .strict();

export const BackupFavoriteReplyItemSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    text: CoachMessageSchema.shape.content.trim().min(1),
    source: z.string().trim().min(1).max(80),
    savedAt: IsoUtcSchema,
    topicLabel: z.string().max(200).optional(),
    cardId: z.string().trim().min(1).max(120).optional(),
    rawExcerpt: z.string().max(4000).optional(),
  })
  .strict();

export const BackupReaderPreferencesSchema = z
  .object({
    readerFontSize: z.number().finite().min(16).max(30),
    readerNightMode: z.boolean(),
    showGrowthWidgets: z.boolean(),
    readerLineHeight: ReaderLineHeightPresetSchema.optional(),
    readerFontFamily: ReaderFontFamilyPresetSchema.optional(),
    voiceOrbStyle: VoiceOrbStylePreferenceSchema.optional(),
    uiPreset: UiPresetSchema.optional(),
    uiIcon: UiIconSchema.optional(),
    uiTheme: UiThemeModeSchema.optional(),
    uiDensity: UiDensityModeSchema.optional(),
  })
  .strict();

// 完整目录仅用于支持按章续读的公开作品。禁止将凭据、查询参数和跨站链接带到新设备。
function directoryOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
      ? url.origin : null;
  } catch {
    return null;
  }
}

export const BackupWebnovelDirectorySchema = z.object({
  version: z.literal(1),
  sourceUrl: z.string().trim().min(1).max(2048),
  sourceLabel: z.string().max(80),
  bookTitle: z.string().max(120),
  bookAuthor: z.string().max(80),
  totalChapters: z.number().int().min(1).max(100_000),
  fetchedAt: IsoUtcSchema,
  chapters: z.array(z.object({
    index: z.number().int().min(1),
    id: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(200),
    url: z.string().trim().min(1).max(2048),
  }).strict()).min(1).max(100_000),
}).strict().refine((directory) => {
  const origin = directoryOrigin(directory.sourceUrl);
  return !!origin && directory.totalChapters === directory.chapters.length &&
    directory.chapters.every((ch, i) => ch.index === i + 1 && directoryOrigin(ch.url) === origin);
}, '网文目录的章节序号、总数或来源地址无效');

export const BackupReadingStateSchema = z
  .object({
    readingProgressByBook: z.record(
      z.string().trim().min(1).max(120),
      BackupBookReadingProgressSchema
    ),
    comicPageProgress: z.array(z.object({
      bookId: z.string().trim().min(1).max(120),
      cardId: z.string().trim().min(1).max(200),
      pageIndex: z.number().int().nonnegative(),
      totalPages: z.number().int().positive(),
      updatedAt: z.number().int().nonnegative(),
    }).strict().refine(p => p.pageIndex < p.totalPages, '漫画续读页码超出总页数'))
      .max(MAX_COMIC_PAGE_PROGRESS_BOOKS * MAX_COMIC_PAGE_PROGRESS_CHAPTERS_PER_BOOK).optional(),
    readingNotes: z.array(BackupReadingNoteItemSchema).max(50_000),
    webnovelDirectoriesByBookId: z.record(
      z.string().trim().min(1).max(120),
      BackupWebnovelDirectorySchema
    ).optional(),
    favoriteReplies: z.array(BackupFavoriteReplyItemSchema).max(10_000),
    readerPreferences: BackupReaderPreferencesSchema.optional(),
    userInterests: z
      .array(UserInterestIdSchema)
      .max(USER_INTEREST_IDS.length)
      .optional(),
    personalCoversByBookId: z.record(
      z.string().trim().min(1).max(120),
      z.string().refine(isPersonalCoverUri, '自选封面只接受本机 JPEG 缩略图')
    ).refine(map => Object.keys(map).length <= 2000, '自选封面最多 2000 张').optional(),
    bookCoversByBookId: z
      .record(z.string().trim().min(1).max(120), SafeBookCoverUriSchema)
      .refine((map) => Object.keys(map).length <= 2000, {
        message: '书封映射数量超出上限（最多 2000 条）',
      })
      .optional(),
    customCheckinTasks: z.array(CustomCheckinTaskSchema).max(24).optional(),
  })
  .strict();

const BackupComicAssetSchema = z.object({
  bookId: z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/),
  assetKey: z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/),
  mimeType: z.string().regex(/^image\/(jpeg|png|webp|gif|avif|bmp)$/),
  // 与 CBZ 解析器的单页 18 MiB 上限一致，按 Base64 长度校验。
  base64: z.string().min(4).max(24 * 1024 * 1024)
    .refine(value => value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value), '无效的漫画页图数据'),
}).strict();

export const BackupSnapshotSchema = z
  .object({
    exportVersion: z.literal(1),
    schemaVersion: BackupSchemaVersionSchema,
    exportedAt: IsoUtcSchema,
    tables: BackupTablesSchema,
    readingState: BackupReadingStateSchema.optional(),
    comicAssets: z.array(BackupComicAssetSchema).optional(),
    archivedKnowledgeIds: z.array(z.string().trim().min(1).max(200)).optional(),
  })
  .strict()
  .superRefine((snapshot, ctx) => {
    const { tables } = snapshot;

    // 1. 11 张表主键唯一性校验
    const checkinDates = assertUniqueKey(
      tables.daily_checkins,
      (r) => r.date,
      'daily_checkins',
      'date',
      ctx
    );
    const thoughtIds = assertUniqueKey(
      tables.thought_records,
      (r) => r.id,
      'thought_records',
      'id',
      ctx
    );
    const rewardEventKeys = assertUniqueKey(
      tables.reward_events,
      (r) => r.eventKey,
      'reward_events',
      'eventKey',
      ctx
    );
    assertUniqueKey(tables.xp_ledger, (r) => r.id, 'xp_ledger', 'id', ctx);
    const curriculumIds = assertUniqueKey(
      tables.curriculum_progress,
      (r) => r.itemId,
      'curriculum_progress',
      'itemId',
      ctx
    );
    const profileIds = assertUniqueKey(
      tables.care_profiles,
      (r) => r.id,
      'care_profiles',
      'id',
      ctx
    );
    const careNoteIds = assertUniqueKey(
      tables.care_notes,
      (r) => r.id,
      'care_notes',
      'id',
      ctx
    );
    const coachSessionIds = assertUniqueKey(
      tables.coach_sessions,
      (r) => r.id,
      'coach_sessions',
      'id',
      ctx
    );
    assertUniqueKey(
      tables.coach_messages,
      (r) => r.id,
      'coach_messages',
      'id',
      ctx
    );
    const knowledgeIds = assertUniqueKey(
      tables.knowledge_items,
      (r) => r.id,
      'knowledge_items',
      'id',
      ctx
    );
    const voiceSessionIds = assertUniqueKey(
      tables.voice_sessions,
      (r) => r.id,
      'voice_sessions',
      'id',
      ctx
    );

    // 2. 组合唯一键校验
    assertUniqueKey(
      tables.xp_ledger,
      (r) => `${r.eventKey}::${r.dimension}`,
      'xp_ledger',
      '(eventKey, dimension)',
      ctx
    );
    assertUniqueKey(
      tables.coach_messages,
      (r) => `${r.sessionId}::${r.turnId}::${r.role}`,
      'coach_messages',
      '(sessionId, turnId, role)',
      ctx
    );
    assertUniqueKey(
      tables.coach_messages,
      (r) => `${r.sessionId}::${r.seq}`,
      'coach_messages',
      '(sessionId, seq)',
      ctx
    );

    // 3. 外键完整性校验
    tables.xp_ledger.forEach((entry, index) => {
      if (!rewardEventKeys.has(entry.eventKey)) {
        ctx.addIssue({
          code: 'custom',
          path: ['tables', 'xp_ledger', index, 'eventKey'],
          message: `xp_ledger.eventKey 引用了不存在的 reward_events：${entry.eventKey}`,
        });
      }
    });

    tables.care_notes.forEach((note, index) => {
      if (!profileIds.has(note.profileId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['tables', 'care_notes', index, 'profileId'],
          message: `care_notes.profileId 引用了不存在的 care_profiles：${note.profileId}`,
        });
      }
    });

    tables.coach_sessions.forEach((session, index) => {
      if (session.profileId !== null && !profileIds.has(session.profileId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['tables', 'coach_sessions', index, 'profileId'],
          message: `coach_sessions.profileId 引用了不存在的 care_profiles：${session.profileId}`,
        });
      }
    });

    tables.coach_messages.forEach((msg, index) => {
      if (!coachSessionIds.has(msg.sessionId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['tables', 'coach_messages', index, 'sessionId'],
          message: `coach_messages.sessionId 引用了不存在的 coach_sessions：${msg.sessionId}`,
        });
      }
    });

    // 仅明确归档且有对应奖励的已删卡片可缺少正文。旧备份中意外丢失的卡片仍须拒绝。
    const archived = new Set(snapshot.archivedKnowledgeIds);
    const unmatched = new Set(archived);
    // 4. reward_events 与业务表引用一致性校验
    tables.reward_events.forEach((ev, index) => {
      let valid = true;
      switch (ev.sourceType) {
        case 'checkin':
          valid = checkinDates.has(ev.sourceId);
          break;
        case 'thought':
          valid = thoughtIds.has(ev.sourceId);
          break;
        case 'scenario':
        case 'card':
          valid = curriculumIds.has(ev.sourceId);
          break;
        case 'knowledge':
          valid = knowledgeIds.has(ev.sourceId) || unmatched.delete(ev.sourceId);
          break;
        case 'roleplay':
          valid = coachSessionIds.has(ev.sourceId);
          break;
        case 'voice_session':
          valid = voiceSessionIds.has(ev.sourceId);
          break;
        case 'care_log':
          valid = careNoteIds.has(ev.sourceId);
          break;
        case 'quiz':
          valid = ev.sourceId.length > 0;
          break;
      }
      if (!valid) {
        ctx.addIssue({
          code: 'custom',
          path: ['tables', 'reward_events', index, 'sourceId'],
          message: `reward_events(${ev.sourceType}) 引用了不存在的业务记录：${ev.sourceId}`,
        });
      }
    });

    if (unmatched.size || archived.size !== (snapshot.archivedKnowledgeIds?.length ?? 0)) {
      ctx.addIssue({ code: 'custom', path: ['archivedKnowledgeIds'], message: '已删卡片与历史奖励不匹配。' });
    }

    // 5. readingState 完整性与卡片引用一致性校验（可选，向后兼容 v1/v2/v3 旧备份）
    const { readingState } = snapshot;
    if (readingState) {
      const knowledgeById = new Map(
        tables.knowledge_items.map((item) => [item.id, item])
      );
      const validBookIds = new Set<string>();
      for (const item of tables.knowledge_items) {
        const explicitBookId = item.bookId?.trim() || '';
        const explicitGroupId = item.sourceGroupId?.trim() || '';
        if (explicitBookId.length > 0) {
          validBookIds.add(explicitBookId);
        } else if (explicitGroupId.length > 0) {
          validBookIds.add(explicitGroupId);
        } else if (item.source === 'user') {
          validBookIds.add('book-user-loose-notes');
        } else {
          validBookIds.add('book-builtin-essentials');
        }
        if (explicitGroupId.length > 0) {
          validBookIds.add(explicitGroupId);
        }
      }

      // 5.1 划线笔记 ID 唯一性及 cardId 引用校验
      const seenNoteIds = new Set<string>();
      readingState.readingNotes.forEach((note, index) => {
        if (seenNoteIds.has(note.id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['readingState', 'readingNotes', index, 'id'],
            message: `readingNotes 存在重复的笔记 id：${note.id}`,
          });
        }
        seenNoteIds.add(note.id);

        if (note.cardId && !knowledgeIds.has(note.cardId)) {
          ctx.addIssue({
            code: 'custom',
            path: ['readingState', 'readingNotes', index, 'cardId'],
            message: `readingNotes.cardId 引用了不存在的 knowledge_items 卡片：${note.cardId}`,
          });
        }
      });

      for (const id of Object.keys(readingState.webnovelDirectoriesByBookId ?? {})) {
        if (!validBookIds.has(id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['readingState', 'webnovelDirectoriesByBookId', id],
            message: `网文目录引用了不存在的书籍：${id}`,
          });
        }
      }

      // 5.2 收藏回复 ID 唯一性校验
      const seenFavoriteIds = new Set<string>();
      readingState.favoriteReplies.forEach((fav, index) => {
        if (seenFavoriteIds.has(fav.id)) {
          ctx.addIssue({
            code: 'custom',
            path: ['readingState', 'favoriteReplies', index, 'id'],
            message: `favoriteReplies 存在重复的收藏 id：${fav.id}`,
          });
        }
        seenFavoriteIds.add(fav.id);
      });

      // 5.3 阅读进度与书签引用完整性校验
      for (const [mapKey, entry] of Object.entries(
        readingState.readingProgressByBook
      )) {
        if (mapKey !== entry.bookId) {
          ctx.addIssue({
            code: 'custom',
            path: ['readingState', 'readingProgressByBook', mapKey, 'bookId'],
            message: `readingProgressByBook 键名 ${mapKey} 与记录 bookId(${entry.bookId}) 不一致`,
          });
        }

        if (entry.cardId.length > 0) {
          const matchedCard = knowledgeById.get(entry.cardId);
          if (!matchedCard) {
            ctx.addIssue({
              code: 'custom',
              path: ['readingState', 'readingProgressByBook', mapKey, 'cardId'],
              message: `readingProgressByBook.${mapKey}.cardId 引用了不存在的 knowledge_items 卡片：${entry.cardId}`,
            });
          } else {
            const cardExplicitBookId = matchedCard.bookId?.trim() || '';
            if (
              cardExplicitBookId.length > 0 &&
              cardExplicitBookId !== entry.bookId &&
              !validBookIds.has(entry.bookId)
            ) {
              ctx.addIssue({
                code: 'custom',
                path: [
                  'readingState',
                  'readingProgressByBook',
                  mapKey,
                  'bookId',
                ],
                message: `readingProgressByBook.${mapKey}.bookId(${entry.bookId}) 与卡片 ${entry.cardId} 所属书目(${cardExplicitBookId}) 不匹配且不是有效书目 ID`,
              });
            }
          }
        }

        entry.completedCardIds.forEach((cid, idx) => {
          if (!knowledgeIds.has(cid)) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'readingState',
                'readingProgressByBook',
                mapKey,
                'completedCardIds',
                idx,
              ],
              message: `readingProgressByBook.${mapKey}.completedCardIds 引用了不存在的 knowledge_items 卡片：${cid}`,
            });
          }
        });

        entry.bookmarkedCardIds.forEach((cid, idx) => {
          if (!knowledgeIds.has(cid)) {
            ctx.addIssue({
              code: 'custom',
              path: [
                'readingState',
                'readingProgressByBook',
                mapKey,
                'bookmarkedCardIds',
                idx,
              ],
              message: `readingProgressByBook.${mapKey}.bookmarkedCardIds 引用了不存在的 knowledge_items 卡片：${cid}`,
            });
          }
        });

        if (
          entry.cardId.length === 0 &&
          entry.completedCardIds.length === 0 &&
          entry.bookmarkedCardIds.length === 0 &&
          !validBookIds.has(entry.bookId)
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['readingState', 'readingProgressByBook', mapKey, 'bookId'],
            message: `readingProgressByBook.${mapKey}.bookId 引用了不存在的书目 ID：${entry.bookId}`,
          });
        }
      }
    }
  });

// ---------------------------------------------------------------------------
// 6. 非敏感端点配置与语音工具参数校验
// ---------------------------------------------------------------------------

const HTTP_URL_SCHEMA = z
  .string()
  .url({ message: 'Base URL 必须为合法 URL' })
  .refine((u) => u.startsWith('http://') || u.startsWith('https://'), {
    message: 'Base URL 仅允许 http:// 或 https:// 协议',
  });

const WS_URL_SCHEMA = z
  .string()
  .url({ message: 'WebSocket URL 必须为合法 URL' })
  .refine((u) => u.startsWith('ws://') || u.startsWith('wss://'), {
    message: 'WebSocket URL 仅允许 ws:// 或 wss:// 协议',
  });

/** 非敏感端点配置校验（严格禁止包含 apiKey 等敏感字段） */
export const EndpointConfigSchema = z
  .object({
    id: z.string().trim().min(1).max(100),
    providerId: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(100),
    baseUrl: HTTP_URL_SCHEMA,
    wsBaseUrl: WS_URL_SCHEMA.optional(),
    model: z.string().trim().min(1).max(160),
    requiresApiKey: z.boolean(),
    isActive: z.boolean(),
    capabilities: z.array(EndpointCapabilitySchema).max(5).optional(),
    updatedAt: IsoUtcSchema,
  })
  .strict()
  .superRefine((endpoint, context) => {
    const usesOpenAIRealtime = endpoint.providerId.toLowerCase() === OPENAI_REALTIME_PROVIDER_ID;
    const capabilities = endpoint.capabilities ?? [];
    if (usesOpenAIRealtime) {
      const issue = openAIRealtimeEndpointIssue(endpoint);
      if (issue) context.addIssue({ code: 'custom', message: issue });
    }
    if (
      (usesOpenAIRealtime && capabilities.some((cap) => cap !== OPENAI_REALTIME_TRANSPORT)) ||
      (!usesOpenAIRealtime && capabilities.includes(OPENAI_REALTIME_TRANSPORT))
    ) {
      context.addIssue({
        code: 'custom', path: ['capabilities'], message: 'OpenAI Realtime 使用专用实时语音协议。',
      });
    }
  });

export const VoicePreferencesSchema = z
  .object({
    channel: VoiceChannelPreferenceSchema,
    voiceEndpointId: z.string().trim().min(1).max(100).nullable().optional(),
    allowUserNoteInVoiceTools: z.boolean().optional(),
    geminiVoiceName: GeminiLiveVoiceNameSchema.optional(),
    geminiLiveVoiceId: z.string().trim().min(1).max(120).nullable().optional(),
    openAIRealtimeVoiceId: z.enum(OPENAI_REALTIME_VOICE_OPTIONS.map(voice => voice.id)).nullable().optional(),
    autoMatchRoleVoice: z.boolean().optional(),
    saveCallAudio: z.boolean().optional(),
    localTtsVoiceId: z.string().trim().min(1).max(200).nullable().optional(),
    ttsRate: z.number().min(0.75).max(1.6).optional(),
    autoSpeakReplies: z.boolean().optional(),
    bookNarrationEngine: z.enum(['tts_stream', 'live_realtime']).optional(),
    bookNarrationScope: z.enum(['chapter', 'paragraph']).optional(),
  })
  .strict();

export const RecentRecommendedHistorySchema = z.record(
  LocalDateSchema,
  z.array(z.string().trim().min(1).max(120)).max(200)
);

export const SearchKnowledgeToolArgsSchema = z
  .object({
    query: z.string().trim().min(1).max(300),
    limit: z.number().int().min(1).max(10).optional(),
  })
  .strict();

export const UpdateMasteryToolArgsSchema = z
  .object({
    knowledge_id: z.string().trim().min(1).max(120),
    mastery: MasteryLevelSchema,
  })
  .strict();

// ---------------------------------------------------------------------------
// 7. v3.1 私有在线书源协议 v1 严格校验 Schemas（非敏感本地偏好，绝不进 11 表备份）
// ---------------------------------------------------------------------------

export const BookSourceAuthTypeSchema = z.enum(BOOK_SOURCE_AUTH_TYPES);
export const BookSourceProtocolSchema = z.enum(BOOK_SOURCE_PROTOCOLS);
export const BookSourceMediaKindSchema = z.enum(BOOK_SOURCE_MEDIA_KINDS);
export const BookSourceFormatSchema = z.enum(BOOK_SOURCE_FORMATS);
export const ComicReadingHintSchema = z.enum(COMIC_READING_HINTS);
export const BookSourceParseStatusSchema = z.enum(BOOK_SOURCE_PARSE_STATUSES);

const BOOK_SOURCE_CATALOG_URL_SCHEMA = z
  .string()
  .trim()
  .url({ message: '书源目录地址必须为合法 URL' })
  .refine(
    (u) => {
      try {
        const parsed = new URL(u);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: '书源目录地址仅允许 http:// 或 https:// 协议' }
  );

function hasPathTraversalOrUnsafeChars(raw: string): boolean {
  if (/[\0\r\n\\]/.test(raw)) return true;
  if (raw.includes('..')) return true;
  try {
    const decoded = decodeURIComponent(raw);
    if (/[\0\r\n\\]/.test(decoded)) return true;
    if (decoded.includes('..')) return true;
  } catch {
    return true;
  }
  return false;
}

function isSafeBookSourceBookPath(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 500) return false;
  if (hasPathTraversalOrUnsafeChars(trimmed)) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return false;
  if (trimmed.startsWith('//') || trimmed.startsWith('/')) return false;
  return true;
}

function isSafeBookSourceBasePath(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length > 500) return false;
  if (trimmed.length === 0) return true;
  if (hasPathTraversalOrUnsafeChars(trimmed)) return false;
  if (trimmed.startsWith('//')) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }
  return true;
}

function isSafeExternalBookHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 1000) return false;
  if (hasPathTraversalOrUnsafeChars(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** 非敏感私有书源配置校验（严格 .strict()，拒绝包含 token / password / apiKey / secret 等敏感字段） */
export const BookSourceConfigSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(120),
    catalogUrl: BOOK_SOURCE_CATALOG_URL_SCHEMA,
    mediaKind: BookSourceMediaKindSchema.optional(),
    authType: BookSourceAuthTypeSchema,
    username: z.string().trim().max(120).optional(),
    enabled: z.boolean(),
    createdAt: IsoUtcSchema,
    updatedAt: IsoUtcSchema,
    lastSyncedAt: IsoUtcSchema.nullable().optional(),
    lastBookCount: z.number().int().min(0).max(1_000_000).nullable().optional(),
    credentialRevision: z.number().int().min(0).max(1_000_000).optional(),
    credentialScopeKey: z.string().trim().min(1).max(400).optional(),
  })
  .strict();

export const BookSourceCategorySchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    label: z.string().trim().min(1).max(120),
    dimension: DimensionSchema,
    nextPageUrl: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine(isSafeExternalBookHttpUrl, {
        message: '分类分页下一页地址必须为合法 http/https 地址且不含凭证或路径穿越',
      })
      .optional(),
  })
  .strict();

export const BookSourceBookItemSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    code: z.string().trim().min(1).max(60),
    title: z.string().trim().min(1).max(200),
    author: z.string().trim().max(160),
    year: z.number().int().min(0).max(9999).nullable().optional(),
    categoryId: z.string().trim().min(1).max(120),
    dimension: DimensionSchema,
    format: BookSourceFormatSchema,
    path: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .refine(isSafeBookSourceBookPath, {
        message: '书籍路径非法：禁止包含 .. 路径穿越、反斜杠或非相对协议地址',
      }),
    sizeBytes: z.number().int().min(0).max(200_000_000),
    chapterCount: z.number().int().min(0).max(100_000).optional(),
    sha256: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{64}$/, {
        message: 'sha256 必须为 64 位十六进制哈希字符串',
      })
      .optional(),
    parseStatus: BookSourceParseStatusSchema.optional(),
    description: z.string().max(2000).optional(),
    coverColor: z.string().max(32).optional(),
    coverPath: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .refine(isSafeBookSourceBookPath, {
        message: '封面路径非法：禁止包含 .. 路径穿越、反斜杠或非相对协议地址',
      })
      .optional(),
    coverSha256: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{64}$/, {
        message: 'coverSha256 必须为 64 位十六进制哈希字符串',
      })
      .optional(),
    downloadUrl: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine(isSafeExternalBookHttpUrl, {
        message: '书籍下载地址必须为合法 http/https 地址且不含凭证或路径穿越',
      })
      .optional(),
    preview: z.object({
      url: z.string().trim().min(1).max(1000).refine(isSafeExternalBookHttpUrl),
      format: BookSourceFormatSchema,
      sizeBytes: z.number().int().min(0).max(200_000_000),
    }).strict().optional(),
    coverUrl: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine(isSafeExternalBookHttpUrl, {
        message: '封面地址必须为合法 http/https 地址且不含凭证或路径穿越',
      })
      .optional(),
    comicReadingHint: ComicReadingHintSchema.optional(),
    comicLanguageTag: z.string().trim().regex(COMIC_LANGUAGE_TAG_PATTERN).optional(),
  })
  .strict();

export const BookSourceCoverEntrySchema = z
  .object({
    path: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .refine(isSafeBookSourceBookPath, {
        message: '封面路径非法：禁止包含 .. 路径穿越、反斜杠或非相对协议地址',
      }),
    sha256: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{64}$/, {
        message: 'sha256 必须为 64 位十六进制哈希字符串',
      })
      .optional(),
    sizeBytes: z.number().int().min(0).max(50_000_000).optional(),
  })
  .strict();

export const BookSourceCoversIndexSchema = z
  .object({
    schemaVersion: z.literal(1),
    updatedAt: z.string().trim().min(1).max(64),
    basePath: z
      .string()
      .trim()
      .max(500)
      .refine(isSafeBookSourceBasePath, {
        message: '封面索引 basePath 非法：禁止包含 .. 路径穿越或非 http(s) 协议',
      }),
    covers: z.record(
      z.string().trim().min(1).max(60),
      BookSourceCoverEntrySchema
    ),
  })
  .strict();

export const MAX_BOOK_CATALOG_ITEMS = 50_000;

export const BookSourceCatalogSchema = z
  .object({
    schemaVersion: z.literal(1),
    protocol: BookSourceProtocolSchema.optional(),
    sourceName: z.string().trim().min(1).max(120),
    updatedAt: z.string().trim().min(1).max(64),
    basePath: z
      .string()
      .trim()
      .max(500)
      .refine(isSafeBookSourceBasePath, {
        message: '书源 basePath 非法：禁止包含 .. 路径穿越或非 http(s) 协议',
      }),
    coversBasePath: z
      .string()
      .trim()
      .max(500)
      .refine(isSafeBookSourceBasePath, {
        message: '书源 coversBasePath 非法：禁止包含 .. 路径穿越或非 http(s) 协议',
      })
      .optional(),
    coversIndexPath: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .refine(isSafeBookSourceBookPath, {
        message:
          '书源 coversIndexPath 非法：禁止包含 .. 路径穿越、反斜杠或非相对协议地址',
      })
      .optional(),
    nextPageUrl: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine(isSafeExternalBookHttpUrl, {
        message: '分页下一页地址必须为合法 http/https 地址且不含凭证或路径穿越',
      })
      .optional(),
    searchUrlTemplate: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine(
        (raw) =>
          isSafeExternalBookHttpUrl(
            raw.replace(/\{searchTerms\??\}/gi, 'query')
          ),
        {
          message: '搜索模板地址必须为合法 http/https 地址且不含凭证或路径穿越',
        }
      )
      .optional(),
    totalResults: z.number().int().min(0).max(10_000_000).optional(),
    categories: z.array(BookSourceCategorySchema).max(200),
    books: z.array(BookSourceBookItemSchema).max(MAX_BOOK_CATALOG_ITEMS),
  })
  .strict();

export const CachedBookSourceCatalogSchema = z
  .object({
    sourceId: z.string().trim().min(1).max(120),
    catalog: BookSourceCatalogSchema,
    coversIndex: BookSourceCoversIndexSchema.nullable().optional(),
    fetchedAt: IsoUtcSchema,
    scopeFingerprint: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();
