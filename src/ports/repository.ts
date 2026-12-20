/**
 * 晴语（LumiTalk）v2.0 持久化仓储端口定义
 * 纯 TypeScript 接口，严禁引入 SQLite / IndexedDB / React 实现。
 *
 * 5 组子仓储覆盖全部 11 张业务表：
 * 1. growthRepo    -> daily_checkins, thought_records, reward_events, xp_ledger
 * 2. knowledgeRepo -> knowledge_items, curriculum_progress
 * 3. careRepo      -> care_profiles, care_notes
 * 4. coachRepo     -> coach_sessions, coach_messages
 * 5. voiceRepo     -> voice_sessions
 */

import type {
  BackupSnapshot,
  CareNote,
  CareProfile,
  CoachMessage,
  CoachSession,
  CoachSessionMode,
  CurriculumItemType,
  CurriculumProgress,
  DailyCheckin,
  Dimension,
  DimensionXpTotals,
  IsoUtcString,
  KnowledgeItem,
  KnowledgeSource,
  LocalDateString,
  MasteryLevel,
  RewardEvent,
  ThoughtRecord,
  VoiceMode,
  VoiceSession,
  XpLedgerEntry,
} from '../domain/types';

export interface DateRangeFilter {
  from?: LocalDateString;
  to?: LocalDateString;
}

export interface KnowledgeListFilter {
  source?: KnowledgeSource;
  dimension?: Dimension;
  mastery?: MasteryLevel;
  bookmarked?: boolean;
}

export interface VoiceSessionListFilter {
  /** 用于历史列表与统计。省略原声音频数据，保留音频数量。 */
  summary?: boolean;
  voiceMode?: VoiceMode;
  status?: VoiceSession['status'];
  limit?: number;
}

/** 子仓储 1：每日打卡、认知排雷、奖励事件与 XP 流水 */
export interface GrowthRepository {
  getCheckin(date: LocalDateString): Promise<DailyCheckin | null>;
  listCheckins(range?: DateRangeFilter): Promise<DailyCheckin[]>;
  upsertCheckin(checkin: DailyCheckin): Promise<void>;

  insertThoughtRecord(record: ThoughtRecord): Promise<void>;
  getThoughtRecord(id: string): Promise<ThoughtRecord | null>;
  listThoughtRecords(limit?: number): Promise<ThoughtRecord[]>;

  /**
   * 原子抢占奖励事件键（等价 SQLite `INSERT ... ON CONFLICT(event_key) DO NOTHING`）。
   * 返回 true 表示首次抢占成功；返回 false 表示该事件已存在（幂等防重发）。
   */
  tryInsertRewardEvent(event: RewardEvent): Promise<boolean>;
  getRewardEvent(eventKey: string): Promise<RewardEvent | null>;
  listRewardEvents(): Promise<RewardEvent[]>;

  insertXpLedgerEntries(entries: XpLedgerEntry[]): Promise<void>;
  listXpLedger(): Promise<XpLedgerEntry[]>;
  getXpTotalsByDimension(): Promise<DimensionXpTotals>;
}

/** 子仓储 2：个人成长知识库与情景闯关/卡片学习进度 */
export interface KnowledgeRepository {
  getItem(id: string): Promise<KnowledgeItem | null>;
  listItems(filter?: KnowledgeListFilter): Promise<KnowledgeItem[]>;
  upsertItem(item: KnowledgeItem): Promise<void>;
  upsertItems(items: KnowledgeItem[]): Promise<void>;
  /** 原子批量按 ID 删除知识条目（用于单书重导/删除，避免整库快照覆盖） */
  deleteItems?(ids: readonly string[]): Promise<void>;
  /** 可选原生全文检索加速钩子（如 SQLite FTS） */
  searchByKeyword?(query: string, limit?: number): Promise<KnowledgeItem[]>;

  getCurriculumProgress(itemId: string): Promise<CurriculumProgress | null>;
  listCurriculumProgress(
    itemType?: CurriculumItemType
  ): Promise<CurriculumProgress[]>;
  upsertCurriculumProgress(progress: CurriculumProgress): Promise<void>;
}

/** 子仓储 3：人际细心档案与照顾流水 */
export interface CareRepository {
  getProfile(id: string): Promise<CareProfile | null>;
  listProfiles(options?: { includeArchived?: boolean }): Promise<CareProfile[]>;
  upsertProfile(profile: CareProfile): Promise<void>;
  archiveProfile(
    id: string,
    archived: boolean,
    updatedAt: IsoUtcString
  ): Promise<void>;

  insertNote(note: CareNote): Promise<void>;
  getNote(id: string): Promise<CareNote | null>;
  listNotesByProfile(profileId: string): Promise<CareNote[]>;
  listAllNotes(): Promise<CareNote[]>;
}

/** 子仓储 4：文字对练与知识库军师会话 */
export interface CoachRepository {
  getSession(id: string): Promise<CoachSession | null>;
  listSessions(mode?: CoachSessionMode): Promise<CoachSession[]>;
  upsertSession(session: CoachSession): Promise<void>;

  insertMessage(message: CoachMessage): Promise<void>;
  /** Omitting the session ID reads the local history in one query. */
  listMessages(sessionId?: string): Promise<CoachMessage[]>;
}

/** 子仓储 5：实时语音与口语练习会话 */
export interface VoiceRepository {
  getSession(id: string): Promise<VoiceSession | null>;
  listSessions(filter?: VoiceSessionListFilter): Promise<VoiceSession[]>;
  upsertSession(session: VoiceSession): Promise<void>;
  /** 只可回收刚尝试连接、零时长且没有转写和复盘的活动行。 */
  discardEmptyAttempt(id: string): Promise<void>;
}

/**
 * 事务上下文仓储：在 `runInTransaction` 回调内提供一致的 5 组子仓储。
 * 注意：在 IndexedDB 实现中，回调内仅允许执行仓储请求与纯同步领域计算。
 */
export interface TransactionRepository {
  readonly growthRepo: GrowthRepository;
  readonly knowledgeRepo: KnowledgeRepository;
  readonly careRepo: CareRepository;
  readonly coachRepo: CoachRepository;
  readonly voiceRepo: VoiceRepository;
}

/** 应用主仓储端口：扩展事务能力与 11 表备份导出/恢复 */
export interface AppRepository extends TransactionRepository {
  /** 初始化表结构、WAL/外键约束或对象存储 */
  initialize(): Promise<void>;

  /** 在单事务内执行读写；任一步抛出异常均完整回滚 */
  runInTransaction<T>(
    work: (tx: TransactionRepository) => Promise<T>
  ): Promise<T>;

  /** 在只读一致性视图中按白名单导出全部 11 张业务表（严禁含密钥） */
  exportSnapshot(options?: { omitAudio?: boolean }): Promise<BackupSnapshot>;

  /** 校验通过后在单事务内整库替换全部 11 张业务表 */
  importSnapshot(snapshot: BackupSnapshot): Promise<void>;

  /** 可选关闭连接（用于测试清理） */
  close?(): Promise<void>;
}
