import fs from 'node:fs';
import path from 'node:path';
import { indexedDB as fakeIndexedDB } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  AI_PROVIDER_TEMPLATE_MAP,
  AI_PROVIDER_TEMPLATES,
  getDefaultProviderCapabilities,
} from '../src/content/coachPresets';
import {
  AdvisorResultSchema,
  BackupSnapshotSchema,
  DynamicScenarioTurnSchema,
  EndpointConfigSchema,
  KnowledgeDraftSchema,
  KnowledgeItemSchema,
  QuizEvaluationSchema,
  RoleplayReviewSchema,
  ScenarioPackSchema,
  VoicePreferencesSchema,
  VoiceSessionSchema,
} from '../src/domain/schemas';
import {
  CONTENT_GENERATION_SOURCES,
  DIMENSION_META,
  DIMENSIONS,
  ENDPOINT_CAPABILITIES,
  MASTERY_LEVELS,
  REWARD_SOURCE_TYPES,
  VOICE_MODES,
  VOICE_TRANSPORTS,
  type BackupSnapshot,
} from '../src/domain/types';
import { tokens } from '../src/theme/tokens';

const NOW = '2026-12-15T10:00:00.000Z';

function buildValidSnapshot(): BackupSnapshot {
  return {
    exportVersion: 1,
    schemaVersion: 1,
    exportedAt: NOW,
    tables: {
      daily_checkins: [
        {
          date: '2026-12-15',
          mood: 4,
          tasks: {
            energy: { completed: true, completedAt: NOW, dimension: 'sunshine' },
            action: { completed: false, actionId: 'act-1', dimension: 'charm' },
            gratitude: { completed: false, dimension: 'sunshine' },
            shownActionIds: ['act-1'],
          },
          goodThings: ['午后晒了十分钟太阳'],
          updatedAt: NOW,
        },
      ],
      thought_records: [
        {
          id: 'th-1',
          date: '2026-12-15',
          fact: '对方两小时未回消息',
          feeling: '有点紧张',
          assumption: '是不是我说错话了',
          actionableStep: '先专心做自己的事，晚点再看',
          createdAt: NOW,
        },
      ],
      reward_events: [
        {
          eventKey: JSON.stringify(['checkin', '2026-12-15', 'energy']),
          sourceType: 'checkin',
          sourceId: '2026-12-15',
          createdAt: NOW,
        },
        {
          eventKey: JSON.stringify(['knowledge', 'kb-1', 'first_learn']),
          sourceType: 'knowledge',
          sourceId: 'kb-1',
          createdAt: NOW,
        },
        {
          eventKey: JSON.stringify(['voice', 'vs-1']),
          sourceType: 'voice_session',
          sourceId: 'vs-1',
          createdAt: NOW,
        },
      ],
      xp_ledger: [
        {
          id: 'xp-1',
          eventKey: JSON.stringify(['checkin', '2026-12-15', 'energy']),
          dimension: 'sunshine',
          delta: 5,
        },
        {
          id: 'xp-2',
          eventKey: JSON.stringify(['knowledge', 'kb-1', 'first_learn']),
          dimension: 'empathy',
          delta: 8,
        },
        {
          id: 'xp-3',
          eventKey: JSON.stringify(['voice', 'vs-1']),
          dimension: 'expression',
          delta: 8,
        },
      ],
      curriculum_progress: [
        {
          itemId: 'sc-charm-1',
          itemType: 'scenario',
          status: 'in_progress',
          attempts: 1,
          activeAttemptId: 'att-1',
          lastChoicePath: ['n1:a2'],
          bookmarked: false,
          updatedAt: NOW,
        },
      ],
      care_profiles: [
        {
          id: 'prof-1',
          nickname: '林微',
          relationship: '挚友',
          likes: '浅烘手冲咖啡',
          dislikesTaboos: '不吃香菜',
          careDetails: '空调房容易手冷',
          recentEvents: '下周有重要汇报',
          importantDates: [
            { id: 'd1', label: '生日', kind: 'annual', monthDay: '12-18' },
            { id: 'd2', label: '汇报日', kind: 'once', date: '2026-12-23' },
          ],
          archived: false,
          updatedAt: NOW,
        },
      ],
      care_notes: [
        {
          id: 'note-1',
          profileId: 'prof-1',
          noteType: 'action',
          content: '提醒降温带外套',
          createdAt: NOW,
        },
      ],
      coach_sessions: [
        {
          id: 'cs-1',
          mode: 'roleplay',
          presetId: 'preset-icebreak',
          title: '微信破冰',
          profileId: 'prof-1',
          isOffline: true,
          endpointId: null,
          context: null,
          status: 'active',
          review: null,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      coach_messages: [
        {
          id: 'msg-1',
          sessionId: 'cs-1',
          turnId: 'turn-1',
          seq: 1,
          role: 'assistant',
          content: '你好呀，刚才聚会聊得挺开心的。',
          structured: null,
          createdAt: NOW,
        },
      ],
      knowledge_items: [
        {
          id: 'kb-1',
          title: '非暴力沟通四要素',
          dimension: 'empathy',
          source: 'builtin',
          sourceLabel: '内置精华 · 非暴力沟通',
          summary: '用观察、感受、需要、请求替代指责。',
          coreMechanism: '陈述事实与感受可以降低对方的防御心理。',
          commonPitfall: '把评判伪装成感受。',
          mantra: '先说看见的事实，再说心里的感受。',
          exampleDialogue: '昨晚消息没回我有点担心，下次忙的时候顺手回个晚点聊就好。',
          userNote: '',
          mastery: 'learning',
          nextReviewAt: '2026-12-16',
          reviewCount: 1,
          bookmarked: true,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
      voice_sessions: [
        {
          id: 'vs-1',
          voiceMode: 'kb_rag',
          transport: 'gemini_live',
          endpointId: 'gemini-live',
          loadedKnowledgeIds: ['kb-1'],
          citedKnowledgeIds: ['kb-1'],
          durationSec: 185,
          prosody: {
            wordsPerMin: 178,
            pauseNote: '停顿自然',
            fillerCount: 1,
            relaxationScore: 4.5,
          },
          transcript: [
            { role: 'user', text: '朋友临时改期我怎么回复更温和？', timestamp: NOW },
            {
              role: 'assistant',
              text: '可以先说事实与感受，再提出具体的小请求。',
              timestamp: NOW,
              toolCall: {
                name: 'search_knowledge_base',
                args: { query: '临时改期 非暴力沟通' },
                citedKnowledgeIds: ['kb-1'],
              },
            },
          ],
          review: null,
          status: 'reviewed',
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    },
  };
}

describe('LumiTalk v2.0 engineering scaffold & shared contracts', () => {
  it('aligns theme tokens with v2.0 design specification', () => {
    expect(tokens.bg.canvas).toBe('#FAF7F2');
    expect(tokens.bg.surface).toBe('#FFFFFF');
    expect(tokens.bg.subtle).toBe('#F3ECE1');
    expect(tokens.brand.primary).toBe('#E8833A');
    expect(tokens.brand.primarySoft).toBe('#FDEEE2');
    expect(tokens.brand.accent).toBe('#4E9F78');
    expect(tokens.text.primary).toBe('#24211E');
    expect(tokens.text.secondary).toBe('#6E665E');
    expect(tokens.border.subtle).toBe('#EAE2D6');
    expect(tokens.status.warning).toBe('#D9822B');
    expect(tokens.status.danger).toBe('#C84B31');
    expect(tokens.radius.card).toBe(20);
    expect(tokens.radius.control).toBe(16);
    expect(tokens.spacing.page).toBe(20);
  });

  it('exposes complete 6 dimensions, mastery levels, voice enums and reward source types', () => {
    expect(DIMENSIONS).toEqual([
      'sunshine',
      'expression',
      'empathy',
      'cognition',
      'charm',
      'care',
    ]);
    for (const dim of DIMENSIONS) {
      expect(DIMENSION_META[dim].label.length).toBeGreaterThan(0);
    }
    expect(MASTERY_LEVELS).toEqual(['new', 'learning', 'review', 'mastered']);
    expect(VOICE_MODES).toEqual(['kb_rag', 'doc_quiz', 'free_talk']);
    expect(VOICE_TRANSPORTS).toEqual([
      'gemini_live',
      'openai_realtime',
      'turn_audio',
      'device_speech',
    ]);
    expect(REWARD_SOURCE_TYPES).toHaveLength(9);
  });

  it('strictly validates RoleplayReviewSchema, AdvisorResultSchema, Knowledge schemas and EndpointConfigSchema', () => {
    const validReview = {
      scores: { empathy: 4, relaxation: 4, clarity: 5, boundary: 4 },
      highlights: ['先接住了情绪，语气松弛'],
      rewrites: [
        {
          original: '你平时周末干嘛？',
          improved: '看你聊咖啡挺来劲的，周末是不是也爱找安静的店？',
          reason: '用观察替代查户口式提问',
        },
      ],
      recommendedKnowledgeId: 'kb-1',
      recommendedReason: '巩固非暴力沟通',
    };
    expect(RoleplayReviewSchema.safeParse(validReview).success).toBe(true);
    expect(
      RoleplayReviewSchema.safeParse({
        ...validReview,
        scores: { ...validReview.scores, empathy: 6 },
      }).success
    ).toBe(false);
    expect(
      RoleplayReviewSchema.safeParse({
        ...validReview,
        extraDimensionXp: 99,
      }).success
    ).toBe(false);

    const validAdvisor = {
      citedKnowledgeIds: ['kb-1'],
      facts: ['对方说明这周加班'],
      inferences: ['对方当前精力偏低'],
      replies: {
        steady: '辛苦啦，先好好休息。',
        playful: '这周先把精力留给被窝，下周再约咖啡。',
        boundary: '理解，等你忙完随时告诉我。',
      },
      psychologyNote: '主动撤掉邀约压力更显体面。',
      nextSignals: '若对方顺势接下周安排则继续推进。',
    };
    expect(AdvisorResultSchema.safeParse(validAdvisor).success).toBe(true);
    expect(
      AdvisorResultSchema.safeParse({ ...validAdvisor, unknown: true }).success
    ).toBe(false);

    const validDraft = {
      title: '观察-猜想-邀请纠正',
      dimension: 'charm' as const,
      sourceLabel: '我的笔记 · 读书摘录',
      summary: '用现场观察替代查户口。',
      coreMechanism: '善意且可推翻的小猜想能激发对方表达欲。',
      commonPitfall: '套用星座式泛化话术。',
      mantra: '只从现场细节取材，也欢迎被推翻。',
      exampleDialogue: '看你点单这么干脆，平时做决定是不是也不爱纠结？',
    };
    expect(KnowledgeDraftSchema.safeParse(validDraft).success).toBe(true);
    expect(
      KnowledgeItemSchema.safeParse(buildValidSnapshot().tables.knowledge_items[0])
        .success
    ).toBe(true);

    expect(
      EndpointConfigSchema.safeParse({
        id: 'gemini-live',
        providerId: 'gemini-live',
        name: 'Google Gemini Live',
        baseUrl: 'https://generativelanguage.googleapis.com',
        wsBaseUrl: 'wss://generativelanguage.googleapis.com',
        model: 'gemini-live-2.5-flash',
        requiresApiKey: true,
        isActive: true,
        updatedAt: NOW,
        apiKey: 'secret-should-be-rejected',
      }).success
    ).toBe(false);
  });

  it('validates ScenarioPackSchema graph integrity', () => {
    const validPack = {
      id: 'sc-charm-1',
      dimension: 'charm' as const,
      title: '微信破冰',
      subtitle: '从细节切入',
      estimatedMinutes: 2,
      context: '刚通过好友申请。',
      startNodeId: 'n1',
      baseXp: 10,
      nodes: [
        {
          id: 'n1',
          speaker: '对方',
          prompt: '你好呀，通过啦。',
          options: [
            {
              id: 'o1',
              label: '看你封面胶片很有电影感，平时爱拍照吗？',
              quality: 'optimal' as const,
              otherPartyFeeling: '轻松被看见',
              psychologyPrinciple: '健康冷读',
              betterExample: '很自然',
              xpReward: 10,
              nextNodeId: null,
            },
            {
              id: 'o2',
              label: '你做什么工作？',
              quality: 'risky' as const,
              otherPartyFeeling: '像查户口',
              psychologyPrinciple: '闭合盘问',
              betterExample: '从兴趣细节切入',
              xpReward: 4,
              nextNodeId: null,
            },
          ],
        },
      ],
    };
    expect(ScenarioPackSchema.safeParse(validPack).success).toBe(true);
    expect(
      ScenarioPackSchema.safeParse({ ...validPack, startNodeId: 'missing' })
        .success
    ).toBe(false);
    expect(
      ScenarioPackSchema.safeParse({
        ...validPack,
        nodes: [
          {
            ...validPack.nodes[0]!,
            options: [
              { ...validPack.nodes[0]!.options[0]!, nextNodeId: 'ghost' },
              { ...validPack.nodes[0]!.options[1]!, nextNodeId: null },
            ],
          },
        ],
      }).success
    ).toBe(false);
  });

  it('validates 11-table BackupSnapshotSchema and rejects broken foreign keys or duplicate keys', () => {
    const valid = buildValidSnapshot();
    expect(BackupSnapshotSchema.safeParse(valid).success).toBe(true);

    // Dangling foreign key in xp_ledger
    const badXp = buildValidSnapshot();
    badXp.tables.xp_ledger[0]!.eventKey = '["nonexistent"]';
    expect(BackupSnapshotSchema.safeParse(badXp).success).toBe(false);

    // Dangling reward_event -> knowledge_items reference
    const badReward = buildValidSnapshot();
    badReward.tables.knowledge_items = [];
    expect(BackupSnapshotSchema.safeParse(badReward).success).toBe(false);

    // Duplicate composite key in coach_messages
    const dupMsg = buildValidSnapshot();
    dupMsg.tables.coach_messages.push({
      ...dupMsg.tables.coach_messages[0]!,
      id: 'msg-2',
    });
    expect(BackupSnapshotSchema.safeParse(dupMsg).success).toBe(false);
  });

  it('enforces zero React / SQLite / network imports in theme, domain, and ports', () => {
    const pureDirs = ['src/theme', 'src/domain', 'src/ports'];
    const forbidden = [
      /from\s+['"]react['"]/,
      /from\s+['"]react-native['"]/,
      /from\s+['"]expo-/,
      /\bfetch\s*\(/,
      /\bnew\s+WebSocket\s*\(/,
    ];

    for (const relDir of pureDirs) {
      const fullDir = path.resolve(process.cwd(), relDir);
      const files = fs
        .readdirSync(fullDir)
        .filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const content = fs.readFileSync(path.join(fullDir, file), 'utf8');
        for (const pattern of forbidden) {
          expect(
            pattern.test(content),
            `${relDir}/${file} must not match ${pattern}`
          ).toBe(false);
        }
      }
    }
  });

  it('provides working fake-indexeddb in the Vitest environment', () => {
    expect(fakeIndexedDB).toBeDefined();
    expect(typeof fakeIndexedDB.open).toBe('function');
  });

  it('keeps Web native module loader free of expo-sqlite and expo-secure-store runtime requires', async () => {
    const webLoaderMod = await import('../src/platform/nativeModules.web');
    expect(webLoaderMod.tryLoadNativeSqliteDb('lumitalk_v2.db')).toBeNull();
    expect(webLoaderMod.tryLoadNativeSecureStore()).toBeNull();

    const webLoaderSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/platform/nativeModules.web.ts'),
      'utf8'
    );
    const bootstrapSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/bootstrap.ts'),
      'utf8'
    );
    for (const source of [webLoaderSource, bootstrapSource]) {
      expect(/require\s*\(\s*['"]expo-sqlite['"]\s*\)/.test(source)).toBe(false);
      expect(/require\s*\(\s*['"]expo-secure-store['"]\s*\)/.test(source)).toBe(false);
    }
  });

  it('validates v2.1 endpoint capabilities, honest source markers, knowledge v2 defaults, and DynamicScenarioTurnSchema', () => {
    expect(ENDPOINT_CAPABILITIES).toEqual(['text', 'gemini_live', 'openai_realtime', 'turn_audio']);
    expect(CONTENT_GENERATION_SOURCES).toEqual(['ai', 'offline_rule']);

    // 所有 AI 供应商模板必须声明 capabilities，且仅 Gemini 支持 gemini_live/turn_audio
    expect(AI_PROVIDER_TEMPLATES.length).toBeGreaterThanOrEqual(7);
    expect(AI_PROVIDER_TEMPLATE_MAP['gemini-live']?.capabilities).toEqual([
      'text',
      'gemini_live',
      'turn_audio',
    ]);
    for (const textOnlyId of [
      'deepseek',
      'qwen',
      'siliconflow',
      'zhipu',
      'openai',
      'ollama',
    ]) {
      expect(AI_PROVIDER_TEMPLATE_MAP[textOnlyId]?.capabilities).toEqual(['text']);
    }
    expect(getDefaultProviderCapabilities('gemini')).toEqual([
      'text',
      'gemini_live',
      'turn_audio',
    ]);
    expect(getDefaultProviderCapabilities('custom')).toEqual(['text']);

    // EndpointConfigSchema 允许 capabilities 且继续拒绝 apiKey
    expect(
      EndpointConfigSchema.safeParse({
        id: 'ep-1',
        providerId: 'deepseek',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        requiresApiKey: true,
        isActive: true,
        capabilities: ['text'],
        updatedAt: NOW,
      }).success
    ).toBe(true);

    // VoicePreferencesSchema 支持 voiceEndpointId 与 allowUserNoteInVoiceTools
    expect(
      VoicePreferencesSchema.safeParse({
        channel: 'auto',
        voiceEndpointId: 'ep-gemini',
        allowUserNoteInVoiceTools: false,
      }).success
    ).toBe(true);

    // KnowledgeItemSchema 对 v1 数据自动补齐 v2/v3 默认值（含 localOnly: false）
    const parsedV1Kb = KnowledgeItemSchema.parse(
      buildValidSnapshot().tables.knowledge_items[0]
    );
    expect(parsedV1Kb.rawSourceText).toBe('');
    expect(parsedV1Kb.sourceGroupId).toBeNull();
    expect(parsedV1Kb.sectionTitle).toBe('');
    expect(parsedV1Kb.sectionIndex).toBe(0);
    expect(parsedV1Kb.contentHash).toBeNull();
    expect(parsedV1Kb.lastReviewedDate).toBeNull();
    expect(parsedV1Kb.localOnly).toBe(false);

    // RoleplayReview / AdvisorResult / QuizEvaluation 诚实来源标记校验
    expect(
      RoleplayReviewSchema.safeParse({
        scores: { empathy: 4, relaxation: 4, clarity: 4, boundary: 4 },
        highlights: ['自然松弛'],
        rewrites: [],
        source: 'offline_rule',
        fallbackReason: '未配置在线文本模型',
      }).success
    ).toBe(true);

    expect(
      AdvisorResultSchema.safeParse({
        citedKnowledgeIds: ['kb-1'],
        facts: ['对方回复较晚'],
        inferences: ['可能正在忙'],
        replies: {
          steady: '不急，忙完再聊',
          playful: '先给你留出满血复活时间',
          boundary: '等你方便再联系',
        },
        psychologyNote: '撤压更显松弛',
        nextSignals: '观察后续主动度',
        source: 'ai',
        fallbackReason: null,
      }).success
    ).toBe(true);

    expect(
      QuizEvaluationSchema.safeParse({
        passed: false,
        matchedPoints: [],
        highlight: '表达温和',
        improved: '补充具体请求',
        source: 'offline_rule',
        inconclusive: true,
        fallbackReason: '离线规则无法准确评估开放式作答',
        alreadyAdvancedToday: false,
      }).success
    ).toBe(true);

    // VoiceSessionSchema 支持 isDemo 且默认 false
    const parsedVs = VoiceSessionSchema.parse(
      buildValidSnapshot().tables.voice_sessions[0]
    );
    expect(parsedVs.isDemo).toBe(false);

    // DynamicScenarioTurnSchema 校验
    expect(
      DynamicScenarioTurnSchema.safeParse({
        speaker: '同事',
        prompt: '这周能不能顺手帮我排一下 30 页 PPT？',
        options: [
          {
            id: 'opt-1',
            label: '这周末安排满了接不了，模板发你参考',
            quality: 'optimal',
            otherPartyFeeling: '尊重边界',
            psychologyPrinciple: '课题分离',
            betterExample: '温和坚定',
            xpReward: 10,
            nextNodeId: null,
          },
          {
            id: 'opt-2',
            label: '那我挤点时间看看吧',
            quality: 'risky',
            otherPartyFeeling: '以为答应了',
            psychologyPrinciple: '边界模糊',
            betterExample: '直接温和拒绝',
            xpReward: 4,
            nextNodeId: null,
          },
        ],
        source: 'ai',
        citedKnowledgeIds: ['kb-1'],
      }).success
    ).toBe(true);

    // BackupSnapshotSchema 同时兼容 schemaVersion 1、2、3、4，拒绝 5
    expect(
      BackupSnapshotSchema.safeParse({
        ...buildValidSnapshot(),
        schemaVersion: 2,
      }).success
    ).toBe(true);
    expect(
      BackupSnapshotSchema.safeParse({
        ...buildValidSnapshot(),
        schemaVersion: 3,
      }).success
    ).toBe(true);
    expect(
      BackupSnapshotSchema.safeParse({
        ...buildValidSnapshot(),
        schemaVersion: 4,
      }).success
    ).toBe(true);
    expect(
      BackupSnapshotSchema.safeParse({
        ...buildValidSnapshot(),
        schemaVersion: 5,
      }).success
    ).toBe(false);
  });
});
