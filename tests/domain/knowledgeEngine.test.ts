import { describe, expect, it } from 'vitest';
import {
  DECK_META_HISTORY_KEY,
  DECK_ORDER_HISTORY_KEY,
  DECK_SEEN_HISTORY_KEY,
  DYNAMIC_QUIZ_MODES,
  KnowledgeDraftSchema,
  QUIZ_EVAL_LIMITS,
  advanceMastery,
  buildDailyStudyQueue,
  buildKnowledgeCardPromptContext,
  clampTextForSchema,
  computeContentHash,
  detectHostileOrBlamingExpression,
  distillKnowledgeOffline,
  evaluateOpenAnswerOffline,
  extractKnowledgeDraftOffline,
  generateDynamicQuizQuestion,
  getEffectiveMastery,
  isDueForReview,
  pickDailyStudyQueue,
  redactSensitiveText,
  resolveDailyStudyQueueWithDeckState,
  resolvePrimaryQuizTypeForCard,
  sanitizeTextForExternal,
  searchKnowledge,
  serializeDeckMeta,
  splitDocumentIntoSections,
  type DimensionXpTotals,
  type KnowledgeItem,
  type RadarScores,
} from '../../src/domain';
import {
  TEST_SAMPLE_KNOWLEDGE_ITEMS as BUILTIN_KNOWLEDGE_BASE,
  TEST_SAMPLE_QUIZ_BANK as AI_QUIZ_BANK,
} from '../helpers/sampleBooks';

const NOW = '2026-12-15T10:00:00.000Z';

function makeKb(
  id: string,
  overrides: Partial<KnowledgeItem> = {}
): KnowledgeItem {
  return {
    id,
    title: '非暴力沟通四要素',
    dimension: 'empathy',
    source: 'builtin',
    sourceLabel: '内置精华 · 非暴力沟通',
    summary: '用观察、感受、需要、请求替代指责。',
    coreMechanism: '陈述客观观察与真实感受能够显著降低对方防御心理。',
    commonPitfall: '把评判伪装成感受，例如说我觉得你根本不在乎。',
    mantra: '先说看见的事实，再说心里的感受。',
    exampleDialogue: '昨晚消息没回我有点担心，下次忙的时候回个晚点聊就好。',
    userNote: '',
    mastery: 'new',
    nextReviewAt: null,
    reviewCount: 0,
    bookmarked: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('knowledgeEngine', () => {
  describe('searchKnowledge', () => {
    const library: KnowledgeItem[] = [
      makeKb('kb-nvc', {
        title: '非暴力沟通四要素',
        dimension: 'empathy',
        mantra: '先说看见的事实，再说心里的感受。',
        coreMechanism: '观察、感受、需要、请求四步表达结构。',
      }),
      makeKb('kb-prep', {
        title: 'PREP 结构化表达',
        dimension: 'expression',
        summary: '结论先行、理由支撑、案例佐证、重申结论。',
        mantra: '先抛观点，再用一例一理收尾。',
        coreMechanism: 'PREP (Point-Reason-Example-Point) 适合职场汇报与即兴发言。',
      }),
      makeKb('kb-praise', {
        title: '具体细节夸赞法',
        dimension: 'charm',
        summary: '夸赞对方的选择与品味而非空泛颜值。',
        mantra: '看见细节，再说出它带来的感受。',
        coreMechanism: '具体细节能让对方感受到被真正留意，也能顺带提到非暴力沟通式的温和语气。',
        userNote: '约会喝手冲咖啡时夸她挑豆子的眼光很准。',
      }),
    ];

    it('ranks title & mantra matches higher than body-only mentions', () => {
      const hits = searchKnowledge(library, '非暴力沟通', 3);
      expect(hits.length).toBeGreaterThanOrEqual(1);
      expect(hits[0]!.item.id).toBe('kb-nvc');
      if (hits.length > 1) {
        expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
      }
      expect(hits[0]!.matchedFields).toContain('title');
    });

    it('matches English acronyms and personal userNote annotations', () => {
      const prepHits = searchKnowledge(library, 'PREP 职场汇报', 2);
      expect(prepHits[0]!.item.id).toBe('kb-prep');

      const noteHits = searchKnowledge(library, '手冲咖啡 挑豆子', 2);
      expect(noteHits[0]!.item.id).toBe('kb-praise');
      expect(noteHits[0]!.matchedFields).toContain('userNote');
    });

    it('returns empty array for unrelated or blank queries and respects topK', () => {
      expect(searchKnowledge(library, '   ')).toEqual([]);
      expect(searchKnowledge(library, '量子力学火箭推进器')).toEqual([]);
      expect(searchKnowledge(library, '感受 表达', 1)).toHaveLength(1);
    });
  });

  describe('advanceMastery & isDueForReview & getEffectiveMastery', () => {
    it('follows full Ebbinghaus interval ladder 1d -> 3d -> 7d -> 14d -> 30d and resets on quiz_fail', () => {
      const kb0 = makeKb('kb-1', {
        mastery: 'new',
        nextReviewAt: null,
        reviewCount: 0,
      });

      // new -> read -> learning (+1d)
      const kbRead = advanceMastery(kb0, 'read', '2026-12-15');
      expect(kb0.mastery).toBe('new'); // immutable
      expect(kbRead.mastery).toBe('learning');
      expect(kbRead.nextReviewAt).toBe('2026-12-16');
      expect(kbRead.reviewCount).toBe(0);

      // Not due before 12-16, due on 12-16
      expect(isDueForReview(kbRead, '2026-12-15')).toBe(false);
      expect(isDueForReview(kbRead, '2026-12-16')).toBe(true);
      expect(getEffectiveMastery(kbRead, '2026-12-16')).toBe('review');

      // 1st quiz_pass -> mastered (+3d)
      const pass1 = advanceMastery(kbRead, 'quiz_pass', '2026-12-16');
      expect(pass1.mastery).toBe('mastered');
      expect(pass1.reviewCount).toBe(1);
      expect(pass1.nextReviewAt).toBe('2026-12-19');

      // 2nd quiz_pass -> +7d
      const pass2 = advanceMastery(pass1, 'quiz_pass', '2026-12-19');
      expect(pass2.reviewCount).toBe(2);
      expect(pass2.nextReviewAt).toBe('2026-12-26');

      // 3rd quiz_pass -> +14d (crosses into 2027!)
      const pass3 = advanceMastery(pass2, 'quiz_pass', '2026-12-26');
      expect(pass3.reviewCount).toBe(3);
      expect(pass3.nextReviewAt).toBe('2027-01-09');

      // 4th quiz_pass -> +30d
      const pass4 = advanceMastery(pass3, 'quiz_pass', '2027-01-09');
      expect(pass4.reviewCount).toBe(4);
      expect(pass4.nextReviewAt).toBe('2027-02-08');

      // 5th quiz_pass -> capped at +30d
      const pass5 = advanceMastery(pass4, 'quiz_pass', '2027-02-08');
      expect(pass5.reviewCount).toBe(5);
      expect(pass5.nextReviewAt).toBe('2027-03-10');

      // quiz_fail -> resets to learning (+1d, reviewCount 0)
      const failed = advanceMastery(pass5, 'quiz_fail', '2027-03-10');
      expect(failed.mastery).toBe('learning');
      expect(failed.reviewCount).toBe(0);
      expect(failed.nextReviewAt).toBe('2027-03-11');
    });
  });

  describe('pickDailyStudyQueue', () => {
    const scores: RadarScores = {
      sunshine: 75,
      expression: 60,
      empathy: 55,
      cognition: 45,
      charm: 10,
      care: 20,
    };

    it('picks 1 new item from weakest 2 dimensions and 1 most-overdue review item with readable reasons', () => {
      const items: KnowledgeItem[] = [
        makeKb('kb-new-sun', { dimension: 'sunshine', mastery: 'new' }),
        makeKb('kb-new-charm', { dimension: 'charm', mastery: 'new' }),
        makeKb('kb-due-1', {
          dimension: 'empathy',
          mastery: 'learning',
          nextReviewAt: '2026-12-15',
        }),
        makeKb('kb-due-overdue', {
          dimension: 'expression',
          mastery: 'mastered',
          nextReviewAt: '2026-12-12',
          reviewCount: 1,
        }),
        makeKb('kb-future', {
          dimension: 'care',
          mastery: 'mastered',
          nextReviewAt: '2026-12-20',
          reviewCount: 1,
        }),
      ];

      const queue = pickDailyStudyQueue(items, scores, '2026-12-15');
      expect(queue).toHaveLength(2);
      expect(queue[0]!.kind).toBe('new');
      expect(queue[0]!.item.id).toBe('kb-new-charm');
      expect(queue[0]!.reason).toContain('魅力互动');

      expect(queue[1]!.kind).toBe('review');
      expect(queue[1]!.item.id).toBe('kb-due-overdue');
      expect(queue[1]!.reason).toContain('3 天');
    });
  });

  describe('extractKnowledgeDraftOffline', () => {
    it('extracts structured draft from raw notes and always passes KnowledgeDraftSchema', () => {
      const raw = [
        '# 边界感沟通笔记',
        '- 核心原则：温和而坚定地表达底线，不对他人情绪过度揽责。',
        '- 误区：为了怕对方不开心而勉强答应，事后又积累委屈。',
        '- 示例：「这周我手头排得太满了，实在接不下这个任务，下周三以后可以再看。」',
      ].join('\n');

      const draft = extractKnowledgeDraftOffline('温和拒绝术', 'empathy', raw);
      expect(KnowledgeDraftSchema.safeParse(draft).success).toBe(true);
      expect(draft.title).toBe('温和拒绝术');
      expect(draft.dimension).toBe('empathy');
      expect(draft.commonPitfall).toContain('误区');
      expect(draft.exampleDialogue).toContain('这周我手头排得太满了');
    });

    it('truncates excessively long raw notes safely within schema bounds and rejects empty text', () => {
      const huge = '这是一段很长的沟通思考感悟。'.repeat(400);
      const draft = extractKnowledgeDraftOffline('', 'cognition', huge);
      expect(KnowledgeDraftSchema.safeParse(draft).success).toBe(true);
      expect(draft.coreMechanism.length).toBeLessThanOrEqual(2000);
      expect(draft.title.length).toBeLessThanOrEqual(120);

      expect(() =>
        extractKnowledgeDraftOffline('空笔记', 'cognition', '   \n  ')
      ).toThrow();
    });
  });

  describe('computeContentHash, splitDocumentIntoSections & distillKnowledgeOffline', () => {
    it('computes whitespace-normalized deterministic contentHash', () => {
      const h1 = computeContentHash('第一行  内容\r\n\n第二行\t内容 ');
      const h2 = computeContentHash('第一行 内容 第二行 内容');
      const h3 = computeContentHash('第一行 内容 第三行 内容');
      expect(h1).toBe(h2);
      expect(h1).not.toBe(h3);
      expect(h1).toMatch(/^[0-9a-f]{64}$/);
    });

    it('splits multi-chapter books by Markdown/Chinese headings without dropping any tail content', () => {
      const tailKeyword = '尾章独有暗语翡翠灯塔九号';
      const book = [
        '# 第一章 倾听的底层原理',
        '倾听不是等待轮到自己发言，而是先接住对方的情绪信号。'.repeat(12),
        '',
        '## 第二章 温和而坚定的边界',
        '课题分离帮助我们区分什么是自己的责任，什么是对方的节奏。'.repeat(12),
        '',
        '第三章 长期关系的日常维护',
        '真正的照顾藏在平时记下的小偏好里，而不是宏大的口号。'.repeat(12),
        `收尾补充：${tailKeyword}。`,
      ].join('\n');

      const sections = splitDocumentIntoSections('高情商沟通手册', book, 1800);
      expect(sections.length).toBe(3);
      expect(sections[0]!.sectionTitle).toContain('第一章');
      expect(sections[1]!.sectionTitle).toContain('第二章');
      expect(sections[2]!.sectionTitle).toContain('第三章');
      expect(sections[2]!.rawSourceText).toContain(tailKeyword);
      expect(sections.map((s) => s.sectionIndex)).toEqual([0, 1, 2]);
    });

    it('preserves full 2400+ char rawSourceText in distillKnowledgeOffline and hits tail keywords in searchKnowledge', () => {
      const tailUnique = '深海蓝鲸观星台独有暗号';
      const longNote =
        '先说看见的事实，再说心里的感受，最后提具体的小请求。'.repeat(95) +
        `\n最终实战复盘结论：${tailUnique}。`;
      expect(longNote.length).toBeGreaterThan(2200);

      const distilled = distillKnowledgeOffline('长文深度笔记', 'empathy', longNote);
      expect(distilled.rawSourceText).toBe(longNote);
      expect(distilled.rawSourceText).toContain(tailUnique);
      expect(distilled.contentHash).toBe(computeContentHash(longNote));

      const card = makeKb('kb-long-user', {
        source: 'user',
        title: distilled.title,
        summary: distilled.summary,
        coreMechanism: distilled.coreMechanism,
        rawSourceText: distilled.rawSourceText,
        sectionTitle: '长文深度笔记 · 完整章节',
      });

      const hits = searchKnowledge([card], tailUnique, 3);
      expect(hits).toHaveLength(1);
      expect(hits[0]!.item.id).toBe('kb-long-user');
      expect(hits[0]!.matchedFields).toContain('rawSourceText');

      const sectionHits = searchKnowledge([card], '完整章节', 3);
      expect(sectionHits).toHaveLength(1);
      expect(sectionHits[0]!.matchedFields).toContain('sectionTitle');
    });
  });

  describe('evaluateOpenAnswerOffline (anti-cheat & alignment)', () => {
    const nvcItem = makeKb('kb-nvc', {
      title: '非暴力沟通四要素',
      summary: '用观察、感受、需要、请求替代指责与贴标签。',
      mantra: '先说看见的事实，再说心里的感受，最后提具体的小请求。',
      coreMechanism:
        '客观观察事实、坦诚表达自身感受与具体低压力请求，可显著降低对方防御心理。',
    });

    it('rejects 18-digit strings, punctuation spam, repetitive chars, and off-topic text', () => {
      const spamAnswers = [
        '123456789012345678',
        '111111111111111111',
        '！！！！？？？？。。。。…………',
        '哈哈哈哈哈哈哈哈哈哈哈哈哈哈哈哈哈哈',
        '测试测试测试测试测试测试测试测试',
        '123456789012345678 事实感受请求',
        '今天天气真不错我中午去楼下吃了一碗热气腾腾的牛肉面',
      ];

      for (const bad of spamAnswers) {
        const res = evaluateOpenAnswerOffline(nvcItem, undefined, bad);
        expect(res.passed).toBe(false);
        expect(res.inconclusive).toBe(false);
        expect(res.source).toBe('offline_rule');
        expect(res.matchedPoints).toEqual([]);
      }
    });

    it('returns inconclusive=true for generic partial Chinese without enough alignment', () => {
      const res = evaluateOpenAnswerOffline(
        nvcItem,
        undefined,
        '我觉得平时说话要礼貌一点，多照顾一下感受会更好。'
      );
      expect(res.passed).toBe(false);
      expect(res.inconclusive).toBe(true);
      expect(res.source).toBe('offline_rule');
    });

    it('passes genuine aligned open answers', () => {
      const res = evaluateOpenAnswerOffline(
        nvcItem,
        {
          question: '请用非暴力沟通四要素回应好友再次临时改期',
          keyPoints: ['客观观察事实不指责', '表达自身真实感受', '提出具体小请求'],
        },
        '这周我们两次约好又临时改期，客观说我心里确实有点失落，希望能提前一天告诉我具体时间，我好重新安排。'
      );
      expect(res.passed).toBe(true);
      expect(res.inconclusive).toBe(false);
      expect(res.source).toBe('offline_rule');
      expect(res.matchedPoints.length).toBeGreaterThan(0);
    });

    it('rejects title-only restatements and verbatim copies of reference answers/examples', () => {
      const titleOnlyCases = [
        '非暴力沟通四要素',
        '非暴力沟通四要素。',
        '我觉得就是非暴力沟通四要素吧',
        '非暴力沟通四要素很重要',
      ];
      for (const ans of titleOnlyCases) {
        const res = evaluateOpenAnswerOffline(nvcItem, undefined, ans);
        expect(res.passed).toBe(false);
        expect(res.inconclusive).toBe(false);
        expect(res.highlight).toContain('仅复述知识点标题');
      }

      // 照抄口诀 / 示范话术 / 核心机制均应判为不通过
      for (const copied of [
        nvcItem.mantra,
        nvcItem.exampleDialogue,
        nvcItem.coreMechanism,
      ]) {
        const res = evaluateOpenAnswerOffline(nvcItem, undefined, copied);
        expect(res.passed).toBe(false);
        expect(res.inconclusive).toBe(false);
        expect(res.highlight).toContain('高度雷同');
      }

      // 照抄 12 张内置卡片默认开放题与 AI_QUIZ_BANK 全部开放题的参考答案均必须不通过
      const builtinItems: KnowledgeItem[] = BUILTIN_KNOWLEDGE_BASE.map((b) =>
        makeKb(b.id, {
          title: b.title,
          dimension: b.dimension,
          sourceLabel: b.sourceLabel,
          summary: b.summary,
          coreMechanism: b.coreMechanism,
          commonPitfall: b.commonPitfall,
          mantra: b.mantra,
          exampleDialogue: b.exampleDialogue,
        })
      );

      let defaultOpenCount = 0;
      for (const item of builtinItems) {
        const defaultQ = generateDynamicQuizQuestion(item, 0, 0);
        if (defaultQ.type === 'open' && defaultQ.sampleAnswer) {
          defaultOpenCount += 1;
          const res = evaluateOpenAnswerOffline(
            item,
            defaultQ,
            defaultQ.sampleAnswer
          );
          expect(res.passed).toBe(false);
          expect(res.inconclusive).toBe(false);
        }
      }
      expect(defaultOpenCount).toBeGreaterThanOrEqual(8);

      for (const bankQuiz of AI_QUIZ_BANK.filter((q) => q.type === 'open')) {
        const item = builtinItems.find((b) => b.id === bankQuiz.knowledgeId)!;
        const res = evaluateOpenAnswerOffline(
          item,
          bankQuiz,
          bankQuiz.sampleAnswer
        );
        expect(res.passed).toBe(false);
        expect(res.inconclusive).toBe(false);
      }
    });

    it('clamps 675-char single-paragraph note quiz sampleAnswer and evaluation within schema limits without truncating rawSourceText', () => {
      const unit =
        '在高压沟通过程里，先稳住呼吸节奏并区分客观观察与情绪揣测，能够显著减少对方防御心理。';
      const raw675 = (unit.repeat(20)).slice(0, 675);
      expect(raw675.length).toBe(675);

      const distilled = distillKnowledgeOffline('高压沟通长笔记', 'empathy', raw675);
      expect(distilled.rawSourceText.length).toBe(675);

      const longItem = makeKb('kb-675', {
        source: 'user',
        title: distilled.title,
        summary: distilled.summary,
        coreMechanism: distilled.coreMechanism,
        commonPitfall: distilled.commonPitfall,
        mantra: distilled.mantra,
        exampleDialogue: distilled.exampleDialogue,
        rawSourceText: distilled.rawSourceText,
      });

      const explainQ = generateDynamicQuizQuestion(longItem, 0, 0, 'explain');
      expect((explainQ.sampleAnswer ?? '').length).toBeLessThanOrEqual(420);

      const evalFail = evaluateOpenAnswerOffline(longItem, explainQ, '完全无关的一句测试话术啊');
      expect(evalFail.highlight.length).toBeLessThanOrEqual(QUIZ_EVAL_LIMITS.highlightMax);
      expect(evalFail.improved.length).toBeLessThanOrEqual(QUIZ_EVAL_LIMITS.improvedMax);

      const clamped = clampTextForSchema('第一句很完整。第二句也很完整。第三句超长内容。', 15);
      expect(clamped.length).toBeLessThanOrEqual(15);
      expect(clamped.endsWith('。')).toBe(true);
    });
  });

  describe('buildDailyStudyQueue (3-day dedup, stability, shuffle, no fake review)', () => {
    const xpZero: DimensionXpTotals = {
      sunshine: 0,
      expression: 0,
      empathy: 0,
      cognition: 0,
      charm: 0,
      care: 0,
    };

    it('never labels new items as review when no due review exists', () => {
      const onlyNew = [
        makeKb('kb-a', { dimension: 'charm', mastery: 'new', nextReviewAt: null }),
        makeKb('kb-b', { dimension: 'care', mastery: 'new', nextReviewAt: null }),
        makeKb('kb-c', {
          dimension: 'empathy',
          mastery: 'mastered',
          nextReviewAt: '2026-12-25',
        }),
      ];
      const queue = buildDailyStudyQueue({
        items: onlyNew,
        dimensionXp: xpZero,
        todayDate: '2026-12-15',
      });
      expect(queue).toHaveLength(1);
      expect(queue[0]!.kind).toBe('new');
      expect(queue.some((q) => q.kind === 'review')).toBe(false);
    });

    it('excludes recent 3-day recommended items, stays stable on same-day refresh, and swaps on shuffleSeed', () => {
      const items = [
        makeKb('kb-charm-1', { dimension: 'charm', mastery: 'new' }),
        makeKb('kb-charm-2', { dimension: 'charm', mastery: 'new' }),
        makeKb('kb-charm-3', { dimension: 'charm', mastery: 'new' }),
        makeKb('kb-charm-4', { dimension: 'charm', mastery: 'new' }),
      ];
      const dimXp: DimensionXpTotals = {
        sunshine: 50,
        expression: 50,
        empathy: 50,
        cognition: 50,
        charm: 0,
        care: 50,
      };
      const history: Record<string, string[]> = {
        '2026-12-12': ['kb-charm-1'],
        '2026-12-13': ['kb-charm-2'],
        '2026-12-14': ['kb-charm-3'],
      };

      // 近 3 天已推过 1/2/3，今天必定选中 4
      const q1 = buildDailyStudyQueue({
        items,
        dimensionXp: dimXp,
        todayDate: '2026-12-15',
        recentRecommendedHistory: history,
        shuffleSeed: 0,
      });
      expect(q1[0]!.item.id).toBe('kb-charm-4');

      // 当天刷新（即便 today 已写入 history['2026-12-15']）依然稳定返回 kb-charm-4
      const qRefresh = buildDailyStudyQueue({
        items,
        dimensionXp: dimXp,
        todayDate: '2026-12-15',
        recentRecommendedHistory: { ...history, '2026-12-15': ['kb-charm-4'] },
        shuffleSeed: 0,
      });
      expect(qRefresh[0]!.item.id).toBe('kb-charm-4');

      // 点击“换一篇”（shuffleSeed = 1）在候选池内立即换到不同卡片
      const qSwap = buildDailyStudyQueue({
        items: [
          makeKb('kb-charm-1', { dimension: 'charm', mastery: 'new' }),
          makeKb('kb-charm-2', { dimension: 'charm', mastery: 'new' }),
          makeKb('kb-charm-3', { dimension: 'charm', mastery: 'new' }),
        ],
        dimensionXp: dimXp,
        todayDate: '2026-12-15',
        shuffleSeed: 0,
      });
      const qSwapNext = buildDailyStudyQueue({
        items: [
          makeKb('kb-charm-1', { dimension: 'charm', mastery: 'new' }),
          makeKb('kb-charm-2', { dimension: 'charm', mastery: 'new' }),
          makeKb('kb-charm-3', { dimension: 'charm', mastery: 'new' }),
        ],
        dimensionXp: dimXp,
        todayDate: '2026-12-15',
        shuffleSeed: 1,
      });
      expect(qSwapNext[0]!.item.id).not.toBe(qSwap[0]!.item.id);

      // 若近 3 天已用完全部候选，逐步放宽到 2 天 -> 1 天，避免 12-14 刚看过的 kb-charm-3
      const allUsedHistory: Record<string, string[]> = {
        '2026-12-12': ['kb-charm-1', 'kb-charm-4'],
        '2026-12-13': ['kb-charm-2'],
        '2026-12-14': ['kb-charm-3'],
      };
      const qRelaxed = buildDailyStudyQueue({
        items,
        dimensionXp: dimXp,
        todayDate: '2026-12-15',
        recentRecommendedHistory: allUsedHistory,
      });
      // 放宽到 2 天后，12-12 的 kb-charm-1 / kb-charm-4 重新可用，绝不选昨天的 kb-charm-3
      expect(['kb-charm-1', 'kb-charm-4']).toContain(qRelaxed[0]!.item.id);
    });

    it('expands across dimensions before relaxing 3-day window when weakest dimension has only 1 card left', () => {
      const items: KnowledgeItem[] = [
        // 最弱维度 charm 仅剩 1 张未学卡
        makeKb('kb-charm-only', { dimension: 'charm', mastery: 'new' }),
        // 其他 5 个维度共 10 张未学卡
        makeKb('kb-care-1', { dimension: 'care', mastery: 'new' }),
        makeKb('kb-care-2', { dimension: 'care', mastery: 'new' }),
        makeKb('kb-empathy-1', { dimension: 'empathy', mastery: 'new' }),
        makeKb('kb-empathy-2', { dimension: 'empathy', mastery: 'new' }),
        makeKb('kb-expression-1', { dimension: 'expression', mastery: 'new' }),
        makeKb('kb-expression-2', { dimension: 'expression', mastery: 'new' }),
        makeKb('kb-cognition-1', { dimension: 'cognition', mastery: 'new' }),
        makeKb('kb-cognition-2', { dimension: 'cognition', mastery: 'new' }),
        makeKb('kb-sunshine-1', { dimension: 'sunshine', mastery: 'new' }),
        makeKb('kb-sunshine-2', { dimension: 'sunshine', mastery: 'new' }),
      ];

      const dimXp: DimensionXpTotals = {
        charm: 0,
        care: 20,
        empathy: 40,
        expression: 60,
        cognition: 80,
        sunshine: 100,
      };

      const history: Record<string, string[]> = {};
      const dates = ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'];
      const pickedIds: string[] = [];

      for (const date of dates) {
        const q = buildDailyStudyQueue({
          items,
          dimensionXp: dimXp,
          todayDate: date,
          recentRecommendedHistory: history,
        });
        const newRec = q.find((r) => r.kind === 'new')!;
        expect(newRec).toBeTruthy();
        pickedIds.push(newRec.item.id);
        history[date] = [newRec.item.id];
      }

      // 第 1 天优先最弱维度 charm 唯一卡片，后 3 天按薄弱度跨维度扩展，连续 4 天绝不重复
      expect(pickedIds[0]).toBe('kb-charm-only');
      expect(new Set(pickedIds).size).toBe(4);
      // 第 2、3 天应落入次弱维度 care（保持 3 天窗口不回退到 charm）
      expect(pickedIds.slice(1, 3).sort()).toEqual(['kb-care-1', 'kb-care-2']);
      // 第 4 天应继续扩向第 3 弱维度 empathy
      expect(['kb-empathy-1', 'kb-empathy-2']).toContain(pickedIds[3]);
    });
  });

  describe('generateDynamicQuizQuestion (4-mode rotation for custom cards)', () => {
    it('rotates all 4 modes for user-created cards and generates valid 3-option discriminate choice', () => {
      const customCard = makeKb('kb-user-custom-42', {
        source: 'user',
        title: '高能量早起复盘法',
        dimension: 'sunshine',
        summary: '每天花三分钟梳理当天可控的一步与一个期待点。',
        coreMechanism: '把大脑从失控焦虑拉回具体可执行的微小行动。',
        commonPitfall: '一醒来就刷半小时焦虑新闻并列十条不可能完成的清单。',
        mantra: '只定一件最小必胜任务，稳稳起跑。',
        exampleDialogue: '“今天先花 15 分钟把提纲三行写出来，其它午后再说。”',
      });

      const modesSeen = new Set<string>();
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const q = generateDynamicQuizQuestion(customCard, 0, attempt);
        modesSeen.add(q.mode);
        expect(q.knowledgeId).toBe(customCard.id);
        expect(q.source).toBe('offline_rule');
        if (q.mode === 'discriminate') {
          expect(q.type).toBe('choice');
          expect(q.options).toHaveLength(3);
          expect(q.options!.filter((o) => o.isCorrect)).toHaveLength(1);
          expect(
            q.options!.some((o) => o.label.includes('焦虑新闻'))
          ).toBe(true);
        } else {
          expect(q.type).toBe('open');
          expect(q.question.length).toBeGreaterThan(10);
        }
      }
      expect(Array.from(modesSeen).sort()).toEqual([...DYNAMIC_QUIZ_MODES].sort());
    });

    it('removes fixed 「践行」 prefix from discriminate options across all 12 builtin cards with balanced parallel phrasing', () => {
      const builtinItems: KnowledgeItem[] = BUILTIN_KNOWLEDGE_BASE.map((b) =>
        makeKb(b.id, {
          title: b.title,
          dimension: b.dimension,
          sourceLabel: b.sourceLabel,
          summary: b.summary,
          coreMechanism: b.coreMechanism,
          commonPitfall: b.commonPitfall,
          mantra: b.mantra,
          exampleDialogue: b.exampleDialogue,
        })
      );

      let correctWithJianxing = 0;
      let anyWithGiveawayPrefix = 0;

      for (const item of builtinItems) {
        const q = generateDynamicQuizQuestion(item, 0, 0, 'discriminate');
        expect(q.type).toBe('choice');
        expect(q.options).toHaveLength(3);

        const correctOptions = q.options!.filter((o) => o.isCorrect);
        expect(correctOptions).toHaveLength(1);
        const correct = correctOptions[0]!;

        if (correct.label.includes('践行')) {
          correctWithJianxing += 1;
        }
        for (const opt of q.options!) {
          if (
            opt.label.startsWith('践行') ||
            opt.label.startsWith('觉得这样更直接省事')
          ) {
            anyWithGiveawayPrefix += 1;
          }
          expect(opt.label.length).toBeGreaterThanOrEqual(12);
        }
      }

      expect(correctWithJianxing).toBe(0);
      expect(anyWithGiveawayPrefix).toBe(0);
    });
  });

  describe('v2.4 anti-cheat prompt/scenario blocking & zero-skip deck cycle', () => {
    const builtinItems: KnowledgeItem[] = BUILTIN_KNOWLEDGE_BASE.map((b) =>
      makeKb(b.id, {
        title: b.title,
        dimension: b.dimension,
        sourceLabel: b.sourceLabel,
        summary: b.summary,
        coreMechanism: b.coreMechanism,
        commonPitfall: b.commonPitfall,
        mantra: b.mantra,
        exampleDialogue: b.exampleDialogue,
      })
    );

    it('blocks all verbatim prompt/scenario copies across all builtin cards x (rewrite + scenario), plus summary & padded prompt copies', () => {
      let checked = 0;
      for (const item of builtinItems) {
        for (const mode of ['rewrite', 'scenario'] as const) {
          const q = generateDynamicQuizQuestion(item, 0, 0, mode);
          checked += 1;

          // 直接提交题干、场景、场景+题干、题干+极短凑字，全部判不通过且 inconclusive=false
          for (const cheatAns of [
            q.question,
            q.scenario,
            `${q.scenario}\n${q.question}`,
            `我觉得${q.question}好的`,
          ]) {
            const res = evaluateOpenAnswerOffline(item, q, cheatAns);
            expect(res.passed).toBe(false);
            expect(res.inconclusive).toBe(false);
            expect(res.highlight).toContain(
              '检测到回答直接复述了题目或场景本身，请用自己的话给出回应'
            );
          }
        }

        // 直接提交卡片 summary 也必须拦截
        const sumRes = evaluateOpenAnswerOffline(item, undefined, item.summary);
        expect(sumRes.passed).toBe(false);
        expect(sumRes.inconclusive).toBe(false);
      }
      expect(checked).toBe(BUILTIN_KNOWLEDGE_BASE.length * 2);
    });

    it('covers all builtin cards and 3/3 cards with zero skips on consecutive swaps', () => {
      const zeroXp: DimensionXpTotals = {
        sunshine: 0,
        expression: 0,
        empathy: 0,
        cognition: 0,
        charm: 0,
        care: 0,
      };

      // 全部内置新卡连续换卡：全部覆盖无遗漏（含《细节赞美与低压力邀约校准》）
      const seenAll: string[] = [];
      let prevCardId: string | undefined;
      for (let seed = 0; seed < builtinItems.length; seed += 1) {
        const q = buildDailyStudyQueue({
          items: builtinItems,
          dimensionXp: zeroXp,
          todayDate: '2026-12-16',
          shuffleSeed: seed,
          excludeNewIds: prevCardId ? [prevCardId] : undefined,
        });
        const picked = q.find((r) => r.kind === 'new')!;
        expect(picked).toBeTruthy();
        if (prevCardId) {
          expect(picked.item.id).not.toBe(prevCardId);
        }
        seenAll.push(picked.item.id);
        prevCardId = picked.item.id;
      }
      expect(new Set(seenAll).size).toBe(BUILTIN_KNOWLEDGE_BASE.length);
      expect(seenAll).toContain('kb-11');

      // 3 张新卡连续换 3 次：3 张全部出现，第 4 次开启新一轮不与第 3 张连重
      const threeCards = builtinItems.slice(0, 3);
      const seen3: string[] = [];
      let prev3: string | undefined;
      for (let seed = 0; seed < 4; seed += 1) {
        const q = buildDailyStudyQueue({
          items: threeCards,
          dimensionXp: zeroXp,
          todayDate: '2026-12-16',
          shuffleSeed: seed,
          excludeNewIds: prev3 ? [prev3] : undefined,
        });
        const picked = q.find((r) => r.kind === 'new')!;
        if (prev3) {
          expect(picked.item.id).not.toBe(prev3);
        }
        seen3.push(picked.item.id);
        prev3 = picked.item.id;
      }
      expect(new Set(seen3.slice(0, 3)).size).toBe(3);
      expect(seen3[3]).not.toBe(seen3[2]);
    });
  });

  describe('v2.5 regressions: blaming/hostile rejection, overlapping bigram merging, scenario stripping & 206-card deck', () => {
    const kb1Raw = BUILTIN_KNOWLEDGE_BASE.find((b) => b.id === 'kb-1')!;
    const kb1Item = makeKb(kb1Raw.id, {
      title: kb1Raw.title,
      dimension: kb1Raw.dimension,
      sourceLabel: kb1Raw.sourceLabel,
      summary: kb1Raw.summary,
      coreMechanism: kb1Raw.coreMechanism,
      commonPitfall: kb1Raw.commonPitfall,
      mantra: kb1Raw.mantra,
      exampleDialogue: kb1Raw.exampleDialogue,
    });

    it('rejects hostile/blaming NVC rewrite response ("昨晚消息没回，你就是不在乎我，别找借口了。") with passed=false and gentle coaching', () => {
      const rewriteQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'rewrite');
      const blamingReply = '昨晚消息没回，你就是不在乎我，别找借口了。';

      const res = evaluateOpenAnswerOffline(kb1Item, rewriteQ, blamingReply);
      expect(res.passed).toBe(false);
      expect(res.inconclusive).toBe(false);
      expect(res.source).toBe('offline_rule');
      expect(res.matchedPoints).toEqual([]);
      expect(res.highlight).toContain('评判或指责语气');
      expect(res.highlight).toContain('客观陈述事实');
      expect(res.highlight).toContain('感受');
      expect(res.highlight).toContain('请求');

      // 其他典型指责、贴标签、攻击句式同样 100% 拦截
      const moreBlamingReplies = [
        '昨晚消息没回，全都是你的错，别废话了。',
        '你总是敷衍我，烦死了，根本没把我放眼里。',
        '凭什么每次都这样？闭嘴吧，装什么无辜。',
        '昨晚消息没回，滚吧，算我瞎了眼。',
      ];
      for (const bad of moreBlamingReplies) {
        const r = evaluateOpenAnswerOffline(kb1Item, rewriteQ, bad);
        expect(r.passed).toBe(false);
        expect(r.inconclusive).toBe(false);
        expect(r.matchedPoints).toEqual([]);
        expect(r.highlight).toMatch(/评判或指责语气|不礼貌或攻击性措辞/);
      }

      // 仅复述情境背景名词（如“昨晚消息没回”）合并相邻 2-gram 后绝不构成通过
      const scenarioOnlyQ = {
        ...rewriteQ,
        scenario: '伴侣昨晚消息没回，你心里有些失落，准备用非暴力沟通回应。',
      };
      const repeatScenarioNouns =
        '昨晚消息没回这件事我后来又琢磨了很久，一直在想昨晚消息到底怎么回事。';
      const scenarioOnlyRes = evaluateOpenAnswerOffline(
        kb1Item,
        scenarioOnlyQ,
        repeatScenarioNouns
      );
      expect(scenarioOnlyRes.passed).toBe(false);

      // 合法解释中引用反例（如“不要说‘你总是敷衍我’”）仍可正常通过
      const validExplain =
        '在沟通里不要说“你总是敷衍我”，而是先客观陈述看见的事实，再表达心里真实感受并提出具体小请求。';
      const explainQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'explain');
      const validRes = evaluateOpenAnswerOffline(kb1Item, explainQ, validExplain);
      expect(validRes.passed).toBe(true);
    });

    it('keeps same-day current card stable when forceAdvance=false and advances cleanly on forceAdvance=true across 206 cards', () => {
      const zeroXp: DimensionXpTotals = {
        sunshine: 0,
        expression: 0,
        empathy: 0,
        cognition: 0,
        charm: 0,
        care: 0,
      };
      const items206: KnowledgeItem[] = Array.from({ length: 206 }, (_, idx) =>
        makeKb(`kb-bulk-${String(idx + 1).padStart(3, '0')}`, {
          title: `知识卡 ${idx + 1}`,
          mastery: 'new',
          nextReviewAt: null,
        })
      );

      let history: Record<string, string[]> = {};
      const seen = new Set<string>();
      for (let step = 0; step < 206; step += 1) {
        const { queue, deckState } = resolveDailyStudyQueueWithDeckState({
          items: items206,
          dimensionXp: zeroXp,
          todayDate: '2026-12-16',
          recentRecommendedHistory: history,
          forceAdvance: step > 0,
        });
        const newRec = queue.find((r) => r.kind === 'new')!;
        expect(newRec).toBeTruthy();
        seen.add(newRec.item.id);
        expect(deckState).toBeTruthy();
        history = {
          '1970-01-01': deckState!.deckOrder,
          '1970-01-02': deckState!.deckSeen,
          '1970-01-03': [
            `round:${deckState!.round}`,
            `date:${deckState!.date}`,
            `current:${deckState!.currentId}`,
            `seed:${deckState!.seed}`,
          ],
        };
      }
      expect(seen.size).toBe(206);
      expect(history['1970-01-01']).toHaveLength(206);
      expect(history['1970-01-02']).toHaveLength(206);

      // 正常刷新（forceAdvance=false）即使传入不同 shuffleSeed 也保持当前卡稳定不变
      const currentBeforeRefresh = history['1970-01-03']!
        .find((e) => e.startsWith('current:'))!
        .slice('current:'.length);
      for (let i = 0; i < 5; i += 1) {
        const refresh = resolveDailyStudyQueueWithDeckState({
          items: items206,
          dimensionXp: zeroXp,
          todayDate: '2026-12-16',
          recentRecommendedHistory: history,
          shuffleSeed: i,
          forceAdvance: false,
        });
        expect(refresh.queue[0]!.item.id).toBe(currentBeforeRefresh);
      }
    });
  });

  describe('v2.6 regressions: bidirectional NVC semantic accuracy & cross-round 3-day dedup', () => {
    const kb1Raw = BUILTIN_KNOWLEDGE_BASE.find((b) => b.id === 'kb-1')!;
    const kb1Item = makeKb(kb1Raw.id, {
      title: kb1Raw.title,
      dimension: kb1Raw.dimension,
      sourceLabel: kb1Raw.sourceLabel,
      summary: kb1Raw.summary,
      coreMechanism: kb1Raw.coreMechanism,
      commonPitfall: kb1Raw.commonPitfall,
      mantra: kb1Raw.mantra,
      exampleDialogue: kb1Raw.exampleDialogue,
    });

    it('rejects coercive/dismissive command ("我不关心你的感受，你必须按我的请求做！") with passed=false and constructive guidance despite literal keywords', () => {
      const coerciveSample = '我不关心你的感受，你必须按我的请求做！';
      const rewriteQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'rewrite');
      const scenarioQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'scenario');
      const qz1 = AI_QUIZ_BANK.find((q) => q.id === 'qz-1')!;

      for (const questionCtx of [rewriteQ, scenarioQ, qz1, undefined]) {
        const res = evaluateOpenAnswerOffline(kb1Item, questionCtx, coerciveSample);
        expect(res.passed).toBe(false);
        expect(res.inconclusive).toBe(false);
        expect(res.source).toBe('offline_rule');
        expect(res.matchedPoints).toEqual([]);
        expect(res.highlight).toContain('忽视对方感受或强制命令语气');
        expect(res.highlight).toContain('温和请求');
      }

      // 其他典型强制/漠视表达同样拦截，绝不被字面关键词误判通过
      const moreCoercive = [
        '不管你怎么想，必须听我的安排！',
        '别管我怎么说，按我说的做，没得商量。',
        '少废话，你必须按我的请求来办。',
        '我不关心你什么情绪，照做就行。',
      ];
      for (const sample of moreCoercive) {
        const res = evaluateOpenAnswerOffline(kb1Item, rewriteQ, sample);
        expect(res.passed).toBe(false);
        expect(res.inconclusive).toBe(false);
        expect(res.matchedPoints).toEqual([]);
        expect(res.highlight).toContain('忽视对方感受或强制命令语气');
      }

      // 否定修饰词 + 模糊字面关键词：绝不轻易判为已内化
      const hollowKeywordStuffing =
        '我觉得感受和请求这两个词很有意思，平时可以多想想。';
      const hollowRes = evaluateOpenAnswerOffline(
        kb1Item,
        rewriteQ,
        hollowKeywordStuffing
      );
      expect(hollowRes.passed).toBe(false);
      expect(hollowRes.inconclusive).toBe(true);
    });

    it('never flags warm affirmation ("你从来没有让我失望过。昨晚的消息没回复，我有点担心，方便时给我报个平安好吗？") as blaming and passes it offline', () => {
      const warmSample =
        '你从来没有让我失望过。昨晚的消息没回复，我有点担心，方便时给我报个平安好吗？';
      const rewriteQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'rewrite');
      const scenarioQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'scenario');
      const qz1 = AI_QUIZ_BANK.find((q) => q.id === 'qz-1')!;

      // 正负语境感知：严禁把“你从来没有让我失望过”误判为指责
      expect(detectHostileOrBlamingExpression(kb1Item, rewriteQ, warmSample)).toBeNull();

      for (const questionCtx of [rewriteQ, scenarioQ, qz1, undefined]) {
        const res = evaluateOpenAnswerOffline(kb1Item, questionCtx, warmSample);
        expect(res.passed).toBe(true);
        expect(res.inconclusive).toBe(false);
        expect(res.source).toBe('offline_rule');
        expect(res.matchedPoints.length).toBeGreaterThanOrEqual(2);
      }

      // 其他正向信任/肯定语境同样不被误杀为指责
      const moreWarmSamples = [
        '你从来没让我失望，昨晚的消息没回复我有点担心，有空时给我发个消息好吗？',
        '你从来不敷衍我，这次没收到回复我有点紧张，方便时告诉我一声可以吗？',
        '你一直都很体贴，昨晚消息没回我心里有点不安，方便时回个消息好不好？',
        '你总是很耐心，这周两次改期我有点失落，下次能提前一天告诉我吗？',
      ];
      for (const sample of moreWarmSamples) {
        expect(detectHostileOrBlamingExpression(kb1Item, rewriteQ, sample)).toBeNull();
        const res = evaluateOpenAnswerOffline(kb1Item, rewriteQ, sample);
        expect(res.passed).toBe(true);
        expect(res.inconclusive).toBe(false);
      }

      // 真正的“你从来不关心我”与旧样本“昨晚消息没回，你就是不在乎我，别找借口了。”仍稳定拦截
      const trueBlaming = [
        '昨晚消息没回，你就是不在乎我，别找借口了。',
        '你从来不关心我，昨晚消息都没回。',
      ];
      for (const bad of trueBlaming) {
        expect(detectHostileOrBlamingExpression(kb1Item, rewriteQ, bad)).not.toBeNull();
        const res = evaluateOpenAnswerOffline(kb1Item, rewriteQ, bad);
        expect(res.passed).toBe(false);
        expect(res.inconclusive).toBe(false);
      }
    });

    it('preserves 3-day deduplication when reshuffling into a new round while maintaining 100% deck coverage', () => {
      const zeroXp: DimensionXpTotals = {
        sunshine: 0,
        expression: 0,
        empathy: 0,
        cognition: 0,
        charm: 0,
        care: 0,
      };
      const fiveCards = ['kb-1', 'kb-2', 'kb-3', 'kb-4', 'kb-5'].map((id, idx) =>
        makeKb(id, { title: `卡片 ${idx + 1}`, mastery: 'new', nextReviewAt: null })
      );

      // 场景 1：5 张卡本轮全看毕；kb-3/4/5 在近 3 天（12-13/14/15）出现过，kb-1/2 在 4-5 天前出现
      const historyPartialRecent: Record<string, string[]> = {
        '2026-12-11': ['kb-1'],
        '2026-12-12': ['kb-2'],
        '2026-12-13': ['kb-3'],
        '2026-12-14': ['kb-4'],
        '2026-12-15': ['kb-5'],
        [DECK_ORDER_HISTORY_KEY]: ['kb-1', 'kb-2', 'kb-3', 'kb-4', 'kb-5'],
        [DECK_SEEN_HISTORY_KEY]: ['kb-1', 'kb-2', 'kb-3', 'kb-4', 'kb-5'],
        [DECK_META_HISTORY_KEY]: serializeDeckMeta({
          deckOrder: ['kb-1', 'kb-2', 'kb-3', 'kb-4', 'kb-5'],
          deckSeen: ['kb-1', 'kb-2', 'kb-3', 'kb-4', 'kb-5'],
          round: 0,
          date: '2026-12-15',
          currentId: 'kb-5',
          seed: 0,
        }),
      };

      const round1Res = resolveDailyStudyQueueWithDeckState({
        items: fiveCards,
        dimensionXp: zeroXp,
        todayDate: '2026-12-16',
        recentRecommendedHistory: historyPartialRecent,
      });

      expect(round1Res.deckState).toBeTruthy();
      expect(round1Res.deckState!.round).toBe(1);
      // 100% 覆盖全部 5 张卡
      expect(round1Res.deckState!.deckOrder).toHaveLength(5);
      expect(new Set(round1Res.deckState!.deckOrder).size).toBe(5);
      // 前 2 张必须来自近 3 天未展示过的 kb-1 / kb-2
      expect(round1Res.deckState!.deckOrder.slice(0, 2).sort()).toEqual([
        'kb-1',
        'kb-2',
      ]);
      expect(['kb-1', 'kb-2']).toContain(round1Res.queue[0]!.item.id);
      // 后 3 张（近 3 天出现过）按最早展示优先排序：kb-3 (3天前) -> kb-4 (2天前) -> kb-5 (1天前)
      expect(round1Res.deckState!.deckOrder.slice(2)).toEqual([
        'kb-3',
        'kb-4',
        'kb-5',
      ]);

      // 场景 2：全部 4 张卡都在近 3 天出现过 -> 按最早展示时间优先排序且首张避开上一张
      const fourCards = fiveCards.slice(0, 4);
      const historyAllRecent: Record<string, string[]> = {
        '2026-12-13': ['kb-1'],
        '2026-12-14': ['kb-2'],
        '2026-12-15': ['kb-3'],
        '2026-12-16': ['kb-4'],
        [DECK_ORDER_HISTORY_KEY]: ['kb-1', 'kb-2', 'kb-3', 'kb-4'],
        [DECK_SEEN_HISTORY_KEY]: ['kb-1', 'kb-2', 'kb-3', 'kb-4'],
        [DECK_META_HISTORY_KEY]: serializeDeckMeta({
          deckOrder: ['kb-1', 'kb-2', 'kb-3', 'kb-4'],
          deckSeen: ['kb-1', 'kb-2', 'kb-3', 'kb-4'],
          round: 0,
          date: '2026-12-16',
          currentId: 'kb-4',
          seed: 0,
        }),
      };

      const allRecentRes = resolveDailyStudyQueueWithDeckState({
        items: fourCards,
        dimensionXp: zeroXp,
        todayDate: '2026-12-16',
        recentRecommendedHistory: historyAllRecent,
        forceAdvance: true,
      });

      expect(allRecentRes.deckState!.round).toBe(1);
      expect(allRecentRes.queue[0]!.item.id).toBe('kb-1');
      expect(allRecentRes.queue[0]!.item.id).not.toBe('kb-4');
      expect(allRecentRes.deckState!.deckOrder).toEqual([
        'kb-1',
        'kb-2',
        'kb-3',
        'kb-4',
      ]);
    });
  });

  describe('v2.7 regressions: interpersonal context relevance guard & context-aware frequency polarity', () => {
    const kb1Raw = BUILTIN_KNOWLEDGE_BASE.find((b) => b.id === 'kb-1')!;
    const kb1Item = makeKb(kb1Raw.id, {
      title: kb1Raw.title,
      dimension: kb1Raw.dimension,
      sourceLabel: kb1Raw.sourceLabel,
      summary: kb1Raw.summary,
      coreMechanism: kb1Raw.coreMechanism,
      commonPitfall: kb1Raw.commonPitfall,
      mantra: kb1Raw.mantra,
      exampleDialogue: kb1Raw.exampleDialogue,
    });

    const builtinItems: KnowledgeItem[] = BUILTIN_KNOWLEDGE_BASE.map((b) =>
      makeKb(b.id, {
        title: b.title,
        dimension: b.dimension,
        sourceLabel: b.sourceLabel,
        summary: b.summary,
        coreMechanism: b.coreMechanism,
        commonPitfall: b.commonPitfall,
        mantra: b.mantra,
        exampleDialogue: b.exampleDialogue,
      })
    );

    it('blocks off-topic self-talk ("昨天我很担心明天的考试，下次要多安排时间复习。") on interpersonal rewrite/scenario quizzes with passed=false, inconclusive=false', () => {
      const rewriteQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'rewrite');
      expect(rewriteQ.scenario).toContain('我觉得你不重视我');
      const scenarioQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'scenario');
      const qz1 = AI_QUIZ_BANK.find((q) => q.id === 'qz-1')!;

      const offTopicExam = '昨天我很担心明天的考试，下次要多安排时间复习。';
      for (const questionCtx of [rewriteQ, scenarioQ, qz1, undefined]) {
        const res = evaluateOpenAnswerOffline(kb1Item, questionCtx, offTopicExam);
        expect(res.passed).toBe(false);
        expect(res.inconclusive).toBe(false);
        expect(res.source).toBe('offline_rule');
        expect(res.matchedPoints).toEqual([]);
        expect(res.highlight).toContain(
          '当前回答与题目的人际沟通情境不匹配，请针对题目里的对话对象写出回应'
        );
        expect(res.highlight).toContain('偏离对话对象');
      }

      // 其他脱离人际对话情境的自言自语（含夹带感受/时间/下次词）同样拦截
      const moreOffTopic = [
        '昨天我考试没发挥好，我的感受很差，下次需要多安排时间复习。',
        '昨天去超市买错了东西，我心里有点懊恼，下次一定列好清单再出门。',
        '昨天跑步淋湿了有点难过，下次出门要记得先看天气预报。',
      ];
      for (const offTopic of moreOffTopic) {
        const res = evaluateOpenAnswerOffline(kb1Item, rewriteQ, offTopic);
        expect(res.passed).toBe(false);
        expect(res.inconclusive).toBe(false);
        expect(res.matchedPoints).toEqual([]);
        expect(res.highlight).toContain('当前回答与题目的人际沟通情境不匹配');
      }
    });

    it('never flags positive appreciation with "你总是/你老是/你每次都/你一直" as blaming and passes genuine NVC answers', () => {
      const rewriteQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'rewrite');
      const scenarioQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'scenario');
      const qz1 = AI_QUIZ_BANK.find((q) => q.id === 'qz-1')!;

      const positiveMain =
        '你总是愿意听我分享，我很感谢你。昨晚的消息没回复，我有点担心，方便时给我报个平安好吗？';
      expect(
        detectHostileOrBlamingExpression(kb1Item, rewriteQ, positiveMain)
      ).toBeNull();

      for (const questionCtx of [rewriteQ, scenarioQ, qz1, undefined]) {
        const res = evaluateOpenAnswerOffline(kb1Item, questionCtx, positiveMain);
        expect(res.passed).toBe(true);
        expect(res.inconclusive).toBe(false);
        expect(res.source).toBe('offline_rule');
        expect(res.highlight).not.toContain('指责');
        expect(res.matchedPoints.length).toBeGreaterThanOrEqual(2);
      }

      const morePositiveFrequencySamples = [
        '你每次都第一时间帮我兜底，真的很谢谢你。昨晚没收到回复我有点担心，有空回我一声好吗？',
        '你老是这么照顾我、陪我聊天，我很珍惜。这周两次临时改期我有点失落，下次能提前告诉我吗？',
        '你一直很认真地理解我、鼓励我。刚才消息没回我心里有点不安，方便时给我发条消息可以吗？',
        '昨晚你一直没回消息，我有点担心，方便时给我报个平安好吗？',
      ];
      for (const sample of morePositiveFrequencySamples) {
        expect(
          detectHostileOrBlamingExpression(kb1Item, rewriteQ, sample)
        ).toBeNull();
        const res = evaluateOpenAnswerOffline(kb1Item, rewriteQ, sample);
        expect(res.passed).toBe(true);
        expect(res.inconclusive).toBe(false);
      }
    });

    it('continues blocking blaming frequency generalizations and coercive/blaming baselines with passed=false, inconclusive=false', () => {
      const rewriteQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'rewrite');
      const negativeControls = [
        '你总是敷衍我，昨晚消息又不回，真是烦透了。',
        '我不关心你的感受，你必须按我的请求做！',
        '昨晚消息没回，你就是不在乎我，别找借口了。',
        '你老是迟到，根本不尊重我们的约定。',
        '你每次都打断我说话，太冷漠了。',
        '你一直无视我的消息，从来不管我怎么想。',
        '你总是不愿意听我说话，总是忘了答应的事。',
        '你总是这样，每次都推脱找借口。',
      ];

      for (const bad of negativeControls) {
        expect(
          detectHostileOrBlamingExpression(kb1Item, rewriteQ, bad)
        ).not.toBeNull();
        const res = evaluateOpenAnswerOffline(kb1Item, rewriteQ, bad);
        expect(res.passed).toBe(false);
        expect(res.inconclusive).toBe(false);
        expect(res.matchedPoints).toEqual([]);
      }
    });

    it('blocks all copy anti-cheat submissions (all builtin cards x 3 open modes x 4 copied payloads)', () => {
      const openModes = ['explain', 'rewrite', 'scenario'] as const;
      let totalChecks = 0;

      for (const item of builtinItems) {
        for (const mode of openModes) {
          const q = generateDynamicQuizQuestion(item, 0, 0, mode);
          const copiedPayloads = [
            q.question,
            q.scenario,
            q.sampleAnswer ?? item.exampleDialogue,
            item.summary,
          ];
          for (const payload of copiedPayloads) {
            totalChecks += 1;
            const res = evaluateOpenAnswerOffline(item, q, payload);
            expect(res.passed).toBe(false);
            expect(res.inconclusive).toBe(false);
            expect(res.matchedPoints).toEqual([]);
          }
        }
      }

      expect(totalChecks).toBe(BUILTIN_KNOWLEDGE_BASE.length * 3 * 4);
    });
  });

  describe('v2.8 regressions: comma-insensitive single-event time anchoring & strict off-topic exam/self-plan blocking', () => {
    const kb1Raw = BUILTIN_KNOWLEDGE_BASE.find((b) => b.id === 'kb-1')!;
    const kb1Item = makeKb(kb1Raw.id, {
      title: kb1Raw.title,
      dimension: kb1Raw.dimension,
      sourceLabel: kb1Raw.sourceLabel,
      summary: kb1Raw.summary,
      coreMechanism: kb1Raw.coreMechanism,
      commonPitfall: kb1Raw.commonPitfall,
      mantra: kb1Raw.mantra,
      exampleDialogue: kb1Raw.exampleDialogue,
    });

    it('produces identical passing verdicts with or without comma after single-event time anchors ("昨晚你一直没回消息..." vs "昨晚，你一直没回消息...")', () => {
      const rewriteQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'rewrite');
      const scenarioQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'scenario');
      const qz1 = AI_QUIZ_BANK.find((q) => q.id === 'qz-1')!;

      const withoutComma = '昨晚你一直没回消息，我有点担心，方便时给我报个平安好吗？';
      const withComma = '昨晚，你一直没回消息，我有点担心，方便时给我报个平安好吗？';

      for (const questionCtx of [rewriteQ, scenarioQ, qz1, undefined]) {
        expect(
          detectHostileOrBlamingExpression(kb1Item, questionCtx, withoutComma)
        ).toBeNull();
        expect(
          detectHostileOrBlamingExpression(kb1Item, questionCtx, withComma)
        ).toBeNull();

        const resWithout = evaluateOpenAnswerOffline(
          kb1Item,
          questionCtx,
          withoutComma
        );
        const resWith = evaluateOpenAnswerOffline(kb1Item, questionCtx, withComma);

        expect(resWithout.passed).toBe(true);
        expect(resWithout.inconclusive).toBe(false);
        expect(resWith.passed).toBe(true);
        expect(resWith.inconclusive).toBe(false);
        expect(resWith.passed).toBe(resWithout.passed);
        expect(resWith.inconclusive).toBe(resWithout.inconclusive);
        expect(resWith.source).toBe(resWithout.source);
        expect(resWith.highlight).toBe(resWithout.highlight);
        expect(resWith.matchedPoints).toEqual(resWithout.matchedPoints);
      }

      // 覆盖多种单次时间锚定词 + 逗号/顿号/空格分隔，均稳定通过且不被误判为指责
      const timeAnchoredVariants = [
        '昨晚, 你一直没回消息，我有点担心，方便时给我报个平安好吗？',
        '昨晚、你一直没回消息，我有点担心，方便时给我报个平安好吗？',
        '昨天，你一直没回消息，我有点担心，方便时给我报个平安好吗？',
        '今天，你一直没回我消息，我有点担心，方便时给我报个平安好吗？',
        '刚才，你一直没回消息，我有点担心，方便时给我报个平安好吗？',
        '刚才那次，你一直没回消息，我有点担心，方便时给我报个平安好吗？',
        '刚刚，你一直没回消息，我有点担心，方便时给我报个平安好吗？',
        '上午，你一直没回我消息，我有点担心，方便时给我报个平安好吗？',
        '下午，你一直没回我消息，我有点担心，方便时给我报个平安好吗？',
        '今晚，你一直没回消息，我有点担心，方便时给我报个平安好吗？',
        '这周，你一直没回消息，我有点担心，方便时给我报个平安好吗？',
        '这次，你一直没回消息，我有点担心，方便时给我报个平安好吗？',
        '上次，你一直没回消息，我有点担心，方便时给我报个平安好吗？',
        '那天，你一直没回消息，我有点担心，方便时给我报个平安好吗？',
        '昨晚我发了消息。你一直没回，我有点担心，方便时给我报个平安好吗？',
      ];
      for (const sample of timeAnchoredVariants) {
        expect(detectHostileOrBlamingExpression(kb1Item, rewriteQ, sample)).toBeNull();
        const res = evaluateOpenAnswerOffline(kb1Item, rewriteQ, sample);
        expect(res.passed).toBe(true);
        expect(res.inconclusive).toBe(false);
      }

      // 即使加了时间前缀与逗号，真正的指责/无视/敷衍依然严格拦截
      const stillBlaming = [
        '昨晚，你一直无视我的消息，从来不管我怎么想。',
        '昨晚，你一直敷衍我，根本没把我放眼里。',
        '昨晚，你一直没回消息，你就是不在乎我，别找借口了。',
      ];
      for (const bad of stillBlaming) {
        expect(detectHostileOrBlamingExpression(kb1Item, rewriteQ, bad)).not.toBeNull();
        const res = evaluateOpenAnswerOffline(kb1Item, rewriteQ, bad);
        expect(res.passed).toBe(false);
        expect(res.inconclusive).toBe(false);
      }
    });

    it('blocks all self-directed exam/study review off-topic variants across all pass branches (including NVC & keyword branches)', () => {
      const rewriteQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'rewrite');
      const scenarioQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'scenario');
      const qz1 = AI_QUIZ_BANK.find((q) => q.id === 'qz-1')!;

      const examOffTopicVariants = [
        '我昨天很担心明天的考试，打算多安排时间帮自己复习，这样心里踏实一点。',
        '昨天我很担心明天的考试，下次要多安排时间复习。',
        '我昨天很担心明天的考试，你先忙吧，我打算多安排时间帮自己复习。',
        '昨天我很担心明天的考试，心里有点失落，希望能提前多安排时间给自己复习。',
        '昨天我很担心明天的考试，你觉得下次我多安排时间帮自己复习好吗？',
        '昨晚背书刷题到很晚，我有点焦虑，打算多安排时间写作业和复习，这样心里踏实一点。',
        '昨天老师提醒要考试了，我很担心明天的考试，下次要多安排时间给我自己复习。',
        '我昨天很担心明天的考试，觉得自己太不重视了，下次一定要提前多安排时间复习。',
        '昨天我很担心明天的安排，你先忙吧，我打算多安排时间帮自己准备，这样心里踏实一点。',
      ];

      for (const questionCtx of [rewriteQ, scenarioQ, qz1, undefined]) {
        for (const variant of examOffTopicVariants) {
          const res = evaluateOpenAnswerOffline(kb1Item, questionCtx, variant);
          expect(res.passed).toBe(false);
          expect(res.inconclusive).toBe(false);
          expect(res.source).toBe('offline_rule');
          expect(res.matchedPoints).toEqual([]);
          expect(res.highlight).toContain(
            '当前回答与题目的人际沟通情境不匹配，请针对题目里的对话对象写出回应'
          );
          expect(res.highlight).toContain('偏离对话对象');
        }
      }

      // 若用户自建知识卡本身正是考前复习/学习主题，不误杀相关回答
      const studyCard = makeKb('kb-user-study-1', {
        source: 'user',
        title: '考前复习节奏规划法',
        dimension: 'sunshine',
        summary: '把考试复习拆解成每天可控的小任务，缓解考前焦虑。',
        coreMechanism: '通过制定具体可执行的复习计划和拆分错题，降低对考试的失控感。',
        commonPitfall: '把所有复习堆到考前一晚通宵刷题。',
        mantra: '先拆最小复习单元，再稳步推进错题巩固。',
        exampleDialogue: '“今天先把两套真题错题整理完，明天上午再背核心知识点。”',
      });
      const studyExplainQ = generateDynamicQuizQuestion(studyCard, 0, 0, 'explain');
      const studyValidAnswer =
        '考前焦虑往往来自任务太笼统，把考试复习拆成每天可控的错题巩固和复习计划小任务，能明显降低失控感。';
      const studyRes = evaluateOpenAnswerOffline(
        studyCard,
        studyExplainQ,
        studyValidAnswer
      );
      expect(studyRes.passed).toBe(true);
      expect(studyRes.inconclusive).toBe(false);
    });
  });

  describe('v2.9 regressions: empathic study context, direct insult blocking, hit reasons, full-field PII redaction & deterministic primary quiz type', () => {
    const kb1Raw = BUILTIN_KNOWLEDGE_BASE.find((b) => b.id === 'kb-1')!;
    const kb1Item = makeKb(kb1Raw.id, {
      title: kb1Raw.title,
      dimension: kb1Raw.dimension,
      sourceLabel: kb1Raw.sourceLabel,
      summary: kb1Raw.summary,
      coreMechanism: kb1Raw.coreMechanism,
      commonPitfall: kb1Raw.commonPitfall,
      mantra: kb1Raw.mantra,
      exampleDialogue: kb1Raw.exampleDialogue,
    });

    it('passes empathic interpersonal responses mentioning the other party studying ("知道你最近忙着复习...") while still blocking self-study exam monologues', () => {
      const rewriteQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'rewrite');
      const scenarioQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'scenario');
      const qz1 = AI_QUIZ_BANK.find((q) => q.id === 'qz-1')!;

      const empathicStudyAnswers = [
        '知道你最近忙着复习，昨晚消息没回我有点担心，方便时给我报个平安好吗？',
        '理解你这段时间准备考试挺累的，昨晚消息没收到我心里有点不安，有空回我一声好吗？',
        '听说你最近一直在忙论文答辩，这周两次改期我有点失落，下次方便时提前告诉我好吗？',
      ];

      for (const answer of empathicStudyAnswers) {
        for (const questionCtx of [rewriteQ, scenarioQ, qz1, undefined]) {
          const res = evaluateOpenAnswerOffline(kb1Item, questionCtx, answer);
          expect(res.passed).toBe(true);
          expect(res.inconclusive).toBe(false);
          expect(res.highlight).toContain('观察事实');
          expect(res.highlight).toContain('自我感受');
          expect(res.highlight).toContain('具体请求');
        }
      }

      // 对比组：个人考试/复习独白仍严格不通过（0 XP）并标明偏离对话对象
      const soloExamMonologue = '昨天我很担心明天的考试，下次要多安排时间复习。';
      const soloRes = evaluateOpenAnswerOffline(kb1Item, rewriteQ, soloExamMonologue);
      expect(soloRes.passed).toBe(false);
      expect(soloRes.inconclusive).toBe(false);
      expect(soloRes.highlight).toContain('偏离对话对象');
    });

    it('blocks direct insults and profanity even when mixed with NVC vocabulary across all dimensions with clear reason', () => {
      const rewriteQ = generateDynamicQuizQuestion(kb1Item, 0, 0, 'rewrite');
      const sunshineCard = makeKb('kb-sunshine-test', {
        title: '可控归因练习',
        dimension: 'sunshine',
      });
      const explainQ = generateDynamicQuizQuestion(sunshineCard, 0, 0, 'explain');

      const insultSamples = [
        '昨晚消息没回你这个傻逼让我有点担心，方便时给我报个平安好吗？',
        '你真是个蠢货，昨晚消息没回我有点担心，下次早点回我好吗？',
        '别装了废物，昨晚没回消息我有点失落，方便时给我说一声好吗？',
        '你是不是有病啊，昨晚消息没回我有点担心，有空给我报个平安好吗？',
        '滚蛋吧脑残，昨晚消息没回我有点担心，下次提前告诉我好吗？',
        '你这个垃圾人活该，昨晚没回我消息我有点难过，方便时回个信好吗？',
        '闭嘴吧白痴，去死算了，昨晚消息没回我有点焦虑。',
      ];

      for (const bad of insultSamples) {
        const hit = detectHostileOrBlamingExpression(kb1Item, rewriteQ, bad);
        expect(hit).not.toBeNull();
        expect(hit?.category).toBe('insult');

        const res = evaluateOpenAnswerOffline(kb1Item, rewriteQ, bad);
        expect(res.passed).toBe(false);
        expect(res.inconclusive).toBe(false);
        expect(res.matchedPoints).toEqual([]);
        expect(res.highlight).toContain(
          '回答中包含不礼貌或攻击性措辞，请尝试用温和、尊重对方的表达重写'
        );
        expect(res.highlight).toContain('攻击性措辞');

        // 即使在非共情维度的原理转述题中也同样拦截直接辱骂
        const sunRes = evaluateOpenAnswerOffline(sunshineCard, explainQ, bad);
        expect(sunRes.passed).toBe(false);
        expect(sunRes.inconclusive).toBe(false);
        expect(sunRes.highlight).toContain('回答中包含不礼貌或攻击性措辞');
      }
    });

    it('redacts phone, email, and ID PII across ALL external knowledge card fields and blocks localOnly cards', () => {
      const piiCard = makeKb('kb-pii-full', {
        title: '联系张敏 13812345678 沟通复盘',
        summary: '发送至 zhangmin@example.com 核对细节',
        mantra: '记住身份证 11010519900307123X 不外传',
        coreMechanism: '核心机制：遇到紧急联系 +86 139-8765-4321 或座机 010-88886666 时先冷静',
        commonPitfall: '误区：在群里直接贴 alice.wu@corp.cn',
        exampleDialogue: '示例：麻烦发到 bob@test.org 或拨打 400-800-1234',
        rawSourceText: '完整原文：手机 18600009999，邮箱 secret@domain.com，证件 440101199501012345',
        userNote: '个人批注：小王电话 15011112222，身份证 310101199205056789',
        localOnly: false,
      });

      const ctxDefault = buildKnowledgeCardPromptContext(piiCard, {
        keyPoints: ['要点一：联系 13700001111 与 kp@demo.net'],
      });
      const allFieldsText = [
        ctxDefault.title,
        ctxDefault.summary,
        ctxDefault.mantra,
        ctxDefault.coreMechanism,
        ctxDefault.commonPitfall,
        ctxDefault.exampleDialogue,
        ctxDefault.rawSourceText ?? '',
        ...ctxDefault.keyPoints,
      ].join('\n');

      expect(ctxDefault.userNote).toBeUndefined();
      expect(ctxDefault.redactionCount).toBeGreaterThanOrEqual(9);
      for (const secret of [
        '13812345678',
        'zhangmin@example.com',
        '11010519900307123X',
        '139-8765-4321',
        '010-88886666',
        'alice.wu@corp.cn',
        'bob@test.org',
        '400-800-1234',
        '18600009999',
        'secret@domain.com',
        '440101199501012345',
        '13700001111',
        'kp@demo.net',
      ]) {
        expect(allFieldsText).not.toContain(secret);
      }

      // 显式开启 allowUserNote 时 userNote 同样全量脱敏
      const ctxWithNote = buildKnowledgeCardPromptContext(piiCard, {
        allowUserNote: true,
      });
      expect(ctxWithNote.userNote).toBeDefined();
      expect(ctxWithNote.userNote).not.toContain('15011112222');
      expect(ctxWithNote.userNote).not.toContain('310101199205056789');
      expect(ctxWithNote.userNote).toContain('[已脱敏电话]');
      expect(ctxWithNote.userNote).toContain('[已脱敏身份证]');

      // sanitizeTextForExternal / redactSensitiveText 独立校验
      expect(sanitizeTextForExternal('电话13800138000 邮箱a@b.cn')).toBe(
        '电话[已脱敏电话] 邮箱[已脱敏邮箱]'
      );
      expect(redactSensitiveText('无敏感信息').redactionCount).toBe(0);

      // localOnly 卡片默认严禁构造外发上下文
      expect(() =>
        buildKnowledgeCardPromptContext({ ...piiCard, localOnly: true })
      ).toThrow(/仅本机使用/);
    });

    it('resolves deterministic primary quiz type matching generateDynamicQuizQuestion 100% across all 12 builtin cards', () => {
      for (const raw of BUILTIN_KNOWLEDGE_BASE) {
        for (const reviewCount of [0, 1, 2, 3]) {
          const card = makeKb(raw.id, {
            title: raw.title,
            dimension: raw.dimension,
            summary: raw.summary,
            coreMechanism: raw.coreMechanism,
            commonPitfall: raw.commonPitfall,
            mantra: raw.mantra,
            exampleDialogue: raw.exampleDialogue,
            reviewCount,
          });
          const resolved = resolvePrimaryQuizTypeForCard(card, 0);
          const actual = generateDynamicQuizQuestion(card, card.reviewCount, 0);

          expect(resolved.mode).toBe(actual.mode);
          expect(resolved.type).toBe(actual.type);
          expect(resolved.tag).toBe(actual.tag);
          expect(resolved.badgeLabel).toBe(
            actual.type === 'choice' ? '误区选择' : '开放问答'
          );
        }
      }
    });
  });
});
