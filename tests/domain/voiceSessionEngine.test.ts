import { pickReadingExercise } from '../../src/content/spokenExercises';
import { describe, expect, it } from 'vitest';
import {
  MAX_DOC_QUIZ_INSTRUCTION_LENGTH,
  MASTERY_LEVELS,
  SearchKnowledgeToolArgsSchema,
  UpdateMasteryToolArgsSchema,
  VOICE_CONVERSATION_TOPICS,
  VoiceTranscriptEntrySchema,
  aggregateSpeakingTrend,
  buildVoiceSystemInstruction,
  buildWeeklyGrowthReport,
  getVoiceToolDeclarations,
  hasRealUserSpeech,
  resolveVoiceRoutingDecision,
  splitCoachingTipFromText,
  toLocalDateString,
  type DailyCheckin,
  type DimensionXpTotals,
  type EndpointConfig,
  type KnowledgeItem,
  type VoiceSession,
} from '../../src/domain';

const NOW = '2026-12-15T10:00:00.000Z';

function makeKnowledge(overrides: Partial<KnowledgeItem> = {}): KnowledgeItem {
  return {
    id: 'kb-1',
    title: '非暴力沟通四要素',
    dimension: 'empathy',
    source: 'builtin',
    sourceLabel: '内置精华 · 非暴力沟通',
    summary: '用观察、感受、需要、请求替代评判与指责。',
    coreMechanism: '先陈述双方都能看见的客观事实，再表达内心感受与具体请求。',
    commonPitfall: '把猜测当事实，把指责包装成感受。',
    mantra: '先说看见的事实，再说心里的感受。',
    exampleDialogue: '昨晚消息没回我有点担心，下次忙的时候顺手回个晚点聊就好。',
    userNote: '和室友讨论卫生分工时特别好用。',
    mastery: 'learning',
    nextReviewAt: '2026-12-16',
    reviewCount: 0,
    bookmarked: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

it.each(['recall', 'retell', 'recite'] as const)('rotates five different %s angles and keeps the assigned source', (mode) => {
  const doc = makeKnowledge({
    source:'user', rawSourceText: '我听到的事实是项目会推迟三天。',
    bookTitle:'先听再说', chapterTitle:'说明事实', userNote:'不能外发的批注',
  });
  const recent: string[] = [];
  for (let i = 0; i < 8; i++) {
    const exercise = pickReadingExercise(mode, 'empathy', recent, () => 0);
    expect(recent.slice(-4)).not.toContain(exercise.id);
    recent.push(exercise.id);
    const prompt = buildVoiceSystemInstruction('doc_quiz', [doc], false, {
      transport:'gemini_live', bookScope:'section_only', scopedCardId:doc.id,
      scenarioRole: exercise.role, scenarioPrompt:exercise.practiceGoal,
      practiceScenario:'不相关的开场', bookTitle:doc.bookTitle, chapterTitle:doc.chapterTitle,
    });
    expect(prompt).toContain(mode === 'recall' ? '一道开放题' : mode === 'recite' ? '朗读老师' : '复述听众');
    expect(prompt).toContain(exercise.practiceGoal);
    expect(prompt).toContain('项目会推迟三天');
    expect(prompt).not.toMatch(/不能外发|不相关的开场|只用指定情景和台词/);
  }
});

it('导入图书的语音练习依据授权原文，不能把占位教学字段变成引文', () => {
  const doc = makeKnowledge({
    source:'user', rawSourceText:'先讲观点，再分别解释。'.repeat(200),
    bookTitle:'沟通练习', chapterTitle:'清晰表达', commonPitfall:'通用错误占位',
    userNote:'自己看的笔记', exampleDialogue:'练习示例占位', mantra:'目录占位',
  });
  const prompt = buildVoiceSystemInstruction('doc_quiz', [doc], false, {
    transport:'gemini_live', bookScope:'section_only', scopedCardId:doc.id,
    scenarioRole:'同事', scenarioPrompt:'讨论周报', bookTitle:doc.bookTitle, chapterTitle:doc.chapterTitle,
  });
  expect(prompt).toContain('本节原文节选');
  expect(prompt).toContain('先讲观点');
  expect(prompt).toContain('讨论周报');
  expect(prompt).not.toMatch(/占位|自己看的笔记/);
  expect(prompt.length).toBeLessThanOrEqual(1500);
});

it('优先使用首页选中的角色和台词，章节默认练习与生活案例不能成为第二个情景', () => {
  const item = makeKnowledge({
    lifeCase: '朋友临时取消聚餐。',
    rawSourceText: '表达具体请求时，请明确说明时间和行为。',
    bookTitle: '非暴力沟通',
  });
  const instruction = buildVoiceSystemInstruction('doc_quiz', [item], false, {
    transport: 'gemini_live', scenarioRole: '开会迟到的同事',
    scenarioPrompt: '开场台词「路上堵车，没耽误大家吧？」',
    bookTitle: item.bookTitle, chapterTitle: '区分观察与评论',
    practiceScenario: '和朋友约好吃火锅，结果被临时放鸽子。',
    bookScope: 'section_only', scopedCardId: item.id,
  });
  expect(instruction).toContain('开会迟到的同事');
  expect(instruction).toContain('路上堵车');
  expect(instruction).toContain('表达具体请求');
  expect(instruction).not.toContain('聚餐');
  expect(instruction).not.toContain('吃火锅');
  expect(instruction).not.toContain(item.userNote);
});

function makeVoiceSession(
  id: string,
  createdAt: string,
  durationSec: number,
  prosody: VoiceSession['prosody'] = null,
  overrides: Partial<VoiceSession> = {}
): VoiceSession {
  return {
    id,
    voiceMode: 'kb_rag',
    transport: 'gemini_live',
    endpointId: 'gemini-live',
    loadedKnowledgeIds: [],
    citedKnowledgeIds: [],
    durationSec,
    prosody,
    transcript: [
      {
        role: 'user',
        text: '我想练习一段清晰温和的日常表达。',
        timestamp: createdAt,
      },
      {
        role: 'assistant',
        text: '好的，我们可以先从陈述客观事实开始练起。',
        timestamp: createdAt,
      },
    ],
    review: null,
    status: 'reviewed',
    isDemo: false,
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  };
}

describe('voiceSessionEngine', () => {
  describe('buildVoiceSystemInstruction', () => {
    it('omits userNote by default (allowUserNote=false) and only injects userNote when allowUserNote=true within <= 1500 chars', () => {
      const doc = makeKnowledge();

      // 默认关闭 allowUserNote：严禁拼接个人批注
      const defaultInst = buildVoiceSystemInstruction('doc_quiz', doc);
      expect(defaultInst.length).toBeLessThanOrEqual(
        MAX_DOC_QUIZ_INSTRUCTION_LENGTH
      );
      expect(defaultInst).toContain('kb-1');
      expect(defaultInst).toContain('非暴力沟通四要素');
      expect(defaultInst).not.toContain('和室友讨论卫生分工时特别好用');
      expect(defaultInst).not.toContain('用户个人批注：');
      expect(defaultInst).toContain('update_mastery');

      // 显式开启 allowUserNote=true：允许拼接个人批注且受总长上限保护
      const allowedInst = buildVoiceSystemInstruction('doc_quiz', doc, true);
      expect(allowedInst.length).toBeLessThanOrEqual(
        MAX_DOC_QUIZ_INSTRUCTION_LENGTH
      );
      expect(allowedInst).toContain('用户个人批注：');
      expect(allowedInst).toContain('和室友讨论卫生分工时特别好用');
    });

    it('strictly caps doc_quiz instruction at <= 1500 chars even with massive coreMechanism and userNote when allowUserNote=true', () => {
      const hugeDoc = makeKnowledge({
        coreMechanism: '深度核心心理学机制分析。'.repeat(250),
        userNote: '这是我非常详细的个人实战复盘批注。'.repeat(200),
      });
      const defaultInst = buildVoiceSystemInstruction('doc_quiz', hugeDoc);
      expect(defaultInst.length).toBeLessThanOrEqual(
        MAX_DOC_QUIZ_INSTRUCTION_LENGTH
      );
      expect(defaultInst).not.toContain('用户个人批注：');
      expect(defaultInst).not.toContain('个人实战复盘批注');

      const instruction = buildVoiceSystemInstruction('doc_quiz', hugeDoc, true);
      expect(instruction.length).toBeLessThanOrEqual(
        MAX_DOC_QUIZ_INSTRUCTION_LENGTH
      );
      expect(instruction).toContain('用户个人批注：');
      expect(instruction).toContain('核心机制：');
    });

    it('strips localOnly cards completely on online transports across all modes while allowing them on device_speech', () => {
      const localCard = makeKnowledge({
        id: 'kb-local-secret',
        title: '私密家庭财务沟通复盘',
        summary: '绝密本机摘要内容',
        coreMechanism: '绝密本机机制分析',
        mantra: '绝密本机口诀',
        userNote: '绝密本机批注',
        localOnly: true,
      });

      for (const mode of ['doc_quiz', 'kb_rag', 'free_talk'] as const) {
        const onlineInst = buildVoiceSystemInstruction(mode, [localCard], true, {
          transport: 'gemini_live',
        });
        expect(onlineInst).not.toContain(localCard.title);
        expect(onlineInst).not.toContain(localCard.summary);
        expect(onlineInst).not.toContain(localCard.coreMechanism);
        expect(onlineInst).not.toContain(localCard.mantra);
        expect(onlineInst).not.toContain(localCard.userNote);
      }

      const offlineInst = buildVoiceSystemInstruction(
        'doc_quiz',
        [localCard],
        false,
        { transport: 'device_speech' }
      );
      expect(offlineInst).toContain(localCard.title);
      expect(offlineInst).not.toContain(localCard.userNote);
    });

    it('injects role rules and tool instructions in kb_rag mode, and conversational rules in free_talk', () => {
      const ragInst = buildVoiceSystemInstruction('kb_rag', null);
      expect(ragInst).toContain('search_knowledge_base');
      expect(ragInst).toContain('update_mastery');
      expect(ragInst).toContain('PUA');

      const freeInst = buildVoiceSystemInstruction('free_talk');
      expect(freeInst).toContain('free_talk');
      expect(freeInst).toContain('打断');
    });

    it('injects all 6 conversation topics and live coaching tips while strictly preserving allowUserNote=false and localOnly privacy fences', () => {
      expect(VOICE_CONVERSATION_TOPICS.map((t) => t.id)).toEqual([
        'free_chat',
        'icebreaker',
        'dating_coffee',
        'work_prep',
        'gentle_refusal',
        'comfort_empathy',
      ]);

      for (const topic of VOICE_CONVERSATION_TOPICS) {
        expect(topic.title.length).toBeGreaterThan(0);
        expect(topic.shortLabel.length).toBeGreaterThan(0);
        expect(topic.openingPrompt.length).toBeGreaterThan(0);
        expect(topic.coachingFocus.length).toBeGreaterThan(0);
      }

      const datingInst = buildVoiceSystemInstruction('free_talk', null, false, {
        topicId: 'dating_coffee',
        enableLiveCoachingTips: true,
      });
      expect(datingInst).toContain('ID=dating_coffee');
      expect(datingInst).toContain('约会/见面聊天');
      expect(datingInst).toContain('[教练提示：');

      const disabledTipInst = buildVoiceSystemInstruction(
        'free_talk',
        null,
        false,
        {
          topicId: 'work_prep',
          enableLiveCoachingTips: false,
        }
      );
      expect(disabledTipInst).toContain('ID=work_prep');
      expect(disabledTipInst).toContain('职场汇报表达');
      expect(disabledTipInst).not.toContain('[教练提示：');

      // 隐私红线：开启主题与实时纠偏后，doc_quiz 依然默认不泄露 userNote，且在线过滤 localOnly 卡片
      const privateCard = makeKnowledge({
        id: 'kb-private-check',
        userNote: '绝不外泄的个人日记批注',
        localOnly: true,
      });
      const onlineInst = buildVoiceSystemInstruction(
        'doc_quiz',
        [privateCard],
        true,
        {
          transport: 'gemini_live',
          topicId: 'gentle_refusal',
          enableLiveCoachingTips: true,
        }
      );
      expect(onlineInst.length).toBeLessThanOrEqual(
        MAX_DOC_QUIZ_INSTRUCTION_LENGTH
      );
      expect(onlineInst).not.toContain(privateCard.title);
      expect(onlineInst).not.toContain(privateCard.userNote);

      const defaultNoteDoc = makeKnowledge({
        userNote: '默认关闭时不可出现的个人批注',
      });
      const docWithTopic = buildVoiceSystemInstruction(
        'doc_quiz',
        [defaultNoteDoc],
        false,
        {
          transport: 'gemini_live',
          topicId: 'comfort_empathy',
          enableLiveCoachingTips: true,
        }
      );
      expect(docWithTopic.length).toBeLessThanOrEqual(
        MAX_DOC_QUIZ_INSTRUCTION_LENGTH
      );
      expect(docWithTopic).toContain('ID=comfort_empathy');
      expect(docWithTopic).toContain('[教练提示：');
      expect(docWithTopic).not.toContain('默认关闭时不可出现的个人批注');
    });
  });

  describe('splitCoachingTipFromText', () => {
    it('splits [教练提示：...], 【实时小提示】... and 【教练提示】... cleanly from natural replies', () => {
      const res1 = splitCoachingTipFromText(
        '这家咖啡馆光线确实很舒服，你平时也爱来这边吗？\n[教练提示：语气很松弛，句尾停顿半拍会更从容。]'
      );
      expect(res1).toEqual({
        spokenReply: '这家咖啡馆光线确实很舒服，你平时也爱来这边吗？',
        coachingTip: '语气很松弛，句尾停顿半拍会更从容。',
      });

      const res2 = splitCoachingTipFromText(
        '听起来你今天确实累坏了，先歇口气吧。【实时小提示】刚才有点急着给方案，先复述对方感受会更暖心。'
      );
      expect(res2).toEqual({
        spokenReply: '听起来你今天确实累坏了，先歇口气吧。',
        coachingTip: '刚才有点急着给方案，先复述对方感受会更暖心。',
      });

      const res3 = splitCoachingTipFromText(
        '好呀，那我明天上午把初稿发你。\n【教练提示】先肯定对方辛苦再说边界，表达很得体。'
      );
      expect(res3).toEqual({
        spokenReply: '好呀，那我明天上午把初稿发你。',
        coachingTip: '先肯定对方辛苦再说边界，表达很得体。',
      });

      const plain = splitCoachingTipFromText('  今天天气真不错，下班一起走走吧！  ');
      expect(plain).toEqual({
        spokenReply: '今天天气真不错，下班一起走走吧！',
        coachingTip: null,
      });

      const withLongTip = splitCoachingTipFromText(
        `没问题。[教练提示：${'很长的建议'.repeat(120)}]`
      );
      expect(withLongTip.spokenReply).toBe('没问题。');
      expect(withLongTip.coachingTip!.length).toBeLessThanOrEqual(400);
      expect(() =>
        VoiceTranscriptEntrySchema.parse({
          role: 'assistant',
          text: withLongTip.spokenReply,
          coachingTip: withLongTip.coachingTip ?? undefined,
        })
      ).not.toThrow();
    });
  });

  describe('resolveVoiceRoutingDecision', () => {
    const geminiTextEndpoint: EndpointConfig = {
      id: 'ep-gemini-text-only',
      providerId: 'gemini',
      name: 'Google Gemini 文字端点',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: 'gemini-2.5-flash',
      requiresApiKey: true,
      isActive: true,
      capabilities: ['text', 'gemini_live', 'turn_audio'],
      updatedAt: NOW,
    };

    const deepseekEndpoint: EndpointConfig = {
      id: 'ep-deepseek',
      providerId: 'deepseek',
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      requiresApiKey: true,
      isActive: true,
      capabilities: ['text'],
      updatedAt: NOW,
    };

    const geminiVoiceEndpoint: EndpointConfig = {
      id: 'ep-gemini-voice',
      providerId: 'gemini-live',
      name: 'Google Gemini Live',
      baseUrl: 'https://generativelanguage.googleapis.com',
      wsBaseUrl:
        'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
      model: 'gemini-live-2.5-flash',
      requiresApiKey: true,
      isActive: false,
      capabilities: ['text', 'gemini_live', 'turn_audio'],
      updatedAt: NOW,
    };

    it('never borrows unbound text Gemini endpoint: auto falls back to device_speech, explicit online blocks with VOICE_ENDPOINT_UNCONFIGURED', () => {
      const autoDecision = resolveVoiceRoutingDecision({
        voicePreferences: { channel: 'auto', voiceEndpointId: null },
        voiceEndpoint: null,
        voiceEndpointHasApiKey: false,
        textEndpoint: geminiTextEndpoint,
        platform: 'web',
      });
      expect(autoDecision.effectiveTransport).toBe('device_speech');
      expect(autoDecision.selectedEndpoint).toBeNull();
      expect(autoDecision.canStartOnline).toBe(false);
      expect(autoDecision.blockedCode).toBeNull();

      const explicitLive = resolveVoiceRoutingDecision({
        requestedChannel: 'gemini_live',
        voicePreferences: { channel: 'auto', voiceEndpointId: null },
        voiceEndpoint: null,
        voiceEndpointHasApiKey: false,
        textEndpoint: geminiTextEndpoint,
        platform: 'web',
      });
      expect(explicitLive.canStartOnline).toBe(false);
      expect(explicitLive.selectedEndpoint).toBeNull();
      expect(explicitLive.blockedCode).toBe('VOICE_ENDPOINT_UNCONFIGURED');
    });

    it('blocks incompatible bound voice endpoint with VOICE_ENDPOINT_MISMATCH and routes ready bound endpoint by platform', () => {
      const mismatch = resolveVoiceRoutingDecision({
        requestedChannel: 'gemini_live',
        voiceEndpoint: deepseekEndpoint,
        voiceEndpointHasApiKey: true,
        platform: 'web',
      });
      expect(mismatch.canStartOnline).toBe(false);
      expect(mismatch.blockedCode).toBe('VOICE_ENDPOINT_MISMATCH');

      const webReady = resolveVoiceRoutingDecision({
        voicePreferences: { channel: 'auto', voiceEndpointId: geminiVoiceEndpoint.id },
        voiceEndpoint: geminiVoiceEndpoint,
        voiceEndpointHasApiKey: true,
        platform: 'web',
      });
      expect(webReady.canStartOnline).toBe(true);
      expect(webReady.effectiveTransport).toBe('gemini_live');
      expect(webReady.selectedEndpoint?.id).toBe(geminiVoiceEndpoint.id);

      const iosReady = resolveVoiceRoutingDecision({
        voicePreferences: { channel: 'auto', voiceEndpointId: geminiVoiceEndpoint.id },
        voiceEndpoint: geminiVoiceEndpoint,
        voiceEndpointHasApiKey: true,
        platform: 'ios',
      });
      expect(iosReady.canStartOnline).toBe(true);
      expect(iosReady.effectiveTransport).toBe('turn_audio');
      expect(iosReady.selectedEndpoint?.id).toBe(geminiVoiceEndpoint.id);
    });
  });

  describe('getVoiceToolDeclarations', () => {
    it('declares search_knowledge_base and update_mastery matching strict Zod schemas', () => {
      const tools = getVoiceToolDeclarations();
      expect(tools.map((t) => t.name)).toEqual([
        'search_knowledge_base',
        'update_mastery',
      ]);

      const searchTool = tools[0]!;
      expect(searchTool.parameters.required).toEqual(['query']);
      expect(
        SearchKnowledgeToolArgsSchema.safeParse({ query: '非暴力沟通', limit: 3 })
          .success
      ).toBe(true);

      const masteryTool = tools[1]!;
      expect(masteryTool.parameters.required).toEqual([
        'knowledge_id',
        'mastery',
      ]);
      const props = masteryTool.parameters.properties as Record<
        string,
        Record<string, unknown>
      >;
      expect(props.mastery?.enum).toEqual([...MASTERY_LEVELS]);
      expect(
        UpdateMasteryToolArgsSchema.safeParse({
          knowledge_id: 'kb-1',
          mastery: 'mastered',
        }).success
      ).toBe(true);
    });
  });

  describe('aggregateSpeakingTrend', () => {
    it('aggregates 7-day daily minutes, totals, avg WPM, and relaxation delta while excluding out-of-window sessions', () => {
      const localIso = (year: number, month: number, day: number, hour: number) =>
        new Date(year, month - 1, day, hour, 0, 0).toISOString();

      const sessions: VoiceSession[] = [
        // Older than 7 days (2026-12-08 when today is 2026-12-15 -> window is 12-09..12-15) -> excluded
        makeVoiceSession('vs-old', localIso(2026, 12, 8, 12), 600, {
          wordsPerMin: 250,
          pauseNote: '偏快',
          fillerCount: 5,
          relaxationScore: 1,
        }),
        // Future session -> excluded
        makeVoiceSession('vs-future', localIso(2026, 12, 16, 12), 300),
        // Day 0 (2026-12-09): 90s = 1.5m
        makeVoiceSession('vs-1', localIso(2026, 12, 9, 10), 90, {
          wordsPerMin: 190,
          pauseNote: '略急促',
          fillerCount: 4,
          relaxationScore: 3.0,
        }),
        // Day 6 (2026-12-15): two sessions (120s + 60s = 180s = 3.0m)
        makeVoiceSession('vs-2', localIso(2026, 12, 15, 10), 120, {
          wordsPerMin: 170,
          pauseNote: '停顿自然',
          fillerCount: 1,
          relaxationScore: 4.4,
        }),
        makeVoiceSession('vs-3', localIso(2026, 12, 15, 21), 60, null),
      ];

      const summary = aggregateSpeakingTrend(sessions, '2026-12-15');
      expect(summary.dates).toEqual([
        '2026-12-09',
        '2026-12-10',
        '2026-12-11',
        '2026-12-12',
        '2026-12-13',
        '2026-12-14',
        '2026-12-15',
      ]);
      expect(summary.dailyMinutes).toEqual([1.5, 0, 0, 0, 0, 0, 3]);
      expect(summary.totalMinutes).toBe(4.5);
      expect(summary.sessionCount).toBe(3);
      expect(summary.avgWordsPerMin).toBe(180);
      expect(summary.avgRelaxationScore).toBe(3.7);
      expect(summary.relaxationDelta).toBe(1.4);
    });

    it('buckets local 01:00 AM 65s voice session into today (not previous UTC day) and excludes demo & 0-user-speech empty sessions', () => {
      // 本地凌晨 01:00（东八区对应前一日 17:00:00.000Z）的 65 秒真实开口练习
      const localOneAm = new Date(2026, 11, 17, 1, 0, 0);
      const localOneAmIso = localOneAm.toISOString();
      expect(toLocalDateString(localOneAm)).toBe('2026-12-17');
      if (localOneAm.getTimezoneOffset() === -480) {
        expect(localOneAmIso).toBe('2026-12-16T17:00:00.000Z');
      }

      const realEarlyMorning = makeVoiceSession('vs-1am-real', localOneAmIso, 65);
      const emptyNoSpeech = makeVoiceSession('vs-empty', localOneAmIso, 120, null, {
        transcript: [],
      });
      const assistantOnly = makeVoiceSession('vs-assistant-only', localOneAmIso, 90, null, {
        transcript: [{ role: 'assistant', text: '随时可以开口说说今天想练什么' }],
      });
      const placeholderOnly = makeVoiceSession('vs-placeholder', localOneAmIso, 80, null, {
        transcript: [{ role: 'user', text: '（语音发言）' }],
      });
      const demoSession = makeVoiceSession('vs-demo', localOneAmIso, 180, null, {
        isDemo: true,
      });

      expect(hasRealUserSpeech(realEarlyMorning)).toBe(true);
      expect(hasRealUserSpeech(emptyNoSpeech)).toBe(false);
      expect(hasRealUserSpeech(assistantOnly)).toBe(false);
      expect(hasRealUserSpeech(placeholderOnly)).toBe(false);
      expect(hasRealUserSpeech(demoSession)).toBe(false);

      const summary = aggregateSpeakingTrend(
        [
          realEarlyMorning,
          emptyNoSpeech,
          assistantOnly,
          placeholderOnly,
          demoSession,
        ],
        '2026-12-17'
      );

      // 65s = 1.1m 必须准确归入当天 2026-12-17（末项 index 6），前一天（index 5）必须为 0
      expect(summary.dates[6]).toBe('2026-12-17');
      expect(summary.dailyMinutes).toEqual([0, 0, 0, 0, 0, 0, 1.1]);
      expect(summary.totalMinutes).toBe(1.1);
      expect(summary.sessionCount).toBe(1);
    });

    it('returns zeroed minutes and null prosody metrics when no valid sessions exist', () => {
      const empty = aggregateSpeakingTrend([], '2026-12-15');
      expect(empty.dailyMinutes).toEqual([0, 0, 0, 0, 0, 0, 0]);
      expect(empty.totalMinutes).toBe(0);
      expect(empty.sessionCount).toBe(0);
      expect(empty.avgWordsPerMin).toBeNull();
      expect(empty.avgRelaxationScore).toBeNull();
      expect(empty.relaxationDelta).toBeNull();
    });
  });

  describe('buildWeeklyGrowthReport', () => {
    it('summarizes 7-day practice count, valid speaking minutes, fastest-growing & weakest dimensions, and next-week suggestions', () => {
      const localDayIso = (day: number, hour = 10) =>
        new Date(2026, 11, day, hour, 0, 0).toISOString();

      const checkins: DailyCheckin[] = [
        {
          date: '2026-12-16',
          mood: 4,
          tasks: {
            energy: { completed: true, dimension: 'sunshine' },
            action: { completed: true, dimension: 'empathy' },
            gratitude: { completed: false, dimension: 'sunshine' },
            shownActionIds: [],
          },
          goodThings: [],
          updatedAt: localDayIso(16),
        },
        {
          date: '2026-12-17',
          mood: 5,
          tasks: {
            energy: { completed: true, dimension: 'sunshine' },
            action: { completed: false, dimension: 'care' },
            gratitude: { completed: true, dimension: 'sunshine' },
            shownActionIds: [],
          },
          goodThings: ['和朋友轻松聊了半小时'],
          updatedAt: localDayIso(17),
        },
      ];

      const voiceSessions: VoiceSession[] = [
        makeVoiceSession('vs-valid', localDayIso(17, 1), 120, {
          wordsPerMin: 175,
          pauseNote: '平稳',
          fillerCount: 1,
          relaxationScore: 4.3,
        }),
        makeVoiceSession('vs-zero-speech', localDayIso(17, 2), 300, null, {
          transcript: [],
        }),
        makeVoiceSession('vs-demo', localDayIso(17, 3), 240, null, {
          isDemo: true,
        }),
      ];

      const knowledgeItems: KnowledgeItem[] = [
        makeKnowledge({
          id: 'kb-empathy-1',
          dimension: 'empathy',
          mastery: 'mastered',
          reviewCount: 2,
          lastReviewedDate: '2026-12-17',
        }),
        makeKnowledge({
          id: 'kb-empathy-2',
          dimension: 'empathy',
          mastery: 'learning',
          reviewCount: 1,
          lastReviewedDate: '2026-12-15',
        }),
      ];

      const xpTotals: DimensionXpTotals = {
        sunshine: 40,
        expression: 30,
        empathy: 90,
        cognition: 25,
        charm: 15,
        care: 0,
      };

      const report = buildWeeklyGrowthReport({
        checkins,
        voiceSessions,
        knowledgeItems,
        xpTotals,
        today: '2026-12-17',
      });

      expect(report.windowStartDate).toBe('2026-12-11');
      expect(report.windowEndDate).toBe('2026-12-17');
      expect(report.activeCheckinDays).toBe(2);
      expect(report.voiceSessionCount).toBe(1);
      expect(report.speakingMinutes).toBe(2);
      expect(report.reviewedKnowledgeCount).toBe(2);
      // 4 completed checkin tasks + 1 valid voice session + 2 reviewed cards = 7
      expect(report.practiceCount).toBe(7);
      expect(report.fastestGrowingDimension?.dimension).toBe('empathy');
      expect(report.weakestDimension.dimension).toBe('care');
      expect(report.nextWeekSuggestions.length).toBeGreaterThanOrEqual(2);
      expect(report.nextWeekSuggestions[0]).toContain('用心照顾');
      expect(report.headline).toContain('7 次');
    });

    it('sanitizes PII inside online doc_quiz buildVoiceSystemInstruction', () => {
      const piiDoc = makeKnowledge({
        title: '和 13800138000 的沟通记录',
        summary: '邮箱 test@example.com 的反馈',
        mantra: '不要泄漏 11010519900307123X',
        userNote: '私密批注 13911112222',
      });
      const inst = buildVoiceSystemInstruction('doc_quiz', piiDoc, true, {
        transport: 'gemini_live',
      });
      expect(inst).not.toContain('13800138000');
      expect(inst).not.toContain('test@example.com');
      expect(inst).not.toContain('11010519900307123X');
      expect(inst).not.toContain('13911112222');
    });
  });
});
