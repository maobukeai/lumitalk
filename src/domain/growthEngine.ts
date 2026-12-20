/**
 * 晴语（LumiTalk）v2.0 成长、连胜、雷达归一化与统一本地计分引擎
 * 纯 TypeScript，零 React / SQLite / 网络 / 系统时钟副作用。
 */

import { computeRoleplayXp } from './coachEngine';
import {
  DIMENSIONS,
  type CareNoteType,
  type CheckinTaskSlot,
  type CustomCheckinTask,
  type DailyCheckin,
  type Dimension,
  type DimensionXpTotals,
  type LocalDateString,
  type MasteryLevel,
  type MicroAction,
  type RadarScores,
  type RewardEvent,
  type RewardSourceType,
  type RoleplayReview,
  type XpLedgerEntry,
} from './types';

// ---------------------------------------------------------------------------
// 常量与类型定义
// ---------------------------------------------------------------------------

export const REWARD_XP_CONSTANTS = {
  CHECKIN_SLOT: 5,
  THOUGHT_RECORD: 5,
  KNOWLEDGE_FIRST_LEARN: 8,
  QUIZ_PASS: 10,
  CARE_ACTION: 5,
  SCENARIO_REPEAT_RATIO: 0.3,
  RADAR_SATURATION_SCALE: 250,
} as const;

export interface StreakSummary {
  currentStreak: number;
  longestStreak: number;
  todayCompleted: boolean;
  lastActiveDate: LocalDateString | null;
}

export type RewardEventTuple =
  | readonly ['checkin', LocalDateString, CheckinTaskSlot]
  | readonly ['checkin', LocalDateString, 'custom', string]
  | readonly ['thought', string]
  | readonly ['knowledge', string, 'first_learn']
  | readonly ['quiz', string]
  | readonly ['scenario', string, string]
  | readonly ['roleplay', string]
  | readonly ['voice', string]
  | readonly ['care_log', string];

export interface RewardGrant {
  dimension: Dimension;
  delta: number;
}

export interface ComputedReward {
  eventKey: string;
  sourceType: RewardSourceType;
  sourceId: string;
  grants: RewardGrant[];
}

export type RewardActionInput =
  | {
      type: 'checkin';
      date: LocalDateString;
      slot: CheckinTaskSlot;
      /** 当 slot === 'action' 时必填；energy/gratitude 固定计入 sunshine */
      actionDimension?: Dimension;
    }
  | {
      type: 'custom_checkin';
      date: LocalDateString;
      taskId: string;
      dimension: Dimension;
    }
  | {
      type: 'thought';
      recordId: string;
    }
  | {
      type: 'knowledge_first_learn';
      knowledgeId: string;
      dimension: Dimension;
      /** 若此前掌握度已非 'new'，说明不是首次学完，不重复发奖 */
      previousMastery?: MasteryLevel;
    }
  | {
      type: 'quiz_pass';
      quizId: string;
      dimension: Dimension;
      passed: boolean;
    }
  | {
      type: 'scenario_complete';
      scenarioId: string;
      attemptId: string;
      dimension: Dimension;
      baseXp: number;
      priorCompletions: number;
    }
  | {
      type: 'roleplay_review';
      sessionId: string;
      review: Pick<RoleplayReview, 'scores'>;
    }
  | {
      type: 'voice_review';
      voiceSessionId: string;
      review: Pick<RoleplayReview, 'scores'>;
    }
  | {
      type: 'care_log';
      noteId: string;
      noteType: CareNoteType;
    };

// ---------------------------------------------------------------------------
// 纯日历运算辅助（所有日期均由显式参数传入，零系统时钟依赖）
// ---------------------------------------------------------------------------

const LOCAL_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

function parseLocalDateToEpochDay(dateStr: LocalDateString): number {
  if (!LOCAL_DATE_REGEX.test(dateStr)) {
    throw new Error(`非法本地日期格式（需 YYYY-MM-DD）：${dateStr}`);
  }
  const [yStr, mStr, dStr] = dateStr.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`非法日历日期：${dateStr}`);
  }
  return Math.floor(utcMs / MS_PER_DAY);
}

function formatEpochDay(epochDay: number): LocalDateString {
  const d = new Date(epochDay * MS_PER_DAY);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * 将 Date 对象按运行环境本地时区（getFullYear / getMonth / getDate）转换为 YYYY-MM-DD 自然日，
 * 避免使用 ISO UTC 字符串 `.slice(0, 10)` 导致 UTC+8 凌晨 00:00–07:59 误算为前一天。
 */
export function toLocalDateString(date: Date): LocalDateString {
  if (Number.isNaN(date.getTime())) {
    throw new Error('无效的日期对象，无法转换为本地自然日');
  }
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function resolveRewardEventLocalDate(createdAt: string): LocalDateString | null {
  const trimmed = createdAt.trim();
  if (!trimmed) {
    return null;
  }
  // 若已为纯本地日期 YYYY-MM-DD（不含时间段），直接使用以避免 Date.parse 按 UTC 零点偏移
  if (LOCAL_DATE_REGEX.test(trimmed)) {
    return trimmed;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return toLocalDateString(parsed);
}

function fnv1aHash32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

// ---------------------------------------------------------------------------
// 1. 有效打卡判定与连胜计算
// ---------------------------------------------------------------------------

/**
 * 判断自定义打卡项在指定本地自然日是否生效：
 * - daily：每天
 * - weekdays：周一至周五
 * - once：仅 targetDate 当天
 */
export function isCustomCheckinTaskDueOnDate(
  task: Pick<CustomCheckinTask, 'schedule' | 'targetDate'>,
  date: LocalDateString
): boolean {
  const epochDay = parseLocalDateToEpochDay(date);
  if (task.schedule === 'daily') {
    return true;
  }
  if (task.schedule === 'weekdays') {
    const weekday = new Date(epochDay * MS_PER_DAY).getUTCDay();
    return weekday >= 1 && weekday <= 5;
  }
  return task.targetDate === date;
}

/**
 * 判定单日打卡记录是否构成有效打卡：
 * 当日完成任意 1 项微任务、任意 1 项自定义打卡或填写至少 1 条有效「三件好事」即算有效。
 */
export function isEffectiveCheckin(checkin: DailyCheckin): boolean {
  const { tasks, goodThings } = checkin;
  if (
    tasks.energy.completed ||
    tasks.action.completed ||
    tasks.gratitude.completed
  ) {
    return true;
  }
  if (
    tasks.customCompletions &&
    Object.values(tasks.customCompletions).some((entry) => entry?.completed)
  ) {
    return true;
  }
  return goodThings.some((item) => item.trim().length > 0);
}

/**
 * 计算当前连胜、历史最长连胜与今日状态。
 * - 同时纳入 `daily_checkins` 有效打卡日、额外活跃日期与 `reward_events` 活跃学习日
 *   （完成抽查/语音/情景闯关等成长行为的日期均计入连续成长天数）。
 * - 当日未完成但昨日已完成时，保持连胜缓冲（不归零）。
 * - 忽略晚于 todayDate 的未来日期。
 */
export function calculateStreak(
  checkins: readonly DailyCheckin[],
  todayDate: LocalDateString,
  extraActiveDates: readonly LocalDateString[] = [],
  rewardEvents: readonly Pick<RewardEvent, 'sourceType' | 'createdAt'>[] = []
): StreakSummary {
  const todayEpoch = parseLocalDateToEpochDay(todayDate);
  const activeEpochSet = new Set<number>();

  for (const checkin of checkins) {
    if (!isEffectiveCheckin(checkin)) {
      continue;
    }
    const dayEpoch = parseLocalDateToEpochDay(checkin.date);
    if (dayEpoch <= todayEpoch) {
      activeEpochSet.add(dayEpoch);
    }
  }

  for (const dateStr of extraActiveDates) {
    const dayEpoch = parseLocalDateToEpochDay(dateStr);
    if (dayEpoch <= todayEpoch) {
      activeEpochSet.add(dayEpoch);
    }
  }

  for (const event of rewardEvents) {
    const eventDate = resolveRewardEventLocalDate(event.createdAt);
    if (!eventDate) {
      continue;
    }
    try {
      const dayEpoch = parseLocalDateToEpochDay(eventDate);
      if (dayEpoch <= todayEpoch) {
        activeEpochSet.add(dayEpoch);
      }
    } catch {
      // 忽略异常时间戳
    }
  }

  if (activeEpochSet.size === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      todayCompleted: false,
      lastActiveDate: null,
    };
  }

  const todayCompleted = activeEpochSet.has(todayEpoch);

  // 当前连胜：今日已完成则从今日起倒数；否则若昨日已完成（今日缓冲）从昨日起倒数；否则归零
  let currentStreak = 0;
  let cursor = todayCompleted
    ? todayEpoch
    : activeEpochSet.has(todayEpoch - 1)
      ? todayEpoch - 1
      : null;

  while (cursor !== null && activeEpochSet.has(cursor)) {
    currentStreak += 1;
    cursor -= 1;
  }

  // 历史最长连胜
  const sortedEpochs = Array.from(activeEpochSet).sort((a, b) => a - b);
  let longestStreak = 0;
  let running = 0;
  let prev: number | null = null;

  for (const epoch of sortedEpochs) {
    if (prev !== null && epoch === prev + 1) {
      running += 1;
    } else {
      running = 1;
    }
    if (running > longestStreak) {
      longestStreak = running;
    }
    prev = epoch;
  }

  const lastEpoch = sortedEpochs[sortedEpochs.length - 1]!;
  return {
    currentStreak,
    longestStreak,
    todayCompleted,
    lastActiveDate: formatEpochDay(lastEpoch),
  };
}

// ---------------------------------------------------------------------------
// 2. 6 维 XP 汇总与雷达图饱和归一化
// ---------------------------------------------------------------------------

/** 按 6 维汇总 XP 流水（非负）。 */
export function computeXpTotals(
  xpLedger: readonly Pick<XpLedgerEntry, 'dimension' | 'delta'>[]
): DimensionXpTotals {
  const totals: DimensionXpTotals = {
    sunshine: 0,
    expression: 0,
    empathy: 0,
    cognition: 0,
    charm: 0,
    care: 0,
  };

  for (const entry of xpLedger) {
    if (Number.isFinite(entry.delta) && entry.delta > 0) {
      totals[entry.dimension] += entry.delta;
    }
  }

  return totals;
}

/** 单维度饱和曲线归一化：Math.min(100, Math.round(100 * (1 - Math.exp(-xp / 250)))) */
export function computeDimensionScore(xp: number): number {
  if (!Number.isFinite(xp) || xp <= 0) {
    return 0;
  }
  return Math.min(
    100,
    Math.round(
      100 * (1 - Math.exp(-xp / REWARD_XP_CONSTANTS.RADAR_SATURATION_SCALE))
    )
  );
}

/** 根据 XP 流水（或已汇总的 6 维 XP）计算 6 维雷达图得分（0..100）。 */
export function computeRadarScores(
  xpInput:
    | readonly Pick<XpLedgerEntry, 'dimension' | 'delta'>[]
    | DimensionXpTotals
): RadarScores {
  const totals = Array.isArray(xpInput)
    ? computeXpTotals(xpInput)
    : (xpInput as DimensionXpTotals);

  return {
    sunshine: computeDimensionScore(totals.sunshine),
    expression: computeDimensionScore(totals.expression),
    empathy: computeDimensionScore(totals.empathy),
    cognition: computeDimensionScore(totals.cognition),
    charm: computeDimensionScore(totals.charm),
    care: computeDimensionScore(totals.care),
  };
}

/** 返回当前分数最弱的 N 个维度（分数相同按 DIMENSIONS 声明顺序稳定排序）。 */
export function getWeakestDimensions(
  radarScores: RadarScores,
  count = 2
): Dimension[] {
  const clamped = Math.max(0, Math.min(DIMENSIONS.length, Math.floor(count)));
  return [...DIMENSIONS]
    .sort((a, b) => {
      const diff = radarScores[a] - radarScores[b];
      if (diff !== 0) return diff;
      return DIMENSIONS.indexOf(a) - DIMENSIONS.indexOf(b);
    })
    .slice(0, clamped);
}

// ---------------------------------------------------------------------------
// 3. 每日弱项微行动确定性挑选
// ---------------------------------------------------------------------------

/**
 * 从当前雷达分最弱的 2 个维度中，按日期哈希确定性挑选今日微行动；
 * 支持传入 excludedIds（「换一条」排除已展示行动）。
 * 若最弱 2 维内候选均被排除，则回退到其余未排除维度中最弱维度的候选；
 * 若整个池子均已排除或为空，返回 null。
 */
export function pickDailyMicroAction(
  radarScores: RadarScores,
  date: LocalDateString,
  pool: readonly MicroAction[],
  excludedIds: readonly string[] = []
): MicroAction | null {
  parseLocalDateToEpochDay(date);
  if (pool.length === 0) {
    return null;
  }

  const excludedSet = new Set(excludedIds);
  const weakestTwo = new Set(getWeakestDimensions(radarScores, 2));

  const primaryCandidates = pool.filter(
    (action) => weakestTwo.has(action.dimension) && !excludedSet.has(action.id)
  );

  if (primaryCandidates.length > 0) {
    const sorted = [...primaryCandidates].sort((a, b) =>
      a.id.localeCompare(b.id)
    );
    const seed = `${date}|weakest:${Array.from(weakestTwo).join(',')}|excluded:${excludedSet.size}`;
    const idx = fnv1aHash32(seed) % sorted.length;
    return sorted[idx] ?? null;
  }

  // 回退：在剩余未排除行动中，按雷达分数从低到高选取最弱维度的候选集合
  const remaining = pool.filter((action) => !excludedSet.has(action.id));
  if (remaining.length === 0) {
    return null;
  }

  const rankedDims = getWeakestDimensions(radarScores, DIMENSIONS.length);
  for (const dim of rankedDims) {
    const dimCandidates = remaining.filter((action) => action.dimension === dim);
    if (dimCandidates.length > 0) {
      const sorted = [...dimCandidates].sort((a, b) => a.id.localeCompare(b.id));
      const seed = `${date}|fallback:${dim}|excluded:${excludedSet.size}`;
      const idx = fnv1aHash32(seed) % sorted.length;
      return sorted[idx] ?? null;
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// 4. 统一奖励事件键与 8 类行为本地计分（严禁信任外部 XP）
// ---------------------------------------------------------------------------

/** 将事件键元组序列化为稳定 JSON 字符串键，并校验各段非空。 */
export function buildRewardEventKey(
  tuple: RewardEventTuple | readonly string[]
): string {
  if (tuple.length === 0) {
    throw new Error('奖励事件键元组不能为空');
  }
  const normalized: string[] = [];
  for (const part of tuple) {
    if (typeof part !== 'string' || part.trim().length === 0) {
      throw new Error('奖励事件键元组的每一项都必须是非空字符串');
    }
    normalized.push(part.trim());
  }
  return JSON.stringify(normalized);
}

/**
 * 8 类成长行为统一本地计分函数。
 * 任何外部模型输出（如对练/语音复盘）仅提供 1..5 评分，由本函数严格校验并本地换算 XP。
 * 返回 null 表示该行为本次不触发奖励（如非 action 类照顾记录、抽查未通过、知识非首次学习）。
 */
export function calculateReward(action: RewardActionInput): ComputedReward | null {
  switch (action.type) {
    case 'checkin': {
      parseLocalDateToEpochDay(action.date);
      let dimension: Dimension;
      if (action.slot === 'action') {
        if (!action.actionDimension) {
          throw new Error('完成 action 槽位微行动时必须提供 actionDimension');
        }
        dimension = action.actionDimension;
      } else {
        dimension = 'sunshine';
      }
      return {
        eventKey: buildRewardEventKey(['checkin', action.date, action.slot]),
        sourceType: 'checkin',
        sourceId: action.date,
        grants: [{ dimension, delta: REWARD_XP_CONSTANTS.CHECKIN_SLOT }],
      };
    }

    case 'custom_checkin': {
      parseLocalDateToEpochDay(action.date);
      const taskId = action.taskId.trim();
      if (!taskId) {
        throw new Error('完成自定义打卡时必须提供 taskId');
      }
      return {
        eventKey: buildRewardEventKey(['checkin', action.date, 'custom', taskId]),
        sourceType: 'checkin',
        sourceId: action.date,
        grants: [
          {
            dimension: action.dimension,
            delta: REWARD_XP_CONSTANTS.CHECKIN_SLOT,
          },
        ],
      };
    }

    case 'thought': {
      return {
        eventKey: buildRewardEventKey(['thought', action.recordId]),
        sourceType: 'thought',
        sourceId: action.recordId.trim(),
        grants: [
          {
            dimension: 'cognition',
            delta: REWARD_XP_CONSTANTS.THOUGHT_RECORD,
          },
        ],
      };
    }

    case 'knowledge_first_learn': {
      if (
        action.previousMastery !== undefined &&
        action.previousMastery !== 'new'
      ) {
        return null;
      }
      return {
        eventKey: buildRewardEventKey([
          'knowledge',
          action.knowledgeId,
          'first_learn',
        ]),
        sourceType: 'knowledge',
        sourceId: action.knowledgeId.trim(),
        grants: [
          {
            dimension: action.dimension,
            delta: REWARD_XP_CONSTANTS.KNOWLEDGE_FIRST_LEARN,
          },
        ],
      };
    }

    case 'quiz_pass': {
      if (!action.passed) {
        return null;
      }
      return {
        eventKey: buildRewardEventKey(['quiz', action.quizId]),
        sourceType: 'quiz',
        sourceId: action.quizId.trim(),
        grants: [
          {
            dimension: action.dimension,
            delta: REWARD_XP_CONSTANTS.QUIZ_PASS,
          },
        ],
      };
    }

    case 'scenario_complete': {
      if (!Number.isFinite(action.baseXp) || action.baseXp <= 0) {
        throw new Error(`情景关卡基础 XP 必须大于 0：${action.baseXp}`);
      }
      const base = Math.floor(action.baseXp);
      const delta =
        action.priorCompletions <= 0
          ? base
          : Math.max(
              1,
              Math.floor(base * REWARD_XP_CONSTANTS.SCENARIO_REPEAT_RATIO)
            );
      return {
        eventKey: buildRewardEventKey([
          'scenario',
          action.scenarioId,
          action.attemptId,
        ]),
        sourceType: 'scenario',
        sourceId: action.scenarioId.trim(),
        grants: [{ dimension: action.dimension, delta }],
      };
    }

    case 'roleplay_review': {
      const xp = computeRoleplayXp(action.review);
      return {
        eventKey: buildRewardEventKey(['roleplay', action.sessionId]),
        sourceType: 'roleplay',
        sourceId: action.sessionId.trim(),
        grants: [
          { dimension: 'empathy', delta: xp.empathy },
          { dimension: 'expression', delta: xp.expression },
        ],
      };
    }

    case 'voice_review': {
      const xp = computeRoleplayXp(action.review);
      return {
        eventKey: buildRewardEventKey(['voice', action.voiceSessionId]),
        sourceType: 'voice_session',
        sourceId: action.voiceSessionId.trim(),
        grants: [
          { dimension: 'empathy', delta: xp.empathy },
          { dimension: 'expression', delta: xp.expression },
        ],
      };
    }

    case 'care_log': {
      if (action.noteType !== 'action') {
        return null;
      }
      return {
        eventKey: buildRewardEventKey(['care_log', action.noteId]),
        sourceType: 'care_log',
        sourceId: action.noteId.trim(),
        grants: [{ dimension: 'care', delta: REWARD_XP_CONSTANTS.CARE_ACTION }],
      };
    }
  }
}
