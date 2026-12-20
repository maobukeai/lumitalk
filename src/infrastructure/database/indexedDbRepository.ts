/**
 * 晴语（LumiTalk）v2.0 Web IndexedDB 持久化仓储实现（AppRepository）
 *
 * 与 SqliteRepository 严格保持等价契约：
 * - 11 个对象存储（object store）与 SQLite 11 张业务表一一对应
 * - 唯一组合索引：xp_ledger(eventKey, dimension)、coach_messages(sessionId, turnId, role)、coach_messages(sessionId, seq)
 * - 显式校验 CHECK 与 FOREIGN KEY 约束，任一约束违背或回调抛错均通过 idbTx.abort() 整事务回滚
 * - 单 readwrite 事务内直接串联 IDB 请求（无多余微任务挂起），规避 TransactionInactiveError
 * - 支持通过 options.indexedDB 注入 fake-indexeddb 在 Vitest 中执行真实集成契约测试
 */

import {
  CARE_NOTE_TYPES,
  CHAT_ROLES,
  COACH_SESSION_MODES,
  COACH_SESSION_STATUSES,
  CURRICULUM_ITEM_TYPES,
  CURRICULUM_STATUSES,
  DIMENSIONS,
  KNOWLEDGE_SOURCES,
  MASTERY_LEVELS,
  REWARD_SOURCE_TYPES,
  VOICE_MODES,
  VOICE_SESSION_STATUSES,
  VOICE_TRANSPORTS,
  type BackupSnapshot,
  type CareNote,
  type CareProfile,
  type CoachMessage,
  type CoachSession,
  type CoachSessionMode,
  type CurriculumItemType,
  type CurriculumProgress,
  type DailyCheckin,
  type DimensionXpTotals,
  type IsoUtcString,
  type KnowledgeItem,
  type LocalDateString,
  type RewardEvent,
  type ThoughtRecord,
  type VoiceSession,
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
import { BUSINESS_TABLE_NAMES, type BusinessTableName } from './migrations';

import { textOnlyCall, sessionOverview } from '../../domain/practiceHistory';

export const INDEXED_DB_NAME = 'lumitalk_v2';

export const INDEXED_DB_VERSION = 5;

const OVERVIEWS = 'voice_session_overviews';
type LocalStore = BusinessTableName | typeof OVERVIEWS;
const ALL_STORES: readonly LocalStore[] = [...BUSINESS_TABLE_NAMES, OVERVIEWS];

export interface IndexedDbRepositoryOptions {
  dbName?: string;
  indexedDB?: IDBFactory;
}

// ---------------------------------------------------------------------------
// 1. 辅助工具：深拷贝、约束校验与零多余微任务 IDB 请求封装
// ---------------------------------------------------------------------------

function cloneValue<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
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

function assertInList<T extends string>(
  value: string,
  allowed: readonly T[],
  label: string
): void {
  if (!allowed.includes(value as T)) {
    throw new Error(`IndexedDB 约束校验失败：${label} 非法值 "${value}"。`);
  }
}

function validateCheckinConstraints(checkin: DailyCheckin): void {
  if (
    checkin.mood !== null &&
    (!Number.isInteger(checkin.mood) || checkin.mood < 1 || checkin.mood > 5)
  ) {
    throw new Error(`daily_checkins.mood 必须为 null 或 1..5 整数。`);
  }
}

function validateRewardEventConstraints(event: RewardEvent): void {
  assertInList(event.sourceType, REWARD_SOURCE_TYPES, 'reward_events.sourceType');
  if (!event.eventKey || !event.sourceId) {
    throw new Error('reward_events.eventKey 与 sourceId 不能为空。');
  }
}

function validateXpLedgerConstraints(entry: XpLedgerEntry): void {
  assertInList(entry.dimension, DIMENSIONS, 'xp_ledger.dimension');
  if (!Number.isInteger(entry.delta) || entry.delta <= 0) {
    throw new Error(`xp_ledger.delta 必须为大于 0 的整数，收到：${entry.delta}`);
  }
}

function validateCurriculumConstraints(progress: CurriculumProgress): void {
  assertInList(progress.itemType, CURRICULUM_ITEM_TYPES, 'curriculum_progress.itemType');
  assertInList(progress.status, CURRICULUM_STATUSES, 'curriculum_progress.status');
  if (!Number.isInteger(progress.attempts) || progress.attempts < 0) {
    throw new Error('curriculum_progress.attempts 必须为非负整数。');
  }
}

function validateCareNoteConstraints(note: CareNote): void {
  assertInList(note.noteType, CARE_NOTE_TYPES, 'care_notes.noteType');
}

function validateCoachSessionConstraints(session: CoachSession): void {
  assertInList(session.mode, COACH_SESSION_MODES, 'coach_sessions.mode');
  assertInList(session.status, COACH_SESSION_STATUSES, 'coach_sessions.status');
}

function validateCoachMessageConstraints(message: CoachMessage): void {
  assertInList(message.role, CHAT_ROLES, 'coach_messages.role');
  if (!Number.isInteger(message.seq) || message.seq < 0) {
    throw new Error('coach_messages.seq 必须为非负整数。');
  }
}

function validateKnowledgeItemConstraints(item: KnowledgeItem): void {
  assertInList(item.dimension, DIMENSIONS, 'knowledge_items.dimension');
  assertInList(item.source, KNOWLEDGE_SOURCES, 'knowledge_items.source');
  assertInList(item.mastery, MASTERY_LEVELS, 'knowledge_items.mastery');
  if (!Number.isInteger(item.reviewCount) || item.reviewCount < 0) {
    throw new Error('knowledge_items.reviewCount 必须为非负整数。');
  }
  if (
    item.sectionIndex !== undefined &&
    (!Number.isInteger(item.sectionIndex) || item.sectionIndex < 0)
  ) {
    throw new Error('knowledge_items.sectionIndex 必须为非负整数。');
  }
  if (item.localOnly !== undefined && typeof item.localOnly !== 'boolean') {
    throw new Error('knowledge_items.localOnly 必须为布尔值。');
  }
  if (
    item.chapterIndex !== undefined &&
    (!Number.isInteger(item.chapterIndex) || item.chapterIndex < 0)
  ) {
    throw new Error('knowledge_items.chapterIndex 必须为非负整数。');
  }
}

function normalizeKnowledgeItem(item: KnowledgeItem): KnowledgeItem {
  return {
    ...cloneValue(item),
    rawSourceText: item.rawSourceText ?? '',
    sourceGroupId: item.sourceGroupId ?? null,
    sectionTitle: item.sectionTitle ?? '',
    sectionIndex: item.sectionIndex ?? 0,
    contentHash: item.contentHash ?? null,
    lastReviewedDate: item.lastReviewedDate ?? null,
    localOnly: Boolean(item.localOnly),
    bookId: item.bookId ?? null,
    bookTitle: item.bookTitle ?? '',
    bookAuthor: item.bookAuthor ?? '',
    bookCoverColor: item.bookCoverColor ?? '',
    chapterId: item.chapterId ?? null,
    chapterIndex: item.chapterIndex ?? 0,
    chapterTitle: item.chapterTitle ?? '',
    lifeCase: item.lifeCase ?? '',
  };
}

function normalizeVoiceSession(session: VoiceSession): VoiceSession {
  return {
    ...cloneValue(session),
    isDemo: Boolean(session.isDemo),
  };
}

function validateVoiceSessionConstraints(session: VoiceSession): void {
  assertInList(session.voiceMode, VOICE_MODES, 'voice_sessions.voiceMode');
  assertInList(session.transport, VOICE_TRANSPORTS, 'voice_sessions.transport');
  assertInList(session.status, VOICE_SESSION_STATUSES, 'voice_sessions.status');
  if (!Number.isInteger(session.durationSec) || session.durationSec < 0) {
    throw new Error('voice_sessions.durationSec 必须为非负整数。');
  }
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('IndexedDB 请求执行失败。'));
  });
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
// 2. Schema 建表（11 个 Object Store + 唯一组合索引）
// ---------------------------------------------------------------------------

function ensureSchema(db: IDBDatabase, upgradeTx?: IDBTransaction | null): void {
  if (!db.objectStoreNames.contains('daily_checkins')) {
    db.createObjectStore('daily_checkins', { keyPath: 'date' });
  }

  if (!db.objectStoreNames.contains('thought_records')) {
    const store = db.createObjectStore('thought_records', { keyPath: 'id' });
    store.createIndex('idx_thought_date', 'date', { unique: false });
  }

  if (!db.objectStoreNames.contains('reward_events')) {
    const store = db.createObjectStore('reward_events', { keyPath: 'eventKey' });
    store.createIndex('idx_reward_source', ['sourceType', 'sourceId'], {
      unique: false,
    });
  }

  if (!db.objectStoreNames.contains('xp_ledger')) {
    const store = db.createObjectStore('xp_ledger', { keyPath: 'id' });
    store.createIndex('idx_xp_dimension', 'dimension', { unique: false });
    store.createIndex('uniq_xp_event_dim', ['eventKey', 'dimension'], {
      unique: true,
    });
  }

  if (!db.objectStoreNames.contains('curriculum_progress')) {
    const store = db.createObjectStore('curriculum_progress', {
      keyPath: 'itemId',
    });
    store.createIndex('idx_curriculum_type', 'itemType', { unique: false });
  }

  if (!db.objectStoreNames.contains('care_profiles')) {
    db.createObjectStore('care_profiles', { keyPath: 'id' });
  }

  if (!db.objectStoreNames.contains('care_notes')) {
    const store = db.createObjectStore('care_notes', { keyPath: 'id' });
    store.createIndex('idx_care_notes_profile', 'profileId', { unique: false });
  }

  if (!db.objectStoreNames.contains('coach_sessions')) {
    const store = db.createObjectStore('coach_sessions', { keyPath: 'id' });
    store.createIndex('idx_coach_sessions_mode', 'mode', { unique: false });
  }

  if (!db.objectStoreNames.contains('coach_messages')) {
    const store = db.createObjectStore('coach_messages', { keyPath: 'id' });
    store.createIndex('idx_coach_messages_session', 'sessionId', {
      unique: false,
    });
    store.createIndex(
      'uniq_coach_msg_turn_role',
      ['sessionId', 'turnId', 'role'],
      { unique: true }
    );
    store.createIndex('uniq_coach_msg_session_seq', ['sessionId', 'seq'], {
      unique: true,
    });
  }

  let knowledgeStore: IDBObjectStore | null = null;
  if (!db.objectStoreNames.contains('knowledge_items')) {
    knowledgeStore = db.createObjectStore('knowledge_items', { keyPath: 'id' });
    knowledgeStore.createIndex('idx_knowledge_dimension', 'dimension', {
      unique: false,
    });
    knowledgeStore.createIndex('idx_knowledge_source', 'source', {
      unique: false,
    });
    knowledgeStore.createIndex('idx_knowledge_mastery', 'mastery', {
      unique: false,
    });
  } else if (upgradeTx) {
    knowledgeStore = upgradeTx.objectStore('knowledge_items');
  }

  if (knowledgeStore) {
    if (!knowledgeStore.indexNames.contains('idx_knowledge_source_group')) {
      knowledgeStore.createIndex('idx_knowledge_source_group', 'sourceGroupId', {
        unique: false,
      });
    }
    if (!knowledgeStore.indexNames.contains('idx_knowledge_content_hash')) {
      knowledgeStore.createIndex('idx_knowledge_content_hash', 'contentHash', {
        unique: false,
      });
    }
    if (!knowledgeStore.indexNames.contains('idx_knowledge_items_book_id')) {
      knowledgeStore.createIndex('idx_knowledge_items_book_id', 'bookId', {
        unique: false,
      });
    }
  }

  if (!db.objectStoreNames.contains('voice_sessions')) {
    const store = db.createObjectStore('voice_sessions', { keyPath: 'id' });
    store.createIndex('idx_voice_sessions_mode', 'voiceMode', { unique: false });
  }
  if (!db.objectStoreNames.contains(OVERVIEWS)) {
    const index = db.createObjectStore(OVERVIEWS, { keyPath: 'id' });
    const cursor = upgradeTx?.objectStore('voice_sessions').openCursor();
    if (cursor) cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      index.put(sessionOverview(row.value as VoiceSession));
      row.continue();
    };
  }
}

// ---------------------------------------------------------------------------
// 3. 单 IDBTransaction 绑定的 5 组子仓储
// ---------------------------------------------------------------------------

function createTransactionScopedRepository(
  idbTx: IDBTransaction
): TransactionRepository {
  // 同事务内同步记录已抢占的 reward eventKey，防止同事务内并发 Promise.all 重复插入
  const claimedRewardKeysInTx = new Set<string>();

  const storeOf = (name: LocalStore): IDBObjectStore =>
    idbTx.objectStore(name);

  const growthRepo: GrowthRepository = {
    getCheckin(date: LocalDateString): Promise<DailyCheckin | null> {
      return requestToPromise(storeOf('daily_checkins').get(date)).then((row) =>
        row ? cloneValue(row as DailyCheckin) : null
      );
    },

    listCheckins(range?: DateRangeFilter): Promise<DailyCheckin[]> {
      return requestToPromise(storeOf('daily_checkins').getAll()).then((rows) => {
        const list = (rows as DailyCheckin[])
          .filter((item) => {
            if (range?.from && item.date < range.from) return false;
            if (range?.to && item.date > range.to) return false;
            return true;
          })
          .sort((a, b) => a.date.localeCompare(b.date));
        return list.map(cloneValue);
      });
    },

    upsertCheckin(checkin: DailyCheckin): Promise<void> {
      validateCheckinConstraints(checkin);
      return requestToPromise(
        storeOf('daily_checkins').put(cloneValue(checkin))
      ).then(() => undefined);
    },

    insertThoughtRecord(record: ThoughtRecord): Promise<void> {
      return requestToPromise(
        storeOf('thought_records').add(cloneValue(record))
      ).then(() => undefined);
    },

    getThoughtRecord(id: string): Promise<ThoughtRecord | null> {
      return requestToPromise(storeOf('thought_records').get(id)).then((row) =>
        row ? cloneValue(row as ThoughtRecord) : null
      );
    },

    listThoughtRecords(limit?: number): Promise<ThoughtRecord[]> {
      return requestToPromise(storeOf('thought_records').getAll()).then(
        (rows) => {
          const sorted = (rows as ThoughtRecord[]).sort((a, b) => {
            const cmp = b.createdAt.localeCompare(a.createdAt);
            return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
          });
          const sliced =
            limit !== undefined
              ? sorted.slice(0, Math.max(0, Math.floor(limit)))
              : sorted;
          return sliced.map(cloneValue);
        }
      );
    },

    tryInsertRewardEvent(event: RewardEvent): Promise<boolean> {
      validateRewardEventConstraints(event);
      if (claimedRewardKeysInTx.has(event.eventKey)) {
        return Promise.resolve(false);
      }

      const store = storeOf('reward_events');
      const payload = cloneValue(event);

      // 直接在 getReq.onsuccess 回调内同步发起 store.add，零额外微任务间隔
      return new Promise<boolean>((resolve, reject) => {
        const getReq = store.get(event.eventKey);
        getReq.onerror = () =>
          reject(getReq.error ?? new Error('查询奖励事件失败。'));
        getReq.onsuccess = () => {
          if (getReq.result !== undefined || claimedRewardKeysInTx.has(event.eventKey)) {
            resolve(false);
            return;
          }
          claimedRewardKeysInTx.add(event.eventKey);
          const addReq = store.add(payload);
          addReq.onsuccess = () => resolve(true);
          addReq.onerror = (ev) => {
            if (addReq.error?.name === 'ConstraintError') {
              // 阻止 ConstraintError 冒泡导致整个事务意外中止
              ev.preventDefault();
              ev.stopPropagation();
              resolve(false);
              return;
            }
            reject(addReq.error ?? new Error('写入奖励事件失败。'));
          };
        };
      });
    },

    getRewardEvent(eventKey: string): Promise<RewardEvent | null> {
      return requestToPromise(storeOf('reward_events').get(eventKey)).then(
        (row) => (row ? cloneValue(row as RewardEvent) : null)
      );
    },

    listRewardEvents(): Promise<RewardEvent[]> {
      return requestToPromise(storeOf('reward_events').getAll()).then((rows) =>
        (rows as RewardEvent[])
          .sort((a, b) => {
            const cmp = a.createdAt.localeCompare(b.createdAt);
            return cmp !== 0 ? cmp : a.eventKey.localeCompare(b.eventKey);
          })
          .map(cloneValue)
      );
    },

    insertXpLedgerEntries(entries: XpLedgerEntry[]): Promise<void> {
      if (entries.length === 0) {
        return Promise.resolve();
      }
      for (const entry of entries) {
        validateXpLedgerConstraints(entry);
      }

      const rewardStore = storeOf('reward_events');
      const xpStore = storeOf('xp_ledger');

      return new Promise<void>((resolve, reject) => {
        let idx = 0;

        const insertNext = (): void => {
          if (idx >= entries.length) {
            resolve();
            return;
          }
          const entry = entries[idx]!;
          idx += 1;

          // 外键校验：xp_ledger.eventKey -> reward_events(eventKey)
          const fkReq = rewardStore.get(entry.eventKey);
          fkReq.onerror = () =>
            reject(fkReq.error ?? new Error('校验 xp_ledger 外键失败。'));
          fkReq.onsuccess = () => {
            if (fkReq.result === undefined) {
              reject(
                new Error(
                  `外键约束失败：xp_ledger.eventKey 引用了不存在的 reward_events（${entry.eventKey}）。`
                )
              );
              return;
            }
            const addReq = xpStore.add(cloneValue(entry));
            addReq.onerror = () =>
              reject(
                addReq.error ??
                  new Error(
                    `写入 xp_ledger 失败（可能违反唯一约束 id=${entry.id} 或 (eventKey, dimension)）。`
                  )
              );
            addReq.onsuccess = () => insertNext();
          };
        };

        insertNext();
      });
    },

    listXpLedger(): Promise<XpLedgerEntry[]> {
      return requestToPromise(storeOf('xp_ledger').getAll()).then((rows) =>
        (rows as XpLedgerEntry[])
          .sort((a, b) => a.id.localeCompare(b.id))
          .map(cloneValue)
      );
    },

    getXpTotalsByDimension(): Promise<DimensionXpTotals> {
      return requestToPromise(storeOf('xp_ledger').getAll()).then((rows) => {
        const totals = createZeroXpTotals();
        for (const row of rows as XpLedgerEntry[]) {
          if (DIMENSIONS.includes(row.dimension)) {
            totals[row.dimension] += row.delta;
          }
        }
        return totals;
      });
    },
  };

  const knowledgeRepo: KnowledgeRepository = {
    getItem(id: string): Promise<KnowledgeItem | null> {
      return requestToPromise(storeOf('knowledge_items').get(id)).then((row) =>
        row ? normalizeKnowledgeItem(row as KnowledgeItem) : null
      );
    },

    listItems(filter?: KnowledgeListFilter): Promise<KnowledgeItem[]> {
      return requestToPromise(storeOf('knowledge_items').getAll()).then(
        (rows) =>
          (rows as KnowledgeItem[])
            .filter((item) => {
              if (filter?.source !== undefined && item.source !== filter.source) {
                return false;
              }
              if (
                filter?.dimension !== undefined &&
                item.dimension !== filter.dimension
              ) {
                return false;
              }
              if (
                filter?.mastery !== undefined &&
                item.mastery !== filter.mastery
              ) {
                return false;
              }
              if (
                filter?.bookmarked !== undefined &&
                item.bookmarked !== filter.bookmarked
              ) {
                return false;
              }
              return true;
            })
            .sort((a, b) => {
              const cmp = a.createdAt.localeCompare(b.createdAt);
              return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
            })
            .map(normalizeKnowledgeItem)
      );
    },

    upsertItem(item: KnowledgeItem): Promise<void> {
      validateKnowledgeItemConstraints(item);
      return requestToPromise(
        storeOf('knowledge_items').put(normalizeKnowledgeItem(item))
      ).then(() => undefined);
    },

    upsertItems(items: KnowledgeItem[]): Promise<void> {
      if (items.length === 0) {
        return Promise.resolve();
      }
      for (const item of items) {
        validateKnowledgeItemConstraints(item);
      }
      const store = storeOf('knowledge_items');
      return new Promise<void>((resolve, reject) => {
        let idx = 0;
        const putNext = (): void => {
          if (idx >= items.length) {
            resolve();
            return;
          }
          const req = store.put(normalizeKnowledgeItem(items[idx]!));
          idx += 1;
          req.onerror = () =>
            reject(req.error ?? new Error('批量写入 knowledge_items 失败。'));
          req.onsuccess = () => putNext();
        };
        putNext();
      });
    },

    deleteItems(ids: readonly string[]): Promise<void> {
      if (ids.length === 0) {
        return Promise.resolve();
      }
      const store = storeOf('knowledge_items');
      return new Promise<void>((resolve, reject) => {
        let idx = 0;
        const deleteNext = (): void => {
          if (idx >= ids.length) {
            resolve();
            return;
          }
          const req = store.delete(ids[idx]!);
          idx += 1;
          req.onerror = () =>
            reject(req.error ?? new Error('批量删除 knowledge_items 失败。'));
          req.onsuccess = () => deleteNext();
        };
        deleteNext();
      });
    },

    searchByKeyword(query: string, limit = 10): Promise<KnowledgeItem[]> {
      const normalized = query.trim().toLowerCase();
      if (!normalized || limit <= 0) {
        return Promise.resolve([]);
      }
      const terms = normalized.split(/\s+/).filter((t) => t.length > 0);
      return requestToPromise(storeOf('knowledge_items').getAll()).then(
        (rows) =>
          (rows as KnowledgeItem[])
            .map(normalizeKnowledgeItem)
            .map((item) => ({ item, score: scoreKnowledgeMatch(item, terms) }))
            .filter((entry) => entry.score > 0)
            .sort((a, b) => {
              if (b.score !== a.score) return b.score - a.score;
              return b.item.updatedAt.localeCompare(a.item.updatedAt);
            })
            .slice(0, Math.floor(limit))
            .map((entry) => entry.item)
      );
    },

    getCurriculumProgress(
      itemId: string
    ): Promise<CurriculumProgress | null> {
      return requestToPromise(storeOf('curriculum_progress').get(itemId)).then(
        (row) => (row ? cloneValue(row as CurriculumProgress) : null)
      );
    },

    listCurriculumProgress(
      itemType?: CurriculumItemType
    ): Promise<CurriculumProgress[]> {
      return requestToPromise(storeOf('curriculum_progress').getAll()).then(
        (rows) =>
          (rows as CurriculumProgress[])
            .filter((item) =>
              itemType !== undefined ? item.itemType === itemType : true
            )
            .sort((a, b) => {
              const cmp = b.updatedAt.localeCompare(a.updatedAt);
              return cmp !== 0 ? cmp : a.itemId.localeCompare(b.itemId);
            })
            .map(cloneValue)
      );
    },

    upsertCurriculumProgress(progress: CurriculumProgress): Promise<void> {
      validateCurriculumConstraints(progress);
      return requestToPromise(
        storeOf('curriculum_progress').put(cloneValue(progress))
      ).then(() => undefined);
    },
  };

  const careRepo: CareRepository = {
    getProfile(id: string): Promise<CareProfile | null> {
      return requestToPromise(storeOf('care_profiles').get(id)).then((row) =>
        row ? cloneValue(row as CareProfile) : null
      );
    },

    listProfiles(options?: {
      includeArchived?: boolean;
    }): Promise<CareProfile[]> {
      const includeArchived = options?.includeArchived ?? false;
      return requestToPromise(storeOf('care_profiles').getAll()).then((rows) =>
        (rows as CareProfile[])
          .filter((p) => (includeArchived ? true : !p.archived))
          .sort((a, b) => {
            const cmp = b.updatedAt.localeCompare(a.updatedAt);
            return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
          })
          .map(cloneValue)
      );
    },

    upsertProfile(profile: CareProfile): Promise<void> {
      return requestToPromise(
        storeOf('care_profiles').put(cloneValue(profile))
      ).then(() => undefined);
    },

    archiveProfile(
      id: string,
      archived: boolean,
      updatedAt: IsoUtcString
    ): Promise<void> {
      const store = storeOf('care_profiles');
      return new Promise<void>((resolve, reject) => {
        const getReq = store.get(id);
        getReq.onerror = () =>
          reject(getReq.error ?? new Error('读取人际档案失败。'));
        getReq.onsuccess = () => {
          const existing = getReq.result as CareProfile | undefined;
          if (!existing) {
            reject(
              new Error(`找不到指定的人际档案，无法更新归档状态：${id}`)
            );
            return;
          }
          const updated: CareProfile = {
            ...cloneValue(existing),
            archived,
            updatedAt,
          };
          const putReq = store.put(updated);
          putReq.onerror = () =>
            reject(putReq.error ?? new Error('更新人际档案归档状态失败。'));
          putReq.onsuccess = () => resolve();
        };
      });
    },

    insertNote(note: CareNote): Promise<void> {
      validateCareNoteConstraints(note);
      const profileStore = storeOf('care_profiles');
      const noteStore = storeOf('care_notes');

      return new Promise<void>((resolve, reject) => {
        const fkReq = profileStore.get(note.profileId);
        fkReq.onerror = () =>
          reject(fkReq.error ?? new Error('校验 care_notes 外键失败。'));
        fkReq.onsuccess = () => {
          if (fkReq.result === undefined) {
            reject(
              new Error(
                `外键约束失败：care_notes.profileId 引用了不存在的 care_profiles（${note.profileId}）。`
              )
            );
            return;
          }
          const addReq = noteStore.add(cloneValue(note));
          addReq.onerror = () =>
            reject(addReq.error ?? new Error('写入 care_notes 失败。'));
          addReq.onsuccess = () => resolve();
        };
      });
    },

    getNote(id: string): Promise<CareNote | null> {
      return requestToPromise(storeOf('care_notes').get(id)).then((row) =>
        row ? cloneValue(row as CareNote) : null
      );
    },

    listNotesByProfile(profileId: string): Promise<CareNote[]> {
      const index = storeOf('care_notes').index('idx_care_notes_profile');
      return requestToPromise(index.getAll(profileId)).then((rows) =>
        (rows as CareNote[])
          .sort((a, b) => {
            const cmp = b.createdAt.localeCompare(a.createdAt);
            return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
          })
          .map(cloneValue)
      );
    },

    listAllNotes(): Promise<CareNote[]> {
      return requestToPromise(storeOf('care_notes').getAll()).then((rows) =>
        (rows as CareNote[])
          .sort((a, b) => {
            const cmp = b.createdAt.localeCompare(a.createdAt);
            return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
          })
          .map(cloneValue)
      );
    },
  };

  const coachRepo: CoachRepository = {
    getSession(id: string): Promise<CoachSession | null> {
      return requestToPromise(storeOf('coach_sessions').get(id)).then((row) =>
        row ? cloneValue(row as CoachSession) : null
      );
    },

    listSessions(mode?: CoachSessionMode): Promise<CoachSession[]> {
      return requestToPromise(storeOf('coach_sessions').getAll()).then((rows) =>
        (rows as CoachSession[])
          .filter((s) => (mode !== undefined ? s.mode === mode : true))
          .sort((a, b) => {
            const cmp = b.updatedAt.localeCompare(a.updatedAt);
            return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
          })
          .map(cloneValue)
      );
    },

    upsertSession(session: CoachSession): Promise<void> {
      validateCoachSessionConstraints(session);
      const sessionStore = storeOf('coach_sessions');

      if (session.profileId === null) {
        return requestToPromise(sessionStore.put(cloneValue(session))).then(
          () => undefined
        );
      }

      const profileStore = storeOf('care_profiles');
      return new Promise<void>((resolve, reject) => {
        const fkReq = profileStore.get(session.profileId!);
        fkReq.onerror = () =>
          reject(fkReq.error ?? new Error('校验 coach_sessions 外键失败。'));
        fkReq.onsuccess = () => {
          if (fkReq.result === undefined) {
            reject(
              new Error(
                `外键约束失败：coach_sessions.profileId 引用了不存在的 care_profiles（${session.profileId}）。`
              )
            );
            return;
          }
          const putReq = sessionStore.put(cloneValue(session));
          putReq.onerror = () =>
            reject(putReq.error ?? new Error('写入 coach_sessions 失败。'));
          putReq.onsuccess = () => resolve();
        };
      });
    },

    insertMessage(message: CoachMessage): Promise<void> {
      validateCoachMessageConstraints(message);
      const sessionStore = storeOf('coach_sessions');
      const msgStore = storeOf('coach_messages');

      return new Promise<void>((resolve, reject) => {
        const fkReq = sessionStore.get(message.sessionId);
        fkReq.onerror = () =>
          reject(fkReq.error ?? new Error('校验 coach_messages 外键失败。'));
        fkReq.onsuccess = () => {
          if (fkReq.result === undefined) {
            reject(
              new Error(
                `外键约束失败：coach_messages.sessionId 引用了不存在的 coach_sessions（${message.sessionId}）。`
              )
            );
            return;
          }
          const addReq = msgStore.add(cloneValue(message));
          addReq.onerror = () =>
            reject(
              addReq.error ??
                new Error(
                  `写入 coach_messages 失败（可能违反唯一约束 sessionId=${message.sessionId}, turnId=${message.turnId}, seq=${message.seq}）。`
                )
            );
          addReq.onsuccess = () => resolve();
        };
      });
    },

    listMessages(sessionId?: string): Promise<CoachMessage[]> {
      const index = storeOf('coach_messages').index('idx_coach_messages_session');
      return requestToPromise(index.getAll(sessionId)).then((rows) =>
        (rows as CoachMessage[])
          .sort((a, b) => {
            if (a.seq !== b.seq) return a.seq - b.seq;
            return a.createdAt.localeCompare(b.createdAt);
          })
          .map(cloneValue)
      );
    },
  };

  const voiceRepo: VoiceRepository = {
    getSession(id: string): Promise<VoiceSession | null> {
      return requestToPromise(storeOf('voice_sessions').get(id)).then((row) =>
        row ? normalizeVoiceSession(row as VoiceSession) : null
      );
    },

    listSessions(filter?: VoiceSessionListFilter): Promise<VoiceSession[]> {
      return requestToPromise(storeOf(filter?.summary ? OVERVIEWS : 'voice_sessions').getAll()).then(
        (rows) => {
          const sorted = (rows as VoiceSession[])
            .filter((s) =>
              (filter?.voiceMode === undefined || s.voiceMode === filter.voiceMode) &&
              (filter?.status === undefined || s.status === filter.status)
            )
            .sort((a, b) => {
              const cmp = b.createdAt.localeCompare(a.createdAt);
              return cmp !== 0 ? cmp : b.id.localeCompare(a.id);
            });
          const sliced =
            filter?.limit !== undefined
              ? sorted.slice(0, Math.max(0, Math.floor(filter.limit)))
              : sorted;
          return sliced.map(normalizeVoiceSession);
        }
      );
    },

    async discardEmptyAttempt(id: string): Promise<void> {
      const item = await voiceRepo.getSession(id);
      if (!item || item.status !== 'active' || item.review || item.durationSec !== 0 || item.transcript.length) return;
      await Promise.all([
        requestToPromise(storeOf('voice_sessions').delete(id)),
        requestToPromise(storeOf(OVERVIEWS).delete(id)),
      ]);
    },

    upsertSession(session: VoiceSession): Promise<void> {
      if ('clipCounts' in session) throw new Error('会话列表缺少原声，请先读取完整记录。');
      validateVoiceSessionConstraints(session);
      return Promise.all([
        requestToPromise(storeOf('voice_sessions').put(normalizeVoiceSession(session))),
        requestToPromise(storeOf(OVERVIEWS).put(sessionOverview(session))),
      ]).then(() => undefined);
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
// 4. IndexedDbRepository 主实现
// ---------------------------------------------------------------------------

export class IndexedDbRepository implements AppRepository {
  private readonly dbName: string;
  private readonly idbFactory: IDBFactory | undefined;
  private db: IDBDatabase | null = null;
  private writeLockChain: Promise<void> = Promise.resolve();

  readonly growthRepo: GrowthRepository;
  readonly knowledgeRepo: KnowledgeRepository;
  readonly careRepo: CareRepository;
  readonly coachRepo: CoachRepository;
  readonly voiceRepo: VoiceRepository;

  constructor(options: IndexedDbRepositoryOptions = {}) {
    this.dbName = options.dbName ?? INDEXED_DB_NAME;
    this.idbFactory = options.indexedDB;

    this.growthRepo = {
      getCheckin: (date) =>
        this.runReadonly(['daily_checkins'], (tx) =>
          tx.growthRepo.getCheckin(date)
        ),
      listCheckins: (range) =>
        this.runReadonly(['daily_checkins'], (tx) =>
          tx.growthRepo.listCheckins(range)
        ),
      upsertCheckin: (checkin) =>
        this.runInTransaction((tx) => tx.growthRepo.upsertCheckin(checkin)),
      insertThoughtRecord: (record) =>
        this.runInTransaction((tx) =>
          tx.growthRepo.insertThoughtRecord(record)
        ),
      getThoughtRecord: (id) =>
        this.runReadonly(['thought_records'], (tx) =>
          tx.growthRepo.getThoughtRecord(id)
        ),
      listThoughtRecords: (limit) =>
        this.runReadonly(['thought_records'], (tx) =>
          tx.growthRepo.listThoughtRecords(limit)
        ),
      tryInsertRewardEvent: (event) =>
        this.runInTransaction((tx) => tx.growthRepo.tryInsertRewardEvent(event)),
      getRewardEvent: (eventKey) =>
        this.runReadonly(['reward_events'], (tx) =>
          tx.growthRepo.getRewardEvent(eventKey)
        ),
      listRewardEvents: () =>
        this.runReadonly(['reward_events'], (tx) =>
          tx.growthRepo.listRewardEvents()
        ),
      insertXpLedgerEntries: (entries) =>
        this.runInTransaction((tx) =>
          tx.growthRepo.insertXpLedgerEntries(entries)
        ),
      listXpLedger: () =>
        this.runReadonly(['xp_ledger'], (tx) => tx.growthRepo.listXpLedger()),
      getXpTotalsByDimension: () =>
        this.runReadonly(['xp_ledger'], (tx) =>
          tx.growthRepo.getXpTotalsByDimension()
        ),
    };

    this.knowledgeRepo = {
      getItem: (id) =>
        this.runReadonly(['knowledge_items'], (tx) =>
          tx.knowledgeRepo.getItem(id)
        ),
      listItems: (filter) =>
        this.runReadonly(['knowledge_items'], (tx) =>
          tx.knowledgeRepo.listItems(filter)
        ),
      upsertItem: (item) =>
        this.runInTransaction((tx) => tx.knowledgeRepo.upsertItem(item)),
      upsertItems: (items) =>
        this.runInTransaction((tx) => tx.knowledgeRepo.upsertItems(items)),
      deleteItems: (ids) =>
        this.runInTransaction((tx) => tx.knowledgeRepo.deleteItems!(ids)),
      searchByKeyword: (query, limit) =>
        this.runReadonly(['knowledge_items'], (tx) =>
          tx.knowledgeRepo.searchByKeyword!(query, limit)
        ),
      getCurriculumProgress: (itemId) =>
        this.runReadonly(['curriculum_progress'], (tx) =>
          tx.knowledgeRepo.getCurriculumProgress(itemId)
        ),
      listCurriculumProgress: (itemType) =>
        this.runReadonly(['curriculum_progress'], (tx) =>
          tx.knowledgeRepo.listCurriculumProgress(itemType)
        ),
      upsertCurriculumProgress: (progress) =>
        this.runInTransaction((tx) =>
          tx.knowledgeRepo.upsertCurriculumProgress(progress)
        ),
    };

    this.careRepo = {
      getProfile: (id) =>
        this.runReadonly(['care_profiles'], (tx) => tx.careRepo.getProfile(id)),
      listProfiles: (options) =>
        this.runReadonly(['care_profiles'], (tx) =>
          tx.careRepo.listProfiles(options)
        ),
      upsertProfile: (profile) =>
        this.runInTransaction((tx) => tx.careRepo.upsertProfile(profile)),
      archiveProfile: (id, archived, updatedAt) =>
        this.runInTransaction((tx) =>
          tx.careRepo.archiveProfile(id, archived, updatedAt)
        ),
      insertNote: (note) =>
        this.runInTransaction((tx) => tx.careRepo.insertNote(note)),
      getNote: (id) =>
        this.runReadonly(['care_notes'], (tx) => tx.careRepo.getNote(id)),
      listNotesByProfile: (profileId) =>
        this.runReadonly(['care_notes'], (tx) =>
          tx.careRepo.listNotesByProfile(profileId)
        ),
      listAllNotes: () =>
        this.runReadonly(['care_notes'], (tx) => tx.careRepo.listAllNotes()),
    };

    this.coachRepo = {
      getSession: (id) =>
        this.runReadonly(['coach_sessions'], (tx) =>
          tx.coachRepo.getSession(id)
        ),
      listSessions: (mode) =>
        this.runReadonly(['coach_sessions'], (tx) =>
          tx.coachRepo.listSessions(mode)
        ),
      upsertSession: (session) =>
        this.runInTransaction((tx) => tx.coachRepo.upsertSession(session)),
      insertMessage: (message) =>
        this.runInTransaction((tx) => tx.coachRepo.insertMessage(message)),
      listMessages: (sessionId) =>
        this.runReadonly(['coach_messages'], (tx) =>
          tx.coachRepo.listMessages(sessionId)
        ),
    };

    this.voiceRepo = {
      getSession: (id) =>
        this.runReadonly(['voice_sessions'], (tx) =>
          tx.voiceRepo.getSession(id)
        ),
      listSessions: (filter) =>
        this.runReadonly([filter?.summary ? OVERVIEWS : 'voice_sessions'], (tx) =>
          tx.voiceRepo.listSessions(filter)
        ),
      discardEmptyAttempt: (id) => this.runInTransaction(tx => tx.voiceRepo.discardEmptyAttempt(id)),
      upsertSession: (session) =>
        this.runInTransaction((tx) => tx.voiceRepo.upsertSession(session)),
    };
  }

  private getFactory(): IDBFactory {
    const factory = this.idbFactory ?? globalThis.indexedDB;
    if (!factory) {
      throw new Error(
        '当前运行环境不支持 IndexedDB，无法初始化 Web 本地数据库。'
      );
    }
    return factory;
  }

  private requireDb(): IDBDatabase {
    if (!this.db) {
      throw new Error(
        'IndexedDbRepository 尚未初始化，请先调用 initialize()。'
      );
    }
    return this.db;
  }

  /** 在创建 readwrite IDBTransaction 前排队串行化，避免并发事务长时间阻塞或竞态 */
  private withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.writeLockChain;
    let release!: () => void;
    this.writeLockChain = new Promise<void>((resolve) => {
      release = resolve;
    });

    return prev.then(async () => {
      try {
        return await fn();
      } finally {
        release();
      }
    });
  }

  async initialize(): Promise<void> {
    if (this.db) {
      return;
    }

    const factory = this.getFactory();
    this.db = await new Promise<IDBDatabase>((resolve, reject) => {
      const openReq = factory.open(this.dbName, INDEXED_DB_VERSION);

      openReq.onupgradeneeded = () => {
        try {
          ensureSchema(openReq.result, openReq.transaction);
        } catch (err) {
          reject(err);
        }
      };

      openReq.onsuccess = () => resolve(openReq.result);
      openReq.onerror = () =>
        reject(
          new Error(
            `打开 IndexedDB 数据库失败：${openReq.error?.message ?? '未知错误'}`
          )
        );
      openReq.onblocked = () =>
        reject(
          new Error('IndexedDB 数据库被其他标签页占用，请关闭旧页面后重试。')
        );
    });
  }

  private async runReadonly<T>(
    stores: readonly LocalStore[],
    work: (tx: TransactionRepository) => Promise<T>
  ): Promise<T> {
    const db = this.requireDb();
    const idbTx = db.transaction([...stores], 'readonly');
    const txRepo = createTransactionScopedRepository(idbTx);
    return work(txRepo);
  }

  async runInTransaction<T>(
    work: (tx: TransactionRepository) => Promise<T>
  ): Promise<T> {
    return this.withWriteLock(async () => {
      const db = this.requireDb();
      const idbTx = db.transaction([...ALL_STORES], 'readwrite');
      const txRepo = createTransactionScopedRepository(idbTx);

      const txDone = new Promise<void>((resolve, reject) => {
        idbTx.oncomplete = () => resolve();
        idbTx.onabort = () =>
          reject(idbTx.error ?? new Error('IndexedDB 事务已中止回滚。'));
        idbTx.onerror = () =>
          reject(idbTx.error ?? new Error('IndexedDB 事务执行出错。'));
      });

      let result: T;
      try {
        result = await work(txRepo);
      } catch (workError) {
        try {
          idbTx.abort();
        } catch {
          // 事务可能已自动中止，忽略二次 abort 报错
        }
        await txDone.catch(() => undefined);
        throw workError;
      }

      await txDone;
      return result;
    });
  }

  async exportSnapshot(options?: { omitAudio?: boolean }): Promise<BackupSnapshot> {
    // 排队等待进行中的写事务结束，再在单一只读事务中读取全部 11 个存储，保证一致性视图
    return this.withWriteLock(async () => {
      const db = this.requireDb();
      const idbTx = db.transaction([...ALL_STORES], 'readonly');
      const txRepo = createTransactionScopedRepository(idbTx);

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
          coachMessagesRaw,
          knowledgeItems,
          voiceSessions,
        ] = await Promise.all([
          txRepo.growthRepo.listCheckins(),
          txRepo.growthRepo.listThoughtRecords(),
          txRepo.growthRepo.listRewardEvents(),
          txRepo.growthRepo.listXpLedger(),
          txRepo.knowledgeRepo.listCurriculumProgress(),
          txRepo.careRepo.listProfiles({ includeArchived: true }),
          txRepo.careRepo.listAllNotes(),
          txRepo.coachRepo.listSessions(),
          requestToPromise(idbTx.objectStore('coach_messages').getAll()),
          txRepo.knowledgeRepo.listItems(),
          txRepo.voiceRepo.listSessions({ summary: options?.omitAudio }),
        ]);

        const coachMessages = (coachMessagesRaw as CoachMessage[])
          .sort((a, b) => {
            const sCmp = a.sessionId.localeCompare(b.sessionId);
            if (sCmp !== 0) return sCmp;
            if (a.seq !== b.seq) return a.seq - b.seq;
            return a.id.localeCompare(b.id);
          })
          .map(cloneValue);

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
            coach_messages: coachMessages,
            knowledge_items: knowledgeItems,
            voice_sessions: options?.omitAudio ? voiceSessions.map(textOnlyCall) : voiceSessions,
          },
        };

        return sanitizeBackupSnapshot(snapshot);
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new Error(`导出 IndexedDB 数据快照失败：${detail}`);
      }
    });
  }

  async importSnapshot(snapshot: BackupSnapshot): Promise<void> {
    // 导入前严格两步校验：校验失败立即抛出，绝不触碰原库
    const validated = assertValidBackupSnapshot(snapshot);
    const { tables } = validated;

    await this.withWriteLock(async () => {
      const db = this.requireDb();
      const idbTx = db.transaction([...ALL_STORES], 'readwrite');
      const txRepo = createTransactionScopedRepository(idbTx);

      const txDone = new Promise<void>((resolve, reject) => {
        idbTx.oncomplete = () => resolve();
        idbTx.onabort = () =>
          reject(idbTx.error ?? new Error('导入快照时 IndexedDB 事务中止回滚。'));
        idbTx.onerror = () =>
          reject(idbTx.error ?? new Error('导入快照时 IndexedDB 事务失败。'));
      });

      try {
        // 1. 清空全部 11 个对象存储
        await Promise.all(
          ALL_STORES.map((storeName) =>
            requestToPromise(idbTx.objectStore(storeName).clear())
          )
        );

        // 2. 按父表优先顺序重新写入全部 11 张业务表
        for (const row of tables.daily_checkins) {
          await txRepo.growthRepo.upsertCheckin(row);
        }
        for (const row of tables.thought_records) {
          await txRepo.growthRepo.insertThoughtRecord(row);
        }
        for (const row of tables.reward_events) {
          await txRepo.growthRepo.tryInsertRewardEvent(row);
        }
        if (tables.xp_ledger.length > 0) {
          await txRepo.growthRepo.insertXpLedgerEntries(tables.xp_ledger);
        }
        for (const row of tables.curriculum_progress) {
          await txRepo.knowledgeRepo.upsertCurriculumProgress(row);
        }
        for (const row of tables.care_profiles) {
          await txRepo.careRepo.upsertProfile(row);
        }
        for (const row of tables.care_notes) {
          await txRepo.careRepo.insertNote(row);
        }
        for (const row of tables.coach_sessions) {
          await txRepo.coachRepo.upsertSession(row);
        }
        for (const row of tables.coach_messages) {
          await txRepo.coachRepo.insertMessage(row);
        }
        if (tables.knowledge_items.length > 0) {
          await txRepo.knowledgeRepo.upsertItems(tables.knowledge_items);
        }
        for (const row of tables.voice_sessions) {
          await txRepo.voiceRepo.upsertSession(row);
        }
      } catch (err) {
        try {
          idbTx.abort();
        } catch {
          // 忽略二次 abort 错误
        }
        await txDone.catch(() => undefined);
        throw err;
      }

      await txDone;
    });
  }

  async close(): Promise<void> {
    await this.withWriteLock(async () => {
      if (this.db) {
        this.db.close();
        this.db = null;
      }
    });
  }
}
