/**
 * 晴语（LumiTalk）v2.0 「今日」与成长打卡应用用例
 *
 * 覆盖：
 * - `loadTodayState`：加载今日打卡、弱项微行动、6 维雷达分、连胜、近期认知排雷、今日学习队列与临近提醒
 * - `setTodayMood`：记录今日 5 档情绪评分
 * - `completeCheckinSlot`：完成任一打卡槽位并在单事务内幂等发奖（energy/gratitude -> sunshine 5XP；action -> 对应维度 5XP）
 * - `swapDailyMicroAction`：换一条弱项微行动并记录已展示列表，避免短周期重复
 * - `saveGoodThings`：保存「三件好事」（1-3 条），有内容时自动幂等结算 gratitude 槽位
 * - `submitThoughtRecord`：提交认知情绪排雷并在单事务内幂等发奖（cognition 5XP）
 */

import { MICRO_ACTIONS_POOL } from '../content/microActions';
import { getUpcomingDates } from '../domain/careEngine';
import {
  calculateReward,
  calculateStreak,
  computeRadarScores,
  pickDailyMicroAction,
  toLocalDateString,
  type StreakSummary,
} from '../domain/growthEngine';
import { resolveDailyStudyQueueWithDeckState } from '../domain/knowledgeEngine';
import { hasRealUserSpeech } from '../domain/voiceSessionEngine';
import { recordRecommendedNewKnowledge } from './knowledgeUseCases';
import {
  DailyCheckinSchema,
  MoodScoreSchema,
  ThoughtRecordSchema,
} from '../domain/schemas';
import type {
  CheckinTaskSlot,
  DailyCheckin,
  DailyStudyRecommendation,
  Dimension,
  DimensionXpTotals,
  IsoUtcString,
  KnowledgeItem,
  LocalDateString,
  MicroAction,
  MoodScore,
  RadarScores,
  ThoughtRecord,
  UpcomingDateReminder,
} from '../domain/types';
import type { TransactionRepository } from '../ports/repository';
import {
  applyRewardInTransaction,
  defaultIdGenerator,
  getNowIsoUtc,
  getTodayLocalDate,
  type AppServiceDeps,
  type RewardSettlement,
} from './helpers';

export interface TodayStateSnapshot {
  date: LocalDateString;
  todayCheckin: DailyCheckin;
  recommendedAction: MicroAction | null;
  xpTotals: DimensionXpTotals;
  radarScores: RadarScores;
  streak: StreakSummary;
  recentThoughts: ThoughtRecord[];
  dailyStudyQueue: DailyStudyRecommendation[];
  upcomingReminders: UpcomingDateReminder[];
}

export interface CompleteCheckinSlotOptions {
  date?: LocalDateString;
  actionId?: string;
}

export interface CompleteCheckinSlotResult {
  checkin: DailyCheckin;
  reward: RewardSettlement;
}

export interface ToggleCustomCheckinTaskInput {
  taskId: string;
  title: string;
  dimension: Dimension;
  completed?: boolean;
}

export interface SwapDailyMicroActionResult {
  checkin: DailyCheckin;
  action: MicroAction | null;
}

export interface SaveGoodThingsOptions {
  date?: LocalDateString;
  /** 当保存至少 1 条有效好事时是否自动勾选 gratitude 槽位并幂等发奖（默认 true） */
  autoCompleteGratitude?: boolean;
}

export interface SaveGoodThingsResult {
  checkin: DailyCheckin;
  reward: RewardSettlement;
}

export interface SubmitThoughtRecordInput {
  fact: string;
  feeling: string;
  assumption: string;
  actionableStep: string;
  date?: LocalDateString;
  id?: string;
}

export interface SubmitThoughtRecordResult {
  record: ThoughtRecord;
  reward: RewardSettlement;
}

export interface LoadTodayStateOptions {
  /** 与同一次书架刷新共用未筛选的全库读取，不缓存到下次请求。 */
  sharedKnowledge?: Promise<readonly KnowledgeItem[]>;
  /** 当天推荐新知换卡种子（默认 0；常规刷新保持当前展示卡幂等不变） */
  shuffleSeed?: number;
  /** 显式排除的新知卡片 ID */
  excludeNewIds?: string[];
  /** 是否显式推进牌堆到下一张（首页正常刷新默认 false，绝不因刷新自动换卡） */
  forceAdvance?: boolean;
}

export interface CheckinUseCases {
  loadTodayState(
    date?: LocalDateString,
    options?: LoadTodayStateOptions
  ): Promise<TodayStateSnapshot>;
  setTodayMood(mood: MoodScore, date?: LocalDateString): Promise<DailyCheckin>;
  completeCheckinSlot(
    slot: CheckinTaskSlot,
    options?: CompleteCheckinSlotOptions
  ): Promise<CompleteCheckinSlotResult>;
  uncompleteCheckinSlot(
    slot: CheckinTaskSlot,
    options?: { date?: LocalDateString }
  ): Promise<DailyCheckin>;
  toggleCustomCheckinTask(
    input: ToggleCustomCheckinTaskInput
  ): Promise<CompleteCheckinSlotResult>;
  swapDailyMicroAction(date?: LocalDateString): Promise<SwapDailyMicroActionResult>;
  saveGoodThings(
    goodThings: string[],
    options?: SaveGoodThingsOptions
  ): Promise<SaveGoodThingsResult>;
  submitThoughtRecord(
    input: SubmitThoughtRecordInput
  ): Promise<SubmitThoughtRecordResult>;
}

const MICRO_ACTION_BY_ID = new Map<string, MicroAction>(
  MICRO_ACTIONS_POOL.map((action) => [action.id, action])
);

function buildDefaultCheckin(
  date: LocalDateString,
  recommendedAction: MicroAction | null,
  nowIso: IsoUtcString
): DailyCheckin {
  return DailyCheckinSchema.parse({
    date,
    mood: null,
    tasks: {
      energy: {
        completed: false,
        completedAt: null,
        title: '今日情绪状态与精力校准',
        dimension: 'sunshine',
      },
      action: {
        completed: false,
        completedAt: null,
        actionId: recommendedAction?.id ?? null,
        title: recommendedAction?.title ?? null,
        dimension: recommendedAction?.dimension ?? 'sunshine',
      },
      gratitude: {
        completed: false,
        completedAt: null,
        title: '记录今日三件好事',
        dimension: 'sunshine',
      },
      shownActionIds: recommendedAction ? [recommendedAction.id] : [],
    },
    goodThings: [],
    updatedAt: nowIso,
  });
}

async function getOrCreateCheckinInTx(
  tx: TransactionRepository,
  date: LocalDateString,
  nowIso: IsoUtcString
): Promise<{ checkin: DailyCheckin; radarScores: RadarScores }> {
  const [existing, xpTotals] = await Promise.all([
    tx.growthRepo.getCheckin(date),
    tx.growthRepo.getXpTotalsByDimension(),
  ]);
  const radarScores = computeRadarScores(xpTotals);

  if (existing) {
    if (!existing.tasks.action.actionId) {
      const picked = pickDailyMicroAction(
        radarScores,
        date,
        MICRO_ACTIONS_POOL,
        existing.tasks.shownActionIds
      );
      if (picked) {
        const shownSet = new Set(existing.tasks.shownActionIds);
        shownSet.add(picked.id);
        return {
          checkin: {
            ...existing,
            tasks: {
              ...existing.tasks,
              action: {
                ...existing.tasks.action,
                actionId: picked.id,
                title: picked.title,
                dimension: picked.dimension,
              },
              shownActionIds: Array.from(shownSet),
            },
          },
          radarScores,
        };
      }
    }
    return { checkin: existing, radarScores };
  }

  const picked = pickDailyMicroAction(radarScores, date, MICRO_ACTIONS_POOL, []);
  return {
    checkin: buildDefaultCheckin(date, picked, nowIso),
    radarScores,
  };
}

const LOCAL_DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 实时解析当前本地自然日 YYYY-MM-DD（每次打卡写入前必须实时核对，杜绝跨午夜后前端传入过期昨日日期导致重复领双份 XP）。
 */
export function resolveTodayLocalDate(
  nowOrClock: Date | (() => Date) = () => new Date()
): LocalDateString {
  const now = typeof nowOrClock === 'function' ? nowOrClock() : nowOrClock;
  return toLocalDateString(now);
}

function extractLocalDateFromIso(iso: string): LocalDateString | null {
  const trimmed = iso.trim();
  if (!trimmed) {
    return null;
  }
  if (LOCAL_DATE_ONLY_REGEX.test(trimmed)) {
    return trimmed;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return toLocalDateString(parsed);
}

export function createCheckinUseCases(
  deps: Pick<AppServiceDeps, 'repository' | 'clock' | 'idGenerator'> &
    Partial<Pick<AppServiceDeps, 'endpointConfigStore'>>
): CheckinUseCases {
  const clock = deps.clock ?? (() => new Date());
  const idGenerator = deps.idGenerator ?? defaultIdGenerator;

  return {
    async loadTodayState(
      date?: LocalDateString,
      options?: LoadTodayStateOptions
    ): Promise<TodayStateSnapshot> {
      const today = date ?? getTodayLocalDate(clock);
      const nowIso = getNowIsoUtc(clock);

      const [
        existingToday,
        allCheckins,
        xpTotals,
        recentThoughts,
        knowledgeItems,
        careProfiles,
        voiceSessions,
        rewardEvents,
        recentRecommendedHistory,
      ] = await Promise.all([
        deps.repository.growthRepo.getCheckin(today),
        deps.repository.growthRepo.listCheckins(),
        deps.repository.growthRepo.getXpTotalsByDimension(),
        deps.repository.growthRepo.listThoughtRecords(10),
        options?.sharedKnowledge ?? deps.repository.knowledgeRepo.listItems(),
        deps.repository.careRepo.listProfiles({ includeArchived: false }),
        deps.repository.voiceRepo.listSessions({summary: true}),
        deps.repository.growthRepo.listRewardEvents(),
        deps.endpointConfigStore
          ? deps.endpointConfigStore.getRecentRecommendedHistory()
          : Promise.resolve<Record<string, string[]>>({}),
      ]);

      const radarScores = computeRadarScores(xpTotals);

      let recommendedAction: MicroAction | null = null;
      if (existingToday?.tasks.action.actionId) {
        recommendedAction =
          MICRO_ACTION_BY_ID.get(existingToday.tasks.action.actionId) ?? null;
      }
      if (!recommendedAction) {
        recommendedAction = pickDailyMicroAction(
          radarScores,
          today,
          MICRO_ACTIONS_POOL,
          existingToday?.tasks.shownActionIds ?? []
        );
      }

      const todayCheckin =
        existingToday ?? buildDefaultCheckin(today, recommendedAction, nowIso);

      // 合并正式语音伴学有效日期（严格排除演示会话与 0 有效用户发言的空会话）与 reward_events 活跃成长日，统一计算连续成长天数
      const extraActiveDates: LocalDateString[] = [];
      for (const session of voiceSessions) {
        if (hasRealUserSpeech(session)) {
          const d = extractLocalDateFromIso(session.createdAt);
          if (d) extraActiveDates.push(d);
        }
      }

      const streak = calculateStreak(
        allCheckins,
        today,
        extraActiveDates,
        rewardEvents
      );
      const { queue: dailyStudyQueue, deckState } =
        resolveDailyStudyQueueWithDeckState({
          items: knowledgeItems,
          dimensionXp: xpTotals,
          radarScores,
          todayDate: today,
          recentRecommendedHistory,
          shuffleSeed: options?.shuffleSeed ?? 0,
          excludeNewIds: options?.excludeNewIds,
          forceAdvance: options?.forceAdvance ?? false,
        });

      const newRec = dailyStudyQueue.find((rec) => rec.kind === 'new');
      if (newRec) {
        await recordRecommendedNewKnowledge(
          deps.endpointConfigStore,
          today,
          newRec.item.id,
          deckState
        );
      }

      const upcomingReminders = getUpcomingDates(careProfiles, today, 7);

      return {
        date: today,
        todayCheckin,
        recommendedAction,
        xpTotals,
        radarScores,
        streak,
        recentThoughts,
        dailyStudyQueue,
        upcomingReminders,
      };
    },

    async setTodayMood(
      mood: MoodScore,
      _date?: LocalDateString
    ): Promise<DailyCheckin> {
      const validMood = MoodScoreSchema.parse(mood);
      const today = resolveTodayLocalDate(clock);
      const nowIso = getNowIsoUtc(clock);

      return deps.repository.runInTransaction(async (tx) => {
        const { checkin } = await getOrCreateCheckinInTx(tx, today, nowIso);
        const updated = DailyCheckinSchema.parse({
          ...checkin,
          mood: validMood,
          updatedAt: nowIso,
        });
        await tx.growthRepo.upsertCheckin(updated);
        return updated;
      });
    },

    async completeCheckinSlot(
      slot: CheckinTaskSlot,
      options?: CompleteCheckinSlotOptions
    ): Promise<CompleteCheckinSlotResult> {
      // 写入前强制重新核对实时本地日历日，忽略前端可能传入的跨午夜过期昨日日期，保证同一自然日幂等且绝不发双份 XP
      const today = resolveTodayLocalDate(clock);
      const nowIso = getNowIsoUtc(clock);

      return deps.repository.runInTransaction(async (tx) => {
        const { checkin } = await getOrCreateCheckinInTx(tx, today, nowIso);

        let actionSlot = checkin.tasks.action;
        if (slot === 'action' && options?.actionId) {
          const matched = MICRO_ACTION_BY_ID.get(options.actionId);
          if (matched) {
            actionSlot = {
              ...actionSlot,
              actionId: matched.id,
              title: matched.title,
              dimension: matched.dimension,
            };
          }
        }

        const currentSlotState =
          slot === 'action' ? actionSlot : checkin.tasks[slot];

        const nextSlotState = {
          ...currentSlotState,
          completed: true,
          completedAt: currentSlotState.completedAt ?? nowIso,
        };

        const shownIds = new Set(checkin.tasks.shownActionIds);
        if (actionSlot.actionId) {
          shownIds.add(actionSlot.actionId);
        }

        const updatedCheckin = DailyCheckinSchema.parse({
          ...checkin,
          tasks: {
            ...checkin.tasks,
            action: slot === 'action' ? nextSlotState : actionSlot,
            [slot]: nextSlotState,
            shownActionIds: Array.from(shownIds),
          },
          updatedAt: nowIso,
        });

        // 1. 先写业务表
        await tx.growthRepo.upsertCheckin(updatedCheckin);

        // 2. 纯领域计算奖励
        const actionDimension: Dimension | undefined =
          slot === 'action'
            ? (updatedCheckin.tasks.action.dimension ?? 'sunshine')
            : undefined;
        const computedReward = calculateReward({
          type: 'checkin',
          date: today,
          slot,
          actionDimension,
        });

        // 3 & 4. 原子抢占 reward_events + 仅首次写 xp_ledger
        const reward = await applyRewardInTransaction(
          tx,
          computedReward,
          nowIso,
          idGenerator
        );

        return { checkin: updatedCheckin, reward };
      });
    },

    async uncompleteCheckinSlot(
      slot: CheckinTaskSlot,
      _options?: { date?: LocalDateString }
    ): Promise<DailyCheckin> {
      const today = resolveTodayLocalDate(clock);
      const nowIso = getNowIsoUtc(clock);

      return deps.repository.runInTransaction(async (tx) => {
        const { checkin } = await getOrCreateCheckinInTx(tx, today, nowIso);
        const currentSlotState = checkin.tasks[slot];
        if (!currentSlotState.completed) {
          return checkin;
        }

        const nextSlotState = {
          ...currentSlotState,
          completed: false,
          completedAt: null,
        };

        const updatedCheckin = DailyCheckinSchema.parse({
          ...checkin,
          tasks: {
            ...checkin.tasks,
            [slot]: nextSlotState,
          },
          updatedAt: nowIso,
        });

        await tx.growthRepo.upsertCheckin(updatedCheckin);
        return updatedCheckin;
      });
    },

    async toggleCustomCheckinTask(
      input: ToggleCustomCheckinTaskInput
    ): Promise<CompleteCheckinSlotResult> {
      const taskId = input.taskId.trim();
      if (!taskId) {
        throw new Error('自定义打卡 taskId 不能为空');
      }
      const today = resolveTodayLocalDate(clock);
      const nowIso = getNowIsoUtc(clock);

      return deps.repository.runInTransaction(async (tx) => {
        const { checkin } = await getOrCreateCheckinInTx(tx, today, nowIso);
        const existingMap = checkin.tasks.customCompletions ?? {};
        const prev = existingMap[taskId];
        const nextCompleted =
          input.completed !== undefined ? input.completed : !prev?.completed;
        // 同一自然日内首次落库后锁定当日维度，避免同日改维度→撤销→再勾选导致 daily_checkins 与 xp_ledger 维度不一致
        const lockedDimension: Dimension = prev?.dimension ?? input.dimension;

        const nextMap = {
          ...existingMap,
          [taskId]: {
            completed: nextCompleted,
            completedAt: nextCompleted ? (prev?.completedAt ?? nowIso) : null,
            title: input.title.trim().slice(0, 120) || prev?.title || null,
            dimension: lockedDimension,
          },
        };

        const updatedCheckin = DailyCheckinSchema.parse({
          ...checkin,
          tasks: {
            ...checkin.tasks,
            customCompletions: nextMap,
          },
          updatedAt: nowIso,
        });

        await tx.growthRepo.upsertCheckin(updatedCheckin);

        if (!nextCompleted) {
          return {
            checkin: updatedCheckin,
            reward: {
              awarded: false,
              eventKey: null,
              grants: [],
              totalXp: 0,
            },
          };
        }

        const computedReward = calculateReward({
          type: 'custom_checkin',
          date: today,
          taskId,
          dimension: lockedDimension,
        });

        const reward = await applyRewardInTransaction(
          tx,
          computedReward,
          nowIso,
          idGenerator
        );

        return { checkin: updatedCheckin, reward };
      });
    },

    async swapDailyMicroAction(
      _date?: LocalDateString
    ): Promise<SwapDailyMicroActionResult> {
      const today = resolveTodayLocalDate(clock);
      const nowIso = getNowIsoUtc(clock);

      return deps.repository.runInTransaction(async (tx) => {
        const { checkin, radarScores } = await getOrCreateCheckinInTx(
          tx,
          today,
          nowIso
        );

        const existingActionReward = await tx.growthRepo.getRewardEvent(
          JSON.stringify(['checkin', today, 'action'])
        );
        const lockedDim = existingActionReward
          ? checkin.tasks.action.dimension
          : null;
        const candidatePool = lockedDim
          ? MICRO_ACTIONS_POOL.filter((item) => item.dimension === lockedDim)
          : MICRO_ACTIONS_POOL;
        const effectivePool =
          candidatePool.length > 0 ? candidatePool : MICRO_ACTIONS_POOL;

        const excluded = new Set(checkin.tasks.shownActionIds);
        if (checkin.tasks.action.actionId) {
          excluded.add(checkin.tasks.action.actionId);
        }

        let nextAction = pickDailyMicroAction(
          radarScores,
          today,
          effectivePool,
          Array.from(excluded)
        );
        let nextShownIds = Array.from(excluded);

        // 若全部微行动都已轮换过，自动重置排除池（仅排除当前这条）避免无行动可换
        if (!nextAction) {
          const resetExcluded = checkin.tasks.action.actionId
            ? [checkin.tasks.action.actionId]
            : [];
          nextAction = pickDailyMicroAction(
            radarScores,
            today,
            effectivePool,
            resetExcluded
          );
          nextShownIds = [...resetExcluded];
        }

        if (nextAction) {
          nextShownIds.push(nextAction.id);
        }

        const dedupedShown = Array.from(new Set(nextShownIds)).slice(-100);
        const updatedCheckin = DailyCheckinSchema.parse({
          ...checkin,
          tasks: {
            ...checkin.tasks,
            action: {
              ...checkin.tasks.action,
              actionId: nextAction?.id ?? checkin.tasks.action.actionId ?? null,
              title: nextAction?.title ?? checkin.tasks.action.title ?? null,
              dimension:
                nextAction?.dimension ??
                checkin.tasks.action.dimension ??
                'sunshine',
            },
            shownActionIds: dedupedShown,
          },
          updatedAt: nowIso,
        });

        await tx.growthRepo.upsertCheckin(updatedCheckin);
        return {
          checkin: updatedCheckin,
          action: nextAction,
        };
      });
    },

    async saveGoodThings(
      goodThings: string[],
      options?: SaveGoodThingsOptions
    ): Promise<SaveGoodThingsResult> {
      // 写入前强制重新核对实时本地日历日，保证跨午夜幂等
      const today = resolveTodayLocalDate(clock);
      const nowIso = getNowIsoUtc(clock);
      const autoComplete = options?.autoCompleteGratitude ?? true;

      const cleaned = goodThings
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .slice(0, 3);

      return deps.repository.runInTransaction(async (tx) => {
        const { checkin } = await getOrCreateCheckinInTx(tx, today, nowIso);
        const shouldCompleteGratitude = autoComplete && cleaned.length > 0;

        const nextGratitudeSlot = shouldCompleteGratitude
          ? {
              ...checkin.tasks.gratitude,
              completed: true,
              completedAt: checkin.tasks.gratitude.completedAt ?? nowIso,
            }
          : checkin.tasks.gratitude;

        const updatedCheckin = DailyCheckinSchema.parse({
          ...checkin,
          goodThings: cleaned,
          tasks: {
            ...checkin.tasks,
            gratitude: nextGratitudeSlot,
          },
          updatedAt: nowIso,
        });

        await tx.growthRepo.upsertCheckin(updatedCheckin);

        const computedReward = shouldCompleteGratitude
          ? calculateReward({
              type: 'checkin',
              date: today,
              slot: 'gratitude',
            })
          : null;

        const reward = await applyRewardInTransaction(
          tx,
          computedReward,
          nowIso,
          idGenerator
        );

        return { checkin: updatedCheckin, reward };
      });
    },

    async submitThoughtRecord(
      input: SubmitThoughtRecordInput
    ): Promise<SubmitThoughtRecordResult> {
      // 写入前强制重新核对实时本地日历日
      const today = resolveTodayLocalDate(clock);
      const nowIso = getNowIsoUtc(clock);

      const record: ThoughtRecord = ThoughtRecordSchema.parse({
        id: input.id?.trim() || idGenerator('thought'),
        date: today,
        fact: input.fact.trim(),
        feeling: input.feeling.trim(),
        assumption: input.assumption.trim(),
        actionableStep: input.actionableStep.trim(),
        createdAt: nowIso,
      });

      return deps.repository.runInTransaction(async (tx) => {
        // 1. 写 thought_records
        await tx.growthRepo.insertThoughtRecord(record);

        // 2. 纯领域计分（固定 cognition +5 XP）
        const computedReward = calculateReward({
          type: 'thought',
          recordId: record.id,
        });

        // 3 & 4. 原子抢占 + 写流水
        const reward = await applyRewardInTransaction(
          tx,
          computedReward,
          nowIso,
          idGenerator
        );

        return { record, reward };
      });
    },
  };
}
