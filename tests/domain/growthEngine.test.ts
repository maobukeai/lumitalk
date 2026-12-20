import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createCheckinUseCases } from '../../src/application/checkinUseCases';
import {
  aggregateSpeakingTrend,
  buildRewardEventKey,
  calculateReward,
  calculateStreak,
  computeDimensionScore,
  computeRadarScores,
  computeXpTotals,
  getWeakestDimensions,
  isEffectiveCheckin,
  pickDailyMicroAction,
  toLocalDateString,
  type DailyCheckin,
  type MicroAction,
  type RadarScores,
  type VoiceSession,
} from '../../src/domain';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';

const NOW = '2026-12-15T09:00:00.000Z';

function makeCheckin(
  date: string,
  overrides: Partial<{
    mood: DailyCheckin['mood'];
    energy: boolean;
    action: boolean;
    gratitude: boolean;
    goodThings: string[];
  }> = {}
): DailyCheckin {
  return {
    date,
    mood: overrides.mood ?? 4,
    tasks: {
      energy: { completed: overrides.energy ?? false, dimension: 'sunshine' },
      action: { completed: overrides.action ?? false, dimension: 'charm' },
      gratitude: {
        completed: overrides.gratitude ?? false,
        dimension: 'sunshine',
      },
      shownActionIds: [],
    },
    goodThings: overrides.goodThings ?? [],
    updatedAt: NOW,
  };
}

describe('growthEngine', () => {
  describe('isEffectiveCheckin & calculateStreak', () => {
    it('does not treat mood-only checkin as effective', () => {
      const moodOnly = makeCheckin('2026-12-15', { mood: 5 });
      expect(isEffectiveCheckin(moodOnly)).toBe(false);
      expect(calculateStreak([moodOnly], '2026-12-15')).toEqual({
        currentStreak: 0,
        longestStreak: 0,
        todayCompleted: false,
        lastActiveDate: null,
      });
    });

    it('counts goodThings-only checkin as effective', () => {
      const goodOnly = makeCheckin('2026-12-15', {
        goodThings: ['晚上散步看到了晚霞'],
      });
      expect(isEffectiveCheckin(goodOnly)).toBe(true);
      expect(calculateStreak([goodOnly], '2026-12-15')).toEqual({
        currentStreak: 1,
        longestStreak: 1,
        todayCompleted: true,
        lastActiveDate: '2026-12-15',
      });
    });

    it('preserves streak buffer when today is incomplete but yesterday was completed', () => {
      const checkins = [
        makeCheckin('2026-12-12', { energy: true }),
        makeCheckin('2026-12-13', { action: true }),
        makeCheckin('2026-12-14', { gratitude: true }),
      ];
      expect(calculateStreak(checkins, '2026-12-15')).toEqual({
        currentStreak: 3,
        longestStreak: 3,
        todayCompleted: false,
        lastActiveDate: '2026-12-14',
      });
    });

    it('resets currentStreak to 0 on gap while keeping historical longestStreak', () => {
      const checkins = [
        makeCheckin('2026-12-01', { energy: true }),
        makeCheckin('2026-12-02', { energy: true }),
        makeCheckin('2026-12-03', { energy: true }),
        makeCheckin('2026-12-04', { energy: true }),
        makeCheckin('2026-12-13', { energy: true }), // 2 days before today (12-15)
      ];
      expect(calculateStreak(checkins, '2026-12-15')).toEqual({
        currentStreak: 0,
        longestStreak: 4,
        todayCompleted: false,
        lastActiveDate: '2026-12-13',
      });
    });

    it('handles cross-year, leap-day, unsorted duplicates, extraActiveDates, and ignores future dates', () => {
      const leapCheckins = [
        makeCheckin('2024-03-01', { energy: true }),
        makeCheckin('2024-02-28', { energy: true }),
        makeCheckin('2024-02-29', { energy: true }),
        makeCheckin('2024-03-02', { energy: true }), // future relative to 2024-03-01
      ];
      expect(calculateStreak(leapCheckins, '2024-03-01')).toEqual({
        currentStreak: 3,
        longestStreak: 3,
        todayCompleted: true,
        lastActiveDate: '2024-03-01',
      });

      const crossYear = [makeCheckin('2026-12-31', { energy: true })];
      expect(
        calculateStreak(crossYear, '2027-01-01', ['2027-01-01'])
      ).toEqual({
        currentStreak: 2,
        longestStreak: 2,
        todayCompleted: true,
        lastActiveDate: '2027-01-01',
      });
    });

    it('counts quiz/scenario/voice reward_events days into streak alongside daily_checkins', () => {
      const checkins = [makeCheckin('2026-12-13', { energy: true })];
      const rewardEvents = [
        {
          sourceType: 'quiz' as const,
          createdAt: '2026-12-14T14:20:00.000Z',
        },
        {
          sourceType: 'scenario' as const,
          createdAt: '2026-12-15T09:10:00.000Z',
        },
        {
          sourceType: 'voice_session' as const,
          createdAt: '2026-12-16T08:00:00.000Z', // future relative to 12-15 -> ignored
        },
      ];

      expect(calculateStreak(checkins, '2026-12-15', [], rewardEvents)).toEqual({
        currentStreak: 3,
        longestStreak: 3,
        todayCompleted: true,
        lastActiveDate: '2026-12-15',
      });

      // 仅抽查日（无任何 daily_checkins）也计入连续成长天数
      expect(
        calculateStreak([], '2026-12-15', [], [
          { sourceType: 'quiz', createdAt: '2026-12-15T11:30:00.000Z' },
        ])
      ).toEqual({
        currentStreak: 1,
        longestStreak: 1,
        todayCompleted: true,
        lastActiveDate: '2026-12-15',
      });
    });

    it('converts reward_events createdAt using local timezone date instead of UTC .slice(0, 10)', () => {
      // 1. 验证 UTC+8 凌晨 01:05 对应的 ISO UTC 时间戳 '2026-12-15T17:05:00.000Z'
      const utcIsoEarlyMorningCst = '2026-12-15T17:05:00.000Z';
      const parsedDate = new Date(utcIsoEarlyMorningCst);
      const expectedLocalDay = toLocalDateString(parsedDate);

      if (parsedDate.getTimezoneOffset() === -480) {
        // UTC+8 时区下必须是当地自然日 2026-12-16，绝不能按 UTC 误判成 2026-12-15
        expect(expectedLocalDay).toBe('2026-12-16');
      }

      const streakFromUtcIso = calculateStreak(
        [],
        expectedLocalDay,
        [],
        [{ sourceType: 'quiz', createdAt: utcIsoEarlyMorningCst }]
      );
      expect(streakFromUtcIso).toEqual({
        currentStreak: 1,
        longestStreak: 1,
        todayCompleted: true,
        lastActiveDate: expectedLocalDay,
      });

      // 2. 任意时区通用验证：构造本地时间 2026-12-16 01:05:00 -> 转 ISO UTC 后仍按当地 2026-12-16 计入连胜
      const localOneAm = new Date(2026, 11, 16, 1, 5, 0);
      expect(toLocalDateString(localOneAm)).toBe('2026-12-16');
      const streakLocalOneAm = calculateStreak(
        [makeCheckin('2026-12-15', { energy: true })],
        '2026-12-16',
        [],
        [{ sourceType: 'quiz', createdAt: localOneAm.toISOString() }]
      );
      expect(streakLocalOneAm).toEqual({
        currentStreak: 2,
        longestStreak: 2,
        todayCompleted: true,
        lastActiveDate: '2026-12-16',
      });

      // 3. v2.8 回归：本地凌晨 01:10（UTC+8 下为前一日 17:10Z）单日语音练习与同日奖励必须归为同一自然日（仅 1 天连胜，绝不误报 2 天）
      const localVoiceOneAm = new Date(2026, 11, 17, 1, 10, 0);
      const localVoiceDay = toLocalDateString(localVoiceOneAm);
      expect(localVoiceDay).toBe('2026-12-17');
      const voiceExtraDay = toLocalDateString(
        new Date(localVoiceOneAm.toISOString())
      );
      expect(voiceExtraDay).toBe('2026-12-17');
      expect(
        calculateStreak(
          [],
          '2026-12-17',
          [voiceExtraDay],
          [
            {
              sourceType: 'voice_session',
              createdAt: localVoiceOneAm.toISOString(),
            },
          ]
        )
      ).toEqual({
        currentStreak: 1,
        longestStreak: 1,
        todayCompleted: true,
        lastActiveDate: '2026-12-17',
      });
    });
  });

  describe('computeXpTotals & computeRadarScores', () => {
    it('applies saturation formula Math.min(100, Math.round(100 * (1 - Math.exp(-xp / 250))))', () => {
      expect(computeDimensionScore(0)).toBe(0);
      expect(computeDimensionScore(-20)).toBe(0);
      expect(computeDimensionScore(250)).toBe(
        Math.round(100 * (1 - Math.exp(-1)))
      );
      expect(computeDimensionScore(500)).toBe(
        Math.round(100 * (1 - Math.exp(-2)))
      );
      expect(computeDimensionScore(50000)).toBe(100);

      const ledger = [
        { id: '1', eventKey: 'k1', dimension: 'sunshine' as const, delta: 100 },
        { id: '2', eventKey: 'k2', dimension: 'sunshine' as const, delta: 150 },
        { id: '3', eventKey: 'k3', dimension: 'empathy' as const, delta: 50 },
      ];
      expect(computeXpTotals(ledger)).toEqual({
        sunshine: 250,
        expression: 0,
        empathy: 50,
        cognition: 0,
        charm: 0,
        care: 0,
      });
      const radar = computeRadarScores(ledger);
      expect(radar.sunshine).toBe(63);
      expect(radar.empathy).toBe(Math.round(100 * (1 - Math.exp(-50 / 250))));
      expect(radar.care).toBe(0);
    });
  });

  describe('pickDailyMicroAction', () => {
    const pool: MicroAction[] = [
      { id: 'a-charm-1', dimension: 'charm', title: '细节夸赞 1', tip: '具体到颜色与情绪' },
      { id: 'a-charm-2', dimension: 'charm', title: '细节夸赞 2', tip: '观察-猜想-邀请纠正' },
      { id: 'a-care-1', dimension: 'care', title: '记一条偏好', tip: '记录忌口或近况' },
      { id: 'a-care-2', dimension: 'care', title: '提前半步关心', tip: '降温前提醒加衣' },
      { id: 'a-sun-1', dimension: 'sunshine', title: '晒太阳 10 分钟', tip: '上午出门走走' },
    ];

    const scores: RadarScores = {
      sunshine: 80,
      expression: 70,
      empathy: 60,
      cognition: 50,
      charm: 10,
      care: 20,
    };

    it('deterministically picks from the weakest 2 dimensions by date', () => {
      expect(getWeakestDimensions(scores, 2)).toEqual(['charm', 'care']);

      const first = pickDailyMicroAction(scores, '2026-12-15', pool);
      const repeat = pickDailyMicroAction(scores, '2026-12-15', pool);
      expect(first).not.toBeNull();
      expect(repeat).toEqual(first);
      expect(['charm', 'care']).toContain(first!.dimension);
    });

    it('excludes shown actions on swap and falls back cleanly before returning null', () => {
      const seen: string[] = [];
      for (let i = 0; i < 4; i += 1) {
        const picked = pickDailyMicroAction(scores, '2026-12-15', pool, seen);
        expect(picked).not.toBeNull();
        expect(['charm', 'care']).toContain(picked!.dimension);
        expect(seen).not.toContain(picked!.id);
        seen.push(picked!.id);
      }

      // 最弱 2 维 4 条都排除后，回退到剩余维度的 a-sun-1
      const fallback = pickDailyMicroAction(scores, '2026-12-15', pool, seen);
      expect(fallback?.id).toBe('a-sun-1');
      seen.push(fallback!.id);

      // 全部排除后返回 null
      expect(pickDailyMicroAction(scores, '2026-12-15', pool, seen)).toBeNull();
    });
  });

  describe('buildRewardEventKey & calculateReward (all 8 behaviors)', () => {
    it('builds stable JSON event keys and rejects invalid tuples', () => {
      expect(buildRewardEventKey(['checkin', '2026-12-15', 'energy'])).toBe(
        '["checkin","2026-12-15","energy"]'
      );
      expect(() => buildRewardEventKey([])).toThrow();
      expect(() => buildRewardEventKey(['thought', '   '])).toThrow();
    });

    it('calculates all 8 behavior rewards strictly locally', () => {
      // 1. checkin (energy / gratitude -> sunshine, action -> actionDimension)
      expect(
        calculateReward({
          type: 'checkin',
          date: '2026-12-15',
          slot: 'energy',
        })
      ).toEqual({
        eventKey: '["checkin","2026-12-15","energy"]',
        sourceType: 'checkin',
        sourceId: '2026-12-15',
        grants: [{ dimension: 'sunshine', delta: 5 }],
      });
      expect(
        calculateReward({
          type: 'checkin',
          date: '2026-12-15',
          slot: 'action',
          actionDimension: 'charm',
        })
      ).toEqual({
        eventKey: '["checkin","2026-12-15","action"]',
        sourceType: 'checkin',
        sourceId: '2026-12-15',
        grants: [{ dimension: 'charm', delta: 5 }],
      });
      expect(() =>
        calculateReward({
          type: 'checkin',
          date: '2026-12-15',
          slot: 'action',
        })
      ).toThrow();

      // 2. thought
      expect(calculateReward({ type: 'thought', recordId: 'th-1' })).toEqual({
        eventKey: '["thought","th-1"]',
        sourceType: 'thought',
        sourceId: 'th-1',
        grants: [{ dimension: 'cognition', delta: 5 }],
      });

      // 3. knowledge first learn vs already learned
      expect(
        calculateReward({
          type: 'knowledge_first_learn',
          knowledgeId: 'kb-1',
          dimension: 'empathy',
          previousMastery: 'new',
        })
      ).toEqual({
        eventKey: '["knowledge","kb-1","first_learn"]',
        sourceType: 'knowledge',
        sourceId: 'kb-1',
        grants: [{ dimension: 'empathy', delta: 8 }],
      });
      expect(
        calculateReward({
          type: 'knowledge_first_learn',
          knowledgeId: 'kb-1',
          dimension: 'empathy',
          previousMastery: 'learning',
        })
      ).toBeNull();

      // 4. quiz pass vs fail
      expect(
        calculateReward({
          type: 'quiz_pass',
          quizId: 'q-1',
          dimension: 'cognition',
          passed: true,
        })
      ).toEqual({
        eventKey: '["quiz","q-1"]',
        sourceType: 'quiz',
        sourceId: 'q-1',
        grants: [{ dimension: 'cognition', delta: 10 }],
      });
      expect(
        calculateReward({
          type: 'quiz_pass',
          quizId: 'q-2',
          dimension: 'cognition',
          passed: false,
        })
      ).toBeNull();

      // 5. scenario first vs repeat
      expect(
        calculateReward({
          type: 'scenario_complete',
          scenarioId: 'sc-1',
          attemptId: 'att-1',
          dimension: 'charm',
          baseXp: 15,
          priorCompletions: 0,
        })
      ).toEqual({
        eventKey: '["scenario","sc-1","att-1"]',
        sourceType: 'scenario',
        sourceId: 'sc-1',
        grants: [{ dimension: 'charm', delta: 15 }],
      });
      expect(
        calculateReward({
          type: 'scenario_complete',
          scenarioId: 'sc-1',
          attemptId: 'att-2',
          dimension: 'charm',
          baseXp: 15,
          priorCompletions: 1,
        })
      ).toEqual({
        eventKey: '["scenario","sc-1","att-2"]',
        sourceType: 'scenario',
        sourceId: 'sc-1',
        grants: [{ dimension: 'charm', delta: 4 }],
      });

      // 6. roleplay review (4/3/5/4 -> empathy 8, expression 8)
      expect(
        calculateReward({
          type: 'roleplay_review',
          sessionId: 'cs-1',
          review: {
            scores: { empathy: 4, relaxation: 3, clarity: 5, boundary: 4 },
          },
        })
      ).toEqual({
        eventKey: '["roleplay","cs-1"]',
        sourceType: 'roleplay',
        sourceId: 'cs-1',
        grants: [
          { dimension: 'empathy', delta: 8 },
          { dimension: 'expression', delta: 8 },
        ],
      });

      // 7. voice review (same formula, sourceType = voice_session)
      expect(
        calculateReward({
          type: 'voice_review',
          voiceSessionId: 'vs-1',
          review: {
            scores: { empathy: 4, relaxation: 3, clarity: 5, boundary: 4 },
          },
        })
      ).toEqual({
        eventKey: '["voice","vs-1"]',
        sourceType: 'voice_session',
        sourceId: 'vs-1',
        grants: [
          { dimension: 'empathy', delta: 8 },
          { dimension: 'expression', delta: 8 },
        ],
      });

      // 8. care_log (only action awards care +5)
      expect(
        calculateReward({
          type: 'care_log',
          noteId: 'n-1',
          noteType: 'action',
        })
      ).toEqual({
        eventKey: '["care_log","n-1"]',
        sourceType: 'care_log',
        sourceId: 'n-1',
        grants: [{ dimension: 'care', delta: 5 }],
      });
      expect(
        calculateReward({
          type: 'care_log',
          noteId: 'n-2',
          noteType: 'detail',
        })
      ).toBeNull();
      expect(
        calculateReward({
          type: 'care_log',
          noteId: 'n-3',
          noteType: 'review',
        })
      ).toBeNull();
    });

    it('rejects out-of-range AI scores to prevent external XP tampering', () => {
      expect(() =>
        calculateReward({
          type: 'voice_review',
          voiceSessionId: 'vs-bad',
          review: {
            scores: { empathy: 99, relaxation: 3, clarity: 5, boundary: 4 },
          },
        })
      ).toThrow();
    });
  });

  describe('v2.9 regressions: zero-speech exclusion from streak & trend, local 01:00 AM bucketing, and cross-midnight checkin idempotency', () => {
    it('excludes 0-user-speech empty voice sessions from streak and 7-day trend, while bucketing local 01:00 AM 65s real speech into today', async () => {
      const localOneAm = new Date(2026, 11, 17, 1, 0, 0);
      const localOneAmIso = localOneAm.toISOString();
      const today = toLocalDateString(localOneAm);
      expect(today).toBe('2026-12-17');

      const repo = new SqliteRepository(
        createNodeSqliteDriver(new DatabaseSync(':memory:'))
      );
      await repo.initialize();

      try {
        const checkinUseCases = createCheckinUseCases({
          repository: repo,
          clock: () => localOneAm,
        });

        // 1. 写入 0 用户发言的空会话（即便 durationSec = 65 且带助手开场白）-> 绝不计入连胜与 7 日图
        const emptyVoice: VoiceSession = {
          id: 'vs-empty-streak',
          voiceMode: 'free_talk',
          transport: 'device_speech',
          endpointId: null,
          loadedKnowledgeIds: [],
          citedKnowledgeIds: [],
          durationSec: 65,
          prosody: null,
          transcript: [
            { role: 'assistant', text: '随时可以开始今天的练习', timestamp: localOneAmIso },
          ],
          review: null,
          status: 'reviewed',
          isDemo: false,
          createdAt: localOneAmIso,
          updatedAt: localOneAmIso,
        };
        await repo.voiceRepo.upsertSession(emptyVoice);

        const stateWithEmptyOnly = await checkinUseCases.loadTodayState(today);
        expect(stateWithEmptyOnly.streak).toEqual({
          currentStreak: 0,
          longestStreak: 0,
          todayCompleted: false,
          lastActiveDate: null,
        });
        const trendEmpty = aggregateSpeakingTrend([emptyVoice], today);
        expect(trendEmpty.sessionCount).toBe(0);
        expect(trendEmpty.totalMinutes).toBe(0);

        // 2. 写入东八区凌晨 01:00 的 65 秒真实有效发言会话 -> 准确归入当天 2026-12-17 连胜与 7 日图
        const realVoice: VoiceSession = {
          ...emptyVoice,
          id: 'vs-real-1am-65s',
          transcript: [
            {
              role: 'user',
              text: '今天凌晨练一段温和拒绝加班的开场白。',
              timestamp: localOneAmIso,
            },
            {
              role: 'assistant',
              text: '节奏很松弛，边界表达也很清晰。',
              timestamp: localOneAmIso,
            },
          ],
        };
        await repo.voiceRepo.upsertSession(realVoice);

        const stateWithReal = await checkinUseCases.loadTodayState(today);
        expect(stateWithReal.streak).toEqual({
          currentStreak: 1,
          longestStreak: 1,
          todayCompleted: true,
          lastActiveDate: '2026-12-17',
        });

        const trendReal = aggregateSpeakingTrend([emptyVoice, realVoice], today);
        expect(trendReal.sessionCount).toBe(1);
        expect(trendReal.dailyMinutes).toEqual([0, 0, 0, 0, 0, 0, 1.1]);
        expect(trendReal.totalMinutes).toBe(1.1);
      } finally {
        await repo.close();
      }
    });

    it('re-checks live local calendar day before checkin writes so stale pre-midnight date cannot grant duplicate 10 XP across midnight', async () => {
      // 模拟时钟已经跨过午夜到达 2026-12-16 00:05（本地时间），但前端未刷新仍持有旧日期 2026-12-15
      let currentNow = new Date(2026, 11, 16, 0, 5, 0);
      const repo = new SqliteRepository(
        createNodeSqliteDriver(new DatabaseSync(':memory:'))
      );
      await repo.initialize();

      try {
        const checkinUseCases = createCheckinUseCases({
          repository: repo,
          clock: () => currentNow,
        });

        // 第 1 次点击：前端误传过期昨日 '2026-12-15' -> 写入前实时核对本地日期，实际落库到 '2026-12-16' 并仅发 5 XP
        const staleAttempt = await checkinUseCases.completeCheckinSlot('energy', {
          date: '2026-12-15',
        });
        expect(staleAttempt.checkin.date).toBe('2026-12-16');
        expect(staleAttempt.reward.awarded).toBe(true);
        expect(staleAttempt.reward.totalXp).toBe(5);

        // 第 2 次点击：刷新页面切到今日 '2026-12-16' 后再次点击 -> 同一自然日严格幂等，0 XP，总计严格 5 XP（绝不双倍 10 XP）
        currentNow = new Date(2026, 11, 16, 0, 6, 0);
        const refreshedAttempt = await checkinUseCases.completeCheckinSlot('energy', {
          date: '2026-12-16',
        });
        expect(refreshedAttempt.checkin.date).toBe('2026-12-16');
        expect(refreshedAttempt.reward.awarded).toBe(false);
        expect(refreshedAttempt.reward.totalXp).toBe(0);

        const totalsAfterEnergy = await repo.growthRepo.getXpTotalsByDimension();
        expect(totalsAfterEnergy.sunshine).toBe(5);
        expect(await repo.growthRepo.getCheckin('2026-12-15')).toBeNull();

        // 同样验证 saveGoodThings 跨午夜传入旧日期时严格幂等（仅发一次 5 XP）
        const goodStale = await checkinUseCases.saveGoodThings(
          ['睡前读了十页书'],
          { date: '2026-12-15' }
        );
        expect(goodStale.checkin.date).toBe('2026-12-16');
        expect(goodStale.reward.awarded).toBe(true);
        expect(goodStale.reward.totalXp).toBe(5);

        const goodToday = await checkinUseCases.saveGoodThings(
          ['睡前读了十页书', '早起喝了一杯温水'],
          { date: '2026-12-16' }
        );
        expect(goodToday.reward.awarded).toBe(false);
        expect(goodToday.reward.totalXp).toBe(0);

        const totalsFinal = await repo.growthRepo.getXpTotalsByDimension();
        expect(totalsFinal.sunshine).toBe(10); // energy 5 + gratitude 5，无任何双倍发奖
      } finally {
        await repo.close();
      }
    });
  });
});
