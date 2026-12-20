/**
 * 晴语（LumiTalk）v2.0 SQLite 持久化仓储实现（AppRepository）
 *
 * 特性：
 * - 极薄 SqlDriver 抽象，兼容 expo-sqlite（异步 / 同步）与 Node 内置 node:sqlite（DatabaseSync）
 * - 完整覆盖 5 组子仓储（growthRepo / knowledgeRepo / careRepo / coachRepo / voiceRepo）与 11 张业务表
 * - 连接级串行事务队列，支持并发调用 runInTransaction 而不触发 SQLITE_ERROR 嵌套事务冲突
 * - 统一 4.2 节幂等发奖原语：INSERT ... ON CONFLICT(event_key) DO NOTHING
 * - 11 表只读一致性快照导出（exportSnapshot）与导入前强校验单事务整库替换（importSnapshot）
 */

import {
  DIMENSIONS,
  type AdvisorResult,
  type BackupSnapshot,
  type CareNote,
  type CareNoteType,
  type CareProfile,
  type ChatRole,
  type CoachMessage,
  type CoachSession,
  type CoachSessionMode,
  type CoachSessionStatus,
  type CurriculumItemType,
  type CurriculumProgress,
  type CurriculumStatus,
  type DailyCheckin,
  type DailyTasksPayload,
  type Dimension,
  type DimensionXpTotals,
  type ImportantDate,
  type IsoUtcString,
  type KnowledgeItem,
  type KnowledgeSource,
  type LocalDateString,
  type MasteryLevel,
  type MoodScore,
  type ProsodyMetrics,
  type RewardEvent,
  type RewardSourceType,
  type RoleplayReview,
  type ThoughtRecord,
  type VoiceMode,
  type VoiceSession,
  type VoiceSessionStatus,
  type VoiceTranscriptEntry,
  type VoiceTransport,
  type XpLedgerEntry,
} from '../../domain/types';
import type {
  AppRepository,
  CareRepository,
  CoachRepository,
  DateRangeFilter,
  GrowthRepository,
  KnowledgeListFilter,
  KnowledgeRepository,
  TransactionRepository,
  VoiceRepository,
  VoiceSessionListFilter,
} from '../../ports/repository';
import {
  assertValidBackupSnapshot,
  BACKUP_EXPORT_VERSION,
  BACKUP_SCHEMA_VERSION,
  sanitizeBackupSnapshot,
} from '../backup/backupSerializer';
import { SqliteCallAudio } from './sqliteCallAudio';
import { textOnlyCall, sessionOverview, type SessionOverview } from '../../domain/practiceHistory';
import {
  DELETE_ORDER_TABLES,
  runSqliteMigrations,
  type MigrationSqlExecutor,
} from './migrations';

// ---------------------------------------------------------------------------
// 1. 极薄 SqlDriver 抽象与双端驱动适配器（expo-sqlite & node:sqlite）
// ---------------------------------------------------------------------------

export type SqlParam = string | number | null | Uint8Array;

export interface SqlRunResult {
  changes: number;
  lastInsertRowid?: number | bigint;
}

export interface SqlDriver extends MigrationSqlExecutor {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlParam[]): Promise<SqlRunResult>;
  get<T extends Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[]
  ): Promise<T | null>;
  all<T extends Record<string, unknown>>(
    sql: string,
    params?: readonly SqlParam[]
  ): Promise<T[]>;
  close?(): Promise<void>;
}

/** 兼容 expo-sqlite SQLiteDatabase 的异步结构化接口 */
export interface ExpoSqliteAsyncLike {
  execAsync(source: string): Promise<void>;
  runAsync(
    source: string,
    params: SqlParam[]
  ): Promise<{ changes: number; lastInsertRowId?: number }>;
  getFirstAsync<T>(source: string, params: SqlParam[]): Promise<T | null>;
  getAllAsync<T>(source: string, params: SqlParam[]): Promise<T[]>;
  closeAsync?(): Promise<void>;
}

/** 兼容 expo-sqlite SQLiteDatabase 的同步结构化接口 */
export interface ExpoSqliteSyncLike {
  execSync(source: string): void;
  runSync(
    source: string,
    params: SqlParam[]
  ): { changes: number; lastInsertRowId?: number };
  getFirstSync<T>(source: string, params: SqlParam[]): T | null;
  getAllSync<T>(source: string, params: SqlParam[]): T[];
  closeSync?(): void;
}

export type ExpoSqliteLike = ExpoSqliteAsyncLike | ExpoSqliteSyncLike;

function isExpoAsync(db: ExpoSqliteLike): db is ExpoSqliteAsyncLike {
  return typeof (db as ExpoSqliteAsyncLike).runAsync === 'function';
}

/** 将 expo-sqlite（异步或同步实例）适配为统一 SqlDriver */
export function createExpoSqliteDriver(db: ExpoSqliteLike): SqlDriver {
  if (isExpoAsync(db)) {
    return {
      async exec(sql: string): Promise<void> {
        await db.execAsync(sql);
      },
      async run(
        sql: string,
        params: readonly SqlParam[] = []
      ): Promise<SqlRunResult> {
        const res = await db.runAsync(sql, [...params]);
        return {
          changes: Number(res.changes ?? 0),
          lastInsertRowid: res.lastInsertRowId,
        };
      },
      async get<T extends Record<string, unknown>>(
        sql: string,
        params: readonly SqlParam[] = []
      ): Promise<T | null> {
        const row = await db.getFirstAsync<T>(sql, [...params]);
        return row ?? null;
      },
      async all<T extends Record<string, unknown>>(
        sql: string,
        params: readonly SqlParam[] = []
      ): Promise<T[]> {
        return db.getAllAsync<T>(sql, [...params]);
      },
      async close(): Promise<void> {
        if (db.closeAsync) {
          await db.closeAsync();
        }
      },
    };
  }

  return {
    async exec(sql: string): Promise<void> {
      db.execSync(sql);
    },
    async run(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<SqlRunResult> {
      const res = db.runSync(sql, [...params]);
      return {
        changes: Number(res.changes ?? 0),
        lastInsertRowid: res.lastInsertRowId,
      };
    },
    async get<T extends Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<T | null> {
      const row = db.getFirstSync<T>(sql, [...params]);
      return row ?? null;
    },
    async all<T extends Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<T[]> {
      return db.getAllSync<T>(sql, [...params]);
    },
    async close(): Promise<void> {
      if (db.closeSync) {
        db.closeSync();
      }
    },
  };
}

/** 兼容 Node 22+/24 内置 node:sqlite DatabaseSync 的结构化接口 */
export interface NodeSqliteStatementLike {
  run(...params: SqlParam[]): {
    changes: number | bigint;
    lastInsertRowid: number | bigint;
  };
  get(...params: SqlParam[]): unknown;
  all(...params: SqlParam[]): unknown[];
}

export interface NodeSqliteDatabaseLike {
  exec(sql: string): void;
  prepare(sql: string): NodeSqliteStatementLike;
  close(): void;
}

/** 将 Node 内置 node:sqlite DatabaseSync 适配为 SqlDriver（用于真实 SQLite 3 契约测试） */
export function createNodeSqliteDriver(db: NodeSqliteDatabaseLike): SqlDriver {
  return {
    async exec(sql: string): Promise<void> {
      db.exec(sql);
    },
    async run(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<SqlRunResult> {
      const stmt = db.prepare(sql);
      const res = stmt.run(...params);
      return {
        changes: Number(res.changes),
        lastInsertRowid: res.lastInsertRowid,
      };
    },
    async get<T extends Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<T | null> {
      const stmt = db.prepare(sql);
      const row = stmt.get(...params) as T | undefined;
      return row ? ({ ...row } as T) : null;
    },
    async all<T extends Record<string, unknown>>(
      sql: string,
      params: readonly SqlParam[] = []
    ): Promise<T[]> {
      const stmt = db.prepare(sql);
      const rows = stmt.all(...params) as T[];
      return rows.map((row) => ({ ...row }) as T);
    },
    async close(): Promise<void> {
      db.close();
    },
  };
}

// ---------------------------------------------------------------------------
// 2. 行数据与领域实体双向映射
// ---------------------------------------------------------------------------

function parseJsonColumn<T>(raw: unknown, fieldName: string): T {
  if (typeof raw !== 'string') {
    throw new Error(`数据库字段 ${fieldName} 内容异常（非 JSON 字符串）。`);
  }
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`解析数据库 JSON 字段 ${fieldName} 失败：${detail}`);
  }
}

function parseNullableJsonColumn<T>(raw: unknown, fieldName: string): T | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  return parseJsonColumn<T>(raw, fieldName);
}

function toBool(value: unknown): boolean {
  return Number(value) === 1;
}

function toIntBool(value: boolean): number {
  return value ? 1 : 0;
}

function mapCheckinRow(row: Record<string, unknown>): DailyCheckin {
  return {
    date: String(row.date),
    mood: row.mood === null || row.mood === undefined ? null : (Number(row.mood) as MoodScore),
    tasks: parseJsonColumn<DailyTasksPayload>(row.tasks_json, 'daily_checkins.tasks_json'),
    goodThings: parseJsonColumn<string[]>(row.good_things_json, 'daily_checkins.good_things_json'),
    updatedAt: String(row.updated_at),
  };
}

function mapThoughtRow(row: Record<string, unknown>): ThoughtRecord {
  return {
    id: String(row.id),
    date: String(row.date),
    fact: String(row.fact),
    feeling: String(row.feeling),
    assumption: String(row.assumption),
    actionableStep: String(row.actionable_step),
    createdAt: String(row.created_at),
  };
}

function mapRewardEventRow(row: Record<string, unknown>): RewardEvent {
  return {
    eventKey: String(row.event_key),
    sourceType: String(row.source_type) as RewardSourceType,
    sourceId: String(row.source_id),
    createdAt: String(row.created_at),
  };
}

function mapXpLedgerRow(row: Record<string, unknown>): XpLedgerEntry {
  return {
    id: String(row.id),
    eventKey: String(row.event_key),
    dimension: String(row.dimension) as Dimension,
    delta: Number(row.delta),
  };
}

function mapCurriculumRow(row: Record<string, unknown>): CurriculumProgress {
  return {
    itemId: String(row.item_id),
    itemType: String(row.item_type) as CurriculumItemType,
    status: String(row.status) as CurriculumStatus,
    attempts: Number(row.attempts),
    activeAttemptId:
      row.active_attempt_id === null || row.active_attempt_id === undefined
        ? null
        : String(row.active_attempt_id),
    lastChoicePath: parseJsonColumn<string[]>(
      row.last_choice_path_json,
      'curriculum_progress.last_choice_path_json'
    ),
    bookmarked: toBool(row.bookmarked),
    updatedAt: String(row.updated_at),
  };
}

function mapCareProfileRow(row: Record<string, unknown>): CareProfile {
  return {
    id: String(row.id),
    nickname: String(row.nickname),
    relationship: String(row.relationship),
    likes: String(row.likes),
    dislikesTaboos: String(row.dislikes_taboos),
    careDetails: String(row.care_details),
    recentEvents: String(row.recent_events),
    importantDates: parseJsonColumn<ImportantDate[]>(
      row.important_dates_json,
      'care_profiles.important_dates_json'
    ),
    archived: toBool(row.archived),
    updatedAt: String(row.updated_at),
  };
}

function mapCareNoteRow(row: Record<string, unknown>): CareNote {
  return {
    id: String(row.id),
    profileId: String(row.profile_id),
    noteType: String(row.note_type) as CareNoteType,
    content: String(row.content),
    createdAt: String(row.created_at),
  };
}

function mapCoachSessionRow(row: Record<string, unknown>): CoachSession {
  return {
    id: String(row.id),
    mode: String(row.mode) as CoachSessionMode,
    presetId:
      row.preset_id === null || row.preset_id === undefined
        ? null
        : String(row.preset_id),
    title: String(row.title),
    profileId:
      row.profile_id === null || row.profile_id === undefined
        ? null
        : String(row.profile_id),
    isOffline: toBool(row.is_offline),
    endpointId:
      row.endpoint_id === null || row.endpoint_id === undefined
        ? null
        : String(row.endpoint_id),
    context: parseNullableJsonColumn<Record<string, unknown>>(
      row.context_json,
      'coach_sessions.context_json'
    ),
    status: String(row.status) as CoachSessionStatus,
    review: parseNullableJsonColumn<RoleplayReview>(
      row.review_json,
      'coach_sessions.review_json'
    ),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapCoachMessageRow(row: Record<string, unknown>): CoachMessage {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    turnId: String(row.turn_id),
    seq: Number(row.seq),
    role: String(row.role) as ChatRole,
    content: String(row.content),
    structured: parseNullableJsonColumn<AdvisorResult | Record<string, unknown>>(
      row.structured_json,
      'coach_messages.structured_json'
    ),
    createdAt: String(row.created_at),
  };
}

function mapKnowledgeItemRow(row: Record<string, unknown>): KnowledgeItem {
  return {
    id: String(row.id),
    title: String(row.title),
    dimension: String(row.dimension) as Dimension,
    source: String(row.source) as KnowledgeSource,
    sourceLabel: String(row.source_label),
    summary: String(row.summary),
    coreMechanism: String(row.core_mechanism),
    commonPitfall: String(row.common_pitfall),
    mantra: String(row.mantra),
    exampleDialogue: String(row.example_dialogue),
    userNote: String(row.user_note),
    mastery: String(row.mastery) as MasteryLevel,
    nextReviewAt:
      row.next_review_at === null || row.next_review_at === undefined
        ? null
        : String(row.next_review_at),
    reviewCount: Number(row.review_count),
    bookmarked: toBool(row.bookmarked),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    rawSourceText:
      row.raw_source_text === null || row.raw_source_text === undefined
        ? ''
        : String(row.raw_source_text),
    sourceGroupId:
      row.source_group_id === null || row.source_group_id === undefined
        ? null
        : String(row.source_group_id),
    sectionTitle:
      row.section_title === null || row.section_title === undefined
        ? ''
        : String(row.section_title),
    sectionIndex:
      row.section_index === null || row.section_index === undefined
        ? 0
        : Number(row.section_index),
    contentHash:
      row.content_hash === null || row.content_hash === undefined
        ? null
        : String(row.content_hash),
    lastReviewedDate:
      row.last_reviewed_date === null || row.last_reviewed_date === undefined
        ? null
        : String(row.last_reviewed_date),
    localOnly: toBool(row.local_only ?? 0),
    bookId:
      row.book_id === null || row.book_id === undefined
        ? null
        : String(row.book_id),
    bookTitle:
      row.book_title === null || row.book_title === undefined
        ? ''
        : String(row.book_title),
    bookAuthor:
      row.book_author === null || row.book_author === undefined
        ? ''
        : String(row.book_author),
    bookCoverColor:
      row.book_cover_color === null || row.book_cover_color === undefined
        ? ''
        : String(row.book_cover_color),
    chapterId:
      row.chapter_id === null || row.chapter_id === undefined
        ? null
        : String(row.chapter_id),
    chapterIndex:
      row.chapter_index === null || row.chapter_index === undefined
        ? 0
        : Number(row.chapter_index),
    chapterTitle:
      row.chapter_title === null || row.chapter_title === undefined
        ? ''
        : String(row.chapter_title),
    lifeCase:
      row.life_case === null || row.life_case === undefined
        ? ''
        : String(row.life_case),
    ...(row.ai_refined_at ? { aiRefinedAt: String(row.ai_refined_at) } : {}),
  };
}

function mapVoiceSessionRow(row: Record<string, unknown>): VoiceSession {
  return {
    id: String(row.id),
    voiceMode: String(row.voice_mode) as VoiceMode,
    transport: String(row.transport) as VoiceTransport,
    endpointId:
      row.endpoint_id === null || row.endpoint_id === undefined
        ? null
        : String(row.endpoint_id),
    loadedKnowledgeIds: parseJsonColumn<string[]>(
      row.loaded_knowledge_ids_json,
      'voice_sessions.loaded_knowledge_ids_json'
    ),
    citedKnowledgeIds: parseJsonColumn<string[]>(
      row.cited_knowledge_ids_json,
      'voice_sessions.cited_knowledge_ids_json'
    ),
    durationSec: Number(row.duration_sec),
    prosody: parseNullableJsonColumn<ProsodyMetrics>(
      row.prosody_json,
      'voice_sessions.prosody_json'
    ),
    transcript: parseJsonColumn<VoiceTranscriptEntry[]>(
      row.transcript_json,
      'voice_sessions.transcript_json'
    ),
    review: parseNullableJsonColumn<RoleplayReview>(
      row.review_json,
      'voice_sessions.review_json'
    ),
    status: String(row.status) as VoiceSessionStatus,
    isDemo: toBool(row.is_demo ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function createZeroXpTotals(): DimensionXpTotals {
  return {
    sunshine: 0,
    expression: 0,
    empathy: 0,
    cognition: 0,
    charm: 0,
    care: 0,
  };
}

function scoreKnowledgeMatch(item: KnowledgeItem, terms: readonly string[]): number {
  let score = 0;
  const title = item.title.toLowerCase();
  const mantra = item.mantra.toLowerCase();
  const summary = item.summary.toLowerCase();
  const body = [
    item.coreMechanism,
    item.commonPitfall,
    item.exampleDialogue,
    item.userNote,
    item.sourceLabel,
    item.sectionTitle ?? '',
    item.rawSourceText ?? '',
    item.bookTitle ?? '',
    item.bookAuthor ?? '',
    item.chapterTitle ?? '',
    item.lifeCase ?? '',
  ]
    .join('\n')
    .toLowerCase();

  for (const term of terms) {
    if (title.includes(term)) score += 4;
    if (mantra.includes(term)) score += 3;
    if (summary.includes(term)) score += 2;
    if (body.includes(term)) score += 1;
  }
  return score;
}

// ---------------------------------------------------------------------------
// 3. 基于 SqlDriver 的 5 组无锁内部子仓储（供事务内与加锁外层复用）
// ---------------------------------------------------------------------------

function createRawTransactionRepository(driver: SqlDriver, callAudio: SqliteCallAudio): TransactionRepository {
  const growthRepo: GrowthRepository = {
    async getCheckin(date: LocalDateString): Promise<DailyCheckin | null> {
      const row = await driver.get<Record<string, unknown>>(
        'SELECT * FROM daily_checkins WHERE date = ?;',
        [date]
      );
      return row ? mapCheckinRow(row) : null;
    },

    async listCheckins(range?: DateRangeFilter): Promise<DailyCheckin[]> {
      const conditions: string[] = [];
      const params: SqlParam[] = [];
      if (range?.from) {
        conditions.push('date >= ?');
        params.push(range.from);
      }
      if (range?.to) {
        conditions.push('date <= ?');
        params.push(range.to);
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = await driver.all<Record<string, unknown>>(
        `SELECT * FROM daily_checkins ${where} ORDER BY date ASC;`,
        params
      );
      return rows.map(mapCheckinRow);
    },

    async upsertCheckin(checkin: DailyCheckin): Promise<void> {
      await driver.run(
        `INSERT INTO daily_checkins (date, mood, tasks_json, good_things_json, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(date) DO UPDATE SET
           mood = excluded.mood,
           tasks_json = excluded.tasks_json,
           good_things_json = excluded.good_things_json,
           updated_at = excluded.updated_at;`,
        [
          checkin.date,
          checkin.mood,
          JSON.stringify(checkin.tasks),
          JSON.stringify(checkin.goodThings),
          checkin.updatedAt,
        ]
      );
    },

    async insertThoughtRecord(record: ThoughtRecord): Promise<void> {
      await driver.run(
        `INSERT INTO thought_records (id, date, fact, feeling, assumption, actionable_step, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?);`,
        [
          record.id,
          record.date,
          record.fact,
          record.feeling,
          record.assumption,
          record.actionableStep,
          record.createdAt,
        ]
      );
    },

    async getThoughtRecord(id: string): Promise<ThoughtRecord | null> {
      const row = await driver.get<Record<string, unknown>>(
        'SELECT * FROM thought_records WHERE id = ?;',
        [id]
      );
      return row ? mapThoughtRow(row) : null;
    },

    async listThoughtRecords(limit?: number): Promise<ThoughtRecord[]> {
      if (limit !== undefined) {
        const safeLimit = Math.max(0, Math.floor(limit));
        const rows = await driver.all<Record<string, unknown>>(
          'SELECT * FROM thought_records ORDER BY created_at DESC, id DESC LIMIT ?;',
          [safeLimit]
        );
        return rows.map(mapThoughtRow);
      }
      const rows = await driver.all<Record<string, unknown>>(
        'SELECT * FROM thought_records ORDER BY created_at DESC, id DESC;'
      );
      return rows.map(mapThoughtRow);
    },

    async tryInsertRewardEvent(event: RewardEvent): Promise<boolean> {
      const res = await driver.run(
        `INSERT INTO reward_events (event_key, source_type, source_id, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(event_key) DO NOTHING;`,
        [event.eventKey, event.sourceType, event.sourceId, event.createdAt]
      );
      return res.changes > 0;
    },

    async getRewardEvent(eventKey: string): Promise<RewardEvent | null> {
      const row = await driver.get<Record<string, unknown>>(
        'SELECT * FROM reward_events WHERE event_key = ?;',
        [eventKey]
      );
      return row ? mapRewardEventRow(row) : null;
    },

    async listRewardEvents(): Promise<RewardEvent[]> {
      const rows = await driver.all<Record<string, unknown>>(
        'SELECT * FROM reward_events ORDER BY created_at ASC, event_key ASC;'
      );
      return rows.map(mapRewardEventRow);
    },

    async insertXpLedgerEntries(entries: XpLedgerEntry[]): Promise<void> {
      for (const entry of entries) {
        await driver.run(
          `INSERT INTO xp_ledger (id, event_key, dimension, delta)
           VALUES (?, ?, ?, ?);`,
          [entry.id, entry.eventKey, entry.dimension, entry.delta]
        );
      }
    },

    async listXpLedger(): Promise<XpLedgerEntry[]> {
      const rows = await driver.all<Record<string, unknown>>(
        'SELECT * FROM xp_ledger ORDER BY id ASC;'
      );
      return rows.map(mapXpLedgerRow);
    },

    async getXpTotalsByDimension(): Promise<DimensionXpTotals> {
      const totals = createZeroXpTotals();
      const rows = await driver.all<{ dimension: string; total: number }>(
        'SELECT dimension, COALESCE(SUM(delta), 0) AS total FROM xp_ledger GROUP BY dimension;'
      );
      for (const row of rows) {
        const dim = row.dimension as Dimension;
        if (DIMENSIONS.includes(dim)) {
          totals[dim] = Number(row.total ?? 0);
        }
      }
      return totals;
    },
  };

  const upsertSingleKnowledgeItem = async (item: KnowledgeItem): Promise<void> => {
    await driver.run(
      `INSERT INTO knowledge_items (
         id, title, dimension, source, source_label, summary, core_mechanism,
         common_pitfall, mantra, example_dialogue, user_note, mastery,
         next_review_at, review_count, bookmarked, created_at, updated_at,
         raw_source_text, source_group_id, section_title, section_index,
         content_hash, last_reviewed_date, local_only,
         book_id, book_title, book_author, book_cover_color,
         chapter_id, chapter_index, chapter_title, life_case, ai_refined_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         dimension = excluded.dimension,
         source = excluded.source,
         source_label = excluded.source_label,
         summary = excluded.summary,
         core_mechanism = excluded.core_mechanism,
         common_pitfall = excluded.common_pitfall,
         mantra = excluded.mantra,
         example_dialogue = excluded.example_dialogue,
         user_note = excluded.user_note,
         mastery = excluded.mastery,
         next_review_at = excluded.next_review_at,
         review_count = excluded.review_count,
         bookmarked = excluded.bookmarked,
         created_at = excluded.created_at,
         updated_at = excluded.updated_at,
         raw_source_text = excluded.raw_source_text,
         source_group_id = excluded.source_group_id,
         section_title = excluded.section_title,
         section_index = excluded.section_index,
         content_hash = excluded.content_hash,
         last_reviewed_date = excluded.last_reviewed_date,
         local_only = excluded.local_only,
         book_id = excluded.book_id,
         book_title = excluded.book_title,
         book_author = excluded.book_author,
         book_cover_color = excluded.book_cover_color,
         chapter_id = excluded.chapter_id,
         chapter_index = excluded.chapter_index,
         chapter_title = excluded.chapter_title,
         life_case = excluded.life_case,
         ai_refined_at = excluded.ai_refined_at;`,
      [
        item.id,
        item.title,
        item.dimension,
        item.source,
        item.sourceLabel,
        item.summary,
        item.coreMechanism,
        item.commonPitfall,
        item.mantra,
        item.exampleDialogue,
        item.userNote,
        item.mastery,
        item.nextReviewAt,
        item.reviewCount,
        toIntBool(item.bookmarked),
        item.createdAt,
        item.updatedAt,
        item.rawSourceText ?? '',
        item.sourceGroupId ?? null,
        item.sectionTitle ?? '',
        item.sectionIndex ?? 0,
        item.contentHash ?? null,
        item.lastReviewedDate ?? null,
        toIntBool(Boolean(item.localOnly)),
        item.bookId ?? null,
        item.bookTitle ?? '',
        item.bookAuthor ?? '',
        item.bookCoverColor ?? '',
        item.chapterId ?? null,
        item.chapterIndex ?? 0,
        item.chapterTitle ?? '',
        item.lifeCase ?? '',
        item.aiRefinedAt ?? null,
      ]
    );
  };

  const knowledgeRepo: KnowledgeRepository = {
    async getItem(id: string): Promise<KnowledgeItem | null> {
      const row = await driver.get<Record<string, unknown>>(
        'SELECT * FROM knowledge_items WHERE id = ?;',
        [id]
      );
      return row ? mapKnowledgeItemRow(row) : null;
    },

    async listItems(filter?: KnowledgeListFilter): Promise<KnowledgeItem[]> {
      const conditions: string[] = [];
      const params: SqlParam[] = [];
      if (filter?.source !== undefined) {
        conditions.push('source = ?');
        params.push(filter.source);
      }
      if (filter?.dimension !== undefined) {
        conditions.push('dimension = ?');
        params.push(filter.dimension);
      }
      if (filter?.mastery !== undefined) {
        conditions.push('mastery = ?');
        params.push(filter.mastery);
      }
      if (filter?.bookmarked !== undefined) {
        conditions.push('bookmarked = ?');
        params.push(toIntBool(filter.bookmarked));
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = await driver.all<Record<string, unknown>>(
        `SELECT * FROM knowledge_items ${where} ORDER BY created_at ASC, id ASC;`,
        params
      );
      return rows.map(mapKnowledgeItemRow);
    },

    upsertItem: upsertSingleKnowledgeItem,

    async upsertItems(items: KnowledgeItem[]): Promise<void> {
      for (const item of items) {
        await upsertSingleKnowledgeItem(item);
      }
    },

    async deleteItems(ids: readonly string[]): Promise<void> {
      if (ids.length === 0) {
        return;
      }
      for (const id of ids) {
        await driver.run('DELETE FROM knowledge_items WHERE id = ?;', [id]);
      }
    },

    async searchByKeyword(query: string, limit = 10): Promise<KnowledgeItem[]> {
      const normalized = query.trim().toLowerCase();
      if (!normalized || limit <= 0) {
        return [];
      }
      const terms = normalized.split(/\s+/).filter((t) => t.length > 0);
      const rows = await driver.all<Record<string, unknown>>(
        'SELECT * FROM knowledge_items ORDER BY updated_at DESC, id ASC;'
      );
      const scored = rows
        .map(mapKnowledgeItemRow)
        .map((item) => ({ item, score: scoreKnowledgeMatch(item, terms) }))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          return b.item.updatedAt.localeCompare(a.item.updatedAt);
        });
      return scored.slice(0, Math.floor(limit)).map((entry) => entry.item);
    },

    async getCurriculumProgress(
      itemId: string
    ): Promise<CurriculumProgress | null> {
      const row = await driver.get<Record<string, unknown>>(
        'SELECT * FROM curriculum_progress WHERE item_id = ?;',
        [itemId]
      );
      return row ? mapCurriculumRow(row) : null;
    },

    async listCurriculumProgress(
      itemType?: CurriculumItemType
    ): Promise<CurriculumProgress[]> {
      if (itemType !== undefined) {
        const rows = await driver.all<Record<string, unknown>>(
          'SELECT * FROM curriculum_progress WHERE item_type = ? ORDER BY updated_at DESC, item_id ASC;',
          [itemType]
        );
        return rows.map(mapCurriculumRow);
      }
      const rows = await driver.all<Record<string, unknown>>(
        'SELECT * FROM curriculum_progress ORDER BY updated_at DESC, item_id ASC;'
      );
      return rows.map(mapCurriculumRow);
    },

    async upsertCurriculumProgress(
      progress: CurriculumProgress
    ): Promise<void> {
      await driver.run(
        `INSERT INTO curriculum_progress (
           item_id, item_type, status, attempts, active_attempt_id,
           last_choice_path_json, bookmarked, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(item_id) DO UPDATE SET
           item_type = excluded.item_type,
           status = excluded.status,
           attempts = excluded.attempts,
           active_attempt_id = excluded.active_attempt_id,
           last_choice_path_json = excluded.last_choice_path_json,
           bookmarked = excluded.bookmarked,
           updated_at = excluded.updated_at;`,
        [
          progress.itemId,
          progress.itemType,
          progress.status,
          progress.attempts,
          progress.activeAttemptId,
          JSON.stringify(progress.lastChoicePath),
          toIntBool(progress.bookmarked),
          progress.updatedAt,
        ]
      );
    },
  };

  const careRepo: CareRepository = {
    async getProfile(id: string): Promise<CareProfile | null> {
      const row = await driver.get<Record<string, unknown>>(
        'SELECT * FROM care_profiles WHERE id = ?;',
        [id]
      );
      return row ? mapCareProfileRow(row) : null;
    },

    async listProfiles(options?: {
      includeArchived?: boolean;
    }): Promise<CareProfile[]> {
      const includeArchived = options?.includeArchived ?? false;
      const sql = includeArchived
        ? 'SELECT * FROM care_profiles ORDER BY updated_at DESC, id ASC;'
        : 'SELECT * FROM care_profiles WHERE archived = 0 ORDER BY updated_at DESC, id ASC;';
      const rows = await driver.all<Record<string, unknown>>(sql);
      return rows.map(mapCareProfileRow);
    },

    async upsertProfile(profile: CareProfile): Promise<void> {
      await driver.run(
        `INSERT INTO care_profiles (
           id, nickname, relationship, likes, dislikes_taboos, care_details,
           recent_events, important_dates_json, archived, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           nickname = excluded.nickname,
           relationship = excluded.relationship,
           likes = excluded.likes,
           dislikes_taboos = excluded.dislikes_taboos,
           care_details = excluded.care_details,
           recent_events = excluded.recent_events,
           important_dates_json = excluded.important_dates_json,
           archived = excluded.archived,
           updated_at = excluded.updated_at;`,
        [
          profile.id,
          profile.nickname,
          profile.relationship,
          profile.likes,
          profile.dislikesTaboos,
          profile.careDetails,
          profile.recentEvents,
          JSON.stringify(profile.importantDates),
          toIntBool(profile.archived),
          profile.updatedAt,
        ]
      );
    },

    async archiveProfile(
      id: string,
      archived: boolean,
      updatedAt: IsoUtcString
    ): Promise<void> {
      const res = await driver.run(
        'UPDATE care_profiles SET archived = ?, updated_at = ? WHERE id = ?;',
        [toIntBool(archived), updatedAt, id]
      );
      if (res.changes === 0) {
        throw new Error(`找不到指定的人际档案，无法更新归档状态：${id}`);
      }
    },

    async insertNote(note: CareNote): Promise<void> {
      await driver.run(
        `INSERT INTO care_notes (id, profile_id, note_type, content, created_at)
         VALUES (?, ?, ?, ?, ?);`,
        [note.id, note.profileId, note.noteType, note.content, note.createdAt]
      );
    },

    async getNote(id: string): Promise<CareNote | null> {
      const row = await driver.get<Record<string, unknown>>(
        'SELECT * FROM care_notes WHERE id = ?;',
        [id]
      );
      return row ? mapCareNoteRow(row) : null;
    },

    async listNotesByProfile(profileId: string): Promise<CareNote[]> {
      const rows = await driver.all<Record<string, unknown>>(
        'SELECT * FROM care_notes WHERE profile_id = ? ORDER BY created_at DESC, id DESC;',
        [profileId]
      );
      return rows.map(mapCareNoteRow);
    },

    async listAllNotes(): Promise<CareNote[]> {
      const rows = await driver.all<Record<string, unknown>>(
        'SELECT * FROM care_notes ORDER BY created_at DESC, id DESC;'
      );
      return rows.map(mapCareNoteRow);
    },
  };

  const coachRepo: CoachRepository = {
    async getSession(id: string): Promise<CoachSession | null> {
      const row = await driver.get<Record<string, unknown>>(
        'SELECT * FROM coach_sessions WHERE id = ?;',
        [id]
      );
      return row ? mapCoachSessionRow(row) : null;
    },

    async listSessions(mode?: CoachSessionMode): Promise<CoachSession[]> {
      if (mode !== undefined) {
        const rows = await driver.all<Record<string, unknown>>(
          'SELECT * FROM coach_sessions WHERE mode = ? ORDER BY updated_at DESC, id ASC;',
          [mode]
        );
        return rows.map(mapCoachSessionRow);
      }
      const rows = await driver.all<Record<string, unknown>>(
        'SELECT * FROM coach_sessions ORDER BY updated_at DESC, id ASC;'
      );
      return rows.map(mapCoachSessionRow);
    },

    async upsertSession(session: CoachSession): Promise<void> {
      await driver.run(
        `INSERT INTO coach_sessions (
           id, mode, preset_id, title, profile_id, is_offline, endpoint_id,
           context_json, status, review_json, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           mode = excluded.mode,
           preset_id = excluded.preset_id,
           title = excluded.title,
           profile_id = excluded.profile_id,
           is_offline = excluded.is_offline,
           endpoint_id = excluded.endpoint_id,
           context_json = excluded.context_json,
           status = excluded.status,
           review_json = excluded.review_json,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at;`,
        [
          session.id,
          session.mode,
          session.presetId,
          session.title,
          session.profileId,
          toIntBool(session.isOffline),
          session.endpointId,
          session.context === null ? null : JSON.stringify(session.context),
          session.status,
          session.review === null ? null : JSON.stringify(session.review),
          session.createdAt,
          session.updatedAt,
        ]
      );
    },

    async insertMessage(message: CoachMessage): Promise<void> {
      await driver.run(
        `INSERT INTO coach_messages (
           id, session_id, turn_id, seq, role, content, structured_json, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          message.id,
          message.sessionId,
          message.turnId,
          message.seq,
          message.role,
          message.content,
          message.structured === null ? null : JSON.stringify(message.structured),
          message.createdAt,
        ]
      );
    },

    async listMessages(sessionId?: string): Promise<CoachMessage[]> {
      if (sessionId === undefined) {
        const rows = await driver.all<Record<string, unknown>>(
          'SELECT * FROM coach_messages ORDER BY session_id ASC, seq ASC, created_at ASC;'
        );
        return rows.map(mapCoachMessageRow);
      }
      const rows = await driver.all<Record<string, unknown>>(
        'SELECT * FROM coach_messages WHERE session_id = ? ORDER BY seq ASC, created_at ASC;',
        [sessionId]
      );
      return rows.map(mapCoachMessageRow);
    },
  };

  const voiceRepo: VoiceRepository = {
    async getSession(id: string): Promise<VoiceSession | null> {
      const row = await driver.get<Record<string, unknown>>(
        'SELECT * FROM voice_sessions WHERE id = ?;',
        [id]
      );
      return row ? callAudio.hydrate(mapVoiceSessionRow(row)) : null;
    },

    async listSessions(filter?: VoiceSessionListFilter): Promise<VoiceSession[]> {
      const conditions: string[] = [];
      const params: SqlParam[] = [];
      if (filter?.voiceMode !== undefined) {
        conditions.push('voice_mode = ?');
        params.push(filter.voiceMode);
      }
      if (filter?.status !== undefined) {
        conditions.push('status = ?');
        params.push(filter.status);
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      let limitClause = '';
      if (filter?.limit !== undefined) {
        limitClause = ' LIMIT ?';
        params.push(Math.max(0, Math.floor(filter.limit)));
      }
      if (filter?.summary) {
        const list = await driver.all<Record<string, unknown>>(
          `SELECT overview_json FROM voice_sessions ${where} ORDER BY created_at DESC, id DESC${limitClause};`,
          params
        );
        return list.map(row => parseJsonColumn<SessionOverview>(row.overview_json, 'voice_sessions.overview_json'));
      }
      const rows = await driver.all<Record<string, unknown>>(
        `SELECT * FROM voice_sessions ${where} ORDER BY created_at DESC, id DESC${limitClause};`,
        params
      );
      const sessions: VoiceSession[] = [];
      for (const row of rows) sessions.push(await callAudio.hydrate(mapVoiceSessionRow(row)));
      return sessions;
    },

    async discardEmptyAttempt(id: string): Promise<void> {
      await driver.run(
        "DELETE FROM voice_sessions WHERE id = ? AND status = 'active' AND duration_sec = 0 AND transcript_json = '[]' AND review_json IS NULL;",
        [id]
      );
    },

    async upsertSession(session: VoiceSession): Promise<void> {
      if ('clipCounts' in session) throw new Error('会话列表缺少原声，请先读取完整记录。');
      const overview = sessionOverview(session);
      await driver.run(
        `INSERT INTO voice_sessions (
           id, voice_mode, transport, endpoint_id, loaded_knowledge_ids_json,
           cited_knowledge_ids_json, duration_sec, prosody_json, transcript_json,
           review_json, status, is_demo, created_at, updated_at, overview_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           voice_mode = excluded.voice_mode,
           transport = excluded.transport,
           endpoint_id = excluded.endpoint_id,
           loaded_knowledge_ids_json = excluded.loaded_knowledge_ids_json,
           cited_knowledge_ids_json = excluded.cited_knowledge_ids_json,
           duration_sec = excluded.duration_sec,
           prosody_json = excluded.prosody_json,
           transcript_json = excluded.transcript_json,
           overview_json = excluded.overview_json,
           review_json = excluded.review_json,
           status = excluded.status,
           is_demo = excluded.is_demo,
           created_at = excluded.created_at,
           updated_at = excluded.updated_at;`,
        [
          session.id,
          session.voiceMode,
          session.transport,
          session.endpointId,
          JSON.stringify(session.loadedKnowledgeIds),
          JSON.stringify(session.citedKnowledgeIds),
          session.durationSec,
          session.prosody === null ? null : JSON.stringify(session.prosody),
          JSON.stringify(overview.transcript),
          session.review === null ? null : JSON.stringify(session.review),
          session.status,
          toIntBool(Boolean(session.isDemo)),
          session.createdAt,
          session.updatedAt,
          JSON.stringify(overview),
        ]
      );
      await callAudio.sync(session);
    },
  };

  return {
    growthRepo,
    knowledgeRepo,
    careRepo,
    coachRepo,
    voiceRepo,
  };
}

// ---------------------------------------------------------------------------
// 4. SqliteRepository 主实现（互斥事务队列 + 快照导出/导入）
// ---------------------------------------------------------------------------

export class SqliteRepository implements AppRepository {
  private readonly driver: SqlDriver;
  private readonly rawTx: TransactionRepository;
  private readonly callAudio: SqliteCallAudio;
  private lockChain: Promise<void> = Promise.resolve();

  readonly growthRepo: GrowthRepository;
  readonly knowledgeRepo: KnowledgeRepository;
  readonly careRepo: CareRepository;
  readonly coachRepo: CoachRepository;
  readonly voiceRepo: VoiceRepository;

  constructor(driver: SqlDriver) {
    this.driver = driver;
    this.callAudio = new SqliteCallAudio(driver);
    this.rawTx = createRawTransactionRepository(driver, this.callAudio);

    this.growthRepo = {
      getCheckin: (date) => this.withLock(() => this.rawTx.growthRepo.getCheckin(date)),
      listCheckins: (range) =>
        this.withLock(() => this.rawTx.growthRepo.listCheckins(range)),
      upsertCheckin: (checkin) =>
        this.withLock(() => this.rawTx.growthRepo.upsertCheckin(checkin)),
      insertThoughtRecord: (record) =>
        this.withLock(() => this.rawTx.growthRepo.insertThoughtRecord(record)),
      getThoughtRecord: (id) =>
        this.withLock(() => this.rawTx.growthRepo.getThoughtRecord(id)),
      listThoughtRecords: (limit) =>
        this.withLock(() => this.rawTx.growthRepo.listThoughtRecords(limit)),
      tryInsertRewardEvent: (event) =>
        this.withLock(() => this.rawTx.growthRepo.tryInsertRewardEvent(event)),
      getRewardEvent: (eventKey) =>
        this.withLock(() => this.rawTx.growthRepo.getRewardEvent(eventKey)),
      listRewardEvents: () =>
        this.withLock(() => this.rawTx.growthRepo.listRewardEvents()),
      insertXpLedgerEntries: (entries) =>
        this.runInTransaction((tx) => tx.growthRepo.insertXpLedgerEntries(entries)),
      listXpLedger: () => this.withLock(() => this.rawTx.growthRepo.listXpLedger()),
      getXpTotalsByDimension: () =>
        this.withLock(() => this.rawTx.growthRepo.getXpTotalsByDimension()),
    };

    this.knowledgeRepo = {
      getItem: (id) => this.withLock(() => this.rawTx.knowledgeRepo.getItem(id)),
      listItems: (filter) =>
        this.withLock(() => this.rawTx.knowledgeRepo.listItems(filter)),
      upsertItem: (item) =>
        this.withLock(() => this.rawTx.knowledgeRepo.upsertItem(item)),
      upsertItems: (items) =>
        this.runInTransaction((tx) => tx.knowledgeRepo.upsertItems(items)),
      deleteItems: (ids) =>
        this.runInTransaction((tx) => tx.knowledgeRepo.deleteItems!(ids)),
      searchByKeyword: (query, limit) =>
        this.withLock(() => this.rawTx.knowledgeRepo.searchByKeyword!(query, limit)),
      getCurriculumProgress: (itemId) =>
        this.withLock(() => this.rawTx.knowledgeRepo.getCurriculumProgress(itemId)),
      listCurriculumProgress: (itemType) =>
        this.withLock(() => this.rawTx.knowledgeRepo.listCurriculumProgress(itemType)),
      upsertCurriculumProgress: (progress) =>
        this.withLock(() =>
          this.rawTx.knowledgeRepo.upsertCurriculumProgress(progress)
        ),
    };

    this.careRepo = {
      getProfile: (id) => this.withLock(() => this.rawTx.careRepo.getProfile(id)),
      listProfiles: (options) =>
        this.withLock(() => this.rawTx.careRepo.listProfiles(options)),
      upsertProfile: (profile) =>
        this.withLock(() => this.rawTx.careRepo.upsertProfile(profile)),
      archiveProfile: (id, archived, updatedAt) =>
        this.withLock(() =>
          this.rawTx.careRepo.archiveProfile(id, archived, updatedAt)
        ),
      insertNote: (note) =>
        this.withLock(() => this.rawTx.careRepo.insertNote(note)),
      getNote: (id) => this.withLock(() => this.rawTx.careRepo.getNote(id)),
      listNotesByProfile: (profileId) =>
        this.withLock(() => this.rawTx.careRepo.listNotesByProfile(profileId)),
      listAllNotes: () => this.withLock(() => this.rawTx.careRepo.listAllNotes()),
    };

    this.coachRepo = {
      getSession: (id) => this.withLock(() => this.rawTx.coachRepo.getSession(id)),
      listSessions: (mode) =>
        this.withLock(() => this.rawTx.coachRepo.listSessions(mode)),
      upsertSession: (session) =>
        this.withLock(() => this.rawTx.coachRepo.upsertSession(session)),
      insertMessage: (message) =>
        this.withLock(() => this.rawTx.coachRepo.insertMessage(message)),
      listMessages: (sessionId) =>
        this.withLock(() => this.rawTx.coachRepo.listMessages(sessionId)),
    };

    this.voiceRepo = {
      getSession: (id) => this.withLock(() => this.rawTx.voiceRepo.getSession(id)),
      listSessions: (filter) =>
        this.withLock(() => this.rawTx.voiceRepo.listSessions(filter)),
      discardEmptyAttempt: (id) => this.withLock(() => this.rawTx.voiceRepo.discardEmptyAttempt(id)),
      upsertSession: (session) =>
        this.runInTransaction(tx => tx.voiceRepo.upsertSession(session)),
    };
  }

  /** 串行化同一 SQLite 连接上的操作，杜绝并发事务嵌套冲突 */
  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.lockChain;
    let release!: () => void;
    this.lockChain = new Promise<void>((resolve) => {
      release = resolve;
    });

    return prev.then(async () => {
      try {
        return await fn();
      } catch (err) {
        // Row IDs from rolled-back inserts can be reused.
        this.callAudio.clear();
        throw err;
      } finally {
        release();
      }
    });
  }

  async initialize(): Promise<void> {
    await this.withLock(async () => {
      await runSqliteMigrations(this.driver);
      // Backfill one audio-bearing row at a time, including after interrupted upgrades.
      const missing = await this.driver.all<{id: string}>('SELECT id FROM voice_sessions WHERE overview_json IS NULL;');
      for (const { id } of missing) {
        const session = await this.rawTx.voiceRepo.getSession(id);
        if (session) await this.driver.run(
          'UPDATE voice_sessions SET overview_json = ? WHERE id = ? AND overview_json IS NULL;',
          [JSON.stringify(sessionOverview(session)), id]
        );
      }
    });
  }

  async runInTransaction<T>(
    work: (tx: TransactionRepository) => Promise<T>
  ): Promise<T> {
    return this.withLock(async () => {
      await this.driver.exec('BEGIN IMMEDIATE;');
      try {
        const result = await work(this.rawTx);
        await this.driver.exec('COMMIT;');
        return result;
      } catch (err) {
        try {
          await this.driver.exec('ROLLBACK;');
        } catch {
          // 若事务已被 SQLite 自动回滚，忽略二次 ROLLBACK 报错并抛出原始异常
        }
        throw err;
      }
    });
  }

  async exportSnapshot(options?: { omitAudio?: boolean }): Promise<BackupSnapshot> {
    return this.withLock(async () => {
      await this.driver.exec('BEGIN DEFERRED;');
      try {
        const [
          dailyCheckins,
          thoughtRecords,
          rewardEvents,
          xpLedger,
          curriculumProgress,
          careProfiles,
          careNotes,
          coachSessions,
          coachMessagesRows,
          knowledgeItems,
          voiceSessions,
        ] = await Promise.all([
          this.rawTx.growthRepo.listCheckins(),
          this.rawTx.growthRepo.listThoughtRecords(),
          this.rawTx.growthRepo.listRewardEvents(),
          this.rawTx.growthRepo.listXpLedger(),
          this.rawTx.knowledgeRepo.listCurriculumProgress(),
          this.rawTx.careRepo.listProfiles({ includeArchived: true }),
          this.rawTx.careRepo.listAllNotes(),
          this.rawTx.coachRepo.listSessions(),
          this.driver.all<Record<string, unknown>>(
            'SELECT * FROM coach_messages ORDER BY session_id ASC, seq ASC, id ASC;'
          ),
          this.rawTx.knowledgeRepo.listItems(),
          this.rawTx.voiceRepo.listSessions({ summary: options?.omitAudio }),
        ]);

        await this.driver.exec('COMMIT;');

        const snapshot: BackupSnapshot = {
          exportVersion: BACKUP_EXPORT_VERSION,
          schemaVersion: BACKUP_SCHEMA_VERSION,
          exportedAt: new Date().toISOString(),
          tables: {
            daily_checkins: dailyCheckins,
            thought_records: thoughtRecords,
            reward_events: rewardEvents,
            xp_ledger: xpLedger,
            curriculum_progress: curriculumProgress,
            care_profiles: careProfiles,
            care_notes: careNotes,
            coach_sessions: coachSessions,
            coach_messages: coachMessagesRows.map(mapCoachMessageRow),
            knowledge_items: knowledgeItems,
            voice_sessions: options?.omitAudio ? voiceSessions.map(textOnlyCall) : voiceSessions,
          },
        };

        return sanitizeBackupSnapshot(snapshot);
      } catch (err) {
        try {
          await this.driver.exec('ROLLBACK;');
        } catch {
          // 忽略回滚失败，保留原始异常
        }
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(`导出 SQLite 数据快照失败：${detail}`);
      }
    });
  }

  async importSnapshot(snapshot: BackupSnapshot): Promise<void> {
    // 导入前严格两步校验：校验失败立即抛出，绝不触碰原库
    const validated = assertValidBackupSnapshot(snapshot);
    const { tables } = validated;

    await this.runInTransaction(async (tx) => {
      // 1. 按子表优先顺序清空全部 11 张业务表
      this.callAudio.clear();
      for (const tableName of DELETE_ORDER_TABLES) {
        await this.driver.run(`DELETE FROM ${tableName};`);
      }

      // 2. 按父表优先顺序写入全部 11 张业务表
      for (const row of tables.daily_checkins) {
        await tx.growthRepo.upsertCheckin(row);
      }
      for (const row of tables.thought_records) {
        await tx.growthRepo.insertThoughtRecord(row);
      }
      for (const row of tables.reward_events) {
        await tx.growthRepo.tryInsertRewardEvent(row);
      }
      if (tables.xp_ledger.length > 0) {
        await tx.growthRepo.insertXpLedgerEntries(tables.xp_ledger);
      }
      for (const row of tables.curriculum_progress) {
        await tx.knowledgeRepo.upsertCurriculumProgress(row);
      }
      for (const row of tables.care_profiles) {
        await tx.careRepo.upsertProfile(row);
      }
      for (const row of tables.care_notes) {
        await tx.careRepo.insertNote(row);
      }
      for (const row of tables.coach_sessions) {
        await tx.coachRepo.upsertSession(row);
      }
      for (const row of tables.coach_messages) {
        await tx.coachRepo.insertMessage(row);
      }
      if (tables.knowledge_items.length > 0) {
        await tx.knowledgeRepo.upsertItems(tables.knowledge_items);
      }
      for (const row of tables.voice_sessions) {
        await tx.voiceRepo.upsertSession(row);
      }
    });
  }

  async close(): Promise<void> {
    await this.withLock(async () => {
      this.callAudio.clear();
      if (this.driver.close) {
        await this.driver.close();
      }
    });
  }
}
