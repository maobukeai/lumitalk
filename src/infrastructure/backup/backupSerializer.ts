/**
 * 晴语（LumiTalk）v2.0 11 表备份导出序列化与导入前两步校验器
 *
 * 安全与一致性保证（设计规格第 4.3、8.1 节）：
 * 1. 导出按 11 张业务表白名单构造快照，递归剥离任意扩展 JSON 中的密钥/凭证字段，确保 API Key 永不落入备份文件；
 * 2. 导入前执行两步严格校验（结构与版本校验 + BackupSnapshotSchema 强校验 + 主键/组合键/外键/reward_events 一致性核查）；
 * 3. 任何校验失败均返回详细中文错误（或抛出 BackupValidationError），绝不触碰原库。
 */

import { hasSensitiveCredentialsInUrl } from '../../domain/serviceAddress';
import { AI_QUIZ_BANK } from '../../content/knowledgeBase';
import { MICRO_ACTIONS_POOL } from '../../content/microActions';
import { SCENARIO_MAP } from '../../content/scenarios';
import { REWARD_XP_CONSTANTS } from '../../domain/growthEngine';
import { parseDynamicQuizId } from '../../domain/knowledgeEngine';
import {
  BackupSnapshotSchema,
  LATEST_BACKUP_SCHEMA_VERSION,
  SUPPORTED_BACKUP_SCHEMA_VERSIONS,
} from '../../domain/schemas';
import {
  CHECKIN_TASK_SLOTS,
  type BackupReadingState,
  type BackupSnapshot,
  type BackupTables,
  type CheckinTaskSlot,
  type Dimension,
  type RewardSourceType,
  type XpLedgerEntry,
} from '../../domain/types';
import { BUSINESS_TABLE_NAMES } from '../database/migrations';
import { comicBackupIssue } from './comicBackup';

export const BACKUP_EXPORT_VERSION = 1 as const;
export const BACKUP_SCHEMA_VERSION = LATEST_BACKUP_SCHEMA_VERSION;
export { LATEST_BACKUP_SCHEMA_VERSION, SUPPORTED_BACKUP_SCHEMA_VERSIONS };

export const BACKUP_EXPORT_NOTICE =
  '导出文件将包含你的全部 11 项成长记录、阅读进度、书签、划线笔记与收藏回复，但不包含任何 API 密钥或书源凭证。请妥善保管导出文件。';

const SECRET_KEY_PATTERNS: readonly RegExp[] = [
  /^api[_-]?key$/i,
  /^secret([_-]?key)?$/i,
  /^(access|refresh|auth|bearer)[_-]?token$/i,
  /^token$/i,
  /^password$/i,
  /^authorization$/i,
  /^private[_-]?key$/i,
  /^client[_-]?secret$/i,
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function isSecretKeyName(key: string): boolean {
  return SECRET_KEY_PATTERNS.some((pattern) => pattern.test(key));
}

/** 递归检测对象中是否夹带任何敏感密钥字段，返回命中的字段路径 */
export function findSecretFieldPaths(
  value: unknown,
  prefix = ''
): string[] {
  const hits: string[] = [];

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findSecretFieldPaths(value[i], `${prefix}[${i}]`));
    }
    return hits;
  }

  if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (isSecretKeyName(key)) {
        hits.push(path);
      } else {
        hits.push(...findSecretFieldPaths(child, path));
      }
    }
  }

  return hits;
}

export { hasSensitiveCredentialsInUrl };

/**
 * 对备份中的 readingState 执行额外安全净化：
 * 剥离 `bookCoversByBookId` 中包含 userinfo 或临时签名/凭据查询参数的 URL，避免凭据落入导出 JSON。
 */
export function sanitizeBackupReadingState(
  readingState: BackupReadingState
): BackupReadingState {
  const stripped = stripSecretFields(readingState);
  if (!stripped.bookCoversByBookId) {
    return stripped;
  }

  const safeCovers: Record<string, string> = {};
  for (const [bookId, rawUri] of Object.entries(stripped.bookCoversByBookId)) {
    if (typeof rawUri !== 'string') continue;
    const trimmedUri = rawUri.trim();
    if (trimmedUri.length === 0) continue;
    if (hasSensitiveCredentialsInUrl(trimmedUri)) {
      continue;
    }
    safeCovers[bookId] = trimmedUri;
  }

  return {
    ...stripped,
    bookCoversByBookId: safeCovers,
  };
}

/** 递归剥离任意 JSON 对象中的敏感密钥字段，返回深拷贝后的安全值 */
export function stripSecretFields<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripSecretFields(item)) as unknown as T;
  }

  if (typeof value === 'object' && value !== null) {
    const clean: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (isSecretKeyName(key)) {
        continue;
      }
      clean[key] = stripSecretFields(child);
    }
    return clean as T;
  }

  return value;
}

export class BackupValidationError extends Error {
  readonly issues: readonly string[];

  constructor(message: string, issues: readonly string[]) {
    super(message);
    this.name = 'BackupValidationError';
    this.issues = [...issues];
  }
}

export type BackupValidationResult =
  | {
      readonly ok: true;
      readonly snapshot: BackupSnapshot;
      readonly hasReadingState: boolean;
    }
  | {
      readonly ok: false;
      readonly message: string;
      readonly issues: readonly string[];
    };

/**
 * 按 11 张业务表白名单构造干净的备份快照副本，并清除任意扩展 JSON 中的敏感字段。
 */
export function sanitizeBackupSnapshot(snapshot: BackupSnapshot): BackupSnapshot {
  const srcTables = snapshot.tables;
  const cleanTables: BackupTables = {
    daily_checkins: stripSecretFields(srcTables.daily_checkins),
    thought_records: stripSecretFields(srcTables.thought_records),
    reward_events: stripSecretFields(srcTables.reward_events),
    xp_ledger: stripSecretFields(srcTables.xp_ledger),
    curriculum_progress: stripSecretFields(srcTables.curriculum_progress),
    care_profiles: stripSecretFields(srcTables.care_profiles),
    care_notes: stripSecretFields(srcTables.care_notes),
    coach_sessions: stripSecretFields(srcTables.coach_sessions),
    coach_messages: stripSecretFields(srcTables.coach_messages),
    knowledge_items: stripSecretFields(srcTables.knowledge_items).map((item) => ({
      ...item,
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
    })),
    voice_sessions: stripSecretFields(srcTables.voice_sessions).map((session) => ({
      ...session,
      isDemo: Boolean(session.isDemo),
    })),
  };

  const cleanReadingState =
    snapshot.readingState !== undefined
      ? sanitizeBackupReadingState(snapshot.readingState)
      : undefined;

  return {
    exportVersion: snapshot.exportVersion,
    schemaVersion: snapshot.schemaVersion,
    exportedAt: snapshot.exportedAt,
    tables: cleanTables,
    ...(snapshot.archivedKnowledgeIds ? { archivedKnowledgeIds: [...snapshot.archivedKnowledgeIds] } : {}),
    ...(snapshot.comicAssets ? { comicAssets: stripSecretFields(snapshot.comicAssets) } : {}),
    ...(cleanReadingState !== undefined
      ? { readingState: cleanReadingState }
      : {}),
  };
}

function formatZodIssues(
  issues: readonly { path: readonly PropertyKey[]; message: string }[]
): string[] {
  return issues.map((issue) => {
    const pathText = issue.path.length > 0 ? issue.path.map(String).join('.') : '根节点';
    return `[${pathText}] ${issue.message}`;
  });
}

export interface XpLedgerSourceRule {
  readonly minSingleDelta: number;
  readonly maxSingleDelta: number;
  readonly exactDelta?: number;
  readonly maxEventTotal: number;
  readonly minEntries: number;
  readonly maxEntries: number;
  readonly allowedDimensions?: readonly Dimension[];
}

export const XP_LEDGER_LIMITS_BY_SOURCE_TYPE: Readonly<
  Record<RewardSourceType, XpLedgerSourceRule>
> = {
  checkin: {
    minSingleDelta: REWARD_XP_CONSTANTS.CHECKIN_SLOT,
    maxSingleDelta: REWARD_XP_CONSTANTS.CHECKIN_SLOT,
    exactDelta: REWARD_XP_CONSTANTS.CHECKIN_SLOT,
    maxEventTotal: REWARD_XP_CONSTANTS.CHECKIN_SLOT,
    minEntries: 1,
    maxEntries: 1,
  },
  thought: {
    minSingleDelta: REWARD_XP_CONSTANTS.THOUGHT_RECORD,
    maxSingleDelta: REWARD_XP_CONSTANTS.THOUGHT_RECORD,
    exactDelta: REWARD_XP_CONSTANTS.THOUGHT_RECORD,
    maxEventTotal: REWARD_XP_CONSTANTS.THOUGHT_RECORD,
    minEntries: 1,
    maxEntries: 1,
    allowedDimensions: ['cognition'],
  },
  knowledge: {
    minSingleDelta: REWARD_XP_CONSTANTS.KNOWLEDGE_FIRST_LEARN,
    maxSingleDelta: REWARD_XP_CONSTANTS.KNOWLEDGE_FIRST_LEARN,
    exactDelta: REWARD_XP_CONSTANTS.KNOWLEDGE_FIRST_LEARN,
    maxEventTotal: REWARD_XP_CONSTANTS.KNOWLEDGE_FIRST_LEARN,
    minEntries: 1,
    maxEntries: 1,
  },
  quiz: {
    minSingleDelta: REWARD_XP_CONSTANTS.QUIZ_PASS,
    maxSingleDelta: REWARD_XP_CONSTANTS.QUIZ_PASS,
    exactDelta: REWARD_XP_CONSTANTS.QUIZ_PASS,
    maxEventTotal: REWARD_XP_CONSTANTS.QUIZ_PASS,
    minEntries: 1,
    maxEntries: 1,
  },
  care_log: {
    minSingleDelta: REWARD_XP_CONSTANTS.CARE_ACTION,
    maxSingleDelta: REWARD_XP_CONSTANTS.CARE_ACTION,
    exactDelta: REWARD_XP_CONSTANTS.CARE_ACTION,
    maxEventTotal: REWARD_XP_CONSTANTS.CARE_ACTION,
    minEntries: 1,
    maxEntries: 1,
    allowedDimensions: ['care'],
  },
  roleplay: {
    minSingleDelta: 2,
    maxSingleDelta: 10,
    maxEventTotal: 20,
    minEntries: 1,
    maxEntries: 2,
    allowedDimensions: ['empathy', 'expression'],
  },
  voice_session: {
    minSingleDelta: 2,
    maxSingleDelta: 10,
    maxEventTotal: 20,
    minEntries: 1,
    maxEntries: 2,
    allowedDimensions: ['empathy', 'expression'],
  },
  scenario: {
    minSingleDelta: 1,
    maxSingleDelta: 40,
    maxEventTotal: 40,
    minEntries: 1,
    maxEntries: 1,
  },
  card: {
    minSingleDelta: 1,
    maxSingleDelta: 20,
    maxEventTotal: 20,
    minEntries: 1,
    maxEntries: 1,
  },
};

const MICRO_ACTION_DIMENSION_BY_ID = new Map<string, Dimension>(
  MICRO_ACTIONS_POOL.map((action) => [action.id, action.dimension])
);

const QUIZ_BANK_KNOWLEDGE_ID_BY_QUIZ_ID = new Map<string, string>(
  AI_QUIZ_BANK.map((q) => [q.id, q.knowledgeId])
);

function parseRewardEventKeyTuple(eventKey: string): string[] | null {
  try {
    const parsed: unknown = JSON.parse(eventKey);
    if (
      !Array.isArray(parsed) ||
      parsed.length < 2 ||
      !parsed.every((part) => typeof part === 'string' && part.trim().length > 0)
    ) {
      return null;
    }
    return parsed as string[];
  } catch {
    return null;
  }
}

/**
 * 第二步深度业务一致性核查（补充 BackupSnapshotSchema）：
 * 1. 双向 1:1 对账：每笔 `xp_ledger` 必须对应 `reward_events`，每个 `reward_events` 也必须对应非空且条目数合规的 `xp_ledger`（删流水留事件必须拒绝）；
 * 2. 严格防篡改：按 `sourceType` 校验单笔金额、累计金额、合法维度集合与业务实体维度/分数一致性（如 `checkin` 固定 5 XP，`energy/gratitude` 固定 `sunshine`，`action` 必须与打卡记录及微行动维度一致）；
 * 3. `eventKey` 语义与 `sourceType`/`sourceId` 一致性核验。
 */
function verifyDeepConsistency(snapshot: BackupSnapshot): string[] {
  const issues: string[] = [];
  const { tables } = snapshot;
  const comicIssue = comicBackupIssue(snapshot);
  if (comicIssue) issues.push(comicIssue);

  const rewardEventMap = new Map(
    tables.reward_events.map((e) => [e.eventKey, e])
  );
  const checkinMap = new Map(tables.daily_checkins.map((c) => [c.date, c]));
  const careNoteMap = new Map(tables.care_notes.map((n) => [n.id, n]));
  const coachSessionMap = new Map(tables.coach_sessions.map((s) => [s.id, s]));
  const voiceSessionMap = new Map(tables.voice_sessions.map((s) => [s.id, s]));
  const knowledgeMap = new Map(tables.knowledge_items.map((k) => [k.id, k]));

  // 按 eventKey 聚合 xp_ledger 条目，并先验证每条流水自身引用的事件与单笔规则
  const ledgerByEventKey = new Map<
    string,
    Array<{ index: number; entry: XpLedgerEntry }>
  >();

  for (let i = 0; i < tables.xp_ledger.length; i += 1) {
    const entry = tables.xp_ledger[i]!;
    const rewardEvent = rewardEventMap.get(entry.eventKey);
    if (!rewardEvent) {
      issues.push(
        `[tables.xp_ledger.${i}.eventKey] 遗漏对应的奖励事件：${entry.eventKey}`
      );
      continue;
    }

    const bucket = ledgerByEventKey.get(entry.eventKey) ?? [];
    bucket.push({ index: i, entry });
    ledgerByEventKey.set(entry.eventKey, bucket);

    const rule = XP_LEDGER_LIMITS_BY_SOURCE_TYPE[rewardEvent.sourceType];
    if (!Number.isInteger(entry.delta) || entry.delta <= 0) {
      issues.push(
        `[tables.xp_ledger.${i}.delta] 奖励流水 XP 必须为正整数，实际为 ${entry.delta}`
      );
      continue;
    }

    if (
      rule.exactDelta !== undefined &&
      entry.delta !== rule.exactDelta
    ) {
      issues.push(
        `[tables.xp_ledger.${i}.delta] 奖励流水金额不合法：${rewardEvent.sourceType} 单条固定应为 ${rule.exactDelta} XP（上限 ${rule.maxSingleDelta}），实际为 ${entry.delta}（疑似备份数据被篡改）`
      );
    } else if (
      entry.delta < rule.minSingleDelta ||
      entry.delta > rule.maxSingleDelta
    ) {
      issues.push(
        `[tables.xp_ledger.${i}.delta] 奖励流水金额超出合法范围：${rewardEvent.sourceType} 单条 XP 应在 ${rule.minSingleDelta}–${rule.maxSingleDelta} 之间，实际为 ${entry.delta}（疑似备份数据被篡改）`
      );
    }

    if (
      rule.allowedDimensions &&
      !rule.allowedDimensions.includes(entry.dimension)
    ) {
      issues.push(
        `[tables.xp_ledger.${i}.dimension] 奖励流水维度不合法：${rewardEvent.sourceType} 仅允许维度 ${rule.allowedDimensions.join('/')}，实际为 ${entry.dimension}（疑似备份数据被篡改）`
      );
    }
  }

  // 双向 1:1 核对每个 reward_events：必须有对应非空流水、条目数合规、eventKey 语义与业务实体一致
  for (let i = 0; i < tables.reward_events.length; i += 1) {
    const ev = tables.reward_events[i]!;
    const rule = XP_LEDGER_LIMITS_BY_SOURCE_TYPE[ev.sourceType];
    const matchedEntries = ledgerByEventKey.get(ev.eventKey) ?? [];

    if (matchedEntries.length === 0) {
      issues.push(
        `[tables.reward_events.${i}.eventKey] 奖励事件 ${ev.eventKey}（${ev.sourceType}）缺少对应的经验流水 xp_ledger（事件与流水数量不一致，疑似备份损坏或被篡改）`
      );
    } else {
      if (
        matchedEntries.length < rule.minEntries ||
        matchedEntries.length > rule.maxEntries
      ) {
        issues.push(
          `[tables.xp_ledger] 奖励事件 ${ev.eventKey}（${ev.sourceType}）对应经验流水条数为 ${matchedEntries.length}，超出合法范围 ${rule.minEntries}–${rule.maxEntries}`
        );
      }

      const totalXp = matchedEntries.reduce(
        (sum, item) => sum + item.entry.delta,
        0
      );
      if (totalXp > rule.maxEventTotal) {
        issues.push(
          `[tables.xp_ledger] 奖励事件 ${ev.eventKey}（${ev.sourceType}）累计 XP 为 ${totalXp}，超过合法上限 ${rule.maxEventTotal}（疑似备份数据被篡改）`
        );
      }
    }

    // 校验 eventKey 元组语义与 sourceType / sourceId 一致性
    const tuple = parseRewardEventKeyTuple(ev.eventKey);
    if (!tuple) {
      issues.push(
        `[tables.reward_events.${i}.eventKey] 奖励事件键格式非法（需为非空字符串数组 JSON）：${ev.eventKey}`
      );
      continue;
    }

    switch (ev.sourceType) {
      case 'checkin': {
        const isCustomCheckin =
          tuple.length === 4 &&
          tuple[0] === 'checkin' &&
          tuple[1] === ev.sourceId &&
          tuple[2] === 'custom' &&
          typeof tuple[3] === 'string' &&
          tuple[3].trim().length > 0;
        if (isCustomCheckin) {
          const customTaskId = tuple[3]!.trim();
          const checkin = checkinMap.get(ev.sourceId);
          const expectedDim =
            checkin?.tasks.customCompletions?.[customTaskId]?.dimension;
          if (expectedDim) {
            for (const { index, entry } of matchedEntries) {
              if (entry.dimension !== expectedDim) {
                issues.push(
                  `[tables.xp_ledger.${index}.dimension] checkin(custom:${customTaskId}) 维度与当日自定义打卡不匹配：期望 ${expectedDim}，实际为 ${entry.dimension}（疑似备份数据被篡改）`
                );
              }
            }
          }
          break;
        }
        const slot = tuple[2] as CheckinTaskSlot | undefined;
        if (
          tuple.length !== 3 ||
          tuple[0] !== 'checkin' ||
          tuple[1] !== ev.sourceId ||
          !slot ||
          !(CHECKIN_TASK_SLOTS as readonly string[]).includes(slot)
        ) {
          issues.push(
            `[tables.reward_events.${i}.eventKey] checkin 奖励事件键语义不合法：${ev.eventKey}`
          );
          break;
        }
        const checkin = checkinMap.get(ev.sourceId);
        for (const { index, entry } of matchedEntries) {
          if (slot === 'energy' || slot === 'gratitude') {
            if (entry.dimension !== 'sunshine') {
              issues.push(
                `[tables.xp_ledger.${index}.dimension] checkin(${slot}) 维度必须为 sunshine，实际为 ${entry.dimension}（疑似备份数据被篡改）`
              );
            }
          } else if (slot === 'action' && checkin) {
            const actionSlot = checkin.tasks.action;
            const expectedDim =
              (actionSlot.actionId
                ? MICRO_ACTION_DIMENSION_BY_ID.get(actionSlot.actionId)
                : undefined) ?? actionSlot.dimension;
            if (expectedDim && entry.dimension !== expectedDim) {
              issues.push(
                `[tables.xp_ledger.${index}.dimension] checkin(action) 维度与当日微行动不匹配：期望 ${expectedDim}，实际为 ${entry.dimension}（疑似备份数据被篡改）`
              );
            }
          }
        }
        break;
      }

      case 'thought': {
        if (
          tuple.length !== 2 ||
          tuple[0] !== 'thought' ||
          tuple[1] !== ev.sourceId
        ) {
          issues.push(
            `[tables.reward_events.${i}.eventKey] thought 奖励事件键语义不合法：${ev.eventKey}`
          );
        }
        break;
      }

      case 'knowledge': {
        if (
          tuple.length !== 3 ||
          tuple[0] !== 'knowledge' ||
          tuple[1] !== ev.sourceId ||
          tuple[2] !== 'first_learn'
        ) {
          issues.push(
            `[tables.reward_events.${i}.eventKey] knowledge 奖励事件键语义不合法：${ev.eventKey}`
          );
          break;
        }
        const kb = knowledgeMap.get(ev.sourceId);
        if (kb) {
          for (const { index, entry } of matchedEntries) {
            if (entry.dimension !== kb.dimension) {
              issues.push(
                `[tables.xp_ledger.${index}.dimension] knowledge 奖励维度与知识卡不匹配：期望 ${kb.dimension}，实际为 ${entry.dimension}（疑似备份数据被篡改）`
              );
            }
          }
        }
        break;
      }

      case 'quiz': {
        if (
          tuple.length !== 2 ||
          tuple[0] !== 'quiz' ||
          tuple[1] !== ev.sourceId
        ) {
          issues.push(
            `[tables.reward_events.${i}.eventKey] quiz 奖励事件键语义不合法：${ev.eventKey}`
          );
          break;
        }
        const dynParsed = parseDynamicQuizId(ev.sourceId);
        const targetKbId =
          dynParsed?.knowledgeId ??
          QUIZ_BANK_KNOWLEDGE_ID_BY_QUIZ_ID.get(ev.sourceId);
        const kb = targetKbId ? knowledgeMap.get(targetKbId) : undefined;
        if (kb) {
          for (const { index, entry } of matchedEntries) {
            if (entry.dimension !== kb.dimension) {
              issues.push(
                `[tables.xp_ledger.${index}.dimension] quiz 奖励维度与关联知识卡不匹配：期望 ${kb.dimension}，实际为 ${entry.dimension}（疑似备份数据被篡改）`
              );
            }
          }
        }
        break;
      }

      case 'care_log': {
        if (
          tuple.length !== 2 ||
          tuple[0] !== 'care_log' ||
          tuple[1] !== ev.sourceId
        ) {
          issues.push(
            `[tables.reward_events.${i}.eventKey] care_log 奖励事件键语义不合法：${ev.eventKey}`
          );
        }
        const note = careNoteMap.get(ev.sourceId);
        if (note && note.noteType !== 'action') {
          issues.push(
            `[tables.reward_events.${i}.sourceId] care_log 奖励仅允许关联 action 类型的照顾流水，实际为 ${note.noteType}`
          );
        }
        break;
      }

      case 'roleplay': {
        if (
          tuple.length !== 2 ||
          tuple[0] !== 'roleplay' ||
          tuple[1] !== ev.sourceId
        ) {
          issues.push(
            `[tables.reward_events.${i}.eventKey] roleplay 奖励事件键语义不合法：${ev.eventKey}`
          );
        }
        const session = coachSessionMap.get(ev.sourceId);
        if (session && session.mode !== 'roleplay') {
          issues.push(
            `[tables.reward_events.${i}.sourceId] roleplay 奖励仅允许关联 roleplay 会话，实际为 ${session.mode}`
          );
        }
        const seenRoleplayDims = new Set<Dimension>();
        for (const { index, entry } of matchedEntries) {
          if (seenRoleplayDims.has(entry.dimension)) {
            issues.push(
              `[tables.xp_ledger.${index}.dimension] roleplay(${entry.dimension}) 存在重复维度流水（疑似备份数据被篡改）`
            );
          } else {
            seenRoleplayDims.add(entry.dimension);
          }
        }
        if (session?.review?.scores) {
          const expectedEmpathy =
            session.review.scores.empathy + session.review.scores.boundary;
          const expectedExpression =
            session.review.scores.clarity + session.review.scores.relaxation;
          const expectedTotal = expectedEmpathy + expectedExpression;
          let actualTotal = 0;
          for (const { index, entry } of matchedEntries) {
            actualTotal += entry.delta;
            const expected =
              entry.dimension === 'empathy'
                ? expectedEmpathy
                : entry.dimension === 'expression'
                  ? expectedExpression
                  : null;
            // 允许首次复盘结算后二次复盘升级评分（幂等不重发奖，流水 <= 最新评分），同时严禁超出当前复盘评分上限
            if (expected !== null && entry.delta > expected) {
              issues.push(
                `[tables.xp_ledger.${index}.delta] roleplay(${entry.dimension}) 流水金额超出复盘评分上限：上限 ${expected}，实际为 ${entry.delta}（疑似备份数据被篡改）`
              );
            }
          }
          if (actualTotal > expectedTotal) {
            issues.push(
              `[tables.xp_ledger] roleplay(${ev.sourceId}) 累计流水 ${actualTotal} XP 超出当前复盘评分总上限 ${expectedTotal} XP（疑似备份数据被篡改）`
            );
          }
        }
        break;
      }

      case 'voice_session': {
        if (
          tuple.length !== 2 ||
          (tuple[0] !== 'voice' && tuple[0] !== 'voice_session') ||
          tuple[1] !== ev.sourceId
        ) {
          issues.push(
            `[tables.reward_events.${i}.eventKey] voice_session 奖励事件键语义不合法：${ev.eventKey}`
          );
        }
        const session = voiceSessionMap.get(ev.sourceId);
        if (session?.isDemo === true) {
          issues.push(
            `[tables.reward_events.${i}.sourceId] 演示语音会话不允许关联奖励事件：${ev.sourceId}`
          );
        }
        const seenVoiceDims = new Set<Dimension>();
        for (const { index, entry } of matchedEntries) {
          if (seenVoiceDims.has(entry.dimension)) {
            issues.push(
              `[tables.xp_ledger.${index}.dimension] voice_session(${entry.dimension}) 存在重复维度流水（疑似备份数据被篡改）`
            );
          } else {
            seenVoiceDims.add(entry.dimension);
          }
        }
        if (session?.review?.scores) {
          const expectedEmpathy =
            session.review.scores.empathy + session.review.scores.boundary;
          const expectedExpression =
            session.review.scores.clarity + session.review.scores.relaxation;
          const expectedTotal = expectedEmpathy + expectedExpression;
          let actualTotal = 0;
          for (const { index, entry } of matchedEntries) {
            actualTotal += entry.delta;
            const expected =
              entry.dimension === 'empathy'
                ? expectedEmpathy
                : entry.dimension === 'expression'
                  ? expectedExpression
                  : null;
            // 允许首次复盘结算（如四维 3 分得 12 XP）后二次复盘升级评分（如四维 4 分幂等不重发奖），同时严禁超出当前复盘评分上限
            if (expected !== null && entry.delta > expected) {
              issues.push(
                `[tables.xp_ledger.${index}.delta] voice_session(${entry.dimension}) 流水金额超出复盘评分上限：上限 ${expected}，实际为 ${entry.delta}（疑似备份数据被篡改）`
              );
            }
          }
          if (actualTotal > expectedTotal) {
            issues.push(
              `[tables.xp_ledger] voice_session(${ev.sourceId}) 累计流水 ${actualTotal} XP 超出当前复盘评分总上限 ${expectedTotal} XP（疑似备份数据被篡改）`
            );
          }
        }
        break;
      }

      case 'scenario': {
        if (
          tuple.length !== 3 ||
          tuple[0] !== 'scenario' ||
          tuple[1] !== ev.sourceId
        ) {
          issues.push(
            `[tables.reward_events.${i}.eventKey] scenario 奖励事件键语义不合法：${ev.eventKey}`
          );
          break;
        }
        const pack = SCENARIO_MAP[ev.sourceId];
        if (pack) {
          for (const { index, entry } of matchedEntries) {
            if (entry.dimension !== pack.dimension) {
              issues.push(
                `[tables.xp_ledger.${index}.dimension] scenario 奖励维度与关卡不匹配：期望 ${pack.dimension}，实际为 ${entry.dimension}（疑似备份数据被篡改）`
              );
            }
          }
        }
        break;
      }

      case 'card': {
        if (
          tuple.length < 2 ||
          tuple[0] !== 'card' ||
          tuple[1] !== ev.sourceId
        ) {
          issues.push(
            `[tables.reward_events.${i}.eventKey] card 奖励事件键语义不合法：${ev.eventKey}`
          );
        }
        break;
      }
    }
  }

  return issues;
}

/**
 * 导入前两步完整校验：
 * - 第一步：原始对象检查、敏感密钥字段拒绝、版本与 11 表白名单完整性校验；
 * - 第二步：BackupSnapshotSchema 严格校验（字段类型、PK/组合键唯一、外键与 reward_events 引用）+ 深度一致性核查。
 */
export function validateBackupSnapshot(input: unknown): BackupValidationResult {
  if (!isPlainObject(input)) {
    const issue = '备份根节点必须为合法 JSON 对象。';
    return {
      ok: false,
      message: `备份数据校验失败，未修改本地数据：${issue}`,
      issues: [issue],
    };
  }

  // 第一步：安全边界与版本前置校验
  const preIssues: string[] = [];

  const secretPaths = findSecretFieldPaths(input);
  if (secretPaths.length > 0) {
    preIssues.push(
      `检测到敏感密钥字段（严禁进入备份）：${secretPaths.join(', ')}`
    );
  }

  if (input.exportVersion !== BACKUP_EXPORT_VERSION) {
    preIssues.push(
      `不支持的备份格式版本 exportVersion=${String(input.exportVersion)}（当前仅支持版本 ${BACKUP_EXPORT_VERSION}）`
    );
  }

  if (
    !SUPPORTED_BACKUP_SCHEMA_VERSIONS.includes(
      input.schemaVersion as (typeof SUPPORTED_BACKUP_SCHEMA_VERSIONS)[number]
    )
  ) {
    preIssues.push(
      `不支持的数据结构版本 schemaVersion=${String(input.schemaVersion)}（当前仅支持版本 ${SUPPORTED_BACKUP_SCHEMA_VERSIONS.join(' / ')}）`
    );
  }

  if (!isPlainObject(input.tables)) {
    preIssues.push('缺少有效的 tables 对象。');
  } else {
    const rawTables = input.tables;
    const expectedSet = new Set<string>(BUSINESS_TABLE_NAMES);
    for (const tableName of BUSINESS_TABLE_NAMES) {
      if (!Array.isArray(rawTables[tableName])) {
        preIssues.push(`缺少或损坏的业务表数组：tables.${tableName}`);
      }
    }
    for (const key of Object.keys(rawTables)) {
      if (!expectedSet.has(key)) {
        preIssues.push(`包含未知数据表字段：tables.${key}`);
      }
    }
  }

  if (preIssues.length > 0) {
    return {
      ok: false,
      message: `备份数据前置校验失败，未修改本地数据：${preIssues.join('；')}`,
      issues: preIssues,
    };
  }

  // 第二步：BackupSnapshotSchema 强校验 + 深度一致性校验
  const parsed = BackupSnapshotSchema.safeParse(input);
  if (!parsed.success) {
    const formatted = formatZodIssues(parsed.error.issues);
    return {
      ok: false,
      message: `备份数据结构或引用完整性校验失败，未修改本地数据：${formatted.join('；')}`,
      issues: formatted,
    };
  }

  const deepIssues = verifyDeepConsistency(parsed.data);
  if (deepIssues.length > 0) {
    return {
      ok: false,
      message: `备份数据业务一致性核查失败，未修改本地数据：${deepIssues.join('；')}`,
      issues: deepIssues,
    };
  }

  return {
    ok: true,
    snapshot: parsed.data,
    hasReadingState: parsed.data.readingState !== undefined,
  };
}

/**
 * 校验并断言备份快照合法；不合法时抛出带详细中文错误列表的 BackupValidationError。
 */
export function assertValidBackupSnapshot(input: unknown): BackupSnapshot {
  const result = validateBackupSnapshot(input);
  if (!result.ok) {
    throw new BackupValidationError(result.message, result.issues);
  }
  return result.snapshot;
}

/**
 * 将 11 表快照按白名单清洗（严禁夹带任何密钥字段）、校验并序列化为格式化 JSON 字符串。
 */
export function prepareBackupExport(snapshot: BackupSnapshot): BackupSnapshot {
  const cleaned = sanitizeBackupSnapshot(snapshot);
  const validated = assertValidBackupSnapshot(cleaned);

  const secretPaths = findSecretFieldPaths(validated);
  if (secretPaths.length > 0) {
    throw new BackupValidationError(
      `导出安全拦截：检测到未剥离的敏感字段（${secretPaths.join(', ')}）`,
      secretPaths
    );
  }

  return validated;
}

export function serializeBackupSnapshot(snapshot: BackupSnapshot): string {
  return JSON.stringify(prepareBackupExport(snapshot), null, 2);
}

/**
 * 解析备份 JSON 字符串并执行完整两步导入前校验。
 */
export function parseBackupSnapshotJson(rawJson: string): BackupValidationResult {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    const issue = '备份文件内容为空。';
    return {
      ok: false,
      message: `备份文件解析失败，未修改本地数据：${issue}`,
      issues: [issue],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const issue = `备份文件 JSON 格式损坏：${detail}`;
    return {
      ok: false,
      message: `备份文件解析失败，未修改本地数据：${issue}`,
      issues: [issue],
    };
  }

  return validateBackupSnapshot(parsed);
}

/**
 * 统一解析并执行完整两步 + 深度一致性校验，供 `settings.tsx` 导入预览与 `importBackup` 恢复提交共用同一套规则。
 */
export function parseAndValidateBackup(
  rawJsonOrSnapshot: string | unknown
): BackupValidationResult {
  if (typeof rawJsonOrSnapshot === 'string') {
    return parseBackupSnapshotJson(rawJsonOrSnapshot);
  }
  return validateBackupSnapshot(rawJsonOrSnapshot);
}

/**
 * `parseAndValidateBackup` 语义别名，供预览与提交入口统一调用。
 */
export const validateBackupPayload = parseAndValidateBackup;
