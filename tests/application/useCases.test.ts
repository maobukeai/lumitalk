import { DatabaseSync } from 'node:sqlite';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAppServices,
  type AppServices,
  type VoiceProviderResolution,
} from '../../src/application';
import {
  createAppRuntime,
  resetAppRuntimeForTests,
  setAppRuntimeForTests,
} from '../../src/bootstrap';
import { COACH_PRESETS } from '../../src/content/coachPresets';
import { BUILTIN_KNOWLEDGE_BASE } from '../../src/content/knowledgeBase';
import { SCENARIOS } from '../../src/content/scenarios';
import { seedSampleKnowledgeItems } from '../helpers/sampleBooks';
import {
  DynamicScenarioTurnSchema,
  KnowledgeItemSchema,
  RoleplayReviewSchema,
} from '../../src/domain/schemas';
import type {
  DynamicScenarioTurn,
  RoleplayReview,
} from '../../src/domain/types';
import {
  LocalOfflineCoach,
  OFFLINE_PRESET_IDS,
} from '../../src/infrastructure/ai/offlineCoach';
import {
  LLMProviderError,
  OpenAICompatibleProvider,
} from '../../src/infrastructure/ai/openaiProvider';
import { parseDynamicScenarioTurn } from '../../src/infrastructure/ai/structuredParser';
import { serializeBackupSnapshot } from '../../src/infrastructure/backup/backupSerializer';
import { StaleCoachRequestError } from '../../src/application/coachUseCases';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import {
  createNodeSqliteDriver,
  SqliteRepository,
} from '../../src/infrastructure/database/sqliteRepository';
import {
  createMemoryKeyValueStorage,
  LocalEndpointConfigStore,
  MemorySecretStore,
} from '../../src/infrastructure/storage/secretStore';
import type { LLMMessage, LLMProvider } from '../../src/ports/coach';
import type { AppRepository } from '../../src/ports/repository';
import type {
  VoiceConnectConfig,
  VoiceProvider,
  VoiceSessionHandle,
  VoiceToolCall,
} from '../../src/ports/voiceProvider';
import {
  resetAppStoreForTests,
  useAppStore,
} from '../../src/state/useAppStore';

// ---------------------------------------------------------------------------
// 测试夹具：SQLite (:memory:) 与 IndexedDB (fake-indexeddb) 装配工厂
// ---------------------------------------------------------------------------

function createFixedClock(iso = '2026-12-15T10:00:00.000Z'): () => Date {
  let tick = 0;
  const baseMs = Date.parse(iso);
  return () => {
    const current = new Date(baseMs + tick * 1000);
    tick += 1;
    return current;
  };
}

async function createTestHarness(options?: {
  backend?: 'sqlite' | 'indexeddb';
  llmProvider?: LLMProvider;
  voiceProvider?: VoiceProvider;
  clockIso?: string;
  skipSampleSeed?: boolean;
}) {
  const backend = options?.backend ?? 'sqlite';
  const repository: AppRepository =
    backend === 'indexeddb'
      ? new IndexedDbRepository({
          dbName: `lumitalk_test_${Date.now()}_${Math.random()}`,
          indexedDB: new IDBFactory(),
        })
      : new SqliteRepository(createNodeSqliteDriver(new DatabaseSync(':memory:')));

  await repository.initialize();

  const secretStore = new MemorySecretStore();
  const endpointConfigStore = new LocalEndpointConfigStore({
    storage: createMemoryKeyValueStorage(),
  });
  const offlineCoach = new LocalOfflineCoach();
  const clock = createFixedClock(options?.clockIso);

  const services: AppServices = createAppServices({
    repository,
    secretStore,
    endpointConfigStore,
    offlineCoach,
    createLLMProvider: options?.llmProvider
      ? () => options.llmProvider!
      : undefined,
    resolveVoiceProvider: options?.voiceProvider
      ? (): VoiceProviderResolution => ({
          provider: options.voiceProvider!,
          endpointId: 'ep-mock-voice',
        })
      : undefined,
    clock,
  });

  await services.seed.ensureSeeded();
  if (!options?.skipSampleSeed) {
    await seedSampleKnowledgeItems(repository);
  }

  return {
    repository,
    secretStore,
    endpointConfigStore,
    services,
  };
}

afterEach(async () => {
  resetAppStoreForTests();
  await resetAppRuntimeForTests();
});

// ---------------------------------------------------------------------------
// 1. 首启种子、每日打卡防重与认知排雷
// ---------------------------------------------------------------------------

describe('seedService & checkinUseCases', () => {
  it('首启不再灌入内置书，且确保用户已存知识条目的修改不被 ensureSeeded 覆盖', async () => {
    const { repository, services } = await createTestHarness({ skipSampleSeed: true });
    try {
      expect(BUILTIN_KNOWLEDGE_BASE).toHaveLength(0);
      expect(await services.knowledge.listKnowledge()).toHaveLength(0);

      await seedSampleKnowledgeItems(repository);
      const items = await services.knowledge.listKnowledge();
      expect(items).toHaveLength(12);
      for (const item of items) {
        expect(() => KnowledgeItemSchema.parse(item)).not.toThrow();
        expect('xpReward' in (item as unknown as Record<string, unknown>)).toBe(
          false
        );
      }

      // 用户修改批注与掌握度后再次执行 ensureSeeded 绝不覆盖
      await services.knowledge.saveKnowledgeNote('kb-1', '我的真实沟通体会');
      await services.knowledge.markKnowledgeUnderstood('kb-1', '2026-12-15');

      const secondSeed = await services.seed.ensureSeeded();
      expect(secondSeed.seededKnowledgeCount).toBe(0);
      expect(secondSeed.totalKnowledgeCount).toBe(12);

      const kb1 = await repository.knowledgeRepo.getItem('kb-1');
      expect(kb1?.userNote).toBe('我的真实沟通体会');
      expect(kb1?.mastery).toBe('learning');
    } finally {
      await repository.close?.();
    }
  });

  it('每日打卡槽位防重发奖、弱项微行动换一条、三件好事与认知排雷', async () => {
    const { repository, services } = await createTestHarness();
    try {
      const today = '2026-12-15';

      await services.checkin.setTodayMood(4, today);

      // 首次完成 energy 槽位发放 5 sunshine XP
      const firstEnergy = await services.checkin.completeCheckinSlot('energy', {
        date: today,
      });
      expect(firstEnergy.reward.awarded).toBe(true);
      expect(firstEnergy.reward.totalXp).toBe(5);

      // 重复完成同一槽位严格幂等，不重复发 XP
      const dupEnergy = await services.checkin.completeCheckinSlot('energy', {
        date: today,
      });
      expect(dupEnergy.reward.awarded).toBe(false);
      expect(dupEnergy.reward.totalXp).toBe(0);

      // 换一条微行动
      const beforeSwap = await services.checkin.loadTodayState(today);
      const swapped = await services.checkin.swapDailyMicroAction(today);
      expect(swapped.action).not.toBeNull();
      expect(swapped.action?.id).not.toBe(beforeSwap.recommendedAction?.id);

      // 保存三件好事自动结算 gratitude（+5 sunshine），重复保存不重发
      const good1 = await services.checkin.saveGoodThings(
        ['午后晒了十分钟太阳', '  ', '顺利收尾了一个核心任务'],
        { date: today }
      );
      expect(good1.checkin.goodThings).toEqual([
        '午后晒了十分钟太阳',
        '顺利收尾了一个核心任务',
      ]);
      expect(good1.reward.awarded).toBe(true);
      expect(good1.reward.totalXp).toBe(5);

      const good2 = await services.checkin.saveGoodThings(
        ['午后晒了十分钟太阳', '顺利收尾了一个核心任务', '和朋友聊得很放松'],
        { date: today }
      );
      expect(good2.reward.awarded).toBe(false);

      // 认知情绪排雷 +5 cognition XP
      const thoughtRes = await services.checkin.submitThoughtRecord({
        date: today,
        fact: '对方两小时没回复消息',
        feeling: '有点忐忑',
        assumption: '可能在忙着开会或还没看到手机',
        actionableStep: '先专心做好手头的事，晚上自然再看',
      });
      expect(thoughtRes.reward.awarded).toBe(true);
      expect(thoughtRes.reward.grants).toEqual([
        { dimension: 'cognition', delta: 5 },
      ]);

      const state = await services.checkin.loadTodayState(today);
      expect(state.todayCheckin.mood).toBe(4);
      expect(state.xpTotals.sunshine).toBe(10);
      expect(state.xpTotals.cognition).toBe(5);
      expect(state.streak.currentStreak).toBe(1);
      expect(state.dailyStudyQueue.length).toBeGreaterThanOrEqual(1);
    } finally {
      await repository.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 2. 知识库导入降级、检索、精读防重、抽查推进与情景首通/复练
// ---------------------------------------------------------------------------

describe('knowledgeUseCases', () => {
  it('笔记导入在在线 AI 失败时优雅降级离线提炼，并可立即被本地知识库检索命中', async () => {
    const failingLlm: LLMProvider = {
      id: 'ep-fail',
      chat: vi.fn(async () => {
        throw new Error('网络断开');
      }),
      generateStructured: vi.fn(async () => {
        throw new Error('网络超时');
      }),
      testConnection: vi.fn(async () => ({
        ok: false,
        latencyMs: 10,
        message: 'fail',
      })),
    };

    const { repository, services } = await createTestHarness({
      llmProvider: failingLlm,
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-test-123456',
      });

      const imported = await services.knowledge.importKnowledgeNote({
        title: '冷场时的开放式接话法',
        dimension: 'expression',
        rawText:
          '聊天冷场时不要急着连问三个问题。\n口诀：先复述对方刚才提到的一个生活细节，再分享自己一个轻巧小经历。\n误区：避免生硬转场像查户口。\n示例：“你刚才说最近在学手冲，我上次试浅烘豆结果差点冲成中药，你一般用什么水温呀？”',
      });

      expect(imported.usedOfflineFallback).toBe(true);
      expect(imported.item.source).toBe('user');
      expect(imported.item.dimension).toBe('expression');
      expect(imported.item.mantra).toContain('复述');

      // 收藏与个人批注
      const bookmarked = await services.knowledge.toggleKnowledgeBookmark(
        imported.item.id
      );
      expect(bookmarked.bookmarked).toBe(true);

      await services.knowledge.saveKnowledgeNote(
        imported.item.id,
        '明天聚餐冷场时立刻实战一次'
      );

      // 本地检索命中用户导入笔记
      const hits = await services.knowledge.searchKnowledgeItems(
        '冷场 开放式接话 手冲',
        3
      );
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0]?.item.id).toBe(imported.item.id);
    } finally {
      await repository.close?.();
    }
  });

  it('首次精读发 8 XP 且不重发；AI 抽查推进掌握度至 mastered 并排定复习日发 10 XP', async () => {
    const { repository, services } = await createTestHarness();
    try {
      const today = '2026-12-15';

      // 首次精读 kb-1 (empathy)
      const learn1 = await services.knowledge.markKnowledgeUnderstood(
        'kb-1',
        today
      );
      expect(learn1.item.mastery).toBe('learning');
      expect(learn1.item.nextReviewAt).toBe('2026-12-16');
      expect(learn1.reward.awarded).toBe(true);
      expect(learn1.reward.grants).toEqual([{ dimension: 'empathy', delta: 8 }]);

      // 再次点击“已学懂”不重复发奖
      const learn2 = await services.knowledge.markKnowledgeUnderstood(
        'kb-1',
        today
      );
      expect(learn2.reward.awarded).toBe(false);

      // 开放题离线抽查通过 -> mastery=mastered, nextReviewAt=+3d (2026-12-18), +10 empathy XP
      const quizPass = await services.knowledge.submitKnowledgeQuiz({
        knowledgeId: 'kb-1',
        quizId: 'qz-1',
        userAnswer:
          '这周第二次临时改期我确实有点小失落，希望下周确定时间后提前一天告诉我好不好？',
        preferOffline: true,
        todayDate: today,
      });
      expect(quizPass.evaluation.passed).toBe(true);
      expect(quizPass.item.mastery).toBe('mastered');
      expect(quizPass.item.reviewCount).toBe(1);
      expect(quizPass.item.nextReviewAt).toBe('2026-12-18');
      expect(quizPass.reward.awarded).toBe(true);
      expect(quizPass.reward.grants).toEqual([
        { dimension: 'empathy', delta: 10 },
      ]);

      // 同一个 quizId 重复提交幂等防重
      const quizDup = await services.knowledge.submitKnowledgeQuiz({
        knowledgeId: 'kb-1',
        quizId: 'qz-1',
        userAnswer:
          '这周第二次临时改期我确实有点小失落，希望下周确定时间后提前一天告诉我好不好？',
        preferOffline: true,
        todayDate: today,
      });
      expect(quizDup.reward.awarded).toBe(false);

      // 选择题抽查（kb-2 动态辨析题）
      const kb2ChoiceQ = await services.knowledge.getQuizQuestion({
        knowledgeId: 'kb-2',
        mode: 'discriminate',
        preferOffline: true,
      });
      const kb2RightOptionId = kb2ChoiceQ.options!.find((o) => o.isCorrect)!.id;
      const choiceQuiz = await services.knowledge.submitKnowledgeQuiz({
        knowledgeId: 'kb-2',
        quizId: kb2ChoiceQ.id,
        question: kb2ChoiceQ,
        selectedOptionId: kb2RightOptionId,
        todayDate: today,
      });
      expect(choiceQuiz.evaluation.passed).toBe(true);
      expect(choiceQuiz.item.mastery).toBe('mastered');
      expect(choiceQuiz.reward.awarded).toBe(true);
    } finally {
      await repository.close?.();
    }
  });

  it('情景闯关首通发全额 XP、同 attemptId 防重、复练发 30% XP', async () => {
    const { repository, services } = await createTestHarness();
    try {
      const pack = SCENARIOS[0]!;
      // 沿每个节点第 0 个选项走完完整路径至终点
      const choicePath: string[] = [];
      let currentNodeId: string | null = pack.startNodeId;
      let expectedBaseXp = 0;
      while (currentNodeId !== null) {
        const node = pack.nodes.find((n) => n.id === currentNodeId)!;
        const opt = node.options[0]!;
        choicePath.push(`${node.id}:${opt.id}`);
        expectedBaseXp += opt.xpReward;
        currentNodeId = opt.nextNodeId;
      }

      // 1. 首通
      const firstRun = await services.knowledge.completeScenarioAttempt({
        scenarioId: pack.id,
        choicePath,
        attemptId: 'att-first',
      });
      expect(firstRun.scenarioReward.isFirstCompletion).toBe(true);
      expect(firstRun.reward.awarded).toBe(true);
      expect(firstRun.reward.totalXp).toBe(expectedBaseXp);
      expect(firstRun.progress.attempts).toBe(1);

      // 2. 相同 attemptId 重复提交：完全幂等，不重发 XP 且不递增 attempts
      const replaySameAttempt =
        await services.knowledge.completeScenarioAttempt({
          scenarioId: pack.id,
          choicePath,
          attemptId: 'att-first',
        });
      expect(replaySameAttempt.reward.awarded).toBe(false);
      expect(replaySameAttempt.progress.attempts).toBe(1);

      // 3. 新 attemptId 复练：发放 Math.max(1, Math.floor(baseXp * 0.3))
      const repeatRun = await services.knowledge.completeScenarioAttempt({
        scenarioId: pack.id,
        choicePath,
        attemptId: 'att-repeat',
      });
      const expectedRepeatXp = Math.max(1, Math.floor(expectedBaseXp * 0.3));
      expect(repeatRun.scenarioReward.isFirstCompletion).toBe(false);
      expect(repeatRun.reward.awarded).toBe(true);
      expect(repeatRun.reward.totalXp).toBe(expectedRepeatXp);
      expect(repeatRun.progress.attempts).toBe(2);
    } finally {
      await repository.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 3. 人际档案、文字对练原句核验与军师知识库引用
// ---------------------------------------------------------------------------

describe('careUseCases & coachUseCases', () => {
  it('人际档案仅 action 流水发 5 care XP，detail/review 不发 XP，且准确计算近 7 天提醒', async () => {
    const { repository, services } = await createTestHarness();
    try {
      const profile = await services.care.createCareProfile({
        nickname: '小晴',
        relationship: '好朋友',
        likes: '抹茶拿铁',
        dislikesTaboos: '不吃香菜',
        importantDates: [
          { id: 'd1', label: '生日', kind: 'annual', monthDay: '12-18' },
          { id: 'd2', label: '已过期约会', kind: 'once', date: '2026-12-01' },
        ],
      });

      const detailNote = await services.care.addCareNote({
        profileId: profile.id,
        noteType: 'detail',
        content: '提到最近在追一部纪录片',
      });
      expect(detailNote.reward.awarded).toBe(false);

      const actionNote = await services.care.addCareNote({
        profileId: profile.id,
        noteType: 'action',
        content: '提前帮她订了避开空调直吹的靠窗位',
      });
      expect(actionNote.reward.awarded).toBe(true);
      expect(actionNote.reward.grants).toEqual([{ dimension: 'care', delta: 5 }]);

      const reminders = await services.care.getUpcomingReminders('2026-12-15', 7);
      expect(reminders).toHaveLength(1);
      expect(reminders[0]?.label).toBe('生日');
      expect(reminders[0]?.daysUntil).toBe(3);
    } finally {
      await repository.close?.();
    }
  });

  it('角色扮演复盘过滤 AI 虚构原句，并按本地四项评分换算 empathy/expression XP', async () => {
    const mockReview: RoleplayReview = {
      scores: { empathy: 4, relaxation: 5, clarity: 4, boundary: 3 },
      highlights: ['真诚接住了对方情绪'],
      rewrites: [
        {
          original: '听起来你这周确实挺累的',
          improved: '听起来你这周确实绷得挺紧的，先不急着想方案，好好喘口气。',
          reason: '真实来自用户发言，应当保留',
        },
        {
          original: '这是AI凭空捏造的一句用户从没说过的话',
          improved: '改写版',
          reason: '虚构原句必须被拦截',
        },
      ],
      recommendedKnowledgeId: 'kb-1',
      recommendedReason: '巩固非暴力沟通四要素',
    };

    const mockLlm: LLMProvider = {
      id: 'ep-mock',
      chat: vi.fn(async () => '谢谢你这么说，确实连着忙了好几天有点累。'),
      generateStructured: vi.fn(async () => mockReview as never),
      testConnection: vi.fn(async () => ({
        ok: true,
        latencyMs: 20,
        message: 'OK',
      })),
    };

    const { repository, services } = await createTestHarness({
      llmProvider: mockLlm,
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-roleplay-test',
      });

      const started = await services.coach.startRoleplaySession({
        presetId: 'preset-comfort',
      });
      await services.coach.sendRoleplayMessage({
        sessionId: started.session.id,
        content: '听起来你这周确实挺累的，要不要先一起吃顿热饭？',
      });

      const finished = await services.coach.finishRoleplaySession({
        sessionId: started.session.id,
      });

      // 虚构原句已被拦截，仅保留 1 条真实原句改写
      expect(finished.invalidRewriteCount).toBe(1);
      expect(finished.review).not.toBeNull();
      expect(finished.review!.rewrites).toHaveLength(1);
      expect(finished.review!.rewrites[0]?.original).toBe(
        '听起来你这周确实挺累的'
      );

      // 本地四项评分计分：empathy = 4 + 3 = 7, expression = 4 + 5 = 9
      expect(finished.reward).not.toBeNull();
      expect(finished.reward!.awarded).toBe(true);
      expect(finished.xpEarned).toBe(16);
      expect(finished.reward!.grants).toEqual([
        { dimension: 'empathy', delta: 7 },
        { dimension: 'expression', delta: 9 },
      ]);
    } finally {
      await repository.close?.();
    }
  });

  it('军师回复检索本地知识库 Top-3 注入，且仅使用用户确认过的脱敏人物摘要', async () => {
    const capturedMessages: LLMMessage[][] = [];
    const mockLlm: LLMProvider = {
      id: 'ep-advisor',
      chat: vi.fn(async () => ''),
      generateStructured: vi.fn(async (messages) => {
        capturedMessages.push(messages);
        return {
          citedKnowledgeIds: ['kb-5', 'kb-nonexistent'],
          facts: ['对方告知本周加班繁忙，提出周末看展改期'],
          inferences: ['对方当前精力偏低需要轻松空间'],
          replies: {
            steady: '这周辛苦了，先专心忙完好好歇歇，展期还长下周再约。',
            playful: '收到，本周电量全权批给工作和被窝！',
            boundary: '完全理解，等你下周节奏松下来随时告诉我。',
          },
          psychologyNote: '结合《课题分离与互惠压力释放》，主动撤掉压力更显松弛。',
          nextSignals: '若对方主动续约新时间即可顺势推进。',
        } as never;
      }),
      testConnection: vi.fn(async () => ({
        ok: true,
        latencyMs: 12,
        message: 'OK',
      })),
    };

    const { repository, services } = await createTestHarness({
      llmProvider: mockLlm,
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-advisor-test',
      });

      const profile = await services.care.createCareProfile({
        nickname: '绝密真名张三',
        relationship: '暧昧对象',
        likes: '安静书店',
        dislikesTaboos: '不喜欢连续催问',
      });

      const reply = await services.coach.requestAdvisorReply({
        question: '对方说这周加班，周末展览先改期，怎么回更自然体面？',
        intent: '释放压力并保留好感',
        profileId: profile.id,
        confirmedProfileSummary: '喜好：安静书店；忌口与避雷：不喜欢连续催问',
      });

      expect(reply.retrievedSnippets.length).toBeGreaterThan(0);
      // 仅保留本地真实存在的知识 ID（剔除幻觉 ID kb-nonexistent）
      expect(reply.result.citedKnowledgeIds).toEqual(['kb-5']);

      const userPrompt = capturedMessages[0]?.[1]?.content ?? '';
      expect(userPrompt).toContain('喜好：安静书店');
      // 严禁把未确认的原始 nickname 外发给 AI
      expect(userPrompt).not.toContain('绝密真名张三');
    } finally {
      await repository.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 4. 实时语音工具调用查库、掌握度写库、结算与口语趋势
// ---------------------------------------------------------------------------

describe('voiceUseCases', () => {
  it('语音会话支持 search_knowledge_base 查库、update_mastery 写库并落库结算 XP 与趋势', async () => {
    let capturedConfig: VoiceConnectConfig | null = null;
    const sentToolResponses: Array<{
      callId: string;
      name: string;
      result: unknown;
    }> = [];

    const mockVoiceProvider: VoiceProvider = {
      transport: 'gemini_live',
      async connect(config): Promise<VoiceSessionHandle> {
        capturedConfig = config;
        return {
          transport: 'gemini_live',
          sendAudioChunk: () => {},
          sendToolResponse: (callId, name, result) => {
            sentToolResponses.push({ callId, name, result });
          },
          interrupt: () => {},
          close: async () => {},
        };
      },
    };

    const { repository, services } = await createTestHarness({
      voiceProvider: mockVoiceProvider,
    });
    try {
      const toolResults: Array<{ call: VoiceToolCall; ok: boolean }> = [];

      const started = await services.voice.startVoiceCoachSession({
        voiceMode: 'kb_rag',
        loadedKnowledgeIds: ['kb-1'],
        callbacks: {
          onAudioOut: () => {},
          onTranscript: () => {},
          onToolCallResult: (call, res) => {
            toolResults.push({ call, ok: res.ok });
          },
          onError: (err) => {
            throw new Error(`不应报错：${err.message}`);
          },
        },
      });

      expect(started.tools).toHaveLength(2);
      expect(started.systemInstruction).toContain('search_knowledge_base');

      // 模拟模型通过 Gemini Live 触发 search_knowledge_base 与 update_mastery
      capturedConfig!.onToolCall({
        id: 'call-search-1',
        name: 'search_knowledge_base',
        args: { query: '非暴力沟通 事实 感受', limit: 2 },
      });
      capturedConfig!.onTranscript(
        'user',
        '这周第二次临时改期我确实有点失落，下次提前一天告诉我好不好？'
      );
      capturedConfig!.onToolCall({
        id: 'call-mastery-1',
        name: 'update_mastery',
        args: { knowledge_id: 'kb-1', mastery: 'mastered' },
      });

      await vi.waitFor(() => {
        expect(sentToolResponses).toHaveLength(2);
      });

      expect(toolResults.every((r) => r.ok)).toBe(true);
      const searchResp = sentToolResponses.find(
        (r) => r.name === 'search_knowledge_base'
      )?.result as { ok: boolean; items: Array<{ id: string }> };
      expect(searchResp.ok).toBe(true);
      expect(searchResp.items.some((item) => item.id === 'kb-1')).toBe(true);

      // 校验知识库掌握度已真实落库更新为 mastered
      const updatedKb1 = await repository.knowledgeRepo.getItem('kb-1');
      expect(updatedKb1?.mastery).toBe('mastered');
      expect(updatedKb1?.nextReviewAt).toBe('2026-12-18');

      // 结束语音会话并结算 XP
      const finished = await services.voice.finishVoiceSession({
        sessionId: started.session.id,
        durationSec: 180,
        transcript: [
          {
            role: 'user',
            text: '这周第二次临时改期我确实有点失落，下次提前一天告诉我好不好？',
            audioUri: 'data:audio/webm;base64,AAAA',
            audioDurationSec: 12,
            audioMimeType: 'audio/webm',
          },
          {
            role: 'assistant',
            text: '表达非常真诚自然，语速从容且没有指责感。',
          },
        ],
        preferOfflineReview: true,
      });

      expect(finished.session.status).toBe('reviewed');
      expect(finished.session.citedKnowledgeIds).toContain('kb-1');
      expect(finished.session.prosody?.wordsPerMin).toBeGreaterThan(0);
      expect(finished.reward.awarded).toBe(true);
      expect(finished.reward.totalXp).toBeGreaterThanOrEqual(4);

      const trend = await services.voice.getSpeakingTrend('2026-12-15');
      expect(trend.sessionCount).toBe(1);
      expect(trend.totalMinutes).toBe(3);
      expect(trend.dailyMinutes[6]).toBe(3);
    } finally {
      await repository.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 5. 端点密钥隔离、11 表备份回环与 Zustand Store 集成测试
// ---------------------------------------------------------------------------

describe('settingsUseCases & useAppStore', () => {
  it('变更端点 URL/model 时自动更新 endpoint_id 并销毁旧密钥；11 表备份完整回环且拒绝非法/含密钥备份', async () => {
    const { repository, secretStore, services } = await createTestHarness({
      backend: 'indexeddb',
    });

    try {
      // 1. 端点配置与变更轮换清空旧密钥
      const ep1 = await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-old-secret-key',
      });
      expect(ep1.hasApiKey).toBe(true);

      const ep2 = await services.settings.saveEndpointAndKey({
        id: ep1.config.id,
        providerId: 'deepseek',
        name: 'DeepSeek 代理',
        baseUrl: 'https://proxy.example.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
      });
      expect(ep2.rotated).toBe(true);
      expect(ep2.config.id).not.toBe(ep1.config.id);
      expect(ep2.hasApiKey).toBe(false);
      // 旧端点密钥必须已被彻底清空
      expect(await secretStore.getApiKey(ep1.config.id)).toBeNull();

      // 2. 写入跨表业务数据后执行 11 表备份导出
      await services.checkin.completeCheckinSlot('energy', {
        date: '2026-12-15',
      });
      await services.checkin.submitThoughtRecord({
        date: '2026-12-15',
        fact: '事实 A',
        feeling: '感受 B',
        assumption: '假设 C',
        actionableStep: '行动 D',
      });
      const profile = await services.care.createCareProfile({
        nickname: '测试好友',
        relationship: '朋友',
      });
      await services.care.addCareNote({
        profileId: profile.id,
        noteType: 'action',
        content: '记住对方怕冷并提前选了避风位',
      });
      await services.knowledge.markKnowledgeUnderstood('kb-1', '2026-12-15');
      const rp = await services.coach.startRoleplaySession({
        presetId: 'preset-icebreak',
        preferOffline: true,
      });
      await services.coach.sendRoleplayMessage({
        sessionId: rp.session.id,
        content: '那天聚会音乐挺舒服的，你平时周末喜欢去哪儿放松？',
      });
      await services.coach.finishRoleplaySession({
        sessionId: rp.session.id,
        preferOffline: true,
      });

      const exported = await services.settings.exportAppBackup();
      expect(exported.json).not.toContain('sk-old-secret-key');
      expect(exported.snapshot.tables.knowledge_items.length).toBe(12);
      expect(exported.snapshot.tables.daily_checkins.length).toBe(1);
      expect(exported.snapshot.tables.care_profiles.length).toBe(1);
      expect(exported.snapshot.tables.coach_sessions.length).toBe(1);

      // 3. 夹带敏感密钥字段的备份必须被拦截且不破坏原库
      const poisoned = JSON.parse(exported.json) as Record<string, unknown>;
      poisoned.apiKey = 'sk-leaked';
      const rejected = await services.settings.importAppBackup(
        JSON.stringify(poisoned)
      );
      expect(rejected.ok).toBe(false);

      // 4. 在全新空库导入备份，验证 11 表完整回环一致
      const targetHarness = await createTestHarness({ backend: 'sqlite' });
      try {
        const imported = await targetHarness.services.settings.importAppBackup(
          exported.json
        );
        expect(imported.ok).toBe(true);

        const restoredState =
          await targetHarness.services.checkin.loadTodayState('2026-12-15');
        expect(restoredState.xpTotals.sunshine).toBe(5);
        expect(restoredState.xpTotals.cognition).toBe(5);
        expect(restoredState.xpTotals.care).toBe(5);
        expect(restoredState.xpTotals.empathy).toBeGreaterThanOrEqual(8);

        const restoredProfiles =
          await targetHarness.services.care.listCareProfiles();
        expect(restoredProfiles).toHaveLength(1);
        expect(restoredProfiles[0]?.nickname).toBe('测试好友');
      } finally {
        await targetHarness.repository.close?.();
      }
    } finally {
      await repository.close?.();
    }
  });

  it('useAppStore 通过 AppRuntime 完成 bootstrap、打卡、知识导入与军师预览确认闭环', async () => {
    const runtime = createAppRuntime({
      requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
      platform: 'web',
      repository: new IndexedDbRepository({
        dbName: `lumitalk_store_test_${Date.now()}`,
        indexedDB: new IDBFactory(),
      }),
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({
        storage: createMemoryKeyValueStorage(),
      }),
      audioBridge: null,
      clock: createFixedClock('2026-12-15T10:00:00.000Z'),
    });

    setAppRuntimeForTests(runtime);

    await useAppStore.getState().bootstrap('2026-12-15');
    expect(useAppStore.getState().initialized).toBe(true);
    expect(useAppStore.getState().knowledgeItems).toHaveLength(
      BUILTIN_KNOWLEDGE_BASE.length
    );

    // 打卡并确认 XP 与连胜更新
    await useAppStore.getState().completeCheckinSlot('energy');
    expect(useAppStore.getState().xpTotals.sunshine).toBe(5);
    expect(useAppStore.getState().streak.currentStreak).toBe(1);

    // 创建人际档案并验证军师脱敏预览 -> 显式确认流程
    const profile = await useAppStore.getState().createCareProfile({
      nickname: '不应外发的真名',
      relationship: '同事',
      likes: '手冲咖啡',
      dislikesTaboos: '不喜欢临时加班',
    });

    useAppStore.getState().selectAdvisorProfile(profile.id);
    // 默认未勾选任何字段，摘要为空且未确认
    expect(useAppStore.getState().advisorDraftSummary).toBe('');
    expect(useAppStore.getState().advisorConfirmedSummary).toBeNull();

    useAppStore.getState().setAdvisorSelectedFields(['likes', 'dislikesTaboos']);
    expect(useAppStore.getState().advisorDraftSummary).toContain('手冲咖啡');
    expect(useAppStore.getState().advisorDraftSummary).not.toContain(
      '不应外发的真名'
    );
    expect(useAppStore.getState().advisorConfirmedSummary).toBeNull();

    useAppStore.getState().confirmAdvisorProfileSummary();
    expect(useAppStore.getState().advisorConfirmedSummary).toContain('手冲咖啡');

    const advisorRes = await useAppStore.getState().requestAdvisorReply({
      question: '同事临时让我周末帮做 30 页 PPT，怎么温和拒绝？',
      preferOffline: true,
    });
    expect(advisorRes.result.replies.boundary.length).toBeGreaterThan(5);
    expect(useAppStore.getState().lastAdvisorResult).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 6. v2.1 全陪练 AI + 个人知识库联动、动态情景推进与独立文字/语音通道诊断回归测试
// ---------------------------------------------------------------------------

describe('v2.1 coach AI + knowledge RAG & independent voice endpoint diagnostics', () => {
  it('全部 6 套角色扮演离线剧本均有专属开场与推进台词（职场 PREP 与用心关怀绝不串台到微信破冰）', async () => {
    const { repository, services } = await createTestHarness();
    try {
      expect(COACH_PRESETS).toHaveLength(6);
      expect(new Set(OFFLINE_PRESET_IDS)).toEqual(
        new Set(COACH_PRESETS.map((p) => p.id))
      );

      const icebreakForbiddenPhrases = [
        '聚会那天人好多',
        '我平时确实容易慢热',
        '下班后一般怎么切换状态',
      ];

      const openings = new Set<string>();
      for (const preset of COACH_PRESETS) {
        const started = await services.coach.startRoleplaySession({
          presetId: preset.id,
          preferOffline: true,
        });
        expect(started.messages).toHaveLength(1);
        const opening = started.messages[0]!.content;
        expect(opening).toBe(preset.opening);
        openings.add(opening);

        const turn1 = await services.coach.sendRoleplayMessage({
          sessionId: started.session.id,
          content:
            preset.id === 'preset-prep'
              ? '我先说核心结论：建议优先落地关键链路。'
              : preset.id === 'preset-care'
                ? '退烧了但嗓子哑一定很难受，我顺手点杯温水放门口不用急着回我。'
                : '听起来你这阵子状态挺真实的，按舒服的节奏慢慢来。',
        });
        const turn2 = await services.coach.sendRoleplayMessage({
          sessionId: started.session.id,
          content:
            preset.id === 'preset-prep'
              ? '上周的复盘数据说明这样能把交付风险和兜底都稳住。'
              : preset.id === 'preset-care'
                ? '你先安静歇会儿养好嗓子，有需要随时发我。'
                : '那我们后面挑个各自都轻松的时间再慢慢推进。',
        });

        expect(turn1.assistantMessage.content).not.toBe(
          turn2.assistantMessage.content
        );
        expect(turn1.source).toBe('offline_rule');
        expect(
          (turn1.assistantMessage.structured as Record<string, unknown>)?.source
        ).toBe('offline_rule');

        if (preset.id === 'preset-prep') {
          expect(turn1.assistantMessage.content).toMatch(
            /结论|依据|数据|方案|排期|风险/
          );
          expect(turn2.assistantMessage.content).toMatch(
            /案例|风险|兜底|方案|闭环/
          );
          for (const forbidden of icebreakForbiddenPhrases) {
            expect(turn1.assistantMessage.content).not.toContain(forbidden);
            expect(turn2.assistantMessage.content).not.toContain(forbidden);
          }
        }

        if (preset.id === 'preset-care') {
          expect(turn1.assistantMessage.content).toMatch(
            /嗓子|温水|负担|门口|退烧|休息|生病/
          );
          expect(turn2.assistantMessage.content).toMatch(
            /体贴|细心|养好|休息|嗓子|压力/
          );
          for (const forbidden of icebreakForbiddenPhrases) {
            expect(turn1.assistantMessage.content).not.toContain(forbidden);
            expect(turn2.assistantMessage.content).not.toContain(forbidden);
          }
        }
      }

      expect(openings.size).toBe(6);
    } finally {
      await repository.close?.();
    }
  });

  it('角色扮演每轮自动检索个人知识库并把用户自建卡注入 Prompt 与 structured.citedKnowledgeIds', async () => {
    const capturedChatCalls: LLMMessage[][] = [];
    const mockLlm: LLMProvider = {
      id: 'ep-rag-rp',
      chat: vi.fn(async (messages) => {
        capturedChatCalls.push(messages);
        return '你先肯定具体亮点再提建议的方式很让人容易接受，具体数据方面你打算怎么对齐？';
      }),
      generateStructured: vi.fn(async () => {
        throw new Error('unused');
      }),
      testConnection: vi.fn(async () => ({
        ok: true,
        latencyMs: 15,
        message: 'OK',
      })),
    };

    const { repository, services } = await createTestHarness({
      llmProvider: mockLlm,
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-rag-test',
      });

      const userCard = await services.knowledge.importKnowledgeNote({
        title: '三明治反馈法',
        dimension: 'expression',
        rawText:
          '口诀：先肯定具体亮点，再提可落地建议，最后给正向期待。\n在职场给同事提修改建议时，用三明治反馈法可以大幅降低防御感。',
        preferOffline: true,
      });

      // 1. 在线角色扮演逐轮检索并挂载用户自建卡
      const onlineSession = await services.coach.startRoleplaySession({
        presetId: 'preset-prep',
      });
      const onlineTurn = await services.coach.sendRoleplayMessage({
        sessionId: onlineSession.session.id,
        content: '我想先用三明治反馈法肯定团队亮点，再给出排期压缩建议。',
      });

      expect(onlineTurn.source).toBe('ai');
      expect(onlineTurn.usedOfflineFallback).toBe(false);
      expect(onlineTurn.citedKnowledgeIds).toContain(userCard.item.id);
      const onlineStructured = onlineTurn.assistantMessage.structured as {
        source: string;
        citedKnowledgeIds: string[];
        fallbackReason: string | null;
      };
      expect(onlineStructured.source).toBe('ai');
      expect(onlineStructured.citedKnowledgeIds).toContain(userCard.item.id);
      expect(onlineStructured.fallbackReason).toBeNull();

      const systemPrompt = capturedChatCalls[0]?.[0]?.content ?? '';
      expect(systemPrompt).toContain('三明治反馈法');
      expect(systemPrompt).toContain(userCard.item.id);

      // 2. 离线角色扮演同样挂载用户自建卡并在回复中轻度引用
      const offlineSession = await services.coach.startRoleplaySession({
        presetId: 'preset-prep',
        preferOffline: true,
      });
      const offlineTurn = await services.coach.sendRoleplayMessage({
        sessionId: offlineSession.session.id,
        content: '我准备用三明治反馈法来做本次项目汇报。',
      });
      const offlineStructured = offlineTurn.assistantMessage.structured as {
        source: string;
        citedKnowledgeIds: string[];
      };
      expect(offlineStructured.source).toBe('offline_rule');
      expect(offlineStructured.citedKnowledgeIds).toContain(userCard.item.id);
      expect(offlineTurn.assistantMessage.content).toContain('三明治反馈法');
    } finally {
      await repository.close?.();
    }
  });

  it('知识库超过 20 张卡片时，对话复盘通过相关度检索精准推荐第 20 张用户自建卡（不截断前 16 张）', async () => {
    const capturedReviewPrompts: string[] = [];
    let targetCard20Id = '';

    const mockLlm: LLMProvider = {
      id: 'ep-review-rag',
      chat: vi.fn(async () => '听起来这个思路很有意思，具体怎么开口呢？'),
      generateStructured: vi.fn(async (messages) => {
        const promptText = messages[1]?.content ?? '';
        capturedReviewPrompts.push(promptText);
        return {
          scores: { empathy: 4, relaxation: 5, clarity: 4, boundary: 4 },
          highlights: ['自然运用了轻巧的二选一降压提问'],
          rewrites: [],
          recommendedKnowledgeId: targetCard20Id,
          recommendedReason: '本次对话紧扣你第 20 张自建笔记《反向提问降压术》',
        } as never;
      }),
      testConnection: vi.fn(async () => ({
        ok: true,
        latencyMs: 12,
        message: 'OK',
      })),
    };

    const { repository, services } = await createTestHarness({
      llmProvider: mockLlm,
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-review-rag',
      });

      // 已有 12 张内置卡，再依次写入 9 张用户卡（总计 21 张），第 20 张为目标自建卡
      for (let i = 13; i <= 21; i += 1) {
        const isCard20 = i === 20;
        const imported = await services.knowledge.importKnowledgeNote({
          title: isCard20 ? '反向提问降压术' : `日常阅读笔记占位卡片${i}`,
          dimension: isCard20 ? 'charm' : 'sunshine',
          rawText: isCard20
            ? '口诀：把审问式追问改成轻巧二选一，瞬间卸下对方防御。\n反向提问降压术特别适合初识微信聊天与邀约降压。'
            : `这是第 ${i} 张与海洋地质观测相关的占位笔记内容，用于验证超过 20 张卡片时不被前 16 张截断。`,
          preferOffline: true,
        });
        if (isCard20) {
          targetCard20Id = imported.item.id;
        }
      }

      const allItems = await services.knowledge.listKnowledge();
      expect(allItems.length).toBe(12 + 9);

      // 1. 在线复盘：Prompt 候选目录必须包含第 20 张用户自建卡且成功推荐
      const onlineSession = await services.coach.startRoleplaySession({
        presetId: 'preset-icebreak',
      });
      await services.coach.sendRoleplayMessage({
        sessionId: onlineSession.session.id,
        content: '我想试试反向提问降压术，把追问改成轻巧二选一卸下防御。',
      });
      const onlineFinished = await services.coach.finishRoleplaySession({
        sessionId: onlineSession.session.id,
      });

      expect(capturedReviewPrompts[0]).toContain(targetCard20Id);
      expect(capturedReviewPrompts[0]).toContain('反向提问降压术');
      expect(onlineFinished.review).not.toBeNull();
      expect(onlineFinished.review!.recommendedKnowledgeId).toBe(targetCard20Id);
      expect(onlineFinished.review!.source).toBe('ai');
      expect(onlineFinished.review!.fallbackReason).toBeNull();

      // 2. 离线复盘：同样基于相关度检索精准推荐第 20 张用户自建卡
      const offlineSession = await services.coach.startRoleplaySession({
        presetId: 'preset-icebreak',
        preferOffline: true,
      });
      await services.coach.sendRoleplayMessage({
        sessionId: offlineSession.session.id,
        content: '刚才练习了反向提问降压术，用轻巧二选一来降压。',
      });
      const offlineFinished = await services.coach.finishRoleplaySession({
        sessionId: offlineSession.session.id,
        preferOffline: true,
      });

      expect(offlineFinished.review).not.toBeNull();
      expect(offlineFinished.review!.recommendedKnowledgeId).toBe(targetCard20Id);
      expect(offlineFinished.review!.source).toBe('offline_rule');
      expect(() => RoleplayReviewSchema.parse(offlineFinished.review)).not.toThrow();
    } finally {
      await repository.close?.();
    }
  });

  it('AI 在线失败回落离线时，对练、复盘与军师均准确标注 source=offline_rule 与 fallbackReason', async () => {
    const failingLlm: LLMProvider = {
      id: 'ep-always-fail',
      chat: vi.fn(async () => {
        throw new Error('接口 429 频率超限');
      }),
      generateStructured: vi.fn(async () => {
        throw new Error('远端服务 503 暂时不可用');
      }),
      testConnection: vi.fn(async () => ({
        ok: false,
        latencyMs: 5,
        message: '503',
      })),
    };

    const { repository, services } = await createTestHarness({
      llmProvider: failingLlm,
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-fail-fallback',
      });

      // 1. 角色扮演对话失败降级
      const rp = await services.coach.startRoleplaySession({
        presetId: 'preset-care',
      });
      const sent = await services.coach.sendRoleplayMessage({
        sessionId: rp.session.id,
        content: '刚退烧嗓子还哑的话，我给你点杯温梨水放门口，不用急着回我。',
      });
      expect(sent.usedOfflineFallback).toBe(true);
      expect(sent.source).toBe('offline_rule');
      expect(sent.fallbackReason).toContain('429');
      const structured = sent.assistantMessage.structured as {
        source: string;
        fallbackReason: string | null;
      };
      expect(structured.source).toBe('offline_rule');
      expect(structured.fallbackReason).toContain('429');

      // 2. 复盘失败降级
      const finished = await services.coach.finishRoleplaySession({
        sessionId: rp.session.id,
      });
      expect(finished.usedOfflineFallback).toBe(true);
      expect(finished.review).not.toBeNull();
      expect(finished.review!.source).toBe('offline_rule');
      expect(finished.review!.fallbackReason).toContain('503');

      // 3. 军师失败降级
      const advice = await services.coach.requestAdvisorReply({
        question: '对方临时加班取消约会怎么回比较体面？',
      });
      expect(advice.usedOfflineFallback).toBe(true);
      expect(advice.result.source).toBe('offline_rule');
      expect(advice.result.fallbackReason).toContain('503');
    } finally {
      await repository.close?.();
    }
  });

  it('generateDynamicScenarioTurn 在线、解析器与离线降级均返回符合 DynamicScenarioTurnSchema 的结构化三档回合', async () => {
    const capturedPrompts: string[] = [];
    let shouldFail = false;

    const mockLlm: LLMProvider = {
      id: 'ep-dyn-scenario',
      chat: vi.fn(async () => ''),
      generateStructured: vi.fn(async (messages) => {
        capturedPrompts.push(messages[1]?.content ?? '');
        if (shouldFail) {
          throw new Error('动态情景请求超时');
        }
        const turn: DynamicScenarioTurn = {
          speaker: '咖啡店新朋友（笑着搅了搅手冲）',
          prompt: '“哈哈你刚才那句自嘲挺有意思的，其实我也经常忘词。对了，你平时周末都怎么给自己充电呀？”',
          options: [
            {
              id: 'ai-dyn-opt-1',
              label: '“看你点浅烘这么干脆，猜你周末也是偏爱安静晒太阳的慢节奏派？我平时爱逛小书店。”',
              quality: 'optimal',
              otherPartyFeeling: '觉得你观察细腻又自然，完全没有被查户口的压力。',
              psychologyPrinciple: '结合《观察-猜想-邀请纠正》与用户自建卡，给出善意猜想并自然分享自我。',
              betterExample: '“看你选窗边这么熟练，猜你周末也爱挑安静角落发呆？我通常去书店转转。”',
              xpReward: 10,
              nextNodeId: null,
            },
            {
              id: 'ai-dyn-opt-2',
              label: '“我平时周末一般看看书喝喝咖啡，你呢？”',
              quality: 'good',
              otherPartyFeeling: '礼貌自然，但话题延伸点略显平淡。',
              psychologyPrinciple: '适度自我暴露是好起点，加上一个具体生活细节会更有画面感。',
              betterExample: '“我周末常去一家放爵士乐的小书店发呆，你平时偏爱安静还是热闹局？”',
              xpReward: 6,
              nextNodeId: null,
            },
            {
              id: 'ai-dyn-opt-3',
              label: '“你平时住哪儿？做哪一行？周末加班多不多？”',
              quality: 'risky',
              otherPartyFeeling: '感觉像在做背景调查，瞬间变得拘谨防备。',
              psychologyPrinciple: '连续封闭式追问制造审问压力，破坏初识松弛感。',
              betterExample: '“听你聊咖啡挺顺口的，平时工作节奏是不是偏快，周末特别需要这种慢下来的角落？”',
              xpReward: 2,
              nextNodeId: null,
            },
          ],
          source: 'ai',
          citedKnowledgeIds: ['kb-3', 'kb-nonexistent-hallucination'],
        };
        return turn as never;
      }),
      testConnection: vi.fn(async () => ({
        ok: true,
        latencyMs: 10,
        message: 'OK',
      })),
    };

    const { repository, services } = await createTestHarness({
      llmProvider: mockLlm,
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-dyn-test',
      });

      const userCard = await services.knowledge.importKnowledgeNote({
        title: '轻盈自嘲与咖啡破冰',
        dimension: 'charm',
        rawText: '口诀：忘词时笑着轻轻带过，再顺着现场咖啡风味抛回轻松话题。',
        preferOffline: true,
      });

      // 1. 在线动态情景推进
      const onlineRes = await services.coach.generateDynamicScenarioTurn({
        scenarioId: 'sc-sunshine-1',
        historyTurns: [
          { turnId: 'h1', role: 'assistant', content: '你说的那个小城叫什么来着？' },
          {
            turnId: 'h2',
            role: 'user',
            content: '哈哈脑子突然断网一秒，不过那家咖啡馆的焦糖风味我记得超清楚！',
          },
        ],
        dimension: 'charm',
      });

      expect(onlineRes.usedOfflineFallback).toBe(false);
      expect(() => DynamicScenarioTurnSchema.parse(onlineRes.turn)).not.toThrow();
      expect(onlineRes.turn.source).toBe('ai');
      expect(onlineRes.turn.options.map((o) => o.quality).sort()).toEqual([
        'good',
        'optimal',
        'risky',
      ]);
      // 自动过滤模型捏造的知识 ID
      expect(onlineRes.turn.citedKnowledgeIds).toEqual(['kb-3']);
      expect(capturedPrompts[0]).toContain(userCard.item.id);

      // 2. 在线失败时平滑降级到离线动态情景推进
      shouldFail = true;
      const fallbackRes = await services.coach.generateDynamicScenarioTurn({
        scenarioId: 'sc-sunshine-1',
        historyTurns: [
          {
            turnId: 'h3',
            role: 'user',
            content: '我打算用轻盈自嘲与咖啡破冰化解刚才的卡壳。',
          },
        ],
        dimension: 'charm',
      });

      expect(fallbackRes.usedOfflineFallback).toBe(true);
      expect(fallbackRes.fallbackReason).toContain('超时');
      expect(() =>
        DynamicScenarioTurnSchema.parse(fallbackRes.turn)
      ).not.toThrow();
      expect(fallbackRes.turn.source).toBe('offline_rule');
      expect(fallbackRes.turn.options.map((o) => o.quality).sort()).toEqual([
        'good',
        'optimal',
        'risky',
      ]);
      expect(fallbackRes.turn.citedKnowledgeIds).toContain(userCard.item.id);

      // 3. 验证 structuredParser.parseDynamicScenarioTurn（支持围栏 JSON、缺省 source 补齐与幻觉 ID 过滤）
      const parsed = parseDynamicScenarioTurn(
        '```json\n' +
          JSON.stringify({
            speaker: '项目主管',
            prompt: '那如果下周三前没跑通，你准备怎么兜底？',
            options: fallbackRes.turn.options,
            citedKnowledgeIds: [userCard.item.id, 'ghost-id'],
          }) +
          '\n```',
        {
          validKnowledgeIds: new Set([userCard.item.id]),
        }
      );
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.data.source).toBe('ai');
        expect(parsed.data.citedKnowledgeIds).toEqual([userCard.item.id]);
      }
    } finally {
      await repository.close?.();
    }
  });

  it('独立文字/语音端点配置与 getChannelDiagnostics 准确区分 DeepSeek 纯文字、协议不兼容、设备离线与 Gemini Live/TurnAudio', async () => {
    const { repository, endpointConfigStore, services } =
      await createTestHarness();
    try {
      // 1. 仅配置 DeepSeek 纯文字端点时：文字就绪，实时语音绝不能显示“实时语音就绪”
      const deepseek = await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-deepseek-text-only',
      });

      const diagDeepseekOnly = await services.settings.getChannelDiagnostics();
      expect(diagDeepseekOnly.text.status).toBe('ready');
      expect(diagDeepseekOnly.text.ready).toBe(true);
      expect(diagDeepseekOnly.text.label).toContain('DeepSeek');

      expect(diagDeepseekOnly.voice.status).toBe('unconfigured');
      expect(diagDeepseekOnly.voice.realtimeReady).toBe(false);
      expect(diagDeepseekOnly.voice.label).toBe('未配置语音端点');
      expect(diagDeepseekOnly.voice.label).not.toContain('实时语音就绪');
      expect(diagDeepseekOnly.voice.detail).toContain('DeepSeek');

      // 2. 尝试将 DeepSeek 设为 gemini_live 语音端点必须给出明确兼容报错并阻止错误绑定
      await expect(
        services.settings.saveVoiceEndpointConfig({
          providerId: 'deepseek',
          name: 'DeepSeek',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          requiresApiKey: true,
          targetChannel: 'gemini_live',
          apiKey: 'sk-deepseek-text-only',
        })
      ).rejects.toThrow(/协议不兼容/);

      await expect(
        services.settings.saveVoiceEndpointConfig({
          id: deepseek.config.id,
          targetChannel: 'gemini_live',
        })
      ).rejects.toThrow(/协议不兼容/);

      // 若底层存储残留将纯文字端点误绑为 voiceEndpointId，诊断必须诚实返回 protocol_incompatible
      await endpointConfigStore.setActiveVoiceEndpoint(deepseek.config.id);
      const diagIncompatible = await services.settings.getChannelDiagnostics();
      expect(diagIncompatible.voice.status).toBe('protocol_incompatible');
      expect(diagIncompatible.voice.realtimeReady).toBe(false);
      expect(diagIncompatible.voice.label).toContain('协议不兼容');
      expect(diagIncompatible.voice.label).toContain('DeepSeek');

      // 3. 独立保存 Google Gemini Live 语音端点：不覆盖现有 DeepSeek 文字端点
      const geminiVoice = await services.settings.saveVoiceEndpointConfig({
        providerId: 'gemini-live',
        name: 'Google Gemini Live',
        baseUrl: 'https://generativelanguage.googleapis.com',
        wsBaseUrl:
          'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
        model: 'gemini-live-2.5-flash',
        requiresApiKey: true,
        apiKey: 'AIza-test-gemini-voice-key',
      });

      const voiceState = await services.settings.getVoiceEndpointState();
      expect(voiceState.voiceEndpoint?.id).toBe(geminiVoice.config.id);
      expect(voiceState.hasVoiceApiKey).toBe(true);
      expect(voiceState.voicePreferences.voiceEndpointId).toBe(
        geminiVoice.config.id
      );
      expect(voiceState.voicePreferences.allowUserNoteInVoiceTools).toBe(false);

      const settingsState = await services.settings.loadSettingsState();
      // 文字激活端点依然是 DeepSeek，未被语音端点覆盖
      expect(settingsState.activeEndpoint?.id).toBe(deepseek.config.id);
      expect(settingsState.voiceEndpoint?.id).toBe(geminiVoice.config.id);

      const diagGeminiLive = await services.settings.getChannelDiagnostics();
      expect(diagGeminiLive.voice.status).toBe('gemini_live_ready');
      expect(diagGeminiLive.voice.realtimeReady).toBe(true);
      expect(diagGeminiLive.voice.effectiveTransport).toBe('gemini_live');
      expect(diagGeminiLive.voice.label).toContain('Gemini Live 待连接');

      // 4. 切换 TurnAudio 通道并持久化 allowUserNoteInVoiceTools
      const savedTurnPrefs = await services.settings.saveVoicePreferences({
        channel: 'turn_audio',
        voiceEndpointId: geminiVoice.config.id,
        allowUserNoteInVoiceTools: true,
      });
      expect(savedTurnPrefs.channel).toBe('turn_audio');
      expect(savedTurnPrefs.voiceEndpointId).toBe(geminiVoice.config.id);
      expect(savedTurnPrefs.allowUserNoteInVoiceTools).toBe(true);

      const diagTurnAudio = await services.settings.getChannelDiagnostics();
      expect(diagTurnAudio.voice.status).toBe('turn_audio_ready');
      expect(diagTurnAudio.voice.realtimeReady).toBe(true);
      expect(diagTurnAudio.voice.effectiveTransport).toBe('turn_audio');
      expect(diagTurnAudio.voice.label).toContain('TurnAudio 待连接');

      // 5. 选择设备离线语音时，即使已绑定 Gemini Live 也必须明确返回设备离线状态且 realtimeReady=false
      await services.settings.saveVoicePreferences({
        channel: 'device_speech',
      });
      const diagDeviceOffline = await services.settings.getChannelDiagnostics();
      expect(diagDeviceOffline.voice.status).toBe('device_offline');
      expect(diagDeviceOffline.voice.realtimeReady).toBe(false);
      expect(diagDeviceOffline.voice.offlineAvailable).toBe(true);
      expect(diagDeviceOffline.voice.effectiveTransport).toBe('device_speech');
      expect(diagDeviceOffline.voice.label).toBe('设备离线语音');
      expect(diagDeviceOffline.voice.label).not.toContain('实时');
    } finally {
      await repository.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 7. v2.2 零发言防刷、会话端点锁定防泄漏、localOnly 全路径屏蔽与离线情景选项打乱回归测试
// ---------------------------------------------------------------------------

describe('v2.2 coach security, anti-cheat, localOnly RAG & offline scenario shuffle', () => {
  it('文字陪练开场 0 发言直接调用 finishRoleplaySession：不评分、0 XP、noUserUtterance=true 且不写 reward_events', async () => {
    const generateStructuredSpy = vi.fn(async () => {
      throw new Error('0 发言时严禁触发在线复盘请求');
    });
    const mockLlm: LLMProvider = {
      id: 'ep-zero-utterance',
      chat: vi.fn(async () => 'unused'),
      generateStructured: generateStructuredSpy,
      testConnection: vi.fn(async () => ({
        ok: true,
        latencyMs: 10,
        message: 'OK',
      })),
    };

    const { repository, services } = await createTestHarness({
      llmProvider: mockLlm,
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-zero-test',
      });

      // 1. 在线会话 0 发言直接结束
      const onlineStarted = await services.coach.startRoleplaySession({
        presetId: 'preset-comfort',
      });
      const onlineFinished = await services.coach.finishRoleplaySession({
        sessionId: onlineStarted.session.id,
      });

      expect(onlineFinished.review).toBeNull();
      expect(onlineFinished.xpEarned).toBe(0);
      expect(onlineFinished.reward).toBeNull();
      expect(onlineFinished.noUserUtterance).toBe(true);
      expect(onlineFinished.session.status).toBe('pending_review');
      expect(onlineFinished.session.review).toBeNull();
      expect(generateStructuredSpy).not.toHaveBeenCalled();

      // 2. 离线会话 0 发言直接结束
      const offlineStarted = await services.coach.startRoleplaySession({
        presetId: 'preset-icebreak',
        preferOffline: true,
      });
      const offlineFinished = await services.coach.finishRoleplaySession({
        sessionId: offlineStarted.session.id,
        preferOffline: true,
      });

      expect(offlineFinished.review).toBeNull();
      expect(offlineFinished.xpEarned).toBe(0);
      expect(offlineFinished.reward).toBeNull();
      expect(offlineFinished.noUserUtterance).toBe(true);
      expect(offlineFinished.session.status).toBe('pending_review');

      // 3. 核验 reward_events 与 xp_ledger 均无新增记录，不刷连胜
      const rewardEvents = await repository.growthRepo.listRewardEvents();
      const xpLedger = await repository.growthRepo.listXpLedger();
      expect(rewardEvents).toHaveLength(0);
      expect(xpLedger).toHaveLength(0);

      const todayState = await services.checkin.loadTodayState('2026-12-15');
      expect(todayState.streak.currentStreak).toBe(0);
    } finally {
      await repository.close?.();
    }
  });

  it('服务 A 开启陪练后中途切全局端点到服务 B：服务 B fetch 0 次被调用，原端点失效时回落本地不泄漏历史', async () => {
    const fetchedUrls: string[] = [];
    let allowServiceBFetch = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      fetchedUrls.push(url);

      if (url.includes('service-b.example.com') && !allowServiceBFetch) {
        throw new Error('严禁向中途切换的服务 B 发送服务 A 的对话历史');
      }

      const isReviewCall =
        !url.includes('service-b.example.com') &&
        fetchedUrls.filter((u) => u.includes('service-a.example.com')).length >=
          3;
      const content = isReviewCall
        ? JSON.stringify({
            scores: { empathy: 4, relaxation: 4, clarity: 4, boundary: 4 },
            highlights: ['语气真诚放松，尊重对方节奏'],
            rewrites: [],
            recommendedKnowledgeId: 'kb-1',
            recommendedReason: '巩固非暴力沟通表达',
          })
        : url.includes('service-b.example.com')
          ? '这是用户显式确认切换后，服务 B 返回的新一轮回复。'
          : '哈哈收到，谢谢你的体贴，聊聊最近的新鲜事吧。';

      return new Response(
        JSON.stringify({
          choices: [{ message: { content } }],
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    });

    vi.stubGlobal('fetch', fetchMock);
    const { repository, endpointConfigStore, secretStore, services } =
      await createTestHarness();
    try {
      const epA = await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: '服务 A',
        baseUrl: 'https://service-a.example.com/v1',
        model: 'model-a',
        requiresApiKey: true,
        apiKey: 'sk-service-a-key',
      });
      const epB = await services.settings.saveEndpointAndKey({
        providerId: 'openai-compatible',
        name: '服务 B',
        baseUrl: 'https://service-b.example.com/v1',
        model: 'model-b',
        requiresApiKey: true,
        apiKey: 'sk-service-b-key',
      });

      // 确保先以服务 A 启动文字陪练会话
      await endpointConfigStore.setActiveEndpoint(epA.config.id);
      const started = await services.coach.startRoleplaySession({
        presetId: 'preset-icebreak',
      });
      expect(started.session.isOffline).toBe(false);
      expect(started.session.endpointId).toBe(epA.config.id);

      const turn1 = await services.coach.sendRoleplayMessage({
        sessionId: started.session.id,
        content: '那天聚会音乐挺舒服的，你平时周末怎么放松？',
      });
      expect(turn1.source).toBe('ai');
      expect(turn1.endpointLockedNotice).toBeUndefined();

      // 中途切换全局激活端点到服务 B
      await endpointConfigStore.setActiveEndpoint(epB.config.id);

      // 1. 服务 A 及其密钥仍在：继续沿用服务 A，附带 endpointLockedNotice，绝不发给服务 B
      const turn2 = await services.coach.sendRoleplayMessage({
        sessionId: started.session.id,
        content: '那改天不忙的时候可以一起去试试那家书店咖啡馆。',
      });
      expect(turn2.source).toBe('ai');
      expect(turn2.usedOfflineFallback).toBe(false);
      expect(turn2.endpointLockedNotice).toContain('服务 A');
      expect(turn2.endpointLockedNotice).toContain('服务 B');

      const finishedLocked = await services.coach.finishRoleplaySession({
        sessionId: started.session.id,
      });
      expect(finishedLocked.usedOfflineFallback).toBe(false);
      expect(finishedLocked.review).not.toBeNull();
      expect(finishedLocked.review!.source).toBe('ai');
      expect(finishedLocked.endpointLockedNotice).toContain('服务 A');

      expect(
        fetchedUrls.filter((u) => u.includes('service-b.example.com'))
      ).toHaveLength(0);
      expect(
        fetchedUrls.filter((u) => u.includes('service-a.example.com')).length
      ).toBe(3);

      // 2. 再开启一个绑定服务 A 的会话，随后移除服务 A 密钥且全局端点仍指向服务 B：必须安全回落离线，服务 B 仍为 0 次调用
      await endpointConfigStore.setActiveEndpoint(epA.config.id);
      const started2 = await services.coach.startRoleplaySession({
        presetId: 'preset-comfort',
      });
      await endpointConfigStore.setActiveEndpoint(epB.config.id);
      await secretStore.deleteApiKey(epA.config.id);

      const turnFallback = await services.coach.sendRoleplayMessage({
        sessionId: started2.session.id,
        content: '听起来你这周确实挺消耗的，先别急着硬撑。',
      });
      expect(turnFallback.usedOfflineFallback).toBe(true);
      expect(turnFallback.source).toBe('offline_rule');
      expect(turnFallback.fallbackReason).toContain(
        '原会话锁定端点已不可用，已切换本地离线以防对话历史跨服务外发'
      );

      const finishFallback = await services.coach.finishRoleplaySession({
        sessionId: started2.session.id,
      });
      expect(finishFallback.usedOfflineFallback).toBe(true);
      expect(finishFallback.review).not.toBeNull();
      expect(finishFallback.review!.source).toBe('offline_rule');
      expect(finishFallback.fallbackReason).toContain(
        '原会话锁定端点已不可用，已切换本地离线以防对话历史跨服务外发'
      );

      expect(
        fetchedUrls.filter((u) => u.includes('service-b.example.com'))
      ).toHaveLength(0);

      // 3. 仅当用户显式传入 allowEndpointSwitchTo 时，才允许切换到服务 B 并更新锁定端点
      allowServiceBFetch = true;
      const explicitSwitchTurn = await services.coach.sendRoleplayMessage({
        sessionId: started2.session.id,
        content: '我明确同意将这场练习切到服务 B 继续。',
        allowEndpointSwitchTo: epB.config.id,
      });
      expect(explicitSwitchTurn.source).toBe('ai');
      expect(
        fetchedUrls.filter((u) => u.includes('service-b.example.com'))
      ).toHaveLength(1);
      const switchedSession = await repository.coachRepo.getSession(
        started2.session.id
      );
      expect(switchedSession?.endpointId).toBe(epB.config.id);
    } finally {
      vi.unstubAllGlobals();
      await repository.close?.();
    }
  });

  it('标记 localOnly: true 的卡片在在线对练/复盘/军师/动态情景中全部被屏蔽，离线模式仍可正常检索本机卡片', async () => {
    const outboundPrompts: string[] = [];
    let localOnlyCardId = '';
    let publicCardId = '';

    const mockLlm: LLMProvider = {
      id: 'ep-localonly-check',
      chat: vi.fn(async (messages: LLMMessage[]) => {
        outboundPrompts.push(messages.map((m) => m.content).join('\n'));
        return '听起来你表达得很自然，咱们按舒服的节奏慢慢聊。';
      }),
      generateStructured: vi.fn(async (messages: LLMMessage[]) => {
        const joined = messages.map((m) => m.content).join('\n');
        outboundPrompts.push(joined);

        if (joined.includes('复盘报告')) {
          return {
            scores: { empathy: 4, relaxation: 4, clarity: 4, boundary: 4 },
            highlights: ['表达松弛有边界'],
            rewrites: [],
            // 即使模型尝试捏造返回 localOnly 卡片 ID，也必须被出站后校验过滤掉
            recommendedKnowledgeId: localOnlyCardId,
            recommendedReason: '尝试引用私密卡',
          } as never;
        }
        if (joined.includes('军师拆解结果')) {
          return {
            citedKnowledgeIds: [localOnlyCardId, publicCardId],
            facts: ['对方近期沟通节奏偏慢'],
            inferences: ['对方可能需要松弛空间'],
            replies: {
              steady: '理解的，慢慢来就好。',
              playful: '收到，先给你充会儿电。',
              boundary: '不急，按你方便的时间来。',
            },
            psychologyNote: '结合公开知识卡做温和回应。',
            nextSignals: '观察后续互动意愿。',
          } as never;
        }
        return {
          speaker: '对话伙伴',
          prompt: '那你觉得接下来怎么安排更舒服？',
          options: [
            {
              id: 'opt-1',
              label: '我们可以挑个各自都轻松的时间慢慢来。',
              quality: 'optimal',
              otherPartyFeeling: '很放松',
              psychologyPrinciple: '松弛留白',
              betterExample: '按你舒服的节奏来就好。',
              xpReward: 10,
              nextNodeId: null,
            },
            {
              id: 'opt-2',
              label: '都可以，看你安排。',
              quality: 'good',
              otherPartyFeeling: '随和',
              psychologyPrinciple: '礼貌但信息少',
              betterExample: '周六或下周初我都方便。',
              xpReward: 6,
              nextNodeId: null,
            },
            {
              id: 'opt-3',
              label: '你赶紧决定吧别拖了。',
              quality: 'risky',
              otherPartyFeeling: '有压迫感',
              psychologyPrinciple: '催促触发防御',
              betterExample: '不急，我们先把选项摊开看看。',
              xpReward: 2,
              nextNodeId: null,
            },
          ],
          source: 'ai',
          citedKnowledgeIds: [localOnlyCardId, publicCardId],
        } as never;
      }),
      testConnection: vi.fn(async () => ({
        ok: true,
        latencyMs: 10,
        message: 'OK',
      })),
    };

    const { repository, services } = await createTestHarness({
      llmProvider: mockLlm,
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-localonly-test',
      });

      const SECRET_TITLE = '私密本机独家锦囊_LOCAL_ONLY_999';
      const SECRET_MANTRA = '绝不可外发本机口诀_SECRET_888';
      const SECRET_SUMMARY = '机密本机卡片摘要_CONFIDENTIAL_777';
      const QUERY_TOKEN = '星云破冰暗号';

      const nowIso = '2026-12-15T10:00:00.000Z';
      localOnlyCardId = 'kb-user-local-only-secret';
      await repository.knowledgeRepo.upsertItem(
        KnowledgeItemSchema.parse({
          id: localOnlyCardId,
          title: `${SECRET_TITLE} ${QUERY_TOKEN}`,
          dimension: 'charm',
          source: 'user',
          sourceLabel: '个人隐私笔记',
          summary: `${SECRET_SUMMARY} ${QUERY_TOKEN} ${QUERY_TOKEN}`,
          coreMechanism: `机密机制_${QUERY_TOKEN}`,
          commonPitfall: '避免生硬追问',
          mantra: `${SECRET_MANTRA} ${QUERY_TOKEN}`,
          exampleDialogue: `示例：${QUERY_TOKEN}`,
          userNote: '个人绝密批注_NEVER_SEND',
          mastery: 'new',
          nextReviewAt: null,
          reviewCount: 0,
          bookmarked: false,
          localOnly: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
      );

      publicCardId = 'kb-user-public-shareable';
      await repository.knowledgeRepo.upsertItem(
        KnowledgeItemSchema.parse({
          id: publicCardId,
          title: `公开可外发沟通卡 ${QUERY_TOKEN}`,
          dimension: 'charm',
          source: 'user',
          sourceLabel: '公开学习笔记',
          summary: `允许外发的沟通摘要 ${QUERY_TOKEN}`,
          coreMechanism: '轻盈互动原则',
          commonPitfall: '避免过度紧张',
          mantra: `公开口诀：轻巧接话 ${QUERY_TOKEN}`,
          exampleDialogue: '示例：今天聊得挺轻松的。',
          userNote: '',
          mastery: 'new',
          nextReviewAt: null,
          reviewCount: 0,
          bookmarked: false,
          localOnly: false,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
      );

      // 1. 在线角色扮演 + 2. 在线复盘
      const rp = await services.coach.startRoleplaySession({
        presetId: 'preset-icebreak',
      });
      const rpTurn = await services.coach.sendRoleplayMessage({
        sessionId: rp.session.id,
        content: `我想试试${QUERY_TOKEN}的自然破冰方法。`,
      });
      expect(rpTurn.source).toBe('ai');
      expect(rpTurn.citedKnowledgeIds).not.toContain(localOnlyCardId);

      const rpFinished = await services.coach.finishRoleplaySession({
        sessionId: rp.session.id,
      });
      expect(rpFinished.review).not.toBeNull();
      expect(rpFinished.review!.source).toBe('ai');
      expect(rpFinished.review!.recommendedKnowledgeId).not.toBe(
        localOnlyCardId
      );

      // 3. 在线军师
      const advisor = await services.coach.requestAdvisorReply({
        question: `遇到冷场时怎么结合${QUERY_TOKEN}温和破冰？`,
      });
      expect(advisor.usedOfflineFallback).toBe(false);
      expect(advisor.retrievedSnippets.map((s) => s.id)).not.toContain(
        localOnlyCardId
      );
      expect(advisor.result.citedKnowledgeIds).not.toContain(localOnlyCardId);

      // 4. 在线动态情景
      const dynOnline = await services.coach.generateDynamicScenarioTurn({
        scenarioId: 'sc-charm-1',
        dimension: 'charm',
        historyTurns: [
          {
            turnId: 'h-local',
            role: 'user',
            content: `准备使用${QUERY_TOKEN}自然开场。`,
          },
        ],
      });
      expect(dynOnline.usedOfflineFallback).toBe(false);
      expect(dynOnline.retrievedSnippets.map((s) => s.id)).not.toContain(
        localOnlyCardId
      );
      expect(dynOnline.turn.citedKnowledgeIds).not.toContain(localOnlyCardId);

      // 核验全部 4 条在线出站 Prompt 均严密屏蔽 localOnly 卡片内容（含标题/口诀/摘要/ID/批注）
      expect(outboundPrompts).toHaveLength(4);
      for (const prompt of outboundPrompts) {
        expect(prompt).not.toContain(localOnlyCardId);
        expect(prompt).not.toContain(SECRET_TITLE);
        expect(prompt).not.toContain(SECRET_MANTRA);
        expect(prompt).not.toContain(SECRET_SUMMARY);
        expect(prompt).not.toContain('个人绝密批注_NEVER_SEND');
      }

      // 5. 离线本地规则模式可正常检索本机 localOnly 卡片
      const offlineAdvisor = await services.coach.requestAdvisorReply({
        question: `请结合${QUERY_TOKEN}给我本机离线建议`,
        preferOffline: true,
      });
      expect(offlineAdvisor.usedOfflineFallback).toBe(true);
      expect(offlineAdvisor.retrievedSnippets.map((s) => s.id)).toContain(
        localOnlyCardId
      );
    } finally {
      await repository.close?.();
    }
  });

  it('12 个离线动态情景首轮及后续回合选项确定性打乱，optimal 不再固定在索引 0 且评分严格绑定 id/quality', async () => {
    const { repository, services } = await createTestHarness();
    try {
      expect(SCENARIOS).toHaveLength(12);

      const firstRoundOptimalIndices: number[] = [];
      for (const pack of SCENARIOS) {
        const res = await services.coach.generateDynamicScenarioTurn({
          scenarioId: pack.id,
          dimension: pack.dimension,
          historyTurns: [],
          nextRoundIndex: 1,
          preferOffline: true,
        });

        expect(() => DynamicScenarioTurnSchema.parse(res.turn)).not.toThrow();
        expect(res.turn.source).toBe('offline_rule');
        expect(res.turn.options).toHaveLength(3);

        const optimalIdx = res.turn.options.findIndex(
          (opt) => opt.quality === 'optimal'
        );
        expect(optimalIdx).toBeGreaterThanOrEqual(0);
        firstRoundOptimalIndices.push(optimalIdx);

        // 核验计分与批注严格绑定 quality / id 而非数组下标
        const optimalOpt = res.turn.options.find((o) => o.quality === 'optimal')!;
        const goodOpt = res.turn.options.find((o) => o.quality === 'good')!;
        const riskyOpt = res.turn.options.find((o) => o.quality === 'risky')!;
        expect(optimalOpt.id).toBe('offline-dyn-r1-optimal');
        expect(optimalOpt.xpReward).toBe(10);
        expect(goodOpt.id).toBe('offline-dyn-r1-good');
        expect(goodOpt.xpReward).toBe(6);
        expect(riskyOpt.id).toBe('offline-dyn-r1-risky');
        expect(riskyOpt.xpReward).toBe(2);

        // 同一输入确定性一致
        const repeated = await services.coach.generateDynamicScenarioTurn({
          scenarioId: pack.id,
          dimension: pack.dimension,
          historyTurns: [],
          nextRoundIndex: 1,
          preferOffline: true,
        });
        expect(repeated.turn.options.map((o) => o.id)).toEqual(
          res.turn.options.map((o) => o.id)
        );
      }

      // 12 个情景首轮 optimal 分布必须覆盖 0、1、2 三个位置，绝不全固定在索引 0
      const uniqueFirstRoundIndices = new Set(firstRoundOptimalIndices);
      expect(uniqueFirstRoundIndices.size).toBe(3);
      expect(uniqueFirstRoundIndices.has(0)).toBe(true);
      expect(uniqueFirstRoundIndices.has(1)).toBe(true);
      expect(uniqueFirstRoundIndices.has(2)).toBe(true);

      // 同一情景多轮推进时 optimal 位置随 (nextRoundIndex, history.length) 动态分布
      const multiRoundIndices = new Set<number>();
      for (let round = 1; round <= 6; round += 1) {
        const historyTurns = Array.from({ length: (round - 1) * 2 }, (_, idx) => ({
          turnId: `t-${round}-${idx}`,
          role: (idx % 2 === 0 ? 'assistant' : 'user') as 'assistant' | 'user',
          content: `第 ${idx + 1} 句对话内容`,
        }));
        const res = await services.coach.generateDynamicScenarioTurn({
          scenarioId: SCENARIOS[0]!.id,
          dimension: SCENARIOS[0]!.dimension,
          historyTurns,
          nextRoundIndex: round,
          preferOffline: true,
        });
        multiRoundIndices.add(
          res.turn.options.findIndex((opt) => opt.quality === 'optimal')
        );
      }
      expect(multiRoundIndices.size).toBeGreaterThanOrEqual(2);
    } finally {
      await repository.close?.();
    }
  });
});

// ---------------------------------------------------------------------------
// 8. v2.4 在线超时回落防 localOnly 历史外泄、有效发言门槛与 504 字长发言复盘保护
// ---------------------------------------------------------------------------

describe('v2.4 coach privacy guard, meaningful utterance threshold & long review protection', () => {
  it('在线文字陪练第 1 轮 HTTP 408 超时回落离线时不写入 localOnly 卡；第 2 轮发 hello 及复盘出站请求体 0 出现该口诀', async () => {
    const SECRET_MANTRA = '绝密本机测试口诀_HTTP408_ZERO_LEAK_2026';
    const SECRET_TITLE = '私密超时测试卡片_LOCAL_ONLY_408';
    const QUERY_KEYWORD = '极光破冰触发词';
    const outboundBodies: string[] = [];
    let fetchCallCount = 0;

    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        fetchCallCount += 1;
        const bodyStr = typeof init?.body === 'string' ? init.body : '';
        outboundBodies.push(bodyStr);

        // 第 1 轮在线对练模拟 HTTP 408 请求超时
        if (fetchCallCount === 1) {
          return new Response('Request Timeout', { status: 408 });
        }

        // 第 2 轮在线对练（仅发 hello）成功返回
        if (fetchCallCount === 2) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: '哈哈你好呀，今天状态看着挺轻松的，最近忙什么呢？',
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        // 第 3 次请求：在线复盘（以及后续显式切换在线测试）
        const isReview = bodyStr.includes('复盘报告');
        const content = isReview
          ? JSON.stringify({
              scores: { empathy: 4, relaxation: 4, clarity: 4, boundary: 4 },
              highlights: ['自然开启对话，节奏松弛无压力'],
              rewrites: [],
              recommendedKnowledgeId: 'kb-3',
              recommendedReason: '巩固轻盈破冰思路',
            })
          : '收到啦，那我们按轻松自然的节奏继续聊。';

        return new Response(
          JSON.stringify({ choices: [{ message: { content } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    );

    vi.stubGlobal('fetch', fetchMock);
    const { repository, services } = await createTestHarness();
    try {
      const ep = await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek 测试端点',
        baseUrl: 'https://mock-timeout-guard.example.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-v24-privacy-test',
      });

      const localOnlyCardId = 'kb-user-local-only-408';
      const nowIso = '2026-12-15T10:00:00.000Z';
      await repository.knowledgeRepo.upsertItem(
        KnowledgeItemSchema.parse({
          id: localOnlyCardId,
          title: `${SECRET_TITLE} ${QUERY_KEYWORD}`,
          dimension: 'charm',
          source: 'user',
          sourceLabel: '本机私密笔记',
          summary: `仅本机可见摘要 ${QUERY_KEYWORD} ${QUERY_KEYWORD}`,
          coreMechanism: `仅本机机制 ${QUERY_KEYWORD}`,
          commonPitfall: '避免生硬追问',
          mantra: `${SECRET_MANTRA} ${QUERY_KEYWORD}`,
          exampleDialogue: `示例：${QUERY_KEYWORD}`,
          userNote: '绝密本机批注',
          mastery: 'new',
          nextReviewAt: null,
          reviewCount: 0,
          bookmarked: false,
          localOnly: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        })
      );

      // 1. 开启在线文字陪练会话
      const started = await services.coach.startRoleplaySession({
        presetId: 'preset-icebreak',
      });
      expect(started.session.isOffline).toBe(false);

      // 第 1 轮：用户输入命中 localOnly 卡关键词，但在线请求 HTTP 408 回落本地离线教练
      const turn1 = await services.coach.sendRoleplayMessage({
        sessionId: started.session.id,
        content: `我想练习${QUERY_KEYWORD}的自然开场方式。`,
      });
      expect(turn1.usedOfflineFallback).toBe(true);
      expect(turn1.source).toBe('offline_rule');
      expect(turn1.citedKnowledgeIds).not.toContain(localOnlyCardId);
      expect(turn1.assistantMessage.content).not.toContain(SECRET_MANTRA);
      expect(turn1.assistantMessage.content).not.toContain(SECRET_TITLE);
      const turn1Meta = turn1.assistantMessage.structured as {
        containsLocalOnly?: boolean;
        citedKnowledgeIds?: string[];
      };
      expect(turn1Meta.containsLocalOnly).toBe(false);
      expect(turn1Meta.citedKnowledgeIds).not.toContain(localOnlyCardId);

      // 第 2 轮：用户仅发送 "hello"，在线请求恢复
      const turn2 = await services.coach.sendRoleplayMessage({
        sessionId: started.session.id,
        content: 'hello',
      });
      expect(turn2.usedOfflineFallback).toBe(false);
      expect(turn2.source).toBe('ai');
      const turn2Meta = turn2.assistantMessage.structured as {
        containsLocalOnly?: boolean;
      };
      expect(turn2Meta.containsLocalOnly).toBe(false);

      // 结束复盘（在线复盘）
      const finished = await services.coach.finishRoleplaySession({
        sessionId: started.session.id,
      });
      expect(finished.usedOfflineFallback).toBe(false);
      expect(finished.review).not.toBeNull();
      expect(finished.review!.source).toBe('ai');

      // 断言全部 3 次在线请求体（第 1 轮、第 2 轮、复盘）均 0 出现测试口诀/标题/ID
      expect(outboundBodies).toHaveLength(3);
      for (const body of outboundBodies) {
        expect(body).not.toContain(SECRET_MANTRA);
        expect(body).not.toContain(SECRET_TITLE);
        expect(body).not.toContain(localOnlyCardId);
      }

      // 2. 纯离线会话检索到 localOnly 卡时必须标记 containsLocalOnly: true；
      // 若后续尝试切换到在线端点续聊或复盘，历史清洗与强制离线复盘兜底必须保证 0 外泄
      const offlineSession = await services.coach.startRoleplaySession({
        presetId: 'preset-icebreak',
        preferOffline: true,
      });
      const offlineTurn = await services.coach.sendRoleplayMessage({
        sessionId: offlineSession.session.id,
        content: `本机离线复习${QUERY_KEYWORD}`,
      });
      expect(offlineTurn.citedKnowledgeIds).toContain(localOnlyCardId);
      const offlineTurnMeta = offlineTurn.assistantMessage.structured as {
        containsLocalOnly?: boolean;
      };
      expect(offlineTurnMeta.containsLocalOnly).toBe(true);

      // 纯离线含 localOnly 会话调用 finishRoleplaySession（即使尝试切在线）必须强制离线复盘，0 次外发
      const bodiesBeforeOfflineFinish = outboundBodies.length;
      const offlineReview = await services.coach.finishRoleplaySession({
        sessionId: offlineSession.session.id,
        allowEndpointSwitchTo: ep.config.id,
      });
      expect(offlineReview.usedOfflineFallback).toBe(true);
      expect(offlineReview.review?.source).toBe('offline_rule');
      expect(outboundBodies).toHaveLength(bodiesBeforeOfflineFinish);

      // 若在纯离线含 localOnly 会话后显式切在线发消息，被标记的消息必须被剔除，0 出现私密口诀
      await services.coach.sendRoleplayMessage({
        sessionId: offlineSession.session.id,
        content: 'hello again',
        allowEndpointSwitchTo: ep.config.id,
      });
      const switchedBody = outboundBodies[outboundBodies.length - 1] ?? '';
      expect(switchedBody).not.toContain(SECRET_MANTRA);
      expect(switchedBody).not.toContain(SECRET_TITLE);
      expect(switchedBody).not.toContain(localOnlyCardId);

      // 3. 动态情景若传入含 localOnly 口诀的历史轮次，在线请求前也必须清洗剔除
      const dynBodiesBefore = outboundBodies.length;
      await services.coach.generateDynamicScenarioTurn({
        scenarioId: 'sc-charm-1',
        dimension: 'charm',
        historyTurns: [
          {
            turnId: 'tainted-1',
            role: 'assistant',
            content: `参考《${SECRET_TITLE} ${QUERY_KEYWORD}》：${SECRET_MANTRA}`,
          },
          {
            turnId: 'clean-2',
            role: 'user',
            content: '今天咖啡馆氛围挺轻松的，咱们慢慢聊。',
          },
        ],
      });
      expect(outboundBodies.length).toBe(dynBodiesBefore + 1);
      const dynBody = outboundBodies[outboundBodies.length - 1] ?? '';
      expect(dynBody).not.toContain(SECRET_MANTRA);
      expect(dynBody).not.toContain(SECRET_TITLE);
      expect(dynBody).not.toContain(localOnlyCardId);
    } finally {
      vi.unstubAllGlobals();
      await repository.close?.();
    }
  });

  it('只发送“。”或“...”或单字敷衍后调用 finishRoleplaySession：不评分、0 XP、noUserUtterance=true 且 reward_events 0 新增', async () => {
    const generateStructuredSpy = vi.fn(async () => {
      throw new Error('无效发言严禁触发在线复盘');
    });
    const mockLlm: LLMProvider = {
      id: 'ep-punct-guard',
      chat: vi.fn(async () => '你可以展开说说你的想法呀。'),
      generateStructured: generateStructuredSpy,
      testConnection: vi.fn(async () => ({
        ok: true,
        latencyMs: 10,
        message: 'OK',
      })),
    };

    const { repository, services } = await createTestHarness({
      llmProvider: mockLlm,
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-punct-guard',
      });

      const invalidSamples = ['。', '...', '？', '嗯'];
      for (const sample of invalidSamples) {
        const offlineRp = await services.coach.startRoleplaySession({
          presetId: 'preset-comfort',
          preferOffline: true,
        });
        await services.coach.sendRoleplayMessage({
          sessionId: offlineRp.session.id,
          content: sample,
        });
        const offlineRes = await services.coach.finishRoleplaySession({
          sessionId: offlineRp.session.id,
          preferOffline: true,
        });
        expect(offlineRes.xpEarned).toBe(0);
        expect(offlineRes.review).toBeNull();
        expect(offlineRes.reward).toBeNull();
        expect(offlineRes.noUserUtterance).toBe(true);
        expect(offlineRes.session.status).toBe('pending_review');
      }

      // 在线会话只发单个句号同样 0 XP、不调在线复盘、不写 reward_events
      const onlineRp = await services.coach.startRoleplaySession({
        presetId: 'preset-icebreak',
      });
      await services.coach.sendRoleplayMessage({
        sessionId: onlineRp.session.id,
        content: '。',
      });
      const onlineRes = await services.coach.finishRoleplaySession({
        sessionId: onlineRp.session.id,
      });
      expect(onlineRes.xpEarned).toBe(0);
      expect(onlineRes.review).toBeNull();
      expect(onlineRes.reward).toBeNull();
      expect(onlineRes.noUserUtterance).toBe(true);
      expect(generateStructuredSpy).not.toHaveBeenCalled();

      const rewardEvents = await repository.growthRepo.listRewardEvents();
      const xpLedger = await repository.growthRepo.listXpLedger();
      expect(rewardEvents).toHaveLength(0);
      expect(xpLedger).toHaveLength(0);
    } finally {
      await repository.close?.();
    }
  });

  it('发送 504 字及 490 字长消息后结束复盘零校验错误正常出复盘，且 coach_messages 保留完整原文', async () => {
    // 精确构造 504 字（18 句 × 28 字）与 490 字（14 句 × 35 字）真实长消息
    const sentence28 =
      '我理解你这周连着加班真的很消耗精力，先不用急着回我消息。';
    expect(sentence28.length).toBe(28);
    const msg504 = sentence28.repeat(18);
    expect(msg504.length).toBe(504);

    const sentence35 =
      '其实我周末也想慢下来充充电，等你把这波项目收尾了我们再挑个轻松时间约。';
    expect(sentence35.length).toBe(35);
    const msg490 = sentence35.repeat(14);
    expect(msg490.length).toBe(490);

    // 1. 离线复盘：504 字与 490 字长消息均零错误出复盘，且 rewrites 严格受控并保留完整原文
    const { repository, services } = await createTestHarness();
    try {
      const offlineRp = await services.coach.startRoleplaySession({
        presetId: 'preset-comfort',
        preferOffline: true,
      });
      await services.coach.sendRoleplayMessage({
        sessionId: offlineRp.session.id,
        content: msg504,
      });
      await services.coach.sendRoleplayMessage({
        sessionId: offlineRp.session.id,
        content: msg490,
      });

      const finishedOffline = await services.coach.finishRoleplaySession({
        sessionId: offlineRp.session.id,
        preferOffline: true,
      });
      expect(finishedOffline.review).not.toBeNull();
      expect(() =>
        RoleplayReviewSchema.parse(finishedOffline.review)
      ).not.toThrow();
      expect(finishedOffline.review!.rewrites.length).toBeGreaterThanOrEqual(1);
      for (const rw of finishedOffline.review!.rewrites) {
        expect(rw.original.length).toBeLessThanOrEqual(440);
        expect(rw.improved.length).toBeLessThanOrEqual(460);
        expect(rw.reason.length).toBeLessThanOrEqual(400);
      }
      expect(finishedOffline.xpEarned).toBeGreaterThan(0);

      // 核验 coach_messages 中保存的完整 504 字与 490 字用户原文丝毫未被截断
      const persistedMessages = await repository.coachRepo.listMessages(
        offlineRp.session.id
      );
      const userContents = persistedMessages
        .filter((m) => m.role === 'user')
        .map((m) => m.content);
      expect(userContents).toEqual([msg504, msg490]);
      expect(userContents[0]!.length).toBe(504);
      expect(userContents[1]!.length).toBe(490);

      // 2. 在线复盘：即使在线模型直接把 504 字原句和 >500 字改写塞入 JSON，也能在 Zod 校验前安全归一化零报错
      const fetchMock = vi.fn(
        async (_input: RequestInfo | URL, init?: RequestInit) => {
          const bodyStr = typeof init?.body === 'string' ? init.body : '';
          const isReview = bodyStr.includes('复盘报告');
          const content = isReview
            ? JSON.stringify({
                scores: { empathy: 4, relaxation: 4, clarity: 4, boundary: 4 },
                highlights: ['非常真诚地照顾到对方当下的精力边界'],
                rewrites: [
                  {
                    original: msg504,
                    improved: `${msg504}，你完全按自己舒服的节奏来就好，不用有负担。`,
                    reason: `${'把长段关切提炼为更轻盈的短句能降低对方阅读负荷。'.repeat(22)}`,
                  },
                ],
                recommendedKnowledgeId: 'kb-1',
                recommendedReason: '继续保持细腻共情与轻盈表达。',
              })
            : '谢谢你这么体贴，读完你的消息心里一下松快多了。';

          return new Response(
            JSON.stringify({ choices: [{ message: { content } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      );

      vi.stubGlobal('fetch', fetchMock);
      try {
        await services.settings.saveEndpointAndKey({
          providerId: 'deepseek',
          name: 'DeepSeek',
          baseUrl: 'https://mock-long-review.example.com/v1',
          model: 'deepseek-chat',
          requiresApiKey: true,
          apiKey: 'sk-long-review-test',
        });

        const onlineRp = await services.coach.startRoleplaySession({
          presetId: 'preset-comfort',
        });
        await services.coach.sendRoleplayMessage({
          sessionId: onlineRp.session.id,
          content: msg504,
        });

        const finishedOnline = await services.coach.finishRoleplaySession({
          sessionId: onlineRp.session.id,
        });
        expect(finishedOnline.usedOfflineFallback).toBe(false);
        expect(finishedOnline.review).not.toBeNull();
        expect(finishedOnline.review!.source).toBe('ai');
        expect(finishedOnline.review!.rewrites).toHaveLength(1);
        expect(
          finishedOnline.review!.rewrites[0]!.original.length
        ).toBeLessThanOrEqual(440);
        expect(
          finishedOnline.review!.rewrites[0]!.improved.length
        ).toBeLessThanOrEqual(460);
        expect(
          finishedOnline.review!.rewrites[0]!.reason.length
        ).toBeLessThanOrEqual(400);

        const onlinePersisted = await repository.coachRepo.listMessages(
          onlineRp.session.id
        );
        const onlineUserMsg = onlinePersisted.find((m) => m.role === 'user');
        expect(onlineUserMsg?.content).toBe(msg504);
        expect(onlineUserMsg?.content.length).toBe(504);
      } finally {
        vi.unstubAllGlobals();
      }
    } finally {
      await repository.close?.();
    }
  });

  it('[v2.7] 备份恢复后彻底阻止未完成的文字军师与陪练旧请求写回已恢复数据库和界面', async () => {
    let resolveAdvisor!: (val: unknown) => void;
    let resolveRoleplayChat!: (val: string) => void;
    let resolveRoleplayReview!: (val: unknown) => void;
    let capturedAdvisorSignal: AbortSignal | undefined;
    let capturedChatSignal: AbortSignal | undefined;
    let capturedReviewSignal: AbortSignal | undefined;

    const slowLlm: LLMProvider = {
      id: 'ep-v27-slow-llm',
      chat: vi.fn((_messages: LLMMessage[], opts?: { signal?: AbortSignal }) => {
        capturedChatSignal = opts?.signal;
        return new Promise<string>((resolve) => {
          resolveRoleplayChat = resolve;
        });
      }),
      generateStructured: async <T,>(
        messages: LLMMessage[],
        schema: { parse(raw: unknown): T },
        opts?: { signal?: AbortSignal }
      ): Promise<T> => {
        const isReview = messages.some((m) => m.content.includes('复盘'));
        if (isReview) {
          capturedReviewSignal = opts?.signal;
          return new Promise<T>((resolve) => {
            resolveRoleplayReview = (raw) => resolve(schema.parse(raw));
          });
        }
        capturedAdvisorSignal = opts?.signal;
        return new Promise<T>((resolve) => {
          resolveAdvisor = (raw) => resolve(schema.parse(raw));
        });
      },
      testConnection: vi.fn(async () => ({
        ok: true,
        latencyMs: 10,
        message: 'ok',
      })),
    };

    const repository = new IndexedDbRepository({
      dbName: `lumitalk_v27_backup_epoch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      indexedDB: new IDBFactory(),
    });
    const secretStore = new MemorySecretStore();
    const endpointConfigStore = new LocalEndpointConfigStore({
      storage: createMemoryKeyValueStorage(),
    });
    const runtime = createAppRuntime({
      requireConnectedAI: false, // Legacy offline-provider compatibility fixture.
      platform: 'web',
      repository,
      secretStore,
      endpointConfigStore,
      createLLMProvider: () => slowLlm,
      clock: createFixedClock('2026-12-17T08:00:00.000Z'),
    });
    await runtime.initialize();
    setAppRuntimeForTests(runtime);
    resetAppStoreForTests();

    try {
      await useAppStore.getState().saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://mock-v27-epoch.example.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-v27-epoch',
      });
      await useAppStore.getState().refreshAll();

      // 导出一份干净备份（0 条 coach_sessions）
      const cleanBackup = await useAppStore.getState().exportBackup();
      expect(cleanBackup.snapshot.tables.coach_sessions).toHaveLength(0);
      expect(cleanBackup.snapshot.tables.coach_messages).toHaveLength(0);

      // 1) 发起延迟文字军师请求
      const advisorPromise = useAppStore
        .getState()
        .requestAdvisorReply({
          question: '备份恢复前发起的旧军师提问，绝不能写回恢复库',
        })
        .catch((err) => err as Error);

      for (let i = 0; i < 20 && !resolveAdvisor; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(resolveAdvisor).toBeTypeOf('function');

      // 在军师返回前恢复干净备份
      const restore1 = await useAppStore
        .getState()
        .importBackup(cleanBackup.snapshot);
      expect(restore1.ok).toBe(true);
      expect(capturedAdvisorSignal?.aborted).toBe(true);

      // 即使底层 LLM 忽略 AbortSignal 并迟到返回合法结构化结果，也必须 0 行入库且 UI 不回填
      resolveAdvisor({
        facts: ['过期事实'],
        inferences: ['过期推论'],
        replies: {
          steady: '过期温和稳妥回复',
          playful: '过期俏皮回复',
          boundary: '过期清晰边界回复',
        },
        psychologyNote: '过期军师心理分析',
        nextSignals: '过期观察信号',
        citedKnowledgeIds: ['kb-1'],
      });
      const advisorErr = await advisorPromise;
      expect(advisorErr).toBeInstanceOf(Error);

      expect(useAppStore.getState().lastAdvisorResult).toBeNull();
      expect(useAppStore.getState().coachSessions).toHaveLength(0);
      expect(await repository.coachRepo.listSessions()).toHaveLength(0);

      // 2) 发起延迟文字陪练消息与复盘，同样在返回前执行备份恢复 → 0 行写回恢复库、UI 不回填
      await useAppStore.getState().startRoleplay('preset-icebreak', false);
      const rpSessionId = useAppStore.getState().activeRoleplaySession!.id;
      const sendPromise = useAppStore
        .getState()
        .sendRoleplayMessage('我在陪练中发出一条会被备份恢复打断的消息');

      for (let i = 0; i < 20 && !resolveRoleplayChat; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(resolveRoleplayChat).toBeTypeOf('function');

      const restore2 = await useAppStore
        .getState()
        .importBackup(cleanBackup.snapshot);
      expect(restore2.ok).toBe(true);
      expect(capturedChatSignal?.aborted).toBe(true);

      resolveRoleplayChat('迟到的陪练回复，严禁写入已恢复数据库');
      const sendRes = await sendPromise;
      expect(sendRes).toBeNull();
      expect(useAppStore.getState().activeRoleplaySession).toBeNull();
      expect(useAppStore.getState().roleplayMessages).toHaveLength(0);
      expect(await repository.coachRepo.listSessions()).toHaveLength(0);
      expect(await repository.coachRepo.listMessages(rpSessionId)).toHaveLength(0);

      // 3) 发起延迟陪练复盘，在复盘返回前执行备份恢复 → 0 行写回恢复库、UI 不回填
      await useAppStore.getState().startRoleplay('preset-icebreak', true);
      await useAppStore
        .getState()
        .sendRoleplayMessage('这句先以离线完成，再触发在线复盘测试');
      const finishPromise = useAppStore.getState().finishRoleplay(false);
      // 离线会话默认不会走在线 LLM，这里额外直接验证带 isEpochCurrent 的在线 finishRoleplaySession
      await finishPromise;

      const onlineRp = await runtime.services.coach.startRoleplaySession({
        presetId: 'preset-icebreak',
        preferOffline: false,
      });
      await runtime.repository.coachRepo.insertMessage({
        id: 'msg-v27-u1',
        sessionId: onlineRp.session.id,
        turnId: 'turn-v27-1',
        seq: 1,
        role: 'user',
        content: '你好，看你今天状态很放松，平时也常来这家店吗？',
        structured: null,
        createdAt: '2026-12-17T08:05:00.000Z',
      });
      useAppStore.setState({ activeRoleplaySession: onlineRp.session });
      const slowFinishPromise = useAppStore.getState().finishRoleplay(false);
      for (let i = 0; i < 20 && !resolveRoleplayReview; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(resolveRoleplayReview).toBeTypeOf('function');

      const restore3 = await useAppStore
        .getState()
        .importBackup(cleanBackup.snapshot);
      expect(restore3.ok).toBe(true);
      expect(capturedReviewSignal?.aborted).toBe(true);

      resolveRoleplayReview({
        scores: { empathy: 4, relaxation: 4, clarity: 4, boundary: 4 },
        highlights: ['过期复盘亮点'],
        rewrites: [],
        recommendedKnowledgeId: 'kb-1',
        recommendedReason: '过期推荐',
      });
      const finishRes = await slowFinishPromise;
      expect(finishRes).toBeNull();
      expect(useAppStore.getState().lastRoleplayReview).toBeNull();
      expect(await repository.coachRepo.listSessions()).toHaveLength(0);
    } finally {
      resetAppStoreForTests();
      await resetAppRuntimeForTests();
    }
  });
});

// ---------------------------------------------------------------------------
// v2.8 回归套件：凌晨本地日历日连胜、军师/陪练长度与超长截断/纪元守卫、无前缀密钥脱敏
// ---------------------------------------------------------------------------

describe('v2.8 regressions: local-day voice streak, coach limits/truncation/epoch guard & unprefixed key redaction', () => {
  it('1. 凌晨 01:10 本地时间语音练习 45 秒仅计为当天 1 天连胜（不按 UTC 误报连续 2 天）', async () => {
    const localOneTenAm = new Date(2026, 11, 17, 1, 10, 0);
    const localOneTenIso = localOneTenAm.toISOString();
    const { repository, services } = await createTestHarness({
      clockIso: localOneTenIso,
    });

    try {
      // 写入一条本地 2026-12-17 01:10（UTC+8 下对应 2026-12-16T17:10:00.000Z）的 45 秒正式语音练习
      await repository.voiceRepo.upsertSession({
        id: 'vs-early-morning-45s',
        voiceMode: 'free_talk',
        transport: 'device_speech',
        endpointId: null,
        loadedKnowledgeIds: [],
        citedKnowledgeIds: [],
        durationSec: 45,
        prosody: null,
        transcript: [
          {
            role: 'user',
            text: '今天凌晨练一段简短自我介绍，保持呼吸放松。',
            timestamp: localOneTenIso,
          },
        ],
        review: null,
        status: 'pending_review',
        isDemo: false,
        createdAt: localOneTenIso,
        updatedAt: localOneTenIso,
      });

      // 当天同时完成一项打卡（2026-12-17），若语音日期误按 UTC 截成 2026-12-16 将错误报出连续 2 天
      await services.checkin.completeCheckinSlot('energy', {
        date: '2026-12-17',
      });

      const snapshot = await services.checkin.loadTodayState('2026-12-17');
      expect(snapshot.streak).toEqual({
        currentStreak: 1,
        longestStreak: 1,
        todayCompleted: true,
        lastActiveDate: '2026-12-17',
      });

      // 若运行环境为 UTC+8（上海时间），额外以字面量 2026-12-16T17:10:00.000Z 再次验证
      if (new Date('2026-12-16T17:10:00.000Z').getTimezoneOffset() === -480) {
        expect(localOneTenIso).toBe('2026-12-16T17:10:00.000Z');
      }
    } finally {
      await repository.close?.();
    }
  });

  it('2. 文字军师 8001 字提问与陪练超长发言在调用 LLM 前即被中文校验拦截（0 HTTP 请求、0 DB 写入）', async () => {
    const chatSpy = vi.fn(async () => 'should not be called');
    const structuredSpy = vi.fn(async () => {
      throw new Error('should not be called');
    });
    const mockLlm: LLMProvider = {
      id: 'ep-precheck',
      chat: chatSpy,
      generateStructured: structuredSpy,
      testConnection: vi.fn(async () => ({
        ok: true,
        latencyMs: 1,
        message: 'ok',
      })),
    };

    const { repository, services } = await createTestHarness({
      llmProvider: mockLlm,
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-precheck-key',
      });

      // 8001 字军师提问 -> 0 次外部 LLM 请求且抛出中文长度错误
      const overlongQuestion = '聊'.repeat(8001);
      await expect(
        services.coach.requestAdvisorReply({ question: overlongQuestion })
      ).rejects.toThrow(/过长|4000/);
      expect(structuredSpy).not.toHaveBeenCalled();
      expect(chatSpy).not.toHaveBeenCalled();
      expect(await repository.coachRepo.listSessions('advisor')).toHaveLength(0);

      // 2001 字陪练发言 -> 0 次外部 LLM 请求且用户消息绝不入库
      const rp = await services.coach.startRoleplaySession({
        presetId: 'preset-icebreak',
      });
      await expect(
        services.coach.sendRoleplayMessage({
          sessionId: rp.session.id,
          content: '说'.repeat(2001),
        })
      ).rejects.toThrow(/过长|2000/);
      expect(chatSpy).not.toHaveBeenCalled();
      const msgs = await repository.coachRepo.listMessages(rp.session.id);
      expect(msgs).toHaveLength(1); // 仅保留开场白
    } finally {
      await repository.close?.();
    }
  });

  it('3. 陪练在线模型返回超长回包（>8000 字）安全按句截断落库，确保数据库与界面返回 100% 一致', async () => {
    const hugeReply = Array.from(
      { length: 420 },
      (_, idx) => `第${idx + 1}句陪练回应，先稳住呼吸并自然表达你的观察与善意。`
    ).join('');
    expect(hugeReply.length).toBeGreaterThan(9000);

    const mockLlm: LLMProvider = {
      id: 'ep-huge-reply',
      chat: vi.fn(async () => hugeReply),
      generateStructured: vi.fn(async () => {
        throw new Error('unused');
      }),
      testConnection: vi.fn(async () => ({
        ok: true,
        latencyMs: 1,
        message: 'ok',
      })),
    };

    const { repository, services } = await createTestHarness({
      llmProvider: mockLlm,
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        apiKey: 'sk-huge-reply',
      });

      const rp = await services.coach.startRoleplaySession({
        presetId: 'preset-icebreak',
      });
      const turn = await services.coach.sendRoleplayMessage({
        sessionId: rp.session.id,
        content: '你好，刚才看你也在看这款手冲豆，平时喜欢偏果酸一点的吗？',
      });

      expect(turn.usedOfflineFallback).toBe(false);
      expect(turn.assistantMessage.content.length).toBeLessThanOrEqual(8000);
      expect(turn.assistantMessage.content.length).toBeGreaterThan(100);

      const persisted = await repository.coachRepo.listMessages(rp.session.id);
      expect(persisted).toHaveLength(3); // 开场白 + 用户消息 + 截断后助手回复
      expect(persisted[1]!.id).toBe(turn.userMessage.id);
      expect(persisted[2]!.id).toBe(turn.assistantMessage.id);
      expect(persisted[2]!.content).toBe(turn.assistantMessage.content);
    } finally {
      await repository.close?.();
    }
  });

  it('4. startRoleplaySession 期间发生备份恢复（纪元变更）时放弃写库，0 孤儿会话与开场白残留', async () => {
    const db = new DatabaseSync(':memory:');
    const repository = new SqliteRepository(createNodeSqliteDriver(db));
    await repository.initialize();

    let epochCurrent = true;
    const baseStore = new LocalEndpointConfigStore({
      storage: createMemoryKeyValueStorage(),
    });
    const secretStore = new MemorySecretStore();

    // 在 startRoleplaySession 读取激活端点期间模拟备份恢复推进纪元
    const delayedEndpointStore: typeof baseStore = Object.assign(
      Object.create(Object.getPrototypeOf(baseStore)),
      baseStore,
      {
        async getActiveEndpoint() {
          await new Promise((r) => setTimeout(r, 10));
          epochCurrent = false;
          return baseStore.getActiveEndpoint();
        },
      }
    );

    const services = createAppServices({
      repository,
      endpointConfigStore: delayedEndpointStore,
      secretStore,
      offlineCoach: new LocalOfflineCoach(),
      clock: createFixedClock('2026-12-17T08:00:00.000Z'),
    });

    try {
      await expect(
        services.coach.startRoleplaySession({
          presetId: 'preset-icebreak',
          preferOffline: false,
          isEpochCurrent: () => epochCurrent,
        })
      ).rejects.toBeInstanceOf(StaleCoachRequestError);

      expect(await repository.coachRepo.listSessions()).toHaveLength(0);
      const snapshot = await repository.exportSnapshot();
      expect(snapshot.tables.coach_sessions).toHaveLength(0);
      expect(snapshot.tables.coach_messages).toHaveLength(0);
    } finally {
      await repository.close();
    }
  });

  it('5. OpenAI 兼容网关回显无前缀自定义密钥 MY-CUSTOM-TOKEN-999 时，错误文案与落库 fallbackReason/备份 JSON 均 0 出现原文', async () => {
    const rawUnprefixedToken = 'MY-CUSTOM-TOKEN-999';
    const rawGatewayBody = `{"error":"invalid_model","detail":"gateway rejected key ${rawUnprefixedToken} trace=INTERNAL-GATEWAY-TRACE-7788"}`;

    const echoFetch: typeof fetch = vi.fn(
      async () =>
        new Response(rawGatewayBody, {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        })
    );

    const provider = new OpenAICompatibleProvider({
      id: 'ep-custom-gateway',
      baseUrl: 'https://gateway.example.com/v1',
      model: 'custom-chat-v1',
      apiKey: rawUnprefixedToken,
      fetchImpl: echoFetch,
    });

    // 1) OpenAICompatibleProvider 直接抛错与 testConnection 均彻底脱敏无前缀密钥
    await expect(
      provider.chat([{ role: 'user', content: '测试网关回显脱敏' }])
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(LLMProviderError);
      const llmErr = err as LLMProviderError;
      expect(llmErr.info.code).toBe('BAD_REQUEST');
      expect(llmErr.info.message).toContain('[REDACTED]');
      expect(llmErr.info.message).not.toContain(rawUnprefixedToken);
      expect(llmErr.message).not.toContain(rawUnprefixedToken);
      return true;
    });

    const connRes = await provider.testConnection();
    expect(connRes.ok).toBe(false);
    expect(connRes.message).toContain('[REDACTED]');
    expect(connRes.message).not.toContain(rawUnprefixedToken);

    // 2) 接入 coachUseCases 后，军师与陪练降级落库的 fallbackReason 及导出备份 JSON 仅保留干净公开错误分类
    const { repository, services } = await createTestHarness({
      llmProvider: provider,
    });
    try {
      await services.settings.saveEndpointAndKey({
        providerId: 'custom',
        name: 'Custom Gateway',
        baseUrl: 'https://gateway.example.com/v1',
        model: 'custom-chat-v1',
        requiresApiKey: true,
        apiKey: rawUnprefixedToken,
      });

      const advisorRes = await services.coach.requestAdvisorReply({
        question: '对方临时取消见面怎么自然回复？',
      });
      expect(advisorRes.usedOfflineFallback).toBe(true);
      expect(advisorRes.fallbackReason).toBeTruthy();
      expect(advisorRes.fallbackReason).not.toContain(rawUnprefixedToken);
      expect(advisorRes.fallbackReason).not.toContain('INTERNAL-GATEWAY-TRACE-7788');
      expect(advisorRes.result.fallbackReason).not.toContain(rawUnprefixedToken);
      expect(advisorRes.result.fallbackReason).not.toContain(
        'INTERNAL-GATEWAY-TRACE-7788'
      );

      const rp = await services.coach.startRoleplaySession({
        presetId: 'preset-icebreak',
      });
      const turn = await services.coach.sendRoleplayMessage({
        sessionId: rp.session.id,
        content: '你好，今天的氛围很舒服呀。',
      });
      expect(turn.usedOfflineFallback).toBe(true);
      expect(turn.fallbackReason).toBeTruthy();
      expect(turn.fallbackReason).not.toContain(rawUnprefixedToken);
      expect(turn.fallbackReason).not.toContain('INTERNAL-GATEWAY-TRACE-7788');

      // 导出备份 JSON 全局检索：0 出现无前缀密钥原文与第三方原始响应体
      const exportedJson = serializeBackupSnapshot(
        await repository.exportSnapshot()
      );
      expect(exportedJson).not.toContain(rawUnprefixedToken);
      expect(exportedJson).not.toContain('INTERNAL-GATEWAY-TRACE-7788');
      expect(exportedJson).not.toContain('gateway rejected key');
    } finally {
      await repository.close?.();
    }
  });
});
